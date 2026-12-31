// SPDX-License-Identifier: GPL-2.0-only
/**
 * Zero-crop 3K (3072x1728, 28mm full-width) movies for GR IV 1.20 and 1.21, alone or next to 4K (`movie4k.ts`).
 * By cqkking (PR #97); the choice between 3K and 4K at run time was added to it afterwards.
 *
 * 3K uses the camera's own hidden 4K path (drive modes 5 / 6, image map 0x12, `movie_size = 3`), as 4K does, with other numbers in it:
 * the sensor's 2x2 binning read-out over its whole width instead of a 1:1 crop, and 3072x1728 in the encoder. So everything here that
 * the two resolutions share asks which one is meant:
 *
 *  - The setting: `movie4k.ts` keeps "3K" in bit 2 (value 4) of MOVIE_BYTE, "4K" in bit 1.
 *  - Where a live view is started (the call of 0x5365B9A8 in StartLiveView, before anything of the live view is set up) the values of
 *    image map 0x12 are made 3K's or put back to the official ones (`MAP12_GROUPS`). The camera builds them once at start-up, in the
 *    table object of ImageMapParameterSettingLiveViewKb636 and in the map's own objects; its code (0x538A9140, 0x538AA110) stays
 *    official. The list below is every halfword that differs in those objects between the official code and the code with 3K's
 *    constants in it (both were run in an emulator, 1.20 and 1.21; the lists are the same).
 *  - A few instructions later the live view's latch is set (`movie4k.ts`): 0x41 for 3K, by the map as it is now, so that the two
 *    cannot disagree. Bit 6 is 3K, bit 0 "the high resolution path", as for 4K.
 *  - The sensor mode, the pixel pitch and the skip of map 0x12, the encoder's sizes, the macroblocks and the bitrate ask bit 6 each time;
 *    without it they answer what the official firmware answers, which is 4K's.
 *  - Playback: the two functions that turn a clip's size into the decoder's take 3072x1728 as well as 3840x2160 and set or clear bit 6,
 *    so that the sizes the decoder and its buffers ask for next are the clip's. The live view is not running then, and its next start
 *    sets the latch anew.
 *  - The sensor driver's mode 5, which the official firmware does not implement, is there for good: only 3K selects it.
 *
 * Sensor: Sony IMX571BQR read-out mode 5 on the 10-bit register base (reg 0x0002 = 0x3d) with 0x005a/5b = 0x0096 and 0x0062/63 = 0x01ec,
 * the camera's own SyncSignal 0x1f (XHS 680, VMAX 2116). UpdateCisMode keeps WINMODE = 1 (the vertical window, 16:9 centred; without it
 * the picture moved during touch AF) and sets the two horizontal crops to 0.
 */
import { FirmwareError } from '../../types';
import { assembleWords, branchWord } from './arm';
import { Patch, expectWord, u16le } from './build';
import { LATCH_3K_BIT, LVP_MAP_SETTING, MAP12_TILE_W, MAP12_TILE_W_3K, MOVIE4K_LATCH, MOVIE_3K_BIT, MOVIE_BYTE, installMovie4k } from './movie4k';
import { byRelease } from '../target';

function patchWord(patch: Patch, address: number, expected: number, value: number, reason: string): void {
  expectWord(patch, address, expected);
  patch.setWord(address, value, reason);
}

// --- The sensor and the live view (1.20 / 1.21) ---
const PHASE_BUF_SZ = byRelease({ '1.20': 0x53650080, '1.21': 0x536509c0 });

const IMX_JT1_5 = byRelease({ '1.20': 0x5397aa70, '1.21': 0x5397c038 });
const IMX_JT1_5_ORIG = byRelease({ '1.20': 0x5397c62c, '1.21': 0x5397dbf4 });
const IMX_M6_BASE = byRelease({ '1.20': 0x5397c270, '1.21': 0x5397d838 });
const IMX_M0A_FLUSH = byRelease({ '1.20': 0x5397ae84, '1.21': 0x5397c44c });
const IMX_JT2_5 = byRelease({ '1.20': 0x5397b6c8, '1.21': 0x5397cc90 });
const IMX_JT2_5_ORIG = byRelease({ '1.20': 0x5397c658, '1.21': 0x5397dc20 });
const IMX_REG0001_SET = byRelease({ '1.20': 0x5397c5bc, '1.21': 0x5397db84 });

