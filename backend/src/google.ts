import { createRemoteJWKSet, jwtVerify } from 'jose';
import { config } from './config.js';
import { HttpError } from './errors.js';

export interface GoogleIdentity {
  sub: string;
  email: string;
  name?: string;
  picture?: string;
}

const JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

async function verifyWithGoogle(idToken: string): Promise<GoogleIdentity> {
  if (config.googleClientIds.length === 0) throw new HttpError(503, 'GOOGLE_NOT_CONFIGURED', 'Google sign-in is not configured');
  let payload;
  try {
    ({ payload } = await jwtVerify(idToken, JWKS, {
      issuer: ['accounts.google.com', 'https://accounts.google.com'],
      audience: config.googleClientIds,
    }));
  } catch {
    throw new HttpError(401, 'INVALID_GOOGLE_TOKEN', 'Google sign-in could not be verified');
  }
  if (typeof payload.sub !== 'string' || typeof payload.email !== 'string' || payload.email_verified !== true) {
    throw new HttpError(401, 'INVALID_GOOGLE_TOKEN', 'Google account email is not verified');
  }
  return {
    sub: payload.sub,
    email: payload.email.toLowerCase(),
    name: typeof payload.name === 'string' ? payload.name.slice(0, 100) : undefined,
    picture: typeof payload.picture === 'string' && payload.picture.startsWith('https://') ? payload.picture.slice(0, 500) : undefined,
  };
}

let verifier: (idToken: string) => Promise<GoogleIdentity> = verifyWithGoogle;
export const verifyGoogleIdToken = (t: string) => verifier(t);
/** Tests only. */
export function setGoogleVerifierForTests(v: typeof verifier) {
  verifier = v;
}
