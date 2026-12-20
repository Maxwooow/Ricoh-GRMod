// SPDX-License-Identifier: GPL-2.0-only
/**
 * GR III 2.10 / IIIx 1.60: GR Mod's film grain in place of the camera's Grain Effect (extra
 * `filmGrain`), as GR IV's (../gr4v120/aspect/grain.ts; the same module, tools/gr4v120/grain/grain.c,
 * and the same tables, byte for byte).
 *
 * GR III's Grain Effect is the parameter row of kind 15 (Off / 1 / 2 / 3, no submenu), which the
 * camera gives the four black-and-white looks only (Monotone, Soft Monotone, Hard Monotone,
 * Hi-Contrast B&W: looks 13..16, columns 2..5 of the row table 0x53b3488c, in every photo set and in
 * RAW development). The films' Halation row borrows the same kind (halation-rows.ts) and keeps it:
 * the grain is the camera's Grain Effect of those four looks, nothing else (see the report of the
 * second batch for why the films and the colour looks get no grain row).
 *
 * Read from the official 2.10 code:
 *  - the camera's grain, Granulation (0x5367ad3c, "[Granulation]Short of work buffer"), has no
 *    wrapper (GR IV's 0x538c9854): the effect dispatcher 0x53680dc0 calls it directly, twice, both
 *    times only when the halfword at [[r4,#0x10],#4] (the picture's Grain Effect) is not 0
 *    (0x53680e9c / 0x53680e78, 0x53680fc8):
 *      0x53680f2c `bl Granulation` with its fifth argument 0 (the work-buffer query: it only raises
 *        the size at its sixth argument and returns 1; the result is not read, r0 is set again on
 *        both paths after it),
 *      0x5368104c `bl Granulation` (the run, in place: its picture arguments r1 and r2 are both the
 *        buffer the query chose, [fp,#-0x4c] = sl on every path; `cmp r0,#0` after it, 0 a failure).
 *    Both become `mov r0,#1`: the dispatcher then goes on exactly as it does for a picture without
 *    Grain Effect, but for the work buffer it no longer asks (no other caller; nothing branches to
 *    the words after them);
 *  - the picture's Grain Effect in the frame's record: +0x795 (the live getter 0x532c2a5c reads
 *    CommonProperty +0x795 through 0x53551634; the record has CommonProperty's layout, look at
 *    +0x77c), 0 off, else {3, 2, 1} for "1", "2", "3" (the slider's map 0x531ac868 over {0, 3, 2, 1}).
 *
 * The settings reach the JPEG step in free bits of the look stash (round 10's 0x55804378,
 * GR3X_R10.lookStash), GR IV's bits: 25 written, 20 Grain Effect on, 21..22 its strength (0 "1",
 * 1 "2", 2 "3"; the module does not use it: GR IV's grain is on / off). A hook of the development
 * step right after its read of the frame's look (0x536db7fc `cmp r2,#0xb`, after the look stash's
 * adapter of 0x536db7f8 when the build has one: r2 the look as the camera takes it, a film as
 * Standard; r3 the frame's record, in RAW development the development's) clears them and sets them
 * for a black-and-white look with Grain Effect on. The other readers of the word use bits 0..17
 * (the halation modules: look, level, valid, white; the date imprint: look, valid).
 *
 * The module runs at the second instruction of JpegEncodeMacroProcess::Execute (0x535047d8, `push
 * {r4-r12,lr,pc}`), where the chain of GR Mod's picture modules (jpeg-stage.ts: halation, date
 * imprint) and the HDR gain map's wrapper (hdrgain.ts, which calls Execute's entry) all arrive:
 * after the halation and the date imprint, before the encoder, as on GR IV. Its context is GR IV's
 * (struct ctx in grain.c) with GR III's cache and heap functions (those jpeg-stage.ts gives the
 * halation module), the look stash, and GR III's full picture width (6000: the grain of a smaller
 * picture, screennail or thumbnail, is the main picture's shrunk).
 */
