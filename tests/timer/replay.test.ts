/** @jest-environment jsdom */
import 'fake-indexeddb/auto';
import { jest } from '@jest/globals';
import { act, createElement, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { deserialize, serialize } from 'node:v8';
import { IDBFactory } from 'fake-indexeddb';
import { readSolves, saveSolves } from '../../timer/src/Data/storage';
import type { Solve } from '../../timer/src/Core/engine';
import { inverse, loadCube } from '../../timer/src/Core/puzzle';
import { solveAnalysis } from '../../timer/src/Analysis/analysis';
import { fireEvent, waitFor } from '@testing-library/react';
import type { PieceSelection } from '../../timer/src/Analysis/f2lSuggestions';
jest.doMock('../../timer/src/Bluetooth/bluetooth', () => ({ BluetoothCube: class {} }));
jest.doMock('../../timer/src/Components/CubeView', () => ({
  CubeView: ({ facelets, cross, rotation, seekVersion, playback, highlight, ready }: { facelets: string; cross: number | null; rotation: string; seekVersion: number; playback: boolean; highlight?: PieceSelection; ready?: () => void }) => {
    useEffect(() => { ready?.(); }, [ready]);
    return createElement('div', { 'data-facelets': facelets, 'data-cross': cross, 'data-rotation': rotation, 'data-seek-version': seekVersion, 'data-playback': playback, 'data-highlight': JSON.stringify(highlight), 'aria-label': 'Replay cube' });
  },
}));
let Replay: (typeof import('../../timer/src/Components/Replay'))["Replay"];
beforeAll(async () => {
  ({ Replay } = jest.requireActual<typeof import('../../timer/src/Components/Replay')>('../../timer/src/Components/Replay'));
});
let AnalyzerReplay: (typeof import('../../timer/src/Components/analyzer-replay'))["default"];
beforeAll(async () => {
  ({ default: AnalyzerReplay } = jest.requireActual<typeof import('../../timer/src/Components/analyzer-replay')>('../../timer/src/Components/analyzer-replay'));
});
let SolveMistakes: (typeof import('../../timer/src/Components/SolveMistakes'))["SolveMistakes"];
beforeAll(async () => {
  ({ SolveMistakes } = jest.requireActual<typeof import('../../timer/src/Components/SolveMistakes')>('../../timer/src/Components/SolveMistakes'));
});
let cube: Awaited<ReturnType<typeof loadCube>>;
beforeAll(async () => {
  cube = await loadCube();
});
const pll = "R U R' U' R' F R2 U' R' U' R U R' F'", oll = "R U R' U R U2 R'";
const scramble = `${pll} ${oll} R U R' F U F' L U L' B U B' D`;
let root: Root, container: HTMLDivElement;
const close = jest.fn();
beforeEach(() => {
  localStorage.clear();
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: new IDBFactory() });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  Object.defineProperty(globalThis, 'structuredClone', { configurable: true, value: <T>(value: T): T => deserialize(serialize(value)) as T });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function (this: HTMLDialogElement) { this.open = false; } });
  close.mockClear();
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});

afterEach(async () => { await act(async () => root.unmount()); container.remove(); jest.useRealTimers(); jest.restoreAllMocks(); });

test('feedback yields before analysis and handles invalid recordings without an unhandled rejection', async () => {
  jest.useFakeTimers();
  const solve = { ...recording('R', "R'"), startFacelets: 'invalid' };
  await act(async () => root.render(createElement(SolveMistakes, { cube, solve })));
  expect(container.textContent).toContain('Analyzing solve mistakes');
  await act(async () => jest.advanceTimersByTimeAsync(1));
  expect(container.textContent).toContain('Solve mistakes could not be assessed.');
});

