import { jest } from '@jest/globals';
import { expectDiagnostics } from '../mocks/expectDiagnostics';
import { Subject } from 'rxjs';
import type { SmartCubeConnection, SmartCubeEvent } from 'smartcube-web-bluetooth';

const connectSmartCube = jest.fn<typeof import('smartcube-web-bluetooth').connectSmartCube>();
jest.doMock('smartcube-web-bluetooth', () => ({ connectSmartCube }));
let BluetoothCube: (typeof import('../../timer/src/Bluetooth/bluetooth'))["BluetoothCube"];
beforeAll(async () => {
  ({ BluetoothCube } = jest.requireActual<typeof import('../../timer/src/Bluetooth/bluetooth')>('../../timer/src/Bluetooth/bluetooth'));
});
const saved = new Map<string, string>();
const setItem = jest.fn((key: string, value: string) => { saved.set(key, value); });
const key = 'timer-last-cube-mac';
const info = jest.spyOn(console, 'info');
const debug = jest.spyOn(console, 'debug');

beforeEach(() => {
  for (const logger of [info, debug]) logger.mockReset().mockImplementation(() => {});
  connectSmartCube.mockReset();
  setItem.mockReset().mockImplementation((key, value) => { saved.set(key, value); });
  saved.clear();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => saved.get(key) ?? null, setItem,
  } });
});

afterAll(() => jest.restoreAllMocks());

function loggedDetails(message: string) {
  return JSON.parse(String(info.mock.calls.find(([text]) => String(text).endsWith(message))?.[1]));
}

function verifiedConnection(mac = 'AA:BB:CC:DD:EE:FF'): SmartCubeConnection {
  return {
    deviceName: 'Test cube', deviceMAC: mac, protocol: { id: 'test', name: 'Test' },
    capabilities: { facelets: false, battery: false, gyroscope: false, hardware: false, reset: false },
    events$: new Subject<SmartCubeEvent>(),
    sendCommand: jest.fn<SmartCubeConnection['sendCommand']>().mockResolvedValue(),
    disconnect: jest.fn<SmartCubeConnection['disconnect']>().mockResolvedValue(),
  };
}

test('remembers the verified address, not the input, only after verification finishes', async () => {
  saved.set(key, '11:22:33:44:55:66');
  let verify!: (connection: SmartCubeConnection) => void;
  connectSmartCube.mockReturnValue(new Promise(resolve => { verify = resolve; }));
  const adapter = new BluetoothCube();
  const pending = adapter.connect('00:00:00:00:00:00', () => {}, () => {}, () => {});
  expect(saved.get(key)).toBe('11:22:33:44:55:66');
  verify(verifiedConnection());
  await pending;
  expect(saved.get(key)).toBe('AA:BB:CC:DD:EE:FF');
  await adapter.disconnect();
});

test('a rejected connection does not replace the last working address', async () => {
  saved.set(key, '11:22:33:44:55:66');
  const failure = new Error('MAC verification failed.');
  connectSmartCube.mockRejectedValue(failure);
  await expectDiagnostics({ error: [[
    '[Timer Bluetooth] Library connection failed', expect.objectContaining({ elapsedMs: expect.any(Number), name: 'Error', message: failure.message, stack: failure.stack }), failure,
  ]] }, async () => {
    await expect(new BluetoothCube().connect('00:00:00:00:00:00', () => {}, () => {}, () => {})).rejects.toThrow('MAC verification failed');
  });
  expect(saved.get(key)).toBe('11:22:33:44:55:66');
  expect(setItem).not.toHaveBeenCalled();
});
test.each([true, false])('calibration writes solved state only when reset capability is %s', async reset => {
  const connection = verifiedConnection(); connection.capabilities.reset = reset;
  connectSmartCube.mockResolvedValue(connection);
  const adapter = new BluetoothCube();
  await adapter.connect('', () => {}, () => {}, () => {});
  await adapter.calibrate();
  if (reset) expect(connection.sendCommand).toHaveBeenCalledWith({ type: 'REQUEST_RESET' });
  else expect(connection.sendCommand).not.toHaveBeenCalled();
  await adapter.disconnect();
});
test('a failed hardware reset propagates instead of reporting successful calibration', async () => {
  const connection = verifiedConnection(); connection.capabilities.reset = true;
  connectSmartCube.mockResolvedValue(connection);
  const adapter = new BluetoothCube();
  await adapter.connect('', () => {}, () => {}, () => {});
  const failure = new Error('Reset failed');
  jest.mocked(connection.sendCommand).mockRejectedValue(failure);
  await expectDiagnostics({ error: [['[Timer Bluetooth] Hardware recalibration failed', failure]] }, async () => {
    await expect(adapter.calibrate()).rejects.toThrow('Reset failed');
  });
  await adapter.disconnect();
});

