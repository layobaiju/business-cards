import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { hash, verify } from '@node-rs/argon2';
import { config } from './config.js';
import { get, nowIso, run, tx } from './db.js';
import { HttpError } from './errors.js';

export interface AuthedRequest extends Request {
  userId?: string;
}

export const hashPassword = (pw: string) => hash(pw, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
export const verifyPassword = (h: string, pw: string) => verify(h, pw).catch(() => false);

// Used to keep login timing similar whether or not the email exists.
let dummyHash: Promise<string> | undefined;
export const getDummyHash = () => (dummyHash ??= hashPassword(randomBytes(16).toString('hex')));

function signAccess(userId: string) {
  return jwt.sign({ typ: 'access' }, config.jwtSecret, {
    subject: userId,
    expiresIn: config.accessTokenTtlSec,
    algorithm: 'HS256',
  });
}

const sha256 = (s: string) => createHash('sha256').update(s).digest();

export function issueTokens(user: { id: string; email: string; name?: string | null; phone?: string | null }) {
  const refreshToken = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + config.refreshTokenTtlDays * 86_400_000).toISOString();
  run(
    'INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
    randomUUID(), user.id, sha256(refreshToken), expires, nowIso(),
  );
  run('UPDATE users SET last_seen_at = ? WHERE id = ?', nowIso(), user.id);
  return { accessToken: signAccess(user.id), refreshToken, user: { id: user.id, email: user.email, name: user.name ?? null, phone: user.phone ?? null } };
}

/** Rotates a refresh token. Presenting an already-used token revokes every session of that user. */
export function rotateRefreshToken(refreshToken: string) {
  // Decide inside one write transaction; throw only after it has committed.
  const outcome = tx(() => {
    const row = get<{ id: string; user_id: string; expires_at: string; revoked_at: string | null; email: string; name: string | null; phone: string | null }>(
      `SELECT rt.id, rt.user_id, rt.expires_at, rt.revoked_at, u.email, u.name, u.phone
         FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id
        WHERE rt.token_hash = ?`,
      sha256(refreshToken),
    );
    if (!row) return { error: new HttpError(401, 'INVALID_TOKEN', 'Invalid refresh token') };
    if (row.revoked_at) {
      run('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', nowIso(), row.user_id);
      return { error: new HttpError(401, 'TOKEN_REUSED', 'Refresh token reuse detected; please sign in again') };
    }
    if (new Date(row.expires_at) < new Date()) return { error: new HttpError(401, 'TOKEN_EXPIRED', 'Refresh token expired') };
    run('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?', nowIso(), row.id);
    if (get('SELECT 1 FROM users WHERE id = ? AND disabled_at IS NOT NULL', row.user_id)) {
      return { error: new HttpError(403, 'ACCOUNT_DISABLED', 'This account has been disabled') };
    }
    return { tokens: issueTokens({ id: row.user_id, email: row.email, name: row.name, phone: row.phone }) };
  });
  if (outcome.error) throw outcome.error;
  return outcome.tokens!;
}

export function revokeRefreshToken(refreshToken: string) {
  run('UPDATE refresh_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL', nowIso(), sha256(refreshToken));
}

/** Returns the user id from a valid access token, or undefined. */
export function userIdFromHeader(header: string | undefined): string | undefined {
  const m = /^Bearer (.+)$/.exec(header ?? '');
  if (!m) return undefined;
  try {
    const payload = jwt.verify(m[1], config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload;
    if (payload.typ !== 'access' || typeof payload.sub !== 'string') return undefined;
    return payload.sub;
  } catch {
    return undefined;
  }
}

const LAST_SEEN_EVERY_MS = 5 * 60_000;

export function requireAuth(req: AuthedRequest, _res: Response, next: NextFunction) {
  if (!/^Bearer /.test(req.headers.authorization ?? '')) return next(new HttpError(401, 'UNAUTHENTICATED', 'Missing bearer token'));
  const userId = userIdFromHeader(req.headers.authorization);
  if (!userId) return next(new HttpError(401, 'UNAUTHENTICATED', 'Invalid or expired access token'));
  const u = get<{ disabled_at: string | null; last_seen_at: string | null }>('SELECT disabled_at, last_seen_at FROM users WHERE id = ?', userId);
  if (!u) return next(new HttpError(401, 'UNAUTHENTICATED', 'Account not found'));
  if (u.disabled_at) return next(new HttpError(403, 'ACCOUNT_DISABLED', 'This account has been disabled'));
  if (!u.last_seen_at || Date.now() - Date.parse(u.last_seen_at) > LAST_SEEN_EVERY_MS) {
    run('UPDATE users SET last_seen_at = ? WHERE id = ?', nowIso(), userId);
  }
  req.userId = userId;
  next();
}

export function assertNotDisabled(userId: string) {
  const u = get<{ disabled_at: string | null }>('SELECT disabled_at FROM users WHERE id = ?', userId);
  if (u?.disabled_at) throw new HttpError(403, 'ACCOUNT_DISABLED', 'This account has been disabled');
}
