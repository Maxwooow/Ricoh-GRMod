# SPDX-License-Identifier: GPL-2.0-only
"""Emulator check of GR Mod's film grain on GR III / IIIx (core/src/fw/gr3x/grain.ts, extra `filmGrain`).

    python3 tools/gr3extras/grain_check.py RELEASE OFFICIAL.rtos GRAIN.rtos BASE.rtos GRAIN_FILMS.rtos BASE_FILMS.rtos

RELEASE is 2.10, 2.20 or 2.21 (GR IIIx 1.60 / 1.70 / 1.71 are the same programs). GRAIN / BASE: round-10
builds without films, with and without `filmGrain`; GRAIN_FILMS / BASE_FILMS: the same with films (and
their halation). Development tool, not part of the program. Runs the built images' own code in Unicorn:

 1. The words: each grain build changes, against its base build, exactly the four words of grain.ts in
    the official image (the two calls of Granulation, the development step's `cmp r2,#0xb`, Execute's
    second word), the rest is appended; nothing in the image calls or points to Granulation any more.
 2. The camera's effect dispatcher (0x53680dc0), run whole with every call it makes answered by a stub
    (each call recorded with r0..r3 and its stack arguments): in the grain build with the picture's
    Grain Effect on (1, 2, 3), the calls and the result are those of the official image with Grain
    Effect off, and the official image's run with it on has the same calls plus the two of
    Granulation (the work-buffer query, then the run in place). Two set-ups: no work buffer asked
    for, and one asked for and given.
 3. The development step from its read of the frame's look (0x536db7f8, the films' adapter in the
    films builds) to the `beq` after the look compare, for looks 0..30, 60..90, 255, Grain Effect
    bytes 0..5 (record +0x795), stash words with and without old grain bits: every register, the
    flags and the RAM gap as in the base build, but the stash's bits 20..25: 25 written, 20 on for a
    black-and-white look (13..16) with Grain Effect 1..3, 21..22 its strength.
 4. The JPEG step, from Execute's entry to its third instruction, on synthetic YCbCr 4:2:2 pictures
    (a main picture, a screennail and a thumbnail in one configuration; several sizes and noise
    levels): the luminance is GR IV's grain model (tools/gr4v120/grain/model.py, its tables, GR III's
    width 6000) byte for byte when the stash says Grain Effect on, unchanged otherwise; the colour
    plane and every byte outside the planes unchanged; the heap given back; the registers at
    Execute + 8 as the official two instructions leave them. In the films build: with halation and
    grain the picture is the grain model applied to the build's own halation picture (the order:
    halation, then grain).
"""
import json, re, struct, sys
from pathlib import Path
import numpy as np
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE, UC_HOOK_MEM_WRITE
from unicorn.arm_const import *

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / 'tools/gr4v120/grain'))
import model  # noqa: E402

BASE = 0x53000000
rel, official, grain_path, base_path, grain_films_path, base_films_path = sys.argv[1:7]
TABLE = {'2.10': None, '2.20': 'core/src/fw/gr3x170/addresses.ts', '2.21': 'core/src/fw/gr3x171/addresses.ts'}[rel]
table = dict((int(a, 16), int(b, 16)) for a, b in re.findall(r'\[(0x[0-9a-f]{8}), (0x[0-9a-f]{8})\]', (REPO / TABLE).read_text())) if TABLE else None
adr = (lambda a: table[a]) if table else (lambda a: a)
OFF = open(official, 'rb').read()
IMG = {'grain': open(grain_path, 'rb').read(), 'base': open(base_path, 'rb').read(),
       'grain_films': open(grain_films_path, 'rb').read(), 'base_films': open(base_films_path, 'rb').read(), 'official': OFF}

