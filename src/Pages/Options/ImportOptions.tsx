import { useRef, useState } from 'react';
import { usePageDialog } from '@cuberplus/navigation';
import { InfoTip } from '../../../shared/Components/InfoTip';
import { dataTask } from '../../../shared/workers/dataClient';
import type { DataProgress, DataTask } from '../../../shared/workers/dataTasks';
import { SettingsSection } from '../../../shared/Components/SettingsSection';
import { TOOLTIPS } from '../../../shared/tooltips';
import { ActionIcon } from '../../../shared/Components/ActionIcon';
import { ImportNotification } from '../../../shared/Components/ImportNotification';

export function ImportOptions() {
  const [operation, setOperation] = useState<'import' | 'reanalyze' | null>(null), [message, setMessage] = useState(''), [error, setError] = useState(false);
  const [progress, setProgress] = useState<DataProgress | null>(null);
  const [notice, setNotice] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null), cancel = useRef<() => void>();
  const busy = operation !== null, importing = operation === 'import';
  usePageDialog(dialog, busy && !importing);
  async function run(task: Extract<DataTask, { type: 'import' | 'reanalyze' }>) {
    if (busy || task.type === 'import' && !task.files.length) return;
    setOperation(task.type); setMessage(''); setError(false); setNotice(task.type === 'import');
    setProgress({ processed: 0, total: 0, analyzed: 0, skipped: 0, failed: 0, remainingMs: null });
    try {
      const work = dataTask(task, setProgress); cancel.current = work.cancel;
      const result = await work.promise;
      if ('added' in result) setMessage(`Imported ${result.added} solves; skipped ${result.duplicates} duplicates.`);
      else if ('analyzed' in result) setMessage(`Re-analyzed ${result.analyzed} solves; skipped ${result.skipped}; failed ${result.failed}.`);
      else throw new Error('Invalid solve processing result.');
      if (task.type === 'import') window.dispatchEvent(new Event('timer-solves-changed'));
    } catch (failure) { setError(true); setMessage(`${failure instanceof Error ? failure.message : 'Solve processing failed.'}${task.type === 'reanalyze' ? ' Completed batches were retained.' : ''}`); }
    finally {
      cancel.current = undefined; setOperation(null); setProgress(null);
      if (task.type === 'reanalyze') window.dispatchEvent(new CustomEvent('timer-solves-changed', { detail: { reanalyzed: true } }));
    }
  }
  return <SettingsSection title="Import solves" id="import-heading" help={<InfoTip>{TOOLTIPS.importOptions.merge}</InfoTip>}>
    <label className={`btn btn-outline-primary ${busy ? 'disabled' : ''}`}><ActionIcon action="upload" /><span className="action-label">{importing ? 'Importing...' : 'Import Cubeast / Acubemy CSV'}</span>
      <input className="visually-hidden" aria-label="Import solve CSV files" type="file" accept=".csv,text/csv" multiple disabled={busy}
        onChange={event => { void run({ type: 'import', files: Array.from(event.target.files ?? []) }); event.target.value = ''; }} />
    </label>
    <div className="d-flex align-items-center mt-3">
      <button className="btn btn-outline-primary" disabled={busy} onClick={() => void run({ type: 'reanalyze' })}>Re-analyze all solves</button>
      <InfoTip>{TOOLTIPS.importOptions.reanalyze}</InfoTip>
    </div>
    <dialog ref={dialog} className="panel options-dialog" aria-labelledby="solve-progress-heading" onCancel={event => event.preventDefault()}>
      <h3 id="solve-progress-heading">Re-analyzing solves</h3>
      {!importing && progress && <>
        <progress className="w-100" aria-label="Reanalysis progress" max={progress.total || 1} value={progress.total ? progress.processed : undefined} />
        <p role="status">{progress.processed} / {progress.total} solves. {progress.remainingMs === null ? 'Estimating time remaining...' : `About ${Math.ceil(progress.remainingMs / 1000)} seconds remaining.`}</p>
        <p>{progress.analyzed} analyzed; {progress.skipped} skipped; {progress.failed} failed.</p>
      </>}
      {!importing && <button className="btn btn-outline-secondary" onClick={() => cancel.current?.()}>Cancel</button>}
    </dialog>
    {notice && <ImportNotification working={busy} progress={progress} message={message} error={error} dismiss={() => setNotice(false)} />}
    {message && !notice && <p role={error ? 'alert' : 'status'} className={error ? 'text-danger' : ''}>{message}</p>}
  </SettingsSection>;
}
