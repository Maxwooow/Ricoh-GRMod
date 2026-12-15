# Movie AF driven by the phase data (GR IV 1.20 / 1.21)

Build option `videoAf` (`core/src/fw/gr4v120/aspect/videoaf.ts`). Off unless asked for; 1.20 and 1.21; not offered on 1.11.
With 4K movies (`movie4k`) in the build as well, the module also drives the lens in 4K: `tools/movie4kaf/README.md`.

This is the 1.21 copy of `tools/gr4v120/videoaf` (`tools/port/gr4-121.json`): the addresses below are 1.21's. The module is
shared with 1.20 (`gen.py` compiles the 1.20 source).

## What the camera does by itself while recording

Read in the code and seen in the module's records on the camera:

- **Contrast only.** The movie AF wobbles the lens around the focus (the wobbling module, travel state `0x5362ff98`) and,
  when it loses the focus, runs a whole contrast search: it goes past the peak and comes back. The image goes soft and
  back ("breathing"), and with the picture changing the search often misses the peak and runs again.
- **The lens is held at 120 units/s.** While a movie is recorded lens property 0x5916 is set, and the lens control's
  relative move `0x539530cc` limits every move to the table at `0x54213528` (120 units/s in all four entries) with motor
  setting 30 instead of 45 (`0x542138ec`). The camera's own moves in the records: 85 .. 107 units/s (median, per recording).
- **Each step is tiny.** The wobbling step is the aperture number x 0.012 x a lens unit (`0x53630f60`), and its cap
  (`0x5362b1e0` .. `0x5362b204`) is max(speed / 100, basic step).
- **The phase data is there but not used.** The phase module runs in every focusing frame while recording, five areas
  round the middle (`0x5363c960`). But whenever the standby monitor's scene flag is set, the camera empties the phase
  computation every frame (`0x53622a14` -> `0x5361205c`) and later asks for a whole new contrast search (`0x53614ec4`).
- **The search at the start of a recording** is started by the recording's start command directly, not through the
  decision `0x53614ec4`; it cannot be refused, only ended. Its own give-up rule (no peak after 10 steps)
  writes W + 0xE5 = 4 and W + 0xB4 = 0 (W the wobbling module's work area) and the search ends at its next frame without
  another lens command.

## What this adds (module version 36)

1. **Steps straight to the focus, from standby.** While the lens rests the module reads the phase result of every
   frame. When three reliable areas agree (reliability within the factory's own limit, 64), the lens is sent straight
   where the value says (far 0.366 of the value, near 0.25 for the first 100 and 0.30 beyond, less the 3 units the lens
   adds itself; the medians of the recordings), the whole way at once at full speed. The module takes the lens the way the
   movie AF does when a search begins (`0x5360e2c0`) and gives it back when it has stopped (`0x5360e758`).
2. **At the lens's ordinary speed.** The one move the module names is marked (bit 15 of the speed) and takes the
   ordinary branch of the lens control: 40 x amount units/s, at most 2500, motor setting 45. Every other move stays at 120.
3. **No needless searches.** While the phase pipeline runs, the camera's own wish to search again from standby is refused
   (hook in its decision `0x53614ec4`), and a scene change no longer empties the phase computation while recording
   (`0x536229cc`). The ways out to the camera's own search: a recording whose phase result never changes; a path judged dead
   (a step whose value did not move as it should); and the debt below.
4. **Nothing inside the camera's search.** While the camera's own search runs the module writes nothing and replaces no
   vote: without usable phase data the search is the official firmware's, bit for bit.
5. **The take-over of the opening search.** In the first search of a recording only: 4 new usable results in a row (three
   areas, consistent, each giving a target within max(25, a quarter of their mean step) of the others) whose median value
   is 60 or more (the data says "not in focus") make the module write the two bytes of the camera's own give-up rule
   (W + 0xB4 = 0, W + 0xE5 = 4) before the camera's step; the search ends in the next frame and the standby rules take
   the lens to the place. Not written at the search's first frame (W + 0xE4 != 1), with the lens moving and W + 0xC88 != 0,
   or in state 7 with the lens moving. Data reading "in focus" is left to the camera's search.
6. **Debt and fallback.** No rest in focus 2 s after a take-over, no step under way, and 6 s passed or no step sent yet or
   none for 1 s: the module asks for one search of the camera's (the decision's own request `0x5360a4f0`) and leaves it alone; once per recording. A search
   not ended 8 step calls after the write: no more writes in that recording.
7. **At rest.** FHD: a step needs the clipped mean of the newest k usable results (k 2 .. 24) to be 140 / sqrt(k) and 30 or
   more; two results of 120 and more the same way step at once; no step back the other way for 0.75 / 1.5 s (small / large).
   4K: after an arrival one trim at most, no step for a mean below 9 units, no small reversal for 3 s.
8. Two small changes of the camera's own movie AF, unchanged since version 13: the wobbling cap is max(speed / 100, 16 x
   basic step), and focus mode 8 (MovieRecording) uses the 64 x 52 single frame of mode 3 in the middle instead of the
   590 x 380 auto area.

