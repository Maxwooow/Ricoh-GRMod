// SPDX-License-Identifier: GPL-2.0-only
/**
 * GR III 2.10 / IIIx 1.60: halation for the camera's own looks (extra `halationAll`, as GR IV's
 * option of that name, ../gr4v120/aspect/halation-all.ts, as far as GR III's rows allow). On top of
 * the films' halation switch on (halation-switch.ts: every film with GR Mod 0.9's halation), the
 * camera's colour looks get the films' two rows and the JPEG step's halation:
 *
 *   Standard, Vivid, Positive Film, Bleach Bypass, Retro, Cross Processing, Negative Film
 *   (looks 11, 12, 17, 18, 19, 21, 22; columns 0, 1, 7, 8, 9, 11, 6 of the row table 0x53b3488c:
 *   GetBaseKindDetailControl 0x531aca98's cases 0x531acb58..0x531acbb4).
 *
 * Not the others, because of their rows (read from the table in the official image, sets 0..2):
 *  - Monotone, Soft Monotone, Hard Monotone, Hi-Contrast B&W (13..16, columns 2..5) have the camera's
 *    Grain Effect, kind 15, the kind of the films' Halation row (and of `filmGrain`);
 *  - HDR Tone (20, column 10) has its own row of kind 10, the kind of the films' Colour row.
 * The row list is {flag, kind} pairs and every kind 0..17 is in some column, so a row of those looks
 * would have to be told from the look's own row of the same kind by its position, in the builder,
 * the position, the list line and the setter of both kinds (not established, see REPORT).
 *
 * The rows: halation-rows.ts with `factory`: the seven columns' lists of photo sets 0..2 end with the
 * same two stills rows the films have (Halation: kind 15, Off / 1 / 2 / 3; Colour: kind 10, red /
 * white), and its hooks take these looks as they take a film (their native Grain Effect / HDR Tone
 * getters and setters are never called for them, as for a film).
 *
 * Where the setting lives: GR III's own looks have no settings byte of their own for it (GR IV
 * keeps them in its slot-parameters module per look and photo set, HTData 13). Here three free
 * bytes of the user-settings record (menu-lines.ts: GR3X_SETTING_BITS halationAll0..2, 0x9b2,
 * 0x9b3, 0x9c2) hold a 3-bit field per look (bits 0..1 strength 0 off, 1..3 Weak / Medium / Strong,
 * bit 2 white), one per look for all photo sets (Custom 1 / 2 based on a look share its setting).
 * They go with the record: saved and loaded with the settings, copied by a mode recall (U1..U3),
 * and as every free byte set to 0 in a U slot by Save Settings to U (then that slot's looks have no
 * halation until it is set again).
 * The parameter screen's Cancel puts them back: the screen's backup and restore thunks (0x532c337c,
 * 0x532c34a8, called only by ImageControlDetailController) also keep the three bytes in round 10's
 * RAM word 0x558043ac (bit 31: kept).
 *
 * The picture: the development step's adapter (image-control.ts, round 10) gives a picture being
 * taken with one of these looks the setting in the camera at that moment (GR IV 0.9.7's way: the
 * module, not the frame's record, see faf3729), as look | level << 8 | 0x10000 (| 0x20000 white);
 * a RAW development (the step's flag at its argument + 0x82ac is 0) has no halation for them (GR III's
 * RAW development screen has no rows, and the file's maker note does not have the setting). The JPEG
 * step's module (0.9, white's scatter) has an entry for each, with Standard's light (GR III has no
 * curve table of its looks; GR IV does the same for a factory look without curves of its own).
 */
import { FirmwareError } from '../types';
import { GR3X_SETTING_BITS } from './menu-lines';
import { adr } from './target';

