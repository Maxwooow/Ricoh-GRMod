# GR Mod

Customize your Ricoh GR with your own Image Control presets, aspect ratios, and power-off images—plus additional shooting and display options.

**[Download for Windows, macOS, or Android](https://github.com/Maxwooow/Ricoh-GRMod/releases)** · **[Get the iPhone and iPad app](https://apps.apple.com/app/id6834232648)**

> GR Mod is an independent, open-source project. It is not a Ricoh product.

<p align="center">
  <img src="docs/images/mobile-overview-en.png" width="32%" alt="GR Mod on iPhone, iPad and Android">
  <img src="docs/images/whats-new-0.8.14-0.9.1-en.jpg" width="32%" alt="What's new in GR Mod from 0.8.14 to 0.9.1">
  <img src="docs/images/download-guide-en.png" width="32%" alt="Download GR Mod for desktop and Android from GitHub, or for iPhone and iPad from the App Store">
</p>

## Download

| Platform | Download |
| --- | --- |
| Windows | [Latest release](https://github.com/Maxwooow/Ricoh-GRMod/releases) |
| macOS | [Latest release](https://github.com/Maxwooow/Ricoh-GRMod/releases) |
| Android | APK from the [latest release](https://github.com/Maxwooow/Ricoh-GRMod/releases) |
| iPhone and iPad | [App Store: GR Mod - For Ricoh GR IV/III](https://apps.apple.com/app/id6834232648) |
| Linux | [Build from source](#build-from-source); no prebuilt package is currently provided |

See [Releases](https://github.com/Maxwooow/Ricoh-GRMod/releases) for the latest version and release notes.

## Supported cameras and firmware

<!-- BEGIN releases (written by tools/releases/generate.mjs from releases.json) -->

| Camera | Supported firmware |
| --- | --- |
| GR IV / GR IV HDF | 1.21, 1.20 or 1.11 |
| GR IV Monochrome | 1.11 or 1.10 (the same files as GR IV 1.21 and 1.20) |
| GR III / GR III HDF | 2.21, 2.20 or 2.10 |
| GR IIIx / GR IIIx HDF | 1.71, 1.70 or 1.60 |

<!-- END releases -->

Use only firmware intended for your camera model and a base version listed above.

## Features

- **Image Control presets:** add your own looks from `.cube` LUTs or `.xmp` profiles, adjust their parameters, and reorder or hide looks in the camera menu.
  On the GR IV, a `.cube` is fitted with real photo colours as well (skies, greys, skin) whenever that comes out closer to the LUT; in the phone app this is a switch, off by default.
- **Aspect ratios:** add custom ratios alongside the camera's factory options; on the GR IV (firmware 1.11, 1.20 and 1.21) the live view can also show the whole frame with the outside darkened (on 1.20 / 1.21 how bright is chosen in the camera menu Matte Brightness: black, 75 %, 50 %, 25 % or none; movie mode shows the plain picture).
- **Power-off images:** add your own End Screen pictures and choose between them in the camera.
- **Soft focus and halation:** create softer images and red or white highlight effects; on GR IV 1.20 / 1.21 halation can be set for every look, the camera's own included (with at least one added slot).
- **Date imprint:** add a shooting date, date and time, and optionally the Image Control name to JPEGs.
- **Monochrome looks:** use supported GR IV Monochrome looks on colour GR IV models.
- **Flash enhancements:** Direct Flash (guide-number-based flash exposure) and, on GR IV 1.20 / 1.21, pre-flash (TTL) metering for a GF-2 in the two red-eye flash modes (named "Flash On TTL" and "Slow-speed Sync TTL" in the camera). The separate **Keep GF-2 powered on** switch skips the flash shutdown request on the GR IV series. It is off by default and independent of both exposure modes. This build-time option is experimental. Check the flash after switching the camera off and turn it off manually before removing it.
- **HDR gain maps:** create JPEGs with brighter highlights on compatible HDR displays.
- **HLG photo (experimental):** an added Image Control look named HLG writes BT.2100 HLG JPEGs (Rec.2020 and the HLG curve, with its ICC profile) for HDR displays, on the GR IV (firmware 1.11, 1.20 and 1.21); it takes one added slot, and the picture looks flat on the camera's screen. Contributed by cqkking, with ZephrFish's port.
- **More ADJ options:** 6 to 8 items on the ADJ lever instead of 5, on supported GR IV firmware; with more than 5, an item without a function takes no room. Goes with the Modern UI, not with iOS 27 Camera Style.
- **Battery percentage:** show the charge as a number in steps of 10 % instead of bars, on the GR IV (firmware 1.11, 1.20 and 1.21).
- **Exposure preview and display options:** access additional preview and automatic screen-brightness settings on supported GR IV firmware.
- **Shadow Correction, learned Auto:** Auto lifts the shadows by an amount estimated from the scene, on the GR IV (firmware 1.11, 1.20 and 1.21).
- **Film grain:** an optimized film grain in place of the camera's Grain Effect, on GR IV 1.20 / 1.21.
- **Video Recording Enhancements:** one switch for three additions, on GR IV 1.20 / 1.21. 3K and 4K recording: the movie menu's Framerate becomes Framerate / Resolution, with 3K (3072×1728, the full width of the sensor, as wide as FHD; contributed by cqkking) and 4K (3840×2160, a crop of about 1.35x), both at 30p and 24p; 60p stays FHD. 3K clips do not play in the camera on the official firmware or on a GR Mod build without 3K. Phase-detect AF: while recording, the sensor's phase data drives the lens, in FHD and in 4K, with less focus hunting (3K uses the camera's contrast AF). Sensor-shift shake reduction: Movie SR offers Off and Mechanical (sensor shift), and the whole picture is recorded, without the electronic shake reduction's crop.
- **Exposure Control in Video Mode:** movies are recorded in the mode dial's exposure mode (P / Av / Tv / M) instead of always in P, with aperture, shutter speed and ISO shown and adjustable, on GR IV 1.20 / 1.21.
- **Learned auto white balance:** Auto, Warmth Priority and White Priority estimate the light with a learned model, on GR IV 1.20 / 1.21.
- **Subject Recognition:** at a half-press a small neural network finds people or pets in the frame and puts the AF area on the subject, on GR IV 1.20 / 1.21.
- **Focus Distance Display:** while autofocusing, the distance scale and the focus distance (for example 1.8M or INF) appear under the focus frame, on GR IV 1.20 / 1.21.
- **Handheld Night:** a switch in the shooting menu; in the dark one press takes 4 frames that the camera aligns and merges into one DNG and JPEG with less noise, on GR IV 1.20 / 1.21.
- **Protect Shortcut:** in single-picture playback the lock button in the middle of the mode dial protects or unprotects the picture shown, on GR IV 1.20 / 1.21.
- **Modern UI (experimental):** remakes part of the camera's interface (live view, playback, ADJ, the direct-setting pages and the menus) in a modern style, on GR IV 1.20 / 1.21; icons or layout may show problems on some pages. Contributed by orbitsail.
- **iOS 27 Camera Style:** the other interface theme (one or the other with the Modern UI) that redraws the shooting screens in the style of the iPhone camera app: the live view, with touch on its right side (exposure, white balance, Image Control, focus, flash, ISO, the quick grid, focal lengths, photo / video), the white balance and Image Control screens as side panels, and the filter pages; the MENU (the camera's settings menus, with their left column of tabs, and every page opened from them) and the Image Control panel's CUSTOMIZE page stay as the camera has them, playback, ADJ and the direct-setting pages are drawn as in the Modern UI, and the setting pages that the Fn button opens keep the theme's look. Not together with more than five ADJ lever items. GR IV 1.20 / 1.21; tested on a GR IV HDF, on GR IV and GR IV Monochrome only in the emulator (the ND / HDF cell follows the body). With every other addition the file can be too large; leave out the power-off pictures then. The look is modelled on the iPhone camera screen; GR Mod is not affiliated with or endorsed by Apple, and iOS and iPhone are trademarks of Apple Inc. Contributed by orbitsail.
- **Constant Light:** keeps the AF assist lamp lit, switched in the shooting menu, in ADJ mode or by an Fn button, on GR IV 1.20 / 1.21.
- **Sensor Shift:** shift and turn the sensor by hand with the shake reduction unit to fine-tune the framing, from ADJ mode, the Fn button or the held Movie button, on GR IV 1.20 / 1.21.
- **Zone Metering Display:** at a half-press the live view shows, zone by zone, how many stops brighter or darker each part is than the exposure set, like the rear display of the Minolta α-7 (hexagons 14 / 33 / 67 or squares 15 / 35 / 77); the values follow the dials and exposure compensation, and can be imprinted on the JPEG. Switched in the shooting menu, in ADJ mode or by an Fn button, on GR IV 1.20 / 1.21; not together with an interface theme.
- **Distance unit:** Snap Focus Distance and the manual focus scale in feet (and inches) instead of metres, on GR IV 1.20 / 1.21.
- **White balance per look:** each Image Control look, the camera's own and the added ones, remembers its own still white balance and gets it back when chosen again, on GR IV 1.20 / 1.21 with added slots, and on GR III 2.10 / GR IIIx 1.60 with at least one film (there Custom 1 and Custom 2 keep their own too).
- **Custom 1 / 2 first:** Custom 1 and Custom 2 come before the added films in every Image Control list (menu, ADJ lever, RAW development) instead of at the bottom, on GR III 2.10 / GR IIIx 1.60 with at least one film.
- **Look order on the camera:** an Image Control Order line in the shooting menu reorders and hides the looks on the camera itself, in the camera's 21 languages, on GR III 2.10 / GR IIIx 1.60 with at least one film.
- **Custom grid lines:** choose which lines a 3x3 and a 4x4 grid draw, on the GR IV (firmware 1.11, 1.20 and 1.21; on 1.20 / 1.21 they are extra values of the camera's Grid Style list, next to its own).
- **Faster AF in low light:** faster contrast AF in low light (a milder peak detector, and 49 instead of 29 frames per second while it searches), on the GR IIIx (firmware 1.60, 1.70, 1.71), where it was tuned and tested, and the GR III (2.10, 2.20, 2.21), which runs the same AF program (not yet tried on a GR III).

### Which camera has what

<!-- BEGIN features (written by core/test/readme-features.test.ts from what the engine reports for each official file) -->

✓: every supported firmware of that camera; otherwise the firmware versions that have it. The app only offers what the chosen firmware supports. The GR IV Monochrome builds on the GR IV 1.20 / 1.21 files and has no added looks; its column is what the app offers it.

| Feature | GR IV / GR IV HDF | GR IV Monochrome | GR III / GR III HDF | GR IIIx / GR IIIx HDF |
| --- | :---: | :---: | :---: | :---: |
| Image Control presets (`.cube` / `.xmp` looks) | ✓ |  | ✓ | ✓ |
| Aspect ratios | ✓ | ✓ | ✓ | ✓ |
| Matte outside an added ratio | ✓ | ✓ |  |  |
| Power-off images | ✓ | ✓ | ✓ | ✓ |
| Soft focus | ✓ | ✓ | ✓ | ✓ |
| Halation | ✓ |  | ✓ | ✓ |
| Halation for every look | 1.20, 1.21 |  |  |  |
| Date imprint | ✓ | ✓ | ✓ | ✓ |
| Monochrome looks on colour models | ✓ |  |  |  |
| Direct Flash | ✓ | ✓ |  |  |
| Pre-flash (TTL) metering for a GF-2 | 1.20, 1.21 | ✓ |  |  |
| Keep GF-2 powered on | ✓ | ✓ |  |  |
| HDR gain maps | ✓ | ✓ |  |  |
| HLG photo (experimental) | ✓ |  |  |  |
| More ADJ options | ✓ | ✓ |  |  |
| Battery percentage | ✓ | ✓ |  |  |
| Exposure preview | 1.20, 1.21 | ✓ |  |  |
| Auto screen brightness | ✓ | ✓ |  |  |
| Shadow Correction, learned Auto | ✓ | ✓ |  |  |
| Film grain | 1.20, 1.21 | ✓ |  |  |
| Video Recording Enhancements (3K and 4K, phase-detect AF, sensor-shift SR) | 1.20, 1.21 | ✓ |  |  |
| Exposure Control in Video Mode | 1.20, 1.21 | ✓ |  |  |
| Learned auto white balance | 1.20, 1.21 | ✓ |  |  |
| Subject Recognition | 1.20, 1.21 | ✓ |  |  |
| Focus Distance Display | 1.20, 1.21 | ✓ |  |  |
| Handheld Night | 1.20, 1.21 | ✓ |  |  |
| Protect Shortcut | 1.20, 1.21 | ✓ |  |  |
| Modern UI (experimental) | 1.20, 1.21 | ✓ |  |  |
| iOS 27 Camera Style | 1.20, 1.21 | ✓ |  |  |
| Constant Light | 1.20, 1.21 | ✓ |  |  |
| Sensor Shift | 1.20, 1.21 | ✓ |  |  |
| Zone Metering Display | 1.20, 1.21 | ✓ |  |  |
| Distance unit (feet) | 1.20, 1.21 | ✓ |  |  |
| White balance per look | 1.20, 1.21 |  | 2.10 | 1.60 |
| Custom 1 / 2 first |  |  | 2.10 | 1.60 |
| Look order on the camera |  |  | 2.10 | 1.60 |
| Custom grid lines | ✓ | ✓ |  |  |
| Faster AF in low light |  |  | ✓ | ✓ |

<!-- END features -->

### In the app

- **Preset library:** keep your own `.xmp` / `.cube` looks outside the project, each with its slot label and icon, then search, edit and put them on any slot; import several presets at once, duplicate an added slot, or export a slot's look as a 33-point `.cube` for Lightroom, Resolve or Photoshop.
- **Preview:** see a look on a sample or your own photo, and compare two slots side by side.
- **Safety checks:** a summary of what a build contains before it goes to a card, the camera, a phone or a folder, plain-language hints when something fails, a check that the card has room before anything is moved, files read back and checked before they replace what is on the card, undo for deleted slots, ratios and power-off pictures, and inspecting a firmware file or comparing two.
- **Languages and appearance:** English, Simplified and Traditional Chinese, Japanese, Korean, Spanish, German and French; light, dark or following the system.

## Quick start

### Windows and macOS

1. Download and open GR Mod.
2. Select your camera and a supported firmware version.
3. Open your own official Ricoh firmware file, or let GR Mod download it from Ricoh's website.
4. Choose the features and presets you want, then follow the app's instructions to write the modified firmware to a memory card.
5. Install the firmware on the camera using its normal firmware-update process.

**macOS first launch:** open `GRMod-<version>-mac.dmg` (or unzip `GRMod-<version>-mac.zip`) and move `GR Mod.app` to Applications. It runs on Intel Macs with macOS 10.13 or later and on Apple silicon with macOS 11 or later. The app is signed ad hoc rather than with an Apple Developer ID. If macOS blocks it, open **System Settings › Privacy & Security** and select **Open Anyway**. Allow access to removable volumes when macOS asks; otherwise, GR Mod cannot write to the memory card.

### Android, iPhone, and iPad

1. Install the app and select your camera and firmware.
2. Choose your customizations.
3. Save the finished firmware to your device, or send it directly to a supported GR IV over Bluetooth and Wi-Fi.

Wireless transfer needs a firmware for the camera's current base version or a newer one (for example 1.11 → 1.21); an older one is refused, as the camera itself does. See the [mobile guide](mobile/README.md) for platform requirements and transfer details.

## Restore factory firmware

Before returning to the official firmware, reset the camera to factory defaults. Settings created by GR Mod—such as an added look, aspect ratio, or ADJ function—may not be understood by the official firmware.

You can restore the official firmware from the Image Control page or the firmware copies page. After installing a newer official Ricoh firmware, you may not be able to return to an earlier version.

> **Use modified firmware at your own risk.** Check the model and firmware version carefully, keep the camera sufficiently charged, and do not interrupt a firmware update.

## Documentation

- [Mobile app guide](mobile/README.md)
- [Desktop shell guide](shell/README.md)
- [Automatic screen brightness](docs/bright-auto.md)
- [Development guide](docs/development.md)—tests, the generated files, adding a firmware release
- [Releasing](docs/releasing.md)—version numbers, packages, signing, publishing
- [GR III 2.10 internals](docs/gr3-internals.md)—looks, settings records, Image Control lists, menus, keys, texts and the settings store
- [GR IV movie pipeline internals](docs/gr4-movie-internals.md)—read-out modes, the phase data and its buffers, the AF task, Movie SR, heat, and what was tried in 4K
- [Technical notes and release archive](docs/technical-notes.md)—implementation details, emulator checks, firmware research, and earlier release notes

GR Mod does not include Ricoh firmware. It reads a firmware file supplied by the user or downloads one from Ricoh's official website under Ricoh's licence terms.

## Build from source

From the repository root:

```sh
npm install
npm -w ui run build
cd shell
```

Then build for your platform:

| Command | Output |
| --- | --- |
| `./build.sh windows` | `dist/GRMod.exe` |
| `./build.sh mac` | `dist/GR Mod.app` and `dist/GRMod-mac.zip` |
| `./build.sh linux` | `dist/grmod` (x64) |

On macOS and Linux, GR Mod opens in a supported Chromium-based browser when available, or in the default browser. On Linux, the memory card must be mounted before it appears in the app; the folder picker requires `kdialog` or `zenity`.

### Run tests

```sh
npm run check        # generated lists, version numbers and firmware ports are in step
npm run typecheck
npm test             # core (engine) and ui
cd shell
./build.sh dev && ./smoke.sh
go test ./...
go test -tags desktop ./...
```

The same checks run on GitHub for every push and pull request (`.github/workflows/test.yml`). Some byte-identity tests require official firmware files, which are not distributed with this repository; see the [development guide](docs/development.md).

See the [mobile guide](mobile/README.md) for Android and iOS build instructions.

## Licence and acknowledgements

GR Mod is free software licensed under [GNU GPL version 2 only](LICENSE) (`GPL-2.0-only`).

- The aspect-ratio compiler is based on [DoYitNow/gr-custom-tool](https://github.com/DoYitNow/gr-custom-tool).
- The Monochrome unlock follows the method of [lemonadesaltbagel/GR4-MonoUnlock](https://github.com/lemonadesaltbagel/GR4-MonoUnlock); no code from that project is included.
- The power-off image method builds on public research from [radium-wang/ricoh-gr4-firmware-analysis-and-feature-expansion](https://github.com/radium-wang/ricoh-gr4-firmware-analysis-and-feature-expansion).
- [ahonn's GRKit flash work](https://github.com/ahonn/GRKit/commit/9f389e85b8af00adea71fd0c014be74298f0ad98) identified the GF-2 shutdown call. GR Mod checks and patches it independently. No GRKit code is included.

The sample image `ui/src/assets/preview.jpg` and Ricoh firmware are not covered by the project's software licence.

## Star History

[![Ricoh-GRMod stars over time](https://api.star-history.com/chart?repos=Maxwooow%2FRicoh-GRMod&type=date&format=svg)](https://www.star-history.com/?repos=Maxwooow%2FRicoh-GRMod&type=date)
