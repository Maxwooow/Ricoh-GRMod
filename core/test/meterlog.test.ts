// SPDX-License-Identifier: GPL-2.0-only
/**
 * The meter log of test builds (`gr4v120/aspect/meterlog.ts`, GR IV 1.20 and 1.21): the live view's block statistics
 * written to the card, with the keys logged. Needs GRMOD_GR4_120_FIRMWARE (or testdata/private/official120.bin) and
 * GRMOD_GR4_121_FIRMWARE (or testdata/private/official121.bin); the "not offered" case testdata/private/official.bin (1.11).
 * The module and its stub are run by tools/gr4v120/meterlog/test_arm.py inside a built RTOS.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Engine, fw } from '../src';
import type { BuildOptions } from '../src';
import { METERLOG_CODE, METERLOG_CODE_LENGTH } from '../src/fw/gr4v120/aspect/meterlog-code';

const P = fileURLToPath(new URL('../testdata/private/', import.meta.url));
const file120 = process.env.GRMOD_GR4_120_FIRMWARE || P + 'official120.bin';
const file111 = P + 'official.bin';
const file121 = process.env.GRMOD_GR4_121_FIRMWARE || P + 'official121.bin';

// Per release: the hooked call and its target; the natives of the context (alloc, timer holder, tick, elapsed, file service
// holder, AE holder); the focus request state's getter; the function that sets and clears the half-press request;
// SwitchModel::Notify; the fast path's call and the fast path; the AE interface's message handler.
const releases = [
  { version: '1.20', path: file120, SITE: [0x5368b3d0, 0x536918c0], NATIVES: [0x539084bc, 0x53919d68, 0x5391ca64, 0x5391ca74, 0x537cf950, 0x536ac0b8], GETTER: 0x5324105c, HALF: 0x533aeb88, NOTIFY: 0x53272a80, FAST: [0x53183c14, 0x5325e67c], AE: 0x536a9cd4 },
  { version: '1.21', path: file121, SITE: [0x5368bd10, 0x53692200], NATIVES: [0x53909154, 0x5391aaa0, 0x5391d79c, 0x5391d7ac, 0x537d0668, 0x536ac9f8], GETTER: 0x53241664, HALF: 0x533af438, NOTIFY: 0x532732d0, FAST: [0x53183c14, 0x5325eec8], AE: 0x536aa614 },
];
const MAGIC = 0x4c4d5247, SLOT = 0x55839018, ZERO_FILL_END = 0x53000460, SETTINGS = 0x550832ac;

function rtos(file: Uint8Array): Uint8Array {
  const d = new fw.Firmware(file).decoded, s = fw.sectionsOf(d).find((x) => x.name === 'RTOS')!;
  return d.slice(s.offset, s.offset + s.size);
}
const word = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at - 0x53000000, true);
const branchTarget = (at: number, w: number) => at + 8 + (((w & 0xffffff) << 8) >> 6);
const findWord = (b: Uint8Array, v: number) => { for (let i = 0; i + 4 <= b.length; i += 4) if (word(b, 0x53000000 + i) === v) return 0x53000000 + i; return -1; };
const recordStart = (v: Uint8Array) => v.length - 16 - new DataView(v.buffer, v.byteOffset, v.byteLength).getUint32(v.length - 16, true);
const movImm = (w: number) => ((w >>> 4) & 0xf000) | (w & 0xfff);

for (const { version, path, SITE, NATIVES, GETTER, HALF, NOTIFY, FAST, AE } of releases) describe.skipIf(!existsSync(path))(`meter log ${version}`, () => {
  const raw = existsSync(path) ? new Uint8Array(readFileSync(path)) : new Uint8Array();
  const module = Uint8Array.from(Buffer.from(METERLOG_CODE, 'base64'));

  it('five words of the camera change: the call after the live view AE, the entries of the half-press function, of SwitchModel::Notify and of the AE\'s message handler, the fast path\'s call; the context, the module and the five stubs come after everything else', async () => {
    const e = await Engine.open(raw);
    const o: BuildOptions = { dateStamp: true, hdrGainMap: true };
    const plain = await e.buildFirmware([], [], [], o);
    const on = await e.buildFirmware([], [], [], { ...o, meterLog: true } as BuildOptions);
    expect(Object.values(on.checks).every((v) => v === true)).toBe(true);
    const a = rtos(new Uint8Array(raw)), p = rtos(plain.file), b = rtos(on.file);
    const [at, to] = SITE;
    const fastCall = FAST[0];
    expect(branchTarget(at, word(a, at))).toBe(to);
    expect(word(b, at) >>> 24).toBe(0xeb);
    const stub = branchTarget(at, word(b, at));
    // Against the same build without it: the official part differs in those five words (and the end of the start-up zero fill,
    // when the other additions had not moved it); what they appended is where it was, up to the record of the additions
    // at the image's end (or the padding before it), and the context, the module and the stub come after it.
    const end = recordStart(p);
    let first = end;
    for (let i = 0; i < end; i += 4) {
      const x = 0x53000000 + i;
      if (word(p, x) === word(b, x) || x === at || x === HALF || x === NOTIFY || x === fastCall || x === AE || x === ZERO_FILL_END) continue;
      expect(i).toBeGreaterThanOrEqual(a.length);
      expect(word(p, x)).toBe(0);
      first = Math.min(first, i);
    }
    for (let i = first; i < end; i += 4) expect(word(p, 0x53000000 + i)).toBe(0);
    expect(stub - 0x53000000).toBeGreaterThanOrEqual(first);
    expect(word(b, ZERO_FILL_END)).toBe(0x55839040);
    const ctx = findWord(b, MAGIC);
    expect(ctx - 0x53000000).toBeGreaterThanOrEqual(first);
    expect(word(b, ctx + 4)).toBe(SLOT);
    expect([2, 3, 4, 5, 6, 7].map((k) => word(b, ctx + 4 * k))).toEqual(NATIVES);
    // The guard word and the state are the ones the camera's own getter names.
    expect(word(b, ctx + 32)).toBe((movImm(word(a, GETTER + 8)) | (movImm(word(a, GETTER + 12)) << 16)) >>> 0);
    expect(word(b, ctx + 36)).toBe((movImm(word(a, GETTER + 0x20)) | (movImm(word(a, GETTER + 0x24)) << 16)) >>> 0);
    expect(word(b, ctx + 36) - word(b, ctx + 32)).toBe(12);
    expect(word(b, ctx + 40)).toBe(SETTINGS);
    expect(word(b, ctx + 44)).toBe(0);
    const code = ctx + 0x30;
    expect(module.length).toBe(METERLOG_CODE_LENGTH);
    expect(Buffer.from(b.slice(code - 0x53000000, code - 0x53000000 + module.length)).equals(Buffer.from(module))).toBe(true);
    expect(word(a, at) !== word(b, at) && word(a, HALF) !== word(b, HALF) && word(a, NOTIFY) !== word(b, NOTIFY) && word(a, fastCall) !== word(b, fastCall) && word(a, AE) !== word(b, AE)).toBe(true);
    // The frame stub: the camera's call first, then the module with the context, which 0 and [r4 + 0x34].
    expect(word(b, stub)).toBe(0xe92d4010); // push {r4, lr}
    expect(branchTarget(stub + 4, word(b, stub + 4))).toBe(to);
    expect((movImm(word(b, stub + 8)) | (movImm(word(b, stub + 12)) << 16)) >>> 0).toBe(ctx);
    expect(word(b, stub + 16)).toBe(0xe3a01000); // mov r1, #0
    expect(word(b, stub + 20)).toBe(0xe5942034); // ldr r2, [r4, #0x34]
    expect(branchTarget(stub + 24, word(b, stub + 24))).toBe(code);
    expect(word(b, stub + 28)).toBe(0xe8bd8010); // pop {r4, pc}
    // The half-press function: its first word (mov ip, sp) is a branch to the second stub, which calls the module with
    // the context, which 1, on and the state, puts every register back, runs that word and goes on at the second.
    expect(word(a, HALF)).toBe(0xe1a0c00d);
    expect(word(b, HALF) >>> 24).toBe(0xea);
    const press = branchTarget(HALF, word(b, HALF));
    expect(press).toBeGreaterThan(stub);
    expect(word(b, press)).toBe(0xe92d500f); // push {r0-r3, ip, lr}
    expect(word(b, press + 4)).toBe(0xe1a02001); // mov r2, r1
    expect(word(b, press + 8)).toBe(0xe1a03000); // mov r3, r0
    expect((movImm(word(b, press + 12)) | (movImm(word(b, press + 16)) << 16)) >>> 0).toBe(ctx);
    expect(word(b, press + 20)).toBe(0xe3a01001); // mov r1, #1
    expect(branchTarget(press + 24, word(b, press + 24))).toBe(code);
    expect(word(b, press + 28)).toBe(0xe8bd500f); // pop {r0-r3, ip, lr}
    expect(word(b, press + 32)).toBe(0xe1a0c00d); // mov ip, sp
    expect(word(b, press + 36) >>> 24).toBe(0xea);
    expect(branchTarget(press + 36, word(b, press + 36))).toBe(HALF + 4);
    // SwitchModel::Notify: its first word (ldr r3, [r0, #0x760]) is a branch to the third stub: the module with the
    // context, which 2, the switch and the event; the registers back, that word, and on at the second.
    expect(word(a, NOTIFY)).toBe(0xe5903760);
    const key = branchTarget(NOTIFY, word(b, NOTIFY));
    expect(word(b, NOTIFY) >>> 24).toBe(0xea);
    expect(key).toBeGreaterThan(press);
    expect([0, 4, 8].map((o) => word(b, key + o))).toEqual([0xe92d500f, 0xe1a03002, 0xe1a02001]); // push; mov r3, r2; mov r2, r1
    expect((movImm(word(b, key + 12)) | (movImm(word(b, key + 16)) << 16)) >>> 0).toBe(ctx);
    expect(word(b, key + 20)).toBe(0xe3a01002); // mov r1, #2
    expect(branchTarget(key + 24, word(b, key + 24))).toBe(code);
    expect([28, 32].map((o) => word(b, key + o))).toEqual([0xe8bd500f, 0xe5903760]); // pop; ldr r3, [r0, #0x760]
    expect(word(b, key + 36) >>> 24).toBe(0xea);
    expect(branchTarget(key + 36, word(b, key + 36))).toBe(NOTIFY + 4);
    // The fast path's call goes to the fourth stub: the module with the context, which 3 and the message; the
    // registers back, then the camera's function by a branch (it returns to the caller).
    const fastPath = branchTarget(fastCall, word(a, fastCall));
    expect(fastPath).toBe(FAST[1]);
    expect(word(b, fastCall) >>> 24).toBe(0xeb);
    const fast = branchTarget(fastCall, word(b, fastCall));
    expect(fast).toBeGreaterThan(key);
    expect([0, 4].map((o) => word(b, fast + o))).toEqual([0xe92d500f, 0xe1a02001]); // push; mov r2, r1
    expect((movImm(word(b, fast + 8)) | (movImm(word(b, fast + 12)) << 16)) >>> 0).toBe(ctx);
    expect(word(b, fast + 16)).toBe(0xe3a01003); // mov r1, #3
    expect(branchTarget(fast + 20, word(b, fast + 20))).toBe(code);
    expect(word(b, fast + 24)).toBe(0xe8bd500f);
    expect(word(b, fast + 28) >>> 24).toBe(0xea);
    expect(branchTarget(fast + 28, word(b, fast + 28))).toBe(fastPath);
    // The AE interface's message handler (a virtual function: its address is in a table of the image): its first word
    // (mov ip, sp) is a branch to the fifth stub: the module with the context, which 4 and the message; the registers
    // back, that word, and on at the second.
    expect(word(a, AE)).toBe(0xe1a0c00d);
    expect(findWord(a, AE)).toBeGreaterThan(0);
    expect(word(b, AE) >>> 24).toBe(0xea);
    const command = branchTarget(AE, word(b, AE));
    expect(command).toBeGreaterThan(press);
    expect([0, 4].map((o) => word(b, command + o))).toEqual([0xe92d500f, 0xe1a02001]); // push; mov r2, r1
    expect((movImm(word(b, command + 8)) | (movImm(word(b, command + 12)) << 16)) >>> 0).toBe(ctx);
    expect(word(b, command + 16)).toBe(0xe3a01004); // mov r1, #4
    expect(branchTarget(command + 20, word(b, command + 20))).toBe(code);
    expect([24, 28].map((o) => word(b, command + o))).toEqual([0xe8bd500f, 0xe1a0c00d]); // pop; mov ip, sp
    expect(word(b, command + 32) >>> 24).toBe(0xea);
    expect(branchTarget(command + 32, word(b, command + 32))).toBe(AE + 4);
  }, 120000);

  it('not together with flash TTL (the same call) or sensor shift (the same hooks of the keys)', async () => {
    const e = await Engine.open(raw);
    await expect(e.buildFirmware([], [], [], { flashTtl: true, meterLog: true } as BuildOptions)).rejects.toThrow(/meter log/);
    await expect(e.buildFirmware([], [], [], { sensorShift: true, meterLog: true } as BuildOptions)).rejects.toThrow(/meter log/);
  }, 120000);
});

describe.skipIf(!existsSync(file111))('meter log, GR IV 1.11', () => {
  it('is not built there', async () => {
    const e = await Engine.open(new Uint8Array(readFileSync(file111)));
    await expect(e.buildFirmware([], [], [], { dateStamp: true, meterLog: true } as BuildOptions)).rejects.toThrow(/meter log/);
  }, 120000);
});
