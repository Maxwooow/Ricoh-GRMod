// SPDX-License-Identifier: GPL-2.0-only
/** The Modern theme's shooting screen: the camera's list of what the buttons do (view 46, after the mode dial is turned) and its two
 * lines of focus hints (views 41 and 38) stay clear of the theme's bottom strip, of the small icons over the mode letter and of
 * each other (uiskin/bottom.ts, bottom_prepare). Set GRMOD_GR4_120_FIRMWARE / GRMOD_GR4_121_FIRMWARE for the builds. */
import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { Engine, fw } from '../src';
import { UI_SKIN_DESIGN as D } from '../src/fw/gr4v120/aspect/uiskin/design';
import * as live120 from '../src/fw/gr4v120/aspect/uiskin/liveview';
// @ts-ignore 1.21's program: core/overlays.mjs
import * as live121 from '../src/fw/gr4v121/aspect/uiskin/liveview';

type Span = readonly [number, number]; // top, bottom
const apart = (a: Span, b: Span) => a[1] <= b[0] || b[1] <= a[0];
const { bottom, level } = D.viewfinder;
const strip: Span = [bottom.backdropY, bottom.backdropY + 46], topPills: Span = [0, 86];
const wide: Span = [bottom.auxFirstY, bottom.auxFirstY + 20], small: Span = [bottom.auxSecondY, bottom.auxSecondY + 20];
const cases: [Span[], number, number][] = [[[], 406, 369], [[wide], 385, 329], [[small], 369, 329], [[wide, small], 369, 329]];

it('ends the list of the buttons above the strip and above the icons that show, below the top pills with seven rows too', () => {
  for (const [icons, end] of cases) for (const rows of [6, 7]) {
    const at: Span = [end - 40 * rows, Math.min(strip[0], ...icons.map((s) => s[0])) - level.nativeGap];
    expect(at[1]).toBe(end);
    for (const s of [strip, topPills, ...icons]) expect(apart(at, s)).toBe(true);
  }
});

it("keeps the camera's 10 px between the two lines of focus hints, clear of the strip and of the icons", () => {
  for (const [icons, , y] of cases) {
    const top = icons.length ? bottom.guideAuxY : bottom.guideY, lower: Span = [top, top + 40], upper: Span = [top - bottom.guideStep, top - bottom.guideStep + 40];
    expect(top).toBe(y);
    expect(lower[0] - upper[1]).toBe(10);
    for (const line of [lower, upper]) for (const s of [strip, topPills, ...icons]) expect(apart(line, s)).toBe(true);
  }
});

const movw = (reg: number, value: number, cond = 14) => ((cond << 28) | 0x03000000 | ((value & 0xf000) << 4) | (reg << 12) | (value & 0xfff)) >>> 0;
for (const [release, path, live, listEnd, layouts] of [
  // where the list's callback has its bottom (430, or 670 on an external display); the views' places, 8 bytes each, 48 a layout
  ['1.20', process.env.GRMOD_GR4_120_FIRMWARE, live120, 0x5318a730, 0x53dbf9bc],
  ['1.21', process.env.GRMOD_GR4_121_FIRMWARE, live121, 0x5318a708, 0x53dc0fc4],
] as const) it.skipIf(!path || !existsSync(path))(`GR IV ${release}: the list and the hints are where the theme moves them from`, async () => {
  const engine = await Engine.open(new Uint8Array(readFileSync(path!)));
  const built = await engine.buildFirmware([], [], [], { theme: 'modern' });
  expect((await engine.inspect(built.file)).verified).toBe(true);
  const decoded = new fw.Firmware(built.file).decoded, s = fw.sectionsOf(decoded).find((f) => f.name === 'RTOS')!;
  const rtos = Buffer.from(decoded.buffer, decoded.byteOffset + s.offset, s.size), word = (a: number) => rtos.readUInt32LE(a - 0x53000000);
  expect([word(listEnd), word(listEnd + 4)]).toEqual([movw(6, 430, 8), movw(6, 670, 9)]);
  const place = (layout: number, view: number) => [0, 4].map((o) => word(layouts + 384 * layout + 8 * view + o));
  expect([0, 1, 2, 3].map((l) => [place(l, 41), place(l, 38)])).toEqual([[[70, 340], [70, 390]], [[70, 340], [70, 390]], [[70, 580], [70, 630]], [[70, 580], [70, 630]]]);
  const region = live.UI_SKIN_LAST_LIVE_REPORT!.regions.find((r: { name: string }) => r.name === 'bottom_prepare')!;
  const code = Array.from({ length: region.length / 4 }, (_, i) => word(region.address + 4 * i));
  const at = code.indexOf(movw(7, bottom.guideY));
  expect(at).toBeGreaterThan(0);
  // for each of the two icons, while it shows
  expect(code.slice(at).filter((w) => w === movw(7, bottom.guideAuxY, 1)).length).toBe(2);
}, 240_000);
