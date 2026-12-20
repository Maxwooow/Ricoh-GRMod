// SPDX-License-Identifier: GPL-2.0-only
/**
 * Exposure modes for movies on GR III 2.10 / IIIx 1.60 (build option `movieExposure`, as GR IV's,
 * ../gr4v120/aspect/movieexp.ts): a movie is recorded in the exposure mode of the mode dial (P, Tv,
 * Av, M) with the still mode's shutter speed, aperture and ISO setting, instead of always in P with
 * ISO auto; the movie screen shows shutter speed, aperture and ISO, and the dials and the ISO button
 * work as for stills. No camera menu: it is in the firmware or not. Off unless asked for; still
 * shooting is not changed (every gate below is taken only for a movie). The emulator checks are
 * tools/gr3extras/movieexp_check.py. EXPERIMENTAL: the auto exposure's movie modes are proven
 * statically only (see below); only a camera test shows what they record.
 *
 * How GR III makes a movie P (2.10 addresses). The exposure mode is worked out from the user record
 * (UserDataModel, record at +4) in one function, 0x5327128C, and handed to the capture settings
 * (byte +0x74F, getter 0x5354999C) both by the record's push (0x532750F8 -> 0x53271F14: block
 * byte 0x8B) and by the exposure mode's own push (0x53273334 -> 0x5354BE24):
 *
 *   0x5327128C  record +0x44 (CommonStillMovie) == 1: 0, P                                  <-- (1)
 *               else StillExposureMode (+0x142: 0 P, 1 Tv, 2 Av, 5 M; the dial, 0x532241A8),
 *               M with ISO auto in M (+0x14A) -> 4, M with StillBulbMode (+0x144) -> 8 T / 7 B,
 *               and the snap-focus / GF-2 / shooting-type cases (all three return P or the mode
 *               as for a still).
 *
 * The ISO setting goes the same two ways. The record's push takes ISO auto (block byte 0x8F) from
 * StillSvAuto (+0x148) through 0x532713A0 (P, Tv, Av) or from StillSvAutoManual (+0x14A) through
 * 0x532713F4 (M); both first return "no" for a movie, so a movie keeps the block's default, ISO
 * auto                                                                                        <-- (2a, 2b)
 * and the capture settings' rule for ISO auto (0x5355D750, run on every change) sets it to 1 for a
 * movie (+0x74E) whatever was asked                                                           <-- (2c)
 *
 * The auto exposure is ready for the other modes. AeSwitchDial (0x5348DFB8,
 * AeCalculation/AeInternalInformation/src/AeSwitchDial.cpp) has a switch of its own for a movie:
 * exposure modes 0, 1, 2, 4, 5 -> AE dial 0, 1, 2, 4, 5 (P, Tv, Av, M with ISO auto, M; 3 and
 * others -> P), and the program-line choice (0x53471D18..) gives a movie line of its own for each:
 * Tv 0x12, Av 7, M with ISO auto 0x0B, M 0x0C, P 6 or 2 (AE +0x50D). GR IV's AE has the same
 * structure (0x5368FBB8: 0x11, 6, 0x0A, 0x0B into +0x501). Static reading only: whether those
 * lines give good movies on GR III is what the camera test is for.
 *
 * The changes for the exposure:
 *  (1) 0x532712AC, the movie's `beq <P>` is not taken; at the function's one exit for a mode
 *      other than P (0x532712E4) a movie in B or T (7, 8) gives P, as on GR IV: a movie never
 *      records in bulb / time;
 *  (2) 0x532713BC / 0x53271410: the two ISO-auto choices are made for a movie as for a still;
 *      0x5355D76C: the capture settings no longer set ISO auto for a movie;
 *  (8) M with a fixed ISO: one step slower than the slowest shutter speed sets B (the Tv step,
 *      0x53223BF0, asks ISO auto at 0x53223D10 and sets StillBulbMode when it is off). For a movie
 *      the answer is "on": the shutter speed stops at the slowest one as in M with ISO auto.
 * With the mode dial at P and the ISO at AUTO the exposure is as in the official firmware.
 *
 * The screen and the controls (counterparts of GR IV's (4) .. (7)):
 *  (4) the shooting screen's items: 47 per row, an "exists" byte per still / movie (0x53B30B48, two
 *      rows of 0x2F) and an (x, y) per layout (0x53B2FC5C, four layouts of 0x178: still, movie,
 *      still 1280x720, movie 1280x720; set out by 0x53173350). Shutter speed (30), aperture (31) and
 *      ISO (32) exist for movies now, at the still layouts' places (x 40 / 180 / 310, y 440 / 680;
 *      the bottom line is the same in both: mode icon 27, these three, exposure compensation 33,
 *      battery 34);
 *  (5) the ISO button's function (0x5329894C, command 0x45 = ISO setting on / off) also for a movie;
 *  (6) the three dial handlers: the front dial (0x5329512C) returns for a movie before its switch
 *      on the exposure mode (0x532952CC): now it goes on for Tv, Av and M (commands 0x38 .. 0x3B as
 *      for a still) and still returns in P (no program shift in a movie: P stays the camera's);
 *      the rear dial (0x53295DA0, 0x53295E84) and the ± lever (0x532957CC, 0x532958B4) treat a
 *      movie as a still (rear: ISO in the ISO setting, exposure compensation in M with ISO auto;
 *      lever: exposure compensation in P / Tv / Av as before, the second value in M). The
 *      commands' handlers (table 0x53227850, event - 0x34) do not look at still / movie;
 *  (7) the texts of shutter speed (0x532AACC4), aperture (0x532AB0DC), ISO icon (0x532AB350) and
 *      ISO value (0x532AB430) are empty for a movie: their seven callers now pass 0.
 * A B / T set for stills is recorded in P in a movie (1); the front dial then does nothing (P), so
 * B / T is left in still mode.
 */
