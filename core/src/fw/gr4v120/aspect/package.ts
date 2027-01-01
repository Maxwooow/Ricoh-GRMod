// SPDX-License-Identifier: GPL-2.0-only
/**
 * Put an RTOS image and ICONBIN data that have grown (see `build.ts`) into the decoded payload.
 *
 * RTOS, and ICONBIN when icons were added, grow by a whole number of container frames (0x6000
 * bytes; ICONBIN may also stay as it is), zero-padded, so that
 * the container can be rebuilt from official frames and full-length stored frames only. The end of
 * the new RTOS section holds, in this order: zero padding, a small record of the added ratios
 * (so that the program can recognise and re-create its own files), and one word that keeps the
 * 32-bit sum of the whole payload at zero. The payload's own last word is therefore unchanged.
 *
 *   ... appended code and data | 00 .. 00 | record | u32 record length | "GRMODAR<n>" | u32 sum word
 *
 * <n> is the build revision (`BuildRevision` in `build.ts`): which additions of this program the
 * appended code holds. Up to revision 2 the record lists 1 to 8 ratios. From revision 3 it may list
 * none, and one more byte follows the ratios: the other additions (bit 0: soft focus on the ADJ
 * lever, bit 1: date imprint, bit 2: monochrome looks, bit 3: added Image Control slots, in which
 * case their number follows in one more byte; bit 4: power-off pictures, their number follows in
 * one more byte; the data of both is read back from the image itself; bit 5: the settings guard;
 * bit 6 (0.8.4): an Image Control menu order / hidden looks (`looks.ts`): u8 n, the n styles in
 * menu order, u8 h, the h hidden styles; bit 7 (0.8.4): Direct Flash (`directflash.ts`)). Then
 * (0.8.6) one more byte of additions, where earlier builds have their zero padding: bit 0, the HDR
 * gain map (`hdrgain.ts`); bit 1, ADJ lever slots (`adjslots.ts`), their number (6..8) follows in
 * one more byte. Bit 2: a following bright-Auto curve byte (1 bright, 2 balanced). Bit 5: the learned
 * Auto for Shadow Correction (`shadowml.ts`); bit 6: GR Mod's film grain (`grain.ts`; bits 3 and 4
 * are exposure preview's). Bit 7: a third byte of additions follows, after those bytes: bit 0, live
 * view of the added ratios with the whole frame and the part outside darkened (`shade.ts`); bit 1,
 * its lighter colour ('light'); bit 2, the battery percentage (`battery.ts`); bit 3, custom grid
 * lines (`grid.ts`), followed by two bytes, the 3x3 and the 4x4 style's lines (line i in bit i);
 * bit 4, pre-flash (TTL) metering for a GF-2 class flash (`flttl.ts`); bit 5, movie AF driven by the
 * phase data (`videoaf.ts`); bit 6, the learned auto white balance (`awb2.ts`). Fourth byte (after the third and the
 * grid's two bytes, when not zero): bit 6, subject recognition for photo AF (`subjectaf.ts`). Fifth byte (bit 7 of the
 * fourth): bit 3, Handheld Night (`handnight.ts`); bit 4, the focus distance while autofocusing (`afdist.ts`); bit 5,
 * interface theme Modern (`uiskin/`).
 * A build without them reads as before; earlier programs do not take a record with
 * this byte set.
 *
 * Power-off pictures (`shutdown.ts`) also add files to the RES section, the last one: their records
 * (two container frames each) are inserted after RES_ANCHOR, and the section's file count grows.
 */
import { FRAME_SIZE, sectionsOf, sum32 } from '../../container';
import type { Insertion, Section } from '../../container';
import { FirmwareError } from '../../types';
import type { Range } from '../../types';
import { MAX_CUSTOM_RATIOS, OFFICIAL_ICONBIN_LENGTH, OFFICIAL_RTOS_LENGTH } from './build';
import type { AspectResult, BuildRevision, ExtensionFeatures, RatioSpec } from './build';
import { MAX_EXTRA_SLOTS } from './slots';
import { gridByte, gridLinesOf, isCameraGrid } from './grid';
import { decodeFramingGuides, encodeFramingGuides, framingValues } from './framing';
import { ADJ_SLOTS_MAX } from './adjslots';
import { RES_ANCHOR, SHUTDOWN_MAX_PICTURES, shutdownFiles } from './shutdown';
import { readRes, resRecords } from './res';
import { adr } from '../target';

const MAGIC_STEM = 'GRMODAR';
const MAGIC_LENGTH = MAGIC_STEM.length + 1;
const TRAILER_FIXED = 4 + MAGIC_LENGTH + 4;
const magicOf = (revision: BuildRevision): string => MAGIC_STEM + String(revision);

function fail(code: string, message: string): never {
  throw new FirmwareError(code, message);
}

function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (!(c >= 0x20 && c <= 0x7e)) fail('bad-name', 'only printable ASCII can be recorded');
    out[i] = c;
  }
  return out;
}

