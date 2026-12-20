# SPDX-License-Identifier: GPL-2.0-only
"""Emulator check of halation for the camera's colour looks on GR III / IIIx (core/src/fw/gr3x/halation-all.ts, extra `halationAll`).

    python3 tools/gr3extras/halationall_check.py RELEASE OFFICIAL.rtos ALL.rtos ON.rtos [--films N] [--mono K]

RELEASE is 2.10, 2.20 or 2.21 (GR IIIx 1.60 / 1.70 / 1.71 are the same programs). ALL and ON are the same build (round 10,
N films, default 3, film K with a grey preset, default 2) with `halationAll` and with `halationSwitch` true. Development tool,
not part of the program. Runs the built images' own code in Unicorn:

 1. The words: ALL changes the words of the official image ON changes, and the parameter screen's backup and restore
    thunks (0x532c337c, 0x532c34a8).
 2. The parameter screen's rows (GetBaseKindDetailControl, line count, line valid, line kind, as halation_check.py), looks
    0..30, 60..90, 255, photo sets 0..3, stills and movies: Standard, Vivid, Positive Film, Bleach Bypass, Retro, Cross
    Processing, Negative Film have their official rows and then Halation (kind 15) and Colour (kind 10) in the stills of
    sets 0..2; the films as in ON; every other look (the black-and-white ones with their own Grain Effect, HDR Tone with
    its own kind 10) as official.
 3. The rows' hooks (halation-rows.ts), each run from its patched word to the word after it with the controller of a look
    and set, a settings record (the record in use, *0x55063f34) with every field value: the start and position of both
    rows, the setters (the record's three bytes 0x9b2, 0x9b3, 0x9c2 after it: only the look's field changes, every other
    byte of the record as before), the value text, the icons, the colour scale and positions, the names. A colour look
    gives what a film gives for the same setting; a film in ALL what it gives in ON; any other look what the official
    code gives (its native getter or setter called with the same registers).
 4. Cancel: the backup thunk keeps the three bytes, the restore thunk puts them back (once), both then enter the
    official functions with the registers they were given.
 5. The development step's adapter (0x536db7f8) for those looks, every field value, a picture being taken (the step's
    flag at its argument + 0x82ac not 0) and RAW development (0): the stash is look | strength << 8 | 0x10000 | white << 17
    when taken, the look with no level in RAW development; every other look as in ON; registers and flags kept.
 6. The JPEG step's context: the films' entries as in ON, then one per colour look (map[look]), Standard's light (PLAIN_LIGHT)
    and its Strong white table; the module run on a picture for each of those looks, red and white, Weak / Medium / Strong,
    against GR Mod's reference (halateYcc through halation_ref.mts), and nothing for the black-and-white looks and HDR Tone.
"""
import base64, json, os, re, struct, subprocess, sys, tempfile
from pathlib import Path
import numpy as np
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE
from unicorn.arm_const import *

REPO = Path(__file__).resolve().parents[2]
BASE = 0x53000000
args = sys.argv[1:]
opt = lambda name, default=None: args[args.index(name) + 1] if name in args else default
rel, official, all_path, on_path = [a for i, a in enumerate(args) if not a.startswith('--') and (i == 0 or args[i - 1] not in ('--mono', '--films'))][:4]
FILMS = int(opt('--films', 3)); MONO = int(opt('--mono', 2))
TABLE = {'2.10': None, '2.20': 'core/src/fw/gr3x170/addresses.ts', '2.21': 'core/src/fw/gr3x171/addresses.ts'}[rel]
table = dict((int(a, 16), int(b, 16)) for a, b in re.findall(r'\[(0x[0-9a-f]{8}), (0x[0-9a-f]{8})\]', (REPO / TABLE).read_text())) if TABLE else None
adr = (lambda a: table[a]) if table else (lambda a: a)
OFF = open(official, 'rb').read()
IMG = {'all': open(all_path, 'rb').read(), 'on': open(on_path, 'rb').read(), 'official': OFF}

