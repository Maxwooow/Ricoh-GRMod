// SPDX-License-Identifier: GPL-2.0-only
/**
 * Zero-Crop 28mm 3K UHD (3072x1728, 2x2 binning) movie patch tests (GR IV 1.20 and 1.21).
 * Needs the official firmware files (GRMOD_GR4_120_FIRMWARE, GRMOD_GR4_121_FIRMWARE).
 * ARM instruction execution is verified in Unicorn by `tools/movie3k/check.py`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Engine } from '../src';

const files = [
  ['1.20', process.env.GRMOD_GR4_120_FIRMWARE],
  ['1.21', process.env.GRMOD_GR4_121_FIRMWARE],
].filter(([, f]) => !!f && existsSync(f)) as [string, string][];

describe.skipIf(files.length === 0)('Zero-Crop 3K (28mm 2x2) movie patch', () => {
  it.each(files)('GR IV %s: builds 3K alone, passes selfcheck, reads back, and enforces mutual exclusion with 4K', async (_release, fwPath) => {
    const raw = new Uint8Array(readFileSync(fwPath));
    const eng = await Engine.open(raw);
    const info = eng.info;
    expect(info.features.movie3k).toBe(true);
    expect(info.features.movie4k).toBe(true);

    // 1. Mutual exclusion with movie4k must throw bad-edit
    await expect(eng.buildFirmware([], [], [], { movie3k: true, movie4k: true })).rejects.toThrow(/cannot both be enabled|cannot be combined/i);

    // 2. Build 3K alone + full selfcheck + readback
    const solo = await eng.buildFirmware([], [], [], { movie3k: true });
    expect(Object.values(solo.checks).every((v) => v === true)).toBe(true);
    const soloSummary = await eng.inspect(solo.file);
    expect(soloSummary.movie3k).toBe(true);
    expect(soloSummary.movie4k).toBeUndefined();

    // 3. Build 3K combined with Sensor-Shift Movie SR, Video Phase AF, Movie Exposure, HLG, etc.
    const combo = await eng.buildFirmware([], [], [], {
      movie3k: true,
      movieSr: true,
      videoAf: true,
      hlgPhoto: true,
      batteryPercent: true,
      movieExposure: true,
      hdrGainMap: true,
      directFlash: true,
    });
    expect(Object.values(combo.checks).every((v) => v === true)).toBe(true);
    const comboSummary = await eng.inspect(combo.file);
    expect(comboSummary).toMatchObject({
      movie3k: true,
      movieSr: true,
      videoAf: true,
      hlgPhoto: true,
      batteryPercent: true,
      movieExposure: true,
      hdrGainMap: true,
      directFlash: true,
    });
    expect(comboSummary.movie4k).toBeUndefined();
  }, 60000);
});
