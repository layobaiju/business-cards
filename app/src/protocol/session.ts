import { TIMEOUTS, TOKEN_BYTES, PROTOCOL_VERSION } from './constants';
import { concat, equalBytes, RandomBytes, toHex, utf8Decode, utf8Encode } from './bytes';
import {
  commitment,
  deriveSessionKeys,
  generateKeyPair,
  KeyPair,
  open,
  readU64,
  seal,
  SessionKeys,
  writeU64,
} from './crypto';
import {
  decodeEnvelope,
  encodeEnvelope,
  encodeJson,
  ErrorCode,
  helloAckSchema,
  helloSchema,
  MsgType,
  parseJson,
  plainErrorSchema,
  revealSchema,
  SecureMessage,
  secureMessageSchema,
} from './messages';
import { Card, cardSchema } from '../model/card';

export type Role = 'central' | 'peripheral';

export type SessionPhase =
  | 'handshaking'
  | 'secured' // keys agreed + both INTROs exchanged
  | 'completed'
  | 'closed';

export type SessionEvent =
  | { type: 'peerHello'; peerToken: Uint8Array } // peripheral only: who is connecting
  | { type: 'secured'; peerName: string; verificationCode: string }
  | { type: 'peerCard'; card: Card }
  | { type: 'peerDecision'; accept: boolean }
  | { type: 'completed'; peerCard: Card }
  | { type: 'peerDone' }
  | { type: 'closed'; reason: CloseReason };

export type CloseReason =
  | { kind: 'declinedByMe' }
  | { kind: 'declinedByPeer' }
  | { kind: 'cancelledByMe' }
  | { kind: 'cancelledByPeer' }
  | { kind: 'peerError'; code: string }
  | { kind: 'protocolError'; code: ErrorCode; detail: string }
  | { kind: 'expired' };

export interface SessionOptions {
  role: Role;
  myToken: Uint8Array;
  /** Central knows the peer token from the advertisement; peripheral learns it from HELLO. */
  peerToken?: Uint8Array;
  /** Short display name revealed after the secure channel is up (never in advertisements). */
  myIntroName: string;
  random: RandomBytes;
  /** Deliver one whole protocol message to the peer (the link layer chunks it). */
  send: (message: Uint8Array) => Promise<void>;
  onEvent: (e: SessionEvent) => void;
  now?: () => number;
}

class ProtocolError extends Error {
  constructor(public code: ErrorCode, detail: string) {
    super(detail);
  }
}

/**
 * Transport-agnostic BCX v1 session. One instance per BLE link.
 * Feed it complete messages with receive(); it emits SessionEvents.
 */
export class ExchangeSession {
  readonly role: Role;
  phase: SessionPhase = 'handshaking';
  verificationCode?: string;
  peerName?: string;
  peerToken?: Uint8Array;
  peerCard?: Card;

  private readonly myToken: Uint8Array;
  private readonly keyPair: KeyPair;
  private readonly myNonce: Uint8Array;
  private readonly startedAt: number;
  private readonly now: () => number;
  private keys?: SessionKeys;
  private peerCommit?: Uint8Array; // peripheral: from HELLO
  private sendCounter = 0;
  private lastRecvCounter = -1;
  private myCardSent = false;
  private myDecision?: boolean;
  private peerDecision?: boolean;
  private introSent = false;
  private peerIntroReceived = false;
  private sendChain: Promise<void> = Promise.resolve();

  constructor(private opts: SessionOptions) {
    if (opts.myToken.length !== TOKEN_BYTES) throw new Error('bad token');
    this.role = opts.role;
    this.myToken = opts.myToken;
    this.peerToken = opts.peerToken;
    this.now = opts.now ?? Date.now;
    this.startedAt = this.now();
    this.keyPair = generateKeyPair(opts.random);
    this.myNonce = opts.random(16);
  }

  get isOpen() {
    return this.phase !== 'closed' && this.phase !== 'completed';
  }

