import { lazy, Suspense, useContext, useState } from 'react';
import { SettingsContext } from '@cuberplus/navigation';
import { createPortal } from 'react-dom';
import type { Snapshot } from './snapshot';
import { ActionIcon } from '../../shared/Components/ActionIcon';

const ShareDialog = lazy(() => import('./ShareDialog'));
export function ShareButton({ load, text, label = 'Share solve', disabled = false }: { load: () => Promise<Snapshot | string>; text?: (precision: 2 | 3) => string | Promise<string>; label?: string; disabled?: boolean }) {
  const { sharingMode, precision } = useContext(SettingsContext);
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="btn btn-outline-primary" disabled={disabled} onClick={() => setOpen(true)}><ActionIcon action="share" />{label}</button>
    {open && createPortal(<Suspense fallback={<span role="status">Loading sharing...</span>}><ShareDialog load={sharingMode === 'text' && text ? async () => text(precision) : load} close={() => setOpen(false)} /></Suspense>, document.body)}
  </>;
}
