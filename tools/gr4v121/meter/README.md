# Zone metering display (GR IV 1.20 / 1.21; step 2, test builds only)

The feature being built: a metering mode that shows the scene's brightness by zone, as EV against the exposure set,
in hexagons over the live view (after the rear display of the Minolta α-7 / Maxxum 7: a zone at least 1 EV brighter
is white, at least 1 EV darker black). Step 1 is `tools/gr4v121/meterlog` (test builds that record what the
camera's own live view AE measures).

`meter_core.c` is the arithmetic and the drawing (integers only), compiled for the computer by `test_host.py` and
for the camera inside `meterview.c`, the first version that runs on a camera (test builds, `meterView`; what it does
and how it is entered is at the head of that file, its installer is `core/src/fw/gr4v121/aspect/meterview.ts`).

- Layouts: pointy-top hexagons in rows of alternately n and n - 1, centred on the 720 x 480 screen: 14 zones
  (3 rows of 5 and 4, the α-7's count), 33 (5 rows of 7 and 6), 67 (7 rows of 10 and 9).
- Zones: the luminance word of every block whose centre lies in a hexagon. The word is the camera's own metering
  quantity: with the records of test firmware 163 it is 96 pixels x (0.300 R + 0.586 G + 0.113 B) of the block's
  means, to 0.01 % (64 x 64 blocks, 96 pixels counted in each, black already taken off).
- Crops: the blocks cover the whole frame; in the 35 and 50 mm crops the screen shows the middle 4944 / 6192 and
  3504 / 6192 of it, and so do the zones.
- EV: log2 in 1/256 EV from a 33-entry table (under 0.006 EV off). A zone's value is
  log2(L / (gain / base x seconds)) + the live view's Av - (Tv + Av - (Sv - 5)) - 8.65, L the zone's mean luminance
  word / 96, plus the lens' fall-off the camera's JPEG takes out (0.92 r^2 + 0.08 r^4 EV at the zone's centre):
  0 is where the camera's spot metering puts its target, and the exposure compensation and the dials move every
  zone as they move the picture. Measured with test firmware 170 (`tools/gr4v121/meterlog/README.md`).
- Shown as the alpha-7 does: thirds of an EV, nothing but the outline within 1 EV, from 1 EV a bright or a dark tint
  with "+1.0" .. "+3.0" / "-1.0" .. "-3.0", beyond 3 EV the sign alone.
- Drawing: rectangles only (the outline with its slanted sides in steps of two rows, the tint, a 5 x 7 font scaled
  2 to 4 times with one rectangle per run of pixels); at most 146 / 110 / 86 rectangles a zone. On the camera they
  are written to the UI's 32-bit layer after it is rendered, only over pixels nothing was drawn on or the module's
  own.

Files: `meter_core.c` / `.h`; `meterview.c` (the camera module) and `gen.py` (compiles it, no divide instruction, the
constants after the code, position independent); `test_host.py` (meter_core on the computer); `test_view.py` (the
module inside a built firmware, in unicorn, against meter_core on the computer: values and pixels); `read_mv.py`
(the state files the module writes to the card).

    python3 tools/gr4v121/meter/test_host.py                          # the checks (needs gcc)
    python3 tools/gr4v121/meter/test_host.py RECORD.BIN OUT.png       # a meter log record (version 3) drawn in the three layouts
    python3 tools/gr4v121/meter/gen.py                                # needs ziglang, capstone
    python3 tools/gr4v121/meter/test_view.py BUILT_RTOS.bin RECORD.BIN [RECORD2.BIN]   # needs unicorn; OUT.bin.rtos of tools/testfw/build.ts {"meterView":true}

On a camera (test firmware 173, then 174, GR IV 1.21, 2026-12-30): the zones show, follow a half-press and the
dials, stay after a picture; pictures, playback and the menus work. 173 had two faults: the values stayed on the
screen in playback, and the live view's gain and aperture were read from fields that are not the frame's while a
half-press is held with the lens stopped down (`tools/gr4v121/meterlog/README.md`). 174 (version 2 of the module)
mended both, confirmed by its 11 state files: the same wall reads 16.55 to 16.73 at f/8 in every state (held or
not, exposure preview on or off, where the live view runs at f/2.8), the values are taken off in playback and come
back. The surface is 736 x 480 words (format 5).

## Settings (version 3 of the module; the camera menu is the next step)

What the owner asked for (2026-12-31), and where it is kept (two padding bytes of the user settings, 0x78A and
0x78B, `meterview.ts`):

| Setting | Values | Kept in | Done |
|---|---|---|---|
| Zone metering display | Off / On; also a function of the Fn buttons and the ADJ lever, as Constant Light | byte 0 bit 0 | module |
| Style | the alpha-7's hexagons / squares (odd numbers a side, one in the middle of the picture) | byte 0 bit 6 | module |
| Zones | coarse / medium / fine: 14 / 33 / 67 hexagons, 15 / 35 / 77 squares | byte 0 bits 1..2 | module |
| Show values from | 0, 0.3 .. 2.3 EV (1 EV as the alpha-7 is the default) | byte 1 bits 0..2, stored ^ 3 | module |
| Only zones with a value | Off / On: a zone without a value is not drawn at all | byte 0 bit 3 | module |
| Imprint on the picture (JPEG) | Off / On | byte 0 bit 4 | module (version 5) |
| Shutter release takes a picture | On / Off | byte 0 bit 5 (set = no picture) | dropped after test firmware 178 (not read) |

A value under 1 EV (a lower threshold) gets a grey tint and light text. A change of style or of the number of
zones drops the values kept on the screen.

The camera menu is `core/src/fw/gr4v121/aspect/metermenu.ts` (2026-12-31, as the owner then asked: the style and
"zones shown" as two lines): a line "Zone Metering Display" last on the still menu's Exposure Settings page, opening
a submenu of five lines (On/Off, Style, Number of Zones, Show Values From, Zones Shown), each a list. Checked by
`test_menu.py` in a built firmware (every list function, the submenu's value line, the still menu's line, the
controller factory, the Fn function). On a camera (test firmware 176, 2026-12-31): the menu and every setting
work; its state files show the squares, 77 zones and the bare zones drawn, nothing failed.

An Fn function, 0x2F (`installFnToggle` in `lamp.ts`, modelled on Constant Light's and chained after it as sensor
shift's is): offered for the Fn buttons and the Movie button, a press switches the display on or off. Texts: only
characters the camera's own texts of a language have (`core/test/metermenu.test.ts`), so the hexagons are
"Standard" in Chinese. Until a camera's menu switches it on, the display is off (the bytes are 0).

## Version 5 (2027-01-01): the ADJ lever, a release without a picture, the imprint (not yet on a camera)

**The ADJ lever's function** (`installAdjOnOff` in `lamp.ts`, Constant Light's made general; `installMeterAdj`):
the last record of the copied function table, Off / On of bit 0, the name and icon of the Fn function. Not in one
build with Sensor Shift (the ADJ slots take functions up to 0x17).

**A second line of the still menu**, "Zone Metering Shooting", right after the first (a submenu holds five lines):
a submenu of two lines, "Take Picture" (On unless bit 5) and "Imprint on Picture" (bit 4), each a list Off / On.

**Take Picture off.** A full press reaches the capture before the UI hears of it: the camera's message task
hands every message whose top byte is 0x21 to a function (its call at 0x53183C14) which, one call further, asks
the current controller (its function at +0xC, with the switch and pressed/released: the message's second word) and starts
the capture; SwitchModel::Notify tells the UI later (test firmware 170: the AE gets 0x42410901 1.4 ms before
Notify of switch 3). So the module is asked at both places: at the hand-over (entry 4) a pressed 0x21600203 is
kept back when the display is on, Take Picture is off and the release is half pressed (as this task saw it:
0x21600202, or as Notify did), and with it every later 0x21600203 until the half-press is released; Notify of
switch 3 is then left out too (entry 1 answers 1). The values on the screen stay, as after a picture. With the
display off a picture is always taken. Not known before a camera shows it: whether anything else of the camera
waits for the full press it never sees (the half-press goes through as ever, so focus and AE lock are the camera's).

**Imprint on Picture.** At a full press with values on the screen (Notify of switch 3) the module keeps what the
screen shows; at the next entry of JpegEncodeMacroProcess::Execute (entry 5, the date imprint's place: with the
date imprint in the build this stub runs first and goes on to its stub) it draws the same zones into every
picture of the step (YCbCr 4:2:2, the photo and its smaller copies; planes that are the photo's again are left
out), blended to white, black or grey with the screen's shares and the colour taken out by the same share, the
rows brought into the cache before and written out after, as `tools/gr4v121/datestamp/datestamp.c` does. The
screen is the 3:2 frame: a photo of another shape is its middle, a smaller copy with bars has the photo's shape
fitted first. Once per press: the other frames of a continuous series get nothing; a JPEG step more than 300
live view frames after the press gets nothing; a raw-only picture has no JPEG step (the flag goes at the next
full press). Nothing is drawn into the DNG. Not known before a camera shows it: how long the drawing takes on a
26 MP picture when most zones are tinted, and whether the step that is hooked is entered for every JPEG the
settings can give (the date imprint is, by the same hook).

`test_view.py` runs all of it in a built firmware: the hand-over kept back or not in every order of the two
tasks, the planes byte for byte against the same arithmetic written again in Python for a 3:2, a 1:1 and a 16:9
photo with a smaller picture of another shape, the cache calls, the registers; `test_menu.py` the second line,
its submenu and lists, and the ADJ function. The state file is version 5 (2472 bytes; `read_mv.py`): `blocks`
counts the full presses kept back, `burns` the pictures drawn into.

    python3 tools/gr4v121/meter/test_menu.py BUILT_RTOS.bin OFFICIAL_RTOS_LENGTH   # 0x140b600 (1.20), 0x140ce00 (1.21)

## Version 6 (2026-12-31): after test firmware 178 on the camera

178 (version 5) on the camera: the ADJ function, Take Picture off (4 presses kept back, no picture, nothing hung)
and the imprint all worked; three pictures carry the zones (14 hexagons, 67 hexagons twice), the same as the
screen. What the owner did not like: after a full press the values stayed and went on changing (they followed
the exposure set, which the camera's own AE keeps moving in the automatic modes). His decision: the full press
does nothing for the display any more.

- The values show while the release is half pressed and follow the scene and the exposure set; let go, they go,
  with or without a picture. A full press only notes what the screen shows, for the imprint.
- "Take Picture" is dropped: the hand-over of the release message is the camera's own again, Notify is always
  gone on with, bit 5 is not read (a camera that ran 178 may still have it set).
- The second still-menu line is dropped. The submenu's five lines are now On/Off, Style / Number of Zones (one
  list of six: hexagons 14 / 33 / 67, squares 15 / 35 / 77), Show Values From, Zones Shown, Imprint on Picture.

The state file is version 6 (the size of version 5; the fields of the dropped parts are spare).

## With the other additions (2026-12-31)

Until here a build with the display refused flash TTL (the same call after the live view AE, and the same RAM
word), Sensor Shift (the same entry of SwitchModel::Notify) and the live-view shade (the same two ends of the
layer render). Now each place is gone through instead of taken (`meterview.ts`):

- the frame stub calls flash TTL's stub (which calls the camera's function) and then the module;
- the key stub goes on to Sensor Shift's stub, so the display sees every event first and changes none;
- the shade's two stubs end in a branch to the render stub, so the bands are whole before the zones are drawn:
  a band's pixels have the band's alpha or more (0x40, 0x80, 0xC0), none of the module's own, so no zone is
  drawn on a band, and the shade never puts a band "under" one of the module's pixels;
- the JPEG step: the module with its context is installed right after the date imprint and before halation and
  the HDR gain map, each of which runs before what was there, so a picture gets halation's glow, then the zones,
  then the date on top, then the film grain (the step's second word) over all;
- the state pointer has a word of its own, the one after handheld night's (0x55839280), before the heap, which then starts at 0x55839300
  (`installMeterViewRam`, after subject recognition and handheld night, before the 4K movie AF's area);
- the ADJ function is the last after Sensor Shift's (up to 0x18: the limits of the ADJ slots, the settings guard
  and soft focus's slot getters are one higher), and Sensor Shift's check of the held Movie button's list allows
  two earlier additions.

Built and run by `test_view.py` / `test_menu.py` (1.20 and 1.21): alone, with each of the three, and with every
addition a GR IV build can hold at once (with and without the Modern theme, whose private copy of the layer
render keeps the two branches). Not on a camera yet. Still refused: the meter log and the HDR diagnostics (test
tools). Known and left: the Modern theme's palette is installed after the display's check of the UI palette's
alphas, and what the theme draws itself over the live view has not been looked at with the zones on.

## Not with an interface theme (2026-12-31)

Looked at with the two themes of 0.9.11 (Modern, iOS Style; a local merge, both releases, alone and with every
addition): everything builds and `test_view.py` / `test_menu.py` pass. A theme's own copies of the layer render
carry the two branches, iOS Style's touch module enters SwitchModel::Notify first and comes on to this stub, the
RAM words do not meet. What does not fit is the picture: the zones are drawn only where the theme draws nothing,
so Modern's bottom bar cuts the last row's values, and iOS Style's left column (white readings) and right
controls sit on the outer zones. Also: the themes' images are anti-aliased, and about 1 % of their pixels have
one of the module's five alphas, which the module takes for its own (not visible at 6x; a mask would end it);
and the themes redraw the whole root each time, the zones with it (about 3 million instructions a redraw).

The owner's decision: the display is not made for the themes. A build with both is refused (engine.ts, build.ts);
the app is to undo one when the other is chosen, as it does for a theme and more than five ADJ slots
(`setTheme` / `setAdjSlots` in ui/src/store/features.ts).


## In the app (2026-12-31)

`meterView` is an option of the app's builds now (`BuildOptions.meterView`, `info.features.meterView` on GR IV
1.20 and 1.21; not on 1.11), recorded in the image like every other addition (sixth feature byte, bit 2:
`package.ts`; `inspect` gives `meterView: true`). A record with the display and a theme is not accepted.

The state file of the test builds (`C:\MVbbbbnn.BIN` at each release of a half-press) is not in a build of the
app: the context's file holder word is 0 and `write_out` returns at once. `meterViewDump: true` (a test option)
puts the file service back; `test_view.py` reads the word and expects the files only then.

The card: Additions page, after Sensor Shift (`ui/src/pages/features.tsx`, icon `Ico.meter`, texts `navMeter`,
`meterSub`, `tIcFMeterB`, `meterLine` in eight languages; the menu words in them are the camera's own, from
`metermenu.ts`). `setMeterView(true)` puts the interface theme back to Original and `setTheme` of Modern or iOS
Style switches the display off (`ui/src/store/features.ts`; `ui/test/camera-theme.test.mjs`). A saved project
that has both keeps the theme.

## Version 7: the whole screen whatever the matte; the name (2026-12-31)

The owner, after test firmware 181 (which worked as meant, with Sensor Shift, flash TTL and the shade): the zones
are to cover the whole screen whatever the matte of an added ratio is set to, so that with a matte that lets the
live view through the values are there too; a black matte hides them, and that is as it should be. Until now no
zone pixel was drawn on a band (a band's pixels are neither empty nor the module's).

- `shade.ts` `installRatioShade(..., note)`: with the display in the build the shade's pass after a render
  (`repair`) writes six RAM words, METERVIEW_BANDS = the state pointer's word + 4 (0x55839280 + 8 on 1.20, before the
  heap at 0x55839300 and inside the start-up zero fill): the band's ARGB, the photo window's top and height, its
  left and width, the root's surface. The first word is cleared on entry, so a root without bands leaves 0. The
  module's stub is entered straight after, for the same root.
- The module (`matte`, `over`, `fill`, the erase in `rendered`): with a note for this surface and a band that is
  not opaque, a zone pixel outside the photo's window is the zone's colour over the band, as one ARGB value
  (`over`; alpha at most 0xFE, so that dark text over a black band is not the UI's opaque black). It is written
  where the pixel is the band's own value, one of the six such values, or one of the module's bare pixels; so
  the camera's symbols on a band stay. The shade leaves these pixels (their alpha is the band's or more). When
  the values go, they are told by value (from the band they were drawn over, kept in the state: `band`, the
  word that was `spare_blocks`) and the band is put back, or nothing where the root drawn has no band there.
- Matte Brightness Black (0xFF000000): the note is not used, nothing is drawn on the bands, as before.
- The imprint on the picture is not touched: it never had to do with the bands (the photo is the middle of the
  screen's frame).
- Not looked at: the camera's own ratios (1:1 and the like), where the camera itself shows a cropped live view;
  nothing changes there.

The name in Chinese is 分区测光表 / 分區測光表 (the camera's menu, Fn and ADJ texts, and the app); the other
languages keep theirs.

`test_view.py` (section 9): the note written as the shade writes it, three mattes (75 %, 50 %, 25 %; bands at
the sides, above and below, all round) pixel for pixel against a model, drawn again, taken off with and without
a band on the root drawn; black; a note of another surface; and, in a build with the shade, through the shade's
own pass from both render ends (its "selected ratio" answered with a 16:9 row): the note, the zones over its
bands, the note gone for a root without bands. Not on a camera yet.
