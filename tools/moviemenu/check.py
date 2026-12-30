# SPDX-License-Identifier: GPL-2.0-only
"""Emulator check of the two movie-menu options, GR IV 1.20 and 1.21: 4K movies (build option movie4k,
core/src/fw/gr4v120/aspect/movie4k.ts) and the shake reduction for movies by sensor shift (movieSr, moviesr.ts).
Both releases' addresses are written here: [1.20, 1.21].

NOT part of the program. Runs the firmware's own functions in Unicorn, on a build without the options and on a
build with them (the calls they make out replaced by recorders):

  A. the image: below the official end the two builds differ only at the places the two files name;
  B. the state for the shake reduction unit (0x537BB254), still / movie, both settings, the Sensor Shift bit, Movie
     SR in effect, the margin of the live view (and the composition adjustment holding the sensor, when Sensor Shift
     is in the build): a still as without the options; a movie reports field 0x13 for "Sensor Shift", and for Movie
     SR on while the live view has no margin, and field 0x14 as before;
  C. the margin (0x5365C850 at set-up, 0x5365AB38 while the live view runs): as without the options but for a
     movie live view, where it is Movie SR as the camera side has it at set-up, kept until the next set-up; 1 before
     any set-up; every register but r3 as without the options; the state built again when a set-up changes it;
  D. the unit's property handler: 0xFA builds the state as 0xF9 does, every other property goes where it went;
  E. Movie SR's list: three rows, their icons and texts, set (the bit, the camera's setter, the state sent),
     current; the icon of the setting on the menu line and on the screen;
  F. 4K: the setting taken where the live view is started; the switch, the sensor's drive mode and the size recorded follow it, for 60p / 30p / 24p, whatever the setting becomes afterwards;
  G. the Frame Rate record's set (the list's OK: 60p clears 4K, then the camera's own code; the camera's two functions that set a
     row before OK do not), the Resolution list (4K at 60p sets
     30p), the menu line and the two submenu lines;
  H. what the unit gets: the state builder, the still / movie field (0x537BB360), the field setter and the two
     functions that copy the state into a message (the explicit send 0x537B64E8, the periodic one 0x537B74A0, with
     the real copy function), for still SR on / off, Movie SR Off / Sensor Shift / Electronic (also with the bit
     left set, as an Fn button leaves it), both directions of the change of still / movie and several orders of the
     properties and the sends; each packet's bytes against the same build with its copies left as they are: the
     same bytes unless a change of still / movie would reach the unit with 0x13 = 1 on both sides; then that packet
     and the next HOLD - 1 say 0x13 = 0, every other byte the same; never a change of still / movie with 0x13 = 1 on
     both sides.

With the movie AF in both builds (`af`; videoaf.ts) Movie SR has no Electronic: B a movie reports field 0x13 for "Sensor Shift"
and for Movie SR on, whatever the margin; C no movie live view has the margin, and the first set-up builds the state; E two rows
(Off, Sensor Shift), both leave Movie SR off, Movie SR on shows as Sensor Shift in the list and in the icons; A the places of the
4K phase data (movie4kaf.ts, checked by tools/movie4kaf/check.py) differ as well; F a live view started with 4K takes the latch 0x3F.

With 3K in the second build (`3k`; movie3k.ts, whose own places are checked by tools/movie3k/check.py) the Resolution list is FHD / 3K / 4K, or
FHD / 3K with `no4k`: F goes through the start of the live view from StartLiveView's call on, so that image map 0x12 is made the one or the other
first, and the latch is 0x41 for 3K; G knows both bits. On 1.21 also:

  I. what makes a changed setting count: the menu's screens stop the live view when they open and the shooting screen starts it (the camera's
     ApplyLiveViewProperty on the state its own constructors give each), and the start reaches the call where the setting is taken.

    python3 check.py 1.20|1.21 BUILT-WITHOUT-RTOS BUILT-WITH-RTOS [shift] [af] [3k] [no4k]
    (shift: Sensor Shift is in both builds; af: the movie AF is in both builds)
"""
import itertools
import random
import struct
import sys
from unicorn import Uc, UcError, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE, UC_HOOK_MEM_UNMAPPED
from unicorn.arm_const import *

release, without_path, with_path = sys.argv[1:4]
with_shift = 'shift' in sys.argv[4:]
with_af = 'af' in sys.argv[4:]
with_3k = '3k' in sys.argv[4:]
with_4k = 'no4k' not in sys.argv[4:]
HIGH = (4 if with_3k else 0) | (2 if with_4k else 0)
def choice(byte):
    """The resolution a value of the settings' byte means (3K counts when both bits are there)."""
    return '3K' if with_3k and byte & 4 else '4K' if with_4k and byte & 2 else 'FHD'
if release not in ('1.20', '1.21'): sys.exit('release: 1.20 or 1.21')
B = lambda a120, a121: a121 if release == '1.21' else a120
BASE = 0x53000000
OFFICIAL_END = BASE + B(0x140b600, 0x140ce00)
DATA_SRC = B(0x543b3100, 0x543b4900)
plain = open(without_path, 'rb').read(); img = open(with_path, 'rb').read()
u32 = lambda d, a: struct.unpack_from('<I', d, a - BASE)[0]

