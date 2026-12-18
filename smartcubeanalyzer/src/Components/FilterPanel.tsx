import React from "react";
import { createPortal } from "react-dom";
import moment from "moment";
import DatePicker from "react-datepicker";
import Select from "react-select";
import { MultiSelect } from "react-multi-select-component";
import { CrossColor, FilterPanelProps, FilterPanelState, Filters, KeysOfType, MethodName, Option, OptionGroup, Solve, StepName } from "../Models/Types";
import { ChartPanel } from "./ChartPanel";
import { GroupedMultiSelect } from "./GroupedMultiSelect";
import { getMistakeMap, markMistakes } from "../Analysis/MistakeAnalysis";
import { DebouncedNumber } from '../../../shared/Components/DebouncedNumber';
import { FormControl, Row, Offcanvas, Col, Button, Container, Spinner } from 'react-bootstrap';
import { InfoTip } from '../../../shared/Components/InfoTip';
import { Const } from "../Models/Constants";
import { CalculateAllSessionOptions, CalculateBenchmarkTimes, CalculateWindowSize } from "../Helpers/CubeHelpers";
import ReactSwitch from "react-switch";
import { PageVisible } from '@cuberplus/navigation';
import { DEFAULT_SOLVE_LIMIT, latestSolves } from '../../../shared/Components/SolveLimit';
import { readDisabledMistakes } from '../../../shared/mistakes';
import { TOOLTIPS } from '../../../shared/tooltips';
import { compressSolves, deriveFilters, filterExclusion, markLuckiness } from '../Analysis/filterData';
import type { WorkerOutput } from '../Workers/chartWorker';

/** react-bootstrap's FormControl accepts input, select and textarea events, so borrow its own handler type. */
type FormControlChangeHandler = NonNullable<React.ComponentProps<typeof FormControl>['onChange']>;
type MultiFilterKey = KeysOfType<Filters, string[]>;

const defaultDateRange = (): Pick<Filters, 'startDate' | 'endDate'> => ({
    startDate: moment().subtract(5, 'years').startOf('day').toDate(),
    endDate: moment().endOf('day').toDate(),
});

function datePickerFormat(): string {
    return typeof navigator !== 'undefined' && /^en-US$/i.test(navigator.language ?? '') ? 'MM/dd/yyyy' : 'dd/MM/yyyy';
}

function DebouncedDate({ value, onChange, id, container }: { value: Date; onChange: (date: Date) => void; id: string; container: HTMLElement }) {
    const pending = React.useRef<ReturnType<typeof setTimeout>>();
    React.useEffect(() => {
        clearTimeout(pending.current);
        return () => clearTimeout(pending.current);
    }, [value]);
    return <DatePicker id={id} ariaLabelledBy={`filter-${id}`} selected={value} dateFormat={datePickerFormat()}
        onChangeRaw={() => clearTimeout(pending.current)}
        onChange={date => {
            clearTimeout(pending.current);
            if (date) pending.current = setTimeout(() => onChange(date), 450);
        }}
        popperContainer={({ children }) => createPortal(children, container)}
        popperProps={{ strategy: "fixed" }} />;
}

function numericView(solves: Solve[], values: Float64Array, steps: StepName[]): Solve[] {
    const cached = new Map<number, Solve>();
    return new Proxy(solves, { get(target, key) {
        const index = typeof key === 'string' ? Number(key) : -1;
        if (!Number.isInteger(index) || index < 0 || index >= target.length || String(index) !== key) return target[key as keyof Solve[]];
        let solve = cached.get(index);
        if (!solve) {
            const offset = index * 7;
            solve = { ...target[index], time: values[offset], turns: values[offset + 1], tps: values[offset + 2], recognitionTime: values[offset + 3],
                executionTime: values[offset + 4], preAufTime: values[offset + 5], postAufTime: values[offset + 6], steps: target[index].steps.filter(step => steps.includes(step.name)) };
            cached.set(index, solve);
        }
        return solve;
    } });
}

const COLOR_OPTIONS: Option<CrossColor>[] =
    [CrossColor.White, CrossColor.Yellow, CrossColor.Red, CrossColor.Orange, CrossColor.Blue, CrossColor.Green, CrossColor.Unknown]
        .map(x => ({ label: x, value: x }));

