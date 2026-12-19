import { failOnBrowserWarnings } from './warnings.mts';
import { chromium, expect } from '@playwright/test';

const base = process.env["SITE_URL"] ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined });
const context = await browser.newContext();
await context.addInitScript(() => localStorage.setItem('theme', 'dark'));
let releaseFont!: () => void;
const delayedFont = new Promise<void>(resolve => { releaseFont = resolve; });
let fontRequested!: () => void;
const requested = new Promise<void>(resolve => { fontRequested = resolve; });
await context.route('**/m6x11plus.ttf*', async route => {
  fontRequested();
  await delayedFont;
  await route.continue();
});
const page = await context.newPage(), errors: Array<string> = [];
failOnBrowserWarnings(page);
page.on('pageerror', error => errors.push(error.message));

try {
  await page.goto(`${base}/options/`);
  await page.evaluate(async () => {
    const { Chart } = await import('/node_modules/.vite/deps/chart__js_auto.js');
    const { chartFont } = await import('/smartcubeanalyzer/src/Charts/ChartFont.ts');
    Chart.register(chartFont);
    await document.fonts.ready;
    document.fonts.add(new FontFace('DelayedChartFont', 'url("/shared/navigation/m6x11plus.ttf")'));
    const canvas = document.createElement('canvas');
    canvas.id = 'font-loading-chart';
    canvas.style.fontFamily = 'monospace';
    document.body.append(canvas);
    window.fontDraws = [];
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      if (this.canvas === canvas) window.fontDraws.push({
        font: this.font,
        loaded: document.fonts.check('12px DelayedChartFont'),
      });
      return fillText.apply(this, args);
    };
    window.fontChart = new Chart(canvas, {
      type: 'line',
      data: { labels: ['First', 'Second'], datasets: [{ label: 'Turns', data: [1, 2] }] },
      options: { animation: false, responsive: false },
      plugins: [{ id: 'record-font-draws', beforeDraw() { window.fontDraws = []; } }],
    });
  });
  await expect.poll(() => page.evaluate(() => window.fontDraws.length > 0 && window.fontDraws.every((draw: { font: string|string[]; })  => draw.font.includes('monospace')))).toBe(true);
  await page.evaluate(async () => {
    window.fontDraws = [];
    window.fontChart.canvas.style.fontFamily = 'DelayedChartFont, monospace';
    (await import('/smartcubeanalyzer/src/Charts/ChartFont.ts')).refreshChartFonts();
  });
  await requested;
  await expect.poll(() => page.evaluate(() => window.fontDraws.some(draw => draw.font.includes('DelayedChartFont') && !draw.loaded))).toBe(true);
  releaseFont();
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => page.evaluate(() => window.fontDraws.length > 0 && window.fontDraws.every(draw => draw.font.includes('DelayedChartFont') && draw.loaded))).toBe(true);
  await page.evaluate(async () => {
    window.fontDraws = [];
    window.fontChart.canvas.style.fontFamily = 'monospace';
    (await import('/smartcubeanalyzer/src/Charts/ChartFont.ts')).refreshChartFonts();
  });
  await expect.poll(() => page.evaluate(() => window.fontDraws.length > 0 && window.fontDraws.every((draw: { font: string|string[]; })  => draw.font.includes('monospace')))).toBe(true);
  await page.evaluate(() => window.fontChart.destroy());
  expect(errors).toEqual([]);
  console.log('Delayed canvas fonts redraw automatically after loading and return to the cached fallback without toggling chart lines.');
} finally {
  releaseFont();
  await browser.close();
}
