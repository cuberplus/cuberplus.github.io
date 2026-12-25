import { isInaccessible } from '@testing-library/dom';
import { within } from '@testing-library/react';

export function namedButton(name: string, root: HTMLElement = document.body): HTMLElement {
  const page = root.querySelector<HTMLElement>('div[class^="site-page--"]:not([hidden])') ?? root;
  const candidate = [...page.querySelectorAll('button')].find(button =>
    (button.getAttribute('aria-label') === name || button.textContent?.trim() === name) &&
    !isInaccessible(button));
  // Keep the accessibility assertion, but avoid computing names for unrelated controls.
  return within(candidate?.parentElement ?? page).getByRole('button', { name });
}

export function namedLink(name: string): HTMLElement {
  const page = document.querySelector<HTMLElement>('div[class^="site-page--"]:not([hidden])') ?? document.body;
  const candidate = [...page.querySelectorAll('a')].find(link =>
    (link.getAttribute('aria-label') === name || link.textContent?.trim() === name) &&
    !isInaccessible(link));
  return within(candidate?.parentElement ?? page).getByRole('link', { name });
}
