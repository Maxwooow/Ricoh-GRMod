// SPDX-License-Identifier: GPL-2.0-only
import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { Engine, fw } from '../src';
import { compactMenuImage, modernRatioImages } from '../src/fw/theme/compact-menu';
import { THEME_ICONS, themePixels, type ThemeImage } from '../src/fw/theme/modern-data';
import { ratioLabel } from '../src/fw/gr4v120/aspect/icon';
// @ts-ignore virtual 1.21 overlay supplied by core/overlays.mjs
import * as skin from '../src/fw/gr4v121/aspect/uiskin/install';
// @ts-ignore virtual 1.21 overlay supplied by core/overlays.mjs
import * as runtime from '../src/fw/gr4v121/aspect/uiskin/runtime';

const path = process.env.GRMOD_GR4_121_FIRMWARE;
const states = ['menu-light', 'dark', 'light-a75', 'light-a50', 'light-a32', 'light-a18'];

it('uses the live-view badge shape throughout the wheel and keeps the language picker intact', () => {
  for (const id of [19, 29, 30, 231, 377, 381, 382, 383, 384, 385, 386, 387, 601]) {
    const live = THEME_ICONS.find((a) => a.native === id)!.variants.find((v) => v.variant === 'light') as ThemeImage;
    const pixels = themePixels(live);
    const mask = pixels.filter((_, i) => i % 4 === 3).map((a, i) => Math.round(pixels[4 * i] * a / 255));
    for (const state of states) {
      const icon = compactMenuImage('icon-' + id + '-' + state)!;
      expect([icon.width, icon.height]).toEqual([live.w, live.h]);
      // Only the menu placement, ink and alpha can differ. Compare visible spans line by line.
      const spans = (alpha: Uint8Array) => Array.from({ length: live.h }, (_, y) =>
        alpha.subarray(y * live.w, (y + 1) * live.w).filter(Boolean).length).filter(Boolean);
      expect(spans(icon.pixels.filter((_, i) => i % 4 === 3))).toEqual(spans(mask));
    }
  }
  for (const id of [38, 87, 355, 356, 357, 358, 359, 360, 362, 363, 364]) {
    expect(compactMenuImage('icon-' + id + '-dark')!.width).toBe(40);
  }
  expect(compactMenuImage('icon-356-value-dark')!.width).toBe(40);
  for (const id of [254, 368, 514, 575, 590, 627, 900]) expect(compactMenuImage('icon-' + id + '-dark')).toBeUndefined();
});

it('draws transparent 60x40 custom ratios with the same states as the built-ins', () => {
  const labels = ['65:24', '2.39', '7:6', '4:5', '18:10', '1234567:1000000'].map(ratioLabel);
  expect(labels[0]).toBe('65:24');
  for (const label of labels) {
    const icons = modernRatioImages(723, label);
    expect(icons.map((a) => a.name)).toEqual(['light', 'dark', 'menu-light', ...states.slice(2)].map((s) => 'icon-723-' + s));
    for (const { pixels, ink } of icons) {
      expect(pixels).toHaveLength(60 * 40 * 4);
      expect(ink[0]).toBeGreaterThanOrEqual(0);
      expect(ink[2]).toBeLessThanOrEqual(60);
      expect(ink[1]).toBeGreaterThan(5);
      expect(ink[3]).toBeLessThan(34);
    }
    const alphas = icons.map((a) => Math.max(...a.pixels.filter((_, i) => i % 4 === 3)));
    expect(alphas).toEqual([255, 255, 255, 217, 153, 115, 77]);
  }
});

it.skipIf(!path || !existsSync(path))('checks the menu and wheel resources inside a GR IV 1.21 export', async () => {
  const engine = await Engine.open(new Uint8Array(readFileSync(path!)));
  await expect(engine.buildFirmware([], [], [], { compactMenuIcons: true })).rejects.toMatchObject({ code: 'bad-edit' });
  const ratios = [{ name: 'Wide', ratio: '65:24' }];
  const plain = await engine.buildFirmware([], ratios, [], { theme: 'modern' });
  const edited = await engine.buildFirmware([], ratios, [], { theme: 'modern', compactMenuIcons: true });
  expect((await engine.inspect(plain.file)).compactMenuIcons).toBeUndefined();
  expect(await engine.inspect(edited.file)).toMatchObject({ verified: true, theme: 'modern', compactMenuIcons: true });
  const section = (decoded: Uint8Array, name: string) => {
    const s = fw.sectionsOf(decoded).find((f) => f.name === name)!;
    return Buffer.from(decoded.buffer, decoded.byteOffset + s.offset, s.size);
  };
  const original = section(new fw.Firmware(plain.file).decoded, 'RTOS');
  const decoded = new fw.Firmware(edited.file).decoded;
  const rtos = section(decoded, 'RTOS'), icons = section(decoded, 'ICONBIN');
  const row = (data: Buffer, lang: number) => {
    const at = data.readUInt32LE(0x140f200 + 4 * lang) - 0x53000000;
    return data.subarray(at, at + 881 * 4);
  };
  for (let lang = 0; lang < 21; lang++) expect(row(rtos, lang).equals(row(original, lang))).toBe(true);
  const symbols = runtime.UI_SKIN_LAST_RUNTIME_REPORT.symbols;
  const word = (addr: number) => rtos.readUInt32LE(addr - 0x53000000);
  const pixels = (id: number) => {
    const d = word(skin.UI_SKIN_LAST_CATALOG_REPORT.catalogAddress + id * 4);
    const offset = word(d + 8) * 4;
    const length = (word(d) >>> 16) * (word(d + 4) & 65535) * 4;
    return icons.subarray(offset, offset + length);
  };
  const lookup = (table: string, stride: number, id: number) => {
    const start = symbols[table + '_table'];
    for (let i = 0; i < symbols[table + '_count']; i++) {
      const entry = start + 4 * stride * i;
      if (word(entry) === id) return (col: number) => pixels(word(entry + 4 * (1 + col)));
    }
    throw Error('missing ' + table + ' entry for ' + id);
  };
  const custom = modernRatioImages(723, '65:24');
  expect(pixels(723).equals(custom[0].pixels)).toBe(true);
  for (const id of [231, 601, 723]) {
    const wheel = lookup('wheel05_variant', 9, id);
    const menu = lookup('icon_variant', 3, id);
    states.forEach((state, k) => {
      const name = 'icon-' + id + '-' + state;
      const expected = id === 723 ? custom.find((a) => a.name === name)! : compactMenuImage(name)!;
      expect(wheel(k).equals(expected.pixels)).toBe(true);
      if (k < 2) expect(menu(k).equals(expected.pixels)).toBe(true);
    });
  }
  expect(lookup('value_icon', 3, 356)(1).equals(compactMenuImage('icon-356-value-dark')!.pixels)).toBe(true);
}, 120000);
