# SPDX-License-Identifier: GPL-2.0-only
"""Read the movie AF module's files (C:\\VQxxxxxx.BIN, written by vafquick.c when a recording stops).

usage: read_quick.py FILE_OR_DIR... [--csv OUT_DIR] [--rows] [--ticks]   (--ticks: version 30, every frame of the tick log)"""
import argparse, csv, struct, sys
from pathlib import Path

MAGIC = 0x51414656
HEADER = {4: '<8I 2I 6H 7I 4B', 5: '<8I 2I 6H 7I 4B 2H', 6: '<8I 2I 6H 7I 4B 2H', 7: '<8I 2I 6H 7I 4B 2H 2I', 8: '<8I 2I 6H 7I 4B 2H 2I 4I', 9: '<8I 2I 6H 7I 4B 2H 2I 4I', 10: '<8I 2I 6H 7I 4B 2H 2I 4I', 11: '<8I 2I 6H 7I 4B 2H 2I 4I'}
PROBES, PROBE_FRAMES = 12, 16
ZFRAME = ' h H 2B h 2B 5h 5H 5B B'        # 23 values: moved, median, flags, age, d14, dirs, quality, mid x 5, val x 5, rel x 5, pad
HEADER[12] = HEADER[11] + ' I' + (' I 2H 4B' + ZFRAME * (PROBE_FRAMES + 1)) * PROBES
HEADER[13] = HEADER[12]
HEADER[14] = HEADER[13]          # (the byte after the ordinary motor setting, 0 before, now counts the times the camera's wish to search was let through for want of phase data)
HEADER[15] = HEADER[14]          # (the same layout, the byte after the ordinary motor setting the 4K latch's again as in 13; the waits are in seconds: at a frame rate below 60 they are fewer frames, see vafquick.c rate_q8)
HEADER[16] = HEADER[15]          # (the same layout; version 16 never lets the camera's own search through while the phase pipeline runs)
HEADER[17] = HEADER[16]          # (the same layout; version 17: every step at the fast speed, the whole way, a 4K live view left to the camera)
EVENTS = 96
HEADER[18] = HEADER[17] + ' I' + ' I I 4B 4B 2H' * EVENTS   # version 18: the probe's event ring (who asks for a new search, and what the module said)
HEADER[19] = HEADER[18]          # (the same layout; version 19: the way back at full speed when the phase data is gone far from the background, standby marks 2)
HEADER[20] = HEADER[19]          # (the same layout; version 20: the 4K phase trial driven with its own shares, dead 4K data left to the camera, the lens given back in every mode)
HEADER[21] = HEADER[20] + ' 11I i'   # version 21: the rules for phase data gone (backs, lates, sporadics, sweeps, returns, deads, dead_backs, k4, dead, back_mult, home_tick, home)
HEADER[22] = HEADER[21] + ' I'      # version 22: results not believed (the focus beyond an end of the travel)
REQS = 32
HEADER[23] = HEADER[22] + ' 4I' + ' 3I 4B' * REQS   # version 23: decisions let through / refused, the last, requests; the first REQS requests (frame, lr, raw timer, r1, r2, state, + 0x85CB)
HEADER[24] = HEADER[23]          # (the same layout; version 24: the 4K trial's ZAF flag wired to the 4K probe's byte, no "record only")
HEADER[26] = HEADER[24] + ' I'    # version 26: the phase line read (+ 1)
HEADER[27] = HEADER[26] + ' I'    # version 27: AF-C results whose own direction (+ 0x11) was not the blocks'
HEADER[28] = HEADER[27]          # (the same layout; version 28: an AF-C tie in focus counts as in focus)
HEADER[29] = HEADER[27]          # (the same layout; version 29: the two words after the requests are the block count's least and most in the recording; AF-C gone)
HEADER[25] = HEADER[24]          # (the same layout; version 25: results count again 0.13 s and 2 frames after the ZAF flag turns new)
HEADER[30] = HEADER[29] + ' 10I'  # version 30: empties, fulls, byte_miss, byte_extra, blind_lets, dead_lets, blind_periods, blind_ticks, tlog_n, share_r4k; the tick log after them
TLOG = 1024                       # version 30: entries of the tick log (u16 bits, s16 value), one a frame of the recording
HEADER[31] = HEADER[30]           # (the same layout up to the tick log; version 31: after it R4_TAIL)
R4_STEPLOG = 64
R4_TAIL = '<8I 3I' + ' I H 2B' * R4_STEPLOG   # version 31, after the tick log: steps of the repacked rows by kind, the scatter factor (Q8) last / largest, steps; the first 64 of them (frame, factor, kind | way << 7, units)
R4_KINDS = ('-', 'A (2 in a row, large)', 'B (the mean of the newest 4 .. 8)', 'T (tracking)', 'L (the ladder of means, version 32)', 'rest trim', 'other', 'guard raised (header count only)')
HEADER[32] = HEADER[30]           # (version 32: as 31, and after the step list a byte a frame, R4_WHY / the way's source / the factor)
HEADER[33] = HEADER[30]           # (version 33: as 32)
HEADER[34] = HEADER[30]           # (version 34: as 33, and after the per-frame bytes R4_DEAD)
HEADER[35] = HEADER[30]           # (version 35: as 34)
HEADER[36] = HEADER[30]           # (version 36: as 35, and after R4_DEAD the take-over's block V36, in every row)
TW_LOG, TW_SRCH = 2, 8
V36 = '<I' + ' I 2h 4h 4h 4B' * TW_LOG + ' 5I' + ' 2I 8B' * TW_SRCH   # version 36: end-writes; per write (frame, lens, middle target, 4 values nearer +, 4 targets, W+0xE5, class, step calls to the end, O+0x85D1); fallback / debt / first in-focus rest frames, debt requests, searches; per search (start, end, class, how it ended, O+0x85D7, +0x85DC, +0x1104D, P+0x78, W+0xE4 / +0xE5 last)
TW_CLASS = ('not let through by the module', 'opening', 'let through: one or two areas (the camera\'s own since TW_ONCE 0)', 'let through: dead path (blind; the camera\'s own)', 'let through: dead data', 'left alone (debt / no place in focus yet)', 'let through: other')
TW_HOW = ('the camera', "the module's end-write", 'not ended 8 calls after the write (fallback)')
R4_DEAD = '<I i 2H 2I'             # version 34: the last dead-data verdict's frame and dead value (nearer +), soft verdicts, probes back, the first soft one's frame, searches let through for want of three areas
R4_WHY = ('-', 'history short', 'below', 'moving', 'here_still', 'search frame', 'aged out', 'held (34: a soft verdict; with the blind bit: dead data)')
R4_DSRC = ('+0x11', 'bits', 'bits against +0x11', 'tie: the most reliable area')
R4_SHORT = ('-', 'A', 'B', 'T', 'L', 'rest', 'other', 'guard')
TICK_KINDS = ('-', 'usable', '1-2 areas', 'none reliable', 'empty (not used)', 'no news', 'while moving', 'byte old')
TICK_GATES = ('sent', 'search', 'off', 'distrust', 'blocked', 'settling', 'wait', 'no row', 'not newest', 'one result', 'lock', 'below', 'far hold', 'small', 'refused', 'other')
TICK_DECISIONS = ('', 'let through (no data)', 'refused', 'let through')
GAP = ('backs', 'lates', 'sporadics', 'sweeps', 'returns', 'deads', 'dead_backs', 'k4', 'dead', 'back_mult', 'home_tick', 'home', 'junk')
GAP_MARKS = ((1, 'back'), (2, 'back without evidence'), (4, 'by one or two areas'), (8, 'sweep step'), (16, 'back from a sweep'), (32, '4K dead'), (64, 'back from dead data'))
# version 21, standby records: forced = those marks of this frame + 128 while 4K data is taken for dead
# version 33: in the repacked rows a record's total_direction / total_valid are the module's own (line 6's areas), not the camera's + 0x11 / + 0x10
# (those are in the 4K probe's ring).
# version 33: v31.cam0 (header r4_kinds[0]) counts the NEW results with + 0x10 at 0 while an area was usable, also those not used because the
# lens was moving; with + 0x10 = 0 the camera's + 0x11 is 0, so way source 2 ('bits against +0x11') is over-counted there (a far majority reads as against).
# version 31, standby records of the repacked rows (4K AF-R / AF-6): steps_in_climb = the kind of the step sent in that frame (R4_KINDS; 0 none) | the scatter factor (Q8) << 4
RECORD = '<I I i i i 2h 4H 5H 2H H 2H h 5B 4B 4B 3B 4B 4B 2B'
FIELDS = (['t_us', 'frame', 'lens', 'lens_real', 'count', 'own_count', 'count_before', 'base', 'step', 'cap', 'wanted'] + [f'val{i}' for i in range(5)]
          + ['median', 'median_used', 'steps_in_climb', 'lens_speed', 'last_amount', 'moved'] + [f'rel{i}' for i in range(5)]
          + ['phase_of_step', 'verdict', 'direction', 'result', 'total_direction', 'total_valid', 'running', 'reliable', 'stock_verdict', 'forced', 'run',
             'motor', 'quiet', 'ready', 'returning', 'settle', 'distrust', 'campaign', 'reverse_block', 'age', 'marks'])
