// SPDX-License-Identifier: GPL-2.0-only
/*
 * Phase data for the movie AF in 4K (GR IV 1.20 / 1.21; core/src/fw/gr4v120/aspect/movie4kaf.ts, README.md here).
 *
 * In a live view set up for 4K with the movie AF in the build (the 4K latch of movie4k.ts is then 0x3F: bit 0 4K, bit 1 the phase
 * data handed to the AF, bit 2 the restart rule, bits 2 .. 3 = 3 the position areas' window "B", bit 4 the repack, bit 5 only channel
 * B restarted while recording) this module
 *   - moves the PDSP's position areas into the 4K read-out after MakePos has made them (which 5, `clamp`) and cuts the lines to
 *     those inside the read-out;
 *   - each frame (which 0, at the frame routine's test of the recipe's + 0xBC0, before the camera hands the phase buffer to the AF)
 *     finds which of plane 1's six records are new (one 64-byte window in the middle of each line, against the same buffer the last
 *     time it came round) and rewrites plane 1 in place into the FHD layout the AF reads (repack.c) when record 3 (the middle) is
 *     new; else it clears the AF's 0x6B2C bytes, so that an old round gives no result. The byte `fresh_out` (the movie AF reads it)
 *     is 1 for a repacked round, else 0;
 *   - after each frame's set-up of the phase write channels (which 15) starts channel B again when it has stopped while recording
 *     (from the 5th call of a recording; given up after 10 starts in a row without effect), and at the 8th standby call after a
 *     recording starts once each channel that had an error in that recording (which 16, the SEN DMA error, notes the channel).
 * In every other live view (FHD, the still view, 4K without the movie AF) it writes nothing.
 *
 * Entry movie4kaf(ctx, which, a, b):
 *   which 0: the frame routine's test (a = live view process object, b = recipe);
 *   which 5: MakePos has written a PDSP mode 0 position set-up at a (b = the map's parameters);
 *   which 15: after the frame's phase write channel set-up;
 *   which 16: the SEN DMA error (a = its status; in the camera's interrupt handler: RAM and two register reads only).
 * The live view start (the generation word, the byte) and the CafProcess object (st->caf) are written by the stubs.
 * Position independent, no data section, no library calls.
 */
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef u32 uptr;
typedef int s32;
u32 repack4k(u16 *p1, u16 *scratch, u32 swap, u32 nw);   /* repack.c, included at the end of this file */

#define MAGIC 0x46413446u        /* "F4AF" */
#define RAM_LO 0x55000000u
#define RAM_HI 0x80000000u
#define ROM_LO 0x53000000u
#define ROM_HI 0x54400000u      /* below both releases' official end (1.20 0x5440B600, 1.21 0x5440CE00) */

struct ctx {
    u32 magic;
    struct state *st;                    /* the state below, zero at start-up (before the camera's heap) */
    const u8 *latch;                     /* the 4K latch of this live view (movie4k.ts) */
    u8 *fresh_out;                       /* "this frame's plane 1 is new and repacked": the movie AF's ZAF flag */
    u8 *(*timer_holder)(void);           /* the elapsed timer: its holder (+ 0xC the timer), its raw tick, microseconds between two ticks */
    u32 (*tick)(void *);
    u32 (*elapsed)(void *, u32, u32, u32);
    u8 *(*cache_obj)(void);              /* the cache maintenance object and its clean + invalidate of a range (the frame routine runs */
    void (*cache_op)(u8 *, uptr, u32);   /*   it on the phase block right after this module's call) */
    const u32 *pdsp_flag;                /* the CapturePpuPdspService holder: initialised flag (bit 0), the holder (+ 8 the service) */
    const u8 *pdsp_object;
    u32 phase_mul;                       /* the phase buffers are phase_mul x [lvbm + 0x220] x [lvbm + 0x25C] bytes (official 10) */
};

