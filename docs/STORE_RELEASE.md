# Store release checklist

## Google Play (first)

### One-time setup
- Google Play Console developer account (US$25, one-time). A **personal** account created after Nov 2023 must run a
  **closed test with at least 12 testers for 14 days** before production access is granted. An organisation
  account (needs a D-U-N-S number) skips that.
- expo.dev account (free) for EAS builds. `eas init` writes `extra.eas.projectId` into `app/app.json`.
- Let **Play App Signing** manage the key (default). If Google sign-in is revived later, register the Play
  app-signing SHA-1 in an Android OAuth client.

### Builds
```
eas build -p android --profile preview      # APK for testing on two phones
eas build -p android --profile production   # AAB for the Play Console
```
Package name: `com.businesscards.app` (cannot change after the first upload).

### Store listing
| Field | Value |
|---|---|
| App icon | `docs/store/play-icon-512.png` |
| Feature graphic | `docs/store/play-feature-graphic-1024x500.png` |
| Screenshots | at least 2 phone screenshots (take from the preview build) |
| Short description | Swap business cards by bringing two phones together. |
| Category | Business |
| Contact email | plantparkgroup@gmail.com |
| Privacy policy | https://cards.dofida.in/privacy |

### App content declarations
- **Account deletion URL:** https://cards.dofida.in/delete-account (deletion is also inside the app:
  Profile → Delete account → short reason MCQ → confirm. The reason is stored without the email in the admin
  panel's "Deleted accounts" page).
- **Ads:** No ads.
- **Target audience:** 18+ (business use). Not designed for children.
- **Content rating:** complete the IARC questionnaire. The app has no user-generated public feed, gambling or
  violence. The card exchange is between people in person, so answer "users can share information" = yes.
- **Government / financial / health features:** none.
- **Data safety form:**

| Data type | Collected | Shared | Purpose | Optional |
|---|---|---|---|---|
| Name, email, phone (account) | Yes | No | Account management | Required |
| Business card fields the user shares to the web | Yes | No (only when the user enables the public link) | App functionality | Optional |
| Crash logs / diagnostics | Yes | No | Analytics, bug fixing | Required |
| Device or other IDs (random install ID) | Yes | No | Analytics | Required |
| Location | **No**. Bluetooth scan uses `neverForLocation`; precise location is only requested on Android 11 and below, as the OS requires for BLE scanning, and is never read or stored. |
| Contacts | **No**. Saving uses the system "Add contact" screen; the app has no contacts permission. |

  Data is encrypted in transit (HTTPS). Users can request deletion (in app and via the URL above).

- **Permissions in the final manifest:** INTERNET, VIBRATE, BLUETOOTH_SCAN (neverForLocation),
  BLUETOOTH_ADVERTISE, BLUETOOTH_CONNECT, and legacy BLUETOOTH / BLUETOOTH_ADMIN / ACCESS_FINE_LOCATION limited
  to `maxSdkVersion 30`. Camera, microphone, storage, contacts, overlay and background location are blocked in
  `app.json`.

### Release tracks
1. Internal testing (up to 100 testers, minutes to review).
2. Closed testing (12+ testers × 14 days for new personal accounts).
3. Production.

## Apple App Store (later)
- Apple Developer Program: US$99/year.
- iOS needs a CoreBluetooth implementation of the `proximity-ble` module (Android-only today).
- iPhone only (`supportsTablet: false`).
- If any third-party login (Google) is offered on iOS, **Sign in with Apple** must also be offered.
- Paid subscriptions must use **In-App Purchase** on iOS (and Google Play Billing on Android).
- In-app account deletion already exists (Apple guideline 5.1.1(v)).
- Encryption export compliance: the app uses standard crypto (X25519/AES-GCM/HTTPS), which qualifies for the
  exemption; set `ITSAppUsesNonExemptEncryption` accordingly when the iOS build is prepared.
- Fill in App Privacy "nutrition labels" with the same answers as the Play Data safety table.
- `NSBluetoothAlwaysUsageDescription` text must explain the card exchange.
