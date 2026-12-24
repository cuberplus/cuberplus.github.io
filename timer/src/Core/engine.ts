import type { KPattern } from 'cubing/kpuzzle';
import { Cube, inverse, isMove, movesOf, sameAxis, simplifyMoves } from './puzzle';
import { APP_VERSION } from '../../../shared/config/version';
import type { Solve as AnalyzedSolve } from '../../../smartcubeanalyzer/src/Models/Types';

export type Phase = 'disconnected' | 'synchronizing' | 'scrambling' | 'ready' | 'solving' | 'finished' | 'recovery' | 'recovering';
export interface Turn {
  move: string; hostTime: number; serial?: number;
  localTimestamp: number | null; cubeTimestamp: number | null;
}
export interface RecordedTurn extends Turn { elapsed: number }
type DiagnosticEvent = ({ type: 'MOVE' } & Turn) | { type: 'FACELETS'; facelets: string; serial?: number };
export type PenaltyReason = 'over-turn' | 'inspection' | 'Under-inspected' | 'manual';
export interface Solve {
  version: 1; appVersion?: string; id: string; session: string; createdAt: string; device: string;
  scramble: string; startFacelets: string; duration: number;
  inspection?: number;
  fluency?: number;
  fluencyVersion?: number;
  penalty?: number;
  penaltyReason?: string;
  dnfReason?: 'solve interrupted' | 'solve aborted' | 'inspection' | 'manual';
  status: 'active' | 'complete' | 'incomplete';
  reason: string; timingBasis: 'host' | 'device-fit';
  moves: RecordedTurn[];
  revision?: string;
  summary?: { turns: number; end: number; imported?: boolean; recorded?: boolean; csvCompatible?: boolean; exportId?: string; csvCross?: number | null; data?: Pick<AnalyzedSolve, 'source' | 'rawSource' | 'rawSourceId' | 'method' | 'crossColor' | 'isFullStep' | 'isCorrupt' | 'inspectionTime' | 'firstF2LPair'> };
  imported?: Omit<AnalyzedSolve, 'date' | 'endDate'> & { date: string; endDate?: string };
  crossOverride?: number;
  analysis?: { version: number; key: string; data: NonNullable<Solve['imported']> };
  cfop?: { version: 1; key: string; cross: number | null; ends: number[]; cases: string[]; pairs: (number | null)[] };
}

export const solveTime = (solve: Solve): number => solve.duration + (solve.status === 'complete' ? solve.penalty ?? 0 : 0);
export const getDnfReason = (solve: Solve): NonNullable<Solve['dnfReason']> =>
  solve.dnfReason ?? (solve.reason === 'Solve aborted by user.' ? 'solve aborted' : 'solve interrupted');
export const getPenaltyReasons = (solve: Solve): string[] => solve.penalty ? (solve.penaltyReason ?? 'over-turn').split(', ') : [];
export function setPenalty(solve: Solve, reason: PenaltyReason, enabled = true): Solve {
  const reasons = new Set(getPenaltyReasons(solve));
  if (enabled) reasons.add(reason); else reasons.delete(reason);
  solve.penalty = reasons.size ? reasons.size * 2000 : undefined;
  solve.penaltyReason = [...reasons].join(', ') || undefined;
  return solve;
}
export const inspectionPenalty = (milliseconds: number): 0 | 2000 | 'DNF' => milliseconds >= 17000 ? 'DNF' : milliseconds >= 15000 ? 2000 : 0;

// GAN and MoYu history windows use circular 8-bit turn counters.
const serialDistance = (next: number, previous: number): number => (next - previous) & 0xff;

export function finalizeTiming(moves: RecordedTurn[]): { duration: number; timingBasis: Solve['timingBasis'] } {
  const host = moves.length ? moves[moves.length - 1].elapsed : 0;
  if (moves.length < 5 || moves.some(m => m.cubeTimestamp === null || m.localTimestamp === null)) return { duration: host, timingBasis: 'host' };
  const first = moves[0];
  const xs = moves.map(m => m.cubeTimestamp! - first.cubeTimestamp!);
  const ys = moves.map(m => m.localTimestamp! - first.localTimestamp!);
  if (xs.some((x, i) => i > 0 && x <= xs[i - 1]) || ys.some((y, i) => i > 0 && y < ys[i - 1])) return { duration: host, timingBasis: 'host' };
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length, meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  const variance = xs.reduce((a, x) => a + (x - meanX) ** 2, 0);
  const slope = xs.reduce((a, x, i) => a + (x - meanX) * (ys[i] - meanY), 0) / variance;
  const residual = Math.sqrt(xs.reduce((a, x, i) => a + (ys[i] - (meanY + slope * (x - meanX))) ** 2, 0) / xs.length);
  if (!Number.isFinite(slope) || slope < 0.8 || slope > 1.2 || residual > 30) return { duration: host, timingBasis: 'host' };
  return { duration: Math.max(0, slope * xs[xs.length - 1]), timingBasis: 'device-fit' };
}

