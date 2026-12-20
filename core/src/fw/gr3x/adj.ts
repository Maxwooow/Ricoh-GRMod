// SPDX-License-Identifier: GPL-2.0-only
/** GR IIIx 1.60 fixed-nine ADJ/menu patch set. No general-purpose UI builder.
 * Every address below was located in the exact IIIx image, not shifted from GR IV.
 * The format checks cover IIIx's 8-byte icon descriptors and 21 native text rows.
 * Camera startup, persistent storage and the physical ISP remain hardware-unverified. */
import { assembleWords, branchWord, movWord, wordsToBytes } from '../aspect/arm';
import { drawRatioIcon } from '../aspect/icon';
import { drawSoftFocusIcon, SOFT_FOCUS_NAMES } from '../aspect/softfocus';
import { installGr3xAdjSoftFocus } from './adj-softfocus';
import { DATESTAMP_LONG_TEXT, DATESTAMP_NAMES, DATESTAMP_ON_OFF_NAMES, DATESTAMP_ORIENT_NAMES, DATESTAMP_SHORT_TEXT, DATESTAMP_STYLE_NAMES, datestampNameTexts, drawStyleIcon } from '../aspect/datestamp-menu';
import type { Gr3xDateForm } from './datestamp';
import { GR3X_FACTORY_LOOK_NAMES, GR3X_FACTORY_LOOK_TEXTS, gr3xRawDevelopmentWords, installGr3xDateImprintStage, installGr3xMenuAdditions } from './datestamp';
import { GR3X_MAX_PICTURES, checkGr3xPictures, gr3xPictureIcon, GR3X_PICTURE_LINE_NAMES, GR3X_PICTURE_ORIGINAL, installGr3xPictureStage, GR3X_JPEG_TABLE_COUNT } from './shutdown';
import { GR3X_FACTORY_PICTURES, GR3X_PICTURE_NAMES, GR3X_PREVIEW_H, GR3X_PREVIEW_W, GR3X_TYPE_NAMES, gr3xPreview, installGr3xEndScreen } from './endscreen';
import { readRes, resFile } from '../aspect/res';
import type { Gr3xPictureSpec } from './shutdown';
import { sectionsOf, sha256Hex } from '../container';
import { FirmwareError } from '../types';
import { buildGr3xExperiment } from './experimental';
import { GR3X_T4_MENU, gr3xCustoms, gr3xMaxId } from './geometry';
import { installGr3xGuard } from './guard';
import { GR3X_DEVELOP_LOOK_READ, GR3X_HALATION_STASH } from './jpeg-stage';
import { GR3X_STASH_FILM } from './datestamp';
import { installGr3xLookLayout, isGr3xFactoryLayout, validateGr3xLookLayout } from './look-layout';
import type { Gr3xLookLayout } from './look-layout';
import { GR3X_GAP, GR3X_HEAP_BASE, GR3X_ZERO_FILL_END } from './look-addresses';
import { GR3X_FILL_OFFICIAL, GR3X_FILL_R10, GR3X_ZERO_FILL_LITERAL, installGr3xSettingsScaffold } from './round10';
import { normalizeGr3xExtras } from './extras';
import type { Gr3xExtras } from './extras';
import { installGr3xCustomGrid } from './grid';
import { GR3X_BATTERY_ICON_COUNT, GR3X_BATTERY_ICON_H, GR3X_BATTERY_ICON_W, gr3xBatteryIconPixels, installGr3xBatteryPercent } from './battery';
import { installGr3xShadowLearn } from './shadowml';
import { installGr3xMatte } from './matte';
import { installGr3xHdrGainMap } from './hdrgain';
import { installGr3xFilmGrain } from './grain';
import { installGr3xMovieExposure } from './movieexp';
import { installGr3xAfDistance } from './afdist';
import { GR3X_LAMP_LINE_ID, installGr3xLamp } from './lamp';
import { GR3X_SETTING_BITS, GR3X_SHADE_COLOURS, GR3X_TEXT_ROWS, gr3xExtraMenuLines, gr3xMenuLineAssets, resolveGr3xMenuLines } from './menu-lines';
import { gr3xLookMenuIds, gr3xLookMenuLine } from './look-menu';
import { GR3X_SNAP_FEET, GR3X_SNAP_METRES, GR3X_SNAP_TEXT_IDS, GR3X_UNIT_ICON_H, GR3X_UNIT_ICON_W, GR3X_UNIT_LABELS, gr3xUnitLabelPixels, installGr3xScaleFeet } from './units';
import { installGr3xGuardR10 } from './guard';
import { GR3X_ADJ_SLOT_BYTES, GR3X_ADJ_TEXT_SETTING1, gr3xAdjSlotsMenuParts, gr3xSettingName, installGr3xAdjSlots, installGr3xAdjSlotsSubmenu } from './adjslots';
import { GR3X_MENU_SITES } from './datestamp';
import { gr3xRawDevelopmentWordsR10 } from './datestamp';
import type { Gr3xMenuRatio } from './geometry';
import { GR3X_PROFILE, openGr3xOfficial } from './profile';
import { installGr3xImageIdentity, installGr3xDevelopAndPlayback, installGr3xAutofocus } from './image-pipeline';
import { installGr3xMetering } from './metering';
import { installGr3xLiveView } from './liveview';
import { installGr3xRawDevelopment } from './raw-development';
import { installGr3xShading } from './shading';
import { installGr3xFullFrameRaw } from './raw-full-frame';
import { gr3xDimLightAfOffered, installGr3xDimLightAf } from './dimaf';
import { gr3xWbPerLookOffered } from './wbperlook';
import { adr, byRelease } from './target';

