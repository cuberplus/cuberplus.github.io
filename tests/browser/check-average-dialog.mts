import { failOnBrowserWarnings } from './warnings.mts';
import { chromium, expect } from '@playwright/test';
import type { AverageRow } from '../../timer/src/Components/AverageDialog';
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined });
try {
  const context = await browser.newContext();
  await context.addInitScript(() => localStorage.setItem('theme', 'dark'));
  const page = await context.newPage();
  failOnBrowserWarnings(page);
  const errors: Array<string> = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env["SITE_URL"] ?? 'http://127.0.0.1:5188');
  await page.waitForSelector('html[data-theme="dark"]');
  await page.evaluate(async () => {
    const { default: React } = await import('/node_modules/.vite/deps/react.js');
    const { createRoot } = (await import('/node_modules/.vite/deps/react-dom_client.js')).default;
    const { flushSync } = (await import('/node_modules/.vite/deps/react-dom.js')).default;
    const current = await import('/timer/src/Components/AverageDialog.tsx');
    const { formatSeconds, streakDate } = await import('/shared/display.ts');
    await import('/timer/src/CSS/AverageDialog.css');
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    window.averageReplay = null;
    window.renderAverage = (original, showDate) => {
      const rows: (AverageRow<{ id: string }> & { tps: number; penalty: number; date: number })[] = Array.from({ length: 10000 }, (_, index) => ({
        solve: { id: `solve-${index + 1}` }, number: index + 1, time: index === 8765 ? 'DNF' : (10000 - index) / 100,
        turns: index === 5555 ? 123456 : 50, tps: index === 6789 ? 1234.56 : 4.1,
        trimmed: index < 500 ? 'worst' : index >= 9500 ? 'best' : null, penalty: index === 6000 ? 12 : 0,
        date: Date.UTC(2026, 0, 1) + index * 86400000,
      }));
      flushSync(() => root.render(React.createElement('dialog', { key: `${original}-${showDate}`, open: true, className: 'panel average-dialog' },
        React.createElement(current.AverageDetails<{ id: string }>, {
          rows: original ? rows.slice(0, 999) : rows, time: 50, precision: 2, showDate, heading: 'test-average',
          view: solve => { window.averageReplay = solve.id; },
          closeButton: React.createElement('button', { className: 'btn-close', 'aria-label': 'Close average' }),
          share: React.createElement('button', { className: 'btn', onClick: () => { window.averageShare = rows.length; } }, 'Share average'),
        }))));
      if (original) {
        // A full native-table reference, independent of the virtual window and Git history.
        const body = host.querySelector('tbody'), template = body!.querySelector('tr');
        const fragment = document.createDocumentFragment();
        for (const row of rows.slice(999)) {
          const element = template!.cloneNode(true), fields = (element as Element).querySelectorAll('.average-cell');
          fields[0].textContent = String(row.number);
          const value = row.time === 'DNF' ? 'DNF' : `${formatSeconds(row.time)}s`;
          fields[1].replaceChildren();
          if (row.trimmed) {
            const span = document.createElement('span');
            span.className = `average-trimmed-${row.trimmed}`;
            span.textContent = `(${value})`;
            fields[1].append(span);
          } else fields[1].textContent = value;
          if (row.penalty) {
            const badge = document.createElement('span');
            badge.className = 'badge text-bg-warning ms-1';
            badge.textContent = `+${row.penalty}`;
            fields[1].append(badge);
          }
          fields[2].textContent = String(row.turns);
          fields[3].textContent = row.tps.toFixed(2);
          if (showDate) fields[4].textContent = streakDate(row.date);
          fields[1].setAttribute('aria-label', `Solve ${row.number}: ${value}, open replay`);
          fragment.append(element);
        }
        body!.append(fragment);
        host.querySelector('h2')!.textContent = 'Ao10000: 50.00s';
        const latest = new Date(rows.at(-1)!.date), date = host.querySelector('[aria-label="Average date"]');
        (date! as HTMLTimeElement).dateTime = latest.toISOString();
        date!.textContent = latest.toLocaleString();
      }
    };
  });
  const table = page.locator('dialog.average-dialog table');
  const dialog = page.locator('dialog.average-dialog');
  const realRows = table.locator('tbody tr[data-average-index]');
  const screenshot = () => dialog.screenshot({ animations: 'disabled', caret: 'hide' });
  const positions = [['top', 0, 0], ['middle', .5, 5000], ['end', 1, 9999]] as const;
  const move = async (fraction: number, index: number, virtual: boolean) => {
    await dialog.evaluate((element, fraction) => { element.scrollTop = (element.scrollHeight - element.clientHeight) * fraction; }, fraction);
    if (virtual) await expect(table.locator(`tbody tr[data-average-index="${index}"]`)).toBeAttached();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const dimensions = () => dialog.evaluate(element => {
    const table = element.querySelector('table');
    const row = table!.querySelector('tbody tr:not(.average-sizing):not(.average-spacer)');
    return {
      columns: Array.from(table!.querySelectorAll('thead tr:not(.average-sizing) th')).map(cell => cell.getBoundingClientRect().width),
      row: row!.getBoundingClientRect().height, height: element.scrollHeight,
      penalty: table!.querySelector('[aria-label^="Solve 6001:"]')?.closest('tr')!.getBoundingClientRect().height,
      table: table!.getBoundingClientRect().width, dialog: element.getBoundingClientRect().width,
    };
  });
  for (const width of [1440, 390] as const) for (const showDate of [false, true]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(showDate => window.renderAverage(true, showDate), showDate);
    await expect(table.locator('tbody tr')).toHaveCount(10000);
    const before = await dimensions();
    await page.mouse.move(0, 0);
    const reference = new Map();
    for (const [name, fraction, index] of positions) {
      await move(fraction, index, false);
      reference.set(name, await screenshot());
    }
    await page.evaluate(showDate => window.renderAverage(false, showDate), showDate);
    await expect(table).toHaveAttribute('aria-rowcount', '10001');
    await expect.poll(() => realRows.count()).toBeLessThan(60);
    const after = await dimensions();
    expect(after.dialog).toBe(before.dialog);
    expect(after.table).toBeCloseTo(before.table, 0);
    expect(after.row).toBeCloseTo(before.row, 0);
    before.columns.forEach((value, index) => expect(after.columns[index]).toBeCloseTo(value, 0));
    expect(Math.abs(after.height - before.height)).toBeLessThan(2);
    for (const [name, fraction, index] of positions) {
      await move(fraction, index, true);
      expect(await screenshot(), `${width}px, showDate=${showDate}, ${name}`).toEqual(reference.get(name));
    }
    await dialog.evaluate(element => { element.scrollTop = 5998 * 45.78125; });
    await expect(table.locator('[aria-label^="Solve 6001:"]').first()).toBeAttached();
    await expect.poll(async () => Math.abs((await dimensions()).penalty! - before.penalty!)).toBeLessThan(1);
    await expect.poll(async () => Math.abs((await dimensions()).height - before.height)).toBeLessThan(2);
    const firstWidths = after.columns;
    await dialog.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect(realRows.last().locator('th')).toHaveText('10000');
    await expect.poll(() => realRows.count()).toBeLessThan(60);
    (await dimensions()).columns.forEach((value, index) => expect(value).toBeCloseTo(firstWidths[index], 0));
    await realRows.last().locator('button').first().click();
    await expect.poll(() => page.evaluate(() => window.averageReplay)).toBe('solve-10000');
    await dialog.evaluate(element => { element.scrollTop = 0; });
    await expect(realRows.first().locator('th')).toHaveText('1');
    await table.getByRole('button', { name: 'Time', exact: true }).click();
    await expect(realRows.first().locator('th')).toHaveText('10000');
    await table.getByRole('button', { name: 'Time', exact: true }).click();
    await expect(realRows.first().locator('th')).toHaveText('8766');
    await table.getByRole('button', { name: 'Solve', exact: true }).click();
    await expect(realRows.first().locator('th')).toHaveText('1');
    await table.getByRole('button', { name: 'Solve', exact: true }).click();
    await expect(realRows.first().locator('th')).toHaveText('10000');
    await table.getByRole('button', { name: 'Solve', exact: true }).click();
    await expect(realRows.first().locator('th')).toHaveText('1');
    const boundary = realRows.last();
    const number = Number(await boundary.locator('th').textContent());
    await boundary.locator('button').last().focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('button:focus')).toHaveAttribute('aria-label', `Solve ${number + 1}, open replay`);
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('button:focus')).toHaveAttribute('aria-label', new RegExp(`^Solve ${number}:`));
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => window.averageReplay)).toBe(`solve-${number}`);
    await dialog.getByRole('button', { name: 'Share average', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.averageShare)).toBe(10000);
  }
  expect(errors).toEqual([]);
  console.log('Average dialog: unchanged desktop/mobile geometry, bounded rows, native scrolling, sorting, replay, sharing and keyboard boundaries passed.');
  await context.close();
} finally {
  await browser.close();
}
