// SPDX-License-Identifier: GPL-2.0-only
// GRMOD_DUMP=<dir> also writes the RTOS images for tools/flash/check_gf2.py.
import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Engine, fw } from '../src';
import * as v120 from '../src/fw/gr4v120';
import * as v121 from '../src/fw/gr4v121';

const dir = fileURLToPath(new URL('../testdata/private/', import.meta.url));
const releases = [
  ['1.11', dir + 'official.bin', fw, 0x53a7371c, 0x53a7308c],
  ['1.20', process.env.GRMOD_GR4_120_FIRMWARE || dir + 'official120.bin', v120, 0x53a9b94c, 0x53a9b2bc],
  ['1.21', process.env.GRMOD_GR4_121_FIRMWARE || dir + 'official121.bin', v121, 0x53a9cf14, 0x53a9c884],
] as const;
const word = (b: Uint8Array, offset: number) => new DataView(b.buffer, b.byteOffset, b.length).getUint32(offset, true);

it('rejects unknown firmware before building', async () => {
  await expect(Engine.open(new Uint8Array(512))).rejects.toMatchObject({ code: 'unsupported-firmware' });
});

for (const [version, path, program, site, sender] of releases) describe('GF-2 power ' + version, () => {
  const offset = site - 0x53000000;
  // No Ricoh file needed in CI. Reach the instruction checks with just the RAM descriptor and the five words.
  it('rejects a changed call or continuation even with the expected layout', () => {
    const image = new Uint8Array(program.RTOS_LENGTH), icons = new Uint8Array(program.ICONBIN_LENGTH);
    const view = new DataView(image.buffer);
    [program.RAM_IMAGE_VA, program.RAM_VA, program.RAM_LENGTH].forEach((w, i) => view.setUint32(0x450 + i * 4, w, true));
    [0xe5931018, 0xe24b3024, 0xebfffe5a, 0xe3a00001, 0xeaffffd2].forEach((w, i) => view.setUint32(offset - 8 + i * 4, w, true));
    for (const delta of [0, 4]) {
      image[offset + delta] ^= 1;
      expect(() => program.aspect.installExtensions(image, icons, [], { keepGf2On: true })).toThrow(
        'unexpected-layout: unexpected instruction at 0x' + (site + delta).toString(16));
      image[offset + delta] ^= 1;
    }
  });

  it.skipIf(!existsSync(path))('builds alone and with the flash modes, verifies and round-trips', async () => {
    const raw = new Uint8Array(readFileSync(path));
    const engine = await Engine.open(raw);
    expect(engine.info.version).toBe(version);
    expect(engine.info.features.keepGf2On).toBe(true);
    await expect(engine.buildFirmware([], [], [], { keepGf2On: 1 as unknown as boolean })).rejects.toMatchObject({ code: 'bad-edit' });
    const rtos = (file: Uint8Array, name: string) => {
      const d = new fw.Firmware(file).decoded;
      const s = fw.sectionsOf(d).find((x) => x.name === 'RTOS')!;
      const image = d.subarray(s.offset, s.offset + s.size);
      if (process.env.GRMOD_DUMP) {
        const out = process.env.GRMOD_DUMP + '/' + version;
        mkdirSync(out, { recursive: true });
        writeFileSync(out + '/' + name + '.rtos', image);
      }
      return image;
    };
    const stock = rtos(raw, 'official');
    const call = word(stock, offset);
    expect(call).toBe(0xebfffe5a);
    expect(site + 8 + ((call << 8) >> 6)).toBe(sender);
    const modes = { directFlash: true, ...(version === '1.11' ? {} : { flashTtl: true }) };
    const off = await engine.buildFirmware([], [], [], { ...modes, keepGf2On: false });
    expect(off.sha256).toBe((await engine.buildFirmware([], [], [], modes)).sha256);
    expect((await engine.inspect(off.file)).keepGf2On).toBeUndefined();
    const before = rtos(off.file, 'modes');
    expect(word(before, offset)).toBe(call);
    for (const combined of [false, true]) {
      const options = combined ? modes : { guard: false };
      const built = await engine.buildFirmware([], [], [], { ...options, keepGf2On: true });
      expect(Object.values(built.checks).every(Boolean)).toBe(true);
      const after = rtos(built.file, combined ? 'combined' : 'keep');
      expect(word(after, offset)).toBe(0xe1a00000);
      expect(word(after, offset + 4)).toBe(0xe3a00001);
      const summary = await engine.inspect(built.file);
      expect(summary).toMatchObject({ kind: 'modified', verified: true, keepGf2On: true });
      expect(!!summary.directFlash).toBe(combined);
      expect(!!summary.flashTtl).toBe(combined && version !== '1.11');
      if (!combined) {
        // Keep the record but undo the instruction, compensating the RTOS sum.
        // A valid container and a flag alone must never pass inspection.
        const container = new fw.Firmware(built.file);
        const d = container.decoded.slice(), view = new DataView(d.buffer);
        const section = container.sections().find((x) => x.name === 'RTOS')!;
        const last = section.offset + section.size - 4;
        view.setUint32(section.offset + offset, call, true);
        view.setUint32(last, word(d, last) - fw.sum32(d), true);
        const forged = fw.build(container, d).out;
        expect(fw.sum32(forged)).toBe(0);
        const rejected = await engine.inspect(forged);
        expect(rejected.verified).toBe(false);
        expect(rejected.keepGf2On).toBeUndefined();
      } else {
        // Every other byte of the original RTOS, including all exposure hooks, stays the same.
        expect(fw.equalRange(before, 0, after, 0, offset)).toBe(true);
        expect(fw.equalRange(before, offset + 4, after, offset + 4, stock.length - offset - 4)).toBe(true);
      }
    }
    raw[0] ^= 1;
    await expect(Engine.open(raw)).rejects.toMatchObject({ code: 'unsupported-firmware' });
  });
});
