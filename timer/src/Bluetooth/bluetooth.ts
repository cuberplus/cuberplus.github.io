import { connectSmartCube, type SmartCubeConnection, type SmartCubeEvent } from 'smartcube-web-bluetooth';

export class BluetoothCube {
  connection: SmartCubeConnection | null = null;
  private unsubscribe: (() => void) | null = null;
  private recentEvents: SmartCubeEvent[] = [];
  async connect(mac: string, event: (event: SmartCubeEvent) => void, connected: (connection: SmartCubeConnection) => void, status: (status: string) => void, deviceName?: string): Promise<void> {
    this.recentEvents = [];
    const started = performance.now(), log = (message: string, details: string | number | SmartCubeEvent | (Partial<Pick<SmartCubeConnection, 'deviceName' | 'deviceMAC' | 'protocol' | 'capabilities'>> & { deviceId?: string; fallback?: boolean; enteredMAC?: string | null }) = '') => console.info(`[Timer Bluetooth +${Math.round(performance.now() - started)}ms] ${message}`, typeof details === 'object' ? JSON.stringify(details) : details);
    const connection = await connectSmartCube({
      deviceName,
      onStatus: message => { log('Connection stage', message); status(message); },
      macAddressProvider: async (device, fallback) => {
        log('Library requested MAC address', { deviceName: device.name, deviceId: device.id, fallback, enteredMAC: mac.trim() || null });
        if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(mac.trim())) throw new Error(mac.trim() ? 'MAC address must use AA:BB:CC:DD:EE:FF format.' : 'This cube needs its Bluetooth MAC address. Enter it and reconnect.');
        log('Providing manually entered MAC', mac.trim()); return mac.trim();
      },
    }).catch((failure: Error) => { console.error('[Timer Bluetooth] Library connection failed', { elapsedMs: Math.round(performance.now() - started), name: failure.name, message: failure.message, stack: failure.stack }, failure); throw failure; });
    this.connection = connection; try { if (connection.deviceMAC) { localStorage.setItem('timer-last-cube-mac', connection.deviceMAC); log('Remembered verified MAC', connection.deviceMAC); } } catch (failure) { console.warn('[Timer Bluetooth] Could not remember MAC; connection can continue', failure); }
    log('Library connection verified', { deviceName: connection.deviceName, deviceMAC: connection.deviceMAC, protocol: connection.protocol, capabilities: connection.capabilities }); connected(connection);
    let hardware: Extract<SmartCubeEvent, { type: 'HARDWARE' }> | undefined;
    const subscription = connection.events$.subscribe({
      next: sample => {
        if (sample.type === 'GYRO') return;
        const previous = this.recentEvents.at(-1);
        const repeatedSnapshot = sample.type === 'FACELETS' && previous?.type === 'FACELETS' &&
          sample.serial === previous.serial && sample.facelets === previous.facelets;
        if (sample.type === 'HARDWARE') { hardware = { ...sample }; log('Cube hardware and firmware', hardware); }
        if (sample.type !== 'FACELETS' || (sample.source !== 'moves' && !repeatedSnapshot)) {
          this.recentEvents.push({ ...sample });
          if (this.recentEvents.length > 40) this.recentEvents.shift();
        }
        if (sample.type === 'FACELETS' && sample.source !== 'moves' && !repeatedSnapshot) log('Physical cube snapshot received', JSON.stringify({ ...sample, receivedAt: performance.now(), protocol: connection.protocol, hardware }));
        if (sample.type === 'BATTERY') log('Battery level', sample.batteryLevel);
        if (sample.type === 'DISCONNECT') console.warn('[Timer Bluetooth] Cube disconnected unexpectedly', JSON.stringify({ device: connection.deviceName, protocol: connection.protocol, recentEvents: this.recentEvents }));
        event(sample);
      },
      error: failure => { console.error('[Timer Bluetooth] Cube event stream failed', failure); console.warn('[Timer Bluetooth] Last cube events', JSON.stringify(this.recentEvents)); event({ type: 'DISCONNECT', timestamp: performance.now() }); }, complete: () => log('Cube event stream closed'),
    });
    this.unsubscribe = () => subscription.unsubscribe(); log('Subscribed to cube events');
    if (connection.capabilities.facelets) { log('Sending REQUEST_FACELETS'); await connection.sendCommand({ type: 'REQUEST_FACELETS' }); log('REQUEST_FACELETS write completed'); }
    if (connection.capabilities.battery) { log('Sending REQUEST_BATTERY'); await connection.sendCommand({ type: 'REQUEST_BATTERY' }); log('REQUEST_BATTERY write completed'); }
    if (connection.capabilities.hardware) {
      try { log('Sending REQUEST_HARDWARE'); await connection.sendCommand({ type: 'REQUEST_HARDWARE' }); log('REQUEST_HARDWARE write completed'); }
      catch (failure) { console.warn('[Timer Bluetooth] Hardware information request failed; connection can continue', failure); }
    }
    log('Connection setup complete; waiting for cube events');
  }
  async refresh(): Promise<void> {
    if (!this.connection?.capabilities.facelets) throw new Error('State requests unavailable. Physically solve and confirm calibration.');
    console.info('[Timer Bluetooth] Refresh: sending REQUEST_FACELETS'); await this.connection.sendCommand({ type: 'REQUEST_FACELETS' }); console.info('[Timer Bluetooth] Refresh write completed');
  }
  async calibrate(): Promise<void> {
    const reset = !!this.connection?.capabilities.reset;
    console.info('[Timer Bluetooth] Recalibrating as solved', { device: this.connection?.deviceName, hardwareReset: reset });
    try {
      if (reset) await this.connection!.sendCommand({ type: 'REQUEST_RESET' });
      console.info('[Timer Bluetooth] Recalibration completed', { hardwareReset: reset });
    } catch (failure) { console.error('[Timer Bluetooth] Hardware recalibration failed', failure); throw failure; }
  }
  async disconnect(): Promise<void> {
    console.info('[Timer Bluetooth] Disconnect requested', { deviceName: this.connection?.deviceName, hasConnection: !!this.connection });
    this.unsubscribe?.(); this.unsubscribe = null;
    const connection = this.connection; this.connection = null;
    await connection?.disconnect(); console.info('[Timer Bluetooth] Disconnect completed');
  }
}
