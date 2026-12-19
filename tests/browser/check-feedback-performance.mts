import { failOnBrowserWarnings } from './warnings.mts';
import { chromium, expect } from '@playwright/test';

const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined });
try {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    localStorage.setItem('theme', 'dark');
    window.analysisCalls = [];
  });
  const page = await context.newPage(), errors: Array<string> = [];
  failOnBrowserWarnings(page);
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/\/timer\/src\/Analysis\/(analysis|favoriteAlgorithms)\.ts(?:\?.*)?$/, async route => {
    const response = await route.fetch(), body = await response.text();
    const instrumented = body.replace(/(export function (solveAnalysis|usedAlgorithms)\([^\n]*\) \{)/g,
      '$1\nif (typeof document !== "undefined") globalThis.analysisCalls.push("$2");');
    expect(instrumented).not.toBe(body);
    await route.fulfill({ response, body: instrumented });
  });
  await page.goto(`${process.env["SITE_URL"] ?? 'http://127.0.0.1:5173'}/options/`);
  const count = await page.evaluate(async () => {
    const [{ parseCsv }, { loadCube }, { previewSolve }, { saveSolves }] = await Promise.all([
      import('/smartcubeanalyzer/src/Data/CsvParser.ts'), import('/timer/src/Core/puzzle.ts'),
      import('/timer/src/Data/csvImport.ts'), import('/timer/src/Data/storage.ts'),
    ]);
    const cube = await loadCube(), csv = await (await fetch('/smartcubeanalyzer/public/demo/cfop-small.csv')).text();
    const solves = parseCsv(csv, ',', true).map(data => ({ ...previewSolve(data, cube), imported: undefined }))
      .filter(solve => solve.status === 'complete' && solve.moves.length);
    await saveSolves(solves);
    const [{ default: { createElement, useContext } }, { default: { createRoot } }, { SettingsContext }, { useSolveMetrics }, { SolveMistakes }] = await Promise.all([
      import('/node_modules/.vite/deps/react.js'), import('/node_modules/.vite/deps/react-dom_client.js'), import('/shared/navigation/index.tsx'),
      import('/shared/statistics/useSolveMetrics.ts'), import('/timer/src/Components/SolveMistakes.tsx'),
    ]);
    const host = document.createElement('div'); host.id = 'feedback-performance'; document.body.append(host);
    function Rows() {
      const scores = useSolveMetrics(solves, { highlight: false });
      return createElement('output', { id: 'scored-solves' }, [...scores.values()].filter(value => value.fluency !== null).length);
    }
    let target = solves.at(-1)!;
    function Audit() {
      const settings = useContext(SettingsContext);
      return createElement(SettingsContext.Provider, { value: { ...settings, showFluency: true } },
        createElement(Rows), createElement('div', { 'data-feedback-target': target!.id },
          createElement(SolveMistakes, { solve: target, cube, history: solves })));
    }
    window.analysisCalls = [];
    window.feedbackTicks = 0;
    window.feedbackClock = window.setInterval(() => window.feedbackTicks++, 10);
    window.feedbackRoot = createRoot(host);
    window.feedbackRoot.render(createElement(Audit));
    window.switchFeedback = (index: number) => {
      const next = solves.at(index);
      if (!next) throw new Error('Missing feedback target');
      target = next; window.feedbackRoot.render(createElement(Audit)); return target.id;
    };
    return solves.length;
  });
  expect(count).toBeGreaterThan(400);
  await expect(page.locator('#scored-solves')).toHaveText(String(count), { timeout: 60000 });
  await expect(page.locator('#feedback-performance [aria-label="Solve mistakes"]')).not.toContainText('Analyzing solve mistakes', { timeout: 60000 });
  const warmStart = Date.now();
  const target = await page.evaluate(() => { window.switchFeedback(-2); return window.switchFeedback(-3); });
  await expect(page.locator('[data-feedback-target]')).toHaveAttribute('data-feedback-target', target);
  await expect(page.locator('#feedback-performance [aria-label="Solve mistakes"]')).not.toContainText('Analyzing solve mistakes', { timeout: 60000 });
  const result = await page.evaluate(() => {
    window.clearInterval(window.feedbackClock);
    window.feedbackRoot.unmount();
    return { mainThreadAnalysisCalls: window.analysisCalls, ticks: window.feedbackTicks };
  });
  expect(result.mainThreadAnalysisCalls).toEqual([]);
  expect(result.ticks).toBeGreaterThan(3);
  expect(errors).toEqual([]);
  console.log(`Passed: ${count} Fluency scores and solve feedback, no main-thread reconstruction or algorithm recognition; ${result.ticks} UI heartbeats; warm switch ${Date.now() - warmStart}ms.`);
} finally {
  await browser.close();
}
