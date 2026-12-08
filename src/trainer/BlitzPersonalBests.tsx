import { useEffect, useRef, useState, type RefObject } from 'react';
import { formatMilliseconds } from '../../shared/display';
import type { BlitzRun } from './blitz';
import { NotificationClose } from '../../shared/Components/NotificationClose';
import { ShareResult } from './ShareResult';

const message = (run: BlitzRun) => `New ${run.kind} Blitz PB: ${formatMilliseconds(run.milliseconds)}s!`;

export function BlitzPersonalBests({ runs, visible, dismiss, open, returnFocus }: {
  runs: BlitzRun[]; visible: boolean; dismiss: (id: string) => void; open: (run: BlitzRun) => void; returnFocus: RefObject<HTMLButtonElement>;
}) {
  const container = useRef<HTMLDivElement>(null), announced = useRef(new Set<string>());
  const [announcement, setAnnouncement] = useState('');
  const topLayer = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function';
  useEffect(() => {
    const sync = () => {
      const element = container.current;
      if (!element) return;
      const show = visible && runs.length > 0;
      if (topLayer && !show && element.matches(':popover-open')) element.hidePopover();
      element.hidden = !show;
      if (!show || document.querySelector('dialog[open]')) return;
      if (topLayer && !element.matches(':popover-open')) element.showPopover();
      const fresh = runs.filter(run => !announced.current.has(run.id));
      if (!fresh.length) return;
      fresh.forEach(run => announced.current.add(run.id));
      const text = fresh.map(message).join(' ');
      const announcer = document as Document & { ariaNotify?: (text: string) => void };
      if (announcer.ariaNotify) announcer.ariaNotify(text);
      else setAnnouncement(text);
    };
    const modalChanged = (event: Event) => { if (event.target instanceof HTMLDialogElement) sync(); };
    sync();
    document.addEventListener('toggle', modalChanged, true);
    document.addEventListener('close', modalChanged, true);
    return () => {
      document.removeEventListener('toggle', modalChanged, true);
      document.removeEventListener('close', modalChanged, true);
    };
  }, [runs, visible, topLayer]);
  return <>
    <div className="visually-hidden" role="status">{announcement}</div>
    <div ref={container} {...{ popover: topLayer ? 'manual' : undefined }} className="blitz-notifications" role="region" aria-label="Blitz notifications">
      {runs.map(run => <article key={run.id} className="blitz-pb-toast" aria-label={`${run.kind} Blitz personal best`}>
        <button type="button" className="blitz-pb-content" aria-haspopup="dialog" onClick={() => open(run)}>
          <PartyPopper />
          <span><strong>New {run.kind} Blitz PB!</strong><span className="d-block blitz-pb-time">{formatMilliseconds(run.milliseconds)}s</span><span className="visually-hidden">View Blitz details</span></span>
        </button>
        <div className="blitz-pb-actions"><ShareResult run={run} showInfo={false} /></div>
        <NotificationClose label="Dismiss Blitz personal best" onClick={event => {
          const toast = event.currentTarget.closest('article');
          const focused = toast?.contains(document.activeElement);
          const next = toast?.nextElementSibling?.querySelector('button') ?? toast?.previousElementSibling?.querySelector('button') ?? returnFocus.current;
          dismiss(run.id);
          if (focused) next?.focus();
        }} />
      </article>)}
    </div>
  </>;
}

function PartyPopper() {
  return <svg className="blitz-party-popper" width="80" height="80" viewBox="0 0 96 96" aria-hidden="true" focusable="false">
    <g className="blitz-popper-confetti" strokeWidth="3" strokeLinecap="round" fill="none">
      <path d="M56 31q-9-13 3-16t3-10" stroke="#ff9bc6" />
      <path d="M65 45q17 5 15-6t10-7" stroke="#90dcd2" />
      <path d="m43 22-4-7m34 7 5-7m-2 46 7 3" stroke="#ffce66" />
      <path d="m73 7 2 4 5 1-4 3 1 5-4-2-4 2 1-5-4-3 5-1Z" fill="#ffce66" stroke="none" />
      <path d="m49 39 4-6m15-1 5-2" stroke="#c7a6ff" />
      <circle cx="87" cy="21" r="3" fill="#ff9bc6" stroke="none" />
      <circle cx="31" cy="25" r="2.5" fill="#90dcd2" stroke="none" />
      <circle cx="65" cy="61" r="2.5" fill="#ffce66" stroke="none" />
    </g>
    <g className="blitz-popper-cone">
      <path d="M18 84 29 40 62 66Z" fill="#ffb5d3" stroke="#65406c" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="m21 73 13 3m-9-20 27 16" stroke="#ffce66" strokeWidth="6" />
      <ellipse cx="45" cy="53" rx="22" ry="8" transform="rotate(39 45 53)" fill="#79558b" stroke="#65406c" strokeWidth="2.5" />
      <path d="M30 43q12 2 29 21" fill="none" stroke="#e9c9ff" strokeWidth="3" strokeLinecap="round" />
      <g fill="#49304e"><circle cx="29" cy="62" r="2" /><circle cx="40" cy="68" r="2" /></g>
      <g fill="#ed7ca6"><ellipse cx="25" cy="65" rx="3" ry="1.5" /><ellipse cx="42" cy="73" rx="3" ry="1.5" /></g>
      <path d="M29 70q2 6 7 3" fill="none" stroke="#49304e" strokeWidth="2" strokeLinecap="round" />
    </g>
  </svg>;
}
