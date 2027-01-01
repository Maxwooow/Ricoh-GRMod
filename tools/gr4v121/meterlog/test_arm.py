# SPDX-License-Identifier: GPL-2.0-only
"""The meter log as built into the firmware, run instruction by instruction (armlite.py): the frame stub is entered as the
camera enters it, the half-press function, SwitchModel::Notify and the fast path's call are entered as the camera's code
enters them (after the module's stub the half-press function's own code runs; the other two are checked to be reached
with every register as it was), the appended module runs from the patched image; the other functions of the camera it
calls are replaced by Python. Every file must be, byte for byte, what the model below (the module's rules, written again
here) makes of the emulated memory, in read_ml.py's layout.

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
HALF_PRESS = 0x533ad6e8 + 0x1d50                       # the function that sets and clears the half-press request
OFF_CALLS = [target(HALF_PRESS + o) for o in (0x74, 0x84, 0x90)]   # what it calls when clearing (three bl)
assert all(word(HALF_PRESS + o) >> 24 == 0xeb for o in (0x74, 0x84, 0x90))
NOTIFY, FAST_CALL, FAST_PATH = 0x532732d0, 0x53183c14, 0x5325eec8
AE_COMMAND = 0x536aaa88 - 0x474                        # the AE interface's message handler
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
assert word(NOTIFY) >> 24 == 0xea and word(NOTIFY + 4) == 0xe1a0c00d and word(FAST_CALL) >> 24 == 0xeb and target(FAST_CALL) != FAST_PATH, 'the keys are not hooked'
KEY_STUB, FAST_STUB = target(NOTIFY), target(FAST_CALL)
assert word(AE_COMMAND) >> 24 == 0xea and word(AE_COMMAND + 4) == 0xe92dd9f0, 'the AE commands are not hooked'
print(f'frame call {FRAME_CALL:#x} -> {FRAME_STUB:#x}, half-press {HALF_PRESS:#x} -> {PRESS_STUB:#x}, context {CTX:#x}, guard {GUARD:#x}, focus state {FOCUS:#x}')

fails = 0
def check(name, ok):
    global fails
    print(('PASS ' if ok else 'FAIL ') + name); fails += not ok

N = dict(record=0x588, set=0x130, lvx=0xa4, object=0x40, object_tail=0x2c, result=0x40, result_tail=0x18, snapshot=0x5d0, settings=0xd00, focus=0x20)
RING, GAP, MAXF, ROLL, CMDS, CMD_RING, CMD_LOGGED = 256, 100000, 400, 3, 48, 160, 80
SHOT = 128 + sum(N.values()) + 16 + 16 * RING + 16 + 16 * CMDS + 16 * CMD_RING + 4096 * 20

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

TIMER, TIMER_HOLD, AE_HOLD, FILE_HOLD, FS, VT, TASK, RECORD, SET, LVX, SNAP, OBJECT, RESULT, RAW, MODEL, EVENT = (OBJ + k for k in
    (0x000, 0x040, 0x080, 0x0c0, 0x100, 0x140, 0x200, 0x400, 0xa00, 0xc00, 0x1000, 0x2000, 0x10000, 0x40000, 0x70000, 0x71000))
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
        cpu.hooks[NOTIFY + 4] = self.h_entered; cpu.hooks[FAST_PATH] = self.h_entered; cpu.hooks[AE_COMMAND + 4] = self.h_entered
        cpu.wr(MODEL + 0x760, 0x600d0760); self.entered = None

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
    def h_entered(self, c): self.entered = (c.r[12], c.r[0], c.r[1], c.r[2], c.r[3], c.r[13], c.r[14]); c.ret(0x51)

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
    def focus_bytes(self): return self.mem(FOCUS, 0x20) if self.cpu.rd(GUARD) & 1 else None
    def m_head(self, kind):
        m = self.m; st = self.focus_bytes()
        return dict(kind=kind, tick=self.tick(), now=self.now, af_us=self.now - m['af_tick'] if m['af_was'] else 0, frame_us=self.now - m['last'] if m['have'] else 0, frames=m['frames'],
                    half=st[8] if st else 0, af=(st[8] | st[0xb] << 8 | st[0xc] << 16 | st[0xd] << 24) if st else 0, flags=1 if m['buffers'] else 0, columns=0, rows=0, sections=[b''] * 13)
    def m_take(self, kind):
        m = self.m; h = self.m_head(kind)
        columns, rows = self.cpu.rd(RESULT, 2), self.cpu.rd(RESULT + 2, 2)
        result = self.cpu.rd(SET + 8)
        if not result: columns = rows = 0
        ok = columns and rows and rows <= 128 and columns * rows <= 4096
        ring = b''.join(struct.pack('<4I', *e) for e in m['ring'])
        h.update(columns=columns, rows=rows, sections=[self.mem(RECORD, 0x588), self.mem(SET, 0x130), self.mem(LVX, 0xa4), self.mem(OBJECT, 0x40), self.mem(OBJECT + 0x1460, 0x2c),
            self.mem(RESULT, 0x40) if result else b'', self.mem(RESULT + 0x14000, 0x18) if result else b'', self.mem(SNAP, 0x5d0), self.mem(SETTINGS, 0xd00),
            self.focus_bytes() or b'', self.mem(RAW, rows * columns * 20) if ok else b'', struct.pack('<4I', m['events'], RING, 0, 0) + ring,
            struct.pack('<4I', m['commands'], CMD_RING, len(m['table']), m['logged']) + b''.join(struct.pack('<4I', *e) for e in m['table'] + [[0, 0, 0, 0]] * (CMDS - len(m['table']))) + b''.join(struct.pack('<4I', *e) for e in m['cring'])])
        self.now += 5; h['copy_us'] = self.now - h['now']
        return h
    def m_write(self, h):
        m = self.m
        body = b''.join(h['sections'])
        data = struct.pack('<16I13I3I', 0x4c4d5247, 3, 128, 128 + len(body), m['seq'], h['kind'], h['tick'], h['af_us'], h['frame_us'], h['frames'], h['columns'], h['rows'],
                           m['written'], m['failed'], m['write_us'], h['half'], *[len(x) for x in h['sections']], h['af'], h['flags'], h.get('copy_us', 0)) + body
        name = 'C:\\ML%03X%03X.BIN' % (m['boot'] & 0xfff, m['seq'] & 0xfff)
        m['seq'] += 1
        if not self.file_ok: m['failed'] += 1; return
        self.want_opens.append(name)
        if not self.open_ok: m['failed'] += 1; return
        self.want.append((name, data)); m['written'] += 1; m['write_us'] = self.write_us; self.now += self.write_us

    def frame(self, dt=16667):
        """One frame of the live view: the camera's call, and what the model says it must have written."""
        self.now += dt
        self.cpu.wr(RAW, self.now & M); self.cpu.wr(RECORD + 0x10, (self.now * 3) & M)       # the frame's own data
        t0, ae, files, opens, allocs = self.now, self.ae, len(self.files), len(self.opens), len(self.allocs)
        ok = self.run(FRAME_STUB, (OBJECT, 0x7777, 0x9999, 0x8888), TASK) and self.ae == ae + 1
        end = self.now; self.now = t0; self.want = []; self.want_opens = []
        m = self.m; want_allocs = 0; small = 0
        if m is None:
            want_allocs += 1; small = 1
            if 1 not in self.alloc_fail:
                t = self.tick(); m = self.m = dict(frames=0, seq=0, written=0, failed=0, write_us=0, last=0, have=0, boot=(t ^ t >> 12 ^ t >> 24), start=0, tried=0, af_was=0, af_tick=0, roll=None,
                                                    focus_was=(0, 0, 0, 0), keys=0, last_key=(0, 0), last_message=0, buffers=0, events=0, ring=[(0, 0, 0, 0)] * RING, commands=0, logged=0, table=[], cring=[(0, 0, 0, 0)] * CMD_RING)
        if m is not None:
            st = self.focus_bytes()
            f = struct.unpack_from('<4I', st, 8) if st else (0, 0, 0, 0)
            any_ = 1 if st and (st[8] or st[0xb] or st[0xc] or st[0xd] or st[0x11] or st[0x12]) else 0
            gap = self.now - m['last'] if m['have'] else 0
            paused = gap > GAP
            m['frames'] += 1
            if paused: self.m_event(3, gap, any_)
            if f != m['focus_was']: self.m_event(4, f[0], f[1]); self.m_event(5, f[2], f[3]); m['focus_was'] = f
            if any_ and not m['af_was']: m['af_tick'] = self.now
            if m['frames'] >= 30 and not m['tried']:
                m['tried'] = 1; first = allocs + want_allocs + 1; want_allocs += 1
                if first not in self.alloc_fail:
                    want_allocs += 1
                    if first + 1 not in self.alloc_fail: m['buffers'] = 1
            if m['frames'] >= 90 and not m['start'] and m['seq'] < MAXF:
                m['start'] = 1
                self.m_write(self.m_take(9) if m['buffers'] else self.m_head(9))
            if m['buffers']:
                if paused:
                    if m['roll'] is not None and m['seq'] < MAXF: self.m_write(m['roll'])
                    m['roll'] = None
                    if m['seq'] < MAXF: self.m_write(self.m_take(4))
                if any_ != m['af_was'] and m['seq'] < MAXF: self.m_write(self.m_take(3 if any_ else 2))
            m['af_was'] = any_
            if m['buffers'] and m['seq'] < MAXF and m['frames'] % ROLL == 0: m['roll'] = self.m_take(5)
            m['last'] = self.now; m['have'] = 1
        got = [(n, d) for n, d, _ in self.files[files:]]
        ok &= got == self.want and [o[0] for o in self.opens[opens:]] == self.want_opens and all(o[1:] == (FS, 0, 0) for o in self.opens[opens:]) and all(f[2] == (FS, 77, 0) for f in self.files[files:])
        ok &= self.now == end and len(self.allocs) - allocs == want_allocs and all(a == SHOT for a in self.allocs[allocs:][small:]) and all(a < 8192 for a in self.allocs[allocs:][:small])
        if self.m is not None: ok &= self.cpu.rd(SLOT) == HEAP
        return ok

    def m_note(self, what, x, y):
        m = self.m
        if m is None: return
        if what == 6:
            m['keys'] += 1
            if m['last_key'] == (x, y): return
            m['last_key'] = (x, y)
        elif what == 7:
            if m['last_message'] == x: return
            m['last_message'] = x
        self.m_event(what, x, y)

    def half(self, on, state=None):
        """The camera sets (on) or clears the half-press request: its own function, entered as its callers enter it."""
        state = FOCUS if state is None else state
        t0, files, before = self.now, len(self.files), self.mem(FOCUS, 0x20)
        ok = self.run(HALF_PRESS, (state, on, 0x1111, 0x2222), 0x44440000)
        # the camera's function itself: sets byte 8 (and clears 0xA) when none of 8, 0xB, 0xC, 0xD is set; clears 8 and 0xA when 8 was set
        want = bytearray(before)
        if on and not (before[8] or before[0xb] or before[0xc] or before[0xd]): want[8] = 1; want[0xa] = 0
        if not on and before[8]: want[8] = 0; want[0xa] = 0; want[0x10] = 0; want[0x12] = 0 if before[0x12] else want[0x12]
        ok &= self.mem(FOCUS, 0x20) == bytes(want) and len(self.files) == files and self.now == t0
        self.m_note(1 if on else 2, *struct.unpack_from('<2I', before, 8))
        return ok

    def command(self, code, arg):
        """The AE interface gets a message: its handler entered at its first word; its second must be reached with ip = sp and the rest as called."""
        self.cpu.wr(EVENT + 0x20, code); self.cpu.wr(EVENT + 0x24, arg); self.entered = None
        files, t0 = len(self.files), self.now
        ok = self.run(AE_COMMAND, (MODEL, EVENT + 0x20, 0x2222, 0x3333), 0x44440000)
        ok &= self.entered == (SP0, MODEL, EVENT + 0x20, 0x2222, 0x3333, SP0, STOP) and self.cpu.r[0] == 0x51 and len(self.files) == files and self.now == t0
        m = self.m
        if m is not None:
            m['commands'] += 1
            e = next((e for e in m['table'] if e[0] == code), None)
            if e is None and len(m['table']) < CMDS: e = [code, 0, self.tick(), 0]; m['table'].append(e)
            if e is not None:
                e[1] += 1; e[3] = self.tick()
                if e[1] <= CMD_LOGGED: m['cring'][m['logged'] % CMD_RING] = (self.tick(), code, arg, e[1]); m['logged'] += 1
        return ok

    def key(self, switch, kind, value):
        """A key: SwitchModel::Notify(model, switch, event) entered at its first word; its second must be reached with r3 loaded as that word does."""
        self.cpu.wr(EVENT, 0xabcd00 | kind); self.cpu.wr(EVENT + 4, value); self.entered = None
        files, t0 = len(self.files), self.now
        ok = self.run(NOTIFY, (MODEL, switch, EVENT, 0x3333), 0x44440000)
        ok &= self.entered[1:] == (MODEL, switch, EVENT, 0x600d0760, SP0, STOP) and self.cpu.r[0] == 0x51 and len(self.files) == files and self.now == t0
        self.m_note(6, (switch << 8 | kind) & M, value)
        return ok

    def message(self, word0):
        """A switch message on the fast path: the caller's bl; the camera's function must be reached with every register and lr as called."""
        self.cpu.wr(EVENT + 0x10, word0); self.entered = None
        files, t0 = len(self.files), self.now
        ok = self.run(FAST_STUB, (MODEL, EVENT + 0x10, 0x2222, 0x3333), 0x44440000)
        ok &= self.entered[1:] == (MODEL, EVENT + 0x10, 0x2222, 0x3333, SP0, STOP) and self.cpu.r[0] == 0x51 and len(self.files) == files and self.now == t0
        self.m_note(7, word0, 0)
        return ok

    def kinds(self, since=0): return [read_ml.parse(d)['kind'] for _, d in [(n, d) for n, d, _ in self.files[since:]]]


