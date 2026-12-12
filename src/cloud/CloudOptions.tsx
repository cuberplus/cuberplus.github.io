import { useContext, useEffect, useState } from 'react';
import { PageLocation, PageVisible } from '@cuberplus/navigation';
import { backupNow, cloudState, configureCloud, connectCloud, disconnectCloud, dismissCloudMessage, ignoreCloudMessage, initializeCloud, restoreNow, subscribeCloud } from './backup';
import { isConfigured, prepareProvider, providerNames } from './providers';
import { GoogleLogo } from '../../shared/Components/GoogleLogo';
import { InfoTip } from '../../shared/Components/InfoTip';
import { SettingsSection } from '../../shared/Components/SettingsSection';
import { TOOLTIPS } from '../../shared/tooltips';
import { SharedOptions } from '../sharing/SharedOptions';
import { estimatedBackupPercent, type BackupProgress } from './backupEstimate';
import { Notification, Notifications } from '../../shared/Components/Notifications';
import { OptionsIcon } from '../../shared/Components/PageOptionsButton';

function useCloud() {
  const [state, setState] = useState(cloudState);
  useEffect(() => subscribeCloud(() => setState(cloudState())), []);
  return state;
}
function useBackupPercent(progress: BackupProgress | null, visible: boolean): number {
  const [display, setDisplay] = useState({ startedAt: -1, percent: 0 });
  useEffect(() => {
    if (!progress || !visible) return;
    const tick = () => setDisplay(previous => ({
      startedAt: progress.startedAt,
      percent: Math.max(previous.startedAt === progress.startedAt ? previous.percent : 0, estimatedBackupPercent(progress)),
    }));
    tick();
    if (progress.complete) return;
    const timer = window.setInterval(tick, 100);
    return () => window.clearInterval(timer);
  }, [progress, visible]);
  return progress ? display.startedAt === progress.startedAt ? display.percent : estimatedBackupPercent(progress) : 0;
}
export function CloudOptions() {
  const state = useCloud();
  const address = useContext(PageLocation), visible = useContext(PageVisible);
  const [openRequest, setOpenRequest] = useState(0);
  useEffect(() => {
    if (!visible) return;
    let frame = 0;
    const reveal = () => {
      setOpenRequest(value => value + 1);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const button = document.querySelector<HTMLButtonElement>('#cloud-heading > button');
        button?.scrollIntoView?.({ block: 'start' });
        button?.focus({ preventScroll: true });
      });
    };
    if (new URLSearchParams(address.split('?')[1] ?? '').get('section') === 'cloud') reveal();
    window.addEventListener('cuberplus-open-cloud-options', reveal);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('cuberplus-open-cloud-options', reveal); };
  }, [address, visible]);
  useEffect(() => { if (isConfigured(state.provider)) void prepareProvider(state.provider).catch(() => {}); }, [state.provider]);
  return <SettingsSection title="Cloud backup" id="cloud-heading" openRequest={openRequest} help={<InfoTip>{TOOLTIPS.cloudOptions.overview}</InfoTip>}>
    <div className="cloud-backup-layout">
    <section className="cloud-backup-panel" aria-label="Backup and connection">
    {!state.configured ? <div role="status" className="backup-status mb-3">Provider unavailable<InfoTip>{TOOLTIPS.cloudOptions.unconfigured(providerNames[state.provider])}</InfoTip></div>
      : <p className="backup-status mb-3">{state.connected ? `Connected to ${providerNames[state.provider]}` : 'Not connected'}</p>}
    <div className="d-flex flex-wrap gap-2 mb-3">
      {state.connected
        ? <button className="btn btn-primary" disabled={state.busy} onClick={() => { void backupNow(); }}><GoogleLogo />Back up now</button>
        : <button className="btn btn-primary" disabled={state.busy || !state.configured} onClick={() => { void connectCloud(); }}><GoogleLogo />Connect Google Drive</button>}
      <button className="btn btn-outline-secondary" disabled={state.busy || !state.connected} onClick={() => {
        void restoreNow().then(success => { if (success) window.location.reload(); });
      }}><GoogleLogo />Restore backup</button>
      {state.connected && <button className="btn btn-outline-secondary" disabled={state.busy || !state.configured} onClick={() => { void connectCloud(); }}><GoogleLogo />Reconnect Google Drive</button>}
      <button className="btn btn-outline-secondary" disabled={state.busy || !state.connected} onClick={() => { void disconnectCloud(); }}><GoogleLogo />Disconnect</button>
    </div>
    <p className="backup-status mb-1">Last successful backup: {state.lastBackup ? new Date(state.lastBackup).toLocaleString() : 'Never'}<InfoTip>{TOOLTIPS.cloudOptions.restore}</InfoTip></p>
    {state.every100 && <p className="backup-status mb-0">{state.pending} / 100 new solves since the last successful backup</p>}
    </section>
    <fieldset className="cloud-backup-panel">
    <legend className="h6">Automatic backups <InfoTip>{TOOLTIPS.cloudOptions.automaticBackups}</InfoTip></legend>
    <label className="d-flex align-items-center gap-2 py-2"><input className="form-check-input m-0 flex-shrink-0" type="checkbox" checked={state.every100} disabled={state.busy}
      onChange={event => configureCloud(state.provider, event.target.checked, state.onPb)} />Back up every 100 solves</label>
    <label className="d-flex align-items-center gap-2 py-2"><input className="form-check-input m-0 flex-shrink-0" type="checkbox" checked={state.onPb} disabled={state.busy}
      onChange={event => configureCloud(state.provider, state.every100, event.target.checked)} />Back up after a PB</label>
    </fieldset>
    <SharedOptions disabled={state.busy} />
    </div>
  </SettingsSection>;
}
export function CloudNotice() {
  const state = useCloud();
  useEffect(() => {
    const resume = () => { if (!document.hidden) void initializeCloud(); };
    resume();
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    return () => { window.removeEventListener('online', resume); document.removeEventListener('visibilitychange', resume); };
  }, []);
  return <CloudNotification state={state} dismiss={dismissCloudMessage} ignore={ignoreCloudMessage} connect={() => { void connectCloud(); }} />;
}
export function CloudNotification({ state, dismiss, ignore, connect }: {
  state: ReturnType<typeof cloudState>; dismiss: () => void; ignore: () => void; connect: () => void;
}) {
  const percent = useBackupPercent(state.backupProgress, Boolean(state.message));
  if (!state.message) return null;
  const complete = Boolean(state.backupProgress?.complete);
  return <Notifications><Notification label="Cloud backup" error={state.error} dismissLabel="Dismiss cloud backup notification" dismiss={dismiss}
    className={complete ? 'cloud-notification--done' : ''}>
    <div className="cloud-notification-content">
    {state.busy ? <svg className="backup-indicator backup-indicator--working" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12" fill="none" stroke="currentColor" strokeWidth="4" strokeDasharray="55 21" /></svg>
      : complete && <svg className="backup-indicator backup-indicator--done" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14" fill="currentColor" /><path d="m9 16 5 5 9-10" fill="none" stroke="var(--cp-panel)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>}
    <div><strong>{complete ? 'Backup complete' : 'Cloud backup'}</strong><p className="mb-0 mt-1">{state.message}</p>
    {state.backupProgress && <div className="mt-2" aria-live="off">
      <progress className="w-100" aria-label="Cloud backup progress" max={100} value={percent}
        aria-valuetext={state.backupProgress.complete ? 'Backup complete' : `Estimated ${Math.floor(percent)}%`} />
      <p className="small mb-0">{state.backupProgress.complete ? '100% complete' : `Estimated ${Math.floor(percent)}%`}
        {' - '}{state.backupProgress.solveCount.toLocaleString()} solves</p>
    </div>}
    </div></div>
    {state.error && <div className="notification-actions">
      {!state.connected && <button className="btn btn-primary" disabled={state.busy || !state.configured} onClick={connect}><GoogleLogo />Sign in to Google</button>}
      <button className="btn btn-outline-secondary" onClick={ignore}>Ignore</button>
      <a className="btn btn-outline-secondary page-options-button" href="/options/?section=cloud" onClick={event => {
        if (!event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey &&
            location.pathname === '/options/' && new URLSearchParams(location.search).get('section') === 'cloud') {
          window.dispatchEvent(new Event('cuberplus-open-cloud-options'));
        }
      }}><OptionsIcon />Options</a>
    </div>}
  </Notification></Notifications>;
}
