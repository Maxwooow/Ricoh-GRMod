# SPDX-License-Identifier: GPL-2.0-only
"""Emulator checks of the live-view shade's bands under what is drawn over them (core/src/fw/gr4v120/aspect/shade.ts,
0.9.7; GR IV 1.20 / 1.21). NOT part of the program.

    python3 tools/shadeunder/check.py 1.20|1.21 BUILT-RTOS

BUILT-RTOS: a build with added ratios. The harness is that of tools/adjshade/check.py (the camera's own view code in
Unicorn); here the drawing surface is a real 32-bit buffer of 720 x 480 and the rectangle fill (replaced, as there)
writes the palette's colour into it, as the camera's 32-bit fill does.

 1. Static: the layer render's two branches to its end (a root drawn whole, a root drawn in part) go to appended code
    that calls one function with the root and goes on to the render's end; nothing else of the render is changed by
    the shade.
 2. The arithmetic, in Python: for every band alpha used and every pixel alpha below it, the alpha put out is at
    least the band's (so a pixel is never gone over twice) and within 0.5 of the exact "pixel over band"; every
    colour value within 1.5 of the exact one (of 255).
 3. `under` on small surfaces, 400 random cases (pixels of every kind of alpha, rectangles anywhere, band alphas
    0x40 / 0x80 / 0xC0 / 0xFF and a band that is not black): the buffer exactly as the Python reference, nothing
    outside the rectangle written; a second run changes nothing; a surface that is not 32-bit, a rectangle without
    width or height: nothing written.
 4. The function the render calls, on a root with a grid view first: nothing written when the view is not marked,
    hidden, not a grid view, the aspect is not an added ratio, in movie mode, the shade is "none", or the root has
    no surface; otherwise, on a cleared surface, exactly the rectangles the grid view's Draw fills for that aspect,
    in the palette's colour for each shade the camera offers.
 5. A screen as the camera draws it, for every added ratio and shade: the surface cleared, the grid view's Draw (the
    bands), then pixels put over the bands and the picture the way the UI does (replacing: a half-transparent black
    halo, half-transparent white edges, opaque white, a cleared rectangle across a band's edge with opaque text in
    it); then the render's hook as the render reaches it. Every pixel in a band as the reference (cleared -> the
    band, less alpha than the band -> over the band, the rest as it was), no pixel of a band with less alpha than
    the band left, the picture untouched; the hook again: no change; every register and the stack as they were.
 6. The camera's own layer render (0x535910AC) run whole on that root, invalid (drawn whole) and with a dirty child
    only (drawn in part): it returns, the bands are complete, the picture untouched.
"""
import importlib.util
import math
import random
import struct
import sys
from pathlib import Path

from unicorn import UC_HOOK_MEM_WRITE
from unicorn.arm_const import UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3, UC_ARM_REG_R4, UC_ARM_REG_IP, UC_ARM_REG_LR, UC_ARM_REG_SP

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('adjshade_check', ROOT / 'tools' / 'adjshade' / 'check.py')
ac = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ac)
A, Image, check, failures, target = ac.A, ac.Image, ac.check, ac.failures, ac.target
version, built_path = sys.argv[1:3]

RENDER = A(0x535910ac)
RENDER_END, WHOLE_DONE, PART_DONE = RENDER + 0x60, RENDER + 0xd8, RENDER + 0xf8
FILL_RECT = ac.FILL_RECT
GRID_VTABLE, MARK, VISIBLE, CHILDREN = ac.GRID_VTABLE, ac.MARK, ac.VISIBLE, ac.CHILDREN
SHADE_BYTE = ac.SHADE_BYTE
SURFACE, BUFFER, W, H = 0x70200000, 0x72000000, 720, 480
ROOT_SURFACE = 0xec
BANDS = (0x40000000, 0x80000000, 0xc0000000, 0xff000000)


def over(p, band):
    """The reference: one pixel of a band's rectangle after the pass."""
    a, ba = p >> 24, band >> 24
    if a == 0:
        return band
    if a >= ba or band & 0xffffff:
        return p
    t = (255 - a) * ba + 128
    ao = a + ((t + (t >> 8)) >> 8)
    f = a * math.ceil(65536 / ao)
    ch = lambda c: min(255, (c * f) >> 16)
    return ao << 24 | ch(p >> 16 & 0xff) << 16 | ch(p >> 8 & 0xff) << 8 | ch(p & 0xff)


