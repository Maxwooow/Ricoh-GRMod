/* SPDX-License-Identifier: GPL-2.0-only
 *
 * The zone metering display on the camera, first version (GR IV 1.20 / 1.21, TEST BUILDS ONLY: `meterView`).
 * While the release is half pressed, the scene's brightness by zone against the exposure set is drawn over the live
 * view (meter_core.c: hexagons, a number from 1 EV off, as the alpha-7's rear display), and follows the scene and
 * the exposure set (the dials, the compensation) for as long as it is held; released, the values go.  (Until
 * version 5 a full press kept the values on the screen, and a setting could keep the press from taking a picture:
 * the owner dropped both after test firmware 178.  To keep a moment's values one takes the picture: with "Imprint
 * on Picture" they are drawn into it.)
 * Its settings are two bytes of the user settings (SET_* below): on / off, hexagons or squares, how many, the least
 * difference that gets a value, whether zones without a value are drawn, the imprint.  The camera menu that sets
 * them is core/src/fw/gr4v120/aspect/metermenu.ts.
 *
 * Five entries, `meterview(ctx, which, a, b)`:
 *   0  the frame hook in the live view AE's task (a = the live view exposure object, [r4 + 0x34] there): every 4th
 *      frame the blocks are summed into the zones and the values worked out; when what is shown has to change, a
 *      message is posted to the UI.  The live view's gain and aperture are the words at + 0x20 and + 0x60 of its
 *      exposure ([object + 0x1474]): + 0x9C and [object + 0x1488], which version 1 read, are not this frame's while a
 *      half-press is held (in M at f/8 that read 2 EV low; test firmware 173's files, meterlog/README.md).
 *   1  SwitchModel::Notify's entry (a = the switch, b = the event): switch 2 is the half-press, 3 the full press
 *      (kind 2 pressed, 1 released; tools/gr4v120/meterlog/README.md).  A full press only notes what the screen
 *      shows, for the imprint.
 *   2  after the UI's layer render has drawn a root, whole or in part (a = the root): the shooting screen's root (its
 *      first child is the grid view) is remembered, and while values are shown and the UI's current controller is the
 *      one of the half-press that showed them, they are drawn on its 32-bit surface: only over pixels nothing was
 *      drawn on (alpha 0) or that are this module's own (its colours' alphas), so the camera's own symbols stay on
 *      top.  Under another controller (playback, a menu) its own pixels are taken off that surface instead (test
 *      firmware 173 kept the last values on the screen in playback).
 *   3  the posted message, in the UI's task (the message's object is a word pointing at a table whose first entry is
 *      a stub that comes here): the shooting screen's root is invalidated, so the UI's loop draws it whole (which
 *      takes the old values away) and entry 2 draws the new ones.  The message is 0x17d, the one the camera's own
 *      message task posts with an object of its own: the UI's dispatcher gives it to the object alone.
 *   4  the start of the JPEG encoding step (a = its configuration): the zones drawn into the picture taken.
 *
 * At each release of the half-press the state is written to the card (C:\MVbbbbnn.BIN, at most 30): what was measured
 * and shown, and counters of every step, to be read on the computer (read_mv.py).
 *
 * Integers only, position independent, no writable data, no library calls.
 */
#include "meter_core.c"

typedef u32 uptr;
typedef short s16;
#define MAGIC 0x564d5247u /* "GRMV" */
#define VERSION 7u
#define EVERY 4u
#define MAX_DUMPS 30u
#define NONE (-32768)
#define PENDING_FRAMES 120u
#define JUMP 128 /* q8 EV: a whole frame this far from the one before is not taken at once */
/* The settings (two padding bytes of the user settings, 0 on every camera, kept with them):
   byte 0: SET_ON; SET_ZONES the layout, 0 coarse, 1 medium, 2 fine (3 as 0); SET_BARE zones without a value are not
   drawn; SET_BURN the zones are drawn into the picture taken (its JPEG); SET_NO_PICTURE was test firmware 178's
   "a full press takes no picture" (dropped: not read; a camera that ran 178 may still have the bit set); SET_SQUARE squares (15 / 35 / 77, one in the
   middle of the picture) instead of the alpha-7's hexagons (14 / 33 / 67).
   byte 1: the least difference shown, in thirds of an EV, stored ^ 3 in bits 0..2 (so 0 is 1 EV, the alpha-7's). */
