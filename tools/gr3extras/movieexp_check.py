# SPDX-License-Identifier: GPL-2.0-only
"""Emulator check of the exposure modes for movies on GR III / IIIx (core/src/fw/gr3x/movieexp.ts).

    python3 tools/gr3extras/movieexp_check.py RELEASE OFFICIAL.rtos BUILT.rtos [--without PLAIN.rtos]

RELEASE is 2.10, 2.20 or 2.21 (GR IIIx 1.60 / 1.70 / 1.71 are the same programs); BUILT a build with
`movieExposure`; PLAIN the same build without it. Development tool, not part of the program; needs unicorn.

The camera's own functions run in Unicorn, in the official image and in the built one, with synthetic
records; singletons, mutexes and the event queue are stubs, everything the checks are about is the
camera's code (and the build's appended code where it is called). Checks:
 0. static (--without): inside the official image the build differs from PLAIN only in the 30 words
    of movieexp.ts and in branches into the appended code (whose place moves with it);
 1. the exposure mode from the user record (0x5327128C), every combination of still / movie,
    StillExposureMode, StillBulbMode, ISO auto in M, the snap-focus, GF-2 and shooting-type bytes:
    official, movie -> P; built, still -> the official's; built, movie -> the official's STILL for
    the same record, except B / T (7, 8) -> P;
 2. the two ISO-auto choices of the record's push (0x532713A0 / 0x532713F4): official, movie ->
    "no"; built, movie -> the official's still;
 3. the capture settings' ISO-auto rule (0x5355D750), every requested value x movie x exposure mode
    x current value: official, movie -> ISO auto 1 (in B / T it never returns: a state the official
    firmware never makes); built -> for a movie what a still gets, and it always returns;
 4. the Tv step's bulb decision (0x53223D0C..): official sets B in M with a fixed ISO for a still and
    a movie; built: still as official, movie never;
 5. the three dial handlers (front 0x5329512C, rear 0x53295DA0, lever 0x532957CC), both directions,
    every exposure mode, still / movie, ISO setting on / off, the snap and M-dial bytes: the events
    they queue. Official, movie: front and rear nothing (but ISO in the ISO setting, front), lever
    exposure compensation. Built: still as official; movie as the official's still, except the front
    dial in P (nothing, as for a movie before);
 6. the ISO button's function (0x5329894C): official queues 0x45 for a still only, built for both;
 7. the shooting screen's layout (0x53173328) for the four layouts (still, movie, still 1280x720,
    movie 1280x720, each with its row, as 0x5317305C sets them) x both display rows: every item placed where the official places it; for a movie the build also places
    items 30, 31, 32 where the still layout of the same size has them;
 8. the seven places that hand "movie" to the texts of shutter speed, aperture and ISO: run to the
    call, with the flag 1 and 0: official passes it, built 0, every other argument the same;
 9. the auto exposure's AeSwitchDial (official code, not changed by the build), for a movie: the
    exposure modes 0, 1, 2, 4, 5 give the AE dial 0, 1, 2, 4, 5 (3 -> 0), M (5) with "Sv manual" set.
"""
import itertools, re, struct, sys
from pathlib import Path
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE
from unicorn.arm_const import *

REPO = Path(__file__).resolve().parents[2]
args = sys.argv[1:]
without = None
if '--without' in args:
    i = args.index('--without'); without = args[i + 1]; del args[i:i + 2]
rel, official, built = args[:3]
BASE = 0x53000000
TABLE = {'2.10': None, '2.20': 'core/src/fw/gr3x170/addresses.ts', '2.21': 'core/src/fw/gr3x171/addresses.ts'}[rel]
table = dict((int(a, 16), int(b, 16)) for a, b in re.findall(r'\[(0x[0-9a-f]{8}), (0x[0-9a-f]{8})\]', (REPO / TABLE).read_text())) if TABLE else None
adr = (lambda a: table[a]) if table else (lambda a: a)
RAMSRC, RAMLEN = {'2.10': (0x5407b540, 0x3a080), '2.20': (0x5407b640, 0x3a0c0), '2.21': (0x54084640, 0x3a300)}[rel]
RAM = 0x55000000

