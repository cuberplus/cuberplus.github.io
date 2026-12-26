import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { auditNotice, batchAudit, createAuditRegistry, nativeAuditArguments, paceRegistryRequests, retryAudit, transientAuditFailure, type AuditInventory } from '../../scripts/audit-dependencies.mts';

const registry = new URL('https://packagefeedproxy.microsoft.io/npm/');
const advisory = {
  id: 321, name: 'fixture-package', title: 'Fixture vulnerability', url: 'https://example.com/advisory',
  severity: 'high' as const, vulnerable_versions: '<2.0.0', cvss: { score: 8, vectorString: 'fixture' },
};

test('GitHub notices show low and high findings even when the audit is advisory', () => {
  for (const severity of ['low', 'high'] as const) {
    const counts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 1, [severity]: 1 };
    const result = { status: severity === 'high' ? 1 : 0, stderr: '',
      stdout: JSON.stringify({ auditReportVersion: 2, metadata: { vulnerabilities: counts, dependencies: { total: 906 } } }) };
    const notice = auditNotice(result);
    assert.equal(notice.complete, true);
    assert.match(notice.annotation ?? '', /^::warning title=Dependency vulnerabilities::/);
    assert.match(notice.summary, /reported \*\*1 vulnerabilities\*\*/);
    assert.match(notice.summary, /does not block merge or deployment/);
    assert.equal(result.status, severity === 'high' ? 1 : 0);
  }
});

test('GitHub notices distinguish a verified clean audit from missing or invalid assessments', () => {
  const counts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 };
  const stdout = JSON.stringify({ auditReportVersion: 2, metadata: { vulnerabilities: counts, dependencies: { total: 906 } } });
  const clean = auditNotice({ status: 0, stdout, stderr: '' });
  assert.equal(clean.complete, true);
  assert.equal(clean.annotation, undefined);
  assert.match(clean.summary, /reported \*\*0 vulnerabilities\*\*/);
  for (const result of [
    { status: 1, stdout: '', stderr: 'HTTP 429' },
    { status: 0, stdout: '{}', stderr: '' },
    { status: 0, stdout: 'null', stderr: '' },
    { status: 1, stdout, stderr: 'Audit failed' },
    { status: 0, stdout: stdout.replace('"total":0', '"total":1'), stderr: '' },
  ]) {
    const notice = auditNotice(result);
    assert.equal(notice.complete, false);
    assert.match(notice.annotation ?? '', /^::warning title=Dependency audit unavailable::/);
    assert.match(notice.summary, /not a clean security assessment/);
  }
});

test('only transient audit infrastructure failures retry; vulnerability and configuration failures stop', () => {
  for (const stderr of ['npm error E429', 'Request was blocked due to exceeding usage of resource \'Count\'', 'npm error ECONNRESET', 'network timeout']) {
    assert.equal(transientAuditFailure({ status: 1, stdout: '', stderr }), true);
  }
  for (const result of [
    { status: 0, stdout: '{}', stderr: '' },
    { status: 1, stdout: JSON.stringify({ vulnerabilities: { fixture: advisory } }), stderr: 'HTTP 429' },
    { status: 1, stdout: JSON.stringify({ error: { code: 'ENOAUDIT', summary: 'Not supported' } }), stderr: '' },
    { status: 1, stdout: '', stderr: 'TLS certificate verification failed' },
  ]) assert.equal(transientAuditFailure(result), false);
});

test('audit retries preserve the complete attempt and respect Retry-After without caching findings', async () => {
  let calls = 0;
  const waits: number[] = [], reports: string[] = [];
  const status = await retryAudit(async () => ++calls < 3
    ? { status: 1, stdout: '', stderr: calls === 1 ? 'npm error E429 Retry-After: 45' : 'npm error E503' }
    : { status: 0, stdout: JSON.stringify({ metadata: { vulnerabilities: { high: 0, critical: 0 } } }), stderr: '' },
  async milliseconds => { waits.push(milliseconds); }, message => reports.push(message));
  assert.equal(status, 0);
  assert.equal(calls, 3);
  assert.deepEqual(waits, [45000, 60000]);
  assert.equal(reports.length, 2);
  assert.ok(reports.every(message => message.includes('Diagnostics remain visible')));
});

