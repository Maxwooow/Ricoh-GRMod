// SPDX-License-Identifier: GPL-2.0-only
/**
 * GR III 2.10 / IIIx 1.60: additions brought over from GR IV after round 10 ("extras"). Each is
 * asked for on its own and recorded in the build recipe (ratio-recipe.ts) only when it is there, so
 * a build without any is byte for byte what it was. They need round 10 (its RAM words and settings
 * scaffold).
 */
import { isCameraGrid, validCustomGrid } from '../aspect/grid';
import type { CustomGrid } from '../aspect/grid';
import { FirmwareError } from '../types';

export interface Gr3xExtras {
  /** Which lines the camera's 3x3 and 4x4 grid styles draw (grid.ts); never the camera's own grids. */
  customGrid?: CustomGrid;
  /** Snap Focus Distance and the manual focus scale in feet and inches (units.ts). */
  distanceFeet?: true;
  /** The battery icon shows the charge in steps of 10 % (battery.ts); batteryDiag: "?" / "!" instead of the camera's icon (test builds). */
  batteryPercent?: true;
  batteryDiag?: true;
  /** Shadow Correction's Auto set by GR IV's learned model (shadowml.ts). */
  shadowLearn?: true;
  /** Matte live view of the added ratios (matte.ts): the whole 3:2 frame, the part outside the ratio darkened. */
  ratioShade?: true;
  /** Its tone, chosen when the firmware is built; 'dark' (black at 50 %, the default) is left out. */
  ratioShadeTone?: 'light';
  /** Its brightness chosen in the camera instead (a line of the still menu: black, 50 %, 25 %, none; matte.ts). */
  shadeMenu?: true;
  /** An HDR gain map in every JPEG (hdrgain.ts), switched by a line of the still menu (HDR, after Color Space; On by default). */
  hdrGainMap?: true;
  /** Halation as one switch for the films (halation-switch.ts): true every film with GR Mod 0.9's
   * halation (white's diffusion filter), false none; absent: round 10's films as they are. */
  halationSwitch?: boolean;
  /** Soft focus (ADJ, needs `adjSoftFocus`) also a line of the still menu (menu-lines.ts). */
  softFocusMenu?: true;
  /** Movies in the exposure mode of the mode dial, with the still's values on the movie screen (movieexp.ts). Experimental. */
  movieExposure?: true;
  /** The focus distance while autofocusing (afdist.ts): the distance scale in the autofocus settings while an
   * autofocus is asked for, the distance under the focus frame (in feet with `distanceFeet`). */
  afDistance?: true;
  /** Constant Light (lamp.ts): the front lamp kept lit, a line of the still menu (not a setting: off at start). */
  constantLight?: true;
  /** More ADJ lever slots (adjslots.ts): 6, 7 or 8 instead of the camera's five (5, the camera's, is left out). */
  adjSlots?: 6 | 7 | 8;
  /** Halation for the camera's colour looks too (halation-all.ts): needs films; the films' switch on (0.9 halation). */
  halationAll?: true;
  /** GR Mod's film grain in place of the camera's Grain Effect (grain.ts): the black-and-white looks' Grain Effect row. */
  filmGrain?: true;
}

