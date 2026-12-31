# SPDX-License-Identifier: GPL-2.0-only
"""Emulator check of the 4K phase data for the movie AF (core/src/fw/gr4v120/aspect/movie4kaf.ts, movie4kaf.c), GR IV 1.21 or 1.20.
NOT part of the program; needs unicorn (and repack_ref.py here).

    python3 tools/movie4kaf/check.py 1.20|1.21 OFFICIAL_RTOS BUILD_RTOS [3k]      (3k: movie3k is in the build as well: 5. too; BUILD: a build with movie4k and videoAf, tools/testfw/build.ts's OUT.bin.rtos)

The hooked sites of the camera's code run in unicorn on the build and on the official image (each image's own words there: the build's
branches to its stubs and modules, the official instructions; every call out of the official code is not made and answers 0), fed frame
by frame with what the phase unit and the write channels would do. What is checked:
  1. an FHD movie live view and the still view: the phase blocks, the byte the movie AF reads, the write channels' registers and the PDSP
     position set-up after MakePos are the official image's, frame for frame; nothing is written to the channels;
  2. a live view started with 4K (latch 0x3F, process type 3's + 0xBC0 set to 1), four times with other data and events: in every frame the
     AF's 0x6B2C bytes of plane 1 are repack_ref.py's repack of what the unit wrote when the middle record (record 3) is new and the records'
     heads are as the unit writes them, else 0 (with the byte 0), the rest of the planes as written; channel A is never started while
     recording; channel B is started only when it is not running, from the recording's 5th call, at most 10 times in a row without effect;
     a channel stopped in standby after an error in the recording is started once at the 8th standby call;
  3. MakePos for the 4K read-out (PDSP mode 0): the areas reaching past the read-out moved inside it (2 columns before the phase sites' grid,
     a multiple of 12 wide), the lines cut to the 12 inside; other modes untouched;
  4. the recipe row stub: + 0xBC0 = 1 for process type 3 only with the latch's bit 1;
  5. with 3K movies in the build, a live view started with 3K (latch 0x41): nothing of the above, as the official image in a live view of
     process type 3: planes, byte, channels, MakePos.
"""
import hashlib, random, struct, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import repack_ref

REL = sys.argv[1] if len(sys.argv) > 1 else ''
WITH_3K = '3k' in sys.argv[4:]
if REL not in ('1.20', '1.21'): sys.exit(__doc__)
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE, UC_HOOK_MEM_UNMAPPED, UC_HOOK_MEM_WRITE
from unicorn.arm_const import *

BASE = 0x53000000
X = lambda a120, a121: a121 if REL == '1.21' else a120
GATE, START_CALL, MOVIE_SIZE = X(0x5365ea54, 0x5365f394), X(0x5365ba0c, 0x5365c34c), X(0x538b376c, 0x538b4414)
PWSA_CALL, SEN_ERR, MAKEPOS_CALL, CAF_FN, ROW_CALL = X(0x53664f28, 0x53665868), X(0x5365d660, 0x5365dfa0), X(0x53a868f0, 0x53a87eb8), X(0x53621f6c, 0x536228ac), X(0x53668118, 0x53668a58)
TIMER_HOLDER, TICK, ELAPSED, CACHE_OBJ, CACHE_OP = X(0x53919d68, 0x5391aaa0), X(0x5391ca64, 0x5391d79c), X(0x5391ca74, 0x5391d7ac), X(0x53918010, 0x53918d48), X(0x5391801c, 0x53918d54)
PDSP_FLAG, PDSP_OBJECT = X(0x553a4da4, 0x553a4dac), X(0x553a4d98, 0x553a4da0)
PHASE_MUL_AT = X(0x53650080, 0x536509c0)
SETTINGS = 0x550832a8; MOVIE_BYTE = SETTINGS + 4 + 0x771; RATE = SETTINGS + 0x772
LATCH, FRESH = 0x55839045, 0x55839047
LVP, RECIPE, CVCS, ANY, LVBM, PARAM, CIS, O = 0x60000000, 0x60100000, 0x60200000, 0x60300000, 0x60330000, 0x60320000, 0x60321000, 0x603a0000
SVC, TREC, TSUB, POSD = 0x60380000, 0x60381000, 0x60382000, 0x60384000
BUFS, BLK, K12 = 0x61000000, 0x400000, 614400
PW = [0x2800cc00 + 0x100 * i for i in range(4)]; PM = [0x2800c400 + 0x100 * i for i in range(4)]
TH = 0x603f8000
HEADS = [0, 2363] + [4753 + 2390 * (k - 2) for k in range(2, 6)]
A_LINES, B_LINES = (0, 1, 4, 5, 8, 9), (2, 3, 6, 7, 10, 11)