GRANULATION, QUERY, RUN = adr(0x5367ad3c), adr(0x53680f2c), adr(0x5368104c)
# the dispatcher: from its two calls (the same code in every release; its first word and the next function's checked)
DISPATCH, DISPATCH_END = QUERY - (0x53680f2c - 0x53680dc0), RUN + (0x53681068 - 0x5368104c)
DEVELOP, DEV_SITE, DEV_BEQ = adr(0x536db7f8), adr(0x536db7fc), adr(0x536db800)
EXECUTE = adr(0x535047d4)
STASH = adr(0x55804378)
GAP = STASH - 8
WRITTEN, ON = 0x2000000, 0x100000
RAM, RAM_N = 0x55000000, 0x1000000
HEAP, HEAP_END = 0x58000000, 0x5C000000
STACK, STACK_TOP = 0x5E000000, 0x5E0F0000
STOP = 0x5F0F0000
CONFIG, PLANES = 0x5F000000, 0x60000000
OBJ, REC, ARG = 0x5D000000, 0x5D010000, 0x5D040000
R = [globals()['UC_ARM_REG_R%d' % i] for i in range(13)]

TABLES = (REPO / 'core/src/fw/gr4v120/aspect/grain-tables.ts').read_text()
AMP = np.array(json.loads(re.search(r'GRAIN_AMP: readonly number\[\] = (\[[^\]]*\])', TABLES).group(1)), dtype=np.uint8).reshape(3, 256)
OCT = json.loads(re.search(r'GRAIN_OCTAVES: readonly number\[\] = (\[[^\]]*\])', TABLES).group(1))
GAIN = np.array(json.loads(re.search(r'GRAIN_GAIN: readonly number\[\] = (\[[^\]]*\])', TABLES).group(1)), dtype=np.uint8)
MEDIUM = tuple(tuple(OCT[(4 + o) * 2:(4 + o) * 2 + 2]) for o in range(4))
model.FULL_WIDTH = 6000


class Fail(Exception):
    pass


def check(cond, what):
    if not cond:
        raise Fail(what)


word = lambda img, a: struct.unpack_from('<I', img, a - BASE)[0]


def branch(at, w):
    off = w & 0xFFFFFF
    return at + 8 + 4 * (off - 0x1000000 if off & 0x800000 else off)


movw = lambda w: ((w >> 4) & 0xF000) | (w & 0xFFF)


def machine(img):
    uc = Uc(UC_ARCH_ARM, UC_MODE_ARM)
    uc.mem_map(BASE, (len(img) + 0xFFFFF) & ~0xFFFFF)
    uc.mem_write(BASE, img)
    for a, n in ((RAM, RAM_N), (HEAP, HEAP_END - HEAP), (STACK, 0x100000), (OBJ, 0x100000), (CONFIG, 0x100000), (PLANES, 0x8000000)):
        uc.mem_map(a, n)
    # initialised RAM as the start-up copies it (the stack guard word the dispatcher reads is there)
    src, n = {'2.10': (0x5407b540, 0x3a080), '2.20': (0x5407b640, 0x3a0c0), '2.21': (0x54084640, 0x3a300)}[rel]
    uc.mem_write(RAM, img[src - BASE:src - BASE + n])
    uc.reg_write(UC_ARM_REG_C1_C0_2, uc.reg_read(UC_ARM_REG_C1_C0_2) | (0xF << 20))   # VFP on (the dispatcher loads a float)
    uc.reg_write(UC_ARM_REG_FPEXC, 0x40000000)
    return uc


# ------------------------------------------------------------------ 1. the words
def changed(img):
    n = len(OFF) & ~3
    a, b = np.frombuffer(OFF[:n], '<u4'), np.frombuffer(img[:n], '<u4')
    return set((BASE + 4 * np.nonzero(a != b)[0]).tolist())