COLOUR = [11, 12, 17, 18, 19, 21, 22]
COLUMN = {11: 0, 12: 1, 17: 7, 18: 8, 19: 9, 21: 11, 22: 6}
SET_BYTES = [0x9b2, 0x9b3, 0x9c2]
SETTINGS_PTR, KEPT, STASH = adr(0x55063f34), adr(0x558043ac), adr(0x55804378)
EXECUTE, DEVELOP = adr(0x535047d4), adr(0x536db7f8)
BACKUP, BACKUP_BODY, RESTORE, RESTORE_BODY = adr(0x532c337c), adr(0x532c325c), adr(0x532c34a8), adr(0x532c33c8)
BASE_DEFAULT, BASE_TARGET = adr(0x531acb24), adr(0x531acbbc)
BASE_FN = BASE_DEFAULT - 0x8c
IS_VALID, LINE_COUNT, KIND = adr(0x531afa20) - 0x10, adr(0x531afabc) - 4, adr(0x531b01f4) - 0x24
# the rows' hook sites: name -> (site, controller register)
SITES = {'start15': (adr(0x531ae84c), 6), 'position15': (adr(0x531b0564), 5), 'text15': (adr(0x531af6ec), 6), 'icon15': (adr(0x531af700), 6),
         'setter15': (adr(0x531b0d28), 4), 'scale10': (adr(0x531adcbc), 6), 'positions10': (adr(0x531adce0), 6), 'start10': (adr(0x531adca0), 6),
         'position10': (adr(0x531b0514), 5), 'text10': (adr(0x531af494), 6), 'icon10': (adr(0x531af4a8), 6), 'setter10': (adr(0x531b0d8c), 4),
         'subtitle': (adr(0x531b0254), 4)}
NEXT = {'positions10': 8}            # the colour positions hook returns two words on
RAM, RAM_N = 0x55000000, 0x1000000
HEAP, HEAP_END = 0x58000000, 0x5C000000
STACK, STACK_TOP = 0x5E000000, 0x5E0F0000
STOP = 0x5F0F0000
CONFIG, PICTURE, PLANES = 0x5F000000, 0x5F000400, 0x60000000
CTL, REC, SET_REC, TEXT = 0x5D000000, 0x5D010000, 0x5D020000, 0x5D030000
R = [globals()['UC_ARM_REG_R%d' % i] for i in range(13)]
CALLEE = R[4:12]
LOOKS = list(range(0, 31)) + list(range(60, 91)) + [255]
STASH_VALID, STASH_WHITE, FILM_STYLE = 0x10000, 0x20000, 32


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
    for a, n in ((RAM, RAM_N), (HEAP, HEAP_END - HEAP), (STACK, 0x100000), (CTL, 0x100000), (CONFIG, 0x100000), (PLANES, 0x8000000)):
        uc.mem_map(a, n)
    return uc


def changed(img):
    n = len(OFF) & ~3
    a, b = np.frombuffer(OFF[:n], '<u4'), np.frombuffer(img[:n], '<u4')
    return set((BASE + 4 * np.nonzero(a != b)[0]).tolist())


# ------------------------------------------------------------------ 1. the words
def word_checks():
    ca, co = changed(IMG['all']), changed(IMG['on'])
    check(ca - co == {BACKUP, RESTORE} and not (co - ca), 'ALL against ON: %s' % [hex(x) for x in sorted(ca ^ co)][:8])
    for a in (BACKUP, RESTORE):
        check(word(IMG['all'], a) >> 24 == 0xEA, 'thunk at %#x' % a)
    print('words: ALL changes the words ON changes and the two thunks')


