import { decodeCloudBackup, encodeCloudBackup, manageCloud } from './backup';
import { CloudHttpError, readRemote, writeRemote, type Provider } from './providers';
import type { Settings } from './backupSettings';

export type DeletionTarget = 'cloud' | 'local' | 'both';
export type BackupSession = { name: string; cloudCount: number; localCount: number; latest: string };
export type BackupOverview = { savedAt: string | null; bytes: number; sessions: BackupSession[] };
async function overview(provider: Provider): Promise<BackupOverview> {
  const { readSolves } = await import('../../timer/src/Data/storage');
  const [remote, local] = await Promise.all([readRemote(provider), readSolves(100, true)]);
  const backup = remote?.content.size ? await decodeCloudBackup(remote.content) : null;
  const sessions = new Map<string, BackupSession>();
  for (const [source, solves] of [['cloudCount', backup?.solves ?? []], ['localCount', local]] as const) {
    for (const solve of solves) {
      if (solve.status === 'active') continue;
      const session = sessions.get(solve.session) ?? { name: solve.session, cloudCount: 0, localCount: 0, latest: '' };
      session[source]++;
      if (solve.createdAt > session.latest) session.latest = solve.createdAt;
      sessions.set(session.name, session);
    }
  }
  return { savedAt: backup?.savedAt ?? null, bytes: remote?.content.size ?? 0,
    sessions: [...sessions.values()].sort((a, b) => b.latest.localeCompare(a.latest) || a.name.localeCompare(b.name)) };
}
export const loadBackupOverview = (): Promise<BackupOverview> => manageCloud(overview);
function withoutSession(settings: Settings, name: string): Settings {
  const result = { ...settings };
  if (result['timer-sessions']) result['timer-sessions'] = JSON.stringify(
    (JSON.parse(result['timer-sessions']) as string[]).filter(session => session !== name));
  if (result['timer-session-scramblers']) {
    const scramblers = JSON.parse(result['timer-session-scramblers']) as Record<string, string>;
    delete scramblers[name];
    result['timer-session-scramblers'] = JSON.stringify(scramblers);
  }
  if (result['selected-session'] === name) result['selected-session'] = 'Default';
  return result;
}
export function deleteBackupSession(name: string, target: DeletionTarget): Promise<BackupOverview> {
  return manageCloud(async provider => {
    const { readSolves, updateSession, backupData } = await import('../../timer/src/Data/storage');
    const local = await readSolves(100, true), removeLocal = target !== 'cloud';
    if (removeLocal && local.some(solve => solve.status === 'active'))
      throw new Error('Finish or stop your current Timer solve before deleting local sessions.');
    const localIds = local.filter(solve => solve.session === name && solve.status !== 'active').map(solve => solve.id);
    let cloudUpdated = false;
    if (target !== 'local') {
      for (let attempt = 0; attempt < 3; attempt++) {
        const remote = await readRemote(provider);
        const backup: Pick<Awaited<ReturnType<typeof decodeCloudBackup>>, 'solves' | 'settings' | 'deletedSolveIds'> =
          remote?.content.size ? await decodeCloudBackup(remote.content) : { solves: [], settings: {}, deletedSolveIds: [] };
        const deleted = new Set([...backup.deletedSolveIds,
          ...backup.solves.filter(solve => solve.session === name).map(solve => solve.id),
          ...localIds]);
        if (!remote && !deleted.size) break;
        const content = await encodeCloudBackup({
          format: 'cuberplus-cloud-v1', savedAt: new Date().toISOString(),
          timer: backupData(backup.solves.filter(solve => !deleted.has(solve.id))),
          settings: withoutSession(backup.settings, name), deletedSolveIds: [...deleted],
        });
        try { await writeRemote(provider, content, remote); cloudUpdated = true; break; }
        catch (failure) {
          if (failure instanceof CloudHttpError && [409, 412].includes(failure.status) && attempt < 2) continue;
          throw failure;
        }
      }
    }
    if (removeLocal) {
      try {
        await updateSession(localIds, null);
        const keys = ['timer-sessions', 'timer-session-scramblers', 'selected-session'] as const;
        const settings = withoutSession(Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), name);
        for (const key of keys) {
          const value = settings[key];
          if (value !== null && value !== undefined) localStorage.setItem(key, value);
        }
        window.dispatchEvent(new Event('storage'));
      } catch {
        throw new Error(cloudUpdated
          ? 'The cloud session was deleted, but local deletion did not finish. Refresh and try This device only.'
          : 'Local session deletion did not finish. Refresh the list before trying again.');
      }
    }
    return overview(provider);
  });
}
export function restoreBackupSession(name: string): Promise<BackupOverview> {
  return manageCloud(async provider => {
    const { readSolves, saveSolves } = await import('../../timer/src/Data/storage');
    const remote = await readRemote(provider);
    if (!remote) throw new Error('No cloud backup was found.');
    const backup = await decodeCloudBackup(remote.content), selected = backup.solves.filter(solve => solve.session === name);
    if (!selected.length) throw new Error('This session is no longer in the cloud backup. Refresh the list.');
    const local = await readSolves(100, true);
    if (local.some(solve => solve.status === 'active')) throw new Error('Finish or stop your current Timer solve before restoring a session.');
    await saveSolves(selected);
    window.dispatchEvent(new Event('timer-solves-changed'));
    return overview(provider);
  });
}