const FEATURE_ADJ_SOFT_FOCUS = 1;
const FEATURE_DATE_STAMP = 2;
const FEATURE_MONO_UNLOCK = 4;
const FEATURE_EXTRA_SLOTS = 8;
const FEATURE_SHUTDOWN = 16;
/** The settings guard (`guard.ts`), in every build from 0.8.2 on. */
const FEATURE_GUARD = 32;
/** Image Control menu order and hidden looks (`looks.ts`), 0.8.4. */
const FEATURE_LOOK_LAYOUT = 64;
/** Direct Flash (`directflash.ts`), 0.8.4. */
const FEATURE_DIRECT_FLASH = 128;
/** Second feature byte (0.8.6). */
const FEATURE2_HDR_GAIN_MAP = 1;

/** Second feature byte: bit 1, ADJ lever slots (`adjslots.ts`; bit 0 is the HDR gain map's). */
const FEATURE2_ADJ_SLOTS = 2;
/** A following byte selects 1 = bright or 2 = balanced. */
const FEATURE2_BRIGHT_AUTO = 4;
/** Second feature byte (0.8.11): bit 3 exposure preview, bit 4 soft focus's still-menu line (`exposure.ts`). */
const FEATURE2_EXPOSURE_PREVIEW = 8;
const FEATURE2_SOFT_FOCUS_MENU = 16;
/** Second feature byte: bit 5, the learned Auto for Shadow Correction (`shadowml.ts`). */
const FEATURE2_SHADOW_LEARN = 32;
/** Second feature byte: bit 7, a third feature byte follows (after the bytes of bits 1 and 2). */
const FEATURE2_MORE = 128;
/** Third feature byte: bit 0, live view of the added ratios with the part outside darkened (`shade.ts`). */
const FEATURE3_RATIO_SHADE = 1;
/** Third feature byte: bit 1, the shade is 'light' (grey at 25 %) instead of 'dark' (black at 50 %); only with bit 0. */
const FEATURE3_SHADE_LIGHT = 2;
/** Third feature byte: bit 2, the battery percentage (`battery.ts`). */
const FEATURE3_BATTERY = 4;
/** Third feature byte: bit 3, custom grid lines (`grid.ts`); two bytes follow, the 3x3 and the 4x4 style's lines. */
const FEATURE3_CUSTOM_GRID = 8;
/** Second feature byte: bit 6, GR Mod's film grain in place of the camera's Grain Effect (`grain.ts`). */
const FEATURE2_FILM_GRAIN = 64;
/** Third feature byte: bit 4, pre-flash (TTL) metering for a GF-2 class flash (`flttl.ts`). */
const FEATURE3_FLASH_TTL = 16;
/** Third feature byte: bit 5, movie AF driven by the phase data (`videoaf.ts`). */
const FEATURE3_VIDEO_AF = 32;
/** Third feature byte: bit 6, the learned auto white balance (`awb2.ts`). */
const FEATURE3_AWB_LEARN = 64;
/** Third feature byte: bit 7, exposure modes for movies (`movieexp.ts`). */
const FEATURE3_MOVIE_EXPOSURE = 128;
/**
 * Fourth feature byte. The third byte has no bit left to announce it: it follows the third byte (and the grid's two
 * bytes) only when it is not zero, which the zero padding of the record can never be; a third byte of zero is
 * written, and accepted, only in front of it. Bit 0, the front lamp kept lit (`lamp.ts`).
 */
const FEATURE4_CONSTANT_LIGHT = 1;
/** Fourth feature byte: bit 1 Sensor Shift (`shift.ts`), bit 2 4K movies (`movie4k.ts`), bit 3 the sensor-shift shake reduction for movies (`moviesr.ts`). */
const FEATURE4_SENSOR_SHIFT = 2;
const FEATURE4_MOVIE_4K = 4;
const FEATURE4_MOVIE_SR = 8;
/** Fourth feature byte: bit 4, framing guides (`framing.ts`); after the fourth byte, u16 length and the guides' bytes. */
const FEATURE4_FRAMING = 16;
/** Fourth feature byte: bit 5, distances in feet (`units.ts`). */
const FEATURE4_DISTANCE_FEET = 32;
/** Fourth feature byte: bit 6, subject recognition for photo AF (`subjectaf.ts`). */
const FEATURE4_SUBJECT_AF = 64;
/** Fourth feature byte: bit 7, a fifth feature byte follows (after the framing guides' bytes). */
const FEATURE4_MORE = 128;
/** Fifth feature byte: bit 0, white balance per look (`slots.ts`, the slot-parameters module with SP_WB; needs added slots). */
const FEATURE5_WB_PER_LOOK = 1;
/** Fifth feature byte: bit 1, halation for every look (`halation-all.ts`; needs added slots). */
const FEATURE5_HALATION_ALL = 2;
/** Fifth feature byte: bit 2, the mode dial's lock button protects the picture in single-picture playback (`lockprotect.ts`). */
const FEATURE5_LOCK_PROTECT = 4;
/** Fifth feature byte: bit 3, Handheld Night (`handnight.ts`). */
const FEATURE5_HANDHELD_NIGHT = 8;
/** Fifth feature byte: bit 4, the focus distance while autofocusing (`afdist.ts`). */
const FEATURE5_AF_DISTANCE = 16;
/** Fifth feature byte: bit 5, interface theme Modern (`uiskin/`). */
const FEATURE5_MODERN_THEME = 32;
/** Fifth feature byte: bit 6, BT.2100 HLG Photo slot (`hlg.ts`). */
const FEATURE5_HLG_PHOTO = 64;
/** Fifth feature byte: bit 7, a sixth feature byte follows it. */
const FEATURE5_MORE = 128;
/** Sixth feature byte: bit 0, the iOS Style live view on the Modern theme (`uiskin/apple-live.ts`; only with the Modern theme). */
const FEATURE6_IOS_STYLE = 1;
/** Sixth feature byte: bit 1, zero-crop 3K movies (`movie3k.ts`). */
const FEATURE6_MOVIE_3K = 2;
/** Sixth feature byte: bit 2, the zone metering display (`meterview.ts`, `metermenu.ts`); never with a theme (bit 0, or the fifth byte's bit 5). */
const FEATURE6_METER_VIEW = 4;
/** Sixth feature byte: bit 3, modern CEVA-XM4 DSP AI AF (`subjectaf.ts`, Seqlock bus + One Euro tracking). */
const FEATURE6_DSP_MODERN_AF = 8;

