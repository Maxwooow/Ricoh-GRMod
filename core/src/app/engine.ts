/**
 * One object that the UI (through a worker) talks to: it holds the user's official firmware file
 * and offers everything the app does with it. Pure TypeScript, no platform APIs.
 */
import {
  CONTENT_AREA,
  FRAME_SIZE,
  Firmware,
  FirmwareError,
  LANGS,
  countChangedBytes,
  equalRange,
  listResources,
  sectionsOf,
  buildGrown,
  sha256Hex,
} from '../fw';
import * as Gr4Program111 from '../fw';
import * as Gr4Program120 from '../fw/gr4v120';
import * as Gr4Program121 from '../fw/gr4v121';
import type { FramingGuides } from '../fw/gr4v120/aspect/framing';
import { framingProblem, framingValues } from '../fw/gr4v120/aspect/framing';
import type { BuildResult, BuiltRatio, ClarityChange, ClarityEdit, ExtensionFeatures, ExtraSlotSpec, LookLayout, ShutdownPictureSpec, SoftFocusLevel, SoftFocusStrength, FactoryEntry, LangCode, Layout, NameValidation, Range, RatioSpec, SlotEdit, SlotId as NativeSlotId } from '../fw';
import { convertCube, convertXmp, hueCopy0, hueFromQ10, HUE_BLOCK_BYTES, quantizeSlot } from '../color';
import type { SlotParams } from '../color';
import { JpegError, checkShutdownJpeg, decodeBaselineJpeg, encodeExactJpeg, inspectJpeg } from '../jpeg';
import type { Sampling } from '../jpeg';
import { MODEL_INFO, rotationScript } from '../wallpaper';
import { requireGr3xPort } from '../fw/gr3x/profile';
import * as Gr3Program210 from '../fw/gr3x/program';
import * as Gr3Program220 from '../fw/gr3x170/program';
import * as Gr3Program221 from '../fw/gr3x171/program';
import { planGr3xRatio } from '../fw/gr3x/geometry';
import { GR3X_MAX_CUSTOM_RATIOS, GR3X_T4_MENU, gr3xCustoms, planGr3xMenu } from '../fw/gr3x/geometry';
import type { Gr3xMenuRatio } from '../fw/gr3x/geometry';
import { readGr3xBuildRecipe } from '../fw/gr3x/ratio-recipe';
import { isGr3xFactoryLayout, validateGr3xLookLayout } from '../fw/gr3x/look-layout';
import type { Gr3xLookLayout } from '../fw/gr3x/look-layout';
import { normalizeGr3xExtras } from '../fw/gr3x/extras';
import type { Gr3xExtras } from '../fw/gr3x/extras';
import { encodeGr3xPicture } from '../fw/gr3x/shutdown';
import type { Gr3xPictureSpec } from '../fw/gr3x/shutdown';
import { GR3X_FILM_IDS, GR3X_FILM_NAMES, GR3X_LOOK_CHARS, validateGr3xLookName } from '../fw/gr3x/look-resources';
import type { Gr3xLookOptions } from '../fw/gr3x/image-control';
import { GR3X_MAX_FILMS } from '../fw/gr3x/image-control';
import { convertGr3xCube, convertGr3xXmp } from '../color/gr3x-import';
import type { CameraModel } from '../wallpaper';

export const SHUTDOWN_W = 720;
export const SHUTDOWN_H = 480;
/** App identities include IIIx additions; GR IV's native patch API stays CY/CG. */
export type SlotId = NativeSlotId | typeof GR3X_FILM_IDS[number];

export interface SlotInfoView {
  id: SlotId;
  defaultName: string;
  /** Official icon, 40x40 RGBA. */
  icon: Uint8Array;
  names: Record<LangCode, { text: string; capacity: number }>;
}

export interface ShutdownResource {
  size: number;
  sampling: Sampling;
  /** The factory image itself (for "restore"). */
  data: Uint8Array;
}

export interface FirmwareInfo {
  family: 'gr4' | 'gr3x';
  filename: string;
  models: CameraModel[];
  factoryRatios: string[];
  /** `menuPictures`: power-off pictures chosen in the camera's menu (End Screen submenu on both; GR III builds of round 5 had a Setup line after End Screen). */
  capabilities: { build: boolean; presets: boolean; wallpaper: boolean; factoryEntry: boolean; menuPictures: boolean;
    /** The Image Control menu order and hidden looks (GR IV; GR III 2.10 from round 8). */
    lookLayout?: boolean };
  features: { softFocus: 'clarity' | 'adj'; dateStamp: boolean; monoUnlock: boolean;
    /** Optional brighter rear LCD Auto curves (GR IV). */
    brightAuto?: boolean;
    /** Direct Flash, a fifth Flash Mode (GR IV; GR III / IIIx have the GF-2 mode of their own). */
    directFlash?: boolean;
    /** The most ADJ lever slots a build can have (GR IV, GR III / IIIx: 8; absent: the camera's five only). */
    maxAdjSlots?: number;
    /** An HDR gain map in the JPEGs, switched in the camera's still menu (GR IV). */
    hdrGainMap?: boolean;
    /** 0.8.11: exposure preview as a camera setting, and soft focus's still-menu line (GR IV 1.20). */
    exposurePreview?: boolean;
    /** The battery icon can show the charge in steps of 10 % (GR IV 1.11 / 1.20 / 1.21, `BuildOptions.batteryPercent`). */
    batteryPercent?: boolean;
    /** Which lines the camera's 3x3 and 4x4 grids draw can be chosen (GR IV 1.11 / 1.20 / 1.21, `BuildOptions.customGrid`). */
    customGrid?: boolean;
    /** Live view of the added ratios can show the whole frame, the part outside darkened (GR IV 1.11 / 1.20 / 1.21; GR III / IIIx after round 10, `BuildOptions.ratioShade`). */
    ratioShade?: boolean;
    /**
     * GR IV 1.20 / 1.21 (test 084): the shade comes with every added ratio and how dark it is (black, 75 %, 50 %,
     * 25 %, none) is chosen in the camera menu; `BuildOptions.ratioShade` and `ratioShadeTone` do not apply.
     */
    shadeMenu?: boolean;
    /** GR IV 1.20 / 1.21 (test 084): the custom grids are values of their own in the camera's Grid Style list, next to its 3x3 and 4x4. */
    gridMenu?: boolean;
    /** GR IV 1.20 / 1.21: framing guides (frame lines, grids, marks, own colours) in place of the custom grid lines (`BuildOptions.framing`). */
    framing?: boolean;
    /** A learned Auto for Shadow Correction (GR IV 1.11, 1.20 and 1.21; see `aspect/shadowml.ts`). */
    shadowLearn?: boolean;
    /** GR Mod's film grain in place of the camera's Grain Effect (GR IV 1.20 and 1.21, `gr4v120/aspect/grain.ts`; GR III / IIIx round 10, the black-and-white looks' Grain Effect, `gr3x/grain.ts`). */
    filmGrain?: boolean;
    /** Pre-flash (TTL) metering for a GF-2 class flash in the two red-eye flash modes (GR IV 1.20 and 1.21; see `gr4v120/aspect/flttl.ts`). */
    flashTtl?: boolean;
    /** Movie AF driven by the phase data (GR IV 1.20 and 1.21; see `gr4v120/aspect/videoaf.ts`). */
    videoAf?: boolean;
    /** Dim-light AF: the contrast AF's detector and frame rate as tested on the camera (GR IIIx 1.60 / 1.70 / 1.71, GR III 2.10 / 2.20 / 2.21; see `gr3x/dimaf.ts`). */
    dimLightAf?: boolean;
    /** A learned auto white balance for the three Auto modes (GR IV 1.20 and 1.21; see `gr4v120/aspect/awb2.ts`). */
    awbLearn?: boolean;
    /** Movies in the exposure mode of the mode dial (GR IV 1.20 and 1.21, see `gr4v120/aspect/movieexp.ts`; GR III / IIIx after round 10, experimental, see `gr3x/movieexp.ts`). */
    movieExposure?: boolean;
    /** Constant Light can be added: the front lamp kept lit, switched in the still menu, on the ADJ lever and by an Fn function (GR IV 1.20 / 1.21, `BuildOptions.constantLight`). */
    constantLight?: boolean;
    /** Sensor Shift can be added: the picture moved and turned by hand with the shake reduction unit (GR IV 1.20 / 1.21; see `gr4v120/aspect/shift.ts`). */
    sensorShift?: boolean;
    /** 4K movies can be added: Frame Rate / Resolution in the movie menu (GR IV 1.20 / 1.21; see `gr4v120/aspect/movie4k.ts`). */
    movie4k?: boolean;
    /** Sensor-shift shake reduction for movies can be added: Movie SR with Off / Sensor Shift / Electronic (GR IV 1.20 / 1.21; see `gr4v120/aspect/moviesr.ts`). */
    movieSr?: boolean;
    /** Distances can be shown in feet: Snap Focus Distance and the manual focus scale (GR IV 1.20 / 1.21; see `gr4v120/aspect/units.ts`). */
    distanceFeet?: boolean;
    /** Soft focus can also be a line of the still menu (GR III / IIIx; on GR IV 1.20 / 1.21 it comes with `adjSoftFocus`; see `gr3x/menu-lines.ts`). */
    softFocusMenu?: boolean;
    /** White balance per look: every look remembers its own still white balance (GR IV 1.20 and 1.21, with added slots; see `gr4v120/aspect/slots.ts`; GR III / IIIx with films, see `gr3x/wbperlook.ts`). */
    wbPerLook?: boolean;
    /** The two Custom entries can go before the films in the still Image Control lists (GR III / IIIx with films; see `gr3x/custom-position.ts`). */
    customsBeforeFilms?: boolean;
    /** The Image Control lists' order and hidden looks can be kept in the camera (GR III / IIIx with films; see `gr3x/native/films.c`). */
    liveLayout?: boolean;
    /** A screen of the still menu can order the Image Control lists and show / hide their looks (GR III / IIIx; see `gr3x/look-menu.ts`). */
    lookMenu?: boolean;
    /** Halation for every look: every look, factory or added, has the Halation row and the effect (GR IV 1.20 and 1.21, with added slots; see `gr4v120/aspect/halation-all.ts`;
     * GR III / IIIx round 10 with films: the films and the camera's colour looks, see `gr3x/halation-all.ts`). */
    halationAll?: boolean;
    /** Halation as one switch for the films: on, every film with GR Mod 0.9's halation; off, none (GR III / IIIx round 10; see `gr3x/halation-switch.ts`). */
    halationSwitch?: boolean;
    /** Subject recognition for photo AF can be added (GR IV 1.20 / 1.21; see `gr4v120/aspect/subjectaf.ts`). */
    subjectAf?: boolean;
    /** The mode dial's lock button can protect the picture in single-picture playback (GR IV 1.20 / 1.21; see `gr4v120/aspect/lockprotect.ts`). */
    lockProtect?: boolean;
    /** The focus distance can be shown while autofocusing (GR IV 1.20 / 1.21, see `gr4v120/aspect/afdist.ts`; GR III / IIIx round 10, see `gr3x/afdist.ts`). */
    afDistance?: boolean;
    /** Handheld Night can be added (GR IV 1.20 / 1.21; see `gr4v120/aspect/handnight.ts`). */
    handheldNight?: boolean;
    /** The interface theme can be Modern (GR IV 1.20 / 1.21; see `gr4v120/aspect/uiskin/`). */
    modernTheme?: boolean;
    /** BT.2100 HLG Photo can be added as a dedicated Image Control slot (GR IV 1.11 / 1.20 / 1.21; see `aspect/hlg.ts`). */
    hlgPhoto?: boolean;
    /** GR III / IIIx: the most films a build can have (9; 20 on GR III 2.10, where
     * the number is chosen with BuildOptions.filmCount and Halation is set in the camera). */
    maxFilms?: number };
  version: string;
  sha256: string;
  /**
   * GR IV: the Image Control looks of this firmware (11..30 on 1.11; 1.20 adds 31 Pictorialist,
   * offered on no model, and 32 Solarized, the Monochrome's), the style number of the first added
   * slot (34 on 1.11, 38 on 1.20) and the looks only the GR IV Monochrome shows.
   */
  looks?: { factory: number[]; extraFirst: number; monoOnly: number[] };
  slots: SlotInfoView[];
  tiles: { film: Uint8Array; plain: Uint8Array };
  contentArea: typeof CONTENT_AREA;
  /** Characters usable in names, per language. */
  allowed: Record<LangCode, string>;
  shutdown: Partial<Record<CameraModel, ShutdownResource>>;
  /** Card files that open the camera's factory menu, as found in this firmware. */
  factoryEntry: FactoryEntry;
}

export interface PresetResult {
  kind: 'xmp' | 'cube';
  title: string;
  /** CIE76 mean / p95 on the fixed reporting colours (see `Conversion`). */
  meanDE: number;
  p95DE: number;
  /** The same as CIEDE2000. */
  meanDE2000?: number;
  p95DE2000?: number;
  warnings: string[];
  unsupported: string[];
  params: SlotParams;
  matrixQ13: Int16Array;
  curves: [Uint16Array, Uint16Array, Uint16Array];
  /** The post-curve ("second") matrix in Q9, rows summing to 512. */
  postQ9?: Int16Array;
  /** Converted with `hue` and kept: the added slot's own hue sectors (copy 0, Q10, 12 x 9). */
  hueQ10?: number[];
}

export interface SlotRequest {
  slot: SlotId;
  preset?: { matrixQ13: ArrayLike<number>; curves: [ArrayLike<number>, ArrayLike<number>, ArrayLike<number>]; postQ9?: ArrayLike<number> };
  icon?: Uint8Array;
  names?: Partial<Record<LangCode, string>>;
  /** Halation. GR IV (0.8.2): on or off for Cinema Yellow / Green with a preset (its Toning becomes
   * the Halation row). GR III / IIIx legacy builds (no film count): level fixed in the build (0 off,
   * 1 weak, 2 strong); with a film count every film has it, set in the camera. */
  halation?: boolean | 0 | 1 | 2;
}

/** Soft focus on one negative clarity setting: its row of the clarity table gets the gains of `strength`. */
export interface SoftFocusRequest {
  level: SoftFocusLevel;
  strength: SoftFocusStrength;
}

export type FirmwareBuild = Omit<BuildResult, 'decoded'>;

/** What adding a ratio would give, for the UI; `problem` is set (and the rest absent) when it cannot be added. */
export interface RatioPreview {
  status?: 'planning-only';
  screenActual?: string;
  problem?: 'bad-ratio' | 'ratio-factory' | 'ratio-portrait' | 'ratio-too-extreme' | 'ratio-quick-view' | 'ratio-metering' | 'ratio-conflict' | 'ratio-duplicate';
  /** The ratio the pixel grid really gives, reduced (e.g. `30:11` for 65:24). */
  actual?: string;
  /** Relative difference between the actual and the requested ratio, in percent. */
  errorPercent?: number;
  /** Crop of the 720x480 screen image: also the shape of the live-view frame. */
  screen?: { left: number; top: number; width: number; height: number };
  /** JPEG sizes L, M, S, XS on a GR IV without crop. */
  sizes?: [number, number][];
  /** 60x40 RGBA menu icon. */
  icon?: Uint8Array;
  /** The ratio as written on the icon; also the default menu name. */
  label?: string;
  /** With `ratio-quick-view`: the closest ratios that do work, wider first (at most two). */
  nearest?: string[];
}

