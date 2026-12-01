# SPDX-License-Identifier: GPL-2.0-only
"""Reference implementation of the 4K phase repack (tools/movie4kaf/repack.c): the 4K phase unit's plane 1 rewritten in place into
the FHD layout the camera's ZAF reads (15 lines x 906 16-bit samples, the two halves of a phase site alternating), integers only,
bit-exact with repack.c.  NOT part of the program.

    python3 tools/movie4kaf/repack_ref.py --selftest
    python3 tools/movie4kaf/repack_ref.py VPxxxxxx.BIN        (a recorded 4K plane 1 with a 0x200-byte head: prints each record's kind test)

The 4K plane 1 (live view of the hidden 4K movie, 4736 x 2592 read-out): records with a 5-sample head at samples 0, 2363, 4753,
4753 + 2390 k; after the head, groups of 3 samples (data index 1 + 3 g .. 3 + 3 g) of one phase pixel each, the kinds alternating
group by group; one pixel every 6 sensor columns, group g at sensor column 800 + 6 g (record 0 is 9 groups short at its start).
The FHD line (mode 0xB) has pixel j at sensor column 434 + 6 j, j = 0 .. 905, even j one half of the site, odd j the other.

What is done for each FHD line l (0 .. 14):
  - the record r = ROW_OF[l] (255: none);
  - pixel j <- the mean of the 3 samples of group g = j - 61 + swap[r] (swap[r] 0 or 1: the record's kinds the other way round);
  - a pixel with no group (outside the 4K read-out, or no record): the record's mean (FILL), the same value for both halves, so that the ZAF finds
    no contrast there (a line with no record: every block on it unreliable, measured on a bench running the camera's ZAF code).
The samples from 906 * 15 to 0x6B2C / 2 (the 128 the ZAF copies after the 15 lines) are set to FILL as well.
"""
import argparse, struct, sys

HEADS = (0, 2363, 4753, 7143, 9533, 11923)
REC_END = (2363, 4753, 7143, 9533, 11923, 14313)   # (the 7th head at 14313: the hardware stops at 14 400 samples)
G0 = (9, 0, 0, 0, 0, 0)                 # the first group's number in each record
FHD_OFFSET = 61                         # pixel j = group g + 61
LINES, PIXELS = 15, 906
ZAF_P1 = 0x6B2C // 2                    # samples of plane 1 the ZAF copies
# FHD line l at sensor row 891 + 210 l (first line at FHD read-out row 297, 3 sensor rows each) [I]; record r at sensor row
# 937 + 420 r (read-out row 141 + 420 r from row 796) [I, coordinator's frame correlation]; the nearest record within 1.4 lines
ROW_OF = (0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 255, 255, 255)
FILL = 'the mean of the first 512 groups of the record (sum >> 9; every record has 786 groups or more)'


ROW = 2400                              # samples a channel line (version 24): record r's own row starts at 2400 r (A0 B0 A1 B1 A2 B2)
FILL_SKIP = 32                          # version 24: a record whose previous row is not new: its fill from groups 32 .. 543


