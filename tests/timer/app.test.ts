/** @jest-environment jsdom */
import { expectDiagnostics } from '../mocks/expectDiagnostics';
import { jest } from '@jest/globals';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { webcrypto } from 'node:crypto';
import { deserialize, serialize } from 'node:v8';
import { IDBFactory } from 'fake-indexeddb';
import type { SmartCubeEvent } from 'smartcube-web-bluetooth';
import { getPenaltyReasons, setPenalty, type Solve } from '../../timer/src/Core/engine';
import { averageDetails, cacheSessionStats, cubeastCSV, dailyStreakNotification, dailyStreakSolves, newPersonalBests, numberedSolves, personalBestNotifications, recordTime, sessionStats, solveEndDate } from '../../timer/src/Data/storage';
import { loadCube, SOLVED, Cube, inverse, isMove, movesOf, locations, sameAxis, simplifyMoves, crossRotation, generateStageScramble } from '../../timer/src/Core/puzzle';
import { PageLocation, SettingsProvider } from '@cuberplus/navigation';
import { dataTask, solveFeedback } from '../../shared/workers/dataClient';
import type { DataTask } from '../../shared/workers/dataTasks';

let cube: Awaited<ReturnType<typeof loadCube>>;
beforeAll(async () => {
  cube = await loadCube();
});
const exportTask = jest.fn<(task: DataTask) => ReturnType<typeof dataTask>>().mockImplementation(() => ({
  promise: Promise.resolve({ blob: new Blob(['backup']) }), cancel: () => {}, worker: {} as Worker,
}));
jest.doMock('../../shared/workers/dataClient', () => ({ dataTask: exportTask, solveFeedback }));
const generate = jest.fn<() => Promise<string>>();
const calibrate = jest.fn<() => Promise<void>>();
const save = jest.fn<(solves: Solve[], derivedOnly?: boolean | 'reanalysis') => Promise<void>>().mockResolvedValue();
const read = jest.fn<() => Promise<Solve[]>>().mockImplementation(async () => recovered);
const statistics = jest.fn(sessionStats), streakStatistics = jest.fn(dailyStreakNotification), backup = jest.fn<(solves: Solve[]) => string>().mockReturnValue('');
const parseBackup = jest.fn<() => { solves: Solve[]; settings: Record<string, string | null> }>();
const countTurns = jest.fn((solve: Solve) => solve.moves.length);
const erase = jest.fn<(id: string) => Promise<void>>().mockImplementation(async id => {
  recovered = recovered.filter(solve => solve.id !== id);
  window.dispatchEvent(new CustomEvent('timer-solve-deleted', { detail: id }));
});
const changeSession = jest.fn<(ids: string[], name: string | null) => Promise<void>>();
async function persistSession(ids: string[], name: string | null): Promise<void> {
  const selected = new Set(ids);
  recovered = name === null ? recovered.filter(solve => !selected.has(solve.id))
    : recovered.map(solve => selected.has(solve.id) ? { ...solve, session: name } : solve);
  if (name === null) window.dispatchEvent(new CustomEvent('timer-solve-deleted', { detail: ids }));
}
let recovered: Solve[] = [];
let emit: (event: SmartCubeEvent) => void;
let physicalFacelets = SOLVED, physicalSerial: number | undefined;
jest.doMock('../../timer/src/Core/puzzle', () => ({ Cube, SOLVED, inverse, isMove, movesOf, locations, sameAxis, simplifyMoves, crossRotation, generateStageScramble, loadCube: async () => cube, generateScramble: generate }));
jest.doMock('../../timer/src/Bluetooth/bluetooth', () => ({ BluetoothCube: class {
  connection: { deviceName: string } | null = null;
  async connect(_mac: string, events: typeof emit, ready: (device: { deviceName: string }) => void) {
    emit = events;
    physicalFacelets = SOLVED; physicalSerial = undefined;
    this.connection = { deviceName: 'Test cube' };
    ready(this.connection);
    emit({ type: 'FACELETS', timestamp: 0, facelets: SOLVED });
  }
  async disconnect() { this.connection = null; }
  async refresh() { emit({ type: 'FACELETS', timestamp: 0, facelets: physicalFacelets, serial: physicalSerial }); }
  calibrate = calibrate;
} }));
jest.doMock('../../timer/src/Data/storage', () => ({
  saveSolves: save, deleteSolve: erase, updateSession: changeSession, readSolves: read, readSolve: async (id: string) => recovered.find(solve => solve.id === id), recoverLocalSolves: async () => recovered,
  readSolveSummaries: async () => recovered, readLatestSolve: async () => recovered.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0],
  readSessionNames: async () => [...new Set(recovered.map(solve => solve.session))],
  readSelectedSummaries: async (ids: string[]) => recovered.filter(solve => ids.includes(solve.id)),
  readSelectedSolves: async (ids: string[]) => new Map(recovered.filter(solve => ids.includes(solve.id)).map(solve => [solve.id, solve])),
  readAnalysisSummaries: async () => new Map(), analysisContext: async () => undefined, feedbackCache: async () => ({}),
  cubeastCSV, averageDetails, cacheSessionStats, dailyStreakNotification: streakStatistics, dailyStreakSolves, newPersonalBests, numberedSolves, personalBestNotifications, recordTime, sessionStats: statistics, solveEndDate, turns: countTurns,
  formatTime: (ms: number, precision: 2 | 3 = 2) => (ms / 1000).toFixed(precision),
}));
jest.doMock('../../src/cloud/userBackup', () => ({
  userBackupJSON: backup, validateUserBackup: parseBackup,
}));
jest.doMock('../../timer/src/Components/CubeView', () => ({
  CubeView: ({ facelets }: { facelets: string }) => createElement('div', { role: 'img', 'aria-label': 'Live 3x3 cube state', 'data-facelets': facelets }),
}));
jest.doMock('../../timer/src/Components/BreakReminder', () => ({ BreakReminder: () => null }));
jest.doMock('../../timer/src/Components/AverageDetails', () => ({
  AverageDetails: () => null,
  averageSnapshot: () => { throw new Error('Single-solve workflows must not request average snapshots.'); },
  averageText: () => { throw new Error('Single-solve workflows must not request average text.'); },
}));
jest.doMock('../../timer/src/Components/Replay', () => ({
  Replay: ({ solve, close, change, remove, retry, retryDisabled }: { solve: Solve; close: () => void; change?: (solve: Solve) => void; remove?: (solve: Solve) => Promise<void>; retry?: (solve: Solve) => void; retryDisabled?: boolean }) => createElement('div', { 'aria-label': 'Solve replay', 'data-solve-id': solve.id, 'data-session': solve.session },
    remove && createElement('button', { onClick: () => void remove(solve) }, 'Delete'),
    createElement('button', { onClick: close }, 'Close'),
    retry && createElement('button', { onClick: () => retry(solve), disabled: retryDisabled }, 'Retry'),
    change && createElement('button', { onClick: () => change(setPenalty({ ...solve }, 'manual', !getPenaltyReasons(solve).includes('manual'))) }, 'Toggle manual +2'),
    change && createElement('button', { onClick: () => change({ ...solve, status: solve.dnfReason === 'manual' ? 'complete' : 'incomplete', dnfReason: solve.dnfReason === 'manual' ? undefined : 'manual' }) }, 'Toggle manual DNF')),
}));
let App: (typeof import('../../timer/src/App'))["default"];
beforeAll(async () => {
  ({ default: App } = jest.requireActual<typeof import('../../timer/src/App')>('../../timer/src/App'));
});
let cubeConnection: (typeof import('../../shared/cube/connection'))["cubeConnection"];
beforeAll(async () => {
  ({ cubeConnection } = jest.requireActual<typeof import('../../shared/cube/connection')>('../../shared/cube/connection'));
});
const app = () => createElement(SettingsProvider, null, createElement(App));

