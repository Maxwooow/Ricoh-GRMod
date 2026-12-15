/* SPDX-License-Identifier: GPL-2.0-only
 * Host test of flttl.c's logic (64-bit build, -DFLTTL_HOST: pointer fields at twice the camera's offsets).
 * cc -O1 -DFLTTL_HOST -Wall -o host_test host_test.c -lm && ./host_test [LOGS.bin]
 * Plays five shots (see `shots`) on a 16 x 16 block grid and checks every result against a plain floating point
 * calculation of the same definition; the five logs, as they went to the card, are written to LOGS.bin for test_arm.py
 * to compare with the ARM build byte for byte. Then the same five shots on the camera's 64 x 64 grid. */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "flttl.c"

static u32 now_us, allocs, opens, writes, closes;
static struct log written;
static char written_name[32];
static u8 timer[16], timer_holder_obj[64], flash_obj[0x100], flash_holder_obj[64], record[0x600], ae_holder_obj[64];
static u8 fs_obj[16], file_holder_obj[64], vt[0x100];
static u8 fs_snap[0x600];   /* the AE's settings snapshot FS at object + 0x20 (version 10) */
static u32 pl_mem[128];    /* subject recognition's struct pl_static */
static u8 *result, set[0x300], object[0x2a00], lvx[0x100], calc[0x40], settings_holder_obj[64], settings_obj[8];
static u32 rawdata[64 * 64 * 5], flash_mode_now;
static u8 *t_settings_holder(void) { return settings_holder_obj; }
static u32 t_flash_mode(void *s) { return s == settings_obj ? flash_mode_now : 99; }
static void *t_alloc(u32 n) { allocs++; void *p = malloc(n); memset(p, 0xaa, n); return p; }
static u8 *t_timer_holder(void) { return timer_holder_obj; }
static u32 t_tick(void *t) { (void)t; return 0x80000000u - now_us * 27u; }                  /* a down counter, 27 per microsecond */
/* as the camera's 0x5391ca74: two equal counts are a whole period apart, not 0 */
static u32 t_elapsed(void *t, u32 a, u32 b, u32 unit) { (void)t; (void)unit; return a == b ? 66700000u : (a - b) / 27u; }
static u8 *t_flash_holder(void) { return flash_holder_obj; }
static u8 *t_file_holder(void) { return file_holder_obj; }
static u8 *t_ae_holder(void) { return ae_holder_obj; }
static u32 t_open(u8 *fs, const char *name, u32 z, u32 *h, u32 z2) { (void)fs; (void)z; (void)z2; opens++; strcpy(written_name, name); *h = 77; return 1; }
static u32 written_blocks[3 * MAX_BLOCKS], block_writes;
static u32 t_write(u8 *fs, u32 h, const void *b, u32 n, u32 z)
{
    (void)fs; (void)z;
    if (h == 77 && n == sizeof written) { memcpy(&written, b, n); writes++; }
    if (h == 77 && n == sizeof written_blocks) { memcpy(written_blocks, b, n); block_writes++; }
    return n;
}
static u32 t_close(u8 *fs, u32 h, u32 z) { (void)fs; (void)z; if (h == 77) closes++; return 1; }
#define PUT(base, off, value) (*(uptr *)((u8 *)(base) + (off)) = (uptr)(value))
static int fails;
#define CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); fails++; } } while (0)
static u32 bits(float f) { u32 b; memcpy(&b, &f, 4); return b; }
static float flt(u32 b) { float f; memcpy(&f, &b, 4); return f; }

/* distance mm, the camera's Dv, scene Ev, live view time, gain, X, what the pre-emission adds (pattern), expected level, flags */
static const struct shot { u32 mm; float dv, ev; u32 t_us, gain; float x; int pattern; u32 level, flags; } shots[5] = {
    {1200, 0.526f, 5.0f, 16000, 4096, 3.0f, 1, 60, F_PRE | F_MEASURED | F_VALID | F_APPLIED},                /* centre quarter lit */
    {400, -2.64f, 6.5f, 8000, 2048, 0.5f, 2, 42, F_PRE | F_MEASURED | F_VALID | F_APPLIED},                  /* a band of rows lit */
    {3000, 3.17f, 4.0f, 16000, 8192, 5.0f, 3, 0x40, F_PRE | F_MEASURED | F_VALID | F_APPLIED | F_SATURATED}, /* centre clipped */
    {2000, 2.0f, 5.0f, 16000, 4096, 4.0f, 4, 0x40, F_PRE | F_MEASURED | F_NO_RESPONSE},                         /* nothing came back */
    {9000, 6.34f, 5.0f, 16000, 4096, 6.5f, 5, 0x40, F_PRE | F_MEASURED | F_VALID | F_APPLIED | F_LOWER},        /* much nearer than focused */
};

/* green per pixel above black */
static u32 pixel(int pattern, int lit, u32 row, u32 col, u32 rows, u32 columns)
{
    u32 v = 200 + (row * 7 + col * 3) % 16;
    int centre = row >= rows / 4 && row < rows * 3 / 4 && col >= columns / 4 && col < columns * 3 / 4;
    if (!lit) return v;
    switch (pattern) {
    /* what the pre-emission adds goes with distance and reflectance: outside the centre it varies from block to block
       (a change of exposure would multiply every block alike, uniform() in flttl.c) */
    case 1: return v + (centre ? 600 : 10 + (row * 13 + col * 7) % 80);
    case 2: return v + (row >= rows / 4 && row < rows * 5 / 8 ? 400 : 0);
    case 3: return v + (centre ? 3800 : 10 + (row * 13 + col * 7) % 80);
    case 5: return v + 800 + (row * 13 + col * 7) % 1400;
    case 4: return v + 5;
    case 6: return v + (row == rows / 2 && col % 5 == 0 ? 3000 : 0);   /* no pre-emission, a few blocks changed a lot */
    case 7: return v + (row < rows / 4 && col % 4 == 0 ? 80 : 0);      /* a quarter of the blocks of some rows, 10 % of the scene over those rows */
    default: return v;
    }
}

static void fill(int pattern, int lit, u32 rows, u32 columns)
{
    u32 row, col;
    for (row = 0; row < rows; row++)
        for (col = 0; col < columns; col++) {
            u32 g = pixel(pattern, lit, row, col, rows, columns), *q = rawdata + row * 5 * columns + columns + 4 * col;
            rawdata[row * 5 * columns + col] = row * col;
            q[0] = 100;
            q[1] = 100 * (256 + g / 2);
            q[2] = 100 * (256 + g);
            q[3] = 100 * (256 + g / 3);
        }
}

static int down(const void *a, const void *b) { double x = *(const double *)a, y = *(const double *)b; return x < y ? 1 : x > y ? -1 : 0; }

/* the definition, in floating point: Dv from the two frames */
static double reference(const struct shot *t, u32 rows, u32 columns, int *clipped)
{
    static double gain[4096];
    double row_gain[64], max_row = 0, a = 0, f = 0, top;
    u32 row, col, n = 0, k, sat = 0;
    for (row = 0; row < rows; row++) {
        row_gain[row] = 0;
        for (col = 0; col < columns; col++) {
            a += pixel(t->pattern, 0, row, col, rows, columns);
            row_gain[row] += pixel(t->pattern, 1, row, col, rows, columns) - pixel(t->pattern, 0, row, col, rows, columns);
        }
        if (row_gain[row] > max_row) max_row = row_gain[row];
    }
    for (row = 0; row < rows; row++)
        if (max_row > 0 && row_gain[row] >= max_row / 4)
            for (col = 0; col < columns; col++) gain[n++] = pixel(t->pattern, 1, row, col, rows, columns) - pixel(t->pattern, 0, row, col, rows, columns);
    qsort(gain, n, sizeof *gain, down);
    k = n / 4 ? n / 4 : 1;
    top = n ? gain[k - 1] : 0;
    for (k = 0; k < n && gain[k] >= top * 0.97; k++) { f += gain[k]; sat += gain[k] + 200 >= 2976; } /* the module takes whole bins */
    *clipped = k && sat * 4 > k;
    if (!k || f <= 0) return 1e9;
    return (t->level - 52.0) / 8 + log2(1e6 / t->t_us) - t->ev - log2((f / k) / (a / (rows * columns))) - (*clipped ? 1 : 0);
}


/* ---- version 10: target boxes ---- */

/* per-pixel green above black of the three frames: before, the first after the pulse (fl), the second (other) */
static u32 px_pre[MAX_BLOCKS], px_fl[MAX_BLOCKS], px_ot[MAX_BLOCKS], pix_count = 100;
/* run_px's variations: something between the two frames before; the pulse fired from inside the second one's target();
   X asked for between the two frames after (and what the record said then); another gain for fl, another time for other */
static void (*between_pre)(void);
static u32 race_pulse, probe_mid, mid_x, mid_path, mid_void, fl_gain_set, ot_t_set;
static const struct ctx *run_ctx;
static void fire_pulse(void) { if (race_pulse) { race_pulse = 0; now_us += 1000; flttl(run_ctx, 1, 0, 0); } }

static void fill_px(const u32 *px, u32 rows, u32 columns)
{
    u32 row, col;
    for (row = 0; row < rows; row++)
        for (col = 0; col < columns; col++) {
            u32 g = px[row * columns + col], *q = rawdata + row * 5 * columns + columns + 4 * col;
            rawdata[row * 5 * columns + col] = row * col;
            q[0] = pix_count;
            q[1] = pix_count * (256 + g / 2);
            q[2] = pix_count * (256 + g);
            q[3] = pix_count * (256 + g / 3);
        }
}

