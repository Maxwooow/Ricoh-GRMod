// SPDX-License-Identifier: GPL-2.0-only
/**
 * The zone metering display, first version on the camera (GR IV 1.20 / 1.21, TEST BUILDS ONLY: `meterView` of
 * tools/testfw/build.ts). What it does and how is in the module, `tools/gr4v120/meter/meterview.c`; what it rests on
 * (the half-press, the block data, the zero point, the lens' fall-off) in `tools/gr4v120/meterlog/README.md`.
 *
 * Changed words, each a branch to a stub that calls the module and then does what the camera did:
 *  - the call after the live view AE in its task (0x5368B3D0, the one the meter log and flash TTL take: not in one
 *    build): the camera's call, then the module with the live view exposure object ([r4 + 0x34]).
 *  - SwitchModel::Notify's entry (0x53272A80): the module with the switch and the event.
 *  - the two ends of the UI's layer render (0x535910AC + 0xD8 after a root is drawn whole, + 0xF8 after its changed
 *    children are, both `b` to the common end; the live-view shade takes the same two: not in one build): the module
 *    with the root (r4).
 *  - JpegEncodeMacroProcess::Execute's entry (0x53727E10, the date imprint's place: when its branch is already
 *    there, this stub runs first and goes on to it): the module with the configuration (entry 4), which draws the
 *    zones into the pictures about to be compressed.
 * (Test firmware 178 also took the message task's hand-over of a release message to the capture, to keep a full
 * press from taking a picture; the owner dropped that. What was found about it: tools/gr4v120/meter/README.md.)
 * And nothing changed for the fourth entry: the module posts message 0x17D to the UI application with an object of
 * its own (0x5325E2D8: application, message, argument, object; the camera's message task posts its own that way at
 * 0x53183BC8), and the UI's dispatcher (0x5325E4DC) calls the object's first virtual function in the UI's task for
 * that message without telling the current controller. The object is a word here that points at a one-entry table
 * with a stub that enters the module.
 *
 * With other additions (it is installed after them): each of the three places may already be another addition's.
 *  - the frame call is flash TTL's (`flttl.ts`: its stub does the camera's call and comes back): this stub calls that
 *    stub in place of the camera's function;
 *  - SwitchModel::Notify's entry is sensor shift's (`shift.ts`: its stub may use the event up): this stub goes on to
 *    that stub, so the display sees every event first and changes none;
 *  - the render's two ends are the live-view shade's (`shade.ts`: its stubs go over the bands once more and go on to
 *    the render's end): those stubs' last branch is turned to this stub, so the bands are whole before the zones are
 *    drawn. The zones cover the whole screen whatever the matte (the owner, after test firmware 181): the shade notes
 *    the band's ARGB and the photo's window in the six words after the state pointer's (METERVIEW_BANDS, `shade.ts`
 *    `note`), and outside the window the module puts each of its colours over the band (one pixel value a colour,
 *    alpha at most 0xFE, by which it knows its pixels there again; the shade leaves them, their alpha being the
 *    band's or more) and puts the band back when it takes its pixels off. An opaque band (Matte Brightness: Black)
 *    is left alone: nothing is drawn on it.
 *
 * The state pointer has a RAM word of its own, METERVIEW_SLOT: the words before the heap are all taken (the 44 bytes
 * the zero fill is extended over, `lookstash.ts`; the sbrk arena, `battery.ts`; subject recognition's 512 bytes;
 * handheld night's word at 0x55839280), so `installMeterViewRam`, the very last of the additions, makes the heap
 * start at 0x55839300 (as handheld night does, whether that is built or not) and the start-up zero fill reach it.
 */
import { FirmwareError } from '../../types';
import { assembleWords, branchTarget, branchWord } from './arm';
import { Patch, expectWord, u32le } from './build';
import { METERVIEW_CODE, METERVIEW_CODE_LENGTH, METERVIEW_ENTRY } from './meterview-code';
import { movWord } from './arm';
import { adr, byRelease } from '../target';
import { JPEG_EXECUTE } from './datestamp';