let root: Root, container: HTMLDivElement, resolveNext: (scramble: string) => void;
beforeEach(async () => {
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: new IDBFactory() });
  recovered = [];
  physicalFacelets = SOLVED; physicalSerial = undefined;
  localStorage.removeItem('timer-time-precision');
  localStorage.removeItem('timer-over-turn-penalty');
  localStorage.removeItem('timer-inspection');
  localStorage.removeItem('timer-inspection-readiness');
  ['timer-minimum-inspection', 'timer-break-settings', 'timer-break-active'].forEach(key => localStorage.removeItem(key));
  localStorage.removeItem('timer-pb-daily-records');
  localStorage.removeItem('timer-show-every-long-pb');
  localStorage.removeItem('timer-pb-notifications');
  localStorage.removeItem('timer-hide-distracting-visuals');
  localStorage.removeItem('theme');
  localStorage.removeItem('timer-non-favorite-mistakes');
  localStorage.removeItem('timer-non-favorite-categories');
  localStorage.removeItem('cuberplus-database-favorites');
  localStorage.removeItem('cuberplus-unlearn-algorithms');
  localStorage.removeItem('timer-sessions');
  localStorage.removeItem('timer-session-scramblers');
  localStorage.setItem('timer-all-session-history', 'false');
  localStorage.removeItem('selected-session');
  localStorage.removeItem('recent-solve-limit');
  ['cuberplus-cloud-auto-100', 'cuberplus-cloud-auto-pb', 'cuberplus-cloud-progress', 'cuberplus-cloud-provider'].forEach(key => localStorage.removeItem(key));
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: <T>(value: T): T => deserialize(serialize(value)) as T });
  Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => webcrypto.randomUUID() });
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: jest.fn(() => ({ matches: false })) });
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: {} });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function (this: HTMLDialogElement) { this.open = false; this.dispatchEvent(new Event('close')); } });
  jest.spyOn(console, 'info').mockImplementation(() => {});
  jest.spyOn(performance, 'now').mockReturnValue(0);
  jest.spyOn(cube, 'solution').mockImplementation(async facelets => {
    const alg = ['R', "R U'", 'R U2'].find(alg => cube.facelets(cube.solved().applyAlg(alg)) === facelets);
    if (!alg) throw new Error('Unexpected cube state in test recovery.');
    return movesOf(alg).reverse().map(inverse);
  });
  jest.spyOn(cube, 'route').mockImplementation(async (facelets, scramble) =>
    simplifyMoves([...await cube.solution(facelets), ...movesOf(scramble)]));
  save.mockReset().mockResolvedValue(); statistics.mockClear(); streakStatistics.mockClear(); backup.mockClear(); erase.mockClear(); generate.mockReset(); calibrate.mockReset().mockResolvedValue();
  parseBackup.mockReset().mockImplementation(() => ({ solves: recovered, settings: {} }));
  changeSession.mockReset().mockImplementation(persistSession);
  read.mockClear();
  countTurns.mockClear();
  generate.mockResolvedValueOnce('R U2').mockImplementationOnce(() => new Promise<string>((resolve) => { resolveNext = resolve; })).mockResolvedValue('B R2');
  container = document.createElement('div'); document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(app()); });
});
afterEach(async () => { await act(async () => root.unmount()); await cubeConnection.disconnect(); container.remove(); jest.useRealTimers(); jest.restoreAllMocks(); });

