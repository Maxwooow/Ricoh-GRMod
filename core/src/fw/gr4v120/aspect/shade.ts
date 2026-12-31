// SPDX-License-Identifier: GPL-2.0-only
/**
 * Live view of an added ratio as a framing guide: the whole 3:2 frame stays visible and the part
 * outside the ratio is darkened, instead of the cropped live view with black bars. The photo is
 * cropped exactly as before.
 *
 * 1. The live view keeps its 3:2 picture. Every geometry hook of the added ratios stays as without
 *    the shade; instead the two places that turn the capture aspect into the live-view mode see 3:2
 *    for an added ratio: the capture aspect getter call (0x5377D960) in the live-view mode function
 *    (0x538B40E0) and in its mode check (0x53664424), the same two calls GRKit's Framing replaces on
 *    the GR IV for its own crops (runtime/framing.S, framing_live_mode / framing_live_check). The
 *    live-view mode is stored at +0x8D of the live-view controller, and every live-view and AF
 *    geometry hook of the added ratios takes its identity from that mode (screen rectangle, window
 *    selectors, source ROI, tracking, hardware mode, scalers), so all of them take the native 3:2
 *    branches. The photo keeps the added identity: its sizes, development crop (CommonProperty
 *    +0x7DA), screen and thumbnail crops, RAW and metadata read the capture aspect, not the
 *    live-view mode. (The first version, 06d653a on the ratio-shade branch, left out three crop
 *    hooks instead; on the camera the rest still cropped the window, and the AF route squeezed
 *    the 3:2 picture into it.)
 * 2. The darkening is drawn on the shooting screen's grid view (GridView, vtable 0x53ECEE00), with
 *    the UI's own rectangle fill (0x5323E1C0) in a half-transparent colour of the UI palette
 *    (0x540781EC) on the 32-bit OSD layer above the live view: colour 16 (0x80000000, black at
 *    half opacity, the value GRKit's mask writes) or 19 (0x40555555, grey at 25 %).
 *     - GridView constructor: the word store at 0x5359B780 clears +0xF4..+0xF7 (the native code
 *       clears +0xF4 / +0xF5 only), so +0xF6 starts at 0 in every grid view.
 *     - The live-view controller's UpdateViewGrid (0x531902F4) ends in SetVisible(grid, on) at
 *       0x53190318..CC. There it marks its grid view: +0xF6 = 1 | (grid lines on ? 2 : 0) |
 *       aspect << 2, and with an added ratio selected it keeps the view visible even with the
 *       grid off. When the aspect is not the one of the last mark, the view is invalidated
 *       (0x535ACCCC, as SetVisible does for a change), so that it is drawn again.
 *     - "Selected" is the capture aspect (CommonProperty +0x7DA, 0x5377D960), the one the
 *       live-view mode reads, not the user setting byte 0x49F: while a ratio is being chosen
 *       with ADJ the camera sets the capture aspect to the highlighted one (the factory ratios
 *       show their bars at once), and the user setting only on OK. With the setting byte
 *       (0.9.6 and before) an added ratio showed no shade until OK; the update hook is what
 *       makes the view drawn again, since an added ratio leaves the live-view mode at 3:2 and
 *       the camera has no other reason to redraw the grid (reported 2026-11-27).
 *     - GridView::Draw (vtable slot 19): for a marked view with an added ratio selected, fill
 *       the bands outside the ratio, centred on the
 *       canvas (width +0x18, height +0x1A of the drawing surface), then draw the grid
 *       lines only if they are on; otherwise the native Draw. With the grid off the view's line
 *       views (the diagonals, its children) keep the visibility of the last layout, because the
 *       camera hides the grid without laying it out; they are hidden while the base Draw draws
 *       the children, and put back.
 *     - The grid lines go in the photo's window too. The camera fits the grid view's frame
 *       (x, y, w, h at +0x30) to the live picture (UpdateViewGrid 0x53190264 -> 0x533AFBA4), so
 *       with the live view at 3:2 the frame is the whole picture and the lines would divide it,
 *       bands included. For the native Draw only, the frame is narrowed to the ratio and centred
 *       in it (the same fractions and rounding as the bands), then put back, together with the
 *       copy of it the base view Draw keeps at +0x44 (0x535AB3B4: +0x30 -> +0x44 when visible,
 *       +0x9E). The lines are the camera's own, drawn as for a picture of that shape.
 *     - The 4x4 style's diagonals are two line views inside the grid view (+0xEC, +0xF0), laid out
 *       by its layout (0x5359b944) corner to corner of the frame, (0,0)-(w,h) and (0,h)-(w,0), with
 *       0x5359191C (line view, p1, p2, thickness), not drawn by GridView::Draw: with the frame
 *       narrowed only for Draw they would be the whole picture's diagonals, cut at the window's
 *       edges. Both calls go through a wrapper that, with an added ratio selected, moves each point
 *       to the corner of the window (the same fractions and rounding as the bands, centred in the
 *       frame) before the line view's own setter. The layout runs whenever UpdateViewGrid sets the
 *       frame (slot 6 -> 7), so a change of ratio lays them out again.
 *     - The ADJ screen (0.9.7, GR IV 1.20 / 1.21 only; reported from a camera 2026-11-28: with the
 *       above alone an added ratio highlighted in the ADJ list still showed the whole 3:2 picture
 *       with nothing darkened, until OK). While the ADJ strip is open the shooting screen is not
 *       on the screen at all: AdjModeController is the application's current controller
 *       (0x5325E4B8), and the UI loop (0x5325E628) calls only the current controller's per-loop
 *       update (vtable +0x2C) and frame (+0x30), which renders that controller's own root view.
 *       So the shooting screen's UpdateViewGrid does not run there and its grid view is not
 *       drawn. The ADJ screen gets a grid view of its own: after the controller's constructor
 *       has bound its 39 views (0x531C1A60, made once), one more of the grid's kind (8, the
 *       whole screen) is made by the view factory, added to the root (+0x15C) and moved to the
 *       front of the root's children (a vector, +0xC..+0x10, drawn in order: the bands go under
 *       the strip, the list and the texts), laid out as the root's other children were when
 *       they were bound, and hidden. AdjModeController's per-loop update (its
 *       vtable slot +0x2C, the base class's empty function) becomes: mark that view
 *       1 | aspect << 2 (no grid lines there, as the camera has none on the ADJ screen), show it
 *       only while the capture aspect is an added ratio (never in movie mode), and invalidate
 *       it when the aspect changed. The Draw above then fills the bands on the ADJ screen as on
 *       the shooting screen. The view is found again as the root's first child with the grid
 *       view's vtable; nothing is kept in the controller.
 *     - Under what is drawn over the bands (0.9.7, GR IV 1.20 / 1.21 only; reported from a camera
 *       2026-11-28: dots around the "ISO AUTO" picture on a dark band, through which a bright
 *       live view showed). The UI draws by replacing pixels of the 32-bit layer, never by
 *       blending: a picture is copied pixel by pixel unless the pixel's alpha is the key
 *       (0x5323F864), so the half-transparent pixels of a picture's edge put on a band replace
 *       the band's and let more of the live view through than the band does; and when a single
 *       view is redrawn, the render first clears that view's last rectangle to the root's
 *       colour (0x535ACE9C), which takes the band away there too. So after the layer render has
 *       drawn a root, whole (0x535910AC + 0xD8) or in part (+ 0xF8), the bands of that root are
 *       gone over once more, pixel by pixel on the surface (its buffer +8, 32 bits when its
 *       format +2 is 5, width +0x18): a pixel with alpha 0 becomes the band's colour; a pixel
 *       with less alpha than the band is put over the band (alpha a + (255 - a) * band / 255,
 *       colours * a / that; the band is black); a pixel with at least the band's alpha is left
 *       alone, which is every pixel the first two cases have made and the band itself, so doing
 *       it again changes nothing. A root has bands when its first child is a grid view with the
 *       mark, shown, an added ratio is selected and the shade is not "none": the shooting
 *       screen's root and the ADJ screen's. The bands are the same rectangles as in Draw.
 * 3. Movies: the aspect setting stays the photos' in movie mode, and a movie is recorded at its own
 *    size, so in movie mode nothing of the added ratio is drawn (no bands, the grid lines and the
 *    diagonals on the whole picture, the view's visibility as the grid's). "Selected" is asked of
 *    the camera's own movie test, the one the Image Control screen asks for its photo / movie list
 *    (the setting root 0x53750008, its capture settings at +4, 0x5377CAB8 != 0).
 */
