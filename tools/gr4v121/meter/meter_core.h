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
#define DENSITIES 3

/* A layout: pointy-top hexagons in `rows` rows of alternately `n` and `n - 1` zones, centred on the screen. */
struct layout {
    u16 rows, n;
    u16 r;          /* centre to a top or bottom corner */
    u16 hw;         /* centre to a left or right side: round(r * sqrt(3) / 2) */
    u16 zones;
    u16 scale;      /* the digits' pixel size */
};

void meter_layout(u32 density, struct layout *l);                      /* 0 coarse (14), 1 medium (33), 2 fine (67) */
void meter_centre(const struct layout *l, u32 zone, s32 *x, s32 *y);
/* Sums the blocks' luminance words into the zones a block's centre lies in; a block in no zone is left out.
   raw: the camera's block array (per row of blocks `columns` luminance words, then four words per block). */
void meter_zones(const struct layout *l, const u32 *raw, u32 columns, u32 rows, u32 *sum, u16 *count);
/* log2(x) * 256, rounded; x > 0. */
s32 meter_log2(u32 x);
/* An IEEE single (its bits) as value * 256, rounded; out of [-128, 128) clamped. */
s32 meter_float_q8(u32 bits);
/* q8 EV to thirds, rounded half away from zero. */
s32 meter_thirds(s32 q8);
/* "+1.3", "-0.7", "0"; beyond +-3 EV "+" or "-" alone.  -> length, text in out[6]. */
u32 meter_label(s32 thirds, char *out);

/* Drawing: every rectangle goes to `fill`.  Colours are roles, the caller maps them to its palette. */
enum { C_OUTLINE, C_BRIGHT, C_DARK, C_TEXT_LIGHT, C_TEXT_DARK, C_PLATE };
typedef void (*fill_fn)(void *user, s32 x, s32 y, s32 w, s32 h, u32 colour);
/* One zone: its tint (bright from +1 EV, dark from -1 EV, none between), its outline, its label (light on a dark
   plate where the zone has no tint: the live view behind it can be anything; dark on the bright tint). */
void meter_draw_zone(const struct layout *l, u32 zone, s32 thirds, fill_fn fill, void *user);

#endif
