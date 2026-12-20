// SPDX-License-Identifier: GPL-2.0-only
/**
 * More ADJ lever slots on GR III 2.10 / IIIx 1.60 (and 2.20 / 2.21 through the address tables): N = 6, 7 or 8 slots
 * instead of the camera's five (GR IV: ../gr4v120/aspect/adjslots.ts, the same design). Option `adjSlots` of the
 * extras (extras.ts); nothing here runs without it.
 *
 * What the camera has, read in the 2.10 code side by side with GR IV 1.20's (same source, other object layout):
 *  - five slot bytes of the user-settings record (*0x55063F34): CustomAdjMode1..5 at 0x918, 0x91A, .. 0x920 (entries
 *    {value; flag}, so stride 2; GR IV 0x920..0x924), each an ADJ function 0..0x13 (0 none), read by five getters
 *    0x5324633C + 12 k (user data object 0x55063F30 in r0, record at +4) and written by five setters 0x532435A8 + 16 k
 *    (the record in use only). The slot last used is CustomStillAdjFocusPos 0x914 (CustomMovieAdjFocusPos 0x916 in the
 *    fixed layout), getters 0x53246324 / 0x53246330, setters 0x53243560 / 0x53243584 that write all eight records.
 *  - AdjModeController (one object of 0x27C bytes, made once by the controller factory at 0x5316FEF4 and kept;
 *    constructor 0x531A1FE4; vtable 0x53B394E0): 37 views bound by BindViews 0x5316CD28 from the table at 0x53B3955C
 *    (24 bytes each: kind, x, y, width, height, parent) to +0x15C..+0x1EC. They are GR IV's 39 without its two views of
 *    kind 6 at 22 / 23: five slot frames (+0x16C.., x 425 + 60 k), the selection frame (+0x180), five slot icons
 *    (+0x184..), parents from entry 23 on. The current slot at +0x1F4 (GR IV +0x1FC); per slot a 12-byte state, two
 *    layouts (free, fixed) of five at +0x1F8 (stride 0x3C; GR IV +0x200); the fixed-layout flag at +0x270 (set on entry
 *    from the user data, 0x5326C1B4; in the fixed layout (movies) the five slots are fixed functions 0xC, 1, 6, 0xF, 0xE).
 *    GR III's members are GR IV's 8 bytes lower from the state on; its constructor clears the state with two loops
 *    where GR IV calls memset.
 *  - Code that knows there are five, each with its GR IV counterpart: SlotFunction 0x531A2820 (a jump table of five,
 *    an assertion past it, 0x531A2848; GR IV 0x531BEAB8), "can ADJ be used" (vtable 9, 0x5319FF9C: the five getters
 *    unrolled, after a test of record byte 0x44; GR IV 0x531BE5E4 tests its fixed layout instead), the strip
 *    (0x531A4168: five getters unrolled and a loop of five over +0x16C / +0x184; GR IV 0x531C0F74), which icons can be
 *    touched (0x531A2934: those holding a function; GR IV 0x531BEBF4 also asks the touch mode), the taps on the icons
 *    (0x531A1A58, five handlers 0x531A48F0 + 0x14 k, which select through 0x531A4864; GR IV 0x531BD078), next and
 *    previous slot (0x531A46EC / 0x531A47A8: five tries, wrap at 4), the first slot on entry (0x531A2A7C, from 0x914:
 *    five tries, wrap at 4), the selection frame's x (0x531A4114, 425 + 60 k) and the state functions (0x531A00C0,
 *    0x531A1E34, 0x531A2034 in the constructor, 0x531A3C48, 0x531A3E88, 0x531A4408, 0x531A4480, 0x531A462C; GR IV
 *    has one fewer, its select is compiled differently). A static search of the controller's code (0x5319FE00..
 *    0x531A4E00) for the offsets 0x1F8..0x270 and the stride finds no other access to the state.
 *  - The settings: Customize Settings' "ADJ Mode Setting" opens submenu record 9 (0x64 bytes, table 0x53B3FB10;
 *    GR IV's record 10) with five lines "Setting1".."Setting5" (texts 432..436, controller ids 0x02000091..95, value
 *    draw 0x531C4D20 + 0x48 k), each opening a list (SelectMenuController records 65..69 of the table 0x53B3C6C0, 0x40
 *    bytes: count 0x531B3BAC (19), draw (item, value) from the function list 0x53B4EBA0 (one per slot, all alike), set
 *    and "is current" through the slot's setter and getter). SubMenuController's code is GR IV's instruction for
 *    instruction (list made once with five rows, 0x531C606C; the list builder 0x531C60D4; OK 0x531C5D5C).
 *  - Not handled because it needs nothing: the debug shell's dumps of the five slots (0x5337981C..; prints only).
 *
 * What is changed (none of it without the option):
 *  - slots 6..N are kept in three padding bytes of the record reserved for this addition (menu-lines.ts:
 *    GR3X_SETTING_BITS.adjSlots*): 0x932, 0x933, 0x9B1; bits 0..4 the function; bits 5..7 of 0x932 the slot last used
 *    when it is 6..8 (then 0x914 holds 4; 0x914 only ever gets 0..4, what the official firmware knows), written in all
 *    eight records as the official setter writes 0x914. A stored function the ADJ Mode Setting list does not offer
 *    counts as none; the default (a cleared record) is none.
 *  - the controller object is 0x380 bytes: frames and icons of N slots at +0x27C / +0x29C, the per-slot state
 *    (2 x N x 12) at +0x2C0; the official instructions using the state are patched to the new place and stride
 *    (immediates only); the views are bound from a new table (frames, selection and icons of N slots, in the official
 *    order of kinds, a pitch of 52 instead of 60 and the function name narrower when the strip reaches it) by the
 *    module, which puts each view in its official member as well;
 *  - SlotFunction's out-of-range branch, vtable 9 (after the official one), the strip, the touchable icons, the taps and
 *    the selection frame's x go to the module (tools/gr3extras/adjslots/adjslots.c); next / previous / first slot try
 *    N slots and wrap at N - 1; the slot last used goes through the module. In the fixed layout the extra slots are
 *    empty and hidden, and the five fixed ones and the selection stand at the official places (425 + 60 k).
 *  - the settings (installGr3xAdjSlotsMenu): ADJ Mode Setting has N lines (texts of lines 6..N made from the camera's
 *    "Setting1" in each language), lines 6..N each a list that is ADJ Mode Setting 1's (record 65) with its own set and
 *    "is current". A submenu record holds five lines, so lines 6..N are kept in a record of their own (appended to the
 *    submenu table, never opened) that SubMenuController reads for record 9's lines 6..N (text, value icon x and value
 *    draw in the list builder, the controller id on OK); its list has N rows (made once for every submenu; rows from a
 *    record's line count on are hidden as officially), six of them in the list's area, scrolling beyond.
 * Known limits (as the other settings bytes, menu-lines.ts): Save Settings to U clears these bytes in that U slot (slots
 * 6..N of that U become empty); Reset Settings leaves them. The controller is never destroyed (the factory keeps it), so
 * the six extra views are not freed by its destructor (as on GR IV).
 */
