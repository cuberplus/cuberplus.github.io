import { describe, expect, jest, test } from '@jest/globals';
import { FilterPanel } from '../../smartcubeanalyzer/src/Components/FilterPanel';
import { Const } from '../../smartcubeanalyzer/src/Models/Constants';
import { markMistakes } from '../../smartcubeanalyzer/src/Analysis/MistakeAnalysis';
import { parseCsv } from '../../smartcubeanalyzer/src/Data/CsvParser';
import {
    CrossColor,
    Filters,
    MethodName,
    Solve,
    SolveCleanliness,
    SolveLuckiness,
    StepName,
} from '../../smartcubeanalyzer/src/Models/Types';
import { makeCfopSteps, makeSolve, makeSolves, makeStep } from './testUtils';
import { deriveFilters } from '../../smartcubeanalyzer/src/Analysis/filterData';

test('session callbacks distinguish dataset and scope synchronization from user filter changes', () => {
    const solves = makeSolves(2), onSessionsChange = jest.fn();
    const props = { solves, onSessionsChange, sessionScope: 'Practice' }, panel = new FilterPanel(props);
    panel.componentDidMount();
    expect(onSessionsChange).toHaveBeenLastCalledWith([], false);
    const previous = panel.state;
    panel.state = { ...previous, filters: { ...previous.filters, sessions: ['Practice'] } };
    panel.componentDidUpdate({ ...props, solves: [] }, previous);
    expect(onSessionsChange).toHaveBeenLastCalledWith(['Practice'], false);
    panel.componentDidUpdate({ ...props, sessionScope: 'Other' }, previous);
    expect(onSessionsChange).toHaveBeenLastCalledWith(['Practice'], false);
    panel.componentDidUpdate(props, previous);
    expect(onSessionsChange).toHaveBeenLastCalledWith(['Practice'], true);
});

test('resident numeric views retain every historical index, array operation and exact phase value', async () => {
    const all = makeSolves(5).map(solve => ({ ...solve, steps: [] })), panel = new FilterPanel({ solves: all });
    jest.spyOn(panel, 'setState').mockImplementation((update, callback) => {
        if (typeof update !== 'function') Object.assign(panel.state, update);
        callback?.();
    });
    const indices = [4, 0, 2], values = new Float64Array(indices.flatMap((_, index) => [12.34451 + index, 7 + index, .912345, .12345, 9.87654, .11111, .22222]));
    await panel['derived']({ indices: new Uint32Array(indices), records: new Uint32Array([0, 1, 2, 3, 4]),
        values, recent: [], windowSize: 5, goodTime: 15, badTime: 20 });
    const projected = panel.state.compressedSolves;
    expect(Array.isArray(projected)).toBe(true);
    expect(projected.length).toBe(3);
    expect(projected[1]).toBe(projected[1]);
    expect(projected.map(solve => solve.id)).toEqual(indices.map(index => all[index].id));
    expect(projected.slice(1)[0]).toMatchObject({ time: 13.34451, turns: 8, tps: .912345, recognitionTime: .12345,
        executionTime: 9.87654, preAufTime: .11111, postAufTime: .22222 });
    expect(projected.filter(solve => solve.turns > 7)).toHaveLength(2);
    expect(JSON.parse(JSON.stringify(projected)).map((solve: Solve) => solve.time)).toEqual([12.34451, 13.34451, 14.34451]);
    expect(Array.from(projected)).toEqual([...projected]);
    expect(panel.state.recordSolves).toEqual(all);
    await panel['derived']({ indices: new Uint32Array(indices), records: new Uint32Array([0, 1, 2, 3, 4]),
        reuseValues: true, recent: [{ ...all[0], isMistake: true, mistakeContext: 'new-window' }], windowSize: 12, goodTime: 15, badTime: 20 });
    expect(panel.state.compressedSolves[1]).toMatchObject({ time: 13.34451, turns: 8, tps: .912345,
        isMistake: true, mistakeContext: 'new-window' });
});

