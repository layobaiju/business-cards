import { get } from './db.js';
import { getSettings } from './settings.js';

/**
 * Whether a user may use the app, and why.
 * - 'free'       billing is switched off for everyone (current launch phase)
 * - 'trial'      billing is on and the user is still inside their free period
 * - 'subscribed' billing is on and the user has an active subscription
 * - 'expired'    billing is on and neither applies
 */
export type AccessStatus = 'free' | 'trial' | 'subscribed' | 'expired';

export interface Entitlement {
  status: AccessStatus;
  hasAccess: boolean;
  billingEnabled: boolean;
  /** End of the free period (ISO), always reported so the app can show it once billing starts. */
  freeUntil: string;
  subscriptionUntil: string | null;
}

export function freeUntil(user: { created_at: string; access_until: string | null }, freeDays = getSettings().freeDays) {
  return user.access_until ?? new Date(new Date(user.created_at).getTime() + freeDays * 86_400_000).toISOString();
}

export function entitlementFor(userId: string): Entitlement {
  const s = getSettings();
  const user = get<{ created_at: string; access_until: string | null }>('SELECT created_at, access_until FROM users WHERE id = ?', userId);
  if (!user) throw new Error('user not found');
  const now = new Date().toISOString();
  const sub = get<{ expires_at: string }>(
    "SELECT expires_at FROM subscriptions WHERE user_id = ? AND status = 'active' AND expires_at > ? ORDER BY expires_at DESC LIMIT 1",
    userId,
    now,
  );
  const fu = freeUntil(user, s.freeDays);
  let status: AccessStatus;
  if (!s.billingEnabled) status = 'free';
  else if (sub) status = 'subscribed';
  else if (fu > now) status = 'trial';
  else status = 'expired';
  return { status, hasAccess: status !== 'expired', billingEnabled: s.billingEnabled, freeUntil: fu, subscriptionUntil: sub?.expires_at ?? null };
}
