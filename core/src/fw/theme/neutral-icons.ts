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
  const pixels = new Uint8Array(width * height * 4);
  let left = width, top = height, right = 0, bottom = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % width, y = Math.floor(i / width);
    left = Math.min(left, x); right = Math.max(right, x + 1);
    top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  const shiftY = alpha < 255 ? -Math.min(2, top) : 0;
  if (right <= left) throw new Error('invalid caption-free icon ' + id);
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

/** Icons that the theme drew as something else than the camera's icon says, or that it left on the camera's dark tile: drawn from the
 * camera's own pixels, in the theme's states. `base`: the level of the dark tile inside an icon that is more than one tile.
 * `art`: the theme's own picture of another icon with the right words. `scale`: drawn smaller. `soft`: as grey in the live view as the theme had it. */
export const CAMERA_ICONS: ReadonlyMap<number, { base?: number; art?: number; soft?: boolean; scale?: number }> = new Map<number, { base?: number; art?: number; soft?: boolean; scale?: number }>([
  ...[57, 471, 472, 473, 474, // Touch AF: "AF" and a hand for two values, a pencil for Off
    75, 76, 77, 78, // Electronic Shutter: On and High Speed Only the same
    79, 80, 81, // Capture Destination: Save to Both as "to IN", both orders of Sequential the same
    264, 265, 266, // the battery's eco leaf as the charging flash
    461, 462, // Auto Cancel SR: Off as "Auto On"
    228, 229, 316, 317, 318, 319, 320, 321, 322, 323, // Highlight / Shadow Correction: Auto of another family, the rest tangled outlines
    251, 252, // AF Assist Light as a crosshair
    121, 122, 137, 138, 139, 140, 174, 175, 176, 177, 459, 594, 687, 691, // keys and dials in the hints
    442, 447, 448, 507, 513, // RAW Development, White Balance adjustment, Base Adjustment ..: without their arrow or slider
    480, 481, 482, 488, 489, // Airplane Mode Off not struck out, half a leaf, "cancel at power off" On as grey as Off
    597, 598, 599, 600, // Multi-segment as a chip
    602, 670, 671, 685, 686, // edit, copyright, bracketing, the two folders
    74, 88, 372, 373, 622, 695, 696, 697, // the camera's pictures, without the key that is meant
    403, 404, 405, 419, 439, 463, 464, 465, 466, // left on the tile
  ].map((id) => [id, {}] as [number, object]),
  ...[180, 181, 182, 183, 483, 487].map((id) => [id, { soft: true }] as [number, object]), // Wi-Fi: no signal as switched off; with the airplane and the eco leaf of the live view
  ...[48, 49, 347, 352, 484, 485, 486, 67, 69, 111, 112, 113].map((id) => [id, { base: 54 }] as [number, object]), // "to BW" Off not struck out, the four-way's switch, to Tracking AF; the eco leaf; three of the playback menu's five big ones left in a frame
  [340, { art: 666 }], // AE Lock as "AFL"
  [371, { scale: 0.7 }], // the return arrow, close behind "MENU": as wide as the camera's it would touch it
]);
/** Coverage of white (and the colour of coloured ink) in a camera icon: over its tile, else over black and its black outline. */
function cameraInk(width: number, height: number, rgba: Uint8Array, base?: number): { mask: Uint8Array; tint: Map<number, number[]> } {
  const tile = base === undefined ? tileInk(width, height, rgba) : undefined, tint = new Map<number, number[]>();
  if (tile && !tile.orange.some((v) => v)) return { mask: tile.mask, tint };
  const mask = new Uint8Array(width * height), low = base ?? 0;
  for (let i = 0; i < mask.length; i++) {
    const [r, g, b, a] = rgba.subarray(i * 4, i * 4 + 4), top = Math.max(r, g, b);
    const x = i % width, y = Math.floor(i / width);
    if (low && ((r === 128 && g === 128 && b === 128) || x < 2 || y < 2 || x > width - 3 || y > height - 3)) continue; // a tile's frame
    mask[i] = Math.max(0, Math.round((top - low) * 255 / (255 - low) * a / 255));
    if (mask[i] && top - Math.min(r, g, b) > 24) tint.set(i, [r, g, b].map((v) => Math.round(v * 255 / top)));
  }
  return { mask, tint };
}
/** A mask drawn smaller about the middle: every new pixel the mean of what it covers. */
function shrink(mask: Uint8Array, width: number, height: number, by: number): Uint8Array {
  const out = new Uint8Array(mask.length), N = 8;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const u = Math.floor((x + (i + 0.5) / N - width / 2) / by + width / 2), v = Math.floor((y + (j + 0.5) / N - height / 2) / by + height / 2);
      if (u >= 0 && v >= 0 && u < width && v < height) sum += mask[v * width + u];
    }
    out[y * width + x] = Math.round(sum / N / N);
  }
  return out;
}
/** Where the ink of a theme image begins: seen, not from its notes, which count the shadow. */
function inkLeft(a: ThemeImage, dark: boolean): number {
  const px = themePixels(a);
  for (let x = 0; x < a.w; x++) for (let y = 0; y < a.h; y++) {
    const p = (y * a.w + x) * 4;
    if (px[p + 3] > 40 && (dark ? Math.min(px[p], px[p + 1], px[p + 2]) < 200 : Math.max(px[p], px[p + 1], px[p + 2]) > 60)) return x;
  }
  return 0;
}
/** The theme's image stands where its live-view one does, rather than at the left edge. */
function inPlace(a: ThemeImage, state: string, light?: ThemeImage): boolean {
  if (!light || light.p === undefined || a.p === undefined) return false;
  const own = inkLeft(a, state === 'dark' || state === 'value-dark');
  return Math.abs(own - inkLeft(light, false)) < own;
}
const lightOf = (id: number) => THEME_ICONS.find((r) => r.native === id)?.variants.find((v) => v.variant === 'light');
/** The theme has this picture for the live view (`light`) too. */
const sharesLight = (id: number, a: ThemeImage): boolean => a.p !== undefined && a.p === lightOf(id)?.p;
/** One state of such an icon. `like`: the theme's image that it takes the place of (undefined: the theme has none). */
export function cameraImage(id: number, state: string, width: number, height: number, rgba: Uint8Array, like?: ThemeImage): MenuImage {
  const how = CAMERA_ICONS.get(id)!;
  // Where the theme has one picture for the live view and the menu, so do these. (One for the light selection too would not be seen there: the theme's had a black edge.)
  const light = lightOf(id);
  if (state === 'menu-light' && like && sharesLight(id, like)) return { ...cameraImage(id, 'light', width, height, rgba, light as ThemeImage), name: `icon-${id}-${state}` };
  const art = how.art === undefined ? undefined : THEME_ICONS.find((r) => r.native === how.art)?.variants.find((v) => v.variant === 'light');
  const { mask: full, tint } = art ? { mask: compactInk(art as ThemeImage).mask, tint: new Map<number, number[]>() } : cameraInk(width, height, rgba, how.base);
  const mask = how.scale ? shrink(full, width, height, how.scale) : full;
  const image = paint(id, state, width, height, mask, undefined, !like || !!how.scale || inPlace(like, state, light as ThemeImage | undefined));
  let grey = 255;
  if (how.soft && state === 'light' && like) {
    const own = themePixels(like);
    grey = 0;
    for (let p = 0; p < own.length; p += 4) if (own[p + 3] > 200) grey = Math.max(grey, own[p]);
    for (let p = 0; p < image.pixels.length; p += 4) if (image.pixels[p + 3]) image.pixels.fill(grey, p, p + 3);
  }
  const page = state === 'menu-light' || state === 'value' || (!like && state === 'light'), dark = state === 'dark' || state === 'value-dark';
  if (page) onPage(image, new Uint8Array(mask.length), state === 'value' ? 164 : 255, true);
  if (tint.size) {
    const first = mask.findIndex((v) => v > 0), left = mask.reduce((l, v, i) => v ? Math.min(l, i % width) : l, width);
    const by = (image.ink[1] - Math.floor(first / width)) * width + image.ink[0] - left;
    for (const [i, colour] of tint) {
      const p = (i + by) * 4, a = mask[i] / 255;
      colour.forEach((v, c) => { image.pixels[p + c] = dark ? Math.round(255 - (255 - v) * a) : page ? Math.round(MENU_PAGE[c] + (v - MENU_PAGE[c]) * a) : v; });
    }
  }
  return image;
}

