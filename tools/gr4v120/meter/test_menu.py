# SPDX-License-Identifier: GPL-2.0-only
"""The zone metering display's camera menu (core/src/fw/gr4v120/aspect/metermenu.ts) run in a built firmware (unicorn).

    test_menu.py BUILT_RTOS.bin OFFICIAL_RTOS_LENGTH

The records are found in the image by their text numbers; every function of the lists (count, draw, set, is current), the
submenu's value line, the still menu's line and the controller factory's addition are run, the camera's functions they
call answered here (found as the branches that leave the appended code)."""
import struct, sys
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE
from unicorn.arm_const import *

BASE = 0x53000000
image = open(sys.argv[1], 'rb').read(); OFFICIAL = BASE + int(sys.argv[2], 0)
T = dict(name=1060, onOff=1061, style=1062, zones=1063, frm=1064, shown=1065, hexagons=1066, squares=1067, count=1068, ev=1074, all=1082, valued=1083, shoot=1084, take=1085, burn=1086)
MENU, LISTS = 0x020001f0, [0x020001f1 + k for k in range(5)]
SHOOT_MENU, SHOOT_LISTS = 0x020001f6, [0x020001f7, 0x020001f8]
ICON_OFF, ICON_ON, TEXT_OFF, TEXT_ON = 329, 330, 2, 1
fails = 0
def check(name, ok, more=''):
    global fails
    print(('PASS ' if ok else 'FAIL ') + name + (' ' + more if not ok else '')); fails += not ok
u32 = lambda a: struct.unpack_from('<I', image, a - BASE)[0]; u16 = lambda a: struct.unpack_from('<H', image, a - BASE)[0]

# the seven list records, in a row, at the end of the copied list table; the two submenu records (each addition copies
# the submenu table: the last copy is the one in use); the still menu's lines
titles = [T['onOff'], T['style'], T['zones'], T['frm'], T['shown']]; all_titles = titles + [T['take'], T['burn']]
at = [BASE + o for o in range(OFFICIAL - BASE, len(image) - 7 * 0x4c, 4) if all(u32(BASE + o + k * 0x4c) == 0x00010000 and u16(BASE + o + k * 0x4c + 4) == all_titles[k] for k in range(7))]
assert len(at) == 1, at
lists = [dict(count=u32(at[0] + k * 0x4c + 0x0c), draw=u32(at[0] + k * 0x4c + 0x14), set=u32(at[0] + k * 0x4c + 0x24), cur=u32(at[0] + k * 0x4c + 0x2c)) for k in range(7)]
sub = [BASE + o for o in range(OFFICIAL - BASE, len(image) - 0x64, 4) if u16(BASE + o + 2) == T['name'] and image[o + 6] == 5 and u32(BASE + o + 0x14) == LISTS[0]]
assert len(sub) == 2 and sub[1] - sub[0] > 0x64, sub
sub = sub[-1]
sub2 = [BASE + o for o in range(OFFICIAL - BASE, len(image) - 0x64, 4) if u16(BASE + o + 2) == T['shoot'] and image[o + 6] == 2 and u32(BASE + o + 0x14) == SHOOT_LISTS[0]]
assert len(sub2) == 1 and sub2[0] == sub + 0x64, sub2
sub2 = sub2[0]
# the still menu's line: its draw function (push {r4, lr}; mov r4, r1; movw r2, the setting bytes) is in each copy of the menu's
# descriptor (one per model) as often as the line's controller id
tops = [BASE + o for o in range(OFFICIAL - BASE, len(image) - 12, 4) if u32(BASE + o) == 0xe92d4010 and u32(BASE + o + 4) == 0xe1a04001 and u32(BASE + o + 8) & 0xfff0f000 == 0xe3002000
        and u32(BASE + o + 12) & 0xfff0f000 == 0xe3402000 and u32(BASE + o + 16) == 0xe5d23000 and u32(BASE + o + 20) == 0xe3130001]