/**
 * `u8 count, then per ratio: u8 length + ratio text, u8 length + name`, (revision 3: `u8 features`),
 * zero-padded to 4 bytes.
 */
function encodeRecord(specs: readonly RatioSpec[], revision: BuildRevision, features: ExtensionFeatures): Uint8Array {
  const bytes: number[] = [specs.length];
  for (const s of specs) {
    const r = ascii(s.ratio.trim());
    const n = ascii(s.name);
    if (r.length > 64 || n.length > 80 || r.length === 0 || n.length === 0) fail('bad-ratio', 'ratio or name too long to record');
    bytes.push(r.length, ...r, n.length, ...n);
  }
  const slots = features.extraSlots?.length ?? 0;
  const totalSlots = slots + (features.hlgPhoto ? 1 : 0);
  if (totalSlots > MAX_EXTRA_SLOTS) fail('too-many-slots', `at most ${MAX_EXTRA_SLOTS} slots can be added (HLG Photo uses 1 slot)`);
  const pictures = features.shutdown?.pictures.length ?? 0;
  const layout = features.lookLayout;
  if (revision >= 3) bytes.push((features.adjSoftFocus ? FEATURE_ADJ_SOFT_FOCUS : 0) | (features.dateStamp ? FEATURE_DATE_STAMP : 0) | (features.monoUnlock ? FEATURE_MONO_UNLOCK : 0) | (slots > 0 ? FEATURE_EXTRA_SLOTS : 0) | (pictures > 0 ? FEATURE_SHUTDOWN : 0) | (features.guard ? FEATURE_GUARD : 0) | (layout ? FEATURE_LOOK_LAYOUT : 0) | (features.directFlash ? FEATURE_DIRECT_FLASH : 0));
  if (revision >= 3 && slots > 0) bytes.push(slots);
  else if (slots > 0) fail('internal', 'added slots need revision 3');
  if (revision >= 3 && pictures > 0) bytes.push(pictures);
  else if (pictures > 0) fail('internal', 'power-off pictures need revision 3');
  if (layout) {
    if (revision < 3) fail('internal', 'a look layout needs revision 3');
    if (layout.order.length > 255 || layout.hidden.length > 255 || [...layout.order, ...layout.hidden].some((v) => !(Number.isInteger(v) && v >= 0 && v < 256))) fail('internal', 'look layout cannot be recorded');
    bytes.push(layout.order.length, ...layout.order, layout.hidden.length, ...layout.hidden);
  }
  if (features.directFlash && revision < 3) fail('internal', 'Direct Flash needs revision 3');
  const tone = features.ratioShadeTone ?? 'dark';
  if (tone !== 'dark' && tone !== 'light') fail('internal', 'unknown shade tone');
  if (tone !== 'dark' && !features.ratioShade) fail('internal', 'a shade tone needs the live-view shade');
  if (features.ratioShade && specs.length === 0) fail('internal', 'the live-view shade needs an added ratio');
  const f3 = (features.ratioShade ? FEATURE3_RATIO_SHADE : 0) | (tone === 'light' ? FEATURE3_SHADE_LIGHT : 0) | (features.batteryPercent ? FEATURE3_BATTERY : 0) | (features.customGrid ? FEATURE3_CUSTOM_GRID : 0) | (features.flashTtl ? FEATURE3_FLASH_TTL : 0) | (features.videoAf ? FEATURE3_VIDEO_AF : 0) | (features.awbLearn ? FEATURE3_AWB_LEARN : 0) | (features.movieExposure ? FEATURE3_MOVIE_EXPOSURE : 0);
  const f4own = (features.constantLight ? FEATURE4_CONSTANT_LIGHT : 0) | (features.sensorShift ? FEATURE4_SENSOR_SHIFT : 0) | (features.movie4k ? FEATURE4_MOVIE_4K : 0) | (features.movieSr ? FEATURE4_MOVIE_SR : 0) | (features.framing ? FEATURE4_FRAMING : 0) | (features.distanceFeet ? FEATURE4_DISTANCE_FEET : 0) | (features.subjectAf ? FEATURE4_SUBJECT_AF : 0);
  if (features.wbPerLook && totalSlots === 0) fail('internal', 'white balance per look needs added slots');
  if (features.halationAll && totalSlots === 0) fail('internal', 'halation for every look needs added slots');
  if (features.iosStyle && features.modernTheme) fail('internal', 'the Modern theme and iOS 27 Camera Style are one choice');
  if (features.meterView && (features.iosStyle || features.modernTheme)) fail('internal', 'the zone metering display is not built with an interface theme');
  const f6 = (features.iosStyle ? FEATURE6_IOS_STYLE : 0) | (features.movie3k ? FEATURE6_MOVIE_3K : 0) | (features.meterView ? FEATURE6_METER_VIEW : 0) | (features.dspModernAf ? FEATURE6_DSP_MODERN_AF : 0);
  const f5 = (features.wbPerLook ? FEATURE5_WB_PER_LOOK : 0) | (features.halationAll ? FEATURE5_HALATION_ALL : 0) | (features.lockProtect ? FEATURE5_LOCK_PROTECT : 0) | (features.afDistance ? FEATURE5_AF_DISTANCE : 0) | (features.handheldNight ? FEATURE5_HANDHELD_NIGHT : 0) | (features.modernTheme ? FEATURE5_MODERN_THEME : 0) | (features.hlgPhoto ? FEATURE5_HLG_PHOTO : 0) | (f6 ? FEATURE5_MORE : 0);
  const f4 = f4own | (f5 ? FEATURE4_MORE : 0);
  if (features.brightAuto || features.hdrGainMap || (features.adjSlots && features.adjSlots > 5) || features.exposurePreview || features.softFocusMenu || features.shadowLearn || features.filmGrain || f3 || f4) {
    if (revision < 3) fail('internal', 'the HDR gain map, ADJ slots, bright Auto, exposure preview, the soft focus line, the learned shadow correction, the film grain and the third and fourth feature bytes need revision 3');
    const adj = features.adjSlots && features.adjSlots > 5 ? features.adjSlots : 0;
    if (adj && !(Number.isInteger(adj) && adj <= ADJ_SLOTS_MAX)) fail('internal', 'ADJ slots cannot be recorded');
    bytes.push((features.hdrGainMap ? FEATURE2_HDR_GAIN_MAP : 0) | (adj ? FEATURE2_ADJ_SLOTS : 0) | (features.brightAuto ? FEATURE2_BRIGHT_AUTO : 0) | (features.exposurePreview ? FEATURE2_EXPOSURE_PREVIEW : 0) | (features.softFocusMenu ? FEATURE2_SOFT_FOCUS_MENU : 0) | (features.shadowLearn ? FEATURE2_SHADOW_LEARN : 0) | (features.filmGrain ? FEATURE2_FILM_GRAIN : 0) | (f3 || f4 ? FEATURE2_MORE : 0));
    if (adj) bytes.push(adj);
    if (features.brightAuto) bytes.push(features.brightAuto === 'balanced' ? 2 : 1);
    if (f3 || f4) bytes.push(f3);
    if (features.customGrid) bytes.push(gridByte(features.customGrid.g3), gridByte(features.customGrid.g4));
    if (f4) bytes.push(f4);
    if (features.framing) {
      const g = encodeFramingGuides(features.framing);
      bytes.push(g.length & 0xff, g.length >>> 8, ...g);
    }
    if (f5) bytes.push(f5);
    if (f6) bytes.push(f6);
  }
  while (bytes.length % 4) bytes.push(0);
  return Uint8Array.from(bytes);
}