Every wait is in seconds (`rate_q8`: the frame rate the camera keeps at object + 0x651C), so 24p, 30p and 60p wait the
same time. Context words 15 .. 19 (4K latch, the ends of the lens travel -159 / 400, the 4K "new data" byte) are 0 / unused
in a build without 4K movies.

## On the camera

Versions 4 to 13 were built for GR IV 1.20 (table below, as in the first PR of this module). Versions 14 to 36 were
built for GR IV 1.21 in builds with 4K movies and a probe of the 4K phase data, each used on the camera with the module's
record of every recording written to the card, and each next version made from those records.

| version | recordings | what the records showed / what changed next |
|---|---|---|
| 4 .. 12 | 20 | see the first PR (#50): fast marked steps, the phase reset on scene changes, the lens held by nobody in standby, the factory's reliability limit |
| 13 | 17 (195 s, at night) | 255 steps from standby; 13 of 17 recordings had only the opening search; 548 wishes to search refused |
| 14 .. 16 | 1.21 rounds | waits in seconds; no hand-over to the camera's search while the phase pipeline runs |
| 17 .. 22 | 1.21 rounds | full speed always, the whole way at once; a lens step back to the background after the data is gone; results beyond the travel's ends not believed |
| 23 .. 30 | 1.21 rounds (4K trials) | 4K: the result is its own freshness when the 4K data is repacked (`tools/movie4kaf`), its own share 0.39 |
| 31 .. 34 | 1.21 rounds | 4K: steps judged on the means of 4 results; dead-data verdicts; with 33, 4K phase AF worked in every 4K clip |
| 35 | (not shot) | the minimal fix that was not used |
| **36** | **10 (1.21, 4K 30p / 24p, FHD 30p / 60p / 24p)** | **below** |

Version 34 (the build before 36), on the camera: the picture twitched from the start of every clip in 4K and FHD 30p. Its
records: the camera's opening search did not end, because of what the module did inside it (a forced "peak passed" vote,
turns, fast steps): one FHD 30p clip searched 21.9 s of 23.7 s, one 4K clip swept end to end for 12.2 s. In all recordings
of versions 17 to 34, the module's forced "peak passed" ended the search once in 45 times. Hence version 36.

