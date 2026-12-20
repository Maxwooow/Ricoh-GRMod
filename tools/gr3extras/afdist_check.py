#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Emulator check of the focus distance while autofocusing on GR III / IIIx (core/src/fw/gr3x/afdist.ts, extras'
`afDistance`; GR IV's module tools/afdist/afdist.c compiled with GR III's offsets by tools/gr3extras/afdist/gen.py).

    python3 tools/gr3extras/afdist_check.py RELEASE OFFICIAL.rtos BUILT.rtos [feet] [--without WITHOUT.rtos]

RELEASE is 2.10, 2.20 or 2.21 (GR IIIx 1.60 / 1.70 / 1.71 are the same programs); `feet` when the build also has
`distanceFeet`; WITHOUT is the same build without `afDistance` (then, inside the official image, the two builds differ
by the seven words below only, apart from branches whose appended target only moved). Development tool.

As GR IV's tools/afdist/check.py, in the built image, the camera's functions around the change replaced by recorders:
 1. The seven places changed (the scale's allocation, its constructor and destructor, the call that builds the
    shooting screen's views, the autofocus settings' case of the scale's function, its way out, the way out of the
    focus frames' function), each from the official word.
 1b. A new scale has the four added words cleared; the destructor frees the number's view through its deleting
    destructor, once, before the base destructor.
 2. The number's view when the screen has built its views (the camera's builder first, with its own arguments).
 3. The autofocus settings' case: with any of GR III's request bytes 8, 0xB, 0xD, 0x10, 0x11 the scale is shown;
    with none (or only 0xC, 9, 0xA, 0xE, 0xF) the camera's own test follows.
 4. The scale's way out: registers, stack and the camera's instruction kept; the number shown in the autofocus
    settings only, with its text, width and place under the scale in each layout.
 4b. The focus frames (GR III's views 61..86 in item 43): the number under the frame / an area's frames / the
    first face, over a frame near the bottom line, kept on the screen; the frames' function's way out.
 5. The texts, metres or feet.
 6. The camera's whole scale function (item 26) for a half-press in an autofocus setting, nothing asked for,
    manual focus, an item hidden, Focus 5..8; and the camera's whole frames function for its early way out and
    for "hidden".
 7. The camera's own view code (factory, AsciiView, SetText, Move, SetWidth, SetVisible, AddChild, the scale's
    constructor and destructor) with the module: a root view and a scale from the camera's factory, the number's
    view made as a type 0 text view, child of the root, set up, given a text, shown and moved; the scale's
    destructor frees the number. The text measuring (graphics engine) and operator new / delete are stubs.
