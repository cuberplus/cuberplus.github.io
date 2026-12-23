import { expect, test } from '@jest/globals';
import { render, screen, within } from '@testing-library/react';
import App from '../../src/Pages/Home/Home';
import Navigation, { APP_VERSION } from '@cuberplus/navigation';

test('the homepage footer contains copyright, shared version and social icons', () => {
  render(<App />);
  const footer = screen.getByRole('contentinfo');
  expect(footer.textContent).toBe(`\u00a9 CuberPlus 2026 \u00b7 ${APP_VERSION}`);
  expect(within(footer).getByRole('link', { name: 'CuberPlus on Discord' }).getAttribute('href')).toBe('https://discord.gg/ft7tmsSWs');
  expect(within(footer).getByRole('link', { name: 'CuberPlus on GitHub' }).getAttribute('href')).toBe('https://github.com/CuberPlus/cuberplus.github.io');
  expect(footer.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(2);
});

test.each(['home', 'timer', 'smartcubeanalyzer', 'scrambler', 'database', 'trainer', 'explorer', 'options'] as const)(
  'shared navigation marks only %s as the current page',
  current => {
    render(<Navigation current={current} />);
    const links = within(screen.getByRole('navigation', { name: 'CuberPlus' })).getAllByRole('link');
    expect(links).toHaveLength(8);
    const active = links.filter(link => link.getAttribute('aria-current') === 'page');
    expect(active).toHaveLength(1);
    expect(active[0].getAttribute('href')).toBe(current === 'home' ? '/' : `/${current === 'smartcubeanalyzer' ? 'analyzer' : current}/`);
    expect(links.every(link => link.querySelector('svg[aria-hidden="true"]'))).toBe(true);
  },
);

test('the homepage offers Timer first and the database last, with the correct live paths', () => {
  render(<App />);
  const tools = within(screen.getByRole('region', { name: 'Cubing tools' }));
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Tools for better solves');
  expect(tools.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
    '/timer/', '/analyzer/', '/scrambler/', '/trainer/', '/database/',
  ]);
  expect(tools.getAllByRole('heading', { level: 2 }).map(heading => heading.textContent)).toEqual([
    'Timer', 'Smartcube Analyzer', 'Scrambler', 'Trainer', 'Algorithm Database', 'More coming soon',
  ]);
  expect(screen.queryByText(/The CuberPlus toolkit|Two tools\. Better solves\.|Analyze your solve data/)).toBeNull();
});

test('each tool has an accessible screenshot, description, features, and a clear action', () => {
  render(<App />);
  for (const name of ['Timer', 'Smartcube Analyzer', 'Scrambler', 'Trainer', 'Algorithm Database']) {
    const card = within(screen.getByRole('region', { name: 'Cubing tools' })).getByRole('link', { name });
    const image = within(card).getByRole('img');
    expect(image.getAttribute('alt')).toMatch(/showing|trainer with/);
    expect(image.getAttribute('src')).toBeTruthy();
    expect(image.getAttribute('width')).toBe('1440');
    expect(image.getAttribute('height')).toBe('900');
    expect(card.getAttribute('aria-describedby')).toBeTruthy();
    expect(within(card).getAllByRole('listitem')).toHaveLength(2);
    expect(within(card).getByText(/^Open /).textContent).toMatch(/Open (timer|analyzer|scrambler|trainer|database)/);
  }
  expect(screen.queryByText('Analyzer preview shown with demo data.')).toBeNull();
});

test('the brand and skip link remain alongside the shared navigation', () => {
  render(<App />);
  expect(screen.getByRole('link', { name: 'CuberPlus home' }).getAttribute('href')).toBe('/');
  expect(screen.getByRole('link', { name: 'Skip to tools' }).getAttribute('href')).toBe('#tools');
  expect(screen.getByRole('region', { name: 'Cubing tools' }).id).toBe('tools');
  const navigation = screen.getByRole('navigation', { name: 'CuberPlus' });
  const links = within(navigation).getAllByRole('link');
  expect(links.map(link => [link.getAttribute('aria-label'), link.getAttribute('href')])).toEqual([
    ['Home', '/'], ['Timer', '/timer/'],
    ['Smartcube Analyzer', '/analyzer/'], ['Trainer', '/trainer/'], ['Scrambler', '/scrambler/'],
    ['Database', '/database/'], ['Explorer', '/explorer/'], ['Options', '/options/'],
  ]);
  expect(links[0].getAttribute('aria-current')).toBe('page');
  expect(links.slice(1).every(link => !link.hasAttribute('aria-current'))).toBe(true);
  expect(screen.queryByRole('link', { name: /Explore tools/ })).toBeNull();
});

test('the coming-soon card is informational rather than a nonworking link', () => {
  render(<App />);
  const card = screen.getByRole('article', { name: 'More coming soon' });
  expect(within(card).getByText('More cubing tools are on the way.')).toBeTruthy();
  expect(within(card).queryByRole('link')).toBeNull();
  expect(within(card).queryByRole('button')).toBeNull();
});
