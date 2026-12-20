# SPDX-License-Identifier: GPL-2.0-only
"""Emulator check of GR III / IIIx's more ADJ lever slots (core/src/fw/gr3x/adjslots.ts, tools/gr3extras/adjslots/adjslots.c).

    python3 tools/gr3extras/adjslots_check.py RELEASE OFFICIAL.rtos BUILT.rtos N [BUILT.iconbin [PICTURES-DIR]]

RELEASE is 2.10, 2.20 or 2.21 (GR IIIx 1.60 / 1.70 / 1.71 are the same programs); BUILT a build with `adjSlots` N (6..8);
with BUILT.iconbin the strip is also drawn into PNG pictures in PICTURES-DIR (default: next to BUILT). Development tool,
not part of the program. Exits 1 on any failure.

Runs AdjModeController's and SubMenuController's own code, as built, in Unicorn next to the official image's, with the
camera's view functions (0x53390000..0x533B0000 in 2.10) replaced by stubs that record what they are given, the
controller made from the view table as the camera's BindViews makes it:
 1. The constructor (object of the built size): every view made from the new table in the official order of kinds
    (frames of N slots, the selection, icons of N slots, the rest with parents renumbered), each official member holding
    the view it holds officially, the frames / icons of the N slots in the new members; the taps registered on all N icons
    with their handlers; the state cleared (two layouts of N).
 2. For slot contents (empty, every offered function, functions the list does not offer, bytes above 0x1f, no record),
    in the free and the fixed layout: the strip (0x531A4168: icon and frame of every slot, the places of slots 1..5,
    the selection frame), "can ADJ be used" (vtable 9), which icons can be touched, next and previous slot (wrap,
    skipping empty slots), the first slot on entry and the slot last used kept (0x914 only 0..4, slots 6..N in bits 5..7
    of 0x932, in all eight records), a tap on every slot. With slots 6..N empty, slots 1..5 behave as in the official
    image (the same functions, icons, frames, results).
 3. No controller function reads or writes the official state area (+0x1F8..+0x26F) of the object any more, nor past it.
 4. The menu: ADJ Mode Setting's submenu (record 9) shows N lines (texts, value x, value icons of every line, rows
    hidden from N on, as the official for every other submenu), OK on each line gives its controller id (lines 6..N
    the added lists'), the list is made with N rows; the lists of slots 6..N: SetCurrentMenu, the factory and the key
    map, count / draw (ADJ Mode Setting 1's), set (bits 0..4 of the slot's byte, nothing else), is current (exactly one
    value, for every byte).
 5. Guard: the official image's controller and ADJ Mode Setting never read 0x932 / 0x933 / 0x9B1 (official firmware
    flashed back), and accept every value the built firmware writes to 0x914.
Pictures (with BUILT.iconbin): the strip as the controller lays it out (views, icons from the built ICONBIN, frames,
selection), free and fixed layout, official and built, as PNG.
"""
import os, re, struct, sys, zlib
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE, UC_HOOK_INTR, UC_HOOK_BLOCK, UC_HOOK_MEM_READ, UC_HOOK_MEM_WRITE, UC_HOOK_MEM_UNMAPPED
from unicorn.arm_const import *

BASE = 0x53000000
HERE = os.path.dirname(os.path.abspath(__file__))
RAMSPEC = {'2.10': (0x5407b540, 0x3a080), '2.20': (0x5407b640, 0x3a0c0), '2.21': (0x54084640, 0x3a300)}
TABLES = {'2.20': 'core/src/fw/gr3x170/addresses.ts', '2.21': 'core/src/fw/gr3x171/addresses.ts'}
if len(sys.argv) < 5: sys.exit(__doc__)
rel, official_path, built_path, N = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
iconbin_path = sys.argv[5] if len(sys.argv) > 5 else None
pictures = sys.argv[6] if len(sys.argv) > 6 else (os.path.dirname(os.path.abspath(built_path)) if iconbin_path else None)
OFF = open(official_path, 'rb').read(); IMG = open(built_path, 'rb').read()
amap = {}
if rel != '2.10':
    src = open(os.path.join(HERE, '..', '..', TABLES[rel])).read()
    amap = {int(a, 16): int(b, 16) for a, b in re.findall(r'\[(0x[0-9a-f]+), (0x[0-9a-f]+)\]', src)}
def A(x): return x if rel == '2.10' else amap[x]
def w32(img, a):
    if a >= 0x55000000: a = RAMSPEC[rel][0] + a - 0x55000000
    return struct.unpack_from('<I', img, a - BASE)[0]
def b_target(img, at):
    w = w32(img, at); assert (w >> 25) & 7 == 5, hex(at)
    d = w & 0xffffff; d = d - (1 << 24) if d & 0x800000 else d
    return (at + 8 + 4 * d) & 0xffffffff
def imm(w):
    r = (w >> 8) & 15; v = w & 255
    return ((v >> (2 * r)) | (v << (32 - 2 * r))) & 0xffffffff

fails = []; checks = [0]
def check(cond, what):
    checks[0] += 1
    if not cond: fails.append(what); print('FAIL', what)
    return cond

# --- 2.10 addresses (the other releases through the address tables).
NEW_CONTROLLER = A(0x5316fef4); CTOR = A(0x531a1fe4); VIEW_TABLE = A(0x53b3955c)
SLOT_FUNCTION = A(0x531a2820); CAN_OPEN_VT = A(0x53b39504); DRAW = A(0x531a4168); TOUCHABLE = A(0x531a2934); TAPS = A(0x531a1a58)
APP, RESOURCES, ICON_OF = A(0x5320ad88), A(0x5320b67c), A(0x53293a30)
OPERATOR_NEW = A(0x536af2a8); BIND_VIEWS = A(0x5316cd28)
VIEW_ICON, VIEW_SHOW, FRAME_COLOUR, VIEW_TOUCH, VIEW_SET_X, REGISTER_TAP = A(0x5339a9a0), A(0x533ad3c0), A(0x53393e00), A(0x533ac1b4), A(0x533ac568), A(0x533abeb0)
SUB_SET_ICON = A(0x533a6a70)
TAP_SELECT = A(0x531a4864); TAP0 = A(0x531a48f0)
SETTINGS_PTR = A(0x55063f34); USER = SETTINGS_PTR - 4
GET_POS, SET_POS = A(0x53246324), A(0x53243560)
FN_TABLE = A(0x53b39a14); FN_LIST = A(0x53b4eba0)
GUI_DELTA = VIEW_SHOW - 0x533ad3c0
GUI_LO, GUI_HI = 0x53390000 + GUI_DELTA, 0x533b0000 + GUI_DELTA
EXT = [0x932, 0x933, 0x9b1]
POS = 0x914
SLOT_BYTES = [0x918, 0x91a, 0x91c, 0x91e, 0x920]

