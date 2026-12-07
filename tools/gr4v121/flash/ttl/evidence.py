# SPDX-License-Identifier: GPL-2.0-only
"""Re-check the firmware facts flash TTL relies on (README.md, flttl.c, flttl.ts) against the official GR IV 1.21
RTOS section (the 1.20 facts at their 1.21 addresses: tools/port/gr4-121-map.json).

Usage: GRIV_RTOS=/path/to/decoded/RTOS python3 evidence.py
(the RTOS section of the official 1.21 fwdc248b.bin, SHA256 bf4d6c35...5c99; load base 0x53000000). Needs capstone + numpy.
Every check prints PASS/FAIL; nothing is written.
"""
import os, struct, sys
import numpy as np
from capstone import Cs, CS_ARCH_ARM, CS_MODE_ARM

B = 0x53000000
b = open(os.environ['GRIV_RTOS'], 'rb').read()
D = np.frombuffer(b[:len(b) // 4 * 4], dtype='<u4').astype(np.int64)
md = Cs(CS_ARCH_ARM, CS_MODE_ARM)
md.skipdata = True
ok = True


def check(name, cond, detail=''):
    global ok
    ok &= bool(cond)
    print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))


def ins(a, n=1):
    return [(i.mnemonic, i.op_str) for i in md.disasm(b[a - B:a - B + 4 * n], a)]


def cstr(a):
    e = b.index(b'\0', a - B)
    return b[a - B:e].decode('latin1')


def w(a):
    return struct.unpack_from('<I', b, a - B)[0]


def f32(a):
    return struct.unpack_from('<f', b, a - B)[0]


def callers(t):
    isb = ((D >> 25) & 7) == 5
    off = D & 0xffffff
    off = np.where(off & 0x800000, off - (1 << 24), off)
    tgt = B + np.arange(len(D)) * 4 + 8 + 4 * off
    return [B + 4 * int(i) for i in np.nonzero(isb & (tgt == t) & ((D >> 28) != 0xf))[0]]


def movwt_values():
    """Every 32-bit constant built by movw/movt pairs (same register, within 8 instructions)."""
    isw = ((D >> 20) & 0xff) == 0x30
    ist = ((D >> 20) & 0xff) == 0x34
    imm = ((D >> 4) & 0xf000) | (D & 0xfff)
    rd = (D >> 12) & 0xf
    T = set(np.nonzero(ist)[0].tolist())
    out = {}
    for i in np.nonzero(isw)[0]:
        for j in range(i + 1, min(i + 8, len(D))):
            if j in T and rd[j] == rd[i]:
                out.setdefault(int((imm[j] << 16) | imm[i]), []).append(B + 4 * int(i))
                break
    return out


# 1. hot shoe = serial bus (GPIO SCLK/SCS/SDAI/SDAO or SIO), not a lone trigger line
for a, s in [(0x5438ce2c, 'm_GpioHotSclk'), (0x5438ce3c, 'm_GpioHotScs'), (0x5438ce4c, 'm_GpioHotSdai'),
             (0x5438ce5c, 'm_GpioHotSdao')]:
    check(f'hot-shoe GPIO name {s} at {a:#x}', cstr(a) == s)
check('debug shell command prints CmdNo/Dir/DataNum (0x5438ced0)', cstr(0x5438ced0).startswith('CmdNo : %d'))

# 2. GF-2 command table at 0x5438d30c: (cmd, byte count)
tab = list(b[0x5438d30c - B:0x5438d30c - B + 26])
pairs = [(tab[i], tab[i + 1]) for i in range(0, 26, 2)]
check('command table C0..C5 / A0..A6', pairs == [(0xc0, 1), (0xc1, 2), (0xc2, 2), (0xc3, 2), (0xc4, 2), (0xc5, 1),
                                                  (0xa0, 1), (0xa1, 1), (0xa2, 1), (0xa3, 1), (0xa4, 1), (0xa5, 1),
                                                  (0xa6, 2)], str([f'{c:#x}/{n}' for c, n in pairs]))