in_menus = (sum(1 for o in range(OFFICIAL - BASE, len(image) - 4, 4) if u32(BASE + o) == MENU), sum(1 for o in range(OFFICIAL - BASE, len(image) - 4, 4) if tops and u32(BASE + o) == tops[0]))

mu = Uc(UC_ARCH_ARM, UC_MODE_ARM)
mu.mem_map(BASE, 0x1800000); mu.mem_write(BASE, image)
mu.mem_map(0x55000000, 0x1000000); mu.mem_map(0x58000000, 0x100000); mu.mem_map(0x5f000000, 0x100000); mu.mem_map(0x10000, 0x1000)
STOP, ITEM, ICONVIEW = 0x10000, 0x58000000, 0x58001000
mu.mem_write(ITEM + 0xf0, struct.pack('<I', ICONVIEW))
calls = []
def native(uc, address, size, user):
    calls.append((address, uc.reg_read(UC_ARM_REG_R0), uc.reg_read(UC_ARM_REG_R1), uc.reg_read(UC_ARM_REG_R2)))
def run(pc, r0=0, r1=0, r2=0, until=STOP, count=4000):
    calls.clear()
    regs = [r0, r1, r2, 0x333, 0x444, 0x555, 0x666, 0x777, 0x888, 0x999, 0xaaa, 0xbbb, 0xccc, 0x5f080000, STOP]
    for reg, v in zip([UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3, UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6, UC_ARM_REG_R7, UC_ARM_REG_R8, UC_ARM_REG_R9, UC_ARM_REG_R10, UC_ARM_REG_R11, UC_ARM_REG_R12, UC_ARM_REG_SP, UC_ARM_REG_LR], regs): mu.reg_write(reg, v)
    mu.emu_start(pc, until, count=count)
    ok = [mu.reg_read(r) for r in (UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6, UC_ARM_REG_R7, UC_ARM_REG_R8, UC_ARM_REG_R9, UC_ARM_REG_R10, UC_ARM_REG_R11, UC_ARM_REG_SP)] == regs[4:12] + [regs[13]]
    assert mu.reg_read(UC_ARM_REG_PC) == until and ok, hex(mu.reg_read(UC_ARM_REG_PC))
    return mu.reg_read(UC_ARM_REG_R0)
# the camera's functions: every branch of the added functions that leaves the appended code gets `bx lr` and is noted
def targets(start):
    out = set(); a = start
    for _ in range(64):
        w = u32(a)
        if w >> 24 in (0xea, 0xeb, 0x0a, 0x1a, 0x8a, 0x9a):
            t = a + 8 + (((w & 0xffffff) ^ 0x800000) - 0x800000) * 4
            if t < OFFICIAL and w >> 24 in (0xea, 0xeb): out.add(t)
            if w >> 24 == 0xea: break
        if w in (0xe12fff1e,) or (w & 0xffff8000) == 0xe8bd8000: break
        a += 4
    return out
natives = set()
for l in lists:
    for f in l.values(): natives |= targets(f)
natives |= targets(u32(sub + 0x3c)) | targets(u32(sub2 + 0x3c)) | targets(u32(sub2 + 0x44))
# the second still-menu line: push {r4, lr}; mov r4, r1; mov r0, r4; bl (hide the values); mov r0, r4; movw r1, the text
movw = lambda rd, v: 0xe3000000 | rd << 12 | (v & 0xfff) | (v & 0xf000) << 4
tops2 = [BASE + o for o in range(OFFICIAL - BASE, len(image) - 24, 4) if u32(BASE + o) == 0xe92d4010 and u32(BASE + o + 4) == 0xe1a04001 and u32(BASE + o + 8) == 0xe1a00004 and u32(BASE + o + 12) >> 24 == 0xeb and u32(BASE + o + 20) == movw(1, T['shoot'])]
for t in tops2: natives |= targets(t)
in_menus2 = (sum(1 for o in range(OFFICIAL - BASE, len(image) - 4, 4) if u32(BASE + o) == SHOOT_MENU), sum(1 for o in range(OFFICIAL - BASE, len(image) - 4, 4) if tops2 and u32(BASE + o) == tops2[0]))
for t in tops: natives |= targets(t)
for a in natives:
    mu.mem_write(a, struct.pack('<I', 0xe12fff1e)); mu.hook_add(UC_HOOK_CODE, native, begin=a, end=a)
