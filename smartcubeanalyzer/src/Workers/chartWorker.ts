import { calculateMovingAverage, calculateMovingPercentage, calculateMovingAverageChopped, makeLabels, reduceDataset } from '../Helpers/MathHelpers';
import { buildRunningAverageData, buildRunningStdDevData, buildRunningTpsData, buildRunningInspectionData, buildRunningTurnsData, buildRunningRecognitionExecution, buildHistogramData, buildGoodBadData, buildRunningColorPercentages, buildFirstPairPercentages, buildStepPercentages, buildOllCategoryChart, buildPllCategoryChart, buildInspectionData, shouldShowInspectionCharts, buildTypicalCompare, fastestByDay, buildMovingLineChart, singleSeries } from '../Charts/ChartDataBuilders';
import { applyPaletteToChartData, SEGMENT_COLORS } from '../Charts/ChartColors';
import { analyzeStepMoves, computeCaseFailureStats, computeSolveEfficiency } from '../Analysis/MoveAnalysis';
import { markLuckiness } from '../Analysis/filterData';
import { getAufMovesForSolve } from '../Data/CsvParser';
import { summarizeMistakes } from '../Analysis/MistakeAnalysis';
import { Const } from '../Models/Constants';
import { AlgoPracticeRow, CaseStats, ChartDataBundle, ChartPanelProps, ChartSettings, ChartTheme, FastestSolve, LabelledChart, caseCategory, caseSteps, getStep, MethodName, RecordRow, Solve, StepName, StreakRow } from '../Models/Types';
import { calendarDay, STREAK_TARGETS, streakLabel, streakWindows } from '../../../shared/statistics/streaks';
import { formatSeconds, setTimeDisplay } from '../../../shared/display';
import { cachedCases, cachedStepCount, cachedStepTime, visitExportSteps } from '../../../timer/src/Data/analysisSnapshot';
import { clampFluency, hasCurrentFluency, hasFluencyData, scoreFluency } from '../../../shared/statistics/fluency';

export interface WorkerInput extends ChartSettings, ChartTheme, Pick<ChartPanelProps, 'solves' | 'recordSolves' | 'steps' | 'methodName' | 'chopPercentage'> {
    cacheToken?: Solve[];
    type?: 'charts';
    section?: string;
    filterWork?: import('../Analysis/filterData').FilterWork;
    requestId: number;
    isDark: boolean;
}

export function buildAllStreakRows(solves: Solve[], today = new Date()): StreakRow[] {
    const daily = [...fastestByDay(solves).values()];
    return STREAK_TARGETS.map(t => {
        const windows = streakWindows(daily.filter(solve => t === Infinity || !solve.dnf && solve.time < t)
            .map(solve => calendarDay(solve.endDate ?? solve.date)), calendarDay(today));
        const longest = String(windows.best.length), current = String(windows.current.length);
        return {
            time: streakLabel(t),
            longeststreak: longest,
            currentstreak: longest === current && current !== '0' ? `${current} 🔥` : current,
            currentDays: windows.current, bestDays: windows.best,
        };
    });
}

const RECORD_WINDOWS = [1, 5, 12, 100, 1000];
const recordCache = new WeakMap<Solve[], { solves: Solve[]; records: number[][]; numbers?: Map<string, number> }>();
const recordTimes = (solves: Solve[]) => {
    const times = solves.map(s => s.dnf ? Infinity : s.time);
    return RECORD_WINDOWS.map(window => window === 1 ? times : calculateMovingAverageChopped(times, window));
};

export function buildRecordRows(solves: Solve[], precision = 3, records = recordTimes(solves)): RecordRow[] {
    return RECORD_WINDOWS.map((window, i) => {
        const times = records[i];
        const best = times.reduce((a, b) => Math.min(a, b), Infinity);
        return { recordType: window === 1 ? 'Single' : `Ao${window}`, time: !times.length ? '-' : best === Infinity ? 'DNF' : formatSeconds(best, precision) };
    });
}