#define WINS 16u
struct state {                           /* AREA_BYTES (movie4kaf.ts): zero at start-up */
    u32 generation;                      /* live views started (the start stub counts them) */
    uptr caf;                            /* the CafProcess object (its periodic function's stub) */
    u32 last_gen, frames;                /* the live view the frames are counted in; this live view's frames */
    u32 w_gen;                           /* last_gen + 1 once a frame of this live view was seen: the words below are this live view's */
    u32 mvf, mvinfo, saw, fl;            /* the frame of a movie scene (0: not), scene | recording << 16; the frame which 15 ran; bit 0 recording */
    u32 recat, recend, gapus;            /* the frame a recording began / ended; the gap before this frame (us) */
    u32 errch, pend, fails, stop;        /* this recording: channels with an error; a start written at the last call; starts in a row without
                                            effect (a byte a channel); given up */
    u32 t_gen, t_last;                   /* the frame timer: the live view + 1, the last frame's tick */
    u32 p_gen, seen;                     /* the phase pass: the live view + 1, the blocks used once in it */
    u32 rt_gen, rt_frame, rt_info, rt_lo; /* the last phase pass: live view + 1, frame, scene | 4K AF << 8, plane 1's new windows */
    uptr lvbm;                           /* the live view buffer manager of the last frame with phase data */
    u32 tails;                           /* a phase pass has seen buffers of phase_mul's size */
    u32 prev[5 * WINS];                  /* each block's window sums the last time */
};
typedef char state_fits[sizeof(struct state) <= 0x200u ? 1 : -1];

static u32 ok(uptr p, u32 n) { return !(p & 3) && ((p >= RAM_LO && p <= RAM_HI - n) || (p >= ROM_LO && p <= ROM_HI - n)); }
static u32 rd32(uptr p) { return *(const u32 *)p; }
static u8 rd8(uptr p) { return *(const u8 *)p; }
static u32 word(uptr p, u32 o) { return p && ok(p + o, 4) ? rd32(p + o) : 0; }
static u32 io(uptr a) { return *(volatile const u32 *)a; }
static void io_w(uptr a, u32 v) { *(volatile u32 *)a = v; }
static u32 sum64(uptr q) { u32 k, v = 0; for (k = 0; k < 64; k += 4) v = (v << 1 | v >> 31) + rd32(q + k); return v; }
static uptr block_of(uptr lvbm, u32 k) { return rd32(lvbm + 0x68 + 4 * k); }
static u32 phase_size(const struct ctx *c, uptr lvbm)
{
    u32 n;
    if (!lvbm || !ok(lvbm + 0x220, 4) || !ok(lvbm + 0x25c, 4)) return 0;
    n = c->phase_mul * (u32)*(const u16 *)(lvbm + 0x220) * (u32)*(const u16 *)(lvbm + 0x25c);
    return n && n <= 0x200000u && !(n & 3) ? n : 0;
}

#define AF_ROW(l) (((l) & 0x1fu) == 0x1fu)   /* a live view set up for 4K with the phase data, the repack and the restart rule */
#define TAIL 0x60000u                         /* the phase blocks past the official size: block 4's holds the repack's scratch */
#define REPACK_SCRATCH 9600u
#define HEAD_MAX 32u
#define PWCH(i) (0x2800cc00u + 0x100u * (i))  /* plane 1's phase write channels A, B: + 0 the trigger (bits 0 .. 1: 3 running), + 0x1C the address */
#define P2M(i) (0x2800c400u + 0x100u * (i))   /* their P2M units (+ 0: bits 0 .. 1, 3 running) */
#define REC_WAIT 5u                           /* no start in a recording's first calls (the camera's own start of the recording) */
#define FAILS_MAX 10u
#define SB_CALL 8u                            /* the standby start: the 8th standby call after a recording */
#define GAP_MIN 25000u                        /*   and only when the gap before that call was 1 or 2 frames (us) */
#define GAP_MAX 70000u

/* The position areas (MakePos's output for PDSP mode 0, the 4K read-out, before UpdatePos writes it): an area that reaches past the
   read-out's width is put inside it, 2 columns before the phase sites' grid (432 + 12 k from the read-out's first column; camera test K
   kept the unit writing with it), its width a multiple of 12 up to the read-out's end; the lines cut to those inside the read-out. */