import { FirmwareError } from '../../types';
import { adr } from '../target';
import { assembleWords } from './arm';
import { Program } from './build';

const GRID_VTABLE = adr(0x53ecee00);
const GRID_DRAW_SLOT = GRID_VTABLE + 19 * 4;
const GRID_DRAW = adr(0x5359bb14);
const VIEW_BASE_DRAW = adr(0x535ab380);
const GRID_CTOR_CLEAR = adr(0x5359b780);
const SET_VISIBLE = adr(0x535acd84);
/** View: invalidate unless already invalid (+0xA0), as SetVisible does on a change. */
const INVALIDATE = adr(0x535acccc);
const UPDATE_GRID_VISIBLE = adr(0x53190318);
const FILL_FACTORY = adr(0x5323d7f0);
const FILL_GET = adr(0x5323d968);
const FILL_RECT = adr(0x5323e1c0);
const CAPTURE_ASPECT = adr(0x5377d960);
/** The setting root and its capture settings' movie test (non-zero in movie mode). */
const SETTING_ROOT = adr(0x53750008);
const IS_MOVIE = adr(0x5377cab8);
/** The capture aspect getter calls of the live-view mode function and of its mode check. */
const LIVE_MODE_CALLS = [adr(0x538b40e0), adr(0x53664424)] as const;
const MARK = 0xf6;
/** The view's frame (x, y, w, h), the base Draw's copy of it, and the visible flag. */
const FRAME = 0x30;
const DRAWN = 0x44;
const VISIBLE = 0x9e;
/** The grid view's two line views (the 4x4 style's diagonals), its children. */
const LINE_VIEWS = [0xec, 0xf0] as const;
/** The grid view's layout calls of the line views' point setter (the two diagonals). */
export const DIAGONAL_CALLS = [adr(0x5359ba3c), adr(0x5359ba7c)] as const;
const LINE_SET_POINTS = adr(0x5359191c);
/** The view factory ({u8 kind, s32 x, y, w, h}) and View::AddChild(parent, child); the grid view's kind. */
const VIEW_FACTORY = adr(0x535ad1b4);
const ADD_CHILD = adr(0x535ab428);
const GRID_KIND = 8;
/** A view's children: a vector of views, first at +0xC, end at +0x10 (the base Draw draws them in order). */
const CHILDREN = 0xc;
/** A view's vtable slot 10: lay the view out (its place on the screen, +0x30, from its frame +0x20 and its parent's place), as BindViews has the root do for its children. */
const LAYOUT_SLOT = 0x28;
/**
 * AdjModeController: the constructor's call that binds its views (0x531C1A60) and its last instruction before the
 * return (`mov r0, r4`, r4 the controller), its root view, its vtable's slot +0x2C (the per-loop update; slot 9,
 * +0x24, is at 0x53DC9DAC), which is the base class's empty function.
 */
