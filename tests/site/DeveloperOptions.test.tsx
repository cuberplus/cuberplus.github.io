import { act } from 'react';
import { webcrypto } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NotificationsProvider } from '../../shared/Components/Notifications';
import { DeveloperOptions } from '../../src/developer/DeveloperOptions';
import { developerChanged, isLocalHost, simulationEnabled, simulationKey } from '../../src/developer/local';
import { BREAK_ACTIVE, BREAK_CHANGED, BREAK_SETTINGS, breakDefaults, readTimerBreak } from '../../timer/src/Core/breakReminder';
import { waterBreakPreviewCase } from '../../src/developer/waterBreakPreview';
import { deleteBackupSession, loadBackupOverview, restoreBackupSession } from '../../src/cloud/management';
import { backupNow, connectCloud, disconnectCloud, restoreNow } from '../../src/cloud/backup';
import { connectSharing, deleteShare, deleteShareAndSolves, deleteSharedData, disconnectSharing, listShares } from '../../src/sharing/drive';

jest.mock('../../src/cloud/management', () => ({ loadBackupOverview: jest.fn(), deleteBackupSession: jest.fn(), restoreBackupSession: jest.fn() }));
jest.mock('../../src/cloud/backup', () => ({
  ...jest.requireActual('../../src/cloud/backup'), backupNow: jest.fn(), restoreNow: jest.fn(), connectCloud: jest.fn(), disconnectCloud: jest.fn(),
}));
jest.mock('../../src/sharing/drive', () => ({
  ...jest.requireActual('../../src/sharing/drive'), connectSharing: jest.fn(), disconnectSharing: jest.fn(),
  listShares: jest.fn(), deleteShare: jest.fn(), deleteShareAndSolves: jest.fn(), deleteSharedData: jest.fn(),
}));
beforeAll(() => {
  Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => webcrypto.randomUUID() });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function(this: HTMLDialogElement) { this.open = false; this.dispatchEvent(new Event('close')); } });
});
beforeEach(() => jest.clearAllMocks());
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
test('developer controls are grouped by purpose with preview states in workflow order', () => {
  render(<DeveloperOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Developer options' }));
  const tools = screen.getByRole('group', { name: 'Timer tools' });
  expect(within(tools).getByRole('checkbox', { name: 'Enable simulated cube' })).toBeDefined();
  expect(within(tools).getByRole('checkbox', { name: 'Enable JSON backup controls' })).toBeDefined();
  const timer = screen.getByRole('group', { name: 'Timer notifications' });
  expect(within(timer).getByRole('button', { name: 'Preview PB' })).toBeDefined();
  expect(within(timer).getByRole('group', { name: 'Water-break notification' })).toBeDefined();
  const managers = screen.getByRole('group', { name: 'Management dialogs' });
  expect(within(managers).getByRole('button', { name: 'Preview Manage Backups' })).toBeDefined();
  expect(within(managers).getByRole('button', { name: 'Preview Manage Shared Solves' })).toBeDefined();
  const previewLabels = (name: string) => within(screen.getByRole('group', { name }))
    .getAllByRole('button', { name: /^Preview/ }).filter(button => !button.classList.contains('info-tip')).map(button => button.textContent);
  expect(previewLabels('Cloud backup notifications')).toEqual(['Preview backup in progress', 'Preview completed backup', 'Preview backup failure']);
  expect(previewLabels('Import notifications')).toEqual(['Preview import in progress', 'Preview import saving', 'Preview completed import']);
  expect(previewLabels('CSV export notifications')).toEqual(['Preview CSV export in progress', 'Preview completed CSV export']);
});
test('backup-management preview supports simulated deletion and resets without touching real backups or local storage', async () => {
  const saved = { ...localStorage };
  render(<DeveloperOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Developer options' }));
  const open = screen.getByRole('button', { name: 'Preview Manage Backups' });
  fireEvent.click(open);
  const manager = await screen.findByRole('dialog', { name: 'Manage backups' });
  await within(manager).findByRole('heading', { name: 'Daily practice' });
  expect(within(manager).getByText('Simulated data')).toBeDefined();
  fireEvent.click(within(manager).getByRole('button', { name: 'Delete Daily practice' }));
  const confirmation = screen.getByRole('dialog', { name: 'Delete Daily practice?' });
  fireEvent.click(within(confirmation).getByRole('radio', { name: 'Both' }));
  await act(async () => { fireEvent.click(within(confirmation).getByRole('button', { name: 'Delete' })); });
  expect(within(manager).queryByRole('heading', { name: 'Daily practice' })).toBeNull();
  await act(async () => { fireEvent.click(within(manager).getByRole('button', { name: 'Back up now' })); });
  await act(async () => { fireEvent.click(within(manager).getByRole('button', { name: 'Refresh' })); });
  expect(within(manager).queryByRole('heading', { name: 'Daily practice' })).toBeNull();
  fireEvent.click(within(manager).getByRole('button', { name: 'Close manage backups' }));
  fireEvent.click(open);
  await screen.findByRole('heading', { name: 'Daily practice' });
  expect({ ...localStorage }).toEqual(saved);
  for (const operation of [loadBackupOverview, deleteBackupSession, restoreBackupSession, backupNow, restoreNow, connectCloud, disconnectCloud])
    expect(operation).not.toHaveBeenCalled();
});
test('shared-management preview revokes and clears only sample cards without Google sign-in', async () => {
  const saved = { ...localStorage };
  render(<DeveloperOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Developer options' }));
  fireEvent.click(screen.getByRole('button', { name: 'Preview Manage Shared Solves' }));
  const manager = await screen.findByRole('dialog', { name: 'Shared solves and averages' });
  await within(manager).findByRole('heading', { name: 'Ao1000 - 12.234' });
  expect(within(manager).getByText('Simulated data')).toBeDefined();
  expect(within(manager).getAllByRole('link').every(link => link.classList.contains('btn') && link.getAttribute('href')?.startsWith('about:blank#'))).toBe(true);
  fireEvent.click(within(manager).getByRole('button', { name: /^Revoke link for Ao1000/ }));
  await act(async () => { fireEvent.click(within(screen.getByRole('dialog', { name: 'Revoke shared link?' })).getByRole('button', { name: 'Revoke link' })); });
  expect(within(manager).queryByRole('heading', { name: 'Ao1000 - 12.234' })).toBeNull();
  fireEvent.click(within(manager).getByRole('button', { name: /^Remove link and solve for Single/ }));
  await act(async () => { fireEvent.click(within(screen.getByRole('dialog', { name: 'Remove link and solve?' })).getByRole('button', { name: 'Remove link and solve' })); });
  expect(within(manager).queryByRole('heading', { name: 'Single - 10.345' })).toBeNull();
  fireEvent.click(within(manager).getByRole('button', { name: 'Delete all shared data' }));
  await act(async () => { fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete all shared data?' })).getByRole('button', { name: 'Delete all shared data' })); });
  await act(async () => { fireEvent.click(within(manager).getByRole('button', { name: 'Refresh' })); });
  expect(within(manager).getByText('No published snapshots in this account.')).toBeDefined();
  expect({ ...localStorage }).toEqual(saved);
  for (const operation of [connectSharing, disconnectSharing, listShares, deleteShare, deleteShareAndSolves, deleteSharedData]) expect(operation).not.toHaveBeenCalled();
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
