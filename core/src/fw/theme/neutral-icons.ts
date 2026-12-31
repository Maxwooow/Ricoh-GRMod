// SPDX-License-Identifier: GPL-2.0-only
/** The Modern theme has an image of its own for the live view, the menu, the selected row, the value column and each distance
 * from the wheel's selection. 46 icons have a Simplified Chinese caption drawn into some of them. This module makes the same
 * states without a caption, for every other camera language, out of the theme's own images: the live view's badge (Vi, Posi,
 * Std ..: the abbreviations of the camera's own icons) or the unselected pictogram. Only the badges keep their Chinese images,
 * for a camera set to Simplified Chinese (uiskin/captions.ts); the pictograms' captions are not used in any language: three
 * named another setting and two were cut off, and the camera has the names as text. By HearthOfEmbers (pull request #99). */
import { THEME_EXTRA, THEME_ICONS, THEME_MENU, themePixels, type ThemeImage } from './modern-data';
import { ratioInk } from './ratio-digits';

export interface MenuImage {
  name: string;
  width: number;
  height: number;
  pixels: Uint8Array;
  ink: number[];
}

// In these families all the menu states differ from the live-view badge.
const badges = new Set([19, 29, 30, 231, 377, 381, 382, 383, 384, 385, 386, 387, 601, 780]);
// These have a Chinese caption only on the white selection bar. Use the
// unselected pictogram, with dark ink. Leave language picker flags/text alone.
const captions = new Set([
  38, 87, 355, 356, 357, 358, 359, 360, 362, 363, 364, 490, // AF, MF, Snap
  205, 206, 337, 339, // flash
  213, 214, 215, 216, 217, 219, 220, 221, 222, 223, 224, 225, 226, // white balance
  597, 598, 600, // metering
]);

// Same steps as wheel-alpha-ids.ts and design.json. Suffixes are resource names.
const wheelOpacity: Record<string, number> = { 'light-a75': 217, 'light-a50': 153, 'light-a32': 115, 'light-a18': 77 };

/** Convert a white-on-transparent icon into a mask. Black drop shadows have
 * zero coverage. Keep the orange Halation dot when changing the ink colour. */
function compactInk(source: ThemeImage): { mask: Uint8Array; orange?: Uint8Array } {
  const rgba = themePixels(source);
  const mask = new Uint8Array(source.w * source.h);
  const orange = source.n === 'icon-780-light' ? new Uint8Array(mask.length) : undefined;
  for (let i = 0; i < mask.length; i++) {
    const p = i * 4;
    mask[i] = Math.round(rgba[p] * rgba[p + 3] / 255);
    if (orange && rgba[p] > rgba[p + 2] + 32) orange[i] = 1;
  }
  return { mask, orange };
}

/** Menu artwork starts at the left ink edge. Live-view artwork stays centered.
 * Dark variants are composited over the solid white focus bar, as in Modern. */
function paint(id: number, state: string, width: number, height: number, mask: Uint8Array, orange?: Uint8Array, centred = false): MenuImage {
  const dark = state === 'dark' || state === 'value-dark';
  const value = state === 'value' || state === 'value-dark';
  const alpha = wheelOpacity[state] ?? 255;
  const shiftY = alpha < 255 ? -2 : 0;
  const pixels = new Uint8Array(width * height * 4);
  let left = width, top = height, right = 0, bottom = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % width, y = Math.floor(i / width);
    left = Math.min(left, x); right = Math.max(right, x + 1);
    top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  if (right <= left || top + shiftY < 0) throw new Error('invalid caption-free icon ' + id);
  const shiftX = state === 'light' || centred ? 0 : -left;
  const ink = [left + shiftX, top + shiftY, right + shiftX, bottom + shiftY];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const p = (i + shiftY * width + shiftX) * 4;
    const a = mask[i] / 255;
    const tone = value ? 102 : 20;
    const channel = dark ? Math.round(255 - (255 - tone) * a) : value ? 164 : 255;
    pixels[p] = orange?.[i] ? 255 : channel;
    pixels[p + 1] = orange?.[i] ? 142 : channel;
    pixels[p + 2] = orange?.[i] ? 0 : dark ? Math.round(255 - (253 - tone) * a) : value ? 165 : 255;
    pixels[p + 3] = dark ? 255 : Math.round(a * alpha);
  }
  return { name: 'icon-' + id + '-' + state, width, height, pixels, ink };
}