check('identify expects 0xA5 reply (0x53a9cb40 cmp r3,#0xa5)', ins(0x53a9cb40) == [('cmp', 'r3, #0xa5')])
check('kind 0x11/0x12 from C1 -> FlashDataManager kind 0x10 (0x53a9cc30 mov r1,#0x10)',
      ins(0x53a9cc1c) == [('sub', 'r6, r6, #0x11')] and ins(0x53a9cc30) == [('mov', 'r1, #0x10')])
check('FlashOutput 0x53a9ce30 is called only from ExtFlashOutput 0x53798df0', callers(0x53a9ce30) == [0x53798e84])

# 3. body computes the output level byte A0 (1/8 EV steps) for GF-2 (kind 0x10)
check('GF-2 branch: cmp r4,#0x10 at 0x536a5e20', ins(0x536a5e20) == [('cmp', 'r4, #0x10')])
check('step 10 forces A0 = 0x40 (0x536a5f64 moveq r1,#0x40)', ins(0x536a5f64) == [('moveq', 'r1, #0x40')])
check('A1 = (Sv-5)*8 + 32: constant 32.0 at 0x536a6168', f32(0x536a6168) == 32.0)
check('A2 = Av*8 + 68: constant 68.0 at 0x536a616c', f32(0x536a616c) == 68.0)
check('A0 auto = 8*X + 52: constant 52.0 at 0x536a5b14', f32(0x536a5b14) == 52.0)
check('A0 clamped to flash-reported range (C3 bytes): cmp r4,r7 / cmp r4,r6 at 0x536a5a88/0x536a5a9c',
      ins(0x536a5a88) == [('cmp', 'r4, r7')] and ins(0x536a5a9c) == [('cmp', 'r4, r6')])
check('X = Dv + Av - (Sv-5) + rec+0xe4 [+2 ND] [+3]: vadd/vsub chain at 0x5369d860..0x5369d880',
      [m for m, _ in ins(0x5369d860, 9) if m.startswith(('vadd', 'vsub'))]
      == ['vadd.f32', 'vsub.f32', 'vadd.f32', 'vadd.f32', 'vadd.f32'])
check('Dv from subject distance rec+0x584 in mm, capped at 8000 (0x536a2440 cmp r0,#0x1f40)',
      ins(0x536a84a0) == [('ldr', 'r0, [r0, #0x584]')] and ins(0x536a2440) == [('cmp', 'r0, #0x1f40')])

# 4. a complete pre-flash TTL path exists ...
check('m_FlashedY / m_NonFlashY buffers (AeLiveViewExposure +0x153c/+0x1540)',
      cstr(0x53eecd44) == 'm_FlashedY' and cstr(0x53eecd50) == 'm_NonFlashY')
check('pre-flash calc 0x53692d18 called from the LV-exposure task on flag 4 (0x5368bd98)',
      callers(0x53692d18) == [0x5368bd98])
check('calc writes rec+0xbc / rec+0xc0', ins(0x536a873c) == [('vstr', 's0, [r0, #0xbc]')]
      and ins(0x536a874c) == [('vstr', 's0, [r0, #0xc0]')])
check('flash program uses rec+0xc0 instead of distance when rec+0xba is set (0x536a23f8 -> 0x536a805c)',
      ins(0x536a805c) == [('ldrb', 'r0, [r0, #0xba]')] and 0x536a23f8 in callers(0x536a805c))
check('AE flash task sends 0x20000003 (pre-flash) at 0x5368b210 and sets rec+0xba=1 at 0x5368b2a4',
      ins(0x5368b210) == [('mov', 'r3, #0x20000003')] and 0x5368b2a4 in callers(0x536a8064))
check('AE interface: command 0x61c40807 -> 0x20000003 (0x536aaa88 / 0x536ab30c)',
      ins(0x536ab30c) == [('mov', 'r2, #0x20000003')])

# 5. ... but nothing in 1.20 sends the pre-flash command
mv = movwt_values()
s807 = [a for a in mv.get(0x61c40807, [])]
lit807 = [B + 4 * int(i) for i in np.nonzero(D == 0x61c40807)[0]]
check('0x61c40807 is only compared in the dispatcher, never built elsewhere',
      s807 == [0x536aaa7c] and lit807 == [], f'movw/movt at {[hex(x) for x in s807]}, literals {lit807}')