import { branchWord } from '../aspect/arm';
import { FirmwareError } from '../types';
import { adr } from './target';

export interface Gr3xMovieExposureProgram {
  code(source: string): number;
  patch(address: number, expected: number, replacement: number, reason: string): void;
  word(address: number): number;
}

const NOP = 0xe1a00000;
const MOV_R2_0 = 0xe3a02000;

/** Exposure mode from the user record (UserDataModel*; r5 keeps it). */
const EXPOSURE_MODE = adr(0x5327128c);
/** (1) `beq <P>` after `ldrb r2,[r3,#0x44]; cmp r2,#1`. */
const MOVIE_P = adr(0x532712ac);
/** (1) `mov r0, r4`: the exit for every mode but the early P. */
const MODE_EXIT = adr(0x532712e4);
/** (2a, 2b) `beq <go on>` after `ldrb r3,[r3,#0x44]; cmp r3,#0` in the two ISO-auto choices. */
const SV_AUTO_STILL = adr(0x532713bc);
const SV_AUTO_MANUAL = adr(0x53271410);
/** (2c) `beq` after `ldrb r3,[ip,#0x74e]; cmp r3,#1` in the capture settings' ISO-auto rule. */
const SV_AUTO_RULE = adr(0x5355d76c);
/** (8) `bl SV_AUTO_NOW` in the Tv step (r0 = r4 = the capture settings). */
const BULB_STEP = adr(0x53223d10);
const SV_AUTO_NOW = adr(0x53549a68);
const IS_MOVIE = adr(0x53549958);
/** Capture settings' exposure mode (the getter, r0 = the capture settings). */
const CAPTURE_MODE = adr(0x5354999c);

/** (4) The items' "exists" bytes, movie row, items 29..32 (one word); positions, four layouts. */
const MOVIE_ITEMS_29 = adr(0x53b30b94);
const POSITIONS = adr(0x53b2fc5c);
const LAYOUT = 0x178;
const EXPOSURE_ITEMS = [{ item: 30, x: 40 }, { item: 31, x: 180 }, { item: 32, x: 310 }] as const;
const LAYOUT_Y = [440, 440, 680, 680] as const;

