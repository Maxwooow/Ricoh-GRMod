# Flash TTL (GR IV 1.21 copy of the 1.20 tools, GF-2 class flash)

Build option `flashTtl` (`core/src/fw/gr4v120/aspect/flttl.ts`). Off unless asked for; 1.20 and 1.21 (1.21 through its address table, `tools/gr4v121`).

## What the camera does by itself

With a GF-2 class flash in the automatic output mode the body sets the flash's output from the focus distance
(`0x536a59f8`, auto branch; `0x5369d7f8` returns X):

    X  = Dv + Av - (Sv - 5) + compensation,   Dv = 2 log2(focus distance in m)   (record + 0x84)
    A0 = 8 X + 52, limited to the flash's range (4 .. 77, 77 = full, 1/8 EV a step)

So a subject nearer or farther than the focus point, or a wrong / missing focus distance (the body then plans for 30 m),
gets the wrong amount of light. In the two flash modes with red-eye reduction the body also fires one small emission
(level 0x40) before the picture (state 0xA in the flash data, `0x536a5f50`). Ricoh's own pre-flash conversion code is
in the firmware but the command that starts it (0x61C40807) is never sent in 1.20.

## What this adds

In the camera's menus those two modes are named after the same mode without red-eye reduction, with "TTL":
"Flash On TTL" and "Slow-speed Sync TTL" (in Chinese "强制 TTL 闪光", "低速同步 TTL 闪光"; `viewmenu.ts`).

Only when that red-eye pre-emission fires (the other two flash modes and the manual output are not touched):

1. The live view frame that catches the pre-emission is compared with the frame before it (raw block statistics, green
   sums less black). Rows the emission did not reach are left out (the sensor reads rows one after another, a short
   exposure catches the emission in a band); of the blocks in the lit rows the quarter that gained most counts: the
   nearest thing in the frame, which is what a flash must not burn out.

       r   = (flash-lit part, pre-emission minus before) / (whole frame before)
       Dv' = (P - 52) / 8 + Tv_lv - Ev - log2 r

   P is the pre-emission's level, Tv_lv = log2(1 s / live view exposure time), Ev the scene brightness of the camera's
   own live view AE (record + 0x140). Dv' replaces Dv in the camera's formula, so the picture's aperture, ISO, flash
   compensation and ND keep working through it. There is no calibration constant of this module's own.
2. Limits: at most 6 EV less and 2 EV more than the camera; no lower limit where the camera has no usable distance
   (10 m or more, or none). More than a quarter of the counted blocks clipped: 1 EV less.
3. Not used (the camera's own output stays) when the comparison is not in order: no pre-emission seen (the lit rows
   gained less than 1/8 of the scene, or are less than 1/8 of the frame), live view exposure time different between the
   two frames or gain different by more than a quarter, live view exposure out of 2 .. 200 ms, scene Ev out of
   -3 .. 18, a sum of zero, result older than 1.2 s. Also when the frame with the pre-emission changed as a whole: the
   live view's exposure was still settling (shot at once after framing), which the gain the frame reports does not
   always show. A change of exposure multiplies every block by the same factor, a pre-emission adds light by distance and
   reflectance; so of the blocks that gained at least 4 counts per pixel the ratio to the frame before goes into 1/16 EV
   bins, and when two neighbouring bins from 3/16 EV up hold half of the blocks not clipped, the frame is taken as an
   exposure change (`uniform()`; F_UNIFORM with F_EXPOSURE). The same in the frame after it (version 10, the box) means
   the exposure was settling around the pre-emission: neither way is used (F_OTHER_UNIFORM). First 1.21 round: such
   frames 73 and 79 %, frames with a pre-emission 27 % at most; 49 valid records of the 1.20 rounds 45 % at most on their
   8 x 8 grids (which read higher than the blocks).
4. When the frame before the pulse is older than 100 ms or was exposed differently, the second frame after the one with
   the pre-emission is used instead (the emission can span two frames; the second one after has none of it).
