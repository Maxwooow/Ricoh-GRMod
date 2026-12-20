// SPDX-License-Identifier: GPL-2.0-only
/**
 * The focus distance while autofocusing on GR III 2.10 / 2.20 / 2.21 (= GR IIIx 1.60 / 1.70 / 1.71; extras'
 * `afDistance`, `src/fw/gr3x/afdist.ts`). The camera's code round it is checked in the emulator by
 * tools/gr3extras/afdist_check.py. Needs GRMOD_GR3_FIRMWARE, GRMOD_GR3_220_FIRMWARE, GRMOD_GR3_221_FIRMWARE (each case
 * runs with the files it finds).
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { Engine } from '../src/app/engine';
import type { BuildOptions } from '../src/app/engine';
import { Firmware, sectionsOf } from '../src/fw/container';
import { normalizeGr3xExtras } from '../src/fw/gr3x/extras';

const RATIOS = [{ ratio: '16:9', name: '16:9' }];
const files = [['2.10', process.env.GRMOD_GR3_FIRMWARE], ['2.20', process.env.GRMOD_GR3_220_FIRMWARE], ['2.21', process.env.GRMOD_GR3_221_FIRMWARE]]
  .filter(([, f]) => !!f && existsSync(f)) as [string, string][];
// The seven words (2.10, 2.20, 2.21), in address order: the scale function's way out and autofocus case, the screen's
// builder call, the focus frames' way out, the scale's destructor and constructor, its allocation.
const PLACES: Record<string, number[]> = {
  '2.10': [0x53171bfc, 0x53171e74, 0x53173308, 0x53174aa8, 0x53393118, 0x53393808, 0x533addc4],
  '2.20': [0x53171cbc, 0x53171f34, 0x531733c8, 0x53174b68, 0x53393208, 0x533938f8, 0x533adeb4],
  '2.21': [0x53172d68, 0x53172fe0, 0x53174474, 0x53175c10, 0x53395b48, 0x53396238, 0x533b0800],
};

const rtosOf = (file: Uint8Array): Uint8Array => {
  const d = new Firmware(file).decoded;
  const r = sectionsOf(d).find((x) => x.name === 'RTOS')!;
  return d.slice(r.offset, r.offset + r.size);
};
const words = (b: Uint8Array): Uint32Array => new Uint32Array(b.buffer, b.byteOffset, b.byteLength >> 2);
const branchTarget = (w: number, i: number): number => 0x53000000 + 4 * i + 8 + (((w & 0xffffff) << 8) >> 6);
/** Addresses inside the official image where two builds differ, apart from branches whose appended target only moved. */
function changedInImage(official: Uint8Array, a: Uint8Array, b: Uint8Array): number[] {
  const out: number[] = [], end = 0x53000000 + official.length, wa = words(a), wb = words(b);
  for (let i = 0; i < official.length >> 2; i++) {
    const x = wa[i], y = wb[i];
    if (x === y) continue;
    const moved = x >>> 24 === y >>> 24 && ((x >>> 25) & 7) === 5 && branchTarget(x, i) >= end && branchTarget(y, i) >= end;
    if (!moved) out.push(0x53000000 + 4 * i);
  }
  return out;
}

describe('IIIx extras: afDistance', () => {
  it('is a boolean, recorded only when on', () => {
    expect(normalizeGr3xExtras({ afDistance: true })).toEqual({ afDistance: true });
    expect(normalizeGr3xExtras({ afDistance: false })).toBeUndefined();
    expect(() => normalizeGr3xExtras({ afDistance: 1 })).toThrow(/afDistance must be boolean/);
  });
});

for (const [version, path] of files) {
  describe(`GR III ${version}: focus distance while autofocusing`, () => {
    const raw = new Uint8Array(readFileSync(path));
    // A build's RTOS and what the file reads back as; the file itself is not kept (the builds are large).
    const build = async (e: Engine, options: BuildOptions) => {
      const b = await e.buildFirmware([], RATIOS, [], options);
      return { sha256: b.sha256, checks: Object.values(b.checks).every((v) => v === true), rtos: rtosOf(b.file), summary: await e.inspect(b.file) };
    };
    it('is offered, built only when asked for: seven words of the camera\'s code, the rest appended; read back', async () => {
      const e = await Engine.open(raw);
      expect(e.info.features.afDistance).toBe(true);
      const plain = await build(e, { afDistance: false });
      const on = await build(e, { afDistance: true });
      expect(on.checks).toBe(true);
      expect(changedInImage(rtosOf(raw), plain.rtos, on.rtos)).toEqual(PLACES[version]);
      expect(on.summary).toMatchObject({ verified: true, afDistance: true });
      expect(plain.summary.afDistance).toBeUndefined();
      await expect(e.buildFirmware([], RATIOS, [], { afDistance: 1 } as unknown as BuildOptions)).rejects.toThrow(/afDistance must be boolean/);
    }, 400_000);
    it('goes with distances in feet', async () => {
      const e = await Engine.open(raw);
      const feet = await build(e, { distanceFeet: true });
      const both = await build(e, { distanceFeet: true, afDistance: true });
      expect(changedInImage(rtosOf(raw), feet.rtos, both.rtos)).toEqual(PLACES[version]);
      expect(both.summary).toMatchObject({ verified: true, afDistance: true, distanceFeet: true });
    }, 400_000);
  });
}
