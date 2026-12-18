import type { DataProgress } from '../workers/dataTasks';
import { Notification, Notifications } from './Notifications';
import './ExportNotification.css';

export function ImportNotification({ working, progress, message, error = false, dismiss }: {
  working: boolean; progress: DataProgress | null; message: string; error?: boolean; dismiss: () => void;
}) {
  const saving = !!progress?.total && progress.processed === progress.total;
  const status = !progress?.total ? 'Reading CSV files...' : saving
    ? `Saving imported solves${progress.savingTotal ? `: ${progress.saved ?? 0} / ${progress.savingTotal}` : ''}. Still working; keep this tab open.`
    : `${progress.processed} / ${progress.total} solves. ${progress.remainingMs === null ? 'Estimating time remaining...' : `About ${Math.ceil(progress.remainingMs / 1000)} seconds remaining.`}`;
  return <Notifications><Notification label="Solve import" dismissLabel="Dismiss solve import" dismiss={dismiss} error={error}
    className={`export-notification${error ? ' export-notification--error' : !working ? ' export-notification--done' : ''}`}>
    <div className="export-notification__content">
      <div className="export-notification__badge">
        {working ? <progress className="export-notification__spinner" aria-label="Import activity" />
          : <svg className="export-notification__result" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="16" cy="16" r="13" /><path d={error ? 'M16 9v8m0 6h.01' : 'm9 16 5 5 9-10'} />
          </svg>}
      </div>
      <div><strong>{working ? saving ? 'Saving imported solves...' : 'Importing solves...' : error ? 'Import failed' : 'Import complete'}</strong>
        <p>{working ? status : message}</p>
        {working && progress && <progress className="w-100" aria-label="Import progress" max={saving ? progress.savingTotal || 1 : progress.total || 1}
          value={saving ? progress.savingTotal ? progress.saved ?? 0 : undefined : progress.total ? progress.processed : undefined} />}
      </div>
    </div>
  </Notification></Notifications>;
}
