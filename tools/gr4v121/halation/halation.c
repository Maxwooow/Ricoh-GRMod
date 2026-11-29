/* SPDX-License-Identifier: GPL-2.0-only
 *
 * GR Mod: halation for the added Image Control slots and edited Cinema slots (Ricoh GR IV, firmware 1.11).
 *
 * Called at the start of JpegEncodeMacroProcess::Execute with the process configuration, like the
 * date imprint (tools/gr4v121/datestamp/datestamp.c), before it. The configuration lists the YCbCr 4:2:2
 * pictures the JPEG encoder is about to compress (main picture, screennail, thumbnail). When the
 * picture was developed with a look that has halation (an added slot, or Cinema Yellow / Green
 * with a preset) and its level ("Halation" on the parameter screen, the slider of Cinema's Toning)
 * is not off, the light of the highlights spreads
 * around them as on CineStill 800T (cinema film without its anti-halation layer): light that went
 * through the film comes back from the base and exposes the red layer again, a little the green.
 *   1. light: of the brighter of Y and red, through the look's own table (256 values, 0..16384),
 *      averaged down to a picture at most 1024 wide and high. The table (made by GR Mod) takes the
 *      value back through the look to the light it was, and starts softly (the square of the
 *      light above a start, in linear light): a lamp that brightens fades in instead of popping;
 *   2. spread with two widths together (a narrow fringe and a wider glow; three box passes each
 *      way for each), relative to the picture's width;
 *   3. the spread light times the level's gain picks, from a table, how much red, green and blue
 *      are lifted towards white ("screen"): red first, so the glow is red, orange near strong
 *      light, and white highlights stay white.
 * Every picture is done on its own, with the widths scaled to it, so the screennail and the
 * thumbnail match the main picture. The parameters (fitted to CineStill 800T pictures) and the
 * table are made by GR Mod (halation.ts); GR Mod's preview runs the same integer steps.
 *
 * Which look and level: `stash` (written by the development step that reads the frame's record,
 * see lookstash.ts): bits 0..7 the style, 8..15 the level (0 off, 1 weak, 2 medium, 3 strong), bit 16 valid,
 * bit 17 white.
 *
 * White (0.8.2, highlight diffusion like the GR IV HDF): the light of each highlight spreads in its
 * own colour (three maps: the light times red, green, blue over the brightest of them) and each
 * channel is lifted by its own map, all by the same table: a white lamp blooms white, a red sign red.
 *
 * White, GR Mod 0.9 (`struct scatter`, when the context has one): Weak and Medium scatter like a
 * diffusion filter (Black Pro-Mist, the GR IV HDF): no start, a share k of all the light (in linear
 * light) is spread with three widths and laid back over the picture, (1 - k) L + k blur(E). E is
 * the light with the highlights opened up again (a clipped lamp was brighter than white: times
 * 1 + 7 x^2 by how far the brightest channel is above 0.55 of white), so lamps glow and the rest
 * gets a faint haze. Strong is the 0.8.2 white glow with a lower start (150 of 255 as Standard
 * renders grey, its own table per look) and a smaller gain. Without a `struct scatter` (GR III /
 * IIIx, and files of 0.8.2..0.8.9) white is the 0.8.2 glow at every level.
 *
 * Position-independent: no global data, every address comes in through `struct ctx`. No division
 * (the module must not need a run-time library).
 */
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef int s32;

struct picture {
  u8 format;          /* 1: YCbCr 4:2:2, Cb/Cr interleaved in their own plane */
  u8 pad[3];
  u8 *y;
  u8 *c;
  u32 size;
  u16 width, height, stride, c_height;
  u16 x, y_off;
  u8 tail[4];
};

struct params {
  u16 narrow, wide;   /* box radius of the two spreads, in 1/4096 of the picture's width */
  u16 mix;            /* share of the narrow spread, of 256 */
  u16 pad[5];
};

/* One look with halation. */
struct look {
  u16 gain[4];        /* weak, medium, strong, 0: table index = light * gain >> 10 */
  u16 light[256];     /* light (0..16384) of a value (the brighter of Y and red) */
};

/* White's Weak and Medium (scatter), and Strong's own light (see the header). */
struct scatter {
  u32 magic;          /* 'HSC1' */
  u16 k[2];           /* Weak, Medium: share of the light scattered, of 4096 */
  u16 rad[3];         /* box radius of the three spreads, in 1/4096 of the picture's width */
  u16 weight[3];      /* their shares, of 256 (together 256) */
  u16 strong_gain;    /* Strong: table index = light * gain >> 10, as `look.gain` */
  u16 pad;
  const u16 *lin;     /* 256: linear light (0..16384) of a level */
  const u16 *expand;  /* 256: by the brightest channel's level, how much brighter the light was, of 256 (256..2048) */
  const u8 *srgb;     /* 16385: the level of a linear light (0..16384) */
  const u16 *strong;  /* `count` x 256: Strong's light of each look, as `look.light` */
};

#define SCATTER_MAGIC 0x31435348u /* 'HSC1' */
#define LIN_MAX 16384u

#define LUT_N 4096    /* lut[0..N) red, [N..2N) green, [2N..3N) blue: lift towards white, of 255;
                         [3N..4N) the lift of every channel for the white glow */