import { FirmwareError } from '../types';
import { branchWord } from '../aspect/arm';
import { GRAIN_CODE, GRAIN_CODE_LENGTH } from '../gr4v120/aspect/grain-code';
import { GRAIN_AMP, GRAIN_GAIN, GRAIN_OCTAVES } from '../gr4v120/aspect/grain-tables';
import { GR3X_R10 } from './round10';
import { adr, byRelease } from './target';

const fail = (m: string): never => { throw new FirmwareError('unexpected-instruction', `IIIx film grain: ${m}`); };
const lo = (v: number) => v & 0xffff, hi = (v: number) => v >>> 16;

/** GR III's main picture width (6000 x 4000). */
export const GR3X_GRAIN_FULL_WIDTH = 6000;
/** The bits of the look stash that carry Grain Effect (GR IV's GRAIN_BITS). */
export const GR3X_GRAIN_BITS = 0x3f00000;
const CTX_MAGIC = 0x324e5247; // 'GRN2'
/** The black-and-white looks, the only ones with Grain Effect. */
export const GR3X_GRAIN_LOOKS = [13, 14, 15, 16] as const;
/** The frame record's Grain Effect byte. */
export const GR3X_GRAIN_RECORD = 0x795;

export function gr3xGrainPlaces() {
  return {
    granulation: adr(0x5367ad3c),
    /** The dispatcher's two calls of Granulation: the work-buffer query and the run. */
    query: adr(0x53680f2c), run: adr(0x5368104c),
    /** The development step: the read of the frame's look, then `cmp r2,#0xb` and its `beq`. */
    lookRead: adr(0x536db7f8), devSite: adr(0x536db7fc), devBeq: adr(0x536db800), devStandard: adr(0x536dbaa4),
    jpegExecute: adr(0x535047d4),
    cache: adr(0x536bbc30), cacheFlushForRead: adr(0x536bbcc0), cacheClean: adr(0x536bbcac), heapAlloc: adr(0x536af2a8), heapFree: adr(0x536af2e4),
  };
}

export interface Gr3xGrainProgram {
  code(source: string): number;
  append(bytes: Uint8Array): number;
  patch(address: number, expected: number, replacement: number, reason: string): void;
  /** The camera's own word (before any patch). */
  word(address: number): number;
}

export function gr3xGrainModule(): Uint8Array {
  const raw = Uint8Array.from(atob(GRAIN_CODE), (c) => c.charCodeAt(0));
  if (raw.length !== GRAIN_CODE_LENGTH || raw.length % 4 !== 0) throw new FirmwareError('internal', 'IIIx film grain: module length');
  return raw;
}

const bl = (at: number, target: number) => (0xeb000000 | (((target - (at + 8)) >> 2) & 0xffffff)) >>> 0;
const u32le = (words: readonly number[]) => { const b = new Uint8Array(words.length * 4), d = new DataView(b.buffer); words.forEach((w, i) => d.setUint32(i * 4, w >>> 0, true)); return b; };

