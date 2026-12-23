import { ReactNode, useId, useState } from "react";
import { Card, CardText, Col, Tooltip } from "react-bootstrap";
import { InfoTip } from '../../../shared/Components/InfoTip';
import type { TooltipItem } from "chart.js";
import { ChartType, StepName } from "../Models/Types";
import { DARK_AXIS_COLORS } from "./ChartColors";
import { Const } from "../Models/Constants";
import caseImages from '../../../src/database/caseImages.json';
import { formatSeconds } from '../../../shared/display';
import { TOOLTIPS } from '../../../shared/tooltips';

/** Only known cases from user-supplied CSVs get database links; skipped steps do not. */
export function databaseCaseUrl(step: StepName, caseName: string): string | null {
    const cases = step === StepName.OLL ? Const.OllCases
        : step === StepName.PLL ? Const.PllCases
        : [];
    if (caseName === "Solved") return null;
    const known = step.startsWith('F2L') ? Object.hasOwn(caseImages, `F2L-${caseName}`) : cases.some(c => c.value === caseName);
    if (!known) return null;
    return `/database/#${step.startsWith('F2L') ? 'F2L' : step}-${caseName}`;
}

export function createTooltip(description: string) { return <Tooltip id="tooltip">{description}</Tooltip>; }

export function ChartCard({ children, title, tooltip, label = title, scrollable = false, explorer }: {
    children: ReactNode; title: string; tooltip?: string; label?: string; scrollable?: boolean; explorer?: ReactNode;
}) {
    const [expanded, setExpanded] = useState(false);
    const id = useId();
    return <Col className={expanded ? 'col-12' : 'col-12 col-md-6'}>
        <Card as="section" aria-label={label} className={`p-2 p-md-3 shadow-sm${expanded ? ' chart-card-expanded' : ''}`}>
            <div className="chart-heading d-flex align-items-start gap-2 mb-3">
                <CardText as="h2" className="fs-6 lh-base fw-bold flex-grow-1 mb-0">{title}{tooltip && <InfoTip>{tooltip}</InfoTip>}</CardText>
                {explorer}
                <button type="button" className="btn btn-sm btn-outline-secondary d-none d-md-block flex-shrink-0" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>{expanded ? 'Collapse' : 'Expand'}</button>
            </div>
            <div id={id} role="group" aria-label={`${label} details`} className={`ratio ratio-4x3${scrollable ? ' chart-card-scroll' : ''}`}>
                {scrollable ? <div className="overflow-auto">{children}</div> : children}
            </div>
        </Card>
    </Col>;
}

export function buildChartHtml(chart: JSX.Element, title: string, tooltip: string, explorer?: ReactNode): JSX.Element {
    return <ChartCard key={title} title={title} tooltip={tooltip} explorer={explorer}>{chart}</ChartCard>;
}

interface ScaleTitle { display?: boolean; text?: string; color?: string; }
interface ScaleGrid { color?: string; }
interface ScaleTicks { autoSkip?: boolean; minRotation?: number; maxRotation?: number; autoSkipPadding?: number; color?: string; precision?: number; callback?: (value: string | number) => string; }

interface ScaleOptions {
    title?: ScaleTitle;
    grid?: ScaleGrid;
    ticks?: ScaleTicks;
    stacked?: boolean;
    type?: 'linear' | 'logarithmic' | 'timeseries';
    bounds?: 'data';
    timeseries?: { units: string; displayFormats: Record<string, string> };
}

export interface CubeChartOptions {
    maintainAspectRatio: boolean;
    spanGaps?: boolean;
    scales?: Record<string, ScaleOptions>;
}

/**
 * Bar-only, and kept separate from CubeChartOptions because a TooltipItem<'bar'>
 * callback is not assignable to the line charts that share the base options.
 */
export interface CaseChartOptions extends CubeChartOptions {
    interaction: { mode: 'index'; intersect: boolean };
    plugins: {
        tooltip: {
            itemSort: (a: TooltipItem<'bar'>, b: TooltipItem<'bar'>) => number;
            callbacks: {
                beforeBody: (items: TooltipItem<'bar'>[]) => string;
                label: (item: TooltipItem<'bar'>) => string;
            };
        };
    };
}

/**
 * The legend spells out which window each segment covers, which makes for a very
 * wide tooltip. "Average recognition time for each case in past 1000 solves" and
 * "Recognition (past 1000)" both become "Recognition".
 */
