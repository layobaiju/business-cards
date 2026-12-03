import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { userIdFromHeader } from '../auth.js';
import { get, nowIso, run } from '../db.js';
import { recordErrors } from '../monitoring.js';

/** Install registration and bug reports from the app. Work with or without a signed-in user. */
export const telemetryRouter = Router();

const limiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false });
const short = (n: number) => z.string().trim().max(n).optional();
const device = {
  installId: z.string().uuid(),
  platform: z.enum(['android', 'ios', 'web']),
  appVersion: short(40),
  osVersion: short(40),
  deviceModel: short(80),
};

/** Called by the app on every launch; first call = new install. Links the install to the user once signed in. */
telemetryRouter.post('/installs', limiter, (req, res) => {
  const b = z.object(device).parse(req.body);
  const userId = userIdFromHeader(req.headers.authorization);
  const validUser = userId && get('SELECT 1 FROM users WHERE id = ?', userId) ? userId : null;
  const now = nowIso();
  run(
    `INSERT INTO installs (install_id, user_id, platform, app_version, os_version, device_model, first_seen_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (install_id) DO UPDATE SET
       user_id = coalesce(excluded.user_id, installs.user_id),
       app_version = excluded.app_version, os_version = excluded.os_version,
       device_model = excluded.device_model, last_seen_at = excluded.last_seen_at`,
    b.installId, validUser, b.platform, b.appVersion ?? null, b.osVersion ?? null, b.deviceModel ?? null, now, now,
  );
  res.json({ ok: true });
});

const contextValue = z.union([z.string().max(500), z.number(), z.boolean(), z.null()]);
const errorsBody = z.object({
  ...device,
  reports: z
    .array(
      z.object({
        level: z.enum(['error', 'warning', 'fatal']),
        message: z.string().trim().min(1).max(1000),
        stack: z.string().max(8000).optional(),
        context: z.record(z.string().max(60), contextValue).refine((o) => Object.keys(o).length <= 30).optional(),
        at: z.string().datetime().optional(),
      }),
    )
    .min(1)
    .max(20),
});

/** Bug reports from the app (crashes, failed exchanges, unexpected errors). Never contains card contents. */
telemetryRouter.post('/errors', limiter, (req, res) => {
  const b = errorsBody.parse(req.body);
  const userId = userIdFromHeader(req.headers.authorization);
  recordErrors(
    b.reports.map((r) => ({
      source: 'app' as const,
      ...r,
      appVersion: b.appVersion,
      platform: b.platform,
      osVersion: b.osVersion,
      deviceModel: b.deviceModel,
      installId: b.installId,
      userId,
    })),
  );
  res.json({ ok: true });
});
