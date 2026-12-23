import { act } from 'react';
import { webcrypto } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NotificationsProvider } from '../../shared/Components/Notifications';
import { DeveloperOptions } from '../../src/developer/DeveloperOptions';
import { developerChanged, isLocalHost, simulationEnabled, simulationKey } from '../../src/developer/local';
import { BREAK_ACTIVE, BREAK_CHANGED, BREAK_SETTINGS, breakDefaults, readTimerBreak } from '../../timer/src/Core/breakReminder';
import { waterBreakPreviewCase } from '../../src/developer/waterBreakPreview';

beforeAll(() => Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => webcrypto.randomUUID() }));
afterEach(() => { cleanup(); sessionStorage.clear(); localStorage.removeItem(BREAK_ACTIVE); localStorage.removeItem(BREAK_SETTINGS); });

test('developer water breaks start immediately for the default duration and can be forced off without changing reminder rules', () => {
  const settings = JSON.stringify({ ...breakDefaults, enabled: true, minutes: 9 });
  localStorage.setItem(BREAK_SETTINGS, settings);
  const changed = jest.fn(); window.addEventListener(BREAK_CHANGED, changed);
  render(<DeveloperOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Developer options' }));
  const show = screen.getByRole('button', { name: 'Show water break' });
  const off = screen.getByRole('button', { name: 'Force off' }) as HTMLButtonElement;
  expect(off.disabled).toBe(true);
  const before = Date.now();
  fireEvent.click(show);
  expect(off.disabled).toBe(false);
  const active = readTimerBreak()!;
  expect(waterBreakPreviewCase(active)?.id).toBe('Gc');
  expect(active.until).toBeGreaterThanOrEqual(before + breakDefaults.minutes * 60000);
  expect(active.until).toBeLessThanOrEqual(Date.now() + breakDefaults.minutes * 60000);
  expect(localStorage.getItem(BREAK_SETTINGS)).toBe(settings);
  fireEvent.click(off);
  expect(off.disabled).toBe(true);
  expect(readTimerBreak()).toBeNull();
  expect(localStorage.getItem(BREAK_ACTIVE)).toBeNull();
  expect(localStorage.getItem(BREAK_SETTINGS)).toBe(settings);
  expect(changed).toHaveBeenCalledTimes(2);
  window.removeEventListener(BREAK_CHANGED, changed);
});

test('developer water-break buttons follow expiration and external dismissal', () => {
  jest.useFakeTimers();
  try {
    render(<DeveloperOptions />);
    fireEvent.click(screen.getByRole('button', { name: 'Developer options' }));
    const show = screen.getByRole('button', { name: 'Show water break' });
    const off = screen.getByRole('button', { name: 'Force off' }) as HTMLButtonElement;
    fireEvent.click(show);
    act(() => jest.advanceTimersByTime(breakDefaults.minutes * 60000));
    expect(off.disabled).toBe(true);
    fireEvent.click(show);
    act(() => { localStorage.removeItem(BREAK_ACTIVE); window.dispatchEvent(new Event(BREAK_CHANGED)); });
    expect(off.disabled).toBe(true);
  } finally { jest.useRealTimers(); }
});

test('developer tools recognize only exact loopback hosts', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]']) expect(isLocalHost(host)).toBe(true);
  for (const host of ['cuberplus.com', 'localhost.example.com', 'notlocalhost', '192.168.1.1', '127.0.0.1.example.com']) expect(isLocalHost(host)).toBe(false);
});

