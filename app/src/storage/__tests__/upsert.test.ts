import { describe, expect, it, vi } from 'vitest';
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));
vi.mock('expo-crypto', () => ({}));
import { upsertContact } from '../storage';

const card = { cardId: '11111111-1111-4111-8111-111111111111', fullName: 'A' };

describe('upsertContact', () => {
  it('de-duplicates repeated exchanges by cardId', () => {
    const a = upsertContact([], card, new Date('2026-01-01'));
    expect(a.isNew).toBe(true);
    const b = upsertContact(a.list, { ...card, fullName: 'A2' }, new Date('2026-02-01'));
    expect(b.isNew).toBe(false);
    expect(b.list).toHaveLength(1);
    expect(b.contact).toMatchObject({ exchangeCount: 2, firstExchangedAt: '2026-01-01T00:00:00.000Z', card: { fullName: 'A2' } });
  });
});
