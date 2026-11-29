// SPDX-License-Identifier: GPL-2.0-only
/**
 * Halation for every look (option halationAll, GR IV 1.20 / 1.21): every Image Control look, the
 * camera's own and the added ones, gets the Halation row on its parameter screens (shooting and RAW
 * development) and the halation of the JPEG step (`halation.ts`); without the option no look has it.
 *
 * The parameter screens build their list from a table per photo set (0..3) and look group (the
 * style's "detail kind", 0x531C80B0: style 11..32 -> 0..21): {pairs of (flag, row kind), count}
 * (shooting, 0x53DC4B3C) and {row kinds, count} (RAW development, 0x53DC487C). Row kind 8 is Cinema's
 * Toning, which `halation-ui.ts` turns into Halation for the looks of its table; the looks without it
 * get a kind 8 row here, before Shading / Clarity / Grain (kinds 14..17). A row's flag says where it
 * is shown (0x531CB5D4: 0 stills only, 1 movies only, 2 both): halation is a still-picture effect, so
 * every kind 8 row, Cinema's own included, is a stills row.
 *
 * Where the setting lives: Cinema Yellow and Green have Toning fields of their own in the settings,
 * the added looks Cinema Yellow's (slots.ts); the other factory looks keep it in the slot-parameters
 * module (slot_params.c with SP_EXT, `sp_hal_now` / `sp_hal_ui`), per photo set. RAW development keeps
 * 19 parameter bytes for every look; its setter writes parameter 8 only for the looks a table
 * (0x53DE61C0, 19 bytes per look) allows, which here is every look.
 *
 * Black-and-white looks (`lookstash.ts` MONO_LOOKS, and added slots whose preset is grey) take the
 * white glow whatever colour is set: red light on a monochrome picture would be a coloured cast.
 */
import { FirmwareError } from '../../types';
import { assembleWords, branchWord } from './arm';
import { Patch, expectWord } from './build';
import { adr } from '../target';

function fail(code: string, message: string): never {
  throw new FirmwareError(code, message);
}

/** Shooting: per photo set (4) and look group (22), {pointer to (flag, kind) pairs, u16 count}. */
const SHOOT_ROWS = adr(0x53dc4b3c);
/** RAW development: per base (4) and look group (22), {pointer to kinds, u8 count}. */
const RAW_ROWS = adr(0x53dc487c);
/** RAW development: which of the 19 parameters each look (0..22, 0 "as shot") has. */
const RAW_HAS = adr(0x53de61c0);
const SETS = 4;
const GROUPS = 22;
const RAW_LOOKS = 23;
const KIND_HALATION = 8;
/** Halation goes in front of the first of these (Shading, Clarity, Grain, the HDR look's own row). */
const LATER = new Set([14, 15, 16, 17]);

function insertAt(kinds: readonly number[]): number {
  const i = kinds.findIndex((k) => LATER.has(k));
  return i < 0 ? kinds.length : i;
}

