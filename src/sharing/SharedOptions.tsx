import { useCallback, useEffect, useId, useState } from 'react';
import { InfoTip } from '../../shared/Components/InfoTip';
import { ActionIcon } from '../../shared/Components/ActionIcon';
import { GoogleLogo } from '../../shared/Components/GoogleLogo';
import { connectSharing, deleteShare, deleteShareAndSolves, deleteSharedData, disconnectSharing, listShares, shareUrl, sharingConfigured, type PublishedShare } from './drive';
import { ConfirmManagementAction, ManagementDialog } from '../cloud/ManagementDialog';

const isTextShare = (file: PublishedShare) => file.mimeType === 'text/plain' || !file.mimeType && /\.txt$/i.test(file.name);
const viewUrl = (file: PublishedShare) => isTextShare(file)
  ? `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view${file.resourceKey ? `?resourcekey=${encodeURIComponent(file.resourceKey)}` : ''}`
  : shareUrl(file);
function shareLabel(file: PublishedShare): { title: string; date: string } {
  const match = /^CuberPlus (solve|average|result) (.+)\.(json|txt)$/.exec(file.name);
  const title = file.title ?? (isTextShare(file) ? 'Published result' : 'Result details unavailable');
  return match && Number.isFinite(Date.parse(match[2]))
    ? { title, date: new Date(match[2]).toLocaleString() } : { title, date: '' };
}
export type SharedManagementApi = {
  connect: typeof connectSharing; disconnect: typeof disconnectSharing; list: () => Promise<PublishedShare[]>;
  remove: typeof deleteShare; removeWithSolves: typeof deleteShareAndSolves;
  clear: typeof deleteSharedData; url: typeof viewUrl; configured: typeof sharingConfigured;
};
const defaultApi: SharedManagementApi = {
  connect: connectSharing, disconnect: disconnectSharing, list: () => listShares(true), remove: deleteShare, removeWithSolves: deleteShareAndSolves,
  clear: deleteSharedData, url: viewUrl, configured: sharingConfigured,
};