test('a cube that does not use a MAC does not save an unverified input', async () => {
  saved.set(key, '11:22:33:44:55:66');
  connectSmartCube.mockResolvedValue(verifiedConnection(''));
  const adapter = new BluetoothCube();
  await adapter.connect('00:00:00:00:00:00', () => {}, () => {}, () => {});
  expect(saved.get(key)).toBe('11:22:33:44:55:66');
  expect(setItem).not.toHaveBeenCalled();
  await adapter.disconnect();
});

test('logs connection diagnostics and errors without logging incoming moves', async () => {
  const stream = new Subject<SmartCubeEvent>();
  const connection = { ...verifiedConnection(), events$: stream, capabilities: { ...verifiedConnection().capabilities, facelets: true, battery: true } };
  const status = jest.fn();
  connectSmartCube.mockImplementation(async options => {
    if (!options || typeof options === 'function') throw new Error('Expected connection options.');
    options.onStatus?.('Connecting…');
    expect(await options.macAddressProvider?.({ id: 'test-id', name: 'Test cube' } as BluetoothDevice, false)).toBe('AA:BB:CC:DD:EE:FF');
    options.onStatus?.('Verifying connection…');
    return connection;
  });
  const adapter = new BluetoothCube();
  const events = jest.fn<(event: SmartCubeEvent) => void>();
  await adapter.connect('AA:BB:CC:DD:EE:FF', events, () => {}, status);
  expect(status.mock.calls).toEqual([['Connecting…'], ['Verifying connection…']]);
  expect(info).toHaveBeenCalledWith(expect.stringMatching(/Connection stage$/), 'Verifying connection…');
  expect(loggedDetails('Library requested MAC address')).toMatchObject({ deviceName: 'Test cube', enteredMAC: 'AA:BB:CC:DD:EE:FF', fallback: false });
  expect(loggedDetails('Library connection verified')).toMatchObject({ deviceName: 'Test cube', deviceMAC: connection.deviceMAC, capabilities: connection.capabilities });
  expect(connection.sendCommand).toHaveBeenNthCalledWith(1, { type: 'REQUEST_FACELETS' });
  expect(connection.sendCommand).toHaveBeenNthCalledWith(2, { type: 'REQUEST_BATTERY' });
  expect(info).toHaveBeenCalledWith(expect.stringMatching(/Sending REQUEST_FACELETS$/), '');
  expect(info).toHaveBeenCalledWith(expect.stringMatching(/REQUEST_BATTERY write completed$/), '');
  const move: SmartCubeEvent = { type: 'MOVE', timestamp: 1, move: 'R', face: 1, direction: 0, localTimestamp: 1, cubeTimestamp: null };
  for (const logger of [info, debug]) logger.mockClear();
  stream.next(move);
  expect(events).toHaveBeenCalledWith(move);
  for (const logger of [info, debug]) expect(logger).not.toHaveBeenCalled();
  const gyro: SmartCubeEvent = { type: 'GYRO', timestamp: 2, quaternion: { x: 0, y: 0, z: 0, w: 1 } };
  stream.next(gyro);
  expect(events).not.toHaveBeenCalledWith(gyro);
  expect(debug).not.toHaveBeenCalled();
  expect(info).not.toHaveBeenCalledWith(expect.stringMatching(/Cube event$/), gyro);
  const failure = new Error('Notifications lost.');
  await expectDiagnostics({
    error: [['[Timer Bluetooth] Cube event stream failed', failure]],
    warn: [['[Timer Bluetooth] Last cube events', JSON.stringify([move])]],
  }, () => { stream.error(failure); });
  expect(events).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'DISCONNECT' }));
  await adapter.disconnect();
});

test('unavailable local storage does not prevent a verified connection', async () => {
  const failure = new DOMException('Storage blocked.', 'SecurityError');
  setItem.mockImplementation(() => { throw failure; });
  const connection = verifiedConnection();
  connectSmartCube.mockResolvedValue(connection);
  const adapter = new BluetoothCube();
  const connected = jest.fn();
  await expectDiagnostics({ warn: [['[Timer Bluetooth] Could not remember MAC; connection can continue', failure]] },
    () => adapter.connect('', () => {}, connected, () => {}));
  expect(connected).toHaveBeenCalledWith(connection);
  await adapter.disconnect();
});