import { assembleWords, branchWord } from '../aspect/arm';
import { FirmwareError } from '../types';
import { GR3X_ADJSLOTS_CODE, GR3X_ADJSLOTS_CODE_LENGTH, GR3X_ADJSLOTS_ENTRY } from './adjslots-code';
import { adr } from './target';

export const GR3X_ADJ_SLOTS_MIN = 6;
export const GR3X_ADJ_SLOTS_MAX = 8;
/** The settings bytes of slots 6..8 (bits 0..4; bits 5..7 of the first: the slot last used, 1..3 for 6..8). */
export const GR3X_ADJ_SLOT_BYTES = [0x932, 0x933, 0x9b1] as const;
/** Controller ids: the record of lines 6..8 (never opened) and the lists of slots 6..8. */
export const GR3X_ADJ_SLOTS_MENU_ID = 0x020001b8;
export const GR3X_ADJ_SLOTS_LIST_ID = 0x020001b9;
/** The new members and size of the controller. */
export const GR3X_ADJ_FRAMES = 0x27c, GR3X_ADJ_ICONS = 0x29c, GR3X_ADJ_STATE = 0x2c0, GR3X_ADJ_OBJECT = 0x380;
/** Strip geometry for N > 5: slots 52 apart, the last one where the camera's last one is (x 665). */
export const GR3X_ADJ_PITCH = 52;
const LAST_FRAME_X = 665, NAME_MARGIN = 5;
export const gr3xAdjFrameX = (n: number, k: number): number => LAST_FRAME_X - (n <= 5 ? 60 : GR3X_ADJ_PITCH) * (n - 1 - k);
const layoutStride = (n: number): number => 12 * n;

const fail = (m: string): never => { throw new FirmwareError('unexpected-layout', `IIIx ADJ slots: ${m}`); };
const lo = (v: number) => v & 0xffff, hi = (v: number) => v >>> 16;
const MOV_IP_SP = 0xe1a0c00d;

export interface Gr3xAdjSlotsProgram {
  code(source: string): number;
  append(bytes: Uint8Array): number;
  patch(address: number, expected: number, replacement: number, reason: string): void;
  word(address: number): number;
  read(address: number, size: number): Uint8Array;
}

function places() {
  return {
    newController: adr(0x5316fef4), operatorNew: adr(0x536af2a8), constructor: adr(0x531a1fe4),
    constructorBind: adr(0x531a20b4), bindViews: adr(0x5316cd28), viewTable: adr(0x53b3955c),
    vtableCanOpen: adr(0x53b39504), canOpen: adr(0x5319ff9c),
    slotFunction: adr(0x531a2820), slotFunctionOut: adr(0x531a2848), slotFunctionAssert: adr(0x531a28d8), slotFunctionReturn: adr(0x531a2904),
    draw: adr(0x531a4168), touchable: adr(0x531a2934), taps: adr(0x531a1a58), tapSelect: adr(0x531a4864), tapHandler0: adr(0x531a48f0),
    tapManager: adr(0x531a16c4), tapInvoker: adr(0x531a1874), registerTap: adr(0x533abeb0),
    selectionSetX: adr(0x531a413c), viewSetX: adr(0x533ac568),
    enterGet: adr(0x531a2b94), enterSet: adr(0x531a2bdc), commitSet: adr(0x531a3180),
    getStillPosition: adr(0x53246324), setStillPosition: adr(0x53243560),
    app: adr(0x5320ad88), resources: adr(0x5320b67c), iconOf: adr(0x53293a30), frameColour: adr(0x53393e00),
    viewIcon: adr(0x5339a9a0), viewShow: adr(0x533ad3c0), viewTouchable: adr(0x533ac1b4),
    fnTable: adr(0x53b39a14), fnList: adr(0x53b4eba0), recordPointer: adr(0x55063f34), subSetIcon: adr(0x533a6a70),
  };
}