export const GR3X_ADJ = {
  order: adr(0x53b5a520),
  orderSites: [adr(0x531a0df0), adr(0x531a1234), adr(0x531a3438), adr(0x531b4e08),
    adr(0x531b6bd0), adr(0x531b82f8), adr(0x53227144)],
  countSites: [adr(0x5319fea0), adr(0x531b3aac)],
  select: adr(0x531a0dd8), selected: adr(0x531a1218), renderIcon: adr(0x531a3408),
  menuSelect: adr(0x531b6bb8), menuSelected: adr(0x531b82f0), renderText: adr(0x531b4dec),
  ratioText: adr(0x53292544), ratioIcon: adr(0x53293800),
  textRoots: adr(0x55002bac), textCount: byRelease({ '1.60': 786, '1.70': 786, '1.71': 793 }), languages: 21,
  /** 1.71 / 2.21: the two text readers compare the number with an immediate, `cmpls r7,#0x318` and
   * `cmp r7,#0x318` (before: `movw r3,#0x311`); see GR3X_TEXT_BOUND_IS_COMPARE. */
  textBounds: [adr(0x533966d4), adr(0x533970ec)],
  textRootSites: [[adr(0x533966e8), adr(0x533966f0)], [adr(0x533970fc), adr(0x53397100)]],
  iconRoot: adr(0x550020fc), iconCount: 671,
  iconBounds: [[adr(0x53209fb8), 3], [adr(0x53209fec), 3], [adr(0x5320a7cc), 1]],
  iconRootSites: [[adr(0x53209fcc), 3], [adr(0x5320a000), 3], [adr(0x5320a804), 2]],
  fnCycle: adr(0x53227114), fnHook: adr(0x5322714c), fnJoin: adr(0x5322716c),
} as const;

/**
 * 1.71 / 2.21: the text readers' bound is the immediate of a compare (`cmp(ls) r7,#0x318`, the last of
 * 793 texts), not a movw as in the earlier releases. A bound must then be an ARM immediate (8 bits
 * rotated by an even amount), so an extended catalog's rows run to the first such value at least as
 * large as its last text, the places after the last text holding null records, which both readers
 * skip (`cmp r7,#0; beq`).
 */
export const GR3X_TEXT_BOUND_IS_COMPARE = byRelease({ '1.60': false, '1.70': false, '1.71': true });
/** The last text number the readers accept for a catalog whose last text is `lastText`. */
export function gr3xTextBound(lastText: number): number {
  if (!GR3X_TEXT_BOUND_IS_COMPARE) return lastText;
  for (let v = lastText; v < 0x10000; v++) if (armImmediate(v) !== null) return v;
  throw new FirmwareError('unexpected-layout', 'IIIx text bound');
}
function armImmediate(v: number): number | null {
  for (let r = 0; r < 16; r++) { const x = ((v << (2 * r)) | (v >>> (32 - 2 * r))) >>> 0; if (x < 256) return (r << 8) | x; }
  return null;
}
/** The compare at a text-bound site with its immediate replaced. */
export function gr3xTextBoundWord(word: number, bound: number): number {
  const imm = armImmediate(bound);
  if (imm === null || (word & 0x0ff0f000) !== 0x03500000) throw new FirmwareError('unexpected-layout', 'IIIx text bound site');
  return ((word & 0xfffff000) | imm) >>> 0;
}
/** 1.71 / 2.21: the official words at the text-bound sites (`cmpls r7,#0x318`, `cmp r7,#0x318`). */
export const GR3X_TEXT_BOUND_WORDS = [0x93570fc6, 0xe3570fc6] as const;

const BASE = GR3X_PROFILE.rtosBase;
const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], b => parseInt(b, 16));
const words = (n: readonly number[]) => wordsToBytes(n);
function utf16z(s: string): Uint8Array {
  const out = new Uint8Array((s.length + 1) * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < s.length; i++) view.setUint16(i * 2, s.charCodeAt(i), true);
  return out;
}
function fail(message: string): never { throw new FirmwareError('unexpected-layout', message); }
/** GR III text rows (ja en fr de es pt it nl da sv fi pl cs hu tr el ru ko zh-TW zh-CN th) as indices of `LANGS`. */
const GR3X_SOFT_FOCUS_ROWS = [9, 2, 4, 5, 16, 13, 8, 11, 1, 17, 3, 12, 0, 7, 20, 6, 14, 10, 19, 15, 18];

export interface Gr3xAdjFeatures {
  /** Soft focus on the ADJ lever (function 0x13, see adj-softfocus.ts). */
  adjSoftFocus?: boolean;
  /** Date imprint: a still-menu line and the JPEG module (datestamp.ts). */
  dateImprint?: boolean;
  /** Its menu: 'submenu' (as GR IV) or 'list' (round 4; the default, so older recipes rebuild). */
  dateMenu?: Gr3xDateForm;
  /** Power-off pictures: a Setup line after End Screen, the files in RES (shutdown.ts). */
  pictures?: readonly Gr3xPictureSpec[];
  /** Their menu: 'submenu' (round 6, as GR IV: End Screen opens Type / Picture, endscreen.ts; the
   * pictures need their `id`) or 'list' (round 5; the default, so older recipes rebuild). */
  pictureMenu?: 'list' | 'submenu';
  /** Round 7 (as GR Mod 0.8.2): the settings guard (guard.ts), the date imprint light only for
   * black-and-white looks (from the look the development step leaves), the date imprint's On /
   * Off as the camera's boxed OFF / ON, and with films their Halation strength and colour
   * (halation-rows.ts, native/slots3.c) and 0.8.2's halation. Absent: the files of rounds 4..6,
   * byte for byte as before. */
  round7?: boolean;
  /** Round 8 (as GR Mod 0.8.4; needs round 7): the date imprint follows the camera's orientation
   * (third submenu line, default on), two more styles with the look's name (and their labels as
   * wide as the row allows), and with films the Image Control order and hidden looks
   * (image-control.ts). Absent: the files of round 7, byte for byte as before. */
  round8?: boolean;
  /** Round 9 (needs round 8): with films, the live view's change detection sees each film as a look
   * of its own (image-control.ts); without films only the recorded round differs from round 8. */
  round9?: boolean;
  /** Round 10 (needs round 9): GR IV's ways throughout (round10.ts): films as looks of their own,
   * soft focus on the flash's exposure compensation (0x09), the settings scaffold, the RAM words,
   * the End Screen choice as a record of the settings store. Absent: the files of round 9. */
  round10?: boolean;
  /** Round 8: the Image Control order and hidden looks (look-layout.ts; the camera's order with
   * nothing hidden is the same as none). */
  lookLayout?: Gr3xLookLayout;
  /** Dim-light AF: nineteen words of the contrast AF (dimaf.ts). GR III / IIIx. */
  dimLightAf?: boolean;
  /** White balance per look (wbperlook.ts): round 10 with films. */
  wbPerLook?: boolean;
  /** The two Custom entries before the films in the still Image Control lists (custom-position.ts): round 10 with films, 1.60. */
  customsBeforeFilms?: boolean;
  /** The lists' order and hidden looks kept in the camera (HTData 15, films.c -DLIVE_LAYOUT): round 10 with films, 1.60. */
  liveLayout?: boolean;
  /** The order's screen in the camera's still menu (look-menu.ts): with liveLayout, not with the date imprint or End Screen pictures. */
  lookMenu?: boolean;
  /** After round 10 (needs it): additions brought over from GR IV one by one (extras.ts). Absent: the files of round 10. */
  extras?: Gr3xExtras;
}
/** How the image-control layer builds on this one (not recorded: it follows from the films). */
export interface Gr3xAdjLayer {
  /** The image-control layer follows: it installs the guard and the look word itself. */
  looksFollow?: boolean;
  /** Round 7: which films are black and white (the date imprint's table of looks). */
  monoFilms?: readonly boolean[];
  /** Round 8: the films' names for the date imprint (English, as the camera's English menu shows them). */
  filmNames?: readonly string[];
  /** The order's screen (look-menu.ts): its name is text number (this layer's columns + this) of the image-control layer. */
  lookMenuTextAfter?: number;
}