#define SET_ON 1u
#define SET_ZONES_SHIFT 1
#define SET_BARE 8u
#define SET_BURN 16u
#define SET_NO_PICTURE 32u
#define SET_SQUARE 64u

struct ctx {
    uptr magic;
    uptr *slot;                                     /* RAM word, zero at start-up */
    void *(*alloc)(u32);                            /* operator new */
    u8 *(*ae_holder)(void);                         /* + 8: the exposure record */
    u8 *(*system)(void);
    u8 *(*app_of)(u8 *);                            /* the UI application of the system object */
    void (*post)(u8 *, u32, u32, const void *);     /* (application, message, argument, object) */
    void (*invalidate)(u8 *);                       /* a view */
    uptr grid_vtable;
    const void *callback;                           /* the posted message's object */
    u8 *(*file_holder)(void);                       /* + 0x14: the file service; 0: the state is not written to the card */
    u8 *(*timer_holder)(void);                      /* + 0xC: the elapsed timer */
    u32 (*tick)(void *);
    u8 *(*current)(u8 *);                           /* the application's current controller */
    u32 colours[COLOURS];                           /* ARGB: outline, bright tint, dark tint, light text, dark text, grey tint */
    const volatile u8 *settings;                    /* two bytes of the user settings: SET_* below, and the threshold */
    void *(*cache)(void);                           /* the data cache, to bring a picture's rows in and write them out */
    void (*cache_in)(void *, u32, u32);
    void (*cache_out)(void *, u32, u32);
};

struct state {
    u32 magic, version, bytes, boot;
    volatile u8 half, full, spare_frozen, show;       /* full: the release is pressed through (noted, not acted on) */
    u8 density, crop, map_density, map_crop;
    volatile u8 dump, jump, have, drawn;
    volatile u8 spare_blocked, burn, burn_density, spare_fast;   /* burn: a picture to draw into */
    volatile u32 pending, pending_frames, changes;
    u32 frames, computes, bad, jumps, posts, callbacks, invalidated, renders, draws, skipped, written, failed, keys, dumps, elsewhere, erased;
    u32 columns, rows, gain, base, time_us, lv_av_bits, tv_bits, av_bits, sv_bits;
    u32 gain_9c, av_1488_bits;                      /* the fields version 1 used: not this frame's while a half-press is held */
    s32 exposure, mean;
    u32 surface[4];                                 /* as last seen: format, width, height, buffer */
    u8 *root;
    u8 *map;
    u8 *ctrl, *seen;                                /* the controller while a half-press showed values; the one at the last render */
    u32 style;                                      /* the settings the values on the screen were drawn with */
    u32 settings;                                   /* the two setting bytes at the last frame */
    u32 burn_style, burn_frame, burns, band;        /* for the picture: the settings, when; pictures drawn into. band: the
                                                       matte's ARGB the zones on the screen were last drawn over (0: none) */
    signed char burn_shown[MAX_ZONES];              /* what the screen showed at the full press */
    s16 scene[MAX_ZONES], older[MAX_ZONES], fresh[MAX_ZONES], falloff[MAX_ZONES];
    signed char shown[MAX_ZONES], next[MAX_ZONES];
    u32 sum[MAX_ZONES];
    u16 count[MAX_ZONES];
    s32 work[METER_WORK];
};

static u8 *rdp(const u8 *p, u32 o) { return (u8 *)*(const uptr *)(p + o); }
static u32 rd32(const u8 *p, u32 o) { return *(const u32 *)(p + o); }
/* A pointer the camera could have: in its memory (the program is at 0x53000000, the block data was seen at
   0x6a471bc0), word aligned. */
static u32 sane(const u8 *p) { return (uptr)p >= 0x50000000u && (uptr)p < 0x80000000u && !((uptr)p & 3u); }

static void clear(void *p, u32 n)
{
    u32 i;
    for (i = 0; i < n; i++) ((volatile u8 *)p)[i] = 0;
}

