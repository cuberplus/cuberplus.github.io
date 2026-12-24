import type { Solve } from '../../timer/src/Core/engine';
import { connectProvider, disconnectProvider, isConfigured, isConnected, prepareProvider, readRemote, writeRemote, CloudHttpError, providerNames, type Provider } from './providers';
import { readSettings, restoreSettings, validateSettings, type Settings } from './backupSettings';
import { BackupEstimate, type BackupProgress } from './backupEstimate';
export { settingKeys } from './backupSettings';
type Progress = { pending: string[]; pbs: string[]; lastBackup: Partial<Record<Provider, string>>; ignored?: string[] };
type CloudBackup = {
  format: 'cuberplus-cloud-v1' | 'cuberplus-cloud-v2'; savedAt: string;
  timer: { format: string; solves: { id: string }[] };
  settings: Settings;
  deletedSolveIds?: string[];
};
const progressKey = 'cuberplus-cloud-progress';
const providerKey = 'cuberplus-cloud-provider';
const changed = 'cuberplus-cloud-changed';
const flashcardsKey = 'cuberplus-orientation-attempts-v1';
const timingKey = 'cuberplus-cloud-backup-timings-v1';
let busy = false, message = '', error = false;
let backupProgress: BackupProgress | null = null;
const read = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };
const selectedProvider = (): Provider => 'google';
function progress(): Progress {
  try {
    const saved = JSON.parse(read(progressKey) ?? 'null') as Progress | null;
    return {
      pending: [...new Set((Array.isArray(saved?.pending) ? saved.pending : []).filter(id => typeof id === 'string'))],
      pbs: [...new Set((Array.isArray(saved?.pbs) ? saved.pbs : []).filter(id => typeof id === 'string'))],
      lastBackup: saved?.lastBackup && typeof saved.lastBackup === 'object' ? saved.lastBackup : {},
      ...(Array.isArray(saved?.ignored) ? { ignored: [...new Set(saved.ignored.filter(id => typeof id === 'string'))] } : {}),
    };
  } catch { return { pending: [], pbs: [], lastBackup: {} }; }
}
const saveProgress = (value: Progress) => localStorage.setItem(progressKey, JSON.stringify(value));
const emit = () => window.dispatchEvent(new Event(changed));
export function cloudState() {
  const provider = selectedProvider(), saved = progress();
  return {
    provider, every100: read('cuberplus-cloud-auto-100') === 'true', onPb: read('cuberplus-cloud-auto-pb') === 'true',
    pending: saved.pending.length, lastBackup: saved.lastBackup[provider] ?? null,
    configured: isConfigured(provider), connected: isConnected(provider), busy, message, error, backupProgress,
  };
}
export function subscribeCloud(listener: () => void): () => void {
  window.addEventListener(changed, listener);
  window.addEventListener('storage', listener);
  return () => { window.removeEventListener(changed, listener); window.removeEventListener('storage', listener); };
}
export function dismissCloudMessage(): void { message = ''; emit(); }
export function ignoreCloudMessage(): void {
  try {
    saveProgress({ ...progress(), ignored: [] });
    message = ''; backupProgress = null; error = false; emit();
  } catch { report(new Error('Could not save the backup reminder preference.')); }
}
function report(failure: Error): void {
  backupProgress = null; message = failure.message || 'Cloud backup failed. Your local data is still available.'; error = true; emit();
}
export async function initializeCloud(): Promise<void> {
  try {
    const provider = selectedProvider();
    if (!isConfigured(provider)) return;
    if (provider === 'microsoft') await prepareProvider(provider);
    emit();
    await automaticBackup();
  } catch (failure) { report(failure instanceof Error ? failure : new Error('Cloud sign-in could not load.')); }
}
export function configureCloud(provider: Provider, every100: boolean, onPb: boolean): void {
  if (busy) return;
  try {
    const previous = selectedProvider(), saved = progress();
    if (provider !== previous || (read('cuberplus-cloud-auto-100') !== 'true' && every100)) saved.pending = [];
    if (provider !== previous || !onPb) saved.pbs = [];
    localStorage.setItem(providerKey, provider);
    localStorage.setItem('cuberplus-cloud-auto-100', String(every100));
    localStorage.setItem('cuberplus-cloud-auto-pb', String(onPb));
    saveProgress(saved);
    message = ''; error = false; emit();
    void initializeCloud();
  } catch { report(new Error('Cloud options could not be saved in this browser.')); }
}
export async function connectCloud(): Promise<void> {
  if (busy) return;
  busy = true; backupProgress = null; message = 'Connecting...'; error = false; emit();
  try {
    await connectProvider(selectedProvider());
    const saved = progress();
    if (saved.ignored) { delete saved.ignored; saveProgress(saved); }
    message = `Connected to ${providerNames[selectedProvider()]}.`;
  } catch (failure) { report(failure instanceof Error ? failure : new Error('Cloud sign-in failed.')); }
  finally { busy = false; emit(); }
  if (!error) await automaticBackup();
}
export async function disconnectCloud(): Promise<void> {
  if (busy) return;
  busy = true; backupProgress = null; emit();
  try { await disconnectProvider(selectedProvider()); message = 'Disconnected. Cloud backups have not been deleted.'; error = false; }
  catch { report(new Error('Could not disconnect. Please try again.')); }
  finally { busy = false; emit(); }
}