S = 0x550832a8
MOVIE_BYTE, FRAME_RATE, SR_KEPT, SR_LIVE = S + 0x775, S + 0x772, S + 0x77f, S + 0x12c3
LATCH, SENT, SHIFT_STATE, HOLD = 0x55839044, 0x55839046, 0x55839048, 3
SR_HOLDER = B(0x550b9b20, 0x550b9b28)
SR_STATE, SR_SETTER, SR_STATE_MOVIE = B(0x537bb254, 0x537bbf6c), B(0x537b986c, 0x537ba584), B(0x537bb2d8, 0x537bbff0)
MODE_FIELD, FIELD_TABLE, COPY = B(0x537bb360, 0x537bc078), 0x5501a858, 0x53157380
COPY_SENT_FN, COPY_PERIODIC_FN, COPY_SENT, COPY_PERIODIC = B(0x537b64e8, 0x537b7200), B(0x537b74a0, 0x537b81b8), B(0x537b656c, 0x537b7284), B(0x537b7520, 0x537b8238)
PROPS, GET_MODE, GET_STILL_SR, GET_MOVIE_SR, GET_RATE = B(0x53750008, 0x53750a58), B(0x5377cab8, 0x5377d748), B(0x5377db08, 0x5377e798), B(0x5377db4c, 0x5377e7dc), B(0x5377da3c, 0x5377e6cc)
MARGIN_SETUP_FN, MARGIN_SETUP_END, MARGIN_UPDATE_FN, MARGIN_UPDATE_END = B(0x5365c850, 0x5365d190), B(0x5365c8a0, 0x5365d1e0), B(0x5365ab38, 0x5365b478), B(0x5365ab98, 0x5365b4d8)
MARGIN_SETUP, MARGIN_UPDATE = B(0x5365c87c, 0x5365d1bc), B(0x5365ab70, 0x5365b4b0)
PROP_HANDLER, SR_PROPERTY = B(0x536af4bc, 0x536afdfc), B(0x536af4dc, 0x536afe1c)
PROP_TARGETS = {B(0x537bb254, 0x537bbf6c): 'state', B(0x537bb32c, 0x537bc044): 'c044', B(0x537bb360, 0x537bc078): 'c078', B(0x537bb7f4, 0x537bc50c): 'c50c', B(0x536ade88, 0x536ae7c8): 'e7c8'}
ICON_OF, LINE_ICON_CALL, SCREEN_ICON_TAIL = B(0x53390e18, 0x533916c8), B(0x531b2c78, 0x531b305c), B(0x533a6aec, 0x533a739c)
MOVIE_SR_SET, APP_GET, SETTINGS_GET, RESOURCES_GET = B(0x533337ac, 0x53333ffc), B(0x532406a4, 0x53240cac), B(0x53240c38, 0x53241240), B(0x53240f98, 0x532415a0)
LIST_SET_ITEM, LIST_TEXT_ROW, LIST_AFTER_SET = B(0x5359e1bc, 0x5359eae4), B(0x5359e0ac, 0x5359e9d4), B(0x531daa64, 0x531db06c)
SELECT_LOW, SELECT_HIGH = B(0x531d825c, 0x531d8864), B(0x531d826c, 0x531d8874)
SWITCH, DRIVE_MODE, MOVIE_SIZE = B(0x538ad500, 0x538ae1a8), B(0x536568d4, 0x53657214), B(0x538b376c, 0x538b4414)
START_SIZE_CALL, LATCH_4K = B(0x5365ba0c, 0x5365c34c), 0x55839045
DM_STUBS = [(B(0x53891e48, 0x53892af0), 0x5e000800), (B(0x53891f18, 0x53892bc0), 0), (B(0x538f83f4, 0x538f908c), 1), (B(0x538f83d8, 0x538f9070), 0), (B(0x539154f8, 0x53916230), 0), (B(0x538ade68, 0x538aeb10), 0x5e000900)]
FR_SET, FR_SET_CLOSE, FR_SET_KEPT, FRAME_RATE_SET, FRAME_RATE_TEXT = B(0x531d4d08, 0x531d5310), B(0x531dc390, 0x531dc998), B(0x531d4d38, 0x531d5340), B(0x53332cb0, 0x53333500), B(0x5338f348, 0x5338fbf8)
LINE_VALUE_TEXT, TOP_SET_TITLE, SUBMENU_LINE_TEXT = B(0x5359d740, 0x5359e068), B(0x5359d48c, 0x5359ddb4), B(0x535a64b4, 0x535a6ddc)
MOVIE_MENU, FRAME_RATE_LINE_DRAW = B(0x53dc7bd0, 0x53dc9238), B(0x531b2a0c, 0x531b2df0)
T = dict(title=1044, resolution=1045, fhd=1046, uhd=1047, uhd30=1048, uhd24=1049, sensor=1050, electronic=1051, off=2, hd3=1052, hd3x30=1053, hd3x24=1054)
ICON_OFF, ICON_ON, ICON_E = 467, 469, 740
FR_MENU_ID, RES_LIST_ID, FR_LIST_ID = 0x020001e0, 0x020001e1, 0x020000a0
STOP, SCR, STK = 0x5f000000, 0x5e000000, 0x5e800000
REGS = [UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3, UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6, UC_ARM_REG_R7, UC_ARM_REG_R8, UC_ARM_REG_R9, UC_ARM_REG_R10, UC_ARM_REG_R11, UC_ARM_REG_R12]


def mov16(d, low, high):
    imm = lambda w: ((w >> 4) & 0xf000) | (w & 0xfff)
    return imm(u32(d, low)) | (imm(u32(d, high)) << 16)


def target(d, at):
    w = u32(d, at); off = w & 0xffffff; off -= 0x1000000 if off & 0x800000 else 0
    assert (w >> 25) & 7 == 5, hex(w)
    return at + 8 + off * 4


class Emu:
    def __init__(self, d):
        self.mu = mu = Uc(UC_ARCH_ARM, UC_MODE_ARM)
        mu.mem_map(BASE, 0x0b000000); mu.mem_write(BASE, d)
        mu.mem_write(0x55000000, d[DATA_SRC - BASE:DATA_SRC - BASE + 0x58500])
        mu.mem_map(SCR, 0x01000000); mu.mem_map(STOP, 0x1000)
        self.stubs = {}; self.log = []; self.stops = {STOP}; self.stopped = None
        mu.reg_write(UC_ARM_REG_C1_C0_2, mu.reg_read(UC_ARM_REG_C1_C0_2) | (0xf << 20)); mu.reg_write(UC_ARM_REG_FPEXC, 0x40000000)   # the copy function uses NEON
        mu.hook_add(UC_HOOK_CODE, self._code)
        mu.hook_add(UC_HOOK_MEM_UNMAPPED, lambda uc, access, addr, size, value, ud: self.log.append(('BAD', hex(addr), hex(uc.reg_read(UC_ARM_REG_PC)))) or False)

    def _code(self, mu, addr, size, _):
        if addr in self.stops: self.stopped = addr; mu.emu_stop(); return
        f = self.stubs.get(addr)
        if f is None: return
        v = f(self)
        if v is not None: mu.reg_write(UC_ARM_REG_R0, v & 0xffffffff)
        mu.reg_write(UC_ARM_REG_PC, mu.reg_read(UC_ARM_REG_LR))

    def r(self, i): return self.mu.reg_read(REGS[i])
    def w32(self, a, v): self.mu.mem_write(a, struct.pack('<I', v & 0xffffffff))
    def r8(self, a): return self.mu.mem_read(a, 1)[0]
    def r32(self, a): return struct.unpack('<I', self.mu.mem_read(a, 4))[0]
    def w8(self, a, v): self.mu.mem_write(a, bytes([v & 0xff]))

    def call(self, at, args=(), regs=None, stops=(), lr=STOP):
        mu = self.mu; self.log = []; self.stopped = None; self.stops = {STOP} | set(stops)
        for i, v in enumerate(REGS): mu.reg_write(v, 0x0bad0000 + i)
        for i, v in enumerate(args): mu.reg_write(REGS[i], v)
        for i, v in (regs or {}).items(): mu.reg_write(REGS[i], v)
        mu.reg_write(UC_ARM_REG_SP, STK); mu.reg_write(UC_ARM_REG_LR, lr); mu.reg_write(UC_ARM_REG_CPSR, 0x1d3)
        self.before = [self.r(i) for i in range(13)]
        try: mu.emu_start(at, 0, count=300000)
        except UcError as e: self.log.append(('ERR', str(e), hex(mu.reg_read(UC_ARM_REG_PC))))
        assert not [l for l in self.log if l[0] in ('BAD', 'ERR')], (hex(at), self.log)
        return self.r(0)

    def kept(self, which=(4, 5, 6, 7, 8, 9, 10, 11)):
        return self.mu.reg_read(UC_ARM_REG_SP) == STK and all(self.r(i) == self.before[i] for i in which)


