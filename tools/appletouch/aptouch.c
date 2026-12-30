// SPDX-License-Identifier: GPL-2.0-only
/*
 * The iOS Style live view's touch, keys and overlays (GR IV 1.20 / 1.21; core/src/fw/gr4v120/aspect/uiskin/apple-touch.ts), and
 * its probe.
 *
 * Touch: LiveViewController's OnMessage (slot +0x28 of the theme's clone of its vtable) hands message 0x31 (a touch) here
 * first. A single tap (gesture type 1, touch data + 0x50) that one of this module's controls takes is ours: the gesture is
 * marked ours, the control's action runs (an event or a setter only when the camera's own Fn lambda for it would run: its
 * tests, read through the same getters), and the message is consumed (1). Every other gesture message is consumed while the
 * mark stands (the rest of our gesture: OnMessage hands 0x31 to CaptureReady and TouchAf only after this, so no touch AF, no
 * touch shutter), at most MARK_US after the tap: the timer's elapsed time (it wraps every 2^26 us) and the clock's seconds (a
 * later day, or 2 s or more, ends the mark) both say so; without the timer the mark ends at once (the camera gets the message).
 * A tap no control takes clears the mark and goes to the camera (0), as does everything on an external layout.
 * The controls, with nothing open:
 *  - the right side while the root's draw draws it (an LCD layout, the root and exposure group 33 shown; more, photo / video
 *    and the exposure mode button only when view 16's vtable does not say recording): 28 / 35 / 50 the crop setter; more
 *    opens the quick grid; photo / video event 0x72; the mode button opens the exposure panel (shutter, aperture for Av);
 *  - the left column's items (the table apple-live.ts's layout writes, ram[COL..]: a slot 108 wide, its own height), with
 *    the root shown, not while recording: aperture / shutter open that panel, exposure compensation its panel behind the grid's
 *    EV cell's tests (COMMON); white balance 0x97, Image Control 0xA5, focus 0x98, flash 0xA0, drive / self-timer 0x95, the
 *    macro flower 0x73, each behind its Fn lambda's tests.
 * The exposure panel's value: grey while the value is set automatically, white by hand; set automatically with no value the
 * camera shows (its bottom-row text empty or hidden), the word AUTO in white (apple-font-v-word) on the value's baseline and
 * centre. With the exposure panel open: its close button closes it, its A button does nothing, a tap above / below the pointer steps
 * the value once (a dial's event: shutter 0x3A slower / 0x39 faster, aperture 0x3B / 0x3C, compensation 0x3F / 0x40) when
 * the value is set by hand in this mode, elsewhere in the panel nothing; a tap outside it closes it. With the grid open: a
 * cell does its action (in place: aspect 0xBD, HDF 0xC0, self-timer 0xC2, file format through its setter, handheld night
 * through its list's setter; a list: Image Control 0xA5, white balance 0x97, flash 0xA0, ISO 0x47 (the counter's cell does nothing),
 * focus 0x98, which closes the grid; exposure compensation opens its panel), unless its lambda's tests say no (then it is
 * drawn white at 35 % and does nothing); the + button below the column (ADJ, 0x8E) closes it; elsewhere in the panel
 * nothing; outside it closes it.
 * Keys (SwitchModel::Notify, which 8; and the capture-ready fast path of a switch message, which 9), only with something
 * open, in the shooting screen, on an LCD layout (an external one closes what is open, here and at the per-loop update): the grid takes the arrows (focus), OK (the focused cell) and MENU (close), and the fast
 * path's left / right; the panel takes MENU (close). Half press closes the panel and focuses as usual, a dial turns as usual
 * (the panel shows the new value), any other press closes what is open and goes on to the camera. A press used up here takes
 * its repeats and release along.
 * Drawing: the root's draw calls which 5 before the views (the mode button; the right side's controls it may draw) and 6
 * after them (the left column's aperture and shutter readings, then the panel or the grid); the per-loop update calls 10,
 * which invalidates the root when what this module shows changed (its state, the readings it draws).
 *
 * Probe (ctx->probe): every 0x31 is recorded (the touch data's first 0x58 bytes and what was decided) in a ring, every key
 * this module saw while something was open in another. The JPEG encoder's configuration (SetupModuleConfig case 7, at its
 * entry: before it copies + 0x70 to + 0x110) records the recipe's picture descriptors + 0x70 .. + 0x130 (0x20 bytes each,
 * laid out as tools/datestamp/datestamp.c's struct picture; the encoder's inputs are + 0xB0 main, + 0xD0 thumbnail, + 0xF0
 * screennail, + 0x110 full) and copies the first shot's thumbnail (+0xD0, 160 x 120: its Y and CbCr planes, row by row
 * through the descriptor's stride); the return of PrepareQuickViewBuffer records its result and the playback sequence's first
 * 0xC0 bytes; DisplayQuickView's entry records the picture descriptor it is given (0x40 bytes). The first quick view after the
 * copy copies the same planes again. At the JPEG encoder's configuration (the back end's task, after that shot's record and
 * copy; tools/gr4v120/handnight writes its log from the same module step), when a touch, a key or a thumbnail copy is new
 * since the last file, the whole state is written to the card as C:\ATppppnn.BIN (pppp: this power-on, nn: the file's
 * number; at most MAX_FILES; a file that could not be opened is tried again at the next shot). A shot's quick view records
 * (and copy B) come after its file: they are in the next shot's. Nothing is written from the UI task. The records carry one
 * sequence number (every call counts), the timer's microseconds since the state was made (modulo 2^26) and the clock
 * (pack_time), so they merge exactly. The state is made by the first task that needs it (a claim word: no second
 * allocation).
 *
 * Entry aptouch(ctx, which, a, b):
 *   which 0: a = controller, b = message 0x31. Returns 1 when the message is consumed.
 *   which 2: a = the recipe (SetupModuleConfig case 7).
 *   which 3: a = PrepareQuickViewBuffer's result, b = the playback sequence.
 *   which 4: a = DisplayQuickView's picture descriptor, b = the playback sequence.
 *   which 5: a = controller, b = surface: under the views. Draws the mode button; returns what of the right side the root's
 *            draw draws: bit 0 crop, 1 more, 2 photo / video (all three only with nothing open).
 *   which 6: a = controller, b = surface: over the views (left column readings, panel, grid).
 *   which 7: a = controller: the layout's question; bit 0 the grid is open (the column ends higher), bit 1 a panel is open.
 *   which 8: a = switch, b = event (kind, value): 1 = used up.
 *   which 9: a = the switch message (its first word): 1 = left out of the fast path.
 *   which 10: a = controller: the per-loop update.
 *   which 11: a = a FrameView (the live view's focus frames, views 62 .. 86), b = surface: its draw (apple-live.ts's clone of
 *             the FrameView vtable). Returns 1 when drawn here (the caller then draws the view's children: the base draw), 0
 *             for the camera's own draw.
 *   which 12: a = the IconView of the tracking target (view 87), b = surface: the same, for its three icons.
 *   which 13: a = a movie item of the left column (102 sound, 103 resolution / frame rate): 1 when it is drawn (the layout
 *             reserves its slot), 0 when not (a value this module does not know).
 *   which 14: a = the camera's level view (SpiritLevelView; apple-live.ts calls it only when liveview.ts's
 *             live_level_eligible_all says yes), b = surface: draws the level line (the iPhone's rules). 1 when it drew
 *             or chose to draw nothing, 0 without the drawing data.
 * Focus frames: the camera's own frames, its rectangles, its states (the colour it
 * picks: 2 white, 3 red failed, 27 / 26 green in focus, 21 / 22 greys), drawn 1 px wide: the single frame's styles (1 / 2 / 3)
 * as a square with a short tick inward at the middle of each side (the iPhone's focus square), the others (faces: 5 / 0;
 * 4) and the tracking target as a rounded square; in-focus green becomes the theme's yellow #F5D142, every other colour
 * is the camera's palette entry (the lookup 0x539262FC, uiskin/runtime.ts's hook first). A frame with its fill on, a
 * style past 5, a frame smaller than 4 px and a target icon other than 161 / 585 / 586 are the camera's drawing.
 * Movie items (the movie page's left column: sound, then the view 5 shake reduction, then resolution / frame
 * rate): the settings object (0x550832A8) + 0x773 is MovieRecordVolume (its setter 0x533335B8 in 1.21, which the settings
 * file's parser calls with 0x15 for "Auto" and 0 for "0"): 0x15 draws the speaker, anything else nothing; + 0x772 the
 * frame rate (0 60p, 1 30p, 2 24p; anything else: nothing), the 4K latch's bit 0 (movie4k.ts; none: FHD) 4K at 30p / 24p.
 * The probe records settings + 0x770 .. + 0x77F and the latch whenever they change on the movie page (struct mrec).
 * The right side (focal lengths, more, photo / video, the mode button) and its touches go with the root shown and the
 * camera's DISP mode (the controller's + 0x2D5, copied from the settings object's + 0x1461 at 0x5318BCA4) 0 or 1, not with
 * the exposure group 33 shown (which the camera shows only with the compensation not 0, or half pressed); 2 and 3 hide the
 * camera's own exposure row (its mode 27 and groups 30 .. 33), and the right side with it. So that a control that failed to
 * draw never takes a touch, the grid or a panel counts as open only once its draw drew something (apple_blend /
 * apple_write returned 1: R_OK), else it closes and the touch or key is the camera's; the mode button's touch only when it
 * was drawn. The probe records the
 * root draw's surface (its first 0x28 bytes), the DISP mode and what the blit primitives returned (struct frec), and keeps
 * a copy of apple-blit's own diagnostics (apple_blit_diag) in the file.
 * The level line (as the iPhone camera app's): the camera's roll +0x10C is
 * trunc((raw + the orientation's turn) * 2) / 2 (SpiritLevelView 0x535A07E0, +0x120 the orientation 0 / 90 / -90 / 180), so
 * the same value v holds held sideways; its own "level" flag (+0x119) is not used. Shown while |v| <= 8; |v| <= 0.5 is a
 * whole yellow line, which goes once it has been yellow for 0.5 s (the per-loop update invalidates the root then) and comes
 * back (white) only at |v| >= 2; otherwise white: two fixed stubs and the middle part turned by v, laid out of the pieces
 * of struct level (one piece a slope: p columns down or up r rows, repeated at (p, r)). Held upright (+0x120 = +/-90) the
 * whole line turns 90 degrees about the screen's centre: the transposed images at (Y + tx, X + ty). Where the focal length's
 * circle is drawn (landscape, the right side shown, no grid, not movie) the line stops at its edge.
 * Focal lengths: three buttons; the selected one's circle at the level line's right end, the other two above or
 * below in a fixed order (50, 35, 28), 44 apart: their boxes (ctx box[0 .. 2], as with 35 selected) move with the
 * selection, none in movie mode (nothing drawn there).
 * Position independent, no data section, no library calls, integers only (the camera's float values are read as their bits;
 * the AE's range getters return in s0 and are called through the context's hard-float shim).
 */
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef signed char s8;
typedef short s16;
typedef int s32;
typedef u32 uptr;

typedef u8 *(*getter0)(void);
typedef u8 *(*getter1)(u8 *);
typedef u32 (*test1)(u8 *);
typedef u32 (*test0)(void);
typedef u32 (*blend_fn)(u8 *ctx, s32 x, s32 y, u32 id, const s32 *clip, u32 opacity, const u16 *fade);
typedef u32 (*fill_fn)(u8 *ctx, const s32 *rect, const s32 *clip, u32 rgba);      /* -> 0: a fault, nothing drawn; 1 */
typedef u32 (*panel_fn)(u8 *ctx, s32 x, s32 y, u32 desc, const s32 *clip);          /* -> 0 a part drew nothing, 1, 2 a part insured */
typedef u32 (*vdraw_fn)(u8 *ctx, const u16 *s, s32 x, s32 cy, u32 style, u32 flags, const s32 *clip, u32 opacity);
typedef u32 (*tdraw_fn)(u8 *surface, const void *view, s32 x, s32 top, u32 style, u32 skip, u32 align, const s32 *clip);
typedef s32 (*tmeasure_fn)(const void *view, u32 style, u32 skip);

struct ctx {
    u32 magic;
    u32 *ram;                       /* RAM words before the heap, zero at start-up */
    u32 probe;                      /* 1: record, and write the BIN */
    u32 vt_rec, vt_rec_off;         /* view 16's instance vtables while recording (apple-live.ts) */
    getter0 app;                    /* App 0x532406A4 */
    getter1 settings, shooting, capture_ready, capture_image, queue;   /* the App's: 0x53240C38, AB8, F38, 0x532417E8, 0x53240818 */
    test0 is_movie;                 /* 0x531BE238, as the root's draw */
    test1 still_movie;              /* 0x5329B310 (settings): GetCommonStillMovie */
    test0 crop_shown;               /* apple_crop_index */
    test1 macro_shown;              /* apple_macro_on (controller) */
    test1 busy[5];                  /* ShootingModel: 0x5326E6C0, 0x5326E2D0, 0x5326E2C8, 0x5326E808, 0x5326F3CC */
    test1 ready_busy;               /* CaptureReadyModel 0x533A2B28 */
    test1 image_busy;               /* CaptureImageModel 0x533EAFC4 (the ADJ lambda) */
    u32 (*accepts)(u8 *, u32);      /* queue, 0x2000000: 0x5325E484 (the ADJ lambda) */
    test1 ready_busy2;              /* CaptureReadyModel 0x533A0E04 (the macro lambda) */
    test1 mode;                     /* settings 0x5329B440 (the macro lambda) */
    test1 shoot_busy2;              /* ShootingModel 0x53271C80 (the macro lambda) */
    test1 ready_state;              /* CaptureReadyModel 0x533A0DC8 (the macro lambda: 2 -> event 0x50) */
    void (*set_crop)(u32, u32);     /* 0x531BC4D8 (unused, index) */
    void (*post)(u8 *, u32, u32, u32); /* PostAppEvent 0x5325E2D8 (queue, event, 0, 0) */
    getter0 shoot_settings;         /* 0x53750008: + 4 the shooting settings (the AE's object) */
    test1 lens;                     /* 0x5377C484 (shooting settings): 2 stops the Still / Movie lambda */
    test1 ss_movie;                 /* 0x5377CAB8 (shooting settings): what the Still / Movie menu compares with */
    void *(*alloc)(u32);            /* operator new */
    getter0 timer_holder;           /* + 0xC: elapsed timer */
    u32 (*tick)(void *);
    u32 (*elapsed)(void *, u32, u32, u32);
    void (*get_time)(void *, u8 *); /* 0x53912578 (the timer holder + 4, out[16]): u16 year, month, day, hour, minute, second */
    getter0 file_holder;            /* + 0x14: file service */
    s32 box[7][4];                  /* x0, y0, x1, y1 (end exclusive): 28, 35, 50, more, photo, video, mode button */
    /* the drawing data and the camera functions the panels and the grid use */
    const u8 *r2;                   /* the drawing data (struct r2, apple-touch.ts) */
    blend_fn blend, write;          /* apple-blit.ts: apple_blend, apple_write */
    fill_fn fill;                   /* apple_fill */
    panel_fn panel;                 /* apple_panel */
    vdraw_fn vdraw;                 /* apple_vtext_draw */
    tdraw_fn tdraw;                 /* apple-text.ts: apple_text_draw (AsciiView: only its string pointer + 0xF0 is read) */
    tmeasure_fn tmeasure;           /* apple_text_measure */
    u32 (*fcall)(u32, u32);         /* the hard-float shim: fn(arg), s0 returned as its bits */
    u32 range[6];                   /* the AE's (shooting settings + 4) Tv min / max, Av min / max, EV min / max: 0x5377BCBC .. */
    test1 program;                  /* settings 0x5329B4C8: the exposure program (+0xC3C) */
    void (*invalidate)(u8 *);       /* View::Invalidate 0x535ACCCC */
    const u32 *screen_id;           /* 0x55088534: the shooting screen's id */
    getter1 wb_model;               /* App -> WbModel 0x532415A8 */
    test1 wb_value;                 /* WbModel -> the white balance in use 0x533DE4AC */
    void (*hn_set)(u32, u32);       /* handheld night's list setter (this, 0 / 1), 0 when the build has none */
    const u8 *hn_switch;            /* its switch byte (bit 0), 0 when none */
    void (*set_format)(u8 *, u32);  /* settings, value: the file format's setter 0x532FD208 */
    test1 get[8];                   /* settings: aspect 0x5329CCC4, format 0x532A03D8, snap distance 0x532A02E4 / movie 0x532A0454,
                                       HDF 0x532A03B8 / movie 0x532A049C, self-timer 0x532A0390, ISO auto 0x5329B4E0 */
    u32 off_ev, off_step;           /* settings + these: the exposure compensation and the dial's step (floats; the getters 0x5329B2BC,
                                       0x5329B2E8 load them) */
    /* the focus frames' colours; the movie items */
    u32 (*palette)(u32);            /* the camera's palette lookup 0x539262FC: index -> RGBA word (alpha << 24 | blue << 16 | green << 8 | red) */
    const u8 *latch;                /* movie4k.ts's 4K latch (bit 0: this live view records 4K); 0 when the build has no 4K */
    /* apple-blit's diagnostics */
    const u8 *blit_diag;            /* apple-blit.ts's apple_blit_diag, 0 when the build has none */
    u32 blit_diag_bytes;            /* its length */
    /* the level line */
    void (*draw_asset)(u8 *, s32, s32, const u32 *, const s32 *);  /* liveview.ts live_draw_asset (surface, x, y, {id, w, h},
                                       clip {x, y, w, h}): the camera's own bitmap request */
    /* the focus / flash pages, the ISO panel */
    test1 focus_get;                /* settings 0x532A02C4: the focus mode (+ 0xDC) */
    void (*focus_set)(u8 *, u32);   /* 0x532B4C90 (settings, value) */
    getter1 focus_list;             /* 0x5324105C (App): the focus modes offered, a vector (+ 0x24 .. + 0x28) */
    test1 flash_get;                /* settings 0x5329B514 */
    void (*flash_set)(u8 *, u32);   /* 0x532B6EE0 (settings, value) */
    u32 (*slow_ok)(u32, u32);       /* 0x533F1AE8 (2, program): slow-speed sync offered in that program */
    void (*iso_auto_set)(u8 *, u32);/* 0x532B6708 (settings, value) */
    u32 iso_get, iso_set;           /* 0x5329B4F0 (settings) -> s0, 0x532B6A28 (settings, s0): the ISO value, a float */
    void (*fset)(u32, u32, u32);    /* the hard-float shim: fn(arg, s0 = bits) */
    /* the filter Customize page */
    const u8 *cust;                 /* its data (struct cust, apple-cust.ts); 0 when the build has none */
    /* the movie grid's quality and movie SR cells (0: the build has none) */
    void (*res_set)(u32, u32);      /* movie4k.ts's Resolution list set (this unused, row: 0 FHD, 1 4K) */
    void (*sr_set)(u32, u32);       /* moviesr.ts's Movie SR list set (this unused, row: 0 Off, 1 Sensor Shift, 2 Electronic) */
    u32 (*sr_cur)(u32, u32);        /* its current (this unused, row) -> 1 the row in use */
    void (*frame_set)(u8 *, u32);   /* 0x53332CB0 (settings, value): the frame rate (0 60p, 1 30p, 2 24p) */
    /* the live view's restart, as leaving the movie menu does it (ShootingModel, an empty std::function each) */
    void (*lv_stop)(u8 *, u32 *);   /* StopLiveView 0x5326FE60 */
    void (*lv_start)(u8 *, u32 *);  /* StartLiveView 0x5326F62C: queued by the model until the stop is acknowledged */
    /* the body: GR IV (an ND filter), GR IV HDF, GR IV Monochrome (neither); the menu's own tests, App -> SpecModel -> the
       model number (0x531B1130: 0, 0x531B1154: 1) */
    test0 is_nd, is_hdf;
    test1 nd_get[2];                /* settings: the ND filter 0x532A033C (0 Auto, 1 On, 2 Off) / movie 0x532A0484 (1 On, 2 Off) */
};

#define MAGIC 0x31505441u           /* "ATP1" */
#define R2_MAGIC 0x44325241u        /* "AR2D" */
#define VERSION 7
#define GLASS_MAGIC 0x53414c47u     /* "GLAS" */
#define TOUCH_SLOTS 128u            /* a power of two */
#define Q_SLOTS 16u                 /* a power of two */
#define KEY_SLOTS 128u              /* a power of two */
#define MOVIE_SLOTS 32u             /* a power of two */
#define FRAME_SLOTS 32u             /* a power of two */
#define DIAG_MAX 0x1000u            /* apple_blit_diag: the bytes kept (apple-blit.ts's is 0x7E0) */
#define THUMB_W 160u
#define THUMB_H 120u
#define PLANE (THUMB_W * THUMB_H)
#define MAX_FILES 16u
#define MARK_US 1000000u            /* our gesture's other messages: consumed for at most this long after the tap */
#define LO 0x40000000u              /* plausible RAM (the camera's DDR, as datestamp.c reads picture planes there) */
#define HI 0xc0000000u
#define NA_LO 0x80000000u           /* .. NA_HI: no access in the boot translation table (0x53004000: sections 0x800 .. 0x9FF AP 0) */
#define NA_HI 0xa0000000u
#define CLAIMED 1u                  /* R_STATE while the first task makes the state */

/* RAM words (ctx->ram) */
#define R_OURS 0
#define R_STATE 1
#define R_SEQ 2
#define R_CONSUMED 3
#define R_ACTIONS 4
#define R_MARK_TICK 5
#define R_MARK_TIME 6
#define R_OPEN 7                    /* what is open: OPEN_* */
#define R_FOCUS 8                   /* the grid's key focus: a cell, or NO_FOCUS */
#define R_GEN 9                     /* counts every change of R_OPEN / R_FOCUS */
#define R_SHOWN 10                  /* the per-loop update's last key (R_GEN and what is drawn) */
#define R_EAT 11                    /* a switch whose repeats and release belong to a press used up here */
#define R_KEYS 12                   /* keys used up */
#define R_FAST 13                   /* fast-path messages left out */
#define R_CTRL 14                   /* LiveViewController, as the last call from the UI task gave it */
#define R_MOVIE 15                  /* the probe: the movie bytes' last key recorded */
#define R_OK 31                     /* what drew: OK_MODE the mode button (last draw), OK_OPEN the open grid / panel (since it opened) */
#define COL 16                      /* the left column (apple-live.ts writes it at every layout): count, then entries */
#define COL_MAX 14                  /* entry: view number (100 aperture, 101 shutter) | slot top << 8 | slot end << 20 */
#define RAM_WORDS 64                /* 0x100 bytes (the level's state) */
#define R_LV 32                     /* the level line's state: LV_* */
#define R_LV_T 33                   /* the tick it turned yellow */
#define R_LV_N 34                   /* the probe: level draws */
#define R_LV_LCD 35                 /* apple-live.ts's root draw: 1 on the LCD layouts (liveview.ts live_level_eligible_all) */
#define R_DRAG 36                   /* a drag on a panel: DRAG_* | DRAG_MOVED | the ruler's half pressed (HIT_UP / DOWN) << 8 */
#define R_DRAG_Y 37                 /* its press's y */
#define R_DRAG_N 38                 /* the ruler: steps sent (signed); the strip: unused */
#define R_DRAG_OFF 39               /* the pixels the ruler / strip is drawn moved by (signed) */
#define R_DRAG_V 40                 /* the ruler's value (sixths) at the press; the strip's selection at the press */
#define R_SSEL 41                   /* the strip's selection: a position in its items offered */
#define R_PEND 42                   /* apple-panels.ts: Customize pressed on the Styles page; the page opens at a per-loop update */
#define R_PEND_T 43                 /* the per-loop updates it waited */
#define R_CSEL 44                   /* the Customize page: the selected parameter (CK_*) */
#define R_CSCR 45                   /* its column's scroll (px, >= 0: the column moved down) */
#define R_CORIG 47                  /* .. 52: the values when it opened (bytes by CK_*) */
#define R_ORIENT 53                 /* the quarter turn the column's items and the grid's circles are drawn with (TURN_*) */
#define R_ANIM 54                   /* the page growing out of the box tapped (its OPEN_*), 0 none */
#define R_ANIM_T 55                 /* the timer's tick when it opened */
#define R_FROM 56                   /* .. 57: the box it grows from: x0 | y0 << 16, x1 | y1 << 16 (end exclusive) */
#define R_ABUF 58                   /* the copy of what is under the page (operator new, once): 0 not yet, 1 refused */
#define R_ANIM_N 59                 /* the probe: frames drawn growing */
#define R_SLIDE 60                  /* the focal lengths' slide: the index drawn last (0..2) | 4 known | its start offset << 16
                                       (signed px: the column starts where it was and slides to its place); the photo /
                                       video knob's: SL_MOVIE drawn last | SL_KNOWN | its start offset << 8 (signed 8 bits) */
#define SL_MOVIE 8u
#define SL_KNOWN 0x10u
#define SL_BITS 0xff18u
#define R_SLIDE_T 61                /* the timer's tick the slide started */
#define R_SLIDE_OFF 62              /* the offset the right side was drawn with this frame (signed px) */
#define SLIDE_US 240000u            /* the focal lengths' slide's length */
#define R_DRAG_LAST 63              /* a drag's finger y last seen (its press, then each move): the camera's lift
                                       messages carry no point (x = y = 0, every lift the camera recorded) */
#define DRAG_RULER 1u
#define DRAG_STRIP 2u
#define DRAG_CVAL 3u                /* the Customize page: the selected parameter's value (the value view) */
#define DRAG_CSCROLL 4u             /* the Customize page: its column scrolled, or a tap on a parameter (at the lift) */
#define DRAG_MOVED 0x10u
#define DRAG_SLOP 6                 /* px: a press that moves less is a tap */
#define DRAG_SETTLE 0x20u           /* after the lift, the ruler / strip eases to rest (its kind << 8; no drag: kind 0):
                                       R_DRAG_OFF the offset it starts from, R_DRAG_Y the tick it started */
#define SETTLE_US 200000u
#define R2_CELLS 932               /* struct r2: offset of cell[], size (apple-touch.ts writes the same) */
#ifdef MOVIE_3K                     /* a second module, for builds with 3K movies (movie3k.ts): gen.py builds both */
#define R2_BYTES 6404
#else
#define R2_BYTES 6380
#endif
#define SLIDER_STEP 96              /* apple-touch.ts SLIDER_STEP */

#define OPEN_NONE 0
#define OPEN_SHUTTER 1
#define OPEN_APERTURE 2
#define OPEN_EV 3
#define OPEN_ISO 4                  /* the ISO panel (a ruler, as the exposure panels) */
#define OPEN_FOCUS 5                /* the focus page (a strip, as the white balance page) */
#define OPEN_FLASH 6                /* the flash page */
#define OPEN_CUST 7                 /* the filter Customize page (struct cust) */
#define OPEN_GRID 8
#define OPEN_QUAL 9                 /* the movie grid's pages, strips as focus / flash: the quality */
#define OPEN_MSR 10                 /* the movie shake reduction */
#define NO_FOCUS 0xffu
#define V_APERTURE 100              /* the column's readings (no camera view of their own) */
#define V_SHUTTER 101
#define V_SOUND 102                 /* the movie items */
#define V_RES 103
#define V_ISO 104                   /* the ISO reading (view 55's value) */
#define M_FPS 0x772                 /* settings object + : the frame rate (0 60p, 1 30p, 2 24p) */
#define M_BITS 0x775                /* movie4k.ts MOVIE_BYTE: the 4K bit (2) */
#define M_4K 2u
#ifdef MOVIE_3K
#define M_3K 4u                     /* movie4k.ts MOVIE_3K_BIT; counts before the 4K bit, as there */
#define L_3K 0x40u                  /* movie4k.ts LATCH_3K_BIT: this live view is 3K */
#endif
#define M_SOUND 0x773               /* MovieRecordVolume: 0x15 Auto, 0 "0" */
#define SOUND_AUTO 0x15u
#define YELLOW 0xff42d1f5u          /* #F5D142, RGBA word */

