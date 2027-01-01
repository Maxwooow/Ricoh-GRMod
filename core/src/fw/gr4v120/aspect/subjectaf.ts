// SPDX-License-Identifier: GPL-2.0-only
/**
 * Subject recognition for photo AF (GR IV 1.20 and 1.21; tools/gr4v120/afplain: README.md, runtime/, model/).
 *
 * At half-press a small integer convolutional network looks at a 96 x 64 thumbnail of the live view and decides where the
 * subject is (human and cat / dog heads first, then bodies, then the most salient object); the AF area is put there. The
 * focusing itself is the camera's own AF. Manual points, movies, temporary focus modes and the camera's own face / eye
 * detection come first: the camera's answer is always taken when it has one. Where the camera would otherwise choose
 * among its multi-point areas, the network's box is offered as the "selected face"; without a usable answer (no frame
 * yet, blank, a thumbnail too old) the box is the centre 2 x 2 cells.
 * In Follow and Continuous AF the network places the start frame through the camera's own frame move (the camera tracks
 * from there), and in Follow the camera's face detection is kept on (three words of the settings recompute): a face or
 * eye found by the camera starts the frame there, else the network.
 * When the box was used the in-focus sound is the camera's short shutter sound; every JPEG / DNG gets a 96-byte record
 * (private maker note tag 0xc7a3) and a 10 x 8 luminance thumbnail (0xc7a2), read by tools/gr4v120/afplain/metadata.
 *
 * Eight hooks, each an adapter that keeps every register, the flags, FPSCR and d0-d31 and calls the module's dispatch
 * af_s1_dispatch(op, frame, 0, ctx):
 *  - 0x533acd04 `bl 0x5325e104`, before the AF START of a half-press (UI task): op 1.
 *  - 0x5365cba8 `bl 0x5366bc80`, the live-view display hand-over of every frame (LV task): op 2, the thumbnail.
 *  - 0x53831044 and 0x538299f4, the entries of the JPEG and DNG maker-note writers: ops 5 and 6, the record.
 *  - 0x53fddf34, the maker-note serializer's data setter in its vtable (0x53835ac0): op 7 for the two tags above only,
 *    so that the camera's setter does not write their payload as zeros; every other tag goes to the camera's setter.
 *  - 0x5360ebd0, the entry of the AF task's "selected face" getter: op 8 (the camera's answer first, through a copy of
 *    the replaced word and a branch back, the native getter trampoline).
 *  - 0x53626410, the end of an AF pass: op 12.
 *  - 0x533b060c `b 0x533b0530`, the in-focus sound: op 26.
 * State: 512 bytes from 0x55839080, after the sbrk arena the other additions use (0x55839040 .. 0x55839080,
 * `battery.ts`): the camera's heap starts 512 bytes later (one word, 0x53ad3684) and the start-up zero fill reaches it.
 * The working memory (153 KB: three thumbnails, the network's scratch) is one allocation of the camera's heap 2.
 *
 * The module and model are the bytes of the camera build (tools/gr4v120/afplain/README.md). 1.21 runs its own compile of
 * the same source (tools/gr4v121/afplain, its addresses mapped); the model is shared. Not on 1.11.
 */
import { FirmwareError } from '../../types';
import { branchTarget } from './arm';
import { Patch, expectWord, u32le } from './build';
import { adr, release } from '../target';
import { SUBJECTAF_CODE, SUBJECTAF_CODE_LENGTH, SUBJECTAF_ENTRY } from './subjectaf-code';
import { DSPAF_CODE, DSPAF_CODE_LENGTH, DSPAF_ENTRY } from './dspaf-code';
import { SUBJECTAF_MODEL, SUBJECTAF_MODEL_LENGTH, SUBJECTAF_MODEL_SHA256 } from './subjectaf-model-code';

const fail = (message: string): never => { throw new FirmwareError('unexpected-layout', 'subject recognition: ' + message); };

/** struct s1_module_ctx in runtime/runtime.h (80 bytes): magic "AGF1". */
export const SUBJECTAF_MAGIC = 0x31464741;
/** Name kept in the context (its last 16 bytes). */
const NAME = 'GRMOD_AF_PLN';
/** reserved[1] of the context: on, sound cue, start frame in Follow / Continuous, faces kept in Follow (camera build). */
export const SUBJECTAF_FLAGS = 1 | 2 | 4 | 8;
/** The model budgets of the context, as in the camera build (max samples, max steps, min score / gain Q12, min variance). */
const BUDGETS = [6300, 32256, 1024, 512, 4];
/** Bytes reserved for the module's counters (struct pl_static, 276 bytes; the runtime checks it fits). */
export const SUBJECTAF_RESERVED = 0x200;