function recording(scramble: string, solution: string, status: Solve['status'] = 'complete'): Solve {
  const moves = solution.split(/\s+/).filter(Boolean).map((move, index) => ({
    move, elapsed: index * 100, hostTime: index * 100, localTimestamp: index * 100, cubeTimestamp: null,
  }));
  return {
    version: 1, id: 'replay-fixture', session: 'Test', createdAt: new Date().toISOString(), device: 'Test',
    scramble, startFacelets: cube.facelets(cube.solved().applyAlg(scramble)), duration: moves.at(-1)?.elapsed ?? 0,
    status, reason: '', timingBasis: 'host', moves,
  };
}
async function draw(solve: Solve, change?: (solve: Solve) => void) {
  await act(async () => root.render(createElement(Replay, { cube, solve, close, change, precision: 3 })));
  const mistakes = Array.from(container.querySelectorAll('details')).find(element => element.querySelector('summary')?.textContent === 'Mistakes')!;
  if (!mistakes.open) await act(async () => { mistakes.open = true; mistakes.dispatchEvent(new Event('toggle')); });
  await feedbackReady();
}
async function feedbackReady() {
  await waitFor(() => expect(container.querySelector('[aria-label="Solve mistakes"]')?.textContent).not.toContain('Analyzing solve mistakes'));
}
async function click(text: string) {
  const button = Array.from(container.querySelectorAll('button')).find(button => button.textContent === text || button.getAttribute('aria-label') === (text === 'Close' ? 'Close replay' : text))!;
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
}
const position = () => container.querySelector('[aria-label="Replay move"]')!.getAttribute('aria-valuenow');
const facelets = () => container.querySelector('[aria-label="Replay cube"]')!.getAttribute('data-facelets');

test('Explorer preserves the scramble and initial rotation without inventing unrecorded solution turns', async () => {
  await draw({ ...recording("Rw U Rw'", ''), crossOverride: 0 });
  const link = container.querySelector<HTMLAnchorElement>('a[href^="/explorer/"]')!;
  const query = new URL(link.href).searchParams;
  expect(query.get('setup')).toBe("r U r'");
  const rotation = container.querySelector('[aria-label="Replay cube"]')!.getAttribute('data-rotation')!;
  expect(rotation).not.toBe('');
  expect(query.get('alg')).toBe(`// Initial rotation\n${rotation}`);
});

