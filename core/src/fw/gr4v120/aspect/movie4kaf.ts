// SPDX-License-Identifier: GPL-2.0-only
/**
 * Phase data for the movie AF in 4K (GR IV 1.20 and 1.21): with both 4K movies (`movie4k.ts`) and the movie AF (`videoaf.ts`) in the
 * build. Research and camera rounds: tools/movie4kaf/README.md.
 *
 * Officially a 4K movie live view (process type 3) never hands its phase buffer to the AF, so the movie AF had nothing to read in 4K.
 * In a live view started with Resolution 4K the 4K latch is then 0x3F instead of 1 (`movie4k.ts`), and:
 *  - `movie4k.ts`: process type 3's recipe + 0xBC0 is set to 1 in that live view only (the frame routine then hands the phase buffer
 *    to the AF, as in FHD), and the phase buffers are 16 x [+ 0x220] x [+ 0x25C] bytes instead of 10 x (614 400 bytes each in 4K: the
 *    PDSP's 4K position window is wider than the official rows; the last 0x60000 .. of block 4 is the repack's scratch);
 *  - MakePos's output for PDSP mode 0 (the 4K read-out): its position areas moved inside the read-out and the lines cut to those inside
 *    (the module, which 5);
 *  - the live view's frame routine, at its test of + 0xBC0 (before its own cache clean and the hand-over): plane 1 rewritten into the
 *    FHD layout the AF reads when its middle record is new, else the AF's part cleared; the byte VIDEOAF_FRESH says which (which 0);
 *  - after each frame's set-up of the phase write channels: channel B started again when it has stopped while recording; once, at the
 *    8th standby call after a recording, a channel that had an error in it (which 15); the SEN DMA error notes the channel (which 16);
 *  - the live view's start counts live views and clears the byte; CafProcess's periodic function notes its object (the recording flag).
 * In FHD and the still view nothing of this runs or is written (the larger phase buffers aside, which the camera allocates once for every
 * live view); with only 4K movies in the build (no movie AF) none of it is installed.
 *
 * RAM: AREA_BYTES before the camera's heap, after every other addition's (the heap's first block and the end of the start-up zero fill
 * moved, as the subject recognition and Handheld Night do): zero at start-up. Last of all the additions.
 */
import { FirmwareError } from '../../types';
import { assembleWords, branchTarget, branchWord, movWord } from './arm';
import { Patch, u32le } from './build';
import { MOVIE4KAF_CODE, MOVIE4KAF_CODE_LENGTH } from './movie4kaf-code';
import { adr, byRelease } from '../target';

export const MOVIE4KAF_MAGIC = 0x46413446; // "F4AF"
/** The module's state (movie4kaf.c struct state). */
export const MOVIE4KAF_AREA_BYTES = 0x200;
/** The phase buffers' factor (officially 10, `mov r6, #0xa` in the buffer manager's set-up). */
export const MOVIE4KAF_PHASE_MUL = 16;
/** "This frame's plane 1 is new and repacked", the byte the movie AF reads in 4K (context words 18, 19 of `videoaf.ts`): the sbrk arena's
 * byte after the 4K latch and the movie SR's record (`moviesr.ts` 0x55839044 .. + 2). */
export const VIDEOAF_FRESH = adr(0x55839044) + 3;

const fail = (message: string): never => { throw new FirmwareError('unexpected-layout', '4K movie AF: ' + message); };
const lo = (v: number): number => v & 0xffff;
const hi = (v: number): number => v >>> 16;

