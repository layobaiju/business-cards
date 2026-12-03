import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { getDummyHash, hashPassword, issueTokens, revokeRefreshToken, rotateRefreshToken, verifyPassword } from '../auth.js';
import { query } from '../db.js';
import { HttpError } from '../errors.js';

export const authRouter = Router();

const authLimiter = rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false });

const credentials = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(200),
});

authRouter.post('/register', authLimiter, async (req, res) => {
  const { email, password } = credentials.parse(req.body);
  if (password.length < 10) throw new HttpError(400, 'WEAK_PASSWORD', 'Password must be at least 10 characters');
  const passwordHash = await hashPassword(password);
  const { rows } = await query<{ id: string; email: string }>(
    `INSERT INTO users (email, password_hash) VALUES ($1, $2)
     ON CONFLICT ((lower(email))) DO NOTHING RETURNING id, email`,
    [email, passwordHash],
  );
  if (!rows[0]) throw new HttpError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
  res.status(201).json(await issueTokens(rows[0]));
});

authRouter.post('/login', authLimiter, async (req, res) => {
  const { email, password } = credentials.parse(req.body);
  const { rows } = await query<{ id: string; email: string; password_hash: string }>(
    'SELECT id, email, password_hash FROM users WHERE lower(email) = $1',
    [email],
  );
  const user = rows[0];
  const ok = await verifyPassword(user?.password_hash ?? (await getDummyHash()), password);
  if (!user || !ok) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password');
  res.json(await issueTokens(user));
});

const refreshBody = z.object({ refreshToken: z.string().min(20).max(200) });

authRouter.post('/refresh', authLimiter, async (req, res) => {
  const { refreshToken } = refreshBody.parse(req.body);
  res.json(await rotateRefreshToken(refreshToken));
});

authRouter.post('/logout', async (req, res) => {
  const { refreshToken } = refreshBody.parse(req.body);
  await revokeRefreshToken(refreshToken);
  res.json({ ok: true });
});