/** Official words of the controller's sites, checked first. */
function official(a: ReturnType<typeof places>): readonly (readonly [number, number])[] {
  return [
    [a.newController, 0xe3a00f9f], [a.newController + 4, branchWord(a.newController + 4, a.operatorNew, 14, true)],
    [a.newController + 12, branchWord(a.newController + 12, a.constructor, 14, true)],
    [a.constructorBind, branchWord(a.constructorBind, a.bindViews, 14, true)], [a.constructorBind - 0x10, 0xe3a03025], // mov r3, #37
    [a.constructorBind + 4, 0xe59431b4], [a.bindViews, MOV_IP_SP],
    [a.vtableCanOpen, a.canOpen], [a.canOpen, MOV_IP_SP],
    [a.slotFunction, MOV_IP_SP], [a.slotFunction + 0x20, 0xe3540004], [a.slotFunctionOut - 4, 0x979ff104], [a.slotFunctionOut, branchWord(a.slotFunctionOut, a.slotFunctionAssert)],
    [a.slotFunctionReturn, 0xe24bd014], [a.slotFunctionReturn + 4, 0xe89da830],
    [a.draw, MOV_IP_SP], [a.touchable, MOV_IP_SP], [a.taps, MOV_IP_SP], [a.tapSelect, MOV_IP_SP],
    [a.selectionSetX, branchWord(a.selectionSetX, a.viewSetX, 14, true)], [a.selectionSetX - 0x14, 0xe5d421f4], [a.viewSetX, MOV_IP_SP],
    [a.enterGet, branchWord(a.enterGet, a.getStillPosition, 14, true)], [a.enterSet, branchWord(a.enterSet, a.setStillPosition, 14, true)],
    [a.commitSet, branchWord(a.commitSet, a.setStillPosition)],
    [a.getStillPosition, 0xe5903004], [a.getStillPosition + 4, 0xe5d30914], [a.setStillPosition + 8, 0xe5c31914],
    // the functions the module calls (their first words)
    [a.app, MOV_IP_SP], [a.resources, MOV_IP_SP], [a.iconOf, 0xe3510000], [a.frameColour, 0xe5d020ea], [a.viewIcon, 0xe1d02eba],
    [a.viewShow, 0xe5d0209e], [a.viewTouchable, 0xe5903004], [a.viewTouchable + 4, 0xe5c010a3], [a.registerTap, MOV_IP_SP], [a.operatorNew, MOV_IP_SP],
    [a.subSetIcon, MOV_IP_SP], [a.tapManager, MOV_IP_SP], [a.tapInvoker, 0xe5902000],
  ];
}

/** The tap handlers of slots 1..5 (0x531A48F0 + 0x14 k): ldrb r3,[r0,#0x1f4]; cmp r3,#k; bxeq lr; mov r1,#k; b select. */
function checkTapHandlers(p: Gr3xAdjSlotsProgram, a: ReturnType<typeof places>) {
  for (let k = 0; k < 5; k++) {
    const at = a.tapHandler0 + 0x14 * k;
    const want = [0xe5d031f4, 0xe3530000 | k, 0x012fff1e, 0xe3a01000 | k, branchWord(at + 16, a.tapSelect)];
    want.forEach((w, i) => { if (p.word(at + 4 * i) !== w >>> 0) fail(`tap handler ${k + 1}`); });
  }
}

