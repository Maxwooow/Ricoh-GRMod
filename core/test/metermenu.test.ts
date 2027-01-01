// SPDX-License-Identifier: GPL-2.0-only
/**
 * The zone metering display's menu texts (`gr4v120/aspect/metermenu.ts`): every character is one the camera has in
 * that language (a character the camera's font of a language lacks would show as a gap).
 * Needs GRMOD_GR4_120_FIRMWARE (or testdata/private/official120.bin). The menu's functions are run by
 * tools/gr4v120/meter/test_menu.py inside a built RTOS.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fw } from '../src';
import { LANGS, allowedChars } from '../src/fw/gr4v120/names';
import {
  METER_ALL_NAMES, METER_BURN_NAMES, METER_COUNT_TEXTS, METER_EV_TEXTS, METER_FROM_NAMES, METER_HEXAGONS_NAMES, METER_NAMES, METER_SHOWN_NAMES, METER_SQUARES_NAMES,
  METER_VALUED_NAMES, METER_ZONES_NAMES, meterLayoutNames, meterLayoutTitles,
} from '../src/fw/gr4v120/aspect/metermenu';

const file120 = process.env.GRMOD_GR4_120_FIRMWARE || fileURLToPath(new URL('../testdata/private/official120.bin', import.meta.url));

describe.skipIf(!existsSync(file120))('zone metering menu texts', () => {
  it('every character is in the camera\'s own texts of that language', () => {
    const d = new fw.Firmware(new Uint8Array(readFileSync(file120))).decoded;
    const sets: Record<string, readonly string[]> = {
      name: METER_NAMES, zones: METER_ZONES_NAMES, from: METER_FROM_NAMES, shown: METER_SHOWN_NAMES, hexagons: METER_HEXAGONS_NAMES, squares: METER_SQUARES_NAMES, all: METER_ALL_NAMES, valued: METER_VALUED_NAMES, burn: METER_BURN_NAMES,
      // (the title "Style / Number of Zones" is the date imprint's "Style", on cameras since that menu, a slash and `zones`)
      ...Object.fromEntries(METER_COUNT_TEXTS.map((_, i) => [`layout ${i}`, LANGS.map((_l, k) => meterLayoutNames(k)[i])])),
    };
    const missing: string[] = [];
    LANGS.forEach((lang, k) => {
      const allowed = allowedChars(d, lang);
      for (const [what, names] of Object.entries(sets)) {
        expect(names.length).toBe(LANGS.length);
        // 表 of the Chinese name (分区测光表, the owner's, 2026-12-31) is not among the camera's own Simplified Chinese texts, but its
        // fonts are full character sets (RT_CN_S, RT_CN_T: as for the date imprint's 戳, 样 and 向, Direct Flash's 背 / 景). On a camera with test firmware 186: the name shows.
        const lacks = [...names[k]].filter((c) => !allowed.has(c.charCodeAt(0)) && !(what === 'name' && (lang === 'zh-CN' || lang === 'zh-TW') && c === '表'));
        if (lacks.length) missing.push(`${lang} ${what} "${names[k]}": ${lacks.join(' ')}`);
      }
      for (const s of [...METER_COUNT_TEXTS, ...METER_EV_TEXTS]) {
        const lacks = [...s].filter((c) => !allowed.has(c.charCodeAt(0)));
        if (lacks.length) missing.push(`${lang} "${s}": ${lacks.join(' ')}`);
      }
    });
    expect(meterLayoutTitles().length).toBe(LANGS.length);
    expect(meterLayoutTitles()[2]).toBe('Style / Number of Zones');
    expect(missing).toEqual([]);
  });
});
