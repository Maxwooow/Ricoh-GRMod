/* SPDX-License-Identifier: GPL-2.0-only */
/* The 4K phase repack for the live view's frame stub (tools/movie4kaf/repack_ref.py is the
 * reference; a bench running the camera's ZAF code on its output was used to make it).
 *
 * In place, before the buffer is handed to the AF (1.21: before 0x53674FC4 posts SET_ZAF_DATA_BUFFER): the 4K phase unit's
 * plane 1 (6 records of 5 head samples + groups of 3 samples, one phase pixel each, the two kinds alternating, one pixel every
 * 6 sensor columns from column 800) becomes the FHD layout the ZAF copies (0x6B2C bytes: 15 lines x 906 pixels, pixel j at
 * sensor column 434 + 6 j, even j one half of the site).  Plane 2 is left as it is (the ZAF's phase results do not read it:
 * the bench: plane 2 kept / zeroed / noise / rebuilt, the same values and reliabilities to the bit).
 *
 * Integers only, no division in the loops, no tables (position independent: nothing but the stack and the two pointers).
 * Work per frame: 14 400 16-bit reads, 13 818 16-bit writes and about 30 000 adds / multiplies (version 26: + 1 812 multiplies and the same number of
 * writes for lines 7, 8, which are then written twice: a few us more [I]); about 0.1 .. 0.3 ms on the
 * camera's core [I: 100 .. 200 ns per uncached read, the plane was just cleaned and invalidated by movie4kaf.c].
 * scratch: 6 x REPACK_GROUPS u16 (9 600 bytes), not inside the first 0x6B2C bytes of the plane.
 * swap: bit 8 set: each record's kind from the data (the shading test); else bit r = record r's kinds the other way round.
 * nw (version 24): bit r = record r is new (both its windows new this round); record 3 must be new (else nothing is written and
 * 0x80000000 returned: the caller fills the plane).  A record that is not new gives flat lines (record 3's fill value, so that it
 * carries no contrast and no old data); a new record whose previous record (the other channel's row, which holds this record's
 * first samples: rec_head(r) .. 2400 r - 1) is not new has those samples replaced by its own fill value, computed then from its
 * groups REPACK_FILL_SKIP .. + 511 (all in its own row); with every record new this is version 19 .. 23's repack bit for bit.
 * Returns the swaps used (bits 0 .. 5) | 0x100 when they came from the data. */
typedef unsigned short u16;
typedef unsigned int u32;
typedef unsigned long long u64;

#define REPACK_LINES 15u
#define REPACK_PIXELS 906u
#define REPACK_ZAF_P1 (0x6B2Cu / 2u)
#define REPACK_GROUPS 800u
#define REPACK_FHD_OFFSET 61u
#define REPACK_TOTAL 14400u
#define REPACK_SHIFT 192                                                      /* version 26: lines 7, 8 = record 3 moved by -192 / +192 pixels */
#define REPACK_M7_EVEN 61562u                                                 /* Q16, from the 4K profile's quadratic fit of log(even / odd) (bench, 18 captures): */
#define REPACK_M7_ODD 69767u                                                  /*   65536 exp(+-(P(451.5) - P(451.5 + d)) / 2), d = -192 (line 7), +192 (line 8) */
#define REPACK_M8_EVEN 71338u
#define REPACK_M8_ODD 60205u

static u32 rec_head(u32 r) { return r == 0 ? 0u : r == 1 ? 2363u : 4753u + 2390u * (r - 2u); }
static u32 rec_end(u32 r) { return r < 5u ? rec_head(r + 1u) : 14313u; }  /* (a 7th head at 14313; the unit writes 14 400 samples) */
static u32 rec_g0(u32 r) { return r == 0 ? 9u : 0u; }                     /* record 0 is 9 groups short at its start [I] */
static u32 row_of(u32 l) { return l < 12u ? l / 2u : 255u; }              /* FHD line l <- record l / 2; 12 .. 14: none [I] */
static u32 div3(u32 x) { return (u32)(((u64)x * 0xAAAAAAABull) >> 33); }    /* x / 3, exact for every u32 */

#define REPACK_FILL_SKIP 32u                                                  /* (the longest prefix, record 5's 77 samples, is 26 groups) */
#define REPACK_ROW 2400u                                                      /* samples a channel line: record r's own row starts at 2400 r */

