// Type-only imports keep workers independent of React and Chart.js.
import type { ChartData, DefaultDataPoint } from 'chart.js/auto';
import type { ReactNode } from 'react';
import type { Mistake, MistakeSummary } from '../Analysis/MistakeAnalysis';

export type LabelledChart<T extends 'line' | 'bar' | 'doughnut', TLabel = string> = ChartData<T, DefaultDataPoint<T>, TLabel>;

export interface Option<TValue extends string = string> { value: TValue; label: string; key?: string; disabled?: boolean; }

export interface OptionGroup<TValue extends string = string> { label: string; options: Option<TValue>[]; }

/** The subset of T's keys whose values are assignable to V. */
export type KeysOfType<T, V> = { [K in keyof T]-?: T[K] extends V ? K : never }[keyof T];

export enum MethodName {
    CFOP = 'CFOP',
    CFOP_2OLL = 'CFOP (2 look OLL)',
    CFOP_4LL = 'CFOP (4 look LL)',
    Roux = 'Roux',
    ZZ = 'ZZ',
    LayerByLayer = 'Layer by Layer'
}

export enum CrossColor {
    White = 'White',
    Yellow = 'Yellow',
    Red = 'Red',
    Orange = 'Orange',
    Blue = 'Blue',
    Green = 'Green',
    Unknown = 'Unknown'
}

export enum StepName {
    Cross = 'Cross',
    F2L_1 = 'F2L Slot 1',
    F2L_2 = 'F2L Slot 2',
    F2L_3 = 'F2L Slot 3',
    F2L_4 = 'F2L Slot 4',
    OLL = 'OLL',
    PLL = 'PLL',
    EOLL = 'EOLL',
    COLL = 'OCLL',
    EPLL = 'EPLL',
    CPLL = 'CPOLL',
    LEFTBLOCK = 'Left block',
    RIGHTBLOCK = 'Right block',
    CMLL = 'CMLL',
    LSE = 'LSE',
    F2L = 'F2L',
    EOLINE = 'EOLine',
    ZBLL = 'ZBLL'
}

export enum ChartType {
    Line = 'Line',
    Bar = 'Bar',
    Doughnut = "Doughnut"
}

export enum SolveCleanliness {
    Clean = "Clean",
    Mistake = "Mistake",
}

export enum SolveLuckiness {
    FullStep = "FullStep",
    Skip = "Skip"
}

export enum PllCornerPermutation {
    Solved = "Solved",
    Adjacent = "Adjacent",
    Diagonal = "Diagonal"
}

export enum OllEdgeOrientation {
    Dot = "Dot",
    Line = "Line",
    Angle = "Angle",
    Cross = "Cross"
}

export interface Filters extends Pick<Solve, 'method'>, Record<'startDate' | 'endDate', Date>,
    Record<'slowestTime' | 'fastestTime' | 'lowestInspection' | 'highestInspection', number>,
    Record<'pllCases' | 'ollCases' | 'solveCleanliness' | 'solveLuckiness' | 'sessions', string[]> {
    crossColors: CrossColor[],
    steps: StepName[],
    sources: Solve['source'][]
}

export type StepTotals = Record<'time' | 'executionTime' | 'recognitionTime' | 'preAufTime' | 'postAufTime' | 'turns', number>;

export interface Step extends StepTotals, Record<'moves' | 'case', string> {
    turnGaps?: number[],
    tps: number,
    name: StepName
}

export interface Solve extends StepTotals, Pick<Step, 'tps'>, Record<'id' | 'scramble' | 'session', string>,
    Record<'isCorrupt' | 'isMistake' | 'isFullStep', boolean>,
    Partial<Record<'ollCase' | 'pllCase' | 'revision' | 'rawSourceId' | 'rawSource' | 'firstF2LPair' | 'mistakeContext', string>> {
    fluency?: number;
    fluencyVersion?: number;
    source: 'cubeast' | 'acubemy' | 'timer',
    recording?: { solution: string; timestamps?: string },
    date: Date,
    dnf?: boolean,
    crossColor: CrossColor,
    endDate?: Date,
    // `null` means the source/CSV didn't report inspection time (e.g. Acubemy exports).
    inspectionTime: number | null,
    steps: Step[],
    method: MethodName,
    mistakes?: Mistake[],
    pairChoices?: { step: StepName; wastedMoves: number }[],
}

export function getStep(solve: Solve, name: StepName): Step | undefined {
    const step = solve.steps.find(s => s.name === name), hint = name === StepName.OLL ? solve.ollCase : name === StepName.PLL ? solve.pllCase : undefined;
    return step ?? (hint === undefined ? undefined : { name, case: hint, moves: '', time: 0, turns: 0, tps: 0,
        recognitionTime: 0, executionTime: 0, preAufTime: 0, postAufTime: 0 });
}
export const caseSteps = (solve: Solve, name: StepName): Step[] => solve.steps.filter(step => name === StepName.F2L ? step.name.startsWith('F2L') : step.name === name);
export const caseCategory = (steps: StepName[]): StepName | undefined => steps.length && steps.every(step => step.startsWith('F2L')) ? StepName.F2L
    : steps.length === 1 && [StepName.OLL, StepName.PLL].includes(steps[0]) ? steps[0] : undefined;

export interface FilterPanelProps {
    resident?: Worker;
    solves: Solve[], solveLimit?: number, sessionScope?: string, onSessionsChange?: (sessions: string[], userInitiated?: boolean) => void,
    preparedSolves?: Solve[], mistakePreferences?: string,
    suggestedMethod?: Option<MethodName>,
    suggestedSessions?: Option[],
    suggestedWindowSize?: number,
    source?: string, presets?: ReactNode,
    isParsing?: boolean,
    onMethodChange?: (method: MethodName) => void,
    onStepsChange?: (steps: StepName[]) => void,
    onReady?: () => void
}

