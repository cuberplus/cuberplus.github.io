import type { MouseEventHandler } from 'react';
import './NotificationClose.css';

export function NotificationClose({ label, onClick, autoFocus = false }: { label: string; onClick: MouseEventHandler<HTMLButtonElement>; autoFocus?: boolean }) {
  return <button type="button" className="notification-close" aria-label={label} onClick={onClick} ref={button => { if (button) button.autofocus = autoFocus; }}>
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><path d="m6 6 12 12M18 6 6 18" /></svg>
  </button>;
}