static u32 shooting_root(const struct ctx *c, const u8 *root)
{
    const u8 *first, *end, *child;
    if (!sane(root)) return 0;
    first = rdp(root, 0xc); end = rdp(root, 0x10);
    if (!sane(first) || first == end) return 0;
    child = rdp(first, 0);
    return sane(child) && rd32(child, 0) == c->grid_vtable;
}

static void notify(const struct ctx *c, struct state *s)
{
    u8 *sys, *app;
    s->changes++;
    if (s->pending) return;
    sys = c->system();
    app = sys ? c->app_of(sys) : 0;
    if (!app) return;
    s->pending = 1; s->pending_frames = 0;
    c->post(app, 0x17d, 0, c->callback);
    s->posts++;
}

static void write_out(const struct ctx *c, struct state *s)
{
    u8 *holder, *fs;
    u32 i, v, handle = 0;
    if (!c->file_holder) return;                    /* 0 but in a test build: no file of the state on the card */
    holder = c->file_holder(); fs = holder ? rdp(holder, 0x14) : 0;
    char name[16];
    if (!fs) { s->failed++; return; }
    name[0] = 'C'; name[1] = ':'; name[2] = '\\'; name[3] = 'M'; name[4] = 'V';
    v = (s->boot & 0xffffu) << 8 | (s->dumps & 0xffu);
    for (i = 0; i < 6; i++) {
        u32 x = (v >> (20 - 4 * i)) & 15;
        name[5 + i] = (char)(x < 10 ? '0' + x : 'A' + x - 10);
    }
    name[11] = '.'; name[12] = 'B'; name[13] = 'I'; name[14] = 'N'; name[15] = 0;
    s->dumps++;
    {
        const u8 *vt = rdp(fs, 0);
        u32 (*open)(u8 *, const char *, u32, u32 *, u32) = (u32 (*)(u8 *, const char *, u32, u32 *, u32))rdp(vt, 0x20);
        u32 (*write)(u8 *, u32, const void *, u32, u32) = (u32 (*)(u8 *, u32, const void *, u32, u32))rdp(vt, 0x2c);
        u32 (*close)(u8 *, u32, u32) = (u32 (*)(u8 *, u32, u32))rdp(vt, 0x24);
        if (!open(fs, name, 0, &handle, 0)) { s->failed++; return; }
        s->written++;
        write(fs, handle, s, sizeof *s, 0);
        close(fs, handle, 0);
    }
}

/* The zones of this frame into s->fresh; taken as the scene unless the whole frame jumped (then the next one is). */
static void compute(struct state *s, const struct layout *l, const u8 *object)
{
    const u8 *set = rdp(object, 8), *result = sane(set) ? rdp(set, 8) : 0, *lvx = rdp(object, 0x1474), *fs = rdp(object, 0x20);
    const u32 *raw;
    u32 columns, rows, gain, base, time_us, crop, z, n = 0;
    s32 lv_av, mean = 0, d;

    if (!sane(result) || !sane(lvx) || !s->map) { s->bad++; return; }
    columns = *(const u16 *)result; rows = *(const u16 *)(result + 2);
    raw = (const u32 *)rdp(result, 0x1400c);
    gain = rd32(lvx, 0x20); time_us = rd32(lvx, 0xa0); base = rd32(set, 0x94);
    if (!columns || columns > MAX_GRID || !rows || rows > MAX_GRID || !sane((const u8 *)raw) || !gain || !time_us || !base) { s->bad++; return; }
    crop = sane(fs) ? fs[0x3b2] : 0;
    if (crop > 2) crop = 0;
    if (s->map_density != s->density || s->map_crop != crop || s->columns != columns || s->rows != rows) {
        meter_map(l, columns, rows, meter_crop(crop), s->map, s->work);
        for (z = 0; z < l->zones; z++) s->falloff[z] = (s16)meter_falloff(l, z, meter_crop(crop));
        s->map_density = s->density; s->map_crop = (u8)crop; s->crop = (u8)crop; s->columns = columns; s->rows = rows;
    }
    meter_zones(l, s->map, raw, columns, rows, s->sum, s->count);
    s->gain = gain; s->base = base; s->time_us = time_us; s->lv_av_bits = rd32(lvx, 0x60);
    s->gain_9c = rd32(lvx, 0x9c); s->av_1488_bits = rd32(object, 0x1488);
    lv_av = meter_float_q8(s->lv_av_bits);
    for (z = 0; z < l->zones; z++) {
        s32 v = NONE;
        if (s->count[z] && s->sum[z]) {
            v = meter_scene(s->sum[z], s->count[z], gain, base, time_us, lv_av, s->falloff[z]);
            if (v > 32767) v = 32767;
            if (v < -32767) v = -32767;
            mean += v; n++;
        }
        s->fresh[z] = (s16)v;
    }
    if (!n) { s->bad++; return; }
    mean = mean < 0 ? -(s32)meter_udiv((u32)-mean, n) : (s32)meter_udiv((u32)mean, n);
    d = mean - s->mean;
    if (d < 0) d = -d;
    if (s->have && !s->jump && d > JUMP) { s->jump = 1; s->jumps++; return; }
    s->jump = 0; s->mean = mean;
    for (z = 0; z < l->zones; z++) { s->older[z] = s->have ? s->scene[z] : s->fresh[z]; s->scene[z] = s->fresh[z]; }
    if (s->have < 2) s->have++;
    s->computes++;
}

