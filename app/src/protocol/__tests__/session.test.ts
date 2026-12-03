/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import { randomBytes as nodeRandom } from 'node:crypto';
import { ExchangeSession, SessionEvent } from '../session';
import { Reassembler, splitMessage } from '../framing';
import { Card } from '../../model/card';

const random = (n: number) => new Uint8Array(nodeRandom(n));
const flush = () => new Promise((r) => setTimeout(r, 0));

const alice: Card = {
  cardId: '11111111-1111-4111-8111-111111111111',
  fullName: 'Alice Example',
  email: 'alice@example.com',
  company: 'Acme',
};
const bob: Card = {
  cardId: '22222222-2222-4222-8222-222222222222',
  fullName: 'Bob Example',
  phone: '+1 555 0100',
  linkedin: 'https://www.linkedin.com/in/bob',
};

/** Two sessions wired through real chunking/reassembly at a small MTU, simulating the GATT link. */
function pair(opts: { chunk?: number; tamper?: (m: Uint8Array, from: 'c' | 'p') => Uint8Array | null } = {}) {
  const chunk = opts.chunk ?? 20;
  const events = { c: [] as SessionEvent[], p: [] as SessionEvent[] };
  const wire = { c: [] as Uint8Array[], p: [] as Uint8Array[] };
  let msgId = 0;
  const reasm = { c: new Reassembler(), p: new Reassembler() };
  let central!: ExchangeSession;
  let peripheral!: ExchangeSession;
  const deliver = async (from: 'c' | 'p', message: Uint8Array) => {
    wire[from].push(message);
    const m = opts.tamper ? opts.tamper(message, from) : message;
    if (!m) return;
    const target = from === 'c' ? peripheral : central;
    const r = from === 'c' ? reasm.p : reasm.c;
    for (const c of splitMessage(msgId++ & 0xff, m, chunk)) {
      const full = r.push(c);
      if (full) void target.receive(full);
    }
  };
  const ct = random(6);
  const pt = random(6);
  central = new ExchangeSession({
    role: 'central', myToken: ct, peerToken: pt, myIntroName: 'Alice', random,
    send: (m) => deliver('c', m), onEvent: (e) => events.c.push(e),
  });
  peripheral = new ExchangeSession({
    role: 'peripheral', myToken: pt, myIntroName: 'Bob', random,
    send: (m) => deliver('p', m), onEvent: (e) => events.p.push(e),
  });
  return { central, peripheral, events, wire };
}

async function settle() {
  for (let i = 0; i < 20; i++) await flush();
}