# 1. power-on: the state at the first frame, the buffers at the 30th, the start record at the 90th
c = Camera()
ok = c.half(1) and c.half(0) and c.key(27, 2, 0) and c.message(0x21600217) and c.command(0x61c40807, 1)
check('the half-press function, a key, a switch message and an AE command before the first frame: the camera does its own work, the module nothing', ok and not c.allocs and c.cpu.rd(SLOT) == 0)
ok = all(c.frame() for _ in range(29))
check('frames 1 to 29: one small allocation (%d bytes), no file' % c.allocs[0], ok and len(c.allocs) == 1 and c.allocs[0] < 8192 and not c.files)
ok = c.frame() and all(c.frame() for _ in range(59))
check('the two buffers at frame 30 (%d bytes each); frames up to 89: no file' % c.allocs[1], ok and c.allocs[1:] == [SHOT, SHOT] and c.m['frames'] == 89 and not c.files)
ok = c.frame()
r = read_ml.parse(c.files[0][1]) if c.files else {}
check('frame 90: the start record (kind 9) with every section, as the model has it byte for byte (%d bytes)' % (len(c.files[0][1]) if c.files else 0),
      ok and c.kinds() == [9] and len(c.files[0][1]) == SHOT and r['frames'] == 90 and len(r['blocks']) == 64 * 64 * 20 and r['flags'] == 1 and r['copy_us'] == 5)