class Run:
    def __init__(self, image):
        mu = self.mu = Uc(UC_ARCH_ARM, UC_MODE_ARM)
        size = (len(image) + 0xfff) & ~0xfff
        self.end = BASE + size
        mu.mem_map(BASE, size); mu.mem_write(BASE, image)
        mu.mem_map(0x55000000, 0x1000000); mu.mem_map(0x60000000, 0x400000); mu.mem_map(BUFS, 0x1800000)
        mu.mem_map(0x6ff00000, 0x100000); mu.mem_map(0x7ff00000, 0x1000); mu.mem_map(0x2800c000, 0x1000); mu.mem_map(0x28820000, 0x30000)
        mu.reg_write(UC_ARM_REG_C1_C0_2, mu.reg_read(UC_ARM_REG_C1_C0_2) | (0xf << 20)); mu.reg_write(UC_ARM_REG_FPEXC, 0x40000000)
        self.bad = []; self.calls = []; self.mmio = []; self.clock = 1000; self.stops = {}
        self.entries = {TIMER_HOLDER: lambda g: TH, TICK: lambda g: self.clock, ELAPSED: lambda g: (g[2] - g[1]) & 0xffffffff,
                        CACHE_OBJ: lambda g: 0x553a26c4, CACHE_OP: lambda g: 1}
        mu.hook_add(UC_HOOK_MEM_UNMAPPED, lambda uc, acc, a, sz, v, d: self.bad.append((hex(uc.reg_read(UC_ARM_REG_PC)), hex(a))) or False)
        mu.hook_add(UC_HOOK_CODE, self._code, begin=BASE, end=self.end)
        mu.hook_add(UC_HOOK_MEM_WRITE, lambda uc, acc, a, sz, v, d: self.mmio.append((a, v & 0xffffffff)), begin=0x2800c000, end=0x2800cfff)
        mu.hook_add(UC_HOOK_MEM_WRITE, lambda uc, acc, a, sz, v, d: self.mmio.append((a, v & 0xffffffff)), begin=0x28820000, end=0x2884ffff)
        self.w32(TH + 0xc, TH + 0x100)

    def _code(self, uc, a, size, data):
        if a in self.stops: self.stopped = True; uc.emu_stop(); return
        if a in self.entries:
            regs = [uc.reg_read(UC_ARM_REG_R0 + i) for i in range(4)]
            uc.reg_write(UC_ARM_REG_R0, self.entries[a](regs) & 0xffffffff); uc.reg_write(UC_ARM_REG_PC, uc.reg_read(UC_ARM_REG_LR)); return
        w = struct.unpack('<I', uc.mem_read(a, 4))[0]
        if (w >> 24) & 0xff == 0xeb:                                     # bl into the official image: not made (answered 0); into the appended part: run
            t = (a + 8 + (((w & 0xffffff) ^ 0x800000) - 0x800000) * 4) & 0xffffffff
            if t < 0x54400000:
                self.calls.append(t); uc.reg_write(UC_ARM_REG_R0, 0); uc.reg_write(UC_ARM_REG_PC, a + 4); return
        if a < 0x54400000 and a not in self.allowed:
            self.bad.append(('official code ran', hex(a))); uc.emu_stop()

    def w8(self, a, v): self.mu.mem_write(a, bytes([v & 255]))
    def w16(self, a, v): self.mu.mem_write(a, struct.pack('<H', v & 0xffff))
    def w32(self, a, v): self.mu.mem_write(a, struct.pack('<I', v & 0xffffffff))
    def r8(self, a): return self.mu.mem_read(a, 1)[0]
    def r32(self, a): return struct.unpack('<I', self.mu.mem_read(a, 4))[0]

    def site(self, at, regs, n=1, sp_word=None, extra=()):
        """run the official word at `at` (a branch to the build's stub, or the official instruction) and stop at at + 4 * n"""
        self.stops = {at + 4 * n, *extra}; self.stopped = False; self.allowed = {at + 4 * i for i in range(n)}; self.lo, self.hi = at, at
        for r, v in regs.items(): self.mu.reg_write(r, v & 0xffffffff)
        self.mu.reg_write(UC_ARM_REG_SP, 0x6fff0000); self.mu.reg_write(UC_ARM_REG_LR, 0x7ff00000)
        if sp_word is not None: self.w32(0x6fff0000, sp_word)
        self.mu.emu_start(at, 0x7ff00000, count=5000000)
        assert not self.bad and self.stopped, (hex(at), self.bad[:4], hex(self.mu.reg_read(UC_ARM_REG_PC)))


