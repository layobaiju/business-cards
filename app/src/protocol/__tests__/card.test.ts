import { describe, expect, it } from 'vitest';
import { buildSharedCard, cardSchema, DEFAULT_SHARING } from '../../model/card';

const profile = {
  cardId: '11111111-1111-4111-8111-111111111111',
  fullName: 'Alice',
  email: 'a@example.com',
  phone: '+44 20 7946 0000',
  instagram: 'https://instagram.com/alice',
  bio: '',
};

describe('card model', () => {
  it('only includes selected, non-empty fields', () => {
    const c = buildSharedCard(profile as any, { ...DEFAULT_SHARING, phone: false, instagram: false, bio: true });
    expect(c).toEqual({ cardId: profile.cardId, fullName: 'Alice', email: 'a@example.com' });
  });
  it('rejects unknown fields, bad urls and javascript: links', () => {
    expect(() => cardSchema.parse({ ...profile, bio: undefined, evil: 1 })).toThrow();
    expect(() => cardSchema.parse({ cardId: profile.cardId, fullName: 'A', linkedin: 'https://evil.com/x' })).toThrow();
    expect(() => cardSchema.parse({ cardId: profile.cardId, fullName: 'A', businessWebsite: 'javascript:alert(1)' })).toThrow();
    expect(() => cardSchema.parse({ cardId: profile.cardId, fullName: 'A', photo: 'data:image/svg+xml;base64,AAAA' })).toThrow();
  });
});

import { utf8Decode, utf8Encode } from '../bytes';
describe('utf8', () => {
  it('matches the platform encoder and rejects malformed input', () => {
    for (const s of ['', 'abc', 'Zoë Ŝmith', '日本語', '👋🏽 hi', 'a\u0000b']) {
      expect(Array.from(utf8Encode(s))).toEqual(Array.from(new TextEncoder().encode(s)));
      expect(utf8Decode(utf8Encode(s))).toBe(s);
    }
    expect(() => utf8Decode(new Uint8Array([0xc0, 0x80]))).toThrow(); // overlong
    expect(() => utf8Decode(new Uint8Array([0xed, 0xa0, 0x80]))).toThrow(); // surrogate
    expect(() => utf8Decode(new Uint8Array([0xe6, 0x97]))).toThrow(); // truncated
  });
  it('accepts linkedin subdomains but not lookalikes', async () => {
    const { cardSchema } = await import('../../model/card');
    const base = { cardId: '11111111-1111-4111-8111-111111111111', fullName: 'A' };
    expect(cardSchema.safeParse({ ...base, linkedin: 'https://uk.linkedin.com/in/a' }).success).toBe(true);
    expect(cardSchema.safeParse({ ...base, linkedin: 'https://linkedin.com.evil.io/in/a' }).success).toBe(false);
    expect(cardSchema.safeParse({ ...base, linkedin: 'https://user@evil-linkedin.com/in/a' }).success).toBe(false);
  });
});