  get hasSharedCard() {
    return this.myCardSent;
  }

  get sessionIdHex() {
    return this.keys ? toHex(this.keys.sessionId) : undefined;
  }

  isExpired(): boolean {
    const age = this.now() - this.startedAt;
    if (this.phase === 'handshaking') return age > TIMEOUTS.handshakeMs;
    return age > TIMEOUTS.sessionMs;
  }

  /** Central only: begin the handshake. */
  async start(): Promise<void> {
    if (this.role !== 'central') throw new Error('only central starts');
    await this.rawSend(
      encodeJson(MsgType.Hello, {
        token: this.myToken,
        commit: commitment(this.keyPair.publicKey, this.myNonce),
      }),
    );
  }

  private recvChain: Promise<void> = Promise.resolve();

  /** Handle one complete, reassembled message from the peer. Messages are processed strictly in order. Never throws. */
  receive(message: Uint8Array): Promise<void> {
    this.recvChain = this.recvChain.then(() => this.process(message));
    return this.recvChain;
  }

  private async process(message: Uint8Array): Promise<void> {
    if (this.phase === 'closed') return;
    try {
      if (this.isExpired()) throw new ProtocolError('TIMEOUT', 'session expired');
      const { version, type, body } = decodeEnvelope(message);
      if (version !== PROTOCOL_VERSION) throw new ProtocolError('VERSION', `unsupported version ${version}`);
      switch (type) {
        case MsgType.Hello:
          return await this.onHello(body);
        case MsgType.HelloAck:
          return await this.onHelloAck(body);
        case MsgType.Reveal:
          return await this.onReveal(body);
        case MsgType.Secure:
          return await this.onSecure(body);
        case MsgType.Error: {
          const { code } = parseJson(plainErrorSchema, body);
          return this.close({ kind: 'peerError', code });
        }
        default:
          throw new ProtocolError('PROTOCOL', `unknown message type ${type}`);
      }
    } catch (e) {
      const err =
        e instanceof ProtocolError ? e : new ProtocolError('INVALID_DATA', e instanceof Error ? e.message : String(e));
      await this.fail(err);
    }
  }

  /** Send our selected card (sender consent). */
  async shareCard(card: Card): Promise<void> {
    this.requireSecured();
    if (this.myCardSent) throw new Error('card already shared');
    const valid = cardSchema.parse(card);
    this.myCardSent = true;
    await this.sendSecure({ t: 'CARD', card: valid });
  }

  /** Accept or decline the peer's card (receiver consent). */
  async decide(accept: boolean): Promise<void> {
    this.requireSecured();
    if (!this.peerCard) throw new Error('no card to decide on');
    if (!this.myCardSent && accept) throw new Error('share your card first');
    if (this.myDecision !== undefined) return;
    this.myDecision = accept;
    await this.sendSecure({ t: 'DECISION', accept });
    if (!accept) return this.close({ kind: 'declinedByMe' });
    this.checkComplete();
  }

  async sendDone(): Promise<void> {
    if (this.keys) await this.sendSecure({ t: 'DONE' }).catch(() => undefined);
  }

  async cancel(): Promise<void> {
    if (!this.isOpen) return;
    if (this.keys) await this.sendSecure({ t: 'CANCEL' }).catch(() => undefined);
    this.close({ kind: 'cancelledByMe' });
  }

  /** Called by the link layer when the BLE link drops. */
  linkLost() {
    if (this.isOpen) this.close({ kind: 'protocolError', code: 'PROTOCOL', detail: 'connection lost' });
  }

  // ---- handshake ----