struct ctx {
  void *(*cache)(void);                              /* 0x53918d48 */
  void (*invalidate)(void *cache, u32 addr, u32 n);  /* 0x53918dd8 */
  void (*clean)(void *cache, u32 addr, u32 n);       /* 0x53918dc4 */
  void *(*alloc)(u32 n);                             /* 0x53909154 */
  void (*release)(void *p);                          /* 0x53909190 */
  const volatile u32 *stash;
  const u8 *lut;
  const struct look *looks;
  u32 count;          /* entries of `looks` */
  const struct scatter *scatter; /* white's Weak / Medium / Strong of GR Mod 0.9, or 0 (0.8.2 white glow) */
  struct params p;
  u32 magic;          /* 'HAL4' */
  u8 look_map[64];    /* style -> entry of `looks` + 1, 0: no halation */
#ifdef STATUS
  volatile u32 *status; /* GR III test builds: how far the last call got (see `REPORT`) */
#endif
};

#define STASH_VALID 0x10000u
#define STASH_WHITE 0x20000u
#define SMALL_MAX 1024u
#define E_MAX 16384u

static int ram(const void *p) {
  u32 a = (u32)p;
  return a >= 0x40000000u && a < 0xc0000000u && (a & 3) == 0;
}

#ifdef STATUS
/* Status word of GR III's diagnostic build, printed on the photo by the date module's diagnostics:
 * bits 0..7 how far the call got (1 entered, 2 no valid stash, 3 look without halation, 5 level,
 * 6 light, 8 done), 8..11 pictures processed, 12..15 pictures whose buffers could not be
 * allocated, 16..23 format byte of the first picture, 24..27 why the first picture was refused
 * (1 format, 2 planes, 4 size, 8 stride / CbCr height). */
#define REPORT(k, v) (*(k)->status = (v))
#define COUNT(k, v) (*(k)->status += (v))
#else
#define REPORT(k, v) ((void)0)
#define COUNT(k, v) ((void)0)
#endif

static int picture_ok(const struct picture *p) {
  u32 w = p->width, h = p->height;
  if (p->format != 1 || !ram(p->y) || !ram(p->c) || w < 64 || h < 48 || p->stride < w || p->c_height < h) return 0;
  return w <= 12000 && h <= 12000;
}

/* n / d for small numbers, by shift and subtract. */
static u32 udiv(u32 n, u32 d) {
  u32 q = 0, r = 0;
  s32 i;
  if (!d) return 0;
  for (i = 31; i >= 0; i--) {
    r = (r << 1) | ((n >> i) & 1);
    if (r >= d) { r -= d; q |= 1u << i; }
  }
  return q;
}

static void sync(const struct ctx *k, void *cache, const struct picture *p, int clean) {
  u32 a, b;
  a = (u32)p->y & ~63u; b = ((u32)p->y + (u32)p->height * p->stride + 63) & ~63u;
  if (clean) k->clean(cache, a, b - a); else k->invalidate(cache, a, b - a);
  a = (u32)p->c & ~63u; b = ((u32)p->c + (u32)p->height * p->stride + 63) & ~63u;
  if (clean) k->clean(cache, a, b - a); else k->invalidate(cache, a, b - a);
}

/* Box blur of radius r along one row: n values, through `tmp` (n values). */
static void box(u16 *v, u32 n, u32 r, u32 recip, u16 *tmp) {
  u32 i, sum, lo, hi;
  s32 j;
  if (n < 2) return;
  for (i = 0; i < n; i++) tmp[i] = v[i];
  sum = 0;
  for (j = -(s32)r; j <= (s32)r; j++) sum += tmp[j < 0 ? 0 : ((u32)j >= n ? n - 1 : (u32)j)];
  /* the values from r on whose window is inside the row: [lo, hi); before and after, the row's ends count again */
  lo = r < n ? r : n;
  hi = n > r + 1 ? n - r - 1 : 0;
  if (hi < lo) hi = lo;
  for (i = 0; i < lo; i++) {
    u32 in = i + r + 1;
    v[i] = (u16)((sum * recip) >> 16);
    sum -= tmp[0];
    sum += tmp[in >= n ? n - 1 : in];
  }
  for (; i < hi; i++) {
    v[i] = (u16)((sum * recip) >> 16);
    sum -= tmp[i - r];
    sum += tmp[i + r + 1];
  }
  for (; i < n; i++) {
    v[i] = (u16)((sum * recip) >> 16);
    sum -= tmp[i - r];
    sum += tmp[n - 1];
  }
}

/* The same along every column at once, row after row (the values of a column are sw apart: taken one
 * column at a time they are a cache line each), with a running sum per column (`sum`, sw values). A row
 * is written while rows above it are still needed as they were: `keep` (r + 2 rows) holds the first row
 * and the last r + 1 rows before they were written. The numbers are those of `box` on each column. */