export interface ChartSettings extends Record<'windowSize' | 'pointsPerGraph' | 'badTime' | 'goodTime', number> {
    use4SegmentTiming: boolean;
}

export interface FilterPanelState extends ChartSettings,
    Record<'allSolves' | 'recordSolves' | 'filteredSolves' | 'compressedSolves' | 'lastAppliedSolves', Solve[]>,
    Record<'lastAppliedWindowSize' | 'lastAppliedSolveLimit' | 'tabKey' | 'chopPercentage', number>,
    Record<'autoWindowSize' | 'autoBenchmarks' | 'showFilters' | 'useLogScale' | 'chopAverages', boolean> {
    exclusionSummary?: string;
    hasStepTimings?: boolean;
    lastAppliedFilters: Filters | null,
    lastAppliedSession?: string, sessionOverride?: boolean, lastMistakePreferences?: string,
    filters: Filters,

    // Keep click order for the picker while analysis steps follow method order.
    chosenSteps: Option<StepName>[],
    method: Option<MethodName>
}

export interface FileInputState extends Pick<FilterPanelProps, 'solves' | 'suggestedMethod' | 'suggestedSessions' | 'suggestedWindowSize' | 'source'> {
    csvFileNames?: string,
    isParsing: boolean,
    loadError?: string,
    unloadedCount?: number,
    savedAnalysisChanged?: boolean,
    currentMethod: MethodName
    selectedSteps?: StepName[]
}

export interface ChartPanelProps extends ChartSettings, Pick<FilterPanelProps, 'resident' | 'onReady' | 'solves'>, Pick<FilterPanelState, 'useLogScale'>,
    Partial<Pick<FilterPanelState, 'hasStepTimings' | 'chopAverages' | 'chopPercentage'>> {
    filterWork?: import('../Analysis/filterData').FilterWork;
    onDerived?: (derived: NonNullable<import('../Workers/chartWorker').WorkerOutput['derived']>) => Promise<void>;
    recordSolves?: Solve[],
    sourceSolves?: Solve[],
    methodName: MethodName,
    steps: StepName[],
}

export interface ChartPanelState { chartData: ChartDataBundle | null; isComputing: boolean; section?: string; replayId?: string; caseKey?: string; average?: { solves: Solve[]; numbers: number[]; percentage: number; title?: string }; }
export interface ChartTheme { isDark?: boolean; precision?: 2 | 3; showMinutes?: boolean; showConjoinedCases?: boolean; disabledMistakes?: import('../../../shared/mistakes').MistakeCategory[] }

export type DatedPoint = { x: Date; y: number; endIndex?: number };

export interface ChartDataBundle extends Record<'runningAverage' | 'runningStdDev' | 'runningTps' | 'runningTurns' | 'runningRecognitionExecution' |
    'runningEfficiency' | 'stepAverages' | 'runningColorPercentages' | 'dailyRecord' | 'goodBad', LabelledChart<'line'>> {
    mistakes: MistakeSummary;
    runningInspection: LabelledChart<'line'> | null;
    histogram: LabelledChart<'bar', number>;
    runningFirstPairPercentages?: LabelledChart<'line'>;
    inspection: LabelledChart<'bar'> | null;
    streakRows: StreakRow[];
    recordRows: RecordRow[];
    recordHistory: ChartData<'line', DatedPoint[], string>;
    stepPercentages: LabelledChart<'doughnut'>;
    typicalCompare: LabelledChart<'bar'>;
    bestSolvesData: FastestSolve[];
    ollCategory?: LabelledChart<'line'>;
    pllCategory?: LabelledChart<'line'>;
    caseData?: LabelledChart<'bar'>;
    algoPracticeRows?: AlgoPracticeRow[];
}

export interface StreakRow { time: string; currentstreak: string; longeststreak: string; currentDays: number[]; bestDays: number[]; }

export interface RecordRow { recordType: string; time: string; }

export interface AlgoPracticeRow extends Record<'case' | 'failureRate' | 'avgMoves' | 'avgWasted' | 'avgTime', string>,
    Record<'total' | 'failed' | 'expectedMoves', number> {
    failedSolveIds: string[];
}


export interface FastestSolve extends Pick<Solve, 'id' | 'scramble' | 'source' | 'rawSourceId'>, Record<'time' | 'date' | 'fullstep', string> {}

export interface StreakData { longestStreak: number, currentStreak: number }

export type RedundantPair = Record<'startIdx' | 'endIdx', number> & Pick<Step, 'moves'>;
export type MoveAnalysisResult = Record<'originalTurns' | 'simplifiedTurns' | 'wastedMoves', number> & { redundantPairs: RedundantPair[] };

// expectedMovesBase is displayed; expectedMoves includes the failure-detection tolerance.
export interface CaseStats extends Record<'totalCount' | 'failureCount' | 'failureRate' | 'avgMoves' | 'expectedMovesBase' | 'expectedMoves', number> {
    caseName: string,
    instances: { solveId: string; turns: number; failed: boolean }[]
}

export type AufInefficiency = Record<'preAufMoves' | 'postAufMoves' | 'totalAufTime', number> & { isHighCost: boolean };
export type SolveEfficiency = Record<'hadOllFailure' | 'hadPllFailure', boolean> & { moveEfficiency: number };
