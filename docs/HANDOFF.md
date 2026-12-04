# Project status / handoff notes

Read this first when continuing work in a new session.

## What exists
- `app/`: Expo (SDK 58, React Native 0.88, Expo Router) Android app. BLE card exchange via the local
  Kotlin module `app/modules/proximity-ble` (protocol in `docs/PROTOCOL.md`). CNG: never edit
  `app/android` by hand; change `app.json` or config plugins in `app/plugins/`.
- `backend/`: Node 22 + Express 5 + SQLite (`node:sqlite`), no Docker, no Postgres. Live at
  https://cards.dofida.in on the owner's VPS as systemd service `business-cards-api` (127.0.0.1:4100,
  nginx + certbot). Other apps run on that VPS: never touch them. Deploy/update:
  `cd /opt/business-cards && git pull && bash backend/deploy/install.sh`.
- Admin panel (website only, not in the app): https://cards.dofida.in/admin. Users, installs, bugs,
  deleted accounts (with feedback reason), free period / billing settings. Admin accounts are
  created with `backend/deploy/admin.sh`. Never put passwords in the repo.
- Website: `/`, `/privacy`, `/delete-account`, public cards at `/c/:slug`.
- Store: `docs/STORE_RELEASE.md` (Play Store checklist, Data safety answers, App Store notes),
  icons/feature graphic in `docs/store/`.

## Decisions made by the owner
- Sign-up: name, email, phone and password (strong-password rules); sign in with email or phone.
  One account per email and per phone. No OTP. Google sign-in postponed (button hidden while
  `extra.googleWebClientId` is empty).
- Free for a period now (`free_days` setting); monthly subscription later (Google Play Billing).
- In-app account deletion after a short reason MCQ, recorded in the admin panel.
- App opens with the exchange pop-up (bottom sheet, Cancel), then "Our visiting cards" with a
  list/compact toggle (owner's sketch).
- Android first, iOS later (iPhone only).

## Building the APK on Windows
Prereqs: Node 22, Android Studio. In PowerShell:
```
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
cd app
npm ci --legacy-peer-deps
npx expo run:android --variant release      # installs on the running emulator / phone
```
If Windows complains about long paths, copy the project to a short path like `D:\bc`.
Release builds are signed with the debug key unless `BC_UPLOAD_STORE_FILE`,
`BC_UPLOAD_STORE_PASSWORD`, `BC_UPLOAD_KEY_ALIAS` and `BC_UPLOAD_KEY_PASSWORD` are set in
`%USERPROFILE%\.gradle\gradle.properties` (see `app/plugins/withReleaseSigning.js`).
For the Play Store: `cd app/android && .\gradlew bundleRelease` gives an AAB.

## Pending
1. Owner: update the VPS (command above) so account deletion is live (migration 004).
2. Owner: test on the emulator (UI only, no Bluetooth there) and on two real phones (exchange).
3. Owner: create the Play upload key (keytool from Android Studio's `jbr\bin`), keep it private,
   then build the AAB.
4. Owner: Play Console account (US$25), closed test with 12 testers for 14 days.
5. Open question: limit one account to one phone at a time? Currently unlimited.
6. Later: Google Play Billing, iOS CoreBluetooth module + Sign in with Apple + IAP, Google sign-in.

## Checks
- Backend: `cd backend && npm test` (23 tests).
- App: `cd app && npx tsc --noEmit && npm test`.
