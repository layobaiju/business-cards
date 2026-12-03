import { x25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { gcm } from '@noble/ciphers/aes.js';
import { concat, utf8Encode, RandomBytes } from './bytes';

/**
 * Cryptography for BCX v1 — all primitives from the audited @noble libraries:
 *  - X25519 ephemeral key agreement (fresh keys per session)
 *  - SHA-256 commitment (prevents a MITM from grinding keys to match the verification code)
 *  - HKDF-SHA256 key derivation (separate key per direction + verification code + session id)
 *  - AES-256-GCM authenticated encryption with strictly increasing counters (replay protection)
 */

const LABEL = utf8Encode('BCX1');

export interface KeyPair {
  privateKey: Uint8Array;
  publicKey: Uint8Array;
}

export function generateKeyPair(random: RandomBytes): KeyPair {
  const privateKey = random(32);
  if (privateKey.length !== 32) throw new Error('random source failed');
  return { privateKey, publicKey: x25519.getPublicKey(privateKey) };
}

export function commitment(publicKey: Uint8Array, nonce: Uint8Array): Uint8Array {
  return sha256(concat(LABEL, utf8Encode('-commit'), publicKey, nonce));
}

export interface SessionKeys {
  centralToPeripheral: Uint8Array;
  peripheralToCentral: Uint8Array;
  /** 6-digit code both users can compare on screen. */
  verificationCode: string;
  /** 16-byte id both sides compute identically; never transmitted. */
  sessionId: Uint8Array;
}

export function deriveSessionKeys(params: {
  myPrivateKey: Uint8Array;
  peerPublicKey: Uint8Array;
  centralPublicKey: Uint8Array;
  peripheralPublicKey: Uint8Array;
  centralNonce: Uint8Array;
  peripheralNonce: Uint8Array;
  centralToken: Uint8Array;
  peripheralToken: Uint8Array;
}): SessionKeys {
  const shared = x25519.getSharedSecret(params.myPrivateKey, params.peerPublicKey);
  if (shared.every((b) => b === 0)) throw new Error('invalid peer public key');
  const salt = sha256(concat(params.centralNonce, params.peripheralNonce));
  const info = concat(
    LABEL,
    params.centralPublicKey,
    params.peripheralPublicKey,
    params.centralToken,
    params.peripheralToken,
  );
  const okm = hkdf(sha256, shared, salt, info, 32 + 32 + 4 + 16);
  const sas = ((okm[64] << 24) | (okm[65] << 16) | (okm[66] << 8) | okm[67]) >>> 0;
  return {
    centralToPeripheral: okm.slice(0, 32),
    peripheralToCentral: okm.slice(32, 64),
    verificationCode: String(sas % 1_000_000).padStart(6, '0'),
    sessionId: okm.slice(68, 84),
  };
}

function nonceFor(direction: 1 | 2, counter: number): Uint8Array {
  const n = new Uint8Array(12);
  n[3] = direction;
  writeU64(n, 4, counter);
  return n;
}

export function writeU64(buf: Uint8Array, offset: number, value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('bad counter');
  const hi = Math.floor(value / 0x1_0000_0000);
  const lo = value >>> 0;
  buf[offset] = hi >>> 24;
  buf[offset + 1] = (hi >>> 16) & 255;
  buf[offset + 2] = (hi >>> 8) & 255;
  buf[offset + 3] = hi & 255;
  buf[offset + 4] = lo >>> 24;
  buf[offset + 5] = (lo >>> 16) & 255;
  buf[offset + 6] = (lo >>> 8) & 255;
  buf[offset + 7] = lo & 255;
}

export function readU64(buf: Uint8Array, offset: number): number {
  const hi = ((buf[offset] << 24) | (buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3]) >>> 0;
  const lo = ((buf[offset + 4] << 24) | (buf[offset + 5] << 16) | (buf[offset + 6] << 8) | buf[offset + 7]) >>> 0;
  const v = hi * 0x1_0000_0000 + lo;
  if (!Number.isSafeInteger(v)) throw new Error('counter overflow');
  return v;
}

export function seal(key: Uint8Array, direction: 1 | 2, counter: number, aad: Uint8Array, plaintext: Uint8Array) {
  return gcm(key, nonceFor(direction, counter), aad).encrypt(plaintext);
}

export function open(key: Uint8Array, direction: 1 | 2, counter: number, aad: Uint8Array, ciphertext: Uint8Array) {
  return gcm(key, nonceFor(direction, counter), aad).decrypt(ciphertext);
}
