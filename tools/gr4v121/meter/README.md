# Zone metering display: arithmetic and drawing (GR IV; step 2, not in any build yet)

The feature being built: a metering mode that shows the scene's brightness by zone, as EV against the exposure set,
in hexagons over the live view (after the rear display of the Minolta α-7 / Maxxum 7: a zone at least 1 EV brighter
is white, at least 1 EV darker black). Step 1 is `tools/gr4v121/meterlog` (test builds that record what the
camera's own live view AE measures).

This folder has what does not depend on step 1's open questions (how a half-press shows in the camera, the zero
point, the lens' fall-off): `meter_core.c`, integers only, compiled for the computer by `test_host.py` and later
inside the camera module.

- Layouts: pointy-top hexagons in rows of alternately n and n - 1, centred on the 720 x 480 screen: 14 zones
  (3 rows of 5 and 4, the α-7's count), 33 (5 rows of 7 and 6), 67 (7 rows of 10 and 9).
- Zones: the luminance word of every block whose centre lies in a hexagon. The word is the camera's own metering
  quantity: with the records of test firmware 163 it is 96 pixels x (0.300 R + 0.586 G + 0.113 B) of the block's
  means, to 0.01 % (64 x 64 blocks, 96 pixels counted in each, black already taken off).
- EV: log2 in 1/256 EV from a 33-entry table (under 0.006 EV off), thirds of an EV rounded half away from zero,
  labels "+1.3" / "-0.7" / "0", beyond 3 EV the sign alone.
- Drawing: the camera's UI offers a rectangle fill in palette colours (what GridView draws its lines with,
  `core/src/fw/gr4v121/aspect/framing.ts`), so everything is rectangles: the outline (the slanted sides in steps of
  two rows), the tint, a 5 x 7 font scaled 2 to 4 times with one rectangle per run of pixels, a dark plate behind a
  label on an untinted zone. At most 146 / 110 / 86 rectangles a zone in the three layouts.

Seen in 163's two start records (a plain wall, f/2.8): the corners about 1 EV under the frame's mean and the centre
0.7 EV over it. The blocks are not corrected for the lens' fall-off; the display will have to be.

    python3 tools/gr4v121/meter/test_host.py                          # the checks (needs gcc)
    python3 tools/gr4v121/meter/test_host.py RECORD.BIN OUT.png       # a meter log record drawn in the three layouts
