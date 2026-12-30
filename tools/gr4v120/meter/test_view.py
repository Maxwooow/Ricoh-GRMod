# SPDX-License-Identifier: GPL-2.0-only
"""The meter view's module run in a built firmware (unicorn), against meter_core.c on the computer.

    test_view.py BUILT_RTOS.bin RECORD.BIN [RECORD2.BIN]

BUILT_RTOS.bin: OUT.bin.rtos of tools/testfw/build.ts with {"meterView":true}.  RECORD*.BIN: version 3 records of the meter
log (the camera's own data: the blocks, the live view's exposure, the exposure set); the second one for the last layout.
The camera's functions the module calls are answered here; its four entries are entered as the camera enters them (the
call after the live view AE, SwitchModel::Notify's entry, the two ends of the layer render, the posted message's object)."""
import ctypes, os, struct, subprocess, sys, tempfile
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE
from unicorn.arm_const import *

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = 0x53000000
image = open(sys.argv[1], 'rb').read()
records = [open(p, 'rb').read() for p in sys.argv[2:4]]
fails = 0
def check(name, ok):
    global fails
    print(('PASS ' if ok else 'FAIL ') + name); fails += not ok

# --- the computer's side
tmp = tempfile.mkdtemp(); lib = os.path.join(tmp, 'm.so')
subprocess.run(['gcc', '-O2', '-shared', '-fPIC', '-o', lib, os.path.join(HERE, 'meter_core.c')], check=True)
L = ctypes.CDLL(lib)
class Layout(ctypes.Structure): _fields_ = [(k, ctypes.c_uint16) for k in ('rows', 'n', 'r', 'hw', 'zones', 'scale', 'cell', 'spare')]
FILL = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.c_int32, ctypes.c_int32, ctypes.c_int32, ctypes.c_int32, ctypes.c_uint32)
for f in ('meter_log2', 'meter_float_q8', 'meter_thirds', 'meter_falloff', 'meter_scene'): getattr(L, f).restype = ctypes.c_int32
L.meter_crop.restype = ctypes.c_uint32
W, H = 720, 480

def parse(d):
    h = struct.unpack_from('<32I', d, 0); sizes = h[16:29]; off = [128 + sum(sizes[:k]) for k in range(13)]
    sec = lambda k: bytearray(d[off[k]:off[k] + sizes[k]])
    return dict(record=sec(0), set=sec(1), lvx=sec(2), object=sec(3), tail=sec(4), result=sec(5), result_tail=sec(6), fs=sec(7), blocks=sec(10), columns=h[10], rows=h[11])

def expect(rec, density, exposure_q8, gain_factor=1):
    """-> thirds per zone, as the module must show them."""
    l = Layout(); L.meter_layout(density & 3, density >> 2, ctypes.byref(l))
    columns, rows = rec['columns'], rec['rows']; crop = L.meter_crop(rec['fs'][0x3b2])
    raw = (ctypes.c_uint32 * (rows * 5 * columns)).from_buffer_copy(rec['blocks'])
    m = (ctypes.c_uint8 * (rows * columns))(); L.meter_map(ctypes.byref(l), columns, rows, crop, m, (ctypes.c_int32 * 224)())
    s = (ctypes.c_uint32 * 80)(); c = (ctypes.c_uint16 * 80)(); L.meter_zones(ctypes.byref(l), m, raw, columns, rows, s, c)
    u = lambda b, o: struct.unpack_from('<I', b, o)[0]
    out = []
    for z in range(l.zones):
        v = L.meter_scene(s[z], c[z], u(rec['lvx'], 0x20) * gain_factor, u(rec['set'], 0x94), u(rec['lvx'], 0xa0), L.meter_float_q8(u(rec['lvx'], 0x60)), L.meter_falloff(ctypes.byref(l), z, crop))
        out.append(max(-12, min(12, L.meter_thirds(v - exposure_q8 - 2214))))
    return out
def exposure(rec, more=0.0):
    f = lambda o: L.meter_float_q8(struct.unpack_from('<I', rec['record'], o)[0])
    return f(0xd0) + f(0xd4) - f(0xd8) + 5 * 256 + int(round(more * 256))