function buildRecordDataset(dates: Date[], times: number[], window: number) {
    const records: { x: Date; y: number; endIndex: number }[] = [];
    for (let i = 0; i < times.length; i++) {
        if (Number.isFinite(times[i]) && (!records.length || times[i] < records[records.length - 1].y)) {
            records.push({ x: dates[i], y: times[i], endIndex: i + window });
        }
    }
    return records;
}

export function buildRecordHistory(solves: Solve[], records = recordTimes(solves)) {
    const dates = solves.map(x => x.date);
    return {
        datasets: RECORD_WINDOWS.map((window, i) => ({
            label: window === 1 ? 'Record Single' : `Record Ao${window}`,
            data: buildRecordDataset(dates.slice(window - 1), records[i], window),
        })),
    };
}

export function buildStepAverages(solves: Solve[], steps: StepName[], windowSize: number, pointsPerGraph: number) {
    if (solves.length === 0 || steps.length === 0) {
        return { labels: [], datasets: [] };
    }
    return buildMovingLineChart(solves, windowSize, pointsPerGraph, steps.map(step => ({
        extract: solve => cachedStepCount(solve) === undefined ? getStep(solve, step)?.time ?? 0 : cachedStepTime(solve, step) ?? 0, calcFn: calculateMovingAverage, label: `${step} Average of ${windowSize}`,
    })));
}

export function buildDailyRecordData(solves: Solve[]) {
    const days = fastestByDay(solves), labels = [...days.keys()].sort();
    return singleSeries(labels, 'Fastest Solve Each Day', labels.map(day => days.get(day)!.time));
}

export function buildRunningEfficiencyData(
    solves: Solve[],
    steps: StepName[],
    methodName: MethodName,
    windowSize: number,
    pointsPerGraph: number
) {
    if (solves.length === 0) return { labels: [], datasets: [] };

    const needOll = methodName === MethodName.CFOP;
    const needPll = methodName === MethodName.CFOP || methodName === MethodName.CFOP_2OLL;
    const allStepsSelected = steps.length === Const.MethodSteps[methodName].length;

    const caseMap = (needed: boolean, step: StepName) => needed
        ? new Map(computeCaseFailureStats(solves, step).map(stats => [stats.caseName, stats])) : undefined;

    const ollMap = caseMap(needOll, StepName.OLL), pllMap = caseMap(needPll, StepName.PLL);
    const effList = solves.map(solve => computeSolveEfficiency(solve, ollMap, pllMap));
    const recordedValues = solves.map(solve => { let present = false; visitExportSteps(solve, (_name, moves) => { if (moves) present = true; }); return present; });
    const efficiencies = effList.map((e, i) => recordedValues[i] ? e.moveEfficiency * 100 : 0);

    const coverage = reduceDataset(calculateMovingPercentage(recordedValues, windowSize, value => value), pointsPerGraph);
    const averages = calculateMovingAverage(efficiencies, windowSize);
    const labels = makeLabels(averages.length, pointsPerGraph, windowSize);
    const movingAvg = reduceDataset(averages, pointsPerGraph).map((value, i) => coverage[i] ? value * 100 / coverage[i] : null);

    const datasets: { label: string; data: (number | null)[] }[] = [
        { label: `Move Efficiency % (avg of ${windowSize})`, data: movingAvg },
    ];

    if (allStepsSelected && (needOll || needPll)) {
        const failures = [
            { name: 'OLL', needed: needOll, failed: (e: typeof effList[number]) => e.hadOllFailure },
            { name: 'PLL', needed: needPll, failed: (e: typeof effList[number]) => e.hadPllFailure },
        ].filter(stage => stage.needed).map(stage => ({
            ...stage, rates: reduceDataset(calculateMovingPercentage(effList, windowSize, stage.failed), pointsPerGraph),
            coverage: reduceDataset(calculateMovingPercentage(solves, windowSize, solve => {
                const cases = cachedCases(solve), caseName = cases ? stage.name === 'OLL' ? cases.oll : cases.pll
                    : getStep(solve, stage.name === 'OLL' ? StepName.OLL : StepName.PLL)?.case;
                return (stage.name === 'OLL' ? Const.OllEdgeOrientationMapping : Const.PllCornerPermutationMapping).has(caseName ?? '');
            }), pointsPerGraph),
        }));
        const rate = (stage: typeof failures[number], i: number) => stage.rates[i] * 100 / stage.coverage[i];
        const values = solves.map((solve, i) => hasCurrentFluency(solve) ? clampFluency(solve.fluency!) : hasFluencyData(solve) ? scoreFluency(solve, effList[i]) : null);
        const fluencyCoverage = reduceDataset(calculateMovingPercentage(values, windowSize, value => value !== null), pointsPerGraph);
        const fluency = reduceDataset(calculateMovingAverage(values.map(value => value ?? 0), windowSize), pointsPerGraph)
            .map((value, index) => fluencyCoverage[index] ? clampFluency(value * 100 / fluencyCoverage[index]) : null);
        datasets.push({ label: 'Fluency', data: fluency });
        datasets.push(...failures.map(stage => ({ label: `${stage.name} success % (last ${windowSize})`,
            data: stage.rates.map((_, i) => stage.coverage[i] ? 100 - rate(stage, i) : null) })));
    }

    return { labels, datasets };
}

