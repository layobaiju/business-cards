/** Same rules as the server (backend/src/accounts.ts). */
export const PASSWORD_RULES: { label: string; test: (p: string) => boolean }[] = [
  { label: 'At least 8 characters', test: (p) => p.length >= 8 },
  { label: 'An uppercase letter (A–Z)', test: (p) => /[A-Z]/.test(p) },
  { label: 'A lowercase letter (a–z)', test: (p) => /[a-z]/.test(p) },
  { label: 'A number (0–9)', test: (p) => /[0-9]/.test(p) },
  { label: 'A symbol (e.g. @ # $ ! -)', test: (p) => /[^A-Za-z0-9]/.test(p) },
];

export const isStrongPassword = (p: string) => PASSWORD_RULES.every((r) => r.test(p));

/** Plausible phone number: 8–15 digits, optional leading +. The server normalizes it. */
export const looksLikePhone = (s: string) => /^\+?[0-9 ()\-.]{8,20}$/.test(s.trim()) && s.replace(/[^0-9]/g, '').length >= 8;
