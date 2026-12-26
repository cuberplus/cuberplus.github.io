import { act } from 'react';
import { fireEvent, render, screen, cleanup, within } from '@testing-library/react';
import { CloudNotice, CloudOptions } from '../../src/cloud/CloudOptions';
import { backupNow, cloudState, configureCloud, connectCloud, disconnectCloud, dismissCloudMessage, ignoreCloudMessage, restoreNow } from '../../src/cloud/backup';
import { Notification, Notifications, NotificationsProvider } from '../../shared/Components/Notifications';
import { PageLocation, PageVisible } from '@cuberplus/navigation';
import { deleteBackupSession, loadBackupOverview, restoreBackupSession } from '../../src/cloud/management';

jest.mock('../../src/cloud/management', () => ({
  loadBackupOverview: jest.fn(), deleteBackupSession: jest.fn(), restoreBackupSession: jest.fn(),
}));
const overview = { savedAt: '2026-12-24T12:00:00.000Z', bytes: 1_250_000,
  sessions: [{ name: 'Practice', cloudCount: 3, localCount: 2, latest: '2026-12-24T12:00:00.000Z' }] };

let mockCloudChanged: () => void;
jest.mock('../../src/cloud/backup', () => ({
  cloudState: jest.fn(), subscribeCloud: (listener: () => void) => { mockCloudChanged = listener; return () => {}; },
  configureCloud: jest.fn(), connectCloud: jest.fn(async () => {}), disconnectCloud: jest.fn(async () => {}),
  backupNow: jest.fn(async () => true), restoreNow: jest.fn(async () => false),
  dismissCloudMessage: jest.fn(), ignoreCloudMessage: jest.fn(), initializeCloud: jest.fn(async () => {}),
}));
const initial = {
  provider: 'google' as const, every100: false, onPb: false, pending: 0, lastBackup: null,
  configured: true, connected: true, busy: false, message: '', error: false, backupProgress: null,
};
beforeEach(() => {
  jest.clearAllMocks(); jest.mocked(cloudState).mockReturnValue(initial);
  jest.mocked(loadBackupOverview).mockResolvedValue(overview);
  jest.mocked(deleteBackupSession).mockResolvedValue({ ...overview, sessions: [] });
  jest.mocked(restoreBackupSession).mockResolvedValue(overview);
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function(this: HTMLDialogElement) { this.open = false; this.dispatchEvent(new Event('close')); } });
});
afterEach(cleanup);
test('cloud options keep connection, manual backup and management actions above the automatic settings', async () => {
  render(<CloudOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Cloud backup' }));
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.queryByText(/Microsoft|OneDrive/)).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: /every 100 solves/ }));
  expect(configureCloud).toHaveBeenLastCalledWith('google', true, false);
  fireEvent.click(screen.getByRole('checkbox', { name: /Back up after a PB/ }));
  expect(configureCloud).toHaveBeenLastCalledWith('google', false, true);
  expect(screen.queryByText('Restore and connection settings')).toBeNull();
  const cloud = screen.getByRole('region', { name: /^Cloud backup/ });
  expect(within(cloud).getByRole('button', { name: 'Manage Google Drive shared solves' })).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Shared solves' })).toBeNull();
  const connection = screen.getByRole('region', { name: 'Backup and connection' });
  expect(within(connection).getAllByRole('button').filter(button => !button.classList.contains('info-tip')).map(button => button.textContent))
    .toEqual(['Reconnect Google Drive', 'Back up now', 'Manage backups']);
  expect(connection.querySelector('.cloud-connection-actions')).not.toBeNull();
  expect(screen.getByText('Last backup: Never')).toBeDefined();
  await act(async () => { fireEvent.click(within(connection).getByRole('button', { name: 'Reconnect Google Drive' })); });
  fireEvent.click(screen.getByRole('button', { name: 'Manage backups' }));
  const manager = await screen.findByRole('dialog', { name: 'Manage backups' });
  await within(manager).findByRole('heading', { name: 'Practice' });
  expect(within(manager).getByText(/Cloud backup:.*1\.25 MB$/)).toBeDefined();
  expect(within(manager).queryByText(/\bKB\b/)).toBeNull();
  for (const name of ['Back up now', 'Restore backup']) {
    expect(within(manager).getByRole('button', { name }).querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  }
  expect(within(manager).queryByRole('button', { name: 'Reconnect Google Drive' })).toBeNull();
  expect(within(manager).queryByRole('button', { name: 'Disconnect' })).toBeNull();
  await act(async () => { fireEvent.click(within(manager).getByRole('button', { name: 'Back up now' })); });
  fireEvent.click(within(manager).getByRole('button', { name: 'Restore backup' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Restore' })); });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  fireEvent.click(within(manager).getByRole('button', { name: 'Close manage backups' }));
  expect(connectCloud).toHaveBeenCalledTimes(1);
  expect(backupNow).toHaveBeenCalledTimes(1);
  expect(restoreNow).toHaveBeenCalledTimes(1);
  expect(disconnectCloud).not.toHaveBeenCalled();
});
test('missing deployment IDs disable cloud sign-in instead of presenting a broken OAuth flow', async () => {
  jest.mocked(cloudState).mockReturnValue({ ...initial, configured: false, connected: false });
  render(<CloudOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Cloud backup' }));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Connect Google Drive' }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Back up now' }).disabled).toBe(true);
  const status = within(screen.getByRole('region', { name: 'Backup and connection' })).getByRole('status');
  expect(status.textContent).toContain('Provider unavailable');
  await act(async () => { fireEvent.focus(status.querySelector('button')!); });
  expect((await screen.findByRole('tooltip')).textContent).toContain('not configured');
});
test('in-flight operations disable controls and pending counts are visible', () => {
  jest.mocked(cloudState).mockReturnValue({ ...initial, every100: true, busy: true, pending: 87 });
  render(<CloudOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Cloud backup' }));
  for (const control of screen.getAllByRole<HTMLButtonElement>('button').filter(button => !button.classList.contains('btn-link'))) expect(control.disabled).toBe(true);
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.getByText('87/100 solves since last backup')).toBeDefined();
});
test('automatic backup failures offer a dismiss button and a gear link to backup options', () => {
  jest.mocked(cloudState).mockReturnValue({ ...initial, error: true, message: 'Reconnect to send pending backups.' });
  render(<CloudNotice />);
  expect(screen.getByRole('alert').textContent).toContain('Reconnect');
  const options = screen.getByRole('link', { name: 'Options' });
  expect(options.getAttribute('href')).toBe('/options/?section=cloud');
  expect(options.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss cloud backup notification' }));
  expect(dismissCloudMessage).toHaveBeenCalledTimes(1);
});
test('a cloud options deep link opens the section and repeated requests reopen it', () => {
  const view = render(<PageLocation.Provider value="/options/"><CloudOptions /></PageLocation.Provider>);
  const toggle = screen.getByRole('button', { name: 'Cloud backup' });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  view.rerender(<PageLocation.Provider value="/options/?section=cloud"><CloudOptions /></PageLocation.Provider>);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  act(() => window.dispatchEvent(new Event('cuberplus-open-cloud-options')));
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
});
test('a hidden options page does not open or focus until it becomes visible', () => {
  const renderPage = (visible: boolean) => <PageVisible.Provider value={visible}>
    <PageLocation.Provider value="/options/?section=cloud"><CloudOptions /></PageLocation.Provider>
  </PageVisible.Provider>;
  const view = render(renderPage(false));
  const toggle = screen.getByRole('button', { name: 'Cloud backup' });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  view.rerender(renderPage(true));
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
});
test('signed-out errors offer sign-in and a persistent 100-solve ignore shortcut in the shared stack', () => {
  jest.mocked(cloudState).mockReturnValue({ ...initial, connected: false, error: true, message: 'Sign in to back up.' });
  render(<NotificationsProvider><CloudNotice /><Notifications>
    <Notification label="Personal best" dismissLabel="Dismiss PB" dismiss={() => {}}>New PB</Notification>
  </Notifications></NotificationsProvider>);
  const region = screen.getByRole('region', { name: 'Notifications' });
  expect(region.children).toHaveLength(2);
  expect(region.getAttribute('popover')).toBe('manual');
  expect(within(region).getByRole('alert').classList.contains('notification-card')).toBe(true);
  expect(within(region).getByRole('status').classList.contains('notification-card')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Sign in to Google' }));
  expect(connectCloud).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Ignore' }));
  expect(ignoreCloudMessage).toHaveBeenCalledTimes(1);
});
test('notification advances by elapsed time, never moves backwards on re-estimation, and only completes after success', () => {
  jest.useFakeTimers();
  try {
    const progress = { startedAt: performance.now(), estimatedMs: 10000, solveCount: 12345, complete: false };
    jest.mocked(cloudState).mockReturnValue({
      ...initial, busy: true, message: 'Checking existing cloud backup...', backupProgress: progress,
    });
    render(<CloudNotice />);
    expect(document.querySelector('.backup-indicator--working')).not.toBeNull();
    const bar = screen.getByRole('progressbar', { name: 'Cloud backup progress' });
    expect(bar.tagName).toBe('PROGRESS');
    expect(bar.getAttribute('max')).toBe('100');
    act(() => jest.advanceTimersByTime(2000));
    expect(Number(bar.getAttribute('value'))).toBe(20);
    expect(screen.getByText('Estimated 20% - 12,345 solves')).toBeDefined();
    expect(bar.parentElement?.getAttribute('aria-live')).toBe('off');
    jest.mocked(cloudState).mockReturnValue({
      ...initial, busy: true, message: 'Uploading 12,345 solves to Google Drive...', backupProgress: { ...progress, estimatedMs: 20000 },
    });
    act(() => mockCloudChanged());
    expect(Number(bar.getAttribute('value'))).toBe(20);
    act(() => jest.advanceTimersByTime(60000));
    expect(Number(bar.getAttribute('value'))).toBe(99);
    jest.mocked(cloudState).mockReturnValue({
      ...initial, message: 'Backed up 12,345 solves to Google Drive.', backupProgress: { ...progress, complete: true },
    });
    act(() => mockCloudChanged());
    expect(bar.getAttribute('value')).toBe('100');
    expect(screen.getByText('100% complete - 12,345 solves')).toBeDefined();
    expect(screen.getByText('Backup complete')).toBeDefined();
    expect(document.querySelector('.backup-indicator--working')).toBeNull();
    expect(document.querySelector('.backup-indicator--done')).not.toBeNull();
    expect(jest.getTimerCount()).toBe(0);
  } finally { jest.useRealTimers(); }
});
test('dismissing an active notification stops its progress clock', () => {
  jest.useFakeTimers();
  try {
    jest.mocked(cloudState).mockReturnValue({
      ...initial, busy: true, message: 'Checking existing cloud backup...',
      backupProgress: { startedAt: performance.now(), estimatedMs: 10000, solveCount: 10, complete: false },
    });
    render(<CloudNotice />);
    expect(jest.getTimerCount()).toBe(1);
    jest.mocked(cloudState).mockReturnValue({ ...initial, busy: true });
    act(() => mockCloudChanged());
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(jest.getTimerCount()).toBe(0);
  } finally { jest.useRealTimers(); }
});
test('backup semantics tooltip follows Last backup', async () => {
  render(<CloudOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Cloud backup' }));
  const label = screen.getByText(/Last backup: Never/);
  const tooltip = label.querySelector('button')!;
  expect(tooltip).not.toBeNull();
  await act(async () => { fireEvent.focus(tooltip); });
  expect(screen.getByRole('tooltip').textContent).toContain('Backup keeps local versions of matching solves');
  expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
});
test.each(['cloud', 'local', 'both'] as const)('session deletion confirms the selected %s target inside a modal', async target => {
  render(<CloudOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Cloud backup' }));
  fireEvent.click(screen.getByRole('button', { name: 'Manage backups' }));
  await screen.findByRole('heading', { name: 'Practice' });
  fireEvent.click(screen.getByRole('button', { name: 'Delete Practice' }));
  const confirmation = screen.getByRole('dialog', { name: 'Delete Practice?' });
  expect(deleteBackupSession).not.toHaveBeenCalled();
  fireEvent.click(within(confirmation).getByRole('radio', { name: target === 'cloud' ? 'Cloud only' : target === 'local' ? 'This device only' : 'Both' }));
  await act(async () => { fireEvent.click(within(confirmation).getByRole('button', { name: 'Delete' })); });
  expect(deleteBackupSession).toHaveBeenCalledWith('Practice', target);
  expect(screen.queryByRole('dialog', { name: 'Delete Practice?' })).toBeNull();
  expect(screen.getByRole('dialog', { name: 'Manage backups' })).toBeDefined();
});
test('a session named all restores just that session and surfaces errors inside the confirmation', async () => {
  jest.mocked(loadBackupOverview).mockResolvedValue({ ...overview, sessions: [{ ...overview.sessions[0], name: 'all' }] });
  jest.mocked(restoreBackupSession).mockRejectedValueOnce(new Error('Reconnect and try again.'));
  render(<CloudOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Cloud backup' }));
  fireEvent.click(screen.getByRole('button', { name: 'Manage backups' }));
  await screen.findByRole('heading', { name: 'all' });
  fireEvent.click(screen.getByRole('button', { name: 'Restore all' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Restore' })); });
  expect(restoreBackupSession).toHaveBeenCalledWith('all');
  expect(restoreNow).not.toHaveBeenCalled();
  expect(within(screen.getByRole('dialog', { name: 'Restore all?' })).getByRole('alert').textContent).toBe('Reconnect and try again.');
});
test('closing a running backup does not refresh an unmounted manager or clear its completion notification', async () => {
  let finish!: (success: boolean) => void;
  jest.mocked(backupNow).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<CloudOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Cloud backup' }));
  fireEvent.click(screen.getByRole('button', { name: 'Manage backups' }));
  const manager = await screen.findByRole('dialog', { name: 'Manage backups' });
  await within(manager).findByRole('heading', { name: 'Practice' });
  fireEvent.click(within(manager).getByRole('button', { name: 'Back up now' }));
  fireEvent.click(within(manager).getByRole('button', { name: 'Close manage backups' }));
  await act(async () => { finish(true); });
  expect(loadBackupOverview).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog')).toBeNull();
});
test('the delete-session X closes only the nested confirmation without deleting or dismissing the manager', async () => {
  render(<CloudOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Cloud backup' }));
  fireEvent.click(screen.getByRole('button', { name: 'Manage backups' }));
  const manager = await screen.findByRole('dialog', { name: 'Manage backups' });
  await within(manager).findByRole('heading', { name: 'Practice' });
  fireEvent.click(within(manager).getByRole('button', { name: 'Delete Practice' }));
  const confirmation = screen.getByRole('dialog', { name: 'Delete Practice?' });
  fireEvent.click(within(confirmation).getByRole('button', { name: 'Close delete practice?' }));
  expect(screen.queryByRole('dialog', { name: 'Delete Practice?' })).toBeNull();
  expect(screen.getByRole('dialog', { name: 'Manage backups' })).toBe(manager);
  expect(deleteBackupSession).not.toHaveBeenCalled();
});
test('the restore-session X leaves the manager open without restoring anything', async () => {
  render(<CloudOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Cloud backup' }));
  fireEvent.click(screen.getByRole('button', { name: 'Manage backups' }));
  const manager = await screen.findByRole('dialog', { name: 'Manage backups' });
  await within(manager).findByRole('heading', { name: 'Practice' });
  fireEvent.click(within(manager).getByRole('button', { name: 'Restore Practice' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Restore Practice?' })).getByRole('button', { name: 'Close restore practice?' }));
  expect(screen.queryByRole('dialog', { name: 'Restore Practice?' })).toBeNull();
  expect(screen.getByRole('dialog', { name: 'Manage backups' })).toBe(manager);
  expect(restoreBackupSession).not.toHaveBeenCalled();
  expect(restoreNow).not.toHaveBeenCalled();
});