describe('ExchangeSession', () => {
  it('completes a full mutual exchange over 20-byte chunks', async () => {
    const { central, peripheral, events } = pair();
    await central.start();
    await settle();
    expect(central.phase).toBe('secured');
    expect(peripheral.phase).toBe('secured');
    expect(central.verificationCode).toMatch(/^\d{6}$/);
    expect(central.verificationCode).toBe(peripheral.verificationCode);
    expect(central.sessionIdHex).toBe(peripheral.sessionIdHex);
    expect(central.peerName).toBe('Bob');
    expect(peripheral.peerName).toBe('Alice');

    await central.shareCard(alice);
    await peripheral.shareCard(bob);
    await settle();
    expect(central.peerCard).toEqual(bob);
    expect(peripheral.peerCard).toEqual(alice);

    await central.decide(true);
    await peripheral.decide(true);
    await settle();
    expect(events.c.find((e) => e.type === 'completed')).toMatchObject({ peerCard: bob });
    expect(events.p.find((e) => e.type === 'completed')).toMatchObject({ peerCard: alice });
  });

  it('never puts card data on the wire in plaintext', async () => {
    const { central, peripheral, wire } = pair({ chunk: 180 });
    await central.start();
    await settle();
    await central.shareCard(alice);
    await peripheral.shareCard(bob);
    await settle();
    const all = Buffer.concat([...wire.c, ...wire.p].map((b) => Buffer.from(b))).toString('latin1');
    for (const secret of ['alice@example.com', 'Acme', '555 0100', 'linkedin', 'Alice', 'Bob']) {
      expect(all).not.toContain(secret);
    }
  });

  it('closes both sides when the receiver declines', async () => {
    const { central, peripheral, events } = pair();
    await central.start();
    await settle();
    await central.shareCard(alice);
    await peripheral.shareCard(bob);
    await settle();
    await peripheral.decide(false);
    await settle();
    expect(events.p.at(-1)).toEqual({ type: 'closed', reason: { kind: 'declinedByMe' } });
    expect(events.c.at(-1)).toEqual({ type: 'closed', reason: { kind: 'declinedByPeer' } });
    expect(events.c.some((e) => e.type === 'completed')).toBe(false);
  });

  it('propagates cancel', async () => {
    const { central, events } = pair();
    await central.start();
    await settle();
    await central.cancel();
    await settle();
    expect(events.p.at(-1)).toEqual({ type: 'closed', reason: { kind: 'cancelledByPeer' } });
  });

  it('rejects a replayed secure message', async () => {
    let captured: Uint8Array | undefined;
    const { central, peripheral, events } = pair({
      tamper: (m, from) => {
        if (from === 'c' && m[1] === 0x10 && !captured) captured = m;
        return m;
      },
    });
    await central.start();
    await settle();
    expect(peripheral.phase).toBe('secured');
    await peripheral.receive(captured!); // replay central's INTRO
    await settle();
    expect(events.p.at(-1)).toMatchObject({ type: 'closed', reason: { kind: 'protocolError', code: 'PROTOCOL' } });
  });

  it('fails when ciphertext is tampered with', async () => {
    let n = 0;
    const { central, events } = pair({
      tamper: (m, from) => {
        if (from === 'c' && m[1] === 0x10 && n++ === 0) {
          const t = m.slice();
          t[t.length - 1] ^= 1;
          return t;
        }
        return m;
      },
    });
    await central.start();
    await settle();
    expect(events.p.at(-1)).toMatchObject({ type: 'closed', reason: { kind: 'protocolError' } });
  });

  it('detects a REVEAL that does not match the commitment (key-substitution MITM)', async () => {
    const { central, events } = pair({
      tamper: (m, from) => {
        if (from === 'c' && m[1] === 0x03) {
          const json = JSON.parse(Buffer.from(m.subarray(2)).toString());
          json.pub = Buffer.from(random(32)).toString('base64');
          return new Uint8Array([1, 3, ...Buffer.from(JSON.stringify(json))]);
        }
        return m;
      },
    });
    await central.start();
    await settle();
    expect(events.p.at(-1)).toMatchObject({ type: 'closed', reason: { kind: 'protocolError', code: 'PROTOCOL' } });
  });

  it('rejects an invalid incoming card', async () => {
    const { central, peripheral } = pair();
    await central.start();
    await settle();
    await expect(
      central.shareCard({ ...alice, email: 'not-an-email' } as Card),
    ).rejects.toThrow();
    expect(peripheral.peerCard).toBeUndefined();
  });

  it('refuses to accept before sharing and refuses double share', async () => {
    const { central, peripheral } = pair();
    await central.start();
    await settle();
    await peripheral.shareCard(bob);
    await settle();
    await expect(central.decide(true)).rejects.toThrow(/share your card first/);
    await central.shareCard(alice);
    await expect(central.shareCard(alice)).rejects.toThrow(/already/);
  });

  it('expires a stalled handshake', async () => {
    let t = 0;
    const s = new ExchangeSession({
      role: 'peripheral', myToken: random(6), myIntroName: 'X', random,
      send: async () => undefined, onEvent: () => undefined, now: () => t,
    });
    t = 16_000;
    expect(s.isExpired()).toBe(true);
  });
});

describe('framing', () => {
  it('round-trips messages of many sizes', () => {
    for (const size of [0, 1, 14, 15, 16, 500, 20_000]) {
      const msg = random(size);
      const r = new Reassembler();
      let out: Uint8Array | null = null;
      for (const c of splitMessage(7, msg, 23)) out = r.push(c) ?? out;
      expect(Buffer.from(out!)).toEqual(Buffer.from(msg));
    }
  });
  it('rejects malformed chunks', () => {
    const r = new Reassembler();
    expect(() => r.push(new Uint8Array([1, 0, 5, 0, 2]))).toThrow();
    expect(() => r.push(new Uint8Array([1]))).toThrow();
  });
});
