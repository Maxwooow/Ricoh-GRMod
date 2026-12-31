# SPDX-License-Identifier: GPL-2.0-only
"""The meter view's module run in a built firmware (unicorn), against meter_core.c on the computer.

    test_view.py BUILT_RTOS.bin RECORD.BIN [RECORD2.BIN]

BUILT_RTOS.bin: OUT.bin.rtos of tools/testfw/build.ts with {"meterView":true}.  RECORD*.BIN: version 3 records of the meter
log (the camera's own data: the blocks, the live view's exposure, the exposure set); the second one for the last layout.
The camera's functions the module calls are answered here; its four entries are entered as the camera enters them (the
call after the live view AE, SwitchModel::Notify's entry, the two ends of the layer render, the posted message's object,
the JPEG step's entry)."""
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
COLOURS = struct.unpack_from('<6I', image, ctx + 56); SETTINGS, CACHE, CACHE_IN, CACHE_OUT = struct.unpack_from('<4I', image, ctx + 80)
def setting(on=1, zones=0, bare=0, threshold=3, square=0, burn=0, no_picture=0):      # no_picture: test firmware 178's bit, not read any more
    mu.mem_write(SETTINGS, bytes([on | zones << 1 | bare << 3 | burn << 4 | no_picture << 5 | square << 6, threshold ^ 3]))
CTX = BASE + ctx
word = lambda a: struct.unpack_from('<I', image, a - BASE)[0]
target = lambda a: a + 8 + (((word(a) & 0xffffff) ^ 0x800000) - 0x800000) * 4
# the camera's words that lead to the module's stubs (a stub's first word is one of two pushes).  With other additions in
# the build a word may be theirs: the live-view shade's stubs end in the branch to the render stub; the frame stub calls
# flash TTL's stub and the key stub goes on to sensor shift's (see meterview.ts).
# (the module and its context are appended early, its other stubs late: a stub is anywhere after the context)
END = BASE + len(image) - 8
MOVW0 = 0xe3000000 | (CTX & 0xfff) | ((CTX & 0xf000) << 4); MOVT0 = 0xe3400000 | ((CTX >> 16) & 0xfff) | (((CTX >> 16) & 0xf000) << 4)
def is_stub(t):       # a push first, and the context loaded into r0 within its first words
    return CTX <= t < END and word(t) in (0xe92d4010, 0xe92d500f) and any(word(t + 4 * k) == MOVW0 and word(t + 4 * k + 4) == MOVT0 for k in range(1, 5))
sites = [BASE + o for o in range(0, len(image) - 4, 4) if image[o + 3] in (0xea, 0xeb) and is_stub(target(BASE + o))]
bl = [a for a in sites if word(a) >> 24 == 0xeb]; b = [a for a in sites if word(a) >> 24 == 0xea]
assert len(bl) == 1 and len(b) >= 4, (list(map(hex, bl)), list(map(hex, b)))
FRAME_CALL = bl[0]
JPEG = [a for a in b if word(target(a) + 4) == 0xe5912008][0]; b = [a for a in b if a != JPEG]      # the stub's `ldr r2, [r1, #8]`
counts = {t: sum(1 for x in b if target(x) == t) for t in {target(x) for x in b}}
render_all = sorted(a for a in b if counts[target(a)] >= 2); NOTIFY = [a for a in b if counts[target(a)] == 1][0]
# an interface theme (uiskin/privateframe.ts) has its own copies of the layer render, each with the two branches: pairs 0x20 apart
assert len(render_all) % 2 == 0 and len([a for a in b if counts[target(a)] == 1]) == 1, list(map(hex, b))
render = render_all[:2]; THEME_COPIES = [(render_all[k], render_all[k + 1]) for k in range(2, len(render_all), 2)]
assert all(y - x == 0x20 for x, y in THEME_COPIES)
last_branch = lambda stub: [a for a in range(stub, stub + 0x40, 4) if word(a) >> 24 == 0xea][0]
RENDER_END = target(last_branch(target(render[0])))
NOTIFY_ON = target(last_branch(target(NOTIFY)))          # the camera's second instruction, or sensor shift's stub
# (an addition installed later may enter Notify first and come on to this stub: the iOS Style theme's touch module does)
OTHERS = dict(shade=render[1] - render[0] != 0x20, shift=word(last_branch(target(NOTIFY)) - 4) != 0xe5903760)
FRAME_AE = None  # found when the stub calls it

