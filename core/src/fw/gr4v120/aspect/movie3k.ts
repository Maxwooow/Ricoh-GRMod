// SPDX-License-Identifier: GPL-2.0-only
/**
 * Zero-Crop 3K UHD (3072x1728, 28mm full-width) movies for GR IV 1.20 and 1.21.
 *
 * Mutually exclusive with `movie4k.ts` (they share the movie menu's Frame Rate / Resolution
 * submenu, `MOVIE_BYTE` bit 1, `MOVIE4K_LATCH`, and the native `movie_size = 3` high-res slot).
 *
 * Architecture:
 * - Reuses `installMovie4k`'s Frame Rate / Resolution submenu and live-view latch, relabeled as
 *   `3K`, `3K 30p`, `3K 24p`. Selecting `FHD` or `60p` leaves the stock FHD pipeline untouched.
 * - Step A (Sensor & LiveView 2x2 Full-Width, active only in 3K / Map 0x12 / DriveMode 5 & 6):
 *   * Rewires Sony IMX571BQR `GR4_mode = 0x05` to `M6` 10-bit `0x3d` base (`0-e-base`, with mode-5-only
 *     `0x005a/5b=0x0096, 0x0062/63=0x01ec` matching Sony `0-e-base` < XHS=680) + `reg 0x0001 = 5`
 *     and stock `SyncSig 0x1f` (`XHS=680, f4=1`, 3122x2084 @ 37.53 fps).
 *   * `UpdateCisMode` 4K branch (`r7 = 0x0b`): selects mode 5, disables H-crop, keeps stock 10-bit mask (`0x3ff0`) & SLVS-EC `#1`.
 *   * `ImageMapParameterSettingLiveViewKb636` Map `0x12`: 3136x1760 total, 3072x1744 active,
 *     Dual-Tile `tile_w = 1536` (`0x600`), `OX = 24`, `Win0 = 349` (`162*2+25`), `pitchV = 2`,
 *     `fullH = 3136`, `H_start = 0`, `V_start = 162`.
 *   * `GetPixelPitchSizeH/V` Map `0x12`: returns 2x2 pitch (without touching Maps 0x00/0x01/0x0a).
 *   * Kind-5 phase buffer expanded from 0x0a to 0x10 (614 KB) for safety.
 * - Step B (3K 3072x1728 H.264 Recording Pipeline, active only for `movie_size = 3`):
 *   * Slot 3 width/height/YUV getters & codec param init: 3072x1728, Y=0x510000, UV=0x288000,
 *     total=0x798000 (100% aligned, zero shatter).
 *   * Milbeaut VPU jump table entry `0x0d` -> `0x530fbea4` (192x108 MBs) and MB alloc `0x5100` (20,736).
 *   * Playback H.264 resolution checks & static resolution tables updated from 3840x2160 to 3072x1728.
 *   * Genuine H.264 bitrate control (`75,000 kbps` -> `40,000 kbps`: 40M/48M @ 30p, 32M/38.4M @ 24p).
 */
import { FirmwareError } from '../../types';
import { branchWord } from './arm';
import { Patch, expectWord } from './build';
import { installMovie4k } from './movie4k';
import { byRelease } from '../target';

function fail(code: string, message: string): never {
  throw new FirmwareError(code, message);
}

function expectHalf(patch: Patch, address: number, expected: number): void {
  const b = patch.read(address, 2);
  const actual = b[0] | (b[1] << 8);
  if (actual !== expected) {
    fail('unexpected-instruction', `at 0x${address.toString(16)}: expected halfword 0x${expected.toString(16)}, got 0x${actual.toString(16)}`);
  }
}

function setHalf(patch: Patch, address: number, expected: number, value: number): void {
  expectHalf(patch, address, expected);
  const aligned = address & ~3;
  const word = patch.word(aligned);
  const updated = (address & 2) === 0
    ? ((word & 0xffff0000) | (value & 0xffff)) >>> 0
    : ((word & 0x0000ffff) | ((value & 0xffff) << 16)) >>> 0;
  patch.setWord(aligned, updated, `3K rec: halfword 0x${address.toString(16)} = ${value}`);
}

