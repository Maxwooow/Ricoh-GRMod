# Checks of the GR III / IIIx extras (development tools)

Emulator and read-back checks of the additions in `core/src/fw/gr3x/extras.ts`, run on a firmware
built with `tools/testfw/build-gr3.ts`. They name the addresses of each release themselves or look
them up in the generated address tables, so they are not part of the generated ports of `tools/gr3x`.

- `grid_check.py`: custom grid lines, with the camera's own drawing code.
- `units_check.py`: distances in feet, from the built text and icon directories.
- `battery_check.py`: battery percentage, the camera's GetBatteryIcon and its two callers with synthetic power reports.
- `rxdis.py`: a small disassembler for the sub-CPU (Renesas RX) program, used to read how it fills the power report.
- `shadow_check.py`: the learned Auto for Shadow Correction, with the camera's own shadow-correction core against the
  reference model (GR IV's `tools/gr4v120/shadowml/ref.py`); `shadowml/` holds the module's GR III source and its `gen.py`.
- `matte_check.py`: matte live view: what the live view's consumers receive, the grid view's bands, lines and diagonals.
- `hdr_check.py`: the HDR gain map, with the camera's JPEG encode step and JPEG writer (synthetic picture).
- `halation_check.py` (with `halation_ref.mts`): the films' halation switch: the JPEG step's module against GR Mod's
  reference, the development step's stash, the parameter screen's rows, with the switch on, off and absent.
- `grain_check.py`: GR Mod's film grain (extra `filmGrain`): the camera's effect dispatcher with Grain Effect on (the official
  calls of Grain Effect off), the development step's stash bits, the JPEG step's module against GR IV's grain model (width 6000).
- `halationall_check.py`: halation for the camera's colour looks (extra `halationAll`): the parameter screen's rows and every
  hook of them, Cancel, the development step's stash (taken / RAW development), the JPEG step's entries against GR Mod's reference.
- `addmap.py`: adds the addresses of new GR III source files to the port maps (2.10 -> 2.20 -> 2.21).
- `menu_check.py`: added still-menu lines and the wide menus (menu-lines.ts) with soft focus as their first line, with
  the camera's own menu builder, OK, line drawing and list code; `build_pictures.mts` makes the builds with End
  Screen pictures and films it is also run on.
- `settings_survey.py`: the free bytes of the user-settings record (menu-lines.ts, GR3X_FREE_SETTING_BYTES), from the
  camera's own merge and Save-to-U code run in the emulator, in all three releases.
- `movieexp_check.py`: exposure modes for movies (movieexp.ts): the camera's exposure-mode function, ISO-auto choices and
  capture-settings rule, the Tv step's bulb decision, the three dial handlers and the ISO button (queued events), the
  shooting screen's layout, the texts' "movie" argument, and the auto exposure's AeSwitchDial for a movie.
- `afdist_check.py`: the focus distance while autofocusing (`afDistance`): the seven changed words, the stubs and GR IV's
  module (compiled with GR III's offsets by `afdist/gen.py`) with the camera's scale and focus-frame functions and its
  own view code (factory, text view, scale constructor and destructor); metres or feet.
- `switches_check.py`: the switches of the second batch, each a line of the still menu through menu-lines.ts: Constant Light
  (`lamp`: the lamp on LED objects made by the camera's own constructors, the self-timer's and AF assist's real on / off,
  shutdown), the HDR gain map's On / Off (`hdr`: the encode wrapper's switch) and the matte's brightness (`shade`); the
  still menu, the lists and the titles in 21 languages with the camera's own menu code.
- `adjslots_check.py`: more ADJ lever slots (`adjSlots` 6..8), with the camera's own AdjModeController (constructor, strip,
  can-be-used, touchable icons, taps, next / previous / first slot, the slot last used) and SubMenuController / list code
  (ADJ Mode Setting's N lines, OK, the lists of slots 6..N), against the official image; the settings guard; PNG pictures of
  the strip as the controller lays it out. `adjslots/` holds the module's GR III source and its `gen.py`.
