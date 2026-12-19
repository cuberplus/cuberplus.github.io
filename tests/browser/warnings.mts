import type { BrowserContext, Page } from '@playwright/test';

const watched = new WeakSet<BrowserContext>();
let failed = false;
process.on('exit', () => { if (failed) process.exitCode = 1; });

export function failOnBrowserWarnings(page: Page): void {
  const context = page.context();
  if (watched.has(context)) return;
  watched.add(context);
  void context.addInitScript(() => {
    for (const level of ['warn', 'error'] as const) {
      Object.defineProperty(console, level, { configurable: false, writable: false, value: console[level].bind(console) });
    }
    Object.defineProperty(globalThis, 'console', { configurable: false, writable: false, value: console });
    addEventListener('error', event => { console.error(event.message); }, true);
    addEventListener('unhandledrejection', event => { console.error(String(event.reason)); }, true);
  }).catch((failure: unknown) => {
    failed = true;
    process.exitCode = 1;
    console.error('Could not protect browser diagnostics:', failure);
  });
  context.on('console', message => {
    if (message.type() !== 'warning' && message.type() !== 'error') return;
    failed = true;
    process.exitCode = 1;
    console.error(`Browser ${message.type()}: ${message.text()} (${message.location().url})`);
  });
  context.on('weberror', event => {
    failed = true;
    process.exitCode = 1;
    console.error(`Browser runtime error: ${event.error().message}`);
  });
}