enum { HIT_NONE, HIT_28, HIT_35, HIT_50, HIT_MORE, HIT_PHOTO, HIT_VIDEO, HIT_MODE, HIT_COLUMN, HIT_CELL, HIT_PLUS, HIT_GRID,
       HIT_OUTSIDE, HIT_CLOSE, HIT_A, HIT_UP, HIT_DOWN, HIT_PANEL, HIT_ROWS };
enum { ACT_NONE, ACT_CROP, ACT_STILL_MOVIE, ACT_MACRO, ACT_ADJ, ACT_OPEN, ACT_CLOSE, ACT_EVENT, ACT_STEP, ACT_SET };
#define ACT_SAME 0x40               /* nothing to do (that focal length or that mode already; a value set automatically) */
#define ACT_GATED 0x80              /* the camera is not idle in shooting standby (as the native lambda would not emit) */

/* gate bits (struct trec.gates): set = that test fails */
#define G_BUSY0 (1u << 0)           /* .. bit 4: busy[0..4] != 0 */
#define G_READY (1u << 5)           /* ready_busy != 0 */
#define G_IMAGE (1u << 6)           /* image_busy != 0 */
#define G_ACCEPT (1u << 7)          /* accepts == 0 */
#define G_READY2 (1u << 8)          /* ready_busy2 != 0 */
#define G_MODE_A (1u << 9)          /* mode == 0xA */
#define G_SHOOT2 (1u << 10)         /* shoot_busy2 != 0 */
#define G_MODE_9 (1u << 11)         /* mode == 9 */
#define G_READY_STATE2 (1u << 12)   /* ready_state == 2 */
#define G_LENS2 (1u << 13)          /* lens == 2 */
#define G_MOVIE (1u << 14)          /* is_movie, still_movie or ss_movie */
#define G_MOVIE_DISAGREE (1u << 15) /* the three movie tests disagree (recorded only) */
#define G_RECORDING (1u << 16)      /* view 16 says recording */
#define G_NO_TIMER (1u << 17)       /* the mark ended: no timer */
#define G_NO_CLOCK (1u << 18)       /* the clock gave nothing (the timer alone timed the mark) */
#define G_MARK_TIMER (1u << 19)     /* the mark ended: the timer said more than MARK_US */
#define G_MARK_CLOCK (1u << 20)     /* the mark ended: the clock said another day or 2 s or more */
#define G_NO_NIGHT (1u << 21)       /* the build has no handheld night */
#define COMMON (G_BUSY0 | G_BUSY0 << 1 | G_BUSY0 << 2 | G_BUSY0 << 3 | G_BUSY0 << 4 | G_READY)
#define GATE_TESTS (COMMON | G_IMAGE | G_ACCEPT | G_READY2 | G_MODE_A | G_SHOOT2 | G_MODE_9 | G_READY_STATE2 | G_LENS2 | G_MOVIE | G_NO_NIGHT)

/* the probe (version 6): the part of the screen a drawing call is for. Each call's answer sets that part's bit in "tried"
   and in one of: drew (1), insured (2: the camera's own bitmap request drew it instead), failed (0), native (a request to
   the camera's own writer, which answers nothing) */
enum { P_OTHER, P_MODE, P_COLUMN, P_MOVIE, P_PANEL, P_GRID, P_FRAME, P_TARGET, P_LEVEL, P_COUNT };
enum { N_TRIED, N_DREW, N_INSURED, N_FAILED, N_NATIVE, N_COUNT };

struct trec {                       /* 0x80 bytes */
    u32 seq, t_us;
    u8 raw[0x58];                   /* + 0x08: the touch data's first 0x58 bytes */
    u32 data;                       /* + 0x60 */
    u8 type, layout, drawn, ours_before;          /* + 0x64; layout: the controller's + 0x2D4 | its DISP mode + 0x2D5 << 4;
                                                       drawn: bit 0 root, 1 the right side (right_shown), 2 recording, 3 view 16,
                                                       4 group 33 shown, 5 R_OK's OK_MODE, 6 its OK_OPEN */
    u8 hit, action, result, ours_after;           /* + 0x68 */
    u32 gates;                      /* + 0x6C */
    u8 is_movie, still_movie, ss_movie, mode;     /* + 0x70 */
    u8 crop_shown, target, open_before, open_after; /* + 0x74: target = the column's view number / the grid's cell */
    u8 lens, accepts; u16 event;    /* + 0x78: the lens test (0xFF: no shooting settings), the queue's test, the event posted (0: none) */
    u32 time;                       /* + 0x7C: pack_time of the clock */
};

struct krec {                       /* 0x10 bytes: a key this module saw while something was open, or used up */
    u32 seq, t_us;
    u8 id, kind, value, result;     /* result: 0 passed on, 1 used up */
    u8 open_before, open_after, focus, eat;
};

struct frec {                       /* 0x68 bytes (version 5: 0x50): the root draw (which 6) when what it saw changed */
    u32 seq, t_us;
    u32 surface, root_canvas;       /* the surface the root's draw got; the root's + 0xEC (its canvas) */
    u8 head[0x28];                  /* the surface's first 0x28 bytes (+ 2 format, + 8 pixels, + 0x18 / + 0x1A, + 0x20 / + 0x22 sizes) */
    u8 disp, layout, open, flags;   /* the controller's + 0x2D5 / + 0x2D4, R_OPEN; bit 0 root shown, 1 group 33 shown, 2 recording,
                                       3 OK_MODE, 4 OK_OPEN, 5 right side shown */
    u16 ok, fail;                   /* this draw's apple_blend / apple_write calls: returned 1, returned 0 (which 5 and 6) */
    u32 frames;                     /* root draws so far */
    u32 blend_ok, blend_fail;       /* all calls so far */
    u32 time;
    /* version 6 */
    u16 parts[N_COUNT];             /* + 0x50: since the last root draw's end, a bit per part (P_*): tried, drew, insured, failed, native */
    u8 under, lv;                   /* + 0x5A: draw_under's answer | 8 the mode button drew | 0x80 called; the level line's
                                       state (LV_*) | 4 upright | 8 stops at the focal length's circle | 0x80 drawn-call made */
    u32 diag_calls, diag_failures;  /* + 0x5C: apple_blit_diag's counters then (every screen's calls, the side panels' too) */
    u32 fill_fail;                  /* + 0x64: box() calls that drew nothing, so far */
};
struct mrec {                       /* 0x20 bytes: the movie bytes, when they changed (the per-loop update) */
    u32 seq, t_us;
    u8 raw[16];                     /* + 0x08: settings object + 0x770 .. + 0x77F */
    u8 latch, is_movie, sound, res; /* + 0x18: the 4K latch (0xFF: none in the build); what the column draws (movie_item) */
    u32 time;                       /* + 0x1C: pack_time */
};

struct qrec {                       /* 0xE0 bytes */
    u32 seq, t_us, which, a, b, time, copy, source;     /* which 2: a = the recipe */
    u8 raw[0xc0];                   /* which 2: recipe + 0x70 .. + 0x130 (six descriptors); 3: the sequence; 4: the descriptor (0x40) */
};

struct picture {                    /* as tools/datestamp/datestamp.c */
    u8 format, pad[3];
    u32 y, c, size;
    u16 width, height, stride, c_height;
    u16 x, y_off;
    u32 tail;
};

struct state {
    u32 magic, version, header_bytes, trec_bytes, touch_slots, touches, qrec_bytes, q_slots;   /* + 0x00 */
    u32 jpegs, prepares, displays, thumb_flags, files, first_tick, consumed, actions;           /* + 0x20 */
    u32 thumb_w, thumb_h, thumb_plane, written_touches, written_thumb, alloc_bytes, mark_us, ram; /* + 0x40 */
    struct picture thumb_desc;      /* + 0x60: the copied descriptor */
    s32 box[7][4];                  /* + 0x80 */
    u32 pictures, first_time, write_time, write_tries;   /* + 0xF0: picture records, the clock (pack_time) */
    u32 keys, key_slots, krec_bytes, written_keys;       /* + 0x100: the key ring (after the thumbnails) */
    struct trec t[TOUCH_SLOTS];     /* + 0x110 */
    struct qrec q[Q_SLOTS];
    u8 thumb[2][2 * PLANE];         /* copy A (at the JPEG configuration), copy B (at the first quick view after it): Y rows, then CbCr rows */
    struct krec k[KEY_SLOTS];
    u32 movies, movie_slots, mrec_bytes, written_movies;    /* version 4: the movie ring (after the keys) */
    struct mrec m[MOVIE_SLOTS];
    u32 frames, frame_slots, frec_bytes, written_frames;    /* version 5: the root draw ring */
    struct frec f[FRAME_SLOTS];
    u32 draws, blend_ok, blend_fail, frame_key;             /* root draws, blit calls so far (image()); the last record's key */
    u32 last_ok, last_fail, first_frames, frame_pad;        /* the counts at the last root draw; records in f0 */
    struct frec f0[4];                                      /* the first four records (the ring keeps the last ones) */
    /* version 6: the parts */
    u32 part, under, lv, lv_draws;                          /* the part being drawn; as frec's under / lv (0: not since the last
                                                               root draw's end); level draws (drawn or not) */
    u32 cur[N_COUNT], ever[N_COUNT];                        /* the parts' bits since the last root draw's end / since power-on */
    s32 lv_min, lv_max;                                     /* the level's half degrees seen (lv_draws != 0) */
    u32 fill_ok, fill_fail;
    u32 lv_seen;                                            /* bit n: the level's state n was seen */
    u32 kept;                                               /* at root draws' ends, of apple_blit_diag's last fills on this
                                                               surface, their first pixels (a fill writes every pixel of its
                                                               rectangle): still as written << 16 | looked at (stops at 0xFFFF) */
    u32 kept_seq, kept_skip;                                /* apple_blit_diag's calls at the last look (a call is looked at once);
                                                               fills not looked at: their pixel is not where ram_ok reads */
    /* the mode button's disc, one pixel of it (the middle of its top eighth: inside the disc, above the letter): the word there
       before the blend (from the second draw on: the address is the draw before's), after it, and at the root draw's end */
    u32 ms_addr, ms_surface, ms_before, ms_after, ms_end;
    u32 ms_n, ms_changed;                                   /* blends with a word before: all, those that changed it */
    u32 ms_now;                                             /* this root draw: bit 0 sampled, bit 1 begun (draw_begins) */
    u32 surf_seen[8], surf_n;                               /* the surfaces drawn on (a hash of the pointer, the root's canvas and
                                                               the head's 0x28 bytes), the first 8 */
    u32 count[P_COUNT][4];                                  /* calls by part: drew, insured, failed, native */
    u32 diag_addr, diag_bytes, diag_copies, diag_max;       /* apple_blit_diag: where, its length, copies made, DIAG_MAX */
    u8 diag[DIAG_MAX];                                      /* its bytes, copied when the file is written */
    /* version 7: the frosted glass, recorded only (nothing drawn differs); and the growing's frames */
    u32 g_magic, g_open_draws, g_gap_n, g_gap_sum;          /* GLASS_MAGIC; root draws with a page open; their spacing (us): n, sum */
    u32 g_gap_min, g_gap_max, g_last_t, g_buf;              /* min, max; the last one's tick; the copy's block (1: refused) */
    u32 g_alpha[4];                                         /* under the page's panel before it is drawn, every 8th pixel each way:
                                                               alpha 0, 1 .. 254, 255; samples */
    u32 g_blur_n, g_blur_min, g_blur_max, g_blur_sum;       /* a dry blur of that copy (box, radius 6, across then down), in us */
    u32 g_px, g_grow_n, g_grow_gap_max, g_grow_e;           /* the copy's pixels; growing frames drawn, the most us between two,
                                                               the last one's progress (0 .. 255) */
};

/* The drawing data (apple-touch.ts writes it; every field a word). */
struct img { u32 id, did; s32 x, y; u16 op, dop; u32 write; }; /* an image (0: none), its disabled one; its top-left (or its offset
                                    from a reference); opacities 0..256; write 1: apple_write, else apple_blend */
struct hglyph { u16 cp, x; u8 w, adv; s8 ox; u8 pad; };      /* a horizontal font's glyph (font format "right") */
struct hfont { u32 atlas, height, top, n, glyphs; };          /* an atlas (one row of glyphs); glyphs: their offset in the block */
struct part { u32 kind; struct img im; u32 font, dfont, str; s32 tx, ty; };  /* kind 1 image at the cell's centre + (x, y),
                                    2 text centred at (cx + tx, baseline cy + ty) in font (dfont when disabled): str = offset of a
                                    constant UTF-16 string, 0 = the cell's own text */
struct gstate { u32 key, any, n; struct part p[3]; };         /* drawn when the cell's key is `key` (any: whatever it is) */
struct gcell { s32 cx, cy; u32 gates, kind; struct img label; u32 states, n; };
struct arec { u32 id, w, h; };      /* live_draw_asset's image record */
struct lpiece { struct arec im, tim; s32 p, r, cut; };    /* the white middle part at one half-degree value: its piece (p x
                                    r + 1, down or up r rows over p columns) and its transpose; cut: where the focal length's
                                    circle starts on the line (x, landscape) */
struct level {
    struct arec stub, line, tstub, tline;   /* the white stub, the whole yellow line (1 row), their transposes (1 column) */
    s32 stub_l, stub_r, seg_l, seg_r, line_l, line_r, cut_l, cut_r;   /* x: the stubs' left ends, the middle part's ends
                                    [seg_l, seg_r), the yellow line's [line_l, line_r), the circle on it [cut_l, cut_r) */
    s32 row, pivot, tx, ty;         /* the line's row, the turn's x (the line goes through (pivot, row + 0.5)); held upright:
                                    (x, y) -> (y + tx, x + ty) */
    struct lpiece down[15], up[15]; /* 2v = 2 .. 16: down (v > 0, the right end down), up */
};
struct sitem { u32 value, name; struct img im[2]; };     /* a strip's item: the camera's value, its name (a string's
                                    offset), its row images (x / y: offsets from (s_icon_x, the row's centre); 0: none) */
#define STRIP_MAX 12
struct strip { u32 n, title; struct sitem it[STRIP_MAX]; };   /* the items from the bottom up; the title (a string's offset) */
struct r2 {
    u32 magic, bytes;
    struct img mode;                /* apple-l-mode, written at its place */
    struct img letter[10];          /* P Av Tv M Sn U1 U2 U3 B T, blended at their place (the button's centre + dx / dy) */
    struct img iris[2], dial[2], sup1[2];   /* white, yellow: x / y from (column x, the value's baseline) */
    s32 col_x, sup1_adv, value_dy, col_w;   /* 54, 6, -3 (the value's baseline from the slot's centre), 108 */
    s32 text_top; u32 style_w, style_y;     /* apple-text.ts v16w / v16y: the baseline's row in the strip, the styles */
    s32 pb[4]; u32 desc_b;          /* panel b: x, y, w, h; its apple_panel descriptor */
    struct img btn_a, a_auto, a_manual, btn_x, xmark;   /* at their places */
    struct img title[3];            /* SHUTTER SPEED, LENS APERTURE, EXPOSURE */
    s32 val_x, val_y; u32 vstyle, auto_op;
    s32 tick_x0, tick_x1, ptr_x0, ptr_x1, ptr_y0, ptr_y1, tick_row0, tick_pitch;
    u32 c_major, c_minor, c_major_out, c_minor_out, c_pointer;  /* RGBA words written (fill): whole stops, thirds, the 6th */
    s32 hit_a[4], hit_x[4], ruler_up[4], ruler_down[4];          /* x0, y0, x1, y1 (end exclusive) */
    s32 pg[4]; u32 desc_ac;         /* the grid's panel */
    struct img base_n, base_f, handle, plus;
    s32 plus_box[4], cell_hw, cell_hh;
    u32 fonts;                      /* offset of struct hfont[6]: ratio w / y, big w / y, small w / y */
    struct gcell cell[12];
    u32 wstyle, auto_str;           /* the exposure panel's AUTO: apple-font-v-word's vertical style, the string's offset (0: none) */
    /* the movie items, (x, y) from (the column's x, the slot's centre) */
    struct img snd;                 /* the speaker (apple-ic-476) */
    struct img res[2];              /* FHD (apple-ic-395), 4K (apple-ic-70): the value line */
    struct img fps[3];              /* 60, 30, 24 (apple-ic-422 / 421 / 420): the small label under it */
    /* the level line */
    struct level lv;
    s32 crop_step, crop_pad;        /* the focal lengths' boxes: 44 apart; unused */
    /* the focus and flash pages (strips: the selection in the middle row, later items above), the ISO panel */
    struct strip strip[2];          /* focus, flash */
    struct img radio, dot;          /* x / y: offsets from (s_radio_x, the row's centre) */
    s32 s_icon_x, s_radio_x, s_mid, s_pitch, s_name_x, s_name_y, s_title_x, s_title_y;
    u32 s_wstyle, s_tstyle, s_dim_op, iso_title;   /* the name's and the title's vertical styles, the other rows' opacity, "ISO" */
    s32 s_rows[4];                  /* the rows' clip: x, y, w, h */
    struct img iso_icon[2];         /* the column's ISO item: white, yellow (x / y from (column x, the value's baseline)) */
    u32 iso_n, iso[36];             /* the ISO values a third of a stop apart, from the lowest */
    /* the movie grid (two rows of four, its own cells: C_QUALITY, C_MSR, then six of the stills
       grid's kinds) and its two pages (the strips' values are cell_key's) */
    struct gcell mcell[8];
    struct strip mstrip[2];         /* quality, movie SR */
    /* the photo / video switch, drawn here so its knob slides (apple-live.ts then leaves out its own) */
    struct img sl_track, sl_knob, sl_on[2];     /* at their place: the track, the knob (photo), the yellow PHOTO / VIDEO */
    s32 sl_step;                    /* the knob's way down to video: SLIDER_STEP */
    struct img nd_label;            /* the HDF cell's label on a GR IV with an ND filter: ND */
#ifdef MOVIE_3K
    struct img res3k;               /* 3K (apple-ic-3k): the value line, as res[] */
#endif
};

/* the grid's cells (struct gcell.kind) */
enum { C_ASPECT, C_STYLES, C_FORMAT, C_REMAIN, C_HDF, C_EV, C_NIGHT, C_AWB, C_FLASH, C_TIMER, C_ISO, C_FOCUS, C_QUALITY, C_MSR };
#define C_ND 0x10u                  /* the HDF cell's keys on a GR IV with an ND filter: C_ND + its value */

_Static_assert(sizeof(struct trec) == 0x80, "trec");
_Static_assert(sizeof(struct krec) == 0x10, "krec");
_Static_assert(sizeof(struct mrec) == 0x20, "mrec");
/* the filter Customize page's data (apple-cust.ts). The parameters (CK_*): the row kinds 0 .. 18 of the camera's Image
 * Control page, 19 grain size, 20 grain strength, 21 halation (Off / Weak / Medium / Strong), 22 its
 * colour (red / white). Offsets of strings are from the block's start. */
#define CK_N 23
#define CK_GRAIN 16
#define CK_GSIZE 19
#define CK_GSTR 20
#define CK_HAL 21
#define CK_HALCOL 22
#define CK_DIV 0x7fu                /* in the column: the divider before grain */
#define CUST_MAX 24                 /* the column's entries */
#define CUST_MAGIC 0x31555341u      /* "ASU1" */
struct cimg { u32 id; s32 dx, dy; };   /* an image (0: none) drawn about a point: its top left at (x + dx, y + dy) */
struct cust {
    u32 magic, bytes;
    getter1 model_of;               /* App -> the Image Control model (0x53241548) */
    u32 (*set_of)(u8 *);            /* model -> the set: 0, custom 1 .. 3 (0x533C6C9C) */
    u32 (*look_of)(u8 *);           /* [shooting settings + 4] -> the live look, a style (0x5377CFC0) */
    void (*set_mode)(u8 *, u32);    /* model, 0 still / 1 movie: + 0x1F and the model's list (0x533DE390) */
    u32 (*hal_cur)(void);           /* the halation setting in use (a Toning byte, 0 .. 11): the module's sp_hal_ui, or Cinema's getter */
    const u8 *rows;                 /* the row table: {u32 list, u16 count} 8 bytes apart, 22 x set + detail kind */
    const u8 *settings;             /* the settings object: + 0x153 / 0x515 + set the look of a photo / movie set */
    const u8 *hal_styles;           /* 64 bytes by style: the looks with halation (0: none) */
    u32 (*get[CK_N])(u8 *, u32, u32, u32);   /* (model, mode, set, look) -> the value (0: none) */
    void (*put[CK_N])(u8 *, u32);   /* (model, value): the camera's per-kind setters (halation: kind 8's) */
    u8 lo[24], hi[24], neutral[24], slider[24];  /* by CK_*: the values' range, the reset's value, 1 a slider about its neutral */
    u8 hdec[16], henc[16];          /* halation: a state -> on | strength << 1 | white << 3, and back */
    u8 dk[64];                      /* style -> its detail kind (the row table's), 0xFF none */
    struct cimg disc[2];            /* normal, selected */
    struct cimg ic[CK_N][2];        /* white (on a normal disc), dark (on the selected one) */
    struct cimg nm[CK_N];           /* the short names, turned */
    struct cimg arc[8];             /* a slider moved +1 .. +4, -1 .. -4 */
    struct cimg reset;              /* on the panel's A button */
    struct cimg tick[7];            /* meter yellow, meter white, scale major, minor, the value at open, now, the divider */
    u32 lname[CK_N];                /* the long names (the value view's title) */
    u32 labels[CK_N];               /* u32[hi - lo + 1] offsets of the choices' words; 0: a number (a slider) */
    u32 look_title[64];             /* by style: the look's name (0: none; top byte = its vertical style + 1, else the title's) */
    s32 bx, lx, mx, pitch, first, top, bot, top_y, div_off, div_gap, scale_c, scale_h, val_cx;
    s32 clip[4];                    /* the column's: x, y, w, h */
};
_Static_assert(sizeof(struct cimg) == 12 && sizeof(struct cust) == 1968, "cust");
_Static_assert(R_CORIG + 6 <= R_ORIENT && R_ORIENT < R_ANIM && R_ANIM_N < RAM_WORDS && R_SLIDE_OFF < R_DRAG_LAST && R_DRAG_LAST < RAM_WORDS, "cust ram");
_Static_assert(sizeof(struct frec) == 0x68, "frec");
_Static_assert(sizeof(struct qrec) == 0xe0, "qrec");
_Static_assert(sizeof(struct picture) == 0x20, "picture");
_Static_assert(__builtin_offsetof(struct state, box) == 0x80, "box");
_Static_assert(__builtin_offsetof(struct state, t) == 0x110, "header");
/* the probe's file layout (test builds only): the parts' block as 75 words, then the diag's four, then diag[] to the end */
_Static_assert(__builtin_offsetof(struct state, diag_addr) - __builtin_offsetof(struct state, part) == 75 * 4, "parts block");
_Static_assert(__builtin_offsetof(struct state, count) - __builtin_offsetof(struct state, part) == 39 * 4, "parts block: count");
_Static_assert(sizeof(struct state) == __builtin_offsetof(struct state, diag) + DIAG_MAX + 20 * 4, "diag, then the glass");
_Static_assert(__builtin_offsetof(struct state, pictures) == 0xf0, "pictures");
_Static_assert(RAM_WORDS * 4 == 0x100 && COL + 1 + COL_MAX <= R_OK && R_OK < R_LV && R_LV_N < RAM_WORDS && R_CTRL < COL && R_MOVIE < COL, "ram");
_Static_assert(__builtin_offsetof(struct ctx, box) == 38 * 4 && __builtin_offsetof(struct ctx, r2) == 66 * 4, "ctx");
_Static_assert(sizeof(struct ctx) == 125 * 4, "ctx words");
_Static_assert(sizeof(struct sitem) == 56 && sizeof(struct strip) == 680 && R_SSEL < RAM_WORDS, "strip");
_Static_assert(sizeof(struct img) == 24 && sizeof(struct hglyph) == 8 && sizeof(struct hfont) == 20, "img");
_Static_assert(sizeof(struct lpiece) == 36 && sizeof(struct level) == 1176, "level");
_Static_assert(sizeof(struct part) == 48 && sizeof(struct gstate) == 156 && sizeof(struct gcell) == 48, "grid");
_Static_assert(__builtin_offsetof(struct r2, cell) == R2_CELLS && sizeof(struct r2) == R2_BYTES, "r2");
_Static_assert(__builtin_offsetof(struct r2, mcell) == 4512, "r2: the movie grid after the ISO values");

static u32 rd32(const u8 *p, u32 o) { return *(const u32 *)(p + o); }
static u8 *rdp(const u8 *p, u32 o) { return (u8 *)*(const uptr *)(p + o); }
static int ram_ok(u32 p, u32 n)
{
    if ((p & 3) || p < LO || p >= HI || n > HI - p) return 0;
    return p >= NA_HI || p + n <= NA_LO;            /* p + n <= HI: no overflow */
}

static void copy_words(u32 *d, const u32 *s, u32 n)
{
    while (n--) *(volatile u32 *)d++ = *(const volatile u32 *)s++;
}

static void zero_words(u32 *d, u32 n)
{
    while (n--) *(volatile u32 *)d++ = 0;
}

static void *timer_of(const struct ctx *c)
{
    u8 *h = c->timer_holder();
    return h ? rdp(h, 0xc) : 0;
}

/* (year - 2020) mod 64 (6 bits) << 26 | month (4) << 22 | day (5) << 17 | second of the day (17);
   0: no clock */
static u32 pack_time(const struct ctx *c)
{
    u8 t[16], *h = c->timer_holder(), *clock = h ? rdp(h, 4) : 0;
    u32 i, y, s;
    if (!clock) return 0;
    for (i = 0; i < 16; i++) t[i] = 0;
    c->get_time(clock, t);
    y = (u32)t[0] | (u32)t[1] << 8;
    if (!y) return 0;
    y = (y - 2020u) & 63;
    s = (u32)t[4] * 3600u + (u32)t[5] * 60u + (t[6] < 60 ? t[6] : 0);
    if (t[4] > 23 || t[5] > 59) s = 0x1ffff;
    return y << 26 | ((u32)t[2] & 15) << 22 | ((u32)t[3] & 31) << 17 | (s & 0x1ffff);
}

static u32 next_seq(const struct ctx *c) { return __atomic_add_fetch(&c->ram[R_SEQ], 1u, __ATOMIC_RELAXED); }

static struct state *state_now(const struct ctx *c)
{
    u32 v = __atomic_load_n(&c->ram[R_STATE], __ATOMIC_ACQUIRE);
    struct state *s = (struct state *)v;
    if (!c->probe || v <= CLAIMED) return 0;
    return s->magic == MAGIC ? s : 0;
}

/* the probe: the part the next drawing calls are for; a call's answer (-> the answer) */
static struct state *state_of(const struct ctx *c);
/* (the first drawing entry makes the state: the first root draw's parts are in its record) */
static void draw_begins(const struct ctx *c, struct state *st) __attribute__((noinline));
static void part(const struct ctx *c, u32 p) { struct state *st = state_of(c); if (st) { draw_begins(c, st); st->part = p; } }
static u32 note_as(const struct ctx *c, u32 r, u32 how)
{
    struct state *st = state_now(c);
    if (st) {
        u32 p = st->part < P_COUNT ? st->part : P_OTHER, b = 1u << p;
        st->cur[N_TRIED] |= b;
        st->cur[how] |= b;
        st->count[p][how - 1]++;
    }
    return r;
}
static u32 note(const struct ctx *c, u32 r) { return note_as(c, r, r == 0 ? N_FAILED : r == 2 ? N_INSURED : N_DREW); }

