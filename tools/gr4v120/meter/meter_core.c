/* SPDX-License-Identifier: GPL-2.0-only
 * See meter_core.h. */
#include "meter_core.h"

/* rows, long row's zones, r, hw = round(r * 0.8660254), zones, digit scale */
void meter_layout(u32 density, struct layout *l)
{
    if (density == 0) { l->rows = 3; l->n = 5; l->r = 83; l->hw = 72; l->scale = 4; }
    else if (density == 1) { l->rows = 5; l->n = 7; l->r = 59; l->hw = 51; l->scale = 3; }
    else { l->rows = 7; l->n = 10; l->r = 41; l->hw = 36; l->scale = 2; }
    l->zones = (u16)(l->n * ((l->rows + 1) / 2) + (l->n - 1) * (l->rows / 2));
}

/* Row j has n zones (j even) or n - 1 (odd); rows are 1.5 r apart; everything centred on the screen. */
void meter_centre(const struct layout *l, u32 zone, s32 *x, s32 *y)
{
    u32 pair = 2u * l->n - 1u, j = 2u * (zone / pair), i = zone % pair, k = l->n;
    s32 total = (s32)(3u * l->r * (l->rows - 1u) / 2u + 2u * l->r);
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
    return (2 * hw * (r - a) + r / 2) / r;
}

void meter_zones(const struct layout *l, const u32 *raw, u32 columns, u32 rows, u32 *sum, u16 *count)
{
    u32 z, row, col;
    s32 cx[MAX_ZONES], cy[MAX_ZONES];
    for (z = 0; z < l->zones; z++) { sum[z] = 0; count[z] = 0; meter_centre(l, z, &cx[z], &cy[z]); }
    for (row = 0; row < rows; row++) {
        const u32 *lum = raw + row * 5u * columns;
        s32 py = (s32)((2u * row + 1u) * SCREEN_H / (2u * rows));
        for (col = 0; col < columns; col++) {
            s32 px = (s32)((2u * col + 1u) * SCREEN_W / (2u * columns));
            for (z = 0; z < l->zones; z++) {
                s32 dx = px - cx[z];
                if (dx < 0) dx = -dx;
                if (dx < hex_half(l->r, l->hw, py - cy[z])) { sum[z] += lum[col] >> 4; count[z]++; break; }
            }
        }
    }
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

u32 meter_label(s32 thirds, char *out)
{
    u32 n = 0, a = (u32)(thirds < 0 ? -thirds : thirds);
    if (thirds) out[n++] = thirds > 0 ? '+' : '-';
    if (a <= 9) {
        out[n++] = (char)('0' + a / 3u);
        if (a) { out[n++] = '.'; out[n++] = "037"[a % 3u]; }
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

static void text(const struct layout *l, s32 cx, s32 cy, const char *s, u32 n, u32 colour, u32 plate, fill_fn fill, void *user)
{
    u32 k, row, width = 0;
    s32 x, y, sc = l->scale;
    for (k = 0; k < n; k++) width += advance(s[k]);
    width -= 1u;                                                 /* no gap after the last glyph */
    x = cx - (s32)width * sc / 2;
    y = cy - 7 * sc / 2;
    if (plate) fill(user, x - 2 * sc, y - 2 * sc, ((s32)width + 4) * sc, 11 * sc, C_PLATE);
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

void meter_draw_zone(const struct layout *l, u32 zone, s32 thirds, fill_fn fill, void *user)
{
    /* The hexagon is drawn INSET pixels inside its cell, its outline LINE pixels wide; the slanted sides in steps of
       STEP rows (a rectangle fill is all there is), each piece wide enough to meet the next. */
    enum { INSET = 2, LINE = 2, STEP = 2 };
    s32 cx, cy, dy, r = (s32)l->r - INSET, hw = (s32)l->hw - INSET;
    char s[6];
    u32 n, tint = thirds >= 3 ? C_BRIGHT : thirds <= -3 ? C_DARK : C_OUTLINE;
    meter_centre(l, zone, &cx, &cy);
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
    n = meter_label(thirds, s);
    text(l, cx, cy, s, n, thirds >= 3 ? C_TEXT_DARK : C_TEXT_LIGHT, tint == C_OUTLINE, fill, user);
}