static void frame(const struct ctx *c, const u8 *object)
{
    struct state *s = (struct state *)*c->slot;
    struct layout l;
    const s16 *src;
    u8 *holder, *rec;
    u32 z, differ = 0, style, density;

    if (!s) {
        u8 *timer, *th = c->timer_holder();
        s = (struct state *)c->alloc(sizeof *s);
        if (!s) return;
        clear(s, sizeof *s);
        s->magic = MAGIC; s->version = VERSION; s->bytes = sizeof *s;
        s->map = (u8 *)c->alloc(MAX_GRID * MAX_GRID);
        s->map_density = 0xff; s->map_crop = 0xff;
        timer = th ? rdp(th, 0xc) : 0;
        s->boot = timer ? c->tick(timer) : 0;
        s->boot ^= s->boot >> 13;
        *c->slot = (uptr)s;
    }
    s->frames++;
    if (s->pending && ++s->pending_frames > PENDING_FRAMES) s->pending = 0;
    if (s->dump && !s->half) {
        s->dump = 0;
        if (s->dumps < MAX_DUMPS) write_out(c, s);
    }
    style = (u32)c->settings[0] | (u32)c->settings[1] << 8;
    s->settings = style;
    density = (style >> SET_ZONES_SHIFT) & 3u;
    if (density >= DENSITIES) density = 0;
    if (style & SET_SQUARE) density |= 4u;          /* s->density: bits 0..1 the density, bit 2 squares */
    if (density != s->density) { s->density = (u8)density; s->have = 0; }   /* the values were another layout's */
    if (!(style & SET_ON) || !s->half) {
        if (s->show) { s->show = 0; notify(c, s); }
        return;
    }
    if (s->frames % EVERY) return;
    meter_layout(s->density & 3u, s->density >> 2, &l);
    if (sane(object)) compute(s, &l, object);
    if (!s->have) return;
    holder = c->ae_holder();
    rec = holder ? rdp(holder, 8) : 0;
    if (!sane(rec)) return;
    s->tv_bits = rd32(rec, 0xd0); s->av_bits = rd32(rec, 0xd4); s->sv_bits = rd32(rec, 0xd8);
    s->exposure = meter_float_q8(s->tv_bits) + meter_float_q8(s->av_bits) - meter_float_q8(s->sv_bits) + 5 * 256;
    src = s->scene;
    for (z = 0; z < l.zones; z++) {
        s32 t = 0;
        if (src[z] != NONE) {
            t = meter_thirds(src[z] - s->exposure - METER_ZERO);
            if (t > 12) t = 12;
            if (t < -12) t = -12;
        }
        s->next[z] = (signed char)t;
        if (s->shown[z] != s->next[z]) differ = 1;
    }
    if (differ || !s->show || style != s->style) {
        for (z = 0; z < l.zones; z++) s->shown[z] = s->next[z];
        s->style = style;
        s->show = 1;
        notify(c, s);
    }
}