const SOURCE_OPTIONS: Option<Solve['source']>[] = [{ label: 'CuberPlus', value: 'timer' }, { label: 'Cubeast', value: 'cubeast' }, { label: 'Acubemy', value: 'acubemy' }];
const filterId = (title: string) => `filter-${title.replace(/\W/g, '')}`;

function defaultSelections(method: MethodName, sessions: Option[], bench: { goodTime: number, badTime: number }) {
    return {
        filters: {
            sources: SOURCE_OPTIONS.map(x => x.value),
            ...defaultDateRange(),
            fastestTime: 0,
            slowestTime: 300,
            crossColors: COLOR_OPTIONS.map(x => x.value),
            pllCases: Const.PllCases.map(x => x.value),
            ollCases: Const.OllCases.map(x => x.value),
            steps: Const.MethodSteps[method],
            solveCleanliness: Const.solveCleanliness.map(x => x.value),
            solveLuckiness: Const.solveLuckiness.map(x => x.value),
            method,
            sessions: sessions.map(x => x.value),
            lowestInspection: 0,
            highestInspection: 300,
        },
        chosenSteps: FilterPanel.getStepOptionsForMethod(method),
        autoWindowSize: true,
        autoBenchmarks: true,
        ...bench,
        useLogScale: false,
        use4SegmentTiming: false,
        chopAverages: true,
        chopPercentage: 5,
    };
}
function methodSelection(method: Option<MethodName>, filters: Filters) {
    return { method, filters: { ...filters, method: method.value, steps: Const.MethodSteps[method.value] },
        chosenSteps: FilterPanel.getStepOptionsForMethod(method.value) };
}

export class FilterPanel extends React.Component<FilterPanelProps, FilterPanelState> {
    static contextType = PageVisible;
    filterRevision = 0;
    state: FilterPanelState = {
        allSolves: [], recordSolves: [],
        filteredSolves: [],
        compressedSolves: [],
        lastAppliedSolves: [],
        lastAppliedFilters: null,
        lastAppliedWindowSize: Const.DefaultWindowSize,
        lastAppliedSolveLimit: DEFAULT_SOLVE_LIMIT,
        ...defaultSelections(MethodName.CFOP, [], { goodTime: 15, badTime: 20 }),
        tabKey: 1,
        windowSize: Const.DefaultWindowSize,
        pointsPerGraph: 100,
        showFilters: false,
        method: { label: MethodName.CFOP, value: MethodName.CFOP },
    }

    static passesFilters(solve: Solve, filters: Filters) {
        return !this.filterExclusion(solve, filters);
    }
    static filterExclusion(solve: Solve, filters: Filters): string { return filterExclusion(solve, filters, readDisabledMistakes()); }
    static exclusionSummary(solves: Solve[], filters: Filters, limit = 0, sessionFirst = false): string {
        const counts = new Map<string, number>(), disabled = readDisabledMistakes();
        if (sessionFirst && filters.sessions.length) { const total = solves.length; solves = solves.filter(solve => filters.sessions.includes(solve.session || 'Default')); if (solves.length < total) counts.set(TOOLTIPS.filterPanel.session, total - solves.length); }
        if (limit > 0 && solves.length > limit) counts.set(TOOLTIPS.filterPanel.outsideRecentWindow, solves.length - limit);
        for (const solve of latestSolves(solves, limit, solve => solve.date.getTime())) {
            const reason = filterExclusion(solve, filters, disabled);
            if (reason) counts.set(reason, (counts.get(reason) ?? 0) + 1);
        }
        return TOOLTIPS.filterPanel.exclusionSummary(counts);
    }

    static getMistakeMap = getMistakeMap;

    static markAllLuckiness = markLuckiness;

    static applyFiltersToSolves(allSolves: Solve[], filters: Filters, windowSize: number, prepared = false): Solve[] {
        const marked = this.markAllLuckiness(markMistakes(allSolves, windowSize, prepared)), disabled = readDisabledMistakes();
        return marked.filter(solve => !filterExclusion(solve, filters, disabled));
    }

    static compressSolves = compressSolves;

