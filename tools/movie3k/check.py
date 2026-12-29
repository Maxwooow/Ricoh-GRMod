# SPDX-License-Identifier: GPL-2.0-only
"""Emulator check of the 3K movies (core/src/fw/gr4v120/aspect/movie3k.ts), GR IV 1.20 and 1.21, alone or next to 4K. By cqkking (PR #97);
rewritten for the choice between 3K and 4K at run time.

Runs the camera's own functions of the official image and of the build in Unicorn. Every place that knows the high resolution is asked in
each state of the live view's latch: 0x41 (3K) must give the 3K numbers, 0, 1 and 0x3F (FHD, 4K, 4K with the movie AF) the official answer.

  1. pixel pitch and vertical skip of every image map / read-out type;
  2. UpdateCisMode's branch of the high resolution; the sensor driver's register set for every mode; the sync signal of every mode;
  3. sizes: the live view resolution manager's, the recorder's and the codec's getters for every size, the encoder's parameters, the codec's
     macroblocks, the bitrate;
  4. playback: what the two functions make of a clip's size, and the latch's bit they leave for what is asked next;
  5. image map 0x12: the camera's own code builds its objects from the official constants, and once more from 3K's constants (written here, put
     into the official code); the build's stub at the start of the live view must turn the first into the second and back, and nothing else;
  6. Resize's list of sizes for stills and the 2160p screens are the official ones.

    python3 tools/movie3k/check.py 1.20|1.21 OFFICIAL_RTOS BUILT_RTOS
"""
import itertools
import struct
import sys
from unicorn import Uc, UcError, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE
from unicorn.arm_const import *

if len(sys.argv) != 4 or sys.argv[1] not in ('1.20', '1.21'): sys.exit(__doc__)
REL = sys.argv[1]
X = lambda a120, a121: a121 if REL == '1.21' else a120
BASE, SCR, STK, STOP, HEAP = 0x53000000, 0x60000000, 0x70010000, 0x7000f000, 0x68000000
LATCH, MOVIE_BYTE = 0x55839045, 0x550832a8 + 0x775
R = [UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3, UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6, UC_ARM_REG_R7, UC_ARM_REG_R8, UC_ARM_REG_R9, UC_ARM_REG_R10, UC_ARM_REG_R11, UC_ARM_REG_R12]
official, built = open(sys.argv[2], 'rb').read(), open(sys.argv[3], 'rb').read()
u32 = lambda d, a: struct.unpack_from('<I', d, a - BASE)[0]


class Emu:
    def __init__(self, img):
        self.img = img; self.uc = uc = Uc(UC_ARCH_ARM, UC_MODE_ARM)
        uc.mem_map(BASE, 0x4000000); uc.mem_write(BASE, img)
        uc.mem_map(SCR, 0x100000); uc.mem_map(0x70000000, 0x20000); uc.mem_map(HEAP, 0x400000)
        uc.reg_write(UC_ARM_REG_C1_C0_2, 0xf << 20); uc.reg_write(UC_ARM_REG_FPEXC, 0x40000000)
        self.at = {}
        uc.hook_add(UC_HOOK_CODE, self._code)

    def _code(self, uc, a, size, _):
        if a in self.stops: self.stopped = a; uc.emu_stop(); return
        f = self.at.get(a)
        if f: f(self)

    def ret(self, a, value=0):                                   # the function at a answers value
        def f(e): e.uc.reg_write(R[0], value(e) if callable(value) else value); e.uc.reg_write(UC_ARM_REG_PC, e.uc.reg_read(UC_ARM_REG_LR))
        self.at[a] = f

    def r(self, i): return self.uc.reg_read(R[i])
    def rd(self, a, f): v = struct.unpack('<' + f, self.uc.mem_read(a, struct.calcsize('<' + f))); return v[0] if len(v) == 1 else v
    def wr(self, a, f, *v): self.uc.mem_write(a, struct.pack('<' + f, *v))

    def run(self, at, regs=None, stops=(), cpsr=0x1d3, count=20000000):
        uc = self.uc; self.stops = {STOP, *stops}; self.stopped = None
        for i, r in enumerate(R): uc.reg_write(r, 0x0bad0000 + i)
        uc.reg_write(UC_ARM_REG_SP, STK); uc.reg_write(UC_ARM_REG_FP, STK + 0x4000); uc.reg_write(UC_ARM_REG_LR, STOP); uc.reg_write(UC_ARM_REG_CPSR, cpsr)
        for i, v in (regs or {}).items(): uc.reg_write(R[i], v)
        uc.emu_start(at, 0, count=count)
        assert self.stopped is not None, f'{at:#x} did not end'
        return self.r(0)