mu = Uc(UC_ARCH_ARM, UC_MODE_ARM)
mu.mem_map(BASE, 0x1800000); mu.mem_write(BASE, image)
mu.mem_map(0x55000000, 0x1000000)       # RAM (the state's slot)
mu.mem_map(0x58000000, 0x1000000)       # the objects here, the allocations from 0x58800000
mu.mem_map(0x6a400000, 0x100000)        # the blocks
mu.mem_map(0x70000000, 0x200000)        # the surface
mu.mem_map(0x5f000000, 0x100000)        # stack
mu.mem_map(0x10000, 0x1000)             # return and native stubs
mu.mem_map(0x80000000, 0x400000)        # pictures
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
    elif address == CACHE: ret = CACHE_OBJECT
    elif address in (CACHE_IN, CACHE_OUT): log['cache'].append((address == CACHE_OUT, r(UC_ARM_REG_R0), r(UC_ARM_REG_R1), r(UC_ARM_REG_R2))); ret = 0
    if ret is not None: uc.reg_write(UC_ARM_REG_R0, ret)        # the instruction there is `bx lr` (written below)
log['frame_ae'] = target(target(FRAME_CALL) + 4)     # the stub: push, then the camera's call
log['cache'] = []; CACHE_OBJECT = 0x58500000
DUMP = FILE_HOLDER != 0       # a test build: the state is written to the card at each release of a half-press; the app's builds write nothing
NATIVE = [CACHE, CACHE_IN, CACHE_OUT, ALLOC, AE_HOLDER, SYSTEM, APP_OF, CURRENT, POST, INVALIDATE, TIMER_HOLDER, TICK, OPEN, WRITE, CLOSE, log['frame_ae']] + ([FILE_HOLDER] if DUMP else [])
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
went_on = []
def notify_goes_on(uc, address, size, user):
    if user_stop[0]: went_on.append([uc.reg_read(reg) for reg in REGS]); uc.emu_stop()
user_stop = [0]
def notify(switch, kind):
    """SwitchModel::Notify entered as the camera enters it -> (the registers when the camera's function is gone on with at its
    second instruction, or None when the stub returns instead; the registers given; the registers at the end)."""
    mu.mem_write(EVENT, struct.pack('<II', kind, 0)); w32(0x58400000 + 0x760, 0xabcd0123)
    vals = [0x1000 + 0x111 * k for k in range(13)] + [0x5f080000, STOP]; vals[0], vals[1], vals[2] = 0x58400000, switch, EVENT
    for reg, v in zip(REGS, vals): mu.reg_write(reg, v)
    went_on.clear(); user_stop[0] = 1; mu.emu_start(NOTIFY, STOP, count=1_000_000); user_stop[0] = 0
    after = [mu.reg_read(reg) for reg in REGS]
    assert went_on or mu.reg_read(UC_ARM_REG_PC) == STOP
    return (went_on[0] if went_on else None), vals, after
def key(switch, kind, value=0):
    """True: the camera's function goes on, with its registers and r3 = [r0 + 0x760] (the instruction the branch replaced);
    with sensor shift in the build, its stub is gone on to with every register as the camera gave it."""
    on, before, after = notify(switch, kind)
    if OTHERS['shift']: return on is not None and on == before
    return on is not None and on[:3] == before[:3] and on[3] == 0xabcd0123 and on[4:15] == before[4:15]
mu.hook_add(UC_HOOK_CODE, notify_goes_on, begin=NOTIFY_ON, end=NOTIFY_ON)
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
    b = ['half', 'full', 'spare_frozen', 'show', 'density', 'crop', 'map_density', 'map_crop', 'dump', 'jump', 'have', 'drawn', 'spare_blocked', 'burn', 'burn_density', 'spare_fast']
    if name in b: return mu.mem_read(s + 16 + b.index(name), 1)[0]
    c = ['pending', 'pending_frames', 'changes', 'frames', 'computes', 'bad', 'jumps', 'posts', 'callbacks', 'invalidated', 'renders', 'draws', 'skipped', 'written', 'failed', 'keys', 'dumps', 'elsewhere', 'erased']
    if name in c: return r32(s + 32 + 4 * c.index(name))
    return r32(s + BURN + 4 * ['burn_style', 'burn_frame', 'burns', 'band'].index(name))
