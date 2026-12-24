import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ShareResult } from '../../src/trainer/ShareResult';
import type { BlitzRun } from '../../src/trainer/blitz';
import { useContext, type ReactNode } from 'react';
import { SettingsContext } from '@cuberplus/navigation';

function TextSettings({ children }: { children: ReactNode }) {
  const settings = useContext(SettingsContext);
  return <SettingsContext.Provider value={{ ...settings, sharingMode: 'text' }}>{children}</SettingsContext.Provider>;
}
const renderText = (children: ReactNode) => render(<TextSettings>{children}</TextSettings>);

const run: BlitzRun = { id: 'one', kind: 'PLL', date: '2026-11-28T12:00:00Z', milliseconds: 9000, dnf: true,
  splits: [
    { caseId: 'T', milliseconds: 1000, recognitionMilliseconds: 600, executionMilliseconds: 400, dnf: true, retry: true },
    { caseId: 'T', milliseconds: 3000, recognitionMilliseconds: 500, executionMilliseconds: 2500 },
    { caseId: 'Ja', milliseconds: 5000, dnf: true },
  ],
  settings: { upcomingCases: true, caseNames: true, hidePLL: false, crossColor: 'Red', frontColor: 'Blue' },
};
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, 'share');
  Reflect.deleteProperty(navigator, 'clipboard');
});
test('native sharing preserves Blitz totals, attempt order, DNFs and recognition/execution', async () => {
  const share = jest.fn(async () => {});
  Object.defineProperty(navigator, 'share', { configurable: true, value: share });
  renderText(<ShareResult run={run} />);
  fireEvent.click(screen.getByRole('button', { name: 'Share result' }));
  await screen.findByText('Result shared.');
  expect(share).toHaveBeenCalledWith({ title: 'CuberPlus PLL Blitz', text:
    'CuberPlus PLL Blitz: DNF (9.00s)\nCross: Red; front: Blue\n1. PLL T: Retry - DNF 1.00s (recognition 0.60s, execution 0.40s)\n2. PLL T: 3.00s (recognition 0.50s, execution 2.50s)\n3. PLL Ja: Skipped - DNF 5.00s\nhttps://cuberplus.com' });
});
test('without native sharing, drill attempts can be copied chronologically without private identifiers', async () => {
  const writeText = jest.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  renderText(<ShareResult title="Custom drill" attempts={[
    { id: 'new', date: run.date, trainingId: 'private-name', caseKey: 'PLL-T', algorithm: null, recognitionMilliseconds: 1000, executionMilliseconds: 2000 },
    { id: 'old', date: run.date, trainingId: 'private-name', caseKey: 'OLL-27', algorithm: null, recognitionMilliseconds: 500, executionMilliseconds: 500, dnf: true },
  ]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Share result' }));
  expect(screen.getByLabelText('Result to share')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Copy result' }));
  await screen.findByText('Result copied.');
  expect(writeText).toHaveBeenCalledWith('CuberPlus Custom drill: 2 attempts\n1. OLL 27: DNF 1.00s (recognition 0.50s, execution 0.50s)\n2. PLL T: 3.00s (recognition 1.00s, execution 2.00s)\nhttps://cuberplus.com');
});
test('share failures and clipboard denial leave selectable text and announce the failure', async () => {
  Object.defineProperty(navigator, 'share', { configurable: true, value: jest.fn(async () => { throw new Error('Denied'); }) });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: jest.fn(async () => { throw new Error('Denied'); }) } });
  renderText(<ShareResult run={run} />);
  fireEvent.click(screen.getByRole('button', { name: 'Share result' }));
  await screen.findByText('Sharing failed. Copy the result below instead.');
  fireEvent.click(screen.getByRole('button', { name: 'Copy result' }));
  await screen.findByText('Copy failed. Select and copy the result below.');
  expect(screen.getByLabelText('Result to share')).toBeDefined();
});
test('cancelling the native share sheet is not reported as a failure', async () => {
  Object.defineProperty(navigator, 'share', { configurable: true, value: jest.fn(async () => { throw new DOMException('Cancelled', 'AbortError'); }) });
  renderText(<ShareResult run={run} />);
  fireEvent.click(screen.getByRole('button', { name: 'Share result' }));
  await screen.findByLabelText('Result to share');
  expect(screen.getByRole('status').textContent).toBe('');
});
test('a failed delete keeps the result visible and explains that it has not changed', () => {
  renderText(<ShareResult run={run} onDelete={() => { throw new Error('Storage blocked'); }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Share result' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete blitz' }));
  expect(screen.getByRole('status').textContent).toBe('Could not delete this Blitz. Your saved results have not changed.');
  expect((screen.getByLabelText('Result to share') as HTMLTextAreaElement).value).toContain('CuberPlus PLL Blitz');
});