    static getDerivedStateFromProps(nextProps: FilterPanelProps, prevState: FilterPanelState) {
        const solveLimit = nextProps.solveLimit ?? DEFAULT_SOLVE_LIMIT;
        const scopeChanged = nextProps.sessionScope !== prevState.lastAppliedSession;
        const inputsUnchanged =
            nextProps.solves === prevState.lastAppliedSolves &&
            prevState.filters === prevState.lastAppliedFilters &&
            prevState.windowSize === prevState.lastAppliedWindowSize && solveLimit === prevState.lastAppliedSolveLimit && !scopeChanged && nextProps.mistakePreferences === prevState.lastMistakePreferences;

        const newState: FilterPanelState = { ...prevState, allSolves: nextProps.solves };
        if (inputsUnchanged) return newState;
        if (scopeChanged) newState.sessionOverride = false;

        const solvesChanged = nextProps.solves !== prevState.lastAppliedSolves;
        if (solvesChanged) {
            if (nextProps.suggestedMethod !== undefined) {
                Object.assign(newState, methodSelection(nextProps.suggestedMethod, newState.filters));
            }
            if (nextProps.suggestedSessions !== undefined && nextProps.sessionScope === undefined) {
                newState.filters = { ...newState.filters, sessions: nextProps.suggestedSessions.map(x => x.value) };
            }
            if (nextProps.suggestedWindowSize !== undefined) {
                newState.windowSize = nextProps.suggestedWindowSize;
            }
        }
        if (nextProps.sessionScope !== undefined && !newState.sessionOverride && (solvesChanged || scopeChanged)) {
            const sessions = nextProps.sessionScope ? [nextProps.sessionScope] : CalculateAllSessionOptions(nextProps.solves).map(option => option.value);
            newState.filters = { ...newState.filters, sessions };
        }
        if (!nextProps.resident) {
            const result = deriveFilters(nextProps.solves, { ...newState, solveLimit, sessionFirst: nextProps.sessionScope !== undefined, disabled: readDisabledMistakes() },
                { cache: false, prepared: solvesChanged && nextProps.preparedSolves === nextProps.solves });
            Object.assign(newState, { recordSolves: result.records, filteredSolves: result.filtered, compressedSolves: result.compressed,
                windowSize: result.windowSize, goodTime: result.goodTime, badTime: result.badTime });
        }
        newState.lastAppliedSolves = nextProps.solves;
        newState.lastAppliedFilters = newState.filters;
        newState.lastAppliedWindowSize = newState.windowSize;
        newState.lastAppliedSolveLimit = solveLimit;
        newState.lastAppliedSession = nextProps.sessionScope;
        newState.lastMistakePreferences = nextProps.mistakePreferences;
        return newState;
    }
    componentDidMount() { this.props.onStepsChange?.(this.state.filters.steps); this.props.onSessionsChange?.(this.state.filters.sessions, false); }
    componentDidUpdate(_props: FilterPanelProps, previous: FilterPanelState) {
        if (previous.filters.steps !== this.state.filters.steps) this.props.onStepsChange?.(this.state.filters.steps);
        if (previous.filters.sessions !== this.state.filters.sessions) this.props.onSessionsChange?.(this.state.filters.sessions, _props.solves === this.props.solves && _props.sessionScope === this.props.sessionScope);
    }
    private numericValues?: Float64Array;
    private numericSource?: Solve[];
    private derived = async (result: NonNullable<WorkerOutput['derived']>) => {
        const all = this.props.solves, filters = this.state.filters, windowSize = this.state.windowSize;
        if (result.indices.some(index => index >= all.length) || result.records.some(index => index >= all.length)) return;
        const facts = new Map(result.recent?.map(solve => [solve.id, solve]));
        const at = (index: number) => facts.has(all[index].id) ? { ...all[index], ...facts.get(all[index].id) } : all[index];
        const filtered = Array.from(result.indices, at), records = Array.from(result.records, at);
        const values = result.values ?? (result.reuseValues && this.numericSource === all ? this.numericValues : undefined);
        const compressed = values ? numericView(filtered, values, filters.steps) : compressSolves(markLuckiness(filtered), filters.steps);
        if (all !== this.props.solves || filters !== this.state.filters || windowSize !== this.state.windowSize) return;
        if (result.values) { this.numericValues = result.values; this.numericSource = all; }
        await new Promise<void>(resolve => this.setState({ filteredSolves: filtered, compressedSolves: compressed,
            recordSolves: records, exclusionSummary: result.exclusions, hasStepTimings: result.hasStepTimings,
            windowSize: result.windowSize, goodTime: result.goodTime, badTime: result.badTime }, resolve));
    };

    /** Filters own the selection; labels come from the available options, in selection order. */
    selectedOptions(filterKey: MultiFilterKey, options: Option[]): Option[] {
        return this.state.filters[filterKey].map(value => options.find(option => option.value === value) ?? { label: value, value });
    }