async function click(name: string) {
  const button = Array.from(container.querySelectorAll('button')).find(element => element.textContent === name || element.getAttribute('aria-label') === name);
  expect(button).toBeDefined(); expect(button!.disabled).toBe(false);
  await act(async () => button!.click());
}
async function openHistorySolve() {
  const button = container.querySelector<HTMLButtonElement>('[aria-label="Solve history"] tbody button')!;
  expect(button).not.toBeNull();
  await act(async () => button.click());
}
async function enableExtraTurnPenalty() {
  await click('Options');
  await act(async () => container.querySelector<HTMLInputElement>('input[aria-describedby="over-turn-penalty-help"]')!.click());
  await click('Close options');
}
test('Timer Options omit duplicate favorite controls without changing preferences', async () => {
  localStorage.setItem('timer-non-favorite-mistakes', 'true');
  await click('Options');
  const dialog = container.querySelector('dialog[aria-labelledby="options-title"]')!;
  expect(dialog.textContent).not.toContain('Mark non-favorite algs as mistakes');
  expect(dialog.textContent).not.toContain('Automatically find favorites');
  expect(localStorage.getItem('timer-non-favorite-mistakes')).toBe('true');
  expect(dialog.querySelector('input[aria-describedby="over-turn-penalty-help"]')).not.toBeNull();
});
function move(notation: string, hostTime: number, serial?: number) {
  jest.mocked(performance.now).mockReturnValue(hostTime);
  physicalFacelets = cube.facelets(cube.parse(physicalFacelets).applyMove(notation)); physicalSerial = serial;
  emit({ type: 'MOVE', timestamp: hostTime, move: notation, face: 0, direction: 0, localTimestamp: hostTime, cubeTimestamp: null, serial });
}
async function finishFirst() {
  await click('Connect cube');
  await act(async () => { move('R', 100); move('U2', 200); move('U2', 300); move("R'", 900); });
  expect(container.querySelector('[aria-label="Solve time"]')?.textContent).toBe('0.60');
  expect(generate).toHaveBeenCalledTimes(2);
  expect(container.querySelector('.trail-duration[data-step="6"][data-status="done"]')).not.toBeNull();
}
test('calibration waits for hardware reset and scramble preparation without reacting to reset snapshots', async () => {
  return expectDiagnostics({
    warn: [
      { reason: "Solve aborted by cube recalibration.", phase: "scrambling", dnfReason: "solve aborted", invalidateResult: false },
    ],
  }, async () => {
    await click('Connect cube');
    let reset!: () => void;
    calibrate.mockImplementation(() => new Promise(resolve => { reset = resolve; }));
    await click("Recalibrate as solved ((R R') x3)");
    const button = () => Array.from(container.querySelectorAll('button')).find(element => element.textContent === "Recalibrate as solved ((R R') x3)")!;
    expect(button().disabled).toBe(true);
    await act(async () => emit({ type: 'FACELETS', timestamp: 0, facelets: SOLVED }));
    expect(generate).toHaveBeenCalledTimes(1);
    await act(async () => reset());
    expect(generate).toHaveBeenCalledTimes(2);
    expect(button().disabled).toBe(true);
    await act(async () => resolveNext('F L2'));
    expect(button().disabled).toBe(false);
  });
});
test('failed calibration shows the hardware error without preparing a new scramble', async () => {
  return expectDiagnostics({
    warn: [
      { reason: "Solve aborted by cube recalibration.", phase: "scrambling", dnfReason: "solve aborted", invalidateResult: false },
    ],
  }, async () => {
    await click('Connect cube');
    calibrate.mockRejectedValue(new Error('Cube reset failed'));
    await click("Recalibrate as solved ((R R') x3)");
    expect(container.textContent).toContain('Cube reset failed');
    expect(generate).toHaveBeenCalledTimes(1);
  });
});