ok = all(c.frame() for _ in range(20))
check('frames go on evenly: no further file', ok and len(c.files) == 1)

# 2. the keys: logged, nothing written by them
ok = c.key(1, 2, 0) and c.key(1, 2, 0) and c.key(1, 1, 0) and c.key(31, 2, 5) and c.message(0x21600202) and c.message(0x21600202) and c.message(0x21600203)
check('keys and switch messages reach the camera\'s functions unchanged and write nothing; repeats are not logged twice', ok and len(c.files) == 1 and c.m['keys'] == 4 and c.m['events'] == 3 + 2)

# 2b. the AE's commands: counted by command, logged while rare
ok = all(c.command(0x61c40801, k) for k in range(100)) and c.command(0x61c40830, 7) and c.command(0x61c40831, 0) and c.command(0x61c40830, 8)
check('103 AE commands reach the camera\'s handler unchanged: three kinds counted, the frequent one logged 80 times only', ok and c.m['commands'] == 103 and [e[:2] for e in c.m['table']] == [[0x61c40801, 100], [0x61c40830, 2], [0x61c40831, 1]] and c.m['logged'] == 83)

# 3. a pause of the frame hook (a picture): the rolling record from before it, then the first frame after it
ok0 = c.frame(); n = len(c.files); before = c.m['roll']
ok = ok0 and c.frame(400000)
r5, r4 = (read_ml.parse(d) for _, d, _ in c.files[n:n + 2]) if len(c.files) >= n + 2 else ({}, {})
check('a frame 0.4 s after the last: the rolling record (kind 5) and this frame\'s (kind 4)', ok and c.kinds(n) == [5, 4] and before is not None)
check('kind 5 is what the frames were up to 3 frames before the pause (its own blocks and frame number), kind 4 is this frame',
      r5['frames'] == before['frames'] and r5['frames'] % 3 == 0 and r4['frames'] - r5['frames'] == 1 and r5['blocks'][:4] != r4['blocks'][:4] and r4['frame_us'] == 400000 + 7000)