def bl_target(img, a):
    w = u32(img, a); assert w >> 24 == 0xeb, hex(a)
    return a + 8 + 4 * ((w & 0xffffff) - ((w & 0x800000) << 1))


off, bld = Emu(official), Emu(built)
STATES = (0, 1, 0x3f, 0x41)
checked = 0


def same(what, f, want3k=None):
    """f(emulator) in every state of the latch: the official answer, or want3k (a function of it) in 3K."""
    global checked
    o = f(off)
    for state in STATES:
        bld.uc.mem_write(LATCH, bytes([state]))
        got = f(bld); want = want3k(o) if state == 0x41 and want3k else o
        assert got == want, (what, hex(state), got, want)
        assert bld.uc.mem_read(LATCH, 1)[0] == state, what
        checked += 1


# ---- 1
PITCH = X((0x538a9f20, 0x538a9ff0), (0x538aabc8, 0x538aac98))
for e in (off, bld):
    for f in PITCH: e.ret(bl_target(official, f + 0x70), 100)
    e.ret(bl_target(official, PITCH[0] + 0xbc), 0)
for f, m in itertools.product(PITCH, range(0x14)): same(f'pitch {f:#x} map {m:#x}', lambda e: e.run(f, {0: SCR, 1: m}), (lambda o: 200) if m == 0x12 else None)
VSKIP, DRIVE = X((0x53882fbc, 0x538821fc), (0x53883c64, 0x53882ea4))
for t in range(9, 0x24):
    for e in (off, bld):
        for a in range(VSKIP + 0xf0, VSKIP + 0x160, 4):
            if u32(official, a) == 0xe1a0c00d: break
            if u32(official, a) >> 24 == 0xeb: e.ret(bl_target(official, a), 0)
        e.ret(DRIVE, t)
    same(f'vertical skip {t:#x}', lambda e: e.run(VSKIP, {0: SCR, 1: 0}), (lambda o: 2) if t == 0xb else None)

# ---- 2
CIS, CIS_END = X((0x53883738, 0x53883778), (0x538843e0, 0x53884420))
def cis(e):
    a, b, c = SCR, SCR + 0x1000, SCR + 0x3000
    e.uc.mem_write(a, b'\xaa' * 0x40); e.wr(b + 0x990, 'Q', 0); e.uc.mem_write(c, b'\0' * 0x20); e.wr(c + 0xc, 'H', 1)
    e.run(CIS, {4: a, 5: b, 6: c}, [CIS_END])
    return bytes(e.uc.mem_read(a, 0x40)), e.rd(b + 0x990, 'H')
def cis3k(o): m = bytearray(o[0]); assert (m[0], m[0x1b], m[0x20], m[0x24]) == (6, 1, 1, 1); m[0], m[0x20], m[0x24] = 5, 0, 0; return bytes(m), o[1]
same('UpdateCisMode', cis, cis3k)
SETMODE, FLUSH, REG1 = X((0x5397aa38, 0x5397ae84, 0x5397c5bc), (0x5397c000, 0x5397c44c, 0x5397db84))
def setmode(mode):
    def f(e):
        o = SCR + 0x8000; e.uc.mem_write(o, b'\xff' * 0x1000); e.run(SETMODE, {0: o, 1: mode}, [FLUSH + 4]); return bytes(e.uc.mem_read(o, 0x1000))
    return f
