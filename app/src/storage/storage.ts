import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { Card, cardSchema, DEFAULT_SHARING, Profile, SavedContact, SharingPrefs, SHAREABLE_FIELDS } from '../model/card';

const KEYS = {
  profile: 'bcx.profile.v1',
  sharing: 'bcx.sharing.v1',
  contacts: 'bcx.contacts.v1',
  settings: 'bcx.settings.v1',
};

export interface AppSettings {
  rssiThreshold: number;
  viewMode: 'list' | 'compact';
  /** Open the exchange pop-up as soon as the app starts (sketch, image 1). */
  openOnLaunch: boolean;
  /** Upload received contacts to the user's account. Off until the user opts in. */
  cloudSync: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = { rssiThreshold: -60, viewMode: 'list', cloudSync: false, openOnLaunch: true };

async function readJson<T>(key: string): Promise<T | undefined> {
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

export function newCardId(): string {
  return Crypto.randomUUID();
}

export async function loadProfile(): Promise<Profile | undefined> {
  const p = await readJson<unknown>(KEYS.profile);
  const parsed = cardSchema.safeParse(p);
  return parsed.success ? parsed.data : undefined;
}

export async function saveProfile(p: Profile): Promise<Profile> {
  const valid = cardSchema.parse(p);
  await AsyncStorage.setItem(KEYS.profile, JSON.stringify(valid));
  return valid;
}

export async function loadSharing(): Promise<SharingPrefs> {
  const s = (await readJson<Partial<SharingPrefs>>(KEYS.sharing)) ?? {};
  const out = { ...DEFAULT_SHARING };
  for (const f of SHAREABLE_FIELDS) if (typeof s[f] === 'boolean') out[f] = s[f]!;
  return out;
}

export async function saveSharing(s: SharingPrefs) {
  await AsyncStorage.setItem(KEYS.sharing, JSON.stringify(s));
}

export async function loadSettings(): Promise<AppSettings> {
  return { ...DEFAULT_SETTINGS, ...((await readJson<Partial<AppSettings>>(KEYS.settings)) ?? {}) };
}

export async function saveSettings(s: AppSettings) {
  await AsyncStorage.setItem(KEYS.settings, JSON.stringify(s));
}

export async function loadContacts(): Promise<SavedContact[]> {
  const list = (await readJson<SavedContact[]>(KEYS.contacts)) ?? [];
  return list.filter((c) => cardSchema.safeParse(c?.card).success);
}

export async function saveContacts(list: SavedContact[]) {
  await AsyncStorage.setItem(KEYS.contacts, JSON.stringify(list));
}

/** Insert or update by cardId — exchanging with the same person twice never creates a duplicate. */
export function upsertContact(list: SavedContact[], card: Card, at: Date): { list: SavedContact[]; contact: SavedContact; isNew: boolean } {
  const iso = at.toISOString();
  const idx = list.findIndex((c) => c.card.cardId === card.cardId);
  if (idx >= 0) {
    const contact: SavedContact = {
      ...list[idx],
      card,
      lastExchangedAt: iso,
      exchangeCount: list[idx].exchangeCount + 1,
    };
    const next = [...list];
    next[idx] = contact;
    return { list: next, contact, isNew: false };
  }
  const contact: SavedContact = { card, firstExchangedAt: iso, lastExchangedAt: iso, exchangeCount: 1 };
  return { list: [contact, ...list], contact, isNew: true };
}

/** Removes everything this app stored on the phone for the account (used after deleting the account). */
export async function clearAccountData() {
  const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith('bcx.') && k !== 'bcx.installId.v1');
  await AsyncStorage.multiRemove(keys);
}