off = open(official, 'rb').read(); img = open(built, 'rb').read()
w = lambda image, va: struct.unpack_from('<I', image, va - BASE)[0]
def btarget(image, at):
    x = w(image, at); imm = x & 0xffffff
    return at + 8 + 4 * (imm - (1 << 24) if imm & 0x800000 else imm)
def is_branch(x): return (x >> 25) & 7 == 5 and x >> 28 != 0xf

failures = 0
counts = {}
def check(ok, what, group):
    global failures
    counts[group] = counts.get(group, 0) + 1
    if not ok:
        failures += 1
        if failures <= 40: print('FAIL', group, what)

# --- addresses (2.10 values through the release's table; the rest derived from the code) ---------------
EXPOSURE_MODE = adr(0x5327128c); MOVIE_P = adr(0x532712ac); MODE_EXIT = adr(0x532712e4)
SV_STILL = adr(0x532713bc); SV_MANUAL = adr(0x53271410); SV_RULE = adr(0x5355d76c)
BULB_STEP = adr(0x53223d10); SV_AUTO_NOW = adr(0x53549a68); IS_MOVIE = adr(0x53549958); CAPTURE_MODE = adr(0x5354999c)
ITEMS29 = adr(0x53b30b94); POSITIONS = adr(0x53b2fc5c)
ISO_BUTTON = adr(0x53298a08); STILL_MOVIE = adr(0x53243e40)
FRONT_DIAL = adr(0x532952cc); FRONT_RETURN = adr(0x53295194); REAR_DIAL = adr(0x53295e84); LEVER = adr(0x532958b4); RECORD_MOVIE = adr(0x5326c1b4)
TEXTS = [(adr(a), c, l) for a, c, l in [(0x532aae70, 0x0c, 0), (0x53173a94, 0x0c, 1), (0x531a2240, 0x10, 1), (0x53173c64, 0x04, 1),
                                        (0x532ab418, 0x14, 0), (0x53173ccc, 0x18, 1), (0x532ab544, 0x08, 1)]]
SINGLE = {adr(0x5320ad88): 'app', adr(0x5320b31c): 'user', adr(0x53525d5c): 'capsref', adr(0x5320b19c): 'ready',
          adr(0x5320b61c): 'adj', adr(0x5320b73c): 'aux', adr(0x5320ae3c): 'lock', adr(0x5320aefc): 'notify'}
DISPATCH = adr(0x53200594); DIAG = adr(0x536b93d0); MUTEX = (adr(0x536ae71c), adr(0x536ae870))
SITES = [MOVIE_P, MODE_EXIT, SV_STILL, SV_MANUAL, SV_RULE, BULB_STEP, ITEMS29, ISO_BUTTON, FRONT_DIAL, REAR_DIAL, LEVER] + \
        [POSITIONS + L * 0x178 + it * 8 + k for L in (1, 3) for it in (30, 31, 32) for k in (0, 4)] + [a for a, _, _ in TEXTS]
assert len(SITES) == 30

def fstart(image, at):
    """The function containing `at`: back to its `mov ip, sp`."""
    while w(image, at) != 0xe1a0c00d: at -= 4
    return at
