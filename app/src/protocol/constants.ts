/**
 * BCX — Business Card eXchange protocol, version 1.
 * These values are the contract between the Android and iOS implementations.
 * See docs/PROTOCOL.md. Never change them without bumping PROTOCOL_VERSION.
 */
export const PROTOCOL_VERSION = 1;

/** Primary GATT service, advertised by every app instance while "Connect" is active. */
export const SERVICE_UUID = 'f301bca8-fa8e-4c37-bc5f-a6ffdaa6e9ef';
/** Central -> Peripheral. Write (with response). */
export const RX_CHAR_UUID = '24d70cd7-dd1e-4422-9d82-544dfa7b51ac';
/** Peripheral -> Central. Notify. */
export const TX_CHAR_UUID = 'f4dcddc8-0ffa-41e5-8e72-be629f5cc663';

/** Random discovery token length in bytes (rotates on every Connect press). */
export const TOKEN_BYTES = 6;
/** iOS cannot advertise service data, so iOS advertises LocalName = prefix + hex(token). */
export const LOCAL_NAME_PREFIX = 'bx';

/** Max reassembled message size (bytes). */
export const MAX_MESSAGE_BYTES = 64 * 1024;
/** Max encoded profile photo size (bytes of JPEG/PNG, before base64). */
export const MAX_PHOTO_BYTES = 24 * 1024;

export const TIMEOUTS = {
  /** Handshake (HELLO -> REVEAL -> both INTROs) must complete within this. */
  handshakeMs: 15_000,
  /** Whole session lifetime, including human decisions. */
  sessionMs: 180_000,
  /** Discovery gives up with "no nearby users" after this. */
  discoveryMs: 60_000,
  /** A discovered device is dropped if not seen again within this. */
  staleDeviceMs: 6_000,
  /** If both sides see each other, the higher token waits this long for the lower token to connect. */
  tieBreakWaitMs: 4_000,
  /** Partially received message is discarded after this. */
  reassemblyMs: 10_000,
};

/** Default RSSI threshold (dBm). An ESTIMATE of "phones held close together", not a distance. */
export const DEFAULT_RSSI_THRESHOLD = -60;
