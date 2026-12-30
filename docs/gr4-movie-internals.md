# GR IV movie pipeline internals (firmware 1.20 / 1.21)

What was found out about how the GR IV records a movie and focuses while it does: the read-out, the phase data, the AF task, the movie
shake reduction (SR) and the heat. It is reverse-engineered from the 1.20 and 1.21 firmware, from an emulator that runs the camera's own
code, and from test builds on a GR IV with 1.21. Marks: **[E]** measured on the camera or bit-exact in the emulator, **[C]** read in the
code, **[I]** inferred, **[?]** unknown. The two options built on this are described in
[tools/gr4v120/videoaf/README.md](../tools/gr4v120/videoaf/README.md) (movie AF) and [tools/movie4kaf/README.md](../tools/movie4kaf/README.md)
(phase AF in 4K); this file does not repeat them.

Addresses are 1.20 / 1.21 where both are known (1.21 = 1.20 + 0x940 in the live view and AF code, + 0xCA8 in the capture code, + 0x15C8 in
the phase unit's service). An address given alone and without a version is 1.20's; the 1.21 one was not looked up. Only 1.21 was ever on
the camera.

## 1. Overview

A movie live view runs in one task that, once per sensor frame, sets up the read-out, the image pipeline and the phase unit, and hands
buffers on. The phase data the AF needs is not taken from the picture: the sensor interface writes it into a buffer of its own once per
frame, and the AF task computes from it. The stages in FHD:

1. **Drive mode.** `SelectSensorDriveMode` (0x536568D4 / 0x53657214) picks the sensor drive mode from the frame rate; a table (0x536717B0 /
   0x536720F0) turns it into the read-out parameter set (the "image map"). [C]
2. **Read-out.** FHD reads every third row and column (map 3); 4K reads every pixel of a crop (map 0x12). [C]
3. **Phase pixels.** The phase pixel extraction unit (PDSP) is set up for the map. Its lines are written after each frame by two write
   channels (A and B) into a phase buffer. [C, E]
4. **Process type.** The live view picks a process type (2 in FHD, 3 in 4K). A byte of its table row says whether the phase buffer is
   handed to the AF. [C]
5. **Hand-over.** The frame routine sends the buffer to the AF with message 0x60C40806 (SET_ZAF_DATA_BUFFER). [C]
6. **ZAF task.** It copies the buffer into a ring of eight slots and computes a reading, a reliability and a direction for each of 75 blocks
   (15 while recording with the movie AF build's frame). [C, E]
7. **CafProcess.** The AF task (contrast and phase) decides when and where the lens moves: wobbling, contrast search, or the movie AF of
   this project. [C]
8. **Lens control.** A task of its own drives the focus motor; while a movie is recorded it limits every move to 120 lens units/s. [C, E]

4K differs at stages 2, 3, 4 and 6: the read-out is every pixel of a crop, the phase unit writes another layout, and the stock firmware never
hands the phase buffer on (see [tools/movie4kaf/README.md](../tools/movie4kaf/README.md)).

## 2. Read-out modes and live view process types

### 2.1 Sensor drive modes and sizes

| | FHD | 4K |
| --- | --- | --- |
| Drive mode (60p / 30p / 24p) | 4 / 3 / 2 | 30p: 6, 24p: 5 (60p does not exist in 4K) |
| Image map | 3 | 0x12 |
| Pixel pitch H x V (`GetPixelPitchSizeH/V` 0x538A9F20 / 0x538AABC8, 0x538A9FF0 / 0x538AAC98) | 3 x 3 | 1 x 1, a crop |
| PDSP mode (`SetupPreProcesserPdsp` 0x5365B394 / 0x5365BCD4) | 0xB | 0 |
| Read-out type (`UpdateCisMode` 0x53883144 / 0x53883DEC) | 0xB, 12 bit | 6, 10 bit |
| Read-out size (width x height) | 2082 x 1392 (frame record 2112 x 1482) | 4736 x 2592 (frame record 4736 x 2698) |
| Crop start column / row offset | 0 / 112 | 800 / 796 |

Drive modes, maps and pitches are [C]; the sizes and offsets were read from the camera's own records of the live view [E].

- The 4K path is complete in the stock firmware behind a switch that always answers no (0x538AD500 / 0x538AE1A8; one caller logs
  "[LVC] for Debug 4K Movie!"). With it on, 4K records 3840 x 2160 at 30p and 24p. [C, E]
- 60p is mode 4 whatever the switch says: "4K at 60p" records FHD, and nothing 4K-specific runs. [C]
- **3K** (3072 x 1728, `movie3k.ts`, by cqkking) uses the same path (drive modes 6 / 5, map 0x12, `movie_size` 3) with other numbers: the
  sensor's 2 x 2 binning over its whole width (IMX571 read-out mode 5, 10 bit; the camera's driver has no mode 5, the build adds it), 3136 x
  1760 read, pitch 2 x 2. Which of the two is meant is a bit of the latch, set where the live view is started; the values of map 0x12 are
  made 3K's or 4K's there. Recorded on a GR IV HDF with 1.21. [C, E] The focus in 3K is the camera's contrast AF: probes for PR #97 found
  no phase lines in this read-out in the rows they looked at. [I]
- The camera has no icon for the resolution on its shooting screen; only the iOS 27 Camera Style theme shows one (FHD / 3K / 4K). [C]

### 2.2 Process types and the phase byte

The process type (recipe type) is chosen when the live view is set up (0x53660FA0 / 0x536618E0): for a movie, map 0x12 gives type 3, any
other map type 2; with the start parameter +0x81 set, 5 and 1. What sets +0x81 is not known (the name of type 5, Mov4kRemote, suggests a
phone's remote live view). [C, ?] `SetRecipeManageParam` (0x53667A3C / 0x5366837C) copies an 8-byte row of a table (0x53EE7ADC / 0x53EE916C)
to the recipe at +0xBBC .. +0xBC3. Byte 4 (recipe +0xBC0) is the one that matters:

| Type | Used for | Row | Byte 4 |
| --- | --- | --- | --- |
| 0 | still live view | | 1 [E] |
| 2 | FHD movie | `00 00 00 00 01 01 01 00` | 1 |
| 3 | 4K movie | `00 00 00 00 00 01 00 00` | **0** |
| 5 | 4K movie, +0x81 set | | 0 |
| 8 | the AF drive modes (4.7) | | 0 |

[C] for the rows, [E] for types 0 and 2 (the camera's code run in the emulator). Type 3's byte is at 1.20 0x53EE7AF8 / 1.21 0x53EE9188.

Recipe +0xBC0 does three things: [C]

1. The frame routine (0x5365E9E4 / 0x5365F324, the test at 0x5365EA54 / 0x5365F394) hands the phase buffer to the AF (0x53674684 /
   0x53674FC4) only when it is 1.
2. The front end's set-up (0x53668418) copies it into the pipeline configuration (+0x38) and sets +0x40 from
   `IsPdafUpperAndLowerGrPixelExtraction` (1 on the GR IV): the front end then takes the phase pixels of the upper and lower Gr rows.
3. The frame routine releases the phase buffer after use (0x5366C120).

Types 4 (Mov4kExt), 5 (Mov4kRemote) and 9 (QrCode) have names but a recipe sequence that is only an assertion (0x5366E140 / 0x5366EA80). The
sequences of types 2 and 3 (0x5366DA78 / 0x5366DBD8) are the same 88 instructions: a 4K and an FHD movie run the same processing steps. [C]

### 2.3 The frame rhythm of the 4K live view

From the timestamps of the frame routine's calls (a 27 MHz counter, one frame = 900 900 ticks): [E]

- FHD never drops a frame. 4K standby handles about 7 of 8.
- **4K recording handles 8 of 11 frames**, the gaps between calls cycling 1, 1, 2, 1, 1, 2, 1, 2 frames. The stock 4K row does the same
  (115 of 416 gaps were 2 frames): it is the camera's own, not an effect of a build. The call's instant inside a frame stays put (0.2 ms).
- The rate of the frame routine in 4K trial builds was 19 .. 23 calls a second (upper bounds); the AF got about 11 results a second.

Why [C, I]: the live view task's main loop (1.21 0x53666108) waits for the next VD once per pass (1.21 0x5365DAB8, which first clears the
event bit). A VD that arrives while a pass still runs is void and that frame is not handled. A pass runs the frame routine, then the chain
that writes the next buffers' addresses (1.21 0x53665374), then waits for the image pipeline (1.21 0x53666264). The camera notices and only
logs it ("Frame Drop by Process / AF / Apetrure", 1.21 0x536570EC). There is no "8 of 11" constant; it is how long a pass takes (on average
about 11 / 8 frames [I]), and the reason a 4K live view looks jerky. Another path skips whole passes by condition (1.21 0x5365CEA0); whether
4K takes it is not known. [?]

## 3. Phase data

### 3.1 Where the phase pixels are

The positions come from a table per PDSP mode (the source table of `MakePos`; sensor rows and columns of the full 6240 x 4160 read-out): [C]

| PDSP mode | Read-out | First area x, width | First line row | Line pitch |
| --- | --- | --- | --- | --- |
| 0 | 4K, and a full still read-out | 434, 5436 | 727 | 210 |
| 0xF | map 0xA (no drive mode uses it) | 434, 5436 | 857 | 210 |
| 0xB | FHD | 144, 1812 | 297 | 70 |
| 3 / 5 | AF drive modes | 144, 1812 | 209 / 173 | 42 / 30 |

The FHD table is in read-out units (3 sensor columns, 3 sensor rows): 144 and 1812 are 432 and 5436 sensor columns, the pitch 70 is 210
sensor rows. The pitches 210 / 70 / 42 / 30 are a vertical skip of 1 / 3 / 5 / 7 rows. [C, I]

- **A phase site every 6 sensor columns**, from column 434: 906 sites per line (5436 / 6), also in the FHD read-out (every 2nd read-out
  column, 145 .. 1955; the camera erases them from the FHD picture with the same table, `SetDefectPixelDataPdafMovieFhd` 0x538F39DC /
  0x538F4674). [C]
- **15 lines on the sensor**, every 210 rows from row 727. In the 4K crop (rows 796 .. 3387) the first one is read-out row 141, then every
  210 rows: **12 lines** (rows 141 .. 2451); two more (2661, 2871) are beyond the 2592 rows. [C, E]
- **4K sites**: the first at sensor column 800 (read-out x 0), then every 6: 790 per line, the last at x 4734. The crop holds 4736 of the 5436
  columns (87 %). [C, E]
- Not known: whether the 210 rows between two lines hold phase pixels; whether the camera erases them from the 4K picture (the erase table
  has no 4K version; seven frames of two 4K clips showed no regular dots, but compression would erase single pixels). [?] The raw files of
  stills show no phase lines (80 files): the camera corrects them in the raw. [E]

### 3.2 PDSP position areas (MakePos)

`CapturePpuPdspService` (0x53A86824 / 0x53A87DEC; the call to `MakePos` at 0x53A868F0 / 0x53A87EB8, `MakePos` 1.21 0x53A87C58) builds the
areas and `UpdatePos` (0x53A86C60 / 0x53A88228) writes 12 registers per area (x and width 1 : 1, three more words of the record; what they
mean is not known [?]). The line count is in the line table that `MakePos` fills.

- `MakePos` adjusts the **vertical** position by the row offset (modes 0 and 0xB .. 0xE): 15 lines become 14 in 4K. It does **not** adjust the
  horizontal position. [C, E]
- In 4K, area 0 (x 434, width 5436) reaches column 5870, beyond the 4736-column read-out; the last two of the 14 lines are beyond its rows.
  In FHD 144 + 1812 = 1956 is inside 2082. [E]
- The set-up writes the registers only if the PDSP mode or the row offset (service +0x14, +0x18) differs from the last call; otherwise it
  clears service +0x10 and the apply function does nothing. Writing +0x18 = 0xFFFFFFFF first forces a full apply. [E]
- Every live view start, and every return from an AF drive mode (4.7), runs the whole set-up again (PDSP set-up 0x538774D0 / 0x5387817C, apply
  0x53A86F20) with the right 4K offset. [E] The mesh (`MakeMesh` 0x53A86544) comes out degenerate (the array it reads is all 0) in FHD and
  4K alike: not a difference between them. [E]

### 3.3 The two planes

The phase buffer holds two planes. The AF task always copies 0x6B2C bytes of plane 1 and 0xD5C0 of plane 2 (`SaveZafWaveInfo`
0x53640AB4 / 0x536413F4), whatever the mode. [C]

| | FHD | 4K |
| --- | --- | --- |
| Plane 1 written, one frame | 33 792 bytes (A x B, A = 4224, B = 8) | 38 400 bytes (A = 4800, B = 8) |
| Plane 1 holds data to | 27 180 bytes = 15 lines x 906 samples (16 bit) | 28 800 bytes (6 records of about 2390 samples) |
| Plane 2 starts at 3 x A x B | 101 376 | 115 200 |
| Plane 2 written to | 54 712 (0xD5C0 = 54 720 = 15 x 2 x 1824) | 387 200 - 115 200 = 272 000 |
| Buffer high-water | 156 088 | 387 200 |

All [E].

**Plane 1 in FHD:** 15 lines of 906 samples, tightly packed, the two halves of a site (left and right pixel) alternating sample by sample
(neighbour difference 68.5, difference of every second sample 61.1). This is the layout the AF task reads. [E]

**Plane 1 in 4K:** 6 records, each a whole line of the sensor: a header of 5 low samples, then groups of 3 samples (one phase pixel every 6
sensor columns is three 16-bit samples, 2 columns apart). The records start at samples 0, 2363, 4753, 7143, 9533, 11923 and 14313 (spacing
2390, the first with 9 groups missing); consecutive groups alternate left / right. The records lie at read-out row 141 + 420 r, r = 0 .. 5, that
is at 0.05, 0.22, 0.38, 0.54, 0.70, 0.87 of the picture height [I]. Left / right order, from the shading (the even / odd ratio falls from 1.25
to 0.80 across a line) and the lens position: no swap needed in the records that could be tested. [E]

**Plane 2:** in FHD, ordinary picture rows beside each phase line (two rows per line of 912 samples, correlation with plane 1's line 0.81 ..
0.995, shift 0). It does not enter the phase result: zeroing it, noise, or one row removed leaves all 75 blocks identical. [E] In 4K the
channels of plane 2 (6, 7) have their crop start at row 0x1FFF, outside the frame, so they have nothing to write; yet 272 000 bytes were seen
written in some builds, and what they held is not understood. [E, ?]

**Where the records come from.** Plane 1's data are 8 extra rows after each frame (4K from row 2698, FHD from row 1482). The sensor interface
gives the even rows to P2M unit 4 (channel 4, "A") and the odd rows to unit 5 (channel 5, "B"); the camera halves offset and height and swaps
even / odd (1.20 0x5388AFB4 on). In memory the samples go A0, B0, A1, B1, A2, B2, 2400 each, record k on row k. [C, E] So the 12 configured
lines give **6 records**; a build that configures 6 lines gets only the first 7200 samples. Whether the camera drops every second line or
merges two, and which physical line a record is, is not known. [E, ?]

### 3.4 The phase buffer

- Five buffers (the buffer manager's kind 5, +0x68 .. +0x78), used in turn. Official size 10 x [+0x220] x [+0x25C] = 10 x 4800 x 8 =
  **384 000 bytes** (+ 16 for the allocator; measured gaps 384 192 and 384 128), filled with 0x88 when allocated. [C, E] (The block of
  2 x 1920 x 1088 + 16 = 4 177 936 bytes is kind 0xA, not this one.)
- The factor 10 is `mov r6, #0xa` at 1.20 0x53650080 / 1.21 0x536509C0 (kind-5 size routine 0x5364FF38, call at 0x536505EC). The five are
  allocated at the first live view and kept. [C, E]
- **Why 384 000 is too small in 4K.** The 4K phase unit writes up to 387 200 bytes (measured high-water): 3 200 more, into the next block's
  pool header, and the camera froze within seconds. 16 x 4800 x 8 = 614 400 holds it. Cutting the lines to 12 and the width to 4728 did not
  change the write (387 200 again): it is set by the DMA description, not by the position window. [E, I]
- The frame routine cleans and invalidates the whole buffer after the hand-over (call at 1.20 0x5365EA88, cache routine 0x5391801C /
  0x53918D54, length [[lvp + 0x3A8] + 0x26C]). At or above a length threshold (word 0x55057D78, value at run time not known) the routine does a
  whole-cache operation with a software interrupt to the other cores (0x1D001F00) and a spin wait. [C, ?]

### 3.5 Write channels A / B and the P2M unit

Each write channel (the camera's ProWriteDma, 0x2800C800 + 0x100 x i for SEN lane i) has a P2M unit before it (ProWriteUnit, 0x2800C000 +
0x100 x i). Plane 1 is lane 4 (A) and 5 (B), plane 2 is 6 and 7. [C: constants in `BuildPackage` 0x53A1E5BC / 0x53A1FB84, unit constructor
0x53A42C58] The camera's own dump routine (0x53A42A04 / 0x53A43FCC) reads the registers; a public copy of the SoC vendor's driver source
gives the meaning of the bits. [C]

- Channel: +0x00 PWCHTRG (write 0 stop at frame end, 1 start, 2 force stop; read 2 stopped, 3 running), +0x10 / +0x14 interrupt enable and
  flag (bit 0 frame written, bit 4 transfer error PWEF, bit 8 bus error PWXF; a flag is cleared by writing 1, reading it is harmless),
  +0x1C PWSA (destination), +0x20 PWLSIZE (line pitch).
- P2M unit: +0x00 P2MTRG (same coding), +0x04 P2MPAEN (access to its table RAM, set before a start), +0x50 .. +0x64 crop start, size and the
  line / column cycle, +0x68 / +0x70 which lines and columns of a cycle are taken.
- The camera writes only PWSA each frame (0x53668E38 / 0x53669778 -> 1.20 0x5388115C). **The trigger is written only in `TriggerProcess`**
  (0x53A0AFD0 / 0x53A0C598), called by `BeginPreProcess` (0x53659BD0 / 0x5365A510): the channels first, then PAEN and the P2M units. Stopping
  (0x53A0B410, 1.21 0x53A0C9D8) stops the channels first, then the units; some callers force. [C, E in the emulator]
- Setting up the PDSP, the front end or the areas does **not** start channels. `BeginPreProcess` is reached through `SetAfMode` -> the drive
  mode choice (lvp +0x9C), and through `RestartImageSensor` (0x536653A8 / 0x53665CE8, on a read-out time-out). Writing `(TRG & ~3) | 1` to a
  channel from a frame hook restarts it: the same word the camera's own start writes. [C, E]

### 3.6 The transfer error in 4K recording

While a 4K movie is recorded and both channels run, a channel stops now and then with a transfer error. [E]

- The state word 0x1000 is channel 4's PWEF, 0x2000 channel 5's, 0x3000 both. Path: interrupt 0xB1 -> SEN interrupt handler (0x539F81C8, reads
  SENTOP INTMON2 at 0x28008034) -> driver event 0x18 -> the live view's callback, id 0xB, the branch that prints "SEN DMA ERROR" (0x5365D660 /
  0x5365DFA0). [C] The camera clears the flag on the spot (0x53A0007C) and logs it: it stops and restarts nothing, so a stopped channel
  stays stopped. [C, E] The count is a lower bound (frame-done and error in one interrupt are cleared together). [C, I]
- The P2M unit upstream keeps running (TRG 3); the channel's TRG reads 2. FHD and 4K standby: no error. 4K recording: the first error 6 to 8
  calls after the recording starts (10 of 10 clips), then about one per 8 calls with both channels running. The error comes at the end of
  that frame, after the call's PWSA was written; in 129 of 145 errors the first two rows were in memory and the third was not. [E]
- **It follows the dropped-frame rhythm (2.3).** 239 of 245 errors were followed by a 2-frame gap. At the last call of a run of 3 or more
  handled frames that is followed by a dropped frame the error rate was 64 .. 84 %, at the end of a run of 2 it was 7 %, at the first call of
  a run 0 of 198. It does not depend on lens motion, on which of the five buffers is in turn, or on the probe's own time. [E]
- **One channel alone does not error:** A alone ran 228 calls (57 in the high-risk position), B alone ran whole clips. With B kept and A left
  stopped, a 4K recording had one error in the first 0.2 .. 0.3 s and none in the next 2961 calls (record 3 missing at most once). With both
  restarted there were about 5 errors a second and record 3 was new in 83 % of the calls. [E]
- A restart is safe: 273 restarts, none froze the camera; the next frame writes at the PWSA of the calling call and the six record headers stay
  put. In standby the camera brings a dead channel back after a drive mode round trip (seen twice; which reset path is not known). [E, ?]
- Why only in 4K recording is not known. A first guess was the memory arbiter: its `SetMode` (0x53869B58) sets the SEN lane's quota in SDRAM
  channel 0 (0x28820000; the phase buffers are in it) to 0x03300030 in mode 4 and 0x03C600C6 in mode 6, about 4 times slower. But the quota
  words change in **every** row at recording start, FHD too, and FHD has no error: not supported. [C, E, ?]

## 4. The AF side

### 4.1 The ZAF task

- `SetZafDataBuffer` (dispatch 0x5360A218 / 0x5360AB58 -> 0x5363E540 / 0x5363EE80) skips the first 3 frames and any frame while busy, and sets
  event bit 8. [C]
- The task's main loop (0x5363F0A4 / 0x5363F9E4) waits for event flags: mask 0x7B203 while the task is not running (no event 8), 0x7B129 while
  it is. **The buffer is copied only while object +0x6C is 1**, and only with +0x7D = 0 (no computation under way); else the frame is dropped. [C]
- In every test build +0x6C was 1 and +0x7D 0 in standby and while recording, FHD and 4K, and `SaveZafWaveInfo` ran every frame the buffer was
  handed over. [E]
- `SaveZafWaveInfo` copies into slot (W + 0xA08B8 + 1) & 7 (slot = 0x28 header, plane 1, plane 2, at W + 0x18 + 0x14114 x k). The computation
  adds the newest slots into W + 0xC1BC8 (two frames only when the AE word is high, at least 0x8000: never seen in 56 dumps). [C, E]
- The computation (one frame 0x53639E48, `ZafOperationProcess` 0x5363D3F4 / 0x5363DD34): per block a contrast check (mean neighbour difference
  at least 480 / 69, about 7: 0x53EE3100 / 0x53EE3150), a correlation of the two halves, a conversion to a reading. Without valid calibration
  data (in the flash, not in the image) every block is unreliable (reliability 0xFF, 0x53638EC4). [C, E]
- The ZAF layout follows the model number, not the read-out (0x536365BC, table 0x53EE3144): model 2 = 15 lines x 453 positions (a position is a
  left / right pair, 906 samples). 4K's plane 1 is read as 15 x 906 too. [C]
- `ZafOperationConfig` (`UpdateOperationConfig` 0x5363CC98) places the blocks from the AF frame, up to 165. Its 4-entry table is picked by the
  AF type, not by the drive mode or the map. [C]

### 4.2 Result blocks: 75, 15, and what the frame height decides

The result is at `ZafInformation` (object +0x60, +4, then +0x10): per block a reading (+0x18 + 2i, units of defocus mm / 256), a reliability and a
direction (+0x162 + i), and for the whole result a validity (+0x10) and a direction (+0x11). The 75-block structure (0x4A8 bytes) is at +0x1574.
Also a quality record per block (+0x208 + 9i), the lens position of the data (+0x14), and a lens target per block (+0x1038 + 4i, +0x12CC + 4i):
0.425 x reading, not stable while the lens moves, so not usable to shorten the wait between steps. [C, E]

- **Standby and the first frame of a recording: 75 blocks** = 15 lines x 5 columns, block = line x 5 + column (AF frame 590 x 380 at (65, 50),
  the stock auto area). In FHD the columns cover positions 15 .. 98, 99 .. 183, 184 .. 268, 269 .. 352, 353 .. 437 of a line. [E]
- **In a recording with the movie AF build's frame (64 x 52, one frame): 15 blocks** = 3 lines x 5 windows, in FHD and in 4K: blocks 0 .. 4 are
  line 6, 5 .. 9 line 7, 10 .. 14 line 8; no other line changes any block, and rows are not summed or picked. What the stock recording frame
  gives was not measured. [E, ?] The 4K frame was 64 x 52 at (328, 214) in picture units (kernel units are x 4096). [E]
- The five windows of a line, in ZAF positions: 179 .. 226, 202 .. 249, 225 .. 272, 191 .. 261, 179 .. 272: nested, together 0.41 .. 0.59 of the
  picture width. Windows that do not overlap have uncorrelated errors. [E]
- **The frame's height picks the lines** (0x5363C558): only the phase lines whose picture position is inside the frame count; with none, the
  one nearest the centre. Picture positions Y = 69 .. 411 in 720 x 480 units, 24 apart, X = 44 .. 676 (15 lines). [C] **A frame 50 or more high
  gives 15 blocks, 49 high 10, 48 or less 5.** [E, from the ZAF bench; the three line counts are 3, 2, 1]
- **Horizontally**, a single frame (type 1) gives 5 areas around it with left edge X and width W: from X - W/2 width W, from X width W, from
  X + W/2 width W, from X - W/4 width 1.5 W, from X - W/2 width 2 W (0x5363C020). A multi-area type (3, 5) cuts the frame width into N columns
  (0x5363C2D4); a face frame gives a block per face and eye (0x5363BC58). All are clipped to where phase pixels exist. [C]
How the stock firmware reads an unrepacked 4K buffer (the camera's own ZAF code in an emulator on camera buffers, with stand-ins for the
calibration, the lens data and the AE words): [E]

- Small defocus (to 2.5 positions): readings 1.0 .. 1.1 times FHD's (three samples per pixel triple the shift, the mixing of left and right
  cuts the signal to a third). Larger defocus: the middle blocks are almost all unreliable: no reading, no false peak.
- Lines 6, 7, 8 of the FHD layout fall on record 2 (middle), record 2 (right) and record 3 (left); line 7 spans the header between two records
  and is never reliable.
- Rewriting plane 1 into the FHD layout (3 samples to 1, two records to the lines) makes the blocks equal to those of an equivalent FHD buffer,
  at every shift from -7.5 to +8.5 positions.

### 4.3 What a reading means

In the bench on FHD-layout data [E]: a reading is a shift times K / 256 (0x53639B68; K in the lens information, +0x7C / +0x7E, one per direction).
With the left half shifted by s positions against the right: s = +0.5 reads 0 (focus: the halves of a site are half a position apart); s above
0.5 gives direction 0 and about -112 per position; s below it direction 1 and about +105 per position.

- **Total direction (+0x11).** Blocks are split into a middle group (the middle column, and lines [first + n/4, last - n/4] when n is over 4:
  in 5 x 5 column 2, lines 3 .. 11; in the 4K frame window 1, all three lines) and the rest. The reliable blocks of the middle group vote 0 or
  1; a tie goes to the trend counts of the unreliable blocks (0x5363B360), then to the second group; when all tie, +0x10 and +0x11 are 0. [C, E]
  In FHD with 75 blocks the first five blocks (line 0) and the total direction (lines 3 .. 11) are different parts of the picture.
- **Sign.** The total direction has the opposite sign of "the lens is below the focus" in 227 of 240 4K results; the blocks' direction bytes
  agree with the true side in 54 of 59 off-focus results. Direction 1 = the left half's image shifted left of the right half's. An unreliable
  block can carry direction 0, reading 65 535, reliability 255: not to be used. [E]
- **Scale.** Lens units per reading: the camera's own target uses 0.425 (a constant, a little more than the truth); measured against the true
  distance, far 0.31 .. 0.43 (median 0.366), near 0.289; in 4K about 0.43. [E] In 4K the reading follows the lens when the data is fresh: over
  a 450-unit sweep correlation 0.94 with the distance from the focus, 2.2 .. 2.5 readings per lens unit, 4 .. 5 blocks reliable. [E]
- **Lag.** A result shows 4 .. 6 frames after the lens moved (6 .. 8 at 120 units/s); a new one comes every 3 .. 4 frames. After the lens
  stops the results of the first 3 frames are old, at 4 .. 6 a third are still old. The lens settles in 4 frames at 60p, 3 at 30p. [E]
- **Noise at rest.** Near focus a single result scatters 5 .. 11 lens units (robust sd, on the camera, with slow drifts and outliers) against a
  focus depth of about +-3 units in 4K. Much of it depends on what is under the window: another stretch of the same line in the same frame
  differs by about 40 camera units; pixel noise alone moves a reading by 6.3. Whether time scatter is the hand or the line read is not known.
  The two sides of the middle window are 1.5 .. 6 times noisier and in half of the rest clips hold a stable offset of 7 .. 104 units. [E, ?]
- **Backlash.** A step in the direction of the one before moves the lens exactly the amount asked (936 of 957); a reversal moves 3 units more
  (440 of 510). [E]
- **Low contrast** empties readings and does not bias them: contrast divided by 8 left 7 of 15 frames empty. [E]

### 4.4 CafProcess and when a search starts

CafProcess is the AF task object (`O`): recording flag +0x6548, state +0x85EC, AF class +0x650C. Periodic function 0x53621F6C / 0x536228AC. [C]

- **Periodic function.** It does nothing unless O+0x42E0, +0x4358, +0x43D0, +0x4448, +0x8638 and +0x10CAA and its argument are non-zero. Then:
  O+0x85EC == 2 starts the continuous ZAF (0x536220D4); else while recording (+0x6548) the stock firmware starts it too (the branch at 0x5362208C;
  the movie AF build nulls it); else the standby monitor (0x53622090). [C] On the camera +0x85EC was mostly 0 in FHD and 4K and 2 only for a
  frame or two at a half-press or a drive mode switch. [E]
- **+0x85EC** goes 1 -> 2 at 0x53613E68 .. 0x53613E78 after the search request 0x53609BB0 (O+0x48, 1, 2, ...), is set to 1 at 0x53616954 (a timer
  over 1000, +0x85BE and +0x85C0 equal 1, +0x85C4 equal 0), and cleared at 0x53612F48, 0x5361A5F4, 0x5361A710, 0x536248B0. [C]
- **The standby monitor**: while the scene flag is set it empties the phase computation every frame (0x536220D4 -> 0x5361171C) and later asks
  for a whole contrast search through the decision 0x53614584 (its request: 0x53614EC4 -> 0x5360A4F0 (P, 2, 2, 0), call at 0x53615130). [C]
- **A search starts in three ways.** The recording's start command starts one directly (0x536225F0): it cannot be refused, only ended. The
  standby decision above can be refused. A half-press and similar commands do not go through the decision. [C]
- Face detection while recording is forced off by one instruction (0x532A2114, over the still face detection setting; the recording flag at
  property +0xB76 is [I]). Tracking exists (`TrackObjectPipeService`) but is wired only to the Follow AF mode, which the movie menu cannot
  select. [C]

### 4.5 Wobbling and the contrast search

- **Wobbling** (travel state 0x5362F658, lens move 0x536304BC, one step of every focusing frame at 0x53626104): the step is the aperture number x
  0.012 x a lens unit (0x53630620), the cap (0x5362A8A0 .. 0x5362A8C4) max(speed / 100, basic step). One step every 3 .. 4 frames, 3 .. 24 units
  each, 85 .. 107 units/s measured. The "hold" state makes a long travel (0x3FFF) at the speed slot's speed. [C, E]
- **Search state machine.** The entry (0x5363109C) dispatches on W+0xE5: 0 starts a run (0x5362EDD8), 5 travels (0x5362FF98), 7 returns to the
  peak (0x5362BBA4), 8 checks it (0x5362B7AC, 16 frames), 4 ends; the vote is at 0x5362CB08. A gate (0x536310DC) returns the whole frame while
  the lens is moving (W+0xC88 = 0 and O+0x85D1 = 0). If the contrast does not match after the return, W+0xE5 = 0 and the search starts again. [C, E]
- **Give-up bytes.** The camera's own rule (0x536301E0: W+0xD44 at least 10 steps without a peak) writes W+0xE5 = 4 and W+0xB4 = 0 (bytes). Written
  before the frame's step (before 0x5361F6C8), the search ends at the next call with no lens command, from state 0, 5, 7 or 8 alike: "no peak
  found", the camera's own state. Not writable when W+0xE4 = 0 (the initialisation overwrites it), nor while the lens moves with W+0xC88 not 0.
  [E in the emulator, then on the camera: the search ended 1 .. 3 calls after the write]
- The camera's own "peak passed" vote ended 49 of 71 searches normally (return about 16 units). A vote forced from outside ended a search once in
  45 tries; 43 of the 45 were followed by a new search. [E]

### 4.6 Lens control and speeds

- Lens property 0x5916 is set to 1 at recording start (0x536097E8 -> 0x5360DC34, `LensFocusControl.cpp`). The relative move (0x8900,
  0x53951B04 / 0x539530CC) then limits every speed to a table (0x54211D38 / 0x54213528, **120 units/s** in all four entries) and takes motor
  setting 30 instead of 45 (0x542120FC / 0x542138EC). The branch used outside recording allows up to **2500 units/s** with motor setting 45. [C, E] Raising the speed slots
  (`O+0x657A`), the wobbling speed (w+0xE) and the drive kind (0x5928) did nothing: the limit is in this layer. [E]
- Path: wobbling move -> 0x5360D9A8 -> 0x5395110C, which fills a request and sets an event flag; the lens task (0x53956368 / 0x53957930) drives
  the motor over a serial link with DMA, without masking interrupts. [C]
- **The lens takes a move only from its holder** (lens+0x14): 0x5360D9A8 returns at once for anyone else (0x5360D9BC). The recording AF (user 2)
  takes the lens when a search begins (0x5360D980 (lens, 2)) and gives it back at the end (0x5360DE18). In standby nobody holds it. [C, E]
- The camera's own moves while recording were 85 .. 107 units/s. [E]

### 4.7 SetAfMode and the AF drive modes

A half-press in standby (not in a recording) changes the sensor drive mode. [C]

- The generic AF code (0x536165A0, 1.21 0x53616EE0) sends 0x67C40808; the live view controller (0x53653304) calls 0x53652488 with start parameter 3;
  0x536523F4 turns it into command 0x190003; the live view process's vtable entry 6 (0x53661E40) calls `SetAfMode` (0x53661CF4). A gate
  (0x53616524 / 1.21 0x53616E64) returns 0 while recording (+0x6548), so the drive mode is **never changed in a recording**. Which of the 12
  callers of the request function 0x5360A4F0 handles a half-press in a recording is not known. [C, ?]
- `SetAfMode` sets a bit in the live view flags +0x6C and goes 0x53658E6C -> 0x53671BC4 -> `GetSensorDriveMode` (0x53676FBC,
  `LiveViewProcessAf.cpp`): by AF type 0 .. 3 it writes drive mode 0x1A / 0x17 / 0x15 / 0x14 into cvcs +0x978 (maps 0x13 / 4 / 2 / 2, PDSP modes
  0x10 / 5 / 3 / 3, horizontal pitch 3, no row offset). Entry conditions: flags +0x6C low 4 bits 0, 3A +0x53B4 and +0xB439 0, the drive mode
  not in 0xA .. 0x12 (0xE aside), +0x3CB not 0, +0x9C 0, 3A +0x2539 0. [C]
- **In FHD** (map 3, already full width) the view does not change. **In 4K** the field of view jumps wider by about 1.35 times at a half-press
  in standby. [C; seen on the camera]
- In the AF drive modes (0x13 .. 0x1C) the frame routine's hand-over returns early (0x53882058; the type-8 row's byte 4 is 0) and the frame routine
  does not run. What data the AF uses there is not known: fast and exact focusing in those modes may be contrast AF at a high frame rate. [C, I]