const SYNC_SIG_JT5 = byRelease({ '1.20': 0x539738c0, '1.21': 0x53974e88 });
const SYNC_SIG_ORIG = byRelease({ '1.20': 0x53973990, '1.21': 0x53974f58 });
const SYNC_SIG_RET = byRelease({ '1.20': 0x53973900, '1.21': 0x53974ec8 });
// Stock SyncSig 0x1f (XHS=680, f4=1, VMAX=2116, fA=692 -> 37.53 fps) is used unmodified.

const CIS_MODE5 = byRelease({ '1.20': 0x5388373c, '1.21': 0x538843e4 });
const CIS_WINMODE = byRelease({ '1.20': 0x53883750, '1.21': 0x538843f8 });
const CIS_MASK12 = byRelease({ '1.20': 0x5388376c, '1.21': 0x53884414 });


const PITCH_H_JT12 = byRelease({ '1.20': 0x538a9f84, '1.21': 0x538aac2c });
const PITCH_H_ORIG = byRelease({ '1.20': 0x538a9f8c, '1.21': 0x538aac34 });
const PITCH_H_RET = byRelease({ '1.20': 0x538a9f90, '1.21': 0x538aac38 });
const PITCH_V_JT12 = byRelease({ '1.20': 0x538aa054, '1.21': 0x538aacfc });
const PITCH_V_ORIG = byRelease({ '1.20': 0x538aa05c, '1.21': 0x538aad04 });
const PITCH_V_RET = byRelease({ '1.20': 0x538aa060, '1.21': 0x538aad08 });

const VSKIP_JT_0B = byRelease({ '1.20': 0x53882ff4, '1.21': 0x53883c9c });
const VSKIP_ORIG = byRelease({ '1.20': 0x53883058, '1.21': 0x53883d00 });
const VSKIP_RET = byRelease({ '1.20': 0x5388305c, '1.21': 0x53883d04 });

// --- Recording and playback (1.20 / 1.21) ---
/** The live view resolution manager's movie width and height. */
const SIZE_W = byRelease({ '1.20': 0x538b2db0, '1.21': 0x538b3a58 });
const SIZE_H = byRelease({ '1.20': 0x538b2dd8, '1.21': 0x538b3a80 });

const SLOT3_W1 = byRelease({ '1.20': 0x538997e0, '1.21': 0x5389a488 });
const SLOT3_W2 = byRelease({ '1.20': 0x53899820, '1.21': 0x5389a4c8 });
const SLOT3_H_169 = byRelease({ '1.20': 0x5389986c, '1.21': 0x5389a514 });
const SLOT3_H_DEF = byRelease({ '1.20': 0x53899890, '1.21': 0x5389a538 });
const SLOT3_YUV_SZ = byRelease({ '1.20': 0x538998e8, '1.21': 0x5389a590 });

const CODEC_W = byRelease({ '1.20': 0x53898f7c, '1.21': 0x53899c24 });
const CODEC_Y_SZ = byRelease({ '1.20': 0x53898fbc, '1.21': 0x53899c64 });
const CODEC_UV_SZ = byRelease({ '1.20': 0x53899000, '1.21': 0x53899ca8 });
const CODEC_INIT = byRelease({ '1.20': 0x5389959c, '1.21': 0x5389a244 });

const VPU_JT_0D = byRelease({ '1.20': 0x530fb404, '1.21': 0x530fb404 });
const VPU_JT_0D_ORIG = 0x530fb774;
const VPU_JT_0D_3K = 0x530fbea4;
const VPU_MB_ALLOC = byRelease({ '1.20': 0x530f0794, '1.21': 0x530f0794 });

const PB_H264_CHK1 = byRelease({ '1.20': 0x536e7c14, '1.21': 0x536e85bc });
const PB_H264_CHK2 = byRelease({ '1.20': 0x536e7cb4, '1.21': 0x536e865c });