def draw(surface, density, thirds, colours, threshold=3, bare=0):
    """The zones drawn on a surface (a list of 720 x 480 words) by the module's rule."""
    l = Layout(); L.meter_layout(density & 3, density >> 2, ctypes.byref(l)); mine = {c >> 24 for c in colours}
    def fill(u, x, y, w, h, c):
        for j in range(max(0, y), min(H, y + h)):
            for i in range(max(0, x), min(W, x + w)):
                a = surface[j * W + i] >> 24
                if a == 0 or a in mine: surface[j * W + i] = colours[c]
    cb = FILL(fill)
    for z in range(l.zones): L.meter_draw_zone(ctypes.byref(l), z, thirds[z], threshold, bare, cb, None)

# --- the camera's side
ctx = image.find(struct.pack('<I', 0x564d5247))
while ctx >= 0 and struct.unpack_from('<I', image, ctx + 4)[0] >> 24 != 0x55: ctx = image.find(struct.pack('<I', 0x564d5247), ctx + 4)
assert ctx >= 0, 'no meter view in this image'
(magic, SLOT, ALLOC, AE_HOLDER, SYSTEM, APP_OF, POST, INVALIDATE, GRID_VT, OBJECT, FILE_HOLDER, TIMER_HOLDER, TICK, CURRENT) = struct.unpack_from('<14I', image, ctx)
COLOURS = struct.unpack_from('<6I', image, ctx + 56); SETTINGS, = struct.unpack_from('<I', image, ctx + 80)
def setting(on=1, zones=0, bare=0, threshold=3, square=0): mu.mem_write(SETTINGS, bytes([on | zones << 1 | bare << 3 | square << 6, threshold ^ 3]))
CTX = BASE + ctx
word = lambda a: struct.unpack_from('<I', image, a - BASE)[0]
target = lambda a: a + 8 + (((word(a) & 0xffffff) ^ 0x800000) - 0x800000) * 4
sites = [BASE + o for o in range(0, ctx - 0x100000, 4) if image[o + 3] in (0xea, 0xeb) and CTX <= target(BASE + o) < CTX + 0x4000 and word(target(BASE + o)) in (0xe92d4010, 0xe92d500f)]   # a stub's first word
bl = [a for a in sites if word(a) >> 24 == 0xeb]; b = [a for a in sites if word(a) >> 24 == 0xea]
assert len(bl) == 1 and len(b) == 3, (list(map(hex, bl)), list(map(hex, b)))
FRAME_CALL = bl[0]
render = [a for a in b if sum(1 for x in b if target(x) == target(a)) == 2]; NOTIFY = [a for a in b if a not in render][0]
assert len(render) == 2 and render[1] - render[0] == 0x20
RENDER_END = render[0] - 0xd8 + 0x60
FRAME_AE = None  # found when the stub calls it

mu = Uc(UC_ARCH_ARM, UC_MODE_ARM)
mu.mem_map(BASE, 0x1800000); mu.mem_write(BASE, image)
mu.mem_map(0x55000000, 0x1000000)       # RAM (the state's slot)
mu.mem_map(0x58000000, 0x1000000)       # the objects here, the allocations from 0x58800000
mu.mem_map(0x6a400000, 0x100000)        # the blocks
mu.mem_map(0x70000000, 0x200000)        # the surface
mu.mem_map(0x5f000000, 0x100000)        # stack
mu.mem_map(0x10000, 0x1000)             # return and native stubs
OBJ, SET, LVX, FS, RESULT, RAW, REC, AEH, TASK = 0x58000000, 0x58010000, 0x58020000, 0x58030000, 0x58100000, 0x6a400000, 0x58040000, 0x58050000, 0x58060000
ROOT, CHILDREN, GRID, SURF, BUF = 0x58200000, 0x58201000, 0x58202000, 0x58203000, 0x70000000
SYS, APP, TIMERH, TIMER, FILEH, FSV, FSVT, EVENT = 0x58300000, 0x58301000, 0x58302000, 0x58303000, 0x58304000, 0x58305000, 0x58306000, 0x58307000
STOP, OPEN, WRITE, CLOSE = 0x10000, 0x10100, 0x10200, 0x10300
w32 = lambda a, v: mu.mem_write(a, struct.pack('<I', v & 0xffffffff))
r32 = lambda a: struct.unpack('<I', mu.mem_read(a, 4))[0]
def load(rec):
    mu.mem_write(OBJ, bytes(rec['object'])); mu.mem_write(OBJ + 0x1460, bytes(rec['tail'])); w32(OBJ + 8, SET); w32(OBJ + 0x20, FS); w32(OBJ + 0x1474, LVX)
    mu.mem_write(SET, bytes(rec['set'])); w32(SET + 8, RESULT); mu.mem_write(LVX, bytes(rec['lvx'])); mu.mem_write(FS, bytes(rec['fs']))
    mu.mem_write(RESULT, bytes(rec['result'])); mu.mem_write(RESULT + 0x14000, bytes(rec['result_tail'])); w32(RESULT + 0x1400c, RAW)
    mu.mem_write(RAW, bytes(rec['blocks'])); mu.mem_write(REC, bytes(rec['record']))