# ------------------------------------------------------------------ 2. the rows (as halation_check.py)
class Rows:
    def __init__(self, img):
        self.img = img
        self.assert_fn = branch(BASE_TARGET + 0x1C, word(OFF, BASE_TARGET + 0x1C))
        self.focus_fn = branch(KIND + 0x14, word(OFF, KIND + 0x14))
        self.uc = machine(img)
        self.uc.hook_add(UC_HOOK_CODE, self._hook, begin=min(self.assert_fn, self.focus_fn), end=max(self.assert_fn, self.focus_fn))

    def _hook(self, uc, at, size, _):
        if at == self.assert_fn:
            if uc.reg_read(UC_ARM_REG_R0) == 0:
                self.asserts.append(uc.reg_read(UC_ARM_REG_R3))
        elif at == self.focus_fn:
            uc.reg_write(UC_ARM_REG_R0, self.focus)
        else:
            return
        uc.reg_write(UC_ARM_REG_PC, uc.reg_read(UC_ARM_REG_LR))

    def call(self, fn, *a):
        uc = self.uc
        regs = [0x12340000 + i for i in range(13)]
        for i, v in enumerate(a):
            regs[i] = v
        for i in range(13):
            uc.reg_write(R[i], regs[i])
        uc.reg_write(UC_ARM_REG_SP, STACK_TOP); uc.reg_write(UC_ARM_REG_LR, STOP)
        uc.emu_start(fn, STOP, count=5000)
        check(uc.reg_read(UC_ARM_REG_PC) == STOP and uc.reg_read(UC_ARM_REG_SP) == STACK_TOP, 'rows: %#x did not return' % fn)
        check([uc.reg_read(r) for r in CALLEE] == regs[4:12], 'rows: callee-saved registers')
        return uc.reg_read(UC_ARM_REG_R0)

    def screen(self, look, set_, movie):
        uc = self.uc
        ctl = bytearray(0x200); ctl[0x198:0x19e] = bytes([look, set_, 0, 0, 0, movie]); ctl[0x194:0x198] = struct.pack('<I', CTL + 0x100)
        uc.mem_write(CTL, bytes(ctl))
        self.asserts = []
        col = self.call(BASE_FN, CTL, look)
        asserts = self.asserts
        rows = None
        if set_ < 3:
            uc.mem_write(CTL + 0x19a, bytes([col]))
            tab = movw(word(self.img, adr(0x531b01f4))) | (movw(word(self.img, adr(0x531b01f8))) << 16)
            raw = struct.unpack_from('<I', self.img, tab + 8 * (12 * set_ + col) + 4 - BASE)[0]
            rows = []
            for i in range(raw):
                self.focus = i
                if self.call(IS_VALID, CTL, set_, col, i):
                    rows.append(self.call(KIND, CTL))
            check(self.call(LINE_COUNT, CTL, set_, col) == len(rows), 'rows: line count')
        return col, asserts, rows


def rows_checks():
    Rx = {k: Rows(IMG[k]) for k in ('official', 'on', 'all')}
    n, stray = 0, {}
    for movie in (0, 1):
        for s in range(4):
            for look in LOOKS:
                o, on, a = Rx['official'].screen(look, s, movie), Rx['on'].screen(look, s, movie), Rx['all'].screen(look, s, movie)
                film = 64 <= look < 64 + FILMS
                # a look the camera does not have (the settings guard puts it back at every load): the camera's
                # default case asserts and takes Standard's column, which now has the two rows (its hooks then
                # take the look as none of theirs: the native getters, as official)
                if s < 3 and not film and a[0] in COLUMN.values():
                    check((look in COLOUR or look not in range(11, 23)) and a[:2] == o[:2] and a[2] == o[2] + ([15, 10] if not movie else []),
                          'all rows: look %d set %d movie %d: %r, official %r' % (look, s, movie, a, o))
                    stray[look] = True
                else:
                    check(a == on, 'all rows: look %d set %d movie %d: %r, on %r' % (look, s, movie, a, on))
                n += 1
    stray = sorted(l for l in stray if l not in COLOUR)
    print('rows: %d screens: the colour looks have their rows + Halation (15) and Colour (10) in stills, every other look as ON '
          '(looks the camera does not have, which take Standard\'s column after an assert, also: %s)' % (n, stray))
    return n


