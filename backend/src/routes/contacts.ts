import { Router } from 'express';
import { z } from 'zod';
import { AuthedRequest } from '../auth.js';
import { cardSchema } from '../card.js';
import { query } from '../db.js';
import { HttpError } from '../errors.js';

export const contactsRouter = Router();

const toApi = (r: any) => ({
  card: r.card,
  firstExchangedAt: new Date(r.first_exchanged_at).toISOString(),
  lastExchangedAt: new Date(r.last_exchanged_at).toISOString(),
  exchangeCount: r.exchange_count,
});

contactsRouter.get('/', async (req: AuthedRequest, res) => {
  const { rows } = await query(
    `SELECT card, first_exchanged_at, last_exchanged_at, exchange_count
       FROM contacts WHERE owner_id = $1 ORDER BY last_exchanged_at DESC LIMIT 5000`,
    [req.userId],
  );
  res.json({ contacts: rows.map(toApi) });
});

const putBody = z.object({ card: cardSchema, exchangedAt: z.string().datetime() });

/**
 * Idempotent upsert keyed by (owner, cardId): re-syncing never duplicates a contact, and the
 * exchange counter only increases when a newer exchange timestamp is reported.
 */
contactsRouter.put('/:cardId', async (req: AuthedRequest, res) => {
  const cardId = z.string().uuid().parse(req.params.cardId);
  const { card, exchangedAt } = putBody.parse(req.body);
  if (card.cardId !== cardId) throw new HttpError(400, 'CARD_ID_MISMATCH', 'URL and body cardId differ');
  const at = new Date(exchangedAt);
  if (at.getTime() > Date.now() + 5 * 60_000) throw new HttpError(400, 'FUTURE_TIMESTAMP', 'exchangedAt is in the future');
  const own = await query('SELECT 1 FROM profiles WHERE user_id = $1 AND card_id = $2', [req.userId, cardId]);
  if (own.rowCount) throw new HttpError(400, 'OWN_CARD', 'You cannot save your own card as a contact');

  const { rows } = await query(
    `INSERT INTO contacts (owner_id, card_id, card, first_exchanged_at, last_exchanged_at)
     VALUES ($1, $2, $3, $4, $4)
     ON CONFLICT (owner_id, card_id) DO UPDATE SET
       card = CASE WHEN EXCLUDED.last_exchanged_at > contacts.last_exchanged_at THEN EXCLUDED.card ELSE contacts.card END,
       exchange_count = contacts.exchange_count + CASE WHEN EXCLUDED.last_exchanged_at > contacts.last_exchanged_at THEN 1 ELSE 0 END,
       first_exchanged_at = LEAST(contacts.first_exchanged_at, EXCLUDED.first_exchanged_at),
       last_exchanged_at = GREATEST(contacts.last_exchanged_at, EXCLUDED.last_exchanged_at),
       updated_at = now()
     RETURNING card, first_exchanged_at, last_exchanged_at, exchange_count`,
    [req.userId, cardId, card, at],
  );
  res.json({ contact: toApi(rows[0]) });
});

contactsRouter.delete('/:cardId', async (req: AuthedRequest, res) => {
  const cardId = z.string().uuid().parse(req.params.cardId);
  await query('DELETE FROM contacts WHERE owner_id = $1 AND card_id = $2', [req.userId, cardId]);
  res.json({ ok: true });
});
