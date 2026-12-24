import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

interface CompletedRun {
  conclusion: string | null;
  event: string;
  head_branch: string;
  head_sha: string;
}

export function canDeploy(run: CompletedRun, mainSha: string): boolean {
  return run.conclusion === 'success' && run.event === 'push'
    && run.head_branch === 'main' && run.head_sha === mainSha;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const token = process.env['GITHUB_TOKEN'], repository = process.env['GITHUB_REPOSITORY'];
  const eventPath = process.env['GITHUB_EVENT_PATH'], output = process.env['GITHUB_OUTPUT'];
  if (!token || !repository || !eventPath || !output) throw new Error('Missing deployment gate configuration.');
  const event = JSON.parse(readFileSync(eventPath, 'utf8')) as { workflow_run: CompletedRun };
  const response = await fetch(`https://api.github.com/repos/${repository}/branches/main`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (!response.ok) throw new Error(`Cannot verify main before deployment (${response.status}).`);
  const branch = await response.json() as { commit: { sha: string } };
  const deploy = canDeploy(event.workflow_run, branch.commit.sha);
  appendFileSync(output, `deploy=${deploy}\n`);
  console.log(deploy ? 'Deploying the tested current main artifact.' : 'Skipping failed, non-main, or stale CI.');
}