RECORD23 = RECORD + ' 2B H'          # version 23: + the 4K probe's byte, extra (1 ZAF input new, 2 a value of 600 and more from four areas, 4 half pressed: not found yet), spare
FIELDS23 = FIELDS + ['zaf', 'extra', 'spare']
STANDBY = 0xee      # phase_of_step of a standby record; there: count = frames of this standby, verdict / direction / result = object + 0x85CA,
                    # the monitor's "scene changed" flag, object + 0x85CB; motor / quiet / ready / returning = object + 0x10CA6, + 0x10BA8, + 0x85CC, + 0x85E5
# Version 6: run = strong results in a row (5: agreeing results of 180 and more), median_used = what that row says is left (5: the median less the
# lens's movement in 18 frames), moved = the lens's movement since 8 frames before the result standing appeared (5: in 18 frames), steps_in_climb before
# the step (5: after), settle = frames until results count again, 255 while a fast step is under way (5: frames left of 18), age = frames the result
# standing has stood (5: module + 0xE7); marks: 1 fast step sent, 2 trust check started, 4 trust lost, 8 this step named for the fast speed,
# 16 fast step put off (first step of a climb), 32 new search asked for, 64 asked and refused.
# Version 7, standby records: step = lens units sent straight from standby (marks 128), wanted = the share of the value a step takes x 256, cap = searches of
# the camera refused since the last record (marks 16), own_count = follow row, count_before = areas reading "in focus", moved = lens units x 256 a value unit
# was worth in the last step, median_used = the value the step was sized by, settle as in focusing records; marks 4 = trust lost.
# Version 8, standby records: lens = who holds the lens (lens + 0x14; 2 = the movie AF) + 256 x "taken by the module for a step" + 512 x "no step straight
# in this recording any more" + 1024 x "nothing refused any more" + 2048 x "no step straight for a while"; marks 1 = the step sent was not taken by
# the lens (its position unchanged three frames later), 32 = the module asked for a search, 64 = it could not.  Header: taken / untaken = steps
# straight that moved the lens / did not move it at all.
f32 = lambda bits: struct.unpack('<f', struct.pack('<I', bits))[0]


