import { failOnBrowserWarnings } from './warnings.mts';
import { chromium, expect } from '@playwright/test';
import { gzipSync, gunzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Solve } from '../../timer/src/Core/engine';
import type { Settings } from '../../src/cloud/backupSettings';

const base = process.env["SITE_URL"] ?? 'http://127.0.0.1:4173';
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined });
const solved = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';
const solve = (id: string, duration: number): Solve => ({
  version: 1, appVersion: '1.1.5', id, session: 'Practice', createdAt: '2026-11-05T00:00:00.000Z',
  device: 'Synthetic test cube', scramble: "R R'", startFacelets: solved, duration,
  status: 'complete', reason: '', timingBasis: 'host',
  moves: [
    { move: 'R', elapsed: 0, hostTime: 1000, localTimestamp: 1000, cubeTimestamp: null },
    { move: "R'", elapsed: duration, hostTime: 1000 + duration, localTimestamp: 1000 + duration, cubeTimestamp: null },
  ],
});
const pack = (solves: Solve[]) => ({
  format: 'timer-v2',
  solves: solves.map(({ moves, ...record }) => ({ ...record, moves: moves.map(turn => [turn.move, turn.elapsed, turn.hostTime, turn.localTimestamp, turn.cubeTimestamp]) })),
});
let remote: { format: string; savedAt: string; timer: ReturnType<typeof pack>; settings: Settings; deletedSolveIds?: string[] } = {
  format: 'cuberplus-cloud-v1', savedAt: '2026-11-05T00:00:00.000Z',
  timer: pack([solve('shared', 12000), solve('cloud-only', 15000), solve('cloud-only', 15000)]),
  settings: { theme: 'light' },
};
let uploaded: typeof remote | undefined, uploads = 0;
let apiRequests = 0;
let holdDownload = false;
let sharedFiles = [
  { id: 'public-average', name: 'CuberPlus average 2026-12-24T12:00:00.000Z.json', appProperties: { cuberplusTitle: 'Ao1000 - 12.234', cuberplusCount: '1000' } },
  { id: 'public-solve', name: 'CuberPlus solve 2026-12-24T13:00:00.000Z.json', appProperties: { cuberplusTitle: 'Single - 10.345', cuberplusCount: '1' } },
];
let publicCatalog = [{ id: 'public-catalog', name: 'CuberPlus public solve catalog.json' }];
let releaseUpload!: () => void;
const uploadGate = new Promise<void>(resolve => { releaseUpload = resolve; });
let releaseDownload!: () => void;
const downloadGate = new Promise<void>(resolve => { releaseDownload = resolve; });
const errors: Array<string> = [], cspErrors: Array<string> = [];
try {
  const context = await browser.newContext();
  await context.addInitScript(origin => {
    if (location.origin === origin) localStorage.setItem('theme', 'dark');
  }, new URL(base).origin);
  const transferUrl = 'https://my.microsoftpersonalcontent.com/personal/synthetic-transfer';
  const transfers: Array<string> = [];
  await context.route('https://my.microsoftpersonalcontent.com/**', async route => {
    const request = route.request();
    const headers = {
      'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-range',
      'Access-Control-Allow-Methods': 'GET,PUT,OPTIONS',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    expect(request.headers()["authorization"]).toBeUndefined();
    transfers.push(request.method());
    if (request.method() === 'PUT') expect(request.postData()).toBe('synthetic-bytes');
    return route.fulfill({ status: request.method() === 'PUT' ? 201 : 200, headers, body: 'synthetic-bytes' });
  });
  await context.route('https://accounts.google.com/gsi/client', route => route.fulfill({
    contentType: 'application/javascript',
    body: `window.google = { accounts: { oauth2: { initTokenClient: options => ({
      requestAccessToken: () => options.callback({
        access_token: 'synthetic-browser-test-token', expires_in: 3600,
        scope: 'https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/drive.file'
      })
    }) } } };`,
  }));
  await context.route('https://www.googleapis.com/**', async route => {
    const request = route.request(), url = new URL(request.url());
    const headers = {
      'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization,content-type,if-match,x-upload-content-type',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS', 'Access-Control-Expose-Headers': 'ETag,Location',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    apiRequests++;
    expect(request.headers()["authorization"]).toBe('Bearer synthetic-browser-test-token');
    if (url.pathname === '/drive/v3/files') return route.fulfill({ headers, json: {
      files: url.searchParams.get('spaces') === 'appDataFolder' ? [{ id: 'test-backup' }]
        : url.searchParams.get('q')?.includes('cuberplusCatalog') ? publicCatalog : sharedFiles,
    } });
    if (request.method() === 'DELETE') {
      const id = url.pathname.split('/').at(-1);
      sharedFiles = sharedFiles.filter(file => file.id !== id);
      publicCatalog = publicCatalog.filter(file => file.id !== id);
      return route.fulfill({ status: 204, headers });
    }
    if (url.pathname === '/drive/v3/files/public-catalog') return route.fulfill({ headers,
      json: { format: 'cuberplus-catalog-v1', solves: { ['a'.repeat(64)]: solve('public-recording', 10345) } },
    });
    if (url.pathname === '/drive/v3/files/test-backup') {
      if (holdDownload) await downloadGate;
      return route.fulfill({
        headers: { ...headers, ETag: `"revision-${uploads}"` }, contentType: 'application/gzip', body: gzipSync(JSON.stringify(remote)),
      });
    }
    if (url.pathname === '/upload/drive/v3/files/test-backup') {
      expect(request.method()).toBe('PATCH');
      expect(request.headers()['if-match']).toBe(`"revision-${uploads}"`);
      return route.fulfill({ headers: { ...headers, Location: 'https://www.googleapis.com/upload/test-session' }, json: {} });
    }
    if (url.pathname === '/upload/test-session') {
      await uploadGate;
      const body = request.postDataBuffer();
      if (!body) throw new Error('Missing backup upload body');
      uploaded = JSON.parse(gunzipSync(body).toString()) as typeof remote;
      if (!uploaded) throw new Error('Missing uploaded backup');
      remote = uploaded; uploads++;
      return route.fulfill({ headers, json: { id: 'test-backup' } });
    }
    throw new Error(`Unexpected cloud request: ${request.method()} ${request.url()}`);
  });
  const page = await context.newPage();
  const openManager = async () => {
    await page.getByRole('button', { name: 'Manage backups', exact: true }).click();
    const manager = page.getByRole('dialog', { name: 'Manage backups', exact: true });
    await expect(manager.getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled();
    return manager;
  };
  const restoreBackup = async () => {
    const manager = await openManager();
    await manager.getByRole('button', { name: 'Restore backup', exact: true }).click();
    await Promise.all([page.waitForEvent('load'),
      page.getByRole('dialog', { name: 'Restore cloud backup?', exact: true }).getByRole('button', { name: 'Restore', exact: true }).click()]);
  };
  failOnBrowserWarnings(page);
  page.on('pageerror', failure => errors.push(failure.message));
  page.on('console', event => { if (/Content Security Policy|violates.*directive/.test(event.text())) cspErrors.push(event.text()); });
  await page.goto(`${base}/options/`);
  expect(await page.evaluate(async url => {
    const download = await (await fetch(url)).text();
    const upload = await fetch(url, { method: 'PUT', headers: { 'Content-Range': 'bytes 0-14/15' }, body: 'synthetic-bytes' });
    return [download, upload.status];
  }, transferUrl)).toEqual(['synthetic-bytes', 201]);
  expect(transfers).toEqual(['GET', 'PUT']);
  await page.getByRole('button', { name: 'Developer options', exact: true }).click();
  const developerOptions = page.locator('.settings-section').filter({ has: page.getByRole('button', { name: 'Developer options', exact: true }) });
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await developerOptions.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    for (const name of ['Timer tools', 'Timer notifications', 'Management dialogs', 'Cloud backup notifications', 'Import notifications', 'CSV export notifications']) {
      await expect(developerOptions.getByRole('group', { name, exact: true })).toBeVisible();
    }
    if (process.env["NOV27_SCREENSHOTS"]) await developerOptions.screenshot({ path: join(process.env["NOV27_SCREENSHOTS"], `developer-options-${width}.png`) });
  }
  const beforePreviews = await page.evaluate(() => ({ ...localStorage }));
  await page.getByRole('button', { name: 'Preview Manage Backups', exact: true }).click();
  const previewBackup = page.getByRole('dialog', { name: 'Manage backups', exact: true });
  await expect(previewBackup.getByRole('heading', { name: 'Daily practice', exact: true })).toBeVisible();
  await expect(previewBackup.getByText('Simulated data', { exact: true })).toBeVisible();
  await previewBackup.getByRole('button', { name: 'Delete Daily practice', exact: true }).click();
  const previewDelete = page.getByRole('dialog', { name: 'Delete Daily practice?', exact: true });
  await previewDelete.getByRole('button', { name: 'Close delete daily practice?', exact: true }).click();
  await expect(previewDelete).not.toBeVisible();
  await expect(previewBackup).toBeVisible();
  await expect(previewBackup.getByRole('button', { name: 'Delete Daily practice', exact: true })).toBeFocused();
  await previewBackup.getByRole('button', { name: 'Restore Old phone', exact: true }).click();
  const previewRestore = page.getByRole('dialog', { name: 'Restore Old phone?', exact: true });
  await previewRestore.getByRole('button', { name: 'Close restore old phone?', exact: true }).click();
  await expect(previewRestore).not.toBeVisible();
  await expect(previewBackup).toBeVisible();
  await expect(previewBackup.getByRole('button', { name: 'Restore Old phone', exact: true })).toBeFocused();
  await previewBackup.getByRole('button', { name: 'Delete Daily practice', exact: true }).click();
  await previewDelete.getByRole('radio', { name: 'Both', exact: true }).check();
  await previewDelete.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(previewBackup.getByRole('heading', { name: 'Daily practice', exact: true })).not.toBeVisible();
  await previewBackup.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(previewBackup.getByRole('heading', { name: 'Daily practice', exact: true })).not.toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Preview Manage Shared Solves', exact: true }).click();
  const previewShares = page.getByRole('dialog', { name: 'Shared solves and averages', exact: true });
  await expect(previewShares.getByRole('heading', { name: 'Ao1000 - 12.234' })).toBeVisible();
  await expect(previewShares.getByText('Simulated data', { exact: true })).toBeVisible();
  await previewShares.getByRole('button', { name: 'Delete all shared data', exact: true }).click();
  await page.getByRole('dialog', { name: 'Delete all shared data?', exact: true }).getByRole('button', { name: 'Delete all shared data', exact: true }).click();
  await expect(previewShares.getByText('No published snapshots in this account.')).toBeVisible();
  await page.keyboard.press('Escape');
  expect(apiRequests).toBe(0);
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(beforePreviews);
  await expect(page.getByRole('heading', { name: /^Cloud backup/ })).toBeVisible();
  await page.getByRole('button', { name: 'Cloud backup', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Connect Google Drive' })).toBeEnabled();
  await page.evaluate(async solves => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('smart-cube-timer', 2);
      request.onupgradeneeded = () => request.result.createObjectStore('solves', { keyPath: 'id' });
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result, transaction = db.transaction('solves', 'readwrite');
        solves.forEach(solve => transaction.objectStore('solves').put(solve));
        transaction.oncomplete = () => { db.close(); resolve(); };
        transaction.onerror = () => { db.close(); reject(transaction.error); };
      };
    });
    localStorage.setItem('cuberplus-database-favorites', '["F2L-1:R U2 R\'"]');
    localStorage.setItem('cuberplus-custom-algorithms', '{"F2L-1":["F R U R\' U\' F\'"]}');
    localStorage.setItem('unrelated-secret', 'synthetic-do-not-back-up');
  }, [solve('shared', 10000), solve('local-only', 18000)]);
  await page.getByRole('button', { name: 'Connect Google Drive' }).click();
  const firstManager = await openManager();
  holdDownload = true;
  await firstManager.getByRole('button', { name: 'Back up now' }).click();
  await page.getByRole('button', { name: 'Close manage backups' }).click();
  const progress = page.getByRole('progressbar', { name: 'Cloud backup progress' });
  await expect(progress).toHaveAttribute('max', '100');
  const notice = page.getByRole('region', { name: 'Notifications', exact: true }).getByRole('status', { name: 'Cloud backup', exact: true });
  await expect(notice).toContainText('Checking existing cloud backup');
  await expect(page.locator('.backup-indicator--working')).toBeVisible();
  const firstValue = Number(await progress.getAttribute('value'));
  await expect.poll(async () => Number(await progress.getAttribute('value'))).toBeGreaterThan(firstValue);
  expect(Number(await progress.getAttribute('value'))).toBeLessThan(100);
  releaseDownload();
  await expect(notice).toContainText('Uploading 3 solves');
  await expect(notice).toContainText(/Estimated \d+% - 3 solves/);
  const uploadValue = Number(await progress.getAttribute('value'));
  await expect.poll(async () => Number(await progress.getAttribute('value'))).toBeGreaterThan(uploadValue);
  for (const width of [1440, 390, 320] as const) {
    await page.setViewportSize({ width, height: 1000 });
    await expect(progress).toBeVisible();
    expect(Number(await progress.getAttribute('value'))).toBeLessThan(100);
    const bounds = await progress.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (process.env["NOV27_SCREENSHOTS"]) {
      mkdirSync(process.env["NOV27_SCREENSHOTS"], { recursive: true });
      await page.screenshot({ path: join(process.env["NOV27_SCREENSHOTS"], `backup-progress-${width}.png`) });
    }
  }
  releaseUpload();
  await expect(notice).toContainText('Backed up 3 solves');
  await expect(page.locator('.backup-indicator--done')).toBeVisible();
  await expect(notice).toContainText('Backup complete');
  await expect(progress).toHaveAttribute('value', '100');
  expect(uploads).toBe(1);
  if (!uploaded) throw new Error('Backup was not uploaded');
  expect(uploaded!.timer.solves.map(solve => solve.id).sort()).toEqual(['cloud-only', 'local-only', 'shared']);
  expect(uploaded.timer.solves.find(solve => solve.id === 'shared')?.duration).toBe(10000);
  expect(uploaded!.settings['cuberplus-database-favorites']).toContain('F2L-1');
  expect(uploaded!.settings['cuberplus-custom-algorithms']).toContain('F2L-1');
  expect(uploaded!.settings).not.toHaveProperty('unrelated-secret');
  expect(uploaded!.settings).not.toHaveProperty('cuberplus-cloud-backup-timings-v1');
  remote = {
    ...uploaded, timer: pack([solve('shared', 9000), solve('cloud-only', 15000), solve('restored', 20000), solve('shared', 8000)]),
    settings: { ...uploaded!.settings, theme: 'dark', 'timer-time-precision': '3', 'timer-sessions': '["Cloud practice"]' },
  };
  await restoreBackup();
  await page.getByRole('button', { name: 'General', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Time precision' })).toHaveValue('3');
  await page.getByRole('button', { name: 'Cloud backup', exact: true }).click();
  const readHistory = (target = page) => target.evaluate(() => new Promise<Solve[]>((resolve, reject) => {
    const request = indexedDB.open('smart-cube-timer');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result, read = db.transaction('solves').objectStore('solves').getAll();
      read.onsuccess = () => { db.close(); resolve(read.result); };
      read.onerror = () => { db.close(); reject(read.error); };
    };
  }));
  let history = await readHistory();
  expect(history.map(solve => solve.id).sort()).toEqual(['cloud-only', 'local-only', 'restored', 'shared']);
  expect(history.find(solve => solve.id === 'shared')?.duration).toBe(8000);
  expect(await page.evaluate(() => localStorage.getItem('timer-sessions'))).toBe('["Cloud practice"]');
  await page.getByRole('button', { name: 'Connect Google Drive' }).click();
  await restoreBackup();
  await page.getByRole('button', { name: 'Cloud backup', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Connect Google Drive' })).toBeEnabled();
  history = await readHistory();
  expect(history).toHaveLength(4);
  await page.getByRole('checkbox', { name: /every 100 solves/ }).check();
  await page.getByRole('checkbox', { name: 'Back up after a PB', exact: true }).check();
  await page.reload();
  await page.getByRole('button', { name: 'Cloud backup', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: /every 100 solves/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Back up after a PB', exact: true })).toBeChecked();
  for (const width of [1440, 390, 320] as const) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.getByRole('button', { name: 'Connect Google Drive' })).toBeVisible();
    const buttons = await page.locator('.cloud-connection-actions > button').evaluateAll(nodes => nodes.map(node => {
      const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height };
    }));
    expect(buttons).toHaveLength(3);
    expect(buttons.every((button, index) => !index || button.y >= buttons[index - 1].y + buttons[index - 1].height)).toBe(true);
    expect(buttons.every(button => Math.abs(button.width - buttons[0].width) < 1 && Math.abs(button.x - buttons[0].x) < 1)).toBe(true);
    expect(await page.locator('.cloud-connection-actions > button').evaluateAll(nodes => nodes.every(node => getComputedStyle(node).textAlign === 'start'))).toBe(true);
    if (width === 1440) expect(buttons[0].width).toBeLessThan(350);
  }
  await expect(page.getByRole('combobox', { name: 'Backup provider' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Connect Microsoft OneDrive' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Connect Google Drive' }).click();
  const managed = ['Cloud target', 'Local target', 'Both target'].map(name => ({ ...solve(name, 18000), session: name }));
  remote = { ...remote, timer: { ...remote.timer, solves: [...remote.timer.solves, ...pack(managed).solves] } };
  await page.evaluate(async solves => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('smart-cube-timer');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result, tx = db.transaction(['solves', 'summaries', 'metadata'], 'readwrite');
        for (const solve of solves) tx.objectStore('solves').put(solve);
        tx.objectStore('summaries').clear();
        tx.objectStore('metadata').clear();
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });
  }, managed);
  let manager = await openManager();
  await expect(manager.getByRole('heading', { name: 'Cloud target', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Close manage backups');
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await manager.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    if (process.env["NOV27_SCREENSHOTS"]) await page.screenshot({ path: join(process.env["NOV27_SCREENSHOTS"], `backup-manager-${width}.png`) });
  }
  await page.keyboard.press('Escape');
  await expect(manager).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Manage backups', exact: true })).toBeFocused();
  manager = await openManager();
  const deleteSession = async (name: string, target: 'Cloud only' | 'This device only' | 'Both') => {
    await manager.getByRole('button', { name: `Delete ${name}`, exact: true }).click();
    const confirmation = page.getByRole('dialog', { name: `Delete ${name}?`, exact: true });
    await confirmation.getByRole('radio', { name: target, exact: true }).check();
    await confirmation.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(confirmation).not.toBeVisible();
  };
  await deleteSession('Cloud target', 'Cloud only');
  expect(remote.timer.solves.some(solve => solve.id === 'Cloud target')).toBe(false);
  expect((await readHistory()).some(solve => solve.id === 'Cloud target')).toBe(true);
  await manager.getByRole('button', { name: 'Back up now', exact: true }).click();
  await expect(manager.getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled();
  expect(remote.timer.solves.some(solve => solve.id === 'Cloud target')).toBe(false);
  expect(remote.format).toBe('cuberplus-cloud-v2');
  await deleteSession('Local target', 'This device only');
  expect(remote.timer.solves.some(solve => solve.id === 'Local target')).toBe(true);
  expect((await readHistory()).some(solve => solve.id === 'Local target')).toBe(false);
  await manager.getByRole('button', { name: 'Restore Local target', exact: true }).click();
  const sessionRestore = page.getByRole('dialog', { name: 'Restore Local target?', exact: true });
  await sessionRestore.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(sessionRestore).not.toBeVisible();
  expect((await readHistory()).some(solve => solve.id === 'Local target')).toBe(true);
  await deleteSession('Local target', 'This device only');
  await deleteSession('Both target', 'Both');
  expect(remote.timer.solves.some(solve => solve.id === 'Both target')).toBe(false);
  expect((await readHistory()).some(solve => solve.id === 'Both target')).toBe(false);
  await deleteSession('Cloud target', 'This device only');
  await deleteSession('Local target', 'Cloud only');
  await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Close manage backups' }).click()]);
  await page.getByRole('button', { name: 'Cloud backup', exact: true }).click();
  await page.getByRole('button', { name: 'Manage Google Drive shared solves' }).click();
  const sharedManager = page.getByRole('dialog', { name: 'Shared solves and averages' });
  await expect(sharedManager.getByRole('heading', { name: 'Ao1000 - 12.234' })).toBeVisible();
  await expect(sharedManager.getByRole('heading', { name: 'Single - 10.345', exact: true })).toBeVisible();
  await expect(sharedManager.getByText(/^1000 solves/)).toBeVisible();
  await expect(sharedManager.getByText(/^1 solve ·/)).toBeVisible();
  await expect(sharedManager.getByText('public-average', { exact: true })).toBeVisible();
  await expect(sharedManager.getByText('public-solve', { exact: true })).toBeVisible();
  expect(await sharedManager.locator('a').evaluateAll(links => links.every(link => !getComputedStyle(link).textDecorationLine.includes('underline')))).toBe(true);
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await sharedManager.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    if (process.env["NOV27_SCREENSHOTS"]) await page.screenshot({ path: join(process.env["NOV27_SCREENSHOTS"], `shared-manager-${width}.png`) });
  }
  await sharedManager.getByRole('button', { name: /^Revoke link for Ao1000/ }).click();
  await page.getByRole('dialog', { name: 'Revoke shared link?' }).getByRole('button', { name: 'Revoke link', exact: true }).click();
  await expect(sharedManager.getByRole('heading', { name: 'Ao1000 - 12.234' })).not.toBeVisible();
  expect(publicCatalog).toHaveLength(1);
  await sharedManager.getByRole('button', { name: /^Remove link and solve for Single/ }).click();
  await page.getByRole('dialog', { name: 'Remove link and solve?', exact: true }).getByRole('button', { name: 'Remove link and solve', exact: true }).click();
  await expect(sharedManager.getByRole('heading', { name: 'Single - 10.345' })).not.toBeVisible();
  expect(publicCatalog).toHaveLength(0);
  await sharedManager.getByRole('button', { name: 'Delete all shared data', exact: true }).click();
  await page.getByRole('dialog', { name: 'Delete all shared data?' }).getByRole('button', { name: 'Delete all shared data', exact: true }).click();
  await expect(sharedManager.getByText('No published snapshots in this account.')).toBeVisible();
  expect(publicCatalog).toHaveLength(0);
  expect(remote.timer.solves.some(solve => solve.id === 'shared')).toBe(true);
  await page.keyboard.press('Escape');
  const sessionSettings = {
    'timer-sessions': '["Empty training"]',
    'timer-session-scramblers': '{"Empty training":"2-gen"}',
    'selected-session': 'Empty training',
  };
  await page.evaluate(settings => Object.entries(settings).forEach(([key, value]) => localStorage.setItem(key, value)), sessionSettings);
  await page.goto(`${base}/timer/`);
  await expect(page.locator('#history-session')).toBeEnabled();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('button').filter({ hasText: /^Export JSON$/ }).dispatchEvent('click'),
  ]);
  const contents = await readFile(await download.path());
  const manual = JSON.parse(contents.toString());
  expect(manual.settings).toMatchObject(sessionSettings);
  for (const key of ['unrelated-secret', 'timer-pb-daily-records', 'cuberplus-cloud-provider', 'cuberplus-cloud-progress', 'cuberplus-cloud-backup-timings-v1'] as const) {
    expect(manual.settings).not.toHaveProperty(key);
  }
  const restoredContext = await browser.newContext(), restoredPage = await restoredContext.newPage();
  failOnBrowserWarnings(restoredPage);
  restoredPage.on('pageerror', failure => errors.push(failure.message));
  await restoredPage.goto(`${base}/timer/`);
  await expect(restoredPage.locator('#history-session')).toBeEnabled();
  await restoredPage.evaluate(() => localStorage.setItem('cuberplus-cloud-provider', 'google'));
  await Promise.all([
    restoredPage.waitForEvent('load'),
    restoredPage.locator('input[type="file"]').setInputFiles({ name: 'complete-backup.json', mimeType: 'application/json', buffer: contents }),
  ]);
  expect(await restoredPage.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(sessionSettings))).toEqual(sessionSettings);
  expect(await restoredPage.evaluate(() => localStorage.getItem('cuberplus-cloud-provider'))).toBe('google');
  await expect(restoredPage.getByRole('combobox', { name: 'Session history', exact: true })).toHaveValue('Empty training');
  const restoredSolves = await readHistory(restoredPage);
  expect(restoredSolves.map(solve => solve.id).sort()).toEqual(['cloud-only', 'local-only', 'restored', 'shared']);
  expect(restoredSolves.every(solve => solve.moves.length === 2)).toBe(true);
  await restoredContext.close();
  expect(errors).toEqual([]);
  expect(cspErrors).toEqual([]);
  console.log('Backup browser regressions passed: cloud merge/restore, session deletion targets, durable cloud deletions, shared management cards, keyboard dismissal, responsive modals, manual JSON round-trip, recordings and provider setup.');
} finally {
  await browser.close();
}