    setMulti(filterKey: MultiFilterKey, selectedList: Option[]) {
        this.setFilter(filterKey, selectedList.map(x => x.value));
    }

    setFilter<K extends keyof Filters>(filterKey: K, value: Filters[K]) {
        this.setState(prev => ({ ...prev, filters: { ...prev.filters, [filterKey]: value }, sessionOverride: filterKey === 'sessions' || prev.sessionOverride }));
    }

    setNumberFilter(filterKey: KeysOfType<Filters, number>, event: Parameters<FormControlChangeHandler>[0]) {
        this.setFilter(filterKey, parseInt(event.target.value));
    }

    setField<K extends keyof FilterPanelState>(stateKey: K, value: FilterPanelState[K]) {
        this.setState(prev => ({ ...prev, [stateKey]: value }));
    }

    setNumberField(stateKey: KeysOfType<FilterPanelState, number>, event: Parameters<FormControlChangeHandler>[0]) {
        const raw = event.target.value;
        this.setField(stateKey, stateKey === 'chopPercentage' ? Math.max(0, Math.min(49, Number(raw) || 0))
            : stateKey === 'windowSize' ? Math.max(5, Number(raw) || 5) : parseInt(raw));
    }

    chosenStepsChanged(selectedList: Option<StepName>[]) {
        const selectedSteps: StepName[] = selectedList.map(x => x.value);
        const allSteps = Const.MethodSteps[this.state.filters.method];

        selectedSteps.sort((a, b) => (allSteps.indexOf(a) + 1 || Number.MAX_VALUE) - (allSteps.indexOf(b) + 1 || Number.MAX_VALUE));

        this.setState({
            filters: { ...this.state.filters, steps: selectedSteps },
            chosenSteps: selectedList
        })
    }

    static toOptions<T extends string>(values: readonly T[]): Option<T>[] {
        return values.map(x => ({ label: x, value: x }));
    }

    static getStepOptionsForMethod(method: MethodName) { return FilterPanel.toOptions(Const.MethodSteps[method]); }
    getMethodOptions(): Option<MethodName>[] { return FilterPanel.toOptions(Object.values(MethodName)); }

    private sessionOptions?: { solves: Solve[]; options: Option[] };
    getSessionOptions() {
        if (this.sessionOptions?.solves !== this.props.solves) this.sessionOptions = { solves: this.props.solves, options: CalculateAllSessionOptions(this.props.solves) };
        return this.sessionOptions.options;
    }

    methodChanged(newValue: Option<MethodName> | null) {
        if (!newValue) return;
        const newMethod = newValue.value;
        this.setState(methodSelection(newValue, this.state.filters));
        this.props.onMethodChange?.(newMethod);
    }

    applyStepsPreset(steps: StepName[]) { this.chosenStepsChanged(FilterPanel.toOptions(steps)); }

    setAutoWindowSize(checked: boolean) {
        this.setState(previous => ({ autoWindowSize: checked, windowSize: checked ? CalculateWindowSize(previous.filteredSolves.length) : previous.windowSize }));
    }

    setAutoBenchmarks(checked: boolean) {
        if (this.props.resident) { this.setState({ autoBenchmarks: checked }); return; }
        const baseSolves = this.state.filteredSolves.length > 0 ? this.state.filteredSolves : this.state.allSolves;
        this.setState(previous => ({ autoBenchmarks: checked, ...(checked ? CalculateBenchmarkTimes(baseSolves) : { goodTime: previous.goodTime, badTime: previous.badTime }) }));
    }

    tabSelect(key: number) { this.setField('tabKey', key); }

    showFilters() { this.setField('showFilters', true); }

    hideFilters() { this.setField('showFilters', false); }

    resetFilters() {
        this.filterRevision++;
        const solves = this.state.allSolves;
        const sessions = this.props.sessionScope ? [{ label: this.props.sessionScope, value: this.props.sessionScope }] : CalculateAllSessionOptions(solves);
        this.setState({ ...defaultSelections(this.state.method.value, sessions, this.props.resident ? this.state : CalculateBenchmarkTimes(solves)), sessionOverride: false });
    }

    createFilterHtml(filter: JSX.Element, title: string, tooltip: string): JSX.Element {
        return <fieldset className="filter-card">
            <legend><span id={filterId(title)}>{title}</span><InfoTip>{tooltip}</InfoTip></legend>{filter}
        </fieldset>;
    }

