/* SPDX-License-Identifier: GPL-2.0-only
 *
 * GR Mod: pre-flash (TTL) flash metering for the Ricoh GR IV with a GF-2 class flash, firmware 1.20. Second version
 * (after the first round on the camera), with the changes of the later rounds (README.md, "Camera rounds").
 *
 * What the camera does by itself (README.md): the body sets the GF-2's output from the focus distance,
 *   X = Dv + Av - (Sv - 5) + compensation,  A0 = 8 X + 52,  Dv = 2 log2(distance in metres)   (0x5369ceb8, 0x536a50b8).
 * In the two flash modes with red-eye reduction it also fires one small emission (output level 0x40) before the picture.
 *
 * What this adds, only when that pre-emission fires: the live view frame that catches the pre-emission is compared
 * with the frame before it, and the distance term is replaced by what the comparison says.
 *
 *   r   = (flash-lit part of the frame, pre-emission minus before) / (whole frame before), both green block sums less black
 *   Dv' = (P - 52) / 8 + Tv_lv - Ev - log2 r
 *
 * P is the pre-emission's output level, Tv_lv = log2(1 s / live view exposure time), Ev the scene brightness the camera's
 * own live view AE measured (exposure record + 0x140, Bv + 5).  Why: the pre-emission adds r times what the scene gives
 * the live view frame in its exposure time, so by itself it exposes like a scene of Ev + log2 r for that time; the level
 * that exposes the picture correctly follows with the camera's own formula above, and the picture's aperture and ISO, the
 * flash compensation and the ND filter keep working through it.  No constant of this module's own is involved.
 *
 * "The flash-lit part": rows are used only if the pre-emission reached them (the live view sensor reads rows one after
 * another, a short exposure catches the emission in a band); of the blocks in those rows the quarter that gained most
 * counts.  That is the nearest thing in the frame, which is what a flash must not burn out.
 *
 * The result is used only if everything is in order (FLAG bits below); otherwise the camera's distance stays.  It may
 * lower the distance term by at most 6 EV and raise it by at most 2 EV.  Where the camera has no distance (10 m or more;
 * third round: "30 m" with the subject at 0.8 m, ISO 10000, 4 EV less was still some 6 EV too much) there is no lower limit.
 *
 * The frame's raw block sums (result at data set + 8, pointer at + 0x1400C), as the camera's converter 0x5391f1d4 and
 * 0x5368c238 read them: per row of blocks, `columns` words of block luminance, then per block four words: pixel count,
 * red sum, green sum, blue sum.  Black levels per pixel: four u16 at result + 0x14010.
 *
 * Six hooks call `flttl`:
 *   which 0, a = live view exposure object: after the camera's per-frame live view AE (0x5368b3d0).
 *   which 1: right before the pre-emission pulse (0x53797070).
 *   which 2: the release plan adds its "free live view" step (0x5368774c); returns the step's delay in ms (150 in the
 *            red-eye modes with a GF-2, so that the frame with the pre-emission still arrives).
 *   which 3, a = flash status byte about to be stored (0x53a9b70c); returns the byte to store ("not ready" while the
 *            GF-2 recharges after the pre-emission is not taken for 600 ms, as in the probe, or the picture's flash is
 *            cancelled).
 *   which 4, a = X (float bits), b = the flash calculation object: after 0x5369ceb8 (called at 0x536a5198); returns X.
 *   which 5, a = output level about to be put into the flash data, b = flash state (0xA = red-eye pre-emission), at
 *            0x536a562c; returns the level.  The pre-emission is set to what the camera's own formula gives for the
 *            focus distance at the live view's sensitivity, half an EV less, so that the live view frame does not clip.
 * More than 0.8 s after a pre-emission the first frame hook writes the shot's numbers (struct log) to "C:\FTxxxxxx.BIN",
 * followed by the three frames' block values (pre, fl, other: MAX_BLOCKS words each) for replaying the shot.
 *
 * Version 10, face first (README.md, "Face and subject"): with every frame kept before the pulse the module also takes a
 * target box: the camera's selected face, else the largest face of its face table (both from the camera's AE settings
 * snapshot, FS = [object + 0x20], as its face-weighted metering 0x5369afb0 / 0x53699920 reads them), else the box of
 * GR Mod's subject recognition (ctx->subject, its fixed counters).  Each is read twice and used only when both reads agree.
 * When there is a box and the blocks under it show the pre-emission, Dv' is measured there (face()); otherwise, and
 * always when there is no box, the quarter rule above is used unchanged.  The limits and validity tests after it are the
 * same for both.
 *
 * Soft float, position independent, no data sections, no library calls; `flttl` at offset 0.
 */
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef int s32;
typedef unsigned long long u64;
typedef long long s64;
#ifdef FLTTL_HOST /* host test build: pointers are 8 bytes; pointer fields sit at twice the camera's offsets */
typedef unsigned long uptr;
#define P(o) (2 * (o))
#define RAW_POINTER 0x14010
#define BLACKS 0x14020
#else
typedef u32 uptr;
#define P(o) (o)
#define RAW_POINTER 0x1400c
#define BLACKS 0x14010
#endif

struct ctx {
    uptr magic;
    uptr *slot;                             /* RAM word, zero at start-up */
    void *(*alloc)(u32);                    /* operator new */
    u8 *(*timer_holder)(void);              /* + 0xC: elapsed timer */
    u32 (*tick)(void *);                    /* raw count of the timer */
    u32 (*elapsed)(void *, u32, u32, u32);  /* (timer, earlier, later, 0) -> microseconds */
    u8 *(*flash_holder)(void);              /* + 0x10: flash data manager */
    u8 *(*file_holder)(void);               /* + 0x14: file service */
    u8 *(*ae_holder)(void);                 /* + 8: exposure record */
    u8 *(*settings_holder)(void);           /* + 4: shooting settings */
    u32 (*flash_mode)(void *);              /* of the settings: 1 and 3 are the modes with red-eye reduction */
    const volatile u32 *subject;            /* subject recognition's counters (struct pl_static), 0 = not built in: never read */
};

#define VERSION 10
#define LOG_MAGIC 0x4c545247u /* "GRTL" */
#define MAX_BLOCKS 4096u
#define MAX_ROWS 128u
#define BANDS 8
#define BINS 32
#define HOLD_READY_US 600000u
#define FREE_DELAY_MS 150
#define MEASURE_US 140000u     /* frames this long after the pulse are looked at */
#define PRE_AGE_US 100000u     /* the frame before must be this recent */
#define USE_US 1200000u        /* the result is used this long after the pulse (the picture's flash data is filled well within) */
#define LOWER_Q8 (6 * 256)     /* limits against the camera's distance term */
#define FAR_Q8 1700            /* the camera's distance term from here (10 m) is no measure: no lower limit */
#define FAR_MM 20000u          /* a focus distance beyond this is "none" (the camera gave 0x1FFFFFE2 mm, 30 m as the term) */
#define UNKNOWN_MM 2000u       /* the pre-emission level is then made for this distance */
#define RAISE_Q8 (2 * 256)
#define BIAS_Q8 0              /* added to the result; for tuning */
#define PRE_LEVEL 0x40
#define PRE_MIN 20             /* weakest pre-emission asked for.  8 was too weak to be seen when the focus distance was wrong
                                  (fourth round: 87 mm); 18 to 23 measured right at 0.3 to 0.6 m */
#define PRE_HEADROOM 4         /* in output steps of 1/8 EV: below "correctly exposed at the focus distance" */
#define FULL 2976u             /* a block counts as clipped from this green mean above black: 3/4 of 3969, the largest block mean the
                                  camera's frames showed (the first version's 2176 called half of all blocks clipped) */
#define GRID 8

/* The target box (version 10).  FS = [live view exposure object + 0x20], the AE's settings snapshot: */
#define FS_POINTER 0x20
#define FS_SELECTED 0x594      /* the selected face, 60 bytes, {width, height, x, y} first (0x536a7bc0) */
#define FS_SELECTED_ON 0x5cc   /* the AE uses the selected face when this word is not 0 (0x536a7c08) */
#define FS_TABLE 0x144         /* the face table (0x536a7c20) ... */
#define FS_ENTRY 60u           /* ... of 60-byte entries ... */
#define FS_ENTRIES 10u         /* ... ten of them (0x536a7c30 returns 9, the last index) ... */
#define FS_VALID 0x38          /* ... used when this word of the entry is not 0 */
/* FS + 0x17C, which 0x536a7c28 reads ("count" in the 1.11 notes), is the first entry's + 0x38: when it is 0 the AE takes
   no face from the table at all (0x5369afb0); the same here */
#define FS_FACE_AE 0x39c       /* byte (0x536a78c4), for the record */
#define FS_FOCUS 0x11e         /* u16 (0x536a77d4): the AE takes no face when (byte) (this - 2) <= 1 */
#define FS_3B2 0x3b2           /* u16 (0x536a7964), for the record only: see README.md */
#define UI_W (720u << 12)      /* box coordinates: 1/4096 of the 720 x 480 screen */
#define UI_H (480u << 12)
/* struct pl_static of subject recognition (tools/gr4v120/afplain/runtime/runtime.c), word indexes */
#define PL_ROI 33              /* + 0x84: {width, height, x, y}, as the face boxes */
#define PL_GATED 39            /* + 0x9C: 255 = the network had no answer (the centre box) */
#define PL_BOX_ID 41           /* + 0xA4 */
#define PL_BOX_TICK 42         /* + 0xA8: 0 = no box from the latest half-press */
#define PL_USED_ID 43          /* + 0xAC: the box the camera's AF took */
#define SUBJECT_US 8000000u    /* a subject box is taken for this long after the module first saw its id ... */
#define SUBJECT_GAP_US 1000000u /* ... with no gap between the frames that saw it longer than this */
/* The face measurement */
#define FACE_C_Q8 2431         /* C of the formula without Ev, per pixel (indoor records, beta 0.75) */
#define FACE_BETA 192          /* beta in 1/256 */
#define FACE_BIAS_Q8 0         /* added to the face result; for tuning */
#define FACE_MIN_PIXEL 4       /* a box must have gained this much per pixel, in counts */
#define UNI_BINS 96            /* uniform(): 1/16 EV bins of the blocks' ratios (6 EV), the last taking what is more ... */
#define UNI_FIRST 3            /* ... and windows from 3/16 EV: a smaller common change is less than 0.2 EV of error */
#define MAIN_MIN 0             /* lowest main flash level (A0) when this module set X; 0 = off */