function patchWord(patch: Patch, address: number, expected: number, value: number, reason: string): void {
  expectWord(patch, address, expected);
  patch.setWord(address, value, reason);
}

// --- Step A: Sensor & LiveView 2x2 Full-Width addresses (1.20 / 1.21) ---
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

const MAP12_ACT_H = byRelease({ '1.20': 0x538a92f0, '1.21': 0x538a9f98 });
const MAP12_TOT_W = byRelease({ '1.20': 0x538a93d0, '1.21': 0x538aa078 });
const MAP12_ACT_W = byRelease({ '1.20': 0x538a93d8, '1.21': 0x538aa080 });
const MAP12_OX = byRelease({ '1.20': 0x538a991c, '1.21': 0x538aa5c4 });
const MAP12_HSTART = byRelease({ '1.20': 0x538a992c, '1.21': 0x538aa5d4 });
const MAP12_TOT_W2 = byRelease({ '1.20': 0x538a9934, '1.21': 0x538aa5dc });
const MAP12_VSTART = byRelease({ '1.20': 0x538a9944, '1.21': 0x538aa5ec });
const MAP12_FULLH = byRelease({ '1.20': 0x538a9950, '1.21': 0x538aa5f8 });
const MAP12_WIN0 = byRelease({ '1.20': 0x538a9954, '1.21': 0x538aa5fc });
const MAP12_PITCHV = byRelease({ '1.20': 0x538a995c, '1.21': 0x538aa604 });
const MAP12_TOT_H = byRelease({ '1.20': 0x538a996c, '1.21': 0x538aa614 });
const MAP12_TILE_STRH = byRelease({ '1.20': 0x538a98c8, '1.21': 0x538aa570 });
const MAP12_PF4_W = byRelease({ '1.20': 0x538aad10, '1.21': 0x538ab9b8 });
const MAP12_PC4_W = byRelease({ '1.20': 0x538aab94, '1.21': 0x538ab83c });
const MAP12_SLVSEC_BITS = byRelease({ '1.20': 0x538aad30, '1.21': 0x538ab9d8 });
const MAP12_SRO_T1_START = byRelease({ '1.20': 0x538a9d9c, '1.21': 0x538aaa44 });
const MAP12_SRO_T0_WIDTH = byRelease({ '1.20': 0x538a9e40, '1.21': 0x538aaae8 });
const MAP12_SRO_T1_WIDTH = byRelease({ '1.20': 0x538a9e78, '1.21': 0x538aab20 });
const MAP12_TC3_VSTART = byRelease({ '1.20': 0x538a98cc, '1.21': 0x538aa574 });
const MAP12_TC11_OBV2 = byRelease({ '1.20': 0x538a9908, '1.21': 0x538aa5b0 });
const MAP12_TC15_OBEND = byRelease({ '1.20': 0x538a9924, '1.21': 0x538aa5cc });
const MAP12_TB0_OB_ORGH = byRelease({ '1.20': 0x538a9d40, '1.21': 0x538aa9e8 });
const MAP12_TB7_ACT_H = byRelease({ '1.20': 0x538a9d5c, '1.21': 0x538aaa04 });
const MAP12_TB9_AE_ORGV = byRelease({ '1.20': 0x538a9d6c, '1.21': 0x538aaa14 });
const MAP12_TB3_CLPOB_V = byRelease({ '1.20': 0x538a9d74, '1.21': 0x538aaa1c });
const MAP12_TB5_VSTART = byRelease({ '1.20': 0x538a9d84, '1.21': 0x538aaa2c });
const MAP12_TB8_AE_STRH = byRelease({ '1.20': 0x538a9da0, '1.21': 0x538aaa48 });

const PITCH_H_JT12 = byRelease({ '1.20': 0x538a9f84, '1.21': 0x538aac2c });
const PITCH_H_ORIG = byRelease({ '1.20': 0x538a9f8c, '1.21': 0x538aac34 });
const PITCH_H_RET = byRelease({ '1.20': 0x538a9f90, '1.21': 0x538aac38 });
const PITCH_V_JT12 = byRelease({ '1.20': 0x538aa054, '1.21': 0x538aacfc });
const PITCH_V_ORIG = byRelease({ '1.20': 0x538aa05c, '1.21': 0x538aad04 });
const PITCH_V_RET = byRelease({ '1.20': 0x538aa060, '1.21': 0x538aad08 });