static void key(const struct ctx *c, u32 sw, const u32 *event)
{
    struct state *s = (struct state *)*c->slot;
    u32 kind, z, style;
    if (!s || !event) return;
    kind = event[0] & 0xffu;
    if (sw == 2) {
        if (kind == 2 && !s->half) {
            s->full = 0; s->have = 0; s->jump = 0;
            s->half = 1; s->keys++;
        } else if (kind == 1) {
            if (s->half) { s->half = 0; s->dump = 1; }
            s->full = 0;
        }
    } else if (sw == 3) {
        if (kind == 2 && s->half) {
            style = (u32)c->settings[0] | (u32)c->settings[1] << 8;
            if ((style & SET_ON) && (style & SET_BURN) && s->have && s->show) {       /* this picture gets what the screen shows */
                for (z = 0; z < MAX_ZONES; z++) s->burn_shown[z] = s->shown[z];
                s->burn_style = s->style; s->burn_density = s->density; s->burn_frame = s->frames; s->burn = 1;
            } else s->burn = 0;
            s->full = 1;
        } else if (kind == 1) s->full = 0;
    }
}

/* A picture as the image pipeline describes it (tools/gr4v120/datestamp/datestamp.c): YCbCr 4:2:2, Cb and Cr
   interleaved in a plane of their own, a window into a larger buffer (stride, c_height are the buffer's). */
struct picture {
    u8 format, pad[3];
    u8 *y, *c;
    u32 size;
    u16 width, height, stride, c_height, x, y_off;
    u8 tail[4];
};
struct paint { const struct picture *p; s32 x0, y0; u32 sx, sy; s32 cx0, cy0, cx1, cy1; };   /* where the screen's corner is in the picture; picture pixels a screen pixel, 16.16; the photo's part */

static u32 plane(const u8 *a) { return (u32)(uptr)a >= 0x40000000u && (u32)(uptr)a < 0xc0000000u; }
static u32 picture_ok(const struct picture *p)
{
    return plane((const u8 *)p) && !((u32)(uptr)p & 3u) && p->format == 1 && plane(p->y) && plane(p->c) && p->width >= 120 && p->height >= 80 && p->width <= 12000 && p->height <= 12000 && p->stride >= p->width && p->c_height >= p->height;
}

/* One rectangle of the screen's drawing in the picture: blended to white or black (or grey), the colour taken out
   by the same share.  The shares are those of the screen's colours. */
static void burn_fill(void *user, s32 x, s32 y, s32 w, s32 h, u32 colour)
{
    const struct paint *q = (const struct paint *)user;
    const struct picture *p = q->p;
    u32 luma = colour == C_DARK || colour == C_TEXT_DARK ? 16u : colour == C_GREY ? 100u : 235u;
    u32 a = colour == C_OUTLINE ? 179u : colour == C_BRIGHT ? 115u : colour == C_DARK ? 141u : colour == C_GREY ? 128u : 256u, b = 256u - a;
    s32 xa = q->x0 + (s32)(((u32)(x < 0 ? 0 : x) * q->sx) >> 16), xb = q->x0 + (s32)(((u32)(x + w < 0 ? 0 : x + w) * q->sx) >> 16);
    s32 ya = q->y0 + (s32)(((u32)(y < 0 ? 0 : y) * q->sy) >> 16), yb = q->y0 + (s32)(((u32)(y + h < 0 ? 0 : y + h) * q->sy) >> 16);
    s32 i, j;
    if (xa < q->cx0) xa = q->cx0;
    if (ya < q->cy0) ya = q->cy0;
    if (xb > q->cx1) xb = q->cx1;
    if (yb > q->cy1) yb = q->cy1;
    if (xa >= xb || ya >= yb) return;
    for (j = ya; j < yb; j++) {
        u8 *row = p->y + (u32)j * p->stride, *crow = p->c + (u32)j * p->stride;
        for (i = xa; i < xb; i++) row[i] = (u8)((row[i] * b + luma * a) >> 8);
        for (i = xa & ~1; i < ((xb + 1) & ~1); i++) crow[i] = (u8)((crow[i] * b + 128u * a) >> 8);
    }
}

