// SPDX-License-Identifier: GPL-2.0-only
/** The Modern theme with GR Mod's additions: their icons without the camera's dark tile (theme/neutral-icons.ts, uiskin/install.ts), and the
 * wheel's list sized by the rows it uses (uiskin/wheel.ts). How the ADJ screen and the menus look was checked in the emulator. Set
 * GRMOD_GR4_120_FIRMWARE / GRMOD_GR4_121_FIRMWARE for the builds. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Engine, fw } from '../src';
import type { BuildOptions } from '../src/app/engine';
import { OUTDOOR_ICON, OUTDOOR_VALUE_ICONS, modernTileImages, outdoorImages } from '../src/fw/theme/neutral-icons';
import { drawSoftFocusIcon } from '../src/fw/gr4v120/aspect/softfocus';
import { drawExposurePreviewIcon } from '../src/fw/gr4v120/aspect/exposure';
import { drawLampIcon } from '../src/fw/gr4v120/aspect/lamp';
import { drawShiftIcon } from '../src/fw/gr4v120/aspect/shift';
import { drawStyleIcon } from '../src/fw/gr4v120/aspect/datestamp-menu';
import { extraIconId } from '../src/fw/gr4v120/aspect/slots';
import { ADJ_FUNCTION_ICONS } from '../src/fw/gr4v120/aspect/uiskin/wheel';
import * as install120 from '../src/fw/gr4v120/aspect/uiskin/install';
import * as run120 from '../src/fw/gr4v120/aspect/uiskin/runtime';
// @ts-ignore 1.21's program: core/overlays.mjs
import * as install121 from '../src/fw/gr4v121/aspect/uiskin/install';
// @ts-ignore 1.21's program: core/overlays.mjs
import * as run121 from '../src/fw/gr4v121/aspect/uiskin/runtime';

const at = (px: Uint8Array, x: number, y: number, w = 40) => Array.from(px.subarray((y * w + x) * 4, (y * w + x) * 4 + 4));

describe('an addition\'s icon without its tile', () => {
  it('keeps the glyph where it is, on nothing, on white and on the menu\'s page', () => {
    for (const draw of [drawSoftFocusIcon, drawExposurePreviewIcon, drawLampIcon, drawShiftIcon]) {
      const tile = draw(), images = modernTileImages(720, 40, 40, tile, true)!, by = Object.fromEntries(images.map((a) => [a.name.slice(9), a.pixels]));
      expect(Object.keys(by).sort()).toEqual(['dark', 'light', 'menu-light', 'strip', 'value', 'value-dark']);
      for (const px of Object.values(by)) for (const [x, y] of [[1, 20], [20, 1], [38, 38], [2, 2], [37, 2]]) expect(at(px, x, y)[3]).toBe(0); // no frame, no tile
      for (let y = 2; y < 38; y++) for (let x = 2; x < 38; x++) {
        const before = at(tile, x, y)[0], a = at(by.light, x, y)[3] / 255;
        expect(Math.abs(53 + 202 * a - before), `${x},${y}`).toBeLessThanOrEqual(1);                              // the same coverage
        if (a) expect(Math.abs(255 - 235 * a - at(by.dark, x, y)[0])).toBeLessThanOrEqual(1);
        for (const s of ['dark', 'menu-light', 'value', 'value-dark']) expect(at(by[s], x, y)[3]).toBe(a ? 255 : 0); // composed: opaque
        expect(at(by.strip, x, y)).toEqual(a ? [183, 183, 183, at(by.light, x, y)[3]] : [0, 0, 0, 0]);               // blended by the strip
      }
    }
    // soft focus keeps its glow: many steps between nothing and full
    const glow = modernTileImages(720, 40, 40, drawSoftFocusIcon(), true)!.find((a) => a.name === 'icon-720-strip')!;
    expect(new Set(Array.from({ length: 1600 }, (_, i) => glow.pixels[i * 4 + 3])).size).toBeGreaterThan(40);
  });
  it('keeps the date\'s orange, and leaves an image that is not a tile alone', () => {
    const images = modernTileImages(721, 40, 40, drawStyleIcon(false))!;
    for (const a of images) expect(Array.from({ length: 1600 }, (_, i) => i).some((i) => a.pixels[i * 4] === 255 && a.pixels[i * 4 + 1] === 142 && a.pixels[i * 4 + 2] === 0), a.name).toBe(true);
    expect(images.map((a) => a.name)).toEqual(['icon-721-light', 'icon-721-dark']); // menus only: two states
    for (const a of images) for (let i = 0; i < 1600; i++) expect([0, 255]).toContain(a.pixels[i * 4 + 3]);
    expect(modernTileImages(1, 40, 40, new Uint8Array(6400))).toBeUndefined();
    expect(modernTileImages(1, 40, 40, new Uint8Array(6400).fill(255))).toBeUndefined();
  });
});

describe('Outdoor View Setting\'s icons, from the camera\'s', () => {
  // a tile with a block in its upper right corner, as the camera's sun is
  const tile = new Uint8Array(6400);
  for (let y = 1; y < 39; y++) for (let x = 1; x < 39; x++) tile.set(x === 1 || y === 1 || x === 38 || y === 38 ? [128, 128, 128, 255] : x >= 25 && x < 37 && y >= 3 && y < 11 ? [255, 255, 255, 255] : [53, 53, 54, 255], (y * 40 + x) * 4);
  it('the function\'s is in the middle, the values\' where the wheel wants them', () => {
    const by = Object.fromEntries(outdoorImages(OUTDOOR_ICON, 40, 40, tile).map((a) => [a.name, a]));
    expect(Object.keys(by).sort()).toEqual(['dark', 'light', 'menu-light', 'strip', 'value', 'value-dark'].map((s) => 'icon-396-' + s));
    for (const a of Object.values(by)) expect(a.ink).toEqual([14, 16, 26, 24]);
    const off = Object.fromEntries(outdoorImages(399, 40, 40, tile).map((a) => [a.name.slice(9), a.ink]));
    expect(off).toEqual({ light: [25, 3, 37, 11], dark: [0, 3, 12, 11], 'menu-light': [0, 3, 12, 11], 'light-a75': [0, 1, 12, 9], 'light-a50': [0, 1, 12, 9], 'light-a32': [0, 1, 12, 9], 'light-a18': [0, 1, 12, 9] });
  });
});

const FILES = [['1.20', process.env.GRMOD_GR4_120_FIRMWARE, install120, run120], ['1.21', process.env.GRMOD_GR4_121_FIRMWARE, install121, run121]] as const;
const FUNCTIONS: BuildOptions = { adjSoftFocus: true, exposurePreview: true, constantLight: true, sensorShift: true };
for (const [release, path, install, runtime] of FILES) describe.skipIf(!path || !existsSync(path))(`GR IV ${release}`, () => {
  const read = (file: Uint8Array) => {
    const d = new fw.Firmware(file).decoded, S = Object.fromEntries(fw.sectionsOf(d).map((x) => [x.name, Buffer.from(d.buffer, d.byteOffset + x.offset, x.size)]));
    const word = (a: number) => S.RTOS.readUInt32LE(a - 0x53000000);
    const table = install.UI_SKIN_LAST_CATALOG_REPORT!.catalogAddress;
    const image = (id: number) => {
      const p = word(table + id * 4);
      if (!p) return;
      const w = word(p) >>> 16, h = word(p + 4) & 0xffff, from = word(p + 8) * 4;
      return { w, h, px: new Uint8Array(S.ICONBIN.subarray(from, from + w * h * 4)) };
    };
    return { word, image };
  };

  it('Modern: no icon of an addition is left on a tile; iOS 27 Camera Style keeps them', async () => {
    const eng = await Engine.open(new Uint8Array(readFileSync(path!)));
    const all: BuildOptions = { ...FUNCTIONS, dateStamp: true, directFlash: true, monoUnlock: true, hdrGainMap: true, ratioShade: true, batteryPercent: true, movieSr: true, movie4k: true, videoAf: true,
      customGrid: { g3: [true, false, false, true, false, false, true, false], g4: [true, false, false, true, false, false, true, false] } };
    const built = await eng.buildFirmware([], [{ name: 'Wide', ratio: '65:24' }], [], { ...all, theme: 'modern', adjSlots: 8 });
    expect((await eng.inspect(built.file)).verified).toBe(true);
    const { image } = read(built.file), looks = new Set(Array.from({ length: 20 }, (_, k) => extraIconId(k)));
    let shown = 0;
    for (const id of install.addedTileIcons()) if (image(id)) shown++;
    expect(shown).toBe(install.addedTileIcons().length); // every one is in this build
    for (let id = 709; id < 1300; id++) {
      const a = looks.has(id) ? undefined : image(id);
      if (a) expect(modernTileImages(id, a.w, a.h, a.px), 'icon ' + id).toBeUndefined();
    }
    const assets = install.UI_SKIN_LAST_ASSETS;
    for (const id of ADJ_FUNCTION_ICONS) for (const s of ['light', 'dark', 'menu-light', 'value', 'value-dark', 'strip']) expect(assets[`icon-${id}-${s}`], `${id} ${s}`).toBeDefined();
    const ios = read((await eng.buildFirmware([], [], [], { ...FUNCTIONS, theme: 'ios' })).file);
    for (const id of ADJ_FUNCTION_ICONS) { const a = ios.image(id)!; expect(modernTileImages(id, a.w, a.h, a.px), 'iOS ' + id).toBeDefined(); }
  }, 600_000);

  it('Modern: Outdoor View Setting has the camera\'s glyphs, not "HDR" and flashes', async () => {
    const eng = await Engine.open(new Uint8Array(readFileSync(path!)));
    const built = await eng.buildFirmware([], [], [], { theme: 'modern' }), { image } = read(built.file), assets = install.UI_SKIN_LAST_ASSETS;
    const rows = new Map(Object.entries({ 397: [4, 4, 36, 36], 398: [4, 4, 35, 36], 399: [3, 3, 37, 37], 402: [5, 4, 35, 36] }));
    expect(assets['icon-396-light'].ink).toEqual([9, 10, 30, 30]); // the quarter sun; "HDR" was 36 wide
    for (const [id, ink] of rows) expect(assets[`icon-${id}-light`].ink, id).toEqual(ink);
    for (const id of [OUTDOOR_ICON, ...OUTDOOR_VALUE_ICONS]) for (const s of ['light', 'dark', 'menu-light']) {
      const a = assets[`icon-${id}-${s}`], px = image(a.id)!.px;
      let n = 0; for (let i = 3; i < px.length; i += 4) if (px[i]) n++;
      expect(n, `${id} ${s}`).toBeGreaterThan(100);
      expect(at(px, 1, 38)[3], `${id} ${s}: no tile`).toBe(0);
    }
  }, 600_000);

  it('Modern: the wheel\'s list is measured by the rows in use; iOS 27 Camera Style\'s, of one width, as it was', async () => {
    const eng = await Engine.open(new Uint8Array(readFileSync(path!)));
    for (const [theme, skips] of [['modern', 1], ['ios', 0]] as const) {
      const { word } = read((await eng.buildFirmware([], [], [], { theme })).file);
      const S = runtime.UI_SKIN_LAST_RUNTIME_REPORT!.symbols as Record<string, number>, code = Array.from({ length: 220 }, (_, i) => word(S.wheel05_list_pre + 4 * i));
      // ldr r0, [r5]; ldrb r1, [r0, #4]; cmp r1, #0; beq; ldr r0, [r0]
      const found = code.filter((w, i) => w === 0xe5950000 && code[i + 1] === 0xe5d01004 && code[i + 2] === 0xe3510000 && code[i + 3] >>> 24 === 0x0a && code[i + 4] === 0xe5900000);
      expect(found.length, theme).toBe(skips);
    }
  }, 600_000);
});