#define SAMPLE_PX 12u
static void clamp(const struct ctx *c, uptr dst, uptr param)
{
    u32 k, xs, w, rows, lines0;
    uptr cis = 0, svc = 0, t = 0, t0c = 0;
    if (param && ok(param + 0x18c, 4)) cis = word(param, 4 * (0x32 + rd8(param + 0x18c)));
    if (!dst || !ok(dst, 0x3a8)) return;
    if (!cis || !ok(cis + 0x18, 8)) return;
    xs = *(const u16 *)(cis + 0x18); w = *(const u16 *)(cis + 0x1a); rows = *(const u16 *)(cis + 0x1e);
    if (w < 1024 || w > 6240 || xs + w > 6240 || rows < 256) return;
    for (k = 0; k < 16; k++) {
        u16 *a = (u16 *)(dst + 6 + 0x1a * k);
        u32 x = a[0], n = a[1], s, e, base;
        if (n && x + n > w && !(x + n <= xs || x >= xs + w)) {
            base = x >= 2 ? x - 2 : x;
            s = base < xs ? base + SAMPLE_PX * ((xs - base + SAMPLE_PX - 1) / SAMPLE_PX) : base;
            e = x + n < xs + w ? x + n : xs + w;
            n = e > s ? (e - s) / SAMPLE_PX * SAMPLE_PX : 0;
            if (n) { a[0] = (u16)(s - xs); a[1] = (u16)n; }
        }
    }
    if (c->pdsp_flag && (rd32((uptr)c->pdsp_flag) & 1)) svc = word((uptr)c->pdsp_object, 8);
    if (svc) t = word(svc, 0x1c);                                           /* mode 0's record */
    if (t) t0c = word(t, 0xc);
    lines0 = rd8(dst);
    if (t0c && ok(t0c + 4, 4)) {
        u32 first = *(const u16 *)(dst + 0x3a6), spacing = *(const u16 *)(t0c + 6) + 1u, inside;
        if (first < rows && spacing > 1) {
            inside = (rows - 1 - first) / spacing + 1;
            if (inside < lines0) { *(u8 *)dst = (u8)inside; if (*(u16 *)(dst + 2) > inside) *(u16 *)(dst + 2) = (u16)inside; }
        }
    }
}

/* A frame with phase data (recipe + 0xBC0 = 1) of a movie scene (1 FHD-sized, 2 the 4K read-out) in a 4K AF live view. */
static void phase(const struct ctx *c, struct state *st, uptr recipe, u32 scene)
{
    u32 k, idx = 5, lo = 0, lines, l1, rows, r2, nw = 0, want = 0, rk = 0, seen, trial = scene == 2 && (*c->latch & 2), tails;
    uptr lvbm = word(recipe, 0x330), cur = word(recipe, 0x2f0), two = word(recipe, 0x19ec), o = st->caf, scr = 0;
    u8 *co = 0;
    u32 n, *prev;
    if (st->p_gen != st->last_gen + 1) {                 /* a new live view */
        for (k = 0; k < 5 * WINS; k++) st->prev[k] = 0;
        st->seen = 0; st->p_gen = st->last_gen + 1;
    }
    n = phase_size(c, lvbm);
    if (!n || !cur || !lvbm || !ok(lvbm + 0x68, 20) || !(two > cur) || two - cur >= n) return;
    for (k = 0; k < 5; k++) if (block_of(lvbm, k) == cur) idx = k;
    if (idx > 4) return;
    lines = scene == 2 ? 12u : 15u; l1 = scene == 2 ? 2400u : 1812u;
    rows = scene == 2 ? 48u : 30u; r2 = scene == 2 ? 5440u : 1824u;
    tails = n >= 614400u && ok(block_of(lvbm, 4) + TAIL, 2304u * 48u);
    if (!ok(cur + lines * l1, 64) || !ok(two, rows * r2 + 64)) return;
    if (c->cache_obj && c->cache_op) co = c->cache_obj();
    prev = st->prev + idx * WINS;
    seen = st->seen >> idx & 1; st->seen |= 1u << idx;   /* (a block's first use in the live view has nothing to compare with) */
    for (k = 0; k < lines; k++) {                        /* each window on a 64-byte line of its own, cleaned and invalidated alone */
        uptr a = (cur + k * l1 + l1 / 2) & ~63u;
        u32 v;
        if (co) c->cache_op(co, a, 64);
        v = sum64(a);
        if (seen && v != prev[k]) lo |= 1u << k;
        prev[k] = v;
    }
    st->rt_gen = st->last_gen + 1; st->rt_frame = st->frames;
    st->rt_info = scene | (trial ? 0x100u : 0) | (o && ok(o, 0x6550) && rd8(o + 0x6548) ? 0x10000u : 0);
    st->rt_lo = seen ? lo : 0;
    /* record r (windows 2 r, 2 r + 1; channel A's for even r, B's for odd) is new when both its windows are; record 3 new: repacked
       (records not new flat), else the AF's 0x6B2C bytes cleared.  The records' heads (5 samples near 0 as the unit writes them) are
       checked where their row is new. */
    if (tails) scr = block_of(lvbm, 4) + TAIL;
    if (tails && scene == 2 && AF_ROW(*c->latch) && ok(cur, 28800) && ok(scr, REPACK_SCRATCH)) {
        u32 j;
        rk = 1;
        for (k = 0; k < 6; k++) if ((lo >> (2 * k) & 3) == 3) nw |= 1u << k;
        if (!seen) nw = 0;
        if (co) c->cache_op(co, cur, 28800);
        if (nw >> 3 & 1) {
            want = 1;
            for (k = 0; k < 6; k++) {                    /* the heads at samples 0, 2363, 4753 + 2390 (k - 2) (repack.c rec_head), each in row k - 1 (0: row 0) */
                u32 hs = k == 0 ? 0u : k == 1 ? 2363u : 4753u + 2390u * (k - 2u);
                if (!(nw >> (k ? k - 1 : 0) & 1)) continue;
                for (j = 0; j < 5; j++) if (*(const u16 *)(cur + 2 * (hs + j)) >= HEAD_MAX) want = 0;
            }
        }
    }
    if (c->fresh_out) *c->fresh_out = trial ? (u8)want : 0;
    if (rk) {
        u32 j;
        if (want) repack4k((u16 *)cur, (u16 *)scr, 0, nw);
        else for (j = 0; j < 0x6b2cu; j += 4) *(u32 *)(cur + j) = 0;
        if (co) c->cache_op(co, cur, 0x6b2c);
        for (k = 0; k < 11; k++) prev[k] = sum64((cur + k * l1 + l1 / 2) & ~63u);
    }
    if (tails) st->tails = 1;
}

