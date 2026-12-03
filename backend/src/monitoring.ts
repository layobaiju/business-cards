import { createHash } from 'node:crypto';
import { db, nowIso, run, tx } from './db.js';

export interface ErrorReport {
  source: 'app' | 'api';
  level: 'error' | 'warning' | 'fatal';
  message: string;
  stack?: string;
  context?: Record<string, unknown>;
  appVersion?: string;
  platform?: string;
  osVersion?: string;
  deviceModel?: string;
  installId?: string;
  userId?: string;
  at?: string;
}

/** Groups reports of the same bug: source + message with numbers/ids removed + first stack frame. */
export function fingerprint(r: Pick<ErrorReport, 'source' | 'message' | 'stack'>) {
  const msg = r.message.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '<id>').replace(/\d+/g, '<n>').slice(0, 300);
  const frame = (r.stack ?? '').split('\n').map((l) => l.trim()).find((l) => l.startsWith('at ') || l.includes('@')) ?? '';
  const frameNoPos = frame.replace(/:\d+(:\d+)?\)?$/, '');
  return createHash('sha1').update(`${r.source}|${msg}|${frameNoPos}`).digest('hex');
}

const clip = (s: string | undefined, n: number) => (s === undefined ? null : s.slice(0, n));

export function recordErrors(reports: ErrorReport[]) {
  if (reports.length === 0) return;
  tx(() => {
    for (const r of reports) {
      const fp = fingerprint(r);
      const at = r.at && !Number.isNaN(Date.parse(r.at)) && Date.parse(r.at) <= Date.now() + 60_000 ? new Date(r.at).toISOString() : nowIso();
      run(
        `INSERT INTO error_groups (fingerprint, source, level, message, first_seen_at, last_seen_at, count)
         VALUES (?, ?, ?, ?, ?, ?, 1)
         ON CONFLICT (fingerprint) DO UPDATE SET
           count = count + 1,
           level = excluded.level,
           last_seen_at = max(last_seen_at, excluded.last_seen_at),
           -- a bug that comes back after being marked resolved is reopened
           status = CASE WHEN status = 'resolved' THEN 'open' ELSE status END`,
        fp, r.source, r.level, r.message.slice(0, 500), at, at,
      );
      run(
        `INSERT INTO error_events (fingerprint, message, stack, context, app_version, platform, os_version, device_model, install_id, user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        fp, r.message.slice(0, 1000), clip(r.stack, 8000), r.context ? JSON.stringify(r.context).slice(0, 4000) : null,
        clip(r.appVersion, 40), clip(r.platform, 20), clip(r.osVersion, 40), clip(r.deviceModel, 80),
        clip(r.installId, 64), clip(r.userId, 64), at,
      );
    }
  });
}

/** Never let error recording itself crash a request. */
export function safeRecord(r: ErrorReport) {
  try {
    recordErrors([r]);
  } catch (e) {
    console.error('could not record error', e);
  }
}

/** Keeps the database small: individual events older than 90 days are dropped (groups and counts stay). */
export function pruneOldEvents(days = 90) {
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
  db.prepare('DELETE FROM error_events WHERE created_at < ?').run(cutoff);
  db.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').run(nowIso());
}