static struct state *state_of(const struct ctx *c)
{
    struct state *s;
    u32 i, v = 0;
    if (!c->probe) return 0;
    if (__atomic_load_n(&c->ram[R_STATE], __ATOMIC_ACQUIRE)) return state_now(c);
    /* the first task to claim the word makes the state; another one meanwhile records nothing this time */
    if (!__atomic_compare_exchange_n(&c->ram[R_STATE], &v, CLAIMED, 0, __ATOMIC_ACQ_REL, __ATOMIC_ACQUIRE)) return state_now(c);
    s = (struct state *)c->alloc(sizeof *s);
    if (!s) return 0;       /* the claim stays: nothing is recorded until the next power-on, and no request on every draw */
    zero_words((u32 *)s, (u32)sizeof *s / 4);
    s->version = VERSION;
    s->header_bytes = (u32)((u8 *)&s->t[0] - (u8 *)s);
    s->trec_bytes = sizeof(struct trec);
    s->touch_slots = TOUCH_SLOTS;
    s->qrec_bytes = sizeof(struct qrec);
    s->q_slots = Q_SLOTS;
    s->thumb_plane = PLANE;
    s->alloc_bytes = sizeof *s;
    s->mark_us = MARK_US;
    s->ram = (u32)c->ram;
    s->key_slots = KEY_SLOTS;
    s->krec_bytes = sizeof(struct krec);
    s->movie_slots = MOVIE_SLOTS;
    s->mrec_bytes = sizeof(struct mrec);
    s->frame_slots = FRAME_SLOTS;
    s->frec_bytes = sizeof(struct frec);
    s->diag_addr = (u32)c->blit_diag;
    s->diag_bytes = c->blit_diag ? c->blit_diag_bytes : 0;
    s->diag_max = DIAG_MAX;
    for (i = 0; i < 7; i++) {
        s->box[i][0] = c->box[i][0]; s->box[i][1] = c->box[i][1]; s->box[i][2] = c->box[i][2]; s->box[i][3] = c->box[i][3];
    }
    {
        void *t = timer_of(c);
        s->first_tick = t ? c->tick(t) : 0;
    }
    s->first_time = pack_time(c);
    s->magic = MAGIC;
    __atomic_store_n(&c->ram[R_STATE], (u32)s, __ATOMIC_RELEASE);
    return s;
}

static u32 since(const struct ctx *c, u32 start)
{
    void *t = timer_of(c);
    return t ? c->elapsed(t, start, c->tick(t), 0) : 0;
}

static u32 inside(const s32 *b, s32 x, s32 y) { return x >= b[0] && y >= b[1] && x < b[2] && y < b[3]; }

/* ---------------------------------------------------------------- what is open, the camera's state */

static const struct r2 *data_of(const struct ctx *c)
{
    const struct r2 *d = (const struct r2 *)c->r2;
    return d && d->magic == R2_MAGIC && d->bytes >= R2_BYTES ? d : 0;
}
static u8 *view_of(u8 *ctrl, u32 k) { return rdp(ctrl, 0x15c + 4 * k); }
static u32 shown(const u8 *v) { return v && v[0x9e]; }
static u32 icon_of(const u8 *v) { return *(const u16 *)(v + 0xea); }
static const u16 *text_of(const u8 *v) { return v ? (const u16 *)rdp(v, 0xf0) : 0; }
static u32 recording(const struct ctx *c, u8 *ctrl)
{
    u8 *v = view_of(ctrl, 16);
    u32 vt;
    if (!v) return 0;
    vt = rd32(v, 0);
    return vt == c->vt_rec || vt == c->vt_rec_off;
}
/* while recording, the ADJ lever opens the movie grid; only the exposure compensation (its cell and its
 * panel, which step with the dial's events: the camera takes them or not) is not gated by the recording; the rest is grey */
static u32 rec_gate(u32 open) { return open == OPEN_EV ? 0u : G_RECORDING; }
static u32 rec_open(u32 open) { return open == OPEN_GRID || open == OPEN_EV; }
/* recording now, by the controller the last call from the UI task gave */
static u32 rec_now(const struct ctx *c)
{
    u8 *ctrl = (u8 *)c->ram[R_CTRL];
    return ctrl && recording(c, ctrl);
}
/* the shooting screen (as tools/shift/shift.c tells it) */
static u32 in_lv(const struct ctx *c)
{
    u32 id = *(const volatile u32 *)c->screen_id;
    return id == 0x08000000u || id == 0x08000002u || id == 0x08000003u;
}
#define OK_MODE 1u
#define OK_OPEN 2u
/* the right side shows (apple-live.ts live_root_draw): the root shown, the camera's DISP mode 0 or 1 (2 and 3 hide its own
   exposure row) */
static u32 right_shown(const u8 *ctrl, u8 *root) { return shown(root) && ctrl[0x2d5] <= 1; }
/* open and drawn: what this module's touches and keys go by */
static u32 open_drawn(const struct ctx *c) { return c->ram[R_OPEN] && (c->ram[R_OK] & OK_OPEN) ? c->ram[R_OPEN] : 0; }
#define ANIM_PAGE 0xffu             /* R_ANIM: the page (its OPEN_*) */
#define ANIM_CLOSE 0x100u           /* .. shrinking back into the box it grew from (closed: R_OPEN is none already) */
#define ANIM_KEPT 0x200u            /* .. what is under the page copied (once per animation, its first frame) */
static void set_open(const struct ctx *c, u32 open, u32 focus)
{
    if (c->ram[R_OPEN] == open && c->ram[R_FOCUS] == focus) return;
    /* a page that was drawn and closes shrinks back into the box it grew
       from, drawn as it was, over what is under it now (never while recording, nor without the copy's block) */
    if (open == OPEN_NONE && c->ram[R_OPEN] != OPEN_NONE && (c->ram[R_OK] & OK_OPEN) && c->ram[R_ABUF] > 1 && !rec_now(c)
        && (c->ram[R_FROM] || c->ram[R_FROM + 1])) {
        void *t = timer_of(c);
        if (t) { c->ram[R_ANIM] = (c->ram[R_OPEN] & ANIM_PAGE) | ANIM_CLOSE; c->ram[R_ANIM_T] = c->tick(t); }
    }
    if (c->ram[R_OPEN] != open) c->ram[R_OK] &= ~OK_OPEN, c->ram[R_DRAG] = 0, c->ram[R_DRAG_OFF] = 0;    /* not drawn yet */
    c->ram[R_OPEN] = open;
    c->ram[R_FOCUS] = focus;
    c->ram[R_GEN]++;
}
/* the exposure program (settings + 0xC3C) -> the value is set by hand (0x532589D4's table: 1 Tv, 2 Av, 4..7 and 9 / 10 M-like) */
static u32 tv_manual(u32 p) { return p == 1 || p == 4 || p == 5 || p == 7 || p == 9 || p == 10; }
static u32 av_manual(u32 p) { return p == 2 || p == 4 || p == 6 || p == 7 || p == 9 || p == 10; }
static u32 iso_table(u32 p) { return p <= 2 || p == 4; }

struct info { u8 *app, *settings; u32 movie, sm, ssm, mode, rs, lens, acc, rec; };

/* every test of the native lambdas, read once (all are getters) */
static u32 gates_of(const struct ctx *c, u8 *ctrl, struct info *n)
{
    u8 *app = c->app(), *shoot = c->shooting(app), *ready = c->capture_ready(app), *image = c->capture_image(app);
    u8 *settings = c->settings(app), *ss = c->shoot_settings(), *sset = ss ? rdp(ss, 4) : 0;
    u32 g = 0, i;
    for (i = 0; i < 5; i++) if (c->busy[i](shoot)) g |= G_BUSY0 << i;
    if (c->ready_busy(ready)) g |= G_READY;
    if (c->image_busy(image)) g |= G_IMAGE;
    n->acc = c->accepts(c->queue(app), 0x2000000);
    if (!n->acc) g |= G_ACCEPT;
    if (c->ready_busy2(ready)) g |= G_READY2;
    n->mode = c->mode(settings);
    if (n->mode == 0xa) g |= G_MODE_A;
    if (n->mode == 9) g |= G_MODE_9;
    if (c->shoot_busy2(shoot)) g |= G_SHOOT2;
    n->rs = c->ready_state(ready);
    if (n->rs == 2) g |= G_READY_STATE2;
    n->lens = sset ? c->lens(sset) : 0xffffffffu;
    if (n->lens == 2 || !sset) g |= G_LENS2;
    n->movie = c->is_movie() != 0;
    n->sm = c->still_movie(settings);
    n->ssm = sset ? c->ss_movie(sset) != 0 : n->movie;
    if (n->movie || n->sm || n->ssm) g |= G_MOVIE;
    if (n->sm != n->movie || n->ssm != n->movie) g |= G_MOVIE_DISAGREE;
    n->rec = ctrl ? recording(c, ctrl) : 0;
    if (n->rec) g |= G_RECORDING;
    if (!c->hn_set || !c->hn_switch) g |= G_NO_NIGHT;
    n->app = app;
    n->settings = settings;
    return g;
}

/* ---------------------------------------------------------------- numbers and strings (UTF-16, 0-terminated) */

/* round(v * 6) of an IEEE single (its bits): sixths of a stop, integers only */
static s32 sixths(u32 bits)
{
    u32 e = bits >> 23 & 0xff, t, sh;
    s32 r;
    if (!e || e == 0xff) return 0;
    t = ((bits & 0x7fffff) | 0x800000) * 6u;
    if (e >= 150) { sh = e - 150; r = sh > 4 ? 0x3fffffff : (s32)(t << sh); }
    else { sh = 150 - e; r = sh > 27 ? 0 : (s32)((t + (1u << (sh - 1))) >> sh); }
    return bits >> 31 ? -r : r;
}
static u32 udiv(u32 a, u32 b, u32 *rem)
{
    u32 q = 0, bit = 1;
    if (!b) { if (rem) *rem = a; return 0; }
    while (b < a && !(b & 0x80000000u)) b <<= 1, bit <<= 1;
    while (bit) { if (a >= b) a -= b, q |= bit; b >>= 1; bit >>= 1; }
    if (rem) *rem = a;
    return q;
}
static s32 mod6(s32 v) { s32 m = v % 6; return m < 0 ? m + 6 : m; }
/* the nearest multiple of step (> 0) */
static s32 snap(s32 v, s32 step)
{
    u32 a = (u32)(v < 0 ? -v : v), q = udiv(a + (u32)step / 2, (u32)step, 0);
    s32 r = (s32)(q * (u32)step);
    return v < 0 ? -r : r;
}
static u16 *put_uint(u16 *o, u32 v)
{
    u16 tmp[10];
    u32 n = 0, r;
    do { v = udiv(v, 10, &r); tmp[n++] = (u16)('0' + r); } while (v && n < 10);
    while (n) *o++ = tmp[--n];
    return o;
}
static u32 parse_uint(const u16 *s, u32 *v)
{
    u32 n = 0, x = 0;
    while (s[n] >= '0' && s[n] <= '9' && n < 9) x = x * 10 + (s[n] - '0'), n++;
    *v = x;
    return n;
}
/* exposure compensation in sixths -> "+0.3", "0.0", "-0.7" (a true minus) */
static void ev_text(u16 *o, s32 v6)
{
    u32 a = (u32)(v6 < 0 ? -v6 : v6), r, w = udiv(a, 6, &r);
    if (v6 > 0) *o++ = '+';
    if (v6 < 0) *o++ = 0x2212;
    o = put_uint(o, w);
    *o++ = '.';
    *o++ = (u16)('0' + (r * 10 + 3) / 6);   /* sixths to tenths: 0 2 3 5 7 8 */
    *o = 0;
}
/* The camera's shutter speed text (view 50: "1/250", "0.5\"", "2\"", "1'30\"") as the left column writes it ("/250" after a
   superscript 1, "/4k", "/1.3k" from 1/1000 on; "0.5s", "2s", "90s") or the panel (with the superscript 1 as U+00B9, the whole
   denominator). -> 1 when it starts with the superscript 1 (column: drawn as an image). At most `max` units. */
static u32 tv_text(u16 *o, const u16 *s, u32 panel, u32 max)
{
    u16 *e = o + max - 1;
    u32 v, n, m;
    if (s[0] == '1' && s[1] == '/' && (n = parse_uint(s + 2, &v)) > 0 && !s[2 + n]) {
        if (panel) *o++ = 0xb9;
        *o++ = '/';
        if (!panel && v >= 1000) {
            u32 r, w = udiv(v, 1000, &r), t = udiv(r + 50, 100, 0);
            if (t >= 10) w++, t = 0;
            o = put_uint(o, w);
            if (t) *o++ = '.', *o++ = (u16)('0' + t);
            *o++ = 'k';
        } else o = put_uint(o, v);
        *o = 0;
        return !panel;
    }
    n = parse_uint(s, &v);
    if (n && s[n] == '\'') {
        u32 sec;
        m = parse_uint(s + n + 1, &sec);
        if (m && s[n + 1 + m] == '"' && !s[n + 2 + m]) {
            o = put_uint(o, v * 60 + sec);
            *o++ = 's';
            *o = 0;
            return 0;
        }
    }
    for (; *s && o < e; s++) *o++ = *s == '"' ? 's' : *s;
    *o = 0;
    return 0;
}
/* The camera's aperture text (view 52: "F2.8", "F11") -> "2.8" (column) or "ƒ2.8" (panel) */
static void av_text(u16 *o, const u16 *s, u32 panel, u32 max)
{
    u16 *e = o + max - 1;
    if (*s == 'F') s++;
    if (panel) *o++ = 0x192;
    for (; *s && o < e; s++) *o++ = *s;
    *o = 0;
}
static u32 hash_text(u32 h, const u16 *s)
{
    u32 n = 0;
    if (!s) return h * 33u + 1u;
    while (*s && n++ < 24) h = h * 33u + *s++;
    return h * 33u;
}

/* ---------------------------------------------------------------- drawing */

/* -> 1 when apple_blend / apple_write drew (they return 0 when they did not: a fault, nothing inside the clip) */
static u32 image(const struct ctx *c, u8 *s, const struct img *m, s32 x, s32 y, u32 disabled)
{
    u32 id = disabled && m->did ? m->did : m->id, r;
    struct state *st;
    if (!id) return 0;
    if (m->write) r = c->write(s, x, y, id, 0, 256, 0);
    else r = c->blend(s, x, y, id, 0, disabled ? m->dop : m->op, 0);
    r = note(c, r) ? 1u : 0u;
    if ((st = state_now(c)) != 0) { if (r) st->blend_ok++; else st->blend_fail++; }
    return r;
}
static u32 image_at(const struct ctx *c, u8 *s, const struct img *m) { return image(c, s, m, m->x, m->y, 0); }
/* an image's answer when only apple_blend's count (the grid's gate) */
static u32 blended(const struct img *m, u32 r) { return m->write ? 0u : r; }
/* an image drawn whole (opacity 256) whose blend answered 0: once more by apple_write, the camera's own bitmap request (the
   route the camera's texts and the right side proved on the camera; the pixels whose alpha is not 0 replace the screen's, so
   an edge is not as smooth). -> drawn */
static u32 image_or_write(const struct ctx *c, u8 *s, const struct img *m)
{
    struct state *st;
    u32 r = image_at(c, s, m);
    if (r || m->write || !m->id) return r;
    r = note(c, c->write(s, m->x, m->y, m->id, 0, 256, 0)) ? 1u : 0u;
    if ((st = state_now(c)) != 0) { if (r) st->blend_ok++; else st->blend_fail++; }
    return r;
}

static const struct hglyph *glyph_of(const struct r2 *d, const struct hfont *f, u32 cp)
{
    const struct hglyph *g = (const struct hglyph *)((const u8 *)d + f->glyphs);
    u32 i;
    for (i = 0; i < f->n; i++) if (g[i].cp == cp) return &g[i];
    return 0;
}
/* a horizontal atlas text centred at x, its baseline at `base` */
static void htext(const struct ctx *c, const struct r2 *d, u8 *s, const struct hfont *f, const u16 *str, s32 x, s32 base, u32 op)
{
    const struct hglyph *g;
    const u16 *p;
    s32 w = 0, clip[4];
    for (p = str; *p; p++) if ((g = glyph_of(d, f, *p))) w += g->adv;
    x -= w >> 1;
    for (p = str; *p; p++) {
        if (!(g = glyph_of(d, f, *p))) continue;
        if (g->w) {
            clip[0] = x + g->ox; clip[1] = base - (s32)f->top; clip[2] = g->w; clip[3] = (s32)f->height;
            note(c, c->blend(s, x + g->ox - g->x, base - (s32)f->top, f->atlas, clip, op, 0));
        }
        x += g->adv;
    }
}

struct fake_view { u8 pad[0xf0]; const u16 *s; };          /* apple-text.ts reads a view only at + 0xF0 */

/* the mode button's letter: 0 P, 1 Av, 2 Tv, 3 M, 4 Sn, 5..7 U1..U3, 8 B, 9 T; -1 none (the button is not drawn) */
static s32 mode_letter(u8 *ctrl, u32 program)
{
    u8 *v = view_of(ctrl, 27);
    u32 id;
    if (!shown(v)) return -1;
    if (program == 9) return 8;
    if (program == 10) return 9;
    id = icon_of(v);
    if (id == 680 || id == 343 || id == 651) return 0;
    if (id == 677 || id == 341) return 1;
    if (id == 681 || id == 344) return 2;
    if (id == 678 || id == 342) return 3;
    if (id == 39) return 4;
    if (id >= 682 && id <= 684) return 5 + (s32)(id - 682);
    return -1;
}

/* ---------------------------------------------------------------- movie items, focus frames */

/* the ISO reading. View 55's digits (at most 6; -> their count), set automatically (the camera's ISO auto, in the
   programs with that switch) */
static u32 iso_digits(const struct ctx *c, u16 *o)
{
    u8 *ctrl = (u8 *)c->ram[R_CTRL];
    const u16 *t = ctrl ? text_of(view_of(ctrl, 55)) : 0;
    u32 i = 0, k;
    if (t) for (k = 0; k < 16 && t[k] && i < 6; k++) if (t[k] >= '0' && t[k] <= '9') o[i++] = t[k];
    o[i] = 0;
    return i;
}
static u32 iso_auto(const struct ctx *c, u8 *settings) { return iso_table(c->program(settings)) && c->get[7](settings); }

/* a movie item of the left column: 0 not drawn; sound 1 (Auto); resolution / frame rate 1 + the frame rate | 4K << 4 */
static u32 movie_item(const struct ctx *c, u32 num)
{
    u8 *settings = c->settings(c->app());
    u32 fps;
    if (!settings) return 0;
    if (num == V_SOUND) return settings[M_SOUND] == SOUND_AUTO ? 1u : 0u;
    if (num == V_ISO) { u16 b[8]; if (c->is_movie()) return 0; return iso_auto(c, settings) ? 1u : iso_digits(c, b) ? 2u : 0u; }
    if (num != V_RES) return 0;
    fps = settings[M_FPS];
    if (fps > 2) return 0;
    /* 60p is FHD whatever the latch says (the camera's own code records it so; movie4k.ts) */
#ifdef MOVIE_3K
    if (c->latch && (*c->latch & 1) && (*c->latch & L_3K) && fps) return 1u + fps + 0x20u;
#endif
    return 1u + fps + ((c->latch && (*c->latch & 1) && fps) ? 0x10u : 0u);
}
static void draw_movie_item(const struct ctx *c, const struct r2 *d, u8 *s, u32 num, s32 cy)
{
    u32 m = movie_item(c, num);
    const struct img *v, *l;
    if (!m) return;
    part(c, P_MOVIE);
    if (num == V_SOUND) image(c, s, &d->snd, d->col_x + d->snd.x, cy + d->snd.y, 0);
    else {
        v = &d->res[m >> 4 & 1];
#ifdef MOVIE_3K
        if (m & 0x20u) v = &d->res3k;
#endif
        l = &d->fps[(m & 15) - 1];
        image(c, s, v, d->col_x + v->x, cy + v->y, 0);
        image(c, s, l, d->col_x + l->x, cy + l->y, 0);
    }
    part(c, P_COLUMN);
}
/* the probe, on the movie page: the movie bytes whenever they (or what is drawn of them) change */
static void record_movie(const struct ctx *c)
{
    u8 *settings = c->settings(c->app());
    struct state *s;
    struct mrec *r;
    u32 h = 0x811c9dc5u, i, sound, res, lat, mov;
    if (!c->probe || !settings || !c->is_movie()) return;     /* the movie page only (where the items show) */
    sound = movie_item(c, V_SOUND);
    res = movie_item(c, V_RES);
    lat = c->latch ? *c->latch : 0xffu;
    mov = 1;
    for (i = 0; i < 16; i++) h = (h ^ settings[0x770 + i]) * 0x01000193u;
    h = (h ^ (lat | mov << 8 | sound << 9 | res << 16)) * 0x01000193u;
    if (!h) h = 1;
    if (h == c->ram[R_MOVIE]) return;
    if (!(s = state_of(c))) return;
    c->ram[R_MOVIE] = h;
    r = &s->m[s->movies++ & (MOVIE_SLOTS - 1)];
    r->seq = next_seq(c);
    r->t_us = since(c, s->first_tick);
    for (i = 0; i < 16; i++) r->raw[i] = settings[0x770 + i];
    r->latch = (u8)lat; r->is_movie = (u8)mov; r->sound = (u8)sound; r->res = (u8)res;
    r->time = pack_time(c);
}

static s32 clamp_s(s32 v, s32 lo, s32 hi) { return v < lo ? lo : v > hi ? hi : v; }
/* -> apple_fill's answer: 0 when it drew nothing because something is wrong (a frame whose fill fails is the camera's
   own drawing again), 1 drawn or nothing to draw */
static u32 fill(const struct ctx *c, u8 *s, const s32 *r, const s32 *clip, u32 rgba)
{
    u32 ok = note(c, c->fill(s, r, clip, rgba) ? 1u : 0u);
    struct state *st = state_now(c);
    if (st) { if (ok) st->fill_ok++; else st->fill_fail++; }
    return ok;
}
static u32 box(const struct ctx *c, u8 *s, s32 x, s32 y, s32 w, s32 h, const s32 *clip, u32 rgba)
{
    s32 r[4];
    if (w <= 0 || h <= 0) return 1;
    r[0] = x; r[1] = y; r[2] = w; r[3] = h;
    return fill(c, s, r, clip, rgba);
}
static u32 isqrt(u32 v)
{
    u32 r = 0, b = 1u << 30;
    while (b > v) b >>= 2;
    while (b) {
        if (v >= r + b) { v -= r + b; r = (r >> 1) + b; } else r >>= 1;
        b >>= 2;
    }
    return r;
}
/* the iPhone's focus square: the outline, and a tick inward at the middle of each side (2 .. 10 px: 1/16 of the side, from 16 px) */
static u32 square_ticks(const struct ctx *c, u8 *s, s32 x, s32 y, s32 w, s32 h, const s32 *clip, u32 rgba)
{
    s32 m = w < h ? w : h, t;
    u32 ok = 1;
    ok &= box(c, s, x, y, w, 1, clip, rgba);
    ok &= box(c, s, x, y + h - 1, w, 1, clip, rgba);
    ok &= box(c, s, x, y + 1, 1, h - 2, clip, rgba);
    ok &= box(c, s, x + w - 1, y + 1, 1, h - 2, clip, rgba);
    if (m < 16) return ok;
    t = clamp_s((m * 5 + 40) / 80, 2, 10);
    ok &= box(c, s, x + w / 2, y + 1, 1, t, clip, rgba);
    ok &= box(c, s, x + w / 2, y + h - 1 - t, 1, t, clip, rgba);
    ok &= box(c, s, x + 1, y + h / 2, t, 1, clip, rgba);
    ok &= box(c, s, x + w - 1 - t, y + h / 2, t, 1, clip, rgba);
    return ok;
}
/* a rounded square, 1 px: corner radius r = side / 10 (2 .. 8); row k of a corner starts round(r - S) in from the side,
   S = sqrt(r^2 - (r - k - 1/2)^2): with v = 4 r^2 - (2 r - 2 k - 1)^2 = 4 S^2, isqrt(256 v) = floor(32 S), so
   (32 r - isqrt(256 v) + 16) / 32 = round(r - S) (to 1/32 px: exact for every r 2 .. 8, k < r) */
static u32 rounded(const struct ctx *c, u8 *s, s32 x, s32 y, s32 w, s32 h, const s32 *clip, u32 rgba)
{
    s32 m = w < h ? w : h, r = clamp_s(m / 10, 2, 8), ins[8], k;
    u32 ok = 1;
    for (k = 0; k < r; k++) {
        s32 q = 2 * r - 2 * k - 1;
        u32 v = (u32)(4 * r * r - q * q);
        ins[k] = (32 * r - (s32)isqrt(256u * v) + 16) / 32;
    }
    ok &= box(c, s, x + ins[0], y, w - 2 * ins[0], 1, clip, rgba);
    ok &= box(c, s, x + ins[0], y + h - 1, w - 2 * ins[0], 1, clip, rgba);
    ok &= box(c, s, x, y + r, 1, h - 2 * r, clip, rgba);
    ok &= box(c, s, x + w - 1, y + r, 1, h - 2 * r, clip, rgba);
    for (k = 1; k < r; k++) {
        s32 n = ins[k - 1] - ins[k];
        if (n < 1) n = 1;
        ok &= box(c, s, x + ins[k], y + k, n, 1, clip, rgba);
        ok &= box(c, s, x + w - ins[k] - n, y + k, n, 1, clip, rgba);
        ok &= box(c, s, x + ins[k], y + h - 1 - k, n, 1, clip, rgba);
        ok &= box(c, s, x + w - ins[k] - n, y + h - 1 - k, n, 1, clip, rgba);
    }
    return ok;
}
/* which 11: a FrameView (+ 0x30 its rectangle on the surface, + 0x64 its clip, + 0x9E shown, + 0xEA style, + 0xEE colour
   index, + 0xF5 fill) */
static u32 draw_frame(const struct ctx *c, u8 *v, u8 *s)
{
    const s32 *rc = (const s32 *)(v + 0x30), *clip = (const s32 *)(v + 0x64);
    u32 style = v[0xea], idx = v[0xee], rgba;
    if (!c->fill || !c->palette || !v[0x9e] || v[0xf5] || style > 5 || rc[2] < 4 || rc[3] < 4) return 0;
    rgba = idx == 26 || idx == 27 ? YELLOW : c->palette(idx);
    part(c, P_FRAME);
    /* 0 when a fill failed (apple_fill has no fallback of its own): the camera draws its own frame then */
    if (style >= 1 && style <= 3) return square_ticks(c, s, rc[0], rc[1], rc[2], rc[3], clip, rgba);
    return rounded(c, s, rc[0], rc[1], rc[2], rc[3], clip, rgba);
}
/* which 12: the tracking target (IconView, + 0xEA its icon): 161 locked (green) yellow, 585 white, 586 lost (red 255, 51, 51);
   a rounded square the size of the view, centred */
static u32 draw_target(const struct ctx *c, u8 *v, u8 *s)
{
    const s32 *rc = (const s32 *)(v + 0x30), *clip = (const s32 *)(v + 0x64);
    u32 id = *(const u16 *)(v + 0xea), rgba;
    s32 m;
    if (!c->fill || !v[0x9e]) return 0;
    if (id == 161) rgba = YELLOW;
    else if (id == 585) rgba = 0xffffffffu;
    else if (id == 586) rgba = 0xff3333ffu;
    else return 0;
    m = rc[2] < rc[3] ? rc[2] : rc[3];
    if (m < 4) return 0;
    part(c, P_TARGET);
    return rounded(c, s, rc[0] + ((rc[2] - m) >> 1), rc[1] + ((rc[3] - m) >> 1), m, m, clip, rgba);    /* 0: the camera's own icon */
}

