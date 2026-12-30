/* SPDX-License-Identifier: GPL-2.0-only
 * See meter_core.h. */
#include "meter_core.h"

/* rows, long row's zones, r, hw = round(r * 0.8660254), zones, digit scale */
void meter_layout(u32 density, u32 style, struct layout *l)
{
    l->cell = 0; l->spare = 0;
    if (style) {
        if (density == 0) { l->rows = 3; l->n = 5; l->cell = 144; l->scale = 4; }
        else if (density == 1) { l->rows = 5; l->n = 7; l->cell = 96; l->scale = 3; }
        else { l->rows = 7; l->n = 11; l->cell = 65; l->scale = 2; }
        l->r = l->hw = (u16)(l->cell / 2u);
        l->zones = (u16)(l->n * l->rows);
        return;
    }
    if (density == 0) { l->rows = 3; l->n = 5; l->r = 83; l->hw = 72; l->scale = 4; }
    else if (density == 1) { l->rows = 5; l->n = 7; l->r = 59; l->hw = 51; l->scale = 3; }
    else { l->rows = 7; l->n = 10; l->r = 41; l->hw = 36; l->scale = 2; }
    l->zones = (u16)(l->n * ((l->rows + 1) / 2) + (l->n - 1) * (l->rows / 2));
}

u32 meter_udiv(u32 a, u32 b)
{
    u32 q = 0, bit = 1;
    if (!b) return 0;
    while (b < a && !(b & 0x80000000u)) { b <<= 1; bit <<= 1; }
    while (bit) { if (a >= b) { a -= b; q |= bit; } b >>= 1; bit >>= 1; }
    return q;
}

u32 meter_crop(u32 index) { return index == 1 ? 52327u : index == 2 ? 37086u : 65536u; }   /* 4944 / 6192, 3504 / 6192 */

/* Row j has n zones (j even) or n - 1 (odd); rows are 1.5 r apart; everything centred on the screen. */
void meter_centre(const struct layout *l, u32 zone, s32 *x, s32 *y)
{
    u32 pair = 2u * l->n - 1u, q = meter_udiv(zone, pair), j = 2u * q, i = zone - q * pair, k = l->n;
    s32 total = (s32)(3u * l->r * (l->rows - 1u) / 2u + 2u * l->r);
    if (l->cell) {
        q = meter_udiv(zone, l->n);
        *x = (SCREEN_W - (s32)(l->n * l->cell)) / 2 + (s32)(l->cell / 2u) + (s32)((zone - q * l->n) * l->cell);
        *y = (SCREEN_H - (s32)(l->rows * l->cell)) / 2 + (s32)(l->cell / 2u) + (s32)(q * l->cell);
        return;
    }
    if (i >= l->n) { i -= l->n; j++; k = l->n - 1u; }
    *x = (SCREEN_W - (s32)(2u * l->hw * k)) / 2 + (s32)l->hw + (s32)(2u * l->hw * i);
    *y = (SCREEN_H - total) / 2 + (s32)l->r + (s32)(3u * l->r * j / 2u);
}

/* Half the width, at dy rows from its centre, of a hexagon with corner distance r and side distance hw (0 outside):
   the sides are straight for |dy| <= r / 2. */
static s32 hex_half(s32 r, s32 hw, s32 dy)
{
    s32 a = dy < 0 ? -dy : dy;
    if (a >= r) return 0;
    if (2 * a <= r) return hw;
    return (s32)meter_udiv((u32)(2 * hw * (r - a) + r / 2), (u32)r);
}

/* Block k of n along a side of `size` screen pixels, when the screen shows the middle `crop` of the frame: the
   screen pixel of the block's centre (it can be off the screen). */
static s32 block_pixel(u32 k, u32 n, u32 size, u32 crop)
{
    s32 d = (s32)meter_udiv((2u * k + 1u) * size * 256u, 2u * n) - (s32)(size * 128u);        /* from the middle, q8 */
    u32 m = meter_udiv((u32)(d < 0 ? -d : d) * 4096u, crop >> 4);
    return ((s32)(size * 128u) + (d < 0 ? -(s32)m : (s32)m)) >> 8;
}