def parse(data):
    magic, version = struct.unpack_from('<2I', data, 0)
    if magic != MAGIC: raise ValueError('not a movie AF file')
    if version not in HEADER: raise ValueError(f'version {version}')
    h = struct.unpack_from(HEADER[version], data, 0)
    rec, fields = (RECORD23, FIELDS23) if version >= 23 else (RECORD, FIELDS)
    if h[2] != struct.calcsize(rec): raise ValueError(f'record size {h[2]}')
    head = dict(version=h[1], records=h[3], dropped=h[4], files=h[5], stops=h[7], header_bytes=h[8], frame_rate=f32(h[9]), lens_speed=list(h[10:15]), lens_unit=h[15],
                aperture=f32(h[16]), flags=h[17], frames=h[18], forced=h[19], reversals=h[20], sized=h[21], distrusts=h[22], lens_index=h[23], lens_quiet=h[24], motor_ordinary=h[25],
                restarts=h[28] if version >= 5 else 0, servos=h[29] if version >= 7 else 0, vetoes=h[30] if version >= 7 else 0,
                taken=h[31] if version >= 8 else 0, untaken=h[32] if version >= 8 else 0, direct_dead=h[33] if version >= 8 else 0, veto_off=h[34] if version >= 8 else 0,
                blind_lets=h[26] if version == 14 else None)       # (version 15: that byte is the 4K latch's, + 0x53)
    head['probes'] = []
    if version >= 12:              # the first large steps of the recording, frame by frame, with what else the phase block says
        def zframe(q):
            return dict(moved=q[0], median=q[1], direction=q[2] & 1, areas=(q[2] >> 1) & 7, valid=bool(q[2] & 16), new=bool(q[2] & 32), age=q[3], d14=q[4], dirs=q[5], quality=q[6],
                        mid=list(q[7:12]), val=list(q[12:17]), rel=list(q[17:22]))
        k = 36
        for i in range(PROBES):
            q = h[k:k + 7 + 23 * (PROBE_FRAMES + 1)]; k += 7 + 23 * (PROBE_FRAMES + 1)
            if i < h[35]: head['probes'].append(dict(tick=q[0], units=q[1], by=q[2], direction=q[3], pre=zframe(q[7:30]), frames=[zframe(q[30 + 23 * j:53 + 23 * j]) for j in range(PROBE_FRAMES)]))
    head['events'] = []
    if version >= 18:
        k = 36 + PROBES * (7 + 23 * (PROBE_FRAMES + 1)); n = h[k]; k += 1
        evs = [h[k + 12 * i:k + 12 * i + 12] for i in range(EVENTS)]
        order = range(n - EVENTS, n) if n > EVENTS else range(n)
        for i in order:
            q = evs[i % EVENTS]
            head['events'].append(dict(tick=q[0], lr=q[1], kind=q[2], r1=q[3], r2=q[4], state=q[5], o85c9=q[6], o85ca=q[7], o85cb=q[8], o85cc=q[9], o650c=q[10], o85d6=q[11]))
        head['events_total'] = n
        if version >= 21: head['gap'] = dict(zip(GAP[:12 if version == 21 else 13], h[k + 12 * EVENTS:k + 12 * EVENTS + (12 if version == 21 else 13)]))
        if version >= 23:
            q = k + 12 * EVENTS + 13; head['lets'], head['refused'], head['last_decision'], head['reqs'] = h[q:q + 4]; q += 4
            head['requests'] = [dict(tick=h[q + 7 * i], lr=h[q + 7 * i + 1], timer=h[q + 7 * i + 2], r1=h[q + 7 * i + 3], r2=h[q + 7 * i + 4], state=h[q + 7 * i + 5], o85cb=h[q + 7 * i + 6])
                                for i in range(min(REQS, head['reqs']))]
            if 26 <= version <= 28: head['line'] = h[q + 7 * REQS]
            if 27 <= version <= 28: head['dir_mismatch'] = h[q + 7 * REQS + 1]
            if version >= 29: head['blocks_min'], head['blocks_max'] = h[q + 7 * REQS], h[q + 7 * REQS + 2 - 1]
            if version >= 30:
                q2 = q + 7 * REQS + 2
                head['v30'] = dict(zip(('empties', 'fulls', 'byte_miss', 'byte_extra', 'blind_lets', 'dead_lets', 'blind_periods', 'blind_ticks', 'tlog_n', 'share_r4k'), h[q2:q2 + 10]))
                at = struct.calcsize(HEADER[version])
                n = min(head['v30']['tlog_n'], TLOG)
                head['ticks'] = [ticks_entry(i, *struct.unpack_from('<Hh', data, at + 4 * i)) for i in range(n)]
                if version >= 31 and head.get('gap', {}).get('k4', 0) & 8:     # (the repacked rows' part only for a recording in those rows: version 32 left an earlier one's bytes)
                    q3 = struct.unpack_from(R4_TAIL, data, at + 4 * TLOG)
                    head['v31'] = dict(cam0=q3[0] if version >= 33 else None, kinds=dict(zip(R4_SHORT[1:8], q3[1:8])), fac_last=q3[8], fac_max=q3[9], steps=q3[10],
                                       step_list=[dict(tick=q3[11 + 4 * i], fac=q3[12 + 4 * i], kind=q3[13 + 4 * i] & 7, k=2 * (q3[13 + 4 * i] >> 3 & 15) if version >= 32 else 0, way='far' if q3[13 + 4 * i] & 128 else 'near', units=q3[14 + 4 * i])
                                                  for i in range(min(q3[10], R4_STEPLOG))])
                    if version >= 32:                           # (version 32: per frame, why no step, the way's source, the factor)
                        tb = data[at + 4 * TLOG + struct.calcsize(R4_TAIL):at + 4 * TLOG + struct.calcsize(R4_TAIL) + TLOG]
                        for i, e in enumerate(head['ticks']): e.update(why=tb[i] & 7, dsrc=tb[i] >> 3 & 3, fac=1 + (tb[i] >> 5) / 3.5)
                    if version >= 34:                           # (version 34: the dead-data verdicts)
                        q4 = struct.unpack_from(R4_DEAD, data, at + 4 * TLOG + struct.calcsize(R4_TAIL) + TLOG)
                        head['v34'] = dict(dead_tick=q4[0], dead_value=q4[1], softs=q4[2], probes=q4[3], soft_tick=q4[4], few_lets=q4[5])
                    for e in head['v31']['step_list']:          # (the step's kind in the tick log's entry of its frame)
                        if 0 < e['tick'] <= len(head['ticks']): head['ticks'][e['tick'] - 1]['rule'] = R4_SHORT[e['kind']]
                if version >= 36:                               # (version 36: the take-over, every row)
                    q5 = struct.unpack_from(V36, data, at + 4 * TLOG + struct.calcsize(R4_TAIL) + TLOG + struct.calcsize(R4_DEAD)); k5 = 1
                    writes = []
                    for i in range(TW_LOG):
                        w = q5[k5:k5 + 15]; k5 += 15
                        if i < q5[0]: writes.append(dict(tick=w[0], lens=w[1], target=w[2], values=list(w[3:7]), targets=list(w[7:11]), e5=w[11], cls=w[12], calls=w[13], ready=w[14]))
                    fb, debt, focus, asks, ns = q5[k5:k5 + 5]; k5 += 5
                    srch = []
                    for i in range(TW_SRCH):
                        e = q5[k5:k5 + 10]; k5 += 10
                        if i < ns: srch.append(dict(start=e[0], end=e[1], cls=e[2], how=e[3], o85d7=e[4], o85dc=e[5], o1104d=e[6], p78=e[7], e4=e[8], e5=e[9]))
                    head['v36'] = dict(writes_total=q5[0], writes=writes, fallback_tick=fb, debt_tick=debt, focus_tick=focus, asks=asks, searches_total=ns, searches=srch)
    rows = [dict(zip(fields, struct.unpack_from(rec, data, h[8] + i * h[2]))) for i in range(h[3])]
    return head, rows