SET = None
for a in range(lists[0]['set'], lists[0]['set'] + 0x30, 4):                          # movw r2 / movt r2: the setting bytes
    w0, w1 = u32(a), u32(a + 4)
    if w0 & 0xfff0f000 == 0xe3002000 and w1 & 0xfff0f000 == 0xe3402000: SET = ((w0 >> 4) & 0xf000 | w0 & 0xfff) | ((w1 >> 4) & 0xf000 | w1 & 0xfff) << 16
check('the setting bytes are 0x78A and 0x78B of the user settings', SET is not None and SET & 0xfff == (0x2ac + 0x78a) & 0xfff and SET >> 12 == 0x55083, hex(SET or 0))
byte = lambda k=0: mu.mem_read(SET + k, 1)[0]
def put(a, b=0): mu.mem_write(SET, bytes([a, b]))

# the lists
want = [  # name, values, (mask of byte 0 or None, stored values), other bits kept
    ('On/Off', 2, lambda v: (0, 1)[v], 0x01), ('Style', 2, lambda v: (0, 0x40)[v], 0x40), ('Number of Zones', 3, lambda v: v << 1, 0x06), ('Show Values From', 8, None, 0), ('Zones Shown', 2, lambda v: (0, 8)[v], 0x08)]
for k, (name, n, stored, mask) in enumerate(want):
    l = lists[k]; ok = run(l['count']) == n
    for start in ((0, 0), (0xff, 0xff), (0x5a, 0x02)):
        for v in range(n):
            put(*start); run(l['set'], 0, v)
            if stored: ok &= byte() == (start[0] & ~mask & 0xff) | stored(v) and byte(1) == start[1]
            else: ok &= byte() == start[0] and byte(1) == v ^ 3
            ok &= [run(l['cur'], 0, x) for x in range(n)] == [int(x == v) for x in range(n)]
        put(*start); run(l['set'], 0, n); ok &= (byte(), byte(1)) == start                       # a value the list does not have: nothing
    check(f'list {name}: {n} values; each is stored in its bits and nothing else changes; exactly the stored one is current', ok)
put(6, 0); ok = [run(lists[2]['cur'], 0, x) for x in range(3)] == [1, 0, 0]
put(0, 0xfb); ok &= [run(lists[3]['cur'], 0, x) for x in range(8)] == [int(x == 0) for x in range(8)]
put(0, 0); ok &= [run(lists[3]['cur'], 0, x) for x in range(8)] == [int(x == 3) for x in range(8)]
check('bytes as every camera has them (0): Off, hexagons, 14 zones, values from 1 EV, all zones; zones value 3 reads as the first; only bits 0..2 of the second byte count', ok)
def drawn(k, v, first=0):
    put(first, 0); run(lists[k]['draw'], 0, ITEM, v)
    return [(c[1], c[2], c[3]) for c in calls]
