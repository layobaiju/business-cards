import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { safeRecord } from './monitoring.js';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message } });
  }
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: { code: 'VALIDATION', message: 'Invalid request', issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
    });
  }
  if ((err as any)?.type === 'entity.too.large') {
    return res.status(413).json({ error: { code: 'TOO_LARGE', message: 'Request body too large' } });
  }
  if ((err as any)?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Malformed JSON' } });
  }
  console.error(err);
  // Server bugs show up in the admin panel next to app bugs.
  const e = err instanceof Error ? err : new Error(String(err));
  safeRecord({
    source: 'api',
    level: 'error',
    message: e.message || e.name,
    stack: e.stack,
    context: { method: req.method, path: req.path },
    userId: (req as any).userId,
  });
  return res.status(500).json({ error: { code: 'INTERNAL', message: 'Internal server error' } });
}
