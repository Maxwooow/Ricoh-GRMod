# SPDX-License-Identifier: GPL-2.0-only
"""Emulator checks of the live-view shade on the ADJ screen (core/src/fw/gr4v120/aspect/shade.ts, 0.9.7; GR IV 1.20 /
1.21). NOT part of the program.

    python3 tools/adjshade/check.py 1.20|1.21 BUILT-RTOS

BUILT-RTOS: a build with added ratios (the shade is chosen in the camera on these releases). The camera's own view
code runs, as patched, in Unicorn (the harness of tools/gr4v12x/datestamp/menu_check.py): the view factory, AddChild,
SetVisible, the grid view's Draw. AdjModeController's constructor itself needs the camera's resources and is not run:
its end is entered where the hook sits, with a controller whose root (a real group view) already has children.
Replaced: the capture aspect, the movie test and the setting root (the values each case wants), the rectangle fill
(recorded), View::Invalidate's way up (recorded: it needs a layer), and the push_back of a view's children (0x53913088:
the camera's vector takes its memory from an allocator object that is set up at start-up; here the same begin / end /
capacity words at +4 / +8 / +0xC of the vector are kept by the harness).

 1. Static: the end of the constructor branches to appended code; the vtable's slot +0x2C points to appended code.
 2. The constructor's end, with a root of 0, 1 and 5 children (laid out, as BindViews leaves them): one more view,
    the grid view's class, the root its parent, the first of the root's children, the others after it in their
    order; hidden; the whole screen (its frame and its place on the screen); the controller returned in r0,
    r4-r11 and the stack as they were.
 3. The per-loop update for every capture aspect 0..47 and movie mode, from every previous state: the mark
    1 | aspect << 2 (movie: 0xFD); shown exactly for the added ratios outside movie mode; invalidated exactly when it is
    shown and the aspect is not the one of the last loop; nothing written to the controller; a controller whose root
    has no children, or another view first, is left alone.
 4. Draw of that view for every aspect: with an added ratio the bands (the same rectangles the shooting screen's grid
    view draws for that ratio with the grid off), no grid line; hidden (any other aspect): nothing.
"""
import json
import struct
import sys
from pathlib import Path

from unicorn import UC_HOOK_CODE, UC_HOOK_MEM_WRITE
from unicorn.arm_const import (UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6, UC_ARM_REG_R7, UC_ARM_REG_R8,
                               UC_ARM_REG_R9, UC_ARM_REG_R10, UC_ARM_REG_R11, UC_ARM_REG_SP, UC_ARM_REG_LR, UC_ARM_REG_PC)

ROOT = Path(__file__).resolve().parents[2]
version, built_path = sys.argv[1:3]
DIR = {'1.20': 'gr4v120', '1.21': 'gr4v121'}[version]
MAP = {int(k, 16): int(v['new'], 16) for k, v in json.load(open(ROOT / 'tools/port/gr4-121-map.json'))['addresses'].items()} if version == '1.21' else None


def A(a):
    """An address of 1.20 in this release."""
    return a if MAP is None else MAP[a]


sys.path.insert(0, str(ROOT / 'tools' / DIR / 'datestamp'))
import menu_check as dm  # noqa: E402
from menu_check import Image, Emu  # noqa: E402

check, failures = dm.check, dm.failures
ADJ_BIND = A(0x531c1a60)
CTOR_END = ADJ_BIND + 0x2c
UPDATE_SLOT = A(0x53dc9dac) + 8
FACTORY, ADD_CHILD, SET_VISIBLE, INVALIDATE = A(0x535ad1b4), A(0x535ab428), A(0x535acd84), A(0x535acccc)
CAPTURE_ASPECT, SETTING_ROOT, IS_MOVIE = A(0x5377d960), A(0x53750008), A(0x5377cab8)
FILL_FACTORY, FILL_GET, FILL_RECT = A(0x5323d7f0), A(0x5323d968), A(0x5323e1c0)
PUSH_BACK = None  # found from AddChild's call (set in main)
GRID_VTABLE = A(0x53ecee00)
SHADE_BYTE = 0x550833b5  # bits 3..5: the shade chosen in the camera (0: 75 %)
MARK, VISIBLE, PARENT, CHILDREN = 0xf6, 0x9e, 4, 0xc
CTRL, CONTEXT, SETTINGS = 0x70100000, 0x70200000, 0x70300000
REGS = (UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6, UC_ARM_REG_R7, UC_ARM_REG_R8, UC_ARM_REG_R9, UC_ARM_REG_R10, UC_ARM_REG_R11)