export function dedupeById<T extends { id: string }>(...groups: T[][]): T[] {
  const unique = new Map<string, T>();
  for (const group of groups) for (const item of group) {
    if (!item || typeof item.id !== 'string' || !item.id) throw new Error('Invalid solve ID in cloud backup.');
    unique.set(item.id, item);
  }
  return [...unique.values()];
}
export async function encodeCloudBackup(backup: CloudBackup): Promise<Blob> {
  // Older clients must not overwrite deletion markers they do not understand.
  const saved = { ...backup, format: backup.deletedSolveIds?.length ? 'cuberplus-cloud-v2' : backup.format };
  const stream = new Blob([JSON.stringify(saved)]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Blob([await new Response(stream).arrayBuffer()], { type: 'application/gzip' });
}
export async function decodeCloudBackup(content: Blob, onCount?: (count: number) => void): Promise<{ solves: Solve[]; settings: Settings; savedAt: string; deletedSolveIds: string[] }> {
  if (!content.size) throw new Error('The cloud backup file is empty. Back up from a device with your solves before restoring. No local data was changed.');
  const text = await new Response(content.stream().pipeThrough(new DecompressionStream('gzip'))).text();
  const backup = JSON.parse(text) as CloudBackup;
  if (!backup || !['cuberplus-cloud-v1', 'cuberplus-cloud-v2'].includes(backup.format) || !Number.isFinite(Date.parse(backup.savedAt)) ||
      !backup.timer || !Array.isArray(backup.timer.solves) || !backup.settings || typeof backup.settings !== 'object' || Array.isArray(backup.settings) ||
      (backup.deletedSolveIds !== undefined && (!Array.isArray(backup.deletedSolveIds) ||
        backup.deletedSolveIds.some(id => typeof id !== 'string' || !id || id.length > 100)))) {
    throw new Error('Not a valid CuberPlus cloud backup. No local data was changed.');
  }
  const settings = validateSettings(backup.settings);
  const [{ validateBackupData }, { loadCube }] = await Promise.all([import('../../timer/src/Data/storage'), import('../../timer/src/Core/puzzle')]);
  // Older or externally edited backups may contain duplicate IDs; validate only the winning records.
  const deletedSolveIds = [...new Set(backup.deletedSolveIds ?? [])], deleted = new Set(deletedSolveIds);
  const timer = { ...backup.timer, solves: dedupeById(backup.timer.solves).filter(solve => !deleted.has(solve.id)) };
  onCount?.(timer.solves.length);
  const cube = await loadCube(), solves: Solve[] = [];
  let deadline = performance.now() + 40;
  for (let offset = 0; offset < timer.solves.length || offset === 0; offset += 20) {
    solves.push(...validateBackupData({ ...timer, solves: timer.solves.slice(offset, offset + 20) }, cube));
    if (performance.now() >= deadline && offset + 20 < timer.solves.length) {
      const scheduler = (globalThis as typeof globalThis & { scheduler?: { yield?: () => Promise<void> } }).scheduler;
      if (scheduler?.yield) await scheduler.yield();
      else await new Promise(resolve => setTimeout(resolve, 0));
      deadline = performance.now() + 40;
    }
  }
  return { solves, settings, savedAt: backup.savedAt, deletedSolveIds };
}
export async function manageCloud<T>(task: (provider: Provider) => Promise<T>): Promise<T> {
  if (busy) throw new Error('Wait for the current cloud operation to finish.');
  busy = true; backupProgress = null; message = ''; error = false; emit();
  try {
    const operation = () => task(selectedProvider());
    return navigator.locks ? await navigator.locks.request('cuberplus-cloud-backup', operation) : await operation();
  } finally { busy = false; emit(); }
}
function mergeFlashcardHistory(previous: Settings, incoming: Settings): Settings {
  const older = previous[flashcardsKey], newer = incoming[flashcardsKey];
  if (!older || !newer) return incoming;
  validateSettings({ [flashcardsKey]: older });
  const rows = dedupeById(JSON.parse(older) as { id: string; date: string }[], JSON.parse(newer) as { id: string; date: string }[])
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  return { ...incoming, [flashcardsKey]: JSON.stringify(rows) };
}
async function backUp(provider: Provider): Promise<void> {
  const { readSolves, readSolveIds, backupData } = await import('../../timer/src/Data/storage');
  const localCount = (await readSolveIds()).length;
  // Retry a conditional-write conflict with a fresh cloud snapshot, never a blind overwrite.
  for (let attempt = 0; attempt < 3; attempt++) {
    const estimate = new BackupEstimate(localCount, read(timingKey));
    const publish = () => { backupProgress = estimate.snapshot(); emit(); };
    const advance = (status: string) => { estimate.advance(); message = status; publish(); };
    message = attempt ? 'Cloud backup changed; checking again...' : 'Checking existing cloud backup...'; publish();
    const remote = await readRemote(provider);
    // Empty placeholders still retain their ID and revision for the conditional upload.
    const previous: { solves: Solve[]; settings: Settings; deletedSolveIds: string[] } = remote && (remote.size !== 0 || remote.content.size !== 0) ? await decodeCloudBackup(remote.content, count => {
      estimate.remoteCount(count); publish();
    }) : { solves: [], settings: {}, deletedSolveIds: [] };
    estimate.remoteCount(previous.solves.length);
    advance('Reading local solves...');
    const observed = progress();
    const local = (await readSolves()).filter(solve => solve.status !== 'active');
    const deleted = new Set(previous.deletedSolveIds);
    const solves = dedupeById(previous.solves, local).filter(solve => !deleted.has(solve.id)), savedAt = new Date().toISOString();
    estimate.localCount(local.length);
    estimate.mergedCount(solves.length);
    advance(`Preparing ${solves.length.toLocaleString()} solves for backup...`);
    const settings = { ...previous.settings, ...readSettings() };
    settings[flashcardsKey] ??= previous.settings[flashcardsKey] ?? null;
    const content = await encodeCloudBackup({
      format: 'cuberplus-cloud-v1', savedAt,
      timer: backupData(solves),
      settings: mergeFlashcardHistory(previous.settings, settings),
      ...(deleted.size ? { deletedSolveIds: [...deleted] } : {}),
    });
    advance(`Uploading ${solves.length.toLocaleString()} solves to ${providerNames[provider]}...`);
    try { await writeRemote(provider, content, remote); }
    catch (failure) {
      if (failure instanceof CloudHttpError && [409, 412].includes(failure.status) && attempt < 2) continue;
      throw failure;
    }
    const saved = progress(), covered = new Set([...solves.map(solve => solve.id), ...observed.pending, ...observed.pbs]);
    saved.pending = saved.pending.filter(id => !covered.has(id)); saved.pbs = saved.pbs.filter(id => !covered.has(id));
    saved.lastBackup[provider] = savedAt;
    delete saved.ignored;
    try { saveProgress(saved); }
    catch { throw new Error('Backup uploaded, but this browser could not save the backup date or reset its counter.'); }
    advance(`Backed up ${solves.length.toLocaleString()} solves to ${providerNames[provider]}.`);
    try { localStorage.setItem(timingKey, estimate.savedTimings()); } catch { /* Timing history is optional. */ }
    return;
  }
}
async function restore(provider: Provider): Promise<void> {
  const remote = await readRemote(provider);
  if (!remote) throw new Error(`No CuberPlus backup was found in ${providerNames[provider]}.`);
  const incoming = await decodeCloudBackup(remote.content);
  const { readSolves, saveSolves } = await import('../../timer/src/Data/storage');
  const local = await readSolves();
  if (local.some(solve => solve.status === 'active')) throw new Error('Finish or stop your current Timer solve before restoring a backup.');
  const merged = dedupeById(local, incoming.solves);
  await restoreSettings(mergeFlashcardHistory({ [flashcardsKey]: localStorage.getItem(flashcardsKey) }, incoming.settings), () => saveSolves(merged));
  message = `Restored ${incoming.solves.length.toLocaleString()} cloud solves; ${merged.length.toLocaleString()} unique solves are saved locally.`;
}
async function operate(action: 'backup' | 'restore'): Promise<boolean> {
  if (busy) return false;
  busy = true; error = false; backupProgress = null;
  message = action === 'backup' ? 'Waiting to start backup...' : 'Restoring...'; emit();
  let success = false;
  try {
    const provider = selectedProvider(), task = () => action === 'backup' ? backUp(provider) : restore(provider);
    if (navigator.locks) await navigator.locks.request('cuberplus-cloud-backup', task);
    else await task();
    success = true;
  } catch (failure) { report(failure instanceof Error ? failure : new Error('Cloud operation failed. Your local data is still available.')); }
  finally { busy = false; emit(); }
  if (success && action === 'backup' && automaticDue()) queueMicrotask(() => { void automaticBackup(); });
  return success;
}
export const backupNow = (): Promise<boolean> => operate('backup');
export const restoreNow = (): Promise<boolean> => operate('restore');
function automaticDue(): boolean {
  const saved = progress();
  if (saved.ignored) return false;
  return (read('cuberplus-cloud-auto-100') === 'true' && saved.pending.length >= 100) ||
    (read('cuberplus-cloud-auto-pb') === 'true' && saved.pbs.length > 0);
}
async function automaticBackup(): Promise<void> {
  if (busy || !automaticDue()) return;
  if (!isConnected(selectedProvider())) {
    report(new Error('Sign in to Google to back up your pending solves. Your solves are saved on this device.'));
    return;
  }
  await backupNow();
}
export async function noteCloudSolve(solve: Pick<Solve, 'id' | 'status'>, records: { name: string }[]): Promise<void> {
  const every100 = read('cuberplus-cloud-auto-100') === 'true', onPb = read('cuberplus-cloud-auto-pb') === 'true';
  if (solve.status === 'active' || (!every100 && !onPb)) return;
  try {
    const saved = progress();
    if (saved.ignored && !saved.pending.includes(solve.id)) {
      saved.ignored.push(solve.id);
      if (saved.ignored.length >= 100) delete saved.ignored;
    }
    saved.pending = [...new Set([...saved.pending, solve.id])];
    if (onPb && records.some(record => ['Single', 'Ao5', 'Ao12'].includes(record.name))) saved.pbs = [...new Set([...saved.pbs, solve.id])];
    saveProgress(saved); emit();
    await automaticBackup();
  } catch { report(new Error('Your solve was saved, but the automatic backup counter could not be saved.')); }
}