ev = read_ml.events(r4)
check('the events in it: the keys, the messages, the pause', [e[1] for e in ev] == [6, 6, 6, 7, 7, 3] and ev[-1][2] == 400000 and ev[0][2] == 1 << 8 | 2 and ev[2][2:] == (31 << 8 | 2, 5))
cm = read_ml.commands(r4)
check('the commands in it: the table and the last ones logged', [(k, n) for k, n, _, _ in cm['table']] == [(0x61c40801, 100), (0x61c40830, 2), (0x61c40831, 1)] and cm['total'] == 103 and [x[1:] for x in cm['last'][-3:]] == [(0x61c40830, 7, 1), (0x61c40831, 0, 1), (0x61c40830, 8, 2)])
ok = c.frame(400000)
check('a second pause before a rolling record was taken again: this frame\'s record alone (kind 4)', ok and c.kinds(n) == [5, 4, 4])
ok = all(c.frame() for _ in range(7))
check('then nothing more', ok and len(c.files) == n + 3)

# 4. an autofocus request: seen (kind 3) and gone (kind 2)
n = len(c.files)
ok = c.half(1) and c.frame() and all(c.frame() for _ in range(40))
check('the half-press request set by the camera\'s function: one record (kind 3) at the next frame, none while it stays', ok and c.kinds(n) == [3] and c.byte(8) == 1)
ok = c.half(0) and c.frame() and c.frame()
r3, r2 = (read_ml.parse(d) for _, d, _ in c.files[n:n + 2])
check('cleared: one record (kind 2); the time since the request was first seen is in it', ok and c.kinds(n) == [3, 2] and r3['af_us'] == 0 and r3['half'] == 1 and r3['af'] == 1 and r2['af_us'] > 41 * 16667 and r2['half'] == 0)
c.byte(0x12, 1); ok = c.frame(); c.byte(0x12, 0); ok &= c.frame()
check('another request byte (0x12) alone: seen and gone too', ok and c.kinds(n) == [3, 2, 3, 2])
c.byte(0xb, 1); ok = c.frame(400000) and c.frame(); c.byte(0xb, 0); ok &= c.frame()
check('a request that appears over a pause: before, after, seen; then gone', ok and c.kinds(n)[4:] == [5, 4, 3, 2])