ok = drawn(0, 0) == [(ITEM, ICON_OFF, TEXT_OFF)] and drawn(0, 1) == [(ITEM, ICON_ON, TEXT_ON)] and drawn(0, 2) == []
for k in (5, 6): ok &= drawn(k, 0) == [(ITEM, ICON_OFF, TEXT_OFF)] and drawn(k, 1) == [(ITEM, ICON_ON, TEXT_ON)] and drawn(k, 2) == []
check('On/Off rows (the display, Take Picture, Imprint on Picture): the camera\'s Off and On icons and texts', ok)
# the two lists of the second line: Take Picture is On with bit 5 clear; Imprint on Picture is bit 4
for k, name, mask, stored in ((5, 'Take Picture', 0x20, lambda v: (0x20, 0)[v]), (6, 'Imprint on Picture', 0x10, lambda v: (0, 0x10)[v])):
    l = lists[k]; ok = run(l['count']) == 2
    for start in ((0, 0), (0xff, 0xff), (0x5a, 0x02)):
        for v in range(2):
            put(*start); run(l['set'], 0, v); ok &= byte() == (start[0] & ~mask & 0xff) | stored(v) and byte(1) == start[1]
            ok &= [run(l['cur'], 0, x) for x in range(2)] == [int(x == v) for x in range(2)]
        put(*start); run(l['set'], 0, 2); ok &= (byte(), byte(1)) == start
    check(f'list {name}: Off / On in its bit, nothing else changes', ok)
put(0, 0); ok = [run(lists[5]['cur'], 0, x) for x in range(2)] == [0, 1] and [run(lists[6]['cur'], 0, x) for x in range(2)] == [1, 0]
check('bytes as every camera has them (0): a picture is taken, nothing is imprinted', ok)
def text_rows(k, n, base, first=0):
    good = True
    for v in range(n):
        d = drawn(k, v, first); good &= len(d) == 2 and d[0][0] == ITEM and d[0][2] == base + v and d[1][:2] == (ICONVIEW, 0)
    return good and drawn(k, n, first) == []
ok = text_rows(1, 2, T['hexagons']) and text_rows(2, 3, T['count']) and text_rows(2, 3, T['count'] + 3, 0x40) and text_rows(3, 8, T['ev']) and text_rows(4, 2, T['all'])
check('the other lists\' rows: text alone (the row set, its icon hidden): Hexagons / Squares; 14 / 33 / 67 or, with squares, 15 / 35 / 77; 0 .. 2.3 EV; All / Only With a Value', ok)

# the submenu
ok = [u16(sub + 8 + 2 * k) for k in range(6)] == titles + [0] and [u32(sub + 0x14 + 4 * k) for k in range(5)] == LISTS and [u32(sub + 0x28 + 4 * k) for k in range(5)] == [540] * 5
ok &= [u32(sub + 0x3c + 4 * k) for k in range(1, 10)] == [0] * 9 and u32(sub) >> 16 == T['name']
put(0); run(u32(sub + 0x3c), 0, ITEM); off = [(c[1], c[2]) for c in calls]; put(0x41); run(u32(sub + 0x3c), 0, ITEM); on = [(c[1], c[2]) for c in calls]
check('submenu: five lines with their texts and lists, the first shows the icon of Off or On, the others no value', ok and off == [(ITEM, ICON_OFF)] and on == [(ITEM, ICON_ON)])
# the second submenu
ok = [u16(sub2 + 8 + 2 * k) for k in range(3)] == [T['take'], T['burn'], 0] and [u32(sub2 + 0x14 + 4 * k) for k in range(2)] == SHOOT_LISTS and [u32(sub2 + 0x28 + 4 * k) for k in range(2)] == [540] * 2
ok &= u32(sub2 + 0x40) == 0 and u32(sub2 + 0x48) == 0
def line(fn, first):
    put(first); run(fn, 0, ITEM); return [(c[1], c[2]) for c in calls]
ok &= line(u32(sub2 + 0x3c), 0) == [(ITEM, ICON_ON)] and line(u32(sub2 + 0x3c), 0x20) == [(ITEM, ICON_OFF)] and line(u32(sub2 + 0x3c), 0xdf) == [(ITEM, ICON_ON)]
ok &= line(u32(sub2 + 0x44), 0) == [(ITEM, ICON_OFF)] and line(u32(sub2 + 0x44), 0x10) == [(ITEM, ICON_ON)] and line(u32(sub2 + 0x44), 0xef) == [(ITEM, ICON_OFF)]
check('second submenu: Take Picture (On unless bit 5) and Imprint on Picture (bit 4), each with the icon of its value', ok)
ok = len(tops2) == 1 and in_menus2[0] == in_menus2[1] and in_menus2[0] == in_menus[0]
for t in tops2:
    run(t, 0, ITEM); ok &= [(c[1], c[2]) for c in calls] == [(ITEM, ITEM), (ITEM, T['shoot'])]      # hide the values (r1 is still the line), then the title