### 4.8 Focus mode and area table

`FocusToFocusMode` (0x532A16D8, jump table 0x532A16F4) maps the UI's AF modes to five kernel modes (S+0x714): 0 AutoArea, 1 Select, 4 Pinpoint, 14, 15
-> 1 (single); 2, 6, 7 (7 = MovieAf, recording standby) -> 2 (continuous); 5 Follow -> 3; **3 SelectMovieRecording and 8 MovieRecording -> 4
(recording)**; 9 Mf, 10, 11 -> 0. Kernel modes 2 and 4 give class 5 (0x5360EC28, in `[CafProcess+0x650C]`). [C]

| Focus mode | When | Frame | Type |
| --- | --- | --- | --- |
| **8** MovieRecording | recording, **no touch** yet | 590 x 380, in the middle (stock) | 5 (a 5 x 5 grid) |
| **3** SelectMovieRecording | recording, **after a touch** | **64 x 52**, one frame, at the touch | 1 |

[C: the frame sizes at 0x533AE074 (entry 0x533AE094; 1.21 0x533AE924, entry 0x533AE944), the types at 0x533AE670 (entry 0x533AE690), 1.20.] A type is how many parts the frame is cut into
across and down (1, 3 = 3 x 3, 5 = 5 x 5); they are in `[CafProcess+0x462C / 0x462E]`, the product in `[+0x15E0]`, and the contrast windows come from
them (1, 9 or 25, 0x53614E18). The stock auto area is a grid cut evenly; nothing in it recognises a subject. A touch while recording moves a fixed 64 x
52 frame and does not track. [C]