# ---- A: the image
select = mov16(img, SELECT_LOW, SELECT_HIGH); select_plain = mov16(plain, SELECT_LOW, SELECT_HIGH)
sr_record = select + 62 * 0x4c
named = {SR_STATE_MOVIE, SR_PROPERTY, MARGIN_SETUP, MARGIN_UPDATE, LINE_ICON_CALL, SCREEN_ICON_TAIL, SWITCH, START_SIZE_CALL, COPY_SENT, COPY_PERIODIC}
if sr_record < OFFICIAL_END: named |= {sr_record + o for o in (0x0c, 0x14, 0x24, 0x2c)}
named |= {MOVIE_MENU + 0x8c + 12 * 8, MOVIE_MENU + 0x1bc + 12 * 4}
# with the movie AF: the 4K phase data's places (movie4kaf.ts, and movie4k.ts's recipe row), the heap's start and the zero fill's end
if with_af and with_4k: named |= {B(0x53650080, 0x536509c0), B(0x53a868f0, 0x53a87eb8), B(0x53621f6c, 0x536228ac), B(0x53664f28, 0x53665868), B(0x5365d660, 0x5365dfa0),
                      B(0x5365ea54, 0x5365f394), B(0x53668118, 0x53668a58), B(0x53ad3684, 0x53ad4c4c), 0x53000460}
LV_START_CALL, LV_START = B(0x53652148, 0x53652a88), B(0x5365b9a8, 0x5365c2e8)
if with_3k: named |= {LV_START_CALL, *B(
    (0x5397aa70, 0x5397ae84, 0x5397b6c8, 0x539738c0, 0x5388373c, 0x53883758, 0x538a9f84, 0x538aa054, 0x53882ff4, 0x538b2db0, 0x538b2dd8, 0x538997e0, 0x53899820,
     0x5389986c, 0x53899890, 0x538998e8, 0x53898f7c, 0x53898fbc, 0x53899000, 0x5389959c, 0x530fb404, 0x530f0794, 0x538b488c, 0x536e7c14, 0x536e7cb4),
    (0x5397c038, 0x5397c44c, 0x5397cc90, 0x53974e88, 0x538843e4, 0x53884400, 0x538aac2c, 0x538aacfc, 0x53883c9c, 0x538b3a58, 0x538b3a80, 0x5389a488, 0x5389a4c8,
     0x5389a514, 0x5389a538, 0x5389a590, 0x53899c24, 0x53899c64, 0x53899ca8, 0x5389a244, 0x530fb404, 0x530f0794, 0x538b5534, 0x536e85bc, 0x536e865c))}
if with_3k and not (with_af and with_4k): named.add(B(0x53650080, 0x536509c0))
# may differ: the menus' shared places (the controller factory, the two "current menu" functions, the end of the official
# list records), which another addition's menu changes as well; Movie SR's record in the official table when the table is copied later
shared = {B(0x531871bc, 0x531871bc), B(0x531d7860, 0x531d7e68), B(0x531e361c, 0x531e3c24), B(0x531d87a0, 0x531d8da8)} | {B(0x53dcd470, 0x53dceb08) + 62 * 0x4c + o for o in (0x0c, 0x14, 0x24, 0x2c)}
other = []
for at in range(BASE, OFFICIAL_END, 4):
    a, b = u32(plain, at), u32(img, at)
    if a == b or at in named or at in shared: continue
    if a >= OFFICIAL_END and b >= OFFICIAL_END and a < 0x55000000 and b < 0x55000000: continue
    if (a & 0x0fb00000) == 0x03000000 and (b & 0x0fb00000) == 0x03000000 and (a & 0xf000) == (b & 0xf000): continue
    if (a >> 24) in (0xea, 0xeb) and (b >> 24) == (a >> 24) and target(plain, at) >= OFFICIAL_END and target(img, at) >= OFFICIAL_END: continue
    if (a >> 24) == 0xe2 and (b >> 24) == 0xe2 and (a ^ b) < 0x100: continue                  # a count: records of a table copied with one more
    other.append(at)
assert not other, 'unexpected differences below the official end: ' + ' '.join(hex(x) for x in other[:12])
assert all(u32(plain, at) != u32(img, at) for at in named), [hex(a) for a in named if u32(plain, a) == u32(img, a)]
print(f'A. image: {len(named)} named places differ from the build without the options; the rest below the official end is the same, a shared place of the menus or an address of the appended area')

rng = random.Random(5)
P = SCR + 0x100


def machine(d):
    e = Emu(d)
    e.w32(P + 4, 0x1234); e.w32(SR_HOLDER + 4, SCR + 0x2000); e.w32(SCR + 0x2000 + 0x60, SCR + 0x3000)
    return e


