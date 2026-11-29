// SPDX-License-Identifier: GPL-2.0-only
/**
 * Handheld Night (`../handnight.ts`) with the Modern theme (GR IV 1.20 and 1.21), in builds that have both.
 *
 * The theme gives LiveViewController a copy of its vtable (uiskin/liveview.ts: slot +0x30 its private frame, which renders the live
 * view's root through private copies of Controller::Render and the layer render and draws that root with live_root_draw). So none
 * of the three live-view hooks of handnight.ts is on the theme's path: the stock vtable's slot +0x2C, the frame's `bl` layer render
 * and the layer render's `bl` GroupView Draw. This file puts the processing screen and the per-loop module call on the theme's path:
 *  - slot +0x2C of the theme's LiveViewController vtable (still the stock per-loop update, asserted): handnight.ts's own per-loop
 *    wrapper (the update, the module's UI step, the watchdog, the processing screen's state), then the invalidation of the theme's
 *    root that the wrapper asked for (it marks ui_vt_fail when the root is not a stock GroupView: here, the theme's copy);
 *  - the only `pop` of live_root_draw: a branch to the processing screen's draw (the theme's menu background over the whole
 *    canvas, the theme's spinner, handnight.ts's text line, the bar cut from the theme's white focus row; the small indicator with
 *    the theme's message panel), which ends with the same `pop`.
 * The module itself is mfmod.c compiled with LVC_CLONES 1 (handnight-theme-code.ts, tools/gr4v120/handnight/gen_theme.py): it takes
 * the theme's vtable copy (the stock RTTI word at -4) for LiveViewController's when it gives the controller's "show nothing" byte
 * back. Every word relied on is asserted. In a build with both, the theme is installed before Handheld Night, and this after it.
 */
import { Patch, expectWord, u32le } from '../build';
import { assembleWords, branchWord, branchTarget } from '../arm';
import { adr } from '../../target';
import type { HandNightLayout, HandNightModule } from '../handnight';
import { MF_PBAR, MF_PROBES, MF_PTEXT } from '../handnight-code';
import { MF_CODE, MF_CODE_LENGTH } from '../handnight-theme-code';
import { UI_SKIN_LAST_LIVE_REPORT } from './liveview';
import { UI_SKIN_LAST_RUNTIME_REPORT, type SkinAsset } from './runtime';

/** The module for builds with the Modern theme. */
export const UI_SKIN_HANDNIGHT_MODULE: HandNightModule = { MF_CODE, MF_CODE_LENGTH };

export interface UiSkinHandNightReport {
  hooks: { site: number; target: number; expected: number; reason: string }[];
  symbols: Record<string, number>;
}
export let UI_SKIN_LAST_HANDNIGHT_REPORT: UiSkinHandNightReport | null = null;

const fail = (m: string): never => { throw new Error('theme handheld night: ' + m); };
const lo = (v: number): number => v & 0xffff;
const hi = (v: number): number => v >>> 16;
const k = (r: string, v: number): string => `movw ${r}, #${lo(v)}; movt ${r}, #${hi(v)}`;

// mfmod.c struct state offsets (as handnight.ts; checked there by offsetof)
const STATE_MAGIC = 0x5453464d; // "MFST"
const STATE_BUSY = 4, STATE_PROGRESS = 0xc, UI_DRAWS = 0x10, UI_FIRST = 0x14, UI_LAST = 0x18, UI_GAP = 0x1c, UI_VT_FAIL = 0x20, UI_CORE = 0x24;
const OSD_FULL = 0x122c, CANVAS_W = 720, CANVAS_H = 480;
/** The geometry (= handnight.ts HN_INDICATOR / HN_SPINNER / HN_FULL_BAR) and the rows of the white focus row the bar is cut from. */
const I = { x: 210, y: 292, w: 300, h: 64, barX: 284, barW: 210, barY: 321, barH: 6, trackY: 323, trackH: 2 } as const;
const S = { size: 60, x: 218, y: 294 } as const;
const FB = { x: 240, w: 240, barY: 296, barH: 6, trackY: 298, trackH: 2 } as const;
const ROW_COL = 100, ROW_BAR = 27;
const POP_R4_R10_PC = 0xe8bd87f0;

