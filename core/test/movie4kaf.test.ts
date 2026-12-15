// SPDX-License-Identifier: GPL-2.0-only
/**
 * Phase data for the movie AF in 4K (`gr4v120/aspect/movie4kaf.ts`, with `movie4k.ts` and `videoaf.ts`), GR IV 1.20 and 1.21.
 * Needs GRMOD_GR4_120_FIRMWARE (or testdata/private/official120.bin) and GRMOD_GR4_121_FIRMWARE (or testdata/private/official121.bin).
 * What the hooks do is checked in the emulator by tools/movie4kaf (check.py).
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Engine, fw } from '../src';
import { MOVIE4KAF_CODE } from '../src/fw/gr4v120/aspect/movie4kaf-code';

const P = fileURLToPath(new URL('../testdata/private/', import.meta.url));
const releases = [
  // the official words of the sites: the phase buffers' factor, the call of MakePos, CafProcess's periodic function, the per-frame call,
  // the SEN DMA error branch, the frame routine's test, the live view start call (upstream's 4K latch stub), the heap start, the zero fill end;
  // the recipe row call (movie4k.ts)
  { version: '1.20', path: process.env.GRMOD_GR4_120_FIRMWARE || P + 'official120.bin',
    SITES: [0x53650080, 0x53a868f0, 0x53621f6c, 0x53664f28, 0x5365d660, 0x5365ea54, 0x5365ba0c, 0x53ad3684, 0x53000460], ROW: 0x53668118 },
  { version: '1.21', path: process.env.GRMOD_GR4_121_FIRMWARE || P + 'official121.bin',
    SITES: [0x536509c0, 0x53a87eb8, 0x536228ac, 0x53665868, 0x5365dfa0, 0x5365f394, 0x5365c34c, 0x53ad4c4c, 0x53000460], ROW: 0x53668a58 },
];

function rtos(file: Uint8Array): Uint8Array {
  const d = new fw.Firmware(file).decoded, s = fw.sectionsOf(d).find((x) => x.name === 'RTOS')!;
  return d.slice(s.offset, s.offset + s.size);
}
const word = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at - 0x53000000, true);
const find = (b: Uint8Array, m: Uint8Array) => Buffer.from(b).indexOf(Buffer.from(m));

for (const { version, path, SITES, ROW } of releases) describe.skipIf(!existsSync(path))(`4K movie AF ${version}`, () => {
  const raw = existsSync(path) ? new Uint8Array(readFileSync(path)) : new Uint8Array();
  it('only with both 4K movies and the movie AF: the sites hooked, the module appended, the movie AF told the latch and the byte; without the movie AF 4K is as before', async () => {
    const e = await Engine.open(raw);
    const official = rtos(raw);
    const both = rtos((await e.buildFirmware([], [], [], { movie4k: true, videoAf: true })).file);
    const m4k = rtos((await e.buildFirmware([], [], [], { movie4k: true })).file);
    const vaf = rtos((await e.buildFirmware([], [], [], { videoAf: true })).file);
    const module = Uint8Array.from(Buffer.from(MOVIE4KAF_CODE, 'base64'));
    for (const at of SITES) expect(word(both, at), `${at.toString(16)}`).not.toBe(word(official, at));
    expect(word(both, ROW)).not.toBe(word(official, ROW));
    expect(word(both, SITES[0])).toBe(0xe3a06010);                       // mov r6, #16: the phase buffers 16 x (officially 10 x)
    for (const b of [m4k, vaf]) {
      expect(find(b, module)).toBe(-1);
      for (const at of [SITES[0], SITES[1], SITES[2], SITES[3], SITES[4], SITES[5]]) expect(word(b, at)).toBe(word(official, at));
    }
    expect(word(m4k, ROW)).toBe(word(official, ROW));
    expect(find(both, module) % 4).toBe(0);
    // the movie AF's context: word 15 the 4K latch, words 18, 19 the byte after it and bit 0 (none without 4K movies)
    const ctxOf = (b: Uint8Array) => { for (let a = 0x54400000; a < 0x53000000 + b.length; a += 4) if (word(b, a) === 0x51414656 && word(b, a + 4) === 0x5583907c) return a; return -1; };
    const c = ctxOf(both), v = ctxOf(vaf);
    expect([word(both, c + 60), word(both, c + 72), word(both, c + 76)]).toEqual([0x55839045, 0x55839047, 1]);
    expect([word(vaf, v + 60), word(vaf, v + 72), word(vaf, v + 76)]).toEqual([0, 0, 0]);
    // the heap starts 0x200 bytes after where it does without the 4K part, the zero fill reaches it
    const heap = (b: Uint8Array) => (((word(b, SITES[7]) >>> 4) & 0xf000) | (word(b, SITES[7]) & 0xfff)) + 0x55830000;
    expect(heap(both)).toBe(heap(vaf) + 0x200);
    expect(word(both, 0x53000460)).toBe(heap(both));
  }, 600_000);
});