export function buildCaseData(solves: Solve[], steps: StepName[], windowSize: number, use4SegmentTiming: boolean, showConjoinedCases = false) {
    const category = caseCategory(steps);
    if (!category) return { labels: [], datasets: [] };
    type Totals = { label: string; count: number; recognition: number; execution: number; preAuf: number; postAuf: number };
    const totals = new Map<string, Totals>();
    for (const solve of solves.slice(-windowSize)) for (const step of caseSteps(solve, category)) {
        if (!step.case || step.case === 'Solved' || category === StepName.F2L && !showConjoinedCases && step.case.includes(' + ')) continue;
        const row = totals.get(step.case) ?? { label: step.case, count: 0, recognition: 0, execution: 0, preAuf: 0, postAuf: 0 };
        row.count++; row.recognition += step.recognitionTime;
        row.execution += Math.max(0, step.executionTime - step.preAufTime - step.postAufTime);
        row.preAuf += step.preAufTime; row.postAuf += step.postAufTime;
        totals.set(step.case, row);
    }
    const cases = [...totals.values()].map(row => ({ ...row, recognition: row.recognition / row.count, execution: row.execution / row.count, preAuf: row.preAuf / row.count, postAuf: row.postAuf / row.count }));
    cases.sort((a, b) => b.recognition + b.execution + b.preAuf + b.postAuf - a.recognition - a.execution - a.preAuf - a.postAuf);
    if (category === StepName.F2L) cases.splice(20);
    const labels = cases.map(x => x.label);
    const dataset = (label: string, key: 'recognition' | 'execution' | 'preAuf' | 'postAuf', combined = false) => ({
        label, data: cases.map(row => row[key] + (combined ? row.preAuf + row.postAuf : 0)), backgroundColor: SEGMENT_COLORS[key],
    });
    const datasets = use4SegmentTiming ? [
        dataset(`Recognition (past ${windowSize})`, 'recognition'),
        ...(cases.some(row => row.preAuf > 0) ? [dataset(`Pre-AUF (past ${windowSize})`, 'preAuf')] : []),
        dataset(`Execution (past ${windowSize})`, 'execution'),
        ...(cases.some(row => row.postAuf > 0) ? [dataset(`Post-AUF (past ${windowSize})`, 'postAuf')] : []),
    ] : [
        dataset(`Average recognition time for each case in past ${windowSize} solves`, 'recognition'),
        dataset(`Average execution time for each case in past ${windowSize} solves`, 'execution', true),
    ];
    return { labels, datasets };
}

