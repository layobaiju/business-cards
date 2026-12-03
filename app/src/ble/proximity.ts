import { DEFAULT_RSSI_THRESHOLD, TIMEOUTS } from '../protocol/constants';

export interface NearbyDevice {
  deviceId: string;
  tokenHex: string;
  /** Exponentially smoothed RSSI (dBm). */
  rssi: number;
  lastSeen: number;
  firstSeen: number;
}

/**
 * Tracks nearby app instances from scan reports: de-duplicates by token (a phone's BLE address
 * can rotate; the token is stable for one Connect session), smooths RSSI and expires stale entries.
 *
 * RSSI is only an ESTIMATE of proximity — it varies by phone model, case, orientation and
 * surroundings. "Close" means "signal stronger than the threshold", not a measured distance.
 */
export class NearbyTracker {
  private devices = new Map<string, NearbyDevice>();
  constructor(
    public rssiThreshold = DEFAULT_RSSI_THRESHOLD,
    private now: () => number = Date.now,
    private alpha = 0.35,
  ) {}

  report(e: { deviceId: string; tokenHex: string; rssi: number }): void {
    const t = this.now();
    // RSSI of 127 means "unavailable" on Android.
    if (e.rssi >= 20) return;
    const existing = this.devices.get(e.tokenHex);
    if (existing) {
      existing.rssi = Math.round(existing.rssi + this.alpha * (e.rssi - existing.rssi));
      existing.deviceId = e.deviceId;
      existing.lastSeen = t;
    } else {
      this.devices.set(e.tokenHex, { ...e, lastSeen: t, firstSeen: t });
    }
  }

  prune(): boolean {
    const t = this.now();
    let changed = false;
    for (const [k, d] of this.devices) {
      if (t - d.lastSeen > TIMEOUTS.staleDeviceMs) {
        this.devices.delete(k);
        changed = true;
      }
    }
    return changed;
  }

  isClose(d: NearbyDevice): boolean {
    return d.rssi >= this.rssiThreshold;
  }

  list(): NearbyDevice[] {
    return [...this.devices.values()].sort((a, b) => b.rssi - a.rssi);
  }

  /** The single device that has been "close" for at least `holdMs`, if exactly one is close. */
  soleCloseDevice(holdMs = 1200): NearbyDevice | undefined {
    const close = this.list().filter((d) => this.isClose(d));
    if (close.length !== 1) return undefined;
    return this.now() - close[0].firstSeen >= holdMs ? close[0] : undefined;
  }

  clear() {
    this.devices.clear();
  }
}

/** Rough, human-readable proximity label. Deliberately vague: RSSI is not a distance. */
export function proximityLabel(rssi: number, threshold: number): string {
  if (rssi >= threshold) return 'Very close';
  if (rssi >= threshold - 15) return 'Nearby';
  return 'In range';
}
