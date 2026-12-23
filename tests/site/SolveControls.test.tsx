import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SolveControls from '../../src/explorer/SolveControls';
import { createExplorerSolver } from '../../src/explorer/createExplorerSolver';
import type { ExplorerSnapshot, ExplorerSolveResponse } from '../../src/explorer/solverTypes';

jest.mock('../../src/explorer/createExplorerSolver', () => ({ createExplorerSolver: jest.fn() }));
let worker: Pick<Worker, 'onmessage' | 'onerror' | 'postMessage' | 'terminate'>;
const state: ExplorerSnapshot = { setup: '', moves: 'R', count: 1 };
beforeEach(() => {
  worker = { onmessage: null, onerror: null, postMessage: jest.fn(), terminate: jest.fn() };
  jest.mocked(createExplorerSolver).mockReturnValue(worker as Worker);
});
afterEach(cleanup);
const respond = (data: ExplorerSolveResponse) => act(async () => {
  await worker.onmessage?.call(worker as Worker, new MessageEvent('message', { data }));
});

test.each(['Cube', 'OLL'])('requests an exact %s solution after all moves and applies its result', async step => {
  const apply = jest.fn().mockResolvedValue(undefined);
  render(<SolveControls disabled={false} revision="R" snapshot={async () => state} apply={apply} />);
  if (step === 'OLL') fireEvent.change(screen.getByRole('combobox', { name: 'Step to solve' }), { target: { value: step } });
  fireEvent.click(screen.getByRole('button', { name: step === 'Cube' ? 'Solve the cube' : 'Solve step' }));
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalledWith({ setup: '\nR', step }));
  const solution = { algorithm: "R'", label: 'Example case', qtmOptimal: true };
  await respond({ type: 'result', solution });
  expect(apply).toHaveBeenCalledWith(state, solution);
  expect(screen.getByRole('status').textContent).toContain('optimal solution');
  expect(worker.terminate).toHaveBeenCalled();
});

test('canceling or changing the cube discards late results', async () => {
  const apply = jest.fn().mockResolvedValue(undefined);
  const props = { disabled: false, revision: 'R', snapshot: async () => state, apply };
  const view = render(<SolveControls {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Solve the cube' }));
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: 'Cancel search' }));
  await respond({ type: 'result', solution: { algorithm: "R'", qtmOptimal: true } });
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Solve the cube' }));
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(2));
  view.rerender(<SolveControls {...props} revision="R U" />);
  await respond({ type: 'result', solution: { algorithm: "R'", qtmOptimal: true } });
  expect(apply).not.toHaveBeenCalled();
});

test('an already completed goal does not replace Moves', async () => {
  const apply = jest.fn().mockResolvedValue(undefined);
  render(<SolveControls disabled={false} revision="R" snapshot={async () => state} apply={apply} />);
  fireEvent.click(screen.getByRole('button', { name: 'Solve step' }));
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
  await respond({ type: 'result', solution: { algorithm: '', qtmOptimal: true } });
  expect(apply).not.toHaveBeenCalled();
  expect(screen.getByRole('status').textContent).toBe('Cross is already solved.');
});

test.each(['', 'U'])('cross choice survives continued moves after a result of "%s" and resets for replacement notation', async algorithm => {
  let current = state;
  const apply = jest.fn(async () => { current = { ...current, moves: `${current.moves}\n${algorithm}`, count: 2 }; });
  const props = { disabled: false, revision: current.moves, snapshot: async () => current, apply };
  const view = render(<SolveControls {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Solve step' }));
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
  await respond({ type: 'result', solution: { algorithm, qtmOptimal: true, cross: 0 } });
  current = { ...current, moves: `${current.moves}\nx2`, count: current.count + 1 };
  view.rerender(<SolveControls {...props} revision={current.moves} />);
  fireEvent.click(screen.getByRole('button', { name: 'Solve step' }));
  await waitFor(() => expect(worker.postMessage).toHaveBeenLastCalledWith({ setup: `\n${current.moves}`, step: 'Cross', cross: 0 }));
  current = { ...state, moves: 'L' };
  view.rerender(<SolveControls {...props} revision="L" />);
  fireEvent.click(screen.getByRole('button', { name: 'Solve step' }));
  await waitFor(() => expect(worker.postMessage).toHaveBeenLastCalledWith({ setup: '\nL', step: 'Cross' }));
});
