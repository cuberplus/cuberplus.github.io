import { Notification, Notifications } from './Notifications';
import { ActionIcon } from './ActionIcon';
import './ExportNotification.css';

export function ExportNotification({ working, url, filename, error, dismiss }: {
  working: boolean; url?: string; filename?: string; error?: string; dismiss: () => void;
}) {
  return <Notifications><Notification label="CSV export" dismissLabel="Dismiss CSV export" dismiss={dismiss} error={!!error}
    className={`export-notification${error ? ' export-notification--error' : !working ? ' export-notification--done' : ''}`}>
    <div className="export-notification__content">
      <div className="export-notification__badge">
        {working ? <progress className="export-notification__spinner" aria-label="CSV export progress" />
          : <svg className="export-notification__result" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="16" cy="16" r="13" /><path d={error ? 'M16 9v8m0 6h.01' : 'm9 16 5 5 9-10'} />
          </svg>}
      </div>
      <div>
        <strong>{working ? 'Exporting CSV...' : error ? 'CSV export failed' : 'CSV ready'}</strong>
        <p>{working ? 'Preparing your solves. The download will start automatically.' : error || 'Your download has started. Save another copy anytime.'}</p>
      </div>
    </div>
    {!working && !error && <div className="notification-actions">
      <a className="btn btn-primary export-notification__download" href={url} download={filename}><ActionIcon action="download" /><span className="action-label">Download CSV again</span></a>
    </div>}
  </Notification></Notifications>;
}
