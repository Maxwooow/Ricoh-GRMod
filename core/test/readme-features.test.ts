// SPDX-License-Identifier: GPL-2.0-only
/**
 * The README's table of which camera and firmware has which addition, made from what the engine itself
 * reports for each official file (`info.features`, `info.capabilities`), the same list the app decides its
 * switches by, and from releases.json for the camera lines and their versions. The table is between the
 * `<!-- BEGIN features -->` and `<!-- END features -->` lines of README.md; this test fails when it is not
 * what the engine gives.
 *
 * Needs the eleven official files (as golden-builds.test.ts); skipped when one is missing.
 * GRMOD_README=write writes the table into README.md instead of comparing.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Engine } from '../src';
import type { FirmwareInfo } from '../src';

const README = fileURLToPath(new URL('../../README.md', import.meta.url));
const RELEASES = fileURLToPath(new URL('../../releases.json', import.meta.url));
const write = process.env.GRMOD_README === 'write';
const FILES: (string | undefined)[] = [
  fileURLToPath(new URL('../testdata/private/official.bin', import.meta.url)),
  process.env.GRMOD_GR4_120_FIRMWARE, process.env.GRMOD_GR4_121_FIRMWARE,
  process.env.GRMOD_GR3_FIRMWARE, process.env.GRMOD_GR3_220_FIRMWARE, process.env.GRMOD_GR3_221_FIRMWARE, process.env.GRMOD_GR3_222_FIRMWARE,
  process.env.GRMOD_GR3X_FIRMWARE, process.env.GRMOD_GR3X_170_FIRMWARE, process.env.GRMOD_GR3X_171_FIRMWARE, process.env.GRMOD_GR3X_172_FIRMWARE,
];
const have = FILES.every((f) => !!f && existsSync(f));

/** `mono`: the GR IV Monochrome (it builds on the GR IV files, but has no added looks: the app offers it none). */
type Has = (i: FirmwareInfo, mono: boolean) => boolean;
const gr4 = (i: FirmwareInfo): boolean => i.family === 'gr4';
const f = (k: keyof FirmwareInfo['features']): Has => (i) => !!i.features[k];
const colourOnly = (k: keyof FirmwareInfo['features']): Has => (i, mono) => !mono && !!i.features[k];

/** One row per addition, in the order and with the names of the Features list above the table. */
const ROWS: [string, Has][] = [
  ['Image Control presets (`.cube` / `.xmp` looks)', (i, mono) => i.capabilities.presets && !mono],
  ['Aspect ratios', (i) => i.capabilities.build],
  ['Matte outside an added ratio', f('ratioShade')],
  ['Power-off images', (i) => i.capabilities.menuPictures || i.capabilities.wallpaper],
  ['Soft focus', (i) => !!i.features.softFocus],
  // GR IV: the added slots have it; GR III / IIIx: every film
  ['Halation', (i, mono) => !gr4(i) || !mono],
  ['Halation for every look', colourOnly('halationAll')],
  ['Date imprint', f('dateStamp')],
  ['Monochrome looks on colour models', colourOnly('monoUnlock')],
  ['Direct Flash', f('directFlash')],
  ['Pre-flash (TTL) metering for a GF-2', f('flashTtl')],
  ['HDR gain maps', f('hdrGainMap')],
  ['HLG photo (experimental)', colourOnly('hlgPhoto')],
  ['More ADJ options', (i) => (i.features.maxAdjSlots ?? 5) > 5],
  ['Battery percentage', f('batteryPercent')],
  ['Exposure preview', f('exposurePreview')],
  ['Auto screen brightness', f('brightAuto')],
  ['Shadow Correction, learned Auto', f('shadowLearn')],
  ['Film grain', f('filmGrain')],
  // one switch of the app for the engine's additions (3K and 4K movies, the movie AF, the sensor-shift shake reduction for movies)
  ['Video Recording Enhancements (3K and 4K, phase-detect AF, sensor-shift SR)', (i) => !!i.features.videoAf && !!i.features.movie3k && !!i.features.movie4k && !!i.features.movieSr],
  ['Exposure Control in Video Mode', f('movieExposure')],
  ['Learned auto white balance', f('awbLearn')],
  ['Subject Recognition', f('subjectAf')],
  ['Focus Distance Display', f('afDistance')],
  ['Handheld Night', f('handheldNight')],
  ['Protect Shortcut', f('lockProtect')],
  ['Modern UI (experimental)', f('modernTheme')],
  ['iOS 27 Camera Style', f('modernTheme')],
  ['Constant Light', f('constantLight')],
  ['Sensor Shift', f('sensorShift')],
  ['Zone Metering Display', f('meterView')],
  ['Distance unit (feet)', f('distanceFeet')],
  ['White balance per look', colourOnly('wbPerLook')],
  ['Custom 1 / 2 first', f('customsBeforeFilms')],
  ['Look order on the camera', f('lookMenu')],
  ['Custom grid lines', f('customGrid')],
  ['Faster AF in low light', f('dimLightAf')],
];

interface Group { id: string; label: string; releases: { version: string; firmwareSha256: string }[] }

/** The table: a column per camera line of releases.json; a cell ✓ (every version), the versions, or nothing. */
function table(infos: Map<string, FirmwareInfo>): string {
  const groups: Group[] = JSON.parse(readFileSync(RELEASES, 'utf8')).groups;
  const head = `| Feature | ${groups.map((g) => g.label).join(' | ')} |`;
  const rule = `| --- |${groups.map(() => ' :---: |').join('')}`;
  const rows = ROWS.map(([name, has]) => {
    const cells = groups.map((g) => {
      // oldest first
      const versions = [...g.releases].reverse().filter((r) => {
        const info = infos.get(r.firmwareSha256);
        if (!info) throw new Error(`${g.id} ${r.version}: no engine info for ${r.firmwareSha256}`);
        return has(info, g.id === 'mono');
      }).map((r) => r.version);
      return versions.length === g.releases.length ? '✓' : versions.join(', ');
    });
    return `| ${name} | ${cells.join(' | ')} |`;
  });
  return `\n✓: every supported firmware of that camera; otherwise the firmware versions that have it. The app only offers what the chosen firmware supports. The GR IV Monochrome builds on the GR IV 1.20 / 1.21 files and has no added looks; its column is what the app offers it.\n\n${head}\n${rule}\n${rows.join('\n')}\n\n`;
}

describe.skipIf(!have)('README feature table', () => {
  it('is what the engine reports for each official file', async () => {
    const infos = new Map<string, FirmwareInfo>();
    for (const file of FILES) {
      const eng = await Engine.open(new Uint8Array(readFileSync(file!)));
      infos.set(eng.info.sha256, eng.info);
    }
    const body = table(infos);
    const text = readFileSync(README, 'utf8');
    const begin = text.indexOf('<!-- BEGIN features'), end = text.indexOf('<!-- END features');
    expect(begin, 'README.md: the BEGIN features / END features lines').toBeGreaterThan(0);
    expect(end).toBeGreaterThan(begin);
    const from = text.indexOf('\n', begin) + 1, to = text.lastIndexOf('\n', end) + 1;
    if (write) writeFileSync(README, text.slice(0, from) + body + text.slice(to));
    else expect(text.slice(from, to), 'README.md: the feature table (GRMOD_README=write to update it)').toBe(body);
  }, 600000);
});
