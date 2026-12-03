import { z } from 'zod';
import { PROTOCOL_VERSION, TOKEN_BYTES } from './constants';
import { concat, fromBase64, toBase64, utf8Decode, utf8Encode } from './bytes';
import { cardSchema } from '../model/card';

/** Envelope: version(u8) | type(u8) | body */
export enum MsgType {
  Hello = 0x01, // C->P plaintext JSON {token, commit}
  HelloAck = 0x02, // P->C plaintext JSON {token, pub, nonce}
  Reveal = 0x03, // C->P plaintext JSON {pub, nonce}
  Secure = 0x10, // either direction: counter(u64 BE) | AES-GCM ciphertext
  Error = 0x7f, // plaintext JSON {code} — only before a secure channel exists
}

const b64 = (len: number) =>
  z.string().max(200).transform((s, ctx) => {
    try {
      const b = fromBase64(s);
      if (b.length !== len) throw new Error();
      return b;
    } catch {
      ctx.addIssue({ code: 'custom', message: `expected ${len} bytes` });
      return z.NEVER;
    }
  });

export const helloSchema = z.object({ token: b64(TOKEN_BYTES), commit: b64(32) }).strict();
export const helloAckSchema = z.object({ token: b64(TOKEN_BYTES), pub: b64(32), nonce: b64(16) }).strict();
export const revealSchema = z.object({ pub: b64(32), nonce: b64(16) }).strict();
export const plainErrorSchema = z.object({ code: z.string().max(32) }).strict();

export const ERROR_CODES = ['BUSY', 'VERSION', 'PROTOCOL', 'TIMEOUT', 'RATE_LIMITED', 'INVALID_DATA'] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** Messages inside the encrypted channel. */
export const secureMessageSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('INTRO'), name: z.string().trim().min(1).max(60) }).strict(),
  z.object({ t: z.literal('CARD'), card: cardSchema }).strict(),
  z.object({ t: z.literal('DECISION'), accept: z.boolean() }).strict(),
  z.object({ t: z.literal('DONE') }).strict(),
  z.object({ t: z.literal('CANCEL') }).strict(),
  z.object({ t: z.literal('ERROR'), code: z.enum(ERROR_CODES) }).strict(),
]);
export type SecureMessage = z.infer<typeof secureMessageSchema>;

export function encodeEnvelope(type: MsgType, body: Uint8Array): Uint8Array {
  return concat(new Uint8Array([PROTOCOL_VERSION, type]), body);
}

export function decodeEnvelope(msg: Uint8Array): { version: number; type: number; body: Uint8Array } {
  if (msg.length < 2) throw new Error('message too short');
  return { version: msg[0], type: msg[1], body: msg.subarray(2) };
}

export function encodeJson(type: MsgType, obj: Record<string, unknown>): Uint8Array {
  const plain: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) plain[k] = v instanceof Uint8Array ? toBase64(v) : v;
  return encodeEnvelope(type, utf8Encode(JSON.stringify(plain)));
}

export function parseJson<T extends z.ZodTypeAny>(schema: T, body: Uint8Array): z.output<T> {
  return schema.parse(JSON.parse(utf8Decode(body)));
}