# the two lines follow each other in every menu descriptor
ids = [o for o in range(OFFICIAL - BASE, len(image) - 8, 4) if u32(BASE + o) == MENU]
ok &= all(u32(BASE + o + 4) == SHOOT_MENU for o in ids)
check(f'second still menu line (in {in_menus2[0]} menu descriptor(s), right after the first): every value view hidden, then the name', ok, str(in_menus2))
# the still menu's line (one per descriptor copy)
ok = len(tops) == 1 and in_menus[0] == in_menus[1] and in_menus[0] in (1, 3)
for t in tops:
    put(0); run(t, 0, ITEM); a = [(c[1], c[2]) for c in calls]; put(1); run(t, 0, ITEM); b = [(c[1], c[2]) for c in calls]
    ok &= a == [(ITEM, ICON_OFF), (ITEM, T['name'])] and b == [(ITEM, ICON_ON), (ITEM, T['name'])]
check(f'still menu line (in {in_menus[0]} menu descriptor(s)): Off or On, and the name', ok, str(in_menus))
# the controller factory's addition: the submenu controller for the line, the list controller for the five lists
hook = [BASE + o for o in range(OFFICIAL - BASE, len(image) - 12, 4) if u32(BASE + o) == 0xe300c000 | (MENU & 0xfff) | ((MENU & 0xf000) << 4) and u32(BASE + o + 4) == 0xe340c000 | ((MENU >> 16) & 0xfff) | (((MENU >> 16) & 0xf000) << 4) and u32(BASE + o + 8) == 0xe151000c]
def factory(i):
    for reg, v in ((UC_ARM_REG_R1, i), (UC_ARM_REG_R0, 0x1234), (UC_ARM_REG_SP, 0x5f080000)): mu.reg_write(reg, v)
    pc = hook[-1]
    for _ in range(40):
        mu.emu_start(pc, 0, count=1); pc = mu.reg_read(UC_ARM_REG_PC)
        if not hook[-1] <= pc < hook[-1] + 0x40: break
    return mu.reg_read(UC_ARM_REG_R1), mu.reg_read(UC_ARM_REG_R0)
ok = len(hook) >= 1 and factory(MENU) == (0x020000d0, 0x1234) and factory(SHOOT_MENU) == (0x020000d0, 0x1234) and all(factory(i) == (0x02000094, 0x1234) for i in LISTS + SHOOT_LISTS)
ok &= all(factory(i) == (i, 0x1234) for i in (MENU - 1, SHOOT_LISTS[-1] + 1, 0x02000081, 0x020000d0, 0, 0xffffffff, 0x020001d2, 0x020002f6))
check('controller factory: the submenu controller for the two lines, the list controller for their seven lists, every other id as it was', ok)

# --- the Fn function 0x2F (installFnToggle, lamp.ts)
FN, ICON = 0x2f, 741
def find(*words):
    return [BASE + o for o in range(OFFICIAL - BASE, len(image) - 4 * len(words), 4) if all(w is None or u32(BASE + o + 4 * k) == w for k, w in enumerate(words))]