class Cam(ac.Cam):
    """The harness with a real surface: 32 bits, 720 x 480; fills write the palette's colour."""

    def __init__(self, img, palette, w=W, h=H, fmt=5):
        self.palette_fn = palette
        super().__init__(img)
        self.mu.mem_map(BUFFER, 0x200000)
        self.surface(w, h, fmt)
        self.colours = {}

    def surface(self, w, h, fmt=5):
        self.w, self.h = w, h
        self.mu.mem_write(SURFACE, bytes(0x40))
        self.mu.mem_write(SURFACE + 2, bytes([fmt]))
        self.mu.mem_write(SURFACE + 8, struct.pack('<I', BUFFER))
        self.mu.mem_write(SURFACE + 0x18, struct.pack('<HH', w, h))

    def argb(self, index):
        if index not in self.colours:
            self.colours[index] = self.u32(self.palette_table + 4 * index)
        return self.colours[index]

    def _fill(self):
        p = self.mu.reg_read(UC_ARM_REG_R1)
        ctx, x, y, w, h, colour = struct.unpack('<6I', self.mu.mem_read(p, 24))
        self.fills.append((x, y, w, h, colour))
        if ctx == SURFACE:
            row = struct.pack('<I', self.argb(colour & 0xff)) * w
            for yy in range(y, y + h):
                self.mu.mem_write(BUFFER + (yy * self.w + x) * 4, row)
        return 0

    def under(self, fn, x, y, w, h, band):
        """under(surface, x, y, w, h; on the stack: h, the band's ARGB)."""
        self.mu.mem_write(0x600f0000, struct.pack('<II', h & 0xffffffff, band))
        self.call(fn, (SURFACE, x, y, w))

    def pixels(self):
        return list(struct.unpack(f'<{self.w * self.h}I', self.mu.mem_read(BUFFER, self.w * self.h * 4)))

    def put(self, px):
        self.mu.mem_write(BUFFER, struct.pack(f'<{len(px)}I', *px))


def find(img):
    """The hooks' code: (stub of the whole draw, stub of the part draw, repair, under, palette function, its table)."""
    stubs = []
    for at in (WHOLE_DONE, PART_DONE):
        w = img.u32(at)
        check(w >> 24 == 0xea, f'render {at:#x}: {w:#x}')
        s = target(img, at)
        # push {r0-r3, ip, lr}; mov r0, r4; bl; pop {r0-r3, ip, lr}; b the end
        check(img.u32(s) == 0xe92d500f and img.u32(s + 4) == 0xe1a00004 and img.u32(s + 8) >> 24 == 0xeb and img.u32(s + 12) == 0xe8bd500f
              and img.u32(s + 16) >> 24 == 0xea and target(img, s + 16) == RENDER_END, f'render {at:#x}: its code is not "save; mov r0, r4; bl; restore; b the end"')
        stubs.append(s)
    repair = target(img, stubs[0] + 8)
    check(target(img, stubs[1] + 8) == repair, 'the two hooks call different functions')
    calls = []
    a = repair
    while img.u32(a) != 0xe8bd8ff0 and a < repair + 0x400:  # pop {r4-r11, pc}
        if img.u32(a) >> 24 == 0xeb:
            calls.append(target(img, a))
        a += 4
    under = max(set(calls), key=calls.count)
    check(calls.count(under) == 4, f'repair calls: {[hex(c) for c in calls]}')
    fill32 = target(img, FILL_RECT + 0x80)
    palette = target(img, fill32 + 0xdc)
    w0, w1 = img.u32(palette), img.u32(palette + 4)
    table = ((w0 >> 4) & 0xf000 | w0 & 0xfff) | ((w1 >> 4) & 0xf000 | w1 & 0xfff) << 16
    check(palette in calls, 'repair does not take the colour from the fill\'s palette')
    return stubs, repair, under, palette, table


def check_static(img, official):
    changed = [a for a in range(RENDER, RENDER + 0x100, 4) if img.u32(a) != official.u32(a)]
    other = [a for a in changed if a not in (WHOLE_DONE, PART_DONE, RENDER + 0xcc)]  # +0xCC: Handheld Night's own hook, when built
    check(set((WHOLE_DONE, PART_DONE)) <= set(changed) and not other, f'layer render: changed words {[hex(a) for a in changed]}')
    print('1. static: the render\'s two ways to its end call the pass; the rest of the render is the camera\'s')