test('automatic cloud counting waits for finished local saves and ignores later edits of the same solve', async () => {
  jest.useFakeTimers({ doNotFake: ['performance'] });
  localStorage.setItem('cuberplus-cloud-auto-100', 'true');
  await finishFirst();
  expect(localStorage.getItem('cuberplus-cloud-progress')).toBeNull();
  await act(async () => { jest.advanceTimersByTime(501); });
  const saved = JSON.parse(localStorage.getItem('cuberplus-cloud-progress')!) as { pending: string[] };
  expect(saved.pending).toHaveLength(1);
  expect(save.mock.calls.at(-1)![0][0].status).toBe('complete');
  await openHistorySolve();
  await click('Toggle manual +2');
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(JSON.parse(localStorage.getItem('cuberplus-cloud-progress')!)).toEqual(saved);
});
test('failed local saves do not count toward automatic cloud backups', async () => {
  return expectDiagnostics({
    error: [
      ['[Timer diagnostics] Solve could not be saved locally', { solveId: expect.any(String) }, new Error('Local save failed')],
    ],
  }, async () => {
    jest.useFakeTimers({ doNotFake: ['performance'] });
    localStorage.setItem('cuberplus-cloud-auto-100', 'true');
    save.mockRejectedValue(new Error('Local save failed'));
    await finishFirst();
    await act(async () => { jest.advanceTimersByTime(501); });
    expect(localStorage.getItem('cuberplus-cloud-progress')).toBeNull();
  });
});

