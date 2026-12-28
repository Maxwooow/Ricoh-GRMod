# SPDX-License-Identifier: GPL-2.0-only
"""The meter log as built into the firmware, run instruction by instruction (armlite.py): the frame stub is entered as the
camera enters it, the appended module runs from the patched image, the camera's own functions it calls are replaced by
Python. Every record must be, byte for byte, what read_ml.py's layout says of the emulated memory.

usage: test_arm.py PATCHED_RTOS.bin    (the RTOS section of a build with the test option meterLog)"""
import os, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from armlite import Arm, M
import read_ml

RTOS = open(sys.argv[1], 'rb').read()
BASE, RAM, HEAP, OBJ, STACK, STOP = 0x53000000, 0x55839000, 0x57000000, 0x58000000, 0x5a000000, 0xfffffff0
word = lambda a: struct.unpack_from('<I', RTOS, a - BASE)[0]
target = lambda a: (a + 8 + 4 * ((word(a) & 0xffffff) - (1 << 24 if word(a) & 0x800000 else 0))) & M
FRAME_CALL, FRAME_AE = 0x5368bd10, 0x53692200
assert word(FRAME_CALL) >> 24 == 0xeb and target(FRAME_CALL) - BASE < len(RTOS) and word(target(FRAME_CALL) + 4) >> 24 == 0xeb and target(target(FRAME_CALL) + 4) == FRAME_AE, 'this image does not have the meter log'
FRAME_STUB = target(FRAME_CALL)
mov_imm = lambda w: ((w >> 4) & 0xf000) | (w & 0xfff)
assert word(FRAME_STUB + 8) & 0xfff0f000 == 0xe3000000 and word(FRAME_STUB + 12) & 0xfff0f000 == 0xe3400000, 'frame stub: no movw / movt r0'
CTX = mov_imm(word(FRAME_STUB + 8)) | mov_imm(word(FRAME_STUB + 12)) << 16
assert word(CTX) == 0x4c4d5247, 'context magic'
SLOT, ALLOC, TIMER_H, TICK, ELAPSED, FILE_H, AE_H, GUARD, FOCUS, SETTINGS = (word(CTX + 4 * k) for k in range(1, 11))
assert word(CTX + 44) == 0 and SLOT == 0x55839018 and SETTINGS == 0x550832a8 + 4 and GUARD & 3 == 0
print(f'frame call {FRAME_CALL:#x}, stub {FRAME_STUB:#x}, context {CTX:#x}, guard {GUARD:#x}, focus state {FOCUS:#x}')

fails = 0
def check(name, ok):
    global fails
    print(('PASS ' if ok else 'FAIL ') + name); fails += not ok

cpu = Arm()
cpu.map(BASE, RTOS)
ram = cpu.map(RAM, bytes(0x1000))
low = cpu.map(0x5508 << 16, bytes(0x10000))          # the user settings, the focus request state and its guard
heap = cpu.map(HEAP, bytes(0x40000))
obj = cpu.map(OBJ, bytes(0x80000))
stack = cpu.map(STACK, bytes(0x10000))
TIMER, TIMER_HOLD, AE_HOLD, FILE_HOLD, FS, VT, TASK, RECORD, SET, LVX, SNAP, OBJECT, RESULT, RAW = (OBJ + k for k in
    (0x000, 0x040, 0x080, 0x0c0, 0x100, 0x140, 0x200, 0x400, 0xa00, 0xc00, 0x1000, 0x2000, 0x10000, 0x40000))
OPEN, WRITE, CLOSE = 0xf0000100, 0xf0000200, 0xf0000300
put = lambda a, v: cpu.wr(a, v)
def fill(a, n, seed):
    for k in range(0, n, 4): cpu.wr(a + k, (seed * 0x9e3779b1 + k * 0x85ebca6b) & M)
