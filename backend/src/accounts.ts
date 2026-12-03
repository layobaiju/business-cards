import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { hashPassword } from './auth.js';
import { get, nowIso, run } from './db.js';
import { HttpError } from './errors.js';

/**
 * Password rules (the app shows the same checklist): at least 8 characters with an uppercase
 * letter, a lowercase letter, a number and a symbol.
 */
export const PASSWORD_RULES = [
  { id: 'length', label: 'At least 8 characters', test: (p: string) => p.length >= 8 },
  { id: 'upper', label: 'An uppercase letter (A–Z)', test: (p: string) => /[A-Z]/.test(p) },
  { id: 'lower', label: 'A lowercase letter (a–z)', test: (p: string) => /[a-z]/.test(p) },
  { id: 'number', label: 'A number (0–9)', test: (p: string) => /[0-9]/.test(p) },
  { id: 'symbol', label: 'A symbol (e.g. @ # $ ! -)', test: (p: string) => /[^A-Za-z0-9]/.test(p) },
] as const;

export function assertStrongPassword(p: string) {
  const missing = PASSWORD_RULES.filter((r) => !r.test(p)).map((r) => r.label.toLowerCase());
  if (missing.length) throw new HttpError(400, 'WEAK_PASSWORD', `Password needs: ${missing.join(', ')}`);
}

/**
 * Normalizes a phone number to +<country><number>. A 10-digit number without a country code is
 * treated as Indian (+91). Returns null if it isn't a plausible number.
 */
export function normalizePhone(input: string): string | null {
  const raw = input.trim();
  let digits = raw.replace(/[^0-9]/g, '');
  if (raw.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = '91' + digits.slice(1);
  else if (digits.length === 10) digits = '91' + digits;
  return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
}

export const phoneSchema = z
  .string()
  .trim()
  .max(24)
  .transform((v, ctx) => {
    const p = normalizePhone(v);
    if (!p) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid phone number' });
      return z.NEVER;
    }
    return p;
  });

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const nameSchema = z.string().trim().min(1).max(100);

/** Creates an email+phone+password account. Throws 409 if the email or phone is already used. */
export async function createUser(input: { name: string; email: string; phone: string; password: string; createdBy: 'self' | 'admin' }) {
  assertStrongPassword(input.password);
  if (get('SELECT 1 FROM users WHERE lower(email) = ?', input.email)) {
    throw new HttpError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
  }
  if (get('SELECT 1 FROM users WHERE phone = ?', input.phone)) {
    throw new HttpError(409, 'PHONE_TAKEN', 'An account with this phone number already exists');
  }
  const passwordHash = await hashPassword(input.password);
  const id = randomUUID();
  try {
    run(
      `INSERT INTO users (id, email, password_hash, created_at, name, phone, auth_provider, created_by)
       VALUES (?, ?, ?, ?, ?, ?, 'email', ?)`,
      id, input.email, passwordHash, nowIso(), input.name, input.phone, input.createdBy,
    );
  } catch (e: any) {
    // Two sign-ups racing for the same email/phone.
    if (e?.errcode === 2067) throw new HttpError(409, 'ACCOUNT_EXISTS', 'An account with this email or phone already exists');
    throw e;
  }
  return { id, email: input.email, name: input.name, phone: input.phone };
}
