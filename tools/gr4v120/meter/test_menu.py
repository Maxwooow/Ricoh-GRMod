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
T = dict(name=1060, onOff=1061, style=1062, zones=1063, frm=1064, shown=1065, hexagons=1066, squares=1067, count=1068, ev=1074, all=1082, valued=1083)
MENU, LISTS = 0x020001f0, [0x020001f1 + k for k in range(5)]
ICON_OFF, ICON_ON, TEXT_OFF, TEXT_ON = 329, 330, 2, 1
fails = 0
def check(name, ok, more=''):
    global fails
    print(('PASS ' if ok else 'FAIL ') + name + (' ' + more if not ok else '')); fails += not ok
u32 = lambda a: struct.unpack_from('<I', image, a - BASE)[0]; u16 = lambda a: struct.unpack_from('<H', image, a - BASE)[0]

# the five list records, in a row, at the end of the copied list table; the submenu record; the still menu's line
titles = [T['onOff'], T['style'], T['zones'], T['frm'], T['shown']]
at = [BASE + o for o in range(OFFICIAL - BASE, len(image) - 5 * 0x4c, 4) if all(u32(BASE + o + k * 0x4c) == 0x00010000 and u16(BASE + o + k * 0x4c + 4) == titles[k] for k in range(5))]
assert len(at) == 1, at
lists = [dict(count=u32(at[0] + k * 0x4c + 0x0c), draw=u32(at[0] + k * 0x4c + 0x14), set=u32(at[0] + k * 0x4c + 0x24), cur=u32(at[0] + k * 0x4c + 0x2c)) for k in range(5)]
sub = [BASE + o for o in range(OFFICIAL - BASE, len(image) - 0x64, 4) if u16(BASE + o + 2) == T['name'] and image[o + 6] == 5 and u32(BASE + o + 0x14) == LISTS[0]]
assert len(sub) == 1, sub
sub = sub[0]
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
natives |= targets(u32(sub + 0x3c))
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
check('On/Off rows: the camera\'s Off and On icons and texts', ok)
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
ok = len(hook) >= 1 and factory(MENU) == (0x020000d0, 0x1234) and all(factory(i) == (0x02000094, 0x1234) for i in LISTS)
ok &= all(factory(i) == (i, 0x1234) for i in (MENU - 1, LISTS[-1] + 1, 0x02000081, 0x020000d0, 0, 0xffffffff, 0x020001d2))
check('controller factory: the submenu controller for the line, the list controller for its five lists, every other id as it was', ok)
print('ALL PASS' if not fails else f'{fails} FAILED')
sys.exit(1 if fails else 0)
