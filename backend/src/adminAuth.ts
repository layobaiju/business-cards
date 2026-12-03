import { createHash, randomBytes } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.js';
import { get, nowIso, run } from './db.js';
import { HttpError } from './errors.js';

/**
 * Admin panel sessions: a random token in an HttpOnly, Secure, SameSite=Strict cookie, stored
 * server-side as a SHA-256 hash. Admin accounts are separate from app users and can only be
 * created on the server (deploy/admin.sh). The app's bearer tokens never grant admin access.
 */
export const ADMIN_COOKIE = '__Host-bc_admin';
const sha256 = (s: string) => createHash('sha256').update(s).digest();

export interface AdminRequest extends Request {
  admin?: { id: string; email: string };
}

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

export function createAdminSession(req: Request, res: Response, adminId: string) {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + config.adminSessionHours * 3_600_000);
  run(
    'INSERT INTO admin_sessions (token_hash, admin_id, expires_at, created_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)',
    sha256(token), adminId, expires.toISOString(), nowIso(), req.ip ?? null, (req.headers['user-agent'] ?? '').slice(0, 200),
  );
  res.cookie(ADMIN_COOKIE, token, { httpOnly: true, secure: true, sameSite: 'strict', path: '/', expires });
}

export function destroyAdminSession(req: Request, res: Response) {
  const token = readCookie(req, ADMIN_COOKIE);
  if (token) run('DELETE FROM admin_sessions WHERE token_hash = ?', sha256(token));
  res.clearCookie(ADMIN_COOKIE, { httpOnly: true, secure: true, sameSite: 'strict', path: '/' });
}

/**
 * Blocks cross-site requests: state-changing admin calls must carry a custom header (which a
 * form or cross-origin page cannot send without CORS, which we don't allow) and, if the browser
 * sends an Origin, it must be this site.
 */
export function adminCsrf(req: Request, _res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  if (req.headers['x-admin-request'] !== '1') return next(new HttpError(403, 'CSRF', 'Missing admin request header'));
  const origin = req.headers.origin;
  if (origin) {
    let host = '';
    try {
      host = new URL(origin).host;
    } catch {
      /* invalid */
    }
    if (host !== req.headers.host) return next(new HttpError(403, 'CSRF', 'Cross-site request blocked'));
  }
  next();
}

export function requireAdmin(req: AdminRequest, _res: Response, next: NextFunction) {
  const token = readCookie(req, ADMIN_COOKIE);
  if (!token) return next(new HttpError(401, 'ADMIN_UNAUTHENTICATED', 'Please sign in'));
  const row = get<{ id: string; email: string }>(
    `SELECT a.id, a.email FROM admin_sessions s JOIN admins a ON a.id = s.admin_id
      WHERE s.token_hash = ? AND s.expires_at > ?`,
    sha256(token),
    nowIso(),
  );
  if (!row) return next(new HttpError(401, 'ADMIN_UNAUTHENTICATED', 'Session expired, please sign in again'));
  req.admin = row;
  next();
}
