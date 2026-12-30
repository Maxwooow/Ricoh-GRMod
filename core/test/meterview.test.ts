// SPDX-License-Identifier: GPL-2.0-only
/**
 * The meter view of test builds (`gr4v120/aspect/meterview.ts`, GR IV 1.20 and 1.21): the zone metering display's first
 * version. Needs GRMOD_GR4_120_FIRMWARE (or testdata/private/official120.bin) and GRMOD_GR4_121_FIRMWARE (or
 * testdata/private/official121.bin); the "not offered" case testdata/private/official.bin (1.11).
 * The module and its stubs are run by tools/gr4v120/meter/test_view.py inside a built RTOS.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Engine, fw } from '../src';
import type { BuildOptions } from '../src';
import { METERVIEW_CODE, METERVIEW_CODE_LENGTH, METERVIEW_ENTRY } from '../src/fw/gr4v120/aspect/meterview-code';

const P = fileURLToPath(new URL('../testdata/private/', import.meta.url));
const file120 = process.env.GRMOD_GR4_120_FIRMWARE || P + 'official120.bin';
const file111 = P + 'official.bin';
const file121 = process.env.GRMOD_GR4_121_FIRMWARE || P + 'official121.bin';

// Per release: the hooked call and its target; SwitchModel::Notify; the layer render; the natives of the context the meter
// log's test already names (alloc, AE holder, file service holder, timer holder, tick); the message task's fast-path call
// (the task's start is 0x84 before it).
const releases = [
  { version: '1.20', path: file120, SITE: [0x5368b3d0, 0x536918c0], NOTIFY: 0x53272a80, RENDER: 0x535910ac, KNOWN: [0x539084bc, 0x536ac0b8, 0x537cf950, 0x53919d68, 0x5391ca64], FAST: 0x53183c14, FIXED: [0x532406a4, 0x53240818, 0x5325e2d8, 0x535acccc, 0x53ecee00, 0x5325e4b8] },
  { version: '1.21', path: file121, SITE: [0x5368bd10, 0x53692200], NOTIFY: 0x532732d0, RENDER: 0, KNOWN: [0x53909154, 0x536ac9f8, 0x537d0668, 0x5391aaa0, 0x5391d79c], FAST: 0x53183c14, FIXED: null },
];
const MAGIC = 0x564d5247, SLOT = 0x55839018, COLOURS = [0xb3ffffff, 0x72ffffff, 0x8d000000, 0xfdffffff, 0xfd000000, 0x7e606060], SETTINGS = 0x550832ac + 0x78a;

function rtos(file: Uint8Array): Uint8Array {
  const d = new fw.Firmware(file).decoded, s = fw.sectionsOf(d).find((x) => x.name === 'RTOS')!;
  return d.slice(s.offset, s.offset + s.size);
}
const word = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at - 0x53000000, true);
const branchTarget = (at: number, w: number) => at + 8 + (((w & 0xffffff) << 8) >> 6);
const findWord = (b: Uint8Array, v: number) => { for (let i = 0; i + 4 <= b.length; i += 4) if (word(b, 0x53000000 + i) === v) return 0x53000000 + i; return -1; };
const movImm = (w: number) => ((w >>> 4) & 0xf000) | (w & 0xfff);
const loaded = (b: Uint8Array, at: number) => (movImm(word(b, at)) | (movImm(word(b, at + 4)) << 16)) >>> 0;

for (const { version, path, SITE, NOTIFY, RENDER, KNOWN, FAST, FIXED } of releases) describe.skipIf(!existsSync(path))(`meter view ${version}`, () => {
  const raw = existsSync(path) ? new Uint8Array(readFileSync(path)) : new Uint8Array();
  const module = Uint8Array.from(Buffer.from(METERVIEW_CODE, 'base64'));

  it('six words of the camera change: the call after the live view AE, the entry of SwitchModel::Notify, the two ends of the layer render, the hand-over of a release message, the entry of the JPEG step; the context names the camera\'s own functions; the posted message\'s object leads to the module', async () => {
    const e = await Engine.open(raw);
    const on = await e.buildFirmware([], [], [], { meterView: true } as BuildOptions);
    expect(Object.values(on.checks).every((v) => v === true)).toBe(true);
    const a = rtos(new Uint8Array(raw)), b = rtos(on.file);
    const ctx = findWord(b, MAGIC);
    expect(ctx - 0x53000000).toBeGreaterThanOrEqual(a.length);
    const [, slot, alloc, aeHolder, system, appOf, post, invalidate, gridVtable, object, fileHolder, timerHolder, tick, current] = Array.from({ length: 14 }, (_, k) => word(b, ctx + 4 * k));
    expect(slot).toBe(SLOT);
    expect([alloc, aeHolder, fileHolder, timerHolder, tick]).toEqual(KNOWN);
    if (FIXED) expect([system, appOf, post, invalidate, gridVtable, current]).toEqual(FIXED);
    expect([14, 15, 16, 17, 18, 19].map((k) => word(b, ctx + 4 * k))).toEqual(COLOURS);
    expect(word(b, ctx + 80)).toBe(SETTINGS);
    // The data cache's three functions, as the date imprint uses them: the object's getter, "bring in", "write out".
    const [cache, cacheIn, cacheOut] = [21, 22, 23].map((k) => word(b, ctx + 4 * k));
    if (version === '1.20') expect([cache, cacheIn, cacheOut]).toEqual([0x53918010, 0x539180a0, 0x5391808c]);
    expect((word(a, cache) & 0xfff0f000) >>> 0).toBe(0xe3000000); // movw r0, the cache object
    expect([word(a, cacheIn), word(a, cacheOut)]).toEqual([0xe1a0c00d, 0xe1a00001]);
    expect(cacheIn - cacheOut).toBe(0x14);
    // The camera's own message task gets the application and posts 0x17D the way the module does.
    const task = FAST - 0x84;
    expect(branchTarget(task + 0x10, word(a, task + 0x10))).toBe(system);
    expect(branchTarget(task + 0x14, word(a, task + 0x14))).toBe(appOf);
    expect(word(a, task + 0x30)).toBe(0xe300117d); // movw r1, #0x17d
    expect(branchTarget(task + 0x38, word(a, task + 0x38))).toBe(post);
    expect(word(a, invalidate)).toBe(0xe5d030a0); // ldrb r3, [r0, #0xa0]
    // The current controller's getter is the function the dispatcher calls for a message that is not 0x17D (its `bl` at + 0x20).
    expect(branchTarget(post + 0x204 + 0x20, word(a, post + 0x204 + 0x20))).toBe(current);
    // The grid view's vtable: its Draw (slot 19) is a function of the image.
    expect(word(a, word(a, gridVtable + 19 * 4))).toBe(0xe1a0c00d); // mov ip, sp
    // The module, and the object: a word pointing at the next, which holds the callback stub.
    const code = ctx + 0x60, entry = code + METERVIEW_ENTRY;
    expect(module.length).toBe(METERVIEW_CODE_LENGTH);
    expect(Buffer.from(b.slice(code - 0x53000000, code - 0x53000000 + module.length)).equals(Buffer.from(module))).toBe(true);
    expect(object).toBe(ctx - 16);
    expect(word(b, object)).toBe(object + 4);
    const back = word(b, object + 4);
    expect(word(b, back)).toBe(0xe92d4010); // push {r4, lr}
    expect(loaded(b, back + 4)).toBe(ctx);
    expect(word(b, back + 12)).toBe(0xe3a01003); // mov r1, #3
    expect(branchTarget(back + 16, word(b, back + 16))).toBe(entry);
    expect([20, 24].map((o) => word(b, back + o))).toEqual([0xe3a00001, 0xe8bd8010]); // mov r0, #1; pop {r4, pc}
    // The frame stub: the camera's call first, then the module with the context, which 0 and [r4 + 0x34].
    const [at, to] = SITE;
    expect(branchTarget(at, word(a, at))).toBe(to);
    expect(word(b, at) >>> 24).toBe(0xeb);
    const stub = branchTarget(at, word(b, at));
    expect(word(b, stub)).toBe(0xe92d4010);
    expect(branchTarget(stub + 4, word(b, stub + 4))).toBe(to);
    expect(loaded(b, stub + 8)).toBe(ctx);
    expect([16, 20].map((o) => word(b, stub + o))).toEqual([0xe3a01000, 0xe5942034]); // mov r1, #0; ldr r2, [r4, #0x34]
    expect(branchTarget(stub + 24, word(b, stub + 24))).toBe(entry);
    expect(word(b, stub + 28)).toBe(0xe8bd8010);
    // SwitchModel::Notify: its first word is a branch to the key stub: the module with the context, which 1, the switch
    // and the event; the registers back, that word, and on at the second.
    expect(word(a, NOTIFY)).toBe(0xe5903760);
    expect(word(b, NOTIFY) >>> 24).toBe(0xea);
    const key = branchTarget(NOTIFY, word(b, NOTIFY));
    expect([0, 4, 8].map((o) => word(b, key + o))).toEqual([0xe92d500f, 0xe1a03002, 0xe1a02001]); // push {r0-r3, ip, lr}; mov r3, r2; mov r2, r1
    expect(loaded(b, key + 12)).toBe(ctx);
    expect(word(b, key + 20)).toBe(0xe3a01001); // mov r1, #1
    expect(branchTarget(key + 24, word(b, key + 24))).toBe(entry);
    // The module's answer 1: back to Notify's caller (a full press kept from the camera); else the replaced word, and on.
    expect([28, 32, 36, 40].map((o) => word(b, key + o))).toEqual([0xe3500000, 0xe8bd500f, 0x112fff1e, 0xe5903760]); // cmp r0, #0; pop; bxne lr; ldr r3, [r0, #0x760]
    expect(branchTarget(key + 44, word(b, key + 44))).toBe(NOTIFY + 4);
    // The message task's hand-over of a release message (messages whose top byte is 0x21): the module first (which 4,
    // the message); its answer 1: the camera's function is not called.
    expect([word(a, FAST - 0x14), word(a, FAST - 0x10), word(a, FAST - 4)]).toEqual([0xe5d43003, 0xe3530021, 0xe1a01004]);
    expect(word(a, FAST) >>> 24).toBe(0xeb);
    const handler = branchTarget(FAST, word(a, FAST));
    if (version === '1.20') expect(handler).toBe(0x5325e67c);
    expect(word(b, FAST) >>> 24).toBe(0xeb);
    const fast = branchTarget(FAST, word(b, FAST));
    expect(fast).toBeGreaterThan(ctx);
    expect([0, 4].map((o) => word(b, fast + o))).toEqual([0xe92d4013, 0xe1a02001]); // push {r0, r1, r4, lr}; mov r2, r1
    expect(loaded(b, fast + 8)).toBe(ctx);
    expect(word(b, fast + 16)).toBe(0xe3a01004); // mov r1, #4
    expect(branchTarget(fast + 20, word(b, fast + 20))).toBe(entry);
    expect([24, 28, 32].map((o) => word(b, fast + o))).toEqual([0xe3500000, 0xe8bd4013, 0x112fff1e]); // cmp r0, #0; pop; bxne lr
    expect(word(b, fast + 36) >>> 24).toBe(0xea);
    expect(branchTarget(fast + 36, word(b, fast + 36))).toBe(handler);
    // The JPEG step's entry: the module (which 5, the configuration), the registers back, the camera's first word, and on.
    let jpeg = 0;
    for (let x = 0x53000000; x < 0x53000000 + a.length; x += 4) if (word(a, x) === 0xe1a0c00d && word(b, x) >>> 24 === 0xea && branchTarget(x, word(b, x)) > ctx && word(b, branchTarget(x, word(b, x)) + 4) === 0xe5912008) { expect(jpeg).toBe(0); jpeg = x; }
    if (version === '1.20') expect(jpeg).toBe(0x53727e10);
    expect([word(a, jpeg + 4), word(a, jpeg + 0x18)]).toEqual([0xe92ddff0, 0xe5914008]); // push {r4-r12, lr, pc}; ldr r4, [r1, #8]
    const drawIn = branchTarget(jpeg, word(b, jpeg));
    expect([0, 4].map((o) => word(b, drawIn + o))).toEqual([0xe92d500f, 0xe5912008]); // push {r0-r3, ip, lr}; ldr r2, [r1, #8]
    expect(loaded(b, drawIn + 8)).toBe(ctx);
    expect(word(b, drawIn + 16)).toBe(0xe3a01005); // mov r1, #5
    expect(branchTarget(drawIn + 20, word(b, drawIn + 20))).toBe(entry);
    expect([24, 28].map((o) => word(b, drawIn + o))).toEqual([0xe8bd500f, 0xe1a0c00d]); // pop; mov ip, sp
    expect(branchTarget(drawIn + 32, word(b, drawIn + 32))).toBe(jpeg + 4);
    // The layer render's two ends (both a branch to its common end) go to one stub: the module with the context, which 2
    // and the root (r4); the registers back, and on to the end. The render is found from the build's own two words.
    const ends: number[] = [];
    for (let x = 0x53000000; x < 0x53000000 + a.length; x += 4) if (word(a, x) !== word(b, x) && x !== at && x !== NOTIFY && x !== jpeg && word(b, x) >>> 24 === 0xea && word(b, branchTarget(x, word(b, x))) === 0xe92d500f && word(b, branchTarget(x, word(b, x)) + 4) === 0xe1a02004) ends.push(x);
    expect(ends.length).toBe(2);
    expect(ends[1] - ends[0]).toBe(0x20);
    const render = ends[0] - 0xd8;
    if (RENDER) expect(render).toBe(RENDER);
    expect(word(a, render)).toBe(0xe1a0c00d);
    expect(ends.map((x) => branchTarget(x, word(a, x)))).toEqual([render + 0x60, render + 0x60]);
    const drawn = branchTarget(ends[0], word(b, ends[0]));
    expect(branchTarget(ends[1], word(b, ends[1]))).toBe(drawn);
    expect([0, 4].map((o) => word(b, drawn + o))).toEqual([0xe92d500f, 0xe1a02004]); // push; mov r2, r4
    expect(loaded(b, drawn + 8)).toBe(ctx);
    expect(word(b, drawn + 16)).toBe(0xe3a01002); // mov r1, #2
    expect(branchTarget(drawn + 20, word(b, drawn + 20))).toBe(entry);
    expect(word(b, drawn + 24)).toBe(0xe8bd500f);
    expect(branchTarget(drawn + 28, word(b, drawn + 28))).toBe(render + 0x60);
    // Nothing else of the camera's code differs but the start-up zero fill's end.
    let other = 0;
    for (let x = 0x53000000; x < 0x53000000 + a.length; x += 4) if (word(a, x) !== word(b, x) && x !== at && x !== NOTIFY && x !== FAST && x !== jpeg && !ends.includes(x)) other++;
    const plain = rtos((await e.buildFirmware([], [], [], { dateStamp: true } as BuildOptions)).file), stamped = rtos((await e.buildFirmware([], [], [], { dateStamp: true, meterView: true } as BuildOptions)).file);
    let extra = 0;
    for (let x = 0x53000000; x < 0x53000000 + a.length; x += 4) if (word(plain, x) !== word(stamped, x)) extra++;
    // With the date imprint in the build, the JPEG step goes to this stub first and from it to the date imprint's.
    expect(word(plain, jpeg) >>> 24).toBe(0xea);
    const both = branchTarget(jpeg, word(stamped, jpeg));
    expect([word(stamped, both), word(stamped, both + 4), word(stamped, both + 24)]).toEqual([0xe92d500f, 0xe5912008, 0xe8bd500f]);
    expect(word(stamped, both + 28) >>> 24).toBe(0xea);
    const dateStub = branchTarget(both + 28, word(stamped, both + 28));
    expect(dateStub).toBeLessThan(both);
    expect([0, 4, 20, 24].map((o) => word(stamped, dateStub + o))).toEqual([0xe92d500f, 0xe5911008, 0xe8bd500f, 0xe1a0c00d]); // push; ldr r1, [r1, #8]; ..; pop; mov ip, sp
    expect(branchTarget(dateStub + 28, word(stamped, dateStub + 28))).toBe(jpeg + 4);
    expect(extra).toBeLessThanOrEqual(190); // the four hooks, and the camera menu's: the list and submenu tables' addresses, the two SetCurrentMenu entries, the controller factory, the still menu's table, the text and icon bounds
    expect(other).toBeLessThan(200); // the guard's own changes (a build without options has them too)
  }, 240000);

  it('not together with the meter log, flash TTL (the same call), sensor shift (the same hook of the keys) or the live-view shade (the same ends of the render)', async () => {
    const e = await Engine.open(raw);
    await expect(e.buildFirmware([], [], [], { meterLog: true, meterView: true } as BuildOptions)).rejects.toThrow(/meter view/);
    await expect(e.buildFirmware([], [], [], { flashTtl: true, meterView: true } as BuildOptions)).rejects.toThrow(/meter view/);
    await expect(e.buildFirmware([], [], [], { sensorShift: true, meterView: true } as BuildOptions)).rejects.toThrow(/meter view/);
  }, 120000);
});

describe.skipIf(!existsSync(file111))('meter view, GR IV 1.11', () => {
  it('is not built there', async () => {
    const e = await Engine.open(new Uint8Array(readFileSync(file111)));
    await expect(e.buildFirmware([], [], [], { dateStamp: true, meterView: true } as BuildOptions)).rejects.toThrow(/meter view/);
  }, 120000);
});
