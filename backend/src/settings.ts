import { all, run } from './db.js';

export interface AppSettings {
  /** false: everyone uses the app for free. true: access needs a free period or a subscription. */
  billingEnabled: boolean;
  /** Length of each new user's free period, counted from sign-up. */
  freeDays: number;
}

export function getSettings(): AppSettings {
  const m = new Map(all<{ key: string; value: string }>('SELECT key, value FROM app_settings').map((r) => [r.key, r.value]));
  return { billingEnabled: m.get('billing_enabled') === '1', freeDays: Number(m.get('free_days') ?? 365) };
}

export function saveSettings(s: AppSettings) {
  const put = 'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value';
  run(put, 'billing_enabled', s.billingEnabled ? '1' : '0');
  run(put, 'free_days', String(s.freeDays));
}
