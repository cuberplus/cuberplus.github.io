import { createContext, useContext, useEffect, useId, useRef, useState, type RefObject } from 'react';

import { APP_VERSION } from '../config/version';
export { APP_VERSION } from '../config/version';
export { SettingsContext, SettingsProvider } from './settings';
export type Tool = 'home' | 'timer' | 'smartcubeanalyzer' | 'scrambler' | 'database' | 'explorer' | 'trainer' | 'options' | 'share';
export const PageVisible = createContext(true);
export const PageLocation = createContext('');
export function usePageDialog(ref: RefObject<HTMLDialogElement>, autoOpen = true) {
  const visible = useContext(PageVisible);
  useEffect(() => {
    const dialog = ref.current;
    if (visible && autoOpen) dialog?.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, [ref, visible, autoOpen]);
  return visible;
}
export const links = [
  ['home', '/', 'Home', 'M3 10 12 3l9 7M5 9v12h5v-7h4v7h5V9'],
  ['timer', '/timer/', 'Timer', 'M9 2h6m-3 0v3m6 2 2-2M12 9v5l3 2M21 14a9 9 0 1 1-18 0 9 9 0 0 1 18 0'],
  ['smartcubeanalyzer', '/analyzer/', 'Smartcube Analyzer', 'M3 3v18h18M7 16l4-5 4 2 5-7'],
  ['trainer', '/trainer/', 'Trainer', 'M15.5 22h3l-1.7-4.2c2.8-.4 4.7-2 4.8-4.1 1.6-1.5 1.8-4 .2-5.7.5-2.8-2.2-5.2-5-4.9C14.3 1.4 11 1.2 8.8 3 6.2 2.8 3.9 4.5 3.5 6.9.9 8.7 1.2 12.6 3.8 13.9c1 .5 2 .5 3 .3-.6 2.3 1.3 4.4 3.6 4.3l2.2-.3L15.5 22ZM9 5.5c-.6 1.5-1.8 1.3-3.1 2.2-1.4 1-1.3 2.4.3 2.8 1 .3 2.2-.2 2.9.5.6.6.2 1.6-.3 2.1m3.5-8.4c2.1.3 2 2.7.7 3.6-1.4.9-2 1.7-1.9 3.3m6.6-4.3c-1.4.2-2.2 1.4-2 2.6.3 1.5-.8 2.4-2.3 3.1-1 .5-2.3.8-3.2.5M20 11c-2.3-.9-3.1.6-4.1.9m1.6 4.1c-1.5-.7-3.2-.5-4.7.2'],
  ['scrambler', '/scrambler/', 'Scrambler', 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM7 7h.01M17 7h.01M12 12h.01M7 17h.01M17 17h.01'],
  ['database', '/database/', 'Database', 'M12 6C9 4 6 4 3 4v14c3 0 6 0 9 3 3-3 6-3 9-3V4c-3 0-6 0-9 2Zm0 0v15'],
  ['explorer', '/explorer/', 'Explorer', 'm3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15'],
  ['options', '/options/', 'Options', 'M4 7h16M4 17h16M8 4v6M16 14v6'],
] as const;

export default function Navigation({ current }: { current: Tool }) {
  const [open, setOpen] = useState(false), id = useId(), toggle = useRef<HTMLButtonElement>(null), visible = useContext(PageVisible);
  useEffect(() => { if (!visible) setOpen(false); }, [visible]);
  return <div className={`cuberplus-navigation cuberplus-navigation--${current}`} onKeyDown={event => {
    if (event.key === 'Escape' && open) { setOpen(false); toggle.current?.focus(); }
  }}>
    <div className="cuberplus-title"><a className="cuberplus-brand" href="/" aria-label="CuberPlus home">Cuber<span className="cuberplus-brand-plus">Plus</span></a></div>
    <button ref={toggle} type="button" className="cuberplus-menu btn btn-outline-secondary" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>Menu <span aria-hidden="true">{open ? '\u00d7' : '\u2630'}</span></button>
    <nav id={id} className={`cuberplus-links${open ? ' is-open' : ''}`} aria-label="CuberPlus" onClick={() => setOpen(false)}>
      {links.map(([id, href, label, path]) => <a key={id} href={href} title={label} aria-label={label} aria-current={current === id ? 'page' : undefined}>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={path} /></svg>
        <span>{id === 'smartcubeanalyzer' ? 'Analyzer' : label}</span>
      </a>)}
    </nav>
  </div>;
}

export function Footer() {
  return <footer className="cuberplus-footer">
    <span>&copy; CuberPlus 2026 &middot; {APP_VERSION}</span>
    <div className="cuberplus-footer-socials">
      {/* Bootstrap Icons (MIT): /licenses/bootstrap-icons.txt */}
      <a href="https://discord.gg/ft7tmsSWs" target="_blank" rel="noopener noreferrer" aria-label="CuberPlus on Discord">
        <svg width="24" height="24" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false">
          <path d="M13.545 2.907a13.2 13.2 0 0 0-3.257-1.011.05.05 0 0 0-.052.025c-.141.25-.297.577-.406.833a12.2 12.2 0 0 0-3.658 0 8 8 0 0 0-.412-.833.05.05 0 0 0-.052-.025c-1.125.194-2.22.534-3.257 1.011a.04.04 0 0 0-.021.018C.356 6.024-.213 9.047.066 12.032q.003.022.021.037a13.3 13.3 0 0 0 3.995 2.02.05.05 0 0 0 .056-.019q.463-.63.818-1.329a.05.05 0 0 0-.01-.059l-.018-.011a9 9 0 0 1-1.248-.595.05.05 0 0 1-.02-.066l.015-.019q.127-.095.248-.195a.05.05 0 0 1 .051-.007c2.619 1.196 5.454 1.196 8.041 0a.05.05 0 0 1 .053.007q.121.1.248.195a.05.05 0 0 1-.004.085 8 8 0 0 1-1.249.594.05.05 0 0 0-.03.03.05.05 0 0 0 .003.041c.24.465.515.909.817 1.329a.05.05 0 0 0 .056.019 13.2 13.2 0 0 0 4.001-2.02.05.05 0 0 0 .021-.037c.334-3.451-.559-6.449-2.366-9.106a.03.03 0 0 0-.02-.019m-8.198 7.307c-.789 0-1.438-.724-1.438-1.612s.637-1.613 1.438-1.613c.807 0 1.45.73 1.438 1.613 0 .888-.637 1.612-1.438 1.612m5.316 0c-.788 0-1.438-.724-1.438-1.612s.637-1.613 1.438-1.613c.807 0 1.451.73 1.438 1.613 0 .888-.631 1.612-1.438 1.612" />
        </svg>
      </a>
      <a href="https://github.com/CuberPlus/cuberplus.github.io" target="_blank" rel="noopener noreferrer" aria-label="CuberPlus on GitHub">
        <svg width="24" height="24" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false">
          <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8" />
        </svg>
      </a>
    </div>
  </footer>;
}