const BITRATE_MOVW = byRelease({ '1.20': 0x538b488c, '1.21': 0x538b5534 });
const BITRATE_MOVT = byRelease({ '1.20': 0x538b4894, '1.21': 0x538b553c });

/** StartLiveView's call of the live view process's start, and that function. */
const LV_START_CALL = byRelease({ '1.20': 0x53652148, '1.21': 0x53652a88 });
const LV_START = byRelease({ '1.20': 0x5365b9a8, '1.21': 0x5365c2e8 });
/** The vtable of the object the live view process keeps at LVP_MAP_SETTING (ImageMapParameterSettingLiveViewKb636). */
const MAP_SETTING_VTABLE = byRelease({ '1.20': 0x540062c8, '1.21': 0x54007aa8 });
const MAP_SETTING_INIT = byRelease({ '1.20': 0x538a9140, '1.21': 0x538a9de8 });
/** In it: image map n's object at + 4 + 4 n. */
const MAP12_OBJECT = 4 + 4 * 0x12;

/**
 * Image map 0x12: [offset, official (4K), 3K], halfwords. `tables`: in the setting object itself; otherwise the pointers to follow from map
 * 0x12's object. The same offsets in both releases. The 3K numbers: 3136 x 1760 read, 3072 x 1744 used, two tiles of 1536 (1472 + 1632
 * read), 12 optical black lines (10 for the clamp, which must be even), the 64 x 64 AE / AWB grid inside a tile (128 + 20 x 64).
 */
export const MAP12_GROUPS: readonly { path: 'tables' | readonly number[]; values: readonly (readonly [number, number, number])[] }[] = [
  { path: 'tables', values: [[0x1c0, 4736, 3136], [0x1c2, 2584, 1744], [0x1c4, 4592, 3072], [0x1c6, 2584, 1744], [0x1c8, 4592, 3072], [0x1ca, 2584, 1744], [0x434, 54, 24], [0x43a, 22, 10], [0x43e, 106, 94], [0x442, 1600, 1744], [0x444, 62, 128], [0x446, 138, 120], [0x448, 32, 20], [0x734, 2304, 1536], [0x736, 2592, 1760], [0x738, 48, 24], [0x73a, 106, 94], [0x73c, 800, 0], [0x73e, 796, 162], [0x740, 821, 349], [0x748, 22, 12], [0x74a, 2, 0], [0x74c, 4736, 3126], [0x74e, 2592, 1760], [0x752, 106, 94], [0x756, 1, 2], [0x758, 6272, 3136], [0xdba, 2360, 1600], [0xdca, 2232, 1472], [0xdcc, 2360, 1600]] },
  { path: [], values: [[0x10a, 4592, 3072], [0x10c, 2584, 1744], [0x112, 4736, 3136], [0x114, 2584, 1744], [0x116, 4592, 3072], [0x118, 2584, 1744], [0x12c, 4592, 3072], [0x12e, 2584, 1744], [0x130, 230, 154], [0x132, 129, 87]] },
  { path: [0x4], values: [[0x2, 62, 128], [0x4, 138, 120], [0x6, 32, 20], [0xe, 32, 20], [0x12, 32, 20]] },
  { path: [0xc8], values: [[0x10, 24, 12], [0x18, 800, 0], [0x1a, 4736, 3126], [0x1c, 796, 162], [0x1e, 2592, 1760], [0x20, 821, 349], [0x22, 104, 92], [0x26, 1, 2]] },
  { path: [0xd8], values: [[0x0, 4736, 3136], [0x2, 2698, 1854], [0x4, 4736, 3126], [0x6, 2592, 1760], [0xe, 22, 10], [0x10, 54, 24], [0x1e, 22, 10], [0x20, 54, 24], [0x46, 4736, 3136]] },
  { path: [0xc4, 0x0], values: [[0x6, 2232, 1472], [0xc, 2360, 1600], [0xe, 2360, 1600]] },
  { path: [0xc4, 0x4], values: [[0x4, 2316, 1548], [0x6, 2706, 1874], [0xc, 2304, 1536], [0xe, 2592, 1760], [0x18, 2422, 1638], [0x1a, 2422, 1638], [0x28, 2368, 1608], [0x2a, 2368, 1608], [0x30, 50, 26], [0x32, 50, 26]] },
  { path: [0xc4, 0x8], values: [[0x0, 2400, 1632], [0x2, 2584, 1744], [0x4, 48, 24], [0x6, 106, 94]] },
  { path: [0xf0, 0x0], values: [[0x6, 2232, 1472], [0xc, 2360, 1600], [0xe, 2360, 1600]] },
  { path: [0xf0, 0xc0], values: [[0x2, 106, 94], [0x4, 4732, 3122], [0x6, 2592, 1760]] },
  { path: [0xec], values: [[0x2, 4736, 3136], [0x14, 54, 24], [0x1a, 22, 10], [0x1c, 22, 10], [0x20, 106, 94], [0x24, 1600, 1744]] },
  { path: [0xf4], values: [[0x2, 2400, 1632], [0x4, 2698, 1854], [0x10, 3600, 2448], [0x1c, 48, 24], [0x1e, 106, 94], [0x20, 2304, 1536], [0x22, 2592, 1760], [0x28, 4800, 3264]] },
  { path: [0xf8], values: [[0x2, 2400, 1632], [0x4, 2698, 1854], [0x10, 3600, 2448], [0x1c, 48, 24], [0x1e, 106, 94], [0x20, 2304, 1536], [0x22, 2592, 1760], [0x28, 4800, 3264]] },
  { path: [0xfc], values: [[0x2, 2400, 1632], [0x4, 2698, 1854], [0x10, 3600, 2448], [0x1c, 48, 24], [0x1e, 106, 94], [0x20, 2304, 1536], [0x22, 2592, 1760], [0x28, 4800, 3264]] },
  { path: [0x100], values: [[0x2, 2400, 1632], [0x4, 2698, 1854], [0x10, 3600, 2448], [0x1c, 48, 24], [0x1e, 106, 94], [0x20, 2304, 1536], [0x22, 2592, 1760], [0x28, 4800, 3264]] },
];