test('the first solve advances to a usable next scramble without extra turns or waiting for feedback', async () => {
  jest.useFakeTimers({ doNotFake: ['performance'] });
  await finishFirst();
  expect(container.querySelector('[aria-label="Solve mistakes"]')!.textContent).toContain('Analyzing solve mistakes');
  await act(async () => resolveNext('F L2'));
  expect(container.querySelector('[aria-label="Original scramble"]')!.textContent).toBe('FL2');
  expect(container.querySelector<HTMLButtonElement>('[aria-label="New scramble"]')!.disabled).toBe(false);
  expect(container.querySelector('[aria-label="Solve time"]')!.textContent).toBe('0.60');
});

async function showHistory(solves: Solve[]) {
  await act(async () => root.unmount());
  await cubeConnection.disconnect();
  recovered = solves;
  root = createRoot(container);
  await act(async () => root.render(app()));
}
function historySolve(number: number, duration: number, count: number, session = 'Default', status: Solve['status'] = 'complete'): Solve {
  return {
    version: 1, id: String(number), session, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, number)).toISOString(),
    device: 'Test cube', scramble: 'R', startFacelets: SOLVED, duration, status, reason: '', timingBasis: 'host',
    moves: Array.from({ length: count }, () => ({ move: 'R', hostTime: 0, elapsed: 0, localTimestamp: null, cubeTimestamp: null })),
  };
}
test('minimum required inspection is optional, configurable, and records the Under-inspected reason', async () => {
  await click('Options');
  const toggle = Array.from(container.querySelectorAll('label')).find(label => label.textContent?.includes('Minimum required inspection'))!.querySelector('input')!;
  expect(toggle.checked).toBe(false);
  await act(async () => toggle.click());
  expect(localStorage.getItem('timer-minimum-inspection')).toBe('5');
  await click('Close options');
  await click('Connect cube');
  await act(async () => { move('R', 100); move('U2', 200); move('U2', 300); move("R'", 900); });
  expect(save.mock.calls.at(-1)![0][0]).toMatchObject({ status: 'complete', duration: 600, penalty: 2000, penaltyReason: 'Under-inspected' });
});

function historyNumbers() {
  return Array.from(container.querySelectorAll('[aria-label="Solve history"] tbody tr')).map(row => Number(row.firstElementChild!.textContent));
}

