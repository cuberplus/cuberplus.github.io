import { useEffect, useState } from 'react';
import { SettingsSection } from '../../shared/Components/SettingsSection';
import { InfoTip } from '../../shared/Components/InfoTip';
import { Notifications } from '../../shared/Components/Notifications';
import { PbNotification } from '../../timer/src/Components/PbNotification';
import { CloudNotification } from '../cloud/CloudOptions';
import { developerChanged, jsonBackupEnabled, jsonBackupKey, simulationEnabled, simulationKey } from './local';
import { ExportNotification } from '../../shared/Components/ExportNotification';
import { ImportNotification } from '../../shared/Components/ImportNotification';
import { ShareButton } from '../sharing/ShareButton';
import { BREAK_ACTIVE, BREAK_CHANGED, breakDefaults, readTimerBreak } from '../../timer/src/Core/breakReminder';
import { createWaterBreakPreview } from './waterBreakPreview';
import { ManagementPreview } from './ManagementPreview';
import './DeveloperOptions.css';

async function previewPbSnapshot() {
  const [{ loadCube }, { singleSnapshot }] = await Promise.all([import('../../timer/src/Core/puzzle'), import('../sharing/snapshot')]);
  const cube = await loadCube(), scramble = "R U R' U'";
  return singleSnapshot({
    version: 1, id: 'preview-pb', session: 'Preview', device: '', reason: '', status: 'complete', timingBasis: 'host',
    createdAt: new Date().toISOString(), duration: 12340, scramble, startFacelets: cube.facelets(cube.solved().applyAlg(scramble)),
    moves: ["U", "R", "U'", "R'"].map((move, index) => ({
      move, elapsed: [0, 4000, 8000, 12340][index], hostTime: [0, 4000, 8000, 12340][index], localTimestamp: null, cubeTimestamp: null,
    })),
  });
}

