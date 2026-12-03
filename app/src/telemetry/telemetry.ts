import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Application from 'expo-application';
import * as Device from 'expo-device';
import { getRandomBytes } from 'expo-crypto';
import { api, DeviceInfo } from '../api/client';

/**
 * Install registration + bug reports for the admin panel.
 * Privacy: reports carry the error, app/OS version and phone model, never card contents.
 */
const INSTALL_KEY = 'bcx.installId.v1';
const QUEUE_KEY = 'bcx.errorQueue.v1';
const MAX_QUEUE = 50;

export interface Report {
  level: 'error' | 'warning' | 'fatal';
  message: string;
  stack?: string;
  context?: Record<string, string | number | boolean | null>;
  at: string;
}

let installId: string | null = null;
let queue: Report[] = [];
let flushing = false;

function uuidV4() {
  const b = getRandomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function device(): DeviceInfo {
  return {
    installId: installId!,
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    appVersion: Application.nativeApplicationVersion ?? undefined,
    osVersion: Device.osVersion ?? undefined,
    deviceModel: [Device.manufacturer, Device.modelName].filter(Boolean).join(' ').slice(0, 80) || undefined,
  };
}

async function ensureInstallId() {
  if (installId) return installId;
  installId = await AsyncStorage.getItem(INSTALL_KEY);
  if (!installId) {
    installId = uuidV4();
    await AsyncStorage.setItem(INSTALL_KEY, installId);
  }
  return installId;
}

/** Tells the server this install exists (and, once signed in, who uses it). Safe to call often. */
export async function registerInstall() {
  try {
    await ensureInstallId();
    await api.registerInstall(device());
  } catch {
    // offline: try again next launch
  }
}

async function persist() {
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-MAX_QUEUE))).catch(() => undefined);
}

export async function flushReports() {
  if (flushing || queue.length === 0) return;
  flushing = true;
  try {
    await ensureInstallId();
    while (queue.length) {
      const batch = queue.slice(0, 20);
      await api.sendErrors({ ...device(), reports: batch });
      queue = queue.slice(batch.length);
      await persist();
    }
  } catch {
    // keep them for later
  } finally {
    flushing = false;
  }
}

export function reportError(err: unknown, context?: Report['context'], level: Report['level'] = 'error') {
  const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : JSON.stringify(err));
  queue.push({ level, message: (e.message || e.name || 'Error').slice(0, 1000), stack: e.stack?.slice(0, 8000), context, at: new Date().toISOString() });
  if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
  void persist();
  setTimeout(() => void flushReports(), 1500);
}

let started = false;

/** Call once at app start. */
export async function startTelemetry() {
  if (started) return;
  started = true;
  try {
    queue = JSON.parse((await AsyncStorage.getItem(QUEUE_KEY)) ?? '[]');
  } catch {
    queue = [];
  }
  // Catch JS crashes: report (best effort) and then let React Native handle them as usual.
  const g = globalThis as any;
  const previous = g.ErrorUtils?.getGlobalHandler?.();
  g.ErrorUtils?.setGlobalHandler?.((error: unknown, isFatal?: boolean) => {
    const e = error instanceof Error ? error : new Error(String(error));
    queue.push({ level: isFatal ? 'fatal' : 'error', message: e.message || 'Crash', stack: e.stack, context: { fatal: !!isFatal }, at: new Date().toISOString() });
    // Write synchronously-ish before a fatal crash tears the app down; sent on next launch.
    void persist();
    previous?.(error, isFatal);
  });
  await registerInstall();
  await flushReports();
}