void meter_map(const struct layout *l, u32 columns, u32 rows, u32 crop, u8 *map, s32 *work)
{
    u32 z, row, col;
    s32 *cx = work, *cy = work + MAX_ZONES, *sx = work + 2 * MAX_ZONES;
    if (columns > MAX_GRID) columns = MAX_GRID;
    for (z = 0; z < l->zones; z++) meter_centre(l, z, &cx[z], &cy[z]);
    for (col = 0; col < columns; col++) sx[col] = block_pixel(col, columns, SCREEN_W, crop);
    for (row = 0; row < rows; row++) {
        u8 *m = map + row * columns;
        s32 sy = block_pixel(row, rows, SCREEN_H, crop);
        for (col = 0; col < columns; col++) m[col] = 0xff;
        if (sy < 0 || sy >= SCREEN_H) continue;
        if (l->cell) {
            s32 x0 = (SCREEN_W - (s32)(l->n * l->cell)) / 2, y0 = (SCREEN_H - (s32)(l->rows * l->cell)) / 2;
            u32 j;
            if (sy < y0 || sy >= y0 + (s32)(l->rows * l->cell)) continue;
            j = meter_udiv((u32)(sy - y0), l->cell);
            for (col = 0; col < columns; col++)
                if (sx[col] >= x0 && sx[col] < x0 + (s32)(l->n * l->cell)) m[col] = (u8)(j * l->n + meter_udiv((u32)(sx[col] - x0), l->cell));
            continue;
        }
        for (z = 0; z < l->zones; z++) {
            s32 half = hex_half(l->r, l->hw, sy - cy[z]);
            if (half <= 0) continue;
            for (col = 0; col < columns; col++) {
                s32 dx = sx[col] - cx[z];
                if (dx < 0) dx = -dx;
                if (dx < half && m[col] == 0xff && sx[col] >= 0 && sx[col] < SCREEN_W) m[col] = (u8)z;
            }
        }
    }
}

void meter_zones(const struct layout *l, const u8 *map, const u32 *raw, u32 columns, u32 rows, u32 *sum, u16 *count)
{
    u32 z, row, col;
    for (z = 0; z < l->zones; z++) { sum[z] = 0; count[z] = 0; }
    for (row = 0; row < rows; row++) {
        const u32 *lum = raw + row * 5u * columns;
        const u8 *m = map + row * columns;
        for (col = 0; col < columns; col++) {
            z = m[col];
            if (z < l->zones) { sum[z] += lum[col] >> 4; count[z]++; }
        }
    }
}

s32 meter_falloff(const struct layout *l, u32 zone, u32 crop)
{
    s32 x, y;
    u32 dx, dy, r2;
    meter_centre(l, zone, &x, &y);
    x -= SCREEN_W / 2; y -= SCREEN_H / 2;
    dx = ((u32)(x < 0 ? -x : x) * crop) >> 16; dy = ((u32)(y < 0 ? -y : y) * crop) >> 16;
    r2 = meter_udiv((dx * dx + dy * dy) * 4096u, (SCREEN_W * SCREEN_W / 4 + SCREEN_H * SCREEN_H / 4) / 16);   /* 16.16, 1 at a corner */
    return (s32)((236u * r2 + ((20u * r2) >> 16) * r2) >> 16);
}

/* log2 of 1 + k / 32, times 256, k = 0..32 */
static const u16 LOG_TABLE[33] = {
    0, 11, 22, 33, 43, 53, 63, 73, 82, 91, 100, 109, 118, 126, 134, 142, 150, 157, 165, 172, 179, 186, 193, 200, 207, 213, 220, 226, 232, 238, 244, 250, 256,
};

s32 meter_log2(u32 x)
{
    u32 e = 0, m, k, f;
    if (!x) return -32768;
    while (e < 31u && (x >> (e + 1u))) e++;
    m = e >= 16 ? x >> (e - 16u) : x << (16u - e);       /* 1.16 fixed point: 0x10000..0x1ffff */
    m -= 0x10000u;
    k = m >> 11; f = m & 0x7ffu;                         /* 32 steps, 11 bits between them */
    return (s32)(e * 256u + LOG_TABLE[k] + (((u32)(LOG_TABLE[k + 1] - LOG_TABLE[k]) * f + 0x400u) >> 11));
}

s32 meter_scene(u32 sum, u32 count, u32 gain, u32 base, u32 time_us, s32 lv_av, s32 falloff)
{
    /* log2 of: (sum * 16 / count / 96) / (gain / base * time_us / 1e6); log2(96) = 6.585, log2(1e6) = 19.932 */
    return meter_log2(sum) - meter_log2(count) + 4 * 256 - 1686 - meter_log2(gain) + meter_log2(base) - meter_log2(time_us) + 5102 + lv_av + falloff;
}

s32 meter_float_q8(u32 bits)
{
    s32 e = (s32)((bits >> 23) & 0xffu) - 127, v;
    u32 m = (bits & 0x7fffffu) | 0x800000u;              /* 1.23 */
    if (e < -9) return 0;
    if (e > 6) v = 127 * 256 + 255;
    else if (e >= 15) v = 0;
    else {
        s32 shift = 15 - e;                              /* value * 256 = m >> (23 - 8 - e) */
        v = (s32)((m + (1u << (shift - 1))) >> shift);
    }
    return (bits >> 31) ? -v : v;
}

s32 meter_thirds(s32 q8)
{
    s32 a = q8 < 0 ? -q8 : q8, t = (a * 3 + 128) >> 8;
    return q8 < 0 ? -t : t;
}

u32 meter_label(s32 thirds, u32 threshold, char *out)
{
    u32 n = 0, a = (u32)(thirds < 0 ? -thirds : thirds);
    if (a >= threshold) {
        if (a) out[n++] = thirds > 0 ? '+' : '-';
        if (a <= 9) {
            u32 whole = a >= 9 ? 3u : a >= 6 ? 2u : a >= 3 ? 1u : 0u, third = a - 3u * whole;
            out[n++] = (char)('0' + whole);
            if (a) { out[n++] = '.'; out[n++] = third == 0 ? '0' : third == 1 ? '3' : '7'; }
        }
    }
    out[n] = 0;
    return n;
}

