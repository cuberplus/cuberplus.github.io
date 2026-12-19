import { failOnBrowserWarnings } from './warnings.mts';
import type { Locator } from '@playwright/test';
import { chromium, expect } from '@playwright/test';

const curveYAt = (curve: Locator, time: number, duration: number) => curve.evaluate((element, { time, duration }) => {
  const path = element as SVGPathElement;
  const width = path.ownerSVGElement!.viewBox.baseVal.width, targetX = 40 + time / duration * (width - 52);
  let from = 0, to = path.getTotalLength();
  for (let i = 0; i < 40; i++) {
    const mid = (from + to) / 2;
    if (path.getPointAtLength(mid).x < targetX) from = mid;
    else to = mid;
  }
  return path.getPointAtLength((from + to) / 2).y;
}, { time, duration });

const base = process.env["SITE_URL"] ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  await context.addInitScript(() => localStorage.setItem('theme', 'dark'));
  const page = await context.newPage(), errors: Array<string> = [];
  failOnBrowserWarnings(page);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/timer/`);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const expected = await page.evaluate(async () => {
    const [{ loadCube, inverse }, { analyzeCFOP }, { analyzeTPS }, { saveSolves }] = await Promise.all([
      import('/timer/src/Core/puzzle.ts'), import('/timer/src/Analysis/cfop.ts'),
      import('/timer/src/Analysis/tps.ts'), import('/timer/src/Data/storage.ts'),
    ]);
    const cube = await loadCube(), pll = "R U R' U' R' F R2 U' R' U' R U R' F'", oll = "R U R' U R U2 R'";
    const scramble = `${pll} ${oll} R U R' F U F' L U L' B U B' D`;
    const moves = ['R', 'U', "U'", "R'", ...scramble.split(' ').reverse().map(inverse)];
    const solve: BrowserSolve = {
      version: 1, id: 'tps-browser-fixture', session: 'Default', createdAt: new Date().toISOString(),
      device: 'TPS chart test', scramble, startFacelets: cube.facelets(cube.solved().applyAlg(scramble)),
      duration: (moves.length - 1) * 180, status: 'complete', reason: '', timingBasis: 'host', crossOverride: 3,
      moves: moves.map((move, i) => ({ move, elapsed: i * 180, hostTime: i * 180, localTimestamp: i * 180, cubeTimestamp: null })),
    };
    const ends = analyzeCFOP(solve, cube).ends;
    const boundary = ends.find((end, i) => end > 0 && end < moves.length - 1 && ends[i + 1] > end + 1);
    if (!boundary) throw new Error('Fixture is missing a non-skipped step boundary');
    solve.moves = solve.moves.map((turn, i) => ({ ...turn, elapsed: turn.elapsed + (i >= boundary ? 1000 : 0) + (i >= boundary + 1 ? 1200 : 0) }));
    solve.duration = solve.moves.at(-1)!.elapsed + .125;
    const data = analyzeTPS(solve, cube);
    await saveSolves([solve]);
    return { events: data!.events, stages: data!.stages, duration: solve.duration };
  });
  expect(expected.stages.map(stage => stage.name)).toEqual(['Cross', 'F2L Pair 1', 'F2L Pair 2', 'F2L Pair 3', 'F2L Pair 4', 'OLL', 'PLL']);
  const pauses = expected.events.filter(event => event.kind === 'pause');
  expect(pauses).toHaveLength(2);
  expect(pauses[0].label).toContain('recognition/lookahead');
  expect(pauses[1].label).toContain('lockup/hesitation');
  expect(expected.events.some(event => event.kind === 'mistake' && event.label.includes('undo'))).toBe(true);
  await page.reload();
  await page.getByRole('button', { name: 'View current Single', exact: true }).click();
  await expect(page.locator('.replay-dialog summary').filter({ hasText: /^Mistakes$/ })).toBeVisible();
  await expect(page.locator('.replay-dialog summary').filter({ hasText: /^Insights$/ })).toHaveCount(0);
  const summaries = await page.locator('.replay-dialog > .replay-disclosure-row > details > summary').allTextContents();
  expect(summaries[summaries.indexOf('Solution moves') + 1]).toBe('TPS Chart');
  const disclosure = page.locator('details').filter({ has: page.locator('summary', { hasText: /^TPS Chart$/ }) });
  await expect(page.locator('.tps-chart')).toHaveCount(0);
  await disclosure.locator('summary').focus();
  await page.keyboard.press('Enter');
  const chart = page.locator('.tps-chart'), plot = chart.getByRole('img', { name: 'Turning speed over the solve' }), cards = chart.locator('.tps-step');
  await expect(plot).toBeVisible();
  await expect(chart.getByRole('slider')).toHaveCount(0);
  await expect(chart.getByText('Chart data', { exact: true })).toHaveCount(0);
  await expect(chart.getByText('Seek replay by time', { exact: true })).toHaveCount(0);
  await expect(chart.locator('.tps-events, table, details')).toHaveCount(0);
  await expect(chart.locator('.tps-pause')).toHaveCount(pauses.length);
  await expect(cards).toHaveCount(expected.stages.length);
  for (let i = 0; i < expected.stages.length; i++) {
    await expect(cards.nth(i).locator('.tps-step-name')).toHaveText(expected.stages[i].name);
    await expect(cards.nth(i).locator('strong')).toHaveText(expected.stages[i].tps?.toFixed(2) ?? '--');
    await expect(cards.nth(i).locator('.tps-step-turns')).toHaveText(`${expected.stages[i].turns} turns`);
    await expect(cards.nth(i).locator('.tps-step-seconds')).toHaveText(`${((expected.stages[i].end - expected.stages[i].start) / 1000).toFixed(3)}s`);
    await expect(cards.nth(i).locator('.tps-step-result')).toHaveText(`${expected.stages[i].tps!.toFixed(2)}TPS`);
    await expect(cards.nth(i).locator('path')).toHaveAttribute('d', /^M/);
  }
  await expect(chart.locator('.tps-turning')).toHaveAttribute('d', /^M.*L/);
  await expect(chart.getByRole('checkbox')).toHaveCount(0);
  const overall = chart.locator('.tps-overall');
  await expect(chart.getByText('Overall TPS', { exact: true })).toBeVisible();
  await expect(chart.getByText('Overall average', { exact: true })).toHaveCount(0);
  await expect(overall).toHaveAttribute('d', /^M/);
  expect(await overall.evaluate(element => getComputedStyle(element).strokeDasharray)).not.toBe('none');
  const initialY = await curveYAt(overall, 0, expected.duration);
  expect(await curveYAt(overall, 500, expected.duration)).toBeCloseTo(initialY, 1);
  expect(await curveYAt(overall, 1000, expected.duration)).toBeCloseTo(initialY, 1);
  await plot.scrollIntoViewIfNeeded();
  for (const pause of pauses) {
    const time = (pause.start + pause.end) / 2;
    const pauseY = await curveYAt(chart.locator('.tps-turning'), time, expected.duration);
    expect(pauseY).toBeCloseTo(220, 1);
    const box = await plot.boundingBox();
    await page.mouse.move(box!.x + 40 + time / expected.duration * (box!.width - 52), box!.y + 160);
    await expect(chart.locator('.tps-readout')).toContainText('Turning: 0.00 TPS');
  }
  await expect(chart.locator('.tps-stage-line')).toHaveCount(6);
  for (const divider of await chart.locator('.tps-stage-line').all()) {
    await expect(divider).toHaveAttribute('y1', '12');
    await expect(divider).toHaveAttribute('y2', '220');
    expect(await divider.evaluate(line => getComputedStyle(line).strokeWidth)).toBe('2px');
    expect(await divider.evaluate(line => getComputedStyle(line).strokeDasharray)).toBe('none');
  }
  await cards.nth(1).focus();
  await page.keyboard.press('Enter');
  await expect(cards.nth(1)).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('.replay-position')).toContainText(`${(expected.stages[1].start / 1000).toFixed(2)}s`);
  await page.keyboard.press('Tab');
  await expect(cards.nth(2)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(cards.nth(2)).toHaveAttribute('aria-current', 'step');
  const bounds = await plot.boundingBox();
  await plot.click({ position: { x: bounds!.width - 2, y: 100 } });
  await expect(page.locator('.replay-position')).toContainText(`${(expected.duration / 1000).toFixed(2)}s`);
  await expect(cards.last()).toHaveAttribute('aria-current', 'step');
  for (const width of [1280, 390, 320] as const) {
    await page.setViewportSize({ width, height: 1000 });
    await expect.poll(async () => plot.evaluate(svg => Math.abs((svg as SVGSVGElement).viewBox.baseVal.width - svg.getBoundingClientRect().width))).toBeLessThan(1);
    expect(await page.locator('.replay-dialog').evaluate(dialog => dialog.scrollWidth - dialog.clientWidth)).toBeLessThanOrEqual(1);
    expect(await chart.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    for (const card of await cards.all()) {
      expect(await card.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      const positions = await card.evaluate(element => {
        const turns = element.querySelector('.tps-step-turns')!.getBoundingClientRect();
        const seconds = element.querySelector('.tps-step-seconds')!.getBoundingClientRect();
        const result = element.querySelector('.tps-step-result')!.getBoundingClientRect();
        return { turnsBottom: turns.bottom, secondsTop: seconds.top, fractionRight: Math.max(turns.right, seconds.right), resultLeft: result.left };
      });
      expect(positions.turnsBottom).toBeLessThanOrEqual(positions.secondsTop);
      expect(positions.resultLeft).toBeGreaterThan(positions.fractionRight);
    }
  }
  await page.setViewportSize({ width: 1280, height: 1000 });
  if (process.env["SCREENSHOT_PATH"]) await chart.screenshot({ path: process.env["SCREENSHOT_PATH"] });
  expect(errors).toEqual([]);
  await context.close();
  console.log('TPS chart: smooth execution trace, zero-speed pauses, always-visible stabilized overall average, fraction cards, keyboard/card/chart seeking, and mobile layouts passed.');
} finally {
  await browser.close();
}