fill(RECORD, 0x588, 1); fill(SET, 0x130, 2); fill(LVX, 0xa4, 3); fill(SNAP, 0x5d0, 4); fill(OBJECT, 0x148c, 5); fill(RESULT, 0x40, 6); fill(RESULT + 0x14000, 0x18, 7)
fill(SETTINGS, 0xd00, 8); fill(FOCUS, 0x20, 9); fill(RAW, 64 * 64 * 5 * 4, 10)
put(TIMER_HOLD + 0xc, TIMER); put(AE_HOLD + 8, RECORD); put(FILE_HOLD + 0x14, FS); put(FS, VT); put(VT + 0x20, OPEN); put(VT + 0x2c, WRITE); put(VT + 0x24, CLOSE)
put(TASK + 0x34, OBJECT); put(OBJECT + 8, SET); put(SET + 8, RESULT); put(OBJECT + 0x1474, LVX); put(OBJECT + 0x20, SNAP); put(RESULT + 0x1400c, RAW)
def grid(columns, rows): cpu.wr(RESULT, columns, 2); cpu.wr(RESULT + 2, rows, 2)
def half(v): cpu.wr(FOCUS + 8, v, 1)
grid(64, 64); half(0); put(GUARD, 0)

st = dict(now=1000, allocs=0, heap=HEAP, alloc_ok=True, ae=0, opens=[], files=[], closes=0, file_ok=True, open_ok=True, write_us=7000)
def h_alloc(c):
    st['allocs'] += 1
    if not st['alloc_ok']: return c.ret(0)
    n = c.r[0]; a = st['heap']; st['heap'] += (n + 15) & ~15
    for k in range(n): heap[a - HEAP + k] = 0xaa                 # operator new does not clear
    st['size'] = n; c.ret(a)
def h_open(c):
    name = bytearray(); a = c.r[1]
    while c.rd(a, 1): name.append(c.rd(a, 1)); a += 1
    st['opens'].append((name.decode(), c.r[0], c.r[2], c.rd(c.r[13])))
    if not st['open_ok']: return c.ret(0)
    c.wr(c.r[3], 77); c.ret(1)
def h_write(c):
    buf, o = c.find(c.r[2], c.r[3])
    st['files'].append((c.r[0], c.r[1], c.rd(c.r[13]), bytes(buf[o:o + c.r[3]])))
    st['now'] += st['write_us']; c.ret(c.r[3])