/** Per-slot state: [address, official word, the instruction with the new place / stride / count]. */
function stateSites(n: number): [number, number, string][] {
  const S = GR3X_ADJ_STATE, L = layoutStride(n);
  return [
    // the constructor's two loops (r2 from S + 12, r3 = the second layout's end + 12 .., r0 the end + 12)
    [adr(0x531a2034), 0xe2843d09, `add r3, r4, #${S + L + 12}`], [adr(0x531a2038), 0xe2842f81, `add r2, r4, #${S + 12}`],
    [adr(0x531a2058), 0xe2840f9f, `add r0, r4, #${S + 2 * L + 12}`],
    // 0x531A1E34: the state cleared
    [adr(0x531a1f10), 0xe2852f7e, `add r2, r5, #${S}`], [adr(0x531a1f14), 0xe2853f8d, `add r3, r5, #${S + L}`],
    [adr(0x531a1f3c), 0xe2850e27, `add r0, r5, #${S + 2 * L}`],
    // 0x531A00C0
    [adr(0x531a0104), 0xe3a0103c, `mov r1, #${L}`], [adr(0x531a0124), 0xe5c42202, `strb r2, [r4, #${S + 10}]`],
    // 0x531A3C48
    [adr(0x531a3c54), 0xe3a0103c, `mov r1, #${L}`], [adr(0x531a3c74), 0xe283cc02, `add ip, r3, #${S + 8}`],
    [adr(0x531a3c78), 0xe5d32202, `ldrb r2, [r3, #${S + 10}]`], [adr(0x531a3d6c), 0xe59311fc, `ldr r1, [r3, #${S + 4}]`],
    [adr(0x531a3d1c), 0xe3a0403c, `mov r4, #${L}`], [adr(0x531a3d38), 0xe2822c02, `add r2, r2, #${S + 8}`],
    [adr(0x531a3d40), 0xe2811f7f, `add r1, r1, #${S + 4}`], [adr(0x531a3d60), 0xe5c71202, `strb r1, [r7, #${S + 10}]`],
    // 0x531A3E88 (vtable 8)
    [adr(0x531a3e98), 0xe3a0103c, `mov r1, #${L}`], [adr(0x531a3eb8), 0xe2822c02, `add r2, r2, #${S + 8}`],
    [adr(0x531a3ec0), 0xe2811f7f, `add r1, r1, #${S + 4}`],
    // 0x531A4408: N slots
    [adr(0x531a4424), 0xe3a0703c, `mov r7, #${L}`], [adr(0x531a4434), 0xe5d33202, `ldrb r3, [r3, #${S + 10}]`],
    [adr(0x531a4444), 0xe3540005, `cmp r4, #${n}`], [adr(0x531a446c), 0xe5d531f8, `ldrb r3, [r5, #${S}]`],
    [adr(0x531a4474), 0x15c501f8, `strbne r0, [r5, #${S}]`], [adr(0x531a4478), 0x15c51202, `strbne r1, [r5, #${S + 10}]`],
    // 0x531A4480: N slots
    [adr(0x531a44b4), 0xe3a0303c, `mov r3, #${L}`], [adr(0x531a44d0), 0xe5d33202, `ldrb r3, [r3, #${S + 10}]`],
    [adr(0x531a4504), 0xe3a0a03c, `mov sl, #${L}`], [adr(0x531a4510), 0xe2822c02, `add r2, r2, #${S + 8}`],
    [adr(0x531a452c), 0x05c90202, `strbeq r0, [sb, #${S + 10}]`], [adr(0x531a4534), 0xe3570005, `cmp r7, #${n}`],
    // 0x531A462C (select a slot)
    [adr(0x531a4638), 0xe3a0003c, `mov r0, #${L}`], [adr(0x531a4660), 0xe2822c02, `add r2, r2, #${S + 8}`],
    [adr(0x531a4668), 0xe2811f7f, `add r1, r1, #${S + 4}`],
    // next / previous slot and the first slot on entry: N tries, wrap at N - 1
    [adr(0x531a4708), 0xe3a05005, `mov r5, #${n}`], [adr(0x531a470c), 0xe3540004, `cmp r4, #${n - 1}`],
    [adr(0x531a47c4), 0xe3a05005, `mov r5, #${n}`], [adr(0x531a47d4), 0x03a04004, `moveq r4, #${n - 1}`],
    [adr(0x531a2b10), 0xe3a06005, `mov r6, #${n}`], [adr(0x531a2b18), 0xe3540004, `cmp r4, #${n - 1}`],
  ];
}

const VIEW_ENTRY = 24, OFFICIAL_VIEWS = 37;

/**
 * The view table for N slots: the official entries in their order, the frames of N slots (where the five were), the
 * selection, the icons of N slots, then the rest (parents renumbered). Frames at x0 + 52 k, the icons 5 px in; the name
 * label narrower when the strip reaches it.
 */
export function gr3xAdjViewTable(officialTable: Uint8Array, n: number): Uint8Array {
  if (officialTable.length !== OFFICIAL_VIEWS * VIEW_ENTRY) fail('view table');
  const dv = new DataView(officialTable.buffer, officialTable.byteOffset, officialTable.byteLength);
  const entry = (i: number) => Array.from({ length: 6 }, (_, w) => dv.getUint32(i * VIEW_ENTRY + 4 * w, true));
  const more = 2 * (n - 5);
  const out: number[][] = [];
  for (let i = 0; i < 4; i++) out.push(entry(i));
  for (let k = 0; k < n; k++) { const f = entry(4); f[1] = gr3xAdjFrameX(n, k); out.push(f); }
  const sel = entry(9); sel[1] = gr3xAdjFrameX(n, 0); out.push(sel);
  for (let k = 0; k < n; k++) { const c = entry(10); c[1] = gr3xAdjFrameX(n, k) + 5; out.push(c); }
  for (let i = 15; i < OFFICIAL_VIEWS; i++) {
    const e = entry(i);
    const parent = e[5] & 0xffff;
    if (parent !== 0) {
      if (parent < 15) fail('a parent among the slots');
      e[5] = ((e[5] & 0xffff0000) | (parent + more)) >>> 0;
    }
    out.push(e);
  }
  const name = out[1], x0 = gr3xAdjFrameX(n, 0);
  if (x0 - NAME_MARGIN < name[3]) name[3] = x0 - NAME_MARGIN;
  const bytes = new Uint8Array(out.length * VIEW_ENTRY), ov = new DataView(bytes.buffer);
  out.forEach((e, i) => e.forEach((v, w) => ov.setUint32(i * VIEW_ENTRY + 4 * w, v >>> 0, true)));
  return bytes;
}

/** The values ADJ Mode Setting's list offers (functions a slot can hold), as a bit mask; the list must hold 0 and no value twice. */
function offered(p: Gr3xAdjSlotsProgram, list: number, count: number): number {
  const values = [...p.read(list, count)];
  if (values[0] !== 0 || new Set(values).size !== count || values.some((v) => v > 0x1f)) fail('ADJ Mode Setting\'s list of functions');
  return values.reduce((m, v) => (m | (1 << v)) >>> 0, 0);
}

const FN_COUNT = 19;

export interface Gr3xAdjSlotsInstalled {
  ctx: number; module: number; entries: Record<string, number>;
}