def leave(pc, regs, steps=400):
    """Run added code from pc until it goes back to the camera's code (or returns to STOP): -> (where, registers by name)."""
    names = dict(r0=UC_ARM_REG_R0, r1=UC_ARM_REG_R1, r2=UC_ARM_REG_R2, r3=UC_ARM_REG_R3, r6=UC_ARM_REG_R6, sl=UC_ARM_REG_R10, fp=UC_ARM_REG_R11, sp=UC_ARM_REG_SP, lr=UC_ARM_REG_LR)
    for k, v in dict(sp=0x5f080000, lr=STOP, **regs).items(): mu.reg_write(names[k], v)
    for _ in range(steps):
        mu.emu_start(pc, 0, count=1); pc = mu.reg_read(UC_ARM_REG_PC)
        if pc < OFFICIAL: break
    return pc, {k: mu.reg_read(v) for k, v in names.items()}, mu.reg_read(UC_ARM_REG_CPSR) >> 28
name = find(0xe3510000 | FN, 0x03000000 | movw(0, T['name']) & 0x00ffffff, 0x012fff1e)
ok = len(name) == 1
if ok:
    where, r, _ = leave(name[0], dict(r1=FN, r0=0x77)); ok &= where == STOP and r['r0'] == T['name']
    where, r, _ = leave(name[0], dict(r1=5, r0=0x77)); ok &= where != STOP and r['r0'] == 0x77 and r['r1'] == 5
    entry = [BASE + o for o in range(0, OFFICIAL - BASE, 4) if image[o + 3] == 0xea and BASE + o + 8 + (((u32(BASE + o) & 0xffffff) ^ 0x800000) - 0x800000) * 4 == name[0]]
    ok &= len(entry) == 1 and where in (entry[0] + 4,)
check('Fn function name: 0x2F is "Zone Metering Display"; any other number goes on to the camera\'s lookup (or the earlier addition\'s), nothing changed', ok)
icon = find(0xe3510000 | FN, None, 0xe3520000, 0x13a00000, 0x03000000 | movw(0, ICON) & 0x00ffffff, 0xe12fff1e)
ok = len(icon) == 1
if ok:
    ok &= leave(icon[0], dict(r1=FN, r2=0, r0=9))[:2][1]['r0'] == ICON and leave(icon[0], dict(r1=FN, r2=1, r0=9))[1]['r0'] == 0
    where, r, _ = leave(icon[0], dict(r1=0x29, r2=0, r0=9)); ok &= where != STOP or r['r0'] != ICON
check('Fn function icon: 0x2F is the new icon (none for the second variant); another number is not', ok)
toggle = find(None, None, 0xe5d23000, 0xe2233001, 0xe5c23000, 0xe12fff1e)
put(0x44); ok = len(toggle) == 1 and leave(toggle[0], {})[0] == STOP and byte() == 0x45 and leave(toggle[0], {})[0] == STOP and byte() == 0x44
check('the switch-over: bit 0 of the first setting byte, nothing else', ok)
# the lists: the camera's Fn list (39 functions) and the Movie button's two, each with 0x2F last (after Constant Light's 0x29 when it is built)
official = bytes([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1d, 0x2d, 0x2c, 0x1e, 0x1f, 0x20, 0x21, 0x22, 0x2b, 0x23, 0x24])
movie = bytes([0, 1, 2, 3, 4, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1d, 0x2d, 0x2c, 0x1e, 0x1f, 0x20, 0x22, 0x2b, 0x23, 0x24])
added = image[OFFICIAL - BASE:]
ok = all(added.count(l + bytes([FN, 0])) + added.count(l + bytes([0x29, FN, 0])) == 1 for l in (official, movie, movie + bytes([0x25, 0x26])))
check('the Fn buttons\' list and the Movie button\'s two: each once with 0x2F last', ok)
# the buttons' switch: a press that will be carried out switches over; a release, or a question (the key guide, the timers), does not
press = find(0xe3520000 | FN, None, 0xe3560000)
ok = len(press) == 1
if ok:
    st = press[0]; posters = []
    for a in range(st, st + 0x80, 4):
        w0, w1, w3 = u32(a), u32(a + 4), u32(a + 12)
        if w0 & 0xfff0f000 == 0xe3001000 and w1 & 0xfff0f000 == 0xe3401000:
            imm = lambda w: (w >> 4) & 0xf000 | w & 0xfff
            posters.append((imm(w0) | imm(w1) << 16, imm(w3)))
    ok &= len(posters) == 3
    F1, F2, F3 = 0x58010000, 0x58020000, 0x58030000
    def pressed(fn, released, ret):
        for a, v in ((F1 - 0xc, F2), (F2 - 0xc, F3), (F3 - 0xc, 0x58040000), (0x58040000 - 4, ret)): mu.mem_write(a, struct.pack('<I', v))
        put(0x40); where, r, flags = leave(st, dict(r2=fn, r6=released, fp=F1 + 0), 200) if False else leave(st, dict(r2=fn, r6=released, fp=F1))
        return where, byte() == 0x41, r, flags
    mu.mem_write(F1 - 0xc, struct.pack('<I', F2))
    ends = set()
    for start, length in posters:
        for ret in (start, start + length - 4):
            where, switched, r, _ = pressed(FN, 0, ret); ok &= switched; ends.add(where)
        for ret in (start - 4, start + length):
            where, switched, r, _ = pressed(FN, 0, ret); ok &= not switched or any(s2 <= ret < s2 + l2 for s2, l2 in posters); ends.add(where)
        where, switched, r, _ = pressed(FN, 1, start); ok &= not switched; ends.add(where)
    ok &= len(ends) == 1 and u32(list(ends)[0]) == 0xe3560000                       # the switch's common end: cmp r6, #0
    where, switched, r, flags = pressed(5, 0, posters[0][0]); ok &= not switched and r['r2'] == 5 and where not in ends
    where2, switched, r, flags = pressed(0x2e, 0, posters[0][0]); ok &= not switched
