# SPDX-License-Identifier: GPL-2.0-only
"""Emulator check of the GR III / IIIx switches of the second batch: Constant Light (core/src/fw/gr3x/lamp.ts),
the HDR gain map's On / Off line (hdrgain.ts) and the matte's brightness line (matte.ts), each a line of the
still menu made through menu-lines.ts.

    python3 tools/gr3extras/switches_check.py RELEASE OFFICIAL.rtos BUILT.rtos WITHOUT.rtos LINE...

RELEASE is 2.10, 2.20 or 2.21 (GR IIIx 1.60 / 1.70 / 1.71 are the same programs). LINE is one or more of
`lamp`, `hdr`, `shade`: the lines BUILT has. WITHOUT is the same recipe without them (with `hdr`: with the HDR
gain map but without its line is not a build there is; WITHOUT is then the recipe without the gain map and the
menu lines; the hooks of the gain map are checked by hdr_check.py). Development tool, not part of the program.

Runs the camera's own code in Unicorn, in WITHOUT and in BUILT, for both models (0: ND filter, 1: HDF):
  1. the still menu as TopMenuController's builder (0x5319a778) makes it: WITHOUT's lines with each added line
     right after the official line it follows (Constant Light after AF Assist Light, HDR after Color Space, the
     matte's brightness after Aspect Ratio); pages start at the same official lines; OK opens each line's id;
     the line drawing calls each line's draw function in order; the other four tabs as WITHOUT's;
  2. each line's list as the camera reaches it: SelectMenuController::SetCurrentMenu maps its id to a list
     record, the controller factory and the key map give Horizon Correction's list controller; the record's
     count, draw (texts and icons of the values), set (writes the line's field and nothing else, then what
     the line goes on to), is-current (exactly one value), and the menu line's draw, for every value of the
     field; the title text in the 21 languages (GR IV's names, every character found in the camera's own
     texts of that language);
  3. `lamp`: the lamp on LED objects made by the camera's own constructors (the lamp, SelfLed, AfAssistLed)
     with a recording device switch and mutex: the menu's set (on / off), the camera's own self-timer and AF
     assist on / off (their real functions, with the lamp's off inline) with Constant Light on (the device is
     never switched off, their flags and mutex as officially) and off (exactly as the official image), off
     while the self-timer or the auto focus has the lamp, no lamp object, a wrong object, not initialised, the
     lamp's off called directly, and the shutdown handler's entry (lamp off, registers kept, on to the
     camera's handler);
  4. `hdr`: the wrapper of the JPEG encode step reads bit 0 of settings byte 0x905 (through the record pointer):
     0 or no record -> the gain map module runs, 1 -> it does not (the module and Execute stubbed here; the
     module itself: hdr_check.py);
  5. `shade`: the line only; the grid view's Draw in the colour of the field (0: 50 %, 1: black, 2: 25 %,
     3: none; no record: 50 %) is matte_check.py --menu.
"""
import os, re, struct, sys
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE, UC_HOOK_MEM_WRITE
from unicorn.arm_const import *

BASE = 0x53000000
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.join(HERE, '..', '..')
RAMSPEC = {'2.10': (0x5407b540, 0x3a080), '2.20': (0x5407b640, 0x3a0c0), '2.21': (0x54084640, 0x3a300)}
TABLES = {'2.20': 'core/src/fw/gr3x170/addresses.ts', '2.21': 'core/src/fw/gr3x171/addresses.ts'}
TEXTS = {'2.10': 786, '2.20': 786, '2.21': 793}
rel, official_path, built_path, without_path = sys.argv[1:5]
want = set(sys.argv[5:])
assert want and want <= {'lamp', 'hdr', 'shade'}, 'lines: lamp, hdr, shade'
OFF = open(official_path, 'rb').read(); IMG = open(built_path, 'rb').read(); WO = open(without_path, 'rb').read()
amap = {}
if rel != '2.10':
    amap = {int(a, 16): int(b, 16) for a, b in re.findall(r'\[(0x[0-9a-f]+), (0x[0-9a-f]+)\]', open(os.path.join(REPO, TABLES[rel])).read())}
def A(x): return x if rel == '2.10' else amap[x]
def o(img, a):
    src, n = RAMSPEC[rel]
    if 0x55000000 <= a < 0x55000000 + n: a = a - 0x55000000 + src
    return a - BASE
def w32(img, a): return struct.unpack_from('<I', img, o(img, a))[0]
def bl_target(img, at):
    w = w32(img, at); assert (w >> 24) & 0xe == 0xa, hex(at)
    d = w & 0xffffff; d = d - (1 << 24) if d & 0x800000 else d
    return at + 8 + 4 * d
