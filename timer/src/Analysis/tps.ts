import type { Solve } from '../Core/engine';
import type { Cube } from '../Core/puzzle';
import { analyzeCFOP, cfopFrame, cfopTiming, CFOP_STEPS, elapsedAt } from './cfop';
import { analyzeMoveMistakes } from '../../../smartcubeanalyzer/src/Analysis/MoveAnalysis';

export type TPSSample = { time: number; turning: number; overall: number };
export type TPSStage = { name: string; start: number; end: number; from: number; to: number };
export type TPSEvent = { kind: 'pause' | 'mistake'; start: number; end: number; stage: string; label: string };
const mistakeLabels = { singleUndo: 'Single-move undo', sequenceUndo: 'Sequence undo', redundantTurns: 'Redundant turns' };

export function analyzeTPS(solve: Solve, cube: Cube) {
  const times = solve.moves.map((_, i) => elapsedAt(solve, i + 1)), duration = solve.duration;
  if (!times.length || !Number.isFinite(duration) || duration <= 0 ||
      times.some((time, i) => !Number.isFinite(time) || time < 0 || time > duration + 1 || i > 0 && time < times[i - 1])) return null;
  times.forEach((time, i) => { times[i] = Math.min(time, duration); });
  const analysis = analyzeCFOP(solve, cube), stages: TPSStage[] = [];
  if (solve.imported) {
    let start = 0, from = 0;
    for (const step of solve.imported.steps) {
      const end = Math.min(duration, start + Math.max(0, Number.isFinite(step.time) ? step.time * 1000 : 0));
      let to = from;
      while (to < times.length && times[to] <= end) to++;
      stages.push({ name: step.name.replace('Slot', 'Pair'), start, end, from, to });
      start = end; from = to;
    }
    if (start < duration) stages.push({ name: 'Unassigned', start, end: duration, from, to: times.length });
  } else if (analysis.cross !== null) {
    for (let i = 0; i < CFOP_STEPS.length && i <= analysis.ends.length; i++) {
      const { start, end } = cfopTiming(solve, analysis.ends, i);
      stages.push({ name: CFOP_STEPS[i].replace('Slot', 'Pair'), start, end,
        from: analysis.ends[i - 1] ?? 0, to: analysis.ends[i] ?? times.length });
    }
  }
  if (!stages.length) stages.push({ name: 'Unassigned', start: 0, end: duration, from: 0, to: times.length });
  const last = stages.at(-1)!;
  if (last.to < times.length) stages.push({ name: 'Unassigned', start: last.end, end: duration, from: last.to, to: times.length });
  const gaps = times.slice(1).map((time, i) => time - times[i]).filter(gap => gap > 0).sort((a, b) => a - b);
  const median = gaps.length ? (gaps[Math.floor((gaps.length - 1) / 2)] + gaps[Math.floor(gaps.length / 2)]) / 2 : 0;
  const pauseThreshold = Math.max(500, median * 3), events: TPSEvent[] = [];
  for (let i = 1; i < times.length; i++) {
    if (times[i] - times[i - 1] < pauseThreshold) continue;
    const stage = stages.find(step => step.from <= i && i < step.to);
    const boundary = stage && stage.from === i && i > 0;
    events.push({ kind: 'pause', start: times[i - 1], end: times[i], stage: stage?.name ?? 'Unassigned',
      label: !stage || stage.name === 'Unassigned' ? 'Turning pause (stage unavailable)'
        : boundary ? 'Possible recognition/lookahead pause (step boundary)' : 'Possible lockup/hesitation (mid-step)' });
  }
  const frame = cfopFrame(cube, analysis.cross ?? 3);
  for (const stage of stages) {
    const moves = solve.moves.slice(stage.from, stage.to).map(turn => solve.imported ? turn.move : frame(turn.move));
    for (const issue of analyzeMoveMistakes(moves)) {
      events.push({ kind: 'mistake', start: times[stage.from + issue.startIndex], end: times[stage.from + issue.endIndex],
        stage: stage.name, label: `${mistakeLabels[issue.kind]}${issue.auf ? ' (AUF)' : ''}` });
    }
  }
  events.sort((a, b) => a.start - b.start || a.end - b.end);
  const warmup = Math.min(1000, duration), sampleTimes = new Set([0, warmup, duration, ...times]);
  events.filter(event => event.kind === 'pause').forEach(event => sampleTimes.add((event.start + event.end) / 2));
  const interval = Math.max(100, duration / 600);
  for (let time = interval; time < duration; time += interval) sampleTimes.add(time);
  const prefix = [0];
  solve.moves.forEach(turn => prefix.push(prefix.at(-1)! + (turn.move.includes('2') ? 2 : 1)));
  const warmupEnd = times.findIndex(time => time > warmup);
  const initialAverage = prefix[warmupEnd < 0 ? times.length : warmupEnd] * 1000 / warmup;
  const groups: { time: number; turns: number }[] = [];
  times.forEach((time, i) => {
    const previous = groups.at(-1), turns = prefix[i + 1] - prefix[i];
    if (previous?.time === time) previous.turns += turns;
    else groups.push({ time, turns });
  });
  const intervals = groups.flatMap((group, i) => {
    const start = groups[i - 1]?.time ?? 0, gap = group.time - start;
    return gap > 0 ? [{ start, end: group.time, gap, turns: group.turns, burst: -1 }] : [];
  });
  const bursts: { start: number; end: number }[] = [], totals = [0];
  intervals.forEach((part, i) => {
    totals.push(totals.at(-1)! + part.turns);
    if (part.gap >= pauseThreshold) return;
    if (!i || intervals[i - 1].burst < 0) bursts.push({ start: part.start, end: part.end });
    part.burst = bursts.length - 1;
    bursts[part.burst].end = part.end;
  });
  const turnsAt = (time: number) => {
    let from = 0, to = intervals.length;
    while (from < to) {
      const middle = Math.floor((from + to) / 2);
      if (intervals[middle].end <= time) from = middle + 1;
      else to = middle;
    }
    const part = intervals[from];
    return totals[from] + (part ? part.turns * (time - part.start) / part.gap : 0);
  };
  const estimate = (time: number, index: number) => {
    const part = intervals[index], burst = part && bursts[part.burst];
    if (!burst) return 0;
    const window = Math.min(650, burst.end - burst.start);
    // Keep a full smoothing window where possible, shifting it inward at burst boundaries.
    const start = Math.max(burst.start, Math.min(time - window / 2, burst.end - window));
    return Math.max(0, (turnsAt(start + window) - turnsAt(start)) * 1000 / window);
  };
  let segment = 0, right = 0;
  const samples: TPSSample[] = [];
  for (const time of [...sampleTimes].sort((a, b) => a - b)) {
    const previous = segment;
    while (right < times.length && times[right] <= time) right++;
    while (segment + 1 < intervals.length && time >= intervals[segment].end) segment++;
    const current = intervals[segment];
    const turning = current && time >= current.start && (time < current.end || time === duration && time === current.end) ? estimate(time, segment) : 0;
    const overall = time <= warmup ? initialAverage : prefix[right] * 1000 / time;
    const boundary = previous !== segment && (intervals[previous].burst < 0) !== (current.burst < 0);
    // Duplicate boundary samples keep the smooth execution curve from ramping into pauses.
    if (boundary || current?.end === time && time < duration && current.burst >= 0)
      samples.push({ time, turning: estimate(time, previous), overall });
    samples.push({ time, turning, overall });
  }
  return { samples, stages: stages.map(stage => {
    const turns = prefix[stage.to] - prefix[stage.from], time = stage.end - stage.start;
    return { ...stage, turns, tps: time > 0 ? turns * 1000 / time : null };
  }), events, pauseThreshold, duration, turns: prefix.at(-1)! };
}
