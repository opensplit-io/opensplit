# OpenSplit for Android

A native Android app (Kotlin, Jetpack Compose, Material 3) with the same
screens and the same banana-on-black look as the iOS app.

- `app/src/main/java/io/opensplit/app/money/` – the money math, ported from
  `packages/core`. `VectorTest` runs the shared vectors in
  `packages/test-vectors`, the same files the web and iOS run.
- `core/` – API client (bearer token encrypted with the Android Keystore,
  disk cache for offline start), app state, offline outbox, live updates,
  sign-in (Credential Manager: Google and passkeys), Google Play Billing.
- `ui/` – theme, shared components and the screens.
- `widget/` – the home screen balance widget (Glance).

The launcher icon and the in-app mark are rendered from the iOS icon
document: `python3 apps/ios/scripts/make-glass-icon.py --android`.

## Build and run

Needs JDK 21 and the Android SDK (platform 37.2, build tools 37).

```sh
cd apps/android
echo "sdk.dir=$HOME/Library/Android/sdk" > local.properties
./gradlew :app:testDebugUnitTest      # money math against the shared vectors
./gradlew :app:assembleDebug          # app/build/outputs/apk/debug/app-debug.apk
```

The debug build talks to the local dev server through the emulator's host
address, `http://10.0.2.2:5173`. Start the dev server (`pnpm dev` in
`apps/web`), install the APK, and use "Demo sign-in". For another server:
`./gradlew :app:assembleDebug -PapiBase=https://example.ts.net`.

`scripts/ui.sh` taps, types and takes screenshots on a running emulator, for
quick smoke tests.

## Before release

- **Google sign-in.** Create an Android OAuth client in Google Cloud for
  `io.opensplit.app` with the SHA-1 of each signing key (debug, upload, Play
  app signing). The app asks for an ID token for the web client; the server
  accepts it.
- **Passkeys and app links.** Set `ANDROID_CERT_SHA256` (comma-separated
  SHA-256 fingerprints of the signing keys) on the Worker. It fills
  `/.well-known/assetlinks.json` and lets the server accept passkeys made in
  the app. Passkeys need a real HTTPS domain, so they do not work against
  the local dev server.
- **Receipt credits.** Create the one-time product `receipts_100` in Play Console and set the
  Play secrets described in `docs/billing.md`.
- **Release signing.** Add a signing config for the upload key; the release
  build already points at `https://opensplit.io`.
