import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { incrementVersion, releaseVersion } from './check-release.mts';

const workflow = '.github/workflows/review-policy.yml';
const events = ['pull_request_target', 'workflow_run', 'workflow_dispatch'];
const policyName = 'Allow trusted owner review workflow events';
export interface OwnerPolicy {
  name: string; target: string; enforcement: string;
  conditions?: { workflow_path?: { include: string[]; exclude: string[] } };
  rules?: { type: string; parameters?: { allowed_events?: string[] } }[];
}
type PolicyApi = (path: string, method?: string, body?: OwnerPolicy) => string;

export function ownerPolicyMatches(policy: OwnerPolicy): boolean {
  const paths = policy.conditions?.workflow_path;
  const rule = policy.rules?.[0];
  return policy.target === 'actions' && policy.enforcement === 'active'
    && paths?.include.length === 1 && paths.include[0] === workflow && paths.exclude.length === 0
    && policy.rules?.length === 1 && rule?.type === 'restrict_action_events'
    && rule.parameters?.allowed_events?.length === events.length
    && events.every(event => rule.parameters?.allowed_events?.includes(event));
}

export function ensureOwnerPolicy(repository: string, api: PolicyApi): boolean {
  const path = `repos/${repository}/actions/policies`;
  let id: number | undefined;
  for (let page = 1; ; page++) {
    const listing = JSON.parse(api(`${path}?per_page=100&page=${page}`)) as { policies: { id: number; name: string }[] };
    id = listing.policies.find(policy => policy.name === policyName)?.id;
    if (id !== undefined || listing.policies.length < 100) break;
  }
  if (id !== undefined && ownerPolicyMatches(JSON.parse(api(`${path}/${id}`)) as OwnerPolicy)) return false;
  const desired: OwnerPolicy = { name: policyName, target: 'actions', enforcement: 'active',
    conditions: { workflow_path: { include: [workflow], exclude: [] } },
    rules: [{ type: 'restrict_action_events', parameters: { allowed_events: events } }] };
  const saved = JSON.parse(api(id === undefined ? path : `${path}/${id}`, id === undefined ? 'POST' : 'PUT', desired)) as OwnerPolicy;
  if (!ownerPolicyMatches(saved)) throw new Error('The scoped owner-review event policy was not restored.');
  return true;
}

export function releasePlan(base: string, current: string, branch: string, summary: string) {
  const previous = releaseVersion(base), existing = releaseVersion(current);
  const oldParts = previous.split('.').map(Number), parts = existing.split('.').map(Number);
  const changed = parts.findIndex((part, index) => part !== oldParts[index]);
  const version = changed >= 0 && parts[changed] > oldParts[changed] ? existing : incrementVersion(previous);
  const description = summary.trim();
  const slug = description.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!slug) throw new Error('Provide a nonempty release summary.');
  const prefix = `release/${version}/`;
  return { version, bump: version !== existing, title: `Release ${version}: ${description}`,
    branch: branch.startsWith(prefix) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(branch.slice(prefix.length))
      ? branch : `${prefix}${slug}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const summary = process.argv.slice(2).join(' ');
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const gh = (...args: string[]) => execFileSync('gh', args, { encoding: 'utf8' }).trim();
  if (gh('api', 'user', '--jq', '.login') !== 'mpfeifer1') throw new Error('Use the renewable mpfeifer1 GitHub CLI login before preparing a release.');
  git('fetch', 'origin');
  const plan = releasePlan(git('show', 'origin/main:shared/config/version.ts'),
    readFileSync('shared/config/version.ts', 'utf8'), git('branch', '--show-current'), summary);
  const repository = gh('repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner');
  const secrets = JSON.parse(gh('secret', 'list', '--json', 'name')) as { name: string }[];
  for (const name of ['VITE_GOOGLE_CLIENT_ID', 'VITE_GOOGLE_DRIVE_API_KEY']) {
    if (!secrets.some(secret => secret.name === name)) throw new Error(`Missing Actions secret ${name}; configure production before releasing.`);
  }
  const repaired = ensureOwnerPolicy(repository, (path, method = 'GET', body) => execFileSync('gh',
    ['api', '-H', 'X-GitHub-Api-Version: 2026-03-10', '--method', method, path, ...(body ? ['--input', '-'] : [])],
    { encoding: 'utf8', ...(body ? { input: JSON.stringify(body) } : {}) }));
  if (repaired) gh('workflow', 'run', 'review-policy.yml', '--ref', 'main');
  if (git('branch', '--show-current') !== plan.branch) git('switch', '-c', plan.branch);
  if (plan.bump) {
    const windows = process.platform === 'win32';
    execFileSync(windows ? process.env['ComSpec'] ?? 'cmd.exe' : 'npm',
      windows ? ['/d', '/s', '/c', `npm run version:bump -- ${plan.version}`] : ['run', 'version:bump', '--', plan.version], { stdio: 'inherit' });
  }
  console.info(`Prepared ${plan.branch}\nUse this exact commit and PR title: ${plan.title}\nOwner policy and production secret names verified.`);
}