/* the left column's readings: aperture and shutter speed at the slots the layout gave them */
static void draw_column(const struct ctx *c, const struct r2 *d, u8 *ctrl, u8 *s, u32 program)
{
    u32 n = c->ram[COL], i;
    struct fake_view fv;
    u16 buf[24];
    if (n > COL_MAX) n = COL_MAX;
    part(c, P_COLUMN);
    for (i = 0; i < n; i++) {
        u32 e = c->ram[COL + 1 + i], num = e & 0xff, manual, sup;
        s32 base = (s32)(((e >> 8 & 0xfff) + (e >> 20)) >> 1) + d->value_dy, w, x;
        const struct img *icon;
        const u16 *t;
        if (num == V_SOUND || num == V_RES) { draw_movie_item(c, d, s, num, (s32)(((e >> 8 & 0xfff) + (e >> 20)) >> 1)); continue; }
        if (num == V_ISO) {     /* the ISO value (yellow: set by hand) or AUTO, the word ISO under it */
            u32 m = movie_item(c, V_ISO);
            if (!m) continue;
            manual = m == 2;
            if (manual) iso_digits(c, buf); else buf[0] = 'A', buf[1] = 'U', buf[2] = 'T', buf[3] = 'O', buf[4] = 0;
            fv.s = buf;
            w = c->tmeasure(&fv, manual ? d->style_y : d->style_w, 0);
            if (w < 0) continue;
            icon = &d->iso_icon[manual];
            image(c, s, icon, d->col_x + icon->x, base + icon->y, 0);
            note(c, c->tdraw(s, &fv, d->col_x - (w >> 1), base - d->text_top, manual ? d->style_y : d->style_w, 0, 0, 0));
            continue;
        }
        if (num != V_APERTURE && num != V_SHUTTER) continue;
        t = text_of(view_of(ctrl, num == V_APERTURE ? 52 : 50));
        if (!t || !t[0]) continue;
        if (num == V_APERTURE) { manual = av_manual(program); av_text(buf, t, 0, 24); sup = 0; icon = &d->iris[manual]; }
        else { manual = tv_manual(program); sup = tv_text(buf, t, 0, 24); icon = &d->dial[manual]; }
        fv.s = buf;
        w = c->tmeasure(&fv, manual ? d->style_y : d->style_w, 0);
        if (w < 0) continue;                    /* a value the font cannot write: nothing of the item (not its icon alone) */
        image(c, s, icon, d->col_x + icon->x, base + icon->y, 0);
        if (sup) w += d->sup1_adv;
        x = d->col_x - (w >> 1);
        if (sup) {
            if (image(c, s, &d->sup1[manual], x + d->sup1[manual].x, base + d->sup1[manual].y, 0)) x += d->sup1_adv;
            else {
                /* the small 1 drew nothing: the whole value as text instead */
                u32 k;
                for (k = 23; k > 0; k--) buf[k] = buf[k - 1];
                buf[0] = '1'; buf[23] = 0;
                w = c->tmeasure(&fv, manual ? d->style_y : d->style_w, 0);
                x = d->col_x - ((w < 0 ? 0 : w) >> 1);
            }
        }
        note(c, c->tdraw(s, &fv, x, base - d->text_top, manual ? d->style_y : d->style_w, 0, 0, 0));
    }
}

/* what the panel shows: its value in sixths, the step, the range (lo > hi: none), set by hand */
struct reading { s32 v6, step, lo, hi; u32 manual; };

/* ISO. The camera's value is a float (settings' common + 0xC44); the panel's are the data's, a third of a stop apart
   (v6 = 2 x the index: the ruler's sixths) */
static u32 f2u(u32 bits)            /* a positive float's integer part; 0 for anything else */
{
    u32 e = bits >> 23 & 0xff, m = (bits & 0x7fffff) | 0x800000;
    if (bits >> 31 || e < 127 || e > 157) return 0;
    return e >= 150 ? m << (e - 150) : m >> (150 - e);
}
static u32 u2f(u32 v)               /* v < 2^24, exactly: its float's bits */
{
    u32 e = 150;
    if (!v) return 0;
    while (!(v & 0x800000)) v <<= 1, e--;
    return e << 23 | (v & 0x7fffff);
}
static u32 iso_count(const struct r2 *d) { return d->iso_n > 36 ? 36 : d->iso_n; }
static u32 iso_now(const struct ctx *c, u8 *settings)
{
    u32 v = c->iso_get ? f2u(c->fcall(c->iso_get, (u32)settings)) : 0, i;
    u16 b[8];
    if (v && v <= 1000000) return v;
    if (!iso_digits(c, b)) return 0;
    for (v = 0, i = 0; b[i]; i++) v = v * 10 + (b[i] - '0');
    return v;
}
static s32 iso_index(const struct r2 *d, u32 v)     /* the nearest of the data's values */
{
    u32 n = iso_count(d), i;
    if (!n) return 0;
    for (i = 0; i + 1 < n && d->iso[i + 1] <= v; i++) ;
    if (i + 1 < n && v > d->iso[i] && (v - d->iso[i]) * 2 > d->iso[i + 1] - d->iso[i]) i++;
    return (s32)i;
}
static void iso_to(const struct ctx *c, const struct r2 *d, u8 *settings, s32 i)
{
    u32 n = iso_count(d);
    if (!n || !c->fset || !c->iso_set) return;
    if (i < 0) i = 0;
    if (i >= (s32)n) i = (s32)n - 1;
    c->fset(c->iso_set, (u32)settings, u2f(d->iso[i]));
}

static void reading_of(const struct ctx *c, u8 *ctrl, u8 *settings, u32 open, struct reading *r)
{
    u8 *rec = rdp(ctrl, 0x4ec), *ss = c->shoot_settings(), *sset = ss ? rdp(ss, 4) : 0;
    u32 program = c->program(settings), k = open - OPEN_SHUTTER;
    if (open == OPEN_ISO) {
        const struct r2 *d = data_of(c);
        u32 n = d ? iso_count(d) : 0;
        r->manual = !iso_auto(c, settings);
        r->v6 = n ? 2 * iso_index(d, iso_now(c, settings)) : 0;
        r->step = 2; r->lo = 0; r->hi = n ? 2 * (s32)(n - 1) : -1;
        return;
    }
    r->manual = open == OPEN_EV ? 1 : open == OPEN_SHUTTER ? tv_manual(program) : av_manual(program);
    if (open == OPEN_EV) r->v6 = sixths(rd32(settings, c->off_ev));
    else r->v6 = rec ? sixths(rd32(rec, open == OPEN_SHUTTER ? 0x508 : 0x50c)) : 0;
    r->step = sixths(rd32(settings, c->off_step));
    if (r->step <= 0 || r->step > 12) r->step = 2;
    r->lo = 1; r->hi = 0;
    if (sset && k < 3) {
        s32 a = sixths(c->fcall(c->range[2 * k], (u32)sset)), b = sixths(c->fcall(c->range[2 * k + 1], (u32)sset));
        r->lo = a < b ? a : b; r->hi = a < b ? b : a;
        /* a range that does not hold the value (another unit, or nothing yet) is not used */
        if (r->v6 < r->lo - r->step || r->v6 > r->hi + r->step) r->lo = 1, r->hi = 0;
    }
    if (!r->manual) r->v6 = snap(r->v6, r->step);
}

static const u16 *str_at(const struct r2 *d, u32 off) { return (const u16 *)((const u8 *)d + off); }
static u32 is_ruler(u32 open) { return (open >= OPEN_SHUTTER && open <= OPEN_EV) || open == OPEN_ISO; }
static u32 is_strip(u32 open) { return open == OPEN_FOCUS || open == OPEN_FLASH || open == OPEN_QUAL || open == OPEN_MSR; }
/* a strip page's index: focus 0, flash 1, quality 2, movie SR 3 */
static u32 strip_w(u32 open) { return open == OPEN_QUAL ? 2u : open == OPEN_MSR ? 3u : open == OPEN_FLASH ? 1u : 0u; }
static const struct strip *strip_of(const struct r2 *d, u32 w) { return w >= 2 ? &d->mstrip[w & 1] : &d->strip[w]; }
/* the grid of the mode: the movie's own (8 cells) or the stills' (12) */
static const struct gcell *grid_cells(const struct ctx *c, const struct r2 *d, u32 *n)
{
    if (c->is_movie()) { *n = 8; return d->mcell; }
    *n = 12;
    return d->cell;
}
/* the quality: the frame rate + 4 with 4K, + 8 with 3K (as movie4k.ts's Resolution list's current: only at 30p / 24p); 0xff unknown */
static u32 quality_of(const u8 *settings)
{
    u32 r = settings[M_FPS];
    if (r > 2) return 0xffu;
#ifdef MOVIE_3K
    if ((settings[M_BITS] & M_3K) && r) return r | 8u;
#endif
    return r | ((settings[M_BITS] & M_4K) && r ? 4u : 0u);
}
static u32 msr_of(const struct ctx *c)
{
    u32 k;
    if (!c->sr_cur) return 0xffu;
    for (k = 0; k < 3; k++) if (c->sr_cur(0, k)) return k;
    return 0xffu;
}
/* a movie grid cell the build cannot set: drawn as gated */
static u32 cell_absent(const struct ctx *c, u32 kind)
{
    return (kind == C_QUALITY && !c->frame_set) || (kind == C_MSR && (!c->sr_set || !c->sr_cur)) ||
           (kind == C_HDF && !c->is_hdf() && !c->is_nd());     /* the Monochrome: neither filter */
}

static s32 settle_off(const struct ctx *c, u32 kind);
static u32 draw_panel(const struct ctx *c, const struct r2 *d, u8 *ctrl, u8 *s, u8 *settings, u32 open)
{
    struct reading r;
    u16 buf[24];
    const u16 *t;
    s32 k, rect[4], v0, off = 0, lim;
    u32 ok;
    reading_of(c, ctrl, settings, open, &r);
    v0 = r.v6;
    /* dragged, the ruler follows the finger: the value the steps sent make, moved by what is left */
    if ((c->ram[R_DRAG] & 0xf) == DRAG_RULER && (c->ram[R_DRAG] & DRAG_MOVED)) {
        v0 = (s32)c->ram[R_DRAG_V] + (s32)c->ram[R_DRAG_N] * (open == OPEN_SHUTTER ? -r.step : r.step);
        off = (s32)c->ram[R_DRAG_OFF];
    } else off = settle_off(c, DRAG_RULER);
    part(c, P_PANEL);
    note(c, c->panel(s, d->pb[0], d->pb[1], d->desc_b, 0));
    ok = image_at(c, s, &d->btn_a);
    ok |= image_at(c, s, r.manual ? &d->a_manual : &d->a_auto);
    ok |= image_at(c, s, &d->btn_x);
    ok |= image_at(c, s, &d->xmark);
    if (open == OPEN_ISO) note(c, c->vdraw(s, str_at(d, d->iso_title), d->s_title_x, d->s_title_y, d->s_tstyle, 1, d->pb, 256));
    else ok |= image_at(c, s, &d->title[open - OPEN_SHUTTER]);
    buf[0] = 0;
    if (open == OPEN_ISO) { if (r.manual && iso_count(d)) *put_uint(buf, d->iso[clamp_s(v0 >> 1, 0, (s32)iso_count(d) - 1)]) = 0; }
    else if (open == OPEN_EV) ev_text(buf, r.v6);
    else if ((t = text_of(view_of(ctrl, open == OPEN_SHUTTER ? 50 : 52))) && t[0]) {
        if (open == OPEN_SHUTTER) tv_text(buf, t, 1, 24); else av_text(buf, t, 1, 24);
    }
    if (buf[0]) note(c, c->vdraw(s, buf, d->val_x, d->val_y, d->vstyle, 0, d->pb, r.manual ? 256 : d->auto_op));
    else if (!r.manual && d->auto_str)    /* set automatically and no value to show: AUTO (white), on the value's baseline and centre */
        note(c, c->vdraw(s, (const u16 *)((const u8 *)d + d->auto_str), d->val_x, d->val_y, d->wstyle, 0, d->pb, 256));
    /* the ruler: one tick a step, six each way; up is slower / a smaller opening / more exposure (a higher ISO). Dragged, the
       ticks move with the finger: those beyond six steps' half a step out are not drawn, the outermost fade */
    lim = 6 * d->tick_pitch + (d->tick_pitch >> 1);
    for (k = -7; k <= 7; k++) {
        s32 v = open == OPEN_SHUTTER ? v0 + k * r.step : v0 - k * r.step, dy = k * d->tick_pitch + off;
        u32 major, out;
        if (!k && off > -2 && off < 2) continue;        /* under the pointer */
        if (dy < -lim || dy > lim) continue;
        if (r.lo <= r.hi && (v < r.lo || v > r.hi)) continue;
        major = mod6(v) == 0;       /* ISO: v = 2 x a third's index, whole stops at sixths 0 mod 6 too */
        out = dy <= -(lim - d->tick_pitch) || dy >= lim - d->tick_pitch;
        rect[0] = d->tick_x0; rect[1] = d->tick_row0 + dy; rect[2] = d->tick_x1 - d->tick_x0; rect[3] = 1;
        fill(c, s, rect, 0, major ? (out ? d->c_major_out : d->c_major) : (out ? d->c_minor_out : d->c_minor));
    }
    rect[0] = d->ptr_x0; rect[1] = d->ptr_y0; rect[2] = d->ptr_x1 - d->ptr_x0; rect[3] = d->ptr_y1 - d->ptr_y0;
    fill(c, s, rect, 0, d->c_pointer);
    return ok;      /* its images (what apple_panel / apple_fill answer is only recorded) */
}

/* ---------------------------------------------------------------- the focus and flash pages (strips) */

/* the items offered (positions -> item indexes, from the bottom up); -> their count */
static u32 strip_offer(const struct ctx *c, const struct r2 *d, u32 w, u8 *settings, u8 *pos)
{
    const struct strip *st = strip_of(d, w);
    u32 n = st->n > STRIP_MAX ? STRIP_MAX : st->n, i, j, k = 0, known = 0, ok = 0, lb = 0, le = 0;
    for (i = 0; i < n; i++) if (st->it[i].value < 32) known |= 1u << st->it[i].value;
    if (w == 0 && c->focus_list) {      /* the camera's list of the focus modes offered now (a vector of bytes) */
        u8 *list = c->focus_list(c->app());
        if (list && ram_ok((u32)list, 0x2c)) {
            u32 b = rd32(list, 0x24), e = rd32(list, 0x28);
            if (b && e > b && e - b <= 64 && b >= LO && e <= HI) {
                const u8 *q = (const u8 *)b;
                ok = 1; lb = b; le = e;
                for (i = 0; i < e - b; i++) if (q[i] >= 32 || !(known >> q[i] & 1)) { ok = 0; break; }
            }
        }
    }
    if (ok) {                           /* the camera's order: its first item at the bottom */
        const u8 *q = (const u8 *)lb;
        for (i = 0; i < le - lb && k < STRIP_MAX; i++)
            for (j = 0; j < n; j++) if (st->it[j].value == q[i]) { pos[k++] = (u8)j; break; }
        return k;
    }
    for (i = 0; i < n; i++) {
        u32 v = st->it[i].value;
        if (w == 1 && v == 2 && !(c->slow_ok && c->slow_ok(2, c->program(settings)))) continue;
        if (w == 2 && v >= 4 && !c->res_set) continue;     /* 4K: only with movie4k.ts's list */
        pos[k++] = (u8)i;
    }
    return k;
}
static u32 strip_value(const struct ctx *c, u32 w, u8 *settings)
{
    test1 f = w == 0 ? c->focus_get : c->flash_get;
    if (w == 2) return quality_of(settings);
    if (w == 3) return msr_of(c);
    return f ? f(settings) : 0xffffffffu;
}
/* the value in use's position; -1 none */
static s32 strip_at(const struct ctx *c, const struct r2 *d, u32 w, u8 *settings, const u8 *pos, u32 n)
{
    u32 v = strip_value(c, w, settings), k;
    for (k = 0; k < n; k++) if (strip_of(d, w)->it[pos[k]].value == v) return (s32)k;
    return -1;
}
/* a 4K <-> FHD change from the grid. The live view takes its read-out and buffers from the 4K bit only when it starts
   (movie4k.ts's latch), and neither the Resolution set nor the frame rate's (which only asks the drive mode again) restarts it,
   so FHD 30p / 24p after 4K were read out as 4K. Restarted here as leaving the movie menu does; among the FHD rates, or 4K to 4K,
   nothing. Only while the live view runs (state 2) with no request in flight or queued. */
static void lv_restart_for(const struct ctx *c, u32 uhd)
{
    u8 *sm;
    u32 f1[4], f2[4], i;
#ifdef MOVIE_3K                         /* uhd: 0 FHD, 4 4K, 8 3K; the live view's is what the latch says */
    if (!c->latch || !c->lv_stop || !c->lv_start || (!(*c->latch & 1u) ? 0u : (*c->latch & L_3K) ? 8u : 4u) == uhd) return;
#else
    if (!c->latch || !c->lv_stop || !c->lv_start || ((*c->latch & 1u) != 0) == (uhd != 0)) return;
#endif
    sm = c->shooting(c->app());
    if (!sm || !ram_ok((u32)sm, 0x10) || sm[8] != 2 || sm[9] || sm[0xa]) return;
    for (i = 0; i < 4; i++) { f1[i] = 0; f2[i] = 0; }
    c->lv_stop(sm, f1);
    c->lv_start(sm, f2);
}
static void strip_set(const struct ctx *c, const struct r2 *d, u32 w, u8 *settings, const u8 *pos, u32 n, s32 k)
{
    void (*f)(u8 *, u32) = w == 0 ? c->focus_set : c->flash_set;
    u32 v;
    if (w >= 2 ? (w == 2 ? !c->frame_set : !c->sr_set) : !f) return;
    if (k < 0 || k >= (s32)n) return;
    {   /* every path (a drag's lift, the up / down keys) asks the gates again at the set: never while busy or
           recording (the frame rate, Movie SR and 4K setters most of all) */
        u8 *ctrl = (u8 *)c->ram[R_CTRL];
        struct info gi;
        if (!ctrl || (gates_of(c, ctrl, &gi) & (COMMON | G_RECORDING))) return;
    }
    v = strip_of(d, w)->it[pos[k]].value;
    c->ram[R_SSEL] = (u32)k;
    if (strip_value(c, w, settings) == v) { c->ram[R_GEN]++; return; }
    if (w == 3) c->sr_set(0, v);
    else if (w == 2) {      /* as the movie menu: 4K after a frame rate that has it, FHD before the frame rate (movie4k.ts) */
        u32 r = v & 3;
#ifdef MOVIE_3K                         /* the Resolution list's rows with 3K: FHD, 3K, 4K */
        if (v & 12) { if (settings[M_FPS] != r) c->frame_set(settings, r); if (c->res_set) c->res_set(0, v & 8 ? 1 : 2); }
#else
        if (v & 4) { if (settings[M_FPS] != r) c->frame_set(settings, r); if (c->res_set) c->res_set(0, 1); }
#endif
        else { if (c->res_set) c->res_set(0, 0); if (settings[M_FPS] != r) c->frame_set(settings, r); }
#ifdef MOVIE_3K
        lv_restart_for(c, v & 12);
#else
        lv_restart_for(c, v & 4);
#endif
    } else f(settings, v);
    c->ram[R_GEN]++;
}
/* the ruler or the strip easing to rest after its lift (or a tap that moved the selection): what it is drawn moved by
   now (cubic ease out); 0 once over, which ends it */
static s32 settle_off(const struct ctx *c, u32 kind)
{
    void *t;
    u32 w = c->ram[R_DRAG], e, g, r;
    if (!(w & DRAG_SETTLE) || (w & 0xf) || (w >> 8 & 0xf) != kind) return 0;
    if (!(t = timer_of(c))) { c->ram[R_DRAG] = 0; c->ram[R_DRAG_OFF] = 0; return 0; }
    e = c->elapsed(t, c->ram[R_DRAG_Y], c->tick(t), 0);
    if (e >= SETTLE_US) { c->ram[R_DRAG] = 0; c->ram[R_DRAG_OFF] = 0; return 0; }
    g = 256 - udiv(e << 8, SETTLE_US, &r);
    return (s32)c->ram[R_DRAG_OFF] * (s32)(g * g * g >> 16) >> 8;
}
static void settle_start(const struct ctx *c, u32 kind, s32 off)
{
    void *t = timer_of(c);
    if (!t || !off) return;
    c->ram[R_DRAG] = DRAG_SETTLE | kind << 8;
    c->ram[R_DRAG_OFF] = (u32)off;
    c->ram[R_DRAG_Y] = c->tick(t);
}
/* the selection drawn: dragged, the press's and the rows passed; else the value in use's (none: the last one set) */
static s32 strip_shown(const struct ctx *c, const struct r2 *d, u32 w, u8 *settings, const u8 *pos, u32 n, s32 *off)
{
    s32 k;
    *off = 0;
    if ((c->ram[R_DRAG] & 0xf) == DRAG_STRIP && (c->ram[R_DRAG] & DRAG_MOVED)) {
        *off = (s32)c->ram[R_DRAG_OFF];
        return clamp_s((s32)c->ram[R_DRAG_V] + (s32)c->ram[R_DRAG_N], 0, (s32)n - 1);
    }
    k = strip_at(c, d, w, settings, pos, n);
    if (k < 0 && c->ram[R_SSEL] < n) k = (s32)c->ram[R_SSEL];
    *off = settle_off(c, DRAG_STRIP);
    return k;
}
static u32 image_clip(const struct ctx *c, u8 *s, const struct img *m, s32 x, s32 y, const s32 *clip, u32 op)
{
    u32 r;
    struct state *st;
    if (!m->id) return 1;
    r = note(c, c->blend(s, x, y, m->id, clip, op, 0)) ? 1u : 0u;
    if ((st = state_now(c)) != 0) { if (r) st->blend_ok++; else st->blend_fail++; }
    return r;
}
static u32 draw_strip(const struct ctx *c, const struct r2 *d, u8 *s, u8 *settings, u32 open)
{
    u32 w = strip_w(open), n, ok;
    const struct strip *st = strip_of(d, w);
    u8 pos[STRIP_MAX];
    s32 sel, off, k;
    n = strip_offer(c, d, w, settings, pos);
    sel = strip_shown(c, d, w, settings, pos, n, &off);
    part(c, P_PANEL);
    note(c, c->panel(s, d->pb[0], d->pb[1], d->desc_b, 0));
    ok = image_at(c, s, &d->btn_x);
    ok |= image_at(c, s, &d->xmark);
    if (st->title) note(c, c->vdraw(s, str_at(d, st->title), d->s_title_x, d->s_title_y, d->s_tstyle, 1, d->pb, 256));
    if (sel >= 0 && sel < (s32)n && st->it[pos[sel]].name)
        note(c, c->vdraw(s, str_at(d, st->it[pos[sel]].name), d->s_name_x, d->s_name_y, d->s_wstyle, 1, d->pb, 256));
    /* five rows a pitch apart, the selection in the middle one, later items above; dragged, all move with the finger (a row
       more each way comes into the clip) */
    for (k = -3; k <= 3; k++) {
        s32 p = (sel < 0 ? 0 : sel) - k, y = d->s_mid + k * d->s_pitch + off;
        const struct sitem *it;
        u32 on, op;
        if (p < 0 || p >= (s32)n) continue;
        if (y + (d->s_pitch >> 1) < d->s_rows[1] || y - (d->s_pitch >> 1) >= d->s_rows[1] + d->s_rows[3]) continue;
        it = &st->it[pos[p]];
        on = p == sel && off > -(d->s_pitch >> 2) && off < (d->s_pitch >> 2);
        op = on ? 256 : d->s_dim_op;
        ok |= image_clip(c, s, &it->im[0], d->s_icon_x + it->im[0].x, y + it->im[0].y, d->s_rows, it->im[0].op * op >> 8);
        image_clip(c, s, &it->im[1], d->s_icon_x + it->im[1].x, y + it->im[1].y, d->s_rows, it->im[1].op * op >> 8);
        if (on) image_clip(c, s, &d->dot, d->s_radio_x + d->dot.x, y + d->dot.y, d->s_rows, 256);
        else image_clip(c, s, &d->radio, d->s_radio_x + d->radio.x, y + d->radio.y, d->s_rows, d->radio.op);
    }
    return ok;
}

/* a cell's state key, and its text when the state draws one (dyn) */
static u32 cell_key(const struct ctx *c, u8 *ctrl, const struct info *n, u32 kind, u16 *dyn)
{
    u8 *v;
    u32 x;
    dyn[0] = 0;
    switch (kind) {
    case C_ASPECT: return c->get[0](n->settings);
    case C_STYLES: v = view_of(ctrl, 9); return shown(v) ? icon_of(v) : 387;
    case C_FORMAT: return c->get[1](n->settings);
    case C_REMAIN: {    /* the camera's counter (view 16: the shots left; the movie page's time left), only shown here.
                           1: digits only, 2: with other characters (a time), 0: none (nothing drawn in the cell).
                           The text as the views' own draws take it (+ 0xED set, + 0xF0 the string), its first 32 units. The
                           camera's times are written 12'34" or 1:23'45" (the firmware's formats) or with colons: a minute
                           mark is drawn as a colon, the second mark not at all, so 12'34" is not read as the count 1234 */
        u32 i = 0, other = 0, k;
        const u16 *t;
        v = view_of(ctrl, 16);
        t = shown(v) && v[0xed] ? text_of(v) : 0;
        if (t) for (k = 0; k < 32 && t[k] && i < 11; k++) {
            u32 ch = t[k];
            if (ch >= '0' && ch <= '9') dyn[i++] = (u16)ch;
            else if (ch == ':' || ch == '\'' || ch == 0x2032 || ch == 0x2019) dyn[i++] = ':', other = 1;
            else if (ch == '.') dyn[i++] = '.', other = 1;
            else if (ch == '"' || ch == 0x2033 || ch == 0x201d) other = 1;
        }
        if (i > (other ? 8u : 5u)) i = 0;       /* more than the cell's circle holds (99999; 00:12:34): nothing, not a part of it */
        dyn[i] = 0;
        return i ? 1 + other : 0;
    }
    case C_HDF:     /* HDF 0 On, 1 Off; ND C_ND + (0 Auto, 1 On, 2 Off); the Monochrome: no state (nothing drawn) */
        if (c->is_hdf()) return c->get[n->movie ? 5 : 4](n->settings);
        return c->is_nd() ? C_ND + c->nd_get[n->movie ? 1 : 0](n->settings) : 0xffu;
    case C_EV: {
        s32 v6 = sixths(rd32(n->settings, c->off_ev));
        if (!v6) return 0;
        ev_text(dyn, v6);
        return 1;
    }
    case C_NIGHT: return c->hn_switch ? *(const volatile u8 *)c->hn_switch & 1 : 0;
    case C_AWB:
        x = c->wb_value(c->wb_model(n->app));
        if (x == 16) {
            u32 k = *(const u16 *)(n->settings + (n->movie ? 0x4f8 : 0x136));
            if (k >= 2500 && k <= 10000) *put_uint(dyn, k) = 0;
        }
        return x;
    case C_FLASH: v = view_of(ctrl, 11); return shown(v) ? icon_of(v) : 0;
    case C_TIMER: return c->get[6](n->settings);
    case C_ISO: {
        u32 p = c->program(n->settings), i = 0;
        const u16 *t;
        if (iso_table(p) && c->get[7](n->settings)) return 0;
        t = text_of(view_of(ctrl, 55));
        if (t) for (; *t && i < 7; t++) if (*t >= '0' && *t <= '9') dyn[i++] = *t;
        dyn[i] = 0;
        return i ? 1 : 0;
    }
    case C_QUALITY: return quality_of(n->settings);
    case C_MSR: return msr_of(c);
    default: v = view_of(ctrl, 6); return shown(v) ? icon_of(v) : 0;   /* C_FOCUS */
    }
}
static const struct gstate *state_of_cell(const struct r2 *d, const struct gcell *k, u32 key)
{
    const struct gstate *st = (const struct gstate *)((const u8 *)d + k->states), *any = 0;
    u32 i;
    for (i = 0; i < k->n; i++) {
        if (st[i].any) { if (!any) any = &st[i]; }
        else if (st[i].key == key) return &st[i];
    }
    return any;
}

