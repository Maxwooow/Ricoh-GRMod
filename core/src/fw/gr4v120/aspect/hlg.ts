// SPDX-License-Identifier: GPL-2.0-only
/**
 * BT.2100 HLG Photo support as a dedicated added Image Control slot:
 *  - Fixed slot name `'HLG'`, crisp 40x40 Ricoh-style tile icon, Rec.2020 Q13 colour matrix,
 *    BT.2408-calibrated 14-bit 256-point HLG tone curve, and factory neutral multi-axis bypass (`T_MA[0]`).
 *  - Leaves factory Slot 22 (`HDR Tone`) completely untouched.
 *  - Hooks `ExifJpegWriter::SetupAppNInfo` epilogue (`HLG_HOOK_SITE`) to embed the 532-byte
 *    BT.2100 HLG CICP [9, 18, 0, 1] ICC profile in an APP2 marker whenever the image uses the
 *    allocated HLG style ID (works identically for both initial JPEG write and in-camera RAW
 *    development / Rewrite across GR IV 1.11, 1.20, and 1.21 by checking the Write return address).
 */
import { GR4_CAMERA } from '../../../color/camera';
import { srgbToLin } from '../../../color/math';
import { ICON_H, ICON_W, TILE_BG, TILE_BORDER } from '../icons';
import { adr } from '../target';
import { assembleWords, branchWord } from './arm';
import { Patch, expectWord } from './build';
import type { ExtraSlotSpec } from './slots';

export const HLG_SLOT_NAME = 'HLG';

/** Linear Camera Standard -> Rec.2020 Q13 matrix (rows sum to 8192). */
export const HLG_MATRIX_Q13: readonly number[] = [
  5546, 2769, -123,
  807, 7629, -244,
  -9, 1131, 7070,
];

/**
 * ICC v4.4 BT.2100 HLG profile (`cicp` tag = [9, 18, 0, 1]: BT.2020 primaries, HLG transfer,
 * RGB matrix, full range; 532 bytes).
 */
const HLG_ICC_B64 =
  'AAACFGxjbXMEQAAAbW50clJHQiBYWVogB+kADAABAAsACQAJYWNzcEFQUEwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPbWAAEAAAAA0y1SSUNP' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAKZGVzYwAAAPwAAABKY3BydAAAAUgAAAA+d3RwdAAAAYgAAAAU' +
  'clhZWgAAAZwAAAAUZ1hZWgAAAbAAAAAUYlhZWgAAAcQAAAAUclRSQwAAAdgAAAAQZ1RSQwAAAegAAAAQYlRSQwAAAfgAAAAQY2ljcAAAAggAAAAM' +
  'bWx1YwAAAAAAAAABAAAADGVuVVMAAAAuAAAAHABSAGkAYwBvAGgAIABHAFIAIABJAFYAIABCAFQALgAyADEAMAAwACAASABMAEcAAG1sdWMAAAAA' +
  'AAAAAQAAAAxlblVTAAAAIgAAABwAQwBDADAAIABQAHUAYgBsAGkAYwAgAEQAbwBtAGEAaQBuAABYWVogAAAAAAAA9tYAAQAAAADTLVhZWiAAAAAA' +
  'AACsZQAAR2////+BWFlaIAAAAAAAACppAACs4wAAB61YWVogAAAAAAAAIAgAAAuuAADL/2N1cnYAAAAAAAAAAQIzAABjdXJ2AAAAAAAAAAECMwAA' +
  'Y3VydgAAAAAAAAABAjMAAGNpY3AAAAAACRIAAQ==';

function decodeBase64(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  const B = (globalThis as { Buffer?: { from(s: string, enc: string): Uint8Array } }).Buffer;
  if (B) return new Uint8Array(B.from(b64, 'base64'));
  throw new Error('No base64 decoder available');
}

function asciiBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export const HLG_ICC: Uint8Array = decodeBase64(HLG_ICC_B64);

function joinBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

/** 14B ICC_PROFILE header + 532B HLG ICC + 26B zero pad = 572B (143 words, total 0x240B with 4B APP2 marker). */
export const HLG_APP2_DATA: Uint8Array = joinBytes([
  asciiBytes('ICC_PROFILE\0\x01\x01'),
  HLG_ICC,
  new Uint8Array(26),
]);