# Functions found from the ones above (the same code in every release).
def find_after(img, start, word, n=64):
    for i in range(n):
        if w32(img, start + 4 * i) == word: return start + 4 * i
    raise RuntimeError('%x: %08x not found' % (start, word))

RET = 0x30000000; STACK = 0x20000000; HEAP = 0x60000000; FAKE = 0x70000000; RECS = 0x12000000
APP_OBJ, RES_OBJ = 0x10000100, 0x10000800

class Emu:
    def __init__(s, img):
        s.img = img
        mu = s.mu = Uc(UC_ARCH_ARM, UC_MODE_ARM)
        mu.mem_map(BASE, (len(img) + 0xfff) & ~0xfff); mu.mem_write(BASE, img)
        src, n = RAMSPEC[rel]; mu.mem_map(0x55000000, 0x900000); mu.mem_write(0x55000000, img[src - BASE:src - BASE + n])
        for a, n in ((0x10000000, 0x100000), (RECS, 0x10000), (STACK - 0x40000, 0x40000), (RET, 0x1000), (HEAP, 0x400000), (FAKE, 0x200000)): mu.mem_map(a, n)
        mu.reg_write(UC_ARM_REG_C1_C0_2, mu.reg_read(UC_ARM_REG_C1_C0_2) | (0xf << 20)); mu.reg_write(UC_ARM_REG_FPEXC, 0x40000000)
        s.stubs = {}; s.log = []; s.heap = HEAP; s.fake = FAKE + 0x10000; s.views = {}; s.entries = []; s.taps = []
        s.this = None; s.size = 0; s.watch = None; s.bad = []
        # A view: a fake object whose vtable entries return 0.
        mu.mem_write(FAKE, struct.pack('<2I', 0xe3a00000, 0xe12fff1e))
        mu.mem_write(FAKE + 0x100, struct.pack('<256I', *([FAKE] * 256)))
        mu.hook_add(UC_HOOK_CODE, s._code)
        mu.hook_add(UC_HOOK_MEM_READ | UC_HOOK_MEM_WRITE, s._mem)
        # kernel calls (semaphores, flags, timers of the base classes): E_OK, nothing done
        def svc(mu, intno, _):
            s.svcs += 1; mu.reg_write(UC_ARM_REG_R0, 0)
        s.svcs = 0
        if os.environ.get('ADJ_TRACE'):
            s.trail = []
            mu.hook_add(UC_HOOK_BLOCK, lambda mu, a, size, _: (s.trail.append(a), s.trail.pop(0) if len(s.trail) > 400 else None))
        mu.hook_add(UC_HOOK_INTR, svc)
        s.stubs[OPERATOR_NEW] = s._new
        # the allocator's other entries (delete, new[], delete[]: the same shape, 0x3C apart)
        for k, f in ((0x3c, lambda s: 0), (0x74, s._new), (0xb0, lambda s: 0)):
            assert w32(img, OPERATOR_NEW + k) == 0xe1a0c00d
            s.stubs[OPERATOR_NEW + k] = f
        s.stubs[APP] = lambda s: APP_OBJ
        s.stubs[RESOURCES] = lambda s: RES_OBJ
        for f in PANEL: s.stubs[f] = lambda s: 0
        s.stubs[USERDATA] = lambda s: USER         # the user data object (the settings records)
        s.stubs[A(0x5320c09c)] = lambda s: APP_OBJ   # the specification object
        s.stubs[A(0x532dbee8)] = lambda s: 0         # its model number (0: GR III with ND filter)
        # the user data object: the record in use and the seven stored ones
        s.records = [RECS + 0x1000 * k for k in range(8)]
        for k, r in enumerate(s.records): mu.mem_write(USER + 4 + 4 * k, struct.pack('<I', r)); mu.mem_write(r, bytes(0xb28))
    def _new(s, _):
        n = s.reg(0); p = s.heap; s.heap += (n + 15) & ~15
        s.mu.mem_write(p, bytes(n)); return p
    def _mem(s, mu, access, a, size, value, _):
        t = s.this
        if t is not None and s.watch is not None and (t + 0x1f8 <= a < t + 0x270 or t + s.size <= a < t + s.size + 0x100):
            s.bad.append((access, a - t, mu.reg_read(UC_ARM_REG_PC)))
        if s.extwatch is not None and RECS <= a < RECS + 0x8000 and (a - RECS) % 0x1000 in s.extwatch:
            s.extreads.append(((a - RECS) % 0x1000, mu.reg_read(UC_ARM_REG_PC)))
    extwatch = None; extreads = []; cursor = 0
    def _code(s, mu, a, size, _):
        f = s.stubs.get(a)
        if f is None:
            if GUI_LO <= a < GUI_HI: f = s._gui
            elif a == ASSERT:
                s.log.append(('assert', mu.reg_read(UC_ARM_REG_LR))); f = lambda s: 0
            else: return
        r = f(s)
        if r is False: return
        if r is not None: mu.reg_write(UC_ARM_REG_R0, r & 0xffffffff)
        mu.reg_write(UC_ARM_REG_PC, mu.reg_read(UC_ARM_REG_LR))
    def _gui(s, _):
        a = s.mu.reg_read(UC_ARM_REG_PC); r0, r1, r2 = s.reg(0), s.reg(1), s.reg(2)
        if a == VIEW_CREATE:
            v = s.fake; s.fake += 0x100
            s.mu.mem_write(v, struct.pack('<I', FAKE + 0x100))
            s.views[v] = len(s.entries); s.entries.append(struct.unpack('<6I', bytes(s.mu.mem_read(r0, 24))))
            return v
        if a == LIST_ITEM: return ITEM + r1 * 0x100          # the list's row r1: a recognisable item
        if a == LIST_CURRENT: return s.cursor
        if a == LIST_ROWS: s.log.append(('rows', r2, s.rd(r1, r2 + 1))); return 0
        if a == REGISTER_TAP:
            h = struct.unpack('<4I', bytes(s.mu.mem_read(r1, 16))); fn = struct.unpack('<3I', bytes(s.mu.mem_read(h[0], 12)))
            s.taps.append((r0, fn, h[2], h[3]))
        s.log.append((a, r0, r1, r2))
        return 0
    def reg(s, i): return s.mu.reg_read([UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3, UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6, UC_ARM_REG_R7,
                                         UC_ARM_REG_R8, UC_ARM_REG_R9, UC_ARM_REG_R10, UC_ARM_REG_R11, UC_ARM_REG_R12, UC_ARM_REG_SP, UC_ARM_REG_LR][i])
    def call(s, f, *args):
        mu = s.mu
        for i, v in enumerate(args): mu.reg_write([UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3][i], v & 0xffffffff)
        saved = [0x4e000000 + 0x111 * k for k in range(4, 12)]
        for k, v in zip(range(4, 12), saved): mu.reg_write([UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6, UC_ARM_REG_R7, UC_ARM_REG_R8, UC_ARM_REG_R9, UC_ARM_REG_R10, UC_ARM_REG_R11][k - 4], v)
        sp = STACK - 0x2000; mu.reg_write(UC_ARM_REG_SP, sp); mu.reg_write(UC_ARM_REG_LR, RET)
        try: mu.emu_start(f, RET, count=5000000)
        except Exception as x:
            if hasattr(s, 'trail'): print(' '.join('%x' % a for a in s.trail))
            raise RuntimeError('%s at pc %x lr %x' % (x, mu.reg_read(UC_ARM_REG_PC), mu.reg_read(UC_ARM_REG_LR)))
        pc = mu.reg_read(UC_ARM_REG_PC)
        if pc != RET: raise RuntimeError('stopped at %x' % pc)
        check([s.reg(k) for k in range(4, 12)] == saved and s.reg(13) == sp, 'callee-saved registers / stack after %x' % f)
        return s.reg(0)
    def u32(s, a): return struct.unpack('<I', bytes(s.mu.mem_read(a, 4)))[0]
    def rd(s, a, n): return bytes(s.mu.mem_read(a, n))
    def wr(s, a, b): s.mu.mem_write(a, bytes(b))
    def byte(s, a): return s.mu.mem_read(a, 1)[0]
    def setb(s, a, v): s.mu.mem_write(a, bytes([v & 255]))