w32(AEH + 8, REC); w32(TASK + 0x34, OBJ)
w32(ROOT + 0xc, CHILDREN); w32(ROOT + 0x10, CHILDREN + 4); w32(CHILDREN, GRID); w32(GRID, GRID_VT); w32(ROOT + 0xec, SURF)
mu.mem_write(SURF + 2, b'\x05'); w32(SURF + 8, BUF); mu.mem_write(SURF + 0x18, struct.pack('<HH', W, H))
w32(TIMERH + 0xc, TIMER); w32(FILEH + 0x14, FSV); w32(FSV, FSVT); w32(FSVT + 0x20, OPEN); w32(FSVT + 0x2c, WRITE); w32(FSVT + 0x24, CLOSE)

log = dict(alloc=[], post=[], invalidate=[], files=[], ae=0)
heap = [0x58800000]; ticks = [0x12345678]; SHOOTING, PLAYBACK = 0x58308000, 0x58309000; current = [SHOOTING]
def native(uc, address, size, user):
    r = lambda k: uc.reg_read(k)
    ret = None
    if address == ALLOC: n = r(UC_ARM_REG_R0); ret = heap[0]; heap[0] += (n + 15) & ~15; log['alloc'].append(n)
    elif address == AE_HOLDER: ret = AEH
    elif address == SYSTEM: ret = SYS
    elif address == APP_OF: ret = APP if r(UC_ARM_REG_R0) == SYS else 0
    elif address == CURRENT: ret = current[0] if r(UC_ARM_REG_R0) == APP else 0
    elif address == POST: log['post'].append((r(UC_ARM_REG_R0), r(UC_ARM_REG_R1), r(UC_ARM_REG_R2), r(UC_ARM_REG_R3))); ret = 0
    elif address == INVALIDATE: log['invalidate'].append(r(UC_ARM_REG_R0)); ret = 0
    elif address == FILE_HOLDER: ret = FILEH
    elif address == TIMER_HOLDER: ret = TIMERH
    elif address == TICK: ticks[0] -= 300000; ret = ticks[0] & 0xffffffff
    elif address == OPEN:
        name = bytes(uc.mem_read(r(UC_ARM_REG_R1), 16)).split(b'\0')[0].decode(); w32(r(UC_ARM_REG_R3), 7); log['files'].append([name, b'']); ret = 1
    elif address == WRITE: log['files'][-1][1] = bytes(uc.mem_read(r(UC_ARM_REG_R2), r(UC_ARM_REG_R3))); ret = 1
    elif address == CLOSE: ret = 0
    elif address == log.get('frame_ae'): log['ae'] += 1; ret = r(UC_ARM_REG_R0)
    if ret is not None: uc.reg_write(UC_ARM_REG_R0, ret)        # the instruction there is `bx lr` (written below)
log['frame_ae'] = target(target(FRAME_CALL) + 4)     # the stub: push, then the camera's call
NATIVE = [ALLOC, AE_HOLDER, SYSTEM, APP_OF, CURRENT, POST, INVALIDATE, FILE_HOLDER, TIMER_HOLDER, TICK, OPEN, WRITE, CLOSE, log['frame_ae']]
for a in NATIVE: mu.mem_write(a, struct.pack('<I', 0xe12fff1e))
for a in NATIVE: mu.hook_add(UC_HOOK_CODE, native, begin=a, end=a)
REGS = [UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3, UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6, UC_ARM_REG_R7, UC_ARM_REG_R8, UC_ARM_REG_R9, UC_ARM_REG_R10, UC_ARM_REG_R11, UC_ARM_REG_R12, UC_ARM_REG_SP, UC_ARM_REG_LR]
def run(pc, regs, until=STOP):
    vals = [0x1000 + 0x111 * k for k in range(13)] + [0x5f080000, STOP]
    for k, v in regs.items(): vals[k] = v
    for reg, v in zip(REGS, vals): mu.reg_write(reg, v)
    mu.emu_start(pc, until, count=80_000_000)
    assert mu.reg_read(UC_ARM_REG_PC) == until, hex(mu.reg_read(UC_ARM_REG_PC))
    return vals, [mu.reg_read(reg) for reg in REGS]
