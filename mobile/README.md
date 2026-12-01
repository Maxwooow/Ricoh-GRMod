# GR Mod for Android, iPhone and iPad

The GR Mod app on the phone: the same UI as the desktop app (`../ui`, built with `vite --mode android`), with two
ways out instead of a memory card:

- **Push to camera** (GR IV family only: GR IV, HDF, Monochrome): over Bluetooth and Wi-Fi, the way GR WORLD does.
  The file has to be for the camera's base version or a newer one (1.20 → 1.20, 1.11 → 1.21); an older one is refused,
  as the camera itself refuses it.
- **Save to phone**: `Download/GR Mod/fwdc248b.bin` (MediaStore), to copy to a card by other means. Every model.

The official firmware is downloaded on the phone (Ricoh's site, SHA-256 checked; the list of releases in
`Ricoh.java` and `Ricoh.swift` is written from `releases.json` at the root, as the desktop app's is); GR Mod firmware is built in the WebView by `../core`, exactly as on the desktop.

## Layout

- `www/` is build output (gitignored): `npm run ui` builds `../ui` into it.
- `android/` is the Capacitor 8 project. The native side is in
  `android/app/src/main/java/io/github/maxwooow/grmod/push/`:
  - `GrCameraPlugin` — everything the UI calls (`ui/src/host-android.ts`, `ui/src/camera.tsx`): permissions,
    camera scan, push session, app storage (settings, downloaded firmware), Ricoh downloads, saving to Downloads,
    sharing the push log.
  - `PushSession` runs one push: Bluetooth (pair if needed, camera Wi-Fi on, SSID/passphrase), joins the camera's
    access point with a `WifiNetworkSpecifier` of the app's own, checks `/v1/props` against the file, keeps
    `ws://192.168.0.1/v1/changes` open, `prepare` + one `PUT`, then reconnects Bluetooth and writes `01` to
    CameraService FirmwareUpdateStart (`5F0A7BA9-…`) and waits up to 200 s for FirmwareUpdateResult (`39879AAC-…`).
  - `Ble` (one GATT operation at a time), `CameraNet` (HTTP and the WebSocket bound to the camera's network only),
    `FirmwareInfo` (header and model records of the file), `Ricoh` (official firmware pages and downloads),
    `Downloads`, `PushLog`.
  - The protocol, the UUIDs and how they were found: `04_研究与样片/GRIV无线推送固件_2026-11-11/已知情况.md`
    in the project folder; tested end to end on 2026-11-11.
- minSdk 29 (Android 10: `WifiNetworkSpecifier`), target/compile 36.

Safety rules in `PushSession`: nothing is retried once the PUT has started; before that every failure ends with a
cancel; model, base version, battery (≥ 50 %) and "hot" are checked first; without the final `01` the camera does
not update (it shows "processing failed" after a few minutes and stays as it was).

Not in the phone app: the copies page (there is no card). The Android app updates itself from the GitHub release
(`Updater.java`, `ui/src/update-android.ts`: the manifest `update-android.json` is signed with the project's key,
the APK is kept only with the signed size and SHA-256); the iOS app is updated by the App Store.

## iOS (iPhone, iPad)

On the App Store as "GR Mod - For Ricoh GR IV/III". The same page (`www/`, built once for both), in `ios/` (Capacitor's Xcode
project, iOS 17+) with the native side in `ios-plugin/`: a local Capacitor plugin (npm `grmod-camera`, Swift
package `GrmodCamera`) that `cap sync ios` adds to `ios/App/CapApp-SPM/Package.swift`. Its Swift files are a
port of the Java ones above, with the same methods and events, so `ui/src` does not know which phone it runs on
(`isMobile`; `isIOS` only for the glass, which is frosted only: WebKit has no SVG filters in `backdrop-filter`).

What differs on iOS:

- Bluetooth: a camera's "address" is the identifier iOS gives it (a UUID). iOS pairs by itself on the first
  read of a protected value (WLAN NetworkType) and shows its own dialog meanwhile; there is no list of paired
  devices, so the app remembers the cameras it has talked to (`PushSession.remember`).
- Wi-Fi: `NEHotspotConfiguration` with `joinOnce` (the app needs the Hotspot Configuration entitlement,
  `ios/App/App/App.entitlements`); the camera's network is left as soon as GR Mod is not in front. The first
  request to 192.168.0.1 makes iOS ask for local network access; requests never use the cellular network.
- Save to phone: the Files app's export dialog (iOS has no shared Downloads folder).
- No back button, so `Gr.leave` does nothing.

Built on GitHub's Mac machines (`.github/workflows/ios.yml`): every push to the branch `ios` is signed and
uploaded to App Store Connect (TestFlight) when the repository has the App Store Connect secrets, and only
compiled otherwise; to release, fast-forward `ios` to `main`. Locally, on a Mac with Xcode 26: `cd mobile && npm run sync:ios`, then open `ios/App/App.xcodeproj`.

## Build

```sh
npm install                       # in the repository root (core, ui) and in mobile/
cd mobile
npm run sync                      # builds ../ui into www/ and copies it into the Android project
cd android && echo "sdk.dir=$ANDROID_HOME" > local.properties
./gradlew assembleDebug testDebugUnitTest lintDebug   # app/build/outputs/apk/debug/app-debug.apk
```

Needs JDK 21 and the Android SDK (platform 36, build-tools 36). `FirmwareInfoTest` reads
`core/testdata/private/official120.bin` when it is there and is skipped otherwise; `RicohTest` also checks the
live Ricoh pages.
