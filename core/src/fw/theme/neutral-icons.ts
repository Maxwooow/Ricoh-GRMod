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
function paint(id: number, state: string, width: number, height: number, mask: Uint8Array, orange?: Uint8Array): MenuImage {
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
  const shiftX = state === 'light' ? 0 : -left;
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
