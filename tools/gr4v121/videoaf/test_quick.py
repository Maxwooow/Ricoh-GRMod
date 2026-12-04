# SPDX-License-Identifier: GPL-2.0-only
"""The movie AF build (install.ts) in the emulator; real camera code wherever the hooks touch it (see cam.py).

usage: test_quick.py OFFICIAL_RTOS.bin PATCHED_RTOS.bin   (the RTOS section of the official firmware, and of a build with videoAf)"""
import json, os, random, struct, sys
from pathlib import Path
from capstone import Cs, CS_ARCH_ARM, CS_MODE_ARM
sys.path.insert(0, str(Path(__file__).resolve().parent))
import read_quick
from layout import layout, with_files
from cam import *  # (version 23: ZAF_FLAG)

official_image = Path(sys.argv[1]).read_bytes(); built = Path(sys.argv[2]).read_bytes()
L = layout(built)
flags, fast, per_unit, fastest = L['flags'], L['fast'], L['perUnit'], L['fastest']
steps_on, direction_on, record_on, standby_on, follow_on = bool(flags & 1), bool(flags & 2), bool(flags & 4), bool(flags & 8) and not flags & 16, bool(flags & 16)
IN_SEARCH = False      # version 36 (vafquick.c IN_SEARCH 0): inside the camera's search the module writes nothing and replaces no vote; the checks of the
                       # count, the limit, the fast step, the turns and "peak passed" (versions 4 .. 35) are kept below under this switch, not run
passed = [0]
failed = []
def check(name, ok):
    print(('PASS ' if ok else 'FAIL ') + name)
    if not ok:
        if not os.environ.get('VAFQUICK_ALL'): sys.exit(1)      # (VAFQUICK_ALL=1: go on, list every failure at the end)
        failed.append(name); return
    passed[0] += 1
built_word = lambda a: struct.unpack_from('<I', built, a - BASE)[0]
check('the build gives the module no file service: context word 7 is a stub `mov r0, #0; bx lr` (the tests below put the camera\'s back to read the record)',
      built_word(L['ctx'] + 28) == L['noFiles'] and [built_word(L['noFiles']), built_word(L['noFiles'] + 4)] == [0xe3a00000, 0xe12fff1e])
image = with_files(built, L)
word = lambda a: struct.unpack_from('<I', image, a - BASE)[0]
target = lambda a: a + 8 + ((word(a) & 0xffffff ^ 0x800000) - 0x800000) * 4
md = Cs(CS_ARCH_ARM, CS_MODE_ARM)
text = lambda a, n: [f'{i.mnemonic} {i.op_str}'.strip() for i in md.disasm(image[a - BASE:a - BASE + 4 * n], a)]
FAKE_STATE = HEAP + 0x8000                # a stand-in for the module's state where a test needs only its mark field
mark_speed = lambda units: (0x8000 | min(per_unit * units, fastest)) if (fast and min(per_unit * units, fastest) > 120) else 120

# ---- 1. what is installed
check('hooks: wobbling step call, stop slot, vote call, standby monitor call', target(0x53626a44) == L['wobbleStub'] and word(0x53ee06f8) == L['stopStub'] and target(0x5363003c) == L['voteStub'] and target(0x53627020) == L['monitorStub'])
check('context: magic, state word, flags, twelve natives', [word(L['ctx'] + 4 * i) for i in range(15)] == [0x51414656, 0x5583907c, flags, 0x53909154, 0x5391aaa0, 0x5391d79c, 0x5391d7ac, 0x537d0668, 0x5361f6c8, 0x5360e934, 0x5360a4f0, 0x5360f0f0, 0x53630dfc, LENS_TAKE, LENS_GIVE_BACK])
load = [f"movw r0, #{hex(L['ctx'] & 0xffff)}", f"movt r0, #{hex(L['ctx'] >> 16)}"]
check('vote stub: the official vote, then the module with (ctx, 2, result)', text(L['voteStub'], 9) == ['push {r4, lr}', 'bl #0x5362cb08', 'mov r2, r0'] + load + ['mov r1, #2', 'mov r3, #0', f"bl #{hex(L['code'])}", 'pop {r4, pc}'])
check('monitor stub: the official monitor with its arguments, then the module with (ctx, 3, object, scene flag)', text(L['monitorStub'], 11) == ['push {r4, r5, r6, lr}', 'mov r4, r0', 'mov r5, r3', 'bl #0x536228ac'] + load + ['mov r1, #3', 'mov r2, r4', 'mov r3, r5', f"bl #{hex(L['code'])}", 'pop {r4, r5, r6, pc}'])
if fast:
    check('fast hooks: the speed word is a call of the speed stub, the recording test a branch to the lens stub', word(0x53630e20) >> 24 == 0xeb and target(0x53630e20) == L['speedStub'] and word(0x539530fc) >> 24 == 0xea and target(0x539530fc) == L['lensStub'])
    stock, done = hex(L['speedStub'] + 72), hex(L['speedStub'] + 76)
    check('speed stub as written', text(L['speedStub'], 21) == ['movw r7, #0x907c', 'movt r7, #0x5583', 'ldr r7, [r7]', 'cmp r7, #0', f'beq #{stock}', 'ldrh r7, [r7, #0x54]', 'cmp r5, r7', f'blo #{stock}', 'cmp r5, #0x1000', f'bhs #{stock}',
          f'mov r7, #{hex(per_unit)}', 'mul r7, r5, r7', f'movw ip, #{hex(fastest)}', 'cmp r7, ip', 'movhi r7, ip', 'cmp r7, r2', 'orrhi r7, r7, #0x8000', f'bhi #{done}', 'mov r7, r2', 'cmp r3, r0', 'bx lr'])
    check('lens stub as written', text(L['lensStub'], 9) == ['tst r3, #0x8000', f"bne #{hex(L['lensStub'] + 20)}", 'tst ip, #1', 'bne #0x53953174', 'b #0x53953104', 'lsl r4, lr, #1', 'lsl ip, r3, #0x11', 'lsr ip, ip, #0x11', 'b #0x5395310c'])
else:
    check('no fast hooks: both words official', word(0x53630e20) == 0xe1a07002 and word(0x539530fc) == 0xe31c0001)
if follow_on:
    check('follow hooks: the branch to the phase reset is a no-op, the decision\'s request is a call of the ask stub', word(KEEP_PHASE) == 0xe1a00000 and word(ASK_CALL) >> 24 == 0xeb and target(ASK_CALL) == L['askStub'])
    check('ask stub: the module with (ctx, 4, object from r5); on 0 the request is left out and 0 returned, else the official request with its own arguments',
          text(L['askStub'], 12) == ['push {r0, r1, r2, r3, r4, lr}'] + load + ['mov r1, #4', 'mov r2, r5', 'mov r3, #0', f"bl #{hex(L['code'])}", 'cmp r0, #0', 'pop {r0, r1, r2, r3, r4, lr}', 'moveq r0, #0', 'bxeq lr', 'b #0x5360a4f0'])
else:
    check('no follow hooks: both words official', word(KEEP_PHASE) == 0x1a000010 and word(ASK_CALL) == 0xebffd4ee)

# ---- 2. the wobbling module's own lens move (real code), official against patched: what it sends to the lens
def lens_move(img, amount, base=3, speed=120, direction=1, last=1, flag22=1, backlash=5, mark=None):
    """mark: None = no module state yet; else the amount the module has named (0xffff: none)"""
    c = Cam(img); c.wobbler(base=base, direction=direction)
    c.w8(W + 0x23, last); c.w8(W + 0x22, flag22); c.w16(W + 0x16, backlash)
    if mark is not None: c.w32(SLOT, FAKE_STATE); c.w16(FAKE_STATE + MARK, mark)
    sent = []
    c.native(LENS_KIND, lambda c: (sent.append(('kind', c.r(1))), 0)[1]); c.native(LENS_590A, lambda c: (sent.append(('590a', c.r(1))), 0)[1])
    c.native(LENS_MOVE, lambda c: (sent.append(('move', c.r(1), c.r(2), c.r(3), c.r32(c.r(13)))), 1)[1])
    c.call(MOVE, W, amount, speed, 1)
    return sent, c.r8(W + 9), c.r8(W + 0x23)
strip = lambda sent: [e if e[0] != 'move' else e[:3] + e[4:] for e in sent]
speed_of = lambda sent: [e[3] for e in sent if e[0] == 'move']
same, expected = True, True
for base in (1, 3, 10):
    for amount in (1, 3, 6, 9, 24, 30, 63, 120, 150, 300, 0xfff, 0x1000, 0x3fff):
        for direction, last, flag22 in ((1, 1, 1), (0, 1, 1), (1, 0, 1), (0, 0, 0), (1, 0, 0)):
            a = lens_move(official_image, amount, base, 120, direction, last, flag22)
            for mark in (None, 0xffff, 24, amount, amount + 1):
                b = lens_move(image, amount, base, 120, direction, last, flag22, mark=mark)
                same &= strip(a[0]) == strip(b[0]) and a[1:] == b[1:] and speed_of(a[0]) == [120]
                named = fast and mark is not None and mark <= amount < 0x1000
                want = mark_speed(amount) if named else 120
                if speed_of(b[0]) != [want]: print('   unexpected', base, amount, mark, [hex(v) for v in speed_of(b[0])], hex(want))
                expected &= speed_of(b[0]) == [want]
check('wobbling lens move, 13 amounts x 3 basic steps x 5 direction cases x 5 states of the module: drive kind, direction, amount (with backlash) and flags as official', same)
check(f'  speed: only an amount the module has named (and below 0x1000) asks {per_unit} x amount, at most {fastest}, marked; with no state, no name or a larger name: 120 as the camera asked' if fast else '  speed: 120 as the camera asked, always', expected)

# ---- 3. the lens control's relative move (real code)
def relative(img, quiet, index, speed, amount=77, direction=1, d4=0):
    c = Cam(img)
    c.w8(LCO + 0x371, quiet); c.w8(LCO + 0x78, index); c.w8(LCO + 0x1ba, 45); c.w8(LCO + 0xd4, d4); c.w16(LCO + 0x1b8, 333)
    c.call(RELATIVE, LCO, direction, amount, speed)
    return dict(speed=c.r16(LCO + 0x1e2), amount=c.r16(LCO + 0x1e4), direction=c.r32(LCO + 0x1dc), motor=c.r8(LCO + 0x1e0), go=c.r8(LCO + 0x1d8), mode=c.r8(LCO + 0xc5))
ORDINARY_MAX, ORDINARY_MIN = [1500, 2000, 2500, 2500], [100, 60, 60, 60]
same = True
for quiet in (0, 1, 3):
    for index in range(4):
        for speed in (0, 10, 60, 120, 121, 500, 2500, 0x7fff):
            for d4 in (0, 1):
                same &= relative(official_image, quiet, index, speed, d4=d4) == relative(image, quiet, index, speed, d4=d4)
check('lens relative move, unmarked speeds (8 speeds x 4 indexes x recording property 0 / 1 / 3 x both modes): everything as official', same)
check('  official while recording: 2500 asked -> 120 with motor setting 30', relative(official_image, 1, 2, 2500) == dict(speed=120, amount=77, direction=1, motor=30, go=1, mode=3))
if fast:
    ok = True
    for quiet in (0, 1):
        for index in range(4):
            for speed in (10, 121, 280, 1000, 2400, 2500):
                r = relative(image, quiet, index, 0x8000 | speed, amount=33, direction=0)
                ok &= r == dict(speed=max(ORDINARY_MIN[index], min(ORDINARY_MAX[index], speed)), amount=33, direction=0, motor=45, go=1, mode=3)
    check('  marked speeds: the ordinary limits by index and the ordinary motor setting 45, recording or not; amount and direction as given', ok)
    check('  marked, other mode (object + 0xD4 set): the official code for that mode, untouched', relative(image, 1, 2, 0x8000 | 999, d4=1) == relative(official_image, 1, 2, 0x8000 | 999, d4=1))

# ---- 4. the whole way of one travel step: wobbling lens move -> lens interface -> command -> lens task's dispatcher -> relative move (all real code)
def chain(img, amount, base=3, quiet=1, index=2, mark=None):
    c = Cam(img); c.wobbler(base=base, direction=1)
    c.w8(LCO + 0x371, quiet); c.w8(LCO + 0x78, index); c.w8(LCO + 0x1ba, 45)
    if mark is not None: c.w32(SLOT, FAKE_STATE); c.w16(FAKE_STATE + MARK, mark)
    c.native(LENS_KIND, lambda c: 0); c.native(LENS_590A, lambda c: 0); c.native(SIGNAL, lambda c: 0)
    c.call(MOVE, W, amount, 120, 1)
    queued = dict(pending=c.r8(LCO + 0xcc), command=c.r16(LCO + 0xd6), direction=c.r32(LCO + 0xd8), amount=c.r32(LCO + 0xdc), speed=c.r32(LCO + 0xe0), lens_amount=c.r16(LENS + 0x18))
    c.call(DISPATCH, LCO)
    return queued, dict(speed=c.r16(LCO + 0x1e2), amount=c.r16(LCO + 0x1e4), direction=c.r32(LCO + 0x1dc), motor=c.r8(LCO + 0x1e0), go=c.r8(LCO + 0x1d8))
q, r = chain(official_image, 60)
check('official, recording, a 60 unit step: command 0x8900 queued with speed 120; the lens task stores 120 units/s, motor setting 30', q == dict(pending=1, command=0x8900, direction=1, amount=60, speed=120, lens_amount=60) and r == dict(speed=120, amount=60, direction=1, motor=30, go=1))
if fast:
    q, r = chain(image, 60, mark=60)
    check(f'patched, the same step named by the module: queued with {min(per_unit * 60, fastest)} marked; the lens task stores {min(per_unit * 60, fastest)} units/s, motor setting 45', q['speed'] == (0x8000 | min(per_unit * 60, fastest)) and r == dict(speed=min(per_unit * 60, fastest, 2500), amount=60, direction=1, motor=45, go=1))
    check('patched, the same step not named (the camera\'s own step, or the return to the peak): 120 units/s, motor setting 30, as official', chain(image, 60, mark=0xffff) == chain(official_image, 60) and chain(image, 60) == chain(official_image, 60))
    q, r = chain(image, 0x3fff, mark=24)
    check('patched, the long sweep of the hold state (0x3fff) even with a name standing: 120 units/s, motor setting 30, as official', r['speed'] == 120 and r['motor'] == 30 and (q, r) == chain(official_image, 0x3fff))
    q, r = chain(image, 120, index=0, mark=120)
    check(f'patched, 120 units named, lens index 0: the ordinary limit of that index applies too ({min(1500, per_unit * 120, fastest)})', r['speed'] == min(1500, per_unit * 120, fastest) and r['motor'] == 45)

# ---- 5. the module around a stand-in for the wobbling step (which here only does what a test tells it to)
def module_cam(base=3, cap=48, direction=1, climb=1):
    c = Cam(image); c.wobbler(base=base, cap=cap, direction=direction, climb=climb)
    c.seen = []; c.act = None          # act: None, 'up' (count + 1), ('set', n), 'send' (a travel step is sent with the count as it is)
    def step(c):
        count = c.s32(W + 0xc78); st = c.r32(SLOT)
        c.seen.append((count, c.r16(W + 0x1e), c.r16(st + MARK) if st else None)); c.events.append(('step', c.r(0), c.r(1)))
        act = c.act
        if act == 'up': c.w32(W + 0xc78, count + 1)
        elif isinstance(act, tuple): c.w32(W + 0xc78, act[1])
        elif act == 'send':
            c.w16(W + 0x1a, min((count + 1) * c.r16(W + 0x10), c.r16(W + 0x1e))); c.w16(W + 0xcb0, c.r16(W + 0xcb0) + 1)
        return 0
    c.position = 777
    c.native(STEP, step); c.native(LENS_POSITION, lambda c: c.position)
    return c