/** The controller part: N slots on the ADJ lever (6..8). */
export function installGr3xAdjSlots(p: Gr3xAdjSlotsProgram, n: number): Gr3xAdjSlotsInstalled {
  if (!(Number.isInteger(n) && n >= GR3X_ADJ_SLOTS_MIN && n <= GR3X_ADJ_SLOTS_MAX)) throw new FirmwareError('bad-edit', 'ADJ slots: 6 to 8');
  const a = places();
  for (const [at, w] of official(a)) if (p.word(at) !== w >>> 0) fail(`official word at ${at.toString(16)}`);
  checkTapHandlers(p, a);
  // SlotFunction's jump table: slots 0..4 go to the five getters' tails, nothing else.
  for (let k = 0; k < 5; k++) { const t = p.word(a.slotFunction + 0x2c + 4 * k); if (t < a.slotFunction || t > a.slotFunctionAssert) fail('SlotFunction\'s jump table'); }
  const officialTable = p.read(a.viewTable, OFFICIAL_VIEWS * VIEW_ENTRY);
  {
    const v = new DataView(officialTable.buffer, officialTable.byteOffset, officialTable.byteLength);
    const e = (i: number, w: number) => v.getUint32(i * VIEW_ENTRY + 4 * w, true);
    for (let k = 0; k < 5; k++) {
      if (e(4 + k, 0) !== 11 || e(4 + k, 1) !== 425 + 60 * k || e(4 + k, 2) !== 5 || e(4 + k, 3) !== 50 || e(4 + k, 4) !== 50 || e(4 + k, 5) !== 0) fail('slot frames are not the official ones');
      if (e(10 + k, 0) !== 10 || e(10 + k, 1) !== 430 + 60 * k || e(10 + k, 2) !== 10 || e(10 + k, 3) !== 40 || e(10 + k, 4) !== 40 || e(10 + k, 5) !== 0) fail('slot icons are not the official ones');
    }
    if (e(9, 0) !== 10 || e(9, 1) !== 425 || e(1, 3) !== 400 || e(0, 0) !== 1 || e(22, 0) !== 13) fail('views are not the official ones');
  }
  if (p.word(adr(0x531b3bac)) !== 0xe3a00000 + FN_COUNT) fail('the list of ADJ Mode Setting 1 has 19 values');
  const valid = offered(p, a.fnList, FN_COUNT);
  const sites = stateSites(n);
  for (const [at, w] of sites) if (p.word(at) !== w >>> 0) fail(`state site ${at.toString(16)}`);

  // --- The module, the view table, the tap handlers, the context.
  if (GR3X_ADJSLOTS_CODE.length === 0) fail('module');
  const raw = Uint8Array.from(atob(GR3X_ADJSLOTS_CODE), (c) => c.charCodeAt(0));
  if (raw.length !== GR3X_ADJSLOTS_CODE_LENGTH) fail('module length');
  const module = p.append(raw);
  const E = GR3X_ADJSLOTS_ENTRY;
  const table = p.append(gr3xAdjViewTable(officialTable, n));
  const handlers = Array.from({ length: n - 5 }, (_, j) => p.code(`ldrb r3,[r0,#0x1f4];cmp r3,#${5 + j};bxeq lr;mov r1,#${5 + j};b #${a.tapSelect};`));
  const taps = p.append(u32le(handlers));
  const ctxWords = [n, a.recordPointer, ...GR3X_ADJ_SLOT_BYTES, valid, a.fnTable, a.app, a.resources, a.iconOf, a.frameColour, a.viewIcon,
    a.viewShow, a.viewTouchable, a.viewSetX, a.operatorNew, a.registerTap, a.tapManager, a.tapInvoker, a.bindViews, a.slotFunction,
    a.setStillPosition, table, taps, gr3xAdjFrameX(n, 0), GR3X_ADJ_PITCH, a.fnList, FN_COUNT, a.subSetIcon];
  if (ctxWords.length !== 29) fail('context');
  const ctx = p.append(u32le(ctxWords));
  const ctxIn = (r: string) => `movw ${r},#${lo(ctx)};movt ${r},#${hi(ctx)};`;

  // --- Object size, the state's place / stride / count, next / previous / entry.
  p.patch(a.newController, 0xe3a00f9f, assembleWords(`mov r0, #${GR3X_ADJ_OBJECT}`, a.newController)[0], 'ADJ slots: a larger ADJ controller');
  for (const [at, w, text] of sites) p.patch(at, w, assembleWords(text, at)[0], `ADJ slots: ${n} slots`);

  // --- Views: bound from the new table by the module (this in r0).
  const bind = p.code(`${ctxIn('r1')}b #${module + E.bind};`);
  p.patch(a.constructorBind, branchWord(a.constructorBind, a.bindViews, 14, true), branchWord(a.constructorBind, bind, 14, true), `ADJ slots: views of ${n} slots`);
  // --- SlotFunction past slot 5 (its own frame: this r5, slot r4).
  const slotFunction = p.code(`mov r0,r5;mov r1,r4;${ctxIn('r2')}bl #${module + E.slot_function};b #${a.slotFunctionReturn};`);
  p.patch(a.slotFunctionOut, branchWord(a.slotFunctionOut, a.slotFunctionAssert), branchWord(a.slotFunctionOut, slotFunction), 'ADJ slots: slots 6..N');
  // --- Can ADJ be used (vtable 9, read only through the vtable): the official answer, then slots 6..N.
  const canOpen = p.code(`push {r4,lr};mov r4,r0;bl #${a.canOpen};cmp r0,#0;popne {r4,pc};mov r0,r4;${ctxIn('r1')}bl #${module + E.can_open_more};pop {r4,pc};`);
  p.patch(a.vtableCanOpen, a.canOpen, canOpen, 'ADJ slots: can the ADJ lever be used (N slots)');
  // --- After the official function (entered through its first instruction, then on), the module.
  const after = (fn: number, entry: number, what: string): number => {
    const tramp = p.code(`mov ip,sp;b #${fn + 4};`);
    const wrap = p.code(`push {r4,lr};mov r4,r0;bl #${tramp};mov r0,r4;${ctxIn('r1')}bl #${module + entry};pop {r4,pc};`);
    p.patch(fn, MOV_IP_SP, branchWord(fn, wrap), what);
    return wrap;
  };
  const draw = after(a.draw, E.draw_more, 'ADJ slots: the strip, slots 6..N; the places of slots 1..5');
  const touchable = after(a.touchable, E.touchable_more, 'ADJ slots: icons that can be touched, slots 6..N');
  const tapsWrap = after(a.taps, E.taps_more, 'ADJ slots: taps on slots 6..N');
  // --- The selection frame's x (r0 the frame, r2 the slot, r4 this).
  const selection = p.code(`mov r1,r2;mov r2,r4;${ctxIn('r3')}b #${module + E.selection_x};`);
  p.patch(a.selectionSetX, branchWord(a.selectionSetX, a.viewSetX, 14, true), branchWord(a.selectionSetX, selection, 14, true), 'ADJ slots: the selection frame');
  // --- The slot last used (user data in r0; the setter's slot in r1).
  const getPosition = p.code(`${ctxIn('r1')}b #${module + E.get_position};`);
  const setPosition = p.code(`${ctxIn('r2')}b #${module + E.set_position};`);
  p.patch(a.enterGet, branchWord(a.enterGet, a.getStillPosition, 14, true), branchWord(a.enterGet, getPosition, 14, true), 'ADJ slots: the slot last used');
  p.patch(a.enterSet, branchWord(a.enterSet, a.setStillPosition, 14, true), branchWord(a.enterSet, setPosition, 14, true), 'ADJ slots: the slot last used');
  p.patch(a.commitSet, branchWord(a.commitSet, a.setStillPosition), branchWord(a.commitSet, setPosition), 'ADJ slots: the slot last used');
  return {
    ctx, module,
    entries: { adjSlotsModule: module, adjSlotsCtx: ctx, adjSlotsViewTable: table, adjSlotsTaps: taps, adjSlotsBind: bind, adjSlotsSlotFunction: slotFunction,
      adjSlotsCanOpen: canOpen, adjSlotsDraw: draw, adjSlotsTouchable: touchable, adjSlotsTapsWrap: tapsWrap, adjSlotsSelection: selection,
      adjSlotsGetPosition: getPosition, adjSlotsSetPosition: setPosition },
  };
}

