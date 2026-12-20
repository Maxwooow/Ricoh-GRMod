// SPDX-License-Identifier: GPL-2.0-only
/**
 * The focus distance while autofocusing for GR III 2.10 / IIIx 1.60 (extras' `afDistance`; as GR IV's,
 * ../gr4v120/aspect/afdist.ts, whose header describes the mechanism): in the autofocus settings the camera's
 * manual focus distance scale is shown while an autofocus is asked for, and the distance is written under the
 * focus frame ("0.35M", "1.8M", "INF"; with `distanceFeet` "13.8IN", "5.9FT").
 *
 * GR III's shooting screen is GR IV's design, function for function; what differs is where things are and one
 * item less. Each counterpart was found by comparing code (tools/gr3extras/afdist_check.py runs the camera's own
 * code of each of them in the emulator):
 *  - LiveViewController: views at screen + 0x15C (GR IV too); 0x5D views (GR IV 0x5E) from the table 0x53B3023C,
 *    built by 0x5316CD28 (GR IV 0x53184428, the same code) at 0x53173308 in the constructor (r1 the views, the
 *    result not used); the items are 0..0x2E: GR IV's item 43 is not there, so the focus frames' view is item 43
 *    (GR IV 44), the frames views 61..85 and the 68 x 68 target view 86 (GR IV 62..87). The places table is
 *    0x53B2FC5C (0x2F x 8 bytes a layout; item 26 at 0,160 / 0,160 / 0,280 / 0,280 as GR IV), the layout byte
 *    screen + 0x2D0 (GR IV 0x2D4), the screen's record screen + 0x4E8 (GR IV 0x4EC). The item functions'
 *    table is 0x53B2FA40.
 *  - Item 26, the scale (type 4, 60 x 200; allocated with 0x128 bytes at 0x533ADDC4 in the view factory
 *    0x533AD7F0, constructor 0x5339378C, destructor 0x53393010: GR IV's code). Its function 0x53171BD4 is GR IV's
 *    0x53189E30 with GR III's record offsets: Focus setting record + 0x958 (GR IV 0x998; the same 16 cases, the
 *    autofocus settings' case 0x53171E74), the distance in mm record + 0x6C8 (GR IV 0x6E8; passed to the scale's
 *    update 0x53393AA8 as on GR IV); the way out 0x53171BFC, "hide" 0x53171C6C, "show" 0x53171D24.
 *  - The focus request state (0x5320B73C; GR IV 0x5324105C): GR III has one byte less. Its request functions
 *    (each starts the autofocus through 0x532AECC8 and sets its byte) set 8 (the half-press; the frames read it
 *    through 0x532AEE68), 0xB, 0xC, 0xD, 0x10, and 0x11 "started for the half-press" (0x532AEE00); GR IV's 0x11
 *    and 0x12 are GR III's 0x10 and 0x11. The camera's own test in the autofocus settings is byte 0xC (0x532AEE48).
 *  - Item 43, the focus frames' view: its function 0x53174A58 (GR IV 0x5318D7D0), its way out 0x53174AA8, "hide
 *    every frame" 0x531742C4 (first frame at screen + 0x250, the target at + 0x2B4), the frames of an area in
 *    focus 0x53174740 (kind 0x1B, set by 0x53398380).
 *  - Views: SetVisible 0x533AD3C0, Move 0x533AC660, SetWidth 0x533AC8A0, AddChild 0x533ABA64; the text view
 *    (type 0, AsciiView): SetText 0x53390EF8, its alignment 0x53390D94, font 0x53390DB0, edge 0x53390FF8, its
 *    text's width 0x53391648.
 *
 * The module is GR IV's afdist.c compiled with these offsets (tools/gr3extras/afdist/gen.py). The stubs are GR IV's
 * with the request bytes 8, 0xB, 0xD, 0x10, 0x11. No state outside the views. 2.20 / 2.21 through the address tables.
 */