5. The pre-emission is made weaker for near subjects so that the live view frame does not clip: the camera's own formula
   for the focus distance at the live view's sensitivity, half an EV less, 20 .. 0x40 (unknown distance: as for 2 m).
6. For this to work the release plan's "free live view" step starts 150 ms later in the two red-eye modes (so the frame
   with the pre-emission still arrives), and the flash's "not ready" while it recharges after the pre-emission is not
   stored for 600 ms (or the camera cancels the picture's flash).
7. Not with the self-timer: the camera then builds another release plan (kind 9 of the plan builder's dispatch instead of kind 2),
   which fires the red-eye pre-emission after the live view has been released and has no "free live view" step to
   delay [C]; no frame comes after the pulse, nothing is measured and the picture gets the camera's own output (first
   1.21 round: 8 of 8 with the 2 s self-timer; the pre-emission is still made weaker by distance, step 5). The 10 s
   self-timer and the interval modes are taken to go the same way [I].

The module keeps one allocation of about 52 KB (three frames of block values and the scratch) from the first live view
frame with a GF-2 class flash attached. It can write an 852-byte record of each shot (struct log in `flttl.c`), followed by
the three frames' block values (pre, fl, other: 3 x 4096 words, 48 KB), to the card; GR Mod builds give it no file
service, so nothing is written. Test builds (`flashTtlFiles` in the test options) give it the camera's file service
(`0x537d0668`), as the probe builds of the camera rounds had.

## Face and subject (version 10)

Checked on the computer (host test, the ARM emulation of a built RTOS, the firmware facts below) and in one camera
round on 1.21 (below). Without a target box everything above is as before: the host test's five scenes give the same X, levels
and record fields (only the version, the size and the new fields differ).

The target box, taken with every frame kept before the pulse (the red-eye modes), in this order:

1. The camera's selected face: the AE's settings snapshot `FS = [object + 0x20]` (object: the live view exposure object
   hook 0 gets), `FS + 0x594` {width, height, x, y} in 1/4096 of the 720 x 480 screen, used when `FS + 0x5CC` is not 0
   and the box lies on the screen. These are the words the camera's own face-weighted metering reads (`0x5369b8f0`,
   `0x5369a260`, in the same task, without a lock) [C, `evidence.py`].
2. Else the largest valid face of its table: ten 60-byte entries from `FS + 0x144`, valid when the entry's `+ 0x38` is
   not 0; as in the camera, none when the first entry's (`FS + 0x17C`) is 0, and none in the focus modes where the
   camera's AE takes no face ((byte)(`FS + 0x11E` - 2) <= 1).
3. Else the box of subject recognition (option `subjectAf`; its counters, struct pl_static at `0x55839080`, are named in
   the context only with that option, and never read otherwise): used when the latest half-press produced a box
   (`box_tick` not 0), the camera's AF took it (`used_id == box_id`), the network had an answer (cell not 255), the box
   lies on the screen, the frame before read the same id, tick and box (the AF task may be writing a new box under the
   same tick), and the module has seen the id for at most 8 s: 0 when first seen, then the intervals between the frames
   that saw it added up, a gap of more than 1 s and it is old (the camera's elapsed time of two equal counts is a whole
   period, not 0). Subject recognition offers its box to the AF as the selected face: with a box of the latest
   half-press taken by the AF and no face in the camera's table, the selected face is judged by these rules.
4. Else none: the quarter rule.