function places() {
  return {
    /** the phase buffers' size: `mov r6, #0xa` (the 10 of 10 x [+ 0x220] x [+ 0x25C]) in the buffer manager's set-up 0x5364FF38 */
    phaseMul: byRelease({ '1.20': 0x53650080, '1.21': 0x536509c0 }),
    /** the CapturePpuPdspService holder: its getter (its movw / movt name the initialised flag and the object) */
    pdspGetter: byRelease({ '1.20': 0x53a8a604, '1.21': 0x53a8bbcc }),
    pdspFlag: byRelease({ '1.20': 0x553a4da4, '1.21': 0x553a4dac }), pdspObject: byRelease({ '1.20': 0x553a4d98, '1.21': 0x553a4da0 }),
    /** CapturePpuPdspService's set-up: its call of MakePos (r1 the position set-up, r3 the PDSP mode, [sp] the line offset) */
    makePosCall: byRelease({ '1.20': 0x53a868f0, '1.21': 0x53a87eb8 }), makePos: byRelease({ '1.20': 0x53a86690, '1.21': 0x53a87c58 }),
    /** the cache maintenance object and its clean + invalidate of a range (the frame routine runs them on the phase block after the test) */
    cacheObj: byRelease({ '1.20': 0x53918010, '1.21': 0x53918d48 }), cacheOp: byRelease({ '1.20': 0x5391801c, '1.21': 0x53918d54 }),
    frameCacheCall: byRelease({ '1.20': 0x5365ea88, '1.21': 0x5365f3c8 }),
    /** the elapsed timer (as the movie AF reads it: its holder, raw tick, microseconds between two ticks) */
    timerHolder: adr(0x53919d68), tick: adr(0x5391ca64), elapsed: adr(0x5391ca74),
    /** CafProcess's periodic function (r0 = the CafProcess object): its first words */
    cafPeriodic: byRelease({ '1.20': 0x53621f6c, '1.21': 0x536228ac }),
    /** the live view's per-frame call of the next recipe's set-up (the phase write channels' PWSA among it); the LV interrupt callback's
     * id 0xB (SEN DMA ERROR) branch's first word (`movw r2, #..`, the status in r5); BuildPackage's ldr of the write channels' first
     * register base, 0x2800C800 (movie4kaf.c PWCH = it + 4 x 0x100) */
    pwsaCall: byRelease({ '1.20': 0x53664f28, '1.21': 0x53665868 }), pwsaFn: byRelease({ '1.20': 0x53664a34, '1.21': 0x53665374 }),
    senErr: byRelease({ '1.20': 0x5365d660, '1.21': 0x5365dfa0 }), senErrWord: byRelease({ '1.20': 0xe30521f8, '1.21': 0xe3062888 }),
    buildPackageLdr: byRelease({ '1.20': 0x53a1e5bc, '1.21': 0x53a1fb84 }),
    /** the frame routine's test of the recipe's + 0xBC0 (`ldrb r3, [r5, #0xbc0]`, r4 = the live view process object, r5 = the recipe) */
    gate: byRelease({ '1.20': 0x5365ea54, '1.21': 0x5365f394 }),
    /** where the live view is started: `bl` to the 4K latch stub (`movie4k.ts`) */
    startCall: adr(0x5365ba0c),
    /** the heap's first block (`movw r3, #lo` / `movt r3, #0x5583`) and the start-up zero fill's end (a literal) */
    heapStart: adr(0x53ad3684), zeroFillEnd: adr(0x53000460),
  };
}

/** an address in the appended part (after either release's official image, below the RAM) */
const appended = (x: number): boolean => x >= 0x54400000 && x < 0x55000000;
function movwOf(w: number): number | undefined {
  return (w & 0x0ff00000) === 0x03000000 ? ((w >>> 4) & 0xf000) | (w & 0xfff) : undefined;
}

/** Every word changed in the official image (for tests). */
export function movie4kAfSites(): number[] {
  const a = places();
  return [a.phaseMul, a.makePosCall, a.cafPeriodic, a.pwsaCall, a.senErr, a.gate, a.startCall, a.heapStart, a.zeroFillEnd];
}

export interface Movie4kAfLayout { ctx: number; code: number; area: number; gateStub: number; startStub: number; cafStub: number; makePosStub: number; pwsaStub: number; errStub: number }