/** (5) `beq <return>` after `bl STILL_MOVIE; cmp r0,#1` in the ISO button's function. */
const ISO_BUTTON = adr(0x53298a08);
const STILL_MOVIE = adr(0x53243e40);
/** (6) Front dial: `bne <return>` after `bl STILL_MOVIE; cmp r0,#0`; the switch then reloads the capture settings from fp-0x44. */
const FRONT_DIAL = adr(0x532952cc);
const FRONT_RETURN = adr(0x53295194);
/** (6) Rear dial: `bne <return>` after `bl RECORD_MOVIE; cmp r0,#0`. */
const REAR_DIAL = adr(0x53295e84);
/** (6) Lever: `beq <switch on the mode>` after `bl RECORD_MOVIE; cmp r0,#0` (movie: exposure compensation). */
const LEVER = adr(0x532958b4);
const RECORD_MOVIE = adr(0x5326c1b4);

/** (7) [place, the word there, the call's distance, b or bl, the text function]. */
const TEXT_TV = adr(0x532aacc4), TEXT_AV = adr(0x532ab0dc), ICON_ISO = adr(0x532ab350), TEXT_ISO = adr(0x532ab430);
const MOVIE_ARGUMENTS: readonly { at: number; word: number; call: number; link: boolean; to: number; what: string }[] = [
  { at: adr(0x532aae70), word: 0xe1a02005, call: 0x0c, link: false, to: TEXT_TV, what: 'shutter speed text' },
  { at: adr(0x53173a94), word: 0xe5d32940, call: 0x0c, link: true, to: TEXT_AV, what: 'aperture text, shooting screen' },
  { at: adr(0x531a2240), word: 0xe1a02000, call: 0x10, link: true, to: TEXT_AV, what: 'aperture text, exposure setting' },
  { at: adr(0x53173c64), word: 0xe5d32940, call: 0x04, link: true, to: ICON_ISO, what: 'ISO icon, shooting screen' },
  { at: adr(0x532ab418), word: 0xe1a02000, call: 0x14, link: false, to: ICON_ISO, what: 'ISO icon, exposure setting' },
  { at: adr(0x53173ccc), word: 0xe5dc2940, call: 0x18, link: true, to: TEXT_ISO, what: 'ISO text, shooting screen' },
  { at: adr(0x532ab544), word: 0xe1a02006, call: 0x08, link: true, to: TEXT_ISO, what: 'ISO text, exposure setting' },
];

const fail = (m: string): never => { throw new FirmwareError('unexpected-layout', `IIIx movie exposure: ${m}`); };

