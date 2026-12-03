# BCX v1 — Business Card eXchange over BLE

This is the contract between the Android and iOS apps. The cryptography and message logic are
implemented once in TypeScript (`app/src/protocol/`) and shared by both platforms; the native
modules (`app/modules/proximity-ble/`) only move bytes. Any change here requires bumping
`PROTOCOL_VERSION` (`app/src/protocol/constants.ts`).

## 1. GATT layout

| Item | UUID | Properties |
|---|---|---|
| Service | `f301bca8-fa8e-4c37-bc5f-a6ffdaa6e9ef` | primary |
| RX characteristic (central → peripheral) | `24d70cd7-dd1e-4422-9d82-544dfa7b51ac` | Write (with response) |
| TX characteristic (peripheral → central) | `f4dcddc8-0ffa-41e5-8e72-be629f5cc663` | Notify (+ CCCD `0x2902`) |

Every phone in "Connect" mode is **both** a peripheral (GATT server + advertising) and a central
(scanner + GATT client). A link is "up" when the central has subscribed to TX notifications.
The central requests ATT MTU 247; chunk size = negotiated MTU − 3 (minimum 20).

## 2. Discovery (advertising)

A fresh random 6-byte **token** is generated every time the user taps Connect. Advertisements
contain **no personal data** — only the service UUID and the token.

| Advertiser | Main packet | Scan response |
|---|---|---|
| Android | flags + 128-bit service UUID (21/31 B) | Service Data keyed by the service UUID = token (24/31 B). No device name. |
| iOS (planned) | `CBAdvertisementDataServiceUUIDsKey` = service | `CBAdvertisementDataLocalNameKey` = `"bx" + hex(token)` |

iOS apps cannot advertise service data, so scanners accept the token from **either** Service Data
or a Local Name matching `^bx[0-9a-f]{12}$`. Scanners filter on the service UUID, so unrelated
Bluetooth devices are never shown.

Scanners de-duplicate by token (BLE addresses rotate), smooth RSSI with an EMA (α = 0.35) and drop
devices not seen for 6 s.

## 3. Choosing who connects

* **Manual:** tapping a phone in the Nearby list connects to it (we become central).
* **Automatic ("bring phones together"):** when exactly one device is above the RSSI threshold
  (default −60 dBm, user-adjustable) for ≥ 1.2 s, the phone with the **lexicographically lower
  token** connects. The higher-token phone waits 4 s for the incoming connection, then connects
  itself (covers phones that can't advertise).
* **Simultaneous connections:** if a HELLO arrives from a peer we are already connecting to as
  central, the link initiated by the lower token wins; the other is dropped. Any other incoming
  HELLO while a session is active is rejected with `ERROR {code:"BUSY"}`.
* Incoming handshakes are rate limited to 6 per minute.

RSSI is an estimate only; it varies with phone model, orientation, cases and surroundings.

## 4. Framing

Each protocol message is split into chunks that fit one GATT write/notification:

```
chunk = msgId (u8) | index (u16 BE) | count (u16 BE) | data
```

Chunks are sent one at a time (write-with-response / notification-sent acknowledgement).
Messages > 64 KiB are rejected; incomplete messages are discarded after 10 s.

## 5. Messages

```
message = version (u8 = 0x01) | type (u8) | body
```

| Type | Name | Direction | Body (JSON unless noted; byte fields base64) |
|---|---|---|---|
| `0x01` | HELLO | C → P | `{token: 6B, commit: 32B}` |
| `0x02` | HELLO_ACK | P → C | `{token: 6B, pub: 32B, nonce: 16B}` |
| `0x03` | REVEAL | C → P | `{pub: 32B, nonce: 16B}` |
| `0x10` | SECURE | both | `counter (u64 BE) | AES-256-GCM ciphertext+tag` |
| `0x7f` | ERROR | both | `{code}` — only before keys exist |

## 6. Handshake and keys

1. Central generates an ephemeral X25519 key pair and 16-byte nonce; sends HELLO with
   `commit = SHA-256("BCX1" ‖ "-commit" ‖ pubC ‖ nonceC)`.
2. Peripheral replies HELLO_ACK with its ephemeral `pubP`, `nonceP`.
3. Central sends REVEAL (`pubC`, `nonceC`); peripheral checks it against the commitment.
   The commitment stops a man-in-the-middle from choosing keys after seeing the other side's,
   so it cannot grind keys to make both verification codes match.
4. Both compute:
   ```
   shared = X25519(priv, peerPub)          (all-zero result rejected)
   salt   = SHA-256(nonceC ‖ nonceP)
   info   = "BCX1" ‖ pubC ‖ pubP ‖ tokenC ‖ tokenP
   okm    = HKDF-SHA256(shared, salt, info, 84)
   kC2P = okm[0..32]   kP2C = okm[32..64]
   code = u32be(okm[64..68]) mod 1 000 000   → 6-digit verification code
   sessionId = okm[68..84]                    (never transmitted)
   ```
5. Each side sends an encrypted `INTRO` (first name only). The channel is "secured" when both
   INTROs decrypt, which also confirms both sides derived the same keys (same session).
   Both screens show the 6-digit code so users can confirm they're paired with each other.

**SECURE encryption:** AES-256-GCM, key = per-direction key, 12-byte nonce = `00 00 00 dir | counter`
(dir 1 = C→P, 2 = P→C), AAD = `version ‖ type ‖ counter`. Counters start at 0 and must strictly
increase; a repeated or lower counter (replay/reorder) or a failed tag closes the session.

Libraries: `@noble/curves` (X25519), `@noble/hashes` (SHA-256, HKDF), `@noble/ciphers` (AES-GCM) —
audited, widely used; no custom cryptography.

## 7. Encrypted application messages

```json
{"t":"INTRO","name":"Alice"}
{"t":"CARD","card":{...}}          // sender consent: sent only after the user taps Share
{"t":"DECISION","accept":true}      // receiver consent, after previewing the card
{"t":"DONE"}                        // completion acknowledgement before disconnect
{"t":"CANCEL"}
{"t":"ERROR","code":"BUSY|VERSION|PROTOCOL|TIMEOUT|RATE_LIMITED|INVALID_DATA"}
```

`card` is validated against a strict schema on receipt (`app/src/model/card.ts`): unknown keys are
rejected; URLs must be http(s); LinkedIn/Instagram links must be on those domains; photos must be
`data:image/jpeg|png;base64` ≤ 24 KiB.

**Completion rule:** an exchange completes — and the contact is saved — only when both cards were
sent **and** both users sent `DECISION accept:true`. A decline from either side discards both cards.
`CARD` and `DECISION` may each be received once per session.

## 8. Timeouts

| What | Limit |
|---|---|
| Handshake (HELLO → both INTROs) | 15 s |
| Whole session incl. user decisions | 180 s |
| Discovery without any session | 60 s → "No one nearby" |
| BLE connect | 12 s (one retry) |
| Single chunk send | 5 s |

The app stops scanning, advertising and all links when the user cancels, leaves the screen,
backgrounds the app, Bluetooth turns off, or a session ends.
