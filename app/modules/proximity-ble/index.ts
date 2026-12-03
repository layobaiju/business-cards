import { requireOptionalNativeModule } from 'expo';
import type { NativeModule } from 'expo';

export type AdapterState = { supported: boolean; enabled: boolean; advertiseSupported: boolean };
export type DeviceFoundEvent = { deviceId: string; tokenHex: string; rssi: number; txPower?: number | null };
export type LinkUpEvent = { linkId: string; role: 'central' | 'peripheral'; maxChunk: number };
export type LinkDownEvent = { linkId: string; reason: string };
export type DataEvent = { linkId: string; base64: string };

export type ProximityBleEvents = {
  onAdapterState: (e: AdapterState) => void;
  onAdvertising: (e: { advertising: boolean; error?: number }) => void;
  onScanFailed: (e: { error: number }) => void;
  onDeviceFound: (e: DeviceFoundEvent) => void;
  onLinkUp: (e: LinkUpEvent) => void;
  onLinkDown: (e: LinkDownEvent) => void;
  onData: (e: DataEvent) => void;
  onLog: (e: { message: string }) => void;
};

export type StartOptions = { serviceUuid: string; rxUuid: string; txUuid: string; tokenHex: string };

declare class ProximityBleModule extends NativeModule<ProximityBleEvents> {
  getAdapterState(): AdapterState;
  isLocationServiceEnabled(): boolean;
  requestEnable(): boolean;
  start(options: StartOptions): Promise<AdapterState>;
  stop(): Promise<void>;
  connect(deviceId: string): Promise<{ linkId: string; maxChunk: number }>;
  disconnect(linkId: string): Promise<void>;
  send(linkId: string, base64: string): Promise<void>;
}

/** null when the native module isn't compiled in (Expo Go, web, or iOS before its implementation lands). */
export default requireOptionalNativeModule<ProximityBleModule>('ProximityBle');
