import { calculateMovingAverage, calculateMovingStdDev } from '../Helpers/MathHelpers';
import { analyzeMoveMistakes, coreMovesCount, typicalCaseMoves } from './MoveAnalysis';
import { consolidateMoves, countMovesExcludingRotations, getAufMovesForSolve, tokenizeMoves } from '../Data/CsvParser';
import { Solve, StepName } from '../Models/Types';
import { memoize } from '../Helpers/memoize';
import lastLayerMoves from '../../../shared/config/last-layer-moves.json';
import { cachedStepCount, visitAnalysisSteps } from '../../../timer/src/Data/analysisSnapshot';

import { MISTAKES } from '../../../shared/mistakes';
export { MISTAKES } from '../../../shared/mistakes';
export type MistakeKind = keyof typeof MISTAKES;
export interface Mistake { kind: MistakeKind; step?: StepName; auf?: boolean; estimatedSeconds?: number; stepCosts?: Partial<Record<StepName, number>>; }
export interface MistakeSummary { sampleCount: number; windowSize: number; counts: (Mistake & { count: number })[]; }
export const mistakeKey = ({ kind, step, auf }: Mistake) => `${kind}:${step ?? ''}:${auf ? 'auf' : ''}`;
export const mistakeLabel = ({ kind, step, auf }: Mistake) => kind === 'slowStep' ? `Unusually slow ${step}` : `${step ? `${step}${auf ? ' AUF' : ''}: ` : ''}${step && kind.startsWith('extraLook') ? 'Extra Look' : MISTAKES[kind].label}`;
export function rankedMistakes(solve: Solve): Mistake[] {
    const reasons = solve.mistakes ?? [], costs = reasons.some(m => m.estimatedSeconds === undefined) ? markMistakes([{ ...solve, mistakeContext: undefined }], 5)[0].mistakes : reasons;
    return reasons.map(mistake => ({ ...mistake, estimatedSeconds: mistake.estimatedSeconds ?? costs?.find(cost => mistakeKey(cost) === mistakeKey(mistake))?.estimatedSeconds ?? 0 }))
        .sort((a, b) => b.estimatedSeconds - a.estimatedSeconds);
}
const PAIRS = new Set([StepName.F2L_1, StepName.F2L_2, StepName.F2L_3, StepName.F2L_4]);
const LAST_LAYER = new Set([StepName.OLL, StepName.PLL, StepName.EOLL, StepName.COLL, StepName.EPLL, StepName.CPLL, StepName.CMLL, StepName.ZBLL]);
const turningPace = (step: Solve['steps'][number], core: number, extraLook = 0, auf = false) => {
    const aufTurns = LAST_LAYER.has(step.name) ? Math.max(0, countMovesExcludingRotations(consolidateMoves(step.moves)) - core) : 0;
    const aufTime = LAST_LAYER.has(step.name) ? step.preAufTime + step.postAufTime : 0;
    return Math.max(0, auf ? aufTime : step.executionTime - extraLook - aufTime) / Math.max(1, auf ? aufTurns : step.turns - aufTurns);
};
const factsForFace = memoize((face: string) => memoize((moves: string) => {
    const tokens = tokenizeMoves(consolidateMoves(moves)), auf = new Set([face, `${face}'`]);
    return { core: coreMovesCount(tokens, auf), issues: analyzeMoveMistakes(tokens, auf) };
}));
const moveFacts = (moves: string, auf: Set<string>) => factsForFace(String(auf.values().next().value))(moves);
const multiply = Math.imul, gapBuffer = new Float64Array(1), gapBits = new Uint32Array(gapBuffer.buffer);
let latest: { context: string; reasons: Pick<Solve, 'mistakes' | 'isMistake'>[]; partial?: boolean } | undefined;
const moveHash = memoize((moves: string): number => {
    let hash = 2166136261;
    for (let i = 0; i < moves.length; i++) hash = multiply(hash ^ moves.charCodeAt(i), 16777619);
    return hash;
});
const gapHash = (gaps: number[] = []) => gaps.reduce((hash, gap) => { gapBuffer[0] = gap; return multiply(multiply(hash ^ gapBits[0], 16777619) ^ gapBits[1], 16777619); }, 2166136261);
type PauseHistory = { sum: number; squares: number; samples: number[]; count: number };
type PauseData = { costs: Float64Array; offsets: Uint32Array };
const pauseCache = new WeakMap<Solve[], Map<number, { selected?: ReadonlySet<string>; data: PauseData }>>(), pauseOrders = new WeakMap<Solve[], number[]>();
function pauseCosts(solves: Solve[], windowSize: number, selected?: ReadonlySet<string>, prepared = false): PauseData {
    const entries = prepared ? pauseCache.get(solves) ?? new Map<number, { selected?: ReadonlySet<string>; data: PauseData }>() : undefined, previous = entries?.get(windowSize);
    if (previous && previous.selected?.size === selected?.size && (!selected || Array.from(selected).every(id => previous.selected?.has(id)))) return previous.data;
    const offsets = new Uint32Array(solves.length + 1);
    solves.forEach((solve, i) => { offsets[i + 1] = offsets[i] + (!selected || selected.has(solve.id) ? (prepared ? cachedStepCount(solve) : undefined) ?? solve.steps.length : 0); });
    const costs = new Float64Array(offsets[solves.length] * 3);
    const histories = new Map<Solve['method'], Map<StepName, PauseHistory[]>>(), limit = Math.max(5, Number.isFinite(windowSize) ? Math.floor(windowSize) : 5);
    const order = prepared && pauseOrders.get(solves) || solves.map((_, index) => index).sort((a, b) => solves[a].date.getTime() - solves[b].date.getTime() || solves[a].id.localeCompare(solves[b].id));
    if (prepared) pauseOrders.set(solves, order);
    for (const index of order) {
        const solve = solves[index], score = !selected || selected.has(solve.id);
        let method = histories.get(solve.method); if (!method) { method = new Map(); histories.set(solve.method, method); }
        const pending = new Map<PauseHistory, number>();
        visitAnalysisSteps(solve, (name, _case, _moves, _time, stepIndex, recognition, gap, auf) => {
            let metrics = method.get(name); if (!metrics) { metrics = []; method.set(name, metrics); }
            for (let metric = 0; metric < 3; metric++) {
                const value = metric === 0 ? recognition : metric === 1 ? gap : auf; if (!Number.isFinite(value)) continue;
                const history = metrics[metric] ??= { sum: 0, squares: 0, samples: [], count: 0 };
                if (score && history.count >= 5) {
                    const count = Math.min(limit, history.count), mean = history.sum / count;
                    const threshold = mean + (metric === 1 ? 3 : 2) * Math.sqrt(Math.max(0, (history.squares - history.sum * mean) / (count - 1)));
                    const step = solve.steps[stepIndex], raw = metric === 1 ? step.turnGaps ?? [] : [value];
                    costs[(offsets[index] + stepIndex) * 3 + metric] = raw.reduce((loss, value) => loss + (Number.isFinite(value) && value >= 0 && (metric !== 1 || value <= step.executionTime) && value > threshold + 8 * Number.EPSILON * Math.max(1, threshold) ? value - mean : 0), 0);
                }
                if (!pending.has(history)) pending.set(history, value);
            }
        }, prepared);
        // Score every step before learning from this solve, including duplicate step records.
        for (const [history, value] of pending) {
            const index = history.count++ % limit, expired = history.samples[index] ?? 0; history.samples[index] = value;
            history.sum += value - expired; history.squares += value * value - expired * expired;
        }
    }
    const data = { costs, offsets };
    if (entries) { if (entries.size >= 3) entries.delete(entries.keys().next().value!); entries.set(windowSize, { selected, data }); pauseCache.set(solves, entries); }
    return data;
}

