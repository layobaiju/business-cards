import { MAX_MESSAGE_BYTES, TIMEOUTS } from './constants';

/**
 * Transport framing. A protocol message is split into chunks that each fit in one
 * GATT write / notification (ATT_MTU - 3 bytes).
 *
 * Chunk = msgId(u8) | index(u16 BE) | count(u16 BE) | data
 */
export const CHUNK_HEADER_BYTES = 5;
/** Smallest usable chunk: default ATT MTU 23 - 3. */
export const MIN_CHUNK_BYTES = 20;

export function splitMessage(msgId: number, message: Uint8Array, maxChunkBytes: number): Uint8Array[] {
  if (maxChunkBytes < MIN_CHUNK_BYTES) throw new Error('chunk size too small');
  if (message.length > MAX_MESSAGE_BYTES) throw new Error('message too large');
  const dataPer = maxChunkBytes - CHUNK_HEADER_BYTES;
  const count = Math.max(1, Math.ceil(message.length / dataPer));
  if (count > 0xffff) throw new Error('too many chunks');
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const data = message.subarray(i * dataPer, Math.min(message.length, (i + 1) * dataPer));
    const c = new Uint8Array(CHUNK_HEADER_BYTES + data.length);
    c[0] = msgId & 0xff;
    c[1] = (i >> 8) & 0xff;
    c[2] = i & 0xff;
    c[3] = (count >> 8) & 0xff;
    c[4] = count & 0xff;
    c.set(data, CHUNK_HEADER_BYTES);
    chunks.push(c);
  }
  return chunks;
}

interface Pending {
  count: number;
  parts: (Uint8Array | undefined)[];
  received: number;
  bytes: number;
  startedAt: number;
}

/** Reassembles chunks per link. Chunks of one message arrive in order on GATT, but we don't rely on it. */
export class Reassembler {
  private pending = new Map<number, Pending>();
  constructor(private now: () => number = Date.now) {}

  /** Returns a complete message, or null if more chunks are needed. Throws on malformed input. */
  push(chunk: Uint8Array): Uint8Array | null {
    if (chunk.length < CHUNK_HEADER_BYTES) throw new Error('chunk too short');
    this.expire();
    const msgId = chunk[0];
    const index = (chunk[1] << 8) | chunk[2];
    const count = (chunk[3] << 8) | chunk[4];
    if (count === 0 || index >= count) throw new Error('bad chunk index');
    let p = this.pending.get(msgId);
    if (!p || p.count !== count) {
      p = { count, parts: new Array(count), received: 0, bytes: 0, startedAt: this.now() };
      this.pending.set(msgId, p);
    }
    if (p.parts[index]) return null; // duplicate chunk
    const data = chunk.slice(CHUNK_HEADER_BYTES);
    p.bytes += data.length;
    if (p.bytes > MAX_MESSAGE_BYTES) {
      this.pending.delete(msgId);
      throw new Error('message too large');
    }
    p.parts[index] = data;
    p.received++;
    if (p.received < count) return null;
    this.pending.delete(msgId);
    const out = new Uint8Array(p.bytes);
    let o = 0;
    for (const part of p.parts) {
      out.set(part!, o);
      o += part!.length;
    }
    return out;
  }

  private expire() {
    const t = this.now();
    for (const [id, p] of this.pending) {
      if (t - p.startedAt > TIMEOUTS.reassemblyMs) this.pending.delete(id);
    }
  }
}
