// SPDX-License-Identifier: GPL-2.0-only
/**
 * BT.2100 HLG Photo (`src/fw/aspect/hlg.ts`, GR IV 1.11 / 1.20 / 1.21).
 *
 * Pure asset and curve tests always run; per-release firmware build & strict inspect tests run
 * against testdata/private/official.bin (1.11), GRMOD_GR4_120_FIRMWARE (1.20), and
 * GRMOD_GR4_121_FIRMWARE (1.21) when present.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Engine, fw } from '../src';
import type { BuildOptions, ExtraSlotSpec } from '../src';
import {
  HLG_APP2_DATA, HLG_APP2_GROWTH, HLG_HOOK_SITE, HLG_ICC, HLG_MATRIX_Q13,
  HLG_REWRITE_CALL, HLG_SETUP_APPN_INFO, HLG_SLOT_NAME, HLG_WRITE_CALL,
  buildHlgCurve, drawHlgIcon, hlgSlotSpec,
} from '../src/fw/aspect/hlg';

const P = fileURLToPath(new URL('../testdata/private/', import.meta.url));

interface ReleaseSpec {
  version: string;
  path: string;
  tones: number;
  officialRtosLen: number;
  ram: { source: number; destination: number; length: number };
  hlgHook: number;
  hlgWriteCall: number;
  hlgRewriteCall: number;
  jpegExecute: number;
  writerVtable: number;
  toneMov: readonly [number, number];
  maMov: readonly [number, number];
  gammaMov: readonly [number, number];
  extraFirst: number;
}

const RELEASES: readonly ReleaseSpec[] = [
  {
    version: '1.11',
    path: P + 'official.bin',
    tones: 34,
    officialRtosLen: 0x13d2ac0,
    ram: { source: 0x5437b640, destination: 0x55000000, length: 0x57480 },
    hlgHook: HLG_HOOK_SITE,
    hlgWriteCall: HLG_WRITE_CALL,
    hlgRewriteCall: HLG_REWRITE_CALL,
    jpegExecute: 0x537034b4,
    writerVtable: 0x53fa7548,
    toneMov: [0x53925f9c, 0x53925fa4],
    maMov: [0x53925fc8, 0x53925fd0],
    gammaMov: [0x53926020, 0x53926028],
    extraFirst: 34,
  },
  {
    version: '1.20',
    path: process.env.GRMOD_GR4_120_FIRMWARE || P + 'official120.bin',
    tones: 38,
    officialRtosLen: 0x140b600,
    ram: { source: 0x543b3100, destination: 0x55000000, length: 0x58500 },
    hlgHook: 0x53832b60,
    hlgWriteCall: 0x53832c50,
    hlgRewriteCall: 0x53832ea0,
    jpegExecute: 0x53727e10,
    writerVtable: 0x53fdde18,
    toneMov: [0x5394dfb4, 0x5394dfbc],
    maMov: [0x5394dfe0, 0x5394dfe8],
    gammaMov: [0x5394e038, 0x5394e040],
    extraFirst: 38,
  },
  {
    version: '1.21',
    path: process.env.GRMOD_GR4_121_FIRMWARE || P + 'official121.bin',
    tones: 38,
    officialRtosLen: 0x140ce00,
    ram: { source: 0x543b4900, destination: 0x55000000, length: 0x58500 },
    hlgHook: 0x53833a28,
    hlgWriteCall: 0x53833b18,
    hlgRewriteCall: 0x53833d68,
    jpegExecute: 0x53728860,
    writerVtable: 0x53fdf5a0,
    toneMov: [0x5394f57c, 0x5394f584],
    maMov: [0x5394f5a8, 0x5394f5b0],
    gammaMov: [0x5394f600, 0x5394f608],
    extraFirst: 38,
  },
];

const rtosOf = (file: Uint8Array): Uint8Array => {
  const d = new fw.Firmware(file).decoded;
  const r = fw.sectionsOf(d).find((x) => x.name === 'RTOS')!;
  return d.subarray(r.offset, r.offset + r.size);
};

const word = (rtos: Uint8Array, addr: number): number =>
  new DataView(rtos.buffer, rtos.byteOffset, rtos.byteLength).getUint32(addr - 0x53000000, true);

const branchTarget = (at: number, w: number): number => (at + 8 + (((w & 0xffffff) << 8) >> 6)) >>> 0;

const movImm = (w: number): number => (((w >>> 16) & 0xf) << 12) | (w & 0xfff);

const movwMovtPair = (rtos: Uint8Array, loAt: number, hiAt: number): number =>
  ((movImm(word(rtos, hiAt)) << 16) | movImm(word(rtos, loAt))) >>> 0;

const movwEnc = (reg: number, imm16: number): number =>
  (0xe3000000 | (reg << 12) | ((imm16 & 0xf000) << 4) | (imm16 & 0xfff)) >>> 0;

const movtEnc = (reg: number, imm16: number): number =>
  (0xe3400000 | (reg << 12) | ((imm16 & 0xf000) << 4) | (imm16 & 0xfff)) >>> 0;

function readMappedWord(rtos: Uint8Array, ram: ReleaseSpec['ram'], addr: number): number {
  let a = addr >>> 0;
  if (a >= ram.destination && a < ram.destination + ram.length) {
    a = ram.source + (a - ram.destination);
  }
  return word(rtos, a);
}

function makeExtraSlot(eng: Engine, name: string, idx: number): ExtraSlotSpec {
  const tile = eng.info.tiles.film;
  const icon = fw.composeIcon(tile, new Float32Array(40 * 40).fill(0.25 + (idx % 5) * 0.1));
  const curve = Array.from({ length: 256 }, (_, i) => Math.min(16383, i * 64));
  return { name, matrixQ13: [8192, 0, 0, 0, 8192, 0, 0, 0, 8192], curves: [curve, curve, curve], icon };
}

describe('HLG Photo: assets, curve, matrix, and icon', () => {
  it('defines the HLG slot name and Q13 Rec.2020 matrix with row sums equal to 8192', () => {
    expect(HLG_SLOT_NAME).toBe('HLG');
    expect(HLG_MATRIX_Q13).toHaveLength(9);
    for (let r = 0; r < 3; r++) {
      expect(HLG_MATRIX_Q13[r * 3] + HLG_MATRIX_Q13[r * 3 + 1] + HLG_MATRIX_Q13[r * 3 + 2]).toBe(8192);
    }
    expect(HLG_SETUP_APPN_INFO).toBe(0x5380be88);
  });

  it('embeds the 532-byte BT.2100 HLG ICC v4.4 profile with cicp [9, 18, 0, 1] inside 572-byte zero-padded APP2 payload', () => {
    expect(HLG_ICC.length).toBe(532);
    const dv = new DataView(HLG_ICC.buffer, HLG_ICC.byteOffset, HLG_ICC.byteLength);
    expect(dv.getUint32(0, false)).toBe(532);
    const cicpAt = Buffer.from(HLG_ICC).lastIndexOf('cicp');
    expect(cicpAt).toBe(0x208);
    expect([...HLG_ICC.subarray(cicpAt + 4, cicpAt + 12)]).toEqual([0, 0, 0, 0, 9, 18, 0, 1]);

    expect(HLG_APP2_DATA.length).toBe(572);
    expect(HLG_APP2_DATA.length % 4).toBe(0);
    expect(HLG_APP2_DATA.length / 4).toBe(143);
    expect(4 + HLG_APP2_DATA.length).toBe(HLG_APP2_GROWTH);
    expect(HLG_APP2_GROWTH).toBe(0x240);
    expect(Buffer.from(HLG_APP2_DATA.subarray(0, 14))).toEqual(Buffer.from('ICC_PROFILE\0\x01\x01', 'latin1'));
    expect(Buffer.from(HLG_APP2_DATA.subarray(14, 14 + 532))).toEqual(Buffer.from(HLG_ICC));
    expect(HLG_APP2_DATA.subarray(14 + 532).every((b) => b === 0)).toBe(true);
  });

  it('generates a monotonic 256-point 14-bit BT.2408 HLG curve from 0 to 16383', () => {
    const curve = buildHlgCurve();
    expect(curve).toHaveLength(256);
    expect(curve[0]).toBe(0);
    // Input domain steps by 64/16383 up to i = 255 (16320/16383 ~= 0.99615), giving 16289 at 255.
    expect(curve[255]).toBeLessThanOrEqual(16383);
    expect(curve[255]).toBeGreaterThan(16000);
    for (let i = 1; i < 256; i++) {
      expect(curve[i]).toBeGreaterThanOrEqual(curve[i - 1]);
      expect(curve[i]).toBeLessThanOrEqual(16383);
    }
    expect(curve[128]).toBeGreaterThan(6000);
    expect(curve[128]).toBeLessThan(13000);
  });

  it('draws a crisp 40x40 RGBA8888 Ricoh-style HLG icon and builds a clean ExtraSlotSpec without halation', () => {
    const icon = drawHlgIcon();
    expect(icon).toHaveLength(40 * 40 * 4);
    expect(icon[3]).toBe(0); // (0, 0) outside tile margin
    expect(icon[(2 * 40 + 1) * 4 + 3]).toBe(255); // (1, 2) top-left inner border
    expect(icon[(15 * 40 + 6) * 4]).toBe(255); // bright white 'H' left stroke

    const spec = hlgSlotSpec();
    expect(spec.name).toBe('HLG');
    expect(Array.from(spec.matrixQ13)).toEqual([...HLG_MATRIX_Q13]);
    expect(spec.curves).toHaveLength(3);
    expect(spec.curves[0]).toEqual(spec.curves[1]);
    expect(spec.curves[0]).toEqual(spec.curves[2]);
    expect(Buffer.from(spec.icon)).toEqual(Buffer.from(icon));
    expect(spec.halation).toBeUndefined();
  });
});

for (const rel of RELEASES) {
  describe.skipIf(!existsSync(rel.path))(`HLG Photo: GR IV ${rel.version}`, () => {
    it('offers HLG Photo, builds standalone, preserves Slot 22, uses neutral T_MA[0], installs APP2 hook, and rejects 1-byte tampering', async () => {
      const raw = new Uint8Array(readFileSync(rel.path));
      const eng = await Engine.open(raw);
      expect(eng.info.version).toBe(rel.version);
      expect(eng.info.features.hlgPhoto).toBe(true);

      const offParsed = new fw.Firmware(raw);
      const offRtosSec = offParsed.sections().find((x) => x.name === 'RTOS')!;
      const offRtos = offParsed.decoded.subarray(offRtosSec.offset, offRtosSec.offset + offRtosSec.size);
      expect(word(offRtos, rel.hlgHook)).toBe(0xe24bd014);

      const built = await eng.buildFirmware([], [], [], { hlgPhoto: true });
      expect(Object.values(built.checks).every((v) => v === true)).toBe(true);
      expect(built.features.hlgPhoto).toBe(true);

      const seen = await eng.inspect(built.file);
      expect(seen.kind).toBe('modified');
      expect(seen.verified).toBe(true);
      expect(seen.hlgPhoto).toBe(true);
      expect(seen.extraSlots).toEqual([]);

      const builtRtos = rtosOf(built.file);

      // Slot 22 (HDR Tone) tables remain 100% untouched; HLG slot inherits factory neutral T_MA[0] across all 3 variants.
      const offTone = movwMovtPair(offRtos, rel.toneMov[0], rel.toneMov[1]);
      const offMa = movwMovtPair(offRtos, rel.maMov[0], rel.maMov[1]);
      const offGamma = movwMovtPair(offRtos, rel.gammaMov[0], rel.gammaMov[1]);
      const builtTone = movwMovtPair(builtRtos, rel.toneMov[0], rel.toneMov[1]);
      const builtMa = movwMovtPair(builtRtos, rel.maMov[0], rel.maMov[1]);
      const builtGamma = movwMovtPair(builtRtos, rel.gammaMov[0], rel.gammaMov[1]);

      const builtCols = rel.tones + 1;
      for (let v = 0; v < 3; v++) {
        expect(readMappedWord(builtRtos, rel.ram, builtTone + 4 * (v * builtCols + 22)))
          .toBe(readMappedWord(offRtos, rel.ram, offTone + 4 * (v * rel.tones + 22)));
        expect(readMappedWord(builtRtos, rel.ram, builtMa + 4 * (v * builtCols + 22)))
          .toBe(readMappedWord(offRtos, rel.ram, offMa + 4 * (v * rel.tones + 22)));
        expect(readMappedWord(builtRtos, rel.ram, builtGamma + 4 * (v * builtCols + 22)))
          .toBe(readMappedWord(offRtos, rel.ram, offGamma + 4 * (v * rel.tones + 22)));

        const neutralMa0 = readMappedWord(offRtos, rel.ram, offMa + 4 * (v * rel.tones + 0));
        expect(readMappedWord(builtRtos, rel.ram, builtMa + 4 * (v * builtCols + rel.tones)))
          .toBe(neutralMa0);
      }

      // SetupAppNInfo hook branches into appended RTOS and embeds exact Write / Rewrite return addresses + 572B APP2 payload.
      const hookWord = word(builtRtos, rel.hlgHook);
      expect(hookWord >>> 24).toBe(0xea);
      const hookTarget = branchTarget(rel.hlgHook, hookWord);
      expect(hookTarget - 0x53000000).toBeGreaterThanOrEqual(rel.officialRtosLen);
      const writeRet = (rel.hlgWriteCall + 4) >>> 0;
      const rewriteRet = (rel.hlgRewriteCall + 4) >>> 0;
      expect(word(builtRtos, hookTarget + 12)).toBe(movwEnc(2, writeRet & 0xffff));
      expect(word(builtRtos, hookTarget + 16)).toBe(movtEnc(2, writeRet >>> 16));
      expect(word(builtRtos, hookTarget + 32)).toBe(movwEnc(2, rewriteRet & 0xffff));
      expect(word(builtRtos, hookTarget + 36)).toBe(movtEnc(2, rewriteRet >>> 16));

      const appended = builtRtos.subarray(rel.officialRtosLen);
      const app2At = Buffer.from(appended).indexOf(Buffer.from(HLG_APP2_DATA));
      expect(app2At).toBeGreaterThanOrEqual(0);
      expect(Buffer.from(appended).indexOf(Buffer.from(HLG_APP2_DATA), app2At + 1)).toBe(-1);

      // 1-byte tamper in the embedded HLG ICC payload with checksum balanced -> valid container, strict inspect verified: false.
      const builtParsed = new fw.Firmware(built.file);
      const tampered = new Uint8Array(builtParsed.decoded);
      const rSec = builtParsed.sections().find((x) => x.name === 'RTOS')!;
      const flipAt = rSec.offset + rel.officialRtosLen + app2At + 20;
      tampered[flipAt] ^= 1;
      const sumAt = rSec.offset + rSec.size - 4;
      tampered.fill(0, sumAt, sumAt + 4);
      const comp = (-fw.sum32(tampered)) >>> 0;
      new DataView(tampered.buffer, tampered.byteOffset).setUint32(sumAt, comp, true);
      expect(fw.sum32(tampered)).toBe(0);
      const rePacked = fw.build(builtParsed, tampered).out;
      const tamperedSummary = await eng.inspect(rePacked);
      expect(tamperedSummary.kind).toBe('modified');
      expect(tamperedSummary.verified).toBe(false);
    }, 120_000);

    it('enforces the shared 20-slot limit (19 user slots + HLG succeeds; 20 user slots + HLG throws too-many-slots) and rejects non-boolean flag', async () => {
      const raw = new Uint8Array(readFileSync(rel.path));
      const eng = await Engine.open(raw);
      const slots19 = Array.from({ length: 19 }, (_, i) => makeExtraSlot(eng, `Slot ${i + 1}`, i));
      const ok = await eng.buildFirmware([], [], [], { extraSlots: slots19, hlgPhoto: true });
      expect(Object.values(ok.checks).every((v) => v === true)).toBe(true);
      const seen = await eng.inspect(ok.file);
      expect(seen.verified).toBe(true);
      expect(seen.hlgPhoto).toBe(true);
      expect(seen.extraSlots).toHaveLength(19);

      const slots20 = [...slots19, makeExtraSlot(eng, 'Slot 20', 19)];
      await expect(eng.buildFirmware([], [], [], { extraSlots: slots20, hlgPhoto: true })).rejects.toMatchObject({ code: 'too-many-slots' });
      await expect(eng.buildFirmware([], [], [], { hlgPhoto: 1 } as unknown as BuildOptions)).rejects.toMatchObject({ code: 'bad-edit' });
    }, 180_000);

    it('coexists with hdrGainMap (skips gain map on HLG frames while keeping baseline hdrGainMap untouched) and lookLayout', async () => {
      const raw = new Uint8Array(readFileSync(rel.path));
      const eng = await Engine.open(raw);

      const gainOnly = await eng.buildFirmware([], [], [], { hdrGainMap: true });
      expect((await eng.inspect(gainOnly.file)).hlgPhoto).toBeUndefined();
      expect(word(rtosOf(gainOnly.file), rel.hlgHook)).toBe(0xe24bd014);

      const both = await eng.buildFirmware([], [], [], {
        hdrGainMap: true,
        hlgPhoto: true,
        lookLayout: { order: [rel.extraFirst, ...eng.info.looks!.factory], hidden: [rel.extraFirst] },
      });
      expect(Object.values(both.checks).every((v) => v === true)).toBe(true);
      const seen = await eng.inspect(both.file);
      expect(seen.verified).toBe(true);
      expect(seen.hdrGainMap).toBe(true);
      expect(seen.hlgPhoto).toBe(true);
      expect(seen.lookLayout?.order[0]).toBe(rel.extraFirst);
      expect(seen.lookLayout?.hidden).toEqual([rel.extraFirst]);

      const r = rtosOf(both.file);
      expect(word(r, rel.hlgHook) >>> 24).toBe(0xea);
      expect(word(r, rel.jpegExecute) >>> 24).toBe(0xea);
      const countStub = word(r, rel.writerVtable + 10 * 4);
      expect(countStub - 0x53000000).toBeGreaterThanOrEqual(rel.officialRtosLen);
      // Writer stub checks trailing APP2 FF E2 02 40 'ICC_' magic before skipping HDR gain map.
      const stubSlice = r.subarray(countStub - 0x53000000, countStub - 0x53000000 + 256);
      const dv = new DataView(stubSlice.buffer, stubSlice.byteOffset, stubSlice.byteLength);
      const words: number[] = [];
      for (let i = 0; i + 4 <= stubSlice.length; i += 4) words.push(dv.getUint32(i, true));
      expect(words).toContain(0xe35300e2); // cmp r3, #0xe2
      expect(words).toContain(0xe353005f); // cmp r3, #'_'
    }, 180_000);

    if (rel.version !== '1.11') {
      it('combines with wbPerLook / halationAll (even without user extraSlots) and with modernTheme + handheldNight', async () => {
        const raw = new Uint8Array(readFileSync(rel.path));
        const eng = await Engine.open(raw);
        const combo1 = await eng.buildFirmware([], [], [], { hlgPhoto: true, wbPerLook: true, halationAll: true });
        expect(Object.values(combo1.checks).every((v) => v === true)).toBe(true);
        expect(await eng.inspect(combo1.file)).toMatchObject({
          verified: true,
          hlgPhoto: true,
          wbPerLook: true,
          halationAll: true,
        });

        const combo2 = await eng.buildFirmware([], [], [], {
          hlgPhoto: true,
          hdrGainMap: true,
          theme: 'modern',
          handheldNight: true,
        });
        expect(Object.values(combo2.checks).every((v) => v === true)).toBe(true);
        expect(await eng.inspect(combo2.file)).toMatchObject({
          verified: true,
          hlgPhoto: true,
          hdrGainMap: true,
          theme: 'modern',
          handheldNight: true,
        });
      }, 240_000);
    }
  });
}