def movw_imm(w): return ((w >> 4) & 0xf000) | (w & 0xfff)
def movpair(img, low, high=None):
    a, b = w32(img, low), w32(img, high or low + 4)
    assert (a & 0x0ff00000) == 0x03000000 and (b & 0x0ff00000) == 0x03400000, hex(low)
    return (movw_imm(b) << 16) | movw_imm(a)

BUILDER = A(0x5319a778)
OK = A(0x53198b54) - 0x1c; DRAW = A(0x53199ba4); ALLOC = A(0x5316fcec)
APP, SPEC_MODEL, MODEL_NUMBER = A(0x5320ad88), A(0x5320c09c), A(0x532dbee8)
ND_VIS, HDF_VIS = A(0x531966e4), A(0x53196708)
LINE_VALUE_ICON, TOP_SET_TITLE, LIST_SET_ITEM = A(0x5339de20), A(0x5339dc70), A(0x5339e8b0)
SET_CURRENT = A(0x531b9640); FACTORY = A(0x5316f3b8); KEY_MAP_READ = A(0x53221a4c)
SELECT_SITE = (A(0x531b9fdc), A(0x531b9fe8))
SETTINGS = A(0x55063f34)
DISPATCH = bl_target(OFF, BUILDER + 0x200); PAGE_BLX = BUILDER + 0x168
assert w32(OFF, PAGE_BLX) == 0xe12fff33 and w32(OFF, OK) == 0xe1a0c00d and w32(OFF, DRAW) == 0xe1a0c00d
CURSOR = bl_target(OFF, OK + 0x18); OK_CALLS = [bl_target(OFF, OK + 0x34), bl_target(OFF, OK + 0x38), bl_target(OFF, OK + 0x3c)]
OK_TAIL = bl_target(OFF, OK + 0x54)
DRAW_COUNT = bl_target(OFF, DRAW + 0x2c); DRAW_STATE = bl_target(OFF, DRAW + 0x4c); LIST_ITEM = bl_target(OFF, DRAW + 0x88)
HORIZON_ID, NO_ITEM = 0x0200007d, 0x10000000
T_OFF, T_ON, I_OFF, I_ON = 2, 1, 296, 297
RET = 0x30000000; STACK = 0x20000000; THIS = 0x11000000; REC = 0x12000000; FAKE = 0x13000000

# The lines: id, the official line it follows, the field (settings byte or RAM word), values [(field value, text, icon)].
LAMP_WORD = A(0x558043a0)
LINES = {
    'lamp': dict(id=0x020001b4, after=0x0200005f, ram=LAMP_WORD, byte=0, shift=0, bits=1),
    'hdr': dict(id=0x020001b5, after=0x02000076, ram=None, byte=0x905, shift=0, bits=1),
    'shade': dict(id=0x020001b6, after=0x02000073, ram=None, byte=0x906, shift=0, bits=2),
}
# GR IV's names (core/src/fw/gr4v120/aspect/lamp.ts LAMP_NAMES, viewmenu.ts SHADE_NAMES), GR IV's language order.
GR4_LANGS = ['cs', 'da', 'en', 'fi', 'fr', 'de', 'el', 'hu', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'zh-CN', 'es', 'sv', 'th', 'zh-TW', 'tr']
GR3_ROWS = ['ja', 'en', 'fr', 'de', 'es', 'pt', 'it', 'nl', 'da', 'sv', 'fi', 'pl', 'cs', 'hu', 'tr', 'el', 'ru', 'ko', 'zh-TW', 'zh-CN', 'th']
def ts_names(path, name):
    src = open(os.path.join(REPO, path), encoding='utf-8').read()
    body = re.search(r'export const %s: readonly string\[\] = \[(.*?)\];' % name, src, re.S).group(1)
    names = re.findall(r"'([^']*)'", body); assert len(names) == 21, name
    return names
TITLES = {'lamp': ts_names('core/src/fw/gr4v120/aspect/lamp.ts', 'LAMP_NAMES'), 'hdr': ['HDR'] * 21,
          'shade': [n if k not in (15, 19) else {15: '画幅外亮度', 19: '畫幅外亮度'}[k] for k, n in enumerate(ts_names('core/src/fw/gr4v120/aspect/viewmenu.ts', 'SHADE_NAMES'))]}