function permissiveFilters(overrides: Partial<Filters> = {}): Filters {
    return {
        sources: ['cubeast', 'acubemy'],
        startDate: new Date('2000-01-01'),
        endDate: new Date('2100-01-01'),
        fastestTime: 0,
        slowestTime: 300,
        crossColors: [
            CrossColor.White, CrossColor.Yellow, CrossColor.Blue,
            CrossColor.Green, CrossColor.Orange, CrossColor.Red, CrossColor.Unknown,
        ],
        pllCases: Const.PllCases.map(x => x.value),
        ollCases: Const.OllCases.map(x => x.value),
        steps: Const.MethodSteps[MethodName.CFOP],
        solveCleanliness: Const.solveCleanliness.map(x => x.value),
        solveLuckiness: Const.solveLuckiness.map(x => x.value),
        method: MethodName.CFOP,
        sessions: [],
        lowestInspection: 0,
        highestInspection: 300,
        ...overrides,
    };
}

/** A solve that passes the permissive filters above. */
function passingSolve(overrides: Partial<Solve> = {}): Solve {
    return makeSolve({
        steps: makeCfopSteps().map(s =>
            s.name === StepName.OLL || s.name === StepName.PLL ? { ...s, case: 'Solved' } : s
        ),
        ...overrides,
    });
}

test('resident filtering restores exact mistake facts after changing windows and phases', () => {
    const solves = Array.from({ length: 45 }, (_, index) => passingSolve({ id: String(index), date: new Date(2026, 0, index + 1),
        time: index % 9 === 0 ? 35 : 10, steps: makeCfopSteps().map(step => ({ ...step, moves: "R R' R R' R R'", recognitionTime: index % 9 === 0 ? 3 : 0.2 })) }));
    const work = { filters: permissiveFilters(), windowSize: 5, autoWindowSize: false, autoBenchmarks: true,
        goodTime: 15, badTime: 20, solveLimit: 0, sessionFirst: false, disabled: [] };
    const first = deriveFilters(solves, work), expected = JSON.stringify(first.filtered.map(solve => solve.mistakes));
    const changed = deriveFilters(solves, { ...work, windowSize: 12 });
    expect(changed.records).toBe(first.records);
    expect(changed.filtered).toBe(first.filtered);
    expect(changed.compressed).toBe(first.compressed);
    expect(changed.compressed.map(solve => solve.mistakeContext)).toEqual(changed.filtered.map(solve => solve.mistakeContext));
    const restored = deriveFilters(solves, work);
    expect(JSON.stringify(restored.filtered.map(solve => solve.mistakes))).toBe(expected);
    const phase = deriveFilters(solves, { ...work, filters: { ...work.filters, steps: [StepName.PLL] } });
    expect(phase.filtered).toBe(restored.filtered);
    expect(phase.compressed.map(solve => solve.time)).not.toEqual(restored.compressed.map(solve => solve.time));
    expect(phase.exclusions).toBe(FilterPanel.exclusionSummary(solves, work.filters));
});

test('targeted mistake scoring retains the full population for learned cases and pause history', () => {
    const solves = Array.from({ length: 75 }, (_, index) => passingSolve({ id: String(index), date: new Date(2026, 0, index + 1),
        time: index === 37 ? 35 : 12, steps: makeCfopSteps().map(step => ({ ...step, case: '3',
            moves: index < 20 ? "R U R' U'" : "R U R' U' R U R' U' R U R' U'",
            recognitionTime: index === 37 ? 4 : 0.2, executionTime: 8, time: index === 37 ? 12 : 8.2 })) }));
    const copy = () => solves.map(solve => ({ ...solve, steps: solve.steps.map(step => ({ ...step })) }));
    const full = markMistakes(copy(), 7), targeted = markMistakes(copy(), 7, false, new Set(['37']));
    expect(targeted[37].mistakes).toEqual(full[37].mistakes);
    expect(targeted[37].mistakeContext).toBe(full[37].mistakeContext);
    expect(targeted[0].mistakes).toBeUndefined();
});