test('persistent audit outages fail after bounded retries and real findings never retry', async () => {
  let calls = 0;
  assert.equal(await retryAudit(async () => {
    calls++;
    return { status: 7, stdout: '', stderr: 'npm error ETIMEDOUT' };
  }, async () => {}, () => {}), 7);
  assert.equal(calls, 3);
  calls = 0;
  assert.equal(await retryAudit(async () => {
    calls++;
    return { status: 1, stdout: JSON.stringify({ vulnerabilities: { fixture: advisory } }), stderr: '' };
  }, async () => { throw new Error('Findings cannot retry.'); }, () => {}), 1);
  assert.equal(calls, 1);
});

test('native audits route the corporate proxy to its working feed without changing other registries or policy', () => {
  assert.deepEqual(nativeAuditArguments(registry), ['audit', '--audit-level=high',
    '--registry=https://ms-feed-25.pkgs.visualstudio.com/1es-public/_packaging/npm-public/npm/registry/']);
  for (const address of ['https://registry.npmjs.org/', 'https://registry.example.com/private/',
    'https://packagefeedproxy.microsoft.io.example.com/npm/']) {
    assert.deepEqual(nativeAuditArguments(new URL(address)), ['audit', '--audit-level=high']);
  }
  for (const address of ['http://packagefeedproxy.microsoft.io/npm/',
    'https://fixture:fixture@packagefeedproxy.microsoft.io/npm/']) {
    assert.throws(() => nativeAuditArguments(new URL(address)), /approved HTTPS registry without URL credentials/);
  }
});

test('successful retry instructions serialize both bulk and metadata traffic', async () => {
  let clock = Date.UTC(2026, 0, 1), calls = 0;
  const delays: number[] = [], methods: (string | undefined)[] = [];
  const paced = paceRegistryRequests(async (_url, options) => {
    methods.push(options.method);
    calls++;
    const retry = calls === 1 ? '7' : calls === 2 ? new Date(clock + 4000).toUTCString() : null;
    return Response.json({}, retry ? { headers: { 'Retry-After': retry } } : undefined);
  }, async milliseconds => { delays.push(milliseconds); clock += milliseconds; }, () => clock);
  await Promise.all(['POST', 'GET', 'POST'].map(method => paced(registry, { method })));
  assert.deepEqual(methods, ['POST', 'GET', 'POST']);
  assert.deepEqual(delays, [7000, 4000]);
});

test('proxy batches retain every package version and complete advisory metadata', async () => {
  const inventory = Object.fromEntries(Array.from({ length: 121 }, (_, i) => [`package-${i}`, ['1.0.0', '2.0.0']]));
  const seen: AuditInventory[] = [];
  const result = await batchAudit(inventory, registry, async (url, options) => {
    assert.equal(url.href, 'https://packagefeedproxy.microsoft.io/npm/-/npm/v1/security/advisories/bulk');
    assert.equal(options.method, 'POST');
    if (typeof options.body !== 'string') throw new Error('Expected JSON inventory.');
    const batch = JSON.parse(options.body) as AuditInventory;
    seen.push(batch);
    return Response.json(Object.hasOwn(batch, 'package-120') ? { 'package-120': [advisory] } : {});
  });
  assert.deepEqual(seen.map(batch => Object.keys(batch).length), [25, 25, 25, 25, 21]);
  assert.deepEqual(Object.assign({}, ...seen), inventory);
  assert.deepEqual(result, { 'package-120': [advisory] });
  await assert.rejects(batchAudit(inventory, registry, async () => new Response('Rate limited', { status: 429 })), /HTTP 429/);
  await assert.rejects(batchAudit(inventory, registry, async () => Response.json([])), /Invalid audit response/);
});