static void box_columns(u16 *v, u32 sw, u32 sh, u32 r, u32 recip, u16 *keep, u32 *sum) {
  u16 *ring = keep + sw;
  u32 x, y, slot = 0, next;
  s32 j;
  if (sh < 2) return;
  for (x = 0; x < sw; x++) { keep[x] = v[x]; sum[x] = 0; }
  for (j = -(s32)r; j <= (s32)r; j++) {
    const u16 *t = v + (j < 0 ? 0 : ((u32)j >= sh ? sh - 1 : (u32)j)) * sw;
    for (x = 0; x < sw; x++) sum[x] += t[x];
  }
  for (y = 0; y < sh; y++) {
    u32 in = y + r + 1;
    /* Leaving the window: row y - r as it was (the first row before it), which the ring holds in the
     * place after this row's (r + 1 places, row y in place y mod r + 1); entering: row y + r + 1, not written yet. */
    const u16 *to, *ti = v + (in >= sh ? sh - 1 : in) * sw;
    u16 *d = v + y * sw, *was = ring + slot * sw;
    next = slot == r ? 0 : slot + 1;
    to = y > r ? ring + next * sw : keep;
    for (x = 0; x < sw; x++) {
      u32 t = sum[x], here = d[x];
      was[x] = (u16)here;
      sum[x] = t - to[x] + ti[x];
      d[x] = (u16)((t * recip) >> 16);
    }
    slot = next;
  }
}

/* Box radius of a spread `rad` (1/4096 of the width sw): 0 = none. */
static u32 radius(u32 rad, u32 sw) {
  u32 r = (rad * sw + 2048) >> 12;
  return r > 200 ? 200 : r;
}

/* Three box passes each way; `keep` has radius + 2 rows. */
static void spread(u16 *v, u32 sw, u32 sh, u32 rad, u16 *tmp, u16 *keep, u32 *sum) {
  u32 r = radius(rad, sw), recip, pass, y;
  if (r < 1) return;
  recip = udiv(65536u, 2 * r + 1);
  for (pass = 0; pass < 3; pass++) {
    for (y = 0; y < sh; y++) box(v + y * sw, sw, r, recip, tmp);
    box_columns(v, sw, sh, r, recip, keep, sum);
  }
}

static s32 clamp8(s32 v) { return v < 0 ? 0 : (v > 255 ? 255 : v); }

/* Lift a colour towards white by h (0..255 of 255). */
static s32 lift(s32 v, u32 h) { return v + (s32)(((u32)(255 - v) * h * 257 + 32768) >> 16); }

/* The first entry of a lift table that is not 0 (LUT_N: none): a light whose index is below it lifts nothing. */
static u32 first_lift(const u8 *lut) {
  u32 t = 0;
  while (t < LUT_N && !lut[t]) t++;
  return t;
}

/* The first pair of pixels (even x) that reads the small picture from column sx0 + 1 on: the pairs before it
 * are between columns sx0 and sx0 + 1 (x * (256 >> s) + (128 >> s) - 128 >= 256 (sx0 + 1)). */
static u32 next_cell(u32 sx0, u32 s) { return ((((sx0 + 1) << s) + ((1u << s) >> 1)) + 1) & ~1u; }