# Functions that are not patched (not in the address tables): found from patched neighbours, checked by their words.
def derive(img):
    d = {}
    d['view_create'] = b_target(img, BIND_VIEWS + 0x28)
    d['assert'] = b_target(img, A(0x531a28d8) + 0x24)
    d['next'] = A(0x531a4708) - 0x1c; d['prev'] = A(0x531a47c4) - 0x1c
    d['first'] = A(0x531a2b10) - 0x94
    d['enter'] = A(0x531a4534) + 0x20
    d['select'] = A(0x531a4638) - 0xc
    for k in ('next', 'prev', 'first', 'enter', 'select'): assert w32(OFF, d[k]) == 0xe1a0c00d, k
    return d
D = derive(OFF)
# The exposure panel some functions (7, 0xD) show next to the strip (the strip's tail 0x531A3F54 calls 0x531A20E4,
# 0x531A21EC, 0x531A23A8, 0x531A2314, 0x531A2780): it reads the exposure model of another task, which does not run here.
# Nothing in it depends on the number of slots (it asks SlotFunction of the current slot only); skipped in both images.
TAIL = b_target(OFF, A(0x531a4168) + 0x258)
PANEL = [b_target(OFF, TAIL + 0xac + 8 * i) for i in range(5)]
USERDATA = b_target(OFF, DRAW + 0x2c)
assert b_target(OFF, DRAW + 0x28) == APP
VIEW_CREATE, ASSERT = D['view_create'], D['assert']

FUNCTIONS = 20
FN_REC = 0x44
STUBS = 0x10080000; DISABLED = 0x10090000
def install_handlers(e, disabled=None):
    """The ADJ function records' handlers become stubs: every one returns 1, count (+0x30) 4, and "disabled" (+0x3C)
    DISABLED[f] for the functions that have one officially (the others keep none)."""
    code = [0xe3a00001, 0xe12fff1e, 0xe3a00004, 0xe12fff1e]
    for f in range(FUNCTIONS):
        a = DISABLED + f
        code += [0xe3000000 | ((a & 0xf000) << 4) | (a & 0xfff), 0xe3400000 | (((a >> 16) & 0xf000) << 4) | ((a >> 16) & 0xfff), 0xe5d00000, 0xe12fff1e]
    e.wr(STUBS, struct.pack('<%dI' % len(code), *code))
    e.wr(DISABLED, bytes(disabled or [0] * FUNCTIONS))
    e.has_disabled = set()
    for f in range(FUNCTIONS):
        rec = FN_TABLE + f * FN_REC
        for off in (0x00, 0x08, 0x10, 0x18, 0x20, 0x28):
            if e.u32(rec + off): e.wr(rec + off, struct.pack('<2I', STUBS, 0))
        if e.u32(rec + 0x30): e.wr(rec + 0x30, struct.pack('<2I', STUBS + 8, 0))
        if e.u32(rec + 0x3c):
            e.has_disabled.add(f); e.wr(rec + 0x3c, struct.pack('<2I', STUBS + 16 + 16 * f, 0))

def make(img, n):
    """A controller made by the constructor; returns the emulator (e.this the object)."""
    e = Emu(img)
    size = imm(w32(img, NEW_CONTROLLER))
    t = e.heap; e.heap += (size + 0x10f) & ~15
    e.this, e.size, e.n = t, size, n
    install_handlers(e)
    e.call(CTOR, t)
    return e

PITCH = 52
def frame_x(n, k): return 425 + 60 * k if n <= 5 else 665 - PITCH * (n - 1 - k)

OFFICIAL_ENTRIES = [struct.unpack_from('<6I', OFF, VIEW_TABLE - BASE + 24 * i) for i in range(37)]
def expected_table(n):
    E = [list(x) for x in OFFICIAL_ENTRIES]
    out = E[:4] + [[11, frame_x(n, k)] + E[4][2:] for k in range(n)] + [[E[9][0], frame_x(n, 0)] + E[9][2:]] + [[10, frame_x(n, k) + 5] + E[10][2:] for k in range(n)]
    for e in E[15:]:
        e = list(e)
        if e[5] & 0xffff: e[5] = (e[5] & 0xffff0000) | ((e[5] & 0xffff) + 2 * (n - 5))
        out.append(e)
    if frame_x(n, 0) - 5 < out[1][3]: out[1][3] = frame_x(n, 0) - 5
    return [tuple(x) for x in out]

def semantic(n, i):
    """Built view i (creation order) as ('frame', k) / ('sel',) / ('icon', k) / ('v', official index)."""
    if i < 4: return ('v', i)
    if i < 4 + n: return ('frame', i - 4)
    if i == 4 + n: return ('sel',)
    if i < 5 + 2 * n: return ('icon', i - 5 - n)
    return ('v', i - 2 * (n - 5))
