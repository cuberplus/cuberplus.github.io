import { useEffect, useId, useState, type RefObject } from 'react';
import type { ExperimentalMillisecondTimestamp, TwistyPlayer } from 'cubing/twisty';

interface Timeline { timestamp: number; timeRange: { start: number; end: number }; atStart: boolean; atEnd: boolean }
type PlayOptions = NonNullable<Parameters<TwistyPlayer['controller']['animationController']['play']>[0]>;
// cubing.js exposes this option without exporting its string enum.
const moveBoundary = 'move' as NonNullable<PlayOptions['untilBoundary']>;
const icons = {
  start: 'M6 4v16M19 5 9 12l10 7Z',
  back: 'M17 5 7 12l10 7Z',
  play: 'm7 4 13 8-13 8Z',
  pause: 'M8 5v14M16 5v14',
  next: 'm7 5 10 7-10 7Z',
  end: 'M18 4v16M5 5l10 7-10 7Z',
};
export default function PlaybackControls({ player, ready }: { player: RefObject<TwistyPlayer>; ready: boolean }) {
  const id = useId();
  const [speed, setSpeed] = useState(1.5), [playing, setPlaying] = useState(false);
  const [timeline, setTimeline] = useState<Timeline>({ timestamp: 0, timeRange: { start: 0, end: 0 }, atStart: true, atEnd: true });
  useEffect(() => {
    const model = player.current?.experimentalModel;
    if (!model) return;
    const updatePlaying = (info: { playing: boolean }) => setPlaying(info.playing);
    model.playingInfo.addFreshListener(updatePlaying);
    model.detailedTimelineInfo.addFreshListener(setTimeline);
    return () => { model.playingInfo.removeFreshListener(updatePlaying); model.detailedTimelineInfo.removeFreshListener(setTimeline); };
  }, [player, ready]);
  useEffect(() => { if (player.current) player.current.tempoScale = speed; }, [player, ready, speed]);
  const step = (direction: -1 | 1) => player.current?.controller.animationController.play({ direction, untilBoundary: moveBoundary, autoSkipToOtherEndIfStartingAtBoundary: false });
  const controls = [
    { key: 'start', label: 'Jump to start', icon: icons.start, disabled: timeline.atStart, action: () => player.current?.jumpToStart() },
    { key: 'back', label: 'Back one move', icon: icons.back, disabled: timeline.atStart, action: () => step(-1) },
    { key: 'play', label: playing ? 'Pause' : 'Play', icon: playing ? icons.pause : icons.play, disabled: false, action: () => player.current?.togglePlay() },
    { key: 'next', label: 'Next move', icon: icons.next, disabled: timeline.atEnd, action: () => step(1) },
    { key: 'end', label: 'Jump to end', icon: icons.end, disabled: timeline.atEnd, action: () => player.current?.jumpToEnd() },
  ];
  return <div className="explorer-playback">
    <label htmlFor={`${id}-position`} className="visually-hidden">Playback position</label>
    <input id={`${id}-position`} type="range" min={timeline.timeRange.start} max={Math.max(timeline.timeRange.start + 1, timeline.timeRange.end)} step="any"
      value={timeline.timestamp} disabled={!ready} aria-valuetext={`${Math.round(100 * (timeline.timestamp - timeline.timeRange.start) / Math.max(1, timeline.timeRange.end - timeline.timeRange.start))}%`}
      onChange={event => { if (player.current) { player.current.pause(); player.current.timestamp = event.target.valueAsNumber as ExperimentalMillisecondTimestamp; } }} />
    <div className="explorer-transport" role="group" aria-label="Playback controls">
      {controls.map(control => <button key={control.key} type="button" className={`btn ${control.key === 'play' ? 'btn-primary' : 'btn-outline-secondary'}`}
        aria-label={control.label} title={control.label} disabled={!ready || control.disabled} onClick={control.action}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={control.icon} /></svg>
      </button>)}
    </div>
    <div className="d-flex justify-content-between gap-3"><label htmlFor={`${id}-speed`}>Animation speed</label><output htmlFor={`${id}-speed`}>{speed}x</output></div>
    <input id={`${id}-speed`} type="range" min="0.25" max="3" step="0.25" value={speed} aria-valuetext={`${speed} times normal speed`} onChange={event => setSpeed(event.target.valueAsNumber)} />
  </div>;
}