export async function buildGr3xAdjResearch(raw: Uint8Array, ratioMenu: readonly Gr3xMenuRatio[] = GR3X_T4_MENU, features: Gr3xAdjFeatures = {}, layer: Gr3xAdjLayer = {}) {
  const softFocus = features.adjSoftFocus === true, dateImprint = features.dateImprint === true, round7 = features.round7 === true;
  const round8 = features.round8 === true;
  if (round8 && !round7) fail('IIIx round 8 builds on round 7');
  const round9 = features.round9 === true;
  if (round9 && !round8) fail('IIIx round 9 builds on round 8');
  const round10 = features.round10 === true;
  if (round10 && !round9) fail('IIIx round 10 builds on round 9');
  if (features.lookLayout && !round8) fail('IIIx look layout: round 8');
  const extras = normalizeGr3xExtras(features.extras);
  if (extras && !round10) fail('IIIx extras build on round 10');
  if (extras?.halationSwitch !== undefined && !layer.looksFollow) throw new FirmwareError('bad-edit', 'IIIx halation switch needs at least one film');
  if (extras?.halationAll && !layer.looksFollow) throw new FirmwareError('bad-edit', 'IIIx halation for every look needs at least one film');
  if (round7 && dateImprint && features.dateMenu !== 'submenu') fail('IIIx round 7: the date imprint submenu');
  const dateForm: Gr3xDateForm = features.dateMenu === 'submenu' ? 'submenu' : 'list';
  // Texts of the date imprint: name, short, long (both forms), then On/Off and Style (submenu),
  // then (round 8) Follow Orientation and the two styles with the look's name.
  const date8 = round8 && dateImprint;
  const dateTexts = dateImprint ? (dateForm === 'submenu' ? (date8 ? 8 : 5) : 3) : 0;
  const dateIconCount = dateImprint ? (date8 ? 4 : 2) : 0;
  const pictures = features.pictures ?? [];
  if (pictures.length) checkGr3xPictures(pictures);
  const pictureCount = pictures.length;
  const pictureSub = pictureCount > 0 && features.pictureMenu === 'submenu';
  if (pictureSub && (new Set(pictures.map(x => x.id)).size !== pictureCount || pictures.some(x => !(Number.isInteger(x.id) && x.id! >= 1 && x.id! <= 0xffffffff) ||
    // Round 5 kept a picture number k (1..8) in the top byte the identity shares: never an identity.
    ((x.id! & 0xffffff) === 0 && x.id! >>> 24 <= GR3X_MAX_PICTURES))))
    fail('IIIx power-off picture identities');
  const geometry = await buildGr3xExperiment(raw, ratioMenu);
  const menu = geometry.menu, count = menu.length, spelled = count === 9 ? 'nine' : String(count);
  const { decoded, profile } = await openGr3xOfficial(raw);
  const dimLightAf = features.dimLightAf === true;
  if (dimLightAf && !gr3xDimLightAfOffered(profile)) fail('IIIx dim-light AF: GR III / IIIx only');
  if (features.wbPerLook === true && (!round10 || !layer.looksFollow || !gr3xWbPerLookOffered())) fail('IIIx white balance per look: round 10 with films');
  if (features.customsBeforeFilms === true && (!round10 || !layer.looksFollow || !gr3xWbPerLookOffered())) fail('IIIx Custom entries before the films: round 10 with films');
  if (features.liveLayout === true && (!round10 || !layer.looksFollow || !gr3xWbPerLookOffered())) fail('IIIx layout kept in the camera: round 10 with films');
  if (features.lookMenu === true && (features.liveLayout !== true || (features.pictures?.length ?? 0) > 0)) fail('IIIx look menu: with the layout kept in the camera, not with the End Screen pictures');
  const p = GR3X_PROFILE, m = GR3X_ADJ;
  const rtos = decoded.subarray(p.rtosOffset, p.rtosOffset + p.rtosLength);
  const iconSection = sectionsOf(decoded).find(s => s.name === 'ICONBIN');
  if (!iconSection) fail('Missing IIIx ICONBIN');
  const originalIcons = decoded.subarray(iconSection.offset, iconSection.offset + iconSection.size);
  const read = (address: number, size: number): Uint8Array => {
    let at = address;
    if (at >= p.ramBase && at + size <= p.ramBase + p.ramLength) at = p.ramSource + at - p.ramBase;
    if (at < BASE || at + size > BASE + rtos.length) fail(`Read outside IIIx image: ${address.toString(16)}`);
    return rtos.slice(at - BASE, at - BASE + size);
  };
  const word = (at: number) => new DataView(read(at, 4).buffer).getUint32(0, true);
  const expect = (at: number, expected: Uint8Array) => {
    if (hex(read(at, expected.length)) !== hex(expected)) fail(`IIIx ADJ guard at ${at.toString(16)}`);
  };
  expect(m.order, Uint8Array.of(0, 3));
  expect(m.ratioText, words([0xe3510000]));
  expect(m.ratioIcon, words([0xe3510000]));
  expect(m.fnHook, words([0xe5d31000, 0xe1500001]));
  // Confirm the two native 60x40 records have IIIx's {u16 width,height;u32 offset/4} layout.
  for (const id of [256, 257]) {
    const descriptor = read(word(m.iconRoot + id * 4), 8);
    const v = new DataView(descriptor.buffer);
    if (v.getUint16(0, true) !== 60 || v.getUint16(2, true) !== 40 ||
      v.getUint32(4, true) * 4 + 9600 > originalIcons.length) fail('Unexpected IIIx native ratio icon layout');
  }
  const sites = [...geometry.sites.map(s => ({ ...s, reason: 'geometry research hook' }))];
  const parts: Uint8Array[] = [unhex(geometry.append.bytes)];
  let length = parts[0].length;
  const append = (bytes: Uint8Array): number => {
    const pad = (4 - length % 4) % 4;
    if (pad) { parts.push(new Uint8Array(pad)); length += pad; }
    const address = geometry.append.address + length;
    parts.push(bytes); length += bytes.length;
    if (address + bytes.length >= p.ramBase) fail('IIIx append reaches initialized RAM');
    return address;
  };
  const code = (source: string): number => {
    const at = geometry.append.address + ((length + 3) & ~3);
    if (append(wordsToBytes(assembleWords(source, at))) !== at) fail('Assembler address changed');
    return at;
  };
  const patch = (address: number, expected: number, replacement: number, reason: string) => {
    expect(address, words([expected]));
    if (sites.some(s => s.address === address)) fail('Overlapping IIIx ADJ patch');
    sites.push({ address, expected: hex(words([expected])), replacement: hex(words([replacement])), reason });
  };
  const pair = (low: number, high: number, register: number, old: number, next: number, reason: string) => {
    patch(low, movWord(register, old & 65535), movWord(register, next & 65535), reason);
    patch(high, movWord(register, old >>> 16, true), movWord(register, next >>> 16, true), reason);
  };

  // Round 10 (round10.ts): the settings scaffold, and the zero fill over the 76 bytes before the heap.
  const scaffold = round10 ? installGr3xSettingsScaffold({ code, sites, u32: word }) : {};
  if (round10) patch(GR3X_ZERO_FILL_LITERAL, GR3X_FILL_OFFICIAL, GR3X_FILL_R10, 'start-up zero fill over the 76 bytes before the heap (round 10\'s RAM words)');
  const order = append(Uint8Array.from(geometry.ratios.map(r => r.id)));
  for (const at of m.orderSites) pair(at, at + 4, 3, m.order, order, `${spelled}-entry native menu order`);
  for (const at of m.countSites) patch(at, 0xe3a00002, 0xe3a00000 | count, `${spelled}-entry native menu count`);

  const additions = gr3xCustoms(menu);
  const textIds = new Map([[0, 241], [3, 243]]);
  const iconIds = new Map([[0, 257], [3, 256]]);
  // Pictures: round 5 line name, Original, names; round 6 Type, Picture, Original, names.
  const pictureTexts = pictureCount ? (pictureSub ? 3 : 2) + pictureCount : 0;
  const softText = m.textCount + additions.length, softIcon = m.iconCount + additions.length;
  // Extras' still-menu lines (menu-lines.ts): their texts after all others, their icons after all others.
  if (extras?.softFocusMenu && !softFocus) fail('IIIx soft focus menu line: needs soft focus on the ADJ lever');
  const menuLines = gr3xExtraMenuLines(extras, softFocus ? { softFocusText: softText } : {}), lineAssets = gr3xMenuLineAssets(menuLines);
  const lineText = m.textCount + additions.length + (softFocus ? 1 : 0) + dateTexts + pictureTexts;
  // Extras' more ADJ lever slots (adjslots.ts): the names of ADJ Mode Setting's lines 6..N after the lines' texts.
  const adjSlots = extras?.adjSlots ?? 0;
  const adjText = lineText + lineAssets.texts.length, adjTexts = adjSlots ? adjSlots - 5 : 0;
  const columns = adjText + adjTexts;
  // Date imprint: name, the two style names; two style icons (after the soft-focus ones).
  const dateText = softText + (softFocus ? 1 : 0), dateIcon = softIcon + (softFocus ? 1 : 0);
  const dateIds = { name: dateText, short: dateText + 1, long: dateText + 2, iconShort: dateIcon, iconLong: dateIcon + 1,
    ...(dateForm === 'submenu' ? { onOff: dateText + 3, style: dateText + 4 } : {}),
    ...(date8 ? { orient: dateText + 5, shortName: dateText + 6, longName: dateText + 7, iconShortName: dateIcon + 2, iconLongName: dateIcon + 3 } : {}) };
  // Power-off pictures: the line name, the original's name, the pictures' names; a thumbnail each.
  const pictureText = dateText + dateTexts, pictureIcon = dateIcon + dateIconCount;
  const pictureIds = { title: pictureText, original: pictureText + 1, names: pictures.map((_, k) => pictureText + 2 + k), icons: pictures.map((_, k) => pictureIcon + k) };
  // Round 6: thumbnails 520 x 200, the five factory pictures (by camera variant) first.
  const endIds = { typeText: pictureText, pictureText: pictureText + 1, factoryText: pictureText + 2,
    factoryIcons: GR3X_FACTORY_PICTURES.map((_, k) => pictureIcon + k), icons: pictures.map((_, k) => pictureIcon + GR3X_FACTORY_PICTURES.length + k) };
  const bound = gr3xTextBound(columns - 1);
  const rows = Array.from({ length: m.languages }, (_, l) => {
    const row = new Uint8Array((bound + 1) * 4);
    row.set(read(word(m.textRoots + l * 4), m.textCount * 4));
    return row;
  });
  additions.forEach((r, i) => {
    const text = append(utf16z(r.name));
    const record = append(Uint8Array.from([r.name.length + 1, 1, 0, 0, ...words([text])]));
    const id = m.textCount + i;
    textIds.set(r.id, id);
    rows.forEach(row => new DataView(row.buffer).setUint32(id * 4, record, true));
  });
  if (softFocus) GR3X_SOFT_FOCUS_ROWS.forEach((lang, row) => {
    const name = SOFT_FOCUS_NAMES[lang];
    const text = append(utf16z(name));
    const record = append(Uint8Array.from([name.length + 1, 1, 0, 0, ...words([text])]));
    new DataView(rows[row].buffer).setUint32(softText * 4, record, true);
  });
  if (dateImprint) GR3X_SOFT_FOCUS_ROWS.forEach((lang, row) => {
    [DATESTAMP_NAMES[lang], DATESTAMP_SHORT_TEXT, DATESTAMP_LONG_TEXT,
      ...(dateForm === 'submenu' ? [DATESTAMP_ON_OFF_NAMES[lang], DATESTAMP_STYLE_NAMES[lang]] : []),
      ...(date8 ? [DATESTAMP_ORIENT_NAMES[lang], datestampNameTexts(DATESTAMP_SHORT_TEXT)[lang], datestampNameTexts(DATESTAMP_LONG_TEXT)[lang]] : [])].forEach((name, k) => {
      const text = append(utf16z(name));
      const record = append(Uint8Array.from([name.length + 1, 1, 0, 0, ...words([text])]));
      new DataView(rows[row].buffer).setUint32((dateText + k) * 4, record, true);
    });
  });
  if (pictureCount) {
    const names = pictures.map(pic => { const text = append(utf16z(pic.name)); return append(Uint8Array.from([pic.name.length + 1, 1, 0, 0, ...words([text])])); });
    const head = pictureSub ? 3 : 2;
    rows.forEach((row, r) => {
      (pictureSub ? [GR3X_TYPE_NAMES[r], GR3X_PICTURE_NAMES[r], GR3X_PICTURE_ORIGINAL[r]] : [GR3X_PICTURE_LINE_NAMES[r], GR3X_PICTURE_ORIGINAL[r]]).forEach((name, k) => {
        const text = append(utf16z(name));
        const record = append(Uint8Array.from([name.length + 1, 1, 0, 0, ...words([text])]));
        new DataView(row.buffer).setUint32((pictureText + k) * 4, record, true);
      });
      names.forEach((record, k) => new DataView(row.buffer).setUint32((pictureText + head + k) * 4, record, true));
    });
  }
  // Extras: the menu lines' texts, in every language.
  lineAssets.texts.forEach((names, k) => GR3X_TEXT_ROWS.forEach((lang, row) => {
    const text = append(utf16z(names[lang]));
    const record = append(Uint8Array.from([names[lang].length + 1, 1, 0, 0, ...words([text])]));
    new DataView(rows[row].buffer).setUint32((lineText + k) * 4, record, true);
  }));
  // Extras: "Setting6".."SettingN" (more ADJ slots), each language's from its own "Setting1".
  if (adjTexts) rows.forEach(row => {
    const desc = new DataView(row.buffer).getUint32(GR3X_ADJ_TEXT_SETTING1 * 4, true), units = read(desc, 1)[0], t = read(word(desc + 4), Math.max(0, units - 1) * 2);
    let setting1 = ''; for (let i = 0; i + 1 < units; i++) setting1 += String.fromCharCode(t[2 * i] | (t[2 * i + 1] << 8));
    for (let j = 0; j < adjTexts; j++) {
      const name = gr3xSettingName(setting1, 6 + j);
      const text = append(utf16z(name));
      const record = append(Uint8Array.from([name.length + 1, 1, 0, 0, ...words([text])]));
      new DataView(row.buffer).setUint32((adjText + j) * 4, record, true);
    }
  });
  // Extras: Snap Focus Distance in feet, in every language (units.ts).
  if (extras?.distanceFeet) {
    const textOf = (record: number) => {
      const n = read(record, 1)[0], t = read(word(record + 4), Math.max(0, n - 1) * 2);
      let out = ''; for (let i = 0; i + 1 < n; i++) out += String.fromCharCode(t[2 * i] | (t[2 * i + 1] << 8));
      return out;
    };
    const feet = GR3X_SNAP_FEET.map(name => { const text = append(utf16z(name)); return append(Uint8Array.from([name.length + 1, 1, 0, 0, ...words([text])])); });
    rows.forEach(row => GR3X_SNAP_TEXT_IDS.forEach((id, k) => {
      const view = new DataView(row.buffer);
      if (textOf(view.getUint32(id * 4, true)) !== GR3X_SNAP_METRES[k]) fail('IIIx Snap Focus Distance texts are not the ones expected');
      view.setUint32(id * 4, feet[k], true);
    }));
  }
  const textRoots = append(words(rows.map(row => append(row))));
  for (const [low, high] of m.textRootSites) pair(low, high, 3, m.textRoots, textRoots, 'extended IIIx language directory');
  if (GR3X_TEXT_BOUND_IS_COMPARE) m.textBounds.forEach((at, k) => patch(at, GR3X_TEXT_BOUND_WORDS[k], gr3xTextBoundWord(GR3X_TEXT_BOUND_WORDS[k], bound), 'extended IIIx text bound'));
  else for (const at of m.textBounds) patch(at, movWord(3, m.textCount - 1), movWord(3, columns - 1), 'extended IIIx text bound');

  // Extras' icons come last: the manual focus scale's labels in feet and inches (units.ts).
  const unitIcon = m.iconCount + additions.length + (softFocus ? 1 : 0) + dateIconCount + pictureCount + (pictureSub ? GR3X_FACTORY_PICTURES.length : 0);
  // Then the battery percentage's 10 %..100 %, "?", "!" (battery.ts).
  const batteryIcon = unitIcon + (extras?.distanceFeet ? GR3X_UNIT_LABELS.length : 0);
  // Then the icons of the added menu lines (menu-lines.ts).
  const lineIcon = batteryIcon + (extras?.batteryPercent ? GR3X_BATTERY_ICON_COUNT : 0);
  const iconCount = lineIcon + lineAssets.icons.length;
  const iconCatalog = new Uint8Array(iconCount * 4);
  iconCatalog.set(read(m.iconRoot, m.iconCount * 4));
  const pixels = additions.map(r => drawRatioIcon(r.ratio));
  let iconOffset = originalIcons.length;
  additions.forEach((r, i) => {
    if (iconOffset % 4) fail('IIIx ICONBIN alignment');
    const descriptor = append(Uint8Array.from([60, 0, 40, 0, ...words([iconOffset / 4])]));
    const id = m.iconCount + i;
    new DataView(iconCatalog.buffer).setUint32(id * 4, descriptor, true);
    iconIds.set(r.id, id); iconOffset += pixels[i].length;
  });
  if (softFocus) {
    const icon = drawSoftFocusIcon();
    if (iconOffset % 4) fail('IIIx ICONBIN alignment');
    const descriptor = append(Uint8Array.from([40, 0, 40, 0, ...words([iconOffset / 4])]));
    new DataView(iconCatalog.buffer).setUint32(softIcon * 4, descriptor, true);
    pixels.push(icon); iconOffset += icon.length;
  }
  if (dateImprint) [[false, false], [true, false], ...(date8 ? [[false, true], [true, true]] : [])].forEach(([long, name], k) => {
    const icon = drawStyleIcon(long, name);
    if (iconOffset % 4) fail('IIIx ICONBIN alignment');
    const descriptor = append(Uint8Array.from([40, 0, 40, 0, ...words([iconOffset / 4])]));
    new DataView(iconCatalog.buffer).setUint32((dateIcon + k) * 4, descriptor, true);
    pixels.push(icon); iconOffset += icon.length;
  });
  if (pictureSub) {
    const dir = readRes(decoded);
    const factory = GR3X_FACTORY_PICTURES.map(path => { const jpeg = resFile(decoded, path, dir); if (!jpeg) fail(`IIIx RES has no ${path}`); return jpeg!; });
    [...factory, ...pictures.map(pic => pic.jpeg)].forEach((jpeg, k) => {
      const icon = gr3xPreview(jpeg);
      if (iconOffset % 4) fail('IIIx ICONBIN alignment');
      const descriptor = append(Uint8Array.from([GR3X_PREVIEW_W & 255, GR3X_PREVIEW_W >> 8, GR3X_PREVIEW_H, 0, ...words([iconOffset / 4])]));
      new DataView(iconCatalog.buffer).setUint32((pictureIcon + k) * 4, descriptor, true);
      pixels.push(icon); iconOffset += icon.length;
    });
  } else pictures.forEach((pic, k) => {
    const icon = gr3xPictureIcon(pic.jpeg);
    if (iconOffset % 4) fail('IIIx ICONBIN alignment');
    const descriptor = append(Uint8Array.from([40, 0, 40, 0, ...words([iconOffset / 4])]));
    new DataView(iconCatalog.buffer).setUint32((pictureIcon + k) * 4, descriptor, true);
    pixels.push(icon); iconOffset += icon.length;
  });
  if (extras?.distanceFeet) {
    GR3X_UNIT_LABELS.forEach((name, k) => {
      const icon = gr3xUnitLabelPixels(name);
      if (iconOffset % 4) fail('IIIx ICONBIN alignment');
      const descriptor = append(Uint8Array.from([GR3X_UNIT_ICON_W, 0, GR3X_UNIT_ICON_H, 0, ...words([iconOffset / 4])]));
      new DataView(iconCatalog.buffer).setUint32((unitIcon + k) * 4, descriptor, true);
      pixels.push(icon); iconOffset += icon.length;
    });
    installGr3xScaleFeet({ patch, word }, unitIcon);
  }
  const batteryEntries = extras?.batteryPercent ? (() => {
    gr3xBatteryIconPixels().forEach((icon, k) => {
      if (iconOffset % 4) fail('IIIx ICONBIN alignment');
      const descriptor = append(Uint8Array.from([GR3X_BATTERY_ICON_W, 0, GR3X_BATTERY_ICON_H, 0, ...words([iconOffset / 4])]));
      new DataView(iconCatalog.buffer).setUint32((batteryIcon + k) * 4, descriptor, true);
      pixels.push(icon); iconOffset += icon.length;
    });
    return installGr3xBatteryPercent({ code, patch, word }, batteryIcon, extras.batteryDiag === true);
  })() : {};
  lineAssets.icons.forEach((icon, k) => {
    if (iconOffset % 4) fail('IIIx ICONBIN alignment');
    const descriptor = append(Uint8Array.from([40, 0, 40, 0, ...words([iconOffset / 4])]));
    new DataView(iconCatalog.buffer).setUint32((lineIcon + k) * 4, descriptor, true);
    pixels.push(icon); iconOffset += icon.length;
  });
  const lines = resolveGr3xMenuLines(menuLines, lineText, lineIcon);
  const iconRoot = append(iconCatalog);
  for (const [low, r] of m.iconRootSites) pair(low, low + 4, r, m.iconRoot, iconRoot, 'extended IIIx icon directory');
  for (const [at, r] of m.iconBounds) patch(at, movWord(r, m.iconCount - 1), movWord(r, iconCount - 1), 'extended IIIx icon bound');
  const lookup = (ids: Map<number, number>): number => code([...ids].map(([id, value]) =>
    `cmp r1,#${id}; movweq r0,#${value}; bxeq lr;`).join('\n') + 'mov r0,#0;bx lr;');
  const ratioText = lookup(textIds), ratioIcon = lookup(iconIds);
  patch(m.ratioText, 0xe3510000, branchWord(m.ratioText, ratioText), 'ratio identity to IIIx text ID');
  patch(m.ratioIcon, 0xe3510000, branchWord(m.ratioIcon, ratioIcon), 'ratio identity to IIIx icon ID');
  // Fn cycling uses the same menu entries. It does not intercept a physical dial.
  const fnCycle = code(geometry.ratios.map((r, i) =>
    `cmp r0,#${r.id}; moveq r1,#${geometry.ratios[(i + 1) % count].id}; beq selected;`).join('\n') +
    `mov r1,#${geometry.ratios[0].id}; selected:b #${m.fnJoin};`);
  patch(m.fnHook, 0xe5d31000, branchWord(m.fnHook, fnCycle), `Fn cycle through the ${spelled} menu entries`);
  const program = { code, patch, append, next: () => geometry.append.address + ((length + 3) & ~3), menu };
  const imageEntries = installGr3xImageIdentity(program);
  const developEntries = installGr3xDevelopAndPlayback(program);
  const afEntries = installGr3xAutofocus(program);
  const mapEntries = installGr3xMetering(program);
  const liveEntries = installGr3xLiveView(program);
  const rawEntries = installGr3xRawDevelopment(program);
  const shadingEntries = installGr3xShading(program);
  const softEntries = softFocus ? installGr3xAdjSoftFocus({ code, append, patch, word }, softText, softIcon, round10) : {};
  const fullRawEntries = installGr3xFullFrameRaw(program);
  if (dimLightAf) installGr3xDimLightAf(program);
  const matteEntries: Record<string, number> = extras?.ratioShade ? installGr3xMatte({ code, patch, word }, liveEntries.liveLookup, liveEntries.liveScale,
    extras.shadeMenu ? { ...GR3X_SETTING_BITS.shadeMenu, colours: GR3X_SHADE_COLOURS } : extras.ratioShadeTone ?? 'dark') : {};
  const gridEntries = extras?.customGrid ? installGr3xCustomGrid({ code, patch, word }, extras.customGrid, matteEntries.matteSetPoints) : {};
  const shadowEntries = extras?.shadowLearn ? installGr3xShadowLearn({ code, append, patch, word }) : {};
  // The HDR gain map, switched by its line of the still menu (menu-lines.ts gr3xHdrLine).
  const hdrEntries = extras?.hdrGainMap ? installGr3xHdrGainMap({ code, append, patch, word }, { offBit: { byte: GR3X_SETTING_BITS.hdrGainMap.byte, bit: GR3X_SETTING_BITS.hdrGainMap.shift } }) : {};
  const movieExposureEntries = extras?.movieExposure ? installGr3xMovieExposure({ code, patch, word }) : {};
  // The focus distance while autofocusing (afdist.ts), in feet with distances in feet.
  const afdistEntries = extras?.afDistance ? installGr3xAfDistance({ code, append, patch, word }, extras.distanceFeet === true) : {};
  // Constant Light: the lamp's hooks; its menu line goes on to the lamp's `set`.
  const lampEntries = extras?.constantLight ? installGr3xLamp({ code, patch, word }) : {};
  const menuLinesHooked = lines.map(l => l.id === GR3X_LAMP_LINE_ID ? { ...l, afterSet: lampEntries.lampSet } : l);
  // More ADJ lever slots: the controller here, ADJ Mode Setting's lines with the other menu additions below.
  const adjSlotsInstalled = adjSlots ? installGr3xAdjSlots({ code, append, patch, word, read }, adjSlots) : undefined;
  const adjMenu = adjSlotsInstalled ? gr3xAdjSlotsMenuParts({ code, append, patch, word, read }, adjSlots, adjSlotsInstalled,
    Array.from({ length: adjTexts }, (_, j) => adjText + j), GR3X_MENU_SITES.SELECT_TABLE, GR3X_MENU_SITES.SUB_TABLE) : undefined;
  // GR Mod's film grain (grain.ts): Execute's second word and the development step's look compare.
  const grainEntries = extras?.filmGrain ? installGr3xFilmGrain({ code, append, patch, word }) : {};
  const endScreen = pictureSub ? installGr3xEndScreen({ code, append, patch, word }, { ...endIds,
    choices: pictures.map(x => x.id!), resources: pictures.map((_, k) => GR3X_JPEG_TABLE_COUNT + k), ...(date8 ? { modeByte: true } : {}),
    ...(round10 ? { r10: { sites, u32: word } } : {}) }) : undefined;
  // Round 8: the names for the date imprint, per look of the stash word: the camera's own (checked
  // against its English texts), films (32 + k) by the names the image-control layer gives.
  const lookNames = date8 ? (() => {
    const en = word(m.textRoots + 1 * 4);
    const cameraText = (index: number) => {
      const desc = word(en + index * 4), n = read(desc, 1)[0], t = read(word(desc + 4), Math.max(0, n - 1) * 2);
      let out = ''; for (let i = 0; i + 1 < n; i++) out += String.fromCharCode(t[2 * i] | (t[2 * i + 1] << 8));
      return out;
    };
    for (const [look, text] of Object.entries(GR3X_FACTORY_LOOK_TEXTS)) if (cameraText(text) !== GR3X_FACTORY_LOOK_NAMES[Number(look)]) fail(`IIIx English name of look ${look}`);
    const films = layer.filmNames ?? [];
    if (films.length > 20) fail('IIIx film names');
    return { ...GR3X_FACTORY_LOOK_NAMES, ...Object.fromEntries(films.map((n, k) => [GR3X_STASH_FILM + k, n])) } as Record<number, string>;
  })() : undefined;
  // The order's screen beside the date imprint, added lines or more ADJ slots: its line, factory and key map parts with theirs
  // (look-menu.ts; alone it is installed whole by the image-control layer, as GR Mod 0.9.9's files).
  const lookShared = features.lookMenu === true && (dateImprint || lines.length > 0 || !!adjMenu);
  if (lookShared && (layer.lookMenuTextAfter === undefined || !Number.isInteger(layer.lookMenuTextAfter) || layer.lookMenuTextAfter < 0)) fail('IIIx look menu: the line\'s text');
  const lookText = lookShared ? columns + layer.lookMenuTextAfter! : 0;
  const lookLine = lookShared ? gr3xLookMenuLine({ code }, lookText) : 0;
  const dateEntries: Record<string, number> = dateImprint || pictureCount || lines.length || adjMenu ? {
    ...(endScreen ?? {}),
    ...(lookShared ? { lookMenuLine: lookLine, lookMenuText: lookText } : {}),
    ...installGr3xMenuAdditions({ code, append, patch, word, read }, { ...(dateImprint ? { date: dateIds, dateForm } : {}),
      ...(lookShared ? { look: { draw: lookLine, ...gr3xLookMenuIds() } } : {}),
      ...(pictureCount && !pictureSub ? { picture: pictureIds } : {}),
      ...(endScreen ? { endScreen: { typeText: endIds.typeText, pictureText: endIds.pictureText, lineType: endScreen.endScreenLineType, linePicture: endScreen.endScreenLinePicture } } : {}),
      ...(round7 ? { onOffText: true } : {}), ...(date8 ? { round8: true } : {}), ...(round10 ? { zeroFillDone: true } : {}), ...(lines.length ? { lines: menuLinesHooked } : {}),
      ...(adjMenu ? { adjSlots: adjMenu } : {}) }),
    ...(dateImprint ? installGr3xDateImprintStage({ code, append, patch, word, read },
      round7 ? { stash: GR3X_HALATION_STASH, monoFilms: layer.monoFilms ?? [], ...(lookNames ? { names: lookNames } : {}), ...(round10 ? { r10: true } : {}) } : undefined) : {}),
    ...(pictureCount ? installGr3xPictureStage({ code, append, patch, word, read }, pictureCount, { pick: !pictureSub }) : {}) } : {};
  const adjSubmenuEntries = adjMenu ? installGr3xAdjSlotsSubmenu({ code, append, patch, word, read }, adjSlots, dateEntries.adjSlotsExtraRecord) : {};
  // Round 7 without films: the look word for the date imprint (the image-control layer's
  // development adapter writes it when there are films), and the settings guard.
  const lookEntries = round7 && !layer.looksFollow ? (() => {
    const out: Record<string, number> = {};
    if (dateImprint) {
      // ldrb r2,[r3,#0x77c] (the frame's look): also store look | 0x10000 (level 0: no halation).
      // Round 8: in RAW development also the orientation and the look of the picture (datestamp.ts).
      const stash = date8 ? code(`push {r0,r1,r4,r5,ip,lr};mrs r0,cpsr;ldrb r2,[r3,#0x77c];orr r4,r2,#0x10000;
        movw r5,#${GR3X_HALATION_STASH & 0xffff};movt r5,#${GR3X_HALATION_STASH >>> 16};str r4,[r5];${(round10 ? gr3xRawDevelopmentWordsR10 : gr3xRawDevelopmentWords)('r1', 'r4', 'r5', 'ip')}
        msr cpsr_f,r0;pop {r0,r1,r4,r5,ip,lr};b #${GR3X_DEVELOP_LOOK_READ + 4};`)
        : code(`push {r0,r1};mrs r0,cpsr;ldrb r2,[r3,#0x77c];orr r1,r2,#0x10000;push {r2};
        movw r2,#${GR3X_HALATION_STASH & 0xffff};movt r2,#${GR3X_HALATION_STASH >>> 16};str r1,[r2];pop {r2};msr cpsr_f,r0;pop {r0,r1};b #${GR3X_DEVELOP_LOOK_READ + 4};`);
      patch(GR3X_DEVELOP_LOOK_READ, 0xe5d3277c, branchWord(GR3X_DEVELOP_LOOK_READ, stash), 'date imprint: the look of the picture, for the steps after development');
      if (!sites.some(s => s.address === GR3X_ZERO_FILL_END))
        patch(GR3X_ZERO_FILL_END, GR3X_GAP, GR3X_HEAP_BASE, 'start-up zero fill reaches the heap base (clears the added RAM words)');
      out.lookStash = stash;
    }
    // Round 8: the Image Control order and hidden looks of the camera's own looks (with films the
    // image-control layer installs them).
    const layout = features.lookLayout && !isGr3xFactoryLayout(features.lookLayout, 0) ? features.lookLayout : undefined;
    if (features.lookLayout) validateGr3xLookLayout(features.lookLayout, 0);
    const layoutEntries = layout ? installGr3xLookLayout({ code, append, patch, u32: word, read }, layout, 0) : {};
    const guardOptions = { films: 0, maxRatio: gr3xMaxId(menu), ...(layout ? { hidden: layout.hidden } : {}), ...(round10 && softFocus ? { softFocusR10: true } : {}), ...(extras?.softFocusMenu ? { softFocusMenu: true } : {}),
      ...(round10 && softFocus && adjSlots ? { adjExtraSlots: GR3X_ADJ_SLOT_BYTES.slice(0, adjSlots - 5) } : {}) };
    return { ...out, ...layoutEntries, ...(round10 ? installGr3xGuardR10({ code, patch, u32: word, sites }, guardOptions) : installGr3xGuard({ code, patch, u32: word }, guardOptions)) };
  })() : {};
  const payload = new Uint8Array((length + 3) & ~3);
  let at = 0; for (const part of parts) { payload.set(part, at); at += part.length; }
  const iconAddition = new Uint8Array(iconOffset - originalIcons.length);
  at = 0; for (const px of pixels) { iconAddition.set(px, at); at += px.length; }
  return {
    schema: 1, kind: 'gr3x-adj-patchset' as const, profile: profile.id,
    originalRtosSha256: profile.rtosSha256, originalLength: p.rtosLength, base: BASE,
    sites, append: { address: geometry.append.address, bytes: hex(payload) }, geometry,
    entries: { ...geometry.entries, ...scaffold, ratioText, ratioIcon, fnCycle, ...imageEntries, ...developEntries, ...afEntries, ...mapEntries, ...liveEntries, ...rawEntries, ...shadingEntries, ...fullRawEntries, ...gridEntries, ...batteryEntries, ...shadowEntries, ...matteEntries, ...hdrEntries, ...grainEntries, ...movieExposureEntries, ...afdistEntries, ...lampEntries, ...softEntries, ...dateEntries, ...lookEntries, ...(adjSlotsInstalled?.entries ?? {}), ...adjSubmenuEntries },
    catalogs: { order, textRoots, textColumns: columns, iconRoot, iconCount },
    adjSoftFocus: softFocus,
    dateImprint: dateImprint ? { ...dateIds, form: dateForm, ...(round7 ? { iconOff: 296, iconOn: 297 } : {}), ...(lookNames ? { names: lookNames } : {}) } : undefined,
    round7,
    ...(round8 ? { round8 } : {}), ...(round9 ? { round9 } : {}), ...(round10 ? { round10 } : {}), ...(dimLightAf ? { dimLightAf } : {}), ...(features.wbPerLook === true ? { wbPerLook: true } : {}), ...(features.customsBeforeFilms === true ? { customsBeforeFilms: true } : {}), ...(features.liveLayout === true ? { liveLayout: true } : {}), ...(features.lookMenu === true ? { lookMenu: true } : {}), ...(extras ? { extras } : {}),
    ...(round8 && !layer.looksFollow && features.lookLayout && !isGr3xFactoryLayout(features.lookLayout, 0) ? { lookLayout: { order: [...features.lookLayout.order], hidden: [...features.lookLayout.hidden] } } : {}),
    pictures: pictureCount ? (pictureSub ? { form: 'submenu' as const, count: pictureCount, ...endIds, names: pictures.map((_, k) => endIds.factoryText + 1 + k),
      factoryIcons: [...endIds.factoryIcons], icons: [...endIds.icons], choices: pictures.map(x => x.id!) }
      : { ...pictureIds, count: pictureCount, names: [...pictureIds.names], icons: [...pictureIds.icons] }) : undefined,
    iconAddition: { originalLength: originalIcons.length, originalSha256: await sha256Hex(originalIcons), bytes: hex(iconAddition) },
    ratios: geometry.ratios.map(r => ({ ...r, textId: textIds.get(r.id)!, iconId: iconIds.get(r.id)! })),
    menu: menu.map(r => ({ ...r })),
    firmwareGenerated: false, hardwareTested: false, rearDialPatched: false,
    blockers: ['physical update and camera startup', 'power-cycle and U-mode storage',
      'real ADJ rendering, AF/AE/ISP, JPEG/RAW capture and playback'],
  };
}
