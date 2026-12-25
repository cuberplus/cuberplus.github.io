import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import Trainer from '../../src/trainer/Trainer';
import { Blitz, deleteBlitzRun, readBlitzRuns, saveBlitzRun } from '../../src/trainer/blitz';
import { loadCube, type Cube } from '../../timer/src/Core/puzzle';
import type { BlitzRun } from '../../src/trainer/blitz';
import { PageLocation, SettingsProvider } from '@cuberplus/navigation';
import { cubeConnection, useCubeConnection, type CubeEvent } from '../../shared/cube/connection';
import { findTrainingCase, trainingLink } from '../../src/trainer/cases';

jest.mock('../../src/trainer/blitz', () => ({
  readBlitzRuns: jest.fn(),
  Blitz: jest.fn(), saveBlitzRun: jest.fn(), deleteBlitzRun: jest.fn(),
  readBlitzSettings: () => ({ upcomingCases: true, caseNames: true, hidePLL: false, crossColor: 'Yellow', frontColor: 'Green' }),
  cubeColors: ['Yellow', 'Green'], adjacentColors: () => true,
}));
jest.mock('../../timer/src/Core/puzzle', () => ({ loadCube: jest.fn(async () => null) }));
jest.mock('../../timer/src/Analysis/cfop', () => ({}));
jest.mock('../../timer/src/Components/CubeView', () => ({ CubeView: () => null }));
jest.mock('../../src/database/CaseImage', () => ({ __esModule: true, default: () => null }));
jest.mock('../../src/database/customAlgorithms', () => {
  const actual = jest.requireActual<typeof import('../../src/database/customAlgorithms')>('../../src/database/customAlgorithms');
  return { ...actual, getAlgorithms: () => actual.getAlgorithms().filter(entry =>
    ['F2L-1', 'OLL-1', 'OLL-27', 'PLL-T', 'PLL-Ja'].includes(`${entry.category}-${entry.id}`)) };
});
jest.mock('../../src/trainer/BlitzCaseImage', () => ({ BlitzCaseImage: () => null }));
jest.mock('../../src/trainer/OrientationDrillImage', () => ({ OrientationDrillImage: () => null }));
jest.mock('../../src/trainer/SolutionProgress', () => ({ SolutionProgress: () => null }));
jest.mock('../../shared/cube/connection', () => ({
  useCubeConnection: jest.fn(() => ({ connection: null, cubes: [], selected: '', battery: null, connecting: false, error: '' })), cubeConnection: { onEvent: jest.fn(() => () => {}) },
}));
const runs: BlitzRun[] = [
  { id: 'pll-best', kind: 'PLL', date: '2026-01-03T12:00:00Z', milliseconds: 8000, splits: [
    { caseId: 'T', milliseconds: 5000, recognitionMilliseconds: 1000, executionMilliseconds: 4000, preAuf: 'U', postAuf: '' },
    { caseId: 'Ja', milliseconds: 3000, recognitionMilliseconds: 500, executionMilliseconds: 2500 },
  ], settings: { upcomingCases: true, caseNames: false, hidePLL: false, crossColor: 'Yellow', frontColor: 'Green' } },
  { id: 'pll-other', kind: 'PLL', date: '2026-01-02T12:00:00Z', milliseconds: 10000, splits: [] },
  { id: 'oll-old', kind: 'OLL', date: '2026-01-01T12:00:00Z', milliseconds: 12000, splits: [{ caseId: '1', milliseconds: 12000 }] },
];
beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => `training-${Math.random()}` });
  jest.mocked(readBlitzRuns).mockReturnValue(runs);
  jest.mocked(loadCube).mockResolvedValue(null as unknown as Cube);
  jest.mocked(useCubeConnection).mockReturnValue({ connection: null, cubes: [], selected: '', battery: null, connecting: false, error: '' } as unknown as ReturnType<typeof useCubeConnection>);
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function(this: HTMLDialogElement) { this.open = false; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function(this: HTMLDialogElement) { this.open = true; } });
});
test('custom trainings mix categories, renaming keeps identity, and a new same-name training stays separate', async () => {
  render(<Trainer />);
  fireEvent.click(await screen.findByRole('button', { name: 'Make your own drill' }));
  fireEvent.click(namedButton('Create training'));
  fireEvent.change(screen.getByLabelText('Training name'), { target: { value: 'Mixed practice' } });
  for (const category of ['F2L', 'OLL', 'PLL']) {
    fireEvent.click(screen.getByText(`${category} cases (0 selected)`));
    fireEvent.click(screen.getByLabelText(`${category} ${category === 'PLL' ? 'T' : '1'}`));
  }
  fireEvent.click(namedButton('Save training'));
  const key = 'cuberplus-trainer-custom-v1', [first] = JSON.parse(localStorage.getItem(key)!);
  expect(first.cases).toEqual(['F2L-1', 'OLL-1', 'PLL-T']);
  fireEvent.click(namedButton('Edit training'));
  fireEvent.change(screen.getByLabelText('Training name'), { target: { value: 'Renamed' } });
  fireEvent.click(namedButton('Save training'));
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual([{ ...first, name: 'Renamed' }]);
  fireEvent.click(namedButton('Create training'));
  fireEvent.change(screen.getByLabelText('Training name'), { target: { value: 'Renamed' } });
  fireEvent.click(screen.getByText('PLL cases (0 selected)'));
  fireEvent.click(screen.getByLabelText('PLL T'));
  fireEvent.click(namedButton('Save training'));
  expect(JSON.parse(localStorage.getItem(key)!)).toHaveLength(2);
});
test('mistake deep links open single-case mode and update an already mounted trainer', async () => {
  const view = render(<PageLocation.Provider value="/trainer/?case=OLL-27"><Trainer /></PageLocation.Provider>);
  expect(await screen.findByRole('heading', { name: /OLL 27 drill/ })).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Practice OLL 27' })).toBeNull();
  view.rerender(<PageLocation.Provider value="/trainer/?case=PLL-T"><Trainer /></PageLocation.Provider>);
  expect(await screen.findByRole('heading', { name: /PLL T drill/ })).toBeDefined();
  expect(screen.getByRole('option', { name: 'Use my own solution' })).toBeDefined();
});
test('database links preselect the clicked solution and update a mounted drill', async () => {
  const entry = findTrainingCase('PLL-T')!, alternative = entry.options[1];
  const view = render(<PageLocation.Provider value={trainingLink('PLL-T', alternative)}><Trainer /></PageLocation.Provider>);
  await screen.findByRole('heading', { name: /PLL T drill/ });
  expect(screen.getByLabelText<HTMLSelectElement>('Solution').value).toBe(alternative);
  view.rerender(<PageLocation.Provider value={trainingLink('PLL-T', entry.options[0])}><Trainer /></PageLocation.Provider>);
  expect(screen.getByLabelText<HTMLSelectElement>('Solution').value).toBe(entry.options[0]);
  view.rerender(<PageLocation.Provider value={trainingLink('PLL-T', 'not a saved algorithm')}><Trainer /></PageLocation.Provider>);
  expect(screen.getByLabelText<HTMLSelectElement>('Solution').value).toBe('own');
});

