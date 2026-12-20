// SPDX-License-Identifier: GPL-2.0-only
/**
 * Constant Light for GR III 2.10 / IIIx 1.60 (GR IV's `constantLight`, ../gr4v120/aspect/lamp.ts): the lamp
 * on the front of the camera (AF assist light and self-timer lamp, one LED) kept lit, switched by a line of
 * the still menu after AF Assist Light, Off / On (menu-lines.ts' gr3xLampLine, a `ram` line). As on GR IV it is not a
 * setting: the lamp is off when the camera starts (the state is a zero-filled RAM word) and is switched off
 * when the camera shuts down. GR IV's ADJ lever function and Fn function are not here: GR III's program has
 * no way yet to add an ADJ function or an Fn function (see the REPORT of this addition).
 *
 * The lamp (read in the official 2.10 code, the same classes as GR IV's: `src/LedControlFactory.cpp`,
 * `21SelfAfAssistCommonLed`, `SelfLed`, `11AfAssistLed`):
 *  - LedControlFactory: one object (0x5536E6F0), returned by FACTORY_GET 0x5370E7B8 (a guarded static);
 *    its build function 0x5370E5F4 makes +4 the main switch LED, +8 a 0x74-byte StatusLed (the object
 *    GR IV's test 095 took for the lamp: the camera lost power), +0xC the lamp (0x10 bytes, constructor
 *    0x5370DE68, vtable 0x54019A40), +0x10 SelfLed (constructor 0x5370DE8C, vtable 0x54019CD0) and +0x14
 *    AfAssistLed (0x5370E30C, vtable 0x54019AB8), both made with the lamp at their +4.
 *  - The lamp: lit +4, initialised +5 (its Init, vtable slot 5 0x5370DA68, makes the mutex +8 and the
 *    device +0xC); on (slot 2, 0x5370DB88): nothing unless initialised, else the device switch
 *    0x537204B0(device, 1) and lit = 1; off (slot 3, 0x5370DAF0): 0x537204B0(device, 0) and lit = 0.
 *    0x537204B0 has these four callers only: on, off and the two below.
 *  - SelfLed's and AfAssistLed's on (0x5370DEA8, 0x5370E328) take the lamp's mutex, set their own flag +8
 *    and call the lamp's on through its vtable. Their off (0x5370DBBC, 0x5370DC20) differ from GR IV's:
 *    the compiler devirtualised the lamp's off there (the vtable slot is compared with 0x5370DAF0 and, when
 *    it is the lamp's, the device is switched off inline: `ldr r0,[r5,#0xc]; mov r1,#0; bl 0x537204B0;
 *    mov r3,#0; strb r3,[r5,#4]` at +0x2C..+0x3C), then give the mutex back and clear the flag.
 *
 * What is changed:
 *  - LAMP_WORD (the brief's RAM word for this batch, zero at every start): byte 0 bit 0 = Constant Light on.
 *    It is also the menu line's field;
 *  - the lamp's off (0x5370DAF0), at its entry: nothing while Constant Light is on;
 *  - SelfLed's and AfAssistLed's inline off (+0x2C of each): while Constant Light is on, straight on to
 *    the mutex and the flag (+0x40), so the device is not switched off and lit stays 1 (what GR IV's
 *    hooked off amounts to). So the camera's own uses (AF assist, the self-timer) run as they do, with
 *    their mutex and flags, and leave the lamp lit;
 *  - `set` (appended, the menu line's afterSet): on = the lamp's on, off = the lamp's off unless the
 *    self-timer or the auto focus has the lamp just now (their flags). The lamp object is checked (its
 *    vtable and initialised byte) before anything; when it is not there the field is put back to Off;
 *  - the shutdown model's handler of the preparation state (0x53229D78, the function that logs
 *    "ShutDownPreparationState:..."; GR IV 0x5325F81C, the same code), at its entry: Constant Light off.
 */
import { assembleWords, branchWord } from '../aspect/arm';
import { FirmwareError } from '../types';
import { adr } from './target';

