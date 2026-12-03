function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export const config = {
  port: Number(process.env.PORT ?? 4100),
  /** Listen only inside the server; nginx (or the existing proxy) forwards public traffic. */
  host: process.env.HOST ?? '127.0.0.1',
  /** SQLite data file. ':memory:' for tests. */
  databaseFile: process.env.DATABASE_FILE ?? './data/business-cards.db',
  jwtSecret: (() => {
    const s = required('JWT_SECRET');
    if (s.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');
    return s;
  })(),
  accessTokenTtlSec: Number(process.env.ACCESS_TOKEN_TTL_SEC ?? 15 * 60),
  refreshTokenTtlDays: Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 30),
  /** Number of reverse proxies in front of the app (nginx = 1) so rate limiting sees real client IPs. */
  trustProxy: Number(process.env.TRUST_PROXY ?? 1),
  /** OAuth client IDs whose Google ID tokens are accepted (comma-separated; the Web client ID used by the app). */
  googleClientIds: (process.env.GOOGLE_CLIENT_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  /** Public address of this server, used in shareable card links. */
  publicBaseUrl: (process.env.PUBLIC_BASE_URL ?? 'https://cards.dofida.in').replace(/\/$/, ''),
  /** Where the "Get the app" button on public card pages points (e.g. the Play Store listing). */
  appDownloadUrl: process.env.APP_DOWNLOAD_URL ?? '',
  /** Admin panel session length. */
  adminSessionHours: Number(process.env.ADMIN_SESSION_HOURS ?? 12),
};