/** Install the film grain (needs round 10's zero fill: the stash is one of its words). */
export function installGr3xFilmGrain(p: Gr3xGrainProgram): Record<string, number> {
  const a = gr3xGrainPlaces();
  if (GRAIN_AMP.length !== 768 || GRAIN_OCTAVES.length !== 24 || GRAIN_GAIN.length !== 64 || [...GRAIN_AMP, ...GRAIN_OCTAVES, ...GRAIN_GAIN].some(v => !(Number.isInteger(v) && v >= 0 && v < 256)))
    throw new FirmwareError('internal', 'IIIx film grain: tables');
  const guards: readonly (readonly [number, number, string])[] = [
    [a.granulation, 0xe1a0c00d, 'Granulation\'s entry'], [a.granulation + 0x1c, 0xe1d451b0, 'Granulation: the picture\'s width'],
    [a.query, bl(a.query, a.granulation), 'the work-buffer query'], [a.query - 0x10, 0xe3a02000, 'the query: no work buffer'], [a.query - 0xc, 0xe58d2000, 'the query: no work buffer'],
    [a.query + 4, 0xe51b3034, 'after the query'],
    [a.run, bl(a.run, a.granulation), 'the run'], [a.run + 4, 0xe3500000, 'the run\'s result'], [a.run - 0xc, 0xe1a0100a, 'the run: picture sl'], [a.run - 0x4, 0xe51b204c, 'the run: picture [fp,#-0x4c]'],
    [a.lookRead, 0xe5d3277c, 'the development step\'s look'], [a.devSite, 0xe352000b, 'cmp r2,#0xb'], [a.devBeq, branchWord(a.devBeq, a.devStandard, 0), 'beq Standard'],
    [a.jpegExecute, 0xe1a0c00d, 'Execute\'s entry'], [a.jpegExecute + 4, 0xe92ddff0, 'Execute\'s frame'], [a.jpegExecute + 0x18, 0xe5914008, 'Execute\'s configuration'],
    [a.cache, byRelease({ '1.60': 0xe30d01b4, '1.70': 0xe30d01b4, '1.71': 0xe30d0484 }), 'cache'], [a.cacheFlushForRead, 0xe1a0c00d, 'cache flush'], [a.cacheClean, 0xe1a00001, 'cache clean'],
    [a.heapAlloc, 0xe1a0c00d, 'operator new'], [a.heapFree, 0xe1a0c00d, 'operator delete'],
  ];
  for (const [at, w, what] of guards) if (p.word(at) !== w >>> 0) fail(`${what} at ${at.toString(16)}`);

  // The camera's grain off: both calls give "done" (1), as for a picture without Grain Effect.
  p.patch(a.query, bl(a.query, a.granulation), 0xe3a00001, 'film grain: the camera\'s grain off (work-buffer query)');
  p.patch(a.run, bl(a.run, a.granulation), 0xe3a00001, 'film grain: the camera\'s grain off');

  // The frame's Grain Effect into the stash (r2 the look, r3 the record; the flags are those of the
  // compare that ends the hook).
  const stash = GR3X_R10.lookStash;
  const looks = GR3X_GRAIN_LOOKS;
  const dev = p.code(`push {r0,r1,ip};movw r0,#${lo(stash)};movt r0,#${hi(stash)};
    ldr r1,[r0];bic r1,r1,#0x${GR3X_GRAIN_BITS.toString(16)};orr r1,r1,#0x2000000;
    sub ip,r2,#${looks[0]};cmp ip,#${looks.length - 1};bhi gstore;
    ldrb ip,[r3,#${GR3X_GRAIN_RECORD}];sub ip,ip,#1;cmp ip,#2;bhi gstore;
    rsb ip,ip,#2;orr r1,r1,#0x100000;orr r1,r1,ip,lsl #21;
    gstore:str r1,[r0];pop {r0,r1,ip};cmp r2,#0xb;b #${a.devBeq};`);
  p.patch(a.devSite, 0xe352000b, branchWord(a.devSite, dev), 'film grain: the frame\'s Grain Effect');

  // The module at Execute's second instruction (r1 the message, its configuration at +8).
  const tables = p.append(Uint8Array.from([...GRAIN_AMP, ...GRAIN_OCTAVES, ...GRAIN_GAIN]));
  const ctx = p.append(u32le([a.cache, a.cacheFlushForRead, a.cacheClean, a.heapAlloc, a.heapFree, stash, tables, tables + 768, tables + 792, GR3X_GRAIN_FULL_WIDTH, CTX_MAGIC]));
  const module = p.append(gr3xGrainModule());
  const stub = p.code(`push {r0-r3,ip,lr};movw r0,#${lo(ctx)};movt r0,#${hi(ctx)};ldr r1,[r1,#8];bl #${module};pop {r0-r3,ip,lr};
    push {r4-r12,lr,pc};b #${a.jpegExecute + 8};`);
  p.patch(a.jpegExecute + 4, 0xe92ddff0, branchWord(a.jpegExecute + 4, stub), 'film grain at the JPEG encode step');
  return { grainDevelop: dev, grainStub: stub, grainModule: module, grainContext: ctx, grainTables: tables };
}
