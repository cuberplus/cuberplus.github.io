import { useCallback, useEffect, useRef, useState } from 'react';
import { GoogleLogo } from '../../shared/Components/GoogleLogo';
import { InfoTip } from '../../shared/Components/InfoTip';
import { backupNow, cloudState, restoreNow } from './backup';
import { deleteBackupSession, loadBackupOverview, restoreBackupSession, type BackupOverview, type BackupSession, type DeletionTarget } from './management';
import { ConfirmManagementAction, ManagementDialog } from './ManagementDialog';

export type BackupManagementApi = {
  load: typeof loadBackupOverview; remove: typeof deleteBackupSession; restoreSession: typeof restoreBackupSession;
  backup: typeof backupNow; restore: typeof restoreNow;
  failure: () => string; reload: () => void;
};
const defaultApi: BackupManagementApi = {
  load: loadBackupOverview, remove: deleteBackupSession, restoreSession: restoreBackupSession,
  backup: backupNow, restore: restoreNow,
  failure: () => cloudState().message, reload: () => window.location.reload(),
};
export function BackupManager({ close, connected, busy, message, cloudError, api = defaultApi, simulated = false }: {
  close: () => void; connected: boolean; busy: boolean; message: string; cloudError: boolean; api?: BackupManagementApi; simulated?: boolean;
}) {
  const [data, setData] = useState<BackupOverview | null>(null), [loading, setLoading] = useState(true);
  const [error, setError] = useState(''), [status, setStatus] = useState(''), [search, setSearch] = useState('');
  const [deleting, setDeleting] = useState<BackupSession | null>(null);
  const [restoring, setRestoring] = useState<{ name: string } | 'all' | null>(null);
  const [target, setTarget] = useState<DeletionTarget>('cloud');
  const mounted = useRef(true), localChanged = useRef(false);
  const load = useCallback(async () => {
    if (!mounted.current) return;
    setLoading(true); setError('');
    try { const overview = await api.load(); if (mounted.current) setData(overview); }
    catch (failure) { if (mounted.current) setError(failure instanceof Error ? failure.message : 'Unable to load cloud sessions.'); }
    finally { if (mounted.current) setLoading(false); }
  }, [api]);
  useEffect(() => {
    mounted.current = true;
    const changed = () => { localChanged.current = true; };
    window.addEventListener('timer-solve-deleted', changed);
    window.addEventListener('timer-solves-changed', changed);
    void load();
    return () => {
      mounted.current = false;
      window.removeEventListener('timer-solve-deleted', changed);
      window.removeEventListener('timer-solves-changed', changed);
    };
  }, [load]);
  const dismiss = () => {
    if (!mounted.current) return;
    close();
    if (localChanged.current) api.reload();
  };
  const blocked = busy || loading;
  const sessions = data?.sessions.filter(session => session.name.toLowerCase().includes(search.trim().toLowerCase())) ?? [];
  return <ManagementDialog title="Manage backups" close={dismiss}>
    {simulated && <span className="badge text-bg-secondary mb-3">Simulated data</span>}
    <div className="management-actions">
      <button className="btn btn-primary" disabled={blocked || !connected} onClick={() => {
        setError('');
        void api.backup().then(async success => { if (success && mounted.current) { setStatus('Backup updated.'); await load(); } });
      }}><GoogleLogo />Back up now</button>
      <button className="btn btn-outline-primary" disabled={blocked || !connected || !data?.savedAt} onClick={() => setRestoring('all')}>
        <GoogleLogo />Restore backup</button>
      <button className="btn btn-outline-secondary" disabled={blocked || !connected} onClick={() => { void load(); }}>Refresh</button>
    </div>
    <label className="management-search">Search sessions
      <input type="search" className="form-control" value={search} onChange={event => setSearch(event.target.value)} />
    </label>
    {loading && <p role="status">Loading backup sessions...</p>}
    {busy && message && <p role="status">{message}</p>}
    {cloudError && message && <p role="alert">{message}</p>}
    {data && <p className="management-summary">{data.savedAt ? `Cloud backup: ${new Date(data.savedAt).toLocaleString()} · ${(data.bytes / 1024).toFixed(1)} KB` : 'No cloud backup yet.'}</p>}
    {data && !sessions.length && <p>{search.trim() ? 'No matching sessions.' : 'No saved sessions.'}</p>}
    <ul className="management-list" role="list">
      {sessions.map(session => <li className="management-card" key={session.name}>
        <h2>{session.name}</h2>
        <p>{session.cloudCount.toLocaleString()} cloud · {session.localCount.toLocaleString()} on this device</p>
        <div className="management-actions">
          <button className="btn btn-outline-primary" disabled={blocked || !connected || !session.cloudCount}
            aria-label={`Restore ${session.name}`} onClick={() => setRestoring({ name: session.name })}>Restore</button>
          <button className="btn btn-outline-danger" disabled={blocked} aria-label={`Delete ${session.name}`} onClick={() => {
            setTarget(session.cloudCount ? 'cloud' : 'local'); setDeleting(session);
          }}>Delete</button>
        </div>
      </li>)}
    </ul>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    {deleting && <ConfirmManagementAction title={`Delete ${deleting.name}?`} close={() => setDeleting(null)} action={async () => {
      setData(await api.remove(deleting.name, target));
      setStatus(`Session deleted from ${target === 'both' ? 'the cloud and this device' : target === 'cloud' ? 'the cloud' : 'this device'}.`);
    }}>
      <fieldset className="management-targets"><legend className="h6">Delete from <InfoTip>
        Cloud deletion keeps these solves out of future backups, even if a device still has them. New solves can still be backed up.
        Local-only deletion leaves the cloud copy available to restore. Other devices are not changed.
      </InfoTip></legend>
        {([['cloud', 'Cloud only', deleting.cloudCount === 0 || !connected],
          ['local', 'This device only', deleting.localCount === 0],
          ['both', 'Both', deleting.cloudCount === 0 || deleting.localCount === 0 || !connected]] as const).map(([value, label, disabled]) =>
          <label key={value}><input className="form-check-input m-0" type="radio" name="delete-session-target" value={value}
            checked={target === value} disabled={disabled} onChange={() => setTarget(value)} />{label}</label>)}
      </fieldset>
      <p>{deleting.cloudCount} cloud solves · {deleting.localCount} solves on this device</p>
    </ConfirmManagementAction>}
    {restoring !== null && <ConfirmManagementAction title={restoring === 'all' ? 'Restore cloud backup?' : `Restore ${restoring.name}?`}
      label="Restore" close={() => setRestoring(null)} action={async () => {
        if (restoring === 'all') {
          if (!await api.restore()) throw new Error(api.failure() || 'Backup could not be restored. Reconnect and try again.');
          api.reload();
        } else {
          setData(await api.restoreSession(restoring.name)); setStatus('Session restored to this device.');
        }
      }}>
      <p>{restoring === 'all' ? 'Merge cloud solves into this device and restore cloud settings? Matching cloud solves replace local versions.'
        : 'Restore this session to this device? Matching cloud solves replace local versions; other sessions and settings stay unchanged.'}</p>
    </ConfirmManagementAction>}
  </ManagementDialog>;
}
