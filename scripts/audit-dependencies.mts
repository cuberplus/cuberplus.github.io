import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';

export type AuditInventory = Record<string, string[]>;
interface Advisory {
  id: number;
  name: string;
  title: string;
  url: string;
  severity: 'info' | 'low' | 'moderate' | 'high' | 'critical';
  vulnerable_versions: string;
}
type AdvisoryMap = Record<string, Advisory[]>;
type Forward = (url: URL, options: RequestInit) => Promise<Response>;
type Wait = (milliseconds: number) => Promise<void>;
type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;
interface JsonObject { [name: string]: JsonValue }
const bulkPath = '-/npm/v1/security/advisories/bulk';

export function paceRegistryRequests(forward: Forward, wait: Wait = setTimeout, now = Date.now): Forward {
  let readyAt = 0, queue = Promise.resolve();
  return (url, options) => {
    const request = queue.then(async () => {
      const delay = readyAt - now();
      if (delay > 0) await wait(delay);
      const response = await forward(url, options);
      const retry = response.headers.get('Retry-After');
      const cooldown = retry === null ? 0 : /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - now();
      if (!Number.isFinite(cooldown) || cooldown > 2147483647) throw new Error('Invalid registry Retry-After header.');
      readyAt = now() + Math.max(2000, cooldown);
      return response;
    });
    // Queue bookkeeping never replaces the original result returned to the caller.
    queue = request.then(() => undefined, () => undefined);
    return request;
  };
}

class RegistryError extends Error {
  readonly status: number;
  readonly retryAfter: string | null;
  constructor(response: Response, message: string) {
    const retryAfter = response.headers.get('Retry-After');
    super(retryAfter ? `${message} Retry-After: ${retryAfter}.` : message);
    this.status = response.status;
    this.retryAfter = retryAfter;
  }
}

function object(value: JsonValue): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid audit response or inventory.');
  return value;
}

function isAdvisory(value: JsonValue): value is JsonObject & Advisory {
  const advisory = object(value);
  return typeof advisory['id'] === 'number' && typeof advisory['name'] === 'string'
    && typeof advisory['title'] === 'string' && typeof advisory['url'] === 'string'
    && typeof advisory['vulnerable_versions'] === 'string' && typeof advisory['severity'] === 'string'
    && ['info', 'low', 'moderate', 'high', 'critical'].includes(advisory['severity']);
}

export async function batchAudit(inventory: AuditInventory, registry: URL, forward: Forward = fetch): Promise<AdvisoryMap> {
  const batches: AuditInventory[] = [], result = new Map<string, Map<string, Advisory>>();
  let entries = new Map<string, string[]>(), count = 0;
  for (const [name, versions] of Object.entries(inventory)) {
    for (const version of versions.length ? versions : [null]) {
      const values = entries.get(name) ?? [];
      if (version !== null) values.push(version);
      entries.set(name, values);
      if (++count === 50) { batches.push(Object.fromEntries(entries)); entries = new Map(); count = 0; }
    }
  }
  if (count) batches.push(Object.fromEntries(entries));
  for (const [index, batch] of batches.entries()) {
    const response = await forward(new URL(bulkPath, registry), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(batch),
    });
    if (!response.ok) throw new RegistryError(response, `Audit batch ${index + 1}/${batches.length} returned HTTP ${response.status} (${Object.keys(batch).join(', ')}).`);
    const data = object(await response.json() as JsonValue);
    for (const [name, value] of Object.entries(data)) {
      if (!Object.hasOwn(batch, name) || !Array.isArray(value)) throw new Error('Invalid audit advisory batch.');
      const advisories = value;
      if (!advisories.every(isAdvisory)) throw new Error('Invalid audit advisory.');
      const combined = result.get(name) ?? new Map<string, Advisory>();
      for (const advisory of advisories) combined.set(JSON.stringify([advisory.id, advisory.vulnerable_versions]), advisory);
      result.set(name, combined);
    }
  }
  return Object.fromEntries([...result].map(([name, advisories]) => [name, [...advisories.values()]]));
}

