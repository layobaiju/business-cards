import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { getDummyHash, hashPassword, verifyPassword } from '../auth.js';
import { assertStrongPassword, createUser, emailSchema, nameSchema, phoneSchema } from '../accounts.js';
import { cardSchema } from '../card.js';
import { AdminRequest, adminCsrf, createAdminSession, destroyAdminSession, requireAdmin } from '../adminAuth.js';
import { all, get, nowIso, run } from '../db.js';
import { entitlementFor, freeUntil } from '../entitlement.js';
import { HttpError } from '../errors.js';
import { getSettings, saveSettings } from '../settings.js';
import { DELETION_REASONS } from './deleteAccount.js';

/** JSON API for the admin website (/admin). Cookie sessions only. */
export const adminApi = Router();
adminApi.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
adminApi.use(adminCsrf);

const loginLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false });

adminApi.post('/login', loginLimiter, async (req, res) => {
  const { email, password } = z
    .object({ email: z.string().trim().toLowerCase().max(254), password: z.string().min(1).max(200) })
    .parse(req.body);
  const admin = get<{ id: string; email: string; password_hash: string }>('SELECT id, email, password_hash FROM admins WHERE email = ?', email);
  const ok = await verifyPassword(admin?.password_hash ?? (await getDummyHash()), password);
  if (!admin || !ok) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password');
  run('UPDATE admins SET last_login_at = ? WHERE id = ?', nowIso(), admin.id);
  createAdminSession(req, res, admin.id);
  res.json({ admin: { email: admin.email } });
});

adminApi.post('/logout', (req, res) => {
  destroyAdminSession(req, res);
  res.json({ ok: true });
});

adminApi.use(requireAdmin);

adminApi.get('/me', (req: AdminRequest, res) => res.json({ admin: { email: req.admin!.email } }));

const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
const count = (sql: string, ...p: (string | number)[]) => get<{ n: number }>(sql, ...p)!.n;

adminApi.get('/overview', (_req, res) => {
  const since14 = daysAgo(13).slice(0, 10);
  res.json({
    users: {
      total: count('SELECT count(*) n FROM users'),
      google: count("SELECT count(*) n FROM users WHERE google_sub IS NOT NULL"),
      new7d: count('SELECT count(*) n FROM users WHERE created_at > ?', daysAgo(7)),
      active7d: count('SELECT count(*) n FROM users WHERE last_seen_at > ?', daysAgo(7)),
      disabled: count('SELECT count(*) n FROM users WHERE disabled_at IS NOT NULL'),
      deleted30d: count('SELECT count(*) n FROM account_deletions WHERE deleted_at > ?', daysAgo(30)),
    },
    installs: {
      total: count('SELECT count(*) n FROM installs'),
      new7d: count('SELECT count(*) n FROM installs WHERE first_seen_at > ?', daysAgo(7)),
      signedIn: count('SELECT count(*) n FROM installs WHERE user_id IS NOT NULL'),
      byPlatform: all('SELECT platform, count(*) n FROM installs GROUP BY platform ORDER BY n DESC'),
      byVersion: all("SELECT coalesce(app_version, '?') version, count(*) n FROM installs GROUP BY version ORDER BY n DESC LIMIT 8"),
    },
    errors: {
      open: count("SELECT count(*) n FROM error_groups WHERE status = 'open'"),
      events24h: count('SELECT count(*) n FROM error_events WHERE created_at > ?', daysAgo(1)),
      events7d: count('SELECT count(*) n FROM error_events WHERE created_at > ?', daysAgo(7)),
      top: all(
        `SELECT fingerprint, source, level, message, count, last_seen_at FROM error_groups
          WHERE status = 'open' ORDER BY last_seen_at DESC LIMIT 5`,
      ),
    },
    cards: {
      profiles: count('SELECT count(*) n FROM profiles'),
      publicLinks: count('SELECT count(*) n FROM profiles WHERE public_enabled = 1'),
      backedUpContacts: count('SELECT count(*) n FROM contacts'),
    },
    signupsByDay: all('SELECT substr(created_at, 1, 10) day, count(*) n FROM users WHERE created_at >= ? GROUP BY day ORDER BY day', since14),
    installsByDay: all('SELECT substr(first_seen_at, 1, 10) day, count(*) n FROM installs WHERE first_seen_at >= ? GROUP BY day ORDER BY day', since14),
    settings: getSettings(),
  });
});

const pageQuery = z.object({ q: z.string().trim().max(100).optional(), page: z.coerce.number().int().min(1).max(10_000).default(1) });
const PAGE = 50;