/** Constant Light's state: byte 0 bit 0 (the brief's RAM word for `switches`, zero-filled at every start). */
export const GR3X_LAMP_WORD = adr(0x558043a0);
/** The still-menu line (the brief's controller ids for `switches`: 0x020001b4..b7). */
export const GR3X_LAMP_LINE_ID = 0x020001b4;

const FACTORY_GET = adr(0x5370e7b8);
const FACTORY_BUILD = adr(0x5370e5f4);
const LAMP_VTABLE = adr(0x54019a40);
const LAMP_CONSTRUCTOR = adr(0x5370de68);
const LAMP_ON = adr(0x5370db88);
const LAMP_OFF = adr(0x5370daf0);
const DEVICE_SWITCH = adr(0x537204b0);
const SELF_CONSTRUCTOR = adr(0x5370de8c);
const SELF_VTABLE = adr(0x54019cd0);
const AF_CONSTRUCTOR = adr(0x5370e30c);
const AF_VTABLE = adr(0x54019ab8);
/** SelfLed's and AfAssistLed's on: the lamp's mutex (+0x28), their flag (+0x6C), the lamp's on through its vtable (+0x80). */
const ONS = [adr(0x5370dea8), adr(0x5370e328)] as const;
/** SelfLed's and AfAssistLed's off, each with the lamp's off inline at +0x2C. */
const INLINE_OFFS = [adr(0x5370dbbc), adr(0x5370dc20)] as const;
const INLINE_AT = 0x2c, INLINE_RESUME = 0x40;
const SHUTDOWN_PREPARATION = adr(0x53229d78);

export interface Gr3xLampProgram {
  code(source: string): number;
  patch(address: number, expected: number, replacement: number, reason: string): void;
  word(address: number): number;
}

const fail = (what: string): never => { throw new FirmwareError('unexpected-layout', `IIIx constant light: ${what}`); };
const lo = (v: number) => v & 0xffff, hi = (v: number) => v >>> 16;
const enc = (source: string, at: number) => assembleWords(source, at)[0] >>> 0;
const bl = (at: number, target: number) => branchWord(at, target, 14, true) >>> 0;