def h_close(c): st['closes'] += c.r[0] == FS and c.r[1] == 77 and c.r[2] == 0; c.ret(1)
cpu.hooks.update({
    ALLOC: h_alloc, TIMER_H: lambda c: c.ret(TIMER_HOLD), AE_H: lambda c: c.ret(AE_HOLD), FILE_H: lambda c: c.ret(FILE_HOLD if st['file_ok'] else 0),
    TICK: lambda c: c.ret((st['now'] * 27) & M) if c.r[0] == TIMER else c.ret(0xbad),
    ELAPSED: lambda c: c.ret(((c.r[2] - c.r[1]) & M) // 27 if c.r[0] == TIMER and c.r[3] == 0 else 0xbad),
    FRAME_AE: lambda c: (st.__setitem__('ae', st['ae'] + 1), c.r.__setitem__(1, 0xdead0001), c.r.__setitem__(2, 0xdead0002), c.r.__setitem__(3, 0xdead0003), c.r.__setitem__(12, 0xdead000c), c.ret(0x12345678))[-1],
    OPEN: h_open, WRITE: h_write, CLOSE: h_close})

SP0 = STACK + 0xf000
frames = 0   # frame hook calls since the module's state was allocated
def frame(dt=16667):
    """The call as the camera makes it: r4 = the live view exposure task's object, r0 = [r4 + 0x34]. Callee-saved registers and sp
    must come back; nothing may be written into the image, the user settings, the focus state or the camera's objects."""
    global frames
    st['now'] += dt
    saved = [TASK] + [0x44440000 + k for k in range(1, 8)]
    for k in range(4, 12): cpu.r[k] = saved[k - 4]
    cpu.writes.clear(); ae = st['ae']
    cpu.call(FRAME_STUB, (OBJECT, 0x7777, 0x9999, 0x8888), sp=SP0, stop=STOP, limit=40_000_000)
    frames += cpu.rd(SLOT) != 0
    own = lambda a: HEAP <= a < HEAP + len(heap) or STACK <= a < STACK + len(stack) or a == SLOT
    return cpu.r[13] == SP0 and [cpu.r[k] for k in range(4, 12)] == saved and st['ae'] == ae + 1 and all(own(a) for a, n in cpu.writes)

def expect(kind, seq, press_us, frame_us, written, failed, write_us, half_byte, columns=64, rows=64, blocks=True, focus=True, tick=None):
    """The record the module must have written: read_ml's layout over the emulated memory."""
    mem = lambda a, n: bytes(cpu.find(a, n)[0][cpu.find(a, n)[1]:cpu.find(a, n)[1] + n])
    sections = [mem(RECORD, 0x588), mem(SET, 0x130), mem(LVX, 0xa4), mem(OBJECT, 0x40), mem(OBJECT + 0x1460, 0x2c), mem(RESULT, 0x40), mem(RESULT + 0x14000, 0x18),
                mem(SNAP, 0x5d0), mem(SETTINGS, 0xd00), mem(FOCUS, 0x20) if focus else b'', mem(RAW, rows * 5 * columns * 4) if blocks else b'']
    body = b''.join(sections)
    head = struct.pack('<16I11I5I', 0x4c4d5247, 1, 128, 128 + len(body), seq, kind, (st['now'] * 27 & M) if tick is None else tick, press_us, frame_us, frames + 1, columns, rows,
                       written, failed, write_us, half_byte, *[len(s) for s in sections], 0, 0, 0, 0, 0)
    return head + body

# 1. no half-press: nothing allocated, nothing read from the focus state while its guard is 0
ok = all(frame() for _ in range(3))
check('no half-press: the camera\'s AE is called, registers and sp come back, nothing allocated or written', ok and st['allocs'] == 0 and not st['opens'] and cpu.rd(SLOT) == 0)
half(1)
ok = all(frame() for _ in range(2))
check('half-press byte set but the guard word 0 (state not built yet): nothing', ok and st['allocs'] == 0 and not st['opens'])
put(GUARD, 1)

# 2. the press
tick0 = None
want = expect(0, 0, 0, 0, 0, 0, 0, 1); ok = frame(0)
state = cpu.rd(SLOT)
boot = (lambda t: (t ^ t >> 12 ^ t >> 24) & 0xfff)(st['now'] * 27 - st['write_us'] * 27 & M)
name = lambda seq: 'C:\\ML%03X%03X.BIN' % (boot, seq)
check('half-press: one allocation, its pointer in the RAM word', ok and st['allocs'] == 1 and state == HEAP)
check('record 0 (kind 0, at the press) opened as ' + name(0) + ', written in one piece, closed', st['opens'] == [(name(0), FS, 0, 0)] and len(st['files']) == 1 and st['files'][0][:3] == (FS, 77, 0) and st['closes'] == 1)
check('record 0 is the emulated memory in read_ml\'s layout, byte for byte (%d bytes)' % len(want), st['files'][0][3] == want)
r = read_ml.parse(st['files'][0][3])
check('read_ml reads it back: 64 x 64 blocks, the sections\' sizes', r['columns'] == 64 and r['rows'] == 64 and len(r['blocks']) == 64 * 64 * 5 * 4 and r['kind'] == 0)

# 3. held: nothing for 0.5 s, then kind 1 once
n = len(st['files']); t_press = st['now'] - st['write_us']
ok = True
while st['now'] + 16667 - t_press < 500000: ok &= frame()
check('held for less than 0.5 s: no further record', ok and len(st['files']) == n)
st['now'] += 16667; want = expect(1, 1, st['now'] - t_press, 16667, 1, 0, 7000, 1); ok = frame(0)
check('0.5 s into the half-press: record 1 (kind 1), as ' + name(1), ok and len(st['files']) == n + 1 and st['opens'][-1][0] == name(1) and st['files'][-1][3] == want)
ok = all(frame() for _ in range(40))
check('held on: no further record', ok and len(st['files']) == n + 1)

# 4. released: kind 2 with the first frame at least 0.5 s after the last record
t_last_half = st['now']; half(0); ok = frame(); 
check('released: (0.5 s since record 1 have passed) record 2 (kind 2)', ok and len(st['files']) == n + 2 and st['files'][-1][3][20:24] == struct.pack('<I', 2) and st['opens'][-1][0] == name(2))
r = read_ml.parse(st['files'][-1][3])
check('record 2: time since the half-press was last seen, sequence 2, two records written before it', r['press_us'] == 16667 and r['seq'] == 2 and r['written'] == 2 and r['half'] == 0)
ok = all(frame() for _ in range(40))
check('no press: no further record', ok and len(st['files']) == n + 2)

# 5. a short press: kind 0, then kind 2 half a second after it
half(1); ok = frame(); half(0); k = len(st['files']); t0 = st['now'] - st['write_us']
while st['now'] + 16667 - t0 < 500000: ok &= frame()
check('a short press: record at the press, none for 0.5 s after it', ok and k == n + 3 and len(st['files']) == k and st['files'][-1][3][20:24] == struct.pack('<I', 0))
ok = frame()
check('then the record after the press (kind 2)', ok and len(st['files']) == k + 1 and st['files'][-1][3][20:24] == struct.pack('<I', 2))

# 6. grids the module does not take, a result that is not there, a card that does not open
for label, c_, r_ in (('65 x 64', 65, 64), ('0 columns', 0, 64), ('16 x 129', 16, 129)):
    grid(c_, r_); half(1); k = len(st['files']); ok = frame(); half(0); frame()
    r = read_ml.parse(st['files'][k][3])
    check(f'{label} blocks: a record without the blocks', ok and len(st['files']) == k + 1 and r['columns'] == c_ and r['rows'] == r_ and r['blocks'] == b'' and r['sizes'][10] == 0 and len(st['files'][k][3]) == 128 + sum(r['sizes']))
    for _ in range(31): frame()
    frame()
grid(48, 32); half(1); k = len(st['files']); ok = frame(); half(0)
r = read_ml.parse(st['files'][k][3])
check('48 x 32 blocks: 48 x 32 x 5 words', ok and len(r['blocks']) == 48 * 32 * 5 * 4 and r['blocks'] == bytes(obj[RAW - OBJ:RAW - OBJ + 48 * 32 * 20]))
for _ in range(32): frame()
put(SET + 8, 0); half(1); k = len(st['files']); ok = frame(); half(0)
r = read_ml.parse(st['files'][k][3])
check('no result: the sections of the result and the blocks are empty, the rest is there', ok and r['sizes'][5] == r['sizes'][6] == r['sizes'][10] == 0 and r['sizes'][0] == 0x588 and r['columns'] == 0)
put(SET + 8, RESULT); grid(64, 64)
for _ in range(32): frame()
st['open_ok'] = False; half(1); k = len(st['files']); o = len(st['opens']); ok = frame(); half(0)
check('the card does not open the file: nothing written, counted as failed', ok and len(st['files']) == k and len(st['opens']) == o + 1)
for _ in range(32): frame()
st['open_ok'] = True; st['file_ok'] = False; half(1); o = len(st['opens']); ok = frame(); half(0)
check('no file service: nothing opened', ok and len(st['opens']) == o)
for _ in range(32): frame()
st['file_ok'] = True; half(1); k = len(st['files']); ok = frame(); half(0)
r = read_ml.parse(st['files'][k][3])
check('the next record counts them: 4 failed (each of the two presses, and the record after each)', ok and r['failed'] == 4)
for _ in range(32): frame()

# 7. at most 300 records per power-on
n0 = read_ml.parse(st['files'][-1][3])['seq'] + 1
st['write_us'] = 0
small = lambda: grid(1, 1)
small(); ok = True
while n0 < 300:
    half(1); ok &= frame(); half(0); n0 += 1
    if n0 < 300:
        ok &= frame(500000); n0 += 1
k = len(st['files']); half(1); ok &= frame(); half(0); ok &= frame(600000); ok &= frame()
check('300 records in this power-on: no more after that', ok and len(st['files']) == k and read_ml.parse(st['files'][-1][3])['seq'] == 299)
check('one allocation in all (%d bytes)' % st['size'], st['allocs'] == 1)

# 8. the allocation fails
ram[SLOT - RAM:SLOT - RAM + 4] = bytes(4); st['alloc_ok'] = False; grid(64, 64); half(1); o = len(st['opens']); ok = frame() and frame(); half(0)
check('no memory: nothing kept, nothing written, tried again at the next frame', ok and cpu.rd(SLOT) == 0 and len(st['opens']) == o and st['allocs'] == 3)
print(f'{cpu.steps} instructions run; deepest stack use {SP0 - cpu.sp_min} bytes')
print('ALL PASS' if not fails else f'{fails} FAILED')
sys.exit(1 if fails else 0)