/* 5 x 7 glyphs, a row per byte, bit 4 the left pixel: 0..9, '+', '-', '.' */
static const u8 FONT[13][7] = {
    { 0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e }, { 0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e }, { 0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f },
    { 0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e }, { 0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02 }, { 0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e },
    { 0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e }, { 0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08 }, { 0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e },
    { 0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c }, { 0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00 }, { 0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00 },
    { 0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c },
};

static u32 glyph(char ch) { return ch == '+' ? 10u : ch == '-' ? 11u : ch == '.' ? 12u : (u32)(ch - '0'); }
static u32 advance(char ch) { return ch == '.' ? 4u : 6u; }      /* in font pixels: the point is narrow */

static void text(const struct layout *l, s32 cx, s32 cy, const char *s, u32 n, u32 colour, fill_fn fill, void *user)
{
    u32 k, row, width = 0;
    s32 x, y, sc = l->scale;
    if (!n) return;
    for (k = 0; k < n; k++) width += advance(s[k]);
    width -= 1u;                                                 /* no gap after the last glyph */
    x = cx - (s32)width * sc / 2;
    y = cy - 7 * sc / 2;
    for (k = 0; k < n; k++) {
        const u8 *g = FONT[glyph(s[k])];
        s32 shift = s[k] == '.' ? 2 : 0;                         /* the point's two columns, moved left in its narrow cell */
        for (row = 0; row < 7; row++) {
            u32 bits = g[row], col = 0;
            while (col < 5) {                                    /* one rectangle per run of pixels */
                u32 start;
                while (col < 5 && !(bits & (0x10u >> col))) col++;
                start = col;
                while (col < 5 && (bits & (0x10u >> col))) col++;
                if (col > start) fill(user, x + ((s32)start - shift) * sc, y + (s32)row * sc, (s32)(col - start) * sc, sc, colour);
            }
        }
        x += (s32)advance(s[k]) * sc;
    }
}

void meter_draw_zone(const struct layout *l, u32 zone, s32 thirds, u32 threshold, u32 bare, fill_fn fill, void *user)
{
    /* The hexagon is drawn INSET pixels inside its cell, its outline LINE pixels wide; the slanted sides in steps of
       STEP rows (a rectangle fill is all there is), each piece wide enough to meet the next. */
    enum { INSET = 2, LINE = 2, STEP = 2 };
    s32 cx, cy, dy, r = (s32)l->r - INSET, hw = (s32)l->hw - INSET;
    char s[6];
    u32 n = meter_label(thirds, threshold, s), tint = !n ? C_OUTLINE : thirds >= 3 ? C_BRIGHT : thirds <= -3 ? C_DARK : C_GREY;
    if (!n && bare) return;
    meter_centre(l, zone, &cx, &cy);
    if (l->cell) {
        s32 side = (s32)l->cell - 2 * INSET, x = cx - (s32)(l->cell / 2u) + INSET, y = cy - (s32)(l->cell / 2u) + INSET;
        if (tint != C_OUTLINE) fill(user, x + LINE, y + LINE, side - 2 * LINE, side - 2 * LINE, tint);
        fill(user, x, y, side, LINE, C_OUTLINE);
        fill(user, x, y + side - LINE, side, LINE, C_OUTLINE);
        fill(user, x, y + LINE, LINE, side - 2 * LINE, C_OUTLINE);
        fill(user, x + side - LINE, y + LINE, LINE, side - 2 * LINE, C_OUTLINE);
        text(l, cx, cy, s, n, thirds >= 3 ? C_TEXT_DARK : C_TEXT_LIGHT, fill, user);
        return;
    }
    for (dy = -r; dy < r; ) {
        s32 h, half, piece;
        if (2 * dy >= -r && 2 * dy < r) { h = r - (r + 1) / 2 - dy; if (h < 1) h = 1; half = hw; piece = LINE; }   /* the straight sides: one piece */
        else { h = STEP; if (dy < 0 && 2 * (dy + h) > -r) h = 1; if (dy + h > r) h = r - dy; half = hex_half(r, hw, dy < 0 ? dy + h : dy); piece = LINE + 2; }
        if (2 * dy >= -r && 2 * dy < r) { h = 0; while (2 * (dy + h) < r) h++; }
        if (half > 0) {
            if (piece > half) piece = half;
            if (tint != C_OUTLINE && half > piece) fill(user, cx - half + piece, cy + dy, 2 * (half - piece), h, tint);
            fill(user, cx - half, cy + dy, piece, h, C_OUTLINE);
            fill(user, cx + half - piece, cy + dy, piece, h, C_OUTLINE);
        }
        dy += h;
    }
    text(l, cx, cy, s, n, thirds >= 3 ? C_TEXT_DARK : C_TEXT_LIGHT, fill, user);
}
