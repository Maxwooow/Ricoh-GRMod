/* SPDX-License-Identifier: GPL-2.0-only
 *
 * GR Mod test builds: the live view's block statistics written to the card at a half-press (GR IV 1.20 and 1.21;
 * `core/src/fw/gr4v120/aspect/meterlog.ts`, test option `meterLog`).  Step 1 of a metering display: the records are
 * what its zero point, the lens' fall-off towards the corners and the mapping of blocks onto the picture are worked
 * out from, on the computer (read_ml.py).  Nothing of the camera's behaviour is changed.
 *
 * One hook, after the camera's per-frame live view AE (0x5368b3d0, the call flash TTL's frame hook takes: one or the
 * other), with the live view exposure object.  A record is written
 *   kind 0: with the first frame that sees the shutter release half pressed (the focus request state's byte 8, which
 *           the shooting screen reads for its focus frames);
 *   kind 1: with the first frame at least HELD_US into the same half-press;
 *   kind 2: with the first frame after a press that ended, when the last record is at least HELD_US old (after a
 *           picture: the live view is back).
 * to "C:\MLbbbnnn.BIN" (bbb: three hex digits from the timer's count at the first half-press of this power-on, nnn: the
 * record's number in this power-on), at most MAX_FILES per power-on.
 *
 * A record: struct head, then the sections in the order of head.bytes[], each copied as it is in the camera's memory:
 *   0 the AE's exposure record            (0x588 bytes: Tv, Av, Sv of the picture at + 0xD0.., scene Ev at + 0x140, ...)
 *   1 the live view AE's data set         (0x130: base gain at + 0x94)
 *   2 the live view exposure as set       (0xA4: gain at + 0x9C, time in microseconds at + 0xA0)
 *   3 the live view exposure object       (0x40 from its start)
 *   4 the same object from + 0x1460       (0x2C: the pointer to section 2 at + 0x14, Av at + 0x28)
 *   5 the frame's result                  (0x40 from its start: columns and rows, u16 each)
 *   6 the same result from + 0x14000      (0x18: the pointer to the blocks at + 0xC, four black levels, u16, at + 0x10)
 *   7 the AE's settings snapshot          (0x5D0: faces, the spot window, ...)
 *   8 the user settings                   (0xD00)
 *   9 the focus request state             (0x20)
 *  10 the blocks                          (rows x 5 x columns words: per row of blocks `columns` words of block
 *                                          luminance, then per block pixel count, red sum, green sum, blue sum)
 * A section whose object is not there has 0 bytes.  What the fields mean beyond the ones named here is for the
 * computer to find (records taken with one setting changed at a time).
 *
 * State: one allocation (operator new) at the first half-press, its pointer in the RAM word flash TTL uses.
 * Soft float is not needed (integers only); position independent, no data sections, no library calls; `meterlog` at offset 0.
 */
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef u32 uptr;
#define P(o) (o)

struct ctx {
    uptr magic;
    uptr *slot;                             /* RAM word, zero at start-up */
    void *(*alloc)(u32);                    /* operator new */
    u8 *(*timer_holder)(void);              /* + 0xC: elapsed timer */
    u32 (*tick)(void *);                    /* raw count of the timer */
    u32 (*elapsed)(void *, u32, u32, u32);  /* (timer, earlier, later, 0) -> microseconds */
    u8 *(*file_holder)(void);               /* + 0x14: file service */
    u8 *(*ae_holder)(void);                 /* + 8: exposure record */
    const volatile u32 *focus_guard;        /* bit 0: the focus request state has been built */
    const volatile u8 *focus_state;         /* the focus request state; byte 8: half-press */
    const u8 *settings;                     /* the user settings */
};

#define VERSION 1
#define MAGIC 0x4c4d5247u /* "GRML" */
#define SECTIONS 11
#define MAX_BLOCKS 4096u
#define MAX_ROWS 128u
#define HELD_US 500000u
#define MAX_FILES 300u

