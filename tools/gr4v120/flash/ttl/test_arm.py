# SPDX-License-Identifier: GPL-2.0-only
"""Flash TTL as built into the firmware, run instruction by instruction (armlite.py): the six stubs are entered as
the camera enters them, the appended module runs from the patched image, the camera's own functions it calls are replaced
by Python. Same twelve shots as host_test.c (its five plain shots and four with a target box on the 16 x 16 grid: the
camera's selected face, its face table, subject recognition's box, and that box with the context's `subject` word set
to 0; then on 64 x 64 a small backlit face, the pre-emission split over the two frames after the pulse, and subject
recognition's box); the record of each shot must equal the host build's, byte for byte, and X / the pre-emission level must come
back as the host build returned them. The AE's settings snapshot (FS, at [object + 0x20]) and subject recognition's
counters (struct pl_static at 0x55839080) are laid out in the emulated memory as on the camera and read by the module's
own code; with the context's `subject` word 0 not one word of the counters may be read.

The context the stubs pass (struct ctx in flttl.c) is read from the image. When its file service is a native of the
camera (test builds, `flashTtlFiles`), the records and the three frames' block values after them are written to the card
and compared as written; when it is the build's own stub (GR Mod builds give the module no file service), nothing may be
opened and the record is compared in RAM after the shot (all but `files`, which then stays 0). A build with subjectAf has
the counters' address in the context; without it the test puts it there itself for the subject shots.

usage: test_arm.py PATCHED_RTOS.bin HOST_LOGS.bin
  PATCHED_RTOS.bin: the RTOS section of a build with flashTtl;  HOST_LOGS.bin: from `host_test HOST_LOGS.bin`."""
import os, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from armlite import Arm, M

RTOS = open(sys.argv[1], 'rb').read()
HOST = open(sys.argv[2], 'rb').read()
LOG = 852
SHOTS_N = 12
BASE, RAM, HEAP, OBJ, STACK, STOP = 0x53000000, 0x55839000, 0x57000000, 0x58000000, 0x5a000000, 0xfffffff0
FRAME_CALL, FRAME_AE, PULSE_CALL, PULSE = 0x5368b3d0, 0x536918c0, 0x53797070, 0x537964f8
FREE_STEP_CALL, ADD_STEP, STATUS_CALL, STATUS_SET = 0x5368774c, 0x53684ca4, 0x53a9b70c, 0x537986e0
X_CALL, X_FN, LEVEL_CALL, LEVEL_SET = 0x536a5198, 0x5369ceb8, 0x536a562c, 0x536a3a04
word = lambda a: struct.unpack_from('<I', RTOS, a - BASE)[0]
target = lambda a: (a + 8 + 4 * ((word(a) & 0xffffff) - (1 << 24 if word(a) & 0x800000 else 0))) & M
FRAME_STUB, PULSE_STUB, DELAY_STUB, STATUS_STUB, X_STUB, LEVEL_STUB = (target(a) for a in (FRAME_CALL, PULSE_CALL, FREE_STEP_CALL, STATUS_CALL, X_CALL, LEVEL_CALL))
assert X_STUB != X_FN and LEVEL_STUB != LEVEL_SET and FRAME_STUB != FRAME_AE, 'this image does not have flash TTL'
assert len(HOST) == SHOTS_N * LOG, 'HOST_LOGS.bin is not twelve logs (host_test.c of this version)'
# The context: the frame stub loads it with movw r0 / movt r0 after its first two instructions.
mov_imm = lambda w: ((w >> 4) & 0xf000) | (w & 0xfff)
assert word(FRAME_STUB + 8) & 0xfff0f000 == 0xe3000000 and word(FRAME_STUB + 12) & 0xfff0f000 == 0xe3400000, 'frame stub: no movw / movt r0'
CTX = mov_imm(word(FRAME_STUB + 8)) | mov_imm(word(FRAME_STUB + 12)) << 16
assert word(CTX) == 0x4c54464c, 'context magic'
SLOT, ALLOC, TIMER_H, TICK, ELAPSED, FLASH_H, FILE_H, AE_H, SETTINGS_H, FLASH_MODE, SUBJ = (word(CTX + 4 * k) for k in range(1, 12))
PL, UI_W, UI_H = 0x55839080, 720 << 12, 480 << 12
FILES = not (word(FILE_H) == 0xe3a00000 and word(FILE_H + 4) == 0xe12fff1e)  # a native, not the build's `mov r0,#0; bx lr`
print(f'context at {CTX:#x}, state pointer in {SLOT:#x}, ' + ('records written to the card' if FILES else 'no file service: records compared in RAM') +
      (', subject recognition built in' if SUBJ else ', no subject recognition in this build (its address is put into the context for the subject shots)'))