adminApi.get('/users', (req, res) => {
  const { q, page } = pageQuery.parse(req.query);
  const like = q ? `%${q.replace(/[%_\\]/g, (c) => '\\' + c)}%` : '%';
  const where = `WHERE (u.email LIKE ? ESCAPE '\\' OR coalesce(u.name, '') LIKE ? ESCAPE '\\' OR coalesce(u.phone, '') LIKE ? ESCAPE '\\')`;
  const rows = all(
    `SELECT u.id, u.email, u.name, u.phone, u.created_by, u.auth_provider, u.google_sub IS NOT NULL AS google, u.created_at, u.last_seen_at,
            u.access_until, u.disabled_at,
            (SELECT count(*) FROM installs i WHERE i.user_id = u.id) AS installs,
            (SELECT group_concat(DISTINCT i.platform) FROM installs i WHERE i.user_id = u.id) AS platforms,
            (SELECT max(i.app_version) FROM installs i WHERE i.user_id = u.id) AS app_version,
            (SELECT count(*) FROM contacts c WHERE c.owner_id = u.id) AS contacts,
            p.card IS NOT NULL AS has_card
       FROM users u LEFT JOIN profiles p ON p.user_id = u.id
       ${where} ORDER BY u.created_at DESC LIMIT ? OFFSET ?`,
    like, like, like, PAGE, (page - 1) * PAGE,
  );
  const total = count(`SELECT count(*) n FROM users u ${where}`, like, like, like);
  const s = getSettings();
  res.json({
    total,
    page,
    pageSize: PAGE,
    users: rows.map((r: any) => ({ ...r, google: !!r.google, has_card: !!r.has_card, free_until: freeUntil(r, s.freeDays) })),
  });
});

adminApi.get('/users/:id', (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const u = get<any>(
    'SELECT id, email, name, phone, created_by, picture, auth_provider, google_sub IS NOT NULL AS google, created_at, last_seen_at, access_until, disabled_at FROM users WHERE id = ?',
    id,
  );
  if (!u) throw new HttpError(404, 'NOT_FOUND', 'User not found');
  const profile = get<{ card: string; public_enabled: number; public_slug: string | null }>(
    'SELECT card, public_enabled, public_slug FROM profiles WHERE user_id = ?',
    id,
  );
  const card = profile ? JSON.parse(profile.card) : null;
  if (card) delete card.photo; // keep the admin view light
  res.json({
    user: { ...u, google: !!u.google },
    entitlement: entitlementFor(id),
    card,
    publicLink: profile?.public_enabled && profile.public_slug ? `/c/${profile.public_slug}` : null,
    contacts: count('SELECT count(*) n FROM contacts WHERE owner_id = ?', id),
    installs: all('SELECT * FROM installs WHERE user_id = ? ORDER BY last_seen_at DESC', id),
    subscriptions: all('SELECT provider, product_id, status, started_at, expires_at FROM subscriptions WHERE user_id = ? ORDER BY expires_at DESC', id),
    errors: all(
      `SELECT e.id, e.fingerprint, e.message, e.app_version, e.platform, e.created_at, g.status
         FROM error_events e JOIN error_groups g ON g.fingerprint = e.fingerprint
        WHERE e.user_id = ? ORDER BY e.id DESC LIMIT 30`,
      id,
    ),
  });
});

/**
 * Create an account by hand (e.g. for a customer who asked you to set them up). The person can
 * then sign in on the app with this email or phone and the starting password, and their card is
 * already filled in.
 */
// Raw strings first (blank = not filled in); the full card is validated after blanks are dropped.
const optionalCardFields = z
  .object(Object.fromEntries(
    ['jobTitle', 'company', 'businessWebsite', 'personalWebsite', 'linkedin', 'instagram', 'bio'].map((k) => [k, z.string().max(400).optional()]),
  ))
  .strict();

adminApi.post('/users', async (req, res) => {
  const b = z
    .object({ name: nameSchema, email: emailSchema, phone: phoneSchema, password: z.string().min(1).max(200), card: optionalCardFields.optional() })
    .parse(req.body);
  // Drop empty strings from the optional card fields.
  const extra = Object.fromEntries(Object.entries(b.card ?? {}).filter(([, v]) => typeof v === 'string' && v.trim() !== ''));
  const card = cardSchema.parse({ cardId: randomUUID(), fullName: b.name, email: b.email, phone: b.phone, ...extra });
  const user = await createUser({ name: b.name, email: b.email, phone: b.phone, password: b.password, createdBy: 'admin' });
  run('INSERT INTO profiles (user_id, card_id, card, updated_at) VALUES (?, ?, ?, ?)', user.id, card.cardId, JSON.stringify(card), nowIso());
  res.status(201).json({ user });
});

adminApi.patch('/users/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const b = z
    .object({
      accessUntil: z.string().datetime().nullable().optional(), // null = back to the default free period
      disabled: z.boolean().optional(),
      password: z.string().min(1).max(200).optional(), // reset the user's password
    })
    .parse(req.body);
  if (!get('SELECT 1 FROM users WHERE id = ?', id)) throw new HttpError(404, 'NOT_FOUND', 'User not found');
  if (b.password !== undefined) {
    assertStrongPassword(b.password);
    run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(b.password), id);
    // The old password's sessions end; the person signs in again with the new one.
    run('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', nowIso(), id);
  }
  if (b.accessUntil !== undefined) run('UPDATE users SET access_until = ? WHERE id = ?', b.accessUntil && new Date(b.accessUntil).toISOString(), id);
  if (b.disabled !== undefined) {
    run('UPDATE users SET disabled_at = ? WHERE id = ?', b.disabled ? nowIso() : null, id);
    // Signing out everywhere: a disabled user's refresh tokens stop working immediately.
    if (b.disabled) run('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', nowIso(), id);
  }
  res.json({ ok: true, entitlement: entitlementFor(id) });
});