afterEach(() => { cleanup(); jest.restoreAllMocks(); });

test('Blitz history distinguishes totals, dates and bests per drill, and filters to the chosen drill', async () => {
  const view = render(<Trainer />);
  await screen.findByRole('button', { name: 'PLL Blitz' });
  expect(screen.queryByRole('heading', { name: 'Blitz history' })).toBeNull();
  fireEvent.click(namedButton('PLL Blitz'));
  await screen.findByText('2 runs');
  const summaries = Array.from(view.container.querySelectorAll('.trainer-run > summary'));
  expect(summaries.map(summary => summary.querySelector('.trainer-run-time')!.textContent)).toEqual(['8.00sBest', '10.00s']);
  expect(summaries[0].querySelector('time')!.dateTime).toBe(runs[0].date);
  expect(summaries[0].textContent).toContain('2 attempts');
  fireEvent.click(namedButton('Back to drills'));
  expect(screen.queryByRole('heading', { name: 'Blitz history' })).toBeNull();
  fireEvent.click(namedButton('OLL Blitz'));
  expect(await screen.findByText('1 run')).toBeDefined();
  expect(view.container.querySelector('.trainer-run-time')!.textContent).toBe('12.00sBest');
});
test.each([
  ['PLL', 7000, false, true],
  ['PLL', 8000, false, false],
  ['PLL', 1000, true, false],
] as const)('finished %s run (%s ms, DNF %s) announces PB %s and immediately exposes history', async (kind, milliseconds, dnf, pb) => {
  let receive: (event: CubeEvent) => void = () => {};
  let stored = [...runs];
  let completed: BlitzRun = { id: 'new-run', kind, milliseconds, dnf, date: '2026-12-08T12:00:00Z',
    splits: [{ caseId: kind === 'PLL' ? 'T' : '27', milliseconds, recognitionMilliseconds: 1000, executionMilliseconds: milliseconds - 1000 }],
    settings: runs[0].settings };
  jest.mocked(loadCube).mockResolvedValue({} as Cube);
  jest.mocked(useCubeConnection).mockReturnValue({ connection: { deviceName: 'Test cube' }, cubes: [], selected: '' } as unknown as ReturnType<typeof useCubeConnection>);
  jest.mocked(readBlitzRuns).mockImplementation(() => stored);
  jest.mocked(saveBlitzRun).mockImplementation(run => { stored = [run, ...stored]; });
  jest.mocked(deleteBlitzRun).mockImplementation(id => { stored = stored.filter(run => run.id !== id); return stored; });
  jest.mocked(cubeConnection.onEvent).mockImplementationOnce(listener => { receive = listener; return () => {}; });
  const drill = {
    phase: 'ready', queue: [], countdownAt: 0,
    start() { this.phase = 'countdown'; },
    move() { this.phase = 'complete'; },
    tick() {}, elapsed: () => 0, result: () => completed,
  };
  jest.mocked(Blitz).mockImplementation(() => drill as unknown as Blitz);
  localStorage.setItem('sharing-mode', 'text');
  const view = render(<SettingsProvider><Trainer /></SettingsProvider>);
  fireEvent.click(await screen.findByRole('button', { name: `${kind} Blitz` }));
  fireEvent.click(namedButton('Start Blitz'));
  act(() => receive({ type: 'MOVE', timestamp: 1, move: 'R', face: 1, direction: 0, localTimestamp: 1, cubeTimestamp: null }));
  expect(!!screen.queryByRole('article', { name: `${kind} Blitz personal best` })).toBe(pb);
  expect(namedButton('Try again')).toBeDefined();
  expect(screen.getByRole('heading', { name: 'Blitz history' })).toBeDefined();
  expect(view.container.querySelector('.trainer-run-time')!.textContent).toContain(dnf ? 'DNF' : `${(milliseconds / 1000).toFixed(2)}s`);
  const breakdown = screen.getByText('Case breakdown').closest('details')!;
  expect(breakdown.open).toBe(false);
  if (pb) {
    const notice = screen.getByRole('article', { name: `${kind} Blitz personal best` });
    expect(notice.querySelector('.blitz-party-popper')).not.toBeNull();
    expect(notice.querySelector('.pb-disco-ball')).toBeNull();
    expect(notice.querySelector('.info-tip')).toBeNull();
    expect(within(notice).queryByRole('button', { name: 'Delete blitz' })).toBeNull();
    fireEvent.click(within(notice).getByRole('button', { name: 'Share result' }));
    expect((within(notice).getByLabelText('Result to share') as HTMLTextAreaElement).value).toContain(`CuberPlus ${kind} Blitz: ${(milliseconds / 1000).toFixed(2)}s`);
    expect(screen.queryByRole('dialog', { name: `${kind} Blitz details` })).toBeNull();
    // A later result must use the updated PB while the original notification keeps its own details.
    completed = { ...completed, id: 'later-run', milliseconds: milliseconds + 500 };
    fireEvent.click(namedButton('Try again'));
    act(() => receive({ type: 'MOVE', timestamp: 2, move: 'R', face: 1, direction: 0, localTimestamp: 2, cubeTimestamp: null }));
    expect(screen.getAllByRole('article', { name: `${kind} Blitz personal best` })).toHaveLength(1);
    fireEvent.click(within(notice).getByRole('button', { name: /View Blitz details/ }));
    const details = screen.getByRole('dialog', { name: `${kind} Blitz details` });
    expect(details.querySelector('p > strong')?.textContent).toBe(`${(milliseconds / 1000).toFixed(2)}s`);
    expect(within(details).getByRole('table').querySelectorAll('tbody tr')).toHaveLength(1);
    fireEvent.click(within(details).getByText('Run settings'));
    expect(within(details).getByText('Yellow')).toBeDefined();
    fireEvent.click(within(details).getByRole('button', { name: 'Close Blitz details' }));
    fireEvent(details, new Event('close'));
    expect(screen.queryByRole('dialog', { name: `${kind} Blitz details` })).toBeNull();
    expect(screen.getByRole('article', { name: `${kind} Blitz personal best` })).toBe(notice);
    const dismiss = within(notice).getByRole('button', { name: 'Dismiss Blitz personal best' });
    dismiss.focus();
    fireEvent.click(dismiss);
    expect(document.activeElement).toBe(namedButton('Try again'));
    expect(screen.queryByRole('article', { name: `${kind} Blitz personal best` })).toBeNull();
    fireEvent.click(within(screen.getByRole('region', { name: 'Blitz result' })).getByRole('button', { name: 'Delete blitz' }));
    expect(stored.some(run => run.id === 'later-run')).toBe(false);
    expect(stored.some(run => run.id === 'new-run')).toBe(true);
    expect(screen.queryByRole('region', { name: 'Blitz result' })).toBeNull();
  }
});
test('deleting one history entry preserves the other drill and updates the best', async () => {
  jest.mocked(deleteBlitzRun).mockReturnValue(runs.filter(run => run.id !== 'pll-best'));
  const view = render(<Trainer />);
  fireEvent.click(await screen.findByRole('button', { name: 'PLL Blitz' }));
  const best = view.container.querySelector('.trainer-run')!;
  fireEvent.click(best.querySelector('summary')!);
  const remove = within(best as HTMLElement).getByRole('button', { name: 'Delete blitz' });
  expect(remove.parentElement).toBe(within(best as HTMLElement).getByRole('button', { name: 'Share result' }).parentElement);
  fireEvent.click(remove);
  expect(deleteBlitzRun).toHaveBeenLastCalledWith('pll-best');
  expect(view.container.querySelectorAll('.trainer-run')).toHaveLength(1);
  expect(view.container.querySelector('.trainer-run-time')!.textContent).toBe('10.00sBest');
  fireEvent.click(namedButton('Back to drills'));
  fireEvent.click(namedButton('OLL Blitz'));
  expect(view.container.querySelector('.trainer-run-time')!.textContent).toBe('12.00sBest');
});

