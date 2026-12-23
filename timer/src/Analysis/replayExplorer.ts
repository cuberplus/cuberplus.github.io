import type { Solve } from '../Core/engine';
import { movesOf, type Cube } from '../Core/puzzle';
import { lowercaseWideMoves } from '../../../shared/cube/notation';
import { cfopFrame } from './cfop';

export interface ReplayExplorerStep { name: string; start: number; end: number; case: string; empty: string }
export function replayExplorerURL(solve: Solve, steps: readonly ReplayExplorerStep[], cube: Cube, rotation: string): string {
  const setup = lowercaseWideMoves(movesOf(solve.scramble).join(' '));
  const frame = cfopFrame(cube, rotation);
  const sections = solve.moves.length ? steps.map(step => {
    const moves = solve.moves.slice(step.start, step.end).map(turn => lowercaseWideMoves(frame(turn.move))).join(' ');
    const detail = step.case || (!moves ? step.empty : '');
    const heading = `${step.name}${detail ? ` (${detail})` : ''}`.replace(/[\r\n]/g, ' ');
    return `// ${heading}${moves ? `\n${moves}` : ''}`;
  }) : [];
  const alg = [rotation ? `// Initial rotation\n${rotation}` : '', ...sections].filter(Boolean).join('\n\n');
  return `/explorer/?${new URLSearchParams({ setup, alg })}`;
}