def run_frame():
    # the camera's `bl`: lr = the next instruction; stop there
    vals = [0x1000 + 0x111 * k for k in range(13)] + [0x5f080000, 0]
    vals[4] = TASK; vals[0] = OBJ
    for reg, v in zip(REGS, vals): mu.reg_write(reg, v)
    mu.emu_start(FRAME_CALL, FRAME_CALL + 4, count=80_000_000)
    assert mu.reg_read(UC_ARM_REG_PC) == FRAME_CALL + 4
    after = [mu.reg_read(reg) for reg in REGS]
    assert after[4:12] == vals[4:12] and after[13] == vals[13], 'frame stub: callee-saved registers'
    return vals, after
def key(switch, kind, value=0):
    mu.mem_write(EVENT, struct.pack('<II', kind, value))
    before, after = run(NOTIFY, {0: 0x58400000, 1: switch, 2: EVENT}, until=NOTIFY + 4)
    w32(0x58400000 + 0x760, 0xabcd0123)
    ok = after[:3] == before[:3] and after[4:15] == before[4:15]      # r3 is the replaced instruction's: [r0 + 0x760]
    return ok
def rendered(which=0):
    before, after = run(render[which], {4: ROOT}, until=RENDER_END)
    return after == before
def callback():
    obj = OBJECT; fn = r32(r32(obj))
    before, after = run(fn, {0: obj, 1: 0x17d, 2: 0})
    return after[4:12] == before[4:12] and after[13] == before[13]
state = lambda: r32(SLOT)
def field(name):
    s = state(); names = ['magic', 'version', 'bytes', 'boot']
    if name in names: return r32(s + 4 * names.index(name))
    b = ['half', 'full', 'frozen', 'show', 'density', 'crop', 'map_density', 'map_crop', 'dump', 'jump', 'have', 'drawn']
    if name in b: return mu.mem_read(s + 16 + b.index(name), 1)[0]
    c = ['pending', 'pending_frames', 'changes', 'frames', 'computes', 'bad', 'jumps', 'posts', 'callbacks', 'invalidated', 'renders', 'draws', 'skipped', 'written', 'failed', 'keys', 'dumps', 'elsewhere', 'erased']
    return r32(s + 28 + 4 * c.index(name))
