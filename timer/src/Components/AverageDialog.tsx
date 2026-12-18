import { useContext, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { SettingsContext, usePageDialog } from '@cuberplus/navigation';
import { useSolveMetrics } from '../../../shared/statistics/useSolveMetrics';

const columns = [
  { key: 'number', label: 'Solve' }, { key: 'time', label: 'Time' },
  { key: 'turns', label: 'Turns' }, { key: 'tps', label: 'TPS' },
  { key: 'fluency', label: 'Fluency' },
  { key: 'date', label: 'Date' },
] as const;
type Column = typeof columns[number]['key'];
import { formatSeconds, streakDate } from '../../../shared/display';
import { TOOLTIPS } from '../../../shared/tooltips';
const format = (value: number | 'DNF', precision: 2 | 3) => value === 'DNF' ? value : `${formatSeconds(value, precision)}s`;
const OVERSCAN = 8;
const VIRTUAL_THRESHOLD = 1000;

// Keep the dialog's native scroll area; spacer rows stand in for unmounted solves.
function useAverageWindow<T>(count: number, order: AverageRow<T>[], precision: 2 | 3) {
  const body = useRef<HTMLTableSectionElement>(null);
  const heights = useRef(new Map<number, number>());
  const measurement = useRef<{ order: AverageRow<T>[]; key: string } | null>(null);
  const [estimate, setEstimate] = useState(46);
  const [revision, setRevision] = useState(0);
  const [range, setRange] = useState({ start: 0, end: 32 });
  const virtual = count >= VIRTUAL_THRESHOLD;
  const offsets = useMemo(() => {
    const result = [0];
    for (let index = 0; index < count; index++) result.push(result[index] + (heights.current.get(index) ?? estimate));
    return result;
  }, [count, estimate, revision]);
  useLayoutEffect(() => {
    heights.current.clear();
    measurement.current = null;
    setRevision(value => value + 1);
  }, [order]);
  useLayoutEffect(() => {
    if (!virtual || !body.current) return;
    const element = body.current;
    const scroller = element.closest('dialog') ?? document.documentElement;
    let frame = 0;
    const update = () => {
      const top = element.getBoundingClientRect().top;
      const viewport = scroller === document.documentElement
        ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
      const find = (position: number) => {
        let low = 0, high = count;
        while (low < high) {
          const middle = (low + high) >>> 1;
          if (offsets[middle + 1] <= position) low = middle + 1;
          else high = middle;
        }
        return low;
      };
      const start = Math.max(0, Math.min(count - 1, find(viewport.top - top)) - OVERSCAN);
      const end = Math.min(count, Math.max(start + 1, find(viewport.bottom - top) + OVERSCAN + 1));
      setRange(previous => previous.start === start && previous.end === end ? previous : { start, end });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; update(); });
    };
    let width = scroller.clientWidth;
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => {
      if (width !== scroller.clientWidth) {
        width = scroller.clientWidth;
        heights.current.clear();
        setRevision(value => value + 1);
      }
      schedule();
    });
    observer?.observe(scroller);
    scroller.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    update();
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      scroller.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [virtual, count, offsets]);
  useLayoutEffect(() => {
    if (!virtual || !body.current) return;
    let changed = false;
    const timeCell = body.current.querySelector<HTMLButtonElement>('td .average-cell');
    const plainCell = body.current.querySelector<HTMLButtonElement>('td:nth-of-type(2) .average-cell');
    const plainHeight = plainCell?.getBoundingClientRect().height ?? 0;
    let baseHeight = estimate;
    if (timeCell && plainHeight > 0) {
      const style = getComputedStyle(timeCell);
      const border = parseFloat(getComputedStyle(timeCell.parentElement!).borderBottomWidth) || 0;
      baseHeight = Math.round((plainHeight + border) * 64) / 64;
      const available = timeCell.getBoundingClientRect().width - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
      const badge = body.current.closest('table')?.querySelector('.average-sizing .badge');
      const badgeStyle = badge ? getComputedStyle(badge) : null;
      const key = [precision, baseHeight, available, style.font, style.lineHeight,
        badgeStyle?.font, badgeStyle?.paddingLeft, badgeStyle?.paddingRight, badgeStyle?.marginLeft].join('|');
      if (available > 0 && (measurement.current?.order !== order || measurement.current.key !== key)) {
        heights.current.clear();
        measurement.current = { order, key };
        changed = true;
        const context = badgeStyle && typeof CanvasRenderingContext2D !== 'undefined'
          ? document.createElement('canvas').getContext('2d') : null;
        if (context && badgeStyle) {
          // Account for wrapped penalties before those rows enter the window, so the scrollbar does not grow later.
          const lineHeight = parseFloat(style.lineHeight);
          const badgeSpacing = [badgeStyle.paddingLeft, badgeStyle.paddingRight, badgeStyle.marginLeft, badgeStyle.marginRight]
            .reduce((sum, value) => sum + (parseFloat(value) || 0), 0);
          order.forEach((row, index) => {
            if (!row.penalty) return;
            context.font = badgeStyle.font;
            const badgeWidth = context.measureText(`+${row.penalty}`).width + badgeSpacing;
            context.font = style.font;
            const value = format(row.time, precision);
            const valueWidth = context.measureText(row.trimmed ? `(${value})` : value).width;
            if (Number.isFinite(lineHeight) && valueWidth + badgeWidth > available)
              heights.current.set(index, Math.round((baseHeight + lineHeight) * 64) / 64);
          });
        }
      }
    }
    body.current.querySelectorAll<HTMLTableRowElement>('tr[data-average-index]').forEach(row => {
      let contentHeight = 0;
      row.querySelectorAll('button').forEach(button => { contentHeight = Math.max(contentHeight, button.getBoundingClientRect().height); });
      // Collapsed borders at a spacer edge are only half a border, not a shorter solve.
      const measured = contentHeight ? contentHeight + (parseFloat(getComputedStyle(row.cells[0]).borderBottomWidth) || 0) : row.getBoundingClientRect().height;
      const height = Math.round(measured * 64) / 64;
      const index = Number(row.dataset['averageIndex']);
      if (height > 0 && heights.current.get(index) !== height) {
        heights.current.set(index, height);
        changed = true;
      }
    });
    if (!plainHeight) {
      for (const height of heights.current.values()) baseHeight = Math.min(baseHeight, height);
    }
    if (baseHeight !== estimate) setEstimate(baseHeight);
    if (changed) setRevision(value => value + 1);
  });
  return { body, virtual, offsets, start: virtual ? Math.min(range.start, Math.max(0, count - 1)) : 0,
    end: virtual ? Math.min(count, range.end) : count, setRange };
}