def take_lines(head):
    """version 36: the take-over, one clip: the opening search, the end-writes, the first rest in focus, steps at rest, fallback and debt"""
    v = head.get('v36')
    if not v: return []
    fps = head['frame_rate'] or 29.97; s = lambda tick: (tick - 1) / fps if tick else None
    out = []
    o = v['searches'][0] if v['searches'] else None
    if o: out.append(f"TAKE-OVER (version 36): opening search {((o['end'] or 0) - o['start']) / fps if o['end'] else float('nan'):.2f} s (frames {o['start']} .. {o['end'] or 'clip end'}), ended by {TW_HOW[o['how']] if o['how'] < 3 else o['how']}"
                      + ('' if o['end'] else ' (not ended in the clip)'))
    if v['writes_total']:
        for w in v['writes']:
            out.append(f"  end-write at {s(w['tick']):.2f} s (frame {w['tick']}) in the {TW_CLASS[w['cls']] if w['cls'] < 7 else w['cls']} search: state {w['e5']}, lens ready {w['ready']}, lens {w['lens']}, target {w['target']} "
                       f"(values {w['values']}, targets {w['targets']}), the search ended {'after %d step calls' % w['calls'] if w['calls'] != 255 else 'not (yet)'}")
        if v['writes_total'] > len(v['writes']): out.append(f"  ... {v['writes_total']} end-writes in all")
    else: out.append('  no end-write in this clip: every search the camera\'s own')
    out.append(f"  first rest in focus (lens at rest, the data in focus): " + (f"{s(v['focus_tick']):.2f} s after the clip's start" if v['focus_tick'] else 'never'))
    t = head.get('ticks') or []
    if v['focus_tick'] and t:
        sb = [e for e in t if e['tick'] > v['focus_tick'] and not e['search']]
        n = sum(1 for e in sb if e['gate'] == 0)
        if sb: out.append(f"  steps at rest after it: {n} in {len(sb) / fps:.1f} s of standby, {10 * n * fps / len(sb):.2f} per 10 s (the tick log's first {len(t)} frames)")
    if v['fallback_tick']: out.append(f"  FALLBACK at {s(v['fallback_tick']):.2f} s: a search not ended 8 step calls after the write; no more end-writes in this clip")
    if v['debt_tick']: out.append(f"  DEBT at {s(v['debt_tick']):.2f} s: no rest in focus 2 s after the write with no step for 1 s (6 s at most), or the lens took no step; a camera search asked for {v['asks']} times and let through, left alone; no more end-writes")
    for i, e in enumerate(v['searches']):
        out.append(f"  search {i + 1}: {s(e['start']):.2f} .. " + (f"{s(e['end']):.2f} s ({(e['end'] - e['start']) / fps:.2f} s)" if e['end'] else 'clip end') + f", {TW_CLASS[e['cls']] if e['cls'] < 7 else e['cls']}, ended by {TW_HOW[e['how']] if e['how'] < 3 else e['how']}; "
                   f"at its end O+0x85D7 {e['o85d7']} O+0x85DC {e['o85dc']} O+0x1104D {e['o1104d']} P+0x78 {e['p78']}; W+0xE4/E5 last {e['e4']}/{e['e5']}")
    if v['searches_total'] > len(v['searches']): out.append(f"  ... {v['searches_total']} searches in all")
    return out


