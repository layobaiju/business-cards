import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { assertNotDisabled, getDummyHash, issueTokens, revokeRefreshToken, rotateRefreshToken, verifyPassword } from '../auth.js';
import { verifyGoogleIdToken } from '../google.js';
import { createUser, emailSchema, nameSchema, normalizePhone, phoneSchema } from '../accounts.js';
import { randomUUID } from 'node:crypto';
import { get, nowIso, run } from '../db.js';
import { HttpError } from '../errors.js';

export const authRouter = Router();

const authLimiter = rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false });

const registerBody = z.object({
  name: nameSchema,
  email: emailSchema,
  phone: phoneSchema,
  password: z.string().min(1).max(200),
});

authRouter.post('/register', authLimiter, async (req, res) => {
  const b = registerBody.parse(req.body);
  const user = await createUser({ ...b, createdBy: 'self' });
  res.status(201).json(issueTokens(user));
});

/** Sign in with email OR phone number + password ("email" is accepted as an alias of "login"). */
const loginBody = z
  .object({ login: z.string().trim().max(254).optional(), email: z.string().trim().max(254).optional(), password: z.string().min(1).max(200) })
  .refine((b) => !!(b.login || b.email), { message: 'Enter your email or phone number', path: ['login'] });

authRouter.post('/login', authLimiter, async (req, res) => {
  const b = loginBody.parse(req.body);
  const id = (b.login || b.email)!;
  type Row = { id: string; email: string; name: string | null; phone: string | null; password_hash: string };
  const cols = 'SELECT id, email, name, phone, password_hash FROM users';
  let user: Row | undefined;
  if (id.includes('@')) user = get<Row>(`${cols} WHERE lower(email) = ?`, id.toLowerCase());
  else {
    const phone = normalizePhone(id);
    user = phone ? get<Row>(`${cols} WHERE phone = ?`, phone) : undefined;
  }
  // Same work whether or not the account exists, so response time doesn't reveal it.
  const ok = await verifyPassword(user?.password_hash || (await getDummyHash()), b.password);
  if (!user || !user.password_hash || !ok) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Incorrect email/phone or password');
  assertNotDisabled(user.id);
  res.json(issueTokens(user));
});

/**
 * Google sign-in: the app sends the ID token from Google Sign-In. Creates the account on first
 * use; an existing email/password account with the same (Google-verified) email is linked.
 */
authRouter.post('/google', authLimiter, async (req, res) => {
  const { idToken } = z.object({ idToken: z.string().min(20).max(4096) }).parse(req.body);
  const g = await verifyGoogleIdToken(idToken);
  type Row = { id: string; email: string; name: string | null };
  let user = get<Row>('SELECT id, email, name FROM users WHERE google_sub = ?', g.sub);
  let status = 200;
  if (!user) {
    const byEmail = get<Row>('SELECT id, email, name FROM users WHERE lower(email) = ?', g.email);
    if (byEmail) {
      run('UPDATE users SET google_sub = ?, name = coalesce(name, ?), picture = ? WHERE id = ?', g.sub, g.name ?? null, g.picture ?? null, byEmail.id);
      user = { ...byEmail, name: byEmail.name ?? g.name ?? null };
    } else {
      const id = randomUUID();
      run(
        `INSERT INTO users (id, email, password_hash, created_at, name, google_sub, picture, auth_provider)
         VALUES (?, ?, '', ?, ?, ?, ?, 'google')`,
        id, g.email, nowIso(), g.name ?? null, g.sub, g.picture ?? null,
      );
      user = { id, email: g.email, name: g.name ?? null };
      status = 201;
    }
  } else {
    run('UPDATE users SET name = coalesce(?, name), picture = coalesce(?, picture) WHERE id = ?', g.name ?? null, g.picture ?? null, user.id);
  }
  assertNotDisabled(user.id);
  res.status(status).json(issueTokens(user));
});

const refreshBody = z.object({ refreshToken: z.string().min(20).max(200) });

authRouter.post('/refresh', authLimiter, async (req, res) => {
  const { refreshToken } = refreshBody.parse(req.body);
  res.json(rotateRefreshToken(refreshToken));
});

authRouter.post('/logout', async (req, res) => {
  const { refreshToken } = refreshBody.parse(req.body);
  revokeRefreshToken(refreshToken);
  res.json({ ok: true });
});
