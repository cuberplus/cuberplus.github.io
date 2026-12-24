/** @jest-environment node */
import type { Solve } from '../../timer/src/Core/engine';
import { backupNow, cloudState, configureCloud, connectCloud, decodeCloudBackup, dedupeById, encodeCloudBackup, ignoreCloudMessage, initializeCloud, noteCloudSolve, restoreNow, subscribeCloud } from '../../src/cloud/backup';
import { CloudHttpError, readRemote, writeRemote } from '../../src/cloud/providers';
import { excludedSettings, orientationAttempt, userSettings } from '../fixtures/userSettings';
import { settingKeys, validateSettings, type Settings } from '../../src/cloud/backupSettings';
import { deleteBackupSession, loadBackupOverview, restoreBackupSession } from '../../src/cloud/management';
import type { RemoteFile } from '../../src/cloud/providers';

jest.mock('../../src/cloud/providers', () => ({
  ...jest.requireActual('../../src/cloud/providers'),
  connectProvider: jest.fn(async () => {}),
  disconnectProvider: jest.fn(async () => {}),
  prepareProvider: jest.fn(async () => {}),
  isConfigured: () => true,
  isConnected: () => true,
  readRemote: jest.fn(async () => null),
  writeRemote: jest.fn(async () => {}),
}));
const mockRead = jest.fn<Promise<Solve[]>, []>();
const mockReadIds = jest.fn<Promise<string[]>, []>();
const mockSave = jest.fn<Promise<void>, [Solve[]]>();
const mockUpdateSession = jest.fn<Promise<void>, [string[], string | null]>();
const mockValidate = jest.fn((data: { format: string; solves: Solve[] }) => {
  if (data.format !== 'timer-v2' || data.solves.some(solve => !solve.id || solve.duration < 0)) throw new Error('Invalid timer backup');
  return data.solves;
});
jest.mock('../../timer/src/Data/storage', () => ({
  readSolves: () => mockRead(), saveSolves: (solves: Solve[]) => mockSave(solves),
  readSolveIds: () => mockReadIds(),
  updateSession: (ids: string[], name: string | null) => mockUpdateSession(ids, name),
  backupJSON: (solves: Solve[]) => JSON.stringify({ format: 'timer-v2', solves }),
  backupData: (solves: Solve[]) => ({ format: 'timer-v2', solves }),
  validateBackupData: (data: { format: string; solves: Solve[] }) => mockValidate(data),
}));
jest.mock('../../timer/src/Core/puzzle', () => ({ loadCube: async () => ({}) }));
const values = new Map<string, string>();
const local = { id: 'local', status: 'complete', duration: 10000 } as Solve;
const cloud = { id: 'cloud', status: 'complete', duration: 12000 } as Solve;
const same = { id: 'shared', status: 'complete', duration: 8000 } as Solve;
const attemptsKey = 'cuberplus-orientation-attempts-v1';
const remote = async (solves: Solve[], settings = {}, deletedSolveIds: string[] = []) => ({
  id: 'file', revision: 'etag', content: await encodeCloudBackup({
    format: 'cuberplus-cloud-v1', savedAt: '2026-11-05T00:00:00.000Z',
    timer: { format: 'timer-v2', solves }, settings, deletedSolveIds,
  }),
});
beforeAll(() => {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  } });
  if (!globalThis.navigator) Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
});
beforeEach(() => {
  values.clear(); jest.clearAllMocks();
  mockRead.mockResolvedValue([local, same]); mockSave.mockResolvedValue();
  mockUpdateSession.mockResolvedValue();
  mockReadIds.mockResolvedValue(['local', 'shared']);
  jest.mocked(readRemote).mockResolvedValue(null);
  jest.mocked(writeRemote).mockResolvedValue();
});
const sessionSolve = (id: string, session = 'Practice'): Solve => ({ ...local, id, session, createdAt: '2026-12-24T12:00:00.000Z' });
async function managedBackup() {
  const state: { file: RemoteFile; local: Solve[] } = {
    file: await remote([sessionSolve('shared'), sessionSolve('cloud-only'), sessionSolve('other-cloud', 'Other')]),
    local: [sessionSolve('shared'), sessionSolve('local-only'), sessionSolve('other-local', 'Other')],
  };
  mockRead.mockImplementation(async () => state.local);
  mockUpdateSession.mockImplementation(async ids => { state.local = state.local.filter(solve => !ids.includes(solve.id)); });
  mockSave.mockImplementation(async solves => { state.local = dedupeById(state.local, solves); });
  jest.mocked(readRemote).mockImplementation(async () => state.file);
  jest.mocked(writeRemote).mockImplementation(async (_provider, content) => { state.file = { ...state.file, content }; });
  return state;
}
test.each(['cloud', 'local', 'both'] as const)('session manager deletes only the selected %s copies and keeps other sessions', async target => {
  const state = await managedBackup();
  localStorage.setItem('timer-sessions', '["Practice","Other"]');
  localStorage.setItem('selected-session', 'Practice');
  localStorage.setItem('timer-session-scramblers', '{"Practice":"2-gen","Other":"random"}');
  const summary = await deleteBackupSession('Practice', target);
  const decoded = await decodeCloudBackup(state.file.content);
  expect(decoded.solves.map(solve => solve.id)).toEqual(target === 'local' ? ['shared', 'cloud-only', 'other-cloud'] : ['other-cloud']);
  expect(state.local.map(solve => solve.id)).toEqual(target === 'cloud' ? ['shared', 'local-only', 'other-local'] : ['other-local']);
  expect(summary.sessions.find(session => session.name === 'Other')).toMatchObject({ cloudCount: 1, localCount: 1 });
  expect(mockUpdateSession).toHaveBeenCalledTimes(target === 'cloud' ? 0 : 1);
  expect(writeRemote).toHaveBeenCalledTimes(target === 'local' ? 0 : 1);
  if (target !== 'cloud') {
    expect(localStorage.getItem('timer-sessions')).toBe('["Other"]');
    expect(localStorage.getItem('selected-session')).toBe('Default');
    expect(localStorage.getItem('timer-session-scramblers')).toBe('{"Other":"random"}');
  }
});
test('cloud deletions survive later backups from stale devices without deleting local copies or blocking new solves', async () => {
  const state = await managedBackup();
  await deleteBackupSession('Practice', 'cloud');
  expect(state.local).toHaveLength(3);
  state.local.push(sessionSolve('cloud-only'), sessionSolve('new-solve'));
  expect(await backupNow()).toBe(true);
  const decoded = await decodeCloudBackup(state.file.content);
  expect(decoded.deletedSolveIds.sort()).toEqual(['cloud-only', 'local-only', 'shared']);
  expect(decoded.solves.filter(solve => solve.session === 'Practice').map(solve => solve.id)).toEqual(['new-solve']);
  const envelope = JSON.parse(await new Response(state.file.content.stream().pipeThrough(new DecompressionStream('gzip'))).text()) as { format: string };
  expect(envelope.format).toBe('cuberplus-cloud-v2');
});
test('session restore merges only that session, leaves settings untouched, and broadcasts refreshed history', async () => {
  const state = await managedBackup(), changed = jest.fn();
  localStorage.setItem('theme', 'dark');
  window.addEventListener('timer-solves-changed', changed);
  try {
    await restoreBackupSession('Practice');
    expect(state.local.map(solve => solve.id)).toEqual(['shared', 'local-only', 'other-local', 'cloud-only']);
    expect(mockSave).toHaveBeenCalledWith([sessionSolve('shared'), sessionSolve('cloud-only')]);
    expect(localStorage.getItem('theme')).toBe('dark');
    expect(changed).toHaveBeenCalledTimes(1);
    expect(writeRemote).not.toHaveBeenCalled();
  } finally { window.removeEventListener('timer-solves-changed', changed); }
});
test('cloud deletion retries a revision conflict with a fresh backup and preserves concurrent other-session solves', async () => {
  const state = await managedBackup();
  jest.mocked(writeRemote).mockImplementationOnce(async () => {
    state.file = await remote([sessionSolve('shared'), sessionSolve('concurrent', 'Other')], {}, ['older-deletion']);
    throw new CloudHttpError(412);
  });
  await deleteBackupSession('Practice', 'cloud');
  const decoded = await decodeCloudBackup(state.file.content);
  expect(decoded.solves.map(solve => solve.id)).toEqual(['concurrent']);
  expect(decoded.deletedSolveIds).toContain('older-deletion');
  expect(writeRemote).toHaveBeenCalledTimes(2);
});
test('a failed cloud write cannot delete local copies when Both was selected', async () => {
  const state = await managedBackup();
  jest.mocked(writeRemote).mockRejectedValue(new Error('Offline'));
  await expect(deleteBackupSession('Practice', 'both')).rejects.toThrow('Offline');
  expect(mockUpdateSession).not.toHaveBeenCalled();
  expect(state.local).toHaveLength(3);
  expect(cloudState().busy).toBe(false);
});
test('a partial Both failure identifies the successful cloud deletion and permits a local-only retry', async () => {
  const state = await managedBackup();
  mockUpdateSession.mockRejectedValueOnce(new Error('Disk full'));
  await expect(deleteBackupSession('Practice', 'both')).rejects.toThrow('cloud session was deleted, but local deletion did not finish');
  expect((await decodeCloudBackup(state.file.content)).solves.map(solve => solve.id)).toEqual(['other-cloud']);
  expect(state.local).toHaveLength(3);
  await deleteBackupSession('Practice', 'local');
  expect(state.local.map(solve => solve.id)).toEqual(['other-local']);
  expect(writeRemote).toHaveBeenCalledTimes(1);
});
test('cloud-only deletion leaves an active solve eligible for a later backup', async () => {
  const state = await managedBackup();
  state.local.push({ ...sessionSolve('active'), status: 'active' });
  await deleteBackupSession('Practice', 'cloud');
  expect((await decodeCloudBackup(state.file.content)).deletedSolveIds).not.toContain('active');
  expect(state.local.some(solve => solve.id === 'active')).toBe(true);
});
test('restoring on a new device skips deleted cloud records and rejects invalid deletion markers', async () => {
  mockRead.mockResolvedValue([]);
  jest.mocked(readRemote).mockResolvedValue(await remote([cloud, same], {}, [same.id]));
  expect(await restoreNow()).toBe(true);
  expect(mockSave).toHaveBeenCalledWith([cloud]);
  const invalid = await remote([cloud], {}, ['']);
  await expect(decodeCloudBackup(invalid.content)).rejects.toThrow('Not a valid CuberPlus');
});
test('local session deletion rejects an active solve before changing either copy', async () => {
  const state = await managedBackup();
  state.local.push({ ...sessionSolve('active'), status: 'active' });
  await expect(deleteBackupSession('Practice', 'both')).rejects.toThrow('Finish or stop');
  expect(writeRemote).not.toHaveBeenCalled();
  expect(mockUpdateSession).not.toHaveBeenCalled();
  expect((await loadBackupOverview()).sessions.find(session => session.name === 'Practice')?.localCount).toBe(2);
});
test.each(['dark', 'clown-poker'])('backup merges cloud-only solves, dedupes both inputs and lets local matching IDs win (%s theme)', async theme => {
  jest.mocked(readRemote).mockResolvedValue(await remote([cloud, { ...same, duration: 15000 }, cloud]));
  mockRead.mockResolvedValue([local, same, local, { id: 'active', status: 'active' } as Solve]);
  localStorage.setItem('theme', theme);
  localStorage.setItem('cuberplus-database-favorites', '["PLL-T:R U R\'"]');
  localStorage.setItem('unrelated-secret', 'do-not-upload');
  expect(await backupNow()).toBe(true);
  const [provider, content] = jest.mocked(writeRemote).mock.calls[0];
  const decoded = await decodeCloudBackup(content);
  expect(provider).toBe('google');
  expect(decoded.solves).toEqual([cloud, same, local]);
  expect(decoded.settings.theme).toBe(theme);
  expect(decoded.settings['cuberplus-database-favorites']).toContain('PLL-T');
  expect(decoded.settings).not.toHaveProperty('unrelated-secret');
  expect(cloudState().lastBackup).not.toBeNull();
});
test('backup publishes time estimates, waits for upload acknowledgement and clears progress on failure', async () => {
  const states: ReturnType<typeof cloudState>[] = [];
  const stop = subscribeCloud(() => states.push(cloudState()));
  let uploaded!: () => void;
  jest.mocked(writeRemote).mockImplementationOnce(async () => {
    expect(cloudState()).toMatchObject({
      busy: true, backupProgress: { solveCount: 2, complete: false }, message: 'Uploading 2 solves to Google Drive...',
    });
    await new Promise<void>(resolve => { uploaded = resolve; });
  });
  try {
    const operation = backupNow();
    while (!uploaded) await new Promise(resolve => setTimeout(resolve, 0));
    expect(cloudState().backupProgress?.complete).toBe(false);
    expect(cloudState().backupProgress?.estimatedMs).toBeGreaterThan(0);
    expect(cloudState().lastBackup).toBeNull();
    uploaded();
    expect(await operation).toBe(true);
    expect(states.map(state => state.message)).toEqual(expect.arrayContaining([
      'Checking existing cloud backup...', 'Reading local solves...', 'Preparing 2 solves for backup...', 'Uploading 2 solves to Google Drive...',
    ]));
    expect(cloudState()).toMatchObject({ busy: false, backupProgress: { complete: true, solveCount: 2 } });
    const timings = localStorage.getItem('cuberplus-cloud-backup-timings-v1');
    expect(JSON.parse(timings!).durations).toHaveLength(4);
    jest.mocked(writeRemote).mockRejectedValueOnce(new Error('Network failed'));
    expect(await backupNow()).toBe(false);
    expect(cloudState()).toMatchObject({ busy: false, error: true, backupProgress: null, message: 'Network failed' });
    expect(localStorage.getItem('cuberplus-cloud-backup-timings-v1')).toBe(timings);
  } finally { stop(); }
});
test('the first phase starts with a cheap local count and updates for cloud-only and merged solves', async () => {
  const incoming = await remote([cloud, same, { ...cloud, id: 'other-cloud' }]);
  mockReadIds.mockResolvedValue(Array.from({ length: 1000 }, (_, i) => String(i)));
  let downloaded!: () => void;
  jest.mocked(readRemote).mockImplementationOnce(() => new Promise(resolve => { downloaded = () => resolve(incoming); }));
  const states: ReturnType<typeof cloudState>[] = [];
  const stop = subscribeCloud(() => states.push(cloudState()));
  try {
    const operation = backupNow();
    while (!downloaded) await new Promise(resolve => setTimeout(resolve, 0));
    expect(mockRead).not.toHaveBeenCalled();
    expect(cloudState().backupProgress).toMatchObject({ solveCount: 1000, complete: false });
    downloaded();
    expect(await operation).toBe(true);
    expect(states.some(state => state.message === 'Checking existing cloud backup...' && state.backupProgress?.solveCount === 1000)).toBe(true);
    expect(cloudState().backupProgress).toMatchObject({ solveCount: 4, complete: true });
    expect(JSON.parse(localStorage.getItem('cuberplus-cloud-backup-timings-v1')!).counts).toEqual([3, 2, 4, 4]);
  } finally { stop(); }
});
test.each([true, false])('large cloud validation yields between batches (scheduler available: %s)', async available => {
  const records = Array.from({ length: 45 }, (_, i) => ({ ...cloud, id: String(i) }));
  const incoming = await remote(records);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'scheduler');
  const yieldTask = jest.fn(async () => {});
  Object.defineProperty(globalThis, 'scheduler', { configurable: true, value: available ? { yield: yieldTask } : undefined });
  let time = 0;
  const clock = jest.spyOn(performance, 'now').mockImplementation(() => time += 50);
  try {
    const onCount = jest.fn();
    expect((await decodeCloudBackup(incoming.content, onCount)).solves).toEqual(records);
    expect(onCount).toHaveBeenCalledWith(45);
    expect(mockValidate.mock.calls.map(([value]) => value.solves.length)).toEqual([20, 20, 5]);
    expect(yieldTask).toHaveBeenCalledTimes(available ? 2 : 0);
  } finally {
    clock.mockRestore();
    if (original) Object.defineProperty(globalThis, 'scheduler', original);
    else Reflect.deleteProperty(globalThis, 'scheduler');
  }
});
test('an invalid solve in a later validation batch cannot partially restore or overwrite cloud data', async () => {
  jest.mocked(readRemote).mockResolvedValue(await remote(Array.from({ length: 45 }, (_, i) => ({
    ...cloud, id: String(i), duration: i === 44 ? -1 : cloud.duration,
  }))));
  expect(await restoreNow()).toBe(false);
  expect(mockSave).not.toHaveBeenCalled();
  expect(await backupNow()).toBe(false);
  expect(writeRemote).not.toHaveBeenCalled();
});
test('startup resumes pending automatic backups without requiring another solve', async () => {
  localStorage.setItem('cuberplus-cloud-provider', 'microsoft');
  localStorage.setItem('cuberplus-cloud-auto-pb', 'true');
  localStorage.setItem('cuberplus-cloud-progress', JSON.stringify({ pending: ['local'], pbs: ['local'], lastBackup: {} }));
  await initializeCloud();
  expect(writeRemote).toHaveBeenCalledTimes(1);
  expect(cloudState().pending).toBe(0);
  expect(cloudState().lastBackup).not.toBeNull();
});
test.each(['100', 'pb'])('ignoring an automatic %s backup error retries only after 100 distinct new solves', async mode => {
  localStorage.setItem(`cuberplus-cloud-auto-${mode === '100' ? '100' : 'pb'}`, 'true');
  localStorage.setItem('cuberplus-cloud-progress', JSON.stringify({
    pending: Array.from({ length: 100 }, (_, i) => `old-${i}`), pbs: ['old-0'], lastBackup: {},
  }));
  jest.mocked(writeRemote).mockRejectedValueOnce(new Error('Offline'));
  await initializeCloud();
  expect(cloudState().error).toBe(true);
  ignoreCloudMessage();
  expect(cloudState().message).toBe('');
  await initializeCloud();
  await noteCloudSolve({ id: 'old-0', status: 'complete' }, []);
  await noteCloudSolve({ id: 'active', status: 'active' }, []);
  for (let i = 1; i < 100; i++) {
    const solve = { id: `next-${i}`, status: 'complete' as const };
    await noteCloudSolve(solve, [{ name: 'Single' }]);
    await noteCloudSolve(solve, [{ name: 'Single' }]);
  }
  await initializeCloud();
  expect(writeRemote).toHaveBeenCalledTimes(1);
  expect(JSON.parse(localStorage.getItem('cuberplus-cloud-progress')!).ignored).toHaveLength(99);
  await noteCloudSolve({ id: 'next-100', status: 'complete' }, []);
  expect(writeRemote).toHaveBeenCalledTimes(2);
  expect(cloudState()).toMatchObject({ error: false, pending: 0 });
  expect(JSON.parse(localStorage.getItem('cuberplus-cloud-progress')!).ignored).toBeUndefined();
});
test.each(['google', 'microsoft'] as const)('Google backup preserves flashcard statistics even with legacy %s selection', async provider => {
  configureCloud(provider, false, false);
  const localAttempt = { ...orientationAttempt, id: 'local-card', date: '2026-11-23T12:00:00.000Z', answer: false, correct: false, milliseconds: 500 };
  const cloudAttempt = { ...orientationAttempt, id: 'cloud-card', date: '2026-11-21T12:00:00.000Z', gray: false };
  localStorage.setItem(attemptsKey, JSON.stringify([localAttempt, orientationAttempt]));
  localStorage.setItem('cuberplus-orientation-settings-v1', userSettings['cuberplus-orientation-settings-v1']!);
  jest.mocked(readRemote).mockResolvedValue(await remote([], {
    [attemptsKey]: JSON.stringify([cloudAttempt, { ...orientationAttempt, milliseconds: 900 }]),
  }));
  expect(await backupNow()).toBe(true);
  const [uploadedProvider, content] = jest.mocked(writeRemote).mock.calls[0];
  const decoded = await decodeCloudBackup(content);
  expect(uploadedProvider).toBe('google');
  expect(JSON.parse(decoded.settings[attemptsKey]!)).toEqual([localAttempt, orientationAttempt, cloudAttempt]);
  expect(decoded.settings['cuberplus-orientation-settings-v1']).toBe(userSettings['cuberplus-orientation-settings-v1']);
  const deviceOnly = { ...orientationAttempt, id: 'device-only', date: '2026-11-23T13:00:00.000Z' };
  localStorage.setItem(attemptsKey, JSON.stringify([{ ...orientationAttempt, milliseconds: 999 }, deviceOnly]));
  jest.mocked(readRemote).mockResolvedValue({ id: 'file', revision: 'etag', content });
  for (let i = 0; i < 2; i++) {
    expect(await restoreNow()).toBe(true);
    expect(JSON.parse(localStorage.getItem(attemptsKey)!)).toEqual([deviceOnly, localAttempt, orientationAttempt, cloudAttempt]);
  }
  expect(writeRemote).toHaveBeenCalledTimes(1);
});
test.each([null, '[]'])('upload from a browser with %s flashcard history preserves cloud-only statistics', async history => {
  if (history !== null) localStorage.setItem(attemptsKey, history);
  jest.mocked(readRemote).mockResolvedValue(await remote([], { [attemptsKey]: JSON.stringify([orientationAttempt]) }));
  expect(await backupNow()).toBe(true);
  const decoded = await decodeCloudBackup(jest.mocked(writeRemote).mock.calls[0][1]);
  expect(JSON.parse(decoded.settings[attemptsKey]!)).toEqual([orientationAttempt]);
});
test('merged flashcard history is chronological even when devices save different date offsets', async () => {
  const later = { ...orientationAttempt, date: '2026-11-23T12:00:00.000Z' };
  const earlier = { ...orientationAttempt, id: 'offset-card', date: '2026-11-23T14:00:00.000+03:00' };
  localStorage.setItem(attemptsKey, JSON.stringify([earlier]));
  jest.mocked(readRemote).mockResolvedValue(await remote([], { [attemptsKey]: JSON.stringify([later]) }));
  expect(await backupNow()).toBe(true);
  expect(JSON.parse((await decodeCloudBackup(jest.mocked(writeRemote).mock.calls[0][1])).settings[attemptsKey]!)).toEqual([later, earlier]);
});
test('restoring can repair invalid local settings and explicitly clear invalid flashcard history', async () => {
  localStorage.setItem('recent-solve-limit', 'invalid');
  localStorage.setItem(attemptsKey, 'invalid');
  jest.mocked(readRemote).mockResolvedValue(await remote([], { 'recent-solve-limit': '2500', [attemptsKey]: null }));
  expect(await restoreNow()).toBe(true);
  expect(localStorage.getItem('recent-solve-limit')).toBe('2500');
  expect(localStorage.getItem(attemptsKey)).toBeNull();
});
test.each(['light', 'clown-poker'])('restore dedupes by ID, preserves local-only solves, and uses cloud edits and settings (%s theme)', async theme => {
  jest.mocked(readRemote).mockResolvedValue(await remote([cloud, { ...same, duration: 6000 }, cloud], {
    theme, 'timer-sessions': '["Practice"]', 'cuberplus-custom-algorithms': '{"PLL-T":["R U R\'"]}',
    'cuberplus-database-favorites': '["PLL-T:R U R\'"]', 'timer-inspection': null,
  }));
  localStorage.setItem('theme', 'dark'); localStorage.setItem('timer-inspection', 'true');
  expect(await restoreNow()).toBe(true);
  expect(mockSave).toHaveBeenLastCalledWith([local, { ...same, duration: 6000 }, cloud]);
  expect(localStorage.getItem('theme')).toBe(theme);
  expect(localStorage.getItem('timer-inspection')).toBeNull();
  expect(localStorage.getItem('cuberplus-custom-algorithms')).toContain('PLL-T');
  expect(jest.mocked(writeRemote)).not.toHaveBeenCalled();
});
test('malformed backups do not write solves or settings on restore or overwrite cloud on backup', async () => {
  const bad = await remote([{ ...cloud, duration: -1 }]);
  jest.mocked(readRemote).mockResolvedValue(bad);
  localStorage.setItem('theme', 'dark');
  expect(await restoreNow()).toBe(false);
  expect(localStorage.getItem('theme')).toBe('dark');
  expect(mockSave).not.toHaveBeenCalled();
  expect(await backupNow()).toBe(false);
  expect(writeRemote).not.toHaveBeenCalled();
});
test('a confirmed empty backup file can be filled after a legacy provider selection', async () => {
  configureCloud('microsoft', false, false);
  const empty = { id: 'empty-file', revision: 'empty-revision', size: 0, content: new Blob() };
  jest.mocked(readRemote).mockResolvedValue(empty);
  localStorage.setItem('theme', 'dark');
  expect(await backupNow()).toBe(true);
  const [provider, content, previous] = jest.mocked(writeRemote).mock.calls[0];
  expect(provider).toBe('google');
  expect(previous).toBe(empty);
  expect(await decodeCloudBackup(content)).toMatchObject({ solves: [local, same], settings: { theme: 'dark' } });
  expect(mockSave).not.toHaveBeenCalled();
});
test('an empty placeholder changed by another device is reread and merged on conflict', async () => {
  configureCloud('microsoft', false, false);
  jest.mocked(readRemote).mockResolvedValueOnce({ id: 'file', revision: 'empty-revision', size: 0, content: new Blob() })
    .mockResolvedValueOnce(await remote([cloud, { ...same, duration: 15000 }]));
  jest.mocked(writeRemote).mockRejectedValueOnce(new CloudHttpError(412));
  expect(await backupNow()).toBe(true);
  expect(readRemote).toHaveBeenCalledTimes(2);
  const [, content, previous] = jest.mocked(writeRemote).mock.calls[1];
  expect(previous?.revision).toBe('etag');
  expect((await decodeCloudBackup(content)).solves).toEqual([cloud, same, local]);
  expect(cloudState().backupProgress).toMatchObject({ complete: true, solveCount: 3 });
});
test('an unexpectedly empty download of a nonempty file is never overwritten', async () => {
  configureCloud('microsoft', false, false);
  jest.mocked(readRemote).mockResolvedValue({ id: 'file', revision: 'etag', size: 100, content: new Blob() });
  expect(await backupNow()).toBe(false);
  expect(writeRemote).not.toHaveBeenCalled();
});
test('restoring an empty cloud file reports the problem without modifying local data', async () => {
  jest.mocked(readRemote).mockResolvedValue({ id: 'file', revision: 'etag', size: 0, content: new Blob() });
  localStorage.setItem('theme', 'dark');
  expect(await restoreNow()).toBe(false);
  expect(cloudState().message).toContain('empty');
  expect(localStorage.getItem('theme')).toBe('dark');
  expect(mockSave).not.toHaveBeenCalled();
  expect(writeRemote).not.toHaveBeenCalled();
});
test('failed local solve writes roll back restored settings', async () => {
  jest.mocked(readRemote).mockResolvedValue(await remote([cloud], { theme: 'light' }));
  localStorage.setItem('theme', 'dark');
  mockSave.mockRejectedValueOnce(new Error('IDB unavailable'));
  expect(await restoreNow()).toBe(false);
  expect(localStorage.getItem('theme')).toBe('dark');
  expect(cloudState().error).toBe(true);
});
test('restoring while a Timer attempt is active preserves all local data', async () => {
  jest.mocked(readRemote).mockResolvedValue(await remote([cloud], { theme: 'light' }));
  mockRead.mockResolvedValue([{ ...local, status: 'active' }]);
  expect(await restoreNow()).toBe(false);
  expect(mockSave).not.toHaveBeenCalled();
  expect(localStorage.getItem('theme')).toBeNull();
});
test('every 100 solves counts unique finished IDs, skips active solves, and resets only after success', async () => {
  configureCloud('google', true, false);
  await noteCloudSolve({ id: 'active', status: 'active' }, []);
  for (let i = 0; i < 99; i++) await noteCloudSolve({ id: String(i), status: i % 2 ? 'incomplete' : 'complete' }, []);
  await noteCloudSolve({ id: '98', status: 'complete' }, []);
  expect(writeRemote).not.toHaveBeenCalled();
  expect(cloudState().pending).toBe(99);
  mockRead.mockResolvedValue(Array.from({ length: 100 }, (_, i) => ({ ...local, id: String(i) })));
  await noteCloudSolve({ id: '99', status: 'complete' }, []);
  expect(writeRemote).toHaveBeenCalledTimes(1);
  expect(cloudState().pending).toBe(0);
});
test.each(['Single', 'Ao5', 'Ao12'])('%s triggers a PB backup independently of the 100-solve option', async name => {
  configureCloud('google', false, true);
  await noteCloudSolve(local, [{ name }]);
  expect(writeRemote).toHaveBeenCalledTimes(1);
  expect(cloudState().pending).toBe(0);
});
test('Ao100/Ao1000 do not trigger PB backups, and disabled options do not count or upload', async () => {
  await noteCloudSolve(local, [{ name: 'Single' }]);
  expect(cloudState().pending).toBe(0);
  configureCloud('google', false, true);
  await noteCloudSolve(local, [{ name: 'Ao100' }, { name: 'Ao1000' }]);
  expect(writeRemote).not.toHaveBeenCalled();
});
test('failed automatic backups preserve pending work and retry it after reconnecting', async () => {
  configureCloud('google', false, true);
  jest.mocked(writeRemote).mockRejectedValueOnce(new Error('Expired authorization'));
  await noteCloudSolve(local, [{ name: 'Ao5' }]);
  expect(cloudState().pending).toBe(1);
  expect(cloudState().error).toBe(true);
  expect(cloudState().lastBackup).toBeNull();
  await connectCloud();
  expect(writeRemote).toHaveBeenCalledTimes(2);
  expect(cloudState().pending).toBe(0);
  expect(cloudState().error).toBe(false);
});
test('a concurrent cloud edit is reread and merged rather than blindly overwritten', async () => {
  const otherAttempt = { ...orientationAttempt, id: 'other-card', date: '2026-11-23T12:00:00.000Z' };
  jest.mocked(readRemote).mockResolvedValueOnce(await remote([cloud], { [attemptsKey]: JSON.stringify([orientationAttempt]) }))
    .mockResolvedValueOnce(await remote([cloud, { ...cloud, id: 'other-device' }], { [attemptsKey]: JSON.stringify([orientationAttempt, otherAttempt]) }));
  jest.mocked(writeRemote).mockRejectedValueOnce(new CloudHttpError(412));
  expect(await backupNow()).toBe(true);
  const decoded = await decodeCloudBackup(jest.mocked(writeRemote).mock.calls[1][1]);
  expect(decoded.solves.map(solve => solve.id)).toEqual(['cloud', 'other-device', 'local', 'shared']);
  expect(JSON.parse(decoded.settings[attemptsKey]!)).toEqual([otherAttempt, orientationAttempt]);
});
test('solves completed while an upload is in flight remain pending if absent from its snapshot', async () => {
  configureCloud('google', true, false);
  let release!: () => void;
  jest.mocked(writeRemote).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(); }));
  const uploading = backupNow();
  while (!release) await new Promise(resolve => setTimeout(resolve, 0));
  await noteCloudSolve({ id: 'finished-later', status: 'complete' }, []);
  release(); await uploading;
  expect(cloudState().pending).toBe(1);
});
test('repeated restore operations remain idempotent and preserve unique IDs', async () => {
  jest.mocked(readRemote).mockResolvedValue(await remote([cloud, cloud]));
  expect(await restoreNow()).toBe(true);
  mockRead.mockResolvedValue(mockSave.mock.calls[0][0]);
  expect(await restoreNow()).toBe(true);
  expect(mockSave.mock.calls[1][0].map(solve => solve.id)).toEqual(['local', 'shared', 'cloud']);
  expect(() => dedupeById([{ id: '' }])).toThrow('Invalid solve ID');
});
test('compressed cloud backup preserves every inventoried setting, training record and empty session without credentials', async () => {
  Object.entries({ ...userSettings, ...excludedSettings }).forEach(([key, value]) => localStorage.setItem(key, value!));
  expect(await backupNow()).toBe(true);
  const content = jest.mocked(writeRemote).mock.calls[0][1], decoded = await decodeCloudBackup(content);
  expect(decoded.settings).toMatchObject(userSettings);
  expect(decoded.solves).toEqual([local, same]);
  Object.keys(excludedSettings).forEach(key => expect(decoded.settings).not.toHaveProperty(key));
  // Restore onto a different browser that has its own solve: cloud records win matching IDs only.
  values.clear(); localStorage.setItem('oauth-access-token', 'keep-local-token');
  mockRead.mockResolvedValue([cloud]);
  jest.mocked(readRemote).mockResolvedValue({ id: 'file', revision: 'etag', content });
  expect(await restoreNow()).toBe(true);
  expect(mockSave).toHaveBeenLastCalledWith([cloud, local, same]);
  Object.entries(userSettings).forEach(([key, value]) => expect(localStorage.getItem(key)).toBe(value));
  expect(localStorage.getItem('oauth-access-token')).toBe('keep-local-token');
});
test.each([
  ['timer-session-scramblers', '{"Empty":"evil"}'],
  ['timer-last-cube-mac', 'not-a-mac'],
  ['timer-sessions', '[{"name":"bad"}]'],
  ['recent-solve-limit', '-1'],
  ['cuberplus-trainer-settings-v1', '{"caseNames":"false"}'],
  ['cuberplus-trainer-custom-v1', '[{"id":"x","name":"Empty","cases":[]}]'],
  ['cuberplus-trainer-practice-v1', '[{"id":"x","date":"bad","trainingId":"t","caseKey":"PLL-T","recognitionMilliseconds":-1,"executionMilliseconds":5}]'],
  ['cuberplus-trainer-blitz-v1', '[{"id":"x","kind":"PLL","date":"2026-11-13","milliseconds":1,"splits":[{"caseId":"T","milliseconds":-1}]}]'],
  ['cuberplus-my-cubes-v1', '[{"id":"cube","mac":123}]'],
  ['cuberplus-custom-algorithms', '{"PLL-T":[123]}'],
  ['cuberplus-orientation-attempts-v1', JSON.stringify([{ ...orientationAttempt, milliseconds: -1 }])],
  ['cuberplus-orientation-attempts-v1', JSON.stringify([{ ...orientationAttempt, facelets: 'bad' }])],
])('untrusted %s content is rejected before cloud restore or upload modifies anything', async (key, value) => {
  jest.mocked(readRemote).mockResolvedValue(await remote([cloud], { [key]: value }));
  localStorage.setItem('theme', 'dark');
  expect(await restoreNow()).toBe(false);
  expect(localStorage.getItem('theme')).toBe('dark');
  expect(mockSave).not.toHaveBeenCalled();
  expect(await backupNow()).toBe(false);
  expect(writeRemote).not.toHaveBeenCalled();
});
test('null settings reset all new categories while absent legacy fields preserve local data', async () => {
  Object.entries(userSettings).forEach(([key, value]) => localStorage.setItem(key, value!));
  const nulls = Object.fromEntries(settingKeys.filter(key => key !== 'recent-solve-limit').map(key => [key, null]));
  jest.mocked(readRemote).mockResolvedValue(await remote([], nulls));
  expect(await restoreNow()).toBe(true);
  for (const key of Object.keys(nulls)) expect(localStorage.getItem(key)).toBeNull();
  expect(localStorage.getItem('recent-solve-limit')).toBe('2500');
});
test('imported unknown storage keys and prototype payloads are never restored or re-uploaded', async () => {
  const injected = JSON.parse('{"__proto__":{"theme":"light"},"msal.token":"do-not-copy"}') as Settings;
  expect(validateSettings(injected)).toEqual({});
  jest.mocked(readRemote).mockResolvedValue(await remote([cloud], injected));
  localStorage.setItem('theme', 'dark');
  expect(await restoreNow()).toBe(true);
  expect(localStorage.getItem('theme')).toBe('dark');
  expect(localStorage.getItem('msal.token')).toBeNull();
  expect(await backupNow()).toBe(true);
  const decoded = await decodeCloudBackup(jest.mocked(writeRemote).mock.calls[0][1]);
  expect(Object.hasOwn(decoded.settings, '__proto__')).toBe(false);
  expect(decoded.settings).not.toHaveProperty('msal.token');
});
test('legacy minimal trainer settings and records are retained without forcing new defaults', async () => {
  const legacy = {
    'cuberplus-trainer-settings-v1': '{}',
    'timer-hide-distracting-visuals': 'true',
    'cuberplus-trainer-blitz-v1': '[{"id":"legacy","kind":"OLL","date":"2026-01-01","milliseconds":10,"splits":[{"caseId":"21","milliseconds":10,"auf":"U"}],"settings":{"upcomingCases":true,"caseNames":false,"crossColor":"Yellow","frontColor":"Green"}}]',
  };
  jest.mocked(readRemote).mockResolvedValue(await remote([cloud], legacy));
  expect(await restoreNow()).toBe(true);
  Object.entries(legacy).forEach(([key, value]) => expect(localStorage.getItem(key)).toBe(value));
});