static void frame(const struct ctx *c, struct state *st, uptr lvp, uptr recipe)
{
    u32 movie, mode, scene;
    uptr o = st->caf;
    if (st->generation != st->last_gen) { st->last_gen = st->generation; st->frames = 0; }
    st->frames++;
    if (!ok(lvp, 0x9800) || !ok(recipe, 0x1a00)) return;
    movie = rd8(lvp + 0x97a4);
    mode = word(word(lvp, 0x374), 0x974);
    scene = !movie ? 0 : ((*c->latch & 1) && (mode == 5 || mode == 6)) ? 2 : 1;
    if (st->w_gen != st->last_gen + 1) {                 /* a new live view */
        st->mvf = st->mvinfo = st->saw = st->fl = st->recat = st->recend = st->gapus = 0;
        st->errch = st->pend = st->fails = st->stop = 0;
        st->w_gen = st->last_gen + 1;
    }
    if (scene) {
        st->mvf = st->frames;
        st->mvinfo = scene | (o && ok(o, 0x6550) && rd8(o + 0x6548) ? 0x10000u : 0);
    } else st->mvf = 0;
    if (rd8(recipe + 0xbc0) == 1 && scene && AF_ROW(*c->latch)) { st->lvbm = word(recipe, 0x330); phase(c, st, recipe, scene); }
    else if (c->fresh_out) *c->fresh_out = 0;
}