def official_semantic(i):
    if 4 <= i <= 8: return ('frame', i - 4)
    if i == 9: return ('sel',)
    if 10 <= i <= 14: return ('icon', i - 10)
    return ('v', i)

FRAMES, ICONS, STATE = 0x27c, 0x29c, 0x2c0
NAMES = {}
def state(e):
    """Per view (by semantic): last x, icon, shown, colour, touchable from the log."""
    sem = (lambda i: semantic(e.n, i)) if e.size != 0x27c else official_semantic
    out = {}
    for a, r0, r1, r2 in [x for x in e.log if len(x) == 4]:
        if r0 not in e.views: continue
        v = out.setdefault(sem(e.views[r0]), {})
        if a == VIEW_SET_X: v['x'] = r1
        elif a == VIEW_ICON: v['icon'] = r1
        elif a == VIEW_SHOW: v['shown'] = r1
        elif a == FRAME_COLOUR: v['colour'] = r1
        elif a == VIEW_TOUCH: v['touch'] = r1
    return out
def geometry(e, key):
    """A view's entry (creation) as made, with the x it was last given."""
    sem = (lambda i: semantic(e.n, i)) if e.size != 0x27c else official_semantic
    for v, i in e.views.items():
        if sem(i) == key: return e.entries[i]
    return None

def set_slots(e, slots5, ext, pos=None, epos=0, rec=0):
    r = e.records[rec]
    for k in range(5): e.setb(r + SLOT_BYTES[k], slots5[k])
    for j in range(3): e.setb(r + EXT[j], ext[j] if j < len(ext) else 0)
    if epos: e.setb(r + EXT[0], (e.byte(r + EXT[0]) & 0x1f) | (epos << 5))
    if pos is not None:
        for q in e.records: e.setb(q + POS, pos)

OFFERED = sorted(set(OFF[FN_LIST - BASE:FN_LIST - BASE + 19]))
VALID = sum(1 << f for f in OFFERED)
def norm(f): return f & 0x1f if (VALID >> (f & 0x1f)) & 1 else 0

def icon_of(e, f):
    return e.call(ICON_OF, RES_OBJ, f)

def run(e, f, *args):
    e.log.clear(); e.watch = True
    r = e.call(f, *args)
    e.watch = None
    return r

def place(st, key, entry):
    v = st.get(key, {})
    return v.get('x', entry[1] if entry else None)

def strip(e, fixed):
    """The strip drawn (0x531A4168) in the free or fixed layout: per slot (frame shown, frame x, icon, icon x), the selection's x."""
    e.setb(e.this + 0x270, 1 if fixed else 0)
    run(e, DRAW, e.this)
    st = state(e)
    n = e.n if e.size != 0x27c else 5
    out = []
    for k in range(n):
        fr, ic = st.get(('frame', k), {}), st.get(('icon', k), {})
        out.append((fr.get('shown'), place(st, ('frame', k), geometry(e, ('frame', k))), ic.get('icon'), place(st, ('icon', k), geometry(e, ('icon', k)))))
    return out, place(st, ('sel',), geometry(e, ('sel',))), st