export function SharedOptions({ disabled = false, preview }: { disabled?: boolean; preview?: { api: SharedManagementApi; close: () => void } } = {}) {
  const api = preview?.api ?? defaultApi, simulated = !!preview;
  const [files, setFiles] = useState<PublishedShare[] | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [open, setOpen] = useState(simulated), [search, setSearch] = useState(''), [status, setStatus] = useState('');
  const [confirm, setConfirm] = useState<{ file: PublishedShare; removeSolves: boolean } | 'all' | null>(null), [copy, setCopy] = useState<string | null>(null);
  const id = useId(), blocked = disabled || busy;
  const load = useCallback(() => {
    setOpen(true); setBusy(true); setError(''); setStatus('');
    void api.connect().then(api.list).then(setFiles)
      .catch(failure => setError(failure instanceof Error ? failure.message : 'Unable to load shared files.')).finally(() => setBusy(false));
  }, [api]);
  useEffect(() => { if (simulated) load(); }, [simulated, load]);
  const close = () => {
    setOpen(false);
    preview?.close();
  };
  const matching = files?.filter(file => `${file.title ?? ''} ${file.id}`.toLowerCase().includes(search.trim().toLowerCase())) ?? [];
  return <>{!simulated && <section className="cloud-backup-panel" aria-labelledby={`${id}-sharing`}>
    <h3 id={`${id}-sharing`} className="h6 d-flex align-items-center">Shared solves <InfoTip>Links expose all recordings in their public Drive catalogs. Revoking a link keeps shared recordings for reuse. Remove link and solve also removes recordings no remaining link uses. Delete all shared data removes every share and public catalog. Private backups, local solves, and downloaded copies are unchanged. Use the same account.</InfoTip></h3>
    {!api.configured() && <p role="status">Google Drive sharing is not configured on this site yet.</p>}
    <button className="btn btn-outline-primary" disabled={blocked || !api.configured()} onClick={load}>
      <GoogleLogo />Manage Google Drive shared solves</button>
    </section>}
    {open && <ManagementDialog title="Shared solves and averages" close={close}>
      {simulated && <span className="badge text-bg-secondary mb-3">Simulated data</span>}
      <div className="management-actions">
        <button className="btn btn-outline-primary" disabled={blocked} onClick={load}>Refresh</button>
        <button className="btn btn-outline-secondary" disabled={blocked} onClick={() => {
          api.disconnect(); setFiles(null); close(); setError('');
        }}><GoogleLogo />Disconnect sharing</button>
        <button className="btn btn-outline-danger" disabled={blocked || files === null} onClick={() => setConfirm('all')}>
          <ActionIcon action="delete" />Delete all shared data</button>
      </div>
      <label className="management-search">Search shared solves
        <input type="search" className="form-control" value={search} onChange={event => setSearch(event.target.value)} />
      </label>
      {busy && <p role="status">Loading shared solves...</p>}
      {files && <p className="management-summary">{files.length} published {files.length === 1 ? 'share' : 'shares'}</p>}
      {files?.length === 0 && <p role="status">No published snapshots in this account.</p>}
      {!!files?.length && !matching.length && <p>No matching shares.</p>}
      <ul className="management-list" role="list">
        {[...matching].reverse().map(file => {
          const label = shareLabel(file);
          return <li className="management-card" key={file.id}>
            <h2>{label.title}</h2>
            <p className="management-summary">{file.solveCount ? `${file.solveCount} ${file.solveCount === 1 ? 'solve' : 'solves'}` : isTextShare(file) ? 'Text result' : 'Solve count unavailable'}{label.date && ` · ${label.date}`}</p>
            <p className="management-summary">Share ID: <code className="management-share-id">{file.id}</code></p>
            {file.titleError && <p role="alert">Unable to load result details: {file.titleError}</p>}
            <div className="management-actions">
              <a className="btn btn-outline-primary" href={api.url(file)} target="_blank" rel="noopener noreferrer" aria-label={`Open ${label.title}, share ${file.id}`}>Open</a>
              <button className="btn btn-outline-secondary" disabled={blocked} aria-label={`Copy link for ${label.title}, share ${file.id}`} onClick={() => {
                setStatus(''); setCopy(null);
                if (!navigator.clipboard) { setCopy(file.id); return; }
                void navigator.clipboard.writeText(api.url(file)).then(() => setStatus('Link copied.')).catch(() => setCopy(file.id));
              }}><ActionIcon action="copy" />Copy link</button>
              <button className="btn btn-outline-danger" disabled={blocked} aria-label={`Revoke link for ${label.title}, share ${file.id}`} onClick={() => setConfirm({ file, removeSolves: false })}>
                <ActionIcon action="delete" />Revoke link</button>
              <button className="btn btn-outline-danger" disabled={blocked} aria-label={`Remove link and solve for ${label.title}, share ${file.id}`} onClick={() => setConfirm({ file, removeSolves: true })}>
                <ActionIcon action="delete" />Remove link and solve</button>
            </div>
            {copy === file.id && <label className="management-search">Share link
              <input className="form-control" readOnly value={api.url(file)} onFocus={event => event.currentTarget.select()} />
            </label>}
          </li>;
        })}
      </ul>
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
      {confirm && <ConfirmManagementAction title={confirm === 'all' ? 'Delete all shared data?' : confirm.removeSolves ? 'Remove link and solve?' : 'Revoke shared link?'}
        label={confirm === 'all' ? 'Delete all shared data' : confirm.removeSolves ? 'Remove link and solve' : 'Revoke link'} close={() => setConfirm(null)} action={async () => {
          await api.connect();
          if (confirm === 'all') { await api.clear(); setFiles([]); setStatus('All shared data deleted. Private backups are unchanged.'); }
          else {
            await (confirm.removeSolves ? api.removeWithSolves(confirm.file.id) : api.remove(confirm.file.id));
            setFiles(items => items?.filter(item => item.id !== confirm.file.id) ?? null);
            setStatus(confirm.removeSolves ? 'Link and unused shared solves removed. Private backups and local solves are unchanged.' : 'Link revoked.');
          }
        }}>
        <p>{confirm === 'all' ? 'Delete every published share and public solve catalog in this account? Private backups and local solves will not change.'
          : confirm.removeSolves ? `Remove "${shareLabel(confirm.file).title}" and all shared recordings no remaining link uses? Private backups and local solves will not change. Downloaded copies cannot be recalled.`
          : `Revoke "${shareLabel(confirm.file).title}"? Public catalog solves and downloaded copies will remain available.`}</p>
      </ConfirmManagementAction>}
    </ManagementDialog>}
  </>;
}