# ---- B: the state for the unit
def state(e, mode, still, movie, bit, live, held, latch=0):
    e.w8(MOVIE_BYTE, bit); e.w8(SR_LIVE, live); e.w8(LATCH, latch)
    st = bytearray(0x2c); st[6] = 0xA5 if held else 0; e.mu.mem_write(SHIFT_STATE, bytes(st))
    e.stubs.update({PROPS: lambda e: P, GET_MODE: lambda e: mode, GET_STILL_SR: lambda e: still, GET_MOVIE_SR: lambda e: movie})
    calls = []
    e.stubs[SR_SETTER] = lambda e: calls.append((e.r(1), e.r(2))) or None
    e.call(SR_STATE, [SCR + 0x1000])
    assert e.kept(), 'registers'
    return calls


ep, ew = machine(plain), machine(img); n = 0
for mode, still, movie, bit, live, held, latch in itertools.product((0, 1), (0, 1), (0, 1, 7), (0, 1, 2, 3, 0xff), (0, 1), (0, 1) if with_shift else (0,), (0, 1)):
    got = state(ew, mode, still, movie, bit, live, held, latch)
    if mode == 0: assert got == state(ep, mode, still, movie, bit, live, held), ('still', got)
    else:
        # Movie SR as the camera side has it, whatever the settings' byte says: off, Sensor Shift; on, a live view without the margin
        mech = 0 if held else ((1 if with_af else latch) if movie else bit & 1)
        assert got == [(0x13, mech), (0x14, 1 if movie else 0)], (mode, still, movie, bit, live, held, latch, got)
        assert state(ep, mode, still, movie, bit, live, held) == [(0x13, 0), (0x14, 1 if movie else 0)]
    n += 1
print(f'B. the state for the unit: {n} combinations; a movie reports the sensor shift for "Sensor Shift" and for Movie SR on' + ('' if with_af else ' while the live view has no margin') + (', not while the composition adjustment holds the sensor' if with_shift else ''))


# ---- C: the margin
def margin(e, fn, end, flags, f97a4, msr):
    obj = SCR + 0x20000
    e.mu.mem_write(obj, b'\0' * 0xa000); e.w32(obj + 0x6c, flags); e.w8(obj + 0x97a4, f97a4); e.w32(obj + 0x3bc, SCR + 0x500); e.w32(obj + 0x3a4, SCR + 0x600)
    e.stubs[GET_MOVIE_SR] = lambda e: msr
    e.w8(obj + 0x874c, 0x77); built = []
    e.stubs[SR_STATE] = lambda e: built.append(e.r(0)) or None
    e.call(fn, [obj], stops=[end])
    del e.stubs[SR_STATE]
    assert e.stopped == end
    e.built = built
    return e.r8(obj + 0x874c), [e.r(i) for i in (0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12)], e.mu.reg_read(UC_ARM_REG_SP)


n = 0
for flags, f97a4, msr in itertools.product((0, 1, 2, 3), (0, 1), (0, 1, 5)):
    ew.w8(LATCH, 0)
    official = lambda fn, end, m=msr: margin(ep, fn, end, flags, f97a4, m)
    on_path = not (flags & 2) and ((flags & 1) or f97a4)
    # before any set-up: as without the options
    assert margin(ew, MARGIN_UPDATE_FN, MARGIN_UPDATE_END, flags, f97a4, msr) == official(MARGIN_UPDATE_FN, MARGIN_UPDATE_END)
    got = margin(ew, MARGIN_SETUP_FN, MARGIN_SETUP_END, flags, f97a4, msr); want = official(MARGIN_SETUP_FN, MARGIN_SETUP_END)
    wide = 1 if msr and not with_af else 0          # the margin: Movie SR at set-up; never with the movie AF
    assert got[1:] == want[1:] and got[0] == (wide if on_path else want[0]), (flags, f97a4, msr, got[0])
    assert ew.built == ([SCR + 0x3000] if on_path and not wide else []) and ep.built == [], (flags, f97a4, msr, ew.built)   # the latch was 0
    if on_path:                                     # set up again with the same: not built again
        margin(ew, MARGIN_SETUP_FN, MARGIN_SETUP_END, flags, f97a4, msr); assert ew.built == []
    for later in (0, 1):                            # while the live view runs, whatever Movie SR becomes
        got = margin(ew, MARGIN_UPDATE_FN, MARGIN_UPDATE_END, flags, f97a4, later); want = official(MARGIN_UPDATE_FN, MARGIN_UPDATE_END, later)
        assert got[1:] == want[1:] and got[0] == (wide if on_path else want[0]), (flags, f97a4, msr, later, got[0])
    n += 1
print(f'C. the margin: {n} combinations; for a movie live view ' + ('there is none (the movie AF)' if with_af else 'it is Movie SR at set-up, kept while the live view runs') + '; the state built again when a set-up changes it')


# ---- D: the unit's property handler
def prop(e, number):
    """Where the handler goes with a property: the first address outside it (below the official end), and r0 there; None: it returns."""
    msg = SCR + 0x4000; obj = SCR + 0x5000
    e.mu.mem_write(msg, struct.pack('<IHH', 0, number, 0)); e.w32(obj + 0x60, SCR + 0x3000)
    out = []

    def leave(mu, addr, size, _):
        if addr < OFFICIAL_END and not (PROP_HANDLER <= addr < PROP_HANDLER + 0x1a0): out.append((addr, mu.reg_read(UC_ARM_REG_R0))); mu.emu_stop()
    h = e.mu.hook_add(UC_HOOK_CODE, leave)
    e.call(PROP_HANDLER, [obj, msg])
    e.mu.hook_del(h)
    return out[0] if out else None


n = 0
for number in range(0, 0x140):
    got = prop(ew, number)
    if number == 0xfa: assert got == (SR_STATE, SCR + 0x3000) == prop(ew, 0xf9) and prop(ep, number) is None, got
    else: assert got == prop(ep, number), (hex(number), got)
    n += 1
print(f'D. property handler: 0xFA builds the state; the other {n - 1} properties as without the options')