REF = open(os.environ['ADJ_REF'], 'rb').read() if os.environ.get('ADJ_REF') else OFF
def main_checks():
    """eo: the reference (the official image, or ADJ_REF: the same build without adjSlots, for builds whose other
    additions change ADJ functions, e.g. soft focus)."""
    n = N
    eo, eb = make(REF, 5), make(IMG, n)
    # --- 1. The constructor.
    check(eo.size == 0x27c and eb.size == 0x380, 'controller sizes 0x27c / 0x380')
    check([tuple(x) for x in eb.entries] == expected_table(n), 'the views made from the new table (order, geometry, parents)')
    check([tuple(x) for x in eo.entries] == OFFICIAL_ENTRIES, 'the reference image makes the official views')
    t = eb.this
    for i in range(37):
        v = eb.u32(t + 0x15c + 4 * i)
        check(v in eb.views and semantic(n, eb.views[v]) == official_semantic(i), 'official member %d holds its view' % i)
    for k in range(8):
        fr, ic = eb.u32(t + FRAMES + 4 * k), eb.u32(t + ICONS + 4 * k)
        check((fr in eb.views and semantic(n, eb.views[fr]) == ('frame', k)) if k < n else fr == 0, 'frame member of slot %d' % (k + 1))
        check((ic in eb.views and semantic(n, eb.views[ic]) == ('icon', k)) if k < n else ic == 0, 'icon member of slot %d' % (k + 1))
    icon_views = lambda e: {e.u32(e.this + 0x184 + 4 * k) for k in range(5)} | ({e.u32(e.this + ICONS + 4 * k) for k in range(e.n)} if e.size != 0x27c else set())
    tb = [x for x in eb.taps if x[0] in icon_views(eb)]; to = [x for x in eo.taps if x[0] in icon_views(eo)]
    others = lambda e: [(semantic(n, e.views[x[0]]) if e.size != 0x27c else official_semantic(e.views[x[0]]), x[1][0], x[2:]) for x in e.taps if x[0] not in icon_views(e)]
    check(len(tb) == n and len(to) == 5, 'taps registered on %d icons' % n)
    check([x[0] for x in tb] == [eb.u32(t + ICONS + 4 * k) for k in range(n)], 'taps on the icons of slots 1..N in order')
    check([x[1][0] for x in tb[:5]] == [x[1][0] for x in to] == [TAP0 + 0x14 * k for k in range(5)], 'the official tap handlers on slots 1..5')
    check(all(x[2:] == to[0][2:] and x[1][1:] == (0, t) for x in tb), 'tap holders and functors as the official')
    check(others(eb) == others(eo), 'the other taps as the official')
    eb.taps = tb
    for k in range(n):
        ok = all(eb.byte(t + STATE + 12 * k + L * 12 * n + 10) == 1 and eb.byte(t + STATE + 12 * k + L * 12 * n) == 0 for L in (0, 1))
        check(ok, 'state of slot %d cleared in both layouts' % (k + 1))
    # the selection tap handlers of slots 6..N: select k unless it is the current one
    picked = []
    eb.stubs[TAP_SELECT] = lambda s: picked.append(s.reg(1)) or 0
    for k in range(5, n):
        h = eb.taps[k][1][0]
        for cur in range(n):
            picked.clear(); eb.setb(t + 0x1f4, cur); eb.call(h, t)
            check(picked == ([] if cur == k else [k]), 'tap on slot %d (current %d)' % (k + 1, cur + 1))
    del eb.stubs[TAP_SELECT]

    # --- 2. Slot contents.
    fns = [f for f in OFFERED if f]
    cases = [([0] * 5, [0, 0, 0]), ([1, 2, 3, 4, 5], [6, 7, 8]), ([0, 0, 0, 0, 0], [fns[3], 0, fns[-1]]),
             ([fns[1], 0, fns[2], 0, 0], [0xf, 0x14, 0xff]), ([0, 0, 0, 0, 0], [0xe0 | fns[4], 0x20 | fns[5], 0x40]),
             (fns[0:5], fns[5:8]), (fns[8:13], fns[13:16])]
    for slots5, ext in cases:
        for fixed in (False, True):
            for e in (eo, eb): set_slots(e, slots5, ext)
            so, selo, _ = strip(eo, fixed)
            sb, selb, stb = strip(eb, fixed)
            what = 'strip %s %s %s' % (slots5, ext, 'fixed' if fixed else 'free')
            check(not eb.bad, what + ': no access to the official state area')
            eb.bad.clear()
            # slots 1..5: what the official draws (icons, shown); places: the official ones in the fixed layout
            check([x[0] for x in sb[:5]] == [x[0] for x in so] and [x[2] for x in sb[:5]] == [x[2] for x in so], what + ': slots 1..5 as the official')
            want = [(425 + 60 * k, 430 + 60 * k) if fixed else (frame_x(n, k), frame_x(n, k) + 5) for k in range(5)]
            check([(x[1], x[3]) for x in sb[:5]] == want, what + ': places of slots 1..5')
            check(selb == (425 if fixed else frame_x(n, 0)) + (60 if fixed else PITCH) * eb.byte(eb.this + 0x1f4), what + ': the selection frame')
            for k in range(5, n):
                f = 0 if fixed else norm(ext[k - 5])
                shown, fx, icon, ix = sb[k]
                if f:
                    check(shown == 1 and icon == icon_of(eb, f) and stb[('frame', k)].get('colour') == 0x10, what + ': slot %d shows function %d' % (k + 1, f))
                else:
                    check(shown == 0 and icon == 0, what + ': slot %d empty' % (k + 1))
                check((fx, ix) == (frame_x(n, k), frame_x(n, k) + 5), what + ': place of slot %d' % (k + 1))
            # can the ADJ lever be used
            co, cb = [e.call(e.u32(CAN_OPEN_VT), e.this) for e in (eo, eb)]
            extra = (not fixed) and any(norm(x) for x in ext[:n - 5])
            check(cb == (1 if co or extra else 0), what + ': can ADJ be used (%d, official %d)' % (cb, co))
            # which icons can be touched
            run(eb, TOUCHABLE, eb.this); st = state(eb)
            run(eo, TOUCHABLE, eo.this); so_ = state(eo)
            check([st.get(('icon', k), {}).get('touch') for k in range(5)] == [so_.get(('icon', k), {}).get('touch') for k in range(5)], what + ': touchable slots 1..5 as the official')
            check([st.get(('icon', k), {}).get('touch') for k in range(5, n)] == [int((0 if fixed else norm(x)) != 0) for x in ext[:n - 5]], what + ': touchable slots 6..N')
    # disabled functions (their "disabled" handler answers 1): hidden, not touchable, skipped
    dis_f = sorted(eb.has_disabled - {0})[0]
    for e in (eo, eb):
        dis = [0] * FUNCTIONS; dis[dis_f] = 1; e.wr(DISABLED, bytes(dis))
        set_slots(e, [dis_f, 1, 0, 0, 0], [dis_f, 2, dis_f])
    so, _, _ = strip(eo, False); sb, _, _ = strip(eb, False)
    check(so[0][0] == 0 and sb[0][0] == 0 and sb[5][0] == 0 and sb[5][2] == 0 and (n < 7 or sb[6][0] == 1), 'a disabled function is not shown (slots 1 and 6)')
    for e in (eo, eb): e.wr(DISABLED, bytes(FUNCTIONS))

    # --- next / previous / first slot, the slot last used
    def usable(slots5, ext, k, fixed=False):
        f = slots5[k] if k < 5 else (0 if fixed else norm(ext[k - 5]))
        return f != 0
    combos = [([1, 0, 2, 0, 0], [3, 0, 4]), ([0, 0, 0, 0, 0], [0, 5, 0]), ([1, 2, 3, 4, 5], [6, 7, 8]), ([1, 0, 0, 0, 0], [0, 0, 0]), ([0, 0, 0, 0, 9], [0x13, 0, 0])]
    for slots5, ext in combos:
        set_slots(eb, slots5, ext); eb.setb(eb.this + 0x270, 0)
        for cur in range(n):
            for d, fn in ((1, D['next']), (-1, D['prev'])):
                eb.setb(eb.this + 0x1f4, cur)
                for q in eb.records: eb.setb(q + POS, 0); eb.setb(q + EXT[0], eb.byte(q + EXT[0]) & 0x1f)
                run(eb, fn, eb.this)
                want = cur
                for i in range(1, n + 1):
                    k = (cur + d * i) % n
                    if usable(slots5, ext, k): want = k; break
                got = eb.byte(eb.this + 0x1f4)
                check(got == want, 'next/previous %s %s from %d: %d (want %d)' % (slots5, ext, cur + 1, got + 1, want + 1))
                check(not eb.bad, 'next/previous: no access to the official state area'); eb.bad.clear()
                # the slot last used: 0x914 0..4 in all eight records, slots 6..N in bits 5..7 of 0x932
                for q in (eb.records if got != cur else []):  # (no move: nothing selected, nothing kept, as officially)
                    p_, e_ = eb.byte(q + POS), eb.byte(q + EXT[0]) >> 5
                    check(p_ <= 4 and (e_ == (got - 4 if got >= 5 else 0)) and (got >= 5 and p_ == 4 or got < 5 and p_ == got), 'slot last used kept (%d): 0x914 %d, bits %d' % (got + 1, p_, e_))
                check((eb.byte(eb.records[0] + EXT[0]) & 0x1f) == (ext[0] & 0x1f), 'slot 6\'s function kept with the slot last used')
        # first slot on entry, from every remembered slot (and values the official firmware or an old build may leave)
        for remembered in list(range(n)) + [5, 0x1f]:
            pos, epos = (remembered, 0) if remembered < 5 or remembered == 0x1f else (4, remembered - 4)
            set_slots(eb, slots5, ext, pos=pos, epos=epos)
            run(eb, D['first'], eb.this)
            start = remembered if remembered < n else 0
            want = start
            if not usable(slots5, ext, start):
                for i in range(1, n + 1):
                    k = (start + i) % n
                    if usable(slots5, ext, k): want = k; break
            check(eb.byte(eb.this + 0x1f4) == want, 'first slot on entry %s %s remembered %d: %d (want %d)' % (slots5, ext, remembered, eb.byte(eb.this + 0x1f4), want))
    return eo, eb

