import { create } from 'zustand';
import { Card, DEFAULT_SHARING, Profile, SavedContact, SharingPrefs } from '../model/card';
import * as storage from '../storage/storage';
import { AppSettings, DEFAULT_SETTINGS } from '../storage/storage';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import * as Application from 'expo-application';
import { api, Entitlement, loadSession } from '../api/client';
import { registerInstall } from '../telemetry/telemetry';
import { signOutGoogle } from '../auth/google';

const ENTITLEMENT_KEY = 'bcx.entitlement.v1';

interface AppState {
  ready: boolean;
  user: { id: string; email: string; name?: string | null; phone?: string | null } | null;
  /** Last known access status from the server (cached so it also works offline). */
  entitlement?: Entitlement;
  profile?: Profile;
  sharing: SharingPrefs;
  contacts: SavedContact[];
  settings: AppSettings;
  syncError?: string;

  init(): Promise<void>;
  refreshEntitlement(): Promise<void>;
  signedIn(): Promise<void>;
  signOut(): Promise<void>;
  /** Deletes the account on the server and all its data on this phone. */
  deleteAccount(reason: string, comment?: string): Promise<void>;
  saveProfile(p: Profile): Promise<void>;
  saveSharing(s: SharingPrefs): Promise<void>;
  saveSettings(s: Partial<AppSettings>): Promise<void>;
  /** Called only after BOTH users approved the exchange. */
  addExchangedContact(card: Card, at: Date): Promise<SavedContact>;
  deleteContact(cardId: string): Promise<void>;
  syncContacts(): Promise<void>;
}

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  user: null,
  sharing: DEFAULT_SHARING,
  contacts: [],
  settings: DEFAULT_SETTINGS,

  async init() {
    const [session, profile, sharing, contacts, settings] = await Promise.all([
      loadSession(),
      storage.loadProfile(),
      storage.loadSharing(),
      storage.loadContacts(),
      storage.loadSettings(),
    ]);
    let entitlement: Entitlement | undefined;
    try {
      entitlement = JSON.parse((await AsyncStorage.getItem(ENTITLEMENT_KEY)) ?? 'null') ?? undefined;
    } catch {
      entitlement = undefined;
    }
    set({ ready: true, user: session?.user ?? null, profile, sharing, contacts, settings, entitlement });
    if (session) void get().refreshEntitlement();
  },

  async refreshEntitlement() {
    if (!api.isSignedIn) return;
    try {
      const { entitlement } = await api.getEntitlement();
      await AsyncStorage.setItem(ENTITLEMENT_KEY, JSON.stringify(entitlement));
      set({ entitlement });
    } catch {
      // offline: keep the cached value
    }
  },

  async signedIn() {
    set({ user: api.user });
    void get().refreshEntitlement();
    void registerInstall(); // links this phone to the account in the admin panel
    // Restore the server copy of the profile on a new device; never overwrite a local profile.
    try {
      if (!get().profile) {
        const { profile } = await api.getProfile();
        if (profile) set({ profile: await storage.saveProfile(profile) });
      }
      const { sharing } = await api.getSharing();
      if (sharing) {
        await storage.saveSharing(sharing);
        set({ sharing });
      }
    } catch (e) {
      set({ syncError: e instanceof Error ? e.message : String(e) });
    }
  },

  async signOut() {
    await api.logout();
    await signOutGoogle();
    await AsyncStorage.removeItem(ENTITLEMENT_KEY);
    set({ user: null, entitlement: undefined });
  },

  async deleteAccount(reason, comment) {
    await api.deleteAccount(reason, comment, { platform: Platform.OS, appVersion: Application.nativeApplicationVersion ?? undefined });
    await signOutGoogle();
    await storage.clearAccountData();
    set({ user: null, profile: undefined, contacts: [], sharing: DEFAULT_SHARING, settings: DEFAULT_SETTINGS, entitlement: undefined, syncError: undefined });
  },

  async saveProfile(p) {
    const saved = await storage.saveProfile(p);
    set({ profile: saved });
    if (api.isSignedIn) api.putProfile(saved).catch((e) => set({ syncError: String(e?.message ?? e) }));
  },

  async saveSharing(s) {
    await storage.saveSharing(s);
    set({ sharing: s });
    if (api.isSignedIn) api.putSharing(s).catch((e) => set({ syncError: String(e?.message ?? e) }));
  },

  async saveSettings(partial) {
    const s = { ...get().settings, ...partial };
    await storage.saveSettings(s);
    set({ settings: s });
  },

  async addExchangedContact(card, at) {
    const { list, contact } = storage.upsertContact(get().contacts, card, at);
    await storage.saveContacts(list);
    set({ contacts: list });
    // Upload only when the user opted in to cloud backup.
    if (get().settings.cloudSync && api.isSignedIn) {
      api.putContact(card, at.toISOString()).catch((e) => set({ syncError: String(e?.message ?? e) }));
    }
    return contact;
  },

  async deleteContact(cardId) {
    const list = get().contacts.filter((c) => c.card.cardId !== cardId);
    await storage.saveContacts(list);
    set({ contacts: list });
    if (get().settings.cloudSync && api.isSignedIn) api.deleteContact(cardId).catch(() => undefined);
  },

  async syncContacts() {
    if (!get().settings.cloudSync || !api.isSignedIn) return;
    try {
      let list = get().contacts;
      // push local -> server (server de-duplicates by cardId)
      for (const c of list) await api.putContact(c.card, c.lastExchangedAt);
      // pull server -> local (other devices)
      const { contacts } = await api.listContacts();
      for (const remote of contacts) {
        const local = list.find((c) => c.card.cardId === remote.card.cardId);
        if (!local) list = [remote, ...list];
        else if (remote.lastExchangedAt > local.lastExchangedAt) {
          list = list.map((c) => (c.card.cardId === remote.card.cardId ? remote : c));
        }
      }
      await storage.saveContacts(list);
      set({ contacts: list, syncError: undefined });
    } catch (e) {
      set({ syncError: e instanceof Error ? e.message : String(e) });
    }
  },
}));