def target(img, at):
    w = img.u32(at)
    off = w & 0xffffff
    if off & 0x800000:
        off -= 0x1000000
    return at + 8 + off * 4


class Cam(Emu):
    """The harness with the camera state a case wants: capture aspect, movie mode; fills and invalidations recorded."""

    def __init__(self, img, aspect=0, movie=False):
        super().__init__(img, 1)
        self.aspect, self.movie = aspect, movie
        self.stubs[SETTING_ROOT] = lambda: SETTINGS
        self.mu.mem_write(SETTINGS + 4, struct.pack('<I', SETTINGS + 0x100))
        self.stubs[IS_MOVIE] = lambda: 1 if self.movie else 0
        self.stubs[CAPTURE_ASPECT] = lambda: self.aspect
        self.stubs[FILL_FACTORY] = lambda: 0x70500000
        self.stubs[FILL_GET] = lambda: 0x70500000
        self.stubs[FILL_RECT] = self._fill
        self.fills, self.invalid = [], []
        # Invalidate: the flag test runs; its way up (0x535ACC8C in 1.20: sets the flag, tells the parent) is recorded
        self.stubs[target(img, INVALIDATE + 12)] = self._invalidate
        self.stubs[PUSH_BACK] = self._push_back
        self.mu.mem_write(SHADE_BYTE, bytes([2 << 3]))  # 50 %
        self.mu.mem_write(CONTEXT + 0x18, struct.pack('<HH', 720, 480))

    def _push_back(self):
        mu = self.mu
        vec, item = mu.reg_read(UC_ARM_REG_R0), self.u32(mu.reg_read(UC_ARM_REG_R1))
        begin, end, cap = (self.u32(vec + o) for o in (4, 8, 12))
        if end == cap:
            n = max(4, 2 * ((cap - begin) // 4))
            new = self.heap[0]
            self.heap[0] += n * 4
            mu.mem_write(new, bytes(mu.mem_read(begin, end - begin)) if end > begin else b'')
            begin, end, cap = new, new + (end - begin), new + 4 * n
        mu.mem_write(end, struct.pack('<I', item))
        mu.mem_write(vec + 4, struct.pack('<3I', begin, end + 4, cap))
        return 0

    def _invalidate(self):
        v = self.mu.reg_read(UC_ARM_REG_R0)
        self.mu.mem_write(v + 0xa0, b'\1')  # as the camera's does, before it goes up to the parent and the layer
        self.invalid.append(v)
        return 0

    def _fill(self):
        p = self.mu.reg_read(UC_ARM_REG_R1)
        self.fills.append(struct.unpack('<6I', self.mu.mem_read(p, 24))[1:])
        return 0

    def view(self, kind, w=720, h=480):
        d = 0x70600000
        self.mu.mem_write(d, struct.pack('<B3x4i', kind, 0, 0, w, h))
        return self.call(FACTORY, (d,))

    def children(self, v):
        b, e = self.u32(v + CHILDREN), self.u32(v + CHILDREN + 4)
        return [self.u32(a) for a in range(b, e, 4)]

    def run_from(self, at, stop, regs):
        """Enter appended code at `at` as a branch from the camera's code would; stop at `stop`."""
        mu = self.mu
        for r, v in regs.items():
            mu.reg_write(r, v)
        mu.reg_write(UC_ARM_REG_SP, 0x600f0000)
        mu.reg_write(UC_ARM_REG_LR, 0x100)
        mu.emu_start(at, stop, count=2_000_000)
        return mu.reg_read(UC_ARM_REG_PC) == stop


def make_screen(img, others):
    """A controller with a root (a real group view) that has `others` children; its constructor's end run."""
    e = Cam(img)
    root = e.view(1)
    kids = [e.view((0xa, 0xb, 9, 0, 0xa)[i], 40, 40) for i in range(others)]
    for k in kids:
        e.call(ADD_CHILD, (root, k))
    # as the camera's BindViews ends: the root laid out
    for slot in (0x28, 0x34):
        e.call(e.u32(e.u32(root) + slot), (root,))
    e.mu.mem_write(CTRL, b'\xee' * 0x400)
    e.mu.mem_write(CTRL + 0x15c, struct.pack('<I', root))
    before = [0x1111 * (i + 1) for i in range(8)]
    regs = dict(zip(REGS, before))
    regs[UC_ARM_REG_R4] = CTRL
    regs[UC_ARM_REG_R0] = 0xdead
    hook = target(img, CTOR_END)
    ok = e.run_from(hook, CTOR_END + 4, regs)
    return e, root, kids, ok, regs


def check_static(img):
    end = 0x53000000 + {'1.20': 21018112, '1.21': 21024256}[version]
    w = img.u32(CTOR_END)
    check(w >> 24 == 0xea and target(img, CTOR_END) >= end, f'the constructor\'s end: {w:#x}')
    check(img.u32(CTOR_END + 4) == 0xe89da878, 'the constructor\'s return')
    check(img.u32(UPDATE_SLOT) >= end, f'per-loop update slot: {img.u32(UPDATE_SLOT):#x}')
    check(img.u32(UPDATE_SLOT - 8) != img.u32(UPDATE_SLOT), 'slot +0x24 is another function')
    print('1. static: the constructor\'s end and the per-loop update go to appended code')


def check_ctor(img):
    for others in (0, 1, 5):
        e, root, kids, ok, regs = make_screen(img, others)
        check(ok, f'{others} children: the hook does not come back to the constructor\'s return')
        got = e.children(root)
        check(len(got) == others + 1 and got[1:] == kids, f'{others} children: the root\'s children {[hex(x) for x in got]}')
        g = got[0]
        check(e.u32(g) == GRID_VTABLE, f'{others} children: the first child is not a grid view ({e.u32(g):#x})')
        check(e.u32(g + PARENT) == root, f'{others} children: its parent {e.u32(g + PARENT):#x}')
        check(e.byte(g + VISIBLE) == 0, f'{others} children: it is not hidden')
        check(struct.unpack('<4i', e.mu.mem_read(g + 0x20, 16)) == (0, 0, 720, 480), f'{others} children: its frame')
        check(struct.unpack('<4i', e.mu.mem_read(g + 0x30, 16)) == (0, 0, 720, 480), f'{others} children: its place on the screen')
        check(e.mu.reg_read(UC_ARM_REG_R0) == CTRL and e.mu.reg_read(UC_ARM_REG_SP) == 0x600f0000, f'{others} children: r0 / sp at the return')
        check(all(e.mu.reg_read(r) == regs[r] for r in REGS), f'{others} children: r4-r11 changed')
        check(bytes(e.mu.mem_read(CTRL, 0x15c)) == b'\xee' * 0x15c and bytes(e.mu.mem_read(CTRL + 0x160, 0x2a0)) == b'\xee' * 0x2a0, f'{others} children: the controller was written')
        check(not [c for c in e.calls if c[0] == 'ASSERT'], f'{others} children: an assertion')
    print('2. constructor\'s end: a hidden full-screen grid view, the first of the root\'s children (0, 1, 5 others kept in order)')


def check_update(img):
    update = img.u32(UPDATE_SLOT)
    e, root, kids, ok, _ = make_screen(img, 5)
    g = e.children(root)[0]
    writes = []
    e.mu.hook_add(UC_HOOK_MEM_WRITE, lambda uc, acc, addr, size, val, ud: writes.append(addr), begin=CTRL, end=CTRL + 0x400)
    added = set()
    cases = [(a, False) for a in range(48)] + [(a, True) for a in (0, 7, 8)]
    n = 0
    for prev, pm in cases:
        for a, m in cases:
            e.aspect, e.movie = prev, pm
            e.call(update, (CTRL,))
            was = e.byte(g + VISIBLE)
            e.aspect, e.movie = a, m
            e.mu.mem_write(g + 0xa0, b'\0')
            e.invalid.clear()
            e.call(update, (CTRL,))
            mark = 0xfd if m else (1 | a << 2) & 0xff
            check(e.byte(g + MARK) == mark, f'aspect {a} movie {m}: mark {e.byte(g + MARK):#x}')
            vis = e.byte(g + VISIBLE)
            if vis and not m:
                added.add(a)
            check(not (m and vis), f'movie mode, aspect {a}: shown')
            changed = (0xff if pm else prev) != (0xff if m else a)
            # SetVisible invalidates on a change of its own; ours when the aspect changed while shown
            want = 1 if vis and (changed or not was) else (1 if was and not vis else 0)
            check(len(e.invalid) == want and all(x == g for x in e.invalid), f'{prev}/{pm} -> {a}/{m}: invalidated {len(e.invalid)} times, want {want}')
            n += 1
    check(not writes, f'the controller was written by the update ({len(writes)} writes)')
    check(len(added) >= 1 and all(a >= 4 for a in added), f'added ratios shown: {sorted(added)}')
    # a root without children; a root whose first child is not a grid view
    for others, drop in ((0, True), (3, True)):
        e2, root2, kids2, _, _ = make_screen(img, others)
        b = e2.u32(root2 + CHILDREN)
        e2.mu.mem_write(root2 + CHILDREN, struct.pack('<I', b + 4))  # without our view
        e2.aspect = sorted(added)[0]
        snap = [bytes(e2.mu.mem_read(k, 0x100)) for k in kids2]
        e2.call(update, (CTRL,))
        check(snap == [bytes(e2.mu.mem_read(k, 0x100)) for k in kids2] and not e2.invalid, f'{others} other children, no grid view first: something was changed')
    print(f'3. per-loop update: {n} transitions; shown for the added ratios {sorted(added)} only, never in movie mode; invalidated on a change while shown')
    return sorted(added)


def check_draw(img, added):
    e, root, kids, ok, _ = make_screen(img, 2)
    g = e.children(root)[0]
    update = img.u32(UPDATE_SLOT)
    draw = e.u32(GRID_VTABLE + 19 * 4)
    lv = e.view(8)  # as the shooting screen's: marked by hand, grid off
    lines = []
    seen = {}
    for a in list(range(12)) + added:
        e.aspect, e.movie = a, False
        e.call(update, (CTRL,))
        e.fills.clear()
        e.call(draw, (g, CONTEXT))
        ours = list(e.fills)
        if a in added:
            e.mu.mem_write(lv + MARK, bytes([(1 | a << 2) & 0xff]))
            e.mu.mem_write(lv + VISIBLE, b'\1')
            e.fills.clear()
            e.call(draw, (lv, CONTEXT))
            check(ours == e.fills and len(ours) in (2, 4), f'aspect {a}: bands {ours} / shooting screen {e.fills}')
            for x, y, w, h, colour in ours:
                check(w > 0 and h > 0 and x >= 0 and y >= 0 and x + w <= 720 and y + h <= 480 and colour != 0, f'aspect {a}: band {(x, y, w, h, colour)}')
            seen[a] = [(x, y, w, h) for x, y, w, h, _ in ours]
        else:
            check(not ours, f'aspect {a} (not added): something drawn {ours}')
    check(not [c for c in e.calls if c[0] == 'ASSERT'], 'draw: an assertion')
    print('4. draw: bands as the shooting screen\'s for', ', '.join(f'{a}: {seen[a]}' for a in sorted(seen)), '; nothing for the other aspects')


def main():
    global PUSH_BACK
    img = Image(built_path)
    check(img.u32(ADD_CHILD + 0x84) == 0xe2800008 and img.u32(ADD_CHILD + 0x8c) >> 24 == 0xeb, 'AddChild: the push_back call')
    PUSH_BACK = target(img, ADD_CHILD + 0x8c)
    check_static(img)
    check_ctor(img)
    added = check_update(img)
    check_draw(img, added)
    if failures:
        print(f'{len(failures)} FAILED')
        for f in failures[:40]:
            print('  FAIL', f)
        sys.exit(1)
    print('ok')


if __name__ == '__main__':
    main()
