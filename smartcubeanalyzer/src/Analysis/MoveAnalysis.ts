import { AUF_MOVES, ROTATIONS, countMovesExcludingRotations, getAufMovesForSolve, tokenizeMoves } from "../Data/CsvParser";
import { AufInefficiency, CaseStats, MoveAnalysisResult, RedundantPair, Solve, SolveEfficiency, Step, StepName } from "../Models/Types";
import { memoize } from '../Helpers/memoize';
import { visitExportSteps } from '../../../timer/src/Data/analysisSnapshot';

/**
 * Parses a single move token into its face (including wide-move prefix)
 * and a mod-4 quarter-turn value.
 * Returns null for rotations (x, y, z) or unrecognised tokens.
 */
type ParsedToken = { face: string; quarterTurns: number };

const MOVE_TOKEN_RE = /^([RLUDFBrludfbMESxyz]w?)(2'|3'?|'|2)?$/;
const SUFFIX_QUARTER_TURNS: { [suffix: string]: number } = { "": 1, "'": 3, "2": 2, "2'": 2, "3": 3, "3'": 3 };

/** The move vocabulary is tiny and repeats across every solve, so parsed tokens are memoised. */
const parseMoveToken = memoize((token: string): ParsedToken | null => {
    const m = token.match(MOVE_TOKEN_RE);
    return m ? { face: m[1], quarterTurns: SUFFIX_QUARTER_TURNS[m[2] ?? ""] } : null;
});

export type MoveMistake = { kind: 'singleUndo' | 'sequenceUndo' | 'redundantTurns'; auf: boolean; wastedMoves: number; startIndex: number; endIndex: number };
const mistakeToken = memoize((token: string) => {
    const match = /^([RLUDFBrludfbMES]w?)(\d+)?(')?$/.exec(token);
    const count = Number(match?.[2] ?? 1);
    return match && Number.isFinite(count) ? {
        face: match[1].endsWith('w') ? match[1][0].toLowerCase() : match[1], count,
        turns: (count % 4) * (match[3] ? 3 : 1) % 4,
    } : null;
});
/** Maximal contiguous inverse sequences are one episode; rotations/unknown tokens are barriers. */
export function analyzeMoveMistakes(tokens: string[], auf: Set<string> = AUF_MOVES): MoveMistake[] {
    const moves = tokens.map(mistakeToken);
    const face = auf.values().next().value;
    let prefix = 0, suffix = moves.length - 1;
    while (prefix < moves.length && moves[prefix]?.face === face) prefix++;
    while (suffix >= 0 && moves[suffix]?.face === face) suffix--;
    const inAuf = (left: number, right: number) => right < prefix || left > suffix;
    const inverse = (left: number, right: number) => moves[left] && moves[right] && moves[left].turns > 0
        && moves[left].face === moves[right].face && (moves[left].turns + moves[right].turns) % 4 === 0;
    const issues: MoveMistake[] = [];
    let consumed = -1;
    for (let i = 1; i < moves.length; i++) {
        if (i - 1 <= consumed || !inverse(i - 1, i)) continue;
        let left = i - 1, right = i;
        while (left > consumed + 1 && right + 1 < moves.length && inverse(left - 1, right + 1)) { left--; right++; }
        issues.push({ kind: right - left > 1 ? 'sequenceUndo' : 'singleUndo', auf: inAuf(left, right), wastedMoves: right - left + 1, startIndex: left, endIndex: right });
        consumed = right;
        i = right;
    }
    moves.forEach((move, i) => {
        if (!move) return;
        if (move.count >= 3 || move.count === 0) issues.push({ kind: 'redundantTurns', auf: inAuf(i, i), wastedMoves: Math.max(1, move.count - (move.turns ? 1 : 0)), startIndex: i, endIndex: i });
    });
    return issues;
}

export function analyzeStepMoves(movesString: string, _aufMoves: Set<string> = AUF_MOVES): MoveAnalysisResult {
    const tokens = tokenizeMoves(movesString);
    type ParsedMove = ParsedToken & { originalIdx: number };
    const simplified: ParsedMove[] = [];
    const redundantPairs: RedundantPair[] = [];
    let originalTurns = 0;
    tokens.forEach((token, endIdx) => {
        const move = parseMoveToken(token);
        if (!move) return;
        originalTurns++;
        const prev = simplified.at(-1);
        if (prev?.face === move.face) {
            redundantPairs.push({ startIdx: prev.originalIdx, endIdx, moves: tokens.slice(prev.originalIdx, endIdx + 1).join(" ") });
            prev.quarterTurns = (prev.quarterTurns + move.quarterTurns) % 4;
            if (!prev.quarterTurns) simplified.pop();
        } else {
            simplified.push({ ...move, originalIdx: endIdx });
        }
    });
    return { originalTurns, simplifiedTurns: simplified.length, wastedMoves: originalTurns - simplified.length, redundantPairs };
}

const coreCounts = new Map<string, Map<string, number>>();
const defaultAufKey = [...AUF_MOVES].join(' ');
export function coreMovesCount(movesString: string | string[], aufMoves: Set<string> = AUF_MOVES): number {
    const key = aufMoves === AUF_MOVES ? defaultAufKey : [...aufMoves].join(' ');
    let cache = coreCounts.get(key);
    if (!cache) coreCounts.set(key, cache = new Map<string, number>());
    if (typeof movesString === 'string' && cache.has(movesString)) return cache.get(movesString)!;
    const tokens = typeof movesString === 'string' ? tokenizeMoves(movesString) : movesString;
    let start = 0;
    while (start < tokens.length && (ROTATIONS.has(tokens[start].toLowerCase()) || aufMoves.has(tokens[start].replace(/\d+/, '')))) start++;
    let end = tokens.length - 1;
    while (end >= start && (ROTATIONS.has(tokens[end].toLowerCase()) || aufMoves.has(tokens[end].replace(/\d+/, '')))) end--;
    const count = countMovesExcludingRotations(tokens.slice(start, end + 1).join(' '));
    if (typeof movesString === 'string') cache.set(movesString, count);
    return count;
}

export function typicalCaseMoves(sorted: number[]): number {
    const counts: { [value: number]: number } = {};
    for (const v of sorted) counts[v] = (counts[v] ?? 0) + 1;
    const maxCount = Math.max(0, ...Object.values(counts)), mid = Math.floor(sorted.length / 2);
    return maxCount > 1 ? sorted.find(value => counts[value] === maxCount)! :
        !sorted.length ? 0 : sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function computeCaseFailureStats(
    solves: Solve[],
    stepName: StepName
): CaseStats[] {
    type CaseInstance = { solveId: string; coreMoves: number; totalTurns: number; stepTime: number };
    const caseMap: { [caseName: string]: CaseInstance[] } = {};

    for (const solve of solves) visitExportSteps(solve, (name, moves, caseName, time, turns) => {
        if (!(stepName === StepName.F2L ? name.startsWith('F2L') : name === stepName) || !caseName || caseName === 'Solved') return;
        const core = coreMovesCount(moves, getAufMovesForSolve(solve));
        (caseMap[caseName] ??= []).push({ solveId: solve.id, coreMoves: core, totalTurns: turns, stepTime: time });
    });
    const results: CaseStats[] = [];
    for (const [caseName, instances] of Object.entries(caseMap)) {
        const moveCounts = instances.map(i => i.coreMoves).sort((a, b) => a - b);
        const expectedMovesBase = typicalCaseMoves(moveCounts), expectedMoves = expectedMovesBase + 2;
        const avgMoves = moveCounts.reduce((a, b) => a + b, 0) / moveCounts.length;
        const avgStepTime = instances.reduce((sum, i) => sum + i.stepTime, 0) / instances.length;
        const taggedInstances = instances.map(inst => ({
            solveId: inst.solveId, turns: inst.totalTurns, failed: inst.coreMoves > expectedMoves && inst.stepTime > avgStepTime,
        }));
        const failureCount = taggedInstances.filter(i => i.failed).length;
        results.push({
            caseName, totalCount: instances.length, failureCount, failureRate: failureCount / instances.length * 100,
            avgMoves, expectedMovesBase, expectedMoves, instances: taggedInstances,
        });
    }
    return results.sort((a, b) => b.failureRate - a.failureRate);
}

export function computeAufInefficiency(step: Step): AufInefficiency {
    const tokens = tokenizeMoves(step.moves);
    const first = tokens.findIndex(token => !AUF_MOVES.has(token)), last = tokens.findLastIndex(token => !AUF_MOVES.has(token));
    const preAufMoves = first < 0 ? tokens.length : first, postAufMoves = last < 0 ? tokens.length : tokens.length - 1 - last;
    const totalAufTime = step.preAufTime + step.postAufTime;
    return { preAufMoves, postAufMoves, totalAufTime, isHighCost: preAufMoves + postAufMoves > 2 || totalAufTime > 0.5 };
}

/** Lazily-built, per-CaseStats set of the solve ids that failed, so lookups are O(1) instead of a scan. */
const failedSolveIdsCache = new WeakMap<CaseStats, Set<string>>();
function failedSolveIds(stats: CaseStats): Set<string> {
    let ids = failedSolveIdsCache.get(stats);
    if (!ids) failedSolveIdsCache.set(stats, ids = new Set(stats.instances.filter((i) => i.failed).map((i) => i.solveId)));
    return ids;
}

/** Move strings repeat heavily across solves, so the two turn counts are memoised by step moves. */
const stepTurnCounts = memoize((moves: string) => {
    const { originalTurns, simplifiedTurns } = analyzeStepMoves(moves);
    return { original: originalTurns, simplified: simplifiedTurns };
});

export function computeSolveEfficiency(
    solve: Solve,
    ollCaseStats?: Map<string, CaseStats>,
    pllCaseStats?: Map<string, CaseStats>
): SolveEfficiency {
    let totalOriginal = 0, totalSimplified = 0;
    let oll: string | undefined, pll: string | undefined;
    visitExportSteps(solve, (name, moves, caseName) => {
        if (name === StepName.OLL && oll === undefined) oll = caseName;
        if (name === StepName.PLL && pll === undefined) pll = caseName;
        if (!moves) return;
        const counts = stepTurnCounts(moves);
        totalOriginal += counts.original;
        totalSimplified += counts.simplified;
    });

    const failed = (caseName: string | undefined, cases?: Map<string, CaseStats>) => {
        const stats = caseName ? cases?.get(caseName) : undefined;
        return stats ? failedSolveIds(stats).has(solve.id) : false;
    };
    return { moveEfficiency: totalOriginal > 0 ? totalSimplified / totalOriginal : 1,
        hadOllFailure: failed(oll, ollCaseStats), hadPllFailure: failed(pll, pllCaseStats) };
}