export function getMistakeMap(values: number[], windowSize: number): boolean[] {
    const average = calculateMovingAverage(values, windowSize), stdDev = calculateMovingStdDev(values, windowSize);
    return values.map((value, i) => value > average[Math.max(0, i - windowSize)] + 3 * stdDev[Math.max(0, i - windowSize)]);
}

const fingerprints = new WeakMap<Solve[], { valid: Solve[]; hash: number }>();
const baselines = new WeakMap<Solve[], { thresholds: Map<string, number>; stepTimes: Map<StepName, number[]>; times: number[] }>();
export function markMistakes(solves: Solve[], windowSize: number, prepared = false, selected?: ReadonlySet<string>): Solve[] {
    if (!prepared) fingerprints.delete(solves);
    const fingerprint = prepared ? fingerprints.get(solves) : undefined, valid = fingerprint?.valid ?? solves.filter(s => !s.isCorrupt && !s.dnf);
    // Only freshly worker-analyzed, unchanged datasets may bypass content hashing.
    const preparedContext = (selected ? valid.find(solve => selected.has(solve.id)) : valid[0])?.mistakeContext;
    if (prepared && preparedContext?.startsWith(`8:${windowSize}:`) && valid.every(s => selected && !selected.has(s.id) || s.mistakeContext === preparedContext && s.mistakes)) {
        fingerprints.set(solves, { valid, hash: Number(preparedContext.split(':').at(-1)) }); return solves;
    }
    let hash = fingerprint?.hash ?? 2166136261;
    if (!fingerprint) for (const solve of valid) {
        const key = `${solve.id}:${solve.time}:${solve.method}:${solve.source}:${solve.date.getTime()}:${solve.crossColor}:${solve.executionTime}:${solve.turns}:${JSON.stringify(solve.pairChoices)}:${solve.steps.map(s => `${s.name},${s.case},${s.time},${s.turns},${s.recognitionTime},${s.executionTime},${s.preAufTime},${s.postAufTime},${gapHash(s.turnGaps)},${moveHash(s.moves)}`).join(';')}`;
        for (let i = 0; i < key.length; i++) hash = multiply(hash ^ key.charCodeAt(i), 16777619);
    }
    if (prepared) fingerprints.set(solves, { valid, hash });
    const context = `8:${windowSize}:${hash}`;
    if (valid.every(solve => solve.mistakeContext === context && solve.mistakes)) return solves;
    if (!selected && latest?.context === context && !latest.partial) {
        valid.forEach((solve, i) => Object.assign(solve, latest!.reasons[i], { mistakeContext: context })); return solves;
    }
    const pauses = pauseCosts(valid, windowSize, selected, prepared);
    let baseline = prepared ? baselines.get(valid) : undefined;
    if (!baseline) {
    const examples = new Map<string, number[]>();
    const stepTimes = new Map<StepName, number[]>();
    for (const [i, solve] of valid.entries()) {
        const seen = new Set<StepName>();
        visitAnalysisSteps(solve, (name, caseName, moves, time) => {
            if (!seen.has(name)) {
                if (!stepTimes.has(name)) stepTimes.set(name, new Array<number>(valid.length).fill(0));
                stepTimes.get(name)![i] = time ?? 0; seen.add(name);
            }
            if ((name !== StepName.OLL && name !== StepName.PLL) || !caseName || caseName === 'Solved' || !moves) return;
            const key = `${solve.method}:${name}:${caseName}`;
            if (!examples.has(key)) examples.set(key, []);
            examples.get(key)!.push(moveFacts(moves, getAufMovesForSolve(solve)).core);
        }, prepared);
    }
    const thresholds = new Map<string, number>();
    examples.forEach((values, key) => { if (values.length >= 5) thresholds.set(key, typicalCaseMoves(values.sort((a, b) => a - b)) + 2); });
    baseline = { thresholds, stepTimes, times: valid.map(s => s.time) }; if (prepared) baselines.set(valid, baseline);
    }
    const { thresholds, stepTimes, times } = baseline, slowSolves = getMistakeMap(times, windowSize);
    const average = calculateMovingAverage(times, windowSize);
    const slowSteps = Array.from(stepTimes, ([actualStep, times]) => ({ actualStep, step: PAIRS.has(actualStep) ? StepName.F2L : actualStep, times, average: calculateMovingAverage(times, windowSize), map: getMistakeMap(times, windowSize) }));
    valid.forEach((solve, i) => {
        if (selected && !selected.has(solve.id)) return;
        const reasons = new Map<string, Mistake>();
        const add = (kind: MistakeKind, step?: StepName, auf?: boolean, cost?: number, actualStep = step) => {
            const mistake = { kind, step, auf, estimatedSeconds: Math.min(solve.time, Math.max(0, cost ?? 0)) };
            const key = mistakeKey(mistake), previous = reasons.get(key);
            const stepCosts = { ...previous?.stepCosts };
            if (actualStep) stepCosts[actualStep] = (stepCosts[actualStep] ?? 0) + mistake.estimatedSeconds;
            reasons.set(key, { ...mistake, stepCosts, estimatedSeconds: Math.min(solve.time, (previous?.estimatedSeconds ?? 0) + mistake.estimatedSeconds) });
        };
        if (slowSolves[i]) add('slowSolve', undefined, undefined, solve.time - (average[Math.max(0, i - windowSize)] ?? solve.time));
        slowSteps.forEach(({ actualStep, step, map, times, average }) => { if (map[i]) add('slowStep', step, undefined, times[i] - (average[Math.max(0, i - windowSize)] ?? times[i]), actualStep); });
        const auf = getAufMovesForSolve(solve);
        for (const choice of solve.pairChoices ?? []) { const step = solve.steps.findIndex(s => s.name === choice.step), current = solve.steps[step]; add('f2lChoice', choice.step, false, current ? Math.min(current.executionTime, choice.wastedMoves * turningPace(current, 0, pauses.costs[(pauses.offsets[i] + step) * 3 + 1])) : 0); }
        for (const [stepIndex, current] of solve.steps.entries()) {
            const { name, turns, moves, case: caseName, executionTime } = current, offset = (pauses.offsets[i] + stepIndex) * 3;
            const recognitionLoss = pauses.costs[offset], extraLook = pauses.costs[offset + 1], aufLoss = pauses.costs[offset + 2];
            const pair = PAIRS.has(name), ll = LAST_LAYER.has(name), extraLookKind = pair || name === StepName.F2L ? 'extraLookF2l' : name === StepName.Cross ? 'extraLookCross' : name === StepName.OLL ? 'extraLookOll' : name === StepName.PLL ? 'extraLookPll' : undefined;
            const facts = moveFacts(moves, auf), turnTime = turningPace(current, facts.core, extraLook);
            const recognitionKind = pair ? 'f2lPause' : name === StepName.OLL ? 'ollRecognition' : name === StepName.PLL ? 'pllRecognition' : undefined;
            if (recognitionKind && recognitionLoss > 0) add(recognitionKind, undefined, undefined, recognitionLoss, name);
            if (extraLookKind && extraLook > 0) add(extraLookKind, name, false, Math.min(executionTime, extraLook));
            if (name === StepName.Cross && Number.isFinite(turns) && turns > 8) add('crossMoves', undefined, undefined, (turns - 8) * turnTime, name);
            if (pair && Number.isFinite(turns) && turns > 12) add('f2lMoves', undefined, undefined, (turns - 12) * turnTime, name);
            const baseline = thresholds.get(`${solve.method}:${name}:${caseName}`), fallback = solve.method === 'CFOP' ? lastLayerMoves[`${name}-${caseName}` as keyof typeof lastLayerMoves] : undefined;
            const expected = baseline !== undefined ? baseline - 2 : fallback, undone = facts.issues.filter(issue => !issue.auf && issue.kind === 'sequenceUndo' && issue.wastedMoves >= 6).reduce((sum, issue) => sum + issue.wastedMoves, 0);
            const incorrect = (name === StepName.OLL || name === StepName.PLL) && caseName !== 'Solved' && (undone > 0 || expected !== undefined && facts.core > expected + 2);
            if (incorrect) add(name === StepName.OLL ? 'ollMoves' : 'pllMoves', undefined, undefined, Math.min(executionTime, Math.max(undone, facts.core - (expected ?? facts.core)) * turnTime), name);
            if (ll && aufLoss > 0) add('slowAuf', undefined, undefined, aufLoss, name);
            for (const issue of facts.issues) if (!incorrect || issue.auf || issue.kind !== 'sequenceUndo') add(issue.kind, name, ll && issue.auf, Math.min(executionTime, issue.wastedMoves * turningPace(current, facts.core, extraLook, ll && issue.auf)));
        }
        solve.mistakes = Array.from(reasons.values());
        solve.isMistake = reasons.size > 0;
        solve.mistakeContext = context;
    });
    latest = { context, reasons: valid.map(({ mistakes, isMistake }) => ({ mistakes, isMistake })), partial: !!selected }; return solves;
}