# ------------------------------------------------------------------ 3. the hooks
class Hooks:
    def __init__(self, img, name):
        self.img, self.name = img, name
        self.uc = machine(img)
        self.uc.mem_write(SETTINGS_PTR, struct.pack('<I', SET_REC))
        # the native functions the hooks may call: [site] -> official call target (or None)
        self.natives = {}
        for k, (site, _) in SITES.items():
            w = word(OFF, site)
            self.natives[k] = branch(site, w) if (w >> 24) == 0xEB else None
        targets = [t for t in self.natives.values() if t]
        self.called = []
        for t in targets:
            self.uc.hook_add(UC_HOOK_CODE, self._native, begin=t, end=t)

    def _native(self, uc, at, size, _):
        # r0, r1, r3 (r2 is the predicates' scratch in ON and ALL alike; the getters and setters take r0, r1)
        self.called.append((at, uc.reg_read(R[0]), uc.reg_read(R[1]), uc.reg_read(R[3])))
        uc.reg_write(UC_ARM_REG_R0, 0x4E41)
        uc.reg_write(UC_ARM_REG_PC, uc.reg_read(UC_ARM_REG_LR))

    def run(self, k, look, set_, field_bytes, extra):
        site, ctlr = SITES[k]
        uc = self.uc
        ctl = bytearray(0x200); ctl[0x198:0x19a] = bytes([look, set_])
        uc.mem_write(CTL, bytes(ctl))
        rec = bytearray(0xb28)
        for i, b in enumerate(SET_BYTES):
            rec[b] = field_bytes[i]
        rec[0x9b0], rec[0x9b4], rec[0x9c1], rec[0x9c3] = 0x11, 0x22, 0x33, 0x44
        uc.mem_write(SET_REC, bytes(rec))
        uc.mem_write(TEXT, b'\xee' * 4)
        regs = [0x7000 + i for i in range(13)]
        regs[ctlr] = CTL
        for r_, v in extra.items():
            regs[r_] = v
        for i in range(13):
            uc.reg_write(R[i], regs[i])
        uc.reg_write(UC_ARM_REG_SP, STACK_TOP); uc.reg_write(UC_ARM_REG_LR, 0x5A5A5A00)
        self.called = []
        end = site + NEXT.get(k, 4)
        uc.emu_start(site, end, count=3000)
        check(uc.reg_read(UC_ARM_REG_PC) == end, '%s %s: did not come back (look %d)' % (self.name, k, look))
        check(uc.reg_read(UC_ARM_REG_SP) == STACK_TOP, '%s %s: stack' % (self.name, k))
        out = [uc.reg_read(R[i]) for i in range(13)]
        check(out[4:12] == regs[4:12], '%s %s: r4..r11 (look %d)' % (self.name, k, look))
        rec2 = bytes(uc.mem_read(SET_REC, 0xb28))
        return dict(r0=out[0], r1=out[1], r2=out[2], r3=out[3], called=list(self.called), text=bytes(uc.mem_read(TEXT, 3)),
                    rec=[rec2[b] for b in SET_BYTES], other=rec2[:0x9b2] + rec2[0x9b4:0x9c2] + rec2[0x9c3:], lr=uc.reg_read(UC_ARM_REG_LR))


def fields_of(look, f):
    """The three bytes with look's field = f and the others a fixed pattern."""
    v = 0
    for k, l in enumerate(COLOUR):
        v |= ((f if l == look else (k * 5 + 3) & 7) << (3 * k))
    return [v & 255, (v >> 8) & 255, (v >> 16) & 255]


def field_value(bytes3, look):
    v = bytes3[0] | (bytes3[1] << 8) | (bytes3[2] << 16)
    return (v >> (3 * COLOUR.index(look))) & 7


rec0 = bytearray(0xb28); rec0[0x9b0], rec0[0x9b4], rec0[0x9c1], rec0[0x9c3] = 0x11, 0x22, 0x33, 0x44
OTHER = bytes(rec0[:0x9b2] + rec0[0x9b4:0x9c2] + rec0[0x9c3:])


# what each hook gives (the other caller-saved registers are scratch, as after the native call)
OUT = {'start15': ('r0',), 'position15': ('r0',), 'start10': ('r0',), 'position10': ('r0',), 'text15': ('text',), 'text10': ('text',),
       'icon15': ('r1',), 'icon10': ('r1',), 'scale10': ('r3',), 'positions10': ('r2', 'r3'), 'subtitle': ('r1',)}