def check_math():
    worst_a = worst_c = 0
    for band in BANDS:
        ba = band >> 24
        for a in range(1, ba):
            p = over(a << 24 | 0xffffff, band)
            ao = p >> 24
            exact = a + (255 - a) * ba / 255
            check(ao >= ba and ao <= 255, f'alpha {a} over {ba}: {ao}')
            worst_a = max(worst_a, abs(ao - exact))
            for c in (0, 1, 2, 17, 127, 128, 200, 254, 255):
                got = over(a << 24 | c << 16 | c << 8 | c, band) & 0xff
                worst_c = max(worst_c, abs(got - c * a / exact))
            check(over(p, band) == p, f'alpha {a} over {ba}: gone over twice')
    check(worst_a <= 0.5 and worst_c < 1.5, f'arithmetic: alpha off by {worst_a:.2f}, colour by {worst_c:.2f}')
    print(f'2. arithmetic: alpha out >= the band\'s, within {worst_a:.2f} of exact; colours within {worst_c:.2f}; never twice')


def check_under(img, under, palette, table):
    rnd = random.Random(20261128)
    e = Cam(img, palette)
    e.palette_table = table
    n = 0
    for case in range(400):
        w, h = rnd.choice(((64, 48), (33, 20), (720, 6)))
        e.surface(w, h)
        band = rnd.choice(BANDS + (0x80ffffff, 0xc0102030))
        ba = band >> 24
        alphas = (0, 0, 0, 1, max(1, ba - 1), ba, min(255, ba + 1), 0x7f, 0x80, 0xff, rnd.randrange(256))
        px = [rnd.choice(alphas) << 24 | rnd.randrange(1 << 24) if rnd.random() < 0.8 else rnd.choice((0, band)) for _ in range(w * h)]
        e.put(px)
        x, y = rnd.randrange(w), rnd.randrange(h)
        rw, rh = rnd.randrange(0, w - x + 1), rnd.randrange(0, h - y + 1)
        if case % 25 == 0:
            rw = 0 if case % 50 == 0 else rw
            rh = 0 if case % 50 else rh
        want = list(px)
        for yy in range(y, y + rh):
            for xx in range(x, x + rw):
                if rw > 0 and rh > 0:
                    want[yy * w + xx] = over(px[yy * w + xx], band)
        e.under(under, x, y, rw, rh, band)
        got = e.pixels()
        bad = [i for i in range(w * h) if got[i] != want[i]]
        check(not bad, f'under case {case} ({w}x{h}, rect {x},{y} {rw}x{rh}, band {band:#x}): {len(bad)} pixels differ, first {bad[:1] and (hex(px[bad[0]]), hex(got[bad[0]]), hex(want[bad[0]]))}')
        e.under(under, x, y, rw, rh, band)
        check(e.pixels() == got or band & 0xffffff, f'under case {case}: a second run changed pixels')
        n += 1
    e.surface(64, 48, 2)
    px = [0] * (64 * 48)
    e.put(px)
    e.under(under, 0, 0, 64, 48, 0xff000000)
    check(e.pixels() == px, 'under: wrote to a surface that is not 32-bit')
    print(f'3. under: {n} random cases as the reference, nothing outside the rectangle; again: no change; not 32-bit: nothing')


def screen(img, palette, table):
    """A root with a grid view first (the shooting screen's order) and one more child, on the surface."""
    e = Cam(img, palette)
    e.palette_table = table
    root = e.view(1)
    grid = e.view(8)
    other = e.view(0xa, 40, 40)
    for k in (grid, other):
        e.call(ac.ADD_CHILD, (root, k))
    for slot in (0x28, 0x34):
        e.call(e.u32(e.u32(root) + slot), (root,))
    e.mu.mem_write(root + ROOT_SURFACE, struct.pack('<I', SURFACE))
    e.mu.mem_write(grid + MARK, b'\1')
    e.mu.mem_write(other + VISIBLE, b'\0')
    return e, root, grid, other


def bands_of(e, grid, aspect, code):
    """The rectangles and the ARGB the grid view's Draw fills for this aspect and shade (cleared surface)."""
    e.aspect, e.movie = aspect, False
    e.mu.mem_write(SHADE_BYTE, bytes([code << 3]))
    e.mu.mem_write(grid + MARK, bytes([(1 | aspect << 2) & 0xff]))
    e.put([0] * (W * H))
    e.fills.clear()
    e.call(e.u32(GRID_VTABLE + 19 * 4), (grid, SURFACE))
    return [(x, y, w, h) for x, y, w, h, _ in e.fills], ([e.argb(c & 0xff) for *_, c in e.fills] or [0])[0]


def in_bands(rects):
    m = bytearray(W * H)
    for x, y, w, h in rects:
        for yy in range(y, y + h):
            m[yy * W + x:yy * W + x + w] = b'\1' * w
    return m