type Kind = 'call' | 'entry' | 'vtable';
interface HookSpec { name: string; op: number; site: number; kind: Kind; target: number; replay?: number; words: readonly number[]; fixups: readonly [number, number, number, number, number] }

/**
 * The adapters (tools/gr4v120/afplain/README.md): exact words of the camera build, with five fixups each:
 * movw / movt r3 (context), movw / movt ip (dispatch), and the branch back.
 */
const SAVE = [0xe92d5fff, 0xe1a0c00d, 0xe3cdd007, 0xe24dd010, 0xe58dc008, 0xe10fc000, 0xe58dc000, 0xeef1ca10, 0xe58dc004, 0xed2d0b20, 0xed6d0b20, 0xe59dc108];
const RESTORE = [0xecfd0b20, 0xecbd0b20, 0xe59dc004, 0xeee1ca10, 0xe59dc000, 0xe12cf00c, 0xe59dc008, 0xe1a0d00c, 0xe8bd5fff];
const FRAME_ARGS = [0xe1a0100c, 0xe3a02000];      // mov r1, ip; mov r2, #0
const RECORD_ARGS = [0xe59c1000, 0xe59c2004];     // ldr r1, [ip]; ldr r2, [ip, #4]
const CALL = [0, 0, 0, 0, 0xe12fff3c];             // the four movw / movt, blx ip
const op = (n: number) => 0xe3a00000 | n;         // mov r0, #n
function hooks(dsp = false): HookSpec[] {
  const simple = (name: string, n: number, site: number, kind: Kind, target: number, args: number[], replay?: number): HookSpec => {
    const words = [...SAVE, ...args, op(n), ...CALL, ...RESTORE, ...(replay !== undefined ? [replay] : []), 0];
    return { name, op: n, site, kind, target, ...(replay !== undefined ? { replay } : {}), words, fixups: [15, 16, 17, 18, words.length - 1] };
  };
  const setterCheck = dsp && release === '1.21'
    ? [0xe1d200b4, 0xe30cc7a2, 0xe040000c, 0xe3500002, 0xe1a00000, 0xe1a00000, 0x8a000010] // protect 0xc7a2..0xc7a4
    : [0xe1d200b4, 0xe30cc7a2, 0xe150000c, 0x0a000002, 0xe30cc7a3, 0xe150000c, 0x1a000010];
  const setter: number[] = [...SAVE, ...RECORD_ARGS, ...setterCheck, op(7), ...CALL, ...RESTORE, 0xe3a00001, 0xe12fff1e, ...RESTORE, 0];
  const getter: number[] = [...SAVE, ...FRAME_ARGS, op(8), ...CALL, 0xe3500001, 0x0a00000a, ...RESTORE, 0xe590c02c, 0, ...RESTORE, 0xe12fff1e];
  const sound: number[] = [0xe92d5fff, 0xe1a0c00d, 0xe3cdd007, 0xe24dd010, 0xe58dc008, 0xe10fc000, 0xe58dc000, 0xe59dc008, 0xe59c0004, 0xe58d0004, 0xe59c0008, 0xe58d000c,
    ...FRAME_ARGS, op(26), ...CALL, 0xe3500001, 0x0a000004, 0xe59dc008, 0xe59d0004, 0xe58c0004, 0xe59d000c, 0xe58c0008, 0xe59dc000, 0xe12cf00c, 0xe59dc008, 0xe1a0d00c, 0xe8bd5fff, 0];
  return [
    simple('run', 1, adr(0x533acd04), 'call', adr(0x5325e104), FRAME_ARGS),
    simple('collect', 2, adr(0x5365cba8), 'call', adr(0x5366bc80), FRAME_ARGS),
    simple('jpeg', 5, adr(0x53831044), 'entry', adr(0x53831048), RECORD_ARGS, 0xe1a0c00d),
    simple('dng', 6, adr(0x538299f4), 'entry', adr(0x538299f8), RECORD_ARGS, 0xe1a0c00d),
    { name: 'setter', op: 7, site: adr(0x53fddf34), kind: 'vtable', target: adr(0x53835ac0), words: setter, fixups: [22, 23, 24, 25, 47] },
    { name: 'getter', op: 8, site: adr(0x5360ebd0), kind: 'entry', target: adr(0x5360ebd4), replay: 0xe590c02c, words: getter, fixups: [15, 16, 17, 18, 32] },
    simple('afEnd', 12, adr(0x53626410), 'entry', adr(0x53626414), FRAME_ARGS, 0xe3a06000),
    { name: 'sound', op: 26, site: adr(0x533b060c), kind: 'entry', target: adr(0x533b0530), words: sound, fixups: [15, 16, 17, 18, 32] },
    ...(dsp && release === '1.21' ? [
      simple('fdOsd', 27, 0x53897054, 'entry', 0x53897058, FRAME_ARGS, 0xe1a00006),
      simple('lvUpdate', 28, 0x5318bed8, 'entry', 0x5318bedc, FRAME_ARGS, 0xe1a05000),
      simple('lvFree', 29, 0x531844e8, 'entry', 0x531844ec, FRAME_ARGS, 0xe1a0c00d),
    ] : []),
  ];
}

