// SPDX-License-Identifier: GPL-2.0-only
/** The Modern theme's shooting screen: the camera's own electronic level stays clear of the theme's bottom strip and of the small
 * icons over the mode letter (uiskin/bottom.ts, bottom_prepare). Set GRMOD_GR4_120_FIRMWARE / GRMOD_GR4_121_FIRMWARE for the builds. */
import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { Engine, fw } from '../src';
import { UI_SKIN_DESIGN as D } from '../src/fw/gr4v120/aspect/uiskin/design';
import * as live120 from '../src/fw/gr4v120/aspect/uiskin/liveview';
// @ts-ignore 1.21's program: core/overlays.mjs
import * as live121 from '../src/fw/gr4v121/aspect/uiskin/liveview';

type Rect = readonly [number, number, number, number]; // x, y, width, height
const overlap = (a: Rect, b: Rect) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
const { bottom, level } = D.viewfinder;
/** The camera's level at the bottom of the screen: x 240..480, y 390..430. */
const NATIVE: Rect = [240, 390, 240, 40];
const strip: Rect = [0, bottom.backdropY, 720, 46];
/** Views 28 (60 x 20) and 29 (40 x 20) at the furthest right a narrow strip puts them: anywhere in the row. */
const wide: Rect = [0, bottom.auxFirstY, 720, 20], small: Rect = [0, bottom.auxSecondY, 720, 20];

it('puts the level above the strip and above the icons that show over the mode letter', () => {
  expect(overlap(NATIVE, strip)).toBe(true); // why it is moved
  for (const [icons, y] of [[[], 366], [[wide], 345], [[small], 329], [[wide, small], 329]] as [Rect[], number][]) {
    const top = Math.min(strip[1], ...icons.map((r) => r[1])), at: Rect = [NATIVE[0], top - level.nativeGap - NATIVE[3], NATIVE[2], NATIVE[3]];
    expect(at[1]).toBe(y);
    for (const r of [strip, ...icons]) expect(overlap(at, r)).toBe(false);
    // the top strips and their second row, the camera's distance scale (view 26) and the theme's arc
    for (const r of [[0, 0, 720, 86], [0, 160, 60, 200], [level.assetX, level.assetY, 160, 40]] as Rect[]) expect(overlap(at, r)).toBe(false);
  }
});

const movw = (reg: number, value: number, cond = 14) => ((cond << 28) | 0x03000000 | ((value & 0xf000) << 4) | (reg << 12) | (value & 0xfff)) >>> 0;
for (const [release, path, live, sites] of [
  // the level's callback: top 390 (r2) for the camera held level, upside down, and otherwise
  ['1.20', process.env.GRMOD_GR4_120_FIRMWARE, live120, [0x5318ef94, 0x5318f004, 0x5318f074]],
  ['1.21', process.env.GRMOD_GR4_121_FIRMWARE, live121, [0x5318ef6c, 0x5318efdc, 0x5318f04c]],
] as const) it.skipIf(!path || !existsSync(path))(`GR IV ${release}: the camera's level is where the theme moves it from`, async () => {
  const engine = await Engine.open(new Uint8Array(readFileSync(path!)));
  const built = await engine.buildFirmware([], [], [], { theme: 'modern' });
  expect((await engine.inspect(built.file)).verified).toBe(true);
  const decoded = new fw.Firmware(built.file).decoded, s = fw.sectionsOf(decoded).find((f) => f.name === 'RTOS')!;
  const rtos = Buffer.from(decoded.buffer, decoded.byteOffset + s.offset, s.size), word = (a: number) => rtos.readUInt32LE(a - 0x53000000);
  for (const a of sites) expect(word(a), a.toString(16)).toBe(movw(2, NATIVE[1]));
  const region = live.UI_SKIN_LAST_LIVE_REPORT!.regions.find((r: { name: string }) => r.name === 'bottom_prepare')!;
  const code = Array.from({ length: region.length / 4 }, (_, i) => word(region.address + 4 * i));
  const at = code.indexOf(movw(6, bottom.backdropY));
  expect(at).toBeGreaterThan(0);
  // the wide icon first, then the small one, which is higher
  const first = code.indexOf(movw(6, bottom.auxFirstY, 1)), second = code.indexOf(movw(6, bottom.auxSecondY, 1));
  expect(at < first && first < second).toBe(true);
}, 240_000);