/** The camera's colour looks that get halation, in field order (bits 3k..3k + 2 of the three bytes). */
export const GR3X_HALATION_ALL_LOOKS = [11, 12, 17, 18, 19, 21, 22] as const;
/** Their columns of the row table (GetBaseKindDetailControl). */
export const GR3X_HALATION_ALL_COLUMNS: Readonly<Record<number, number>> = { 11: 0, 12: 1, 17: 7, 18: 8, 19: 9, 21: 11, 22: 6 };
/** The record in use of the settings object (UserDataModel 0x55063f30 + 4). */
const SETTINGS_RECORD = adr(0x55063f34);
/** Round 10's RAM word of this batch's "looks" addition: the bytes kept when the parameter screen opens. */
export const GR3X_HALATION_ALL_KEPT = adr(0x558043ac);

const fail = (m: string): never => { throw new FirmwareError('internal', `IIIx halation for every look: ${m}`); };
const lo = (v: number) => v & 0xffff, hi = (v: number) => v >>> 16;

export interface Gr3xHalationAllProgram { code(source: string): number }
/** The films' accessors (films.c): sp_hal, sp_hal_put, sp_hal_text, sp_col, sp_col_put. */
export interface Gr3xFilmHalation { hal: number; halPut: number; halText: number; col: number; colPut: number }

function bytes() {
  const b = [GR3X_SETTING_BITS.halationAll0, GR3X_SETTING_BITS.halationAll1, GR3X_SETTING_BITS.halationAll2];
  if (b.some(x => !x || x.shift !== 0 || x.bits !== 8)) fail('settings bytes');
  return b.map(x => x.byte);
}

/** `idx` (a register) the field of the look in `look` (0..6), 7 for any other look. Flags change. */
function fieldAsm(look: string, idx: string): string {
  return `mov ${idx},#7;` + GR3X_HALATION_ALL_LOOKS.map((l, k) => `cmp ${look},#${l};moveq ${idx},#${k};`).join('');
}

