import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { usePageDialog } from '@cuberplus/navigation';
import { cubeConnection, useCubeConnection } from '../cube/connection';
import { InfoTip } from './InfoTip';
import { MacAddressHelp } from './MacAddressHelp';
import { SettingsSection } from './SettingsSection';
import { TOOLTIPS } from '../tooltips';

export function CubeButton({ connected, open }: { connected: boolean; open: () => void }) {
  const [paused, setPaused] = useState(false);
  useEffect(() => { setPaused(false); }, [connected]);
  const { cubes, selected, connection } = useCubeConnection();
  const saved = connection ? cubes.find(cube => connection.deviceMAC ? cube.mac.toLowerCase() === connection.deviceMAC.toLowerCase() : cube.deviceName === connection.deviceName) : cubes.find(cube => cube.id === selected);
  const name = saved?.name || connection?.deviceName || 'Cube';
  return <button type="button" className={`btn ${connected ? 'btn-outline-secondary' : 'btn-primary'} cube-setup-button${connected ? ' is-connected' : ' needs-connection'}${!connected && !paused ? ' is-flashing' : ''}`} aria-label="Bluetooth cube setup" title={!connected ? 'Open cube setup and stop blinking' : undefined} onClick={() => { setPaused(true); open(); }}><span aria-hidden="true">&#9679;</span> {name}</button>;
}
export function CubeConnectionMenu() {
  const dialog = useRef<HTMLDialogElement>(null), { connection, connecting, calibrating, battery, error } = useCubeConnection();
  const [mac, setMac] = useCubeMac(), [actionError, setActionError] = useState('');
  function perform(action: () => Promise<void>) {
    setActionError('');
    void action().catch(failure => setActionError(failure instanceof Error ? failure.message : 'Cube setup failed.'));
  }
  return <><CubeButton connected={!!connection} open={() => dialog.current?.showModal()} />
    <CubeSetupDialog dialog={dialog} connected={!!connection} connecting={connecting}
      canConnect={!connection && !connecting && !!navigator.bluetooth && window.isSecureContext}
      mac={mac} changeMac={setMac} battery={battery} stateBusy={calibrating} error={actionError || error}
      connect={() => perform(() => cubeConnection.connect(mac))} disconnect={() => perform(() => cubeConnection.disconnect())}
      read={() => { dialog.current?.close(); perform(() => cubeConnection.readState()); }}
      calibrate={() => { dialog.current?.close(); perform(() => cubeConnection.calibrate()); }} />
  </>;
}
export function useCubeMac() {
  const { cubes, selected } = useCubeConnection();
  const [mac, setMac] = useState(() => { try { return localStorage.getItem('timer-last-cube-mac') ?? ''; } catch { return ''; } });
  useEffect(() => {
    const saved = cubes.find(cube => cube.id === selected);
    if (saved) setMac(saved.mac);
  }, [selected, cubes]);
  return [mac, setMac] as const;
}
export function CubeSetupDialog({ dialog, connected, connecting, canConnect, mac, changeMac, battery, stateBusy, error, connect, disconnect, read, calibrate, children }: {
  dialog: RefObject<HTMLDialogElement>; connected: boolean; connecting: boolean; canConnect: boolean;
  mac: string; changeMac: (mac: string) => void; battery: number | null; stateBusy: boolean; error: string;
  connect: () => void; disconnect: () => void; read: () => void; calibrate: () => void; children?: ReactNode;
}) {
  const id = useId();
  usePageDialog(dialog, false);
  useEffect(() => { if (connected) dialog.current?.close(); }, [connected, dialog]);
  return <dialog ref={dialog} className="panel options-dialog cube-setup-dialog" aria-labelledby={`${id}-title`}>
    <div className="d-flex justify-content-between align-items-center mb-3"><h2 id={`${id}-title`} className="mb-0">Bluetooth cube setup</h2><button type="button" className="btn-close" aria-label="Close cube setup" onClick={() => dialog.current?.close()} /></div>
    <form onSubmit={event => { event.preventDefault(); if (canConnect) connect(); }}>
      <div className="page-actions">
        <CubePicker disabled={connected || connecting} change={changeMac} />
        {connected ? <button type="button" className="btn btn-outline-secondary" onClick={disconnect}>Disconnect</button> :
          <><button ref={button => { if (button) button.autofocus = true; }} type="submit" className="btn btn-primary d-inline-flex align-items-center gap-2" disabled={!canConnect}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M7 7l10 10-5 5V2l5 5L7 17" /></svg>{connecting ? 'Connecting...' : 'Connect cube'}</button>{children}</>}
        {battery !== null && <span className="badge text-bg-secondary">{battery}% battery</span>}
      </div>
      {connected ? <CubeStateControls busy={stateBusy} read={read} calibrate={calibrate} /> :
        <div className="mt-3"><label className="d-block">Bluetooth MAC (only if needed)<input className="form-control mt-2" placeholder="AA:BB:CC:DD:EE:FF" value={mac} disabled={connecting} onChange={event => changeMac(event.target.value)} /></label><MacAddressHelp /></div>}
    </form>
    {error && <p role="alert" className="text-danger mt-3 mb-0">{error}</p>}
  </dialog>;
}
export function CubePicker({ disabled = false, change }: { disabled?: boolean; change?: (mac: string) => void }) {
  const { cubes, selected } = useCubeConnection();
  return cubes.length ? <select aria-label="My cube" className="form-select w-auto" disabled={disabled} value={selected} onChange={event => {
    cubeConnection.select(event.target.value); change?.(cubes.find(cube => cube.id === event.target.value)?.mac ?? '');
  }}>
    <option value="">Another cube</option>{cubes.map(cube => <option key={cube.id} value={cube.id}>{cube.name}</option>)}
  </select> : null;
}
export function CubeConnectionControls() {
  const { connection, connecting, calibrating, battery, error, status } = useCubeConnection();
  return <div className="cuberplus-header-controls">
    <CubePicker disabled={!!connection || connecting} />
    {connection ? <button className="btn btn-outline-secondary" title={TOOLTIPS.cubeConnection.connectedDevice(connection.deviceName)} onClick={() => void cubeConnection.disconnect().catch(() => {})}>Disconnect</button> :
      <button className="btn btn-primary" disabled={connecting || !navigator.bluetooth || !window.isSecureContext}
        onClick={() => void cubeConnection.connect().catch(() => {})}>{connecting ? 'Connecting...' : 'Connect cube'}</button>}
    {battery !== null && <span className="badge text-bg-secondary">{battery}% battery</span>}
    {connection && <CubeStateControls busy={calibrating} read={() => void cubeConnection.readState().catch(() => {})} calibrate={() => void cubeConnection.calibrate().catch(() => {})} />}
    {connection && status && <span role="status" className="small">{status}</span>}
    {error && <span role="alert" className="text-danger small">{error}</span>}
  </div>;
}
export function CubeStateControls({ busy, read, calibrate }: { busy: boolean; read: () => void; calibrate: () => void }) {
  return <div className="d-flex flex-wrap gap-2 align-items-center mt-3">
    <button type="button" className="btn btn-outline-secondary" disabled={busy} onClick={read}>Read cube state</button>
    <span><button type="button" className="btn btn-outline-secondary" disabled={busy} onClick={calibrate}>Recalibrate as solved ((R R') x3)</button>
      <InfoTip>{TOOLTIPS.cubeConnection.calibration}</InfoTip></span>
  </div>;
}
export function MyCubes() {
  const { cubes, connection, connecting } = useCubeConnection();
  const [name, setName] = useState(''), [mac, setMac] = useState('');
  return <SettingsSection title="Connect cube" help={<InfoTip>{TOOLTIPS.cubeConnection.savedCubes}</InfoTip>}>
    <div className="settings-status">
      <span className="backup-status" role="status">{connection ? `Connected to ${connection.deviceName}` : connecting ? 'Connecting...' : !navigator.bluetooth || !window.isSecureContext ? 'Bluetooth unavailable in this browser' : 'No cube connected'}</span>
      <CubeConnectionControls />
    </div>
    <MacAddressHelp openFromAddress />
    {!!cubes.length && <h4 className="h6 mt-4">Saved cubes</h4>}
    {cubes.map(cube => <details key={cube.id} className="saved-cube">
      <summary>{cube.name}</summary>
      <div className="settings-fields">
      <label>Cube name<input className="form-control" aria-label={`Name for ${cube.name}`} maxLength={100} value={cube.name}
        onChange={event => cubeConnection.save({ ...cube, name: event.target.value })} /></label>
      <label>Bluetooth MAC<input className="form-control" aria-label={`MAC for ${cube.name}`} placeholder="AA:BB:CC:DD:EE:FF" maxLength={17} value={cube.mac}
        onChange={event => cubeConnection.save({ ...cube, mac: event.target.value })} /></label>
      <button className="btn btn-outline-primary" disabled={connecting || !!connection || !navigator.bluetooth || !window.isSecureContext} onClick={() => {
        cubeConnection.select(cube.id); void cubeConnection.connect().catch(() => {});
      }}>Connect {cube.name}</button>
      <button className="btn btn-outline-danger" onClick={() => cubeConnection.forget(cube.id)}>Forget {cube.name}</button>
      </div>
    </details>)}
    <details className="settings-disclosure"><summary>Add a cube</summary>
    <form className="settings-fields" onSubmit={event => {
      event.preventDefault(); cubeConnection.save({ id: crypto.randomUUID(), name: name.trim(), deviceName: '', mac: mac.trim() }); setName(''); setMac('');
    }}>
      <label>New cube name<input className="form-control" required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
      <label>MAC (if required)<input className="form-control" placeholder="AA:BB:CC:DD:EE:FF" pattern="([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}" value={mac} onChange={event => setMac(event.target.value)} /></label>
      <button className="btn btn-outline-primary" disabled={!name.trim()}>Save cube</button>
    </form>
    </details>
  </SettingsSection>;
}
