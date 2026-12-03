import { Router } from 'express';
import { z } from 'zod';
import { AuthedRequest } from '../auth.js';
import { cardSchema, sharingSchema } from '../card.js';
import { get, nowIso, run } from '../db.js';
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