FRONT_FN, REAR_FN, LEVER_FN, ISO_FN = (fstart(off, a) for a in (FRONT_DIAL, REAR_DIAL, LEVER, ISO_BUTTON))
SV_STILL_FN, SV_MANUAL_FN = fstart(off, SV_STILL), fstart(off, SV_MANUAL)
RULE_FN = SV_RULE - 0x1c
assert w(off, RULE_FN) == 0xe590c004, 'ISO-auto rule'  # ldr ip, [r0, #4]
RULE_SET = btarget(off, RULE_FN + 0x2c)
SV_STILL_TAIL, SV_MANUAL_TAIL = btarget(off, SV_STILL_FN + 0x50), btarget(off, SV_MANUAL_FN + 0x50)
assert w(off, SV_STILL_FN + 0x50) >> 24 == 0xea and w(off, SV_MANUAL_FN + 0x50) >> 24 == 0xea, 'ISO-auto tails'
SHIFT_OK = btarget(off, FRONT_FN + 0x290)  # the program shift's "allowed", before command 0x40 / 0x41
assert w(off, FRONT_FN + 0x2a8) == 0x13a01040, 'front dial: program shift'
# The layout function: the one that loads POSITIONS with movw / movt.
def movw_refs(image, value):
    lo, hi = value & 0xffff, value >> 16
    enc = lambda v: ((v >> 12) << 16) | (v & 0xfff)
    out = []
    for o in range(0, len(off) - 0x40, 4):
        x = struct.unpack_from('<I', image, o)[0]
        if x & 0x0ff00000 == 0x03000000 and x & 0x000f0fff == enc(lo):
            rd = (x >> 12) & 15
            for j in range(1, 12):
                y = struct.unpack_from('<I', image, o + 4 * j)[0]
                if y & 0x0ff00000 == 0x03400000 and (y >> 12) & 15 == rd:
                    if y & 0x000f0fff == enc(hi): out.append(BASE + o)
                    break
    return out
LAYOUT_FN = [fstart(off, a) for a in movw_refs(off, POSITIONS)]
assert len(set(LAYOUT_FN)) == 1, LAYOUT_FN
LAYOUT_FN = LAYOUT_FN[0]
SET_POSITION = btarget(off, LAYOUT_FN + 0xc4)  # bl in the loop: the view's position
assert w(off, LAYOUT_FN + 0xc4) >> 24 == 0xeb and w(off, LAYOUT_FN + 0xbc) == 0xe5970000, 'layout loop'
# AeSwitchDial: the call after the capture settings' exposure mode, `mov r1,r0; mov r0,r5; bl`.
SWITCH_DIAL = None
for o in range(0, len(off) - 16, 4):
    if w(off, BASE + o) >> 24 == 0xeb and btarget(off, BASE + o) == CAPTURE_MODE and w(off, BASE + o + 4) == 0xe1a01000 \
            and w(off, BASE + o + 8) == 0xe1a00005 and w(off, BASE + o + 12) >> 24 == 0xeb:
        t = btarget(off, BASE + o + 12)
        if w(off, t + 0x18) >> 24 == 0xeb and w(off, t + 0x24) == 0xe3550005: SWITCH_DIAL = t
assert SWITCH_DIAL, 'AeSwitchDial'

# --- the machine ----------------------------------------------------------------------------------------
REGS = [UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3, UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6,
        UC_ARM_REG_R7, UC_ARM_REG_R8, UC_ARM_REG_R9, UC_ARM_REG_R10, UC_ARM_REG_R11, UC_ARM_REG_R12]