static u32 draw_grid(const struct ctx *c, const struct r2 *d, u8 *ctrl, u8 *s, const struct info *n, u32 g)
{
    const struct hfont *fonts = (const struct hfont *)((const u8 *)d + d->fonts);
    u32 i, j, focus = c->ram[R_FOCUS], ok, cells;
    const struct gcell *cell = grid_cells(c, d, &cells);
    u16 dyn[16];
    part(c, P_GRID);
    note(c, c->panel(s, d->pg[0], d->pg[1], d->desc_ac, 0));
    /* the grid is open only when an image drawn by apple_blend drew: an image the data draws with apple_write (the
       camera's own bitmap request: the +) shows also when no blend does, and the + alone is not the grid */
    ok = blended(&d->handle, image_at(c, s, &d->handle));
    for (i = 0; i < cells; i++) {
        const struct gcell *k = &cell[i];
        const struct gstate *st;
        u32 dis = (g & k->gates) != 0 || cell_absent(c, k->kind) || ((g & G_RECORDING) && k->kind != C_EV && k->kind != C_REMAIN);
        const struct img *base = i == focus ? &d->base_f : &d->base_n, *lab = &k->label;
        ok |= blended(base, image(c, s, base, k->cx + base->x, k->cy + base->y, 0));
        st = state_of_cell(d, k, cell_key(c, ctrl, n, k->kind, dyn));
        for (j = 0; st && j < st->n && j < 3; j++) {
            const struct part *p = &st->p[j];
            if (p->kind == 1) image(c, s, &p->im, k->cx + p->im.x, k->cy + p->im.y, dis);
            else if (p->kind == 2 && p->font < 6 && p->dfont < 6) {
                const u16 *t = p->str ? (const u16 *)((const u8 *)d + p->str) : dyn;
                if (t[0]) htext(c, d, s, &fonts[dis ? p->dfont : p->font], t, k->cx + p->tx, k->cy + p->ty, dis ? p->im.dop : p->im.op);
            }
        }
        if (k->kind == C_HDF && !c->is_hdf()) lab = c->is_nd() ? &d->nd_label : 0;
        if (lab) ok |= blended(lab, image(c, s, lab, k->cx + lab->x, k->cy + lab->y, dis));
    }
    /* no + button: the ADJ lever opens and closes the grid (key_used) */
    return ok;      /* its blended images */
}

/* ---------------------------------------------------------------- the per-loop update: redraw when what is shown changed */

/* ---------------------------------------------------------------- the filter Customize page */

/* The Styles page's Customize button (apple-panels.ts) sets R_PEND and closes the camera's page; the next per-loop update in
 * the live view opens this page over it: panel b with the look's name, a column of round buttons (one per parameter of the
 * look, as the camera's Image Control page lists them; the first at the bottom), the selected one light with a small meter
 * beside it. A tap selects; a tap on a selected choice steps it; a press on the selected button dragged shows the value view
 * (the parameter's name, its value large, a long scale: yellow now, white the value at open) and sets the value as it goes;
 * a drag elsewhere scrolls the column. Every change is the camera's at once (its setters, as its own page's left / right):
 * X, OK, MENU or a tap outside close and keep; the A button (the circular arrow) puts every parameter back to its neutral. */
static s32 rdiv(s32 a, s32 b);
static u32 is_dial(u32 id);
struct cinfo {
    u8 *model;
    u32 mode, set, look, n, hal;
    u8 ck[CUST_MAX];                /* the column, from the bottom: CK_* or CK_DIV */
    u8 v[24];                       /* the values by CK_* */
};
static const struct cust *cust_of(const struct ctx *c)
{
    const struct cust *u = (const struct cust *)c->cust;
    return u && u->magic == CUST_MAGIC ? u : 0;
}
static const u16 *cstr(const struct cust *u, u32 off) { return (const u16 *)((const u8 *)u + off); }
static u32 hal_bits(const struct cust *u)
{
    u32 s = u->hal_cur ? u->hal_cur() : 0;
    return u->hdec[s < 12 ? s : 0];
}
static u32 cust_get(const struct cust *u, const struct cinfo *ci, u32 k)
{
    u32 v;
    if (k == CK_HAL) { v = hal_bits(u); return v & 1 ? (v >> 1 & 3) + 1 : 0; }
    if (k == CK_HALCOL) return hal_bits(u) >> 3 & 1;
    v = u->get[k] ? u->get[k](ci->model, ci->mode, ci->set, ci->look) & 0xff : u->neutral[k];
    return v < u->lo[k] ? u->lo[k] : v > u->hi[k] ? u->hi[k] : v;
}
static void cust_add(struct cinfo *ci, u32 k) { if (ci->n < CUST_MAX) ci->ck[ci->n++] = (u8)k; }
/* the look, its parameters as the camera lists them (stills / movie), their values; -> 0 when anything is not as expected */
static u32 cust_read(const struct ctx *c, const struct cust *u, struct cinfo *ci)
{
    u8 *app = c->app(), *ss;
    const u8 *e, *list;
    u32 dk, i, cnt;
    ci->n = 0;
    if (!app || !u->model_of || !u->set_of || !u->look_of || !u->rows) return 0;
    ci->model = u->model_of(app);
    if (!ci->model || !ram_ok((u32)ci->model, 0x30)) return 0;
    ci->mode = ci->model[0x1f];
    if (ci->mode > 1) return 0;
    ci->set = u->set_of(ci->model);
    ss = c->shoot_settings();
    if (!ss || !ram_ok((u32)ss, 8) || !rdp(ss, 4)) return 0;
    ci->look = u->look_of(rdp(ss, 4));
    if (ci->set > 3 || ci->look >= 64) return 0;
    dk = u->dk[ci->look];
    if (ci->look >= 33 && ci->look <= 35 && u->settings) {   /* a custom set: its base look's */
        u32 b = u->settings[(ci->mode ? 0x515u : 0x153u) + ci->look - 32];
        dk = b < 64 ? u->dk[b] : 0xffu;
    }
    if (dk > 21) return 0;
    e = u->rows + 8 * (22 * ci->set + dk);
    list = (const u8 *)rd32(e, 0);
    cnt = *(const u16 *)(e + 4);
    if ((u32)list < LO || (u32)list >= HI || cnt > 32) return 0;
    ci->hal = u->hal_styles && u->hal_styles[ci->look] && u->put[8];
    for (i = 0; i < cnt; i++) {
        u32 av = list[2 * i], k = list[2 * i + 1];
        if (ci->mode == 0 ? av == 1 : av == 0) continue;       /* 0 stills, 1 movie, 2 both */
        if (k >= 19 || k == 11 || k == 17) continue;            /* the custom set's base look, HDR's: the camera's page */
        if (k == 8 && ci->hal) {                                /* halation: the photos' */
            if (ci->mode == 0) { cust_add(ci, CK_HAL); cust_add(ci, CK_HALCOL); }
            continue;
        }
        if (k == CK_GRAIN) {
            cust_add(ci, CK_DIV); cust_add(ci, CK_GRAIN);
            if (ci->mode == 0) { cust_add(ci, CK_GSIZE); cust_add(ci, CK_GSTR); }
            continue;
        }
        cust_add(ci, k);
    }
    for (i = 0; i < ci->n; i++) if (ci->ck[i] != CK_DIV) ci->v[ci->ck[i]] = (u8)cust_get(u, ci, ci->ck[i]);
    return ci->n != 0;
}
static u32 cust_dim(const struct cinfo *ci, u32 k)
{
    if (k == CK_GSIZE || k == CK_GSTR) return ci->v[CK_GRAIN] == 0;
    if (k == CK_HALCOL) return ci->v[CK_HAL] == 0;
    return 0;
}
static void cust_put(const struct ctx *c, const struct cust *u, struct cinfo *ci, u32 k, u32 v)
{
    if (k >= CK_N || v < u->lo[k] || v > u->hi[k]) return;
    if (k == CK_HAL || k == CK_HALCOL) {
        u32 b = hal_bits(u);
        if (k == CK_HAL) b = v ? (b & 8u) | 1u | (v - 1) << 1 : b & ~1u;
        else b = (b & ~8u) | v << 3;
        u->put[8](ci->model, u->henc[b & 15]);
    } else if (u->put[k]) u->put[k](ci->model, v);
    ci->v[k] = (u8)cust_get(u, ci, k);
    c->ram[R_GEN]++;
}
/* the column's centres (y), from the bottom */
static void cust_ys(const struct cust *u, const struct cinfo *ci, s32 scroll, s32 *ys)
{
    s32 y = u->first + scroll;
    u32 i;
    for (i = 0; i < ci->n; i++) {
        if (ci->ck[i] == CK_DIV) { ys[i] = y + u->div_off; y -= u->div_gap; }
        else { ys[i] = y; y -= u->pitch; }
    }
}
static s32 cust_scroll_max(const struct cust *u, const struct cinfo *ci)
{
    s32 ys[CUST_MAX];
    if (!ci->n) return 0;
    cust_ys(u, ci, 0, ys);
    return ys[ci->n - 1] < u->top_y ? u->top_y - ys[ci->n - 1] : 0;
}
static s32 cust_index(const struct cinfo *ci, u32 k)
{
    u32 i;
    for (i = 0; i < ci->n; i++) if (ci->ck[i] == k) return (s32)i;
    return -1;
}
/* keep the selection in the column's span */
static void cust_show(const struct ctx *c, const struct cust *u, const struct cinfo *ci)
{
    s32 ys[CUST_MAX], i = cust_index(ci, c->ram[R_CSEL]), s = (s32)c->ram[R_CSCR], m = cust_scroll_max(u, ci);
    if (i < 0) return;
    cust_ys(u, ci, 0, ys);
    if (ys[i] + s < u->top_y) s = u->top_y - ys[i];
    if (ys[i] + s > u->first) s = u->first - ys[i];
    c->ram[R_CSCR] = (u32)clamp_s(s, 0, m);
}
/* a value's words (u16, ended): a slider's +n / -n / 0 (the vertical value font), a choice's word */
static const u16 *cust_text(const struct cust *u, u32 k, u32 v, u16 *buf, u32 *word)
{
    *word = 0;
    if (u->labels[k]) {
        const u32 *l = (const u32 *)((const u8 *)u + u->labels[k]);
        *word = 1;
        return (const u16 *)((const u8 *)u + l[v - u->lo[k]]);
    }
    if (v > u->neutral[k]) buf[0] = '+', *put_uint(buf + 1, v - u->neutral[k]) = 0;
    else if (v < u->neutral[k]) buf[0] = 0x2212, *put_uint(buf + 1, u->neutral[k] - v) = 0;
    else buf[0] = '0', buf[1] = 0;
    return buf;
}
static u32 cimg_at(const struct ctx *c, u8 *s, const struct cimg *m, s32 x, s32 y, const s32 *clip, u32 op)
{
    u32 r;
    struct state *st;
    if (!m->id) return 1;
    r = note(c, c->blend(s, x + m->dx, y + m->dy, m->id, clip, op, 0)) ? 1u : 0u;
    if ((st = state_now(c)) != 0) { if (r) st->blend_ok++; else st->blend_fail++; }
    return r;
}
/* the value view's scale: (n - 1) x sub steps over scale_h about scale_c, the lowest value at the bottom */
static s32 cust_scale_y(const struct cust *u, u32 n, u32 sub, u32 t)
{
    s32 m = (s32)((n - 1) * sub);
    return u->scale_c + rdiv((m - 2 * (s32)t) * u->scale_h, 2 * m);
}
static u32 draw_cust(const struct ctx *c, const struct r2 *d, u8 *s)
{
    const struct cust *u = cust_of(c);
    struct cinfo ci;
    s32 ys[CUST_MAX], cx, cy;
    u32 i, ok, sel = c->ram[R_CSEL];
    u16 buf[12];
    if (!u || !cust_read(c, u, &ci)) return 0;
    part(c, P_PANEL);
    note(c, c->panel(s, d->pb[0], d->pb[1], d->desc_b, 0));
    ok = image_at(c, s, &d->btn_a);
    cx = (d->hit_a[0] + d->hit_a[2]) >> 1; cy = (d->hit_a[1] + d->hit_a[3]) >> 1;
    cimg_at(c, s, &u->reset, cx, cy, d->pb, 256);
    ok |= image_at(c, s, &d->btn_x);
    image_at(c, s, &d->xmark);
    if ((c->ram[R_DRAG] & 0xf) == DRAG_CVAL && (c->ram[R_DRAG] & DRAG_MOVED) && sel < CK_N) {
        /* the value view */
        u32 v = c->ram[R_DRAG_N], n = (u32)u->hi[sel] - u->lo[sel] + 1, sub = u->slider[sel] ? 4u : 1u, t, word, o;
        const u16 *txt;
        if (u->lname[sel]) note(c, c->vdraw(s, cstr(u, u->lname[sel]), d->s_title_x, d->s_title_y, d->s_tstyle, 1, d->pb, 256));
        txt = cust_text(u, sel, v, buf, &word);
        note(c, c->vdraw(s, txt, d->val_x, d->val_y, word ? d->wstyle : d->vstyle, 0, d->pb, 256));
        if (n > 1) {
            for (t = 0; t <= (n - 1) * sub; t++) {
                udiv(t, sub, &o);
                cimg_at(c, s, &u->tick[o ? 3 : 2], u->mx, cust_scale_y(u, n, sub, t), d->pb, 256);
            }
            o = ((const u8 *)&c->ram[R_CORIG])[sel];
            if (o >= u->lo[sel] && o <= u->hi[sel]) cimg_at(c, s, &u->tick[4], u->mx, cust_scale_y(u, n, sub, (o - u->lo[sel]) * sub), d->pb, 256);
            cimg_at(c, s, &u->tick[5], u->mx, cust_scale_y(u, n, sub, (v - u->lo[sel]) * sub), d->pb, 256);
        }
        return ok;
    }
    {   /* an added look's Chinese name carries its style + 1 in the top byte (apple-cust.ts), drawn as it is */
        u32 t = u->look_title[ci.look], zs = t >> 24;
        if (t) note(c, c->vdraw(s, cstr(u, t & 0xffffffu), d->s_title_x, d->s_title_y, zs ? zs - 1 : d->s_tstyle, zs ? 0 : 1, d->pb, 256));
    }
    cust_ys(u, &ci, (s32)c->ram[R_CSCR], ys);
    for (i = 0; i < ci.n; i++) {
        u32 k = ci.ck[i], on, dim, v, op, n, j;
        s32 y = ys[i];
        if (y < u->top || y > u->bot) continue;
        if (k == CK_DIV) { cimg_at(c, s, &u->tick[6], u->bx, y, u->clip, 256); continue; }
        on = k == sel; dim = cust_dim(&ci, k); v = ci.v[k];
        op = dim ? 90u : 256u;
        ok |= cimg_at(c, s, &u->disc[on], u->bx, y, u->clip, on ? 256 : op);
        if (!on && u->slider[k] && v != u->neutral[k]) {
            s32 dv = (s32)v - (s32)u->neutral[k];
            u32 a = dv > 0 ? (u32)dv - 1 : 3u + (u32)-dv;
            if (a < 8) cimg_at(c, s, &u->arc[a], u->bx, y, u->clip, op);
        }
        cimg_at(c, s, &u->ic[k][on], u->bx, y, u->clip, on ? 256 : op);
        cimg_at(c, s, &u->nm[k], u->lx, y, u->clip, on ? 256 : dim ? 70u : 200u);
        if (!on) continue;
        /* the small meter: a tick a step, the steps to the value yellow (a slider: from its neutral) */
        n = (u32)u->hi[k] - u->lo[k] + 1;
        for (j = 0; j < n; j++) {
            u32 vv = u->lo[k] + j, lit, sp = n > 5 ? 5u : 8u;
            s32 yy = y + rdiv(((s32)n - 1 - 2 * (s32)j) * (s32)sp, 2);
            if (!u->slider[k]) lit = vv <= v;
            else if (v == u->neutral[k]) lit = vv == v;
            else lit = v > u->neutral[k] ? vv >= u->neutral[k] && vv <= v : vv >= v && vv <= u->neutral[k];
            cimg_at(c, s, &u->tick[lit ? 0 : 1], u->mx, yy, u->clip, 256);
        }
    }
    return ok;
}
static u32 cust_hash(const struct ctx *c, u32 h)
{
    const struct cust *u = cust_of(c);
    struct cinfo ci;
    u32 i;
    if (!u || !cust_read(c, u, &ci)) return h * 33u + 0xdeadu;
    h = h * 33u + ci.look; h = h * 33u + ci.set; h = h * 33u + ci.mode; h = h * 33u + ci.n;
    for (i = 0; i < ci.n; i++) { h = h * 33u + ci.ck[i]; if (ci.ck[i] != CK_DIV) h = h * 33u + ci.v[ci.ck[i]]; }
    h = h * 33u + c->ram[R_CSEL]; h = h * 33u + c->ram[R_CSCR];
    return h;
}
/* the first parameter that takes a selection, from index i in direction dir (+1 up, -1 down); -1 none */
static s32 cust_next(const struct cinfo *ci, s32 i, s32 dir)
{
    for (; i >= 0 && i < (s32)ci->n; i += dir) if (ci->ck[i] != CK_DIV && !cust_dim(ci, ci->ck[i])) return i;
    return -1;
}
/* the per-loop update: open the page Customize asked for, once the live view shows (given up after 600 updates) */
static void cust_pending(const struct ctx *c, u8 *ctrl)
{
    const struct cust *u = cust_of(c);
    struct cinfo ci;
    u32 want, i;
    s32 k;
    if (!c->ram[R_PEND]) return;
    if (!u) { c->ram[R_PEND] = 0; return; }
    if (c->ram[R_OPEN] != OPEN_NONE || !in_lv(c) || !shown(view_of(ctrl, 0)) || recording(c, ctrl)) {
        if (++c->ram[R_PEND_T] > 600) c->ram[R_PEND] = 0, c->ram[R_PEND_T] = 0;
        return;
    }
    c->ram[R_PEND] = 0; c->ram[R_PEND_T] = 0;
    {   /* the model's mode as the live view's (the camera's page sets it when it opens) */
        u8 *m = u->model_of && c->app() ? u->model_of(c->app()) : 0;
        want = c->is_movie() ? 1u : 0u;
        if (m && ram_ok((u32)m, 0x30) && m[0x1f] != want && u->set_mode) u->set_mode(m, want);
    }
    if (!cust_read(c, u, &ci)) return;
    zero_words(&c->ram[R_CORIG], 6);
    for (i = 0; i < ci.n; i++) if (ci.ck[i] != CK_DIV) ((u8 *)&c->ram[R_CORIG])[ci.ck[i]] = ci.v[ci.ck[i]];
    k = cust_next(&ci, 0, 1);
    if (k < 0) return;
    c->ram[R_CSEL] = ci.ck[k];
    c->ram[R_CSCR] = 0;
    set_open(c, OPEN_CUST, NO_FOCUS);
}

/* a press on the page's column: on the selected parameter (not dimmed) its value view's drag, else a scroll / a tap */
static u32 cust_press(const struct ctx *c, s32 y, u32 g)
{
    const struct cust *u = cust_of(c);
    struct cinfo ci;
    s32 ys[CUST_MAX], best = -1, bd = 0x7fffffff;
    u32 i, sel = c->ram[R_CSEL];
    if (!u || !cust_read(c, u, &ci)) return ACT_NONE;
    cust_ys(u, &ci, (s32)c->ram[R_CSCR], ys);
    for (i = 0; i < ci.n; i++) {
        s32 dd = ys[i] - y;
        if (ci.ck[i] == CK_DIV || ys[i] < u->top || ys[i] > u->bot) continue;
        if (dd < 0) dd = -dd;
        if (dd < bd) bd = dd, best = (s32)i;
    }
    c->ram[R_DRAG_Y] = c->ram[R_DRAG_LAST] = (u32)y; c->ram[R_DRAG_OFF] = 0;
    if (best >= 0 && bd <= u->pitch >> 1 && ci.ck[best] == sel && !cust_dim(&ci, sel)) {
        if (g & (COMMON | G_RECORDING)) return ACT_SET | ACT_GATED;
        c->ram[R_DRAG] = DRAG_CVAL; c->ram[R_DRAG_V] = ci.v[sel]; c->ram[R_DRAG_N] = ci.v[sel];
        return ACT_NONE;
    }
    c->ram[R_DRAG] = DRAG_CSCROLL; c->ram[R_DRAG_V] = c->ram[R_CSCR];
    c->ram[R_DRAG_N] = best >= 0 && bd <= u->pitch >> 1 ? ci.ck[best] : 0xffu;
    return ACT_NONE;
}
/* its moves and lift: the value follows the finger in whole steps (a slider's steps small, a choice's large), set as it
   goes; a tap on the selected choice steps it (round); the column scrolls; a tap on another parameter selects it */
static u32 cust_drag(const struct ctx *c, u8 *ctrl, u32 kind, u32 dr, s32 dy, u32 end)
{
    const struct cust *u = cust_of(c);
    struct cinfo ci;
    struct info n;
    u32 action = ACT_NONE, sel = c->ram[R_CSEL];
    if (!u || !cust_read(c, u, &ci)) return ACT_NONE;
    if (kind == DRAG_CVAL && sel < CK_N) {
        s32 cnt = (s32)u->hi[sel] - u->lo[sel] + 1, step = cnt > 1 ? (s32)udiv((u32)u->scale_h, (u32)(cnt - 1), 0) : 64, want, V = (s32)c->ram[R_DRAG_V];
        u32 gated = (gates_of(c, ctrl, &n) & (COMMON | G_RECORDING)) != 0;
        if (step > 64) step = 64;
        if (step < 8) step = 8;
        if (dr & DRAG_MOVED) {
            want = clamp_s(V + rdiv(-dy, step), u->lo[sel], u->hi[sel]);
            if ((u32)want != c->ram[R_DRAG_N] && !gated) { cust_put(c, u, &ci, sel, (u32)want); action = ACT_SET; }
            if (!gated) c->ram[R_DRAG_N] = ci.v[sel];
        } else if (end && !u->slider[sel] && !gated) {
            u32 v = ci.v[sel] >= u->hi[sel] ? u->lo[sel] : ci.v[sel] + 1u;
            cust_put(c, u, &ci, sel, v);
            action = ACT_SET;
        }
    } else if (kind == DRAG_CSCROLL) {
        if (dr & DRAG_MOVED) c->ram[R_CSCR] = (u32)clamp_s((s32)c->ram[R_DRAG_V] + dy, 0, cust_scroll_max(u, &ci));
        else if (end && c->ram[R_DRAG_N] < CK_N && !cust_dim(&ci, c->ram[R_DRAG_N])) { c->ram[R_CSEL] = c->ram[R_DRAG_N]; action = ACT_SET; }
    }
    return action;
}
/* the A button: every parameter of the look back to its neutral (halation off, as one setting) */
static u32 cust_reset(const struct ctx *c)
{
    const struct cust *u = cust_of(c);
    struct cinfo ci;
    u32 i, hal = 0;
    if (!u || !cust_read(c, u, &ci)) return 0;
    for (i = 0; i < ci.n; i++) {
        u32 k = ci.ck[i];
        if (k == CK_DIV || ci.v[k] == u->neutral[k]) continue;
        if (k == CK_HAL || k == CK_HALCOL) { hal = 1; continue; }
        cust_put(c, u, &ci, k, u->neutral[k]);
    }
    if (hal && u->put[8]) { u->put[8](ci.model, u->henc[0]); c->ram[R_GEN]++; }
    return 1;
}
/* the page's keys: up / down the selection (later parameters are above), left / right its value, OK / MENU / ADJ close */
static u32 cust_key(const struct ctx *c, u32 id, u32 kind, u32 press)
{
    const struct cust *u = cust_of(c);
    struct cinfo ci;
    if (id >= 9 && id <= 12) {
        if (kind == 2 && u && cust_read(c, u, &ci)) {
            u32 sel = c->ram[R_CSEL];
            s32 i = cust_index(&ci, sel), k;
            u8 *ctrl = (u8 *)c->ram[R_CTRL];
            struct info n;
            if (id <= 10) {
                k = i < 0 ? cust_next(&ci, 0, 1) : cust_next(&ci, i + (id == 9 ? 1 : -1), id == 9 ? 1 : -1);
                if (k >= 0) { c->ram[R_CSEL] = ci.ck[k]; cust_show(c, u, &ci); c->ram[R_GEN]++; }
            } else if (i >= 0 && sel < CK_N && !cust_dim(&ci, sel) && ctrl && !(gates_of(c, ctrl, &n) & (COMMON | G_RECORDING))) {
                u32 v = ci.v[sel];
                if (id == 12 && v < u->hi[sel]) cust_put(c, u, &ci, sel, v + 1);
                if (id == 11 && v > u->lo[sel]) cust_put(c, u, &ci, sel, v - 1);
            }
        }
        if (press) c->ram[R_EAT] = id;
        return 1;
    }
    if (id == 8 || id == 5 || id == 35) {
        if (press) { c->ram[R_EAT] = id; set_open(c, OPEN_NONE, NO_FOCUS); }
        return 1;
    }
    if (is_dial(id)) { c->ram[R_GEN]++; return 0; }
    if (press) set_open(c, OPEN_NONE, NO_FOCUS);
    return 0;
}

static u32 shown_key(const struct ctx *c, const struct r2 *d, u8 *ctrl)
{
    u32 h = c->ram[R_GEN] * 0x9e3779b1u + c->ram[R_OPEN], open = c->ram[R_OPEN], i;
    struct info n;
    u8 *settings = c->settings(c->app());
    h = h * 33u + c->program(settings);
    h = h * 33u + movie_item(c, V_SOUND);
    h = h * 33u + movie_item(c, V_RES);
    h = h * 33u + movie_item(c, V_ISO);
    h = hash_text(h, text_of(view_of(ctrl, 55)));
    h = h * 33u + c->ram[R_DRAG]; h = h * 33u + c->ram[R_DRAG_N]; h = h * 33u + c->ram[R_DRAG_OFF];
    if (is_ruler(open)) {
        struct reading r;
        reading_of(c, ctrl, settings, open, &r);
        h = h * 33u + (u32)r.v6; h = h * 33u + (u32)r.lo; h = h * 33u + (u32)r.hi; h = h * 33u + r.manual;
        if (open != OPEN_ISO) h = hash_text(h, text_of(view_of(ctrl, open == OPEN_SHUTTER ? 50 : 52)));
    } else if (is_strip(open)) {
        u8 pos[STRIP_MAX];
        u32 w = strip_w(open), k = strip_offer(c, d, w, settings, pos);
        h = h * 33u + k; h = h * 33u + strip_value(c, w, settings); h = h * 33u + c->ram[R_SSEL];
        for (i = 0; i < k; i++) h = h * 33u + pos[i];
    } else if (open == OPEN_GRID) {
        u16 dyn[16];
        u32 cells;
        const struct gcell *cell = grid_cells(c, d, &cells);
        h = h * 33u + gates_of(c, ctrl, &n) + cells;
        for (i = 0; i < cells; i++) { h = h * 33u + cell_key(c, ctrl, &n, cell[i].kind, dyn); h = hash_text(h, dyn); }
    } else if (open == OPEN_CUST) h = cust_hash(c, h);
    return h;
}
/* ---------------------------------------------------------------- the level line */

#define LV_FAR 0                    /* not drawn: |v| > 8 (and at the start) */
#define LV_WHITE 1                  /* drawn white, turned */
#define LV_YELLOW 2                 /* drawn yellow, whole, since R_LV_T */
#define LV_DONE 3                   /* not drawn: it was yellow for LV_HOLD_US; again at |v| >= 2 */
#define LV_HOLD_US 500000u

/* the camera's roll (a float of whole halves; its bits) -> 2v, truncated; 0x7FFF beyond 1000 degrees */
static s32 half_of(u32 bits)
{
    u32 e = bits >> 23 & 0xff, m;
    s32 v;
    if (e < 126) return 0;
    if (e > 136) return 0x7fff;
    m = (bits & 0x7fffff) | 0x800000;
    v = (s32)(m >> (149 - e));
    return bits >> 31 ? -v : v;
}

/* the per-loop update: yellow for 0.5 s -> not drawn, the root drawn again */
static void level_tick(const struct ctx *c, u8 *ctrl)
{
    void *t;
    u8 *root;
    if (c->ram[R_LV] != LV_YELLOW || !(t = timer_of(c))) return;
    if (c->elapsed(t, c->ram[R_LV_T], c->tick(t), 0) < LV_HOLD_US) return;
    c->ram[R_LV] = LV_DONE;
    root = view_of(ctrl, 0);
    if (root) c->invalidate(root);
}

