import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Cube } from '../Core/puzzle';
import type { Solve } from '../Core/engine';
import { analyzeTPS } from '../Analysis/tps';
import '../CSS/TPSChart.css';

const seconds = (time: number) => `${(time / 1000).toFixed(2)}s`;
const stageColor = (name: string) => name === 'Cross' ? '#64c8ff' : name.startsWith('F2L') ? '#9c73dc'
  : name === 'OLL' ? '#ffe696' : name === 'PLL' ? '#50dcdc' : '#9ba3ae';

export function TPSChart({ cube, solve, cursor, seek }: { cube: Cube; solve: Solve; cursor: number; seek: (time: number) => void }) {
  const data = useMemo(() => analyzeTPS(solve, cube), [solve, cube]);
  const descriptionId = useId(), container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720), [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(entries => setWidth(Math.max(1, entries[0].contentRect.width)));
    observer.observe(container.current);
    return () => observer.disconnect();
  }, [data]);
  const left = 40, right = width - 12, top = 40, bottom = 220;
  const maximum = data ? Math.max(1, Math.ceil(data.samples.reduce((max, point) => Math.max(max, point.turning, point.overall), 0))) : 1;
  const duration = data?.duration ?? 1, x = (time: number) => left + time / duration * (right - left);
  const y = (tps: number) => bottom - tps / maximum * (bottom - top);
  const paths = useMemo(() => {
    if (!data) return [];
    return (['turning', 'overall'] as const).map(key => data.samples.map((point, i) => {
      const x = (left + point.time / data.duration * (right - left)).toFixed(2), y = (bottom - point[key] / maximum * (bottom - top)).toFixed(2);
      return `${i ? 'L' : 'M'}${x},${y}`;
    }).join(' '));
  }, [data, right, maximum]);
  if (!data) return <p className="text-secondary mt-3">TPS Chart requires a recording with valid move timestamps and a positive solve duration.</p>;
  const selected = Math.min(duration, Math.max(0, hover ?? cursor));
  const sample = data.samples.reduce((previous, point) => point.time <= selected ? point : previous, data.samples[0]);
  const stageAt = (time: number) => data.stages.find(stage => stage.start <= time && time < stage.end)?.name ?? data.stages.at(-1)?.name ?? 'Unassigned';
  const pointerTime = (event: React.PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement>) =>
    Math.min(duration, Math.max(0, (event.clientX - event.currentTarget.getBoundingClientRect().left - left) / (right - left) * duration));
  return <figure className="tps-chart mt-3 mb-0">
    <figcaption className="tps-legend" id={descriptionId}>
      <span className="tps-turning-key">Turning TPS</span>
      <span className="tps-overall-key">Overall TPS</span>
      <span className="tps-pause-key">Pause</span><span className="tps-mistake-key">X Undo / redundant-turn pattern</span>
    </figcaption>
    <div ref={container} className="tps-plot">
      <svg viewBox={`0 0 ${width} 255`} width="100%" height="255" role="img" aria-label="Turning speed over the solve" aria-describedby={descriptionId}
        onPointerMove={event => setHover(pointerTime(event))} onPointerLeave={() => setHover(null)}
        onClick={event => { setHover(null); seek(pointerTime(event)); }}>
        <title>Estimated turning speed and overall TPS in quarter turns per second, with solve stages, pauses and detected undo patterns</title>
        {data.stages.filter(stage => stage.end > stage.start).map((stage, i) => <g key={i}>
          <rect x={x(stage.start)} y="12" width={x(stage.end) - x(stage.start)} height="18" fill={stageColor(stage.name)} opacity=".8"><title>{stage.name}: {seconds(stage.start)} - {seconds(stage.end)}</title></rect>
          {x(stage.end) - x(stage.start) > 60 && <text x={(x(stage.start) + x(stage.end)) / 2} y="25" textAnchor="middle" fill="#121821">{stage.name.replace('F2L Pair ', 'F2L ')}</text>}
        </g>)}
        {[0, 1, 2, 3, 4].map(tick => <g key={tick}>
          <line x1={left} x2={right} y1={y(maximum * tick / 4)} y2={y(maximum * tick / 4)} className="tps-grid" />
          <text x={left - 6} y={y(maximum * tick / 4) + 4} textAnchor="end">{(maximum * tick / 4).toFixed(1)}</text>
          <text x={x(duration * tick / 4)} y="242" textAnchor={tick === 0 ? 'start' : tick === 4 ? 'end' : 'middle'}>{seconds(duration * tick / 4)}</text>
        </g>)}
        {data.events.filter(event => event.kind === 'pause').map((event, i) => <rect key={i} x={x(event.start)} y={top} width={Math.max(1, x(event.end) - x(event.start))} height={bottom - top} className="tps-pause">
          <title>{event.stage}: {event.label}, {seconds(event.end - event.start)}</title>
        </rect>)}
        {data.stages.filter(stage => stage.end > stage.start && stage.start > 0).map((stage, i) =>
          <line key={i} x1={x(stage.start)} x2={x(stage.start)} y1="12" y2={bottom} className="tps-stage-line" />)}
        <path d={paths[0]} className="tps-turning" /><path d={paths[1]} className="tps-overall" />
        {data.events.filter(event => event.kind === 'mistake').map((event, i) => <g key={i} className="tps-mistake">
          <title>{seconds(event.start)} - {seconds(event.end)}: {event.stage}, {event.label}</title>
          <path d={`M${x(event.end) - 4},${top + 2}l8,8m0,-8l-8,8`} />
        </g>)}
        <line x1={x(selected)} x2={x(selected)} y1={top} y2={bottom} className="tps-cursor" />
      </svg>
    </div>
    <div className="tps-readout" aria-label="Selected TPS values">
      <strong>{seconds(sample.time)}</strong><span>{stageAt(sample.time)}</span><span>Turning: {sample.turning.toFixed(2)} TPS</span><span>Overall: {sample.overall.toFixed(2)} TPS</span>
    </div>
    <div className="tps-steps" role="group" aria-label="TPS by solve step">{data.stages.map((stage, i) => {
      const time = stage.end - stage.start, active = time > 0 && cursor >= stage.start && (cursor < stage.end || i === data.stages.length - 1 && cursor <= duration);
      const points = data.samples.filter(point => point.time >= stage.start && point.time <= stage.end);
      const trace = time > 0 ? points.map((point, i) => {
        const x = (point.time - stage.start) / time * 100, y = 22 - point.turning / maximum * 20;
        return `${i ? 'L' : 'M'}${x},${y}`;
      }).join(' ') : '';
      return <button key={i} type="button" className="tps-step" style={{ borderBlockStartColor: stageColor(stage.name) }}
        disabled={time <= 0} aria-current={active ? 'step' : undefined}
        aria-label={`${stage.name}: ${stage.tps === null ? 'No timed interval' : `${stage.turns} quarter turns divided by ${(time / 1000).toFixed(3)} seconds equals ${stage.tps.toFixed(2)} TPS`}. Jump to step start`}
        onClick={() => { setHover(null); seek(stage.start); }}>
        <span className="tps-step-name">{stage.name}</span>
        <span className="tps-step-equation">
          {stage.tps === null ? <span className="tps-step-unavailable">{stage.turns ? 'No timed interval' : 'Skipped'}</span> : <>
            <span className="tps-step-fraction"><span className="tps-step-turns">{stage.turns} turns</span><span className="tps-step-seconds">{(time / 1000).toFixed(3)}s</span></span>
            <span className="tps-step-unit">=</span>
          </>}
          <span className="tps-step-result"><strong>{stage.tps?.toFixed(2) ?? '--'}</strong><span className="tps-step-unit">TPS</span></span>
        </span>
        <svg viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"><path d={trace} /></svg>
      </button>;
    })}</div>
  </figure>;
}