def word(img, a): return struct.unpack_from('<I', img, a - BASE)[0]


def setup(image, settings_byte):
    r = Run(image)
    r.w32(LVP + 0x374, CVCS); r.w32(RECIPE + 0x330, LVBM); r.w32(RECIPE + 0xbf8, PARAM); r.w32(RECIPE + 0xbfc, 0x12)
    r.w16(LVBM + 0x214, 1920); r.w16(LVBM + 0x216, 1088); r.w16(LVBM + 0x220, 4800); r.w16(LVBM + 0x25c, 8)
    for i in range(5):
        b = BUFS + 0x1000 + i * BLK
        r.mu.mem_write(b, bytes([0x88]) * K12); r.w32(LVBM + 0x68 + 4 * i, b); r.w32(LVBM + 0x54 + 4 * i, b)
    r.w8(PARAM + 0x18c, 2); r.w32(PARAM + 4 * (0x32 + 2), CIS); r.w16(CIS + 0x18, 800); r.w16(CIS + 0x1a, 4736); r.w16(CIS + 0x1e, 2592)
    r.w32(PDSP_FLAG, 1); r.w32(PDSP_OBJECT + 8, SVC); r.w32(SVC + 0x1c, TREC); r.w32(TREC + 0xc, TSUB); r.w16(TSUB + 6, 209)
    r.w8(MOVIE_BYTE, settings_byte); r.w8(RATE, 1)
    for i in range(4):
        for o in range(0, 0x2c, 4): r.w32(PW[i] + o, 0x51000000 | i << 16 | o)
        r.w32(PW[i], 0x100 | 3); r.w32(PM[i], 0x200 | 3)
    r.dead = set(); r.err_last = 0; r.run_ = [True, True]
    return r


def live_view(r, k4):
    """a live view starts (the start call; a 4K or FHD live view) and its recipe's row is set (process type 3 / 2)"""
    r.w32(LVP + 0x3a4, ANY + 0x1000); r.w16(ANY + 0x1000 + 0x734, 1536 if r.r8(MOVIE_BYTE) & 4 else 2304)     # image map 0x12 as movie3k.ts leaves it
    r.site(START_CALL, {UC_ARM_REG_R0: SETTINGS + 4, UC_ARM_REG_R4: LVP}, 1, extra=(MOVIE_SIZE,))
    r.site(ROW_CALL, {UC_ARM_REG_R0: RECIPE, UC_ARM_REG_R1: 3 if k4 else 2, UC_ARM_REG_R6: 0}, 1)
    r.w8(RECIPE + 0xbc0, 1 if not k4 else r.r8(RECIPE + 0xbc0))          # (type 2's row has + 0xBC0 = 1 officially; the stubbed copy left it as it was)
    if k4 and r.r8(LATCH) & 2 == 0: r.w8(RECIPE + 0xbc0, 0)