/** Bytes appended inside `SetupAppNInfo` buffer (`FF E2 02 40` segment + trailing SOI overlap). */
export const HLG_APP2_GROWTH = 0x240;

/** ExifJpegWriter::SetupAppNInfo and its two callers (Write / Rewrite), release-mapped. */
export const HLG_SETUP_APPN_INFO = adr(0x53832a98);
export const HLG_HOOK_SITE = adr(0x53832b60);
export const HLG_WRITE_CALL = adr(0x53832c50);
export const HLG_REWRITE_CALL = adr(0x53832ea0);

/**
 * Calibrated BT.2408 HLG tone curve (`peak_e = 1.00`, `knee_p = 2.5`): maps Standard's 14-bit
 * domain (`i * 64 / 16383`) into monotonic 14-bit ITU-R BT.2100 HLG code values (`0..16383`).
 */
export function buildHlgCurve(): Uint16Array {
  const a = 0.17883277;
  const b = 1.0 - 4.0 * a;
  const c = 0.5 - a * Math.log(4.0 * a);
  const eRef = (Math.exp((0.75 - c) / a) + b) / 12.0;
  const linMax = GR4_CAMERA.Sinv(1.0);
  const out = new Uint16Array(256);
  let run = 0;
  for (let i = 0; i < 256; i++) {
    const bi = (i * 64) / 16383.0;
    const dLin = srgbToLin(bi);
    const sLin = GR4_CAMERA.Sinv(bi) / linMax;
    const eRaw = eRef * Math.pow(dLin, 1.0 / 1.2) + (1.0 - eRef) * Math.pow(sLin, 2.5);
    const e = eRaw < 0 ? 0 : eRaw > 1 ? 1 : eRaw;
    const y = e <= 0 ? 0 : e <= 1.0 / 12.0 ? Math.sqrt(3.0 * e) : a * Math.log(12.0 * e - b) + c;
    let v = Math.round(y * 16383.0);
    if (v < run) v = run;
    if (v > 16383) v = 16383;
    run = v;
    out[i] = v;
  }
  return out;
}

const HLG_GLYPHS: readonly string[][] = [
  [
    '##....##',
    '##....##',
    '##....##',
    '##....##',
    '##....##',
    '##....##',
    '########',
    '########',
    '##....##',
    '##....##',
    '##....##',
    '##....##',
    '##....##',
    '##....##',
  ],
  [
    '##......',
    '##......',
    '##......',
    '##......',
    '##......',
    '##......',
    '##......',
    '##......',
    '##......',
    '##......',
    '##......',
    '##......',
    '########',
    '########',
  ],
  [
    '.######.',
    '########',
    '##....##',
    '##......',
    '##......',
    '##......',
    '##..####',
    '##..####',
    '##....##',
    '##....##',
    '##....##',
    '##....##',
    '########',
    '.######.',
  ],
];

/** 40x40 RGBA8888 Ricoh-style `"HLG"` menu tile icon (matching official tile alpha and 1px border). */
export function drawHlgIcon(): Uint8Array {
  const out = new Uint8Array(ICON_W * ICON_H * 4);
  for (let y = 0; y < ICON_H; y++) {
    for (let x = 0; x < ICON_W; x++) {
      const i = (y * ICON_W + x) * 4;
      if (x < 1 || x > 38 || y < 2 || y > 37) {
        out[i] = 255;
        out[i + 1] = 255;
        out[i + 2] = 255;
        out[i + 3] = 0;
        continue;
      }
      const border = x === 1 || x === 38 || y === 2 || y === 37;
      const c = border ? TILE_BORDER : TILE_BG;
      out[i] = c[0];
      out[i + 1] = c[1];
      out[i + 2] = c[2];
      out[i + 3] = 255;
    }
  }
  const ox = 6;
  const oy = 13;
  HLG_GLYPHS.forEach((glyph, g) => {
    const gx = ox + g * 10;
    glyph.forEach((row, ry) => {
      for (let rx = 0; rx < row.length; rx++) {
        if (row[rx] !== '#') continue;
        const i = ((oy + ry) * ICON_W + (gx + rx)) * 4;
        out[i] = 255;
        out[i + 1] = 255;
        out[i + 2] = 255;
        out[i + 3] = 255;
      }
    });
  });
  return out;
}