check('neighbours ARE sent (0x61c40806 at 0x53675700, 0x61c40804 at 0x536753b0)',
      0x53675700 in mv.get(0x61c40806, []) and 0x536753b0 in mv.get(0x61c40804, []))

# 6. output scale: full power = 0x4d (77); what the body sent is kept for the picture's MakerNote
check('main flash level capped at 0x4d = full power (0x53798db4)', ins(0x53798db4, 2) == [('cmp', 'r1, #0x4d'), ('movhs', 'r1, #0x4d')])
check('GF-2 record for the picture: A0 -> rec+0xaf8 (0x536a006c)', ins(0x536a006c, 2) == [('bl', '#0x536a434c'), ('strb', 'r0, [r4, #0xaf8]')])

# 7. software-triggered emission: the red-eye step
check('RELEASE_STEP_FLASH_RED_EYE handler 0x5367fa9c posts accessory request 0xa', ins(0x5367fb04) == [('mov', 'ip, #0xa')])
check('request 0xa: ExtFlashOutput state 0xd, then 0x53797188 (0x53797cc0 / 0x53797d00)',
      ins(0x53797cc0) == [('mov', 'r1, #0xd')] and 0x53797d00 in callers(0x53797188))
check('state 13 is the red-eye emission: debug flag 0xaa (FORCE_FLASH_REDEYE) AND mode==13 swaps A0 (0x53798e64)',
      ins(0x53798e64) == [('mov', 'r1, #0xaa')] and ins(0x53798e6c) == [('tst', 'r0, r7')])
check('red-eye level = 0x40 minus 0..4 by flash status (0x53798d18 moveq r5,#4)', ins(0x53798d18) == [('moveq', 'r5, #4')])
check('0x53797188 sets a GPIO active: [arb+0x5c]->vtable[0x58] (0x537971c4..40)',
      ins(0x537971c4, 4) == [('ldr', 'r0, [r4, #0x5c]'), ('ldr', 'r3, [r0]'), ('ldr', 'r3, [r3, #0x58]'), ('blx', 'r3')])
check('that GPIO is id 0xa3 (0x5379700c)', ins(0x5379700c) == [('mov', 'r1, #0xa3')])
check('TopGpio vtable[0x58] = set(1) (0x53a5e558)', ins(0x53a5e55c) == [('mov', 'r1, #1')] and w(0x543856c0 + 0x58) == 0x53a5e558)
check('GPIO released from the alarm-timer event: 0x53797214 called only at 0x5379815c', callers(0x53797214) == [0x5379815c])

# --- flash TTL (ttl/flttl.c): what it reads and where it hooks
check('GF-2 output level, auto branch: X = 0x5369d7f8(), level = 8 X + 52 (0x536a5ad8..0x536a5ae4)',
      ins(0x536a5ad4, 3) == [('ldr', 'r0, [r5, #0x1c]'), ('bl', '#0x5369d7f8'), ('vmov.f32', 's14, #8.000000e+00')] and f32(0x536a5b14) == 52.0)
check('X\'s distance term is record + 0x84 (0x5369d814 -> 0x536a8684), written only at 0x536a7030, from the lens distance',
      ins(0x5369d814) == [('bl', '#0x536a8684')] and ins(0x536a8684) == [('vldr', 's0, [r0, #0x84]')] and [c for c in callers(0x536a868c) if w(c) >> 24 == 0xeb] == [0x536a7030])   # bl only: a data word can decode as a branch
check('the pre-flash switch record + 0xba: read by the flash program\'s distance term 0x536a23dc, not inside X (0x5369d7f8)',
      ins(0x536a23f8) == [('bl', '#0x536a805c')] and 0x5369d7f8 <= 0x5369d890 and not any(0x5369d7f8 <= c < 0x5369d890 for c in callers(0x536a805c)))