/** A badge (an Image Control look, Halo): its image with the Chinese name stays, for Simplified Chinese. */
export const isBadgeImage = (name: string): boolean => badges.has(Number(/^icon-(\d+)-/.exec(name)?.[1]));

/** The caption-free image for a theme image that has a caption, else undefined. */
export function neutralMenuImage(name: string): MenuImage | undefined {
  const match = /^icon-(\d+)-(menu-light|dark|value|value-dark|light-a(?:75|50|32|18))$/.exec(name);
  if (!match) return;
  const id = Number(match[1]), state = match[2];
  const badge = badges.has(id);
  if (!badge && !(captions.has(id) && (state === 'dark' || state === 'value-dark'))) return;
  const source = !badge ? THEME_MENU.find((a) => a.n === 'icon-' + id + '-menu-light')
    : id === 780 ? THEME_EXTRA.find((r) => r.native === id)?.light
    : THEME_ICONS.find((r) => r.native === id)?.variants.find((v) => v.variant === 'light');
  if (!source || source.p === undefined || !source.w || !source.h) throw new Error('missing caption-free source ' + id);
  const { mask, orange } = compactInk(source as ThemeImage);
  return paint(id, state, source.w, source.h, mask, orange);
}

/** An added ratio's icon in the states of the theme's own 3:2 and 16:9. */
export function modernRatioImages(id: number, label: string): MenuImage[] {
  const mask = ratioInk(label);
  return ['light', 'dark', 'menu-light', ...Object.keys(wheelOpacity)].map((state) => paint(id, state, 60, 40, mask));
}

/** The colour of the theme's menu page: 32 at the top, 24 at the bottom. */
const MENU_PAGE = [28, 28, 29];
/** The glyph of an icon that GR Mod draws as the camera draws its menu icons: on a dark tile (53, 53, 54) with a grey frame
 * (128) one pixel wide and nothing around it. The coverage of white over the tile; the date imprint's digits are orange.
 * undefined when the image is not such a tile. */
function tileInk(width: number, height: number, rgba: Uint8Array): { mask: Uint8Array; orange: Uint8Array } | undefined {
  const at = (x: number, y: number) => (y * width + x) * 4;
  const is = (x: number, y: number, r: number, b: number) => { const p = at(x, y); return rgba[p] === r && rgba[p + 1] === r && rgba[p + 2] === b && rgba[p + 3] === 255; };
  let x0 = 0, y0 = 0;
  while (x0 < width && !rgba[at(x0, height >> 1) + 3]) x0++;
  while (y0 < height && !rgba[at(width >> 1, y0) + 3]) y0++;
  const x1 = width - 1 - x0, y1 = height - 1 - y0;
  if (x1 - x0 < 8 || y1 - y0 < 8 || !(is(x0 + 1, y0 + 1, 53, 54) || is(x1 - 1, y0 + 1, 53, 54))) return; // (a struck-through icon's line starts in a corner)
  const mask = new Uint8Array(width * height), orange = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = at(x, y);
    if (x < x0 || x > x1 || y < y0 || y > y1) { if (rgba[p + 3]) return; continue; }
    if (x === x0 || x === x1 || y === y0 || y === y1) { if (!is(x, y, 128, 128)) return; continue; }
    if (rgba[p + 3] !== 255) return;
    if (rgba[p] > rgba[p + 2] + 32) { mask[p >> 2] = 255; orange[p >> 2] = 1; }
    else mask[p >> 2] = Math.max(0, Math.round((rgba[p] - 53) * 255 / 202));
  }
  return { mask, orange };
}

