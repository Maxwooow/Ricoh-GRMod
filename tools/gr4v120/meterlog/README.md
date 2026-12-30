# Meter log (test builds; GR IV 1.20 and 1.21)

Test option `meterLog` (`core/src/fw/gr4v120/aspect/meterlog.ts`; `tools/testfw/build.ts OFFICIAL.bin OUT.bin '{"meterLog":true}'`).
Not a feature of GR Mod: step 1 of a metering display (the live view's brightness by zone, as EV against the exposure
set). It changes nothing of what the camera does and writes what the camera's own live view AE measures to the card,
so that the display's arithmetic can be worked out on the computer before anything is drawn:

- the zero point: which block level is "as exposed", against the camera's own metering (an even wall, the three
  metering modes, exposure compensation, M);
- whether the blocks show the lens' fall-off towards the corners (the same wall at f/2.8 and f/8);
- how the grid of blocks lies on the picture (a small bright thing in the middle and in each corner, against the JPEG;
  flash TTL's records put the grid on about the middle 93.5 % of the picture's height);
- what the 35 mm and 50 mm crops do to the grid;
- where the settings the display needs are kept (metering mode, exposure compensation): records with one setting
  changed at a time.

## What is written

Five hooks (`meterlog.c` has the details). One takes and writes the records:

- after the camera's per-frame live view AE (`0x5368b3d0`, the call flash TTL's frame hook takes: one or the other in
  a build).

Four only log, each in the task it runs in:

- the entry of the function that sets and clears the half-press request of the focus request state;
- the entry of SwitchModel::Notify and the call of the capture-ready fast path of a switch message (the keys; sensor
  shift takes the same two places: not in one build);
- the entry of the AE interface's message handler (the commands the camera gives its AE).

| kind | when |
|---|---|
| 9 | the 90th frame of this power-on, whatever else happens: the module runs and the card takes its files |
| 5 | the rolling record (taken every third frame) as it was when the frame hook paused for more than 100 ms: the last frames before a picture, or before whatever stopped the live view AE |
| 4 | the first frame after such a pause |
| 3 | the first frame that sees an autofocus request in the focus request state (byte 8, 0xB, 0xC, 0xD, 0x11 or 0x12) |
| 2 | the first frame that sees none again |

Each is a file `MLbbbnnn.BIN` in the card's root (`bbb`: three hex digits of this power-on, `nnn`: the record's
number), about 96 KB with 64 x 64 blocks; at most 400 per power-on. A record is a 128-byte head and thirteen sections
copied as they are in the camera's memory (the list is at the top of `meterlog.c`): the AE's exposure record, the live
view AE's data set and exposure, the frame's result and its blocks (per row of blocks `columns` words of block
luminance, then per block pixel count, red, green and blue sums), the AE's settings snapshot, the user settings, the
focus request state, the module's last 256 events (keys, switch messages, the half-press function's calls, changes of
the focus request state, pauses of the frame hook) and the AE's commands (a table of each command with its count, and
the last 160 logged; a command is logged its first 80 times). The fields flash TTL's module reads are named in
`read_ml.py`; the rest is there to be found.

The files are written from the live view AE's task, synchronously, as flash TTL's test builds write theirs: the live
view can stall for a moment. The module keeps a small allocation from the first frame and two record buffers of 96 KB
from the 30th; the rolling record costs a copy of 96 KB every third frame (0.6 to 0.7 ms on the camera, version 2's
start records).

## On the camera

- Version 1 (test firmware 162, 2026-12-28) had the frame hook alone: a record when a frame saw the half-press byte
  (8) of the focus request state set. Sixteen pictures, no file.
- Version 2 (test firmware 163, 2026-12-29) added a hook at the function that sets that byte, to take the press where
  it happens, and a start record. Two power-ons, 18 pictures with half-press autofocus (Pinpoint AF by the pictures'
  maker notes): the two start records and nothing else. They show that the frame hook runs (about every 10 to 13 ms
  at the 90th frame), that the allocations and the card work, a 64 x 64 grid, and that taking a record costs 0.56 to
  0.73 ms. So neither that byte nor that function is the half-press of the release in ordinary autofocus: the
  function's callers set the request for other triggers.
- Version 3 does not need to know what a half-press is to get its data (a picture pauses the frame hook: the rolling
  record is the last metering before it), and logs the keys and the AE's commands so that it can be found.

## Files

- `meterlog.c`: the module (integers only, position independent, no data sections, no library calls), entry
  `meterlog(ctx, object)`.