const NONE = 0xff00;
const TABLES = 0xff01;
/** The list as the stub reads it: per group two pointer offsets (NONE: not followed; first TABLES: the setting object), the count, the values. */
function mapTable(): Uint8Array {
  const out: number[] = [];
  for (const { path, values } of MAP12_GROUPS) {
    out.push(path === 'tables' ? TABLES : path[0] ?? NONE, path === 'tables' ? NONE : path[1] ?? NONE, values.length);
    for (const value of values) out.push(...value);
  }
  out.push(NONE, NONE, 0);
  return u16le(out);
}

const lo = (v: number): number => v & 0xffff;
const hi = (v: number): number => v >>> 16;
/** `reg` = the latch, and the flags: NE in 3K. */
const LATCH = (reg: string): string => `movw ${reg}, #${lo(MOVIE4K_LATCH)}; movt ${reg}, #${hi(MOVIE4K_LATCH)}; ldrb ${reg}, [${reg}]; tst ${reg}, #${LATCH_3K_BIT}`;

/** The word at `address` (which must be `expected`) goes to a stub made of `source`. */
function hook(patch: Patch, address: number, expected: number, source: string, reason: string): void {
  expectWord(patch, address, expected);
  patch.setWord(address, branchWord(address, patch.append((at) => assembleWords(source, at), 16)), reason);
}
/** The jump table entry at `address` (to `expected`) goes to a stub made of `source`. */
function entry(patch: Patch, address: number, expected: number, source: string, reason: string): void {
  patchWord(patch, address, expected, patch.append((at) => assembleWords(source, at), 16), reason);
}
/** A getter's `moveq r0, #` for size 3 (r3 free; the instruction after it and the return stay for the other sizes). */
function chooseEq(patch: Patch, address: number, expected: number, official: number, threeK: number, what: string): void {
  hook(patch, address, expected, `bne #${address + 4}; ${LATCH('r3')}; movne r0, #${threeK}; moveq r0, #${official}; bx lr`, `3K movies: ${what} of size 3 by the resolution`);
}
/** The same where it is `mov r0, #; movt r0, #; movne r0, #other; bx lr`. */
function chooseWide(patch: Patch, address: number, expected: number, next: number, official: number, threeK: number, what: string): void {
  expectWord(patch, address + 4, next);
  expectWord(patch, address + 12, 0xe12fff1e); // bx lr
  hook(patch, address, expected, `bne #${address + 8}; ${LATCH('r3')}; movwne r0, #${lo(threeK)}; movtne r0, #${hi(threeK)}; movweq r0, #${lo(official)}; movteq r0, #${hi(official)}; bx lr`,
    `3K movies: ${what} of size 3 by the resolution`);
}

