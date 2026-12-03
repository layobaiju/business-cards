import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { migrate } from '../src/migrate.js';
import { pool } from '../src/db.js';

// Integration tests against a real PostgreSQL (TEST_DATABASE_URL). The database is reset first.
const app = createApp();
let ip = 0;
// Each test client gets its own IP so the per-IP auth rate limit doesn't interfere.
const agent = () => {
  const x = `10.0.${Math.floor(++ip / 250)}.${ip % 250}`;
  return {
    post: (u: string) => request(app).post(u).set('X-Forwarded-For', x),
    get: (u: string) => request(app).get(u).set('X-Forwarded-For', x),
    put: (u: string) => request(app).put(u).set('X-Forwarded-For', x),
    delete: (u: string) => request(app).delete(u).set('X-Forwarded-For', x),
  };
};

const aliceCard = { cardId: '11111111-1111-4111-8111-111111111111', fullName: 'Alice Example', email: 'alice@example.com' };
const bobCard = { cardId: '22222222-2222-4222-8222-222222222222', fullName: 'Bob Example', phone: '+1 555 0100' };

async function register(email: string) {
  const res = await agent().post('/api/v1/auth/register').send({ email, password: 'correct horse battery' });
  expect(res.status).toBe(201);
  return res.body as { accessToken: string; refreshToken: string; user: { id: string } };
}

beforeAll(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(() => undefined);
});
afterAll(async () => {
  await pool.end();
});

describe('auth', () => {
  it('registers, rejects duplicate emails case-insensitively, and logs in', async () => {
    await register('Dup@Example.com');
    const dup = await agent().post('/api/v1/auth/register').send({ email: 'dup@example.com', password: 'correct horse battery' });
    expect(dup.status).toBe(409);
    const bad = await agent().post('/api/v1/auth/login').send({ email: 'dup@example.com', password: 'wrong password!' });
    expect(bad.status).toBe(401);
    const ok = await agent().post('/api/v1/auth/login').send({ email: 'DUP@example.com', password: 'correct horse battery' });
    expect(ok.status).toBe(200);
    expect(ok.body.accessToken).toBeTruthy();
  });

  it('rejects weak passwords and invalid input', async () => {
    expect((await agent().post('/api/v1/auth/register').send({ email: 'x@example.com', password: 'short' })).status).toBe(400);
    expect((await agent().post('/api/v1/auth/register').send({ email: 'nope', password: 'long enough pw' })).status).toBe(400);
  });

  it('requires a valid bearer token', async () => {
    expect((await agent().get('/api/v1/me/profile')).status).toBe(401);
    expect((await agent().get('/api/v1/me/profile').set('Authorization', 'Bearer garbage')).status).toBe(401);
  });

  it('rotates refresh tokens and revokes everything on reuse', async () => {
    const t = await register('rotate@example.com');
    const r1 = await agent().post('/api/v1/auth/refresh').send({ refreshToken: t.refreshToken });
    expect(r1.status).toBe(200);
    const reuse = await agent().post('/api/v1/auth/refresh').send({ refreshToken: t.refreshToken });
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('TOKEN_REUSED');
    // the token issued in r1 was revoked by the reuse detection too
    const r2 = await agent().post('/api/v1/auth/refresh').send({ refreshToken: r1.body.refreshToken });
    expect(r2.status).toBe(401);
  });

  it('rate limits auth endpoints per IP', async () => {
    const a = agent();
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await a.post('/api/v1/auth/login').send({ email: 'rl@example.com', password: 'whatever123' })).status;
    expect(last).toBe(429);
  });
});