/** What a firmware file found on a card (or in a backup) is, compared with the official one. */
export interface FirmwareSummary {
  /** Rear LCD Auto curve; absent/false keeps stock, true selects bright. */
  brightAuto?: boolean | 'bright' | 'balanced';
  sha256: string;
  /** `official`: the unmodified file; `modified`: a valid container of the open firmware's release with changes; `unknown`: anything else. */
  kind: 'official' | 'modified' | 'unknown';
  /** Bytes of the decoded payload that differ from the official one. */
  changedBytes: number;
  /**
   * True for the official file, and for a modified file that passes the complete self-check
   * against it with every difference inside the parts this program edits. Only such a file is
   * offered for writing back to a card.
   */
  verified: boolean;
  slots: {
    id: SlotId;
    names: Record<LangCode, string>;
    /** 40x40 RGBA. */
    icon: Uint8Array;
    colorChanged: boolean;
    nameChanged: boolean;
    iconChanged: boolean;
  }[];
  /** Aspect ratios this file adds to the camera (empty when none, or when they cannot be read). */
  ratios: BuiltRatio[];
  /** Clarity settings whose row of the clarity table differs from the official one (soft focus of GR Mod 0.4.x). */
  softFocus: ClarityChange[];
  /** True when the file adds soft focus to the ADJ lever (GR Mod 0.5 and later). */
  adjSoftFocus: boolean;
  /** True when the file adds the date imprint (with its camera-menu entry). */
  dateStamp: boolean;
  /** True when the file unlocks the six looks of the GR IV Monochrome. */
  monoUnlock: boolean;
  /** Image Control slots the file adds (empty when none, or when they cannot be read). */
  extraSlots: { name: string; icon: Uint8Array }[];
  /** Power-off pictures chosen in the camera's End Screen menu (absent when none, or when they cannot be read). */
  shutdownPictures?: ShutdownPictureSpec[];
  /** Image Control menu order and hidden looks (0.8.4), as recorded in the file. */
  lookLayout?: LookLayout;
  /** True when the file adds Direct Flash, a fifth Flash Mode (0.8.4). */
  directFlash?: boolean;
  /** True when the file writes an HDR gain map into the JPEGs (0.8.6 test builds). */
  hdrGainMap?: boolean;
  /** True when the file has exposure preview as a camera setting (0.8.11). */
  exposurePreview?: boolean;
  /** True when the file has the learned Auto for Shadow Correction. */
  shadowLearn?: boolean;
  /** True when the file has GR Mod's film grain in place of the camera's Grain Effect. */
  filmGrain?: boolean;
  /** True when the file has pre-flash (TTL) metering for a GF-2 class flash. */
  flashTtl?: boolean;
  /** True when the file has movie AF driven by the phase data. */
  videoAf?: boolean;
  /** True when the file has the dim-light AF (GR III / IIIx). */
  dimLightAf?: boolean;
  /** True when the file has the learned auto white balance. */
  awbLearn?: boolean;
  /** True when the file records movies in the exposure mode of the mode dial. */
  movieExposure?: boolean;
  /** True when the file has Constant Light (the front lamp kept lit). */
  constantLight?: boolean;
  /** True when the file has Sensor Shift. */
  sensorShift?: boolean;
  /** True when the file records 4K movies (Frame Rate / Resolution in the movie menu). */
  movie4k?: boolean;
  /** True when the file has the sensor-shift shake reduction for movies. */
  movieSr?: boolean;
  /** True when the file shows distances in feet. */
  distanceFeet?: boolean;
  /** True when soft focus is also a line of the still menu (GR III / IIIx). */
  softFocusMenu?: boolean;
  /** True when every look of the file remembers its own still white balance. */
  wbPerLook?: boolean;
  /** True when the file shows the two Custom entries before the films (GR III / IIIx). */
  customsBeforeFilms?: boolean;
  /** True when the file keeps the Image Control lists' order in the camera (GR III / IIIx). */
  liveLayout?: boolean;
  /** True when the file has the order's screen in the still menu (GR III / IIIx). */
  lookMenu?: boolean;
  /** True when every look of the file has halation. */
  halationAll?: boolean;
  /** GR III / IIIx: the films' halation switch the file was built with (true 0.9 halation, false none). */
  halationSwitch?: boolean;
  /** True when the file has subject recognition for photo AF. */
  subjectAf?: boolean;
  /** True when the file's lock button protects the picture in single-picture playback. */
  lockProtect?: boolean;
  /** True when the file shows the focus distance while autofocusing. */
  afDistance?: boolean;
  /** True when the file has Handheld Night. */
  handheldNight?: boolean;
  /** 'modern' when the file has the Modern interface theme. */
  theme?: 'modern';
  /** True when the file adds the dedicated BT.2100 HLG Photo Image Control slot. */
  hlgPhoto?: boolean;
  /** ADJ lever slots (6..8) when the file has more than the camera's five. */
  adjSlots?: number;
  /** True when the file's battery icon shows the charge in steps of 10 %. */
  batteryPercent?: boolean;
  /** The file's grid lines, when they are not the camera's own. */
  customGrid?: Gr4Program111.aspect.CustomGrid;
  /** The file's framing guides. */
  framing?: FramingGuides;
  /** True when live view of the file's added ratios shows the whole frame with the part outside darkened. */
  ratioShade?: boolean;
  /** The shade's tone when it is not 'dark'. */
  ratioShadeTone?: Gr4Program111.aspect.ShadeTone;
  /** True when the matte's brightness is a line of the still menu (GR III / IIIx). */
  shadeMenu?: boolean;
}

/** Additions besides the slots and the ratios. */
export interface BuildOptions {
  /** Rear LCD Auto curve; absent/false keeps stock, true selects bright. */
  brightAuto?: boolean | 'bright' | 'balanced';
  /** Put soft focus (off / weak / medium / strong) on the ADJ lever. */
  adjSoftFocus?: boolean;
  /** Date imprint on the JPEG, switched in the camera's menu. */
  dateStamp?: boolean;
  /** The six black-and-white looks of the GR IV Monochrome. */
  monoUnlock?: boolean;
  /** Added Image Control slots (1 to 20), after the factory ones. */
  extraSlots?: ExtraSlotSpec[];
  /** Image Control menu order and hidden looks (factory ids 11..30 plus added styles 34..;
   * GR III: the camera's 11..22 plus films 64..). */
  lookLayout?: LookLayout;
  /** GR III / IIIx: 7 or 8 build round 7's or round 8's files (camera-tested T7, T8) instead of round 9's (the default). */
  gr3Round?: 7 | 8 | 9 | 10;
  /** Power-off pictures (1 to 8) chosen in the camera's End Screen menu; see `encodeShutdownPicture`. */
  shutdownPictures?: ShutdownPictureSpec[];
  /** Direct Flash, a fifth Flash Mode (0.8.4); its guide number is chosen in the camera. */
  directFlash?: boolean;
  /** An HDR gain map in every JPEG (0.8.6 test builds, see `aspect/hdrgain.ts`). */
  hdrGainMap?: boolean;
  /** ADJ lever slots: 5 (the camera's, default) to 8; set in the camera (Customize Settings). GR IV only. */
  adjSlots?: number;
  /**
   * The settings guard and what comes with it from 0.8.2 (see `aspect/guard.ts`); default true.
   * False only to build files as GR Mod 0.8.1 and earlier did (regression tests).
   */
  guard?: boolean;
  /** Test builds only: a fixed setting byte (1 short, 3 long style) instead of the camera menu. */
  dateStampFixed?: number;
  /** Test builds only: print the encoder configuration on the 720x480 picture. */
  dateStampDiag?: boolean;
  /** Test builds only (GR IV 1.20, with the date imprint): print the picture's look word and the halation module's status. */
  halationDiag?: boolean;
  /** Test builds: the HDR gain map's diagnostics segment (APP15 "GRMODHDR") in every JPEG. */
  hdrDiag?: boolean;
  /** Test builds only (GR IV 1.20): exposure preview always off (issue #17). */
  exposurePreviewOff?: boolean;
  /** Test builds only (GR IV 1.20 / 1.21, with flashTtl): the flash TTL module writes its record of each shot to the card. */
  flashTtlFiles?: boolean;
  /**
   * GR IV 1.11 / 1.20 / 1.21 (`features.batteryPercent`): the battery icon shows the charge in steps of 10 % (a
   * number inside the battery) instead of the bars (see `aspect/battery.ts`).
   */
  batteryPercent?: boolean;
  /** Test builds only: the battery percentage shows "?" (no usable report) and "!" (disagrees with the bars) instead of the camera's icon. */
  batteryDiag?: boolean;
  /** Tests only (GR IV 1.20 / 1.21): added ratios without the shade, the plain build the shade's emulator check compares with. */
  shadeOff?: boolean;
  /**
   * GR IV 1.11 / 1.20 / 1.21 (`features.customGrid`): which lines the camera's 3x3 and 4x4 grid styles draw, eight
   * each, on or off (see `aspect/grid.ts`; the 3x3 style may also have centre lines and diagonals).
   * The camera's own grids leave it out.
   */
  customGrid?: Gr4Program111.aspect.CustomGrid;
  /**
   * GR IV 1.20 / 1.21 (`features.framing`): framing guides in place of the camera's 3x3 and 4x4 grid styles, as two
   * presets of elements in colours of a palette (see `gr4v120/aspect/framing.ts`). Not with `customGrid`. Guides
   * whose presets both draw what the camera's own styles draw are left out.
   */
  framing?: FramingGuides;
  /**
   * GR IV 1.11 / 1.20 / 1.21 and GR III / IIIx after round 10 (`features.ratioShade`): live view of the added ratios shows the whole 3:2 frame with
   * the part outside the ratio darkened, instead of the photo area only (see `aspect/shade.ts`, `gr3x/matte.ts`).
   * Photos are the same either way. Needs at least one added ratio; without one it is left out.
   */
  ratioShade?: boolean;
  /** How dark the shade is: 'dark' (black at 50 %, the default) or 'light' (grey at 25 %). */
  ratioShadeTone?: Gr4Program111.aspect.ShadeTone;
  /** GR III / IIIx (extras' shadeMenu, gr3x/matte.ts): the matte's brightness chosen in the camera, a line of the still menu (needs ratioShade). */
  shadeMenu?: boolean;
  /**
   * 0.8.11 (GR IV 1.20, `features.exposurePreview`): exposure preview as a camera setting (On / Off
   * with Direct Flash / Always Off; still menu and ADJ lever). A 1.20 build with soft focus on the ADJ
   * lever also gets soft focus's still-menu line.
   */
  exposurePreview?: boolean;
  /**
   * A learned Auto for Shadow Correction (GR IV 1.11, 1.20 and 1.21, `features.shadowLearn`): Shadow
   * Correction Auto estimates the lift from the scene instead of the camera's own rule, which comes
   * out as no correction on real photos. The fixed levels are unchanged. Off unless asked for.
   */
  shadowLearn?: boolean;
  /**
   * GR Mod's film grain in place of the camera's Grain Effect (GR IV 1.20 and 1.21, `features.filmGrain`):
   * with Grain Effect on, a luminance-only grain of several sizes, strongest in the midtones, its
   * strength set per picture; the camera's Strength and Size are not used. Off unless asked for.
   * GR III / IIIx (round 10 builds, `gr3x/grain.ts`): the camera has Grain Effect (Off / 1 / 2 / 3) on its four
   * black-and-white looks only; with it on there, this grain instead of the camera's (1 / 2 / 3 alike).
   */
  filmGrain?: boolean;
  /**
   * Pre-flash (TTL) metering for a GF-2 class flash (GR IV 1.20 and 1.21, `features.flashTtl`): in the two
   * flash modes with red-eye reduction, the live view frame that catches the pre-emission sets the
   * main flash's output in place of the focus distance; when that frame is not usable the camera's own
   * output stays. The other flash modes are not touched. Off unless asked for.
   */
  flashTtl?: boolean;
  /**
   * Movie AF driven by the phase data (GR IV 1.20 and 1.21, `features.videoAf`): while a movie is recorded the
   * focus is kept by steps straight to where the sensor's phase data says, at the lens's ordinary speed, and the
   * camera's own contrast searches are refused while that data is usable; where it says nothing the camera's own
   * search runs as before. The focus area while recording (no touch) is the middle frame. Off unless asked for.
   * With `movie4k` a 4K movie has the phase data too (`gr4v120/aspect/movie4kaf.ts`); with `movieSr` Movie SR has no
   * Electronic (its margin cuts the AF's phase data). The app adds the three together (Video Recording Enhancements).
   */
  videoAf?: boolean;
  /**
   * Dim-light AF (GR III / IIIx, `features.dimLightAf`): nineteen words of the contrast AF's peak detector
   * and its frame rate, as tested on the camera (`gr3x/dimaf.ts`): a milder margin, a lower rise floor, a
   * shorter rising run, and 49 instead of 29 fps where the light is low. Bright light keeps the camera's own
   * rates. Off unless asked for.
   */
  dimLightAf?: boolean;
  /**
   * A learned auto white balance (GR IV 1.20 and 1.21, `features.awbLearn`): in Auto, Warmth Priority and White Priority
   * the illuminant is estimated by a model trained on public data sets with measured illuminants; live view and the
   * picture share one estimate, so the picture has the white balance the screen showed. The modes differ only in how much
   * of a warm light's colour is left. Pictures taken with the flash, and the preset and manual modes, keep the camera's own
   * result. Off unless asked for.
   */
  awbLearn?: boolean;
  /**
   * Exposure modes for movies (GR IV 1.20 and 1.21, `features.movieExposure`): movies are recorded in the exposure mode
   * of the mode dial (P, Av, Tv, M, the user modes) with the still mode's ISO setting, instead of always in P with ISO
   * auto; the movie screen shows shutter speed, aperture and ISO, and the dials and the ISO button work as for stills.
   * In M the shutter speed stops at the slowest one the frame rate allows; M with B / T set for stills records in P.
   * There is no camera menu for it. Off unless asked for. GR III / IIIx (after round 10, `gr3x/movieexp.ts`): the same,
   * experimental until tested on a camera; there the front dial does nothing in P for a movie (no program shift).
   */
  movieExposure?: boolean;
  /**
   * Constant Light (GR IV 1.20 and 1.21, `features.constantLight`): the lamp on the front of
   * the camera kept lit, switched by a line of the still menu, an ADJ lever function and an Fn function
   * (`gr4v120/aspect/lamp.ts`). Off when the camera starts and when it shuts down.
   */
  constantLight?: boolean;
  /**
   * Sensor Shift (GR IV 1.20 and 1.21, `features.sensorShift`): the picture moved (four-way controller) and turned (dials)
   * by hand with the shake reduction unit, on the shooting screen; started by an ADJ lever function, an Fn function of the
   * Fn button or the Movie button pressed and held (`gr4v120/aspect/shift.ts`). Shake reduction is off while the sensor is
   * away from the centre. Back at the centre when the camera starts.
   */
  sensorShift?: boolean;
  /**
   * 4K movies (GR IV 1.20 and 1.21, `features.movie4k`): the movie menu's Frame Rate becomes Frame Rate / Resolution, with
   * FHD / 4K; 4K (3840 x 2160, a 1.35x crop of the FHD picture) is recorded at 30p and 24p (`gr4v120/aspect/movie4k.ts`).
   */
  movie4k?: boolean;
  /**
   * Shake reduction for movies by sensor shift (GR IV 1.20 and 1.21, `features.movieSr`): Movie SR offers Off, Sensor Shift
   * (the shake reduction unit, the whole picture) and Electronic (the camera's own, cropped); Off no longer crops
   * (`gr4v120/aspect/moviesr.ts`). With `videoAf` in the build: Off and Sensor Shift only.
   */
  movieSr?: boolean;
  /**
   * Distances in feet (GR IV 1.20 and 1.21, `features.distanceFeet`): Snap Focus Distance (1ft .. 16ft) and the manual
   * focus scale (feet and inches) instead of metres and centimetres (`gr4v120/aspect/units.ts`). Metres unless asked for.
   */
  distanceFeet?: boolean;
  /**
   * Soft focus in the still menu (GR III / IIIx, needs `adjSoftFocus`): a line "Soft Focus" after Image Control with
   * Off / Low / Medium / High, the same setting as the ADJ lever's (`gr3x/menu-lines.ts`). On GR IV 1.20 / 1.21 the line
   * comes with `adjSoftFocus`.
   */
  softFocusMenu?: boolean;
  /**
   * White balance per look (GR IV 1.20 and 1.21 with at least one added slot, GR III / IIIx with at least one
   * film; `features.wbPerLook`; on GR III / IIIx Custom 1 and Custom 2 keep their own too): every look,
   * factory or added, remembers its own still white balance (the WB mode, the G-M and B-A shift of each mode, the
   * colour temperature) and gets it back when it is chosen again, also after power-off. A look not used before starts
   * from the current white balance. The custom WB captures stay shared; movie white balance is not changed. Off unless
   * asked for.
   */
  wbPerLook?: boolean;
  /** GR III / IIIx with films (`features.customsBeforeFilms`): the two Custom entries of the still Image Control
   * lists (menu and strip) right before the first film shown, instead of after the films. */
  customsBeforeFilms?: boolean;
  /** GR III / IIIx with films (`features.liveLayout`): the Image Control lists' order and hidden looks (and
   * the Custom entries' place) kept in the camera, HTData record 15, starting from this build's. */
  liveLayout?: boolean;
  /** GR III / IIIx (`features.lookMenu`, needs `liveLayout`): a line "Image Control Order" at the end of the still
   * menu opens a screen of the layout's entries, shown ones, a "--- Hidden ---" line, then the hidden ones: OK takes or
   * puts down the entry under the cursor, up / down move it (below the line hides it), left or MENU goes back. Not with
   * the date imprint or End Screen pictures. */
  lookMenu?: boolean;
  /**
   * Halation for every look (GR IV 1.20 and 1.21, `features.halationAll`; needs at least one added slot): every look,
   * the camera's own and the added ones, has the Halation row on its parameter screens (Off / On, Fn for strength and
   * colour; black-and-white looks always take the white glow) and the halation of the JPEG pictures. The added slots'
   * own `halation` and `cinemaHalation` are not used then. Off unless asked for.
   * GR III / IIIx (round 10 builds with films, `gr3x/halation-all.ts`): the films as with `halationSwitch` true, and the
   * camera's colour looks (not the black-and-white ones or HDR Tone) with the films' Halation and Colour rows, in shooting
   * only (not in RAW development); their setting is one per look, kept in the camera's settings.
   */
  halationAll?: boolean;
  /**
   * Halation as one switch for the films (GR III / IIIx round 10 builds with films, `features.halationSwitch`;
   * `gr3x/halation-switch.ts`): true, every film has the Halation and Colour rows and GR Mod 0.9's halation (white's
   * Weak / Medium a diffusion filter, Strong a lower glow; black-and-white films always white); false, the firmware
   * has no halation at all. The camera's own looks never have it. Absent: the films as before (0.8.2 halation).
   */
  halationSwitch?: boolean;
  /**
   * Subject recognition for photo AF (GR IV 1.20 and 1.21, `features.subjectAf`): at half-press a small network on the
   * camera finds the subject in the live view and the AF area is put there; the camera's own face / eye detection, manual
   * points and movies come first, and focusing is the camera's own AF (`gr4v120/aspect/subjectaf.ts`). Off unless asked for.
   */
  subjectAf?: boolean;
  /**
   * Lock button protects (GR IV 1.20 and 1.21, `features.lockProtect`): in single-picture playback a press of the mode
   * dial's lock button sets Protect for the displayed picture, a press on a protected picture releases it (what the
   * playback menu's Protect > Single file does); everywhere else the button works as before (`gr4v120/aspect/lockprotect.ts`).
   * Off unless asked for.
   */
  lockProtect?: boolean;
  /**
   * Focus distance display (GR IV 1.20 and 1.21, `features.afDistance`): in the autofocus settings that are not
   * Tracking or Continuous AF, while an autofocus is asked for (half-press and the other ways) the camera's manual
   * focus distance scale is shown, and the distance is written as a number under the focus frame ("0.35M", "1.8M",
   * "12M", "INF"; with `distanceFeet` "13.8IN", "5.9FT", "41FT"); manual focus and Snap are as before
   * (`gr4v120/aspect/afdist.ts`). Off unless asked for. GR III 2.10 / 2.20 / 2.21 and IIIx 1.60 / 1.70 / 1.71 as well
   * (`gr3x/afdist.ts`).
   */
  afDistance?: boolean;
  /**
   * Handheld Night (GR IV 1.20 and 1.21, `features.handheldNight`): a line of the still menu; with it on, in the dark one press takes
   * 4 frames, the camera aligns and merges them and keeps only the merged photo (`gr4v120/aspect/handnight.ts`). Off unless asked for.
   */
  handheldNight?: boolean;
  /**
   * Interface theme (GR IV 1.20 and 1.21, `features.modernTheme`): 'original' (default) keeps the camera's interface;
   * 'modern' redraws live view, playback, ADJ, the direct-setting pages and the menus (`gr4v120/aspect/uiskin/`), drawing only:
   * what every page does and where it is touched stay the camera's. Not with more than five ADJ lever slots yet.
   */
  theme?: 'original' | 'modern';
  /**
   * BT.2100 HLG Photo (experimental, GR IV 1.11, 1.20 and 1.21, `features.hlgPhoto`): adds a
   * dedicated `'HLG'` Image Control slot (`aspect/hlg.ts`, counts toward the 20 added slots) while
   * leaving factory HDR Tone untouched, skips HDR gain map on HLG frames. Off unless asked for.
   */
  hlgPhoto?: boolean;
  /** GR III 2.10: the number of films, 1..20 (`features.maxFilms`), each with a Halation
   * line in the camera. Absent: the nine-film T6 build. */
  filmCount?: number;
}

