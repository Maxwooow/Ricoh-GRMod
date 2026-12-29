// SPDX-License-Identifier: GPL-2.0-only
/**
 * Test builds only (`TestOptions.meterLog`; GR IV 1.20 and 1.21): the live view's block statistics written to the card
 * around a half-press (tools/gr4v120/meterlog: README.md, meterlog.c). Step 1 of a metering display: the records are for
 * working out its zero point, the lens' fall-off and the mapping of blocks onto the picture. Nothing of the camera's
 * behaviour is changed.
 *
 * Two hooks:
 *  - 0x5368b3d0 `bl 0x536918c0`: after the per-frame live view AE the module gets the live view exposure object, and
 *    writes its files. That is the call flash TTL's frame hook takes (`flttl.ts`), so the two cannot be in one build.
 *  - the entry of the function that sets and clears the half-press request (0x533aeb88 `mov ip, sp`; byte 8 of the
 *    focus request state, `afdist.ts`): the module is told of a press when it happens, in the task of the buttons, and
 *    copies its record into memory there. (The first version had the frame hook alone, waiting to see that byte set,
 *    and wrote nothing on the camera.) The function is not in the address table: it is 0x1D50 after the reader of the
 *    same byte (0x533ace38), which is, and its first twenty words are checked here.
 * The state pointer is in flash TTL's RAM word (FLTTL_SLOT, the second word of the HDR test counters).
 *
 * The focus request state's getter (0x5324105C) builds the state at its first call, so the module does not call it: the
 * guard word and the state's address are taken from the getter's own instructions here, and the module reads the state
 * only when the guard says it exists.
 */
import { FirmwareError } from '../../types';
import { assembleWords, branchTarget, movImmediate } from './arm';
import { Patch, expectWord, u32le } from './build';
import { METERLOG_CODE, METERLOG_CODE_LENGTH } from './meterlog-code';
import { extendZeroFill } from './lookstash';
import { flashTtlSlot } from './flttl';
import { adr } from '../target';

export const METERLOG_MAGIC = 0x4c4d5247; // "GRML" (bytes)

function places() {
  return {
    frameCall: adr(0x5368b3d0),
    frameAe: adr(0x536918c0),
    alloc: adr(0x539084bc),
    timerHolder: adr(0x53919d68),
    tick: adr(0x5391ca64),
    elapsed: adr(0x5391ca74),
    aeHolder: adr(0x536ac0b8),
    /** The camera's file service holder (+ 0x14: the file service), as flash TTL's test builds use it. */
    fileService: adr(0x537cf950),
    /** The focus request state's getter. */
    focusRequests: adr(0x5324105c),
    /** (state, on): sets or clears the half-press request; 0x533aeb88 in 1.20. */
    halfPress: adr(0x533ace38) + 0x1d50,
    /** The user settings (CURRENT() + 4). */
    settings: adr(0x550832a8) + 4,
  };
}

export function meterLogModule(): Uint8Array {
  const module = Uint8Array.from(atob(METERLOG_CODE), (c) => c.charCodeAt(0));
  if (module.length !== METERLOG_CODE_LENGTH) throw new FirmwareError('internal', 'meter log: embedded module length');
  return module;
}

/** movw rd / movt rd at `at`: the constant. */
function constantAt(p: Patch, at: number, rd: number, what: string): number {
  const lo = p.word(at), hi = p.word(at + 4);
  if ((lo & 0xfff0f000) >>> 0 !== (0xe3000000 | (rd << 12)) >>> 0 || (hi & 0xfff0f000) >>> 0 !== (0xe3400000 | (rd << 12)) >>> 0) {
    throw new FirmwareError('unexpected-layout', `meter log: unexpected ${what}`);
  }
  return (movImmediate(lo) | (movImmediate(hi) << 16)) >>> 0;
}

/** The first twenty words of the half-press function (position independent: its branches stay inside these words and the return). */
const HALF_PRESS_WORDS = [
  0xe1a0c00d, 0xe92dd830, 0xe2515000, 0xe24cb004, 0xe1a04000, 0x0a00000e, 0xe5d0300b, 0xe3530000, 0x189da830, 0xe5d0300c,
  0xe3530000, 0x189da830, 0xe5d0300d, 0xe3530000, 0x189da830, 0xe5d03008, 0xe3530000, 0x05c0300a, 0x03a03001, 0x05c03008,
];

export interface MeterLogLayout { ctx: number; code: number; frameStub: number; pressStub: number; halfPress: number; focusGuard: number; focusState: number }

export function installMeterLog(p: Patch): MeterLogLayout {
  const a = places();
  expectWord(p, a.frameCall - 4, 0xe5940034); // ldr r0, [r4, #0x34]
  const call = p.word(a.frameCall);
  if (call >>> 24 !== 0xeb || branchTarget(a.frameCall, call) !== a.frameAe) throw new FirmwareError('unexpected-layout', 'meter log: unexpected live view AE call');
  expectWord(p, a.frameCall + 4, 0xe5940040); // ldr r0, [r4, #0x40]
  // The getter: movw / movt r4 = the guard word, ldr r3, [r4]; tst r3, #1; beq; movw / movt r0 = the state; return.
  expectWord(p, a.focusRequests + 0x14, 0xe5943000); // ldr r3, [r4]
  expectWord(p, a.focusRequests + 0x18, 0xe3130001); // tst r3, #1
  const focusGuard = constantAt(p, a.focusRequests + 8, 4, 'focus request guard');
  const focusState = constantAt(p, a.focusRequests + 0x20, 0, 'focus request state');
  HALF_PRESS_WORDS.forEach((w, k) => expectWord(p, a.halfPress + 4 * k, w));
  extendZeroFill(p);
  const module = meterLogModule();
  const ctx = p.append(u32le([METERLOG_MAGIC, flashTtlSlot(), a.alloc, a.timerHolder, a.tick, a.elapsed, a.fileService, a.aeHolder, focusGuard, focusState, a.settings, 0]), 16);
  const code = p.append(module, 16);
  const frameStub = p.append((at) => assembleWords(
    `push {r4,lr}
     bl #${a.frameAe}
     movw r0,#${ctx & 65535};movt r0,#${ctx >>> 16}
     mov r1,#0
     ldr r2,[r4,#0x34]
     bl #${code}
     pop {r4,pc}`, at), 16);
  // The half-press function's entry: the module first (which 1, on, the state), every register the function was called
  // with put back, then the instruction the branch replaced and on into the function.
  const pressStub = p.append((at) => assembleWords(
    `push {r0,r1,r2,r3,r12,lr}
     mov r2,r1
     mov r3,r0
     movw r0,#${ctx & 65535};movt r0,#${ctx >>> 16}
     mov r1,#1
     bl #${code}
     pop {r0,r1,r2,r3,r12,lr}
     mov r12,sp
     b #${a.halfPress + 4}`, at), 16);
  p.setWord(a.frameCall, (0xeb000000 | (((frameStub - (a.frameCall + 8)) >> 2) & 0xffffff)) >>> 0, 'meter log (test build): the frame after the live view AE');
  p.setWord(a.halfPress, (0xea000000 | (((pressStub - (a.halfPress + 8)) >> 2) & 0xffffff)) >>> 0, 'meter log (test build): the half-press request set or cleared');
  return { ctx, code, frameStub, pressStub, halfPress: a.halfPress, focusGuard, focusState };
}