/* At the start of the JPEG encoding step (config: its configuration, with the pictures about to be compressed: the
   photo, its screennail, ...): the picture taken while the display showed values gets them drawn in, as the screen
   had them, over the whole photo. */
static void jpeg(const struct ctx *c, const u32 *config)
{
    struct state *s = (struct state *)*c->slot;
    const struct picture *seen[4], *mainp;
    struct layout l;
    void *cache;
    u32 i, j, z;
    if (!s || !s->burn || !plane((const u8 *)config) || ((u32)(uptr)config & 3u)) return;
    s->burn = 0;
    if (s->frames - s->burn_frame > 300u) return;                      /* not that picture any more (live view frames since) */
    for (i = 0; i < 4; i++) {
        const struct picture *p = (const struct picture *)config[(0x3c >> 2) + i];
        seen[i] = 0;
        if (!picture_ok(p)) continue;
        for (j = 0; j < i; j++) if (seen[j] && seen[j]->y == p->y) break;
        if (j == i) seen[i] = p;
    }
    mainp = seen[0];
    if (!mainp) return;
    meter_layout(s->burn_density & 3u, s->burn_density >> 2, &l);
    cache = c->cache();
    for (i = 0; i < 4; i++) {
        const struct picture *p = seen[i];
        struct paint q;
        u32 pw, ph, rw, rh, fw, fh, a, b;
        if (!p) continue;
        pw = p->width; ph = p->height; rw = pw; rh = ph;
        if (p != mainp) {                                              /* the photo inside bars, where the shapes differ */
            u32 a1 = pw * mainp->height, a2 = ph * mainp->width;
            if (a1 > a2 + (a2 >> 6)) rw = meter_udiv(a2, mainp->height);
            else if (a2 > a1 + (a1 >> 6)) rh = meter_udiv(a1, mainp->width);
        }
        q.p = p; q.cx0 = (s32)((pw - rw) >> 1); q.cy0 = (s32)((ph - rh) >> 1); q.cx1 = q.cx0 + (s32)rw; q.cy1 = q.cy0 + (s32)rh;
        /* The screen is the 3:2 frame; a photo of another shape is its middle (full height, or full width). */
        if (rw * 2u > rh * 3u) { fw = rw; fh = meter_udiv(rw * 2u, 3u); } else { fh = rh; fw = meter_udiv(rh * 3u, 2u); }
        q.x0 = q.cx0 + ((s32)rw - (s32)fw) / 2; q.y0 = q.cy0 + ((s32)rh - (s32)fh) / 2;
        q.sx = meter_udiv(fw << 16, SCREEN_W); q.sy = meter_udiv(fh << 16, SCREEN_H);
        a = ((u32)(uptr)p->y + (u32)q.cy0 * p->stride) & ~63u; b = ((u32)(uptr)p->y + (u32)q.cy1 * p->stride + 63u) & ~63u;
        c->cache_in(cache, a, b - a);
        a = ((u32)(uptr)p->c + (u32)q.cy0 * p->stride) & ~63u; b = ((u32)(uptr)p->c + (u32)q.cy1 * p->stride + 63u) & ~63u;
        c->cache_in(cache, a, b - a);
        for (z = 0; z < l.zones; z++) meter_draw_zone(&l, z, s->burn_shown[z], ((s->burn_style >> 8) & 7u) ^ 3u, s->burn_style & SET_BARE, burn_fill, &q);
        a = ((u32)(uptr)p->y + (u32)q.cy0 * p->stride) & ~63u; b = ((u32)(uptr)p->y + (u32)q.cy1 * p->stride + 63u) & ~63u;
        c->cache_out(cache, a, b - a);
        a = ((u32)(uptr)p->c + (u32)q.cy0 * p->stride) & ~63u; b = ((u32)(uptr)p->c + (u32)q.cy1 * p->stride + 63u) & ~63u;
        c->cache_out(cache, a, b - a);
    }
    s->burns++;
}