- `gen.py`: compiles it with zig and writes `core/src/fw/gr4v120/aspect/meterlog-code.ts`.
- `test_arm.py` (with `armlite.py`): a built RTOS with the option; the stub entered as the camera enters it, the module
  run instruction by instruction; every record must be the emulated memory in `read_ml.py`'s layout, byte for byte
  (the start record, pauses, autofocus requests, keys, switch messages and AE commands, grids the module does not
  take, a card that does not open, 400 records, no memory); the half-press function is called as the camera calls it
  and its own code runs after the module's stub, the other hooked functions are checked to be reached with every
  register as called.
- `read_ml.py`: reads the records; one line each (`--events`: the events and the AE's commands too), and the blocks' green means as a small
  picture (`.pgm`).

## Checks

    PY=python3   # with capstone, ziglang
    $PY tools/gr4v120/meterlog/gen.py
    $PY tools/gr4v120/meterlog/test_arm.py BUILT_RTOS.bin     # OUT.bin.rtos of tools/testfw/build.ts
    $PY tools/gr4v121/meterlog/test_arm.py BUILT_121_RTOS.bin
    npx vitest run test/meterlog.test.ts                      # in core/

## What version 3 showed on the camera (test firmware 170, GR IV 1.21, 2026-12-30)

174 records of three power-ons, 21 pictures (a plain wall in the four metering modes, exposure compensation +2 / -2,
Av f/2.8 and f/8, M at the indicator's 0 and two stops under; a small bright object in three places; the 35 and
50 mm crops; manual focus; two half-presses without a picture). Nothing failed to be written.

- The release is switch 2 (half-press) and switch 3 (full press) of SwitchModel::Notify, event kind 2 = pressed,
  1 = released; both in manual focus too. Byte 0xB of the focus request state is set from the autofocus of a
  half-press until the release (not in manual focus), byte 9 while that autofocus runs.
- The AE interface gets 0x42410808 and 0x42410824 at a half-press, 0x42410809 and 0x42410825 at its release,
  0x68c40807 / 0x68c40808 around the autofocus, 0x42410901 and seven more at a full press, 0x61c40804 every frame.
- The frame hook stops for 0.35 to 0.7 s during the autofocus of a half-press and for 0.3 s at a picture, and runs
  all the time a half-press is held after that (and in manual focus without a stop).
- The timer counts down, 27 counts a microsecond, and wraps every 159 s.
- The blocks are the sensor's raw data: against the DNG's green pixels averaged on the same 64 x 64 grid the ratio
  is flat to 0.03 EV (standard deviation), 0.1 EV at most in a corner. They cover the whole 3:2 frame, in the 35
  and 50 mm crops too (the crop is the middle 4944 / 6192 and 3504 / 6192 of the grid). Byte 0x3B2 of the AE
  settings snapshot ([object + 0x20]) is the crop: 0, 1, 2.
- The live view is exposed as the picture will be: with the exposure set (Tv + Av - Sv of the AE record), the live
  view's gain and time and its aperture (next point), D = log2(L / (gain / base * seconds)) + lvAv - (Tv + Av - (Sv - 5)) of
  the middle blocks (L = luminance word / 96) follows the JPEG's level there: D = 8.56 to 8.68 where the JPEG is
  middle grey (118 of 255) in ten pictures, +2 / -2 EV of compensation and M included. The camera's spot metering
  puts the middle at D = 8.65: the display's zero.
- The live view's gain and aperture of a frame are the words at + 0x20 (four of them) and + 0x60 of its exposure
  ([object + 0x1474]). The gain at + 0x9C and the aperture at object + 0x1488 are another pair (what the live view
  goes back to): the same while the release is not touched, but not while a half-press is held with the lens
  stopped down. In M at f/8 held, + 0x9C keeps the stopped-down gain and + 0x1488 says f/4 (2 EV off); in Av at f/8
  held, both say f/2.8 while + 0x20 / + 0x60 say f/8 and its gain. With + 0x20 / + 0x60 the twelve wall pictures
  give D - (the JPEG's level) = 8.57 to 8.66. (The first display, test firmware 173, read + 0x9C and + 0x1488: its
  state files show the same scene 2.05 EV darker in M at f/8 held than in the other modes.)
- The camera's JPEG is corrected for the lens' fall-off and the blocks are not. With the JPEG's tone curve taken
  from the wall at three exposures (a polynomial in log2 of the level, 0.02 EV residual), the correction is radial:
  0.92 r^2 + 0.08 r^4 EV, r = 1 at a corner, the same at f/2.8 and f/8 (the raw fall-off is the same there).
- Metering mode and exposure compensation need not be read: they are in the exposure the AE record holds.