test('unfinished-solve highlights are not a developer-only option', () => {
  render(<DeveloperOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Developer options' }));
  expect(screen.queryByRole('checkbox', { name: 'Highlight solves that end unsolved' })).toBeNull();
});

test('CSV export previews include working progress and a repeat download', async () => {
  render(<NotificationsProvider><DeveloperOptions /></NotificationsProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Developer options' }));
  fireEvent.click(screen.getByRole('button', { name: 'Preview CSV export in progress' }));
  expect(await screen.findByRole('progressbar', { name: 'CSV export progress' })).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Preview completed CSV export' }));
  const download = screen.getByRole('link', { name: 'Download CSV again' });
  expect(download.getAttribute('download')).toBe('sample-solves.csv');
  expect(download.classList.contains('btn-primary')).toBe(true);
  expect(screen.queryByRole('progressbar', { name: 'CSV export progress' })).toBeNull();
  expect(screen.getByText('Your download has started. Save another copy anytime.')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss CSV export' }));
  expect(screen.queryByRole('status', { name: 'CSV export' })).toBeNull();
});

test('developer help does not toggle the simulated cube setting', async () => {
  render(<DeveloperOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Developer options' }));
  const help = screen.getByRole('button', { name: /Show Try simulated cube in Timer cube setup/ });
  await act(async () => { fireEvent.click(help); });
  expect(await screen.findByRole('tooltip')).toBeDefined();
  expect((screen.getByRole('checkbox', { name: 'Enable simulated cube' }) as HTMLInputElement).checked).toBe(false);
  expect(sessionStorage.getItem(simulationKey)).toBeNull();
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(help.getAttribute('aria-expanded')).toBe('false'));
});
test('import previews share the real working, saving and completion notification without importing data', async () => {
  render(<NotificationsProvider><DeveloperOptions /></NotificationsProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Developer options' }));
  fireEvent.click(screen.getByRole('button', { name: 'Preview import in progress' }));
  const notice = await screen.findByRole('status', { name: 'Solve import' });
  expect(notice.textContent).toContain('50 / 100 solves');
  expect(within(notice).getByRole('progressbar', { name: 'Import activity' })).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Preview import saving' }));
  expect(notice.textContent).toContain('Saving imported solves: 50 / 95');
  expect(notice.textContent).toContain('Still working; keep this tab open.');
  fireEvent.click(screen.getByRole('button', { name: 'Preview completed import' }));
  expect(notice.classList.contains('export-notification--done')).toBe(true);
  expect(notice.textContent).toContain('Imported 95 solves; skipped 5 duplicates.');
  expect(within(notice).queryByRole('progressbar')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss solve import' }));
  expect(screen.queryByRole('status', { name: 'Solve import' })).toBeNull();
});

test('local developer previews use the notification stack without changing real cloud settings', async () => {
  const changed = jest.fn();
  window.addEventListener(developerChanged, changed);
  render(<NotificationsProvider><DeveloperOptions /></NotificationsProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Developer options' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Enable simulated cube' }));
  expect(sessionStorage.getItem(simulationKey)).toBe('true');
  expect(simulationEnabled()).toBe(true);
  expect(changed).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Preview backup failure' }));
  fireEvent.click(screen.getByRole('button', { name: 'Preview PB' }));
  const stack = await waitFor(() => screen.getByRole('region', { name: 'Notifications' }));
  expect(within(stack).getByRole('alert', { name: 'Cloud backup' })).toBeDefined();
  expect(within(stack).getByRole('status', { name: 'Personal best' })).toBeDefined();
  expect(within(stack).getByRole('button', { name: 'Share PB' }).hasAttribute('disabled')).toBe(false);
  fireEvent.click(within(stack).getByRole('button', { name: 'Sign in to Google' }));
  expect(within(stack).getByRole('progressbar', { name: 'Cloud backup progress' })).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Preview completed backup' }));
  expect(within(stack).getByText('Backup complete')).toBeDefined();
  fireEvent.click(within(stack).getByRole('button', { name: 'Dismiss cloud backup notification' }));
  fireEvent.click(within(stack).getByRole('button', { name: 'Dismiss personal best' }));
  expect(localStorage.getItem('cuberplus-cloud-progress')).toBeNull();
  window.removeEventListener(developerChanged, changed);
});
