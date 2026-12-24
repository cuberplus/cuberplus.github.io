import { failOnBrowserWarnings } from './warnings.mts';
import { chromium, expect } from '@playwright/test';
import type { Locator , Page } from '@playwright/test';

const themes = ['light', 'dark', 'aurora', 'disco', 'inferno', '90s'];
async function setTheme(page: Page, theme: string) {
  await page.evaluate((theme: string|undefined )=> {
    document.documentElement.dataset["theme"] = theme;
    document.documentElement.dataset["bsTheme"] = theme === 'light' || theme === '90s' ? 'light' : 'dark';
  }, theme);
}
async function expectVisibleClose(close: Locator) {
  await expect(close).toBeVisible();
  await expect(close.locator('svg')).toBeVisible();
  await expect(close).toHaveClass('notification-close');
  const contrast = await close.evaluate((button: Element )=> {
    const luminance = (color: string )=> {
      const channels = color.match(/\d+/g)!.slice(0, 3).map(Number).map((value: number )=> value / 255)
        .map((value: number )=> value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
      return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
    };
    const foreground = luminance(getComputedStyle(button).color);
    const background = luminance(getComputedStyle((button.closest('article, .pb-celebration, aside'))!).backgroundColor);
    return (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05);
  });
  expect(contrast).toBeGreaterThanOrEqual(4.5);
  const bounds = await close.boundingBox();
  expect(bounds!.width).toBeGreaterThanOrEqual(44 - .01);
  expect(bounds!.height).toBeGreaterThanOrEqual(44 - .01);
}

const base = process.env["SITE_URL"] ?? 'http://127.0.0.1:5180';
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => {
    localStorage.setItem('theme', 'dark');
    localStorage.setItem('sharing-mode', 'text');
    Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: {} });
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { window.sharedBlitzText = text; } } });
  });
  const page = await context.newPage(), errors: Array<string> = [], diagnostics: Array<string> = [];
  failOnBrowserWarnings(page);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.text().startsWith('[Timer diagnostics]')) diagnostics.push(message.text());
    if (message.text().includes('Encountered two children with the same key')) errors.push(message.text());
  });
  await page.route(/\/timer\/src\/Bluetooth\/bluetooth\.ts(?:\?.*)?$/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `export class BluetoothCube {
      connection = null;
      async connect(mac, receive, connected) { window.testCubeEvent = receive; this.connection = { deviceName: 'GAN12 ui test', capabilities: { facelets: true } }; connected(this.connection); await this.refresh(); }
      async refresh() { window.testCubeEvent?.({ type: 'FACELETS', facelets: 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB' }); }
      async disconnect() { this.connection = null; }
    }`,
  }));
  await page.goto(`${base}/timer/`);
  const pulse = await page.getByRole('button', { name: 'Bluetooth cube setup', exact: true }).evaluate(button => {
    const animation = button.getAnimations().find((animation): animation is CSSAnimation => animation instanceof CSSAnimation && animation.animationName === 'cube-connect-pulse');
    if (!animation) throw new Error('Missing cube setup pulse');
    animation.pause();
    const sample = (time: CSSNumberish|null)  => {
      animation.currentTime = time;
      const style = getComputedStyle(button);
      return { opacity: Number(style.opacity), scale: new DOMMatrixReadOnly(style.transform).a };
    };
    return { small: sample(0), large: sample(600) };
  });
  expect(pulse.small.opacity).toBeLessThan(pulse.large.opacity);
  expect(pulse.small.scale).toBeLessThan(pulse.large.scale);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await page.getByRole('button', { name: 'Bluetooth cube setup', exact: true }).evaluate(button => button.getAnimations().length)).toBe(0);
  await page.getByRole('button', { name: 'Options', exact: true }).click();
  const notificationOptions = page.locator('.pb-notification-options');
  await expect(notificationOptions).not.toHaveAttribute('open');
  await expect(notificationOptions.locator('.pb-notification-row .btn').first()).toBeHidden();
  await notificationOptions.locator('summary button').focus();
  await expect(page.getByRole('tooltip')).toBeVisible();
  await expect(notificationOptions).not.toHaveAttribute('open');
  await notificationOptions.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(notificationOptions).toHaveAttribute('open');
  for (const width of [1440, 375, 320] as const) {
    await page.setViewportSize({ width, height: 900 });
    for (const category of ['Single', 'Ao5', 'Ao12', 'Ao100', 'Ao1000'] as const) {
      const row = page.getByRole('group', { name: category, exact: true });
      await expect(row.getByRole('radio')).toHaveCount(3);
      const bounds = await row.evaluate(element => {
        const label = element.querySelector('span')!.getBoundingClientRect();
        const controls = element.querySelector('.btn-group')!.getBoundingClientRect();
        return { labelY: label.y + label.height / 2, controlsY: controls.y + controls.height / 2, labelRight: label.right, controlsLeft: controls.left, right: controls.right };
      });
      expect(Math.abs(bounds.labelY - bounds.controlsY)).toBeLessThan(2);
      expect(bounds.labelRight).toBeLessThan(bounds.controlsLeft);
      expect(bounds.right).toBeLessThanOrEqual(width);
      if (width === 1440) {
        const groupWidth = await row.locator('.btn-group').evaluate(element => element.getBoundingClientRect().width);
        for (const mode of ['On', 'Daily', 'Off'] as const) {
          await row.getByText(mode, { exact: true }).click();
          const widths = await row.locator('.btn').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().width));
          expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(.01);
          expect(await row.locator('.btn-group').evaluate(element => element.getBoundingClientRect().width)).toBe(groupWidth);
        }
      }
    }
  }
  const single = page.getByRole('group', { name: 'Single', exact: true });
  await single.getByText('Daily', { exact: true }).click();
  await single.getByRole('radio', { name: 'Daily', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(single.getByRole('radio', { name: 'Off', exact: true })).toBeChecked();
  await page.reload();
  await page.getByRole('button', { name: 'Options', exact: true }).click();
  await expect(notificationOptions).not.toHaveAttribute('open');
  await notificationOptions.locator('summary').click();
  await expect(page.getByRole('group', { name: 'Single', exact: true }).getByRole('radio', { name: 'Off', exact: true })).toBeChecked();
  await page.getByRole('button', { name: 'Close options', exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('link', { name: 'Trainer', exact: true }).click();
  await expect(page.getByRole('button', { name: /PLL Blitz$/ })).toBeVisible();
  await page.getByRole('button', { name: 'Bluetooth cube setup', exact: true }).click();
  await page.getByRole('button', { name: 'Connect cube', exact: true }).click();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (const [kind, count] of [['PLL', 21], ['OLL', 57]] as const) {
    await page.getByRole('button', { name: new RegExp(`${kind} Blitz$`) }).click();
    await page.getByRole('button', { name: 'Start Blitz', exact: true }).click();
    for (let index = 0; index < count; index++) {
      await expect(page.getByText(`Case ${index + 1} of ${count}`, { exact: true })).toBeVisible({ timeout: 10000 });
      const current = page.locator('.trainer-case-current');
      const label = await current.locator('strong').textContent();
      const preAuf = await current.getAttribute('data-pre-auf'), postAuf = await current.getAttribute('data-post-auf');
      await page.evaluate(async ({ kind, label, preAuf, postAuf }) => {
        const [{ algorithms }, { loadCube }, { blitzPattern }] = await Promise.all([
          import('/src/database/algorithms.ts'), import('/timer/src/Core/puzzle.ts'), import('/src/trainer/blitz.ts'),
        ]);
        const cube = await loadCube(), entry = algorithms.find(entry => `${entry.category} ${entry.id}` === label);
        if (!entry) throw new Error('Missing Blitz case');
        let pattern = blitzPattern(cube, { ...entry, preAuf: preAuf ?? undefined, postAuf: postAuf ?? undefined });
        for (const move of await cube.solution(cube.facelets(pattern))) {
          window.testCubeEvent({ type: 'MOVE', move });
          pattern = pattern.applyMove(move);
          if (kind === 'OLL' && [...cube.facelets(pattern).slice(0, 9)].every(face => face === 'U') &&
            ['EDGES', 'CORNERS'].every(orbit => pattern.patternData[orbit].pieces.every((piece, i) => i < 4 || piece === i && pattern.patternData[orbit].orientation[i] === 0))) break;
        }
      }, { kind, label, preAuf, postAuf });
    }
    const notice = page.getByRole('article', { name: `${kind} Blitz personal best` });
    await expect(notice).toBeVisible();
    await expect(page.locator('.blitz-notifications')).toHaveAttribute('popover', 'manual');
    await expect(notice.locator('.blitz-party-popper')).toBeVisible();
    await expect(notice.locator('.info-tip')).toHaveCount(0);
    await expect(notice.getByRole('button', { name: 'Delete blitz' })).toHaveCount(0);
    expect(await notice.locator('.blitz-popper-cone').evaluate(element => getComputedStyle(element).animationName)).toBe('blitz-popper-pop');
    for (const selector of ['.blitz-popper-cone', '.blitz-popper-confetti'] as const) {
      const timing = await notice.locator(selector).evaluate(element => {
        const animation = element.getAnimations()[0], duration = Number(animation.effect!.getTiming().duration);
        animation.currentTime = duration * 6.5;
        const { currentIteration, progress } = animation.effect!.getComputedTiming();
        return { currentIteration, progress, playState: animation.playState };
      });
      expect(timing.currentIteration).toBeGreaterThanOrEqual(6);
      expect(timing.progress).not.toBeNull();
      expect(timing.playState).toBe('running');
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await notice.locator('.blitz-popper-cone').evaluate(element => getComputedStyle(element).animationName)).toBe('none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    for (const theme of themes) {
      await setTheme(page, theme);
      const close = notice.getByRole('button', { name: 'Dismiss Blitz personal best' });
      await expectVisibleClose(close);
      if (kind === 'PLL' && ['light', 'dark'].includes(theme) && process.env["BLITZ_PB_SCREENSHOT"]) {
        await notice.screenshot({ path: process.env["BLITZ_PB_SCREENSHOT"].replace(/\.png$/, `-${theme}.png`), animations: 'disabled' });
      }
    }
    await setTheme(page, 'dark');
    const position = await notice.boundingBox();
    expect(position!.y).toBeLessThan(30);
    expect(1440 - position!.x - position!.width).toBeLessThan(30);
    await notice.getByRole('button', { name: 'Share result', exact: true }).click();
    await expect(notice.getByLabel('Result to share')).toHaveValue(new RegExp(`^CuberPlus ${kind} Blitz:`));
    expect(await notice.getByLabel('Result to share').inputValue()).toContain(`1. ${kind}`);
    await notice.getByRole('button', { name: 'Copy result', exact: true }).click();
    await expect(notice.getByText('Result copied.')).toBeVisible();
    expect(await page.evaluate(() => window.sharedBlitzText)).toBe(await notice.getByLabel('Result to share').inputValue());
    await notice.getByRole('button', { name: /View Blitz details/ }).click();
    const blitzDetails = page.getByRole('dialog', { name: `${kind} Blitz details`, exact: true });
    await expect(blitzDetails).toBeVisible();
    await expect(blitzDetails.locator('tbody tr')).toHaveCount(count);
    await expect(blitzDetails.getByRole('button', { name: 'Close Blitz details' })).toBeFocused();
    await expect(notice).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(blitzDetails).toBeHidden();
    await expect(notice.getByRole('button', { name: /View Blitz details/ })).toBeFocused();
    const options = page.getByRole('button', { name: 'Options', exact: true });
    await options.focus();
    await page.keyboard.press('Enter');
    await expect(notice).toBeHidden();
    await page.getByRole('button', { name: 'Close options', exact: true }).click();
    await expect(notice).toBeVisible();
    for (const width of [320, 1440] as const) {
      await page.setViewportSize({ width, height: 900 });
      const bounds = await notice.boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    }
    await notice.getByRole('button', { name: 'Dismiss Blitz personal best' }).click();
    await expect(notice).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeFocused();
    const result = page.getByRole('region', { name: 'Blitz result' });
    await expect(result.locator('details').first()).not.toHaveAttribute('open');
    await expect(page.getByRole('heading', { name: 'Blitz history', exact: true })).toBeInViewport();
    await expect(page.locator('.trainer-run-time')).toContainText('Best');
    await result.getByText('Case breakdown', { exact: true }).click();
    await expect(result.locator('tbody tr')).toHaveCount(count);
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.getByText(`Case 1 of ${count}`, { exact: true })).toBeVisible({ timeout: 10000 });
    for (let i = 0; i < count; i++) await page.getByRole('button', { name: 'Skip case', exact: true }).click();
    await expect(page.getByRole('article', { name: `${kind} Blitz personal best` })).toHaveCount(0);
    await expect(page.locator('.trainer-run-time').first()).toHaveText('DNF');
    await expect(page.locator('.trainer-run')).toHaveCount(2);
    const skippedRun = page.locator('.trainer-run').first();
    await skippedRun.locator('summary').first().click();
    await skippedRun.getByRole('button', { name: 'Delete blitz', exact: true }).click();
    await expect(page.locator('.trainer-run')).toHaveCount(1);
    await expect(page.getByRole('region', { name: 'Blitz result' })).toHaveCount(0);
    expect(await page.evaluate(async () => (await import('/src/trainer/blitz.ts')).readBlitzRuns().filter(run => run.dnf).length)).toBe(0);
    await page.getByRole('button', { name: 'Back to drills', exact: true }).click();
  }
  await page.getByRole('link', { name: 'Timer', exact: true }).click();
  await page.getByRole('button', { name: 'Options', exact: true }).click();
  if (!await notificationOptions.evaluate(element => (element as HTMLDialogElement).open)) await notificationOptions.locator('summary').click();
  await page.getByRole('group', { name: 'Single', exact: true }).getByText('On', { exact: true }).click();
  await page.getByRole('button', { name: 'Close options', exact: true }).click();
  await expect(page.locator('.site-page--timer .scramble .move').first()).toBeVisible({ timeout: 15000 });
  await page.evaluate(() => {
    const moves = [...document.querySelectorAll('.site-page--timer .scramble .move')].map(element => element.textContent.trim());
    moves.forEach((move, index) => window.testCubeEvent({ type: 'MOVE', move, serial: index + 1, localTimestamp: performance.now(), cubeTimestamp: null }));
    for (const serial of [moves.length + 1, moves.length + 3]) {
      window.testCubeEvent({ type: 'MOVE', move: 'R', serial, localTimestamp: performance.now(), cubeTimestamp: null });
    }
  });
  expect(diagnostics.some(message => message.includes('Move counter gap or reset') && message.includes('"phase":"solving"') && message.includes('"expectedFacelets"') && message.includes('"recentEvents"'))).toBe(true);
  await expect(page.locator('.site-page--timer .scramble .move').first()).toBeVisible({ timeout: 15000 });
  await page.evaluate(() => {
    const moves = [...document.querySelectorAll('.site-page--timer .scramble .move')].map(element => element.textContent.trim());
    const inverse = (move: string)  => move.endsWith('2') ? move : move.endsWith("'") ? move.slice(0, -1) : `${move}'`;
    for (const move of [...moves, ...moves.toReversed().map(inverse)]) {
      window.testCubeEvent({ type: 'MOVE', move, localTimestamp: performance.now(), cubeTimestamp: null });
    }
  });
  const timerNotices = page.getByRole('region', { name: 'Notifications', exact: true });
  const singleClose = timerNotices.getByRole('button', { name: 'Dismiss personal best', exact: true }).first();
  const streakClose = timerNotices.getByRole('button', { name: 'Dismiss daily streak', exact: true }).first();
  await expect(singleClose).toBeVisible();
  await expect(streakClose).toBeVisible();
  await page.evaluate(async () => {
    localStorage.setItem('cuberplus-cloud-auto-100', 'true');
    localStorage.setItem('cuberplus-cloud-progress', JSON.stringify({
      pending: Array.from({ length: 100 }, (_, i) => `old-${i}`), pbs: [], lastBackup: {},
    }));
    const backupModule = performance.getEntriesByType('resource').map(entry => entry.name)
      .findLast(url => new URL(url).pathname === '/src/cloud/backup.ts') ?? '/src/cloud/backup.ts';
    await (await import(backupModule)).initializeCloud();
  });
  const cloudError = timerNotices.getByRole('alert', { name: 'Cloud backup', exact: true });
  await expect(cloudError).toBeVisible();
  await expect(cloudError.getByRole('button', { name: 'Sign in to Google', exact: true })).toBeVisible();
  await expect(cloudError.getByRole('button', { name: 'Ignore', exact: true })).toBeVisible();
  const stack = await timerNotices.evaluate(element => [...element.children].map(card => {
    const bounds = card.getBoundingClientRect();
    return { width: bounds.width, top: bounds.top, bottom: bounds.bottom };
  }));
  expect(stack.length).toBeGreaterThanOrEqual(3);
  for (let i = 1; i < stack.length; i++) {
    expect(stack[i].width).toBeCloseTo(stack[0].width, 1);
    expect(stack[i].top).toBeGreaterThan(stack[i - 1].bottom);
  }
  for (const theme of themes) {
    await setTheme(page, theme);
    await expectVisibleClose(singleClose);
    await expectVisibleClose(streakClose);
  }
  await setTheme(page, 'dark');
  await singleClose.click();
  await streakClose.click();
  await cloudError.getByRole('button', { name: 'Ignore', exact: true }).click();
  await expect(cloudError).toHaveCount(0);
  await page.evaluate(async () => {
    const backupModule = performance.getEntriesByType('resource').map(entry => entry.name)
      .findLast(url => new URL(url).pathname === '/src/cloud/backup.ts') ?? '/src/cloud/backup.ts';
    const { noteCloudSolve, initializeCloud } = await import(backupModule);
    for (let i = 1; i < 100; i++) await noteCloudSolve({ id: `ignored-${i}`, status: 'complete' }, []);
    await initializeCloud();
  });
  await expect(cloudError).toHaveCount(0);
  await page.evaluate(async () => {
    const backupModule = performance.getEntriesByType('resource').map(entry => entry.name)
      .findLast(url => new URL(url).pathname === '/src/cloud/backup.ts') ?? '/src/cloud/backup.ts';
    await (await import(backupModule)).noteCloudSolve({ id: 'ignored-100', status: 'complete' }, []);
  });
  await expect(cloudError).toBeVisible();
  await cloudError.getByRole('button', { name: 'Dismiss cloud backup notification', exact: true }).click();
  await expect(cloudError).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
  console.log('Notification settings, party-popper PB/history flows, desync diagnostics, and notification close buttons in all six themes passed.');
} finally {
  await browser.close();
}