SHOWN = 28 + 19 * 4 + 11 * 4 + 8 + 16 + 16 + 8 + 4 * 160
shown = lambda n: list(struct.unpack(f'<{n}b', mu.mem_read(state() + SHOWN, n)))
def surface(): return list(struct.unpack(f'<{W * H}I', mu.mem_read(BUF, W * H * 4)))
def blank():
    s = [0] * (W * H)
    for j in range(0, 40):
        for i in range(W): s[j * W + i] = 0xff202020 if (i // 16) % 2 else 0x80000000     # the camera's own symbols: opaque and half transparent
    for j in range(200, 260):
        for i in range(300, 420): s[j * W + i] = 0xff00ff00
    mu.mem_write(BUF, struct.pack(f'<{W * H}I', *s)); return s

rec = parse(records[0]); rec2 = parse(records[-1]); load(rec)
ZONES = [14, 33, 67]

# 0. switched off (the settings as every camera has them): a half-press shows nothing
blank(); run_frame(); ok = key(2, 2)
for _ in range(8): run_frame()
ok &= field('show') == 0 and field('computes') == 0 and not log['post'] and key(2, 1)
for _ in range(2): run_frame()
check('switched off: nothing measured, nothing posted', ok)
setting(on=1); log['files'].clear()

# 1. nothing while the release is not touched
blank(); run_frame(); run_frame()
ok = state() != 0 and field('magic') == 0x564d5247 and log['alloc'][1] == 4096 and field('bytes') == log['alloc'][0] and log['ae'] == 13
ok &= rendered(0) and field('renders') == 1 and field('draws') == 0 and surface() == blank()
for _ in range(10): run_frame()
check('no half-press: the state made, the camera\'s call kept, the shooting screen\'s root seen, nothing drawn, nothing posted', ok and not log['post'] and field('show') == 0)

# 2. a half-press: the values of the camera's record, a message posted once
ok = key(2, 2)
for _ in range(8): run_frame()
want = expect(rec, 0, exposure(rec))
ok &= field('half') == 1 and field('show') == 1 and field('computes') >= 1 and shown(14) == want and log['post'] == [(APP, 0x17d, 0, OBJECT)] and field('pending') == 1
check(f'half-press: {ZONES[0]} zones as meter_core gives them for the record ({min(want)}..{max(want)} thirds), one message posted', ok)
ok = callback() and log['invalidate'] == [ROOT] and field('pending') == 0
base = blank(); ok &= rendered(0); draw(base, 0, want, COLOURS)
got = surface()
check('the message in the UI\'s task: the root invalidated; after the render the zones are on the surface, pixel for pixel, the camera\'s own pixels untouched', ok and got == base and got != blank())
ok = rendered(1) and surface() == base
check('drawn again after a partial render: the same pixels (its own are replaced, nothing else)', ok)

# 3. the exposure set changes while held: the values follow
mu.mem_write(REC + 0xd0, struct.pack('<f', struct.unpack_from('<f', rec['record'], 0xd0)[0] + 1.0))
for _ in range(8): run_frame()
want = expect(rec, 0, exposure(rec, 1.0))
check('one stop less exposure (Tv + 1): every zone 3 thirds lower (to the limit), a second message', shown(14) == want and len(log['post']) == 2 and callback())

# 4. a whole frame that jumps is not taken at once
before = field('computes'); g = r32(LVX + 0x20); w32(LVX + 0x20, g * 4)
for _ in range(4): run_frame()
ok = field('jumps') == 1 and field('computes') == before and shown(14) == want
for _ in range(4): run_frame()
want4 = expect(rec, 0, exposure(rec, 1.0), 4)
check('the live view\'s gain times 4 in one frame: that frame left out, the next one taken', ok and field('computes') == before + 1 and shown(14) == want4)
w32(LVX + 0x20, g)
for _ in range(16): run_frame()       # back: left out once, then taken twice (the frame before the last is what a full press keeps)
callback()

# 5. a picture: the values stay after the release, follow the exposure set, not the scene; the state written to the card
ok = key(3, 2) and field('full') == 1
ok &= key(3, 1) and key(2, 1) and field('frozen') == 1 and field('half') == 0
mu.mem_write(RAW, bytes(rec2['blocks'])) if rec2 is not rec else None
for _ in range(8): run_frame()
want = expect(rec, 0, exposure(rec, 1.0))
ok &= shown(14) == want and field('show') == 1 and len(log['files']) == 1 and log['files'][0][0].startswith('C:\\MV') and log['files'][0][0].endswith('01.BIN') and len(log['files'][0][1]) == field('bytes')
mu.mem_write(REC + 0xd0, struct.pack('<f', struct.unpack_from('<f', rec['record'], 0xd0)[0]))
for _ in range(8): run_frame()
want = expect(rec, 0, exposure(rec))
check('after a picture: values kept (the scene behind them changed, they did not), the exposure set back: they follow; one file of the state', ok and shown(14) == want)
callback()

# 5b. playback while values are kept: another controller is current.  The root drawn there gets no values, and the ones
# still on the surface are taken off (also when it is another root of the same surface that is drawn); back on the
# shooting screen they are drawn again.
base = blank(); ok = rendered(0); draw(base, 0, want, COLOURS); ok &= surface() == base and field('drawn') == 1
current[0] = PLAYBACK
mu.mem_write(BUF, struct.pack(f'<{W * H}I', *base)); clean = [0] * (W * H)
for j in range(0, 40):
    for i in range(W): clean[j * W + i] = 0xff202020 if (i // 16) % 2 else 0x80000000
for j in range(200, 260):
    for i in range(300, 420): clean[j * W + i] = 0xff00ff00
ok &= rendered(1) and surface() == clean and field('drawn') == 0 and field('erased') == 1 and field('elsewhere') == 1
ok &= rendered(0) and surface() == clean and field('erased') == 1
check('playback (another controller): the values on the surface are taken off, pixel for pixel, and none are drawn', ok)
current[0] = SHOOTING; ok = rendered(0) and surface() == base
mu.mem_write(BUF, struct.pack(f'<{W * H}I', *base)); current[0] = PLAYBACK
OTHER = 0x58210000; w32(OTHER + 0xc, 0); w32(OTHER + 0x10, 0); w32(OTHER + 0xec, SURF)
before, after = run(render[0], {4: OTHER}, until=RENDER_END)
ok &= after == before and surface() == clean and field('erased') == 2
current[0] = SHOOTING; ok &= rendered(0) and surface() == base
check('back on the shooting screen: drawn again; another root on the same surface in playback: taken off there too', ok)

# 6. the next half-press: the next layout, the second record
load(rec2); n0 = len(log['post'])
setting(zones=1); run_frame(); ok = field('show') == 0 and field('frozen') == 0     # another layout: the kept values go
ok &= key(2, 2) and field('density') == 1
for _ in range(12): run_frame()
want = expect(rec2, 1, exposure(rec2))
ok &= shown(33) == want
callback(); base = blank(); ok &= rendered(0); draw(base, 1, want, COLOURS)
check(f'the 33-zone layout set: {ZONES[1]} zones, the second record ({min(want)}..{max(want)} thirds), drawn pixel for pixel', ok and surface() == base)
# a release without a picture: nothing shown any more
ok = key(2, 1)
for _ in range(3): run_frame()
ok &= field('show') == 0 and field('frozen') == 0
callback(); base = blank(); ok &= rendered(0) and surface() == base
check('released without a picture: the values go (a message, the root drawn without them)', ok and len(log['files']) >= 2)
# the same layout again (no picture), then a picture and the third layout
ok = key(2, 2) and field('density') == 1
for _ in range(8): run_frame()
ok &= key(3, 2) and key(3, 1) and key(2, 1) and field('frozen') == 1 and field('density') == 1
setting(zones=2); ok &= key(2, 2)
for _ in range(12): run_frame()
ok &= field('density') == 2
want = expect(rec2, 2, exposure(rec2))
ok &= shown(67) == want
callback(); base = blank(); ok &= rendered(0); draw(base, 2, want, COLOURS)
check(f'third layout: {ZONES[2]} zones ({min(want)}..{max(want)} thirds), drawn pixel for pixel', ok and surface() == base)

# 6b. the threshold and the bare zones: the same values drawn the other way at once, without a new measurement
for threshold, bare in ((0, 0), (1, 1), (6, 1), (3, 1)):
    setting(zones=2, threshold=threshold, bare=bare); n = len(log['post'])
    for _ in range(4): run_frame()
    ok = len(log['post']) == n + 1 and callback()
    base = blank(); ok &= rendered(0); draw(base, 2, want, COLOURS, threshold, bare)
    check(f'threshold {threshold} thirds, bare {bare}: drawn again that way, pixel for pixel', ok and surface() == base)
setting(zones=2)
for _ in range(4): run_frame()
callback()
# 6d. squares: the three layouts, the middle square on the middle of the picture
for d, n in ((0, 15), (1, 35), (2, 77)):
    setting(zones=d, square=1); key(2, 1); run_frame(); ok = key(2, 2)
    for _ in range(12): run_frame()
    want = expect(rec2, 4 | d, exposure(rec2)); ok &= field('density') == (4 | d) and shown(n) == want
    callback(); base = blank(); ok &= rendered(0); draw(base, 4 | d, want, COLOURS)
    check(f'squares, {n}: the values of meter_core, drawn pixel for pixel', ok and surface() == base and base != blank())
setting(zones=2); key(2, 1); run_frame(); key(2, 2)
for _ in range(12): run_frame()
want = expect(rec2, 2, exposure(rec2)); callback()
# 6c. switched off while values are shown: they go
setting(on=0, zones=2); n = len(log['post'])
for _ in range(2): run_frame()
ok = field('show') == 0 and len(log['post']) == n + 1 and callback()
base = blank(); ok &= rendered(0) and surface() == base
check('switched off while shown: the values go', ok)
setting(zones=2); key(2, 1); key(2, 2)
for _ in range(12): run_frame()
callback()

# 7. a root that is not the shooting screen's, a surface that is not 32-bit: left alone
w32(GRID, GRID_VT + 4); base = blank(); ok = rendered(0) and surface() == base; w32(GRID, GRID_VT)
mu.mem_write(SURF + 2, b'\x03'); ok &= rendered(0) and surface() == base; mu.mem_write(SURF + 2, b'\x05')
check('another root, or a surface of another format: nothing drawn', ok)
# 8. no block data: counted, nothing changes
w32(SET + 8, 0); n = field('bad')
for _ in range(8): run_frame()
check('no block data: left out and counted', field('bad') > n)
print('ALL PASS' if not fails else f'{fails} FAILED')
sys.exit(1 if fails else 0)