OBJ, REC, CAPS, STACK, STOP, EV = 0x60000000, 0x60010000, 0x60020000, 0x61000000, 0x620ff000, 0x63000000
class Loop(Exception): pass
class Machine:
    def __init__(self, image):
        self.uc = uc = Uc(UC_ARCH_ARM, UC_MODE_ARM)
        uc.mem_map(BASE, (len(image) + 0xfff) & ~0xfff); uc.mem_write(BASE, image)
        uc.mem_map(RAM, (RAMLEN + 0xfff) & ~0xfff); uc.mem_write(RAM, image[RAMSRC - BASE:RAMSRC - BASE + RAMLEN])
        for a in (0x60000000, 0x61000000, 0x62000000, 0x63000000, 0x70000000): uc.mem_map(a, 0x100000)
        uc.reg_write(UC_ARM_REG_C1_C0_2, 0xf00000); uc.reg_write(UC_ARM_REG_FPEXC, 0x40000000)
        self.stubs = {}; self.hooked = set(); self.events = []; self.log = []; self.stop_at = {}
    def stub(self, at, value):
        self.stubs[at] = value
        if at not in self.hooked:
            self.hooked.add(at)
            self.uc.hook_add(UC_HOOK_CODE, self._hook, begin=at, end=at)
    def _hook(self, uc, at, size, user):
        if at in self.stop_at:
            self.log.append(self.stop_at[at]); uc.emu_stop(); return
        v = self.stubs.get(at)
        if v is None: return
        r = v(uc) if callable(v) else v
        if r is not None: uc.reg_write(UC_ARM_REG_R0, r & 0xffffffff)
        uc.reg_write(UC_ARM_REG_PC, uc.reg_read(UC_ARM_REG_LR))
    def stop(self, at, name):
        self.stop_at[at] = name
        if at not in self.hooked:
            self.hooked.add(at); self.uc.hook_add(UC_HOOK_CODE, self._hook, begin=at, end=at)
    def clear(self, fill=()):
        for a in (OBJ, REC, CAPS): self.uc.mem_write(a, bytes(0x10000))
        self.uc.mem_write(STACK, bytes(0x100000))
        for a, v in fill: self.uc.mem_write(a, bytes([v]))
        self.events = []; self.log = []
    def call(self, fn, regs=(), until=STOP, count=200000):
        uc = self.uc
        for r in REGS: uc.reg_write(r, 0)
        for n, v in enumerate(regs): uc.reg_write(REGS[n], v)
        uc.reg_write(UC_ARM_REG_SP, STACK + 0x80000); uc.reg_write(UC_ARM_REG_LR, STOP); uc.reg_write(UC_ARM_REG_CPSR, 0x13)
        uc.emu_start(fn, until, count=count)
        if until == STOP and uc.reg_read(UC_ARM_REG_PC) != STOP: raise Loop(hex(fn))
        return uc.reg_read(UC_ARM_REG_R0)

def common_stubs(m):
    objs = {'app': OBJ + 0x100, 'user': OBJ + 0x200, 'capsref': OBJ + 0x300, 'ready': OBJ + 0x400, 'adj': OBJ + 0x500,
            'aux': OBJ + 0x600, 'lock': OBJ + 0x700, 'notify': OBJ + 0x800}
    for a, name in SINGLE.items(): m.stub(a, objs[name])
    m.stub(DIAG, 0); m.stub(MUTEX[0], 0); m.stub(MUTEX[1], 0)
    def dispatch(uc):
        m.events.append(struct.unpack('<H', uc.mem_read(uc.reg_read(UC_ARM_REG_R1), 2))[0]); return 0
    m.stub(DISPATCH, dispatch)
    return objs
def setup_objects(m, objs, rec, caps_movie, caps_mode):
    m.clear()
    m.uc.mem_write(objs['user'] + 4, struct.pack('<I', REC))
    m.uc.mem_write(objs['capsref'], struct.pack('<I', CAPS))
    for o, v in rec.items(): m.uc.mem_write(REC + o, bytes([v]))
    m.uc.mem_write(OBJ + 0x900, struct.pack('<I', EV))  # the queue's holder: [holder] = target
    m.caps = (caps_movie, caps_mode)

O, B = Machine(off), Machine(img)
for m in (O, B):
    m.objs = common_stubs(m)

# --- 0. static -----------------------------------------------------------------------------------------
if without:
    plain = open(without, 'rb').read()
    end = len(off)
    for o in range(0, end, 4):
        a, b = plain[o:o + 4], img[o:o + 4]
        if a == b: continue
        va = BASE + o
        if va in SITES: continue
        x, y = struct.unpack('<I', a)[0], struct.unpack('<I', b)[0]
        ok = is_branch(x) and is_branch(y) and (x >> 24) == (y >> 24) and btarget(plain, va) >= BASE + end and btarget(img, va) >= BASE + end
        check(ok, f'unexpected difference at 0x{va:08x}', 'static')
    for va in SITES: check(w(plain, va) == w(off, va) and w(img, va) != w(off, va), f'site 0x{va:08x}', 'static')

