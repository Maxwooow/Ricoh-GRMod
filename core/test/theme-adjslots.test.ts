// SPDX-License-Identifier: GPL-2.0-only
/** The Modern theme with 6..8 ADJ lever slots (adjslots.ts, uiskin/wheel.ts): the theme's binding calls the slots' own, hides the frames
 * of all of them and its strip goes over all of their icons; with five slots nothing changes. How the screen looks and works was
 * checked in the emulator with the camera's own controller. Set GRMOD_GR4_120_FIRMWARE / GRMOD_GR4_121_FIRMWARE for the builds. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Engine, fw } from '../src';
import type { BuildOptions } from '../src/app/engine';
import { UI_SKIN_DESIGN as D } from '../src/fw/gr4v120/aspect/uiskin/design';
import { ADJ_FRAMES, ADJ_ICONS } from '../src/fw/gr4v120/aspect/adjslots';
import { branchTarget } from '../src/fw/gr4v120/aspect/arm';
import { THEME_MENU } from '../src/fw/theme/modern-data';
import * as T120 from '../src/fw/gr4v120/target';
import * as T121 from '../src/fw/gr4v121/target';
import * as run120 from '../src/fw/gr4v120/aspect/uiskin/runtime';
// @ts-ignore 1.21's program: core/overlays.mjs
import * as run121 from '../src/fw/gr4v121/aspect/uiskin/runtime';

const { top, header, list } = D.wheel;
/** x of the first of n cells whose icons are `width` wide. */
const firstCell = (n: number, width: number) => top.right - top.outerPaddingX - n * Math.min(top.maxCellWidth, Math.max(top.minCellWidth, width + 2 * top.cellPaddingX)) - (n - 1) * top.gap;

it('has room for eight slots of the size of five, on the screen and over the list', () => {
  const widest = Math.max(...THEME_MENU.filter((a) => /^icon-331-/.test(a.n)).map((a) => a.w)); // File Format
  expect(widest).toBe(52);
  expect(firstCell(5, 40)).toBe(398);
  expect(firstCell(8, 40)).toBe(218);
  expect(firstCell(8, widest) - top.outerPaddingX - D.wheel.pieces.topGlass.offsetX).toBeGreaterThanOrEqual(0);
  expect(top.y + top.height + top.groupPaddingY).toBeLessThanOrEqual(Math.min(header.y, list.y));
});

const FILES = [['1.20', process.env.GRMOD_GR4_120_FIRMWARE, T120, run120], ['1.21', process.env.GRMOD_GR4_121_FIRMWARE, T121, run121]] as const;
for (const [release, path, T, runtime] of FILES) describe.skipIf(!path || !existsSync(path))(`GR IV ${release}: Modern theme with more ADJ slots`, () => {
  const open = () => Engine.open(new Uint8Array(readFileSync(path!)));
  const rtos = (file: Uint8Array) => {
    const d = new fw.Firmware(file).decoded, s = fw.sectionsOf(d).find((x) => x.name === 'RTOS')!, b = Buffer.from(d.buffer, d.byteOffset + s.offset, s.size);
    return (a: number) => b.readUInt32LE(a - 0x53000000);
  };
  const site = T.adr(0x531c1a60), camera = T.adr(0x53184428);

  it('6, 7 and 8 slots: read back, bound by the slots\' code, drawn from the slots\' own views', async () => {
    const eng = await open();
    for (const n of [6, 7, 8]) {
      const built = await eng.buildFirmware([], [], [], { theme: 'modern', adjSlots: n });
      expect(Object.values(built.checks).every((v) => v === true)).toBe(true);
      expect(await eng.inspect(built.file)).toMatchObject({ verified: true, theme: 'modern', adjSlots: n });
      const word = rtos(built.file), S = runtime.UI_SKIN_LAST_RUNTIME_REPORT!.symbols as Record<string, number>;
      const code = (name: string, words = 700) => Array.from({ length: words }, (_, i) => word(S[name] + 4 * i));
      // the constructor -> the theme's binding -> the slots' (movw r1, movt r1, mov r2, #n, b module)
      expect(branchTarget(site, word(site))).toBe(S.bind_adj);
      const at = S.bind_adj + 4 * 3, native = branchTarget(at, word(at));
      expect(native).not.toBe(camera);
      expect(word(native + 8)).toBe((0xe3a02000 | n) >>> 0);
      // the frames of slots 6..n are hidden by the theme's binding: ldr r0, [r5, #frame]
      const bind = code('wheel05_bind_adj', 200);
      for (let k = 5; k < 8; k++) expect(bind.includes((0xe5950000 | (ADJ_FRAMES + 4 * k)) >>> 0), `n ${n} frame ${k}`).toBe(k < n);
      // the strip measures and draws n icons: add rX, rY, #0x2b4 and no #0x184
      const icons = (words: number[], rd: number, rn: number) => words.filter((w) => w === ((0xe2800000 | (rn << 16) | (rd << 12) | 0xf00 | (ADJ_ICONS >>> 2)) >>> 0)).length;
      expect(icons(code('wheel05_prepare', 420), 0, 4)).toBe(3);
      expect(icons(code('wheel05_root_draw', 160), 7, 6)).toBe(2);
    }
  }, 600_000);

  it('five slots: the theme as without the option; iOS 27 Camera Style is not combined with more', async () => {
    const eng = await open();
    const five = await eng.buildFirmware([], [], [], { theme: 'modern', adjSlots: 5 }), plain = await eng.buildFirmware([], [], [], { theme: 'modern' });
    expect(Buffer.compare(Buffer.from(five.file), Buffer.from(plain.file))).toBe(0);
    const word = rtos(five.file), S = runtime.UI_SKIN_LAST_RUNTIME_REPORT!.symbols as Record<string, number>;
    expect(branchTarget(S.bind_adj + 12, word(S.bind_adj + 12))).toBe(camera);
    await expect(eng.buildFirmware([], [], [], { theme: 'ios', adjSlots: 6 })).rejects.toThrow(/more than five ADJ lever slots/);
  }, 600_000);

  it('with the additions that put functions on the lever', async () => {
    const eng = await open(), f = eng.info.features;
    const options: BuildOptions = { theme: 'modern', adjSlots: 8, adjSoftFocus: true, dateStamp: true, directFlash: true, exposurePreview: true, constantLight: !!f.constantLight, sensorShift: !!f.sensorShift, batteryPercent: true, handheldNight: true };
    const built = await eng.buildFirmware([], [], [], options);
    expect(Object.values(built.checks).every((v) => v === true)).toBe(true);
    expect(await eng.inspect(built.file)).toMatchObject({ verified: true, theme: 'modern', adjSlots: 8, adjSoftFocus: true, exposurePreview: true, handheldNight: true });
  }, 600_000);
});