The snapshot is read twice (and the subject box's id and tick before and after its box) and taken only when both reads
agree. The target of the last frame before the pulse goes into the record with the first frame after it, in the live
view task (the pulse hook runs in another task, possibly while the target is being read).

With a box, after the quarter rule (whose calculation is unchanged):

- The box in blocks: linear over the whole screen, as the camera's own `0x537a1af0` maps faces onto its 64 x 64 grid
  (edges rounded outwards, at least 2 x 2 blocks).
- Gain per block: the frame with the pre-emission (as before, the brightest frame after the pulse) plus the frame next to
  it, when that was exposed as the frame before (the emission can span two frames: the sensor reads rows one after the
  other). Rows count as reached when their gain (clipped blocks left out) is at least a quarter of the largest row's
  and, in the box, the row's own blocks gained at least 1/8 of their level before (1/4 with both frames); only those
  rows of the box are used. With both frames: less than half of the box's rows reached, not used. With only
  the frame with the pre-emission so far (X can be asked for before the next frame comes): every row of the box and one
  above and below it must be reached, else not used until the next frame is there.
- Gain with its sign, around the box (2 blocks more on each side): at least half of the positive gain, else not used (a
  subject moving between the two frames adds about as much light at one edge as it takes at the other; a pre-emission
  only adds). At least half of the blocks used (exactly half passes) must have gained a quarter of their mean gain: a
  pre-emission lights most of a face, a local change (light in one column, row or corner of the box) only a few blocks.
  Not used either when the quarter rule found a sum of 0, or, compared with a frame after the pulse, when the target's
  frame was more than 100 ms before the pulse.
- When the quarter rule saw no pre-emission in the frame (a backlit face can be all it reaches), the box must also have
  gained at least half its own level (however many frames the pre-emission came in), and, relative to its level, at least 4 times what the rest of the frame
  (outside the box and 2 blocks around it, blocks not clipped) gained with its sign, plus 1/8 per frame: a brighter
  scene, or an exposure taking effect late, changes the bright background with the dark face in proportion; a
  pre-emission reaches the near face only. Otherwise not used, which then means the camera's own output.
- F (gain per pixel) and the box's level before come from the blocks that gained at least a quarter of the mean, so
  that a box wider than the lit face is not diluted by the blocks beside it.
- Clipped blocks are left out; fewer than 4 left or more than half clipped: not used; more than a quarter: 1 EV less.
- "Seen": the box gained at least 1/8 of the whole frame's or of the box's own level before (the lower; 1/4 with both
  frames, which also add a change of the scene twice), and at least 4 counts per pixel; else not used.
- The result goes to hook 4 (another task) with a barrier between the two stores it reads: Dv' before the flags when
  valid, the flags first when not (`gen.py` checks the compiled order); the bits hook 4 sets meanwhile are kept, and
  hook 4 in turn sets its own bits on a fresh read of the flags.
- Two results: the formula above with r = box gain / whole frame before (`dv_face_ev`), and one without the scene Ev,
  `Dv' = (P - 52) / 8 - Av_lv + 0.75 g - log2 F + C` (g = log2(live view gain / base gain), F the gain per pixel,
  C = 9.50 from the indoor records, `dv_face_k`). The second is used, plus half of their difference beyond 1 EV.
- The validity tests (exposure, time, Ev, frame age) and the limits (-6 / +2 EV) are the same as for the quarter rule.
  The quarter rule's result is in the record either way (`dv_quarter_q8`, and `dv_quarter_k_q8`, its F in the formula
  without Ev, for comparison only).

`MAIN_MIN` (a lowest main flash level, A0, when this module set X) is in the code and 0, off.

In the 1.21 round the selected face (source 1) was the camera's own face in every portrait: its box differed in size
from shot to shot, and the two cat shots, where the AF did take subject recognition's box, show it as source 3 with no
selected face. The camera's face table was empty in 5 of the 8 portraits while its selected face was set. The face table
(source 2) and "selected face is the subject box" did not occur in that round.