# --- 1. exposure mode ----------------------------------------------------------------------------------
def exposure(m, rec):
    m.clear(); m.uc.mem_write(OBJ + 4, struct.pack('<I', REC))
    for o, v in rec.items(): m.uc.mem_write(REC + o, bytes([v]))
    return m.call(EXPOSURE_MODE, (OBJ,)) & 0xff
FIELDS = dict(movie=0x44, mode=0x142, bulb=0x144, svm=0x14a, a40=0xa40, macro=0x110, a3c=0xa3c, b20=0xb20, stype=0x40)
GRID = dict(movie=(0, 1), mode=(0, 1, 2, 3, 4, 5, 7), bulb=(0, 1, 2, 3), svm=(0, 1), a40=(0, 1), macro=(0, 1), a3c=(0, 1), b20=(0, 1), stype=(0, 1, 2, 3))
results = {}
for values in itertools.product(*GRID.values()):
    rec = {FIELDS[k]: v for k, v in zip(GRID, values)}
    o, b = exposure(O, rec), exposure(B, rec)
    key = values[1:]
    results.setdefault(key, {})[values[0]] = (o, b)
KEYS = list(GRID)[1:]
for key, r in results.items():
    (os_, bs), (om, bm) = r[0], r[1]
    check(om == 0, f'official movie {key} -> {om}', 'exposure')
    check(bs == os_, f'built still {key}: {bs} != {os_}', 'exposure')
    # The function's own snap-focus rule is skipped for a movie (as for macro): compare with the still without it.
    plain = results[tuple(0 if k == 'a40' else v for k, v in zip(KEYS, key))][0][0]
    check(bm == (0 if plain in (7, 8) else plain), f'built movie {key}: {bm}, still without snap {plain}', 'exposure')
modes_seen = sorted({r[0][0] for r in results.values()})

# --- 2. the ISO-auto choices ---------------------------------------------------------------------------
for m in (O, B):
    m.stub(SV_STILL_TAIL, 0x77); m.stub(SV_MANUAL_TAIL, 0x88)
for fn, name in ((SV_STILL_FN, 'P/Tv/Av'), (SV_MANUAL_FN, 'M')):
    for mode, svm, bulb in itertools.product((0, 1, 2, 5), (0, 1), (0, 1)):
        rec = {0x142: mode, 0x14a: svm, 0x144: bulb, 0xb20: 1}
        res = {}
        for movie in (0, 1):
            for m in (O, B):
                m.clear(); m.uc.mem_write(OBJ + 4, struct.pack('<I', REC))
                for o, v in {**rec, 0x44: movie}.items(): m.uc.mem_write(REC + o, bytes([v]))
                res[(m is B, movie)] = m.call(fn, (OBJ,)) & 0xff
        check(res[(False, 1)] == 0, f'{name} official movie {rec}', 'iso-auto')
        check(res[(True, 0)] == res[(False, 0)], f'{name} built still {rec}', 'iso-auto')
        check(res[(True, 1)] == res[(False, 0)], f'{name} built movie {rec}: {res}', 'iso-auto')
        counts.setdefault('iso-auto applies', 0); counts['iso-auto applies'] += res[(True, 1)] in (0x77, 0x88)

# --- 3. the capture settings' ISO-auto rule -----------------------------------------------------------
for m in (O, B):
    m.set_to = None
    def setter(uc, m=m): m.set_to = uc.reg_read(UC_ARM_REG_R2); return 0x55
    m.stub(RULE_SET, setter)
def rule(m, req, movie, mode, cur):
    m.clear(); m.set_to = None
    m.uc.mem_write(OBJ + 4, struct.pack('<I', CAPS))
    for o, v in ((0xf73, req), (0x74e, movie), (0x74f, mode), (0x753, cur)): m.uc.mem_write(CAPS + o, bytes([v]))
    try: r = m.call(RULE_FN, (OBJ,), count=2000)
    except Loop: return 'loops'
    return cur if r == 1 and m.set_to is None else m.set_to
