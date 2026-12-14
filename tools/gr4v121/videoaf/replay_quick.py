# SPDX-License-Identifier: GPL-2.0-only
"""Replay a recording's phase results through the module's real code (version 30; the suite: version 31 against 30): the patched image's focusing and standby paths
(wobbling stub / monitor stub -> module -> the wobbling module's real lens move -> the real lens interface) in unicorn, fed frame by
frame with what a probe build's per-frame ring (C:\\VPxxxxxx.BIN, read by its phase_dump.py: not part of this repository) recorded the camera's result block to hold, at the
times the ring has them; the movie AF's own record of the same recording (C:\\VQxxxxxx.BIN) gives the start (its first focusing frame),
the end of the camera's opening search and the result blocks' real reliabilities where it has a record.

usage: replay_quick.py PATCHED_RTOS BIN_DIR CLIP [--empties recorded|1in8|none] [--lens model|ring] [--share 0.39] [--trace]
       replay_quick.py --suite BEFORE_RTOS AFTER_RTOS BIN_DIR     (the comparison for the README: 1EF1CD, 048649 (4K AF-R), 4AFD97 (FHD); version 32: also the two
                                                                   4K clips as latch 0x00 / 0x01 / 0x03 / 0x0B, where AFTER must send BEFORE's steps (BEFORE: version 30);
                                                                   version 31: before = 30, after = 31, with reversals, travel and the error)

What is taken from the recording and what is made up:
  frames   the module runs once a sensor frame (the VQ file: its standby count goes up 30 a second also in 4K); the ring has an entry for the
           frames in which the probe's frame routine ran (4K recording: 8 of 11, gaps of 1 or 2 frames); in the frames between, the block
           stays as it was (no new result), as on the camera
  values   the ring's five values, the total direction (+ 0x11) and valid (+ 0x10); the reliabilities from the VQ record of that frame when
           there is one, else: every area not 0xFFFF reliable up to the ring's count (its count is of areas within 0x80, 0xFFFF ones too),
           the ones farthest from the middle value left out when there are more (the module counts within 64: the agreement with the
           VQ records is printed)
  empties  recorded: as the ring has them (0xFFFF where the probe filled the input); none: every empty entry made of its neighbours
           (the focus each area's reading puts it at, from the entries before and after, back at the entry's own lens position, +-2
           value units of noise); 1in8: as none, then every 8th entry empty (the next probe in AF-R / AF-6: record 3 new in about 7 of 8
           calls).  The 4K probe's byte: recorded: the ring's; else 1 at the call whose input gives the next entry's result, the per-call
           rule of the next probe
  lens     model (the default, and the suite's): the camera's lens where the camera moved it (its opening search), afterwards the module's moves (ceil(units / speed x 29.97) frames, the speed the lens control
           was given, 120 unmarked, at most 2500) and every value moved as the lens: reading += (lens now - lens recorded) / SHARE in
           value units, far +, from the lens position one ring entry earlier (the block's own lens sample, ring + 32, is that one).  Where
           the replayed module steps as the camera's did, the lens is the recorded one and so are the values.  ring: the lens as recorded
           (open loop; the module then takes its own steps for not taken, DEAD_FRAMES, unless the camera made the same one: for looking only)
  camera   wants a new search in every standby frame (the strictest case: what is let through, is let through at once); a search let
           through takes the lens 2 frames later to where the last usable recorded reading puts the focus, at 100 units/s, 30 frames at
           least, then the lens is given back (sim_follow's search)
  SHARE    the lens units a value unit is worth in the made-up world of `--lens model` (default 0.39, SHARE_R4K; 0.35 and 0.43 are the
           two clips' own figures)"""
import argparse, math, os, random, struct, sys
from pathlib import Path
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
os.environ.setdefault('VAFQUICK_ENDS', '-159,400')       # the ends of the travel as the camera's lens reads them (context words 16, 17)
os.environ['VAFQUICK_FPS'] = os.environ.get('VAFQUICK_FPS', '29.98')
from cam import *
from layout import layout as read_layout
import read_quick

FRAME = 900900                                          # the ring's timer (27 MHz, counting down) a sensor frame at 29.97
FPS = 29.97
FAR, NEAR = -159, 400