export interface ShutdownImage {
  data: Uint8Array;
  /** Starting JPEG quality the encoder ended up at (low values mean visible loss). */
  quality: number;
  /** Amplitude of the fine grain that had to be added to a too-plain image (0 = none). */
  grain: number;
  /** Blur radius that had to be applied to a too-detailed image (0 = none). */
  soften: number;
  /** What the camera will decode: SHUTDOWN_W x SHUTDOWN_H RGB. */
  preview: Uint8Array;
}

function samplingOf(data: Uint8Array): Sampling {
  const info = inspectJpeg(data);
  const y = info.components[0];
  if (y && y.h === 2 && y.v === 1) return '422';
  if (y && y.h === 2 && y.v === 2) return '420';
  throw new FirmwareError('unexpected-layout', 'unexpected power-off image sampling');
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function withGrain(rgb: Uint8Array, amp: number): Uint8Array {
  const out = new Uint8Array(rgb.length);
  const rnd = mulberry32(0x9e3779b9 ^ amp);
  for (let i = 0; i < rgb.length; i += 3) {
    const n = Math.round((rnd() * 2 - 1) * amp); // same offset on the three channels: luminance grain
    for (let c = 0; c < 3; c++) {
      const v = rgb[i + c] + n;
      out[i + c] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
  return out;
}

function boxBlur(rgb: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const tmp = new Float32Array(rgb.length);
  const out = new Uint8Array(rgb.length);
  const win = 2 * radius + 1;
  for (let y = 0; y < h; y++) {
    for (let c = 0; c < 3; c++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) acc += rgb[(y * w + Math.min(w - 1, Math.max(0, k))) * 3 + c];
      for (let x = 0; x < w; x++) {
        tmp[(y * w + x) * 3 + c] = acc / win;
        acc += rgb[(y * w + Math.min(w - 1, x + radius + 1)) * 3 + c] - rgb[(y * w + Math.max(0, x - radius)) * 3 + c];
      }
    }
  }
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 3; c++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) acc += tmp[(Math.min(h - 1, Math.max(0, k)) * w + x) * 3 + c];
      for (let y = 0; y < h; y++) {
        out[(y * w + x) * 3 + c] = Math.round(acc / win);
        acc += tmp[(Math.min(h - 1, y + radius + 1) * w + x) * 3 + c] - tmp[(Math.max(0, y - radius) * w + x) * 3 + c];
      }
    }
  }
  return out;
}

/**
 * The GR III / IIIx programs, one per release: fw/gr3x (GR IIIx 1.60 / GR III 2.10) and the same program
 * with the targets of 1.70 / 2.20 (fw/gr3x170) and 1.71 / 2.21 (fw/gr3x171), see fw/release.ts. An engine
 * keeps the program of the file it opened and never mixes two.
 */
const GR3_PROGRAMS = [Gr3Program210, Gr3Program220, Gr3Program221] as const;
/** Development: the patch manifest of each GR III / IIIx build (tools/port/compare_builds.mts compares the programs' builds). */
export const gr3BuildManifests = new Map<string, unknown>();
type Gr3Program = typeof GR3_PROGRAMS[number];
async function gr3ProgramOf(raw: Uint8Array): Promise<Gr3Program | null> {
  for (const program of GR3_PROGRAMS) if (await program.gr3ProfileOf(raw)) return program;
  return null;
}

/**
 * The GR IV programs: firmware 1.11 (fw/), its generated port to 1.20 (fw/gr4v120; GR IV Monochrome
 * 1.10 is the same file) and the port of that to 1.21 (fw/gr4v121; Monochrome 1.11 is the same file). Every firmware address lives in one of them; an engine
 * keeps the program of the file it opened (GR III / IIIx engines keep 1.11's, which their own
 * program does not use for anything firmware-specific).
 */
type Gr4Program = typeof Gr4Program111;
// The port has the same API (generated from the same sources); only constant values differ.
const GR4_PROGRAMS: readonly Gr4Program[] = [Gr4Program111, Gr4Program120 as unknown as Gr4Program, Gr4Program121 as unknown as Gr4Program];
async function gr4ProgramOf(raw: Uint8Array): Promise<Gr4Program | null> {
  for (const program of GR4_PROGRAMS) if (raw.length === program.OFFICIAL_SIZE && (await sha256Hex(raw)) === program.OFFICIAL_SHA256) return program;
  return null;
}

export class Engine {
  readonly info: FirmwareInfo;
  private readonly raw: Uint8Array;
  private readonly decoded: Uint8Array;
  private readonly mStdQ13: Int16Array;
  private readonly layout: Layout | null;
  private editable: Range[] | null = null;
  private monoWords: { offset: number; bytes: Uint8Array }[] | null = null;
  private gr3xCandidates = new Map<string, Promise<FirmwareBuild>>();
  /** The GR III / IIIx program of the open file (null for GR IV). */
  private readonly gr3: Gr3Program | null;
  /** The GR IV program of the open file (1.11's for GR III / IIIx). */
  private readonly g4: Gr4Program;

  private fixedGr3x(softFocus: readonly SoftFocusRequest[] = [], looks?: Gr3xLookOptions, menu: readonly Gr3xMenuRatio[] = GR3X_T4_MENU, adjSoftFocus = false, dateImprint = false, pictures: readonly Gr3xPictureSpec[] = [], dateMenu: 'list' | 'submenu' = 'submenu', pictureMenu: 'list' | 'submenu' = 'submenu',
    round: { round7?: boolean; round8?: boolean; round9?: boolean; round10?: boolean; lookLayout?: Gr3xLookLayout; dimLightAf?: boolean; wbPerLook?: boolean; customsBeforeFilms?: boolean; liveLayout?: boolean; lookMenu?: boolean; extras?: Gr3xExtras } = {}): Promise<FirmwareBuild> {
    const requests = [...softFocus].sort((a, b) => a.level - b.level);
    const round7 = round.round7 === true, round8 = round7 && round.round8 === true, round9 = round8 && round.round9 === true, round10 = round9 && round.round10 === true, lookLayout = round8 ? round.lookLayout : undefined;
    const dimLightAf = round.dimLightAf === true, wbPerLook = round.wbPerLook === true, customsBeforeFilms = round.customsBeforeFilms === true, liveLayout = round.liveLayout === true, lookMenu = round.lookMenu === true, extras = round10 ? normalizeGr3xExtras(round.extras) : undefined;
    const key = JSON.stringify({ requests, looks, menu, adjSoftFocus, dateImprint, dateMenu, pictureMenu, round7, round8, round9, round10, lookLayout, dimLightAf, wbPerLook, customsBeforeFilms, liveLayout, lookMenu, extras, pictures: pictures.map(p => ({ id: p.id, name: p.name, jpeg: Array.from(p.jpeg) })) });
    let candidate = this.gr3xCandidates.get(key);
    if (candidate) return candidate;
    candidate = this.gr3!.buildGr3xTestFirmware(this.raw, requests, looks, menu, { adjSoftFocus, ...(dateImprint ? { dateImprint, dateMenu } : {}), ...(pictures.length ? { pictures, pictureMenu } : {}), ...(round7 ? { round7 } : {}),
      ...(round8 ? { round8 } : {}), ...(round9 ? { round9 } : {}), ...(round10 ? { round10 } : {}), ...(lookLayout ? { lookLayout } : {}), ...(dimLightAf ? { dimLightAf } : {}), ...(wbPerLook ? { wbPerLook } : {}), ...(customsBeforeFilms ? { customsBeforeFilms } : {}), ...(liveLayout ? { liveLayout } : {}), ...(lookMenu ? { lookMenu } : {}), ...(extras ? { extras } : {}) }).then(r => { const built: FirmwareBuild = {
      file: r.bytes, sha256: r.report.outputSha256, decodedSha256: r.decodedSha256,
      changedFrames: r.changedFrames, changedBytes: r.changedBytes,
      ranges: r.report.ranges, checks: r.report.checks, features: { ...(looks?.monoReplicas ? { monoUnlock: true } : {}), ...(adjSoftFocus ? { adjSoftFocus: true } : {}), ...(dateImprint ? { dateStamp: true } : {}),
        ...(pictures.length ? { shutdown: { pictures: pictures.map((p, k) => ({ id: p.id ?? k + 1, name: p.name, jpeg: p.jpeg })), factory: [] } } : {}),
        ...(lookLayout ? { lookLayout: { order: [...lookLayout.order], hidden: [...lookLayout.hidden] } } : {}), ...(wbPerLook ? { wbPerLook: true } : {}), ...(customsBeforeFilms ? { customsBeforeFilms: true } : {}), ...(liveLayout ? { liveLayout: true } : {}), ...(lookMenu ? { lookMenu: true } : {}),
        ...(extras?.customGrid ? { customGrid: extras.customGrid } : {}), ...(extras?.distanceFeet ? { distanceFeet: true } : {}), ...(extras?.batteryPercent ? { batteryPercent: true } : {}), ...(extras?.shadowLearn ? { shadowLearn: true } : {}),
        ...(extras?.ratioShade ? { ratioShade: true } : {}), ...(extras?.ratioShadeTone ? { ratioShadeTone: extras.ratioShadeTone } : {}), ...(extras?.hdrGainMap ? { hdrGainMap: true } : {}),
        ...(extras?.halationSwitch !== undefined ? { halationSwitch: extras.halationSwitch } : {}), ...(extras?.softFocusMenu ? { softFocusMenu: true } : {}), ...(extras?.movieExposure ? { movieExposure: true } : {}), ...(extras?.afDistance ? { afDistance: true } : {}), ...(extras?.constantLight ? { constantLight: true } : {}), ...(extras?.shadeMenu ? { shadeMenu: true } : {}), ...(extras?.adjSlots ? { adjSlots: extras.adjSlots } : {}), ...(extras?.filmGrain ? { filmGrain: true } : {}), ...(extras?.halationAll ? { halationAll: true } : {}) },
      ratios: gr3xCustoms(r.manifest.menu).map(x => {
        const plan = planGr3xRatio(x.ratio);
        return { id: x.id, name: x.name, ratio: x.ratio, actual: plan.actual, sizes: plan.sizes };
      }),
    };
    // Kept by the build's SHA-256, the last 8 only.
    gr3BuildManifests.set(built.sha256, r.manifest);
    for (const k of [...gr3BuildManifests.keys()].slice(0, -8)) gr3BuildManifests.delete(k);
    return built; });
    this.gr3xCandidates.set(key, candidate);
    return candidate;
  }

