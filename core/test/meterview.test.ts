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
import { testRatios } from './fw-helpers/test-firmware';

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
const MAGIC = 0x564d5247, SLOT = 0x55839284, COLOURS = [0xb3ffffff, 0x72ffffff, 0x8d000000, 0xfdffffff, 0xfd000000, 0x7e606060], SETTINGS = 0x550832ac + 0x78a;

function rtos(file: Uint8Array): Uint8Array {
  const d = new fw.Firmware(file).decoded, s = fw.sectionsOf(d).find((x) => x.name === 'RTOS')!;
  return d.slice(s.offset, s.offset + s.size);
}
const word = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at - 0x53000000, true);
const branchTarget = (at: number, w: number) => at + 8 + (((w & 0xffffff) << 8) >> 6);
const findWord = (b: Uint8Array, v: number) => { for (let i = 0; i + 4 <= b.length; i += 4) if (word(b, 0x53000000 + i) === v) return 0x53000000 + i; return -1; };
const movImm = (w: number) => ((w >>> 4) & 0xf000) | (w & 0xfff);
const loaded = (b: Uint8Array, at: number) => (movImm(word(b, at)) | (movImm(word(b, at + 4)) << 16)) >>> 0;

/** The addresses of the words that differ between two images of one length. */
function diffWords(a: Uint8Array, b: Uint8Array): number[] {
  const out: number[] = [];
  if (a.length !== b.length) return [-1];
  for (let i = 0; i + 4 <= a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) out.push(0x53000000 + i);
  return out;
}

