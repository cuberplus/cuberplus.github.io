import { failOnBrowserWarnings } from './warnings.mts';
import type { Locator } from '@playwright/test';
import { chromium, expect } from '@playwright/test';

const base = process.env["SITE_URL"] ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
await context.addInitScript(() => localStorage.setItem('theme', 'dark'));
const page = await context.newPage(), errors: Array<string> = [];
failOnBrowserWarnings(page);
page.on('pageerror', error => errors.push(error.message));
async function checkUnfinishedRow(table: Locator) {
  const row = table.locator('tbody tr.solve-unfinished');
  await expect(row).toHaveCount(1);
  try {
    for (const theme of ['dark', 'light', 'aurora', 'disco', 'inferno', 'clown-poker', '90s'] as const) {
      await page.evaluate(theme => {
        document.documentElement.dataset["theme"] = theme;
        document.documentElement.dataset["bsTheme"] = theme === 'light' || theme === '90s' ? 'light' : 'dark';
      }, theme);
      await row.hover();
      await row.locator('button').first().focus();
      const cells = await row.evaluate(element => {
        const row = element as HTMLTableRowElement;
        const rgb = (color: string )=> color.startsWith('#') ? color.slice(1).match(/../g)!.map((value: string )=> parseInt(value, 16)) : color.match(/[\d.]+/g)!.slice(0, 3).map(Number);
        const luminance = (color: string )=> rgb(color).map((value: number )=> {
          value /= 255;
          return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
        }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
        const expected = rgb(getComputedStyle(document.documentElement).getPropertyValue('--cp-danger-bg').trim());
        return Array.from(row.cells, cell => {
          const background = getComputedStyle(cell).backgroundColor, brightness = luminance(background);
          const contrast = Math.min(...[cell, ...cell.querySelectorAll('button, strong, span, time')].map(element => {
            const text = luminance(getComputedStyle(element).color);
            return (Math.max(text, brightness) + .05) / (Math.min(text, brightness) + .05);
          }));
          return { background: rgb(background), expected, contrast };
        });
      });
      for (const cell of cells) {
        expect(cell.background, `${theme}: whole cell is highlighted`).toEqual(cell.expected);
        expect(cell.contrast, `${theme}: highlighted text is readable`).toBeGreaterThanOrEqual(4.5);
      }
    }
  } finally {
    await page.evaluate(() => {
      document.documentElement.dataset["theme"] = 'dark';
      document.documentElement.dataset["bsTheme"] = 'dark';
    });
  }
}
try {
  await page.goto(`${base}/timer/`);
  await page.evaluate(async () => {
    const { loadCube } = await import('/timer/src/Core/puzzle.ts');
    const { saveSolves } = await import('/timer/src/Data/storage.ts');
    const cube = await loadCube();
    const startFacelets = cube.facelets(cube.solved().applyAlg('R'));
    const solves: BrowserSolve[] = [["R'"], ['U', "U'", "R'"], ['R'], ["R'"], ["R'"]].map((moves, index) => ({
      version: 1, id: `improvement-${index}`, session: 'Default', device: 'Test',
      createdAt: new Date(Date.UTC(2026, 11, 1, 0, index)).toISOString(),
      scramble: 'R', startFacelets, duration: 12000 + index * 1000, status: 'complete',
      reason: '', timingBasis: 'host',
      ...(index === 2 ? { fluency: -25.5, fluencyVersion: 3 } : index === 3 ? { fluency: 125, fluencyVersion: 3 } : index === 4 ? { fluency: 100, fluencyVersion: 2 } : {}),
      moves: moves.map((move, position) => ({ move, elapsed: position ? (12000 + index * 1000) * position / (moves.length - 1) : 0,
        hostTime: position * 1000, localTimestamp: null, cubeTimestamp: null })),
    }));
    await saveSolves(solves);
  });
  await page.reload();
  const upgraded = () => page.evaluate(async () => (await (await import('/timer/src/Data/storage.ts')).readSolve('improvement-4')));
  await expect.poll(async () => (await upgraded())?.fluencyVersion, { timeout: 60000 }).toBe(3);
  const score = await upgraded();
  expect(score!.fluency).toBeGreaterThan(90);
  expect(score!.fluency).toBeLessThan(95);
  await page.reload();
  expect((await upgraded())!.revision).toBe(score!.revision);
  const history = page.getByRole('table', { name: 'Solve history', exact: true });
  await expect(history.locator('tbody tr')).toHaveCount(5);
  await expect(history.getByRole('button', { name: 'Fluency', exact: true })).toHaveCount(0);
  await page.evaluate(() => { document.documentElement.dataset["theme"] = 'clown-poker'; });
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1440, 390, 320] as const) {
    await page.setViewportSize({ width, height: 900 });
    const timer = page.locator('.timer-value');
    expect(await timer.evaluate(element => parseFloat(getComputedStyle(element).letterSpacing))).toBeGreaterThan(0);
    const recent = page.getByRole('region', { name: 'Recent solves', exact: true });
    const inset = await recent.evaluate(element => {
      const box = element.getBoundingClientRect(), buttons = [...element.querySelectorAll('.recent-times button')];
      return Math.min(...buttons.flatMap(button => {
        const bounds = button.getBoundingClientRect();
        return [bounds.left - box.left, box.right - bounds.right, bounds.top - box.top, box.bottom - bounds.bottom];
      }));
    });
    expect(inset, `recent solves have inner breathing room at ${width}px`).toBeGreaterThanOrEqual(14);
    expect(await timer.evaluate(element => {
      const original = element.textContent, length = element.style.getPropertyValue('--time-length');
      try {
        return ['1:59.99', '12:34:56.78'].every(text => {
          element.textContent = text; element.style.setProperty('--time-length', String(text.length));
          const range = document.createRange(); range.selectNodeContents(element);
          const textBox = range.getBoundingClientRect(), parent = element.parentElement!.getBoundingClientRect();
          return textBox.left >= parent.left - 1 && textBox.right <= parent.right + 1;
        });
      } finally { element.textContent = original; element.style.setProperty('--time-length', length); }
    }), `spaced timer numbers fit at ${width}px`).toBe(true);
    await recent.getByRole('button').first().click();
    const replay = page.getByRole('dialog', { name: 'Solve replay', exact: true });
    await replay.locator('summary').filter({ hasText: /^Solution moves$/ }).click();
    const moves = replay.getByRole('group', { name: 'Solution steps', exact: true });
    await expect(moves).toHaveCSS('font-family', /m6x11plus/);
    await expect(moves.locator('button.move').first()).toHaveCSS('font-family', /m6x11plus/);
    const breakdown = replay.getByLabel('Fluency breakdown', { exact: true });
    await expect(breakdown).toHaveCount(0);
    const fluency = replay.locator('summary').filter({ hasText: /^Fluency$/ });
    await fluency.focus();
    await page.keyboard.press('Enter');
    await expect(breakdown).toBeVisible();
    await expect(breakdown.locator('dt')).toHaveText(['Starting score', 'Extra moves', 'Last-layer retries', 'Solve time', 'Turn count', 'Fluency']);
    await expect(breakdown.locator('.fluency-total dd')).toHaveText(`${score!.fluency!.toFixed(1)}%`);
    expect(await breakdown.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.keyboard.press('Space');
    await expect(breakdown).toHaveCount(0);
    await replay.getByRole('button', { name: 'Close replay', exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => { document.documentElement.dataset["theme"] = 'dark'; });
  console.log('PASS Clown Poker recent padding, spacious timer digits, reconstruction font, and keyboard-accessible saved Fluency breakdown at desktop/mobile sizes');
  const headers = await page.getByRole('table', { name: 'All-time statistics' }).locator('thead th').evaluateAll(elements => elements.map(element => {
    const range = document.createRange();
    range.selectNodeContents((element.firstChild)!);
    return range.getBoundingClientRect().y;
  }));
  expect(Math.max(...headers) - Math.min(...headers)).toBeLessThan(2);
  await expect(page.locator('.timer-summary')).toHaveCSS('margin-top', '24px');
  await expect(page.locator('.timer-history')).toHaveCSS('margin-top', '24px');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV', exact: true }).click();
  const exported = await download;
  expect(exported.suggestedFilename()).toMatch(/\.csv$/);
  const notification = page.getByRole('status', { name: 'CSV export', exact: true });
  const again = notification.getByRole('link', { name: 'Download CSV again' });
  await expect(again).toBeVisible();
  await expect(again).toHaveClass(/btn-primary/);
  await again.hover();
  await expect(again).toHaveCSS('text-decoration-line', 'none');
  const repeated = page.waitForEvent('download');
  await again.click();
  expect((await repeated).suggestedFilename()).toBe(exported.suggestedFilename());
  await notification.getByRole('button', { name: 'Dismiss CSV export' }).click();
  await page.getByRole('link', { name: 'Options', exact: true }).first().click();
  const general = page.getByRole('button', { name: 'General', exact: true });
  if (await general.getAttribute('aria-expanded') === 'false') await general.click();
  const calculate = page.getByRole('button', { name: 'Calculate missing Fluency', exact: true });
  await expect(calculate).toBeVisible();
  await page.getByRole('button', { name: /^Fluency \(0-100%\)/ }).focus();
  await expect(page.getByRole('tooltip')).toContainText('100% requires under 5 seconds');
  await calculate.click();
  await expect(page.getByRole('status').filter({ hasText: /^Calculated Fluency for/ })).toBeVisible({ timeout: 60000 });
  expect(await page.evaluate(async () => {
    const { readSolves, backupJSON } = await import('/timer/src/Data/storage.ts');
    const solves = await readSolves();
    return JSON.parse(backupJSON(solves)).solves.find((solve: { id: string; })  => solve.id === 'improvement-0').fluency;
  })).toBeCloseTo(94.84, 1);
  await page.getByRole('checkbox', { name: 'Show Fluency', exact: true }).check();
  await page.evaluate(async () => {
    const { readSolves, saveSolves } = await import('/timer/src/Data/storage.ts');
    const seed = (await readSolves()).find(solve => solve.id === 'improvement-0');
    if (!seed) throw new Error('Missing improvement fixture');
    const next = { ...seed, id: 'automatic-fluency', createdAt: '2026-12-01T00:10:00.000Z', duration: 20000 };
    delete next.fluency; delete next.fluencyVersion; delete next.analysis; delete next.cfop;
    await saveSolves([next]);
    window.dispatchEvent(new Event('timer-solves-changed'));
  });
  await expect.poll(() => page.evaluate(async () => {
    const { readSolve } = await import('/timer/src/Data/storage.ts');
    return (await readSolve('automatic-fluency'))?.fluency;
  }), { timeout: 60000 }).toBeCloseTo(90.78, 1);
  const highlightUnsolved = page.getByRole('checkbox', { name: 'Highlight solves that end unsolved' });
  await expect(highlightUnsolved).toBeChecked();
  await highlightUnsolved.uncheck();
  await page.getByRole('link', { name: 'Timer', exact: true }).first().click();
  await expect(history.locator('tbody tr.solve-unfinished')).toHaveCount(0);
  await page.getByRole('link', { name: 'Options', exact: true }).first().click();
  if (await general.getAttribute('aria-expanded') === 'false') await general.click();
  await highlightUnsolved.check();
  await page.getByRole('link', { name: 'Timer', exact: true }).first().click();
  await expect(history.getByRole('button', { name: 'Fluency', exact: true })).toBeVisible();
  await expect(history.locator('tbody tr.solve-unfinished')).toHaveCount(1, { timeout: 60000 });
  await checkUnfinishedRow(history);
  await expect(history.locator('tbody tr').filter({ hasText: '12.00s' }).locator('td').nth(4)).toHaveText('94.8%', { timeout: 60000 });
  await expect(history.locator('tbody tr.solve-unfinished').locator('td').nth(4)).toHaveText('0.0%');
  await expect(history.locator('tbody tr').filter({ hasText: '15.00s' }).locator('td').nth(4)).toHaveText('100.0%');
  await history.getByRole('button', { name: 'Fluency', exact: true }).click();
  await expect(history.locator('thead th').nth(4)).toHaveAttribute('aria-sort', 'ascending');
  await history.getByRole('button', { name: /Solve 1: open replay/ }).click();
  const replay = page.getByRole('dialog', { name: 'Solve replay', exact: true });
  await expect(replay.getByText('Fluency: 94.8%', { exact: true })).toBeVisible();
  await replay.getByRole('button', { name: 'Close replay' }).click();
  await page.getByRole('button', { name: 'View current Ao5', exact: true }).click();
  const average = page.getByRole('dialog', { name: /^Ao5:/ });
  await expect(average.getByRole('button', { name: 'Fluency', exact: true })).toBeVisible();
  await average.getByRole('button', { name: 'Fluency', exact: true }).click();
  await expect(average.locator('tbody tr.solve-unfinished')).toHaveCount(1);
  await expect(average.locator('tbody tr.solve-unfinished').getByText('0.0%', { exact: true })).toBeVisible();
  await checkUnfinishedRow(average.getByRole('table', { name: 'Average solves', exact: true }));
  await average.getByRole('button', { name: 'Share average', exact: true }).click();
  const share = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: /^Share solves/ }) });
  await expect(share.getByText('5 solves selected', { exact: true })).toBeVisible();
  await expect(share.getByRole('alert')).toHaveCount(0);
  await share.getByRole('button', { name: 'Close sharing' }).press('Enter');
  await average.getByRole('button', { name: /Close/ }).click();
  await page.getByRole('link', { name: 'Options', exact: true }).first().click();
  const developer = page.getByRole('button', { name: 'Developer options', exact: true });
  if (await developer.getAttribute('aria-expanded') === 'false') await developer.click();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByRole('button', { name: 'Preview CSV export in progress' }).click();
  const exportProgress = page.getByRole('progressbar', { name: 'CSV export progress' });
  await expect(exportProgress).toBeVisible();
  await expect(exportProgress).toHaveCSS('animation-name', 'export-working');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(exportProgress).toHaveCSS('animation-name', 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByRole('button', { name: 'Preview completed CSV export' }).click();
  await expect(page.locator('.export-notification__result')).toHaveCSS('animation-name', 'export-ready');
  await expect(page.getByRole('link', { name: 'Download CSV again' }).last()).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('.export-notification__result')).toHaveCSS('animation-name', 'none');
  await page.getByRole('button', { name: 'Dismiss CSV export' }).click();
  await page.getByRole('button', { name: 'Import solves', exact: true }).click();
  const alignment = await page.locator('label.btn:has(.action-icon)').filter({ hasText: 'Import Cubeast' }).evaluate(label => {
    const icon = label.querySelector('svg')!.getBoundingClientRect(), text = label.querySelector('.action-label')!.getBoundingClientRect();
    return Math.abs(icon.y + icon.height / 2 - text.y - text.height / 2);
  });
  expect(alignment).toBeLessThan(1);
  await page.getByRole('link', { name: 'Smartcube Analyzer', exact: true }).first().click();
  await page.getByRole('button', { name: 'Records', exact: true }).click({ timeout: 60000 });
  const fastest = page.getByRole('region', { name: 'Top 100 Fastest Solves', exact: true });
  const time = fastest.getByRole('columnheader', { name: 'Time', exact: true });
  await expect(time).toBeVisible({ timeout: 60000 });
  await expect(fastest.getByRole('columnheader', { name: 'Fluency', exact: true })).toHaveCount(0);
  await time.click();
  await expect(time).toHaveAttribute('aria-sort', 'ascending');
  await page.getByRole('button', { name: 'Technique', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Fluency', exact: true })).toBeVisible({ timeout: 60000 });
  expect(errors).toEqual([]);
  console.log('Timer layout, icon alignment, CSV downloads, sortable Fluency, final-state highlights, and developer previews passed.');
} finally {
  await context.close();
  await browser.close();
}
