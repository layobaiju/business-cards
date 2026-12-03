# Known limitations and platform restrictions

## Status of verification
* **Nothing here has been run on physical phones yet.** The TypeScript protocol is unit tested; the
  Kotlin module compiles against the Android 15 (API 35) framework, but real BLE behaviour must be
  verified with `docs/TESTING.md`. No cross-platform compatibility is claimed until tested.
* **iOS is not implemented yet** (Android first, as requested). The protocol already accounts for iOS
  restrictions (see below), so the iOS module only has to implement the same GATT transport.

## Android
* **Peripheral mode is optional hardware.** Some phones (mostly older/budget) report
  `isMultipleAdvertisementSupported = false`. Those phones can still find and connect to others,
  but can't be found — the app says so, and the tie-break wait lets the other phone connect.
* **Android 11 and lower** need the Location permission **and** system Location switched on to get
  BLE scan results. The app never reads location. Android 12+ uses "Nearby devices" with
  `neverForLocation`.
* **Scan throttling:** Android blocks apps that start scanning more than 5 times in 30 s (scans then
  silently return nothing for a while). The app starts one scan per Connect, but rapidly tapping
  Connect/Cancel repeatedly can trigger it.
* **GATT error 133** is common on some chipsets when connecting; the app retries once, then keeps
  searching.
* The scan response (carrying the token) arrives with active scanning; a device is only listed once
  its token has been seen. This should be verified across manufacturers.

## iOS (for the upcoming implementation)
* Apps **cannot advertise Service Data or Manufacturer Data** — only service UUIDs and a local name.
  BCX therefore carries the token in the Local Name on iOS (`bx<hex>`).
* In the **background**, iOS moves advertised service UUIDs to an Apple-only "overflow area" and drops
  the local name; Android can't see it. Discovery therefore requires the app to be **open in the
  foreground on both phones** (also the MVP requirement).
* iOS hides real MAC addresses and rotates identifiers; we rely on the token, not addresses.

## Proximity
* RSSI is an **estimate**, not a distance. Phone models, cases, hands and orientation can shift it by
  10–20 dB. The threshold is user-adjustable (My card → Proximity), and people can always pick a phone
  manually from the Nearby list.

## Security notes
* The 6-digit verification code protects against a man-in-the-middle **only if users actually compare
  it**; the app shows it on both screens but does not force a confirmation step.
* Before anyone shares a card, the connecting phone learns the other user's **first name** (sent
  inside the encrypted channel). Advertisements contain no personal data.
* Received cards are stored in app storage (AsyncStorage), protected by the OS app sandbox but not
  additionally encrypted. Auth tokens are in the Keychain/Keystore (expo-secure-store).
* Cloud backup of received cards is **off by default**; nothing about other people is uploaded
  unless the user turns it on.

## Product
* Exchanges run only while the Connect screen is open in the foreground; leaving the screen or
  backgrounding the app cancels the exchange.
* Saving to the phone's native contacts opens the system "new contact" form; the user confirms there.