  private async onHello(body: Uint8Array) {
    if (this.role !== 'peripheral' || this.peerCommit) throw new ProtocolError('PROTOCOL', 'unexpected HELLO');
    const hello = parseJson(helloSchema, body);
    if (equalBytes(hello.token, this.myToken)) throw new ProtocolError('PROTOCOL', 'token collision');
    this.peerToken = hello.token;
    this.peerCommit = hello.commit;
    this.opts.onEvent({ type: 'peerHello', peerToken: hello.token });
    if (!this.isOpen) return; // controller may reject (BUSY / duplicate link)
    await this.rawSend(
      encodeJson(MsgType.HelloAck, { token: this.myToken, pub: this.keyPair.publicKey, nonce: this.myNonce }),
    );
  }

  private peripheralPub?: Uint8Array;
  private peripheralNonce?: Uint8Array;

  private async onHelloAck(body: Uint8Array) {
    if (this.role !== 'central' || this.keys) throw new ProtocolError('PROTOCOL', 'unexpected HELLO_ACK');
    const ack = parseJson(helloAckSchema, body);
    if (this.peerToken && !equalBytes(this.peerToken, ack.token)) {
      throw new ProtocolError('PROTOCOL', 'peer token mismatch');
    }
    this.peerToken = ack.token;
    this.peripheralPub = ack.pub;
    this.peripheralNonce = ack.nonce;
    await this.rawSend(encodeJson(MsgType.Reveal, { pub: this.keyPair.publicKey, nonce: this.myNonce }));
    this.keys = deriveSessionKeys({
      myPrivateKey: this.keyPair.privateKey,
      peerPublicKey: ack.pub,
      centralPublicKey: this.keyPair.publicKey,
      peripheralPublicKey: ack.pub,
      centralNonce: this.myNonce,
      peripheralNonce: ack.nonce,
      centralToken: this.myToken,
      peripheralToken: ack.token,
    });
    this.verificationCode = this.keys.verificationCode;
    await this.sendIntro();
  }

  private async onReveal(body: Uint8Array) {
    if (this.role !== 'peripheral' || !this.peerCommit || this.keys) {
      throw new ProtocolError('PROTOCOL', 'unexpected REVEAL');
    }
    const reveal = parseJson(revealSchema, body);
    if (!equalBytes(commitment(reveal.pub, reveal.nonce), this.peerCommit)) {
      throw new ProtocolError('PROTOCOL', 'commitment mismatch');
    }
    this.keys = deriveSessionKeys({
      myPrivateKey: this.keyPair.privateKey,
      peerPublicKey: reveal.pub,
      centralPublicKey: reveal.pub,
      peripheralPublicKey: this.keyPair.publicKey,
      centralNonce: reveal.nonce,
      peripheralNonce: this.myNonce,
      centralToken: this.peerToken!,
      peripheralToken: this.myToken,
    });
    this.verificationCode = this.keys.verificationCode;
    await this.sendIntro();
  }

  private async sendIntro() {
    this.introSent = true;
    await this.sendSecure({ t: 'INTRO', name: this.opts.myIntroName.trim().slice(0, 60) || 'Someone' });
    this.maybeSecured();
  }

  private maybeSecured() {
    if (this.introSent && this.peerIntroReceived && this.phase === 'handshaking') {
      this.phase = 'secured';
      this.opts.onEvent({ type: 'secured', peerName: this.peerName!, verificationCode: this.verificationCode! });
    }
  }

  // ---- secure channel ----

  private get sendDir(): 1 | 2 {
    return this.role === 'central' ? 1 : 2;
  }

  private async sendSecure(msg: SecureMessage) {
    if (!this.keys) throw new Error('no secure channel');
    const key = this.role === 'central' ? this.keys.centralToPeripheral : this.keys.peripheralToCentral;
    const counter = this.sendCounter++;
    const header = new Uint8Array(8);
    writeU64(header, 0, counter);
    const aad = concat(new Uint8Array([PROTOCOL_VERSION, MsgType.Secure]), header);
    const ct = seal(key, this.sendDir, counter, aad, utf8Encode(JSON.stringify(msg)));
    await this.rawSend(encodeEnvelope(MsgType.Secure, concat(header, ct)));
  }

