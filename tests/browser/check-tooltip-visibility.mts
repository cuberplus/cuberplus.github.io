import { failOnBrowserWarnings } from './warnings.mts';
import { chromium, expect } from '@playwright/test';

const base = process.env["SITE_URL"] ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined });
const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
await context.addInitScript(() => localStorage.setItem('theme', 'dark'));
const page = await context.newPage(), errors: Array<string> = [];
failOnBrowserWarnings(page);
page.on('pageerror', error => errors.push(error.message));
const tip = page.getByRole('tooltip');
async function fitsViewport() {
  expect(await tip.locator('.info-tooltip-content').evaluate(element => getComputedStyle(element).textAlign)).toBe('left');
  await expect.poll(() => tip.evaluate(element => {
    const box = element.getBoundingClientRect();
    return box.left >= 0 && box.top >= 0 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1;
  })).toBe(true);
}
async function dismiss() {
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
}
try {
  await page.goto(`${base}/trainer/`);
  await page.getByRole('button', { name: /Orientation Flashcards$/ }).click();
  const trigger = page.getByRole('heading', { name: /^Orientation Flashcards/ }).locator('.info-tip');
  for (const [width, height, zoom] of [[1200, 900, 1], [320, 240, 1], [390, 320, 1.2], [320, 240, .8]] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(zoom => { document.body.style.zoom = String(zoom); }, zoom);
    await trigger.scrollIntoViewIfNeeded();
    const geometry = () => page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight, scrollY]);
    const before = await geometry();
    await trigger.focus();
    await trigger.hover();
    await expect(tip).toBeVisible();
    await fitsViewport();
    expect(await trigger.evaluate(element => {
      const box = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })).toBe(true);
    expect(await geometry()).toEqual(before);
    expect(await tip.evaluate(element => element.matches(':popover-open'))).toBe(true);
    const content = tip.locator('.info-tooltip-content');
    await tip.hover();
    await page.waitForTimeout(200);
    await expect(tip).toBeVisible();
    if (height < 400) {
      expect(await content.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
      await trigger.press('ArrowDown');
      await expect(content).toBeFocused();
      await content.press('End');
      await expect.poll(() => content.evaluate(element => element.scrollTop + element.clientHeight >= element.scrollHeight - 1)).toBe(true);
      await fitsViewport();
    }
    if (process.env["TOOLTIP_SCREENSHOT"] && zoom === 1.2) await page.screenshot({ path: process.env["TOOLTIP_SCREENSHOT"] });
    await dismiss();
    console.log(`PASS tooltip ${width}x${height}, font scale ${zoom}`);
  }
  await page.evaluate(() => { document.body.style.zoom = ''; });
  await page.setViewportSize({ width: 390, height: 400 });
  await page.goto(`${base}/timer/`);
  await page.getByRole('button', { name: 'Options', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Options', exact: true });
  const modalTrigger = dialog.locator('.info-tip').first();
  await modalTrigger.focus();
  await modalTrigger.hover();
  await modalTrigger.click();
  const inspection = dialog.locator('.inspection-options-summary');
  expect(await inspection.locator('..').getAttribute('open')).toBeNull();
  await dialog.getByRole('heading', { name: 'Options', exact: true }).hover();
  await modalTrigger.hover();
  await expect(tip).toBeVisible();
  await fitsViewport();
  expect(await tip.evaluate(element => !!element.closest('dialog') && element.matches(':popover-open'))).toBe(true);
  expect(await tip.evaluate(element => {
    const box = element.querySelector('.tooltip-inner')!.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  })).toBe(true);
  await dismiss();
  await expect(dialog).toBeVisible();
  await inspection.focus();
  await inspection.press('Space');
  await expect(dialog.getByRole('group', { name: 'Inspection settings', exact: true })).toBeVisible();
  await inspection.press('Space');
  await expect(dialog.getByRole('group', { name: 'Inspection settings', exact: true })).toBeHidden();
  const penalty = dialog.getByRole('checkbox', { name: 'Extra-turn +2 penalty', exact: true });
  await dialog.locator('label[for="over-turn-penalty"]').click();
  await expect(penalty).toBeChecked();
  await dialog.locator('label[for="over-turn-penalty"]').click();
  await expect(penalty).not.toBeChecked();
  const highlight = dialog.getByLabel('Replay highlight', { exact: true });
  for (const width of [1200, 390, 320] as const) {
    await page.setViewportSize({ width, height: 900 });
    await highlight.scrollIntoViewIfNeeded();
    const layout = await highlight.evaluate(element => {
      const select = element as HTMLSelectElement;
      const label = select.labels![0], row = label.parentElement!, box = select.getBoundingClientRect(), heading = label.getBoundingClientRect(), help = row.querySelector('.info-tip')!.getBoundingClientRect();
      const style = getComputedStyle(select), painter = document.createElement('canvas').getContext('2d');
      painter!.font = style.font;
      const contentWidth = Math.max(...Array.from(select.options, option => painter!.measureText(option.textContent!).width))
        + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
      return { last: select.closest('dialog')!.lastElementChild!.contains(select), gap: box.left - heading.right,
        aligned: Math.abs(box.top + box.height / 2 - heading.top - heading.height / 2) < 1,
        fits: box.left >= 0 && box.right <= innerWidth && row.scrollWidth <= row.clientWidth, contentFits: contentWidth <= box.width + 1, helpBeforeLabel: help.right <= heading.left };
    });
    expect(layout.last).toBe(true);
    expect(layout.gap).toBeGreaterThanOrEqual(4);
    expect(layout.gap).toBeLessThan(16);
    expect(layout.aligned).toBe(true);
    expect(layout.fits).toBe(true);
    expect(layout.contentFits).toBe(true);
    expect(layout.helpBeforeLabel).toBe(true);
    const columns = await dialog.locator('.timer-option-row').evaluateAll(rows => rows.map(row => {
      const label = row.querySelector('.timer-option-label')!.getBoundingClientRect(), help = row.querySelector('.info-tip')!.getBoundingClientRect(), control = row.querySelector('input');
      return { text: label.left, help: help.left, control: control?.getBoundingClientRect().left,
        centered: Math.abs(label.top + label.height / 2 - help.top - help.height / 2) < 1 };
    }));
    expect(columns).toHaveLength(4);
    for (const column of columns) {
      expect(column.text).toBeCloseTo(columns[0].text, 0);
      expect(column.help).toBeCloseTo(columns[0].help, 0);
      expect(column.help).toBeLessThan(column.text);
      expect(column.centered).toBe(true);
      if (column.control !== undefined) expect(column.control).toBeCloseTo((columns[1].control)!, 0);
    }
  }
  await highlight.selectOption('suggested');
  await page.getByRole('button', { name: 'Close options', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Options', exact: true }).click();
  await expect(highlight).toHaveValue('suggested');
  await highlight.selectOption('current');
  await page.getByRole('button', { name: 'Close options', exact: true }).click();
  for (const width of [1200, 390, 320] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${base}/options/`);
    await page.getByRole('button', { name: 'General', exact: true }).click();
    const control = page.getByLabel('Time precision', { exact: true });
    const heading = page.getByRole('button', { name: 'General', exact: true });
    const inputBox = await control.boundingBox(), headingBox = await heading.boundingBox();
    expect(inputBox!.x - headingBox!.x).toBeGreaterThanOrEqual(width > 768 ? 47 : 23);
    expect(inputBox!.width).toBeLessThanOrEqual(384);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const section = page.locator('.settings-section').filter({ has: page.getByRole('button', { name: 'Break reminder', exact: true }) });
    const help = section.locator('.settings-heading .info-tip');
    for (const expanded of [false, true]) {
      if (expanded) await section.getByRole('button', { name: 'Break reminder', exact: true }).click();
      await help.scrollIntoViewIfNeeded();
      const geometry = () => page.locator('.settings-section').evaluateAll(sections => sections.map(section => {
        const box = section.getBoundingClientRect(); return { top: box.top + scrollY, height: box.height };
      }));
      const before = await geometry();
      await help.hover();
      await expect(tip).toBeVisible();
      expect(await geometry()).toEqual(before);
      await dismiss();
    }
    if (process.env["OPTIONS_LAYOUT_SCREENSHOT"] && width === 1200) await page.screenshot({ path: process.env["OPTIONS_LAYOUT_SCREENSHOT"], fullPage: true });
  }
  await page.setViewportSize({ width: 390, height: 400 });
  await page.goto(`${base}/trainer/`);
  await page.getByRole('button', { name: /Orientation Flashcards$/ }).click();
  await page.evaluate(() => { Object.defineProperty(HTMLElement.prototype, 'showPopover', { configurable: true, writable: true, value: undefined }); });
  await trigger.focus();
  await trigger.hover();
  await expect(tip).toBeVisible();
  await fitsViewport();
  await dismiss();
  expect(errors).toEqual([]);
  console.log('Tooltips fit short/mobile viewports and font scales, remain hoverable, scroll fully, escape modal clipping and retain a manual fallback.');
} finally {
  await context.close();
  await browser.close();
}