Known limits: the selected face is not checked for age: when no new focusing happens between two shots it can be the
previous shot's (first 1.21 round, shot 3, one second later, the face had moved: 0.10 EV apart from the quarter rule).
A dark subject is lit to its own level, up to the +2 EV limit (a tabby cat by a window, +1.93 EV against the camera's
distance, the cat right and the bright surroundings brighter): that is what "face first" means. A near even wall
filling the frame looks like a change of exposure to `uniform()`: the camera's own output then. The frame after the one
with the pre-emission can come after X was asked for; what it would change (the box's sum, or the exposure test above)
does not reach that picture. The box is mapped onto the grid linearly over the whole frame vertically, as the camera does, while the
records show the grid covering about the middle 93.5 % of the picture: about 2 rows apart at the edges, about 1 row
where faces usually are [E]; not corrected. Test builds write the record and the 48 KB of block values from the live
view task's frame hook, synchronously; how long that takes on the camera is not measured. Crop (35 / 50 mm) is not looked at: the 1.11 notes' crop class at `+ 0x3B2` is, in 1.20,
the size of the spot metering window (`0x5369ac40`), so the record keeps that word only [?]; whether faces and the grid
still match in a crop is not known. The constant C and the 0.75 are from indoor shots; outdoors (gain near the base) is
not checked [?].

## Camera rounds

Four rounds on a GR IV 1.20 with a GF-2, red-eye flash modes, indoors, from evening to daylight (each round changed the
module after it):

| Round | Version | Shots | Measurement used | Notes |
|---|---|---|---|---|
| 1 | 1 | 21 | 8 | Clip threshold too low (half scale), small gain trims rejected; changed in version 2 |
| 2 | 2 | 14 | 10 | 2 of the 10 took noise for the pre-emission (+0.6, +0.9 EV); stricter "seen" test in version 3 |
| 3 | 3 | 17 | 17 | One shot with no focus distance (body planned for 30 m) still 6 EV too bright: the 4 EV limit; version 4 drops it there |
| 4 | 4 | 22 | 12 | 6 not used because the frame before the pulse was 0.3 .. 1.2 s old; version 5 compares with a frame after instead |
| 5 (1.21) | 10 | 18 | 7 | 8 with the 2 s self-timer: no frame after the pulse (item 7 above). 10 single shots, portraits by a bright floor lamp at night and a cat: 7 used, all on the target box (5 faces, 2 cat heads through subject recognition), 0.10 .. 0.80 EV less than the camera on faces; 3 not used (exposure changed twice, the frame before 0.76 s old once). One used shot (5) had the exposure still settling at an unchanged reported gain, 0.44 EV too little flash; the exposure test of item 3 was added after it |

- Where the subject was at the focus distance with nothing nearer, the measured distance agreed with the body's focus
  distance within 0.25 EV (round 3: +0.23, +0.07, -0.06 EV); that is the two methods agreeing, not an independent
  calibration.
- Pre-emission levels down to 18 were fired and measured correctly (round 3).
- In about 1 shot in 10 (8 of 74 in the four rounds) no live view frame within 140 ms caught the pre-emission, although
  the flash reported recharging after it. Why is not known. Those shots get the camera's own output, as without this
  option.
- Version 5 has been in the firmware of daily use since then, but has not had a dedicated test round: the
  comparison with the frame after the pulse and the minimum pre-emission level of 20 are checked on the computer only.
  Its premise, that the main flash's X is asked for after that later frame (55 .. 125 ms after the pulse), is not
  verified; if X is asked for earlier, the shot gets the camera's output, as before.
- Not done: the ISO and shutter the body chose before the pre-emission are not changed (with no focus distance the body
  still picks a high ISO; the flash amount is then right but the picture noisier).

## Files

- `flttl.c`: the module (soft float, position independent, no data sections, no library calls), entry
  `flttl(ctx, which, a, b)`. The context: twelve words (struct ctx), the last one subject recognition's counters or 0.
- `gen.py`: compiles it with zig and writes `core/src/fw/gr4v120/aspect/flttl-code.ts` (checks position independence,
  no undefined symbols, the record's size).
- `host_test.c`: the module on the computer against a plain floating-point version, five scenes (centre lit; only a band
  of rows lit; centre clipped; no return; subject much nearer than the focus point; what the pre-emission adds outside
  the centre varies from block to block, as it does with distance), 16 x 16 and 64 x 64 grids, the
  rejection cases and the frame-after case; version 10: four 16 x 16 and three 64 x 64 shots with a target (selected
  face, face table, subject box, subject box with the context's word 0; backlit face, pre-emission over two frames,
  subject box), and on 64 x 64: a small backlit face with the background 4 EV
  brighter (result within 0.05 EV), something near in front of the face, clipped blocks in the box, the box on rows not
  reached and across their edge, the pre-emission over two frames, the subject box's rules (too old, no answer, not
  taken by the AF, no box, the context's word 0, offered as the selected face), a face filling the frame, a box off the
  screen, a focus mode without faces, the face table, and the two reads of the snapshot disagreeing; no pre-emission
  with the face's edge moved by 0.1, 0.2 and 1 block under 0.5 to 2 % noise (X as without a target) and the real one
  under the same noise; X asked for between two frames that share the pre-emission; the pulse hook running inside
  target(); no pre-emission with light added in one column, row or corner of the box only, or the whole frame, a patch
  around the face or half the face's box 10 / 20 % brighter (X as without a target); a pre-emission the quarter rule
  does not see on a small backlit face, alone and with the scene 5 % brighter;
  a subject box seen for 3 s and for 9 s, read differently in two frames, off the screen, the context's word
  misaligned; the FS pointer 0; no table entry on the screen; no pre-emission in the box; too few blocks; the
  exposure changed; the frame after exposed differently; an old target with a frame after the pulse; the exposure still
  settling at the same reported gain (the frame after the pulse 1.38 times everywhere, the pre-emission in the next one;
  both frames 1.48 times with the pre-emission on top: neither way) and a common change of 1.10 times (not taken for one).
- `test_arm.py` (with `armlite.py`): a built RTOS with the option, the six stubs entered as the camera enters them and the
  appended module run instruction by instruction; the twelve shots (16 x 16 and 64 x 64) must give the host build's
  X, levels and records; the camera's elapsed() is emulated with its whole period for equal counts. The snapshot and subject recognition's counters are laid out in the emulated memory as on the camera; with
  the context's word 0 not one word of the counters may be read. For 1.21: the generated copy in `tools/gr4v121`.
- `evidence.py`: re-checks the firmware facts above against the official 1.20 RTOS (the copy in `tools/gr4v121`: 1.21),
  and the layout of subject recognition's counters in its source.
- `read_ttl.py`: reads the card files of every version (368, 636, 644, 852 bytes, and 852 with the block values: the
  box's sums are then recomputed from them).

## Checks

    PY=python3   # with capstone, numpy, ziglang
    $PY tools/gr4v121/flash/ttl/gen.py                                      # module 16372 bytes
    cc -O1 -DFLTTL_HOST -o host_test tools/gr4v121/flash/ttl/host_test.c -lm && ./host_test HOST_LOGS.bin
    $PY tools/gr4v121/flash/ttl/test_arm.py BUILT_RTOS.bin HOST_LOGS.bin    # RTOS section of a build with flashTtl (and subjectAf)
    $PY tools/gr4v121/flash/ttl/test_arm.py BUILT_121_RTOS.bin HOST_LOGS.bin
    GRIV_RTOS=OFFICIAL_120_RTOS.bin $PY tools/gr4v121/flash/ttl/evidence.py
    GRIV_RTOS=OFFICIAL_121_RTOS.bin $PY tools/gr4v121/flash/ttl/evidence.py
    $PY tools/gr4v121/flash/ttl/read_ttl.py FTxxxxxx.BIN ...
    npx vitest run test/flashttl.test.ts                                    # in core/: install, build, read back

## Tuning

- Overall brighter / darker: `BIAS_Q8` (1/256 EV, positive = more flash).
- Limits: `LOWER_Q8`, `RAISE_Q8`.
- Pre-emission: `PRE_HEADROOM` (1/8 EV steps, larger = weaker), `PRE_MIN`.
- Clip threshold: `FULL`.
- The box: `FACE_BIAS_Q8` (added to its result), `FACE_C_Q8`, `FACE_BETA`, `FACE_MIN_PIXEL`; how old a subject box may be,
  `SUBJECT_US`. The lowest main flash level `MAIN_MIN` (0 = off).