def hooks_checks():
    H = {k: Hooks(IMG[k], k) for k in ('official', 'on', 'all')}
    blank = bytes(0xb28)
    n = 0
    plan = {  # hook -> extra registers
        'start15': {}, 'position15': {}, 'start10': {}, 'position10': {}, 'icon15': {1: 0x1234}, 'icon10': {1: 0x1234}, 'scale10': {3: 0xd3},
        'positions10': {}, 'text15': {1: TEXT}, 'text10': {1: TEXT}, 'subtitle': {0: 15, 3: CTL + 0x180},
    }
    # the subtitle reads the text table entry's halfword at +2
    for h in H.values():
        h.uc.mem_write(CTL + 0x180, struct.pack('<HH', 0, 0x777))
    film = 64 + 1
    for look in [11, 12, 13, 16, 17, 18, 19, 20, 21, 22, 0, 30, film, 64 + MONO, 64 + FILMS, 90]:
        for s in (0, 1, 2):
            for f in range(8):
                fb = fields_of(look, f) if look in COLOUR else fields_of(11, f)
                for k, extra in list(plan.items()) + [('subtitle10', {0: 10, 3: CTL + 0x180})]:
                    kk = 'subtitle' if k == 'subtitle10' else k
                    a = H['all'].run(kk, look, s, fb, extra)
                    check(a['rec'] == fb and a['other'] == OTHER, 'all %s: the record changed' % k)
                    if look in COLOUR:
                        # what a film with the same setting gives in ALL (its Toning state, through films.c, is not
                        # reachable in the emulator: compare by value instead)
                        hal, white = f & 3, f >> 2 & 1
                        if kk in ('start15', 'position15'):
                            check(a['r0'] == (4 - hal) & 3 and not a['called'], 'all %s look %d field %d: r0 %#x' % (k, look, f, a['r0']))
                        elif kk in ('start10', 'position10'):
                            check(a['r0'] == white and not a['called'], 'all %s look %d field %d: r0 %#x' % (k, look, f, a['r0']))
                        elif kk == 'text15':
                            check(a['text'] == (b'--\0' if not hal else bytes([0x30 + hal, 0, 0])), 'all text15 look %d field %d: %r' % (look, f, a['text']))
                        elif kk == 'text10':
                            check(a['text'][0] == 0, 'all text10: not empty')
                        else:
                            fv = H['all'].run(kk, film, s, fb, extra)
                            if kk == 'icon10':
                                # red or white light: as a film whose colour is the same (both answers seen below)
                                icons = H['all'].icon10_by_colour if hasattr(H['all'], 'icon10_by_colour') else {}
                                icons.setdefault(white, a['r1']); H['all'].icon10_by_colour = icons
                                check(icons[white] == a['r1'], 'icon10: look %d white %d' % (look, white))
                            else:
                                keys = OUT[kk]
                                check({x: a[x] for x in keys} == {x: fv[x] for x in keys}, 'all %s look %d: %r, a film %r' % (k, look, {x: a[x] for x in keys}, {x: fv[x] for x in keys}))
                    else:
                        o = H['on'].run(kk, look, s, fb, extra)
                        keys = OUT[kk] + ('called',)
                        check({x: a[x] for x in keys} == {x: o[x] for x in keys}, 'all %s look %d set %d: %r, ON %r' % (k, look, s, {x: a[x] for x in keys}, {x: o[x] for x in keys}))
                    n += 1
                # the setters
                for pos in range(5):
                    a = H['all'].run('setter15', look, s, fb, {6: pos})
                    if look in COLOUR:
                        want = (f & 4) | pos if pos <= 3 else f
                        check(not a['called'] and field_value(a['rec'], look) == want, 'setter15 look %d f %d pos %d: %r' % (look, f, pos, a['rec']))
                        check(all(field_value(a['rec'], l) == field_value(fb, l) for l in COLOUR if l != look) and a['other'] == OTHER, 'setter15: another look or byte changed')
                    else:
                        o = H['on'].run('setter15', look, s, fb, {6: pos})
                        check(a['rec'] == fb and a['called'] == o['called'] and (bool(a['called']) != (64 <= look < 64 + FILMS)), 'setter15 look %d: %r, ON %r' % (look, a['called'], o['called']))
                for val in range(3):
                    a = H['all'].run('setter10', look, s, fb, {1: val})
                    if look in COLOUR:
                        want = (f & 3) | (val << 2) if val <= 1 else f
                        check(not a['called'] and field_value(a['rec'], look) == want, 'setter10 look %d f %d val %d' % (look, f, val))
                    else:
                        o = H['on'].run('setter10', look, s, fb, {1: val})
                        check(a['rec'] == fb and a['called'] == o['called'] and (bool(a['called']) != (64 <= look < 64 + FILMS)), 'setter10 look %d' % look)
                    n += 1
    # icon10: two different lights
    check(len(H['all'].icon10_by_colour) == 2 and len(set(H['all'].icon10_by_colour.values())) == 2, 'icon10: red and white')
    # no settings record yet (pointer 0): Off, nothing written
    H['all'].uc.mem_write(SETTINGS_PTR, b'\0\0\0\0')
    a = H['all'].run('start15', 11, 0, fields_of(11, 3), {})
    check(a['r0'] == 0, 'no record: start15')
    H['all'].run('setter15', 11, 0, fields_of(11, 3), {6: 2})
    H['all'].uc.mem_write(SETTINGS_PTR, struct.pack('<I', SET_REC))
    print('hooks: %d runs: the colour looks read and write their field (nothing else of the record), the other looks as ON' % n)
    return n