u32 repack4k(u16 *p1, u16 *scratch, u32 swap, u32 nw)
{
    u32 r, k, l, j, n[6], fill[6], F[6], used = swap & 0x100u ? 0x100u : swap & 0x3fu;
    if (!(nw >> 3 & 1u)) return 0x80000000u;
    for (r = 0; r < 6u; r++) {
        u32 s = rec_head(r) + 5u, m = (rec_end(r) - s - 1u) / 3u, sum = 0, lim = r && !(nw >> (r - 1u) & 1u) ? REPACK_ROW * r : 0u, g0 = lim ? REPACK_FILL_SKIP : 0u, f;
        u16 *g = scratch + r * REPACK_GROUPS;
        const u16 *q;
        n[r] = 0; fill[r] = 0;
        if (!(nw >> r & 1u)) continue;
        if (m > REPACK_GROUPS) m = REPACK_GROUPS;
        for (k = g0, q = p1 + s + 1u + 3u * g0; k < g0 + 512u; k++, q += 3) sum += div3((u32)q[0] + q[1] + q[2] + 1u);   /* (every sample at or after lim) */
        f = sum >> 9;                                                          /* the mean of 512 groups (every record has 786 or more) */
        for (k = 0; k < m; k++) {
            u32 i = s + 1u + 3u * k, a = i < lim ? f : p1[i], b = i + 1u < lim ? f : p1[i + 1u], c = i + 2u < lim ? f : p1[i + 2u];
            g[k] = (u16)div3(a + b + c + 1u);
        }
        n[r] = m; fill[r] = f;
        if (swap & 0x100u) {                                                   /* the shading test (repack_ref.kind_test) */
            u32 nn = m & ~1u, t = nn / 3u & ~1u, i;
            u64 a = 0, b = 0, c = 0, d = 0;
            for (i = 0; i < t; i += 2) { a += g[i]; b += g[i + 1u]; }
            for (i = nn - t; i < nn; i += 2) { c += g[i]; d += g[i + 1u]; }
            if (rec_g0(r) & 1u) { u64 x = a; a = b; b = x; x = c; c = d; d = x; }
            if (a * d > c * b) used |= 1u << r;
        }
    }
    for (r = 0; r < 6u; r++) F[r] = nw >> r & 1u ? fill[r] : fill[3];
    for (l = 0; l < REPACK_LINES; l++) {
        u16 *o = p1 + l * REPACK_PIXELS;
        r = row_of(l);
        if (r == 255u) { u32 f = F[l > 5u ? 5u : 0u]; for (j = 0; j < REPACK_PIXELS; j++) o[j] = (u16)f; continue; }
        if (!(nw >> r & 1u)) { for (j = 0; j < REPACK_PIXELS; j++) o[j] = (u16)F[r]; continue; }
        {
            const u16 *g = scratch + r * REPACK_GROUPS;
            u32 base = REPACK_FHD_OFFSET + rec_g0(r) - (used >> r & 1u);      /* k = j - base */
            for (j = 0; j < REPACK_PIXELS; j++) o[j] = (u16)(j >= base && j - base < n[r] ? g[j - base] : fill[r]);
        }
    }
    /* version 26: lines 7 and 8 two more stretches of record 3, shifted by -192 and +192 FHD pixels (pixel j <- group j + d - base), each pixel times
       the per-line, per-parity Q16 constant of its stretch (the 4K kinds' even / odd balance moved from the source to the destination: REPACK_M*),
       (v M + 32768) >> 16, clipped; a pixel with no group: record 3's fill (unscaled). Line 6 is record 3 as before; line 8 no longer record 4 */
    {
        const u16 *g = scratch + 3u * REPACK_GROUPS;
        s32 base = (s32)(REPACK_FHD_OFFSET + rec_g0(3) - (used >> 3 & 1u));
        for (l = 7; l <= 8; l++) {
            u16 *o = p1 + l * REPACK_PIXELS;
            s32 dsh = l == 7 ? -REPACK_SHIFT : REPACK_SHIFT;
            u32 me = l == 7 ? REPACK_M7_EVEN : REPACK_M8_EVEN, mo = l == 7 ? REPACK_M7_ODD : REPACK_M8_ODD;
            for (j = 0; j < REPACK_PIXELS; j++) {
                s32 k = (s32)j + dsh - base;
                if (k >= 0 && (u32)k < n[3]) { u64 v = ((u64)g[k] * (j & 1u ? mo : me) + 32768u) >> 16; o[j] = (u16)(v > 65535u ? 65535u : v); }
                else o[j] = (u16)fill[3];
            }
        }
    }
    for (j = REPACK_LINES * REPACK_PIXELS; j < REPACK_ZAF_P1; j++) p1[j] = (u16)F[5];
    return used;
}
