// SPDX-License-Identifier: GPL-2.0-only
/** The Modern theme's icons with a caption drawn into them follow the camera's language (uiskin/captions.ts): the Image Control
 * badges have Chinese images for Simplified Chinese; the pictograms have the camera's own names as text. The added ratios' icons have the states of the camera's own. Set GRMOD_GR4_120_FIRMWARE / GRMOD_GR4_121_FIRMWARE for the builds. */
import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { Engine, fw } from '../src';
import { CAMERA_ICONS, CROSS_ICON, cameraImage, crossImage, isBadgeImage, modernRatioImages, neutralMenuImage } from '../src/fw/theme/neutral-icons';
import { THEME_ADDED, THEME_EXTRA, THEME_ICONS, THEME_MENU, themePixels, type ThemeImage } from '../src/fw/theme/modern-data';
import { ratioLabel } from '../src/fw/gr4v120/aspect/icon';
import { CAPTION_FONT, CAPTION_FONT_JA, CAPTION_LIST_WIDTH, CAPTION_TEXTS, ICON_CANVAS_H } from '../src/fw/gr4v120/aspect/uiskin/captions';
import * as skin120 from '../src/fw/gr4v120/aspect/uiskin/install';
import * as runtime120 from '../src/fw/gr4v120/aspect/uiskin/runtime';
// @ts-ignore 1.21's program: core/overlays.mjs
import * as skin121 from '../src/fw/gr4v121/aspect/uiskin/install';
// @ts-ignore 1.21's program: core/overlays.mjs
import * as runtime121 from '../src/fw/gr4v121/aspect/uiskin/runtime';

const LOOKS = [19, 29, 30, 231, 377, 381, 382, 383, 384, 385, 386, 387, 601];
const FOCUS = [38, 87, 355, 356, 357, 358, 359, 360, 362, 363, 364, 490];
const OTHERS = [205, 206, 337, 339, 213, 214, 215, 216, 217, 219, 220, 221, 222, 223, 224, 225, 226, 597, 598, 600];
const DRIVE = [164, 173, 671, 673, 672, 674], TOUCH = [472, 473, 474, 57, 471], OUTDOOR = [402, 401, 400, 399, 397, 398]; // in the camera's order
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

it('draws Cross Processing\'s badge as the other looks\' are drawn', () => {
  const states = ['light', 'dark', 'menu-light', ...STEPS], box = (n: string) => neutralMenuImage(n)!.ink;
  for (const s of states) {
    const latin = crossImage(s), at = s === 'light' ? [2, 9, 50, 31] : box('icon-385-' + s); // "Retro", a pixel narrower
    expect(latin.ink, s).toEqual([at[0], at[1], at[2] + 1, at[3]]);
    if (s === 'light') continue;
    const chinese = crossImage(s, true), other = images.find((a) => a.n === 'icon-377-' + s)!; // 留银冲洗, four characters as 正负逆冲
    expect([chinese.width, chinese.height], s).toEqual([other.w, ICON_CANVAS_H]);
    const rows = Array.from({ length: 40 }, (_, y) => y).filter((y) => chinese.pixels.subarray(y * chinese.width * 4, (y + 1) * chinese.width * 4).some((v, i) => i % 4 === 3 && v > 0));
    expect([rows[0], rows[rows.length - 1] + 1], s).toEqual(s.includes('-a') ? [5, 31] : [7, 33]);
  }
});

it('draws an added ratio in the seven states of the camera\'s own', () => {
  for (const ratio of ['65:24', '2.39', '7:6', '1234567:1000000']) {
    const icons = modernRatioImages(723, ratioLabel(ratio));
    expect(icons.map((a) => a.name)).toEqual(['light', 'dark', 'menu-light', ...STEPS].map((s) => 'icon-723-' + s));
    expect(icons.map((a) => Math.max(...a.pixels.filter((_, i) => i % 4 === 3)))).toEqual([255, 255, 255, 217, 153, 115, 77]);
    for (const { ink } of icons) expect(ink[0] >= 0 && ink[2] <= 60 && ink[1] > 5 && ink[3] < 34).toBe(true);
  }
});

/** The captioned image with the rows it was cut off by. */
const canvas = (a: ThemeImage) => { const b = Buffer.alloc(a.w * Math.max(a.h, ICON_CANVAS_H) * 4); b.set(themePixels(a)); return b; };
const middle = (pixels: Uint8Array, w: number, h: number) => {
  const rows = Array.from({ length: h }, (_, y) => y).filter((y) => pixels.subarray(y * w * 4, (y + 1) * w * 4).some((v, i) => i % 4 === 3 && v > 40));
  return (rows[0] + rows[rows.length - 1] + 1) / 2 - h / 2;
};

