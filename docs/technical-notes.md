# Technical notes and release archive

> This document preserves the technical material formerly kept in the root README. It is a research archive, not a quick-start guide. Historical sections may describe earlier firmware or releases; for current downloads, supported cameras, and firmware versions, see the [main README](../README.md).

## Original README archive

A small tool (Windows, macOS, Android, iPhone and iPad) for the Ricoh GR IV / GR IV HDF (firmware 1.21, 1.20 or 1.11),
the GR IV Monochrome (firmware 1.11 or 1.10, the same files as GR IV 1.21 and 1.20), the GR III / GR III HDF
(firmware 2.22, 2.21, 2.20 or 2.10) and the GR IIIx / GR IIIx HDF (firmware 1.72, 1.71, 1.70 or 1.60). Not a Ricoh product.

Downloads: the desktop app (Windows, macOS) and the Android app (APK) are on the
[releases page](https://github.com/Maxwooow/Ricoh-GRMod/releases); the iPhone and iPad app is on the
[App Store](https://apps.apple.com/app/id6834232648) as "GR Mod - For Ricoh GR IV/III". The phone and tablet app
(`mobile/`, see `mobile/README.md`) has the same pages as the desktop app; instead of writing a memory card it
saves the firmware to the device, or sends it to a GR IV over Bluetooth and Wi-Fi as GR WORLD does.

<p align="center">
  <img src="docs/images/mobile-overview-zh.jpg" width="48%" alt="GR Mod on iPhone, iPad and Android">
  <img src="docs/images/download-guide-zh.jpg" width="48%" alt="Download GR Mod for desktop and Android from GitHub, or for iPhone and iPad from the App Store">
</p>

0.9.12: Ricoh's GR III 2.22 and GR IIIx 1.72 (2027/01/01), with what 2.21 / 1.71 has, beside the earlier releases. They are
2.21 / 1.71 without one function's body: 0x53825e04 set the camera's variant to 6 (the 30th-anniversary power-off picture) at
every start and now only returns 0. The RTOS is 64 bytes shorter: code after it moves by 44 bytes, data by 40, the initialised
data's image by 64; RAM and every other section (but for version bytes in SRIC and CPU) are the same. `core/src/fw/gr3x172` is
the program's target with its table (three maps in order, `tools/port/gr3-p4*`). The one difference in what GR Mod builds is the
End Screen list's "Original": the camera shows the picture of its own variant again (0..4; 6 on a camera that had 2.20 / 2.21),
so it has six thumbnails as 2.10 has five, not one (`GR3X_FACTORY_VARIANTS`; variant 5, GB_20th, shares GB_30th's for want of
room in ICONBIN). Checked by explaining every word of the two official images and of the same recipes' builds
(`compare_builds.mts`), and by the emulator checks on both releases with the same results. Not yet on a camera.

0.8.15: Ricoh's November firmware (2026/11/10): GR IV 1.21 (GR IV Monochrome 1.11 is the same file),
GR III 2.21 and GR IIIx 1.71, with every feature, beside the earlier releases. Both are generated ports
(`tools/port/gr4-121.json`, `gr3-p3.json`, with their address maps, overrides and hand patches) of the
1.20 / 2.20 programs to `core/src/fw/gr4v121` and `core/src/fw/gr3x171`.
GR IV 1.21 is a stability release: the code moves by 0x1800 and screen ids from 0x04000012 up by one;
texts, icons and the controller ids GR Mod uses are unchanged.
GR III 2.21 and GR IIIx 1.71 (again one program) add Reset Settings by item: 7 texts at 669 (GR Mod's
texts, appended after the official ones, move from 786.. to 793..), a submenu record (17) and controller
ids from 0x125 up by 6 (the factory root compare is now 0x141, the HDF's 0x145). The text rows' bound
is now a compare with an immediate, so the rows are padded to the next value an ARM immediate can
hold (`gr3xTextBound`). BOOT differs only in one compare (#2000 to #16000).
Checked by building the same recipes on both releases and comparing word by word up to the
relocation (`tools/port/compare_gr4.mts`, `compare_builds.mts`, 10 GR III / IIIx recipes), the
21 text rows record by record, the full GR III emulator validation (T6, 26 checks) and the GR IV
emulator checks, which give the same results as on 1.20; test firmware 081 on the cameras.
The download lists pin 1.21 / Monochrome 1.11 / 2.21 / 1.71 as well (archives checked 2026-11-14).

0.8.13: one language setting. The camera language is no longer chosen on its own: it follows the app
language (简体中文 → Simplified Chinese, English → English; following the system, the system's language
where the camera has it), and the names changed under Image Control are for that language. The guide to
Image Control now introduces the additions as a whole, then each one on its own step.

0.8.12: fixes and a shorter check. Power-off pictures on GR IV 1.20: when the menus are widened (the
date imprint's menu with exposure preview or soft focus's menu line), the camera reads the wide copy
of the Setup menu, and its End Screen line now gets the Picture item too (it had none:
`menuItemWords` in `core/src/fw/gr4v120/aspect/menuwide.ts`, found on the camera). The Image Control
icon is a true aperture. The check before writing lists only what changes, by name, with a count
where one item holds several; the switches' descriptions are shorter, and the Auto screen
brightness choices read stock / slightly brighter / brightest.

0.8.11: GR IV, firmware 1.20 (issue #17). Exposure preview is a camera setting: On (the camera's
own live view), Off in Direct Flash (only while Direct Flash is the Flash Mode) and Always Off, where
the live view of stills keeps a normal brightness in M and with exposure compensation and the
pictures are still taken as set (movies unchanged). It is a line of the still menu (Exposure
Settings) and an ADJ lever function (the ADJ table copied with a 22nd function, every reference
moved). Soft focus, until now only on the ADJ lever, is also a line of the still menu (Image Process
Settings, after Image Control). The camera's menus hold at most 38 lines a tab and the still menu was
full, so with these lines every tab of the menu holds 42 (`core/src/fw/gr4v120/aspect/menuwide.ts`).
Checked on a GR IV HDF with test firmware 078 and 080; emulator checks in `tools/gr4v120/exposure/check.py`.
From 0.9.7 a still menu of more than 42 lines (Handheld Night besides HDR, Soft Focus, Exposure Preview,
the live-view shade, Constant Light and the date imprint: 43) gets the same layout with room for 49, which
is seven 7-line pages, the most the camera's menu builder has room for; builds of up to 42 lines are as
before. Emulator checks in `tools/menuwide/check.py`; a seventh page is not yet tried on a camera.
Also in 0.8.11, on firmware 1.20 and 1.11: optional Auto curves for the rear screen (Setup › Outdoor View
Setting › Auto: stock, balanced or bright; PR #16 by orbitsail, test firmware 079, `docs/bright-auto.md`).
The About dialog's acknowledgements come from `credits.json` on the main branch (fetched by the
program, `/api/credits`, the list built into the version when it cannot be had): edit that file on
GitHub to add a name, no release needed.

0.8.10: GR IV only, firmware 1.20 and 1.11. White halation's three levels are new: Weak and Medium
are a diffusion filter (like a Black Pro-Mist 1/8 and 1/4: a share of all the light, 8 % / 15 %,
spread in linear light, lamps glowing and a faint haze elsewhere), Strong is the earlier white glow
starting lower (about 60 %) and weaker; red is unchanged (test 077). The HDR gain map starts at
linear light 0.6 and lifts at most 1.2 stops (was 0.35 and 2), after ITU-R BT.2446 Method B and
checked against DNGs (test 076): white walls and clothes no longer glow, lamps and windows still do.

0.8.9: two GR IV features, on firmware 1.20 and 1.11. HDR gain map (`core/src/fw/aspect/hdrgain.ts`,
`tools/hdrgain/hdrgain.c`): every JPEG gets a quarter-size greyscale gain map made from the picture
itself (highlights up to 2 stops), written as Ultra HDR (XMP hdrgm + MPF) and ISO 21496-1 after the
camera's own header and stream, which stay byte for byte; a new HDR line in the still shooting menu
(after Color Space, default On) turns it off. The camera's main stream starts with its own SOI,
which completes the RICOH APP7 segment; test firmware 070 missed that and 073's diagnostics found it.
ADJ lever items: up to 8 (`core/src/fw/aspect/adjslots.ts`, `tools/adjslots/adjslots.c`), settings
1..N in ADJ Mode Setting itself (the submenu scrolls, 6 lines at a time). Checked on a GR IV HDF
(1.20): test firmware 072 (ADJ), 074 (HDR) and 075 (both, with the menu switch).

0.8.8: on GR IV 1.20 the B&W looks unlock includes Solarized (look 32, the GR IV Monochrome 1.10
look with its three types): 1.20's availability table gives it a row of its own (10), set for the
Monochrome only, so the colour models did not show it while the app listed it with the monochrome
looks; row 10 now gets every column but the Monochrome's, as rows 3..8. Pictorialist (31, row 9) is
offered on no model by the official firmware, not even the Monochrome; it stays hidden and is no
longer listed in the Image Control order (builds keep it in the order table before 32). Same build
as 0.8.7 apart from row 10's six bytes and the compensation word; checked on a GR IV HDF (test
firmware 068: B&W looks with Solarized, soft focus, date imprint, an added slot with halation).

0.8.7: every feature on the cameras' current official firmware as well (GR IV 1.20, GR III 2.20,
GR IIIx 1.70) besides the earlier one. The newer firmware is a different build with its addresses
moved; it was ported with `tools/port` (an address map from the earlier firmware, every entry it
could not vouch for reviewed by hand, see `tools/port/README.md`) into `core/src/fw/gr4v120`,
`core/src/fw/gr3x170` and their tools, and each program is chosen by the SHA-256 of the opened file.
The download dialog lists both releases of the model (the site's current one and the earlier one,
which Ricoh still serves at a fixed address); writing a firmware made from the newer release warns
that the camera cannot go back to the earlier one. The 1.12 bridge firmware is no longer made (a
camera whose update failed can take the current release instead); a bridge file that is opened
still only offers the official download. The camera-side start-up checks
(`tools/gr4v120/aspect/boot_checks.py`) now count only branches into the appended area as hooks and
keep the settings guard's bytes valid. On GR IV 1.20 added Image Control slots are styles 38.. (1.11:
34..), because 1.20 adds looks 31 and 32; a camera coming from a 1.11 build with an added slot
selected gets Standard (the settings guard) or another added slot, and the look is chosen again. GR IV 1.20's halation reads the picture's own look word (FRAME_LOOK, as the date imprint) instead of
LOOK_STASH: with soft focus on, LOOK_STASH no longer held the picture's look by the JPEG step and the
camera showed no halation (test firmware 065, GR IV HDF). GR III 2.20 / IIIx 1.70 were checked on
cameras as well. Numbered 0.8.7 (not 0.9.0) so that every 0.8.x copy, whose line ends at 0.9 (`updateBelow`),
installs it online; 0.8.7 itself has no such end and installs any later release (the newest
release is looked at first, then the fw1.11 channel).

0.8.6: on the GR IV, MENU works again in the Flash submenu after coming back from Direct Flash Settings (the firmware keeps a nested submenu's back target only for its own nested submenus; `installNestedBack` in `core/src/fw/aspect/directflash-menu.ts` adds Direct Flash Settings to both checks); the What's New dialog names the code contributors; GR III / IIIx films get a remove button each, as GR IV's added slots (`removeFilm` in `ui/src/store.ts`). GR IV's added slots also get hue sectors of their own: Standard's multi-axis stage (12 hue sectors, YCbCr hue, `core/src/color/hue.ts`) is fitted per slot as well (`hue-fit.ts`, from the LUTSmith parametrisation that PR #8 / #15 brought in) and written as the slot's own block; each .cube or .xmp is fitted both with and without it and the sectors are kept only when the whole look gets at least 2% closer while greys, near-neutrals and skin get at most a little worse (`huePasses` in `convert.ts`; an .xmp is checked on the third of the calibration colours its fit leaves out). Checked on a GR IV as test firmware 064 (camera vs model 0.5–0.8 dE00).

0.8.5: one program for GR IV and GR III / IIIx. GR IV gets Direct Flash (a fifth Flash Mode: fixed
power, exposure from the focus distance and the guide number; GN, background down to -5.0 EV,
minimum and maximum shutter speed and exposure priority Standard / Max Sync in the camera's Flash
menu; the exposure compensation applies to the flash too; `core/src/fw/aspect/directflash*.ts`,
`tools/directflash`; as test firmware 062 with the sync limit as the default maximum, built on
057's camera test). GR III / IIIx builds are round 10 by
default (GR IV's ways, below; camera-tested); `gr3Round: 9` rebuilds round 9's files. The standard
GR III / GR IIIx are models of their own beside the HDF ones (the same official files: Ricoh's 2.10
/ 1.60 archives apply to every edition). Each camera's official file is kept once downloaded or
opened (`firmware-gr4.bin`, `firmware-gr3.bin`, `firmware-gr3x.bin` in the data folder; 0.8.x's
single `firmware.bin` moves to its camera's place), so switching cameras opens it again without a
download. GR III / IIIx pages and texts are GR IV's but for what the cameras do differently; no
ratios or films are added until the user adds them.

## GR III and GR IIIx

White balance per look on GR III 2.10 / GR IIIx 1.60 (`core/src/fw/gr3x/wbperlook.ts`, option `wbPerLook`, round 10
with at least one film): `tools/gr3x/native/films.c` built with `-DWB_PER_LOOK` (`python3 tools/gr3x/gen_films.py --wb`
writes `films-wb-native.ts`), the same idea as GR IV's (PR #57). UserData's record (UserDataModel 0x55063f30, the record
in use at +4) keeps the still white balance at 0x178..0x1af: StillWhiteBalance 0x178, the G-M shift of the 13 modes
(Auto, Multi, Daylight, Shade, Cloudiness, Flu D/N/W/L, Tungsten, CTE, Manual 1, Colour Temp 1) at 0x17a.., their B-A
shift at 0x194.., StillWhiteBalanceColorTemp 0x1ae (a half-word); each value byte is followed by a byte the record's
copy routine (0x53247288) treats as its flag. Found through the settings text interface (names at 0x53b23d1c..,
parsers 0x532df1bc.., which call the setters): StillWhiteBalance 0x532721e4, G-M 0x53272378 + 0x20 k, B-A
0x5327292c + 0x20 k, ColorTemp 0x53272ee0 (each stores the value, then tells the listeners), StillActiveImageControlSet
0x5327b374. When the look of the photo set in use changes (the hook before the look setter, `sp_style_set`) or another
photo set is chosen (a new hook before 0x5327b374, `sp_active`), the old row takes the white balance; after the setter
(`sp_wb_done`, the setter runs inside the stub) the new row gets its own back through the camera's setters, the mode
last; a row never used before keeps the white balance in use. The row is the look's in the standard set, and Custom 1's
or Custom 2's own in those sets, whatever look they hold. A mode recall (`sp_before_recall`) first gives the white
balance in use to the row in use. The table (54 rows: looks 0..31, films 64..83, Custom 1, Custom 2; 29 bytes each) is
HTData record 14 ('GRW3', version 2; version 1, without the Custom rows, is taken over; the camera uses records 0 and
2..8 and accepts 0..15; HTData.cpp formats them as files), written at power off. Custom WB captures and movie WB are
not touched. `tools/gr3x/wbperlook_probe.py` runs the look, photo-set and white balance setters natively in the built
image (their notifications and the record push recorded) against a model, over random sequences with power cycles and
recalls, and the films check of the round (`films_probe.py`) on the same build.

Custom 1 / 2 first (`custom-position.ts`, option `customsBeforeFilms`): the still lists put ImageControlModel's looks at
entries 0..n-1 and Custom 1 / 2 at n, n+1, each screen by itself. A map (`forward`: shown entry to the camera's;
`inverse`) is put in front of every place that turns an entry into a look: the functions of the Image Control menu row
(text 0x531a0538, icon 0x531a0690, current 0x531a1500, select 0x531a0ba0, in the row table at 0x53b39d54), the
Image Control screen's strip (this + 0x174: entry reads 0x531ab764 / 0x531ab9ac, current 0x531abe0c, the items it
draws 0x531ab854 / 884 / 8ac) and RAW development's list (films-r10.ts). The ADJ lever's Image Control list
(ADJ mode settings) is drawn by the menu row's icon function, which sets the icon on item r1 of this + 0x1f0 itself
(0x531a06f0): that item goes through `inverse` too, or the icons stay in the camera's order while the names follow.
`tools/gr3x/custom_position_probe.py` runs these functions natively.

Look order on the camera (`look-menu.ts`, options `liveLayout` and `lookMenu`; the app's one switch sets both): the
order and hidden looks (Custom 1 / 2 included, 0x7e / 0x7f, bit 0x80 hidden) are HTData record 15 ('GR3L', version 1,
used only when it holds exactly the build's entries), read at the settings load; the lists ask the module (`ll_query`)
through the RAM word 0x5580438c, 0 until the load, and use the build's tables otherwise (`look-layout.ts`). The screen
is the End Screen list (GoodByeDisplaySetController, vtable 0x53b4d248) in a mode of its own (word 0x55804390, id
0x020001a8), opened by a line added to the still menu as the date imprint's (so not with the date imprint or End
Screen pictures). Its rows are the shown entries, a separator, the hidden ones. OK takes or puts down the row under the
cursor (event 0xd8), up / down move it (0xd0 / 0xd1; the cursor follows with the list's move by one, 0x53395260, not its
focus 0x53395430, which scrolls), below the separator it is hidden; Standard, a look in use in any set or stored mode and
Custom 1 / 2 cannot be hidden. The keys: ActionModel::OnEvent (0x53221a1c) translates a key by the controller's id; for
this id OK (keys 14 and 50) takes the keys of 0x04000023 (0xd8 alone), every other key the End Screen list's (left 0xd8
then 0xa2, MENU 0xda then 0x35). Its three texts exist in the camera's 21 languages, each made of words its own texts
use there (so its font has every character) and at most 24 characters. `tools/gr3x/live_layout_probe.py` and
`look_menu_probe.py` run the lists and the screen natively.

What this work found about the firmware's organisation (looks, settings records, lists, widgets, menus, keys, texts,
store) is gathered in [gr3-internals.md](gr3-internals.md).

All three are offered on the 2.10 / 1.60 program only (`gr3xWbPerLookOffered`) and tested on a GR III 2.10; the
addresses are not mapped for 2.20 / 2.21 / 2.22 (1.70 / 1.71 / 1.72).

One program for both families: GR IV files are built exactly as by GR Mod 0.8.4 (GR IV's code is
shared and unchanged; `core/test/gr4-unchanged.test.ts` pins its outputs), and the GR III / IIIx code
(`core/src/fw/gr3x`, `tools/gr3x`) is used only for the exact official GR III 2.10 / IIIx 1.60
files; both get every GR III feature (GR III 2.10 is the IIIx 1.60 program, and
`core/test/gr3-equivalence.test.ts` builds every feature for both and compares them byte for byte
but for the identity bytes). Each family keeps its own work: GR IV's in `project.json` as before, GR III / IIIx's in
`project-gr3.json` with its presets `gr3-preset-…` (`ui/src/store.ts`). The GR III test builds
(0.8.0-gr3exp.1 .. 0.8.4-gr3exp.1) kept a data folder of their own (`GRMod-GR3-Experimental`); a
release takes its GR III work over once (`shell/migrate.go`). A version containing `exp` is still a
test build: own data folder, no updates.

GR III 2.10 (`fwdc239b.bin`) and GR IIIx 1.60 (`fwdc243b.bin`) are the same build of one program:
every address is shared and the images differ only in identity bytes (name, project/product,
version, build time, RTC epoch year). The IIIx port is therefore applied unchanged to GR III;
`core/test/gr3-equivalence.test.ts` checks that every GR III build is the IIIx build of the same
recipe with only the identity bytes swapped, and the native probes in `tools/gr3x` run on either
RTOS. Newer releases (GR III 2.20 / 2.21 / 2.22, GR IIIx 1.70 / 1.71 / 1.72) are a different program: when this was
written they were not supported; since 0.8.7 they are, through generated ports (`tools/port/README.md`).

On a GR III (rounds 1..6, by the owner): custom ratio lists with full-frame RAW, up to 20 films
(looks 64..83) with their own parameters and a second matrix, soft focus on the ADJ lever, the
date imprint (GR IV's submenu), End Screen pictures (GR IV's Type / Picture submenu) and halation.
Round 7 follows GR IV 0.8.2 (`core/src/fw/gr3x/guard.ts`, `halation-rows.ts`, `tools/gr3x/native/slots3.c`):
a settings guard (unknown looks and ratios back to factory at load, save and mode recall), 0.8.2's
halation with three strengths and red / white set in the camera (GR III's parameter screen has no
Fn submenu, so a film gets two rows: Halation built as GR III's own Grain Effect, Off / 1 / 2 / 3,
and Colour), preset fingerprints (a film whose preset changed starts again from neutral), and the
date imprint light only for black-and-white looks. Files of earlier rounds are still rebuilt byte
for byte (`guard: false`, the recipe has no `round`).
Round 8 (the default; `gr3Round: 7` builds round 7) follows GR IV 0.8.4: the date imprint follows the
camera's orientation at the start of the exposure (the direction GR III writes to EXIF, read at
SetShootingInfoResultBeforeExpose; a third submenu line Follow Orientation, default On), Style has the
four values with the look's English name (the camera's own names for looks 11..22, the build's for
films), the Style labels as wide as the row allows (GR IV test 052), and the Image Control order and
hidden looks (`core/src/fw/gr3x/look-layout.ts`: ImageControlModel's count, entry and reverse lookup
answer from the layout for the still / ADJ, movie and RAW development lists, and RAW development's
dial takes the list's length instead of its own fixed twelve (0x53283c08); a hidden look in use becomes
Standard, a hidden film keeps its parameters, `native/slots3.c -DHIDDEN_FILMS`). Halation is 光晕 in
Chinese again (GR III's fonts are GR IV's and have the glyph). The orientation byte and the frame's
look share the End Screen mode word's upper bytes (0x5580437d, 0x5580437e). #7's fitting is used for
films. Round 9 (the default; `gr3Round: 8` builds round 8): the live view's change detection
(0x536dc860) reads the look itself at 0x536dc998 instead of a film's native base, so changing from one
film to another (or Standard to a film) computes the matrix, second matrix and curves again; up to
round 8 the live view kept the previous film's colour until a parameter changed
(`tools/gr3x/live_refresh_probe.py` runs it).
Round 10 (experimental, `gr3Round: 10`; the default stays round 9; recipe `round: 10`, revision T10)
does GR Mod's additions the GR IV way wherever GR III has the same structures; colour fitting and the
Image Control order / hidden looks keep GR III's implementation (`core/src/fw/gr3x/round10.ts`,
`films-r10.ts`, `native/films.c`). The films are looks of their own: the tone, multi-axis and YCbCr
descriptor tables grow to 84 entries and film k is look 64 + k everywhere (four rendering decisions
and the shooting-mode restriction still take it as Standard). They borrow Bleach Bypass's parameters
(Standard's nine and Toning, in every photo and movie set) and keep their Halation in that Toning
byte as GR IV's twelve states; the values of the looks not in use wait in HTData record 12 ('GR3A',
version 10; rounds 6..9's tables are taken over at the first start). The films are in the movie list
too; RAW development, the maker note (ImageTone 0x8110 + k, Toning 0x100 + state) and playback know
them. ADJ soft focus is function 0x09 (after Image Control, as GR IV's 0x0A; rounds 6..9's 0x13 in
the ADJ slots becomes 0x09 at start). The start-up zero fill clears 76 bytes up to the heap's first
block (0x558043c0): one RAM word per addition, as GR IV. The settings load and save go through GR IV's
scaffold (the guard, the films and the End Screen hook it); the End Screen choice is its own HTData
record (13). What stays different: RAW development shows Standard's parameter lines for a film (its
Halation is applied as shot), the playback parameter page shows Standard's, the date imprint's
setting byte stays in the record, the curves and the second matrix stay hooks (GR III applies
saturation before the curves). Probes: `films_r10_verify.py`, `films_probe.py`, and round 10 branches
of the soft focus, guard, End Screen, layout, halation rows, picture stage and date imprint probes.
Black-and-white and toned black-and-white presets
(output colour a function of brightness only) are fitted with equal matrix rows and a curve per
channel, no second matrix (`isTonedMonochrome`, `fitTonedMonochrome` in `core/src/color/gr3x-import.ts`):
they stay neutral (or toned) at any saturation setting. Round 8 probes: `look_layout_probe.py`, `datestamp8_probe.py` (orientation, names, RAW
development, and every picture case against GR IV's 0.8.4 module), `list_width_probe.py`. Added ratios narrower than 1:1 stay allowed
on GR III (3:4 was tested there); GR IV refuses them from 0.8.2. The GR IV Monochrome looks are
not ported.
Camera test procedure: [docs/GR3_HDF_210_TEST.txt](docs/GR3_HDF_210_TEST.txt); IIIx details: [docs/GR3X_HDF.md](docs/GR3X_HDF.md).

- `core/`  platform-independent TypeScript: firmware container codec and patcher with built-in self-check (`src/fw`), added aspect ratios (`src/fw/aspect`), preset conversion from .xmp Look profiles and .cube LUTs (`src/color`), exact-length baseline JPEG encoder (`src/jpeg`), start-up script generator and simulator (`src/wallpaper`; used by GR Mod 0.7 and earlier, whose power-off images rotated through a start-up script on the card; 0.8 builds them into the firmware and the UI no longer offers the script), memory-card layout planning (`src/card`), and the `Engine` facade (`src/app`).
- `ui/`    React UI (Vite). Talks to the platform through `src/host.ts` only.
- `shell/` desktop shell in Go for Windows, macOS and Linux (a WebView2 window on Windows, a Chromium "app" window on macOS and Linux, plus a local HTTP API for drives and files, and for fetching the official firmware from Ricoh's site and updates of GR Mod itself). See `shell/README.md`.

Build: `npm install && npm -w ui run build && (cd shell && ./build.sh windows)` → `shell/dist/GRMod.exe`; `./build.sh mac` → `shell/dist/GR Mod.app` and `shell/dist/GRMod-mac.zip` (Intel Macs with macOS 10.13 or later, Apple silicon with macOS 11 or later), plus `GRMod-<version>-mac.dmg` when the disk image tools are installed; `./build.sh linux` → `shell/dist/grmod` (x64).

On a Mac: unzip `GRMod-mac.zip` and move `GR Mod.app` to Applications. The app is signed ad hoc, not with an Apple Developer ID, so the first start is blocked: open System Settings › Privacy & Security and click "Open Anyway" (or run `xattr -dr com.apple.quarantine "/Applications/GR Mod.app"` once). The UI opens in a window of Chrome, Edge, Brave, Chromium or Vivaldi when one is installed, otherwise in the default browser; GR Mod quits by itself about 20 seconds after that window is closed. macOS asks once for access to removable volumes; allow it, or the card cannot be written.

On Linux: start `shell/dist/grmod`. The UI opens in an app window of Chrome, Chromium, Edge, Brave or Vivaldi when one is in `PATH`, otherwise in the default browser; GR Mod quits when that window is closed. The card is offered once the desktop has mounted it (as the file manager does, below `/run/media/<user>` or `/media/<user>`), and Eject unmounts it with `udisksctl`. The folder dialog needs `kdialog` or `zenity`. There is no Linux release package, so this build does not update itself.
Test: `npm -w core test` (the byte-identity tests need the official firmware in `core/testdata/private/`, which is not distributed), `cd shell && go test ./... && go test -tags desktop ./...`.

The phone and tablet app (`mobile/`, Capacitor for Android and iOS) uses `core/` and `ui/` unchanged and replaces `shell/` with a native plugin implementing the same host interface (`ui/src/host-android.ts`): build with `npm -w ui run build:android`, then see `mobile/README.md`.

No firmware file is included here. The user picks the official 1.11 file, or lets the program fetch it: the shell reads Ricoh's own download pages for the chosen model and downloads the current update from there, or, when that is not 1.11, the 1.11 archive that is still on Ricoh's site at a fixed address, checked against its SHA-256 (`shell/internal/ricoh`; Ricoh's page says that downloading means accepting its software licence agreement, and the dialog says so too and links to it). The before/after preview and the frame of an added aspect ratio are drawn on a sample picture, `ui/src/assets/preview.jpg`: DPReview's studio test scene, included with DPReview's permission (it is not covered by the licences of the code). The user can replace it in the UI, or by keeping a `preview.jpg` next to the program (on macOS: next to `GR Mod.app`; served by `GET /api/sidecar/preview.jpg`). `core/src/color/data.ts` holds measurements (the camera's base tone curve and paired calibration colours). The power-off image method builds on the public research in radium-wang/ricoh-gr4-firmware-analysis-and-feature-expansion.

## Added aspect ratios

`core/src/fw/aspect` adds aspect ratios to the camera next to the four factory ones (up to 8; e.g. 65:24 gives 6192×2272 JPEGs). It is a TypeScript port of the crop compiler of [DoYitNow/gr-custom-tool](https://github.com/DoYitNow/gr-custom-tool) and is checked against it: `core/test/aspect-oracle.test.ts` builds 439 configurations (every possible screen geometry, and random lists of up to 8 ratios) and compares them byte for byte with what the reference produced (`tools/aspect/gen_oracle.py`). From 0.8.2 an added ratio must be wider than tall (A:B with A > B; upright pictures are taken with the camera turned): with a ratio narrower than 1:1 the live view showed lines of an old picture beside the picture on the camera (tests 036..040), which no repaint cured. Files of earlier versions with such ratios are still read back. `tools/aspect/verify_file.py FILE --boot` runs the firmware's own functions of a built file in an emulator. The RTOS and ICONBIN sections of such a file are longer than the official ones; the version stays 1.11.

One thing is added on top of the port (build revision 2, `installPlaybackDecode` in `build.ts`; the end of the RTOS section says `GRMODAR2`, files of GR Mod 0.2.x say `GRMODAR1` and are still recognised). Magnifying a photo in playback decodes the whole JPEG into a buffer the firmware sizes for `align16(width) × height` rows while its decoder asks for `align8(height)`; every factory size has a height that is a multiple of 8, the sizes of added ratios are multiples of 4, and for those the decode step gave up and the playback screen stayed in its magnifying state. The byte count of that allocation is now taken for the height rounded up to 8. `tools/aspect/playback_check.py FILE` runs the firmware's own image creation for every photo size on the official firmware and on FILE.

On a camera: a user reports that a 0.2.x build installs and shoots in the added ratios, and that magnifying such photos got stuck (the reason for revision 2). With revision 2 the user reports that magnifying 65:24 photos works. See `third_party/gr-custom-tool/NOTICE.md` for what is derived from the reference.

Live view of the added ratios (`core/src/fw/aspect/shade.ts`, GR IV 1.11; 1.20 / 1.21 in `fw/gr4v120`, `BuildOptions.ratioShade` / `ratioShadeTone`, the "Live view: outside the photo" choice on the Aspect ratio page: 100 % / 50 % / 25 %): instead of the photo area only, the screen keeps the whole 3:2 frame and darkens the part outside the ratio with a UI palette colour (16, black at 50 %, or 19, grey at 25 %). Every geometry hook stays; only the two places that turn the capture aspect into the live-view mode see 3:2 for an added ratio (the capture aspect call 0x5375840C in the live-view mode function 0x5388C7D0 and in its check 0x5363FA9C, the same two GRKit's Framing replaces), so the live-view and AF hooks take their native 3:2 branches while the photo keeps the ratio. The bands are drawn by the shooting screen's grid view (GridView vtable 0x53E98BD8): its Draw slot fills them around the window, centred, and draws the grid lines in the window (the frame at +0x30 narrowed for the native Draw and put back with the base Draw's copy at +0x44); its layout's two diagonal point-setter calls (0x53578770, 0x535787B0) go through a wrapper that moves the 4x4 style's diagonals to the window's corners. `tools/shade/draw_check.py BUILT.rtos OFFICIAL.rtos PLAIN.rtos --tone dark|light` runs the live-view mode, UpdateViewGrid, GridView::Draw (every pixel of the bands, the grid lines) and the layout's diagonals in an emulator. An earlier version (on 0.8.6) was checked on a GR IV (1.11) with 65:24: at 50 % the bands, focus, the photo and playback; at 25 % the bands.

## Soft focus

Two generations:

- GR Mod 0.4.x (`core/src/fw/clarity.ts`) rewrote rows of the camera's clarity table (RTOS 0x53b4c860, 9 rows for clarity −4…+4 of 11 int16 gains in Q10, finest band first) so that clarity −2 / −3 / −4 became weak / medium / strong soft focus. Such files are still recognised and verified; the program no longer writes them.
- GR Mod 0.5.2 (`core/src/fw/aspect/softfocus.ts`) puts soft focus on the ADJ lever with four values (off / weak / medium / strong) and leaves the clarity table official. The ADJ controller is table-driven (21 records of member-function pointers at 0x53d9f714, addressed from 23 places). Soft focus takes over function 0x0A (Flash Exposure Comp.), which the GR IV never offers on the ADJ lever (not in the ADJ mode setting list, not in the fixed layout of any camera mode); its record is overwritten in place with Crop's, carrying four new handlers, so the table does not move. The ADJ mode setting list gets 0x0A after Image Control; its name is text 840 in all 21 languages and its icon is icon 720 (bounds never above what added ratios use). The value is kept in byte 0x90F of the user settings, alignment padding that the factory-defaults initialiser never writes; the structure is saved, loaded and copied to U1–U3 as a whole, so the value survives power-off. Whether a picture goes through the digital-filter step at all (0x537150fc) depends on Clarity being non-neutral for most image controls; while soft focus is on it counts as non-neutral. DigitalFilterProcess::SetEffectParameter passes clarity 5 / 6 / 7 while soft focus is on, and the clarity function takes rows 9–11 from a table of the three soft-focus rows. It acts on the recorded picture only: live view does not go through this step. The five ADJ slot getters read a function above 0x14 as off. Built files are revision 3 (`GRMODAR3`): the record at the end of RTOS may list no ratio and carries one more byte for these additions. `tools/softfocus/check.py RTOS.bin official-RTOS.bin` runs the patched functions in an emulator.
- GR Mod 0.5.0 / 0.5.1 used function 0x15 and copied the table to the appended area, moving 22 of its 23 references; the one left (0x531bd0f0, a check over the five slots when ADJ is pressed) read past the official table once 0x15 was on a slot, and the camera froze. A camera that still holds 0x15 in a slot has it read as off from 0.5.2 on; the official firmware would freeze, so take soft focus off the ADJ slots before going back to it.

Clarity is a Laplacian pyramid on the developed picture (RetouchService, 0x538a1fa8): the function copies the table to the stack, returns at once for clarity 0, takes row `clarity + 4` and multiplies each band of detail by its gain through the first diagonal entry of a CSC matrix (the other entries stay 1.0, so luma only, by inference). Lower gains on the fine and middle bands with the coarse ones kept give roughly `g × picture + (1 − g) × strongly blurred picture`, the usual digital soft focus. `core/src/color/clarity.ts` is a model of the pyramid (bilinear scaling assumed). It is linear and works after gamma on the 8-bit picture, so highlights do not bloom. Tried on a camera with 0.5.2: the three strengths are clearly distinct on the recorded picture.

## Date imprint

`core/src/fw/aspect/datestamp.ts` hooks JpegEncodeMacroProcess::Execute (0x537034b4) and runs the position-independent C module `tools/datestamp/datestamp.c` (compiled by `tools/datestamp/gen.py`; `GRMOD_ZIG=1` uses `python3 -m ziglang cc`, the compiler of the committed bytes) on every picture the JPEG encoder is given: main picture, 720x480 screennail, 160x120 thumbnail. It draws the date bottom right (pictures anywhere in 0x40000000..0xBFFFFFFF: with RAW+JPEG the scaled main picture of the smaller JPEG sizes is above 0xA0000000) in orange seven-segment digits, `'26 10 08` or `2026.10.08 17:34`, light only on black-and-white photos. The setting is byte 0x94B of the user settings (padding the factory-defaults initialiser never writes, like 0x90F for soft focus): bit 0 on, bit 1 the long style, bit 2 Follow Orientation off (0.8.3), bit 3 the look's name (0.8.4), anything above 15 is off.

Look name (0.8.4; the idea of PR #9 by jaylee / sjclijie): Style has four values, `'26 10 08`, `2026.10.08 17:34` and each followed by the name of the picture's look (setting bit 3; texts 880 / 881, icons 731 / 732). The name is the one the camera's English menu shows (an added slot's own name; Cinema Yellow / Green as GR Mod renamed them: the English name, else one given in Chinese, Japanese, Korean, Russian, Greek or Thai if it is plain ASCII), drawn after two spaces in fourteen-segment capitals with the digits' bars, colour, height and spacing (letters 13/16 of the height wide; digits in a name stay seven-segment; characters without a segment shape become a space; at most 24). The build turns the names into glyphs, a table per look (`lookNames`, `lookNameGlyphs`). The look is the one at the start of the exposure: the exposure hook copies the development step's look word into FRAME_LOOK (0x558372F8), and in RAW development the step writes it from the developed record, so a look chosen while a picture is being processed does not change its name. The line is drawn only where it fits with a margin on either side: at the date's height, else smaller (down to 3/4), else with the name cut short; failing that, the date alone. The thumbnail gets the date alone. Drawing (0.8.4) only looks at the pixels of each row inside a bar's box: the date costs about a third of the instructions it did (L 3:2, all three pictures: short 12 M, long 23 M instead of 41 M / 81 M), with the name 39..64 M; the date's pixels are unchanged. A 0.8.3 firmware that finds bit 3 set draws nothing and its menu shows (and stores) Off. `tools/datestamp/name_check.py` checks it in the emulator.

Orientation (0.8.3): with Follow Orientation on, the imprint sits in the bottom-right corner of the picture as it is viewed upright (EXIF Orientation 6, 8, 3), its digits turned to read normally, on all three pictures. The direction is the camera's at the start of the exposure (`SetShootingInfoResultBeforeExpose`, 0x53628CD8: the live shooting record's byte 0xD8, the value the EXIF writer later maps to 8 / 3 / 6), kept in a word for the module; the development step at 0x539113F8 runs for live view as well and does not see it. In-camera RAW development takes it from the record the EXIF writer reads.

`core/src/fw/aspect/datestamp-menu.ts` puts it in the camera menu: a line after Horizon Correction on the Shooting Assist page of the still menu, opening a submenu (On/Off, Style, Follow Orientation; laid out like Instant Review's 3-line submenu), each line a list built like Horizon Correction's. The three items are bits 0..3 of one settings byte (+0x94B; Style is bits 1 and 3; bit 2 set means Follow Orientation off, so older bytes read as on). The still menu already has the maximum of 38 lines, so two descriptors are appended, one without Red Filter (GR IV Monochrome only) and one without HDF (GR IV HDF only), and the menu builder picks the one for the camera's model; every model sees the official menu plus the new line. The submenu and list record tables are relocated with the new records (including the end pointer the list constructor scans to, 0x531d6dac). Texts 841..845, 879..881, icons 721/722, 731/732. The list rows (SelectMenuController's class 0x5357AB24) give a value's text a 400 px label (x 100..500), too narrow for the longest Style values; after drawing a Style value the label is made as wide as the row allows (to 20 px before its right edge, never beyond x 680, through the label's own SetRect), only for that list and only for rows and labels of the expected classes (`tools/datestamp/list_width_check.py` runs the list's own code on rows built by their constructor and compares with a build without it; other lists stay byte for byte the same). `tools/datestamp/menu_check.py BUILT-RTOS OFFICIAL-RTOS` runs the patched firmware functions in an emulator (menu builder for all three models, controller factory, SetCurrentMenu, the handlers for every value of the byte, the controllers drawing the new records, the list constructor's table scan, texts and icons); `tools/datestamp/render_check.py` runs the module on synthetic pictures.

## Custom grid lines

`core/src/fw/aspect/grid.ts` (GR IV 1.11; 1.20 / 1.21 in `fw/gr4v120`, `BuildOptions.customGrid`, the app's Grid page: a switch and a line editor) chooses which lines the camera's "3x3 Grid" and "4x4 Grid" styles draw, eight per style, each on or off: horizontal top, center, bottom; vertical left, center, right; the two diagonals (for 3x3 the center lines and diagonals are added ones; the camera's own grids are never built). GridView::Draw (0x53578848) draws the straight lines across its frame (+0x30) with the line drawer 0x53578548; a hook at 0x5357891C (after its line rectangle is built) draws the lines that are on itself, each at the native place, k x (length / divisions) - 1, in the camera's colour (+0xF5), then goes on at 0x535789AC. The diagonals are two line views of the grid view (+0xEC, +0xF0) laid out by its layout (0x53578678); a hook at 0x535786F8 sets the points (with the point setter the layout itself calls at 0x53578770, so a replacement installed before it is used too), colour and visibility of each diagonal, for 3x3 as well, then 0x53578720. The record keeps one byte per style (line i in bit i). `tools/grid/check.py BUILT.rtos OFFICIAL.rtos --grid JSON [--window]` runs both hooks in an emulator: each line's place, size and colour for several frames, each diagonal's points, colour and visibility.

## Monochrome looks

`core/src/fw/aspect/monounlock.ts` makes the six looks of the GR IV Monochrome selectable on the colour models, after [lemonadesaltbagel/GR4-MonoUnlock](https://github.com/lemonadesaltbagel/GR4-MonoUnlock) (no code copied): the check at 0x533cc6e0 becomes `cmp r1, #0x18` / `bhi`, and rows 3..8 of the look availability table at 0x53dbf36c (7 bytes per row, one column per camera model, column 1 = Monochrome) get every column except 1. The reference sets column 0 only (the standard GR IV); with every colour column the GR IV HDF has them too. 13 words in all. On 1.20 (`core/src/fw/gr4v120/aspect/monounlock.ts`, table 0x53de9cc4) row 10, Solarized (look 32), is set the same way (0.8.8); row 9, Pictorialist (31), has no column set in the official firmware and is left alone.

## Direct Flash

`core/src/fw/aspect/directflash.ts` (0.8.4, with tests 053..061) adds "Direct Flash" (直闪模式) as the last value of the camera's Flash Mode (menu lists, ADJ lever, Fn list): the flash fires at a fixed power and the exposure is planned from the subject distance and the flash's guide number, f-number = GN x sqrt(ISO / 100) / distance, the way the GR III's GF-2 Flash Mode behaves (independent work: found in the official 1.11 firmware, no code of GR4-GF2Unlock or of the GR III). In P, Tv, Av and M; not in bulb / time, Snap Distance Priority, movies, or with a flash that communicates (P-TTL). Flash and ambient light are planned together: the subject's exposure is the flash plus the ambient light, the background (ambient light only) is the chosen Background Brightness below a correct exposure; f/2.8..f/16, the ISO within the user's range (ISO Auto) or fixed, the shutter between the chosen slowest speed and the camera's own flash-sync limit (0x536792E0, which depends on the aperture); Flash Output 1/4 and the ND filter count two stops each, ND Auto puts the ND in only when it helps. Too bright even at f/16 and the lowest ISO, the shutter goes faster, to a correct exposure of the subject where the ambient light's share allows, but no more than 2 EV past the background chosen (test 062: no jump to the sync limit where the flash alone is too bright). Maximum Shutter Speed (test 062; byte 0x109 of the user settings, padding between a byte at 0x108 and a word at 0x10C that the factory-defaults initialiser never writes, inside the 0xAE9 bytes the settings save keeps): the camera's sync limit (the default), 1/2000, 1/1000, 1/500 or 1/250 s, for flashes that at full power burn longer than a fast shutter is open (a Godox iT32 at full power, about 1/1000 s, came out about 3 EV dark at 1/4000 s; the GF-2 burns short enough). The camera's exposure compensation (its own value, read as the camera reads it for the ambient light: +0x108 of the exposure record, plus +0xE4 when +0xFC is 0, within +-8 EV) applies to the flash as well, so the subject and the background change together.

Exposure Priority: Standard (the background as chosen; where the sync limit holds the shutter back, a smaller aperture and a higher ISO for a faster limit) or Max Sync (the shutter at the sync limit wherever the subject can still be correctly exposed; the background as dark as that makes it).

The choice is not a new Flash Mode value: Direct Flash is Flash Mode 0 (Flash On) plus bit 0 of byte 0x99B of the user settings (padding the factory-defaults initialiser never writes), so the rest of the firmware only ever sees 0..3. The exposure: the still exposure's call of the flash program (0x5367A7B4, at 0x5367AAA8) goes through a wrapper that then runs the module `tools/directflash/directflash.c` (hard-float, position independent, compiled by `tools/directflash/gen.py`), which replaces Tv / Av / Sv (+0xD0 / +0xD4 / +0xD8 of the exposure record) and the ND decision (+0x560) before the flash data is prepared. The settings are chosen in the camera, not in GR Mod: the Flash submenu gets a "Direct Flash Settings" line that opens a submenu (`core/src/fw/aspect/directflash-menu.ts`) with Guide Number (GN 2..36, 21 values; byte 0x99A bits 0..5), Background Brightness (-0.3..-5.0 EV in thirds; 0x99B bits 1..4), Minimum Shutter Speed (1/125..1"; 0x99B bits 5..7), Exposure Priority (0x99A bits 6..7: 2 Max Sync, else Standard) and Maximum Shutter Speed (0x109 bits 0..2: 0 the sync limit, 1..4 1/2000..1/250). `tools/directflash/check.py BUILT OFFICIAL` runs the module in an emulator against a Python version of the rule (every guide number with both priorities, exposure compensation; 200000+ situations), the menu handlers and the icons; `tools/directflash/settings_check.py` checks every list and byte value. `tools/testfw/extend.ts` rebuilds a verified test firmware with more additions (e.g. test 053 = 052 + Direct Flash).

## HDR gain map

`core/src/fw/aspect/hdrgain.ts` (0.8.6 test builds, `BuildOptions.hdrGainMap`) writes an HDR gain map into every JPEG, so that phones (Android 14+, iOS 18+), browsers and Lightroom show the highlights brighter on an HDR screen; everything else shows the camera's picture as before. The file keeps the camera's header (SOI, APP1 Exif, APP7 "RICOH") and main stream byte for byte; between them go an XMP segment (Google's container with `hdrgm:Version`, as Android's Ultra HDR), the ISO 21496-1 version segment and an MPF index, and after the main stream follows the gain map: a greyscale baseline JPEG of a quarter of the picture's size, with its hdrgm XMP and ISO 21496-1 metadata (both kinds, as libultrahdr writes them). The gain map comes from the finished picture alone: the average Y of 4 x 4 pixels through a table (nothing below linear light 0.6, rising smoothly to 1.2 stops at white; 0.8.6..0.8.9: 0.35 and 2 stops. 0.6 / 1.2 follow ITU-R BT.2446 Method B, which leaves SDR below about 80 % alone and lifts the rest to about 2.3 times, and were checked against DNGs: test 076), so clipped highlights get brighter, without detail.

JpegEncodeMacroProcess::Execute (0x537034B4) is wrapped (after the hooks at its entry: halation, date imprint): when it returns, the encoder has run, and the module of `tools/hdrgain/hdrgain.c` (position independent, `tools/hdrgain/gen.py`) finds the main stream among the configuration's output descriptors (+0x4C, +0x58, +0x50, +0x54: DQT first and a SOF of the size of one of the pictures at +0x3C..+0x48), takes a fingerprint of 16 KB of it, makes the gain map from that picture's Y plane, encodes it (integer DCT as libjpeg's, standard Huffman tables, quality 85) and keeps it on the heap under the fingerprint. ExifJpegWriter (vtable 0x53FA7548) writes a JPEG as blocks {file offset, address, length}: slot 10 (GetWriteBlockCount, always 2) and slot 9 (GetWriteBlockInfo) point at stubs, and a writer whose main stream has the fingerprint of a kept gain map writes four blocks (header, our segments, main stream, gain map; MPF filled for these lengths), any other the camera's two. At most 8 gain maps and 1 MB are kept; one whose file has been written (its writer went on to another file) is given up at the next picture, and one a writer uses is never given up. Cache lines are cleaned and invalidated (0x53000930) before the module reads what the hardware wrote. The state is allocated when the first picture is encoded, its address in the zero-filled word 0x558372DC. The feature is bit 0 of the record's second feature byte. Test builds (`hdrDiag`) put an APP15 "GRMODHDR" segment with the module's counters into every JPEG. Diagnostics version 2 (after test firmware 070 on a GR IV HDF wrote plain camera files with no diagnostics at all): the stubs count their calls in the two zero-filled words 0x558372D4 / 0x558372D8 (Execute entries and returns, block counts and block infos; the context's word after its magic points at them, 0 in plain builds), GetWriteBlockCount makes the state when the encode step never did (and takes the state word over when it holds something else), the stream's first 1 KB is cleaned from the cache before it is read there too, and a file that would be written as the camera's two blocks gets a third after the camera's EOI ("GRMODHDT", the same counters; the camera's blocks unchanged). `tools/hdrgain/readdiag.py` reads both from photos; `tools/hdrgain/check.py` also runs these paths (no encode step, a foreign state word, the lock held, odd blocks, no memory). Test firmware 073 showed what 065..073 had wrong: the camera's main stream starts with SOI (FF D8, then DQT), and the camera writes its header up to 2 bytes before the end of APP7 and the stream right after it, so the stream's SOI is the last two bytes of APP7 (GR IV JPEGs have always been like that). The encode step looked for a stream starting with DQT (none found) and the writer saw a header whose APP segments end 2 bytes after it (refused). Now both take a stream with or without SOI, the header check takes that layout, and the four blocks are {0, header, H}, {H, the stream's first 2 bytes and our segments}, {H + 2 + n, stream + 2, M - 2}, the gain map (MPF lengths for that). `check.py` builds its input as the camera has it (header to 2 bytes before APP7's end, stream from SOI) and also from a photo test 073 took, and checks every segment of the output (APP7 ends where our APP1 starts, DQT..EOI, the gain map).

`tools/hdrgain/check.py BUILT.bin.rtos TABLES.json PHOTO.JPG...` runs the built image in an emulator: Execute's entry with a configuration made from a camera JPEG (the hooks before it, the stub, the module; the encoder replaced by a return), the gain map against the reference of `tools/hdrgain/ref.py` byte for byte, both of the camera's write functions with an ExifJpegWriter (the file: header and main stream unchanged, segments and MPF as expected, decoded by libultrahdr), streams without a gain map, odd blocks, burst with a pinned gain map, memory that runs out, the 1 MB limit, and every memory write of the module.

GR IV 1.20 (`fw/gr4v120`, `tools/gr4v120/hdrgain`, from 0.8.8 on): the port carries the same module (the compiled code is byte for byte the 1.11 one) through the address map (`tools/port/gr4-120-overrides.d/hdr.json`). Every function the gain map depends on (Execute, the writer's vtable entries, its header assembly, Write, Rewrite and the two generic write functions) is the 1.11 code word for word in 1.20 apart from the addresses its movw/movt pairs load, so the structure offsets are the same; the state word is 0x5583901C (the zero fill end + 8, as in 1.11). The 1.20 emulator check gives files byte for byte equal to the 1.11 one's. Halation's read-back (`readHalation`) follows the gain map's wrapper at the JPEG step to the halation stub behind it (a build with both read back without halation and did not verify).

Camera-menu switch (0.8.9, test 075): the still shooting menu gets a line "HDR" (On / Off) right after Color Space, as Horizon Correction's line opens its list (list record of two values with the camera's ON / OFF icons and texts, controller id 0x020001D0, text 974 / 1.20: 1018 "HDR" in every language; `datestamp-menu.ts`: `hdrTopDraw`, `installHdrMenu`). The switch is bit 0 of byte 0x10A of the user settings (`HDR_SWITCH_BYTE`; padding between a byte at 0x108 and a word at 0x10C, next to Direct Flash's 0x109, that the factory-defaults initialiser never writes in 1.11 and in 1.20, saved and copied to U1..U3 with the rest): 0 On, what every camera has there, so the gain map is on once the firmware is written; 1 Off. Off, the JPEG step's wrapper does not call the module (about 50 instructions; nothing is made or kept) and the writer writes the camera's two blocks; in-camera RAW development goes through the same step and the same switch. The guard turns any other value of the byte into 0. The still menu holds at most 38 items (the descriptor's arrays) and has 38, so with this line there is one descriptor per model (TopMenuController's builder stores the model's at 0x55001E78, as for the date imprint), each without the two model-specific items that model never shows: item 15 (0x0200007F, shown on the GR IV only: visibility 0x531AFBC0, 1.20 0x531B1130), HDF (22) and Red Filter (23). Every model sees the official menu with HDR after Color Space and, with the date imprint, its line at the end; pages start at the same official items. Builds without the gain map keep the date imprint's two descriptors as before. `tools/hdrgain/menu_check.py BUILT OFFICIAL [REFERENCE]` runs the builder for the three models, the line, the list, the factory, every official SetCurrentMenu id against the reference, the texts and the guard; `tools/hdrgain/check.py` also runs the switch Off (1, 3, 0xFF: the module not called, the camera's file) and On (0, 2). In the app: Image Control, the switch "HDR gain map" (`BuildOptions.hdrGainMap`, saved in the project).

## More ADJ lever slots

`core/src/fw/aspect/adjslots.ts` (0.8.7 test builds; `BuildOptions.adjSlots`, 5..8, chosen on the Image Control page) gives the ADJ lever 6, 7 or 8 slots instead of the camera's five. The camera keeps the five as bytes 0x920..0x924 of the user settings object (ADJ functions 0..0x14) and the slot last used at 0x91E; the number five is spread over AdjModeController (one object of 0x294 bytes made by the controller factory at 0x53186A48): its view table (0x53D9FEF8: five frames x 425 + 60 k, the selection, five icons), SlotFunction (0x531BD580, a jump table of five), "can the lever be used" (vtable 9), the strip (0x531BFA3C), the touchable icons (0x531BD6BC), the taps (0x531BBB40), next / previous / first slot (five tries, wrap at 4), the selection's x and a per-slot state of 2 x 5 x 12 bytes at +0x200. With N slots the object is 0x3A0 bytes: frames and icons of N slots at +0x294 / +0x2B4 and the state (2 x N x 12) at +0x2D8, every official access to the state patched to the new place, stride and count; the views come from a new table (the slots 52 px apart, the last where the camera's last one is, the function name narrower when the strip reaches it), bound by the module `tools/adjslots/adjslots.c` (position independent, compiled by `tools/adjslots/gen.py`) into their official members as well; SlotFunction past slot 5, vtable 9, the strip, the touchable icons and the taps of slots 6..N go to the module. Slots 6..8 are kept in bytes 0x48D..0x48F of the settings object (padding between the byte at 0x48C and the word at 0x490 that the factory-defaults initialiser never writes and nothing reads; saved, loaded and copied to U1..U3 with the structure): bits 0..4 the function, bits 5..7 of the first the slot last used when it is 6..8 (0x91E then holds 4: the official byte only ever gets 0..4, so going back to the official firmware or an earlier build starts on a valid slot). In the fixed layout (movies) the five fixed functions are as before and the extra slots stay empty. The functions of slots 6..N are chosen in the camera, in ADJ Mode Setting itself (Customize Settings as the camera's): it gets N lines ("Setting6".., texts 971..973 made from the camera's own in every language), each of 6..N a copy of ADJ Mode Setting 1's list with its own set and "is current". A submenu record of SubMenuController holds five lines, so lines 6..N are kept in a record of their own (appended to the submenu table, never opened); for ADJ Mode Setting (record 10, its line count N) the controller's list builder (0x531E2424) takes a line's text, value icon place and value draw from there, and OK (0x531E20A8) the line's controller id. The controller's list (made once, for every submenu) gets N rows instead of five; rows from a record's line count on are hidden, as the official code already hides rows 3 and 4 of a three-line submenu. The builder sizes the list to at most six rows of 60 px (y 60..420), so with seven or eight lines the list scrolls with the cursor, as the camera's long lists do (there is no scroll bar). The settings guard clears functions above 0x14 (and soft focus without the feature), a remembered slot past N and 0x91E above 4. `tools/adjslots/check.py` (images from `tools/adjslots/images.ts`) runs the controller's functions as patched in an emulator: five slots through the new code against the official image (22 slot settings x every remembered slot: strip, can open, touchable icons, entry, next, previous, taps, state), 6..8 slots against a model of the rules, no access to the official state area or past the object, the menu (SubMenuController's own code with every widget function real: every other submenu as before, rows, texts, value icons, hidden rows, focus and scroll for many keys; ADJ Mode Setting with N lines, scrolling, OK on every line and back; the records, lists and texts), the guard on 400 random settings and every call the module makes; `python3 check.py DIR NAME 8 [REF]` checks one test firmware's RTOS (REF: the same build without the slots, for the menus).

With more than five slots a slot that shows no function (None, or a function that is off in the current mode) takes no room (from 0.9.11 on; before, its place stayed empty). Each time the strip has been drawn, `closedUpLayout` puts the slots with a picture 52 px apart up to the last one's place (x 665), in their order, and the selection frame on the current one; the others, hidden, get the places left over at the left, so that every icon view, which is also what a tap hits, has a place of its own. Next / previous skipped them already. Builds with the camera's five slots keep the camera's fixed places, and the movie modes' five fixed functions stay where they were. `check.py` compares every place and the selection after every entry, step and tap with a model.

On GR IV 1.20 (= GR IV Monochrome 1.10) the same code is in the generated port (`core/src/fw/gr4v120/aspect/adjslots.ts`, `tools/gr4v120/adjslots/`; addresses through `tools/port/gr4-120-map.json`, the hand-resolved ones in `tools/port/gr4-120-overrides.d/adj.json`). The controller, its object size, view table, state layout and the remembered-slot setter are 1.11's, moved; the user settings structure is 0xB44 bytes there (1.11: 0xAE9) and the factory-defaults initialiser (0x53546C24), run in the emulator on all 30 records, still never writes 0x489..0x48B of the structure (object 0x48D..0x48F), so slots 6..8 stay in the same bytes. What 1.20 changed around the menu: ADJ Mode Setting's lists are select records 68..72 (1.11: 67..71), texts "ADJ Mode Setting" 496 and "Setting1" 498 (1.11: 460, 462); GR Mod's own texts are 1015..1017 (1.11's + 44, as every 1.20 text of GR Mod). SubMenuController (the list builder 0x531E3E70, OK 0x531E3AF4, its list's rows 0x531E3E08) is 1.11's code, moved, word for word at every place changed; ADJ Mode Setting is its record 10 as in 1.11. `tools/gr4v120/adjslots/check.py` runs the same checks on 1.20 images (five slots against the official 1.20 image).

With the Modern UI (`core/src/fw/gr4v120/aspect/uiskin/`, GR IV 1.20 / 1.21) the slots are the same slots; the theme only draws them. Its ADJ code knew five in three places: it hooks the call that binds the controller's views (0x531C1A60 on 1.20), which this addition replaces; it hides the views it does not use (the slot frames) by their official members; and its strip on top measures, places and draws the five icon views at +0x184. With 6..8 slots its hook calls this addition's binding instead of the camera's, the frames at +0x294 are hidden as the first five are, and the strip goes over the icon views at +0x2B4 (`wheel.ts`, `slots`). A slot has the size it has with five (58 px and 2 px between, 70 px for File Format) and the strip grows to the left: eight slots with File Format among them begin at x 200 of 720, none is scrolled away. A slot without a function has no cell, so in the movie modes, where slots 6..8 are always empty, the strip is the five-slot one. The builder's 52 px places are not used, nor `closedUpLayout`. ADJ Mode Setting is drawn by the theme's page for submenus, six lines at a time with its scroll thumb. iOS 27 Camera Style is not combined with more slots yet. The icons of the functions that additions put on the lever (soft focus, exposure preview, constant light, sensor shift), and the additions' icons in the menus, are drawn as the camera's menu icons, on a dark tile; the Modern UI takes the glyph off the tile (`modernTileImages` in `core/src/fw/theme/neutral-icons.ts`) and has it white, dark on the white selection, and composed with the page's colour in the menus, because the camera's bitmap writer replaces the opacity under an image instead of blending; in the strip the four are blended. The icons that are in menus only have two states and no grey of their own for the value column, as the file of a build with every addition is near the theme's size limit (`uiskin/budget.ts`). Added looks keep the icon the user gave them. Outdoor View Setting (icon 396, one of the movie modes' five functions) and its values (397..402) are drawn from the camera's own icons in the same way (`outdoorImages`): the theme's pictures were "HDR" for the function and a flash with numbers for the values, three of them with the wrong one. All of the theme's icons were then compared with the camera's, with the names from the camera's own lists run in the emulator. About ninety that said something else, looked as another value of the same setting, or stood on the camera's dark tile are drawn from the camera's pixels in the same way (`CAMERA_ICONS`, `cameraImage`; colours such as the low battery's yellow are kept), and so are the scales of the image parameters (`SCALE_ICONS`, `scaleImage`: the camera's line, labels and ramps on the theme's panel). Equal pictures are stored once, which makes the file smaller than before. `core/test/theme-camera-icons.test.ts` holds the two rules for every icon: none on a tile, no two values of a setting alike. Cross Processing's badge said "Random": it is "Cross", and the camera's name 正负逆冲 for Simplified Chinese (`crossImage`, letters from `tools/theme/cross_badge.py`), where the other looks' badges are Latin and Chinese. Drive, Touch AF and Outdoor View Setting have the values' names beside the icons in the ADJ list (`captions.ts`), from the camera's texts; the steps +2 .. -2 have no text there and are texts 936..939. The hints' MENU key has six empty columns after its letters: the camera places a hint's word after the width of the key's picture, on its own pages too.

## Zone metering display

GR IV 1.20 / 1.21 (`core/src/fw/gr4v120/aspect/meterview.ts`, `metermenu.ts`; `BuildOptions.meterView`): what it reads, what it draws and how it was checked is in [tools/gr4v120/meter/README.md](../tools/gr4v120/meter/README.md). Its function on the ADJ lever is the last of the table, after Exposure Preview's, Constant Light's and Sensor Shift's, and goes with 5 to 8 slots (`tools/gr4v120/adjslots/check.py` and `tools/gr4v120/meter/test_menu.py` on a build with both). Not together with an interface theme: the engine refuses it and the app switches the other off.

## Battery percentage

`core/src/fw/aspect/battery.ts` (GR IV 1.11; 1.20 / 1.21 in `fw/gr4v120`, `BuildOptions.batteryPercent`, a switch of the app's Image Control page) shows the charge in the battery icon in steps of 10 %, a number inside a battery drawn in the camera's style, instead of the three bars, which stay full down to about 55 %. The charge is byte 3 of the sub-CPU's 16-byte power report (byte 0, low nibble: the source, 1 = battery; byte 1: voltage x10; byte 2: the 0..4 step the bars show), which CpuInformationService keeps in a double buffer and every photo records in its maker note (tag 0x0216), but which the camera never shows. A hook in front of GetBatteryIcon (0x5339A1E8, shooting screen and playback) reads it without calling anything: guard 0x5537D2FC bit 0, holder 0x5537D1D8, service [holder + 4], index [service + 0xAC] (bit 15: the writer is busy, take index - 1), report at [service + 0x5C + 4 x index] + 4. It shows 10..100 (icons 1009..1018, 60x40) when the report says battery, is 0..100 and agrees with the step to within one, and keeps the shown step until the charge is 9 or more away (one byte, 0x55837300 / 1.20 0x55839040: the first of the 64 bytes of the C library's sbrk arena, which nothing in the firmware calls, between the 44 zero-filled bytes the other additions use and the camera's heap at 0x55837340 / 0x55839080; the start-up zero fill is extended over it, last of all the additions). Below 5 %, without a usable report and on external power the camera's own icon stays. Test builds (`batteryDiag`) show "?" (no usable report) and "!" (disagrees with the step) instead. `tools/battery/check.py BUILT.rtos OFFICIAL.rtos [--diag] [--sequence CSV]` runs the hook in an emulator against a model of these rules (about 26,000 calls: every charge and step, both buffers, long sessions, registers and memory touched).

## Distances in feet

`core/src/fw/gr4v120/aspect/units.ts` (GR IV 1.20 / 1.21, `BuildOptions.distanceFeet`, the Distance Unit choice on the app's Additions page; metres unless asked for) shows the camera's distances in feet. Snap Focus Distance is texts 66..73 (0.3m, 0.4m, 1m, 1.5m, 2m, 2.5m, 3.5m, 5m; the same in every language), which the menu, its list, the shooting screen (0x533B5C00 turns the distance in cm into the text; -1 is ∞, text 13) and the ADJ lever all show: they become 1ft, 1.3ft, 3.3ft, 4.9ft, 6.6ft, 8.2ft, 11ft and 16ft in every language (two figures). The manual focus scale's labels are icons set by 0x53592728 (1.21: 0x53593050, the same code): the unit and up to five figures at fixed places, chosen by the scale (byte + 0x124 of its view: m or cm) and the nearest focus distance (0x533B1198: 60 or 120): m, ∞, 5, 3, 1, 0.3; cm, 30, (none), 15, 10, 6; cm, 30, (none), 24, 20, 12. Each `mov r1, #icon` gets an icon of its own (1130..1142, 30x20): the same distance in feet or inches at the same place (ft, ∞, 16, 9.8, 3.3, 1; in, 12, 5.9, 3.9, 2.4; in, 12, 9.4, 7.9, 4.7); ∞ stays the camera's. The icons are drawn in the style of the camera's own labels (white figures with a black outline, smoothed towards it) by `tools/units/labels.py` from Barlow Semi Condensed and committed as `units-icons.ts`. `tools/units/check.py RELEASE OFFICIAL.rtos BUILT.rtos` runs the label function of both files in an emulator for both scales and both nearest distances: the same views and places, the camera's labels and the feet / inch labels. Not changed: the altitude of a picture's position in playback ("%dm") and the Direct Flash menu's guide numbers (metres, as guide numbers are given).

## Dim-light AF (GR IIIx 1.60, 1.70, 1.71, 1.72; GR III 2.10, 2.20, 2.21, 2.22)

`core/src/fw/gr3x/dimaf.ts` (`BuildOptions.dimLightAf`, `features.dimLightAf`, a switch on the app's Additions page; off unless asked for) changes nineteen words of the contrast AF in place: no hook, nothing appended. It is the setting "X875+FALLS2+OPT+NO29" of a study of the GR IIIx 1.60 contrast AF ([nils-fl/RicohGR](https://github.com/nils-fl/RicohGR): `docs/af-subsystem.html`, `docs/af-debug-log.html`), found with the camera's own AF debug log and a Wi-Fi bench that patched the RAM between presses, then searched with Optuna. The peak detector of CafDetection: 0x5340c590 scales the margin a sample must rise by from a per-mode base (six floats at 0x53c16bb0); its ten instructions at 0x5340c5f0..0x5340c614 become x^0.875 (x / x^0.125, three vsqrt and a vdiv; the same bright-light branch to 0x5340c618 and the 0.25 floor), and the six bases are x 0.32. Mode 0's absolute floor of the detector threshold (0x53c16d14, read only by 0x5340c3c4) goes from 0.02 to 0.014; the rising run that arms the detector's return value ([0x53c16cc0], read only at 0x5340dcc0) from 3 to 2 samples. The frame rate: 0x533f4a70 picks the AF drive level from three values at [CAF + 0xfcc]; its level-3 store (0x533f4b10, `movhi r3, #3`) becomes `#2`, so light that gives 29 fps gives 49 fps, and levels 0..2 (200, 100, 49 fps) are unchanged.

Every word is in the contrast-AF units CafProcess, CafDetection and CafWobbling (compiled back to back, 0x533f3d18 .. 0x53417990) or in data only they read; the two patched functions have 5 and 3 callers, all of them AF code. That code runs only while the camera focuses in a shooting mode, so the update mode (MENU held at power-on) never runs it. On the camera, with the arms shuffled: in a scene where the stock AF searches at 29 fps, 72 presses, all locked, stock 622 ms median, this setting 486 ms (permutation test p = 0.001), final positions as stock's; AF-C held in dim light, first run of each half-press: stock 12 / 12 locked, 1769 ms median, this setting 15 / 16, 1026 ms; a bright scene (stock at 100 fps): stock 322..327 ms, this setting 315 ms. The same nineteen words (built by the study's own tool) were flashed on a GR IIIx and used from 2026-11-20 to 2026-11-25. GR Mod's build changes exactly those words of the official RTOS (`core/test/gr3x-dimaf.test.ts`); the build recipe records `dimLightAf`, so the file is read back and verified. Offered only on GR IIIx 1.60: GR III 2.10 is the same program but a different lens and was never tested, and the addresses are not mapped for 1.70 / 1.71.

1.70 and 1.71 (GR Mod's port): the contrast-AF region is the same code in all three releases up to relocation (masking the
movw / movt pairs, branch offsets and pointers, only a block of linker veneers moved). Each code site was found once with
the code around it (the margin scale at +0xf0 / +0x2a40, the drive-level choice at +0xf0 / +0x2a38) and each data word
through the same movw / movt of the same code (-0x6c0 / +0x7e58), every value equal; the addresses are in
`tools/port/gr3-p2-overrides.json` and `gr3-p3-overrides.json`. Two stock words differ, both overwritten: the movw of the
0.25 floor's address and the bl to sqrt. The words written are the same. 1.72: the code where 1.71 has it, the data 0x28
lower (+0x7e30).

GR III 2.10 / 2.20 / 2.21 / 2.22: each RTOS is the GR IIIx one of the same program (1.60 / 1.70 / 1.71 / 1.72) but for 18 or 19
identity words (camera name, version, build), none in the contrast-AF code or data, so the same nineteen words change
the same code (the lens is handled at run time elsewhere). The tuning was found with the GR IIIx's 40 mm lens; on the
GR III's 28 mm it has not been tried on a camera.

## Second matrix

Every imported preset (.cube / .xmp) is fitted as a colour matrix, three tone curves and a post-curve ("second") matrix (`core/src/color/fit.ts`): the plain fit first, then all three together on the same CIE76 objective. The camera applies the second matrix after the tone curves, together with the saturation setting; each slot gets its nine saturation matrices multiplied by it (Q9 rows of 512), so the saturation setting keeps working. On nine test presets the mean error drops on all of them (e.g. Provia 100F ΔE2000 1.32 → 0.43).

## Added Image Control slots

`core/src/fw/aspect/slots.ts` adds up to twenty looks (styles 34..53; six up to 0.8.1) after Cinema (Green), each with its own matrix, curves, second matrix, ASCII name (texts 846..851, then 864..877) and icon (768..779, then 782..789). A new look's records are complete copies of Cinema Yellow's with its own colour data and Standard's multi-axis blocks; the four style tables are copied with the new styles appended to each camera variant's row, and everything else that knows the style numbers (menu order and counts, names, icons, the ADJ list's own icon lookup, the shooting overlay, RAW development, look visibility, the live-view parameter generator) is extended. Tried on a GR IV HDF as test firmwares 022..034 (022 copied incomplete multi-axis records and the camera stopped on the first ADJ highlight of a new slot). Since 0.7.1 in-camera RAW development keeps an added look's parameters in Cinema Yellow's row of its own parameter table (with the look's own row, row 0, every parameter was "absent": the screen showed -4 and developing stopped the camera); as in the settings, that row has one owner per custom base and the module keeps the other looks' values, so every added look starts from its own saved values and keeps its own changes; and pictures name the added look in the maker note (ImageTone 0x8110, 0x8111, ...; before, Standard) with Cinema Yellow's parameters, which playback and RAW development read back: the playback information shows the slot's icon and parameters.

Halation (`core/src/fw/aspect/halation.ts`, module `tools/halation/halation.c`, camera screens `core/src/fw/aspect/halation-ui.ts`): the light of the highlights spread around them, either red (CineStill 800T: cinema film without its anti-halation layer) or white (a soft bloom in each light's own colour, like the GR IV HDF's highlight diffusion). Every added slot has it; Cinema Yellow / Green only with a preset and when GR Mod is asked to. In the camera (0.8.2) the look's Toning row (parameter 8, which does nothing for these looks) becomes a "Halation" row built like Grain Effect's: an Off / On slider, and Fn opens Grain Effect's own submenu with the halation's title and two rows, Strength (Weak / Medium / Strong) and Colour (red / white); the same on the in-camera RAW development screens. Off / on, strength and colour are encoded in the Toning byte (0..11; 0, 1, 2 keep their earlier meaning: off, weak red, strong red), which travels with the settings, U1–U3, the picture's record, RAW development and the maker note (3..11 are written as codes 4..12 and read back); the native readers that hand it to the image engine see 0..2 only. The development step that reads the frame's record (0x539113DC) leaves the style and the decoded level and colour in a word; the module runs at the start of JpegEncodeMacroProcess::Execute (before the date imprint) on every picture of the frame: light through the look's own table (the value taken back through the look to linear light; it starts softly, with the square of the light above a start), averaged down to at most 1024 px, spread twice (a narrow fringe and a wider glow, three box passes each, relative to the width), then a table lifts red, green and blue towards white (red: red first; white: three maps, each channel by its own). Gains 12 / 18 / 24. GR Mod's preview runs the same integer computation (`halateYcc`), bit for bit; the module was checked against it in an emulator. Live view does not show it; RAW files are not changed. White on GR IV after 0.8.9 (`HALATION.scatter`, `HALATION.whiteStrong`; the context's `struct scatter`): Weak and Medium are a diffusion filter instead of a glow (Black Pro-Mist 1/8 and 1/4, the GR IV HDF): no start, a share k = 0.08 / 0.15 of all the light, in linear light, is spread with three widths (sigma 0.004 / 0.02 / 0.06 of the width, shares 0.5 / 0.35 / 0.15) and laid back, (1 - k) L + k blur(E), where E opens clipped highlights up again (times 1 + 7 x^2 above 0.55 of white in the brightest channel): lamps glow, faces and white clothes get a faint haze, nothing turns into a white patch. Strong is the 0.8.2 white glow starting lower (150 of 255 as Standard renders grey, its own table per look) with gain 25. Red, the encoding, the Fn submenu and RAW development are unchanged. GR III / IIIx keep the 0.8.2 white (their builds install the 0.8.9 module, `halation-code-089.ts`; the preview is told which). `tools/halation/check.py` (and its 1.20 copy) runs a build's module on camera pictures in an emulator against `halateYcc`, byte for byte. Speed (0.9.7): the module is the wait after each shot, so it is compiled -O2 and its loops are written for it (the column blur runs row after row through running sums and a ring of the rows it still needs, spans of pixels no glow reaches are passed over, the white glow's shares come from a table); the numbers are the same. Instructions for a 6192 x 4128 picture, with `--full`: red 0.34 to 0.37 G (0.54 to 0.59 G before), white Weak / Medium 3.3 / 3.4 G (4.7 / 5.0 G), white Strong 1.33 G (2.4 G). The diffusion of Weak and Medium works on every pixel pair (to RGB, linear light, back), about 200 instructions each, which is what is left.

Adjustable parameters: the firmware keeps them per factory style, and whatever reads them for the selected look takes the new styles as Cinema Yellow (18). Each new look still has its own values, kept per photo/movie set and across power-off: Cinema Yellow's fields hold the values of the look selected in a set, the other looks' values wait in a table of a native module (`tools/slotparams/slot_params.c`, pre-compiled per slot count by `gen_slotparams.py` into `slotparams-native.ts`) saved as its own record (HTData 12) after the settings. The module takes over the 13 getters and setters of Cinema Yellow's parameters and the 8 "style of set" setters, and chains to the settings load/save. The 88 change functors of those fields (which give the value to the camera model behind the parameter screen), the parameter screens' list choice (grain), the main menu's Image Control row and the digital-filter step (grain, Clarity) take the new looks as Cinema Yellow as well. New looks start at the neutral values, which the parameter screen also shows as their defaults. The table keeps a fingerprint of each slot's preset (0.8.2): a slot whose preset changed starts again from the neutral values, in every set and in U1–U3; the other slots keep theirs. U1–U3 share the table; a settings reset does not reset it.

## Settings guard

`core/src/fw/aspect/guard.ts` (every build from 0.8.2): when the settings are loaded (start), saved (power off) and when U1–U3 are recalled, values this firmware does not know go back to factory ones: a look that is not an installed added slot becomes Standard, a ratio that is not in the menu 3:2, soft focus on an ADJ slot without the feature off. Such values stay in the camera after a firmware with more additions was written; the firmware then looked them up past its tables, and the camera could freeze.

## Image Control menu order and hidden looks

`core/src/fw/aspect/looks.ts` lets the user reorder the Image Control menu and hide looks they do
not use. It does not add code: the menu order is a 20-byte table at `0x53DBE388` (one byte per
style, 11..30), and hiding a look redirects its entry in the visibility jump table
(`0x533CC6F8` for styles 11..24, `0x533CC648` for the monochrome looks 25..30) to the
firmware's existing `mov r0, #0 ; bx lr` stub at `0x533CC748` / `0x533CC670`. The menu builder
`0x533CC78C` walks the table in order and skips hidden looks, so the list capacity and every
count constant stay unchanged.

The UI puts the order/hide card on the Image Control page: rows can be dragged or moved with the
arrows, the eye toggles a look, Standard (style 11, and 25 for the monochrome looks) cannot be hidden, and "reset" restores the
factory order. The order is saved in `project.json` (`lookOrder`, `lookHidden`). Added slots
(styles 34..53) participate in the order; hiding an added slot uses the slot visibility hook that
`slots.ts` already installs.

- Without added slots or other additions the file keeps the official layout: only the order table
  and the visibility words change (in place, like the monochrome looks).
- With added slots, ratios, date imprint, etc. the grown layout is used; the order table points to
  a new array holding the factory looks and the added slots in the chosen order.
- `validateLookLayout` refuses an incomplete order, duplicates, hiding every look and hiding
  Standard. The order table itself was verified on a camera: order `[12,11,...]` shows Vivid then
  Standard, and `[17,18,11,...]` shows Positive Film, Cinema Yellow, Standard.
- A look that is hidden is also absent from the ADJ list and RAW development's list (both lists are
  built through the same visibility check). If the camera's settings select a look that is now
  hidden (the standard photo or movie set, also in U1–U3), the settings guard turns it into Standard
  when the settings are loaded, saved or recalled (11, or 25, the monochrome looks' Standard, for
  25..30; neither can be hidden). Custom sets keep their look. The layout is recorded in the file,
  so the program recognises and verifies it (`tools/looks/looks_check.py` runs both lists and the
  guard in an emulator).

## Power-off pictures chosen in the camera

`core/src/fw/aspect/shutdown.ts` (camera side: `tools/shutdown/shutdown.c`, compiled by `tools/shutdown/gen.py`) builds 1 to 8 pictures into the firmware and lets the camera choose among them: Setup > Display > End Screen opens a submenu with Type (the camera's own type 1 / 2 list, unchanged) and Picture, a list of the factory picture of this camera and the pictures by name, each with a 520x200 thumbnail above the list. `tools/shutdown/menu_check.py` runs the menu in an emulator. The approach follows gr-custom-tool's End Screen list (Copyright (C) 2026 DoYitNow, GPL-2.0-only); the code is GR Mod's own.

- The pictures are files of the RES section, `A:\Resource\Jpeg\GRMOD<k>.jpg`, inserted after `SymKey.jpg`; the firmware update writes them to the camera's A: drive. Each is a 720x480 baseline JPEG of exactly 2 x 0x6000 - 36 bytes (highest standard quality that fits, padded with comment segments), so that RES grows by whole container frames (`growPayload`, `buildGrown`; the self-check and `inspect` accept one run of inserted RES files).
- The table of full-screen JPEGs (0x55013E70, 12 entries) is copied with one entry per picture (numbers 12, ...) for both of its readers; the power-off picture request (0x531B9488) asks for the chosen number, or runs as before.
- The choice is a record of the camera's settings store APData (record 74, created for 75 records instead of 16 at 0x53A80ADC): `{'MSDO', identity}`, written when a row is confirmed and again at every settings save. A missing or foreign record, or one naming a picture that is no longer listed, means the factory picture.
- The menu's controller: the constructor builds 3 + n rows from an appended array of row types; refresh, confirm, up / down and footer go through the module. Names are texts 853.. (853: the factory row, "Original" / オリジナル / 原廠 / 原厂), thumbnails icons 992...

Checked in an emulator on built files (1, 2 and 8 pictures, alone and with every other addition): the picture request for every camera variant and record state, the constructor, ticks, labels, confirm, up / down at the ends, thumbnails, the store's record count and the settings save chain.

## Updates

The program can update itself (`shell/internal/update`, UI in `ui/src/updates.tsx`). At start (switchable off in the dialog) and from "Check for updates" in the ? menu it reads `update.json` and `update.json.sig` from `https://github.com/Maxwooow/Ricoh-GRMod/releases/latest/download/`, then from the release tagged `fw1.11` (the channel 0.8.0..0.8.6 read first, whose files every release replaces); up to 0.8.6 a version 0.9 or later was only reported, never installed; from 0.8.7 every newer version is installed (`GRMOD_UPDATE_SOURCE` replaces these addresses for tests). The manifest is accepted only if its Ed25519 signature verifies with the public key in `shell/updates.go`; the package (Windows: `GRMod-x.y.z.exe`, macOS: `GRMod-x.y.z-mac.zip`) only if its size and SHA-256 match the manifest. Windows renames the running `GRMod.exe` to `GRMod.exe.old` and puts the new one in its place; macOS moves the running `GR Mod.app` to `.GR Mod.app.old` and the unpacked new bundle into its place. The shell then closes its window, starts the new program with `--after-update=PID`, which waits for the old one to end and removes the `.old` copy. An app that macOS runs translocated (never moved out of the download folder) or a folder that cannot be written is not replaced; the dialog offers the download page instead.

Publishing a release: build, then

    go run ./tools/updatesign -key PRIVATE.key -version X.Y.Z -notes-zh "…" -notes-en "…" \
        -windows dist/GRMod.exe -mac dist/GRMod-mac.zip -out dist/release

(in `shell/`) and upload everything in `dist/release` (plus the .dmg for new users) to the GitHub release `vX.Y.Z`, which must be the latest release, and the same four files to the release `fw1.11` (replacing its files). The private key is not in the repository.

## The UI

The Image Control page has one card of switches under the two slots: soft focus (ADJ lever), date imprint (with its menu) and monochrome looks (not shown for the Monochrome model). They are saved with the project (`soft`, `dateStamp`, `monoUnlock` in `project.json`) and passed to `Engine.buildFirmware`; the firmware copies page reads them back from a file through `Engine.inspect`.

Going back to the factory firmware ("Write factory firmware" on the Image Control page, or an official copy on the firmware copies page) asks first, in red, whether the camera's settings were reset (Setup › Reset › Reset to Factory Default): settings made with GR Mod's firmware (an added slot or ratio selected, soft focus on the ADJ lever, the date imprint) are values the official firmware does not know. Cancel has the focus; only the red button writes.

## Combinations

Anything that appends code or icons (ratios, ADJ soft focus, date imprint) gives the grown layout: RTOS grows, and ICONBIN too when icons are added (a build that only appends code, like the date imprint of a test build with a fixed setting, leaves ICONBIN as it is; `growPayload`, `grownRanges`, `Engine.inspect` and the self-check accept either). The monochrome looks (`core/src/fw/aspect/monounlock.ts`, 13 words) on their own are written in place, like Image Control edits: official layout plus the checksum compensation word; `Engine.inspect` recognises them when all 13 words are there. With any of the other additions they go into the grown build and its feature byte (bit 2). `core/test/combinations.test.ts` builds every combination, checks the self-check and what `inspect` reads back, that soft focus alone is unchanged, and that all additions with the contents of the earlier test firmware (`core/test/fw-helpers/test-firmware.ts`) give test firmware 017 byte for byte. `tools/testfw/build.ts` builds such test files.

## Licence

GR Mod is free software, licensed under the GNU General Public License version 2 only (SPDX: `GPL-2.0-only`); the full text is in `LICENSE`. A build given to anyone else has to come with its complete source under the same licence.

- The aspect-ratio compiler under `core/src/fw/aspect/` and `tools/aspect/` is a port of [DoYitNow/gr-custom-tool](https://github.com/DoYitNow/gr-custom-tool) (GPL-2.0-only); `third_party/gr-custom-tool/NOTICE.md` lists what is derived from it, and the C sources in `third_party/gr-custom-tool/native/` keep their own copyright lines.
- The monochrome looks follow the method of [lemonadesaltbagel/GR4-MonoUnlock](https://github.com/lemonadesaltbagel/GR4-MonoUnlock); no code of that project is included.
- Not covered by the licence: the sample picture `ui/src/assets/preview.jpg` , and Ricoh's firmware, which is not part of this repository (the program reads it from the user or downloads it from Ricoh's site under Ricoh's own licence terms).

On 1.20 / 1.21 the three are the generated copies in `fw/gr4v120/aspect` (tools/port, `gr4-120.json`;
1.21 through its address table). The code is the same; what differs: GetBatteryIcon's own icon
numbers (1.20: bars 0x104..0x107, 1.11: 0xF4..0xF7; the hook does not use them), and the battery
percentage's icons are 1100..1111 on 1.20 / 1.21 (1.11: 1009..1020), after Direct Flash's settings
icons there (1004..1054). The emulator checks have copies in `tools/gr4v120/{battery,grid,shade}`
and `tools/gr4v121/...`; `core/test/gr4v120-additions.test.ts` builds each on both releases.

Test 084 (`fw/gr4v120/aspect/viewmenu.ts`, 1.20 / 1.21 only) moves two of the choices into the camera:

- The shade comes with every added ratio (`BuildOptions.ratioShade` / `ratioShadeTone` do not apply; the
  engine reports `features.shadeMenu`). How dark is a line of the still menu after Aspect Ratio, "Ratio
  Frame Shade" (比例取景半暗), opening a list Black / 75% / 50% / 25% / 0%, kept in bits 3..5 of byte 0x109
  of the user settings (Direct Flash's fastest shutter speed keeps bits 0..2 and reads only those): 0, the
  byte on every camera and after a reset, is 75 %. Black is UI palette colour 1, 50 % colour 16; the palette
  (48 ARGB words at 0x540781EC, read by the 32-bit fill through `ldr r0, [r3, r0, lsl #2]` at 0x53926304)
  has no black at 75 % or 25 %, so its lookup reads a copy of 256 words with 0xC0000000 at 0xF0 and
  0x40000000 at 0xF1. The shade's Draw reads the byte and a table of the colour per code (`ShadeSetting`
  in shade.ts); 0 draws no bands (the grid lines still go in the window).
- The custom grids are values of the camera's Grid Style list (list record 93, after 3x3 and 4x4: "Custom
  3x3 Grid" / "Custom 4x4 Grid" when they differ from the camera's), with bit 6 of the same byte; the
  camera's style byte (0x8D9 of the settings object) keeps 0 / 1. grid.ts's hooks (`GridSelect`) draw the
  custom lines only with the bit set, the native ones otherwise; the layout marks what it laid out at +0xF7
  of the grid view (0x80 / 0x81), and the Draw lays the view out first when the mark is not the one chosen
  (the flag can change without the style, and then the camera does not lay the view out again).
- With flash TTL, texts 135 and 137 (Flash On+Red-eye, Slow Sync+Red-eye) become, in every language, the
  name of the same mode without red-eye reduction (texts 134, 136) and " TTL": "Flash On TTL", "Slow-speed
  Sync TTL"; in Chinese "TTL" goes before the word flash: "强制 TTL 闪光", "低速同步 TTL 闪光" (Traditional "強制 TTL
  閃光", "低速同步 TTL 閃光"). Texts 134 and 136 stay.

`tools/gr4v120/viewmenu/check.py BUILT.rtos OFFICIAL.rtos [--shade] [--grid JSON] [--ttl]` runs the line,
lists and icons in an emulator; `tools/grid/check.py ... --select 0x550833b5:0x40` and
`tools/shade/draw_check.py ... --setting 0x550833b5:3:7:c0000000,ff000000,80000000,40000000,0,c0000000,c0000000,c0000000`
check the drawing (the grid in 3:2, 1:1, 4:3, 16:9 frames and the added ratios' windows).