export const METERVIEW_MAGIC = 0x564d5247; // "GRMV" (bytes)
/** The state pointer: the word after handheld night's (0x55839280), before the heap once that starts at 0x55839300. */
export const METERVIEW_SLOT = adr(0x55839280) + 4;
/** Six words after it, the live-view shade's note of a root's bands (`shade.ts` `note`; the module reads them at slot + 4). */
export const METERVIEW_BANDS = METERVIEW_SLOT + 4;
const HEAP_START = adr(0x53ad3684); // movw r3 / movt r3: the heap's first block
const ZERO_FILL_END = adr(0x53000460); // literal: the end of the start-up zero fill
const HEAP_AFTER = adr(0x55839300);
/** ARGB on the 32-bit layer over the live view: the outline, the bright and the dark tint, the light and the dark text.
 * and the grey tint of a value under 1 EV. Their alphas mark the module's own pixels: none is one the UI palette has (checked at the build). */
export const METERVIEW_COLOURS = [0xb3ffffff, 0x72ffffff, 0x8d000000, 0xfdffffff, 0xfd000000, 0x7e606060] as const;
/**
 * The settings: bytes 0x78A and 0x78B of the user settings (CURRENT() + 4 + ..), padding the factory-defaults
 * initialiser (UserDataInitValue, emulated on its 30 records) never writes and no other addition uses: 0 on every
 * camera, saved, loaded and copied to U1..U3 with the settings. Their bits: `tools/gr4v120/meter/meterview.c`.
 */
export const METER_BYTE = adr(0x550832a8) + 4 + 0x78a;
/** (Bit 5, 32, was test firmware 178's "a full press takes no picture": dropped, not read; a camera that ran 178 may have it set.) */
export const METER_ON = 1, METER_ZONES_SHIFT = 1, METER_BARE = 8, METER_BURN = 16, METER_SQUARE = 64;
export const METER_THRESHOLD_BYTE = METER_BYTE + 1;

function places() {
  const render = adr(0x535910ac);
  return {
    frameCall: adr(0x5368b3d0),
    frameAe: adr(0x536918c0),
    notify: adr(0x53272a80),
    render,
    renderEnd: render + 0x60,
    renderDone: [render + 0xd8, render + 0xf8] as const,
    alloc: adr(0x539084bc),
    aeHolder: adr(0x536ac0b8),
    /** The camera's message task: its two calls for the system object and the UI application of it. */
    messageTask: adr(0x53183c14) - 0x84, // 0x53183b90 in 1.20: 0x84 before its fast-path call (in the address table)
    system: adr(0x532406a4),
    appOf: adr(0x53240818),
    post: adr(0x5325e2d8),
    /** The application's current controller, as the UI loop asks for it. */
    current: adr(0x5325e4b8),
    dispatch: adr(0x5325e4dc),
    invalidate: adr(0x535acccc),
    gridVtable: adr(0x53ecee00),
    fileService: adr(0x537cf950),
    timerHolder: adr(0x53919d68),
    tick: adr(0x5391ca64),
    /** The rectangle fill (its 32-bit branch leads to the UI palette's getter, as the live-view shade finds it). */
    fillRect: adr(0x5323e1c0),
    /** The data cache: the object, "bring these rows in" (before they are changed), "write them out" (after). */
    cache: adr(0x53918010),
    cacheIn: adr(0x539180a0),
    cacheOut: adr(0x5391808c),
  };
}

export function meterViewModule(): Uint8Array {
  const module = Uint8Array.from(atob(METERVIEW_CODE), (c) => c.charCodeAt(0));
  if (module.length !== METERVIEW_CODE_LENGTH) throw new FirmwareError('internal', 'meter view: embedded module length');
  return module;
}

export interface MeterViewModule { ctx: number; code: number; entry: number; object: number; jpegStub: number }
export interface MeterViewLayout extends MeterViewModule { frameStub: number; keyStub: number; renderStub: number; callbackStub: number }