function places() {
  return {
    /** The module's counters (struct pl_static; the runtime names this address). */
    state: adr(0x55839080),
    /** `movw r3, #0x9080` of the heap's first block (the camera's heap starts at 0x55839080). */
    heapStart: adr(0x53ad3684),
    /** Literal: end of the start-up zero fill (0x55839014; 0x55839040 or 0x55839080 once another addition extends it). */
    zeroFillEnd: adr(0x53000460),
    /** faceFollow: inside the UserData recompute 0x532adc18, "Common AF kind == 1" keeps the face setting On. */
    faceRule: adr(0x532adc20),
  };
}

/**
 * GR IV 1.21 CEVA-XM4 DSP ROM / Memory-Pool / String patches (15 words, verified against official v1.21 RTOS):
 *  - Memory Pool relocation: Pool[3] DspFw 0x51200000 -> 0x52100000; Pool[8] ImageAdjustWork keeps its full stock 0x01210000
 *    (18.06 MB) size and relocates to 0x7ed00000..0x7ff10000, carved cleanly from the tail of Heap[14] IMAGE1 (551.375 MB -> 532.375 MB).
 *    ModifiableAdjustWork (0x52810000..0x52930000) stays untouched; DSP weights/work buffers live above it in 0x52960000..0x52c20000.
 *  - ChunkLoader & LoadDsp base address relocation: 0x5120 -> 0x5210, 0x515e -> 0x524e (DF_ID_S.BIN), 0x515f -> 0x524f (DF_IP.BIN).
 *  - Drive letter strings "A:\DF_*.BIN" -> "C:\DF_*.BIN" (SD card) + LoadDsp drive-limit/stack-path bugfixes.
 */
const DSP_LOAD_FIX_121: readonly [addr: number, before: number, after: number, note: string][] = [
  // ChunkLoader & LoadDsp base addresses (0x5120xxxx -> 0x5210xxxx)
  [0x5398f740, 0xe3453120, 0xe3453210, 'subject recognition (DSP): ChunkLoader base 0x5120 -> 0x5210'],
  [0x53990464, 0xe3453120, 0xe3453210, 'subject recognition (DSP): LoadDsp base 0x5120 -> 0x5210'],
  [0x53990540, 0xe345015e, 0xe345024e, 'subject recognition (DSP): LoadDsp DF_ID_S.BIN dest 0x515e -> 0x524e'],
  [0x5399057c, 0xe345015f, 0xe345024f, 'subject recognition (DSP): LoadDsp DF_IP.BIN dest 0x515f -> 0x524f'],
  // LoadDsp drive limit and stack path buffer bugfixes
  [0x539904a4, 0xe3530005, 0xe353000f, 'subject recognition (DSP): LoadDsp allow drive C:/I:'],
  [0x53990530, 0xe301179c, 0xe24b1040, 'subject recognition (DSP): LoadDsp DF_ID_S.BIN path uses stack buffer'],
  [0x53990534, 0xe3451434, 0xe1a00000, 'subject recognition (DSP): LoadDsp DF_ID_S.BIN path nop'],
  [0x53990574, 0xe301178c, 0xe24b1040, 'subject recognition (DSP): LoadDsp DF_IP.BIN path uses stack buffer'],
  [0x53990580, 0xe3451434, 0xe1a00000, 'subject recognition (DSP): LoadDsp DF_IP.BIN path nop'],
  // Firmware path strings "A:\DF_*.BIN" -> "C:\DF_*.BIN"
  [0x5434177c, 0x445c3a41, 0x445c3a43, 'subject recognition (DSP): path string A:\DF_EX.BIN -> C:\DF_EX.BIN'],
  [0x5434178c, 0x445c3a41, 0x445c3a43, 'subject recognition (DSP): path string A:\DF_IP.BIN -> C:\DF_IP.BIN'],
  [0x5434179c, 0x445c3a41, 0x445c3a43, 'subject recognition (DSP): path string A:\DF_ID_S.BIN -> C:\DF_ID_S.BIN'],
  // Memory Pool relocation: Pool[3] DspFw -> 0x52100000; Pool[8] ImageAdjustWork (full 0x01210000) -> 0x7ed00000 (tail of Heap[14] IMAGE1)
  [0x543cf660, 0x51200000, 0x52100000, 'subject recognition (DSP): Pool[3] DspFw base 0x51200000 -> 0x52100000'],
  [0x5390c3bc, 0xe3423276, 0xe3423146, 'subject recognition (DSP): Heap[14] IMAGE1 size 0x22760000 -> 0x21460000 (carve 19MB tail)'],
  [0x543cf6b0, 0x51600000, 0x7ed00000, 'subject recognition (DSP): Pool[8] ImageAdjustWork base 0x51600000 -> 0x7ed00000 (full 18.06MB)'],
];

