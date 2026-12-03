import { AppState, AppStateStatus, Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import { create } from 'zustand';
import ProximityBle from '../../modules/proximity-ble';
import type { EventSubscription } from 'expo';
import { BleLink } from '../ble/link';
import { NearbyDevice, NearbyTracker } from '../ble/proximity';
import { needsLocationServices, requestBlePermissions } from '../ble/permissions';
import { compareBytes, fromHex, toHex } from '../protocol/bytes';
import { RX_CHAR_UUID, SERVICE_UUID, TIMEOUTS, TOKEN_BYTES, TX_CHAR_UUID } from '../protocol/constants';
import { CloseReason, ExchangeSession, SessionEvent } from '../protocol/session';
import { Card } from '../model/card';

export type ExchangePhase =
  | 'idle'
  | 'starting'
  | 'discovering' // scanning + advertising
  | 'connecting'
  | 'handshaking'
  | 'secured' // channel up, peer identified, choose what to share
  | 'waitingPeerCard'
  | 'reviewing' // preview peer's card, accept/decline
  | 'waitingPeerDecision'
  | 'completed'
  | 'error';

export type ExchangeErrorKind =
  | 'unsupported'
  | 'bluetoothOff'
  | 'permissionDenied'
  | 'permissionBlocked'
  | 'locationOff'
  | 'noDevices'
  | 'connectFailed'
  | 'timeout'
  | 'interrupted'
  | 'declinedByPeer'
  | 'cancelledByPeer'
  | 'busy'
  | 'protocol'
  | 'backgrounded';

export interface ExchangeState {
  phase: ExchangePhase;
  nearby: NearbyDevice[];
  rssiThreshold: number;
  advertising: boolean;
  peerName?: string;
  verificationCode?: string;
  peerCard?: Card;
  completedAt?: string;
  error?: { kind: ExchangeErrorKind; detail?: string };
  /** true while waiting for the lower-token peer to connect to us. */
  waitingForPeer: boolean;
}

const initial: ExchangeState = {
  phase: 'idle',
  nearby: [],
  rssiThreshold: -60,
  advertising: false,
  waitingForPeer: false,
};

export const useExchange = create<ExchangeState>(() => initial);
const set = (p: Partial<ExchangeState>) => useExchange.setState(p);
const get = () => useExchange.getState();

const random = (n: number) => Crypto.getRandomBytes(n);

/** Max incoming handshakes accepted per minute (protects against connection floods). */
const MAX_INCOMING_PER_MINUTE = 6;

/**
 * Orchestrates one "Connect" session: permissions -> BLE advertise+scan -> pick peer ->
 * link -> BCX session -> consent -> save. Exactly one active exchange at a time.
 */
class ExchangeController {
  private subs: EventSubscription[] = [];
  private tracker = new NearbyTracker();
  private myToken: Uint8Array = new Uint8Array(TOKEN_BYTES);
  private myIntroName = '';
  private links = new Map<string, BleLink>();
  private active?: { link: BleLink; session: ExchangeSession };
  private timers: ReturnType<typeof setInterval>[] = [];
  private discoveryDeadline = 0;
  private incomingTimes: number[] = [];
  private connectingTo?: string;
  private tieBreakSince = new Map<string, number>();
  private appStateSub?: { remove(): void };
  private onCompleted?: (card: Card, at: Date) => Promise<void>;

  configure(opts: { rssiThreshold: number; onCompleted: (card: Card, at: Date) => Promise<void> }) {
    this.tracker.rssiThreshold = opts.rssiThreshold;
    this.onCompleted = opts.onCompleted;
    set({ rssiThreshold: opts.rssiThreshold });
  }

  setRssiThreshold(v: number) {
    this.tracker.rssiThreshold = v;
    set({ rssiThreshold: v });
  }

  // ------------------------------------------------------------------ start / stop

  async start(introName: string): Promise<void> {
    if (get().phase !== 'idle' && get().phase !== 'error' && get().phase !== 'completed') return;
    await this.teardown();
    useExchange.setState({ ...initial, rssiThreshold: this.tracker.rssiThreshold, phase: 'starting' });
    this.myIntroName = introName;

    if (!ProximityBle) {
      return this.fail('unsupported', Platform.OS === 'ios' ? 'iOS support is not built yet.' : 'Native BLE module missing — use a development build, not Expo Go.');
    }
    const state0 = ProximityBle.getAdapterState();
    if (!state0.supported) return this.fail('unsupported', 'This phone does not support Bluetooth Low Energy.');

    const perm = await requestBlePermissions();
    if (perm !== 'granted') return this.fail(perm === 'blocked' ? 'permissionBlocked' : 'permissionDenied');
    if (!ProximityBle.getAdapterState().enabled) {
      ProximityBle.requestEnable();
      return this.fail('bluetoothOff');
    }
    if (needsLocationServices() && !ProximityBle.isLocationServiceEnabled()) return this.fail('locationOff');

    this.myToken = random(TOKEN_BYTES);
    this.subscribe();
    try {
      const s = await ProximityBle.start({
        serviceUuid: SERVICE_UUID,
        rxUuid: RX_CHAR_UUID,
        txUuid: TX_CHAR_UUID,
        tokenHex: toHex(this.myToken),
      });
      set({ advertising: s.advertiseSupported });
    } catch (e: any) {
      return this.fail(e?.code === 'BLUETOOTH_OFF' ? 'bluetoothOff' : 'unsupported', e?.message);
    }
    if (get().phase !== 'starting') return; // cancelled meanwhile
    this.discoveryDeadline = Date.now() + TIMEOUTS.discoveryMs;
    set({ phase: 'discovering' });
    this.timers.push(setInterval(() => this.tick(), 500));
    this.appStateSub = AppState.addEventListener('change', this.onAppState);
  }

  /** User pressed Cancel / left the screen. */
  async cancel(): Promise<void> {
    const session = this.active?.session;
    if (session?.isOpen) await session.cancel();
    await this.teardown();
    useExchange.setState({ ...initial, rssiThreshold: this.tracker.rssiThreshold });
  }

  private async teardown() {
    this.timers.forEach(clearInterval);
    this.timers = [];
    this.subs.forEach((s) => s.remove());
    this.subs = [];
    this.appStateSub?.remove();
    this.appStateSub = undefined;
    this.links.forEach((l) => l.close());
    this.links.clear();
    this.active = undefined;
    this.connectingTo = undefined;
    this.tieBreakSince.clear();
    this.lostRaceTo.clear();
    this.tracker.clear();
    await ProximityBle?.stop().catch(() => undefined);
  }

  private async fail(kind: ExchangeErrorKind, detail?: string) {
    await this.teardown();
    set({ phase: 'error', error: { kind, detail }, waitingForPeer: false });
  }

  private onAppState = (s: AppStateStatus) => {
    // MVP: exchanges run in the foreground only. Background BLE is restricted on both OSes.
    if (s === 'background') {
      const session = this.active?.session;
      void session?.cancel();
      void this.fail('backgrounded');
    }
  };

  // ------------------------------------------------------------------ native events

  private subscribe() {
    const m = ProximityBle!;
    this.subs.push(
      m.addListener('onAdapterState', (e) => {
        if (!e.enabled && get().phase !== 'idle' && get().phase !== 'error') void this.fail('bluetoothOff');
      }),
      m.addListener('onAdvertising', (e) => set({ advertising: e.advertising })),
      m.addListener('onScanFailed', (e) => void this.fail('unsupported', `Scan failed (${e.error})`)),
      m.addListener('onDeviceFound', (e) => {
        if (e.tokenHex === toHex(this.myToken)) return;
        this.tracker.report(e);
      }),
      m.addListener('onLinkUp', (e) => this.onLinkUp(e.linkId, e.role, e.maxChunk)),
      m.addListener('onLinkDown', (e) => this.onLinkDown(e.linkId)),
      m.addListener('onData', (e) => this.links.get(e.linkId)?.handleData(e.base64)),
    );
  }

  private tick() {
    this.tracker.prune();
    set({ nearby: this.tracker.list() });
    const phase = get().phase;
    if (phase === 'discovering') {
      if (Date.now() > this.discoveryDeadline && !this.active) return void this.fail('noDevices');
      this.maybeAutoConnect();
    }
    // Drop incoming links that never completed a handshake (or lost the race).
    for (const l of this.links.values()) {
      if (l !== this.active?.link && l.session?.isExpired()) {
        l.close();
        this.links.delete(l.linkId);
      }
    }
    const s = this.active?.session;
    if (s && s.isOpen && s.isExpired()) {
      void s.cancel();
      void this.fail('timeout');
    }
  }

  /**
   * "Bring phones together": if exactly one device is close, connect automatically.
   * Both phones see each other, so only the LOWER token initiates; the higher token waits
   * TIMEOUTS.tieBreakWaitMs (the peer may be unable to see us) before initiating itself.
   */
  private maybeAutoConnect() {
    if (this.active || this.connectingTo) return;
    const d = this.tracker.soleCloseDevice();
    if (!d) {
      set({ waitingForPeer: false });
      return;
    }
    const peerToken = fromHex(d.tokenHex);
    if (compareBytes(this.myToken, peerToken) < 0) {
      void this.connect(d.tokenHex);
      return;
    }
    const since = this.tieBreakSince.get(d.tokenHex) ?? Date.now();
    this.tieBreakSince.set(d.tokenHex, since);
    set({ waitingForPeer: true });
    if (Date.now() - since > TIMEOUTS.tieBreakWaitMs) void this.connect(d.tokenHex);
  }

  // ------------------------------------------------------------------ connecting

  /** Initiate as central (manual tap on a device, or auto-connect). */
  async connect(tokenHex: string): Promise<void> {
    if (this.active || this.connectingTo) return;
    const d = this.tracker.list().find((x) => x.tokenHex === tokenHex);
    if (!d || !ProximityBle) return;
    this.connectingTo = tokenHex;
    set({ phase: 'connecting', waitingForPeer: false });
    let attempt = 0;
    while (attempt < 2) {
      attempt++;
      try {
        const { linkId, maxChunk } = await ProximityBle.connect(d.deviceId);
        // onLinkUp event may already have created the link; make sure it exists with the peer token
        this.ensureCentralSession(linkId, maxChunk, fromHex(tokenHex));
        return;
      } catch (e: any) {
        // An incoming connection from the same peer may have won the race; that's fine.
        if (this.active) return;
        if (attempt >= 2 || get().phase !== 'connecting') {
          this.connectingTo = undefined;
          set({ phase: 'discovering' });
          this.discoveryDeadline = Date.now() + TIMEOUTS.discoveryMs;
          this.tieBreakSince.clear();
          if (e?.code !== 'ALREADY_CONNECTED') set({ error: { kind: 'connectFailed', detail: e?.message } });
          return;
        }
      }
    }
  }

  private onLinkUp(linkId: string, role: 'central' | 'peripheral', maxChunk: number) {
    if (role === 'central') {
      if (this.connectingTo && !this.active) this.ensureCentralSession(linkId, maxChunk, fromHex(this.connectingTo));
      else if (!this.links.has(linkId)) void ProximityBle?.disconnect(linkId); // lost the race / cancelled
      return;
    }
    // Incoming connection: rate limit, then wait for HELLO to learn who it is.
    const now = Date.now();
    this.incomingTimes = this.incomingTimes.filter((t) => now - t < 60_000);
    if (this.incomingTimes.length >= MAX_INCOMING_PER_MINUTE) {
      void ProximityBle?.disconnect(linkId);
      return;
    }
    this.incomingTimes.push(now);
    const link = this.makeLink(linkId, 'peripheral', maxChunk);
    let session!: ExchangeSession;
    session = new ExchangeSession({
      role: 'peripheral',
      myToken: this.myToken,
      myIntroName: this.myIntroName,
      random,
      send: (m) => link.send(m),
      onEvent: (e) => this.onSessionEvent(link, session, e),
    });
    link.session = session;
  }

  private ensureCentralSession(linkId: string, maxChunk: number, peerToken: Uint8Array) {
    if (this.links.has(linkId)) return;
    if (this.active) {
      void ProximityBle?.disconnect(linkId);
      return;
    }
    const link = this.makeLink(linkId, 'central', maxChunk);
    let session!: ExchangeSession;
    session = new ExchangeSession({
      role: 'central',
      myToken: this.myToken,
      peerToken,
      myIntroName: this.myIntroName,
      random,
      send: (m) => link.send(m),
      onEvent: (e) => this.onSessionEvent(link, session, e),
    });
    link.session = session;
    this.active = { link, session };
    this.connectingTo = undefined;
    set({ phase: 'handshaking' });
    session.start().catch(() => this.onLinkDown(linkId));
  }

  private makeLink(linkId: string, role: 'central' | 'peripheral', maxChunk: number) {
    const link: BleLink = new BleLink(
      linkId,
      role,
      maxChunk,
      (msg) => void link.session?.receive(msg),
      () => {
        link.session?.linkLost();
      },
    );
    this.links.set(linkId, link);
    return link;
  }

  private onLinkDown(linkId: string) {
    const link = this.links.get(linkId);
    if (!link) return;
    this.links.delete(linkId);
    link.closed = true;
    const session = link.session;
    if (this.active?.link === link) {
      if (get().phase === 'completed') return;
      session?.linkLost(); // emits closed -> error 'interrupted'
    }
  }

  // ------------------------------------------------------------------ session events

  private onSessionEvent(link: BleLink, session: ExchangeSession, e: SessionEvent) {
    switch (e.type) {
      case 'peerHello': {
        // Peripheral side: decide whether to accept this incoming handshake.
        if (this.active && this.active.session !== session) {
          const current = this.active;
          const samePeer =
            current.session.peerToken && compareBytes(current.session.peerToken, e.peerToken) === 0;
          // Both phones connected to each other simultaneously: keep the link initiated by the
          // LOWER token. If the peer's token is lower, its connection wins and ours is dropped.
          if (samePeer && current.link.role === 'central' && current.session.phase === 'handshaking' &&
              compareBytes(e.peerToken, this.myToken) < 0) {
            // Update bookkeeping BEFORE closing so the resulting link-down event is ignored.
            this.active = { link, session };
            this.links.delete(current.link.linkId);
            current.link.close();
            set({ phase: 'handshaking' });
            return;
          }
          void session.reject('BUSY').finally(() => link.close());
          return;
        }
        // Our own outgoing connection is still being set up. Apply the same rule as above so both
        // phones independently keep the SAME link (the one initiated by the lower token).
        if (!this.active && this.connectingTo) {
          const peerIsLower = compareBytes(e.peerToken, this.myToken) < 0;
          if (this.connectingTo !== toHex(e.peerToken) || !peerIsLower) {
            void session.reject('BUSY').finally(() => link.close());
            return;
          }
          // The peer's connection wins; our pending outgoing link is dropped when it comes up.
        }
        this.active = { link, session };
        this.connectingTo = undefined;
        set({ phase: 'handshaking' });
        return;
      }
      case 'secured':
        if (this.active?.session !== session) return;
        set({ phase: 'secured', peerName: e.peerName, verificationCode: e.verificationCode });
        return;
      case 'peerCard':
        if (this.active?.session !== session) return;
        set({ peerCard: e.card });
        if (session.hasSharedCard && get().phase === 'waitingPeerCard') set({ phase: 'reviewing' });
        return;
      case 'peerDecision':
        return;
      case 'completed':
        void this.finish(link, session, e.peerCard);
        return;
      case 'peerDone':
        return;
      case 'closed':
        if (this.active?.session !== session) {
          this.links.delete(link.linkId);
          link.close();
          return;
        }
        if (this.lostTieBreak(link, session, e.reason)) return;
        void this.onSessionClosed(e.reason);
        return;
    }
  }

  private lostRaceTo = new Set<string>();

  /**
   * Both phones connected to each other at once and the peer (lower token) rejected OUR link with
   * BUSY because its own link wins. That isn't an error: drop our link and wait for the peer's
   * HELLO on the incoming link. Only tolerated once per peer, so a genuinely busy phone still
   * surfaces as "busy".
   */
  private lostTieBreak(link: BleLink, session: ExchangeSession, reason: CloseReason): boolean {
    const peer = session.peerToken;
    if (reason.kind !== 'peerError' || reason.code !== 'BUSY' || link.role !== 'central' || !peer) return false;
    const key = toHex(peer);
    if (compareBytes(peer, this.myToken) >= 0 || this.lostRaceTo.has(key)) return false;
    this.lostRaceTo.add(key);
    this.active = undefined;
    this.connectingTo = undefined;
    this.links.delete(link.linkId);
    link.close();
    this.tieBreakSince.set(key, Date.now());
    this.discoveryDeadline = Date.now() + TIMEOUTS.discoveryMs;
    set({ phase: 'discovering', waitingForPeer: true });
    return true;
  }

  private async onSessionClosed(reason: CloseReason) {
    switch (reason.kind) {
      case 'cancelledByMe':
      case 'declinedByMe':
        await this.teardown();
        useExchange.setState({ ...initial, rssiThreshold: this.tracker.rssiThreshold });
        return;
      case 'declinedByPeer':
        return this.fail('declinedByPeer');
      case 'cancelledByPeer':
        return this.fail('cancelledByPeer');
      case 'expired':
        return this.fail('timeout');
      case 'peerError':
        return this.fail(reason.code === 'BUSY' ? 'busy' : 'protocol', reason.code);
      case 'protocolError':
        if (reason.detail === 'connection lost') return this.fail('interrupted');
        if (reason.code === 'TIMEOUT') return this.fail('timeout');
        return this.fail('protocol', reason.detail);
    }
  }

  private async finish(link: BleLink, session: ExchangeSession, card: Card) {
    const at = new Date();
    try {
      await this.onCompleted?.(card, at);
    } catch (e) {
      await session.cancel();
      return this.fail('protocol', 'Could not save contact: ' + String(e));
    }
    set({ phase: 'completed', completedAt: at.toISOString(), peerCard: card });
    await session.sendDone();
    // Give the peer a moment to receive our final messages before dropping the link.
    setTimeout(() => void this.teardown(), 1500);
  }

  // ------------------------------------------------------------------ user actions

  async shareCard(card: Card) {
    const s = this.active?.session;
    if (!s || get().phase !== 'secured') return;
    await s.shareCard(card);
    set({ phase: s.peerCard ? 'reviewing' : 'waitingPeerCard' });
  }

  async declineBeforeSharing() {
    await this.cancel();
  }

  async decide(accept: boolean) {
    const s = this.active?.session;
    if (!s || get().phase !== 'reviewing') return;
    if (accept) set({ phase: 'waitingPeerDecision' });
    await s.decide(accept);
  }

  reset() {
    void this.cancel();
  }
}

export const exchange = new ExchangeController();