/** The 24 bits of the three bytes into `v`, from the record in `rec` (`t` scratch; three different registers). */
function loadAsm(rec: string, v: string, t: string): string {
  if (new Set([rec, v, t]).size !== 3) fail('registers');
  const [b0, b1, b2] = bytes();
  return `ldrb ${v},[${rec},#${b0}];ldrb ${t},[${rec},#${b1}];orr ${v},${v},${t},lsl #8;ldrb ${t},[${rec},#${b2}];orr ${v},${v},${t},lsl #16;`;
}
function storeAsm(rec: string, v: string): string {
  const [b0, b1, b2] = bytes();
  return `strb ${v},[${rec},#${b0}];mov ${v},${v},lsr #8;strb ${v},[${rec},#${b1}];mov ${v},${v},lsr #8;strb ${v},[${rec},#${b2}];`;
}
/** `out` = the field of the look in `look` (bits 0..2; higher bits are the next fields), from the 24 bits in `v`; 0 for another look. */
function pickAsm(look: string, v: string, out: string): string {
  return `mov ${out},#0;` + GR3X_HALATION_ALL_LOOKS.map((l, k) => `cmp ${look},#${l};${k ? `moveq ${out},${v},lsr #${3 * k}` : `moveq ${out},${v}`};`).join('');
}

/**
 * Code for the development step's adapter (image-control.ts, round 10, at its `nolevel:` with r2 the
 * frame's look, r0 the level and white bits so far (0 for any look but a film), r1 / r5 / ip free,
 * [sp,#4] the step's argument + 0x8000): for a picture being taken with one of the looks, its
 * strength << 8 and white << 17 into r0. Flags change (the adapter restores them).
 */
export function gr3xHalationAllStashAsm(): string {
  return `${fieldAsm('r2', 'ip')}cmp ip,#7;beq hadone;ldr r1,[sp,#4];ldrb r1,[r1,#0x2ac];cmp r1,#0;beq hadone;
    movw r5,#${lo(SETTINGS_RECORD)};movt r5,#${hi(SETTINGS_RECORD)};ldr r5,[r5];cmp r5,#0;beq hadone;
    ${loadAsm('r5', 'r1', 'ip')}${pickAsm('r2', 'r1', 'ip')}ands r5,ip,#3;beq hadone;orr r0,r0,r5,lsl #8;tst ip,#4;orrne r0,r0,#0x20000;hadone:`;
}

/**
 * The accessors halation-rows.ts calls (r0 the look, r1 the photo set, r2 the value or the text
 * buffer; AAPCS): a film's go to films.c, the looks of this file to their field, any other look
 * reads as Off and is never written. Also the screen's backup and restore of the three bytes.
 */
export function installGr3xHalationAllAccessors(p: Gr3xHalationAllProgram, films: Gr3xFilmHalation) {
  const rec = `movw ip,#${lo(SETTINGS_RECORD)};movt ip,#${hi(SETTINGS_RECORD)};ldr ip,[ip];`;
  // field(look) -> r0 (0..7; 0 for another look or no record).
  const get = p.code(`mov r2,r0;mov r0,#0;${rec}cmp ip,#0;bxeq lr;${loadAsm('ip', 'r3', 'r1')}${pickAsm('r2', 'r3', 'r0')}and r0,r0,#7;bx lr;`);
  // field(look) = r1 (0..7); nothing for another look.
  const put = p.code(`${fieldAsm('r0', 'r2')}cmp r2,#7;bxeq lr;${rec}cmp ip,#0;bxeq lr;and r1,r1,#7;
    ${loadAsm('ip', 'r3', 'r2')}` + GR3X_HALATION_ALL_LOOKS.map((l, k) => `cmp r0,#${l};biceq r3,r3,#${7 << (3 * k)};${k ? `orreq r3,r3,r1,lsl #${3 * k}` : 'orreq r3,r3,r1'};`).join('') +
    `${storeAsm('ip', 'r3')}bx lr;`);
  const hal = p.code(`cmp r0,#64;bhs #${films.hal};push {r4,lr};bl #${get};and r0,r0,#3;pop {r4,pc};`);
  const col = p.code(`cmp r0,#64;bhs #${films.col};push {r4,lr};bl #${get};mov r0,r0,lsr #2;and r0,r0,#1;pop {r4,pc};`);
  const halPut = p.code(`cmp r0,#64;bhs #${films.halPut};cmp r2,#3;bxhi lr;push {r4,r5,r6,lr};mov r4,r0;mov r5,r2;bl #${get};
    and r1,r0,#4;orr r1,r1,r5;mov r0,r4;bl #${put};pop {r4,r5,r6,pc};`);
  const colPut = p.code(`cmp r0,#64;bhs #${films.colPut};cmp r2,#1;bxhi lr;push {r4,r5,r6,lr};mov r4,r0;mov r5,r2;bl #${get};
    and r1,r0,#3;orr r1,r1,r5,lsl #2;mov r0,r4;bl #${put};pop {r4,r5,r6,pc};`);
  // "--", "1", "2", "3", as the films' (sp_hal_text).
  const halText = p.code(`cmp r0,#64;bhs #${films.halText};cmp r2,#0;bxeq lr;push {r4,lr};mov r4,r2;bl #${get};ands r0,r0,#3;
    moveq r1,#0x2d;addne r1,r0,#0x30;strb r1,[r4];moveq r1,#0x2d;movne r1,#0;strb r1,[r4,#1];mov r1,#0;strb r1,[r4,#2];pop {r4,pc};`);
  const kept = GR3X_HALATION_ALL_KEPT;
  const backup = p.code(`${rec}cmp ip,#0;bxeq lr;${loadAsm('ip', 'r0', 'r1')}orr r0,r0,#0x80000000;
    movw r1,#${lo(kept)};movt r1,#${hi(kept)};str r0,[r1];bx lr;`);
  const restore = p.code(`movw r1,#${lo(kept)};movt r1,#${hi(kept)};ldr r0,[r1];tst r0,#0x80000000;bxeq lr;mov r2,#0;str r2,[r1];
    ${rec}cmp ip,#0;bxeq lr;${storeAsm('ip', 'r0')}bx lr;`);
  return { halationAllGet: get, halationAllPut: put, hal, col, halPut, colPut, halText, backup, restore };
}