const DSP_GUARD_SITES_121 = [0x53990344, 0x5398f7d0] as const;

const condB = (cond: number, at: number, to: number): number => (((cond << 28) | 0x0a000000 | (((to - (at + 8)) >> 2) & 0xffffff)) >>> 0);
const B = (at: number, to: number, link = false): number => (((link ? 0xeb000000 : 0xea000000) | (((to - (at + 8)) >> 2) & 0xffffff)) >>> 0);
const movHalf = (reg: number, value: number, top: boolean): number => ((top ? 0xe3400000 : 0xe3000000) | ((value & 0xf000) << 4) | (reg << 12) | (value & 0xfff)) >>> 0;

/** The runtime and the model as embedded (for tests). */
export function subjectAfModule(dsp = false): Uint8Array {
  const useDsp = dsp && release === '1.21';
  const code = useDsp ? DSPAF_CODE : SUBJECTAF_CODE;
  const len = useDsp ? DSPAF_CODE_LENGTH : SUBJECTAF_CODE_LENGTH;
  const m = Uint8Array.from(atob(code), (c) => c.charCodeAt(0));
  if (m.length !== len) throw new FirmwareError('internal', 'subject recognition: embedded module length');
  return m;
}
export function subjectAfModel(): Uint8Array {
  const m = Uint8Array.from(atob(SUBJECTAF_MODEL), (c) => c.charCodeAt(0));
  if (m.length !== SUBJECTAF_MODEL_LENGTH) throw new FirmwareError('internal', 'subject recognition: embedded model length');
  return m;
}

/** Every word changed in the official image (for tests): the heap start, the zero fill end, the face rule, the hooks. */
export function subjectAfSites(dsp = false): number[] {
  const a = places();
  const useDsp = dsp && release === '1.21';
  const dspFix = useDsp ? [...DSP_LOAD_FIX_121.map(([addr]) => addr), ...DSP_GUARD_SITES_121] : [];
  return [a.heapStart, a.zeroFillEnd, a.faceRule, a.faceRule + 4, a.faceRule + 8, ...dspFix, ...hooks(useDsp).map((h) => h.site)];
}

/** The hooks: name, op, site, kind and adapter length (for the tools that read a build, tools/gr4v120/afplain/build.ts). */
export function subjectAfHooks(dsp = false): { name: string; op: number; site: number; kind: Kind; stubLength: number }[] {
  return hooks(dsp && release === '1.21').map((h) => ({ name: h.name, op: h.op, site: h.site, kind: h.kind, stubLength: h.words.length * 4 }));
}

export interface SubjectAfLayout {
  module: number; moduleBytes: number; model: number; modelBytes: number; context: number; contextBytes: number;
  nativeGetterTrampoline: number; dispatch: number; state: number;
  hooks: { name: string; op: number; site: number; stub: number; stubLength: number; kind: Kind }[];
}