PERIOD = 0x6C000000                                      # the timer counts down from this and starts again (Q121 048649: 245092 -> 1811282235 one frame on)


def rel_time(first, tick):
    """timer units after the VQ's first focusing frame"""
    d = (first - tick) % PERIOD
    return d - PERIOD if d > PERIOD // 2 else d


def load(bin_dir, clip):
    vq = (Path(bin_dir) / f'VQ{clip}.BIN').read_bytes(); vp = (Path(bin_dir) / f'VP{clip}.BIN').read_bytes()
    head, rows = read_quick.parse(vq)
    first = struct.unpack_from('<I', vq, 24)[0]
    import phase_dump                                    # (the 4K probe's ring reader: not part of this repository, on PYTHONPATH)
    d = phase_dump.parse(vp)
    end = rows[-1]['t_us'] * 27 + 27 * 300000
    ring = [e for e in d['ring'] if e['frame'] != 0x88888 and e['recording'] and -27 * 1000000 < rel_time(first, e['tick']) < end]
    # one sensor frame each, from the first entry at or after the first focusing frame
    while ring and rel_time(first, ring[0]['tick']) < -FRAME // 2: ring.pop(0)
    frames, k0 = [], None
    for i, e in enumerate(ring):
        f = round(rel_time(first, e['tick']) / FRAME)
        if frames and f <= frames[-1][0]: f = frames[-1][0] + 1
        frames.append((f, e))
    # the VQ records at the entries they belong to (the same frame; the reliabilities are the module's own reading of the block)
    by_frame = {f: e for f, e in frames}
    rels = {}
    for r in rows:
        f = round(r['t_us'] * 27 / FRAME)
        for g in (f, f - 1):
            e = by_frame.get(g)
            if e and [r[f'val{i}'] for i in range(5)] == e['values']:
                rels[id(e)] = ([r[f'rel{i}'] for i in range(5)], r['reliable'], r['median']); break
    sb = [r for r in rows if r['phase_of_step'] == read_quick.STANDBY]
    standby_from = round(sb[0]['t_us'] * 27 / FRAME) - (sb[0]['count'] - 1) if sb else None
    return dict(head=head, rows=rows, frames=frames, rels=rels, standby_from=standby_from, latch=(d.get('latch') or 0) & 0xff, clip=clip)


