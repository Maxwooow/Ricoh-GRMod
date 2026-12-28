// SPDX-License-Identifier: GPL-2.0-only
/**
 * Test builds only (`TestOptions.meterLog`; GR IV 1.20 and 1.21): the live view's block statistics written to the card at
 * a half-press (tools/gr4v120/meterlog: README.md, meterlog.c). Step 1 of a metering display: the records are for working
 * out its zero point, the lens' fall-off and the mapping of blocks onto the picture. Nothing of the camera's behaviour is
 * changed.
 *
 * One hook: 0x5368b3d0 `bl 0x536918c0`, after the per-frame live view AE the module gets the live view exposure object.
 * That is the call flash TTL's frame hook takes (`flttl.ts`), so the two cannot be in one build. The state pointer is in
 * flash TTL's RAM word (FLTTL_SLOT, the second word of the HDR test counters).
 *
 * The half-press is read where the shooting screen reads it for its focus frames: byte 8 of the focus request state
 * (`afdist.ts`). Its getter (0x5324105C) builds the state at its first call, so the module does not call it: the guard
 * word and the state's address are taken from the getter's own instructions here, and the module reads the byte only
 * when the guard says the state exists.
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

export interface MeterLogLayout { ctx: number; code: number; frameStub: number; focusGuard: number; focusState: number }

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
  extendZeroFill(p);
  const module = meterLogModule();
  const ctx = p.append(u32le([METERLOG_MAGIC, flashTtlSlot(), a.alloc, a.timerHolder, a.tick, a.elapsed, a.fileService, a.aeHolder, focusGuard, focusState, a.settings, 0]), 16);
  const code = p.append(module, 16);
  const frameStub = p.append((at) => assembleWords(
    `push {r4,lr}
     bl #${a.frameAe}
     movw r0,#${ctx & 65535};movt r0,#${ctx >>> 16}
     ldr r1,[r4,#0x34]
     bl #${code}
     pop {r4,pc}`, at), 16);
  p.setWord(a.frameCall, (0xeb000000 | (((frameStub - (a.frameCall + 8)) >> 2) & 0xffffff)) >>> 0, 'meter log (test build): the frame after the live view AE');
  return { ctx, code, frameStub, focusGuard, focusState };
}