const VSKIP_JT_0B = byRelease({ '1.20': 0x53882ff4, '1.21': 0x53883c9c });
const VSKIP_ORIG = byRelease({ '1.20': 0x53883058, '1.21': 0x53883d00 });
const VSKIP_RET = byRelease({ '1.20': 0x5388305c, '1.21': 0x53883d04 });

// --- Step B: 3K 3072x1728 Recording Pipeline addresses (1.20 / 1.21) ---
const TBL_W0 = byRelease({ '1.20': 0x54008528, '1.21': 0x54009d08 });
const TBL_H0 = byRelease({ '1.20': 0x54008578, '1.21': 0x54009d58 });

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

const STATIC_TBL_32 = byRelease({ '1.20': 0x53de99a8, '1.21': 0x53deb040 });
const STATIC_TBL_16 = byRelease({ '1.20': 0x53fd8bd8, '1.21': 0x53fda360 });
const STATIC_DISP_1 = byRelease({ '1.20': 0x54079510, '1.21': 0x5407ad00 });
const STATIC_DISP_2 = byRelease({ '1.20': 0x54079588, '1.21': 0x5407ad78 });

const BITRATE_MOVW = byRelease({ '1.20': 0x538b488c, '1.21': 0x538b5534 });
const BITRATE_MOVT = byRelease({ '1.20': 0x538b4894, '1.21': 0x538b553c });