/** The 4K part of the movie AF. `latch`: the 4K latch byte (`movie4k.ts` MOVIE4K_LATCH). Last of the additions (it moves the heap start). */
export function installMovie4kAf(p: Patch, latch: number): Movie4kAfLayout {
  const a = places();
  // --- what must be the official code (or the 4K latch's call)
  if (p.word(a.phaseMul) !== 0xe3a0600a || p.word(a.phaseMul + 4) !== 0xe00a0296) fail('unexpected words at the phase buffers\' size (mov r6, #0xa; mul sl, r6, r2)');
  if (p.word(a.pdspGetter + 8) !== movWord(4, lo(a.pdspFlag)) || p.word(a.pdspGetter + 12) !== movWord(4, hi(a.pdspFlag), true)
    || p.word(a.pdspGetter + 0x20) !== movWord(0, lo(a.pdspObject)) || p.word(a.pdspGetter + 0x24) !== movWord(0, hi(a.pdspObject), true)) fail('the CapturePpuPdspService getter does not name its flag and object as expected');
  if (p.word(a.makePosCall) !== branchWord(a.makePosCall, a.makePos, 14, true) || p.word(a.makePosCall - 0x10) !== 0xe1a03005 || p.word(a.makePos) !== 0xe1a0c00d) fail('unexpected words at the call of MakePos');
  if (p.word(a.frameCacheCall) !== branchWord(a.frameCacheCall, a.cacheOp, 14, true) || p.word(a.frameCacheCall - 12) !== branchWord(a.frameCacheCall - 12, a.cacheObj, 14, true)
    || ((p.word(a.cacheObj) & 0xfff0f000) >>> 0) !== 0xe3000000 || ((p.word(a.cacheObj + 4) & 0xfff0f000) >>> 0) !== 0xe3400000 || p.word(a.cacheOp) !== 0xe1a0c00d) fail('unexpected words at the cache maintenance the frame routine runs');
  {
    const lit = a.buildPackageLdr + 8 + (p.word(a.buildPackageLdr) & 0xfff);
    if (p.word(a.pwsaCall) !== branchWord(a.pwsaCall, a.pwsaFn, 14, true) || p.word(a.pwsaCall - 4) !== 0xe1a00004 || p.word(a.pwsaCall + 4) !== 0xe5950000
      || p.word(a.senErr) !== a.senErrWord || ((p.word(a.buildPackageLdr) & 0xfffff000) >>> 0) !== 0xe59f5000 || p.word(lit) !== 0x2800c800) fail('unexpected words at the per-frame set-up call, the SEN DMA error branch or the write channels\' register base');
  }
  if (p.word(a.timerHolder) !== 0xe1a0c00d || p.word(a.tick) !== 0xe5900004 || p.word(a.tick + 0xc) !== 0xe12fff13 || p.word(a.elapsed) !== 0xe1510002) fail('unexpected words at the elapsed timer\'s functions');
  if (p.word(a.cafPeriodic) !== 0xe1a0c00d || p.word(a.cafPeriodic + 4) !== 0xe92ddbf0 || p.word(a.cafPeriodic + 0x1c) !== 0xe59122e0 || p.word(a.cafPeriodic + 0x20) !== 0xe1a04000) fail('unexpected words at CafProcess\'s periodic function');
  if (p.word(a.gate) !== 0xe5d53bc0) fail('unexpected word at the frame routine\'s test (ldrb r3, [r5, #0xbc0])');
  if (p.word(a.gate - 4) !== 0x1a000012 || p.word(a.gate + 4) !== 0xe3560000 || p.word(a.gate + 8) !== 0x03a03000) fail('unexpected words round the frame routine\'s test');
  const start = p.word(a.startCall);
  if (start >>> 24 !== 0xeb) fail('the live view start call is not a bl');
  const startTarget = branchTarget(a.startCall, start);
  if (!appended(startTarget)) fail('the live view start call does not go to the 4K latch stub');
  // --- the RAM
  const hw = p.word(a.heapStart), ht = p.word(a.heapStart + 4);
  const heap = ((movwOf(hw) ?? fail('heap start: not a movw')) | (0x5583 << 16)) >>> 0;
  if (ht !== movWord(3, 0x5583, true) || (hw >>> 12 & 15) !== 3 || ![0x55839080, 0x55839280, 0x55839300].map(adr).includes(heap)) fail('the heap does not start where it was expected');
  const fill = p.word(a.zeroFillEnd);
  if (![0x55839080, 0x55839280, 0x55839300].map(adr).includes(fill)) fail('unexpected end of the start-up zero fill');
  const area = heap, after = heap + MOVIE4KAF_AREA_BYTES;
  if (hi(after) !== 0x5583) fail('internal: area');
  p.setWord(a.heapStart, movWord(3, lo(after)), '4K movie AF: the heap starts later, the module\'s state before it');
  p.setWord(a.zeroFillEnd, after, '4K movie AF: the start-up zero fill also clears the module\'s state');
  // --- the module and its context (movie4kaf.c struct ctx); the state's word 0 counts the live views, word 1 is the CafProcess object
  const module = Uint8Array.from(atob(MOVIE4KAF_CODE), (c) => c.charCodeAt(0));
  if (module.length !== MOVIE4KAF_CODE_LENGTH) throw new FirmwareError('internal', '4K movie AF: embedded module length');
  const ctx = p.append(u32le([MOVIE4KAF_MAGIC, area, latch, VIDEOAF_FRESH, a.timerHolder, a.tick, a.elapsed, a.cacheObj, a.cacheOp, a.pdspFlag, a.pdspObject, MOVIE4KAF_PHASE_MUL]), 16);
  const code = p.append(module, 16);
  const loadCtx = `movw r0,#${lo(ctx)};movt r0,#${hi(ctx)}`;
  // reached by a `b` (lr is the routine's own); in: r4 = live view process object, r5 = recipe; out: r3 = recipe + 0xBC0, every
  // other register and the flags as they were; back to the word after the test (eight words pushed: the stack stays 8-byte aligned)
  const gateStub = p.append((at) => assembleWords(
    `push {r0,r1,r2,r7,ip,lr}
     mrs ip,apsr
     push {r3,ip}
     ${loadCtx}
     mov r1,#0
     mov r2,r4
     mov r3,r5
     bl #${code}
     pop {r3,ip}
     msr apsr_nzcvq,ip
     pop {r0,r1,r2,r7,ip,lr}
     ldrb r3,[r5,#0xbc0]
     b #${a.gate + 4}`, at), 16);
  // the live view's start: one more live view, the byte cleared; then the 4K latch stub (r3, ip free, as it uses them)
  const startStub = p.append((at) => assembleWords(
    `movw ip,#${lo(area)};movt ip,#${hi(area)}
     ldr r3,[ip]
     add r3,r3,#1
     str r3,[ip]
     movw ip,#${lo(VIDEOAF_FRESH)};movt ip,#${hi(VIDEOAF_FRESH)}
     mov r3,#0
     strb r3,[ip]
     b #${startTarget}`, at), 16);
  // CafProcess's periodic function: its object (r0) noted, then its own `mov ip, sp` and back (ip is free at a function's entry)
  const cafStub = p.append((at) => assembleWords(
    `movw ip,#${lo(area + 4)};movt ip,#${hi(area + 4)}
     str r0,[ip]
     mov ip,sp
     b #${a.cafPeriodic + 4}`, at), 16);
  // after MakePos has written a PDSP mode 0 position set-up (the 4K read-out) in a 4K AF live view (latch bits 2 .. 3), the areas moved
  // into the read-out; MakePos is called from the stub with the caller's arguments, its fifth (the caller's [sp]) copied
  const makePosStub = p.append((at) => assembleWords(
    `push {r4,r5,r6,r7,r8,lr}
     sub sp,sp,#8
     mov r4,r1
     mov r5,r3
     mov r6,r2
     ldr ip,[sp,#32]
     str ip,[sp]
     bl #${a.makePos}
     mov r8,r0
     cmp r5,#0
     bne done
     movw ip,#${lo(latch)};movt ip,#${hi(latch)};ldrb ip,[ip]
     tst ip,#12
     beq done
     mov r3,r6
     mov r2,r4
     ${loadCtx}
     mov r1,#5
     bl #${code}
     done: mov r0,r8
     add sp,sp,#8
     pop {r4,r5,r6,r7,r8,pc}`, at), 16);
  // after the next recipe's set-up (this frame's PWSA written): the write channels (which 15)
  const pwsaStub = p.append((at) => assembleWords(
    `push {r4,lr}
     bl #${a.pwsaFn}
     ${loadCtx}
     mov r1,#15
     mov r2,#0
     mov r3,#0
     bl #${code}
     pop {r4,pc}`, at), 16);
  // the LV interrupt callback's SEN DMA ERROR (id 0xB): the status (r5) noted, every register and the flags kept, then its own movw and back
  const errStub = p.append((at) => {
    const body = assembleWords(
      `push {r0,r1,r2,r3,r7,ip,lr}
       mrs ip,apsr
       push {ip}
       mov r2,r5
       ${loadCtx}
       mov r1,#16
       mov r3,#0
       bl #${code}
       pop {ip}
       msr apsr_nzcvq,ip
       pop {r0,r1,r2,r3,r7,ip,lr}`, at);
    const here = at + 4 * body.length;
    return [...body, a.senErrWord, branchWord(here + 4, a.senErr + 4)];
  }, 16);
  p.setWord(a.phaseMul, (0xe3a06000 | MOVIE4KAF_PHASE_MUL) >>> 0, '4K movie AF: the live view\'s phase buffers 16 x [+ 0x220] x [+ 0x25C] bytes (officially 10 x)');
  p.setWord(a.makePosCall, branchWord(a.makePosCall, makePosStub, 14, true), '4K movie AF: the PDSP position areas moved into the 4K read-out after MakePos');
  p.setWord(a.cafPeriodic, branchWord(a.cafPeriodic, cafStub), '4K movie AF: CafProcess\'s object noted (its recording flag)');
  p.setWord(a.pwsaCall, branchWord(a.pwsaCall, pwsaStub, 14, true), '4K movie AF: a stopped phase write channel started again while recording');
  p.setWord(a.senErr, branchWord(a.senErr, errStub), '4K movie AF: the SEN DMA error\'s channel noted');
  p.setWord(a.gate, branchWord(a.gate, gateStub), '4K movie AF: plane 1 repacked into the FHD layout before the hand-over');
  p.setWord(a.startCall, branchWord(a.startCall, startStub, 14, true), '4K movie AF: live view starts counted');
  return { ctx, code, area, gateStub, startStub, cafStub, makePosStub, pwsaStub, errStub };
}
