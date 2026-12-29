# SPDX-License-Identifier: GPL-2.0-only
"""The meter log as built into the firmware, run instruction by instruction (armlite.py): the frame stub is entered as the
camera enters it, the half-press function is called as the camera calls it (its own code runs after the module's stub),
the appended module runs from the patched image; the other functions of the camera it calls are replaced by Python.
Every file must be, byte for byte, what the model below (the module's rules, written again here) makes of the emulated
memory, in read_ml.py's layout.

usage: test_arm.py PATCHED_RTOS.bin    (the RTOS section of a build with the test option meterLog)"""
import os, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from armlite import Arm, M
import read_ml

RTOS = open(sys.argv[1], 'rb').read()
BASE, RAM, HEAP, OBJ, STACK, STOP = 0x53000000, 0x55839000, 0x57000000, 0x58000000, 0x5a000000, 0xfffffff0
word = lambda a: struct.unpack_from('<I', RTOS, a - BASE)[0]
target = lambda a: (a + 8 + 4 * ((word(a) & 0xffffff) - (1 << 24 if word(a) & 0x800000 else 0))) & M
FRAME_CALL, FRAME_AE = 0x5368b3d0, 0x536918c0
HALF_PRESS = 0x533ace38 + 0x1d50                       # the function that sets and clears the half-press request
OFF_CALLS = [target(HALF_PRESS + o) for o in (0x74, 0x84, 0x90)]   # what it calls when clearing (three bl)
assert all(word(HALF_PRESS + o) >> 24 == 0xeb for o in (0x74, 0x84, 0x90))
assert word(FRAME_CALL) >> 24 == 0xeb and target(FRAME_CALL) - BASE < len(RTOS) and word(target(FRAME_CALL) + 4) >> 24 == 0xeb and target(target(FRAME_CALL) + 4) == FRAME_AE, 'this image does not have the meter log'
FRAME_STUB = target(FRAME_CALL)
mov_imm = lambda w: ((w >> 4) & 0xf000) | (w & 0xfff)
assert word(FRAME_STUB + 8) & 0xfff0f000 == 0xe3000000 and word(FRAME_STUB + 12) & 0xfff0f000 == 0xe3400000, 'frame stub: no movw / movt r0'
CTX = mov_imm(word(FRAME_STUB + 8)) | mov_imm(word(FRAME_STUB + 12)) << 16
assert word(CTX) == 0x4c4d5247, 'context magic'
SLOT, ALLOC, TIMER_H, TICK, ELAPSED, FILE_H, AE_H, GUARD, FOCUS, SETTINGS = (word(CTX + 4 * k) for k in range(1, 11))
assert word(CTX + 44) == 0 and SLOT == 0x55839018 and SETTINGS == 0x550832a8 + 4 and GUARD & 3 == 0
assert word(HALF_PRESS) >> 24 == 0xea and word(HALF_PRESS + 4) == 0xe92dd830, 'the half-press function is not hooked'
PRESS_STUB = target(HALF_PRESS)
print(f'frame call {FRAME_CALL:#x} -> {FRAME_STUB:#x}, half-press {HALF_PRESS:#x} -> {PRESS_STUB:#x}, context {CTX:#x}, guard {GUARD:#x}, focus state {FOCUS:#x}')

fails = 0
def check(name, ok):
    global fails
    print(('PASS ' if ok else 'FAIL ') + name); fails += not ok

N = dict(record=0x588, set=0x130, lvx=0xa4, object=0x40, object_tail=0x2c, result=0x40, result_tail=0x18, snapshot=0x5d0, settings=0xd00, focus=0x20)
RING, HELD, GAP, MAXF = 64, 500000, 100000, 300
SHOT = 128 + sum(N.values()) + 16 + 16 * RING + 4096 * 20

