# SPDX-License-Identifier: GPL-2.0-only
"""Version 36, the take-over in a closed loop (test_quick's checks of rules E, F, G, H, K; scratch tests 6 .. 13): the module's real code (wobbling stub, monitor stub, decision stub, stop stub) in unicorn.
Camera (model): a search moves the lens 120 u/s toward the contrast peak (= the true focus), 30 units past it, back, ends (states 5, then 7);
it calls the module each frame with W+0xE4 = 1 (0 at its first frame), O+0x85D1 = 1 when the lens did not move that frame, W+0xC88 = 0; the
module's write (W+0xE5 = 4) ends it in the next frame.  Standby: the camera wants a search in every frame (decision stub); a search let through
or asked for (request) is the same model search.  Phase data: data(f, lens) -> (values, rels, direction) or None (no new result)."""
import sys, os, math, random, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import replay_quick as R
from cam import *
import read_quick

def sim(image, data, focus, p0, frames, fps=29.97, latch=0, untaken_first=False, stop_at=None, share=0.39, ignore_write=False):
    R.FPS = fps; os.environ['VAFQUICK_FPS'] = '59.96' if fps > 45 else '29.98'
    rp = R.Replay(image, dict(latch=latch), [dict(lens=p0)], 'model', share); c, L = rp.c, rp.L
    spf = 120.0 / fps; st = dict(first=untaken_first, ignored=0)
    def cmd(cc):
        amount, speed, d = cc.r32(cc.r(13)), cc.r32(cc.r(13) + 4), cc.r(3)
        if rp.move: return 1
        v = min(speed & 0x7fff, 2500) if speed & 0x8000 else min(speed, 120)
        rp.moves.append((rp.t, amount, d, v))
        if st['first']: st['first'] = False; st['ignored'] += 1; return 0          # (the lens does not take it)
        to = max(R.FAR, min(R.NEAR, rp.p + (amount if d == 0 else -amount)))
        rp.move = [rp.p, to, max(1, math.ceil(amount / v * fps)), 0]; return 0
    c.native(R.LENS_COMMAND, cmd)
    search = dict(on=True, phase=0, target=None, first=True, start=0)      # the opening search
    log = dict(searches=[(0, None, 'opening')], track=[], writes=[])
    def begin(f, why):
        search.update(on=True, phase=0, target=None, first=True, start=f); log['searches'].append((f, None, why)); c.w32(LENS + 0x14, 2); c.w8(O + 0x85cb, 0)
    def end(f, how):
        search['on'] = False; s = log['searches'][-1]; log['searches'][-1] = (s[0], f, s[2] + '/' + how); c.w32(LENS + 0x14, 0); c.w8(W + 0xe4, 0)
    c.w32(LENS + 0x14, 2); wrote = None
    for f in range(frames):
        rp.t = f
        if stop_at is not None and f == stop_at:
            c.call(L['stopStub'], O); log['stopped'] = read_quick.parse(c.written)[0] if c.written else None; c.written = None
            search.update(on=True, phase=0, target=None, first=True, start=f); log['searches'].append((f, None, 'opening of clip 2')); c.w32(LENS + 0x14, 2); wrote = None; log['writes'].append(('stop', f))
        prev = rp.p
        if rp.move and not search['on']:
            m = rp.move; m[3] += 1; rp.p = m[0] + (m[1] - m[0]) * min(m[3], m[2]) / m[2]
            if m[3] >= m[2]: rp.move = None
        if search['on']:
            rp.move = None
            if search['target'] is None:
                d = 1 if focus(f) >= rp.p else -1; search['target'] = focus(f) + 30 * d; search['dir'] = d
            tgt = search['target'] if search['phase'] == 0 else focus(f)
            step = max(-spf, min(spf, tgt - rp.p)); rp.p += step
            if search['phase'] == 0 and abs(tgt - rp.p) < 0.5: search['phase'] = 1
            e5 = 5 if search['phase'] == 0 else 7
        x = data(f, rp.p, search['on'])
        if x is not None: c.phase(x[0], x[1], direction=x[2], valid=1); c.w8(ZAF_FLAG, 1)
        if search['on']:
            c.w8(W + 0xe4, 0 if search['first'] else 1); search['first'] = False; c.w8(W + 0xe5, e5); c.w8(O + 0x85d1, 1 if rp.p == prev else 0); c.w8(W + 0xc88, 0); c.w8(O + 0x85d4, 0)
            c.call(L['wobbleStub'], O)
            if c.r8(W + 0xe5) == 4 and wrote is None: wrote = f; log['writes'].append((f, round(rp.p, 1)))
            elif wrote is not None and f > wrote and not ignore_write: end(f, 'module'); wrote = None
            elif search['phase'] == 1 and abs(focus(f) - rp.p) < 0.5: end(f, 'camera')
            log['track'].append((f, rp.p)); continue
        c.mu.reg_write(UC_ARM_REG_R5, O)
        n_ask = len(rp.asked)
        r = c.call(L['askStub'], R.PARENT, 2, 2, 0); c.w8(O + 0x85cb, r)        # (the decision keeps the request's answer in O + 0x85CB, as at 0x5361513C)
        c.call(L['monitorStub'], O, 0, 0, 0)
        pending = 'let through' if r else 'asked' if len(rp.asked) > n_ask else None
        log['track'].append((f, rp.p))
        if pending: begin(f + 1, pending)                                         # (the search begins in the next frame)
    c.call(L['stopStub'], O)
    log['head'] = read_quick.parse(c.written)[0] if c.written else None; log['written'] = c.written
    log['ignored'] = st['ignored']; log['moves'] = rp.moves
    return log


def live(share, sd=0.0, every=1, seed=1, areas=5, lag=2, four_k=True):
    rng = random.Random(seed); hist = []
    def f(fr, p, focus):
        hist.append(p)
        if fr % every: return None
        seen = hist[max(0, len(hist) - 1 - lag)]; v = (focus - seen) / share + rng.gauss(0, sd)
        vals = [min(65534, max(0, int(abs(v) * (1 + rng.uniform(-0.03, 0.03))))) for _ in range(5)]
        return vals, [20] * areas + [200] * (5 - areas), 1 if v < 0 else 0      # (far: the focus below the lens, lens units down)
    return f

def summary(log, focus_f, fps, tol):
    h = log['head'] or {}; v = h.get('v36') or {}
    tr = log['track']; off = [(f, abs(p - focus_f(f))) for f, p in tr]
    run = best = 0
    for f, e in off:
        run = run + 1 if e > tol else 0; best = max(best, run)
    after3 = [e for f, e in off if f >= 3 * fps]
    return dict(writes=v.get('writes_total'), write_at=[(round(f / fps, 2), p) for f, p in log['writes']], searches=[(round(a / fps, 2), None if b is None else round(b / fps, 2), w) for a, b, w in log['searches']],
                debt=round(v['debt_tick'] / fps, 2) if v.get('debt_tick') else None, fallback=v.get('fallback_tick'), asks=v.get('asks'), focus=round(v['focus_tick'] / fps, 2) if v.get('focus_tick') else None,
                steps=len([m for m in (log.get('moves') or [])]), longest_off_s=round(best / fps, 2), share_off_after3=round(sum(1 for e in after3 if e > tol) / max(1, len(after3)), 3),
                end_err=round(off[-1][1], 1), deads=(h.get('gap') or {}).get('deads'), softs=(h.get('v34') or {}).get('softs'), direct_dead=h.get('direct_dead'), lets=h.get('lets'))