it('has captioned images at the height of the caption-free ones (an image is centred in its row by its height)', () => {
  let worst = 0, before = 0;
  for (const a of images) {
    const plain = neutralMenuImage(a.n);
    if (!plain) continue;
    const at = middle(canvas(a), a.w, Math.max(a.h, ICON_CANVAS_H)), free = middle(plain.pixels, plain.width, plain.height);
    // the pictogram and its caption together: within 2 px of the pictogram alone, and of the middle where the row is not a wheel step
    expect(Math.abs(at - free), a.n).toBeLessThanOrEqual(2);
    // (Halo's menu image is also its wheel step, 2 px high as those are)
    if (!/-a\d+$/.test(a.n) && a.n !== 'icon-780-menu-light') worst = Math.max(worst, Math.abs(at));
    before = Math.max(before, middle(themePixels(a), a.w, a.h));
  }
  expect(worst).toBeLessThanOrEqual(1.5);
  expect(before).toBe(4);
});

const releases = [
  ['1.20', process.env.GRMOD_GR4_120_FIRMWARE, skin120, runtime120],
  ['1.21', process.env.GRMOD_GR4_121_FIRMWARE, skin121, runtime121],
] as const;
for (const [release, path, skin, runtime] of releases) it.skipIf(!path || !existsSync(path))(`GR IV ${release}: the tables hold both sets, captioned rows first`, async () => {
  const raw = new Uint8Array(readFileSync(path!)), engine = await Engine.open(raw);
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
  // metering's are drawn from the camera's own icons (CAMERA_ICONS), in every language the same
  const camera = (n: string) => {
    const [, id, state] = /^icon-(\d+)-(.+)$/.exec(n)!, d = new fw.Firmware(raw).decoded, parts = Object.fromEntries(fw.sectionsOf(d).map((x) => [x.name, Buffer.from(d.buffer, d.byteOffset + x.offset, x.size)]));
    const at = (a: number) => parts.RTOS.readUInt32LE(a - 0x53000000), record = at((release === '1.20' ? 0x543b3100 : 0x543b4900) + 0x14280 + 4 * +id), from = at(record + 8) * 4;
    return Buffer.from(cameraImage(+id, state, 40, 40, new Uint8Array(parts.ICONBIN.subarray(from, from + 6400)), images.find((a) => a.n === n)!).pixels);
  };
  const theme = (n: string) => Buffer.from(themePixels(images.find((a) => a.n === n)!));
  const chinese = (n: string) => (isBadgeImage(n) && neutralMenuImage(n) ? canvas(images.find((a) => a.n === n)!) : neutralMenuImage(n) ? Buffer.from(neutralMenuImage(n)!.pixels) : theme(n));
  const states = ['menu-light', 'dark', ...STEPS];
  for (const id of [...LOOKS, ...FOCUS, ...OTHERS]) states.forEach((s, k) => {
    // an icon without a step of its own is drawn with its menu image there (490)
    const own = `icon-${id}-${s}`, n = images.some((a) => a.n === own) ? own : `icon-${id}-menu-light`, plain = neutralMenuImage(n);
    if (CAMERA_ICONS.has(id)) {
      const drawn = camera(n);
      for (const table of ['wheel05_variant_cn_table', 'wheel05_variant_table']) expect(find(table, 9, id, k).equals(drawn), table + ' ' + n).toBe(true);
      if (k <= 1) for (const table of ['icon_variant_cn_table', 'icon_variant_table']) expect(find(table, 3, id, k).equals(drawn), table + ' ' + n).toBe(true);
      return;
    }
    expect(find('wheel05_variant_cn_table', 9, id, k).equals(chinese(n)), 'zh-CN ' + n).toBe(true);
    expect(find('wheel05_variant_table', 9, id, k).equals(plain ? plain.pixels : theme(n)), n).toBe(true);
    if (k > 1) return;
    expect(find('icon_variant_cn_table', 3, id, k).equals(chinese(n)), 'zh-CN ' + n).toBe(true);
    expect(find('icon_variant_table', 3, id, k).equals(plain ? plain.pixels : theme(n)), n).toBe(true);
  });
  expect(find('value_icon_cn_table', 3, 387, 1).equals(chinese('icon-387-value-dark'))).toBe(true);
  expect(find('value_icon_cn_table', 3, 356, 1).equals(neutralMenuImage('icon-356-value-dark')!.pixels)).toBe(true);
  // no pictogram's captioned image is in the file, and every badge's is
  const kept = Object.keys(skin.UI_SKIN_LAST_ASSETS).filter((n) => n.startsWith('zh-CN:')).map((n) => +n.split('-')[2]);
  expect([...new Set(kept)].sort((a, b) => a - b)).toEqual([...LOOKS, CROSS_ICON].sort((a, b) => a - b));
  for (const n of ['icon-597-dark', 'icon-598-dark', 'icon-490-dark', 'icon-214-dark']) expect(icons.indexOf(theme(n).subarray(0, 4000 * 4)), n).toBe(-1);
  expect(find('value_icon_table', 3, 356, 1).equals(neutralMenuImage('icon-356-value-dark')!.pixels)).toBe(true);
  // the names drawn as text: which icon has which, in which languages (bit = the program's text row)
  const catalog = release === '1.20' ? 0x5440da00 : 0x5440f200, rows = new Map<number, [number, number]>();
  for (let a = symbols.wheel05_caption_table; word(a); a += 12) rows.set(word(a), [word(a + 4), word(a + 8)]);
  const text = (row: number, id: number) => {
    const d = word(word(catalog + 4 * row) + 4 * id) - 0x53000000;
    return rtos.subarray(rtos.readUInt32LE(d + 4) - 0x53000000).toString('utf16le', 0, 2 * (rtos[d] - 1));
  };
  expect([...rows.keys()].sort((a, b) => a - b)).toEqual([...FOCUS, ...OTHERS, 599, ...DRIVE, ...TOUCH, ...OUTDOOR].filter((id) => id !== 358).sort((a, b) => a - b));
  expect(rows.size).toBe(CAPTION_TEXTS.length);
  // a setting's values: a name each, in every language, none twice
  for (const ids of [DRIVE, TOUCH, OUTDOOR]) for (let l = 0; l < 21; l++) {
    const names = ids.map((id) => text(l, rows.get(id)![0]));
    expect(names.every((n) => n.length > 0) && new Set(names).size === ids.length, `${l}: ${names}`).toBe(true);
  }
  const zh = (id: number) => text(19, rows.get(id)![0]);
  expect(DRIVE.map(zh)).toEqual(['单张影像拍摄', '连拍', '包围拍摄', '多重曝光', '间隔拍摄', '间隔合成']);
  expect(TOUCH.map(zh)).toEqual(['对焦点移动', '对焦点移动+AF', '对焦点移动+AF+拍摄', '完全按下快拍', '关闭']);
  expect(OUTDOOR.map(zh)).toEqual(['自动', '+2', '+1', '关闭', '-1', '-2']);
  // Cross Processing's badge: Chinese for Simplified Chinese, "Cross" for the rest; the live view's is the same for all, as the other looks' are
  expect(text(19, 324)).toBe('正负逆冲'); // what the letters say (tools/theme/cross_badge.py)
  states.forEach((s, k) => {
    expect(find('wheel05_variant_cn_table', 9, CROSS_ICON, k).equals(crossImage(s, true).pixels), 'zh-CN ' + s).toBe(true);
    expect(find('wheel05_variant_table', 9, CROSS_ICON, k).equals(crossImage(s).pixels), s).toBe(true);
  });
  expect(pixels(CROSS_ICON).equals(crossImage('light').pixels)).toBe(true);
  // the hints' MENU key: six empty columns more than the theme's picture has, for the word after it
  for (const s of ['light', 'dark', 'menu-light']) {
    const own = images.find((a) => a.n === 'icon-511-' + s)!, a = skin.UI_SKIN_LAST_ASSETS['icon-511-' + s], px = pixels(a.id), was = themePixels(own);
    expect([a.width, a.height], s).toEqual([own.w + 6, own.h]);
    for (let y = 0; y < own.h; y++) {
      expect(px.subarray(y * a.width * 4, (y * a.width + own.w) * 4).equals(Buffer.from(was.subarray(y * own.w * 4, (y + 1) * own.w * 4))), `${s} row ${y}`).toBe(true);
      expect(px.subarray((y * a.width + own.w) * 4, (y + 1) * a.width * 4).every((v) => v === 0)).toBe(true);
    }
  }
  const all = 2 ** 21 - 1;
  for (const [icon, id, english] of CAPTION_TEXTS) {
    expect(rows.get(icon)![0]).toBe(id);
    expect(text(1, id)).toBe(english);
    if (icon !== 359 && icon !== 363) expect(rows.get(icon)![1], english).toBe(all);
  }
  expect(rows.get(359)![1] & (1 << 1 | 1 << 19)).toBe(1 << 19); // no "MF" beside MF; 手动对焦
  expect(rows.get(363)![1] & (1 << 1 | 1 << 19)).toBe(1 << 19); // no "Snap" beside Snap; 快拍
  expect(rows.get(363)![1] & 1).toBe(1); // スナップ
  expect([text(0, 167), text(18, 169), text(19, 169)]).toEqual(['オートWB(ウォーム優先)', '日光', '日光']);
  // what the pictures had wrong or cut off
  const cn = (icon: number) => text(19, rows.get(icon)![0]);
  expect([599, 597, 600, 598, 490, 214, 215].map(cn)).toEqual(['多分区', '中央重点', '重点', '高亮重点', '对焦优先', '自动白平衡（暖色优先）', '自动白平衡（白色优先）']);
  expect([CAPTION_FONT, CAPTION_FONT_JA, CAPTION_LIST_WIDTH]).toEqual([18, 20, 320]);
  // an icon without a caption and an added ratio: the same from both starts
  const ratio = modernRatioImages(723, '65:24');
  for (const start of ['wheel05_variant_cn_table', 'wheel05_variant_table']) states.forEach((s, k) => {
    expect(find(start, 9, 368, k).equals(theme('icon-368-' + s)), s).toBe(true);
    expect(find(start, 9, 723, k).equals(ratio.find((a) => a.name === 'icon-723-' + s)!.pixels), s).toBe(true);
  });
}, 240_000);