test('resident historical points retain worker phase values even when detailed steps are not on the main thread', async () => {
    const original = passingSolve({ id: 'historical', time: 15 }), solves = [{ ...original, steps: [] }];
    const panel = new FilterPanel({ solves, resident: {} as Worker });
    panel.state = { ...panel.state, filters: permissiveFilters({ steps: [StepName.PLL] }) };
    jest.spyOn(panel, 'setState').mockImplementation((update, callback) => {
        panel.state = { ...panel.state, ...(typeof update === 'function' ? update(panel.state, panel.props) : update) };
        callback?.();
    });
    await panel['derived']({ indices: new Uint32Array([0]), records: new Uint32Array([0]), windowSize: 5, goodTime: 15, badTime: 20,
        values: new Float64Array([2.125, 13, 13 / 2.125, .5, 1.625, .125, .25]) });
    expect(panel.state.compressedSolves[0]).toMatchObject({ time: 2.125, turns: 13, recognitionTime: .5, executionTime: 1.625, preAufTime: .125, postAufTime: .25 });
    expect(panel.state.recordSolves[0].time).toBe(15);
});

describe('FilterPanel.passesFilters', () => {
    test('historical scalar case hints keep case filtering identical without transferring full steps', () => {
        const [included, excluded] = Const.PllCases.map(option => option.value), filters = permissiveFilters({ pllCases: [included] });
        const older = passingSolve({ steps: [], pllCase: included }), other = passingSolve({ steps: [], pllCase: excluded });
        expect(FilterPanel.passesFilters(older, filters)).toBe(true);
        expect(FilterPanel.passesFilters(other, filters)).toBe(false);
    });
    test('explains each excluded solve exactly once without calling missing inspection corrupt', () => {
        const solves = [passingSolve({ inspectionTime: null }), passingSolve({ method: MethodName.Roux, inspectionTime: 400 }),
            passingSolve({ inspectionTime: 301 }), passingSolve({ isCorrupt: true })];
        const filters = permissiveFilters();
        expect(solves.filter(solve => FilterPanel.passesFilters(solve, filters))).toHaveLength(1);
        expect(FilterPanel.exclusionSummary(solves, filters)).toBe('Solving method: 1; Inspection time: 1; Invalid source data: 1. Each excluded solve is counted once.');
    });
    test('exclusion diagnostics separate older history without filtering its unclassified summaries', () => {
        const solves = [
            passingSolve({ date: new Date('2026-01-01'), isMistake: false }),
            passingSolve({ date: new Date('2026-01-02'), isMistake: true }),
        ];
        expect(FilterPanel.exclusionSummary(solves, permissiveFilters({ solveCleanliness: [SolveCleanliness.Mistake] }), 1))
            .toBe('Outside recent window: 1. Each excluded solve is counted once.');
    });
    test('retains DNFs in windows despite missing time, but still honors session filters', () => {
        const solve = passingSolve({ dnf: true, time: 0, session: 'Practice' });
        expect(FilterPanel.passesFilters(solve, permissiveFilters({ fastestTime: 10 }))).toBe(true);
        expect(FilterPanel.passesFilters(solve, permissiveFilters({ sessions: ['Other'] }))).toBe(false);
    });
    test('accepts a solve that matches every filter', () => {
        expect(FilterPanel.passesFilters(passingSolve(), permissiveFilters())).toBe(true);
    });

    test('always rejects corrupt solves', () => {
        expect(FilterPanel.passesFilters(passingSolve({ isCorrupt: true }), permissiveFilters())).toBe(false);
    });

    test('rejects solves solved with a different method', () => {
        const solve = passingSolve({ method: MethodName.Roux });
        expect(FilterPanel.passesFilters(solve, permissiveFilters())).toBe(false);
    });

    test('rejects solves from an unselected source', () => {
        const filters = permissiveFilters({ sources: ['cubeast'] });
        expect(FilterPanel.passesFilters(passingSolve({ source: 'acubemy' }), filters)).toBe(false);
    });

    test('rejects solves with an unselected cross color', () => {
        const filters = permissiveFilters({ crossColors: [CrossColor.Yellow] });
        expect(FilterPanel.passesFilters(passingSolve({ crossColor: CrossColor.White }), filters)).toBe(false);
    });

    test('rejects solves outside the date range', () => {
        const filters = permissiveFilters({
            startDate: new Date('2024-06-01'),
            endDate: new Date('2024-06-30'),
        });
        expect(FilterPanel.passesFilters(passingSolve({ date: new Date('2024-01-01') }), filters)).toBe(false);
        expect(FilterPanel.passesFilters(passingSolve({ date: new Date('2024-12-01') }), filters)).toBe(false);
        expect(FilterPanel.passesFilters(passingSolve({ date: new Date('2024-06-15') }), filters)).toBe(true);
    });

    test('rejects solves outside the time range', () => {
        const filters = permissiveFilters({ fastestTime: 10, slowestTime: 20 });
        expect(FilterPanel.passesFilters(passingSolve({ time: 5 }), filters)).toBe(false);
        expect(FilterPanel.passesFilters(passingSolve({ time: 25 }), filters)).toBe(false);
        expect(FilterPanel.passesFilters(passingSolve({ time: 15 }), filters)).toBe(true);
    });

    test('rejects solves outside the inspection range', () => {
        const filters = permissiveFilters({ lowestInspection: 5, highestInspection: 10 });
        expect(FilterPanel.passesFilters(passingSolve({ inspectionTime: 2 }), filters)).toBe(false);
        expect(FilterPanel.passesFilters(passingSolve({ inspectionTime: 20 }), filters)).toBe(false);
    });

    test('keeps solves whose source never reported inspection time', () => {
        const filters = permissiveFilters({ lowestInspection: 5, highestInspection: 10 });
        expect(FilterPanel.passesFilters(passingSolve({ inspectionTime: null }), filters)).toBe(true);
    });

    test('rejects solves from an unselected session', () => {
        const filters = permissiveFilters({ sessions: ['Practice'] });
        expect(FilterPanel.passesFilters(passingSolve({ session: 'Other' }), filters)).toBe(false);
        expect(FilterPanel.passesFilters(passingSolve({ session: 'Practice' }), filters)).toBe(true);
    });

    test('normalizes solves with no session to Default when sessions are filtered', () => {
        const filters = permissiveFilters({ sessions: ['Practice'] });
        expect(FilterPanel.passesFilters(passingSolve({ session: '' }), filters)).toBe(false);
        expect(FilterPanel.passesFilters(passingSolve({ session: '' }), permissiveFilters({ sessions: ['Default'] }))).toBe(true);
    });

    test('rejects solves whose PLL case is deselected', () => {
        const filters = permissiveFilters({ pllCases: ['T'] });
        expect(FilterPanel.passesFilters(passingSolve(), filters)).toBe(false);
    });

    test('rejects solves whose OLL case is deselected', () => {
        const filters = permissiveFilters({ ollCases: ['Solved'], pllCases: ['Solved'] });
        const solve = passingSolve({
            steps: makeCfopSteps().map(s =>
                s.name === StepName.OLL ? { ...s, case: 'Sune' } : s.name === StepName.PLL ? { ...s, case: 'Solved' } : s
            ),
        });
        expect(FilterPanel.passesFilters(solve, filters)).toBe(false);
    });

    test('does not apply last-layer case filters to non-CFOP methods', () => {
        const filters = permissiveFilters({ method: MethodName.Roux, pllCases: [], ollCases: [] });
        const solve = passingSolve({ method: MethodName.Roux });
        expect(FilterPanel.passesFilters(solve, filters)).toBe(true);
    });

    test('respects the clean / mistake selection', () => {
        const cleanOnly = permissiveFilters({ solveCleanliness: [SolveCleanliness.Clean] });
        expect(FilterPanel.passesFilters(passingSolve({ isMistake: true }), cleanOnly)).toBe(false);
        expect(FilterPanel.passesFilters(passingSolve({ isMistake: false }), cleanOnly)).toBe(true);

        const mistakesOnly = permissiveFilters({ solveCleanliness: [SolveCleanliness.Mistake] });
        expect(FilterPanel.passesFilters(passingSolve({ isMistake: false }), mistakesOnly)).toBe(false);
        expect(FilterPanel.passesFilters(passingSolve({ isMistake: true }), mistakesOnly)).toBe(true);
    });

    test('respects the full-step / skip selection', () => {
        const fullStepOnly = permissiveFilters({ solveLuckiness: [SolveLuckiness.FullStep] });
        expect(FilterPanel.passesFilters(passingSolve({ isFullStep: false }), fullStepOnly)).toBe(false);
        expect(FilterPanel.passesFilters(passingSolve({ isFullStep: true }), fullStepOnly)).toBe(true);

        const skipsOnly = permissiveFilters({ solveLuckiness: [SolveLuckiness.Skip] });
        expect(FilterPanel.passesFilters(passingSolve({ isFullStep: true }), skipsOnly)).toBe(false);
        expect(FilterPanel.passesFilters(passingSolve({ isFullStep: false }), skipsOnly)).toBe(true);
    });
});