for req, mode, cur in itertools.product((0, 1), range(9), (0, 1)):
    o_still, o_movie = rule(O, req, 0, mode, cur), rule(O, req, 1, mode, cur)
    b_still, b_movie = rule(B, req, 0, mode, cur), rule(B, req, 1, mode, cur)
    # The official rule never ends for a movie in B / T (7, 8): a state the official firmware never makes (a movie is P).
    check(o_movie == ('loops' if mode in (7, 8) else 1), f'official movie req {req} mode {mode} -> {o_movie}', 'iso-rule')
    check(b_still == o_still and b_movie == o_still, f'built req {req} mode {mode}: {b_still} {b_movie} official still {o_still}', 'iso-rule')

# --- 4. the Tv step's bulb decision ---------------------------------------------------------------------
PLAIN_STEP = btarget(off, BULB_STEP + 8)
for m in (O, B):
    m.stop(BULB_STEP + 0xc, 'bulb'); m.stop(PLAIN_STEP, 'plain')
for movie, sv in itertools.product((0, 1), (0, 1)):
    res = {}
    for m in (O, B):
        m.clear(); m.stub(IS_MOVIE, movie); m.stub(SV_AUTO_NOW, sv)
        m.uc.reg_write(UC_ARM_REG_R4, CAPS)
        uc = m.uc
        uc.reg_write(UC_ARM_REG_SP, STACK + 0x80000); uc.reg_write(UC_ARM_REG_LR, STOP)
        uc.emu_start(BULB_STEP - 4, STOP, count=1000)
        res[m is B] = m.log[-1] if m.log else None
    check(res[False] == ('bulb' if sv == 0 else 'plain'), f'official movie {movie} sv {sv}: {res[False]}', 'bulb-step')
    check(res[True] == ('plain' if movie or sv else 'bulb'), f'built movie {movie} sv {sv}: {res[True]}', 'bulb-step')
for m in (O, B):
    m.stubs.pop(IS_MOVIE, None); m.stubs.pop(SV_AUTO_NOW, None); m.stop_at.clear()

# --- 5, 6. the dials and the ISO button -----------------------------------------------------------------
def body_calls(image, fn):
    """bl targets from fn to the next function, and from appended code reached by branches out of it."""
    out, at, seen = set(), fn + 4, set()
    todo = [fn]
    while todo:
        at = todo.pop()
        if at in seen: continue
        seen.add(at)
        a = at + (4 if at == fn else 0)
        while True:
            x = w(image, a)
            if x == 0xe1a0c00d and a != at: break
            if is_branch(x):
                t = btarget(image, a)
                if (x >> 24) & 1: out.add(t)
                elif t >= BASE + len(off): todo.append(t)
            if a - at > 0x400 or (x & 0x0fffffff) == 0x012fff1e and x >> 28 == 0xe and at >= BASE + len(off): break
            a += 4
    return out
def native(image, t):
    x0, x1, x2 = w(image, t), w(image, t + 4), w(image, t + 8)
    return x0 == 0xe5903004 or x1 == 0xe12fff1e or x2 == 0xe12fff1e  # record getters; two-word accessors
def arm_handler(m, image, fn, values):
    for t in body_calls(image, fn):
        if t in SINGLE or t in (DISPATCH, DIAG) or native(image, t): continue
        m.stub(t, values.get(t, 0))
def run_handler(m, fn, regs):
    m.events = []
    m.uc.mem_write(OBJ + 0x900, struct.pack('<I', EV))
    m.call(fn, regs)
    return tuple(m.events)