  private constructor(raw: Uint8Array, decoded: Uint8Array, info: FirmwareInfo, mStd: Int16Array, layout: Layout | null, gr3: Gr3Program | null = null, g4: Gr4Program = Gr4Program111) {
    this.gr3 = gr3;
    this.g4 = g4;
    this.raw = raw;
    this.decoded = decoded;
    this.info = info;
    this.mStdQ13 = mStd;
    this.layout = layout;
  }

  /**
   * Accepts the official firmware files GR Mod builds on (see the README's table); throws `FirmwareError('unsupported-firmware')` otherwise.
   */
  static async open(input: Uint8Array): Promise<Engine> {
    // Each official release is opened by the program made for it (chosen by the file's SHA-256).
    const gr3 = await gr3ProgramOf(input);
    if (gr3) {
      const { decoded, profile } = await gr3.openGr3xOfficial(input);
      // The camera's own power-off picture (2.10 / 1.60: GoodBye on B:; 2.20 / 1.70: GB_30th on A:, variant 6).
      const target = gr3.GR3X_FACTORY_PICTURES[0].toLowerCase();
      const resource = listResources(decoded).find(r => r.path.toLowerCase() === target);
      if (!resource || resource.length !== (gr3 === Gr3Program210 ? 7264 : 42450)) throw new FirmwareError('unexpected-layout', 'IIIx shutdown resource changed');
      const data = decoded.slice(resource.offset, resource.offset + resource.length);
      // The IIIx factory JPEG uses optimized Huffman tables. The generated-file
      // checker deliberately requires Annex K tables and is not an input parser.
      const checked = inspectJpeg(data);
      const lookResources = gr3.gr3xLookResources(decoded);
      if (!checked.baseline || checked.width !== SHUTDOWN_W || checked.height !== SHUTDOWN_H ||
          checked.precision !== 8 || checked.scans !== 1 || checked.trailingBytes !== 0 ||
          checked.components.length !== 3 || samplingOf(data) !== '420') {
        throw new FirmwareError('unexpected-layout', 'IIIx shutdown JPEG format changed');
      }
      const info: FirmwareInfo = {
        // The standard camera and the HDF one (and the other editions) take the same official file.
        family: 'gr3x', filename: profile.filename, models: [profile.model, profile.standardModel],
        factoryRatios: [...profile.factoryRatios],
        // Power-off images and the factory-menu entry reached the camera through a start-up script.
        // GR Mod 0.8 dropped that route, and it was never tested on these cameras: not offered.
        // Power-off pictures, the date imprint, 20 films, the menu order: GR III 2.10 and GR IIIx 1.60 (one program).
        capabilities: { build: true, presets: true, wallpaper: false, factoryEntry: false, menuPictures: profile.fullFeatures, lookLayout: profile.fullFeatures },
        features: { softFocus: 'adj', dateStamp: profile.fullFeatures, monoUnlock: false, maxFilms: profile.fullFeatures ? GR3X_MAX_FILMS : 9, ...(gr3.gr3xDimLightAfOffered(profile) ? { dimLightAf: true } : {}), ...(profile.fullFeatures && gr3.gr3xWbPerLookOffered() ? { wbPerLook: true, customsBeforeFilms: true, liveLayout: true, lookMenu: true } : {}), ...(profile.fullFeatures ? { customGrid: true, distanceFeet: true, batteryPercent: true, shadowLearn: true, ratioShade: true, hdrGainMap: true, halationSwitch: true, softFocusMenu: true, movieExposure: true, afDistance: true, constantLight: true, maxAdjSlots: 8, filmGrain: true, halationAll: true } : {}) },
        version: profile.version, sha256: profile.sha256,
        slots: GR3X_FILM_IDS.slice(0, profile.fullFeatures ? GR3X_MAX_FILMS : 9).map((id, i) => ({
          id, defaultName: GR3X_FILM_NAMES[i], icon: lookResources.film.slice(),
          names: Object.fromEntries(LANGS.map(l => [l, { text: GR3X_FILM_NAMES[i], capacity: 24 }])) as SlotInfoView['names'],
        })), tiles: lookResources.tiles, contentArea: CONTENT_AREA,
        allowed: Object.fromEntries(LANGS.map(l => [l, gr3.gr3xAllowedChars(decoded, l)])) as Record<LangCode, string>,
        shutdown: Object.fromEntries([profile.model, profile.standardModel].map(m => [m, { size: resource.length, sampling: samplingOf(data), data }])), factoryEntry: gr3.readGr3xFactoryEntry(decoded, profile),
      };
      return new Engine(input.slice(), decoded, info, lookResources.matrix, null, gr3);
    }
    // An official GR IV file; anything else is refused by 1.11's openOfficial.
    const found = await gr4ProgramOf(input);
    const g4 = found ?? Gr4Program111;
    const { decoded } = await g4.openOfficial(input);
    const layout = g4.resolveLayout(decoded);
    const mo = g4.foff(layout.standard.matrix);
    const mStd = new Int16Array(9);
    const dv = new DataView(decoded.buffer, decoded.byteOffset, decoded.byteLength);
    for (let i = 0; i < 9; i++) mStd[i] = dv.getInt16(mo + 2 * i, true);

    const allowed = {} as Record<LangCode, string>;
    for (const lang of LANGS) {
      const set = g4.allowedChars(decoded, lang);
      const chars: number[] = [];
      for (const u of set) if (u >= 0x20 && !(u >= 0x7f && u <= 0x9f) && !(u >= 0xd800 && u <= 0xdfff)) chars.push(u);
      chars.sort((a, b) => a - b);
      allowed[lang] = String.fromCharCode(...chars);
    }
    const slots: SlotInfoView[] = g4.SLOTS.map((s) => {
      const names = {} as Record<LangCode, { text: string; capacity: number }>;
      for (const lang of LANGS) {
        const n = g4.readName(decoded, lang, s.nameIndex);
        names[lang] = { text: n.text, capacity: n.capacity };
      }
      return { id: s.id, defaultName: s.defaultName, icon: g4.readIcon(decoded, s.iconOffset), names };
    });
    const shutdown: Partial<Record<CameraModel, ShutdownResource>> = {};
    const res = listResources(decoded);
    for (const model of Object.keys(MODEL_INFO) as (keyof typeof MODEL_INFO)[]) {
      const want = MODEL_INFO[model]!.target.toLowerCase();
      const r = res.find((x) => x.path.toLowerCase() === want);
      if (!r) continue;
      const data = decoded.slice(r.offset, r.offset + r.length);
      shutdown[model] = { size: r.length, sampling: samplingOf(data), data };
    }
    const info: FirmwareInfo = {
      family: 'gr4', filename: 'fwdc248b.bin', models: ['STANDARD', 'HDF', 'MONO'],
      factoryRatios: ['3:2', '4:3', '16:9', '1:1'],
      capabilities: { build: true, presets: true, wallpaper: true, factoryEntry: true, menuPictures: true, lookLayout: true },
      features: { softFocus: 'adj', dateStamp: true, monoUnlock: true, brightAuto: true, directFlash: true, maxAdjSlots: 8, hdrGainMap: true, batteryPercent: true, customGrid: true, ratioShade: true, hlgPhoto: true, ...(g4 !== Gr4Program111 ? { exposurePreview: true } : {}), ...(g4 !== Gr4Program111 ? { filmGrain: true } : {}), shadowLearn: true, ...(g4 !== Gr4Program111 ? { flashTtl: true, framing: true, shadeMenu: true, gridMenu: true } : {}), ...(g4 !== Gr4Program111 ? { videoAf: true } : {}), ...(g4 !== Gr4Program111 ? { awbLearn: true } : {}), ...(g4 !== Gr4Program111 ? { movieExposure: true } : {}), ...(g4 !== Gr4Program111 ? { constantLight: true, sensorShift: true, movie4k: true, movieSr: true, distanceFeet: true, wbPerLook: true, halationAll: true, subjectAf: true, lockProtect: true, modernTheme: true, afDistance: true, handheldNight: true } : {}) },
      version: g4.FIRMWARE_VERSION,
      looks: { factory: [...g4.aspect.FACTORY_LOOK_IDS], extraFirst: g4.aspect.EXTRA_FIRST_STYLE, monoOnly: g4.aspect.FACTORY_LOOK_IDS.filter((n) => n >= 25) },
      sha256: await sha256Hex(input),
      slots,
      tiles: { film: g4.tileTemplate(decoded, 'film'), plain: g4.tileTemplate(decoded, 'plain') },
      contentArea: CONTENT_AREA,
      allowed,
      shutdown,
      factoryEntry: g4.readFactoryEntry(decoded),
    };
    return new Engine(input, decoded, info, mStd, layout, null, g4);
  }

  /** Set by `extendVerified` while it inspects a file: the additions to build on top of it. */
  private extendWith: Partial<ExtensionFeatures> | null = null;
  private extendTest: Gr4Program111.aspect.TestOptions = {};
  private extended: Uint8Array | null = null;

  /**
   * Development tool (tools/testfw/extend.ts), not used by the program: a verified file of this
   * program rebuilt with more additions (e.g. Direct Flash on top of a test firmware), everything
   * else the same, through the same self-check as any build. Throws when the file is not verified.
   */
  async extendVerified(raw: Uint8Array, add: Partial<ExtensionFeatures>, test: Gr4Program111.aspect.TestOptions = {}): Promise<Uint8Array> {
    this.extendWith = add;
    this.extendTest = test;
    this.extended = null;
    try {
      const s = await this.inspect(raw);
      if (!s.verified || !this.extended) throw new FirmwareError('selfcheck-failed', 'the file is not a verified file of this program');
      return this.extended;
    } finally {
      this.extendWith = null;
    }
  }

  /**
   * Describe a firmware file: is it the official one, a modified 1.11 file (and what its two
   * slots look like), or something else. Never throws on a damaged file.
   */
  async inspect(raw: Uint8Array): Promise<FirmwareSummary> {
    const sha256 = await sha256Hex(raw);
    if (this.layout === null) {
      const official = sha256 === this.info.sha256 && raw.length === this.raw.length;
      let candidate: FirmwareBuild | null = null;
      let softFocus: ClarityChange[] = [];
      let looks: Gr3xLookOptions | null = null;
      let adjSoftFocus = false, dateImprint = false;
      let pictures: Gr3xPictureSpec[] = [];
      let dateMenu: 'list' | 'submenu' = 'list';
      let pictureMenu: 'list' | 'submenu' = 'list';
      let round7 = false, round8 = false, round9 = false, round10 = false;
      let lookLayout: Gr3xLookLayout | undefined;
      let dimLightAf = false, wbPerLook = false, customsBeforeFilms = false, liveLayout = false, lookMenu = false;
      let extras: Gr3xExtras | undefined;
      if (!official) try {
        // Read only recognized negative gain rows, rebuild from the verified
        // original, and compare the entire file. A valid container or metadata
        // label alone never authorizes restoring an arbitrary firmware file.
        const decoded = new Firmware(raw).decoded;
        const rtos = sectionsOf(decoded).find(s => s.name === 'RTOS');
        let menu: Gr3xMenuRatio[] = [...GR3X_T4_MENU];
        const L = this.gr3!.GR3_LAYOUT;
        if (rtos && rtos.offset === L.rtosOffset && rtos.size > L.rtosLength) {
          const appended = decoded.subarray(rtos.offset + L.rtosLength, rtos.offset + rtos.size);
          looks = this.gr3!.readGr3xLookRecipe(appended);
          const build = this.gr3!.readGr3xBuildRecipe(appended);
          if (build) {
            menu = planGr3xMenu(build.ratios); adjSoftFocus = build.adjSoftFocus; dateImprint = build.dateImprint; dateMenu = build.dateMenu; pictureMenu = build.pictureMenu; round7 = build.round7;
            round8 = build.round8; round9 = build.round9; round10 = build.round10; lookLayout = build.lookLayout; dimLightAf = build.dimLightAf; wbPerLook = build.wbPerLook; customsBeforeFilms = build.customsBeforeFilms; liveLayout = build.liveLayout; lookMenu = build.lookMenu; extras = build.extras;
            // Power-off pictures: the names from the recipe, the JPEGs from the file's own RES section.
            if (build.pictures.length) {
              if (build.pictures.length > this.gr3!.GR3X_MAX_PICTURES) throw new FirmwareError('bad-edit', 'IIIx picture recipe');
              const dir = this.g4.readRes(decoded);
              pictures = build.pictures.map((name, k) => {
                const jpeg = this.g4.resFile(decoded, this.gr3!.gr3xPicturePath(k), dir);
                if (!jpeg) throw new FirmwareError('bad-edit', 'IIIx picture missing');
                return { name, jpeg, ...(build.pictureMenu === 'submenu' ? { id: build.pictureIds[k] } : {}) };
              });
            }
          }
        }
        const changes = this.g4.clarityChanges(decoded, this.gr3!.GR3X_CLARITY_OFFSET);

        if (changes.every(c => this.g4.SOFT_FOCUS_LEVELS.includes(c.level as SoftFocusLevel) && c.strength !== 'custom')) {
          candidate = await this.fixedGr3x(changes as SoftFocusRequest[], looks ?? undefined, menu, adjSoftFocus, dateImprint, pictures, dateMenu, pictureMenu, { round7, round8, round9, round10, ...(lookLayout ? { lookLayout } : {}), ...(dimLightAf ? { dimLightAf } : {}), ...(wbPerLook ? { wbPerLook } : {}), ...(customsBeforeFilms ? { customsBeforeFilms } : {}), ...(liveLayout ? { liveLayout } : {}), ...(lookMenu ? { lookMenu } : {}), ...(extras ? { extras } : {}) });
          softFocus = changes;
        }
      } catch { /* unrecognized input remains non-writable */ }
      const matched = candidate !== null && sha256 === candidate.sha256 && raw.length === candidate.file.length;
      return { sha256, kind: official ? 'official' : matched ? 'modified' : 'unknown', verified: official || matched,
        changedBytes: matched ? candidate!.changedBytes : 0,
        slots: matched && looks ? GR3X_FILM_IDS.slice(0, looks.filmCount ?? (looks.displayRevision === 3 ? 9 : 2)).map((id, i) => ({ id, icon: this.info.slots[i]?.icon ?? this.info.tiles.film })).map((s, i) => ({
          id: s.id, names: Object.fromEntries(LANGS.map(l => [l, looks!.films?.[i]?.names?.[l] || looks!.films?.[i]?.name || GR3X_FILM_NAMES[i]])) as Record<LangCode, string>,
          icon: looks!.films?.[i]?.icon ?? s.icon, colorChanged: !!(looks!.films?.[i]?.preset || looks!.films?.[i]?.params),
          nameChanged: (!!looks!.films?.[i]?.name && looks!.films?.[i]?.name !== GR3X_FILM_NAMES[i]) || !!looks!.films?.[i]?.names,
          iconChanged: !!looks!.films?.[i]?.icon,
        })) : [], ratios: matched ? candidate!.ratios : [], softFocus: matched ? softFocus : [],
        adjSoftFocus: matched && adjSoftFocus, dateStamp: matched && dateImprint, monoUnlock: matched && looks?.monoReplicas === true, extraSlots: [],
        ...(matched && pictures.length ? { shutdownPictures: pictures.map((p, k) => ({ id: p.id ?? k + 1, name: p.name, jpeg: p.jpeg })) } : {}),
        ...(matched && lookLayout ? { lookLayout: { order: [...lookLayout.order], hidden: [...lookLayout.hidden] } } : {}),
        ...(matched && dimLightAf ? { dimLightAf: true } : {}), ...(matched && wbPerLook ? { wbPerLook: true } : {}), ...(matched && customsBeforeFilms ? { customsBeforeFilms: true } : {}), ...(matched && liveLayout ? { liveLayout: true } : {}), ...(matched && lookMenu ? { lookMenu: true } : {}),
        ...(matched && extras?.customGrid ? { customGrid: { g3: [...extras.customGrid.g3], g4: [...extras.customGrid.g4] } } : {}),
        ...(matched && extras?.distanceFeet ? { distanceFeet: true } : {}),
        ...(matched && extras?.batteryPercent ? { batteryPercent: true } : {}), ...(matched && extras?.shadowLearn ? { shadowLearn: true } : {}),
        ...(matched && extras?.ratioShade ? { ratioShade: true } : {}), ...(matched && extras?.ratioShadeTone ? { ratioShadeTone: extras.ratioShadeTone } : {}), ...(matched && extras?.hdrGainMap ? { hdrGainMap: true } : {}),
        ...(matched && extras?.halationSwitch !== undefined ? { halationSwitch: extras.halationSwitch } : {}), ...(matched && extras?.softFocusMenu ? { softFocusMenu: true } : {}), ...(matched && extras?.movieExposure ? { movieExposure: true } : {}), ...(matched && extras?.afDistance ? { afDistance: true } : {}), ...(matched && extras?.constantLight ? { constantLight: true } : {}), ...(matched && extras?.shadeMenu ? { shadeMenu: true } : {}), ...(matched && extras?.adjSlots ? { adjSlots: extras.adjSlots } : {}), ...(matched && extras?.filmGrain ? { filmGrain: true } : {}), ...(matched && extras?.halationAll ? { halationAll: true } : {}) };
    }
    const describe = (d: Uint8Array): FirmwareSummary['slots'] =>
      this.g4.SLOTS.map((s) => {
        const names = {} as Record<LangCode, string>;
        let nameChanged = false;
        for (const lang of LANGS) {
          names[lang] = this.g4.readName(d, lang, s.nameIndex).text;
          if (names[lang] !== this.g4.readName(this.decoded, lang, s.nameIndex).text) nameChanged = true;
        }
        const li = this.layout![s.id];
        const same = (va: number, len: number): boolean => equalRange(d, this.g4.foff(va), this.decoded, this.g4.foff(va), len);
        const colorChanged = !(same(li.matrix, this.g4.LEN.matrix) && same(li.desc, this.g4.LEN.desc) && same(li.R, this.g4.LEN.R) && same(li.G, this.g4.LEN.G) && same(li.B, this.g4.LEN.B) && same(li.maBlock, this.g4.LEN.ma_block));
        const icon = this.g4.readIcon(d, s.iconOffset);
        const iconChanged = !equalRange(d, s.iconOffset, this.decoded, s.iconOffset, icon.length);
        return { id: s.id, names, icon, colorChanged, nameChanged, iconChanged };
      });
    if (sha256 === this.info.sha256) return { sha256, kind: 'official', changedBytes: 0, verified: true, slots: describe(this.decoded), ratios: [], softFocus: [], adjSoftFocus: false, dateStamp: false, monoUnlock: false, extraSlots: [] };
    try {
      const fw = new Firmware(raw);
      if (!equalRange(fw.header, 0, this.raw, 0, fw.header.length)) throw new Error('not 1.11');
      if (!this.editable) this.editable = this.g4.editableRanges(this.decoded);
      if (fw.decoded.length !== this.g4.DECODED_SIZE) return this.inspectGrown(sha256, raw, fw.decoded, describe);
      // The monochrome looks on their own are written in place: all of their words, or none.
      if (!this.monoWords) this.monoWords = this.g4.monoUnlockWords(this.decoded);
      const monoUnlock = this.monoWords.every((w) => equalRange(fw.decoded, w.offset, w.bytes, 0, 4));
      const allowed = monoUnlock ? [...this.editable, ...this.monoWords.map((w) => ({ what: 'monochrome looks', offset: w.offset, length: 4 }))] : this.editable;
      const checks = this.g4.selfCheck(this.raw, raw, allowed);
      const verified = Object.values(checks).every((v) => v === true);
      return { sha256, kind: 'modified', changedBytes: countChangedBytes(fw.decoded, this.decoded), verified, slots: describe(fw.decoded), ratios: [], softFocus: this.g4.clarityChanges(fw.decoded), adjSoftFocus: false, dateStamp: false, monoUnlock, extraSlots: [] };
    } catch {
      return { sha256, kind: 'unknown', changedBytes: 0, verified: false, slots: [], ratios: [], softFocus: [], adjSoftFocus: false, dateStamp: false, monoUnlock: false, extraSlots: [] };
    }
  }

