import { useState } from 'react';
import { SettingsSection } from '../../shared/Components/SettingsSection';
import { InfoTip } from '../../shared/Components/InfoTip';
import { Notifications } from '../../shared/Components/Notifications';
import { PbNotification } from '../../timer/src/Components/PbNotification';
import { CloudNotification } from '../cloud/CloudOptions';
import { developerChanged, jsonBackupEnabled, jsonBackupKey, simulationEnabled, simulationKey } from './local';
import { ExportNotification } from '../../shared/Components/ExportNotification';

type CloudPreview = 'error' | 'working' | 'done' | null;
export function DeveloperOptions() {
  const [simulation, setSimulation] = useState(simulationEnabled);
  const [csv, setCsv] = useState<'working' | 'done' | null>(null);
  const [jsonBackup, setJsonBackup] = useState(jsonBackupEnabled);
  const [cloud, setCloud] = useState<CloudPreview>(null), [pb, setPb] = useState(false);
  const [startedAt, setStartedAt] = useState(0), [status, setStatus] = useState('');
  const dismissCloud = () => setCloud(null);
  const showCloud = (kind: Exclude<CloudPreview, null>) => {
    setStartedAt(performance.now());
    setCloud(kind);
  };
  return <>
    <SettingsSection title="Developer options" help={<InfoTip>Local-only tools. Preview notifications use simulated data and do not sign in, share, or back up solves. Enabled cube and JSON backup tools appear in Timer.</InfoTip>}>
      <div className="d-flex align-items-center my-3"><label className="d-flex align-items-center gap-2"><input type="checkbox" className="form-check-input m-0" checked={simulation} onChange={event => {
        try {
          sessionStorage.setItem(simulationKey, String(event.target.checked));
          setSimulation(event.target.checked);
          setStatus('');
          window.dispatchEvent(new Event(developerChanged));
        } catch { setStatus('Could not save the simulated cube setting for this tab.'); }
      }} />Enable simulated cube</label><InfoTip>Show Try simulated cube in Timer cube setup. It enables manual cube moves and simulated solves without Bluetooth hardware for this tab only.</InfoTip></div>
      <div className="d-flex align-items-center my-3"><label className="d-flex align-items-center gap-2"><input type="checkbox" className="form-check-input m-0" checked={jsonBackup} onChange={event => {
        try {
          sessionStorage.setItem(jsonBackupKey, String(event.target.checked));
          setJsonBackup(event.target.checked);
          setStatus('');
          window.dispatchEvent(new Event(developerChanged));
        } catch { setStatus('Could not save the JSON backup setting for this tab.'); }
      }} />Enable JSON backup controls</label><InfoTip>Show Export JSON and Import JSON in Timer session history for this tab only. These controls export real saved solves and settings or restore them from a backup.</InfoTip></div>
      <div className="d-flex flex-column align-items-start gap-2">
        <div className="d-flex align-items-center"><button className="btn btn-outline-secondary" onClick={() => setCsv('working')}>Preview CSV export in progress</button><InfoTip>Preview the CSV export notification without exporting your solves.</InfoTip></div>
        <div className="d-flex align-items-center"><button className="btn btn-outline-secondary" onClick={() => setCsv('done')}>Preview completed CSV export</button><InfoTip>Preview a finished export. Its download link contains only a sample CSV, not your saved solves.</InfoTip></div>
        <div className="d-flex align-items-center"><button className="btn btn-outline-secondary" onClick={() => showCloud('error')}>Preview backup failure</button><InfoTip>Show a simulated cloud backup failure in the standard notification stack. Sign in starts a preview only, and Ignore or close dismisses it without changing real backup settings.</InfoTip></div>
        <div className="d-flex align-items-center"><button className="btn btn-outline-secondary" onClick={() => showCloud('working')}>Preview backup in progress</button><InfoTip>Show the working animation and estimated progress for a simulated 100-solve backup. No solves are uploaded; use Preview completed backup to show its finished state.</InfoTip></div>
        <div className="d-flex align-items-center"><button className="btn btn-outline-secondary" onClick={() => showCloud('done')}>Preview completed backup</button><InfoTip>Show the completed backup notification with its checkmark animation and 100% progress. This replaces any cloud backup preview without performing a real backup.</InfoTip></div>
        <div className="d-flex align-items-center"><button className="btn btn-outline-secondary" onClick={() => setPb(true)}>Preview PB</button><InfoTip>Show a sample Single personal-best celebration using the standard notification stack. It does not create a solve or record, and sharing is disabled.</InfoTip></div>
      </div>
      {status && <p role="status" className="mt-2 mb-0">{status}</p>}
    </SettingsSection>
    {csv && <ExportNotification working={csv === 'working'} url="data:text/csv;charset=utf-8,time%0A12.34%0A" filename="sample-solves.csv" dismiss={() => setCsv(null)} />}
    {cloud && <CloudNotification state={{
      provider: 'google', every100: true, onPb: false, pending: 100, lastBackup: null, configured: true,
      connected: cloud !== 'error', busy: cloud === 'working', error: cloud === 'error',
      message: cloud === 'error' ? 'Sign in to Google to back up your pending solves. Your solves are saved on this device.'
        : cloud === 'working' ? 'Uploading 100 solves to Google Drive...' : 'Backed up 100 solves to Google Drive.',
      backupProgress: cloud === 'error' ? null : { startedAt, estimatedMs: 120000, solveCount: 100, complete: cloud === 'done' },
    }} dismiss={dismissCloud} ignore={dismissCloud} connect={() => showCloud('working')} />}
    {pb && <Notifications><PbNotification name="Single" time="12.34" dismiss={() => setPb(false)}
      open={() => setStatus('This personal best is a preview.')} share={<button className="btn btn-outline-primary" disabled>Share PB</button>} /></Notifications>}
  </>;
}
