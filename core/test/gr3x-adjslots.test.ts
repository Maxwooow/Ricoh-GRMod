// SPDX-License-Identifier: GPL-2.0-only
/**
 * More ADJ lever slots on GR III / IIIx (`src/fw/gr3x/adjslots.ts`). What the code does when it runs is checked in an
 * emulator by `tools/gr3extras/adjslots_check.py`; the build test needs the official GR III 2.10 file
 * (GRMOD_GR3_FIRMWARE) and is skipped without it.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Engine } from '../src';
import { GR3X_ADJ_FRAMES, GR3X_ADJ_ICONS, GR3X_ADJ_OBJECT, GR3X_ADJ_SLOT_BYTES, GR3X_ADJ_STATE, gr3xAdjFrameX, gr3xAdjViewTable, gr3xSettingName } from '../src/fw/gr3x/adjslots';
import { GR3X_ADJSLOTS_CODE, GR3X_ADJSLOTS_SOURCE_SHA256 } from '../src/fw/gr3x/adjslots-code';
import { normalizeGr3xExtras } from '../src/fw/gr3x/extras';
import { GR3X_FREE_SETTING_BYTES, GR3X_GRMOD_SETTING_BYTES, GR3X_SETTING_BITS } from '../src/fw/gr3x/menu-lines';

const GR3 = process.env.GRMOD_GR3_FIRMWARE;

describe('GR III ADJ lever slots: data', () => {
  it('lays N slots out in one row ending where the camera\'s last one is', () => {
    expect([0, 1, 2, 3, 4].map((k) => gr3xAdjFrameX(5, k))).toEqual([425, 485, 545, 605, 665]);
    for (const n of [6, 7, 8]) {
      expect(gr3xAdjFrameX(n, n - 1)).toBe(665);
      expect(gr3xAdjFrameX(n, 1) - gr3xAdjFrameX(n, 0)).toBe(52);
    }
    expect(gr3xAdjFrameX(8, 0)).toBe(301);
  });
  it('keeps the controller\'s new members after its official 0x27C bytes, the state of 2 x 8 slots inside', () => {
    expect(GR3X_ADJ_FRAMES).toBe(0x27c);
    expect(GR3X_ADJ_ICONS).toBeGreaterThanOrEqual(GR3X_ADJ_FRAMES + 4 * 8);
    expect(GR3X_ADJ_STATE).toBeGreaterThanOrEqual(GR3X_ADJ_ICONS + 4 * 8);
    expect(GR3X_ADJ_OBJECT).toBeGreaterThanOrEqual(GR3X_ADJ_STATE + 2 * 8 * 12);
  });
  it('keeps slots 6..8 in its reserved settings bytes, registered and apart from the others', () => {
    expect([...GR3X_ADJ_SLOT_BYTES]).toEqual([0x932, 0x933, 0x9b1]);
    for (const b of GR3X_ADJ_SLOT_BYTES) expect(GR3X_FREE_SETTING_BYTES as readonly number[]).toContain(b);
    expect([GR3X_SETTING_BITS.adjSlot6.byte, GR3X_SETTING_BITS.adjSlot7.byte, GR3X_SETTING_BITS.adjSlot8.byte]).toEqual([...GR3X_ADJ_SLOT_BYTES]);
    const others = Object.entries(GR3X_SETTING_BITS).filter(([k]) => !k.startsWith('adjSlot')).map(([, v]) => v.byte);
    for (const b of GR3X_ADJ_SLOT_BYTES) expect([...others, ...Object.values(GR3X_GRMOD_SETTING_BYTES)]).not.toContain(b);
  });
  it('names the new lines from the camera\'s own "Setting1"', () => {
    expect(gr3xSettingName('Setting1', 6)).toBe('Setting6');
    expect(gr3xSettingName('設定1', 8)).toBe('設定8');
    expect(gr3xSettingName('設定１', 7)).toBe('設定７');
    expect(gr3xSettingName('Réglage 1', 7)).toBe('Réglage 7');
  });
  it('makes the view table of N slots from the official one', () => {
    // the official table's shape: root, three labels, five frames, the selection, five icons, 22 more (parents from 23 on)
    const e = (kind: number, x: number, y: number, w: number, h: number, parent: number) => [kind, x, y, w, h, parent];
    const official = [e(1, 0, 0, 720, 480, 0), e(17, 0, 0, 400, 40, 0), e(17, 0, 50, 400, 40, 0), e(0, 0, 50, 400, 40, 0),
      ...[0, 1, 2, 3, 4].map((k) => e(11, 425 + 60 * k, 5, 50, 50, 0)), e(10, 425, 5, 50, 50, 0),
      ...[0, 1, 2, 3, 4].map((k) => e(10, 430 + 60 * k, 10, 40, 40, 0)),
      ...Array.from({ length: 22 }, (_, i) => e(9, i, 0, 10, 10, i >= 9 ? 23 : 0))];
    const bytes = new Uint8Array(37 * 24), v = new DataView(bytes.buffer);
    official.forEach((x, i) => x.forEach((w, k) => v.setUint32(i * 24 + 4 * k, w, true)));
    const t = gr3xAdjViewTable(bytes, 8), tv = new DataView(t.buffer);
    const at = (i: number, k: number) => tv.getUint32(i * 24 + 4 * k, true);
    expect(t.length).toBe(43 * 24);
    expect(at(1, 3)).toBe(296); // the name label ends 5 px before the strip
    expect(Array.from({ length: 8 }, (_, k) => at(4 + k, 1))).toEqual([301, 353, 405, 457, 509, 561, 613, 665]);
    expect(at(12, 1)).toBe(301); // the selection
    expect(Array.from({ length: 8 }, (_, k) => at(13 + k, 1))).toEqual([306, 358, 410, 462, 514, 566, 618, 670]);
    expect(at(21 + 9, 5)).toBe(23 + 6); // parents renumbered
  });
  it('takes adjSlots 6..8 as an extra, 5 as none, refuses others', () => {
    expect(normalizeGr3xExtras({ adjSlots: 8 })).toEqual({ adjSlots: 8 });
    expect(normalizeGr3xExtras({ adjSlots: 5 })).toBeUndefined();
    for (const bad of [4, 9, 6.5, '6']) expect(() => normalizeGr3xExtras({ adjSlots: bad })).toThrow();
  });
  it('carries the module of its source', () => {
    const src = readFileSync(fileURLToPath(new URL('../../tools/gr3extras/adjslots/adjslots.c', import.meta.url)));
    expect(createHash('sha256').update(src).digest('hex')).toBe(GR3X_ADJSLOTS_SOURCE_SHA256);
    expect(GR3X_ADJSLOTS_CODE.length).toBeGreaterThan(0);
  });
});

describe('GR III ADJ lever slots: builds', () => {
  it.skipIf(!GR3 || !existsSync(GR3))('builds 6 and 8 slots, recorded in the build', async () => {
    const eng = await Engine.open(new Uint8Array(readFileSync(GR3!)));
    expect(eng.info.features.maxAdjSlots).toBe(8);
    const ratios = [{ ratio: '16:9', name: '16:9' }];
    for (const n of [6, 8]) {
      const b = await eng.buildFirmware([], ratios, [], { gr3Round: 10, adjSlots: n });
      expect(b.features.adjSlots).toBe(n);
      expect((await eng.inspect(b.file)).verified).toBe(true);
    }
  }, 600_000);
});
