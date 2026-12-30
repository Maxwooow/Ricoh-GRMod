# SPDX-License-Identifier: GPL-2.0-only
"""meter_core.c on the computer: compiled with the host's compiler, called through ctypes.

    test_host.py                         the checks
    test_host.py RECORD.BIN OUT.png      also: a meter log record's blocks drawn in the three layouts, as the camera will draw them
                                         (zones against the exposure set; a record of tools/gr4v121/meterlog, version 3)"""
import ctypes, math, os, struct, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
tmp = tempfile.mkdtemp()
lib = os.path.join(tmp, 'meter_core.so')
subprocess.run(['gcc', '-O2', '-Wall', '-Wextra', '-Werror', '-shared', '-fPIC', '-o', lib, os.path.join(HERE, 'meter_core.c')], check=True)
L = ctypes.CDLL(lib)

class Layout(ctypes.Structure):
    _fields_ = [(k, ctypes.c_uint16) for k in ('rows', 'n', 'r', 'hw', 'zones', 'scale', 'cell', 'spare')]
FILL = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.c_int32, ctypes.c_int32, ctypes.c_int32, ctypes.c_int32, ctypes.c_uint32)
L.meter_log2.restype = ctypes.c_int32; L.meter_falloff.restype = ctypes.c_int32; L.meter_scene.restype = ctypes.c_int32; L.meter_udiv.restype = ctypes.c_uint32; L.meter_crop.restype = ctypes.c_uint32; L.meter_float_q8.restype = ctypes.c_int32; L.meter_thirds.restype = ctypes.c_int32; L.meter_label.restype = ctypes.c_uint32
W, H = 720, 480
fails = 0
def check(name, ok):
    global fails
    print(('PASS ' if ok else 'FAIL ') + name); fails += not ok

def layout(d, style=0):
    l = Layout(); L.meter_layout(d, style, ctypes.byref(l)); return l
def centre(l, z):
    x, y = ctypes.c_int32(), ctypes.c_int32(); L.meter_centre(ctypes.byref(l), z, ctypes.byref(x), ctypes.byref(y)); return x.value, y.value
def label(t, threshold=3):
    b = ctypes.create_string_buffer(6); n = L.meter_label(t, threshold, b); return b.value.decode(), n
def block_map(l, columns, rows, crop=65536):
    m = (ctypes.c_uint8 * (rows * columns))(); L.meter_map(ctypes.byref(l), columns, rows, crop, m, (ctypes.c_int32 * 224)()); return m
def zones(l, lum, columns, rows, crop=65536):
    raw = (ctypes.c_uint32 * (rows * 5 * columns))()
    for j in range(rows):
        for i in range(columns): raw[j * 5 * columns + i] = lum[j][i]
    s = (ctypes.c_uint32 * 80)(); c = (ctypes.c_uint16 * 80)()
    L.meter_zones(ctypes.byref(l), block_map(l, columns, rows, crop), raw, columns, rows, s, c)
    return list(s)[:l.zones], list(c)[:l.zones]
def rects(l, z, t, threshold=3, bare=0):
    out = []
    cb = FILL(lambda u, x, y, w, h, c: out.append((x, y, w, h, c)))
    L.meter_draw_zone(ctypes.byref(l), z, t, threshold, bare, cb, None)
    return out

# 1. the layouts
want = {0: (14, 3, 5), 1: (33, 5, 7), 2: (67, 7, 10)}
for d, (n, rows, long_) in want.items():
    l = layout(d); cs = [centre(l, z) for z in range(l.zones)]
    ok = l.zones == n and l.hw == round(l.r * math.sqrt(3) / 2) and len(set(cs)) == n
    ok &= all(l.hw <= x <= W - l.hw and l.r <= y <= H - l.r for x, y in cs)                                  # every hexagon inside the screen
    ok &= abs(min(x for x, _ in cs) - l.hw - (W - max(x for x, _ in cs) - l.hw)) <= 1 and abs(min(y for _, y in cs) - l.r - (H - max(y for _, y in cs) - l.r)) <= 1   # centred
    ys = sorted(set(y for _, y in cs)); ok &= len(ys) == rows and [sum(1 for _, y in cs if y == v) for v in ys] == [long_ - (k % 2) for k in range(rows)]
    check(f'layout {d}: {n} zones in {rows} rows of {long_} and {long_ - 1}, radius {l.r}, inside the screen and centred', ok)