export async function createAuditRegistry(registry: URL, forward: Forward = fetch) {
  const prefix = `/${randomUUID()}/`;
  const controller = new AbortController();
  const paced = paceRegistryRequests((url, options) => {
    controller.signal.throwIfAborted();
    return forward(url, { ...options, signal: controller.signal });
  }, milliseconds => setTimeout(milliseconds, undefined, { signal: controller.signal }));
  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!request.url?.startsWith(prefix)) { response.writeHead(404).end(); return; }
    const path = request.url.slice(prefix.length);
    const relay: Forward = (url, options) => {
      const headers = new Headers(options.headers);
      for (const name of ['user-agent', 'npm-command', 'npm-session']) {
        const value = request.headers[name];
        if (typeof value === 'string') headers.set(name, value);
      }
      return paced(url, { ...options, headers });
    };
    if (request.method === 'POST' && path === bulkPath) {
      const chunks: Buffer[] = [];
      for await (const chunk of request as AsyncIterable<Buffer>) {
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      const body = request.headers['content-encoding'] === 'gzip' ? gunzipSync(bytes) : bytes;
      const input = object(JSON.parse(body.toString('utf8')) as JsonValue);
      const inventory = Object.fromEntries(Object.entries(input).map(([name, versions]) => {
        if (!Array.isArray(versions) || !(versions).every((version): version is string => typeof version === 'string')) {
          throw new Error('Invalid audit package versions.');
        }
        return [name, versions];
      }));
      const report = await batchAudit(inventory, registry, relay);
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(report));
      return;
    }
    const target = new URL(path, registry);
    if (request.method !== 'GET' || target.origin !== registry.origin
      || !target.pathname.startsWith(registry.pathname)) throw new Error('Unsupported audit registry request.');
    const upstream = await relay(target, { method: 'GET' });
    const retryAfter = upstream.headers.get('Retry-After');
    response.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json',
      ...(retryAfter ? { 'Retry-After': retryAfter } : {}),
    });
    response.end(Buffer.from(await upstream.arrayBuffer()));
  }
  const server = createServer((request, response) => {
    void handle(request, response).catch((error: Error) => {
      if (response.destroyed || response.writableEnded) return;
      const headers = error instanceof RegistryError && error.retryAfter ? { 'Retry-After': error.retryAfter } : {};
      response.writeHead(error instanceof RegistryError ? error.status : 502, headers).end(error.message);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Cannot start local audit transport.');
  return {
    url: `http://127.0.0.1:${address.port}${prefix}`,
    close: () => new Promise<void>((resolve, reject) => {
      controller.abort();
      server.close(error => { if (error) reject(error); else resolve(); });
      server.closeAllConnections();
    }),
  };
}

export function nativeAuditArguments(registry: URL): string[] {
  const microsoftProxy = registry.hostname === 'packagefeedproxy.microsoft.io';
  if (microsoftProxy && (registry.protocol !== 'https:' || registry.username || registry.password)) {
    throw new Error('The audit transport requires the approved HTTPS registry without URL credentials.');
  }
  return ['audit', '--audit-level=high', ...(microsoftProxy
    ? ['--registry=https://ms-feed-25.pkgs.visualstudio.com/1es-public/_packaging/npm-public/npm/registry/']
    : [])];
}

export interface AuditAttempt {
  status: number;
  stdout: string;
  stderr: string;
}

export function auditNotice(result: AuditAttempt): { complete: boolean; annotation?: string; summary: string } {
  const severities = ['info', 'low', 'moderate', 'high', 'critical'] as const;
  type Report = {
    auditReportVersion?: number;
    metadata?: { vulnerabilities?: Record<typeof severities[number] | 'total', number>; dependencies?: { total: number } };
  };
  let report: Report | null = null;
  try { report = JSON.parse(result.stdout) as Report | null; } catch { /* An infrastructure failure may not produce JSON. */ }
  const counts = report?.metadata?.vulnerabilities, total = report?.metadata?.dependencies?.total;
  if (report?.auditReportVersion !== 2 || !counts || total === undefined || !Number.isSafeInteger(total) || total < 0
    || ![...severities, 'total' as const].every(severity => Number.isSafeInteger(counts[severity]) && counts[severity] >= 0)
    || severities.reduce((sum, severity) => sum + counts[severity], 0) !== counts.total
    || (result.status !== 0 && counts.total === 0)) {
    return { complete: false,
      annotation: `::warning title=Dependency audit unavailable::The audit did not produce a complete assessment (exit status ${result.status}). Inspect the audit logs; this advisory check does not block merge.`,
      summary: '## Dependency audit unavailable\n\nThe audit could not complete. **This is not a clean security assessment.** Inspect the attached logs. This advisory check does not block merge or deployment.\n' };
  }
  return { complete: true,
    ...(counts.total ? { annotation: `::warning title=Dependency vulnerabilities::The audit reported ${counts.total} vulnerabilities (${counts.high} high, ${counts.critical} critical). Review Security > Dependabot and the audit logs; this advisory check does not block merge.` } : {}),
    summary: `## Dependency audit\n\nAudited ${total} dependencies; reported **${counts.total} vulnerabilities**.\n\n| Severity | Count |\n| --- | ---: |\n${severities.map(severity => `| ${severity} | ${counts[severity]} |`).join('\n')}\n\nThis check is advisory and does not block merge or deployment. Review **Security > Dependabot** and the attached audit output to prepare a follow-up PR.\n` };
}

export function transientAuditFailure(result: AuditAttempt): boolean {
  if (result.status === 0) return false;
  let report: {
    vulnerabilities?: Record<string, { severity: Advisory['severity'] }>;
    metadata?: { vulnerabilities: Record<Advisory['severity'] | 'total', number> };
    error?: { code?: string; summary?: string; detail?: string };
  } = {};
  try { report = JSON.parse(result.stdout) as typeof report; } catch { /* npm can fail before producing JSON. */ }
  if (report.vulnerabilities || report.metadata) return false;
  return /\b(?:E429|E502|E503|E504|ECONNRESET|ETIMEDOUT|EAI_AGAIN)\b|network timeout|exceeding usage of resource|HTTP (?:429|502|503|504)\b/i
    .test(`${report.error?.code ?? ''}\n${report.error?.summary ?? ''}\n${report.error?.detail ?? ''}\n${result.stderr}`);
}

export async function retryAudit(
  run: () => Promise<AuditAttempt>,
  wait: Wait = setTimeout,
  reportRetry: (message: string) => void = console.info,
): Promise<number> {
  for (let attempt = 1; ; attempt++) {
    const result = await run();
    if (attempt === 3 || !transientAuditFailure(result)) return result.status;
    const requested = /Retry-After:\s*(\d+)/i.exec(`${result.stdout}\n${result.stderr}`)?.[1];
    const milliseconds = Math.max(attempt * 30000, Number(requested ?? 0) * 1000);
    if (!Number.isSafeInteger(milliseconds) || milliseconds > 2147483647) {
      throw new Error('Invalid audit Retry-After interval.');
    }
    reportRetry(`Audit infrastructure attempt ${attempt}/3 failed; retrying the complete audit in ${milliseconds / 1000}s. Diagnostics remain visible.`);
    await wait(milliseconds);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const windows = process.platform === 'win32';
  const command = windows ? process.env['ComSpec'] ?? 'cmd.exe' : 'npm';
  const args = (values: string[]) => windows ? ['/d', '/s', '/c', `npm ${values.join(' ')}`] : values;
  let configured = process.env['npm_config_registry'] ?? process.env['NPM_CONFIG_REGISTRY'];
  if (!configured) {
    const config = spawnSync(command, args(['config', 'get', 'registry']), { encoding: 'utf8' });
    if (config.error) throw config.error;
    if (config.stderr.trim()) throw new Error(config.stderr);
    if (config.status !== 0) throw new Error(`Cannot read npm registry: ${config.stderr}`);
    configured = config.stdout.trim();
  }
  const registry = new URL(configured);
  const auditArgs = [...nativeAuditArguments(registry), '--json'];
  if (registry.hostname === 'packagefeedproxy.microsoft.io') {
    console.log('Auditing every dependency through the approved Microsoft feed; native npm policy is unchanged.');
  }
  let finalAttempt: AuditAttempt | undefined;
  process.exitCode = await retryAudit(() => new Promise<AuditAttempt>((resolve, reject) => {
    let stdout = '', stderr = '';
    const child = spawn(command, args(auditArgs), { stdio: ['inherit', 'pipe', 'pipe'] });
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; process.stdout.write(chunk); });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; process.stderr.write(chunk); });
    child.once('error', reject);
    child.once('close', code => {
      finalAttempt = { status: code ?? 1, stdout, stderr };
      resolve(finalAttempt);
    });
  }));
  if (process.env['GITHUB_ACTIONS'] === 'true' && finalAttempt) {
    const notice = auditNotice(finalAttempt);
    if (notice.annotation) console.info(notice.annotation);
    const summary = process.env['GITHUB_STEP_SUMMARY'];
    if (summary) appendFileSync(summary, notice.summary);
    else console.info(notice.summary);
    const output = process.env['GITHUB_OUTPUT'];
    if (output) appendFileSync(output, 'reported=true\n');
    if (!notice.complete && process.exitCode === 0) process.exitCode = 1;
  }
}
