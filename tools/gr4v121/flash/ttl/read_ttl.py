#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Read flash TTL's files (C:\\FTxxxxxx.BIN on the SD card, written by flttl.c after each pre-emission: version 10's 852-byte
record, followed in test builds by the three frames' block values (pre, fl, other: 3 x 4096 words), or the earlier
versions' 644, 636 and 368 bytes).

usage: read_ttl.py FILE.BIN ...
Per file: what was measured, what came out, and whether it was used; the quarter rule's calculation is redone here in
floating point from the logged sums and must agree with the camera's. Version 10: the target box and its measurement;
with the block values the box's sums are recomputed from them and must agree with the logged ones. Files of the earlier
probe (magic GRFT) are for ../probe/read_ft.py."""
import math, struct, sys

FLAGS = [(0x001, 'frame before the pulse'), (0x002, 'compared'), (0x004, 'VALID'), (0x008, 'USED'), (0x010, 'clipped, 1 EV taken off'),
         (0x020, 'live view exposure changed'), (0x040, 'pre-emission not seen'), (0x080, 'live view time out of range'), (0x100, 'scene Ev out of range'),
         (0x200, 'limited (lower)'), (0x400, 'limited to +2 EV'), (0x800, 'frame before too old'), (0x1000, 'a sum is zero'),
         (0x2000, 'the camera had no usable distance: no lower limit'), (0x4000, 'compared with a frame after the pre-emission'),
         (0x8000, 'the TARGET BOX\'s result'), (0x10000, 'X raised to the lowest main level'), (0x20000, 'box: clipped, 1 EV taken off'),
         (0x40000, 'nearly every block gained: exposure still changing'), (0x80000, 'the frame after: nearly every block gained, not added')]
SOURCES = ['none', 'the camera\'s selected face', 'the largest face of the camera\'s face table', 'subject recognition\'s box']
WHY = [(0x001, 'no AE snapshot'), (0x002, 'snapshot changed while read'), (0x004, 'focus mode without faces'), (0x008, 'selected face off screen'),
       (0x010, 'selected face is the subject box'), (0x020, 'no valid face on screen'), (0x040, 'subject counters misaligned'),
       (0x080, 'subject box changed while read'), (0x100, 'no subject box'), (0x200, 'subject box not taken by AF'), (0x400, 'network had no answer'),
       (0x800, 'subject box off screen'), (0x1000, 'subject box too old'), (0x2000, 'subject box read differently in the frame before')]
VOID = [(0x01, 'no target'), (0x02, 'not measured'), (0x04, 'box mostly on rows the pre-emission did not reach'), (0x08, 'fewer than 4 blocks'),
        (0x10, 'more than half clipped'), (0x20, 'a sum or gain zero'), (0x40, 'pre-emission not seen in the box'), (0x80, 'a common test failed'),
        (0x100, 'gain with its sign around the box too small: movement'), (0x200, 'the target\'s frame too old for the frame after'),
        (0x400, 'fewer than half of the box\'s blocks gained: a local change'),
        (0x800, 'no pre-emission seen in the frame and the box did not gain clearly more than the rest: the scene changed')]
V10 = ('tgt_src tgt_why bw bh bx by fs_faces fs_face_ae fs_focus fs_3b2 subj_id subj_used subj_gated subj_age_ms c0 r0 c1 r1 box_n box_lit box_clipped '
       'd_lo d_hi dfl_lo dfl_hi pre_lo pre_hi').split()
LOG, BLOCKS = 852, 4096
KEYS = ('magic version size pulses files applied pulse_tick pulse_to_write_us flags pre_level pre_sent distance_mm columns rows count0 black blacks0 blacks1 '
        'pre_t_us pre_gain fl_t_us fl_gain base_gain pre_age_us fl_after_us frames_after n_all n_lit f_n saturated a_lo a_hi f_lo f_hi t_lo t_hi max_gain max_green '
        'ev_bits rec64_bits av_lv_bits bv_set_bits').split()
flt = lambda u: struct.unpack('<f', struct.pack('<I', u))[0]
metres = lambda dv: 2 ** (dv / 2)


def read(path):
    d = open(path, 'rb').read()
    if len(d) not in (368, 636, 644, LOG, LOG + 3 * 4 * BLOCKS) or d[:4] != b'GRTL': raise SystemExit(f'{path}: not a flash TTL file')
    s = dict(zip(KEYS, struct.unpack_from(f'<{len(KEYS)}I', d, 0)))
    o = 4 * len(KEYS)
    s['tv'], s['ev'], s['lr'], s['dv'], s['dv_stock'], s['delta'] = (v / 256 for v in struct.unpack_from('<6i', d, o))
    s['x_in'], s['x_out'] = (flt(v) for v in struct.unpack_from('<2I', d, o + 24))
    s['band_pre'] = struct.unpack_from('<8I', d, o + 32); s['band_fl'] = struct.unpack_from('<8I', d, o + 64)
    s['flash_at_pulse'] = d[o + 96:o + 128]; s['flash_at_write'] = d[o + 128:o + 160]
    r = struct.unpack_from('<8I', d, o + 160)
    s['tv_pic'], s['av_pic'], s['sv_pic'], s['comp'], s['dv_rec'], s['ev_rec'] = (flt(v) for v in r[:6])
    s['held'], s['held_first_us'] = struct.unpack_from('<2I', d, o + 192)
    if len(d) >= 636:
        lo, hi, x = struct.unpack_from('<IIi', d, 368)
        s['l_sum'], s['pre_x'] = lo | hi << 32, x / 256
        s['grid_pre'] = struct.unpack_from('<64H', d, 380); s['grid_fl'] = struct.unpack_from('<64H', d, 508)
    if len(d) >= 644: s['x_after_us'], s['ref_after_us'] = struct.unpack_from('<2I', d, 636)
    if len(d) >= LOG:
        s.update(zip(V10, struct.unpack_from(f'<{len(V10)}I', d, 644)))
        o = 644 + 4 * len(V10)
        s['dv_face_ev'], s['dv_face_k'], s['dv_quarter_k'], s['dv_quarter'] = (v / 256 for v in struct.unpack_from('<4i', d, o))
        s['path'], s['face_void'], s['fl_index'], s['other_index'], s['other_t_us'], s['other_gain'], s['main_min'] = struct.unpack_from('<7I', d, o + 16)
        sl, sh, pl, ph, s['tgt_age_us'], s['box_spread'], al, ah, ql, qh, fl_, fh, pl2, ph2 = struct.unpack_from('<14I', d, o + 44)
        s['spread_d'], s['spread_pre'] = fl_ | fh << 32, pl2 | ph2 << 32
        s['amb_sig'] = struct.unpack('<q', struct.pack('<II', al, ah))[0]; s['amb_pre'] = ql | qh << 32
        s['box_sig'] = struct.unpack('<q', struct.pack('<II', sl, sh))[0]; s['box_pos'] = pl | ph << 32
    if len(d) == LOG + 3 * 4 * BLOCKS:
        s['frames'] = [struct.unpack_from(f'<{BLOCKS}I', d, LOG + 4 * BLOCKS * k) for k in range(3)]
    return s


def box_sums(s):
    """The box's sums from the block values, as flttl.c's face() makes them: (gain both frames, gain fl, before, blocks lit, clipped)."""
    pre, fl, ot = s['frames']
    cols, rows = s['columns'], s['rows']
    use_other = s['other_index'] != 0xffffffff and s['other_t_us'] == s['pre_t_us'] and not s['flags'] & 0x80000
    g = lambda a, k: max(0, (a[k] & 0x7fffffff) - pre[k])
    clip = lambda k: fl[k] >> 31 or (use_other and ot[k] >> 31)
    row = [sum((g(fl, r * cols + c) + (g(ot, r * cols + c) if use_other else 0)) >> 6 for c in range(cols) if not clip(r * cols + c)) for r in range(rows)]
    top = max(row)
    d2 = d1 = p = lit = clipped = 0
    for r in range(s['r0'], s['r1'] + 1):
        if not top or row[r] < top >> 2: continue
        # and the row's own blocks in the box gained 1/8 of their level (1/4 with both frames), as in face()
        rg = sum(g(fl, r * cols + c) + (g(ot, r * cols + c) if use_other else 0) for c in range(s['c0'], s['c1'] + 1))
        if rg * (4 if use_other else 8) < sum(pre[r * cols + c] for c in range(s['c0'], s['c1'] + 1)): continue
        for c in range(s['c0'], s['c1'] + 1):
            k = r * cols + c
            lit += 1
            if fl[k] >> 31 or (use_other and ot[k] >> 31): clipped += 1; continue
            d1 += g(fl, k); d2 += g(fl, k) + (g(ot, k) if use_other else 0); p += pre[k]
    return d2, d1, p, lit, clipped


def target(s):
    fl = s['flags']
    why = ', '.join(name for bit, name in WHY if s['tgt_why'] & bit)
    print(f'   target: {SOURCES[s["tgt_src"]] if s["tgt_src"] < 4 else s["tgt_src"]}' + (f' (also: {why})' if why else '') +
          f'; {s["fs_faces"]} valid face(s) in the camera\'s table, focus mode word {s["fs_focus"]}, + 0x39C {s["fs_face_ae"]}, + 0x3B2 {s["fs_3b2"]}')
    if s['subj_id'] or s['subj_used'] or s['subj_gated']:
        print(f'   subject recognition: box {s["subj_id"]}, AF took {s["subj_used"]}, cell {s["subj_gated"]}, '
              + ('first seen over 8 s before' if s['subj_age_ms'] == 0xffffffff else f'first seen {s["subj_age_ms"]} ms before'))
    if s['tgt_src']:
        px = lambda v: v / 4096
        print(f'   box {px(s["bw"]):.0f} x {px(s["bh"]):.0f} at ({px(s["bx"]):.0f}, {px(s["by"]):.0f}) of 720 x 480: blocks {s["c0"]}..{s["c1"]} x {s["r0"]}..{s["r1"]}, '
              f'{s["box_n"]} blocks, {s["box_lit"]} on rows the pre-emission reached, {s["box_clipped"]} of those clipped')
        d2, d1, p = s['d_lo'] | s['d_hi'] << 32, s['dfl_lo'] | s['dfl_hi'] << 32, s['pre_lo'] | s['pre_hi'] << 32
        n = s['box_lit'] - s['box_clipped']
        if n > 0 and s['count0']:
            print(f'   box: before {p / n / s["count0"]:.1f} per pixel, the pre-emission added {d2 / n / s["count0"]:.1f} '
                  f'({d1 / n / s["count0"]:.1f} in the frame with most of it); Dv from it {s["dv_face_ev"]:+.2f} (with Ev), {s["dv_face_k"]:+.2f} (without)')
        if s['amb_pre']: print(f'   outside the box: gain with its sign {s["amb_sig"] / s["amb_pre"]:+.3f} of the level before'
                               + (f'; the box {d2 / p:.2f} of its own' if p else ''))
        if s['box_pos']: print(f'   around the box: gain with its sign {s["box_sig"] / s["box_pos"]:.2f} of the gain (under 0.5: movement)')
        print(f'   the target\'s frame {s["tgt_age_us"] / 1000:.1f} ms before the pulse; {s["box_spread"]} of the {n} blocks used gained a quarter of their mean or more')
        if s['box_spread'] and s['count0'] and s['spread_pre']:
            print(f'   those blocks (F and the box\'s level come from them): before {s["spread_pre"] / s["box_spread"] / s["count0"]:.1f} per pixel, '
                  f'added {s["spread_d"] / s["box_spread"] / s["count0"]:.1f}')
    void = ', '.join(name for bit, name in VOID if s['face_void'] & bit)
    print(f'   used: ' + ['nothing (the camera\'s own output)', 'the quarter rule', 'the TARGET BOX'][min(s['path'], 2)] +
          f' (Dv {s["dv"]:+.2f}; quarter {s["dv_quarter"]:+.2f}, without Ev {s["dv_quarter_k"]:+.2f})' + (f'; box not used: {void}' if s['tgt_src'] and void else ''))
    print(f'   frames after the pulse: the one with the pre-emission #{s["fl_index"]}' +
          ('' if s['other_index'] == 0xffffffff else f', next to it #{s["other_index"]} ({s["other_t_us"]} us, gain {s["other_gain"]})') +
          (f'; lowest main level {s["main_min"]}' if s['main_min'] else ''))
    if 'frames' in s and s['tgt_src'] and s['path'] and not s['face_void'] & 0x03:
        d2, d1, p, lit, clipped = box_sums(s)
        same = (d2, d1, p, lit, clipped) == (s['d_lo'] | s['d_hi'] << 32, s['dfl_lo'] | s['dfl_hi'] << 32, s['pre_lo'] | s['pre_hi'] << 32, s['box_lit'], s['box_clipped'])
        print('   box sums redone from the block values: ' + ('the same' if same else f'** DIFFER ** ({d2}, {d1}, {p}, {lit}, {clipped})'))


def main():
    for path in sys.argv[1:]:
        s = read(path)
        fl = s['flags']
        a, f, t = s['a_lo'] | s['a_hi'] << 32, s['f_lo'] | s['f_hi'] << 32, s['t_lo'] | s['t_hi'] << 32
        fw = s['flash_at_write']
        print(f'== {path}: shot {s["pulses"]}, {"USED" if fl & 8 else "not used (camera distance kept)"}')
        print('   flags: ' + ', '.join(name for bit, name in FLAGS if fl & bit))
        how = '' if 'pre_x' not in s else ', by distance steps' if not s['pre_x'] else f', from X {s["pre_x"]:+.2f} at the live view\'s sensitivity'
        print(f'   pre-emission level {s["pre_level"]} (sent {s["pre_sent"]}{how}), focus distance {s["distance_mm"]} mm; picture: A0 {fw[0]}, range {fw[13]}..{fw[14]}, '
              f'Tv {s["tv_pic"]:.2f} Av {s["av_pic"]:.2f} Sv {s["sv_pic"]:.2f}, compensation term {s["comp"]:+.2f}')
        print(f'   live view: {s["fl_t_us"]} us, gain {s["fl_gain"]} (base {s["base_gain"]}), before: {s["pre_t_us"]} us, gain {s["pre_gain"]}; scene Ev {flt(s["ev_bits"]):.2f} '
              f'(record + 0x64: {flt(s["rec64_bits"]):.2f}, set Bv {flt(s["bv_set_bits"]):.2f}), live view Av {flt(s["av_lv_bits"]):.2f}')
        print(f'   frames: the one before {s["pre_age_us"] / 1000:.1f} ms before the pulse, the one compared {s["fl_after_us"] / 1000:.1f} ms after ({s["frames_after"]} looked at); '
              f'{s["columns"]} x {s["rows"]} blocks of {s["count0"]} pixels, black {s["black"]}')
        if s['n_all'] and s['f_n'] and a and f:
            per = s['count0'] or 1
            r = (f / s['f_n']) / (a / s['n_all'])
            dv = (s['pre_level'] - 52) / 8 + math.log2(1e6 / s['fl_t_us']) - flt(s['ev_bits']) - math.log2(r) - (1 if fl & 0x10 else 0)
            logged = s.get('dv_quarter', s['dv'])   # version 10: dv is the result used (the box's when the box was used)
            print(f'   scene {a / s["n_all"] / per:.1f} per pixel; pre-emission added {f / s["f_n"] / per:.1f} per pixel in the {s["f_n"]} blocks counted '
                  f'({s["n_lit"]} of {s["n_all"]} blocks in lit rows, {s["saturated"]} clipped), ratio {r:.2f}; largest block: +{s["max_gain"] / per:.0f}, green {s["max_green"] / per:.0f} per pixel')
            print(f'   Dv from the pre-emission {logged:+.2f} (as {metres(logged):.2f} m; redone here {dv:+.2f}{"" if abs(dv - logged) < 0.03 else "  ** DIFFERS **"}); '
                  f'camera\'s Dv {s["dv_stock"] if fl & 8 else s["dv_rec"]:+.2f} (as {metres(s["dv_stock"] if fl & 8 else s["dv_rec"]):.2f} m)')
            if s.get('l_sum') and s['n_lit']:
                print(f'   all {s["n_lit"]} blocks in the lit rows: +{s["l_sum"] / s["n_lit"] / per:.1f} per pixel, {math.log2(f / s["f_n"] / (s["l_sum"] / s["n_lit"])):.2f} EV under the blocks counted')
        if fl & 8: print(f'   X {s["x_in"]:.2f} -> {s["x_out"]:.2f}: output {s["delta"] * 8:+.0f} steps ({s["delta"]:+.2f} EV) against the camera\'s own')
        rows = ' '.join(f'{(y / x if x else 0):5.2f}' for x, y in zip(s['band_pre'], s['band_fl']))
        print(f'   brightness against the frame before, per eighth of the rows (top to bottom): {rows}')
        if 'grid_fl' in s:
            print('   what the pre-emission added, as a multiple of the scene\'s mean, 8 x 8 over the frame:')
            mean = sum(s['grid_pre']) / 64 or 1
            for y in range(8): print('      ' + ' '.join(f'{max(0, s["grid_fl"][8 * y + x] - s["grid_pre"][8 * y + x]) / mean:5.1f}' for x in range(8)))
        if 'x_after_us' in s:
            print(f'   X first asked for {s["x_after_us"] / 1000:.0f} ms after the pulse' + (f'; the frame compared with came {s["ref_after_us"] / 1000:.0f} ms after it' if s['ref_after_us'] else ''))
        if 'tgt_src' in s: target(s)
        if s['held']: print(f'   flash "not ready" held {s["held"]} time(s), first {s["held_first_us"] / 1000:.0f} ms after the pulse')


if __name__ == '__main__':
    main()