def check_repair(img, repair, palette, table, added):
    e, root, grid, other = screen(img, palette, table)
    a0 = added[0]
    rects, argb = bands_of(e, grid, a0, 2)
    zero = [0] * (W * H)

    def run(setup):
        e.aspect, e.movie = a0, False
        e.mu.mem_write(SHADE_BYTE, bytes([2 << 3]))
        e.mu.mem_write(grid + MARK, bytes([(1 | a0 << 2) & 0xff]))
        e.mu.mem_write(grid + VISIBLE, b'\1')
        e.mu.mem_write(root + ROOT_SURFACE, struct.pack('<I', SURFACE))
        undo = setup()
        e.put(zero)
        e.call(repair, (root,))
        got = e.pixels()
        if undo:
            undo()
        return got

    def swap_first():
        b = e.u32(root + CHILDREN)
        e.mu.mem_write(b, struct.pack('<II', other, grid))
        return lambda: e.mu.mem_write(b, struct.pack('<II', grid, other))

    quiet = {
        'not marked': lambda: e.mu.mem_write(grid + MARK, b'\0'),
        'hidden': lambda: e.mu.mem_write(grid + VISIBLE, b'\0'),
        'another view first': swap_first,
        'a factory ratio': lambda: setattr(e, 'aspect', 1),
        'movie mode': lambda: setattr(e, 'movie', True),
        'shade "none"': lambda: e.mu.mem_write(SHADE_BYTE, bytes([4 << 3])),
        'no surface': lambda: e.mu.mem_write(root + ROOT_SURFACE, bytes(4)),
    }
    for name, setup in quiet.items():
        check(run(setup) == zero, f'repair, {name}: pixels written')
    e.mu.mem_write(root + ROOT_SURFACE, struct.pack('<I', SURFACE))
    e.mu.mem_write(grid + VISIBLE, b'\1')
    seen = []
    for a in added:
        for code in (0, 1, 2, 3):
            rects, argb = bands_of(e, grid, a, code)
            e.put(zero)
            e.call(repair, (root,))
            m = in_bands(rects)
            got = e.pixels()
            check(argb >> 24 != 0 and all(got[i] == (argb if m[i] else 0) for i in range(W * H)), f'repair, aspect {a} shade {code}: not the bands of Draw in {argb:#x}')
            seen.append(f'{a}/{code}: {argb:#010x}')
    print(f'4. the pass on a root: nothing in {len(quiet)} cases without bands; otherwise the bands of Draw:', ', '.join(seen))


def paint(e, rects, band, rnd):
    """Pixels put over the bands and the picture as the UI does (replacing); the reference of every pixel afterwards."""
    px = e.pixels()
    m = in_bands(rects)
    before = list(px)
    kinds = (0x60000000, 0x30000000, 0x80ffffff, 0x40ffffff, 0xc0ffffff, 0xffffffff, 0xff2040c0, 0x01000000, 0xfe808080)
    for _ in range(60):  # pictures: blocks of mixed pixels anywhere
        x, y, w, h = rnd.randrange(W - 40), rnd.randrange(H - 30), rnd.randrange(4, 40), rnd.randrange(4, 30)
        for yy in range(y, y + h):
            for xx in range(x, x + w):
                if rnd.random() < 0.6:
                    px[yy * W + xx] = rnd.choice(kinds)
    for x, y, w, h in rects[:2]:  # a cleared rectangle across each band's inner edge, opaque text in it
        cy = y + h - 10 if y == 0 else y - 10
        for yy in range(max(0, cy), min(H, cy + 20)):
            for xx in range(200, 420):
                px[yy * W + xx] = 0xffffffff if (xx + yy) % 7 == 0 else 0
    e.put(px)
    want = [over(p, band) if m[i] else p for i, p in enumerate(px)]
    return px, want, m