/** Added Image Control slot specification for HLG Photo (without halation; neutral MA comes from `T_MA[0]`). */
export function hlgSlotSpec(): ExtraSlotSpec {
  const c = buildHlgCurve();
  return {
    name: HLG_SLOT_NAME,
    matrixQ13: Int16Array.from(HLG_MATRIX_Q13),
    curves: [c, c, c],
    icon: drawHlgIcon(),
  };
}

/**
 * Install the `ExifJpegWriter::SetupAppNInfo` hook that injects the HLG BT.2100 ICC APP2
 * segment whenever the JPEG's Image Control style equals `styleId`. Returns the hook address.
 */
export function installHlgHook(patch: Patch, styleId: number): number {
  expectWord(patch, HLG_HOOK_SITE, 0xe24bd014); // sub sp, fp, #0x14
  expectWord(patch, HLG_HOOK_SITE + 4, 0xe89da830); // ldm sp, {r4, r5, fp, sp, pc}
  expectWord(patch, HLG_WRITE_CALL, branchWord(HLG_WRITE_CALL, HLG_SETUP_APPN_INFO, 14, true));
  expectWord(patch, HLG_REWRITE_CALL, branchWord(HLG_REWRITE_CALL, HLG_SETUP_APPN_INFO, 14, true));

  const app2Va = patch.append(HLG_APP2_DATA, 4);
  const words = HLG_APP2_DATA.length / 4;
  const writeRet = (HLG_WRITE_CALL + 4) >>> 0;
  const rewriteRet = (HLG_REWRITE_CALL + 4) >>> 0;
  const epilogue = HLG_HOOK_SITE + 4;
  const lo = (v: number): number => v & 0xffff;
  const hi = (v: number): number => v >>> 16;

  const hookVa = patch.append((at) => assembleWords(
    `cmp r0, #0
     beq fail
     ldr r1, [fp, #-4]
     movw r2, #${lo(writeRet)}
     movt r2, #${hi(writeRet)}
     cmp r1, r2
     ldreq r1, [r4, #8]
     beq have_wrap
     movw r2, #${lo(rewriteRet)}
     movt r2, #${hi(rewriteRet)}
     cmp r1, r2
     ldreq r1, [r4, #0xc]
     bne done
     have_wrap:
     cmp r1, #0
     beq done
     ldr r1, [r1, #8]
     cmp r1, #0
     beq done
     ldrb r1, [r1, #0x79c]
     cmp r1, #${styleId}
     bne done
     ldr r2, [r4, #0x18]
     ldr r3, [r4, #0x48]
     add r3, r2, r3
     ldr r1, [r4, #0x4c]
     sub r1, r1, #2
     str r1, [r4, #0x4c]
     mov ip, r1, lsr #8
     strb ip, [r3, #2]
     strb r1, [r3, #3]
     ldr r1, [r4, #0x50]
     add r3, r2, r1
     mov r1, #0xff
     strb r1, [r3, #0]
     mov r1, #0xe2
     strb r1, [r3, #1]
     mov r1, #0x02
     strb r1, [r3, #2]
     mov r1, #0x40
     strb r1, [r3, #3]
     movw r1, #${lo(app2Va)}
     movt r1, #${hi(app2Va)}
     add r0, r3, #4
     mov r2, #${words}
     loop: ldr ip, [r1], #4
     str ip, [r0], #4
     subs r2, r2, #1
     bne loop
     ldr r1, [r4, #0x50]
     add r1, r1, #0x${HLG_APP2_GROWTH.toString(16)}
     str r1, [r4, #0x50]
     done: mov r0, #1
     fail: sub sp, fp, #0x14
     b #${epilogue}`, at), 16);

  patch.setWord(HLG_HOOK_SITE, branchWord(HLG_HOOK_SITE, hookVa), 'HLG photo: APP2 ICC injection hook');
  return hookVa;
}