const ADJ_BIND = adr(0x531c1a60);
const ADJ_CTOR_END = ADJ_BIND + 0x2c;
const ADJ_ROOT = 0x15c;
const ADJ_UPDATE_SLOT = adr(0x53dc9dac) + 8;
/**
 * The layer render (0x535910AC: a controller's frame has it draw a root that is invalid, whole, or whose children
 * are, in part): the branches to its common end after the whole root is drawn (+0xD8) and after the dirty children
 * are (+0xF8); r4 = the root there, whose drawing surface is at +0xEC.
 */
const RENDER = adr(0x535910ac);
const RENDER_END = RENDER + 0x60;
const RENDER_WHOLE_DONE = RENDER + 0xd8;
const RENDER_PART_DONE = RENDER + 0xf8;
const ROOT_SURFACE = 0xec;

/** How dark the part outside the photo is: UI palette colours 16 (black at 50 %) and 19 (grey at 25 %). */
export type ShadeTone = 'dark' | 'light';
export const SHADE_TONES: readonly ShadeTone[] = ['dark', 'light'];
const TONE_COLOUR: Readonly<Record<ShadeTone, number>> = { dark: 16, light: 19 };
/**
 * A shade chosen in the camera menu (GR IV 1.20 / 1.21, `viewmenu.ts`): a field of a setting byte
 * (bits `shift`.. of `byte`, `mask` wide) picks the colour, `colours[code]` a UI palette number,
 * 0 for no shade (the bands are not drawn; the grid lines still go in the photo's window).
 */
export interface ShadeSetting { byte: number; shift: number; mask: number; colours: readonly number[] }

function fail(message: string): never {
  throw new FirmwareError('unexpected-layout', message);
}

/** One rectangle: fill (x, y, w, h) held in r0..r3 unless w or h is not positive. Keeps r4-r11. Stack stays 8-byte aligned. */
function band(n: number, colour: number | null): string {
  // null: the colour chosen in the camera, at [sp+52].
  const load = colour === null ? 'ldr ip,[sp,#52]' : `mov ip,#${colour}`;
  return `cmp r2,#0;ble skip${n};cmp r3,#0;ble skip${n};` +
    `str r5,[sp];str r0,[sp,#4];str r1,[sp,#8];str r2,[sp,#12];str r3,[sp,#16];${load};str ip,[sp,#20];mov ip,#0;str ip,[sp,#24];str ip,[sp,#28];` +
    `bl #${FILL_FACTORY};bl #${FILL_GET};mov r1,sp;bl #${FILL_RECT};skip${n}:`;
}

/**
 * `get` maps an identity to its geometry row ({fx num, fx den, fy num, fy den, ...}) or 0; `scale` is r0 * r1 / r2
 * (both code of the ratios' Program). The checks read the image as it is now, after the other hooks.
 *
 * `note`: six RAM words for the zone metering display (`meterview.ts`, which draws its zones over the bands and has to
 * know them): each time a root's bands are gone over after a render, the band's ARGB, the photo window's top and
 * height, its left and width, and the root's surface; the first word 0 for a root without bands.
 */