/** The build revision named at the end of a grown RTOS section, or null when there is no record of this program. */
export function readBuildRevision(rtos: Uint8Array): BuildRevision | null {
  if (rtos.length < OFFICIAL_RTOS_LENGTH + TRAILER_FIXED || rtos.length % 4 !== 0) return null;
  const at = rtos.length - 4 - MAGIC_LENGTH;
  for (let i = 0; i < MAGIC_STEM.length; i++) if (rtos[at + i] !== MAGIC_STEM.charCodeAt(i)) return null;
  const digit = rtos[at + MAGIC_STEM.length] - 0x30;
  return digit === 1 || digit === 2 || digit === 3 ? digit : null;
}

interface ParsedRecord {
  specs: RatioSpec[];
  features: ExtensionFeatures;
  /** Number of added Image Control slots (their data is in the image, see `slots.ts`). */
  extraSlots: number;
  /** Number of power-off pictures (their data is in the image, see `shutdown.ts`). */
  shutdownPictures: number;
}

function parseRecord(rtos: Uint8Array): ParsedRecord | null {
  const revision = readBuildRevision(rtos);
  if (revision === null) return null;
  const end = rtos.length - 4;
  const lp = end - MAGIC_LENGTH - 4;
  const length = (rtos[lp] | (rtos[lp + 1] << 8) | (rtos[lp + 2] << 16) | (rtos[lp + 3] << 24)) >>> 0;
  if (length % 4 !== 0 || length < 4 || lp - length < OFFICIAL_RTOS_LENGTH) return null;
  const rec = rtos.subarray(lp - length, lp);
  const count = rec[0];
  if (!(count >= (revision >= 3 ? 0 : 1) && count <= MAX_CUSTOM_RATIOS)) return null;
  let p = 1;
  const text = (): string | null => {
    if (p >= rec.length) return null;
    const n = rec[p++];
    if (n === 0 || p + n > rec.length) return null;
    let s = '';
    for (let i = 0; i < n; i++) {
      const c = rec[p + i];
      if (!(c >= 0x20 && c <= 0x7e)) return null;
      s += String.fromCharCode(c);
    }
    p += n;
    return s;
  };
  const out: RatioSpec[] = [];
  for (let k = 0; k < count; k++) {
    const ratio = text();
    const name = text();
    if (ratio === null || name === null) return null;
    out.push({ name, ratio });
  }
  const features: ExtensionFeatures = {};
  let extraSlots = 0;
  let shutdownPictures = 0;
  if (revision >= 3) {
    if (p >= rec.length) return null;
    const f = rec[p++];
    if ((f & ~(FEATURE_ADJ_SOFT_FOCUS | FEATURE_DATE_STAMP | FEATURE_MONO_UNLOCK | FEATURE_EXTRA_SLOTS | FEATURE_SHUTDOWN | FEATURE_GUARD | FEATURE_LOOK_LAYOUT | FEATURE_DIRECT_FLASH)) !== 0) return null;
    if (f & FEATURE_GUARD) features.guard = true;
    if (f & FEATURE_ADJ_SOFT_FOCUS) features.adjSoftFocus = true;
    if (f & FEATURE_DATE_STAMP) features.dateStamp = true;
    if (f & FEATURE_MONO_UNLOCK) features.monoUnlock = true;
    if (f & FEATURE_EXTRA_SLOTS) {
      if (p >= rec.length) return null;
      extraSlots = rec[p++];
      if (!(extraSlots >= 1 && extraSlots <= MAX_EXTRA_SLOTS)) return null;
    }
    if (f & FEATURE_SHUTDOWN) {
      if (p >= rec.length) return null;
      shutdownPictures = rec[p++];
      if (!(shutdownPictures >= 1 && shutdownPictures <= SHUTDOWN_MAX_PICTURES)) return null;
    }
    if (f & FEATURE_LOOK_LAYOUT) {
      if (p >= rec.length) return null;
      const n = rec[p++];
      if (p + n >= rec.length) return null;
      const order = [...rec.subarray(p, p + n)];
      p += n;
      const h = rec[p++];
      if (p + h > rec.length) return null;
      const hidden = [...rec.subarray(p, p + h)];
      p += h;
      features.lookLayout = { order, hidden };
    }
    if (f & FEATURE_DIRECT_FLASH) features.directFlash = true;
    if (p < rec.length) {
      const f2 = rec[p++];
      if ((f2 & ~(FEATURE2_HDR_GAIN_MAP | FEATURE2_ADJ_SLOTS | FEATURE2_BRIGHT_AUTO | FEATURE2_EXPOSURE_PREVIEW | FEATURE2_SOFT_FOCUS_MENU | FEATURE2_SHADOW_LEARN | FEATURE2_FILM_GRAIN | FEATURE2_MORE)) !== 0) return null;
      if (f2 & FEATURE2_HDR_GAIN_MAP) features.hdrGainMap = true;
      if (f2 & FEATURE2_EXPOSURE_PREVIEW) features.exposurePreview = true;
      if (f2 & FEATURE2_SOFT_FOCUS_MENU) features.softFocusMenu = true;
      if (f2 & FEATURE2_FILM_GRAIN) features.filmGrain = true;
      if (f2 & FEATURE2_ADJ_SLOTS) {
        if (p >= rec.length) return null;
        const n = rec[p++];
        if (!(n > 5 && n <= ADJ_SLOTS_MAX)) return null;
        features.adjSlots = n;
      }
      if (f2 & FEATURE2_BRIGHT_AUTO) {
        if (p >= rec.length) return null;
        const mode = rec[p++];
        if (mode !== 1 && mode !== 2) return null;
        features.brightAuto = mode === 2 ? 'balanced' : 'bright';
      }
      if (f2 & FEATURE2_SHADOW_LEARN) features.shadowLearn = true;
      if (f2 & FEATURE2_MORE) {
        if (p >= rec.length) return null;
        const f3 = rec[p++];
        if ((f3 & ~(FEATURE3_RATIO_SHADE | FEATURE3_SHADE_LIGHT | FEATURE3_BATTERY | FEATURE3_CUSTOM_GRID | FEATURE3_FLASH_TTL | FEATURE3_VIDEO_AF | FEATURE3_AWB_LEARN | FEATURE3_MOVIE_EXPOSURE)) !== 0) return null;
        if (f3 & FEATURE3_FLASH_TTL) features.flashTtl = true;
        if (f3 & FEATURE3_VIDEO_AF) features.videoAf = true;
        if (f3 & FEATURE3_AWB_LEARN) features.awbLearn = true;
        if (f3 & FEATURE3_MOVIE_EXPOSURE) features.movieExposure = true;
        if (f3 & FEATURE3_RATIO_SHADE) {
          if (count === 0) return null;
          features.ratioShade = true;
          if (f3 & FEATURE3_SHADE_LIGHT) features.ratioShadeTone = 'light';
        } else if (f3 & FEATURE3_SHADE_LIGHT) return null;
        if (f3 & FEATURE3_BATTERY) features.batteryPercent = true;
        if (f3 & FEATURE3_CUSTOM_GRID) {
          if (p + 2 > rec.length) return null;
          const grid = { g3: gridLinesOf(rec[p++]), g4: gridLinesOf(rec[p++]) };
          if (isCameraGrid(grid)) return null;
          features.customGrid = grid;
        }
        const f4 = p < rec.length ? rec[p] : 0;
        if (f4 !== 0) {
          p++;
          if ((f4 & ~(FEATURE4_CONSTANT_LIGHT | FEATURE4_SENSOR_SHIFT | FEATURE4_MOVIE_4K | FEATURE4_MOVIE_SR | FEATURE4_FRAMING | FEATURE4_DISTANCE_FEET | FEATURE4_SUBJECT_AF | FEATURE4_MORE)) !== 0) return null;
          if (f4 & FEATURE4_CONSTANT_LIGHT) features.constantLight = true;
          if (f4 & FEATURE4_SENSOR_SHIFT) features.sensorShift = true;
          if (f4 & FEATURE4_MOVIE_4K) features.movie4k = true;
          if (f4 & FEATURE4_MOVIE_SR) features.movieSr = true;
          if (f4 & FEATURE4_DISTANCE_FEET) features.distanceFeet = true;
          if (f4 & FEATURE4_SUBJECT_AF) features.subjectAf = true;
          if (f4 & FEATURE4_FRAMING) {
            if (p + 2 > rec.length || features.customGrid) return null;
            const n = rec[p] | (rec[p + 1] << 8);
            if (p + 2 + n > rec.length) return null;
            const g = decodeFramingGuides(rec.slice(p + 2, p + 2 + n));
            if (!g || framingValues(g).length === 0) return null;
            features.framing = g;
            p += 2 + n;
          }
          if (f4 & FEATURE4_MORE) {
            if (p >= rec.length) return null;
            const f5 = rec[p++];
            if (f5 === 0 || (f5 & ~(FEATURE5_WB_PER_LOOK | FEATURE5_HALATION_ALL | FEATURE5_LOCK_PROTECT | FEATURE5_AF_DISTANCE | FEATURE5_HANDHELD_NIGHT | FEATURE5_MODERN_THEME | FEATURE5_HLG_PHOTO | FEATURE5_MORE)) !== 0) return null;
            if (f5 & FEATURE5_HLG_PHOTO) features.hlgPhoto = true;
            const totalSlots = extraSlots + (features.hlgPhoto ? 1 : 0);
            if ((f5 & FEATURE5_HALATION_ALL) && totalSlots === 0) return null;
            if (f5 & FEATURE5_HALATION_ALL) features.halationAll = true;
            if (f5 & FEATURE5_LOCK_PROTECT) features.lockProtect = true;
            if (f5 & FEATURE5_AF_DISTANCE) features.afDistance = true;
            if (f5 & FEATURE5_HANDHELD_NIGHT) features.handheldNight = true;
            if (f5 & FEATURE5_MODERN_THEME) features.modernTheme = true;
            if (f5 & FEATURE5_MORE) {
              if (p >= rec.length) return null;
              const f6 = rec[p++];
              if (f6 === 0 || (f6 & ~(FEATURE6_IOS_STYLE | FEATURE6_MOVIE_3K | FEATURE6_METER_VIEW | FEATURE6_DSP_MODERN_AF)) !== 0) return null;
              if ((f6 & FEATURE6_METER_VIEW) && ((f6 & FEATURE6_IOS_STYLE) || features.modernTheme)) return null;
              if (f6 & FEATURE6_METER_VIEW) features.meterView = true;
              if ((f6 & FEATURE6_IOS_STYLE) && features.modernTheme) return null;
              if (f6 & FEATURE6_IOS_STYLE) features.iosStyle = true;
              if (f6 & FEATURE6_MOVIE_3K) features.movie3k = true;
              if (f6 & FEATURE6_DSP_MODERN_AF) features.dspModernAf = true;
            }
            if (f5 & FEATURE5_WB_PER_LOOK) {
              if (totalSlots === 0) return null;
              features.wbPerLook = true;
            }
          }
        } else if (f3 === 0) return null;
      }
    }
    if (extraSlots + (features.hlgPhoto ? 1 : 0) > MAX_EXTRA_SLOTS) return null;
    if (count === 0 && !features.adjSoftFocus && !features.dateStamp && !features.monoUnlock && !features.guard && extraSlots === 0 && shutdownPictures === 0 && !features.lookLayout && !features.directFlash && !features.hdrGainMap && !features.adjSlots && !features.exposurePreview && !features.brightAuto && !features.batteryPercent && !features.customGrid && !features.framing && !features.shadowLearn && !features.filmGrain && !features.flashTtl && !features.videoAf && !features.awbLearn && !features.movieExposure && !features.sensorShift && !features.movie4k && !features.movie3k && !features.movieSr && !features.constantLight && !features.distanceFeet && !features.wbPerLook && !features.halationAll && !features.subjectAf && !features.dspModernAf && !features.lockProtect && !features.modernTheme && !features.iosStyle && !features.afDistance && !features.handheldNight && !features.hlgPhoto) return null;
  }
  for (; p < rec.length; p++) if (rec[p] !== 0) return null;
  return { specs: out, features, extraSlots, shutdownPictures };
}
/** How many power-off pictures a grown RTOS section's record says were added (0 when none, null without a valid record). */
export function readShutdownCount(rtos: Uint8Array): number | null {
  const r = parseRecord(rtos);
  return r ? r.shutdownPictures : null;
}

