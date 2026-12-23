import { useContext, useEffect, useRef, useState } from 'react';
import { PageVisible } from '@cuberplus/navigation';
import { cubeConnection, useCubeConnection } from '../../shared/cube/connection';
import { InfoTip } from '../../shared/Components/InfoTip';

export default function SmartCubeRecorder({ record, onRecordingChange }: { record: (move: string) => void; onRecordingChange?: (recording: boolean) => void }) {
  const { connection, calibrating } = useCubeConnection(), visible = useContext(PageVisible);
  const [recording, setRecording] = useState(false), [status, setStatus] = useState('');
  const buffer = useRef<string[] | null>(null);
  const append = useRef(record); append.current = record;
  const recordingChanged = useRef(onRecordingChange); recordingChanged.current = onRecordingChange;
  function stop(message = 'Recording stopped.') {
    const moves = buffer.current;
    if (!moves) return;
    buffer.current = null; cubeConnection.setPracticing(false); setRecording(false);
    recordingChanged.current?.(false);
    setStatus(`${message} ${moves.length ? `${moves.length} turns appended.` : 'No moves changed.'}`);
  }
  const finish = useRef(stop); finish.current = stop;
  useEffect(() => {
    const unsubscribe = cubeConnection.onEvent(event => {
      if (!buffer.current) return;
      if (event.type === 'MOVE') {
        buffer.current.push(event.move);
        append.current(event.move);
      } else if (event.type === 'DISCONNECT' || event.type === 'CALIBRATE' && event.stage === 'start') {
        finish.current(event.type === 'DISCONNECT' ? 'Cube disconnected.' : 'Cube recalibrated.');
      }
    });
    return () => {
      unsubscribe();
      if (buffer.current) { buffer.current = null; cubeConnection.setPracticing(false); recordingChanged.current?.(false); }
    };
  }, []);
  useEffect(() => {
    if (!visible || !connection || calibrating) finish.current(!visible ? 'Left Explorer.' : calibrating ? 'Cube recalibrated.' : 'Cube disconnected.');
  }, [visible, connection, calibrating]);
  return <>
    <span className="d-inline-flex align-items-center">
      <button type="button" className={`btn ${recording ? 'btn-primary' : 'btn-outline-primary'}`} aria-pressed={recording}
        disabled={!recording && (!connection || calibrating || !visible)} onClick={() => {
          if (recording) { stop(); return; }
          buffer.current = []; setStatus('Recording moves...'); setRecording(true); cubeConnection.setPracticing(true);
          recordingChanged.current?.(true);
        }}>{recording ? 'Stop recording' : 'Start recording'}</button>
      <InfoTip>Record smartcube turns into Moves with live playback. Setup stays unchanged. Leaving, disconnecting, or recalibrating stops recording. Physical cube rotations may not be reported.</InfoTip>
    </span>
    {status && <span role="status" className="small text-secondary align-self-center">{status}</span>}
  </>;
}