  /**
   * A file whose payload is longer than the official one: recognised when RTOS and ICONBIN grew
   * by whole frames and the end of RTOS carries this program's record of added ratios. It is
   * `verified` when building the same ratios (on top of the same slot edits) gives exactly this
   * payload, and the file passes the self-check for grown files.
   */
  private inspectGrown(sha256: string, raw: Uint8Array, dec: Uint8Array, describe: (d: Uint8Array) => FirmwareSummary['slots']): FirmwareSummary {
    const unknown: FirmwareSummary = { sha256, kind: 'unknown', changedBytes: 0, verified: false, slots: [], ratios: [], softFocus: [], adjSoftFocus: false, dateStamp: false, monoUnlock: false, extraSlots: [] };
    const so = sectionsOf(this.decoded);
    const sn = sectionsOf(dec);
    if (so.length !== sn.length) return unknown;
    let rtosGrowth = 0;
    let iconGrowth = 0;
    for (let i = 0; i < so.length; i++) {
      if (so[i].name !== sn[i].name) return unknown;
      if (so[i].name === 'RES') continue;
      const grown = sn[i].size - so[i].size;
      if (so[i].name === 'RTOS') rtosGrowth = grown;
      else if (so[i].name === 'ICONBIN') iconGrowth = grown;
      else if (grown !== 0) return unknown;
    }
    // ICONBIN grows only when icons were added (a build that only appends code leaves it as it is).
    // RES grows only by power-off pictures: one run of files inserted between official ones.
    const resGrowth = dec.length - this.g4.DECODED_SIZE - rtosGrowth - iconGrowth;
    if (!(rtosGrowth > 0 && iconGrowth >= 0 && resGrowth >= 0 && rtosGrowth % FRAME_SIZE === 0 && iconGrowth % FRAME_SIZE === 0 && resGrowth % FRAME_SIZE === 0)) return unknown;
    const resInsert = resGrowth > 0 ? this.g4.aspect.findResInsertion(this.decoded, dec, FRAME_SIZE) : null;
    if (resGrowth > 0 && !(resInsert && resInsert.length === resGrowth)) return unknown;
    // The payload with the added blocks taken out again: official layout.
    const aligned = new Uint8Array(this.g4.DECODED_SIZE);
    const rtosEnd = this.g4.RTOS_OFFSET + this.g4.RTOS_LENGTH;
    const iconEnd = this.g4.ICONBIN_OFFSET + this.g4.ICONBIN_LENGTH;
    aligned.set(dec.subarray(0, rtosEnd), 0);
    aligned.set(dec.subarray(rtosEnd + rtosGrowth, iconEnd + rtosGrowth), rtosEnd);
    if (resInsert) {
      const after = rtosGrowth + iconGrowth;
      aligned.set(dec.subarray(iconEnd + after, resInsert.at + after), iconEnd);
      aligned.set(dec.subarray(resInsert.at + after + resGrowth), resInsert.at);
      const count = this.g4.aspect.readRes(this.decoded).countOffset;
      aligned.set(this.decoded.subarray(count, count + 4), count);
    } else {
      aligned.set(dec.subarray(iconEnd + rtosGrowth + iconGrowth), iconEnd);
    }
    aligned.set(this.decoded.subarray(this.g4.RTOS_OFFSET - 4, this.g4.RTOS_OFFSET), this.g4.RTOS_OFFSET - 4);
    aligned.set(this.decoded.subarray(this.g4.ICONBIN_OFFSET - 4, this.g4.ICONBIN_OFFSET), this.g4.ICONBIN_OFFSET - 4);
    const specs = this.g4.readRatioRecord(dec.subarray(this.g4.RTOS_OFFSET, rtosEnd + rtosGrowth));
    const features = this.g4.readExtensionFeatures(dec.subarray(this.g4.RTOS_OFFSET, rtosEnd + rtosGrowth)) ?? {};
    // Added slots: their data is read back from the file and built again like everything else.
    const extraCount = this.g4.readExtraSlotCount(dec.subarray(this.g4.RTOS_OFFSET, rtosEnd + rtosGrowth)) ?? 0;
    const totalExtraSlots = extraCount + (features.hlgPhoto ? 1 : 0);
    if (extraCount > 0) {
      const iconStart = this.g4.ICONBIN_OFFSET + rtosGrowth;
      const slots = this.g4.aspect.readExtraSlots(dec.slice(this.g4.RTOS_OFFSET, rtosEnd + rtosGrowth), dec.subarray(iconStart, iconStart + this.g4.ICONBIN_LENGTH + iconGrowth), extraCount, totalExtraSlots);
      if (!slots) return { ...unknown, kind: 'modified' };
      features.extraSlots = slots;
    }
    // Halation of Cinema Yellow / Green (0.8.2): from the image as well.
    const halation = this.g4.aspect.readHalation(new this.g4.aspect.Patch(dec.slice(this.g4.RTOS_OFFSET, rtosEnd + rtosGrowth)), this.g4.aspect.EXTRA_FIRST_STYLE, extraCount);
    const cinemaHalation: Partial<Record<'CY' | 'CG', true>> = {};
    for (const [id, style] of [['CY', 18], ['CG', 19]] as const) if (halation?.has(style)) cinemaHalation[id] = true;
    if (Object.keys(cinemaHalation).length > 0) features.cinemaHalation = cinemaHalation;
    // Power-off pictures: names and identities from the image, JPEGs from RES.
    const pictureCount = this.g4.readShutdownCount(dec.subarray(this.g4.RTOS_OFFSET, rtosEnd + rtosGrowth)) ?? 0;
    if (pictureCount > 0 || resInsert) {
      const menu = this.g4.aspect.readShutdownMenu(new this.g4.aspect.Patch(dec.slice(this.g4.RTOS_OFFSET, rtosEnd + rtosGrowth)));
      const jpegs = this.g4.aspect.readShutdownJpegs(dec, pictureCount);
      if (!menu || !jpegs || menu.length !== pictureCount || !resInsert) return { ...unknown, kind: 'modified' };
      features.shutdown = { pictures: menu.map((m, k) => ({ ...m, jpeg: jpegs[k] })), factory: this.g4.aspect.factoryShutdownJpegs(this.decoded) };
    }
    // Files of GR Mod 0.2.x are revision 1; they are checked against what that revision builds.
    const revision = this.g4.readBuildRevision(dec.subarray(this.g4.RTOS_OFFSET, rtosEnd + rtosGrowth)) ?? 1;
    const modified = (verified: boolean, ratios: BuiltRatio[], slotsFrom: Uint8Array): FirmwareSummary => ({
      sha256, kind: 'modified', changedBytes: countChangedBytes(aligned, this.decoded) + rtosGrowth + iconGrowth + resGrowth, verified, slots: describe(slotsFrom), ratios, softFocus: this.g4.clarityChanges(slotsFrom),
      ...(features.brightAuto ? { brightAuto: features.brightAuto } : {}),
      adjSoftFocus: !!features.adjSoftFocus,
      dateStamp: !!features.dateStamp,
      monoUnlock: !!features.monoUnlock,
      extraSlots: (features.extraSlots ?? []).map((x) => ({ name: x.name, icon: x.icon })),
      ...(features.shutdown ? { shutdownPictures: [...features.shutdown.pictures] } : {}),
      ...(features.lookLayout ? { lookLayout: features.lookLayout } : {}),
      ...(features.directFlash ? { directFlash: true } : {}),
      ...(features.hdrGainMap ? { hdrGainMap: true } : {}),
      ...(features.adjSlots ? { adjSlots: features.adjSlots } : {}),
      ...(features.exposurePreview ? { exposurePreview: true } : {}),
      ...(features.batteryPercent ? { batteryPercent: true } : {}),
      ...(features.customGrid ? { customGrid: features.customGrid } : {}),
      ...((features as { framing?: FramingGuides }).framing ? { framing: (features as { framing?: FramingGuides }).framing } : {}),
      ...(features.ratioShade ? { ratioShade: true } : {}),
      ...(features.ratioShadeTone ? { ratioShadeTone: features.ratioShadeTone } : {}),
      ...(features.shadowLearn ? { shadowLearn: true } : {}),
      ...(features.filmGrain ? { filmGrain: true } : {}),
      ...(features.flashTtl ? { flashTtl: true } : {}),
      ...(features.videoAf ? { videoAf: true } : {}),
      ...(features.awbLearn ? { awbLearn: true } : {}),
      ...(features.movieExposure ? { movieExposure: true } : {}), ...(features.sensorShift ? { sensorShift: true } : {}), ...(features.movie4k ? { movie4k: true } : {}), ...(features.movieSr ? { movieSr: true } : {}),
      ...(features.constantLight ? { constantLight: true } : {}),
      ...(features.distanceFeet ? { distanceFeet: true } : {}),
      ...(features.wbPerLook ? { wbPerLook: true } : {}),
      ...(features.halationAll ? { halationAll: true } : {}),
      ...(features.subjectAf ? { subjectAf: true } : {}),
      ...(features.lockProtect ? { lockProtect: true } : {}),
      ...(features.afDistance ? { afDistance: true } : {}),
      ...(features.handheldNight ? { handheldNight: true } : {}),
      ...(features.modernTheme ? { theme: 'modern' as const } : {}),
      ...(features.hlgPhoto ? { hlgPhoto: true } : {}),
    });
    if (!specs) return modified(false, [], aligned);
    let ratios: BuiltRatio[] = [];
    try {
      // Files of earlier versions may hold ratios narrower than 1:1, which are no longer built.
      const plan = this.g4.planRatios(specs, { portrait: true });
      ratios = plan.map((r) => ({ id: r.id, name: r.name, ratio: r.ratio, actual: this.g4.ratioText(r.geometry.actual.n, r.geometry.actual.d), sizes: this.g4.gr4Sizes(r.geometry) }));
      // Undo the hook words (their places are the same for every list of ratios of this length
      // or any other: they are found by building once on the official image).
      const probe = this.g4.aspect.installExtensions(this.decoded.slice(this.g4.RTOS_OFFSET, rtosEnd), this.decoded.slice(this.g4.ICONBIN_OFFSET, iconEnd), plan, features, revision);
      for (const w of probe.words) {
        const o = this.g4.RTOS_OFFSET + (w.address - 0x53000000);
        aligned.set(this.decoded.subarray(o, o + 4), o);
      }
      // What is left must be this program's same-length edits only...
      const editable = this.editable as Range[];
      const sorted = [...editable].sort((a, b) => a.offset - b.offset);
      let ri = 0;
      let cover = -1;
      for (let i = 0; i < this.g4.DECODED_SIZE; i++) {
        if (aligned[i] === this.decoded[i]) continue;
        while (ri < sorted.length && sorted[ri].offset <= i) {
          cover = Math.max(cover, sorted[ri].offset + sorted[ri].length);
          ri++;
        }
        if (i >= cover) return modified(false, ratios, aligned);
      }
      // ... and building the ratios on top of them must give this very payload.
      const built = this.g4.aspect.installExtensions(aligned.slice(this.g4.RTOS_OFFSET, rtosEnd), aligned.slice(this.g4.ICONBIN_OFFSET, iconEnd), plan, features, revision);
      const grown = this.g4.growPayload(aligned, built, specs);
      const same = grown.decoded.length === dec.length && equalRange(grown.decoded, 0, dec, 0, dec.length);
      if (!same) return modified(false, ratios, aligned);
      const ranges: Range[] = editable.map((r) => (r.offset >= this.g4.ICONBIN_OFFSET ? { ...r, offset: r.offset + grown.rtosGrowth + (r.offset >= this.g4.ICONBIN_OFFSET + this.g4.ICONBIN_LENGTH ? grown.iconGrowth : 0) } : r));
      ranges.push(...this.g4.grownRanges(grown, built));
      const checks = this.g4.selfCheckGrown(this.raw, raw, ranges, grown.decoded);
      const ok = Object.values(checks).every((v) => v === true);
      if (ok && this.extendWith) {
        const more = { ...features, ...this.extendWith };
        const built2 = this.g4.aspect.installExtensions(aligned.slice(this.g4.RTOS_OFFSET, rtosEnd), aligned.slice(this.g4.ICONBIN_OFFSET, iconEnd), plan, more, 3, this.extendTest);
        const grown2 = this.g4.growPayload(aligned, built2, specs);
        const ranges2: Range[] = editable.map((r) => (r.offset >= this.g4.ICONBIN_OFFSET ? { ...r, offset: r.offset + grown2.rtosGrowth + (r.offset >= this.g4.ICONBIN_OFFSET + this.g4.ICONBIN_LENGTH ? grown2.iconGrowth : 0) } : r));
        ranges2.push(...this.g4.grownRanges(grown2, built2));
        const out = buildGrown(new Firmware(this.raw), grown2.decoded, grown2.insertions).out;
        const checks2 = this.g4.selfCheckGrown(this.raw, out, ranges2, grown2.decoded);
        if (Object.values(checks2).every((v) => v === true)) this.extended = out;
      }
      return modified(ok, ratios, aligned);
    } catch {
      return modified(false, ratios, aligned);
    }
  }