def check_screen(img, stubs, palette, table, added):
    rnd = random.Random(7)
    e, root, grid, other = screen(img, palette, table)
    n = 0
    for a in added:
        for code in (0, 1, 2, 3):
            rects, band = bands_of(e, grid, a, code)
            px, want, m = paint(e, rects, band, rnd)
            holes = sum(1 for i, p in enumerate(px) if m[i] and (p >> 24) < (band >> 24))
            for s, name in zip(stubs, ('whole', 'part')):
                e.put(px)
                regs = dict(zip(ac.REGS, [0x1111 * (i + 1) for i in range(8)]))
                regs[UC_ARM_REG_R4] = root
                regs.update({UC_ARM_REG_R0: 0xa0, UC_ARM_REG_R1: 0xa1, UC_ARM_REG_R2: 0xa2, UC_ARM_REG_R3: 0xa3, UC_ARM_REG_IP: 0xac})
                ok = e.run_from(s, RENDER_END, regs)
                got = e.pixels()
                check(ok and e.mu.reg_read(UC_ARM_REG_SP) == 0x600f0000 and e.mu.reg_read(UC_ARM_REG_LR) == 0x100 and all(e.mu.reg_read(r) == v for r, v in regs.items()),
                      f'aspect {a} shade {code}, {name}: registers / return')
                bad = [i for i in range(W * H) if got[i] != want[i]]
                check(not bad, f'aspect {a} shade {code}, {name}: {len(bad)} pixels differ')
                check(not any(m[i] and (got[i] >> 24) < (band >> 24) for i in range(W * H)), f'aspect {a} shade {code}, {name}: a band pixel lets more through than the band')
                check(all(got[i] == px[i] for i in range(W * H) if not m[i]), f'aspect {a} shade {code}, {name}: the picture was touched')
                e.run_from(s, RENDER_END, regs)
                check(e.pixels() == got, f'aspect {a} shade {code}, {name}: a second pass changed pixels')
            check(holes > 100, f'aspect {a} shade {code}: the case has only {holes} pixels to mend')
            n += 1
    print(f'5. a drawn screen: {n} cases (every added ratio x shade), both hooks: bands mended as the reference, picture untouched, again no change')


def check_render(img, palette, table, added):
    """The camera's layer render itself, whole and in part."""
    for a in added[:1]:
        for mode in ('whole', 'part'):
            e, root, grid, other = screen(img, palette, table)
            rects, band = bands_of(e, grid, a, 1)
            m = in_bands(rects)
            e.mu.mem_write(grid + VISIBLE, b'\1')
            # the surface as after an earlier render: bands there, then a hole and a halo over a band
            px = e.pixels()
            x, y, w, h = rects[0]
            for xx in range(100, 160):
                for yy in range(y + 2, y + 12):
                    px[yy * W + xx] = 0 if xx < 130 else 0x60000000
            e.put(px)
            for v in (root, grid, other):
                e.mu.mem_write(v + 0x9c, bytes(2))
                e.mu.mem_write(v + 0xa0, bytes(3))
            if mode == 'whole':
                e.mu.mem_write(root + 0xa0, b'\1')
            else:  # a dirty child (hidden: draws nothing), the root "a child is dirty"
                e.mu.mem_write(other + 0xa0, b'\1')
                e.mu.mem_write(root + 0xa2, b'\1')
            e.mu.mem_write(root + 0xf0, bytes([0]))  # the root's colour: palette 0, transparent
            e.calls.clear()
            try:
                e.call(RENDER, (root,), limit=60_000_000)
                ok = True
            except Exception as ex:  # noqa: BLE001
                ok = False
                check(False, f'layer render, {mode}: {ex} {e.calls[-3:]}')
            if ok:
                got = e.pixels()
                check(all(got[i] == band for i in range(W * H) if m[i]), f'layer render, {mode}: the bands are not whole')
                check(all(got[i] == 0 for i in range(W * H) if not m[i]), f'layer render, {mode}: the picture is not clear')
                check(not [c for c in e.calls if c[0] in ('ASSERT', 'NULL-JUMP')], f'layer render, {mode}: {e.calls[:3]}')
    print('6. the camera\'s layer render, a root drawn whole and in part: returns, bands whole, picture clear')


def main():
    img = Image(built_path)
    official = Image(sys.argv[3]) if len(sys.argv) > 3 else None
    ac.PUSH_BACK = target(img, ac.ADD_CHILD + 0x8c)
    stubs, repair, under, palette, table = find(img)
    if official:
        check_static(img, official)
    check_math()
    check_under(img, under, palette, table)
    # the added ratios: those the pass draws bands for
    e, _, _, _, _ = ac.make_screen(img, 1)
    g = e.children(e.u32(ac.CTRL + 0x15c))[0]
    added = []
    for a in range(48):
        e.aspect = a
        e.call(img.u32(ac.UPDATE_SLOT), (ac.CTRL,))
        if e.byte(g + VISIBLE):
            added.append(a)
    check(added and all(a >= 4 for a in added), f'added ratios: {added}')
    check_repair(img, repair, palette, table, added)
    check_screen(img, stubs, palette, table, added)
    check_render(img, palette, table, added)
    if failures:
        print(f'{len(failures)} FAILED')
        for f in failures[:40]:
            print('  FAIL', f)
        sys.exit(1)
    print('ok')


if __name__ == '__main__':
    main()