/** The lamp's hooks and `set` (r0 = 0 off, 1 on). Before the menu lines (their afterSet is `set`). */
export function installGr3xLamp(p: Gr3xLampProgram): Record<string, number> {
  const expect = (at: number, w: number, what: string) => { if (p.word(at) !== w >>> 0) fail(`${what} at ${at.toString(16)}`); };
  expect(FACTORY_GET, 0xe1a0c00d, 'factory getter');
  // The factory's build: the lamp (0x10 bytes) into +0xC, SelfLed and AfAssistLed (with the lamp) into +0x10, +0x14.
  expect(FACTORY_BUILD + 0xb8, 0xe3a00010, 'factory: the lamp\'s size'); // mov r0, #0x10
  expect(FACTORY_BUILD + 0xc4, bl(FACTORY_BUILD + 0xc4, LAMP_CONSTRUCTOR), 'factory: the lamp\'s constructor');
  expect(FACTORY_BUILD + 0xd8, 0xe584800c, 'factory: the lamp at +0xc'); // str r8, [r4, #0xc]
  expect(FACTORY_BUILD + 0x10c, 0xe594100c, 'factory: SelfLed\'s lamp'); // ldr r1, [r4, #0xc]
  expect(FACTORY_BUILD + 0x114, bl(FACTORY_BUILD + 0x114, SELF_CONSTRUCTOR), 'factory: SelfLed\'s constructor');
  expect(FACTORY_BUILD + 0x128, 0xe5848010, 'factory: SelfLed at +0x10'); // str r8, [r4, #0x10]
  expect(FACTORY_BUILD + 0x160, 0xe594100c, 'factory: AfAssistLed\'s lamp');
  expect(FACTORY_BUILD + 0x168, bl(FACTORY_BUILD + 0x168, AF_CONSTRUCTOR), 'factory: AfAssistLed\'s constructor');
  expect(FACTORY_BUILD + 0x17c, 0xe5848014, 'factory: AfAssistLed at +0x14'); // str r8, [r4, #0x14]
  // The lamp's constructor and vtable: on in slot 2, off in slot 3.
  expect(LAMP_CONSTRUCTOR + 0x20, LAMP_VTABLE, 'the lamp\'s vtable');
  expect(LAMP_VTABLE + 8, LAMP_ON, 'the lamp\'s on'); expect(LAMP_VTABLE + 0xc, LAMP_OFF, 'the lamp\'s off');
  // on: initialised (+5), the device (+0xc), lit (+4).
  expect(LAMP_ON, 0xe1a0c00d, 'on'); expect(LAMP_ON + 0xc, 0xe5d03005, 'on: initialised');
  expect(LAMP_ON + 0x1c, 0xe590000c, 'on: the device'); expect(LAMP_ON + 0x24, bl(LAMP_ON + 0x24, DEVICE_SWITCH), 'on: the device switch');
  expect(LAMP_ON + 0x2c, 0xe5c43004, 'on: lit');
  expect(LAMP_OFF, 0xe1a0c00d, 'off'); expect(LAMP_OFF + 4, 0xe3a01000, 'off'); expect(LAMP_OFF + 0x18, bl(LAMP_OFF + 0x18, DEVICE_SWITCH), 'off: the device switch');
  // SelfLed and AfAssistLed: the lamp at +4, the flag at +8.
  for (const [ctor, vt] of [[SELF_CONSTRUCTOR, SELF_VTABLE], [AF_CONSTRUCTOR, AF_VTABLE]] as const) {
    expect(ctor + 8, 0xe5801004, 'constructor: the lamp'); expect(ctor + 0x10, 0xe5c02008, 'constructor: the flag'); expect(ctor + 0x18, vt, 'constructor: vtable');
  }
  // Their on: the flag set, the lamp's on through the vtable.
  for (const f of ONS) {
    expect(f, 0xe1a0c00d, 'on of SelfLed / AfAssistLed'); expect(f + 0x18, 0xe5902004, 'their on: the lamp'); // ldr r2, [r0, #4]
    expect(f + 0x24, 0xe5920008, 'their on: the mutex'); // ldr r0, [r2, #8]
    expect(f + 0x64, 0xe5940004, 'their on'); expect(f + 0x6c, 0xe5c43008, 'their on: the flag'); // ldr r0,[r4,#4]; strb r3,[r4,#8]
    expect(f + 0x74, 0xe5933008, 'their on: vtable slot 2'); expect(f + 0x80, 0xe12fff13, 'their on: the call'); // ldr r3,[r3,#8]; bx r3
  }
  // Their off: the devirtualised lamp off.
  for (const f of INLINE_OFFS) {
    expect(f, 0xe1a0c00d, 'inline off'); expect(f + 4, enc(`movw r3,#${lo(LAMP_OFF)}`, 0), 'inline off: the lamp\'s off');
    expect(f + 0xc, enc(`movt r3,#${hi(LAMP_OFF)}`, 0), 'inline off: the lamp\'s off');
    expect(f + 0x10, 0xe5905004, 'inline off: the lamp'); // ldr r5, [r0, #4]
    expect(f + 0x1c, 0xe5952000, 'inline off'); expect(f + 0x20, 0xe592200c, 'inline off: vtable slot 3'); // ldr r2,[r5]; ldr r2,[r2,#0xc]
    expect(f + 0x24, 0xe1520003, 'inline off'); // cmp r2, r3
    expect(f + INLINE_AT, 0xe595000c, 'inline off: the device'); // ldr r0, [r5, #0xc]
    expect(f + INLINE_AT + 4, 0xe3a01000, 'inline off'); // mov r1, #0
    expect(f + INLINE_AT + 8, bl(f + INLINE_AT + 8, DEVICE_SWITCH), 'inline off: the device switch');
    expect(f + INLINE_AT + 0xc, 0xe3a03000, 'inline off'); expect(f + INLINE_AT + 0x10, 0xe5c53004, 'inline off: lit'); // strb r3, [r5, #4]
    expect(f + INLINE_RESUME, 0xe5943004, 'inline off: the mutex'); // ldr r3, [r4, #4]
  }
  expect(SHUTDOWN_PREPARATION, 0xe1a0c00d, 'shutdown preparation'); expect(SHUTDOWN_PREPARATION + 4, 0xe92dd830, 'shutdown preparation');
  expect(SHUTDOWN_PREPARATION + 0x10, 0xe5923004, 'shutdown preparation: the state'); // ldr r3, [r2, #4]

  const W = `movw ip,#${lo(GR3X_LAMP_WORD)};movt ip,#${hi(GR3X_LAMP_WORD)};ldrb ip,[ip];tst ip,#1;`;
  const set = p.code(`push {r4,r5,r6,lr};mov r5,r0;bl #${FACTORY_GET};mov r6,r0;
    movw r2,#${lo(GR3X_LAMP_WORD)};movt r2,#${hi(GR3X_LAMP_WORD)};
    ldr r4,[r6,#0xc];cmp r4,#0;beq none;
    ldr r1,[r4];movw r3,#${lo(LAMP_VTABLE)};movt r3,#${hi(LAMP_VTABLE)};cmp r1,r3;bne none;
    ldrb r1,[r4,#5];cmp r1,#0;beq none;
    cmp r5,#0;beq off;
    mov r1,#1;strb r1,[r2];mov r0,r4;pop {r4,r5,r6,lr};b #${LAMP_ON};
    off:mov r1,#0;strb r1,[r2];
    ldr r1,[r6,#0x10];cmp r1,#0;ldrbne r1,[r1,#8];cmp r1,#0;bne out;
    ldr r1,[r6,#0x14];cmp r1,#0;ldrbne r1,[r1,#8];cmp r1,#0;bne out;
    mov r0,r4;pop {r4,r5,r6,lr};b #${LAMP_OFF};
    none:mov r1,#0;strb r1,[r2];
    out:pop {r4,r5,r6,pc};`);
  // The lamp's off: nothing while Constant Light is on (ip is scratch at the entry: `mov ip, sp` follows).
  const off = p.code(`${W}bxne lr;mov ip,sp;b #${LAMP_OFF + 4};`);
  p.patch(LAMP_OFF, 0xe1a0c00d, enc(`b #${off}`, LAMP_OFF), 'constant light: the lamp is not switched off while it is on');
  // The inline offs (r5 = the lamp, r4 = SelfLed / AfAssistLed; r0-r3 and ip are scratch until +0x40 reloads r3).
  const inline = INLINE_OFFS.map((f, k) => {
    const at = f + INLINE_AT;
    const hook = p.code(`${W}bne keep;ldr r0,[r5,#0xc];b #${at + 4};keep:b #${f + INLINE_RESUME};`);
    p.patch(at, 0xe595000c, enc(`b #${hook}`, at), `constant light: ${k ? 'the auto focus' : 'the self-timer'} does not switch the lamp off while it is on`);
    return hook;
  });
  // Shutdown: off (every register kept; the handler's own first instruction, then on).
  const shutdown = p.code(`${W}beq native;push {r0,r1,r2,r3,ip,lr};mov r0,#0;bl #${set};pop {r0,r1,r2,r3,ip,lr};
    native:mov ip,sp;b #${SHUTDOWN_PREPARATION + 4};`);
  p.patch(SHUTDOWN_PREPARATION, 0xe1a0c00d, enc(`b #${shutdown}`, SHUTDOWN_PREPARATION), 'constant light: off when the camera shuts down');
  return { lampSet: set, lampOff: off, lampSelfOff: inline[0], lampAfOff: inline[1], lampShutdown: shutdown };
}