  /**
   * What a ratio would become in the camera. `others` are the ratios already in the list (the
   * new one must not collide with them). Never throws.
   */
  previewRatio(ratio: string, others: readonly string[] = []): RatioPreview {
    return this.ratioPreview(ratio, others, true);
  }

  /** `suggest`: look for the nearest ratios that work; the candidates themselves are checked without it (else each would search again, without end). */
  private ratioPreview(ratio: string, others: readonly string[], suggest: boolean): RatioPreview {
    if (this.layout === null) {
      try {
        const g = planGr3xRatio(ratio);
        for (const text of others) {
          try {
            const o = planGr3xRatio(text);
            if (o.screen.width === g.screen.width && o.screen.height === g.screen.height) return { problem: 'ratio-duplicate' };
          } catch { /* Invalid neighbouring rows are reported individually. */ }
        }
        const valid = others.filter(o => { try { planGr3xRatio(o); return true; } catch { return false; } });
        try {
          if (valid.length < GR3X_MAX_CUSTOM_RATIOS) planGr3xMenu([...valid, ratio].map(r => ({ ratio: r })));
        } catch (e) {
          if (e instanceof FirmwareError && e.code === 'ratio-conflict') return { problem: 'ratio-conflict' };
        }
        return { ...g, icon: this.g4.aspect.drawRatioIcon(ratio), label: this.g4.aspect.ratioLabel(ratio) };
      } catch (e) {
        return { problem: e instanceof FirmwareError && e.code === 'ratio-factory' ? 'ratio-factory'
          : e instanceof FirmwareError && e.code === 'ratio-too-extreme' ? 'ratio-too-extreme' : 'bad-ratio' };
      }
    }
    try {
      const g = this.g4.planRatio(ratio);
      for (const o of others) {
        let og;
        try {
          og = this.g4.planRatio(o);
        } catch {
          continue;
        }
        if (og.screen.width === g.screen.width && og.screen.height === g.screen.height) return { problem: 'ratio-duplicate' };
      }
      const all: RatioSpec[] = [...others, ratio].map((r, i) => ({ name: `r${i}`, ratio: r }));
      try {
        if (all.length <= this.g4.MAX_CUSTOM_RATIOS) this.g4.planRatios(all);
      } catch (e) {
        if (e instanceof FirmwareError && e.code === 'ratio-conflict') return { problem: 'ratio-conflict' };
      }
      const requested = g.requested.toNumber();
      return {
        actual: this.g4.ratioText(g.actual.n, g.actual.d),
        errorPercent: (g.actual.toNumber() / requested - 1) * 100,
        screen: { ...g.screen },
        sizes: this.g4.gr4Sizes(g),
        icon: this.g4.aspect.drawRatioIcon(ratio),
        label: this.g4.aspect.ratioLabel(ratio),
      };
    } catch (e) {
      if (e instanceof FirmwareError) {
        const known = ['bad-ratio', 'ratio-factory', 'ratio-portrait', 'ratio-too-extreme', 'ratio-quick-view', 'ratio-metering', 'ratio-conflict'];
        const problem = (known.includes(e.code) ? e.code : 'bad-ratio') as RatioPreview['problem'];
        if (problem !== 'ratio-quick-view' || !suggest) return { problem };
        // Step the screen rectangle 4 pixels at a time in both directions until a ratio works.
        const nearest: string[] = [];
        try {
          const want = this.g4.aspect.parseRatio(ratio);
          const screen = this.g4.aspect.alignedCrop(this.g4.aspect.SCREEN_W, this.g4.aspect.SCREEN_H, want);
          if (screen) {
            const wideFrame = screen.width === this.g4.aspect.SCREEN_W;
            for (const direction of [-1, 1]) {
              for (let k = 1; k <= 12; k++) {
                const w = wideFrame ? this.g4.aspect.SCREEN_W : screen.width - direction * 4 * k;
                const h = wideFrame ? screen.height + direction * 4 * k : this.g4.aspect.SCREEN_H;
                if (!(w >= 4 && w <= this.g4.aspect.SCREEN_W && h >= 4 && h <= this.g4.aspect.SCREEN_H)) break;
                const candidate = this.g4.ratioText(w, h);
                if (this.ratioPreview(candidate, others, false).problem === undefined) {
                  nearest.push(candidate);
                  break;
                }
              }
            }
          }
        } catch {
          /* no suggestion */
        }
        return { problem, nearest };
      }
      return { problem: 'bad-ratio' };
    }
  }

  /** Null when `name` can be a ratio's menu name. */
  validateRatioName(name: string): 'empty' | 'too-long' | 'bad-char' | null {
    return this.g4.validateRatioName(name);
  }

  /** The official file, for "write factory firmware". */
  official(): Uint8Array {
    return this.raw.slice();
  }

  /**
   * Fit a preset to a slot: matrix, curves and (unless `post` is false) the post-curve matrix.
   * Without it the result is what GR Mod 0.6.1 and earlier made. `refine` (.cube only, default
   * off) adds the guarded CIEDE2000 refinement. `photoFit` (GR IV .cube only, default off) also fits
   * with real picture colours and keeps that fit only when it comes out closer (color/photo-fit.ts).
   * GR III / IIIx take .xmp and .cube too.
   */
  convertPreset(kind: 'xmp' | 'cube', text: string, onProgress?: (f: number) => void, options: { post?: boolean; refine?: boolean; hue?: boolean; legacyFit?: boolean; photoFit?: boolean } = {}): PresetResult {
    if (this.info.family === 'gr3x') {
      // The second (post-curve) matrix, as on GR IV: GR III's matrix module has the stage (films only).
      const post = options.post !== false;
      const c = kind === 'xmp' ? convertGr3xXmp(text, { onProgress, post }) : convertGr3xCube(text, { onProgress, post, refine: options.refine === true, legacyFit: options.legacyFit === true });
      const q = quantizeSlot(c.params, this.mStdQ13);
      // A (toned) black-and-white fit has equal rows; rounding each row to 8192 on its own diagonal
      // can leave them 1 apart: the camera gets the first row three times (still black and white,
      // and recognised as such by the date imprint's black-and-white test).
      if (!q.postQ9 && c.params.M1.every(r => r.every((v, k) => v === c.params.M1[0][k])))
        for (let r = 1; r < 3; r++) for (let k = 0; k < 3; k++) q.matrixQ13[r * 3 + k] = q.matrixQ13[k];
      return { ...c, ...q };
    }
    if (this.layout === null || !this.info.capabilities.presets) requireGr3xPort('preset conversion');
    const post = options.post !== false;
    // Hue sectors (experimental, added slots only): fitted against Standard's own block of this firmware.
    const hueStd = options.hue === true && post ? this.standardHue() : undefined;
    const c = kind === 'xmp' ? convertXmp(text, { onProgress, post, ...(hueStd ? { hueStd } : {}) }) : convertCube(text, { onProgress, post, refine: options.refine === true, ...(options.photoFit === true ? { photoFit: true } : {}), ...(hueStd ? { hueStd } : {}) });
    const q = quantizeSlot(c.params, this.mStdQ13);
    return { kind: c.kind, title: c.title, meanDE: c.meanDE, p95DE: c.p95DE, meanDE2000: c.meanDE2000, p95DE2000: c.p95DE2000, warnings: c.warnings, unsupported: c.unsupported, params: c.params, matrixQ13: q.matrixQ13, curves: q.curves, ...(q.postQ9 ? { postQ9: q.postQ9 } : {}), ...(c.hueQ10 ? { hueQ10: c.hueQ10 } : {}) };
  }

  /** Standard's hue-sector block (copy 0) as 12 matrices. */
  private standardHue(): number[][] {
    if (!this.layout) requireGr3xPort('hue sectors');
    const o = this.g4.foff(this.layout.standard.maBlock);
    return hueFromQ10(hueCopy0(this.decoded.subarray(o, o + HUE_BLOCK_BYTES)));
  }

  validateName(slot: SlotId, lang: LangCode, text: string): NameValidation {
    if (this.info.family === 'gr3x') {
      if (!this.info.slots.some(s => s.id === slot) || !LANGS.includes(lang)) throw new FirmwareError('bad-edit', 'unknown IIIx slot/language');
      if (!text.trim()) return { ok: false, reason: 'empty', capacity: 24 };
      if (text.length > 24) return { ok: false, reason: 'too-long', capacity: 24 };
      const allowed = this.info.allowed[lang] ?? GR3X_LOOK_CHARS;
      const badChars = [...new Set(Array.from(text).filter(c => !allowed.includes(c)))];
      if (text !== text.trim()) badChars.push(text[0] === ' ' ? ' ' : text[text.length - 1]);
      return badChars.length ? { ok: false, reason: 'bad-char', badChars, capacity: 24 } : { ok: true, capacity: 24 };
    }
    if (this.layout === null || !this.info.capabilities.presets) requireGr3xPort('Image Control names');
    const def = this.g4.SLOTS.find((s) => s.id === slot);
    if (!def) throw new FirmwareError('bad-edit', `unknown slot ${String(slot)}`);
    return this.g4.validateName(this.decoded, lang, def.nameIndex, text);
  }