check('flash data fill for the GF-2: level from 0x536a59f8, 0x40 for state 0xA, stored by 0x536a4344 (0x536a5f58..0x536a5f6c)',
      ins(0x536a5f58, 6) == [('bl', '#0x536a59f8'), ('cmp', 'r7, #0xa'), ('movne', 'r1, r0'), ('moveq', 'r1, #0x40'), ('ldr', 'r0, [r5, #0x24]'), ('bl', '#0x536a4344')])
check('live view exposure as set: time in microseconds at [object + 0x1474] + 0xA0 (Tv = log2(1e6 / t), 0x536922bc..0x536922e4)',
      ins(0x536922b0) == [('ldr', 'r3, [r5, #0x474]')] and ins(0x536922bc) == [('vldr', 's0, [r3, #0xa0]')] and struct.unpack_from('<d', b, 0x536926b0 - B)[0] == 1e6)
check('scene brightness of the per-frame live view AE: record + 0x140 = Bv + 5 (0x53690198..0x536901ac; 0x53692010..f4 with 1/32 steps)',
      ins(0x53690198) == [('vmov.f32', 's15, #5.000000e+00')] and ins(0x536901a0) == [('vadd.f32', 's0, s0, s15')] and ins(0x536a8854) == [('vstr', 's0, [r0, #0x140]')]
      and struct.unpack_from('<d', b, 0x536921f0 - B)[0] == 1 / 32 and ins(0x53691ef4) == [('add', 'r3, r3, #0x140')])
check('raw block sums: a row is `columns` words, then four words per block (row stride 5 x columns, 0x5368cbb0..0x5368cc04)',
      ins(0x5368cbb0) == [('lsl', 'r8, ip, #2')] and ins(0x5368cc00, 2) == [('add', 'r5, ip, r5'), ('add', 'r5, r5, r8')])
check('per block: word 0 = pixel count (multiplies the black level), words 1..3 = R, G, B sums (0x539209e0..0x53920a6c)',
      ins(0x539209e0) == [('ldr', 'r2, [sl, r4, lsl #2]')] and ins(0x539209e8) == [('ldr', 'r6, [r5, #8]')] and ins(0x539209ec) == [('mul', 'r0, r0, r2')]
      and ins(0x5391ffa8) == [('ldrh', 'r3, [r5, #0x10]')] and ins(0x5391ffac) == [('ldrh', 'r1, [r5, #0x12]')])

# --- version 10, face first: the AE's settings snapshot FS = [object + 0x20] and its faces (flttl.c, target())
from pathlib import Path
mdd = Cs(CS_ARCH_ARM, CS_MODE_ARM)
mdd.detail = True


def untouched(reg, lo, hi):
    """No instruction in [lo, hi) writes `reg`, other than a return that restores it with pc (calls keep it: r4..r11 are
    callee-saved)."""
    for i in mdd.disasm(b[lo - B:hi - B], lo):
        written = [i.reg_name(r) for r in i.regs_access()[1]]
        if reg in written and 'pc' not in written: return False
    return True


AE_FRAME, AE_BODY, FACE_AE, ONE_FACE = 0x53692200, 0x53691828, 0x5369b8f0, 0x5369a260
GET_FOCUS, GET_SEL_ON, GET_FIRST_VALID, GET_LAST, GET_TABLE, COPY_SEL, GET_FACE_AE, GET_3B2 = (
    0x536a8114, 0x536a8548, 0x536a8568, 0x536a8570, 0x536a8560, 0x536a8500, 0x536a8204, 0x536a82a4)
SPOT, TO_GRID = 0x5369ac40, 0x537a1af0
bl = lambda t: ('bl', f'#{t:#x}')
check('hook 0 hands the module the object the live view AE gets: r0 = [r4 + 0x34] for 0x53692200 (0x5368bd0c / 0x5368bd10)',
      ins(0x5368bd10 - 4, 2) == [('ldr', 'r0, [r4, #0x34]'), bl(AE_FRAME)])
check('0x53692200 keeps that object in sb and passes it on to 0x53691828 as r0 (both calls; sb not written between)',
      ins(AE_FRAME + 0x30) == [('mov', 'sb, r0')] and ins(AE_FRAME + 0x3f8, 3) == [('mov', 'r0, sb'), ('mov', 'r1, r4'), bl(AE_BODY)]
      and ins(AE_FRAME + 0x664, 3) == [('mov', 'r0, sb'), ('mov', 'r1, r4'), bl(AE_BODY)] and untouched('sb', AE_FRAME + 0x34, AE_FRAME + 0x670))