describe('FilterPanel.getMistakeMap', () => {
    test('returns one entry per value', () => {
        expect(FilterPanel.getMistakeMap([1, 2, 3, 4, 5], 2)).toHaveLength(5);
    });

    test('flags nothing for a steady run of solves', () => {
        const map = FilterPanel.getMistakeMap(Array.from({ length: 20 }, () => 10), 5);
        expect(map.every(m => m === false)).toBe(true);
    });

    test('flags a solve far above the recent average', () => {
        const values = [...Array.from({ length: 20 }, () => 10), 100];
        const map = FilterPanel.getMistakeMap(values, 5);
        expect(map[map.length - 1]).toBe(true);
    });

    test('flags nothing when there are fewer values than the window', () => {
        expect(FilterPanel.getMistakeMap([1, 500], 5)).toEqual([false, false]);
    });
});

describe('markMistakes', () => {
    test('returns an empty array for no solves', () => {
        expect(markMistakes([], 5)).toEqual([]);
    });

    test('marks nothing for a consistent run of solves', () => {
        const solves = makeSolves(20, { time: 20 });
        const marked = markMistakes(solves, 5);
        expect(marked.every(s => s.isMistake === false)).toBe(true);
    });

    test('marks a solve whose total time is a huge outlier', () => {
        const solves = [...makeSolves(20, { time: 20 }), makeSolve({ id: 'outlier', time: 500 })];
        const marked = markMistakes(solves, 5);
        expect(marked[marked.length - 1].isMistake).toBe(true);
    });

    test('marks a solve where a single step is a huge outlier', () => {
        const solves = [
            ...makeSolves(20, { time: 20 }),
            makeSolve({
                id: 'bad-oll',
                time: 20,
                steps: makeCfopSteps([2, 4, 4, 4, 4, 300, 3]),
            }),
        ];
        const marked = markMistakes(solves, 5);
        expect(marked[marked.length - 1].isMistake).toBe(true);
    });

    test('returns one solve per input solve', () => {
        expect(markMistakes(makeSolves(7), 5)).toHaveLength(7);
    });
});