BLACK = ts_names('core/src/fw/gr4v120/aspect/viewmenu.ts', 'SHADE_BLACK_NAMES')
# Values in list order: (field value, texts by GR IV language or a camera text number, icon or None for an added one).
VALUES = {
    'lamp': [(0, T_OFF, I_OFF), (1, T_ON, I_ON)],
    'hdr': [(1, T_OFF, I_OFF), (0, T_ON, I_ON)],
    'shade': [(1, BLACK, None), (0, ['50%'] * 21, None), (2, ['25%'] * 21, None), (3, ['0%'] * 21, None)],
}
fails = []
def check(cond, what):
    if not cond: fails.append(what); print('FAIL', what)

class Emu:
    def __init__(s, img):
        mu = s.mu = Uc(UC_ARCH_ARM, UC_MODE_ARM)
        mu.mem_map(BASE, (len(img) + 0xfff) & ~0xfff); mu.mem_write(BASE, img)
        src, n = RAMSPEC[rel]; mu.mem_map(0x55000000, 0x900000); mu.mem_write(0x55000000, img[src - BASE:src - BASE + n])
        for a, n in ((0x10000000, 0x100000), (THIS, 0x10000), (REC, 0x1000), (FAKE, 0x10000), (STACK - 0x40000, 0x40000), (RET, 0x1000)): mu.mem_map(a, n)
        mu.reg_write(UC_ARM_REG_C1_C0_2, mu.reg_read(UC_ARM_REG_C1_C0_2) | (0xf << 20)); mu.reg_write(UC_ARM_REG_FPEXC, 0x40000000)
        s.stubs = {}
        mu.hook_add(UC_HOOK_CODE, s._code)
    def _code(s, mu, a, size, _):
        f = s.stubs.get(a)
        if f is None: return
        r = f(s)
        if r is False: return
        if r is not None: mu.reg_write(UC_ARM_REG_R0, r & 0xffffffff)
        mu.reg_write(UC_ARM_REG_PC, mu.reg_read(UC_ARM_REG_LR))
    def reg(s, i): return s.mu.reg_read([UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3, UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6, UC_ARM_REG_R7,
                                       UC_ARM_REG_R8, UC_ARM_REG_R9, UC_ARM_REG_R10, UC_ARM_REG_R11, UC_ARM_REG_R12, UC_ARM_REG_SP, UC_ARM_REG_LR][i])
    def call(s, f, *args, until=RET):
        mu = s.mu
        for i, v in enumerate(args): mu.reg_write([UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3][i], v & 0xffffffff)
        saved = [0x4e000000 + 0x111 * k for k in range(4, 12)]
        for k, v in zip(range(4, 12), saved): mu.reg_write([UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6, UC_ARM_REG_R7, UC_ARM_REG_R8, UC_ARM_REG_R9, UC_ARM_REG_R10, UC_ARM_REG_R11][k - 4], v)
        sp = STACK - 0x2000; mu.reg_write(UC_ARM_REG_SP, sp); mu.reg_write(UC_ARM_REG_LR, RET)
        mu.emu_start(f, until, count=3000000)
        pc = mu.reg_read(UC_ARM_REG_PC)
        if pc != until: raise RuntimeError('stopped at %x' % pc)
        if until == RET:
            check([s.reg(k) for k in range(4, 12)] == saved and s.reg(13) == sp, 'callee-saved registers / stack after %x' % f)
        return s.reg(0)
    def u32(s, a): return struct.unpack('<I', bytes(s.mu.mem_read(a, 4)))[0]
    def rd(s, a, n): return bytes(s.mu.mem_read(a, n))
    def wr(s, a, b): s.mu.mem_write(a, bytes(b))

# ------------------------------------------------------------------------------------------------------------
# 1. The menus.
def emu(img, model):
    e = Emu(img)
    e.stubs[APP] = lambda e: 0x10000100; e.stubs[SPEC_MODEL] = lambda e: 0x10000100; e.stubs[MODEL_NUMBER] = lambda e: model
    def dispatch(e):
        fn = e.reg(1)
        return 1 if fn == 0 else (model == 0) if fn == ND_VIS else (model == 1) if fn == HDF_VIS else 1
    e.stubs[DISPATCH] = dispatch
    def page(e): e.mu.reg_write(UC_ARM_REG_R0, 1); e.mu.reg_write(UC_ARM_REG_PC, PAGE_BLX + 4); return False
    e.stubs[PAGE_BLX] = page
    return e
def wide_of(img):
    n = movw_imm(w32(img, ALLOC))
    if n == 0x13bc: return None
    assert (n - 0x13bc) % 100 == 0, hex(n)
    return (n - 0x13bc) // 100