/** The theme's processing screen and per-loop module call (see the header). `assets`: the theme's registered images. */
export function installUiSkinHandNight(p: Patch, hn: HandNightLayout, assets: Record<string, SkinAsset>): UiSkinHandNightReport {
  const live = UI_SKIN_LAST_LIVE_REPORT, runtime = UI_SKIN_LAST_RUNTIME_REPORT;
  if (!live || !runtime) fail('the theme\'s live view and runtime are not installed');
  const sym = (r: { symbols: Record<string, number> }, n: string): number => r.symbols[n] ?? fail('no symbol ' + n);
  const cvt = sym(live!, 'live_controller_vtable'), rvt = sym(live!, 'live_root_vtable'), rootDraw = sym(live!, 'live_root_draw');
  const drawAsset = sym(live!, 'live_draw_asset'), frame = sym(live!, 'private_controller_frame');
  const rootLen = live!.regions.find((r) => r.name === 'live_root_draw')?.length ?? fail('no live_root_draw region');
  // the runtime's descriptor of an image ({id, width, height}); Handheld Night's own images get theirs here
  const asset = (n: string, w: number, h: number): number => {
    let at = runtime!.symbols['asset_' + n];
    if (at === undefined) { const a = assets[n] ?? fail('no image ' + n); at = p.append(u32le([a.id, a.width, a.height]), 4); }
    if (p.word(at + 4) !== w || p.word(at + 8) !== h) fail(`asset ${n} is not ${w} x ${h}`);
    return at;
  };
  const MENU_BG = asset('menu-bg', 720, 480), ROW = asset('select-focus-row-inrow', 720, 60), PANEL = { desc: asset('select-message-panel', 680, 400), w: 680, h: 400 };
  // The spinner is the theme's own 8 frames (hn-spinner-0..7, consecutive resource numbers; the camera's 640..647, also its other
  // waiting animations, are left as they are), the tracks white 16 % (hn-track-full / -small).
  const TRACK_FULL = asset('hn-track-full', FB.w, FB.trackH), TRACK_SMALL = asset('hn-track-small', I.barW, I.trackH);
  const spinner = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => p.word(asset(`hn-spinner-${i}`, S.size, S.size)));
  if (spinner.some((id, i) => id !== spinner[0] + i)) fail('the spinner frames are not consecutive resource numbers');

  const LIVE_UPDATE = adr(0x5318f5a8), LVC_RTTI = adr(0x53dc08a4), GROUP_RTTI = adr(0x53ece26c), INVALIDATE = adr(0x535acccc), LVC_VT = adr(0x53dbf740);
  // the theme's copy of the controller's vtable: the stock RTTI, the stock per-loop update (copied before handnight.ts hooked the stock
  // slot), the theme's private frame; the root's copy: GroupView's RTTI
  expectWord(p, cvt - 4, LVC_RTTI);
  expectWord(p, cvt + 0x2c, LIVE_UPDATE);
  expectWord(p, cvt + 0x30, frame);
  expectWord(p, rvt - 4, GROUP_RTTI);
  expectWord(p, LIVE_UPDATE, 0xe1a0c00d);
  expectWord(p, INVALIDATE, 0xe5d030a0); // ldrb r3, [r0, #0xa0]
  // handnight.ts's per-loop wrapper is the stock slot's now: push {r3 - r9, lr}; mov r4, r0; bl the stock update
  expectWord(p, LVC_VT + 0x2c, hn.wrapper);
  expectWord(p, hn.wrapper, 0xe92d43f8); expectWord(p, hn.wrapper + 4, 0xe1a04000);
  if (p.word(hn.wrapper + 8) >>> 24 !== 0xeb || branchTarget(hn.wrapper + 8, p.word(hn.wrapper + 8)) !== LIVE_UPDATE) fail('the wrapper does not call the stock update first');
  // live_root_draw: push {r4 - sl, lr}; mov r4, r0 (root); mov r5, r1 (surface) ... its only return, the last word
  expectWord(p, rootDraw, 0xe92d47f0); expectWord(p, rootDraw + 4, 0xe1a04000); expectWord(p, rootDraw + 8, 0xe1a05001);
  const pop = rootDraw + rootLen - 4;
  expectWord(p, pop, POP_R4_R10_PC);
  for (let a = rootDraw; a < pop; a += 4) if (p.word(a) === POP_R4_R10_PC || (p.word(a) & 0x0fff0000) === 0x08bd0000 && (p.word(a) & 0x8000)) fail('live_root_draw has another return');
  expectWord(p, drawAsset, 0xe92d41f0); expectWord(p, drawAsset + 4, 0xe24dd030); // push {r4 - r8, lr}; sub sp, sp, #0x30
  if (!hn.tickFn || (MF_PTEXT && !hn.ptext)) fail('handnight.ts layout');
  if (MF_PROBES) fail('a recording build (PROBES 1) is not drawn with the theme');

  // r6 = the module's state if the slot holds a valid one (in RAM, aligned, magic), else branch to `none` (r0, r1 used)
  const state = (none: string): string => `${k('r6', hn.slot)}; ldr r6, [r6]
     cmp r6, #0x55000000; blo ${none}
     cmp r6, #0xe0000000; bhs ${none}
     tst r6, #3; bne ${none}
     ldr r0, [r6]; ${k('r1', STATE_MAGIC)}; cmp r0, r1; bne ${none}`;
  // Slot +0x2C of the theme's controller vtable (UI task, once per loop): handnight.ts's wrapper; then, if it asked for the root's
  // invalidation and found the theme's root (not a stock GroupView: ui_vt_fail set), the theme's root invalidated and the mark cleared.
  const wrapper = p.append((at) => assembleWords(
    `push {r4, r5, r6, lr}
     mov r4, r0
     bl #${hn.wrapper}
     mov r5, r0
     ${state('out')}
     ldr r0, [r6, #${UI_VT_FAIL}]; cmp r0, #0; beq out
     ldr r0, [r4, #0x15c]; cmp r0, #0; beq out
     ldr r1, [r0]; ${k('r2', rvt)}; cmp r1, r2; bne out
     mov r1, #0; str r1, [r6, #${UI_VT_FAIL}]
     bl #${INVALIDATE}
     out: mov r0, r5
     pop {r4, r5, r6, pc}`, at), 16);
  // r0 = tick -> spinner frame 0..7, 8 steps a second, forward as the stock animation (handnight.ts frameFn)
  const frameFn = p.append((at) => assembleWords(
    `add r0, r0, r0, lsl #2
     mov r0, r0, lsr #24
     and r0, r0, #7
     rsb r0, r0, #7
     bx lr`, at), 4);
  // r0 = this core's number + 1 (MPIDR & 3)
  const coreFn = p.append(() => [0xee100fb0, 0xe2000003, 0xe2800001, 0xe12fff1e], 4);
  const X1 = I.x + I.w, Y1 = I.y + I.h, MX = I.x + I.w / 2, MY = I.y + I.h / 2;
  // r3 = descriptor; clip rectangle at [sp + 16], its address as the helper's 5th argument at [sp]
  const blit = (dx: number, dy: number, r3: string, cx: number, cy: number, cw: number, ch: number): string => `
     ${k('r0', cx)}; str r0, [sp, #16]; ${k('r0', cy)}; str r0, [sp, #20]
     ${k('r0', cw)}; str r0, [sp, #24]; ${k('r0', ch)}; str r0, [sp, #28]
     add r0, sp, #16; str r0, [sp]
     mov r0, r5; ${k('r1', dx >>> 0)}; ${k('r2', dy >>> 0)}; ${r3}
     bl #${drawAsset}`;
  const percent = (width: number): string => `
     subs r9, r9, #1
     movmi r9, #0
     cmp r9, #100
     movhi r9, #100
     mov r0, #${width}
     mul r0, r9, r0
     ${k('r2', 0x51eb851f)}
     umull r3, r9, r0, r2
     mov r9, r9, lsr #5`;
  // the bar: r9 pixels wide (the clip's width), barH high
  const barBlit = (x: number, y: number): string => {
    const t = blit(x - ROW_COL, y - ROW_BAR, k('r3', ROW), x, y, 0, FB.barH), w0 = `${k('r0', 0)}; str r0, [sp, #24]`;
    if (t.split(w0).length !== 2) fail('internal: bar width');
    return t.replace(w0, 'str r9, [sp, #24]');
  };
  // In place of live_root_draw's pop (r4 = root, r5 = surface; r0 kept in r8, returned as before). While busy and the root's clip
  // holds the indicator: the full-screen processing screen (osd_full and the root the whole canvas) or the small indicator, through
  // the theme's bitmap helper (each blit with its own clip), then the module's draw counters; then the same pop.
  const draw = p.append((at) => assembleWords(
    `mov r8, r0
     ${state('done')}
     ldr r7, [r6, #${STATE_BUSY}]
     cmp r7, #0
     beq done
     ldrb r0, [r4, #0x9e]
     cmp r0, #0
     beq done
     ldr r0, [r4, #0x64]; cmp r0, #${I.x}; bgt done
     ldr r1, [r4, #0x68]; cmp r1, #${I.y}; bgt done
     ldr r2, [r4, #0x6c]; add r2, r2, r0; ${k('r3', X1)}; cmp r2, r3; blt done
     ldr r2, [r4, #0x70]; add r2, r2, r1; ${k('r3', Y1)}; cmp r2, r3; blt done
     bl #${hn.tickFn}
     mov r10, r0
     bl #${frameFn}
     ${k('r1', spinner[0])}
     add r7, r0, r1
     ldr r9, [r6, #${STATE_PROGRESS}]
     sub sp, sp, #32
     add r0, r6, #${OSD_FULL & 0xf000}; ldr r0, [r0, #${OSD_FULL & 0xfff}]; cmp r0, #0; beq nofull
     ldr r0, [r4, #0x64]; cmp r0, #0; bgt nofull
     ldr r0, [r4, #0x68]; cmp r0, #0; bgt nofull
     ldr r0, [r4, #0x6c]; ${k('r1', CANVAS_W)}; cmp r0, r1; blt nofull
     ldr r0, [r4, #0x70]; ${k('r1', CANVAS_H)}; cmp r0, r1; blt nofull
     ${blit(0, 0, k('r3', MENU_BG), 0, 0, CANVAS_W, CANVAS_H)}
     str r7, [sp, #4]
     mov r0, #${S.size}
     str r0, [sp, #8]
     str r0, [sp, #12]
     ${blit((CANVAS_W - S.size) / 2, (CANVAS_H - S.size) / 2, 'add r3, sp, #4', (CANVAS_W - S.size) / 2, (CANVAS_H - S.size) / 2, S.size, S.size)}
     ${MF_PTEXT ? `mov r0, r5
     bl #${hn.ptext}` : ''}
     ${MF_PBAR ? `${blit(FB.x, FB.trackY, k('r3', TRACK_FULL), FB.x, FB.trackY, FB.w, FB.trackH)}
     ${percent(FB.w)}
     cmp r9, #0
     beq probes
     ${barBlit(FB.x, FB.barY)}` : ''}
     b probes
     nofull:
     ${blit(I.x, I.y, k('r3', PANEL.desc), I.x, I.y, MX - I.x, MY - I.y)}
     ${blit(X1 - PANEL.w, I.y, k('r3', PANEL.desc), MX, I.y, X1 - MX, MY - I.y)}
     ${blit(I.x, Y1 - PANEL.h, k('r3', PANEL.desc), I.x, MY, MX - I.x, Y1 - MY)}
     ${blit(X1 - PANEL.w, Y1 - PANEL.h, k('r3', PANEL.desc), MX, MY, X1 - MX, Y1 - MY)}
     str r7, [sp, #4]
     mov r0, #${S.size}
     str r0, [sp, #8]
     str r0, [sp, #12]
     ${blit(S.x, S.y, 'add r3, sp, #4', I.x, I.y, I.w, I.h)}
     ${blit(I.barX, I.trackY, k('r3', TRACK_SMALL), I.barX, I.trackY, I.barW, I.trackH)}
     ${percent(I.barW)}
     cmp r9, #0
     beq probes
     ${barBlit(I.barX, I.barY)}
     probes: add sp, sp, #32
     ldr r0, [r6, #${UI_DRAWS}]; add r0, r0, #1; str r0, [r6, #${UI_DRAWS}]
     bl #${coreFn}; str r0, [r6, #${UI_CORE}]
     movs r0, r10
     beq done
     ldr r1, [r6, #${UI_DRAWS}]
     cmp r1, #1
     streq r0, [r6, #${UI_FIRST}]
     beq last
     ldr r1, [r6, #${UI_LAST}]
     sub r1, r1, r0
     ldr r2, [r6, #${UI_GAP}]
     cmp r1, r2
     strhi r1, [r6, #${UI_GAP}]
     last: str r0, [r6, #${UI_LAST}]
     done: mov r0, r8
     pop {r4, r5, r6, r7, r8, sb, sl, pc}`, at), 16);
  p.setWord(cvt + 0x2c, wrapper, 'handheld night (theme): the theme\'s live view per-loop update through handnight.ts\'s wrapper, the theme\'s root invalidated');
  p.setWord(pop, branchWord(pop, draw, 14, false), 'handheld night (theme): live_root_draw ends with the processing screen');
  const report: UiSkinHandNightReport = {
    hooks: [
      { site: cvt + 0x2c, target: wrapper, expected: LIVE_UPDATE, reason: 'theme LiveViewController vtable slot +0x2C' },
      { site: pop, target: draw, expected: POP_R4_R10_PC, reason: 'live_root_draw return' },
    ],
    symbols: { wrapper, draw, frameFn, coreFn, controllerVtable: cvt, rootVtable: rvt, rootDraw, rootDrawPop: pop, drawAsset, menuBg: MENU_BG, row: ROW, panel: PANEL.desc, trackFull: TRACK_FULL, trackSmall: TRACK_SMALL, spinnerFirst: spinner[0], hnWrapper: hn.wrapper, ptext: hn.ptext, tickFn: hn.tickFn },
  };
  UI_SKIN_LAST_HANDNIGHT_REPORT = report;
  return report;
}