export function mistakeWindow(solves: Solve[], windowSize: number): Solve[] {
    const size = Number.isFinite(windowSize) ? Math.max(0, Math.floor(windowSize)) : 0;
    return size ? solves.filter(s => !s.isCorrupt).sort((a, b) => a.date.getTime() - b.date.getTime()).slice(-size) : [];
}
export function summarizeMistakes(solves: Solve[], windowSize: number, disabled: string[] = []): MistakeSummary {
    const recent = mistakeWindow(solves, windowSize);
    const counts = new Map<string, Mistake & { count: number }>();
    (Object.keys(MISTAKES) as MistakeKind[]).filter(kind => !kind.startsWith('extraLook') && !['slowStep', 'singleUndo', 'sequenceUndo', 'redundantTurns'].includes(kind))
        .forEach(kind => counts.set(mistakeKey({ kind }), { kind, count: 0 }));
    for (const solve of recent) {
        const unique = new Map((solve.mistakes ?? []).map(mistake => [mistakeKey(mistake), mistake]));
        unique.forEach(({ kind, step, auf }, key) => counts.set(key, { kind, step, auf, count: (counts.get(key)?.count ?? 0) + 1 }));
    }
    return { sampleCount: recent.length, windowSize: Number.isFinite(windowSize) ? Math.max(0, Math.floor(windowSize)) : 0, counts: Array.from(counts.values()).filter(item => !disabled.includes(item.kind)).sort((a, b) => b.count - a.count) };
}