static void halate(const struct ctx *k, void *cache, const struct picture *p, u32 gain, const u16 *light) {
  const struct params *P = &k->p;
  const u8 *lr = k->lut, *lg = k->lut + LUT_N, *lb = k->lut + 2 * LUT_N;
  u32 w = p->width, h = p->height, s = 0, q, F, sw, sh, x, y, i, n, T = first_lift(lr);
  u16 *small, *wide, *tmp, *row, *keep;
  u32 *acc, *sum;
  u8 *skip;
  while ((w >> s) > SMALL_MAX || (h >> s) > SMALL_MAX) s++;
  F = 1u << s;
  sw = (w + F - 1) >> s; sh = (h + F - 1) >> s;
  n = sw * sh;
  small = (u16 *)k->alloc(n * 2 + 8);
  wide = (u16 *)k->alloc(n * 2 + 8);
  keep = (u16 *)k->alloc((radius(P->wide > P->narrow ? P->wide : P->narrow, sw) + 2) * sw * 2 + 8);
  tmp = (u16 *)k->alloc((sw > sh ? sw : sh) * 2 + 8);
  acc = (u32 *)k->alloc(sw * 4 + 8);
  sum = (u32 *)k->alloc(sw * 4 + 8);
  row = (u16 *)k->alloc(sw * 2 + 8);
  skip = (u8 *)k->alloc(sw + 8);
  if (!small || !wide || !keep || !tmp || !acc || !sum || !row || !skip) { COUNT(k, 0x1000u); goto out; }
  COUNT(k, 0x100u);
  sync(k, cache, p, 0);

  /* 1. light (0..16384), of the brighter of Y and red through the look's table, averaged over F x F
   * blocks; from blocks of 4 x 4 on, every other pixel of every other row is enough */
  q = s >= 2 ? 1 : 0;
  for (y = 0; y < h; y += F) {
    u32 by = y >> s, yy, ylim = y + F > h ? h : y + F;
    for (x = 0; x < sw; x++) acc[x] = 0;
    for (yy = y; yy < ylim; yy += 1u << q) {
      const u8 *yr = p->y + yy * p->stride, *cr = p->c + yy * p->stride;
      for (x = 0; x < w; x += 1u << q) {
        s32 v = yr[x], red = v + ((91881 * ((s32)cr[x | 1] - 128) + 32768) >> 16);
        if (red > v) v = red;
        if (v > 255) v = 255;
        acc[x >> s] += light[v];
      }
    }
    for (x = 0; x < sw; x++) {
      u32 v = acc[x] >> (2 * (s - q));
      small[by * sw + x] = (u16)(v > E_MAX ? E_MAX : v);
    }
  }

  /* 2. the narrow and the wide spread, mixed */
  for (i = 0; i < n; i++) wide[i] = small[i];
  spread(small, sw, sh, P->narrow, tmp, keep, sum);
  spread(wide, sw, sh, P->wide, tmp, keep, sum);
  for (i = 0; i < n; i++) small[i] = (u16)((small[i] * P->mix + wide[i] * (256 - P->mix)) >> 8);

  /* 3. lift towards white by the table, bilinear from the small picture; per pair of pixels
   * (they share Cb and Cr): to RGB, lift, back. Where neither of two neighbouring columns of the
   * small picture has light enough to lift anything, the pairs between them are passed over. */
  for (y = 0; y < h; y++) {
    s32 fy = (s32)(((y << 8) + 128) >> s) - 128, sy0, sy1, wy;
    u32 maxv = 0, idx;
    u8 *yr = p->y + y * p->stride, *cr = p->c + y * p->stride;
    if (fy < 0) fy = 0;
    sy0 = fy >> 8; wy = fy & 255; sy1 = sy0 + 1;
    if ((u32)sy0 >= sh) sy0 = (s32)sh - 1;
    if ((u32)sy1 >= sh) sy1 = (s32)sh - 1;
    for (i = 0; i < sw; i++) {
      u32 v = ((u32)small[(u32)sy0 * sw + i] * (u32)(256 - wy) + (u32)small[(u32)sy1 * sw + i] * (u32)wy) >> 8;
      row[i] = (u16)v;
      if (v > maxv) maxv = v;
    }
    idx = (maxv * gain) >> 10;
    if (lr[idx >= LUT_N ? LUT_N - 1 : idx] == 0) continue;
    for (i = 0; i < sw; i++) {
      u32 a = row[i], b = row[i + 1 < sw ? i + 1 : sw - 1];
      idx = ((a > b ? a : b) * gain) >> 10;
      skip[i] = (idx >= LUT_N ? LUT_N - 1 : idx) < T;
    }
    for (x = 0; x + 1 < w; x += 2) {
      s32 fx = (s32)(((x << 8) + 128) >> s) - 128, sx0, sx1, wx, cb, crr, j, sb = 0, sr = 0;
      u32 l, hr, hg, hb;
      if (fx < 0) fx = 0;
      sx0 = fx >> 8; wx = fx & 255; sx1 = sx0 + 1;
      if (skip[sx0]) { x = next_cell((u32)sx0, s) - 2; continue; }
      if ((u32)sx1 >= sw) sx1 = (s32)sw - 1;
      l = ((u32)row[sx0] * (u32)(256 - wx) + (u32)row[sx1] * (u32)wx) >> 8;
      idx = (l * gain) >> 10;
      if (idx >= LUT_N) idx = LUT_N - 1;
      hr = lr[idx];
      if (!hr) continue;
      hg = lg[idx]; hb = lb[idx];
      cb = (s32)cr[x] - 128; crr = (s32)cr[x + 1] - 128;
      for (j = 0; j < 2; j++) {
        s32 Y = yr[x + j];
        s32 R = clamp8(Y + ((91881 * crr + 32768) >> 16));
        s32 G = clamp8(Y - ((22554 * cb + 46802 * crr - 32768) >> 16));
        s32 B = clamp8(Y + ((116130 * cb + 32768) >> 16));
        R = lift(R, hr); G = lift(G, hg); B = lift(B, hb);
        yr[x + j] = (u8)clamp8((19595 * R + 38470 * G + 7471 * B + 32768) >> 16);
        sb += -11059 * R - 21709 * G + 32768 * B;
        sr += 32768 * R - 27439 * G - 5329 * B;
      }
      cr[x] = (u8)clamp8(128 + ((sb + 65536) >> 17));
      cr[x + 1] = (u8)clamp8(128 + ((sr + 65536) >> 17));
    }
  }
  sync(k, cache, p, 1);
out:
  if (skip) k->release(skip);
  if (row) k->release(row);
  if (sum) k->release(sum);
  if (acc) k->release(acc);
  if (tmp) k->release(tmp);
  if (keep) k->release(keep);
  if (wide) k->release(wide);
  if (small) k->release(small);
}