static void w32(u8 *p, u32 o, u32 v) { memcpy(p + o, &v, 4); }
static void fs_clear(void) { memset(fs_snap, 0, sizeof fs_snap); *(u16 *)(fs_snap + FS_FOCUS) = 1; }
static void fs_selected(u32 on, u32 w, u32 h, u32 x, u32 y) { w32(fs_snap, FS_SELECTED_ON, on); w32(fs_snap, FS_SELECTED, w); w32(fs_snap, FS_SELECTED + 4, h); w32(fs_snap, FS_SELECTED + 8, x); w32(fs_snap, FS_SELECTED + 12, y); }
static void fs_entry(u32 i, u32 valid, u32 w, u32 h, u32 x, u32 y)
{
    u8 *e = fs_snap + FS_TABLE + FS_ENTRY * i;
    w32(e, 0, w); w32(e, 4, h); w32(e, 8, x); w32(e, 12, y); w32(e, FS_VALID, valid);
}
static void pl_set(u32 id, u32 tick, u32 used, u32 gated, u32 w, u32 h, u32 x, u32 y)
{
    memset(pl_mem, 0, sizeof pl_mem);
    pl_mem[PL_BOX_ID] = id; pl_mem[PL_BOX_TICK] = tick; pl_mem[PL_USED_ID] = used; pl_mem[PL_GATED] = gated;
    pl_mem[PL_ROI] = w; pl_mem[PL_ROI + 1] = h; pl_mem[PL_ROI + 2] = x; pl_mem[PL_ROI + 3] = y;
}
/* a box of whole blocks: columns c0..c1, rows r0..r1 of a grid of `columns` x `rows` */
static void blocks_box(u32 *b, u32 c0, u32 c1, u32 r0, u32 r1, u32 columns, u32 rows)
{
    b[0] = (c1 + 1 - c0) * UI_W / columns; b[1] = (r1 + 1 - r0) * UI_H / rows; b[2] = c0 * UI_W / columns; b[3] = r0 * UI_H / rows;
}

struct fshot { u32 mm; float dv, ev; u32 t_us, gain; float x; };
static const struct fshot fdefault = {1200, 0.526f, 6.0f, 16000, 4096, 3.0f};

/* one shot from px_pre / px_fl / px_ot: the frames as in `shots` (two before, the pulse, fl, other); returns X */
static u32 run_px(const struct ctx *c, u32 t0, const struct fshot *t, u32 rows, u32 columns)
{
    u32 level, x_out, files = writes, race = race_pulse;
    *(u16 *)result = (u16)columns; *(u16 *)(result + 2) = (u16)rows;
    *(u32 *)(record + 0x584) = t->mm; *(u32 *)(record + 0x84) = bits(t->dv); *(u32 *)(record + 0x140) = bits(t->ev);
    *(u32 *)(record + 0x64) = bits(t->ev + 1); *(u32 *)(lvx + 0xa0) = t->t_us; *(u32 *)(lvx + 0x9c) = t->gain;
    flash_obj[0x77] = 1; flash_obj[0x84] = 0;
    fill_px(px_pre, rows, columns);
    now_us = t0; flttl(c, 0, (uptr)object, 0);
    if (between_pre) between_pre();
    if (race) {   /* the pulse hook (another task) runs while the live view task is inside target() */
        level = flttl(c, 5, 0x40, 0xa);
        flash_obj[0x6c] = (u8)level; flash_obj[0x84] = (u8)(level - 1);
        run_ctx = c;
        host_between_reads = fire_pulse;
        now_us = t0 + 16000; flttl(c, 0, (uptr)object, 0);
        host_between_reads = 0;
        CHECK(race_pulse == 0 && ((struct state *)*c->slot)->pending);
    } else {
        now_us = t0 + 16000; flttl(c, 0, (uptr)object, 0);
        now_us = t0 + 18000;
        level = flttl(c, 5, 0x40, 0xa);
        flash_obj[0x6c] = (u8)level; flash_obj[0x84] = (u8)(level - 1);
        now_us = t0 + 20000; flttl(c, 1, 0, 0);
    }
    fill_px(px_fl, rows, columns);
    if (fl_gain_set) *(u32 *)(lvx + 0x9c) = fl_gain_set;
    now_us = t0 + 32000; flttl(c, 0, (uptr)object, 0);
    *(u32 *)(lvx + 0x9c) = t->gain;
    if (probe_mid) {
        struct log *g = &((struct state *)*c->slot)->log;
        now_us = t0 + 40000;
        mid_x = flttl(c, 4, bits(t->x), (uptr)calc);
        mid_path = g->path;
        mid_void = g->face_void;
    }
    fill_px(px_ot, rows, columns);
    if (ot_t_set) *(u32 *)(lvx + 0xa0) = ot_t_set;
    now_us = t0 + 48000; flttl(c, 0, (uptr)object, 0);
    *(u32 *)(lvx + 0xa0) = t->t_us;
    now_us = t0 + 200000;
    x_out = flttl(c, 4, bits(t->x), (uptr)calc);
    fill_px(px_pre, rows, columns);
    flash_obj[0x6c] = 60;
    now_us = t0 + 1000000; flttl(c, 0, (uptr)object, 0);
    CHECK(writes == files + 1 && block_writes == writes);
    return x_out;
}

/* the box's Dv' by its definition, in floating point (whole-block boxes; pixel count 100) */
static u32 ref_spread;   /* face_reference(): blocks used that gained a quarter of their mean or more */
static double face_reference(const struct fshot *t, u32 level, u32 rows, u32 columns, int use_other, int *clipped, u32 *lit_blocks)
{
    double row_d[64], max_row = 0, a = 0, d = 0, fs = 0, ps = 0, dv_ev, dv_k, dv;
    u32 row, col, n = 0, nlit = 0, nclip = 0, c0 = written.box_c0, c1 = written.box_c1, r0 = written.box_r0, r1 = written.box_r1, lit[64];
#define GAIN(k) (fmax(0, (double)px_fl[k] - px_pre[k]) + (use_other ? fmax(0, (double)px_ot[k] - px_pre[k]) : 0))
#define CLIPS(k) (px_fl[k] >= FULL || (use_other && px_ot[k] >= FULL))
    for (row = 0; row < rows; row++) {
        row_d[row] = 0;
        for (col = 0; col < columns; col++) {
            u32 k = row * columns + col;
            a += px_pre[k];
            if (CLIPS(k)) continue;   /* clipped blocks are left out of the row sums */
            row_d[row] += GAIN(k);
        }
        if (row_d[row] > max_row) max_row = row_d[row];
    }
    for (row = r0; row <= r1; row++) {   /* reached: a quarter of the largest row, and the row's box blocks 1/8 (1/4) of their level */
        double rg = 0, rp = 0;
        for (col = c0; col <= c1; col++) { rg += GAIN(row * columns + col); rp += px_pre[row * columns + col]; }
        lit[row - r0] = row_d[row] >= max_row / 4 && rg * (use_other ? 4 : 8) >= rp;
    }
    for (row = r0; row <= r1; row++) {
        if (!lit[row - r0]) continue;
        for (col = c0; col <= c1; col++) {
            u32 k = row * columns + col;
            nlit++;
            if (CLIPS(k)) { nclip++; continue; }
            d += GAIN(k);
            n++;
        }
    }
    *clipped = nclip * 4 > nlit;
    *lit_blocks = nlit;
    ref_spread = 0;   /* F from the blocks that gained a quarter of the mean or more */
    for (row = r0; row <= r1; row++) {
        if (!lit[row - r0]) continue;
        for (col = c0; col <= c1; col++) {
            u32 k = row * columns + col;
            if (CLIPS(k) || GAIN(k) * 4 < d / n) continue;
            ref_spread++;
            fs += GAIN(k);
            ps += px_pre[k];
        }
    }
    (void)ps;
    fs /= ref_spread;
    dv_ev = (level - 52.0) / 8 + log2(1e6 / t->t_us) - t->ev - log2(fs / (a / (rows * columns)));
    dv_k = (level - 52.0) / 8 - 3.0 + 0.75 * log2(t->gain / 1024.0) - log2(fs) + FACE_C_Q8 / 256.0;
    dv = dv_k + (dv_ev - dv_k > 1 ? (dv_ev - dv_k - 1) / 2 : dv_ev - dv_k < -1 ? (dv_ev - dv_k + 1) / 2 : 0);
    return dv - (*clipped ? 1 : 0);
#undef GAIN
#undef CLIPS
}

/* the 16 x 16 face shots also run by test_arm.py (same pixels: face blocks 6..9 x 6..9) */
static void face16_pixels(void)
{
    u32 row, col;
    for (row = 0; row < 16; row++)
        for (col = 0; col < 16; col++) {
            u32 k = row * 16 + col, face = row >= 6 && row <= 9 && col >= 6 && col <= 9;
            px_pre[k] = face ? 40 + (row + col) % 8 : 200 + (row * 7 + col * 3) % 16;
            px_fl[k] = px_pre[k] + (face ? 400 : 4);
            px_ot[k] = px_pre[k];
        }
}


/* a 64 x 64 scene: background bg (+ texture), the face (blocks fc0..fc1 x fr0..fr1) face_pre; the pre-emission adds
   face_gain to the face and spill elsewhere, on rows lit0..lit1 - 1 of fl and olit0..olit1 - 1 of other; `clip` of the
   face's 64 blocks (spread evenly) get 3500, clipped (test_arm.py paints the same) */
struct paint { u32 bg, face_pre, face_gain, spill, fc0, fc1, fr0, fr1, lit0, lit1, olit0, olit1, clip; };
static void paint(const struct paint *p)
{
    u32 row, col, i = 0;
    for (row = 0; row < 64; row++)
        for (col = 0; col < 64; col++) {
            u32 k = row * 64 + col, face = row >= p->fr0 && row <= p->fr1 && col >= p->fc0 && col <= p->fc1, gain;
            /* the face's level varies from block to block by half to 1.4 times and the spill by a quarter to 1.7 times (by column: the same in every row), so
               that the blocks' ratios spread as a pre-emission's do (uniform() in flttl.c) */
            px_pre[k] = face ? p->face_pre * (8 + (row * 5 + col * 3) % 16) / 16 + (row + col) % 8 : p->bg + (row * 7 + col * 3) % 16;
            gain = face ? ((i++ * p->clip) % 64 < p->clip ? 3500u : p->face_gain) : p->spill * (4 + (col * 7) % 24) / 16;
            px_fl[k] = px_pre[k] + (row >= p->lit0 && row < p->lit1 ? gain : 0);
            px_ot[k] = px_pre[k] + (row >= p->olit0 && row < p->olit1 ? gain : 0);
        }
}
#define PAINT(p) paint(&(p))
static const struct paint A1 = {150, 30, 300, 3, 28, 35, 20, 27, 0, 64, 0, 0, 0};
/* the same split over two frames: rows 0..31 in fl, 32..63 in other, the face across (test_arm.py's shot 11) */
static const struct paint SPLIT = {150, 30, 300, 3, 28, 35, 28, 35, 0, 32, 32, 64, 0};