import { branchWord, movWord } from '../aspect/arm';
import { FirmwareError } from '../types';
import { GR3X_AFDIST_CODE, GR3X_AFDIST_CODE_LENGTH } from './afdist-code';
import { adr } from './target';

export const GR3X_AFDIST_MAGIC = 0x41464453; // "SDFA" (bytes), as GR IV's

const LV_VIEWS = adr(0x53b3023c);
const LV_VIEW_COUNT = 0x5d;
const LV_BUILD_CALL = adr(0x53173308);
const BUILD_VIEWS = adr(0x5316cd28);
const LV_LAYOUT = adr(0x53173328);
const LV_PLACES = adr(0x53b2fc5c);
const LV_ITEMS = adr(0x53b2fa40);
const SCALE_ITEM = 26;
const SCALE_FN = adr(0x53171bd4);
const SCALE_AF_CASE = adr(0x53171e74);
const SCALE_SHOW = adr(0x53171d24);
const SCALE_HIDE = adr(0x53171c6c);
const SCALE_EXIT = adr(0x53171bfc);
const SCALE_ALLOC = adr(0x533addc4);
const SCALE_CTOR = adr(0x5339378c);
const SCALE_BYTES = 0x128;
const SCALE_CTOR_CLEARS = adr(0x53393808);
const SCALE_DTOR = adr(0x53393010);
const SCALE_DTOR_BASE = adr(0x53393118);
const VIEW_BASE_DTOR = adr(0x53393c30);
const FOCUS_REQUESTS = adr(0x5320b73c);
const REQUEST_C = adr(0x532aee48);
/** Readers of the request bytes 8 (half-press), 0xB, 0x11 (started for the half-press). */
const REQUEST_READERS: readonly (readonly [number, number])[] = [[adr(0x532aee68), 8], [adr(0x532aee40), 0xb], [adr(0x532aee60), 0x11]];
/** The request functions that set 0xD and 0x10 (strb r3, [r4, #byte] after the call that starts the autofocus). */
const REQUEST_SETTERS: readonly (readonly [number, number])[] = [[adr(0x532b0620), 0xd], [adr(0x532b072c), 0x10]];
const START_AF = adr(0x532aecc8);
const VIEW_FACTORY = adr(0x533ad7f0);
const ADD_CHILD = adr(0x533aba64);
const SET_VISIBLE = adr(0x533ad3c0);
const SET_TEXT = adr(0x53390ef8);
const SET_ALIGN = adr(0x53390d94);
const SET_FONT = adr(0x53390db0);
const SET_EDGE = adr(0x53390ff8);
const MOVE = adr(0x533ac660);
const TEXT_WIDTH = adr(0x53391648);
const SET_WIDTH = adr(0x533ac8a0);
const FRAMES_ITEM = 43;
const FRAME_FIRST = 61;
const FRAME_COUNT = 25;
const FRAMES_FN = adr(0x53174a58);
const FRAMES_EXIT = adr(0x53174aa8);
const FRAMES_HIDE_ALL = adr(0x531742c4);
const FRAMES_AREA = adr(0x53174740);
const FRAME_SET_KIND = adr(0x53398380);

export interface Gr3xAfDistanceProgram {
  code(source: string): number;
  append(bytes: Uint8Array): number;
  patch(address: number, expected: number, replacement: number, reason: string): void;
  word(address: number): number;
}

const u32le = (values: number[]): Uint8Array => {
  const out = new Uint8Array(values.length * 4), v = new DataView(out.buffer);
  values.forEach((x, i) => v.setUint32(i * 4, x >>> 0, true));
  return out;
};

/** The places changed (for the checks). */
export const gr3xAfDistanceSites = () => ({ LV_BUILD_CALL, SCALE_AF_CASE, SCALE_EXIT, SCALE_ALLOC, SCALE_CTOR_CLEARS, SCALE_DTOR_BASE, FRAMES_EXIT });

