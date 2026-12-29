// SPDX-License-Identifier: GPL-2.0-only
/** The Modern theme's icons with a caption drawn into them follow the camera's language (uiskin/captions.ts), and the added
 * ratios' icons have the states of the camera's own. Set GRMOD_GR4_120_FIRMWARE / GRMOD_GR4_121_FIRMWARE for the builds. */
import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { Engine, fw } from '../src';
import { modernRatioImages, neutralMenuImage } from '../src/fw/theme/neutral-icons';
import { THEME_ADDED, THEME_EXTRA, THEME_ICONS, THEME_MENU, themePixels, type ThemeImage } from '../src/fw/theme/modern-data';
import { ratioLabel } from '../src/fw/gr4v120/aspect/icon';
import * as skin120 from '../src/fw/gr4v120/aspect/uiskin/install';
import * as runtime120 from '../src/fw/gr4v120/aspect/uiskin/runtime';
// @ts-ignore 1.21's program: core/overlays.mjs
import * as skin121 from '../src/fw/gr4v121/aspect/uiskin/install';
// @ts-ignore 1.21's program: core/overlays.mjs
import * as runtime121 from '../src/fw/gr4v121/aspect/uiskin/runtime';

const LOOKS = [19, 29, 30, 231, 377, 381, 382, 383, 384, 385, 386, 387, 601];
const FOCUS = [38, 87, 355, 356, 357, 358, 359, 360, 362, 363, 364, 490];
const OTHERS = [205, 206, 337, 339, 213, 214, 215, 216, 217, 219, 220, 221, 222, 223, 224, 225, 226, 597, 598, 600];
const STEPS = ['light-a75', 'light-a50', 'light-a32', 'light-a18'];
const images: ThemeImage[] = [...THEME_ICONS.flatMap((r) => r.variants.flatMap((v) => [v as ThemeImage, ...(v.alpha ?? [])])), ...THEME_MENU,
  ...THEME_EXTRA.flatMap((r) => [r.light, r.dark, ...(r.menuLight ? [r.menuLight] : []), ...(r.alpha ?? [])]), ...THEME_ADDED].filter((a) => a.p !== undefined);

it('has a caption-free image for the captioned states of 46 icons and for nothing else', () => {
  const captioned = new Map<number, string[]>();
  for (const a of images) if (neutralMenuImage(a.n)) {
    const [, id, state] = /^icon-(\d+)-(.+)$/.exec(a.n)!;
    captioned.set(+id, [...(captioned.get(+id) ?? []), state]);
  }
  expect([...captioned.keys()].sort((a, b) => a - b)).toEqual([...LOOKS, ...FOCUS, ...OTHERS, 780].sort((a, b) => a - b));
  for (const id of LOOKS) expect(captioned.get(id), String(id)).toEqual(expect.arrayContaining(['menu-light', 'dark', ...STEPS]));
  for (const id of [...FOCUS, ...OTHERS]) expect(captioned.get(id)!.filter((s) => !['dark', 'value-dark'].includes(s)), String(id)).toEqual([]);
  // the live view's badges carry no caption, and the language list keeps its own names
  for (const n of ['icon-601-light', 'icon-361-dark', 'icon-575-dark', 'icon-514-light']) expect(neutralMenuImage(n), n).toBeUndefined();
});

it('draws an added ratio in the seven states of the camera\'s own', () => {
  for (const ratio of ['65:24', '2.39', '7:6', '1234567:1000000']) {
    const icons = modernRatioImages(723, ratioLabel(ratio));
    expect(icons.map((a) => a.name)).toEqual(['light', 'dark', 'menu-light', ...STEPS].map((s) => 'icon-723-' + s));
    expect(icons.map((a) => Math.max(...a.pixels.filter((_, i) => i % 4 === 3)))).toEqual([255, 255, 255, 217, 153, 115, 77]);
    for (const { ink } of icons) expect(ink[0] >= 0 && ink[2] <= 60 && ink[1] > 5 && ink[3] < 34).toBe(true);
  }
});

const releases = [
  ['1.20', process.env.GRMOD_GR4_120_FIRMWARE, skin120, runtime120],
  ['1.21', process.env.GRMOD_GR4_121_FIRMWARE, skin121, runtime121],
] as const;
for (const [release, path, skin, runtime] of releases) it.skipIf(!path || !existsSync(path))(`GR IV ${release}: the tables hold both sets, captioned rows first`, async () => {
  const engine = await Engine.open(new Uint8Array(readFileSync(path!)));
  const built = await engine.buildFirmware([], [{ name: 'Wide', ratio: '65:24' }], [], { theme: 'modern' });
  expect(await engine.inspect(built.file)).toMatchObject({ verified: true, theme: 'modern' });
  const decoded = new fw.Firmware(built.file).decoded;
  const section = (name: string) => { const s = fw.sectionsOf(decoded).find((f) => f.name === name)!; return Buffer.from(decoded.buffer, decoded.byteOffset + s.offset, s.size); };
  const rtos = section('RTOS'), icons = section('ICONBIN');
  const word = (a: number) => rtos.readUInt32LE(a - 0x53000000);
  const pixels = (id: number) => {
    const d = word(skin.UI_SKIN_LAST_CATALOG_REPORT!.catalogAddress + id * 4), at = word(d + 8) * 4;
    return icons.subarray(at, at + (word(d) >>> 16) * (word(d + 4) & 65535) * 4);
  };
  const symbols = runtime.UI_SKIN_LAST_RUNTIME_REPORT!.symbols as Record<string, number>;
  // what a lookup that starts at `table` finds: the first row with the icon's number
  const find = (table: string, stride: number, id: number, column: number) => {
    for (let a = symbols[table]; word(a); a += 4 * stride) if (word(a) === id) return pixels(word(a + 4 + 4 * column));
    throw new Error(`${table}: no icon ${id}`);
  };
  const theme = (n: string) => Buffer.from(themePixels(images.find((a) => a.n === n)!));
  const states = ['menu-light', 'dark', ...STEPS];
  for (const id of [...LOOKS, ...FOCUS, ...OTHERS]) states.forEach((s, k) => {
    // an icon without a step of its own is drawn with its menu image there (490)
    const own = `icon-${id}-${s}`, n = images.some((a) => a.n === own) ? own : `icon-${id}-menu-light`, plain = neutralMenuImage(n);
    expect(find('wheel05_variant_cn_table', 9, id, k).equals(theme(n)), 'zh-CN ' + n).toBe(true);
    expect(find('wheel05_variant_table', 9, id, k).equals(plain ? plain.pixels : theme(n)), n).toBe(true);
    if (k > 1) return;
    expect(find('icon_variant_cn_table', 3, id, k).equals(theme(n)), 'zh-CN ' + n).toBe(true);
    expect(find('icon_variant_table', 3, id, k).equals(plain ? plain.pixels : theme(n)), n).toBe(true);
  });
  expect(find('value_icon_cn_table', 3, 356, 1).equals(theme('icon-356-value-dark'))).toBe(true);
  expect(find('value_icon_table', 3, 356, 1).equals(neutralMenuImage('icon-356-value-dark')!.pixels)).toBe(true);
  // an icon without a caption and an added ratio: the same from both starts
  const ratio = modernRatioImages(723, '65:24');
  for (const start of ['wheel05_variant_cn_table', 'wheel05_variant_table']) states.forEach((s, k) => {
    expect(find(start, 9, 368, k).equals(theme('icon-368-' + s)), s).toBe(true);
    expect(find(start, 9, 723, k).equals(ratio.find((a) => a.name === 'icon-723-' + s)!.pixels), s).toBe(true);
  });
}, 240_000);
