// SPDX-License-Identifier: GPL-2.0-only
// GR III / IIIx extras of the looks: filmGrain (gr3x/grain.ts) and halationAll (gr3x/halation-all.ts). The firmware-level
// checks are the emulator scripts tools/gr3extras/grain_check.py and halationall_check.py (they need the official files).
import { describe, expect, it } from 'vitest';
import { normalizeGr3xExtras } from '../src/fw/gr3x/extras';
import { GR3X_HALATION_ALL_COLUMNS, GR3X_HALATION_ALL_LOOKS, gr3xHalationAllStashAsm, installGr3xHalationAllAccessors } from '../src/fw/gr3x/halation-all';
import { GR3X_FREE_SETTING_BYTES, GR3X_SETTING_BITS } from '../src/fw/gr3x/menu-lines';
import { GR3X_GRAIN_LOOKS, gr3xGrainModule } from '../src/fw/gr3x/grain';
import { assembleWords } from '../src/fw/aspect/arm';

describe('GR III / IIIx extras of the looks', () => {
  it('filmGrain and halationAll are validated and recorded only when on', () => {
    expect(normalizeGr3xExtras({ filmGrain: true })).toEqual({ filmGrain: true });
    expect(normalizeGr3xExtras({ filmGrain: false })).toBeUndefined();
    expect(normalizeGr3xExtras({ halationAll: true })).toEqual({ halationAll: true });
    expect(normalizeGr3xExtras({ halationAll: true, halationSwitch: true })).toEqual({ halationAll: true, halationSwitch: true });
    expect(() => normalizeGr3xExtras({ halationAll: true, halationSwitch: false })).toThrow();
    expect(() => normalizeGr3xExtras({ filmGrain: 1 })).toThrow();
    expect(() => normalizeGr3xExtras({ halationAll: 'yes' })).toThrow();
  });

  it('the colour looks are the camera\'s looks without kinds 10 and 15, and their settings bytes are free ones', () => {
    expect([...GR3X_HALATION_ALL_LOOKS]).toEqual([11, 12, 17, 18, 19, 21, 22]);
    expect(GR3X_HALATION_ALL_LOOKS.map((l) => GR3X_HALATION_ALL_COLUMNS[l])).toEqual([0, 1, 7, 8, 9, 11, 6]);
    expect((GR3X_HALATION_ALL_LOOKS as readonly number[]).some((l) => (GR3X_GRAIN_LOOKS as readonly number[]).includes(l) || l === 20)).toBe(false);
    const bytes = [GR3X_SETTING_BITS.halationAll0, GR3X_SETTING_BITS.halationAll1, GR3X_SETTING_BITS.halationAll2].map((b) => b.byte);
    expect(bytes).toEqual([0x9b2, 0x9b3, 0x9c2]);
    for (const b of bytes) expect((GR3X_FREE_SETTING_BYTES as readonly number[]).includes(b)).toBe(true);
    const all = Object.values(GR3X_SETTING_BITS).map((b) => `${b.byte}:${b.shift}`);
    expect(new Set(all).size).toBe(all.length);
  });

  it('the accessors and the stash code assemble', () => {
    let at = 0x54000000;
    const code = (source: string) => { const a = at; at += assembleWords(source, a).length * 4; return a; };
    const e = installGr3xHalationAllAccessors({ code }, { hal: 0x54100000, halPut: 0x54100100, halText: 0x54100200, col: 0x54100300, colPut: 0x54100400 });
    expect(Object.values(e).every((x) => x >= 0x54000000 && x < at)).toBe(true);
    expect(assembleWords(`push {r0-r5,ip,lr};nolevel:${gr3xHalationAllStashAsm()}pop {r0-r5,ip,lr};bx lr;`, 0x54200000).length).toBeGreaterThan(20);
  });

  it('the grain module is GR IV\'s', () => {
    expect(gr3xGrainModule().length % 4).toBe(0);
  });
});