# 5. grids the module does not take, no result, a card that does not open, no file service
for label, c_, r_ in (('65 x 64', 65, 64), ('0 columns', 0, 64), ('16 x 129', 16, 129), ('48 x 32', 48, 32)):
    c.grid(c_, r_); n = len(c.files); ok = all(c.frame() for _ in range(3)) and c.frame(400000)
    r = read_ml.parse(c.files[n][1]); want = 48 * 32 * 20 if label == '48 x 32' else 0
    check(f'{label} blocks: records with {want} bytes of blocks', ok and c.kinds(n) == [5, 4] and (r['columns'], r['rows']) == (c_, r_) and len(r['blocks']) == want)
c.cpu.wr(SET + 8, 0); n = len(c.files); ok = all(c.frame() for _ in range(3)) and c.frame(400000); c.cpu.wr(SET + 8, RESULT); c.grid(64, 64)
r = read_ml.parse(c.files[n][1])
check('no result: the sections of the result and the blocks are empty, the rest is there', ok and r['sizes'][5] == r['sizes'][6] == r['sizes'][10] == 0 and r['sizes'][0] == 0x588 and r['sizes'][11] == 16 + 16 * RING and r['sizes'][12] == 16 + 16 * CMDS + 16 * CMD_RING)
c.open_ok = False; n = len(c.files); f = c.m['failed']; ok = all(c.frame() for _ in range(3)) and c.frame(400000); c.open_ok = True
check('the card does not open the files: nothing written, two counted as failed', ok and len(c.files) == n and c.m['failed'] == f + 2)
c.file_ok = False; o = len(c.opens); ok = all(c.frame() for _ in range(3)) and c.frame(400000); c.file_ok = True
check('no file service: nothing opened, two more failed', ok and len(c.opens) == o and c.m['failed'] == f + 4)
ok = all(c.frame() for _ in range(3)) and c.frame(400000)
check('the next records count them', ok and read_ml.parse(c.files[-1][1])['failed'] == f + 4)

