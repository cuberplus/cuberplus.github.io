import { useId, useRef, useState, type ReactNode } from 'react';
import { usePageDialog } from '@cuberplus/navigation';
import './management.css';

export function ManagementDialog({ title, children, close, busy = false }: {
  title: string; children: ReactNode; close: () => void; busy?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null), id = useId();
  usePageDialog(dialog);
  return <dialog ref={dialog} className="page-options-dialog management-dialog" aria-labelledby={`${id}-title`}
    onClose={event => { if (event.target === event.currentTarget) close(); }}
    onCancel={event => { if (event.target === event.currentTarget && busy) event.preventDefault(); }}>
    <header className="management-heading">
      <h1 id={`${id}-title`}>{title}</h1>
      <button type="button" ref={button => { if (button) button.autofocus = true; }} className="btn-close"
        aria-label={`Close ${title.toLowerCase()}`} disabled={busy} onClick={() => dialog.current?.close()} />
    </header>
    {children}
    {busy && <p role="status" className="mt-3 mb-0">Saving changes...</p>}
  </dialog>;
}
export function ConfirmManagementAction({ title, children, action, close, label = 'Delete' }: {
  title: string; children: ReactNode; action: () => Promise<void>; close: () => void; label?: string;
}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <ManagementDialog title={title} close={close} busy={busy}>
    <fieldset className="management-confirm-content" disabled={busy}>{children}</fieldset>
    {error && <p role="alert" className="mt-3">{error}</p>}
    <div className="management-actions mt-3">
      <button type="button" className="btn btn-outline-secondary" disabled={busy} onClick={close}>Cancel</button>
      <button type="button" className="btn btn-danger" disabled={busy} onClick={() => {
        setBusy(true); setError('');
        void action().then(close).catch(failure => setError(failure instanceof Error ? failure.message : 'Changes could not be saved.'))
          .finally(() => setBusy(false));
      }}>{label}</button>
    </div>
  </ManagementDialog>;
}
