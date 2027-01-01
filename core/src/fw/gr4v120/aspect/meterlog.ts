// SPDX-License-Identifier: GPL-2.0-only
/**
 * Test builds only (`TestOptions.meterLog`; GR IV 1.20 and 1.21): the live view's block statistics written to the card
 * (tools/gr4v120/meterlog: README.md, meterlog.c). Step 1 of a metering display: the records are for working out its
 * zero point, the lens' fall-off and the mapping of blocks onto the picture, and for finding how a half-press shows in
 * the camera. Nothing of the camera's behaviour is changed.
 *
 * Five hooks, each calls the module and then does what the camera did:
 *  - 0x5368b3d0 `bl 0x536918c0`: after the per-frame live view AE the module gets the live view exposure object, takes
 *    its records and writes its files. That is the call flash TTL's frame hook takes (`flttl.ts`): not in one build.
 *  - the entry of the function that sets and clears the half-press request of the focus request state (0x533aeb88
 *    `mov ip, sp`; `afdist.ts`): logged. The function is not in the address table: it is 0x1D50 after the reader of
 *    the same byte (0x533ace38), which is, and its first twenty words are checked here.
 *  - the entry of SwitchModel::Notify (0x53272a80 `ldr r3, [r0, #0x760]`) and the call of the capture-ready fast path
 *    of a switch message (0x53183c14): the keys, logged. Sensor shift takes the same two places the same way
 *    (`shift.ts`, on a camera in tests 107 to 111): not in one build.
 *  - the entry of the AE interface's message handler (0x536a9cd4 `mov ip, sp`; a virtual function, the message's first
 *    word is the command: `tools/gr4v120/flash/ttl/evidence.py` has two of them at 0x536aa148 and 0x536aa9cc): the
 *    commands, counted and logged. Not in the address table: 0x474 before the first of those two instructions, and its
 *    first words are checked here (but the two that load the stack guard's address, which differs by release).
 * The state pointer is in flash TTL's RAM word (FLTTL_SLOT, the second word of the HDR test counters).
 *
 * The focus request state's getter (0x5324105C) builds the state at its first call, so the module does not call it: the
 * guard word and the state's address are taken from the getter's own instructions here, and the module reads the state
 * only when the guard says it exists.
 */
import { FirmwareError } from '../../types';
import { assembleWords, branchTarget, branchWord, movImmediate } from './arm';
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
    /** SwitchModel::Notify(model, switch, event). */
    notify: adr(0x53272a80),
    /** bl: the capture-ready fast path of a switch message, (model, message). */
    fastCall: adr(0x53183c14),
    fastPath: adr(0x5325e67c),
    /** The AE interface's message handler, (interface, message); 0x536a9cd4 in 1.20. */
    aeCommand: adr(0x536aa148) - 0x474,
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

/** The AE message handler's first words by offset (not 2 and 5: movw / movt of the stack guard's address). */
const AE_COMMAND_WORDS: readonly (readonly [number, number])[] = [
  [0, 0xe1a0c00d], [1, 0xe92dd9f0], [3, 0xe24cb004], [4, 0xe24dd024], [6, 0xe5913000], [7, 0xe1a05001], [9, 0xe1a06000], [10, 0xe3530000],
  [13, 0xe3002826], [14, 0xe3442241], [15, 0xe1530002], [18, 0xe3002809], [19, 0xe34621c4],
];

export interface MeterLogLayout { ctx: number; code: number; frameStub: number; pressStub: number; keyStub: number; fastStub: number; commandStub: number; halfPress: number; aeCommand: number; focusGuard: number; focusState: number }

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
  expectWord(p, a.notify, 0xe5903760); // ldr r3, [r0, #0x760]
  expectWord(p, a.notify + 4, 0xe1a0c00d); // mov ip, sp
  expectWord(p, a.fastCall, branchWord(a.fastCall, a.fastPath, 14, true));
  expectWord(p, a.fastCall - 4, 0xe1a01004); // mov r1, r4 (the message)
  for (const [k, w] of AE_COMMAND_WORDS) expectWord(p, a.aeCommand + 4 * k, w);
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
  // SwitchModel::Notify's entry: the module (which 2, the switch, the event), the registers put back, the instruction the
  // branch replaced, and on.
  const keyStub = p.append((at) => assembleWords(
    `push {r0,r1,r2,r3,r12,lr}
     mov r3,r2
     mov r2,r1
     movw r0,#${ctx & 65535};movt r0,#${ctx >>> 16}
     mov r1,#2
     bl #${code}
     pop {r0,r1,r2,r3,r12,lr}
     ldr r3,[r0,#0x760]
     b #${a.notify + 4}`, at), 16);
  // The fast path's call: the module (which 3, the message), the registers put back, then the camera's function, which
  // returns to the caller.
  const fastStub = p.append((at) => assembleWords(
    `push {r0,r1,r2,r3,r12,lr}
     mov r2,r1
     movw r0,#${ctx & 65535};movt r0,#${ctx >>> 16}
     mov r1,#3
     bl #${code}
     pop {r0,r1,r2,r3,r12,lr}
     b #${a.fastPath}`, at), 16);
  // The AE message handler's entry: the module (which 4, the message), the registers put back, the instruction the
  // branch replaced, and on.
  const commandStub = p.append((at) => assembleWords(
    `push {r0,r1,r2,r3,r12,lr}
     mov r2,r1
     movw r0,#${ctx & 65535};movt r0,#${ctx >>> 16}
     mov r1,#4
     bl #${code}
     pop {r0,r1,r2,r3,r12,lr}
     mov r12,sp
     b #${a.aeCommand + 4}`, at), 16);
  p.setWord(a.aeCommand, branchWord(a.aeCommand, commandStub), 'meter log (test build): the AE interface\'s commands');
  p.setWord(a.frameCall, branchWord(a.frameCall, frameStub, 14, true), 'meter log (test build): the frame after the live view AE');
  p.setWord(a.halfPress, branchWord(a.halfPress, pressStub), 'meter log (test build): the half-press request set or cleared');
  p.setWord(a.notify, branchWord(a.notify, keyStub), 'meter log (test build): the keys');
  p.setWord(a.fastCall, branchWord(a.fastCall, fastStub, 14, true), 'meter log (test build): the fast path of a switch message');
  return { ctx, code, frameStub, pressStub, keyStub, fastStub, commandStub, halfPress: a.halfPress, aeCommand: a.aeCommand, focusGuard, focusState };
}