/** An addition's icon without its tile, for the theme. The glyph is the addition's own, pixel for pixel and at its place in the image,
 * soft edges included. An ADJ function's (`adj`) is as grey as the theme's own functions are, and has a state for the ADJ strip, blended over the strip's glass (wheel.ts); the others,
 * more than sixty and in menus only, have two, to keep the file small: on the menu's page and on the white selection. */
export function modernTileImages(id: number, width: number, height: number, rgba: Uint8Array, adj = false): MenuImage[] | undefined {
  const ink = tileInk(width, height, rgba);
  return ink && tileStates(id, width, height, ink, adj);
}
function tileStates(id: number, width: number, height: number, ink: { mask: Uint8Array; orange: Uint8Array }, adj: boolean): MenuImage[] {
  const greys: Record<string, number> = adj ? { 'menu-light': 165, value: 112, strip: 183 } : { light: 255 };
  return ['light', 'dark', ...(adj ? ['value-dark', 'menu-light', 'value', 'strip'] : [])].map((state) => {
    const grey = greys[state];
    if (grey === undefined) return paint(id, state, width, height, ink.mask, ink.orange, true);
    const image = { ...paint(id, 'light', width, height, ink.mask, ink.orange, true), name: `icon-${id}-${state}` };
    onPage(image, ink.orange, grey, state !== 'strip');
    return image;
  });
}
/** The glyph in `grey`, composed with the menu page's colour or, for the strip, left to be blended. */
function onPage(image: MenuImage, orange: Uint8Array, grey: number, compose: boolean): void {
  // The camera's bitmap writer puts an image's opacity in place of the menu's own, so a soft edge would let through what lies under
  // the menu: on the menu's dark page the glyph is composed with the page's colour, as the dark states are with white.
  for (let p = 0; p < image.pixels.length; p += 4) {
    const a = image.pixels[p + 3] / 255;
    if (!a) continue;
    for (let c = 0; c < 3; c++) {
      const tone = orange[p >> 2] ? image.pixels[p + c] : grey;
      image.pixels[p + c] = compose ? Math.round(MENU_PAGE[c] + (tone - MENU_PAGE[c]) * a) : tone;
    }
    if (compose) image.pixels[p + 3] = 255;
  }
}

/** Outdoor View Setting (an ADJ function, one of the five of the movie modes) and its values -1, -2, Off, +1, +2, Auto. The theme's own
 * pictures of them are of other settings: "HDR" for the function and a flash with numbers for the values, three of them with
 * the wrong one (-2 as -1, Off as -2). They are drawn from the camera's icons instead: the sun, the moon and the star. */
export const OUTDOOR_ICON = 396, OUTDOOR_VALUE_ICONS: readonly number[] = [397, 398, 399, 400, 401, 402];
/** Those icons in the theme's states, from the camera's icon. The function's sun stands in the corner of its tile: without the tile, in the middle. */
export function outdoorImages(id: number, width: number, height: number, rgba: Uint8Array): MenuImage[] {
  const ink = tileInk(width, height, rgba);
  if (!ink) throw new Error('theme: not a tile, icon ' + id);
  if (id === OUTDOOR_ICON) return tileStates(id, width, height, { ...ink, mask: centre(ink.mask, width, height) }, true);
  return ['light', 'dark', 'menu-light', ...Object.keys(wheelOpacity)].map((state) => {
    const image = paint(id, state, width, height, ink.mask);
    if (state === 'menu-light') onPage(image, ink.orange, 255, true);
    return image;
  });
}
function centre(mask: Uint8Array, width: number, height: number): Uint8Array {
  let left = width, top = height, right = 0, bottom = 0;
  mask.forEach((v, i) => { if (v) { const x = i % width, y = Math.floor(i / width); left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); } });
  const out = new Uint8Array(mask.length), dx = Math.floor((width - right + left) / 2) - left, dy = Math.floor((height - bottom + top) / 2) - top;
  mask.forEach((v, i) => { if (v) out[i + dy * width + dx] = v; });
  return out;
}