for m in (0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 11): same(f'sensor registers, mode {m}', setmode(m))
six = setmode(6)(off); five = setmode(5)(bld)
regs = {0xc8: 0x96, 0xca: 0, 0xd8: 0xec, 0xda: 1}                # 0x5a, 0x5b, 0x62, 0x63: all in which mode 5's base differs from mode 6's
assert {i for i in range(0, 0x1000, 2) if six[i:i + 2] != five[i:i + 2]} <= set(regs) and all(struct.unpack_from('<H', five, i)[0] == v for i, v in regs.items())
bld.run(u32(built, X(0x5397b6c8, 0x5397cc90)), stops=[REG1]); assert bld.r(3) == 5
SYNC = X(0x53973890, 0x53974e58)
for m in (0, 6, 10, 11): same(f'sync signal, mode {m}', lambda e: e.run(SYNC, {0: SCR, 1: m}))
assert bld.run(SYNC, {0: SCR, 1: 5}) == 0x1f
print('1, 2. pitch, skip, UpdateCisMode, sensor modes, sync signal')

# ---- 3
d3 = 0xca8
W1 = X(0x538997c4, 0x5389a46c)
getters = [('width 1', W1, 3072), ('width 2', W1 + 0x40, 3072), ('codec width', X(0x53898f60, 0x53899c08), 3072), ('Y', X(0x53898fa0, 0x53899c48), 0x510000), ('UV', X(0x53898fe4, 0x53899c8c), 0x288000),
           ('picture', X(0x538998cc, 0x5389a574), 0x798000)]
for (name, f, v), size in itertools.product(getters, range(6)): same(f'{name} {size}', lambda e: e.run(f, {2: size}), (lambda o: v) if size == 3 else None)
for r1, size in itertools.product((0, 1), range(6)): same(f'height {r1} {size}', lambda e: e.run(X(0x53899844, 0x5389a4ec), {1: r1, 2: size}), (lambda o: 1728) if size == 3 else None)
assert 3072 * 1728 == 0x510000 and 0x510000 + 0x288000 == 0x798000
for f, v in ((X(0x538b2db0, 0x538b3a58), 3072), (X(0x538b2dd8, 0x538b3a80), 1728)):
    for b in range(8):
        for e in (off, bld): e.wr(SCR + 0x9009, 'B', b)
        same(f'movie size {b}', lambda e: e.run(f, {0: SCR + 0x9000}), (lambda o: v) if b == 1 else None)
INIT, INIT_END = X((0x5389959c, 0x53899140), (0x5389a244, 0x53899de8))
def init(e): e.uc.mem_write(STK + 0x4000 - 0x480, b'\0' * 0x40); e.run(INIT, {}, [INIT_END]); return e.rd(STK + 0x4000 - 0x470, '5I') + (e.r(3),)
same('encoder parameters', init, lambda o: (3072, 0x510000, 0x288000) + o[3:])
ORIG, SMALL, ALLOC = 0x530fb774, 0x530fbea4, 0x530f0794
assert u32(official, 0x530fb404) == ORIG
def blocks(e):                                                   # size 0x0d's entry: the codec's code for the size (+ 0x388: 0x13 its own 3840x2160, 0xf any other) and, for 0xf, the macroblocks (+ 0x398, + 0x39a)
    e.uc.mem_write(SCR + 0xa380, b'\0' * 0x20)
    e.wr(0x55001480, 'I', 0); e.wr(0x55076600, 'I', SCR + 0xa000); e.wr(STK + 0x4000 - 0x30, 'I', 0); e.run(u32(e.img, 0x530fb404), {}, [0x530fc114]); return (e.rd(SCR + 0xa388, 'H'),) + e.rd(SCR + 0xa398, 'HH')
