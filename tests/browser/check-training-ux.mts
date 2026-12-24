import { failOnBrowserWarnings } from './warnings.mts';
import type { ElementHandle, Locator } from '@playwright/test';
import { chromium, expect } from '@playwright/test';

const base = process.env["SITE_URL"] ?? 'http://127.0.0.1:5180';
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.addInitScript(() => {
  localStorage.setItem('theme', 'dark');
  localStorage.setItem('sharing-mode', 'text');
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: {} });
  window.wakeRequests = 0;
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => {
    window.wakeRequests++;
    return Object.assign(new EventTarget(), { released: false, release: async () => {} });
  } } });
  Object.defineProperty(navigator, 'share', { configurable: true, value: async (data: ShareData) => { window.sharedResult = data; } });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { window.copiedResult = text; } } });
});
const page = await context.newPage(), errors: Array<string> = [];
failOnBrowserWarnings(page);
page.on('pageerror', error => errors.push(error.message));
await page.route(/\/timer\/src\/Bluetooth\/bluetooth\.ts(?:\?.*)?$/, route => route.fulfill({
  contentType: 'text/javascript',
  body: `export class BluetoothCube {
    connection = null;
    async connect(mac, receive, connected) {
      window.connectionMac = mac;
      window.trainingMove = move => receive({ type: 'MOVE', move });
      this.connection = { deviceName: 'Test cube', capabilities: { facelets: true } };
      connected(this.connection);
    }
    async disconnect() { this.connection = null; }
    async refresh() {}
  }`,
}));
async function connect() {
  await page.getByRole('button', { name: 'Bluetooth cube setup', exact: true }).click();
  await page.getByRole('dialog', { name: 'Bluetooth cube setup', exact: true }).getByLabel('Bluetooth MAC (only if needed)').fill('AA:BB:CC:DD:EE:FF');
  await page.getByRole('button', { name: 'Connect cube', exact: true }).click();
  await expect(page.locator('.cube-setup-button:visible')).toHaveClass(/is-connected/);
  expect(await page.evaluate(() => window.connectionMac)).toBe('AA:BB:CC:DD:EE:FF');
}
async function colors(cross: string|readonly string[]|ElementHandle<Node>|{ value?: string; label?: string; index?: number; }|readonly ElementHandle<Node>[]|readonly { value?: string; label?: string; index?: number; }[]|null, front: string|readonly string[]|ElementHandle<Node>|{ value?: string; label?: string; index?: number; }|readonly ElementHandle<Node>[]|readonly { value?: string; label?: string; index?: number; }[]|null) {
  await page.getByRole('button', { name: 'Options', exact: true }).click();
  await page.getByLabel('Front color', { exact: true }).selectOption('Random');
  await page.getByLabel('Cross color', { exact: true }).selectOption(cross);
  await page.getByLabel('Front color', { exact: true }).selectOption(front);
  await page.getByLabel('Random pre-AUF', { exact: true }).uncheck();
  await page.getByLabel('Random post-AUF', { exact: true }).uncheck();
  await page.getByRole('button', { name: 'Close options', exact: true }).click();
}
async function solveShownCase() {
  await page.getByRole('group', { name: 'Suggested solution' }).waitFor();
  await page.evaluate(async () => {
    const [{ loadCube }, { algorithmMatcher }] = await Promise.all([
      import('/timer/src/Core/puzzle.ts'), import('/timer/src/Analysis/algorithmMatching.ts'),
    ]);
    const algorithm = [...document.querySelectorAll('.site-page--trainer .trainer-solution .move')].map(node => node.textContent).join(' ');
    const moves = algorithmMatcher(await loadCube()).outerMoves(algorithm).moves;
    for (const move of moves) window.trainingMove(move);
  });
}
try {
  await page.goto(`${base}/trainer/`);
  await expect(page.getByRole('button', { name: /PLL Blitz$/ })).toBeVisible();
  const cubeButton = page.getByRole('button', { name: 'Bluetooth cube setup', exact: true });
  await expect(cubeButton).toHaveClass(/is-flashing/);
  expect(await cubeButton.evaluate(button => getComputedStyle(button).animationName)).toBe('cube-connect-pulse');
  expect(await cubeButton.evaluate(button => getComputedStyle(button).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  const blink = await cubeButton.evaluate(button => {
    const animation = button.getAnimations()[0];
    animation.pause();
    animation.currentTime = 0;
    const bright = Number(getComputedStyle(button).opacity);
    animation.currentTime = 1000;
    const dim = Number(getComputedStyle(button).opacity);
    animation.play();
    return { bright, dim };
  });
  expect(blink.bright - blink.dim).toBeGreaterThan(.4);
  await expect(page.getByRole('button', { name: /flashing/ })).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await cubeButton.evaluate(button => getComputedStyle(button).animationName)).toBe('none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await cubeButton.click();
  const setup = page.getByRole('dialog', { name: 'Bluetooth cube setup', exact: true });
  await expect(setup.getByLabel('Bluetooth MAC (only if needed)')).toBeVisible();
  await expect(setup.getByRole('button', { name: 'Connect cube', exact: true })).toBeFocused();
  await page.evaluate(() => document.fonts.ready);
  const trainerForm = await setup.locator('form').ariaSnapshot();
  const trainerBounds = await setup.boundingBox();
  const layout = (dialog: Locator)  => dialog.evaluate(element => [...element.querySelectorAll('h2, form > div, label, input, button:not([hidden])')].filter(node => node.getBoundingClientRect().height).map(node => {
    const style = getComputedStyle(node), box = node.getBoundingClientRect();
    return { tag: node.tagName, text: (node as HTMLElement).innerText.trim(), height: box.height, font: style.font, margin: style.margin, padding: style.padding };
  }));
  const trainerLayout = await layout(setup);
  await page.keyboard.press('Escape');
  await expect(cubeButton).toBeFocused();
  await expect(cubeButton).not.toHaveClass(/is-flashing/);
  await page.getByRole('link', { name: 'Timer', exact: true }).filter({ visible: true }).click();
  await page.getByRole('button', { name: 'Bluetooth cube setup', exact: true }).click();
  await expect(setup.getByRole('button', { name: 'Connect cube', exact: true })).toBeEnabled({ timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  expect(await setup.locator('form').ariaSnapshot()).toBe(trainerForm);
  expect(await layout(setup)).toEqual(trainerLayout);
  expect(await setup.boundingBox()).toEqual(trainerBounds);
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Trainer', exact: true }).filter({ visible: true }).click();
  await connect();
  await expect(page.getByRole('button', { name: /flashing/ })).toHaveCount(0);
  await page.getByRole('button', { name: /PLL Blitz$/ }).click();
  await expect(page.getByText('Cube connected. Ready for the countdown.', { exact: true })).toHaveCount(0);
  await expect(page.locator('#blitz-prerequisite')).toHaveCount(0);
  await colors('Red', 'Blue');
  await page.getByRole('button', { name: 'Start Blitz', exact: true }).click();
  await expect(page.getByRole('timer')).toHaveText('3');
  expect(await page.evaluate(() => window.wakeRequests)).toBe(1);
  await expect(page.getByText('Case 1 of 21', { exact: true })).toBeVisible();
  for (let i = 0; i < 21; i++) {
    await expect(page.getByText(`Case ${i + 1} of 21`, { exact: true })).toBeVisible();
    await solveShownCase();
  }
  const result = page.getByRole('region', { name: 'Blitz result', exact: true });
  await expect(result).toBeVisible();
  await expect(result.getByText('Result and case splits saved.', { exact: true })).toHaveCount(0);
  const saved = await page.evaluate(() => (JSON.parse((localStorage.getItem('cuberplus-trainer-blitz-v1'))!) as BrowserBlitzRun[])[0]);
  expect(saved.dnf).toBeUndefined();
  expect(saved.splits).toHaveLength(21);
  expect(saved.splits.every((split: { crossColor: string; frontColor: string; })  => split.crossColor === 'Red' && split.frontColor === 'Blue')).toBe(true);
  await result.getByRole('button', { name: 'Share result', exact: true }).click();
  expect(await page.evaluate(() => window.sharedResult.text)).toContain('Cross: Red; front: Blue');
  await result.getByRole('button', { name: 'Copy result', exact: true }).click();
  await expect(result.getByRole('status')).toHaveText('Result copied.');
  expect(await page.evaluate(() => window.copiedResult)).toBe(await page.evaluate(() => window.sharedResult.text));
  await page.getByRole('button', { name: 'Back to drills', exact: true }).click();
  await page.getByRole('button', { name: /OLL Blitz$/ }).click();
  await colors('White', 'Red');
  await page.getByRole('button', { name: 'Start Blitz', exact: true }).click();
  await expect(page.getByText('Case 1 of 57', { exact: true })).toBeVisible({ timeout: 10000 });
  await solveShownCase();
  await expect(page.getByText('Case 2 of 57', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Stop drill', exact: true }).click();
  await page.getByRole('button', { name: 'Back to drills', exact: true }).click();
  for (const mode of ['Single-case drill', 'Make your own drill'] as const) {
    await page.getByRole('button', { name: new RegExp(`${mode}$`) }).click();
    if (mode === 'Single-case drill') {
      await page.getByText('PLL cases (0 selected)', { exact: true }).click();
      await page.getByRole('button', { name: 'Practice PLL T', exact: true }).click();
    } else {
      await page.getByRole('button', { name: 'Create training', exact: true }).click();
      await page.getByLabel('Training name').fill('Private training name');
      await page.getByText('PLL cases (0 selected)', { exact: true }).click();
      await page.getByRole('checkbox', { name: 'PLL T', exact: true }).locator('..').click();
      await page.getByRole('button', { name: 'Save training', exact: true }).click();
    }
    await colors('Blue', 'Orange');
    await expect(page.getByText('Hold your cube with white on top and green in front.', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Start practice', exact: true }).click();
    await expect(page.getByRole('group', { name: 'Suggested solution' })).toBeVisible({ timeout: 10000 });
    await solveShownCase();
    await expect(page.getByRole('table', { name: 'Completed practice attempts' }).locator('tbody tr')).toHaveCount(1);
    await page.getByRole('button', { name: 'Stop drill', exact: true }).click();
    await page.getByRole('button', { name: 'Share result', exact: true }).click();
    expect(await page.evaluate(() => window.sharedResult.text)).toContain('PLL T:');
    expect(await page.evaluate(() => window.sharedResult.text)).not.toContain('Private training name');
    if (mode === 'Single-case drill') await page.getByRole('button', { name: 'Back to cases', exact: true }).click();
    await page.getByRole('button', { name: 'Back to drills', exact: true }).click();
  }
  for (const name of ['Timer', 'Database'] as const) {
    await page.getByRole('link', { name, exact: true }).filter({ visible: true }).click();
    await expect(page.locator('h1:visible')).toHaveText(name === 'Database' ? 'Algorithm database' : name, { timeout: 30000 });
    if (name === 'Timer') await expect(page.getByRole('button', { name: 'Bluetooth cube setup', exact: true })).toBeVisible();
    expect(await page.evaluate(() => window.wakeRequests)).toBe(1);
  }
  await expect(page.getByText('Connect a smart cube to start timing.', { exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Trainer', exact: true }).filter({ visible: true }).click();
  await page.getByRole('button', { name: 'Bluetooth cube setup', exact: true }).click();
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await page.getByRole('button', { name: 'Close cube setup', exact: true }).click();
  await expect(page.locator('.cube-setup-button:visible')).toHaveClass(/is-flashing/);
  await page.getByRole('button', { name: 'Bluetooth cube setup', exact: true }).click();
  await expect(setup.getByLabel('Bluetooth MAC (only if needed)')).toHaveValue('AA:BB:CC:DD:EE:FF');
  await page.keyboard.press('Escape');
  for (const width of [390, 320] as const) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  expect(errors).toEqual([]);
  console.log('PASS fixed-grip Blitz/single/custom completion, sharing, site wake lock, connection flashing and mobile layouts');
} catch (error) {
  console.error(await page.locator('body').innerText(), errors);
  throw error;
} finally { await context.close(); await browser.close(); }