/** `uhd`: 4K is in the build as well; `phaseAf`: the movie AF is too (then `movie4kaf.ts` sizes the phase buffers). */
export function installMovie3k(patch: Patch, options: { uhd?: boolean; phaseAf?: boolean } = {}): { resSet: number } {
  const menu = installMovie4k(patch, { phaseAf: !!options.uhd && !!options.phaseAf, resolutions: options.uhd ? ['3K', '4K'] : ['3K'] });

  // --- Image map 0x12, where a live view is started: r0 is the live view process. Nothing is written unless the values must change.
  const table = patch.append(mapTable(), 16);
  expectWord(patch, LV_START, 0xe1a0c00d);
  expectWord(patch, LV_START_CALL, branchWord(LV_START_CALL, LV_START, 14, true));
  expectWord(patch, MAP_SETTING_VTABLE + 8, MAP_SETTING_INIT);
  const maps = patch.append((at) => assembleWords(
    `push {r0, r1, r2, r3, r4, r5, r6, r7, r8, lr}
     ldr r4, [r0, #${LVP_MAP_SETTING}]
     cmp r4, #0; beq out
     ldr r3, [r4]; movw r2, #${lo(MAP_SETTING_VTABLE)}; movt r2, #${hi(MAP_SETTING_VTABLE)}
     cmp r3, r2; bne out
     ldr r6, [r4, #${MAP12_OBJECT}]
     cmp r6, #0; beq out
     movw r3, #${lo(MOVIE_BYTE)}; movt r3, #${hi(MOVIE_BYTE)}; ldrb r3, [r3]
     tst r3, #${MOVIE_3K_BIT}; movne r5, #4; moveq r5, #2
     add r3, r4, #0x700; ldrh r3, [r3, #${MAP12_TILE_W - 0x700}]
     cmp r3, #${MAP12_TILE_W_3K}; moveq r3, #4; movne r3, #2
     cmp r3, r5; beq out
     movw r7, #${lo(table)}; movt r7, #${hi(table)}
     group: ldrh r0, [r7]; ldrh r1, [r7, #2]; ldrh r2, [r7, #4]; add r7, r7, #6
     cmp r2, #0; beq out
     mov r8, r6
     cmp r0, #${NONE}; movhi r8, r4; ldrlo r8, [r6, r0]
     cmp r1, #${NONE}; ldrlo r8, [r8, r1]
     item: ldrh r0, [r7]; add r1, r7, r5; ldrh r1, [r1]
     add r0, r8, r0; strh r1, [r0]
     add r7, r7, #6; subs r2, r2, #1; bne item
     b group
     out: pop {r0, r1, r2, r3, r4, r5, r6, r7, r8, lr}
     b #${LV_START}`, at), 16);
  patch.setWord(LV_START_CALL, branchWord(LV_START_CALL, maps, 14, true), '3K movies: image map 0x12 is made 3K or 4K where a live view is started');

  // --- The live view's phase buffers: 16 instead of 10 x (`movie4kaf.ts` does it with 4K and the movie AF).
  if (!options.uhd || !options.phaseAf) patchWord(patch, PHASE_BUF_SZ, 0xe3a0600a, 0xe3a06010, '3K movies: the live view\'s phase buffers 16 x (officially 10 x)');

  // --- The sensor driver's mode 5 (not implemented officially): the 10-bit base of mode 6, two registers of its own, read-out mode 5.
  patchWord(patch, IMX_JT1_5, IMX_JT1_5_ORIG, IMX_M6_BASE, '3K movies: IMX571 mode 5 on the 10-bit register base');
  hook(patch, IMX_M0A_FLUSH, 0xe5943000,
    `ldr r3, [fp, #-0x30]; cmp r3, #5; bne done
     mov r2, #0x96; strh r2, [r4, #0xc8]
     mov r2, #0; strh r2, [r4, #0xca]
     mov r2, #0xec; strh r2, [r4, #0xd8]
     mov r2, #1; strh r2, [r4, #0xda]
     done: ldr r3, [r4]
     b #${IMX_M0A_FLUSH + 4}`, '3K movies: IMX571 mode 5: 0x005a/5b = 0x0096, 0x0062/63 = 0x01ec');
  entry(patch, IMX_JT2_5, IMX_JT2_5_ORIG, `mov r3, #5; b #${IMX_REG0001_SET}`, '3K movies: IMX571 mode 5: register 0x0001 = 5 (2x2)');
  entry(patch, SYNC_SIG_JT5, SYNC_SIG_ORIG, `mov r0, #0x1f; b #${SYNC_SIG_RET}`, '3K movies: the sync signal of mode 5 is the camera\'s 0x1f');

  // --- UpdateCisMode's 4K branch (r3 is read after the first word, r2 after the second).
  hook(patch, CIS_MODE5, 0xe3a02006, `${LATCH('r2')}; movne r2, #5; moveq r2, #6; b #${CIS_MODE5 + 4}`, '3K movies: sensor mode 5 in 3K, 6 in 4K');
  expectWord(patch, CIS_WINMODE, 0xe3a03001); // mov r3, #1
  expectWord(patch, CIS_WINMODE + 4, 0xe5c4301b); // strb r3, [r4, #0x1b]: the vertical window stays
  expectWord(patch, CIS_WINMODE + 12, 0xe312000f); // tst r2, #0xf
  expectWord(patch, CIS_WINMODE + 16, 0xe5c43024); // strb r3, [r4, #0x24]
  hook(patch, CIS_WINMODE + 8, 0xe5c43020, `${LATCH('r3')}; movne r3, #0; moveq r3, #1; strb r3, [r4, #0x20]; b #${CIS_WINMODE + 12}`, '3K movies: no horizontal crops in 3K');
  expectWord(patch, CIS_MASK12, 0xe3032ff0); // the 10-bit mask stays

  // --- Map 0x12's pixel pitch and its vertical skip: 2 in 3K, 1 in 4K.
  for (const [at, orig, ret, what] of [[PITCH_H_JT12, PITCH_H_ORIG, PITCH_H_RET, 'horizontal pitch'], [PITCH_V_JT12, PITCH_V_ORIG, PITCH_V_RET, 'vertical pitch']] as const) {
    expectWord(patch, orig, 0xe3a04001); // mov r4, #1
    entry(patch, at, orig, `${LATCH('r4')}; movne r4, #2; moveq r4, #1; b #${ret}`, `3K movies: map 0x12's ${what} is 2 in 3K`);
  }
  expectWord(patch, VSKIP_ORIG, 0xe3a00001); // mov r0, #1
  entry(patch, VSKIP_JT_0B, VSKIP_ORIG, `${LATCH('r0')}; movne r0, #2; moveq r0, #1; b #${VSKIP_RET}`, '3K movies: vertical skip 2 in 3K');

  // --- The size recorded (the byte at + 9 is 1 for the high resolution).
  for (const [at, threeK, what] of [[SIZE_W, 3072, 'width'], [SIZE_H, 1728, 'height']] as const) {
    hook(patch, at, 0xe5d03009, `ldrb r3, [r0, #9]; cmp r3, #1; bne back; ${LATCH('r3')}; movne r0, #${threeK}; bxne lr
       mov r3, #1; back: b #${at + 4}`, `3K movies: the size recorded, ${what}`);
  }
  chooseEq(patch, SLOT3_W1, 0x03a00c0f, 3840, 3072, 'width');
  chooseEq(patch, SLOT3_W2, 0x03a00c0f, 3840, 3072, 'width');
  chooseEq(patch, SLOT3_H_169, 0x03a00e87, 2160, 1728, 'height');
  chooseEq(patch, SLOT3_H_DEF, 0x03a00d22, 2176, 1728, 'height in memory');
  chooseWide(patch, SLOT3_YUV_SZ, 0xe3a00901, 0xe34000bf, 0xbf4000, 0x798000, 'bytes of a picture');
  chooseEq(patch, CODEC_W, 0x03a00c0f, 3840, 3072, 'codec width');
  chooseWide(patch, CODEC_Y_SZ, 0xe3a00902, 0xe340007f, 0x7f8000, 0x510000, 'bytes of Y');
  chooseEq(patch, CODEC_UV_SZ, 0x03a009ff, 0x3fc000, 0x288000, 'bytes of UV');
  // The encoder's parameters: width, bytes of Y and of UV (the official code goes on by storing r3 as the last).
  expectWord(patch, CODEC_INIT + 0x04, 0xe3a02c0f);
  expectWord(patch, CODEC_INIT + 0x08, 0xe50b2470);
  expectWord(patch, CODEC_INIT + 0x0c, 0xe340307f);
  expectWord(patch, CODEC_INIT + 0x10, 0xe50b346c);
  expectWord(patch, CODEC_INIT + 0x14, 0xe3a039ff);
  hook(patch, CODEC_INIT, 0xe3a03902,
    `${LATCH('r3')}; mov r3, #0x8000; beq #${CODEC_INIT + 4}
     mov r2, #3072; str r2, [fp, #-0x470]
     mov r3, #0x510000; str r3, [fp, #-0x46c]
     mov r3, #0x288000; b #${CODEC_INIT + 0x18}`, '3K movies: the encoder\'s width and plane sizes in 3K');
  // The codec's size 0x0d: its own 3840x2160 and room for 32400 macroblocks, or the official code for 192 x 108 macroblocks and 20736.
  entry(patch, VPU_JT_0D, VPU_JT_0D_ORIG, `${LATCH('r3')}; bne #${VPU_JT_0D_3K}; b #${VPU_JT_0D_ORIG}`, '3K movies: the codec\'s macroblocks in 3K');
  hook(patch, VPU_MB_ALLOC, 0xe3073e90, `${LATCH('r3')}; movwne r3, #0x5100; movweq r3, #0x7e90; b #${VPU_MB_ALLOC + 4}`, '3K movies: the codec\'s macroblock count in 3K');
  // The target bitrate at 30p in kbps (24p: 4 / 5 of it): 75000 in 4K, 40000 in 3K.
  expectWord(patch, BITRATE_MOVW + 4, 0xe3081889); // movw r1, #0x8889
  expectWord(patch, BITRATE_MOVT, 0xe3403001);
  hook(patch, BITRATE_MOVW, 0xe30234f8, `${LATCH('r3')}; movw r3, #0x24f8; beq #${BITRATE_MOVW + 4}; movw r3, #40000; movw r1, #0x8889; b #${BITRATE_MOVT + 4}`, '3K movies: the bitrate in 3K');

  // --- Playback: both sizes, and the latch's 3K bit is the clip's (r2, r3 free at these functions' entries; the flags go on as the official test's).
  for (const at of [PB_H264_CHK1, PB_H264_CHK2]) {
    expectWord(patch, at + 4, 0x03510e87); // cmpeq r1, #2160
    hook(patch, at, 0xe3500c0f,
      `movw r3, #${lo(MOVIE4K_LATCH)}; movt r3, #${hi(MOVIE4K_LATCH)}; ldrb r2, [r3]
       cmp r0, #3072; cmpeq r1, #1728; orreq r2, r2, #${LATCH_3K_BIT}; beq keep
       cmp r0, #3840; cmpeq r1, #2160; bne #${at + 8}
       bic r2, r2, #${LATCH_3K_BIT}
       keep: strb r2, [r3]
       b #${at + 8}`, '3K movies: playback takes 3072x1728 and 3840x2160');
  }
  return menu;
}