def reliabilities(e, rels):
    """the five reliabilities of an entry: the VQ's where it has the frame, else made from the ring's count (see the head)"""
    if id(e) in rels: return rels[id(e)][0], True
    vals = e['values']; idx = [i for i in range(5) if vals[i] != 0xffff]
    keep = idx
    if len(idx) > e['reliable']:
        mid = sorted(vals[i] for i in idx)[len(idx) // 2]
        keep = sorted(idx, key=lambda i: abs(vals[i] - mid))[:e['reliable']]
    return [20 if i in keep else 200 for i in range(5)], False


def signed(e):
    """far +, per area (None: 0xFFFF)"""
    return [None if v == 0xffff else (v if e['direction'] else -v) for v in e['values']]


def build_entries(data, empties, share, seed=7):
    """the entries the replay feeds: (frame, values, rels, direction, valid, lens recorded, block's lens recorded, byte)"""
    fr = data['frames']; out = []
    rng = random.Random(seed)
    empty = lambda e: all(v == 0xffff for v in e['values'])
    for k, (f, e) in enumerate(fr):
        rl, rel_known = e['result_lens'], None
        rel, _ = reliabilities(e, data['rels'])
        x = dict(frame=f, values=list(e['values']), rel=rel, direction=e['direction'], valid=e['valid'], lens=e['lens'], rl=rl, byte=e['byte_new'], made=False)
        if empties != 'recorded' and empty(e):
            # the focus each area's reading put it at, before and after; back at this entry's lens sample
            prv = next((fr[j][1] for j in range(k - 1, max(-1, k - 12), -1) if not empty(fr[j][1])), None)
            nxt = next((fr[j][1] for j in range(k + 1, min(len(fr), k + 12)) if not empty(fr[j][1])), None)
            src = [s for s in (prv, nxt) if s is not None]
            if src:
                foci = []
                for i in range(5):
                    fs = [s['result_lens'] - signed(s)[i] * share for s in src if signed(s)[i] is not None]
                    foci.append(sum(fs) / len(fs) if fs else None)
                sv = [None if fo is None else (rl - fo) / share + rng.uniform(-2, 2) for fo in foci]
                mids = sorted(v for v in sv if v is not None)
                if mids:
                    m = mids[len(mids) // 2]
                    x['direction'] = 1 if m > 0 else 0; x['valid'] = 1; x['made'] = True
                    x['values'] = [0xffff if v is None else min(65534, int(round(abs(v)))) for v in sv]
                    base = src[0]
                    x['rel'] = reliabilities(base, data['rels'])[0]
        out.append(x)
    if empties == 'dead':                                # the path dead from the end of the opening search on: only empty results
        for x in out:
            if x['frame'] >= (data['standby_from'] or 0): x.update(values=[0xffff] * 5, rel=[255] * 5, direction=0, valid=0, made=True)
    if empties == '1in8':
        for k, x in enumerate(out):
            if k % 8 == 7: x.update(values=[0xffff] * 5, rel=[255] * 5, direction=0, valid=0, made=True)
    if empties != 'recorded':                            # the next probe's byte: 1 at the call whose input gives the next entry's result
        for k, x in enumerate(out): x['byte'] = 1 if k + 1 < len(out) and any(v != 0xffff for v in out[k + 1]['values']) else 0
    return out


class Replay:
    def __init__(self, image, data, entries, lens='model', share=0.39, trace=False):
        self.L = L = read_layout(image); self.c = c = Cam(image); self.data = data; self.entries = entries; self.mode = lens; self.share = share; self.trace = trace
        latch = struct.unpack_from('<I', image, L['ctx'] + 60 - BASE)[0]
        if latch: c.w8(latch, data['latch'])
        c.mu.mem_write(L['ctx'] + 72, struct.pack('<2I', ZAF_FLAG, 1))
        c.wobbler()
        c.native(STEP, lambda c: 0); c.native(MONITOR, lambda c: 0); c.native(LENS_KIND, lambda c: 0); c.native(LENS_590A, lambda c: 0); c.native(LENS_STATE, lambda c: 0)
        self.p = float(entries[0]['lens']); self.move = None; self.moves = []; self.asked = []; self.lets = []; self.search = None; self.t = 0
        c.native(LENS_POSITION, lambda c: int(round(self.p)))
        c.native(RESTART, lambda c: (self.asked.append(self.t), 1)[1])
        self.sent = c.standby_lens(0)
        c.native(LENS_COMMAND, self.lens_command); c.native(LENS_QUERY, lambda c: 4 if self.move else 0)
        self.history = {}

    def lens_command(self, c):
        amount, speed, d = c.r32(c.r(13)), c.r32(c.r(13) + 4), c.r(3)
        if self.move: return 1
        v = min(speed & 0x7fff, 2500) if speed & 0x8000 else min(speed, 120)
        self.moves.append((self.t, amount, d, v))
        if self.mode == 'model':
            to = max(FAR, min(NEAR, self.p + (amount if d == 0 else -amount)))
            self.move = [self.p, to, max(1, math.ceil(amount / v * FPS)), 0]
        return 0

    def focus_at(self, k):
        """where the last usable recorded reading (three areas) up to entry k put the focus"""
        for j in range(k, -1, -1):
            e = self.entries[j]
            s = [v for v, q in zip(signed_x(e), e['rel']) if v is not None and q <= 64]
            if e['valid'] and len(s) >= 3:
                return e['rl'] - sorted(s)[len(s) // 2] * self.share
        return None

    def run(self):
        c, L, E = self.c, self.L, self.entries
        sb_from = self.data['standby_from'] or 0
        first, last = E[0]['frame'], E[-1]['frame']
        k = 0; block = None; lens_at = {}
        log = []; track = []
        for f in range(first, last + 1):
            self.t = f
            if self.move:                                 # the module's move under way
                m = self.move; m[3] += 1; self.p = m[0] + (m[1] - m[0]) * min(m[3], m[2]) / m[2]
                if m[3] >= m[2]: self.move = None
            new = k < len(E) and E[k]['frame'] == f
            if new:
                e = E[k]
                if self.mode == 'ring' or f < sb_from: self.p = float(e['lens'])          # the camera's own moves, or open loop
                lens_at[k] = self.p
                rl_sim = lens_at.get(k - 1, float(e['rl'])) if self.mode == 'model' and f >= sb_from + 2 else float(e['rl'])
                vals, direction = e['values'], e['direction']
                if self.mode == 'model' and rl_sim != e['rl']:
                    dv = (rl_sim - e['rl']) / self.share
                    sv = [None if v is None else v + dv for v in signed_x(e)]
                    mids = sorted(v for v, q in zip(sv, e['rel']) if v is not None and q <= 64) or sorted(v for v in sv if v is not None)
                    if mids: direction = 1 if mids[len(mids) // 2] > 0 else 0
                    vals = [0xffff if v is None else min(65534, int(round(abs(v)))) for v in sv]
                c.phase(vals, e['rel'], direction=direction, valid=e['valid'])
                c.w8(ZAF_FLAG, e['byte'])
                k += 1
            if self.search is not None:                   # a search let through: the camera holds the lens and brings it to the focus
                s = self.search
                if f >= s[0]:
                    if s[1] is None:
                        to = self.focus_at(max(0, k - 1)); s[2] = self.p if to is None else max(FAR, min(NEAR, to))
                        s[1] = f + max(30, int(abs(s[2] - self.p) / 100 * FPS)); self.move = None
                        c.w32(LENS + 0x14, 2); c.w8(O + 0x85cb, 0)
                    left = s[1] - f
                    self.p += (s[2] - self.p) / max(1, left) if left > 1 else s[2] - self.p
                    c.call(L['wobbleStub'], O)
                    if left <= 0: c.w32(LENS + 0x14, 0); self.search = None
                    continue
            if f < sb_from:                               # the camera's opening search: focusing frames
                c.call(L['wobbleStub'], O)
                continue
            c.mu.reg_write(UC_ARM_REG_R5, O)
            if c.call(L['askStub'], PARENT, 2, 2, 0) and self.search is None:      # the camera's own decision wants a search in every frame
                self.lets.append(f); self.search = [f + 2, None, None]
            c.call(L['monitorStub'], O, 0, 0, 0)
            track.append((f, self.p))
            if self.trace: log.append((f, round(self.p, 1), self.moves[-1] if self.moves and self.moves[-1][0] == f else ''))
        c.call(L['stopStub'], O)
        head = read_quick.parse(c.written)[0] if c.written else None
        return dict(moves=self.moves, lets=self.lets, head=head, log=log, end=self.p, first=first, standby=sb_from, track=track)


def signed_x(e): return [None if v == 0xffff else (v if e['direction'] else -v) for v in e['values']]


def fidelity(data):
    """how well the ring's count makes the module's own count of reliable areas and median (the VQ records' frames)"""
    same = n = 0
    for f, e in data['frames']:
        if id(e) not in data['rels']: continue
        rel, nv, med = data['rels'][id(e)]
        mk, _ = reliabilities(dict(e, values=e['values']), {})
        vals = sorted(v for v, q in zip(e['values'], mk) if q <= 64 and v != 0xffff)
        n += 1; same += (len(vals) == nv and (not vals or vals[len(vals) // 2] == med))
    return same, n


def truth(E, share):
    """frame -> where the recorded readings put the focus (the median of the last five usable ones, each at its own lens sample)"""
    est = []; out = {}
    for e in E:
        sv = [v for v, q in zip(signed_x(e), e['rel']) if v is not None and q <= 64]
        if e['valid'] and len(sv) >= 3: est.append(e['rl'] - sorted(sv)[len(sv) // 2] * share)
        if est: out[e['frame']] = sorted(est[-5:])[len(est[-5:]) // 2]
    return out


def describe(r, data, share, E0=None):
    steps = [(m[0], round(m[0] / FPS, 2), (-m[1] if m[2] == 1 else m[1]), m[3]) for m in r['moves']]
    h = r['head']; v = (h or {}).get('v30') or {}
    t = (h or {}).get('ticks') or []
    g = (h or {}).get('gap') or {}
    d = dict(steps=steps, lets=[round(x / FPS, 2) for x in r['lets']], end=round(r['end'], 1), gap={k: g.get(k) for k in ('backs', 'lates', 'sporadics', 'sweeps', 'returns', 'deads')},
             tick_kinds={k: sum(1 for e in t if e['kind'] == i) for i, k in enumerate(read_quick.TICK_KINDS) if k != '-'}, v30=v, v31=(h or {}).get('v31'))
    d['reversals'] = sum(1 for x, y in zip(steps, steps[1:]) if (x[2] > 0) != (y[2] > 0)); d['travel'] = sum(abs(x[2]) for x in steps)
    if E0 is not None and r.get('track'):            # (version 31) the lens against where the recorded readings put the focus, from 1 s into the standby
        tr = truth(E0, share); fr = sorted(tr); errs = []; j = 0; cur = None
        for f, pos in r['track']:
            while j < len(fr) and fr[j] <= f: cur = tr[fr[j]]; j += 1
            if cur is not None and f >= (data['standby_from'] or 0) + 30: errs.append(abs(pos - cur))
        errs.sort()
        d['err'] = (round(sum(errs) / len(errs), 1), round(errs[int(len(errs) * .9)], 1)) if errs else (0, 0)
    return d


def run_one(image, data, empties, lens, share, trace=False):
    E = build_entries(data, empties, share)
    return describe(Replay(image, data, E, lens, share, trace).run(), data, share, build_entries(data, 'recorded', share))


def fmt_steps(st):
    return ' '.join(f"{t:.2f}s:{u:+d}" for _, t, u, _ in st) or '-'


def suite(before, after, bin_dir):
    """`before` and `after` (version 31: 30 and 31): the 4K AF-R clips three ways, the dead path, FHD 4AFD97 (the same steps at the same frames)"""
    i0, i1 = Path(before).read_bytes(), Path(after).read_bytes()
    bad = []
    def kinds(b):
        w = b.get('v31')
        return f"; by kind {w['kinds']}, scatter factor last {w['fac_last'] / 256:.2f} largest {w['fac_max'] / 256:.2f}" if w else ''
    for clip in ('1EF1CD', '048649'):
        data = load(bin_dir, clip); same, n = fidelity(data)
        cam = [(round(r['t_us'] / 1e6, 2), -r['step'] if r['total_direction'] else r['step']) for r in data['rows'] if r['phase_of_step'] == read_quick.STANDBY and r['marks'] & 128 and r['step']]
        print(f"== {clip} (latch {data['latch']:#04x}): {len(data['frames'])} ring entries, frames {data['frames'][0][0]} .. {data['frames'][-1][0]}, standby from frame {data['standby_from']}; "
              f"reliabilities made from the ring's count agree with the VQ record in {same} of {n} frames; on the camera (version 29): steps {cam}")
        for empties in ('recorded', '1in8', 'none'):
            for share in (0.39, 0.35, 0.43) if empties == 'recorded' else (0.39,):
                for img in (i0, i1):
                    b = run_one(img, data, empties, 'model', share); nm = '%-10s' % ('before' if img is i0 else 'after')
                    print(f"   empties {empties:8} world {share:.2f} {nm} steps {len(b['steps']):2} (reversals {b['reversals']}, travel {b['travel']}, error mean / p90 {b.get('err')}) [{fmt_steps(b['steps'])}] "
                          f"let through {len(b['lets'])} {b['lets'][:6]}, lens ends at {b['end']}; data taken for dead {b['gap']['deads']}; own rules for data gone {b['gap']}{kinds(b)}")
                    if img is i1 and empties != 'recorded' and not b['steps']: bad.append((clip, empties, 'no step'))
                    if img is i1 and empties != 'recorded' and b['lets']: bad.append((clip, empties, 'a search let through while results came'))
                    if img is i1 and b['gap']['deads']: print(f"     NOTE: the data taken for dead {b['gap']['deads']} times with live data ({clip}, {empties}, {share})")
        b = run_one(i1, data, 'dead', 'model', 0.39)
        print(f"   path dead after the opening search (only empty results): after: let through at {b['lets'][:4]} s (standby from {data['standby_from'] / FPS:.2f} s), steps {fmt_steps(b['steps'])}")
        if not b['lets'] or b['lets'][0] - data['standby_from'] / FPS > 1.2: bad.append((clip, 'dead', 'not let through after BLIND4K'))
    for clip in ('1EF1CD', '048649'):                     # version 32: every row without the repack must send version 30's steps (before = a frozen version 30)
        data = load(bin_dir, clip)
        for lv in (0x00, 0x01, 0x03, 0x0b):
            d2 = dict(data, latch=lv)
            for empties in ('recorded', '1in8'):
                a = run_one(i0, d2, empties, 'model', 0.39); b = run_one(i1, d2, empties, 'model', 0.39)
                same_steps = a['steps'] == b['steps'] and a['lets'] == b['lets'] and a['end'] == b['end']
                print(f"   {clip} as latch {lv:#04x} (not repacked), empties {empties}: before {len(a['steps'])} steps, after {len(b['steps'])}, the same at the same frames: {same_steps}")
                if not same_steps: bad.append((clip, hex(lv), empties, 'a row without the repack differs'))
    data = load(bin_dir, '4AFD97'); same, n = fidelity(data)
    cam = [(round(r['t_us'] / 1e6, 2), -r['step'] if r['total_direction'] else r['step']) for r in data['rows'] if r['phase_of_step'] == read_quick.STANDBY and r['marks'] & 128 and r['step']]
    print(f"== 4AFD97 (FHD, latch {data['latch']:#04x}): {len(data['frames'])} ring entries; reliabilities from the ring agree with the VQ record in {same} of {n} frames; on the camera (version 29): {len(cam)} steps")
    for share in (0.37, 0.30):
        a = run_one(i0, data, 'recorded', 'model', share); b = run_one(i1, data, 'recorded', 'model', share)
        same_steps = a['steps'] == b['steps'] and a['lets'] == b['lets'] and a['end'] == b['end']
        print(f"   world {share:.2f}: before {len(a['steps'])} steps, after {len(b['steps'])} steps, the same steps at the same frames: {same_steps}; let through {len(a['lets'])} / {len(b['lets'])}")
        print(f"     before replayed: {fmt_steps(a['steps'])}")
        print(f"     after replayed:  {fmt_steps(b['steps'])}")
        if not same_steps: bad.append(('4AFD97', share, 'FHD differs'))
    print(f"     on the camera (29):  {' '.join(f'{t:.2f}s:{u:+d}' for t, u in cam)}")
    print('PROBLEMS: ' + repr(bad) if bad else 'replay: FHD the same before and after; the steps on every 4K sequence the next probe should deliver, no search let through while results come')
    if bad: sys.exit(1)


def main():
    if len(sys.argv) > 1 and sys.argv[1] == '--suite':
        return suite(*sys.argv[2:5])
    ap = argparse.ArgumentParser(); ap.add_argument('rtos'); ap.add_argument('bin_dir'); ap.add_argument('clip')
    ap.add_argument('--empties', default='recorded', choices=('recorded', '1in8', 'none', 'dead')); ap.add_argument('--lens', default='model', choices=('model', 'ring'))
    ap.add_argument('--share', type=float, default=0.39); ap.add_argument('--trace', action='store_true')
    a = ap.parse_args()
    data = load(a.bin_dir, a.clip)
    E = build_entries(data, a.empties, a.share)
    r = Replay(Path(a.rtos).read_bytes(), data, E, a.lens, a.share, a.trace).run()
    d = describe(r, data, a.share)
    print(f"{a.clip}: steps {fmt_steps(d['steps'])}; let through at {d['lets']} s; lens ends at {d['end']}; ticks {d['tick_kinds']}; {d['v30']}; {d['v31']}")
    if a.trace:
        for line in r['log']: print('  ', line)
        if r['head']: [print('  ' + l) for l in read_quick.tick_lines(r['head'], True)]


if __name__ == '__main__':
    main()