test('a package with many versions retains all versions and the union of its advisories', async () => {
  const versions = Array.from({ length: 75 }, (_, i) => `1.0.${i}`);
  const seen: string[] = [];
  let calls = 0;
  const result = await batchAudit({ 'fixture-package': versions }, registry, async (_url, options) => {
    if (typeof options.body !== 'string') throw new Error('Expected JSON inventory.');
    const batch = JSON.parse(options.body) as AuditInventory;
    seen.push(...batch['fixture-package']);
    calls++;
    return Response.json({ 'fixture-package': [advisory, { ...advisory, id: 321 + calls }] });
  });
  assert.deepEqual(seen, versions);
  assert.equal(calls, 2);
  assert.deepEqual(result['fixture-package'].map(item => item.id), [321, 322, 323]);
});

test('upstream refusals preserve the failure status and retry instructions', async () => {
  const transport = await createAuditRegistry(registry, async () =>
    new Response('Rate limited', { status: 429, headers: { 'Retry-After': '2' } }));
  try {
    const response = await fetch(`${transport.url}-/npm/v1/security/advisories/bulk`, {
      method: 'POST', body: JSON.stringify({ 'fixture-package': ['1.0.0'] }),
    });
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('Retry-After'), '2');
    assert.match(await response.text(), /HTTP 429/);
    const metadata = await fetch(`${transport.url}fixture-package`);
    assert.equal(metadata.status, 429);
    assert.equal(metadata.headers.get('Retry-After'), '2');
    assert.equal(await metadata.text(), 'Rate limited');
  } finally { await transport.close(); }
});

test('closing the transport cancels a pending server-requested cooldown', async () => {
  let notify: (() => void) | undefined, calls = 0;
  const started = new Promise<void>(resolve => { notify = resolve; });
  const transport = await createAuditRegistry(registry, async () => {
    calls++;
    notify?.();
    return Response.json({}, { headers: { 'Retry-After': '900' } });
  });
  const request = fetch(`${transport.url}-/npm/v1/security/advisories/bulk`, {
    method: 'POST',
    body: JSON.stringify({ 'fixture-package': Array.from({ length: 51 }, (_, i) => `1.0.${i}`) }),
  });
  const rejected = assert.rejects(request, /fetch failed/);
  try {
    await started;
    await new Promise<void>(resolve => setImmediate(resolve));
  } finally { await transport.close(); }
  await rejected;
  assert.equal(calls, 1);
});

test('the transport handles gzip requests and preserves advisory metadata and client headers', async () => {
  const name = 'fixture-package';
  const clients: string[] = [];
  const commands: (string | null)[] = [];
  const transport = await createAuditRegistry(registry, async (url, options) => {
    const headers = new Headers(options.headers);
    clients.push(headers.get('user-agent') ?? '');
    commands.push(headers.get('npm-command'));
    assert.equal(url.href, 'https://packagefeedproxy.microsoft.io/npm/-/npm/v1/security/advisories/bulk');
    assert.equal(options.method, 'POST');
    return Response.json({ [name]: [advisory] });
  });
  try {
    const response = await fetch(`${transport.url}-/npm/v1/security/advisories/bulk`, {
      method: 'POST', headers: { 'Content-Encoding': 'gzip', 'User-Agent': 'fixture-client', 'npm-command': 'audit' },
      body: gzipSync(JSON.stringify({ [name]: ['1.0.0'] })),
    });
    assert.equal(response.status, 200);
    assert.equal(clients[0], 'fixture-client');
    assert.equal(commands[0], 'audit');
    assert.deepEqual(await response.json(), { [name]: [advisory] });
  } finally {
    await transport.close();
  }
});
import { reportFileTiming } from './file-time-budget.mts';

reportFileTiming(import.meta.url);