#define N_RECORD 0x588u
#define N_SET 0x130u
#define N_LVX 0xa4u
#define N_OBJECT 0x40u
#define OBJECT_TAIL 0x1460u
#define N_OBJECT_TAIL 0x2cu
#define N_RESULT 0x40u
#define RESULT_TAIL 0x14000u
#define N_RESULT_TAIL 0x18u
#define N_FS 0x5d0u
#define N_SETTINGS 0xd00u
#define N_FOCUS 0x20u
#define N_FIXED (N_RECORD + N_SET + N_LVX + N_OBJECT + N_OBJECT_TAIL + N_RESULT + N_RESULT_TAIL + N_FS + N_SETTINGS + N_FOCUS)

struct head {
    u32 magic, version, head_bytes, total_bytes;
    u32 seq;            /* records of this power-on before this one */
    u32 kind;           /* 0 at the press, 1 held, 2 after the press */
    u32 tick;           /* the timer's count at this frame */
    u32 press_us;       /* since the half-press was first seen (kind 2: since it was last seen) */
    u32 frame_us;       /* since the frame hook ran before this one */
    u32 frames;         /* frame hook calls of this power-on */
    u32 columns, rows;
    u32 written;        /* records of this power-on the card took */
    u32 failed;         /* records the card did not take (open failed) */
    u32 write_us;       /* how long writing the record before this one took */
    u32 half;           /* the half-press byte at this frame */
    u32 bytes[SECTIONS];
    u32 pad[5];
};
typedef char head_is_128_bytes[sizeof(struct head) == 128 ? 1 : -1];

struct state {
    u32 frames, seq, written, failed, write_us;
    u32 was_half, press_tick, last_half_tick, last_frame_tick, last_record_tick;
    u32 have_frame, have_record, held_done, after_due, boot;
    struct head head;
    u8 body[N_FIXED + MAX_BLOCKS * 5u * 4u];
};

static u8 *rdp(const u8 *p, u32 o) { return (u8 *)*(const uptr *)(p + o); }

static u32 put(u8 *d, const u8 *s, u32 n)
{
    u32 i;
    if (!s) return 0;
    if (!(((uptr)d | (uptr)s | n) & 3)) for (i = 0; i < n; i += 4) *(u32 *)(d + i) = *(const u32 *)(s + i);
    else for (i = 0; i < n; i++) d[i] = s[i];
    return n;
}

