import { createHash, randomBytes } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { hash, verify } from '@node-rs/argon2';
import { config } from './config.js';
import { pool, query } from './db.js';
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

export async function issueTokens(user: { id: string; email: string }) {
  const refreshToken = randomBytes(32).toString('base64url');
  await query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, now() + ($3 || ' days')::interval)`,
    [user.id, sha256(refreshToken), String(config.refreshTokenTtlDays)],
  );
  return { accessToken: signAccess(user.id), refreshToken, user: { id: user.id, email: user.email } };
}

/** Rotates a refresh token. Presenting an already-used token revokes every session of that user. */
export async function rotateRefreshToken(refreshToken: string) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT rt.id, rt.user_id, rt.expires_at, rt.revoked_at, u.email
         FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id
        WHERE rt.token_hash = $1 FOR UPDATE`,
      [sha256(refreshToken)],
    );
    const row = rows[0];
    if (!row) throw new HttpError(401, 'INVALID_TOKEN', 'Invalid refresh token');
    if (row.revoked_at) {
      await client.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [row.user_id]);
      await client.query('COMMIT');
      throw new HttpError(401, 'TOKEN_REUSED', 'Refresh token reuse detected; please sign in again');
    }
    if (new Date(row.expires_at) < new Date()) throw new HttpError(401, 'TOKEN_EXPIRED', 'Refresh token expired');
    await client.query('UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1', [row.id]);
    await client.query('COMMIT');
    return issueTokens({ id: row.user_id, email: row.email });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

export async function revokeRefreshToken(refreshToken: string) {
  await query('UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [sha256(refreshToken)]);
}

export function requireAuth(req: AuthedRequest, _res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? '';
  const m = /^Bearer (.+)$/.exec(header);
  if (!m) return next(new HttpError(401, 'UNAUTHENTICATED', 'Missing bearer token'));
  try {
    const payload = jwt.verify(m[1], config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload;
    if (payload.typ !== 'access' || typeof payload.sub !== 'string') throw new Error('bad token');
    req.userId = payload.sub;
    next();
  } catch {
    next(new HttpError(401, 'UNAUTHENTICATED', 'Invalid or expired access token'));
  }
}
