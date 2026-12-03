import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { Card, Profile, SavedContact, SharingPrefs } from '../model/card';

const API_URL: string = (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? '';
const TOKEN_KEY = 'bcx.auth.v1';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; name?: string | null; phone?: string | null };
}

export interface Entitlement {
  status: 'free' | 'trial' | 'subscribed' | 'expired';
  hasAccess: boolean;
  billingEnabled: boolean;
  freeUntil: string;
  subscriptionUntil: string | null;
}

export interface PublicCardState {
  enabled: boolean;
  url: string | null;
  fields: SharingPrefs | null;
}

export interface DeviceInfo {
  installId: string;
  platform: 'android' | 'ios';
  appVersion?: string;
  osVersion?: string;
  deviceModel?: string;
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}
export class OfflineError extends Error {
  constructor() {
    super('No internet connection');
  }
}

let tokens: AuthTokens | null = null;
let refreshing: Promise<boolean> | null = null;

export async function loadSession(): Promise<AuthTokens | null> {
  const raw = await SecureStore.getItemAsync(TOKEN_KEY);
  tokens = raw ? (JSON.parse(raw) as AuthTokens) : null;
  return tokens;
}

async function setSession(t: AuthTokens | null) {
  tokens = t;
  if (t) await SecureStore.setItemAsync(TOKEN_KEY, JSON.stringify(t));
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}

async function rawFetch(path: string, init: RequestInit & { auth?: boolean } = {}): Promise<Response> {
  if (!API_URL) throw new ApiError(0, 'NO_API_URL', 'Server URL is not configured (app.json → extra.apiUrl)');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (init.auth && tokens) headers.Authorization = `Bearer ${tokens.accessToken}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    return await fetch(API_URL.replace(/\/$/, '') + path, { ...init, headers, signal: controller.signal });
  } catch {
    throw new OfflineError();
  } finally {
    clearTimeout(timer);
  }
}

async function parse<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? 'ERROR', body?.error?.message ?? `HTTP ${res.status}`);
  return body as T;
}

async function refresh(): Promise<boolean> {
  if (!tokens) return false;
  refreshing ??= (async () => {
    try {
      const res = await rawFetch('/api/v1/auth/refresh', {
        method: 'POST',
        body: JSON.stringify({ refreshToken: tokens!.refreshToken }),
      });
      if (res.status === 401) {
        await setSession(null);
        return false;
      }
      await setSession(await parse<AuthTokens>(res));
      return true;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

async function authed<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res = await rawFetch(path, { ...init, auth: true });
  if (res.status === 401 && (await refresh())) res = await rawFetch(path, { ...init, auth: true });
  return parse<T>(res);
}

export const api = {
  get isSignedIn() {
    return tokens !== null;
  },
  get user() {
    return tokens?.user ?? null;
  },
  async register(input: { name: string; email: string; phone: string; password: string }) {
    const t = await parse<AuthTokens>(
      await rawFetch('/api/v1/auth/register', { method: 'POST', body: JSON.stringify(input) }),
    );
    await setSession(t);
    return t.user;
  },
  /** login = email address or phone number */
  async login(login: string, password: string) {
    const t = await parse<AuthTokens>(
      await rawFetch('/api/v1/auth/login', { method: 'POST', body: JSON.stringify({ login, password }) }),
    );
    await setSession(t);
    return t.user;
  },
  async googleLogin(idToken: string) {
    const t = await parse<AuthTokens>(
      await rawFetch('/api/v1/auth/google', { method: 'POST', body: JSON.stringify({ idToken }) }),
    );
    await setSession(t);
    return t.user;
  },
  async logout() {
    const t = tokens;
    await setSession(null);
    if (t) {
      await rawFetch('/api/v1/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken: t.refreshToken }) }).catch(
        () => undefined,
      );
    }
  },
  /** Permanently deletes the account on the server (with the feedback answer), then forgets the session. */
  async deleteAccount(reason: string, comment: string | undefined, device: { platform: string; appVersion?: string }) {
    await authed<{ ok: true }>('/api/v1/account', { method: 'DELETE', body: JSON.stringify({ reason, comment, ...device }) });
    await setSession(null);
  },
  getEntitlement: () => authed<{ entitlement: Entitlement }>('/api/v1/me/entitlement'),
  getPublicCard: () => authed<{ publicCard: PublicCardState }>('/api/v1/me/public-card'),
  putPublicCard: (enabled: boolean, fields: SharingPrefs, newLink = false) =>
    authed<{ publicCard: PublicCardState }>('/api/v1/me/public-card', {
      method: 'PUT',
      body: JSON.stringify({ enabled, fields, newLink }),
    }),
  /** Telemetry: sent with the user's token when signed in so the admin panel can link the device to them. */
  async registerInstall(d: DeviceInfo) {
    await parse(await rawFetch('/api/v1/installs', { method: 'POST', body: JSON.stringify(d), auth: true }));
  },
  async sendErrors(body: DeviceInfo & { reports: unknown[] }) {
    await parse(await rawFetch('/api/v1/errors', { method: 'POST', body: JSON.stringify(body), auth: true }));
  },
  getProfile: () => authed<{ profile: Profile | null }>('/api/v1/me/profile'),
  putProfile: (profile: Profile) =>
    authed<{ profile: Profile }>('/api/v1/me/profile', { method: 'PUT', body: JSON.stringify({ profile }) }),
  getSharing: () => authed<{ sharing: SharingPrefs | null }>('/api/v1/me/sharing'),
  putSharing: (sharing: SharingPrefs) =>
    authed<{ sharing: SharingPrefs }>('/api/v1/me/sharing', { method: 'PUT', body: JSON.stringify({ sharing }) }),
  listContacts: () => authed<{ contacts: SavedContact[] }>('/api/v1/contacts'),
  putContact: (card: Card, exchangedAt: string) =>
    authed<{ contact: SavedContact }>(`/api/v1/contacts/${encodeURIComponent(card.cardId)}`, {
      method: 'PUT',
      body: JSON.stringify({ card, exchangedAt }),
    }),
  deleteContact: (cardId: string) =>
    authed<{ ok: true }>(`/api/v1/contacts/${encodeURIComponent(cardId)}`, { method: 'DELETE' }),
};