export interface AverageRow<T> {
  solve: T;
  number: number;
  time: number | 'DNF'; // Seconds, normalized by each app's adapter.
  turns: number;
  tps: number | null;
  fluency?: number | null;
  trimmed: 'best' | 'worst' | null;
  penalty?: number;
  date?: number;
}

interface AverageDetailsProps<T> {
  rows: AverageRow<T>[];
  time: number | 'DNF';
  precision: 2 | 3;
  view: (solve: T) => void;
  title?: string;
  share?: ReactNode;
  showDate?: boolean;
  metricContext?: T[];
}

export function AverageDetails<T>({ rows, time, precision, view, title, share, showDate, metricContext, heading, closeButton }: AverageDetailsProps<T> & {
  heading: string;
  closeButton?: ReactNode;
}) {
  const { showFluency } = useContext(SettingsContext);
  const visibleColumns = columns.filter(column => (showDate || column.key !== 'date') && (showFluency || column.key !== 'fluency'));
  const solves = useMemo(() => metricContext ?? rows.map(row => row.solve), [rows, metricContext]);
  const metrics = useSolveMetrics(solves);
  const [sort, setSort] = useState<{ column: Column; direction: 'ascending' | 'descending' }>({ column: 'number', direction: 'ascending' });
  const date = useMemo(() => {
    let latest = -Infinity;
    for (const row of rows) if (row.date !== undefined && Number.isFinite(row.date)) latest = Math.max(latest, row.date);
    return latest === -Infinity ? null : new Date(latest);
  }, [rows]);
  const ordered = useMemo(() => [...rows].sort((a, b) => {
    const left = sort.column === 'fluency' ? metrics.get(a.solve)?.fluency : a[sort.column], right = sort.column === 'fluency' ? metrics.get(b.solve)?.fluency : b[sort.column];
    if (left == null || right == null) return left === right ? a.number - b.number : left == null ? 1 : -1;
    const x = left === 'DNF' ? Infinity : left, y = right === 'DNF' ? Infinity : right;
    return (x === y ? 0 : x < y ? -1 : 1) * (sort.direction === 'ascending' ? 1 : -1) || a.number - b.number;
  }), [rows, sort, metrics]);
  const windowed = useAverageWindow(ordered.length, ordered, precision);
  const [focused, setFocused] = useState<number | null>(null);
  const focusedIndex = useMemo(() => focused === null ? -1 : ordered.findIndex(row => row.number === focused), [focused, ordered]);
  const indices = Array.from({ length: Math.max(0, windowed.end - windowed.start) }, (_, index) => windowed.start + index);
  if (windowed.virtual && focusedIndex >= 0 && !indices.includes(focusedIndex)) indices.push(focusedIndex);
  indices.sort((a, b) => a - b);
  const [font, setFont] = useState('');
  useLayoutEffect(() => {
    const cell = windowed.body.current?.querySelector('td .average-cell');
    if (cell) {
      const current = getComputedStyle(cell).font;
      if (current !== font) setFont(current);
    }
  });
  const sizing = useMemo(() => {
    if (!windowed.virtual || !rows.length) return [];
    const context = typeof CanvasRenderingContext2D === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    if (context && font) context.font = font;
    const width = (text: string) => context?.measureText(text).width ?? text.length;
    const widest = columns.map(() => ({ width: -1, row: rows[0] }));
    let unbrokenTime = { width: -1, row: rows[0] };
    const dates = new Map<string, string>();
    const dateText = (timestamp: number | undefined) => {
      if (timestamp === undefined) return '--';
      const date = new Date(timestamp), key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
      let text = dates.get(key);
      if (text === undefined) { text = streakDate(timestamp); dates.set(key, text); }
      return text;
    };
    for (const row of rows) {
      const value = format(row.time, precision);
      const timeWidth = width(row.trimmed ? `(${value})` : value);
      if (timeWidth > unbrokenTime.width) unbrokenTime = { width: timeWidth, row };
      const text = [String(row.number), `${row.trimmed ? `(${value})` : value}${row.penalty ? ` +${row.penalty}` : ''}`,
        String(row.turns), row.tps === null ? '--' : row.tps.toFixed(2), metrics.get(row.solve)?.fluency?.toFixed(1) ?? '--', showDate ? dateText(row.date) : ''];
      text.forEach((value, index) => {
        const measured = width(value);
        if (measured > widest[index].width) widest[index] = { width: measured, row };
      });
    }
    const maximum = widest.map(item => item.row);
    const penalty = rows.find(row => row.penalty);
    return [maximum, maximum.map((row, index) => index === 1 ? unbrokenTime.row : row),
      ...(penalty ? [maximum.map((row, index) => index === 1 ? penalty : row)] : [])];
  }, [rows, precision, font, windowed.virtual, showDate, metrics]);
  const cells = (row: AverageRow<T>, sizingOnly = false) => {
    const value = format(row.time, precision);
    const field = (content: ReactNode, label: string) =>
      sizingOnly ? <span className="average-cell">{content}</span> :
        <button className="average-cell" aria-label={`Solve ${row.number}${label ? `: ${label}` : ''}, open replay`} onClick={() => view(row.solve)}>{content}</button>;
    return [
      <th key="number" scope="row">{field(row.number, '')}</th>,
      <td key="time">{field(<>{row.trimmed ? <span className={`average-trimmed-${row.trimmed}`} title={TOOLTIPS.averageDialog.excludedSolve(row.trimmed)} aria-label={`Excluded ${row.trimmed}: ${value}`}>({value})</span> : value}
        {!!row.penalty && <span className="badge text-bg-warning ms-1">+{row.penalty}</span>}
      </>, `${row.trimmed ? `(${value})` : value}${row.penalty ? ` +${row.penalty}` : ''}${row.trimmed ? `, excluded ${row.trimmed}` : ''}`)}</td>,
      <td key="turns">{field(row.turns, `${row.turns} turns`)}</td>,
      <td key="tps">{field(row.tps === null ? '--' : row.tps.toFixed(2), `${row.tps === null ? '--' : row.tps.toFixed(2)} TPS`)}</td>,
      ...(showFluency ? [<td key="fluency">{field(metrics.get(row.solve)?.fluency == null ? '--' : `${metrics.get(row.solve)!.fluency!.toFixed(1)}%`, 'Fluency')}</td>] : []),
      ...(showDate ? [<td key="date" className="text-nowrap">{field(row.date === undefined ? '--' : <time dateTime={new Date(row.date).toISOString()}>{streakDate(row.date)}</time>, row.date === undefined ? '--' : streakDate(row.date))}</td>] : []),
    ];
  };
  const tableRows: ReactNode[] = [];
  let cursor = 0;
  const spacer = (end: number) => {
    if (windowed.virtual && end > cursor) tableRows.push(<tr key={`spacer-${cursor}`} className="average-spacer" aria-hidden="true">
      <td colSpan={4 + Number(!!showDate) + Number(showFluency)} style={{ height: windowed.offsets[end] - windowed.offsets[cursor] }} />
    </tr>);
  };
  for (const index of indices) {
    spacer(index);
    const row = ordered[index];
    tableRows.push(<tr key={row.number} className={metrics.get(row.solve)?.unfinished ? 'solve-unfinished' : undefined} data-average-index={index} aria-rowindex={windowed.virtual ? index + 2 : undefined} onClick={event => {
      if ((event.target as HTMLElement).closest('button')) return;
      event.currentTarget.querySelector('button')?.focus();
      view(row.solve);
    }}>{cells(row)}</tr>);
    cursor = index + 1;
  }
  spacer(ordered.length);
  return <>
    <div className="average-heading">
      <div className="average-summary">
        <h2 id={heading}>{title ?? `Ao${rows.length}: ${format(time, precision)}`}</h2>
        {date && <time className="small text-secondary" aria-label="Average date" dateTime={date.toISOString()}>{date.toLocaleString()}</time>}
      </div>
      <div className="average-actions">{share}</div>{closeButton}
    </div>
    <div className="table-responsive" tabIndex={0} role="region" aria-labelledby={heading}>
      <table className="table table-sm align-middle average-clickable" aria-label={title ? 'Selected solves' : 'Average solves'}
        aria-rowcount={windowed.virtual ? rows.length + 1 : undefined} onFocusCapture={event => {
          const row = (event.target as HTMLElement).closest<HTMLTableRowElement>('tr[data-average-index]');
          setFocused(row ? ordered[Number(row.dataset['averageIndex'])].number : null);
        }} onBlurCapture={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(null);
        }} onKeyDown={event => {
          if (!windowed.virtual || event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
          const target = event.target as HTMLElement;
          const row = target.closest<HTMLTableRowElement>('tr[data-average-index]');
          if (!row) return;
          const buttons = Array.from(row.querySelectorAll('button'));
          if (target !== buttons[event.shiftKey ? 0 : buttons.length - 1]) return;
          const index = Number(row.dataset['averageIndex']) + (event.shiftKey ? -1 : 1);
          if (index < 0 || index >= ordered.length) return;
          event.preventDefault();
          flushSync(() => {
            setFocused(ordered[index].number);
            windowed.setRange({ start: Math.max(0, index - OVERSCAN), end: Math.min(ordered.length, index + OVERSCAN + 1) });
          });
          const next = windowed.body.current?.querySelector(`tr[data-average-index="${index}"]`);
          const nextButtons = next?.querySelectorAll('button');
          nextButtons?.[event.shiftKey ? nextButtons.length - 1 : 0]?.focus();
        }}>
        <thead>
          {windowed.virtual && sizing.map((sizingRows, group) => <tr key={group} className="average-sizing" aria-hidden="true">{visibleColumns.map(column => cells(sizingRows[columns.findIndex(item => item.key === column.key)], true).find(cell => cell.key === column.key))}</tr>)}
          <tr aria-rowindex={windowed.virtual ? 1 : undefined}>{visibleColumns.map(({ key, label }) => <th key={key} scope="col" aria-sort={sort.column === key ? sort.direction : undefined}>
          <button type="button" className="history-sort" onClick={() => setSort({ column: key, direction: sort.column === key && sort.direction === 'ascending' ? 'descending' : 'ascending' })}>{label}</button>
        </th>)}</tr></thead>
        <tbody ref={windowed.body}>
          {tableRows}
        </tbody>
      </table>
    </div>
  </>;
}

export function AverageDialog<T>({ close, ...details }: AverageDetailsProps<T> & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  usePageDialog(dialog);
  const dismiss = () => dialog.current?.close();
  return <dialog ref={dialog} className="panel average-dialog" aria-labelledby={heading} onClose={close}>
    <AverageDetails {...details} heading={heading} closeButton={
      <button autoFocus className="btn-close" aria-label={`Close ${details.title ? 'solves' : 'average'}`} onClick={dismiss} />
    } />
  </dialog>;
}