adminApi.get('/installs', (req, res) => {
  const { q, page } = pageQuery.parse(req.query);
  const like = q ? `%${q.replace(/[%_\\]/g, (c) => '\\' + c)}%` : '%';
  const where = `WHERE (coalesce(u.email, '') LIKE ? ESCAPE '\\' OR coalesce(i.device_model, '') LIKE ? ESCAPE '\\' OR i.install_id LIKE ? ESCAPE '\\')`;
  res.json({
    total: count(`SELECT count(*) n FROM installs i LEFT JOIN users u ON u.id = i.user_id ${where}`, like, like, like),
    page,
    pageSize: PAGE,
    installs: all(
      `SELECT i.*, u.email, u.name FROM installs i LEFT JOIN users u ON u.id = i.user_id
        ${where} ORDER BY i.last_seen_at DESC LIMIT ? OFFSET ?`,
      like, like, like, PAGE, (page - 1) * PAGE,
    ),
  });
});

const statusEnum = z.enum(['open', 'resolved', 'ignored']);

adminApi.get('/errors', (req, res) => {
  const { status, source, page } = z
    .object({
      status: z.union([statusEnum, z.literal('all')]).default('open'),
      source: z.enum(['app', 'api', 'all']).default('all'),
      page: z.coerce.number().int().min(1).max(10_000).default(1),
    })
    .parse(req.query);
  const where = `WHERE (? = 'all' OR status = ?) AND (? = 'all' OR source = ?)`;
  const p = [status, status, source, source];
  res.json({
    total: count(`SELECT count(*) n FROM error_groups ${where}`, ...p),
    page,
    pageSize: PAGE,
    groups: all(
      `SELECT g.*, (SELECT count(DISTINCT coalesce(e.user_id, e.install_id)) FROM error_events e WHERE e.fingerprint = g.fingerprint) AS affected
         FROM error_groups g ${where} ORDER BY last_seen_at DESC LIMIT ? OFFSET ?`,
      ...p, PAGE, (page - 1) * PAGE,
    ),
  });
});

const fpParam = z.string().regex(/^[0-9a-f]{40}$/);

adminApi.get('/errors/:fp', (req, res) => {
  const fp = fpParam.parse(req.params.fp);
  const group = get('SELECT * FROM error_groups WHERE fingerprint = ?', fp);
  if (!group) throw new HttpError(404, 'NOT_FOUND', 'Not found');
  res.json({
    group,
    events: all(
      `SELECT e.*, u.email FROM error_events e LEFT JOIN users u ON u.id = e.user_id
        WHERE e.fingerprint = ? ORDER BY e.id DESC LIMIT 50`,
      fp,
    ).map((e: any) => ({ ...e, context: e.context ? JSON.parse(e.context) : null })),
    versions: all('SELECT coalesce(app_version, ?) v, count(*) n FROM error_events WHERE fingerprint = ? GROUP BY v ORDER BY n DESC', '?', fp),
  });
});

adminApi.patch('/errors/:fp', (req, res) => {
  const fp = fpParam.parse(req.params.fp);
  const b = z.object({ status: statusEnum.optional(), note: z.string().max(2000).nullable().optional() }).parse(req.body);
  if (!get('SELECT 1 FROM error_groups WHERE fingerprint = ?', fp)) throw new HttpError(404, 'NOT_FOUND', 'Not found');
  if (b.status) run('UPDATE error_groups SET status = ? WHERE fingerprint = ?', b.status, fp);
  if (b.note !== undefined) run('UPDATE error_groups SET note = ? WHERE fingerprint = ?', b.note, fp);
  res.json({ ok: true });
});

adminApi.get('/deletions', (req, res) => {
  const { page } = pageQuery.parse(req.query);
  res.json({
    reasons: DELETION_REASONS,
    total: count('SELECT count(*) n FROM account_deletions'),
    last30d: count('SELECT count(*) n FROM account_deletions WHERE deleted_at > ?', daysAgo(30)),
    byReason: all('SELECT reason, count(*) n FROM account_deletions GROUP BY reason ORDER BY n DESC'),
    page,
    pageSize: PAGE,
    deletions: all('SELECT * FROM account_deletions ORDER BY id DESC LIMIT ? OFFSET ?', PAGE, (page - 1) * PAGE),
  });
});

adminApi.get('/settings', (_req, res) => res.json({ settings: getSettings() }));

adminApi.put('/settings', (req, res) => {
  const s = z.object({ billingEnabled: z.boolean(), freeDays: z.number().int().min(0).max(36_500) }).parse(req.body);
  saveSettings(s);
  res.json({ settings: getSettings() });
});