def word_checks():
    sites = {QUERY, RUN, DEV_SITE, EXECUTE + 4}
    for g, b in (('grain', 'base'), ('grain_films', 'base_films')):
        d = changed(IMG[g]) ^ changed(IMG[b])
        check(d == sites, '%s: words changed against %s: %s' % (g, b, [hex(x) for x in sorted(d ^ sites)][:8]))
        for a in sites - {QUERY, RUN}:
            check(word(IMG[g], a) >> 24 == 0xEA, '%s: no branch at %#x' % (g, a))
        check(word(IMG[g], QUERY) == 0xE3A00001 and word(IMG[g], RUN) == 0xE3A00001, '%s: the calls of Granulation' % g)
        img = IMG[g]
        for off in range(0, len(img) - 3, 4):
            w = struct.unpack_from('<I', img, off)[0]
            at = BASE + off
            if (w & 0x0E000000) == 0x0A000000 and (w >> 28) != 0xF and branch(at, w) == GRANULATION:
                raise Fail('%s: %#x still calls Granulation' % (g, at))
            check(w != GRANULATION, '%s: a pointer to Granulation at %#x' % (g, at))
    print('words: the grain changes the four words of grain.ts (as built on both bases); nothing calls Granulation')


# ------------------------------------------------------------------ 2. the dispatcher
class Dispatch:
    def __init__(self, img):
        self.uc = machine(img)
        self.uc.hook_add(UC_HOOK_CODE, self._call)

    def _call(self, uc, at, size, _):
        if DISPATCH <= at < DISPATCH_END or at == STOP:
            return
        lr = uc.reg_read(UC_ARM_REG_LR)
        if not (DISPATCH <= lr < DISPATCH_END):
            return
        sp = uc.reg_read(UC_ARM_REG_SP)
        args = [uc.reg_read(R[i]) for i in range(4)] + list(struct.unpack('<3I', bytes(uc.mem_read(sp, 12))))
        self.calls.append((at, tuple(args)))
        # the work-buffer query of each step: the size at its accumulator (the stack argument the
        # dispatcher gives as fp-0x34)
        if self.need and at != GRANULATION:
            for a in args[4:]:
                if STACK <= a < STACK_TOP and a == self.fp - 0x34:
                    v = struct.unpack('<I', bytes(uc.mem_read(a, 4)))[0]
                    uc.mem_write(a, struct.pack('<I', max(v, self.need)))
        uc.reg_write(UC_ARM_REG_R0, 1)
        uc.reg_write(UC_ARM_REG_PC, lr)

    def run(self, grain, need):
        uc = self.uc
        self.calls, self.need = [], need
        params = OBJ + 0x1000
        uc.mem_write(OBJ, bytes(0x2000))
        uc.mem_write(params, struct.pack('<4h', 3, 2, grain, 1) + struct.pack('<f', 0.5))
        uc.mem_write(OBJ + 0x100, struct.pack('<13I', 0, 0xB0000000, 0xB1000000, 0, params, 0, 0, 0, 0, 0, 0, 0xB2000000, 0x10000))
        regs = [0x11000000 + i for i in range(13)]
        regs[0], regs[1], regs[2] = OBJ + 0x800, OBJ + 0x100, 0
        for i in range(13):
            uc.reg_write(R[i], regs[i])
        uc.reg_write(UC_ARM_REG_SP, STACK_TOP); uc.reg_write(UC_ARM_REG_LR, STOP)
        self.fp = STACK_TOP - 4
        uc.emu_start(DISPATCH, STOP, count=20000)
        check(uc.reg_read(UC_ARM_REG_PC) == STOP, 'dispatcher: did not return')
        return uc.reg_read(UC_ARM_REG_R0), self.calls


def dispatch_checks():
    check(word(OFF, DISPATCH) == 0xE1A0C00D and word(OFF, DISPATCH + 4) == 0xE92DDFF0 and word(OFF, DISPATCH_END) == 0xE1A0C00D, 'the dispatcher\'s bounds')
    off, gr = Dispatch(OFF), Dispatch(IMG['grain'])
    n = 0
    for need in (0, 0x400):
        r0, plain = off.run(0, need)
        check(GRANULATION not in [c for c, _ in plain], 'official, Grain Effect off: Granulation called')
        for g in (1, 2, 3):
            ro, with_grain = off.run(g, need)
            gran = [a for c, a in with_grain if c == GRANULATION]
            check(len(gran) == 2 and gran[0][4] == 0 and gran[1][1] == gran[1][2], 'official, Grain Effect %d: Granulation (query, run in place): %r' % (g, gran))
            check([x for x in with_grain if x[0] != GRANULATION] == plain and ro == r0, 'official: the other calls with Grain Effect %d' % g)
            rg, calls = gr.run(g, need)
            check(calls == plain and rg == r0, 'grain build, Grain Effect %d, buffer %#x: the calls are not those of Grain Effect off' % (g, need))
            n += 1
    print('dispatcher: with Grain Effect 1..3 the grain build makes the official calls of Grain Effect off (%d runs); the official run adds the two of Granulation' % n)
    return n