# 1b. the squares: odd numbers of columns and rows, the middle square on the middle of the screen, every block of a
# flat frame in the square drawn over it, the drawing inside the cell
for d, (cols, rows) in enumerate(((5, 3), (7, 5), (11, 7))):
    l = layout(d, 1); cs = [centre(l, z) for z in range(l.zones)]
    ok = l.zones == cols * rows and l.cell * cols <= W and l.cell * rows <= H and len(set(cs)) == l.zones
    mx, my = cs[l.zones // 2]; ok &= abs(mx - W / 2) <= 1 and abs(my - H / 2) <= 1
    s_, c = zones(l, [[1600] * 64 for _ in range(64)], 64, 64); ok &= all(s_[z] == c[z] * 100 and c[z] > 0 for z in range(l.zones)) and max(c) - min(c) <= max(c) * 0.35
    m = block_map(l, 64, 64)
    for j in range(64):
        for i in range(64):
            z = m[j * 64 + i]
            if z != 0xff: ok &= abs((i + .5) * W / 64 - cs[z][0]) <= l.cell / 2 + 1 and abs((j + .5) * H / 64 - cs[z][1]) <= l.cell / 2 + 1
    for z in range(l.zones):
        for t, thr, bare in ((0, 3, 0), (4, 3, 0), (-12, 3, 0), (1, 0, 0), (0, 3, 1)):
            rs = rects(l, z, t, thr, bare)
            ok &= all(w > 0 and h > 0 and abs(x - cs[z][0]) <= l.cell / 2 + 1 and abs(x + w - cs[z][0]) <= l.cell / 2 + 1 and abs(y - cs[z][1]) <= l.cell / 2 + 1 and abs(y + h - cs[z][1]) <= l.cell / 2 + 1 for x, y, w, h, c_ in rs)
            ok &= (rs == []) == (t == 0 and thr == 3 and bare == 1)
    check(f'squares {d}: {cols} x {rows} of {l.cell} pixels, the middle one on the middle of the screen, blocks and drawing inside their cells', ok)

# 2. log2, floats, thirds, labels
worst = max(abs(L.meter_log2(x) - 256 * math.log2(x)) for x in list(range(1, 70000)) + [2 ** k + j for k in range(17, 32) for j in (0, 1, 12345, 2 ** k - 1)])
check(f'log2 * 256 within {worst:.2f} of the true value (1 .. 2^32 - 1): under 0.006 EV', worst <= 1.5)
f = lambda v: struct.unpack('<I', struct.pack('<f', v))[0]
vals = [0.0, 1.0, -1.0, 3.0, 5.0, 5.406, 7.594, -2.3333, 0.3333, 9.96578, 0.001, 100.0, -100.0, 1 / 512, 127.99, 128.0, 1e9]
check('floats to q8: rounded to 1/256, clamped at 128', all(L.meter_float_q8(f(v)) == max(-32767, min(32767, int(math.floor(abs(struct.unpack('<f', struct.pack('<f', v))[0]) * 256 + .5)) * (1 if v >= 0 else -1))) for v in vals))
check('thirds: rounded half away from zero', [L.meter_thirds(q) for q in (0, 42, 43, 85, 128, 213, 214, 256, -42, -43, -256, 768, -810)] == [0, 0, 1, 1, 2, 2, 3, 3, 0, -1, -3, 9, -9])
check('labels: none within 1 EV, the sign alone beyond 3 EV', [label(t)[0] for t in (0, 1, 2, 3, 4, 5, 6, 8, 9, 10, -1, -2, -3, -7, -9, -10, 30)] == ['', '', '', '+1.0', '+1.3', '+1.7', '+2.0', '+2.7', '+3.0', '+', '', '', '-1.0', '-2.3', '-3.0', '-', '+'])
check('labels with another threshold: 0 shows every zone ("0" too), 2 EV hides up to +-1.7', [label(t, 0)[0] for t in (0, 1, -2, 3, -10)] == ['0', '+0.3', '-0.7', '+1.0', '-'] and [label(t, 6)[0] for t in (0, 3, 5, 6, -6, -7, 12)] == ['', '', '', '+2.0', '-2.0', '-2.3', '+'] and [label(t, 1)[0] for t in (0, 1, -1)] == ['', '+0.3', '-0.3'])
import random
random.seed(1)
pairs = [(0, 1), (1, 1), (5, 7), (7, 5), (0xffffffff, 1), (0xffffffff, 0xffffffff), (0x80000000, 3), (123456789, 1000)] + [(random.getrandbits(random.randint(1, 32)), random.getrandbits(random.randint(1, 32)) or 1) for _ in range(20000)]
check('division', all(L.meter_udiv(a, b) == a // b for a, b in pairs))

# 3. the zones: every block whose centre is in a hexagon counts once; a flat frame gives every zone the same mean
for d in range(3):
    l = layout(d)
    s, c = zones(l, [[1600] * 64 for _ in range(64)], 64, 64)
    area = 2 * l.hw * l.r * 1.5 / (W / 64 * H / 64)                      # a hexagon's area in blocks
    check(f'layout {d}: a flat frame: every zone the same mean, {min(c)}..{max(c)} blocks a zone (area {area:.0f})', all(s[z] == c[z] * 100 for z in range(l.zones)) and min(c) > .8 * area and max(c) < 1.2 * area and sum(c) <= 4096)
    # one bright block: in exactly the zone whose hexagon holds its centre
    lum = [[0] * 64 for _ in range(64)]; lum[20][37] = 16000
    s, c = zones(l, lum, 64, 64); px, py = (37 + .5) * W / 64, (20 + .5) * H / 64
    hit = [z for z in range(l.zones) if s[z]]
    near = min(range(l.zones), key=lambda z: (centre(l, z)[0] - px) ** 2 + (centre(l, z)[1] - py) ** 2)
    check(f'layout {d}: one bright block lands in one zone, of the nearest centre (or in none, between hexagons)', hit in ([near], []))

# 3b. the crops: the screen shows the middle of the frame, so a zone's blocks come from there; a block outside the crop is in no zone
for d in range(3):
    l = layout(d); ok = True
    for idx, share in ((1, 4944 / 6192), (2, 3504 / 6192)):
        crop = L.meter_crop(idx); m = block_map(l, 64, 64, crop)
        ok &= abs(crop / 65536 - share) < 1e-4
        for j in range(64):
            for i in range(64):
                u, v = (i + .5) / 64 - .5, (j + .5) / 64 - .5; z = m[j * 64 + i]
                if abs(u) > share / 2 + .01 or abs(v) > share / 2 + .01: ok &= z == 0xff
                elif z != 0xff:
                    cx, cy = centre(l, z); ok &= abs((u / share + .5) * W - cx) <= l.hw + 2 and abs((v / share + .5) * H - cy) <= l.r + 2
        s_, c = zones(l, [[1600] * 64 for _ in range(64)], 64, 64, crop)
        ok &= all(s_[z] == c[z] * 100 and c[z] > 0 for z in range(l.zones))
    check(f'layout {d}: the 35 and 50 mm crops: blocks of the middle 79.8 % and 56.6 % only, each in the zone drawn over it, no zone empty', ok)

# 3c. the fall-off and the zero point
for d in range(3):
    l = layout(d); ok = True
    for crop in (65536, L.meter_crop(1), L.meter_crop(2)):
        for z in range(l.zones):
            cx, cy = centre(l, z); r2 = (((cx - W / 2) ** 2 + (cy - H / 2) ** 2) / ((W / 2) ** 2 + (H / 2) ** 2)) * (crop / 65536) ** 2
            ok &= abs(L.meter_falloff(ctypes.byref(l), z, crop) / 256 - (0.92 * r2 + 0.08 * r2 * r2)) < 0.02
    check(f'layout {d}: the fall-off at every zone, whole frame and crops: 0.92 r^2 + 0.08 r^4 EV to 0.02', ok)
# test firmware 170, the spot-metered wall (record 21): the middle 8 x 8 blocks at 398.9 a pixel, gain 30816 of 16111, 16652 us, f/2.8; Tv 5, Av 3, Sv 5.034
q = lambda v: int(round(v * 256))
d0 = L.meter_scene(int(398.9 * 96 / 16 * 64), 64, 30816, 16111, 16652, q(3.0), 0) - (q(5.0) + q(3.0) - q(5.034) + 5 * 256) - 2214
check(f'zero point: the spot-metered wall of test firmware 170 reads {d0 / 256:+.3f} EV', abs(d0) <= 4)
d2 = L.meter_scene(int(2305.0 * 96 / 16 * 64), 64, 179104, 16111, 16652, q(3.0), 0) - (q(5.0) + q(3.0) - q(7.567) + 5 * 256) - 2214
check(f'the same wall at +2 EV of compensation (multi-segment metering) reads {d2 / 256:+.2f} EV', abs(d2 / 256 - 2.52) < 0.05)

# 3d. a value under 1 EV (a lower threshold): a grey tint with light text; `bare`: a zone without a value is not drawn
for d in range(3):
    l = layout(d); ok = True
    for z in range(l.zones):
        rs = rects(l, z, 2, 1); ok &= {r[4] for r in rs} == {0, 5, 3}
        rs = rects(l, z, 0, 0); ok &= {r[4] for r in rs} == {0, 5, 3}
        ok &= rects(l, z, 2, 3, 1) == [] and rects(l, z, 4, 6, 1) == [] and {r[4] for r in rects(l, z, 4, 6, 0)} == {0} and rects(l, z, -4, 3, 1) == rects(l, z, -4, 3, 0) != []
    check(f'layout {d}: under 1 EV a grey tint and light text; a zone without a value: its outline, or nothing when bare', ok)

# 4. the drawing: rectangles inside the zone's hexagon and the screen, no overlap between the tint and the outline, the label centred
for d in range(3):
    l = layout(d); ok = True; most = 0
    for z in range(l.zones):
        cx, cy = centre(l, z)
        for t in (0, 4, -5, 12):
            rs = rects(l, z, t); most = max(most, len(rs))
            ok &= all(w > 0 and h > 0 and x >= 0 and y >= 0 and x + w <= W and y + h <= H for x, y, w, h, c in rs)
            ok &= all(abs(x - cx) <= l.hw and abs(x + w - cx) <= l.hw and abs(y - cy) <= l.r and abs(y + h - cy) <= l.r for x, y, w, h, c in rs)
            tint = [r for r in rs if r[4] in (1, 2)]; ok &= bool(tint) == (abs(t) >= 3) and all(r[4] == (1 if t > 0 else 2) for r in tint)
            tx = [r for r in rs if r[4] in (3, 4)]
            ok &= bool(tx) == (abs(t) >= 3) and all(r[4] == (4 if t > 0 else 3) for r in tx) and not [r for r in rs if r[4] > 4]
            if tx:
                x0, x1 = min(r[0] for r in tx), max(r[0] + r[2] for r in tx); y0, y1 = min(r[1] for r in tx), max(r[1] + r[3] for r in tx)
                ok &= abs((x0 + x1) / 2 - cx) <= l.scale * 1.5 and abs((y0 + y1) / 2 - cy) <= l.scale and x1 - x0 < 2 * l.hw - 12
    check(f'layout {d}: every zone drawn inside its hexagon; from +-1 EV tinted with its label, centred and narrower than the zone, nothing but the outline below; at most {most} rectangles a zone', ok)

def picture(path, out):
    """A version 3 record as the camera would show it: zones against the exposure set, the fall-off taken off."""
    from PIL import Image
    d = open(path, 'rb').read(); h = struct.unpack_from('<32I', d, 0)
    if h[1] != 3: sys.exit('a version 3 record is needed (the exposure fields)')
    sizes = h[16:29]; off = [128 + sum(sizes[:k]) for k in range(13)]
    f32 = lambda o: struct.unpack_from('<f', d, o)[0]; u32 = lambda o: struct.unpack_from('<I', d, o)[0]
    tv, av, sv = f32(off[0] + 0xd0), f32(off[0] + 0xd4), f32(off[0] + 0xd8)
    gain, time_us, base, lv_av, crop = u32(off[2] + 0x20), u32(off[2] + 0xa0), u32(off[1] + 0x94), f32(off[2] + 0x60), L.meter_crop(d[off[7] + 0x3b2])
    columns, rows = h[10], h[11]; w = struct.unpack_from(f'<{rows * 5 * columns}I', d, off[10])
    lum = [[w[j * 5 * columns + i] for i in range(columns)] for j in range(rows)]
    exposure = q(tv) + q(av) - q(sv) + 5 * 256
    top = max(map(max, lum))
    colours = {0: (255, 255, 255, 179), 1: (255, 255, 255, 114), 2: (0, 0, 0, 141), 3: (255, 255, 255, 253), 4: (0, 0, 0, 253), 5: (96, 96, 96, 126)}
    sheet = Image.new('RGB', (W, 3 * H + 20), (20, 20, 20))
    for dn in range(3):
        l = layout(dn); s, c = zones(l, lum, columns, rows, crop)
        bg = Image.new('L', (columns, rows)); bg.putdata([min(255, int(255 * (v / top) ** .4545)) for row in lum for v in row])
        share = crop / 65536; box = (columns * (1 - share) / 2, rows * (1 - share) / 2, columns * (1 + share) / 2, rows * (1 + share) / 2)
        im = bg.resize((W, H), Image.BILINEAR, box=box).convert('RGBA')
        for z in range(l.zones):
            if not c[z]: continue
            t = L.meter_thirds(L.meter_scene(s[z], c[z], gain, base, time_us, q(lv_av), L.meter_falloff(ctypes.byref(l), z, crop)) - exposure - 2214)
            for x, y, ww, hh, col in rects(l, z, t):
                ov = Image.new('RGBA', (ww, hh), colours[col]); im.alpha_composite(ov, (x, y))
        sheet.paste(im.convert('RGB'), (0, dn * (H + 10)))
    sheet.save(out)

if len(sys.argv) == 3: picture(sys.argv[1], sys.argv[2])
print('ALL PASS' if not fails else f'{fails} FAILED')
sys.exit(1 if fails else 0)
