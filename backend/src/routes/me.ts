import { Router } from 'express';
import { z } from 'zod';
import { AuthedRequest } from '../auth.js';
import { cardSchema, sharingSchema } from '../card.js';
import { randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { get, nowIso, run } from '../db.js';
import { entitlementFor } from '../entitlement.js';
import { HttpError } from '../errors.js';

export const meRouter = Router();

meRouter.get('/profile', async (req: AuthedRequest, res) => {
  const row = get<{ card: string }>('SELECT card FROM profiles WHERE user_id = ?', req.userId!);
  res.json({ profile: row ? JSON.parse(row.card) : null });
});

meRouter.put('/profile', async (req: AuthedRequest, res) => {
  const { profile } = z.object({ profile: cardSchema }).parse(req.body);
  const existing = get<{ card_id: string }>('SELECT card_id FROM profiles WHERE user_id = ?', req.userId!);
  // A card id is permanent for its owner: it is how other people's contact lists de-duplicate you.
  if (existing && existing.card_id !== profile.cardId) {
    throw new HttpError(409, 'CARD_ID_IMMUTABLE', 'cardId cannot change');
  }
  try {
    run(
      `INSERT INTO profiles (user_id, card_id, card, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET card = excluded.card, updated_at = excluded.updated_at`,
      req.userId!, profile.cardId, JSON.stringify(profile), nowIso(),
    );
  } catch (e: any) {
    if (e?.errcode === 2067 /* SQLITE_CONSTRAINT_UNIQUE */) throw new HttpError(409, 'CARD_ID_TAKEN', 'cardId belongs to another account');
    throw e;
  }
  res.json({ profile });
});

meRouter.get('/sharing', async (req: AuthedRequest, res) => {
  const row = get<{ prefs: string }>('SELECT prefs FROM sharing_prefs WHERE user_id = ?', req.userId!);
  res.json({ sharing: row ? JSON.parse(row.prefs) : null });
});

meRouter.put('/sharing', async (req: AuthedRequest, res) => {
  const { sharing } = z.object({ sharing: sharingSchema }).parse(req.body);
  run(
    `INSERT INTO sharing_prefs (user_id, prefs, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET prefs = excluded.prefs, updated_at = excluded.updated_at`,
    req.userId!, JSON.stringify(sharing), nowIso(),
  );
  res.json({ sharing });
});

/** Can this user use the app right now (free launch phase, free period, or subscription)? */
meRouter.get('/entitlement', (req: AuthedRequest, res) => {
  res.json({ entitlement: entitlementFor(req.userId!) });
});

const publicUrl = (slug: string) => `${config.publicBaseUrl}/c/${slug}`;

/** Public web link to the user's card, so people without the app can view and save it. */
meRouter.get('/public-card', (req: AuthedRequest, res) => {
  const row = get<{ public_slug: string | null; public_enabled: number; public_fields: string | null }>(
    'SELECT public_slug, public_enabled, public_fields FROM profiles WHERE user_id = ?',
    req.userId!,
  );
  res.json({
    publicCard: {
      enabled: !!row?.public_enabled,
      url: row?.public_enabled && row.public_slug ? publicUrl(row.public_slug) : null,
      fields: row?.public_fields ? JSON.parse(row.public_fields) : null,
    },
  });
});

meRouter.put('/public-card', (req: AuthedRequest, res) => {
  const { enabled, fields, newLink } = z
    .object({ enabled: z.boolean(), fields: sharingSchema, newLink: z.boolean().optional() })
    .parse(req.body);
  const row = get<{ public_slug: string | null }>('SELECT public_slug FROM profiles WHERE user_id = ?', req.userId!);
  if (!row) throw new HttpError(409, 'NO_PROFILE', 'Save your card first');
  // Unguessable link; "newLink" lets the user invalidate a link they shared before.
  const slug = !row.public_slug || newLink ? randomBytes(9).toString('base64url') : row.public_slug;
  run(
    'UPDATE profiles SET public_slug = ?, public_enabled = ?, public_fields = ?, updated_at = ? WHERE user_id = ?',
    slug, enabled ? 1 : 0, JSON.stringify(fields), nowIso(), req.userId!,
  );
  res.json({ publicCard: { enabled, url: enabled ? publicUrl(slug) : null, fields } });
});