/* multiplicative noise per block, +-p (in 1/1000), from a fixed sequence */
static u32 noise_state = 12345;
static u32 noisy(u32 v, u32 p)
{
    s32 r;
    noise_state = noise_state * 1103515245u + 12345u;
    r = (s32)((noise_state >> 8) % 2001u) - 1000;
    return (u32)((s64)v * (1000000 + (s64)r * p) / 1000000);
}

static void move_roi(void) { pl_mem[PL_ROI + 2] += 4 * 46080u; }   /* the AF task writing another box under the same id and tick */
static u8 torn_flip;
static void tear(void) { if (torn_flip) fs_snap[FS_SELECTED] ^= 1; } /* every time: the two reads always differ */

int main(int argc, char **argv)
{
    uptr slot = 0;
    struct ctx c = {0, &slot, t_alloc, t_timer_holder, t_tick, t_elapsed, t_flash_holder, t_file_holder, t_ae_holder, t_settings_holder, t_flash_mode, pl_mem};
    u32 i, pass, n, applied = 0;
    FILE *out = argc > 1 ? fopen(argv[1], "wb") : 0;

    result = calloc(1, 0x2e030);
    PUT(timer_holder_obj, P(0xc), timer); *(u32 *)(timer + 8) = 0xffffffffu;
    PUT(flash_holder_obj, P(0x10), flash_obj); flash_obj[0x14] = 0x10; for (i = 0; i < 32; i++) flash_obj[0x6c + i] = (u8)(i + 1);
    PUT(ae_holder_obj, P(8), record); *(u16 *)(record + 0x3e) = 0x10;
    PUT(file_holder_obj, P(0x14), fs_obj); PUT(fs_obj, 0, vt);
    PUT(vt, P(0x20), t_open); PUT(vt, P(0x2c), t_write); PUT(vt, P(0x24), t_close);
    PUT(object, P(8), set); PUT(set, P(8), result); PUT(object, P(0x1474), lvx); PUT(calc, P(0x18), record); PUT(object, P(0x20), fs_snap);
    *(u32 *)(object + P(0x1488)) = bits(3.0f); *(u32 *)(set + P(0x94)) = 1024; *(u32 *)(set + P(0x12c)) = bits(0.25f);
    PUT(result, RAW_POINTER, rawdata); PUT(settings_holder_obj, P(4), settings_obj);
    for (i = 0; i < 4; i++) *(u16 *)(result + BLACKS + 2 * i) = 256;

    /* the conversions */
    CHECK(log2q8(0, 1) == 0 && log2q8(0, 2) == 256 && log2q8(0, 1024) == 2560 && log2q8(1, 0) == 32 * 256 && log2q8(0, 0) == 0);
    for (i = 1; i < 2000000u; i += 1 + i / 7) CHECK(abs(log2q8(0, i) - (s32)floor(log2((double)i) * 256)) <= 1);
    for (i = 1; i < 4000; i += 13) CHECK(abs(log2q8(i, 0x80000000u) - (s32)floor(log2((double)i * 4294967296.0 + 2147483648.0) * 256)) <= 1);
    CHECK(f2q8(bits(1.0f)) == 256 && f2q8(bits(-2.5f)) == -640 && f2q8(bits(0.0f)) == 0 && f2q8(bits(1e-9f)) == 0 && f2q8(bits(100.75f)) == 25792 && f2q8(bits(1e12f)) == 0x7fffffff);
    for (i = 0; i < 6000; i++) { s32 q = (s32)i * 37 - 100000; CHECK(flt(q8tof(q)) == q / 256.0f && f2q8(q8tof(q)) == q); }

    flttl(&c, 1, 0, 0);                                             /* a pulse before any frame: no state yet, ignored */
    CHECK(slot == 0 && allocs == 0);
    CHECK(flttl(&c, 4, bits(3.0f), (uptr)calc) == bits(3.0f) && flttl(&c, 5, 0x40, 0xa) == 0x40 && flttl(&c, 3, 0x20, 0) == 0x20);
    flash_obj[0x14] = 0;                                            /* no flash attached: nothing */
    *(u16 *)result = 16; *(u16 *)(result + 2) = 16;
    flttl(&c, 0, (uptr)object, 0);
    CHECK(slot == 0 && allocs == 0);
    flash_obj[0x14] = 0x10;
    for (i = 0; i < 4; i++) {                                       /* the "free live view" delay: only GF-2 and a red-eye mode */
        flash_mode_now = i;
        CHECK(flttl(&c, 2, 0, 0) == (i == 1 || i == 3 ? 150u : 0u));
    }
    flash_obj[0x14] = 2; flash_mode_now = 1;
    CHECK(flttl(&c, 2, 0, 0) == 0);
    flash_obj[0x14] = 0x10;

    flash_mode_now = 0;                                             /* a flash mode without red-eye reduction: frames are not kept */
    *(u32 *)(lvx + 0xa0) = 16000;
    fill(1, 0, 16, 16);
    now_us = 500000; flttl(&c, 0, (uptr)object, 0);
    CHECK(slot != 0 && allocs == 1 && ((struct state *)slot)->have_pre == 0);
    flash_mode_now = 3;
    now_us = 516000; flttl(&c, 0, (uptr)object, 0);
    CHECK(((struct state *)slot)->have_pre == 1);

    for (pass = 0; pass < 2; pass++) {
        u32 rows = pass ? 64 : 16, columns = pass ? 64 : 16;
        *(u16 *)result = (u16)columns; *(u16 *)(result + 2) = (u16)rows;
        for (n = 0; n < 5; n++) {
            const struct shot *t = &shots[n];
            u32 t0 = 1000000u + (pass * 12 + n) * 3000000u, x_out, files = writes;
            int clipped;
            double want, got;
            *(u32 *)(record + 0x584) = t->mm; *(u32 *)(record + 0x84) = bits(t->dv); *(u32 *)(record + 0x140) = bits(t->ev);
            *(u32 *)(record + 0x64) = bits(t->ev + 1); *(u32 *)(lvx + 0xa0) = t->t_us; *(u32 *)(lvx + 0x9c) = t->gain;
            flash_obj[0x77] = 1; flash_obj[0x84] = 0;
            fill(t->pattern, 0, rows, columns);
            now_us = t0; flttl(&c, 0, (uptr)object, 0);
            now_us = t0 + 16000; flttl(&c, 0, (uptr)object, 0);
            CHECK(slot != 0 && allocs == 1);
            now_us = t0 + 18000;
            CHECK(flttl(&c, 5, 70, 3) == 70 && flttl(&c, 5, 0x30, 0xa) == 0x30);   /* not the pre-emission; not the camera's 0x40 */
            CHECK(flttl(&c, 5, 0x40, 0xa) == t->level);
            flash_obj[0x6c] = (u8)t->level; flash_obj[0x84] = (u8)(t->level - 1);
            CHECK(flttl(&c, 4, bits(t->x), (uptr)calc) == bits(t->x));          /* before the pulse: X as it is */
            now_us = t0 + 20000; flttl(&c, 1, 0, 0);
            now_us = t0 + 30000;
            CHECK(flttl(&c, 3, 0x20, 0) == 0x21 && flttl(&c, 3, 0x21, 0) == 0x21);  /* "not ready" after the pulse is not taken */
            CHECK(flttl(&c, 4, bits(t->x), (uptr)calc) == bits(t->x));          /* nothing measured yet */
            fill(t->pattern, 1, rows, columns);
            now_us = t0 + 32000; flttl(&c, 0, (uptr)object, 0);
            fill(t->pattern, 0, rows, columns);
            now_us = t0 + 48000; flttl(&c, 0, (uptr)object, 0);                 /* the next frame, without: does not replace it */
            now_us = t0 + 200000;
            x_out = flttl(&c, 4, bits(t->x), (uptr)calc);
            CHECK(flttl(&c, 4, bits(t->x), (uptr)calc) == x_out);
            now_us = t0 + 700000;
            CHECK(flttl(&c, 3, 0x20, 0) == 0x20);                               /* 600 ms later it is taken */
            flash_obj[0x6c] = 60;
            now_us = t0 + 1000000; flttl(&c, 0, (uptr)object, 0);               /* live view is back: the file */
            CHECK(writes == files + 1 && opens == writes && closes == writes);
            CHECK(written.magic == LOG_MAGIC && written.version == VERSION && written.size == sizeof written && written.pulses == (pass ? 12 : 0) + n + 1);
            CHECK(written.flags == t->flags);
            CHECK(written.pre_level == t->level && written.pre_sent == t->level - 1 && written.distance_mm == t->mm);
            CHECK(written.columns == columns && written.rows == rows && written.count0 == 100 && written.black == 256);
            CHECK(written.pre_t_us == t->t_us && written.fl_t_us == t->t_us && written.pre_gain == t->gain && written.base_gain == 1024);
            CHECK(written.pre_age_us == 4000 && written.fl_after_us == 12000 && written.frames_after == 2 && written.held == 1 && written.held_first_us == 10000);
            CHECK(written.flash_at_pulse[0] == t->level && written.flash_at_write[0] == 60 && written.ev_bits == bits(t->ev) && written.rec64_bits == bits(t->ev + 1));
            CHECK(written.pulse_to_write_us == 980000 && written.av_lv_bits == bits(3.0f) && written.bv_set_bits == bits(0.25f));
            {   /* version 6: the level's X, the gain of all lit blocks, the 8 x 8 picture of both frames */
                double x = 2 * log2(t->mm / 1000.0) + 3.0 - log2(t->gain / 1024.0), all = 0, cp = 0, cf = 0;
                u32 r, k2, lit0 = t->pattern <= 3 ? rows / 4 : 0, lit1 = t->pattern == 2 ? rows * 5 / 8 : t->pattern <= 3 ? rows * 3 / 4 : rows; /* rows the module takes as lit */
                for (r = lit0; r < lit1; r++)
                    for (k2 = 0; k2 < columns; k2++) all += pixel(t->pattern, 1, r, k2, rows, columns) - pixel(t->pattern, 0, r, k2, rows, columns);
                CHECK(fabs(written.pre_x_q8 / 256.0 - x) < 0.02);
                CHECK(fabs((written.l_sum[0] + 4294967296.0 * written.l_sum[1]) / 100 - all) < 1);
                for (r = rows * 3 / 8; r < rows / 2; r++)                         /* cell (3, 5) */
                    for (k2 = columns * 5 / 8; k2 < columns * 6 / 8; k2++) { cp += pixel(t->pattern, 0, r, k2, rows, columns); cf += pixel(t->pattern, 1, r, k2, rows, columns); }
                CHECK(fabs(written.grid_pre[3 * 8 + 5] - cp * 100 / 8192) < 2 && fabs(written.grid_fl[3 * 8 + 5] - cf * 100 / 8192) < 2);
            }
            want = reference(t, rows, columns, &clipped);
            got = written.dv_q8 / 256.0;
            if (t->flags & F_VALID) {
                double delta = want - t->dv;
                CHECK(fabs(got - want) < 0.03);
                CHECK(!!(t->flags & F_SATURATED) == clipped);
                if (delta < -6) delta = -6;
                if (delta > 2) delta = 2;
                CHECK(fabs(flt(x_out) - (t->x + delta)) < 0.03);
                CHECK(written.x_in_bits == bits(t->x) && written.x_out_bits == x_out && written.applied == ++applied);
                CHECK(!!(t->flags & F_LOWER) == (want - t->dv < -6));
            } else {
                CHECK(x_out == bits(t->x) && written.x_out_bits == 0);
            }
            printf("%ux%u shot %u: flags %03x, pre level %u, Dv %.3f (plain calculation %.3f, camera's %.3f), X %.3f -> %.3f\n", columns, rows, n + 1,
                   written.flags, written.pre_level, got, want, t->dv, t->x, flt(x_out));
            if (!pass && out) fwrite(&written, sizeof written, 1, out);
        }
        if (!pass) {   /* version 10: the face shots test_arm.py runs too (16 x 16, the face in blocks 6..9 x 6..9) */
            u32 box[4], small[4], big[4];
            blocks_box(box, 6, 9, 6, 9, 16, 16);
            blocks_box(small, 1, 2, 1, 2, 16, 16);
            blocks_box(big, 0, 13, 0, 13, 16, 16);
            for (n = 5; n < 9; n++) {
                u32 t0 = 1000000u + n * 3000000u, x_out, lit;
                int clipped;
                double want;
                face16_pixels();
                fs_clear();
                memset(pl_mem, 0, sizeof pl_mem);
                c.subject = n == 8 ? 0 : pl_mem;
                if (n == 5) fs_selected(1, box[0], box[1], box[2], box[3]);
                if (n == 6) {
                    fs_entry(0, 1, small[0], small[1], small[2], small[3]);
                    fs_entry(1, 1, box[0], box[1], box[2], box[3]);
                    fs_entry(3, 0, big[0], big[1], big[2], big[3]);   /* larger, but not valid */
                }
                if (n >= 7) pl_set(5, 1234, 5, 3, box[0], box[1], box[2], box[3]);
                x_out = run_px(&c, t0, &fdefault, 16, 16);
                if (written.flags & F_APPLIED) applied++;
                CHECK(written.pulses == n + 1 && written.applied == applied && written.version == VERSION);
                if (n < 8) {
                    want = face_reference(&fdefault, written.pre_level, 16, 16, 1, &clipped, &lit);
                    CHECK(written.tgt_src == (n == 5 ? 1u : n == 6 ? 2u : 3u));
                    CHECK(written.box_c0 == 6 && written.box_c1 == 9 && written.box_r0 == 6 && written.box_r1 == 9 && written.box_n == 16 && written.box_lit == lit);
                    CHECK(written.path == 2 && (written.flags & (F_FACE | F_VALID | F_APPLIED)) == (F_FACE | F_VALID | F_APPLIED) && written.face_void == 0);
                    CHECK(fabs(written.dv_q8 / 256.0 - want) < 0.03 && written.dv_quarter_q8 != written.dv_q8);
                    CHECK(fabs(flt(x_out) - (fdefault.x + fmax(-6, fmin(2, want - fdefault.dv)))) < 0.03);
                    CHECK(written.other_index == 1 && written.fl_index == 0 && block_writes == writes);
                    {   /* the three frames written after the record: green less black per block, bit 31 = clipped */
                        u32 k2, same = 1;
                        for (k2 = 0; k2 < 256; k2++)
                            same &= written_blocks[k2] == 100 * px_pre[k2] && written_blocks[MAX_BLOCKS + k2] == 100 * px_fl[k2] && written_blocks[2 * MAX_BLOCKS + k2] == 100 * px_ot[k2];
                        CHECK(same);
                    }
                } else CHECK(written.tgt_src == 0 && written.subj_id == 0 && !(written.tgt_why & (W_PL_TORN | W_PL_NONE)) && written.path == 1);
                if (n == 7) CHECK(written.subj_id == 5 && written.subj_used == 5 && written.subj_gated == 3 && written.subj_age_ms == 16);
                printf("16x16 face shot %u (%s): source %u, Dv %.3f (box %.3f / %.3f, quarter %.3f), X %.3f -> %.3f\n", n + 1,
                       n == 5 ? "selected face" : n == 6 ? "face table" : n == 7 ? "subject box" : "no ctx->subject", written.tgt_src, written.dv_q8 / 256.0,
                       written.dv_face_ev_q8 / 256.0, written.dv_face_k_q8 / 256.0, written.dv_quarter_q8 / 256.0, fdefault.x, flt(x_out));
                if (out) fwrite(&written, sizeof written, 1, out);
            }
            /* and three on 64 x 64 (test_arm.py too): a small backlit face; the pre-emission split over two frames;
               subject recognition's box */
            for (n = 9; n < 12; n++) {
                u32 t0 = 1000000u + n * 3000000u, x_out, lit;
                int clipped;
                double want;
                struct paint p = n == 10 ? SPLIT : A1;
                PAINT(p);
                fs_clear();
                memset(pl_mem, 0, sizeof pl_mem);
                c.subject = pl_mem;
                blocks_box(box, p.fc0, p.fc1, p.fr0, p.fr1, 64, 64);
                if (n < 11) fs_selected(1, box[0], box[1], box[2], box[3]);
                else pl_set(6, 4321, 6, 17, box[0], box[1], box[2], box[3]);
                x_out = run_px(&c, t0, &fdefault, 64, 64);
                if (written.flags & F_APPLIED) applied++;
                want = face_reference(&fdefault, written.pre_level, 64, 64, 1, &clipped, &lit);
                CHECK(written.pulses == n + 1 && written.applied == applied && written.tgt_src == (n < 11 ? 1u : 3u) && written.path == 2);
                CHECK(fabs(written.dv_q8 / 256.0 - want) < 0.03 && written.other_index == 1 && (n != 10 || written.box_dfl[0] < written.box_d[0]));
                CHECK(written.box_spread == ref_spread && written.box_spread * 2 >= written.box_lit - written.box_clipped);
                CHECK(fabs(flt(x_out) - (fdefault.x + fmax(-6, fmin(2, want - fdefault.dv)))) < 0.03);
                printf("64x64 face shot %u (%s): source %u, Dv %.3f (plain calculation %.3f), X %.3f -> %.3f\n", n + 1,
                       n == 9 ? "backlit face" : n == 10 ? "split over two frames" : "subject box", written.tgt_src, written.dv_q8 / 256.0, want, fdefault.x, flt(x_out));
                if (out) fwrite(&written, sizeof written, 1, out);
            }
            c.subject = pl_mem;
            memset(pl_mem, 0, sizeof pl_mem);
            fs_clear();
        }
    }
    /* other things that must leave the camera's value alone (the grid is still 64 x 64) */
    {
        const struct shot *t = &shots[0];
        u32 t0 = 40000000u;
        *(u32 *)(record + 0x584) = t->mm; *(u32 *)(record + 0x84) = bits(t->dv); *(u32 *)(record + 0x140) = bits(t->ev);
        *(u32 *)(lvx + 0xa0) = t->t_us; *(u32 *)(lvx + 0x9c) = t->gain;
        fill(1, 0, 64, 64);
        now_us = t0; flttl(&c, 0, (uptr)object, 0);
        now_us = t0 + 20000; flttl(&c, 1, 0, 0);
        *(u32 *)(lvx + 0x9c) = t->gain * 2;                         /* live view exposure changed between the frames */
        fill(1, 1, 64, 64);
        now_us = t0 + 32000; flttl(&c, 0, (uptr)object, 0);
        now_us = t0 + 200000;
        CHECK(flttl(&c, 4, bits(3.0f), (uptr)calc) == bits(3.0f));
        now_us = t0 + 1000000; flttl(&c, 0, (uptr)object, 0);
        CHECK((written.flags & (F_EXPOSURE | F_VALID | F_APPLIED)) == F_EXPOSURE);

        t0 = 42000000u;                                             /* the gain trimmed by 9 % between the frames: used all the same */
        *(u32 *)(lvx + 0x9c) = t->gain;
        fill(1, 0, 64, 64);
        now_us = t0; flttl(&c, 0, (uptr)object, 0);
        now_us = t0 + 20000; flttl(&c, 1, 0, 0);
        *(u32 *)(lvx + 0x9c) = t->gain - t->gain / 11;
        fill(1, 1, 64, 64);
        now_us = t0 + 32000; flttl(&c, 0, (uptr)object, 0);
        now_us = t0 + 200000;
        CHECK(flttl(&c, 4, bits(3.0f), (uptr)calc) != bits(3.0f));
        now_us = t0 + 1000000; flttl(&c, 0, (uptr)object, 0);
        CHECK((written.flags & (F_EXPOSURE | F_VALID | F_APPLIED)) == (F_VALID | F_APPLIED));

        t0 = 43000000u;                                             /* the exposure time changed: not used */
        *(u32 *)(lvx + 0x9c) = t->gain;
        fill(1, 0, 64, 64);
        now_us = t0; flttl(&c, 0, (uptr)object, 0);
        now_us = t0 + 20000; flttl(&c, 1, 0, 0);
        *(u32 *)(lvx + 0xa0) = t->t_us / 2;
        fill(1, 1, 64, 64);
        now_us = t0 + 32000; flttl(&c, 0, (uptr)object, 0);
        now_us = t0 + 200000;
        CHECK(flttl(&c, 4, bits(3.0f), (uptr)calc) == bits(3.0f));
        now_us = t0 + 1000000; flttl(&c, 0, (uptr)object, 0);
        CHECK((written.flags & (F_EXPOSURE | F_VALID | F_APPLIED)) == F_EXPOSURE);
        *(u32 *)(lvx + 0xa0) = t->t_us;

        {   /* the camera has no distance (third round: 0x1FFFFFE2 mm, "30 m"): the measurement is taken whole */
            float x_out;
            t0 = 44000000u;
            *(u32 *)(record + 0x584) = 0x1fffffe2u; *(u32 *)(record + 0x84) = bits(9.81f);
            fill(5, 0, 64, 64);
            now_us = t0; flttl(&c, 0, (uptr)object, 0);
            now_us = t0 + 10000;
            CHECK(flttl(&c, 5, 0x40, 0xa) == 0x40);                 /* level as for 2 m: 52 - 4 + 8 (2 + 3 - 2) = 72, so 0x40 */
            flash_obj[0x6c] = 0x40;
            now_us = t0 + 20000; flttl(&c, 1, 0, 0);
            fill(5, 1, 64, 64);
            now_us = t0 + 32000; flttl(&c, 0, (uptr)object, 0);
            now_us = t0 + 200000;
            x_out = flt(flttl(&c, 4, bits(6.22f), (uptr)calc));
            now_us = t0 + 900000; flttl(&c, 0, (uptr)object, 0);
            CHECK((written.flags & (F_FAR | F_LOWER | F_VALID | F_APPLIED)) == (F_FAR | F_VALID | F_APPLIED));
            CHECK(fabs(x_out - (6.22 + written.dv_q8 / 256.0 - 9.81)) < 0.03 && x_out < 6.22 - 9);
            *(u32 *)(record + 0x584) = t->mm; *(u32 *)(record + 0x84) = bits(t->dv);
        }
        for (i = 6; i <= 7; i++) {                                  /* noise in a few blocks is not a pre-emission */
            t0 = i == 6 ? 45000000u : 46000000u;
            fill((int)i, 0, 64, 64);
            now_us = t0; flttl(&c, 0, (uptr)object, 0);
            now_us = t0 + 20000; flttl(&c, 1, 0, 0);
            fill((int)i, 1, 64, 64);
            now_us = t0 + 32000; flttl(&c, 0, (uptr)object, 0);
            now_us = t0 + 200000;
            CHECK(flttl(&c, 4, bits(3.0f), (uptr)calc) == bits(3.0f));
            now_us = t0 + 1000000; flttl(&c, 0, (uptr)object, 0);
            CHECK((written.flags & (F_NO_RESPONSE | F_VALID | F_APPLIED)) == F_NO_RESPONSE);
        }

        t0 = 47200000u;
        *(u32 *)(lvx + 0x9c) = t->gain;
        fill(1, 0, 64, 64);
        now_us = t0; flttl(&c, 0, (uptr)object, 0);
        now_us = t0 + 20000; flttl(&c, 1, 0, 0);
        fill(1, 1, 64, 64);
        now_us = t0 + 32000; flttl(&c, 0, (uptr)object, 0);
        now_us = t0 + 1300000;                                      /* a result older than 1.2 s is not used */
        CHECK(flttl(&c, 4, bits(3.0f), (uptr)calc) == bits(3.0f));
        now_us = t0 + 1400000; flttl(&c, 0, (uptr)object, 0);
        CHECK((written.flags & (F_VALID | F_APPLIED)) == F_VALID);

        t0 = 50000000u;
        *(u32 *)(record + 0x140) = bits(25.0f);                     /* a scene Ev that cannot be */
        fill(1, 0, 64, 64);
        now_us = t0; flttl(&c, 0, (uptr)object, 0);
        now_us = t0 + 20000; flttl(&c, 1, 0, 0);
        fill(1, 1, 64, 64);
        now_us = t0 + 32000; flttl(&c, 0, (uptr)object, 0);
        now_us = t0 + 200000;
        CHECK(flttl(&c, 4, bits(3.0f), (uptr)calc) == bits(3.0f));
        now_us = t0 + 1000000; flttl(&c, 0, (uptr)object, 0);
        CHECK((written.flags & (F_EV | F_VALID | F_APPLIED)) == F_EV);
        *(u32 *)(record + 0x140) = bits(t->ev);

        /* the frame before the pulse is half a second old (fourth round): the second frame after the one with the
           pre-emission is compared instead, and gives the same result as a fresh frame before does (shot 1 above) */
        {
            double fresh = 0.434, got;
            u32 x1, x2;
            t0 = 52000000u;
            fill(1, 0, 64, 64);
            now_us = t0; flttl(&c, 0, (uptr)object, 0);
            now_us = t0 + 480000;
            CHECK(flttl(&c, 5, 0x40, 0xa) == 60);
            flash_obj[0x6c] = 60;
            now_us = t0 + 500000; flttl(&c, 1, 0, 0);
            fill(1, 1, 64, 64);
            now_us = t0 + 520000; flttl(&c, 0, (uptr)object, 0);
            now_us = t0 + 530000;
            x1 = flttl(&c, 4, bits(3.0f), (uptr)calc);              /* asked now: nothing usable yet */
            fill(1, 0, 64, 64);
            now_us = t0 + 536000; flttl(&c, 0, (uptr)object, 0);    /* the next frame may hold the rest of the emission: not taken */
            CHECK(flttl(&c, 4, bits(3.0f), (uptr)calc) == bits(3.0f));
            now_us = t0 + 552000; flttl(&c, 0, (uptr)object, 0);
            now_us = t0 + 700000;
            x2 = flttl(&c, 4, bits(3.0f), (uptr)calc);
            now_us = t0 + 1400000; flttl(&c, 0, (uptr)object, 0);
            got = written.dv_q8 / 256.0;
            CHECK(x1 == bits(3.0f) && fabs(flt(x2) - (3.0 + fresh - t->dv)) < 0.03 && fabs(got - fresh) < 0.03);
            CHECK((written.flags & (F_AFTER | F_OLD_PRE | F_EXPOSURE | F_VALID | F_APPLIED)) == (F_AFTER | F_VALID | F_APPLIED));
            CHECK(written.x_after_us == 30000 && written.ref_after_us == 52000 && written.fl_after_us == 20000 && written.pre_age_us == 500000);
        }
        /* the frame before was exposed differently: the same way out */
        {
            t0 = 55000000u;
            *(u32 *)(lvx + 0x9c) = t->gain * 2;
            fill(1, 0, 64, 64);
            now_us = t0; flttl(&c, 0, (uptr)object, 0);
            now_us = t0 + 20000; flttl(&c, 1, 0, 0);
            *(u32 *)(lvx + 0x9c) = t->gain;
            fill(1, 1, 64, 64);
            now_us = t0 + 32000; flttl(&c, 0, (uptr)object, 0);
            fill(1, 0, 64, 64);
            now_us = t0 + 48000; flttl(&c, 0, (uptr)object, 0);
            now_us = t0 + 64000; flttl(&c, 0, (uptr)object, 0);
            now_us = t0 + 200000;
            CHECK(flttl(&c, 4, bits(3.0f), (uptr)calc) != bits(3.0f));
            now_us = t0 + 1000000; flttl(&c, 0, (uptr)object, 0);
            CHECK((written.flags & (F_AFTER | F_EXPOSURE | F_VALID | F_APPLIED)) == (F_AFTER | F_VALID | F_APPLIED));
        }
        /* a focus distance of 87 mm: the pre-emission is not made weaker than level 20 */
        {
            t0 = 58000000u;
            *(u32 *)(record + 0x584) = 87;
            fill(1, 0, 64, 64);
            now_us = t0; flttl(&c, 0, (uptr)object, 0);
            now_us = t0 + 10000;
            CHECK(flttl(&c, 5, 0x40, 0xa) == 20);
        }
    }

    /* ---- version 10 on the 64 x 64 grid: target boxes ---- */
    {
        struct paint p;
        struct fshot t = fdefault;
        u32 box[4], t0 = 60000000u, x_q, x1, x2, lit, k;
        int clipped;
        double d1, d2, want;
        #define NEXT (t0 += 3000000u)
        #define FACE_BOX(p) blocks_box(box, (p).fc0, (p).fc1, (p).fr0, (p).fr1, 64, 64)
        #define SELECT() fs_selected(1, box[0], box[1], box[2], box[3])
        #define REF() face_reference(&t, written.pre_level, 64, 64, written.other_index != 0xffffffffu && written.other_t_us == written.pre_t_us, &clipped, &lit)

        /* the quarter rule's X for A1's pixels, no target: what every "no usable target" case below must give */
        p = A1; PAINT(p); fs_clear(); memset(pl_mem, 0, sizeof pl_mem);
        x_q = run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.tgt_src == 0 && written.path == 1 && !(written.flags & F_FACE) && written.face_void == V_NONE && written.dv_q8 == written.dv_quarter_q8);

        /* A: a small backlit face; the background 4 EV brighter (live view exposure the same, scene Ev 4 higher) */
        FACE_BOX(A1); SELECT();
        x1 = run_px(&c, NEXT, &t, 64, 64);
        d1 = written.dv_q8 / 256.0; want = REF();
        CHECK(written.tgt_src == 1 && written.path == 2 && fabs(d1 - want) < 0.03 && x1 != x_q);
        printf("backlit face: Dv %.3f (box %.3f / %.3f, quarter %.3f), plain calculation %.3f\n", d1, written.dv_face_ev_q8 / 256.0, written.dv_face_k_q8 / 256.0, written.dv_quarter_q8 / 256.0, want);
        p = A1; p.bg = 2400; PAINT(p); t.ev = fdefault.ev + 4;
        x2 = run_px(&c, NEXT, &t, 64, 64);
        d2 = written.dv_q8 / 256.0;
        CHECK(written.tgt_src == 1 && written.path == 2 && fabs(d2 - REF()) < 0.03);
        printf("backlit face, background 4 EV brighter: Dv %.3f (box %.3f / %.3f, quarter %.3f): %+.3f EV\n", d2, written.dv_face_ev_q8 / 256.0, written.dv_face_k_q8 / 256.0, written.dv_quarter_q8 / 256.0, d2 - d1);
        CHECK(fabs(d2 - d1) < 0.05 && fabs(flt(x2) - flt(x1)) < 0.05);
        t = fdefault;

        /* B: something near in front of the face: 4 of its 64 blocks clip; left out, no 1 EV off */
        p = A1; p.clip = 4; PAINT(p);
        run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.path == 2 && written.box_clipped == 4 && !(written.flags & F_FACE_CLIPPED) && fabs(written.dv_q8 / 256.0 - REF()) < 0.03 && fabs(written.dv_q8 / 256.0 - d1) < 0.05);

        /* ... the same near thing in one row of the box only: clipped blocks are left out of the row sums, so the
           face's other rows still count as reached */
        p = A1; PAINT(p);
        for (k = 0; k < 4; k++) px_fl[20 * 64 + 28 + k] = px_pre[20 * 64 + 28 + k] + 3500;
        run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.path == 2 && written.box_clipped == 4 && fabs(written.dv_q8 / 256.0 - REF()) < 0.03);

        /* C: 20 of 64 clip (more than a quarter, not half): 1 EV off */
        p = A1; p.clip = 20; PAINT(p);
        run_px(&c, NEXT, &t, 64, 64);
        want = REF();
        CHECK(written.path == 2 && written.box_clipped == 20 && (written.flags & F_FACE_CLIPPED) && clipped && fabs(written.dv_q8 / 256.0 - want) < 0.03);
        p = A1; p.clip = 40; PAINT(p);   /* more than half: not used */
        run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.path == 1 && (written.face_void & V_CLIPPED));

        /* D: the box on rows the pre-emission did not reach: the quarter rule, as without a target */
        p = A1; p.spill = 100; p.lit0 = 0; p.lit1 = 32; p.fr0 = 40; p.fr1 = 47; PAINT(p); FACE_BOX(p);
        fs_clear();
        x1 = run_px(&c, NEXT, &t, 64, 64);
        SELECT();
        x2 = run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.tgt_src == 1 && written.path == 1 && (written.face_void & V_ROWS) && x2 == x1);

        /* E: the box across the edge of the lit rows: rows 20..23 of 20..27 lit, those used */
        p = A1; p.spill = 100; p.lit1 = 24; PAINT(p); FACE_BOX(p); SELECT();
        run_px(&c, NEXT, &t, 64, 64);
        want = REF();
        CHECK(written.path == 2 && written.box_n == 64 && written.box_lit == 32 && lit == 32 && fabs(written.dv_q8 / 256.0 - want) < 0.03);

        /* F: the pre-emission split over two frames (rows 0..31 in the first, 32..63 in the second), the face across */
        p = A1; p.fr0 = 28; p.fr1 = 35; p.lit1 = 32; p.olit0 = 32; p.olit1 = 64; PAINT(p); FACE_BOX(p); SELECT();
        run_px(&c, NEXT, &t, 64, 64);
        d1 = written.dv_q8 / 256.0;
        CHECK(written.path == 2 && written.other_index == 1 && written.box_dfl[0] < written.box_d[0] && fabs(d1 - REF()) < 0.03);
        p.lit1 = 64; p.olit0 = p.olit1 = 0; PAINT(p);   /* the same in one frame */
        run_px(&c, NEXT, &t, 64, 64);
        d2 = written.dv_q8 / 256.0;
        printf("pre-emission over two frames: Dv %.3f, in one frame %.3f\n", d1, d2);
        CHECK(written.path == 2 && fabs(d1 - d2) < 0.05);

        /* G: no face, subject recognition's box */
        p = A1; PAINT(p); FACE_BOX(p); fs_clear();
        pl_set(7, 99, 7, 12, box[0], box[1], box[2], box[3]);
        run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.tgt_src == 3 && written.path == 2 && fabs(written.dv_q8 / 256.0 - d1) < 0.05 && written.subj_id == 7);
        /* H: the same box id first seen 9 s before: too old */
        pl_set(8, 99, 8, 12, box[0], box[1], box[2], box[3]);
        NEXT; now_us = t0; flttl(&c, 0, (uptr)object, 0);
        x1 = run_px(&c, t0 + 9000000u, &t, 64, 64);
        NEXT; NEXT; NEXT;
        CHECK(written.tgt_src == 0 && (written.tgt_why & W_PL_OLD) && x1 == x_q);
        /* I: the network had no answer; J: the camera's AF did not take the box; K: id changed */
        pl_set(9, 99, 9, 255, box[0], box[1], box[2], box[3]);
        x1 = run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.tgt_src == 0 && (written.tgt_why & W_PL_GATED) && x1 == x_q);
        pl_set(10, 99, 4, 12, box[0], box[1], box[2], box[3]);
        x1 = run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.tgt_src == 0 && (written.tgt_why & W_PL_UNUSED) && x1 == x_q);
        pl_set(11, 0, 11, 12, box[0], box[1], box[2], box[3]);
        x1 = run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.tgt_src == 0 && (written.tgt_why & W_PL_NONE) && x1 == x_q);
        /* ctx->subject 0: a valid box in its memory is not looked at */
        pl_set(12, 99, 12, 12, box[0], box[1], box[2], box[3]);
        c.subject = 0;
        x1 = run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.tgt_src == 0 && written.subj_id == 0 && written.subj_gated == 0 && !(written.tgt_why & 0x1fc0u) && x1 == x_q);
        c.subject = pl_mem;
        /* the camera's selected face is subject recognition's box (it is offered as one): judged as that box */
        pl_set(13, 99, 13, 255, box[0], box[1], box[2], box[3]); SELECT();
        x1 = run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.tgt_src == 0 && (written.tgt_why & (W_SELECTED_SUBJECT | W_PL_GATED)) == (W_SELECTED_SUBJECT | W_PL_GATED) && x1 == x_q);
        memset(pl_mem, 0, sizeof pl_mem);

        /* the face fills the frame */
        p = A1; p.fc0 = 0; p.fc1 = 63; p.fr0 = 0; p.fr1 = 63; PAINT(p); FACE_BOX(p); fs_clear(); SELECT();
        run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.path == 2 && written.box_c0 == 0 && written.box_c1 == 63 && written.box_r0 == 0 && written.box_r1 == 63 && written.box_n == 4096 && fabs(written.dv_q8 / 256.0 - REF()) < 0.03);

        /* a selected face outside the screen; a focus mode without faces: not taken */
        p = A1; PAINT(p); FACE_BOX(p);
        fs_clear(); fs_selected(1, UI_W / 2, box[1], UI_W / 2 + 4096, box[3]);
        x1 = run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.tgt_src == 0 && (written.tgt_why & W_SELECTED_BAD) && x1 == x_q);
        fs_clear(); SELECT(); *(u16 *)(fs_snap + FS_FOCUS) = 2;
        x1 = run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.tgt_src == 0 && (written.tgt_why & W_FOCUS) && written.fs_focus == 2 && x1 == x_q);

        /* the face table: the largest valid entry inside the screen */
        {
            u32 small[4], big[4];
            blocks_box(small, 2, 3, 2, 3, 64, 64);
            blocks_box(big, 0, 40, 0, 40, 64, 64);
            fs_clear();
            fs_entry(0, 1, small[0], small[1], small[2], small[3]);
            fs_entry(1, 0, big[0], big[1], big[2], big[3]);
            fs_entry(2, 1, box[0], box[1], box[2], box[3]);
            fs_entry(9, 1, big[0], big[1], UI_W - big[0] + 4096, big[3]);
            run_px(&c, NEXT, &t, 64, 64);
            CHECK(written.tgt_src == 2 && written.fs_faces == 3 && written.path == 2);
            for (k = 0; k < 4; k++) CHECK(written.tgt_box[k] == box[k]);
            fs_entry(0, 0, small[0], small[1], small[2], small[3]);   /* the first entry not valid: the camera's AE takes no face then */
            x1 = run_px(&c, NEXT, &t, 64, 64);
            CHECK(written.tgt_src == 0 && x1 == x_q);
        }

        /* the two reads of FS disagree (the AE task writing it meanwhile): not taken */
        fs_clear(); SELECT();
        host_between_reads = tear; torn_flip = 1;
        x1 = run_px(&c, NEXT, &t, 64, 64);
        host_between_reads = 0;
        CHECK(written.tgt_src == 0 && (written.tgt_why & W_FS_TORN) && x1 == x_q);
        fs_clear();

        /* ---- review fixes ---- */
        /* 1. no pre-emission caught, the face's edge moved by 0.1, 0.2, 1 block, with 0.5 / 1 / 2 % noise per block: as
           without a target (the camera's output or the quarter rule, as the version before); a real pre-emission on the
           backlit face with the same noise: the box */
        {
            static const u32 fr[3] = {100, 200, 1000}, pn[3] = {5, 10, 20};   /* fraction of a block in 1/1000; noise in 1/1000 */
            u32 i2, j2, row, col, f0 = 20, f1 = 27, g0 = 24, g1 = 33;
            for (i2 = 0; i2 < 3; i2++)
                for (j2 = 0; j2 < 3; j2++) {
                    u32 xt, xn, base_pre[MAX_BLOCKS];
                    for (row = 0; row < 64; row++)
                        for (col = 0; col < 64; col++) {
                            u32 k = row * 64 + col, face = row >= g0 && row <= g1 && col >= f0 && col <= f1;
                            base_pre[k] = face ? 40 + (row + col) % 4 : 640 + (row * 7 + col * 3) % 8;
                        }
                    for (k = 0; k < MAX_BLOCKS; k++) { px_pre[k] = base_pre[k]; px_fl[k] = base_pre[k]; }
                    for (row = g0; row <= g1; row++) {   /* the face moved right by fr of a block */
                        px_fl[row * 64 + f1] = (u32)(((1000 - fr[i2]) * (u64)base_pre[row * 64 + f1] + fr[i2] * 640u) / 1000);
                        px_fl[row * 64 + f0 - 1] = (u32)(((1000 - fr[i2]) * 640u + fr[i2] * (u64)base_pre[row * 64 + f0]) / 1000);
                    }
                    for (k = 0; k < MAX_BLOCKS; k++) { px_fl[k] = noisy(px_fl[k], pn[j2]); px_ot[k] = noisy(base_pre[k], pn[j2]); }
                    blocks_box(box, f0, f1, g0, g1, 64, 64);
                    fs_clear();
                    xn = run_px(&c, NEXT, &t, 64, 64);
                    SELECT();
                    xt = run_px(&c, NEXT, &t, 64, 64);
                    CHECK(xt == xn && written.path != 2 && (written.face_void & (V_SIGNED | V_INVALID | V_NOT_SEEN | V_EMPTY)));
                    printf("no pre-emission, edge moved %.1f block, noise %.1f %%: X %.3f as without a target (%.3f), box not used (%03x)\n",
                           fr[i2] / 1000.0, pn[j2] / 10.0, flt(xt), flt(xn), written.face_void);
                    for (k = 0; k < MAX_BLOCKS; k++) {   /* a real pre-emission, same noise */
                        u32 face = k / 64 >= g0 && k / 64 <= g1 && k % 64 >= f0 && k % 64 <= f1;
                        px_fl[k] = noisy(base_pre[k] + 6 + (face ? 300 : 0), pn[j2]);
                        px_ot[k] = noisy(base_pre[k], pn[j2]);
                    }
                    run_px(&c, NEXT, &t, 64, 64);
                    CHECK(written.tgt_src == 1 && written.path == 2 && !(written.face_void & V_SIGNED));
                }
        }
        /* ... no pre-emission, light added in one column, one row or one corner of the box only (a local change): as
           without a target */
        {
            u32 kind, row, col;
            for (kind = 0; kind < 3; kind++) {
                u32 xt, xn;
                p = A1; PAINT(p); FACE_BOX(p);
                for (k = 0; k < MAX_BLOCKS; k++) px_fl[k] = px_ot[k] = px_pre[k];
                for (row = p.fr0; row <= p.fr1; row++)
                    for (col = p.fc0; col <= p.fc1; col++)
                        if (kind == 0 ? col == p.fc1 : kind == 1 ? row == p.fr0 : row <= p.fr0 + 1 && col <= p.fc0 + 1) px_fl[row * 64 + col] += 300;
                fs_clear();
                xn = run_px(&c, NEXT, &t, 64, 64);
                SELECT();
                xt = run_px(&c, NEXT, &t, 64, 64);
                CHECK(xt == xn && written.path != 2 && (written.face_void & (kind == 1 ? V_ROWS : V_SPREAD)));   /* one row: the other rows of the box are not reached */
                printf("no pre-emission, light in one %s of the box: X %.3f as without a target, box not used (%03x, %u of %u blocks)\n",
                       kind == 0 ? "column" : kind == 1 ? "row" : "corner", flt(xt), written.face_void, written.box_spread, written.box_lit - written.box_clipped);
            }
        }
        /* ... no pre-emission, the scene brighter after the pulse (both frames): all of it by 10 / 20 %, a patch around the
           face (6 blocks more each side), half the face's box by 20 %: as without a target */
        {
            u32 kind, row, col;
            for (kind = 0; kind < 5; kind++) {
                u32 xt, xn, pct = kind == 1 || kind == 3 || kind == 4 ? 20 : 10;
                p = A1; PAINT(p); FACE_BOX(p);
                for (row = 0; row < 64; row++)
                    for (col = 0; col < 64; col++) {
                        u32 k = row * 64 + col, in = kind < 2 ? 1 : kind < 4 ? row + 6 >= p.fr0 && row <= p.fr1 + 6 && col + 6 >= p.fc0 && col <= p.fc1 + 6
                                                                  : row >= p.fr0 && row <= p.fr1 && col >= p.fc0 && col < (p.fc0 + p.fc1 + 1) / 2;
                        px_fl[k] = px_ot[k] = in ? px_pre[k] * (100 + pct) / 100 : px_pre[k];
                    }
                fs_clear();
                xn = run_px(&c, NEXT, &t, 64, 64);
                SELECT();
                xt = run_px(&c, NEXT, &t, 64, 64);
                /* (all of it 20 % brighter: the quarter rule itself takes that for a pre-emission, as the version before
                   does; the box is then not held back either, and X is the same as without a target) */
                CHECK(xt == xn && (written.path != 2 || !(written.flags & F_NO_RESPONSE)));
                printf("no pre-emission, %s %u %% brighter: X %.3f as without a target (%.3f), box %s (%03x)\n",
                       kind < 2 ? "the whole frame" : kind < 4 ? "a patch around the face" : "half the face's box", pct, flt(xt), flt(xn),
                       written.path == 2 ? "used (the quarter rule saw a pre-emission too)" : "not used", written.face_void);
            }
        }
        /* ... a real pre-emission reaching a small backlit face only (the quarter rule sees none in the frame), the
           background unchanged: the box; the same with the scene 5 % brighter at the same time: reported */
        {
            struct paint q = {600, 30, 300, 0, 30, 33, 30, 33, 0, 64, 0, 0, 0};
            u32 pct;
            for (pct = 0; pct <= 5; pct += 5) {
                PAINT(q); FACE_BOX(q); fs_clear(); SELECT();
                for (k = 0; k < MAX_BLOCKS; k++) { px_fl[k] = px_fl[k] * (100 + pct) / 100; px_ot[k] = px_ot[k] * (100 + pct) / 100; }
                x1 = run_px(&c, NEXT, &t, 64, 64);
                want = REF();
                printf("pre-emission on a small backlit face, the scene %u %% brighter: quarter rule %s, box %s (%03x), Dv %.3f (plain calculation %.3f), X %.3f\n",
                       pct, written.flags & F_NO_RESPONSE ? "saw none" : "saw it", written.path == 2 ? "used" : "not used", written.face_void,
                       written.dv_q8 / 256.0, want, flt(x1));
                if (!pct) CHECK((written.flags & F_NO_RESPONSE) && written.path == 2 && fabs(written.dv_q8 / 256.0 - want) < 0.03);
            }
        }
        /* ... the same small backlit face, the pre-emission adding 0.55 / 0.7 / 0.95 of its own level (both frames after
           the pulse exposed alike): the box, the threshold being half its level however many frames */
        {
            static const u32 g[3] = {17, 21, 29};
            u32 i2;
            for (i2 = 0; i2 < 3; i2++) {
                struct paint q = {600, 30, 0, 0, 30, 33, 30, 33, 0, 64, 0, 0, 0};
                q.face_gain = g[i2];
                PAINT(q); FACE_BOX(q); fs_clear(); SELECT();
                run_px(&c, NEXT, &t, 64, 64);
                printf("pre-emission adding %.2f of a small backlit face's level: quarter rule %s, box %s (%03x)\n", g[i2] / 31.5,
                       written.flags & F_NO_RESPONSE ? "saw none" : "saw it", written.path == 2 ? "used" : "not used", written.face_void);
                CHECK(written.path == 2 && fabs(written.dv_q8 / 256.0 - REF()) < 0.03);
            }
        }
        /* ... a box wider than the lit face (2 blocks more each side): F from the blocks that gained, as for the face's box */
        {
            struct paint q = A1;
            double tight, wide;
            PAINT(q); FACE_BOX(q); fs_clear(); SELECT();
            run_px(&c, NEXT, &t, 64, 64);
            tight = written.dv_q8 / 256.0;
            blocks_box(box, q.fc0 - 2, q.fc1 + 2, q.fr0 - 2, q.fr1 + 2, 64, 64); fs_clear(); SELECT();
            run_px(&c, NEXT, &t, 64, 64);
            wide = written.dv_q8 / 256.0;
            printf("box 2 blocks wider than the lit face: Dv %.3f, the face's own box %.3f (%u of %u blocks counted)\n", wide, tight,
                   written.box_spread, written.box_lit - written.box_clipped);
            CHECK(written.path == 2 && fabs(wide - tight) < 0.05 && fabs(wide - REF()) < 0.03);
        }
        /* ... and the quarter rule finding a sum of 0 (every row's gain under 1/64 of a block: one pixel per block here):
           not the box either */
        p = A1; p.face_gain = 30; p.spill = 0; PAINT(p); FACE_BOX(p); fs_clear(); SELECT();
        pix_count = 1;
        x1 = run_px(&c, NEXT, &t, 64, 64);
        pix_count = 100;
        CHECK((written.flags & F_EMPTY) && written.face_void && written.path == 0 && x1 == bits(t.x));

        /* 2. the pre-emission split over two frames: X asked for between them does not come from the half-lit box */
        p = SPLIT; PAINT(p); FACE_BOX(p); fs_clear(); SELECT();
        probe_mid = 1;
        run_px(&c, NEXT, &t, 64, 64);
        probe_mid = 0;
        CHECK(mid_path != 2 && (mid_void & V_ROWS) && written.path == 2);
        printf("split pre-emission: X between the frames from the %s (box: %03x), after both: the box\n", mid_path == 1 ? "quarter rule" : "camera", mid_void);
        /* ... and the frame after exposed differently: not added, the rows it would have lit not reached */
        ot_t_set = t.t_us / 2;
        run_px(&c, NEXT, &t, 64, 64);
        ot_t_set = 0;
        CHECK(written.path != 2 && (written.face_void & V_ROWS) && written.box_d[0] == written.box_dfl[0] && written.other_t_us != written.pre_t_us);

        /* 2b. the live view's exposure still settling at the same reported gain (first 1.21 round, shot 5): the frame after
           the pulse 1.38 times the frame before everywhere, the pre-emission in the next one: neither way is used */
        p = A1; p.lit1 = 0; p.olit0 = 0; p.olit1 = 64; PAINT(p); FACE_BOX(p); fs_clear(); SELECT();
        for (k = 0; k < 4096; k++) px_fl[k] = px_pre[k] * 138 / 100;
        x1 = run_px(&c, NEXT, &t, 64, 64);
        CHECK((written.flags & (F_UNIFORM | F_EXPOSURE | F_VALID)) == (F_UNIFORM | F_EXPOSURE) && written.path == 0 && (written.face_void & V_INVALID) && x1 == bits(t.x));
        printf("exposure settling (the frame after the pulse 1.38 times everywhere): flags %05x, box %03x, X %.3f as the camera's\n", written.flags, written.face_void, flt(x1));
        /* ... (shot 2) both frames after 1.48 times everywhere, the pre-emission on top of the first: the frame after it
           settled the same way, so the frame before is not to be trusted either: neither way */
        p = A1; PAINT(p); FACE_BOX(p); fs_clear(); SELECT();
        for (k = 0; k < 4096; k++) {
            px_fl[k] = px_pre[k] * 148 / 100 + (px_fl[k] - px_pre[k]);
            px_ot[k] = px_pre[k] * 148 / 100;
        }
        x1 = run_px(&c, NEXT, &t, 64, 64);
        CHECK((written.flags & (F_OTHER_UNIFORM | F_VALID)) == F_OTHER_UNIFORM && written.path == 0 && (written.face_void & V_INVALID) && x1 == bits(t.x));
        printf("exposure settling (both frames after 1.48 times, the pre-emission on top): flags %05x, box %03x, X %.3f as the camera's\n", written.flags, written.face_void, flt(x1));
        /* ... a common change under 3/16 EV (1.10 times everywhere, the pre-emission on top) is not taken for one */
        p = A1; PAINT(p); FACE_BOX(p); fs_clear(); SELECT();
        for (k = 0; k < 4096; k++) {
            px_fl[k] = px_pre[k] * 110 / 100 + (px_fl[k] - px_pre[k]);
            px_ot[k] = px_pre[k] * 110 / 100;
        }
        run_px(&c, NEXT, &t, 64, 64);
        CHECK(!(written.flags & (F_UNIFORM | F_OTHER_UNIFORM)) && written.path == 2);
        printf("the whole frame 1.10 times, the pre-emission on top: flags %05x, path %u, Dv %.3f\n", written.flags, written.path, written.dv_q8 / 256.0);

        /* 3. the pulse hook (another task) while the live view task is in target(): the shot keeps the whole target */
        p = A1; PAINT(p); FACE_BOX(p); fs_clear(); SELECT();
        race_pulse = 1;
        run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.tgt_src == 1 && written.path == 2);
        for (k = 0; k < 4; k++) CHECK(written.tgt_box[k] == box[k]);

        /* 6. the selected face with a box of subject recognition taken by the AF and no face in the table: that box's rules */
        pl_set(21, 99, 21, 255, box[0] + 4096, box[1], box[2], box[3]);
        x1 = run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.tgt_src == 0 && (written.tgt_why & (W_SELECTED_SUBJECT | W_PL_GATED)) == (W_SELECTED_SUBJECT | W_PL_GATED) && x1 == x_q);
        fs_entry(0, 1, box[0], box[1], box[2], box[3]);   /* a face in the table: the selected face is a face */
        run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.tgt_src == 1 && !(written.tgt_why & W_SELECTED_SUBJECT));
        memset(pl_mem, 0, sizeof pl_mem);

        /* 7. a subject box seen in frames every 0.5 s: used within 8 s, old after */
        {
            u32 t1 = NEXT, kk;
            fs_clear();
            pl_set(22, 99, 22, 12, box[0], box[1], box[2], box[3]);
            for (kk = 0; kk < 6; kk++) { now_us = t1 + kk * 500000u; flttl(&c, 0, (uptr)object, 0); }
            run_px(&c, t1 + 3000000u, &t, 64, 64);
            CHECK(written.tgt_src == 3 && written.subj_age_ms >= 3000 && written.subj_age_ms < 3100);
            pl_set(23, 99, 23, 12, box[0], box[1], box[2], box[3]);
            t1 = t1 + 4000000u;
            for (kk = 0; kk < 18; kk++) { now_us = t1 + kk * 500000u; flttl(&c, 0, (uptr)object, 0); }
            x1 = run_px(&c, t1 + 9000000u, &t, 64, 64);
            CHECK(written.tgt_src == 0 && (written.tgt_why & W_PL_OLD) && written.subj_age_ms == 0xffffffffu && x1 == x_q);
            t0 = t1 + 12000000u;
        }
        /* 9. the subject box read differently in the two frames before (same id and tick): not used */
        pl_set(24, 99, 24, 12, box[0], box[1], box[2], box[3]);
        between_pre = move_roi;
        x1 = run_px(&c, NEXT, &t, 64, 64);
        between_pre = 0;
        CHECK(written.tgt_src == 0 && (written.tgt_why & W_PL_UNSTABLE) && x1 == x_q);
        pl_set(26, 99, 26, 12, box[0], box[1], box[2], box[3]);
        run_px(&c, NEXT, &t, 64, 64);   /* the same box in both: used */
        CHECK(written.tgt_src == 3 && written.path == 2);

        /* subject box off the screen; ctx->subject not aligned */
        pl_set(25, 99, 25, 12, UI_W / 2, box[1], UI_W / 2 + 4096, box[3]);
        x1 = run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.tgt_src == 0 && (written.tgt_why & W_PL_BAD) && x1 == x_q);
        c.subject = (const volatile u32 *)((u8 *)pl_mem + 2);
        x1 = run_px(&c, NEXT, &t, 64, 64);
        c.subject = pl_mem;
        CHECK(written.tgt_src == 0 && (written.tgt_why & W_PL_ALIGN) && written.subj_id == 0 && x1 == x_q);
        memset(pl_mem, 0, sizeof pl_mem);

        /* the FS pointer 0; the table's first entry valid but every entry off the screen */
        PUT(object, P(0x20), 0);
        x1 = run_px(&c, NEXT, &t, 64, 64);
        PUT(object, P(0x20), fs_snap);
        CHECK(written.tgt_src == 0 && (written.tgt_why & W_NO_FS) && x1 == x_q);
        fs_clear();
        fs_entry(0, 1, UI_W / 2, box[1], UI_W / 2 + 4096, box[3]);
        fs_entry(1, 1, box[0], UI_H, box[2], box[3]);
        x1 = run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.tgt_src == 0 && (written.tgt_why & W_TABLE_BAD) && x1 == x_q);

        /* the box shows no pre-emission (3 per pixel on the face); 2 x 2 blocks with one clipped (3 left) */
        p = A1; p.face_gain = 3; PAINT(p); FACE_BOX(p); fs_clear(); SELECT();
        run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.path != 2 && (written.face_void & (V_NOT_SEEN | V_ROWS)));   /* its rows' own gain is under 1/4 of their level too */
        p = A1; p.fc1 = 29; p.fr1 = 21; p.clip = 1; PAINT(p); FACE_BOX(p); fs_clear(); SELECT();
        run_px(&c, NEXT, &t, 64, 64);
        CHECK(written.path != 2 && (written.face_void & V_FEW) && written.box_n == 4 && written.box_clipped == 1);

        /* a face, but the live view exposure changed between the frames: the camera's own output, as without one */
        p = A1; PAINT(p); FACE_BOX(p); fs_clear(); SELECT();
        fl_gain_set = t.gain * 2;
        x1 = run_px(&c, NEXT, &t, 64, 64);
        fl_gain_set = 0;
        CHECK((written.flags & F_EXPOSURE) && (written.face_void & V_INVALID) && written.path == 0 && x1 == bits(t.x));

        /* 8. compared with a frame after the pulse (the frame before was old): the target of that old frame is not used */
        {
            u32 t1 = NEXT, level, xo;
            p = A1; PAINT(p); FACE_BOX(p); fs_clear(); SELECT();
            fill_px(px_pre, 64, 64);
            now_us = t1; flttl(&c, 0, (uptr)object, 0);
            now_us = t1 + 480000; level = flttl(&c, 5, 0x40, 0xa); flash_obj[0x6c] = (u8)level;
            now_us = t1 + 500000; flttl(&c, 1, 0, 0);
            fill_px(px_fl, 64, 64); now_us = t1 + 520000; flttl(&c, 0, (uptr)object, 0);
            fill_px(px_pre, 64, 64); now_us = t1 + 536000; flttl(&c, 0, (uptr)object, 0);
            now_us = t1 + 552000; flttl(&c, 0, (uptr)object, 0);
            now_us = t1 + 700000; xo = flttl(&c, 4, bits(t.x), (uptr)calc);
            now_us = t1 + 1400000; flttl(&c, 0, (uptr)object, 0);
            CHECK((written.flags & (F_AFTER | F_VALID)) == (F_AFTER | F_VALID) && written.tgt_src == 1 && written.tgt_age_us == 500000
                  && (written.face_void & V_OLD_TARGET) && written.path == 1 && xo != bits(t.x));
            t0 = t1 + 3000000u;
        }
        printf("version 10 target cases: done\n");
    }
    if (out) fclose(out);
    printf(fails ? "%d FAILED\n" : "host test: all checks passed\n", fails);
    return fails != 0;
}