/** How many Image Control slots a grown RTOS section's record says were added (0 when none, null without a valid record). */
export function readExtraSlotCount(rtos: Uint8Array): number | null {
  const r = parseRecord(rtos);
  return r ? r.extraSlots : null;
}

/** The ratios recorded at the end of a grown RTOS section (possibly none, from revision 3), or null when there is no (valid) record. */
export function readRatioRecord(rtos: Uint8Array): RatioSpec[] | null {
  const r = parseRecord(rtos);
  return r ? r.specs : null;
}

/** This program's other additions recorded at the end of a grown RTOS section, or null when there is no (valid) record. */
export function readExtensionFeatures(rtos: Uint8Array): ExtensionFeatures | null {
  const r = parseRecord(rtos);
  return r ? r.features : null;
}

const roundUp = (n: number, unit: number): number => Math.ceil(n / unit) * unit;

export interface GrownPayload {
  decoded: Uint8Array;
  /** For `buildGrown`: where, in official payload offsets, the new blocks were inserted. */
  insertions: Insertion[];
  rtosGrowth: number;
  iconGrowth: number;
  /** Offset of the grown sections' data in the NEW payload. */
  rtosOffset: number;
  iconOffset: number;
  /** Power-off pictures: bytes of RES files inserted (0 when none), where (NEW payload offset), and the NEW offset of RES's file count. */
  resGrowth: number;
  resOffset: number;
  resCountOffset: number;
}

