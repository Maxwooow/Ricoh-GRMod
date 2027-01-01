/* SPDX-License-Identifier: GPL-2.0-only
 *
 * The zone metering display's arithmetic and drawing (GR IV; step 2 of the metering display, tools/gr4v121/meterlog is
 * step 1): the live view's blocks summed into hexagonal zones, each zone's brightness as thirds of an EV against the
 * exposure set, and the zones drawn as rectangles (the camera's UI has a rectangle fill and nothing else that suits).
 * Integers only, no data sections of its own beyond what the compiler puts in the text, no library calls: the same
 * source is compiled for the camera (inside the module that will use it) and for the computer (test_host.py).
 */
#ifndef METER_CORE_H
#define METER_CORE_H

typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef int s32;

#define SCREEN_W 720
#define SCREEN_H 480
#define MAX_ZONES 80
#define MAX_GRID 64
#define DENSITIES 3

/* A layout, centred on the screen.  Style 0 (the alpha-7's): pointy-top hexagons in `rows` rows of alternately `n`
   and `n - 1` zones.  Style 1: squares of `cell` pixels in `rows` rows of `n`, both odd, so one square is the
   middle of the picture. */
struct layout {
    u16 rows, n;
    u16 r;          /* hexagons: centre to a top or bottom corner; squares: half a cell */
    u16 hw;         /* hexagons: centre to a left or right side, round(r * sqrt(3) / 2); squares: half a cell */
    u16 zones;
    u16 scale;      /* the digits' pixel size */
    u16 cell;       /* squares: the side; 0 for hexagons */
    u16 spare;
};
#define STYLES 2

/* density 0 coarse, 1 medium, 2 fine: 14 / 33 / 67 hexagons, 15 (5 x 3) / 35 (7 x 5) / 77 (11 x 7) squares */
void meter_layout(u32 density, u32 style, struct layout *l);
void meter_centre(const struct layout *l, u32 zone, s32 *x, s32 *y);
/* a / b, b > 0 (the camera's processor is not asked to divide). */
u32 meter_udiv(u32 a, u32 b);
/* The crop's share of the frame's width, 16.16: 0 the whole frame (28 mm), 1 the 35 mm crop, 2 the 50 mm crop. */
u32 meter_crop(u32 index);
/* Which zone each block belongs to (its centre in the hexagon), 0xff for none: map[row * columns + col].  The blocks
   cover the whole frame, the screen shows its middle `crop` (16.16) of it.  work: METER_WORK words of scratch. */
#define METER_WORK (2 * MAX_ZONES + MAX_GRID)
void meter_map(const struct layout *l, u32 columns, u32 rows, u32 crop, u8 *map, s32 *work);
/* Sums the blocks' luminance words (>> 4) into their zones.
   raw: the camera's block array (per row of blocks `columns` luminance words, then four words per block). */
void meter_zones(const struct layout *l, const u8 *map, const u32 *raw, u32 columns, u32 rows, u32 *sum, u16 *count);
/* What the camera's JPEG adds for the lens' fall-off at a zone's centre, q8 EV: 0.92 r^2 + 0.08 r^4, r = 1 at a
   corner of the whole frame (measured, tools/gr4v121/meterlog/README.md). */
s32 meter_falloff(const struct layout *l, u32 zone, u32 crop);
/* A zone's brightness against the exposure set, q8 EV (0: the level the camera's spot metering aims at).
   sum, count: of meter_zones; gain, base, time_us: the live view's gain, its unit and its exposure time;
   lv_av: the live view's aperture (APEX, q8); exposure: Tv + Av - (Sv - 5) of the picture, q8; falloff: of the zone.
   `scene` (optional) gets the part that does not depend on the exposure set: the result is *scene - exposure - ZERO. */
#define METER_ZERO 2214       /* 8.65 EV */
s32 meter_scene(u32 sum, u32 count, u32 gain, u32 base, u32 time_us, s32 lv_av, s32 falloff);
/* log2(x) * 256, rounded; x > 0. */
s32 meter_log2(u32 x);
/* An IEEE single (its bits) as value * 256, rounded; out of [-128, 128) clamped. */
s32 meter_float_q8(u32 bits);
/* q8 EV to thirds, rounded half away from zero. */
s32 meter_thirds(s32 q8);
/* Nothing nearer to the exposure set than `threshold` thirds (the alpha-7: 3, 1 EV); else "0", "+0.3" .. "+3.0" /
   "-0.3" .. "-3.0", beyond 3 EV "+" or "-" alone.  -> length, text in out[6]. */
u32 meter_label(s32 thirds, u32 threshold, char *out);

/* Drawing: every rectangle goes to `fill`.  Colours are roles, the caller maps them to its palette. */
enum { C_OUTLINE, C_BRIGHT, C_DARK, C_TEXT_LIGHT, C_TEXT_DARK, C_GREY, COLOURS };
typedef void (*fill_fn)(void *user, s32 x, s32 y, s32 w, s32 h, u32 colour);
/* One zone: its outline; with a label (meter_label) also a tint: bright from +1 EV (dark text), dark from -1 EV,
   grey between (light text).  bare: a zone without a label is not drawn at all. */
void meter_draw_zone(const struct layout *l, u32 zone, s32 thirds, u32 threshold, u32 bare, fill_fn fill, void *user);

#endif
