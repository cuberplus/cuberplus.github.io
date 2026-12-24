import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import Trainer from '../../src/trainer/Trainer';
import { Blitz, deleteBlitzRun, readBlitzRuns, readBlitzSettings, saveBlitzRun } from '../../src/trainer/blitz';
import { loadCube, type Cube } from '../../timer/src/Core/puzzle';
import { CasePractice } from '../../src/trainer/CasePractice';
import type { BlitzRun } from '../../src/trainer/blitz';
import { PageLocation, PageVisible, SettingsProvider } from '@cuberplus/navigation';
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
  fireEvent.click(screen.getByRole('button', { name: 'Create training' }));
  fireEvent.change(screen.getByLabelText('Training name'), { target: { value: 'Mixed practice' } });
  for (const category of ['F2L', 'OLL', 'PLL']) {
    fireEvent.click(screen.getByText(`${category} cases (0 selected)`));
    fireEvent.click(screen.getByRole('checkbox', { name: `${category} ${category === 'PLL' ? 'T' : '1'}` }));
  }
  fireEvent.click(screen.getByRole('button', { name: 'Save training' }));
  const key = 'cuberplus-trainer-custom-v1', [first] = JSON.parse(localStorage.getItem(key)!);
  expect(first.cases).toEqual(['F2L-1', 'OLL-1', 'PLL-T']);
  fireEvent.click(screen.getByRole('button', { name: 'Edit training' }));
  fireEvent.change(screen.getByLabelText('Training name'), { target: { value: 'Renamed' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save training' }));
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual([{ ...first, name: 'Renamed' }]);
  fireEvent.click(screen.getByRole('button', { name: 'Create training' }));
  fireEvent.change(screen.getByLabelText('Training name'), { target: { value: 'Renamed' } });
  fireEvent.click(screen.getByText('PLL cases (0 selected)'));
  fireEvent.click(screen.getByRole('checkbox', { name: 'PLL T' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save training' }));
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
test('single-case entry has no selection and collapsed groups; choosing a case immediately opens its drill', async () => {
  const view = render(<Trainer />);
  fireEvent.click(await screen.findByRole('button', { name: 'Single-case drill' }));
  expect(view.container.querySelector('.trainer-practice')?.getAttribute('data-case')).toBeNull();
  expect(view.container.querySelectorAll('.trainer-picker details[open]')).toHaveLength(0);
  expect(screen.queryByRole('button', { name: 'Start practice' })).toBeNull();
  fireEvent.click(screen.getByText('PLL cases (0 selected)'));
  const choice = screen.getByRole('button', { name: 'Practice PLL T' });
  choice.focus();
  expect(screen.queryByRole('heading', { name: /PLL T drill/ })).toBeNull();
  fireEvent.click(choice);
  expect(screen.getByRole('heading', { name: /PLL T drill/ })).toBe(document.activeElement);
  expect(screen.getByRole('button', { name: 'Start practice' }).hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Back to cases' }));
  expect(screen.queryByRole('button', { name: 'Start practice' })).toBeNull();
});
test('returning to the same mistake link restores its case after manually selecting another', async () => {
  const trainer = (visible: boolean, address: string) => <PageVisible.Provider value={visible}><PageLocation.Provider value={address}><Trainer /></PageLocation.Provider></PageVisible.Provider>;
  const view = render(trainer(true, '/trainer/?case=OLL-27'));
  await screen.findByRole('heading', { name: /OLL 27 drill/ });
  fireEvent.click(screen.getByRole('button', { name: 'Back to cases' }));
  fireEvent.click(screen.getByText('PLL cases (0 selected)'));
  fireEvent.click(screen.getByRole('button', { name: 'Practice PLL T' }));
  view.rerender(trainer(false, '/timer/'));
  view.rerender(trainer(true, '/trainer/?case=OLL-27'));
  expect(screen.getByRole('heading', { name: /OLL 27 drill/ })).toBeDefined();
});
afterEach(() => { cleanup(); jest.restoreAllMocks(); });

test('Trainer shows Options only within a drill and keeps it last beside the title', async () => {
  const view = render(<Trainer />);
  await screen.findByRole('button', { name: 'PLL Blitz' });
  const actions = view.container.querySelector('.page-heading > .page-actions')!;
  expect(screen.queryByRole('button', { name: 'Options' })).toBeNull();
  expect(actions.querySelector('[aria-label="Bluetooth cube setup"]')?.textContent).toContain('Cube');
  const setup = view.container.querySelector<HTMLDialogElement>('.cube-setup-dialog')!;
  expect(setup.open).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Bluetooth cube setup' }));
  expect(setup.open).toBe(true);
  expect(within(setup).getByRole('button', { name: 'Connect cube' })).toBeDefined();
  expect(within(setup).getByLabelText('Bluetooth MAC (only if needed)')).toBeDefined();
  setup.open = false;
  fireEvent.click(screen.getByRole('button', { name: 'PLL Blitz' }));
  expect(actions.lastElementChild?.getAttribute('aria-label')).toBe('Options');
  fireEvent.click(screen.getByRole('button', { name: 'Options' }));
  expect(view.container.querySelector<HTMLDialogElement>('.trainer-settings')!.open).toBe(true);
});
test('Options are scoped to flashcards, OLL/PLL Blitz and the chosen single case', async () => {
  render(<Trainer />);
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Options' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Orientation Flashcards' }));
  open();
  const flashcards = screen.getByRole('dialog', { name: 'Orientation Flashcards options' });
  expect(within(flashcards).getByLabelText('Top color')).toBeDefined();
  expect(within(flashcards).queryByRole('checkbox', { name: 'Random pre-AUF' })).toBeNull();
  expect(within(flashcards).queryByLabelText('Cross color')).toBeNull();
  fireEvent.click(within(flashcards).getByRole('button', { name: 'Close options' }));
  fireEvent.click(screen.getByRole('button', { name: 'Back to drills' }));
  for (const kind of ['PLL', 'OLL']) {
    fireEvent.click(screen.getByRole('button', { name: `${kind} Blitz` }));
    open();
    const dialog = screen.getByRole('dialog', { name: `${kind} Blitz options` });
    expect(!!within(dialog).queryByRole('checkbox', { name: /Hide PLL/ })).toBe(kind === 'OLL');
    expect(within(dialog).queryByLabelText('Cube state')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to drills' }));
  }
  fireEvent.click(screen.getByRole('button', { name: 'Single-case drill' }));
  fireEvent.click(screen.getByText('PLL cases (0 selected)'));
  fireEvent.click(screen.getByRole('button', { name: 'Practice PLL T' }));
  open();
  const practice = screen.getByRole('dialog', { name: /options$/ });
  expect(within(practice).getByRole('checkbox', { name: 'Random pre-AUF' })).toBeDefined();
  expect(within(practice).queryByRole('checkbox', { name: /Hide PLL/ })).toBeNull();
  expect(within(practice).queryByLabelText('Cube state')).toBeNull();
});
test('mistake practice timings sort raw durations and dates, keep DNF last ascending, and preserve rows and focus', async () => {
  const saved = [
    { id: 'a', date: '2026-11-24T12:00:00Z', recognitionMilliseconds: 9000, executionMilliseconds: 10000 },
    { id: 'b', date: '2026-11-22T12:00:00Z', recognitionMilliseconds: 11000, executionMilliseconds: 1000 },
    { id: 'c', date: '2026-11-23T12:00:00Z', recognitionMilliseconds: 2000, executionMilliseconds: 500, dnf: true },
  ].map(row => ({ ...row, caseKey: 'PLL-T', trainingId: 'single:PLL-T', algorithm: null }));
  localStorage.setItem('cuberplus-trainer-practice-v1', JSON.stringify([...saved, { ...saved[0], id: 'unrelated', trainingId: 'single:PLL-Ja' }]));
  render(<CasePractice cube={null} mode="single" initialCase="PLL-T" fixedCase settings={readBlitzSettings()} back={() => {}} />);
  const table = await screen.findByRole('table', { name: 'Completed practice attempts' });
  const body = table.querySelector('tbody'), rows = Array.from(table.querySelectorAll('tbody tr'));
  const values = (column: number) => Array.from(table.querySelectorAll('tbody tr'), row => row.children[column].textContent);
  expect(rows).toHaveLength(3);
  expect(table.querySelectorAll('th button')).toHaveLength(5);
  const recognition = within(table).getByRole('button', { name: 'Recognition' });
  recognition.focus(); fireEvent.click(recognition);
  expect(values(1)).toEqual(['2.00s', '9.00s', '11.00s']);
  expect(document.activeElement).toBe(recognition);
  expect(table.querySelector('tbody')).toBe(body);
  expect(Array.from(table.querySelectorAll('tbody tr'))).toEqual([rows[1], rows[0], rows[2]]);
  fireEvent.click(recognition);
  expect(values(1)).toEqual(['11.00s', '9.00s', '2.00s']);
  fireEvent.click(within(table).getByRole('button', { name: 'Execution' }));
  expect(values(2)).toEqual(['0.50s', '1.00s', '10.00s']);
  fireEvent.click(within(table).getByRole('button', { name: 'Result' }));
  expect(values(3)).toEqual(['12.00s', '19.00s', 'DNF']);
  fireEvent.click(within(table).getByRole('button', { name: 'Date' }));
  expect(Array.from(table.querySelectorAll('time'), time => time.dateTime)).toEqual([saved[1].date, saved[2].date, saved[0].date]);
  expect(table.querySelectorAll('th[aria-sort]')).toHaveLength(1);
  expect(table.querySelector('th[aria-sort]')?.getAttribute('aria-sort')).toBe('ascending');
});
test('Blitz history distinguishes totals, dates and bests per drill, and filters to the chosen drill', async () => {
  const view = render(<Trainer />);
  await screen.findByRole('button', { name: 'PLL Blitz' });
  expect(screen.queryByRole('heading', { name: 'Blitz history' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'PLL Blitz' }));
  await screen.findByText('2 runs');
  const summaries = Array.from(view.container.querySelectorAll('.trainer-run > summary'));
  expect(summaries.map(summary => summary.querySelector('.trainer-run-time')!.textContent)).toEqual(['8.00sBest', '10.00s']);
  expect(summaries[0].querySelector('time')!.dateTime).toBe(runs[0].date);
  expect(summaries[0].textContent).toContain('2 attempts');
  fireEvent.click(screen.getByRole('button', { name: 'Back to drills' }));
  expect(screen.queryByRole('heading', { name: 'Blitz history' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'OLL Blitz' }));
  expect(await screen.findByText('1 run')).toBeDefined();
  expect(view.container.querySelector('.trainer-run-time')!.textContent).toBe('12.00sBest');
});
test.each([
  ['PLL', 7000, false, true],
  ['PLL', 8000, false, false],
  ['PLL', 9000, false, false],
  ['PLL', 1000, true, false],
  ['OLL', 11000, false, true],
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
  fireEvent.click(screen.getByRole('button', { name: 'Start Blitz' }));
  act(() => receive({ type: 'MOVE', timestamp: 1, move: 'R', face: 1, direction: 0, localTimestamp: 1, cubeTimestamp: null }));
  expect(!!screen.queryByRole('article', { name: `${kind} Blitz personal best` })).toBe(pb);
  expect(screen.getByRole('button', { name: 'Try again' })).toBeDefined();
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
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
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
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Try again' }));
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
  fireEvent.click(screen.getByRole('button', { name: 'Back to drills' }));
  fireEvent.click(screen.getByRole('button', { name: 'OLL Blitz' }));
  expect(view.container.querySelector('.trainer-run-time')!.textContent).toBe('12.00sBest');
});
test('deleting the notified PB from its details removes every view and resets the PB comparison', async () => {
  let receive: (event: CubeEvent) => void = () => {};
  let stored = [...runs];
  let completed: BlitzRun = { ...runs[0], id: 'deleted-pb', milliseconds: 7000 };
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
  render(<Trainer />);
  fireEvent.click(await screen.findByRole('button', { name: 'PLL Blitz' }));
  const finish = () => act(() => receive({ type: 'MOVE', timestamp: 1, move: 'R', face: 1, direction: 0, localTimestamp: 1, cubeTimestamp: null }));
  fireEvent.click(screen.getByRole('button', { name: 'Start Blitz' }));
  finish();
  const notice = screen.getByRole('article', { name: 'PLL Blitz personal best' });
  fireEvent.click(within(notice).getByRole('button', { name: /View Blitz details/ }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'PLL Blitz details' })).getByRole('button', { name: 'Delete blitz' }));
  expect(stored).toEqual(runs);
  expect(screen.queryByRole('dialog', { name: 'PLL Blitz details' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Blitz result' })).toBeNull();
  expect(screen.queryByRole('article', { name: 'PLL Blitz personal best' })).toBeNull();
  completed = { ...completed, id: 'replacement-pb', milliseconds: 7500 };
  fireEvent.click(screen.getByRole('button', { name: 'Start Blitz' }));
  finish();
  expect(screen.getByRole('article', { name: 'PLL Blitz personal best' }).textContent).toContain('7.50s');
});
test('history bests exclude DNFs, retain ties, and stay drill-specific when filtering', async () => {
  jest.mocked(readBlitzRuns).mockReturnValue([
    { ...runs[0], id: 'pll-dnf', milliseconds: 1000, dnf: true },
    runs[0], { ...runs[0], id: 'pll-tied' }, runs[1],
    { ...runs[2], dnf: true },
  ]);
  const view = render(<Trainer />);
  fireEvent.click(await screen.findByRole('button', { name: 'PLL Blitz' }));
  await screen.findByText('4 runs');
  const times = () => Array.from(view.container.querySelectorAll('.trainer-run-time'), time => time.textContent);
  expect(times()).toEqual(['DNF', '8.00sBest', '8.00sBest', '10.00s']);
  fireEvent.click(screen.getByRole('button', { name: 'Back to drills' }));
  fireEvent.click(screen.getByRole('button', { name: 'OLL Blitz' }));
  await screen.findByText('1 run');
  expect(times()).toEqual(['DNF']);
  fireEvent.click(screen.getByRole('button', { name: 'Back to drills' }));
  fireEvent.click(screen.getByRole('button', { name: 'PLL Blitz' }));
  await screen.findByText('4 runs');
  expect(times()).toEqual(['DNF', '8.00sBest', '8.00sBest', '10.00s']);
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

test('expanding a run retains sortable splits and keeps setup and settings secondary', async () => {
  const view = render(<Trainer />);
  fireEvent.click(await screen.findByRole('button', { name: 'PLL Blitz' }));
  await screen.findByText('2 runs');
  const run = view.container.querySelector<HTMLDetailsElement>('.trainer-run')!;
  expect(run.open).toBe(false);
  fireEvent.click(run.querySelector('summary')!);
  expect(run.open).toBe(true);
  const table = within(run).getByRole('table');
  expect(table.querySelectorAll('th[scope="col"]')).toHaveLength(5);
  expect(run.querySelector<HTMLDetailsElement>('.trainer-run-options')!.open).toBe(false);
  const setup = run.querySelector<HTMLDetailsElement>('.trainer-case-setup')!;
  expect(setup.open).toBe(false);
  fireEvent.click(setup.querySelector('summary')!);
  expect(setup.textContent).toContain('Pre-AUF: U');
  fireEvent.click(within(table).getByRole('button', { name: /^Split/ }));
  expect(Array.from(table.querySelectorAll('tbody tr'), row => row.firstElementChild!.textContent)).toEqual(['2', '1']);
  fireEvent.click(within(table).getByRole('button', { name: /^Split/ }));
  expect(Array.from(table.querySelectorAll('tbody tr'), row => row.firstElementChild!.textContent)).toEqual(['1', '2']);
  fireEvent.click(screen.getByRole('button', { name: 'Back to drills' }));
  fireEvent.click(screen.getByRole('button', { name: 'OLL Blitz' }));
  const old = view.container.querySelector<HTMLDetailsElement>('.trainer-run')!;
  fireEvent.click(old.querySelector('summary')!);
  expect(within(old).getAllByText('Not recorded')).toHaveLength(4);
});
test('disconnecting does not add a redundant status message below the trainer', async () => {
  let receive: (event: CubeEvent) => void = () => {};
  jest.mocked(cubeConnection.onEvent).mockImplementationOnce(listener => { receive = listener; return () => {}; });
  render(<Trainer />);
  await screen.findByRole('button', { name: 'Orientation Flashcards' });
  act(() => receive({ type: 'DISCONNECT', timestamp: performance.now() }));
  expect(screen.queryByText('Cube disconnected.', { exact: true })).toBeNull();
});
