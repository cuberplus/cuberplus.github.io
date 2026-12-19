import { failOnBrowserWarnings } from './warnings.mts';
import { chromium, expect } from '@playwright/test';

const base = process.env["SITE_URL"] ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage(), errors: Array<string> = [];
failOnBrowserWarnings(page);
page.on('pageerror', error => errors.push(error.message));

try {
  await page.goto(`${base}/options/`);
  await page.getByRole('button', { name: 'General', exact: true }).click();
  await page.getByRole('button', { name: 'Clown Poker theme', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'clown-poker');
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#154b3e');
  await expect(page.getByRole('link', { name: 'm6x11plus font by Daniel Linssen' })).toBeVisible();
  expect(await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].some(font => font.family === 'm6x11plus' && font.status === 'loaded');
  })).toBe(true);
  const fontScale = await page.evaluate(async () => {
    const face = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules])
      .find((rule): rule is CSSFontFaceRule => rule instanceof CSSFontFaceRule && rule.style.fontFamily.includes('m6x11plus'));
    if (!face) throw new Error('Clown Poker font face is missing');
    const unscaled = await new FontFace('PokerUnscaled', face.style.getPropertyValue('src')).load();
    document.fonts.add(unscaled);
    const sample = document.createElement('span');
    sample.textContent = 'xxxxxxxxxx';
    sample.style.cssText = 'position:absolute;visibility:hidden;font-size:100px;letter-spacing:0';
    document.body.append(sample);
    try {
      const canvas = document.createElement('canvas').getContext('2d')!;
      canvas.font = '100px PokerUnscaled';
      const original = canvas.measureText(sample.textContent).width;
      canvas.font = '100px m6x11plus';
      return { text: sample.getBoundingClientRect().width / original, chart: canvas.measureText(sample.textContent).width / original };
    } finally {
      sample.remove();
      document.fonts.delete(unscaled);
    }
  });
  expect(fontScale.text).toBeCloseTo(1.125, 3);
  expect(fontScale.chart).toBeCloseTo(1.125, 3);
  const red = page.getByRole('button', { name: 'Next theme', exact: true });
  await expect(red).toHaveCSS('background-color', 'rgb(201, 54, 48)');
  for (const control of [red, page.getByRole('link', { name: 'Options', exact: true })]) {
    const ratio = await control.evaluate(element => {
      const luminance = (color: string)  => color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map((value: number)  => {
        value /= 255;
        return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
      }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
      const style = getComputedStyle(element), text = luminance(style.color), background = luminance(style.backgroundColor);
      return (Math.max(text, background) + .05) / (Math.min(text, background) + .05);
    });
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  }
  await red.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', '90s');
  await page.getByRole('button', { name: 'Previous theme', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'clown-poker');

  for (const width of [1440, 390, 320] as const) {
    await page.setViewportSize({ width, height: 1000 });
    const picker = page.getByRole('region', { name: 'Theme picker' });
    const bounds = await picker.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await expect(page.getByRole('button', { name: 'Clown Poker theme', exact: true })).toBeVisible();
    for (const control of [page.locator('h1'), page.getByRole('button', { name: 'Next theme', exact: true }), page.getByRole('combobox', { name: 'Font size', exact: true })]) {
      expect(await control.evaluate(element => parseFloat(getComputedStyle(element).letterSpacing))).toBeGreaterThan(0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  for (const width of [1440, 320] as const) {
    await page.setViewportSize({ width, height: 1000 });
    for (const route of ['/timer/', '/analyzer/', '/scrambler/', '/trainer/', '/database/', '/options/'] as const) {
      await page.goto(`${base}${route}`);
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'clown-poker');
      await expect(page.locator('body')).toHaveCSS('font-family', /m6x11plus/);
      await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(21, 75, 62)');
      await expect(page.locator('body')).toHaveCSS('font-synthesis', 'none');
      if (route === '/scrambler/') {
        await expect(page.locator('.site-page--scrambler')).toHaveCSS('font-family', /m6x11plus/);
        await expect(page.getByRole('button', { name: 'Print sheet', exact: true })).toBeEnabled({ timeout: 120000 });
        const typography = await page.locator('.site-page--scrambler :is(h2, .section-number, .row-number, .algorithm)').evaluateAll(elements =>
          elements.filter(element => element.getClientRects().length).map(element => ({
            label: element.className || element.tagName,
            family: getComputedStyle(element).fontFamily,
            spacing: parseFloat(getComputedStyle(element).letterSpacing),
          })));
        expect(typography.length).toBeGreaterThan(2);
        for (const { label, family, spacing } of typography) {
          expect(family, `${label} uses the theme font`).toContain('m6x11plus');
          expect(spacing, `${label} has readable tracking`).toBeGreaterThan(0);
        }
        await page.getByRole('button', { name: 'Options', exact: true }).click();
        await expect(page.locator('dialog[open] select').first()).toHaveCSS('font-family', /m6x11plus/);
        await page.keyboard.press('Escape');
        await page.emulateMedia({ media: 'print' });
        await expect(page.locator('.worksheet .algorithm').first()).toHaveCSS('font-family', /m6x11plus/);
        await page.emulateMedia({ media: 'screen' });
      }
      if (route === '/database/') {
        await page.getByRole('searchbox', { name: 'Search cases or algorithms' }).fill('PLL-T');
        await expect(page.locator('.database-case').first()).toBeVisible();
      }
      const tracking = await page.locator('body, h1, .cuberplus-brand, button, input, select, textarea').evaluateAll(elements =>
        elements.filter(element => element.getClientRects().length).map(element => ({
          label: element.getAttribute('aria-label') ?? element.tagName,
          spacing: parseFloat(getComputedStyle(element).letterSpacing),
        })));
      for (const { label, spacing } of tracking) expect(spacing, `${route}: ${label} has readable tracking`).toBeGreaterThan(0);
      const art = await page.locator('.cuberplus-page:visible').evaluate(element => getComputedStyle(element).backgroundImage);
      expect(art).toContain('radial-gradient');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${route} fits at ${width}px`).toBe(true);
    }
  }
  const crt = () => page.locator('body').evaluate(element => {
    const style = getComputedStyle(element, '::after');
    return { pointerEvents: style.pointerEvents, texture: style.backgroundImage, animation: style.animationName, display: style.display };
  });
  expect(await crt()).toMatchObject({ pointerEvents: 'none', animation: 'none' });
  expect((await crt()).texture).toContain('repeating-linear-gradient');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect((await crt()).animation).toBe('none');
  await page.emulateMedia({ media: 'print' });
  expect((await crt()).display).toBe('none');
  await expect(page.locator('.cuberplus-page:visible')).toHaveCSS('background-image', 'none');
  await page.emulateMedia({ media: 'screen', forcedColors: 'active' });
  expect((await crt()).display).toBe('none');
  await page.emulateMedia({ forcedColors: 'none' });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'clown-poker');

  const fallbackContext = await browser.newContext();
  await fallbackContext.addInitScript(() => localStorage.setItem('theme', 'clown-poker'));
  await fallbackContext.route('**/*.css*', async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/(font-family:\s*)(\\?["'])?m6x11plus\2/, '$1$2UnavailablePixelFont$2');
    await route.fulfill({ response, body });
  });
  const fallback = await fallbackContext.newPage();
  failOnBrowserWarnings(fallback);
  await fallback.goto(`${base}/options/`);
  await fallback.getByRole('button', { name: 'General', exact: true }).click();
  await fallback.evaluate(() => document.fonts.ready);
  expect(await fallback.evaluate(() => [...document.fonts].some(font => font.family === 'm6x11plus' && font.status === 'loaded'))).toBe(false);
  await expect(fallback.getByRole('button', { name: 'Clown Poker theme', exact: true })).toBeVisible();
  expect(await fallback.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await fallback.getByRole('button', { name: 'Next theme', exact: true }).click();
  await expect(fallback.locator('html')).toHaveAttribute('data-theme', '90s');
  await fallbackContext.close();

  const unstyled = await context.newPage();
  failOnBrowserWarnings(unstyled);
  await unstyled.route('**/*', route => {
    const url = new URL(route.request().url());
    const bootstrap = ['/analyzer/theme-init.js', '/@react-refresh', '/@vite/client'].includes(url.pathname);
    if (route.request().resourceType() === 'script' && !bootstrap) return route.fulfill({ contentType: 'application/javascript', body: '' });
    return route.continue();
  });
  await unstyled.goto(`${base}/options/`);
  await expect(unstyled.locator('html')).toHaveAttribute('data-theme', 'clown-poker');
  await expect(unstyled.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#154b3e');
  await unstyled.close();
  await page.getByRole('button', { name: 'General', exact: true }).click();
  await page.getByRole('button', { name: 'Dark theme', exact: true }).click();
  await expect(page.locator('body')).toHaveCSS('letter-spacing', 'normal');
  await expect(page.locator('body')).not.toHaveCSS('font-synthesis', 'none');
  expect(errors).toEqual([]);
  console.log('PASS Clown Poker selection, pixel font, small screens, routes, keyboard controls, CRT accessibility, and first paint');
} finally {
  await browser.close();
}