assert blocks(off) == (0x13, 0, 0)
same('macroblocks', blocks, lambda o: (0xf, 192, 108))
def alloc(e): e.run(ALLOC, {}, [ALLOC + 4]); return e.r(3)
same('macroblock count', alloc, lambda o: 192 * 108)
assert alloc(off) == 240 * 135
RATE = X(0x538b47d4, 0x538b547c)
for size, fps in itertools.product(range(5), (24, 30, 60)): same(f'bitrate {size} {fps}', lambda e: e.run(RATE, {0: SCR, 1: size, 2: fps}), (lambda o: o * 40 // 75) if size == 0 else None)
bld.uc.mem_write(LATCH, b'\x41'); assert [bld.run(RATE, {0: SCR, 1: 0, 2: f}) for f in (30, 24)] == [40000, 32000]
print('3. the sizes recorded, the encoder, the bitrate')

# ---- 4
CHK = X((0x536e7c14, 0x536e7cb4), (0x536e85bc, 0x536e865c))
for e in (off, bld):
    e.ret(bl_target(official, CHK[0] + 0x94), lambda e: e.r(0)); e.ret(bl_target(official, CHK[1] + 0x8c), lambda e: e.r(0))
for f, size, state in itertools.product(CHK, ((3840, 2160), (3072, 1728), (1920, 1080), (1280, 720), (3072, 2160), (3840, 1728), (640, 480)), (0, 1, 0x3f, 0x40, 0x41, 0x7f)):
    as_official = (3840, 2160) if size == (3072, 1728) else size
    bld.uc.mem_write(LATCH, bytes([state]))
    assert bld.run(f, {0: size[0], 1: size[1]}) == off.run(f, {0: as_official[0], 1: as_official[1]}), (hex(f), size, state)
    want = state | 0x40 if size == (3072, 1728) else state & ~0x40 if size == (3840, 2160) else state
    assert bld.uc.mem_read(LATCH, 1)[0] == want, (size, hex(state)); checked += 1
    if size in ((3840, 2160), (3072, 1728)): assert (bld.run(getters[5][1], {2: 3}), blocks(bld), alloc(bld)) == ((0x798000, (0xf, 192, 108), 20736) if size[0] == 3072 else (0xbf4000, (0x13, 0, 0), 32400))
print('4. playback: 3072x1728 and 3840x2160, each with its own buffers')

# ---- 5
M_INIT, M_FILL, M_VTABLE = X((0x538a9140, 0x538aa110, 0x540062c8), (0x538a9de8, 0x538aadb8, 0x54007aa8))
SETTING, LVP = SCR + 0x20000, SCR + 0x30000
sh = X(-d3, 0)
CONSTANTS = {0x538a9f98: 0xe30086d0, 0x538aa078: 0xe300cc40, 0x538aa080: 0xe300cc00, 0x538aa5c4: 0xe3a0c018, 0x538aa5d4: 0xe3a0c000, 0x538aa5dc: 0xe3001c36, 0x538aa5ec: 0xe3a0c0a2, 0x538aa5f8: 0xe3005c40,
             0x538aa5fc: 0xe300c15d, 0x538aa604: 0xe3a00002, 0x538aa614: 0xe300c6e0, 0x538aa574: 0xe3a0505e, 0x538aa5b0: 0xe1c231b6, 0x538aa5cc: 0xe3a0505e, 0x538aa9e8: 0xe3a05018, 0x538aaa1c: 0xe3a0100a,
             0x538aaa2c: 0xe3a0105e, 0x538aaa04: 0xe30056d0, 0x538aaa14: 0xe3a05078, 0x538ab9b8: 0xe3a01e66, 0x538aaa44: 0xe300e5c0, 0x538aaae8: 0xe3005640, 0x538aab20: 0xe300e640}
def maps(three):
    """The camera's own set-up of the image maps on the official code, with 3K's constants or without."""
    img = bytearray(official)
    if three:
        for a, v in CONSTANTS.items(): struct.pack_into('<I', img, a + sh - BASE, v)
    e = Emu(bytes(img))
    def tile(e): e.wr(e.r(4) + e.r(1), 'H', 1536); e.uc.reg_write(R[6], 12); e.uc.reg_write(UC_ARM_REG_PC, 0x538aa570 + sh + 4)
    def grid(e): e.wr(e.r(10) + 0x14, 'H', 128); e.wr(e.r(10) + 0x18, 'H', 20); e.uc.reg_write(UC_ARM_REG_PC, 0x538aaa48 + sh + 8)
    def line(e): e.uc.reg_write(R[3], 1632 if e.rd(e.r(11) - 0x48, 'I') == 0x12 else 2400); e.uc.reg_write(UC_ARM_REG_PC, 0x538ab83c + sh + 4)
    if three: e.at.update({0x538aa570 + sh: tile, 0x538aaa48 + sh: grid, 0x538ab83c + sh: line})
    e.heap = HEAP; e.news = []
    def new(e): n = e.r(0); a = e.heap; e.heap += (n + 31) & ~15; e.news.append(a); return a
    e.ret(X(0x539084bc, 0x53909154), new)
    at = next(a for a in (0x530680d0, 0x530680d8, 0x530680e0) if u32(official, a + 0x10) == 0xef000006)     # a semaphore made: the kernel is not here
    e.ret(at, 1)
    for o in (0xb88, 0x9c4, 0x9dc, 0x9f0, 0xa04, 0xa18, 0xa2c): e.ret(bl_target(official, M_FILL + o), 1)     # the sync signals' own table
    e.wr(SETTING, 'I', M_VTABLE)
    e.run(M_INIT, {0: SETTING})
    return bytes(e.uc.mem_read(SETTING, 0x4000)), bytes(e.uc.mem_read(HEAP, 0x400000)), e.news
uhd, threeK = maps(False), maps(True)
assert uhd[2] == threeK[2] and uhd[:2] != threeK[:2]
differ = sum(a[i:i + 2] != b[i:i + 2] for a, b in zip(uhd[:2], threeK[:2]) for i in range(0, len(a), 2))
CALL, START = X((0x53652148, 0x5365b9a8), (0x53652a88, 0x5365c2e8))
bld.uc.mem_write(SETTING, uhd[0]); bld.uc.mem_write(HEAP, uhd[1]); bld.wr(LVP + 0x3a4, 'I', SETTING)
def started(byte):
    bld.wr(MOVIE_BYTE, 'B', byte); regs = {i: 0x1000 + i for i in range(1, 11)}; regs[0] = LVP
    bld.run(CALL, regs, [START]); assert bld.uc.reg_read(UC_ARM_REG_LR) == CALL + 4 and bld.uc.reg_read(UC_ARM_REG_SP) == STK and all(bld.r(i) == v for i, v in regs.items())
    return bytes(bld.uc.mem_read(SETTING, 0x4000)), bytes(bld.uc.mem_read(HEAP, 0x400000))
for byte in (0, 2, 4, 4, 5, 2, 3, 4, 0, 4, 1, 6, 2): assert started(byte) == (threeK[:2] if byte & 4 else uhd[:2]), byte
bld.wr(SETTING, 'I', M_VTABLE + 4); started(4); assert bld.uc.mem_read(SETTING + 4, 0x3ffc) == uhd[0][4:]     # another object: left alone
bld.wr(LVP + 0x3a4, 'I', 0); started(4)
print(f'5. image map 0x12: {differ} halfwords, 3K and back; every other map and object the same')

# ---- 6
for a, n in X(((0x53de99a8, 8), (0x53fd8bd8, 4), (0x54079510, 8), (0x54079588, 8)), ((0x53deb040, 8), (0x53fda360, 4), (0x5407ad00, 8), (0x5407ad78, 8))): assert built[a - BASE:a - BASE + n] == official[a - BASE:a - BASE + n]
print(f'6. the stills\' size lists and the 2160p screens as official\nok ({checked} comparisons), GR IV {REL}')