static void after_pwsa(const struct ctx *c, struct state *st)
{
    u32 trg[2], pm[2], i, b4 = 0xf, b5 = 0xf, rec, rise, fall, lt, since, sbcall;
    uptr pwsa4, pwsa5, lvbm = st->lvbm;
    if (st->w_gen != st->last_gen + 1 || !st->mvf || st->mvf != st->frames || st->saw == st->frames) return;   /* (a movie frame; once) */
    st->saw = st->frames;
    rec = st->mvinfo >> 16 & 1; lt = *c->latch;
    rise = rec && !(st->fl & 1); fall = !rec && (st->fl & 1);
    st->fl = (st->fl & ~1u) | rec;
    if (rise) { st->errch = st->pend = st->fails = st->stop = 0; st->recat = st->frames; }
    if (fall) st->recend = st->frames;
    since = (st->frames - st->recat) & 0xfffff;
    sbcall = !rec && st->recend && ((st->frames - st->recend) & 0xfffff) == SB_CALL;
    if (st->rt_gen != st->last_gen + 1 || st->rt_frame != st->frames) return;      /* (no phase data this frame) */
    if ((st->rt_info & 0x1ffu) != 0x102u || !(lt & 4)) return;                     /* (the 4K read-out, a 4K AF live view) */
    for (i = 0; i < 2; i++) { trg[i] = io(PWCH(i)); pm[i] = io(P2M(i)); }
    pwsa4 = io(PWCH(0) + 0x1c); pwsa5 = io(PWCH(1) + 0x1c);
    if (st->tails && lvbm && ok(lvbm + 0x68, 20)) {      /* which phase block each channel writes (B: + 0x12C0) */
        u32 k;
        for (k = 0; k < 5; k++) { if (block_of(lvbm, k) == pwsa4) b4 = k; if (block_of(lvbm, k) + 0x12c0u == pwsa5) b5 = k; }
    }
    for (i = 0; i < 2; i++) {
        u32 m = i ? 0xcccu : 0x333u, sh = 8 * i, f = st->fails >> sh & 0xff, x, blk = i ? b5 : b4;
        uptr pw = PWCH(i);
        if (rec) {
            if (st->pend >> i & 1) {                     /* a start at the last call: did the channel run and its windows come new? */
                st->pend &= ~(1u << i);
                f = (trg[i] & 3) != 3 && !(st->rt_lo & m) ? (f < 255 ? f + 1 : 255) : 0;
                st->fails = (st->fails & ~(0xffu << sh)) | f << sh;
            }
            if (since < REC_WAIT || (st->stop >> i & 1) || (!i && (lt & 0x20)) || (trg[i] & 3) == 3) continue;   /* (bit 5: A never while recording) */
            if (f >= FAILS_MAX) { st->stop |= 1u << i; continue; }
            if (blk > 4) continue;                       /* (not at a phase block) */
            x = io(pw); io_w(pw, (x & ~3u) | 1u); (void)io(pw);                     /* (the camera's ProWriteDma::Start) */
            st->pend |= 1u << i;
        } else if (sbcall && (st->errch >> i & 1)) {
            if ((trg[i] & 3) == 3 || (pm[i] & 3) != 3 || blk > 4 || st->gapus < GAP_MIN || st->gapus >= GAP_MAX) continue;
            x = io(pw); io_w(pw, (x & ~3u) | 1u); (void)io(pw);
        }
    }
}

static u32 __attribute__((noinline)) dispatch(const struct ctx *c, u32 which, uptr a, uptr b);
static u32 __attribute__((noinline)) err16(const struct ctx *c, u32 a);
/* the entry (offset 0): which 16 (the camera's interrupt handler) goes to its own small function, so that interrupt context never takes
   the frame of the rest; both are tail calls */
u32 movie4kaf(const struct ctx *c, u32 which, uptr a, uptr b)
{
    if (!c || c->magic != MAGIC || !c->st) return 0;
    if (which == 16) return err16(c, a);
    return dispatch(c, which, a, b);
}

static u32 __attribute__((noinline)) dispatch(const struct ctx *c, u32 which, uptr a, uptr b)
{
    struct state *st = c->st;
    if (which == 0) {
        u8 *th = c->timer_holder ? c->timer_holder() : 0;
        void *tm = th && ok((uptr)th + 0xc, 4) ? (void *)rd32((uptr)th + 0xc) : 0;
        u32 t0 = tm ? c->tick(tm) : 0, gap = 0, g;
        frame(c, st, a, b);
        if (tm) {
            g = st->last_gen + 1;
            if (st->t_gen != g) { st->t_gen = g; st->t_last = 0; }
            else gap = c->elapsed(tm, st->t_last, t0, 0);
            st->gapus = gap;
            st->t_last = t0;
        }
    }
    else if (which == 5) clamp(c, a, b);
    else if (which == 15) after_pwsa(c, st);
    return 0;
}

/* the SEN DMA error (status a: 0x1010 channel A, 0x2020 B), noted while recording */
static u32 __attribute__((noinline)) err16(const struct ctx *c, u32 a)
{
    struct state *st = c->st;
    if (st->w_gen == st->last_gen + 1 && (st->mvinfo >> 16 & 1)) st->errch |= (a & 0x1010u ? 1u : 0) | (a & 0x2020u ? 2u : 0);
    return 0;
}

#include "repack.c"
typedef char repack_scratch[REPACK_SCRATCH == 6u * REPACK_GROUPS * 2u ? 1 : -1];
