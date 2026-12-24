import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useContext, type ReactNode } from 'react';
import ShareDialog from '../../src/sharing/ShareDialog';
import { ShareButton } from '../../src/sharing/ShareButton';
import { Notification, Notifications, NotificationsProvider } from '../../shared/Components/Notifications';
import SharedPage from '../../src/sharing/SharedPage';
import { PageLocation, SettingsContext } from '@cuberplus/navigation';
import { connectSharing, publishShare, publishText, readShare, deleteShare, deleteShareAndSolves, listShares, deleteSharedData } from '../../src/sharing/drive';
import { SharedOptions } from '../../src/sharing/SharedOptions';
import { ShareResult } from '../../src/trainer/ShareResult';
import type { Snapshot } from '../../src/sharing/snapshot';

jest.mock('../../src/cloud/providers', () => ({ prepareProvider: async () => {} }));
jest.mock('../../src/sharing/drive', () => ({
  sharingConfigured: () => true, connectSharing: jest.fn(), publishShare: jest.fn(), publishText: jest.fn(), deleteShare: jest.fn(), readShare: jest.fn(),
  listShares: jest.fn(), deleteShareAndSolves: jest.fn(), deleteSharedData: jest.fn(), disconnectSharing: jest.fn(),
  shareUrl: () => 'https://cuberplus.com/share/?id=public-file',
}));
jest.mock('../../timer/src/Core/puzzle', () => ({ loadCube: async () => ({}) }));
jest.mock('../../timer/src/Components/Replay', () => ({
  Replay: ({ readOnly, canShare = true, close }: { readOnly: boolean; canShare?: boolean; close: () => void }) =>
    <div role="dialog" aria-label="Mock replay"><span>{readOnly ? 'Read only' : 'Editable'}</span>{canShare && <button>Share</button>}<button onClick={close}>Close replay</button></div>,
}));
const snapshot: Snapshot = {
  format: 'cuberplus-share-v1', kind: 'average', time: 12,
  rows: [{ number: 1, time: 12, turns: 40, tps: 3, trimmed: null, solve: {
    version: 1, session: 'Default', device: 'Test cube', reason: '', status: 'complete', timingBasis: 'host',
    startFacelets: 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB',
    id: 'shared-1', scramble: 'R', createdAt: '2026-01-01T00:00:00.000Z', duration: 12000, moves: [],
  } }],
};
function UploadSettings({ children }: { children: ReactNode }) {
  const settings = useContext(SettingsContext);
  return <SettingsContext.Provider value={{ ...settings, sharingMode: 'upload' }}>{children}</SettingsContext.Provider>;
}
function TextSettings({ children }: { children: ReactNode }) {
  const settings = useContext(SettingsContext);
  return <SettingsContext.Provider value={{ ...settings, sharingMode: 'text' }}>{children}</SettingsContext.Provider>;
}
const renderUpload = (children: ReactNode) => render(<UploadSettings>{children}</UploadSettings>);
beforeEach(() => {
  jest.clearAllMocks(); localStorage.clear();
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function(this: HTMLDialogElement) { this.open = false; this.dispatchEvent(new Event('close')); } });
  jest.mocked(connectSharing).mockResolvedValue(undefined);
  jest.mocked(publishShare).mockResolvedValue({ id: 'public-file', name: 'Snapshot' });
  jest.mocked(publishText).mockResolvedValue({ id: 'text-file', name: 'Result' });
  jest.mocked(deleteShare).mockResolvedValue(undefined);
  jest.mocked(readShare).mockResolvedValue(snapshot);
  jest.mocked(listShares).mockResolvedValue([{ id: 'public-file', name: 'CuberPlus average 2026-12-24T12:00:00.000Z.json', title: 'Ao1000 - 12.234', solveCount: 1000 }]);
  jest.mocked(deleteShareAndSolves).mockResolvedValue(undefined);
  jest.mocked(deleteSharedData).mockResolvedValue();
});
afterEach(cleanup);
test('shared solves are managed as modal cards with button-styled navigation and confirmed revocation', async () => {
  render(<SharedOptions />);
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Manage Google Drive shared solves' }));
  const manager = await screen.findByRole('dialog', { name: 'Shared solves and averages' });
  await within(manager).findByRole('heading', { name: 'Ao1000 - 12.234' });
  expect(within(manager).getByText(/^1000 solves/)).toBeDefined();
  expect(within(manager).getByText('public-file')).toBeDefined();
  expect(within(manager).queryByText(/CuberPlus average/)).toBeNull();
  const link = within(manager).getByRole('link', { name: /^Open Ao1000/ });
  expect(link.classList.contains('btn')).toBe(true);
  expect(link.getAttribute('href')).toBe('https://cuberplus.com/share/?id=public-file');
  fireEvent.click(within(manager).getByRole('button', { name: /^Copy link for/ }));
  expect((within(manager).getByLabelText('Share link') as HTMLInputElement).value).toContain('/share/?id=public-file');
  fireEvent.click(within(manager).getByRole('button', { name: /^Revoke link for/ }));
  expect(deleteShare).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(deleteShare).not.toHaveBeenCalled();
  fireEvent.click(within(manager).getByRole('button', { name: /^Revoke link for/ }));
  const confirmation = screen.getByRole('dialog', { name: 'Revoke shared link?' });
  await act(async () => { fireEvent.click(within(confirmation).getByRole('button', { name: 'Revoke link' })); });
  expect(deleteShare).toHaveBeenCalledWith('public-file');
  expect(within(manager).queryByRole('link')).toBeNull();
  expect((within(manager).getByRole('button', { name: 'Delete all shared data' }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(within(manager).getByRole('button', { name: 'Delete all shared data' }));
  await act(async () => { fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete all shared data?' })).getByRole('button', { name: 'Delete all shared data' })); });
  expect(deleteSharedData).toHaveBeenCalledTimes(1);
});
test('remove link and solve is confirmed, retryable, and leaves local solves and private backups alone', async () => {
  localStorage.setItem('selected-session', 'Keep my local session');
  jest.mocked(deleteShareAndSolves).mockRejectedValueOnce(new Error('The link was removed, but cleanup must be retried.'));
  render(<SharedOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Manage Google Drive shared solves' }));
  const manager = await screen.findByRole('dialog', { name: 'Shared solves and averages' });
  await within(manager).findByRole('heading', { name: 'Ao1000 - 12.234' });
  fireEvent.change(within(manager).getByRole('searchbox'), { target: { value: 'Ao1000' } });
  const remove = within(manager).getByRole('button', { name: /^Remove link and solve for/ });
  fireEvent.click(remove);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(deleteShareAndSolves).not.toHaveBeenCalled();
  fireEvent.click(remove);
  const confirmation = screen.getByRole('dialog', { name: 'Remove link and solve?' });
  await act(async () => { fireEvent.click(within(confirmation).getByRole('button', { name: 'Remove link and solve' })); });
  expect(within(confirmation).getByRole('alert').textContent).toContain('cleanup must be retried');
  expect(within(manager).getByRole('heading', { name: 'Ao1000 - 12.234' })).toBeDefined();
  await act(async () => { fireEvent.click(within(confirmation).getByRole('button', { name: 'Remove link and solve' })); });
  expect(deleteShareAndSolves).toHaveBeenNthCalledWith(2, 'public-file');
  expect(within(manager).queryByRole('link')).toBeNull();
  expect(within(manager).getByText(/Link and unused shared solves removed/)).toBeDefined();
  expect(deleteShare).not.toHaveBeenCalled();
  expect(deleteSharedData).not.toHaveBeenCalled();
  expect(localStorage.getItem('selected-session')).toBe('Keep my local session');
});
test('shared manager retries failed authentication and opens legacy text results as Drive files', async () => {
  jest.mocked(connectSharing).mockRejectedValueOnce(new Error('Sign-in cancelled.'));
  jest.mocked(listShares).mockResolvedValueOnce([{ id: 'text-file', name: 'CuberPlus result 2026-12-24T12:00:00.000Z.txt', resourceKey: 'key' }]);
  render(<SharedOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Manage Google Drive shared solves' }));
  const manager = await screen.findByRole('dialog', { name: 'Shared solves and averages' });
  expect((await within(manager).findByRole('alert')).textContent).toBe('Sign-in cancelled.');
  fireEvent.click(within(manager).getByRole('button', { name: 'Refresh' }));
  expect((await within(manager).findByRole('link', { name: /^Open Published result/ })).getAttribute('href'))
    .toBe('https://drive.google.com/file/d/text-file/view?resourcekey=key');
  fireEvent.change(within(manager).getByRole('searchbox', { name: 'Search shared solves' }), { target: { value: 'absent' } });
  expect(within(manager).queryByRole('link')).toBeNull();
  expect(within(manager).getByText('No matching shares.')).toBeDefined();
});
test('Share PB opens sharing outside the notification stack and closing restores the notification', async () => {
  const load = jest.fn(async () => snapshot);
  renderUpload(<NotificationsProvider><Notifications><Notification label="Personal best" dismissLabel="Dismiss personal best" dismiss={() => {}}>
    <ShareButton label="Share PB" load={load} />
  </Notification></Notifications></NotificationsProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Share PB' }));
  const dialog = await screen.findByRole('dialog', { name: /^Share solves/ });
  await screen.findByText('1 solve selected');
  expect(dialog.closest('.notification-stack')).toBeNull();
  expect(screen.getByRole('button', { name: 'Close sharing' }).hasAttribute('autofocus')).toBe(true);
  await waitFor(() => expect(document.querySelector<HTMLElement>('.notification-stack')!.hidden).toBe(true));
  expect(load).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Publish to my Google Drive' }).hasAttribute('disabled')).toBe(false);
  expect(connectSharing).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Close sharing' }));
  await screen.findByRole('button', { name: 'Share PB' });
  expect(screen.queryByRole('dialog')).toBeNull();
});
test('opening sharing prepares a snapshot but requires explicit publishing, exposes copy fallback and revocation', async () => {
  const close = jest.fn();
  renderUpload(<ShareDialog load={async () => snapshot} close={close} />);
  await screen.findByText('1 solve selected');
  expect(connectSharing).not.toHaveBeenCalled(); expect(publishShare).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Publish to my Google Drive' }));
  const link = await screen.findByLabelText('Public snapshot link') as HTMLInputElement;
  expect(link.value).toBe('https://cuberplus.com/share/?id=public-file');
  expect(publishShare).toHaveBeenCalledWith(snapshot);
  fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
  expect(screen.getByRole('status').textContent).toBe('Select and copy the link above.');
  fireEvent.click(screen.getByRole('button', { name: 'Revoke link' }));
  await screen.findByText('Link revoked. Catalog solves remain public for reuse. Downloaded copies cannot be recalled.');
  expect(deleteShare).toHaveBeenCalledWith('public-file');
  fireEvent.click(screen.getByRole('button', { name: 'Close sharing' }));
  expect(close).toHaveBeenCalledTimes(1);
});
test('publishing failures show an actionable error and permit retry without returning a link', async () => {
  jest.mocked(publishShare).mockRejectedValueOnce(new Error('Drive sharing denied.'));
  renderUpload(<ShareDialog load={async () => snapshot} close={() => {}} />);
  await screen.findByText('1 solve selected');
  fireEvent.click(screen.getByRole('button', { name: 'Publish to my Google Drive' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Drive sharing denied.');
  expect(screen.queryByLabelText('Public snapshot link')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Publish to my Google Drive' }));
  await screen.findByLabelText('Public snapshot link');
});
test('text sharing keeps Ao1000 concise, preserves the result, and never starts Google authentication', async () => {
  render(<TextSettings><ShareDialog load={async () => ({ ...snapshot, rows: Array.from({ length: 1000 }, (_, index) => ({ ...snapshot.rows[0], number: index + 1 })) })} close={() => {}} /></TextSettings>);
  await screen.findByText('1000 solves selected');
  const text = (screen.getByLabelText('Result to share') as HTMLTextAreaElement).value;
  expect(text).toContain('Ao1000: 12.00');
  expect(text).toContain('https://cuberplus.com');
  expect(text).toContain('more solves');
  expect(text.length).toBeLessThanOrEqual(1800);
  expect(text.split('\n').at(-1)).toBe('https://cuberplus.com');
  expect(text.split('\n').slice(1, -2).every(line => line === '12.00')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Copy result' }));
  expect(screen.getByRole('status').textContent).toBe('Select and copy the result above.');
  expect(connectSharing).not.toHaveBeenCalled();
  expect(publishShare).not.toHaveBeenCalled();
});
test('Blitz obeys Upload mode and publishes its text result to Google Drive', async () => {
  renderUpload(<ShareResult run={{ id: 'blitz', date: '2026-12-01', kind: 'PLL', milliseconds: 1000, splits: [{ caseId: 'T', milliseconds: 1000 }] }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Share result' }));
  const publish = await screen.findByRole('button', { name: 'Publish to my Google Drive' });
  await waitFor(() => expect(publish.hasAttribute('disabled')).toBe(false));
  fireEvent.click(publish);
  const input = await screen.findByLabelText('Public snapshot link') as HTMLInputElement;
  expect(input.value).toBe('https://drive.google.com/file/d/text-file/view');
  expect(publishText).toHaveBeenCalledWith(expect.stringContaining('https://cuberplus.com'));
  expect(publishShare).not.toHaveBeenCalled();
});
test('text sharing bypasses recording retrieval and validation', async () => {
  const load = jest.fn(async () => { throw new Error('Recording is no longer saved locally.'); });
  render(<TextSettings><ShareButton load={load} text={() => 'CuberPlus Ao1000: 12.00\nhttps://cuberplus.com'} /></TextSettings>);
  fireEvent.click(screen.getByRole('button', { name: 'Share solve' }));
  await waitFor(() => expect((screen.getByLabelText('Result to share') as HTMLTextAreaElement).value).toContain('Ao1000: 12.00'));
  expect(load).not.toHaveBeenCalled();
  expect(connectSharing).not.toHaveBeenCalled();
});
test('recipients view averages and read-only replays without connecting, publishing or changing local preferences', async () => {
  localStorage.setItem('selected-session', 'Private session');
  const view = render(<PageLocation.Provider value="/share/?id=public-file"><SharedPage /></PageLocation.Provider>);
  await screen.findByRole('heading', { name: 'Ao1 - 12.000' });
  expect(readShare).toHaveBeenCalledWith({ id: 'public-file', resourceKey: undefined }, expect.any(AbortSignal));
  expect(await screen.findByRole('heading', { name: /^Ao1:/ })).toBeDefined();
  expect(screen.getByLabelText('Average date').getAttribute('datetime')).toBe('2026-01-01T00:00:12.000Z');
  expect(screen.queryByRole('button', { name: /^Ao1:/ })).toBeNull();
  expect(screen.getByRole('dialog', { name: /^Ao1:/ })).toBeDefined();
  expect(screen.getByRole('table', { name: 'Average solves' })).toBeDefined();
  expect(screen.queryByRole('button', { name: /share average/i })).toBeNull();
  fireEvent.click(within(screen.getByRole('table', { name: 'Average solves' })).getAllByRole('button')[4]);
  expect(screen.getByText('Read only')).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
  expect(localStorage.getItem('selected-session')).toBe('Private session');
  expect(connectSharing).not.toHaveBeenCalled(); expect(publishShare).not.toHaveBeenCalled();
  view.rerender(<PageLocation.Provider value="/share/?id=gone"><SharedPage /></PageLocation.Provider>);
  await act(async () => {});
  expect(screen.queryByText('Read only')).toBeNull();
});
test('shared averages reuse sortable modal columns, trimming and penalties inline', async () => {
  jest.mocked(readShare).mockResolvedValueOnce({ ...snapshot, time: 'DNF', rows: [
    { ...snapshot.rows[0], number: 1, time: 12, trimmed: 'best', penalty: 2 },
    { ...snapshot.rows[0], number: 2, time: 'DNF', turns: 0, tps: null, trimmed: 'worst' },
  ] });
  render(<PageLocation.Provider value="/share/?id=public-file"><SharedPage /></PageLocation.Provider>);
  const table = await screen.findByRole('table', { name: 'Average solves' });
  const panel = table.closest('dialog')!;
  expect(within(panel).getByRole('heading', { name: 'Ao2: DNF' })).toBeDefined();
  expect(within(table).getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Solve', 'Time', 'Turns', 'TPS']);
  expect(table.querySelector('.average-trimmed-best')?.textContent).toBe('(12.00s)');
  expect(table.querySelector('.average-trimmed-worst')?.textContent).toBe('(DNF)');
  expect(within(table).getByText('+2')).toBeDefined();
  expect(within(table).getByText('--')).toBeDefined();
  const rows = table.querySelectorAll('tbody tr');
  fireEvent.click(within(table).getByRole('button', { name: 'Time' }));
  fireEvent.click(within(table).getByRole('button', { name: 'Time' }));
  expect(table.querySelector('tbody tr')).toBe(rows[1]);
  expect(table.querySelector('th[aria-sort="descending"]')?.textContent).toBe('Time');
  expect(panel.querySelectorAll('th[aria-sort]')).toHaveLength(1);
  fireEvent.click(within(table).getByRole('button', { name: 'Solve 2: 0 turns, open replay' }));
  expect(screen.getByText('Read only')).toBeDefined();
  expect(connectSharing).not.toHaveBeenCalled();
});
test('shared singles open directly in the normal read-only replay; closing returns to the timer', async () => {
  jest.mocked(readShare).mockResolvedValueOnce({ ...snapshot, kind: 'solve' });
  const push = jest.spyOn(history, 'pushState'), navigation = jest.fn();
  window.addEventListener('popstate', navigation);
  render(<PageLocation.Provider value="/share/?id=public-file"><SharedPage /></PageLocation.Provider>);
  expect(await screen.findByText('Read only')).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
  expect(screen.queryByRole('table')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Close replay' }));
  expect(push).toHaveBeenLastCalledWith(null, '', '/timer/');
  expect(navigation).toHaveBeenCalledTimes(1);
  window.removeEventListener('popstate', navigation); push.mockRestore();
});
test('closing a shared average, including native dismissal, returns to the timer', async () => {
  const push = jest.spyOn(history, 'pushState');
  render(<PageLocation.Provider value="/share/?id=public-file"><SharedPage /></PageLocation.Provider>);
  const table = await screen.findByRole('table', { name: 'Average solves' });
  fireEvent(table.closest('dialog')!, new Event('close'));
  expect(push).toHaveBeenLastCalledWith(null, '', '/timer/');
  push.mockRestore();
});
test('revoked or malformed links show an error instead of prompting sign-in', async () => {
  jest.mocked(readShare).mockRejectedValueOnce(new Error('Snapshot revoked.'));
  render(<PageLocation.Provider value="/share/?id=gone"><SharedPage /></PageLocation.Provider>);
  expect((await screen.findByRole('alert')).textContent).toBe('Snapshot revoked.');
  expect(connectSharing).not.toHaveBeenCalled();
});