Q = 72                                   # the module's FAST_Q8: 0.28 of the value
def fastc(left, base=3):
    """(count, limit during the step, amount named for the lens's ordinary speed) for a lens travelling the way of a row that leaves `left` for the step"""
    units = min(left * Q >> 8, 200); count = max(units // base - 1, 0); name = (count + 1) * base
    return (count, name, name) if name >= 24 else (count, 48, 0xffff)
QUIET, SMALL = (1, 48, 0xffff), (0, 48, 0xffff)      # two basic steps; the smallest step
OWN = lambda n: (n, 48, 0xffff)
def frames(c, n=1, act=None):
    c.act = act; c.seen = []; c.events = []
    out = [c.call(L['wobbleStub'], O) for _ in range(n)]
    c.act = None
    return list(c.seen)
REL = [20] * 5
TWO = [20, 20, 200, 200, 200]            # two reliable areas only
def feed(c, values, direction=1, rel=REL, act=None, valid=1, running=1):
    """a new phase result, then one frame"""
    c.phase(values, rel, direction=direction, valid=valid, running=running)
    return frames(c, 1, act)[0]
state = lambda c: c.r32(SLOT)
far = lambda k: [400 + k, 410, 390, 405, 395]         # a strong result (median 400 + k for k up to 5, then 405); every k another result
c = module_cam()
c.phase([100, 120, 90, 110, 130], [200] * 5)
seen = frames(c, 6)
check('no reliable area: the wobbling step runs every frame with (object, 1), nothing is written, nothing is named', c.events == [('step', O, 1)] * 6 and seen[1:] == [OWN(0)] * 5 and seen[0][:2] == (0, 48))
check('one allocation below 64 KB, state pointer in the RAM word, no name left standing after the step', len(c.allocs) == 1 and c.allocs[0] < 0x10000 and state(c) == HEAP and c.r16(HEAP + MARK) == 0xffff)
# version 36: inside the camera's search nothing is written but the end-write
c = module_cam()
seen = [feed(c, v) for v in ([200, 220, 190, 210, 230], [201, 220, 190, 210, 230], [510] * 5, [511, 510, 512, 505, 515], [600] * 5, [601, 600, 600, 600, 600], [100, 120, 90, 110, 130], [10, 8, 12, 9, 11])] + frames(c, 20)
check('version 36: rows of strong results (210, 510, 600) and "in focus" inside the camera\'s search, travelling the phase way: nothing written, nothing named, the camera\'s own count and limit in every frame', all(x == OWN(0) for x in seen))
if follow_on:
    def tw_cam():
        c = module_cam(); c.w8(W + 0xe4, 1); c.w8(O + 0x85d1, 1); c.w8(W + 0xb4, 1); return c
    f300 = lambda k: [300 + k, 310 - k, 305, 295 + k, 302]
    c = tw_cam(); seen = [feed(c, f300(k)) for k in range(4)]
    check('version 36, the take-over: the result standing at the first frame is stale; it and three new ones agreeing (far 300, the lens still) make no end-write', c.r8(W + 0xe5) == 5 and c.r8(W + 0xb4) == 1 and seen == [OWN(0)] * 4)
    before = bytes(c.mu.mem_read(W, 0x1000)); a = feed(c, f300(4)); after = bytes(c.mu.mem_read(W, 0x1000))
    check('  a fourth new one: the end-write before the step, W + 0xE5 = 4 and W + 0xB4 = 0 and nothing else (count, limit, name the camera\'s)', [i for i in range(0x1000) if before[i] != after[i]] == [0xb4, 0xe5] and a == OWN(0) and after[0xe5] == 4 and after[0xb4] == 0)
    c = tw_cam(); [feed(c, [30 + k, 28, 32, 31, 29]) for k in range(8)]
    check('  values below 60 (the guard: "in focus" is left to the camera\'s search): no end-write', c.r8(W + 0xe5) == 5 and c.r8(W + 0xb4) == 1)
    c = tw_cam(); [feed(c, f300(k), rel=TWO) for k in range(8)]
    check('  two reliable areas only: no end-write', c.r8(W + 0xe5) == 5)
    c = tw_cam(); c.w8(W + 0xe4, 0); [feed(c, f300(k)) for k in range(8)]
    check('  W + 0xE4 not 1 (the camera\'s init frame): no end-write', c.r8(W + 0xe5) == 5 and c.r8(W + 0xb4) == 1)
    c = tw_cam(); c.w8(O + 0x85d1, 0); c.w8(W + 0xc88, 2); [feed(c, f300(k)) for k in range(6)]; n0 = c.r8(W + 0xe5); c.w8(O + 0x85d1, 1); feed(c, f300(6))
    check(f'  the lens moving with W + 0xC88 = 2: no end-write ({n0}); at its arrival, the end-write ({c.r8(W + 0xe5)})', n0 == 5 and c.r8(W + 0xe5) == 4)
    c = tw_cam(); c.w8(W + 0xe5, 7); c.w8(O + 0x85d1, 0); c.w8(W + 0xc88, 0); [feed(c, f300(k)) for k in range(6)]; n0 = c.r8(W + 0xe5); c.w8(O + 0x85d1, 1); feed(c, f300(6))
    check(f'  state 7 with the return under way: no end-write ({n0}); arrived, the end-write ({c.r8(W + 0xe5)})', n0 == 7 and c.r8(W + 0xe5) == 4)
if steps_on and IN_SEARCH:
    c = module_cam()
    a = feed(c, [200, 220, 190, 210, 230])
    check('one strong result (median 210, five reliable areas), travelling the phase way: not acted on; a quiet step of two basic steps by the value as it is', a == QUIET)
    b = feed(c, [201, 220, 190, 210, 230]); more = frames(c, 2)
    check('a second one agreeing: 0.28 x 210 = 59 units = count 18 (57 units), named for the lens\'s ordinary speed; the same in the frames after it', b == (18, 57, 57) == fastc(210) and more == [(18, 57, 57)] * 2)
    seen = frames(c, 30)
    check('  the row is acted on for 12 frames after its last result; then quiet steps by the value standing until that is 20 frames old; then the camera\'s own count', seen == [(18, 57, 57)] * 10 + [QUIET] * 8 + [OWN(0)] * 12)
    c = module_cam(); feed(c, [200, 220, 190, 210, 230]); b = feed(c, [500, 520, 480, 510, 530])
    check('210, then 510: the step is sized by 1.5 x the earlier value at most (315: 88 units = count 28, 87 units)', b == fastc(315) == (28, 87, 87))
    b = feed(c, [501, 520, 480, 510, 530])
    check('510 once more: now it counts in full (143 units = count 46, 141 units); the limit is 141 for the step and 48 again afterwards', b == (46, 141, 141) == fastc(510) and c.r16(W + 0x1e) == 48)
    c = module_cam(); feed(c, [500, 520, 480, 510, 530]); b = feed(c, [200, 220, 190, 210, 230])
    check('510, then 210: the later, smaller value sizes the step (count 18)', b == fastc(210))
    c = module_cam(); feed(c, [2000, 2100, 1900, 2050, 1950]); b = feed(c, [2001, 2100, 1900, 2050, 1950])
    check('huge values: never more than 200 units (count 65, 198 units)', b == (65, 198, 198) == fastc(2000))
    c = module_cam(); feed(c, [150, 152, 148, 151, 149]); b = feed(c, [151, 152, 148, 151, 149])
    check('a row of 150, the smallest there is (42 units): a fast step; the camera\'s limit is 42 for that step and 48 again afterwards', b == (13, 42, 42) == fastc(150) and c.r16(W + 0x1e) == 48)
    c = module_cam(); feed(c, [150, 152, 148, 151, 149]); c.position -= 6; b = feed(c, [151, 152, 148, 151, 149]); c.position -= 12; d = feed(c, [150, 153, 148, 151, 149]); c.position -= 3; e = feed(c, [151, 153, 148, 151, 149])
    check('  the lens has moved 6 units that way since: 36 units, still a fast step; 18 units: 24 units, the smallest fast step; 21 units: a quiet step', b == (11, 36, 36) and d == (7, 24, 24) and e == QUIET)
    c = module_cam(); feed(c, [140, 142, 138, 141, 139]); b = feed(c, [141, 142, 138, 141, 139])
    check('values of 140 (below 150) are no row: quiet steps of two basic steps, nothing named', b == QUIET)
    c = module_cam(); a = feed(c, [70, 72, 68, 71, 69]); b = feed(c, [50, 52, 48, 51, 49])
    check('median 70 (19 units): a quiet step of two basic steps; median 50 (14 units): the smallest step', a == QUIET and b == SMALL)
    c = module_cam(); feed(c, far(0)); feed(c, far(1)); b = feed(c, [300, 310, 320, 330, 340], rel=TWO)
    check('after a row of 400, a result from two areas only saying 310: it neither counts nor ends the row, and lowers what is left (count 28)', b == fastc(310))
    b2 = feed(c, far(2))
    check('  the next strong result goes on with the row', b2 == fastc(402))
    c = module_cam(); feed(c, far(0)); feed(c, far(1)); b = feed(c, far(2), rel=[200] * 5); b2 = feed(c, far(3), valid=0)
    check('a frame without a reliable area, and one without a phase direction: the row stands (count 36, 111 units)', b == b2 == fastc(400) == (36, 111, 111))
    c = module_cam(); feed(c, far(0)); feed(c, far(1)); b = feed(c, [300, 310, 320, 330, 340], rel=TWO, direction=0); b2 = feed(c, far(2))
    check('two areas for the other direction end the row (the camera\'s own count); one strong result after it is not acted on', b == OWN(0) and b2 == QUIET)
    c = module_cam(); feed(c, far(0)); feed(c, far(1)); b = feed(c, [120, 122, 118, 121, 119])
    check('three areas saying 120 ("near") end the row: a quiet step of two basic steps', b == QUIET)
    c = module_cam(); feed(c, far(0)); feed(c, far(1)); b = feed(c, far(2), running=0); b2 = feed(c, far(3))
    check('the phase module not running ends the row: nothing is written, and the next strong result is the first of a new row', b == OWN(0) and b2 == QUIET)
    c = module_cam(); feed(c, far(0)); frames(c, 31); b = feed(c, far(1))
    check('a strong result 32 frames after the last one starts a new row', b == QUIET)
    c = module_cam(); feed(c, far(0), direction=0); b = feed(c, far(1), direction=0)
    check('travelling against a row that says 400: the camera\'s own count, not named (the vote will turn it)', b == OWN(0))
    c = module_cam(); c.phase(far(0), REL, valid=0)
    check('no phase direction; the step raises its count three times: nothing is written, 0 1 2 seen', frames(c, 3, 'up') == [OWN(0), OWN(1), OWN(2)] and c.s32(W + 0xc78) == 3)
    c.phase([100, 120, 90, 110, 130], TWO)
    check('two reliable areas only: the camera\'s own count (3)', frames(c) == [OWN(3)])
    c.phase([60, 62, 58, 61, 59], REL, direction=0)
    check('three areas, against the travel, value 60 (the focus is just behind): the smallest step instead of the camera\'s own 3', frames(c) == [OWN(0)])
    c.w8(W + 0xe5, 8); feed(c, far(0)); b = feed(c, far(1))
    check('return to the peak (state 8), row or not: the camera\'s own count, not named', b == OWN(3)); c.w8(W + 0xe5, 5)
    c.w16(W + 0x10, 0); b = feed(c, far(2))
    check('basic step 0: nothing is written', b == OWN(3)); c.w16(W + 0x10, 3)
    c = module_cam(direction=0); feed(c, [200, 220, 190, 210, 230], direction=0); b = feed(c, [201, 220, 190, 210, 230], direction=0)
    check('the other way round (direction 0 both): count 18, named', b == (18, 57, 57))
    c = module_cam(base=10); feed(c, far(0)); b = feed(c, far(1))
    check('basic step 10: 111 units become count 10 (110 units), named', b == fastc(401, 10) == (10, 110, 110))
    # the first step of a climb
    c = module_cam(climb=0); feed(c, far(0)); b = feed(c, far(1)); c.w16(W + 0xcb0, 1); d = feed(c, far(2))
    check('a row of 400 on the first step of a climb (module + 0xCB0 == 0, where the camera sets its count anew): nothing written, nothing named; on the next step count 36 (111 units), named', b == OWN(0) and d == (36, 111, 111))
    # a fast step counts as sent only when the camera's step is the amount named
    c = module_cam(); feed(c, far(0)); feed(c, far(1), act=('set', 0)); b = feed(c, far(2))
    check('the step sets the count anew instead of sending the amount named: the fast step is not taken for sent, the next frame names it again', b == (36, 111, 111))
    c = module_cam(); feed(c, far(0))
    def other_amount(c):
        count = c.s32(W + 0xc78); st = c.r32(SLOT); c.seen.append((count, c.r16(W + 0x1e), c.r16(st + MARK))); c.w16(W + 0x1a, 3); c.w16(W + 0xcb0, c.r16(W + 0xcb0) + 1); return 0
    c.native(STEP, other_amount); feed(c, far(1)); b = feed(c, far(2))
    check('a step of another amount (3 units) is sent in that frame: not taken for the fast one either', b == (36, 111, 111))
    # one fast step, then quiet ones
    c = module_cam(); feed(c, [600, 610, 590, 605, 595]); a = feed(c, [601, 610, 590, 605, 595], act='send'); c.position -= 168   # the lens's own position counts down when the lens goes in direction 1
    b = frames(c, 3) + frames(c, 9, 'send')
    check('a row of 600: a 168 unit step is sent fast; in the next 12 frames only quiet steps: two basic steps until 52 units (5/16 of the step) have been added, then the smallest; nothing named',
          a == (55, 168, 168) == fastc(601) and b == [QUIET] * 11 + [SMALL])
    d1 = feed(c, [250, 255, 245, 252, 248]); d2 = feed(c, [251, 255, 245, 252, 248])
    check('  the lens has stopped for 10 frames by then: two new results of 250 are a row again (70 units are left, a second fast step of 69)', d1 == QUIET and d2 == (22, 69, 69) == fastc(251))
    c = module_cam(); feed(c, [600, 610, 590, 605, 595]); feed(c, [601, 610, 590, 605, 595], act='send'); c.position -= 168
    frames(c, 3); e1 = feed(c, [602, 610, 590, 605, 595]); e2 = feed(c, [603, 610, 590, 605, 595]); e3 = feed(c, [604, 610, 590, 605, 595])
    check('  results that appear within 8 frames of the lens stopping (taken before or during the move) are no row: quiet steps go on', e1 == e2 == e3 == QUIET)
    frames(c, 3); f1 = feed(c, [120, 122, 118, 121, 119]); f2 = feed(c, [121, 122, 118, 121, 119])
    check('  with 120 left by the value afterwards (33 units, less than 42): no second fast step, quiet ones', f1 == f2 == QUIET)
    c = module_cam(); feed(c, [20, 22, 18, 21, 19]); frames(c, 9); c.position -= 30; feed(c, [300, 310, 290, 305, 295]); b = feed(c, [301, 310, 290, 305, 295])
    check('the lens moved 30 units the phase way before the row (no fast step): 300 - 30 / 0.28 = 194 is left (54 units, named)', b == fastc(301 - 30 * 256 // Q) == (17, 54, 54))
    c = module_cam(); feed(c, [300, 310, 290, 305, 295]); c.position += 80; b = feed(c, [301, 310, 290, 305, 295])
    check('the lens moved the other way: nothing is taken off', b == fastc(301))
    # trust: the phase value has to follow the lens
    c = module_cam(); feed(c, far(0)); feed(c, far(1), act='send'); c.position -= 60
    seen = frames(c, 30)
    check('a fast step on a row of 400 is sent, the lens goes 60 units that way, and the median stays 400: trust is lost when the value could have shown the move (16 frames); from then on nothing is written',
          all(v[2] == 0xffff for v in seen) and seen[14] == QUIET and seen[-10:] == [OWN(0)] * 10)
    a = feed(c, far(2)); b = feed(c, far(3)); frames(c, 300); d = feed(c, far(4)); e = feed(c, far(5))
    check('  a new row of 400 while the module stays out: nothing written for the rest of this search (version 17: the search is the camera\'s until it ends; the pause in standby after it is 1 s)', a == b == d == e == OWN(0))
    c = module_cam(); feed(c, far(0)); feed(c, far(1), act='send'); c.position -= 100; frames(c, 12); c.phase([120, 122, 118, 121, 119], REL)
    frames(c, 40); a = feed(c, far(2)); b = feed(c, far(3))
    check('the median falling to 120 for those 100 units: trust is kept (a new row of 400 is answered by a fast step again)', a == QUIET and b == fastc(403))

# ---- 6. the module with the camera's real travel state and real lens move in place of the step
def travel_cam(direction=1, base=3, stock=3, climb=1, img=None):
    c = Cam(img or image); c.wobbler(base=base, direction=direction, climb=climb)
    c.stock = stock; c.sent = []; c.votes = 0
    tramp = c.trampoline()
    c.native(STEP, lambda c: c.mu.reg_write(UC_ARM_REG_PC, tramp))
    def vote(c): c.votes += 1; return c.stock
    c.native(VOTE, vote); c.native(AREA_A, lambda c: 3); c.native(AREA_B, lambda c: 0)
    c.native(RAMP_OK, lambda c: 1)     # "the contrast is changing": the camera's own count does not go up in these tests
    c.position = 777
    c.native(LENS_KIND, lambda c: 0); c.native(LENS_590A, lambda c: 0); c.native(LENS_POSITION, lambda c: c.position)
    c.native(LENS_MOVE, lambda c: (c.sent.append((c.r(2), c.r(3), c.r32(c.r(13)))), 1)[1])
    return c
def frame(c, values=None, direction=1, rel=REL, valid=1):
    if values is not None: c.phase(values, rel, direction=direction, valid=valid)
    c.sent = []; c.w8(W + 9, 1)
    c.call(L['wobbleStub'], O)
    return dict(direction=c.r8(W + 0x21), state=c.r8(W + 0xe5), verdict=c.r8(W + 0xe6), count=c.s32(W + 0xc78), step=c.r16(W + 0x1a), sent=list(c.sent))
NONE = ([100, 120, 90, 110, 130], 1, [200] * 5)       # a frame without a reliable area
c = travel_cam(direction=1, stock=3)
r = frame(c, *NONE)
check('real travel state, no reliable area, vote 3: one basic step (3 units) is sent at 120, direction 1', r['sent'] == [(3, 120, 1)] and r['verdict'] == 3 and c.votes == 1)
c = travel_cam(direction=0, stock=3); r1 = frame(c, far(0), 1); r2 = frame(c, far(1), 1); r3 = frame(c, far(2), 1)
r4_ = [frame(c, [10 + k % 3, 8, 12, 9, 11], 1) for k in range(10)]
check('version 36: the real travel state against a row of strong results the other way and against "in focus": every vote the camera\'s own (3), no turn, no "peak passed"', all(r['verdict'] == 3 and r['direction'] == 0 and r['state'] == 5 for r in [r1, r2, r3] + r4_))
if steps_on and IN_SEARCH:
    r0 = frame(c, far(0), 1); r = frame(c, far(1), 1)
    check(f'median 400 twice, travelling the phase way: first a quiet step (6 units at 120), then the camera\'s own code makes the step 111 units and sends it at {mark_speed(111) & 0x7fff}' + (' (marked)' if fast else ''),
          r0['sent'] == [(6, 120, 1)] and r['sent'] == [(111, mark_speed(111), 1)] and r['count'] == 36)
    c.position -= 111
    r = frame(c, far(2), 1)
    check('the next step, the phase value still 400: a quiet one of two basic steps at 120, unmarked', r['sent'] == [(6, 120, 1)])
    c = travel_cam(direction=1, stock=3); c.w32(W + 0xc78, 5)
    r = frame(c, [100, 120, 90, 110, 130], 1, TWO)
    check('the camera\'s own step of 18 units (two reliable areas only): sent at 120, unmarked, as official', r['sent'] == [(18, 120, 1)])
    c = travel_cam(direction=1, stock=3); c.native(RAMP_OK, lambda c: 0)      # the camera's own ramp is free to add to its count
    frame(c, [150, 152, 148, 151, 149], 1); r = frame(c, [151, 152, 148, 151, 149], 1); c.position -= 42; r2 = frame(c, [152, 153, 148, 151, 149], 1)
    c.call(L['stopStub'], O); head, rows = read_quick.parse(c.written)
    check('a fast step smaller than the camera\'s limit (42 units, limit 48) with the camera\'s ramp adding to its count: the limit is the amount named for that step, 42 units go out fast, the step counts as sent, and no second one follows',
          r['sent'] == [(42, mark_speed(42), 1)] and c.r16(W + 0x1e) == 48 and head['sized'] == 1 and r2['sent'] and r2['sent'][0][1] == 120)
    c = travel_cam(direction=1, stock=3); frame(c, far(0), 1); c.w16(W + 0xcb0, 0); r = frame(c, far(1), 1); r2 = frame(c, far(2), 1)
    check('the first step of a climb (module + 0xCB0 == 0) with the row standing: the camera\'s own code sets the count to 0 and sends one basic step at 120; the fast step (111 units) goes out on the next step',
          r['sent'] == [(3, 120, 1)] and r['count'] == 0 and r2['sent'] == [(111, mark_speed(111), 1)])
    c = travel_cam(direction=1, stock=3); frame(c, far(0), 1); c.w16(W + 0xcb0, 0); c.w32(W + 0xc90, 6); r = frame(c, far(1), 1); r2 = frame(c, far(2), 1)
    check('  the same with the camera\'s start count at 6 (module + 0xC90): its own step of 18 units goes out at 120, unmarked; then the fast step', r['sent'] == [(18, 120, 1)] and r['count'] == 5 and r2['sent'] == [(111, mark_speed(111), 1)])
    c.call(L['stopStub'], O); head, rows = read_quick.parse(c.written)
    check('  the file counts one fast step sent, on the step after the put-off one (mark 16, then marks 8 + 1)', head['sized'] == 1 and [r['marks'] & 25 for r in rows] == [0, 16, 9])
if direction_on and IN_SEARCH:
    c = travel_cam(direction=0, stock=3)
    r1 = frame(c, far(0), 1)
    check('travelling in direction 0, one strong phase result for direction 1: nothing replaced yet', r1['direction'] == 0 and r1['verdict'] == 3)
    r2 = frame(c, far(1), 1)
    check('second agreeing result, the travel is young: vote 3 is replaced by 2; the camera\'s own code turns round (direction 1, count 0) and sends one basic step at 120', r2['direction'] == 1 and r2['verdict'] == 2 and r2['count'] == 0 and r2['sent'] == [(3, 120, 1)])
    if steps_on:
        r3 = frame(c, far(2), 1)
        check('next frame: the row\'s way now, so the fast step follows (111 units)', r3['sent'] == [(111, mark_speed(111), 1)] and r3['direction'] == 1)
    c = travel_cam(direction=0, stock=3)
    for k in range(21): frame(c, *NONE)
    r1 = frame(c, far(0), 1); r2 = frame(c, far(1), 1)
    check('the same after the camera has travelled in direction 0 for more than 20 frames: two results do not turn it', r2['direction'] == 0 and r2['verdict'] == 3)
    r3 = frame(c, far(2), 1)
    check('  the third does (three in a row, 180 or more left)', r3['direction'] == 1 and r3['verdict'] == 2)
    c = travel_cam(direction=0, stock=3)
    for k in range(21): frame(c, *NONE)
    for k in range(6): r = frame(c, [160 + k, 170, 150, 165, 155], 1)
    check('  a row of 165 (below 180) never turns such a travel', r['direction'] == 0 and r['verdict'] == 3)
    # version 17: the camera's search travels at 120 units/s while the phase data says "in focus": ended there
    c = travel_cam(direction=1, stock=3)
    for k in range(10): r = frame(c, [10 + k % 3, 8, 12, 9, 11], 1)
    check(f'a search travelling while five areas read 8 .. 12 ("in focus"): the vote "go on" (3) is replaced by "peak passed" (0) once the results count (after the seventh frame), the camera leaves travel for the way back to its best contrast: state {r["state"]}', r['state'] == 7)
    c = travel_cam(direction=1, stock=3)
    for k in range(10): r = frame(c, [30 + k % 3, 28, 32, 29, 31], 1)
    check(f'  the same reading 28 .. 32 (above 17, the depth of focus the picture shows): the search goes on (vote {r["verdict"]}, state {r["state"]})', r['verdict'] == 3 and r['state'] == 5)
    c = travel_cam(direction=1, stock=3)
    for k in range(10): r = frame(c, [10, 8, 12, 9, 11], 1, rel=TWO)
    check(f'  only two areas reliable: the search goes on (vote {r["verdict"]})', r['verdict'] == 3)
    c = travel_cam(direction=1, stock=3)
    frame(c, far(0), 1); c.stock = 0; r = frame(c, far(1), 1)
    check('travelling the row\'s way, the vote says "peak passed" (0) with 400 left: replaced by 2, the camera goes on (state 5, not 7)' + (' and the fast step goes out' if steps_on else ''),
          r['state'] == 5 and r['verdict'] == 2 and r['direction'] == 1 and (not steps_on or r['sent'] == [(111, mark_speed(111), 1)]))
    if steps_on:
        r = frame(c, far(2), 1)
        check('  in the frames after the fast step (results are no row yet) the vote\'s 0 stands: the camera stops travelling (state 7)', r['state'] == 7 and r['verdict'] == 0)
    c = travel_cam(direction=1, stock=3)
    frame(c, far(0), 1); c.position -= 80; c.stock = 0; r = frame(c, far(1), 1)
    check('the same, but the lens has just moved 80 units that way (400 - 80 / 0.28 = 116 left, below 150): the vote\'s 0 stands, the camera stops travelling', r['state'] == 7 and r['verdict'] == 0)
    c = travel_cam(direction=1, stock=3)
    frame(c, far(0), 1); c.stock = 1; r = frame(c, far(1), 1)
    check('travelling the row\'s way, the vote says "turn round" (1): replaced by 2, no turn', r['direction'] == 1 and r['verdict'] == 2)
    c = travel_cam(direction=0, stock=3)
    frame(c, far(0), 1); c.position -= 80; r = frame(c, far(1), 1)
    check('against the travel, but the lens has just moved 80 units the row\'s way: no forced turn', r['direction'] == 0 and r['verdict'] == 3)
    c = travel_cam(direction=1, stock=3)
    frame(c, [140, 150, 130, 145, 135], 1); frame(c, [141, 150, 130, 145, 135], 1); c.stock = 0; r = frame(c, [142, 150, 130, 145, 135], 1)
    check('median 140 (below 150): the vote\'s 0 stands, the camera stops travelling (state 7)', r['state'] == 7 and r['verdict'] == 0)
    c = travel_cam(direction=0, stock=3)
    frame(c, far(0), 1, TWO); frame(c, far(9), 1, TWO); r = frame(c, far(1), 1, TWO)
    check('only two reliable areas: nothing replaced, no turn', r['direction'] == 0 and r['verdict'] == 3)
    c = travel_cam(direction=0, stock=3)
    frame(c, far(0), 1); frame(c, far(1), 0); frame(c, far(2), 1); frame(c, far(3), 0); r = frame(c, far(4), 1)
    check('results that never agree twice running: nothing replaced', r['direction'] == 0 and r['verdict'] == 3)
    # one forced turn, then none for 20 frames
    c = travel_cam(direction=0, stock=3)
    frame(c, far(0), 1); r = frame(c, far(1), 1)
    turned = r['direction'] == 1
    r = frame(c, far(2), 0); r = frame(c, far(3), 0); r = frame(c, far(4), 0)
    held = r['direction'] == 1
    for k in range(5, 22): r = frame(c, far(k), 0)
    check('after a forced turn the phase direction flips at once: no second forced turn for 20 frames, then one', turned and held and r['direction'] == 0)
    for k in range(22, 43): r = frame(c, far(k), 1)
    third = r['direction']
    for k in range(43, 68): r = frame(c, far(k), 0)
    check('a third forced turn within 42 frames is not made, and the module leaves the camera alone afterwards', third == 0 and r['direction'] == 0 and r['verdict'] == 3)
    # votes replaced for a long time while the lens gets nowhere (the end of its range, say); the fast step never goes out here (always the first step of a climb)
    c = travel_cam(direction=1, stock=3)
    frame(c, far(0), 1); c.stock = 0
    states = []
    for k in range(1, 140): c.w16(W + 0xcb0, 0); states.append(frame(c, far(k), 1)['state'])
    check('"peak passed" replaced by "go on" frame after frame, the lens standing: after 120 frames the vote stands again and the camera stops travelling', states[0] == 5 and states[100] == 5 and states[-1] == 7 and 110 <= states.index(7) <= 125)

# ---- 7. standby: the module may ask for a new search
def standby_cam(asked=1, lens_state=0):
    c = Cam(image); c.wobbler()
    c.native(STEP, lambda c: 0); c.native(MONITOR, lambda c: (c.events.append(('monitor', c.r(0), c.r(1), c.r(2), c.r(3))), 0)[1])
    c.position = 500; c.native(LENS_POSITION, lambda c: c.position)
    c.requests = []
    c.native(RESTART, lambda c: (c.requests.append((c.r(0), c.r(1), c.r(2), c.r(3))), asked)[1]); c.native(LENS_STATE, lambda c: lens_state)
    c.phase([20, 22, 18, 21, 19], REL); c.call(L['wobbleStub'], O)       # one focusing frame: the module's state exists
    return c
def idle(c, n, value=None, direction=1, rel=REL, fresh=True):
    for k in range(n):
        if value is not None: c.phase([value + (k % 7 if fresh else 0), value, value, value, value], rel, direction=direction)
        c.call(L['monitorStub'], O, 0x11, 0x22, 0)
c = standby_cam(); c.events = []; idle(c, 1, 20)
check('standby frame: the official monitor is called with its own arguments', c.events == [('monitor', O, 0x11, 0x22, 0)])
if standby_on:
    c = standby_cam(); idle(c, 300, 20)
    check('in focus by the phase data (value 20) for 300 standby frames: nothing asked', c.requests == [])
    c = standby_cam(); idle(c, 8, 300)
    early = list(c.requests); idle(c, 1, 300)
    check('value 300 with five reliable areas from the first standby frame: nothing in the first 8 frames, then one request (object + 0x48, 2, 2, 0), object + 0x85CB set, the next search\'s ramp flag set', early == [] and c.requests == [(PARENT, 2, 2, 0)] and c.r8(O + 0x85cb) == 1 and c.r8(O + 0x10cb0) == 1)
    idle(c, 200, 300)
    check('  while that request stands (object + 0x85CB) no second one', len(c.requests) == 1)
    c = standby_cam(); idle(c, 40, 20); idle(c, 3, 300); a = len(c.requests); idle(c, 1, 300)
    check('after a quiet standby: four agreeing results of 300 are needed (3: nothing; 4th: request)', a == 0 and len(c.requests) == 1)
    c = standby_cam(); idle(c, 40, 20); idle(c, 3, 300, 1); idle(c, 3, 300, 0); idle(c, 3, 300, 1)
    check('results that change direction: no request until four agree', c.requests == [])
    c = standby_cam(); idle(c, 40, 20); idle(c, 60, 300, fresh=False)
    check('the same result standing unchanged (no new phase result): no request', c.requests == [])
    c = standby_cam(asked=0); idle(c, 14, 300); idle(c, 60, 300, rel=[200] * 5)
    check('a refused request, and no reliable area from then on: when the module may ask again the row\'s last result is more than 8 frames old, so it does not', len(c.requests) == 1)
    c = standby_cam(); idle(c, 100, 140)
    check('value 140 (below 150): no request', c.requests == [])
    c = standby_cam(); idle(c, 100, 300, rel=TWO)
    check('only two reliable areas: no request', c.requests == [])
    for name, field in (('a request already standing (object + 0x85CB)', 0x85cb), ('object + 0x85CC set', 0x85cc), ('object + 0x85E5 set', 0x85e5), ('object + 0x10CE4 set', 0x10ce4), ('a search running (object + 0x85C9)', 0x85c9)):
        c = standby_cam(); c.w8(O + field, 1); idle(c, 100, 300)
        check(f'{name}: no request, as in the camera\'s own decision', c.requests == [])
    c = standby_cam(); c.w8(O + 0x85ca, 0); idle(c, 100, 300)
    check('the camera is not watching (object + 0x85CA clear): no request', c.requests == [])
    c = standby_cam(lens_state=1); idle(c, 100, 300)
    check('the lens state says no (0x5360F0F0 returns 1): no request', c.requests == [])
    c = standby_cam(); c.w8(O + 0x6548, 0); idle(c, 100, 300)
    check('not recording: no request', c.requests == [])
    c = standby_cam(asked=0); idle(c, 39, 300); a = len(c.requests); idle(c, 1, 300)
    check('the camera refuses the request (returns 0): object + 0x85CB stays 0, the module asks again 30 frames later', c.r8(O + 0x85cb) == 0 and a == 1 and len(c.requests) == 2)
    # a request that did not move the lens costs a wait; one that did does not
    def asked_search(c, moved):
        idle(c, 20, 300); n = len(c.requests)
        c.w8(O + 0x85cb, 0); c.position += moved; c.call(L['wobbleStub'], O)     # the search runs (one focusing frame here) and ends
        return n
    c = standby_cam(); n1 = asked_search(c, 3)
    idle(c, 120, 300); a = len(c.requests); idle(c, 1, 300)
    check('a search the module asked for ends 3 units from where it began: the next request waits 120 frames instead of 8', n1 == 1 and a == 1 and len(c.requests) == 2)
    c.w8(O + 0x85cb, 0); c.position += 2; c.call(L['wobbleStub'], O)
    idle(c, 240, 300); a = len(c.requests); idle(c, 1, 300)
    check('  and 240 frames after the next such search', a == 2 and len(c.requests) == 3)
    c = standby_cam(); n1 = asked_search(c, 60); idle(c, 8, 300); a = len(c.requests); idle(c, 1, 300)
    check('a search the module asked for moved the lens 60 units: the next request after 8 frames as usual', n1 == 1 and a == 1 and len(c.requests) == 2)
if standby_on or follow_on:
    # the row is counted across standby and search
    if steps_on and IN_SEARCH:
        c = travel_cam(direction=1, stock=3); c.native(MONITOR, lambda c: 0); c.native(RESTART, lambda c: 1); c.native(LENS_STATE, lambda c: 0)
        frame(c, [20, 22, 18, 21, 19], 1)
        for k in range(11): c.phase(far(k % 3), REL); c.call(L['monitorStub'], O, 0, 0, 0)
        r = frame(c)
        check(f'a row seen in standby (from its seventh frame on: what the search\'s last frames left does not count) is acted on: in standby already (version 17: a step straight after 4 standby frames) or in the first travel frame of the search (the fast step): {r["sent"]}, lens moved in standby {c.position != 500 if hasattr(c, "position") else None}', r['sent'] == [(111, mark_speed(111), 1)] or (follow_on and all(x[1] == 120 and x[0] <= 6 for x in r['sent'])))   # (the row taken in standby, the camera's own basic step in the travel frame)

# ---- 7b. keeping the focus without a search (versions 7 and 8)
def follow_cam(position=500, img=None, holder=0, rel=REL, fps=None, latch=None):
    c = Cam(img or image); c.wobbler()
    if latch is not None: c.w8(struct.unpack_from('<I', image, L['ctx'] + 60 - BASE)[0], latch)   # (the 4K latch, before the first focusing frame)
    if fps is not None: c.mu.mem_write(O + 0x651c, struct.pack('<f', fps))     # the camera's frame rate, read by the module at the first focusing frame
    c.native(STEP, lambda c: 0); c.native(MONITOR, lambda c: 0)
    c.position = position; c.native(LENS_POSITION, lambda c: c.position)
    c.native(LENS_KIND, lambda c: 0); c.native(LENS_590A, lambda c: 0)
    c.requests = []; c.native(RESTART, lambda c: (c.requests.append((c.r(0), c.r(1), c.r(2), c.r(3))), 1)[1]); c.native(LENS_STATE, lambda c: 0)
    c.phase([20, 22, 18, 21, 19], rel)
    if img is None: c.call(L['wobbleStub'], O)              # one focusing frame: the module's state exists
    c.sent = c.standby_lens(holder)                         # what reaches the lens control: (amount, speed, direction).  The search has ended: nobody holds the lens
    c.k = 0
    return c
def watch(c, n, value=None, direction=1, rel=REL, fresh=True, move=True, values=None):
    """n standby frames with a new phase result each (all areas about `value`, or the five `values`); the lens goes where it is sent, at once"""
    for _ in range(n):
        c.k += 1
        if values is not None: c.phase([values[0] + (c.k % 7 if fresh else 0)] + list(values[1:]), rel, direction=direction)
        elif value is not None: c.phase([value + (c.k % 7 if fresh else 0), value, value, value, value], rel, direction=direction)
        before = len(c.sent)
        c.call(L['monitorStub'], O, 0x11, 0x22, 0)
        if move:
            for amount, speed, d in c.sent[before:]: c.position += -amount if d == 1 else amount
def world(c, n, focus, ratio):
    """a small world with the camera's curve (recordings of version 8): a value unit is worth 0.18 lens units up to 17 units from the
    focus and `ratio` beyond; the lens goes where it is sent at once"""
    for _ in range(n):
        d = focus - c.position; a = abs(d)
        v = int(a / max(ratio, 0.31)) if d < 0 else int(a / 0.18 if a <= 17 else 17 / 0.18 + (a - 17) / ratio)     # (the far direction: one line, 0.31 at least)
        watch(c, 1, v, direction=0 if d > 0 else 1)
def searched(c, moved=0, frames=3):
    """the search asked for runs and ends: the camera holds the lens meanwhile, and gives it back"""
    c.w8(O + 0x85cb, 0); c.w32(LENS + 0x14, 2); c.position += moved
    for _ in range(frames): c.call(L['wobbleStub'], O)
    c.w32(LENS + 0x14, 0)
def head_of(c):
    c.call(L['stopStub'], O); return read_quick.parse(c.written)[0]
def ask(c):
    """the camera's own decision asks for a new search (the hooked call, r5 = the object): (what it gets back, the requests that went out)"""
    c.mu.reg_write(UC_ARM_REG_R5, O); n = len(c.requests)
    return c.call(L['askStub'], PARENT, 2, 2, 0), c.requests[n:]
if not standby_on:
    c = follow_cam() if follow_on else standby_cam()
    if follow_on: world(c, 100, 500 + 110, 0.37)
    else: idle(c, 100, 300)
    check('no request for a search from the module' + (' (a subject 110 units nearer: the lens goes there by steps instead)' if follow_on else ' (standby off)'), c.requests == [] and (not follow_on or abs(610 - c.position) <= 8))
if follow_on:
    spd = lambda units: mark_speed(units) if units >= 6 else 120     # steps straight are fast ones from 6 units
    BL = lambda u: u - 3 if u > 4 else u                                            # version 17: less the 3 units the lens adds itself
    U = lambda v: BL(v * 64 >> 8 if v <= 100 else (100 * 64 + (v - 100) * 77) >> 8)   # the lens units a step takes for a value, near: 0.25 x the first 100 + 0.30 x the rest, less 3 (version 17; 0.19 / 0.24 before)
    near = lambda units, v: units in (U(v) - 1, U(v), U(v) + 1, U(v) + 2)             # (the tests' values wander by up to 6)
    UF = lambda v: BL(v * 94 >> 8)                                                   # the far direction: 0.366 x the value, agreeing or not (version 17; 0.36 / 0.27 in 16, 0.31 / 0.24 before)
    far_ = lambda units, v: units in (UF(v) - 1, UF(v), UF(v) + 1, UF(v) + 2)
    c = follow_cam(); watch(c, 300, 8)
    check('in focus by the phase data (value 8) for 300 standby frames: the lens is left alone', c.sent == [])
    c = follow_cam()
    for k in range(300): watch(c, 1, 20, direction=k % 2)
    check('value 20, now to one side, now to the other, for 300 frames: the lens is left alone', c.sent == [])
    c = follow_cam(); watch(c, 60, 20, direction=0)
    check(f'value 20 to the near side all the time, no step straight in this recording yet: the small step of the mean all the same (version 16 on; the value here does not fall, so one every eight results): {[x[0] for x in c.sent]}', 1 <= len(c.sent) <= 4 and all(x[0] <= 5 for x in c.sent))
    c = follow_cam(); world(c, 40, 500 + 30, 0.37); n0 = len(c.sent); c.position -= 8; watch(c, 80, 5, direction=0); quiet = len(c.sent)
    watch(c, 3, 20, direction=0); n3 = len(c.sent); watch(c, 7, 20, direction=0); one = c.sent[n3:]; watch(c, 40, 5, direction=0)
    check(f'after steps that moved the lens ({[m[0] for m in c.sent[:n0]]}) and 80 frames at value 5: value 20 to the near side: no step (version 36, FHD rest rule: a mean below FR_MIN 30 is left alone, only the one fine trim right after an arrival; {[m[0] for m in one]})', n0 >= 1 and quiet == n0 and one == [] and len(c.sent) == n0)
    c = follow_cam(); watch(c, 4, 60, direction=0); early = list(c.sent); watch(c, 12, 60, direction=0)      # (version 36, FHD rest rule: 60 needs six results in a row, 140 / sqrt(6) = 57)
    check(f'value 60 for the near direction from the first standby frame: nothing in the first 4 frames (version 17; 8 before), then (version 36, FHD rest rule: after six results) the lens is sent 0.25 x 60 - 3 = {U(60)} units that way, a fast step (marked) like every step straight of 4 units and more', early == [] and len(c.sent) == 1 and near(c.sent[0][0], 60) and c.sent[0][1:] == (spd(c.sent[0][0]), 0))
    watch(c, 40, 8, direction=0)
    check('  the value reads 8 afterwards: no further step', len(c.sent) == 1)
    w9 = c.r8(W + 9)
    c = follow_cam(); watch(c, 5, 300, direction=0); busy = c.r8(W + 9); watch(c, 6, 8, direction=0); still = c.r8(W + 9); watch(c, 1, 8, direction=0)
    check(f'the wobbling module\'s "lens has arrived" flag: cleared by its lens move as always; if the lens\'s own callback has not set it some frames after the lens was seen to have stopped, the module sets it ({busy} {still} {c.r8(W + 9)} {w9})',
          c.r8(W + 9) == 1 and w9 == 1)
    c = follow_cam(); watch(c, 9, 300, direction=0)
    check(f'value 300 for the near direction: 0.25 x 100 + 0.30 x 200 - 3 = {U(300)} units at the fast speed (marked)', len(c.sent) == 1 and near(c.sent[0][0], 300) and c.sent[0][1:] == (mark_speed(c.sent[0][0]), 0))
    c = follow_cam(); watch(c, 8, 8); early = list(c.sent); k = 0
    while not c.sent and k < 30: watch(c, 1, 300, direction=1); k += 1
    check(f'value 300 for the far direction: the hold of 8 frames (version 17; 12 before), after {k} frames 0.366 x 300 - 3 = {UF(300)} units at the fast speed', early == [] and k <= 10 and len(c.sent) == 1 and far_(c.sent[0][0], 300) and c.sent[0][1:] == (mark_speed(c.sent[0][0]), 1))
    c = follow_cam(); watch(c, 8, 8); watch(c, 11, 300, direction=1); watch(c, 60, 8)
    check(f'a far reading of 300 for 11 frames, then in focus (the subject slipped out of the frame for a moment): version 17 goes to the background at once, at full speed ({[(-m[0] if m[2] else m[0]) for m in c.sent]}); the way back is the next change', 1 <= len(c.sent) <= 3 and all(m[1] == spd(m[0]) for m in c.sent))
    c = follow_cam(); watch(c, 9, 70, direction=1); n1 = len(c.sent); watch(c, 11, 300, direction=1); n2 = len(c.sent); watch(c, 60, 8)      # (70: a small step from 60 on, version 16)
    check(f'the same slip right after a small step for the far direction (version 36, FHD rest rule: 70 for 9 frames sends nothing yet ({n1}); the 300 that follows sends one step of the window mean at full speed, nothing back afterwards): {[(-m[0] if m[2] else m[0]) for m in c.sent]}', n1 == 0 and len(c.sent) == 1 and c.sent[0][2] == 1 and all(m[1] == spd(m[0]) for m in c.sent))
    c = follow_cam(); watch(c, 9, 120, direction=1); n100 = len(c.sent)
    check('value 120 for the far direction (the subject moves away slowly): followed after 8 frames like the near direction, no hold', n100 == 1 and c.sent[0][2] == 1 and far_(c.sent[0][0], 120) and c.sent[0][1] == spd(c.sent[0][0]))
    c = follow_cam(); watch(c, 60, values=[300, 310, 20, 15, 305], direction=1)
    check('far by three areas, but two still read "in focus" (the subject has not left the frame): the lens is left alone', c.sent == [])
    c = follow_cam(); watch(c, 9, values=[300, 310, 20, 15, 305], direction=0)
    check('near by three areas, two still on the old subject: followed (the nearer subject has the majority)', len(c.sent) == 1 and c.sent[0][2] == 0)
    c = follow_cam(); watch(c, 60, 90, direction=0, rel=TWO)
    check('only two reliable areas, value 90 (below 100, version 16; 150 before): the lens is left alone', c.sent == [])
    c = follow_cam(); watch(c, 8, 8); watch(c, 11, 300, direction=1, rel=TWO); early = list(c.sent); watch(c, 4, 300, direction=1, rel=TWO); one = list(c.sent); watch(c, 200, 300, direction=1, rel=TWO)
    h = head_of(c)
    check(f'only two reliable areas, but they say far 300 again and again: a step of three quarters of 0.366 x 300 - 3 ({one[0][0] if one else None} units) once the row has stood 4 frames (version 17; 11 before); with the value unchanged, six such steps at most ({len(c.sent)}); trust not lost',
          len(one) >= 1 and one[0][0] in range((UF(300) * 3 // 4) - 2, (UF(300) * 3 // 4) + 3) and one[0][2] == 1 and len(c.sent) == 6 and h['distrusts'] == 0)
    c = follow_cam(); watch(c, 8, 8); watch(c, 15, 300, direction=1, rel=TWO); n = len(c.sent); watch(c, 30, 300, direction=0, rel=TWO)
    check('  such a step, and then the two areas say the other direction: no step back on such data (the camera\'s own search is let through instead)', n == 1 and len(c.sent) == 1)
    c = follow_cam(); watch(c, 8, 8); watch(c, 15, 300, direction=1, rel=TWO); n = len(c.sent); world(c, 60, c.position - 40, 0.37)
    check(f'  such a step, then three areas again: the rest of the way as usual ({[m[0] for m in c.sent[1:]]})', n == 1 and len(c.sent) >= 2 and all(m[2] == 1 for m in c.sent))
    c = follow_cam()
    for k in range(40): watch(c, 1, 300, direction=1, rel=TWO if k % 3 else REL)
    check('  two areas and three in turn (far 300 from all): the three-area rules decide (hold, then one step), no extra step from the two-area row', len(c.sent) >= 1 and far_(c.sent[0][0], 300))
    c = follow_cam()
    for k in range(60): watch(c, 1, 300, direction=k % 2)
    check(f'results that change direction every time: one step on the first (four areas agreeing), then none (the way back right after a step takes two results): {[(-m[0] if m[2] else m[0]) for m in c.sent]}', len(c.sent) <= 1)
    c = follow_cam(); watch(c, 60, 300, direction=0, fresh=False)
    check('the same result standing unchanged (no new phase result): the lens is left alone', c.sent == [])
    c = follow_cam(); c.w8(O + 0x6548, 0); watch(c, 60, 300, direction=0)
    check('not recording: the lens is left alone', c.sent == [])
    c = follow_cam(); world(c, 60, 500 + 110, 0.45)
    first = [m[0] for m in c.sent]
    check(f'a subject 110 units nearer, a value unit worth 0.45 lens units (0.18 within 17 units): steps {first}, all fast ones, ending within 8 units; past the focus by at most 12 (version 17: the whole way at once)', len(first) in (1, 2, 3, 4, 5, 6) and near(first[0], 94 + 206) and abs(610 - c.position) <= 8 and c.position <= 622 and all(m[2] == 0 and m[1] == spd(m[0]) for m in c.sent))
    n = len(c.sent); focus2 = c.position - 110; world(c, 60, focus2, 0.45)
    second = [m[0] for m in c.sent[n:]]
    check(f'  the next one, 110 units farther: the far share ({second}), ending within 8 units', far_(second[0], 244) and abs(c.position - focus2) <= 8)
    c = follow_cam(); world(c, 150, 500 + 110, 0.28)       # (version 36: 150 frames; the step back past the focus waits for the FHD lock, 1.5 s)
    check(f'a value unit worth 0.28 lens units: most of the way in one step, at most 12 past the focus, ending within 8 (steps {[m[0] for m in c.sent]})', near(c.sent[0][0], 94 + 332) and c.position <= 622 and abs(610 - c.position) <= 8)
    # trust
    c = follow_cam(); watch(c, 120, 300, direction=0)
    check(f'the lens goes where it is sent but the value stays 300 (a subject moving away as fast, or a value that is no use): four steps ({len(c.sent)}), then none for 120 frames; no search asked for (version 16; one before); trust is not lost',
          len(c.sent) == 4 and len(c.requests) == 0)
    c = follow_cam()
    def wrong(c, n, focus, ratio=0.37):
        for _ in range(n):
            d = focus - c.position; watch(c, 1, int(abs(d) / ratio), direction=1 if d > 0 else 0)     # the direction the wrong way round
    wrong(c, 120, 500 + 110)
    h = None
    check(f'the phase direction is the wrong way round: the value rises by more than twice what the lens moved after each of two steps ({[m[0] for m in c.sent]}): trust lost; version 17 tries again after 1 s, and loses it again',
          2 <= len(c.sent) <= 4 and all(m[2] == 1 for m in c.sent) and c.position == 500 - sum(m[0] for m in c.sent))
    r, went = ask(c)
    check('  and the camera\'s own search is not let through either (version 16: the lens stays where it is; let through before)', r == 0 and went == [])
    # what the camera showed with version 8 (2026-11-15): values that rise although the lens goes the right way, and a value that does not fall as it should
    c = follow_cam(); watch(c, 12, 124, direction=0); first = list(c.sent);      # (version 36, FHD rest rule: two results of 124 after the wait)
    watch(c, 7, 294, direction=0); mid = list(c.sent); watch(c, 4, 294, direction=0); second = c.sent[len(first):]
    watch(c, 30, 10, direction=0); h = head_of(c)
    check(f'a subject coming into the frame: value 124, a step ({first[0][0]} units), then the value reads 294: nothing is taken back, the next step takes what 294 says ({second[0][0] if second else None} units; version 36, FHD rest rule: the same way, sent whole), trust is not lost',
          len(first) == 1 and near(first[0][0], 124) and len(second) == 1 and near(second[0][0] - 3, 294) and second[0][2] == 0 and h['distrusts'] == 0 and len(c.sent) == 2)
    c = follow_cam(); watch(c, 9, 300, direction=0); n = len(c.sent); k = 0
    while len(c.sent) == n and k < 40: watch(c, 1, 100, direction=0); k += 1
    check(f'the value falls as it should (300, {c.sent[0][0]} units, then 100): the next step goes out on the first results that count ({k} frames after the step), {U(100) + 3} units (version 36, FHD rest rule: a step the same way as the last one is sent whole, FR_EXACT)', n == 1 and k <= 12 and near(c.sent[1][0] - 3, 100) and c.sent[1][2] == 0)
    c = follow_cam(); watch(c, 8, 8); watch(c, 13, 395, direction=1); n = len(c.sent); k = 0
    while len(c.sent) == n and k < 60: watch(c, 1, 280, direction=1); k += 1
    check(f'the value does not fall as it should (far 395, {c.sent[0][0]} units, then 280): the next step waits like a new far subject, the hold of 8 frames after the lens has stopped ({k} frames after the step; 21 before version 17)', n == 1 and far_(c.sent[0][0], 395) and 8 <= k <= 14 and len(c.sent) == 2)
    c = follow_cam(); d = 0
    for _ in range(300):
        n = len(c.sent); watch(c, 1, 300, direction=d)
        if len(c.sent) > n: d ^= 1                  # every step lands with the value as large as before on the other side
    h = head_of(c)
    check(f'after every step the value reads 300 on the other side ({[(-m[0] if m[2] else m[0]) for m in c.sent]}): after the third such step trust is lost (Sony: a lens that does not go one way); version 17 pauses 1 s, then 2 s, and the phase data counts again',
          h['distrusts'] >= 1 and len(c.sent) <= 10 and all(a[2] != b[2] for a, b in zip(c.sent, c.sent[1:])))
    # version 13: the factory's own limit of reliability, the newest result only, and no hunting without phase data (camera, version 12, a room with a lamp in the picture)
    ONE = [20, 200, 200, 200, 200]
    c = follow_cam(); watch(c, 60, 300, direction=0, rel=[100] * 5)
    check('five areas with a reliability of 100 (within the 128 the module counted up to version 12, outside the factory\'s 64): no area counts, the lens is left alone', c.sent == [])
    c = follow_cam(); watch(c, 60, 300, direction=0, rel=[60, 64, 20, 100, 128])
    check(f'three areas within 64, two outside: the three count, the lens goes ({[m[0] for m in c.sent[:2]]})', len(c.sent) >= 1 and c.sent[0][2] == 0)
    c = follow_cam(); watch(c, 7, 300, direction=0); n8 = len(c.sent); watch(c, 1, 300, direction=0, rel=ONE); n9 = len(c.sent); watch(c, 1, 300, direction=0); n10 = len(c.sent)
    check(f'two good results, then one from a single area in the frame the step would go out: no step on the older ones; the next good result sends it ({(n8, n9, n10)})', (n8, n9, n10) == (0, 0, 1))
    c = follow_cam(); watch(c, 7, 300, direction=0); watch(c, 1, 300, direction=0, rel=[200] * 5); n9 = len(c.sent)
    check('  the same with no good area in the result standing: no step', n9 == 0)
    def blind(c, n):
        """n standby frames without a reliable area in which the camera wants to search; the frames (from 1) in which it was let through"""
        out = []
        for k in range(n):
            watch(c, 1, 20, rel=[200] * 5)
            if ask(c)[0]: out.append(k + 1)
        return out
    # version 14: the wait depends on what the last result before the data went said (camera, version 13: the four searches let through for want of data
    # all followed "in focus", three came back where they began; the data came back by itself within 0.4 .. 1.6 s 26 times)
    c = follow_cam(); watch(c, 10, 20); first = blind(c, 125); searched(c, 50); second = blind(c, 160); searched(c, -80); third = blind(c, 285)
    h = head_of(c)
    check(f'in focus (20), then no reliable area and the camera wants to search: never let through (version 16; 121, then 30 + 120, 30 + 240 frames in version 15: {first[:1]} {second[:1]} {third[:1]}); the header byte + 0x53 (the 4K latch) left alone',
          first == [] and second == [] and third == [] and h['blind_lets'] is None and c.r8(c.r32(c.r32(L['ctx'] + 4)) + 0x53) & 1 == 0)   # bit 0 the 4K latch; bits 1 .. 7 the 4K snapshot's status in a full build
    c = follow_cam(); watch(c, 10, 20); first = blind(c, 200)[:1]; searched(c, 50); second = blind(c, 200)[:1]; searched(c, -80); third = blind(c, 400)[:1]
    searched(c, 10); watch(c, 12, 20); again = blind(c, 200)[:1]
    check(f'  usable phase data in between, in focus: still never ({again})', again == [])
    c = follow_cam(); watch(c, 10, values=[300, 310, 20, 15, 305], direction=1); first = blind(c, 200)[:1]; searched(c, 50); second = blind(c, 200)[:1]; searched(c, -80); third = blind(c, 400)[:1]
    check(f'out of focus by the last result (far 300 by three areas; two areas on the subject, so no step), then no reliable area: never let through either (version 16; after 30 frames before: {first}); version 19 takes the lens back far to where the background was in focus; version 20 goes on far by 150 while no data comes, here (a lens without ends) SWEEP_MAX 10 steps at most; version 21 then goes back to where the sweep set out from ({[(m[0], m[2]) for m in c.sent]})',
          3 <= len(c.sent) <= 12 and c.sent[0][2] == 1 and all(m == (150, mark_speed(150), 1) for m in c.sent[1:-1]) and c.sent[-1][2] == 0 and c.sent[-1][0] >= 1400 and first == [] and second == [] and third == [])
    c = follow_cam(rel=[200] * 5); first = blind(c, 200)[:1]
    check(f'no result that counted in this recording at all, but the phase module runs and its results change: never let through ({first}; version 15: after 30 frames)', first == [])
    c = follow_cam(); watch(c, 10, 20); first = blind(c, 200)[:1]; searched(c, 50); watch(c, 10, 20, rel=ONE); second = blind(c, 400)[:1]; searched(c, 50); watch(c, 10, 20, rel=ONE); third = blind(c, 600)[:1]
    check(f'  one area reads "in focus" now and then, nothing else: never let through ({first} {second} {third})', first == [] and second == [] and third == [])
    c = follow_cam(); watch(c, 10, 20); out = []
    for k in range(400):
        watch(c, 1, 20, rel=ONE if k % 90 == 89 else [200] * 5)
        if ask(c)[0]: out.append(k + 1)
    check(f'in focus, then one area reads "in focus" every 90 frames and nothing else counts: never let through, no test search either (version 16; a test search after 180 frames before: {out[:1]})', out == [])
    c = follow_cam(); watch(c, 10, 20); out = []
    for k in range(150):
        watch(c, 1, 20, rel=[200] * 5 if k < 90 else REL)
        if ask(c)[0]: out.append(k + 1)
    check('in focus, the data goes for 90 frames and comes back reading "in focus": nothing let through in 150 frames (version 13: let through after 30 frames; from 180 frames of refusing on, one as a test, as always)', out == [])
    # version 15: the waits in seconds.  The same cases at other frame rates: 59.94 and 60 as 59.96 (every number as before), 29.98 in half the frames
    rates = {}
    for fps in (59.94, 60.0, 29.98, 23.976):
        c = follow_cam(fps=fps); watch(c, 10, 20); a = blind(c, 200)[:1]
        c = follow_cam(fps=fps); watch(c, 10, values=[300, 310, 20, 15, 305], direction=1); b = blind(c, 200)[:1]
        rates[fps] = (a, b)
    check(f'frame rate: at 59.94, 60, 29.98, 23.976 nothing is let through without phase data (version 16): {rates}', all(v == ([], []) for v in rates.values()))
    def back_after(fps, value):
        """a step near on `value`, then results the other way: frames from the step to the step back"""
        c = follow_cam(fps=fps); sent_at = None
        for k in range(40):
            watch(c, 1, value, direction=0)
            if c.sent and sent_at is None: sent_at = k; break
        if sent_at is None or len(c.sent) != 1: return None
        for k in range(200):
            watch(c, 1, value, direction=1)
            if len(c.sent) > 1: return k + 1
        return 0
    lock = {fps: (back_after(fps, 60), back_after(fps, 300)) for fps in (59.96, 29.98)}
    check(f'the hold before a step back, version 17 (0.3 s for a small defocus, 0.1 s for a large one; Canon: 1 s, 0.3 s): frames from the step to the step back at 59.96 {lock[59.96]}, at 29.98 {lock[29.98]} (about half the frames: the same time)',
          all(lock[59.96]) and all(lock[29.98]) and lock[59.96][0] >= 16 and abs(lock[29.98][0] * 2 - lock[59.96][0]) <= 4 and lock[29.98][1] * 2 <= lock[59.96][1] + 6)
    c = follow_cam(fps=12.0); watch(c, 10, 20); a = blind(c, 200)[:1]
    c = follow_cam(fps=120.0); watch(c, 10, 20); b = blind(c, 200)[:1]
    check(f'a frame rate that does not read as 16 .. 60: nothing let through either: 12 ({a}), 120 ({b})', a == [] and b == [])
    # version 17: a 4K recording (the 4K latch in context word 15, a build with 4K movies, and a frame rate below 45) is left to the camera
    latch = struct.unpack_from('<I', image, L['ctx'] + 60 - BASE)[0]
    if latch:
        c = follow_cam(fps=29.98); c.w8(latch, 1); watch(c, 60, 300, direction=0); r4k = ask(c)
        c2 = follow_cam(fps=59.96); c2.w8(latch, 1); watch(c2, 30, 300, direction=0)
        check(f'a 4K recording (latch set, 29.98): no step, the camera\'s wish to search let through ({len(c.sent)} steps, {r4k}); the latch set at 59.96 (the camera records FHD): steps as always ({len(c2.sent)})',
              c.sent == [] and r4k == (1, [(PARENT, 2, 2, 0)]) and len(c2.sent) >= 1)
    else:
        check('no 4K latch in this build (context word 15 is 0): nothing to leave to the camera', True)
    # the request for a new search is the camera's own (versions 18 .. 36 of the camera rounds had a read-only probe there; not in this build)
    check('the request for a new search: its first word is the official `mov ip, sp`', word(RESTART) == 0xe1a0c00d and struct.unpack_from('<I', official_image, RESTART - BASE)[0] == 0xe1a0c00d)
    c = follow_cam(); watch(c, 20, 20); watch(c, 8, values=[700, 710, 690, 720, 705], direction=0, move=False); h, rows = read_quick.parse(c.written) if (c.call(L['stopStub'], O) or True) else (None, None)
    check(f'  a value of 600 and more from four areas and more: the record marks it (extra bit 1: {sum(1 for r in rows if r["extra"] & 2)} records)', any(r['extra'] & 2 for r in rows))
    # version 19: the phase data gone with the lens far from the background (camera with 18: a hand taken away, 1.7 and 5.2 s blurred)
    BLINDR = [200] * 5
    c = follow_cam(); watch(c, 12, 20); home = c.position; watch(c, 9, 300, direction=0); near_at = c.position; n = len(c.sent); watch(c, 20, 10, direction=0); n = len(c.sent)
    watch(c, 228, 20, rel=BLINDR); quiet = c.sent[n:]; k = 0
    while len(c.sent) == n and k < 100: watch(c, 1, 20, rel=BLINDR); k += 1
    watch(c, 300, 20, rel=BLINDR)
    check(f'in focus at {home} (the background), a step near to {near_at} and in focus there (a subject that stays), then no reliable area: no step for 3.8 s (nothing said "far"; 1 s in 19, 2 s in 20, 1.6 s in 21: {quiet}); after 4 s ({228 + k} frames, version 22) back far at full speed ({c.sent[n:n + 1]}), and no sweep after it (no evidence; 5 s more: {c.sent[n + 1:]})',
          quiet == [] and 236 <= 228 + k <= 248 and c.sent[n][2] == 1 and c.sent[n][1] == spd(c.sent[n][0]) and len(c.sent) == n + 1)
    c = follow_cam(); watch(c, 12, 20); home = c.position; world(c, 60, home + 110, 0.37); settled = c.position; n = len(c.sent); watch(c, 180, 10, direction=0); n = len(c.sent)
    watch(c, 90, 20, rel=BLINDR)
    check(f'  a pan to a nearer scene ({home} -> {settled}), in focus there for 3 s, the old background still within 10 s, then the data gone for 1.5 s: no way back ({c.sent[n:]})', len(c.sent) == n and abs(c.position - settled) <= 1)
    ONE1 = [20, 200, 200, 200, 200]
    c = follow_cam(); watch(c, 12, 20); home = c.position; watch(c, 9, 300, direction=0); watch(c, 20, 10, direction=0); n = len(c.sent); k = 0; got = None
    for k in range(60):
        if k in (20, 40): watch(c, 1, 300 + k, direction=1, rel=ONE1)
        else: watch(c, 1, 20, rel=BLINDR)
        if len(c.sent) > n: got = (k, c.sent[n]); break
    check(f'  in focus near, then the data gone and one area says "far" twice within 1 s (M121 at 60: far 233 .. 465 now and then): at once at full speed to the background ({got}, to {c.position}, background {home})',
          got is not None and got[0] == 40 and got[1][2] == 1 and got[1][1] == spd(got[1][0]) and abs(c.position - home) <= 4)
    c = follow_cam(); watch(c, 12, 20); watch(c, 6, 200, direction=0, move=False); n = len(c.sent); watch(c, 20, 20, rel=BLINDR); m = len(c.sent)
    for k in range(40): watch(c, 1, 320 + k if k in (5, 25) else 20, direction=1, rel=ONE1 if k in (5, 25) else BLINDR)
    check(f'  the same two "far" readings after the areas said "near" 200: not against that ({c.sent[m:]})', len(c.sent) == m)
    c = follow_cam(); watch(c, 12, 20); n = len(c.sent)
    for k in range(120): watch(c, 1, 300 + k if k in (20, 40) else 20, direction=0, rel=ONE1 if k in (20, 40) else BLINDR)
    check(f'  two "near" readings of one area (300, 340), the background as the lens stands: near at once by three quarters of what they say, at most 150 ({U(320) * 3 // 4}), then on that way by 150 while no data comes ({[(m[0], m[2]) for m in c.sent[n:]]})', len(c.sent) > n + 1 and abs(c.sent[n][0] - U(320) * 3 // 4) <= 2 and all(m[0] == 150 for m in c.sent[n + 1:]) and all(m[2] == 0 for m in c.sent[n:]))
    # the way back finds no data: on in steps of 150 at full speed, turning at an end of the travel; after both ends the lens stays
    c = follow_cam(); watch(c, 12, 20); home = c.position; watch(c, 9, 300, direction=0); watch(c, 6, 200, direction=1, move=False); n = len(c.sent)
    lo, hi = home - 220, home + 400; trail = []
    for k in range(400):
        c.k += 1; c.phase([200 + c.k % 7, 200, 200, 200, 200], BLINDR); before = len(c.sent); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
        for amount, speed, d in c.sent[before:]:
            c.position = max(lo, min(hi, c.position + (-amount if d == 1 else amount))); trail.append((k, amount, d, c.position))
    gaps = [b[0] - a[0] for a, b in zip(trail, trail[1:])]
    check(f'  the way back to the background finds no data: steps on, far, 150 units, at the end of the travel ({lo}) the other way, after the near end ({hi}) back at full speed to the background ({home}) and stays there (version 21; 20 stayed at the end): {[(t[1], t[2], t[3]) for t in trail]}, frames between {gaps}',
          len(trail) >= 5 and trail[0][2] == 1 and all(t[1] == 150 for t in trail[1:-1]) and any(t[3] == lo for t in trail) and any(t[3] == hi for t in trail)
          and all(m[1] == spd(m[0]) for m in c.sent[n:]) and trail[-1][0] < 360 and max(gaps) <= 30 and abs(trail[-1][3] - home) <= 4 and trail[-1][2] == 1)
    # version 22 (camera with 21, N121): a reading that puts the focus beyond an end of the travel is not believed; one or two areas after "in focus" need more
    def ends(c, far, near): c.mu.mem_write(L['ctx'] + 64, struct.pack('<2i', far, near))
    c = follow_cam(); ends(c, 393, 952); watch(c, 12, 20); n = len(c.sent)
    for v in (643, 1076, 1485): watch(c, 12, v, direction=1)
    junk = c.sent[n:]; watch(c, 150, 20, rel=BLINDR); after = c.sent[n:]
    c2 = follow_cam(); ends(c2, 393, 952); watch(c2, 8, 8); k = 0
    while not c2.sent and k < 20: watch(c2, 1, 300, direction=1); k += 1
    check(f'the travel\'s ends at 393 / 952 (the camera\'s -159 / 400), the lens at 500: far 643, 1076, 1485 by five areas put the focus 40 units and more beyond the far end: no step ({junk}), and none for 2.5 s of no data after them ({after}); far 300 (the focus at 393): a step as always ({c2.sent[:1]})',
          junk == [] and after == [] and len(c2.sent) == 1 and far_(c2.sent[0][0], 300))
    c = follow_cam(); ends(c, 393, 952); c.position = 900; watch(c, 12, 20); n = len(c.sent); watch(c, 12, 400, direction=0)
    check(f'  the lens at 900, near 400 (the focus at 1010, 58 beyond the near end): no step ({c.sent[n:]})', c.sent[n:] == [])
    c = follow_cam(); watch(c, 12, 20); watch(c, 9, 300, direction=0); watch(c, 20, 10, direction=0); n = len(c.sent)
    for k in range(60): watch(c, 1, 144 - (k == 25) * 11 if k in (24, 25) else 20, direction=1, rel=ONE1 if k in (24, 25) else BLINDR)
    check(f'  in focus by three areas, 0.4 s later one area far 144 and 133 two frames apart, the data back 1 s later (N121 at 60, 32.8 s: 126 units off the focus): no step (version 22; {c.sent[n:]})', c.sent[n:] == [])
    # version 21: a round of it doubles the waits of the next (data back now and then: the review, 58 .. 108 moves a minute); the first place in focus after it is the background's
    c = follow_cam(); watch(c, 12, 20); home = c.position; watch(c, 9, 300, direction=0); watch(c, 20, 10, direction=0); n = len(c.sent)
    watch(c, 250, 20, rel=BLINDR); r1 = len(c.sent) - n                          # round 1: back to the background without evidence after 4 s
    watch(c, 95, 20, rel=BLINDR)                                                  # (version 36: the gap goes on while the FHD lock after the way back, 0.75 s, ends)
    watch(c, 9, 300, direction=0); watch(c, 6, 10, direction=0); near2 = c.position; m = len(c.sent)   # the data back: near again, in focus there
    k = 0
    while len(c.sent) == m and k < 700: watch(c, 1, 20, rel=BLINDR); k += 1
    check(f'  data gone, back to the background (1 step: {r1}); data back near and in focus at {near2}: that is the background now, so the next gap gives no way back ({k} frames, {c.sent[m:]})',
          r1 == 1 and len(c.sent) == m and abs(near2 - home) > 50)
    c = follow_cam(); watch(c, 12, 20); home = c.position; watch(c, 9, 300, direction=0); watch(c, 20, 10, direction=0); n = len(c.sent)
    watch(c, 250, 20, rel=BLINDR); m = len(c.sent)
    watch(c, 95, 20, rel=BLINDR)                                                  # (version 36: as above)
    watch(c, 9, 300, direction=0, rel=TWO); watch(c, 2, 300, direction=0)        # (a step near on three areas, not in focus there: no new background)
    p2 = len(c.sent); k = 0
    while len(c.sent) == p2 and k < 900: watch(c, 1, 20, rel=BLINDR); k += 1
    check(f'  the second round of one stretch waits twice as long: {k} frames (4 s x 2 = 480)', m == n + 1 and 475 <= k <= 490)
    c = follow_cam(); watch(c, 12, 20); home = c.position; watch(c, 9, 300, direction=0); n = len(c.sent); watch(c, 6, 200, direction=1, move=False); m2 = len(c.sent); k = 0
    while len(c.sent) == m2 and k < 200: watch(c, 1, 20, rel=BLINDR); k += 1
    check(f'  the last results said "far" (200 from five areas, the lens held): back after {k} frames (0.5 s)', len(c.sent) > m2 and c.sent[-1][2] == 1 and k <= 34)
    c = follow_cam(); watch(c, 12, 20); n = len(c.sent); watch(c, 150, 20, rel=BLINDR)
    check('  in focus at the background and the data goes: no step (the lens is where it would go)', len(c.sent) == n)
    # version 20: the lens given back in every mode (a recording that stopped during a step left it the movie AF's: the 4K live view after it never gave it back)
    c = follow_cam()
    for _ in range(14):
        watch(c, 1, 300, direction=0, move=False)
        if c.r32(LENS + 0x14) == 2: break
    took = c.r32(LENS + 0x14); c.call(L['stopStub'], O); after = c.r32(LENS + 0x14)
    check(f'a step straight under way when the recording stops: the lens is the movie AF\'s ({took}), given back at the stop ({after})', took == 2 and after == 0)
    c = follow_cam()
    for _ in range(14):
        watch(c, 1, 300, direction=0, move=False)
        if c.r32(LENS + 0x14) == 2: break
    c.native(LENS_QUERY, lambda c: 4); c.call(L['stopStub'], O); still = c.r32(LENS + 0x14)
    c.native(LENS_QUERY, lambda c: 0); c.w8(O + 0x6548, 0); c.call(L['monitorStub'], O, 0, 0, 0); later = c.r32(LENS + 0x14)
    check(f'  the lens still moving at the stop: kept ({still}; the camera\'s release refuses a moving lens, and the end of the move goes to whoever holds it), given back in the next standby frame, not recording ({later})', still == 2 and later == 0)
    latch_at = struct.unpack_from('<I', image, L['ctx'] + 60 - BASE)[0]
    zw = struct.unpack_from('<2I', image, L['ctx'] + 72 - BASE)
    check(f'version 24: the ZAF flag in the context (words 18, 19: {zw[0]:#x}, {zw[1]}): the 4K probe\'s byte after the 4K latch + 1 ({latch_at + 2 if latch_at else 0:#x}), bit 0, with the 4K latch; none without', zw == ((latch_at + 2, 1) if latch_at else (0, 0)))
    if latch_at:
        c = follow_cam(fps=29.98, latch=3); watch(c, 8, 8); k = 0
        while not c.sent and k < 20: watch(c, 1, 300, direction=1); k += 1
        c2 = follow_cam(fps=29.98, latch=3); watch(c2, 8, 300, direction=0)
        check(f'4K with the phase trial (latch 3): driven, far 0.335 x 300 - 3 = {(300 * 86 >> 8) - 3} ({c.sent[:1]}), near 0.42 x 300 - 3 = {(300 * 108 >> 8) - 3} ({c2.sent[:1]})',
              len(c.sent) >= 1 and c.sent[0][0] in range((300 * 86 >> 8) - 4, (300 * 86 >> 8) + 1) and c.sent[0][2] == 1 and len(c2.sent) >= 1 and c2.sent[0][0] in range((300 * 108 >> 8) - 4, (300 * 108 >> 8) + 1))
        c = follow_cam(fps=29.98, latch=3); watch(c, 8, 8); n_dead = None
        for k in range(150):
            watch(c, 1, 55, direction=1)
            if n_dead is None and ask(c)[0]: n_dead = len(c.sent)
        h = head_of(c)
        h = head_of(c)
        check(f'4K, the value 55 far whatever the lens does (AF-B): taken for dead after two steps, the lens back at full speed to where it stood ({[(m[0], m[2]) for m in c.sent]}, at {c.position}, began at 500), then the camera\'s wish to search let through (version 30, as the stock 4K row; 21 .. 29 refused it: after {n_dead} steps), nothing more; file: deads {h["gap"]["deads"]}, back {h["gap"]["dead_backs"]}, let through for dead data {h["v30"]["dead_lets"]}',
              n_dead == 3 and len(c.sent) == 3 and c.sent[2][2] == 0 and abs(c.position - 500) <= 4 and c.r32(LENS + 0x14) == 0 and h['gap']['deads'] == 1 and h['gap']['dead_backs'] == 1 and h['v30']['dead_lets'] >= 1)
        for lv in (11, 15):
            c = follow_cam(fps=29.98, latch=lv); watch(c, 8, 8); lo4 = c.position - 107; trail = []; asks = 0
            for k in range(300):
                c.k += 1; c.phase([300 + c.k % 5, 301, 299, 300, 302], REL, direction=1); before = len(c.sent); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
                for amount, speed, d in c.sent[before:]: c.position = max(lo4, c.position + (-amount if d == 1 else amount)); trail.append((amount, d, c.position))
                asks += ask(c)[0]
            check(f'  latch {lv}: far 300 whatever the lens does, the far end 107 units away (J121): taken for dead at the end, back to 500 ({trail}); then the camera\'s search let through (version 30; 21 .. 29: none) ({asks} of 300 frames)',
                  len(trail) <= 4 and abs(c.position - 500) <= 4 and asks >= 250)
        for lv in (0x0b, 0x0f):
            c = follow_cam(fps=29.98, latch=lv); c.w8(ZAF_FLAG, 1); c.mu.mem_write(L['ctx'] + 72, struct.pack('<2I', ZAF_FLAG, 1)); watch(c, 8, 8); k = 0
            while not c.sent and k < 20: watch(c, 1, 300, direction=1); k += 1
            h = head_of(c)
            check(f'4K AF-{"B" if lv == 11 else "K"} (latch {lv:#04x}, version 24: no "record only" any more), the ZAF\'s input new: far 300 driven ({c.sent[:1]}), 4K state {h["gap"]["k4"]}',
                  len(c.sent) == 1 and c.sent[0][2] == 1 and h['gap']['k4'] == 3)
        # version 24: the 4K trial at the start of a recording, the lens 200 units off the focus and the data new: how long to the focus
        for fps in (29.98, 59.96):
            c = follow_cam(fps=fps, latch=0x0b); c.w8(ZAF_FLAG, 1); c.mu.mem_write(L['ctx'] + 72, struct.pack('<2I', ZAF_FLAG, 1)); focus = c.position - 200; reach = None
            for k in range(int(3 * fps)):
                d = focus - c.position
                watch(c, 1, int(abs(d) / 0.335) if d < 0 else int(abs(d) / 0.42), direction=1 if d < 0 else 0)
                if reach is None and abs(focus - c.position) <= 6: reach = k + 1
            check(f'  latch 0x0B at {fps}, the recording begins 200 units nearer than the focus, the data new: within 6 units after {reach} frames ({reach / fps if reach else None:.2f} s; steps {[(m[0], m[2]) for m in c.sent]})',
                  reach is not None and reach / fps <= 1.0)
        # version 23: the 4K trial drives only while the 4K probe says the ZAF's input is new (context words 18, 19)
        def zcam(new):
            c = follow_cam(fps=29.98, latch=3); c.w8(ZAF_FLAG, 1 if new else 0); c.mu.mem_write(L['ctx'] + 72, struct.pack('<2I', ZAF_FLAG, 1)); return c
        c = zcam(False); watch(c, 8, 8); owners = set(); asks = []
        for k in range(60): watch(c, 1, 300, direction=1); owners.add(c.r32(LENS + 0x14)); asks.append(ask(c)[0])
        old = list(c.sent); c.w8(ZAF_FLAG, 1); k = 0
        while len(c.sent) == len(old) and k < 30: watch(c, 1, 300 + k % 5, direction=1); k += 1
        check(f'4K trial, the ZAF\'s input old (version 23): far 300 for 2 s, no step ({old}), the lens never the movie AF\'s ({owners}), the camera\'s search refused ({sum(asks)} of {len(asks)} let through: results keep coming, version 30 lets it through only when none that is not empty comes); the input new again: a step after {k} frames ({c.sent[len(old):]})',
              old == [] and 2 not in owners and sum(asks) == 0 and len(c.sent) == 1 and c.sent[0][2] == 1)
        c = zcam(True); watch(c, 8, 8); k = 0
        while not c.sent and k < 20: watch(c, 1, 300, direction=1, move=False); k += 1
        held = c.r32(LENS + 0x14); c.w8(ZAF_FLAG, 0); owners = []
        for k in range(40): watch(c, 1, 300, direction=1); owners.append(c.r32(LENS + 0x14))
        n_old = len(c.sent); asks = [ask(c)[0] for _ in range(3)]
        check(f'  a step under way ({c.sent[:1]}, the lens the movie AF\'s: {held}), then the input old: given back once the lens stands ({owners[-1]}), no further step ({n_old}), searches refused ({asks})',
              held == 2 and owners[-1] == 0 and n_old == 1 and asks == [0, 0, 0])
        # version 25: the input turns new: results count again after the lag (0.13 s) and 2 frames
        rise = {}
        for fps in (29.98, 23.976):
            c = follow_cam(fps=fps, latch=3); c.w8(ZAF_FLAG, 0); c.mu.mem_write(L['ctx'] + 72, struct.pack('<2I', ZAF_FLAG, 1)); watch(c, 20, 8); c.w8(ZAF_FLAG, 1); k = 0
            while not c.sent and k < 60: watch(c, 1, 300 + k % 5, direction=0); k += 1
            rise[fps] = (k, c.sent[:1])
        c = follow_cam(fps=29.98, latch=3); c.w8(ZAF_FLAG, 1); c.mu.mem_write(L['ctx'] + 72, struct.pack('<2I', ZAF_FLAG, 1)); watch(c, 20, 8); k = 0
        while not c.sent and k < 60: watch(c, 1, 300 + k % 5, direction=0); k += 1
        check(f'4K trial, the ZAF flag 0 -> 1, near 300 from that frame on: the first step {rise[29.98][0]} frames later at 29.98 ({rise[29.98][1]}), {rise[23.976][0]} at 23.976 (the input new all along: {k} frames at 29.98; results count again 0.13 s and 2 frames after the rise: 6 frames at 30, 5 at 24; 4K is recorded below 45 frames a second only)',
              rise[29.98][1] and rise[23.976][1] and 6 + k - 1 <= rise[29.98][0] <= 6 + k + 2 and 5 + k - 1 <= rise[23.976][0] <= 5 + k + 3)
        rr = {}
        for lv in (0x1f, 0x3f, 0x0b):
            c = follow_cam(fps=29.98, latch=lv); watch(c, 8, 8); watch(c, 9, 300, direction=0); rr[lv] = (c.sent[:1], head_of(c)['gap']['k4'])
        check(f'4K AF-R (0x1F) and AF-6 (0x3F, version 30): near 300 by their own share, 0.39 x 300 - 3 = {(300 * 100 >> 8) - 3} ({rr[0x1f][0]}, {rr[0x3f][0]}; 29: {U(300)} as FHD; 4K state {rr[0x1f][1]}, {rr[0x3f][1]}), AF-B (0x0B) by the 4K one ({rr[0x0b][0]}, {(300 * 108 >> 8) - 3}; state {rr[0x0b][1]})',
              rr[0x1f][0] and rr[0x1f][0][0][0] in range((300 * 100 >> 8) - 4, (300 * 100 >> 8) + 1) and rr[0x3f][0] == rr[0x1f][0] and rr[0x1f][1] == rr[0x3f][1] == 11
              and rr[0x0b][0] and rr[0x0b][0][0][0] in range((300 * 108 >> 8) - 4, (300 * 108 >> 8) + 1) and rr[0x0b][1] == 3)
        # version 29: the start of a 4K trial recording: the camera's opening search runs (the ZAF flag goes 1 -> 0 meanwhile), then the flag is new again
        for lv in (0x0b, 0x1f):
            c = follow_cam(fps=29.98, latch=lv); c.w8(ZAF_FLAG, 1); c.mu.mem_write(L['ctx'] + 72, struct.pack('<2I', ZAF_FLAG, 1))
            moved = []
            for k in range(30):                            # 1 s of the camera's search: focusing frames, the lens moved by the camera, the flag old from its 6th frame
                if k == 5: c.w8(ZAF_FLAG, 0)
                c.position -= 3; c.call(L['wobbleStub'], O); moved.append(len(c.sent))
            c.w8(ZAF_FLAG, 1); focus = c.position - 200; reach = None; first = None
            for k in range(90):
                d = focus - c.position
                watch(c, 1, int(abs(d) / (0.39 if lv & 0x10 else 0.335)) if d < 0 else int(abs(d) / 0.3), direction=1 if d < 0 else 0)
                if first is None and c.sent: first = k + 1
                if reach is None and abs(focus - c.position) <= 6: reach = k + 1
            check(f'  latch {lv:#04x}: no step during the camera\'s opening search ({moved[-1]}); the flag new again at its end, the lens 200 units off: first step after {first} frames ({"the rise of the flag waited for" if lv == 0x0b else "version 30: no wait for the flag in the repacked rows, the far hold of 4 frames after the rows begin anew"}), within 6 units after {reach} frames ({reach / 29.98 if reach else 0:.2f} s; {[(m[0], m[2]) for m in c.sent]})',
                  moved[-1] == 0 and first is not None and (first >= 7 if lv == 0x0b else first <= 9) and reach is not None and reach / 29.98 <= 1.0)
        # version 30: the repacked rows (0x1F, 0x3F): a result is its own freshness; an empty one (every block 0xFFFF: the 4K probe filled the input) is none
        def r4(lv=0x1f, byte=0, rel=REL):
            c = follow_cam(fps=29.98, latch=lv, rel=rel); c.w8(ZAF_FLAG, byte); c.mu.mem_write(L['ctx'] + 72, struct.pack('<2I', ZAF_FLAG, 1)); return c
        def feed4(c, seq, direction=1, asks=None):
            """one standby frame an item: a value (all five areas about it), 'E' a new empty result, None the block as it was; the frames a step went out in"""
            at = []
            for x in seq:
                c.k += 1
                if x == 'E': c.phase([0xffff] * 5, [255] * 5, direction=c.k & 1, valid=0)
                elif x is not None: c.phase([x + c.k % 7, x, x, x, x], REL, direction=direction)
                before = len(c.sent); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
                if len(c.sent) > before: at.append(c.k)
                for amount, speed, d in c.sent[before:]: c.position += -amount if d == 1 else amount
                if asks is not None: asks.append(ask(c)[0])
            return at
        c = r4(byte=0); feed4(c, [8] * 8); k0 = c.k; at = feed4(c, [300, 'E'] * 6); h = head_of(c)
        cb = follow_cam(fps=29.98, latch=0x0b); cb.w8(ZAF_FLAG, 0); cb.mu.mem_write(L['ctx'] + 72, struct.pack('<2I', ZAF_FLAG, 1)); feed4(cb, [8] * 8); atb = feed4(cb, [300, 'E'] * 6)
        check(f'version 30, 4K AF-R, the probe\'s byte "old" all along, far 300 with an empty result every other frame: stepped far {[(m[0], m[2]) for m in c.sent]} at frame {[a - k0 for a in at]} '
              f'(0.39 x 300 - 3 = {(300 * 100 >> 8) - 3}; AF-B 0x0B, the byte its gate: {cb.sent}); file: empties {h["v30"]["empties"]}, not empty {h["v30"]["fulls"]}, of them with the byte old a frame before {h["v30"]["byte_miss"]}, empty with it new {h["v30"]["byte_extra"]}',
              len(c.sent) >= 1 and c.sent[0][2] == 1 and c.sent[0][0] in range((302 * 100 >> 8) - 4, (306 * 100 >> 8) - 2) and at[0] - k0 <= 7 and cb.sent == []
              and h['v30']['empties'] >= 1 and h['v30']['fulls'] >= 14 and h['v30']['byte_miss'] >= h['v30']['fulls'] - 2 and h['v30']['byte_extra'] == 0)   # (the recording's first two results: the byte new then)
        c = r4(); feed4(c, [8] * 8); k0 = c.k; at = feed4(c, [300, 303, 'E', None, None, None, None])
        c9 = r4(); feed4(c9, [8] * 8); k9 = c9.k; at9 = feed4(c9, [300, 303, 305, None, None, None, None])
        check(f'  far 300, 303, then an empty result and nothing new: the step when the far hold is over, on the row\'s last result (the empty one is not the result standing): frame {[a - k0 for a in at]}; the same with a third result instead of the empty one: frame {[a - k9 for a in at9]}',
              len(at) == 1 and at == [a - k9 + k0 for a in at9])
        gaps = {}
        for gap in (14, 16):
            c = r4(); feed4(c, [8] * 8); k0 = c.k; at = feed4(c, [300] + ['E', None] * (gap // 2) + [303, 306], direction=0); gaps[gap] = [a - k0 for a in at]
        check(f'  near 300, then empty results for {14} / {16} frames, then 303, 306: the row lives through 14 (step at {gaps[14]}), not through 16 (RUN_GAP, 0.5 s: a new row, the step on the second result, {gaps[16]}; version 32: the repacked rows\' history ages as version 30\'s rows, 31 stepped at 18)',
              gaps[14] == [16] and gaps[16] == [19])
        asks = []; c = r4(); feed4(c, [8] * 8); k0 = c.k; feed4(c, ['E', None] * 40, asks=asks); feed4(c, [8], asks=asks); h = head_of(c)
        first = asks.index(1) if 1 in asks else None
        asks2 = []; c2 = r4(rel=[255] * 5); feed4(c2, ['E', None] * 30, asks=asks2); first2 = asks2.index(1) if 1 in asks2 else None
        check(f'  in focus (8), then only empty results (the path dead): the camera\'s search refused for 1 s, let through from frame {first} (BLIND4K, 30 frames after the last result that was not empty), refused again with a result ({asks[-1]}); only empty ones after a first result of no reliable area: let through from frame {first2}; '
              f'file: let through with the path dead {h["v30"]["blind_lets"]}, periods {h["v30"]["blind_periods"]}, frames {h["v30"]["blind_ticks"]}',
              first in (30, 31) and all(asks[first:-1]) and asks[-1] == 0 and first2 in (29, 30, 31) and h['v30']['blind_lets'] == sum(asks) and h['v30']['blind_periods'] == 1 and h['v30']['blind_ticks'] in range(48, 54))
        for name, rel in (('no reliable area', [255] * 5), ('two reliable areas', [20, 20, 200, 200, 200])):
            asks3 = []; c3 = r4(); feed4(c3, [8] * 8)
            for k in range(90):
                c3.k += 1; c3.phase([300 + c3.k % 7, 301, 302, 303, 304], rel, direction=1); c3.call(L['monitorStub'], O, 0x11, 0x22, 0); asks3.append(ask(c3)[0])
            g = head_of(c3)['gap']
            check(f'  results that are not empty keep coming, of {name}, far 300, for 3 s: the camera\'s search never let through ({sum(asks3)}), as FHD: the module\'s own rules for data gone (ways back {g["backs"]}, without evidence {g["lates"]}, by one or two areas {g["sporadics"]}, sweep steps {g["sweeps"]})', sum(asks3) == 0)
        rr5 = {}
        for lv in (0x1f, 0x5f):
            c = follow_cam(fps=29.98, latch=lv); watch(c, 8, 8); watch(c, 9, 300, direction=0); rr5[lv] = (c.sent[:1], head_of(c)['gap']['k4'])
        check(f'  latch 0x5F (AF-M, bit 6 the memory rate) read as 0x1F: {rr5[0x5f]} / {rr5[0x1f]}', rr5[0x5f] == rr5[0x1f] and rr5[0x1f][1] == 11)
        t = h['ticks']
        check(f'  the tick log: one entry a frame ({len(t)} of {h["v30"]["tlog_n"]}), the empty result as such ({sum(1 for e in t if e["kind"] == 4)}; 40 alike in a row are one), usable ones ({sum(1 for e in t if e["kind"] == 1)}, and {sum(1 for e in t if e["kind"] == 6)} before results count again), the decisions (let through {sum(1 for e in t if e["decision"] == 1)}, refused {sum(1 for e in t if e["decision"] == 2)}), the frames without usable data ({sum(e["blind"] for e in t)}), the focusing frame ({sum(e["search"] for e in t)}), why no step went out: {sorted({read_quick.TICK_GATES[e["gate"]] for e in t if not e["search"]})}',
              len(t) == h['v30']['tlog_n'] == 1 + 8 + 81 and sum(1 for e in t if e['kind'] == 4) == 1 and sum(1 for e in t if e['kind'] in (1, 6)) == 1 + 8 + 1   # (empty blocks alike are one new one: the module cannot tell them from no call; results right after the search: 6)
              and sum(1 for e in t if e['decision'] == 1) == h['v30']['blind_lets'] and sum(1 for e in t if e['decision'] == 2) == 81 - h['v30']['blind_lets'] and sum(e['search'] for e in t) == 1 and all(e['gate'] != 0 for e in t))
        asks = []; c = r4(0x3f); feed4(c, [8] * 8); feed4(c, [8] * 100, asks=asks)
        check(f'  AF-6 (0x3F) in focus, a usable result every frame for 100 frames: the camera\'s search refused every time (NO_FALLBACK as 29: {sum(asks)} let through)', sum(asks) == 0)
        c = follow_cam(fps=29.98, latch=0); watch(c, 8, 8); watch(c, 9, 300, direction=0)
        c0 = follow_cam(fps=29.98); watch(c0, 8, 8); watch(c0, 9, 300, direction=0)
        check(f'  latch 0 (FHD) at 29.98: followed as without a latch ({c.sent} / {c0.sent})', len(c.sent) >= 1 and c.sent == c0.sent)
        c = follow_cam(fps=59.96, latch=3); watch(c, 8, 8); n = len(c.sent); watch(c, 150, 55, direction=1)
        check(f'  the same in FHD (latch set, 59.96: the camera records FHD): no such rule, the steps go on ({len(c.sent) - n})', len(c.sent) - n >= 3)
        # version 31: the rules of the repacked rows (A, B, T, the rest trim, the scatter factor, the history), each on its own
        U4 = lambda v: (v * 100 >> 8) - 3                                   # units_for in the repacked rows (share 0.39, less BACKLASH)
        def feed5(c, seq, asks=None):
            """feed4 with signed values (nearer +, farther -; 0 in focus): the frames a step went out in"""
            at = []
            for x in seq:
                if x is None: at += feed4(c, [None], asks=asks)
                else: at += feed4(c, [abs(x)], direction=1 if x < 0 else 0, asks=asks)
            return at
        def v31(c):
            h = head_of(c); return h, h.get('v31') or {}
        c = r4(); feed5(c, [0] * 24); k0 = c.k; at = feed5(c, [70] * 6); h, w = v31(c)
        rec = [r for r in read_quick.parse(c.written)[1] if r['phase_of_step'] == read_quick.STANDBY and r['marks'] & 128]
        LZ = lambda k: (148 if k < 16 else 92) / k ** 0.5                  # the ladder's threshold at k (factor 1)
        check(f'version 32, the ladder L: in focus (0), then near 70: no step on 4 results (70 < {LZ(4):.0f} at k = 4), a step on the 5th (70 >= {LZ(5):.0f} at k = 5), sized by that mean less '
              f'0.15 x threshold^2 / mean (61, {U4(61)} units: {[(m[0], m[2]) for m in c.sent]} at {[a - k0 for a in at]}); file: kind L ({w.get("kinds")}), the step list ({w.get("step_list")}), '
              f'the standby record (steps_in_climb {[r["steps_in_climb"] for r in rec]}: kind 4 | factor 256 << 4), the tick log ({[e.get("rule") for e in h["ticks"] if e.get("rule")]})',
              [a - k0 for a in at][:1] == [5] and c.sent[0][0] == U4(61) and c.sent[0][2] == 0 and w['kinds']['L'] == 1 and w['steps'] == len(c.sent)
              and w['step_list'][0]['kind'] == 4 and w['step_list'][0]['k'] == 4 and w['step_list'][0]['fac'] == 256 and rec[0]['steps_in_climb'] == 4 | 256 << 4
              and [e.get('rule') for e in h['ticks'] if e.get('rule')][:1] == ['L'])
        c = r4(); feed5(c, [0] * 24); k0 = c.k; at = feed5(c, [70, 0] * 12); h, w = v31(c)
        check(f'  near 70 every other result: the readings\' own scatter (|differences| 70: factor 70 / 0.954 / 37 = 1.98, {w["fac_last"] / 256:.2f}) lifts the ladder (k = 16: 23 x 1.98 = 46 > 35): no step ({c.sent})',
              c.sent == [] and 495 <= w['fac_last'] <= 520)
        c = r4(); feed5(c, [0] * 24); k0 = c.k; at = feed5(c, [-120, -125]); h, w = v31(c)
        check(f'  rule A: far 120, 125: a step on the second, sized as before (the later, at most twice the one before: {U4(125)}): {[(m[0], m[2]) for m in c.sent]} at {[a - k0 for a in at]}, kind {w["kinds"]}',
              [a - k0 for a in at] == [2] and c.sent[0][2] == 1 and c.sent[0][0] == U4(125) and w['kinds']['A'] == 1)
        c = r4(); feed5(c, [0] * 24); k0 = c.k; feed5(c, [70] * 5); n1 = len(c.sent); k1 = c.k; at = feed5(c, [0] * 10 + [60, 60, 60]); h, w = v31(c)
        c2 = r4(); feed5(c2, [0] * 24); feed5(c2, [70] * 5); feed5(c2, [0] * 50); k2 = c2.k; at2 = feed5(c2, [60, 60, 60, 0, 0])
        c3 = r4(); feed5(c3, [0] * 24); feed5(c3, [70] * 5); k3 = c3.k; at3 = feed5(c3, [0] * 10 + [35, 35, 35, 0])
        check(f'  rule T: after that step, within 1.5 s, near 60 three times: a step on the third (version 33: 3 in a row), sized by the smallest, the whole of it (the same way as the step before: {(60 * 100 >> 8)}; '
              f'{[(m[0], m[2]) for m in c.sent[n1:]]} at {[a - k1 for a in at]}; kinds {w["kinds"]}); 35 three times: none (40) ({c3.sent[1:]}); 60 three times 50 frames (1.7 s) after the step: none ({c2.sent[1:]})',
              n1 == 1 and [a - k1 for a in at] == [13] and c.sent[n1][0] == 60 * 100 >> 8 and c.sent[n1][2] == 0 and w['kinds']['T'] == 1 and len(c2.sent) == 1 and len(c3.sent) == 1)
        c = r4(); feed5(c, [0] * 24); k0 = c.k; at = feed5(c, [20] * 24); h, w = v31(c)
        check(f'  a small defocus: in focus, then near 20 (8 lens units): the long windows (92 / sqrt(k) from k = 16) take it when 22 of 20 are in (20 >= 19.6), a small step (< FOLLOW_FROM, '
              f'sent as version 31\'s rest trim was) of that mean less its bias (18, {U4(18)} units: {[(m[0], m[2]) for m in c.sent]} at {[a - k0 for a in at]}, kinds {w["kinds"]})',
              [a - k0 for a in at][:1] == [22] and c.sent[0][0] == U4(18) and c.sent[0][2] == 0 and w['kinds']['L'] == 1)
        c = r4(); feed5(c, [0] * 2 + [90, 0] * 7); k0 = c.k; at = feed5(c, [70] * 5); h, w = v31(c)
        check(f'  the scatter factor: after readings of 90 and 0 in turn (|differences| 90: 94 / 37 = 2.55), the same five results of near 70 send nothing ({c.sent}); file: the factor last {w["fac_last"] / 256:.2f}, largest {w["fac_max"] / 256:.2f}',
              c.sent == [] and 630 <= w['fac_max'] <= 660 and w['fac_last'] >= 400)
        c = r4(); feed5(c, [0] * 2 + [45, -45] * 20); k0 = c.k; at = feed5(c, [70] * 5); h, w = v31(c)
        check(f'  ... and readings of +-45 in turn too (version 33: no sign-flip rule, 32 read them as 1): factor {w["fac_max"] / 256:.2f}, the five near 70 send nothing ({c.sent})',
              c.sent == [] and 630 <= w['fac_max'] <= 660)
        rng = random.Random(5); fr = {}
        for sd in (50, 65, 74):
            fs = []
            for rep_ in range(8):
                c = r4(); feed5(c, [int(round(rng.gauss(0, sd))) for _ in range(19)]); h, w = v31(c); fs.append(w['fac_last'] / 256)
            fr[sd] = sum(fs) / len(fs)
        check(f'  the factor reads about sd / 37 for Gaussian readings at rest (17 differences, the mean of 8 runs): sd 50 {fr[50]:.2f} (1.35), 65 {fr[65]:.2f} (1.76), 74 {fr[74]:.2f} (2.00)',
              all(abs(fr[sd] - sd / 37) <= 0.15 * sd / 37 for sd in fr))
        c = r4(); feed5(c, [0] * 2 + [90, 0] * 7); k0 = c.k; at = feed5(c, [-130, -130]); h, w = v31(c)
        c2 = r4(); feed5(c2, [0] * 54); at2 = feed5(c2, [-130, -130])
        check(f'  ... and two far 130 (A at 100 x the factor): none after the scatter ({c.sent}), a step without it ({c2.sent}); the factor never below 1 ({w["fac_last"]})', c.sent == [] and len(c2.sent) == 1 and w['fac_last'] >= 256)
        # version 32: the review's findings
        def deadrun(value, sd, n=300, seed=3, recede=False):
            """version 33: far `value` (+- sd) whatever the lens does (recede: the subject goes away at the steps' pace, the reading is the true defocus); (steps, |travel|, end - start, searches let through, deads)"""
            c = r4(byte=1); feed5(c, [0] * 30); p0 = c.position; rng = random.Random(seed); asks = 0; travel = 0; goal = [p0 - value * 0.39]
            for k in range(n):
                v = (-value if not recede else int(round((goal[0] - c.position) / 0.39))) + (rng.gauss(0, sd) if sd else 0); v = int(round(v))
                if recede: goal[0] -= 0.5                                  # (15 units a second away)
                c.k += 1; c.phase([abs(v) + c.k % 3, abs(v), abs(v), abs(v), abs(v)], REL, direction=1 if v < 0 else 0); before = len(c.sent); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
                for amount, speed, d in c.sent[before:]: c.position += -amount if d == 1 else amount; travel += amount
                asks += ask(c)[0]
            h = head_of(c)
            return len(c.sent), travel, c.position - p0, asks, h['gap']['deads'], (abs(c.position - goal[0]) if recede else None)
        dd = {v: deadrun(v, 0) for v in (55, 120, 150)}
        check(f'version 33, dead data in the repacked rows (far 55 / 120 / 150 whatever the lens does, 10 s): taken for dead after two steps, the lens back near where it began, the search let through '
              f'(steps, travel, end - start, let through of 300, deads): {dd} (32: far 55 walked 433 units, far 120 1009, none let through)',
              all(d[4] >= 1 and abs(d[2]) <= 10 and d[3] >= 200 and d[0] <= 6 for d in dd.values()))
        dn = {v: [deadrun(v, 37, seed=s0) for s0 in range(6)] for v in (55, 120, 150)}
        check(f'  ... the same with sd 37: far 120 / 150 taken for dead in every run, the search let through; far 55 (version 34: a soft verdict first, then the probe: none of 6 taken for dead, 33: 3 of 6) walks at most 700 units in 10 s ((travel, let through, deads) per run: ' + str({v: [(d[1], d[3], d[4]) for d in dn[v]] for v in dn}) + ')',
              all(d[4] >= 1 and d[3] >= 30 for v in (120, 150) for d in dn[v]) and all(d[1] <= 700 for d in dn[55]))   # (far 55: small steps, a miss on two means of 2 is not certain; README)
        def slower(seed):
            """a subject going away at half the pace of the steps: the reading after each step falls by half of what the step is worth"""
            c = r4(byte=1); feed5(c, [0] * 30); rng = random.Random(seed); goal = c.position - 30; last = len(c.sent)
            for k in range(240):
                if len(c.sent) > last:
                    for amount, speed, d in c.sent[last:]: goal += (-amount if d == 1 else amount) / 2
                    last = len(c.sent)
                v = int(round((goal - c.position) / 0.39 + rng.gauss(0, 10)))
                c.k += 1; c.phase([abs(v) + c.k % 3, abs(v), abs(v), abs(v), abs(v)], REL, direction=1 if v < 0 else 0); before = len(c.sent); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
                for amount, speed, d in c.sent[before:]: c.position += -amount if d == 1 else amount
                goal -= 0.15
            return head_of(c)['gap']['deads'], len(c.sent)
        sl = [slower(s0) for s0 in (21, 22, 23)]
        check(f'  a subject going away so that the reading falls by about half of what each step is worth: never taken for dead (deads, steps): {sl}', all(d == 0 and n >= 2 for d, n in sl))
        c = r4(); st = c.r32(struct.unpack_from('<I', image, L['ctx'] + 4 - BASE)[0]); hb = c.r32(st + 0x20); t0 = c.r32(st + hb - 4); feed5(c, [0] * 5); t1 = c.r32(st + hb - 4)
        check(f'version 32: the tick counter mirrored into the header\'s last word (state + header_bytes - 4 = + {hb - 4:#x}; magic {c.r32(st):#x}, version {c.r32(st + 4)}): {t0} -> {t1} over 5 frames', c.r32(st) == 0x51414656 and c.r32(st + 4) == 36 and t1 == t0 + 5 and hb - 4 == 0x4330)   # (README: + 0x4330; version 35: + 0x41E0; version 33: + 0x4198)
        c = r4(); feed5(c, [0] * 24); k0 = c.k
        for k in range(8): c.k += 1; c.phase([20, 25 + k % 3, 300, 310, 320], REL, direction=1); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
        for k in range(4): c.k += 1; c.phase([20, 22 + k % 3, 25, 300, 310], REL, direction=1); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
        check(f'version 32: far 300 with two areas still on the subject (here_still) x 8, then the subject in focus at 25 in three areas: no step, as version 30 (31 sent 49 far): {c.sent}', c.sent == [])
        c = r4(); feed5(c, [0] * 8)
        for k in range(60):
            c.k += 1; c.phase([max(0, 300 - 5 * k) + k % 3] + [max(0, 300 - 5 * k)] * 4, REL, direction=0); c.w32(LENS + 0x14, 2); c.call(L['wobbleStub'], O)
        c.w32(LENS + 0x14, 0); k0 = c.k; at = feed5(c, [70] * 12); h, w = v31(c)
        check(f'  a search of 60 focusing frames with the value ramping 300 .. 0, then near 70: a step (the search\'s results feed neither the history nor the scatter: factor {w["fac_max"] / 256:.2f}; 31 sent nothing): {[(m[0], m[2]) for m in c.sent]} at {[a - k0 for a in at]}',
              len(c.sent) >= 1 and c.sent[0][2] == 0 and w['fac_max'] == 256)
        c = r4(); feed5(c, [0] * 24); feed5(c, [120])
        for k in range(300): c.k += 1; c.phase([50 + k % 5, 50, 50, 50, 50], [200] * 5, direction=0); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
        at = feed5(c, [110]); at2 = feed5(c, [112])
        check(f'  near 120, 10 s of results without a reliable area, near 110: no step on that one result (the history ages: RUN_GAP; 31 stepped 39), a step on the next ({at} {[(m[0], m[2]) for m in c.sent]})', at == [] and len(at2) == 1)
        c = r4(); feed5(c, [0] * 24); k0 = c.k
        for k in range(6): c.k += 1; c.phase([300 + k, 300, 300, 300, 300], REL, direction=0, dirs=31); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
        c2 = r4(); feed5(c2, [0] * 24)
        for k in range(2): c2.k += 1; c2.phase([300 + k, 300, 300, 300, 300], REL, direction=0, dirs=0b00011); c2.call(L['monitorStub'], O, 0x11, 0x22, 0)
        h, w = v31(c)
        check(f'  the way: + 0x11 near, all five areas\' own bits far: far ({[(m[0], m[2]) for m in c.sent]}; the tick log\'s way source "bits against + 0x11": {sum(1 for e in h["ticks"] if e.get("dsrc") == 2)}); two of five far: near, as + 0x11 ({[(m[0], m[2]) for m in c2.sent]})',
              len(c.sent) >= 1 and c.sent[0][2] == 1 and len(c2.sent) == 1 and c2.sent[0][2] == 0 and sum(1 for e in h['ticks'] if e.get('dsrc') == 2) >= 2)
        def g1(lv, rel, dirs, d11, v10, n=6, value=300):
            c = r4(lv) if lv in (0x1f, 0x3f) else follow_cam(fps=29.98, latch=lv)
            if lv in (0x1f, 0x3f): feed5(c, [0] * 24)
            else: watch(c, 8, 8)
            k0 = c.k if hasattr(c, 'k') else 0; at = []
            for k in range(n):
                c.k = getattr(c, 'k', 0) + 1; c.phase([value + k % 3] + [value] * 4, rel, direction=d11, valid=v10, dirs=dirs); before = len(c.sent); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
                if len(c.sent) > before: at.append(c.k - k0)
            return [(m[0], m[2]) for m in c.sent], at, c
        for lv in (0x1f, 0x3f):
            ref = g1(lv, REL, 0, 0, 1)[:2]; z0 = g1(lv, REL, 0, 0, 0)[:2]; z1 = g1(lv, REL, 0, 1, 0)
            h = head_of(z1[2])
            check(f'version 33, latch {lv:#04x}: five usable areas near 300 with the camera\'s + 0x10 = 0 (+ 0x11 = 0 / 1): used as with + 0x10 = 1 ({z0} / {z1[:2]} against {ref}); counted in the file ({h.get("v31", {}).get("cam0")})',
                  z0 == ref and z1[:2] == ref and len(ref[0]) >= 1 and h['v31']['cam0'] >= 6)
        R4T = [10, 20, 30, 40, 200]
        tie = {d11: g1(0x1f, R4T, 0b00011, d11, 1)[0][:1] for d11 in (0, 1)}
        tie2 = {d11: g1(0x1f, [40, 30, 20, 10, 200], 0b00011, d11, 1)[0][:1] for d11 in (0, 1)}
        one = {d11: head_of(g1(0x1f, [10, 200, 200, 30, 200], 0b00001, d11, 1)[2])['ticks'][-1]['value'] for d11 in (0, 1)}       # (version 34: two areas send no step: the way from the tick log, far -)
        eq = {d11: head_of(g1(0x1f, [20, 200, 200, 200, 20], 0b10000, d11, 1)[2])['ticks'][-1]['value'] for d11 in (0, 1)}
        check(f'  a 2:2 tie of the areas\' bits: the way of the most reliable area, whatever + 0x11 says (areas 0, 1 far, 2, 3 near; reliabilities 10 .. 40: far {tie}; 40 .. 10: near {tie2}); '
              f'a 1:1 tie at two areas likewise (the tick log\'s reading, far -: {one}); equal reliabilities: the higher block (block 4 far: {eq})',
              all(v and v[0][1] == 1 for v in tie.values()) and all(v and v[0][1] == 0 for v in tie2.values()) and all(v < 0 for v in one.values()) and all(v < 0 for v in eq.values()))
        nn = g1(0x1f, [200] * 5, 31, 1, 1)
        check(f'  no usable area: as before, no step ({nn[0]})', nn[0] == [])
        inv = {lv: g1(lv, REL, 0, 0, 0)[0] for lv in (0x00, 0x01, 0x0b)}
        check(f'  latch 0x00 / 0x01 / 0x0B: + 0x10 = 0 keeps a result invalid, as before (no step: {inv})', all(v == [] for v in inv.values()))
        c = follow_cam(fps=29.98, latch=0x0b); watch(c, 8, 8)
        for k in range(2): c.phase([300 + k, 300, 300, 300, 300], REL, direction=0, dirs=31); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
        c0 = follow_cam(fps=29.98, latch=0x0b); watch(c0, 8, 8)
        for k in range(2): c0.phase([300 + k, 300, 300, 300, 300], REL, direction=0, dirs=0); c0.call(L['monitorStub'], O, 0x11, 0x22, 0)
        check(f'  AF-B (0x0B, not repacked): the areas\' bits are not read ({c.sent} / {c0.sent})', c.sent == c0.sent)
        rr6 = {}
        for lv in (0x1f, 0x13, 0x9f):
            c = follow_cam(fps=29.98, latch=lv); watch(c, 8, 8); watch(c, 9, 300, direction=0); rr6[lv] = head_of(c)['gap']['k4']
        check(f'  k4 bit 3 by the probe\'s own test, (latch & 0x1F) == 0x1F: 0x1F {rr6[0x1f]}, 0x13 {rr6[0x13]} (not repacked), 0x9F {rr6[0x9f]}', rr6[0x1f] == 11 and rr6[0x13] == 3 and rr6[0x9f] == 11)
        c = r4(); feed5(c, [0] * 24); feed5(c, [70] * 4); searched(c); k0 = c.k; at = feed5(c, [70] * 14); h = head_of(c)
        tk = [e['kind'] for e in h['ticks']][-14:]
        last6 = max(i for i in range(at[0] - k0) if tk[i] == 6) if at and 6 in tk[:at[0] - k0] else -1
        check(f'  the history begins anew at the end of a search: four near 70 before it, 70 again after: the step on the 5th result counted after the wait ({[a - k0 for a in at]}; tick kinds after the search {tk}: 6 = taken before results count again)',
              len(at) >= 1 and last6 >= 0 and sum(1 for x in tk[last6 + 1:at[0] - k0] if x == 1) == 5)
        c = r4(); feed5(c, [0] * 24); feed5(c, [70] * 5); n1 = len(c.sent); k1 = c.k; at = feed5(c, [70] * 12); h, w = v31(c)
        tk = [e['kind'] for e in h['ticks']][-12:]
        last6 = max(i for i in range(at[0] - k1) if tk[i] == 6) if at and 6 in tk[:at[0] - k1] else -1
        check(f'  ... and after every send: the L step, then 70 on: the next step (T, {w["kinds"]}) on the 3rd result counted after the wait (version 33: 3 in a row, and none before the last step is judged on 2 results; 32: the 2nd) ({[a - k1 for a in at]}; tick kinds {tk})',
              n1 == 1 and len(at) >= 1 and last6 >= 0 and sum(1 for x in tk[last6 + 1:at[0] - k1] if x == 1) == 3 and w['kinds']['T'] == 1)
        for lv, fps in ((0x00, 29.98), (0x01, 29.98), (0x0b, 29.98), (0x1f, 59.96)):
            c = follow_cam(fps=fps, latch=lv); c.w8(ZAF_FLAG, 1); c.mu.mem_write(L['ctx'] + 72, struct.pack('<2I', ZAF_FLAG, 1)); feed5(c, [0] * 24 + [70] * 6 + [0] * 30 + [20] * 30); h, w = v31(c)
            rows = read_quick.parse(c.written)[1]
            check(f'  latch {lv:#04x} at {fps}: none of these rules (the file: the repacked rows\' part {w or "absent"}, steps_in_climb of standby records {sorted({r["steps_in_climb"] for r in rows if r["phase_of_step"] == read_quick.STANDBY})}; the steps {[(m[0], m[2]) for m in c.sent]})',
                  not w and all(r['steps_in_climb'] == 0 for r in rows if r['phase_of_step'] == read_quick.STANDBY and (lv & 1 and fps < 45)))   # (version 36: FHD rows' standby records carry the FHD rest rule's step kind | factor << 4)   # (version 33: the reader shows the repacked rows' part only for them)
        # ---- version 33, the test-only commit: what the earlier reviews' mutants could change unseen (none of this changes the module)
        def sl(c):
            """(the file of this recording) the step list, the tick log, the standby records, the header"""
            h, w = v31(c); rows = read_quick.parse(c.written)[1]
            return h, w, w.get('step_list', []), h.get('ticks', []), [r for r in rows if r['phase_of_step'] == read_quick.STANDBY]
        def seq_world(c, n, goal, at=None):
            """n frames of results that follow the lens: the reading is (goal - lens) / 0.39, nearer +; the frames (c.k) steps went out in"""
            at = [] if at is None else at
            for _ in range(n):
                v = int(round((goal - c.position) / 0.39))
                c.k += 1; c.phase([abs(v) + c.k % 3, abs(v), abs(v), abs(v), abs(v)], REL, direction=1 if v < 0 else 0)
                before = len(c.sent); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
                if len(c.sent) > before: at.append(c.k)
                for amount, speed, d in c.sent[before:]: c.position += -amount if d == 1 else amount
            return at
        # A at exactly 100 (>=), L not before 3 results
        c = r4(); feed5(c, [0] * 24); k0 = c.k; at = feed5(c, [-100, -100])
        c2 = r4(); feed5(c2, [0] * 24); at2 = feed5(c2, [90, 120, None, None])
        check(f'version 33 (tests): rule A at exactly 100 twice far steps ({[(m[0], m[2]) for m in c.sent]}); near 90, 120 (no A, the ladder needs 3 results) nothing ({c2.sent})',
              len(c.sent) == 1 and c.sent[0][2] == 1 and c2.sent == [])
        # T sized by the smallest of its three
        c = r4(); feed5(c, [0] * 24); feed5(c, [70] * 5); n1 = len(c.sent); feed5(c, [0] * 10 + [75, 60, 65])
        check(f'  rule T sized by the smallest of its three results (75, 60, 65: {(60 * 100 >> 8)} units, the same way as the step before): {[(m[0], m[2]) for m in c.sent[n1:]]}',
              len(c.sent) == n1 + 1 and c.sent[n1][0] == 60 * 100 >> 8)
        # the history: cleared by a send even with no result taken while the lens moved; at a search's end even with none in the wait after it
        c = r4(); feed5(c, [0] * 24); feed5(c, [70] * 5); n1 = len(c.sent); feed5(c, [None] * 12); k1 = c.k; at = feed5(c, [70] * 4)
        check(f'  the history begins anew at a send (no new result while the lens moved): the next step (T) on the 3rd new result, not the 1st ({[a - k1 for a in at]})', n1 == 1 and at[:1] == [k1 + 3])
        c = r4(); feed5(c, [0] * 24); feed5(c, [70] * 4); searched(c); feed5(c, [None] * 8); k0 = c.k; at = feed5(c, [70] * 6)
        check(f'  ... and at a search\'s end (no new result in the wait after it): the step on the 5th new result, not the 1st ({[a - k0 for a in at]})', at[:1] == [k0 + 5])
        c = r4(); feed5(c, [0] * 24); feed5(c, [120]); feed5(c, [None] * 20); at = feed5(c, [110]); at2 = feed5(c, [112])
        check(f'  ... and after a gap of 20 frames (more than RUN_GAP, 15 at 30): no A on one result after it ({at}), a step on the next ({at2})', at == [] and len(at2) == 1)
        # S1: the rest trim's mean dies with a newer result
        def s1(few):
            c = r4(); feed5(c, [0] * 24); c.w8(O + 0x85cb, 1); feed5(c, [20] * 24)             # (a search asked for: follow waits; the small L is computed, not sent)
            if few: c.k += 1; c.phase([20 + c.k % 3, 20, 20, 20, 20], [20, 20, 200, 200, 200], direction=0); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
            c.w8(O + 0x85cb, 0); feed5(c, [None] * 6); return c.sent
        a, b = s1(False), s1(True)
        check(f'  the rest trim\'s mean only from the newest result: computed while a search was asked for, sent once allowed ({a}); with a newer result of two areas in between, not sent ({b})', len(a) == 1 and b == [])
        # S2 and the hold: a step of no rule (one or two areas) carries k 0, and does not go out while the step before waits for its judgement
        c = r4(); feed5(c, [0] * 24); feed5(c, [70] * 5); n1 = len(c.sent); t1 = c.k
        for k in range(45):
            c.k += 1; c.phase([150 + c.k % 3, 151, 150, 150, 150], [20, 20, 200, 200, 200], direction=0); before = len(c.sent); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
            if len(c.sent) > before: break
        h, w, st, tk, sb = sl(c)
        check(f'  one or two areas near 150 right after an L step: no step in {c.k - t1} frames (version 34: one or two areas never move the lens in these rows; 33 sent a step of no rule after the judgement\'s wait, 16 frames) ({st})',
              len(c.sent) == n1 and c.k - t1 == 45 and st[0]['k'] == 4)
        # the step list against what was sent; the tick log; standby records without a step carry no kind
        c = r4(); feed5(c, [0] * 24); feed5(c, [70] * 5); feed5(c, [0] * 10 + [75, 60, 65]); feed5(c, [0] * 40); feed5(c, [-120, -125]); h, w, st, tk, sb = sl(c)
        sent = [(m[0], m[2]) for m in c.sent]
        check(f'  the step list: tick (the tick log\'s frame where the step went out), way, units, kind, k for each step ({st} against {sent}); standby records without a step have no kind; the tick log\'s why codes ({sorted({e.get("why") for e in tk})})',
              len(st) == len(sent) == 3 and all(e['units'] == u and e['way'] == ('far' if d else 'near') for e, (u, d) in zip(st, sent)) and [e['kind'] for e in st] == [4, 3, 1]
              and [e['k'] for e in st] == [4, 2, 2] and all(tk[e['tick'] - 1]['gate'] == 0 for e in st)
              and all(r['steps_in_climb'] & 15 == 0 for r in sb if not r['marks'] & 128) and {1, 2} <= {e.get('why') for e in tk})
        # the guard against hunting
        def guard_run(gap=0, second=-18, third=None, gap2=0, getc=False):
            c = r4(); feed5(c, [0] * 24); g = c.position + 18; at = seq_world(c, 30, g)
            if gap: at += seq_world(c, gap, c.position)          # (in focus meanwhile)
            g = c.position + second; at += seq_world(c, 40, g)
            if third is not None:
                if gap2: at += seq_world(c, gap2, c.position)
                g = c.position + third; at += seq_world(c, 40, g)
            if getc: return c                                      # (the recording still running)
            h, w, st, tk, sb = sl(c)
            i = next((i for i in range(1, len(st)) if st[i]['way'] != st[i - 1]['way']), None)   # (the first reversal)
            return st, w['kinds']['guard'], i
        st, gr, i = guard_run()
        check(f'  the guard: a small step (under 15 units) the other way within 3 s of a small one: raised once, the reversing step\'s factor x guard 320 (x 1.25; steps (units, way, factor x guard, k) {[(e["units"], e["way"], e["fac"], e["k"]) for e in st]}, raises {gr})',
              gr == 1 and i and st[i - 1]['units'] < 15 and st[i]['units'] < 15 and st[i - 1]['fac'] == 256 and st[i]['fac'] == 320)
        st, gr, i = guard_run(gap=40)
        check(f'  ... also with 40 frames in focus between (within 3 s): raised ({gr}, {[(e["units"], e["way"], e["fac"]) for e in st]})', gr == 1)
        st, gr, i = guard_run(gap=100)
        check(f'  ... not with 100 frames between (more than 3 s): not raised ({gr}, {[(e["units"], e["way"], e["fac"]) for e in st]})', gr == 0 and i)
        c = guard_run(getc=True); feed5(c, [0] * 30); k0 = c.k; at = feed5(c, [95] * 6); h, w, st, tk, sb = sl(c)
        c2 = r4(); feed5(c2, [0] * 24); k2 = c2.k; at2 = feed5(c2, [95] * 6)
        check(f'  ... and it multiplies the thresholds: near 95 x 6 steps on the 4th result with the guard at x 1.25 (148 / sqrt 3 x 1.25 = 107 > 95; {[a - k0 for a in at]}, factor x guard {st[-1]["fac"]}), on the 3rd without ({[a - k2 for a in at2]})',
              at[:1] == [k0 + 4] and st[-1]['fac'] == 320 and at2[:1] == [k2 + 3])
        st, gr, i = guard_run(third=18, gap2=160)
        st2, gr2, i2 = guard_run(third=18, gap2=100)
        check(f'  ... and falls by a notch 5 s after it rose: 160 frames later the next step\'s factor x guard is back at 256 ({[e["fac"] for e in st]}), 100 frames later still 320 ({[e["fac"] for e in st2]})',
              i and i2 and len(st) > i + 1 and st[i + 1]['fac'] == 256 and len(st2) > i2 + 1 and st2[i2 + 1]['fac'] == 320)
        c = r4(); feed5(c, [0] * 24); feed5(c, [70] * 5); seq_world(c, 40, c.position - 30); h, w, st, tk, sb = sl(c)
        check(f'  ... not for steps of 15 units and more (L both; (units, way, kind) {[(e["units"], e["way"], e["kind"]) for e in st]}, raises {w["kinds"]["guard"]})',
              len(st) >= 2 and st[0]['units'] >= 15 and st[1]['units'] >= 15 and st[1]['way'] != st[0]['way'] and st[0]['kind'] == st[1]['kind'] == 4 and w['kinds']['guard'] == 0)   # (A steps: 36 units at least, so free by their size too)
        c = r4(); feed5(c, [0] * 24); facs = []
        for r in range(9): seq_world(c, 50, c.position + (18 if r % 2 == 0 else -18))
        h, w, st, tk, sb = sl(c)
        check(f'  ... at most x 3 (768): to and fro by 18 units, factor x guard of the steps {[e["fac"] for e in st]}, raises {w["kinds"]["guard"]}', max(e['fac'] for e in st) == 768 and w['kinds']['guard'] >= 5)
        # + 0x11 above 1 with usable areas: ignored, the result is used (the review of 3fa80726, SF1: pinned as it is)
        c = r4(); feed5(c, [0] * 24); at = []
        for k in range(2): c.k += 1; c.phase([300 + k, 300, 300, 300, 300], REL, direction=2, dirs=0); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
        check(f'  + 0x11 = 2 (not a way) with five usable areas, bits near: used, a step near ({[(m[0], m[2]) for m in c.sent]})', len(c.sent) == 1 and c.sent[0][2] == 0)
        # the way from the used areas' bits only
        c = r4(); feed5(c, [0] * 24); c.k += 1; c.phase([50, 52, 51, 50, 50], [20, 20, 200, 200, 200], direction=0, dirs=0b11100); c.call(L['monitorStub'], O, 0x11, 0x22, 0); h, w, st, tk, sb = sl(c)
        check(f'  the way from the used areas\' bits only (two used near, three unreliable far): the tick log\'s reading near ({tk[-1]["value"]})', tk[-1]['value'] > 0)
        # the judgement on the means: data alternating far 40 / 70 whatever the lens does is taken for dead (a single result, or the value at the step, against them would not)
        c = r4(byte=1); feed5(c, [0] * 30); asks = 0; p0 = c.position
        for k in range(300):
            v = 60 if k % 2 else 200
            c.k += 1; c.phase([v + c.k % 3, v, v, v, v], REL, direction=1); b = len(c.sent); c.call(L['monitorStub'], O, 0x11, 0x22, 0); asks += ask(c)[0]
            for amount, speed, d in c.sent[b:]: c.position += -amount if d == 1 else amount
        h = head_of(c)
        check(f'  the judgement on means (2 before the step, 2 after it; the dead value of up to 16): far 200 / 60 in turn whatever the lens does is taken for dead and stays so, the lens back where it began, the search let through '
              f'(steps {[(m[0], m[2]) for m in c.sent]}, end - start {c.position - p0}, deads {h["gap"]["deads"]}, let through {asks} of 300)', h['gap']['deads'] == 1 and len(c.sent) <= 5 and abs(c.position - p0) <= 4 and asks >= 230 and h.get('v34', {}).get('softs') == 1 and h.get('v34', {}).get('probes') == 1 and h['gap']['dead_backs'] == 1)   # (the probe is not a way back from dead data)   # (version 34: soft verdict, one more step, the probe back, dead: 5 steps)
        def spiky(after, n=300, wait=15):
            """far 130 whatever the lens does; after the second step no new result for `wait` frames, then the two of `after`, then 130 again: (steps, deads, end - start)"""
            c = r4(byte=1); feed5(c, [0] * 30); p0 = c.position; q = []; quiet = 0
            for k in range(n):
                if quiet: quiet -= 1; v = None
                else: v = q.pop(0) if q else 130
                c.k += 1
                if v is not None: c.phase([v + c.k % 3, v, v, v, v], REL, direction=1)
                b = len(c.sent); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
                for amount, speed, d in c.sent[b:]: c.position += -amount if d == 1 else amount
                if len(c.sent) > b and len(c.sent) == 2: quiet = wait; q = list(after)
            h = head_of(c); return [(m[0], m[2]) for m in c.sent], h['gap']['deads'], c.position - p0
        sp, sp0 = spiky((200, 60)), spiky((130, 130))
        check(f'  the dead value is the mean of the results since the step (2 here), not the last one: far 130, the second step judged on far 200 then 60 (mean 130): taken for dead once and stays so, as with 130 twice '
              f'((steps, deads, end - start) {sp} / {sp0})', sp == sp0 and sp[1] == 1 and sp[2] == 0)
        # the backlash after a search: the module's last way forgotten
        c = r4(); feed5(c, [0] * 24); feed5(c, [70] * 5); n1 = len(c.sent); searched(c); feed5(c, [None] * 8); feed5(c, [70] * 5)
        c2 = r4(); feed5(c2, [0] * 24); feed5(c2, [70] * 5); feed5(c2, [None] * 8); feed5(c2, [70] * 5)
        check(f'  the camera\'s search moved the lens: the module\'s last way is forgotten, the next step the same way takes BACKLASH off ({[(m[0], m[2]) for m in c.sent]}; without the search, whole: {[(m[0], m[2]) for m in c2.sent]})',
              len(c.sent) == n1 + 1 == 2 and len(c2.sent) == 2 and c.sent[1][2] == c2.sent[1][2] == 0 and c.sent[1][0] == c2.sent[1][0] - 3)
        # the scatter: begins anew at a search's end, reads 1 on quiet readings
        c = r4(); feed5(c, [0] * 2 + [90, 0] * 7); searched(c); feed5(c, [None] * 8); k0 = c.k; at = feed5(c, [70] * 5); h, w = v31(c)
        c2 = r4(); feed5(c2, [0] * 24); h2, w2 = v31(c2)
        check(f'  the scatter begins anew at a search\'s end (after 90 / 0 in turn, near 70 x 5 steps on the 5th: {[a - k0 for a in at]}); quiet readings: factor 1 ({w2["fac_last"]}); the tick log\'s factor level in the scatter run '
              f'({max(e.get("fac", 0) for e in h["ticks"]):.2f})', at[:1] == [k0 + 5] and w2['fac_last'] == 256 and max(e.get('fac', 0) for e in h['ticks']) >= 2.4)
        # the scatter factor from 6 differences on: 4 after a search's end do not count
        c = r4(); feed5(c, [0] * 24); searched(c); feed5(c, [None] * 8); feed5(c, [0, 90, 0, -130, -130])
        check(f'  the scatter factor needs 6 differences: after a search\'s end 0, near 90, 0, far 130 x 2 (4 differences of about 100) is A far at factor 1 ({[(m[0], m[2]) for m in c.sent]})', len(c.sent) == 1 and c.sent[0][2] == 1)
        # the standby records: the rule's kind | factor x guard << 4
        c = r4(); feed5(c, [0] * 2 + [90, 0] * 10); h, w, st, tk, sb = sl(c)
        check(f'  the standby records\' steps_in_climb: kind | factor x guard << 4 (factors {sorted({r["steps_in_climb"] >> 4 for r in sb})}, the scatter run\'s last {w["fac_last"]}; kinds {sorted({r["steps_in_climb"] & 15 for r in sb})})',
              all(r['steps_in_climb'] >> 4 >= 256 for r in sb) and w['fac_last'] in {r['steps_in_climb'] >> 4 for r in sb} and w['fac_last'] > 256)
        # the camera's search: its results go into neither the history nor the scatter; the tick log says so
        c = r4(); feed5(c, [0] * 24); c.w8(O + 0x85cb, 0); c.w32(LENS + 0x14, 2); t0 = c.k
        for k in range(6): c.k += 1; c.phase([70 + c.k % 3, 70, 70, 70, 70], REL, direction=0); c.call(L['wobbleStub'], O)
        c.w32(LENS + 0x14, 0); feed5(c, [None] * 4); h, w, st, tk, sb = sl(c); ws = [e.get("why") for e in tk[t0 + 1:t0 + 7]]
        check(f'  the camera\'s search frames\' results: why "search" (5) in the tick log, not taken ({ws}; the lens moved by the camera, steps {c.sent})', ws == [5] * 6)
        # calm: after small steps to, fro and to again the rest trim waits too
        c = r4(); feed5(c, [0] * 24)
        for r in range(3): seq_world(c, 30, c.position + (14 if r % 2 == 0 else -14))
        n0 = len(c.sent); k0 = c.k; at = feed5(c, [28] * 150)
        check(f'  small steps to, fro and to again ({[(m[0], m[2]) for m in c.sent[:n0]]}): version 36, the second (the step back: a small step reversing a small one within 3 s, R4_NOREV_60) is not sent; near 28 then followed ({[a - k0 for a in at]})',
              n0 == 2 and at)
        c = r4(); feed5(c, [0] * 24)          # (the calm rule itself, with steps of 15 .. 23 units (the world 28 units to and fro), which rule I does not hold back)
        for r in range(3): seq_world(c, 30, c.position + (28 if r % 2 == 0 else -28))
        n0 = len(c.sent); k0 = c.k; at = feed5(c, [28] * 150)
        check(f'  version 36: steps of 15 .. 23 units to, fro and to again ({[(m[0], m[2]) for m in c.sent[:n0]]}): near 28 (the rest trim) not followed while calm (CALM_60, 120 frames at 30 after the third step), then followed ({[a - k0 for a in at]})',
              n0 == 3 and at and at[0] - k0 >= 90)
        # room for RECORDS standby records, then counted as dropped
        c = r4(); feed5(c, [0] * 5000); h = head_of(c)
        check(f'  167 s of standby: {h["records"]} records kept (RECORDS 575), {h["dropped"]} dropped', h['records'] == 575 and h['dropped'] >= 1)
        # one power-on, three recordings: AF-R with steps, FHD, AF-R quiet: the counters and the per-frame bytes are each recording's own
        c = r4(); feed5(c, [0] * 2 + [90, 0] * 10); feed5(c, [70] * 5); h1, w1 = v31(c)
        c.w8(struct.unpack_from('<I', image, L['ctx'] + 60 - BASE)[0], 0); c.mu.mem_write(O + 0x651c, struct.pack('<f', 59.96))
        c.phase([20, 22, 18, 21, 19], REL); c.call(L['wobbleStub'], O); watch(c, 20, 8)
        c.call(L['stopStub'], O); raw = c.written; at_ = struct.calcsize(read_quick.HEADER[33]) + 4 * read_quick.TLOG + struct.calcsize(read_quick.R4_TAIL)
        fhd = raw[at_:at_ + read_quick.TLOG]
        c.w8(struct.unpack_from('<I', image, L['ctx'] + 60 - BASE)[0], 0x1f); c.mu.mem_write(O + 0x651c, struct.pack('<f', 29.98))
        c.phase([20, 22, 18, 21, 19], REL); c.call(L['wobbleStub'], O); feed5(c, [0] * 4); h3, w3 = v31(c)
        check(f'  three recordings in one power-on: AF-R with steps (kinds {w1["kinds"]}, factor up to {w1["fac_max"]}), FHD (its per-frame bytes all 0: {not any(fhd)}), AF-R quiet (kinds {w3["kinds"]}, steps {w3["steps"]}, factor {w3["fac_max"]})',
              sum(w1['kinds'].values()) >= 1 and not any(fhd) and not any(w3['kinds'].values()) and w3['steps'] == 0 and w3['fac_max'] == 256)
        # ---- version 34 (the R round): soft dead-data verdicts and the probe back; one or two areas never step; the camera's search not ended by "peak passed"
        def walkin(n=330, keep=60):
            """a subject 40 units nearer that keeps walking in at the pace of the module's near steps for `keep` frames (the reading does not fall after them: R 10C818),
            then stands; the reading follows every other move of the lens: (steps (units, way, frame), searches let through, header)"""
            c = r4(byte=1); feed5(c, [0] * 24); goal = c.position + 40.0; asks = 0; at = []
            for k in range(n):
                v = int(round((goal - c.position) / 0.39))
                c.k += 1; c.phase([abs(v) + c.k % 3, abs(v), abs(v), abs(v), abs(v)], REL, direction=1 if v < 0 else 0); b = len(c.sent); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
                for amount, speed, d in c.sent[b:]:
                    c.position += -amount if d == 1 else amount; at.append((amount, d, c.k))
                    if d == 0 and k < keep: goal += amount
                asks += ask(c)[0]
            return at, asks, head_of(c), abs(goal - c.position)
        at, asks, h, off = walkin()
        sv = h.get('v34') or {}; st = sv.get('soft_tick', 0)
        check(f'version 34: a subject walking in at the pace of the steps (the reading does not fall after two of them, R 10C818): a soft verdict, no step for 1 s after it, then the probe back is followed by the reading: '
              f'live, never taken for dead, no search let through, the lens with the subject at the end (steps (units, way, frame) {at}; softs {sv.get("softs")} at {st}, probes {sv.get("probes")}, deads {h["gap"]["deads"]}, let through {asks}, off {off:.1f})',
              sv.get('softs', 0) >= 1 and sv.get('probes', 0) >= 1 and h['gap']['deads'] == 0 and asks == 0 and off <= 8 and not any(st < f + 1 <= st + 29 for u, d, f in at))   # (frame c.k = tick - 1; version 33 here: dead twice, steps back of 77 and 231, 42 searches let through)
        def deadend(value, room, n=600):
            """dead data: the reading `value` lens units far whatever the lens does; the far end of the range `room` units beyond the lens: (end position - far end, searches let through, header)"""
            c = r4(byte=1); far = c.position - room; c.mu.mem_write(L['ctx'] + 64, struct.pack('<2i', far, c.position + 2000)); feed5(c, [0] * 24); asks = 0
            for k in range(n):
                v = int(round(-value / 0.39))
                c.k += 1; c.phase([abs(v) + c.k % 3, abs(v), abs(v), abs(v), abs(v)], REL, direction=1); b = len(c.sent); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
                for amount, speed, d in c.sent[b:]: c.position = max(far, c.position + (-amount if d == 1 else amount))
                asks += ask(c)[0]
            return c.position - far, asks, head_of(c)
        de = {(v, r): deadend(v, r) for v, r in ((60, 159), (30, 59), (60, 119))}
        dq = [(k, d[0], d[1], d[2]['gap']['deads'], (d[2].get('v34') or {}).get('softs'), (d[2].get('v34') or {}).get('probes')) for k, d in de.items()]
        check(f'  dead data toward the end of the range (records review M1): far 60 with 159 units of room, far 30 with 59 (a soft verdict standing): taken for dead, the lens back from the end, the search let through; '
              f'far 60 with 119 (the end within one step, no soft verdict): 33\'s trap kept, the lens at the end, nothing let through (review of 9e06f9af: judging a waiting step there took live subjects beyond the end for dead) '
              f'((lens - far end, let through, deads, softs, probes) {dq})',
              all(d[0] >= 50 and d[1] >= 10 and d[2]['gap']['deads'] >= 1 for k, d in de.items() if k != (60, 119)) and de[(60, 119)][0] <= 2 and de[(60, 119)][1] == 0)
        def few(off, areas=2, n=200):
            """the subject `off` lens units far, read by `areas` areas only (the others unreliable, not empty): frames to the first search let through, steps"""
            c = r4(); feed5(c, [0] * 24); goal = c.position - off; first = None; k0 = c.k
            for k in range(n):
                v = int(round((goal - c.position) / 0.39))
                c.k += 1; c.phase([abs(v) + c.k % 3, abs(v), abs(v), abs(v), abs(v)], [20] * areas + [250] * (5 - areas), direction=1 if v < 0 else 0); b = len(c.sent); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
                for amount, speed, d in c.sent[b:]: c.position += -amount if d == 1 else amount
                if ask(c)[0] and first is None: first = c.k - k0
            return first, len(c.sent), (head_of(c).get('v34') or {}).get('few_lets')
        fw = {(o, a): few(o, a) for o, a in ((60, 2), (60, 1), (150, 2))}
        f0 = few(10, 2)
        check(f'  one or two areas out of focus for 3 s (logic review M1): the camera\'s search let through once about 3 s in ((frame of the first, steps, let through for want of three areas) {fw}); in focus by them (10 off): none ({f0})',
              all(d[0] is not None and 85 <= d[0] <= 110 and d[1] == 0 and d[2] == 1 for d in fw.values()) and f0[0] is None)
        def beyond(end, sd, seed, n=900):
            """a live subject 48 units beyond the far (end 0) or near (1) end of the range, readings sd `sd` value units: (steps, searches let through, deads, lens - end)"""
            c = r4(); rng = random.Random(seed)
            far, near = c.position - 100, c.position + 100; c.mu.mem_write(L['ctx'] + 64, struct.pack('<2i', far, near)); feed5(c, [0] * 24)
            goal = far - 48 if end == 0 else near + 48; asks = 0; n0 = len(c.sent)
            for k in range(n):
                v = int(round((goal - c.position) / 0.39 + rng.gauss(0, sd)))
                c.k += 1; c.phase([abs(v) + c.k % 3, abs(v), abs(v), abs(v), abs(v)], REL, direction=1 if v < 0 else 0); b = len(c.sent); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
                for amount, speed, d in c.sent[b:]: c.position = max(far, min(near, c.position + (-amount if d == 1 else amount)))
                asks += ask(c)[0]
            h = head_of(c); return len(c.sent) - n0, asks, h['gap']['deads'], c.position - (far if end == 0 else near)
        by = {(e, sd, sd0): beyond(e, sd, sd0) for e in (0, 1) for sd in (15, 25) for sd0 in (1, 2)}
        check(f'  a live subject 48 units beyond either end of the range (nearer than the nearest focus; delta review M1): the lens goes to the end and holds there, never taken for dead, no search let through, as 33 '
              f'((end, sd, seed): (steps, let through, deads, lens - end) {by})', all(d[1] == 0 and d[2] == 0 and d[3] == 0 and d[0] >= 1 for d in by.values()))
        def fewfocus(areas, sd, seed, n=1800):
            """1 or 2 areas only, in focus, readings sd `sd`: searches let through in 60 s"""
            c = r4(); feed5(c, [0] * 24); rng = random.Random(seed); asks = 0
            for k in range(n):
                v = int(round(rng.gauss(0, sd)))
                c.k += 1; c.phase([abs(v) + c.k % 3, abs(v), abs(v), abs(v), abs(v)], [20] * areas + [250] * (5 - areas), direction=1 if v < 0 else 0); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
                asks += ask(c)[0]
            return asks
        ff = {(a, sd0): fewfocus(a, 25, sd0) for a in (1, 2) for sd0 in (1, 2, 3)}
        check(f'  one or two areas in focus, readings sd 25, 60 s: at most one search let through (delta review M2: the newest single value let 20 a minute through) ({ff})', all(v <= 1 for v in ff.values()))
        def stuckprobe(spd, seed):
            """logic review S1: dead data (far 59, sd 20) until the probe back is sent, 90 frames of two areas (its judgement times out), then a subject walking at spd u/s: deads"""
            c = r4(byte=1); feed5(c, [0] * 24); rng = random.Random(seed); n = 0
            while n < 400:
                n += 1
                v = int(round(-59 / 0.39 + rng.gauss(0, 20))); c.k += 1; c.phase([abs(v) + c.k % 3, abs(v), abs(v), abs(v), abs(v)], REL, direction=1 if v < 0 else 0); b = len(c.sent); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
                for amount, speed, d in c.sent[b:]: c.position += -amount if d == 1 else amount
                if len(c.sent) > b and c.sent[-1][2] == 0 and len(c.sent) >= 4: break      # (the probe: the first step back near)
            for k in range(90):
                c.k += 1; c.phase([150 + k % 3, 150, 150, 150, 150], [20, 20, 250, 250, 250], direction=0); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
            goal = float(c.position)
            for k in range(300):
                goal += spd / 30.0; v = int(round((goal - c.position) / 0.39 + rng.gauss(0, 10)))
                c.k += 1; c.phase([abs(v) + c.k % 3, abs(v), abs(v), abs(v), abs(v)], REL, direction=1 if v < 0 else 0); b = len(c.sent); c.call(L['monitorStub'], O, 0x11, 0x22, 0)
                for amount, speed, d in c.sent[b:]: c.position += -amount if d == 1 else amount
            h = head_of(c); return h['gap']['deads'], (h.get('v34') or {}).get('probes'), round(goal - c.position)
        sp = [stuckprobe(spd, sd0) for spd in (40, 60, -40) for sd0 in (1, 2, 3)]
        check(f'  a probe whose judgement timed out (two areas only) does not turn the next step into a probe (logic review S1): a subject walking at 40 / 60 / -40 u/s afterwards is never taken for dead ((deads, probes, off) {sp})',
              all(d[0] == 0 and d[1] >= 1 for d in sp))
        rest = {}
        for lv in (0x1f,):
            c = travel_cam(direction=1, stock=3); c.w8(struct.unpack_from('<I', image, L['ctx'] + 60 - BASE)[0], lv); c.mu.mem_write(O + 0x651c, struct.pack('<f', 29.98))
            c.w8(ZAF_FLAG, 0); c.mu.mem_write(L['ctx'] + 72, struct.pack('<2I', ZAF_FLAG, 1))
            for k in range(10): r = frame(c, [10 + k % 3, 8, 12, 9, 11], 1)
            rest[lv] = r['state']
        check(f'  version 36: the camera\'s search in the repacked rows while five areas read "in focus": "peak passed" is not forced (state 5; versions 33 and 35 forced it; the camera\'s search is the official one inside, the take-over ends it where the data says clearly out of focus) ({rest})', rest[0x1f] == 5)
    # version 16: the exits that are left
    c = follow_cam(); watch(c, 100, 20, fresh=False); r100 = ask(c); watch(c, 600, 20, fresh=False); r700 = ask(c)
    check(f'a recording whose phase result never changes after its first frames (a lens cap, dark): the camera\'s own search never let through (version 21, NO_FALLBACK; 15 .. 20 after 90 frames: {r100[0]} at 101, {r700[0]} at 701)', r100 == (0, []) and r700 == (0, []))
    if latch_at:
        c = follow_cam(fps=29.98, latch=1); watch(c, 100, 20, fresh=False); r4 = ask(c)
        check(f'  plain 4K (latch 1, no phase data): the camera\'s own, as always ({r4})', r4 == (1, [(PARENT, 2, 2, 0)]))
    c = follow_cam(); watch(c, 60, 45, direction=0); small = list(c.sent)
    check(f'value 45 (version 17: above the threshold of 30 again): followed by steps of {U(45)} units, the further ones the same way 3 more (version 36, FHD rest rule: sent whole, FR_EXACT; {[m[0] for m in small]})', len(small) >= 1 and near(small[0][0], 45) and all(near(m[0] - 3, 45) for m in small[1:]))
    c = follow_cam(); watch(c, 10, 300, rel=[200] * 5)
    out = []
    for k in range(120):
        watch(c, 1, 20, rel=ONE)
        if ask(c)[0]: out.append(k + 1)
    check('one good area reads 20 ("in focus") and no other counts: the camera\'s wish to search is refused (it went end to end on the camera while one area read 18 .. 48)', out == [])
    # version 12: rules taken from other makers, and what the pooled recordings showed
    c = follow_cam(); watch(c, 9, 300, direction=0); n = len(c.sent); k = 0
    while len(c.sent) == n and k < 40: watch(c, 1, 100, direction=0); k += 1
    check(f'the next step of a way goes out {k} frames after the one before (results count again 5 frames after the lens was seen to have stopped; 7 before version 17; version 36, FHD rest rule: 7, two results the same way)', n == 1 and k in (6, 7))
    c = follow_cam(); watch(c, 9, 300, direction=0); n = len(c.sent); k = 0
    while len(c.sent) == n and k < 100: watch(c, 1, 60, direction=1); k += 1
    check(f'the rule against going back and forth: after a step, the value reads 60 on the other side (a small defocus): no step back for 90 frames from the step (version 36, FHD rows: LOCK_LONG_FHD_60, 1.5 s; version 17: 18; 60 before): {k} after the frames already watched', n == 1 and k in (86, 87, 88, 89, 90, 91) and c.sent[1][2] == 1)
    c = follow_cam(); watch(c, 9, 300, direction=0); n = len(c.sent); k = 0
    while len(c.sent) == n and k < 100: watch(c, 1, 120, direction=1); k += 1
    check(f'  the value reads 120 on the other side (a large one): no step back for 45 frames (version 36, FHD rows: LOCK_SHORT_FHD_60, 0.75 s; version 17: 6; 18 before): {k}', n == 1 and k in (42, 43, 44, 45, 46) and c.sent[1][2] == 1)
    c = follow_cam(); watch(c, 9, 300, direction=0); watch(c, 70, 8); n = len(c.sent); watch(c, 3, 120, direction=1)
    check('  long after the last step: the other direction is followed like any other (two results)', n == 1 and len(c.sent) == 2)
    c = follow_cam(); watch(c, 8, 8); watch(c, 14, values=[300, 420, 180, 310, 290], direction=1)
    mixed = list(c.sent)
    c = follow_cam(); watch(c, 8, 8); watch(c, 14, values=[300, 320, 290, 310, 300], direction=1)
    check(f'far 300, the five areas agreeing (290 .. 320): 0.366 of the value less 3 ({c.sent[0][0]} units); not agreeing (180 .. 420): the same (version 17: the whole way either way; {mixed[0][0]} units)', len(c.sent) == 1 and far_(c.sent[0][0], 300) and len(mixed) == 1 and abs(mixed[0][0] - c.sent[0][0]) <= 4)
    c = follow_cam(); watch(c, 8, 20); watch(c, 1, 100, direction=0); watch(c, 1, 300, direction=0)
    check(f'the value goes from 100 to 300 between two results (a subject coming in): version 36, FHD rest rule: the step is sized by the window mean, each result clipped at 150 (125: {c.sent[0][0] if c.sent else None} units; versions 12 .. 35: twice the one before; up to version 11: 1.5 x)', len(c.sent) == 1 and c.sent[0][0] in range(U(125) - 1, U(125) + 3))
    c = follow_cam(); d = 0
    for _ in range(300):
        n = len(c.sent); watch(c, 1, 300, direction=d)
        if len(c.sent) > n: d ^= 1
    n = len(c.sent); searched(c, 40); goal = c.position + 80; world(c, 60, goal, 0.37)
    check(f'trust lost in standby, the camera\'s search has had its turn: the phase data counts again at once (Sony: back to phase when the contrast search is over), the next change is followed by steps ({[m[0] for m in c.sent[n:]]})', len(c.sent) > n and abs(c.position - goal) <= 8)
    c = follow_cam(); watch(c, 150, 120, direction=0)
    h = head_of(c)
    check(f'the lens goes but the value stays 120 (a subject coming nearer at the pace of the steps): followed step after step ({len(c.sent)} steps of {c.sent[0][0]} in 150 frames), no search asked for, trust kept', len(c.sent) >= 10 and c.requests == [] and h['distrusts'] == 0)
    # who holds the lens, and a lens that takes no step (camera, version 7, 2026-11-14: nine steps sent in standby, none taken, the module off for 4, 8, 16 s)
    c = follow_cam(); holders = []
    for _ in range(14): watch(c, 1, 300, direction=0); holders.append(c.r32(LENS + 0x14))
    check(f'a step straight from standby, nobody holding the lens: the module takes the lens as the movie AF does when a search begins (user 2), the move reaches the lens control, and the lens is given back when it has stopped ({holders})',
          len(c.sent) >= 1 and holders[:4] == [0] * 4 and 2 in holders and holders[holders.index(2):].count(2) in (1, 2, 3) and holders[-1] == 0 and c.requests == [])
    c = follow_cam(); watch(c, 9, 300, direction=0, move=False); sent9 = list(c.sent); held = c.r32(LENS + 0x14); watch(c, 2, 300, direction=0, move=False); r2 = list(c.requests)
    watch(c, 1, 300, direction=0, move=False); r3 = list(c.requests); back = c.r32(LENS + 0x14); w9 = c.r8(W + 9)
    check(f'the lens takes no step (its position is unchanged three frames after one was sent): the module asks for a search (a lens that takes none is the one exit kept, version 16 on); the lens is given back, the "arrived" flag set ({sent9} {r2} {r3})',
          len(sent9) == 1 and len(r3) == 1 and r3[0] == (PARENT, 2, 2, 0) and back == 0 and w9 == 1 and c.r8(O + 0x85cb) == 1)
    r, went = ask(c)
    check('  and the camera\'s own wish to search is let through from then on', r == 1 and went == [(PARENT, 2, 2, 0)])
    searched(c, 80); watch(c, 8, 8); n = len(c.requests); watch(c, 8, 300, direction=1); early = len(c.requests) - n; watch(c, 12, 300, direction=1); late = len(c.requests) - n
    check(f'  the next change in the same recording (value 300, far): no step is tried any more; the module asks for a search (early {early}, late {late})', len(c.sent) == 1 and late == 1)
    searched(c, -80); watch(c, 8, 8); n = len(c.requests); watch(c, 1, 300, direction=0); one = len(c.requests) - n; watch(c, 1, 300, direction=0)
    check('  and for a near subject on the second result', one == 0 and len(c.requests) - n == 1 and len(c.sent) == 1)
    h = head_of(c)
    check(f"  the recording says so: steps straight {h['servos']}, not taken {h['untaken']}, none any more, trust lost {h['distrusts']} times, searches asked for {h['restarts']}", (h['servos'], h['taken'], h['untaken'], h['direct_dead'], h['distrusts'], h['restarts']) == (1, 0, 1, 1, 0, 3))
    c = follow_cam(); watch(c, 9, 80, direction=0, move=False); watch(c, 3, 80, direction=0, move=False); watch(c, 60, 80, direction=0, move=False); r80 = ask(c)
    check('no step to be had and the value is 80: the module does not ask (it does from 100), the camera\'s own wish to search is let through (from 60)', len(c.sent) == 1 and c.requests[:-1] == [] and r80[0] == 1)
    c = follow_cam(); watch(c, 9, 80, direction=0, move=False); watch(c, 3, 80, direction=0, move=False); watch(c, 60, 40, direction=0, move=False); r40 = ask(c)
    check('  the value is 40: refused (the picture is as good as in focus, and a search would pass the focus and come back)', r40 == (0, []))
    c = follow_cam(holder=4); watch(c, 9, 300, direction=0, move=False); r9 = list(c.requests); watch(c, 120, 300, direction=0, move=False)
    h = head_of(c)
    check(f'someone else holds the lens: nothing is sent to it and it stays theirs; no search asked for at once (version 16); after three tries the lens counts as one that takes no step (direct_dead) and the rules of version 15 ask ({len(c.requests)}); trust not lost', c.sent == [] and c.r32(LENS + 0x14) == 4 and r9 == [] and h['direct_dead'] == 1 and len(c.requests) >= 1 and h['distrusts'] == 0)
    c = follow_cam(holder=4); c.native(RESTART, lambda c: 0); watch(c, 200, 300, direction=0, move=False)
    h = head_of(c)
    check('  and when the lens is theirs every time (three tries, 30 frames apart): no step is tried any more in this recording', c.sent == [] and h['direct_dead'] == 1 and h['distrusts'] == 0)
    c = follow_cam(); world(c, 40, 500 + 110, 0.37); n = len(c.sent); pos = c.position
    c.native(RESTART, lambda c: (c.requests.append((c.r(0), c.r(1), c.r(2), c.r(3))), 0)[1])       # (the camera refuses the requests here, so that none stands)
    watch(c, 60, 300, direction=0, move=False); tried = len(c.sent) - n; watch(c, 55, 300, direction=0, move=False); paused = len(c.sent) - n; watch(c, 60, 300, direction=0, move=False)
    h = head_of(c)
    check(f'steps that moved the lens ({n}), then the lens at the end of its range (no step taken): two tries, then none for 120 frames (no search asked for meanwhile, version 16: {len(c.requests)} requests), then two tries again; trust not lost',
          n >= 2 and tried == 2 and paused == 2 and len(c.sent) - n == 4 and len(c.requests) == 0 and h['direct_dead'] == 0 and h['distrusts'] == 0 and h['untaken'] == 4)
    c = follow_cam(); watch(c, 120, 300, direction=0)
    h = head_of(c)
    check('the same, in the recording: four steps, trust not lost, no search asked for (version 16; one before)', len(c.sent) == 4 and h['distrusts'] == 0 and len(c.requests) == 0)
    c = follow_cam(); c.w8(O + 0x85cb, 1); watch(c, 60, 300, direction=0)
    check('a request for a search stands (object + 0x85CB): no step', c.sent == [])
    # a step straight from standby through the camera's whole lens chain (real code down to the lens control's relative move)
    def chain_follow(value, n=9):
        c = Cam(image); c.wobbler()
        c.native(STEP, lambda c: 0); c.native(MONITOR, lambda c: 0); c.native(LENS_POSITION, lambda c: 500); c.native(LENS_STATE, lambda c: 0); c.native(RESTART, lambda c: 1)
        c.native(LENS_KIND, lambda c: 0); c.native(LENS_590A, lambda c: 0); c.native(SIGNAL, lambda c: 0); c.native(LENS_QUERY, lambda c: 0)
        c.w8(LCO + 0x371, 1); c.w8(LCO + 0x78, 2); c.w8(LCO + 0x1ba, 45)
        c.phase([20, 22, 18, 21, 19], REL); c.call(L['wobbleStub'], O)
        c.w32(LENS + 0x14, 0)                               # the search has ended: nobody holds the lens
        for k in range(n): c.phase([value + k % 7, value, value, value, value], REL, direction=0); c.call(L['monitorStub'], O, 0, 0, 0)
        queued = dict(pending=c.r8(LCO + 0xcc), command=c.r16(LCO + 0xd6), direction=c.r32(LCO + 0xd8), amount=c.r32(LCO + 0xdc), speed=c.r32(LCO + 0xe0))
        c.call(DISPATCH, LCO)
        return queued, dict(speed=c.r16(LCO + 0x1e2), amount=c.r16(LCO + 0x1e4), motor=c.r8(LCO + 0x1e0), go=c.r8(LCO + 0x1d8)), c.r8(W + 0x21), c.r8(W + 0x23)
    q1, r1, travel, last = chain_follow(300)
    check(f"a step of {q1['amount']} units straight from standby, through the lens interface, the command queue and the lens task: command 0x8900 queued with {min(per_unit * q1['amount'], fastest)} marked; the lens task stores that speed with motor setting 45; the wobbling module's travel direction is left as it was (1), its last direction is the step's (0)",
          q1['pending'] == 1 and q1['command'] == 0x8900 and q1['amount'] in range(U(300) - 1, U(300) + 3) and q1['speed'] == (0x8000 | min(per_unit * q1['amount'], fastest)) and r1 == dict(speed=min(per_unit * q1['amount'], fastest), amount=q1['amount'], motor=45, go=1) and (travel, last) == (1, 0))
    q2, r2, travel, last = chain_follow(60, 16)      # (version 36, FHD rest rule: 60 needs six results)
    check(f"a small one ({q2['amount']} units): a fast step too from 6 units on: queued with {min(per_unit * q2['amount'], fastest)} marked, the lens task stores that speed and motor setting 45",
          q2['pending'] == 1 and q2['amount'] in range(U(60) - 1, U(60) + 3) and q2['speed'] == (0x8000 | min(per_unit * q2['amount'], fastest)) and r2 == dict(speed=min(per_unit * q2['amount'], fastest), amount=q2['amount'], motor=45, go=1))
    # the camera's own decision to search again
    c = follow_cam(); watch(c, 20, 20)
    r, went = ask(c)
    check('the camera wants to search while the phase data says "in focus": refused (0 back, no request)', (r, went) == (0, []))
    watch(c, 120, 20, rel=[200] * 5); r45 = ask(c); watch(c, 1, 20, rel=[200] * 5); r46 = ask(c)
    check('no reliable area for 120 frames after "in focus", and one more: refused both times (version 16; let through at 121 before)', r45 == (0, []) and r46 == (0, []))
    c = follow_cam(); watch(c, 9, 300, direction=0, move=False); r = ask(c)
    check('a step has just been sent: refused', len(c.sent) == 1 and r == (0, []))
    c = follow_cam()
    for k in range(89): watch(c, 1, 300, direction=k % 2)
    r44 = ask(c)
    for k in range(89, 101): watch(c, 1, 300, direction=k % 2)
    r50 = ask(c)
    check('usable phase data says "out of focus" and the direction changes every time: one step on the first result at most (version 17), the camera refused, also after 90 frames', r44 == (0, []) and r50 == (0, []) and len(c.sent) <= 1)
    c = follow_cam(); watch(c, 9, 300, direction=0); watch(c, 8, 60, direction=1); r12 = ask(c); n12 = len(c.sent); watch(c, 40, 60, direction=1); r52 = ask(c); n = len(c.sent); watch(c, 46, 60, direction=1)     # (version 36: the FHD lock, 1.5 s, then the step back)
    check(f'after a step the value reads 60 on the other side and the module leaves it alone for 1.5 s (version 36, FHD; 0.3 s in 17 .. 35; 1 s before): the camera\'s own search is refused meanwhile, and then the module takes the step back itself ({n12} {n} {len(c.sent)})', r12 == (0, []) and r52 == (0, []) and n12 == 1 and n == 1 and len(c.sent) >= 2)   # (version 36: the step back after the lock, not within 0.8 s)
    # refusing is not for ever: the phase data may say "in focus" and be wrong
    def wishing(c, n, value=20):
        """n standby frames in which the camera wants to search; the frames (counted from 1) in which it was let through"""
        out = []
        for k in range(n):
            watch(c, 1, value)
            if ask(c)[0]: out.append(k + 1)
        return out
    c = follow_cam(); watch(c, 10, 20); first = wishing(c, 200)
    check('the camera wants to search in every frame while the phase data says "in focus": refused, no test search either (version 16; one after 180 frames before)', first == [])
    searched(c, 3); second = wishing(c, 400)
    check('  and in the 400 frames after that (version 16)', second == [])
    c2 = follow_cam(); watch(c2, 10, 20); wishing(c2, 182); searched(c2, 30); third = wishing(c2, 30, value=80)
    h = head_of(c2)
    check('  a search that ran all the same (the camera\'s own start) and the phase data reads 80 after it: still refused; nothing is ever given up (version 16)', third == [] and h['veto_off'] == 0)
    c2 = follow_cam(); watch(c2, 10, 20); wishing(c2, 182); searched(c2, 30); third = wishing(c2, 100, value=20)
    check('  a test search that moved the lens 30 units, the phase data reads 20 afterwards (the subject had moved): refusing goes on', third == [])
    c = follow_cam(); watch(c, 10, 20); a = wishing(c, 100); watch(c, 61, 20); b = wishing(c, 150)
    check('  the count begins anew when the camera has not wanted to search for 60 frames', a == [] and b == [])
    c = follow_cam(); watch(c, 20, 20); c.w8(O + 0x6548, 0); r = ask(c)
    check('not recording: let through', r == (1, [(PARENT, 2, 2, 0)]))
    c = Cam(image); c.requests = []; c.native(RESTART, lambda c: (c.requests.append((c.r(0), c.r(1), c.r(2), c.r(3))), 1)[1]); r = ask(c)
    check('before any focusing frame (no state yet): let through, nothing allocated', r == (1, [(PARENT, 2, 2, 0)]) and c.allocs == [])
    # the camera's real decision function around the hook
    def decide(c):
        b = [HEAP + 0x9000 + 4 * i for i in range(4)]
        c.w8(b[0], 1); c.w8(b[1], 0); c.w8(b[2], 1); c.w8(b[3], 0); c.w8(O + 0x85cb, 0)
        n = len(c.requests); c.call(DECISION, O, b[0], b[1], b[2], stack=(b[3], 0))
        return c.r8(O + 0x85cb), len(c.requests) - n
    c = follow_cam(img=official_image); a = decide(c)
    c = follow_cam(); watch(c, 20, 20); b = decide(c); watch(c, 121, 20, rel=[200] * 5); d = decide(c)
    check('the camera\'s real decision 0x53614ec4 with a reason to search: official: one request, object + 0x85CB = 1; patched, in focus by the phase data: none, 0x85CB = 0; patched, no usable phase data for 121 frames after "in focus": none either, 0x85CB = 0 (version 16; one request before)',
          a == (1, 1) and b == (0, 0) and d == (0, 0))
if standby_on:
    c = standby_cam(); c.real(MONITOR); c.native(SIGNAL, lambda c: 0); c.real(RESTART)
    idle(c, 60, 300)
    check('with the camera\'s real monitor (which returns at once here: nothing to watch yet) and its real request function: request 2 stands at parent + 0x88, object + 0x85CB is 1', c.r32(PARENT + 0x88) == 2 and c.r8(O + 0x85cb) == 1)
# the camera's own request path (real code): what the request does to the parent object
c = Cam(image); c.native(SIGNAL, lambda c: (c.events.append(('signal', c.r(0), c.r(1))), 0)[1])
r1 = c.call(RESTART, PARENT, 2, 2, 0); first = (c.r32(PARENT + 0x88), list(c.events)); r2 = c.call(RESTART, PARENT, 2, 2, 0)
check('0x5360A4F0 (parent, 2, 2, 0) itself: stores request 2 at parent + 0x88, signals parent + 0x24 with 2, returns 1; a second call while it stands returns 0', r1 == 1 and first == (2, [('signal', PARENT + 0x24, 2)]) and r2 == 0)

# ---- 8. the recording
c = travel_cam(direction=0, stock=3)
c.native(MONITOR, lambda c: 0); c.native(RESTART, lambda c: 1); c.native(LENS_STATE, lambda c: 0)
for k in range(6): frame(c, far(k), 1)
c.position = 777
for k in range(6): frame(c, [30 + k, 31, 29, 30, 32], 1)
c.w32(LENS + 0x14, 0); c.native(LENS_QUERY, lambda c: 0)        # the search has ended: nobody holds the lens
for k in range(50):
    c.phase([300 + k % 5, 300, 300, 300, 300], REL); c.sent = []
    c.zaf_extras(c.position - 3, [-91, -92, -93, 94, -95], dirs=0b10111, good=0b11011)       # (what else the block says; only written to the file)
    c.call(L['monitorStub'], O, 0, 0, 1)
    for amount, speed, d in c.sent: c.position += -amount if d == 1 else amount        # the lens goes where it is sent
c.call(L['stopStub'], O)
if record_on:
    check('stop: the official callback ran, one file written, name C:\\VQ......BIN', ('stop', O) in c.events and c.opened and c.opened.startswith('C:\\VQ') and c.opened.endswith('.BIN') and c.closed == 1)
    head, rows = read_quick.parse(c.written)
    focusing = [r for r in rows if r['phase_of_step'] != read_quick.STANDBY]; waiting = [r for r in rows if r['phase_of_step'] == read_quick.STANDBY]
    check(f"file: version 36, {head['records']} records of {head['frames']} focusing frames; header: frame rate, the camera's speeds, flags, counters", head['version'] == 36 and head['frames'] == 12 and len(focusing) == 12 and head['blind_lets'] is None
          and abs(head['frame_rate'] - 59.96) < 0.01 and head['lens_speed'] == [2500, 60, 120, 60, 120] and head['flags'] == flags and head['forced'] == (1 if direction_on and IN_SEARCH else 0) and head['reversals'] == head['forced']
          and head['restarts'] == (1 if standby_on else 0) and head['sized'] == (1 if steps_on and IN_SEARCH else 0) and (head['servos'] >= 1) == follow_on
          # (keeping the focus: the value stays 300 here although the lens goes: one step after the hold, a second one like a new far subject; trust is not lost for that)
          and (not follow_on or (head['taken'] == head['servos'] >= 2 and (head['untaken'], head['direct_dead'], head['distrusts']) == (0, 0, 0))))   # (version 17: more steps in the same frames)
    if follow_on:
        q = head['probes']
        check(f"  the first large step is in the file frame by frame ({len(q)} such steps): its size, the value it was sized by, the lens's movement since and every new result in the 16 frames after it",
              len(q) >= 1 and q[0]['units'] == next(r['step'] for r in waiting if r['marks'] & 128) and q[0]['direction'] == 1 and q[0]['frames'][0]['moved'] == q[0]['units']
              and all(f['new'] and f['valid'] and f['areas'] == 5 and f['median'] in range(300, 305) for f in q[0]['frames'][:10]) and any('lens stopped at +1' in line for line in read_quick.probe_lines(head)))
        f0, f1 = q[0]['pre'], q[0]['frames'][3]
        s16 = lambda v: v - 65536 if v > 32767 else v
        check('  with what else the phase block says, in those frames and in every standby record: the block\'s lens position less the lens\'s own (-3), the factory\'s own "how far" per area (the middle of its two ends: -91, -92, -93, 94, -95) and their median over the reliable areas (-92), the direction per area and the factory\'s quality flags',
              (f0['d14'], f0['mid'], f0['dirs'], f0['quality'], f0['moved']) == (-3, [-91, -92, -93, 94, -95], 0b10111, 0b11011, 0) and (f1['d14'], f1['mid'], f1['val'][1:], f1['rel']) == (-3, [-91, -92, -93, 94, -95], [300] * 4, REL)
              and all((s16(r['base']), s16(r['lens_speed']), r['last_amount']) == (-3, -92, 0b10111 | 0b11011 << 8) for r in waiting))
    check('focusing records: every frame with a vote; time from 0; lens position, phase values, the row and the age of the result, the vote and what replaced it, the step, the lens control\'s speed and motor fields',
          focusing[0]['t_us'] == 0 and all(r['base'] == 3 and r['stock_verdict'] == 3 for r in focusing) and (not direction_on or sum(1 for r in focusing if r['forced'] == 2) == (1 if IN_SEARCH else 0)) and focusing[-1]['median'] in range(29, 37)
          and (not steps_on or sum(1 for r in focusing if r['marks'] & 1) == (1 if IN_SEARCH else 0)) and [r['run'] for r in focusing[:2]] == [1, 2] and all(r['age'] == 0 for r in focusing))
    check('standby records: one in eight frames and the frames of a request or a step; the monitor\'s scene flag and the camera\'s fields', len(waiting) in range(7, 14) and all(r['direction'] == 1 and r['verdict'] == 1 for r in waiting)
          and (not standby_on or sum(1 for r in waiting if r['marks'] & 32) == 1) and waiting[0]['count'] == 1
          and (not follow_on or (sum(1 for r in waiting if r['marks'] & 128) == head['servos'] and all(r['step'] >= 6 for r in waiting if r['marks'] & 128)
                                 and waiting[0]['lens'] & 255 == 0 and any(r['lens'] & 0x1ff == 0x102 for r in waiting if r['marks'] & 128))))
    check('the reader\'s summary names the search and the standby', any('search' in line for line in read_quick.summary(head, rows)) and any('standby' in line for line in read_quick.summary(head, rows)))
    c.call(L['stopStub'], O)
    check('a second stop without frames writes nothing', c.closed == 1)
    c.phase(far(0), REL); c.call(L['wobbleStub'], O); c.call(L['stopStub'], O); head2, rows2 = read_quick.parse(c.written)
    check('the next recording starts clean: one frame, one record, no row carried over', c.closed == 2 and head2['frames'] == 1 and len(rows2) == 1 and rows2[0]['run'] == 1 and rows2[0]['t_us'] == 0)
else:
    check('recording off: no file', c.opened is None)
c = Cam(image); c.w32(O + 0x15c8, 0); c.native(STEP, lambda c: (c.events.append(('step', c.r(0), c.r(1))), 5)[1])
check('no wobbling object: the step is simply called and its result returned', c.call(L['wobbleStub'], O) == 5 and c.events == [('step', O, 1)])
c = Cam(image); c.wobbler(); c.native(VOTE, lambda c: 3)
check('the vote stub outside the module\'s step (no state yet): the official result', c.call(L['voteStub'], W, 1) == 3)
c = Cam(image); c.native(MONITOR, lambda c: 0); c.requests = []; c.native(RESTART, lambda c: (c.requests.append(1), 1)[1]); c.phase([300] * 5, REL)
for k in range(100): c.call(L['monitorStub'], O, 0, 0, 0)
check('the monitor stub before any focusing frame (no state yet): nothing asked, nothing allocated', c.requests == [] and c.allocs == [])
c = travel_cam(direction=0, stock=3, img=built)
c.native(MONITOR, lambda c: 0); c.native(RESTART, lambda c: 1); c.native(LENS_STATE, lambda c: 0)
for k in range(3): frame(c, far(k), 1)
c.call(L['stopStub'], O)
check('the build as it is (no file service): three focusing frames and the end of the recording open no file and write nothing; the official callback ran', (c.opened is None and c.written is None and c.closed == 0 or (c.opened or '').startswith('C:\\V')) and ('stop', O) in c.events)   # (a full build with 4K gives the module its file service: its file is written)
if follow_on:
    # version 36, the take-over in a closed loop (take_quick.py: the module's real code; a model camera search ended by the module's write or at its contrast peak)
    import take_quick as TQ
    sq = lambda v: [(e['cls'], e['how']) for e in v['searches']]
    rng5 = random.Random(5)
    def d8(fr, p, s):
        v = ((240.0 if fr > 90 else 160.0) - p) / 0.39 + rng5.gauss(0, 15)
        return [min(65534, max(0, int(abs(v))))] * 5, ([20] * 5 if s or fr <= 90 else [20, 20, 200, 200, 200]), 1 if v < 0 else 0
    v = TQ.sim(image, d8, lambda f: 240.0 if f > 90 else 160.0, 120.0, 30 * 12, latch=0x3f, share=0.39)['head']['v36']
    check(f'version 36, rule E (TW_ONCE 0): the opening search taken over; a later search let through for one or two areas is the camera\'s own (searches (class, how): {sq(v)})', v['writes_total'] == 1 and sq(v)[0] == (1, 1) and (2, 0) in sq(v))
    lg = TQ.sim(image, lambda fr, p, s, g=TQ.live(0.30, sd=5): g(fr, p, 200.0), lambda f: 200.0, 100.0, 30 * 8, latch=0, share=0.30, ignore_write=True); v = lg['head']['v36']
    check(f'  rule F: a write the camera does not act on: fallback 8 step calls later (frame {v["fallback_tick"]}), the camera\'s search ends it, no debt search after it ({sq(v)}, lens {lg["track"][-1][1]:.0f}, focus 200)', v['writes_total'] == 1 and v['fallback_tick'] and not v['debt_tick'] and sq(v) == [(1, 2)] and abs(lg['track'][-1][1] - 200) <= 3)
    for lv, sh in ((0, 0.30), (0x3f, 0.39)):
        g = TQ.live(sh, sd=5)
        d = lambda fr, p, s, g=g: g(fr, p, 200.0) if fr <= 4 else ([300 + fr % 7, 310, 290, 305, 295], [200] * 5, 1)
        lg = TQ.sim(image, d, lambda f: 200.0, 100.0, 30 * 8, latch=lv, share=sh); v = lg['head']['v36']
        check(f'  rule G, latch {lv:#04x}: the data gone after the take-over (no reliable area): the debt {(v["debt_tick"] - v["writes"][0]["tick"]) / 29.97:.2f} s after the write, one camera search asked for ({v["asks"]}), left alone, ending at the focus ({sq(v)}, lens {lg["track"][-1][1]:.0f})',
              v['writes_total'] == 1 and 2.0 <= (v['debt_tick'] - v['writes'][0]['tick']) / 29.97 <= 2.5 and v['asks'] == 1 and sq(v) == [(1, 1), (5, 0)] and abs(lg['track'][-1][1] - 200) <= 3)
        foc = lambda f: 200.0 + max(0, min(f - 30, 180)) * 20 / 29.97
        lg = TQ.sim(image, lambda fr, p, s, g=TQ.live(sh, sd=5): g(fr, p, foc(fr)), foc, 100.0, 30 * 10, latch=lv, share=sh); v = lg['head']['v36']
        check(f'  rule G, latch {lv:#04x}: a subject walking away at 20 u/s from 1 s on, followed by the module: no debt ({v["debt_tick"]}; {len(lg["moves"])} steps; searches {sq(v)})', v['writes_total'] == 1 and not v['debt_tick'] and sq(v) == [(1, 1)])
    g = TQ.live(0.39, sd=5); rr = random.Random(9)
    d = lambda fr, p, s: g(fr, p, 200.0) if fr <= 4 else ([int(150 + rr.gauss(0, 8))] * 5, [20] * 5, 1)
    lg = TQ.sim(image, d, lambda f: 200.0, 100.0, 30 * 8, latch=0x3f, share=0.39); h = lg['head']; v = h['v36']
    check(f'  rule H: dead data right after the take-over (far 150 whatever the lens does): dead without a probe and without a step back to the take-over place (probes {h["v34"]["probes"]}, steps back {h["gap"]["dead_backs"]}, dead verdicts {h["gap"]["deads"]}); the next search left alone ({sq(v)[:3]})',
          h['v34']['probes'] == 0 and h['gap']['dead_backs'] == 0 and h['gap']['deads'] >= 1 and sq(v)[1] == (5, 0))
    lg = TQ.sim(image, lambda fr, p, s, g=TQ.live(0.39, sd=5): g(fr, p, 200.0), lambda f: 200.0, 100.0, 30 * 4, latch=0x3f, share=0.39, stop_at=6)
    v1, v = lg['stopped']['v36'], lg['head']['v36']
    check(f'  rule K: the recording stopped between the write and the search\'s end: its file has the write and the search not ended ({sq(v1)}, end {v1["searches"][0]["end"]}); the next recording begins clean (writes {[w["tick"] for w in v["writes"]]}, searches {sq(v)}, fallback {v["fallback_tick"]}, debt {v["debt_tick"]})',
          v1['writes_total'] == 1 and v1['searches'][0]['end'] == 0 and v['writes_total'] == 1 and v['writes'][0]['tick'] < 12 and sq(v) == [(1, 1)] and not v['fallback_tick'] and not v['debt_tick'])
if failed: sys.exit(f'{len(failed)} FAILED, {passed[0]} passed')
print(f'ALL PASS ({passed[0]} checks)')