BURN = 32 + 19 * 4 + 11 * 4 + 8 + 16 + 16 + 8
SHOWN = BURN + 16 + 80 + 4 * 160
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
# from the camera's own two branches at the render's ends (with the live-view shade in the build they lead through its
# stubs first: this root has no bands, so it changes nothing and comes on to the module's stub)
for k, off in enumerate((0xd8, 0xf8)):
    blank(); before, after = run(RENDER_END - 0x60 + off, {4: ROOT}, until=RENDER_END)
    ok = after == before and surface() == base
    check(f"from the camera's render end {k + 1}{' (through the shade\'s stub)' if OTHERS['shade'] else ''}: the zones drawn, every register as it was", ok)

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
for _ in range(16): run_frame()       # back: left out once, then taken
callback()

# 5. a full press does nothing to the display: the values go on following the scene while the release is held, and go
# when it is let go (until version 5 they stayed after a picture; the owner dropped that after test firmware 178)
want = expect(rec, 0, exposure(rec, 1.0)); ok = shown(14) == want
ok &= key(3, 2) and field('full') == 1
mu.mem_write(RAW, bytes(rec2['blocks'])) if rec2 is not rec else None
for _ in range(16): run_frame()
changed = [dict(rec, blocks=rec2['blocks']) if rec2 is not rec else rec][0]
want2 = expect(changed, 0, exposure(rec, 1.0)); ok &= shown(14) == want2 and field('show') == 1 and (rec2 is rec or want2 != want)
mu.mem_write(REC + 0xd0, struct.pack('<f', struct.unpack_from('<f', rec['record'], 0xd0)[0]))
for _ in range(8): run_frame()
want = expect(changed, 0, exposure(rec)); ok &= shown(14) == want
check('pressed through and held: the values go on following the scene and the exposure set', ok)
callback()
# 5b. another controller while the values show (playback entered with the release still held, or before the UI has
# drawn the screen without them): the root drawn there gets no values, and the ones still on the surface are taken
# off (also when it is another root of the same surface that is drawn); back on the shooting screen they are drawn again.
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
# 5c. the release let go after the picture: the values go, the state is written to the card
n = len(log['post']); ok = key(3, 1) and field('full') == 0 and key(2, 1) and field('half') == 0
for _ in range(3): run_frame()
ok &= field('show') == 0 and len(log['post']) == n + 1 and callback()
base = blank(); ok &= rendered(0) and surface() == base
ok &= (len(log['files']) == 1 and log['files'][0][0].startswith('C:\\MV') and log['files'][0][0].endswith('01.BIN') and len(log['files'][0][1]) == field('bytes')) if DUMP else not log['files']
for _ in range(12): run_frame()
ok &= field('show') == 0 and len(log['post']) == n + 1
check('let go after a picture: the values go (a message, the root drawn without them) and stay away; one file of the state in a test build, none otherwise', ok)

# 6. the next half-press: the next layout, the second record
load(rec2); n0 = len(log['post'])
setting(zones=1); run_frame(); ok = field('show') == 0
ok &= key(2, 2) and field('density') == 1
for _ in range(12): run_frame()
want = expect(rec2, 1, exposure(rec2))
ok &= shown(33) == want
callback(); base = blank(); ok &= rendered(0); draw(base, 1, want, COLOURS)
check(f'the 33-zone layout set: {ZONES[1]} zones, the second record ({min(want)}..{max(want)} thirds), drawn pixel for pixel', ok and surface() == base)
# a release without a picture: nothing shown any more
ok = key(2, 1)
for _ in range(3): run_frame()
ok &= field('show') == 0
callback(); base = blank(); ok &= rendered(0) and surface() == base
check('released without a picture: the values go (a message, the root drawn without them)', ok and (len(log['files']) >= 2 if DUMP else not log['files']))
# the same layout again, a picture, and the third layout
ok = key(2, 2) and field('density') == 1
for _ in range(8): run_frame()
ok &= key(3, 2) and key(3, 1) and key(2, 1) and field('density') == 1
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