/* The white glow: as halate, with a map per channel. */
static void halate_white(const struct ctx *k, void *cache, const struct picture *p, u32 gain, const u16 *light) {
  const struct params *P = &k->p;
  const u8 *lw = k->lut + 3 * LUT_N;
  u32 w = p->width, h = p->height, s = 0, q, F, sw, sh, x, y, i, n, c, T = first_lift(lw);
  u16 *map[3] = {0, 0, 0}, *row[3] = {0, 0, 0}, *wide = 0, *tmp = 0, *keep = 0;
  u32 *acc = 0, *sum = 0, *share = 0;
  u8 *skip = 0;
  while ((w >> s) > SMALL_MAX || (h >> s) > SMALL_MAX) s++;
  F = 1u << s;
  sw = (w + F - 1) >> s; sh = (h + F - 1) >> s;
  n = sw * sh;
  for (c = 0; c < 3; c++) {
    map[c] = (u16 *)k->alloc(n * 2 + 8);
    row[c] = (u16 *)k->alloc(sw * 2 + 8);
    if (!map[c] || !row[c]) { COUNT(k, 0x1000u); goto out; }
  }
  wide = (u16 *)k->alloc(n * 2 + 8);
  keep = (u16 *)k->alloc((radius(P->wide > P->narrow ? P->wide : P->narrow, sw) + 2) * sw * 2 + 8);
  tmp = (u16 *)k->alloc((sw > sh ? sw : sh) * 2 + 8);
  acc = (u32 *)k->alloc(3 * sw * 4 + 8);
  sum = (u32 *)k->alloc(sw * 4 + 8);
  share = (u32 *)k->alloc(256 * 4 + 8);
  skip = (u8 *)k->alloc(sw + 8);
  if (!wide || !keep || !tmp || !acc || !sum || !share || !skip) { COUNT(k, 0x1000u); goto out; }
  COUNT(k, 0x100u);
  sync(k, cache, p, 0);

  /* 1. light of the brightest channel through the look's table, shared out by colour: the light over
   * the brightest channel's value (of 256) depends on that value alone */
  share[0] = 0;
  for (i = 1; i < 256; i++) share[i] = light[i] ? udiv((u32)light[i] << 8, i) : 0;
  q = s >= 2 ? 1 : 0;
  for (y = 0; y < h; y += F) {
    u32 by = y >> s, yy, ylim = y + F > h ? h : y + F;
    for (x = 0; x < 3 * sw; x++) acc[x] = 0;
    for (yy = y; yy < ylim; yy += 1u << q) {
      const u8 *yr = p->y + yy * p->stride, *cr = p->c + yy * p->stride;
      for (x = 0; x < w; x += 1u << q) {
        s32 Y = yr[x], cb = (s32)cr[x & ~1u] - 128, crr = (s32)cr[x | 1] - 128;
        s32 R = clamp8(Y + ((91881 * crr + 32768) >> 16));
        s32 G = clamp8(Y - ((22554 * cb + 46802 * crr - 32768) >> 16));
        s32 B = clamp8(Y + ((116130 * cb + 32768) >> 16));
        s32 m = R > G ? (R > B ? R : B) : (G > B ? G : B);
        u32 f = share[m];
        if (!f) continue;
        acc[x >> s] += (f * (u32)R) >> 8;
        acc[sw + (x >> s)] += (f * (u32)G) >> 8;
        acc[2 * sw + (x >> s)] += (f * (u32)B) >> 8;
      }
    }
    for (c = 0; c < 3; c++) for (x = 0; x < sw; x++) {
      u32 v = acc[c * sw + x] >> (2 * (s - q));
      map[c][by * sw + x] = (u16)(v > E_MAX ? E_MAX : v);
    }
  }

  /* 2. per channel: the narrow and the wide spread, mixed */
  for (c = 0; c < 3; c++) {
    u16 *m = map[c];
    for (i = 0; i < n; i++) wide[i] = m[i];
    spread(m, sw, sh, P->narrow, tmp, keep, sum);
    spread(wide, sw, sh, P->wide, tmp, keep, sum);
    for (i = 0; i < n; i++) m[i] = (u16)((m[i] * P->mix + wide[i] * (256 - P->mix)) >> 8);
  }

  /* 3. lift each channel by its own map (pairs between two columns without light enough in any
   * channel are passed over, as in halate) */
  for (y = 0; y < h; y++) {
    s32 fy = (s32)(((y << 8) + 128) >> s) - 128, sy0, sy1, wy;
    u32 maxv = 0, idx;
    u8 *yr = p->y + y * p->stride, *cr = p->c + y * p->stride;
    if (fy < 0) fy = 0;
    sy0 = fy >> 8; wy = fy & 255; sy1 = sy0 + 1;
    if ((u32)sy0 >= sh) sy0 = (s32)sh - 1;
    if ((u32)sy1 >= sh) sy1 = (s32)sh - 1;
    for (c = 0; c < 3; c++) for (i = 0; i < sw; i++) {
      u32 v = ((u32)map[c][(u32)sy0 * sw + i] * (u32)(256 - wy) + (u32)map[c][(u32)sy1 * sw + i] * (u32)wy) >> 8;
      row[c][i] = (u16)v;
      if (v > maxv) maxv = v;
    }
    idx = (maxv * gain) >> 10;
    if (lw[idx >= LUT_N ? LUT_N - 1 : idx] == 0) continue;
    for (i = 0; i < sw; i++) {
      u32 i1 = i + 1 < sw ? i + 1 : sw - 1, m = 0;
      for (c = 0; c < 3; c++) {
        if (row[c][i] > m) m = row[c][i];
        if (row[c][i1] > m) m = row[c][i1];
      }
      idx = (m * gain) >> 10;
      skip[i] = (idx >= LUT_N ? LUT_N - 1 : idx) < T;
    }
    for (x = 0; x + 1 < w; x += 2) {
      s32 fx = (s32)(((x << 8) + 128) >> s) - 128, sx0, sx1, wx, cb, crr, j, sb = 0, sr = 0;
      u32 hc[3];
      if (fx < 0) fx = 0;
      sx0 = fx >> 8; wx = fx & 255; sx1 = sx0 + 1;
      if (skip[sx0]) { x = next_cell((u32)sx0, s) - 2; continue; }
      if ((u32)sx1 >= sw) sx1 = (s32)sw - 1;
      for (c = 0; c < 3; c++) {
        idx = ((((u32)row[c][sx0] * (u32)(256 - wx) + (u32)row[c][sx1] * (u32)wx) >> 8) * gain) >> 10;
        hc[c] = lw[idx >= LUT_N ? LUT_N - 1 : idx];
      }
      if (!hc[0] && !hc[1] && !hc[2]) continue;
      cb = (s32)cr[x] - 128; crr = (s32)cr[x + 1] - 128;
      for (j = 0; j < 2; j++) {
        s32 Y = yr[x + j];
        s32 R = lift(clamp8(Y + ((91881 * crr + 32768) >> 16)), hc[0]);
        s32 G = lift(clamp8(Y - ((22554 * cb + 46802 * crr - 32768) >> 16)), hc[1]);
        s32 B = lift(clamp8(Y + ((116130 * cb + 32768) >> 16)), hc[2]);
        yr[x + j] = (u8)clamp8((19595 * R + 38470 * G + 7471 * B + 32768) >> 16);
        sb += -11059 * R - 21709 * G + 32768 * B;
        sr += 32768 * R - 27439 * G - 5329 * B;
      }
      cr[x] = (u8)clamp8(128 + ((sb + 65536) >> 17));
      cr[x + 1] = (u8)clamp8(128 + ((sr + 65536) >> 17));
    }
  }
  sync(k, cache, p, 1);
out:
  if (skip) k->release(skip);
  if (share) k->release(share);
  if (sum) k->release(sum);
  if (acc) k->release(acc);
  if (tmp) k->release(tmp);
  if (keep) k->release(keep);
  if (wide) k->release(wide);
  for (c = 0; c < 3; c++) {
    if (row[c]) k->release(row[c]);
    if (map[c]) k->release(map[c]);
  }
}