def machine():
    """A camera just switched on."""
    cpu = Arm()
    cpu.map(BASE, RTOS)
    cpu.ram = cpu.map(RAM, bytes(0x1000))
    cpu.map(0x5508 << 16, bytes(0x10000))              # the user settings, the focus request state and its guard
    cpu.heap = cpu.map(HEAP, bytes(0x80000))
    cpu.obj = cpu.map(OBJ, bytes(0x80000))
    cpu.stack = cpu.map(STACK, bytes(0x10000))
    return cpu

TIMER, TIMER_HOLD, AE_HOLD, FILE_HOLD, FS, VT, TASK, RECORD, SET, LVX, SNAP, OBJECT, RESULT, RAW = (OBJ + k for k in
    (0x000, 0x040, 0x080, 0x0c0, 0x100, 0x140, 0x200, 0x400, 0xa00, 0xc00, 0x1000, 0x2000, 0x10000, 0x40000))
OPEN, WRITE, CLOSE = 0xf0000100, 0xf0000200, 0xf0000300
SP0 = STACK + 0xf000


class Camera:
    def __init__(self):
        self.cpu = cpu = machine()
        def fill(a, n, seed):
            for k in range(0, n, 4): cpu.wr(a + k, (seed * 0x9e3779b1 + k * 0x85ebca6b) & M)
        fill(RECORD, 0x588, 1); fill(SET, 0x130, 2); fill(LVX, 0xa4, 3); fill(SNAP, 0x5d0, 4); fill(OBJECT, 0x148c, 5); fill(RESULT, 0x40, 6); fill(RESULT + 0x14000, 0x18, 7)
        fill(SETTINGS, 0xd00, 8); fill(RAW, 64 * 64 * 5 * 4, 10)
        put = cpu.wr
        put(TIMER_HOLD + 0xc, TIMER); put(AE_HOLD + 8, RECORD); put(FILE_HOLD + 0x14, FS); put(FS, VT); put(VT + 0x20, OPEN); put(VT + 0x2c, WRITE); put(VT + 0x24, CLOSE)
        put(TASK + 0x34, OBJECT); put(OBJECT + 8, SET); put(SET + 8, RESULT); put(OBJECT + 0x1474, LVX); put(OBJECT + 0x20, SNAP); put(RESULT + 0x1400c, RAW)
        for k in range(0, 0x20, 4): put(FOCUS + k, 0)
        put(GUARD, 1); self.grid(64, 64)
        self.now = 1000; self.allocs = []; self.alloc_fail = (); self.heap = HEAP; self.ae = 0
        self.opens = []; self.files = []; self.closes = 0; self.file_ok = True; self.open_ok = True; self.write_us = 7000; self.off_calls = 0
        self.m = None                                      # the model's state
        cpu.hooks.update({
            ALLOC: self.h_alloc, TIMER_H: lambda c: c.ret(TIMER_HOLD), AE_H: self.h_ae, FILE_H: lambda c: c.ret(FILE_HOLD if self.file_ok else 0),
            TICK: lambda c: c.ret((self.now * 27) & M) if c.r[0] == TIMER else c.ret(0xbad),
            ELAPSED: lambda c: c.ret(((c.r[2] - c.r[1]) & M) // 27 if c.r[0] == TIMER and c.r[3] == 0 else 0xbad),
            FRAME_AE: self.h_frame_ae, OPEN: self.h_open, WRITE: self.h_write, CLOSE: self.h_close})
        for a in OFF_CALLS: cpu.hooks[a] = self.h_off

    # the camera's functions
    def h_alloc(self, c):
        n = c.r[0]; self.allocs.append(n)
        if len(self.allocs) in self.alloc_fail: return c.ret(0)
        a = self.heap; self.heap += (n + 15) & ~15
        self.cpu.heap[a - HEAP:a - HEAP + n] = b'\xaa' * n     # operator new does not clear
        c.ret(a)
    def h_ae(self, c): self.now += 5; c.ret(AE_HOLD)          # taking a record takes time
    def h_frame_ae(self, c):
        self.ae += 1
        for k, v in ((1, 0xdead0001), (2, 0xdead0002), (3, 0xdead0003), (12, 0xdead000c)): c.r[k] = v
        c.ret(0x12345678)
    def h_open(self, c):
        name = bytearray(); a = c.r[1]
        while c.rd(a, 1): name.append(c.rd(a, 1)); a += 1
        self.opens.append((name.decode(), c.r[0], c.r[2], c.rd(c.r[13])))
        if not self.open_ok: return c.ret(0)
        c.wr(c.r[3], 77); c.ret(1)
    def h_write(self, c):
        buf, o = c.find(c.r[2], c.r[3])
        self.files.append((self.opens[-1][0], bytes(buf[o:o + c.r[3]]), (c.r[0], c.r[1], c.rd(c.r[13]))))
        self.now += self.write_us; c.ret(c.r[3])
    def h_close(self, c): self.closes += c.r[0] == FS and c.r[1] == 77 and c.r[2] == 0; c.ret(1)
    def h_off(self, c): self.off_calls += 1; c.ret(0)

    def grid(self, columns, rows): self.cpu.wr(RESULT, columns, 2); self.cpu.wr(RESULT + 2, rows, 2)
    def byte(self, k, v=None):
        if v is None: return self.cpu.rd(FOCUS + k, 1)
        self.cpu.wr(FOCUS + k, v, 1)
    def mem(self, a, n):
        buf, o = self.cpu.find(a, n); return bytes(buf[o:o + n])

    def run(self, at, args, r4):
        """A call as the camera makes it: callee-saved registers and sp must come back; nothing may be written outside the stack,
        the module's own allocations and its RAM word (the half-press function writes the focus request state itself)."""
        cpu = self.cpu
        saved = [r4] + [0x44440000 + k for k in range(1, 8)]
        for k in range(4, 12): cpu.r[k] = saved[k - 4]
        cpu.writes.clear()
        cpu.call(at, args, sp=SP0, stop=STOP, limit=40_000_000)
        own = lambda a: HEAP <= a < HEAP + len(cpu.heap) or STACK <= a < STACK + len(cpu.stack) or a == SLOT or (at == HALF_PRESS and FOCUS <= a < FOCUS + 0x20)
        return cpu.r[13] == SP0 and [cpu.r[k] for k in range(4, 12)] == saved and all(own(a) for a, n in cpu.writes)

    # the model: the module's rules again
    def tick(self): return (self.now * 27) & M
    def m_event(self, what, a, b): self.m['ring'][self.m['events'] % RING] = (self.tick(), what, a, b); self.m['events'] += 1
    def m_head(self, kind, flags, half=None):
        m = self.m
        return dict(kind=kind, tick=self.tick(), now=self.now, press_us=self.now - m['press'] if m['in_press'] else 0, frame_us=self.now - m['last'] if m['have'] else 0, frames=m['frames'],
                    half=self.byte(8) if half is None else half, presses=m['presses'], flags=flags | (1 if m['buffers'] else 0) | (4 if m['own'] else 0), missed=m['missed'], columns=0, rows=0, sections=[b''] * 12)
    def m_take(self, kind, flags, half=None, focus=None):
        m = self.m; h = self.m_head(kind, flags, half)
        columns, rows = self.cpu.rd(RESULT, 2), self.cpu.rd(RESULT + 2, 2)
        result = self.cpu.rd(SET + 8)
        if not result: columns = rows = 0
        ok = columns and rows and rows <= 128 and columns * rows <= 4096
        ring = b''.join(struct.pack('<4I', *e) for e in m['ring'])
        h.update(columns=columns, rows=rows, sections=[self.mem(RECORD, 0x588), self.mem(SET, 0x130), self.mem(LVX, 0xa4), self.mem(OBJECT, 0x40), self.mem(OBJECT + 0x1460, 0x2c),
            self.mem(RESULT, 0x40) if result else b'', self.mem(RESULT + 0x14000, 0x18) if result else b'', self.mem(SNAP, 0x5d0), self.mem(SETTINGS, 0xd00),
            (self.mem(FOCUS, 0x20) if focus is None else focus) if self.cpu.rd(GUARD) & 1 else b'', self.mem(RAW, rows * columns * 20) if ok else b'', struct.pack('<4I', m['events'], RING, 0, 0) + ring])
        self.now += 5; h['copy_us'] = self.now - h['now']
        return h
    def m_write(self, h):
        m = self.m
        body = b''.join(h['sections'])
        data = struct.pack('<16I12I4I', 0x4c4d5247, 2, 128, 128 + len(body), m['seq'], h['kind'], h['tick'], h['press_us'], h['frame_us'], h['frames'], h['columns'], h['rows'],
                           m['written'], m['failed'], m['write_us'], h['half'], *[len(x) for x in h['sections']], h['presses'], h['flags'], h.get('copy_us', 0), h['missed']) + body
        name = 'C:\\ML%03X%03X.BIN' % (m['boot'] & 0xfff, m['seq'] & 0xfff)
        m['seq'] += 1
        if not self.file_ok: m['failed'] += 1; return
        self.want_opens.append(name)
        if not self.open_ok: m['failed'] += 1; return
        self.want.append((name, data)); m['written'] += 1; m['write_us'] = self.write_us; self.now += self.write_us

    def frame(self, dt=16667):
        """One frame of the live view: the camera's call, and what the model says it must have written."""
        self.now += dt
        t0, ae, files, opens, allocs = self.now, self.ae, len(self.files), len(self.opens), len(self.allocs)
        ok = self.run(FRAME_STUB, (OBJECT, 0x7777, 0x9999, 0x8888), TASK) and self.ae == ae + 1
        end = self.now; self.now = t0; self.want = []; self.want_opens = []
        m = self.m; want_allocs = []
        if m is None:
            want_allocs.append(None)
            if 1 in self.alloc_fail: m = None
            else:
                t = self.tick(); m = self.m = dict(frames=0, seq=0, written=0, failed=0, write_us=0, last=0, have=0, boot=(t ^ t >> 12 ^ t >> 24), start=0, tried=0, in_press=0, press=0, saw=0, held=0, released=0,
                                                    own=0, presses=0, missed=0, buffers=0, pending=None, events=0, ring=[(0, 0, 0, 0)] * RING)
        if m is not None:
            half = self.byte(8) if self.cpu.rd(GUARD) & 1 else 0
            gap = self.now - m['last'] if m['have'] else 0
            m['frames'] += 1
            if gap > GAP: self.m_event(3, gap, half)
            if m['frames'] >= 30 and not m['tried']:
                m['tried'] = 1; n = len(self.allocs) - len(want_allocs) if False else None
                first = allocs + len(want_allocs) + 1
                want_allocs.append(SHOT)
                if first not in self.alloc_fail:
                    want_allocs.append(SHOT)
                    if first + 1 not in self.alloc_fail: m['buffers'] = 1
            if half and not m['in_press']: m.update(press=self.now, saw=0, held=0, released=0, own=1, in_press=1)
            if m['seq'] < MAXF:
                if m['pending'] is not None: self.m_write(m['pending']); m['pending'] = None
                if m['frames'] >= 90 and not m['start']:
                    m['start'] = 1
                    self.m_write(self.m_take(9, 0) if m['buffers'] else self.m_head(9, 0))
            if m['in_press']:
                kind = None; can = m['buffers'] and m['seq'] < MAXF
                if half and not m['saw']: m['saw'] = 1; kind = 3
                elif half and not m['held'] and self.now - m['press'] >= HELD: m['held'] = 1; kind = 1
                elif not half and (m['released'] or m['saw']): kind = 2
                if kind is not None:
                    h = self.m_take(kind, 0) if can else None
                    if kind == 2: m['in_press'] = 0; m['own'] = 0
                    if can: self.m_write(h)
            m['last'] = self.now; m['have'] = 1
        got = [(n, d) for n, d, _ in self.files[files:]]
        ok &= got == self.want and [o[0] for o in self.opens[opens:]] == self.want_opens and all(o[1:] == (FS, 0, 0) for o in self.opens[opens:]) and all(f[2] == (FS, 77, 0) for f in self.files[files:])
        ok &= self.now == end and [a for a in self.allocs[allocs:]][1 if want_allocs[:1] == [None] else 0:] == [a for a in want_allocs if a is not None] and len(self.allocs) - allocs == len(want_allocs)
        if self.m is not None: ok &= self.cpu.rd(SLOT) == HEAP
        return ok

    def half(self, on, state=None):
        """The camera sets (on) or clears the half-press request: its own function, entered as its callers enter it."""
        state = FOCUS if state is None else state
        t0, files, before = self.now, len(self.files), self.mem(FOCUS, 0x20)
        ok = self.run(HALF_PRESS, (state, on, 0x1111, 0x2222), 0x44440000)
        end = self.now; self.now = t0
        # the camera's function itself: sets byte 8 (and clears 0xA) when none of 8, 0xB, 0xC, 0xD is set; clears 8 and 0xA when 8 was set
        want = bytearray(before)
        if on and not (before[8] or before[0xb] or before[0xc] or before[0xd]): want[8] = 1; want[0xa] = 0
        if not on and before[8]: want[8] = 0; want[0xa] = 0; want[0x10] = 0; want[0x12] = 0 if before[0x12] else want[0x12]
        ok &= self.mem(FOCUS, 0x20) == bytes(want) and len(self.files) == files
        m = self.m
        if m is not None:
            self.m_event(1 if on else 2, *struct.unpack_from('<2I', before, 8))
            if not on:
                if before[8]: m['released'] = 1
            elif not (before[8] or before[0xb] or before[0xc] or before[0xd]):
                m['presses'] += 1
                m.update(press=self.now, saw=0, held=0, released=0, own=0, in_press=1)
                if m['buffers'] and m['pending'] is None and m['seq'] < MAXF: m['pending'] = self.m_take(0, 2, before[8], before)
                else: m['missed'] += 1
        return ok and self.now == end

    def kinds(self, since=0): return [read_ml.parse(d)['kind'] for _, d in [(n, d) for n, d, _ in self.files[since:]]]


# 1. power-on: the state at the first frame, the buffers at the 30th, the start record at the 90th
c = Camera()
ok = c.half(1) and c.half(0)
check('the half-press function before the first frame: it does its own work, the module nothing', ok and not c.allocs and c.cpu.rd(SLOT) == 0)
ok = all(c.frame() for _ in range(20))
check('frames 1 to 20: one small allocation (%d bytes), no file' % c.allocs[0], ok and len(c.allocs) == 1 and c.allocs[0] < 4096 and not c.files)
ok = c.half(1) and c.frame() and c.half(0) and c.frame()
check('a press before the buffers are there: counted as missed, no file', ok and c.m['missed'] == 1 and not c.files and not c.m['in_press'])
ok = all(c.frame() for _ in range(8))
check('the two buffers at frame 30 (%d bytes each), no file' % c.allocs[1], ok and c.allocs[1:] == [SHOT, SHOT] and c.m['frames'] == 30 and not c.files)
ok = all(c.frame() for _ in range(59))
check('frames up to 89: no file', ok and not c.files and c.m['frames'] == 89)
ok = c.frame()
r = read_ml.parse(c.files[0][1]) if c.files else {}
check('frame 90: the start record (kind 9) with every section, as the model has it byte for byte (%d bytes)' % (len(c.files[0][1]) if c.files else 0),
      ok and c.kinds() == [9] and len(c.files[0][1]) == SHOT and r['frames'] == 90 and len(r['blocks']) == 64 * 64 * 20 and r['flags'] == 1 and r['missed'] == 1 and r['copy_us'] == 5)
ok = all(c.frame() for _ in range(20))
check('no press: no further file', ok and len(c.files) == 1)

# 2. a press with the live view AE running on: press (from the buttons' task), seen, held, after
n = len(c.files)
ok = c.half(1)
check('the press itself writes nothing (the task of the buttons); the camera\'s own function has set the request', ok and len(c.files) == n and c.byte(8) == 1)
ok = c.frame()
check('the next frame writes the press record (kind 0) and its own first sight of the request (kind 3)', ok and c.kinds(n) == [0, 3])
r0, r3 = (read_ml.parse(d) for _, d, _ in c.files[n:n + 2])
check('kind 0: taken by hook 1 (flag 2), 0 ms into the press, the half byte still 0; kind 3: one frame later, the byte 1', r0['flags'] == 3 and r0['press_us'] == 0 and r0['half'] == 0 and r3['flags'] == 1 and r3['press_us'] == 16667 + 5 + 7000 and r3['half'] == 1 and r0['presses'] == 2)
ev = read_ml.events(r3)
check('the events: the two calls before the first frame are not there, then on / off of the missed press, then this one', [e[1] for e in ev] == [1, 2, 1] and ev[-1][2] == 0 and ev[1][2] & 0xff == 1)
ok = True
while c.now + 16667 - c.m['press'] < HELD: ok &= c.frame()
check('held for less than 0.5 s: no further file', ok and len(c.files) == n + 2)
ok = c.frame()
check('0.5 s into the press: the held record (kind 1)', ok and c.kinds(n) == [0, 3, 1])
ok = all(c.frame() for _ in range(30))
check('held on: no further file', ok and len(c.files) == n + 3)
ok = c.half(0)
check('released: the camera\'s function clears the request (and calls on), nothing written yet', ok and c.byte(8) == 0 and len(c.files) == n + 3 and c.off_calls >= 2)
ok = c.frame() and all(c.frame() for _ in range(10))
check('the next frame: the record after the press (kind 2), once', ok and c.kinds(n) == [0, 3, 1, 2])

# 3. a press during which the frame hook does not run (the AE paused), released after 1.2 s
n = len(c.files)
ok = c.half(1); c.now += 1200000; ok &= c.half(0)
check('press and release with no frame between: nothing written', ok and len(c.files) == n)
ok = c.frame(300000)
r0, r2 = (read_ml.parse(d) for _, d, _ in c.files[n:n + 2])
check('the first frame after it: the press record (kind 0, as taken at the press) and the record after (kind 2)', ok and c.kinds(n) == [0, 2] and r0['press_us'] == 0 and r2['press_us'] == 1500000 + 5 + 7000 and r2['frame_us'] > 1500000)
ev = read_ml.events(r2)
check('the events have the pause: a gap of 1.5 s after the off', ev[-1][1] == 3 and ev[-1][2] > 1500000 and [e[1] for e in ev[-3:]] == [1, 2, 3])
ok = all(c.frame() for _ in range(5))
check('then nothing more', ok and len(c.files) == n + 2)

# 4. a second press while the first is still waiting to be written; a press the camera's function does not take
n = len(c.files)
ok = c.half(1) and c.half(0) and c.half(1)
check('press, release, press with no frame between: the second is counted as missed', ok and c.m['missed'] == 2)
ok = c.frame() and c.half(0) and c.frame()
check('the frames write the first press, the sight of the second and the record after', ok and c.kinds(n) == [0, 3, 2])
c.byte(0xb, 1); p = c.m['presses']; ok = c.half(1) and c.frame() and c.half(0) and c.frame(); c.byte(0xb, 0)
check('another focus request is on (byte 0xB): the camera\'s function sets nothing, the module counts no press and writes nothing', ok and c.m['presses'] == p and len(c.files) == n + 3 and c.byte(8) == 0)

# 5. the request set without the function being called (if the hook were not reached): the frame hook's own records
n = len(c.files)
c.byte(8, 1); ok = c.frame(); c.byte(8, 0); ok &= c.frame()
r = read_ml.parse(c.files[n][1])
check('byte 8 set behind the module\'s back: seen (kind 3, flag 4) and after (kind 2)', ok and c.kinds(n) == [3, 2] and r['flags'] == 5)

# 6. grids the module does not take, no result, a card that does not open, no file service
for label, c_, r_ in (('65 x 64', 65, 64), ('0 columns', 0, 64), ('16 x 129', 16, 129), ('48 x 32', 48, 32)):
    c.grid(c_, r_); n = len(c.files); ok = c.half(1) and c.frame() and c.half(0) and c.frame()
    r = read_ml.parse(c.files[n][1]); want = 48 * 32 * 20 if label == '48 x 32' else 0
    check(f'{label} blocks: records with {want} bytes of blocks', ok and c.kinds(n) == [0, 3, 2] and (r['columns'], r['rows']) == (c_, r_) and len(r['blocks']) == want)
c.cpu.wr(SET + 8, 0); n = len(c.files); ok = c.half(1) and c.frame() and c.half(0) and c.frame(); c.cpu.wr(SET + 8, RESULT); c.grid(64, 64)
r = read_ml.parse(c.files[n][1])
check('no result: the sections of the result and the blocks are empty, the rest is there', ok and r['sizes'][5] == r['sizes'][6] == r['sizes'][10] == 0 and r['sizes'][0] == 0x588 and r['sizes'][11] == 16 + 16 * RING)
c.open_ok = False; n = len(c.files); f = c.m['failed']; ok = c.half(1) and c.frame() and c.half(0) and c.frame(); c.open_ok = True
check('the card does not open the files: nothing written, three counted as failed', ok and len(c.files) == n and c.m['failed'] == f + 3)
c.file_ok = False; o = len(c.opens); ok = c.half(1) and c.frame() and c.half(0) and c.frame(); c.file_ok = True
check('no file service: nothing opened, three more failed', ok and len(c.opens) == o and c.m['failed'] == f + 6)
ok = c.half(1) and c.frame() and c.half(0) and c.frame()
check('the next records count them', ok and read_ml.parse(c.files[-1][1])['failed'] == f + 6)

# 7. the ring wraps; at most 300 records per power-on
c.grid(1, 1); c.write_us = 0; ok = True
while c.m['seq'] < MAXF - 2: ok &= c.half(1) and c.frame() and c.half(0) and c.frame()
ev = read_ml.events(read_ml.parse(c.files[-1][1]))
check('many presses: the last 64 events, oldest first', ok and len(ev) == RING and c.m['events'] > RING and all(ev[k][0] <= ev[k + 1][0] for k in range(RING - 1)))
ok = c.half(1) and c.frame() and c.half(0) and c.frame(); n = len(c.files)
check('record 300 is the last', ok and c.m['seq'] == MAXF)
ok = c.half(1) and c.frame() and c.half(0) and c.frame() and c.frame(600000) and c.half(1) and c.frame()
check('after 300 records: presses change nothing more on the card', ok and len(c.files) == n)
check('three allocations in all', len(c.allocs) == 3)

# 8. no memory for the buffers; no memory at all
c = Camera(); c.alloc_fail = (3,)
ok = all(c.frame() for _ in range(89)) and c.half(1) and c.frame() and c.half(0) and c.frame()
r = read_ml.parse(c.files[0][1]) if c.files else {}
check('the second buffer is not to be had: the start record is the head alone (128 bytes, flag 1 clear), presses are missed, nothing else is written',
      ok and len(c.files) == 1 and len(c.files[0][1]) == 128 and r['kind'] == 9 and r['flags'] == 0 and r['missed'] == 1 and c.allocs == [c.allocs[0], SHOT, SHOT])
c = Camera(); c.alloc_fail = tuple(range(1, 200))
ok = all(c.frame() for _ in range(100)) and c.half(1) and c.half(0)
check('no memory at all: the camera\'s AE and its half-press function run as ever, nothing written, asked again each frame', ok and not c.opens and c.cpu.rd(SLOT) == 0 and len(c.allocs) == 100)
print(f'deepest stack use {SP0 - max(0, c.cpu.sp_min)} bytes (last camera)')
print('ALL PASS' if not fails else f'{fails} FAILED')
sys.exit(1 if fails else 0)