# ------------------------------------------------------------------ 3. the development step
LOOKS = list(range(0, 31)) + list(range(60, 91)) + [255]


def develop_run(uc, look, grain, old, flags):
    rec = bytearray(0x800); rec[0x77c] = look; rec[0x795] = grain; rec[0x786] = (look + grain) % 12
    uc.mem_write(REC, bytes(rec))
    regs = [0x1000 * (i + 1) + look for i in range(13)]; regs[3] = REC
    # r1: the step's argument + 0x8000 (its flag at +0x2ac: a picture being taken; read by halationAll's adapter)
    regs[1] = ARG; uc.mem_write(ARG, bytes(0x400)); uc.mem_write(ARG + 0x2ac, b'\x01')
    for i in range(13):
        uc.reg_write(R[i], regs[i])
    uc.reg_write(UC_ARM_REG_SP, STACK_TOP); uc.reg_write(UC_ARM_REG_LR, 0x5A5A5A5A)
    uc.reg_write(UC_ARM_REG_CPSR, 0x13 | (flags << 28))
    uc.mem_write(GAP, bytes(0x50))
    uc.mem_write(STASH, struct.pack('<I', old))
    uc.emu_start(DEVELOP, DEV_BEQ, count=2000)
    check(uc.reg_read(UC_ARM_REG_PC) == DEV_BEQ, 'development step: did not reach the beq')
    gap = list(struct.unpack('<20I', bytes(uc.mem_read(GAP, 0x50))))
    out = [uc.reg_read(R[i]) for i in range(13)] + [uc.reg_read(UC_ARM_REG_SP), uc.reg_read(UC_ARM_REG_LR), uc.reg_read(UC_ARM_REG_CPSR)]
    return out, gap


def develop_checks():
    n = 0
    for g, b in (('grain', 'base'), ('grain_films', 'base_films')):
        ug, ub = machine(IMG[g]), machine(IMG[b])
        for look in LOOKS:
            for grain in range(6):
                for old in (0, 0x3F00000 | 0x10011, 0xFFFFFFFF):
                    flags = (look + grain) & 15
                    og, gg = develop_run(ug, look, grain, old, flags)
                    ob, gb = develop_run(ub, look, grain, old, flags)
                    check(og == ob, '%s: registers / flags differ for look %d grain %d' % (g, look, grain))
                    i = 2
                    check(gg[:i] + gg[i + 1:] == gb[:i] + gb[i + 1:], '%s: RAM gap differs for look %d' % (g, look))
                    taken = og[2] & 0xFF           # the look as the camera takes it (a film as Standard)
                    want = WRITTEN
                    if 13 <= taken <= 16 and 1 <= grain <= 3:
                        want |= ON | ((3 - grain) << 21)
                    check(gg[2] & 0x3F00000 == want and gg[2] & ~0x3F00000 == gb[2] & ~0x3F00000,
                          '%s: look %d grain %d old %#x: stash %#x (base %#x)' % (g, look, grain, old, gg[2], gb[2]))
                    n += 1
    print('development step: %d cases in both builds: stash grain bits as expected, everything else as the base build' % n)
    return n


