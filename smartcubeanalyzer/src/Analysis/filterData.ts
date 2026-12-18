import { Const } from '../Models/Constants';
import { FilterPanelState, Filters, Solve, SolveCleanliness, SolveLuckiness, StepName, getStep } from '../Models/Types';
import { CalculateBenchmarkTimes, CalculateWindowSize, projectStepTotals } from '../Helpers/CubeHelpers';
import { markMistakes } from './MistakeAnalysis';
import { latestSolves } from '../../../shared/statistics/recent';
import { TOOLTIPS } from '../../../shared/tooltips';
import { cachedCases, cachedProjection, visitExportSteps } from '../../../timer/src/Data/analysisSnapshot';
import { getAufMovesForSolve, isAdjustmentOnly, luckinessChecked } from '../Data/CsvParser';

export interface FilterWork extends Pick<FilterPanelState, 'filters' | 'windowSize' | 'autoWindowSize' | 'autoBenchmarks' | 'goodTime' | 'badTime'> {
    solveLimit: number; sessionFirst: boolean; disabled: string[];
}
export function filterExclusion(solve: Solve, f: Filters, disabled: string[] = []): string {
    if (solve.isCorrupt) return TOOLTIPS.filterPanel.invalidSourceData;
    if (solve.method !== f.method) return TOOLTIPS.filterPanel.solvingMethod;
    if (!f.sources.includes(solve.source)) return TOOLTIPS.filterPanel.source;
    if (!f.crossColors.includes(solve.crossColor)) return TOOLTIPS.filterPanel.crossColor;
    if (solve.date < f.startDate || solve.date > f.endDate) return TOOLTIPS.filterPanel.dateRange;
    if (!solve.dnf && (solve.time < f.fastestTime || solve.time > f.slowestTime)) return TOOLTIPS.filterPanel.solveTime;
    if (solve.inspectionTime != null && (solve.inspectionTime < f.lowestInspection || solve.inspectionTime > f.highestInspection)) return TOOLTIPS.filterPanel.inspectionTime;
    if (f.sessions.length && !f.sessions.includes(solve.session || 'Default')) return TOOLTIPS.filterPanel.session;
    const cached = cachedCases(solve), pll = cached ? cached.pll : getStep(solve, StepName.PLL)?.case, oll = cached ? cached.oll : getStep(solve, StepName.OLL)?.case;
    if (solve.method === 'CFOP' && pll && !f.pllCases.includes(pll)) return TOOLTIPS.filterPanel.pllCase;
    if (solve.method === 'CFOP' && oll && !f.ollCases.includes(oll)) return TOOLTIPS.filterPanel.ollCase;
    if (!f.solveCleanliness.includes((solve.mistakes ? solve.mistakes.some(item => !disabled.includes(item.kind)) : solve.isMistake) ? SolveCleanliness.Mistake : SolveCleanliness.Clean)) return TOOLTIPS.filterPanel.solveCleanliness;
    return f.solveLuckiness.includes(solve.isFullStep ? SolveLuckiness.FullStep : SolveLuckiness.Skip) ? '' : TOOLTIPS.filterPanel.solveLuckiness;
}
export function markLuckiness(solves: Solve[]): Solve[] {
    for (const solve of solves) {
        if (!solve.isFullStep || luckinessChecked.has(solve)) continue;
        const names = Const.MethodSteps[solve.method] ?? [], auf = getAufMovesForSolve(solve);
        visitExportSteps(solve, (name, moves, _caseName, _time, _turns, _tps, _recognition, execution, index) => {
            if (index < names.length && names.includes(name) && (execution === 0 || isAdjustmentOnly(moves, auf))) solve.isFullStep = false;
        });
        luckinessChecked.add(solve);
    }
    return solves;
}
export function compressSolves(solves: Solve[], steps: StepName[]): Solve[] {
    const key = steps.join(',');
    return solves.map(solve => {
        const cached = cachedProjection(solve, steps, key); if (cached) return cached;
        const selected = solve.steps.filter(step => steps.includes(step.name));
        return { ...solve, ...projectStepTotals(solve, selected, Const.MethodSteps[solve.method].every(step => steps.includes(step))), steps: selected };
    });
}
type Prepared = Pick<FilterWork, 'windowSize' | 'goodTime' | 'badTime'> & { filtered: Solve[]; records: Solve[]; recent: Solve[]; exclusions: string; reasons: Map<Solve, string>; exclusionKey: string };
const cache = new WeakMap<Solve[], Map<string, Prepared>>();
const compressed = new WeakMap<Solve[], { steps: string; solves: Solve[] }>();
const scopes = new WeakMap<Solve[], { key: string; records: Solve[]; recent: Solve[] }>();
export const preparedDatasets = new WeakMap<Solve[], string>();
export function deriveFilters(solves: Solve[], work: FilterWork, options: { cache?: boolean; prepared?: boolean } = {}): Prepared & { compressed: Solve[] } {
    const { steps, ...filters } = work.filters, key = options.cache === false ? '' : JSON.stringify({ filters, windowSize: work.autoWindowSize ? 0 : work.windowSize,
        goodTime: work.autoBenchmarks ? 0 : work.goodTime, badTime: work.autoBenchmarks ? 0 : work.badTime,
        autoWindowSize: work.autoWindowSize, autoBenchmarks: work.autoBenchmarks, solveLimit: work.solveLimit, sessionFirst: work.sessionFirst, disabled: work.disabled });
    const entries = options.cache === false ? new Map<string, Prepared>() : cache.get(solves) ?? new Map<string, Prepared>(); if (options.cache !== false) cache.set(solves, entries);
    let base = entries.get(key), refreshed = false;
    if (!base) {
        const scopeKey = JSON.stringify([filters.sessions, work.sessionFirst, work.solveLimit]);
        let scope = options.cache === false ? undefined : scopes.get(solves);
        if (scope?.key !== scopeKey) {
            const records = solves.filter(solve => !filters.sessions.length || filters.sessions.includes(solve.session || 'Default'));
            scope = { key: scopeKey, records, recent: latestSolves(work.sessionFirst ? records : solves, work.solveLimit, solve => solve.date.getTime()) };
            if (options.cache !== false) scopes.set(solves, scope);
        }
        const { records, recent } = scope;
        const allClean = Const.solveCleanliness.every(({ value }) => filters.solveCleanliness.includes(value)), exclusionKey = JSON.stringify([filters, work.disabled]), previous = entries.values().next().value;
        const reasons = previous && previous.exclusionKey === exclusionKey ? previous.reasons : new Map<Solve, string>();
        const exclusion = (solve: Solve) => { const reason = reasons.get(solve) ?? filterExclusion(solve, work.filters, work.disabled); if (allClean) reasons.set(solve, reason); return reason; };
        let windowSize = work.windowSize;
        if (work.autoWindowSize) {
            const first = allClean ? markLuckiness(recent) : markLuckiness(markMistakes(recent, windowSize));
            windowSize = CalculateWindowSize(Math.min(first.filter(solve => !exclusion(solve)).length, work.solveLimit || Infinity));
        } else windowSize = Math.max(5, Number.isFinite(windowSize) ? windowSize : 5);
        const counts = new Map<string, number>(), scoped = work.sessionFirst ? records.length : solves.length;
        if (work.sessionFirst && scoped < solves.length) counts.set(TOOLTIPS.filterPanel.session, solves.length - scoped);
        if (work.solveLimit > 0 && scoped > work.solveLimit) counts.set(TOOLTIPS.filterPanel.outsideRecentWindow, scoped - work.solveLimit);
        const selected = options.cache !== false && recent.length > 50000 && allClean
            ? new Set(markLuckiness(recent).filter(solve => !exclusion(solve)).slice(-windowSize).map(solve => solve.id)) : undefined;
        const context = JSON.stringify([work.sessionFirst ? filters.sessions : [], work.solveLimit]);
        const scored = markLuckiness(markMistakes(recent, windowSize, options.prepared ?? (options.cache !== false && preparedDatasets.get(solves) === context), selected));
        const reuse = options.cache !== false && allClean && previous?.recent === recent && previous.exclusionKey === exclusionKey;
        const filtered = reuse ? previous.filtered : scored.filter(solve => {
            const reason = exclusion(solve); if (reason) counts.set(reason, (counts.get(reason) ?? 0) + 1); return !reason;
        });
        if (options.cache !== false) preparedDatasets.set(solves, context);
        base = { filtered, records, recent, windowSize, reasons, exclusionKey, exclusions: reuse ? previous.exclusions : TOOLTIPS.filterPanel.exclusionSummary(counts),
            ...(work.autoBenchmarks ? CalculateBenchmarkTimes(filtered) : { goodTime: work.goodTime, badTime: work.badTime }) };
        entries.clear(); entries.set(key, base);
        refreshed = true;
    }
    let projection = compressed.get(base.filtered);
    if (projection?.steps !== steps.join(',')) { projection = { steps: steps.join(','), solves: compressSolves(base.filtered, steps) }; compressed.set(base.filtered, projection); }
    else if (refreshed) {
        const targets = projection.solves;
        base.filtered.forEach((solve, index) => {
            const projected = targets[index];
            projected.isFullStep = solve.isFullStep; projected.isMistake = solve.isMistake; projected.mistakes = solve.mistakes; projected.mistakeContext = solve.mistakeContext;
        });
    }
    return { ...base, compressed: projection.solves };
}
