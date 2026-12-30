# Zone metering display (GR IV 1.20 / 1.21; step 2, test builds only)

The feature being built: a metering mode that shows the scene's brightness by zone, as EV against the exposure set,
in hexagons over the live view (after the rear display of the Minolta α-7 / Maxxum 7: a zone at least 1 EV brighter
is white, at least 1 EV darker black). Step 1 is `tools/gr4v120/meterlog` (test builds that record what the
camera's own live view AE measures).

`meter_core.c` is the arithmetic and the drawing (integers only), compiled for the computer by `test_host.py` and
for the camera inside `meterview.c`, the first version that runs on a camera (test builds, `meterView`; what it does
and how it is entered is at the head of that file, its installer is `core/src/fw/gr4v120/aspect/meterview.ts`).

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
  zone as they move the picture. Measured with test firmware 170 (`tools/gr4v120/meterlog/README.md`).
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

    python3 tools/gr4v120/meter/test_host.py                          # the checks (needs gcc)
    python3 tools/gr4v120/meter/test_host.py RECORD.BIN OUT.png       # a meter log record (version 3) drawn in the three layouts
    python3 tools/gr4v120/meter/gen.py                                # needs ziglang, capstone
    python3 tools/gr4v120/meter/test_view.py BUILT_RTOS.bin RECORD.BIN [RECORD2.BIN]   # needs unicorn; OUT.bin.rtos of tools/testfw/build.ts {"meterView":true}

On a camera (test firmware 173, then 174, GR IV 1.21, 2026-12-30): the zones show, follow a half-press and the
dials, stay after a picture; pictures, playback and the menus work. 173 had two faults: the values stayed on the
screen in playback, and the live view's gain and aperture were read from fields that are not the frame's while a
half-press is held with the lens stopped down (`tools/gr4v120/meterlog/README.md`). 174 (version 2 of the module)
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
| Imprint on the picture (JPEG) | Off / On | byte 0 bit 4 | not yet (step 4) |
| Shutter release takes a picture | On / Off | byte 0 bit 5 | not yet |

A value under 1 EV (a lower threshold) gets a grey tint and light text. A change of style or of the number of
zones drops the values kept on the screen.

The camera menu is `core/src/fw/gr4v120/aspect/metermenu.ts` (2026-12-31, as the owner then asked: the style and
"zones shown" as two lines): a line "Zone Metering Display" last on the still menu's Exposure Settings page, opening
a submenu of five lines (On/Off, Style, Number of Zones, Show Values From, Zones Shown), each a list. Checked by
`test_menu.py` in a built firmware (every list function, the submenu's value line, the still menu's line, the
controller factory, the Fn function). On a camera (test firmware 176, 2026-12-31): the menu and every setting
work; its state files show the squares, 77 zones and the bare zones drawn, nothing failed.

An Fn function, 0x2F (`installFnToggle` in `lamp.ts`, modelled on Constant Light's and chained after it as sensor
shift's is): offered for the Fn buttons and the Movie button, a press switches the display on or off. Texts: only
characters the camera's own texts of a language have (`core/test/metermenu.test.ts`), so the hexagons are
"Standard" in Chinese. Not written yet: the ADJ lever's function, the imprint on the picture, the release without
a picture. Until a camera's menu switches it on, the display is off (the bytes are 0).

    python3 tools/gr4v120/meter/test_menu.py BUILT_RTOS.bin OFFICIAL_RTOS_LENGTH   # 0x140b600 (1.20), 0x140ce00 (1.21)