function u32le(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4), v = new DataView(out.buffer);
  values.forEach((x, i) => v.setUint32(i * 4, x >>> 0, true));
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The settings: ADJ Mode Setting's lines 6..N.

/** ADJ Mode Setting's submenu record and line texts (2.10 = 2.20 = 2.21). */
export const GR3X_ADJ_SUBMENU = 9;
export const GR3X_ADJ_TEXT_SETTING1 = 432;
const TEXT_ADJ_MODE = 430, ADJ1_ID = 0x02000091, ADJ1_LIST_RECORD = 65, SUB_RECORD = 0x64, VALUE_X = 540;
const SELECT_RECORD = 0x40;

/** "Setting1" in a language with its last 1 (ASCII or full width) made `digit`. */
export function gr3xSettingName(text: string, digit: number): string {
  const ascii = text.lastIndexOf('1'), wide = text.lastIndexOf('\uff11');
  if (ascii < 0 && wide < 0) fail(`no slot number in "${text}"`);
  if (wide > ascii) return text.slice(0, wide) + String.fromCharCode(0xff10 + digit) + text.slice(wide + 1);
  return text.slice(0, ascii) + String(digit) + text.slice(ascii + 1);
}

/** What installGr3xMenuAdditions (datestamp.ts) adds for the slots: list records, ADJ Mode Setting's line count, the record of lines 6..N. */
export interface Gr3xAdjSlotsMenuParts {
  lists: { id: number; record: Uint8Array }[];
  /** List controller (factory and key map) the lists' ids are given. */
  mapTo: number;
  submenu: number; count: number;
  /** The record of lines 6..N, appended to the submenu table, never opened. */
  extraRecord: Uint8Array;
}

/**
 * The lists of slots 6..N (ADJ Mode Setting 1's record with set and "is current" of the slot) and the record of lines
 * 6..N (ADJ Mode Setting's, its lines 0..N-6 the lines 6..N; texts `textIds`). `subTable` is the official submenu table.
 */
