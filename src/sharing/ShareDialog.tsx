import { useContext, useEffect, useId, useRef, useState } from 'react';
import { SettingsContext, usePageDialog } from '@cuberplus/navigation';
import { InfoTip } from '../../shared/Components/InfoTip';
import { prepareProvider } from '../cloud/providers';
import { connectSharing, deleteShare, publishShare, publishText, shareUrl, sharingConfigured, type PublishedShare } from './drive';
import type { Snapshot } from './snapshot';
import { ActionIcon } from '../../shared/Components/ActionIcon';
import { GoogleLogo } from '../../shared/Components/GoogleLogo';
import { singleText, snapshotText } from './text';

export default function ShareDialog({ load, close }: { load: () => Promise<Snapshot | string>; close: () => void }) {
  const { sharingMode, precision } = useContext(SettingsContext);
  const dialog = useRef<HTMLDialogElement>(null), id = useId();
  const [source] = useState(() => load);
  const [snapshot, setSnapshot] = useState<Snapshot | string | null>(null), [published, setPublished] = useState<PublishedShare | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [status, setStatus] = useState('');
  usePageDialog(dialog);
  useEffect(() => {
    let active = true;
    void source().then(async value => sharingMode === 'text' && typeof value !== 'string' && value.kind === 'solve'
      ? singleText(value.rows[0].solve, precision) : value)
      .then(value => { if (active) setSnapshot(value); }).catch(failure => { if (active) setError(failure instanceof Error ? failure.message : 'Unable to prepare snapshot.'); });
    if (sharingMode === 'upload' && sharingConfigured()) void prepareProvider('google').catch(() => {});
    return () => { active = false; };
  }, [source, sharingMode, precision]);
  const dismiss = () => { if (!busy) { dialog.current?.close(); close(); } };
  const url = published ? typeof snapshot === 'string'
    ? `https://drive.google.com/file/d/${encodeURIComponent(published.id)}/view${published.resourceKey ? `?resourcekey=${encodeURIComponent(published.resourceKey)}` : ''}` : shareUrl(published) : '';
  const text = typeof snapshot === 'string' ? snapshot : snapshot ? snapshotText(snapshot, precision) : '';
  return <dialog ref={dialog} className="panel options-dialog" aria-labelledby={`${id}-title`} onCancel={event => { event.preventDefault(); dismiss(); }}>
    <div className="d-flex justify-content-between align-items-center gap-3 mb-3">
      <h2 id={`${id}-title`}>Share {typeof snapshot === 'string' ? 'result' : snapshot?.kind === 'solve' ? 'solve' : 'solves'} <InfoTip>{sharingMode === 'text' ? 'Copy a concise text summary. No sign-in or upload is required. Long averages include a preview of solve times.' : 'Anyone with the link can view this public result. Drive may show your identity. Public solve catalogs can be downloaded even after links are revoked. Private backups stay private.'}</InfoTip></h2>
      <button ref={button => { if (button) button.autofocus = true; }} className="btn-close" aria-label="Close sharing" disabled={busy} onClick={dismiss} />
    </div>
    {snapshot && typeof snapshot !== 'string' && <p>{snapshot.rows.length} {snapshot.rows.length === 1 ? 'solve' : 'solves'} selected</p>}
    {sharingMode === 'text' ? <>
      <label htmlFor={`${id}-text`}>Result to share</label>
      <textarea id={`${id}-text`} className="form-control mb-2" rows={6} readOnly value={text} onFocus={event => event.currentTarget.select()} />
      <button className="btn btn-primary" disabled={!snapshot} onClick={() => {
        if (!navigator.clipboard) { setStatus('Select and copy the result above.'); return; }
        void navigator.clipboard.writeText(text).then(() => setStatus('Result copied.')).catch(() => setStatus('Select and copy the result above.'));
      }}><ActionIcon action="copy" />Copy result</button>
    </> : <>
    {!sharingConfigured() && <p role="status">Google Drive sharing is not configured on this site yet.</p>}
    {!published ? <button className="btn btn-primary" disabled={busy || !snapshot || !sharingConfigured()} onClick={() => {
      setBusy(true); setError(''); setStatus('Publishing...');
      void connectSharing().then(() => typeof snapshot === 'string' ? publishText(snapshot) : publishShare(snapshot!)).then(file => { setPublished(file); setStatus('Snapshot published.'); })
        .catch(failure => { setError(failure instanceof Error ? failure.message : 'Publishing failed.'); setStatus(''); }).finally(() => setBusy(false));
    }}><GoogleLogo />{busy ? 'Publishing...' : 'Publish to my Google Drive'}</button> : <>
      <label className="d-block" htmlFor={`${id}-link`}>Public snapshot link</label>
      <input id={`${id}-link`} className="form-control mb-3" readOnly value={url} onFocus={event => event.currentTarget.select()} />
      <div className="d-flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={busy} onClick={() => {
          setError('');
          if (!navigator.clipboard) { setStatus('Select and copy the link above.'); return; }
          void navigator.clipboard.writeText(url).then(() => setStatus('Link copied.')).catch(() => setStatus('Select and copy the link above.'));
        }}><ActionIcon action="copy" />Copy link</button>
        <a className="btn btn-outline-primary" href={url} target="_blank" rel="noopener noreferrer">Open shared snapshot</a>
        <button className="btn btn-outline-danger" disabled={busy} onClick={() => {
          setBusy(true); setError('');
          void connectSharing().then(() => deleteShare(published.id)).then(() => { setPublished(null); setStatus('Link revoked. Catalog solves remain public for reuse. Downloaded copies cannot be recalled.'); })
            .catch(failure => setError(failure instanceof Error ? failure.message : 'Unable to revoke sharing.')).finally(() => setBusy(false));
        }}><GoogleLogo /><ActionIcon action="delete" />Revoke link</button>
      </div>
    </>}
    </>}
    {status && <p role="status" className="mt-3 mb-0">{status}</p>}
    {error && <p role="alert" className="mt-3 mb-0">{error}</p>}
  </dialog>;
}