/** The extras as they are built and recorded: validated, defaults left out; undefined for none. */
export function normalizeGr3xExtras(x: unknown): Gr3xExtras | undefined {
  if (x === undefined || x === null) return undefined;
  if (typeof x !== 'object') throw new FirmwareError('bad-edit', 'IIIx extras');
  const e = x as Record<string, unknown>, out: Gr3xExtras = {};
  for (const k of Object.keys(e)) if (k !== 'customGrid' && k !== 'distanceFeet' && k !== 'batteryPercent' && k !== 'batteryDiag' && k !== 'shadowLearn' && k !== 'ratioShade' && k !== 'ratioShadeTone' && k !== 'hdrGainMap' && k !== 'halationSwitch' && k !== 'softFocusMenu' && k !== 'movieExposure' && k !== 'afDistance' && k !== 'constantLight' && k !== 'shadeMenu' && k !== 'adjSlots' && k !== 'filmGrain' && k !== 'halationAll') throw new FirmwareError('bad-edit', `IIIx extras: unknown addition ${k}`);
  if (e.customGrid !== undefined) {
    if (!validCustomGrid(e.customGrid)) throw new FirmwareError('bad-edit', 'custom grid: eight lines on or off for each style');
    if (!isCameraGrid(e.customGrid)) out.customGrid = { g3: [...e.customGrid.g3], g4: [...e.customGrid.g4] };
  }
  if (e.distanceFeet !== undefined && typeof e.distanceFeet !== 'boolean') throw new FirmwareError('bad-edit', 'distanceFeet must be boolean');
  if (e.distanceFeet === true) out.distanceFeet = true;
  for (const k of ['batteryPercent', 'batteryDiag'] as const) if (e[k] !== undefined && typeof e[k] !== 'boolean') throw new FirmwareError('bad-edit', `${k} must be boolean`);
  if (e.batteryDiag === true && e.batteryPercent !== true) throw new FirmwareError('bad-edit', 'batteryDiag is a variant of batteryPercent');
  if (e.batteryPercent === true) out.batteryPercent = true;
  if (e.batteryDiag === true) out.batteryDiag = true;
  if (e.shadowLearn !== undefined && typeof e.shadowLearn !== 'boolean') throw new FirmwareError('bad-edit', 'shadowLearn must be boolean');
  if (e.shadowLearn === true) out.shadowLearn = true;
  if (e.ratioShade !== undefined && typeof e.ratioShade !== 'boolean') throw new FirmwareError('bad-edit', 'ratioShade must be boolean');
  if (e.ratioShadeTone !== undefined && e.ratioShadeTone !== 'dark' && e.ratioShadeTone !== 'light') throw new FirmwareError('bad-edit', 'unknown shade tone');
  if (e.ratioShade === true) out.ratioShade = true;
  if (e.shadeMenu !== undefined && typeof e.shadeMenu !== 'boolean') throw new FirmwareError('bad-edit', 'shadeMenu must be boolean');
  if (e.shadeMenu === true && e.ratioShade !== true) throw new FirmwareError('bad-edit', 'the matte brightness line needs the matte (ratioShade)');
  if (e.shadeMenu === true && e.ratioShadeTone === 'light') throw new FirmwareError('bad-edit', 'the matte brightness is chosen in the camera with shadeMenu, not when the firmware is built');
  if (e.ratioShade === true && e.ratioShadeTone === 'light') out.ratioShadeTone = 'light';
  if (e.shadeMenu === true) out.shadeMenu = true;
  if (e.hdrGainMap !== undefined && typeof e.hdrGainMap !== 'boolean') throw new FirmwareError('bad-edit', 'hdrGainMap must be boolean');
  if (e.hdrGainMap === true) out.hdrGainMap = true;
  if (e.halationSwitch !== undefined && typeof e.halationSwitch !== 'boolean') throw new FirmwareError('bad-edit', 'halationSwitch must be boolean');
  if (typeof e.halationSwitch === 'boolean') out.halationSwitch = e.halationSwitch;
  if (e.softFocusMenu !== undefined && typeof e.softFocusMenu !== 'boolean') throw new FirmwareError('bad-edit', 'softFocusMenu must be boolean');
  if (e.softFocusMenu === true) out.softFocusMenu = true;
  if (e.movieExposure !== undefined && typeof e.movieExposure !== 'boolean') throw new FirmwareError('bad-edit', 'movieExposure must be boolean');
  if (e.movieExposure === true) out.movieExposure = true;
  if (e.afDistance !== undefined && typeof e.afDistance !== 'boolean') throw new FirmwareError('bad-edit', 'afDistance must be boolean');
  if (e.afDistance === true) out.afDistance = true;
  if (e.constantLight !== undefined && typeof e.constantLight !== 'boolean') throw new FirmwareError('bad-edit', 'constantLight must be boolean');
  if (e.constantLight === true) out.constantLight = true;
  if (e.adjSlots !== undefined && !(e.adjSlots === 5 || e.adjSlots === 6 || e.adjSlots === 7 || e.adjSlots === 8)) throw new FirmwareError('bad-edit', 'adjSlots: 5 to 8 ADJ lever slots');
  if (e.adjSlots === 6 || e.adjSlots === 7 || e.adjSlots === 8) out.adjSlots = e.adjSlots;
  if (e.filmGrain !== undefined && typeof e.filmGrain !== 'boolean') throw new FirmwareError('bad-edit', 'filmGrain must be boolean');
  if (e.filmGrain === true) out.filmGrain = true;
  if (e.halationAll !== undefined && typeof e.halationAll !== 'boolean') throw new FirmwareError('bad-edit', 'halationAll must be boolean');
  if (e.halationAll === true && e.halationSwitch === false) throw new FirmwareError('bad-edit', 'halationAll needs the films\' halation (halationSwitch not false)');
  if (e.halationAll === true) out.halationAll = true;
  return Object.keys(out).length ? out : undefined;
}
