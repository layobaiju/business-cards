import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { getDummyHash, hashPassword, issueTokens, revokeRefreshToken, rotateRefreshToken, verifyPassword } from '../auth.js';
import { randomUUID } from 'node:crypto';
import { get, nowIso, run } from '../db.js';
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
  const id = randomUUID();
  const { changes } = run(
    'INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
    id, email, passwordHash, nowIso(),
  );
  if (!changes) throw new HttpError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
  res.status(201).json(issueTokens({ id, email }));
});

authRouter.post('/login', authLimiter, async (req, res) => {
  const { email, password } = credentials.parse(req.body);
  const user = get<{ id: string; email: string; password_hash: string }>(
    'SELECT id, email, password_hash FROM users WHERE lower(email) = ?',
    email,
  );
  const ok = await verifyPassword(user?.password_hash ?? (await getDummyHash()), password);
  if (!user || !ok) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password');
  res.json(issueTokens(user));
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