test('Blitz results retain separate retry rows, elapsed time, and attempt order when sorted', async () => {
  jest.mocked(readBlitzRuns).mockReturnValue([{ ...runs[0], milliseconds: 9000, splits: [
    { caseId: 'T', milliseconds: 1000, dnf: true, retry: true, recognitionMilliseconds: 600, executionMilliseconds: 400 },
    ...runs[0].splits,
  ] }]);
  const view = render(<Trainer />);
  fireEvent.click(await screen.findByRole('button', { name: 'PLL Blitz' }));
  await screen.findByText('1 run');
  const run = view.container.querySelector<HTMLDetailsElement>('.trainer-run')!;
  fireEvent.click(run.querySelector('summary')!);
  const table = within(run).getByRole('table');
  expect(table.querySelectorAll('tbody tr')).toHaveLength(3);
  const retry = within(table).getByText('Retry - DNF (1.00s)').closest('tr')!;
  expect(retry.firstElementChild!.textContent).toBe('1');
  expect(retry.textContent).toContain('PLL T');
  fireEvent.click(within(table).getByRole('button', { name: /^Order/ }));
  expect(table.querySelector('tbody tr')!.textContent).toContain('Retry - DNF (1.00s)');
  expect(run.querySelector('.trainer-run-time')!.textContent).toBe('9.00sBest');
});

import { namedButton } from '../mocks/queries';