# ------------------------------------------------------------------ 4. Cancel
def cancel_checks():
    uc = machine(IMG['all'])
    uc.mem_write(SETTINGS_PTR, struct.pack('<I', SET_REC))
    stops = []

    def go(at, end, rec_bytes):
        rec = bytearray(0xb28)
        for i, b in enumerate(SET_BYTES):
            rec[b] = rec_bytes[i]
        uc.mem_write(SET_REC, bytes(rec))
        regs = [0x9000 + i for i in range(13)]
        for i in range(13):
            uc.reg_write(R[i], regs[i])
        uc.reg_write(UC_ARM_REG_SP, STACK_TOP); uc.reg_write(UC_ARM_REG_LR, 0x5A5A5A00)
        uc.emu_start(at, end, count=500)
        check(uc.reg_read(UC_ARM_REG_PC) == end and [uc.reg_read(R[i]) for i in range(13)] == regs and uc.reg_read(UC_ARM_REG_SP) == STACK_TOP, 'thunk at %#x: registers' % at)
        rb = bytes(uc.mem_read(SET_REC, 0xb28))
        return [rb[b] for b in SET_BYTES]
    uc.mem_write(KEPT, bytes(4))
    check(go(RESTORE, RESTORE_BODY, [1, 2, 3]) == [1, 2, 3], 'restore without a backup changed the bytes')
    go(BACKUP, BACKUP_BODY, [0x55, 0x66, 0x77])
    check(struct.unpack('<I', bytes(uc.mem_read(KEPT, 4)))[0] == 0x80776655, 'backup word')
    check(go(RESTORE, RESTORE_BODY, [9, 9, 9]) == [0x55, 0x66, 0x77], 'restore')
    check(go(RESTORE, RESTORE_BODY, [8, 8, 8]) == [8, 8, 8], 'a second restore')
    print('Cancel: backup keeps the three bytes, restore puts them back once; registers into the official functions as given')


# ------------------------------------------------------------------ 5. the development step
def expected_on(look, state):
    level, white = 0, 0
    if 64 <= look < 64 + FILMS:
        s = 0 if state >= 7 else state
        if s >= 4:
            level, white = s - 3, 1
        else:
            level = {0: 0, 1: 1, 2: 3, 3: 2}[s]
        if look - 64 == MONO and level:
            white = 1
    style = look - 32 if look >= 64 else look
    return style | (level << 8) | STASH_VALID | (white << 17)


def develop_checks():
    n = 0
    U = {k: machine(IMG[k]) for k in ('all', 'on')}
    ARG = 0x5D040000
    for u in U.values():
        u.mem_write(SETTINGS_PTR, struct.pack('<I', SET_REC))
    for look in LOOKS:
        for f in range(8):
            for taken in (1, 0):
                fb = fields_of(look, f) if look in COLOUR else fields_of(11, f)
                out = {}
                for k, uc in U.items():
                    rec = bytearray(0xb28)
                    for i, b in enumerate(SET_BYTES):
                        rec[b] = fb[i]
                    uc.mem_write(SET_REC, bytes(rec))
                    uc.mem_write(ARG, bytes(0x400)); uc.mem_write(ARG + 0x2ac, bytes([taken]))
                    frame = bytearray(0x800); frame[0x77c] = look; frame[0x786] = f
                    uc.mem_write(REC, bytes(frame))
                    regs = [0x1000 * (i + 1) + look for i in range(13)]; regs[3] = REC; regs[1] = ARG
                    for i in range(13):
                        uc.reg_write(R[i], regs[i])
                    uc.reg_write(UC_ARM_REG_SP, STACK_TOP); uc.reg_write(UC_ARM_REG_LR, 0x5A5A5A5A)
                    flags = (look + f) & 15
                    uc.reg_write(UC_ARM_REG_CPSR, 0x13 | (flags << 28))
                    uc.mem_write(STASH - 8, bytes(0x50))
                    uc.emu_start(DEVELOP, DEVELOP + 4, count=3000)
                    check(uc.reg_read(UC_ARM_REG_PC) == DEVELOP + 4, 'adapter: did not come back')
                    o = [uc.reg_read(R[i]) for i in range(13)]
                    check(o[:2] + o[3:] == regs[:2] + regs[3:] and uc.reg_read(UC_ARM_REG_CPSR) >> 28 == flags, '%s adapter: registers / flags' % k)
                    out[k] = (o[2], struct.unpack('<I', bytes(uc.mem_read(STASH, 4)))[0], bytes(uc.mem_read(STASH - 8, 0x50)))
                if look in COLOUR:
                    want = look | STASH_VALID | (((f & 3) << 8 | ((f >> 2 & 1) << 17)) if taken and f & 3 else 0)
                    check(out['all'][1] == want and out['all'][0] == out['on'][0], 'all adapter: look %d field %d taken %d: %#x, want %#x' % (look, f, taken, out['all'][1], want))
                else:
                    check(out['all'] == out['on'], 'all adapter: look %d as ON' % look)
                n += 1
    print('development step: %d cases: the colour looks\' setting when taken, none in RAW development, the other looks as ON' % n)
    return n