def ticks_entry(i, bits, value):
    """version 30, one frame of the tick log (vafquick.c TK_*, TG_*)"""
    return dict(tick=i + 1, kind=bits & 7, byte=bits >> 3 & 1, gate=bits >> 4 & 15, blind=bits >> 8 & 1, decision=bits >> 9 & 3, search=bits >> 11 & 1, areas=bits >> 12 & 7,
                moving=bits >> 15 & 1, value=value)


def tick_lines(head, full=False):
    """version 30: what came in each frame, why no step went out, the camera's decisions, the frames without usable data (4K trial)"""
    t = head.get('ticks') or []
    if not t: return []
    v = head['v30']; out = []
    kinds = {k: sum(1 for e in t if e['kind'] == i) for i, k in enumerate(TICK_KINDS)}
    sb = [e for e in t if not e['search']]
    gates = {g: sum(1 for e in sb if e['gate'] == i) for i, g in enumerate(TICK_GATES)}
    out.append(f"TICKS (version 30): {len(t)} frames logged ({sum(1 for e in t if e['search'])} focusing); new results: " + ', '.join(f'{k} {n}' for k, n in kinds.items() if n and k != '-'))
    out.append('  standby frames by why no step went out: ' + ', '.join(f'{g} {n}' for g, n in gates.items() if n))
    out.append(f"  4K trial: results empty {v['empties']}, not empty {v['fulls']}; the probe's byte one frame earlier said old for {v['byte_miss']} that were not empty, new for {v['byte_extra']} empty ones; "
               f"path dead (BLIND4K: no result that is not empty) or data dead: {v['blind_periods']} periods, {v['blind_ticks']} frames; the camera's search let through with the path dead {v['blind_lets']}, for dead data {v['dead_lets']}; "
               f"share of the repacked rows {v['share_r4k'] / 256:.3f}")
    dec = [(e['tick'], TICK_DECISIONS[e['decision']]) for e in t if e['decision'] in (1, 3)]
    if dec: out.append(f"  searches let through at frames {dec[:20]}")
    runs, cur = [], None                                    # stretches without usable data
    for e in t:
        if e['blind'] and cur is None: cur = e['tick']
        if not e['blind'] and cur is not None: runs.append((cur, e['tick'] - 1)); cur = None
    if cur is not None: runs.append((cur, t[-1]['tick']))
    if runs: out.append(f"  frames without usable data: {runs[:20]}")
    if 'v31' in head:
        w = head['v31']
        out.append(f"  repacked rows (version 31): steps {w['steps']}, by kind " + ', '.join(f'{k} {n}' for k, n in w['kinds'].items()) + f"; scatter factor last {w['fac_last'] / 256:.2f}, largest {w['fac_max'] / 256:.2f}")
        if w['step_list']: out.append('  steps (frame kind[k] way units factor): ' + ' '.join(f"{e['tick']}:{R4_SHORT[e['kind']]}{e['k'] or ''}:{e['way'][0]}{e['units']}:x{e['fac'] / 256:.2f}" for e in w['step_list'][:64]))
        if t and 'why' in t[0]:
            out.append('  repacked rows (version 32), new usable results without a step by why: ' + ', '.join(f'{R4_WHY[i]} {n}' for i in range(1, 8) for n in [sum(1 for e in t if e['why'] == i)] if n)
                       + '; the way from the areas\' bits against + 0x11 in ' + str(sum(1 for e in t if e['dsrc'] == 2)) + ' frames, as + 0x11 in ' + str(sum(1 for e in t if e['dsrc'] == 1))
                       + (f", a tie of the bits (the most reliable area's) in {sum(1 for e in t if e['dsrc'] == 3)}; new results with the camera's + 0x10 at 0 (an area usable): {w['cam0']}" if w.get('cam0') is not None else ''))
        if 'v34' in head:                               # (version 34: the dead-data verdicts; a probe back is not counted as a way back from dead data)
            v = head['v34']
            out.append(f"  repacked rows (version 34): soft dead-data verdicts {v['softs']} (the first at frame {v['soft_tick']}), probes back {v['probes']}, "
                       + (f"data taken for dead last at frame {v['dead_tick']} (dead value {v['dead_value']}, nearer +)" if v['dead_tick'] else 'never taken for dead')
                       + f"; searches let through for want of three areas {v['few_lets']}; results held (why 7): "
                       + f"{sum(1 for e in t if e.get('why') == 7 and not e['blind'])} by a soft verdict, {sum(1 for e in t if e.get('why') == 7 and e['blind'])} while dead")
    if full:
        for e in t:
            out.append(f"    {e['tick']:5} {'S' if e['search'] else ' '} {TICK_KINDS[e['kind']]:16} byte {e['byte']} areas {e['areas']} value {e['value']:6} {'moving ' if e['moving'] else '       '}{'blind ' if e['blind'] else '      '}"
                       f"{'' if e['search'] else TICK_GATES[e['gate']]:11} {TICK_DECISIONS[e['decision']]}" + (f"  step: {e['rule']}" if e.get('rule') else '') + (f"  r4: {R4_WHY[e['why']]} way {R4_DSRC[e['dsrc']]} x{e['fac']:.2f}" if 'why' in e else ''))
    return out


def event_lines(head):
    """version 18: the probe's events as a time line (frames of the recording): kind 0 = the request for a new search was called (by lr, with
    r1 / r2), 1 / 2 = the camera's decision asked the module and was let through / refused; state = the wobbling module + 0xE5, then
    object + 0x85C9 .. 0x85CC, + 0x650C, + 0x85D6"""
    out = []
    for e in head.get('events', []):
        what = f"request from 0x{e['lr']:08x} ({e['r1']}, {e['r2']})" if e['kind'] == 0 else ('decision: let through' if e['kind'] == 1 else 'decision: refused')
        out.append(f"  frame {e['tick']:6}: {what:34} state {e['state']:3}  85c9..cc {e['o85c9']} {e['o85ca']} {e['o85cb']} {e['o85cc']}  650c {e['o650c']}  85d6 {e['o85d6']}")
    return out


