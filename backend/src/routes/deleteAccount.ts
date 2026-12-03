import { Router } from 'express';
import { z } from 'zod';
import { AuthedRequest } from '../auth.js';
import { get, nowIso, run, tx } from '../db.js';
import { HttpError } from '../errors.js';

/** Reasons offered in the app's short "why are you leaving?" question. */
export const DELETION_REASONS = {
  not_useful: "I don't need it anymore",
  exchange_problems: "Exchanging cards didn't work well",
  hard_to_use: 'The app is hard to use',
  privacy: 'Privacy concerns',
  other_app: "I'm using a different app",
  testing: 'I was just trying it out',
  other: 'Other',
} as const;

export const deleteAccountRouter = Router();

/** "ra***@gmail.com": enough to recognise a pattern in the admin panel, not to identify the person. */
export function maskEmail(email: string) {
  const [user, domain] = email.split('@');
  return `${user.slice(0, 2)}***@${domain ?? ''}`;
}

/**
 * Deletes the account and everything stored for it on the server: login, card, sharing settings,
 * backed-up contacts, public link, subscriptions and sessions. Installs and bug reports are kept
 * without the link to the person. The feedback answer is recorded for the admin panel.
 */
deleteAccountRouter.delete('/', (req: AuthedRequest, res) => {
  const b = z
    .object({
      reason: z.enum(Object.keys(DELETION_REASONS) as [keyof typeof DELETION_REASONS, ...(keyof typeof DELETION_REASONS)[]]),
      comment: z.string().trim().max(500).optional(),
      platform: z.string().max(20).optional(),
      appVersion: z.string().max(40).optional(),
    })
    .parse(req.body ?? {});
  const id = req.userId!;
  const u = get<{ email: string; created_at: string; created_by: string }>('SELECT email, created_at, created_by FROM users WHERE id = ?', id);
  if (!u) throw new HttpError(404, 'NOT_FOUND', 'Account not found');
  const contacts = get<{ n: number }>('SELECT count(*) n FROM contacts WHERE owner_id = ?', id)!.n;
  tx(() => {
    run(
      `INSERT INTO account_deletions (deleted_at, reason, comment, email_masked, signed_up_at, account_age_days, contacts_count, created_by, platform, app_version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      nowIso(), b.reason, b.comment || null, maskEmail(u.email), u.created_at,
      Math.floor((Date.now() - Date.parse(u.created_at)) / 86_400_000), contacts, u.created_by, b.platform ?? null, b.appVersion ?? null,
    );
    run('UPDATE error_events SET user_id = NULL WHERE user_id = ?', id);
    // Cascades to profiles, sharing_prefs, contacts, refresh_tokens, subscriptions; installs keep no user.
    run('DELETE FROM users WHERE id = ?', id);
  });
  res.json({ ok: true });
});