export function shortSegmentName(datasetLabel: string): string {
    const verbose = /^Average (.+?) time for each case/i.exec(datasetLabel);
    if (verbose === null) return datasetLabel.replace(/\s*\(past .*$/, '');
    return verbose[1].charAt(0).toUpperCase() + verbose[1].slice(1);
}

/**
 * The per-case chart stacks recognition against its execution segments, and
 * execution is split further into pre-AUF / execution / post-AUF when 4-segment
 * timing is on. Hovering one segment only tells a solver part of the story, so
 * the whole bar is shown at once: the total first, then one line per segment in
 * the order they are stacked from the top down, each keeping its bar's colour.
 */
export function withCaseTooltip(options: CubeChartOptions, precision = 3): CaseChartOptions {
    return {
        ...options,
        // Hovering anywhere in a case's column describes the whole bar, rather
        // than only the segment directly under the cursor.
        interaction: { mode: 'index', intersect: false },
        plugins: {
            tooltip: {
                // Recognition is drawn at the bottom of the bar, so reversing
                // the datasets reads the column from the top down.
                itemSort: (a: TooltipItem<'bar'>, b: TooltipItem<'bar'>) => b.datasetIndex - a.datasetIndex,
                callbacks: {
                    beforeBody: (items: TooltipItem<'bar'>[]) => {
                        let total = 0;
                        for (const item of items) total += Number(item.parsed.y);
                        return TOOLTIPS.chartHelpers.totalTime(formatSeconds(total, precision));
                    },
                    label: (item: TooltipItem<'bar'>) => TOOLTIPS.chartHelpers.segmentTime(shortSegmentName(item.dataset.label ?? ''), formatSeconds(Number(item.parsed.y), precision)),
                },
            },
        },
    };
}

const darkScaleOptions = {
    grid: { color: DARK_AXIS_COLORS.grid },
    ticks: { color: DARK_AXIS_COLORS.label },
    title: { color: DARK_AXIS_COLORS.label },
};

function applyDarkScaleOptions(scales: Record<string, ScaleOptions>): void {
    for (const [key, s] of Object.entries(scales)) {
        scales[key] = {
            ...s,
            grid: { ...s.grid, ...darkScaleOptions.grid },
            ticks: { ...s.ticks, ...darkScaleOptions.ticks },
            title: { ...s.title, ...darkScaleOptions.title },
        };
    }
}

export function createOptions(chartType: ChartType, xAxis: string, yAxis: string, useLogScale: boolean, isStacked: boolean = true, isDateChart: boolean = false, isDark: boolean = false): CubeChartOptions {
    const chartOptions: CubeChartOptions = { maintainAspectRatio: false };

    if (chartType === ChartType.Doughnut) return chartOptions;

    if (chartType !== ChartType.Line && chartType !== ChartType.Bar) {
        console.log("Unknown chart type: " + chartType);
        return chartOptions;
    }

    let x: ScaleOptions = { title: { display: true, text: xAxis } };
    const y: ScaleOptions = { title: { display: true, text: yAxis } };
    if (xAxis.endsWith('(s)')) x.ticks = { callback: function(this: { getLabelForValue(value: number): string }, value) { const label = this.getLabelForValue(Number(value)); return Number.isFinite(Number(label)) ? yAxis === 'Count' ? String(Math.round(Number(label))) : formatSeconds(Number(label)) : label; } };
    if (yAxis.endsWith('(s)')) y.ticks = { callback: value => formatSeconds(Number(value)) }; else if (yAxis === 'Count') y.ticks = { precision: 0, callback: value => Number.isInteger(Number(value)) ? String(value) : '' };
    if (chartType === ChartType.Line) {
        chartOptions.spanGaps = true;
        if (isDateChart) {
            x = { ...x, type: 'timeseries', timeseries: { units: 'quarter', displayFormats: { quarter: 'MMM yyyy' } } };
        } else if (xAxis === 'Solve Number') { x = { ...x, type: 'linear', bounds: 'data', ticks: { precision: 0 } }; }
    } else {
        x.stacked = isStacked;
        x.ticks = { ...x.ticks, autoSkip: true, maxRotation: 45 };
        y.stacked = isStacked;
    }

    x.ticks = { ...x.ticks, autoSkip: true, minRotation: 55, maxRotation: 55, autoSkipPadding: 12 };
    if (useLogScale) y.type = 'logarithmic';

    chartOptions.scales = { x, y };
    if (isDark) applyDarkScaleOptions(chartOptions.scales);

    return chartOptions;
}