# ---- E: Movie SR's list and icons
H = {k: u32(img, sr_record + o) for k, o in (('count', 0x0c), ('draw', 0x14), ('set', 0x24), ('current', 0x2c))}
assert all(v >= OFFICIAL_END for v in H.values())
assert u32(img, sr_record) == 0x00010000 and u32(img, sr_record + 4) & 0xffff == 415
LAST = 1 if with_af else 2                          # the list's last row: Sensor Shift with the movie AF, else Electronic
assert ew.call(H['count'], [SCR]) == LAST + 1
rows = []
ew.stubs[LIST_SET_ITEM] = lambda e: rows.append((e.r(0), e.r(1), e.r(2))) or None
for i in range(5): ew.call(H['draw'], [SCR, SCR + 0x700, i])
assert rows == [(SCR + 0x700, ICON_OFF, T['off']), (SCR + 0x700, ICON_ON, T['sensor']), (SCR + 0x700, ICON_E, T['electronic'])][:LAST + 1], rows
n = 0
for i, bit, live in itertools.product(range(4), (0, 1, 2, 3), (0, 1)):
    ew.w8(MOVIE_BYTE, bit); ew.w8(SR_LIVE, live); log = []
    ew.stubs[APP_GET] = lambda e: 0x5e00a000
    ew.stubs[SETTINGS_GET] = lambda e: log.append(('settings', e.r(0))) or S
    ew.stubs[MOVIE_SR_SET] = lambda e: log.append(('set', e.r(0), e.r(1))) or 1
    ew.stubs[SR_STATE] = lambda e: log.append(('state', e.r(0))) or None
    ew.call(H['set'], [SCR, i]); assert ew.kept()
    if i > LAST: assert log == [] and ew.r8(MOVIE_BYTE) == bit
    else:
        assert log == [('settings', 0x5e00a000), ('set', S, 1 if i == 2 else 0), ('state', SCR + 0x3000)], (i, log)
        assert ew.r8(MOVIE_BYTE) == (bit & ~1) | (1 if i == 1 else 0)
    ew.w8(MOVIE_BYTE, bit); mode = LAST if live else (bit & 1)
    for j in range(4): assert ew.call(H['current'], [SCR, j]) == int(j == mode), (bit, live, j)
    n += 1
del ew.stubs[SR_STATE]
# the setter with no unit yet: nothing is sent
ew.w32(SR_HOLDER + 4, 0); log = []; ew.stubs[SR_STATE] = lambda e: log.append('state') or None; ew.call(H['set'], [SCR, 1]); assert 'state' not in log and len(log) == 2; ew.w32(SR_HOLDER + 4, SCR + 0x2000); del ew.stubs[SR_STATE]
for site, tail in ((LINE_ICON_CALL, False), (SCREEN_ICON_TAIL, True)):
    assert target(plain, site) == ICON_OF
    for v, variant, bit in itertools.product((0, 1, 2, 0xff), (0, 1, 2), (0, 1, 2, 3)):
        ew.w8(MOVIE_BYTE, bit)
        got = ew.call(site, [SCR, v, variant], stops=[site + 4] if not tail else [])
        want = ep.call(site, [SCR, v, variant], stops=[site + 4] if not tail else [])
        if variant == 0 and v != 0: want = ICON_ON if with_af else ICON_E
        elif variant == 0 and (bit & 1): want = ICON_ON
        assert got == want, (hex(site), v, variant, bit, got, want)
        n += 1
print(f'E. Movie SR: the list (' + ('Off / Sensor Shift; Movie SR on counts as Sensor Shift' if with_af else 'Off / Sensor Shift / Electronic') + f'), its set and current, the icons ({n})')

# ---- F: 4K
def start(e, byte, before):
    """The live view is started: the call of the size function there. Returns what the switch's byte holds afterwards."""
    e.w8(MOVIE_BYTE, byte); e.w8(LATCH_4K, before); e.w8(LATCH_4K - 1, 0x77); e.w8(LATCH_4K + 1, 0x88)
    lvp = 0
    if with_3k:                                                # the live view process, its map setting object, map 0x12's object and what it points to
        lvp, setting, obj = SCR + 0x50000, SCR + 0x60000, SCR + 0x70000
        if not e.r32(lvp + 0x3a4):
            e.w32(lvp + 0x3a4, setting); e.w32(setting, B(0x540062c8, 0x54007aa8)); e.w32(setting + 0x4c, obj); e.mu.mem_write(setting + 0x734, struct.pack('<H', 2304))
            for o in range(0, 0x190, 4):
                e.w32(obj + o, obj + 0x1000 + o * 0x400)
                for q in range(0, 0x200, 4): e.w32(obj + 0x1000 + o * 0x400 + q, SCR + 0x100000)
        e.call(LV_START_CALL, [lvp, 1, 2, 3], stops=[LV_START, LV_START_CALL + 4])
        assert e.stopped == LV_START and e.mu.reg_read(UC_ARM_REG_LR) == LV_START_CALL + 4 and e.kept(range(12)), 'the start of the live view'
        assert struct.unpack('<H', e.mu.mem_read(setting + 0x734, 2))[0] == (1536 if byte & 4 else 2304)
    e.call(START_SIZE_CALL, [0x1234], regs={4: lvp} if with_3k else None, stops=[MOVIE_SIZE, START_SIZE_CALL + 4])
    assert e.stopped == MOVIE_SIZE and e.r(0) == 0x1234 and e.mu.reg_read(UC_ARM_REG_LR) == START_SIZE_CALL + 4 and e.kept((0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11)), (byte, before)
    assert e.r8(MOVIE_BYTE) == byte and e.r8(LATCH_4K - 1) == 0x77 and e.r8(LATCH_4K + 1) == 0x88
    return e.r8(LATCH_4K)


def drive(e, fps):
    obj = SCR + 0x30000; e.mu.mem_write(obj, b'\0' * 0x1000); e.w32(obj + 0x3bc, SCR + 0x500); e.w32(obj + 0x39c, SCR + 0x700)
    for a, v in DM_STUBS: e.stubs[a] = (lambda v: lambda e: v)(v)
    e.stubs[PROPS] = lambda e: SCR + 0x900
    e.stubs[GET_RATE] = lambda e: fps
    mode = e.call(DRIVE_MODE, [obj, 1])
    obj = SCR + 0x40000; e.mu.mem_write(obj, b'\0' * 0x100)
    e.call(MOVIE_SIZE, [obj])
    return mode, e.r8(obj + 9), e.call(SWITCH, [0x1234])


