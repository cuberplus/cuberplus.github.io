import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PageVisible } from '@cuberplus/navigation';
import SmartCubeRecorder from '../../src/explorer/SmartCubeRecorder';
import CubeExplorer from '../../src/explorer/CubeExplorer';
import { cubeConnection, useCubeConnection, type CubeEvent } from '../../shared/cube/connection';

jest.mock('../../shared/cube/connection', () => ({
  useCubeConnection: jest.fn(), cubeConnection: { onEvent: jest.fn(), setPracticing: jest.fn() },
}));
jest.mock('../../shared/Components/CubeConnection', () => ({ CubeConnectionMenu: () => null }));
jest.mock('../../src/explorer/AlgorithmImport', () => ({ __esModule: true, default: () => null }));
jest.mock('../../src/explorer/PlaybackControls', () => ({ __esModule: true, default: () => null }));
jest.mock('../../src/explorer/createExplorerSolver', () => ({ createExplorerSolver: jest.fn() }));
jest.mock('cubing/twisty', () => ({
  TwistyPlayer: jest.fn(() => Object.assign(document.createElement('div'), {
    contentWrapper: document.createElement('div'), pause: jest.fn(), jumpToStart: jest.fn(), jumpToEnd: jest.fn(),
  })),
}));
let receive: (event: CubeEvent) => void;
const unsubscribe = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useCubeConnection).mockReturnValue({ connection: { deviceName: 'Test cube' }, calibrating: false } as ReturnType<typeof useCubeConnection>);
  jest.mocked(cubeConnection.onEvent).mockImplementation(listener => { receive = listener; return unsubscribe; });
});
afterEach(cleanup);
const turn = (move: string) => act(() => receive({ type: 'MOVE', timestamp: 1, move, face: 1, direction: 0, localTimestamp: 1, cubeTimestamp: null }));
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

test('recording requires a connected cube', () => {
  jest.mocked(useCubeConnection).mockReturnValue({ connection: null, calibrating: false } as ReturnType<typeof useCubeConnection>);
  render(<SmartCubeRecorder record={jest.fn()} />);
  expect(button('Start recording').disabled).toBe(true);
  expect(screen.queryByRole('button', { name: 'Stop recording' })).toBeNull();
});

test('one Start/Stop button streams each turn once and does not append it again when stopping', () => {
  const record = jest.fn();
  render(<SmartCubeRecorder record={record} />);
  turn('F');
  fireEvent.click(button('Start recording'));
  turn('R'); turn('U2'); turn("R'");
  expect(record.mock.calls).toEqual([['R'], ['U2'], ["R'"]]);
  fireEvent.click(button('Stop recording'));
  expect(record).toHaveBeenCalledTimes(3);
  turn('B');
  expect(record).toHaveBeenCalledTimes(3);
  expect(cubeConnection.setPracticing).toHaveBeenNthCalledWith(1, true);
  expect(cubeConnection.setPracticing).toHaveBeenNthCalledWith(2, false);
  fireEvent.click(button('Start recording')); turn('U'); fireEvent.click(button('Stop recording'));
  expect(record).toHaveBeenCalledTimes(4);
  expect(record).toHaveBeenLastCalledWith('U');
});

test('stopping an empty recording leaves existing Moves unchanged', () => {
  const record = jest.fn();
  render(<SmartCubeRecorder record={record} />);
  fireEvent.click(button('Start recording')); fireEvent.click(button('Stop recording'));
  expect(record).not.toHaveBeenCalled();
});

test.each(['disconnect', 'recalibrate', 'leave'])('%s stops recording and keeps already captured turns', reason => {
  const record = jest.fn();
  const view = render(<PageVisible.Provider value={true}><SmartCubeRecorder record={record} /></PageVisible.Provider>);
  fireEvent.click(button('Start recording')); turn('R');
  if (reason === 'leave') view.rerender(<PageVisible.Provider value={false}><SmartCubeRecorder record={record} /></PageVisible.Provider>);
  else act(() => receive(reason === 'disconnect' ? { type: 'DISCONNECT', timestamp: 2 } : { type: 'CALIBRATE', stage: 'start' }));
  expect(record).toHaveBeenCalledWith('R');
  expect(screen.queryByRole('button', { name: 'Stop recording' })).toBeNull();
  turn('U');
  expect(record).toHaveBeenCalledTimes(1);
});

test('unmounting unsubscribes and releases the Timer guard', () => {
  const view = render(<SmartCubeRecorder record={jest.fn()} />);
  fireEvent.click(button('Start recording'));
  view.unmount();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  expect(cubeConnection.setPracticing).toHaveBeenLastCalledWith(false);
});

test('Explorer appends each recording safely after comments and leaves Setup unchanged', async () => {
  render(<CubeExplorer />);
  const moves = screen.getByLabelText('Move notation') as HTMLTextAreaElement;
  const setup = screen.getByLabelText('Setup notation') as HTMLTextAreaElement;
  fireEvent.change(moves, { target: { value: 'F // keep this comment' } });
  fireEvent.change(setup, { target: { value: 'B' } });
  fireEvent.click(button('Start recording')); turn('R'); turn('U');
  expect(moves.value).toBe('F // keep this comment\nR U');
  const player = document.querySelector('.explorer-player > div') as HTMLElement & { jumpToEnd: jest.Mock };
  expect(player.jumpToEnd).toHaveBeenCalled();
  await act(async () => {});
  const followed = player.jumpToEnd.mock.calls.length;
  turn("R'");
  await act(async () => {});
  expect(player.jumpToEnd.mock.calls.length).toBeGreaterThan(followed);
  fireEvent.click(button('Stop recording'));
  expect(moves.value).toBe("F // keep this comment\nR U R'");
  fireEvent.click(button('Start recording')); turn('F2'); fireEvent.click(button('Stop recording'));
  expect(moves.value).toBe("F // keep this comment\nR U R'\nF2");
  expect(setup.value).toBe('B');
  await act(async () => {});
});