export function gr3xAdjSlotsMenuParts(p: Gr3xAdjSlotsProgram, n: number, installed: Gr3xAdjSlotsInstalled, textIds: readonly number[],
  selectTable: number, subTable: number): Gr3xAdjSlotsMenuParts {
  const lines = n - 5;
  if (textIds.length !== lines) fail('texts');
  const E = GR3X_ADJSLOTS_ENTRY, { ctx, module } = installed;
  const ctxIn = (r: string) => `movw ${r},#${lo(ctx)};movt ${r},#${hi(ctx)};`;
  const listRecord = p.read(selectTable + ADJ1_LIST_RECORD * SELECT_RECORD, SELECT_RECORD), lv = new DataView(listRecord.buffer, listRecord.byteOffset, listRecord.byteLength);
  if (lv.getUint32(0, true) !== 0x10000 || lv.getUint32(4, true) !== GR3X_ADJ_TEXT_SETTING1 || lv.getUint32(8, true) !== adr(0x531b3bac) || lv.getUint32(0x10, true) !== adr(0x531b5588)
    || lv.getUint32(0x18, true) !== adr(0x531b71b4) || lv.getUint32(0x20, true) !== adr(0x531b8954) || [0xc, 0x14, 0x1c, 0x24].some((o) => lv.getUint32(o, true) !== 0)
    || listRecord.subarray(0x28).some((b) => b !== 0)) fail('ADJ Mode Setting 1\'s list record');
  const sub = p.read(subTable + GR3X_ADJ_SUBMENU * SUB_RECORD, SUB_RECORD), sv = new DataView(sub.buffer, sub.byteOffset, sub.byteLength);
  if (sv.getUint16(2, true) !== TEXT_ADJ_MODE || sub[6] !== 5 || [0, 1, 2, 3, 4].some((k) => sv.getUint16(8 + 2 * k, true) !== GR3X_ADJ_TEXT_SETTING1 + k
    || sv.getUint32(0x14 + 4 * k, true) !== ADJ1_ID + k || sv.getUint32(0x28 + 4 * k, true) !== VALUE_X || sv.getUint32(0x3c + 8 * k, true) !== adr(0x531c4d20) + 0x48 * k
    || sv.getUint32(0x40 + 8 * k, true) !== 0)) fail('ADJ Mode Setting\'s submenu record');
  const lists: { id: number; record: Uint8Array }[] = [];
  const lineDraws: number[] = [];
  for (let j = 0; j < lines; j++) {
    // set (this r0, value r1) and is current (this r0, value r1); the line's value icon (line r1).
    const set = p.code(`mov r0,r1;mov r1,#${j};${ctxIn('r2')}b #${module + E.menu_set};`);
    const current = p.code(`mov r0,r1;mov r1,#${j};${ctxIn('r2')}b #${module + E.menu_current};`);
    lineDraws.push(p.code(`mov r0,r1;mov r1,#${j};${ctxIn('r2')}b #${module + E.menu_line};`));
    const r = listRecord.slice(), v = new DataView(r.buffer);
    v.setUint32(4, textIds[j], true); v.setUint32(0x18, set, true); v.setUint32(0x20, current, true);
    lists.push({ id: GR3X_ADJ_SLOTS_LIST_ID + j, record: r });
  }
  const rec = sub.slice(), rv = new DataView(rec.buffer);
  rec[6] = lines;
  for (let k = 0; k < 5; k++) {
    rv.setUint16(8 + 2 * k, k < lines ? textIds[k] : 0, true);
    rv.setUint32(0x14 + 4 * k, k < lines ? GR3X_ADJ_SLOTS_LIST_ID + k : 0x10000000, true);
    rv.setUint32(0x28 + 4 * k, k < lines ? VALUE_X : 0, true);
    rv.setUint32(0x3c + 8 * k, k < lines ? lineDraws[k] : 0, true);
    rv.setUint32(0x40 + 8 * k, 0, true);
  }
  return { lists, mapTo: ADJ1_ID, submenu: GR3X_ADJ_SUBMENU, count: n, extraRecord: rec };
}

/**
 * SubMenuController for N lines of ADJ Mode Setting (record 9), its lines 6..N in record `extra` of the submenu table:
 * the list made with N rows, rows hidden up to N - 1, a line's text / value icon x / value draw and its id on OK read
 * through `select` (GR IV's adjslots.ts installMenu, the same instructions at GR III's places).
 */
