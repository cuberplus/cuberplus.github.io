import { failOnBrowserWarnings } from './warnings.mts';
import type { Locator, Page } from '@playwright/test';
import { chromium, expect } from '@playwright/test';

const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined });
const base = process.env["SITE_URL"] ?? 'http://127.0.0.1:4173';
const errors: Array<string> = [];
async function timerFacelets(page: Page, scramble?: string) {
  return page.locator('.site-page--timer .cuberplus-page').evaluate((node, scramble) => {
    const key = Object.keys(node).find((key): key is `__reactFiber$${string}` => key.startsWith('__reactFiber$'));
    if (!key) throw new Error('Timer fiber not found');
    let fiber: TimerTestFiber | null | undefined = (node as HTMLElement & Record<`__reactFiber$${string}`, TimerTestFiber>)[key];
    while (fiber) {
      for (let hook = fiber.memoizedState; hook; hook = hook.next) {
        const value = hook.memoizedState?.current;
        if (typeof value?.prepare === 'function' && typeof value?.turn === 'function') {
          if (scramble !== undefined) {
            value.synchronize(value.cube.facelets(value.cube.solved()));
            value.prepare(scramble);
            return value.cube.facelets(value.cube.solved().applyAlg(scramble));
          }
          return value.facelets;
        }
      }
      fiber = fiber.return;
    }
    throw new Error('Timer engine not found');
  }, scramble);
}
async function expectSpaced(moves: Locator) {
  const boxes = await moves.evaluateAll(elements => elements.map((element: Node )=> {
    const range = document.createRange();
    range.selectNodeContents(element);
    const { left, right, top } = range.getBoundingClientRect();
    return { left, right, top };
  }));
  expect(boxes.length).toBeGreaterThan(1);
  expect(boxes.slice(1).every((box, i) => box.top > boxes[i].top || box.left > boxes[i].right)).toBe(true);
  expect(boxes.every(box => box.right > box.left)).toBe(true);
}
const movePositions = (moves: Locator) => moves.evaluateAll(elements => elements.map(element => {
  const { x, y, width, height } = element.getBoundingClientRect();
  const frame = element.closest('.scramble-content')!;
  const padding = frame.querySelector('.move:not(.correction)')!.getBoundingClientRect().top - frame.getBoundingClientRect().top;
  return { x, y: y - padding, width, height };
}));
const scrambleEdges = (moves: Locator) => moves.evaluateAll(elements => {
  const boxes = elements.map(element => element.getBoundingClientRect());
  return { left: Math.min(...boxes.map(box => box.left)), right: Math.max(...boxes.map(box => box.right)) };
});
const scrambleLines = (moves: Locator) => moves.evaluateAll(elements => new Set(elements.map(element => element.getBoundingClientRect().top)).size);
async function expectWithinScramble(corrections: Locator, original: Locator) {
  const [edges, boxes] = await Promise.all([
    scrambleEdges(original.locator('.move:not(.correction)')),
    corrections.locator('.move').evaluateAll(elements => elements.map(element => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return { left, right, top, bottom };
    })),
  ]);
  for (const box of boxes) {
    expect(box.left).toBeGreaterThanOrEqual(edges.left - .1);
    expect(box.right).toBeLessThanOrEqual(edges.right + .1);
  }
}
try {
  for (const width of [1440, 390] as const) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width === 390, hasTouch: width === 390 });
    const page = await context.newPage();
    failOnBrowserWarnings(page);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/timer/`);
    const setup = page.getByRole('button', { name: 'Bluetooth cube setup', exact: true });
    await setup.focus();
    await setup.press('Enter');
    const help = page.getByRole('button', { name: "Find my cube's MAC address", exact: true });
    await expect(help).toHaveCSS('text-decoration-line', 'none');
    await help.focus();
    expect(await help.evaluate(button => button.matches(':focus-visible'))).toBe(true);
    await help.press('Enter');
    const helpDialog = page.getByRole('dialog', { name: /Find your cube's Bluetooth MAC address/ });
    await expect(helpDialog).toBeVisible();
    for (const link of await helpDialog.getByRole('link').all()) await expect(link).toHaveCSS('text-decoration-line', 'none');
    await helpDialog.getByRole('button', { name: 'Close MAC address help' }).click();
    await page.getByRole('dialog', { name: 'Bluetooth cube setup', exact: true }).getByRole('button', { name: 'Close cube setup' }).click();
    if (width === 390) {
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(`${base}/sw.js`);
      await context.setOffline(true);
      await page.reload();
    }
    const simulator = page.getByText('Try simulated cube', { exact: true });
    await expect(simulator).toBeEnabled({ timeout: 60000 });
    const accent = await page.evaluate(() => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--cp-accent)';
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    await simulator.evaluate(button => (button as HTMLElement).click());
    const guided = page.getByRole('button', { name: 'Perform guided move', exact: true });
    await expect(guided).toBeEnabled({ timeout: 60000 });
    await timerFacelets(page, 'U D F');
    for (const move of ["U'", "D'", 'R']) await page.getByRole('button', { name: move, exact: true }).click();
    const partials = page.locator('.scramble .partial');
    await expect(partials).toHaveText(['U', 'D']);
    for (const partial of await partials.all()) await expect(partial).toHaveCSS('background-color', 'rgb(245, 185, 66)');
    await expect(page.locator('.scramble .correction')).toHaveText("R'");
    await expect(page.locator('.scramble .correction')).toHaveCSS('background-color', 'rgb(220, 53, 69)');
    await expect(page.locator('.scramble .move:visible')).toHaveText(["R'", 'U', 'D', 'F']);
    await expectSpaced(page.locator('.scramble .move:visible'));
    for (let i = 0; i < 4; i++) await guided.click();
    await expect(page.getByRole('button', { name: 'Simulate solve', exact: true })).toBeEnabled();
    // Seed a double turn deterministically; all turns below go through the UI.
    const targetFacelets = await timerFacelets(page, 'R2 U F');
    const original = page.getByRole('group', { name: 'Original scramble', exact: true });
    const corrections = page.getByRole('group', { name: 'Correction moves', exact: true });
    const route = page.getByRole('group', { name: 'Path to scrambled state', exact: true });
    await expect(original.locator('.move:not(.correction):visible')).toHaveText(['R2', 'U', 'F']);
    await expectSpaced(original.locator('.move:not(.correction):visible'));
    const normalPositions = await movePositions(original.locator('.move'));
    expect(await scrambleLines(original.locator('.move'))).toBeGreaterThanOrEqual(2);
    const normalEdges = await scrambleEdges(original.locator('.move'));
    await expect(page.locator('.scramble-content')).toHaveCSS('padding-top', '0px');
    await expect(original.locator('.current')).toHaveCSS('background-color', 'rgb(101, 211, 176)');
    await page.getByRole('button', { name: 'R', exact: true }).click();
    await expect(original.locator('.current.partial')).toHaveText('R2');
    await expect(original.locator('.partial')).toHaveCSS('background-color', 'rgb(245, 185, 66)');
    await page.getByRole('button', { name: 'R', exact: true }).click();
    await expect(original.locator('.done')).toHaveText('R2');
    await expect(original.locator('.done')).toHaveCSS('color', accent);
    expect(await movePositions(original.locator('.move'))).toEqual(normalPositions);
    const pendingPositions = await movePositions(original.locator('.move:not(.done):not(.correction)'));
    await page.getByRole('button', { name: 'F', exact: true }).click();
    await expect(original.locator('.move:not(.correction):visible')).toHaveText(['U', 'F']);
    await expect(original.locator('.done')).toBeHidden();
    await expect(page.locator('.scramble-content')).toHaveCSS('padding-top', '0px');
    expect(await movePositions(original.locator('.move:not(.done):not(.correction)'))).toEqual(pendingPositions);
    await expect(corrections.locator('.move')).toHaveText(["F'"]);
    await expect(corrections.locator('.current')).toHaveCSS('background-color', 'rgb(220, 53, 69)');
    await expect(page.locator('.scramble .move:visible')).toHaveText(["F'", 'U', 'F']);
    await expectSpaced(page.locator('.scramble .move:visible'));
    await page.getByRole('button', { name: 'L', exact: true }).click();
    await expect(corrections.locator('.move')).toHaveText(["L'", "F'"]);
    expect(await movePositions(original.locator('.move:not(.done):not(.correction)'))).toEqual(pendingPositions);
    await guided.click();
    expect(await movePositions(original.locator('.move:not(.done):not(.correction)'))).toEqual(pendingPositions);
    await guided.click();
    await expect(corrections).toHaveCount(0);
    await expect(original.locator('.move:not(.correction):visible')).toHaveText(['R2', 'U', 'F']);
    expect(await movePositions(original.locator('.move:not(.done):not(.correction)'))).toEqual(pendingPositions);
    await expect(original.locator('.current')).toHaveText('U');
    // Ten off-track moves must still replace the scramble with a real solver route.
    for (let i = 0; i < 9; i++) await page.getByRole('button', { name: i % 2 ? 'D' : 'L', exact: true }).click();
    await expect(corrections.locator('.move')).toHaveCount(9);
    await expectSpaced(corrections.locator('.move'));
    await expectWithinScramble(corrections, original);
    expect(await page.locator('.scramble-content').evaluate(frame => parseFloat(getComputedStyle(frame).paddingTop))).toBeGreaterThan(0);
    expect(await movePositions(original.locator('.move:not(.done):not(.correction)'))).toEqual(pendingPositions);
    await page.getByRole('button', { name: 'D', exact: true }).click();
    await expect(guided).toBeEnabled({ timeout: 60000 });
    await expect(route).toBeVisible();
    const routeEdges = await scrambleEdges(route.locator('.move'));
    expect(await scrambleLines(route.locator('.move'))).toBeGreaterThanOrEqual(2);
    expect(routeEdges.right - routeEdges.left).toBeLessThanOrEqual(normalEdges.right - normalEdges.left + 1);
    await expect(page.locator('.scramble-content')).toHaveCSS('padding-top', '0px');
    await expect(page.getByText('New route to the same scrambled state', { exact: true })).toHaveCount(0);
    await expect(original).toHaveCount(0);
    await expect(corrections).toHaveCount(0);
    await expectSpaced(route.locator('.move'));
    await guided.click();
    await expect(route.locator('.done').first()).toHaveCSS('color', accent);
    const remaining = await route.locator('.move:not(.correction)').allTextContents();
    const completed = await route.locator('.done').allTextContents();
    const pending = await route.locator('.move:not(.done):not(.correction)').allTextContents();
    const routePositions = await movePositions(route.locator('.move:not(.done):not(.correction)'));
    const next = await route.locator('.current').innerText();
    await page.getByRole('button', { name: 'RL'.includes(next[0]) ? 'F' : 'R', exact: true }).click();
    await expect(route.locator('.move:not(.correction):visible')).toHaveText(pending);
    await expect(route.locator('.done').first()).toBeHidden();
    expect(await movePositions(route.locator('.move:not(.done):not(.correction)'))).toEqual(routePositions);
    await expect(corrections.locator('.current')).toHaveCSS('background-color', 'rgb(220, 53, 69)');
    await guided.click();
    await expect(route.locator('.move:not(.correction):visible')).toHaveText(remaining);
    expect(await movePositions(route.locator('.move:not(.done):not(.correction)'))).toEqual(routePositions);
    await expect(route.locator('.done')).toHaveText(completed);
    await expect(route.locator('.current')).toHaveText(next);
    const simulate = page.getByRole('button', { name: 'Simulate solve', exact: true });
    for (let i = 0; i < 100 && !await simulate.isEnabled(); i++) await guided.click();
    await expect(simulate).toBeEnabled();
    await expect(route.locator('.move:not(.done)')).toHaveCount(0);
    expect(await route.locator('.done').count()).toBeGreaterThan(0);
    for (const move of await route.locator('.done').all()) await expect(move).toHaveCSS('color', accent);
    const target = await timerFacelets(page);
    expect(target).toBe(targetFacelets);
    // Corrections near a wrapped scramble's final moves reuse completed rows.
    await timerFacelets(page, 'R U F2 L D B2 R2 U2 F D2 L2 B U R F2 D L B2 U2 R2');
    await expect(original.locator('.move')).toHaveCount(20);
    const wrappedPositions = await movePositions(original.locator('.move'));
    for (let i = 0; i < 18; i++) await guided.click();
    expect(await movePositions(original.locator('.move'))).toEqual(wrappedPositions);
    const wrappedPending = await movePositions(original.locator('.move:not(.done)'));
    for (let i = 0; i < 9; i++) {
      await page.getByRole('button', { name: i % 2 ? 'F' : 'R', exact: true }).click();
      expect(await movePositions(original.locator('.move:not(.done)'))).toEqual(wrappedPending);
      await expect(page.locator('.scramble-content')).toHaveCSS('padding-top', '0px');
      await expectWithinScramble(corrections, original);
    }
    await expectSpaced(page.locator('.scramble .move:visible'));
    for (let i = 0; i < 9; i++) await guided.click();
    await expect(corrections).toHaveCount(0);
    expect(await movePositions(original.locator('.move'))).toEqual(wrappedPositions);
    await timerFacelets(page, 'F U');
    await expect(original.locator('.move')).toHaveText(['F', 'U']);
    for (const move of ["F'", 'B', 'R']) await page.getByRole('button', { name: move, exact: true }).click();
    await expect(page.locator('.scramble .move:visible')).toHaveText(["R'", "B'", 'F', 'U']);
    await expect(page.locator('.scramble .partial')).toHaveText(["B'", 'F']);
    for (const partial of await page.locator('.scramble .partial').all()) await expect(partial).toHaveCSS('background-color', 'rgb(245, 185, 66)');
    await expect(corrections.locator('.move:not(.partial)')).toHaveCSS('background-color', 'rgb(220, 53, 69)');
    await expectSpaced(page.locator('.scramble .move:visible'));
    for (let i = 0; i < 4; i++) await guided.click();
    await expect(simulate).toBeEnabled();
    await timerFacelets(page, 'F');
    await expect(original.locator('.move')).toHaveText(['F']);
    for (const move of ["F'", 'B', 'F', 'F']) await page.getByRole('button', { name: move, exact: true }).click();
    await expect(page.locator('.scramble .move:visible')).toHaveText(["B'"]);
    await expect(corrections.locator('.current.partial')).toHaveCSS('background-color', 'rgb(245, 185, 66)');
    await guided.click();
    await expect(simulate).toBeEnabled();
    await page.evaluate(() => localStorage.setItem('theme', 'clown-poker'));
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'clown-poker');
    const marquee = page.locator('.timer-marquee');
    await expect(marquee).toBeVisible();
    await expect(page.getByRole('button', { name: /^(Pause|Resume) lights$/ })).toHaveCount(0);
    const bulbs = marquee.locator('.timer-marquee-bulb');
    const checkBulbSpacing = async () => {
      const spacings = await marquee.locator('.timer-marquee-edge').evaluateAll(edges => edges.flatMap(edge => {
        const boxes = Array.from(edge.children, bulb => bulb.getBoundingClientRect());
        return boxes.slice(1).map((box, i) => Math.hypot(box.x - boxes[i].x, box.y - boxes[i].y));
      }));
      expect(Math.min(...spacings)).toBeGreaterThan(12);
      expect(Math.max(...spacings)).toBeLessThan(14);
    };
    await expect.poll(() => bulbs.count()).toBeGreaterThan(44);
    await checkBulbSpacing();
    const redMargins = await bulbs.evaluateAll(elements => elements.map(bulb => {
      const box = bulb.getBoundingClientRect(), frame = bulb.closest('.timer-marquee')!;
      const rim = frame.getBoundingClientRect(), band = parseFloat(getComputedStyle(frame).borderTopWidth);
      const edge = bulb.parentElement!.className;
      if (edge.endsWith('--top')) return [box.top - rim.top, rim.top + band - box.bottom];
      if (edge.endsWith('--right')) return [rim.right - box.right, box.left - (rim.right - band)];
      if (edge.endsWith('--bottom')) return [rim.bottom - box.bottom, box.top - (rim.bottom - band)];
      return [box.left - rim.left, rim.left + band - box.right];
    }));
    expect(Math.min(...redMargins.flat())).toBeGreaterThanOrEqual(3);
    const lightStyle = (property: string) => bulbs.first().evaluate((bulb, property) => getComputedStyle(bulb, '::after').getPropertyValue(property), property);
    await expect.poll(() => lightStyle('opacity')).toBe('0');
    await page.getByText('Try simulated cube', { exact: true }).evaluate(button => (button as HTMLElement).click());
    await expect(guided).toBeEnabled({ timeout: 60000 });
    await timerFacelets(page, 'R U');
    for (const move of ['R', 'U']) await page.getByRole('button', { name: move, exact: true }).click();
    await expect(marquee).toHaveClass(/timer-marquee--on/);
    await expect.poll(() => lightStyle('animation-name')).toBe('timer-marquee-chase');
    await checkBulbSpacing();
    const bulbCount = await bulbs.count();
    const delays = await bulbs.evaluateAll(elements => elements.map(bulb => getComputedStyle(bulb, '::after').animationDelay));
    expect(new Set(delays).size).toBe(bulbCount);
    const chase = await marquee.evaluate(frame => {
      const lights = Array.from(frame.querySelectorAll('.timer-marquee-bulb'));
      const animations = frame.getAnimations({ subtree: true }).filter(animation =>
        animation instanceof CSSAnimation && animation.animationName === 'timer-marquee-chase');
      const snapshot = (time: number) => {
        animations.forEach(animation => { animation.pause(); animation.currentTime = time; });
        return lights.map(light => Number(getComputedStyle(light, '::after').opacity) > 0.5);
      };
      return { initial: snapshot(0), advanced: snapshot(200) };
    });
    const snakes = chase.initial.filter((lit, i, lights) => lit && !lights[(i + lights.length - 1) % lights.length]).length;
    expect(snakes).toBeGreaterThan(3);
    expect(chase.advanced).not.toEqual(chase.initial);
    await page.getByRole('button', { name: 'Options', exact: true }).click();
    await page.locator('#hide-visuals-title').click();
    const hideLights = page.getByRole('checkbox', { name: 'Marquee lights', exact: true });
    await hideLights.check();
    await expect(marquee).not.toHaveClass(/timer-marquee--on/);
    await expect.poll(() => lightStyle('opacity')).toBe('0');
    await checkBulbSpacing();
    await hideLights.uncheck();
    await page.getByRole('button', { name: 'Close options', exact: true }).click();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(() => lightStyle('animation-name')).toBe('none');
    await expect.poll(() => lightStyle('opacity')).toBe('1');
    await simulate.click();
    await expect(marquee).not.toHaveClass(/timer-marquee--on/);
    await expect.poll(() => lightStyle('opacity')).toBe('0');
    await checkBulbSpacing();
    await context.close();
    console.log(`PASS scramble spacing, partial/completed colors, corrections and recovery at ${width}px${width === 390 ? ' (offline PWA)' : ''}`);
  }
  expect(errors).toEqual([]);
} finally {
  await browser.close();
}
