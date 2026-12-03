import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { config } from './config.js';
import { requireAuth } from './auth.js';
import { errorHandler, HttpError } from './errors.js';
import { authRouter } from './routes/auth.js';
import { meRouter } from './routes/me.js';
import { contactsRouter } from './routes/contacts.js';
import { pool } from './db.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(helmet());
  app.use(express.json({ limit: '64kb' }));
  app.use(rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false }));

  app.get('/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  });

  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/me', requireAuth, meRouter);
  app.use('/api/v1/contacts', requireAuth, contactsRouter);

  app.use((_req, _res, next) => next(new HttpError(404, 'NOT_FOUND', 'Not found')));
  app.use(errorHandler);
  return app;
}
