import { Router } from 'express';
import { z } from 'zod';
import { AuthedRequest } from '../auth.js';
import { cardSchema } from '../card.js';
import { all, get, nowIso, run } from '../db.js';
import { HttpError } from '../errors.js';

export const contactsRouter = Router();

const toApi = (r: any) => ({
  card: JSON.parse(r.card),
  firstExchangedAt: new Date(r.first_exchanged_at).toISOString(),
  lastExchangedAt: new Date(r.last_exchanged_at).toISOString(),
  exchangeCount: r.exchange_count,
});

contactsRouter.get('/', async (req: AuthedRequest, res) => {
  const rows = all(
    `SELECT card, first_exchanged_at, last_exchanged_at, exchange_count
       FROM contacts WHERE owner_id = ? ORDER BY last_exchanged_at DESC LIMIT 5000`,
    req.userId!,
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
  if (get('SELECT 1 FROM profiles WHERE user_id = ? AND card_id = ?', req.userId!, cardId)) throw new HttpError(400, 'OWN_CARD', 'You cannot save your own card as a contact');

  // ISO-8601 UTC strings of equal format compare correctly as text.
  const iso = at.toISOString();
  const row = get(
    `INSERT INTO contacts (owner_id, card_id, card, first_exchanged_at, last_exchanged_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (owner_id, card_id) DO UPDATE SET
       card = CASE WHEN excluded.last_exchanged_at > contacts.last_exchanged_at THEN excluded.card ELSE contacts.card END,
       exchange_count = contacts.exchange_count + CASE WHEN excluded.last_exchanged_at > contacts.last_exchanged_at THEN 1 ELSE 0 END,
       first_exchanged_at = min(contacts.first_exchanged_at, excluded.first_exchanged_at),
       last_exchanged_at = max(contacts.last_exchanged_at, excluded.last_exchanged_at),
       updated_at = excluded.updated_at
     RETURNING card, first_exchanged_at, last_exchanged_at, exchange_count`,
    req.userId!, cardId, JSON.stringify(card), iso, iso, nowIso(),
  );
  res.json({ contact: toApi(row) });
});

contactsRouter.delete('/:cardId', async (req: AuthedRequest, res) => {
  const cardId = z.string().uuid().parse(req.params.cardId);
  run('DELETE FROM contacts WHERE owner_id = ? AND card_id = ?', req.userId!, cardId);
  res.json({ ok: true });
});