/* White's Weak and Medium: (1 - k) L + k blur(E), in linear light, per channel (see the header).
 * Maps of E (of 2048 = white) averaged over F x F blocks as the glow's light; three spreads mixed
 * by their shares; then every pair of pixels: to RGB, linear, mixed, back to levels, back to
 * YCbCr. A pair whose three levels stay as they were is left untouched. */
static void halate_scatter(const struct ctx *k, void *cache, const struct picture *p, const struct scatter *S, u32 kq) {
  const u16 *lin = S->lin, *ex = S->expand;
  const u8 *srgb = S->srgb;
  u32 w = p->width, h = p->height, s = 0, q, F, sw, sh, x, y, i, n, c;
  u16 *map[3] = {0, 0, 0}, *row[3] = {0, 0, 0}, *t1 = 0, *t2 = 0, *tmp = 0, *lk = 0, *keep = 0;
  u32 *acc = 0, *sum = 0;
  while ((w >> s) > SMALL_MAX || (h >> s) > SMALL_MAX) s++;
  F = 1u << s;
  sw = (w + F - 1) >> s; sh = (h + F - 1) >> s;
  n = sw * sh;
  for (c = 0; c < 3; c++) {
    map[c] = (u16 *)k->alloc(n * 2 + 8);
    row[c] = (u16 *)k->alloc(sw * 2 + 8);
    if (!map[c] || !row[c]) { COUNT(k, 0x1000u); goto out; }
  }
  t1 = (u16 *)k->alloc(n * 2 + 8);
  t2 = (u16 *)k->alloc(n * 2 + 8);
  keep = (u16 *)k->alloc((radius(S->rad[0] > S->rad[1] ? (S->rad[0] > S->rad[2] ? S->rad[0] : S->rad[2]) : (S->rad[1] > S->rad[2] ? S->rad[1] : S->rad[2]), sw) + 2) * sw * 2 + 8);
  tmp = (u16 *)k->alloc((sw > sh ? sw : sh) * 2 + 8);
  acc = (u32 *)k->alloc(3 * sw * 4 + 8);
  sum = (u32 *)k->alloc(sw * 4 + 8);
  lk = (u16 *)k->alloc(256 * 2 + 8);
  if (!t1 || !t2 || !keep || !tmp || !acc || !sum || !lk) { COUNT(k, 0x1000u); goto out; }
  COUNT(k, 0x100u);
  sync(k, cache, p, 0);

  /* 1. E of each channel, of 2048: the linear light times the opening of the brightest channel */
  q = s >= 2 ? 1 : 0;
  for (y = 0; y < h; y += F) {
    u32 by = y >> s, yy, ylim = y + F > h ? h : y + F;
    for (x = 0; x < 3 * sw; x++) acc[x] = 0;
    for (yy = y; yy < ylim; yy += 1u << q) {
      const u8 *yr = p->y + yy * p->stride, *cr = p->c + yy * p->stride;
      for (x = 0; x < w; x += 1u << q) {
        s32 Y = yr[x], cb = (s32)cr[x & ~1u] - 128, crr = (s32)cr[x | 1] - 128;
        s32 R = clamp8(Y + ((91881 * crr + 32768) >> 16));
        s32 G = clamp8(Y - ((22554 * cb + 46802 * crr - 32768) >> 16));
        s32 B = clamp8(Y + ((116130 * cb + 32768) >> 16));
        s32 m = R > G ? (R > B ? R : B) : (G > B ? G : B);
        u32 f = ex[m];
        acc[x >> s] += ((u32)lin[R] * f) >> 11;
        acc[sw + (x >> s)] += ((u32)lin[G] * f) >> 11;
        acc[2 * sw + (x >> s)] += ((u32)lin[B] * f) >> 11;
      }
    }
    for (c = 0; c < 3; c++) for (x = 0; x < sw; x++) {
      u32 v = acc[c * sw + x] >> (2 * (s - q));
      map[c][by * sw + x] = (u16)(v > E_MAX ? E_MAX : v);
    }
  }

  /* 2. per channel: the three spreads, mixed by their shares */
  for (c = 0; c < 3; c++) {
    u16 *m = map[c];
    for (i = 0; i < n; i++) { t1[i] = m[i]; t2[i] = m[i]; }
    spread(t1, sw, sh, S->rad[0], tmp, keep, sum);
    spread(t2, sw, sh, S->rad[1], tmp, keep, sum);
    spread(m, sw, sh, S->rad[2], tmp, keep, sum);
    for (i = 0; i < n; i++) m[i] = (u16)(((u32)t1[i] * S->weight[0] + (u32)t2[i] * S->weight[1] + (u32)m[i] * S->weight[2]) >> 8);
  }

  /* 3. (1 - k) L + k blur(E): (1 - k) L of each level, k blur(E) of 16384 = (E * k) >> 9. Per pair of
   * pixels, written out: what Cb and Cr add to the three colours once, each level through the two
   * tables, and the pair's new Cb and Cr from the sums of its two pixels. */
  for (i = 0; i < 256; i++) lk[i] = (u16)(((u32)lin[i] * (4096 - kq) + 2048) >> 12);
  for (y = 0; y < h; y++) {
    s32 fy = (s32)(((y << 8) + 128) >> s) - 128, sy0, sy1, wy;
    u8 *yr = p->y + y * p->stride, *cr = p->c + y * p->stride;
    const u16 *r0 = row[0], *r1 = row[1], *r2 = row[2];
    if (fy < 0) fy = 0;
    sy0 = fy >> 8; wy = fy & 255; sy1 = sy0 + 1;
    if ((u32)sy0 >= sh) sy0 = (s32)sh - 1;
    if ((u32)sy1 >= sh) sy1 = (s32)sh - 1;
    for (c = 0; c < 3; c++) for (i = 0; i < sw; i++)
      row[c][i] = (u16)(((u32)map[c][(u32)sy0 * sw + i] * (u32)(256 - wy) + (u32)map[c][(u32)sy1 * sw + i] * (u32)wy) >> 8);
    for (x = 0; x + 1 < w; x += 2) {
      s32 fx = (s32)(((x << 8) + 128) >> s) - 128, sx0, sx1, cb, crr, rv, gv, bv, Y0, Y1, sb, sr;
      s32 R0, G0, B0, R1, G1, B1, oR0, oG0, oB0, oR1, oG1, oB1;
      u32 wx, vx, kb0, kb1, kb2, t;
      if (fx < 0) fx = 0;
      sx0 = fx >> 8; wx = (u32)fx & 255; vx = 256 - wx; sx1 = sx0 + 1;
      if ((u32)sx1 >= sw) sx1 = (s32)sw - 1;
      kb0 = ((((u32)r0[sx0] * vx + (u32)r0[sx1] * wx) >> 8) * kq) >> 9;
      kb1 = ((((u32)r1[sx0] * vx + (u32)r1[sx1] * wx) >> 8) * kq) >> 9;
      kb2 = ((((u32)r2[sx0] * vx + (u32)r2[sx1] * wx) >> 8) * kq) >> 9;
      cb = (s32)cr[x] - 128; crr = (s32)cr[x + 1] - 128;
      rv = (91881 * crr + 32768) >> 16;
      gv = (22554 * cb + 46802 * crr - 32768) >> 16;
      bv = (116130 * cb + 32768) >> 16;
      Y0 = yr[x]; Y1 = yr[x + 1];
      R0 = clamp8(Y0 + rv); G0 = clamp8(Y0 - gv); B0 = clamp8(Y0 + bv);
      R1 = clamp8(Y1 + rv); G1 = clamp8(Y1 - gv); B1 = clamp8(Y1 + bv);
      t = lk[R0] + kb0; oR0 = srgb[t > LIN_MAX ? LIN_MAX : t];
      t = lk[G0] + kb1; oG0 = srgb[t > LIN_MAX ? LIN_MAX : t];
      t = lk[B0] + kb2; oB0 = srgb[t > LIN_MAX ? LIN_MAX : t];
      t = lk[R1] + kb0; oR1 = srgb[t > LIN_MAX ? LIN_MAX : t];
      t = lk[G1] + kb1; oG1 = srgb[t > LIN_MAX ? LIN_MAX : t];
      t = lk[B1] + kb2; oB1 = srgb[t > LIN_MAX ? LIN_MAX : t];
      if (oR0 == R0 && oG0 == G0 && oB0 == B0 && oR1 == R1 && oG1 == G1 && oB1 == B1) continue;
      yr[x] = (u8)clamp8((19595 * oR0 + 38470 * oG0 + 7471 * oB0 + 32768) >> 16);
      yr[x + 1] = (u8)clamp8((19595 * oR1 + 38470 * oG1 + 7471 * oB1 + 32768) >> 16);
      oR0 += oR1; oG0 += oG1; oB0 += oB1;
      sb = -11059 * oR0 - 21709 * oG0 + 32768 * oB0;
      sr = 32768 * oR0 - 27439 * oG0 - 5329 * oB0;
      cr[x] = (u8)clamp8(128 + ((sb + 65536) >> 17));
      cr[x + 1] = (u8)clamp8(128 + ((sr + 65536) >> 17));
    }
  }
  sync(k, cache, p, 1);
out:
  if (lk) k->release(lk);
  if (sum) k->release(sum);
  if (acc) k->release(acc);
  if (tmp) k->release(tmp);
  if (keep) k->release(keep);
  if (t2) k->release(t2);
  if (t1) k->release(t1);
  for (c = 0; c < 3; c++) {
    if (row[c]) k->release(row[c]);
    if (map[c]) k->release(map[c]);
  }
}

