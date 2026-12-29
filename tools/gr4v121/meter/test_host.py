# SPDX-License-Identifier: GPL-2.0-only
"""meter_core.c on the computer: compiled with the host's compiler, called through ctypes.

    test_host.py                         the checks
    test_host.py RECORD.BIN OUT.png      also: a meter log record's blocks drawn in the three layouts, as the camera will draw them
                                         (zones against the frame's mean; the record of tools/gr4v121/meterlog, version 2 or 3)"""
import ctypes, math, os, struct, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
tmp = tempfile.mkdtemp()
lib = os.path.join(tmp, 'meter_core.so')
subprocess.run(['gcc', '-O2', '-Wall', '-Wextra', '-Werror', '-shared', '-fPIC', '-o', lib, os.path.join(HERE, 'meter_core.c')], check=True)
L = ctypes.CDLL(lib)

class Layout(ctypes.Structure):
    _fields_ = [(k, ctypes.c_uint16) for k in ('rows', 'n', 'r', 'hw', 'zones', 'scale')]
FILL = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.c_int32, ctypes.c_int32, ctypes.c_int32, ctypes.c_int32, ctypes.c_uint32)
L.meter_log2.restype = ctypes.c_int32; L.meter_float_q8.restype = ctypes.c_int32; L.meter_thirds.restype = ctypes.c_int32; L.meter_label.restype = ctypes.c_uint32
W, H = 720, 480
fails = 0
def check(name, ok):
    global fails
    print(('PASS ' if ok else 'FAIL ') + name); fails += not ok

def layout(d):
    l = Layout(); L.meter_layout(d, ctypes.byref(l)); return l
def centre(l, z):
    x, y = ctypes.c_int32(), ctypes.c_int32(); L.meter_centre(ctypes.byref(l), z, ctypes.byref(x), ctypes.byref(y)); return x.value, y.value
def label(t):
    b = ctypes.create_string_buffer(6); n = L.meter_label(t, b); return b.value.decode(), n
def zones(l, lum, columns, rows):
    raw = (ctypes.c_uint32 * (rows * 5 * columns))()
    for j in range(rows):
        for i in range(columns): raw[j * 5 * columns + i] = lum[j][i]
    s = (ctypes.c_uint32 * 80)(); c = (ctypes.c_uint16 * 80)()
    L.meter_zones(ctypes.byref(l), raw, columns, rows, s, c)
    return list(s)[:l.zones], list(c)[:l.zones]
def rects(l, z, t):
    out = []
    cb = FILL(lambda u, x, y, w, h, c: out.append((x, y, w, h, c)))
    L.meter_draw_zone(ctypes.byref(l), z, t, cb, None)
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

# 2. log2, floats, thirds, labels
worst = max(abs(L.meter_log2(x) - 256 * math.log2(x)) for x in list(range(1, 70000)) + [2 ** k + j for k in range(17, 32) for j in (0, 1, 12345, 2 ** k - 1)])
check(f'log2 * 256 within {worst:.2f} of the true value (1 .. 2^32 - 1): under 0.006 EV', worst <= 1.5)
f = lambda v: struct.unpack('<I', struct.pack('<f', v))[0]
vals = [0.0, 1.0, -1.0, 3.0, 5.0, 5.406, 7.594, -2.3333, 0.3333, 9.96578, 0.001, 100.0, -100.0, 1 / 512, 127.99, 128.0, 1e9]
check('floats to q8: rounded to 1/256, clamped at 128', all(L.meter_float_q8(f(v)) == max(-32767, min(32767, int(math.floor(abs(struct.unpack('<f', struct.pack('<f', v))[0]) * 256 + .5)) * (1 if v >= 0 else -1))) for v in vals))
check('thirds: rounded half away from zero', [L.meter_thirds(q) for q in (0, 42, 43, 85, 128, 213, 214, 256, -42, -43, -256, 768, -810)] == [0, 0, 1, 1, 2, 2, 3, 3, 0, -1, -3, 9, -9])
check('labels', [label(t)[0] for t in (0, 1, 2, 3, 4, 8, 9, 10, -1, -2, -3, -9, -10, 30)] == ['0', '+0.3', '+0.7', '+1.0', '+1.3', '+2.7', '+3.0', '+', '-0.3', '-0.7', '-1.0', '-3.0', '-', '+'])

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
            plate = [r for r in rs if r[4] == 5]; ok &= len(plate) == (1 if abs(t) < 3 else 0) and all(any(p[0] <= r[0] and p[1] <= r[1] and r[0] + r[2] <= p[0] + p[2] and r[1] + r[3] <= p[1] + p[3] for p in plate) for r in tx if plate)
            if tx:
                x0, x1 = min(r[0] for r in tx), max(r[0] + r[2] for r in tx); y0, y1 = min(r[1] for r in tx), max(r[1] + r[3] for r in tx)
                ok &= abs((x0 + x1) / 2 - cx) <= l.scale * 1.5 and abs((y0 + y1) / 2 - cy) <= l.scale and x1 - x0 < 2 * l.hw - 12
    check(f'layout {d}: every zone drawn inside its hexagon, tinted from +-1 EV, its label centred and narrower than the zone; at most {most} rectangles a zone', ok)

def picture(path, out):
    from PIL import Image
    d = open(path, 'rb').read(); h = struct.unpack_from('<32I', d, 0)
    n = 12 if h[1] == 2 else 13; sizes = h[16:16 + n]; o = 128 + sum(sizes[:10])
    columns, rows = h[10], h[11]; w = struct.unpack_from(f'<{rows * 5 * columns}I', d, o)
    lum = [[w[j * 5 * columns + i] for i in range(columns)] for j in range(rows)]
    ref = L.meter_log2(sum(map(sum, lum)) // (columns * rows) >> 4)
    top = max(map(max, lum))
    colours = {0: (255, 255, 255, 230), 1: (255, 255, 255, 150), 2: (0, 0, 0, 128), 3: (255, 255, 255, 255), 4: (0, 0, 0, 255), 5: (0, 0, 0, 128)}
    sheet = Image.new('RGB', (W, 3 * H + 20), (20, 20, 20))
    for dn in range(3):
        l = layout(dn); s, c = zones(l, lum, columns, rows)
        bg = Image.new('L', (columns, rows)); bg.putdata([min(255, int(255 * (v / top) ** .4545)) for row in lum for v in row])
        im = bg.resize((W, H), Image.BILINEAR).convert('RGBA')
        for z in range(l.zones):
            t = L.meter_thirds(L.meter_log2(s[z] // c[z]) - ref)
            for x, y, ww, hh, col in rects(l, z, t):
                ov = Image.new('RGBA', (ww, hh), colours[col]); im.alpha_composite(ov, (x, y))
        sheet.paste(im.convert('RGB'), (0, dn * (H + 10)))
    sheet.save(out)

if len(sys.argv) == 3: picture(sys.argv[1], sys.argv[2])
print('ALL PASS' if not fails else f'{fails} FAILED')
sys.exit(1 if fails else 0)
