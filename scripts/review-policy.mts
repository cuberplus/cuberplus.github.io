import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export interface PullRequest {
  number: number;
  state: string;
  user: { login: string };
  head: { sha: string };
  base: { ref: string };
}

export interface Review {
  user: { login: string } | null;
  state: string;
  commit_id: string;
}

export function ownerApproved(author: string, owner: string, sha: string, reviews: readonly Review[]): boolean {
  if (author.toLowerCase() === owner.toLowerCase()) return true;
  const latest = reviews.filter(review =>
    review.user?.login.toLowerCase() === owner.toLowerCase()
      && review.state !== 'PENDING' && review.state !== 'COMMENTED').at(-1);
  return latest?.state === 'APPROVED' && latest.commit_id === sha;
}

interface PolicyEvent {
  pull_request?: PullRequest;
  workflow_run?: { head_sha: string };
}

interface StatusRequest {
  state: 'success' | 'failure';
  context: string;
  description: string;
  target_url: string;
}

interface StatusResult {
  id: number;
  state: string;
  context: string;
}

interface ReviewRequest {
  reviewers: string[];
}

interface ReviewRequestResult {
  requested_reviewers: { login: string }[];
}

async function enforcePolicy(): Promise<void> {
  const token = process.env['GITHUB_TOKEN'], repository = process.env['GITHUB_REPOSITORY'];
  const eventPath = process.env['GITHUB_EVENT_PATH'], owner = process.env['REQUIRED_REVIEWER'];
  if (!token || !repository || !eventPath || !owner) throw new Error('Missing review-policy configuration.');
  const event = JSON.parse(readFileSync(eventPath, 'utf8')) as PolicyEvent;
  const request = async <T,>(path: string, method = 'GET', body?: StatusRequest | ReviewRequest): Promise<T> => {
    const response = await fetch(`https://api.github.com/repos/${repository}/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error(`GitHub policy request failed: ${method} ${path} (${response.status})`);
    return await response.json() as T;
  };
  const pages = async <T,>(path: string): Promise<T[]> => {
    const values: T[] = [];
    for (let page = 1; ; page++) {
      const batch = await request<T[]>(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
      values.push(...batch);
      if (batch.length < 100) return values;
    }
  };
  const pulls = event.pull_request ? [event.pull_request]
    : event.workflow_run ? await pages<PullRequest>(`commits/${event.workflow_run.head_sha}/pulls`)
      : await pages<PullRequest>('pulls?state=open&base=main');
  for (const candidate of pulls) {
    const pull = await request<PullRequest>(`pulls/${candidate.number}`);
    if (pull.state !== 'open' || pull.base.ref !== 'main') continue;
    const reviews = await pages<Review>(`pulls/${pull.number}/reviews`);
    const approved = ownerApproved(pull.user.login, owner, pull.head.sha, reviews);
    await request<StatusResult>(`statuses/${pull.head.sha}`, 'POST', {
      state: approved ? 'success' : 'failure', context: 'Required owner review',
      description: approved ? 'Owner-authored PR or current owner approval.'
        : `Approval from ${owner} is required for this commit.`,
      target_url: `https://github.com/${repository}/pull/${pull.number}`,
    });
    if (!approved) {
      await request<ReviewRequestResult>(`pulls/${pull.number}/requested_reviewers`, 'POST', { reviewers: [owner] });
    }
    console.log(`PR #${pull.number}: ${approved ? 'review requirement satisfied' : `waiting for ${owner} approval`}.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await enforcePolicy();
