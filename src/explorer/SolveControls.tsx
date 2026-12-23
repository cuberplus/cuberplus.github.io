import { useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { PageVisible } from '@cuberplus/navigation';
import { InfoTip } from '../../shared/Components/InfoTip';
import { createExplorerSolver } from './createExplorerSolver';
import { solveSteps, type CrossColor, type ExplorerSnapshot, type ExplorerSolution, type ExplorerSolveRequest, type ExplorerSolveResponse, type SolveStep } from './solverTypes';

interface Props {
  disabled: boolean; revision: string;
  snapshot: () => Promise<ExplorerSnapshot>;
  apply: (snapshot: ExplorerSnapshot, solution: ExplorerSolution) => Promise<void>;
}
export default function SolveControls({ disabled, revision, snapshot, apply }: Props) {
  const visible = useContext(PageVisible);
  const stepId = useId();
  const [step, setStep] = useState<SolveStep>('Cross'), [busy, setBusy] = useState(false), [status, setStatus] = useState('');
  const worker = useRef<Worker | null>(null), request = useRef(0);
  const cross = useRef<{ setup: string; moves: string; color: CrossColor } | null>(null);
  const cancel = useCallback(() => {
    request.current++; worker.current?.terminate(); worker.current = null; setBusy(false);
  }, []);
  useEffect(() => { cancel(); return cancel; }, [revision, visible, disabled, cancel]);
  async function solve(step: SolveStep) {
    cancel(); const id = request.current;
    setBusy(true); setStatus(`Searching for an optimal ${step === 'Cube' ? 'cube' : step} solution...`);
    try {
      const [state, { readCustomAlgorithms }] = await Promise.all([snapshot(), import('../database/customAlgorithms')]);
      if (id !== request.current || !visible) return;
      const solver = createExplorerSolver(); worker.current = solver;
      solver.onerror = event => { cancel(); setStatus(`The solver failed: ${event.message || 'Worker could not be loaded.'}`); };
      solver.onmessage = async (event: MessageEvent<ExplorerSolveResponse>) => {
        if (id !== request.current) return;
        cancel();
        if (event.data.type === 'error') { setStatus(event.data.message); return; }
        const solution = event.data.solution;
        if (solution.cross !== undefined) cross.current = { setup: state.setup, moves: state.moves, color: solution.cross };
        if (!solution.algorithm) { setStatus(`${step === 'Cube' ? 'The cube is' : `${step} is`} already solved.`); return; }
        try {
          await apply(state, solution);
          setStatus(solution.qtmOptimal ? 'Added an optimal solution (HTM, then QTM).' :
            'Added an HTM-optimal solution. QTM tie-break refinement reached the search-memory limit.');
        } catch (failure) { setStatus(failure instanceof Error ? failure.message : 'The solution could not be applied.'); }
      };
      const custom = readCustomAlgorithms();
      const previous = cross.current, color = previous && previous.setup === state.setup && state.moves.startsWith(previous.moves) ? previous.color : undefined;
      solver.postMessage({ setup: `${state.setup}\n${state.moves}`, step,
        ...(color === undefined ? {} : { cross: color }),
        ...(Object.keys(custom).length ? { custom } : {}) } satisfies ExplorerSolveRequest);
    } catch (failure) {
      if (id !== request.current) return;
      cancel(); setStatus(failure instanceof Error ? failure.message : 'The solver could not be started.');
    }
  }
  return <fieldset>
    <legend className="h6 d-flex align-items-center gap-2">Solve
      <InfoTip>Append an HTM-optimal solution after Moves, refining QTM ties. F2L solves the next pair and preserves solved pairs. Steps keep your cross color, or start with the bottom color.</InfoTip>
    </legend>
    <div className="d-flex flex-wrap align-items-center gap-2">
      <button type="button" className="btn btn-primary" disabled={disabled || busy} onClick={() => void solve('Cube')}>Solve the cube</button>
      <label className="visually-hidden" htmlFor={stepId}>Step to solve</label>
      <div className="input-group w-auto flex-nowrap">
        <select className="form-select w-auto" id={stepId} value={step} disabled={busy} onChange={event => setStep(event.target.value as SolveStep)}>
          {solveSteps.map(step => <option key={step}>{step}</option>)}
        </select>
        <button type="button" className="btn btn-outline-primary" disabled={disabled || busy} onClick={() => void solve(step)}>Solve step</button>
      </div>
      {busy && <button type="button" className="btn btn-outline-secondary" onClick={() => { cancel(); setStatus('Search canceled.'); }}>Cancel search</button>}
    </div>
    {status && <p role="status" className="small text-secondary mt-2 mb-0">{status}</p>}
  </fieldset>;
}