describe('profile & sharing', () => {
  it('stores the profile, keeps cardId immutable and unique across accounts', async () => {
    const a = await register('alice@example.com');
    const b = await register('bob@example.com');
    const auth = (t: { accessToken: string }) => ({ Authorization: `Bearer ${t.accessToken}` });

    expect((await agent().get('/api/v1/me/profile').set(auth(a))).body).toEqual({ profile: null });
    expect((await agent().put('/api/v1/me/profile').set(auth(a)).send({ profile: aliceCard })).status).toBe(200);
    expect((await agent().get('/api/v1/me/profile').set(auth(a))).body.profile).toEqual(aliceCard);

    const changed = await agent().put('/api/v1/me/profile').set(auth(a)).send({ profile: { ...aliceCard, cardId: bobCard.cardId } });
    expect(changed.body.error.code).toBe('CARD_ID_IMMUTABLE');
    const stolen = await agent().put('/api/v1/me/profile').set(auth(b)).send({ profile: { ...bobCard, cardId: aliceCard.cardId } });
    expect(stolen.body.error.code).toBe('CARD_ID_TAKEN');

    const invalid = await agent().put('/api/v1/me/profile').set(auth(a)).send({ profile: { ...aliceCard, linkedin: 'https://evil.com' } });
    expect(invalid.status).toBe(400);
  });

  it('stores sharing preferences', async () => {
    const t = await register('prefs@example.com');
    const sharing = { photo: true, phone: false, email: true, company: true, jobTitle: true, businessWebsite: true, personalWebsite: false, linkedin: true, instagram: false, bio: false };
    const put = await agent().put('/api/v1/me/sharing').set('Authorization', `Bearer ${t.accessToken}`).send({ sharing });
    expect(put.status).toBe(200);
    const get = await agent().get('/api/v1/me/sharing').set('Authorization', `Bearer ${t.accessToken}`);
    expect(get.body.sharing).toEqual(sharing);
  });
});

describe('contacts sync', () => {
  it('upserts idempotently by cardId and isolates users', async () => {
    const a = await register('sync-a@example.com');
    const c = await register('sync-c@example.com');
    const h = { Authorization: `Bearer ${a.accessToken}` };
    const url = `/api/v1/contacts/${bobCard.cardId}`;

    const first = await agent().put(url).set(h).send({ card: bobCard, exchangedAt: '2026-01-01T10:00:00.000Z' });
    expect(first.status).toBe(200);
    expect(first.body.contact.exchangeCount).toBe(1);

    // Re-sync of the same exchange: no duplicate, no count bump.
    const again = await agent().put(url).set(h).send({ card: bobCard, exchangedAt: '2026-01-01T10:00:00.000Z' });
    expect(again.body.contact.exchangeCount).toBe(1);

    // A newer exchange updates the card and bumps the count.
    const newer = await agent().put(url).set(h).send({ card: { ...bobCard, fullName: 'Robert Example' }, exchangedAt: '2026-02-01T10:00:00.000Z' });
    expect(newer.body.contact).toMatchObject({ exchangeCount: 2, card: { fullName: 'Robert Example' }, firstExchangedAt: '2026-01-01T10:00:00.000Z' });

    const list = await agent().get('/api/v1/contacts').set(h);
    expect(list.body.contacts).toHaveLength(1);

    // Another user can't see them.
    const other = await agent().get('/api/v1/contacts').set('Authorization', `Bearer ${c.accessToken}`);
    expect(other.body.contacts).toHaveLength(0);

    expect((await agent().delete(url).set(h)).status).toBe(200);
    expect((await agent().get('/api/v1/contacts').set(h)).body.contacts).toHaveLength(0);
  });

  it('validates contacts', async () => {
    const a = await register('val@example.com');
    const h = { Authorization: `Bearer ${a.accessToken}` };
    const mismatch = await agent().put(`/api/v1/contacts/${aliceCard.cardId}`).set(h).send({ card: bobCard, exchangedAt: '2026-01-01T00:00:00Z' });
    expect(mismatch.body.error.code).toBe('CARD_ID_MISMATCH');
    const future = await agent().put(`/api/v1/contacts/${bobCard.cardId}`).set(h).send({ card: bobCard, exchangedAt: '2999-01-01T00:00:00Z' });
    expect(future.body.error.code).toBe('FUTURE_TIMESTAMP');
    const extra = await agent().put(`/api/v1/contacts/${bobCard.cardId}`).set(h).send({ card: { ...bobCard, admin: true }, exchangedAt: '2026-01-01T00:00:00Z' });
    expect(extra.status).toBe(400);
  });
});