describe('FilterPanel.markAllLuckiness', () => {
    test('an unsupported method does not stop luckiness analysis for known methods', () => {
        const [unknown] = parseCsv('id,date,time,solving_method\nunknown,2026-01-05,12000,Custom', ',');
        const skipped = passingSolve({ steps: [makeStep(StepName.OLL, 0)] });
        const marked = FilterPanel.markAllLuckiness([unknown, skipped]);
        expect(marked[0].isFullStep).toBe(true);
        expect(marked[1].isFullStep).toBe(false);
    });
    test('returns an empty array for no solves', () => {
        expect(FilterPanel.markAllLuckiness([])).toEqual([]);
    });

    test('only inspects the steps belonging to the solve method', () => {
        const solve = makeSolve({
            method: MethodName.Roux,
            steps: [
                makeStep(StepName.LEFTBLOCK, 4),
                makeStep(StepName.RIGHTBLOCK, 4),
                makeStep(StepName.CMLL, 3),
                makeStep(StepName.LSE, 4),
            ],
        });
        expect(FilterPanel.markAllLuckiness([solve])[0].isFullStep).toBe(true);
    });
});

describe('FilterPanel.applyFiltersToSolves', () => {
    test('mixed uploads with blank, padded and unsupported method labels reach the real state pipeline', () => {
        const header = 'id,date,time,solving_method\n';
        const files = [
            `${header}valid,2026-01-05 00:00:00 UTC,12000,CFOP`,
            `${header}blank,2026-01-05 00:00:00 UTC,13000,\npadded,2026-01-05 00:00:00 UTC,14000, CFOP \nunknown,2026-01-05 00:00:00 UTC,15000,Custom\nroux,2026-01-05 00:00:00 UTC,16000,Roux`,
            'solve_id,date,total_time,analysis_type\nacubemy,2026-01-05T00:00:00Z,17000,CFOP',
        ];
        const solves = files.flatMap(file => parseCsv(file, ','));
        const panel = new FilterPanel({ solves: [] });
        const next = FilterPanel.getDerivedStateFromProps({
            solves, suggestedMethod: { label: 'CFOP', value: MethodName.CFOP },
        }, { ...panel.state, filters: permissiveFilters() });
        expect(next.allSolves).toHaveLength(6);
        expect(next.filteredSolves.map(solve => solve.id)).toEqual(['valid', 'blank', 'padded', 'acubemy-acubemy']);
        expect(next.compressedSolves.map(solve => solve.time)).toEqual([12, 13, 14, 17]);
    });
    test('returns only the solves that pass the filters', () => {
        const solves = [
            passingSolve({ id: 'keep', crossColor: CrossColor.White }),
            passingSolve({ id: 'drop', crossColor: CrossColor.Yellow }),
        ];
        const filters = permissiveFilters({ crossColors: [CrossColor.White] });
        const result = FilterPanel.applyFiltersToSolves(solves, filters, 5);
        expect(result.map(s => s.id)).toEqual(['keep']);
    });

    test('returns an empty array for no solves', () => {
        expect(FilterPanel.applyFiltersToSolves([], permissiveFilters(), 5)).toEqual([]);
    });

    test('marks mistakes before filtering so the cleanliness filter can use them', () => {
        const solves = [...makeSolves(20, { time: 20 }), passingSolve({ id: 'outlier', time: 500 })];
        const filters = permissiveFilters({
            solveCleanliness: [SolveCleanliness.Mistake],
            slowestTime: 1000,
            pllCases: Const.PllCases.map(x => x.value),
        });
        const result = FilterPanel.applyFiltersToSolves(solves, filters, 5);
        expect(result.map(s => s.id)).toEqual(['outlier']);
    });
});