check('the buttons\' function switch: 0x2F switches over at a press that is carried out (the caller chain returns into one of the three functions that post), not at a release, not for a question; then the switch\'s end; other functions go on as before', ok)
mv = find(0xe35a0000 | FN, None, None, None)
mv = [a for a in mv if u32(a + 8) >> 24 == 0xeb]
ok = len(mv) == 1
if ok:
    put(0); where, r, _ = leave(mv[0], dict(sl=FN)); ok &= byte() == 1 and u32(where) == 0xe51b2030              # the Movie switch's end: ldr r2, [fp, #-0x30]
    put(0); where3, r, _ = leave(mv[0], dict(sl=7)); ok &= byte() == 0 and where3 != where
held = find(0xe3500000 | FN, None)
held = [a for a in held if u32(a + 4) >> 24 == 0x0a]
ok &= len(held) == 1
if ok:
    put(0); w1, r, _ = leave(held[0], dict(r0=FN)); ok &= byte() == 0 and u32(w1) == 0xe51b2030
    w2, r, _ = leave(held[0], dict(r0=7)); ok &= w2 != w1 and r['r0'] == 7
check('the Movie button: pressed or held it switches over, then the switch\'s end; the end of a hold does nothing; other functions go on as before', ok)

# --- the ADJ lever function (installAdjOnOff, lamp.ts): the last record of the copied function table
RECORD = 0x5c
aset = find(0xe3510001, 0x812fff1e, None, None, 0xe5d23000, 0xe3c33001, 0xe1833001, 0xe5c23000, 0xe12fff1e)     # cmp r1,#1; bxhi lr; the byte; bic; orr r3,r3,r1; strb; bx lr
ok = len(aset) == 1
recs = [BASE + o for o in range(OFFICIAL - BASE, len(image) - RECORD, 4) if ok and u32(BASE + o + 0x28) == aset[0] and u32(BASE + o + 0x2c) == 0] if ok else []
ok &= len(recs) == 1
if ok:
    rec = recs[0]; end = [BASE + o for o in range(0, OFFICIAL - BASE, 4) if u32(BASE + o) == rec + RECORD]
    adraw, acur, acount = u32(rec + 0x18), u32(rec + 0x20), u32(rec + 0x30)
    steps = [len(end) == 1 and u32(rec + 0x3c) == 0 and all(u32(rec + o) == 0 for o in (0x1c, 0x24, 0x2c, 0x34)) and all(a >= OFFICIAL for a in (adraw, acur, acount))]
    # which function it is: the name lookup's case with this text for the ADJ lever (cmp r1, #fn; movweq r0, #text; bxeq lr)
    names = [a for fn in range(0x15, 0x18) for a in find(0xe3510000 | fn, 0x03000000 | movw(0, T['name']) & 0x00ffffff, 0x012fff1e)]
    steps.append(len(names) == 1)
    AFN = u32(names[0]) & 0xff if names else 0
    table = rec - AFN * RECORD
    # the camera's 21 records are the copy's first 21 (the camera's own table is the one place before the added data with the same bytes)
    first = image[table - BASE:table - BASE + 21 * RECORD]
    steps.append(image.count(first, 0, OFFICIAL - BASE) == 1)
    good = run(acount) == 2
    for start in (0, 0xff, 0x5a):
        for v in range(2):
            put(start, 0x33); run(aset[0], 0, v); good &= byte() == (start & 0xfe) | v and byte(1) == 0x33 and [run(acur, 0, x) for x in range(3)] == [int(x == v) for x in range(3)]
        put(start, 0x33); run(aset[0], 0, 2); good &= byte() == start
    steps.append(good)
    where, r, _ = leave(names[0], dict(r1=AFN, r0=0x77)); good = where == STOP and r['r0'] == T['name']
    where, r, _ = leave(names[0], dict(r1=3, r0=0x77)); good &= where != STOP and r['r0'] == 0x77
    aicon = find(0xe3510000 | AFN, None, 0xe3520000, 0x13a00000, 0x03000000 | movw(0, ICON) & 0x00ffffff, 0xe12fff1e)
    good &= len(aicon) == 1 and leave(aicon[0], dict(r1=AFN, r2=0, r0=9))[1]['r0'] == ICON and leave(aicon[0], dict(r1=AFN, r2=1, r0=9))[1]['r0'] == 0
    steps.append(good)
    # ADJ Mode Setting's list (loaded by a MOVW / MOVT of r4 and `add r6, r4, #length`): the earlier functions, this one last
    imm = lambda w: (w >> 4) & 0xf000 | w & 0xfff
    lists_at = []
    for o in range(0, OFFICIAL - BASE, 4):
        w0 = u32(BASE + o)
        if w0 & 0xfffff000 == 0xe2846000 and 20 <= w0 & 0xff <= 26:
            for back in range(4, 0x40, 4):
                lo_ = u32(BASE + o - back)
                if lo_ & 0xfff0f000 == 0xe3004000:
                    hi_ = [u32(BASE + o - b2) for b2 in range(4, 0x40, 4) if u32(BASE + o - b2) & 0xfff0f000 == 0xe3404000]
                    if hi_: lists_at.append((imm(lo_) | imm(hi_[0]) << 16, w0 & 0xff))
                    break
    mine = [(a, n) for a, n in lists_at if a >= OFFICIAL and image[a - BASE + n - 1] == AFN]
    offered = list(image[mine[0][0] - BASE:mine[0][0] - BASE + mine[0][1]]) if mine else []
    steps.append(len(mine) == 1 and offered[-1] == AFN and len(set(offered)) == len(offered) and max(offered[:-1]) < AFN and offered[:6] == [0, 1, 2, 3, 4, 5])
    check(f'ADJ lever function {AFN:#x}: the last record of the copied table (the camera\'s 21 unchanged), Off / On of bit 0 alone, its name and icon, last in ADJ Mode Setting\'s list', all(steps), str(steps) + str([(hex(a), n) for a, n in lists_at]))
else: check('ADJ lever function: found', False, str((aset, recs)))
print('ALL PASS' if not fails else f'{fails} FAILED')
sys.exit(1 if fails else 0)