# 6. the rings wrap, the table fills; at most 400 records per power-on
c.grid(1, 1); c.write_us = 0; ok = True
for k in range(60): ok &= c.command(0x70000000 + k, k) and c.command(0x70000000 + k, k) and c.command(0x70000000 + k, k) and c.command(0x70000000 + k, k)
check('60 more kinds of command, four of each: 48 kinds kept in all, the rest only counted in the total', ok and len(c.m['table']) == CMDS and c.m['commands'] == 103 + 240 and c.m['logged'] == 83 + 45 * 4)
for k in range(300): ok &= c.key(40 + k % 3, 2, k)
ok &= all(c.frame() for _ in range(3)) and c.frame(400000)
ev = read_ml.events(read_ml.parse(c.files[-1][1]))
check('300 keys: the last 256 events, oldest first', ok and len(ev) == RING and c.m['events'] > RING and all(ev[k][0] <= ev[k + 1][0] for k in range(RING - 1)) and ev[-2][1:] == (6, 42 << 8 | 2, 299) and ev[-1][1] == 3)
while c.m['seq'] < MAXF - 2: ok &= all(c.frame() for _ in range(3)) and c.frame(400000)
ok &= all(c.frame() for _ in range(3)) and c.frame(400000); n = len(c.files)
check('record 400 is the last', ok and c.m['seq'] == MAXF)
ok = all(c.frame() for _ in range(3)) and c.frame(400000) and c.half(1) and c.frame() and c.half(0) and c.frame() and c.key(1, 2, 0) and c.command(0x61c40801, 0)
check('after 400 records: nothing more on the card, the camera goes on', ok and len(c.files) == n)
check('three allocations in all', len(c.allocs) == 3)

# 7. no memory for the buffers; no memory at all
c = Camera(); c.alloc_fail = (3,)
ok = all(c.frame() for _ in range(89)) and c.frame() and c.frame(400000) and c.half(1) and c.frame() and c.half(0) and c.frame()
r = read_ml.parse(c.files[0][1]) if c.files else {}
check('the second buffer is not to be had: the start record is the head alone (128 bytes, flag 1 clear), nothing else is written',
      ok and len(c.files) == 1 and len(c.files[0][1]) == 128 and r['kind'] == 9 and r['flags'] == 0 and c.allocs == [c.allocs[0], SHOT, SHOT])
c = Camera(); c.alloc_fail = tuple(range(1, 200))
ok = all(c.frame() for _ in range(100)) and c.half(1) and c.half(0) and c.key(1, 2, 0) and c.message(0x21600202) and c.command(0x61c40801, 0)
check('no memory at all: the camera\'s AE, its half-press function and its keys run as ever, nothing written, asked again each frame', ok and not c.opens and c.cpu.rd(SLOT) == 0 and len(c.allocs) == 100)
print(f'deepest stack use {SP0 - max(0, c.cpu.sp_min)} bytes (last camera)')
print('ALL PASS' if not fails else f'{fails} FAILED')
sys.exit(1 if fails else 0)