def build(img, model):
    e = emu(img, model)
    e.wr(THIS, bytes(0x10000))
    e.call(BUILDER, THIS)
    W = wide_of(img); tabs = []
    for t in range(5):
        hdr = THIS + 0x228 + t * 0x384
        count = e.rd(hdr + 0x8b, 1)[0]; pages = e.rd(hdr + 0x68, 1)[0]; firsts = list(e.rd(hdr + 0x80, pages))
        if W is None:
            items = [(e.u32(THIS + 0x3e4 + (t * 0xe1 + i) * 4), e.u32(hdr + 0x8c + 8 * i), e.u32(hdr + 0x90 + 8 * i)) for i in range(count)]
        else:
            cid = 0x13bc; cdraw = cid + 5 * W * 4
            items = [(e.u32(THIS + cid + (t * W + i) * 4), e.u32(THIS + cdraw + (t * W + i) * 8), e.u32(THIS + cdraw + (t * W + i) * 8 + 4)) for i in range(count)]
        tabs.append((count, firsts, items))
    return e, tabs
def ok_ids(e, tabs):
    got = []
    for t, (count, _, items) in enumerate(tabs):
        for i in range(count):
            e.wr(THIS + 0x1b0, [t]); e.mu.mem_write(THIS + 0x1ac, struct.pack('<I', 0x10000200))
            seen = []
            e.stubs[CURSOR] = lambda e, i=i: i
            for c in OK_CALLS: e.stubs[c] = lambda e: 0x10000100
            e.stubs[OK_TAIL] = lambda e, seen=seen: seen.append(e.reg(1))
            e.call(OK, THIS)
            got.append((t, i, seen[0] if seen else NO_ITEM))
    return got
def draws(e, tabs):
    out = []
    fns = {d for _, _, items in tabs for _, d, _ in items}
    for t, (count, _, items) in enumerate(tabs):
        e.wr(THIS + 0x1b0, [t]); e.mu.mem_write(THIS + 0x1ac, struct.pack('<I', 0x10000200))
        rec = {'count': None, 'calls': []}
        def cnt(e, rec=rec): rec['count'] = e.reg(1)
        e.stubs[DRAW_COUNT] = cnt; e.stubs[DRAW_STATE] = lambda e: 0
        e.stubs[LIST_ITEM] = lambda e: 0x7000 + e.reg(1)
        for f in fns: e.stubs[f] = lambda e, f=f, rec=rec: rec['calls'].append((f, e.reg(1), e.reg(0)))
        e.call(DRAW, THIS)
        for f in fns: del e.stubs[f]
        out.append(rec)
    return out

line_draw = {}
for model in (0, 1):
    ref = build(WO, model)[1]
    eb, built = build(IMG, model)
    W = wide_of(IMG)
    print(f'model {model}: still menu {ref[0][0]} lines without -> {built[0][0]} ({"wide, %d lines a tab" % W if W else "official layout"})')
    for t in range(5):
        oc, of, oi = ref[t]; bc, bf, bi = built[t]
        if t == 0:
            exp = []
            for it in oi:
                exp.append(it[0])
                exp += [LINES[k]['id'] for k in ('lamp', 'hdr', 'shade') if k in want and LINES[k]['after'] == it[0]]
            check([x[0] for x in bi] == exp, f'model {model} still tab: ids {[hex(x[0]) for x in bi]}')
            od = {x[0]: x[1:] for x in oi}
            check(all(x[1:] == od[x[0]] for x in bi if x[0] in od and od[x[0]][0] < BASE + len(OFF)), f'model {model} still tab: official draw functions')
            check(len(bf) == len(of) and all(bi[b][0] == oi[a][0] for a, b in zip(of, bf)), f'model {model} still tab: page firsts {of} -> {bf}')
            check(all(b - a <= 10 for a, b in zip(bf, bf[1:] + [bc])), f'model {model} still tab: a page of more than 10 lines {bf}')
            for k in want:
                d = [x[1] for x in bi if x[0] == LINES[k]['id']]
                check(len(d) == 1 and d[0] >= BASE + len(OFF), f'model {model}: the {k} line\'s draw function')
                if d: line_draw[k] = d[0]
        else:
            norm = lambda items: [(i, 'appended' if d >= BASE + len(OFF) else d, a) for i, d, a in items]
            check((bc, bf, norm(bi)) == (oc, of, norm(oi)), f'model {model} tab {t}: not the lines of the build without')
    okb = ok_ids(eb, built)
    check(all(idv == built[t][2][i][0] for t, i, idv in okb), f'model {model}: OK opens the line\'s id')
    db = draws(eb, built)
    for t in range(5):
        check(db[t]['count'] == built[t][0], f'model {model} tab {t}: row count given to the list view')
        check([(f, row) for f, row, _ in db[t]['calls']] == [(x[1], 0x7000 + i) for i, x in enumerate(built[t][2])], f'model {model} tab {t}: draw calls')
