# Testing

## Automated (run in CI or locally)

```bash
cd app && npm test && npm run typecheck          # protocol, crypto, framing, card validation, de-dup
cd backend && TEST_DATABASE_URL=postgres://… npm test   # API integration tests (resets that DB)
```

The protocol tests run two real `ExchangeSession`s against each other through the real
chunking/reassembly at a 20-byte MTU, and cover: full mutual exchange, no plaintext card data on
the wire, decline, cancel, replayed message, tampered ciphertext, commitment mismatch (MITM key
substitution), invalid cards, double-share and handshake expiry. These are test harnesses only —
the production app has no mock Bluetooth path.

## Building the Android app for physical devices

The app uses a custom native module, so it **cannot run in Expo Go**. Build a development client:

**Option A — EAS cloud build (no Android Studio needed):**
```bash
cd app
npx eas-cli@latest login
npx eas-cli@latest build --profile development --platform android
```
Install the APK from the link on both phones, then run `npx expo start --dev-client` and open
the app on each phone (same Wi-Fi as your computer is needed only for the JS dev server, not for
the exchange). For a standalone APK without the dev server use `--profile preview`.

**Option B — local build:** install Android Studio + SDK, plug in a phone with USB debugging, then
`cd app && npx expo run:android`.

Before testing, set `expo.extra.apiUrl` in `app/app.json` to your deployed API.

## Physical-device test plan

Use at least two Android phones, ideally different manufacturers and Android versions (one ≤ 11
and one ≥ 12). Record the phone models, Android versions and results in the table.

| # | Scenario | Steps | Expected |
|---|---|---|---|
| 1 | Happy path, auto-connect | Both open app → Connect → hold phones back-to-back | Within ~5 s both show "Connected with <first name>" and the **same 6-digit code**. Share → preview → Accept on both → success screen on both; card appears in Cards list. |
| 2 | Manual pick | Phones ~1 m apart (below threshold) → tap the phone in Nearby list | Same as 1. |
| 3 | Only one presses Connect | A taps Connect, B doesn't | A sees nobody; after 60 s "No one nearby". |
| 4 | Multiple phones | 3 phones in Connect, two held together | The pair holding together connects; the third shows in the Nearby list and gets "busy" if it tries to join. |
| 5 | Decline | B taps Decline on preview | B returns; A sees "Declined". Neither saves anything. |
| 6 | Don't share | A taps "Don't share" on the selection screen | B sees "Cancelled". |
| 7 | Repeat exchange | Repeat #1 with the same pair | No duplicate card; detail shows 2 exchanges and updated info. |
| 8 | Bluetooth off during discovery | Turn Bluetooth off in quick settings while searching | "Bluetooth is off" screen; nothing stuck. |
| 9 | Interrupted transfer | Walk phones apart / turn BT off on B during preview | Both end with "Connection lost" or "Cancelled"; nothing saved. |
| 10 | Permission denied then granted | Deny "Nearby devices" → error → Try again → Allow | Works on retry. Deny twice → "Open settings" flow. |
| 11 | Backgrounded | Press Home on A during the exchange | A stops ("Exchange stopped"); B sees "Connection lost"/"Cancelled". |
| 12 | Reopen after interruption | After 9 or 11, tap Try again on both | New exchange works (new tokens, new code). |
| 13 | Android ≤ 11, Location off | Turn off Location, tap Connect | "Turn on Location" screen. |
| 14 | Timeout | Connect, then leave the selection screen open > 3 min | "Timed out" on both. |
| 15 | Offline | Airplane mode + Bluetooth on, exchange | Exchange works; card saved locally. Backup syncs later when online (if enabled). |
| 16 | Threshold | Change Proximity threshold in My card, retry #1 at different distances | Auto-connect distance changes accordingly (roughly — RSSI varies by phone). |

### Device combinations

| Device A | Device B | Status |
|---|---|---|
| Android | Android | Implemented — **needs physical-device verification** |
| iPhone | iPhone | iOS module not implemented yet |
| iPhone | Android | iOS module not implemented yet |
| Android | iPhone | iOS module not implemented yet |

Useful logs: `adb logcat -s ProximityBle` shows native BLE events (advertise/scan failures, GATT status codes).
