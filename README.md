# Business Cards — proximity exchange

Two people open the app, tap **Connect**, hold their phones together, see each other's first name and
a matching 6-digit code, choose what to share, preview each other's card, and both accept. No NFC
cards, QR codes, typing numbers or shared Wi-Fi. The exchange runs directly phone-to-phone over
Bluetooth Low Energy and works offline.

```
app/       Expo (React Native, SDK 58) app — Android implemented, iOS next
  src/protocol/   BCX v1 protocol: framing, X25519/HKDF/AES-GCM handshake, session state machine
  src/exchange/   Controller: discovery → connect → consent → save
  src/app/        Screens (Expo Router)
  modules/proximity-ble/   Native BLE transport (Kotlin; Swift to come)
backend/   Standalone Node/Express API (built-in SQLite, no DB server) for your VPS (auth, profile, prefs, contact sync)
docs/      PROTOCOL.md · TESTING.md · LIMITATIONS.md
```

## Flow (matches the sketch)

1. **Cards** (home) — saved cards in **list view** (grid) or **compact view** (wallet stack); the
   top-left menu button switches between them. **Connect** button at the bottom.
2. **Connect** — your profile, the explanation, then a searching animation with a bottom sheet
   (nearby phones + Cancel), like the system NFC pop-up in the sketch.
3. **Nearby** — phones running the app appear with a proximity estimate. Holding two phones together
   connects automatically; you can also tap one.
4. **Share selection** → **Approval preview** → **Success** (both photos, time, shared info, open
   contact, add to phone contacts) — or a specific **error** screen.

## Quick start

```bash
cd app && npm install && npm test && npm run typecheck
npx eas-cli@latest build --profile development --platform android   # cloud build, no Android Studio
```

See `docs/TESTING.md` for the device test plan and `backend/README.md` for VPS deployment.

## Dependencies added

App: `@noble/curves`, `@noble/hashes`, `@noble/ciphers` (audited crypto), `zod` (validation),
`zustand` (state), Expo modules `expo-router`, `expo-secure-store` (tokens), `expo-crypto` (secure
random), `expo-image-picker` + `expo-image-manipulator` (profile photo), `expo-contacts` (optional
"add to phone contacts"), `@react-native-async-storage/async-storage` (local cards),
`expo-dev-client`, `expo-build-properties`. Dev: `vitest`.
Backend: see `backend/README.md`.