export class TimerEngine {
  phase: Phase = 'disconnected';
  pattern: KPattern;
  visualizationMoves: string[] = [];
  scramble = ''; progress = 0; instructions: string[] = [];
  completed: boolean[] = [];
  message = 'Connect your cube to begin.'; device = ''; session = 'Default';
  active: Solve | null = null; result: Solve | null = null;
  overTurnPenaltyEnabled = true;
  inspectionPenaltyEnabled = false;
  minimumInspection = 0;
  canStart = () => true;
  lastSerial: number | undefined;
  private checkpoints: KPattern[] = []; private partial: string[] = []; private offTrack: string[] = [];
  private guidanceStart = 0;
  private started = 0; private pendingResult = false;
  private finishedAt: number | null = null;
  private inspectionStarted: number | null = null;
  private recentEvents: DiagnosticEvent[] = [];
  constructor(readonly cube: Cube, private readonly record: (solve: Solve) => void, private readonly changed: () => void) {
    this.pattern = cube.solved();
  }
  private setPhase(phase: Phase, message: string): void { this.inspectionStarted = null; this.phase = phase; this.message = message; this.changed(); }
  private remember(event: DiagnosticEvent): boolean {
    const previous = this.recentEvents.at(-1);
    if (event.type === 'FACELETS' && previous?.type === 'FACELETS' &&
        event.serial === previous.serial && event.facelets === previous.facelets) return false;
    this.recentEvents.push(event);
    if (this.recentEvents.length > 40) this.recentEvents.shift();
    return true;
  }
  private diagnose(reason: string, details: { invalidateResult?: boolean; dnfReason?: Solve['dnfReason'] } = {}): void {
    const solve = this.active ?? (this.pendingResult ? this.result : null);
    const received = this.recentEvents.at(-1), expectedFacelets = this.facelets;
    console.warn('[Timer diagnostics] ' + reason, JSON.stringify({
      at: new Date().toISOString(), appVersion: APP_VERSION, device: this.device, phase: this.phase,
      solveId: solve?.id, solveStatus: solve?.status, recordedMoves: solve?.moves.length ?? 0,
      scramble: this.scramble, progress: this.progress, lastSerial: this.lastSerial,
      expectedFacelets, receivedSerial: received?.serial,
      serialDistance: received?.serial !== undefined && this.lastSerial !== undefined ? serialDistance(received.serial, this.lastSerial) : undefined,
      receivedFacelets: received?.type === 'FACELETS' ? received.facelets : undefined,
      faceletsMatch: received?.type === 'FACELETS' ? received.facelets === expectedFacelets : undefined,
      recentEvents: this.recentEvents, ...details,
      action: 'Copy this diagnostic and nearby [Timer Bluetooth] messages. If the physical cube is solved, use Read cube state; recalibrate as solved only after physically solving it.',
    }));
  }
  get facelets(): string { return this.cube.facelets(this.pattern); }
  get recovery(): string[] {
    return simplifyMoves([...this.offTrack].reverse().map(inverse));
  }
  get parallelCorrections(): string[] {
    const block = this.instructions.slice(this.guidanceStart, this.guidanceEnd);
    return this.partial.filter(move => !block.some(expected => expected[0] === move[0])).reverse().map(inverse);
  }
  get nextMove(): string {
    const partial = this.partial[0], expected = this.instructions.slice(this.guidanceStart, this.guidanceEnd).find(move => move[0] === partial?.[0]);
    return this.recovery[0] ?? this.parallelCorrections[0] ?? (partial && expected ? simplifyMoves([inverse(partial), expected])[0] : undefined) ?? this.instructions[this.progress] ?? '';
  }
  get isPartialTurn(): boolean { return this.isPartialMove(this.progress); }
  isPartialMove(index: number): boolean {
    return (this.phase === 'scrambling' || this.phase === 'recovering') && index >= this.guidanceStart && index < this.guidanceEnd &&
      this.partial.some(move => move[0] === this.instructions[index][0]);
  }
  private get guidanceEnd(): number {
    let end = this.guidanceStart;
    while (end < this.instructions.length && sameAxis(this.instructions[this.guidanceStart], this.instructions[end])) end++;
    return end;
  }
  connect(device: string): void {
    this.interrupt('Connection changed.');
    this.device = device; this.pendingResult = false; this.finishedAt = null; this.lastSerial = undefined;
    this.recentEvents = [];
    console.info('[Timer diagnostics] Connected; reading initial state', { appVersion: APP_VERSION, device });
    this.setPhase('synchronizing', 'Reading cube state. If unavailable, physically solve and confirm calibration.');
  }
  synchronize(facelets: string, serial?: number): void {
    const pattern = this.cube.parse(facelets);
    this.interrupt('Cube state was resynchronized.');
    this.pattern = pattern; this.lastSerial = serial; this.pendingResult = false; this.finishedAt = null;
    this.visualizationMoves = [];
    console.info('[Timer diagnostics] State synchronized', { device: this.device, facelets, serial });
    this.setPhase('synchronizing', 'State synchronized. Preparing scramble guidance.');
  }
  prepare(scramble: string, route?: string[]): void {
    const raw = movesOf(scramble);
    if (!raw.length || [...(route ?? []), ...raw].some(move => !isMove(move))) throw new Error('Invalid scramble or route moves.');
    const moves = simplifyMoves(raw), guidance = route === undefined ? moves : simplifyMoves(route);
    if (!moves.length) throw new Error('Invalid scramble or setup moves.');
    if (this.phase === 'disconnected' || this.phase === 'solving') throw new Error('Cannot prepare a scramble in this state.');
    const checkpoints = [this.pattern];
    guidance.forEach(move => checkpoints.push(checkpoints[checkpoints.length - 1].applyMove(move)));
    if (!this.cube.equals(checkpoints.at(-1)!, this.cube.solved().applyAlg(moves.join(' ')))) throw new Error('Route does not reach the scrambled state.');
    this.scramble = moves.join(' '); this.instructions = guidance; this.checkpoints = checkpoints;
    this.progress = 0; this.guidanceStart = 0; this.partial = []; this.offTrack = [];
    this.completed = this.instructions.map(() => false);
    this.setPhase(guidance.length ? 'scrambling' : 'ready', guidance.length ? 'Follow the highlighted scramble move.' : 'Scramble complete. Your next face turn starts the timer.');
    if (!guidance.length) this.inspectionStarted = performance.now();
  }
  prepareRecovery(setup: string[]): void {
    if (!['recovery', 'synchronizing', 'recovering'].includes(this.phase) || this.active) throw new Error('Cannot prepare recovery in this state.');
    if (setup.some(move => !isMove(move))) throw new Error('Invalid recovery moves.');
    const moves = simplifyMoves(setup), checkpoints = [this.pattern];
    moves.forEach(move => checkpoints.push(checkpoints[checkpoints.length - 1].applyMove(move)));
    if (!this.cube.isSolved(checkpoints.at(-1)!)) throw new Error('Recovery moves do not solve the current cube.');
    this.scramble = ''; this.instructions = moves; this.checkpoints = checkpoints;
    this.progress = 0; this.guidanceStart = 0; this.partial = []; this.offTrack = [];
    this.completed = moves.map(() => false); this.pendingResult = false; this.finishedAt = null;
    this.setPhase(this.cube.isSolved(this.pattern) ? 'finished' : 'recovering',
      this.cube.isSolved(this.pattern) ? 'Cube solved. Preparing a new scramble.' : 'Return the cube to solved. Follow these moves or solve it your own way.');
  }
  snapshot(facelets: string, serial?: number): void {
    const isNewEvent = this.remember({ type: 'FACELETS', facelets, serial });
    const snapshot = this.cube.parse(facelets);
    if (this.phase === 'synchronizing') { this.synchronize(facelets, serial); return; }
    // GAN firmware can report snapshot counter 0 at move 255 without a turn.
    const counterQuirk = this.lastSerial === 255 && serial === 0 && facelets === this.facelets;
    if (counterQuirk && isNewEvent) console.info('[Timer diagnostics] Ignored matching GAN boundary snapshot counter', JSON.stringify({
      device: this.device, phase: this.phase, lastSerial: this.lastSerial, receivedSerial: serial,
      faceletsMatch: true, action: 'Kept the recorded move counter; the next turn must still be 0.',
    }));
    // A stale history snapshot must not roll back newer recorded turns.
    const distance = !counterQuirk && serial !== undefined && this.lastSerial !== undefined ? serialDistance(serial, this.lastSerial) : 0;
    if (distance >= 240) {
      console.info('[Timer diagnostics] Ignored stale cube snapshot', { serial, lastSerial: this.lastSerial, distance });
      return;
    }
    if (this.phase === 'scrambling' && this.cube.isSolved(snapshot)) {
      this.pattern = snapshot;
      if (!counterQuirk) this.lastSerial = serial;
      this.visualizationMoves = [];
      this.prepare(this.scramble);
      return;
    }
    if ((this.phase === 'recovery' && this.result?.status === 'incomplete') ||
        (this.phase === 'recovering' && (distance > 0 || facelets !== this.facelets))) {
      this.synchronize(facelets, counterQuirk ? this.lastSerial : serial);
      return;
    }
    if (distance > 0) {
      this.fail('Cube snapshot contains unrecorded turns. Resynchronize before continuing.');
      return;
    }
    if (facelets !== this.facelets) this.fail('Cube state differs from recorded moves. Resynchronize before continuing.');
  }
  turn(turn: Turn): void {
    this.remember({ type: 'MOVE', ...turn });
    if (this.phase === 'ready' && !this.canStart()) return;
    if (!isMove(turn.move)) { this.fail('Unsupported face turn received.'); return; }
    if (this.phase === 'synchronizing') { this.fail('Cube turned before synchronization finished. Read its state again.'); return; }
    if (this.phase === 'disconnected' || this.phase === 'recovery') return;
    if (turn.serial !== undefined && this.lastSerial !== undefined) {
      const distance = serialDistance(turn.serial, this.lastSerial);
      if (distance === 0) return;
      if (distance !== 1) { this.fail('Move counter gap or reset detected. Resynchronize the cube.'); return; }
    }
    this.penalizeExtraTurn(turn);
    if (turn.serial !== undefined) this.lastSerial = turn.serial;
    if (this.phase === 'scrambling') this.pendingResult = false;
    if (this.phase === 'ready') {
      this.finishedAt = null;
      this.started = turn.hostTime;
      this.active = {
        version: 1, appVersion: APP_VERSION, id: crypto.randomUUID(), createdAt: new Date().toISOString(), session: this.session,
        device: this.device, scramble: this.scramble, startFacelets: this.facelets,
        inspection: this.inspectionElapsed(turn.hostTime),
        duration: 0, status: 'active', reason: '', timingBasis: 'host', moves: [],
      };
      const penalty = this.inspectionPenaltyEnabled ? inspectionPenalty(this.active.inspection!) : 0;
      if (penalty === 'DNF') this.active.dnfReason = 'inspection';
      else if (penalty) setPenalty(this.active, 'inspection');
      if (this.active.inspection! < this.minimumInspection * 1000) setPenalty(this.active, 'Under-inspected');
      this.inspectionStarted = null;
      this.phase = 'solving';
      console.info('[Timer diagnostics] Solve started', { solveId: this.active.id, device: this.device, serial: turn.serial, startFacelets: this.active.startFacelets });
    }
    this.pattern = this.pattern.applyMove(turn.move);
    this.visualizationMoves.push(turn.move);
    if (this.phase === 'solving' && this.active) {
      this.active.moves.push({ ...turn, elapsed: Math.max(0, turn.hostTime - this.started) });
      this.active.duration = this.active.moves[this.active.moves.length - 1].elapsed;
      if (this.cube.isSolved(this.pattern)) {
        Object.assign(this.active, finalizeTiming(this.active.moves), { status: this.active.dnfReason === 'inspection' ? 'incomplete' : 'complete' });
        this.result = this.active;
        this.active = null;
        this.phase = 'finished'; this.pendingResult = true; this.finishedAt = turn.hostTime;
        this.message = this.result.dnfReason === 'inspection' ? 'DNF: inspection reached 17 seconds. Your full move timeline is recorded.' : 'Solved! Your full move timeline is recorded.';
        console.info('[Timer diagnostics] Solve finished', { solveId: this.result.id, status: this.result.status, moves: this.result.moves.length, serial: this.lastSerial, duration: this.result.duration, timingBasis: this.result.timingBasis });
        this.record(this.result);
      } else this.record(this.active);
    } else if (this.phase === 'scrambling' || this.phase === 'recovering') this.guide(turn.move, turn.hostTime);
    this.changed();
  }
  // Preparation buffers turns, but their original arrival times still determine the penalty.
  penalizeExtraTurn(turn: Turn): void {
    if (this.finishedAt === null || this.result?.status !== 'complete' || !isMove(turn.move) ||
        ['disconnected', 'synchronizing', 'recovery'].includes(this.phase)) return;
    if (turn.serial !== undefined && this.lastSerial !== undefined && serialDistance(turn.serial, this.lastSerial) !== 1) return;
    const delay = turn.hostTime - this.finishedAt;
    if (delay < 0) return;
    this.finishedAt = null;
    if (delay <= 500 && this.overTurnPenaltyEnabled) {
      setPenalty(this.result, 'over-turn');
      this.record(this.result);
      this.changed();
    }
  }
  private guide(move: string, hostTime: number): void {
    if (this.phase === 'scrambling' && this.cube.isSolved(this.pattern)) {
      this.prepare(this.scramble);
      return;
    }
    const target = this.checkpoints[this.checkpoints.length - 1];
    if (this.cube.equals(this.pattern, target)) {
      this.progress = this.instructions.length; this.partial = []; this.offTrack = [];
      this.completed.fill(true);
      if (this.phase === 'recovering') {
        this.phase = 'finished';
        this.message = 'Cube solved. Preparing a new scramble.';
      } else {
        this.phase = 'ready';
        this.inspectionStarted = hostTime;
        this.message = 'Scramble complete. Your next face turn starts the timer.';
      }
      return;
    }
    const reached = this.checkpoints.findIndex(pattern => this.cube.equals(this.pattern, pattern));
    if (reached >= 0) {
      this.progress = reached;
      this.completed = this.instructions.map((_, i) => i < this.progress);
      this.guidanceStart = this.progress; this.partial = []; this.offTrack = [];
      this.message = 'Follow the highlighted scramble move.';
      return;
    }
    const end = this.guidanceEnd, block = this.instructions.slice(this.guidanceStart, end);
    const completed = block.filter((_, i) => this.completed[this.guidanceStart + i]);
    const checkpoint = this.checkpoints[this.guidanceStart].applyAlg(completed.join(' '));
    const partialCheckpoint = checkpoint.applyAlg(this.partial.join(' '));
    if (this.offTrack.length) {
      this.offTrack = this.cube.equals(this.pattern, partialCheckpoint) ? [] : simplifyMoves([...this.offTrack, move]);
      this.message = this.offTrack.length ? 'Wrong turn. Follow correction moves back to the checkpoint.' : 'Follow the highlighted move.';
      return;
    }
    const observed = simplifyMoves([...completed, ...this.partial, move]);
    // Only the current commuting block can be reordered, never a later noncommuting step.
    if (observed.every(turn => block.some(expected => turn[0] === expected[0]) || this.partial.length > 0 && sameAxis(turn, block[0]))) {
      block.forEach((expected, i) => { this.completed[this.guidanceStart + i] = observed.includes(expected); });
      this.partial = observed.filter(turn => !block.includes(turn));
      this.progress = this.guidanceStart;
      while (this.completed[this.progress]) this.progress++;
      if (this.progress === end && !this.partial.length) this.guidanceStart = end;
    } else this.offTrack = [move];
    this.message = this.recovery.length ? 'Wrong turn. Follow correction moves back to the checkpoint.' : 'Follow the highlighted move.';
  }
  interrupt(reason: string, dnfReason: NonNullable<Solve['dnfReason']> = 'solve interrupted'): void {
    if (!this.active) return;
    this.diagnose('Solve marked incomplete: ' + reason, { dnfReason });
    Object.assign(this.active, { status: 'incomplete', reason, dnfReason: this.active.dnfReason ?? dnfReason });
    this.result = this.active;
    this.record(this.active);
    this.active = null;
  }
  fail(reason: string, invalidateResult = true, dnfReason: NonNullable<Solve['dnfReason']> = 'solve interrupted'): void {
    this.diagnose(reason, { invalidateResult, dnfReason });
    this.finishedAt = null;
    if (invalidateResult && this.pendingResult && this.result?.status === 'complete') {
      Object.assign(this.result, { status: 'incomplete', reason, dnfReason });
      this.record(this.result);
    }
    this.interrupt(reason, dnfReason);
    this.setPhase('recovery', reason);
  }
  disconnect(): void {
    this.finishedAt = null;
    this.interrupt('Cube disconnected during the solve.');
    this.setPhase('disconnected', 'Cube disconnected. Connect and synchronize to continue.');
  }
  elapsed(now: number): number { return this.active ? Math.max(0, now - this.started) : this.result?.duration ?? 0; }
  inspectionElapsed(now: number): number { return this.phase === 'ready' && this.inspectionStarted !== null ? Math.max(0, now - this.inspectionStarted) : 0; }
}