# ------------------------------------------------------------------ 6. the JPEG step
def jpeg_checks():
    img = IMG['all']
    s = branch(EXECUTE, word(img, EXECUTE))
    check(word(img, s) == 0xE92D500F and word(img, s + 4) == 0xE5911008, 'JPEG: the halation stub first')
    ctx = movw(word(img, s + 8)) | (movw(word(img, s + 12)) << 16)
    module = branch(s + 16, word(img, s + 16))
    w = lambda i: word(img, ctx + 4 * i)
    fns, stash, lut, looks, count, scatter = [w(i) for i in range(5)], w(5), w(6), w(7), w(8), w(9)
    check(stash == STASH and count == FILMS + len(COLOUR) and word(img, scatter) == 0x31435348, 'context: stash, count, scatter')
    mp = img[ctx + 60 - BASE:ctx + 124 - BASE]
    check(word(img, ctx + 56) == 0x344C4148, 'context magic')
    check([mp[FILM_STYLE + k] for k in range(FILMS)] == list(range(1, FILMS + 1)) and [mp[l] for l in COLOUR] == list(range(FILMS + 1, FILMS + 1 + len(COLOUR)))
          and sum(1 for x in mp if x) == FILMS + len(COLOUR), 'look map')
    # the ON build's entries are the films' (same tables)
    on = IMG['on']; so = branch(EXECUTE, word(on, EXECUTE)); ctxo = movw(word(on, so + 8)) | (movw(word(on, so + 12)) << 16)
    lo_ = word(on, ctxo + 28)
    check(img[looks - BASE:looks - BASE + 520 * FILMS] == on[lo_ - BASE:lo_ - BASE + 520 * FILMS], 'the films\' entries as ON')
    with tempfile.TemporaryDirectory() as tmp:
        src = os.path.join(tmp, 'plain.mts')
        with open(src, 'w') as f:
            f.write("import { PLAIN_LIGHT } from '%s';\nconsole.log(JSON.stringify({ t: Array.from(PLAIN_LIGHT.table), s: Array.from(PLAIN_LIGHT.strong!) }));\n" % (REPO / 'core/src/fw/aspect/halation'))
        plain = json.loads(subprocess.run(['npx', 'vite-node', src], cwd=REPO, check=True, capture_output=True, text=True).stdout.strip().splitlines()[-1])
    pt, ps = struct.pack('<256H', *plain['t']), struct.pack('<256H', *plain['s'])
    sp = word(img, scatter + 36)
    for j in range(len(COLOUR)):
        e = FILMS + j
        check(img[looks + e * 520 + 8 - BASE:looks + e * 520 + 520 - BASE] == pt, 'entry of look %d: light' % COLOUR[j])
        check(img[looks + e * 520 - BASE:looks + e * 520 + 8 - BASE] == img[looks - BASE:looks + 8 - BASE], 'entry of look %d: gains' % COLOUR[j])
        check(img[sp + e * 512 - BASE:sp + e * 512 + 512 - BASE] == ps, 'entry of look %d: Strong white light' % COLOUR[j])
    # the module on a picture, against the reference
    uc = machine(img)
    heap = {'top': HEAP, 'live': {}}

    def fn(uc_, at, size, _):
        if at not in fns:
            return
        r0 = None
        if at == fns[0]:
            r0 = 0x12345678
        elif at == fns[3]:
            nb = uc_.reg_read(UC_ARM_REG_R0); a = heap['top']; heap['top'] = (a + nb + 63) & ~63; heap['live'][a] = nb; r0 = a
        elif at == fns[4]:
            heap['live'].pop(uc_.reg_read(UC_ARM_REG_R0))
        if r0 is not None:
            uc_.reg_write(UC_ARM_REG_R0, r0)
        uc_.reg_write(UC_ARM_REG_PC, uc_.reg_read(UC_ARM_REG_LR))
    uc.hook_add(UC_HOOK_CODE, fn, begin=min(fns), end=max(fns))
    h, wd = 200, 300
    yy, xx = np.mgrid[0:h, 0:wd]
    rng = np.random.default_rng(1)
    Y = np.clip(30 + 20 * yy / h + 225 * (((xx - 150) ** 2 + (yy - 100) ** 2) < 64) + rng.normal(0, 2, (h, wd)), 0, 255).astype(np.uint8)
    C = np.full((h, wd), 128, np.uint8); C[:, 0::2] = 120; C[:, 1::2] = 140

    def run(st):
        uc.mem_write(PLANES, Y.tobytes()); cp = PLANES + 0x100000; uc.mem_write(cp, C.tobytes())
        uc.mem_write(PICTURE, struct.pack('<B3xIII4H2H4x', 1, PLANES, cp, wd * h, wd, h, wd, h, 0, 0))
        uc.mem_write(CONFIG, bytes(0x100)); uc.mem_write(CONFIG + 0x3C, struct.pack('<I', PICTURE)); uc.mem_write(CONFIG + 0x800, struct.pack('<III', 0, 0, CONFIG))
        uc.mem_write(STASH, struct.pack('<I', st))
        heap['top'], heap['live'] = HEAP, {}
        for i in range(13):
            uc.reg_write(R[i], 0xA0000000 + i)
        uc.reg_write(UC_ARM_REG_R1, CONFIG + 0x800)
        uc.reg_write(UC_ARM_REG_SP, STACK_TOP); uc.reg_write(UC_ARM_REG_LR, STOP)
        uc.emu_start(EXECUTE, EXECUTE + 4, count=0)
        check(uc.reg_read(UC_ARM_REG_PC) == EXECUTE + 4 and not heap['live'], 'JPEG run')
        return (np.frombuffer(bytes(uc.mem_read(PLANES, wd * h)), np.uint8).reshape(h, wd), np.frombuffer(bytes(uc.mem_read(cp, wd * h)), np.uint8).reshape(h, wd))
    cases, got = [], []
    for look in (11, 19, 22):
        for colour in ('red', 'white'):
            for level in (1, 2, 3):
                got.append(run(look | (level << 8) | STASH_VALID | (STASH_WHITE if colour == 'white' else 0)))
                cases.append(dict(w=wd, h=h, level=level, colour=colour, white='scatter', table=base64.b64encode(pt).decode(), strong=base64.b64encode(ps).decode()))
    for look in (13, 16, 20):
        y, c = run(look | (2 << 8) | STASH_VALID)
        check(np.array_equal(y, Y) and np.array_equal(c, C), 'look %d: halation' % look)
    with tempfile.TemporaryDirectory() as tmp:
        for i, c in enumerate(cases):
            c['y'], c['c'] = os.path.join(tmp, 'y%d' % i), os.path.join(tmp, 'c%d' % i)
            c['outY'], c['outC'] = c['y'] + '.o', c['c'] + '.o'
            Y.tofile(c['y']); C.tofile(c['c'])
        with open(os.path.join(tmp, 'cases.json'), 'w') as f:
            json.dump(cases, f)
        subprocess.run(['npx', 'vite-node', str(REPO / 'tools/gr3extras/halation_ref.mts'), os.path.join(tmp, 'cases.json')], check=True, cwd=REPO, stdout=subprocess.DEVNULL)
        for (y, c), case in zip(got, cases):
            ry, rc = np.fromfile(case['outY'], np.uint8).reshape(h, wd), np.fromfile(case['outC'], np.uint8).reshape(h, wd)
            check(np.array_equal(y, ry) and np.array_equal(c, rc), 'JPEG: %s %d differs from the reference' % (case['colour'], case['level']))
            check((y != Y).any(), 'JPEG: no halation')
    print('JPEG step: the context has the films\' entries and one per colour look (Standard\'s light); %d pictures as the reference; none for 13, 16, 20' % len(cases))
    return len(cases)


try:
    rep = dict(release=rel)
    word_checks()
    rep['rows'] = rows_checks()
    rep['hooks'] = hooks_checks()
    cancel_checks()
    rep['develop'] = develop_checks()
    rep['jpeg'] = jpeg_checks()
    print(json.dumps(dict(ok=True, **rep)))
except Fail as e:
    sys.exit('FAIL: %s' % e)
