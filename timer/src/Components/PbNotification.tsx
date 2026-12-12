import { useId, type ReactNode } from 'react';
import { Notification } from '../../../shared/Components/Notifications';
import './PbNotification.css';

export function PbNotification({ name, time, open, dismiss, share }: {
  name: string; time: string; open: () => void; dismiss: () => void; share: ReactNode;
}) {
  const id = `pb-disco-${useId().replace(/:/g, '')}`;
  return <Notification className="pb-celebration" label="Personal best" dismissLabel="Dismiss personal best" dismiss={dismiss}>
    <button className="pb-open" aria-label={`View PB ${name}`} onClick={open}>
      <svg width="52" height="64" viewBox="0 0 64 80" aria-hidden="true" focusable="false">
        <defs><pattern id={id} width="12" height="12" patternUnits="userSpaceOnUse">
          <path d="M0 0h12v12H0z" fill="#c8ddf5" /><path d="M0 0h6v6H0zM6 6h6v6H6z" fill="#7d8dba" />
          <path d="M0 6h6v6H0z" fill="#b695ef" /><path d="M0 0h12v12H0zM6 0v12M0 6h12" fill="none" stroke="#181f2d" strokeWidth="0.7" />
        </pattern></defs>
        <path d="M32 0v16" stroke="#c8ddf5" strokeWidth="2" />
        <g className="pb-disco-ball"><circle cx="32" cy="40" r="24" fill={`url(#${id})`} stroke="#e8edf5" />
          <path d="M21 20c-7 12-7 28 0 40M43 20c7 12 7 28 0 40" fill="none" stroke="#e8edf5" opacity="0.6" /></g>
        <path className="pb-sparkles" d="M9 12v10M4 17h10M56 59v10M51 64h10" fill="none" stroke="#f5b942" strokeWidth="2" />
      </svg>
      <span><strong>New personal best!</strong><span className="d-block">{name}: {time}s</span></span>
    </button>
    <div className="pb-actions">{share}</div>
  </Notification>;
}