# ------------------------------------------------------------------ 4. the JPEG step
class Jpeg:
    def __init__(self, img):
        self.img = img
        stub = branch(EXECUTE + 4, word(img, EXECUTE + 4))
        check(word(img, stub) == 0xE92D500F, 'grain stub: push')
        self.ctx = movw(word(img, stub + 4)) | (movw(word(img, stub + 8)) << 16)
        w = lambda i: word(img, self.ctx + 4 * i)
        self.fns = [w(i) for i in range(5)]
        check(w(5) == STASH and w(9) == 6000 and w(10) == 0x324E5247, 'grain context: stash, width, magic')
        tab = w(6)
        check(img[tab - BASE:tab - BASE + 856] == AMP.tobytes() + bytes(OCT) + GAIN.tobytes() and w(7) == tab + 768 and w(8) == tab + 792, 'grain tables')
        self.uc = machine(img)
        self.uc.hook_add(UC_HOOK_CODE, self._fn, begin=min(self.fns), end=max(self.fns))

    def _fn(self, uc, at, size, _):
        if at not in self.fns:
            return
        ret = lambda v=None: (v is not None and uc.reg_write(UC_ARM_REG_R0, v), uc.reg_write(UC_ARM_REG_PC, uc.reg_read(UC_ARM_REG_LR)))
        cache, inval, clean, alloc, release = self.fns
        if at == cache:
            ret(0x12345678)
        elif at in (inval, clean):
            ret()
        elif at == alloc:
            n = uc.reg_read(UC_ARM_REG_R0)
            a = self.heap
            self.heap = (a + n + 63) & ~63
            check(self.heap <= HEAP_END, 'heap pool exhausted')
            uc.mem_write(a, bytes([0xA5]) * n)
            self.live[a] = n
            ret(a)
        elif at == release:
            p = uc.reg_read(UC_ARM_REG_R0)
            check(p in self.live, 'release of a block not given')
            del self.live[p]
            ret()

    def run(self, pics, stash, colour=True):
        uc = self.uc
        cfg = bytearray(0x100)
        at, layout = PLANES, []
        for n, (Y, C) in enumerate(pics):
            h, w = Y.shape
            stride = (w + 31) & ~31
            planes = np.full((2, h + 4, stride), 0x5A, dtype=np.uint8)
            planes[0, :h, :w] = Y; planes[1, :h, :w] = C
            uc.mem_write(at, planes.tobytes())
            desc = CONFIG + 0x400 + 0x40 * n
            uc.mem_write(desc, struct.pack('<B3xIIIHHHHHH4x', 1, at, at + planes[0].nbytes, 0, w, h, stride, h, 0, 0))
            struct.pack_into('<I', cfg, 0x3C + 4 * n, desc)
            layout.append((at, planes.shape, h, w, C))
            at += (planes.nbytes + 0xFFFF) & ~0xFFFF
        uc.mem_write(CONFIG, bytes(cfg))
        uc.mem_write(CONFIG + 0x800, struct.pack('<III', 0, 0, CONFIG))
        uc.mem_write(STASH, struct.pack('<I', stash))
        self.heap, self.live = HEAP, {}
        regs = [0xA0000000 + i for i in range(13)]
        regs[1] = CONFIG + 0x800
        for i in range(13):
            uc.reg_write(R[i], regs[i])
        uc.reg_write(UC_ARM_REG_SP, STACK_TOP); uc.reg_write(UC_ARM_REG_LR, STOP)
        writes = []
        spans = [(a, a + int(np.prod(s))) for a, s, *_ in layout]

        def on_write(uc_, access, addr, size, value, _):
            if any(a <= addr < b for a, b in spans) or STACK <= addr < STACK_TOP or any(a <= addr < a + n for a, n in self.live.items()):
                return
            writes.append(addr)
        hook = uc.hook_add(UC_HOOK_MEM_WRITE, on_write)
        uc.emu_start(EXECUTE, EXECUTE + 8, count=0)
        uc.hook_del(hook)
        check(uc.reg_read(UC_ARM_REG_PC) == EXECUTE + 8, 'the chain does not reach Execute + 8')
        o = [uc.reg_read(R[i]) for i in range(13)]
        check(o[:12] == regs[:12] and o[12] == STACK_TOP, 'registers at Execute + 8')
        check(uc.reg_read(UC_ARM_REG_SP) == STACK_TOP - 44 and uc.reg_read(UC_ARM_REG_LR) == STOP, 'sp, lr at Execute + 8')
        frame = struct.unpack('<11I', bytes(uc.mem_read(STACK_TOP - 44, 44)))
        check(list(frame[:10]) == regs[4:12] + [STACK_TOP, STOP], 'Execute\'s frame')
        check(not self.live, 'heap blocks not given back')
        check(not writes, 'writes outside the planes: %s' % [hex(a) for a in writes[:5]])
        outs = []
        for at, shape, h, w, C in layout:
            out = np.frombuffer(bytes(uc.mem_read(at, int(np.prod(shape)))), np.uint8).reshape(shape)
            rest = out.copy(); rest[0, :h, :w] = 0x5A; rest[1, :h, :w] = 0x5A
            check((rest == 0x5A).all(), 'wrote outside the picture')
            check(not colour or (out[1, :h, :w] == C).all(), 'colour plane changed')
            outs.append(out[0, :h, :w].copy())
        return outs


