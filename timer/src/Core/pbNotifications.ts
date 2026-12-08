export const PB_CATEGORIES = ['Single', 'Ao5', 'Ao12', 'Ao100', 'Ao1000'] as const;
export const PB_NOTIFICATION_SETTINGS = 'timer-pb-notifications';
export type PbNotificationMode = 'on' | 'daily' | 'off';
export type PbNotifications = Record<typeof PB_CATEGORIES[number], PbNotificationMode>;
export const defaultPbNotifications: PbNotifications = { Single: 'on', Ao5: 'on', Ao12: 'on', Ao100: 'daily', Ao1000: 'daily' };

export function readPbNotifications(): PbNotifications {
  const settings = { ...defaultPbNotifications };
  try {
    if (localStorage.getItem('timer-show-every-long-pb') === 'true') settings.Ao100 = settings.Ao1000 = 'on';
    const saved = JSON.parse(localStorage.getItem(PB_NOTIFICATION_SETTINGS) ?? 'null') as Partial<PbNotifications> | null;
    if (saved && typeof saved === 'object') {
      for (const name of PB_CATEGORIES) {
        const mode = saved[name];
        if (mode === 'on' || mode === 'daily' || mode === 'off') settings[name] = mode;
      }
    }
  } catch { /* Defaults also work when browser storage is unavailable. */ }
  return settings;
}