export function installRatioShade(geometry: Program, get: number, scale: number, tone: ShadeTone | ShadeSetting = 'dark', note?: number): void {
  const p = new Program(geometry.patch);
  const word = (at: number): number => p.sourceWord(at);
  const setting = typeof tone === 'object' ? tone : null;
  const colour = setting ? null : TONE_COLOUR[tone as ShadeTone];
  if (colour === undefined) fail('unknown shade tone');
  if (setting && (setting.colours.length !== setting.mask + 1 || setting.colours.some((c) => !(Number.isInteger(c) && c >= 0 && c < 256)))) fail('bad shade setting');
  if (word(GRID_DRAW_SLOT) !== GRID_DRAW) fail('grid view Draw is not where it was expected');
  p.expect(GRID_CTOR_CLEAR, 'strb r5,[r4,#0xf4]', 'grid view constructor has changed');
  p.expect(UPDATE_GRID_VISIBLE, 'mov r1,r5', 'live-view grid update has changed');
  p.expect(UPDATE_GRID_VISIBLE + 12, `b #${SET_VISIBLE}`, 'live-view grid update tail has changed');
  p.expect(INVALIDATE, 'ldrb r3,[r0,#0xa0]', 'view invalidate has changed');
  for (const call of LIVE_MODE_CALLS) p.expect(call, `bl #${CAPTURE_ASPECT}`, 'live-view mode: capture aspect call has changed');
  p.expect(GRID_DRAW + 0x3c, `add r2,r0,#${FRAME}`, 'grid view Draw: the frame has moved');
  p.expect(VIEW_BASE_DRAW + 0x34, `add r3,r0,#${FRAME}`, 'view Draw: the frame has moved');
  p.expect(VIEW_BASE_DRAW + 0x3c, `add ip,r0,#${DRAWN}`, 'view Draw: the drawn frame has moved');
  p.expect(VIEW_BASE_DRAW, `ldrb r2,[r0,#${VISIBLE}]`, 'view Draw: the visible flag has moved');
  for (const call of DIAGONAL_CALLS) p.expect(call, `bl #${LINE_SET_POINTS}`, 'grid view layout: the diagonals have moved');

  // The live-view mode and its check: the capture aspect, with an added ratio read as 3:2 (0).
  // `get` uses r0 and ip only; r4 is kept for the caller.
  const live = p.emit(`push {r4,lr};bl #${CAPTURE_ASPECT};mov r4,r0;bl #${get};cmp r0,#0;movne r0,#0;moveq r0,r4;pop {r4,pc};`);
  for (const call of LIVE_MODE_CALLS) p.patch.setWord(call, assembleWords(`bl #${live}`, call)[0], 'live-view mode: added ratios as 3:2');

  // r0 = the capture aspect (the one highlighted while choosing with ADJ), or 0xFF in movie mode. Keeps r4-r11.
  const aspect = p.emit(`push {r4,lr};bl #${SETTING_ROOT};ldr r4,[r0,#4];mov r0,r4;bl #${IS_MOVIE};cmp r0,#0;movne r0,#0xff;bne done;mov r0,r4;bl #${CAPTURE_ASPECT};done:pop {r4,pc};`);
  // r0 = the geometry row of the selected still ratio, or 0 (also in movie mode). Keeps r4-r11.
  const selected = p.emit(`push {r4,lr};bl #${aspect};cmp r0,#0xff;moveq r0,#0;beq none;bl #${get};none:pop {r4,pc};`);

  // Constructor: clear +0xF4..+0xF7 (r5 = 0 there).
  p.patch.setWord(GRID_CTOR_CLEAR, assembleWords('str r5,[r4,#0xf4]', GRID_CTOR_CLEAR)[0], 'grid view constructor: clear the shade mark');

  // UpdateViewGrid tail: r6 = the grid view, r5 = grid on. Mark = 1 | 2 * grid on | aspect << 2 (6 bits;
  // movie mode 0x3F); a changed aspect invalidates the view.
  p.hook(UPDATE_GRID_VISIBLE,
    `push {r0,r2,r3,r4,ip,lr};bl #${aspect};mov r4,r0;cmp r5,#0;movne r0,#3;moveq r0,#1;orr r0,r0,r4,lsl #2;` +
    `ldrb r1,[r6,#${MARK}];strb r0,[r6,#${MARK}];eor r1,r1,r0;tst r1,#0xfc;beq same;mov r0,r6;bl #${INVALIDATE};` +
    `same:mov r0,#0;cmp r4,#0xff;beq vis;mov r0,r4;bl #${get};` +
    `vis:cmp r0,#0;mov r1,r5;movne r1,#1;pop {r0,r2,r3,r4,ip,lr};b #${UPDATE_GRID_VISIBLE + 4};`);

  // Draw(view = r0, context = r1).
  // Stack: [sp..+31] the fill's arguments, [sp+32..+47] the saved frame, [sp+48] the geometry row,
  // [sp+52] the colour chosen in the camera.
  const colours = setting ? p.blob(Uint8Array.from(setting.colours)) : 0;
  let d = 'push {r3-r11,lr};sub sp,sp,#56;mov r4,r0;mov r5,r1;';
  d += `ldrb r0,[r4,#${MARK}];tst r0,#1;beq native;bl #${selected};movs r7,r0;beq native;str r7,[sp,#48];`;
  if (setting) {
    d += `movw r0,#${setting.byte & 0xffff};movt r0,#${setting.byte >>> 16};ldrb r0,[r0];${setting.shift ? `mov r0,r0,lsr #${setting.shift};` : ''}and r0,r0,#${setting.mask};`;
    d += `movw r1,#${colours & 0xffff};movt r1,#${colours >>> 16};ldrb r0,[r1,r0];str r0,[sp,#52];cmp r0,#0;beq lines;`;
  }
  // Canvas size: width +0x18, height +0x1A of the drawing surface (the context itself, as in the
  // native fill); a missing height is width * 2 / 3.
  d += 'ldrh r8,[r5,#0x18];ldrh r9,[r5,#0x1a];cmp r8,#0;beq lines;';
  d += `cmp r9,#0;bne sized;mov r0,r8;mov r1,#2;mov r2,#3;bl #${scale};mov r9,r0;sized:`;
  // r10 = height of the ratio, r11 = its width, r6 = top band, ip-free: left band computed below.
  d += `mov r0,r9;ldr r1,[r7,#8];ldr r2,[r7,#12];bl #${scale};mov r10,r0;`;
  d += `mov r0,r8;ldr r1,[r7];ldr r2,[r7,#4];bl #${scale};mov r11,r0;`;
  d += 'sub r6,r9,r10;mov r6,r6,lsr #1;';
  // top, bottom (full width)
  d += 'mov r0,#0;mov r1,#0;mov r2,r8;mov r3,r6;' + band(1, colour);
  d += 'mov r0,#0;add r1,r6,r10;mov r2,r8;sub r3,r9,r1;' + band(2, colour);
  // left, right (between the bands)
  d += 'sub r7,r8,r11;mov r7,r7,lsr #1;';
  d += 'mov r0,#0;mov r1,r6;mov r2,r7;mov r3,r10;' + band(3, colour);
  d += 'add r0,r7,r11;mov r1,r6;sub r2,r8,r0;mov r3,r10;' + band(4, colour);
  // Grid lines only when the grid is on; the view is kept visible for the shade alone otherwise.
  // Then its line views (the diagonals, its children) keep the visibility of the last layout:
  // the camera does not lay the grid out when it hides it. So they are hidden while the base Draw
  // draws the children, and their flags are put back.
  d += `lines:ldrb r0,[r4,#${MARK}];tst r0,#2;bne fit;mov r0,#0;`;
  d += `ldr r6,[r4,#${LINE_VIEWS[0]}];cmp r6,#0;ldrbne r8,[r6,#${VISIBLE}];strbne r0,[r6,#${VISIBLE}];`;
  d += `ldr r7,[r4,#${LINE_VIEWS[1]}];cmp r7,#0;ldrbne r9,[r7,#${VISIBLE}];strbne r0,[r7,#${VISIBLE}];`;
  d += `mov r0,r4;mov r1,r5;bl #${VIEW_BASE_DRAW};`;
  d += `cmp r6,#0;strbne r8,[r6,#${VISIBLE}];cmp r7,#0;strbne r9,[r7,#${VISIBLE}];b done;`;
  // The lines in the window: save the frame, narrow it as the bands (r8 = width, r9 = height,
  // centred), run the native Draw, then put the frame back, and its copy at +0x44 if the base
  // Draw made one.
  d += 'fit:';
  for (let k = 0; k < 16; k += 4) d += `ldr r0,[r4,#${FRAME + k}];str r0,[sp,#${32 + k}];`;
  d += 'ldr r7,[sp,#48];';
  d += `ldr r0,[sp,#40];ldr r1,[r7];ldr r2,[r7,#4];bl #${scale};mov r8,r0;`;
  d += `ldr r0,[sp,#44];ldr r1,[r7,#8];ldr r2,[r7,#12];bl #${scale};mov r9,r0;`;
  d += `ldr r0,[sp,#40];sub r0,r0,r8;ldr r1,[sp,#32];add r0,r1,r0,lsr #1;str r0,[r4,#${FRAME}];`;
  d += `ldr r0,[sp,#44];sub r0,r0,r9;ldr r1,[sp,#36];add r0,r1,r0,lsr #1;str r0,[r4,#${FRAME + 4}];`;
  d += `str r8,[r4,#${FRAME + 8}];str r9,[r4,#${FRAME + 12}];`;
  d += `mov r0,r4;mov r1,r5;bl #${GRID_DRAW};`;
  d += `ldrb r6,[r4,#${VISIBLE}];cmp r6,#0;`;
  for (let k = 0; k < 16; k += 4) d += `ldr r0,[sp,#${32 + k}];str r0,[r4,#${FRAME + k}];strne r0,[r4,#${DRAWN + k}];`;
  d += 'b done;';
  d += `native:mov r0,r4;mov r1,r5;bl #${GRID_DRAW};done:add sp,sp,#56;pop {r3-r11,pc};`;
  const draw = p.emit(d);
  p.patch.setWord(GRID_DRAW_SLOT, draw, 'grid view Draw: live-view shade of an added ratio');

  // Diagonals: (line view r0, p1 r1, p2 r2, thickness r3), points {x, y} at a corner of (0,0)-(w,h).
  // With an added ratio, each coordinate 0 becomes the window's near edge, any other its far one.
  // Stack: [sp..+15] x0, x1, y0, y1, then the caller's r0-r8, lr.
  let q = 'push {r0-r8,lr};sub sp,sp,#16;';
  q += `bl #${selected};movs r7,r0;beq call;ldr r4,[sp,#20];ldr r5,[sp,#24];`;
  q += `ldr r6,[r4];ldr r0,[r5];cmp r6,r0;movlo r6,r0;mov r0,r6;ldr r1,[r7];ldr r2,[r7,#4];bl #${scale};`;
  q += 'sub r1,r6,r0;mov r1,r1,lsr #1;str r1,[sp];add r1,r1,r0;str r1,[sp,#4];';
  q += `ldr r6,[r4,#4];ldr r0,[r5,#4];cmp r6,r0;movlo r6,r0;mov r0,r6;ldr r1,[r7,#8];ldr r2,[r7,#12];bl #${scale};`;
  q += 'sub r1,r6,r0;mov r1,r1,lsr #1;str r1,[sp,#8];add r1,r1,r0;str r1,[sp,#12];';
  for (const pt of ['r4', 'r5']) {
    q += `ldr r0,[${pt}];cmp r0,#0;ldreq r0,[sp];ldrne r0,[sp,#4];str r0,[${pt}];`;
    q += `ldr r0,[${pt},#4];cmp r0,#0;ldreq r0,[sp,#8];ldrne r0,[sp,#12];str r0,[${pt},#4];`;
  }
  q += `call:add sp,sp,#16;pop {r0-r8,lr};b #${LINE_SET_POINTS};`;
  const points = p.emit(q);
  for (const call of DIAGONAL_CALLS) p.patch.setWord(call, assembleWords(`bl #${points}`, call)[0], 'grid view layout: diagonals in the window');

  // --- The ADJ screen: a grid view of its own, under everything else of the screen (see the header).
  p.expect(ADJ_BIND - 0x24, 'mov r3,#0x27', 'ADJ screen: the constructor has changed');
  p.expect(ADJ_BIND + 4, `ldr r3,[r4,#${ADJ_ROOT + 0x60}]`, 'ADJ screen: the constructor has changed');
  p.expect(ADJ_CTOR_END, 'mov r0,r4', 'ADJ screen: the end of the constructor has changed');
  if (word(ADJ_CTOR_END + 4) !== 0xe89da878) fail('ADJ screen: the constructor\'s return has changed'); // ldm sp, {r3, r4, r5, r6, fp, sp, pc}
  p.expect(VIEW_FACTORY + 0x10, 'ldrb r3,[r0]', 'view factory has changed');
  p.expect(VIEW_BASE_DRAW + 0x30, 'ldr lr,[r0,#0x10]', 'view Draw: the children have moved');
  p.expect(VIEW_BASE_DRAW + 0x38, `ldr r4,[r0,#${CHILDREN}]`, 'view Draw: the children have moved');
  if (word(word(GRID_VTABLE + LAYOUT_SLOT)) !== 0xe1a0c00d) fail('grid view: its layout is not where it was expected'); // mov ip, sp
  const priorUpdate = word(ADJ_UPDATE_SLOT);
  if (word(priorUpdate) !== 0xe12fff1e) fail('ADJ screen: its per-loop update is not the empty one'); // bx lr
  // After the views are bound: r4 = the controller. The new view last among the root's children, then first.
  p.hook(ADJ_CTOR_END,
    `push {r0-r3,r5,r6,ip,lr};sub sp,sp,#24;` +
    `mov r0,#${GRID_KIND};str r0,[sp];mov r0,#0;str r0,[sp,#4];str r0,[sp,#8];mov r0,#720;str r0,[sp,#12];mov r0,#480;str r0,[sp,#16];` +
    `mov r0,sp;bl #${VIEW_FACTORY};movs r5,r0;beq out;ldr r6,[r4,#${ADJ_ROOT}];cmp r6,#0;beq out;` +
    `mov r0,r6;mov r1,r5;bl #${ADD_CHILD};` +
    `ldr r0,[r6,#${CHILDREN}];ldr r1,[r6,#${CHILDREN + 4}];cmp r0,r1;beq out;sub r1,r1,#4;ldr r2,[r1];cmp r2,r5;bne out;` +
    `up:cmp r1,r0;bls put;ldr r2,[r1,#-4];str r2,[r1];sub r1,r1,#4;b up;put:str r5,[r0];` +
    `mov r0,r5;ldr r3,[r5];ldr r3,[r3,#${LAYOUT_SLOT}];mov lr,pc;bx r3;` +
    `mov r0,r5;mov r1,#0;bl #${SET_VISIBLE};` +
    `out:add sp,sp,#24;pop {r0-r3,r5,r6,ip,lr};mov r0,r4;b #${ADJ_CTOR_END + 4};`);
  // The per-loop update (controller = r0), before the frame is rendered.
  const adjUpdate = p.emit(
    `push {r4,r5,r6,lr};ldr r4,[r0,#${ADJ_ROOT}];cmp r4,#0;beq out;ldr r0,[r4,#${CHILDREN}];ldr r1,[r4,#${CHILDREN + 4}];cmp r0,r1;beq out;` +
    `ldr r4,[r0];cmp r4,#0;beq out;ldr r0,[r4];movw r1,#${GRID_VTABLE & 0xffff};movt r1,#${GRID_VTABLE >>> 16};cmp r0,r1;bne out;` +
    `bl #${aspect};mov r5,r0;mov r0,#1;orr r0,r0,r5,lsl #2;ldrb r1,[r4,#${MARK}];strb r0,[r4,#${MARK}];eor r6,r1,r0;` +
    `mov r0,#0;cmp r5,#0xff;beq vis;mov r0,r5;bl #${get};` +
    `vis:cmp r0,#0;movne r1,#1;moveq r1,#0;mov r0,r4;bl #${SET_VISIBLE};` +
    `tst r6,#0xfc;beq out;ldrb r0,[r4,#${VISIBLE}];cmp r0,#0;beq out;mov r0,r4;bl #${INVALIDATE};` +
    `out:pop {r4,r5,r6,pc};`);
  p.patch.setWord(ADJ_UPDATE_SLOT, adjUpdate, 'ADJ screen: the shade of an added ratio, each loop');

  // --- The bands under what was drawn over them (see the header).
  // The fill of a 32-bit surface, and the palette it takes its colour from, found from the fill's own code.
  const branchTarget = (at: number): number => at + 8 + (((word(at) & 0xffffff) ^ 0x800000) - 0x800000) * 4;
  p.expect(FILL_RECT + 0x14, 'ldrb r3,[r3,#2]', 'rectangle fill has changed');
  p.expect(FILL_RECT + 0x18, 'cmp r3,#5', 'rectangle fill has changed');
  if (word(FILL_RECT + 0x80) >>> 24 !== 0xea) fail('rectangle fill has changed');
  const fill32 = branchTarget(FILL_RECT + 0x80);
  p.expect(fill32 + 0xbc, 'ldrh r3,[r0,#0x18]', '32-bit fill has changed');
  if (word(fill32 + 0xc4) >>> 24 !== 0xeb || word(fill32 + 0xdc) >>> 24 !== 0xeb) fail('32-bit fill has changed');
  const getBuffer = branchTarget(fill32 + 0xc4);
  if (word(getBuffer) !== 0xe5900008 || word(getBuffer + 4) !== 0xe12fff1e) fail('surface buffer is not where it was expected'); // ldr r0, [r0, #8]; bx lr
  const palette = branchTarget(fill32 + 0xdc);
  if (word(palette + 8) !== 0xe7930100 || word(palette + 12) !== 0xe12fff1e) fail('UI palette is not where it was expected'); // ldr r0, [r3, r0, lsl #2]; bx lr
  p.expect(RENDER + 0xc4, `ldr r1,[r4,#${ROOT_SURFACE}]`, 'layer render has changed');
  p.expect(RENDER + 0xc8, 'mov r0,r4', 'layer render has changed');
  p.expect(RENDER_WHOLE_DONE, `b #${RENDER_END}`, 'layer render has changed');
  p.expect(RENDER + 0xec, `ldr r1,[r4,#${ROOT_SURFACE}]`, 'layer render has changed');
  p.expect(RENDER_PART_DONE, `b #${RENDER_END}`, 'layer render has changed');
  p.expect(RENDER_END, 'ldr r2,[fp,#-0x20]', 'layer render has changed');
  // 65536 / n, rounded up (n = 1..255): colour * alpha / alpha-out without a division.
  const recip = new Uint8Array(256 * 4);
  for (let n = 1; n < 256; n++) new DataView(recip.buffer).setUint32(n * 4, Math.ceil(65536 / n), true);
  const recipAt = p.blob(recip);
  // under(surface r0, x r1, y r2, w r3; on the stack: h, the band's ARGB): the rectangle gone over as the header says.
  const under = p.emit(
    `push {r4-r11,lr};ldr r4,[sp,#36];ldr r5,[sp,#40];cmp r3,#0;ble out;cmp r4,#0;ble out;` +
    `ldrb r6,[r0,#2];cmp r6,#5;bne out;ldr r6,[r0,#8];cmp r6,#0;beq out;ldrh r7,[r0,#0x18];` +
    `mul r8,r2,r7;add r8,r8,r1;add r6,r6,r8,lsl #2;sub r7,r7,r3;mov r7,r7,lsl #2;mov r8,r5,lsr #24;` +
    `movw r11,#${recipAt & 0xffff};movt r11,#${recipAt >>> 16};` +
    `row:mov r9,r3;` +
    `px:ldr r0,[r6];movs r1,r0,lsr #24;streq r5,[r6];beq next;cmp r1,r8;bhs next;mov r2,r5,lsl #8;cmp r2,#0;bne next;` +
    `rsb r2,r1,#255;mul r10,r2,r8;add r10,r10,#128;add r10,r10,r10,lsr #8;mov r10,r10,lsr #8;add r10,r10,r1;` +
    `add r2,r11,r10,lsl #2;ldr r2,[r2];mul lr,r1,r2;mov r1,r10,lsl #24;` +
    `and r2,r0,#0xff;mul ip,r2,lr;mov ip,ip,lsr #16;cmp ip,#255;movhi ip,#255;orr r1,r1,ip;` +
    `mov r2,r0,lsr #8;and r2,r2,#0xff;mul ip,r2,lr;mov ip,ip,lsr #16;cmp ip,#255;movhi ip,#255;orr r1,r1,ip,lsl #8;` +
    `mov r2,r0,lsr #16;and r2,r2,#0xff;mul ip,r2,lr;mov ip,ip,lsr #16;cmp ip,#255;movhi ip,#255;orr r1,r1,ip,lsl #16;` +
    `str r1,[r6];` +
    `next:add r6,r6,#4;subs r9,r9,#1;bne px;add r6,r6,r7;subs r4,r4,#1;bne row;out:pop {r4-r11,pc};`);
  // repair(root r0). Stack: [sp] a band's height, [sp+4] the band's ARGB. r4 = root, r5 = surface, r7 = geometry row.
  let r = `push {r4-r11,lr};sub sp,sp,#12;mov r4,r0;`;
  if (note !== undefined) r += `movw r1,#${note & 0xffff};movt r1,#${note >>> 16};mov r2,#0;str r2,[r1];`;
  r += `ldr r0,[r4,#${CHILDREN}];ldr r1,[r4,#${CHILDREN + 4}];cmp r0,r1;beq out;ldr r6,[r0];cmp r6,#0;beq out;`;
  r += `ldr r0,[r6];movw r1,#${GRID_VTABLE & 0xffff};movt r1,#${GRID_VTABLE >>> 16};cmp r0,r1;bne out;`;
  r += `ldrb r0,[r6,#${VISIBLE}];cmp r0,#0;beq out;ldrb r0,[r6,#${MARK}];tst r0,#1;beq out;`;
  r += `ldr r5,[r4,#${ROOT_SURFACE}];cmp r5,#0;beq out;bl #${selected};movs r7,r0;beq out;`;
  if (setting) {
    r += `movw r0,#${setting.byte & 0xffff};movt r0,#${setting.byte >>> 16};ldrb r0,[r0];${setting.shift ? `mov r0,r0,lsr #${setting.shift};` : ''}and r0,r0,#${setting.mask};`;
    r += `movw r1,#${colours & 0xffff};movt r1,#${colours >>> 16};ldrb r0,[r1,r0];cmp r0,#0;beq out;`;
  } else {
    r += `mov r0,#${colour};`;
  }
  r += `bl #${palette};str r0,[sp,#4];movs r0,r0,lsr #24;beq out;`;
  r += 'ldrh r8,[r5,#0x18];ldrh r9,[r5,#0x1a];cmp r8,#0;beq out;cmp r9,#0;beq out;';
  r += `mov r0,r9;ldr r1,[r7,#8];ldr r2,[r7,#12];bl #${scale};mov r10,r0;`;
  r += `mov r0,r8;ldr r1,[r7];ldr r2,[r7,#4];bl #${scale};mov r11,r0;`;
  r += 'sub r6,r9,r10;mov r6,r6,lsr #1;';
  // top, bottom (full width); left, right (between them): as in Draw
  r += `str r6,[sp];mov r0,r5;mov r1,#0;mov r2,#0;mov r3,r8;bl #${under};`;
  r += `add r2,r6,r10;sub r0,r9,r2;str r0,[sp];mov r0,r5;mov r1,#0;mov r3,r8;bl #${under};`;
  r += 'sub r7,r8,r11;mov r7,r7,lsr #1;str r10,[sp];';
  if (note !== undefined) r += `movw r0,#${note & 0xffff};movt r0,#${note >>> 16};ldr r1,[sp,#4];str r1,[r0];str r6,[r0,#4];str r10,[r0,#8];str r7,[r0,#12];str r11,[r0,#16];str r5,[r0,#20];`;
  r += `mov r0,r5;mov r1,#0;mov r2,r6;mov r3,r7;bl #${under};`;
  r += `add r1,r7,r11;sub r3,r8,r1;mov r0,r5;mov r2,r6;bl #${under};`;
  r += 'out:add sp,sp,#12;pop {r4-r11,pc};';
  const repair = p.emit(r);
  // After a root is drawn whole, and after it is drawn in part: r4 = the root; then on to the render's end with
  // every register as the camera's code left it.
  for (const at of [RENDER_WHOLE_DONE, RENDER_PART_DONE]) p.hook(at, `push {r0,r1,r2,r3,ip,lr};mov r0,r4;bl #${repair};pop {r0,r1,r2,r3,ip,lr};b #${RENDER_END};`);
}