export function installGr3xMovieExposure(p: Gr3xMovieExposureProgram): Record<string, number> {
  const expect = (at: number, w: number, what: string) => { if (p.word(at) !== w) fail(`${what} (0x${at.toString(16)})`); };
  const bl = (at: number, to: number) => branchWord(at, to, 14, true);

  // (1) ldr r3,[r0,#4]; mov r5,r0; ldrb r2,[r3,#0x44]; cmp r2,#1; beq P ... the exit: mov r0,r4; sub sp,fp,#0x14; ldm
  expect(EXPOSURE_MODE + 0x10, 0xe5903004, 'exposure mode: record');
  expect(EXPOSURE_MODE + 0x14, 0xe1a05000, 'exposure mode: mov r5, r0');
  expect(MOVIE_P - 8, 0xe5d32044, 'exposure mode: still / movie');
  expect(MOVIE_P - 4, 0xe3520001, 'exposure mode: cmp r2, #1');
  expect(MOVIE_P + 4, 0xe5d34142, 'exposure mode: StillExposureMode');
  expect(MODE_EXIT + 4, 0xe24bd014, 'exposure mode: exit');
  expect(MODE_EXIT + 8, 0xe89da830, 'exposure mode: exit');
  expect(MOVIE_P + 0x68, 0xe3a00000, 'exposure mode: P'); // 0x53271314
  // In: r4 the mode, r5 the model. Out: r0 the mode; B / T (7, 8) of a movie -> P. Only r0 and the flags change.
  const exit = p.code(
    'ldr r0,[r5,#4];ldrb r0,[r0,#0x44];cmp r0,#1;mov r0,r4;bxne lr;' +
    'sub r0,r4,#7;cmp r0,#1;movls r0,#0;movhi r0,r4;bx lr');
  p.patch(MOVIE_P, 0x0a000018, NOP, 'movie exposure: the exposure mode of the dial also for a movie');
  p.patch(MODE_EXIT, 0xe1a00004, bl(MODE_EXIT, exit), 'movie exposure: no bulb / time for a movie');

  // (2a, 2b) ldrb r3,[r3,#0x44]; cmp r3,#0; beq go-on; mov r0,#0 (no)
  for (const [at, what] of [[SV_AUTO_STILL, 'P / Tv / Av'], [SV_AUTO_MANUAL, 'M']] as const) {
    expect(at - 8, 0xe5d33044, `ISO auto (${what}): still / movie`);
    expect(at - 4, 0xe3530000, `ISO auto (${what}): cmp r3, #0`);
    expect(at + 4, 0xe3a00000, `ISO auto (${what}): mov r0, #0`);
    expect(at + 0xc, bl(at + 0xc, EXPOSURE_MODE), `ISO auto (${what}): the exposure mode`);
    p.patch(at, 0x0a000001, 0xea000001, `movie exposure: the ISO auto setting (${what}) also for a movie`);
  }
  // (2c) ldrb r3,[ip,#0x74e]; cmp r3,#1; beq <ISO auto>; ldrb r3,[ip,#0x753]
  expect(SV_AUTO_RULE - 8, 0xe5dc374e, 'ISO-auto rule: movie');
  expect(SV_AUTO_RULE - 4, 0xe3530001, 'ISO-auto rule: cmp r3, #1');
  expect(SV_AUTO_RULE + 4, 0xe5dc3753, 'ISO-auto rule: ISO auto');
  expect(SV_AUTO_RULE + 0x14, 0xe1a02003, 'ISO-auto rule: mov r2, r3');
  p.patch(SV_AUTO_RULE, 0x0a000003, NOP, 'movie exposure: the capture settings keep the ISO setting for a movie');

  // (8) mov r0,r4; bl SV_AUTO_NOW; cmp r0,#0; bne <plain step>; mov r0,r6; mov r1,#1 (bulb)
  expect(BULB_STEP - 4, 0xe1a00004, 'Tv step: mov r0, r4');
  expect(BULB_STEP, bl(BULB_STEP, SV_AUTO_NOW), 'Tv step: ISO auto');
  expect(BULB_STEP + 4, 0xe3500000, 'Tv step: cmp r0, #0');
  expect(BULB_STEP + 8, 0x1affffe1, 'Tv step: bne');
  expect(BULB_STEP + 0xc, 0xe1a00006, 'Tv step: mov r0, r6');
  expect(BULB_STEP + 0x10, 0xe3a01001, 'Tv step: mov r1, #1');
  // In: r0 the capture settings. Out: r0 ISO auto, 1 for a movie. As a call: r0-r3, ip, flags.
  const noBulb = p.code(
    `push {r4,lr};mov r4,r0;bl #${IS_MOVIE};cmp r0,#1;moveq r0,#1;popeq {r4,pc};` +
    `mov r0,r4;pop {r4,lr};b #${SV_AUTO_NOW}`);
  p.patch(BULB_STEP, bl(BULB_STEP, SV_AUTO_NOW), bl(BULB_STEP, noBulb), 'movie exposure: the shutter speed stops at the slowest in M');

  // (4) The movie row: items 29..32 were 0; 30..32 now exist. The still row is left as it is.
  expect(MOVIE_ITEMS_29 - 0x30, 0x01010101, 'screen items: still row 28..31');
  expect(MOVIE_ITEMS_29 + 4, 0x01000101, 'screen items: movie row 33..36');
  p.patch(MOVIE_ITEMS_29, 0x00000000, 0x01010100, 'movie exposure: shutter speed, aperture and ISO on the movie screen');
  for (const { item, x } of EXPOSURE_ITEMS) {
    for (const layout of [0, 1, 2, 3]) {
      const at = POSITIONS + layout * LAYOUT + item * 8;
      if (layout % 2 === 0) { expect(at, x, `position of item ${item}`); expect(at + 4, LAYOUT_Y[layout], `position of item ${item}`); continue; }
      p.patch(at, 0, x, 'movie exposure: position on the movie screen');
      p.patch(at + 4, 0, LAYOUT_Y[layout], 'movie exposure: position on the movie screen');
    }
  }

  // (5) bl STILL_MOVIE; cmp r0,#1; beq return; ...; mov r1,#0x45
  expect(ISO_BUTTON - 8, bl(ISO_BUTTON - 8, STILL_MOVIE), 'ISO button: still / movie');
  expect(ISO_BUTTON - 4, 0xe3500001, 'ISO button: cmp r0, #1');
  expect(ISO_BUTTON + 0x14, 0xe3a01045, 'ISO button: command 0x45');
  p.patch(ISO_BUTTON, 0x0affffdf, NOP, 'movie exposure: the ISO button also for a movie');

  // (6) Front dial: bl STILL_MOVIE; cmp r0,#0; bne return; ldr r0,[fp,#-0x44]; bl CAPTURE_MODE; cmp r0,#8
  expect(FRONT_DIAL - 8, bl(FRONT_DIAL - 8, STILL_MOVIE), 'front dial: still / movie');
  expect(FRONT_DIAL - 4, 0xe3500000, 'front dial: cmp r0, #0');
  expect(FRONT_DIAL + 4, 0xe51b0044, 'front dial: the capture settings');
  expect(FRONT_DIAL + 8, bl(FRONT_DIAL + 8, CAPTURE_MODE), 'front dial: the exposure mode');
  expect(FRONT_DIAL + 0xc, 0xe3500008, 'front dial: cmp r0, #8');
  // A movie: P returns as before, the other modes go on to the still's switch (which reads the mode again).
  const front = p.code(`ldr r0,[fp,#-0x44];bl #${CAPTURE_MODE};cmp r0,#0;beq #${FRONT_RETURN};b #${FRONT_DIAL + 4}`);
  p.patch(FRONT_DIAL, branchWord(FRONT_DIAL, FRONT_RETURN, 1), branchWord(FRONT_DIAL, front, 1), 'movie exposure: the front dial in Tv, Av and M also for a movie');
  // Rear dial: bl RECORD_MOVIE; cmp r0,#0; bne return
  expect(REAR_DIAL - 8, bl(REAR_DIAL - 8, RECORD_MOVIE), 'rear dial: still / movie');
  expect(REAR_DIAL - 4, 0xe3500000, 'rear dial: cmp r0, #0');
  p.patch(REAR_DIAL, 0x1affffdc, NOP, 'movie exposure: the rear dial also for a movie');
  // Lever: bl RECORD_MOVIE; cmp r0,#0; beq switch (else exposure compensation)
  expect(LEVER - 8, bl(LEVER - 8, RECORD_MOVIE), 'lever: still / movie');
  expect(LEVER - 4, 0xe3500000, 'lever: cmp r0, #0');
  expect(LEVER + 0x48, bl(LEVER + 0x48, CAPTURE_MODE), 'lever: the exposure mode');
  p.patch(LEVER, 0x0a00000e, 0xea00000e, 'movie exposure: the lever also for a movie');

  // (7) The texts' functions test their "movie" argument first.
  expect(TEXT_TV + 0x20, 0xe1a05002, 'Tv text: mov r5, r2');
  expect(TEXT_TV + 0x40, 0xe3550000, 'Tv text: cmp r5, #0');
  expect(TEXT_AV, 0xe3520000, 'Av text: cmp r2, #0');
  expect(ICON_ISO + 8, 0xe1a04002, 'ISO icon: mov r4, r2');
  expect(ICON_ISO + 0x1c, 0xe3540000, 'ISO icon: cmp r4, #0');
  expect(TEXT_ISO + 4, 0xe3520000, 'ISO text: cmp r2, #0');
  for (const { at, word, call, link, to, what } of MOVIE_ARGUMENTS) {
    expect(at + call, branchWord(at + call, to, 14, link), `${what}: the call`);
    p.patch(at, word, MOV_R2_0, `movie exposure: ${what}`);
  }
  return { movieExposureMode: exit, movieExposureBulb: noBulb, movieExposureFrontDial: front };
}