def probe_lines(head, full=False):
    """one line per step followed frame by frame: when the lens stopped, and the results that appeared after the step was sent;
    full: every frame, with the factory's own targets (middle per area, signed, from the block's lens position) and the block's lens position less the lens's own"""
    out = []
    for q in head['probes']:
        fr = q['frames']; stop = next((j + 1 for j in range(len(fr) - 1) if fr[j]['moved'] and fr[j]['moved'] == fr[j + 1]['moved']), None)
        res = ' '.join(f"+{j + 1}:{'F' if f['direction'] else 'N'}{f['median']}/{f['areas']}" for j, f in enumerate(fr) if f['new'])
        out.append(f"  step {q['units']:3} {'far ' if q['direction'] else 'near'} by {q['by']:3} at frame {q['tick']}: lens stopped at +{stop} ({fr[-1]['moved']} units); new results at {res}")
        if full:
            for name, f in [('+0', q['pre'])] + [(f'+{j + 1}', f) for j, f in enumerate(fr)]:
                out.append(f"      {name:>3} moved {f['moved']:4} {'new' if f['new'] else '   '} {'F' if f['direction'] else 'N'}{f['median']:4}/{f['areas']} age {f['age']:2} | block position - lens {f['d14']:5} | dirs {f['dirs']:05b} good {f['quality']:05b} | factory middle {f['mid']} | values {f['val']} rel {f['rel']}")
    return out


def moves(rows):
    """stretches in which the lens's own position changes: (start s, seconds, units, units/s, speed and motor setting the lens control stored)"""
    rows = [r for r in rows if r['phase_of_step'] != STANDBY]
    out, i = [], 0
    while i + 1 < len(rows):
        if rows[i + 1]['lens_real'] == rows[i]['lens_real']: i += 1; continue
        j = i
        while j + 1 < len(rows) and rows[j + 1]['lens_real'] != rows[j]['lens_real'] and (rows[j + 1]['lens_real'] - rows[j]['lens_real']) * (rows[i + 1]['lens_real'] - rows[i]['lens_real']) > 0: j += 1
        dt = (rows[j]['t_us'] - rows[i]['t_us']) / 1e6; units = abs(rows[j]['lens_real'] - rows[i]['lens_real'])
        if dt > 0: out.append((rows[i]['t_us'] / 1e6, dt, units, units / dt, rows[j]['lens_speed'], rows[j]['motor']))
        i = j + 1
    return out


def direct(head, rows):
    """The three plain numbers (2026-11-28): how long the camera's own search at the start of the recording took; how fast the
    module's own steps straight from standby went (the frames followed one by one after the first large ones, head['probes']); and
    how many steps a change of focus took (steps straight within 1 s of each other)."""
    out = []
    first = []
    for r in rows:
        if r['phase_of_step'] == STANDBY: break
        first.append(r)
    if first: out.append(f"OPENING SEARCH (the camera's own, at 120 units/s): {first[-1]['t_us'] / 1e6:.2f} s, {len(first)} focusing records")
    speeds, stood = [], []
    for p in head.get('probes', []):
        mv = [z['moved'] for z in p['frames']]
        stop = next((i + 1 for i in range(1, len(mv)) if mv[i] == mv[i - 1] and mv[i] > 0), None)
        if stop: stood.append(stop); speeds.append(p['units'] * head['frame_rate'] / stop)
    if speeds:
        speeds.sort(); stood.sort()
        out.append(f"MODULE'S STEPS STRAIGHT (standby, frame by frame after {len(speeds)} large ones): stood after {stood[len(stood) // 2]} frames (median), {speeds[len(speeds) // 2]:.0f} units/s (median)")
    t = [r['t_us'] / 1e6 for r in rows if r['phase_of_step'] == STANDBY and r['marks'] & 128 and r['step']]
    if t:
        eps, n = [], 1
        for a, b in zip(t, t[1:]):
            if b - a <= 1.0: n += 1
            else: eps.append(n); n = 1
        eps.append(n); eps.sort()
        out.append(f"STEPS PER CHANGE OF FOCUS (steps straight within 1 s of each other): median {eps[len(eps) // 2]}, most {eps[-1]}, over {len(eps)} changes")
    return out


def first_fast(cur):
    """seconds from the first record of a search to its first fast step (None: none)"""
    return next(((r['t_us'] - cur[0]['t_us']) / 1e6 for r in cur if r['marks'] & 1), None)


def searches(rows):
    """one line per search: from the first focusing record after a standby (or a pause) to the last before the next"""
    out, cur = [], []
    def close():
        if len(cur) >= 4:
            p0, p1 = cur[0]['lens_real'], cur[-1]['lens_real']; d = 1 if p1 >= p0 else -1
            fast = [(r['step'], r['lens_speed'] if r['lens_speed'] > 120 else 0) for r in cur if r['marks'] & 1]
            out.append(dict(start=cur[0]['t_us'] / 1e6, seconds=(cur[-1]['t_us'] - cur[0]['t_us']) / 1e6, begin=p0, end=p1, fast=fast, forced=sum(1 for r in cur if r['forced']), wait=first_fast(cur),
                            past=max((r['lens_real'] - p1) * d for r in cur), first_value=next((r['median'] for r in cur if r['total_valid'] and r['reliable'] >= 3), 0), last_state=cur[-1]['phase_of_step']))
        cur.clear()
    last = None
    for r in rows:
        if r['phase_of_step'] == STANDBY or (last is not None and r['t_us'] - last > 300000): close()
        if r['phase_of_step'] != STANDBY: cur.append(r)
        last = r['t_us']
    close()
    return out