"""
import os
import re
import struct
import sys
from unicorn import Uc, UcError, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE, UC_HOOK_INTR
from unicorn.arm_const import *

HERE = os.path.dirname(os.path.abspath(__file__))
TABLES = {'2.20': 'core/src/fw/gr3x170/addresses.ts', '2.21': 'core/src/fw/gr3x171/addresses.ts'}
RAMSPEC = {'2.10': (0x5407b540, 0x3a080), '2.20': (0x5407b640, 0x3a0c0), '2.21': (0x54084640, 0x3a300)}
args = [a for a in sys.argv[1:]]
WITHOUT = None
if '--without' in args:
    i = args.index('--without'); WITHOUT = args[i + 1]; del args[i:i + 2]
release, official_path, path = args[:3]
FEET = len(args) > 3 and args[3] == 'feet'
if release not in RAMSPEC: sys.exit('release: 2.10, 2.20 or 2.21')
amap = {}
if release != '2.10':
    src = open(os.path.join(HERE, '..', '..', TABLES[release])).read()
    amap = {int(a, 16): int(b, 16) for a, b in re.findall(r'\[(0x[0-9a-f]+), (0x[0-9a-f]+)\]', src)}
adr = lambda a: a if release == '2.10' else amap[a]
BASE = 0x53000000
img = open(path, 'rb').read()
off = open(official_path, 'rb').read()
u32 = lambda a, image=img: struct.unpack_from('<I', image, a - BASE)[0]


def target(a, image=img):
    w = u32(a, image)
    o = w & 0xffffff
    if o & 0x800000:
        o -= 0x1000000
    return a + 8 + o * 4


LV_BUILD_CALL, BUILD_VIEWS, LV_PLACES = adr(0x53173308), adr(0x5316cd28), adr(0x53b2fc5c)
SCALE_FN, SCALE_AF_CASE, SCALE_SHOW, SCALE_HIDE, SCALE_EXIT, SCALE_ALLOC = adr(0x53171bd4), adr(0x53171e74), adr(0x53171d24), adr(0x53171c6c), adr(0x53171bfc), adr(0x533addc4)
FOCUS_REQUESTS, REQUEST_C = adr(0x5320b73c), adr(0x532aee48)
FACTORY, ADD_CHILD, SET_VISIBLE, SET_TEXT, SET_ALIGN, SET_FONT, SET_EDGE, MOVE = (adr(a) for a in (0x533ad7f0, 0x533aba64, 0x533ad3c0, 0x53390ef8, 0x53390d94, 0x53390db0, 0x53390ff8, 0x533ac660))
SCALE_CTOR, SCALE_DTOR = adr(0x5339378c), adr(0x53393010)
SCALE_CTOR_CLEARS, SCALE_DTOR_BASE = adr(0x53393808), adr(0x53393118)
TEXT_WIDTH, SET_WIDTH, FRAMES_FN, FRAMES_EXIT = adr(0x53391648), adr(0x533ac8a0), adr(0x53174a58), adr(0x53174aa8)
# Read from the camera's own calls: the scale's update, the app, the model, the model asked before the update, the depth of field.
SCALE_UPDATE = target(SCALE_SHOW + 0xa0, off)
GET_APP, GET_MODEL = target(SCALE_FN + 0x44, off), target(SCALE_FN + 0x4c, off)
GET_Y, DOF_LIMIT = target(SCALE_SHOW + 0x18, off), target(SCALE_SHOW + 0x60, off)
FRAMES_MODEL, FRAMES_BUSY = target(FRAMES_FN + 0x34, off), target(FRAMES_FN + 0x68, off)
assert target(FRAMES_FN + 0x30, off) == GET_APP and target(SCALE_SHOW + 4, off) == FOCUS_REQUESTS and target(SCALE_FN + 0x58, off) == FOCUS_REQUESTS
NAMES = {FACTORY: 'factory', ADD_CHILD: 'add', SET_VISIBLE: 'visible', SET_TEXT: 'text', SET_ALIGN: 'align', SET_FONT: 'font', SET_EDGE: 'edge', MOVE: 'move',
         BUILD_VIEWS: 'build', SCALE_UPDATE: 'update', TEXT_WIDTH: 'width', SET_WIDTH: 'setwidth'}
TEXT_PX = 46
WIDE = TEXT_PX + 4
PLACED = 0x80000000
# GR III's shooting screen (afdist.ts): the record, the layout byte, the items.
REC, OBJ_AT, LAYOUT_AT = 0x4e8, 0x4e4, 0x2d0
FOCUS_AT, MM_AT, DISPLAY_AT = 0x958, 0x6c8, 0xb98
FRAMES_ITEM, FRAME_FIRST = 43, 61
VIEW = lambda i: 0x15c + 4 * i

failures = []


def check(ok, what):
    if not ok:
        failures.append(what)
        print('  FAIL', what)
    return ok


RET, STACK = 0x100, 0x600f0000
LV, INFO, SCALE, ROOT, TEXT, X, APP, MODEL, Y, VIEWS, OBJ = 0x5f000000, 0x5f002000, 0x5f004000, 0x5f005000, 0x5f006000, 0x5f007000, 0x5f008000, 0x5f009000, 0x5f00b000, 0x5f00c000, 0x5f00d000
HOLDER, FRAME = 0x5f010000, 0x5f020000


def new_uc(image):
    mu = Uc(UC_ARCH_ARM, UC_MODE_ARM)
    mu.mem_map(BASE, (len(image) + 0x1fffff) & ~0xfffff)
    mu.mem_write(BASE, image)
    src, n = RAMSPEC[release]
    mu.mem_map(0x55000000, 0x00900000)
    mu.mem_write(0x55000000, off[src - BASE:src - BASE + n])
    mu.reg_write(UC_ARM_REG_C1_C0_2, mu.reg_read(UC_ARM_REG_C1_C0_2) | (0xf << 20))
    mu.reg_write(UC_ARM_REG_FPEXC, 0x40000000)
    return mu


class Run:
    """One call into the built image; every call to one of the named camera functions is recorded and returns `returns`."""

    def __init__(self, focus=0, mm=1800, layout=0, requests=(), text=TEXT, shown_words=(None, 0xffffffff, 100, 0), display=0, frames=(), holder=(1, 0, 0), scale_visible=0):
        mu = new_uc(img)
        mu.mem_map(0x60000000, 0x100000)
        mu.mem_map(0x5f000000, 0x100000)
        mu.mem_map(0, 0x1000)
        self.mu, self.calls = mu, []
        self.returns = {FACTORY: TEXT, FOCUS_REQUESTS: X, GET_APP: APP, GET_MODEL: MODEL, GET_Y: Y, DOF_LIMIT: 1500, TEXT_WIDTH: TEXT_PX}
        w = lambda a, v: mu.mem_write(a, struct.pack('<I', v))
        w(LV + REC, INFO); w(LV + OBJ_AT, OBJ)
        mu.mem_write(LV + LAYOUT_AT, bytes([layout, display]))
        w(LV + VIEW(26), SCALE); w(LV + VIEW(0), ROOT)
        w(VIEWS, ROOT); w(VIEWS + 26 * 4, SCALE)
        mu.mem_write(INFO + FOCUS_AT, bytes([focus]))
        w(INFO + MM_AT, mm)
        mu.mem_write(INFO + DISPLAY_AT, bytes([2]))
        w(SCALE + 0x128, TEXT if shown_words[0] is None else shown_words[0]); w(SCALE + 0x12c, shown_words[1]); w(SCALE + 0x130, shown_words[2]); w(SCALE + 0x134, shown_words[3])
        mu.mem_write(SCALE + 0x9e, bytes([scale_visible]))
        w(LV + VIEW(FRAMES_ITEM), HOLDER)
        mu.mem_write(HOLDER + 0x9e, bytes([holder[0]])); mu.mem_write(HOLDER + 0x20, struct.pack('<4i', holder[1], holder[2], 720, 480))
        for i in range(26):
            w(LV + VIEW(FRAME_FIRST + i), FRAME + 0x1000 * i)
        for i, x, y, fw, fh, kind in frames:
            mu.mem_write(FRAME + 0x1000 * i + 0x20, struct.pack('<4i', x, y, fw, fh))
            mu.mem_write(FRAME + 0x1000 * i + 0x9e, b'\x01'); mu.mem_write(FRAME + 0x1000 * i + 0xee, bytes([kind]))
        if text != TEXT:
            w(SCALE + 0x128, text)
        for byte in requests:
            mu.mem_write(X + byte, b'\x01')
        mu.hook_add(UC_HOOK_CODE, self._hook)

    def _hook(self, uc, addr, size, ud):
        if addr in NAMES or addr in self.returns:
            r = [uc.reg_read(x) for x in (UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3)]
            if addr in NAMES:
                name = NAMES[addr]
                if name == 'text':
                    r[1] = bytes(uc.mem_read(r[1], 16)).split(b'\0')[0].decode()
                elif name == 'move':
                    r[1] = struct.unpack('<2i', bytes(uc.mem_read(r[1], 8)))
                elif name == 'factory':
                    r[0] = struct.unpack('<B3x4i', bytes(uc.mem_read(r[0], 20)))
                elif name == 'update':
                    r += list(struct.unpack('<3I', bytes(uc.mem_read(uc.reg_read(UC_ARM_REG_SP), 12))))
                n = {'factory': 1, 'add': 2, 'visible': 2, 'text': 2, 'align': 2, 'font': 3, 'edge': 2, 'move': 2, 'build': 4, 'update': 7, 'width': 1, 'setwidth': 2}[name]
                self.calls.append((name, *r[:n]))
            uc.reg_write(UC_ARM_REG_R0, self.returns.get(addr, 0))
            uc.reg_write(UC_ARM_REG_PC, uc.reg_read(UC_ARM_REG_LR))

    def go(self, start, stop, regs=(), count=200000):
        mu = self.mu
        mu.reg_write(UC_ARM_REG_SP, STACK)
        mu.reg_write(UC_ARM_REG_LR, RET)
        for r, v in regs:
            mu.reg_write(r, v)
        try:
            mu.emu_start(start, stop, count=count)
        except UcError as e:
            self.calls.append(('error', str(e), hex(mu.reg_read(UC_ARM_REG_PC))))
        return mu.reg_read(UC_ARM_REG_PC)

    def reg(self, r):
        return self.mu.reg_read(r)

    def word(self, a):
        return struct.unpack('<I', bytes(self.mu.mem_read(a, 4)))[0]


print(f'focus distance while autofocusing, GR III {release}{", feet" if FEET else ""}: {path}')

# 1. the places
SITES = {SCALE_ALLOC: 0xe3a00f4a, SCALE_CTOR_CLEARS: 0xe58450ec, SCALE_DTOR_BASE: 0xe1a00004, LV_BUILD_CALL: None, SCALE_AF_CASE: 0xe1a00009, SCALE_EXIT: 0xe24bc030, FRAMES_EXIT: 0xe51b2030}
for a, word in SITES.items():
    check(u32(a, off) == (word if word is not None else u32(a, off)) and (word is not None or target(a, off) == BUILD_VIEWS), f'the official word at {a:#x}')
check(u32(SCALE_ALLOC) == 0xe3a00f4e, f'the scale is allocated with 0x138 bytes: {u32(SCALE_ALLOC):#x}')
check(u32(LV_BUILD_CALL) >> 24 == 0xeb and all(u32(a) >> 24 == 0xea for a in (SCALE_AF_CASE, SCALE_EXIT, FRAMES_EXIT, SCALE_CTOR_CLEARS, SCALE_DTOR_BASE)), 'the six branches')
CREATE, ASKED, NUMBER, UNDER, CLEARS, FREES = (target(a) for a in (LV_BUILD_CALL, SCALE_AF_CASE, SCALE_EXIT, FRAMES_EXIT, SCALE_CTOR_CLEARS, SCALE_DTOR_BASE))
check(all(a >= BASE + len(off) for a in (CREATE, ASKED, NUMBER, UNDER, CLEARS, FREES)), 'the stubs are appended code')
if WITHOUT:
    base = open(WITHOUT, 'rb').read()

    def moved(i):
        x, y = struct.unpack_from('<I', base, i)[0], struct.unpack_from('<I', img, i)[0]
        return x >> 24 == y >> 24 and (x >> 25) & 7 == 5 and min(target(BASE + i, base), target(BASE + i, img)) >= BASE + len(off)
    only = sorted(BASE + i for i in range(0, len(off), 4) if base[i:i + 4] != img[i:i + 4] and not moved(i))
    check(only == sorted(SITES), f'against the build without it, inside the official image only the seven words differ: {[hex(x) for x in only]}')
print('  the seven places changed')


def until(r, start, stop, regs):
    hit = {'at': False}
    r.mu.hook_add(UC_HOOK_CODE, lambda uc, a, s, ud: (hit.__setitem__('at', True), uc.emu_stop()) if a == stop else None)
    r.go(start, 0, regs, count=200)
    return hit['at']


# 1b. a new scale; a scale freed
r = Run(shown_words=(0xdeadbeef, 0xdeadbeef, 0xdeadbeef, 0xdeadbeef))
r.mu.mem_write(SCALE + 0xec, struct.pack('<I', 0xdeadbeef))
ok = until(r, CLEARS, SCALE_CTOR_CLEARS + 4, [(UC_ARM_REG_R4, SCALE), (UC_ARM_REG_R5, 0), (UC_ARM_REG_R6, 0x66), (UC_ARM_REG_R7, 0x77), (UC_ARM_REG_R8, 0x14)])
check(ok and [r.word(SCALE + o) for o in (0xec, 0x128, 0x12c, 0x130, 0x134)] == [0, 0, 0, 0, 0] and [r.reg(x) for x in (UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6, UC_ARM_REG_R7, UC_ARM_REG_R8)] == [SCALE, 0, 0x66, 0x77, 0x14],
      'a new scale: the camera\'s store and the four words cleared')
VT, DELETE = 0x5f00e000, 0x5f00f000
for text in (TEXT, 0):
    r = Run(text=text) if text else Run(shown_words=(0, 0, 0, 0))
    r.mu.mem_write(TEXT, struct.pack('<I', VT)); r.mu.mem_write(VT, struct.pack('<2I', 0x5f00f800, DELETE))
    r.mu.mem_write(DELETE, struct.pack('<I', 0xe12fff1e))
    freed = []
    r.mu.hook_add(UC_HOOK_CODE, lambda uc, a, s, ud: freed.append(uc.reg_read(UC_ARM_REG_R0)) if a == DELETE else None)
    ok = until(r, FREES, SCALE_DTOR_BASE + 4, [(UC_ARM_REG_R4, SCALE)])
    check(ok and freed == ([TEXT] if text else []) and r.reg(UC_ARM_REG_R0) == SCALE and r.reg(UC_ARM_REG_R4) == SCALE and r.word(SCALE + 0x128) == 0 and r.reg(UC_ARM_REG_SP) == STACK,
          f'a scale freed {"with" if text else "without"} a number: {[hex(x) for x in freed]}')
print('  a new scale has no number; the destructor frees the number\'s view once, then the camera\'s base destructor')

# 2. the number's view
r = Run()
pc = r.go(CREATE, RET, [(UC_ARM_REG_R0, LV), (UC_ARM_REG_R1, VIEWS), (UC_ARM_REG_R2, 0x1234), (UC_ARM_REG_R3, 0x5d), (UC_ARM_REG_R4, 0x44444444)])
want = [('build', LV, VIEWS, 0x1234, 0x5d), ('factory', (0, 0, 0, 100, 20)), ('add', ROOT, TEXT), ('align', TEXT, 1), ('font', TEXT, 0x14, 0x14), ('edge', TEXT, 1), ('visible', TEXT, 0)]
check(pc == RET and r.calls == want and r.reg(UC_ARM_REG_SP) == STACK and r.reg(UC_ARM_REG_R4) == 0x44444444, f'the view is made: {r.calls}')
check((r.word(SCALE + 0x128), r.word(SCALE + 0x12c), r.word(SCALE + 0x130), r.word(SCALE + 0x134)) == (TEXT, 0xffffffff, 100, 0), 'its address, "nothing shown yet", its width, "not placed"')
r = Run()
r.returns[FACTORY] = 0
pc = r.go(CREATE, RET, [(UC_ARM_REG_R0, LV), (UC_ARM_REG_R1, VIEWS)])
check(pc == RET and r.calls[-1][0] == 'factory' and r.word(SCALE + 0x128) == 0, f'no view from the factory: nothing more: {r.calls}')
print('  the number\'s view: made after the camera\'s own views, child of the root, hidden')

# 3. the autofocus settings' case
for requests, shows in (((), False), ((8,), True), ((0xb,), True), ((0xd,), True), ((0x10,), True), ((0x11,), True), ((0xc,), False), ((9,), False), ((0xa,), False), ((0xe,), False), ((0xf,), False), ((0x12,), False), ((8, 0x11), True)):
    stops = {SCALE_SHOW: True, SCALE_AF_CASE + 4: False}
    r2 = Run(requests=requests)
    r2.mu.hook_add(UC_HOOK_CODE, lambda uc, a, s, ud: uc.emu_stop() if a in stops else None)
    r2.go(ASKED, 0, [(UC_ARM_REG_R9, APP)], count=40)
    at = r2.reg(UC_ARM_REG_PC)
    check(stops.get(at) is shows and (shows or r2.reg(UC_ARM_REG_R0) == APP), f'request bytes {requests}: {"the scale" if shows else "the camera\'s own test"} ({at:#x})')
print('  the autofocus settings: the scale with the half-press or another request; else the camera\'s own test (byte 0xC)')


# 4. the way out
def out(shown, **kw):
    r = Run(**kw)
    regs = [(UC_ARM_REG_R4, LV), (UC_ARM_REG_R5, shown), (UC_ARM_REG_R6, SCALE), (UC_ARM_REG_R11, STACK + 0x40), (UC_ARM_REG_R7, 0x77), (UC_ARM_REG_R8, 0x88), (UC_ARM_REG_R9, 0x99), (UC_ARM_REG_R10, 0xaa)]
    stop = {'hit': False}
    r.mu.hook_add(UC_HOOK_CODE, lambda uc, a, s, ud: (stop.__setitem__('hit', True), uc.emu_stop()) if a == SCALE_EXIT + 4 else None)
    r.go(NUMBER, 0, regs)
    ok = stop['hit'] and r.reg(UC_ARM_REG_R12) == STACK + 0x40 - 0x30 and r.reg(UC_ARM_REG_SP) == STACK and \
        [r.reg(x) for x in (UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6, UC_ARM_REG_R7, UC_ARM_REG_R8, UC_ARM_REG_R9, UC_ARM_REG_R10, UC_ARM_REG_R11)] == [LV, shown, SCALE, 0x77, 0x88, 0x99, 0xaa, STACK + 0x40]
    return ok, r


place = lambda x, y: PLACED | y << 16 | x
ok, r = out(1, focus=0, mm=1800)
first = '5.9FT' if FEET else '1.8M'
check(ok and r.calls == [('text', TEXT, first), ('width', TEXT), ('setwidth', TEXT, WIDE), ('move', TEXT, (2, 362)), ('visible', TEXT, 1)] and
      (r.word(SCALE + 0x12c), r.word(SCALE + 0x130), r.word(SCALE + 0x134)) == (1800, WIDE, place(2, 362)), f'shown in an autofocus setting: {r.calls}')
ok, r = out(1, focus=0, mm=1800, shown_words=(None, 1800, WIDE, place(2, 362)))
check(ok and r.calls == [('visible', TEXT, 1)], f'the same distance and place again: only shown: {r.calls}')
ok, r = out(1, focus=0, mm=1800, shown_words=(None, 1800, WIDE, place(2, 362)), layout=2)
check(ok and r.calls == [('move', TEXT, (2, 258)), ('visible', TEXT, 1)], f'layout 2 (the scale at 0,280): over the scale: {r.calls}')
ok, r = out(1, focus=0, mm=1800, shown_words=(None, 1800, WIDE, place(2, 362)), layout=1)
check(ok and r.calls == [('visible', TEXT, 1)], f'layout 1 (the scale at 0,160 as in 0): {r.calls}')
ok, r = out(1, focus=0, mm=900, shown_words=(None, 1800, WIDE, place(2, 362)))
check(ok and [c[0] for c in r.calls] == ['text', 'width', 'visible'], f'another distance, the same width: the text alone: {r.calls}')
ok, r = out(0, focus=0)
check(ok and r.calls == [('visible', TEXT, 0)], f'the scale hidden: the number hidden: {r.calls}')
for focus in range(16):
    ok, r = out(1, focus=focus, mm=900)
    af = focus <= 4 or focus in (14, 15)
    check(ok and (r.calls[-1] == ('visible', TEXT, 1 if af else 0)) and (af or len(r.calls) == 1), f'Focus {focus}: the number {"shown" if af else "hidden"}: {r.calls}')
for text in (0, 0x1234, TEXT + 1):
    ok, r = out(1, focus=0, text=text)
    check(ok and r.calls == [], f'no view kept ({text:#x}): nothing: {r.calls}')
print('  the way out: registers, stack and the camera\'s instruction kept; the number with the scale in the autofocus settings')


# 4b. the focus frames
def moved_to(r):
    m = [c[2] for c in r.calls if c[0] == 'move']
    return m[-1] if m else None


AREA = 0x1b
CASES = [
    ('one frame in the middle', [(0, 320, 200, 80, 80, 3)], (1, 0, 0), (360 - WIDE // 2, 284)),
    ('the frame is not the first view', [(7, 100, 100, 60, 40, 1)], (1, 0, 0), (130 - WIDE // 2, 144)),
    ('the several frames of an area in focus', [(0, 200, 150, 60, 60, AREA), (1, 260, 150, 60, 60, AREA), (2, 200, 210, 60, 60, AREA), (3, 260, 210, 60, 60, AREA)], (1, 0, 0), (260 - WIDE // 2, 274)),
    ('faces: the first frame alone', [(0, 400, 100, 120, 120, 2), (1, 100, 300, 60, 60, 0x16)], (1, 0, 0), (460 - WIDE // 2, 224)),
    ('the target (view 86)', [(25, 326, 206, 68, 68, 0)], (1, 0, 0), (360 - WIDE // 2, 278)),
    ('near the bottom line: over the frame', [(0, 320, 350, 80, 80, 3)], (1, 0, 0), (360 - WIDE // 2, 326)),
    ('at the left edge', [(0, 0, 200, 30, 30, 3)], (1, 0, 0), (0, 234)),
    ('at the right edge', [(0, 690, 200, 30, 30, 3)], (1, 0, 0), (720 - WIDE, 234)),
    ('the frames\' view somewhere else', [(0, 320, 200, 80, 80, 3)], (1, 10, 20), (370 - WIDE // 2, 304)),
    ('the frames\' view hidden: under the scale', [(0, 320, 200, 80, 80, 3)], (0, 0, 0), (2, 362)),
]
for name, frames, holder, at in CASES:
    ok, r = out(1, focus=0, mm=1800, frames=frames, holder=holder)
    check(ok and moved_to(r) == at and r.calls[-1] == ('visible', TEXT, 1) and r.word(SCALE + 0x134) == place(*at), f'{name}: {moved_to(r)} (expected {at})')


def frames_out(scale_visible, **kw):
    r = Run(scale_visible=scale_visible, **kw)
    canary = 0x5f00a000
    r.mu.mem_write(STACK + 0x40 - 0x30, struct.pack('<I', 0xc0ffee11))
    regs = [(UC_ARM_REG_R4, canary), (UC_ARM_REG_R5, LV), (UC_ARM_REG_R6, 0x66), (UC_ARM_REG_R7, HOLDER), (UC_ARM_REG_R8, 0x88), (UC_ARM_REG_R9, 0x99), (UC_ARM_REG_R10, 0xaa), (UC_ARM_REG_R11, STACK + 0x40)]
    stop = {'hit': False}
    r.mu.hook_add(UC_HOOK_CODE, lambda uc, a, s, ud: (stop.__setitem__('hit', True), uc.emu_stop()) if a == FRAMES_EXIT + 4 else None)
    r.go(UNDER, 0, regs)
    ok = stop['hit'] and r.reg(UC_ARM_REG_R2) == 0xc0ffee11 and r.reg(UC_ARM_REG_SP) == STACK and \
        [r.reg(x) for x in (UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6, UC_ARM_REG_R7, UC_ARM_REG_R8, UC_ARM_REG_R9, UC_ARM_REG_R10, UC_ARM_REG_R11)] == [canary, LV, 0x66, HOLDER, 0x88, 0x99, 0xaa, STACK + 0x40]
    return ok, r


one = [(0, 320, 200, 80, 80, 3)]
ok, r = frames_out(1, focus=0, mm=1800, frames=one, shown_words=(None, 1800, WIDE, place(2, 362)))
check(ok and r.calls == [('move', TEXT, (360 - WIDE // 2, 284)), ('visible', TEXT, 1)], f'the frames placed, the scale shown: the number under the frame: {r.calls}')
ok, r = frames_out(1, focus=0, mm=1800, shown_words=(None, 1800, WIDE, place(360 - WIDE // 2, 284)))
check(ok and r.calls == [('move', TEXT, (2, 362)), ('visible', TEXT, 1)], f'no frame any more: back under the scale: {r.calls}')
ok, r = frames_out(0, focus=0, mm=1800, frames=one)
check(ok and r.calls == [('visible', TEXT, 0)], f'the scale not shown: the number hidden: {r.calls}')
ok, r = frames_out(1, focus=9, mm=1800, frames=one)
check(ok and r.calls == [('visible', TEXT, 0)], f'manual focus: no number: {r.calls}')
for shown, busy, want in ((1, 1, [('move', TEXT, (360 - WIDE // 2, 284)), ('visible', TEXT, 1)]), (0, 0, [('visible', HOLDER, 0), ('move', TEXT, (360 - WIDE // 2, 284)), ('visible', TEXT, 1)])):
    r = Run(scale_visible=1, focus=0, mm=1800, frames=one, shown_words=(None, 1800, WIDE, place(2, 362)))
    r.returns[FRAMES_MODEL] = MODEL; r.returns[FRAMES_BUSY] = busy
    pc = r.go(FRAMES_FN, RET, [(UC_ARM_REG_R0, LV), (UC_ARM_REG_R1, FRAMES_ITEM), (UC_ARM_REG_R2, shown), (UC_ARM_REG_R4, 0x44), (UC_ARM_REG_R5, 0x55)])
    check(pc == RET and r.calls == want and r.reg(UC_ARM_REG_SP) == STACK and (r.reg(UC_ARM_REG_R4), r.reg(UC_ARM_REG_R5)) == (0x44, 0x55), f'the frames\' whole function ({"its early way out" if busy else "hidden"}): {r.calls}')
print('  the focus frames: the number under the frame (an area\'s together, of faces the first), over it near the bottom, kept on the screen')

# 5. the texts
METRES = {0: '0.00M', 60: '0.06M', 300: '0.30M', 345: '0.35M', 994: '0.99M', 995: '1.0M', 1800: '1.8M', 9949: '9.9M', 9950: '10M', 12400: '12M', 29999: '30M', 30000: 'INF', 0xffffffff: 'INF'}
FEET_TEXTS = {60: '2.4IN', 300: '11.8IN', 305: '1.0FT', 1000: '3.3FT', 1800: '5.9FT', 3033: '10FT', 12400: '41FT', 30000: 'INF'}
for mm, text in (FEET_TEXTS if FEET else METRES).items():
    ok, r = out(1, focus=0, mm=mm, shown_words=(None, 1, WIDE, 0))
    check(ok and r.calls[:1] == [('text', TEXT, text)], f'{mm} mm: {r.calls[:1]} (expected {text})')
print(f'  the texts: {len(FEET_TEXTS if FEET else METRES)} distances')


# 6. the scale's whole function (the camera's code)
def whole(shown, focus, requests, display=0, mm=1800):
    r = Run(focus=focus, mm=mm, requests=requests, display=display)
    r.go(SCALE_FN, RET, [(UC_ARM_REG_R0, LV), (UC_ARM_REG_R1, 26), (UC_ARM_REG_R2, shown)])
    upd = [c for c in r.calls if c[0] == 'update']
    vis = [c for c in r.calls if c[0] == 'visible']
    return r, upd, vis, [c for c in r.calls if c[0] in ('text', 'move', 'error')]


r, upd, vis, rest = whole(1, 0, (8,))
check(r.reg(UC_ARM_REG_PC) == RET and len(upd) == 1 and upd[0][1:3] == (SCALE, 1800) and vis == [('visible', TEXT, 1), ('visible', SCALE, 1)] and ('text', TEXT, first) in rest and not any(c[0] == 'error' for c in rest),
      f'half-press in an autofocus setting: the scale updated with the record\'s distance and shown, the number with it: {r.calls}')
for req in ((0xb,), (0x10,), (0x11,)):
    r, upd, vis, rest = whole(1, 14, req)
    check(r.reg(UC_ARM_REG_PC) == RET and len(upd) == 1 and vis == [('visible', TEXT, 1), ('visible', SCALE, 1)], f'Focus 14, request {req}: shown: {r.calls}')
r, upd, vis, rest = whole(1, 0, ())
check(r.reg(UC_ARM_REG_PC) == RET and upd == [] and vis == [('visible', TEXT, 0), ('visible', SCALE, 0)] and rest == [], f'an autofocus setting, nothing asked for: both hidden: {r.calls}')
r, upd, vis, rest = whole(1, 9, ())
check(r.reg(UC_ARM_REG_PC) == RET and len(upd) == 1 and vis == [('visible', TEXT, 0), ('visible', SCALE, 1)] and rest == [], f'manual focus: the scale as the camera shows it, no number: {r.calls}')
r, upd, vis, rest = whole(0, 0, (8,))
check(r.reg(UC_ARM_REG_PC) == RET and upd == [] and vis == [('visible', TEXT, 0), ('visible', SCALE, 0)], f'the item hidden by the screen: both hidden: {r.calls}')
for focus in (5, 6, 7, 8):
    r, upd, vis, rest = whole(1, focus, (8,))
    check(r.reg(UC_ARM_REG_PC) == RET and upd == [] and vis == [('visible', TEXT, 0), ('visible', SCALE, 0)], f'Focus {focus} (never a scale): both hidden: {r.calls}')
print('  the scale\'s function: half-press in an autofocus setting shows the scale with the record\'s distance and the number; nothing asked: hidden; manual focus: the scale alone')

# 7. the camera's own view code
mu = new_uc(img)
HEAP0 = 0x5f400000
mu.mem_map(0x5f000000, 0x1000000)
mu.mem_map(0, 0x1000)
mu.mem_map(0x60000000, 0x100000)
heap = [HEAP0]
freed = []
# operator new / delete, malloc / free all ask the allocator object (0x536ABF18 with 2 on 2.10) for its functions: here
# an allocator whose alloc takes from a bump heap and whose free records the pointer.
NEW = target(SCALE_ALLOC + 4, off)
GET_ALLOCATOR = target(NEW + 0x18, off)
ALLOCATOR, ALLOCATOR_VT, A_ALLOC, A_FREE = 0x5f300000, 0x5f300100, 0x5f300200, 0x5f300300
stubs = {GET_ALLOCATOR: 'allocator', A_ALLOC: 'alloc', A_FREE: 'free', TEXT_WIDTH: 'width'}


def view_hook(uc, a, size, ud):
    name = stubs.get(a)
    if name is None:
        return
    if name == 'allocator':
        res = ALLOCATOR
    elif name == 'alloc':
        n = uc.reg_read(UC_ARM_REG_R1); p = heap[0]; heap[0] += (n + 15) & ~15
        uc.mem_write(p, b'\xa5' * n); res = p  # not cleared, as the camera's heap
    elif name == 'free':
        freed.append(uc.reg_read(UC_ARM_REG_R1)); res = 0
    elif name == 'width':
        res = TEXT_PX
    uc.reg_write(UC_ARM_REG_R0, res)
    uc.reg_write(UC_ARM_REG_PC, uc.reg_read(UC_ARM_REG_LR))


mu.mem_write(ALLOCATOR, struct.pack('<I', ALLOCATOR_VT)); mu.mem_write(ALLOCATOR_VT, struct.pack('<4I', A_FREE, A_FREE, A_ALLOC, A_FREE))
mu.hook_add(UC_HOOK_CODE, view_hook)
svcs = []
mu.hook_add(UC_HOOK_INTR, lambda uc, n, ud: (svcs.append(n), uc.reg_write(UC_ARM_REG_R0, 0)))  # the OS's calls (locks): answered 0
errors = []


def call(f, *a):
    regs = (UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3)
    for r_, v in zip(regs, a):
        mu.reg_write(r_, v)
    mu.reg_write(UC_ARM_REG_SP, STACK); mu.reg_write(UC_ARM_REG_LR, RET)
    try:
        mu.emu_start(f, RET, count=2000000)
    except UcError as e:
        errors.append((hex(f), str(e), hex(mu.reg_read(UC_ARM_REG_PC))))
    return mu.reg_read(UC_ARM_REG_R0)


def desc(t, x, y, w, h):
    p = 0x5f200000
    mu.mem_write(p, struct.pack('<B3x4i', t, x, y, w, h)); return p


rd = lambda a: struct.unpack('<I', bytes(mu.mem_read(a, 4)))[0]
rb = lambda a: bytes(mu.mem_read(a, 1))[0]
root = call(FACTORY, desc(1, 0, 0, 720, 480))
scale = call(FACTORY, desc(4, 0, 0, 60, 200))
check(not errors and root and scale, f'the camera\'s factory makes a root view and a scale: {errors}')
check([rd(scale + o) for o in (0x128, 0x12c, 0x130, 0x134)] == [0, 0, 0, 0], f'a new scale from the factory (its memory filled with 0xA5): the four words cleared by the constructor: {[hex(rd(scale + o)) for o in (0xec, 0x128, 0x12c, 0x130, 0x134)]}')
views = 0x5f210000
mu.mem_write(views, struct.pack('<I', root)); mu.mem_write(views + 26 * 4, struct.pack('<I', scale))
ctx = None
for a in range(CREATE, CREATE + 0x30, 4):
    w = u32(a)
    if (w & 0xfff0f000) == 0xe3000000: lo = ((w >> 4) & 0xf000) | (w & 0xfff)
    if (w & 0xfff0f000) == 0xe3400000: ctx = lo | ((((w >> 4) & 0xf000) | (w & 0xfff)) << 16)
module = target(CREATE + 0x1c)
assert u32(CREATE + 0x1c) >> 24 == 0xeb
check(ctx and u32(ctx) == 0x41464453 and [u32(ctx + 4 * k) for k in range(1, 13) if k != 10] == [FACTORY, ADD_CHILD, SET_VISIBLE, SET_TEXT, SET_ALIGN, SET_FONT, SET_EDGE, MOVE, LV_PLACES, TEXT_WIDTH, SET_WIDTH] and u32(ctx + 40) == (1 if FEET else 0),
      'the module\'s context: the camera\'s functions of this release')
call(module, ctx, 0, views, 0)
text = rd(scale + 0x128)
check(not errors and text and rd(text + 4) == root, f'the number\'s view: made by the camera\'s factory, child of the root: {text:#x} {errors}')
# AsciiView: the factory's type 0 is the view the screen's own small texts are (view 8 of the table)
small = call(FACTORY, desc(0, 0, 0, 80, 20))
check(rd(text) == rd(small) and rd(text) != rd(root) and rd(text) != rd(scale), f'a text view (the vtable of the factory\'s type 0): {rd(text):#x}')
check((rb(text + 0xec), rb(text + 0x108), rb(text + 0x109), rb(text + 0xf4), rb(text + 0x9e)) == (1, 20, 20, 1, 0), 'set up as the screen\'s small text, hidden')
lv, info = 0x5f220000, 0x5f230000
holder = call(FACTORY, desc(9, 0, 0, 720, 480)); call(ADD_CHILD, root, holder)
frame = call(FACTORY, desc(5, 0, 0, 0, 0)); call(ADD_CHILD, holder, frame)
for i, v in ((0, root), (26, scale), (FRAMES_ITEM, holder), (FRAME_FIRST, frame)):
    mu.mem_write(lv + VIEW(i), struct.pack('<I', v))
mu.mem_write(lv + REC, struct.pack('<I', info)); mu.mem_write(info + FOCUS_AT, b'\0'); mu.mem_write(info + MM_AT, struct.pack('<I', 1800))
call(module, ctx, 2, lv, scale)
utf16 = lambda: bytes(mu.mem_read(rd(text + 0xf0), 16)).decode('utf-16-le').split('\0')[0]
rect = lambda v: struct.unpack('<4i', bytes(mu.mem_read(v + 0x20, 16)))
check(not errors and utf16() == first and rb(text + 0x9e) == 1 and rect(text) == (2, 362, WIDE, 20), f'shown with the scale: "{utf16()}", {rect(text)}, visible {rb(text + 0x9e)} {errors}')
# a focus frame placed and shown by the camera's own functions, then the frames' way out
call(MOVE, frame, 0x5f240000) if mu.mem_write(0x5f240000, struct.pack('<2i', 300, 150)) is None else None
call(SET_WIDTH, frame, 80)
mu.mem_write(frame + 0x20 + 12, struct.pack('<i', 60))
call(SET_VISIBLE, frame, 1)
mu.mem_write(scale + 0x9e, b'\x01')
call(module, ctx, 3, lv, 0)
check(not errors and rect(text)[:2] == (340 - WIDE // 2, 214) and rb(text + 0x9e) == 1, f'moved under the camera\'s frame (300,150 80x60): {rect(text)} {errors}')
mu.mem_write(info + MM_AT, struct.pack('<I', 30000)); call(module, ctx, 2, lv, scale)
check(not errors and utf16() == 'INF', f'the far end: "{utf16()}"')
call(module, ctx, 1, lv, scale)
check(not errors and rb(text + 0x9e) == 0, 'hidden with the scale')
# the scale's destructor (the camera's): its own children, then the number through its deleting destructor, then the base
seen = []
mu.hook_add(UC_HOOK_CODE, lambda uc, a, s, ud: seen.append(uc.reg_read(UC_ARM_REG_R0)) if a == SCALE_DTOR_BASE + 4 else None)
text_deleting = rd(rd(text) + 4)
deleting_calls = []
mu.hook_add(UC_HOOK_CODE, lambda uc, a, s, ud: deleting_calls.append(uc.reg_read(UC_ARM_REG_R0)) if a == text_deleting else None)
freed.clear()
call(SCALE_DTOR, scale)
check(not errors and seen == [scale] and deleting_calls.count(text) == 1 and text in freed and rd(scale + 0x128) == 0,
      f'the scale\'s destructor frees the number once through its deleting destructor, then the base destructor: {[hex(x) for x in deleting_calls]} {errors}')
print('  the camera\'s view code: the number\'s view is a text view of the root, set up, given its text, placed under a frame, hidden; freed with the scale')
print('ok' if not failures else f'{len(failures)} FAILED')
sys.exit(1 if failures else 0)