def movw_pair(img, at, at_hi=None):
    lo, hi = w32(img, at), w32(img, at + 4 if at_hi is None else at_hi)
    return (((lo >> 4) & 0xf000) | (lo & 0xfff)) | ((((hi >> 4) & 0xf000) | (hi & 0xfff)) << 16)

def icon_pixels(e, iconbin, icon):
    """A catalog icon as (w, h, RGBA bytes); the catalog as the image's icon reader finds it."""
    root = movw_pair(e.img, A(0x53209fcc))
    desc = e.u32(root + 4 * icon)
    if not desc: return None
    w, h, off = struct.unpack('<HHI', e.rd(desc, 8))
    return w, h, iconbin[off * 4:off * 4 + w * h * 4]

def picture(e, iconbin, st, path, title):
    """The strip as laid out: frames (shown ones as boxes), icons from the ICONBIN, the selection; the name labels'
    rectangles outlined. 720 x 480 like the camera's screen, the strip's area enlarged below."""
    from PIL import Image, ImageDraw
    img = Image.new('RGBA', (720, 480), (20, 20, 24, 255))
    dr = ImageDraw.Draw(img)
    sem = (lambda i: semantic(e.n, i)) if e.size != 0x27c else official_semantic
    for v, i in e.views.items():
        key = sem(i); kind, x, y, w, h, parent = e.entries[i]
        if parent & 0xffff: continue
        x = st.get(key, {}).get('x', x)
        if key in (('v', 1), ('v', 2), ('v', 3)):
            dr.rectangle([x, y, x + w - 1, y + h - 1], outline=(90, 90, 140, 255))
            dr.text((x + 4, y + 4), 'name label %d (w %d)' % (key[1], w), fill=(120, 120, 170, 255))
    for v, i in e.views.items():
        key = sem(i); kind, x, y, w, h, parent = e.entries[i]
        if key[0] != 'frame': continue
        s = st.get(key, {})
        x = s.get('x', x)
        if s.get('shown'):
            dr.rectangle([x, y, x + w - 1, y + h - 1], fill=(48, 48, 52, 255), outline=(140, 140, 140, 255))
            dr.text((x + 2, y + h + 2), str(key[1] + 1), fill=(200, 200, 200, 255))
        else: dr.rectangle([x, y, x + w - 1, y + h - 1], outline=(34, 34, 40, 255))   # hidden (not drawn by the camera)
    for v, i in e.views.items():
        key = sem(i); kind, x, y, w, h, parent = e.entries[i]
        if key[0] not in ('icon', 'sel'): continue
        s = st.get(key, {})
        x = s.get('x', x); icon = s.get('icon', 0)
        px = icon_pixels(e, iconbin, icon) if icon else None
        if px:
            iw, ih, data = px
            if len(data) == iw * ih * 4:
                im = Image.frombytes('RGBA', (iw, ih), data)
                img.alpha_composite(im, (x, y))
    dr.text((10, 440), title, fill=(230, 230, 230, 255))
    strip_ = img.crop((240, 0, 720, 96)).resize((720, 144), Image.NEAREST)
    out = Image.new('RGBA', (720, 480 + 150), (0, 0, 0, 255))
    out.paste(img, (0, 0)); out.paste(strip_, (0, 484))
    out.convert('RGB').save(path)

# --- SubMenuController and the lists (2.10 addresses; the functions found from patched neighbours).
ITEM = 0x71000000
APPENDED = 0x54000000  # appended code and data are above the official code and tables
SUB_ROWS_FN = A(0x531c6070) - 4; SUB_BUILD = A(0x531c6234) - 0x160; SUB_OK = A(0x531c5d9c) - 0x40
assert w32(OFF, SUB_ROWS_FN) == 0xe1a0c00d and w32(OFF, SUB_BUILD) == 0xe1a0c00d and w32(OFF, SUB_OK) == 0xe1a0c00d
LIST_ROWS = b_target(OFF, SUB_ROWS_FN + 0x48); LIST_ITEM = b_target(OFF, SUB_BUILD + 0x154); LIST_CURRENT = b_target(OFF, SUB_OK + 0x14)
SUB_OPEN = b_target(OFF, SUB_OK + 0x80); SUB_ID_OF = b_target(OFF, SUB_OK + 0x68)
ROW_SHOW = b_target(OFF, SUB_BUILD + 0x60); ITEM_TEXT = b_target(OFF, SUB_BUILD + 0x174); ITEM_X = b_target(OFF, SUB_BUILD + 0x190)
SELECT_SET_CURRENT = A(0x531b9640); SELECT_SITE = A(0x531b9fdc); FACTORY = A(0x5316f3b8); KEY_MAP_READ = A(0x53221a4c)
LIST_SET_ITEM = A(0x5339e8b0)
SUBMENU_RECORDS = 18 if rel == '2.21' else 17
ADJ_SUBMENU = 9

def submenu_table(img): return movw_pair(img, A(0x531c60e8), A(0x531c60f4))
def select_table(img): return movw_pair(img, SELECT_SITE, A(0x531b9fe8))