def picture(h, w, seed, noise=6.0):
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:h, 0:w]
    Y = (128 + 110 * np.sin(xx / w * 6.3) * np.cos(yy / h * 3.1) + rng.normal(0, noise, (h, w))).clip(0, 255).astype(np.uint8)
    Y[:, :8] = 0; Y[:, -8:] = 255
    C = rng.integers(0, 256, (h, w), dtype=np.uint8)
    return Y, C


def expect(pics):
    big = max((Y for Y, _ in pics), key=lambda y: y.shape[1])
    amp = model.auto_amp(AMP, GAIN, model.texture(big))
    return [model.apply(Y, amp, MEDIUM) for Y, _ in pics]


def jpeg_checks():
    n = 0
    j = Jpeg(IMG['grain'])
    on = lambda look=13, s=0: look | 0x10000 | WRITTEN | ON | (s << 21)
    for (h, w) in ((64, 6000), (240, 1600), (120, 160), (50, 3001)):
        for noise in ((0.0, 3.5) if w == 6000 else (0.0, 1.0, 3.5, 9.0)):
            pics = [picture(h, w, h + w, noise)]
            for st in (on(), on(14, 2), on(16, 1) & ~0x10000):
                got = j.run(pics, st)
                check(all((g == e).all() for g, e in zip(got, expect(pics))), '%dx%d noise %s: grain differs from the model' % (w, h, noise))
                check(any((g != p[0]).any() for g, p in zip(got, pics)), 'no grain')
                n += 1
            for st in (WRITTEN | 13 | 0x10000, ON | 13 | 0x10000, 0, 11 | 0x10000 | (2 << 8)):
                check((j.run(pics, st)[0] == pics[0][0]).all(), 'grain where there should be none: %#x' % st)
                n += 1
    for noise in (0.5, 4.0):
        pics = [picture(64, 6000, 4, noise), picture(120, 160, 3, 0.0), picture(240, 1280, 5, 1.0)]
        got = j.run(pics, on())
        check(all((g == e).all() for g, e in zip(got, expect(pics))), 'main, screennail, thumbnail')
        n += 1
    # the films build: halation (a film, level 2, red / white), then grain
    jf = Jpeg(IMG['grain_films'])
    pics = [picture(240, 1600, 7, 2.0)]
    for white in (0, 0x20000):
        hal = 32 | (2 << 8) | 0x10000 | white
        h_only = jf.run(pics, hal | WRITTEN, colour=False)[0]
        check((h_only != pics[0][0]).any(), 'films build: no halation')
        both = jf.run(pics, hal | WRITTEN | ON, colour=False)[0]
        check((both == expect([(h_only, pics[0][1])])[0]).all(), 'films build: halation then grain')
        n += 1
    print('JPEG step: %d cases: grain as the model (width 6000) when on, unchanged when off, halation first in the films build' % n)
    return n


try:
    rep = dict(release=rel)
    word_checks()
    if '--jpeg-only' not in sys.argv:
        rep['dispatcher'] = dispatch_checks()
        rep['develop'] = develop_checks()
    rep['jpeg'] = jpeg_checks()
    print(json.dumps(dict(ok=True, **rep)))
except Fail as e:
    sys.exit('FAIL: %s' % e)
