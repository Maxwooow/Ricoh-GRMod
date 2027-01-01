// SPDX-License-Identifier: GPL-2.0-only
/** The Modern theme's icons that are drawn from the camera's own (theme/neutral-icons.ts, CAMERA_ICONS and SCALE_ICONS; uiskin/install.ts), and what
 * holds for all of the theme's icons: none stands on the camera's dark tile, no two values of a setting have the same picture. How each was
 * found: the camera's lists run in the emulator for the names, stock and theme side by side. Set GRMOD_GR4_120_FIRMWARE /
 * GRMOD_GR4_121_FIRMWARE for the builds. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Engine, fw } from '../src';
import { CAMERA_ICONS, OUTDOOR_ICON, OUTDOOR_VALUE_ICONS, SCALE_ICONS, METERING_ICON, cameraImage, modernTileImages, scaleImage } from '../src/fw/theme/neutral-icons';
import { THEME_ICONS } from '../src/fw/theme/modern-data';
import * as install120 from '../src/fw/gr4v120/aspect/uiskin/install';
// @ts-ignore 1.21's program: core/overlays.mjs
import * as install121 from '../src/fw/gr4v121/aspect/uiskin/install';

const at = (px: Uint8Array, x: number, y: number, w = 40) => Array.from(px.subarray((y * w + x) * 4, (y * w + x) * 4 + 4));
const canvas = (w: number, h: number, f: (x: number, y: number) => number[]) => { const px = new Uint8Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set(f(x, y), (y * w + x) * 4); return px; };

describe('icons from the camera\'s pixels', () => {
  it('names icons the theme has, each once', () => {
    const all = [...CAMERA_ICONS.keys(), ...SCALE_ICONS, OUTDOOR_ICON, ...OUTDOOR_VALUE_ICONS, METERING_ICON], known = new Set(THEME_ICONS.map((r) => r.native));
    expect(new Set(all).size).toBe(all.length);
    for (const id of all) expect(known.has(id), String(id)).toBe(true);
    for (const id of [514, 590, 627]) expect(all).not.toContain(id); // the firmware update's stay the camera's
  });
  it('keeps shades and colours, and drops the black edge', () => {
    // the low battery: white outline with a black edge, yellow charge
    const src = canvas(40, 40, (x, y) => x < 8 || x > 31 || y < 8 || y > 31 ? [0, 0, 0, 0] : x < 10 ? [0, 0, 0, 255] : x < 14 ? [255, 255, 255, 255] : x < 20 ? [128, 128, 128, 255] : [255, 255, 0, 255]);
    const light = cameraImage(266, 'light', 40, 40, src, { i: [10, 8, 32, 32] } as never).pixels, dark = cameraImage(266, 'dark', 40, 40, src, { i: [10, 8, 32, 32] } as never).pixels;
    expect([at(light, 9, 20), at(light, 12, 20), at(light, 16, 20), at(light, 25, 20)]).toEqual([[0, 0, 0, 0], [255, 255, 255, 255], [255, 255, 255, 128], [255, 255, 0, 255]]);
    // on the light selection from the left edge, as the theme has it
    expect([at(dark, 0, 20), at(dark, 2, 20), at(dark, 15, 20), at(dark, 25, 20)[3]]).toEqual([[20, 20, 22, 255], [20, 20, 22, 255], [255, 255, 0, 255], 0]);
  });
  it('takes a glyph off a tile that is part of a wider icon', () => {
    const tile = (x: number, y: number) => x < 20 ? [0, 0, 0, 0] : x === 20 || x === 57 || y === 2 || y === 37 ? [128, 128, 128, 255] : x > 30 && x < 40 && y > 10 && y < 20 ? [255, 255, 255, 255] : [53, 53, 54, 255];
    const px = cameraImage(49, 'light', 60, 40, canvas(60, 40, tile), { i: [20, 0, 60, 40] } as never).pixels;
    expect([at(px, 20, 20, 60)[3], at(px, 50, 30, 60)[3], at(px, 35, 15, 60)]).toEqual([0, 0, [255, 255, 255, 255]]);
  });
  it('the return arrow keeps its distance from the word before it', () => {
    const src = canvas(40, 40, (x, y) => x >= 2 && x < 38 && y >= 6 && y < 34 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
    for (const state of ['light', 'dark', 'menu-light']) expect(cameraImage(371, state, 40, 40, src, { i: [0, 6, 26, 35] } as never).ink, state).toEqual([7, 10, 33, 30]);
  });
  it('a scale has the camera\'s line, labels and colours where the camera has them', () => {
    const src = canvas(400, 60, (x, y) => y < 2 || y > 57 ? [0, 0, 0, 0] : y >= 39 && y < 43 && x >= 20 && x < 380 ? [129, 129, 129, 255] : y >= 13 && y < 17 && x >= 20 && x < 380 ? [Math.round(255 * (x - 20) / 360), 0, 0, 255] : [0, 0, 0, 191]);
    for (const state of ['light', 'dark']) {
      const px = scaleImage(607, state, 400, 60, src).pixels, line = at(px, 200, 40, 400), off = at(px, 200, 30, 400);
      expect(line, state).not.toEqual(off);
      expect(at(px, 200, 36, 400), state).toEqual(state === 'light' ? off : at(px, 100, 36, 400)); // nothing at another height
      expect([at(px, 30, 15, 400)[0], at(px, 370, 15, 400)[0]], state).toEqual([7, 248]); // the ramp from end to end
    }
  });
});

// Values of one setting, in the camera's order (its lists, 1.21).
const LISTS: Record<string, number[]> = {
  Focus: [356, 87, 362, 360, 364, 357, 359, 363, 358], 'Face Detection': [330, 328, 329], 'AF Assist Light': [252, 251], 'Focus Assist': [207, 208], 'AF.C Action': [490, 250], 'Exposure Mode': [680, 677, 681, 39, 678],
  Metering: [599, 597, 600, 598], Flash: [337, 339, 206, 205], 'Program Line': [45, 636, 44], 'ND Filter': [238, 429, 428], Macro: [412, 411], 'Focus Limiter': [415, 416, 414], 'Interim Pictures': [456, 454, 457, 455],
  'AA Filter Simulator': [466, 465, 464], 'Capture Destination': [81, 80, 79, 82, 83], Memory: [591, 595], 'Color Space': [276, 274], 'Peripheral Illumination': [405, 404], 'Highlight Correction': [228, 318, 317],
  'Shadow Correction': [229, 320, 321, 322, 323], 'Slow Shutter NR': [239, 241, 240], 'High-ISO NR': [232, 234, 235, 236, 233, 237], SR: [469, 467], 'Auto Cancel SR': [462, 461], 'Horizon Correction': [376, 375],
  'USER Mode': [489, 488], 'Fn button': [160, 350, 351, 352, 345, 346, 340, 46, 413, 458, 62, 331, 348, 349, 253, 278, 431, 426, 271, 249, 394, 338, 66, 427, 325, 324, 163, 326, 477, 247, 460, 410, 347, 60, 396, 61, 480, 491],
  'M Mode One Push AE': [343, 341, 344], 'Four-way Controller': [281, 279], 'Touch AF': [472, 473, 474, 57, 471], Grid: [367, 366], Level: [409, 408], 'Level Position': [406, 407], Sound: [267, 268], 'Airplane Mode': [482, 481],
  HDF: [3, 2], 'Red Filter': [6, 5], 'Electronic Shutter': [75, 77, 78], 'Outdoor View Setting': [402, 401, 400, 399, 397, 398], 'White Balance': [213, 214, 215, 219, 225, 216, 220, 222, 223, 221, 226, 218, 224, 217, 10, 11, 12],
  Drive: [164, 173, 671, 673, 672, 674], 'Self-timer': [541, 500, 501], 'Wi-Fi': [180, 181, 182, 183, 155], Battery: [261, 262, 263, 260, 264, 265, 266, 258, 259], 'Playback editing': [436, 437, 438, 439, 440, 441, 442, 443, 444, 445, 446, 447, 448],
};
const FILES = [['1.20', process.env.GRMOD_GR4_120_FIRMWARE, install120], ['1.21', process.env.GRMOD_GR4_121_FIRMWARE, install121]] as const;
for (const [release, path, install] of FILES) describe.skipIf(!path || !existsSync(path))(`GR IV ${release}`, () => {
  it('Modern: no icon is left on a tile, every value has a picture of its own', async () => {
    const eng = await Engine.open(new Uint8Array(readFileSync(path!)));
    const built = await eng.buildFirmware([], [], [], { theme: 'modern' });
    expect((await eng.inspect(built.file)).verified).toBe(true);
    const d = new fw.Firmware(built.file).decoded, S = Object.fromEntries(fw.sectionsOf(d).map((x) => [x.name, Buffer.from(d.buffer, d.byteOffset + x.offset, x.size)]));
    const word = (a: number) => S.RTOS.readUInt32LE(a - 0x53000000), table = install.UI_SKIN_LAST_CATALOG_REPORT!.catalogAddress, assets = install.UI_SKIN_LAST_ASSETS;
    const image = (id: number) => { const p = word(table + id * 4), w = word(p) >>> 16, h = word(p + 4) & 0xffff, from = word(p + 8) * 4; return { w, h, px: new Uint8Array(S.ICONBIN.subarray(from, from + w * h * 4)) }; };
    for (const name of Object.keys(assets)) if (/^icon-\d+-(light|dark|menu-light)$/.test(name)) { const a = image(assets[name].id); expect(modernTileImages(1, a.w, a.h, a.px), name).toBeUndefined(); }
    for (const [setting, ids] of Object.entries(LISTS)) for (const state of ['light', 'dark']) {
      const seen = new Map<string, number>();
      for (const id of ids) {
        const a = assets[`icon-${id}-${state}`];
        if (!a || [329, 330].includes(id)) continue; // On and Off are drawn as switches
        const px = image(a.id).px, key = Buffer.from(px).toString('base64');
        expect(px.some((v, i) => i % 4 === 3 && v > 0), `${setting}: ${id} ${state} is empty`).toBe(true);
        expect(seen.get(key), `${setting}: ${id} looks as another value, ${state}`).toBeUndefined();
        seen.set(key, id);
      }
    }
    // AE Lock: the theme's own "AEL"
    expect(Buffer.from(image(assets['icon-340-light'].id).px).equals(Buffer.from(cameraImage(340, 'light', 40, 40, new Uint8Array(6400), { i: [2, 0, 0, 0] } as never).pixels))).toBe(true);
  }, 600_000);
});
