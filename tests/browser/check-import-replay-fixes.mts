import { failOnBrowserWarnings } from './warnings.mts';
import { chromium, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const base = process.env["SITE_URL"] ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.addInitScript(() => {
  localStorage.setItem('theme', 'dark');
  localStorage.setItem('show-fluency', 'true');
  window.chartDrawnFonts = new WeakMap();
  const { clearRect, fillText } = CanvasRenderingContext2D.prototype;
  CanvasRenderingContext2D.prototype.clearRect = function (...args) {
    window.chartDrawnFonts.set(this.canvas, []);
    return clearRect.apply(this, args);
  };
  CanvasRenderingContext2D.prototype.fillText = function (...args) {
    window.chartDrawnFonts.get(this.canvas)?.push(this.font);
    return fillText.apply(this, args);
  };
});
const page = await context.newPage(), errors: Array<string> = [];
failOnBrowserWarnings(page);
page.on('pageerror', error => errors.push(error.message));
try {
  await page.goto(`${base}/options/`);
  expect(await page.locator('.options-page .card > .settings-section').first().evaluate(element => getComputedStyle(element).paddingTop)).toBe('0px');
  expect(await page.locator('.options-page .card > .settings-section').last().evaluate(element => getComputedStyle(element).paddingBottom)).toBe('0px');
  await page.getByRole('button', { name: 'Developer options', exact: true }).click();
  await page.getByRole('button', { name: 'Preview import saving', exact: true }).click();
  const notice = page.getByRole('status', { name: 'Solve import' });
  await expect(notice).toContainText('Still working; keep this tab open.');
  await expect(notice.getByLabel('Import activity')).toHaveCSS('animation-name', 'export-working');
  await expect(notice.getByLabel('Import progress')).toHaveAttribute('value', '50');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Preview completed import', exact: true }).click();
  await expect(notice).toHaveClass(/export-notification--done/);
  await notice.getByRole('button', { name: 'Dismiss solve import' }).click();
  await page.getByRole('button', { name: 'Import solves', exact: true }).click();
  const csv = readFileSync(join('smartcubeanalyzer', 'public', 'demo', 'cfop-small.csv'), 'utf8').split(/\r?\n/).slice(0, 33).join('\n');
  await page.getByLabel('Import solve CSV files').setInputFiles({ name: 'replay.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(notice).toContainText('Imported 32 solves', { timeout: 120000 });
  const solves = await page.evaluate(() => new Promise<BrowserSolve[]>((resolve, reject) => {
    const request = indexedDB.open('smart-cube-timer');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result, read = db.transaction('solves').objectStore('solves').getAll();
      read.onerror = () => { db.close(); reject(read.error); };
      read.onsuccess = () => { db.close(); resolve(read.result); };
    };
  }));
  const solve = solves.find(solve => solve.moves.length > 10 && solve.fluencyVersion === 3);
  expect(solve).toBeTruthy();
  if (!solve || typeof solve.fluency !== 'number') throw new Error('Missing recorded solve with Fluency');
  const count = solve.moves.reduce((sum, move) => sum + (move.move.includes('2') ? 2 : 1), 0);
  await page.goto(`${base}/timer/?solve=${encodeURIComponent(solve.id)}`);
  const replay = page.getByRole('dialog', { name: 'Solve replay', exact: true });
  await expect(replay).toBeVisible({ timeout: 60000 });
  await expect(replay.locator('.replay-summary')).toContainText(`${count} turns`);
  await expect(replay.locator('.replay-summary')).toContainText(`Fluency: ${solve.fluency.toFixed(1)}%`);
  await replay.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(replay.locator('.replay-position')).not.toContainText('Preparing replay', { timeout: 60000 });
  await expect.poll(async () => Number(await replay.getByRole('slider').inputValue())).toBeGreaterThan(0);
  const slider = replay.getByRole('slider');
  const box = await slider.boundingBox();
  await page.mouse.move(box!.x + box!.width * .2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width * .8, box!.y + box!.height / 2, { steps: 15 });
  await expect(replay.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  expect(Number(await slider.inputValue()) / solve.duration).toBeGreaterThan(.75);
  await page.mouse.move(box!.x + box!.width * .3, box!.y + box!.height / 2, { steps: 15 });
  expect(Number(await slider.inputValue()) / solve.duration).toBeLessThan(.35);
  await page.mouse.up();
  await slider.press('Home');
  await expect(slider).toHaveAttribute('aria-valuenow', '0');
  await slider.press('End');
  await expect(slider).toHaveAttribute('aria-valuenow', String(solve.moves.length));
  await replay.getByRole('button', { name: 'Close replay' }).click();
  await page.goto(`${base}/analyzer/`);
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 120000 });
  async function chartFonts() {
    return page.evaluate(async () => {
      const { Chart } = await import('/node_modules/.vite/deps/chart__js_auto.js');
      const family = (font: unknown): string => {
        if (!font || typeof font !== 'object' || !('family' in font) || typeof font.family !== 'string') {
          throw new Error('Missing resolved chart font');
        }
        return font.family;
      };
      return Object.values(Chart.instances).filter(chart => chart.canvas.isConnected).map(chart => ({
        font: family(chart.options.font),
        legend: family(chart.options.plugins?.legend?.labels?.font),
        tooltip: family(chart.options.plugins?.tooltip?.bodyFont),
        scales: Object.values(chart.scales).map(scale => {
          const options = scale.options;
          if (!('ticks' in options) || !options.ticks || typeof options.ticks !== 'object' || !('font' in options.ticks)) {
            throw new Error('Missing chart tick font');
          }
          return family(options.ticks.font);
        }),
        drawn: window.chartDrawnFonts.get(chart.canvas) ?? [],
      }));
    });
  }
  await page.getByRole('link', { name: 'Options', exact: true }).click();
  await page.getByRole('button', { name: 'General', exact: true }).click();
  await page.getByRole('button', { name: 'Clown Poker theme', exact: true }).click();
  await page.getByRole('link', { name: 'Smartcube Analyzer', exact: true }).click();
  await expect.poll(async () => {
    const fonts = await chartFonts();
    return fonts.length > 0 && fonts.some(chart => chart.drawn.length) && fonts.every(chart => [chart.font, chart.legend, chart.tooltip, ...chart.scales, ...chart.drawn].every(font => font.includes('m6x11plus')));
  }, { timeout: 60000 }).toBe(true);
  for (const section of ['Progress', 'Technique', 'Records'] as const) {
    await page.getByRole('button', { name: section, exact: true }).click();
    await expect.poll(async () => {
      const fonts = await chartFonts();
      return fonts.length > 0 && fonts.some(chart => chart.drawn.length) && fonts.every(chart => [chart.font, chart.tooltip, ...chart.drawn].every(font => font.includes('m6x11plus')));
    }).toBe(true);
  }
  await page.getByRole('link', { name: 'Options', exact: true }).click();
  await page.getByRole('button', { name: 'Dark theme', exact: true }).click();
  await page.getByRole('link', { name: 'Smartcube Analyzer', exact: true }).click();
  await expect.poll(async () => {
    const fonts = await chartFonts();
    return fonts.length > 0 && fonts.every(chart => [chart.font, chart.tooltip, ...chart.drawn].every(font => !font.includes('m6x11plus')));
  }).toBe(true);
  await page.getByRole('link', { name: 'Options', exact: true }).click();
  await page.getByRole('button', { name: 'Developer options', exact: true }).click();
  await page.getByRole('button', { name: 'Preview PB', exact: true }).click();
  await page.getByRole('button', { name: 'Share PB', exact: true }).click();
  const sharing = page.getByRole('dialog', { name: /^Share solve/ });
  await expect(sharing).toBeVisible();
  await expect(sharing).toContainText('1 solve selected', { timeout: 60000 });
  expect(await sharing.evaluate(element => element.closest('.notification-stack') === null)).toBe(true);
  await expect(sharing.getByRole('button', { name: 'Publish to my Google Drive' })).toBeVisible();
  await page.mouse.move(5, 5);
  await expect(sharing.getByRole('button', { name: 'Close sharing' })).toBeFocused();
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await sharing.getByRole('button', { name: 'Close sharing' }).click();
  await expect(page.getByRole('button', { name: 'Share PB', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
  console.log('Import previews, saved Fluency, raw turns, replay dragging/startup, live chart fonts, options spacing, and Share PB setup passed.');
} finally {
  await browser.close();
}
