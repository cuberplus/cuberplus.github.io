import { formatSeconds } from '../../shared/display';
import type { Snapshot } from './snapshot';
import { solveTime, type Solve } from '../../timer/src/Core/engine';

type Summary = Pick<Snapshot, 'kind' | 'time'> & { rows: readonly Pick<Snapshot['rows'][number], 'time' | 'trimmed' | 'penalty'>[] };
export function snapshotText(snapshot: Summary, precision: 2 | 3): string {
  const time = (value: number | 'DNF') => value === 'DNF' ? value : formatSeconds(value, precision);
  const label = snapshot.kind === 'average' ? `Ao${snapshot.rows.length}` : snapshot.kind === 'solve' ? 'Solve' : `${snapshot.rows.length} solves`;
  const heading = `CuberPlus ${label}: ${time(snapshot.time)}`;
  const times = snapshot.rows.map(row => {
    const value = `${time(row.time)}${row.penalty ? '+' : ''}`;
    return row.trimmed ? `(${value})` : value;
  });
  let shown = times.length;
  while (shown > 0) {
    const result = `${heading}\n${times.slice(0, shown).join('\n')}${shown < times.length ? `\n... (${times.length - shown} more solves)` : ''}\nhttps://cuberplus.com`;
    if (result.length <= 1800) return result;
    shown--;
  }
  return `${heading}\nhttps://cuberplus.com`;
}

export async function singleText(solve: Solve, precision: 2 | 3): Promise<string> {
  const time = solve.status === 'complete' ? solveTime(solve) / 1000 : 'DNF';
  let steps: { name: string; seconds: number }[] | undefined = solve.imported?.steps.map(step => ({ name: step.name, seconds: step.time }));
  if (!steps) {
    const [{ loadCube }, { analyzeCFOP, cfopTiming, CFOP_STEPS }] = await Promise.all([
      import('../../timer/src/Core/puzzle'), import('../../timer/src/Analysis/cfop'),
    ]);
    const { ends } = analyzeCFOP(solve, await loadCube());
    steps = CFOP_STEPS.map((name, i) => ({ name, seconds: ends[i] === undefined ? NaN : cfopTiming(solve, ends, i).time / 1000 }));
  }
  const lines = [
    `CuberPlus Solve: ${time === 'DNF' ? time : formatSeconds(time, precision)}${solve.status === 'complete' && solve.penalty ? '+' : ''}`,
    ...(solve.inspection === undefined ? [] : [`Inspection: ${formatSeconds(solve.inspection / 1000, precision)}`]),
    ...steps.map(step => `${step.name}: ${Number.isFinite(step.seconds) ? formatSeconds(step.seconds, precision) : '--'}`),
    'https://cuberplus.com',
  ];
  return lines.join('\n');
}