export function installGr3xAdjSlotsSubmenu(p: Gr3xAdjSlotsProgram, n: number, extra: number): Record<string, number> {
  const SUB_ROWS = adr(0x531c6070), SUB_KIND_MOV = adr(0x531c608c), SUB_KIND = adr(0x531c6098), SUB_HIDE_A = adr(0x531c6144), SUB_HIDE_B = adr(0x531c6168);
  const SUB_LINE_TEXT = adr(0x531c6234), SUB_LINE_X = adr(0x531c624c), SUB_LINE_DRAW = adr(0x531c6268), SUB_OK_ID = adr(0x531c5d9c);
  const NOP = 0xe1a00000;
  const want: readonly (readonly [number, readonly number[]])[] = [
    [SUB_ROWS, [0xe3a02005]], [SUB_KIND_MOV, [0xe3a0c022]], [SUB_KIND, [0xe54bc020, 0xe24b1020, 0xe54bc01f, 0xe50be018, 0xe54bc01e, 0xe54bc01d, 0xe54bc01c]],
    [SUB_KIND + 0x1c, [branchWord(SUB_KIND + 0x1c, adr(0x53394610), 14, true)]],
    [SUB_HIDE_A, [0xe3570004]], [SUB_HIDE_B, [0xe3540004]],
    [SUB_LINE_TEXT, [0xe5d53174, 0xe1a00009, 0xe023439a, 0xe0883083, 0xe1d310b8]],
    [SUB_LINE_X, [0xe5d53174, 0xe3a02019, 0xe1a00009, 0xe0234392, 0xe283300a, 0xe7981103]],
    [SUB_LINE_DRAW, [0xe5d51174, 0xe3a02064, 0xe2843007, 0xe0020192, 0xe0823183, 0xe0883003, 0xe5932004, 0xe5930008]],
    [SUB_OK_ID - 0x28, [0xe5d41174]], [SUB_OK_ID - 0xc, [0xe0822101]], [SUB_OK_ID, [0xe5925014]],
  ];
  for (const [at, ws] of want) ws.forEach((w, i) => { if (p.word(at + 4 * i) !== w >>> 0) fail(`submenu controller at ${(at + 4 * i).toString(16)}`); });
  if (!(extra > GR3X_ADJ_SUBMENU && extra <= 0xff)) fail('the record of lines 6..N');
  const what = 'ADJ slots: ADJ Mode Setting lines 6..N';
  // The submenu's list is made once with five rows (kind 0x22, from a byte array on the stack, the stack protector's
  // word right after it): N rows from eight bytes that end where the word starts.
  p.patch(SUB_ROWS, 0xe3a02005, assembleWords(`mov r2, #${n}`, SUB_ROWS)[0], 'ADJ slots: N rows in the submenu list');
  p.patch(SUB_KIND_MOV, 0xe3a0c022, assembleWords('movw ip, #0x2222', SUB_KIND_MOV)[0], 'ADJ slots: N rows in the submenu list');
  p.patch(SUB_KIND, 0xe54bc020, assembleWords('movt ip, #0x2222', SUB_KIND)[0], 'ADJ slots: N rows in the submenu list');
  p.patch(SUB_KIND + 8, 0xe54bc01f, assembleWords('str ip, [fp, #-0x20]', SUB_KIND + 8)[0], 'ADJ slots: N rows in the submenu list');
  p.patch(SUB_KIND + 16, 0xe54bc01e, assembleWords('str ip, [fp, #-0x1c]', SUB_KIND + 16)[0], 'ADJ slots: N rows in the submenu list');
  p.patch(SUB_KIND + 20, 0xe54bc01d, NOP, 'ADJ slots: N rows in the submenu list');
  p.patch(SUB_KIND + 24, 0xe54bc01c, NOP, 'ADJ slots: N rows in the submenu list');
  // Rows from a record's line count on are hidden: up to row N - 1.
  p.patch(SUB_HIDE_A, 0xe3570004, assembleWords(`cmp r7, #${n - 1}`, SUB_HIDE_A)[0], 'ADJ slots: rows hidden up to N');
  p.patch(SUB_HIDE_B, 0xe3540004, assembleWords(`cmp r4, #${n - 1}`, SUB_HIDE_B)[0], 'ADJ slots: rows hidden up to N');
  // Line i of a record: ADJ Mode Setting's lines 6..N are the extra record's lines 0..N-6.
  // In: r0 table, r1 record, r2 line. Out: r0 the record to read, r2 its line. Uses ip.
  const select = p.code(`mov ip,#0;cmp r1,#${GR3X_ADJ_SUBMENU};moveq ip,#1;cmp r2,#5;movlo ip,#0;
    cmp ip,#0;subne r2,r2,#5;movne r1,#${extra};mov ip,#${SUB_RECORD};mul r1,ip,r1;add r0,r0,r1;bx lr;`);
  // In the list builder (this r5, table r8, line r4): a line's text, value icon x and value draw.
  const lineOf = (tail: string): number => p.code(`push {lr};mov r2,r0;ldrb r1,[r5,#0x174];mov r0,r8;bl #${select};${tail};pop {pc};`);
  const textOf = lineOf('add r0,r0,r2,lsl #1;ldrh r0,[r0,#8]');
  const xOf = lineOf('add r0,r0,r2,lsl #2;ldr r0,[r0,#0x28]');
  const drawOf = lineOf('add r0,r0,r2,lsl #3;add r0,r0,#0x3c');
  const put = (at: number, body: string, olds: readonly number[]) => {
    const w = assembleWords(body, at);
    if (w.length > olds.length) fail('submenu line patch');
    while (w.length < olds.length) w.push(NOP);
    w.forEach((x, i) => { if (x !== olds[i]) p.patch(at + 4 * i, olds[i], x, what); });
  };
  put(SUB_LINE_TEXT, `mov r0,r4;bl #${textOf};mov r1,r0;mov r0,sb`, want[6][1]);
  put(SUB_LINE_X, `mov r0,r4;bl #${xOf};mov r1,r0;mov r0,sb`, want[7][1]);
  put(SUB_LINE_DRAW, `mov r0,r4;bl #${drawOf};ldr r2,[r0];ldr r0,[r0,#4]`, want[8][1]);
  // OK on a line (this r4, line r0, r2 = table + 4 (0x19 record + line), r1 = 0x19 record + line): r5 = the line's
  // controller id; everything else kept.
  const idOf = p.code(`push {r0,r1,r2,r3,ip,lr};sub r0,r2,r1,lsl #2;ldr r2,[sp];ldrb r1,[r4,#0x174];bl #${select};
    add r0,r0,r2,lsl #2;ldr r5,[r0,#0x14];pop {r0,r1,r2,r3,ip,pc};`);
  p.patch(SUB_OK_ID, 0xe5925014, branchWord(SUB_OK_ID, idOf, 14, true), what);
  return { adjSlotsSelect: select, adjSlotsTextOf: textOf, adjSlotsXOf: xOf, adjSlotsDrawOf: drawOf, adjSlotsIdOf: idOf };
}
