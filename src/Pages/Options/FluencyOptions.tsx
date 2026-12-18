import { useContext, useState } from 'react';
import { SettingsContext } from '@cuberplus/navigation';
import { InfoTip } from '../../../shared/Components/InfoTip';
import { dataTask } from '../../../shared/workers/dataClient';
import type { DataProgress } from '../../../shared/workers/dataTasks';
import { TOOLTIPS } from '../../../shared/tooltips';

export function FluencyOptions() {
  const { showFluency, setShowFluency } = useContext(SettingsContext);
  const [progress, setProgress] = useState<DataProgress | null>(null);
  const [message, setMessage] = useState(''), [error, setError] = useState(false);
  async function calculate() {
    if (progress) return;
    setMessage(''); setError(false);
    setProgress({ processed: 0, total: 0, analyzed: 0, skipped: 0, failed: 0, remainingMs: null });
    try {
      const result = await dataTask({ type: 'reanalyze', onlyMissingFluency: true }, setProgress).promise;
      if (!('analyzed' in result)) throw new Error('Invalid Fluency calculation result.');
      setMessage(`Calculated Fluency for ${result.analyzed} solves; ${result.skipped} unchanged or missing usable recordings; ${result.failed} failed.`);
    } catch (failure) {
      setError(true);
      setMessage(`${failure instanceof Error ? failure.message : 'Fluency calculation failed.'} Completed batches were retained.`);
    } finally {
      setProgress(null);
      window.dispatchEvent(new CustomEvent('timer-solves-changed', { detail: { reanalyzed: true } }));
    }
  }
  return <div>
    <div className="d-flex align-items-center gap-2"><label className="form-check mb-0"><input type="checkbox" className="form-check-input" checked={showFluency} onChange={event => setShowFluency(event.target.checked)} />Show Fluency</label><InfoTip>{TOOLTIPS.options.fluency}</InfoTip></div>
    <button className="btn btn-outline-primary mt-2" disabled={progress !== null} onClick={() => void calculate()}>{progress ? 'Calculating Fluency...' : 'Calculate missing Fluency'}</button>
    {progress && <div className="mt-2">
      <progress className="w-100" aria-label="Fluency calculation progress" max={progress.total || 1} value={progress.total ? progress.processed : undefined} />
      <p role="status">{progress.total ? `${progress.processed} / ${progress.total} solves checked.` : 'Reading saved solves...'}</p>
    </div>}
    {message && <p role={error ? 'alert' : 'status'} className={error ? 'text-danger' : ''}>{message}</p>}
  </div>;
}