/** Give every look the Halation row on the parameter screens (shooting and RAW development). */
export function installHalationRows(p: Patch): void {
  // Shooting.
  const shoot = new Map<number, number>();
  for (let e = 0; e < SETS * GROUPS; e++) {
    const at = SHOOT_ROWS + e * 8;
    const ptr = p.word(at), count = p.word(at + 4) & 0xffff;
    if (!(count > 0 && count < 32)) fail('unexpected-layout', 'halation for every look: shooting row table');
    const pairs = Array.from(p.readMapped(ptr, count * 2));
    const kinds = pairs.filter((_, i) => i % 2 === 1);
    if (pairs.some((v, i) => i % 2 === 0 && v > 2) || kinds.some((k) => k > 19)) fail('unexpected-layout', 'halation for every look: shooting rows');
    const own = kinds.indexOf(KIND_HALATION);
    let moved = shoot.get(ptr);
    if (moved === undefined) {
      if (own >= 0) pairs[own * 2] = 0;
      else pairs.splice(insertAt(kinds) * 2, 0, 0, KIND_HALATION);
      moved = p.append(Uint8Array.from(pairs), 4);
      shoot.set(ptr, moved);
    }
    p.setWord(at, moved, 'halation for every look: the parameter rows (shooting)');
    p.setWord(at + 4, (p.word(at + 4) & 0xffff0000) | (own >= 0 ? count : count + 1), 'halation for every look: number of rows (shooting)');
  }
  // RAW development.
  const raw = new Map<number, number>();
  for (let e = 0; e < SETS * GROUPS; e++) {
    const at = RAW_ROWS + e * 8;
    const ptr = p.word(at), word1 = p.word(at + 4), count = word1 & 0xff;
    if (!(count > 0 && count < 32)) fail('unexpected-layout', 'halation for every look: RAW development row table');
    const kinds = Array.from(p.readMapped(ptr, count));
    if (kinds.some((k) => k > 19)) fail('unexpected-layout', 'halation for every look: RAW development rows');
    const has = kinds.includes(KIND_HALATION);
    let moved = raw.get(ptr);
    if (moved === undefined) {
      if (!has) kinds.splice(insertAt(kinds), 0, KIND_HALATION);
      moved = p.append(Uint8Array.from(kinds), 4);
      raw.set(ptr, moved);
    }
    p.setWord(at, moved, 'halation for every look: the parameter rows (RAW development)');
    p.setWord(at + 4, (word1 & 0xffffff00) | (has ? count : count + 1), 'halation for every look: number of rows (RAW development)');
  }
  // RAW development: every look may set parameter 8.
  for (let look = 1; look < RAW_LOOKS; look++) {
    const at = RAW_HAS + look * 19 + KIND_HALATION;
    const v = p.readMapped(at, 1)[0];
    if (v > 1) fail('unexpected-layout', 'halation for every look: RAW development parameter table');
    if (v === 0) {
      const w = at & ~3, shift = (at & 3) * 8;
      p.setWord(w, (p.word(w) | (1 << shift)) >>> 0, 'halation for every look: RAW development may set parameter 8');
    }
  }
}

/**
 * The parameter screen's snapshot (ImageControlDetailController, 0x533D0210: taken when the screen opens and after
 * each change) reads every parameter of the look being set from the live properties, Toning at 0x533D02A8 through
 * 0x5377D224, and 0x533D03D4 writes the snapshot back through the setters when a change is not kept (the screen
 * left without OK, the shutter pressed half-way, a cancelled slider). A factory look's halation is kept in the
 * slot-parameters module, which those live properties never see: the write-back put a stale Toning (Off or red)
 * over it, so a look set to white came back red (0.9.5, reported 2026-11-27). Here the snapshot takes, for the
 * looks the module keeps (`sp_hal_now` of the look of the photo set in use answers below 0x100), the module's
 * setting; Cinema and the added looks keep the live property, as natively.
 */
const SNAP_TONING = adr(0x533d02a8);
const LIVE_TONING = adr(0x5377d224);
/** The settings object: +0x152 the photo set in use (0..3), +0x153 + set the look of each photo set (slot_params.c). */
const SETTINGS = adr(0x550832a8);

/** Make the parameter screen's snapshot keep a factory look's halation (`halNow`: the module's `sp_hal_now`). */
export function installHalationSnapshot(p: Patch, halNow: number): void {
  expectWord(p, SNAP_TONING, branchWord(SNAP_TONING, LIVE_TONING, 14, true));
  const stub = p.append((a) => assembleWords(
    `push {r4,lr}
     bl #${LIVE_TONING}
     mov r4,r0
     movw r3,#${SETTINGS & 65535};movt r3,#${SETTINGS >>> 16}
     ldrb r1,[r3,#0x152];cmp r1,#4;bhs done
     add r3,r3,r1;ldrb r0,[r3,#0x153]
     bl #${halNow}
     cmp r0,#0x100;movlo r4,r0
     done:mov r0,r4;pop {r4,pc}`, a), 16);
  p.setWord(SNAP_TONING, branchWord(SNAP_TONING, stub, 14, true), 'halation for every look: the parameter screen\'s snapshot keeps a factory look\'s halation');
}