/* the state at this draw, a = 2|v| */
static u32 level_state(const struct ctx *c, s32 a)
{
    u32 st = c->ram[R_LV];
    void *t = timer_of(c);
    u32 now = t ? c->tick(t) : 0;
    if (a > 16) st = LV_FAR;
    else if (st == LV_YELLOW) {
        if (a >= 2) st = LV_WHITE;
        else if (t && c->elapsed(t, c->ram[R_LV_T], now, 0) >= LV_HOLD_US) st = LV_DONE;
    } else if (st == LV_DONE) {
        if (a >= 4) st = LV_WHITE;
    } else if (a <= 1) {
        st = LV_YELLOW;
        c->ram[R_LV_T] = now;
    } else st = LV_WHITE;
    c->ram[R_LV] = st;
    return st;
}

static void isect(s32 *r, const s32 *q)
{
    s32 x0 = r[0] > q[0] ? r[0] : q[0], y0 = r[1] > q[1] ? r[1] : q[1];
    s32 x1 = r[0] + r[2] < q[0] + q[2] ? r[0] + r[2] : q[0] + q[2], y1 = r[1] + r[3] < q[1] + q[3] ? r[1] + r[3] : q[1] + q[3];
    r[0] = x0; r[1] = y0; r[2] = x1 > x0 ? x1 - x0 : 0; r[3] = y1 > y0 ? y1 - y0 : 0;
}

/* one image of the line at (x, y) (landscape), kept to the columns [x0, x1); held upright its transpose, turned */
static void level_put(const struct ctx *c, u8 *s, const struct level *L, u32 up, const struct arec *im, const struct arec *tim,
                      s32 x, s32 y, s32 x0, s32 x1, const s32 *clip)
{
    s32 r[4];
    if (x1 <= x0) return;
    if (!up) { r[0] = x0; r[1] = 0; r[2] = x1 - x0; r[3] = 480; }
    else { r[0] = L->tx; r[1] = x0 + L->ty; r[2] = 480; r[3] = x1 - x0; }
    if (clip) isect(r, clip);
    if (r[2] <= 0 || r[3] <= 0) return;
    if (!up) c->draw_asset(s, x, y, (const u32 *)im, r);
    else c->draw_asset(s, y + L->tx, x + L->ty, (const u32 *)tim, r);
    note_as(c, 1, N_NATIVE);
}

static u32 draw_level(const struct ctx *c, u8 *view, u8 *s)
{
    const struct r2 *d = data_of(c);
    const struct level *L;
    const struct lpiece *q;
    u8 *ctrl = (u8 *)c->ram[R_CTRL], *root;
    const s32 *clip;
    s32 h, a, orient, k, x, xb;
    u32 up, focal, st;
    if (!d || !c->draw_asset || !view || !s) return 0;
    L = &d->lv;
    root = rdp(view, 4);
    clip = root ? (const s32 *)(root + 0x64) : 0;
    h = half_of(rd32(view, 0x10c));
    a = h < 0 ? -h : h;
    orient = (s32)rd32(view, 0x120);
    up = orient == 90 || orient == -90;
    st = level_state(c, a);
    c->ram[R_LV_N]++;
    /* the focal length's circle on the line: as the root's draw draws it (apple-live.ts: DISP 0 / 1, no grid, not movie) */
    focal = !up && ctrl && right_shown(ctrl, root) && c->ram[R_OPEN] != OPEN_GRID && !c->is_movie();
    {
        struct state *ps = state_of(c);         /* the root draw's first drawing entry (before which 5): it makes the state */
        if (ps) {
            if (!ps->lv_draws++ || h < ps->lv_min) ps->lv_min = h;
            if (ps->lv_draws == 1 || h > ps->lv_max) ps->lv_max = h;
            ps->lv = 0x80u | (st & 3) | (up ? 4u : 0u) | (focal ? 8u : 0u);
            draw_begins(c, ps);
            ps->part = P_LEVEL;
        }
    }
    if (st != LV_WHITE && st != LV_YELLOW) return 1;
    if (st == LV_YELLOW) {
        if (focal) {
            level_put(c, s, L, up, &L->line, &L->tline, L->line_l, L->row, L->line_l, L->cut_l, clip);
            level_put(c, s, L, up, &L->line, &L->tline, L->line_l, L->row, L->cut_r, L->line_r, clip);
        } else level_put(c, s, L, up, &L->line, &L->tline, L->line_l, L->row, L->line_l, L->line_r, clip);
        return 1;
    }
    level_put(c, s, L, up, &L->stub, &L->tstub, L->stub_l, L->row, L->stub_l, L->stub_l + (s32)L->stub.w, clip);
    level_put(c, s, L, up, &L->stub, &L->tstub, L->stub_r, L->row, L->stub_r, L->stub_r + (s32)L->stub.w, clip);
    /* held upright the line is the landscape one at -v, transposed */
    if (up) h = -h;
    q = h > 0 ? &L->down[a - 2] : &L->up[a - 2];
    if (q->p <= 0 || q->r <= 0) return 1;
    xb = L->seg_r;
    if (focal && q->cut < xb) xb = q->cut;
    for (k = 0; L->pivot + k * q->p > L->seg_l; k--) ;
    for (; L->pivot + k * q->p < xb; k++) {
        x = L->pivot + k * q->p;
        level_put(c, s, L, up, &q->im, &q->tim, x, h > 0 ? L->row + k * q->r : L->row - (k + 1) * q->r, L->seg_l, xb, clip);
    }
    return 1;
}

static u32 turn_now(const u8 *ctrl);
static void anim_tick(const struct ctx *c, u8 *root);
static void anim_start(const struct ctx *c, s32 x0, s32 y0, s32 x1, s32 y1);
static void on_tick(const struct ctx *c, u8 *ctrl)
{
    const struct r2 *d = data_of(c);
    u32 key;
    u8 *root;
    if (!ctrl || !d) return;
    c->ram[R_CTRL] = (u32)ctrl;
    record_movie(c);
    level_tick(c, ctrl);
    if (ctrl[0x2d4] > 1) { if (c->ram[R_OPEN]) set_open(c, OPEN_NONE, NO_FOCUS); return; }   /* external: nothing drawn here */
    {
        u32 q = turn_now(ctrl);                 /* turned or back: the root is drawn again (whole) */
        if (q != c->ram[R_ORIENT]) { c->ram[R_ORIENT] = q; root = view_of(ctrl, 0); if (root) c->invalidate(root); }
    }
    anim_tick(c, view_of(ctrl, 0));
    if (c->ram[R_SLIDE] & 0xffff0000u || c->ram[R_SLIDE] & 0xff00u) {   /* the focal lengths slide (or the photo /
                                                   video knob; its time up: over, whatever DISP draws) */
        void *t = timer_of(c);
        if (!t || c->elapsed(t, c->ram[R_SLIDE_T], c->tick(t), 0) >= SLIDE_US) c->ram[R_SLIDE] &= 0xffu;
        if ((root = view_of(ctrl, 0)) != 0) c->invalidate(root);
    }
    if (c->ram[R_DRAG] & DRAG_SETTLE) {        /* the ruler / strip easing to rest: drawn every loop until over */
        void *t = timer_of(c);
        if (!t || !c->ram[R_OPEN] || c->elapsed(t, c->ram[R_DRAG_Y], c->tick(t), 0) >= SETTLE_US) c->ram[R_DRAG] = 0, c->ram[R_DRAG_OFF] = 0;
        if ((root = view_of(ctrl, 0)) != 0) c->invalidate(root);
    }
    if (c->ram[R_OPEN] && (!in_lv(c) || (recording(c, ctrl) && !rec_open(c->ram[R_OPEN])))) set_open(c, OPEN_NONE, NO_FOCUS);
    cust_pending(c, ctrl);
    key = shown_key(c, d, ctrl);
    if (key == c->ram[R_SHOWN]) return;
    c->ram[R_SHOWN] = key;
    root = view_of(ctrl, 0);
    if (root) c->invalidate(root);
}

/* ---------------------------------------------------------------- actions */

static void post(const struct ctx *c, u8 *app, u32 ev) { c->post(c->queue(app), ev, 0, 0); }

/* the macro lambda 0x53393C60: mode 0xA or shoot_busy2 -> 0x73 unless ready_state 2 (0x50, not ours); mode 9 -> nothing */
static u32 macro_action(const struct ctx *c, u32 g, u8 *app, u16 *ev)
{
    if (g & (COMMON | G_READY2 | G_RECORDING)) return ACT_MACRO | ACT_GATED;
    if (g & (G_MODE_A | G_SHOOT2)) {
        if (g & G_READY_STATE2) return ACT_MACRO | ACT_GATED;
    } else if (g & G_MODE_9) return ACT_MACRO | ACT_GATED;
    post(c, app, *ev = 0x73);
    return ACT_MACRO;
}
/* a column item's event and the tests of its Fn lambda (0: no action) */
static u32 column_event(u32 num, u32 *gates)
{
    switch (num) {
    case 7: *gates = COMMON | G_LENS2; return 0x97;     /* white balance */
    case 9: *gates = COMMON | G_LENS2; return 0xa5;     /* Image Control */
    case 6: *gates = COMMON; return 0x98;               /* focus (the movie's: the camera's list) */
    case 11: *gates = COMMON | G_MOVIE; return 0xa0;    /* flash */
    case 2: case 3: *gates = COMMON | G_MOVIE; return 0x95;   /* drive / self-timer */
    default: return 0;
    }
}
static u32 column_takes(u32 num)
{
    u32 g;
    return num == V_APERTURE || num == V_SHUTTER || num == V_ISO || num == 33 || num == 4 || column_event(num, &g);
}
/* ISO, focus and flash open this module's pages (stills; the movie's focus is the camera's list) */
static u32 open_page(const struct ctx *c, u32 open, u32 g, u32 gates)
{
    if (g & (gates | G_RECORDING)) return ACT_OPEN | ACT_GATED;
    if (is_strip(open)) {
        u8 pos[STRIP_MAX], *settings = c->settings(c->app());
        const struct r2 *d = data_of(c);
        u32 n = d ? strip_offer(c, d, strip_w(open), settings, pos) : 0;
        s32 k = d ? strip_at(c, d, strip_w(open), settings, pos, n) : -1;
        c->ram[R_SSEL] = k < 0 ? 0 : (u32)k;
    }
    set_open(c, open, NO_FOCUS);
    return ACT_OPEN;
}
static u32 column_action(const struct ctx *c, u32 num, u32 g, u8 *app, u16 *ev)
{
    u32 gates = 0, e;
    if (num == V_APERTURE) { set_open(c, OPEN_APERTURE, NO_FOCUS); return ACT_OPEN; }
    if (num == V_SHUTTER) { set_open(c, OPEN_SHUTTER, NO_FOCUS); return ACT_OPEN; }
    if (num == 33) {    /* behind the grid's EV cell's gate (apple-touch.ts CELLS ev: COMMON), as cell_action */
        if (g & (COMMON | G_RECORDING)) return ACT_OPEN | ACT_GATED;
        set_open(c, OPEN_EV, NO_FOCUS);
        return ACT_OPEN;
    }
    if (num == 4) return macro_action(c, g, app, ev);
    if (num == V_ISO) return open_page(c, OPEN_ISO, g, COMMON | G_MOVIE);
    if (num == 11) return open_page(c, OPEN_FLASH, g, COMMON | G_MOVIE);
    if (num == 6 && !(g & G_MOVIE)) return open_page(c, OPEN_FOCUS, g, COMMON);
    e = column_event(num, &gates);
    if (g & (gates | G_RECORDING)) return ACT_EVENT | ACT_GATED;
    post(c, app, *ev = (u16)e);
    return ACT_EVENT;
}
/* a cell of the grid: in place (the grid stays), a list (the camera's own; the grid closes), the exposure panel */
static u32 cell_action(const struct ctx *c, const struct r2 *d, u32 i, u32 g, const struct info *n, u16 *ev)
{
    u32 cells;
    const struct gcell *k = &grid_cells(c, d, &cells)[i];
    u32 e = 0, close = 1, v;
    if (i >= cells) return ACT_NONE | ACT_SAME;
    if ((g & (k->gates | (k->kind == C_EV ? 0u : G_RECORDING))) || cell_absent(c, k->kind)) return ACT_EVENT | ACT_GATED;
    switch (k->kind) {
    case C_QUALITY: return open_page(c, OPEN_QUAL, g, k->gates);
    case C_MSR: return open_page(c, OPEN_MSR, g, k->gates);
    case C_ASPECT: e = 0xbd; close = 0; break;
    case C_HDF: e = c->is_nd() ? 0xbf : 0xc0; close = 0; break;    /* the Fn button's ND / HDF switch (the next value) */
    case C_TIMER: e = 0xc2; close = 0; break;
    case C_STYLES: e = 0xa5; break;
    case C_REMAIN: return ACT_NONE | ACT_SAME;      /* shown only; a tap does nothing (the grid stays) */
    case C_AWB: e = 0x97; break;
    case C_FLASH: return open_page(c, OPEN_FLASH, g, k->gates);
    case C_ISO: return open_page(c, OPEN_ISO, g, k->gates);
    case C_FOCUS: if (g & G_MOVIE) { e = 0x98; break; } return open_page(c, OPEN_FOCUS, g, k->gates);
    case C_EV: set_open(c, OPEN_EV, NO_FOCUS); return ACT_OPEN;
    case C_NIGHT:
        c->hn_set(0, !(*(const volatile u8 *)c->hn_switch & 1));
        c->ram[R_GEN]++;
        return ACT_SET;
    default:   /* C_FORMAT: the setter, the next of the camera's table [0, 1, 2] */
        v = c->get[1](n->settings);
        c->set_format(n->settings, v >= 2 ? 0 : v + 1);
        c->ram[R_GEN]++;
        return ACT_SET;
    }
    post(c, n->app, *ev = (u16)e);
    if (close) set_open(c, OPEN_NONE, NO_FOCUS);
    else c->ram[R_GEN]++;
    return ACT_EVENT;
}

/* The planes of a 4:2:2 picture (format 1): Y rows, then CbCr rows, at most 160 x 120, through the stride. */
static u32 copy_picture(struct state *s, u32 slot, const struct picture *p)
{
    u32 w = p->width, h = p->height, row, i, st = p->stride;
    u8 *d = s->thumb[slot];
    if (p->format != 1) return 0x84;
    if (w > THUMB_W) w = THUMB_W;
    if (h > THUMB_H) h = THUMB_H;
    if (!w || !h || st < w || st > 0x4000) return 0x85;
    if (!ram_ok(p->y & ~3u, (h - 1) * st + w + 4) || !ram_ok(p->c & ~3u, (h - 1) * st + w + 4)) return 0x86;
    for (row = 0; row < h; row++) {
        const volatile u8 *y = (const volatile u8 *)(p->y + row * st), *cc = (const volatile u8 *)(p->c + row * st);
        for (i = 0; i < w; i++) {
            d[row * w + i] = y[i];
            d[PLANE + row * w + i] = cc[i];
        }
    }
    s->thumb_w = w;
    s->thumb_h = h;
    return 1 + slot;
}

static void write_file(const struct ctx *c, struct state *s);

static void on_picture(const struct ctx *c, u32 which, u8 *a, u8 *b)
{
    struct state *s = state_of(c);
    struct qrec *q;
    u32 seq = next_seq(c);
    if (!s) return;
    __atomic_add_fetch(which == 2 ? &s->jpegs : which == 3 ? &s->prepares : &s->displays, 1u, __ATOMIC_RELAXED);
    q = &s->q[__atomic_fetch_add(&s->pictures, 1u, __ATOMIC_RELAXED) & (Q_SLOTS - 1)];
    zero_words((u32 *)q, sizeof *q / 4);
    q->seq = seq;
    q->t_us = since(c, s->first_tick);
    q->time = pack_time(c);
    q->which = which;
    q->a = (u32)a;
    q->b = (u32)b;
    if (which == 2) {
        if (ram_ok((u32)a + 0x70, 0xc0)) copy_words((u32 *)q->raw, (const u32 *)(a + 0x70), 0xc0 / 4);
        if (!(s->thumb_flags & 1) && ram_ok((u32)a + 0xd0, 0x20)) {
            const struct picture *p = (const struct picture *)(a + 0xd0);
            copy_words((u32 *)&s->thumb_desc, (const u32 *)p, 0x20 / 4);
            q->copy = copy_picture(s, 0, &s->thumb_desc);
            q->source = s->thumb_desc.y;
            if (!(q->copy & 0x80)) s->thumb_flags |= 1;
        }
        write_file(c, s);
        return;
    }
    if (which == 3) {
        if (ram_ok((u32)b, 0xc0)) copy_words((u32 *)q->raw, (const u32 *)b, 0xc0 / 4);
    } else if (ram_ok((u32)a, 0x40)) {
        copy_words((u32 *)q->raw, (const u32 *)a, 0x40 / 4);
    }
    if ((s->thumb_flags & 3) == 1) {
        q->copy = copy_picture(s, 1, &s->thumb_desc);
        q->source = s->thumb_desc.y;
        s->thumb_flags |= 2;
    }
}

static void write_file(const struct ctx *c, struct state *s)
{
    char name[16];
    u32 i, v, handle = 0;
    u8 *fs, *holder;

    if (s->files >= MAX_FILES) return;
    if (s->written_touches == s->touches && s->written_thumb == s->thumb_flags && s->written_keys == s->keys &&
        s->written_movies == s->movies && s->written_frames == s->frames) return;
    holder = c->file_holder();
    fs = holder ? rdp(holder, 0x14) : 0;
    if (!fs) return;
    name[0] = 'C'; name[1] = ':'; name[2] = '\\'; name[3] = 'A'; name[4] = 'T';
    v = ((s->first_tick >> 12) & 0xffff) << 8 | s->files;
    for (i = 0; i < 6; i++) {
        u32 d = (v >> (20 - 4 * i)) & 15;
        name[5 + i] = (char)(d < 10 ? '0' + d : 'A' + d - 10);
    }
    name[11] = '.'; name[12] = 'B'; name[13] = 'I'; name[14] = 'N'; name[15] = 0;
    s->write_tries++;
    {
        const u8 *vt = rdp(fs, 0);
        u32 (*open)(u8 *, const char *, u32, u32 *, u32) = (u32 (*)(u8 *, const char *, u32, u32 *, u32))rdp(vt, 0x20);
        u32 (*write)(u8 *, u32, const void *, u32, u32) = (u32 (*)(u8 *, u32, const void *, u32, u32))rdp(vt, 0x2c);
        u32 (*close)(u8 *, u32, u32) = (u32 (*)(u8 *, u32, u32))rdp(vt, 0x24);
        u32 touches = s->touches, thumb = s->thumb_flags, keys = s->keys, movies = s->movies, frames = s->frames;
        if (!open(fs, name, 0, &handle, 0)) return;     /* not counted: tried again at the next shot */
        s->files++;
        s->written_touches = touches;
        s->written_keys = keys;
        s->written_movies = movies;
        s->written_frames = frames;
        s->written_thumb = thumb;
        if (s->diag_addr && s->diag_bytes && ram_ok(s->diag_addr, s->diag_bytes < DIAG_MAX ? s->diag_bytes : DIAG_MAX)) {
            copy_words((u32 *)s->diag, (const u32 *)s->diag_addr, (s->diag_bytes < DIAG_MAX ? s->diag_bytes : DIAG_MAX) / 4);
            s->diag_copies++;
        }
        s->write_time = pack_time(c);
        write(fs, handle, s, sizeof *s, 0);
        close(fs, handle, 0);
    }
}


/* ---------------------------------------------------------------- touch */

/* a focal length's box (i = 0 / 1 / 2: 28 / 35 / 50) as drawn now: ctx box[i] is with 35 selected, the others move by the
   step a place (50 above, 28 below the selected one); none in movie mode (apple-live.ts draws none there) */
static u32 in_focal(const struct ctx *c, const struct r2 *d, u32 i, s32 x, s32 y)
{
    s32 b[4], dy;
    u32 sel;
    if (c->is_movie()) return 0;
    sel = c->crop_shown();
    if (sel > 2) sel = 0;
    dy = ((s32)sel - 1) * d->crop_step;
    b[0] = c->box[i][0]; b[1] = c->box[i][1] + dy; b[2] = c->box[i][2]; b[3] = c->box[i][3] + dy;
    return inside(b, x, y);
}

static u32 hit_open(const struct ctx *c, const struct r2 *d, u32 open, u32 drawn, s32 x, s32 y, u32 *target)
{
    u32 i, cells;
    if (open == OPEN_GRID) {
        const struct gcell *cell = grid_cells(c, d, &cells);
        if (x < d->pg[0] || y < d->pg[1] || x >= d->pg[0] + d->pg[2] || y >= d->pg[1] + d->pg[3]) return HIT_OUTSIDE;
        for (i = 0; i < cells; i++) {
            s32 dx = x - cell[i].cx, dy = y - cell[i].cy;
            if (dx >= -d->cell_hw && dx < d->cell_hw && dy >= -d->cell_hh && dy < d->cell_hh) { *target = i; return HIT_CELL; }
        }
        return HIT_GRID;
    }
    if (inside(d->hit_x, x, y)) return HIT_CLOSE;
    if (open == OPEN_CUST) {
        const struct cust *u = cust_of(c);
        if (inside(d->hit_a, x, y)) return HIT_A;
        if (u && x >= u->clip[0] && y >= u->clip[1] && x < u->clip[0] + u->clip[2] && y < u->clip[1] + u->clip[3]) return HIT_ROWS;
        if (x >= d->pb[0] && y >= d->pb[1] && x < d->pb[0] + d->pb[2] && y < d->pb[1] + d->pb[3]) return HIT_PANEL;
        return HIT_OUTSIDE;
    }
    if (is_strip(open)) {
        if (x >= d->s_rows[0] && y >= d->s_rows[1] && x < d->s_rows[0] + d->s_rows[2] && y < d->s_rows[1] + d->s_rows[3]) return HIT_ROWS;
        if (x >= d->pb[0] && y >= d->pb[1] && x < d->pb[0] + d->pb[2] && y < d->pb[1] + d->pb[3]) return HIT_PANEL;
        return HIT_OUTSIDE;
    }
    if (inside(d->hit_a, x, y)) return HIT_A;
    if (inside(d->ruler_up, x, y)) return HIT_UP;
    if (inside(d->ruler_down, x, y)) return HIT_DOWN;
    if (x >= d->pb[0] && y >= d->pb[1] && x < d->pb[0] + d->pb[2] && y < d->pb[1] + d->pb[3]) return HIT_PANEL;
    /* the focal lengths are in the right column, where the panel is: not drawn and not touched with one open */
    (void)c; (void)drawn; (void)i;
    return HIT_OUTSIDE;
}

/* a / b rounded to the nearest (b > 0) */
static s32 rdiv(s32 a, s32 b)
{
    if (b <= 0) return 0;
    if (a >= 0) return (s32)udiv((u32)a + ((u32)b >> 1), (u32)b, 0);
    return -(s32)udiv((u32)-a + ((u32)b >> 1), (u32)b, 0);
}
/* the ruler's step events: up (the value above the pointer), down */
static u32 step_event(u32 open, u32 up)
{
    return open == OPEN_SHUTTER ? (up ? 0x3a : 0x39) : open == OPEN_APERTURE ? (up ? 0x3b : 0x3c) : (up ? 0x3f : 0x40);
}
/* a press on the ruler or the strip's rows starts a drag; its moves move what is drawn with the finger (the ruler: the
   steps go to the camera as it goes, three events a message at most; ISO is set directly), its lift ends it (a lift that did
   not move is a tap: one step / that row). -> the action */
static u32 drag_touch(const struct ctx *c, u8 *ctrl, s32 y, u32 end, u32 open, u16 *ev)
{
    const struct r2 *d = data_of(c);
    u32 dr = c->ram[R_DRAG], kind = dr & 0xf, action = ACT_NONE, skind = 0;
    s32 dy = y - (s32)c->ram[R_DRAG_Y], V = (s32)c->ram[R_DRAG_V], settle = 0;
    u8 *settings = c->settings(c->app());
    struct info n;
    if (!d || !settings) { c->ram[R_DRAG] = 0; return ACT_NONE; }
    if (!(dr & DRAG_MOVED) && (dy > DRAG_SLOP || dy < -DRAG_SLOP)) c->ram[R_DRAG] = dr |= DRAG_MOVED;
    if (kind == DRAG_CVAL || kind == DRAG_CSCROLL) action = cust_drag(c, ctrl, kind, dr, dy, end);
    else if (kind == DRAG_RULER) {
        struct reading r;
        s32 pitch = d->tick_pitch, want, sent = (s32)c->ram[R_DRAG_N], dir, k;
        reading_of(c, ctrl, settings, open, &r);
        dir = open == OPEN_SHUTTER ? -r.step : r.step;
        if (dr & DRAG_MOVED) {
            want = rdiv(dy, pitch);
            if (r.lo <= r.hi) for (k = 0; k < 64 && (V + want * dir < r.lo || V + want * dir > r.hi); k++) want += want > 0 ? -1 : 1;
            if (want != sent && r.manual && !(gates_of(c, ctrl, &n) & (COMMON | rec_gate(open)))) {
                if (open == OPEN_ISO) { iso_to(c, d, settings, (V + want * dir) >> 1); sent = want; action = ACT_SET; }
                else for (k = 0; k < 3 && sent != want; k++) {
                    post(c, n.app, *ev = (u16)step_event(open, want > sent));
                    sent += want > sent ? 1 : -1;
                    action = ACT_STEP;
                }
            }
            c->ram[R_DRAG_N] = (u32)sent;
            c->ram[R_DRAG_OFF] = (u32)clamp_s(dy - sent * pitch, -(pitch >> 1), pitch >> 1);
        }
        if (end) {
            if (!(dr & DRAG_MOVED) && r.manual && !(gates_of(c, ctrl, &n) & (COMMON | rec_gate(open)))) {
                u32 up = (dr >> 8 & 0xff) == HIT_UP;
                if (open == OPEN_ISO) iso_to(c, d, settings, (r.v6 >> 1) + (up ? 1 : -1)), action = ACT_SET;
                else post(c, n.app, *ev = (u16)step_event(open, up)), action = ACT_STEP;
            } else if (!(dr & DRAG_MOVED)) action = ACT_STEP | (r.manual ? ACT_GATED : ACT_SAME);
        }
    } else if (kind == DRAG_STRIP) {
        u8 pos[STRIP_MAX];
        u32 w = strip_w(open), cnt = is_strip(open) ? strip_offer(c, d, w, settings, pos) : 0;
        s32 P = d->s_pitch, want = rdiv(dy, P);
        if (cnt) want = clamp_s(V + want, 0, (s32)cnt - 1) - V;
        c->ram[R_DRAG_N] = (u32)want;
        c->ram[R_DRAG_OFF] = (u32)clamp_s(dy - want * P, -(P >> 1), P >> 1);
        if (end && cnt) {
            s32 k = dr & DRAG_MOVED ? V + want : V - rdiv((s32)c->ram[R_DRAG_Y] - d->s_mid, P);
            if (k >= 0 && k < (s32)cnt) {
                strip_set(c, d, w, settings, pos, cnt, k); action = ACT_SET;
                /* the rows glide from where they were drawn to the new selection's place: the row's own offset
                   (dragged) or the rows between (a tap), a row and a half each way at most */
                settle = clamp_s(dr & DRAG_MOVED ? (s32)c->ram[R_DRAG_OFF] : (V - k) * P, -(3 * P >> 1), 3 * P >> 1);
                skind = DRAG_STRIP;
            }
        }
    }
    if (end) {
        if (kind == DRAG_RULER && (dr & DRAG_MOVED)) settle = (s32)c->ram[R_DRAG_OFF], skind = DRAG_RULER;
        c->ram[R_DRAG] = 0; c->ram[R_DRAG_N] = 0; c->ram[R_DRAG_OFF] = 0;
        if (skind) settle_start(c, skind, settle);
    }
    c->ram[R_GEN]++;
    return action;
}