export function installMovie3k(patch: Patch): void {
  // 1. Install the Frame Rate / Resolution submenu, switch, and live-view latch labeled as 3K.
  installMovie4k(patch, { phaseAf: false, labels: { uhd: '3K', uhd30: '3K 30p', uhd24: '3K 24p' } });

  // 2. Step A — Sony IMX571BQR 2x2 Full-Width 12-bit Readout & Map 0x12 LiveView (3072x1744 active).
  patchWord(patch, PHASE_BUF_SZ, 0xe3a0600a, 0xe3a06010, '3K 2x2: expand Kind-5 phase buffer to 0x10 (614 KB)');

  // P3: IMX571Driver::SetMode GR4_mode = 0x05 -> M6 10-bit 0x3d base (Sony 0-e-base)
  // IMX571 ADC bit-depth ladder: 16b(0x80)->XHS 1872, 14b(0x6a)->XHS 1562, 12b(0x54)->XHS 900, 10b(0x3d)->XHS 680 (SyncSig 0x1f).
  // Restore 0x005a/5b=0x0096 (150) & 0x0062/63=0x01ec (492) for mode 5 only (M6 uses 1044/1087 > XHS=680).
  patchWord(patch, IMX_JT1_5, IMX_JT1_5_ORIG, IMX_M6_BASE, '3K 2x2: IMX571 jt1[5] -> M6 10-bit 0x3d base (0-e-base)');
  const m6Mode5Stub = patch.append((at) => [
    0xe51b3030, // ldr  r3, [fp, #-0x30]  (GR4_mode)
    0xe3530005, // cmp  r3, #5
    0x1a000007, // bne  done (+7 insns -> at + 0x2c)
    0xe3a02096, // mov  r2, #0x96
    0xe1c42cb8, // strh r2, [r4, #0xc8]   (reg 0x005a = 0x96)
    0xe3a02000, // mov  r2, #0x00
    0xe1c42cba, // strh r2, [r4, #0xca]   (reg 0x005b = 0x00)
    0xe3a020ec, // mov  r2, #0xec
    0xe1c42db8, // strh r2, [r4, #0xd8]   (reg 0x0062 = 0xec)
    0xe3a02001, // mov  r2, #0x01
    0xe1c42dba, // strh r2, [r4, #0xda]   (reg 0x0063 = 0x01)
    // done (at + 0x2c):
    0xe5943000, // ldr  r3, [r4]          (original insn at IMX_M0A_FLUSH)
    branchWord(at + 0x30, IMX_M0A_FLUSH + 4),
  ], 16);
  patchWord(patch, IMX_M0A_FLUSH, 0xe5943000, branchWord(IMX_M0A_FLUSH, m6Mode5Stub), '3K 2x2: IMX571 mode-5-only 0-e-base 0x5a/5b=0x96, 0x62/63=0x1ec');
  const jt2Stub = patch.append((at) => [
    0xe3a03005, // mov r3, #5
    branchWord(at + 4, IMX_REG0001_SET),
  ], 16);
  patchWord(patch, IMX_JT2_5, IMX_JT2_5_ORIG, jt2Stub, '3K 2x2: IMX571 jt2[5] -> reg 0x0001 = 5 (2x2 readout)');

  // P3b: ImageSensorIMX571ControlService::GetSyncSignal(GR4_mode = 5) -> SyncSignalId 0x1f
  // Factory GR IV SyncSignalDriver table already has Readout mode 5 at 0x1f (XHS=680, VMAX=2116, 37.53 fps).
  // Without this, GR4_mode 5 hits the unimplemented assert stub and falls back to 0x00 (26MP 1x1 still timing).
  const syncSigStub = patch.append((at) => [
    0xe3a0001f, // mov r0, #0x1f
    branchWord(at + 4, SYNC_SIG_RET),
  ], 16);
  patchWord(patch, SYNC_SIG_JT5, SYNC_SIG_ORIG, syncSigStub, '3K 2x2: GetSyncSignal(5) -> SyncSignalId 0x1f');
  // Keep stock SyncSig 0x1f (XHS=680, f4=1, VMAX=2116, fA=692 -> 37.53 fps).

  // P4: UpdateCisMode 4K branch (r7 = 0x0b)
  // Keep WINMODE ([r4,#0x1b]) = 1 so IMX571 honors Win0 = 349 (V_start = 162, centered 16:9 vertical crop
  // matching stock Map 0x03 and eliminating vertical frame shift during Touch AF), while zeroing only
  // H-crop1 ([r4,#0x20]) and H-crop2 ([r4,#0x24]) and leaving WINWD ([r4,#0x1e]) = 1760 untouched.
  patchWord(patch, CIS_MODE5, 0xe3a02006, 0xe3a02005, '3K 2x2: UpdateCisMode select GR4_mode 5');
  expectWord(patch, CIS_WINMODE, 0xe3a03001); // mov r3, #1 -> [r4,#0x1b] = 1 (WINMODE = 1)
  const hcropZeroStub = patch.append((at) => [
    0xe3a03000, // mov  r3, #0
    0xe5c43020, // strb r3, [r4, #0x20]  (H-crop1 = 0)
    branchWord(at + 8, CIS_WINMODE + 12), // -> tst r2, #0xf; strb r3, [r4, #0x24] (H-crop2 = 0)
  ], 16);
  patchWord(patch, CIS_WINMODE + 8, 0xe5c43020, branchWord(CIS_WINMODE + 8, hcropZeroStub), '3K 2x2: UpdateCisMode keep WINMODE=1 (Win0=349) & zero H-crop1/2');
  expectWord(patch, CIS_MASK12, 0xe3032ff0); // Keep stock 10-bit mask 0x3ff0 (matches M6 0x3d 10-bit)

  // P5: ImageMapParameterSettingLiveViewKb636 Map 0x12 (3136x1760 total, 3072x1744 active, tile_w=1536, OX=24, Win0=349, pitchV=2, fullH=3136)
  patchWord(patch, MAP12_ACT_H, 0xe3008a18, 0xe30086d0, '3K 2x2: Map 0x12 active H = 1744');
  patchWord(patch, MAP12_TOT_W, 0xe3a0cd4a, 0xe300cc40, '3K 2x2: Map 0x12 total W = 3136');
  patchWord(patch, MAP12_ACT_W, 0xe301c1f0, 0xe300cc00, '3K 2x2: Map 0x12 active W = 3072');
  patchWord(patch, MAP12_OX, 0xe3a0c030, 0xe3a0c018, '3K 2x2: Map 0x12 OX = 24 (half of 48, 24+3072=3096<=3122)');
  patchWord(patch, MAP12_HSTART, 0xe3a0ce32, 0xe3a0c000, '3K 2x2: Map 0x12 H_start = 0');
  patchWord(patch, MAP12_TOT_W2, 0xe3a01d4a, 0xe3001c36, '3K 2x2: Map 0x12 Table C[12] sensor line W = 3126 (6252/2)');
  patchWord(patch, MAP12_VSTART, 0xe3a0cfc7, 0xe3a0c0a2, '3K 2x2: Map 0x12 V_start = 162');
  patchWord(patch, MAP12_FULLH, 0xe3a05d62, 0xe3005c40, '3K 2x2: Map 0x12 Table C[18] fullH = 3136 (6272/2)');
  patchWord(patch, MAP12_WIN0, 0xe300c335, 0xe300c15d, '3K 2x2: Map 0x12 Win0 = 349 (162*2+25, (349-25)%4==0)');
  patchWord(patch, MAP12_PITCHV, 0xe3a00001, 0xe3a00002, '3K 2x2: Map 0x12 Table C[17] pitchV = 2');
  patchWord(patch, MAP12_TOT_H, 0xe3a0cea2, 0xe300c6e0, '3K 2x2: Map 0x12 total H = 1760');
  const tileStub = patch.append((at) => [
    0xe3005600, // movw r5, #0x600 (DmaSizeH = 1536 = 24*64, 256-byte DMA aligned, 48+3072=3120<=3122)
    0xe3a0600c, // mov  r6, #12    (Map 0x12 Table C[10] = 12 = 24/2 vertical OB lines; r6 is overwritten at +0xc4)
    0xe18450b1, // strh r5, [r4, r1]
    branchWord(at + 12, MAP12_TILE_STRH + 4),
  ], 16);
  patchWord(patch, MAP12_TILE_STRH, 0xe18450b1, branchWord(MAP12_TILE_STRH, tileStub), '3K 2x2: Map 0x12 Dual-Tile DmaSizeH = 1536 & Table C[10] = 12');

  // P5d: Map 0x12 2x2 Optical Black (OB) geometry — IMX571 on-die CLPOB_V (reg 0x004d) & Milbeaut SetupTopObCorrect0/1
  // 1x1 has 24 vertical OB lines (C10=22, C11=2, TB3=22); 3x3 has 8 (C10=8, C11=0, TB3=6); 5x5 has 4 (C10=4, C11=0, TB3=2).
  // 2x2 readout has 24/2 = 12 vertical OB lines (C10=12, C11=0, TB3=10 [must be even]). Leaving TB3=22 caused IMX571 CLPOB_V
  // and Milbeaut TopObCorrect0/1 to sample 10 active image lines past OB, producing column-wise blue/magenta vertical bands.
  patchWord(patch, MAP12_TC3_VSTART, 0xe3a0506a, 0xe3a0505e, '3K 2x2: Map 0x12 Table C[3] = 94 (82 + 12 OB)');
  patchWord(patch, MAP12_TC11_OBV2, 0xe1c291b6, 0xe1c231b6, '3K 2x2: Map 0x12 Table C[11] = 0 (strh r3, [r2, #0x16]; C10+C11 = 12)');
  patchWord(patch, MAP12_TC15_OBEND, 0xe3a0506a, 0xe3a0505e, '3K 2x2: Map 0x12 Table C[15] = 94 (82 + 12 OB)');
  patchWord(patch, MAP12_TB0_OB_ORGH, 0xe3a05036, 0xe3a05018, '3K 2x2: Map 0x12 Table B[0] ObDetectOriginH = 24 (matches OX)');
  // Keep Table B[2] = 2064 (stock): it is also fed into PPUCaptureIspDriver::SetSizeH ([r0, #0x92]).
  patchWord(patch, MAP12_TB3_CLPOB_V, 0xe3a01016, 0xe3a0100a, '3K 2x2: Map 0x12 Table B[3] CLPOB_V / TopObCorrect SizeV = 10 (even, 12-2)');
  patchWord(patch, MAP12_TB5_VSTART, 0xe3a0106a, 0xe3a0105e, '3K 2x2: Map 0x12 Table B[5] ActiveVStart = 94 (82 + 12 OB)');
  patchWord(patch, MAP12_TB7_ACT_H, 0xe3a05d19, 0xe30056d0, '3K 2x2: Map 0x12 Table B[7] ActiveH = 1744 (0x6d0)');
  // P5e: Map 0x12 per-tile 64x64 AE/AWB integration grid (Table B[8..13], programmed identically to ProAeAwbUnit 0 & 1).
  // Official 4K used [62, 138, 32, 24, 64, 64] (62 + 32*64 = 2110 <= 2304 tile), which overflowed our 1600px tile by 510px
  // and corrupted the rightmost 25% of AWB/AE accumulators. Fit strictly inside DmaSizeH=1536 & ActiveH=1744 with 4px alignment:
  // OrgH=128, OrgV=120, BlockSizeH=20 (128+20*64=1408<=1536), BlockSizeV=24 (stock; 120+24*64=1656<=1838).
  // Note: r7 is dead after +0x14 (reloaded from [fp, #-0x34] 3 insns later), while r8/ip/r1 stay live; preserve r8/ip/r1.
  patchWord(patch, MAP12_TB9_AE_ORGV, 0xe3a0508a, 0xe3a05078, '3K 2x2: Map 0x12 Table B[9] AeAwb OrgV = 120 (120+24*64=1656<=1838)');
  const aeGridStub = patch.append((at) => [
    0xe3a07080, // mov  r7, #128         (Table B[8] AeAwb OrgH = 128)
    0xe1ca71b4, // strh r7, [sl, #0x14]
    0xe3a07014, // mov  r7, #20          (Table B[10] AeAwb BlockSizeH = 20)
    0xe1ca71b8, // strh r7, [sl, #0x18]
    branchWord(at + 16, MAP12_TB8_AE_STRH + 8),
  ], 16);
  patchWord(patch, MAP12_TB8_AE_STRH, 0xe1ca71b4, branchWord(MAP12_TB8_AE_STRH, aeGridStub), '3K 2x2: Map 0x12 Table B[8,10] AeAwb OrgH=128, BlockSizeH=20 (128+20*64=1408<=1536)');

  // P5b: LiveView Map 0x12 Dual-Tile LDIV/pipe width (2400 -> 1600) & SLVS-EC receiver 12-bit (#1 -> #4)
  // SetupLdiv (0x5387ad2c) programs SEN Line Divider Pipe 0 & Pipe 1 output widths directly from pf4+0x02;
  // leaving pf4+0x02 at 2400 caused LDIV Pipe 1 (1472 + 2400 = 3872 > 3136) to overflow the 3136-px sensor line.
  // 1600 (0x640) matches SRO Tile width 1600 (1472 + 1600 = 3072 <= 3136, OX 24 + DmaSizeH 1536 = 1560 <= 1600,
  // and 12-bit packed stride pf4+0x10 = 1600 * 3 / 2 = 2400 bytes, 32-byte aligned).
  patchWord(patch, MAP12_PF4_W, 0xe3a01e96, 0xe3a01e66, '3K 2x2: Map 0x12 Dual-Tile pf4+0x02 (LDIV width) = 1632 (0x660)');
  const pc4WStub = patch.append((at) => [
    0xe51b3048, // ldr   r3, [fp, #-0x48]  (current map index)
    0xe3530012, // cmp   r3, #0x12
    0x03a03e66, // moveq r3, #0x660        (1632 for Map 0x12: 1472+1632=3104 covers OX 24+3072=3096 <= 3126)
    0x13a03e96, // movne r3, #0x960        (2400 for Maps 0x00/0x01/0x0a/0x0b)
    branchWord(at + 16, MAP12_PC4_W + 4),
  ], 16);
  patchWord(patch, MAP12_PC4_W, 0xe3a03e96, branchWord(MAP12_PC4_W, pc4WStub), '3K 2x2: Map 0x12 Dual-Tile pc4_8+0x00 = 1632 (0x660)');
  expectWord(patch, MAP12_SLVSEC_BITS, 0xe3a01001); // Keep stock 10-bit SLVS-EC receiver (#1, matches M6 0x3d 10-bit)

  // P5c: LiveView Map 0x12 SRO Dual-Tile split geometry (+0xdb8/+0xdca) for active_W = 3072 (half = 1536, overlap = 64)
  // Official 4K (4592): Tile0=[0, 2360, 0, 64], Tile1=[2232, 2360, 64, 0] (2232 + 2360 = 4592).
  // 3K (3072):          Tile0=[0, 1600, 0, 64], Tile1=[1472, 1600, 64, 0] (1472 + 1600 = 3072).
  patchWord(patch, MAP12_SRO_T1_START, 0xe300e8b8, 0xe300e5c0, '3K 2x2: Map 0x12 SRO Tile 1 start_x = 1472 (0x5c0)');
  patchWord(patch, MAP12_SRO_T0_WIDTH, 0xe3005938, 0xe3005640, '3K 2x2: Map 0x12 SRO Tile 0 width = 1600 (0x640)');
  patchWord(patch, MAP12_SRO_T1_WIDTH, 0xe300e938, 0xe300e640, '3K 2x2: Map 0x12 SRO Tile 1 width = 1600 (0x640)');

  // P6: GetPixelPitchSizeH/V Map 0x12 only -> 2x2
  const pitchHStub = patch.append((at) => [
    0xe3a04002, // mov r4, #2
    branchWord(at + 4, PITCH_H_RET),
  ], 16);
  patchWord(patch, PITCH_H_JT12, PITCH_H_ORIG, pitchHStub, '3K 2x2: GetPixelPitchSizeH Map 0x12 -> 2');
  const pitchVStub = patch.append((at) => [
    0xe3a04002, // mov r4, #2
    branchWord(at + 4, PITCH_V_RET),
  ], 16);
  patchWord(patch, PITCH_V_JT12, PITCH_V_ORIG, pitchVStub, '3K 2x2: GetPixelPitchSizeV Map 0x12 -> 2');

  // P6b: Vertical skip getter (0x53883c68 / 0x53882fc0) for r7 = 0x0b -> 2 (was 1)
  const vskipStub = patch.append((at) => [
    0xe3a00002, // mov r0, #2
    branchWord(at + 4, VSKIP_RET),
  ], 16);
  patchWord(patch, VSKIP_JT_0B, VSKIP_ORIG, vskipStub, '3K 2x2: GetVerticalSkip(r7=0x0b) -> 2');

  // 3. Step B — 3K (3072x1728) H.264 Recording Pipeline (movie_size = 3 only).
  setHalf(patch, TBL_W0, 3840, 3072);
  setHalf(patch, TBL_H0, 2160, 1728);

  patchWord(patch, SLOT3_W1, 0x03a00c0f, 0x03a00c0c, '3K rec: WidthGetter1 slot 3 = 3072');
  patchWord(patch, SLOT3_W2, 0x03a00c0f, 0x03a00c0c, '3K rec: WidthGetter2 slot 3 = 3072');
  patchWord(patch, SLOT3_H_169, 0x03a00e87, 0x03a00e6c, '3K rec: HeightGetter 16:9 slot 3 = 1728');
  patchWord(patch, SLOT3_H_DEF, 0x03a00d22, 0x03a00e6c, '3K rec: HeightGetter default slot 3 = 1728');
  patchWord(patch, SLOT3_YUV_SZ, 0xe3a00901, 0xe3a00902, '3K rec: FrameYuvSizeGetter lo = 0x8000');
  patchWord(patch, SLOT3_YUV_SZ + 4, 0xe34000bf, 0xe3400079, '3K rec: FrameYuvSizeGetter hi = 0x79 (0x798000)');

  patchWord(patch, CODEC_W, 0x03a00c0f, 0x03a00c0c, '3K rec: CodecWidthGetter slot 3 = 3072');
  patchWord(patch, CODEC_Y_SZ, 0xe3a00902, 0xe3a00000, '3K rec: CodecYSizeGetter lo = 0');
  patchWord(patch, CODEC_Y_SZ + 4, 0xe340007f, 0xe3400051, '3K rec: CodecYSizeGetter hi = 0x51 (0x510000)');
  patchWord(patch, CODEC_UV_SZ, 0x03a009ff, 0x03a009a2, '3K rec: CodecUvSizeGetter slot 3 = 0x288000');

  // CodecParamInit slot 3 block (6 words: W=3072, Y=0x510000, UV=0x288000)
  patchWord(patch, CODEC_INIT + 0x00, 0xe3a03902, 0xe3a03000, '3K rec: CodecParamInit Y lo = 0');
  patchWord(patch, CODEC_INIT + 0x04, 0xe3a02c0f, 0xe3a02c0c, '3K rec: CodecParamInit W = 3072');
  expectWord(patch, CODEC_INIT + 0x08, 0xe50b2470);
  patchWord(patch, CODEC_INIT + 0x0c, 0xe340307f, 0xe3403051, '3K rec: CodecParamInit Y hi = 0x51');
  expectWord(patch, CODEC_INIT + 0x10, 0xe50b346c);
  patchWord(patch, CODEC_INIT + 0x14, 0xe3a039ff, 0xe3a039a2, '3K rec: CodecParamInit UV = 0x288000');

  // Milbeaut VPU jump table entry 0x0d -> 192x108 MBs + 20,736 MB allocation
  patchWord(patch, VPU_JT_0D, VPU_JT_0D_ORIG, VPU_JT_0D_3K, '3K rec: VPU jump table 0x0d -> 192x108 MBs');
  patchWord(patch, VPU_MB_ALLOC, 0xe3073e90, 0xe3a03c51, '3K rec: VPU ResTable 0x0d alloc = 0x5100 MBs');

  // Playback H.264 resolution checks (3840x2160 -> 3072x1728)
  patchWord(patch, PB_H264_CHK1, 0xe3500c0f, 0xe3500c0c, '3K rec: PlaybackH264 check 1 W = 3072');
  patchWord(patch, PB_H264_CHK1 + 4, 0x03510e87, 0x03510e6c, '3K rec: PlaybackH264 check 1 H = 1728');
  patchWord(patch, PB_H264_CHK2, 0xe3500c0f, 0xe3500c0c, '3K rec: PlaybackH264 check 2 W = 3072');
  patchWord(patch, PB_H264_CHK2 + 4, 0x03510e87, 0x03510e6c, '3K rec: PlaybackH264 check 2 H = 1728');

  // Static resolution tables (slot 0: 3840x2160 -> 3072x1728)
  patchWord(patch, STATIC_TBL_32, 3840, 3072, '3K rec: static 32-bit table W = 3072');
  patchWord(patch, STATIC_TBL_32 + 4, 2160, 1728, '3K rec: static 32-bit table H = 1728');
  setHalf(patch, STATIC_TBL_16, 3840, 3072);
  setHalf(patch, STATIC_TBL_16 + 2, 2160, 1728);
  setHalf(patch, STATIC_DISP_1, 3840, 3072);
  setHalf(patch, STATIC_DISP_1 + 2, 2160, 1728);
  setHalf(patch, STATIC_DISP_1 + 4, 3840, 3072);
  setHalf(patch, STATIC_DISP_1 + 6, 2160, 1728);
  setHalf(patch, STATIC_DISP_2, 3840, 3072);
  setHalf(patch, STATIC_DISP_2 + 2, 2160, 1728);
  setHalf(patch, STATIC_DISP_2 + 4, 3840, 3072);
  setHalf(patch, STATIC_DISP_2 + 6, 2160, 1728);

  // Genuine H.264 target bitrate (75,000 kbps -> 40,000 kbps: 40M/48M @ 30p, 32M/38.4M @ 24p)
  patchWord(patch, BITRATE_MOVW, 0xe30234f8, 0xe3093c40, '3K rec: H264TargetBitrate movw = 0x9c40 (40,000 kbps)');
  patchWord(patch, BITRATE_MOVT, 0xe3403001, 0xe3403000, '3K rec: H264TargetBitrate movt = 0');
}