test('physical snapshots, battery and unexpected disconnects retain a bounded raw event trail without per-move spam', async () => {
  const stream = new Subject<SmartCubeEvent>(), connection = { ...verifiedConnection(), events$: stream };
  connectSmartCube.mockResolvedValue(connection);
  const adapter = new BluetoothCube(), events = jest.fn();
  await adapter.connect('', events, () => {}, () => {});
  const facelets = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';
  stream.next({ type: 'FACELETS', timestamp: 0, facelets, serial: 1 });
  expect(loggedDetails('Physical cube snapshot received')).toMatchObject({ facelets, serial: 1 });
  stream.next({ type: 'BATTERY', timestamp: 0, batteryLevel: 42 });
  expect(info).toHaveBeenCalledWith(expect.stringContaining('Battery level'), 42);
  for (const logger of [info, debug]) logger.mockClear();
  for (let serial = 2; serial <= 61; serial++) {
    stream.next({ type: 'MOVE', timestamp: serial, move: 'R', serial, face: 1, direction: 0, localTimestamp: serial, cubeTimestamp: serial });
  }
  for (const logger of [info, debug]) expect(logger).not.toHaveBeenCalled();
  const captured = await expectDiagnostics({ warn: [['[Timer Bluetooth] Cube disconnected unexpectedly', expect.any(String)]] },
    () => { stream.next({ type: 'DISCONNECT', timestamp: 62 }); });
  const report = JSON.parse(String(captured.warn[0][1]));
  expect(report).toMatchObject({ device: 'Test cube', protocol: connection.protocol });
  expect(report.recentEvents).toHaveLength(40);
  expect(report.recentEvents.at(-2)).toMatchObject({ type: 'MOVE', serial: 61 });
  expect(report.recentEvents.at(-1)).toMatchObject({ type: 'DISCONNECT' });
  await adapter.disconnect();
});

test('firmware details and physical snapshots are copyable text; repeated snapshots still reach the timer without log spam', async () => {
  const stream = new Subject<SmartCubeEvent>(), connection = verifiedConnection();
  connection.capabilities.hardware = true;
  connection.events$ = stream;
  connectSmartCube.mockResolvedValue(connection);
  const adapter = new BluetoothCube(), events = jest.fn();
  await adapter.connect('', events, () => {}, () => {});
  expect(connection.sendCommand).toHaveBeenCalledWith({ type: 'REQUEST_HARDWARE' });
  const hardware: SmartCubeEvent = { type: 'HARDWARE', timestamp: 0, hardwareName: 'GAN12 ui', softwareVersion: '1.2', hardwareVersion: '3.0' };
  stream.next(hardware);
  expect(loggedDetails('Cube hardware and firmware')).toMatchObject(hardware);
  const snapshot: SmartCubeEvent = { type: 'FACELETS', source: 'device', timestamp: 1, serial: 0, facelets: 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB' };
  for (let timestamp = 1; timestamp <= 45; timestamp++) stream.next({ ...snapshot, timestamp });
  expect(events).toHaveBeenCalledTimes(46);
  expect(info.mock.calls.filter(([text]) => String(text).endsWith('Physical cube snapshot received'))).toHaveLength(1);
  expect(loggedDetails('Physical cube snapshot received')).toMatchObject({ ...snapshot, protocol: connection.protocol, hardware, receivedAt: expect.any(Number) });
  stream.next({ ...snapshot, timestamp: 46, serial: 1 });
  expect(info.mock.calls.filter(([text]) => String(text).endsWith('Physical cube snapshot received'))).toHaveLength(2);
  const captured = await expectDiagnostics({ warn: [['[Timer Bluetooth] Cube disconnected unexpectedly', expect.any(String)]] },
    () => { stream.next({ type: 'DISCONNECT', timestamp: 47 }); });
  const report = JSON.parse(String(captured.warn[0][1]));
  expect(report.recentEvents).toHaveLength(4);
  expect(report.recentEvents[0]).toMatchObject(hardware);
  await adapter.disconnect();
});

test('failure to read firmware information does not prevent connecting or receiving turns', async () => {
  const stream = new Subject<SmartCubeEvent>(), connection = verifiedConnection();
  connection.capabilities.hardware = true;
  connection.events$ = stream;
  const failure = new Error('Hardware information unavailable');
  jest.mocked(connection.sendCommand).mockRejectedValue(failure);
  connectSmartCube.mockResolvedValue(connection);
  const adapter = new BluetoothCube(), events = jest.fn();
  await expectDiagnostics({ warn: [['[Timer Bluetooth] Hardware information request failed; connection can continue', failure]] },
    () => adapter.connect('', events, () => {}, () => {}));
  stream.next({ type: 'MOVE', timestamp: 1, move: 'R', serial: 0, face: 1, direction: 0, localTimestamp: 1, cubeTimestamp: 1 });
  expect(events).toHaveBeenCalledWith(expect.objectContaining({ type: 'MOVE', serial: 0 }));
  await adapter.disconnect();
});