/* The matte of an added ratio (the live-view shade, shade.ts): the six words after the state pointer's, written by the
   shade each time it has gone over a root's bands, just before this module is called for that root. argb 0: this root
   has none. The photo's window is (left, top, photo_w, photo_h) on the surface; all the rest of it is band. */
struct bands { u32 argb, top, photo_h, left, photo_w, surface; };

struct canvas {
    u32 *buffer; s32 width, height; const u32 *colours;
    u32 band;                           /* the matte's ARGB, 0 without one (or an opaque one: nothing is drawn on that) */
    s32 bx0, by0, bx1, by1;             /* the photo's window: outside it is the matte */
    u32 over[COLOURS];                  /* each colour as it is on the matte */
};

/* A colour on the matte, as one pixel of the layer (ARGB, not premultiplied): what the screen shows of a zone drawn
   over a band.  The alpha stops at 0xFE: a zone's dark text over a black band would otherwise be 0xFF000000, the
   UI's own opaque black, and the module tells its pixels on a band by their value. */
static u32 over(u32 colour, u32 band)
{
    u32 az = colour >> 24, ab = band >> 24, rest = meter_udiv((255u - az) * ab + 127u, 255u), a = az + rest, out, k;
    if (!a) return 0;
    out = (a > 0xfeu ? 0xfeu : a) << 24;
    for (k = 0; k < 24; k += 8) {
        u32 v = meter_udiv(((colour >> k) & 255u) * az + ((band >> k) & 255u) * rest + (a >> 1), a);
        out |= (v > 255u ? 255u : v) << k;
    }
    return out;
}

/* The matte of this surface, if the shade has just drawn one that lets the live view through. */
static u32 matte(const struct ctx *c, const u8 *surface, struct canvas *cv)
{
    const volatile u32 *b = (const volatile u32 *)c->slot + 1;
    u32 argb = b[0], k;
    cv->band = 0;
    if (!argb || (argb >> 24) == 0xffu || b[5] != (u32)(uptr)surface) return 0;
    cv->by0 = (s32)b[1]; cv->by1 = cv->by0 + (s32)b[2]; cv->bx0 = (s32)b[3]; cv->bx1 = cv->bx0 + (s32)b[4];
    if (cv->bx0 < 0 || cv->by0 < 0 || cv->bx1 < cv->bx0 || cv->by1 < cv->by0) return 0;
    cv->band = argb;
    for (k = 0; k < COLOURS; k++) cv->over[k] = over(c->colours[k], argb);
    return argb;
}

static u32 one_of(u32 v, const u32 *six) { return v == six[0] || v == six[1] || v == six[2] || v == six[3] || v == six[4] || v == six[5]; }

static void fill(void *user, s32 x, s32 y, s32 w, s32 h, u32 colour)
{
    const struct canvas *cv = (const struct canvas *)user;
    const u32 *k = cv->colours;
    u32 argb = k[colour], a0 = k[0] >> 24, a1 = k[1] >> 24, a2 = k[2] >> 24, a3 = k[3] >> 24, a4 = k[4] >> 24, a5 = k[5] >> 24;
    s32 i, j;
    if (x < 0) { w += x; x = 0; }
    if (y < 0) { h += y; y = 0; }
    if (x + w > SCREEN_W) w = SCREEN_W - x;
    if (y + h > SCREEN_H) h = SCREEN_H - y;
    if (w <= 0 || h <= 0) return;
    for (j = 0; j < h; j++) {
        u32 *p = cv->buffer + (u32)(y + j) * (u32)cv->width + (u32)x;
        u32 row_in = !cv->band || (y + j >= cv->by0 && y + j < cv->by1);
        for (i = 0; i < w; i++) {
            u32 v = p[i], a = v >> 24, own = !a || a == a0 || a == a1 || a == a2 || a == a3 || a == a4 || a == a5;
            if (row_in && (!cv->band || (x + i >= cv->bx0 && x + i < cv->bx1))) { if (own) p[i] = argb; }
            /* on the matte: over it, where the pixel is the matte's own or the module's (as it is on a matte, or bare) */
            else if (own || v == cv->band || one_of(v, cv->over)) p[i] = cv->over[colour];
        }
    }
}