print('still menu: builder, OK and drawing for both models and all five tabs')

# ------------------------------------------------------------------------------------------------------------
# Texts: the built text directory (adj.ts textRootSites), the camera's own texts of each language as the font proxy.
src = open(os.path.join(REPO, 'core/src/fw/gr3x/adj.ts')).read()
tlow, thigh = (A(int(x, 16)) for x in re.search(r'textRootSites: \[\[adr\((0x[0-9a-f]{8})\), adr\((0x[0-9a-f]{8})\)\]', src).groups())
ilow = A(int(re.search(r'iconRootSites: \[\[adr\((0x[0-9a-f]{8})\)', src).group(1), 16))
text_root = movpair(IMG, tlow, thigh); off_root = movpair(OFF, tlow, thigh); icon_root = movpair(IMG, ilow)
def text(img, root, lang, i):
    rec = w32(img, w32(img, root + 4 * lang) + 4 * i)
    n = img[o(img, rec)]; return img[o(img, w32(img, rec + 4)):][:max(0, n - 1) * 2].decode('utf-16-le')
chars = []
for lang in range(21):
    s = set(chr(c) for c in range(0x20, 0x7f))
    for i in range(TEXTS[rel]):
        try: s |= set(text(OFF, off_root, lang, i))
        except Exception: pass
    chars.append(s)
def names_of(i): return [text(IMG, text_root, lang, i) for lang in range(21)]
def as_rows(names): return [names[GR4_LANGS.index(GR3_ROWS[r])] for r in range(21)]

# ------------------------------------------------------------------------------------------------------------
# 2. The lists, as the camera reaches them.
e = Emu(IMG)
writes = []
e.mu.hook_add(UC_HOOK_MEM_WRITE, lambda mu, acc, a, size, v, _: writes.append((a, size, v)) if not (STACK - 0x40000 <= a < STACK) else None)
rec0 = bytes((i * 37 + 11) & 0xff for i in range(0xb28))
after_calls = []
def list_of(k):
    L = LINES[k]
    e.wr(0x10000300, bytes(0x200))
    e.call(SET_CURRENT, 0x10000300, L['id'])
    record_no = e.rd(0x10000300 + 0x198, 1)[0]
    table = movw_imm(w32(IMG, SELECT_SITE[0])) | movw_imm(w32(IMG, SELECT_SITE[1])) << 16
    rec = e.rd(table + record_no * 0x40, 0x40)
    title, count_fn, draw_fn, set_fn, cur_fn = struct.unpack_from('<I', rec, 4)[0], *[struct.unpack_from('<I', rec, x)[0] for x in (8, 0x10, 0x18, 0x20)]
    check(record_no > 117 and title > 0, f'{k}: SetCurrentMenu list record {record_no}')
    e.call(FACTORY, 0x10000300, L['id'], until=FACTORY + 4); check(e.reg(1) == HORIZON_ID, f'{k}: factory: Horizon Correction\'s list controller')
    e.wr(0x10000380, struct.pack('<I', L['id'])); check(e.call(bl_target(IMG, KEY_MAP_READ), 0x10000380) == HORIZON_ID, f'{k}: key map: Horizon Correction\'s keys')
    return title, count_fn, draw_fn, set_fn, cur_fn

def field_at(L):
    return (L['ram'] + L['byte']) if L['ram'] is not None else REC + L['byte']
def run(L, fn, *args, byte=None):
    """Run fn with the field's byte = byte; returns (r0, the byte after, other writes than the field's byte)."""
    r = bytearray(rec0)
    at = field_at(L)
    if L['ram'] is None:
        if byte is not None: r[L['byte']] = byte
        e.wr(REC, r)
    else:
        e.wr(REC, r); e.wr(at, [byte or 0])
    del writes[:]
    v = e.call(fn, *args)
    after = e.rd(at, 1)[0]
    other = [(hex(a), s) for a, s, _ in writes if not (a == at and s == 1)]
    return v, after, other