/** Subject recognition for photo AF (option subjectAf). */
export function installSubjectAf(p: Patch, opts?: { dsp?: boolean }): SubjectAfLayout {
  if (opts?.dsp && release !== '1.21') throw new FirmwareError('bad-edit', 'dspModernAf is only supported on GR IV 1.21');
  const useDsp = !!opts?.dsp && release === '1.21';
  const a = places(), specs = hooks(useDsp);
  // Preflight: every word this changes must be the camera's before anything is appended.
  for (const h of specs) {
    const w = p.word(h.site);
    if (h.kind === 'vtable') { if (w !== h.target) fail(`unexpected vtable slot at 0x${h.site.toString(16)} (${h.name})`); }
    else if (h.replay !== undefined) { if (w !== h.replay) fail(`unexpected instruction at 0x${h.site.toString(16)} (${h.name})`); }
    else if (w >>> 24 !== (h.kind === 'call' ? 0xeb : 0xea) || branchTarget(h.site, w) !== h.target) fail(`unexpected branch at 0x${h.site.toString(16)} (${h.name})`);
  }
  expectWord(p, a.heapStart, 0xe3093080);
  expectWord(p, a.heapStart + 4, 0xe3453583);
  const fill = p.word(a.zeroFillEnd);
  if (fill !== adr(0x55839014) && fill !== adr(0x55839040) && fill !== adr(0x55839080)) fail('unexpected end of the start-up zero fill');
  const faceWords = [[0xe3500001, 0xe3100001], [0x03a02000, 0x13a02000], [0x13a02002, 0x03a02002]] as const;
  faceWords.forEach(([before], i) => expectWord(p, a.faceRule + 4 * i, before));
  if (useDsp) {
    DSP_LOAD_FIX_121.forEach(([addr, before]) => expectWord(p, addr, before));
    expectWord(p, 0x53990344, 0x1afffff9); // StopDsp: bne 0x53990330
    expectWord(p, 0x5398f7d0, 0xe3560000); // ChunkLoader: cmp r6, #0
  }

  const module = subjectAfModule(useDsp), model = subjectAfModel();
  const moduleAt = p.append(module, 16), modelAt = p.append(model, 16);
  const context = new Uint8Array(80), v = new DataView(context.buffer);
  const contextAt = p.next(16), trampoline = contextAt + 80;
  [SUBJECTAF_MAGIC, 1, a.state, modelAt, model.length, contextAt + 64, 0, ...BUDGETS].forEach((x, i) => v.setUint32(4 * i, x, true));
  for (let i = 0; i < 8; i++) context[48 + i] = parseInt(SUBJECTAF_MODEL_SHA256.slice(2 * i, 2 * i + 2), 16);
  v.setUint32(56, trampoline, true);
  v.setUint32(60, SUBJECTAF_FLAGS, true);
  context.set(new TextEncoder().encode(NAME), 64);
  if (p.append(context, 16) !== contextAt) fail('context moved');
  const getter = specs.find((h) => h.name === 'getter')!;
  if (p.append((at) => [getter.replay!, B(at + 4, getter.target)], 16) !== trampoline) fail('getter trampoline moved');
  const dispatch = moduleAt + (useDsp ? DSPAF_ENTRY : SUBJECTAF_ENTRY);
  const installed = specs.map((h) => {
    const stub = p.append((at) => {
      const w = [...h.words];
      const [cw, ct, dw, dt, back] = h.fixups;
      w[cw] = movHalf(3, contextAt & 0xffff, false); w[ct] = movHalf(3, contextAt >>> 16, true);
      w[dw] = movHalf(12, dispatch & 0xffff, false); w[dt] = movHalf(12, dispatch >>> 16, true);
      w[back] = B(at + back * 4, h.target);
      return w;
    }, 16);
    return { name: h.name, op: h.op, site: h.site, stub, stubLength: h.words.length * 4, kind: h.kind };
  });
  // The words in place: the state, the face rule, then the hooks.
  p.setWord(a.heapStart, 0xe3093280, 'subject recognition: the heap starts 512 bytes later (0x55839280), the module\'s counters before it');
  p.setWord(a.zeroFillEnd, adr(0x55839280), 'subject recognition: the start-up zero fill also clears the module\'s 512 bytes before the heap');
  faceWords.forEach(([, after], i) => p.setWord(a.faceRule + 4 * i, after, 'subject recognition: the face setting stays On in Follow as well (Common AF kind 1 or 3)'));
  if (useDsp) {
    DSP_LOAD_FIX_121.forEach(([addr, , after, note]) => p.setWord(addr, after, note));
    // Bounded timeout around StopDsp status poll (0x53990330-0x53990344): r4 starts at 0 (0x53990304)
    // and is not read until overwritten at 0x539903b8; cap at 0x100000 polls so a crashed DSP cannot hang.
    const stopStub = p.append((at) => [
      0xe2844001,                     // add r4, r4, #1
      0xe3540601,                     // cmp r4, #0x100000
      condB(0x3, at + 8, 0x53990330), // blo 0x53990330
      B(at + 12, 0x53990348),         // b   0x53990348 (proceed with StopDsp teardown)
    ], 16);
    p.setWord(0x53990344, condB(0x1, 0x53990344, stopStub), 'subject recognition (DSP): bounded timeout on StopDsp poll');
    // Validate every DF_EX.BIN chunk header before reading payload into RAM:
    //   n_chunks <= 2, size != 0, chunk 0 at sb (0x52100000) <= 4 MB Pool[3],
    //   chunk >= 1 within DSP weights region 0x52960000..0x52b00000 (overflow-free).
    const chunkStub = p.append((at) => [
      0xe3540000,                        // 0x00: cmp  r4, #0
      condB(0x0, at + 0x04, at + 0x6c),  // 0x04: beq  fail
      0xe51b0040,                        // 0x08: ldr  r0, [fp, #-0x40] (n_chunks)
      0xe3500002,                        // 0x0c: cmp  r0, #2
      condB(0x8, at + 0x10, at + 0x6c),  // 0x10: bhi  fail
      0xe51b1044,                        // 0x14: ldr  r1, [fp, #-0x44] (addr)
      0xe51b2048,                        // 0x18: ldr  r2, [fp, #-0x48] (size)
      0xe3520000,                        // 0x1c: cmp  r2, #0
      condB(0x0, at + 0x20, at + 0x6c),  // 0x20: beq  fail
      0xe35a0000,                        // 0x24: cmp  sl, #0
      condB(0x1, at + 0x28, at + 0x40),  // 0x28: bne  chunk_ge1
      0xe1510009,                        // 0x2c: cmp  r1, sb
      condB(0x1, at + 0x30, at + 0x6c),  // 0x30: bne  fail
      0xe3520604,                        // 0x34: cmp  r2, #0x400000
      condB(0x9, at + 0x38, at + 0x74),  // 0x38: bls  ok
      B(at + 0x3c, at + 0x6c),           // 0x3c: b    fail
      movHalf(3, 0x0000, false),         // 0x40: movw r3, #0x0000
      movHalf(3, 0x5296, true),          // 0x44: movt r3, #0x5296
      0xe1510003,                        // 0x48: cmp  r1, r3
      condB(0x3, at + 0x4c, at + 0x6c),  // 0x4c: blo  fail
      movHalf(3, 0x0000, false),         // 0x50: movw r3, #0x0000
      movHalf(3, 0x52b0, true),          // 0x54: movt r3, #0x52b0
      0xe1510003,                        // 0x58: cmp  r1, r3
      condB(0x2, at + 0x5c, at + 0x6c),  // 0x5c: bhs  fail
      0xe0433001,                        // 0x60: sub  r3, r3, r1
      0xe1520003,                        // 0x64: cmp  r2, r3
      condB(0x9, at + 0x68, at + 0x74),  // 0x68: bls  ok
      0xe3a04000,                        // 0x6c: mov  r4, #0 (fail)
      B(at + 0x70, 0x5398f860),          // 0x70: b    0x5398f860 (close & return 0)
      0xe3560000,                        // 0x74: cmp  r6, #0 (ok, replay)
      B(at + 0x78, 0x5398f7d4),          // 0x78: b    0x5398f7d4
    ], 16);
    p.setWord(0x5398f7d0, B(0x5398f7d0, chunkStub), 'subject recognition (DSP): validate DF_EX.BIN chunk bounds before load');
  }
  for (const h of installed) {
    p.setWord(h.site, h.kind === 'vtable' ? h.stub : B(h.site, h.stub, h.kind === 'call'), `subject recognition: ${h.name} adapter (op ${h.op})`);
  }
  return { module: moduleAt, moduleBytes: module.length, model: modelAt, modelBytes: model.length, context: contextAt, contextBytes: 80,
    nativeGetterTrampoline: trampoline, dispatch, state: a.state, hooks: installed };
}
