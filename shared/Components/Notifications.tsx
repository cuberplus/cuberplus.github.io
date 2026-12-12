import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { PageVisible } from '@cuberplus/navigation';
import { NotificationClose } from './NotificationClose';
import './Notifications.css';

const NotificationHost = createContext<HTMLElement | null>(null);

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!host) return;
    const sync = () => {
      const modal = Boolean(document.querySelector('dialog[open], .modal.show'));
      host.hidden = modal || !host.childElementCount;
      if (typeof host.showPopover !== 'function') return;
      if (host.hidden) {
        if (host.matches(':popover-open')) host.hidePopover();
      } else if (!host.matches(':popover-open')) host.showPopover();
    };
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'class'] });
    sync();
    return () => observer.disconnect();
  }, [host]);
  return <NotificationHost.Provider value={host}>
    {children}
    <div ref={setHost} {...{ popover: 'manual' }} className="notification-stack" role="region" aria-label="Notifications" />
  </NotificationHost.Provider>;
}

export function Notifications({ children }: { children: ReactNode }) {
  const host = useContext(NotificationHost), visible = useContext(PageVisible);
  if (!visible) return null;
  return host ? createPortal(children, host) : <div className="notification-stack" role="region" aria-label="Notifications">{children}</div>;
}

export function Notification({ children, label, dismissLabel, dismiss, error = false, className = '' }: {
  children: ReactNode; label: string; dismissLabel: string; dismiss: () => void; error?: boolean; className?: string;
}) {
  const card = useRef<HTMLDivElement>(null), priorFocus = useRef<Element | null>(document.activeElement);
  return <div ref={card} className={`notification-card ${className}`} role={error ? 'alert' : 'status'} aria-label={label}>
    {children}
    <NotificationClose label={dismissLabel} onClick={() => {
      const element = card.current, focused = element?.contains(document.activeElement);
      const next = element?.nextElementSibling?.querySelector('button') ?? element?.previousElementSibling?.querySelector('button');
      dismiss();
      if (focused) {
        if (next instanceof HTMLElement) next.focus();
        else if (priorFocus.current instanceof HTMLElement && priorFocus.current.isConnected) priorFocus.current.focus();
      }
    }} />
  </div>;
}
