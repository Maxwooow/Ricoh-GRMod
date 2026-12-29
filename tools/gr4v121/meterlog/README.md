# Meter log (test builds; GR IV 1.20 and 1.21)

Test option `meterLog` (`core/src/fw/gr4v121/aspect/meterlog.ts`; `tools/testfw/build.ts OFFICIAL.bin OUT.bin '{"meterLog":true}'`).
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

Two hooks (`meterlog.c` has the details):

- after the camera's per-frame live view AE (`0x5368bd10`, the call flash TTL's frame hook takes: one or the other in
  a build): every file is written here;
- at the entry of the function that sets and clears the half-press request (byte 8 of the focus request state, which
  the shooting screen reads for its focus frames): the press is taken when it happens, in the task of the buttons, into
  memory only.

| kind | when |
|---|---|
| 9 | the 90th frame of this power-on, whatever else happens: the module runs and the card takes its files |
| 0 | at the press (taken by the second hook, written by the next frame) |
| 3 | the first frame that sees the request set in a press |
| 1 | the first frame 0.5 s into the press with the request still set |
| 2 | the first frame with the request clear after the press was released (after a picture: the live view is back) |

Each is a file `MLbbbnnn.BIN` in the card's root (`bbb`: three hex digits of this power-on, `nnn`: the record's
number), about 90 KB with 64 x 64 blocks; at most 300 per power-on. A record is a 128-byte head and twelve sections
copied as they are in the camera's memory (the list is at the top of `meterlog.c`): the AE's exposure record, the live
view AE's data set and exposure, the frame's result and its blocks (per row of blocks `columns` words of block
luminance, then per block pixel count, red, green and blue sums), the AE's settings snapshot, the user settings, the
focus request state, and the module's last 64 events (the half-press function's calls, and every time the frame hook
ran after more than 100 ms without). The fields flash TTL's module reads are named in `read_ml.py`; the rest is there
to be found.

The files are written from the live view AE's task, synchronously, as flash TTL's test builds write theirs: the live
view can stall for a moment after a press. The module keeps a small allocation from the first frame and two record
buffers of 90 KB from the 30th.

## On the camera

- Version 1 (test firmware 162, 2026-12-28) had the frame hook alone: a record when a frame saw the half-press byte
  set. Sixteen pictures were taken with it and no file was written. Why is not known: the frame hook may not run while
  the release is half pressed (the AE locked), or the allocation or the card may have failed. Version 2 is made to
  tell these apart: the start record needs no press, its head says whether the buffers were to be had, the press is
  taken where it happens, and the events show when the frame hook paused.

## Files

- `meterlog.c`: the module (integers only, position independent, no data sections, no library calls), entry
  `meterlog(ctx, object)`.
- `gen.py`: compiles it with zig and writes `core/src/fw/gr4v121/aspect/meterlog-code.ts`.
- `test_arm.py` (with `armlite.py`): a built RTOS with the option; the stub entered as the camera enters it, the module
  run instruction by instruction; every record must be the emulated memory in `read_ml.py`'s layout, byte for byte
  (the start record, a press with the frame hook running and with it paused, presses that are missed, grids the module
  does not take, a card that does not open, 300 records, no memory); the half-press function is called as the camera
  calls it and its own code runs after the module's stub.
- `read_ml.py`: reads the records; one line each (`--events`: the events too), and the blocks' green means as a small
  picture (`.pgm`).

## Checks

    PY=python3   # with capstone, ziglang
    $PY tools/gr4v121/meterlog/gen.py
    $PY tools/gr4v121/meterlog/test_arm.py BUILT_RTOS.bin     # OUT.bin.rtos of tools/testfw/build.ts
    $PY tools/gr4v121/meterlog/test_arm.py BUILT_121_RTOS.bin
    npx vitest run test/meterlog.test.ts                      # in core/

Version 2 has not run on a camera yet.