test('active turns persist fresh snapshots and export the live attempt without recalculating history statistics', async () => {
  await showHistory([historySolve(1, 2000, 10)]);
  await click('Connect cube');
  await act(async () => { move('R', 100); move('U2', 200); });
  statistics.mockClear();
  const storedSettings = jest.spyOn(Storage.prototype, 'getItem');
  await act(async () => move('U', 300));
  const first = save.mock.calls.at(-1)![0][0];
  for (const time of [400, 500, 600]) await act(async () => move('U', time));
  expect(statistics).not.toHaveBeenCalled();
  expect(storedSettings.mock.calls.filter(([key]) => key === 'timer-session-scramblers')).toHaveLength(0);
  expect(historyNumbers()).toEqual([1]);
  expect(first).toMatchObject({ status: 'active', moves: [expect.objectContaining({ move: 'U' })] });
  expect(save.mock.calls.at(-1)![0][0].moves).toHaveLength(4);
  expect(container.querySelector('[aria-label="Live 3x3 cube state"]')?.getAttribute('data-facelets')).toBe(physicalFacelets);
  Object.defineProperties(URL, {
    createObjectURL: { configurable: true, value: jest.fn(() => 'blob:backup') },
    revokeObjectURL: { configurable: true, value: jest.fn() },
  });
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  backup.mockReturnValueOnce('{"settings":{}}');
  await click('Export JSON');
  const task = exportTask.mock.calls.at(-1)![0];
  expect(task.type).toBe('export');
  if (task.type !== 'export') throw new Error('Missing export task.');
  expect(task.solves).toHaveLength(2);
  expect(task.solves.find(solve => solve.status === 'active')?.moves).toHaveLength(4);
  await act(async () => { move('U2', 700); move("R'", 900); });
  expect(statistics).toHaveBeenCalledTimes(2);
  expect(historyNumbers()).toEqual([2, 1]);
  expect(save.mock.calls.at(-1)![0][0]).toMatchObject({ status: 'complete', duration: 600 });
  expect(save.mock.calls.at(-1)![0][0].moves).toHaveLength(6);
});
test('a blocked save coalesces queued turns without losing completion or the over-turn penalty', async () => {
  await enableExtraTurnPenalty();
  let finishSave!: () => void;
  save.mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve; }));
  await click('Connect cube');
  await act(async () => { move('R', 100); move('U2', 200); move('U', 300); });
  expect(save).toHaveBeenCalledTimes(1);
  await act(async () => { move('U', 400); move('U', 500); move('U', 600); move('U2', 700); move("R'", 900); move('R', 1000); });
  expect(save).toHaveBeenCalledTimes(1);
  await act(async () => finishSave());
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls.at(-1)![0][0]).toMatchObject({ status: 'complete', duration: 600, penalty: 2000, penaltyReason: 'over-turn' });
  expect(save.mock.calls.at(-1)![0][0].moves).toHaveLength(6);
});
async function chooseSession(value: string, scrambler = 'default') {
  const select = container.querySelector<HTMLSelectElement>('select[aria-label="Session"]')!;
  const existing = Array.from(select.options).some(option => option.value === value);
  await act(async () => {
    select.value = existing ? value : select.options[select.options.length - 1].value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  if (!existing) {
    const picker = select.closest('.session-picker')!, input = picker.querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const generator = picker.querySelector<HTMLSelectElement>('label.w-100 select')!;
      generator.value = scrambler; generator.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => picker.querySelector('button')!.click());
  }
}

test('retry replaces a pending random scramble, saves a separate attempt in retries, and restores the previous session for the next solve', async () => {
  await chooseSession('Practice');
  await finishFirst();
  const original = structuredClone(save.mock.calls.at(-1)![0][0]);
  await openHistorySolve();
  await click('Retry');
  expect(container.querySelector('[aria-label="Solve replay"]')).toBeNull();
  const session = container.querySelector<HTMLSelectElement>('select[aria-label="Session"]')!;
  expect(session.value).toBe('Retries');
  expect(session.disabled).toBe(true);
  await act(async () => resolveNext('F L2'));
  expect(Array.from(container.querySelectorAll('.scramble .move'), element => element.textContent)).toEqual(['R', 'U2']);
  await act(async () => { move('R', 2000); move('U2', 2100); move('U2', 2200); move("R'", 2800); });
  const attempt = save.mock.calls.at(-1)![0][0];
  expect(attempt).toMatchObject({ session: 'Retries', scramble: original.scramble, status: 'complete' });
  expect(attempt.id).not.toBe(original.id);
  expect(save.mock.calls.flatMap(([solves]) => solves).filter(solve => solve.id === original.id).at(-1)).toEqual(original);
  expect(session.value).toBe('Practice');
  expect(session.disabled).toBe(false);
  expect(generate).toHaveBeenCalledTimes(3);
  await act(async () => { move('B', 4000); move('R2', 4100); move('R2', 4200); move("B'", 4800); });
  expect(save.mock.calls.at(-1)![0][0]).toMatchObject({ session: 'Practice', status: 'complete', scramble: 'B R2' });
});

test('new Timer replay links work on an already mounted connected Timer without reopening a dismissed replay on background renders', async () => {
  const solves = [historySolve(1, 1000, 4), historySolve(2, 2000, 4)];
  await act(async () => root.unmount());
  recovered = solves;
  root = createRoot(container);
  const show = async (address: string) => act(async () => root.render(createElement(SettingsProvider, null, createElement(PageLocation.Provider, { value: address }, createElement(App)))));
  await show('/timer/?solve=1');
  expect(container.querySelector('[aria-label="Solve replay"]')?.getAttribute('data-solve-id')).toBe('1');
  await click('Close');
  await show('/timer/?solve=1');
  expect(container.querySelector('[aria-label="Solve replay"]')).toBeNull();
  await click('Connect cube');
  await show('/analyzer/');
  await show('/timer/?solve=2');
  expect(container.querySelector('[aria-label="Solve replay"]')?.getAttribute('data-solve-id')).toBe('2');
  expect(Array.from(container.querySelectorAll('button')).some(button => button.textContent === 'Disconnect')).toBe(true);
  expect(generate).toHaveBeenCalledTimes(1);
});

test('current and best singles open their exact replays across retries, penalties, rounding and history limits', async () => {
  const best = historySolve(1, 8000.001, 2), current = historySolve(103, 12000, 2);
  await showHistory([
    best, ...Array.from({ length: 100 }, (_, i) => historySolve(i + 2, 10000, 2)),
    { ...historySolve(102, 6000.002, 2), penalty: 2000 }, current,
    historySolve(104, 1, 2, 'Retries'), historySolve(105, 1, 2, 'Default', 'active'),
  ]);
  expect(historyNumbers()).not.toContain(1);
  await click('Time');
  for (const [kind, solve] of [['current', current], ['best', best]] as const) {
    await click(`View ${kind} Single`);
    expect(container.querySelector('[aria-label="Solve replay"]')?.getAttribute('data-solve-id')).toBe(solve.id);
    expect(container.querySelector('.average-dialog')).toBeNull();
    await click('Close');
    expect(container.querySelector('[aria-label="Solve replay"]')).toBeNull();
  }
});

test('all-time summary shows current and best singles plus all four average sizes', async () => {
  await finishFirst();
  const records = container.querySelector('[aria-label="All-time statistics"]')!.closest('section')!;
  const history = container.querySelector('[aria-label="Solve history"]')!.closest('section')!;
  expect(records).not.toBe(history);
  expect(records.querySelector('h2')).toBeNull();
  expect(container.querySelector('.timer-toolbar .session-picker')).toBeNull();
  expect(Array.from(history.querySelectorAll('thead th')).map(cell => cell.textContent)).toEqual(['Solve', 'Time', 'Turns', 'TPS', 'Date']);
  expect(history.querySelectorAll('tbody tr:first-child td')).toHaveLength(5);
  expect(history.querySelector('tbody button')?.getAttribute('aria-label')).toMatch(/^Solve \d+: open replay$/);
  expect(history.querySelector('input[type="file"]')).not.toBeNull();
  expect(history.querySelector('input[type="file"]')!.closest('label')!.hidden).toBe(true);
  expect(Array.from(history.querySelectorAll('button')).find(button => button.textContent === 'Export JSON')!.hidden).toBe(true);
  expect(records.querySelector('input[type="file"]')).toBeNull();
  const rows = Array.from(container.querySelectorAll('[aria-label="All-time statistics"] tbody tr'));
  expect(rows.map(row => row.querySelector('th')!.textContent)).toEqual(['Single', 'Ao5', 'Ao12', 'Ao100', 'Ao1000']);
  expect(Array.from(rows[0].querySelectorAll('td')).map(cell => cell.textContent)).toEqual(['0.60', '0.60']);
  expect(rows.slice(1).every(row => Array.from(row.querySelectorAll('td')).every(cell => cell.textContent === '--'))).toBe(true);
});