/**
 * The module with its context, and its place at the JPEG step: right after the date imprint is installed and before
 * the other additions that take the step's first word (halation, the HDR gain map: `slots.ts`, `hdrgain.ts`), each of
 * which runs before what was there. So a picture is worked on in this order: halation's glow, the zones, the date
 * (on top of them), and the film grain (its place is the step's second word) over all of it. Drawn before halation,
 * the white of the zones would get a glow of its own.
 * `dump` (test builds): the module writes its state to the card at each release of a half-press (`MVbbbbnn.BIN`, 30 at most).
 */
export function installMeterViewModule(p: Patch, o: { dump?: boolean } = {}): MeterViewModule {
  const a = places();
  const fail = (what: string): never => { throw new FirmwareError('unexpected-layout', `meter view: unexpected ${what}`); };
  // The JPEG step (as the date imprint checks it), its first word the camera's or the date imprint's branch.
  expectWord(p, JPEG_EXECUTE + 4, 0xe92ddff0); // push {r4-r12, lr, pc}
  expectWord(p, JPEG_EXECUTE + 0x18, 0xe5914008); // ldr r4, [r1, #8]  (the configuration)
  const jpegFirst = p.word(JPEG_EXECUTE);
  if (jpegFirst !== 0xe1a0c00d && jpegFirst >>> 24 !== 0xea) fail('JPEG encode step');
  expectWord(p, a.cache, byRelease({ '1.20': 0xe30206c4, '1.21': 0xe30206cc }));
  expectWord(p, a.cacheOut, 0xe1a00001);
  expectWord(p, a.cacheIn, 0xe1a0c00d);

  const module = meterViewModule();
  const tableAt = p.append(new Uint8Array(8), 16); // [object: -> table] [table: the callback stub]
  const ctx = p.append(u32le([METERVIEW_MAGIC, METERVIEW_SLOT, a.alloc, a.aeHolder, a.system, a.appOf, a.post, a.invalidate, a.gridVtable, tableAt, o.dump ? a.fileService : 0, a.timerHolder, a.tick, a.current, ...METERVIEW_COLOURS, METER_BYTE, a.cache, a.cacheIn, a.cacheOut]), 16);
  const code = p.append(module, 16);
  const entry = code + METERVIEW_ENTRY;
  const load = `movw r0,#${ctx & 65535};movt r0,#${ctx >>> 16}`;
  // The JPEG step's entry: the module (which 4, the configuration), then the camera's first instruction, or the
  // date imprint's stub when that is there.
  const jpegStub = p.append((at) => assembleWords(
    `push {r0,r1,r2,r3,ip,lr}
     ldr r2,[r1,#8]
     ${load}
     mov r1,#4
     bl #${entry}
     pop {r0,r1,r2,r3,ip,lr}
     ${jpegFirst === 0xe1a0c00d ? `mov ip, sp\n b #${JPEG_EXECUTE + 4}` : `b #${branchTarget(JPEG_EXECUTE, jpegFirst)}`}`, at), 16);
  p.setWord(JPEG_EXECUTE, branchWord(JPEG_EXECUTE, jpegStub), 'zone metering display: the JPEG encode step');
  return { ctx, code, entry, object: tableAt, jpegStub };
}


/** The rest: the hooks of the live view, the keys and the screen (after the other additions that take the same places). */
export function installMeterView(p: Patch, m: MeterViewModule): MeterViewLayout {
  const a = places();
  const { ctx, entry, object: tableAt } = m;
  const load = `movw r0,#${ctx & 65535};movt r0,#${ctx >>> 16}`;
  const fail = (what: string): never => { throw new FirmwareError('unexpected-layout', `meter view: unexpected ${what}`); };
  // The frame hook's place, as the meter log checks it.
  expectWord(p, a.frameCall - 4, 0xe5940034); // ldr r0, [r4, #0x34]
  const call = p.word(a.frameCall);
  if (call >>> 24 !== 0xeb) fail('live view AE call');
  // The camera's function, or flash TTL's stub: push {r4, lr}; bl the camera's function; ..; pop {r4, pc}.
  const frameNext = branchTarget(a.frameCall, call);
  if (frameNext !== a.frameAe && (p.word(frameNext) !== 0xe92d4010 || p.word(frameNext + 4) !== branchWord(frameNext + 4, a.frameAe, 14, true))) fail("live view AE call (another addition's)");
  expectWord(p, a.frameCall + 4, 0xe5940040); // ldr r0, [r4, #0x40]
  // SwitchModel::Notify's first word, or sensor shift's branch to its stub (push {r0-r3, ip, lr} first, and that word before it goes on).
  const notifyFirst = p.word(a.notify);
  const notifyNext = notifyFirst >>> 24 === 0xea ? branchTarget(a.notify, notifyFirst) : 0;
  if (notifyNext ? p.word(notifyNext) !== 0xe92d500f : notifyFirst !== 0xe5903760) fail('SwitchModel::Notify');
  expectWord(p, a.notify + 4, 0xe1a0c00d); // mov ip, sp
  // The layer render: the surface of the root, and its two ends.
  expectWord(p, a.render + 0xc4, 0xe59410ec); // ldr r1, [r4, #0xec]
  expectWord(p, a.render + 0xec, 0xe59410ec);
  // Each end: the camera's branch to the common end, or the live-view shade's stub, whose last word is that branch.
  const renderLast = a.renderDone.map((at) => {
    const w = p.word(at);
    if (w === branchWord(at, a.renderEnd)) return at;
    if (w >>> 24 !== 0xea) fail('layer render');
    const stub = branchTarget(at, w);
    if (p.word(stub) !== 0xe92d500f) fail("layer render (another addition's)");
    for (let k = 1; k < 12; k++) if (p.word(stub + 4 * k) === branchWord(stub + 4 * k, a.renderEnd)) return stub + 4 * k;
    return fail("layer render (another addition's)");
  });
  expectWord(p, a.renderEnd, 0xe51b2020); // ldr r2, [fp, #-0x20]
  // The message task gets the application as the module will, and posts 0x17D with an object.
  for (const [k, to] of [[0x10, a.system], [0x14, a.appOf]] as const) {
    const w = p.word(a.messageTask + k);
    if (w >>> 24 !== 0xeb || branchTarget(a.messageTask + k, w) !== to) fail('message task');
  }
  expectWord(p, a.messageTask + 0x30, 0xe300117d); // movw r1, #0x17d
  const posted = p.word(a.messageTask + 0x38);
  if (posted >>> 24 !== 0xeb || branchTarget(a.messageTask + 0x38, posted) !== a.post) fail('message post');
  // The dispatcher: message 0x17D is not given to the controller; the object's first virtual function gets (object, message, argument).
  [0xe1d120b0, 0xe1a0c00d, 0xe92dd818, 0xe300317d, 0xe1520003].forEach((w, k) => expectWord(p, a.dispatch + 4 * k, w));
  [0xe5940008, 0xe3500000].forEach((w, k) => expectWord(p, a.dispatch + 0x2c + 4 * k, w));
  [0xe5903000, 0xe1d410b0, 0xe5933000, 0xe5942004, 0xe12fff33].forEach((w, k) => expectWord(p, a.dispatch + 0x38 + 4 * k, w));
  expectWord(p, a.invalidate, 0xe5d030a0); // ldrb r3, [r0, #0xa0]
  expectWord(p, a.current, 0xe1a0c00d); // mov ip, sp
  expectWord(p, a.current + 0xc, 0xe24cb004); // sub fp, ip, #4
  // No UI palette colour has one of the module's alphas (the module takes pixels with those alphas for its own).
  const target = (at: number): number => { const w = p.word(at); if (w >>> 24 !== 0xeb && w >>> 24 !== 0xea) fail('rectangle fill'); return branchTarget(at, w); };
  const fill32 = target(a.fillRect + 0x80);
  const palette = target(fill32 + 0xdc);
  if (p.word(palette + 8) !== 0xe7930100 || p.word(palette + 12) !== 0xe12fff1e) fail('UI palette'); // ldr r0, [r3, r0, lsl #2]; bx lr
  const lo = p.word(palette), hi = p.word(palette + 4);
  if ((lo & 0xfff0f000) >>> 0 !== 0xe3003000 || (hi & 0xfff0f000) >>> 0 !== 0xe3403000) fail('UI palette');
  const imm = (w: number): number => ((w >>> 4) & 0xf000) | (w & 0xfff);
  const paletteAt = (imm(lo) | (imm(hi) << 16)) >>> 0;
  const alphas = new Set(METERVIEW_COLOURS.map((c) => c >>> 24));
  // The palette is 48 colours (text follows it in the image).
  for (let k = 0; k < 48; k++) if (alphas.has(p.word(paletteAt + 4 * k) >>> 24)) fail(`UI palette colour ${k} (its alpha is one of the meter view's)`);

  const frameStub = p.append((at) => assembleWords(
    `push {r4,lr}
     bl #${frameNext}
     ${load}
     mov r1,#0
     ldr r2,[r4,#0x34]
     bl #${entry}
     pop {r4,pc}`, at), 16);
  // SwitchModel::Notify's entry: the module (which 1, the switch, the event), the registers put back, the instruction
  // the branch replaced, and on.
  const keyStub = p.append((at) => assembleWords(
    `push {r0,r1,r2,r3,r12,lr}
     mov r3,r2
     mov r2,r1
     ${load}
     mov r1,#1
     bl #${entry}
     pop {r0,r1,r2,r3,r12,lr}
     ${notifyNext ? `b #${notifyNext}` : `ldr r3,[r0,#0x760]\n b #${a.notify + 4}`}`, at), 16);
  // After a root is drawn: the module (which 2, the root), then the render's end with every register as it was.
  const renderStub = p.append((at) => assembleWords(
    `push {r0,r1,r2,r3,r12,lr}
     mov r2,r4
     ${load}
     mov r1,#2
     bl #${entry}
     pop {r0,r1,r2,r3,r12,lr}
     b #${a.renderEnd}`, at), 16);
  // The posted message's object, called as its first virtual function: the module (which 3).
  const callbackStub = p.append((at) => assembleWords(
    `push {r4,lr}
     ${load}
     mov r1,#3
     bl #${entry}
     mov r0,#1
     pop {r4,pc}`, at), 16);
  p.setWord(tableAt, tableAt + 4, 'zone metering display: the posted message\'s object');
  p.setWord(tableAt + 4, callbackStub, 'zone metering display: the posted message\'s object, its function');
  p.setWord(a.frameCall, branchWord(a.frameCall, frameStub, 14, true), 'zone metering display: the frame after the live view AE');
  p.setWord(a.notify, branchWord(a.notify, keyStub), 'zone metering display: the release');
  for (const at of renderLast) p.setWord(at, branchWord(at, renderStub), 'zone metering display: after the UI has drawn a root');
  return { ...m, frameStub, keyStub, renderStub, callbackStub };
}

/** The state pointer's word before the heap (the very last of the additions: after subject recognition and handheld night, which move the heap's start themselves). */
export function installMeterViewRam(p: Patch): void {
  const fail = (what: string): never => { throw new FirmwareError('unexpected-layout', `meter view: unexpected ${what}`); };
  const starts = [0x55839080, 0x55839280, 0x55839300].map(adr);
  const w = p.word(HEAP_START), t = p.word(HEAP_START + 4);
  if (!starts.some((x) => w === movWord(3, x & 0xffff) && t === movWord(3, x >>> 16, true))) fail('start of the heap');
  if (![0x55839014, 0x55839040, 0x55839080, 0x55839280, 0x55839300].map(adr).includes(p.word(ZERO_FILL_END))) fail('end of the start-up zero fill');
  if (HEAP_AFTER >>> 16 !== starts[0] >>> 16 || METERVIEW_BANDS + 24 > HEAP_AFTER || METERVIEW_SLOT < starts[1] + 4) fail('state word layout');
  if (w !== movWord(3, HEAP_AFTER & 0xffff)) p.setWord(HEAP_START, movWord(3, HEAP_AFTER & 0xffff), 'meter view: the heap starts later (0x55839300), the state word before it');
  if (p.word(ZERO_FILL_END) !== HEAP_AFTER) p.setWord(ZERO_FILL_END, HEAP_AFTER, 'meter view: the start-up zero fill also clears the state word before the heap');
}
