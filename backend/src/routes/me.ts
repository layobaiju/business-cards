import { Router } from 'express';
import { z } from 'zod';
import { AuthedRequest } from '../auth.js';
import { cardSchema, sharingSchema } from '../card.js';
import { query } from '../db.js';
import { HttpError } from '../errors.js';

export const meRouter = Router();

meRouter.get('/profile', async (req: AuthedRequest, res) => {
  const { rows } = await query('SELECT card FROM profiles WHERE user_id = $1', [req.userId]);
  res.json({ profile: rows[0]?.card ?? null });
});

meRouter.put('/profile', async (req: AuthedRequest, res) => {
  const { profile } = z.object({ profile: cardSchema }).parse(req.body);
  const existing = await query<{ card_id: string }>('SELECT card_id FROM profiles WHERE user_id = $1', [req.userId]);
  // A card id is permanent for its owner: it is how other people's contact lists de-duplicate you.
  if (existing.rows[0] && existing.rows[0].card_id !== profile.cardId) {
    throw new HttpError(409, 'CARD_ID_IMMUTABLE', 'cardId cannot change');
  }
  try {
    await query(
      `INSERT INTO profiles (user_id, card_id, card) VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET card = EXCLUDED.card, updated_at = now()`,
      [req.userId, profile.cardId, profile],
    );
  } catch (e: any) {
    if (e?.code === '23505') throw new HttpError(409, 'CARD_ID_TAKEN', 'cardId belongs to another account');
    throw e;
  }
  res.json({ profile });
});

meRouter.get('/sharing', async (req: AuthedRequest, res) => {
  const { rows } = await query('SELECT prefs FROM sharing_prefs WHERE user_id = $1', [req.userId]);
  res.json({ sharing: rows[0]?.prefs ?? null });
});

meRouter.put('/sharing', async (req: AuthedRequest, res) => {
  const { sharing } = z.object({ sharing: sharingSchema }).parse(req.body);
  await query(
    `INSERT INTO sharing_prefs (user_id, prefs) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET prefs = EXCLUDED.prefs, updated_at = now()`,
    [req.userId, sharing],
  );
  res.json({ sharing });
});