static u8 *controller(const struct ctx *c)
{
    u8 *sys = c->system(), *app = sys ? c->app_of(sys) : 0;
    return app ? c->current(app) : 0;
}

static void rendered(const struct ctx *c, u8 *root)
{
    struct state *s = (struct state *)*c->slot;
    struct layout l;
    struct canvas cv;
    const u8 *surface;
    u32 z, shooting, on, format, width, height;
    if (!s) return;
    shooting = shooting_root(c, root);
    s->seen = controller(c);
    if (shooting) { s->root = root; s->renders++; }
    /* Values belong on the shooting screen only: while the controller is the one that was there when a half-press
       showed them (not in playback, the menus, the ADJ screen). */
    on = s->show && s->ctrl && s->seen == s->ctrl;
    if (shooting && s->show && !on) s->elsewhere++;
    if (!(shooting && on) && !s->drawn) return;
    surface = sane(root) ? rdp(root, 0xec) : 0;
    if (!sane(surface)) { s->skipped++; return; }
    format = surface[2]; width = *(const u16 *)(surface + 0x18); height = *(const u16 *)(surface + 0x1a);
    cv.buffer = (u32 *)rdp(surface, 8); cv.width = (s32)width; cv.height = (s32)height; cv.colours = c->colours;
    if (format != 5 || !cv.buffer || ((uptr)cv.buffer & 3u) || width < SCREEN_W || height < SCREEN_H) { s->skipped++; return; }
    matte(c, surface, &cv);
    if (shooting && on) {
        s->band = cv.band;
        s->surface[0] = format; s->surface[1] = width; s->surface[2] = height; s->surface[3] = (u32)(uptr)cv.buffer;
        meter_layout(s->density & 3u, s->density >> 2, &l);
        for (z = 0; z < l.zones; z++) meter_draw_zone(&l, z, s->shown[z], ((s->style >> 8) & 7u) ^ 3u, s->style & SET_BARE, fill, &cv);
        s->draws++; s->drawn = 1;
    } else if ((u32)(uptr)cv.buffer == s->surface[3]) {
        /* Its own pixels are still on this surface and do not belong there any more: taken off. */
        /* Where this root has a matte now, the matte is put back; elsewhere nothing. Its pixels on a matte are told by
           their value (as they were drawn over the matte of then). */
        const u32 *k = c->colours;
        u32 a0 = k[0] >> 24, a1 = k[1] >> 24, a2 = k[2] >> 24, a3 = k[3] >> 24, a4 = k[4] >> 24, a5 = k[5] >> 24, i, j, was[COLOURS], had = s->band;
        for (i = 0; i < COLOURS; i++) was[i] = had ? over(k[i], had) : 0;
        for (j = 0; j < SCREEN_H; j++) {
            u32 *p = cv.buffer + j * width;
            u32 row_in = !cv.band || ((s32)j >= cv.by0 && (s32)j < cv.by1);
            for (i = 0; i < SCREEN_W; i++) {
                u32 v = p[i], a = v >> 24;
                if ((a && (a == a0 || a == a1 || a == a2 || a == a3 || a == a4 || a == a5)) || (had && one_of(v, was)))
                    p[i] = row_in && (!cv.band || ((s32)i >= cv.bx0 && (s32)i < cv.bx1)) ? 0 : cv.band;
            }
        }
        s->erased++; s->drawn = 0; s->band = 0;
    }
}

static void callback(const struct ctx *c)
{
    struct state *s = (struct state *)*c->slot;
    if (!s) return;
    s->pending = 0;
    s->callbacks++;
    if (s->half) s->ctrl = controller(c);
    if (shooting_root(c, s->root)) { c->invalidate(s->root); s->invalidated++; }
}

u32 meterview(const struct ctx *c, u32 which, uptr a, uptr b)
{
    if (c->magic != MAGIC) return 0;
    if (which == 0) frame(c, (const u8 *)a);
    else if (which == 1) key(c, (u32)a, (const u32 *)b);
    else if (which == 2) rendered(c, (u8 *)a);
    else if (which == 3) callback(c);
    else if (which == 4) jpeg(c, (const u32 *)a);
    return 0;
}