def handler_case(m, image, fn, rec, mode, regs, extra=()):
    m.clear()
    m.uc.mem_write(m.objs['user'] + 4, struct.pack('<I', REC)); m.uc.mem_write(m.objs['capsref'], struct.pack('<I', CAPS))
    for o, v in rec.items(): m.uc.mem_write(REC + o, bytes([v]))
    arm_handler(m, image, fn, {CAPTURE_MODE: mode, SHIFT_OK: 1, **dict(extra)})
    return run_handler(m, fn, regs)
EXP_MODES = (0, 1, 2, 4, 5, 7, 8)
for name, fn in (('front', FRONT_FN), ('rear', REAR_FN), ('lever', LEVER_FN)):
    gate = 0
    for mode, d, iso, dialm in itertools.product(EXP_MODES, (0, 1), (0, 1), (0, 1)):
        rec = {0x2a: iso, 0x8c6: dialm, 0xb20: 1}
        regs = (0, OBJ + 0x900, gate, d)
        ev = {}
        for movie in (0, 1):
            for m, image in ((O, off), (B, img)):
                ev[(m is B, movie)] = handler_case(m, image, fn, {**rec, 0x44: movie}, mode, regs)
        os_, om, bs, bm = ev[(False, 0)], ev[(False, 1)], ev[(True, 0)], ev[(True, 1)]
        check(bs == os_, f'{name} built still mode {mode} d {d} iso {iso}: {bs} != {os_}', 'dials')
        if name == 'front':
            check(om == (os_ if iso else ()), f'front official movie mode {mode} iso {iso}: {om}', 'dials')
            check(bm == (om if mode == 0 else os_), f'front built movie mode {mode} iso {iso}: {bm} (still {os_}, movie {om})', 'dials')
        elif name == 'rear':
            check(om == (), f'rear official movie mode {mode}: {om}', 'dials')
            check(bm == os_, f'rear built movie mode {mode} iso {iso}: {bm} != {os_}', 'dials')
        else:
            check(om == ((0x3e,) if d else (0x3f,)) or iso, f'lever official movie mode {mode}: {om}', 'dials')
            check(bm == os_, f'lever built movie mode {mode} iso {iso}: {bm} != {os_}', 'dials')
        counts.setdefault('dial events (built movie)', set()).update(bm)
    # the snap-focus byte: a movie ignores it (built), as the camera's own movie test says
    if name == 'rear':
        for mode in EXP_MODES:
            a = handler_case(B, img, fn, {0x44: 1, 0xa40: 1, 0xa3c: 0, 0xb20: 1}, mode, (0, OBJ + 0x900, 0, 1))
            b = handler_case(B, img, fn, {0x44: 1, 0xb20: 1}, mode, (0, OBJ + 0x900, 0, 1))
            check(a == b, f'rear built movie snap byte, mode {mode}', 'dials')
for movie in (0, 1):
    for m, image in ((O, off), (B, img)):
        e = handler_case(m, image, ISO_FN, {0x44: movie}, 0, (OBJ + 0x900,))
        want = (0x45,) if (m is B or not movie) else ()
        check(e == want, f'ISO button {"built" if m is B else "official"} movie {movie}: {e}', 'iso-button')
counts['dial events (built movie)'] = sorted(hex(x) for x in counts.get('dial events (built movie)', ()))