/** The scales under the parameters of an image control, a filter or a bracket: 400 (280, 284) x 60 (50), a line for the marker with labels or a colour
 * ramp over it. The theme's lines stood at different heights, some through the labels, half of the ramps were gone, and one, two and three bars were all three. */
export const SCALE_ICONS: readonly number[] = [13, 20, 21, 22, 23, 24, 25, 26, 27, 28, 47, 59, 68, 195, 197, 198, 201, 209, 210, 211, 212, 604, 605, 606, 607, 608, 609, 610, 611, 612, 613, 614, 615, 616, 617];
/** The theme's empty panel, white at 16 % or the light one of the selected row, out of its own scales of the usual size: at every point the one with
 * the least ink. The line of the light ones is always in the same rows: between those above and below it. */
function scalePanel(dark: boolean): Uint8Array {
  const all = SCALE_ICONS.filter((id) => id < 600).map((id) => THEME_ICONS.find((r) => r.native === id)!.variants.find((v) => v.variant === (dark ? 'dark' : 'light')) as ThemeImage).filter((a) => a.w === 400 && a.h === 60).map((a) => themePixels(a));
  const out = all[0].slice(), W = 400 * 4;
  for (const px of all) for (let p = 0; p < out.length; p += 4) {
    if (dark ? px[p + 3] === 255 && Math.min(px[p], px[p + 1], px[p + 2]) > Math.min(out[p], out[p + 1], out[p + 2]) : px[p + 3] < out[p + 3]) out.set(px.subarray(p, p + 4), p);
  }
  if (dark) for (let y = 35; y < 45; y++) for (let x = 0; x < W; x++) out[y * W + x] = Math.round((out[34 * W + x] * (45 - y) + out[45 * W + x] * (y - 34)) / 11);
  return out;
}
const panels = new Map<boolean, Uint8Array>();
/** A scale with everything of the camera's, where the camera has it, on the theme's panel: lines and labels in the theme's ink, colours and ramps as they are. */
export function scaleImage(id: number, state: string, width: number, height: number, rgba: Uint8Array): MenuImage {
  const dark = state === 'dark';
  let panel = panels.get(dark);
  if (!panel) panels.set(dark, panel = scalePanel(dark));
  const pixels = new Uint8Array(width * height * 4), tiles = id < 47, under0 = id === 197 ? 0 : 191; // the camera's own panel: black at 75 %, or none
  const ramp = Array.from({ length: height >> 1 }, (_, y) => { let n = 0; for (let x = 30; x < width - 30; x++) if (rgba[(y * width + x) * 4 + 3] === 255) n++; return n > (width - 60) * 0.9; });
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (y * width + x) * 4, py = y < height >> 1 ? y : 60 - height + y, px = x < width >> 1 ? x : 400 - width + x, q = (py * 400 + px) * 4;
    const rgb = rgba.subarray(p, p + 3), alpha = rgba[p + 3], top = Math.max(...rgb), low = tiles && y < 36 ? 54 : 0; // (the labels' small tiles, without their fill)
    const own = top - Math.min(...rgb) > 24 || (ramp[y] && x >= 18 && x < width - 18);
    const a = own ? Math.max(0, (alpha - under0) / (255 - under0)) : Math.max(0, (top - low) / (255 - low)) * alpha / 255;
    const under = panel[q + 3] / 255, cover = a + under * (1 - a);
    if (!cover) continue;
    for (let c = 0; c < 3; c++) {
      const ink = own && a ? Math.min(255, rgb[c] * alpha / 255 / a) : dark ? 20 : 255;
      pixels[p + c] = Math.round((ink * a + panel[q + c] * under * (1 - a)) / cover);
    }
    pixels[p + 3] = Math.round(cover * 255);
  }
  return { name: `icon-${id}-${state}`, width, height, pixels, ink: [0, 1, width, height] };
}