lists = {}
e.mu.mem_write(SETTINGS, struct.pack('<I', REC))
for k in sorted(want):
    L = LINES[k]; vals = VALUES[k]; n = len(vals); mask = (1 << L['bits']) - 1
    title, count_fn, draw_fn, set_fn, cur_fn = lists[k] = list_of(k)
    check(e.call(count_fn, 0x10000300) == n, f'{k}: count {n}')
    items = []
    e.stubs[LIST_SET_ITEM] = lambda e: items.append((e.reg(0), e.reg(1), e.reg(2)))
    for i in range(n + 2): e.call(draw_fn, 0x10000300, 0x7100, i)
    del e.stubs[LIST_SET_ITEM]
    check(len(items) == n and all(x[0] == 0x7100 for x in items), f'{k}: list draw {items}')
    icons = [x[1] for x in items]
    check(len(set(icons)) == n, f'{k}: an icon per value {icons}')
    for (v, t, ic), (_, icon, txt) in zip(vals, items):
        if isinstance(t, int): check(txt == t, f'{k}: value {v} text {txt} (camera text {t})')
        else: check(names_of(txt) == as_rows(t), f'{k}: value {v} texts {names_of(txt)}')
        if ic is not None: check(icon == ic, f'{k}: value {v} icon {icon}')
    # the title in 21 languages
    got = names_of(title)
    check(got == as_rows(TITLES[k]), f'{k}: title {got}')
    for t in [title] + [x[2] for x in items]:
        got = names_of(t)
        check(all(set(got[r]) <= chars[r] for r in range(21)), f'{k}: text {t}: a character not in the camera\'s texts of that language: {[(GR3_ROWS[r], sorted(set(got[r]) - chars[r])) for r in range(21) if not set(got[r]) <= chars[r]]}')
    # set / is current / line draw over every field value (the other bits of the byte kept)
    if k == 'lamp': continue  # the lamp's set goes on to the lamp: section 3
    for byte in range(256) if L['bits'] < 8 else (0,):
        fv = (byte >> L['shift']) & mask
        cur = [run(L, cur_fn, 0x10000300, i, byte=byte) for i in range(n)]
        known = [v for v, _, _ in vals]
        expect_byte = byte if fv in known else (byte & ~(mask << L['shift'])) | (vals[0][0] << L['shift'])
        check([c[0] for c in cur] == [int(vals[i][0] == ((expect_byte >> L['shift']) & mask)) for i in range(n)], f'{k}: is current of byte {byte:#x}: {[c[0] for c in cur]}')
        check(all(c[1] == expect_byte and not c[2] for c in cur), f'{k}: is current of byte {byte:#x} writes {cur[0][1:]}')
        for i in range(n + 1):
            v, b, other = run(L, set_fn, 0x10000300, i, byte=byte)
            exp = (byte & ~(mask << L['shift'])) | (vals[i][0] << L['shift']) if i < n else byte
            check(b == exp and not other, f'{k}: set {i} on byte {byte:#x}: {b:#x} {other}')
        seen = []
        e.stubs[LINE_VALUE_ICON] = lambda e, seen=seen: seen.append(('icon', e.reg(0), e.reg(1)))
        e.stubs[TOP_SET_TITLE] = lambda e, seen=seen: seen.append(('title', e.reg(0), e.reg(1), e.reg(2)))
        v, b, other = run(L, line_draw[k], THIS, 0x7200, byte=byte)
        del e.stubs[LINE_VALUE_ICON], e.stubs[TOP_SET_TITLE]
        shown = [i for i, x in enumerate(vals) if x[0] == ((expect_byte >> L['shift']) & mask)][0]
        check(b == byte and not other, f'{k}: line draw writes nothing')
        check(len(seen) == 2 and seen[0][1:] == (0x7200, icons[shown]) and seen[1][1:] == (0x7200, title, title), f'{k}: line draw of byte {byte:#x}: {seen}')
    # no record yet
    e.mu.mem_write(SETTINGS, struct.pack('<I', 0)); del writes[:]
    e.call(set_fn, 0x10000300, 1); check(not writes, f'{k}: set without a record writes nothing')
    check([e.call(cur_fn, 0x10000300, i) for i in range(n)] == [1] + [0] * (n - 1), f'{k}: without a record the first value is current')
    e.mu.mem_write(SETTINGS, struct.pack('<I', REC))
    print(f'{k}: list record, controller, count, draw, set, is current and the line for every byte value; title in 21 languages')
e.mu.mem_write(SETTINGS, struct.pack('<I', REC))