assert SUBJ in (0, PL), 'context word 11'

bits = lambda f: struct.unpack('<I', struct.pack('<f', f))[0]

fails = 0
def check(name, ok):
    global fails
    print(('PASS ' if ok else 'FAIL ') + name); fails += not ok

cpu = Arm()
cpu.map(BASE, RTOS)
ram = cpu.map(RAM, bytes(0x1000))
heap = cpu.map(HEAP, bytes(0x20000))
obj = cpu.map(OBJ, bytes(0x60000))
stack = cpu.map(STACK, bytes(0x10000))
# objects (camera offsets)
TIMER, TIMER_HOLD, FLASH, FLASH_HOLD, RECORD, AE_HOLD, FS, FILE_HOLD, VT, SET, SETTINGS_HOLD, SETTINGS, TASK, LVX, CALC, FC, OBJECT, RESULT, RAW, SNAP = (OBJ + k for k in
    (0x000, 0x040, 0x100, 0x200, 0x400, 0xa00, 0xa40, 0xa80, 0xb00, 0xc00, 0xe00, 0xe20, 0xe40, 0xe80, 0xf80, 0xfc0, 0x1000, 0x3000, 0x40000, 0x20000))
OPEN, WRITE, CLOSE = 0xf0000100, 0xf0000200, 0xf0000300
put = lambda a, v: cpu.wr(a, v)
if not SUBJ: cpu.wr(CTX + 44, PL)                               # as a build with subjectAf (restored at the end)
put(TIMER_HOLD + 0xc, TIMER); put(TIMER + 8, 0xffffffff)
put(FLASH_HOLD + 0x10, FLASH); cpu.wr(FLASH + 0x14, 0x10, 1)
for i in range(32): cpu.wr(FLASH + 0x6c + i, i + 1, 1)
put(AE_HOLD + 8, RECORD); cpu.wr(RECORD + 0x3e, 0x10, 2)
put(FILE_HOLD + 0x14, FS); put(FS, VT); put(VT + 0x20, OPEN); put(VT + 0x2c, WRITE); put(VT + 0x24, CLOSE)
put(OBJECT + 8, SET); put(SET + 8, RESULT); put(TASK + 0x34, OBJECT); put(OBJECT + 0x1474, LVX); put(CALC + 0x18, RECORD)
put(OBJECT + 0x1488, bits(3.0)); put(SET + 0x94, 1024); put(SET + 0x12c, bits(0.25))
put(RESULT + 0x1400c, RAW); put(SETTINGS_HOLD + 4, SETTINGS); put(OBJECT + 0x20, SNAP)   # FS, the AE's settings snapshot
cpu.wr(RESULT, 16, 2); cpu.wr(RESULT + 2, 16, 2)
for i in range(4): cpu.wr(RESULT + 0x14010 + 2 * i, 256, 2)

state = dict(mode=0, steps=[], sets=[], levels=[], now_us=0, allocs=0, heap=HEAP, ae_calls=0, pulse_calls=[], opens=[], written=[], blocks=[], closes=0, x=0, x_calls=[], pl_reads=0)
def h_alloc(c):
    n = c.r[0]; state['allocs'] += 1; a = state['heap']; state['heap'] += (n + 15) & ~15
    for k in range(n): heap[a - HEAP + k] = 0xaa                # operator new does not clear
    c.ret(a)
def h_open(c):
    name = bytearray()
    a = c.r[1]
    while c.rd(a, 1): name.append(c.rd(a, 1)); a += 1
    state['opens'].append((name.decode(), c.r[2], c.rd(c.r[13])))  # name, third argument, fifth argument (on the stack)
    c.wr(c.r[3], 77); c.ret(1)
