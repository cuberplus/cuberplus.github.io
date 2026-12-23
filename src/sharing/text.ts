import { formatSeconds } from '../../shared/display';
import type { Snapshot } from './snapshot';
import { solveTime, type Solve } from '../../timer/src/Core/engine';

type Summary = Pick<Snapshot, 'kind' | 'time'> & { rows: readonly Pick<Snapshot['rows'][number], 'time' | 'trimmed' | 'penalty'>[] };
export function snapshotText(snapshot: Summary, precision: 2 | 3): string {
  const time = (value: number | 'DNF') => value === 'DNF' ? value : formatSeconds(value, precision);
  const label = snapshot.kind === 'average' ? `Ao${snapshot.rows.length}` : snapshot.kind === 'solve' ? 'Solve' : `${snapshot.rows.length} solves`;
  const heading = `CuberPlus ${label}: ${time(snapshot.time)}\nhttps://cuberplus.com`;
  const times = snapshot.rows.map(row => {
    const value = `${time(row.time)}${row.penalty ? '+' : ''}`;
    return row.trimmed ? `(${value})` : value;
  });
  let shown = times.length;
  while (shown > 0) {
    const result = `${heading}\n${times.slice(0, shown).join(', ')}${shown < times.length ? `, ... (${times.length - shown} more solves)` : ''}`;
    if (result.length <= 1800) return result;
    shown--;
  }
  return heading;
}

export function singleText(solve: Solve, precision: 2 | 3): string {
  const time = solve.status === 'complete' ? solveTime(solve) / 1000 : 'DNF';
  return snapshotText({ kind: 'solve', time, rows: [{ time, trimmed: null, penalty: (solve.penalty ?? 0) / 1000 }] }, precision);
}