export function buildAlgorithmPracticeRows(solves: Solve[], steps: StepName[], windowSize: number, precision = 3, showConjoinedCases = false): AlgoPracticeRow[] {
    const category = caseCategory(steps);
    if (!category) return [];
    const recentSolves = solves.slice(-windowSize), grouped = new Map<string, { time: number; wasted: number; count: number }>();
    for (const solve of recentSolves) for (const step of caseSteps(solve, category)) {
        const row = grouped.get(step.case) ?? { time: 0, wasted: 0, count: 0 };
        row.time += step.time; row.wasted += analyzeStepMoves(step.moves, getAufMovesForSolve(solve)).wastedMoves; row.count++;
        grouped.set(step.case, row);
    }
    const caseStats = computeCaseFailureStats(recentSolves, category);
    return caseStats.filter(cs => category !== StepName.F2L || showConjoinedCases || !cs.caseName.includes(' + ')).map((cs: CaseStats) => {
        const { time, wasted, count } = grouped.get(cs.caseName)!;
        return {
            case: cs.caseName, total: cs.totalCount, failed: cs.failureCount,
            failureRate: cs.failureRate.toFixed(1) + '%', failedSolveIds: cs.instances.filter(instance => instance.failed).map(instance => instance.solveId),
            avgMoves: cs.avgMoves.toFixed(1), expectedMoves: cs.expectedMovesBase,
            avgWasted: (wasted / count).toFixed(1), avgTime: formatSeconds(time / count, precision),
        };
    });
}

export function computeBestSolvesData(solves: Solve[], precision = 3): FastestSolve[] {
    return markLuckiness(solves.slice().sort((a, b) => a.time - b.time).slice(0, Const.FastestSolvesCount)).map(solve => ({
        date: solve.date.toISOString(), time: formatSeconds(solve.time, precision),
        scramble: solve.scramble, id: solve.id, fullstep: solve.isFullStep ? 'Yes 🔥' : 'No',
        source: solve.source, rawSourceId: solve.rawSourceId,
    }));
}

