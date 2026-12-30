// SPDX-License-Identifier: GPL-2.0-only
/**
 * Zero-crop 3K (3072x1728) movies, alone and next to 4K (GR IV 1.20 and 1.21; `src/fw/gr4v120/aspect/movie3k.ts`).
 * Needs the official firmware files (GRMOD_GR4_120_FIRMWARE, GRMOD_GR4_121_FIRMWARE). What the camera's code does with them is checked in
 * an emulator by `tools/movie3k/check.py`, `tools/moviemenu/check.py` (3k) and `tools/movie4kaf/check.py` (3k).
 */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Engine } from '../src';
import { LATCH_3K, LATCH_4K_AF, MOVIE_3K_BIT, MOVIE_4K_BIT, MOVIE_SENSOR_SR_BIT } from '../src/fw/gr4v120/aspect/movie4k';
import { MAP12_GROUPS } from '../src/fw/gr4v120/aspect/movie3k';

const files = [
  ['1.20', process.env.GRMOD_GR4_120_FIRMWARE],
  ['1.21', process.env.GRMOD_GR4_121_FIRMWARE],
].filter(([, f]) => !!f && existsSync(f)) as [string, string][];

it('3K has its own bit in the settings and in the latch, and a latch the movie AF takes for "no phase data"', () => {
  expect(MOVIE_3K_BIT & (MOVIE_4K_BIT | MOVIE_SENSOR_SR_BIT)).toBe(0);
  expect(LATCH_3K & 1).toBe(1);
  expect(LATCH_3K & LATCH_4K_AF & ~1).toBe(0);
  expect(MAP12_GROUPS.reduce((n, g) => n + g.values.length, 0)).toBe(123);
});

describe.skipIf(files.length === 0)('3K movies', () => {
  it.each(files)('GR IV %s: 3K alone and with 4K build, verify and read back', async (_release, path) => {
    const eng = await Engine.open(new Uint8Array(readFileSync(path)));
    expect(eng.info.features).toMatchObject({ movie3k: true, movie4k: true });
    const all = { movieSr: true, videoAf: true, hlgPhoto: true, batteryPercent: true, movieExposure: true, hdrGainMap: true, directFlash: true } as const;
    for (const options of [{ movie3k: true }, { theme: 'ios' as const, movie3k: true }, { movie3k: true, movie4k: true }, { movie3k: true, movie4k: true, videoAf: true, movieSr: true }, { theme: 'ios' as const, movie3k: true, movie4k: true }, { theme: 'modern' as const, movie3k: true, movie4k: true }, { ...all, movie3k: true }, { ...all, movie3k: true, movie4k: true }]) {
      const b = await eng.buildFirmware([], [], [], options);
      expect(Object.values(b.checks).every((v) => v === true)).toBe(true);
      const s = await eng.inspect(b.file);
      expect(s).toMatchObject({ verified: true, ...options });
      expect(s.movie4k).toBe('movie4k' in options ? true : undefined);
    }
  }, 600000);
});
