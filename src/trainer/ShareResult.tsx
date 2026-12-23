import { useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { SettingsContext } from '@cuberplus/navigation';
import { ShareButton } from '../sharing/ShareButton';
import { ActionIcon } from '../../shared/Components/ActionIcon';
import { InfoTip } from '../../shared/Components/InfoTip';
import { formatMilliseconds } from '../../shared/display';
import { caseKeyLabel } from '../database/caseLabels';
import type { BlitzRun } from './blitz';
import type { PracticeAttempt } from './practice';

const seconds = (time: number) => `${formatMilliseconds(time)}s`;
const timing = (recognition?: number, execution?: number) => recognition === undefined || execution === undefined ? '' :
  ` (recognition ${seconds(recognition)}, execution ${seconds(execution)})`;

export function ShareResult(props: ({ run: BlitzRun; onDelete?: () => void } | { attempts: PracticeAttempt[]; title: string }) & { showInfo?: boolean }) {
  const { sharingMode } = useContext(SettingsContext);
  const id = useId(), [expanded, setExpanded] = useState(false), [status, setStatus] = useState('');
  const resultText = useRef<HTMLTextAreaElement>(null);
  const title = 'run' in props ? `${props.run.kind} Blitz` : props.title;
  const text = 'run' in props ? [
    `CuberPlus ${title}: ${props.run.dnf ? `DNF (${seconds(props.run.milliseconds)})` : seconds(props.run.milliseconds)}`,
    ...(props.run.settings ? [`Cross: ${props.run.settings.crossColor}; front: ${props.run.settings.frontColor}`] : []),
    ...props.run.splits.map((split, i) => `${i + 1}. ${props.run.kind} ${split.caseId}: ${split.dnf ? `${split.retry ? 'Retry' : 'Skipped'} - DNF ` : ''}${seconds(split.milliseconds)}${timing(split.recognitionMilliseconds, split.executionMilliseconds)}`),
    'https://cuberplus.com',
  ].join('\n') : [
    `CuberPlus ${title}: ${props.attempts.length} attempts`,
    ...props.attempts.slice().reverse().slice(0, 12).map((attempt, i) => `${i + 1}. ${caseKeyLabel(attempt.caseKey)}: ${attempt.dnf ? 'DNF ' : ''}${seconds(attempt.recognitionMilliseconds + attempt.executionMilliseconds)}${timing(attempt.recognitionMilliseconds, attempt.executionMilliseconds)}`),
    ...(props.attempts.length > 12 ? [`... ${props.attempts.length - 12} more attempts`] : []),
    'https://cuberplus.com',
  ].join('\n');
  async function share() {
    setExpanded(true); setStatus('');
    if (!navigator.share) return;
    try { await navigator.share({ title: `CuberPlus ${title}`, text }); setStatus('Result shared.'); }
    catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      setStatus('Sharing failed. Copy the result below instead.');
    }
  }
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setStatus(previous => previous === 'Result copied.' ? 'Result copied.\u00a0' : 'Result copied.');
    } catch { setStatus('Copy failed. Select and copy the result below.'); }
  }, [text]);
  useEffect(() => {
    const result = resultText.current!;
    const handleCommand = () => void copy();
    result.addEventListener('command', handleCommand);
    return () => result.removeEventListener('command', handleCommand);
  }, [copy]);
  const copyCommand = { command: '--copy', commandfor: `${id}-text` };
  return <div className="my-2">
    <div className="d-flex align-items-center flex-wrap gap-2">
      {sharingMode === 'upload' ? <ShareButton label="Share result" load={() => Promise.resolve(text)} /> : <button type="button" className="btn btn-outline-primary" aria-expanded={expanded} aria-controls={id} onClick={() => void share()}><ActionIcon action="share" />Share result</button>}
      {props.showInfo !== false && <InfoTip>{sharingMode === 'upload' ? 'Upload your result to Google Drive and share a public link.' : 'Share a text summary with case timings. No account or public upload is required. The summary excludes cube details, private training names and notes.'}</InfoTip>}
      {'run' in props && props.onDelete && <button type="button" className="btn btn-outline-danger" aria-label="Delete blitz" onClick={() => {
        try { props.onDelete?.(); }
        catch { setStatus('Could not delete this Blitz. Your saved results have not changed.'); }
      }}><ActionIcon action="delete" />Delete</button>}
    </div>
    <div id={id} hidden={!expanded} className="mt-2">
      <label htmlFor={`${id}-text`}>Result to share</label>
      <textarea ref={resultText} id={`${id}-text`} className="form-control mb-2" readOnly rows={5} value={text} onFocus={event => event.currentTarget.select()} />
      <button type="button" className="btn btn-outline-primary" {...copyCommand} onClick={() => { if (!('CommandEvent' in window)) void copy(); }}><ActionIcon action="copy" />Copy result</button>
    </div>
    <p role="status" className="mt-2 mb-0">{status}</p>
  </div>;
}
