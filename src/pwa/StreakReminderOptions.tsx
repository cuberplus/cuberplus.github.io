import { useEffect, useRef, useState } from 'react';
import { InfoTip } from '../../shared/Components/InfoTip';
import { readOption } from '../../shared/display';

type PeriodicRegistration = ServiceWorkerRegistration & {
  periodicSync: { register(tag: string, options: { minInterval: number }): Promise<void>; unregister(tag: string): Promise<void>; getTags(): Promise<string[]> };
};
const tag = 'streak-reminder';
let permissionRequest: Promise<NotificationPermission> | undefined;
export async function configureStreakReminders(registration: ServiceWorkerRegistration, request = false): Promise<boolean> {
  if (request && readOption('streak-reminders') === 'true' && 'periodicSync' in registration &&
      'Notification' in window && Notification.permission === 'default') {
    await (permissionRequest ??= Notification.requestPermission().finally(() => { permissionRequest = undefined; }));
  }
  const enabled = readOption('streak-reminders') === 'true';
  await (await caches.open('cuberplus-preferences')).put('/streak-reminders/enabled', new Response(String(enabled)));
  if (!('periodicSync' in registration)) return false;
  const sync = (registration as PeriodicRegistration).periodicSync;
  if (!enabled || !('Notification' in window) || Notification.permission !== 'granted') { await sync.unregister(tag); return false; }
  const permission = await navigator.permissions.query({ name: 'periodic-background-sync' as PermissionName });
  if (permission.state !== 'granted') return false;
  await sync.register(tag, { minInterval: 60 * 60 * 1000 });
  return (await sync.getTags()).includes(tag);
}
export function StreakReminderOptions() {
  const registrationRef = useRef<ServiceWorkerRegistration>();
  const [enabled, setEnabled] = useState(() => readOption('streak-reminders') === 'true');
  const [status, setStatus] = useState('Install and open CuberPlus as an app in a browser supporting periodic background sync to enable notifications.');
  async function configure(request = false) {
    try {
      const registration = registrationRef.current ?? (request ? undefined : await navigator.serviceWorker?.getRegistration('/'));
      registrationRef.current = registration;
      const active = registration && await configureStreakReminders(registration, request);
      setStatus(active ? '' : 'Install and use the app in a supported browser to allow notifications. If permission was blocked, change it in your browser settings.');
    } catch { setStatus('Background reminders could not be enabled in this browser.'); }
  }
  useEffect(() => {
    void configure();
    void navigator.serviceWorker?.ready?.then(registration => { registrationRef.current = registration; void configure(); }).catch(() => {});
  }, []);
  return <div>
    <div className="d-flex align-items-center gap-2"><label className="form-check mb-0" htmlFor="streak-reminders"><input id="streak-reminders" type="checkbox" className="form-check-input" checked={enabled} onChange={event => {
      const value = event.target.checked;
      try { localStorage.setItem('streak-reminders', String(value)); setEnabled(value); void configure(value); }
      catch { setStatus('This browser could not save the reminder preference.'); }
    }} />Daily streak reminders</label><InfoTip>Off by default. Allow notifications for one reminder after 6 PM if a streak is at risk. Delivery depends on your browser; closed-app checks need a supported installed app. Turn off to stop reminders.</InfoTip></div>
    {enabled && status && <p className="small mt-2 mb-0" role="status">{status}</p>}
  </div>;
}