static u32 on_touch(const struct ctx *c, u8 *ctrl, u8 *msg)
{
    const struct r2 *d = data_of(c);
    struct state *s = state_of(c);
    struct trec *r, scratch;
    struct info n;
    u8 *data = rdp(msg, 4), *root, *group, *v16;
    u32 ours = c->ram[R_OURS], result = 0, type, layout, drawn = 0, rec = 0, hit = HIT_NONE, action = ACT_NONE, g = 0, i, open, target = 0;
    u16 ev = 0;
    s32 x, y, fb[4] = { 0, 0, 0, 0 };       /* the box tapped (what a page opened by it grows out of) */

    if (s) r = &s->t[s->touches++ & (TOUCH_SLOTS - 1)];      /* the UI task only */
    else r = &scratch;
    zero_words((u32 *)r, sizeof *r / 4);
    r->seq = next_seq(c);
    if (s) r->t_us = since(c, s->first_tick);
    if (s) r->time = pack_time(c);
    r->data = (u32)data;
    r->ours_before = (u8)ours;
    layout = ctrl[0x2d4];
    r->layout = (u8)(layout | ctrl[0x2d5] << 4);
    r->open_before = (u8)c->ram[R_OPEN];
    open = open_drawn(c);           /* open and drawn: else the touch is as with nothing open */
    if (!data) { ours = 0; goto done; }
    copy_words((u32 *)r->raw, (const u32 *)data, 0x58 / 4);
    type = data[0x50];
    r->type = (u8)type;
    if (layout > 1 || !d) { ours = 0; set_open(c, OPEN_NONE, NO_FOCUS); goto done; }
    if (type != 1 && open && (c->ram[R_DRAG] & 0xf)) {      /* a drag's move (5) or lift (any other) */
        result = 1;
        hit = HIT_PANEL;
        if (type == 5) c->ram[R_DRAG_LAST] = rd32(data, 0xc);       /* a lift ends the drag where its last move was */
        action = drag_touch(c, ctrl, (s32)c->ram[R_DRAG_LAST], type != 5, open, &ev);
        if (action != ACT_NONE && !(action & (ACT_GATED | ACT_SAME))) c->ram[R_ACTIONS]++;
        goto done;
    }
    if (type != 1) {
        if (open) { result = 1; goto done; }          /* with a panel or the grid open (and drawn), every touch is this module's */
        if (ours) {
            void *t = timer_of(c);
            u32 now = pack_time(c), then = c->ram[R_MARK_TIME];
            if (!t) g |= G_NO_TIMER, ours = 0;
            else if (c->elapsed(t, c->ram[R_MARK_TICK], c->tick(t), 0) > MARK_US) g |= G_MARK_TIMER, ours = 0;
            if (!now || !then) g |= G_NO_CLOCK;
            else if ((now >> 17) != (then >> 17) || (now & 0x1ffff) - (then & 0x1ffff) > 1u) g |= G_MARK_CLOCK, ours = 0;
        }
        result = ours;
        goto done;
    }
    /* a tap: the root's draw's test (apple-live.ts live_root_draw): the right side with the root shown and DISP 0 / 1 */
    root = view_of(ctrl, 0);
    group = view_of(ctrl, 33);
    v16 = view_of(ctrl, 16);
    if (shown(root)) drawn |= 1;
    if (right_shown(ctrl, root)) drawn |= 2;
    if (shown(group)) drawn |= 0x10;
    if (c->ram[R_OK] & OK_MODE) drawn |= 0x20;
    if (c->ram[R_OK] & OK_OPEN) drawn |= 0x40;
    if (v16) {
        drawn |= 8;
        if (recording(c, ctrl)) rec = 1, drawn |= 4;
    }
    x = (s32)rd32(data, 8);
    y = (s32)rd32(data, 0xc);
    if (open) hit = hit_open(c, d, open, drawn, x, y, &target);
    else {
        u32 program = c->program(c->settings(c->app()));
        if ((drawn & 3) == 3)
            for (i = 0; i < (rec ? 3u : 7u) && hit == HIT_NONE; i++)
                if ((i < 3 ? in_focal(c, d, i, x, y) : inside(c->box[i], x, y))
                    && (i != 6 || (mode_letter(ctrl, program) >= 0 && (drawn & 0x20)))) {
                    hit = HIT_28 + i, target = program;
                    fb[0] = c->box[i][0]; fb[1] = c->box[i][1]; fb[2] = c->box[i][2]; fb[3] = c->box[i][3];
                }
        if (hit == HIT_NONE && !rec && (drawn & 1) && x >= 0 && x < d->col_w) {   /* drawn with the root, as draw_over */
            u32 k, cnt = c->ram[COL];
            if (cnt > COL_MAX) cnt = COL_MAX;
            for (k = 0; k < cnt && hit == HIT_NONE; k++) {
                u32 e = c->ram[COL + 1 + k];
                if (y >= (s32)(e >> 8 & 0xfff) && y < (s32)(e >> 20) && column_takes(e & 0xff)) {
                    hit = HIT_COLUMN, target = e & 0xff;
                    fb[0] = 0; fb[1] = (s32)(e >> 8 & 0xfff); fb[2] = d->col_w; fb[3] = (s32)(e >> 20);
                }
            }
        }
    }
    if (hit == HIT_NONE) { ours = 0; goto done; }
    ours = 1;
    result = 1;
    {
        void *t = timer_of(c);
        c->ram[R_MARK_TICK] = t ? c->tick(t) : 0;
        c->ram[R_MARK_TIME] = pack_time(c);
    }
    g = gates_of(c, ctrl, &n);
    r->is_movie = (u8)n.movie; r->still_movie = (u8)n.sm; r->ss_movie = (u8)n.ssm; r->mode = (u8)n.mode;
    r->lens = (u8)n.lens; r->accepts = (u8)(n.acc != 0);
    r->crop_shown = (u8)c->crop_shown();
    switch (hit) {
    case HIT_28: case HIT_35: case HIT_50:
        /* no native lambda sets the crop: the Still / Movie lambda's tests, and stills only */
        action = ACT_CROP;
        if (g & (COMMON | G_LENS2 | G_MOVIE | G_RECORDING)) action |= ACT_GATED;
        else if (r->crop_shown == hit - HIT_28) action |= ACT_SAME;
        else c->set_crop(0, hit - HIT_28);
        break;
    case HIT_PHOTO: case HIT_VIDEO:
        /* the Still / Movie lambda 0x53396174 (its tests, event 0x72); the menu's test: only when it changes the mode */
        action = ACT_STILL_MOVIE;
        if (g & (COMMON | G_LENS2 | G_RECORDING)) action |= ACT_GATED;
        else if ((hit == HIT_VIDEO) == (n.ssm != 0)) action |= ACT_SAME;
        else post(c, n.app, ev = 0x72);
        break;
    case HIT_MORE:      /* the quick grid */
        set_open(c, OPEN_GRID, NO_FOCUS);
        action = ACT_OPEN;
        break;
    case HIT_MODE:      /* the exposure panel: aperture in Av, else shutter speed */
        set_open(c, mode_letter(ctrl, target) == 1 ? OPEN_APERTURE : OPEN_SHUTTER, NO_FOCUS);
        action = ACT_OPEN;
        break;
    case HIT_COLUMN:
        action = column_action(c, target, g, n.app, &ev);
        break;
    case HIT_CELL:
        action = cell_action(c, d, target, g, &n, &ev);
        break;
    case HIT_PLUS:      /* the ADJ lambda 0x53393A78 */
        action = ACT_ADJ;
        if (g & (COMMON | G_IMAGE | G_ACCEPT | G_RECORDING)) action |= ACT_GATED;
        else { post(c, n.app, ev = 0x8e); set_open(c, OPEN_NONE, NO_FOCUS); }
        break;
    case HIT_UP: case HIT_DOWN: {
        /* the press starts a drag; the step (a tap) or the steps (a drag) come with its moves and lift */
        struct reading rd;
        reading_of(c, ctrl, n.settings, open, &rd);
        action = ACT_STEP;
        if (!rd.manual) action |= ACT_SAME;
        else if (g & (COMMON | rec_gate(open))) action |= ACT_GATED;
        else {
            c->ram[R_DRAG] = DRAG_RULER | hit << 8; c->ram[R_DRAG_Y] = c->ram[R_DRAG_LAST] = (u32)y; c->ram[R_DRAG_V] = (u32)rd.v6;
            c->ram[R_DRAG_N] = 0; c->ram[R_DRAG_OFF] = 0;
            action = ACT_NONE;
        }
        break;
    }
    case HIT_ROWS: {    /* the strip's rows: a drag, or a tap on a row (at the lift); the Customize page's column */
        u8 pos[STRIP_MAX];
        if (open == OPEN_CUST) { action = cust_press(c, y, g); break; }
        s32 off;
        u32 w = strip_w(open), cnt = strip_offer(c, d, w, n.settings, pos);
        s32 k = strip_shown(c, d, w, n.settings, pos, cnt, &off);
        action = ACT_SET;
        if (!cnt) action |= ACT_SAME;
        else if (g & (COMMON | G_RECORDING)) action |= ACT_GATED;
        else {
            c->ram[R_DRAG] = DRAG_STRIP; c->ram[R_DRAG_Y] = c->ram[R_DRAG_LAST] = (u32)y; c->ram[R_DRAG_V] = (u32)(k < 0 ? 0 : k);
            c->ram[R_DRAG_N] = 0; c->ram[R_DRAG_OFF] = 0;
            action = ACT_NONE;
        }
        break;
    }
    case HIT_A:         /* on the ISO panel, ISO auto on / off (the programs with that switch) */
        action = ACT_NONE;
        if (open == OPEN_CUST) {
            action = ACT_SET;
            if (g & (COMMON | G_RECORDING)) action |= ACT_GATED;
            else if (!cust_reset(c)) action |= ACT_SAME;
        } else if (open == OPEN_ISO && iso_table(c->program(n.settings))) {
            action = ACT_SET;
            if (g & (COMMON | G_RECORDING)) action |= ACT_GATED;
            else if (c->iso_auto_set) { c->iso_auto_set(n.settings, c->get[7](n.settings) ? 0 : 1); c->ram[R_GEN]++; }
        }
        break;
    case HIT_OUTSIDE: case HIT_CLOSE:
        set_open(c, OPEN_NONE, NO_FOCUS);
        action = ACT_CLOSE;
        break;
    default:            /* HIT_GRID, HIT_PANEL: nothing */
        action = ACT_NONE;
        break;
    }
    if (hit == HIT_CELL && target < 12) {   /* the cell's circle */
        u32 cells;
        const struct gcell *cell = grid_cells(c, d, &cells);
        if (target >= cells) target = 0;
        fb[0] = cell[target].cx + d->base_n.x; fb[1] = cell[target].cy + d->base_n.y;
        fb[2] = fb[0] - 2 * d->base_n.x; fb[3] = fb[1] - 2 * d->base_n.x;
    }
    if (c->ram[R_OPEN] != r->open_before && c->ram[R_OPEN] != OPEN_NONE) anim_start(c, fb[0], fb[1], fb[2], fb[3]);
    if (action != ACT_NONE && !(action & (ACT_GATED | ACT_SAME))) c->ram[R_ACTIONS]++;
done:
    c->ram[R_OURS] = ours;
    if (result) c->ram[R_CONSUMED]++;
    r->drawn = (u8)drawn;
    r->hit = (u8)hit;
    r->action = (u8)action;
    r->result = (u8)result;
    r->ours_after = (u8)ours;
    r->gates = g;
    r->target = (u8)target;
    r->open_after = (u8)c->ram[R_OPEN];
    r->event = ev;
    if (s) { s->consumed = c->ram[R_CONSUMED]; s->actions = c->ram[R_ACTIONS]; }
    return result;
}

/* ---------------------------------------------------------------- keys */

/* the dials (tools/shift/shift.c's set, on the camera since 1.0: front / rear dial, both ways) */
static u32 is_dial(u32 id) { return (id >= 31 && id <= 34) || id == 36 || id == 37 || (id >= 40 && id <= 43); }
/* an external layout (HDMI) shows nothing of this module: what is open closes, the keys are the camera's */
static u32 external(const struct ctx *c) { const u8 *ctrl = (const u8 *)c->ram[R_CTRL]; return ctrl && ctrl[0x2d4] > 1; }

static u32 key_used(const struct ctx *c, u32 id, u32 kind, u32 val)
{
    u32 open = open_drawn(c), press = kind == 2 && val == 0, eat = c->ram[R_EAT];
    if (eat && id == eat) {                   /* the rest (repeats, release) of a press used up here */
        if (press) c->ram[R_EAT] = 0;           /* a new press: as any other */
        else { if (kind == 1) c->ram[R_EAT] = 0; return 1; }
    }
    if (open == OPEN_NONE) {
        /* the ADJ lever pressed (35) opens the quick grid (stills and movies, on the shooting screen; while recording the
         * movie grid too, its cells grey but the exposure compensation and the time left) */
        u8 *ctrl = (u8 *)c->ram[R_CTRL];
        if (id != 35 || c->ram[R_OPEN] != OPEN_NONE) return 0;
        if (!ctrl || !data_of(c) || !in_lv(c) || external(c) || !shown(view_of(ctrl, 0))) return 0;
        if (press) { c->ram[R_EAT] = id; set_open(c, OPEN_GRID, NO_FOCUS); anim_start(c, c->box[3][0], c->box[3][1], c->box[3][2], c->box[3][3]); }
        return press;
    }
    if (!in_lv(c) || external(c)) { set_open(c, OPEN_NONE, NO_FOCUS); return 0; }
    if (open == OPEN_GRID) {
        if (id >= 9 && id <= 16) {              /* the arrows move the focus (the diagonals do nothing) */
            if (kind == 2 && id <= 12) {
                u32 f = c->ram[R_FOCUS], cells = c->is_movie() ? 8u : 12u;
                if (f >= cells) f = 0;
                else if (id == 9 && f >= 4) f -= 4;
                else if (id == 10 && f + 4 < cells) f += 4;
                else if (id == 11 && (f & 3)) f -= 1;
                else if (id == 12 && (f & 3) != 3) f += 1;
                set_open(c, OPEN_GRID, f);
            }
            if (press) c->ram[R_EAT] = id;
            return 1;
        }
        if (id == 8) {                          /* OK: the focused cell */
            if (press) {
                const struct r2 *d = data_of(c);
                u8 *ctrl = (u8 *)c->ram[R_CTRL];
                u32 f = c->ram[R_FOCUS];
                c->ram[R_EAT] = id;
                if (d && ctrl && f < (c->is_movie() ? 8u : 12u)) {
                    struct info n;
                    u16 ev = 0;
                    u32 g = gates_of(c, ctrl, &n), a = cell_action(c, d, f, g, &n, &ev);
                    if (!(a & (ACT_GATED | ACT_SAME))) c->ram[R_ACTIONS]++;
                }
            }
            return 1;
        }
        if (id == 5 || id == 35) {              /* MENU, the ADJ lever close it */
            if (press) { c->ram[R_EAT] = id; set_open(c, OPEN_NONE, NO_FOCUS); }
            return 1;
        }
        if (press) set_open(c, OPEN_NONE, NO_FOCUS);     /* any other press closes it and goes on to the camera */
        return 0;
    }
    if (open == OPEN_CUST) return cust_key(c, id, kind, press);
    /* the strips: up / down move the selection (later items are above), OK and MENU close */
    if (is_strip(open)) {
        if (id == 9 || id == 10) {
            u8 *settings = c->settings(c->app()), pos[STRIP_MAX];
            const struct r2 *d = data_of(c);
            if (kind == 2 && d && settings) {
                s32 off, k;
                u32 cnt = strip_offer(c, d, strip_w(open), settings, pos);
                k = strip_shown(c, d, strip_w(open), settings, pos, cnt, &off);
                k += id == 9 ? 1 : -1;
                if (cnt && k >= 0 && k < (s32)cnt) strip_set(c, d, strip_w(open), settings, pos, cnt, k);
            }
            if (press) c->ram[R_EAT] = id;
            return 1;
        }
        if (id == 8 || id == 5 || id == 35) {   /* OK, MENU, the ADJ lever (never on to the camera's ADJ bar) */
            if (press) { c->ram[R_EAT] = id; set_open(c, OPEN_NONE, NO_FOCUS); }
            return 1;
        }
        if (is_dial(id)) return 0;
        if (press) set_open(c, OPEN_NONE, NO_FOCUS);
        return 0;
    }
    /* the exposure panels and ISO's: MENU and the ADJ lever close them (eaten) */
    if (id == 5 || id == 35) {
        if (press) { c->ram[R_EAT] = id; set_open(c, OPEN_NONE, NO_FOCUS); }
        return 1;
    }
    if (is_dial(id)) { c->ram[R_GEN]++; return 0; }    /* a dial turns as usual; the panel shows the new value */
    if (press) set_open(c, OPEN_NONE, NO_FOCUS);       /* half press (focus as usual), any other press: closed */
    return 0;
}

static u32 on_key(const struct ctx *c, u32 id, const u32 *ev)
{
    struct state *s;
    struct krec *k;
    u32 open = open_drawn(c), eat = c->ram[R_EAT], kind, val, used, focus = c->ram[R_FOCUS];
    if (!ev) return 0;
    id &= 0xffff;
    kind = ev[0] & 0xff;
    val = ev[1];
    if (!open && !eat && id != 35) return 0;
    used = key_used(c, id, kind, val);
    if (used) c->ram[R_KEYS]++;
    if (!(s = state_now(c))) return used;
    k = &s->k[s->keys++ & (KEY_SLOTS - 1)];
    k->seq = next_seq(c);
    k->t_us = since(c, s->first_tick);
    k->id = (u8)id; k->kind = (u8)kind; k->value = (u8)val; k->result = (u8)used;
    k->open_before = (u8)open; k->open_after = (u8)c->ram[R_OPEN]; k->focus = (u8)focus; k->eat = (u8)eat;
    return used;
}

/* the capture-ready fast path of a switch message (another task): with the grid open, left / right are its */
static u32 on_fast(const struct ctx *c, const u32 *msg)
{
    u32 id;
    if (!msg || open_drawn(c) != OPEN_GRID || !in_lv(c) || external(c)) return 0;
    id = msg[0];
    if (id != 0x2160020bu && id != 0x2160020cu) return 0;
    c->ram[R_FAST]++;
    return 1;
}

/* ---------------------------------------------------------------- the root's draw */

/* the probe: the root draw (which 6, after the views) as it saw the surface, once whenever that changes */
/* the parts that come and go with the hand (the level's line, the focus frames): they are in a record, not in its key (a
 * record each time the level crosses half a degree would turn the 32 over in seconds); their first times do record */
#define COME_AND_GO (1u << P_LEVEL | 1u << P_FRAME | 1u << P_TARGET)

/* apple_blit_diag's last calls (apple-blit.ts: the ring at +0xE0, 8 entries of 0x70; +0x30 the first drawn pixel's address,
 * +0x34 the word there after the call): are the words still there at the root draw's end? (drawn over by a later part is a
 * no too: the sum only says whether what is written stays) */
static const u8 *diag_ring(const struct ctx *c)
{
    const u8 *g = c->blit_diag;
    return g && c->blit_diag_bytes >= 0xe0 + 8 * 0x70 && ram_ok((u32)g, 0xe0 + 8 * 0x70) ? g : 0;
}
/* a root draw's first drawing entry (ms_now bit 1 until the draw's end): the calls before it (a menu's, another draw's, the
   ones before the state was made) are not this draw's: the look starts here */
static void draw_begins(const struct ctx *c, struct state *st)
{
    const u8 *g;
    if (st->ms_now & 2) return;
    st->ms_now |= 2;
    if ((g = diag_ring(c)) != 0) st->kept_seq = rd32(g, 8);
}
static void kept_check(const struct ctx *c, struct state *st, const u8 *s)
{
    u32 i, n = st->kept & 0xffff, k = st->kept >> 16, calls;
    const u8 *g = diag_ring(c);
    if (!g) return;
    calls = rd32(g, 8);
    for (i = 0; i < 8; i++) {
        const u8 *e = g + 0xe0 + i * 0x70;
        u32 a = rd32(e, 0x30), q = rd32(e, 4);
        /* a fill (function 1) that drew (reason 0) on this surface, st->kept_seq < q <= calls */
        if (e[0] != 1 || e[1] != 0 || rd32(e, 8) != (u32)s || !a || q - st->kept_seq - 1 >= calls - st->kept_seq || n >= 0xffff) continue;
        if (!ram_ok(a, 4)) { st->kept_skip++; continue; }
        n++;
        if (*(const u32 *)a == rd32(e, 0x34)) k++;
    }
    st->kept_seq = calls;
    st->kept = k << 16 | n;
}

/* the mode button's sample (struct state's ms_*): `before` its disc is drawn, the word at the address the draw before found */
static void mode_before(const struct ctx *c, const u8 *s, u32 *have, u32 *word)
{
    struct state *st = state_now(c);
    *have = 0;
    if (st && st->ms_addr && st->ms_surface == (u32)s && ram_ok(st->ms_addr, 4)) { *word = *(const u32 *)st->ms_addr; *have = 1; }
}
/* after its disc drew (apple_write: the camera's bitmap request; a blend if the data says so): apple_blit_diag's last call
   is it (a write or a blend, reason 0, on this surface, with the drawn rectangle's address): the drawn rectangle's first pixel
   -> the pixel half its width along and an eighth of its height down, on the surface's rows (+0x18 pixels each) */
static void mode_after(const struct ctx *c, const u8 *s, u32 have, u32 word)
{
    struct state *st = state_now(c);
    const u8 *g = diag_ring(c), *e;
    u32 calls, a, wh;
    if (!st || !g || !ram_ok((u32)s, 0x28)) return;
    calls = rd32(g, 8);
    e = g + 0xe0 + ((calls - 1) & 7) * 0x70;
    if (!calls || rd32(e, 4) != calls || (e[0] != 2 && e[0] != 3) || e[1] != 0 || rd32(e, 8) != (u32)s || !(a = rd32(e, 0x30))) return;
    wh = rd32(e, 0x2c);
    a += (((wh >> 16) >> 3) * *(const u16 *)(s + 0x18) + ((wh & 0xffff) >> 1)) * 4;
    if (!ram_ok(a, 4)) return;
    if (have && a == st->ms_addr) {
        st->ms_before = word;
        if (st->ms_n < 0xffffffffu) st->ms_n++;
        if (word != *(const u32 *)a) st->ms_changed++;
    }
    st->ms_addr = a; st->ms_surface = (u32)s; st->ms_after = *(const u32 *)a; st->ms_now |= 1;
}

static void frame_end(const struct ctx *c, u8 *ctrl, u8 *s)
{
    struct state *st;
    struct frec *f;
    u8 *root = view_of(ctrl, 0), *canvas = 0;
    u32 h = 0x811c9dc5u, i, flags, ok, fail, ram = c->ram[R_OK], parts[N_COUNT], under, lv, fresh = 0, new_surface = 0;
    if (!c->probe || !(st = state_of(c))) return;
    st->draws++;
    ok = st->blend_ok - st->last_ok;
    fail = st->blend_fail - st->last_fail;
    st->last_ok = st->blend_ok;
    st->last_fail = st->blend_fail;
    if (root && ram_ok((u32)root + 0xec, 4)) canvas = rdp(root, 0xec);
    flags = (shown(root) ? 1u : 0u) | (shown(view_of(ctrl, 33)) ? 2u : 0u) | (recording(c, ctrl) ? 4u : 0u) |
            (ram & OK_MODE ? 8u : 0u) | (ram & OK_OPEN ? 16u : 0u) | (right_shown(ctrl, root) ? 32u : 0u);
    {
        /* the surface is not in the key (two buffers in turn would be a record each draw): its first time records */
        u32 hs = 0x811c9dc5u;
        hs = (hs ^ (u32)s) * 0x01000193u;
        hs = (hs ^ (u32)canvas) * 0x01000193u;
        if (ram_ok((u32)s, 0x28)) for (i = 0; i < 0x28; i++) hs = (hs ^ s[i]) * 0x01000193u;
        if (!hs) hs = 1;
        for (i = 0; i < st->surf_n && st->surf_seen[i] != hs; i++) ;
        if (i == st->surf_n && i < 8) { st->surf_seen[st->surf_n++] = hs; new_surface = 1; }
    }
    h = (h ^ (ctrl[0x2d5] | ctrl[0x2d4] << 8 | c->ram[R_OPEN] << 16 | flags << 24)) * 0x01000193u;
    h = (h ^ ((ok != 0) | (fail != 0) << 1)) * 0x01000193u;
    /* version 6: the parts since the last root draw's end: this draw's (apple-live.ts's root draw: the level, which 5, the
       views with their frames, which 6 and this) */
    for (i = 0; i < N_COUNT; i++) {
        parts[i] = st->cur[i]; fresh |= parts[i] & ~st->ever[i]; st->ever[i] |= parts[i]; st->cur[i] = 0;
        h = (h ^ (parts[i] & ~COME_AND_GO)) * 0x01000193u;
    }
    under = st->under; lv = st->lv; st->under = 0; st->lv = 0; st->part = P_OTHER;
    if (lv & 0x80) { fresh |= ~st->lv_seen & 1u << (lv & 3); st->lv_seen |= 1u << (lv & 3); }
    h = (h ^ (under | (lv & 0x8c) << 8)) * 0x01000193u;
    if (!h) h = 1;
    if (st->ms_now & 2) kept_check(c, st, s);       /* a draw with no drawing entry of ours has nothing to look at */
    if ((st->ms_now & 1) && ram_ok(st->ms_addr, 4)) st->ms_end = *(const u32 *)st->ms_addr;
    st->ms_now = 0;
    if (h == st->frame_key && !fresh && !new_surface) return;
    st->frame_key = h;
    f = &st->f[st->frames++ & (FRAME_SLOTS - 1)];
    zero_words((u32 *)f, sizeof *f / 4);
    f->seq = next_seq(c);
    f->t_us = since(c, st->first_tick);
    f->surface = (u32)s;
    f->root_canvas = (u32)canvas;
    if (ram_ok((u32)s, 0x28)) copy_words((u32 *)f->head, (const u32 *)s, 0x28 / 4);
    f->disp = ctrl[0x2d5]; f->layout = ctrl[0x2d4]; f->open = (u8)c->ram[R_OPEN]; f->flags = (u8)flags;
    f->ok = (u16)(ok > 0xffff ? 0xffff : ok); f->fail = (u16)(fail > 0xffff ? 0xffff : fail);
    f->frames = st->draws;
    f->blend_ok = st->blend_ok; f->blend_fail = st->blend_fail;
    f->time = pack_time(c);
    for (i = 0; i < N_COUNT; i++) f->parts[i] = (u16)parts[i];
    f->under = (u8)under; f->lv = (u8)lv;
    if (c->blit_diag && c->blit_diag_bytes >= 16 && ram_ok((u32)c->blit_diag, 16)) {
        f->diag_calls = rd32(c->blit_diag, 8); f->diag_failures = rd32(c->blit_diag, 12);
    }
    f->fill_fail = st->fill_fail;
    if (st->first_frames < 4) copy_words((u32 *)&st->f0[st->first_frames++], (const u32 *)f, sizeof *f / 4);
}

/* ---------------------------------------------------------------- held upright, the small things turn */

/* The camera's orientation (the controller's + 0x4EC record, + 0x108: 0 landscape, 1 / 3 held upright one way or the other, 2
 * upside down; its per-loop update 0x5318EC80 turns 1 into -90 and 3 into 90 for the level view's + 0x120). Held upright the
 * left column's items, the circles of the quick grid, the focal lengths, the more button and the exposure mode button are
 * turned a quarter, each about its own centre, so that they read upright; the rest of the screen stays as it is (upside down:
 * nothing turns): 1's items are turned clockwise (TURN_CW) and 3's anticlockwise. The live view's root is always drawn whole (liveview.ts: forceFullRootVtables),
 * after a clear, so every turned square is the one just drawn: turned once. */