/* The context's scatter, when it is whole: 0 otherwise (white is then the 0.8.2 glow). */
static const struct scatter *scatter_of(const struct ctx *k, u32 e) {
  const struct scatter *S = k->scatter;
  u32 i;
  if (!S || !ram(S) || S->magic != SCATTER_MAGIC) return 0;
  if (!ram(S->lin) || !ram(S->expand) || !ram(S->strong) || !ram(S->srgb)) return 0;
  if (S->k[0] > 4096 || S->k[1] > 4096 || !S->strong_gain) return 0;
  if ((u32)S->weight[0] + S->weight[1] + S->weight[2] != 256) return 0;
  for (i = 0; i < 256; i++) if (S->lin[i] > LIN_MAX || S->expand[i] > 2048 || S->strong[(e - 1) * 256 + i] > E_MAX) return 0;
  return S;
}

/* Entry: k = context, config = JpegEncodeMacroProcess configuration. */
void halation(const struct ctx *k, u32 *config) {
  u32 st = *k->stash, style, level, i, j, gain, e;
  const struct look *look;
  const struct scatter *S = 0;
  struct picture *seen[4];
  void *cache;
#ifdef STATUS
  {
    u32 f = 0;
    if (ram(config) && ram((const void *)config[0x3c >> 2])) {
      const struct picture *p = (const struct picture *)config[0x3c >> 2];
      u32 w = p->width, h = p->height;
      f = (u32)p->format << 16;
      if (p->format != 1) f |= 1u << 24;
      if (!ram(p->y) || !ram(p->c)) f |= 2u << 24;
      if (w < 64 || h < 48 || w > 12000 || h > 12000) f |= 4u << 24;
      if (p->stride < w || p->c_height < h) f |= 8u << 24;
    }
    REPORT(k, f | 1);
    if (!(st & STASH_VALID) || !ram(config) || !ram(k->lut) || !ram(k->looks)) { REPORT(k, f | 2); return; }
    style = st & 0xff; level = (st >> 8) & 0xff;
    e = style < 64 ? k->look_map[style] : 0;
    if (!e || e > k->count) { REPORT(k, f | 3); return; }
    if (level < 1 || level > 3) { REPORT(k, f | 5); return; }
    look = &k->looks[e - 1];
    gain = look->gain[level - 1];
    if (!gain || k->p.mix > 256) { REPORT(k, f | 6); return; }
    for (i = 0; i < 256; i++) if (look->light[i] > E_MAX) { REPORT(k, f | 6); return; }
    REPORT(k, f | 7);
  }
#else
  if (!(st & STASH_VALID) || !ram(config) || !ram(k->lut) || !ram(k->looks)) return;
  style = st & 0xff; level = (st >> 8) & 0xff;
  if (style >= 64 || level < 1 || level > 3) return;
  e = k->look_map[style];
  if (!e || e > k->count) return;
  look = &k->looks[e - 1];
  gain = look->gain[level - 1];
  if (!gain || k->p.mix > 256) return;
  for (i = 0; i < 256; i++) if (look->light[i] > E_MAX) return;
#endif
  if (st & STASH_WHITE) S = scatter_of(k, e);
  cache = k->cache();
  /* One picture per buffer (another entry with the same planes describes the whole sensor). */
  for (i = 0; i < 4; i++) {
    struct picture *p = (struct picture *)config[(0x3c >> 2) + i];
    seen[i] = 0;
    if (!ram(p) || !picture_ok(p)) continue;
    for (j = 0; j < i; j++) if (seen[j] && seen[j]->y == p->y) break;
    if (j == i) seen[i] = p;
  }
  for (i = 0; i < 4; i++) {
    if (!seen[i]) continue;
    if (!(st & STASH_WHITE)) halate(k, cache, seen[i], gain, look->light);
    else if (!S) halate_white(k, cache, seen[i], gain, look->light);
    else if (level < 3) halate_scatter(k, cache, seen[i], S, S->k[level - 1]);
    else halate_white(k, cache, seen[i], S->strong_gain, S->strong + (e - 1) * 256);
  }
#ifdef STATUS
  if (seen[0] || seen[1] || seen[2] || seen[3]) *k->status = (*k->status & ~0xffu) | 8;
#endif
}