/**
 * The picture's Toning (record +0x7A6, read by the development step for the picture, by the maker note and so by
 * RAW development) is the live Toning property. The camera sets it from the look's own Toning byte in the settings
 * (0x53380AFC, applying the look's parameters when the look or the photo set changes; 0x53380BA8 when Toning is set)
 * for the looks the look table gives Toning, which here is every look (RAW_HAS above). A factory look's halation is
 * kept in the slot-parameters module and its own Toning byte is never written, so the live Toning, and the picture,
 * had a stale value: test firmware 134 showed a Standard picture set to Strong white developed as Weak red (0.9.5).
 *
 * Here a factory look's halation from the module becomes the live Toning:
 *  - applying (0x53380B84, `ldrb r1,[r3,#0xa9]`, the look's own Toning byte; r0 the settings, r2 the look in the
 *    camera's own numbering 1..22, which 0x53382BC0 turns into the style: 1..6 -> 11..16, 7 -> 24, 8 -> 17, ...)
 *    takes `sp_hal_now(style)` instead;
 *  - setting the selected look's Toning (0x533C7010, SHOOT_SET's call of the parameter-8 setter, which the module
 *    takes for those looks) sets the live Toning after the module has kept the value.
 * Cinema and the added looks are untouched (`sp_hal_now` answers 0x100). The native readers of the live Toning that
 * use it as Toning are clamped to 0..2 already (`installHalationClamps`), as for the added looks.
 *
 * 0.9.7: this keeps the live Toning right, but a picture's record does not always get the live Toning (after power-on,
 * and in every other frame of a continuous burst, a factory look's pictures still had an old Toning: red halation with
 * halation off). The development step now asks the module for a picture being taken and writes the answer into its
 * record (`lookstash.ts`), so the picture no longer depends on the live Toning; this stays for what reads it natively.
 */
const APPLY_TONING = adr(0x53380b84);
const LIVE_TONING_SET = adr(0x5378a220);
const SHOOT_SET_CALL = adr(0x533c7010);
const TONING_SETTER = adr(0x533c2ae0);
const CONTEXT = adr(0x53750008);
/** The look in the settings' numbering (r1, 1..22; r0 the settings) to its style. */
const LOOK_STYLE = adr(0x53382bc0);

/** Keep the live Toning of a factory look its halation (`halNow`: the module's `sp_hal_now`). */
export function installHalationLive(p: Patch, halNow: number): void {
  expectWord(p, APPLY_TONING, 0xe5d310a9);
  expectWord(p, SHOOT_SET_CALL, branchWord(SHOOT_SET_CALL, TONING_SETTER, 14, true));
  const apply = p.append((a) => assembleWords(
    `ldrb r1,[r3,#0xa9]
     push {r0,r1,r2,lr}
     sub r3,r2,#1;cmp r3,#21;bhi back
     mov r1,r2
     bl #${LOOK_STYLE}
     bl #${halNow}
     cmp r0,#0x100;strlo r0,[sp,#4]
     back:pop {r0,r1,r2,lr}
     b #${APPLY_TONING + 4}`, a), 16);
  p.setWord(APPLY_TONING, branchWord(APPLY_TONING, apply, 14, false), 'halation for every look: applying a factory look sets the live Toning to its halation');
  const set = p.append((a) => assembleWords(
    `push {r4,r5,r6,lr}
     ldr r4,[sp,#16]
     mov r5,r3
     mov r6,r1
     sub sp,sp,#8
     str r4,[sp]
     bl #${TONING_SETTER}
     add sp,sp,#8
     mov r4,r0
     cmp r6,#0;bne out
     mov r0,r5
     bl #${halNow}
     cmp r0,#0x100;bhs out
     mov r5,r0
     bl #${CONTEXT}
     ldr r0,[r0,#4]
     ldr r0,[r0,#0x518]
     mov r1,r5
     bl #${LIVE_TONING_SET}
     out:mov r0,r4
     pop {r4,r5,r6,pc}`, a), 16);
  p.setWord(SHOOT_SET_CALL, branchWord(SHOOT_SET_CALL, set, 14, true), 'halation for every look: setting a factory look\'s halation sets the live Toning too');
}