  /** Build a firmware file. The result has passed the built-in self-check (otherwise this throws). */
  async buildFirmware(requests: SlotRequest[], ratios: readonly RatioSpec[] = [], softFocus: readonly SoftFocusRequest[] = [], options: BuildOptions = {}): Promise<FirmwareBuild> {
    if (options.brightAuto !== undefined && ![true, false, 'bright', 'balanced'].includes(options.brightAuto)) throw new FirmwareError('bad-edit', 'brightAuto must be boolean, bright or balanced');
    if (options.brightAuto && this.info.family !== 'gr4') throw new FirmwareError('bad-edit', 'bright Auto requires GR IV firmware');
    if (options.dimLightAf !== undefined && typeof options.dimLightAf !== 'boolean') throw new FirmwareError('bad-edit', 'dimLightAf must be boolean');
    if (options.dimLightAf && !this.info.features.dimLightAf) throw new FirmwareError('bad-edit', 'the dim-light AF needs GR III / IIIx firmware');
    if (this.info.family === 'gr3x') {
      if (Object.entries(options).some(([k, v]) => k !== 'monoUnlock' && k !== 'adjSoftFocus' && k !== 'dateStamp' && k !== 'shutdownPictures' && k !== 'filmCount' && k !== 'guard' && k !== 'lookLayout' && k !== 'gr3Round' && k !== 'dimLightAf' && k !== 'wbPerLook' && k !== 'customsBeforeFilms' && k !== 'liveLayout' && k !== 'lookMenu' && k !== 'customGrid' && k !== 'distanceFeet' && k !== 'batteryPercent' && k !== 'batteryDiag' && k !== 'shadowLearn' && k !== 'ratioShade' && k !== 'ratioShadeTone' && k !== 'hdrGainMap' && k !== 'halationSwitch' && k !== 'softFocusMenu' && k !== 'movieExposure' && k !== 'afDistance' && k !== 'constantLight' && k !== 'shadeMenu' && k !== 'adjSlots' && k !== 'filmGrain' && k !== 'halationAll' && !(k === 'theme' && v === 'original') && v !== undefined && v !== false && !(Array.isArray(v) && !v.length)))
        throw new FirmwareError('gr3x-unsupported', 'added Image Control slots and the test settings of the date imprint are not ported to GR III / IIIx');
      if (options.shutdownPictures?.length && !this.info.capabilities.menuPictures)
        throw new FirmwareError('gr3x-unsupported', 'this GR III / IIIx file has no End Screen pictures');
      if (options.dateStamp && !this.info.features.dateStamp)
        throw new FirmwareError('gr3x-unsupported', 'this GR III / IIIx file has no date imprint');
      // 1..7 added ratios; the T4 seven keep the tested T4 menu (see planGr3xMenu).
      const menu = planGr3xMenu(ratios.map(r => ({ ratio: r.ratio, name: r.name })));
      // 0: no films (as when nothing is chosen).
      const filmCount = options.filmCount || undefined;
      if (options.filmCount === 0 && requests.length) throw new FirmwareError('bad-edit', 'film changes without films');
      if (filmCount !== undefined && (options.monoUnlock || !Number.isInteger(filmCount) || filmCount < 1 || filmCount > (this.info.features.maxFilms ?? 9) || filmCount > GR3X_MAX_FILMS || (this.info.features.maxFilms ?? 9) < GR3X_MAX_FILMS))
        throw new FirmwareError('bad-edit', 'the number of films is 1..20');
      // Legacy replica builds remain reproducible, but T6 uses all nine slots for films (round 6: filmCount).
      const ids = options.monoUnlock ? GR3X_FILM_IDS.slice(0, 2) : GR3X_FILM_IDS.slice(0, filmCount ?? 9);
      if (requests.length > ids.length || new Set(requests.map(r => r.slot)).size !== requests.length ||
          requests.some(r => !ids.includes(r.slot))) throw new FirmwareError('bad-edit', 'unknown or duplicate IIIx film slot');
      const looks: Gr3xLookOptions | undefined = requests.length || options.monoUnlock || filmCount !== undefined ? {
        displayRevision: options.monoUnlock ? 2 : 3,
        monoReplicas: !!options.monoUnlock,
        // Each film keeps its own parameters (T6d); recipes without the flag rebuild T6c.
        ...(options.monoUnlock ? {} : { ownParameters: true }),
        ...(filmCount !== undefined ? { filmCount } : {}),
        films: ids.map((slot, i) => {
          const r = requests.find(r => r.slot === slot);
          // Each camera language may have its own name. Languages without one show the default:
          // the English name, else any plain-ASCII name given, else the slot's default name.
          const given = Object.entries(r?.names ?? {}).filter(([, v]) => typeof v === 'string' && v.length > 0) as [string, string][];
          const ascii = given.find(([l, v]) => l === 'en' && /^[\x20-\x7e]+$/.test(v)) ?? given.find(([, v]) => /^[\x20-\x7e]+$/.test(v));
          const name = ascii?.[1] ?? GR3X_FILM_NAMES[i]; validateGr3xLookName(name);
          const own = Object.fromEntries(given.filter(([, v]) => v !== name));
          return { name, ...(Object.keys(own).length ? { names: own } : {}), ...(r?.preset ? { preset: r.preset } : {}), ...(r?.icon ? { icon: r.icon } : {}),
            // Round 6: Halation is set in the camera (each film has the line).
            ...(typeof r?.halation === 'number' && r.halation > 0 && filmCount === undefined ? { halation: r.halation as 1 | 2 } : {}) };
        }),
      } : undefined;
      if (options.adjSoftFocus && softFocus.length) throw new FirmwareError('bad-clarity', 'soft focus on the ADJ lever and on the clarity table cannot be combined');
      // Round 7 (as GR Mod 0.8.2: settings guard, date imprint by look, halation strength and colour):
      // every GR III 2.10 build but the black-and-white replicas and the legacy
      // nine-film builds without a film count; `guard: false` builds as round 6 did (as GR IV's option).
      // Round 8 (as GR Mod 0.8.4: the date imprint follows the camera and can add the look's name,
      // the Image Control order and hidden looks): every round 7 build, unless `gr3Round: 7` asks
      // for round 7's files (camera-tested T7).
      const round7 = options.guard !== false && !options.monoUnlock && (this.info.features.maxFilms ?? 9) >= GR3X_MAX_FILMS && (!looks || looks.filmCount !== undefined);
      const round8 = round7 && options.gr3Round !== 7;
      // Round 9: round 8 with the live view refreshed between films; `gr3Round: 8` builds round 8's files.
      const round9 = round8 && options.gr3Round !== 8;
      // Round 10 (the default from 0.8.5, camera-tested): GR IV's ways throughout (films as looks of their
      // own, ...); `gr3Round: 9` builds round 9's files.
      const round10 = round9 && options.gr3Round !== 9;
      if (options.lookLayout && !round8) throw new FirmwareError('bad-look-layout', 'the Image Control order needs a round 8 build');
      const lookLayout = options.lookLayout && !isGr3xFactoryLayout(options.lookLayout, filmCount ?? 0) ? options.lookLayout : undefined;
      // White balance per look (gr3x/wbperlook.ts): in the films' module of round 10, so with at least one film.
      if (options.wbPerLook !== undefined && typeof options.wbPerLook !== 'boolean') throw new FirmwareError('bad-edit', 'wbPerLook must be boolean');
      if (options.wbPerLook && !this.info.features.wbPerLook) throw new FirmwareError('bad-edit', 'white balance per look is not offered for this GR III / IIIx file');
      if (options.wbPerLook && (!round10 || !looks || looks.filmCount === undefined)) throw new FirmwareError('bad-edit', 'white balance per look needs at least one added film (round 10)');
      // The two Custom entries before the films (gr3x/custom-position.ts): with films, round 10.
      if (options.customsBeforeFilms !== undefined && typeof options.customsBeforeFilms !== 'boolean') throw new FirmwareError('bad-edit', 'customsBeforeFilms must be boolean');
      if (options.customsBeforeFilms && !this.info.features.customsBeforeFilms) throw new FirmwareError('bad-edit', 'the Custom entries before the films are not offered for this GR III / IIIx file');
      if (options.customsBeforeFilms && (!round10 || !looks || looks.filmCount === undefined)) throw new FirmwareError('bad-edit', 'the Custom entries before the films need at least one added film (round 10)');
      // The lists' order kept in the camera (gr3x/native/films.c -DLIVE_LAYOUT): with films, round 10.
      if (options.liveLayout !== undefined && typeof options.liveLayout !== 'boolean') throw new FirmwareError('bad-edit', 'liveLayout must be boolean');
      if (options.liveLayout && !this.info.features.liveLayout) throw new FirmwareError('bad-edit', 'the layout kept in the camera is not offered for this GR III / IIIx file');
      if (options.liveLayout && (!round10 || !looks || looks.filmCount === undefined)) throw new FirmwareError('bad-edit', 'the layout kept in the camera needs at least one added film (round 10)');
      // The order's screen in the still menu (gr3x/look-menu.ts): with the layout kept in the camera.
      if (options.lookMenu !== undefined && typeof options.lookMenu !== 'boolean') throw new FirmwareError('bad-edit', 'lookMenu must be boolean');
      if (options.lookMenu && !this.info.features.lookMenu) throw new FirmwareError('bad-edit', 'the look menu is not offered for this GR III / IIIx file');
      if (options.lookMenu && !options.liveLayout) throw new FirmwareError('bad-edit', 'the look menu needs the layout kept in the camera (liveLayout)');
      if (options.lookMenu && options.shutdownPictures?.length) throw new FirmwareError('bad-edit', 'the look menu cannot be combined with End Screen pictures yet');
      if (options.lookLayout) validateGr3xLookLayout(options.lookLayout, filmCount ?? 0);
      // After round 10: additions brought over from GR IV one by one (fw/gr3x/extras.ts).
      if (options.customGrid !== undefined && !Gr4Program111.aspect.validCustomGrid(options.customGrid)) throw new FirmwareError('bad-edit', 'custom grid: eight lines on or off for each style');
      if (options.halationSwitch !== undefined && filmCount === undefined) throw new FirmwareError('bad-edit', 'the halation switch needs at least one film');
      if (options.filmGrain !== undefined && typeof options.filmGrain !== 'boolean') throw new FirmwareError('bad-edit', 'filmGrain must be boolean');
      if (options.filmGrain && !this.info.features.filmGrain) throw new FirmwareError('bad-edit', 'the film grain needs GR III 2.10 / 2.20 / 2.21 or GR IIIx 1.60 / 1.70 / 1.71 firmware');
      if (options.halationAll !== undefined && typeof options.halationAll !== 'boolean') throw new FirmwareError('bad-edit', 'halationAll must be boolean');
      if (options.halationAll && !this.info.features.halationAll) throw new FirmwareError('bad-edit', 'halation for every look needs GR III 2.10 / 2.20 / 2.21 or GR IIIx 1.60 / 1.70 / 1.71 firmware');
      if (options.halationAll && filmCount === undefined) throw new FirmwareError('bad-edit', 'halation for every look needs at least one film');
      const extras = normalizeGr3xExtras({ ...(options.customGrid ? { customGrid: options.customGrid } : {}), ...(options.distanceFeet ? { distanceFeet: true } : {}), ...(options.batteryPercent ? { batteryPercent: true, ...(options.batteryDiag ? { batteryDiag: true } : {}) } : {}), ...(options.shadowLearn ? { shadowLearn: true } : {}),
        ...(options.ratioShade ? { ratioShade: true, ...(options.ratioShadeTone ? { ratioShadeTone: options.ratioShadeTone } : {}), ...(options.shadeMenu ? { shadeMenu: true } : {}) } : {}), ...(options.hdrGainMap ? { hdrGainMap: true } : {}),
        ...(options.halationSwitch !== undefined ? { halationSwitch: options.halationSwitch } : {}), ...(options.softFocusMenu ? { softFocusMenu: true } : {}), ...(options.movieExposure ? { movieExposure: true } : {}), ...(options.afDistance !== undefined ? { afDistance: options.afDistance } : {}), ...(options.constantLight ? { constantLight: true } : {}),
        ...(options.adjSlots !== undefined ? { adjSlots: options.adjSlots } : {}), ...(options.filmGrain ? { filmGrain: true } : {}), ...(options.halationAll ? { halationAll: true } : {}) });
      if (extras?.softFocusMenu && !options.adjSoftFocus) throw new FirmwareError('bad-edit', 'the soft focus menu line needs soft focus on the ADJ lever');
      if (extras && !round10) throw new FirmwareError('bad-edit', 'the additions after round 10 need a round 10 build');
      const r = await this.fixedGr3x(softFocus, looks, menu, !!options.adjSoftFocus, !!options.dateStamp,
        (options.shutdownPictures ?? []).map(p => ({ id: p.id, name: p.name, jpeg: p.jpeg })), 'submenu', 'submenu',
        { round7, round8, round9, round10, ...(lookLayout ? { lookLayout } : {}), ...(options.dimLightAf ? { dimLightAf: true } : {}), ...(options.wbPerLook ? { wbPerLook: true } : {}), ...(options.customsBeforeFilms ? { customsBeforeFilms: true } : {}), ...(options.liveLayout ? { liveLayout: true } : {}), ...(options.lookMenu ? { lookMenu: true } : {}), ...(extras ? { extras } : {}) });
      return { ...r, file: r.file.slice() };
    }
    if (this.layout === null || !this.info.capabilities.build) requireGr3xPort('custom firmware');
    const edits: SlotEdit[] = [];
    const cinemaHalation: Partial<Record<'CY' | 'CG', true>> = {};
    for (const r of requests) {
      if (r.slot !== 'CY' && r.slot !== 'CG') throw new FirmwareError('bad-edit', 'IIIx film slot is not a GR IV slot');
      if (r.halation !== undefined && r.halation !== false) {
        if (r.halation !== true) throw new FirmwareError('bad-halation', `${r.slot}: halation is on or off`);
        if (!r.preset) throw new FirmwareError('bad-halation', `${r.slot}: halation needs a preset`);
        cinemaHalation[r.slot] = true;
      }
      const e: SlotEdit = { slot: r.slot };
      if (r.preset) e.color = { matrixQ13: r.preset.matrixQ13, curves: r.preset.curves, ...(r.preset.postQ9 ? { postQ9: r.preset.postQ9 } : {}) };
      if (r.icon) e.icon = r.icon;
      if (r.names && Object.keys(r.names).length > 0) e.names = r.names;
      if (e.color || e.icon || e.names) edits.push(e);
    }
    const clarity: ClarityEdit[] = softFocus.map((f) => {
      if (!f || !this.g4.SOFT_FOCUS_LEVELS.includes(f.level)) throw new FirmwareError('bad-clarity', `soft focus cannot go on clarity ${String(f && f.level)}`);
      if (!this.g4.SOFT_FOCUS_STRENGTHS.includes(f.strength)) throw new FirmwareError('bad-clarity', `unknown soft focus strength ${String(f.strength)}`);
      return { level: f.level, gains: this.g4.SOFT_FOCUS_GAINS[f.strength] };
    });
    const adjSoftFocus = !!(options && options.adjSoftFocus);
    const dateStamp = !!(options && options.dateStamp);
    const monoUnlock = !!(options && options.monoUnlock);
    const extraSlots = options && options.extraSlots ? options.extraSlots : [];
    const pictures = options && options.shutdownPictures ? options.shutdownPictures : [];
    const lookLayout = options && options.lookLayout ? options.lookLayout : undefined;
    const directFlash = !!(options && options.directFlash);
    const adjSlots = options && options.adjSlots !== undefined ? options.adjSlots : 5;
    if (!(Number.isInteger(adjSlots) && adjSlots >= 5 && adjSlots <= 8)) throw new FirmwareError('bad-edit', 'ADJ lever slots: 5 to 8');
    if (adjSlots > 5 && clarity.length > 0) throw new FirmwareError('bad-clarity', 'more ADJ slots cannot be combined with the clarity-table soft focus of 0.4.x');
    const hdrGainMap = !!(options && options.hdrGainMap);
    // 0.8.11, GR IV 1.20: exposure preview; soft focus's still-menu line with soft focus.
    const exposurePreview = !!(options && options.exposurePreview);
    const on120 = !!this.info.features.exposurePreview;
    if (exposurePreview && !on120) throw new FirmwareError('bad-edit', 'exposure preview needs GR IV firmware 1.20');
    if (exposurePreview && clarity.length > 0) throw new FirmwareError('bad-clarity', 'exposure preview cannot be combined with the clarity-table soft focus of 0.4.x');
    const softFocusMenu = adjSoftFocus && on120;
    const batteryPercent = !!(options && options.batteryPercent);
    if (batteryPercent && !this.info.features.batteryPercent) throw new FirmwareError('bad-edit', 'the battery percentage needs GR IV firmware 1.11, 1.20 or 1.21');
    if (batteryPercent && clarity.length > 0) throw new FirmwareError('bad-clarity', 'the battery percentage cannot be combined with the clarity-table soft focus of 0.4.x');
    if (options && options.customGrid !== undefined && !Gr4Program111.aspect.validCustomGrid(options.customGrid)) throw new FirmwareError('bad-edit', 'custom grid: eight lines on or off for each style');
    const customGrid = options && options.customGrid && !Gr4Program111.aspect.isCameraGrid(options.customGrid) ? { g3: [...options.customGrid.g3], g4: [...options.customGrid.g4] } : undefined;
    if (customGrid && !this.info.features.customGrid) throw new FirmwareError('bad-edit', 'custom grid lines need GR IV firmware 1.11, 1.20 or 1.21');
    if (customGrid && clarity.length > 0) throw new FirmwareError('bad-clarity', 'custom grid lines cannot be combined with the clarity-table soft focus of 0.4.x');
    if (options && options.framing !== undefined) {
      const problem = framingProblem(options.framing);
      if (problem) throw new FirmwareError('bad-edit', `framing guides: ${problem}`);
    }
    const framing = options && options.framing && framingValues(options.framing).length > 0 ? (JSON.parse(JSON.stringify(options.framing)) as FramingGuides) : undefined;
    if (framing && !this.info.features.framing) throw new FirmwareError('bad-edit', 'framing guides need GR IV firmware 1.20 or 1.21');
    if (framing && customGrid) throw new FirmwareError('bad-edit', 'custom grid lines and framing guides cannot be combined');
    if (framing && clarity.length > 0) throw new FirmwareError('bad-clarity', 'framing guides cannot be combined with the clarity-table soft focus of 0.4.x');
    // GR IV 1.20 / 1.21: the shade comes with every added ratio, how dark is chosen in the camera.
    const shadeMenu = !!this.info.features.shadeMenu;
    const ratioShade = (shadeMenu ? !(options && options.shadeOff) : !!(options && options.ratioShade)) && ratios.length > 0;
    if (ratioShade && !this.info.features.ratioShade) throw new FirmwareError('bad-edit', 'the live-view shade needs GR IV firmware 1.11, 1.20 or 1.21');
    const ratioShadeTone = ratioShade && !shadeMenu && options.ratioShadeTone && options.ratioShadeTone !== 'dark' ? options.ratioShadeTone : undefined;
    if (ratioShadeTone && !Gr4Program111.aspect.SHADE_TONES.includes(ratioShadeTone)) throw new FirmwareError('bad-edit', 'unknown shade tone');
    if (options && options.shadowLearn !== undefined && typeof options.shadowLearn !== 'boolean') throw new FirmwareError('bad-edit', 'shadowLearn must be boolean');
    const shadowLearn = !!(options && options.shadowLearn);
    if (shadowLearn && !this.info.features.shadowLearn) throw new FirmwareError('bad-edit', 'the learned shadow correction needs GR IV firmware 1.11, 1.20 or 1.21');
    if (shadowLearn && clarity.length > 0) throw new FirmwareError('bad-clarity', 'the learned shadow correction cannot be combined with the clarity-table soft focus of 0.4.x');
    if (options && options.filmGrain !== undefined && typeof options.filmGrain !== 'boolean') throw new FirmwareError('bad-edit', 'filmGrain must be boolean');
    const filmGrain = !!(options && options.filmGrain);
    if (filmGrain && !this.info.features.filmGrain) throw new FirmwareError('bad-edit', 'the film grain needs GR IV firmware 1.20 or 1.21');
    if (filmGrain && clarity.length > 0) throw new FirmwareError('bad-clarity', 'the film grain cannot be combined with the clarity-table soft focus of 0.4.x');
    if (options && options.flashTtl !== undefined && typeof options.flashTtl !== 'boolean') throw new FirmwareError('bad-edit', 'flashTtl must be boolean');
    const flashTtl = !!(options && options.flashTtl);
    if (flashTtl && !this.info.features.flashTtl) throw new FirmwareError('bad-edit', 'flash TTL needs GR IV firmware 1.20 or 1.21');
    if (flashTtl && clarity.length > 0) throw new FirmwareError('bad-clarity', 'flash TTL cannot be combined with the clarity-table soft focus of 0.4.x');
    if (options && options.videoAf !== undefined && typeof options.videoAf !== 'boolean') throw new FirmwareError('bad-edit', 'videoAf must be boolean');
    const videoAf = !!(options && options.videoAf);
    if (videoAf && !this.info.features.videoAf) throw new FirmwareError('bad-edit', 'the movie AF needs GR IV firmware 1.20 or 1.21');
    if (videoAf && clarity.length > 0) throw new FirmwareError('bad-clarity', 'the movie AF cannot be combined with the clarity-table soft focus of 0.4.x');
    if (options && options.awbLearn !== undefined && typeof options.awbLearn !== 'boolean') throw new FirmwareError('bad-edit', 'awbLearn must be boolean');
    const awbLearn = !!(options && options.awbLearn);
    if (awbLearn && !this.info.features.awbLearn) throw new FirmwareError('bad-edit', 'the learned white balance needs GR IV firmware 1.20 or 1.21');
    if (awbLearn && clarity.length > 0) throw new FirmwareError('bad-clarity', 'the learned white balance cannot be combined with the clarity-table soft focus of 0.4.x');
    if (options && options.movieExposure !== undefined && typeof options.movieExposure !== 'boolean') throw new FirmwareError('bad-edit', 'movieExposure must be boolean');
    const movieExposure = !!(options && options.movieExposure);
    if (movieExposure && !this.info.features.movieExposure) throw new FirmwareError('bad-edit', 'the exposure modes for movies need GR IV firmware 1.20 or 1.21');
    if (movieExposure && clarity.length > 0) throw new FirmwareError('bad-clarity', 'the exposure modes for movies cannot be combined with the clarity-table soft focus of 0.4.x');
    if (options && options.constantLight !== undefined && typeof options.constantLight !== 'boolean') throw new FirmwareError('bad-edit', 'constantLight must be boolean');
    const constantLight = !!(options && options.constantLight);
    if (constantLight && !this.info.features.constantLight) throw new FirmwareError('bad-edit', 'Constant Light needs GR IV firmware 1.20 or 1.21');
    if (constantLight && clarity.length > 0) throw new FirmwareError('bad-clarity', 'Constant Light cannot be combined with the clarity-table soft focus of 0.4.x');
    const added = (name: 'sensorShift' | 'movie4k' | 'movieSr' | 'distanceFeet' | 'subjectAf' | 'lockProtect' | 'afDistance' | 'handheldNight', what: string): boolean => {
      if (options && options[name] !== undefined && typeof options[name] !== 'boolean') throw new FirmwareError('bad-edit', `${name} must be boolean`);
      const on = !!(options && options[name]);
      if (on && !this.info.features[name]) throw new FirmwareError('bad-edit', `${what} needs GR IV firmware 1.20 or 1.21`);
      if (on && clarity.length > 0) throw new FirmwareError('bad-clarity', `${what} cannot be combined with the clarity-table soft focus of 0.4.x`);
      return on;
    };
    const sensorShift = added('sensorShift', 'Sensor Shift');
    const movie4k = added('movie4k', '4K movie recording');
    const movieSr = added('movieSr', 'the sensor-shift shake reduction for movies');
    const distanceFeet = added('distanceFeet', 'distances in feet');
    if (options && options.hlgPhoto !== undefined && typeof options.hlgPhoto !== 'boolean') throw new FirmwareError('bad-edit', 'hlgPhoto must be boolean');
    const hlgPhoto = !!(options && options.hlgPhoto);
    if (hlgPhoto && !this.info.features.hlgPhoto) throw new FirmwareError('bad-edit', 'HLG Photo needs GR IV firmware 1.11, 1.20 or 1.21');
    if (hlgPhoto && clarity.length > 0) throw new FirmwareError('bad-clarity', 'HLG Photo cannot be combined with the clarity-table soft focus of 0.4.x');
    const totalExtraSlots = extraSlots.length + (hlgPhoto ? 1 : 0);
    if (totalExtraSlots > this.g4.aspect.MAX_EXTRA_SLOTS) throw new FirmwareError('too-many-slots', `at most ${this.g4.aspect.MAX_EXTRA_SLOTS} slots can be added (HLG Photo uses 1 slot)`);
    if (options && options.wbPerLook !== undefined && typeof options.wbPerLook !== 'boolean') throw new FirmwareError('bad-edit', 'wbPerLook must be boolean');
    const wbPerLook = !!(options && options.wbPerLook);
    if (wbPerLook && !this.info.features.wbPerLook) throw new FirmwareError('bad-edit', 'white balance per look needs GR IV firmware 1.20 or 1.21');
    if (wbPerLook && totalExtraSlots === 0) throw new FirmwareError('bad-edit', 'white balance per look needs at least one added Image Control slot');
    if (options && options.halationSwitch !== undefined) throw new FirmwareError('bad-edit', 'halationSwitch is GR III / IIIx\'s (GR IV: halationAll)');
    if (options && options.halationAll !== undefined && typeof options.halationAll !== 'boolean') throw new FirmwareError('bad-edit', 'halationAll must be boolean');
    const halationAll = !!(options && options.halationAll);
    if (halationAll && !this.info.features.halationAll) throw new FirmwareError('bad-edit', 'halation for every look needs GR IV firmware 1.20 or 1.21');
    if (halationAll && totalExtraSlots === 0) throw new FirmwareError('bad-edit', 'halation for every look needs at least one added Image Control slot');
    const subjectAf = added('subjectAf', 'subject recognition');
    const lockProtect = added('lockProtect', 'the lock button\'s Protect');
    const afDistance = added('afDistance', 'the focus distance display');
    const handheldNight = added('handheldNight', 'Handheld Night');
    if (options.theme !== undefined && options.theme !== 'original' && options.theme !== 'modern') throw new FirmwareError('bad-edit', 'theme must be original or modern');
    const modernTheme = options.theme === 'modern';
    if (modernTheme && !this.info.features.modernTheme) throw new FirmwareError('bad-edit', 'the Modern theme needs GR IV firmware 1.20 or 1.21');
    if (modernTheme && clarity.length > 0) throw new FirmwareError('bad-clarity', 'the Modern theme cannot be combined with the clarity-table soft focus of 0.4.x');
    if (modernTheme && adjSlots > 5) throw new FirmwareError('bad-edit', 'the Modern theme cannot be combined with more than five ADJ lever slots yet');
    if (hdrGainMap && clarity.length > 0) throw new FirmwareError('bad-clarity', 'the HDR gain map cannot be combined with the clarity-table soft focus of 0.4.x');
    if (directFlash && clarity.length > 0) throw new FirmwareError('bad-clarity', 'Direct Flash cannot be combined with the clarity-table soft focus of 0.4.x');
    if (pictures.length > 0 && clarity.length > 0) throw new FirmwareError('bad-clarity', 'power-off pictures cannot be combined with the clarity-table soft focus of 0.4.x');
    if (adjSoftFocus && clarity.length > 0) throw new FirmwareError('bad-clarity', 'soft focus on the ADJ lever and on the clarity table cannot be combined');
    if (dateStamp && clarity.length > 0) throw new FirmwareError('bad-clarity', 'the date imprint cannot be combined with the clarity-table soft focus of 0.4.x');
    if (extraSlots.length > 0 && clarity.length > 0) throw new FirmwareError('bad-clarity', 'added slots cannot be combined with the clarity-table soft focus of 0.4.x');
    if (edits.length === 0 && ratios.length === 0 && clarity.length === 0 && !adjSoftFocus && !dateStamp && !monoUnlock && extraSlots.length === 0 && !hlgPhoto && pictures.length === 0 && !lookLayout && !directFlash && adjSlots === 5 && !hdrGainMap && !exposurePreview && !filmGrain && !shadowLearn && !flashTtl && !videoAf && !awbLearn && !constantLight && !options.brightAuto && !batteryPercent && !customGrid && !framing && !movieExposure && !sensorShift && !movie4k && !movieSr && !distanceFeet && !subjectAf && !lockProtect && !modernTheme && !afDistance && !handheldNight) throw new FirmwareError('bad-edit', 'nothing to change');
    if (Object.keys(cinemaHalation).length > 0 && clarity.length > 0) throw new FirmwareError('bad-clarity', 'halation cannot be combined with the clarity-table soft focus of 0.4.x');
    const features = { ...(options.brightAuto ? { brightAuto: options.brightAuto } : {}), adjSoftFocus, guard: clarity.length === 0 && options.guard !== false, ...(Object.keys(cinemaHalation).length > 0 ? { cinemaHalation } : {}), ...(dateStamp ? { dateStamp } : {}), ...(monoUnlock ? { monoUnlock } : {}), ...(extraSlots.length > 0 ? { extraSlots } : {}), ...(hlgPhoto ? { hlgPhoto } : {}), ...(pictures.length > 0 ? { shutdown: { pictures, factory: this.g4.aspect.factoryShutdownJpegs(this.decoded) } } : {}), ...(lookLayout ? { lookLayout } : {}), ...(directFlash ? { directFlash } : {}), ...(adjSlots > 5 ? { adjSlots } : {}), ...(hdrGainMap ? { hdrGainMap } : {}), ...(exposurePreview ? { exposurePreview } : {}), ...(softFocusMenu ? { softFocusMenu } : {}), ...(batteryPercent ? { batteryPercent } : {}), ...(customGrid ? { customGrid } : {}), ...(framing ? { framing } : {}), ...(ratioShade ? { ratioShade } : {}), ...(ratioShadeTone ? { ratioShadeTone } : {}), ...(shadowLearn ? { shadowLearn } : {}), ...(filmGrain ? { filmGrain } : {}), ...(flashTtl ? { flashTtl } : {}), ...(videoAf ? { videoAf } : {}), ...(awbLearn ? { awbLearn } : {}), ...(movieExposure ? { movieExposure } : {}), ...(constantLight ? { constantLight } : {}), ...(sensorShift ? { sensorShift } : {}), ...(movie4k ? { movie4k } : {}), ...(movieSr ? { movieSr } : {}), ...(distanceFeet ? { distanceFeet } : {}) , ...(wbPerLook ? { wbPerLook } : {}), ...(halationAll ? { halationAll } : {}), ...(subjectAf ? { subjectAf } : {}), ...(lockProtect ? { lockProtect } : {}), ...(modernTheme ? { modernTheme } : {}), ...(afDistance ? { afDistance } : {}), ...(handheldNight ? { handheldNight } : {}) };
    const test = {
      ...(options && options.dateStampFixed ? { dateStampFixed: options.dateStampFixed, dateStampDiag: !!options.dateStampDiag } : {}),
      ...(options && options.halationDiag ? { halationDiag: true } : {}),
      ...(options && options.hdrDiag ? { hdrDiag: true } : {}),
      ...(options && options.exposurePreviewOff ? { exposurePreviewOff: true } : {}),
      ...(flashTtl && options.flashTtlFiles ? { flashTtlFiles: true } : {}),
      ...(batteryPercent && options.batteryDiag ? { batteryDiag: true } : {}),
    };
    const { decoded: _decoded, ...rest } = await this.g4.buildFirmware(this.raw, edits, ratios, clarity, features, test);
    return rest;
  }