    multiFilter(options: Option[], filterKey: MultiFilterKey, title: string, tooltip: string): JSX.Element {
        return this.createFilterHtml(<MultiSelect options={options} value={this.selectedOptions(filterKey, options)} onChange={(selected: Option[]) => this.setMulti(filterKey, selected)} labelledBy={filterId(title)} />, title, tooltip);
    }

    groupedMultiFilter(groups: OptionGroup[], filterKey: MultiFilterKey, title: string, tooltip: string): JSX.Element {
        return this.createFilterHtml(<GroupedMultiSelect groups={groups} value={this.selectedOptions(filterKey, groups.flatMap(group => group.options))} onChange={selected => this.setMulti(filterKey, selected)} labelledBy={filterId(title)} />, title, tooltip);
    }

    rangeFilter(
        max: string, fields: [KeysOfType<Filters, number>, string][],
        title: string, tooltip: string): JSX.Element {
        return this.createFilterHtml(<div className="row">
            {fields.map(([field, id], index) => <div className="form-outline col-6" key={id}>
                <label htmlFor={id}>{index === 0 ? 'Minimum' : 'Maximum'} (s)</label>
                <DebouncedNumber min="0" max={max} id={id} aria-label={`${title} ${index === 0 ? 'minimum' : 'maximum'}`} value={this.state.filters[field]} onChange={event => this.setNumberFilter(field, event)} />
            </div>)}
        </div>, title, tooltip);
    }

    autoFilter(
        auto: 'autoWindowSize' | 'autoBenchmarks', fields: KeysOfType<FilterPanelState, number>[], min: string, max: string,
        title: string, tooltip: string): JSX.Element {
        return this.createFilterHtml(<div className="row align-items-center g-2">
            <div className="col-auto d-flex align-items-center gap-2"><label htmlFor={auto} className="small">Auto</label>
                <ReactSwitch id={auto} checked={this.state[auto]} onChange={checked => auto === 'autoWindowSize' ? this.setAutoWindowSize(checked) : this.setAutoBenchmarks(checked)} /></div>
            {fields.map(field => <div className="col" key={field}>
                <label htmlFor={field}>{fields.length > 1 ? field === 'goodTime' ? 'Good (s)' : 'Bad (s)' : 'Solves'}</label>
                <DebouncedNumber min={min} max={max} id={field} aria-label={fields.length > 1 ? field === 'goodTime' ? 'Good solve time' : 'Bad solve time' : title} value={this.state[field]} onChange={event => this.setNumberField(field, event)} disabled={this.state[auto]} />
            </div>)}
        </div>, title, tooltip);
    }

    switchFilter(id: string, checked: boolean, onChange: (v: boolean) => void, title: string, tooltip: string): JSX.Element {
        return this.createFilterHtml(<ReactSwitch id={id} aria-labelledby={filterId(title)} checked={checked} onChange={onChange} />, title, tooltip);
    }