#define TURN_NONE 0
#define TURN_CW 1
#define TURN_CCW 3
static u32 turn_now(const u8 *ctrl)
{
    const u8 *rec = ctrl ? rdp(ctrl, 0x4ec) : 0;
    u32 e;
    if (!rec || !ram_ok((u32)rec + 0x108, 4)) return TURN_NONE;
    e = rec[0x108];
    return e == 1 ? TURN_CW : e == 3 ? TURN_CCW : TURN_NONE;     /* 1 clockwise, 3 anticlockwise */
}
/* the surface's square at (x, y), n x n, turned a quarter about its centre in place (q TURN_CW / TURN_CCW): the whole square
   on the screen's part of a format 5 surface, else nothing */
static void turn_square(u8 *s, s32 x, s32 y, s32 n, u32 q)
{
    u32 *p, st;
    s32 w, h, i, j, m;
    if (!s || !ram_ok((u32)s, 0x1c) || s[2] != 5 || n < 2 || (q != TURN_CW && q != TURN_CCW)) return;
    p = (u32 *)rdp(s, 8);
    st = *(const u16 *)(s + 0x18);
    w = st > 720 ? 720 : (s32)st;
    h = *(const u16 *)(s + 0x1a); if (h > 480) h = 480;
    if (!p || x < 0 || y < 0 || x + n > w || y + n > h || !ram_ok((u32)(p + (u32)y * st + (u32)x), 4)) return;
    m = n - 1;
    for (i = 0; i < (n >> 1); i++)
        for (j = i; j < m - i; j++) {
            u32 *a = p + (u32)(y + i) * st + (u32)(x + j);          /* top */
            u32 *b = p + (u32)(y + j) * st + (u32)(x + m - i);      /* right */
            u32 *e = p + (u32)(y + m - i) * st + (u32)(x + m - j);  /* bottom */
            u32 *f = p + (u32)(y + m - j) * st + (u32)(x + i);      /* left */
            u32 t = *a;
            if (q == TURN_CW) { *a = *f; *f = *e; *e = *b; *b = t; }
            else { *a = *b; *b = *e; *e = *f; *f = t; }
        }
}
/* at the root draw's end: each item of the left column in a square as tall as its slot about the slot's centre (what of the
   slot's band in the column is outside the square is cleared: an item wider than the square would leave its ends upright),
   and each circle of the open grid (the square of its base image) */
#define GRID_TURN 122
#define GRID_TURN_DY 14
#define BTN_TURN 50                 /* the more button's and the mode button's square (apple-more 50 x 50, apple-l-mode 48 x 48) */
static void turn_items(const struct ctx *c, const struct r2 *d, u8 *s, u32 grid, u32 focal, u32 right)
{
    u32 q = c->ram[R_ORIENT], n = c->ram[COL], i, st, *p;
    if ((q != TURN_CW && q != TURN_CCW) || !s || !ram_ok((u32)s, 0x1c) || s[2] != 5) return;
    p = (u32 *)rdp(s, 8);
    st = *(const u16 *)(s + 0x18);
    if (n > COL_MAX) n = COL_MAX;
    for (i = 0; i < n; i++) {
        u32 e = c->ram[COL + 1 + i];
        s32 top = (s32)(e >> 8 & 0xfff), end = (s32)(e >> 20), k = end - top, x0 = d->col_x - (k >> 1), y, x;
        if (k < 2 || x0 < 0 || x0 + k > d->col_w || end > 480 || !p) continue;
        for (y = top; y < end; y++) {
            u32 *row = p + (u32)y * st;
            if (!ram_ok((u32)row, 4 * (u32)d->col_w)) break;
            for (x = 0; x < d->col_w; x++) if (x < x0 || x >= x0 + k) row[x] = 0;
        }
        turn_square(s, x0, top, k, q);
    }
    /* each cell of the grid whole, its circle and its name, in a GRID_TURN square about the middle of the
       two (the circle's top to the name's foot: the centre + GRID_TURN_DY), so the name reads under the circle as it is held;
       the cells are 123 apart across and 140 down: the squares do not overlap */
    if (grid) {
        const struct gcell *cell = grid_cells(c, d, &n);
        for (i = 0; i < n; i++) {
        const struct gcell *g = &cell[i];
        turn_square(s, g->cx - (GRID_TURN >> 1), g->cy + GRID_TURN_DY - (GRID_TURN >> 1), GRID_TURN, q);
        }
    }
    /* the focal lengths' numbers (and the selected one's circle), each in a 44 square about its box's centre as drawn
       (the selection's offset and the slide's) */
    if (focal) {
        u32 sel = c->crop_shown();
        s32 dy = ((s32)(sel > 2 ? 0 : sel) - 1) * d->crop_step + (s32)c->ram[R_SLIDE_OFF];
        for (i = 0; i < 3; i++) {
            s32 cx = (c->box[i][0] + c->box[i][2]) >> 1, cy = ((c->box[i][1] + c->box[i][3]) >> 1) + dy;
            turn_square(s, cx - 22, cy - 22, 44, q);
        }
    }
    /* the more button (box 3) with the right side, the exposure mode button (box 6) when drawn */
    for (i = 3; i <= 6; i += 3) {
        s32 cx = (c->box[i][0] + c->box[i][2]) >> 1, cy = (c->box[i][1] + c->box[i][3]) >> 1;
        if (i == 3 ? !right : !(c->ram[R_OK] & OK_MODE)) continue;
        turn_square(s, cx - (BTN_TURN >> 1), cy - (BTN_TURN >> 1), BTN_TURN, q);
    }
}

/* a page grows out of the box tapped, as the iPhone's control centre opens a module: for ANIM_US after a tap opened it, the
   root's draw keeps a copy of what is under the page's panel (after the column, before the page), draws the page as always, then
   shows the page only inside a rounded rectangle that goes from the box tapped to the panel (eased out), faded in with it, and
   what was under it elsewhere. The per-loop update draws the root again until it is over. The copy is one block from operator
   new (the grid's panel, the largest), asked for once: refused, nothing grows. */
#define ANIM_US 280000u
#define SHUT_US 220000u             /* the closing, a little quicker (as the iPhone's) */
#define ANIM_FADE 128u              /* faded in over the first half of the growing only; then the clip alone (cheap frames) */
#define ANIM_RAD 52                 /* the panels' corner (apple-data2.ts: the corner piece 80 = 1.53 r) */
static void anim_start(const struct ctx *c, s32 x0, s32 y0, s32 x1, s32 y1)
{
    void *t = timer_of(c);
    if (!t || x1 <= x0 || y1 <= y0 || x0 < 0 || y0 < 0 || x1 > 0xffff || y1 > 0xffff || c->ram[R_ABUF] == 1) return;
    if (rec_now(c)) return;     /* nothing grows while recording (no 1 MB block asked for then) */
    c->ram[R_FROM] = (u32)x0 | (u32)y0 << 16;
    c->ram[R_FROM + 1] = (u32)x1 | (u32)y1 << 16;
    c->ram[R_ANIM_T] = c->tick(t);
    c->ram[R_ANIM] = c->ram[R_OPEN] & ANIM_PAGE;
}
/* the per-loop update: the root again while it grows, and once when it is over (or closed, or another page opened) */
static void anim_tick(const struct ctx *c, u8 *root)
{
    void *t = timer_of(c);
    u32 a = c->ram[R_ANIM];
    if (!a) return;
    if (a & ANIM_CLOSE) { if (c->ram[R_OPEN] != OPEN_NONE || !t || c->elapsed(t, c->ram[R_ANIM_T], c->tick(t), 0) >= SHUT_US) c->ram[R_ANIM] = 0; }
    else if ((a & ANIM_PAGE) != c->ram[R_OPEN] || !t || c->elapsed(t, c->ram[R_ANIM_T], c->tick(t), 0) >= ANIM_US) c->ram[R_ANIM] = 0;
    if (root) c->invalidate(root);
}
static const s32 *anim_region(const struct r2 *d, u32 open) { return open == OPEN_GRID ? d->pg : d->pb; }
/* the eased progress, 0 .. 255; 256: not growing */
static u32 anim_now(const struct ctx *c, u32 open)
{
    void *t;
    u32 e, g, r;
    if (!open || (c->ram[R_ANIM] & (ANIM_PAGE | ANIM_CLOSE)) != open || !(t = timer_of(c))) return 256;
    e = c->elapsed(t, c->ram[R_ANIM_T], c->tick(t), 0);
    if (e >= ANIM_US) return 256;
    g = 256 - udiv(e << 8, ANIM_US, &r);
    return 256 - (g * g * g >> 16);
}
/* the closing page (0 none) and its progress, 255 .. 0 (as anim_now's, backwards) */
static u32 anim_shut(const struct ctx *c, u32 *grow)
{
    void *t;
    u32 e, g, r, a = c->ram[R_ANIM];
    *grow = 256;
    if (!(a & ANIM_CLOSE) || c->ram[R_OPEN] != OPEN_NONE || !(t = timer_of(c))) return 0;
    e = c->elapsed(t, c->ram[R_ANIM_T], c->tick(t), 0);
    if (e >= SHUT_US) { c->ram[R_ANIM] = 0; return 0; }
    g = 256 - udiv(e << 8, SHUT_US, &r);
    g = g * g * g >> 16;            /* 256 - eased out */
    *grow = g > 255 ? 255 : g;
    return a & ANIM_PAGE;
}
static u32 *anim_buf(const struct ctx *c, const struct r2 *d)
{
    u32 b = c->ram[R_ABUF], n = (u32)(d->pg[2] * d->pg[3]), m = (u32)(d->pb[2] * d->pb[3]);
    if (b == 1) return 0;
    if (!b && rec_now(c)) return 0;     /* the block is never asked for while recording; later, not refused */
    if (!b) { b = (u32)c->alloc(4 * (n > m ? n : m)); c->ram[R_ABUF] = b ? b : 1; }
    return b > 1 ? (u32 *)b : 0;
}
/* the surface's rows of the region (x, y, w, h), all on screen: 0 when not */
static u32 *anim_rows(u8 *s, const s32 *rg, u32 *st)
{
    u32 w, h;
    if (!s || !ram_ok((u32)s, 0x1c) || s[2] != 5) return 0;
    *st = *(const u16 *)(s + 0x18);
    w = *st < 720 ? *st : 720;
    h = *(const u16 *)(s + 0x1a); if (h > 480) h = 480;
    if (rg[0] < 0 || rg[1] < 0 || rg[2] <= 0 || rg[3] <= 0 || (u32)(rg[0] + rg[2]) > w || (u32)(rg[1] + rg[3]) > h) return 0;
    return (u32 *)rdp(s, 8);
}
static u32 anim_keep(u8 *s, const s32 *rg, u32 *a)
{
    u32 st, *p = anim_rows(s, rg, &st), y, x;
    if (!p || !a) return 0;
    for (y = 0; y < (u32)rg[3]; y++) {
        u32 *row = p + ((u32)rg[1] + y) * st + (u32)rg[0];
        if (!ram_ok((u32)row, 4 * (u32)rg[2])) return 0;
        for (x = 0; x < (u32)rg[2]; x++) *a++ = row[x];
    }
    return 1;
}
/* the copy of what is under the page, taken once per animation (its first frame): later frames reuse it */
static u32 anim_under(const struct ctx *c, const struct r2 *d, u8 *s, const s32 *rg)
{
    u32 *a = anim_buf(c, d);
    if (!a) return 0;
    if (c->ram[R_ANIM] & ANIM_KEPT) return 1;
    if (!anim_keep(s, rg, a)) return 0;
    c->ram[R_ANIM] |= ANIM_KEPT;
    return 1;
}
static s32 lerp_s(s32 a, s32 b, u32 e) { return a + ((b - a) * (s32)e >> 8); }
static void copy_w(u32 *d, const u32 *a, s32 n) { while (n-- > 0) *d++ = *a++; }
static void anim_draw(const struct ctx *c, u8 *s, const s32 *rg, const u32 *a, u32 e)
{
    /* the box tapped, moved into the panel's rectangle (a box outside it, as the left column's for the side panel, becomes a line
       on the panel's nearest edge): only the panel's rectangle is redrawn, so the page grows from the side nearest what was tapped.
       Drawn row by row; outside the rounded rectangle what was under it, inside the page,
       faded in only while e < ANIM_FADE (then a frame touches only what is outside and the four corners) */
    u32 st, *p = anim_rows(s, rg, &st), f0 = c->ram[R_FROM], f1 = c->ram[R_FROM + 1], al = e >= ANIM_FADE ? 256u : e * (256u / ANIM_FADE);
    s32 fx0 = clamp_s((s32)(f0 & 0xffff), rg[0], rg[0] + rg[2]), fy0 = clamp_s((s32)(f0 >> 16), rg[1], rg[1] + rg[3]);
    s32 fx1 = clamp_s((s32)(f1 & 0xffff), fx0, rg[0] + rg[2]), fy1 = clamp_s((s32)(f1 >> 16), fy0, rg[1] + rg[3]);
    s32 x0 = lerp_s(fx0, rg[0], e), y0 = lerp_s(fy0, rg[1], e);
    s32 x1 = lerp_s(fx1, rg[0] + rg[2], e), y1 = lerp_s(fy1, rg[1] + rg[3], e), r = ANIM_RAD, y, w = rg[2], lx, rx, i;
    if (!p) return;
    if (2 * r > x1 - x0) r = (x1 - x0) >> 1;
    if (2 * r > y1 - y0) r = (y1 - y0) >> 1;
    lx = x0 - rg[0]; rx = x1 - rg[0];
    for (y = rg[1]; y < rg[1] + rg[3]; y++, a += w) {
        u32 *row = p + (u32)y * st + (u32)rg[0];
        s32 dy = y < y0 + r ? y0 + r - y : y >= y1 - r ? y - (y1 - r - 1) : 0;
        if (y < y0 || y >= y1) { copy_w(row, a, w); continue; }
        copy_w(row, a, lx);
        copy_w(row + rx, a + rx, w - rx);
        for (i = lx; i < rx; i++) {
            s32 dx = i < lx + r ? lx + r - i : i >= rx - r ? i - (rx - r - 1) : 0;
            u32 v, o, k, m = 0;
            if (al == 256 && !dx) {         /* the straight part, the page as drawn: on to the right corner (none: the row is done) */
                if (!dy) break;
                i = rx - r - 1;
                continue;
            }
            if (dx && dy && dx * dx + dy * dy > r * r) { row[i] = a[i]; continue; }
            if (al == 256 || (v = row[i]) == (o = a[i])) continue;
            for (k = 0; k < 32; k += 8) m |= (((v >> k & 255) * al + (o >> k & 255) * (256 - al) + 128) >> 8) << k;
            row[i] = m;
        }
    }
    c->ram[R_ANIM_N]++;
}

/* the frosted glass, recorded only: with a page open and nothing growing (the probe on, the first GLASS_TRIES times), what is
   under its panel in the surface this module draws on (is the live picture there at all, or only the camera's own views on clear
   pixels), and how long a blur of that much would take (a box blur, radius 6, across then down, on the copy: the screen is not
   touched; the side panel's size, for the grid too). The live picture itself is the camera's display buffer, not this surface. */
#define GLASS_TRIES 4u
static void blur_line(u32 *p, u32 n, u32 step)
{
    u32 i, k, sum[4] = { 0, 0, 0, 0 }, t[16];   /* the window's pixels as read (a ring): written behind, read ahead */
    for (i = 0; i < n + 6; i++) {
        if (i < n) { t[i & 15] = p[i * step]; for (k = 0; k < 4; k++) sum[k] += t[i & 15] >> (8 * k) & 255; }
        if (i >= 13) for (k = 0; k < 4; k++) sum[k] -= t[(i - 13) & 15] >> (8 * k) & 255;
        if (i >= 6) {
            u32 v = 0;
            for (k = 0; k < 4; k++) v |= (sum[k] * 5041u >> 16 & 255) << (8 * k);    /* / 13 */
            p[(i - 6) * step] = v;
        }
    }
}
static void glass_look(const struct ctx *c, const struct r2 *d, u8 *s, u32 open)
{
    struct state *st;
    const s32 *rg = anim_region(d, open);
    u32 *a, x, y, t0, us;
    void *t = timer_of(c);
    if (!c->probe || !(st = state_of(c)) || st->g_blur_n >= GLASS_TRIES || !t) return;
    a = anim_buf(c, d);
    st->g_buf = c->ram[R_ABUF];
    if (!a || !anim_keep(s, rg, a)) return;
    st->g_px = (u32)(d->pb[2] * d->pb[3]);
    for (y = 0; y < (u32)rg[3]; y += 8)
        for (x = 0; x < (u32)rg[2]; x += 8) {
            u32 al = a[y * (u32)rg[2] + x] >> 24;
            st->g_alpha[al == 0 ? 0 : al == 255 ? 2 : 1]++;
            st->g_alpha[3]++;
        }
    t0 = c->tick(t);
    for (y = 0; y < (u32)d->pb[3] && y < (u32)rg[3]; y++) blur_line(a + y * (u32)rg[2], (u32)d->pb[2] < (u32)rg[2] ? (u32)d->pb[2] : (u32)rg[2], 1);
    for (x = 0; x < (u32)d->pb[2] && x < (u32)rg[2]; x++) blur_line(a + x, (u32)d->pb[3] < (u32)rg[3] ? (u32)d->pb[3] : (u32)rg[3], (u32)rg[2]);
    us = c->elapsed(t, t0, c->tick(t), 0);
    if (!st->g_blur_n || us < st->g_blur_min) st->g_blur_min = us;
    if (us > st->g_blur_max) st->g_blur_max = us;
    st->g_blur_sum += us;
    st->g_blur_n++;
}
/* every root draw with a page open: the spacing of the draws (how smooth anything that moves can be), growing or not */
static void glass_time(const struct ctx *c, u32 grow)
{
    struct state *st;
    void *t = timer_of(c);
    u32 now, gap;
    if (!c->probe || !(st = state_of(c)) || !t) return;
    st->g_magic = GLASS_MAGIC;
    now = c->tick(t);
    if (st->g_open_draws) {
        gap = c->elapsed(t, st->g_last_t, now, 0);
        if (gap < 2000000u) {
            if (!st->g_gap_n || gap < st->g_gap_min) st->g_gap_min = gap;
            if (gap > st->g_gap_max) st->g_gap_max = gap;
            st->g_gap_sum += gap;
            st->g_gap_n++;
            if (grow < 256 && st->g_grow_n && gap > st->g_grow_gap_max) st->g_grow_gap_max = gap;
        }
    }
    st->g_last_t = now;
    st->g_open_draws++;
    if (grow < 256) st->g_grow_n++, st->g_grow_e = grow;
}

/* the focal lengths slide when the selection changes, as the iPhone's zoom numbers do: the root's draw draws the column
   for the new selection SLIDE_US long offset from its place (from where the old one was, eased out to 0); the viewfinder
   itself changes at once (the camera's). -> the offset now (px, signed); 0 in movie mode (nothing drawn there) */
static s32 slide_off(const struct ctx *c, const struct r2 *d)
{
    void *t = timer_of(c);
    u32 sel, w = c->ram[R_SLIDE], e, g, r;
    s32 o = (s32)(w >> 16 & 0xffff) - (s32)((w >> 16 & 0x8000) << 1), cur = 0;
    if (c->is_movie() || !t) { c->ram[R_SLIDE] = w & SL_BITS; return 0; }
    sel = c->crop_shown();
    if (sel > 2) sel = 0;
    if (!(w & 4)) { c->ram[R_SLIDE] = (w & SL_BITS) | 4 | sel; return 0; }
    if (o) {                                    /* sliding: what is left of its way */
        e = c->elapsed(t, c->ram[R_SLIDE_T], c->tick(t), 0);
        if (e < SLIDE_US) {
            g = 256 - udiv(e << 8, SLIDE_US, &r);
            cur = o * (s32)(g * g * g >> 16) >> 8;
        }
    }
    if ((w & 3) != sel) {                       /* a new selection: from where the column is now */
        o = clamp_s(((s32)(w & 3) - (s32)sel) * d->crop_step + cur, -2 * d->crop_step, 2 * d->crop_step);
        c->ram[R_SLIDE] = (w & SL_BITS) | 4 | sel | (u32)(o & 0xffff) << 16;
        c->ram[R_SLIDE_T] = c->tick(t);
        return o;
    }
    if (o && !cur) c->ram[R_SLIDE] = (w & SL_BITS) | 4 | sel;   /* over */
    return cur;
}

/* the photo / video knob's offset from its place (signed px), as the focal lengths' slide: from where it was to the mode
   now (its own bits of R_SLIDE; the same tick: the two never slide together, the focal lengths are not drawn in movie mode) */
static s32 slider_off(const struct ctx *c)
{
    void *t = timer_of(c);
    u32 w = c->ram[R_SLIDE], mv = c->is_movie() ? SL_MOVIE : 0, e, g, r;
    s32 o = (s32)(s8)(w >> 8 & 0xff), cur = 0;
    if (!t) return 0;
    if (!(w & SL_KNOWN)) { c->ram[R_SLIDE] = (w & ~SL_BITS) | SL_KNOWN | mv; return 0; }
    if (o) {
        e = c->elapsed(t, c->ram[R_SLIDE_T], c->tick(t), 0);
        if (e < SLIDE_US) {
            g = 256 - udiv(e << 8, SLIDE_US, &r);
            cur = o * (s32)(g * g * g >> 16) >> 8;
        }
    }
    if ((w & SL_MOVIE) != mv) {             /* the mode changed: from where the knob is now */
        o = clamp_s((mv ? -SLIDER_STEP : SLIDER_STEP) + cur, -SLIDER_STEP, SLIDER_STEP);
        c->ram[R_SLIDE] = (w & ~SL_BITS) | SL_KNOWN | mv | (u32)(o & 0xff) << 8;
        c->ram[R_SLIDE_T] = c->tick(t);
        return o;
    }
    if (o && !cur) c->ram[R_SLIDE] = (w & ~SL_BITS) | SL_KNOWN | mv;
    return cur;
}
/* the switch: the track, the knob where it is, the mode's word in yellow once it has stopped. -> drawn (else apple-live.ts
   draws its static switch image) */
static u32 draw_slider(const struct ctx *c, const struct r2 *d, u8 *s, s32 off)
{
    u32 mv = c->is_movie() ? 1u : 0u;
    if (!d->sl_track.id || !d->sl_knob.id || d->sl_step != SLIDER_STEP) return 0;
    if (!image_at(c, s, &d->sl_track)) return 0;
    image(c, s, &d->sl_knob, d->sl_knob.x, d->sl_knob.y + (mv ? SLIDER_STEP : 0) + off, 0);
    if (!off) image_at(c, s, &d->sl_on[mv]);
    return 1;
}

/* under the views: the mode button; -> what of the right side the root's draw draws (bit 0 crop, 1 more, 2 photo / video;
   bits 16..31 the focal lengths' offset, signed) */
static u32 draw_under(const struct ctx *c, u8 *ctrl, u8 *s)
{
    const struct r2 *d = data_of(c);
    u32 open = c->ram[R_OPEN], ok = 0, sl = 0;
    s32 m;
    struct state *ps;
    s32 off;
    if (!d) return 7;
    part(c, P_MODE);                            /* the switch's pieces are the mode side's in the frame record, not the part before */
    {   /* the photo / video switch, here (as the root's draw would draw it: nothing open, not recording) */
        s32 so = slider_off(c);
        if (open == OPEN_NONE && !recording(c, ctrl) && draw_slider(c, d, s, so)) sl = 1;
    }
    off = slide_off(c, d);
    c->ram[R_SLIDE_OFF] = (u32)off;
    if (open == OPEN_NONE && !recording(c, ctrl) && (m = mode_letter(ctrl, c->program(c->settings(c->app())))) >= 0) {
        u32 have, word;
        mode_before(c, s, &have, &word);
        ok = image_at(c, s, &d->mode);
        if (ok) mode_after(c, s, have, word);
        ok &= image_or_write(c, s, &d->letter[m]);     /* the letter by the camera's request when its blend fails */
    }
    /* the mode button takes a touch only when it was drawn (not when apple-blit could not draw it) */
    if (ok) c->ram[R_OK] |= OK_MODE; else c->ram[R_OK] &= ~OK_MODE;
    if ((ps = state_now(c)) != 0) { ps->under = 0x80u | (open == OPEN_NONE ? 7u : 0u) | (ok ? 8u : 0u); ps->part = P_OTHER; }
    return (open == OPEN_NONE ? (sl ? 3u : 7u) : 0u) | (u32)(off & 0xffff) << 16;   /* the focal lengths too only with
                                                   nothing open; the switch the root's only when not drawn here */
}

/* over the views: the left column's readings, then the panel or the grid */
static void draw_over(const struct ctx *c, u8 *ctrl, u8 *s)
{
    const struct r2 *d = data_of(c);
    u32 open = c->ram[R_OPEN], g, ok = 0, grow = anim_now(c, open), page = open;
    struct info n;
    if (!d || !shown(view_of(ctrl, 0)) || (recording(c, ctrl) && !rec_open(open))) {
        if (open) set_open(c, OPEN_NONE, NO_FOCUS);
        if (c->ram[R_ANIM] & ANIM_CLOSE) c->ram[R_ANIM] = 0;
        frame_end(c, ctrl, s);
        return;
    }
    if (!open) page = anim_shut(c, &grow);      /* a page closing is drawn as it was, shrinking (nothing of it is live) */
    if (page == OPEN_GRID) {
        g = gates_of(c, ctrl, &n);
        draw_column(c, d, ctrl, s, c->program(n.settings));
        if (grow < 256 && !anim_under(c, d, s, d->pg)) grow = 256;
        if (grow == 256 && open) glass_look(c, d, s, open);
        if (open || grow < 256) ok = draw_grid(c, d, ctrl, s, &n, g);
    } else {
        u8 *settings = c->settings(c->app());
        draw_column(c, d, ctrl, s, c->program(settings));
        if (page && grow < 256 && !anim_under(c, d, s, anim_region(d, page))) grow = 256;
        if (open && grow == 256) glass_look(c, d, s, open);
        if (open || grow < 256) {
            if (is_ruler(page)) ok = draw_panel(c, d, ctrl, s, settings, page);
            else if (is_strip(page)) ok = draw_strip(c, d, s, settings, page);
            else if (page == OPEN_CUST) ok = draw_cust(c, d, s);
        }
    }
    /* open counts only once drawn: what was not drawn closes, and its touches and keys are the camera's again */
    if (open && ok) c->ram[R_OK] |= OK_OPEN;
    else if (open) set_open(c, OPEN_NONE, NO_FOCUS);
    if (!open && page && (!ok || grow == 256)) c->ram[R_ANIM] = 0, page = 0;     /* a closing page not drawn ends there */
    {   /* held upright (the more and mode buttons too) */
        u32 right = open == OPEN_NONE && !page && right_shown(ctrl, view_of(ctrl, 0));     /* not over a closing page */
        turn_items(c, d, s, page == OPEN_GRID && ok, right && !c->is_movie(), right);
    }
    if (page && ok && grow < 256) anim_draw(c, s, anim_region(d, page), (const u32 *)c->ram[R_ABUF], grow);
    if (open && ok) glass_time(c, grow);
    frame_end(c, ctrl, s);
}

u32 aptouch(const struct ctx *c, u32 which, u8 *a, u8 *b)
{
    if (c->magic != MAGIC) return 0;
    switch (which) {
    case 0: return on_touch(c, a, b);
    case 2: case 3: case 4: on_picture(c, which, a, b); return 0;
    case 5: return draw_under(c, a, b);
    case 6: draw_over(c, a, b); return 0;
    case 7: { u32 o = c->ram[R_OPEN]; return (o == OPEN_GRID ? 1u : 0u) | (o != OPEN_NONE && o != OPEN_GRID ? 2u : 0u); }
    case 8: return on_key(c, (u32)a, (const u32 *)b);
    case 9: return on_fast(c, (const u32 *)a);
    case 10: on_tick(c, a); return 0;
    case 11: return draw_frame(c, a, b);
    case 12: return draw_target(c, a, b);
    case 13: return movie_item(c, (u32)a) ? 1u : 0u;
    case 14: return draw_level(c, a, b);
    default: return 0;
    }
}
