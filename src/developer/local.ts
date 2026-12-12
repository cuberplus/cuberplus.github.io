export const isLocalHost = (hostname = location.hostname) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
export const simulationKey = 'cuberplus-developer-simulated-cube';
export const developerChanged = 'cuberplus-developer-options-changed';
export const jsonBackupKey = 'cuberplus-developer-json-backup';
const enabled = (key: string) => {
  try { return isLocalHost() && sessionStorage.getItem(key) === 'true'; }
  catch { return false; }
};
export const simulationEnabled = () => enabled(simulationKey);
export const jsonBackupEnabled = () => enabled(jsonBackupKey);