n = 0
UHD_LATCH = 0x3f if with_af else 1                 # the latch of a live view started with 4K (movie4k.ts: LATCH_4K_AF with the movie AF)
assert target(plain, START_SIZE_CALL) == MOVIE_SIZE
for fps, byte, before in itertools.product((0, 1, 2), (0, 1, 2, 3, 0xfd, 0xff) + ((4, 0, 2, 5, 4, 6) if with_3k else ()), (0, 1)):
    uhd = choice(byte) != 'FHD'
    latch_of = {'FHD': 0, '3K': 0x41, '4K': UHD_LATCH}[choice(byte)]
    ep.w8(MOVIE_BYTE, byte); ep.w8(LATCH_4K, before)
    assert drive(ep, fps) == ((4, 3, 2)[fps], 2, 0)
    assert start(ew, byte, before) == latch_of, (byte, before)
    for later in (byte, byte ^ 2, byte ^ 4, 0, 0xff):                    # the setting changed while the live view runs: the answers stay those of its start
        ew.w8(MOVIE_BYTE, later)
        assert drive(ew, fps) == ((4, 6 if uhd else 3, 5 if uhd else 2)[fps], 1 if uhd and fps else 2, int(uhd)), (fps, byte, later, drive(ew, fps))
        assert ew.r8(LATCH_4K) == latch_of and ew.r8(MOVIE_BYTE) == later
        n += 1
ew.w8(LATCH_4K, 0); ew.w8(MOVIE_BYTE, 0xff)                    # from start-up to the first live view: FHD
assert drive(ew, 1) == (3, 2, 0)
print(f'F. 4K: the setting is taken where the live view is started; the sensor\'s drive mode, the size recorded and the switch for 60p / 30p / 24p follow that until the next start ({n}): 4K at 30p (mode 6) and 24p (mode 5), 60p always FHD (mode 4)')

# ---- G: the menu
n = 0
# Frame Rate's record: its set function (the list's OK) clears the bit for 60p and goes on to the camera's; the two functions that set a
# row before OK (the row under the cursor, the row that was current) are the camera's own and call the camera's set directly
rate = select + 57 * 0x4c
assert u32(plain, select_plain + 57 * 0x4c + 0x24) == FR_SET and u32(img, rate + 0x24) >= OFFICIAL_END
assert [u32(img, rate + o) for o in (0x34, 0x3c)] == [FR_SET_CLOSE, FR_SET_KEPT] and u32(img, rate) == 0x00010200
assert target(img, FR_SET_CLOSE + 0x10) == FR_SET and target(img, FR_SET_KEPT + 4) == FR_SET and u32(img, FR_SET) == u32(plain, FR_SET) == 0xe1a0c00d
BYTES = range(8) if with_3k else range(4)
for i, byte in itertools.product((0, 1, 2), BYTES):
    ew.w8(MOVIE_BYTE, byte)
    ew.call(u32(img, rate + 0x24), [SCR + 0x800, i], stops=[FR_SET])
    assert ew.stopped == FR_SET and ew.r(0) == SCR + 0x800 and ew.r(1) == i and ew.mu.reg_read(UC_ARM_REG_LR) == STOP and ew.kept() and ew.r8(MOVIE_BYTE) == (byte & ~HIGH if i == 0 else byte), (i, byte)
    for how in (FR_SET_CLOSE, FR_SET_KEPT):                   # before OK: the bit is left alone
        ew.w8(MOVIE_BYTE, byte); ew.w8(SCR + 0x800 + 0x1a6, i)
        ew.call(how, [SCR + 0x800, i], stops=[FR_SET + 4])
        assert ew.stopped == FR_SET + 4 and ew.r(1) == i and ew.r8(MOVIE_BYTE) == byte, (i, byte)
    n += 1
# the Resolution list's record: the last one whose handlers are all in the appended area and whose style is Frame Rate's
res = None
for k in range(126, 200):
    r = select + k * 0x4c
    if r + 0x4c > BASE + len(img): break
    if u32(img, r) == 0x00010200 and all(u32(img, r + o) >= OFFICIAL_END for o in (0x0c, 0x14, 0x24, 0x2c)) and u32(img, r + 4) == 0: res = r
assert res is not None, 'the Resolution list record'
R = {k: u32(img, res + o) for k, o in (('count', 0x0c), ('draw', 0x14), ('set', 0x24), ('current', 0x2c))}
assert all(u32(img, res + o) == 0 for o in (0x10, 0x18, 0x1c, 0x20, 0x28, 0x30, 0x34, 0x38, 0x3c, 0x40, 0x44, 0x48)), 'the Resolution list sets a row by OK only'
ROWS = ['FHD'] + (['3K'] if with_3k else []) + (['4K'] if with_4k else [])
TEXT = {'FHD': T['fhd'], '3K': T['hd3'], '4K': T['uhd']}; BIT = {'FHD': 0, '3K': 4, '4K': 2}
assert ew.call(R['count'], [SCR]) == len(ROWS)
rows = []
ew.stubs[LIST_TEXT_ROW] = lambda e: rows.append((e.r(0), e.r(1))) or None
for i in range(5): ew.call(R['draw'], [SCR, SCR + 0x700, i])
assert rows == [(SCR + 0x700, TEXT[r]) for r in ROWS], rows
for how, i, byte, fps in itertools.product(('set',), range(5), BYTES, (0, 1, 2)):
    ew.w8(MOVIE_BYTE, byte); ew.w8(FRAME_RATE, fps); log = []
    ew.stubs[APP_GET] = lambda e: 0x5e00a000
    ew.stubs[SETTINGS_GET] = lambda e: S
    ew.stubs[FRAME_RATE_SET] = lambda e: log.append(('rate', e.r(0), e.r(1))) or 1
    ew.stubs[LIST_AFTER_SET] = lambda e: log.append(('after', e.r(0))) or None
    ctrl = SCR + 0x800; ew.w8(ctrl + 0x1a6, i)
    ew.call(R[how], [ctrl, i]); assert ew.kept()
    known = i < len(ROWS)
    want = [('rate', S, 1)] if known and i > 0 and fps == 0 else []
    assert log == want and ew.r8(MOVIE_BYTE) == ((byte & ~(6 if with_3k else 2)) | BIT[ROWS[i]] if known else byte), (how, i, byte, fps, log)
    for rate_now in (0, 1, 2):                                # current: 4K only with the bit and a frame rate that has it
        ew.w8(FRAME_RATE, rate_now)
        for j in range(5): assert ew.call(R['current'], [ctrl, j]) == int(j == (ROWS.index(choice(ew.r8(MOVIE_BYTE))) if rate_now else 0))
    n += 1
