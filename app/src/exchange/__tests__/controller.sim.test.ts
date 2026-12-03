/// <reference types="node" />
/**
 * Simulation: two real ExchangeControllers (two "phones") talking through an in-memory radio
 * that mimics the native module's contract (scan reports, GATT links, chunk delivery).
 * Test harness only — production code has no fake Bluetooth path.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';

vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove() {} }) },
  Platform: { OS: 'android', Version: 34 },
  PermissionsAndroid: {
    PERMISSIONS: { BLUETOOTH_SCAN: 's', BLUETOOTH_CONNECT: 'c', BLUETOOTH_ADVERTISE: 'a', ACCESS_FINE_LOCATION: 'l' },
    RESULTS: { GRANTED: 'granted', NEVER_ASK_AGAIN: 'never_ask_again' },
    requestMultiple: async (p: string[]) => Object.fromEntries(p.map((x) => [x, 'granted'])),
  },
}));
vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(randomBytes(n)) }));

type Listener = (e: any) => void;

class Air {
  radios: Radio[] = [];
  timer?: ReturnType<typeof setInterval>;
  constructor() {
    this.timer = setInterval(() => {
      for (const a of this.radios) for (const b of this.radios) {
        if (a !== b && a.started && b.started) a.emit('onDeviceFound', { deviceId: b.address, tokenHex: b.tokenHex, rssi: -48 });
      }
    }, 100);
  }
  find(address: string) {
    return this.radios.find((r) => r.address === address)!;
  }
  stop() {
    clearInterval(this.timer);
  }
}

class Radio {
  listeners = new Map<string, Set<Listener>>();
  started = false;
  tokenHex = '';
  links = new Set<string>();
  sent: string[] = [];
  constructor(public air: Air, public address: string) {
    air.radios.push(this);
  }
  emit(name: string, e: any) {
    this.listeners.get(name)?.forEach((l) => l(e));
  }
  addListener(name: string, fn: Listener) {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name)!.add(fn);
    return { remove: () => this.listeners.get(name)?.delete(fn) };
  }
  getAdapterState() {
    return { supported: true, enabled: true, advertiseSupported: true };
  }
  isLocationServiceEnabled() {
    return true;
  }
  requestEnable() {
    return true;
  }
  async start(o: { tokenHex: string }) {
    this.tokenHex = o.tokenHex;
    this.started = true;
    return this.getAdapterState();
  }
  async stop() {
    this.started = false;
    for (const l of [...this.links]) await this.disconnect(l);
  }
  async connect(address: string) {
    await new Promise((r) => setTimeout(r, 30)); // connection setup latency
    const peer = this.air.find(address);
    if (!peer.started) throw Object.assign(new Error('gatt 133'), { code: 'gatt_133' });
    const mine = `c:${address}`;
    const theirs = `p:${this.address}`;
    this.links.add(mine);
    peer.links.add(theirs);
    peer.emit('onLinkUp', { linkId: theirs, role: 'peripheral', maxChunk: 20 });
    this.emit('onLinkUp', { linkId: mine, role: 'central', maxChunk: 20 });
    return { linkId: mine, maxChunk: 20 };
  }
  private resolve(linkId: string) {
    const [role, addr] = [linkId[0], linkId.slice(2)];
    return { peer: this.air.find(addr), peerLink: `${role === 'c' ? 'p' : 'c'}:${this.address}` };
  }
  async disconnect(linkId: string) {
    if (!this.links.delete(linkId)) return;
    const { peer, peerLink } = this.resolve(linkId);
    this.emit('onLinkDown', { linkId, reason: 'local' });
    if (peer.links.delete(peerLink)) setTimeout(() => peer.emit('onLinkDown', { linkId: peerLink, reason: 'remote' }), 1);
  }
  async send(linkId: string, base64: string) {
    if (!this.links.has(linkId)) throw new Error('not connected');
    const { peer, peerLink } = this.resolve(linkId);
    this.sent.push(base64);
    await new Promise((r) => setTimeout(r, 1));
    if (peer.links.has(peerLink)) peer.emit('onData', { linkId: peerLink, base64 });
  }
}

async function makePhone(air: Air, address: string, name: string, cardId: string) {
  const radio = new Radio(air, address);
  vi.resetModules();
  vi.doMock('../../../modules/proximity-ble', () => ({ default: radio }));
  const mod = await import('../controller');
  const saved: any[] = [];
  mod.exchange.configure({ rssiThreshold: -60, onCompleted: async (card) => void saved.push(card) });
  const card = { cardId, fullName: `${name} Example`, email: `${name.toLowerCase()}@example.com` };
  return { radio, ctl: mod.exchange, store: mod.useExchange, saved, card, name };
}

const until = async (cond: () => boolean, ms = 8000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition');
    await new Promise((r) => setTimeout(r, 20));
  }
};

let air: Air;
afterEach(() => air?.stop());

async function twoPhones() {
  air = new Air();
  const a = await makePhone(air, 'AA:AA', 'Alice', '11111111-1111-4111-8111-111111111111');
  const b = await makePhone(air, 'BB:BB', 'Bob', '22222222-2222-4222-8222-222222222222');
  await a.ctl.start(a.name);
  await b.ctl.start(b.name);
  return { a, b };
}

async function shareAndAccept(a: Awaited<ReturnType<typeof makePhone>>, b: typeof a) {
  await until(() => a.store.getState().phase === 'secured' && b.store.getState().phase === 'secured');
  expect(a.store.getState().verificationCode).toBe(b.store.getState().verificationCode);
  expect(a.store.getState().peerName).toBe('Bob');
  expect(b.store.getState().peerName).toBe('Alice');
  await a.ctl.shareCard(a.card);
  await b.ctl.shareCard(b.card);
  await until(() => a.store.getState().phase === 'reviewing' && b.store.getState().phase === 'reviewing');
  await a.ctl.decide(true);
  await b.ctl.decide(true);
  await until(() => a.store.getState().phase === 'completed' && b.store.getState().phase === 'completed');
}

describe('two phones (simulated radio)', () => {
  it('auto-connects when held together and exchanges cards', async () => {
    const { a, b } = await twoPhones();
    await shareAndAccept(a, b);
    expect(a.saved).toEqual([b.card]);
    expect(b.saved).toEqual([a.card]);
    // nothing personal ever left a phone unencrypted
    const wire = Buffer.concat([...a.radio.sent, ...b.radio.sent].map((s) => Buffer.from(s, 'base64'))).toString('latin1');
    expect(wire).not.toContain('example.com');
  }, 15_000);

  it('survives both users tapping Connect on each other at the same moment', async () => {
    const { a, b } = await twoPhones();
    await until(() => a.store.getState().nearby.length > 0 && b.store.getState().nearby.length > 0);
    const ta = a.store.getState().nearby[0].tokenHex;
    const tb = b.store.getState().nearby[0].tokenHex;
    await Promise.all([a.ctl.connect(ta), b.ctl.connect(tb)]);
    await shareAndAccept(a, b);
    expect(a.saved).toHaveLength(1);
    expect(b.saved).toHaveLength(1);
  }, 15_000);

  it('saves nothing when one side declines', async () => {
    const { a, b } = await twoPhones();
    await until(() => a.store.getState().phase === 'secured' && b.store.getState().phase === 'secured');
    await a.ctl.shareCard(a.card);
    await b.ctl.shareCard(b.card);
    await until(() => b.store.getState().phase === 'reviewing');
    await b.ctl.decide(false);
    await until(() => a.store.getState().phase === 'error');
    expect(a.store.getState().error?.kind).toBe('declinedByPeer');
    expect(a.saved).toHaveLength(0);
    expect(b.saved).toHaveLength(0);
  }, 15_000);

  it('reports an interruption when the link drops mid-exchange', async () => {
    const { a, b } = await twoPhones();
    await until(() => a.store.getState().phase === 'secured' && b.store.getState().phase === 'secured');
    await b.radio.stop(); // e.g. Bluetooth switched off / out of range
    await until(() => a.store.getState().phase === 'error');
    expect(a.store.getState().error?.kind).toBe('interrupted');
    expect(a.saved).toHaveLength(0);
  }, 15_000);
});