/** Metering, an ADJ function: the theme has a camera in a frame. The camera's: the segments' ring, stacked. */
export const METERING_ICON = 249;
export function meteringImages(width: number, height: number, rgba: Uint8Array): MenuImage[] {
  const ink = tileInk(width, height, rgba);
  if (!ink) throw new Error('theme: not a tile, icon ' + METERING_ICON);
  return tileStates(METERING_ICON, width, height, ink, true);
}

/** Cross Processing (an Image Control look): the theme's badge said "Random" in every state and language. As the other looks' badges: the name's
 * abbreviation in the live view and in every language, the camera's Chinese name, 正负逆冲, for a camera set to Simplified Chinese (uiskin/captions.ts).
 * The letters: tools/theme/cross_badge.py. */
export const CROSS_ICON = 58;
const CROSS_LETTERS = {
  latin: { x: 10, y: 15, w: 36, h: 10, ink: 'AABUscywUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAI/+tIa2/4IAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPf9uAAAAfPwiAF8iRloAADRqWA0AAAAQW2s3AAAAEFtrNwAAmOEAAAAADF4gAP7B8bgAj/zH5uMlACDo17T4fAAg6Ne0+HwAwK8AAAAAAAAAAP68CQA8/1YACtG1AHT2BwBGZAB09gcARmQAwq0AAAAAAAAAAP5oAACD6wAAAHH5AET+sGIkAABE/rBiJAAAndwAAAAACk8cAP5mAACP3QAAAGL/CQBCod3/lgAAQqHd/5YARf9fAAAAcf4nAP5mAABl/BoAAJveABgwAAB8/xEYMAAAfP8RAJ78o3am/Y0AAP5mAAAN4MlYgPxoAHrzZEvB3gB682RLwd4AAABlwdy/XgAAAL9MAAAAH6Tax2EAAAB9z9mmIwAAfc/ZpiMA' },
  chinese: { x: 5, y: 13, w: 64, h: 16, ink: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAABwAAAAAAAAAAAAAAAAAAAAAAFQoAAAAHAAAAAAAAAAAAAAAADxkIAAAAAAAIEBAQEBAQEBAQEBAQEAAAAAAACeTkMwAAAAAAAAAAABdXAAAAS/SjAAAO7s4SAAAAAAAAAAAAAJn/VgAAAAAAgP////////////////8hAAAAAIP/9ImIiIokAAAAAADQ/30AAArY/1QAfv+YAAAASdw4AAAAAACZ/1YAAAAAAGjOzs7Oztz/887Ozs7OGwAAAD/7////////0gAAAAAAKev/bJet0/7ArfT/u61GAKT/908dPz8/sv+APz8/FgAAAAAAAABH/8AAAAAAAAAAACvs/2IAAAvf/0kAAAAAAAA70y7e////////////ZgAAl//ceP///////////1oAAAAAAAAAR//AAAAAAAAAADrq/+B5eXm0/+B5eWMAAAAAAAAADlU0AKX/RgBYTgAAAACOJHT/0q/f/8qv4v9aAAALrKEAAEf/wAAAAAAAAArW///////////////QAAALYGBgMyv/mwCl/0YA+t8AAAAAAAB0/28Amf9WAKH/WgAAEP/vAABH/+efn5+fMgAAGWvi/zowMDAwMFn/0AAAHP///4kr/5sApf9GAPrfAAAAAAAAdP9vAJn/VgCh/1oAABD/7wAAR////////1AAAAAA4v8NAHfHUAAy/9AAAAtmlf+JK/+7UMH/gFD83wAAAACDM3T/gB+l/2sfrP9aAAAQ/+8AAEf/0D8/Pz8UAAAAAOL/DQCu/1AAMv/QAAAAAE3/iSv//////////98AAAAo/Oh3////////////WgAAEP/vAABH/8AAAAAAAAAAAADi/w0A2v8oADL/0AAAAABN/4kPWlpq/vdbWlpOAAAArf+EdP/kz+z/38/t/1oAABD/7wAAR//AAAAAAAAAAAAA4v8NM//mAAAy/9AAAAAATf+JAAAKsf+aAAAAAAAAPv/yE0CNPQCZ/1YATHkrAAAQ/+8AAEf/wAAAAAAAAAAAAIaXINL/f52IPpd7AAAAAE7/ngBv4v/PEAAAAAAAANH/gwAAAAAAmf9WAAAAAAaAh//3gICj/9+AgICAgEoAAAAsgu3/vjTN//yrNgAAAEjm///GmveNDAAAAAUZKhjM7BAAAAAAAJn/VgAAAAAM//////////////////+TAKru///yggcAAEO///+8FBv6+Wto6P//9ejm6/X//6EAADQAAAAAAACZ/1YAAAAAAF9fX19fX19fX19fX19fNwBi1J9aDQAAAAAAAEPJbQAAiFgAAApdnL7Mz8vEu7BFAAAAAAAAAAAAlvtVAAAAAA==' },
};
/** The rounded frame of another badge, drawn `width` wide: its two ends, and the straight part between them. */
function badgeFrame(source: ThemeImage, width: number, top: number, bottom: number): Uint8Array {
  const mask = compactInk(source).mask, out = new Uint8Array(width * ICON_ROWS), end = 9;
  // the frame's line is one piece; the letters inside do not touch it
  const line = new Set<number>(), next = [(top + bottom >> 1) * source.w + mask.subarray((top + bottom >> 1) * source.w).findIndex((v) => v > 0)];
  while (next.length) {
    const p = next.pop()!;
    if (!mask[p] || line.has(p)) continue;
    line.add(p);
    for (const d of [-source.w - 1, -source.w, -source.w + 1, -1, 1, source.w - 1, source.w, source.w + 1]) next.push(p + d);
  }
  for (let y = top; y < bottom; y++) for (let x = 0; x < width; x++) {
    const from = y * source.w + (x < end ? x : x >= width - end ? source.w - width + x : end);
    if (y < source.h && line.has(from)) out[y * width + x] = mask[from];
  }
  return out;
}
const ICON_ROWS = 40;
/** The badge in one of the theme's states; `chinese`: with the Chinese name (never in the live view, `light`). */
export function crossImage(state: string, chinese = false): MenuImage {
  const l = chinese ? CROSS_LETTERS.chinese : CROSS_LETTERS.latin, ink = Uint8Array.from(atob(l.ink), (c) => c.charCodeAt(0));
  const source = (chinese ? THEME_MENU.find((a) => a.n === 'icon-377-menu-light') : lightOf(385)) as ThemeImage; // 留银冲洗, four characters too; "Retro"
  const width = chinese ? source.w : source.w + 1;
  const mask = badgeFrame(source, width, chinese ? 7 : 9, chinese ? 33 : 31), left = (width - l.w) >> 1;
  for (let y = 0; y < l.h; y++) for (let x = 0; x < l.w; x++) if (ink[y * l.w + x]) mask[(l.y + y) * width + left + x] = ink[y * l.w + x];
  return paint(CROSS_ICON, state, width, ICON_ROWS, mask);
}