type CloudPreview = 'error' | 'working' | 'done' | null;
export function DeveloperOptions() {
  const [simulation, setSimulation] = useState(simulationEnabled);
  const [csv, setCsv] = useState<'working' | 'done' | null>(null);
  const [importPreview, setImportPreview] = useState<'working' | 'saving' | 'done' | null>(null);
  const [jsonBackup, setJsonBackup] = useState(jsonBackupEnabled);
  const [cloud, setCloud] = useState<CloudPreview>(null), [pb, setPb] = useState(false);
  const [startedAt, setStartedAt] = useState(0), [status, setStatus] = useState('');
  const [waterBreak, setWaterBreak] = useState(readTimerBreak);
  const [management, setManagement] = useState<'backups' | 'shares' | null>(null);
  useEffect(() => {
    const refresh = () => setWaterBreak(readTimerBreak());
    window.addEventListener(BREAK_CHANGED, refresh); window.addEventListener('storage', refresh);
    return () => { window.removeEventListener(BREAK_CHANGED, refresh); window.removeEventListener('storage', refresh); };
  }, []);
  useEffect(() => {
    if (!waterBreak) return;
    const timeout = setTimeout(() => setWaterBreak(readTimerBreak()), Math.min(2147483647, Math.max(0, waterBreak.until - Date.now())));
    return () => clearTimeout(timeout);
  }, [waterBreak]);
  function showWaterBreak(show: boolean): void {
    try {
      if (show) localStorage.setItem(BREAK_ACTIVE, JSON.stringify(createWaterBreakPreview()));
      else localStorage.removeItem(BREAK_ACTIVE);
      setWaterBreak(readTimerBreak()); setStatus('');
      window.dispatchEvent(new Event(BREAK_CHANGED));
    } catch { setStatus('Could not change the water-break notification.'); }
  }
  const dismissCloud = () => setCloud(null);
  const showCloud = (kind: Exclude<CloudPreview, null>) => {
    setStartedAt(performance.now());
    setCloud(kind);
  };
  return <>
    <SettingsSection title="Developer options" className="developer-options-section" help={<InfoTip>Local-only tools. Preview notifications use simulated data and do not change saved solves. Sharing a sample requires explicitly publishing it. Enabled cube and JSON backup tools appear in Timer.</InfoTip>}>
      <div className="developer-options-groups">
      <fieldset className="developer-option-group">
        <legend>Timer tools</legend>
      <div className="developer-control"><label className="d-flex align-items-center gap-2"><input type="checkbox" className="form-check-input m-0" checked={simulation} onChange={event => {
        try {
          sessionStorage.setItem(simulationKey, String(event.target.checked));
          setSimulation(event.target.checked);
          setStatus('');
          window.dispatchEvent(new Event(developerChanged));
        } catch { setStatus('Could not save the simulated cube setting for this tab.'); }
      }} />Enable simulated cube</label><InfoTip>Show Try simulated cube in Timer cube setup. It enables manual cube moves and simulated solves without Bluetooth hardware for this tab only.</InfoTip></div>
      <div className="developer-control"><label className="d-flex align-items-center gap-2"><input type="checkbox" className="form-check-input m-0" checked={jsonBackup} onChange={event => {
        try {
          sessionStorage.setItem(jsonBackupKey, String(event.target.checked));
          setJsonBackup(event.target.checked);
          setStatus('');
          window.dispatchEvent(new Event(developerChanged));
        } catch { setStatus('Could not save the JSON backup setting for this tab.'); }
      }} />Enable JSON backup controls</label><InfoTip>Show Export JSON and Import JSON in Timer session history for this tab only. These controls export real saved solves and settings or restore them from a backup.</InfoTip></div>
      </fieldset>
      <fieldset className="developer-option-group">
        <legend>Timer notifications</legend>
        <div className="developer-control"><button type="button" className="btn btn-outline-secondary" onClick={() => setPb(true)}>Preview PB</button><InfoTip>Show a sample Single personal-best celebration without saving a solve or record. Share PB opens the real sharing setup for the sample; nothing is uploaded unless you publish it.</InfoTip></div>
      <div className="developer-control">
        <span>Water-break notification</span><InfoTip>{`Show a ${breakDefaults.minutes}-minute Timer water break with PLL Gc practice, or close the current break. No solves are saved and reminder rules stay unchanged.`}</InfoTip>
      </div>
        <div className="developer-paired-actions" role="group" aria-label="Water-break notification">
          <button type="button" className="btn btn-outline-primary" onClick={() => showWaterBreak(true)}>Show water break</button>
          <button type="button" className="btn btn-outline-primary" disabled={!waterBreak} onClick={() => showWaterBreak(false)}>Force off</button>
        </div>
      </fieldset>
      <fieldset className="developer-option-group">
        <legend>Management dialogs</legend>
        <div className="developer-control"><button type="button" className="btn btn-outline-secondary" onClick={() => setManagement('backups')}>Preview Manage Backups</button><InfoTip>Open the real backup manager with simulated sessions. Backup, restore, and deletion only change the preview; Google Drive and local solves are untouched.</InfoTip></div>
        <div className="developer-control"><button type="button" className="btn btn-outline-secondary" onClick={() => setManagement('shares')}>Preview Manage Shared Solves</button><InfoTip>Open the real shared-solves manager with sample solves and averages. Revoking or deleting only changes the preview; no sign-in or cloud requests are made.</InfoTip></div>
      </fieldset>
      <fieldset className="developer-option-group">
        <legend>Cloud backup notifications</legend>
        <div className="developer-control"><button type="button" className="btn btn-outline-secondary" onClick={() => showCloud('working')}>Preview backup in progress</button><InfoTip>Show the working animation and estimated progress for a simulated 100-solve backup. No solves are uploaded; use Preview completed backup to show its finished state.</InfoTip></div>
        <div className="developer-control"><button type="button" className="btn btn-outline-secondary" onClick={() => showCloud('done')}>Preview completed backup</button><InfoTip>Show the completed backup notification with its checkmark animation and 100% progress. This replaces any cloud backup preview without performing a real backup.</InfoTip></div>
        <div className="developer-control"><button type="button" className="btn btn-outline-secondary" onClick={() => showCloud('error')}>Preview backup failure</button><InfoTip>Show a simulated cloud backup failure in the standard notification stack. Sign in starts a preview only, and Ignore or close dismisses it without changing real backup settings.</InfoTip></div>
      </fieldset>
      <fieldset className="developer-option-group">
        <legend>Import notifications</legend>
        <div className="developer-control"><button type="button" className="btn btn-outline-secondary" onClick={() => setImportPreview('working')}>Preview import in progress</button><InfoTip>Preview CSV import progress without importing or changing saved solves.</InfoTip></div>
        <div className="developer-control"><button type="button" className="btn btn-outline-secondary" onClick={() => setImportPreview('saving')}>Preview import saving</button><InfoTip>Preview the final saving stage with its activity animation and saved-solve count. No solves are written.</InfoTip></div>
        <div className="developer-control"><button type="button" className="btn btn-outline-secondary" onClick={() => setImportPreview('done')}>Preview completed import</button><InfoTip>Preview the import completion animation without changing saved solves.</InfoTip></div>
      </fieldset>
      <fieldset className="developer-option-group">
        <legend>CSV export notifications</legend>
        <div className="developer-control"><button type="button" className="btn btn-outline-secondary" onClick={() => setCsv('working')}>Preview CSV export in progress</button><InfoTip>Preview the CSV export notification without exporting your solves.</InfoTip></div>
        <div className="developer-control"><button type="button" className="btn btn-outline-secondary" onClick={() => setCsv('done')}>Preview completed CSV export</button><InfoTip>Preview a finished export. Its download link contains only a sample CSV, not your saved solves.</InfoTip></div>
      </fieldset>
      </div>
      {status && <p role="status" className="mt-2 mb-0">{status}</p>}
    </SettingsSection>
    {management && <ManagementPreview key={management} kind={management} close={() => setManagement(null)} />}
    {csv && <ExportNotification working={csv === 'working'} url="data:text/csv;charset=utf-8,time%0A12.34%0A" filename="sample-solves.csv" dismiss={() => setCsv(null)} />}
    {importPreview && <ImportNotification working={importPreview !== 'done'} progress={{
      processed: importPreview === 'working' ? 50 : 100, total: 100, analyzed: 95, skipped: 5, failed: 0,
      remainingMs: importPreview === 'working' ? 2000 : null, ...(importPreview === 'saving' ? { saved: 50, savingTotal: 95 } : {}),
    }} message="Imported 95 solves; skipped 5 duplicates." dismiss={() => setImportPreview(null)} />}
    {cloud && <CloudNotification state={{
      provider: 'google', every100: true, onPb: false, pending: 100, lastBackup: null, configured: true,
      connected: cloud !== 'error', busy: cloud === 'working', error: cloud === 'error',
      message: cloud === 'error' ? 'Sign in to Google to back up your pending solves. Your solves are saved on this device.'
        : cloud === 'working' ? 'Uploading 100 solves to Google Drive...' : 'Backed up 100 solves to Google Drive.',
      backupProgress: cloud === 'error' ? null : { startedAt, estimatedMs: 120000, solveCount: 100, complete: cloud === 'done' },
    }} dismiss={dismissCloud} ignore={dismissCloud} connect={() => showCloud('working')} />}
    {pb && <Notifications><PbNotification name="Single" time="12.34" dismiss={() => setPb(false)}
      open={() => setStatus('This personal best is a preview.')} share={<ShareButton label="Share PB" load={previewPbSnapshot} />} /></Notifications>}
  </>;
}