  /**
   * Encode a 720x480 RGB picture as a power-off image for `model`: same length, sampling and
   * structure as the factory file. A picture that is too plain to fill the file gets a little
   * grain; one that is too detailed for it is softened. Throws `JpegError('unreachable-size')` if
   * neither helps.
   */
  /** A 720 x 480 RGB picture as a power-off picture of the camera menu, in this firmware's format
   * (GR IV: 4:2:2; GR III: 4:2:0 like its own end-screen pictures). */
  encodeMenuPicture(rgb: Uint8Array, onProgress?: (f: number) => void): Uint8Array {
    return this.info.family === 'gr3x' ? encodeGr3xPicture(rgb, onProgress) : this.g4.encodeShutdownPicture(rgb, onProgress);
  }

  encodeShutdownImage(rgb: Uint8Array, model: CameraModel, onProgress?: (f: number) => void): ShutdownImage {
    if (!this.info.capabilities.wallpaper) requireGr3xPort('power-off images');
    const res = this.info.models.includes(model) ? this.info.shutdown[model] : undefined;
    if (!res) throw new FirmwareError('unexpected-layout', `no power-off image for ${model} in this firmware`);
    if (rgb.length !== SHUTDOWN_W * SHUTDOWN_H * 3) throw new JpegError('bad-input', 'picture must be 720x480 RGB');
    const base = { width: SHUTDOWN_W, height: SHUTDOWN_H, sampling: res.sampling, byteLength: res.size };
    const attempt = (pix: Uint8Array) => encodeExactJpeg(pix, { ...base, onProgress });
    const finish = (data: Uint8Array, quality: number, grain: number, soften: number): ShutdownImage => {
      const chk = checkShutdownJpeg(data, { byteLength: res.size, sampling: res.sampling });
      if (!chk.ok) throw new JpegError('corrupt', `self-check failed: ${chk.problems.join('; ')}`);
      return { data, quality, grain, soften, preview: decodeBaselineJpeg(data).rgb };
    };
    let first: JpegError | null = null;
    try {
      const r = attempt(rgb);
      return finish(r.data, r.quality, 0, 0);
    } catch (e) {
      if (!(e instanceof JpegError) || e.code !== 'unreachable-size') throw e;
      first = e;
    }
    if (first.details.maxBytes !== undefined) {
      for (const amp of [1, 2, 3, 4, 6, 8]) {
        try {
          const r = attempt(withGrain(rgb, amp));
          return finish(r.data, r.quality, amp, 0);
        } catch (e) {
          if (!(e instanceof JpegError) || e.code !== 'unreachable-size') throw e;
          if (e.details.minBytes !== undefined) break; // overshot: now too detailed
        }
      }
    } else if (first.details.minBytes !== undefined && first.details.minBytes > res.size) {
      for (const radius of [1, 2, 3, 5, 8, 12]) {
        try {
          const r = attempt(boxBlur(rgb, SHUTDOWN_W, SHUTDOWN_H, radius));
          return finish(r.data, r.quality, 0, radius);
        } catch (e) {
          if (!(e instanceof JpegError) || e.code !== 'unreachable-size') throw e;
          if (e.details.maxBytes !== undefined) break;
        }
      }
    } else {
      // the search ran out of trials: a different seed usually lands
      for (const seed of [2, 3, 5, 7]) {
        try {
          const r = encodeExactJpeg(rgb, { ...base, seed, onProgress });
          return finish(r.data, r.quality, 0, 0);
        } catch (e) {
          if (!(e instanceof JpegError) || e.code !== 'unreachable-size') throw e;
        }
      }
    }
    throw first;
  }

  /** The factory power-off image of `model`, decoded, for display. */
  factoryShutdownPreview(model: CameraModel): { rgb: Uint8Array; width: number; height: number } | null {
    const res = this.info.models.includes(model) ? this.info.shutdown[model] : undefined;
    if (!res) return null;
    return decodeBaselineJpeg(res.data);
  }

  rotationScript(model: CameraModel, count: number): string {
    if (!this.info.capabilities.wallpaper) requireGr3xPort('startup scripts');
    const res = this.info.models.includes(model) ? this.info.shutdown[model] : undefined;
    if (!res) throw new FirmwareError('unexpected-layout', `no power-off image for ${model} in this firmware`);
    return rotationScript({ model, size: res.size, count });
  }
}