def group_means(p1, r, lim=0, fill=0):
    """record r's groups: (sum of the 3 samples + 1) // 3; samples below lim (the previous row's, not new) read as fill"""
    s = HEADS[r] + 5
    n = (REC_END[r] - s - 1) // 3
    v = lambda i: fill if i < lim else p1[i]
    return [(v(s + 1 + 3 * k) + v(s + 2 + 3 * k) + v(s + 3 + 3 * k) + 1) // 3 for k in range(n)]


def record_fill(p1, r, lim):
    """version 24: the record's fill: the mean of its groups 0 .. 511, or 32 .. 543 when its first samples (below lim) are not new"""
    g0 = FILL_SKIP if lim else 0
    m = group_means(p1, r)
    return sum(m[g0:g0 + 512]) >> 9


def kind_sums(means, g0=0):
    """the sums of the even and the odd groups (by the group's number g = index + g0, the sensor column's parity) over the left
    and the right third of a record: (aL, bL, aR, bR)"""
    n = len(means) // 2 * 2
    t = n // 3 // 2 * 2
    s = (sum(means[0:t:2]), sum(means[1:t:2]), sum(means[n - t:n:2]), sum(means[n - t + 1:n:2]))
    return (s[1], s[0], s[3], s[2]) if g0 & 1 else s


def kind_test(means, g0=0):
    """the kinds from the data: the half of a site that is the brighter on the left of the frame and the darker on the right is
    FHD's even half (the FHD lines' shading: even / odd = 1.25 at the left, 0.80 at the right, 4 recordings).  1 (swap) when
    the even groups' share falls from left to right: aL / bL > aR / bR, compared as aL * bR > aR * bL."""
    aL, bL, aR, bR = kind_sums(means, g0)
    return 1 if aL * bR > aR * bL else 0


SHIFT = 192                             # version 26: FHD lines 7, 8 = record 3 moved by -192 / +192 pixels
M7, M8 = (61562, 69767), (71338, 60205)  # their Q16 constants (even pixel, odd pixel): 65536 exp(+-(P(451.5) - P(451.5 + d)) / 2), P the 4K profile's fit


def repack(p1, swap=None, row_of=ROW_OF, new=0x3f, stretches=True):
    """p1: a list of the 4K plane 1's 16-bit samples (14 400); returns the FHD plane 1 (ZAF_P1 samples) and the swaps used.
    new (version 24): bit r = record r new; record 3 must be new (else None, the caller fills). A record not new: its lines flat at
    record 3's fill; a new record whose previous record is not new: its samples in that row (HEADS[r] .. 2400 r - 1) read as its own fill."""
    if not new >> 3 & 1: return None, None
    recs, fills = [None] * 6, [0] * 6
    for r in range(6):
        if not new >> r & 1: continue
        lim = ROW * r if r and not new >> (r - 1) & 1 else 0
        fills[r] = record_fill(p1, r, lim)
        recs[r] = group_means(p1, r, lim, fills[r])
    if swap is None:
        swap = []
        for r in range(6):
            # group g even -> pixel g + 61 odd: as they are, even groups are FHD's odd half; swap when even groups look like the even half
            swap.append(kind_test(recs[r], G0[r]) if recs[r] else 0)
    F = [fills[r] if new >> r & 1 else fills[3] for r in range(6)]
    out = [0] * ZAF_P1
    for l in range(LINES):
        r = row_of[l]
        if r == 255:
            f = F[5 if l > 5 else 0]
            for j in range(PIXELS): out[l * PIXELS + j] = f
            continue
        if not new >> r & 1:
            for j in range(PIXELS): out[l * PIXELS + j] = F[r]
            continue
        m = recs[r]; fill = fills[r]
        for j in range(PIXELS):
            k = j - FHD_OFFSET + swap[r] - G0[r]
            out[l * PIXELS + j] = m[k] if 0 <= k < len(m) else fill
    if stretches:                   # version 26 (stretches=False: versions 24 .. 25)
        m = recs[3]
        for l, d, M in ((7, -SHIFT, M7), (8, SHIFT, M8)):
            for j in range(PIXELS):
                k = j + d - FHD_OFFSET + swap[3] - G0[3]
                out[l * PIXELS + j] = min((m[k] * M[j & 1] + 32768) >> 16, 65535) if 0 <= k < len(m) else fills[3]
    for i in range(LINES * PIXELS, ZAF_P1): out[i] = F[5]
    return out, swap


def selftest():
    import random
    rnd = random.Random(5)
    p1 = [rnd.randrange(0, 1024) for _ in range(14400)]
    out, sw = repack(p1, swap=[0, 1, 0, 1, 0, 1], stretches=False)
    m = group_means(p1, 2)
    assert out[4 * PIXELS + 100] == m[100 - FHD_OFFSET] and out[5 * PIXELS + 100] == m[100 - FHD_OFFSET]
    m3 = group_means(p1, 3)
    assert out[6 * PIXELS + 100] == m3[100 - FHD_OFFSET + 1]
    assert len(set(out[12 * PIXELS:13 * PIXELS])) == 1
    # version 24: only B's records (1, 3, 5) new: A's lines flat at record 3's fill; record 3's first 57 samples (in A1) its own fill
    out2, _ = repack(p1, swap=[0] * 6, new=0b101010, stretches=False)
    f3 = record_fill(p1, 3, ROW * 3)
    assert len(set(out2[0:2 * PIXELS])) == 1 and out2[0] == f3 and len(set(out2[4 * PIXELS:6 * PIXELS])) == 1 and out2[4 * PIXELS] == f3
    m3b = group_means(p1, 3, ROW * 3, f3)
    assert out2[6 * PIXELS + 100] == m3b[100 - FHD_OFFSET] and m3b[0] == f3 and m3b[30] == m3[30]
    assert repack(p1, new=0b110111)[0] is None
    assert repack(p1, swap=[0, 1, 0, 1, 0, 1], new=0x3f, stretches=False)[0] == out
    # version 26: lines 7, 8 the stretches; every other line as version 25's
    o3, _ = repack(p1, swap=[0] * 6); o2, _ = repack(p1, swap=[0] * 6, stretches=False)
    assert o3[:7 * PIXELS] == o2[:7 * PIXELS] and o3[9 * PIXELS:] == o2[9 * PIXELS:]
    m3 = group_means(p1, 3)
    assert o3[7 * PIXELS + 400] == (m3[400 - 192 - 61] * M7[0] + 32768) >> 16 and o3[8 * PIXELS + 401] == (m3[401 + 192 - 61] * M8[1] + 32768) >> 16
    assert o3[7 * PIXELS + 100] == record_fill(p1, 3, 0)                   # (pixel 100 - 253 < 0: no group)
    # the single-channel row (records 1, 3, 5 new): the AF frame's sites 179 .. 272 (pixels 358 .. 545) take groups 105 .. 292 (line 7) and 489 .. 676
    # (line 8), all in record 3's own row (its first 19 groups, in A1, are its fill then)
    lim = ROW * 3; f3 = record_fill(p1, 3, lim); g3 = group_means(p1, 3, lim, f3)
    assert all(HEADS[3] + 6 + 3 * k >= lim for k in range(105, 677)) and HEADS[3] + 8 + 3 * 676 < ROW * 4 and g3[105] == m3[105]
    print('selftest ok')


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('files', nargs='*'); ap.add_argument('--selftest', action='store_true')
    a = ap.parse_args()
    if a.selftest: selftest()
    for f in a.files:
        sys.path.insert(0, str(__import__('pathlib').Path(__file__).resolve().parent))
        import phase_dump
        d = phase_dump.parse(open(f, 'rb').read())
        p1 = list(struct.unpack_from('<14400H', d['data'], 0))
        for r in range(6):
            m = group_means(p1, r); aL, bL, aR, bR = kind_sums(m, G0[r])
            print(f'{f}: record {r}: even / odd groups, left third {aL / max(bL, 1):.3f}, right third {aR / max(bR, 1):.3f} -> swap {kind_test(m, G0[r])}')