# --- 7. the screen layout --------------------------------------------------------------------------------
VIEW = 0x70000000
def layout(m, layout_no, row, drow):
    placed = {}
    def setpos(uc):
        v = uc.reg_read(UC_ARM_REG_R0); x, y = struct.unpack('<ii', uc.mem_read(uc.reg_read(UC_ARM_REG_R1), 8))
        placed[(v - VIEW) // 0x100] = (x, y); return 0
    m.stub(SET_POSITION, setpos)
    m.clear()
    s = OBJ + 0x1000
    m.uc.mem_write(s + 0x2d0, bytes([layout_no])); m.uc.mem_write(s + 0x2d2, bytes([row])); m.uc.mem_write(s + 0x2d9, bytes([drow]))
    for k in range(48): m.uc.mem_write(s + 0x164 + 4 * k, struct.pack('<I', VIEW + 0x100 * (k + 2)))
    m.call(LAYOUT_FN, (s,))
    return placed
# The screen sets layout and row together (0x5317305C): a movie layout (1, 3) always with the movie row.
for L, drow in itertools.product(range(4), (0, 1)):
    row = L % 2
    o, b = layout(O, L, row, drow), layout(B, L, row, drow)
    if row == 0:
        check(o == b, f'layout {L} row {row} drow {drow} changed', 'screen')
        continue
    still = layout(O, L - 1, 0, drow)
    want = dict(o)
    for it in (30, 31, 32):
        if it in still: want[it] = still[it]
    check(b == want, f'layout {L} movie drow {drow}: {sorted(set(b.items()) ^ set(want.items()))}', 'screen')
    if drow == 0: check(all(it in b for it in (30, 31, 32)), f'layout {L}: 30..32 not placed', 'screen')

# --- 8. the texts' "movie" argument ------------------------------------------------------------------------
DATA = 0x60040000
for at, call, link in TEXTS:
    for flag in (0, 1):
        regs = {}
        for m, image in ((O, off), (B, img)):
            m.clear()
            m.uc.mem_write(DATA, bytes(0x2000)); m.uc.mem_write(DATA + 0x940, bytes([flag]))
            m.uc.mem_write(STACK + 0x80000 - 0x100, struct.pack('<16I', *([0] * 16)))
            for r in REGS: m.uc.reg_write(r, DATA)
            x = w(off, at)
            if x & 0xfffffff0 == 0xe1a02000: m.uc.reg_write(REGS[x & 15], flag)
            m.uc.reg_write(UC_ARM_REG_R11, STACK + 0x80000); m.uc.reg_write(UC_ARM_REG_SP, STACK + 0x7ff00)
            m.uc.emu_start(at, at + call, count=100)
            regs[m is B] = [m.uc.reg_read(r) for r in (UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3)]
        check(regs[False][2] == flag and regs[True][2] == 0, f'text argument at 0x{at:08x} flag {flag}: {regs}', 'texts')
        check(regs[False][:2] + regs[False][3:] == regs[True][:2] + regs[True][3:], f'text arguments at 0x{at:08x}', 'texts')
        check(w(img, at + call) == w(off, at + call), f'text call at 0x{at + call:08x}', 'texts')

# --- 9. the auto exposure's switch for a movie (official code) ------------------------------------------------
INFO = 0x60050000
dials = {}
for movie, mode in itertools.product((1, 0), (0, 1, 2, 3, 4, 5)):
    m = O
    m.clear(); m.uc.mem_write(INFO, bytes(0x1000))
    m.uc.mem_write(OBJ + 0x18, struct.pack('<I', INFO)); m.uc.mem_write(INFO + 0x3a, bytes([movie]))
    m.uc.mem_write(INFO + 0x8e, struct.pack('<H', mode))
    m.call(SWITCH_DIAL, (OBJ, mode), count=5000)
    dials[(movie, mode)] = (struct.unpack('<H', m.uc.mem_read(INFO + 0x122, 2))[0], m.uc.mem_read(INFO + 0x9b, 1)[0])
for mode, want in ((0, 0), (1, 1), (2, 2), (3, 0), (4, 4), (5, 5)):
    check(dials[(1, mode)][0] == want, f'AE dial for a movie in mode {mode}: {dials[(1, mode)]}', 'ae-dial')
check(dials[(1, 5)][1] == 1 and dials[(1, 0)][1] == 0, f'AE Sv manual: {dials}', 'ae-dial')

print(f'{rel}: exposure modes seen for stills {modes_seen}; AeSwitchDial 0x{SWITCH_DIAL:08x}, movie dials',
      {k[1]: v[0] for k, v in dials.items() if k[0] == 1})
print(f'{rel}: checks', {k: v for k, v in counts.items()})
print(f'{rel}: {"FAILED (" + str(failures) + ")" if failures else "all passed"}')
sys.exit(1 if failures else 0)