function section(sections: Section[], name: string): Section {
  const s = sections.find((x) => x.name === name);
  if (!s) fail('unexpected-layout', `no ${name} section`);
  return s;
}

function putU32(d: Uint8Array, o: number, v: number): void {
  d[o] = v & 0xff;
  d[o + 1] = (v >>> 8) & 0xff;
  d[o + 2] = (v >>> 16) & 0xff;
  d[o + 3] = v >>> 24;
}

/**
 * `payload` is a decoded payload of official layout (possibly with same-length edits);
 * `aspect` was built from ITS RTOS and ICONBIN data. Returns the longer payload, word sum zero.
 */
export function growPayload(payload: Uint8Array, aspect: AspectResult, specs: readonly RatioSpec[]): GrownPayload {
  const sections = sectionsOf(payload);
  const rtos = section(sections, 'RTOS');
  const icon = section(sections, 'ICONBIN');
  if (rtos.size !== OFFICIAL_RTOS_LENGTH || icon.size !== OFFICIAL_ICONBIN_LENGTH || !(rtos.offset < icon.offset)) fail('unexpected-layout', 'payload sections are not the official ones');
  // RTOS always grows (at least by the record at its end); ICONBIN only when icons were added
  // (an addition that only adds code, like the date imprint of a test build, leaves it as it is).
  if (aspect.rtos.length <= OFFICIAL_RTOS_LENGTH || aspect.rtos.length % 4 !== 0 || aspect.iconbin.length < OFFICIAL_ICONBIN_LENGTH) fail('internal', 'nothing was appended');
  if (specs.length !== aspect.ratios.length) fail('internal', 'ratio list does not match the build');
  for (let i = 0; i < OFFICIAL_ICONBIN_LENGTH; i += 4096) {
    // The official part of ICONBIN is passed through untouched; a cheap spot check of that.
    if (aspect.iconbin[i] !== payload[icon.offset + i]) fail('internal', 'ICONBIN prefix changed');
  }
  const record = encodeRecord(specs, aspect.revision, aspect.features ?? {});
  const appended = aspect.rtos.length - OFFICIAL_RTOS_LENGTH;
  const rtosGrowth = roundUp(appended + record.length + TRAILER_FIXED, FRAME_SIZE);
  const iconGrowth = roundUp(aspect.iconbin.length - OFFICIAL_ICONBIN_LENGTH, FRAME_SIZE);

  // Power-off pictures: RES files after RES_ANCHOR (official payload offset `resAt`).
  const pictures = aspect.features.shutdown?.pictures ?? [];
  let resAt = 0;
  let resBlock: Uint8Array = new Uint8Array(0);
  let resCount = 0;
  let resCountOffset = 0;
  if (pictures.length > 0) {
    const dir = readRes(payload);
    const anchor = dir.files.find((f) => f.path === RES_ANCHOR);
    if (!anchor || dir.countOffset < icon.offset + OFFICIAL_ICONBIN_LENGTH) fail('unexpected-layout', 'RES section is not the official one');
    const files = shutdownFiles(pictures);
    if (dir.files.some((f) => files.some((x) => x.path === f.path))) fail('unexpected-layout', 'RES already holds power-off pictures');
    resAt = anchor.data + anchor.size;
    resBlock = resRecords(files);
    if (resBlock.length % FRAME_SIZE !== 0) fail('internal', 'power-off pictures are not whole frames');
    resCount = dir.files.length + files.length;
    resCountOffset = dir.countOffset;
  }
  const resGrowth = resBlock.length;
  const out = new Uint8Array(payload.length + rtosGrowth + iconGrowth + resGrowth);
  const rtosEnd = rtos.offset + OFFICIAL_RTOS_LENGTH; // official offsets
  const iconEnd = icon.offset + OFFICIAL_ICONBIN_LENGTH;
  // [0, RTOS data) | RTOS | growth | (RTOS end, ICONBIN end) | growth | rest
  out.set(payload.subarray(0, rtos.offset), 0);
  out.set(aspect.rtos, rtos.offset);
  out.set(payload.subarray(rtosEnd, icon.offset), rtosEnd + rtosGrowth);
  const iconOffset = icon.offset + rtosGrowth;
  out.set(aspect.iconbin, iconOffset);
  const after = rtosGrowth + iconGrowth;
  if (resGrowth > 0) {
    out.set(payload.subarray(iconEnd, resAt), iconEnd + after);
    out.set(resBlock, resAt + after);
    out.set(payload.subarray(resAt), resAt + after + resGrowth);
    putU32(out, resCountOffset + after, resCount);
  } else {
    out.set(payload.subarray(iconEnd), iconEnd + after);
  }
  // Section sizes (the u32 before each section's data).
  putU32(out, rtos.offset - 4, OFFICIAL_RTOS_LENGTH + rtosGrowth);
  if (iconGrowth > 0) putU32(out, iconOffset - 4, OFFICIAL_ICONBIN_LENGTH + iconGrowth);
  // Record, its length, the magic, and the sum word at the very end of the RTOS section.
  const newRtosEnd = rtos.offset + OFFICIAL_RTOS_LENGTH + rtosGrowth;
  let p = newRtosEnd - TRAILER_FIXED - record.length;
  if (p < rtos.offset + aspect.rtos.length) fail('internal', 'record overlaps the appended area');
  out.set(record, p);
  p += record.length;
  putU32(out, p, record.length);
  p += 4;
  const magic = magicOf(aspect.revision);
  for (let i = 0; i < magic.length; i++) out[p + i] = magic.charCodeAt(i);
  p += magic.length;
  putU32(out, p, (-sum32(out)) >>> 0);
  if (sum32(out) !== 0) fail('internal', 'payload word sum is not zero');
  return {
    decoded: out,
    insertions: [{ at: rtosEnd, length: rtosGrowth }, ...(iconGrowth > 0 ? [{ at: iconEnd, length: iconGrowth }] : []), ...(resGrowth > 0 ? [{ at: resAt, length: resGrowth }] : [])],
    rtosGrowth, iconGrowth, rtosOffset: rtos.offset, iconOffset,
    resGrowth, resOffset: resGrowth > 0 ? resAt + rtosGrowth + iconGrowth : 0, resCountOffset: resGrowth > 0 ? resCountOffset + rtosGrowth + iconGrowth : 0,
  };
}

/** Planned ranges (NEW payload offsets) of everything `growPayload` adds or changes, for the self-check. */
export function grownRanges(g: GrownPayload, aspect: AspectResult): Range[] {
  const out: Range[] = [];
  for (const w of aspect.words) out.push({ what: `ratio hook 0x${w.address.toString(16)}`, offset: g.rtosOffset + (w.address - adr(0x53000000)), length: 4 });
  out.push({ what: 'RTOS section size', offset: g.rtosOffset - 4, length: 4 });
  out.push({ what: 'RTOS appended area', offset: g.rtosOffset + OFFICIAL_RTOS_LENGTH, length: g.rtosGrowth });
  if (g.iconGrowth > 0) {
    out.push({ what: 'ICONBIN section size', offset: g.iconOffset - 4, length: 4 });
    out.push({ what: 'ICONBIN appended icons', offset: g.iconOffset + OFFICIAL_ICONBIN_LENGTH, length: g.iconGrowth });
  }
  if (g.resGrowth > 0) {
    out.push({ what: 'RES file count', offset: g.resCountOffset, length: 4 });
    out.push({ what: 'RES power-off pictures', offset: g.resOffset, length: g.resGrowth });
  }
  return out;
}