# ------------------------------------------------------------------------------------------------------------
# 3. Constant Light.
if 'lamp' in want:
    FACTORY_GET = A(0x5370e7b8); LAMP_CTOR = A(0x5370de68); SELF_CTOR = A(0x5370de8c); AF_CTOR = A(0x5370e30c)
    LAMP_OFF = A(0x5370daf0); DEVICE = A(0x537204b0); SHUTDOWN = A(0x53229d78)
    SELF_ON, AF_ON = A(0x5370dea8), A(0x5370e328); SELF_OFF, AF_OFF = A(0x5370dbbc), A(0x5370dc20)
    LOCK = bl_target(OFF, SELF_ON + 0x28); ASSERT = bl_target(OFF, SELF_ON + 0x50); UNLOCK = bl_target(OFF, SELF_OFF + 0x48)
    assert bl_target(OFF, AF_ON + 0x28) == LOCK and bl_target(OFF, AF_OFF + 0x48) == UNLOCK
    F, LAMP, SELF, AF, STATUS, DEV, MUTEX = FAKE, FAKE + 0x100, FAKE + 0x200, FAKE + 0x300, FAKE + 0x400, 0x13008000, 0x13009000
    def lamp_world(img, *, lamp=True, init=1, wrong=False):
        x = Emu(img); log = []
        x.stubs[FACTORY_GET] = lambda x: F
        x.stubs[DEVICE] = lambda x: log.append(('device', x.reg(0), x.reg(1)))
        x.stubs[LOCK] = lambda x: (log.append(('lock', x.reg(0))), 1)[1]
        x.stubs[UNLOCK] = lambda x: log.append(('unlock', x.reg(0)))
        x.stubs[ASSERT] = lambda x: 0
        x.wr(F, bytes(0x1000))
        x.call(LAMP_CTOR, LAMP); x.wr(LAMP + 5, [init]); x.wr(LAMP + 8, struct.pack('<II', MUTEX, DEV))
        x.call(SELF_CTOR, SELF, LAMP); x.call(AF_CTOR, AF, LAMP)
        x.wr(STATUS, struct.pack('<I', 0x5400dead))
        x.wr(F + 8, struct.pack('<IIII', STATUS, STATUS if wrong else (LAMP if lamp else 0), SELF, AF))
        return x, log
    def state(x): return (x.rd(LAMP + 4, 1)[0], x.rd(SELF + 8, 1)[0], x.rd(AF + 8, 1)[0], x.rd(LAMP_WORD, 1)[0])
    title, count_fn, draw_fn, set_fn, cur_fn = lists['lamp']
    # the menu: On, Off
    x, log = lamp_world(IMG)
    check(x.call(count_fn, 0x10000300) == 2, 'lamp: count')
    x.call(set_fn, 0x10000300, 1); check(log == [('device', DEV, 1)] and state(x) == (1, 0, 0, 1), f'lamp: menu On {log} {state(x)}')
    check([x.call(cur_fn, 0x10000300, i) for i in (0, 1)] == [0, 1], 'lamp: On is current')
    del log[:]; x.call(set_fn, 0x10000300, 0); check(log == [('device', DEV, 0)] and state(x) == (0, 0, 0, 0), f'lamp: menu Off {log} {state(x)}')
    check([x.call(cur_fn, 0x10000300, i) for i in (0, 1)] == [1, 0], 'lamp: Off is current')
    del log[:]; x.call(set_fn, 0x10000300, 2); check(not log and state(x)[3] == 0, 'lamp: menu value 2 does nothing')
    # the menu line's draw: OFF / ON icon by the word
    for v in (0, 1):
        seen = []
        x.stubs[LINE_VALUE_ICON] = lambda x, seen=seen: seen.append(x.reg(1)); x.stubs[TOP_SET_TITLE] = lambda x, seen=seen: seen.append(('t', x.reg(1)))
        x.wr(LAMP_WORD, [v]); x.call(line_draw['lamp'], THIS, 0x7200)
        check(seen == [I_ON if v else I_OFF, ('t', title)], f'lamp: line draw {v}: {seen}')
    x.wr(LAMP_WORD, [0])
    # the camera's own self-timer and AF assist: with Constant Light on, the device is never switched off
    for name, on, off, obj in (('self-timer', SELF_ON, SELF_OFF, SELF), ('AF assist', AF_ON, AF_OFF, AF)):
        x, log = lamp_world(IMG); x.call(set_fn, 0x10000300, 1); del log[:]
        x.call(on, obj); check(log == [('lock', MUTEX), ('device', DEV, 1)] and x.rd(obj + 8, 1)[0] == 1, f'lamp on, {name} on: {log}')
        del log[:]; x.call(off, obj); check(log == [('unlock', MUTEX)] and x.rd(obj + 8, 1)[0] == 0 and state(x)[0] == 1, f'lamp on, {name} off: {log} {state(x)}')
        # Constant Light switched off while the self-timer / AF has the lamp: stays lit until its off
        x.call(on, obj); del log[:]; x.call(set_fn, 0x10000300, 0)
        check(not log and state(x)[3] == 0, f'lamp off while the {name} has it: {log}')
        x.call(off, obj); check(log == [('device', DEV, 0), ('unlock', MUTEX)] and state(x)[0] == 0, f'{name} off after: {log}')
        # Constant Light off: exactly as the official image
        logs = []
        for img in (OFF, IMG):
            x, log = lamp_world(img); x.call(on, obj); x.call(off, obj); x.call(on, obj); x.call(off, obj); x.call(LAMP_OFF, LAMP); logs.append((log, state(x)[:3]))
        check(logs[0] == logs[1] and logs[0][0][1] == ('device', DEV, 1), f'lamp off, {name}: as the official image {logs}')
    # the lamp's off called directly while on
    x, log = lamp_world(IMG); x.call(set_fn, 0x10000300, 1); del log[:]
    x.call(LAMP_OFF, LAMP); check(not log and state(x) == (1, 0, 0, 1), f'lamp: its off while on: {log}')
    # no lamp object, the wrong object, not initialised: nothing switched, the line back to Off
    for kw, what in (({'lamp': False}, 'no lamp object'), ({'wrong': True}, 'another object at +0xc'), ({'init': 0}, 'not initialised')):
        x, log = lamp_world(IMG, **kw); x.call(set_fn, 0x10000300, 1)
        check(not log and x.rd(LAMP_WORD, 1)[0] == 0 and (kw.get('wrong') or x.rd(STATUS, 4) == struct.pack('<I', 0x5400dead)), f'lamp: {what}: {log}')
    # shutdown: off, registers kept, then the camera's handler (mov ip, sp done)
    for on in (1, 0):
        x, log = lamp_world(IMG)
        if on: x.call(set_fn, 0x10000300, 1)
        del log[:]
        x.call(SHUTDOWN, 0x1111, 0x2222, 0x3333, 0x4444, until=SHUTDOWN + 4)
        regs = [x.reg(i) for i in range(4)] + [x.reg(12), x.reg(13), x.reg(14)]
        check(regs == [0x1111, 0x2222, 0x3333, 0x4444, STACK - 0x2000, STACK - 0x2000, RET], f'lamp: shutdown entry registers {[hex(r) for r in regs]}')
        check(log == ([('device', DEV, 0)] if on else []) and state(x)[3] == 0, f'lamp: shutdown with Constant Light {"on" if on else "off"}: {log}')
    print('lamp: menu on / off, self-timer and AF assist with it on and off (as the official image), its off, missing / wrong / uninitialised object, shutdown')