/** `feet`: the number in feet and inches (with `distanceFeet`). */
export function installGr3xAfDistance(p: Gr3xAfDistanceProgram, feet: boolean): Record<string, number> {
  const bad = (what: string): never => { throw new FirmwareError('unexpected-layout', `IIIx focus distance: ${what}`); };
  const want = (at: number, expected: number, what: string) => { if (p.word(at) !== expected) bad(`${what} (${at.toString(16)})`); };
  const byte = (at: number) => p.word(at) & 0xff;
  // The views: view 0 the root, item 26 the scale (type 4, 60 x 200), the frames' view and its 25 frames and target.
  if (byte(LV_VIEWS) !== 1 || byte(LV_VIEWS + SCALE_ITEM * 0x18) !== 4) bad('the shooting screen\'s views');
  want(LV_VIEWS + SCALE_ITEM * 0x18 + 0xc, 60, 'the scale\'s width');
  want(LV_VIEWS + SCALE_ITEM * 0x18 + 0x10, 200, 'the scale\'s height');
  want(LV_ITEMS + SCALE_ITEM * 8, SCALE_FN, 'the scale\'s function');
  want(LV_PLACES + SCALE_ITEM * 8, 0, 'the scale\'s place');
  want(LV_PLACES + SCALE_ITEM * 8 + 4, 160, 'the scale\'s place');
  want(LV_LAYOUT + 0x48, 0xe5d432d0, 'the layout byte'); // ldrb r3, [r4, #0x2d0]
  want(LV_LAYOUT + 0x44, 0xe3a0502f, 'the item count'); // mov r5, #0x2f
  want(LV_LAYOUT + 0x54, 0xe3a06f5e, 'a layout\'s places'); // mov r6, #0x178
  want(LV_LAYOUT + 0x60, movWord(2, LV_PLACES & 0xffff), 'the places');
  want(LV_LAYOUT + 0x68, movWord(2, LV_PLACES >>> 16, true), 'the places');
  want(LV_BUILD_CALL, branchWord(LV_BUILD_CALL, BUILD_VIEWS, 14, true), 'the call that builds the views');
  want(LV_BUILD_CALL - 0x18, 0xe3a0305d, 'the view count'); // mov r3, #0x5d
  want(LV_BUILD_CALL - 0x28, 0xe1a01006, 'the views'); // mov r1, r6 (screen + 0x15c)
  want(LV_BUILD_CALL + 4, 0xe1a00004, 'the builder\'s result is not used'); // mov r0, r4
  want(SCALE_ALLOC, 0xe3a00f4a, 'the scale\'s allocation'); // mov r0, #0x128
  want(SCALE_ALLOC + 0x14, branchWord(SCALE_ALLOC + 0x14, SCALE_CTOR, 14, true), 'the scale\'s constructor');
  want(SCALE_CTOR_CLEARS - 4, 0xe3a08014, 'the scale\'s constructor'); // mov r8, #0x14
  want(SCALE_CTOR_CLEARS, 0xe58450ec, 'the scale\'s constructor'); // str r5, [r4, #0xec]
  want(SCALE_CTOR_CLEARS + 4, 0xe58450f0, 'the scale\'s constructor');
  want(SCALE_CTOR + 0x40, 0xe3a05000, 'the scale\'s constructor'); // mov r5, #0
  want(SCALE_DTOR, 0xe1a0c00d, 'the scale\'s destructor');
  want(SCALE_DTOR_BASE - 0x18, 0xe5940110, 'the scale\'s destructor'); // ldr r0, [r4, #0x110]
  want(SCALE_DTOR_BASE - 0xc, 0xe5903000, 'the scale\'s destructor'); // ldr r3, [r0]
  want(SCALE_DTOR_BASE - 8, 0xe5933004, 'the scale\'s destructor'); // ldr r3, [r3, #4]
  want(SCALE_DTOR_BASE - 4, 0xe12fff33, 'the scale\'s destructor'); // blx r3
  want(SCALE_DTOR_BASE, 0xe1a00004, 'the scale\'s destructor'); // mov r0, r4
  want(SCALE_DTOR_BASE + 4, branchWord(SCALE_DTOR_BASE + 4, VIEW_BASE_DTOR, 14, true), 'the scale\'s base destructor');
  // Item 26's function.
  want(SCALE_FN, 0xe1a0c00d, 'the scale\'s function');
  want(SCALE_FN + 0x20, 0xe591615c, 'the scale\'s function'); // ldr r6, [r1, #0x15c]
  want(SCALE_EXIT, 0xe24bc030, 'the scale\'s way out'); // sub ip, fp, #0x30
  want(SCALE_EXIT + 4, 0xe1a00006, 'the scale\'s way out'); // mov r0, r6
  want(SCALE_EXIT + 8, 0xe1a01005, 'the scale\'s way out'); // mov r1, r5
  want(SCALE_EXIT + 0x18, branchWord(SCALE_EXIT + 0x18, SET_VISIBLE), 'the scale\'s way out');
  want(SCALE_HIDE, 0xe3a05000, 'the scale hidden'); // mov r5, #0
  want(SCALE_HIDE + 4, branchWord(SCALE_HIDE + 4, SCALE_EXIT), 'the scale hidden');
  want(SCALE_AF_CASE, 0xe1a00009, 'the autofocus settings\' case'); // mov r0, sb
  want(SCALE_AF_CASE + 4, branchWord(SCALE_AF_CASE + 4, FOCUS_REQUESTS, 14, true), 'the autofocus settings\' case');
  want(SCALE_AF_CASE + 8, branchWord(SCALE_AF_CASE + 8, REQUEST_C, 14, true), 'the autofocus settings\' case');
  want(SCALE_AF_CASE + 0x10, branchWord(SCALE_AF_CASE + 0x10, SCALE_HIDE, 0), 'the autofocus settings\' case');
  want(SCALE_AF_CASE + 0x14, 0xe59434e8, 'the screen\'s record'); // ldr r3, [r4, #0x4e8]
  want(SCALE_AF_CASE + 0x20, branchWord(SCALE_AF_CASE + 0x20, SCALE_SHOW, 1), 'the autofocus settings\' case');
  want(SCALE_AF_CASE - 0x50, 0xe5d33958, 'the Focus setting'); // ldrb r3, [r3, #0x958]
  want(SCALE_SHOW, 0xe1a00009, 'the scale shown'); // mov r0, sb
  want(SCALE_SHOW + 0x30, 0xe59434e8, 'the screen\'s record'); // ldr r3, [r4, #0x4e8]
  want(SCALE_SHOW + 0x3c, 0xe59396c8, 'the distance'); // ldr sb, [r3, #0x6c8]
  want(REQUEST_C, 0xe5d0000c, 'the request byte 0xC');
  for (const [reader, b] of REQUEST_READERS) want(reader, (0xe5d00000 | b) >>> 0, `the request byte ${b}`); // ldrb r0, [r0, #byte]
  for (const [setter, b] of REQUEST_SETTERS) {
    want(setter - 8, branchWord(setter - 8, START_AF, 14, true), `the request ${b}`);
    want(setter, (0xe5c43000 | b) >>> 0, `the request ${b}`); // strb r3, [r4, #byte]
  }
  for (const f of [BUILD_VIEWS, VIEW_FACTORY, ADD_CHILD, SET_TEXT, MOVE, SCALE_CTOR]) want(f, 0xe1a0c00d, 'a view function');
  want(BUILD_VIEWS + 0x28, branchWord(BUILD_VIEWS + 0x28, VIEW_FACTORY, 14, true), 'the view factory');
  want(SET_VISIBLE, 0xe5d0209e, 'SetVisible'); // ldrb r2, [r0, #0x9e]
  want(SET_ALIGN, 0xe5d020ec, 'the text\'s alignment');
  want(SET_FONT + 4, 0xe5d00108, 'the text\'s font');
  want(SET_EDGE, 0xe5d020f4, 'the text\'s edge');
  // The focus frames.
  if (byte(LV_VIEWS + FRAMES_ITEM * 0x18) !== 9) bad('the focus frames\' view');
  for (let i = 0; i < FRAME_COUNT; i++) {
    if (byte(LV_VIEWS + (FRAME_FIRST + i) * 0x18) !== 5) bad('the focus frames');
    want(LV_VIEWS + (FRAME_FIRST + i) * 0x18 + 0x14, FRAMES_ITEM, 'the focus frames\' parent');
  }
  if (byte(LV_VIEWS + (FRAME_FIRST + FRAME_COUNT) * 0x18) !== 0xa) bad('the focus target');
  want(LV_VIEWS + (FRAME_FIRST + FRAME_COUNT) * 0x18 + 0x14, FRAMES_ITEM, 'the focus target\'s parent');
  if (byte(LV_VIEWS + LV_VIEW_COUNT * 0x18) === 5) bad('more views than expected');
  want(LV_ITEMS + FRAMES_ITEM * 8, FRAMES_FN, 'the focus frames\' function');
  want(FRAMES_FN, 0xe1a0c00d, 'the focus frames\' function');
  want(FRAMES_FN + 0x24, 0xe1a05000, 'the focus frames\' function'); // mov r5, r0
  want(FRAMES_EXIT - 4, branchWord(FRAMES_EXIT - 4, SET_VISIBLE, 14, true), 'the focus frames\' way out');
  want(FRAMES_EXIT, 0xe51b2030, 'the focus frames\' way out'); // ldr r2, [fp, #-0x30]
  want(FRAMES_EXIT + 4, 0xe5943000, 'the focus frames\' way out'); // ldr r3, [r4]
  want(FRAMES_EXIT + 0x10, 0xe24bd028, 'the focus frames\' way out'); // sub sp, fp, #0x28
  want(FRAMES_FN + 0x70, branchWord(FRAMES_FN + 0x70, FRAMES_EXIT, 1), 'the focus frames\' early way out');
  want(FRAMES_FN + 0x80, branchWord(FRAMES_FN + 0x80, FRAMES_EXIT, 1), 'the focus frames\' early way out');
  want(FRAMES_HIDE_ALL + 0x10, 0xe5900250, 'the first frame'); // ldr r0, [r0, #0x250]
  want(FRAMES_HIDE_ALL + 0x13c, 0xe59402b4, 'the focus target'); // ldr r0, [r4, #0x2b4]
  want(FRAMES_AREA + 0xe0, 0xe3a0101b, 'an area\'s frame'); // mov r1, #0x1b
  want(FRAMES_AREA + 0xe4, branchWord(FRAMES_AREA + 0xe4, FRAME_SET_KIND, 14, true), 'an area\'s frame');
  want(FRAME_SET_KIND, 0xe5d020ee, 'a frame\'s kind'); // ldrb r2, [r0, #0xee]
  want(MOVE + 4, 0xe2803020, 'a view\'s rectangle'); // add r3, r0, #0x20
  want(TEXT_WIDTH, 0xe1a0c00d, 'the text\'s width');
  want(SET_WIDTH, 0xe1a0c00d, 'a view\'s width');
  want(SET_WIDTH + 4, 0xe2803020, 'a view\'s width');

  const module = Uint8Array.from(atob(GR3X_AFDIST_CODE), (c) => c.charCodeAt(0));
  if (module.length !== GR3X_AFDIST_CODE_LENGTH) throw new FirmwareError('internal', 'IIIx focus distance: embedded module length');
  const code = p.append(module);
  const ctx = p.append(u32le([GR3X_AFDIST_MAGIC, VIEW_FACTORY, ADD_CHILD, SET_VISIBLE, SET_TEXT, SET_ALIGN, SET_FONT, SET_EDGE, MOVE, LV_PLACES, feet ? 1 : 0, TEXT_WIDTH, SET_WIDTH]));
  const loadCtx = `movw r0, #${ctx & 0xffff}; movt r0, #${ctx >>> 16}`;

  // The scale's view with four more words (afdist.c: VIEW_WORDS).
  p.patch(SCALE_ALLOC, 0xe3a00f4a, 0xe3a00f4e, 'focus distance: four more words after the distance scale\'s view'); // mov r0, #0x138
  const clears = p.code(
    `str r5, [r4, #0xec]
     str r5, [r4, #${SCALE_BYTES}]; str r5, [r4, #${SCALE_BYTES + 4}]; str r5, [r4, #${SCALE_BYTES + 8}]; str r5, [r4, #${SCALE_BYTES + 12}]
     b #${SCALE_CTOR_CLEARS + 4}`);
  p.patch(SCALE_CTOR_CLEARS, 0xe58450ec, branchWord(SCALE_CTOR_CLEARS, clears), 'focus distance: a new distance scale has no number yet');
  const frees = p.code(
    `ldr r0, [r4, #${SCALE_BYTES}]
     cmp r0, #0; beq done
     mov r3, #0; str r3, [r4, #${SCALE_BYTES}]
     ldr r3, [r0]; ldr r3, [r3, #4]
     mov lr, pc; bx r3
     done: mov r0, r4
     b #${SCALE_DTOR_BASE + 4}`);
  p.patch(SCALE_DTOR_BASE, 0xe1a00004, branchWord(SCALE_DTOR_BASE, frees), 'focus distance: the number is freed with the distance scale');
  // The screen has built its views (r1 the views): the number's view.
  const create = p.code(
    `push {r4, lr}
     mov r4, r1
     bl #${BUILD_VIEWS}
     mov r2, r4; mov r1, #0
     ${loadCtx}; bl #${code}
     pop {r4, pc}`);
  p.patch(LV_BUILD_CALL, branchWord(LV_BUILD_CALL, BUILD_VIEWS, 14, true), branchWord(LV_BUILD_CALL, create, 14, true), 'focus distance: the number\'s view, when the shooting screen has built its views');
  // The autofocus settings: the scale while an autofocus is asked for (half-press and the other ways); else the camera's own test.
  const asked = p.code(
    `mov r0, sb
     bl #${FOCUS_REQUESTS}
     ldrb r1, [r0, #8]
     ldrb r2, [r0, #0xb]; orr r1, r1, r2
     ldrb r2, [r0, #0xd]; orr r1, r1, r2
     ldrb r2, [r0, #0x10]; orr r1, r1, r2
     ldrb r2, [r0, #0x11]; orrs r1, r1, r2
     bne #${SCALE_SHOW}
     mov r0, sb
     b #${SCALE_AF_CASE + 4}`);
  p.patch(SCALE_AF_CASE, 0xe1a00009, branchWord(SCALE_AF_CASE, asked), 'focus distance: the distance scale while an autofocus is asked for');
  // The way out of the scale's function (r4 the screen, r6 the scale, r5 shown): the number with it.
  const number = p.code(
    `mov r2, r4; mov r3, r6
     cmp r5, #0
     moveq r1, #1; movne r1, #2
     ${loadCtx}; bl #${code}
     sub ip, fp, #0x30
     b #${SCALE_EXIT + 4}`);
  p.patch(SCALE_EXIT, 0xe24bc030, branchWord(SCALE_EXIT, number), 'focus distance: the number with the distance scale');
  // The way out of the focus frames' function (r5 the screen; r0..r3 are free there): the number under the frames.
  const under = p.code(
    `mov r2, r5; mov r1, #3
     ${loadCtx}; bl #${code}
     ldr r2, [fp, #-0x30]
     b #${FRAMES_EXIT + 4}`);
  p.patch(FRAMES_EXIT, 0xe51b2030, branchWord(FRAMES_EXIT, under), 'focus distance: the number under the focus frame');
  return { afdistModule: code, afdistCtx: ctx, afdistCreate: create, afdistAsked: asked, afdistNumber: number, afdistUnder: under, afdistClears: clears, afdistFrees: frees };
}
