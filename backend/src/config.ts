function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export const config = {
  port: Number(process.env.PORT ?? 4100),
  /** 127.0.0.1 on a bare host; 0.0.0.0 inside the container (Docker only publishes it on the host's 127.0.0.1). */
  host: process.env.HOST ?? '127.0.0.1',
  databaseUrl: required('DATABASE_URL'),
  jwtSecret: (() => {
    const s = required('JWT_SECRET');
    if (s.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');
    return s;
  })(),
  accessTokenTtlSec: Number(process.env.ACCESS_TOKEN_TTL_SEC ?? 15 * 60),
  refreshTokenTtlDays: Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 30),
  /** Number of reverse proxies in front of the app (nginx = 1) so rate limiting sees real client IPs. */
  trustProxy: Number(process.env.TRUST_PROXY ?? 1),
};