check('0x53691828: r5 = the object, r8 = r5 + 0x14, then 0x5369b8f0(r8): the face-weighted metering gets object + 0x14',
      ins(AE_BODY + 0x30) == [('mov', 'r5, r0')] and ins(AE_BODY + 0x104) == [('add', 'r8, r5, #0x14')] and ins(AE_BODY + 0x14c) == [('mov', 'r0, r8')]
      and ins(AE_BODY + 0x154) == [bl(FACE_AE)] and untouched('r5', AE_BODY + 0x34, AE_BODY + 0x154) and untouched('r8', AE_BODY + 0x108, AE_BODY + 0x14c))
check('0x5369b8f0 reads FS = [its r0 + 0xC] = [object + 0x20] before each accessor; no faces when (byte)(FS + 0x11E - 2) <= 1',
      ins(FACE_AE + 0x18) == [('mov', 'r6, r0')] and ins(FACE_AE + 0x30) == [('ldr', 'r0, [r6, #0xc]')] and ins(FACE_AE + 0x38) == [bl(GET_FOCUS)]
      and ins(FACE_AE + 0x3c, 4) == [('sub', 'r0, r0, #2'), ('uxtb', 'r0, r0'), ('cmp', 'r0, #1'), ('bls', f'#{FACE_AE + 0xd4:#x}')])
check('... then the selected face when FS + 0x5CC is not 0 (copied from FS + 0x594), else the table when FS + 0x17C is not 0, entries 0..9',
      ins(FACE_AE + 0x4c, 9) == [('ldr', 'r0, [r6, #0xc]'), bl(GET_SEL_ON), ('mov', 'r4, r0'), ('ldr', 'r0, [r6, #0xc]'), bl(GET_FIRST_VALID),
                                 ('cmp', 'r4, #0'), ('bne', f'#{FACE_AE + 0x148:#x}'), ('cmp', 'r0, #0'), ('beq', f'#{FACE_AE + 0xf8:#x}')]
      and ins(FACE_AE + 0x74) == [bl(GET_LAST)] and ins(FACE_AE + 0x94) == [bl(ONE_FACE)]
      and ins(FACE_AE + 0x148) == [('ldr', 'r0, [r6, #0xc]')] and ins(FACE_AE + 0x190) == [bl(COPY_SEL)])
check('FS accessors: + 0x11E u16, + 0x5CC, + 0x17C, last index 9, table + 0x144, + 0x39C byte, + 0x3B2 u16',
      ins(GET_FOCUS, 3) == [('movw', 'r3, #0x11e'), ('ldrh', 'r0, [r0, r3]'), ('bx', 'lr')] and ins(GET_SEL_ON, 2) == [('ldr', 'r0, [r0, #0x5cc]'), ('bx', 'lr')]
      and ins(GET_FIRST_VALID, 2) == [('ldr', 'r0, [r0, #0x17c]'), ('bx', 'lr')] and ins(GET_LAST, 2) == [('mov', 'r0, #9'), ('bx', 'lr')]
      and ins(GET_TABLE, 2) == [('add', 'r0, r0, #0x144'), ('bx', 'lr')] and ins(GET_FACE_AE, 2) == [('ldrb', 'r0, [r0, #0x39c]'), ('bx', 'lr')]
      and ins(GET_3B2, 3) == [('movw', 'r3, #0x3b2'), ('ldrh', 'r0, [r0, r3]'), ('bx', 'lr')])
check('the selected face is the 60 bytes from FS + 0x594 (3 x 16 + 12 copied)',
      ins(COPY_SEL, 2) == [('add', 'ip, r0, #0x590'), ('add', 'ip, ip, #4')]
      and [m for m, _ in ins(COPY_SEL + 0x10, 8)] == ['ldm', 'stm', 'ldm', 'stm', 'ldm', 'stm', 'ldm', 'stm'] and ins(COPY_SEL + 0x28) == [('ldm', 'ip, {r0, r1, r2}')])