# the menu line and the submenu's two lines
line = u32(img, MOVIE_MENU + 0x8c + 12 * 8)
assert u32(plain, MOVIE_MENU + 0x8c + 12 * 8) == FRAME_RATE_LINE_DRAW and u32(plain, MOVIE_MENU + 0x1bc + 12 * 4) == FR_LIST_ID and u32(img, MOVIE_MENU + 0x1bc + 12 * 4) == FR_MENU_ID and line >= OFFICIAL_END
wide = [BASE + i for i in range(OFFICIAL_END - BASE, len(img) - 4, 4) if img[i:i + 4] == struct.pack('<I', FR_LIST_ID)]
sub = [a for a in wide if u32(img, a + 4) == RES_LIST_ID and u32(img, a + 8) == 0x10000000]
# (an addition that copies the submenu table afterwards leaves the earlier copy behind: the last one is in use)
assert len(sub) >= 1 and len({img[a - 0x14 - BASE:a - 0x14 - BASE + 0x64] for a in sub}) == 1, [hex(a) for a in wide]
sub = sub[-1] - 0x14
assert struct.unpack_from('<HHBB', img, sub + 2 - BASE)[0] == T['title'] and img[sub + 6 - BASE] == 2 and struct.unpack_from('<HH', img, sub + 8 - BASE) == (299, T['resolution']), 'submenu record'
line_rate, line_res = u32(img, sub + 0x3c), u32(img, sub + 0x44)
assert u32(img, sub + 0x14) == FR_LIST_ID and u32(img, sub + 0x40) == 0 and u32(img, sub + 0x48) == 0
for byte, fps in itertools.product(BYTES, (0, 1, 2)):
    ew.w8(MOVIE_BYTE, byte); ew.w8(FRAME_RATE, fps); log = []
    ew.stubs[APP_GET] = lambda e: 0x5e00a000
    ew.stubs[RESOURCES_GET] = lambda e: 0x5e00b000
    ew.stubs[LINE_VALUE_TEXT] = lambda e: log.append(('value', e.r(0), e.r(1))) or None
    ew.stubs[TOP_SET_TITLE] = lambda e: log.append(('title', e.r(0), e.r(1))) or None
    ew.stubs[SUBMENU_LINE_TEXT] = lambda e: log.append(('sub', e.r(0), e.r(1))) or None
    now = choice(byte) if fps else 'FHD'
    ew.call(line, [SCR, SCR + 0x900]); assert ew.kept()
    assert log == [('value', SCR + 0x900, {'3K': (T['hd3x30'], T['hd3x24']), '4K': (T['uhd30'], T['uhd24'])}[now][fps - 1] if now != 'FHD' else 301 + fps), ('title', SCR + 0x900, T['title'])], (byte, fps, log)
    log.clear(); ew.call(line_rate, [SCR, SCR + 0x900]); assert ew.kept() and log == [('sub', SCR + 0x900, 301 + fps)], log
    log.clear(); ew.call(line_res, [SCR, SCR + 0x900]); assert ew.kept() and log == [('sub', SCR + 0x900, TEXT[now])], log
    n += 1
print(f'G. the menu: 60p confirmed sets FHD (not the row under the cursor, not the row set again on leaving), 4K at 60p sets 30p; the Resolution list (set by OK only), the line and the submenu\'s two lines ({n})')
# ---- I: when a changed setting counts (1.21)
if release == '1.21':
    CTOR, APPLY, UI_START, UI_STOP, UI_SEND = 0x53183f80, 0x53185164, 0x5326fe7c, 0x532706b0, 0x5326fc34
    LVC_MESSAGE, LVC_STOP, START_CALL, START_FN = 0x53653c44, 0x53652f4c, 0x53652a88, 0x5365c2e8
    byte_of = {}
    for screen, vtable in (('TopMenu', 0x53dc8160), ('SubMenu', 0x53dd2500), ('SelectMenu', 0x53dcea68), ('LiveView', 0x53dc0d48)):
        e = machine(img); obj = SCR + 0x80000
        for a in (0x5392597c, 0x5326c5e4, 0x5326c6f4): e.stubs[a] = lambda e: 0
        e.call(CTOR, [obj]); e.w32(obj, vtable)                 # the screens' common constructor, then the screen's own set-up of its properties
        e.call(u32(img, vtable + 0x10), [obj, obj + 0x124], stops=[0x5326c6f4])
        byte_of[screen] = e.r8(obj + 0x12c)
        asked, model = [], SCR + 0x90000
        for a in (0x53240cac, 0x532410c0, 0x53270914, 0x532414e0, 0x5339e800, 0x53241540, 0x533a17c0): e.stubs[a] = lambda e: model
        e.stubs[UI_START] = lambda e: asked.append('start') or 1
        e.stubs[UI_STOP] = lambda e: asked.append('stop') or 1
        e.call(APPLY, [obj]); assert asked == (['start'] if screen == 'LiveView' else ['stop']), (screen, asked)
    assert byte_of == {'TopMenu': 2, 'SubMenu': 2, 'SelectMenu': 2, 'LiveView': 0}, byte_of
    e = machine(img); sent = []; model = SCR + 0x90000
    e.stubs[0x5326c948] = lambda e: 1
    e.stubs[UI_SEND] = lambda e: sent.append(e.r(1)) or 1
    e.w8(model + 8, 2); e.call(UI_STOP, [model, SCR + 0x91000]); e.w8(model + 8, 1); e.call(UI_START, [model, SCR + 0x91000])
    assert sent == [2, 1], sent                                # the state asked for: 2 stop, 1 start (message 0x4241080D to the camera side)
    e = machine(img); lvc, lvp, done = SCR + 0xa0000, SCR + 0x50000, []
    e.w32(lvc + 0x3c, lvp); e.w8(lvc + 0x58, 1); e.w8(lvc + 0x5c, 0)
    for a in (0x53909f74, 0x53909ec0, 0x5390a920, 0x536529c8, 0x53750a58, 0x5377d748, 0x53903c80, 0x53916230): e.stubs[a] = lambda e: SCR + 0xb0000
    e.stubs[LVC_STOP] = lambda e: done.append('stop') or 1
    e.call(LVC_MESSAGE, [lvc, 0x4241080d, 2]); assert done == ['stop'], done
    e.w8(lvc + 0x58, 0); e.call(LVC_MESSAGE, [lvc, 0x4241080d, 1], stops=[START_CALL])
    assert e.stopped == START_CALL and e.r(0) == lvp
    assert target(plain, START_CALL) == START_FN and START_FN < START_SIZE_CALL < START_FN + 0x100
    print('I. the menu, a submenu and a list stop the live view when they open, the shooting screen starts it; the start goes through the call where the Resolution setting is taken: it counts as soon as the menu is left')