## 5. Movie shake reduction

### 5.1 The 5 % margin

The stock firmware reads every movie with a margin of 5 % on each side: a window of 2064 x 1160, of which 1858 x 1044 are recorded as 1920 x 1080, **also
with Movie SR off** (the margin flag, live view +0x874C, is set for every movie live view by 0x5365C850 / 0x5365D190 at set-up and by 0x5365AB38 /
0x5365B478 while it runs). [C; E: camera tests with hand-patched firmware showed that without the margin the whole read-out is recorded]

- The window is the full size less the margins, read from a structure ([lv +0x3A4] + 0x8A4: +0x12C full width, +0x12E full height, +0x130 side
  margin, +0x132 top margin; 0x5365AA94 / 0x5365B3D4). **Who writes the 5 % there was not found.** [C, ?]
- **The effect on the AF frame.** The frame is cut to the window: 64 x 52 becomes about 58 x 47 and covers **one** phase line instead of three, so a
  recording gives 5 blocks, not 15. [E: 5 blocks with the margin, 15 without it, on the camera; the exact size is [I]]
- **The sensor-shift option removes it.** In this project's Movie SR (Off, Sensor Shift, Electronic; `moviesr.ts`) only Electronic keeps the margin,
  decided when the live view is set up. Off and Sensor Shift record the whole read-out and keep 15 blocks (7 clips); Electronic had 5 blocks (3
  clips) and the 4K clip never locked. [E]
  With the movie AF in the build the list is Off / Sensor Shift, without Electronic, so that no movie live view has the margin
  (`installMovieSr`'s `electronic: false`).
- A bigger frame gives 15 blocks with the margin too: 72 x 60 did, but the opening search then took 3.1 / 9.1 / 5.0 s (the three SR settings), where
  64 x 52 with Sensor Shift took 0.9 .. 2.4 s. [E]

### 5.2 Electronic SR

Read in the code; none of it was run in the emulator. [C]

- It looks at the picture, not at a gyro. A hardware block (AHIP) shrinks the frame to at most 640 pixels wide, matches blocks and delivers up to 256
  local motion vectors of 16 bytes (`WaitForVisCorrectVectorResult` 0x5386598C / 0x53866638). They go to the deVIS library (FotoNation, "deVIS Library
  v.3.1.16.0") through `StartFrame` (0x53867084 / 0x53867D30) and `ProcessFrame`; `GetStabilizedOffset` (0x538672B8 / 0x53867F64) returns **one
  translation (x, y) per frame**; the message 0x04060001 {frame, x, y} (0x53657834 / 0x53658174) moves the crop window (kept at lv +0x8750 .. +0x8758,
  copied per frame to +0x8744 / +0x8748). The service starts at the live view's set-up when the margin flag or the force flag (lv +0x874D, only
  ever cleared) is set and Movie SR is on (0x538B7EF8 / 0x538B8BA0).
- No rotation and no rolling-shutter correction is used: the library has `GetCorrectionGrid` and `GetDisplacementOffset` (error strings only, no
  caller), six filter methods are unused, and no gyro input is wired (`AddGyroData` is an unused string).
- deVIS is initialised with one parameter set for FHD (0x0C, 0x14, +-width / 9, +-height / 17) and one for 4K (a read-out wider than 2704: 0x19, 0x28,
  +-width / 22, +-height / 37), constants 36 and 1.0f. What they mean is not known; they are not the window limit. [?] The 4K margin is not known. [?]

### 5.3 Sensor-shift SR (the unit)

The shake reduction unit is a microcontroller of its own (the firmware's SRIC section). The main processor sends it a state: field 0x0B = movie mode,
**0x13 = SR on**, 0x14 = Movie SR (the unit's own movie parameters). For a movie the stock firmware sends 0x13 = 0; this project's Sensor Shift sends
1. The state goes out with commands (0x62C40802 .. 0x62C4080D) and periodically (the communication task, event bit 0x20, 0x537B576C). The live view's
set-up and tear-down send the unit its main state and power commands (0x801, 0x809, 0x80A, 0x80F, 0x810), none of which carries the state. [C]

- On a switch between still and movie with Sensor Shift (and still SR on) a thump was felt in both directions. It went away when 0x13 was held 0 for
  the three state packets after field 0x0B changed. [E] The unit changes its filter and limit when 0x0B changes; doing it while the sensor is held
  stabilised is the likely cause. [I]

## 6. Heat

Measured [E]:

- 4K recorded continuously in a room of about 23 C, the camera on a table: the temperature warning came after about 14 minutes (sensor 60 C, battery
  57 C). After stopping, in the 4K live view the battery kept rising and the camera switched off at about 60 C (battery) 5 minutes later.
- A session of short FHD and 4K clips with the movie AF build, 6 minutes: DSP 43 -> 64 C, SD 42 -> 63 C, sensor 28 -> 42 C, 18 C or more below the
  camera's limits.

The limits (1.20, read in the code; the temperature task checks once a second, 0x53968920) [C]:

| Quantity | Warning icon at | Cleared at | Switch-off at |
| --- | --- | --- | --- |
| Sensor | 60.0 C | 58.0 C | 70.0 C (**not checked while recording**) |
| SD side, battery supply | 88.0 C | 85.0 C | 90.0 C |
| SD side, other supply | 84.0 C | 82.0 C | 86.0 C |
| WLAN | 73.0 C | 71.0 C | 75.0 C |
| Battery (battery supply only) | 58 C | 56 C | 60 C |

- Only two reactions: the icon (0x26B) and a switch-off (event 0x2F600182, shut-down code 0x10005; a running clip is closed first). Nothing slows, dims
  or lowers the quality with temperature, and nothing refuses a recording in the warning state. DSP and lens temperatures are only recorded. [C]
- A clip ends at 25 minutes (150 000 000 in units of 10 us, 0x53717D88) and at about 4 GB, whatever the temperature. While recording, screen dimming,
  sleep and auto power-off are inhibited (0x5326E808). [C]
- The 4K switch-off was probably the battery limit. [I] The 4K figures are with the phase AF build and were not compared with a build without it. [?]

## 7. Tried in 4K that did not work

All on 1.21, test builds, short recordings.

| Attempt | What the camera did | What it showed |
| --- | --- | --- |
| Byte 4 of type 3's row = 1, buffers 384 000 | Froze within seconds of the 4K live view | The unit writes 387 200 bytes, past the buffer (3.4) |
| The same with buffers of 614 400, areas as in the table | No freeze; readings "far 266 .. 376" at every lens position | The area runs past the read-out (columns 434 .. 5870 against 800 .. 5536); two lines are outside its rows |
| Areas moved inside the read-out (x 6, 4 or 434, 12 lines) | No freeze; readings cycled with the five buffers whatever the lens did; plane 1 stopped being written after 45 .. 55 frames in most tries | A channel error, not the areas (3.6) |
| "The mesh start is negative in 4K" (`MakeMesh`) | Not the case | The array it reads is all 0, in FHD too |
| Re-applying the PDSP set-up when plane 1 stops | Does not start a channel | Only `TriggerProcess` writes the trigger [C]; the camera's own return from an AF drive mode (a full set-up) did not recover it either [E] |
| Forcing the continuous ZAF in standby | No change | The task was running all along: "4K does not start ZAF" was wrong |
| Plane 2 as the data instead of plane 1 | Nothing to read | Its channels' crop start is outside the frame in 4K |
| Both channels restarted at once in a recording | About 5 errors a second | One channel alone is clean (3.6) |
| 6 lines instead of 12 | Errors as before; windows 6 .. 10 never fresh | The channels store only the first 7200 samples |
| Writing the arbiter's quota back to the standby value | Nothing written: the pair of values did not match | The quota changes in FHD too, with no error (3.6) |
| A median of the middle window and two side segments | Not better | The sides are 1.5 .. 6 times noisier, with stable offsets (4.3) |
| Forcing "peak passed" in the camera's search | 1 of 45 searches ended; 43 got a new search | The camera goes back to its own stored peak and searches again (4.5) |

## 8. If you change the read-out: what goes with it

For anyone adding another read-out (a different crop, size or frame rate). Each line is something that was sized or placed for FHD and broke
in 4K; the section has the detail.

| What changes | What breaks | Where |
| --- | --- | --- |
| The read-out is wider or taller than FHD's | The phase unit writes more than the 384 000-byte buffer holds; the camera freezes within seconds once the buffer is handed on | 3.4 |
| The crop does not start at column 0 | `MakePos` moves the areas vertically only; the areas run past the read-out and the readings mean nothing | 3.2 |
| The read-out is not every third pixel | The phase lines arrive in another layout; the AF copies a fixed FHD-sized piece and reads it as 15 x 906 | 3.3, 4.1, 4.2 |
| Fewer rows are read | Phase lines fall outside (12 of 15 in 4K) and come back as half as many records | 3.1, 3.3 |
| A pass of the live view takes longer than a frame | Frames are dropped (8 of 11 in 4K recording), and with two phase channels running a channel stops on a transfer error that the camera only logs | 2.3, 3.6 |
| The process type's byte 4 is 0 | No phase data reaches the AF at all, whatever else is right | 2.2 |
| A movie live view | 5 % of each side is kept back for electronic SR, also with SR off; the AF frame shrinks with it | 5.1 |
| A half-press in standby | The sensor switches to an AF drive mode with another crop (the view jumps in 4K) and the whole phase set-up runs again on the way back | 4.7 |
| More data per frame | Heat: 4K reached the warning in about 14 minutes; only the battery and SD limits act while recording | 6 |

## 9. Open questions

- Why the camera handles only 8 of 11 frames in a 4K recording, and what in a pass takes about 11 / 8 frames. [?]
- What exactly raises a write channel's transfer error (PWEF) in this SoC, and why only with two channels in 4K recording. [?]
- Whether the 210 rows between two phase lines hold phase pixels; whether 12 configured lines give 6 records by dropping or by merging; which physical
  line a record is. [?]
- What plane 2 holds in 4K and why 272 000 bytes were seen written; the area fields +6, +0x10, +0x18. [?]
- Why the 4K reading is noisier near focus than the FHD one; the zero of the 4K reading against the contrast focus (two rest clips centred at +7 and +10
  readings). [?]
- Whether the 4K picture keeps the phase pixels visible; where the 5 % margin is written, and the 4K margin; what the electronic SR parameters mean;
  what sets start parameter +0x81; why 24p 4K uses the FHD layout values. [?]
- Whether a half-press in a recording reaches `SetAfMode`; what data the AF uses in the AF drive modes. [?]
- What the stock recording frame (focus mode 8) gives as a block count. [?]
- Two freezes when switching from FHD to 4K. In an early test build the movie AF left the lens held after a recording; that was found and fixed
  in the emulator, and whether it was the cause is not known. With the present build the camera froze once, switching from FHD 60p to 4K with
  Movie SR off; it did not come back in later switches and left no record. [?]