Version 36, 10 recordings (the module's records, `read_quick.py`):

| clip | row | opening search | ended by | first rest in focus | steps per 10 s after it |
|---|---|---|---|---|---|
| 1 | 4K 30p | 0.63 s | the module (written at 0.53 s) | 1.47 s | 1.6 |
| 2 | 4K 30p | 0.57 s | the camera | 1.43 s | 2.2 |
| 3 | 4K 30p | 0.57 s | the module | 1.97 s | 7.2 (near / far changes) |
| 4 | 4K 30p | 1.17 s | the module | 2.57 s | 6.0 (moving) |
| 5 | FHD 30p | 1.07 s | the camera | 1.37 s | 11.8 (readings 40 .. 100 both ways) |
| 6 | FHD 30p | 1.03 s | the camera | 2.37 s | 7.8 (near / far changes) |
| 7 | FHD 60p | 1.33 s | the module | 1.98 s | 2.0 |
| 8 | FHD 60p | 0.90 s | the camera | 1.43 s | 0.6 |
| 9 | FHD 24p | 1.92 s | the module | 4.55 s | 11.6 |
| 10 | 4K 24p | 3.34 s | the module | 5.59 s | 8.0 |

- The end-write worked on the camera as in the emulator: in the 6 clips the module ended, the search ended 1 .. 3 calls
  after the write, with the same camera bytes at its end as the camera's own give-up. Each clip had one search only: no
  debt search, no fallback, no dead verdict. The lens took the module's first step after it (e.g. 39 units at frame 28).
- Against the earlier versions' records: FHD 30p (versions 21 .. 34, 9 clips) opening search median 3.4 s, 4 of 9 over 4 s
  (up to 21.9 s), steps at rest median 16.4 per 10 s; version 36: 0.94 / 0.87 s, 12.3 / 9.1 steps. FHD 60p (8 clips):
  0.6 .. 7.5 s, 3 over 3 s, 1.3 .. 26 steps; version 36: 1.26 / 0.82 s, 1.7 / 0.6 steps. 24p: no earlier record. Scenes
  differ from round to round and there are few clips per row: the direction is clear, the numbers are not exact.
- Known: clip 5 (FHD 30p, 18.6 s) took 22 steps of 5 .. 30 units with readings of 40 .. 100 both ways (the simulation of
  the FHD rest rule gave 0.15 steps per 10 s for recorded noise); 24p is slower than 30p; a rest step of 18 units in 4K
  (the 4K rest rule only holds back below 9).
- 1.20 has had no camera round since version 13: versions 14 .. 36 run on 1.20 through the same code and are checked in
  the emulator only.

## Tests on the computer

`check_rtos.sh` runs the emulator checks below on a build (the RTOS section, e.g. `tools/testfw/build.ts`'s `OUT.bin.rtos`).

- `test_quick.py OFFICIAL_RTOS PATCHED_RTOS` (252 checks): the stubs as built, and the camera's own code wherever the
  hooks touch it, run in unicorn (`cam.py`): the wobbling module's travel state `0x5362ff98` and lens move `0x53630dfc`, the
  lens interface `0x5360e2e8` -> `0x539526d4`, the lens control's dispatcher `0x539544dc` and relative move `0x539530cc`,
  the standby monitor and the camera's own decision `0x53614ec4` with its request `0x5360a4f0`. Official against patched:
  only a move the module names is faster; every other move as before; inside the camera's search nothing written but the
  end-write and its guards; the rules at rest, the 4K latch's rows, the record. The build has no file service; the test puts
  the camera's back in a copy of the image to read the record, and checks that the build itself opens no file.
  `VAFQUICK_ALL=1` goes on after a failure.
- `take_quick.py` (run by test_quick): the take-over in a closed loop (the module's real stubs; a model search that ends
  when the camera's give-up bytes are written).
- `sim_quick.py OFFICIAL_RTOS PATCHED_RTOS`: closed loop round the travel state (the camera's code, a model lens, phase
  and contrast), 240 cases; inside the search this build is the camera alone.
- `sim_follow.py PATCHED_RTOS` (also with `VAFQUICK_FPS=29.98`): closed loop of the standby path: no case swings, creeps
  away, passes the focus by more than 12 units, or fails to end within 8 units.
- `sweep_quick.py PATCHED_RTOS`: 2560 travel frames over the camera's sub-states; no crash, every fast move the one named.
- `untaken_quick.py PATCHED_RTOS`: a standby step with the lens held by nobody, by the movie AF, by someone else.
- `test_inplace.py OFFICIAL_RTOS PATCHED_RTOS`: the step cap (98 cases) and the focus area by mode (16 modes).
- `replay_quick.py`: a recording's phase results through the module's real code; it needs the per-frame ring of a probe
  build (VP files, not made by this build), and lends its harness to `take_quick.py`.
- The module bytes (`gen.py`, 38500 bytes) are those of the build the 10 recordings above were made with.

## What this build does not do

- The module can write a record of each recording to the card (`C:\VQxxxxxx.BIN`, `read_quick.py` reads it); this build
  gives it no file service (the `file_holder` native is a stub returning 0), so nothing is written. The record stays in RAM.
- No change where the phase data says nothing: no reliable area means the camera's own search, as without the option.
- Not on 1.11.
