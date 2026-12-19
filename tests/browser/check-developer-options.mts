import { failOnBrowserWarnings } from './warnings.mts';
import { chromium, expect } from '@playwright/test';

const base = process.env["SITE_URL"] ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined });
try {
  const context = await browser.newContext();
  await context.addInitScript(() => localStorage.setItem('show-fluency', 'true'));
  const page = await context.newPage();
  failOnBrowserWarnings(page);
  const failedWorkers: Array<string> = [], workerURLs = [];
  page.on('requestfailed', request => {
    if (request.url().includes('search-worker-entry')) failedWorkers.push(request.url());
  });
  page.on('worker', worker => workerURLs.push(worker.url()));
  await page.goto(base);
  const manifest = await page.evaluate(async () => {
    const url = (document.querySelector('link[rel="manifest"]')! as HTMLAnchorElement).href;
    return (await fetch(url)).json();
  });
  expect(manifest.id).toBe('/');
  expect(manifest.scope).toBe('/');
  expect(manifest.start_url).toBe('/timer/');
  await page.goto(new URL(manifest.start_url, base).href);
  await expect(page.getByRole('heading', { name: 'Timer', exact: true })).toBeVisible();
  console.log('PWA manifest keeps id/scope "/" and launches successfully into /timer/.');
  await page.goto(`${base}/options/`);
  await page.getByRole('button', { name: 'Developer options', exact: true }).click();
  for (const name of ['Enable simulated cube', 'Enable JSON backup controls', 'Preview backup failure', 'Preview backup in progress', 'Preview completed backup', 'Preview PB'] as const) {
    const control = page.getByRole(name.startsWith('Enable') ? 'checkbox' : 'button', { name, exact: true });
    const help = control.locator(name.startsWith('Enable') ? 'xpath=../..' : 'xpath=..').locator('.info-tip');
    await help.scrollIntoViewIfNeeded();
    await help.focus();
    await expect(help).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('tooltip', { name: (await help.getAttribute('aria-label'))!, exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(help).toHaveAttribute('aria-expanded', 'false');
  }
  console.log('All six developer controls have keyboard-accessible, Escape-dismissible help tooltips.');
  await page.getByRole('button', { name: 'Preview backup failure' }).click();
  await page.getByRole('button', { name: 'Preview PB', exact: true }).click();
  const stack = page.getByRole('region', { name: 'Notifications' });
  await expect(stack.getByRole('alert', { name: 'Cloud backup' })).toBeVisible();
  await expect(stack.getByRole('status', { name: 'Personal best' })).toBeVisible();
  for (const width of [1280, 390] as const) {
    await page.setViewportSize({ width, height: 900 });
    const actions = await stack.locator('.notification-actions .btn').evaluateAll(nodes => nodes.map(node => {
      const style = getComputedStyle(node);
      return { label: node.textContent.trim(), height: node.getBoundingClientRect().height, font: style.fontSize, padding: style.padding };
    }));
    expect(actions).toHaveLength(3);
    for (const action of actions) {
      expect(action.height).toBeGreaterThanOrEqual(44);
      expect(action.height).toBe(actions[2].height);
      expect(action.font).toBe(actions[2].font);
      expect(action.padding).toBe(actions[2].padding);
    }
    console.log(`Cloud action sizing at ${width}px: ${JSON.stringify(actions)}`);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await stack.getByRole('button', { name: 'Sign in to Google' }).click();
  await expect(stack.getByRole('progressbar', { name: 'Cloud backup progress' })).toBeVisible();
  await page.getByRole('button', { name: 'Preview completed backup', exact: true }).click();
  await expect(stack.locator('.backup-indicator--done')).toBeVisible();
  await stack.getByRole('button', { name: 'Dismiss cloud backup notification' }).click();
  await stack.getByRole('button', { name: 'Dismiss personal best' }).click();
  expect(await page.evaluate(() => localStorage.getItem('cuberplus-cloud-progress'))).toBeNull();
  await page.getByRole('checkbox', { name: 'Enable simulated cube' }).check();
  await page.getByRole('checkbox', { name: 'Enable JSON backup controls' }).check();
  await page.getByRole('link', { name: 'Timer', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Export JSON' })).toBeVisible();
  await expect(page.getByText('Import JSON', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Bluetooth cube setup', exact: true }).click({ force: true });
  await page.getByRole('button', { name: 'Try simulated cube' }).click();
  await expect(page.getByText('Simulated cube - not a physical Bluetooth connection')).toBeVisible();
  const guided = page.getByRole('button', { name: 'Perform guided move' });
  const simulate = page.getByRole('button', { name: 'Simulate solve', exact: true });
  await expect(guided).toBeEnabled({ timeout: 30000 });
  for (let i = 0; i < 100 && !await simulate.isEnabled(); i++) await guided.click();
  await expect(simulate).toBeEnabled();
  await simulate.click();
  await expect(page.getByRole('table', { name: 'Solve history', exact: true }).locator('tbody tr')).toHaveCount(1, { timeout: 30000 });
  await expect(page.getByRole('table', { name: 'Solve history', exact: true }).getByRole('button', { name: 'Fluency', exact: true })).toBeVisible();
  await expect(page.locator('.timer-details')).not.toContainText('Fluency:');
  await expect(guided).toBeEnabled({ timeout: 30000 });
  expect(workerURLs.length).toBeGreaterThan(0);
  expect(failedWorkers).toEqual([]);
  console.log('Simulated cube generated a scramble, completed a solve, and prepared the next scramble without worker-entry failures.');
  await context.close();

  for (const origin of ['https://cuberplus.com', 'http://cuberplus.test', 'http://localhost.example.com', 'http://192.168.1.1'] as const) {
    const remote = await browser.newContext();
    await remote.addInitScript(() => {
      sessionStorage.setItem('cuberplus-developer-simulated-cube', 'true');
      sessionStorage.setItem('cuberplus-developer-json-backup', 'true');
    });
    await remote.route(/https?:\/\/(?:cuberplus\.com|cuberplus\.test|localhost\.example\.com|192\.168\.1\.1)\//, async route => {
      const url = new URL(route.request().url());
      const response = await route.fetch({ url: `${base}${url.pathname}${url.search}` });
      await route.fulfill({ response });
    });
    const remotePage = await remote.newPage();
    failOnBrowserWarnings(remotePage);
    await remotePage.goto(`${origin}/options/?section=developer`);
    await expect(remotePage.getByRole('heading', { name: 'Options', exact: true })).toBeVisible();
    await expect(remotePage.getByRole('button', { name: 'Developer options', exact: true })).toHaveCount(0);
    await expect(remotePage.getByRole('checkbox', { name: 'Enable simulated cube' })).toHaveCount(0);
    await expect(remotePage.getByRole('button', { name: 'Preview backup failure' })).toHaveCount(0);
    await remotePage.getByRole('link', { name: 'Timer', exact: true }).click();
    await expect(remotePage.getByRole('button', { name: 'Export JSON' })).toHaveCount(0);
    await remotePage.getByRole('button', { name: 'Bluetooth cube setup', exact: true }).click({ force: true });
    await expect(remotePage.getByRole('button', { name: 'Try simulated cube' })).toHaveCount(0);
    await remotePage.waitForLoadState('networkidle');
    await remote.unrouteAll({ behavior: 'wait' });
    await remote.close();
    console.log(`${origin}: developer controls absent, even with a direct query and pre-enabled session flags.`);
  }
  console.log('Developer previews and simulated cube work on localhost; developer options are hidden on other hosts.');
} finally { await browser.close(); }