check('one face (0x5369a260): entry i at FS + 0x144 + 60 i, used when its + 0x38 is not 0, {width, height, x, y} mapped onto the grid by '
      '0x537a1af0 against the 720 x 480 screen in 1/4096',
      ins(ONE_FACE + 0x2c) == [('ldr', 'r0, [r0, #0xc]')] and ins(ONE_FACE + 0x38) == [bl(GET_TABLE)]
      and ins(ONE_FACE + 0x58) == [('mov', 'r1, #0x2d0000')] and ins(ONE_FACE + 0x78) == [('mov', 'r2, #0x1e0000')]
      and ins(ONE_FACE + 0xb0) == [('mov', 'r1, r6')] and ins(ONE_FACE + 0xb8, 3) == [bl(TO_GRID), ('ldr', 'r3, [r6, #0x38]'), ('cmp', 'r3, #0')]
      and ins(ONE_FACE + 0x258, 3) == [('sub', 'r3, r4, #1'), ('mov', 'r8, #0x3c'), ('mul', 'r8, r8, r3')]
      and ins(ONE_FACE + 0x278) == [('add', 'r1, r1, #0x3c')] and ins(ONE_FACE + 0x280) == [('ldr', 'r3, [r6, #0x74]')])
mov_imm = lambda x: ((x >> 4) & 0xf000) | (x & 0xfff)
grid = [mov_imm(w(ONE_FACE + 0x3c + 4 * k)) | mov_imm(w(ONE_FACE + 0x44 + 4 * k)) << 16 for k in (0, 1)]
check('... onto the 64 x 64 grid (the words its movw / movt pairs point at)',
      [m for m, _ in ins(ONE_FACE + 0x3c, 4)] == ['movw', 'movw', 'movt', 'movt'] and [w(a) for a in grid] == [64, 64], str([hex(a) for a in grid]))
check('FS + 0x3B2 sizes the spot metering window (0x5369ac40: 1 / 2 / else 4 blocks around the centre), not a crop margin: record only',
      ins(SPOT + 0x20, 2) == [bl(GET_3B2), ('cmp', 'r0, #1')] and ins(SPOT + 0x44) == [('cmp', 'r0, #2')]
      and ins(SPOT + 0x60, 4) == [('subeq', 'r0, r5, #2'), ('subeq', 'r8, lr, #2'), ('subne', 'r0, r5, #4'), ('subne', 'r8, lr, #4')])
# subject recognition's counters (GR Mod's own module, not the camera's): the words flttl.c reads
src = (Path(__file__).resolve().parents[2] / 'afplain' / 'runtime' / 'runtime.c').read_text()
body = src[src.index('struct pl_static {'):]
body = body[body.index('{') + 1:body.index('};')]
names = []
for line in body.split('\n'):
    line = line.split('/*')[0]
    for decl in line.split(';'):
        decl = decl.strip()
        if not decl: continue
        assert decl.split()[0].replace('volatile', '').strip() in ('uint32_t', 'int32_t') or decl.startswith(('volatile uint32_t', 'uint32_t', 'int32_t')), decl
        for v in decl.replace('volatile', '').split(None, 1)[1].split(','):
            v = v.strip()
            names += [v.split('[')[0]] * (int(v.split('[')[1].rstrip(']')) if '[' in v else 1)
off = {n: 4 * names.index(n) for n in set(names)}
check('struct pl_static (afplain/runtime/runtime.c, all 32-bit words): roi + 0x84, gated + 0x9C, box_id + 0xA4, box_tick + 0xA8, used_id + 0xAC; '
      'at 0x55839080', [off['roi'], off['gated'], off['box_id'], off['box_tick'], off['used_id']] == [0x84, 0x9c, 0xa4, 0xa8, 0xac]
      and 4 * len(names) <= 0x200 and '0x55839080' in src, str({k: hex(off[k]) for k in ('roi', 'gated', 'box_id', 'box_tick', 'used_id')}))

print('ALL PASS' if ok else 'SOME CHECKS FAILED')
sys.exit(0 if ok else 1)