# ------------------------------------------------------------------------------------------------------------
# 4. The HDR switch in the JPEG encode wrapper.
if 'hdr' in want:
    SLOT = A(0x53c629e8) + 0x28; EXECUTE = A(0x535047d4)
    wrap = w32(IMG, SLOT)
    check(wrap >= BASE + len(OFF), 'hdr: Execute\'s slot points at the wrapper')
    # the wrapper calls Execute's entry (whatever is there), then the module: find the module by its first bl after Execute
    from capstone import Cs, CS_ARCH_ARM, CS_MODE_ARM
    md = Cs(CS_ARCH_ARM, CS_MODE_ARM)
    bls = []
    for i in md.disasm(IMG[o(IMG, wrap):o(IMG, wrap) + 0x80], wrap):
        if i.mnemonic == 'bl': bls.append(int(i.op_str[1:], 0))
        if i.mnemonic == 'pop' and 'pc' in i.op_str: break
    check(bls[0] == EXECUTE and len(bls) == 2, f'hdr: wrapper calls {[hex(b) for b in bls]}')
    module = bls[1]
    for rec_ptr, byte, runs in ((REC, 0x00, True), (REC, 0x01, False), (REC, 0xfe, True), (REC, 0xff, False), (0, 0, True)):
        x = Emu(IMG); log = []
        x.stubs[EXECUTE] = lambda x: (log.append(('execute', x.reg(0), x.reg(1))), 0x5a)[1]
        x.stubs[module] = lambda x: log.append(('module', x.reg(1), x.reg(2)))
        r = bytearray(rec0); r[0x905] = byte; x.wr(REC, r); x.mu.mem_write(SETTINGS, struct.pack('<I', rec_ptr))
        x.wr(0x10000500, struct.pack('<III', 0, 0, 0x10000600))
        v = x.call(wrap, 0x10000400, 0x10000500)
        exp = [('execute', 0x10000400, 0x10000500)] + ([('module', 1, 0x10000600)] if runs else [])
        check(log == exp and v == 0x5a and x.reg(1) == 0x10000500, f'hdr: byte {byte:#x} record {rec_ptr:#x}: {log} r0 {v:#x}')
    print('hdr: the wrapper runs the module for bit 0 of byte 0x905 clear or no record, not for it set; Execute\'s result kept')

# ------------------------------------------------------------------------------------------------------------
# 5. The matte's brightness: checked in matte_check.py (the band colours by the field).

print('FAILED: %d' % len(fails) if fails else 'all checks passed')
sys.exit(1 if fails else 0)