#define SRC_SELECTED 1
#define SRC_TABLE 2
#define SRC_SUBJECT 3
/* tgt_why: why a source was not taken */
#define W_NO_FS 0x001          /* FS pointer 0 or not aligned */
#define W_FS_TORN 0x002        /* the two reads of FS differed */
#define W_FOCUS 0x004          /* the focus mode is one in which the camera's AE takes no face */
#define W_SELECTED_BAD 0x008   /* a selected face, but outside the screen */
#define W_SELECTED_SUBJECT 0x010 /* the selected face is subject recognition's box (it is offered as one): judged as that */
#define W_TABLE_BAD 0x020      /* the first entry valid, but no valid entry inside the screen */
#define W_PL_ALIGN 0x040       /* ctx->subject not aligned */
#define W_PL_TORN 0x080        /* box id or tick changed while it was read */
#define W_PL_NONE 0x100        /* no box from the latest half-press */
#define W_PL_UNUSED 0x200      /* the camera's AF did not take the box */
#define W_PL_GATED 0x400       /* the network had no answer */
#define W_PL_BAD 0x800         /* box outside the screen */
#define W_PL_OLD 0x1000        /* box older than SUBJECT_US, or a gap of more than SUBJECT_GAP_US since a frame saw it */
#define W_PL_UNSTABLE 0x2000   /* the box was not read the same in the frame before */
/* face_void: why the face measurement was not used */
#define V_NONE 0x01            /* no target */
#define V_NOT_MEASURED 0x02    /* no frame before (or after) to compare */
#define V_ROWS 0x04            /* less than half of the box's rows reached by the pre-emission */
#define V_FEW 0x08             /* fewer than 4 blocks left */
#define V_CLIPPED 0x10         /* more than half of the box's blocks clipped */
#define V_EMPTY 0x20           /* a sum, a pixel count or a gain was 0 */
#define V_NOT_SEEN 0x40        /* the box gained less than 1/8 of the scene (or of the box), or less than 4 per pixel */
#define V_INVALID 0x80         /* a test common to both ways failed (exposure, time, Ev, frame age), or the quarter rule found a sum of 0 */
#define V_SIGNED 0x100         /* around the box, gain with its sign less than half the gain: movement, not a pre-emission */
#define V_OLD_TARGET 0x200     /* compared with a frame after, and the target's frame was older than PRE_AGE_US */
#define V_SPREAD 0x400         /* less than half of the blocks used gained a quarter of their mean (exactly half passes): a local change */
#define V_AMBIENT 0x800        /* the quarter rule saw no pre-emission, and the box did not gain clearly more than its own level and
                                  the rest of the frame: the scene changed, not a pre-emission */

#define F_PRE 0x001u          /* a frame before the pulse was there */
#define F_MEASURED 0x002u     /* a frame after the pulse was compared */
#define F_VALID 0x004u        /* the comparison gave a usable Dv */
#define F_APPLIED 0x008u      /* X was changed */
#define F_SATURATED 0x010u    /* more than a quarter of the counted blocks were clipped: 1 EV taken off */
#define F_EXPOSURE 0x020u     /* live view exposure time differed between the two frames, or the gain by more than a quarter */
#define F_NO_RESPONSE 0x040u  /* the pre-emission added less than 1/8 of the scene (counted blocks, or all blocks of the lit rows),
                                 or reached less than an eighth of the rows */
#define F_SHORT 0x080u        /* live view exposure time out of 2..200 ms */
#define F_EV 0x100u           /* scene Ev out of -3..18 */
#define F_LOWER 0x200u        /* limited: lowered by 6 EV */
#define F_RAISE 0x400u        /* limited: raised by 2 EV */
#define F_OLD_PRE 0x800u      /* the frame before the pulse was older than 100 ms */
#define F_EMPTY 0x1000u       /* a sum was zero */
#define F_AFTER 0x4000u       /* compared with a frame after the pre-emission (the frame before was old, or exposed differently) */
#define F_FAR 0x2000u         /* the camera had no usable distance (10 m or more): the measurement is taken without a lower limit */
#define F_FACE 0x8000u        /* version 10: the result is the target box's (face()), not the quarter's */
#define F_MAIN_MIN 0x10000u   /* X was raised so that A0 is at least MAIN_MIN */
#define F_FACE_CLIPPED 0x20000u /* more than a quarter of the box's blocks clipped: 1 EV taken off the box's result */
#define F_UNIFORM 0x40000u    /* the frame with the pre-emission changed as a whole (uniform()): the live view's exposure was still
                                 settling, which the gain the frame reports does not always show; F_EXPOSURE is set with it */
