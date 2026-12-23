import { failOnBrowserWarnings } from './warnings.mts';
import type { Page } from '@playwright/test';
import { chromium, expect } from '@playwright/test';

const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined });
const base = process.env["SITE_URL"] ?? 'http://127.0.0.1:4173';
const errors: Array<string> = [];
async function database(page: Page, records?: BrowserSolve[]) {
  return page.evaluate(records => new Promise<BrowserSolve[]>((resolve, reject) => {
    const request = indexedDB.open('smart-cube-timer');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction(records ? ['solves', 'summaries', 'analysis', 'metadata'] : ['solves'], records ? 'readwrite' : 'readonly'), store = tx.objectStore('solves');
      if (records) {
        for (const name of ['summaries', 'analysis', 'metadata'] as const) tx.objectStore(name).clear();
        tx.objectStore('metadata').put({ id: 'summaries', complete: false });
        tx.objectStore('metadata').put({ id: 'revision', value: crypto.randomUUID() });
      }
      records?.forEach(record => store.put(record));
      const read = store.getAll();
      tx.oncomplete = () => { db.close(); resolve(read.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }), records);
}
async function visit(page: Page, name: string) {
  await page.getByRole('navigation', { name: 'CuberPlus', exact: true }).getByRole('link', { name, exact: true }).click();
  await expect(page.getByRole('link', { name, exact: true }).and(page.locator('[aria-current="page"]'))).toBeVisible();
}
async function engine(page: Page) {
  return page.locator('.site-page--timer .cuberplus-page').evaluateHandle(node => {
    const key = Object.keys(node).find((key): key is `__reactFiber$${string}` => key.startsWith('__reactFiber$'));
    if (!key) throw new Error('Timer fiber not found');
    let fiber: TimerTestFiber | null | undefined = (node as HTMLElement & Record<`__reactFiber$${string}`, TimerTestFiber>)[key];
    while (fiber) {
      for (let hook = fiber.memoizedState; hook; hook = hook.next) {
        const value = hook.memoizedState?.current;
        if (typeof value?.phase === 'string' && typeof value?.turn === 'function') return value;
      }
      fiber = fiber.return;
    }
    throw new Error('Timer engine not found');
  });
}
async function clickPoint(page: Page, title: string, label?: number) {
  const canvas = page.getByRole('region', { name: title, exact: true }).locator('canvas');
  await canvas.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1100);
  const point = await canvas.evaluate((node, label) => {
    const key = Object.keys(node).find((key): key is `__reactFiber$${string}` => key.startsWith('__reactFiber$'));
    if (!key) throw new Error('Chart fiber not found');
    let fiber: ChartTestFiber | null | undefined = (node as HTMLCanvasElement)[key];
    while (fiber) {
      for (let hook = fiber.memoizedState; hook; hook = hook.next) {
        const chart = hook.memoizedState?.current;
        if (chart?.canvas !== node) continue;
        const labels = chart.data.labels;
        if (!labels) throw new Error('Chart labels not found');
        const index = label === undefined ? labels.length - 1 : labels.findIndex(value => String(value) === String(label));
        if (index < 0) throw new Error(`Missing chart label ${label}`);
        return { ...chart.getDatasetMeta(0).data[index].getCenterPoint(true), value: chart.data.datasets[0].data[index] };
      }
      fiber = fiber.return;
    }
    throw new Error('Chart not found');
  }, label);
  await canvas.click({ position: { x: point.x, y: point.y } });
  return point.value;
}
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.route('https://www.googletagmanager.com/gtag/js?*', route => route.fulfill({
    contentType: 'application/javascript', body: '',
  }));
  await context.route('https://accounts.google.com/gsi/client', route => route.fulfill({
    contentType: 'application/javascript',
    body: `window.google = { accounts: { oauth2: { initTokenClient() {
      throw new Error('Unexpected sign-in in the offline application smoke test');
    } } } };`,
  }));
  const page = await context.newPage();
  failOnBrowserWarnings(page);
  page.on('pageerror', error => errors.push(error.message));
  let initializations = 0, popups = 0;
  page.on('console', message => { if (message.text().includes('Initializing Timer')) initializations++; });
  page.on('popup', () => popups++);
  await page.goto(base);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(`${base}/sw.js`);
  const registration = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const manifest = await (await fetch('/manifest.webmanifest')).json();
    return { scope: registration.scope, start: manifest.start_url, manifestScope: manifest.scope };
  });
  expect(registration).toEqual({ scope: `${base}/`, start: '/timer/', manifestScope: '/' });
  await visit(page, 'Timer');
  const simulator = page.getByText('Try simulated cube', { exact: true });
  await expect(simulator).toBeEnabled({ timeout: 60000 });
  await simulator.evaluate(button => (button as HTMLElement).click());
  const guided = page.getByRole('button', { name: 'Perform guided move', exact: true });
  const simulate = page.getByRole('button', { name: 'Simulate solve', exact: true });
  await expect(guided).toBeEnabled({ timeout: 60000 });
  for (let i = 0; i < 100 && !await simulate.isEnabled(); i++) await guided.click();
  await expect(simulate).toBeEnabled();
  const originalEngine = await engine(page);
  await visit(page, 'Home');
  await page.locator('.site-page--timer button').filter({ hasText: /^Simulate solve$/ }).evaluate(button => (button as HTMLElement).click());
  await expect.poll(async () => (await database(page)).filter((solve: { status: string; })  => solve.status === 'complete').length, { timeout: 30000 }).toBe(1);
  const [seed] = await database(page);
  await visit(page, 'Smartcube Analyzer');
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  await page.getByRole('button', { name: 'My saved solves', exact: true }).click();
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Daily Fastest Solve', exact: true })).toBeVisible({ timeout: 60000 });
  await visit(page, 'Scrambler');
  await expect(page.getByRole('button', { name: 'Print sheet' })).toBeEnabled({ timeout: 120000 });
  await visit(page, 'Trainer');
  await expect(page.getByRole('button', { name: /OLL Blitz/ })).toBeVisible();
  await visit(page, 'Timer');
  expect(await page.evaluate(({ before, after }) => before === after, { before: originalEngine, after: await engine(page) })).toBe(true);
  expect(initializations).toBe(1);
  for (const name of ['Dismiss personal best', 'Dismiss daily streak'] as const) {
    const buttons = page.getByRole('button', { name, exact: true });
    while (await buttons.count()) await buttons.last().click();
  }
  await page.getByRole('button', { name: 'Bluetooth cube setup', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close cube setup', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Solve history' }).locator('tbody tr')).toHaveCount(1);
  console.log('PASS Timer engine/connection survives all tools and records a solve while hidden');

  const samples = Array.from({ length: 12 }, (_, i) => ({
    ...seed, id: `drilldown-${i}`, duration: [12000, 12999, 13000, 14000, 15000][i % 5], penalty: undefined,
    createdAt: new Date(Date.now() - (12 - i) * 60000).toISOString(),
    moves: seed.moves.map(move => ({ ...move, elapsed: move.elapsed * [12000, 12999, 13000, 14000, 15000][i % 5] / seed.duration })),
  }));
  await database(page, samples);
  await visit(page, 'Smartcube Analyzer');
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  await page.getByRole('button', { name: 'My saved solves', exact: true }).click();
  await expect(page.locator('.clickable-grid').getByRole('columnheader')).toHaveCount(3);
  await expect(page.locator('.clickable-grid').getByRole('row')).toHaveCount(samples.length + 2);
  const count = await clickPoint(page, 'Count of Solves by How Long They Took', 12);
  if (typeof count !== 'number') throw new Error('Missing numeric histogram count');
  const list = page.getByRole('dialog', { name: `12s to <13s (${count} solves)`, exact: true });
  await expect(list).toBeVisible();
  await expect(list.locator('tbody tr')).toHaveCount(count);
  const solveId = await list.locator('tbody tr').first().getAttribute('data-solve-id');
  await list.locator('tbody button').first().click();
  const replay = page.getByRole('dialog', { name: 'Solve replay', exact: true });
  await expect(replay).toBeVisible({ timeout: 60000 });
  if (solveId) await expect(replay.getByLabel('Solve ID', { exact: true })).toContainText(solveId);
  await replay.getByRole('button', { name: 'Close replay', exact: true }).click();
  await list.getByRole('button', { name: 'Close solves', exact: true }).click();
  await clickPoint(page, 'Daily Fastest Solve');
  await expect(replay).toBeVisible({ timeout: 60000 });
  await replay.getByRole('button', { name: 'Close replay', exact: true }).click();
  await page.getByRole('button', { name: /^Open filters/ }).click();
  await expect(page.locator('.offcanvas.show')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('link', { name: 'Timer', exact: true }).and(page.locator('[aria-current="page"]'))).toBeVisible();
  await expect(page.locator('.offcanvas.show:visible')).toHaveCount(0);
  expect(popups).toBe(0);
  console.log('PASS histogram → solve list → inline replay, daily best replay, and hidden filter dialogs');

  await context.setOffline(true);
  const offline = await context.newPage();
  failOnBrowserWarnings(offline);
  offline.on('pageerror', error => errors.push(error.message));
  offline.on('requestfailed', request => { if (new URL(request.url()).origin === base) errors.push(`${request.url()}: ${request.failure()?.errorText}`); });
  for (const [route, name] of [['/', 'Home'], ['/timer/', 'Timer'], ['/analyzer/', 'Smartcube Analyzer'], ['/scrambler/', 'Scrambler'], ['/database/', 'Database'], ['/trainer/', 'Trainer'], ['/options/', 'Options']] as const) {
    await offline.goto(`${base}${route}`);
    await expect(offline.getByRole('link', { name, exact: true }).and(offline.locator('[aria-current="page"]'))).toBeVisible();
    if (name === 'Timer') await expect(offline.getByText('Try simulated cube', { exact: true })).toBeEnabled({ timeout: 60000 });
    if (name === 'Smartcube Analyzer') {
      await offline.getByRole('button', { name: 'Data', exact: true }).click();
      await offline.getByRole('button', { name: 'My saved solves', exact: true }).click();
      await offline.getByRole('button', { name: 'All', exact: true }).click();
      await expect(offline.getByRole('region', { name: 'Daily Fastest Solve', exact: true })).toBeVisible({ timeout: 60000 });
    }
    if (name === 'Scrambler') await expect(offline.getByRole('button', { name: 'Print sheet' })).toBeEnabled({ timeout: 120000 });
    if (name === 'Database') {
      await offline.locator('.database-group').first().locator('.database-group-toggle').click();
      await offline.locator('.database-property > summary').first().click();
      await expect(offline.getByRole('img', { name: 'F2L 1 case', exact: true })).toBeVisible();
    }
  }
  console.log('PASS root-scoped PWA serves every route, local solve analysis and Scrambler generation offline');
  expect(errors).toEqual([]);
} catch (error) {
  if (errors.length) console.error('Browser errors:', errors);
  throw error;
} finally {
  await browser.close();
}