const families: Record<string, (keyof ChartDataBundle)[]> = {
    Overview: ['runningAverage', 'recordRows', 'recordHistory', 'mistakes', 'runningRecognitionExecution'],
    Progress: ['runningAverage', 'runningTps', 'runningTurns', 'runningStdDev', 'goodBad', 'histogram'],
    Technique: ['runningRecognitionExecution', 'runningEfficiency', 'runningColorPercentages', 'runningFirstPairPercentages', 'inspection', 'stepAverages', 'runningInspection', 'typicalCompare', 'stepPercentages', 'mistakes'],
    Cases: ['caseData', 'algoPracticeRows', 'ollCategory', 'pllCategory'],
    Records: ['recordRows', 'recordHistory', 'streakRows', 'dailyRecord', 'bestSolvesData'],
};
type Series = { data: ChartDataBundle; computed: Set<keyof ChartDataBundle>; records?: Solve[] };
const seriesCache = new WeakMap<Solve[], Map<string, Series>>();
export function computeAllChartData(input: WorkerInput): ChartDataBundle {
    setTimeDisplay(input.showMinutes !== false);
    const { windowSize, steps, goodTime, badTime, methodName, use4SegmentTiming, isDark } = input, pointsPerGraph = Math.max(1, input.solves.length);
    const key = JSON.stringify([windowSize, steps, goodTime, badTime, methodName, use4SegmentTiming, isDark, input.precision, input.showMinutes, input.chopPercentage, input.disabledMistakes]);
    const owner = input.cacheToken ?? input.solves, entries = seriesCache.get(owner) ?? new Map<string, Series>();
    let cached = input.filterWork ? entries.get(key) : undefined;
    const required = families[input.section ?? ''];
    if (cached && cached.records === input.recordSolves && required?.every(name => cached!.computed.has(name))) return resampleCharts(cached, input.pointsPerGraph);
    const solves = input.solves.filter(s => !s.dnf);
    const sourceRecords = input.recordSolves ?? input.solves;
    let recordData = input.filterWork ? recordCache.get(sourceRecords) : undefined;
    if (!recordData) { const eligible = sourceRecords.filter(solve => !solve.isCorrupt && solve.session !== 'Retries'); recordData = { solves: eligible, records: recordTimes(eligible) }; recordCache.set(sourceRecords, recordData); }
    const { solves: recordSolves, records } = recordData;
    const originalNumbers = input.recordSolves ? recordData.numbers ??= new Map(input.recordSolves.map((solve, i) => [solve.id, i + 1])) : new Map<string, number>();
    const numbers = input.solves.map((solve, i) => originalNumbers.get(solve.id) ?? i + 1), solveNumbers = numbers.filter((_, i) => !input.solves[i].dnf);

    // Acubemy exports don't include inspection time. When sources are combined, only Cubeast solves
    // should contribute to inspection charts; when the dataset is Acubemy-only, hide both charts.
    const inspectionSolves = solves.filter((s): s is Solve & { inspectionTime: number } => s.inspectionTime != null);
    const showInspectionCharts = shouldShowInspectionCharts(solves) && inspectionSolves.length > 0;

    // Charts that carry their own semantic colours are left alone by the palette.
    const paint = <T extends 'line' | 'bar' | 'doughnut', TLabel>(data: LabelledChart<T, TLabel>, perPointColors?: boolean): LabelledChart<T, TLabel> =>
        applyPaletteToChartData(data, isDark, perPointColors);
    const paintRolling = (data: LabelledChart<'line'>, numbers = solveNumbers): LabelledChart<'line'> =>
        paint({ ...data, labels: data.labels?.map(label => String(numbers[Number(label) - 1])) });

    const builders: Partial<{ [K in keyof ChartDataBundle]: () => ChartDataBundle[K] }> = {
        mistakes: () => summarizeMistakes(solves, windowSize, input.disabledMistakes),
        runningAverage: () => paintRolling(buildRunningAverageData(input.solves, windowSize, pointsPerGraph, input.chopPercentage), numbers),
        runningStdDev: () => paintRolling(buildRunningStdDevData(solves, windowSize, pointsPerGraph)),
        runningTps: () => paintRolling(buildRunningTpsData(solves, windowSize, pointsPerGraph)),
        runningInspection: () => showInspectionCharts
            ? paintRolling(buildRunningInspectionData(inspectionSolves, windowSize, pointsPerGraph), solveNumbers.filter((_, i) => solves[i].inspectionTime != null))
            : null,
        runningTurns: () => paintRolling(buildRunningTurnsData(solves, windowSize, pointsPerGraph)),
        runningRecognitionExecution: () => paintRolling(buildRunningRecognitionExecution(solves, windowSize, pointsPerGraph, use4SegmentTiming, caseCategory(steps) === StepName.F2L)),
        runningEfficiency: () => paintRolling(buildRunningEfficiencyData(solves, steps, methodName, windowSize, pointsPerGraph)),
        histogram: () => paint(buildHistogramData(solves, windowSize)),
        stepAverages: () => paintRolling(buildStepAverages(solves, steps, windowSize, pointsPerGraph)),
        runningColorPercentages: () => paintRolling(buildRunningColorPercentages(solves, windowSize, pointsPerGraph, isDark)),
        runningFirstPairPercentages: () => methodName.startsWith('CFOP') ? paintRolling(buildFirstPairPercentages(solves, windowSize, pointsPerGraph)) : undefined,
        inspection: () => showInspectionCharts
            ? paint(buildInspectionData(inspectionSolves, windowSize, input.precision))
            : null,
        dailyRecord: () => paint(buildDailyRecordData(recordSolves.filter(solve => !solve.dnf))),
        streakRows: () => buildAllStreakRows(recordSolves),
        recordRows: () => buildRecordRows(recordSolves, input.precision, records),
        goodBad: () => paintRolling(buildGoodBadData(solves, windowSize, pointsPerGraph, goodTime, badTime)),
        recordHistory: () => applyPaletteToChartData(buildRecordHistory(recordSolves, records), isDark),
        stepPercentages: () => paint(buildStepPercentages(solves, steps, windowSize), true),
        typicalCompare: () => paint(buildTypicalCompare(solves, windowSize)),
        bestSolvesData: () => computeBestSolvesData(recordSolves.filter(solve => !solve.dnf), input.precision),
    };

    if (steps.includes(StepName.OLL)) builders.ollCategory = () => paintRolling(buildOllCategoryChart(solves, windowSize, pointsPerGraph));
    if (steps.includes(StepName.PLL)) builders.pllCategory = () => paintRolling(buildPllCategoryChart(solves, windowSize, pointsPerGraph));
    if (caseCategory(steps)) {
        builders.caseData = () => paint(buildCaseData(solves, steps, windowSize, use4SegmentTiming, input.showConjoinedCases));
        builders.algoPracticeRows = () => buildAlgorithmPracticeRows(solves, steps, windowSize, input.precision, input.showConjoinedCases);
    }

    if (!cached || cached.records !== input.recordSolves) {
        const empty = { labels: [], datasets: [] };
        cached = { records: input.recordSolves, computed: new Set(), data: { mistakes: { sampleCount: 0, windowSize, counts: [] },
            runningAverage: empty, runningStdDev: empty, runningTps: empty, runningInspection: null, runningTurns: empty, runningRecognitionExecution: empty,
            runningEfficiency: empty, histogram: empty, stepAverages: empty, runningColorPercentages: empty, inspection: null, dailyRecord: empty,
            streakRows: [], recordRows: [], goodBad: empty, recordHistory: empty, stepPercentages: empty, typicalCompare: empty, bestSolvesData: [] } };
        entries.set(key, cached); if (entries.size > 8) entries.delete(entries.keys().next().value!); seriesCache.set(owner, entries);
    }
    for (const name of families[input.section ?? ''] ?? Object.keys(builders) as (keyof ChartDataBundle)[]) {
        if (!cached.computed.has(name) && builders[name]) { Object.assign(cached.data, { [name]: builders[name]() }); cached.computed.add(name); }
    }
    return resampleCharts(cached, input.pointsPerGraph);
}
function resampleCharts(cached: Series, pointsPerGraph: number): ChartDataBundle {
    const result = { ...cached.data };
    for (const name of cached.computed) {
        const chart = cached.data[name];
        if (!chart || !('datasets' in chart) || !chart.labels || !(name.startsWith('running') || name === 'goodBad' || name === 'stepAverages' || name === 'ollCategory' || name === 'pllCategory')) continue;
        const selected = new Set(reduceDataset(Array.from({ length: chart.labels.length }, (_, i) => i), pointsPerGraph));
        if (name === 'runningAverage') {
            const values = cached.data.runningAverage.datasets[0].data;
            let best = -1, worst = -1;
            values.forEach((value, i) => { if (typeof value === 'number') { if (best < 0 || value < Number(values[best])) best = i; if (worst < 0 || value > Number(values[worst])) worst = i; }
                if (i && (value === null) !== (values[i - 1] === null)) { selected.add(i - 1); selected.add(i); } });
            if (best >= 0) { selected.add(best); selected.add(worst); }
        }
        const indices = [...selected].sort((a, b) => a - b);
        Object.assign(result, { [name]: { ...chart, labels: indices.map(i => chart.labels![i]), datasets: chart.datasets.map(dataset => ({ ...dataset, data: indices.map(i => dataset.data[i]) })) } });
    }
    return result;
}

export interface WorkerOutput extends Pick<WorkerInput, 'requestId'> {
    error?: string;
    chartData: ChartDataBundle;
    derived?: { indices: Uint32Array; records: Uint32Array; windowSize: number; goodTime: number; badTime: number; exclusions?: string;
        recent?: Solve[]; values?: Float64Array; reuseValues?: boolean; hasStepTimings?: boolean };
}

// The DOM lib types globalThis as Window; declare only the worker APIs used here.
export type ChartWorkerScope = { onmessage: ((e: MessageEvent<WorkerInput>) => void) | null; postMessage(message: WorkerOutput): void };