static void record(const struct ctx *c, struct state *s, u8 *timer, u32 now, u32 kind, const u8 *object, u32 half)
{
    struct head *h = &s->head;
    u8 *holder, *set, *result, *lvx, *rec, *fs, *d = s->body;
    const u8 *raw;
    u32 columns, rows, i, n, k = 0, handle = 0, v, t0;
    char name[16];

    set = rdp(object, P(8));
    result = set ? rdp(set, P(8)) : 0;
    lvx = rdp(object, P(0x1474));
    holder = c->ae_holder();
    rec = holder ? rdp(holder, P(8)) : 0;
    fs = rdp(object, P(0x20));
    columns = result ? *(u16 *)result : 0;
    rows = result ? *(u16 *)(result + 2) : 0;
    raw = result ? rdp(result, P(RESULT_TAIL + 0xc)) : 0;
    if (!columns || !rows || rows > MAX_ROWS || columns * rows > MAX_BLOCKS || ((uptr)raw & 3)) raw = 0;

    for (i = 0; i < sizeof *h; i++) ((u8 *)h)[i] = 0;
    h->magic = MAGIC;
    h->version = VERSION;
    h->head_bytes = sizeof *h;
    h->seq = s->seq;
    h->kind = kind;
    h->tick = now;
    h->press_us = c->elapsed(timer, kind == 2 ? s->last_half_tick : s->press_tick, now, 0);
    h->frame_us = s->have_frame ? c->elapsed(timer, s->last_frame_tick, now, 0) : 0;
    h->frames = s->frames;
    h->columns = columns;
    h->rows = rows;
    h->written = s->written;
    h->failed = s->failed;
    h->write_us = s->write_us;
    h->half = half;

#define SECTION(p, len) do { n = put(d, (p), (len)); h->bytes[k++] = n; d += n; } while (0)
    SECTION(rec, N_RECORD);
    SECTION(set, N_SET);
    SECTION(lvx, N_LVX);
    SECTION(object, N_OBJECT);
    SECTION(object + P(OBJECT_TAIL), N_OBJECT_TAIL);
    SECTION(result, N_RESULT);
    SECTION(result ? result + P(RESULT_TAIL) : 0, N_RESULT_TAIL);
    SECTION(fs, N_FS);
    SECTION(c->settings, N_SETTINGS);
    SECTION((*c->focus_guard & 1) ? (const u8 *)c->focus_state : 0, N_FOCUS);
    SECTION(raw, rows * 5u * columns * 4u);
#undef SECTION
    h->total_bytes = (u32)sizeof *h + (u32)(d - s->body);

    s->seq++;
    s->last_record_tick = now;
    s->have_record = 1;

    name[0] = 'C'; name[1] = ':'; name[2] = '\\'; name[3] = 'M'; name[4] = 'L';
    v = (s->boot & 0xfffu) << 12 | (h->seq & 0xfffu);
    for (i = 0; i < 6; i++) {
        u32 x = (v >> (20 - 4 * i)) & 15;
        name[5 + i] = (char)(x < 10 ? '0' + x : 'A' + x - 10);
    }
    name[11] = '.'; name[12] = 'B'; name[13] = 'I'; name[14] = 'N'; name[15] = 0;

    holder = c->file_holder();
    fs = holder ? rdp(holder, P(0x14)) : 0;
    if (!fs) { s->failed++; return; }
    {
        const u8 *vt = rdp(fs, 0);
        u32 (*open)(u8 *, const char *, u32, u32 *, u32) = (u32 (*)(u8 *, const char *, u32, u32 *, u32))rdp(vt, P(0x20));
        u32 (*write)(u8 *, u32, const void *, u32, u32) = (u32 (*)(u8 *, u32, const void *, u32, u32))rdp(vt, P(0x2c));
        u32 (*close)(u8 *, u32, u32) = (u32 (*)(u8 *, u32, u32))rdp(vt, P(0x24));
        t0 = c->tick(timer);
        if (!open(fs, name, 0, &handle, 0)) { s->failed++; return; }
        write(fs, handle, h, h->total_bytes, 0); /* the head and the body are one block of the state */
        close(fs, handle, 0);
        s->written++;
        s->write_us = c->elapsed(timer, t0, c->tick(timer), 0);
    }
}

u32 meterlog(const struct ctx *c, uptr a)
{
    struct state *s = (struct state *)*c->slot;
    u8 *holder, *timer;
    u32 now, half, i;

    if (!a) return 0;
    half = (*c->focus_guard & 1) ? c->focus_state[8] : 0;
    if (!s) {
        if (!half) return 0; /* nothing kept before the first half-press */
        holder = c->timer_holder();
        if (!holder || !rdp(holder, P(0xc))) return 0;
        s = (struct state *)c->alloc(sizeof *s);
        if (!s) return 0;
        for (i = 0; i < (u32)__builtin_offsetof(struct state, body); i++) ((u8 *)s)[i] = 0;
        now = c->tick(rdp(holder, P(0xc)));
        s->boot = now ^ now >> 12 ^ now >> 24;
        *c->slot = (uptr)s;
    }
    holder = c->timer_holder();
    timer = holder ? rdp(holder, P(0xc)) : 0;
    if (!timer) return 0;
    now = c->tick(timer);
    s->frames++;

    if (s->seq < MAX_FILES) {
        if (half && !s->was_half) {
            s->press_tick = now;
            s->held_done = 0;
            s->after_due = 1;
            record(c, s, timer, now, 0, (const u8 *)a, half);
        } else if (half && !s->held_done && c->elapsed(timer, s->press_tick, now, 0) >= HELD_US) {
            s->held_done = 1;
            record(c, s, timer, now, 1, (const u8 *)a, half);
        } else if (!half && s->after_due && c->elapsed(timer, s->last_record_tick, now, 0) >= HELD_US) {
            s->after_due = 0;
            record(c, s, timer, now, 2, (const u8 *)a, half);
        }
    }
    if (half) s->last_half_tick = now;
    s->was_half = half;
    s->last_frame_tick = c->tick(timer);
    s->have_frame = 1;
    return 0;
}
