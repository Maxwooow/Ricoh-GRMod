// SPDX-License-Identifier: GPL-2.0-only
/**
 * Exposure modes for movies on GR III / IIIx (`gr3x/movieexp.ts`): the option, and the 30 checked words on the
 * official 2.10 RTOS (GRMOD_RTOS_DIR/gr3_v210.rtos; skipped without it). The camera's code with the patches is run
 * by tools/gr3extras/movieexp_check.py on builds of 2.10, 2.20 and 2.21.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { assembleWords } from '../src/fw/aspect/arm';
import { normalizeGr3xExtras } from '../src/fw/gr3x/extras';
import { installGr3xMovieExposure } from '../src/fw/gr3x/movieexp';

describe('movieExposure option (GR III / IIIx extras)', () => {
  it('is recorded when true, left out when false, refused otherwise', () => {
    expect(normalizeGr3xExtras({ movieExposure: true })).toEqual({ movieExposure: true });
    expect(normalizeGr3xExtras({ movieExposure: false })).toBeUndefined();
    expect(() => normalizeGr3xExtras({ movieExposure: 1 })).toThrow();
  });
});

const RTOS = `${process.env.GRMOD_RTOS_DIR ?? '/nonexistent'}/gr3_v210.rtos`;
describe.skipIf(!existsSync(RTOS))('movie exposure on GR III 2.10', () => {
  it('changes 30 distinct words, each checked against the official word, and appends three pieces of code', () => {
    const image = readFileSync(RTOS);
    const word = (a: number) => image.readUInt32LE(a - 0x53000000);
    const patches: [number, number, number][] = [];
    let next = 0x540c0000;
    const code = (source: string) => { const at = next; next += 4 * assembleWords(source, at).length; return at; };
    const entries = installGr3xMovieExposure({ code, word, patch: (a, e, r) => { patches.push([a, e, r]); } });
    expect(patches).toHaveLength(30);
    expect(new Set(patches.map(p => p[0])).size).toBe(30);
    for (const [a, e, r] of patches) {
      expect(word(a), a.toString(16)).toBe(e);
      expect(r).not.toBe(e);
    }
    expect(Object.keys(entries).sort()).toEqual(['movieExposureBulb', 'movieExposureFrontDial', 'movieExposureMode']);
  });
});
