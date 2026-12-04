# Phase AF in 4K movies (GR IV 1.20 / 1.21)

`core/src/fw/gr4v120/aspect/movie4kaf.ts` and `movie4kaf.c` here. Built only when both options are on: 4K movies (`movie4k`) and the
movie AF (`videoAf`, `tools/gr4v120/videoaf`). Then, with Resolution 4K, the movie AF drives the lens from the phase data as it does
in FHD. With the movie AF off, 4K is the same build as without this (byte for byte). In FHD and stills nothing of it runs; the one thing
they share is the larger phase buffers (below), which the camera allocates once for every live view.

## Why 4K had no phase AF

- A 4K movie live view is the camera's process type 3 (`0x53660fa0`: a movie whose read-out is map 0x12, drive modes 5 and 6). Its
  row in the process type table (8 bytes, copied to the recipe at + 0xBBC) has byte 4 = 0; FHD's (type 2) has 1. The live view's frame
  routine (`0x5365e9e4`) hands the phase buffer to the AF (`0x53674684`, message 0x60C40806 SET_ZAF_DATA_BUFFER) only when the recipe's
  + 0xBC0 is 1, so in 4K the AF never computed a phase result and the movie AF had nothing to read.
- Setting that byte in the constant table froze the whole camera within seconds of entering a 4K live view (camera test, 1.21).
  What it took to make it work, found over twelve camera rounds of test builds with a probe that recorded the phase unit's set-up, the
  buffers and the write channels (GR IV 1.21):
  - **larger phase buffers**: the PDSP's position window for the 4K read-out (MakePos, PDSP mode 0) is wider than the buffers' rows; the
    five buffers are made 16 x [+ 0x220] x [+ 0x25C] bytes (614 400 in 4K) instead of 10 x (384 000), 1.15 MB more of IMAGE1, allocated
    once at the first live view;
  - **the position areas inside the read-out**: MakePos's table is the full-width one (area 0 from sensor column 434, 5436 wide, 15
    lines from read-out row 141 every 210 rows); the 4K read-out is columns 800 .. 5535 and 2592 rows. An area reaching past it is moved
    inside: 2 columns before the phase sites' grid, a multiple of 12 wide (x 4, width 4728 for area 0; the placement that kept the unit
    writing on the camera; two others stopped it after about 45 frames), and the lines are cut to the 12 inside;
  - **the repack**: the 4K phase unit writes plane 1 in its own layout (6 records of 5 head samples and groups of 3 samples, one phase
    pixel every 6 sensor columns from column 800); the AF reads the FHD layout (15 lines x 906 pixels, the two halves of a site
    alternating). `repack.c` rewrites the AF's 0x6B2C bytes in place each frame, before the camera's own cache clean and hand-over
    (integers only; `repack_ref.py` is the reference, bit for bit). A record is new when both its 64-byte windows changed since the same
    buffer last came round; record 3 (the middle, which the centre blocks come from) must be new, else the AF's part is cleared, so an
    old round gives no result instead of an old one. Records not new are flat lines;
  - **one write channel**: plane 1 comes over two channels (A: records 0, 2, 4; B: 1, 3, 5). In 4K they stop on an error now and then
    (SEN DMA error); the camera does not start them again while recording. Channel B is started again when it has stopped (from the 5th
    call of a recording, at most 10 times in a row without effect); A is left stopped. On the camera with this: one error at the start of
    each clip (0.2 .. 0.3 s), then none in 2961 calls; with both channels restarted, about 5 errors a second and record 3 new in 83 % of
    the calls. A channel that had an error in a recording and is still stopped is started once at the 8th standby call after it.
- The movie AF then gets about 11 phase results a second in 4K. Its 4K rules (share 0.39 of the value, steps judged on means of 4
  results, the rest rule) are in `tools/gr4v120/videoaf/README.md`.

## What the build changes (with both options)

- `movie4k.ts`: the 4K latch (the byte that says this live view was started with 4K) is 0x3F instead of 1; in such a live view the
  recipe's + 0xBC0 is set to 1 after the camera copies type 3's row (the constant table is not touched).
- `movie4kaf.ts`: the phase buffers' factor (one word); stubs at MakePos's call (the areas), the frame routine's test of + 0xBC0 (the
  repack and the byte `0x55839047` the movie AF reads: 1 = this frame's plane 1 is new and repacked), the frame's write channel set-up
  (the restarts), the SEN DMA error branch (which channel, while recording), CafProcess's periodic function (its object: the recording
  flag) and the live view start (live views counted, the byte cleared). 512 bytes of state before the camera's heap (the heap starts
  later, the start-up zero fill clears them).
- `videoaf.ts`: context words 15, 18, 19 name the latch and the byte.

## Tests

- `check.py 1.20|1.21 OFFICIAL_RTOS BUILD_RTOS` (unicorn): FHD and the still view the official image's frame for frame with nothing
  written to the channels; in 4K live views every frame's AF part of plane 1 `repack_ref.py`'s or 0, the rest as written, channel A
  never started while recording, B only when stopped, given up after 10, the standby start; MakePos's areas; the recipe row.
- `python3 repack_ref.py --selftest`.
- `gen.py` compiles `movie4kaf.c` (with `repack.c`) into `movie4kaf-code.ts` (position independent, no data, no library calls).
- The hooks write exactly what the probe of the camera rounds wrote in its "4K AF-B" row (the last two rounds' 4K clips were all in
  it), checked in the emulator frame for frame against that build (not in this repository).

## Known

- Heat: 4K recording heats the camera fast. In a room of about 23 °C, the camera on a table, 4K recorded continuously: the warning
  after about 14 minutes (sensor 60 °C, battery 57 °C); after stopping, in the 4K live view the battery kept rising and the camera
  switched off at about 60 °C (battery) 5 minutes later. Single 4K clips of up to about 5 minutes with rests between them, and leaving
  the 4K live view (FHD, or switched off) after recording, are advised. Not measured without this build in the same conditions.
- 1.20: built and checked in the emulator only; every camera round was on 1.21.
- 4K at 60p does not exist (the camera records FHD with the FHD read-out then): the latch is 0x3F but the live view is process type 2, so
  there is no recipe change, no repack and no restart (they need the 4K read-out); the movie AF treats it as FHD.