def submenu_view(e, record):
    """The builder's work for submenu `record`: per row (shown, text, value x, value icon) for the rows it fills."""
    this = e.heap; e.heap += 0x400
    e.wr(this, bytes(0x400)); e.wr(this + 0x170, struct.pack('<I', 0x10002000)); e.setb(this + 0x174, record)
    e.wr(0x10002000, struct.pack('<I', FAKE + 0x100))
    blx = SUB_BUILD + 0x120
    assert w32(OFF, blx) == 0xe12fff32  # blx r2: a line's value draw (this, item)
    def draw(s):
        target = s.reg(2)
        if target >= APPENDED: return False          # GR Mod's own: run it
        s.log.append(('draw', s.reg(1), target)); s.mu.reg_write(UC_ARM_REG_PC, blx + 4); return False
    e.stubs[blx] = draw
    e.log.clear(); e.call(SUB_BUILD, this)
    del e.stubs[blx]
    rows = {}
    for x in e.log:
        if x[0] == 'draw': rows.setdefault((x[1] - ITEM) // 0x100, {})['draw'] = x[2]
    for x in e.log:
        if len(x) != 4: continue
        a, r0, r1, r2 = x
        if a == ROW_SHOW and r0 == 0x10002000: rows.setdefault(r1, {})['shown'] = r2
        elif r0 >= ITEM and r0 < ITEM + 0x1000:
            row = (r0 - ITEM) // 0x100
            if a == ITEM_TEXT: rows.setdefault(row, {})['text'] = r1
            elif a == ITEM_X: rows.setdefault(row, {})['x'] = r1
            elif a == SUB_SET_ICON: rows.setdefault(row, {})['icon'] = r1
    return rows

def submenu_ok(e, record, line):
    this = e.heap; e.heap += 0x400
    e.wr(this, bytes(0x400)); e.wr(this + 0x170, struct.pack('<I', 0x10002000)); e.setb(this + 0x174, record)
    got = []
    e.stubs[SUB_ID_OF] = lambda s: 0
    e.stubs[SUB_OPEN] = lambda s: got.append(s.reg(1)) or 0
    e.cursor = line
    e.call(SUB_OK, this)
    return got[0] if got else None

def menu_checks(eo, eb):
    n = N
    # every submenu as the official, ADJ Mode Setting with N lines
    for e in (eo, eb): set_slots(e, [1, 2, 3, 4, 5], [fn for fn in OFFERED[1:4]])
    for r in range(SUBMENU_RECORDS):
        vo, vb = submenu_view(eo, r), submenu_view(eb, r)
        if r != ADJ_SUBMENU:
            # rows the official leaves alone (5..N-1) are hidden too
            extra = {k: v for k, v in vb.items() if k >= 5}
            check({k: v for k, v in vb.items() if k < 5} == vo and all(v == {'shown': 0} for v in extra.values()), 'submenu %d as the official' % r)
            continue
        check(all(vb[k] == vo[k] for k in range(5)), 'ADJ Mode Setting lines 1..5 as the official')
        tb = submenu_table(eb.img)
        lines = [vb.get(k, {}) for k in range(5, n)]
        check(all(l.get('shown') == 1 and l.get('x') == vo[0]['x'] for l in lines), 'ADJ Mode Setting lines 6..N shown, value at the official x')
        texts = [l.get('text') for l in lines]
        check(len(set(texts)) == n - 5 and all(t and t > 786 for t in texts), 'ADJ Mode Setting lines 6..N have texts of their own %s' % texts)
        want_icons = [icon_of(eb, norm(eb.byte(eb.records[0] + EXT[j]))) for j in range(n - 5)]
        check([l.get('icon') for l in lines] == want_icons, 'ADJ Mode Setting lines 6..N show their slot\'s function')
        check(eb.byte(tb + ADJ_SUBMENU * 0x64 + 6) == n, 'ADJ Mode Setting\'s record has N lines')
    # OK on every line of ADJ Mode Setting
    ids_o = [submenu_ok(eo, ADJ_SUBMENU, k) for k in range(5)]
    ids_b = [submenu_ok(eb, ADJ_SUBMENU, k) for k in range(n)]
    check(ids_b[:5] == ids_o == [0x02000091 + k for k in range(5)] and ids_b[5:] == [0x020001b9 + j for j in range(n - 5)], 'OK on ADJ Mode Setting lines: %s' % [hex(x or 0) for x in ids_b])
    for r in (0, 3, 14):
        check([submenu_ok(eb, r, k) for k in range(3)] == [submenu_ok(eo, r, k) for k in range(3)], 'OK on submenu %d as the official' % r)
    # the list of rows (made once for every submenu)
    for e in (eo, eb):
        this = e.heap; e.heap += 0x400; e.wr(this + 0x170, struct.pack('<I', 0x10002000)); e.log.clear(); e.call(SUB_ROWS_FN, this)
    ro = [x for x in eo.log if x[0] == 'rows']; rb = [x for x in eb.log if x[0] == 'rows']
    check(len(ro) == len(rb) == 1 and ro[0][1] == 5 and rb[0][1] == n and rb[0][2][:n] == ro[0][2][:1] * n, 'the submenu list is made with N rows of the official kind')
    # the lists of slots 6..N
    tsel = select_table(eb.img)
    adj1 = eb.rd(tsel + 65 * 0x40, 0x40)
    check(adj1 == OFF[A(0x53b3c6c0) - BASE + 65 * 0x40:A(0x53b3c6c0) - BASE + 66 * 0x40], 'ADJ Mode Setting 1\'s list record as the official')
    blist = eb.rd(FN_LIST, 19)   # the list as built (round 10's soft focus moves function 9)
    ctl = eb.heap; eb.heap += 0x400
    for j in range(n - 5):
        lid = 0x020001b9 + j
        eb.wr(ctl, bytes(0x400)); eb.call(SELECT_SET_CURRENT, ctl, lid)
        rec_no = eb.byte(ctl + 0x198)
        rec = eb.rd(tsel + rec_no * 0x40, 0x40)
        v = struct.unpack('<16I', rec)
        check(rec_no > 117 and v[0] == 0x10000 and rec[8:0x18] == adj1[8:0x18] and v[1] > 786 and rec[0x28:] == adj1[0x28:], 'list of slot %d: ADJ Mode Setting 1\'s record with its own title' % (6 + j))
        check(eb.call(v[2], ctl) == 19, 'list of slot %d: 19 values' % (6 + j))
        # the factory and the key map give ADJ Mode Setting 1's
        got = []
        eb.stubs[FACTORY + 4] = lambda s: got.append(s.reg(1)) or 0
        eb.call(FACTORY, 0x10003000, lid)
        del eb.stubs[FACTORY + 4]
        check(got == [0x02000091], 'factory: the list controller of slot %d' % (6 + j))
        eb.wr(0x10003100, struct.pack('<I', lid))
        check(eb.call(b_target(eb.img, KEY_MAP_READ), 0x10003100) == 0x02000091, 'key map: the list of slot %d' % (6 + j))
        # set / is current for every value and many stored bytes
        rec_addr = eb.records[0] + EXT[j]
        for stored in [0, 1, 0xf, 0x13, 0x14, 0x1f, 0x20 | 5, 0xe0 | 0x13, 0xff]:
            eb.setb(rec_addr, stored)
            cur = [eb.call(v[8], ctl, i) for i in range(19)]
            fstore = norm(stored)
            check(cur.count(1) == 1 and blist[cur.index(1)] == fstore, 'list of slot %d, byte %02x: exactly one value current (%s)' % (6 + j, stored, cur))
            check(eb.byte(rec_addr) == stored, 'is current does not write')
            for i in (0, 5, 18, 19, 40):
                eb.setb(rec_addr, stored)
                before = eb.rd(eb.records[0], 0xb28)
                eb.call(v[6], ctl, i)
                after = eb.rd(eb.records[0], 0xb28)
                want = (stored & 0xe0) | blist[i] if i < 19 else stored
                diff = [k for k in range(0xb28) if before[k] != after[k]]
                check(eb.byte(rec_addr) == want and all(k == EXT[j] for k in diff), 'list of slot %d: set value %d on byte %02x' % (6 + j, i, stored))
        # draw is ADJ Mode Setting 1's: the same item for every value
        for i in range(19):
            eb.log.clear(); eb.call(v[4], ctl, ITEM, i); lb = [x for x in eb.log if x[0] == LIST_SET_ITEM]
            eb.log.clear(); eb.call(struct.unpack_from('<I', adj1, 0x10)[0], ctl, ITEM, i); lo_ = [x for x in eb.log if x[0] == LIST_SET_ITEM]
            check(lb == lo_ and len(lb) == 1, 'list of slot %d: value %d drawn as in ADJ Mode Setting 1' % (6 + j, i))
        # no record yet (pointer 0): nothing written, the first value current
        saved = eb.u32(SETTINGS_PTR); eb.wr(SETTINGS_PTR, struct.pack('<I', 0))
        check([eb.call(v[8], ctl, i) for i in range(19)] == [1] + [0] * 18, 'list of slot %d without a record' % (6 + j))
        eb.call(v[6], ctl, 3)
        eb.wr(SETTINGS_PTR, struct.pack('<I', saved))

MEMCPY = A(0x5313fd80); RECALL_COPY = A(0x5327a004)
def guard_fix(img):
    """The settings guard's fix(record), from the mode recall's hook (None when the build has no guard there)."""
    if w32(img, RECALL_COPY) == w32(OFF, RECALL_COPY): return None
    stub = b_target(img, RECALL_COPY)
    targets = [b_target(img, stub + 4 * i) for i in range(24) if (w32(img, stub + 4 * i) >> 24) == 0xeb]
    return targets[targets.index(MEMCPY) + 1]

def guard_checks(eo, eb):
    n = N
    # Official firmware flashed back: its controller and ADJ Mode Setting never read the bytes of slots 6..8, and it takes
    # every value of 0x914 the built firmware writes (0..4).
    eo = make(OFF, 5)
    eo.extwatch = set(EXT); eo.extreads = []
    for e in (eo,):
        for slots5, ext in (([1, 0, 2, 0, 3], [0xff, 0xff, 0xff]), ([0] * 5, [0x13, 0xe0, 0x45])):
            set_slots(e, slots5, ext)
            for fixed in (False, True): strip(e, fixed)
            e.call(e.u32(CAN_OPEN_VT), e.this); run(e, TOUCHABLE, e.this)
            for cur in range(5):
                e.setb(e.this + 0x1f4, cur); e.setb(e.this + 0x270, 0); run(e, D['next'], e.this); run(e, D['prev'], e.this)
            for pos in range(5):
                set_slots(e, [1, 2, 3, 4, 5], ext, pos=pos); e.log.clear(); run(e, D['first'], e.this)
                check(e.byte(e.this + 0x1f4) == pos and not [x for x in e.log if x[0] == 'assert'], 'official firmware: slot %d remembered (0x914 = %d) is taken' % (pos + 1, pos))
            submenu_view(e, ADJ_SUBMENU)
    check(not eo.extreads, 'official firmware never reads 0x932 / 0x933 / 0x9b1 (%s)' % eo.extreads[:3])
    eo.extwatch = None
    # The settings guard (round 10 with soft focus): soft focus on a slot 6..N counts as on a slot.
    fix = guard_fix(eb.img)
    if fix is None: print('(no settings guard hook in this build)'); return
    if w32(eb.img, A(0x5324633c) + 4) == w32(OFF, A(0x5324633c) + 4): print('(no soft focus on the ADJ lever in this build: the guard has no ADJ rule)'); return
    soft = 9
    r = eb.records[0]
    for ext, slots5, want in (([0, soft, 0], [0] * 5, 2), ([0, 0, 0], [0] * 5, 0), ([0x20 | soft, 0, 0], [0] * 5, 2), ([0, 0, soft], [1, 0, 0, 0, 0], 2 if n == 8 else 0),
                              ([0x14, 0, 0], [0] * 5, 0), ([0, 0, 0], [0, 0, 0x13, 0, 0], 2)):
        set_slots(eb, slots5, ext); eb.setb(r + 0x9a1, 2)
        before = eb.rd(r, 0xb28)
        eb.call(fix, r)
        after = eb.rd(r, 0xb28)
        guarded = eb.byte(r + 0x9a1)
        if guarded == 2 and want == 0 and soft_menu: want = 2
        check(guarded == want, 'settings guard: soft focus %s with slots %s / %s (want %d)' % (guarded, slots5, ext, want))
        check(all(after[k] == before[k] for k in EXT), 'settings guard leaves the bytes of slots 6..8')
soft_menu = False

def pictures_of(eo, eb, iconbin_b, iconbin_o, outdir):
    os.makedirs(outdir, exist_ok=True)
    fns = [f for f in OFFERED if f]
    assign5, ext = fns[0:5], fns[5:8]
    for e, name, iconbin in ((eo, 'official', iconbin_o), (eb, 'n%d' % N, iconbin_b)):
        for fixed in (False, True):
            set_slots(e, assign5, ext)
            e.setb(e.this + 0x1f4, (e.n - 1 if e.size != 0x27c else 1) if not fixed else 1)
            _, _, st = strip(e, fixed)
            path = os.path.join(outdir, 'adj-%s-%s-%s.png' % (rel, name, 'fixed' if fixed else 'free'))
            picture(e, iconbin, st, path, '%s %s, %s layout (GR III %s)' % ('official' if e.size == 0x27c else 'adjSlots %d' % N, 'strip', 'fixed (movie)' if fixed else 'free', rel))
            print('picture', path)

if __name__ == '__main__' and not os.environ.get('ADJ_LIBRARY'):
    soft_menu = bool(os.environ.get('ADJ_SOFT_MENU'))
    eo, eb = main_checks()
    menu_checks(eo, eb)
    guard_checks(eo, eb)
    if iconbin_path:
        rel_icons = {'2.10': 'gr3_v210', '2.20': 'gr3_v220', '2.21': 'gr3_v221'}[rel]
        official_iconbin = open(os.path.join(os.path.dirname(os.path.abspath(official_path)), rel_icons + '.iconbin'), 'rb').read()
        pictures_of(eo, eb, open(iconbin_path, 'rb').read(), official_iconbin, pictures)
    print('%s, N = %d: %d checks, %s' % (rel, N, checks[0], 'FAILED: %d' % len(fails) if fails else 'all pass'))
    sys.exit(1 if fails else 0)