test('manual penalties are reversible, preserve automatic reasons, and do not change the raw timeline', async () => {
  let solve: Solve = { ...recording('R U', "U' R'"), penalty: 4000, penaltyReason: 'inspection, over-turn' };
  const original = structuredClone(solve);
  const change = (updated: Solve) => { solve = updated; };
  await draw(solve, change);
  expect(Array.from(container.querySelectorAll('.replay-actions .btn:not(.info-tip)')).map(button => button.textContent)).toEqual(['Share', 'Explore', '+2', 'DNF', 'Delete']);
  expect(container.querySelector('.replay-header')!.textContent).not.toContain('Share');
  expect(Array.from(container.querySelectorAll('.replay-edit-actions button')).map(button => button.textContent)).toEqual(['+2', 'DNF', 'Delete']);
  const manual = () => container.querySelectorAll<HTMLButtonElement>('[aria-label="Solve penalties and deletion"] button[aria-pressed]');
  expect(manual()[0].getAttribute('aria-pressed')).toBe('false');
  await act(async () => manual()[0].click());
  expect(solve).toMatchObject({ penalty: 6000, penaltyReason: 'inspection, over-turn, manual' });
  await draw(solve, change);
  expect(manual()[0].getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector('[aria-label="Penalty reason"]')?.textContent).toBe('+6 reasons: inspection, over-turn, manual');
  await act(async () => manual()[1].click());
  expect(solve).toMatchObject({ status: 'incomplete', dnfReason: 'manual' });
  await draw(solve, change);
  expect(container.querySelector('[aria-label="Penalty reason"]')?.textContent).toBe('DNF reason: manual');
  expect(container.querySelector('[aria-label="PLL solution"]')?.textContent).not.toContain('Not reached');
  await act(async () => manual()[1].click());
  await draw(solve, change);
  await act(async () => manual()[0].click());
  expect(solve).toMatchObject(original);
  expect(solve.dnfReason).toBeUndefined();
  const modal = container.querySelector('dialog')!, mistakes = modal.querySelector('[aria-label="Solve mistakes"]')!;
  const rerun = Array.from(modal.querySelectorAll('button')).find(button => button.textContent === 'Re-run analysis')!;
  expect(mistakes.compareDocumentPosition(rerun) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(modal.lastElementChild!.querySelector('[aria-label="Solve ID"]')).not.toBeNull();
});

test('Analyzer read-only replay has no manual edit controls', async () => {
  await draw(recording('R', "R'"));
  expect(container.querySelector('[aria-pressed]')).toBeNull();
  expect(container.querySelector<HTMLAnchorElement>('a')!.getAttribute('href')).toBe('/timer/?retry=replay-fixture');
});

test('temporary CSV replays retain reanalysis, cross selection and mistake feedback without saving or exposing penalties', async () => {
  const solve = recording(pll.split(' ').reverse().map(inverse).join(' '), `U U' ${pll}`);
  const preview = { ...solveAnalysis(solve, cube), source: 'cubeast' as const,
    recording: { solution: solve.moves.map(move => `${move.move}[${move.elapsed}]`).join(' ') } };
  await act(async () => root.render(createElement(AnalyzerReplay, { id: preview.id, preview, close })));
  await waitFor(() => expect(container.querySelector('[aria-label="Base cross color"]')).not.toBeNull());
  expect(container.querySelector('[aria-label="Solve mistakes"]')).toBeNull();
  const mistakes = Array.from(container.querySelectorAll('details')).find(element => element.querySelector('summary')?.textContent === 'Mistakes')!;
  await act(async () => { mistakes.open = true; mistakes.dispatchEvent(new Event('toggle')); });
  await feedbackReady();
  expect(container.querySelector('[aria-label="Solve mistakes"]')!.textContent).toContain('Single-move undo');
  for (const text of ['+2', 'DNF', 'Delete', 'Retry']) expect(Array.from(container.querySelectorAll('button,a')).some(button => button.textContent === text)).toBe(false);
  const select = container.querySelector<HTMLSelectElement>('[aria-label="Base cross color"]')!;
  await act(async () => { select.value = '0'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(select.value).toBe('0');
  await click('Re-run analysis');
  await feedbackReady();
  expect(await readSolves()).toEqual([]);
});

test('opens replay as a modal and closes with its button or Escape', async () => {
  await draw(recording('R', "R'"));
  const dialog = container.querySelector('dialog')!;
  expect(dialog.open).toBe(true);
  expect(dialog.getAttribute('aria-label')).toBe('Solve replay');
  await click('Close');
  expect(dialog.open).toBe(false);
  expect(close).toHaveBeenCalledTimes(1);
  dialog.showModal();
  await act(async () => dialog.dispatchEvent(new Event('cancel', { cancelable: true })));
  expect(dialog.open).toBe(false);
  expect(close).toHaveBeenCalledTimes(2);
});

test('Delete removes only the selected saved solve, notifies mounted pages, and closes read-only replay', async () => {
  const solve = recording('R', "R'"), other = { ...solve, id: 'keep-this-solve' };
  await saveSolves([solve, other]);
  const dispatch = jest.spyOn(window, 'dispatchEvent');
  try {
    await draw(solve);
    await click('Delete');
    expect(await readSolves()).toEqual([other]);
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'timer-solve-deleted', detail: solve.id }));
    expect(container.querySelector('dialog')!.open).toBe(false);
    expect(close).toHaveBeenCalledTimes(1);
  } finally { dispatch.mockRestore(); }
});

test('failed deletion keeps replay open with an error and allows retrying', async () => {
  const solve = recording('R', "R'");
  await saveSolves([solve]);
  const open = jest.spyOn(indexedDB, 'open').mockImplementation(() => { throw new Error('Storage blocked'); });
  try {
    await draw(solve);
    await click('Delete');
    expect(container.querySelector('[role="alert"]')!.textContent).toBe('Storage blocked');
    expect(container.querySelector('dialog')!.open).toBe(true);
    expect(close).not.toHaveBeenCalled();
  } finally { open.mockRestore(); }
  expect((await readSolves()).map(saved => ({ ...saved, analysis: undefined, cfop: undefined })))
    .toEqual([{ ...solve, analysis: undefined, cfop: undefined }]);
  await click('Delete');
  expect(await readSolves()).toEqual([]);
  expect(close).toHaveBeenCalledTimes(1);
});