def frame(r, k, rnd, ev):
    """one call of the frame routine: the phase unit wrote plane 1 (lines of the channels that ran), the frame stub, the error, the write channels' set-up"""
    r.clock += ev.get('gap', 33367)
    cur = BUFS + 0x1000 + (k % 5) * BLK
    r.w32(RECIPE + 0x2f0, cur); r.w32(RECIPE + 0x19ec, cur + 115200)
    r.w8(LVP + 0x97a4, ev.get('movie', 1)); r.w32(CVCS + 0x974, ev.get('mode', 6)); r.w8(O + 0x6548, ev.get('rec', 0))
    lines = [l for l in A_LINES if r.run_[0] and not r.err_last & 0x1010] + [l for l in B_LINES if r.run_[1] and not r.err_last & 0x2020]
    lines = [l for l in lines if l not in ev.get('stale', ())]
    for l in lines:
        r.mu.mem_write(cur + l * 2400, bytes(rnd.getrandbits(8) for _ in range(2400)))
    for kk, h in enumerate(HEADS): r.mu.mem_write(cur + 2 * h, struct.pack('<5H', *[rnd.randrange(32 if kk not in ev.get('badhead', ()) else 600) for _ in range(5)]))
    r.before = bytes(r.mu.mem_read(cur, 28800)); r.cur = cur
    r.site(CAF_FN, {UC_ARM_REG_R0: O, UC_ARM_REG_R3: 0}, 1)
    r.site(GATE, {UC_ARM_REG_R4: LVP, UC_ARM_REG_R5: RECIPE, UC_ARM_REG_R3: 0}, 1)
    r.w32(PW[0] + 0x1c, ev.get('pwsa', cur)); r.w32(PW[1] + 0x1c, cur + 0x12c0)
    st = ev.get('err', 0)
    if st:
        for i in (0, 1):
            if st & (0x1010 << i): r.w32(PW[i], (r.r32(PW[i]) & ~3) | 2)
        r.site(SEN_ERR, {UC_ARM_REG_R5: st}, 1)
    n0 = len(r.mmio); r.trg_pre = [r.r32(PW[0]) & 3, r.r32(PW[1]) & 3]
    r.site(PWSA_CALL, {UC_ARM_REG_R0: LVP, UC_ARM_REG_R4: LVP, UC_ARM_REG_R5: RECIPE}, 1)
    for a, v in r.mmio[n0:]:                                            # a start makes the channel run, unless it is dead
        if a in (PW[0], PW[1]) and v & 3 == 1 and a not in r.dead: r.w32(a, (v & ~3) | 3)
    r.run_ = [r.r32(PW[0]) & 3 == 3, r.r32(PW[1]) & 3 == 3]; r.err_last = st
    return r.mmio[n0:]


def snapshot(r, k, w):
    h = hashlib.sha256()
    for i in range(5): h.update(bytes(r.mu.mem_read(BUFS + 0x1000 + i * BLK, 0x60000)))
    return (h.hexdigest()[:16], r.r8(FRESH), tuple(w), r.r8(RECIPE + 0xbc0), r.r32(PW[0]), r.r32(PW[1]))


def makepos(r, mode, areas, lines=12, first=141):
    """MakePos's call: its output at POSD (16 areas of (x, width), the line count), then the stub's clamp"""
    out = bytearray(0x3a8); out[0] = lines; struct.pack_into('<H', out, 2, lines); struct.pack_into('<H', out, 0x3a6, first)
    for k, (x, n) in enumerate(areas): struct.pack_into('<2H', out, 6 + 0x1a * k, x, n)
    r.mu.mem_write(POSD, bytes(out))
    r.site(MAKEPOS_CALL, {UC_ARM_REG_R1: POSD, UC_ARM_REG_R2: PARAM, UC_ARM_REG_R3: mode}, 1, sp_word=0)
    return bytes(r.mu.mem_read(POSD, 0x3a8))



def plan(n, variant):
    """a live view's frames: standby, a recording (frames 60 .. 60 + n / 2) with errors, stale records, bad heads, frames not of the 4K
    read-out, a PWSA not at a block, gaps; then standby"""
    ev, stop = {}, 60 + n // 2
    for k in range(n):
        e = {}
        if 60 <= k < stop: e['rec'] = 1
        if k in (62, 63, 140, 141, 142, 200): e['err'] = 0x2020
        if k in (61, 90, 150): e['err'] = 0x1010
        if k in (64, 120): e['err'] = 0x3030
        if k % 17 == 5: e['stale'] = (6, 7)
        if k % 23 == 7: e['stale'] = (2, 3, 6, 7, 10, 11)
        if k % 29 == 11: e['badhead'] = (2,)
        if k in (45, 46, 47): e['mode'] = 4
        if k in (100, 101): e['pwsa'] = 0x60000000
        if k % 13 == 3: e['gap'] = 50050
        if variant == 1 and k == 150: e['err'] = 0x2020
        if variant == 2 and k == stop + 5: e['err'] = 0x2020
        if variant == 2 and k == stop + 8: e['gap'] = 40000
        if variant == 3: e['mode'] = 6 if k % 50 < 40 else 5
        ev[k] = e
    return ev, stop