def h_write(c):
    if c.r[1] == 77 and c.rd(c.r[13]) == 0:
        buf, o = c.find(c.r[2], c.r[3])
        (state['written'] if c.r[3] == LOG else state['blocks']).append(bytes(buf[o:o + c.r[3]]))
    c.ret(c.r[3])
def h_close(c): state['closes'] += c.r[1] == 77 and c.r[2] == 0; c.ret(1)
def h_x(c):
    state['x_calls'].append((c.r[0], c.r[14])); c.s[0] = state['x']
    c.r[0] = c.r[1] = c.r[2] = c.r[3] = c.r[12] = 0xdead0000     # what a call may destroy
    c.ret()
cpu.hooks.update({
    ALLOC: h_alloc, TIMER_H: lambda c: c.ret(TIMER_HOLD), FLASH_H: lambda c: c.ret(FLASH_HOLD), AE_H: lambda c: c.ret(AE_HOLD),
    TICK: lambda c: c.ret((0x80000000 - state['now_us'] * 27) & M),
    ELAPSED: lambda c: c.ret(66700000 if c.r[1] == c.r[2] else ((c.r[1] - c.r[2]) & M) // 27),   # as 0x5391ca74: equal counts are a whole period
    FRAME_AE: lambda c: (state.__setitem__('ae_calls', state['ae_calls'] + 1), c.ret(0x12345678))[1],
    PULSE: lambda c: (state['pulse_calls'].append((c.r[0], c.r[1], c.r[14])), c.ret(0))[1],
    OPEN: h_open, WRITE: h_write, CLOSE: h_close, X_FN: h_x,
    SETTINGS_H: lambda c: c.ret(SETTINGS_HOLD), FLASH_MODE: lambda c: c.ret(state['mode'] if c.r[0] == SETTINGS else 99),
    STATUS_SET: lambda c: (state['sets'].append((c.r[0], c.r[1], c.r[2], c.r[14])), c.ret(0))[1],
    LEVEL_SET: lambda c: (state['levels'].append((c.r[0], c.r[1], c.r[2], c.r[3], c.r[14])), c.ret(0))[1],
    **({FILE_H: lambda c: c.ret(FILE_HOLD)} if FILES else {}),
    ADD_STEP: lambda c: (state['steps'].append((c.r[0], c.r[1], c.r[2], c.r[3], c.rd(c.r[13]), c.rd(c.r[13] + 4), c.rd(c.r[13] + 8), c.rd(c.r[13] + 12), c.r[14])), c.ret(0))[1]})

SP0 = STACK + 0xf000
all_ok = True
def enter(stub, r0, r1, sp=None, r7=None):
    """Call a stub with the callee-saved registers the camera has there; they and sp must come back, nothing may be written into the image."""
    global all_ok
    saved = [0x44440000 + k for k in range(8)]
    saved[0] = TASK                                                 # the live view exposure task's object (frame stub reads [r4 + 0x34])
    if r7 is not None: saved[3] = r7
    for k in range(4, 12): cpu.r[k] = saved[k - 4]
    cpu.writes.clear()
    cpu.call(stub, (r0, r1, 0x9999, 0x8888), sp=sp or SP0, stop=STOP, limit=20_000_000)
    ok = cpu.r[13] == (sp or SP0) and [cpu.r[k] for k in range(4, 12)] == saved and not [a for a, n in cpu.writes if BASE <= a < BASE + len(RTOS)]
    all_ok &= ok
    return ok

def frame(): return enter(FRAME_STUB, OBJECT, 0)
def pulse(): return enter(PULSE_STUB, 0x1111, 0x2222)
def status(byte):
    """The status read stores its two bytes: r0 = the manager, r1 = first byte, r2 = second. Returns the first byte as stored."""
    state['sets'].clear()
    ok = enter(STATUS_STUB, FLASH, byte)
    got = state['sets'][0] if len(state['sets']) == 1 else (0, None, 0, 0)
    return got[1] if ok and got[0] == FLASH and got[2] == 0x9999 and got[3] == STOP else None
def level(value, flash_state):
    """The output level setter call: r0 = flash data, r1 = level; r7 = flash state. Returns the level as stored."""
    state['levels'].clear()
    ok = enter(LEVEL_STUB, FC, value, r7=flash_state)
    got = state['levels'][0] if len(state['levels']) == 1 else (0, None, 0, 0, 0)
    return got[1] if ok and got[0] == FC and got[2:] == (0x9999, 0x8888, STOP) else None
def x(value_bits):
    """The formula call: r0 = calculation object, X comes back in s0. Returns s0 after the stub."""
    state['x'] = value_bits; state['x_calls'].clear(); cpu.s.clear()
    ok = enter(X_STUB, CALC, 0x2222)
    return cpu.s.get(0) if ok and state['x_calls'] and state['x_calls'][0][0] == CALC and len(state['x_calls']) == 1 else None
def delay(mode, kind):
    """The add-step call for the "free live view" step as the plan builder makes it: four stack arguments, the first the delay."""
    state['mode'] = mode; cpu.wr(FLASH + 0x14, kind, 1); state['steps'].clear()
    sp = SP0 - 16
    for k, v in enumerate((0, 0x51, 0x52, 0x53)): cpu.wr(sp + 4 * k, v)
    ok = enter(DELAY_STUB, 0x1111, 0x2222, sp)
    return ok, state['steps'][0] if len(state['steps']) == 1 else None

def pixel(pattern, lit, row, col, rows=16, columns=16):
    v = 200 + (row * 7 + col * 3) % 16
    centre = rows // 4 <= row < rows * 3 // 4 and columns // 4 <= col < columns * 3 // 4
    if not lit: return v
    if pattern == 1: return v + (600 if centre else 10 + (row * 13 + col * 7) % 80)
    if pattern == 2: return v + (400 if rows // 4 <= row < rows * 5 // 8 else 0)
    if pattern == 3: return v + (3800 if centre else 10 + (row * 13 + col * 7) % 80)
    if pattern == 4: return v + 5
    if pattern == 5: return v + 800 + (row * 13 + col * 7) % 1400
    return v
def fill(pattern, lit):
    raw = bytearray()
    for row in range(16):
        raw += struct.pack('<16I', *[row * col for col in range(16)])
        for col in range(16):
            g = pixel(pattern, lit, row, col)
            raw += struct.pack('<4I', 100, 100 * (256 + g // 2), 100 * (256 + g), 100 * (256 + g // 3))
    obj[RAW - OBJ:RAW - OBJ + len(raw)] = raw

want = lambda ms: (0x1111, 0x2222, 0x9999, 0x8888, ms, 0x51, 0x52, 0x53, STOP)
ok = pulse()
check('pulse before the first frame: no state, original call made with r0, r1, lr intact', ok and state['allocs'] == 0 and cpu.rd(SLOT) == 0 and state['pulse_calls'] == [(0x1111, 0x2222, STOP)])
check('X, level and status with no state: passed through', x(bits(3.0)) == bits(3.0) and level(0x40, 0xa) == 0x40 and status(0x20) == 0x20)
cpu.wr(FLASH + 0x14, 0, 1)
ok = frame()
check('no GF-2 class flash: the camera\'s AE still runs, nothing else', ok and state['ae_calls'] == 1 and state['allocs'] == 0 and cpu.rd(SLOT) == 0)
res = [delay(m, 0x10) for m in range(4)] + [delay(1, 2), delay(3, 0)]
check('free-live-view step: delay 150 ms with a GF-2 class flash in the two red-eye modes, else 0; the other arguments and lr untouched',
      all(ok for ok, _ in res) and [s for _, s in res] == [want(0), want(150), want(0), want(150), want(0), want(0)])
cpu.wr(FLASH + 0x14, 0x10, 1)

# distance mm, the camera's Dv, scene Ev, live view time, gain, X, pattern, expected pre-emission level (as host_test.c)
SHOTS = [(1200, 0.526, 5.0, 16000, 4096, 3.0, 1, 60), (400, -2.64, 6.5, 8000, 2048, 0.5, 2, 42), (3000, 3.17, 4.0, 16000, 8192, 5.0, 3, 0x40),
         (2000, 2.0, 5.0, 16000, 4096, 4.0, 4, 0x40), (9000, 6.34, 5.0, 16000, 4096, 6.5, 5, 0x40)]
for n, (mm, dv, ev, t_us, gain, xin, pattern, want_level) in enumerate(SHOTS):
    host = HOST[n * LOG:(n + 1) * LOG]
    host_x_out = struct.unpack_from("<I", host, 0xc4)[0] or bits(xin)   # x_out_bits; 0 when X was left alone
    t0 = 1000000 + n * 3000000
    put(RECORD + 0x584, mm); put(RECORD + 0x84, bits(dv)); put(RECORD + 0x140, bits(ev)); put(RECORD + 0x64, bits(ev + 1))
    put(LVX + 0xa0, t_us); put(LVX + 0x9c, gain)
    cpu.wr(FLASH + 0x77, 1, 1); cpu.wr(FLASH + 0x84, 0, 1)
    fill(pattern, 0)
    state['now_us'] = t0; frame()
    state['now_us'] = t0 + 16000; frame()
    state['now_us'] = t0 + 18000
    got = [level(70, 3), level(0x30, 0xa), level(0x40, 0xa)]
    cpu.wr(FLASH + 0x6c, want_level, 1); cpu.wr(FLASH + 0x84, want_level - 1, 1)
    before = x(bits(xin))
    state['now_us'] = t0 + 20000; pulse()
    state['now_us'] = t0 + 30000
    held = [status(0x20), status(0x21)]
    unmeasured = x(bits(xin))
    fill(pattern, 1)
    state['now_us'] = t0 + 32000; frame()
    fill(pattern, 0)
    state['now_us'] = t0 + 48000; frame()
    state['now_us'] = t0 + 200000
    out = [x(bits(xin)), x(bits(xin))]
    state['now_us'] = t0 + 700000
    late = status(0x20)
    cpu.wr(FLASH + 0x6c, 60, 1)
    state['now_us'] = t0 + 1000000; frame()
    if FILES:
        w = state['written'][n] if len(state['written']) == n + 1 else b''
    else:  # the record in RAM (struct state starts with it); `files` stays 0 without a file service
        rec = bytes(heap[cpu.rd(SLOT) - HEAP:cpu.rd(SLOT) - HEAP + LOG])
        w = rec if struct.unpack_from('<I', rec, 16)[0] == 0 and not state['written'] else b''
        host = host[:16] + bytes(4) + host[20:]
    check(f'shot {n + 1}: pre-emission level {got[2]:#x} for {mm} mm, other levels as they were; X {struct.unpack("<f", struct.pack("<I", out[0]))[0]:.3f} as the host build; '
          'status held for 600 ms; before the measurement X as it was',
          got == [70, 0x30, want_level] and before == bits(xin) and unmeasured == bits(xin) and out == [host_x_out, host_x_out] and held == [0x21, 0x21] and late == 0x20)
    check(f'shot {n + 1}: the record ' + ('written to the card' if FILES else 'in RAM') + f' ({len(w)} bytes) equals the host build\'s, byte for byte', w == host)
# ---- version 10: the shots with a target box (as host_test.c's 16 x 16 face shots) ----
plain_rd = cpu.rd
def watched_rd(a, n=4):
    if PL <= a < PL + 0x200: state['pl_reads'] += 1
    return plain_rd(a, n)
cpu.rd = watched_rd
def fs_clear():
    for k in range(0, 0x600, 4): put(SNAP + k, 0)
    cpu.wr(SNAP + 0x11e, 1, 2)                                     # the focus mode word: one in which the AE takes faces
def fs_rect(at, r): [put(at + 4 * k, v) for k, v in enumerate(r)]
def pl_set(box_id, tick, used, gated, r):
    for k in range(0, 0x200, 4): put(PL + k, 0)
    put(PL + 0xa4, box_id); put(PL + 0xa8, tick); put(PL + 0xac, used); put(PL + 0x9c, gated); fs_rect(PL + 0x84, r)
def blocks_box(c0, c1, r0, r1, n=16): return [(c1 + 1 - c0) * UI_W // n, (r1 + 1 - r0) * UI_H // n, c0 * UI_W // n, r0 * UI_H // n]
def paint(bg, face_pre, face_gain, spill, fc0, fc1, fr0, fr1, lit0, lit1, olit0, olit1, clip):
    """host_test.c's paint(): 64 x 64 per-pixel green of the frame before, fl and other"""
    pre, fl, ot, i = [], [], [], 0
    for row in range(64):
        for col in range(64):
            face = fr0 <= row <= fr1 and fc0 <= col <= fc1
            v = face_pre * (8 + (row * 5 + col * 3) % 16) // 16 + (row + col) % 8 if face else bg + (row * 7 + col * 3) % 16
            if face: gain = 3500 if (i * clip) % 64 < clip else face_gain; i += 1
            else: gain = spill * (4 + (col * 7) % 24) // 16
            pre.append(v); fl.append(v + (gain if lit0 <= row < lit1 else 0)); ot.append(v + (gain if olit0 <= row < olit1 else 0))
    return pre, fl, ot
A1 = (150, 30, 300, 3, 28, 35, 20, 27, 0, 64, 0, 0, 0)        # host_test.c's A1: a small backlit face
SPLIT = (150, 30, 300, 3, 28, 35, 28, 35, 0, 32, 32, 64, 0)    # the pre-emission split over fl and other
def px_frames():
    pre, fl = [], []
    for row in range(16):
        for col in range(16):
            face = 6 <= row <= 9 and 6 <= col <= 9
            v = 40 + (row + col) % 8 if face else 200 + (row * 7 + col * 3) % 16
            pre.append(v); fl.append(v + (400 if face else 4))
    return pre, fl, list(pre)
def fill_px(px, n=16):
    raw = bytearray()
    for row in range(n):
        raw += struct.pack(f'<{n}I', *[row * col for col in range(n)])
        for col in range(n):
            g = px[row * n + col]
            raw += struct.pack('<4I', 100, 100 * (256 + g // 2), 100 * (256 + g), 100 * (256 + g // 3))
    obj[RAW - OBJ:RAW - OBJ + len(raw)] = raw
BOX, SMALL, BIG = blocks_box(6, 9, 6, 9), blocks_box(1, 2, 1, 2), blocks_box(0, 13, 0, 13)
for n in range(5, 12):
    grid = 16 if n < 9 else 64
    cpu.wr(RESULT, grid, 2); cpu.wr(RESULT + 2, grid, 2)
    pre_px, fl_px, ot_px = px_frames() if n < 9 else paint(*(SPLIT if n == 10 else A1))
    host = HOST[n * LOG:(n + 1) * LOG]
    host_x_out = struct.unpack_from("<I", host, 0xc4)[0] or bits(3.0)
    fs_clear(); pl_set(0, 0, 0, 0, [0, 0, 0, 0])
    if n == 5: put(SNAP + 0x5cc, 1); fs_rect(SNAP + 0x594, BOX)                    # the selected face, in use
    if n == 6:                                                                      # the face table: 60-byte entries from + 0x144, + 0x38 valid
        for i, (valid, r) in {0: (1, SMALL), 1: (1, BOX), 3: (0, BIG)}.items(): fs_rect(SNAP + 0x144 + 60 * i, r); put(SNAP + 0x144 + 60 * i + 0x38, valid)
    if 7 <= n <= 8: pl_set(5, 1234, 5, 3, BOX)
    if n >= 9: box64 = blocks_box(28, 35, 28 if n == 10 else 20, 35 if n == 10 else 27, 64)
    if n in (9, 10): put(SNAP + 0x5cc, 1); fs_rect(SNAP + 0x594, box64)
    if n == 11: pl_set(6, 4321, 6, 17, box64)
    subject_word = 0 if n == 8 else PL
    cpu.wr(CTX + 44, subject_word)                                  # the test's own write into the image's context (not the module's)
    reads0 = state['pl_reads']
    t0 = 1000000 + n * 3000000
    put(RECORD + 0x584, 1200); put(RECORD + 0x84, bits(0.526)); put(RECORD + 0x140, bits(6.0)); put(RECORD + 0x64, bits(7.0))
    put(LVX + 0xa0, 16000); put(LVX + 0x9c, 4096)
    cpu.wr(FLASH + 0x77, 1, 1); cpu.wr(FLASH + 0x84, 0, 1)
    fill_px(pre_px, grid)
    state['now_us'] = t0; frame()
    state['now_us'] = t0 + 16000; frame()
    state['now_us'] = t0 + 18000
    lv = level(0x40, 0xa)
    cpu.wr(FLASH + 0x6c, lv, 1); cpu.wr(FLASH + 0x84, lv - 1, 1)
    state['now_us'] = t0 + 20000; pulse()
    fill_px(fl_px, grid); state['now_us'] = t0 + 32000; frame()
    fill_px(ot_px, grid); state['now_us'] = t0 + 48000; frame()
    state['now_us'] = t0 + 200000
    out = x(bits(3.0))
    fill_px(pre_px, grid); cpu.wr(FLASH + 0x6c, 60, 1)
    state['now_us'] = t0 + 1000000; frame()
    host_cmp = host
    if FILES:
        w = state['written'][n] if len(state['written']) == n + 1 else b''
        blocks = state['blocks'][n] if len(state['blocks']) == n + 1 else b''
        want = b''.join(struct.pack('<4096I', *([100 * v for v in px] + [0] * (4096 - grid * grid))) for px in (pre_px, fl_px, ot_px))
        check(f'shot {n + 1}: the three frames after the record ({len(blocks)} bytes) are pre, fl and other, as the host build wrote them', blocks == want)
    else:
        rec = bytes(heap[cpu.rd(SLOT) - HEAP:cpu.rd(SLOT) - HEAP + LOG])
        w = rec if struct.unpack_from('<I', rec, 16)[0] == 0 and not state['written'] else b''
        host_cmp = host[:16] + bytes(4) + host[20:]
    src = struct.unpack_from('<I', w, 644)[0] if len(w) == LOG else None
    what = ['selected face', 'face table', 'subject box', 'subject box, context word 0', '64 x 64, backlit face', '64 x 64, pre-emission split over two frames', '64 x 64, subject box'][n - 5]
    check(f'shot {n + 1} ({what}): source {src}, level {lv}, X {struct.unpack("<f", struct.pack("<I", out))[0]:.3f} as the host build; record equals the host build\'s, byte for byte',
          out == host_x_out and w == host_cmp and src == [1, 2, 3, 0, 1, 1, 3][n - 5])
    if n == 8: check('context word 0: not one word of subject recognition\'s counters read', state['pl_reads'] == reads0)
    else: check(f'shot {n + 1}: subject recognition\'s counters read ({state["pl_reads"] - reads0} reads)', state['pl_reads'] > reads0)
cpu.wr(CTX + 44, SUBJ)
check(f'face(): the barriers between its two stores ran ({getattr(cpu, "barriers", 0)} dmb)', getattr(cpu, 'barriers', 0) > 0)
check('all stub calls: registers r4-r11 and sp preserved, no write into the image', all_ok)
check('operator new called once; the pointer is in the RAM slot', state['allocs'] == 1 and cpu.rd(SLOT) == HEAP)
if FILES:
    check('twelve files: open(name, 0, &handle, 0), the record and the frames written, close each', len(state['opens']) == 12 and state['closes'] == 12 and len(state['blocks']) == 12 and
          all(len(nm) == 15 and nm.startswith('C:\\FT') and nm.endswith('.BIN') and a == 0 and b == 0 for nm, a, b in state['opens']) and len({nm for nm, _, _ in state['opens']}) == 12)
else:
    check('no file service: nothing opened, written or closed', not state['opens'] and not state['written'] and state['closes'] == 0)
depth = SP0 - cpu.sp_min
check(f'stack use {depth} bytes (limit 512)', 0 < depth <= 512)
print(f'{cpu.steps} instructions interpreted')
print('ALL PASS' if not fails else 'SOME CHECKS FAILED')
sys.exit(1 if fails else 0)