#define F_OTHER_UNIFORM 0x80000u /* the same for the frame after it: the exposure was settling, the frame before is not to be
                                    trusted either: neither way is used (F_VALID cleared, the camera's own output) */
#define KEEP_X (F_APPLIED | F_LOWER | F_RAISE | F_FAR | F_MAIN_MIN) /* set by hook 4 */

struct log {
    u32 magic, version, size;
    u32 pulses, files, applied;
    u32 pulse_tick, pulse_to_write_us;
    u32 flags;
    u32 pre_level;                  /* as put into the flash data (before the accessory side's own correction) */
    u32 pre_sent;                   /* flash data manager + 0x84 at the pulse */
    u32 distance_mm;
    u32 columns, rows, count0;      /* count0: pixel count of the first block */
    u32 black;                      /* green black level used, per pixel */
    u32 blacks[2];                  /* the four u16 as stored */
    u32 pre_t_us, pre_gain, fl_t_us, fl_gain, base_gain;
    u32 pre_age_us, fl_after_us, frames_after;
    u32 n_all, n_lit, f_n, saturated;
    u32 a_sum[2], f_sum[2], fl_total[2]; /* low, high */
    u32 max_gain, max_green;        /* largest block gain; largest block green sum (with black) in the flash frame */
    u32 ev_bits, rec64_bits, av_lv_bits, bv_set_bits;
    s32 tv_q8, ev_q8, lr_q8, dv_q8, dv_stock_q8, delta_q8;
    u32 x_in_bits, x_out_bits;
    u32 band_pre[BANDS], band_fl[BANDS]; /* green less black, >> 8, per eighth of the rows */
    u8 flash_at_pulse[32], flash_at_write[32]; /* flash data manager + 0x6C.. */
    u32 record[8];
    u32 held, held_first_us;
    /* version 6 */
    u32 l_sum[2];                   /* gain of all blocks in the lit rows (f_sum is its largest quarter) */
    s32 pre_x_q8;                   /* X the pre-emission level was made from; 0 = by the distance steps */
    u16 grid_pre[GRID * GRID], grid_fl[GRID * GRID]; /* green less black per cell of the frame, >> 13: before, with the pre-emission */
    /* version 9 */
    u32 x_after_us;                 /* the first time X was asked for after the pulse */
    u32 ref_after_us;               /* F_AFTER: when the frame compared with came */
    /* version 10: the target, as taken from the last frame before the pulse */
    u32 tgt_src;                    /* 0 none, 1 the camera's selected face, 2 the largest face of its table, 3 subject recognition */
    u32 tgt_why;                    /* W_ bits */
    u32 tgt_box[4];                 /* width, height, x, y in 1/4096 of the 720 x 480 screen */
    u32 fs_faces, fs_face_ae, fs_focus, fs_3b2; /* valid entries of the table; FS + 0x39C (byte), + 0x11E (u16), + 0x3B2 (u16; README.md) */
    u32 subj_id, subj_used, subj_gated, subj_age_ms; /* as read; 0 without subject recognition */
    /* the measurement in the box */
    u32 box_c0, box_r0, box_c1, box_r1; /* block columns and rows, inclusive */
    u32 box_n, box_lit, box_clipped; /* blocks in the box; of them in lit rows; of those clipped (left out) */
    u32 box_d[2];                   /* gain of the blocks used, both frames after the pulse (fl and other) */
    u32 box_dfl[2];                 /* the same, fl only */
    u32 box_pre[2];                 /* the same blocks before the pulse */
    s32 dv_face_ev_q8;              /* Dv' from the box with the formula above (r = box gain / whole frame before) */
    s32 dv_face_k_q8;               /* Dv' from the box without Ev: (P - 52) / 8 - Av_lv + 0.75 g - log2 F + C */
    s32 dv_quarter_k_q8;            /* the formula without Ev on the quarter rule's F (record only, before its clip rule) */
    s32 dv_quarter_q8;              /* the quarter rule's Dv' (dv_q8 is the one used) */
    u32 path;                       /* 0 none valid, 1 the quarter rule, 2 the box */
    u32 face_void;                  /* V_ bits */
    u32 fl_index, other_index;      /* frames after the pulse (0 = first); other_index 0xFFFFFFFF = none */
    u32 other_t_us, other_gain;
    u32 main_min;                   /* MAIN_MIN of this build */
    u32 box_sig[2];                 /* gain with its sign around the box (2 blocks more each side), 64-bit two's complement */
    u32 box_pos[2];                 /* the same, positive blocks only */
    u32 tgt_age_us;                 /* the target's frame before the pulse */
    u32 box_spread;                 /* of the blocks used (box_lit - box_clipped), those that gained at least a quarter of their mean */
    u32 amb_sig[2];                 /* outside the box (2 blocks more each side), blocks not clipped: gain with its sign (64-bit two's complement) */
    u32 amb_pre[2];                 /* the same blocks before the pulse */
    u32 spread_d[2], spread_pre[2]; /* gain and level before of the blocks counted in box_spread: F and A_box come from these */
};

struct fs_read {       /* what is read of FS; twice, compared */
    u32 selected_on, selected[4], face_ae, focus, f3b2;
    u32 valid[FS_ENTRIES], entry[FS_ENTRIES][4];
};

struct state {
    struct log log;
    u32 pending;       /* a pre-emission fired and its file is not written yet */
    u32 pre_cmd;       /* pre-emission level chosen by hook 5 for this shot, 0 = none */
    u32 have_pre, pre_tick, pre_t_us, pre_gain, pre_base, pre_av_bits, pre_columns, pre_rows;
    s32 pre_x_q8;
    u32 pre_sum[2];
    u32 best[2];       /* largest whole-frame green of the frames after the pulse */
    u32 fl_index, fl_columns, fl_rows, after_done;
    u32 row_gain[MAX_ROWS], count[BINS], clipped[BINS], sum_lo[BINS], sum_hi[BINS], band_pre[BANDS], band_fl[BANDS]; /* scratch */
    u32 cell_pre[GRID * GRID], cell_fl[GRID * GRID];
    /* version 10 */
    u32 q_flags;       /* flags as the quarter rule left them (face() starts from these) */
    u32 measured;      /* measure() has run for this pulse */
    u32 have_other, other_total[2];
    u32 seen_id, seen_age, seen_last, seen_old; /* the subject box id seen, for how long (us), the last frame that saw it; seen_old: too old */
    u32 pl_have_last, pl_last[6]; /* id, tick and box of the frame before */
    u32 tgt_tick, tgt_old; /* the target's frame; older than PRE_AGE_US before the pulse */
    u32 tgt_src, tgt_why, tgt_box[4], fs_faces, fs_face_ae, fs_focus, fs_3b2, subj_id, subj_used, subj_gated, subj_age_ms; /* the last frame's */
    struct fs_read fs_a, fs_b;
    u32 face_row[MAX_ROWS];
    u32 pre[MAX_BLOCKS];
    u32 fl[MAX_BLOCKS]; /* the frame with the pre-emission: green less black, bit 31 = clipped */
    u32 other[MAX_BLOCKS]; /* the frame next to it (the emission can span two frames): the same; must follow fl (one write) */
    u32 uni_hist[UNI_BINS + 1]; /* uniform()'s bins: here rather than on the hook's stack */
};

/* the compiler reads memory again after this (nothing kept in registers across it) */
#define FRESH() __asm__ volatile("" ::: "memory")
#ifdef FLTTL_HOST
#define STORE_ORDER() __asm__ volatile("" ::: "memory")
static void (*host_between_reads)(void); /* host test: changes memory between the two reads */
#define BETWEEN_READS() do { if (host_between_reads) host_between_reads(); } while (0)
#else
#define BETWEEN_READS() do { } while (0)
/* the two stores hook 4 (another task) reads, in this order (gen.py checks the compiled order) */
#define STORE_ORDER() __asm__ volatile("dmb" ::: "memory")
#endif

#ifdef LOG_BYTES
typedef char flags_and_dv_where_gen_py_looks[__builtin_offsetof(struct log, flags) == 0x20 && __builtin_offsetof(struct log, dv_q8) == 0xb4 ? 1 : -1];
typedef char log_size_is_as_generated[sizeof(struct log) == LOG_BYTES ? 1 : -1];
#endif

static u32 rd32(const u8 *p, u32 o) { return *(const u32 *)(p + o); }
static u8 *rdp(const u8 *p, u32 o) { return (u8 *)*(const uptr *)(p + o); }
static void copy(u8 *d, const u8 *s, u32 n) { while (n--) *d++ = *s++; }
static u32 clz32(u32 x) { return (u32)__builtin_clz(x); }

/* log2(value) in 1/256; value = hi : lo, 0 gives 0 */
static s32 log2q8(u32 hi, u32 lo)
{
    u32 m, z, frac = 0, i;
    s32 n;
    if (hi) {
        z = clz32(hi);
        n = 63 - (s32)z;
        m = z ? (hi << z) | (lo >> (32 - z)) : hi;
    } else {
        if (!lo) return 0;
        z = clz32(lo);
        n = 31 - (s32)z;
        m = lo << z;
    }
    for (i = 0; i < 8; i++) { /* m is 1.x in Q31; square it, a bit of the fraction per step */
        u64 sq = (u64)m * m;
        if (sq >> 63) {
            frac = frac << 1 | 1;
            m = (u32)(sq >> 32);
        } else {
            frac <<= 1;
            m = (u32)(sq >> 31);
        }
    }
    return n * 256 + (s32)frac;
}

/* n / d, d not 0 (no library, and no divide instruction assumed) */
static u32 udiv(u32 n, u32 d)
{
    u32 q = 0, r = 0, i;
    for (i = 32; i-- > 0;) {
        r = r << 1 | ((n >> i) & 1u);
        if (r >= d) {
            r -= d;
            q |= 1u << i;
        }
    }
    return q;
}

/* IEEE single -> value * 256, rounded toward zero, saturated */
static s32 f2q8(u32 b)
{
    u32 e = (b >> 23) & 255, m = (b & 0x7fffffu) | 0x800000u;
    s32 shift = (s32)e - 142, v;
    if (e == 0) return 0;
    if (shift > 7) v = 0x7fffffff;
    else if (shift >= 0) v = (s32)(m << shift);
    else if (shift > -32) v = (s32)(m >> -shift);
    else v = 0;
    return b >> 31 ? -v : v;
}

/* value / 256 -> IEEE single */
static u32 q8tof(s32 q)
{
    u32 a = q < 0 ? (u32)-q : (u32)q, n, m;
    if (!a) return 0;
    n = 31 - clz32(a);
    m = n <= 23 ? a << (23 - n) : a >> (n - 23);
    return (q < 0 ? 0x80000000u : 0) | (n + 119) << 23 | (m & 0x7fffffu);
}

static void save(const struct ctx *c, struct state *s, u8 *timer, u32 now)
{
    char name[16];
    u32 i, v, handle = 0;
    u8 *fs, *record, *holder, *flash;
    struct log *g = &s->log;

    holder = c->flash_holder();
    flash = holder ? rdp(holder, P(0x10)) : 0;
    if (flash) copy(g->flash_at_write, flash + 0x6c, 32);
    holder = c->ae_holder();
    record = holder ? rdp(holder, P(8)) : 0;
    if (record) {
        g->record[0] = rd32(record, 0xd0); /* Tv, Av, Sv of the picture */
        g->record[1] = rd32(record, 0xd4);
        g->record[2] = rd32(record, 0xd8);
        g->record[3] = rd32(record, 0xe4); /* flash compensation term */
        g->record[4] = rd32(record, 0x84); /* the camera's distance term */
        g->record[5] = rd32(record, 0x140);
        g->record[6] = rd32(record, 0x584);
        g->record[7] = (u32)record[0xba] | (u32) * (u16 *)(record + 0x3e) << 16;
    }
    g->pulse_to_write_us = c->elapsed(timer, g->pulse_tick, now, 0);

    name[0] = 'C'; name[1] = ':'; name[2] = '\\'; name[3] = 'F'; name[4] = 'T';
    v = g->pulse_tick >> 8;
    for (i = 0; i < 6; i++) {
        u32 d = (v >> (20 - 4 * i)) & 15;
        name[5 + i] = (char)(d < 10 ? '0' + d : 'A' + d - 10);
    }
    name[11] = '.'; name[12] = 'B'; name[13] = 'I'; name[14] = 'N'; name[15] = 0;

    holder = c->file_holder();
    fs = holder ? rdp(holder, P(0x14)) : 0;
    if (!fs) return;
    {
        const u8 *vt = rdp(fs, 0);
        u32 (*open)(u8 *, const char *, u32, u32 *, u32) = (u32 (*)(u8 *, const char *, u32, u32 *, u32))rdp(vt, P(0x20));
        u32 (*write)(u8 *, u32, const void *, u32, u32) = (u32 (*)(u8 *, u32, const void *, u32, u32))rdp(vt, P(0x2c));
        u32 (*close)(u8 *, u32, u32) = (u32 (*)(u8 *, u32, u32))rdp(vt, P(0x24));
        if (!open(fs, name, 0, &handle, 0)) return;
        write(fs, handle, g, sizeof *g, 0);
        write(fs, handle, s->pre, 3 * 4 * MAX_BLOCKS, 0); /* pre, fl, other, for replaying the shot */
        close(fs, handle, 0);
        g->files++;
    }
}

/* green sum of a block less black, never negative */
static u32 green(const u32 *q, u32 black)
{
    u32 b = black * q[0];
    return q[2] > b ? q[2] - b : 0;
}

/* the frame before the pulse: keep every block's green */
static void keep(struct state *s, const u32 *raw, u32 columns, u32 rows, u32 black)
{
    u32 row, col, *out = s->pre;
    u64 sum = 0;
    for (row = 0; row < rows; row++) {
        const u32 *q = raw + row * 5 * columns + columns;
        for (col = 0; col < columns; col++, q += 4) {
            u32 g = green(q, black);
            *out++ = g;
            sum += g;
        }
    }
    s->pre_sum[0] = (u32)sum;
    s->pre_sum[1] = (u32)(sum >> 32);
    s->pre_columns = columns;
    s->pre_rows = rows;
}

/* a frame after the pulse: its whole green */
static void frame_total(const u32 *raw, u32 columns, u32 rows, u32 black, u32 *out)
{
    u32 row, col;
    u64 total = 0;
    for (row = 0; row < rows; row++) {
        const u32 *q = raw + row * 5 * columns + columns;
        for (col = 0; col < columns; col++, q += 4) total += green(q, black);
    }
    out[0] = (u32)total;
    out[1] = (u32)(total >> 32);
}

/* the frame with the pre-emission: keep every block's green, and whether the block is clipped */
static void take(struct state *s, const u32 *raw, u32 columns, u32 rows, u32 black, u32 full)
{
    u32 row, col, *out = s->fl, max_green = 0;
    for (row = 0; row < rows; row++) {
        const u32 *q = raw + row * 5 * columns + columns;
        for (col = 0; col < columns; col++, q += 4) {
            u32 v = green(q, black) & 0x7fffffffu;
            if (q[0] && q[2] >= full * q[0]) v |= 0x80000000u;
            if (q[2] > max_green) max_green = q[2];
            *out++ = v;
        }
    }
    s->fl_columns = columns;
    s->fl_rows = rows;
    s->log.max_green = max_green;
}

/* A change of the live view's exposure multiplies every block by the same factor; a pre-emission adds light by distance
   and reflectance, so the ratios of the blocks spread.  The ratio frame / frame before of each block that gained at
   least FACE_MIN_PIXEL per pixel, in 1/16 EV bins: when two neighbouring bins from 3/16 EV up hold half of the blocks
   not clipped (or more), the frame as a whole changed.  First 1.21 round: the frames of the exposure still settling
   (shot at once after framing; the reported gain the same in one of them) 73 and 79 %, frames with a pre-emission
   27 % at most; the 8 x 8 grids of 49 earlier valid records 45 % at most.  Not judged with fewer than 64 blocks. */
static u32 uniform(u32 *hist, const u32 *pre, const u32 *x, u32 n, u32 count0)
{
    u32 i, n_ok = 0, best = 0, lift = FACE_MIN_PIXEL * count0;
    for (i = 0; i <= UNI_BINS; i++) hist[i] = 0;
    for (i = 0; i < n; i++) {
        u32 v = x[i] & 0x7fffffffu, p = pre[i], b;
        s32 lr;
        if (x[i] >> 31) continue;
        n_ok++;
        if (!p || v <= p || v - p < lift) continue;
        lr = log2q8(0, v) - log2q8(0, p);
        b = lr < 0 ? 0 : (u32)lr >> 4;
        if (b > UNI_BINS - 1) b = UNI_BINS - 1;
        hist[b]++;
    }
    if (n_ok < 64) return 0;
    for (i = UNI_FIRST; i < UNI_BINS; i++)
        if (hist[i] + hist[i + 1] > best) best = hist[i] + hist[i + 1];
    return best * 2 >= n_ok;
}

/* compare the frame with the pre-emission (s->fl) with the one without (s->pre) */
static void measure(struct state *s, u32 flags, u32 ev_bits)
{
    struct log *g = &s->log;
    u32 *row_gain = s->row_gain, *count = s->count, *clipped = s->clipped, *sum_lo = s->sum_lo, *sum_hi = s->sum_hi;
    u32 columns = s->fl_columns, rows = s->fl_rows, t_us = g->fl_t_us, gain = g->fl_gain;
    u32 row, col, band, acc, i, max_gain = 0, max_row = 0, shift, limit, n_lit = 0, f_n = 0, sat = 0, dg, top, lit_gain = 0;
    const u32 *pre = s->pre, *fl = s->fl;
    u64 f_sum = 0, l_sum = 0;
    s32 tv, ev, lr, lr_all, dv;

    for (band = 0; band < BANDS; band++) g->band_pre[band] = g->band_fl[band] = 0;
    for (i = 0; i < GRID * GRID; i++) s->cell_pre[i] = s->cell_fl[i] = 0;
    band = 0;
    acc = 0;
    for (row = 0; row < rows; row++) {
        u32 rg = 0, bp = 0, bf = 0, cell = band * GRID, cacc = 0;
        for (col = 0; col < columns; col++, pre++, fl++) {
            u32 v = *fl & 0x7fffffffu, d = v > *pre ? v - *pre : 0;
            s->cell_pre[cell] += *pre >> 4;
            s->cell_fl[cell] += v >> 4;
            cacc += GRID;
            while (cacc >= columns && cell < band * GRID + GRID - 1) {
                cacc -= columns;
                cell++;
            }
            rg += d >> 6;
            if (d > max_gain) max_gain = d;
            bp += *pre >> 8;
            bf += v >> 8;
        }
        row_gain[row] = rg;
        if (rg > max_row) max_row = rg;
        g->band_pre[band] += bp;
        g->band_fl[band] += bf;
        acc += BANDS;
        while (acc >= rows && band < BANDS - 1) {
            acc -= rows;
            band++;
        }
    }
    for (i = 0; i < GRID * GRID; i++) {
        u32 x = s->cell_pre[i] >> 9, y = s->cell_fl[i] >> 9;
        g->grid_pre[i] = (u16)(x > 0xffffu ? 0xffffu : x);
        g->grid_fl[i] = (u16)(y > 0xffffu ? 0xffffu : y);
    }

    /* the quarter of the blocks in the lit rows that gained most */
    for (i = 0; i < BINS; i++) count[i] = clipped[i] = sum_lo[i] = sum_hi[i] = 0;
    limit = max_row >> 2;
    /* The bins span 0 .. 8 x the mean gain of the lit rows (or the largest gain, if that is less); what gains more shares
       the top bin.  Spanning 0 .. the largest gain, as before, put nearly every block into bin 0 whenever one block
       (a moving edge at a bright window, a reflection) gained far more than the rest: the "quarter" became all blocks. */
    for (row = 0; row < rows; row++)
        if (max_row && row_gain[row] >= limit) {
            lit_gain += row_gain[row];
            n_lit += columns;
        }
    top = n_lit ? udiv(lit_gain, n_lit) << 9 : 0; /* row_gain is in 1/64 */
    if (!top || top > max_gain) top = max_gain;
    shift = top >> 5 ? 27 - clz32(top) : 0; /* top >> shift < 32 */
    n_lit = 0;
    pre = s->pre;
    fl = s->fl;
    for (row = 0; row < rows; row++, pre += columns, fl += columns) {
        if (row_gain[row] < limit || !max_row) continue;
        n_lit += columns;
        for (col = 0; col < columns; col++) {
            u32 v = fl[col] & 0x7fffffffu, d = v > pre[col] ? v - pre[col] : 0, bin = d >> shift, lo;
            if (bin >= BINS) bin = BINS - 1;
            count[bin]++;
            l_sum += d;
            lo = sum_lo[bin] + d;
            if (lo < d) sum_hi[bin]++;
            sum_lo[bin] = lo;
            if (fl[col] >> 31) clipped[bin]++;
        }
    }
    for (i = BINS; i-- > 0;) {
        if (!count[i]) continue;
        f_n += count[i];
        sat += clipped[i];
        f_sum += (u64)sum_hi[i] << 32 | sum_lo[i];
        if (f_n >= n_lit >> 2) break;
    }

    g->columns = columns;
    g->rows = rows;
    g->pre_t_us = s->pre_t_us;
    g->pre_gain = s->pre_gain;
    g->n_all = columns * rows;
    g->n_lit = n_lit;
    g->f_n = f_n;
    g->saturated = sat;
    g->a_sum[0] = s->pre_sum[0];
    g->a_sum[1] = s->pre_sum[1];
    g->f_sum[0] = (u32)f_sum;
    g->f_sum[1] = (u32)(f_sum >> 32);
    g->fl_total[0] = s->best[0];
    g->fl_total[1] = s->best[1];
    g->l_sum[0] = (u32)l_sum;
    g->l_sum[1] = (u32)(l_sum >> 32);
    g->pre_x_q8 = s->pre_x_q8;
    g->max_gain = max_gain;
    g->ev_bits = ev_bits;

    tv = log2q8(0, 1000000u) - log2q8(0, t_us);
    ev = f2q8(ev_bits);
    lr = log2q8(g->f_sum[1], g->f_sum[0]) - log2q8(0, f_n) - log2q8(g->a_sum[1], g->a_sum[0]) + log2q8(0, g->n_all);
    dv = ((s32)g->pre_level - 52) * 32 + tv - ev - lr + BIAS_Q8;
    if (!(flags & F_PRE)) flags |= F_OLD_PRE;
    /* The gain the live view AE trims from frame to frame (a few percent) does not show in the frames compared: rows the
       pre-emission did not reach came out the same to 1 % while the gain differed by 2.6 to 8.6 % (first round, 4 shots). */
    dg = gain > s->pre_gain ? gain - s->pre_gain : s->pre_gain - gain;
    if (t_us != s->pre_t_us || dg > s->pre_gain >> 2) flags |= F_EXPOSURE;
    if (uniform(s->uni_hist, s->pre, s->fl, columns * rows, g->count0)) flags |= F_EXPOSURE | F_UNIFORM;
    if (t_us < 2000u || t_us > 200000u) flags |= F_SHORT;
    if (!f_n || !(g->f_sum[0] | g->f_sum[1]) || !(g->a_sum[0] | g->a_sum[1])) flags |= F_EMPTY;
    else {
        /* Twice in the second round a frame without the pre-emission passed on the noise of a few blocks (moving edges):
           the lit rows as a whole had gained 5 and 10 % of the scene, where frames with the pre-emission showed 16 % and up. */
        lr_all = log2q8(g->l_sum[1], g->l_sum[0]) - log2q8(0, n_lit) - log2q8(g->a_sum[1], g->a_sum[0]) + log2q8(0, g->n_all);
        if (lr < -3 * 256 || lr_all < -3 * 256 || !(g->l_sum[0] | g->l_sum[1]) || n_lit * 8 < g->n_all) flags |= F_NO_RESPONSE;
    }
    if (ev < -3 * 256 || ev > 18 * 256) flags |= F_EV;
    if (sat * 4 > f_n) {
        flags |= F_SATURATED;
        dv -= 256;
    }
    if (!(flags & (F_OLD_PRE | F_EXPOSURE | F_SHORT | F_EMPTY | F_NO_RESPONSE | F_EV)) && (flags & F_PRE)) flags |= F_VALID;
    g->tv_q8 = tv;
    g->ev_q8 = ev;
    g->lr_q8 = lr;
    g->dv_q8 = dv;
    g->flags = flags;
}

/* ---- version 10: the target box ---- */

/* the frame next to the one with the pre-emission: kept as take() keeps that one */
static void take_other(struct state *s, const u32 *raw, u32 columns, u32 rows, u32 black, u32 full)
{
    u32 row, col, *out = s->other;
    for (row = 0; row < rows; row++) {
        const u32 *q = raw + row * 5 * columns + columns;
        for (col = 0; col < columns; col++, q += 4) {
            u32 v = green(q, black) & 0x7fffffffu;
            if (q[0] && q[2] >= full * q[0]) v |= 0x80000000u;
            *out++ = v;
        }
    }
}

/* {width, height, x, y}: not empty, inside the 720 x 480 screen */
static u32 rect_ok(const u32 *r)
{
    return r[0] && r[1] && r[0] <= UI_W && r[1] <= UI_H && r[2] <= UI_W - r[0] && r[3] <= UI_H - r[1];
}

static void read_fs(const u8 *fs, struct fs_read *f)
{
    const volatile u8 *p = fs;
    u32 i, k;
    f->selected_on = *(const volatile u32 *)(p + FS_SELECTED_ON);
    for (k = 0; k < 4; k++) f->selected[k] = *(const volatile u32 *)(p + FS_SELECTED + 4 * k);
    f->face_ae = p[FS_FACE_AE];
    f->focus = *(const volatile u16 *)(p + FS_FOCUS);
    f->f3b2 = *(const volatile u16 *)(p + FS_3B2);
    for (i = 0; i < FS_ENTRIES; i++) {
        const volatile u8 *e = p + FS_TABLE + FS_ENTRY * i;
        f->valid[i] = *(const volatile u32 *)(e + FS_VALID);
        for (k = 0; k < 4; k++) f->entry[i][k] = *(const volatile u32 *)(e + 4 * k);
    }
}

/* The target of the frame just kept (before the pulse): the camera's selected face, else the largest valid face of its
   table, else subject recognition's box.  The camera's AE reads the same words in the same task without a lock; they
   are read twice here and taken only when both reads agree.  Runs in the live view task only; the shot's copy is taken
   in the same task with the first frame after the pulse (freeze()), never by the pulse hook. */
static void target(const struct ctx *c, struct state *s, const u8 *object, u8 *timer, u32 now)
{
    const u8 *fs = rdp(object, P(FS_POINTER));
    const volatile u32 *pl = c->subject;
    const u32 *a = (const u32 *)&s->fs_a, *b = (const u32 *)&s->fs_b;
    u32 why = 0, src = 0, i, k, roi[4], pl_ok = 0, pl_box = 0, box[4], faces = 0, face_ae = 0, focus = 0, f3b2 = 0, subj[4];

    for (k = 0; k < 4; k++) box[k] = roi[k] = subj[k] = 0;
    if (pl) {
        if ((uptr)pl & 3) why |= W_PL_ALIGN;
        else {
            u32 id, tick, used, gated, id2, tick2, stable;
            id = pl[PL_BOX_ID];
            tick = pl[PL_BOX_TICK];
            used = pl[PL_USED_ID];
            gated = pl[PL_GATED];
            for (k = 0; k < 4; k++) roi[k] = pl[PL_ROI + k];
            id2 = pl[PL_BOX_ID];
            tick2 = pl[PL_BOX_TICK];
            subj[0] = id;
            subj[1] = used;
            subj[2] = gated;
            if (id != id2 || tick != tick2) why |= W_PL_TORN;
            else {
                /* How long the module has seen this box id: 0 when first seen, then the intervals between frames added
                   up (the camera's elapsed() gives a whole period, not 0, for two equal counts); a gap of more than 1 s,
                   or 8 s in all, and the box is old. */
                if (id != s->seen_id) {
                    s->seen_id = id;
                    s->seen_age = 0;
                    s->seen_old = 0;
                } else if (!s->seen_old) {
                    u32 dt = c->elapsed(timer, s->seen_last, now, 0);
                    if (dt > SUBJECT_GAP_US) s->seen_old = 1;
                    else {
                        s->seen_age += dt;
                        if (s->seen_age > SUBJECT_US) s->seen_old = 1;
                    }
                }
                s->seen_last = now;
                subj[3] = s->seen_old ? 0xffffffffu : udiv(s->seen_age, 1000);
                /* The box only when this frame read the same id, tick and box as the one before (the AF task may be
                   writing a new box while the tick stays). */
                stable = s->pl_have_last && id == s->pl_last[0] && tick == s->pl_last[1] && roi[0] == s->pl_last[2] && roi[1] == s->pl_last[3]
                         && roi[2] == s->pl_last[4] && roi[3] == s->pl_last[5];
                s->pl_last[0] = id;
                s->pl_last[1] = tick;
                for (k = 0; k < 4; k++) s->pl_last[2 + k] = roi[k];
                s->pl_have_last = 1;
                pl_box = tick && used == id; /* the latest half-press made a box and the camera's AF took it */
                if (!tick) why |= W_PL_NONE;
                else if (used != id) why |= W_PL_UNUSED;
                else if (gated == 255) why |= W_PL_GATED;
                else if (!rect_ok(roi)) why |= W_PL_BAD;
                else if (s->seen_old) why |= W_PL_OLD;
                else if (!stable) why |= W_PL_UNSTABLE;
                else pl_ok = 1;
            }
        }
    }
    if (!fs || ((uptr)fs & 3)) why |= W_NO_FS;
    else {
        read_fs(fs, &s->fs_a);
        BETWEEN_READS();
        read_fs(fs, &s->fs_b);
        for (i = 0; i < sizeof(struct fs_read) / 4 && a[i] == b[i]; i++) continue;
        if (i < sizeof(struct fs_read) / 4) why |= W_FS_TORN;
        else {
            const struct fs_read *f = &s->fs_a;
            for (i = 0; i < FS_ENTRIES; i++) faces += f->valid[i] != 0;
            face_ae = f->face_ae;
            focus = f->focus;
            f3b2 = f->f3b2;
            if (((f->focus - 2) & 255u) <= 1) why |= W_FOCUS; /* as 0x5369afb0 */
            else {
                if (f->selected_on) {
                    if (!rect_ok(f->selected)) why |= W_SELECTED_BAD;
                    /* subject recognition offers its box to the AF as the selected face: with a box of the latest
                       half-press taken by the AF and no face in the camera's table, the selected face is that box */
                    else if (pl_box && !faces) why |= W_SELECTED_SUBJECT;
                    else {
                        src = SRC_SELECTED;
                        for (k = 0; k < 4; k++) box[k] = f->selected[k];
                    }
                }
                if (!src && f->valid[0]) {
                    u32 best = 0, area;
                    for (i = 0; i < FS_ENTRIES; i++) {
                        if (!f->valid[i] || !rect_ok(f->entry[i])) continue;
                        area = (f->entry[i][0] >> 8) * (f->entry[i][1] >> 8) + 1;
                        if (area <= best) continue;
                        best = area;
                        src = SRC_TABLE;
                        for (k = 0; k < 4; k++) box[k] = f->entry[i][k];
                    }
                    if (!src) why |= W_TABLE_BAD;
                }
            }
        }
    }
    if (!src && pl_ok) {
        src = SRC_SUBJECT;
        for (k = 0; k < 4; k++) box[k] = roi[k];
    }
    for (k = 0; k < 4; k++) s->tgt_box[k] = box[k];
    s->fs_faces = faces;
    s->fs_face_ae = face_ae;
    s->fs_focus = focus;
    s->fs_3b2 = f3b2;
    s->subj_id = subj[0];
    s->subj_used = subj[1];
    s->subj_gated = subj[2];
    s->subj_age_ms = subj[3];
    s->tgt_src = src;
    s->tgt_why = why;
    s->tgt_tick = now;
}

/* The first frame after the pulse (live view task): the target of the last frame before goes into this shot's record. */
static void freeze(const struct ctx *c, struct state *s, u8 *timer)
{
    struct log *g = &s->log;
    u32 k;
    g->tgt_src = s->have_pre ? s->tgt_src : 0;
    g->tgt_why = s->tgt_why;
    for (k = 0; k < 4; k++) g->tgt_box[k] = s->tgt_box[k];
    g->fs_faces = s->fs_faces;
    g->fs_face_ae = s->fs_face_ae;
    g->fs_focus = s->fs_focus;
    g->fs_3b2 = s->fs_3b2;
    g->subj_id = s->subj_id;
    g->subj_used = s->subj_used;
    g->subj_gated = s->subj_gated;
    g->subj_age_ms = s->subj_age_ms;
    g->tgt_age_us = s->have_pre ? c->elapsed(timer, s->tgt_tick, g->pulse_tick, 0) : 0;
}

/* Where there is a target box: Dv' from the blocks under it (the quarter rule's result, flags and record stay as they
   are, and are used when this does not hold).  Calculated in locals; the result is stored last: Dv' first and then the
   flags when it is valid, the other way round when it is not (hook 4, in another task, reads the flags first). */
static void face(struct state *s)
{
    struct log *g = &s->log;
    u32 columns = s->fl_columns, rows = s->fl_rows, row, col, c0 = 0, c1 = 0, r0 = 0, r1 = 0, x0, x1, max_row = 0, limit, lit_rows = 0, lo, hi;
    u32 n_box = 0, n_lit = 0, n_clip = 0, n, n_spread = 0, why = 0, use_other, count0 = g->count0, flags = s->q_flags | (g->flags & KEEP_X);
    const u32 *pre, *fl, *ot;
    u64 d2 = 0, d1 = 0, pa = 0, fq, pos = 0, amb_p = 0, sd = 0, sp = 0;
    s64 sig = 0, amb_s = 0;
    s32 lf, la_frame, la_box, lpix, gq = 0, av, base, dv_ev = 0, dv_k = 0, dv = g->dv_quarter_q8, d, dv_qk = 0;

    base = ((s32)g->pre_level - 52) * 32;
    av = f2q8(g->av_lv_bits);
    lpix = log2q8(0, count0);
    if (g->fl_gain && g->base_gain) gq = log2q8(0, g->fl_gain) - log2q8(0, g->base_gain);
    fq = (u64)g->f_sum[1] << 32 | g->f_sum[0];
    if (g->f_n && fq && count0 && g->fl_gain && g->base_gain)
        dv_qk = base - av + ((FACE_BETA * gq) >> 8) - (log2q8(g->f_sum[1], g->f_sum[0]) - log2q8(0, g->f_n) - lpix) + FACE_C_Q8;
    use_other = s->have_other && g->other_t_us == s->pre_t_us;
    if (use_other && columns && rows && uniform(s->uni_hist, s->pre, s->other, columns * rows, count0)) {
        /* the frame after the one with the pre-emission changed as a whole: neither way is used */
        flags = (flags | F_OTHER_UNIFORM) & ~F_VALID;
        why = V_INVALID;
    }

    if (!g->tgt_src) why |= V_NONE;
    else if (!s->measured || !columns || !rows) why |= V_NOT_MEASURED;
    if (why & (V_NONE | V_NOT_MEASURED)) goto out;

    /* the box in blocks: the camera's grid is linear over the whole screen (0x537a0dd8 does the same); in 1/64 pixel,
       so that a box on block edges is those blocks (x * columns stays below 2^32: x <= 46080, columns <= 4096) */
    x0 = g->tgt_box[2] >> 6;
    x1 = (g->tgt_box[2] + g->tgt_box[0] + 63u) >> 6;
    c0 = udiv(x0 * columns, 720u << 6);
    c1 = udiv(x1 * columns + (720u << 6) - 1, 720u << 6);
    c1 = c1 ? c1 - 1 : 0;
    if (c0 > columns - 1) c0 = columns - 1;
    if (c1 > columns - 1) c1 = columns - 1;
    if (c1 < c0) c1 = c0;
    if (c1 == c0) {
        if (c0) c0--;
        if (c1 < columns - 1) c1++;
    }
    x0 = g->tgt_box[3] >> 6;
    x1 = (g->tgt_box[3] + g->tgt_box[1] + 63u) >> 6;
    r0 = udiv(x0 * rows, 480u << 6);
    r1 = udiv(x1 * rows + (480u << 6) - 1, 480u << 6);
    r1 = r1 ? r1 - 1 : 0;
    if (r0 > rows - 1) r0 = rows - 1;
    if (r1 > rows - 1) r1 = rows - 1;
    if (r1 < r0) r1 = r0;
    if (r1 == r0) {
        if (r0) r0--;
        if (r1 < rows - 1) r1++;
    }

    /* rows the pre-emission reached, from both frames after the pulse; clipped blocks left out of the row sums */
    pre = s->pre;
    fl = s->fl;
    ot = s->other;
    for (row = 0; row < rows; row++) {
        u32 sum = 0;
        for (col = 0; col < columns; col++, pre++, fl++, ot++) {
            u32 v = *fl & 0x7fffffffu, dd;
            if ((*fl >> 31) || (use_other && (*ot >> 31))) continue;
            dd = v > *pre ? v - *pre : 0;
            if (use_other) {
                u32 o = *ot & 0x7fffffffu;
                dd += o > *pre ? o - *pre : 0;
            }
            sum += dd >> 6;
        }
        s->face_row[row] = sum;
        if (sum > max_row) max_row = sum;
    }
    limit = max_row >> 2;
    for (row = r0; row <= r1; row++) {
        u32 lit = max_row && s->face_row[row] >= limit;
        if (lit) {   /* and the row's own blocks in the box gained 1/8 of their level (1/4 with both frames) */
            u64 rg = 0, rp = 0;
            for (col = c0; col <= c1; col++) {
                u32 k = row * columns + col, p = s->pre[k], v = s->fl[k] & 0x7fffffffu, o = s->other[k] & 0x7fffffffu;
                rg += (v > p ? v - p : 0) + (use_other && o > p ? o - p : 0);
                rp += p;
            }
            if (rg * (use_other ? 4 : 8) < rp) lit = 0;
        }
        s->row_gain[row] = lit; /* the quarter rule's scratch, free here */
        lit_rows += lit;
        for (col = c0; col <= c1; col++) {
            u32 k = row * columns + col, p = s->pre[k], v = s->fl[k] & 0x7fffffffu, o = s->other[k] & 0x7fffffffu, dfl, dd;
            n_box++;
            if (!lit) continue;
            n_lit++;
            if ((s->fl[k] >> 31) || (use_other && (s->other[k] >> 31))) {
                n_clip++;
                continue;
            }
            dfl = v > p ? v - p : 0;
            dd = dfl + (use_other && o > p ? o - p : 0);
            d2 += dd;
            d1 += dfl;
            pa += p;
        }
    }
    if (use_other) {
        if (lit_rows * 2 < r1 - r0 + 1) why |= V_ROWS;
    } else {
        /* Only the frame with the pre-emission so far: the emission may reach part of a row in it and the rest in the
           next frame.  Then every row of the box, and one above and below it, must count as reached. */
        lo = r0 ? r0 - 1 : 0;
        hi = r1 + 1 < rows ? r1 + 1 : r1;
        for (row = lo; row <= hi; row++)
            if (row >= r0 && row <= r1 ? !s->row_gain[row] : !max_row || s->face_row[row] < limit) why |= V_ROWS;
    }
    /* Gain with its sign around the box (2 blocks more on each side): a pre-emission adds light, a subject moving
       between the two frames adds about as much as it takes away. */
    lo = c0 >= 2 ? c0 - 2 : 0;
    hi = c1 + 2 < columns ? c1 + 2 : columns - 1;
    for (row = r0 >= 2 ? r0 - 2 : 0; row <= r1 + 2 && row < rows; row++)
        for (col = lo; col <= hi; col++) {
            u32 k = row * columns + col;
            s64 v = (s64)(s->fl[k] & 0x7fffffffu) - s->pre[k];
            if (use_other) v += (s64)(s->other[k] & 0x7fffffffu) - s->pre[k];
            sig += v;
            if (v > 0) pos += (u64)v;
        }
    if (2 * sig < (s64)pos) why |= V_SIGNED;
    n = n_lit - n_clip;
    if (n < 4) why |= V_FEW;
    if (n_clip * 2 > n_lit) why |= V_CLIPPED;
    if (!d2 || !pa || !count0 || !n || !(g->a_sum[0] | g->a_sum[1]) || !g->n_all || !g->fl_gain || !g->base_gain) {
        why |= V_EMPTY;
        goto out;
    }
    /* A pre-emission lights most of a face; a change between the frames (an edge that moved, something lit in a corner)
       gains in a few blocks: at least half of the blocks used (exactly half passes) must have gained a quarter of their mean. */
    for (row = r0; row <= r1; row++) {
        if (!s->row_gain[row]) continue;
        for (col = c0; col <= c1; col++) {
            u32 k = row * columns + col, p = s->pre[k], v = s->fl[k] & 0x7fffffffu, o = s->other[k] & 0x7fffffffu, dd;
            if ((s->fl[k] >> 31) || (use_other && (s->other[k] >> 31))) continue;
            dd = (v > p ? v - p : 0) + (use_other && o > p ? o - p : 0);
            if ((u64)dd * 4 * n >= d2) {
                n_spread++;
                sd += dd;
                sp += p;
            }
        }
    }
    if (n_spread * 2 < n) why |= V_SPREAD;
    /* F and the box's level from the blocks that gained a quarter of the mean or more: a box wider than the lit face
       is not diluted by the blocks beside it */
    if (!sd || !sp) {
        why |= V_EMPTY;
        goto out;
    }
    lf = log2q8((u32)(sd >> 32), (u32)sd) - log2q8(0, n_spread);
    la_box = log2q8((u32)(sp >> 32), (u32)sp) - log2q8(0, n_spread);
    la_frame = log2q8(g->a_sum[1], g->a_sum[0]) - log2q8(0, g->n_all);
    /* seen: 1/8 of the scene in one frame, 1/4 when the two frames are added (and their change of the scene twice) */
    if (lf + (use_other ? 2 : 3) * 256 < (la_frame < la_box ? la_frame : la_box) || lf - lpix < log2q8(0, FACE_MIN_PIXEL)) why |= V_NOT_SEEN;
    /* The quarter rule saw no pre-emission in the frame.  A backlit face can be all it reaches; a brighter scene (or an
       exposure taking effect late) changes the bright background with the dark face in proportion.  So the box must
       have gained at least half its own level, and, relative to its level, at least 4 times what the rest of
       the frame (outside the box and 2 blocks around it, blocks not clipped) gained, plus 1/8 per frame. */
    {
        s64 as = 0;
        u64 ap = 0;
        u32 nf = use_other ? 2 : 1;
        lo = c0 >= 2 ? c0 - 2 : 0;
        hi = c1 + 2 < columns ? c1 + 2 : columns - 1;
        for (row = 0; row < rows; row++)
            for (col = 0; col < columns; col++) {
                u32 k = row * columns + col;
                s64 v;
                if (row + 2 >= r0 && row <= r1 + 2 && col >= lo && col <= hi) continue;
                if ((s->fl[k] >> 31) || (use_other && (s->other[k] >> 31))) continue;
                v = (s64)(s->fl[k] & 0x7fffffffu) - s->pre[k];
                if (use_other) v += (s64)(s->other[k] & 0x7fffffffu) - s->pre[k];
                as += v;
                ap += s->pre[k];
            }
        amb_s = as;
        amb_p = ap;
        if (flags & F_NO_RESPONSE) {
            u64 dd = sd, pp = sp, ss = as > 0 ? (u64)as : 0, qq = ap;
            while ((dd | pp) >> 28) { dd >>= 1; pp >>= 1; }
            while ((ss | qq) >> 28) { ss >>= 1; qq >>= 1; }
            /* F / A_box >= 1 / 2 (the whole pre-emission, however many frames it came in), and F / A_box >= 4 S / P + nf / 8,
               crossed out (all below 2^62) */
            if (sd * 2 < sp || !qq || 8 * dd * qq < 32 * ss * pp + nf * pp * qq) why |= V_AMBIENT;
        }
    }
    dv_ev = base + g->tv_q8 - g->ev_q8 - (lf - la_frame) + BIAS_Q8;
    dv_k = base - av + ((FACE_BETA * gq) >> 8) - (lf - lpix) + FACE_C_Q8;
    /* the one without Ev; past 1 EV apart, half of the rest of the difference added */
    d = dv_ev - dv_k;
    dv = dv_k + (d > 256 ? (d - 256) >> 1 : d < -256 ? -((-d - 256) >> 1) : 0) + FACE_BIAS_Q8;
    if (!(flags & F_PRE) || (flags & (F_OLD_PRE | F_EXPOSURE | F_SHORT | F_EV | F_EMPTY))) why |= V_INVALID;
    if ((flags & F_AFTER) && s->tgt_old) why |= V_OLD_TARGET;
    if (!why && n_clip * 4 > n_lit) {
        dv -= 256;
        flags |= F_FACE_CLIPPED;
    }
out:
    g->box_c0 = c0;
    g->box_c1 = c1;
    g->box_r0 = r0;
    g->box_r1 = r1;
    g->box_n = n_box;
    g->box_lit = n_lit;
    g->box_clipped = n_clip;
    g->box_d[0] = (u32)d2;
    g->box_d[1] = (u32)(d2 >> 32);
    g->box_dfl[0] = (u32)d1;
    g->box_dfl[1] = (u32)(d1 >> 32);
    g->box_pre[0] = (u32)pa;
    g->box_pre[1] = (u32)(pa >> 32);
    g->box_sig[0] = (u32)(u64)sig;
    g->box_sig[1] = (u32)((u64)sig >> 32);
    g->box_pos[0] = (u32)pos;
    g->box_pos[1] = (u32)(pos >> 32);
    g->box_spread = n_spread;
    g->spread_d[0] = (u32)sd;
    g->spread_d[1] = (u32)(sd >> 32);
    g->spread_pre[0] = (u32)sp;
    g->spread_pre[1] = (u32)(sp >> 32);
    g->amb_sig[0] = (u32)(u64)amb_s;
    g->amb_sig[1] = (u32)((u64)amb_s >> 32);
    g->amb_pre[0] = (u32)amb_p;
    g->amb_pre[1] = (u32)(amb_p >> 32);
    g->dv_face_ev_q8 = dv_ev;
    g->dv_face_k_q8 = dv_k;
    g->dv_quarter_k_q8 = dv_qk;
    g->face_void = why;
    /* Hook 4 (another task) reads the flags, then Dv': valid, Dv' goes first; not valid, the flags.  The bits hook 4
       sets meanwhile (applied, limited, no distance, lowest level) stay as they are now. */
    if (!why) {
        flags |= F_VALID | F_FACE;
        g->dv_q8 = dv;
        STORE_ORDER();
        g->flags = (g->flags & KEEP_X) | (flags & ~KEEP_X);
    } else {
        flags &= ~F_FACE_CLIPPED;
        STORE_ORDER();
        g->flags = (g->flags & KEEP_X) | (flags & ~KEEP_X);
        STORE_ORDER();
        g->dv_q8 = g->dv_quarter_q8;
    }
    g->path = flags & F_FACE ? 2 : flags & F_VALID ? 1 : 0;
}

/* measure() has run: what it gave is the quarter rule's; then the box */
static void measured(struct state *s)
{
    s->q_flags = s->log.flags;
    s->log.dv_quarter_q8 = s->log.dv_q8;
    s->measured = 1;
    face(s);
}

u32 flttl(const struct ctx *c, u32 which, uptr a, uptr b)
{
    struct state *s = (struct state *)*c->slot;
    u8 *holder, *flash, *timer, *object, *set, *result, *lvx, *record;
    const u32 *raw;
    u32 now, columns, rows, black, full, t_us, gain, i;
    struct log *g;

    holder = c->timer_holder();
    timer = holder ? rdp(holder, P(0xc)) : 0;
    if (!timer) return which == 3 ? (u32)a & 255u : which == 4 || which == 5 ? (u32)a : 0;
    holder = c->flash_holder();
    flash = holder ? rdp(holder, P(0x10)) : 0;

    if (which == 2) { /* the delay of the release plan's "free live view" step */
        u8 *settings;
        u32 mode;
        if (!flash || flash[0x14] != 0x10) return 0;
        holder = c->settings_holder();
        settings = holder ? rdp(holder, P(4)) : 0;
        if (!settings) return 0;
        mode = c->flash_mode(settings);
        return mode == 1 || mode == 3 ? FREE_DELAY_MS : 0;
    }
    if (which == 3) { /* the flash's status byte, about to be stored */
        u32 status = (u32)a & 255u, after;
        if (!s || !s->pending || !flash || (status & 1) || !(flash[0x77] & 1)) return status;
        after = c->elapsed(timer, s->log.pulse_tick, c->tick(timer), 0);
        if (after >= HOLD_READY_US) return status;
        if (!s->log.held++) s->log.held_first_us = after;
        return status | 1;
    }
    if (which == 5) { /* output level going into the flash data; b = flash state */
        u32 level = (u32)a, mm;
        if ((u32)b != 0xa || level != PRE_LEVEL || !s || s->pending || !flash || flash[0x14] != 0x10) return level;
        holder = c->ae_holder();
        record = holder ? rdp(holder, P(8)) : 0;
        mm = record ? rd32(record, 0x584) : 0;
        if (mm > FAR_MM) mm = UNKNOWN_MM;
        s->pre_x_q8 = 0;
        if (mm && s->have_pre && s->pre_gain && s->pre_base && f2q8(s->pre_av_bits) > 0 && f2q8(s->pre_av_bits) < 10 * 256) {
            /* the camera's formula for the focus distance, with the live view's sensitivity in place of the picture's */
            s32 x = 2 * (log2q8(0, mm) - log2q8(0, 1000u)) + f2q8(s->pre_av_bits) - (log2q8(0, s->pre_gain) - log2q8(0, s->pre_base));
            s32 p = 52 - PRE_HEADROOM + (s32)((u32)(x + 0x40000) >> 5) - 0x2000;
            level = p < PRE_MIN ? PRE_MIN : p > PRE_LEVEL ? PRE_LEVEL : (u32)p;
            s->pre_x_q8 = x ? x : 1;
        } else if (mm && mm < 450u) level = PRE_LEVEL - 24; /* no live view frame yet: by distance, 3 EV less */
        else if (mm && mm < 800u) level = PRE_LEVEL - 16;
        else if (mm && mm < 1500u) level = PRE_LEVEL - 8;
        s->pre_cmd = level;
        return level;
    }
    if (which == 4) { /* X of the flash level formula; b = the calculation object, + 0x18: exposure record */
        u32 x = (u32)a, mm;
        s32 stock, delta;
        u32 since;
        if (!s || !s->pending || !b || !flash || flash[0x14] != 0x10) return x;
        g = &s->log;
        since = c->elapsed(timer, g->pulse_tick, c->tick(timer), 0);
        if (!g->x_after_us) g->x_after_us = since ? since : 1;
        if (!(g->flags & F_VALID)) return x;
        if (since > USE_US) return x;
        record = rdp((const u8 *)b, P(0x18));
        if (!record) return x;
        stock = f2q8(rd32(record, 0x84));
        delta = g->dv_q8 - stock;
        {   /* the flags this hook owns, set in one store at the end on a fresh read (the live view task may have
               written other flags meanwhile) */
            u32 mine = 0, applied;
            mm = rd32(record, 0x584);
            if (stock >= FAR_Q8 || !mm || mm > FAR_MM) mine |= F_FAR;
            else if (delta < -LOWER_Q8) {
                delta = -LOWER_Q8;
                mine |= F_LOWER;
            }
            if (delta > RAISE_Q8) {
                delta = RAISE_Q8;
                mine |= F_RAISE;
            }
            g->dv_stock_q8 = stock;
            g->delta_q8 = delta;
            g->x_in_bits = x;
            {
                s32 xq = f2q8(x) + delta;
                if (MAIN_MIN > 0 && 8 * xq + 52 * 256 < MAIN_MIN * 256) { /* A0 = 8 X + 52 below MAIN_MIN: raised to it */
                    xq = (MAIN_MIN - 52) * 32;
                    mine |= F_MAIN_MIN;
                }
                g->x_out_bits = q8tof(xq);
            }
            FRESH();
            applied = g->flags & F_APPLIED;
            if (!applied) g->applied++;
            g->flags = (g->flags & ~(F_LOWER | F_RAISE | F_FAR | F_MAIN_MIN)) | mine | F_APPLIED;
        }
        return g->x_out_bits;
    }
    if (which == 1) { /* the pre-emission is about to fire */
        if (!s || s->pending) return 0;
        g = &s->log;
        if (flash) copy(g->flash_at_pulse, flash + 0x6c, 32);
        g->pulse_tick = c->tick(timer);
        g->pre_level = s->pre_cmd ? s->pre_cmd : flash ? flash[0x6c] : PRE_LEVEL;
        g->pre_sent = flash ? flash[0x84] : 0;
        g->flags = 0;
        if (s->have_pre) {
            g->flags = F_PRE;
            if (c->elapsed(timer, s->pre_tick, g->pulse_tick, 0) > PRE_AGE_US) g->flags |= F_OLD_PRE;
        }
        g->frames_after = 0;
        g->held = 0;
        g->held_first_us = 0;
        g->x_in_bits = g->x_out_bits = 0;
        g->dv_stock_q8 = g->delta_q8 = 0;
        g->x_after_us = g->ref_after_us = 0;
        {   /* version 10: the target is copied into the record by the first frame after the pulse (freeze(), live view
               task): this hook runs in another task, possibly while target() is half way */
            g->tgt_src = g->tgt_why = g->fs_faces = g->fs_face_ae = g->fs_focus = g->fs_3b2 = 0;
            g->subj_id = g->subj_used = g->subj_gated = g->subj_age_ms = g->tgt_age_us = 0;
            for (i = 0; i < 4; i++) g->tgt_box[i] = 0;
            g->box_sig[0] = g->box_sig[1] = g->box_pos[0] = g->box_pos[1] = g->box_spread = 0;
            g->amb_sig[0] = g->amb_sig[1] = g->amb_pre[0] = g->amb_pre[1] = 0;
            g->spread_d[0] = g->spread_d[1] = g->spread_pre[0] = g->spread_pre[1] = 0;
            g->box_c0 = g->box_r0 = g->box_c1 = g->box_r1 = g->box_n = g->box_lit = g->box_clipped = 0;
            g->box_d[0] = g->box_d[1] = g->box_dfl[0] = g->box_dfl[1] = g->box_pre[0] = g->box_pre[1] = 0;
            g->dv_face_ev_q8 = g->dv_face_k_q8 = g->dv_quarter_k_q8 = g->dv_quarter_q8 = 0;
            g->path = 0;
            g->face_void = V_NOT_MEASURED;
            g->fl_index = 0;
            g->other_index = 0xffffffffu;
            g->other_t_us = g->other_gain = 0;
            s->have_other = 0;
            s->measured = 0;
        }
        s->after_done = 0;
        s->best[0] = s->best[1] = 0;
        g->pulses++;
        s->pending = 1;
        return 0;
    }
    if (which != 0 || !a) return 0;
    if (!flash || flash[0x14] != 0x10) return 0; /* no GF-2 class flash */
    object = (u8 *)a;
    if (!s) {
        s = (struct state *)c->alloc(sizeof *s);
        if (!s) return 0;
        for (i = 0; i < sizeof *s; i++) ((u8 *)s)[i] = 0;
        s->log.magic = LOG_MAGIC;
        s->log.version = VERSION;
        s->log.size = sizeof s->log;
        s->log.main_min = MAIN_MIN;
        s->log.other_index = 0xffffffffu;
        *c->slot = (uptr)s;
    }
    g = &s->log;
    now = c->tick(timer);
    if (s->pending && c->elapsed(timer, g->pulse_tick, now, 0) > 800000u) {
        save(c, s, timer, now);
        s->pending = 0;
        s->pre_cmd = 0;
        s->have_pre = 0;
    }

    set = rdp(object, P(8));
    result = set ? rdp(set, P(8)) : 0; /* the result the camera's per-frame AE itself reads (0x5368c238) */
    lvx = rdp(object, P(0x1474));      /* live view exposure as set: + 0xA0 time in microseconds, + 0x9C gain */
    if (!result || !lvx) return 0;
    columns = *(u16 *)result;
    rows = *(u16 *)(result + 2);
    raw = (const u32 *)rdp(result, RAW_POINTER);
    if (!columns || !rows || rows > MAX_ROWS || columns * rows > MAX_BLOCKS || !raw || ((uptr)raw & 3)) return 0;
    black = ((u32) * (u16 *)(result + BLACKS + 2) + *(u16 *)(result + BLACKS + 4)) >> 1;
    full = black + FULL;
    t_us = rd32(lvx, 0xa0);
    gain = rd32(lvx, 0x9c);

    if (!s->pending) {
        u8 *settings;
        u32 mode;
        holder = c->settings_holder();
        settings = holder ? rdp(holder, P(4)) : 0;
        mode = settings ? c->flash_mode(settings) : 0;
        if (mode != 1 && mode != 3) { /* no pre-emission in the other flash modes: nothing to keep */
            s->have_pre = 0;
            return 0;
        }
        keep(s, raw, columns, rows, black);
        s->have_pre = 1;
        s->pre_tick = now;
        s->pre_t_us = t_us;
        s->pre_gain = gain;
        s->pre_base = rd32(set, P(0x94));
        s->pre_av_bits = rd32(object, P(0x1488));
        target(c, s, object, timer, now);
        return 0;
    }
    {
        u32 after = c->elapsed(timer, g->pulse_tick, now, 0), total[2], index, ev_bits;
        if (after > MEASURE_US) return 0;
        if ((g->flags & F_MEASURED) ? columns != s->fl_columns || rows != s->fl_rows : s->have_pre && (columns != s->pre_columns || rows != s->pre_rows)) return 0;
        holder = c->ae_holder();
        record = holder ? rdp(holder, P(8)) : 0;
        ev_bits = record ? rd32(record, 0x140) : 0;
        frame_total(raw, columns, rows, black, total);
        index = g->frames_after++;
        if (!index) { /* version 10: this shot's target */
            freeze(c, s, timer);
            s->tgt_old = g->tgt_age_us > PRE_AGE_US;
        }
        if (!(g->flags & F_MEASURED) || total[1] > s->best[1] || (total[1] == s->best[1] && total[0] > s->best[0])) {
            /* the frame with the most light so far: it is the one with the pre-emission */
            if (g->flags & F_MEASURED) { /* version 10: the frame next to it, if one is kept or the one replaced is */
                if (s->fl_index + 1 == index) {
                    for (i = 0; i < MAX_BLOCKS; i++) s->other[i] = s->fl[i];
                    s->have_other = 1;
                    s->other_total[0] = s->best[0];
                    s->other_total[1] = s->best[1];
                    g->other_index = s->fl_index;
                    g->other_t_us = g->fl_t_us;
                    g->other_gain = g->fl_gain;
                } else if (!s->have_other || g->other_index + 1 != index) {
                    s->have_other = 0;
                    g->other_index = 0xffffffffu;
                }
            }
            take(s, raw, columns, rows, black, full);
            s->best[0] = total[0];
            s->best[1] = total[1];
            s->fl_index = index;
            s->after_done = 0;
            g->count0 = raw[columns];
            g->black = black;
            g->blacks[0] = rd32(result, BLACKS);
            g->blacks[1] = rd32(result, BLACKS + 4);
            g->base_gain = rd32(set, P(0x94));
            g->distance_mm = record ? rd32(record, 0x584) : 0;
            g->rec64_bits = record ? rd32(record, 0x64) : 0;
            g->av_lv_bits = rd32(object, P(0x1488));
            g->bv_set_bits = rd32(set, P(0x12c));
            g->fl_t_us = t_us;
            g->fl_gain = gain;
            g->fl_after_us = after;
            g->pre_age_us = s->have_pre ? c->elapsed(timer, s->pre_tick, g->pulse_tick, 0) : 0;
            g->fl_index = index;
            if (s->have_pre) {
                measure(s, (g->flags & (F_PRE | F_OLD_PRE)) | F_MEASURED, ev_bits);
                measured(s);
            } else g->flags = F_MEASURED | F_OLD_PRE;
        } else if (!s->after_done && index >= s->fl_index + 2 && !(g->flags & F_VALID) && (g->flags & (F_OLD_PRE | F_EXPOSURE))) {
            /* The frame before the pulse is old (the camera's per-frame AE did not run for a while before the release:
               6 of 22 shots in the fourth round) or was exposed differently.  This frame, the second after the one with
               the pre-emission, has none of its light in any row and serves as well. */
            keep(s, raw, columns, rows, black);
            s->pre_t_us = t_us;
            s->pre_gain = gain;
            s->after_done = 1;
            g->ref_after_us = after;
            measure(s, F_PRE | F_MEASURED | F_AFTER, ev_bits);
            measured(s);
        } else if (index == s->fl_index + 1 && (!s->have_other || total[1] > s->other_total[1] || (total[1] == s->other_total[1] && total[0] > s->other_total[0]))) {
            /* version 10: the frame after the one with the pre-emission, which may hold the rest of it */
            take_other(s, raw, columns, rows, black, full);
            s->have_other = 1;
            s->other_total[0] = total[0];
            s->other_total[1] = total[1];
            g->other_index = index;
            g->other_t_us = t_us;
            g->other_gain = gain;
            if (s->measured) face(s);
        }
    }
    return 0;
}
