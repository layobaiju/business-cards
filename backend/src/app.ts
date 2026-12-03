import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { config } from './config.js';
import { requireAuth } from './auth.js';
import { errorHandler, HttpError } from './errors.js';
import { authRouter } from './routes/auth.js';
import { meRouter } from './routes/me.js';
import { contactsRouter } from './routes/contacts.js';
import { get } from './db.js';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { telemetryRouter } from './routes/telemetry.js';
import { publicRouter } from './routes/public.js';
import { adminApi } from './routes/admin.js';
import { siteRouter } from './routes/site.js';
import { deleteAccountRouter } from './routes/deleteAccount.js';

const ADMIN_UI_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'admin-ui');

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(helmet());
  app.use(express.json({ limit: '64kb' }));
  app.use(rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false }));

  app.get('/health', (_req, res) => {
    get('SELECT 1');
    res.json({ ok: true });
  });

  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1', telemetryRouter);
  app.use('/api/v1/me', requireAuth, meRouter);
  app.use('/api/v1/account', requireAuth, deleteAccountRouter);
  app.use('/api/v1/contacts', requireAuth, contactsRouter);

  // Public card pages for people without the app.
  app.use(publicRouter);

  // Admin website (browser only; not part of the mobile app).
  app.use('/admin/api', adminApi);
  app.use('/admin', (_req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.set('Cache-Control', 'no-store');
    next();
  }, express.static(ADMIN_UI_DIR, { index: 'index.html' }));
  // Public website (home page, privacy policy).
  app.use(siteRouter);

  app.use((_req, _res, next) => next(new HttpError(404, 'NOT_FOUND', 'Not found')));
  app.use(errorHandler);
  return app;
}
