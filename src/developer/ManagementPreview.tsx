import { useState } from 'react';
import { BackupManager, type BackupManagementApi } from '../cloud/BackupManager';
import type { BackupOverview } from '../cloud/management';
import { SharedOptions, type SharedManagementApi } from '../sharing/SharedOptions';

function createPreview(close: () => void): { backups: BackupManagementApi; shares: SharedManagementApi } {
  const savedAt = new Date().toISOString();
  let data: BackupOverview = { savedAt, bytes: 182400, sessions: [
    { name: 'Daily practice', cloudCount: 124, localCount: 124, latest: savedAt },
    { name: 'OLL drills', cloudCount: 84, localCount: 60, latest: savedAt },
    { name: 'Old phone', cloudCount: 250, localCount: 0, latest: savedAt },
    { name: 'Offline practice', cloudCount: 0, localCount: 17, latest: savedAt },
  ] };
  let files = [
    { id: 'preview-solve', name: `CuberPlus solve ${savedAt}.json`, title: 'Single - 10.345', solveCount: 1 },
    { id: 'preview-average', name: `CuberPlus average ${savedAt}.json`, title: 'Ao1000 - 12.234', solveCount: 1000 },
  ];
  const excluded = new Set<string>();
  const snapshot = () => ({ ...data, sessions: data.sessions.map(session => ({ ...session })) });
  return {
    backups: {
      load: async () => snapshot(),
      remove: async (name, target) => {
        if (target !== 'local') excluded.add(name);
        data.sessions = data.sessions.map(session => session.name === name ? { ...session,
          cloudCount: target === 'local' ? session.cloudCount : 0, localCount: target === 'cloud' ? session.localCount : 0,
        } : session).filter(session => session.cloudCount || session.localCount);
        return snapshot();
      },
      restoreSession: async name => {
        data.sessions = data.sessions.map(session => session.name === name
          ? { ...session, localCount: Math.max(session.cloudCount, session.localCount) } : session);
        return snapshot();
      },
      backup: async () => {
        data = { ...data, savedAt: new Date().toISOString(), sessions: data.sessions.map(session => excluded.has(session.name) ? session
          : { ...session, cloudCount: Math.max(session.cloudCount, session.localCount) }) };
        return true;
      },
      restore: async () => true, failure: () => '', reload: close,
    },
    shares: {
      connect: async () => {}, disconnect: () => {}, configured: () => true,
      list: async () => files.map(file => ({ ...file })),
      remove: async id => { files = files.filter(file => file.id !== id); },
      removeWithSolves: async id => { files = files.filter(file => file.id !== id); },
      clear: async () => { files = []; },
      url: file => `about:blank#${file.id}`,
    },
  };
}
export function ManagementPreview({ kind, close }: { kind: 'backups' | 'shares'; close: () => void }) {
  const [api] = useState(() => createPreview(close));
  return kind === 'backups'
    ? <BackupManager connected busy={false} message="" cloudError={false} simulated api={api.backups} close={close} />
    : <SharedOptions preview={{ api: api.shares, close }} />;
}