test('playhead advances continuously between moves, pauses, and resumes at the selected speed', async () => {
  const solve = recording('R U', "U' R'");
  solve.moves[1].elapsed = solve.moves[1].hostTime = 1000;
  solve.duration = 1000;
  await draw(solve);
  jest.useFakeTimers();
  const cursor = () => parseFloat((container.querySelector('.solve-trail .trail-tip') as HTMLElement).style.left);
  expect(container.querySelector('[aria-label="Replay cube"]')!.getAttribute('data-playback')).toBe('true');
  await click('Play');
  await act(async () => jest.advanceTimersByTime(160));
  expect(position()).toBe('1');
  expect(cursor()).toBeCloseTo(16);
  await act(async () => jest.advanceTimersByTime(160));
  expect(position()).toBe('1');
  expect(cursor()).toBeCloseTo(32);
  await click('Pause');
  await act(async () => jest.advanceTimersByTime(160));
  expect(cursor()).toBeCloseTo(32);
  const speed = container.querySelector<HTMLSelectElement>('[aria-label="Replay speed"]')!;
  await act(async () => { speed.value = '2'; speed.dispatchEvent(new Event('change', { bubbles: true })); });
  await click('Play');
  await act(async () => jest.advanceTimersByTime(160));
  expect(cursor()).toBeCloseTo(64);
  await act(async () => jest.advanceTimersByTime(192));
  expect(cursor()).toBe(100);
  expect(position()).toBe('2');
  expect(container.querySelector('.btn-primary')!.textContent).toBe('Play');
});

test('continuous timeline input scrubs in both directions and pauses playback', async () => {
  const solve = recording('R U', "U' R'");
  solve.moves[1].elapsed = 1000; solve.duration = 1000;
  await draw(solve);
  await click('Play');
  const slider = container.querySelector<HTMLInputElement>('.trail-seek')!;
  await act(async () => fireEvent.input(slider, { target: { value: '800' } }));
  expect(position()).toBe('1');
  expect(container.querySelector('.btn-primary')!.textContent).toBe('Play');
  expect(container.querySelector<HTMLElement>('.trail-tip')!.style.left).toBe('80%');
  await act(async () => fireEvent.input(slider, { target: { value: '200' } }));
  expect(container.querySelector<HTMLElement>('.trail-tip')!.style.left).toBe('20%');
  expect(slider.getAttribute('aria-valuetext')).toContain('0.200 seconds');
});

test('device-fit playback uses calibrated timing and reaches the final cube state at the solve duration', async () => {
  const solve = recording('R U F', "F' U' R'");
  solve.duration = 1000;
  solve.timingBasis = 'device-fit';
  solve.moves.forEach((move, index) => {
    move.elapsed = move.hostTime = move.localTimestamp = index * 600;
    move.cubeTimestamp = 1000 + index * 100;
  });
  await draw(solve);
  await click('Next move');
  await click('Next move');
  expect((container.querySelector('.solve-trail .trail-tip') as HTMLElement).style.left).toBe('50%');
  await click('Previous move');
  jest.useFakeTimers();
  await click('Play');
  await act(async () => jest.advanceTimersByTime(1008));
  expect(position()).toBe('3');
  expect(facelets()).toBe(cube.facelets(cube.solved()));
  expect((container.querySelector('.solve-trail .trail-tip') as HTMLElement).style.left).toBe('100%');
});

test('single moves stay highlighted when stepping, seeking and playing across solve steps', async () => {
  await draw(recording(scramble, "D' B U'", 'incomplete'));
  const buttons = container.querySelectorAll<HTMLButtonElement>('.move-timeline button');
  const current = () => Array.from(container.querySelectorAll('.move-timeline .current')).map(button => button.textContent);
  expect(current()).toEqual(["D'"]);
  await click('Next move');
  expect(current()).toEqual(["D'"]);
  expect(buttons[0].getAttribute('aria-current')).toBe('step');
  await click('Next move');
  expect(current()).toEqual(['B']);
  expect(buttons[0].hasAttribute('aria-current')).toBe(false);
  await click('Previous move');
  expect(current()).toEqual(["D'"]);
  await act(async () => buttons[2].click());
  expect(current()).toEqual(["U'"]);
  const slider = container.querySelector('[aria-label="Replay move"]')!;
  await act(async () => {
    slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  });
  expect(position()).toBe('0');
  expect(current()).toEqual(["D'"]);
  jest.useFakeTimers();
  await click('Play');
  await act(async () => jest.advanceTimersByTime(20));
  expect(current()).toEqual(["D'"]);
  await act(async () => jest.advanceTimersByTime(100));
  expect(current()).toEqual(['B']);
  await act(async () => jest.advanceTimersByTime(100));
  expect(current()).toEqual(["U'"]);
  expect(container.querySelector('.move-timeline .partial')).toBeNull();
});
