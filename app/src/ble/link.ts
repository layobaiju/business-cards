import ProximityBle from '../../modules/proximity-ble';
import { fromBase64, toBase64 } from '../protocol/bytes';
import { Reassembler, splitMessage } from '../protocol/framing';
import type { ExchangeSession } from '../protocol/session';

/**
 * One BLE link (central or peripheral role) with chunking + reassembly.
 * Chunks are sent strictly one at a time: the native layer resolves send() only after the
 * GATT write response / notification-sent callback.
 */
export class BleLink {
  private reassembler = new Reassembler();
  private nextMsgId = 0;
  private sendQueue: Promise<void> = Promise.resolve();
  closed = false;
  session?: ExchangeSession;

  constructor(
    readonly linkId: string,
    readonly role: 'central' | 'peripheral',
    private maxChunk: number,
    private onMessage: (msg: Uint8Array) => void,
    private onInvalid: (err: Error) => void,
  ) {}

  send(message: Uint8Array): Promise<void> {
    const run = async () => {
      if (this.closed || !ProximityBle) throw new Error('link closed');
      const chunks = splitMessage(this.nextMsgId++ & 0xff, message, Math.min(this.maxChunk, 512));
      for (const c of chunks) {
        if (this.closed) throw new Error('link closed');
        await ProximityBle.send(this.linkId, toBase64(c));
      }
    };
    const p = this.sendQueue.then(run);
    this.sendQueue = p.catch(() => undefined);
    return p;
  }

  handleData(base64: string) {
    if (this.closed) return;
    try {
      const msg = this.reassembler.push(fromBase64(base64));
      if (msg) this.onMessage(msg);
    } catch (e) {
      this.onInvalid(e instanceof Error ? e : new Error(String(e)));
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    void ProximityBle?.disconnect(this.linkId).catch(() => undefined);
  }
}