# ---- H: what the unit gets
D = SCR + 0x3000; HEAP = SCR + 0x200000
copy_hook = target(img, COPY_SENT)
assert target(plain, COPY_SENT) == COPY == target(plain, COPY_PERIODIC) and copy_hook == target(img, COPY_PERIODIC) >= OFFICIAL_END


def calls_in(d, fn, n): return [target(d, a) for a in range(fn, fn + 4 * n, 4) if (u32(d, a) >> 24) == 0xeb]


def unit(as_built):
    e = machine(img); e.w32(SR_HOLDER + 4, SCR + 0x2000); e.w32(SCR + 0x2000 + 0x60, D)
    buf = SCR + 0x3800; e.mu.mem_write(buf, b'\0' * 0x40)
    e.w32(D + 4, 0x5e00eeee); e.w8(D + 8, 0x02); e.w32(D + 0x0c, 0x17); e.w32(D + 0x14, buf); e.w32(D + 0x18, FIELD_TABLE)
    e.heap = HEAP; e.packets = []
    def alloc(e):
        a = e.heap; e.heap += (e.r(0) + 15) & ~15; e.mu.mem_write(a, b'\0' * e.r(0)); return a
    for fn in (COPY_SENT_FN, COPY_PERIODIC_FN):
        cs = calls_in(img, fn, 60)
        for t in cs[:2]: e.stubs[t] = alloc
        e.stubs[cs[3]] = lambda e: e.packets.append(bytes(e.mu.mem_read(e.r32(e.r(1) + 0x10), e.r32(e.r(1) + 8)))) or 0
    if not as_built:                                # the copies left as they are
        e.stubs[copy_hook] = lambda e: e.mu.mem_write(e.r(0), bytes(e.mu.mem_read(e.r(1), e.r(2)))) or e.r(0)
    return e


def step(e, what):
    if what == 'A0': e.call(MODE_FIELD, [D])
    elif what == 'F9': e.call(SR_STATE, [D])
    elif what == '89': e.call(SR_STATE, [D]); e.call(MODE_FIELD, [D])
    elif what == 'flip': e.mode ^= 1
    elif what == 'sent': e.call(COPY_SENT_FN, [0x1111, D + 4, 0x14]); assert e.kept()
    elif what == 'periodic': e.call(COPY_PERIODIC_FN, [0x2222, D + 4]); assert e.kept()


fields = lambda p: (p[2] >> 6 & 1, p[5] >> 5 & 1, p[5] >> 7 & 1)
knocks = lambda ps: [i + 1 for i, (a, b) in enumerate(zip(ps, ps[1:])) if fields(a)[0] != fields(b)[0] and fields(a)[1] and fields(b)[1]]
ORDERS = [['A0', 'periodic', '89', 'periodic', 'sent', 'periodic', 'periodic', 'periodic', 'periodic'],
          ['89', 'periodic', 'periodic', 'sent', 'periodic', 'periodic', 'periodic'],
          ['A0', 'sent', 'sent', 'F9', 'periodic', 'periodic', 'periodic', 'periodic'],
          ['A0', 'periodic', 'periodic', 'periodic', 'periodic', 'periodic'],
          ['89', 'periodic', 'flip', '89', 'periodic', 'periodic', 'flip', '89', 'periodic', 'periodic', 'periodic', 'periodic', 'periodic']]


def model(packets):
    """The copies as the build should leave them: from a change of still / movie with 0x13 = 1 in this copy and the
    last one, HOLD copies with 0x13 = 0 (fewer when the state itself says 0 first; counted again on another change)."""
    out, last, hold, count = [], None, False, 0
    for p in packets:
        mode, sr, _ = fields(p)
        if last is not None:
            changed = mode != last[0]
            if hold and (not sr): hold = False
            elif hold and changed: count = 0
            elif not hold and changed and sr and last[1]: hold, count = True, 0
        if hold:
            p = bytes(x & ~0x20 if j == 5 else x for j, x in enumerate(p)); count += 1
            if count >= HOLD: hold = False
        out.append(p); last = fields(p)[:2]
    return out


eb, ea = unit(False), unit(True); n = changed = 0
for (msr, bit), still, start, order in itertools.product(((0, 0), (0, 1), (1, 0), (1, 1)), (0, 1), (0, 1), ORDERS):
    out = []
    for e in (eb, ea):
        e.packets = []; e.mu.mem_write(SENT, b'\0'); e.mu.mem_write(SCR + 0x3800, b'\0' * 0x40); e.w8(LATCH, 0)
        e.w8(MOVIE_BYTE, bit); e.w8(SR_LIVE, msr); e.mu.mem_write(SHIFT_STATE, bytes(0x2c)); e.mode = start
        e.stubs.update({PROPS: lambda e: P, GET_MODE: lambda e: e.mode, GET_STILL_SR: lambda e, s=still: s, GET_MOVIE_SR: lambda e, m=msr: m})
        e.stubs.pop(SR_SETTER, None)
        for w in ['89', 'periodic', 'periodic', 'periodic', 'flip'] + order: step(e, w)
        out.append(e.packets)
    before, after = out
    assert len(before) == len(after) and not knocks(after), (msr, bit, still, start, order, [fields(p) for p in after])
    assert after == model(before), (msr, bit, still, start, order, [fields(p) for p in before], [fields(p) for p in after])
    changed += before != after
    assert (before != after) == bool(knocks(before))
    n += 1
print(f'H. what the unit gets: {n} sequences; {changed} would reach the unit with a change of still / movie and 0x13 = 1 on both sides: there 0x13 = 0 for {HOLD} packets from the change (a model of the rule, byte for byte); the others the same bytes; none left')
print('ok')
