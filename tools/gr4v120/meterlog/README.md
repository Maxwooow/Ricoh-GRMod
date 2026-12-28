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

One hook, after the camera's per-frame live view AE (`0x5368b3d0`, the call flash TTL's frame hook takes: one or the
other in a build). At a half-press (byte 8 of the focus request state, which the shooting screen reads for its focus
frames) up to three records:

| kind | when |
|---|---|
| 0 | the first frame that sees the half-press |
| 1 | the first frame 0.5 s into the same half-press |
| 2 | the first frame after the press, when the last record is 0.5 s old (after a picture: the live view is back) |

Each is a file `MLbbbnnn.BIN` in the card's root (`bbb`: three hex digits of this power-on, `nnn`: the record's
number), about 89 KB with 64 x 64 blocks; at most 300 per power-on. A record is a 128-byte head and eleven sections
copied as they are in the camera's memory (the list is at the top of `meterlog.c`): the AE's exposure record, the live
view AE's data set and exposure, the frame's result and its blocks (per row of blocks `columns` words of block
luminance, then per block pixel count, red, green and blue sums), the AE's settings snapshot, the user settings and
the focus request state. The fields flash TTL's module reads are named in `read_ml.py`; the rest is there to be found.

The record is written from the live view AE's task, synchronously, as flash TTL's test builds write theirs: the live
view can stall for a moment at the half-press. The module keeps one allocation of 89 KB from the first half-press.

## Files

- `meterlog.c`: the module (integers only, position independent, no data sections, no library calls), entry
  `meterlog(ctx, object)`.
- `gen.py`: compiles it with zig and writes `core/src/fw/gr4v120/aspect/meterlog-code.ts`.
- `test_arm.py` (with `armlite.py`): a built RTOS with the option; the stub entered as the camera enters it, the module
  run instruction by instruction; every record must be the emulated memory in `read_ml.py`'s layout, byte for byte
  (the three kinds, grids the module does not take, a card that does not open, 300 records, no memory).
- `read_ml.py`: reads the records; one line each, and the blocks' green means as a small picture (`.pgm`).

## Checks

    PY=python3   # with capstone, ziglang
    $PY tools/gr4v120/meterlog/gen.py
    $PY tools/gr4v120/meterlog/test_arm.py BUILT_RTOS.bin     # OUT.bin.rtos of tools/testfw/build.ts
    $PY tools/gr4v121/meterlog/test_arm.py BUILT_121_RTOS.bin
    npx vitest run test/meterlog.test.ts                      # in core/

Not run on a camera yet.