def standbys(rows):
    """standby stretches seen in the records: (start s, seconds, largest median with three reliable areas, new search asked for by the module)"""
    out, cur = [], []
    for r in rows + [None]:
        if r is not None and r['phase_of_step'] == STANDBY and (not cur or r['count'] > cur[-1]['count']): cur.append(r); continue
        if cur: out.append((cur[0]['t_us'] / 1e6, (cur[-1]['t_us'] - cur[0]['t_us']) / 1e6, max((x['median'] for x in cur if x['reliable'] >= 3), default=0), any(x['marks'] & 32 for x in cur), any(x['marks'] & 64 for x in cur),
                            [(-x['step'] if x['total_direction'] else x['step']) for x in cur if x['marks'] & 128], sum(x['cap'] for x in cur if x['marks'] & 16)))
        cur = [r] if r is not None and r['phase_of_step'] == STANDBY else []
    return out


def summary(head, rows):
    f = head['flags']
    out = [f"version {head['version']}, step size {'on' if f & 1 else 'off'}, direction {'on' if f & 2 else 'off'}, standby {'on' if f & 8 else 'off'}, keeping the focus {'on' if f & 16 else 'off'}; {head['frames']} focusing frames, "
           f"{head['records']} records ({head['dropped']} dropped); votes replaced {head['forced']} (turns {head['reversals']}), fast steps {head['sized']}, trust lost {head['distrusts']}, searches asked for from standby {head['restarts']}, steps straight from standby {head['servos']}" + (f" (the lens moved: {head['taken']}, did not move at all: {head['untaken']}{'; none any more in this recording' if head['direct_dead'] else ''})" if head['version'] >= 8 else '')
           + f", searches of the camera refused {head['vetoes']}" + (' (nothing refused any more: a search let through as a test ended somewhere else)' if head['veto_off'] else '')
           + (f", let through for want of phase data {head['blind_lets']}" if head['blind_lets'] is not None else ''),
           f"frame rate {head['frame_rate']:.2f}, camera speeds {head['lens_speed']}, aperture {head['aperture']:.2f}; lens index {head['lens_index']}, recording property {head['lens_quiet']}, ordinary motor setting {head['motor_ordinary']}"]
    m = moves(rows)
    if m:
        fast = sorted(x[3] for x in m if x[2] >= 12)
        out.append(f"IN THE CAMERA'S SEARCHES (focusing records; the camera's own lens moves at its 120 units/s, and the module's one fast step there): lens moves seen: {len(m)}; of 12 units or more: {len(fast)}" + (f", real speed median {fast[len(fast) // 2]:.0f}, fastest {fast[-1]:.0f} units/s" if fast else '')
                   + f"; speeds the lens control stored: {sorted({x[4] for x in m})[:12]}; motor settings: {sorted({x[5] for x in m})}")
    out += direct(head, rows)
    for s in searches(rows):
        out.append(f"  search {s['start']:6.2f} s, {s['seconds']:4.2f} s: {s['begin']:5} -> {s['end']:5} ({abs(s['end'] - s['begin']):3} units), first value {s['first_value']:3}, fast steps {s['fast']}{'' if s['wait'] is None else ' (the first after %.2f s)' % s['wait']}, votes replaced {s['forced']}, past the end {s['past']:3}, last state {s['last_state']}")
    for t, d, peak, asked, refused, steps, vetoed in standbys(rows):
        out.append(f"  standby {t:6.2f} s, {d:5.2f} s: largest value {peak}" + (', the module asked for a new search' if asked else '') + (', (asked and refused)' if refused else '')
                   + (f', steps straight there {steps}' if steps else '') + (f', searches refused {vetoed}' if vetoed else ''))
    out += probe_lines(head)
    for r in rows:
        if r['forced'] & 0x10 and r['phase_of_step'] != STANDBY: out.append(f"  {r['t_us'] / 1e6:6.2f} s: end-write before this step (version 36; state after the step {r['phase_of_step']})")
        if r['forced'] & 0xef and r['phase_of_step'] != STANDBY or r['forced'] and r['phase_of_step'] == STANDBY: out.append(f"  {r['t_us'] / 1e6:6.2f} s: vote {r['stock_verdict']} replaced by {r['forced']} (median {r['median']}, {r['reliable']} areas, travel direction now {r['direction']})")
        if r['marks'] & 4: out.append(f"  {r['t_us'] / 1e6:6.2f} s: trust lost (median {r['median']})")
        if r['phase_of_step'] == STANDBY and r['marks'] & 1: out.append(f"  {r['t_us'] / 1e6:6.2f} s: a step straight was not taken by the lens")
    return out


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('paths', nargs='+', type=Path); ap.add_argument('--csv', type=Path); ap.add_argument('--rows', action='store_true'); ap.add_argument('--ticks', action='store_true')
    a = ap.parse_args()
    files = [f for p in a.paths for f in (sorted(p.glob('VQ*.BIN')) if p.is_dir() else [p])]
    if not files: sys.exit('no VQ*.BIN file')
    for f in files:
        head, rows = parse(f.read_bytes())
        print(f.name); [print('  ' + line) for line in summary(head, rows)]
        if head.get('events'): print(f"  PROBE (version 18): {head['events_total']} events, the last {len(head['events'])}:"); [print(line) for line in event_lines(head)]
        if head.get('gap'):
            g = head['gap']; sb = [r for r in rows if r['phase_of_step'] == STANDBY]
            print(f"  DATA GONE (version 21): ways back {g['backs']}, without evidence {g['lates']}, by one or two areas {g['sporadics']}, sweep steps {g['sweeps']}, back from a sweep {g['returns']}; "
                  f"4K {'phase data recorded only' if g['k4'] & 4 else 'with the phase trial' if g['k4'] & 2 else 'plain' if g['k4'] else 'no'}, data taken for dead {g['deads']} times (back {g['dead_backs']}), dead at the stop {g['dead']}; "
                  f"waits of the next round x{g['back_mult'] or 1}; background at {g['home']} (seen at frame {g['home_tick']})" + (f"; results not believed (the focus beyond an end) {g['junk']}" if 'junk' in g else ''))
            for bit, name in GAP_MARKS:
                at = [round(r['t_us'] / 1e6, 2) for r in sb if r['forced'] & bit]
                if at: print(f"    {name}: {len(at)} at {at[:20]} s")
            dead = [round(r['t_us'] / 1e6, 2) for r in sb if r['forced'] & 128]
            if dead: print(f"    dead from {dead[0]} to {dead[-1]} s ({len(dead)} records)")
        if head.get('requests') is not None:
            if 'blocks_min' in head: print(f"  RESULT BLOCK COUNT (version 29): least {head['blocks_min']}, most {head['blocks_max']} in this recording (standby 75: 5 x 5 over the width; recording 15: the centre frame, lines 6 .. 8 x 5 windows); per record: " + str(sorted({r['spare'] for r in rows})))
            if 'line' in head: print(f"  BLOCKS READ (version 26 .. 27): {({1: 'blocks 0 .. 4, line 0, the top band', 2: 'blocks 27, 32, 37, 42, 47, the middle column lines 5 .. 9 (FHD AF-C)', 7: 'blocks 30 .. 34, line 6 (version 26 FHD AF-C)'}).get(head['line'], 'none')}"
                                     + (f"; AF-C results whose own direction (+ 0x11) was not that of the blocks read: {head['dir_mismatch']}" if 'dir_mismatch' in head else ''))
            print(f"  REQUESTS (version 23): {head['reqs']} requests for a new search (the first {len(head['requests'])} below); the camera's decisions let through {head['lets']}, refused {head['refused']} (the ring keeps a decision only when it changes)")
            for q in head['requests']: print(f"    frame {q['tick']:6}  from 0x{q['lr']:08x} ({q['r1']}, {q['r2']})  timer {q['timer']:10}  state {q['state']:3}  85cb {q['o85cb']}")
            big = [round(r['t_us'] / 1e6, 2) for r in rows if r.get('extra', 0) & 2]
            if big: print(f"    a value of 600 and more from four areas: {len(big)} records, at {big[:20]} s")
        [print('  ' + line) for line in tick_lines(head, a.ticks)]
        [print('  ' + line) for line in take_lines(head)]
        if a.rows:
            [print(line) for line in probe_lines(head, True)]
            for r in rows:
                if r['phase_of_step'] == STANDBY:
                    extra = ''
                    if head['version'] >= 12:
                        s16 = lambda v: v - 65536 if v > 32767 else v
                        extra = ' | block position - lens %d, factory middle %d, dirs %s good %s' % (s16(r['base']), s16(r['lens_speed']), format(r['last_amount'] & 31, '05b'), format(r['last_amount'] >> 8 & 31, '05b'))
                    if head['version'] >= 31 and r['steps_in_climb']: extra += ' | repacked rows: scatter factor %.2f%s' % ((r['steps_in_climb'] >> 4) / 256, ', step by ' + R4_KINDS[r['steps_in_climb'] & 7] if r['steps_in_climb'] & 15 else '')   # (version 31)
                    print('  t%7.3f f%5d real%5d standby frame%5d | td%d v%d on%d rel%d in-focus areas %d med%4d age%3d | row%3d follow%3d | step%4d by%4d share%4d worth%4d refused%3d settle%3d | camera: watching %d scene %d asked %d | lens held by %d%s | marks %d%s'
                          % (r['t_us'] / 1e6, r['frame'], r['lens_real'], r['count'], r['total_direction'], r['total_valid'], r['running'], r['reliable'], r['count_before'], r['median'], r['age'], r['run'], r['own_count'],
                             r['step'], r['median_used'], r['wanted'], r['moved'], r['cap'], r['settle'], r['verdict'], r['direction'], r['result'], r['lens'] & 255,
                             ''.join(t for b, t in ((256, ' (for a step)'), (512, ' no-steps'), (1024, ' no-refusing'), (2048, ' steps-paused')) if r['lens'] & b), r['marks'], extra))
                    continue
                print('  t%7.3f f%5d real%5d cnt%5d e5=%d dir%d | td%d v%d rel%d med%4d age%3d left%4d | moved%4d climb%3d step%3d want%2d c78 %2d own %2d | vote %3d->%d run%2d | speed%5d motor%2d amount%4d | settle%3d distrust%2d camp%2d marks %d'
                      % (r['t_us'] / 1e6, r['frame'], r['lens_real'], r['lens'], r['phase_of_step'], r['direction'], r['total_direction'], r['total_valid'], r['reliable'], r['median'], r['age'], r['median_used'],
                         r['moved'], r['steps_in_climb'], r['step'], r['wanted'], r['count'], r['own_count'], r['stock_verdict'], r['forced'], r['run'], r['lens_speed'], r['motor'], r['last_amount'], r['settle'], r['distrust'], r['campaign'], r['marks']))
        if a.csv:
            a.csv.mkdir(parents=True, exist_ok=True)
            with open(a.csv / (f.stem + '.csv'), 'w', newline='') as o:
                w = csv.DictWriter(o, fieldnames=FIELDS); w.writeheader(); w.writerows(rows)


if __name__ == '__main__':
    main()