for (const { version, path, SITE, NOTIFY, RENDER, KNOWN, FAST, FIXED } of releases) describe.skipIf(!existsSync(path))(`meter view ${version}`, () => {
  const raw = existsSync(path) ? new Uint8Array(readFileSync(path)) : new Uint8Array();
  const module = Uint8Array.from(Buffer.from(METERVIEW_CODE, 'base64'));

  it('five words of the camera change: the call after the live view AE, the entry of SwitchModel::Notify, the two ends of the layer render, the entry of the JPEG step; the context names the camera\'s own functions; the posted message\'s object leads to the module', async () => {
    const e = await Engine.open(raw);
    const on = await e.buildFirmware([], [], [], { meterView: true } as BuildOptions);
    expect(Object.values(on.checks).every((v) => v === true)).toBe(true);
    const a = rtos(new Uint8Array(raw)), b = rtos(on.file);
    const ctx = findWord(b, MAGIC);
    expect(ctx - 0x53000000).toBeGreaterThanOrEqual(a.length);
    const [, slot, alloc, aeHolder, system, appOf, post, invalidate, gridVtable, object, fileHolder, timerHolder, tick, current] = Array.from({ length: 14 }, (_, k) => word(b, ctx + 4 * k));
    expect(slot).toBe(SLOT);
    // The state file of the test builds (`meterViewDump`) is not in a build of the app: no file service in the context, nothing written to the card.
    expect([alloc, aeHolder, fileHolder, timerHolder, tick]).toEqual(KNOWN.map((v, k) => (k === 2 ? 0 : v)));
    const dump = rtos((await e.buildFirmware([], [], [], { meterView: true, meterViewDump: true } as BuildOptions)).file);
    expect(findWord(dump, MAGIC)).toBe(ctx);
    expect(word(dump, ctx + 4 * 10)).toBe(KNOWN[2]);
    // Nothing else differs but the checksum of the image's own record (its last word).
    expect(diffWords(b, dump)).toEqual([ctx + 4 * 10, 0x53000000 + b.length - 4]);
    // The app reads it back from the file, like every other addition.
    expect(e.info.features.meterView).toBe(true);
    expect(await e.inspect(on.file)).toMatchObject({ kind: 'modified', verified: true, meterView: true });
    expect((await e.inspect(new Uint8Array(raw))).meterView).toBeUndefined();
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
    expect([28, 32].map((o) => word(b, key + o))).toEqual([0xe8bd500f, 0xe5903760]);
    expect(branchTarget(key + 36, word(b, key + 36))).toBe(NOTIFY + 4);
    // The message task's hand-over of a release message (test firmware 178 took it) is the camera's own again.
    expect(word(b, FAST)).toBe(word(a, FAST));
    // The JPEG step's entry: the module (which 4, the configuration), the registers back, the camera's first word, and on.
    let jpeg = 0;
    for (let x = 0x53000000; x < 0x53000000 + a.length; x += 4) if (word(a, x) === 0xe1a0c00d && word(b, x) >>> 24 === 0xea && branchTarget(x, word(b, x)) > ctx && word(b, branchTarget(x, word(b, x)) + 4) === 0xe5912008) { expect(jpeg).toBe(0); jpeg = x; }
    if (version === '1.20') expect(jpeg).toBe(0x53727e10);
    expect([word(a, jpeg + 4), word(a, jpeg + 0x18)]).toEqual([0xe92ddff0, 0xe5914008]); // push {r4-r12, lr, pc}; ldr r4, [r1, #8]
    const drawIn = branchTarget(jpeg, word(b, jpeg));
    expect([0, 4].map((o) => word(b, drawIn + o))).toEqual([0xe92d500f, 0xe5912008]); // push {r0-r3, ip, lr}; ldr r2, [r1, #8]
    expect(loaded(b, drawIn + 8)).toBe(ctx);
    expect(word(b, drawIn + 16)).toBe(0xe3a01004); // mov r1, #4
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
    for (let x = 0x53000000; x < 0x53000000 + a.length; x += 4) if (word(a, x) !== word(b, x) && x !== at && x !== NOTIFY && x !== jpeg && !ends.includes(x)) other++;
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
    expect(extra).toBeLessThanOrEqual(192); // the four hooks, and the camera menu's: the list and submenu tables' addresses, the two SetCurrentMenu entries, the controller factory, the still menu's table, the text and icon bounds
    expect(other).toBeLessThan(200); // the guard's own changes (a build without options has them too)
  }, 240000);

  it('the state word is its own, before the heap: the heap starts at 0x55839300 and the start-up zero fill reaches it', async () => {
    const e = await Engine.open(raw);
    const a = rtos(new Uint8Array(raw)), b = rtos((await e.buildFirmware([], [], [], { meterView: true } as BuildOptions)).file);
    let heap = 0; // movw r3, #0x9080 (the heap's first block), then movt r3, #0x5583: once in the image
    for (let x = 0x53000000; x < 0x53000000 + a.length - 4; x += 4) if (word(a, x) === 0xe3093080 && word(a, x + 4) === 0xe3453583) { expect(heap).toBe(0); heap = x; }
    expect(heap).not.toBe(0);
    expect([word(b, heap), word(b, heap + 4)]).toEqual([0xe3093300, 0xe3453583]);
    expect([word(a, 0x53000460), word(b, 0x53000460)]).toEqual([0x55839014, 0x55839300]);
  }, 120000);

  it('with flash TTL, sensor shift and the live-view shade in one build: each of their places is gone through, not taken', async () => {
    const e = await Engine.open(raw);
    const a = rtos(new Uint8Array(raw));
    // Flash TTL: the frame call is this stub's, which calls flash TTL's stub, which calls the camera's function.
    const ttl = rtos((await e.buildFirmware([], [], [], { flashTtl: true } as BuildOptions)).file), both = rtos((await e.buildFirmware([], [], [], { flashTtl: true, meterView: true } as BuildOptions)).file);
    const [at, to] = SITE;
    const ttlStub = branchTarget(at, word(ttl, at));
    expect(branchTarget(ttlStub + 4, word(ttl, ttlStub + 4))).toBe(to);
    const mine = branchTarget(at, word(both, at));
    expect(word(both, mine)).toBe(0xe92d4010);
    const next = branchTarget(mine + 4, word(both, mine + 4));
    expect([word(both, next), branchTarget(next + 4, word(both, next + 4))]).toEqual([0xe92d4010, to]);
    expect(word(both, mine + 16)).toBe(0xe3a01000); // mov r1, #0: this module's frame entry
    // Sensor shift: Notify's entry is this stub's, which goes on to sensor shift's stub (that one does the camera's first word).
    const shift = rtos((await e.buildFirmware([], [], [], { sensorShift: true } as BuildOptions)).file), withShift = rtos((await e.buildFirmware([], [], [], { sensorShift: true, meterView: true } as BuildOptions)).file);
    const shiftKey = branchTarget(NOTIFY, word(shift, NOTIFY));
    const key = branchTarget(NOTIFY, word(withShift, NOTIFY));
    expect(key).not.toBe(shiftKey);
    expect([word(withShift, key), word(withShift, key + 28)]).toEqual([0xe92d500f, 0xe8bd500f]);
    const on = branchTarget(key + 32, word(withShift, key + 32));
    expect(word(withShift, key + 32) >>> 24).toBe(0xea);
    expect([word(withShift, on), word(withShift, on + 4)]).toEqual([word(shift, shiftKey), word(shift, shiftKey + 4)]); // sensor shift's stub, as without the display
    let last = -1;
    for (let k = 1; k < 16; k++) if (word(withShift, on + 4 * k) >>> 24 === 0xea && branchTarget(on + 4 * k, word(withShift, on + 4 * k)) === NOTIFY + 4) last = k;
    expect(last).toBeGreaterThan(0);
    expect(word(withShift, on + 4 * (last - 1))).toBe(0xe5903760); // ldr r3, [r0, #0x760]
    expect(word(a, NOTIFY)).toBe(0xe5903760);
  }, 240000);

  it('the live-view shade notes its bands for the display (the zones go over a matte that is not black): six RAM words after the state pointer\'s, cleared first; a shade without the display notes nothing', async () => {
    const e = await Engine.open(raw);
    const ratios = testRatios(e);
    const shade = rtos((await e.buildFirmware([], ratios, [], { ratioShade: true } as BuildOptions)).file), both = rtos((await e.buildFirmware([], ratios, [], { ratioShade: true, meterView: true } as BuildOptions)).file);
    const BANDS = SLOT + 4, lo = BANDS & 0xffff, hi = BANDS >>> 16;
    const movw = (rd: number, v: number) => (0xe3000000 | ((v & 0xf000) << 4) | (rd << 12) | (v & 0xfff)) >>> 0, movt = (rd: number, v: number) => (0xe3400000 | ((v & 0xf000) << 4) | (rd << 12) | (v & 0xfff)) >>> 0;
    const find = (b: Uint8Array, words: number[]): number => { for (let x = 0x53000000; x + 4 * words.length <= 0x53000000 + b.length; x += 4) if (words.every((w, k) => word(b, x + 4 * k) === w)) return x; return -1; };
    // on entry: mov r2, #0; str r2, [r1]. With the bands known: their ARGB ([sp, #4]), r6 top, r10 height, r7 left, r11 width, r5 the surface.
    const cleared = find(both, [movw(1, lo), movt(1, hi), 0xe3a02000, 0xe5812000]);
    const noted = find(both, [movw(0, lo), movt(0, hi), 0xe59d1004, 0xe5801000, 0xe5806004, 0xe580a008, 0xe580700c, 0xe580b010, 0xe5805014]);
    expect(cleared).toBeGreaterThan(0x53000000);
    expect(noted).toBeGreaterThan(cleared);
    expect(noted - cleared).toBeLessThan(0x200);
    expect(word(both, cleared - 4)).toBe(0xe1a04000); // mov r4, r0: the pass's third instruction (the root)
    for (const rd of [0, 1]) expect(find(shade, [movw(rd, lo), movt(rd, hi)])).toBe(-1);
    // the six words are before the heap and inside the start-up zero fill
    expect(BANDS + 24).toBeLessThanOrEqual(0x55839300);
  }, 240000);

  it('not together with an interface theme: one or the other', async () => {
    const e = await Engine.open(raw);
    await expect(e.buildFirmware([], [], [], { theme: 'modern', meterView: true } as BuildOptions)).rejects.toThrow(/interface theme/);
    expect((await e.buildFirmware([], [], [], { theme: 'original', meterView: true } as BuildOptions)).file.length).toBeGreaterThan(1e6);
  }, 120000);

  it('not together with the meter log (the same call and no chain between test tools)', async () => {
    const e = await Engine.open(raw);
    await expect(e.buildFirmware([], [], [], { meterLog: true, meterView: true } as BuildOptions)).rejects.toThrow(/zone metering display/);
  }, 120000);
});

describe.skipIf(!existsSync(file111))('meter view, GR IV 1.11', () => {
  it('is not built there', async () => {
    const e = await Engine.open(new Uint8Array(readFileSync(file111)));
    expect(e.info.features.meterView).toBeUndefined();
    await expect(e.buildFirmware([], [], [], { dateStamp: true, meterView: true } as BuildOptions)).rejects.toThrow(/zone metering display/);
  }, 120000);
});