  private async onSecure(body: Uint8Array) {
    if (!this.keys) throw new ProtocolError('PROTOCOL', 'secure message before handshake');
    if (body.length < 8 + 16) throw new ProtocolError('PROTOCOL', 'secure message too short');
    const counter = readU64(body, 0);
    if (counter <= this.lastRecvCounter) throw new ProtocolError('PROTOCOL', 'replayed or reordered message');
    const key = this.role === 'central' ? this.keys.peripheralToCentral : this.keys.centralToPeripheral;
    const peerDir: 1 | 2 = this.role === 'central' ? 2 : 1;
    const aad = concat(new Uint8Array([PROTOCOL_VERSION, MsgType.Secure]), body.subarray(0, 8));
    let plain: Uint8Array;
    try {
      plain = open(key, peerDir, counter, aad, body.subarray(8));
    } catch {
      throw new ProtocolError('PROTOCOL', 'decryption failed');
    }
    this.lastRecvCounter = counter;
    const msg = secureMessageSchema.parse(JSON.parse(utf8Decode(plain)));
    switch (msg.t) {
      case 'INTRO':
        if (this.peerIntroReceived) throw new ProtocolError('PROTOCOL', 'duplicate INTRO');
        this.peerIntroReceived = true;
        this.peerName = msg.name;
        return this.maybeSecured();
      case 'CARD':
        this.requireSecured();
        if (this.peerCard) throw new ProtocolError('PROTOCOL', 'duplicate CARD');
        this.peerCard = msg.card;
        this.opts.onEvent({ type: 'peerCard', card: msg.card });
        return;
      case 'DECISION':
        this.requireSecured();
        if (this.peerDecision !== undefined) throw new ProtocolError('PROTOCOL', 'duplicate DECISION');
        if (!this.myCardSent) throw new ProtocolError('PROTOCOL', 'DECISION before CARD');
        this.peerDecision = msg.accept;
        this.opts.onEvent({ type: 'peerDecision', accept: msg.accept });
        if (!msg.accept) return this.close({ kind: 'declinedByPeer' });
        return this.checkComplete();
      case 'DONE':
        this.opts.onEvent({ type: 'peerDone' });
        return;
      case 'CANCEL':
        return this.close({ kind: 'cancelledByPeer' });
      case 'ERROR':
        return this.close({ kind: 'peerError', code: msg.code });
    }
  }

  private checkComplete() {
    if (this.phase === 'secured' && this.myDecision === true && this.peerDecision === true && this.peerCard) {
      this.phase = 'completed';
      this.opts.onEvent({ type: 'completed', peerCard: this.peerCard });
    }
  }

  private requireSecured() {
    if (this.phase !== 'secured') throw new ProtocolError('PROTOCOL', `not allowed in phase ${this.phase}`);
  }

  private async fail(err: ProtocolError) {
    if (this.phase === 'closed') return;
    try {
      if (this.keys) await this.sendSecure({ t: 'ERROR', code: err.code });
      else await this.rawSend(encodeJson(MsgType.Error, { code: err.code }));
    } catch {
      /* link may already be gone */
    }
    this.close({ kind: 'protocolError', code: err.code, detail: err.message });
  }

  /** Reject a connecting peer before the handshake (e.g. BUSY). */
  async reject(code: ErrorCode) {
    try {
      await this.rawSend(encodeJson(MsgType.Error, { code }));
    } catch {
      /* ignore */
    }
    this.close({ kind: 'protocolError', code, detail: 'rejected locally' });
  }

  private close(reason: CloseReason) {
    if (this.phase === 'closed') return;
    this.phase = 'closed';
    this.opts.onEvent({ type: 'closed', reason });
  }

  /** Serialise sends so chunks of different messages never interleave. */
  private rawSend(message: Uint8Array): Promise<void> {
    const p = this.sendChain.then(() => this.opts.send(message));
    this.sendChain = p.catch(() => undefined);
    return p;
  }
}