describe('FilterPanel.compressSolves', () => {
    test('whole-solve charts retain raw counts and TPS instead of substituting reduced step totals', () => {
        const solve = makeSolve({ turns: 80, time: 20, tps: 4, steps: makeCfopSteps() });
        const [full] = FilterPanel.compressSolves([solve], Const.MethodSteps[MethodName.CFOP]);
        expect(full.turns).toBe(80);
        expect(full.tps).toBe(4);
    });

    test('selected-step calculations use raw quarter turns before notation consolidation', () => {
        const [solve] = parseCsv("id,date,time,solving_method,step_0_name,step_0_recorded_moves,step_0_time\nraw,2026-01-05,5000,CFOP,Cross,R[0] R[100] R[200] U2[1000],1000", ',');
        expect(solve.steps[0].moves).toBe("R' U2");
        const [step] = FilterPanel.compressSolves([solve], [StepName.Cross]);
        expect(step.turns).toBe(5);
        expect(step.tps).toBe(5);
    });

    test('preserves full-solve source timing and penalties instead of replacing it with step sums', () => {
        const solve = makeSolve({ time: 28, steps: makeCfopSteps() });
        expect(FilterPanel.compressSolves([solve], Const.MethodSteps[MethodName.CFOP])[0].time).toBe(28);
        expect(FilterPanel.compressSolves([solve], [StepName.OLL])[0].time).toBe(3);
    });

    test('sums recognition, execution and AUF times across the selected steps', () => {
        const solve = makeSolve({
            steps: [
                makeStep(StepName.OLL, 3, { recognitionTime: 1, executionTime: 2, preAufTime: 0.2, postAufTime: 0.1 }),
                makeStep(StepName.PLL, 4, { recognitionTime: 1.5, executionTime: 2.5, preAufTime: 0.3, postAufTime: 0.4 }),
            ],
        });
        const [compressed] = FilterPanel.compressSolves([solve], [StepName.OLL, StepName.PLL]);
        expect(compressed.recognitionTime).toBeCloseTo(2.5);
        expect(compressed.executionTime).toBeCloseTo(4.5);
        expect(compressed.preAufTime).toBeCloseTo(0.5);
        expect(compressed.postAufTime).toBeCloseTo(0.5);
    });

    test('recomputes TPS from the selected steps', () => {
        const solve = makeSolve({
            tps: 99,
            steps: [makeStep(StepName.OLL, 2, { turns: 10 })],
        });
        const [compressed] = FilterPanel.compressSolves([solve], [StepName.OLL]);
        expect(compressed.tps).toBeCloseTo(5);
    });

    test('falls back to the solve TPS when the selected steps record no time', () => {
        const solve = makeSolve({ tps: 42, steps: [makeStep(StepName.OLL, 0, { turns: 0 })] });
        const [compressed] = FilterPanel.compressSolves([solve], [StepName.OLL]);
        expect(compressed.tps).toBe(42);
    });

    test('falls back to the solve turn count when the selected steps have none', () => {
        const solve = makeSolve({ turns: 55, steps: [makeStep(StepName.OLL, 2, { turns: 0 })] });
        const [compressed] = FilterPanel.compressSolves([solve], [StepName.OLL]);
        expect(compressed.turns).toBe(55);
    });

    test('preserves identity and metadata fields', () => {
        const solve = makeSolve({ id: 'abc', session: 'Practice', scramble: "R U R'" });
        const [compressed] = FilterPanel.compressSolves([solve], [StepName.OLL]);
        expect(compressed.id).toBe('abc');
        expect(compressed.session).toBe('Practice');
        expect(compressed.scramble).toBe("R U R'");
        expect(compressed.source).toBe(solve.source);
        expect(compressed.date).toBe(solve.date);
    });

    test('produces a zero-time solve when no step matches', () => {
        const [compressed] = FilterPanel.compressSolves([makeSolve()], [StepName.CMLL]);
        expect(compressed.steps).toHaveLength(0);
        expect(compressed.time).toBe(0);
    });

    test('returns an empty array for no solves', () => {
        expect(FilterPanel.compressSolves([], [StepName.OLL])).toEqual([]);
    });
});

describe('FilterPanel.getStepOptionsForMethod', () => {
    test('returns the CFOP steps in solve order', () => {
        const options = FilterPanel.getStepOptionsForMethod(MethodName.CFOP);
        expect(options.map(o => o.value)).toEqual(Const.MethodSteps[MethodName.CFOP]);
    });

    test('uses the step name for both label and value', () => {
        const options = FilterPanel.getStepOptionsForMethod(MethodName.Roux);
        options.forEach(o => expect(o.label).toBe(o.value));
    });

    test('returns method-specific steps', () => {
        expect(FilterPanel.getStepOptionsForMethod(MethodName.ZZ).map(o => o.value))
            .toEqual([StepName.EOLINE, StepName.F2L, StepName.ZBLL]);
    });
});