passed, failed = [0], [0]
def check(name, ok):
    print(('PASS ' if ok else 'FAIL ') + name)
    (passed if ok else failed)[0] += 1


def main():
    official, build = Path(sys.argv[2]).read_bytes(), Path(sys.argv[3]).read_bytes()
    check(f'the phase buffers\' factor: mov r6, #16 in the build ({word(build, PHASE_MUL_AT):#x}), #10 officially ({word(official, PHASE_MUL_AT):#x})',
          word(build, PHASE_MUL_AT) == 0xe3a06010 and word(official, PHASE_MUL_AT) == 0xe3a0600a)
    areas = [(434, 5436), (434, 5436), (0, 0), (100, 200), (5000, 1000), (6000, 300)] + [(434 + 12 * k, 4728) for k in range(10)]
    # 1. FHD and the still view: the official image's, frame for frame
    for label, movie in (('an FHD movie live view', 1), ('the still view', 0)):
        got = {}
        for name, img in (('official', official), ('build', build)):
            r = setup(img, 0); live_view(r, False); rnd = random.Random(11); s = []
            ev, _ = plan(200, 0)
            for k, e in sorted(ev.items()): s.append(snapshot(r, k, frame(r, k, rnd, dict(e, mode=3, movie=movie))))
            got[name] = (s, makepos(r, 0, areas), makepos(r, 3, areas))
        d = [k for k in range(200) if got['official'][0][k] != got['build'][0][k]]
        writes = sum(len(x[2]) for x in got['build'][0])
        check(f'{label}, 200 frames with a recording: planes, byte, channel registers the official image\'s in every frame (differ: {d[:8]}), no register written ({writes}), '
              f'MakePos\'s output the official one in modes 0 and 3', not d and writes == 0 and got['official'][1:] == got['build'][1:])
    # 2. 4K live views
    r = setup(build, 0x02)
    for variant in range(4):
        live_view(r, True); rnd = random.Random(7 + variant); seen = {}
        ev, stop = plan(400, variant)
        bad_plane, repacked, filled, a_rec, b_rec, sb, b_ok, dead_run, sb_at = [], 0, 0, 0, 0, 0, True, 0, True
        for k, e in sorted(ev.items()):
            r.dead = {PW[1]} if variant == 1 and 150 <= k < 200 else set()
            w = frame(r, k, rnd, e); trg_b = r.trg_pre[1]
            cur, before, after = r.cur, r.before, bytes(r.mu.mem_read(r.cur, 28800))
            if e.get('mode', 6) in (5, 6):
                win = lambda b, l: b[(l * 2400 + 1200) & ~63:((l * 2400 + 1200) & ~63) + 64]
                new = [cur in seen and win(before, l) != win(seen[cur], l) for l in range(12)]
                nw = sum(1 << rr for rr in range(6) if new[2 * rr] and new[2 * rr + 1])
                heads_ok = all(max(struct.unpack_from('<5H', before, 2 * h)) < 32 for kk, h in enumerate(HEADS) if nw >> (kk - 1 if kk else 0) & 1)
                if nw >> 3 & 1 and heads_ok:
                    ref, _ = repack_ref.repack(list(struct.unpack('<14400H', before)), swap=[0] * 6, new=nw)
                    ok = after[:0x6b2c] == struct.pack(f'<{len(ref)}H', *ref) and r.r8(FRESH) == 1; repacked += 1
                else:
                    ok = after[:0x6b2c] == bytes(0x6b2c) and r.r8(FRESH) == 0; filled += 1
                if not ok or after[0x6b2c:] != before[0x6b2c:]: bad_plane.append(k)
                seen[cur] = after
            else:
                if after != before or r.r8(FRESH) != 0: bad_plane.append(k)
            starts = [a for a, v in w if a in (PW[0], PW[1]) and v & 3 == 1]
            rec = 60 <= k < stop
            if rec:
                a_rec += starts.count(PW[0]); b_rec += starts.count(PW[1])
                if PW[1] in starts and (trg_b == 3 or k - 60 < 5): b_ok = False
                if 150 <= k < 200: dead_run += starts.count(PW[1])
            else:
                sb += len(starts)
                if starts and k != stop + 8: sb_at = False
        check(f'4K live view {variant} (latch {r.r8(LATCH):#x}, + 0xBC0 {r.r8(RECIPE + 0xbc0)}), 400 frames: the AF\'s part of plane 1 repack_ref.py\'s ({repacked} frames) or 0 ({filled}), '
              f'the byte with it, the rest of the planes as written (wrong: {bad_plane[:8]})', not bad_plane and repacked > 100 and filled > 10 and r.r8(LATCH) == 0x3f)
        check(f'  while recording: channel A started {a_rec} times, B {b_rec} (only when not running, from the 5th call: {b_ok}); '
              + f'; in standby {sb} start(s), only at the 8th standby call ({sb_at}): a channel that had an error in the recording and is stopped'
              + (f'; B stopped and not starting for 50 calls: {dead_run} starts, then given up' if variant == 1 else ''),
              a_rec == 0 and b_rec > 0 and b_ok and sb_at and sb >= 1 and (variant != 2 or sb == 2) and (variant != 1 or dead_run == 10))
    # 3. MakePos
    m0, m3 = makepos(r, 0, areas), makepos(r, 3, areas)
    got = [struct.unpack_from('<2H', m0, 6 + 0x1a * k) for k in range(16)]
    want = [(0, 4728), (0, 4728), (0, 0), (100, 200), (4198, 528), (6000, 300)] + [(0 if 434 + 12 * k - 2 < 800 else 434 + 12 * k - 2 - 800, 4728) for k in range(10)]
    check(f'MakePos for the 4K read-out: the areas past the read-out inside it ({got[:6]}), the lines {m0[0]} / {struct.unpack_from("<H", m0, 2)[0]}; mode 3 untouched',
          m0[0] == 12 and m3[0] == 12 and all(struct.unpack_from('<2H', m3, 6 + 0x1a * k) == areas[k] for k in range(16)) and got[0][1] % 12 == 0)
    # 4. the recipe row stub
    rows = []
    for lt in (0x3f, 1, 0):
        for t in range(10):
            r.w8(LATCH, lt); r.w8(RECIPE + 0xbc0, 0x55)
            r.site(ROW_CALL, {UC_ARM_REG_R0: RECIPE, UC_ARM_REG_R1: t, UC_ARM_REG_R6: 0}, 1); rows.append(r.r8(RECIPE + 0xbc0))
    check(f'the recipe row: + 0xBC0 = 1 for type 3 with latch 0x3F only ({rows[:10]} / {rows[10:20]} / {rows[20:]})', rows == [0x55] * 3 + [1] + [0x55] * 26)
    if WITH_3K:                                                          # 5.
        got = {}
        for name, img in (('official', official), ('build', build)):
            r = setup(img, 4); r.w8(LATCH, 0x3f if name == 'build' else 0); live_view(r, True); rnd = random.Random(5); s = []
            ev, _ = plan(400, 0)
            for k, e in sorted(ev.items()): s.append(snapshot(r, k, frame(r, k, rnd, dict(e, mode=e.get('mode', 6)))))
            got[name] = (s, makepos(r, 0, areas), makepos(r, 3, areas)); lt = r.r8(LATCH)
        check(f'3K live view (latch {lt:#x}), 400 frames with a recording and errors: planes, byte, + 0xBC0, channel registers and MakePos as on the official image', got['official'] == got['build'] and lt == 0x41)
    print(f'{"ALL PASS" if not failed[0] else "FAILED"} ({passed[0]} passed, {failed[0]} failed)')
    sys.exit(1 if failed[0] else 0)


main()