    render() {
        const container = document.querySelector<HTMLElement>('.site-page--smartcubeanalyzer') ?? document.body;
        let filters: JSX.Element = (<></>);
        if (this.state.allSolves.length > 0) {
            filters = (
                <Container>
                    {this.createFilterHtml(
                        <></>,
                        `Showing ${this.state.filteredSolves.length} / ${this.state.allSolves.length} solves`,
                        this.state.showFilters ? this.state.exclusionSummary ?? FilterPanel.exclusionSummary(this.state.allSolves, this.state.filters, this.props.solveLimit ?? DEFAULT_SOLVE_LIMIT, this.props.sessionScope !== undefined) : TOOLTIPS.filterPanel.openFilters
                    )}

                    <details open className="filter-group"><summary>Basics</summary>
                    {this.createFilterHtml(<Select classNamePrefix="method-select" aria-labelledby={filterId('Which Method?')} options={this.getMethodOptions()} value={this.state.method} onChange={this.methodChanged.bind(this)} />, "Which Method?", TOOLTIPS.filterPanel.whichMethod)}
                    {this.multiFilter(this.getSessionOptions(), 'sessions', "Which Sessions?", TOOLTIPS.filterPanel.whichSessions)}
                    {this.multiFilter(SOURCE_OPTIONS, 'sources', "Source", TOOLTIPS.filterPanel.source2)}
                    {([['startDate', 'Start'], ['endDate', 'End']] as const).map(([field, label]) => <React.Fragment key={field}>{this.createFilterHtml(
                        <><label id={`filter-${field}`} htmlFor={field}>{label} date</label><DebouncedDate id={field} value={this.state.filters[field]} onChange={date => this.setFilter(field, date)} container={container} /></>,
                        `Pick ${label} Date`, TOOLTIPS.filterPanel.chooseDate(label.toLowerCase())
                    )}</React.Fragment>)}
                    {this.createFilterHtml(
                        <MultiSelect options={FilterPanel.getStepOptionsForMethod(this.state.filters.method)} value={this.state.chosenSteps} onChange={this.chosenStepsChanged.bind(this)} labelledBy={filterId('Which step to drill down?')} />,
                        "Which step to drill down?",
                        TOOLTIPS.filterPanel.whichStepToDrillDown
                    )}
                    </details>

                    <details className="filter-group"><summary>Cases and solve quality</summary>
                    {this.groupedMultiFilter(Const.PllGroups, 'pllCases', "PLL Cases", TOOLTIPS.filterPanel.pllCases)}
                    {this.groupedMultiFilter(Const.OllGroups, 'ollCases', "OLL Cases", TOOLTIPS.filterPanel.ollCases)}
                    {this.multiFilter(Const.solveCleanliness, 'solveCleanliness', "Solve Cleanliness", TOOLTIPS.filterPanel.solveCleanliness2)}
                    {this.multiFilter(Const.solveLuckiness, 'solveLuckiness', "Solve Luckiness", TOOLTIPS.filterPanel.solveLuckiness2)}
                    {this.multiFilter(COLOR_OPTIONS, 'crossColors', "Cross Color", TOOLTIPS.filterPanel.crossColor2)}

                    {this.rangeFilter("300", [['fastestTime', 'fastestSolve'], ['slowestTime', 'slowestSolve']],
                        "Solve Times",
                        TOOLTIPS.filterPanel.solveTimes
                    )}

                    {this.rangeFilter("100000", [['lowestInspection', 'lowestInspection'], ['highestInspection', 'highestInspection']],
                        "Inspection Time",
                        TOOLTIPS.filterPanel.inspectionTime2
                    )}
                    </details>

                    <details className="filter-group"><summary>Chart settings</summary>
                    {this.autoFilter('autoWindowSize', ['windowSize'], "5", "10000",
                        "Sliding Window Size",
                        TOOLTIPS.filterPanel.slidingWindowSize
                    )}

                    {this.createFilterHtml(
                        <DebouncedNumber min="5" max="10000" id="pointsPerGraph" aria-labelledby={filterId('Points Per Graph')} value={this.state.pointsPerGraph} onChange={e => this.setNumberField('pointsPerGraph', e)} />,
                        "Points Per Graph",
                        TOOLTIPS.filterPanel.pointsPerGraph
                    )}

                    {this.switchFilter("useLogScale", this.state.useLogScale, checked => this.setField('useLogScale', checked),
                        "Use Logarithmic Scale",
                        TOOLTIPS.filterPanel.useLogarithmicScale
                    )}

                    {this.switchFilter("use4SegmentTiming", this.state.use4SegmentTiming, checked => this.setField('use4SegmentTiming', checked),
                        "4-Segment Timing",
                        TOOLTIPS.filterPanel.segmentTiming
                    )}

                    {this.autoFilter('autoBenchmarks', ['goodTime', 'badTime'], "0", "300",
                        "Benchmarks",
                        TOOLTIPS.filterPanel.benchmarks
                    )}

                    {this.createFilterHtml(
                        <div className="row align-items-center g-2">
                            <div className="col-auto d-flex align-items-center"><ReactSwitch id="chopAverages" aria-label="Chop rolling average" checked={this.state.chopAverages} onChange={checked => this.setField('chopAverages', checked)} /></div>
                            <div className="col"><DebouncedNumber id="chopPercentage" aria-label="Chop percentage per end" min="0" max="49" step="1" value={this.state.chopPercentage} disabled={!this.state.chopAverages} onChange={event => this.setNumberField('chopPercentage', event)} /></div>
                        </div>,
                        "Chop Rolling Average",
                        TOOLTIPS.filterPanel.chopRollingAverage
                    )}

                    </details>
                </Container>
            )
        }

        let analysis: JSX.Element = (<></>)
        if (this.state.allSolves.length > 0) {
            analysis = (
                <div>
                    <Row className="mt-3">
                        <Col>
                            <ChartPanel
                                resident={this.props.resident} sourceSolves={this.props.solves} onDerived={this.derived} hasStepTimings={this.props.resident ? this.state.hasStepTimings : undefined}
                                filterWork={{ filters: this.state.filters, windowSize: this.state.windowSize, autoWindowSize: this.state.autoWindowSize, autoBenchmarks: this.state.autoBenchmarks,
                                    goodTime: this.state.goodTime, badTime: this.state.badTime, solveLimit: this.props.solveLimit ?? DEFAULT_SOLVE_LIMIT,
                                    sessionFirst: this.props.sessionScope !== undefined, disabled: this.props.mistakePreferences?.split(',').filter(Boolean) ?? [] }}
                                windowSize={this.state.windowSize}
                                solves={this.state.compressedSolves} recordSolves={this.state.recordSolves}
                                pointsPerGraph={this.state.pointsPerGraph}
                                methodName={this.state.filters.method}
                                goodTime={this.state.goodTime}
                                badTime={this.state.badTime}
                                steps={this.state.filters.steps}
                                useLogScale={this.state.useLogScale}
                                use4SegmentTiming={this.state.use4SegmentTiming}
                                chopAverages={this.state.chopAverages}
                                chopPercentage={this.state.chopPercentage}
                                onReady={this.props.onReady}
                            />
                        </Col>
                    </Row>
                </div >
            );
        }

        const loading = this.props.isParsing && this.state.allSolves.length === 0 ? (
            <Container className="py-5 text-center">
                <Spinner animation="border" role="status" />
                <div className="mt-3">Parsing CSV and preparing charts...</div>
            </Container>
        ) : null;

        const f = this.state.filters, dates = defaultDateRange();
        const activeFilters = [
            f.sources.length !== SOURCE_OPTIONS.length, f.sessions.length > 0 && f.sessions.length !== this.getSessionOptions().length,
            f.startDate.getTime() !== dates.startDate.getTime() || f.endDate.getTime() !== dates.endDate.getTime(),
            f.steps.length !== Const.MethodSteps[f.method].length, f.crossColors.length !== COLOR_OPTIONS.length,
            f.pllCases.length !== Const.PllCases.length, f.ollCases.length !== Const.OllCases.length,
            f.solveCleanliness.length !== Const.solveCleanliness.length, f.solveLuckiness.length !== Const.solveLuckiness.length,
            f.fastestTime !== 0 || f.slowestTime !== 300, f.lowestInspection !== 0 || f.highestInspection !== 300,
        ].filter(Boolean).length;
        const source = this.props.source ?? 'Shown solves', demo = source.startsWith('Demo:');
        return (
            <div className="body">
                <section className="dashboard">
                    <Offcanvas container={container} aria-labelledby="analyzer-filter-title" show={this.state.showFilters && this.context !== false} onHide={this.hideFilters.bind(this)}>
                        <Offcanvas.Header closeButton>
                            <Offcanvas.Title id="analyzer-filter-title" className="me-3">Filters</Offcanvas.Title>
                            <Button variant="outline-secondary" size="sm" onClick={this.resetFilters.bind(this)}>
                                Reset filters
                            </Button>
                        </Offcanvas.Header>
                        <Offcanvas.Body key={this.filterRevision}>
                            {filters}
                        </Offcanvas.Body>
                    </Offcanvas>
                    {loading}
                    {this.state.allSolves.length > 0 && <>
                        <div className="analysis-summary">
                            <div className="analysis-context"><span className={demo ? 'analysis-demo' : ''}>{demo ? <>Demo<InfoTip icon={'\u26a0'}>{TOOLTIPS.filterPanel.demo}</InfoTip></> : source}</span><strong>{this.state.filteredSolves.length.toLocaleString()} / {this.state.allSolves.length.toLocaleString()} solves</strong><InfoTip>{demo ? TOOLTIPS.filterPanel.scope : TOOLTIPS.filterPanel.scopeAlternative}</InfoTip></div>
                            <button className="btn btn-primary" aria-label={activeFilters ? `Open filters, ${activeFilters} active` : 'Open filters'} onClick={() => this.showFilters()}>Edit filters{activeFilters > 0 && ` (${activeFilters})`}</button>
                        </div>
                        {this.props.presets}
                    </>}
                    {analysis}
                </section>
            </div >
        )
    }
}