# 9. test firmware 178's bit "a full press takes no picture" is not read: a camera that still has it set takes pictures,
# and Notify is always gone on with
w32(SET + 8, RESULT); load(rec2); setting(zones=0, no_picture=1); key(2, 1); run_frame()
ok = key(2, 2)
for _ in range(12): run_frame()
ok &= shown(14) == expect(rec2, 0, exposure(rec2)) and key(3, 2) and key(3, 1) and key(2, 1)
check('the dropped "Take Picture" bit set: nothing is kept from the camera', ok)

# 10. Imprint on Picture: the picture taken while values show gets them drawn in, as the screen has them, into every
# picture of the JPEG step (the photo; a smaller one of another shape, the photo between bars), once.
PIC, CONFIG, ARG, PLANES = 0x58600000, 0x58601000, 0x58602000, 0x80000000
def picture(k, width, height, stride, y, c, fmt=1):
    mu.mem_write(PIC + 0x40 * k, struct.pack('<B3xIII6H4x', fmt, y, c, stride * height, width, height, stride, height, 0, 0))
    return PIC + 0x40 * k
def planes(y, c, stride, height, seed):
    ya = bytes((seed + 7 * i + (i // stride) * 3) & 0xff for i in range(stride * height)); ca = bytes((seed * 3 + 5 * i) & 0xff for i in range(stride * height))
    mu.mem_write(y, ya); mu.mem_write(c, ca); return bytearray(ya), bytearray(ca)
def burn_reference(ya, ca, width, height, stride, main, density, thirds, threshold=3, bare=0):
    """What the module must make of the planes (the same arithmetic, written again here)."""
    l = Layout(); L.meter_layout(density & 3, density >> 2, ctypes.byref(l))
    rw, rh = width, height
    if (width, height) != main:
        a1, a2 = width * main[1], height * main[0]
        if a1 > a2 + (a2 >> 6): rw = a2 // main[1]
        elif a2 > a1 + (a1 >> 6): rh = a1 // main[0]
    cx0, cy0 = (width - rw) >> 1, (height - rh) >> 1; cx1, cy1 = cx0 + rw, cy0 + rh
    fw, fh = (rw, rw * 2 // 3) if rw * 2 > rh * 3 else (rh * 3 // 2, rh)
    x0 = cx0 + int((rw - fw) / 2); y0 = cy0 + int((rh - fh) / 2); sx, sy = (fw << 16) // W, (fh << 16) // H
    luma = {1: 235, 0: 235, 2: 16, 3: 235, 4: 16, 5: 100}; alpha = {0: 179, 1: 115, 2: 141, 3: 256, 4: 256, 5: 128}
    def fill(u, x, y, w, h, c):
        xa, xb = max(cx0, x0 + ((max(0, x) * sx) >> 16)), min(cx1, x0 + ((max(0, x + w) * sx) >> 16))
        ya_, yb = max(cy0, y0 + ((max(0, y) * sy) >> 16)), min(cy1, y0 + ((max(0, y + h) * sy) >> 16))
        if xa >= xb or ya_ >= yb: return
        a = alpha[c]; b_ = 256 - a
        for j in range(ya_, yb):
            for i in range(xa, xb): ya[j * stride + i] = (ya[j * stride + i] * b_ + luma[c] * a) >> 8
            for i in range(xa & ~1, (xb + 1) & ~1): ca[j * stride + i] = (ca[j * stride + i] * b_ + 128 * a) >> 8
    cb = FILL(fill)
    for z in range(l.zones): L.meter_draw_zone(ctypes.byref(l), z, thirds[z], threshold, bare, cb, None)
    return (cy0 * stride, cy1 * stride)
def jpeg_step():
    """The JPEG step entered as the camera enters it; -> True when it goes on as the camera's (or to the date imprint's stub) with every register as it was."""
    stub = target(JPEG); last = [a for a in range(stub, stub + 0x40, 4) if word(a) >> 24 == 0xea][0]; on = target(last)
    vals = [0x1000 + 0x111 * k for k in range(13)] + [0x5f080000, 0x10800]; vals[0], vals[1] = 0x58603000, ARG
    for reg, v in zip(REGS, vals): mu.reg_write(reg, v)
    mu.emu_start(JPEG, on, count=400_000_000)
    after = [mu.reg_read(reg) for reg in REGS]
    if on == JPEG + 4: vals[12] = vals[13]                       # the camera's first instruction, done in the stub: mov ip, sp
    else: assert CTX - 0x100000 < on and word(on) == 0xe92d500f  # the date imprint's stub
    return mu.reg_read(UC_ARM_REG_PC) == on and after == vals
w32(ARG + 8, CONFIG)
def take(burn, sizes, density_setting=0, square=0, threshold=3, bare=0, show=True):
    setting(zones=density_setting, square=square, threshold=threshold, bare=bare, burn=burn); key(2, 1); run_frame()
    key(2, 2)
    for _ in range(12 if show else 1): run_frame()
    callback(); rendered(0)
    return key(3, 2)
for name, sizes, dset, sq, th, bare in (('3:2 photo, a 4:3 picture with it', ((1200, 800, 1216), (640, 480, 640)), 0, 0, 3, 0), ('1:1 photo (the screen\'s frame is wider than the photo), squares, values from 0.3 EV', ((800, 800, 832), (720, 480, 736)), 1, 1, 1, 1),
                                 ('16:9 photo, 67 zones', ((1280, 720, 1280), (160, 120, 160)), 2, 0, 3, 0)):
    ok = take(1, sizes, dset, sq, th, bare) and field('burn') == 1
    density = dset | sq << 2; n = {0: 14, 1: 33, 2: 67, 4: 15, 5: 35, 6: 77}[density]; thirds = shown(80)
    ok &= thirds[:n] == expect(rec2, density, exposure(rec2))
    mu.mem_write(CONFIG, bytes(0x80)); want_planes = []; before = []; log['cache'].clear(); at = PLANES
    for k, (w_, h_, st) in enumerate(sizes):
        y, c = at, at + st * h_; at += 2 * st * h_ + 0x1000
        ya, ca = planes(y, c, st, h_, 17 + 40 * k); before.append((bytes(ya), bytes(ca)))
        rows = burn_reference(ya, ca, w_, h_, st, sizes[0][:2], density, thirds, th, bare); want_planes.append((y, c, st, h_, bytes(ya), bytes(ca), rows))
        w32(CONFIG + 0x3c + 4 * k, picture(k, w_, h_, st, y, c))
    w32(CONFIG + 0x3c + 8, picture(2, sizes[0][0], sizes[0][1], sizes[0][2], want_planes[0][0], want_planes[0][1]))      # the photo's planes again: not drawn twice
    w32(CONFIG + 0x3c + 12, picture(3, 640, 480, 640, PLANES + 0x300000, PLANES + 0x380000, fmt=0))                     # not a picture of this kind
    mu.mem_write(PLANES + 0x300000, bytes(0x1000))
    ok &= jpeg_step() and field('burn') == 0 and field('burns') >= 1
    changed = 0
    for (y, c, st, h_, ya, ca, rows), (y0_, c0_) in zip(want_planes, before):
        gy, gc = bytes(mu.mem_read(y, st * h_)), bytes(mu.mem_read(c, st * h_)); ok &= gy == ya and gc == ca; changed += gy != y0_
    ok &= changed == len(sizes) and bytes(mu.mem_read(PLANES + 0x300000, 0x1000)) == bytes(0x1000)
    # the cache: each picture's rows brought in before they change and written out after, both planes, whole cache lines
    calls = log['cache']; ok &= len(calls) == 4 * len(sizes) and all(c_[1] == CACHE_OBJECT and c_[2] % 64 == 0 and c_[3] % 64 == 0 for c_ in calls)
    for k, (y, c, st, h_, ya, ca, rows) in enumerate(want_planes):
        mine = calls[4 * k:4 * k + 4]; ok &= [m[0] for m in mine] == [False, False, True, True]
        for m, base_ in zip(mine, (y, c, y, c)): ok &= m[2] <= base_ + rows[0] and m[2] + m[3] >= base_ + rows[1] and m[2] > base_ + rows[0] - 64 and m[2] + m[3] < base_ + rows[1] + 64
    # the middle of the screen's frame is the middle of the photo: the centre zone's box is drawn around it (squares)
    again = [bytes(mu.mem_read(w[0], w[2] * w[3])) for w in want_planes]; log['cache'].clear()
    ok &= jpeg_step() and [bytes(mu.mem_read(w[0], w[2] * w[3])) for w in want_planes] == again and not log['cache']
    check(f'imprint, {name}: the planes are what the screen\'s drawing gives, byte for byte, in each picture once; the cache told; the next picture of the step is left alone', ok)
    key(3, 1); key(2, 1)
# not without values on the screen, not when the setting is off, not long after the press
mu.mem_write(CONFIG, bytes(0x80)); ya, ca = planes(PLANES, PLANES + 0x100000, 1216, 800, 5); w32(CONFIG + 0x3c, picture(0, 1200, 800, 1216, PLANES, PLANES + 0x100000))
same = lambda: bytes(mu.mem_read(PLANES, 1216 * 800)) == bytes(ya) and bytes(mu.mem_read(PLANES + 0x100000, 1216 * 800)) == bytes(ca)
ok = take(0, None) and field('burn') == 0 and jpeg_step() and same(); key(3, 1); key(2, 1)
setting(burn=1); key(2, 1); run_frame(); key(2, 2); ok &= key(3, 2) and field('burn') == 0 and jpeg_step() and same(); key(3, 1); key(2, 1)      # pressed through before a value was there
ok &= take(1, None) and field('burn') == 1
for _ in range(301): run_frame()
ok &= jpeg_step() and same() and field('burn') == 0
check('no imprint: with the setting off; pressed through before a value showed; a JPEG step long after the press', ok)
# held on after the picture: the imprint is what the screen showed at the press, whatever it shows by the JPEG step
ok = take(1, None) and field('burn') == 1; at_press = shown(80)
mu.mem_write(RAW, bytes(rec['blocks']))
for _ in range(16): run_frame()
ok &= shown(14) != at_press[:14] or rec2 is rec
ya2, ca2 = bytearray(ya), bytearray(ca); burn_reference(ya2, ca2, 1200, 800, 1216, (1200, 800), 0, at_press)
ok &= jpeg_step() and bytes(mu.mem_read(PLANES, 1216 * 800)) == bytes(ya2) and bytes(mu.mem_read(PLANES + 0x100000, 1216 * 800)) == bytes(ca2)
check('held on after the press while the scene changes: the picture gets the values of the press', ok)

# 9. the matte of an added ratio (the live-view shade, shade.ts; version 7, the owner after test firmware 181): the zones
# cover the whole screen whatever the matte. The shade notes the band's ARGB and the photo's window in the six words after
# the state pointer's, just before this stub is entered; here the note is written as the shade writes it, and the surface
# is given as the shade's pass leaves it (outside the window: nothing -> the band; less alpha than the band -> over it).
def over(c, b):
    az, ab = c >> 24, b >> 24; rest = ((255 - az) * ab + 127) // 255; a = az + rest
    out = min(a, 0xfe) << 24
    for k in (0, 8, 16): out |= min(255, (((c >> k) & 255) * az + ((b >> k) & 255) * rest + (a >> 1)) // a) << k
    return out
def note(argb, win=(0, 0, 0, 0), surf=SURF):
    x0, y0, x1, y1 = win; mu.mem_write(SLOT + 4, struct.pack('<6I', argb, y0, y1 - y0, x0, x1 - x0, surf))
def shaded(s, band, win):
    """A surface as the shade's pass leaves it."""
    x0, y0, x1, y1 = win; out = list(s)
    for j in range(H):
        for i in range(W):
            if x0 <= i < x1 and y0 <= j < y1: continue
            v = out[j * W + i]; a = v >> 24
            if a == 0: out[j * W + i] = band
            elif a < band >> 24: out[j * W + i] = (v & 0xffffff) // 2 | min(255, a + ((255 - a) * (band >> 24) + 127) // 255) << 24
    return out
def draw_matte(surface, density, thirds, colours, band, win):
    """The zones by the module's rule with a matte: in the photo's window as without one; outside it each colour over the band,
    on the band's own pixels and on the module's (as they are on a band, or bare)."""
    l = Layout(); L.meter_layout(density & 3, density >> 2, ctypes.byref(l)); mine = {c >> 24 for c in colours}; overs = [over(c, band) for c in colours]
    x0, y0, x1, y1 = win
    def fill(u, x, y, w, h, c):
        for j in range(max(0, y), min(H, y + h)):
            for i in range(max(0, x), min(W, x + w)):
                v = surface[j * W + i]; a = v >> 24; own = a == 0 or a in mine
                if x0 <= i < x1 and y0 <= j < y1:
                    if own: surface[j * W + i] = colours[c]
                elif own or v == band or v in overs: surface[j * W + i] = overs[c]
    cb = FILL(fill)
    for z in range(l.zones): L.meter_draw_zone(ctypes.byref(l), z, thirds[z], 3, 0, cb, None)
put = lambda s: mu.mem_write(BUF, struct.pack(f'<{W * H}I', *s))
key(3, 1); key(2, 1); current[0] = SHOOTING; setting(on=1); note(0)
for _ in range(3): run_frame()
callback(); blank(); rendered(0)
mu.mem_write(REC + 0xd0, struct.pack('<f', struct.unpack_from('<f', rec['record'], 0xd0)[0] + 1.3))      # values of more than 1 EV: tints and numbers as well as outlines
ok = key(2, 2)
for _ in range(12): run_frame()
want = shown(14); callback(); ok &= field('show') == 1 and any(abs(v) >= 3 for v in want) and any(abs(v) < 3 for v in want)
plain = blank(); draw(plain, 0, want, COLOURS)
BAND_OFFSET = BURN + 12
band_now = lambda: r32(state() + BAND_OFFSET)
for name, band, win in (('75 %, bands left and right', 0xc0000000, (120, 0, 600, 480)), ('50 %, bands above and below', 0x80000000, (0, 60, 720, 420)), ('25 %, a window', 0x40000000, (100, 50, 620, 430))):
    overs = [over(c, band) for c in COLOURS]
    ok2 = len(set(overs)) >= 5 and all(band >> 24 < v >> 24 <= 0xfe for v in overs) and 0xff000000 not in overs
    clean = shaded(blank(), band, win); put(clean); note(band, win)
    base = list(clean); draw_matte(base, 0, want, COLOURS, band, win)
    ok2 &= rendered(0); got = surface()
    outside = [k for k in range(W * H) if not (win[0] <= k % W < win[2] and win[1] <= k // W < win[3])]
    on_band = sum(1 for k in outside if got[k] != clean[k])
    ok2 &= got == base and on_band > 1500 and all(got[k] in overs for k in outside if got[k] != clean[k]) and band_now() == band
    # in the window nothing differs from a screen without a matte
    ok2 &= all(got[k] == plain[k] for k in range(W * H) if win[0] <= k % W < win[2] and win[1] <= k // W < win[3])
    # again after a partial render (the shade has been over the surface again: it leaves these pixels, their alpha is the band's or more)
    ok2 &= shaded(got, band, win) == got and rendered(1) and surface() == base
    # another controller: taken off, the band put back where the zones were on it
    current[0] = PLAYBACK; e0 = field('erased'); ok2 &= rendered(0) and surface() == clean and field('erased') == e0 + 1 and field('drawn') == 0 and band_now() == 0
    # and taken off on a root that has no matte (the note says none): nothing is left there
    current[0] = SHOOTING; put(clean); note(band, win); ok2 &= rendered(0) and surface() == base
    current[0] = PLAYBACK; note(0); ok2 &= rendered(0)
    left = surface(); ok2 &= all(left[k] == clean[k] for k in range(W * H) if win[0] <= k % W < win[2] and win[1] <= k // W < win[3]) and not any(v in overs or v >> 24 in {c >> 24 for c in COLOURS} for v in left)
    current[0] = SHOOTING
    check(f'matte {name}: the zones cover the whole screen, over the band outside the photo ({on_band} pixels there), as without a matte inside; drawn again the same; taken off, the band is back', ok and ok2)
# an opaque matte (Matte Brightness: Black) hides the zones: nothing is drawn on it
band, win = 0xff000000, (120, 0, 600, 480); clean = shaded(blank(), band, win); put(clean); note(band, win)
base = list(clean); draw(base, 0, want, COLOURS)
ok2 = rendered(0); got = surface(); ok2 &= got == base and all(got[k] == clean[k] for k in range(W * H) if not (120 <= k % W < 600)) and band_now() == 0
check('matte black: the zones in the photo only, the black bands untouched', ok and ok2)
# a note of another surface is not this root's
note(0xc0000000, (120, 0, 600, 480), SURF + 0x100); put(blank()); base = blank(); draw(base, 0, want, COLOURS)
ok2 = rendered(0) and surface() == base
check('a note of another surface: drawn as without a matte', ok and ok2)
# with the live-view shade in the build: the shade's own pass, entered from the camera's render ends, writes that note (and
# takes it back for a root without bands), and the zones come out over its bands. The shade's "which added ratio is
# selected" is answered here (a 16:9 photo: the whole width, 27 / 32 of the height); the rest is the shade's code,
# its setting byte as every camera has it (75 %).
if OTHERS['shade']:
    stub = target(RENDER_END - 0x60 + 0xd8); assert word(stub + 4) == 0xe1a00004 and word(stub + 8) >> 24 == 0xeb, hex(stub)      # mov r0, r4; bl repair
    repair = target(stub + 8); calls = [a for a in range(repair, repair + 0x200, 4) if word(a) >> 24 == 0xeb]
    SELECTED = target(calls[0]); ROW = 0x58600000
    mu.mem_write(ROW, struct.pack('<4I', 1, 1, 27, 32)); mu.mem_write(SELECTED, struct.pack('<I', 0xe12fff1e))
    mu.hook_add(UC_HOOK_CODE, lambda uc, address, size, user: uc.reg_write(UC_ARM_REG_R0, ROW), begin=SELECTED, end=SELECTED)
    through = lambda k: run(RENDER_END - 0x60 + (0xd8, 0xf8)[k], {4: ROOT}, until=RENDER_END)
    mu.mem_write(GRID + 0x9e, b'\x01'); mu.mem_write(GRID + 0xf6, b'\x01')
    band, win = 0xc0000000, (0, 37, 720, 442)
    current[0] = PLAYBACK; b0 = blank(); before, after = through(0); current[0] = SHOOTING; clean = surface()      # the shade alone: no values on that screen
    ok2 = after == before and struct.unpack('<6I', mu.mem_read(SLOT + 4, 24)) == (band, 37, 405, 0, 720, SURF)
    ok2 &= all(clean[k] == band for k in range(W * H) if not 37 <= k // W < 442 and b0[k] == 0) and clean[37 * W:442 * W] == b0[37 * W:442 * W]
    for k in (0, 1):
        blank(); before, after = through(k); got = surface(); base = list(clean); draw_matte(base, 0, want, COLOURS, band, win)
        ok2 &= after == before and got == base and sum(1 for i in range(442 * W, H * W) if got[i] != clean[i]) > 100
    # a root without bands (the grid view not marked): the note is taken back, the zones as without a matte
    mu.mem_write(GRID + 0xf6, b'\x00'); note(band, win); base = blank(); before, after = through(0); draw(base, 0, want, COLOURS)
    ok2 &= after == before and r32(SLOT + 4) == 0 and surface() == base
    check('through the shade\'s pass (75 %, a 16:9 photo): its note of the band and the window, the zones over its bands from both render ends; no note for a root without bands', ok and ok2)
note(0); key(2, 1); mu.mem_write(REC + 0xd0, struct.pack('<f', struct.unpack_from('<f', rec['record'], 0xd0)[0]))
for _ in range(3): run_frame()
callback(); blank(); rendered(0)
print('ALL PASS' if not fails else f'{fails} FAILED')
sys.exit(1 if fails else 0)
