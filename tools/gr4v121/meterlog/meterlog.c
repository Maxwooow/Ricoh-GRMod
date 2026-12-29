/* SPDX-License-Identifier: GPL-2.0-only
 *
 * GR Mod test builds: the live view's block statistics written to the card around a half-press (GR IV 1.20 and 1.21;
 * `core/src/fw/gr4v121/aspect/meterlog.ts`, test option `meterLog`).  Step 1 of a metering display: the records are
 * what its zero point, the lens' fall-off towards the corners and the mapping of blocks onto the picture are worked
 * out from, on the computer (read_ml.py).  Nothing of the camera's behaviour is changed.
 *
 * Two hooks, `meterlog(ctx, which, a, b)`:
 *   0  after the camera's per-frame live view AE (0x5368bd10, the call flash TTL's frame hook takes: one or the
 *      other), a = the live view exposure object.  All files are written here.
 *   1  at the entry of the function that sets and clears the half-press request (0x533ad6e8 + 0x1D50: byte 8 of the focus
 *      request state, which the shooting screen reads for its focus frames), a = on, b = the state.  It runs in the
 *      task of the buttons: at a press it only copies the record into memory (kind 0), the next frame hook writes it.
 *      Version 1 had the frame hook alone, waiting to see byte 8 set, and wrote nothing on the camera.
 *
 * Records (version 2), each a file "C:\MLbbbnnn.BIN" (bbb: three hex digits from the timer's count at the first frame of
 * this power-on, nnn: the record's number in this power-on), at most MAX_FILES per power-on:
 *   kind 9: the 90th frame hook of this power-on, whatever else happens ("the module runs and the card takes files");
 *           without the two record buffers (no memory) it is the 128-byte head alone;
 *   kind 0: taken at the press by hook 1;
 *   kind 3: the first frame hook that sees byte 8 set in a press;
 *   kind 1: the first frame hook at least HELD_US into the press with byte 8 still set;
 *   kind 2: the first frame hook with byte 8 clear after the press was released (after a picture: the live view is back).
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
 *  11 the events                          (16 bytes: their number so far, the ring's length; then the ring, 16 bytes
 *                                          each: the timer's count, what, two words.  what 1 / 2: hook 1 called with
 *                                          on / off, the state's bytes 8..0xB and 0xC..0xF before it; 3: the frame
 *                                          hook ran after more than 100 ms without, the gap in microseconds)
 * A section whose object is not there has 0 bytes.  What the fields mean beyond the ones named here is for the
 * computer to find (records taken with one setting changed at a time).
 *
 * State: a small allocation (operator new) at the first frame, its pointer in the RAM word flash TTL uses, and two
 * record buffers at the 30th frame.  The two hooks run in different tasks: the press copy is handed over with one
 * flag (hook 1 fills its buffer only while the flag is clear, the frame hook clears it after writing).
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

#define VERSION 2
#define MAGIC 0x4c4d5247u /* "GRML" */
#define SECTIONS 12
#define MAX_BLOCKS 4096u
#define MAX_ROWS 128u
#define HELD_US 500000u
#define GAP_US 100000u
#define MAX_FILES 300u
#define SHOTS_FRAME 30u
#define START_FRAME 90u
#define RING 64u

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
#define N_EVENTS (16u + 16u * RING)
#define N_FIXED (N_RECORD + N_SET + N_LVX + N_OBJECT + N_OBJECT_TAIL + N_RESULT + N_RESULT_TAIL + N_FS + N_SETTINGS + N_FOCUS + N_EVENTS)

#define FLAG_BUFFERS 1u  /* the two record buffers are there */
#define FLAG_BUTTONS 2u  /* taken by hook 1, in the task of the buttons */
#define FLAG_OWN_PRESS 4u /* this press was first noticed by the frame hook, not by hook 1 */

struct head {
    u32 magic, version, head_bytes, total_bytes;
    u32 seq;            /* records of this power-on written or tried before this one */
    u32 kind;
    u32 tick;           /* the timer's count when the record was taken */
    u32 press_us;       /* since the press began */
    u32 frame_us;       /* since the frame hook before (a frame hook's own record: the gap to the one before it) */
    u32 frames;         /* frame hook calls of this power-on */
    u32 columns, rows;
    u32 written;        /* records of this power-on the card took */
    u32 failed;         /* records the card did not take (open failed) */
    u32 write_us;       /* how long writing the record before this one took */
    u32 half;           /* the half-press byte when the record was taken */
    u32 bytes[SECTIONS];
    u32 presses;        /* presses hook 1 has seen in this power-on */
    u32 flags;
    u32 copy_us;        /* how long taking this record took */
    u32 missed;         /* presses hook 1 could not take (its buffer still waiting to be written, or no buffers) */
};
typedef char head_is_128_bytes[sizeof(struct head) == 128 ? 1 : -1];

struct shot {
    struct head head;
    u8 body[N_FIXED + MAX_BLOCKS * 5u * 4u];
};

struct event { u32 tick, what, a, b; };

struct state {
    u32 frames, seq, written, failed, write_us;
    u32 last_frame_tick, have_frame, boot, start_done, tried_buffers;
    volatile u32 in_press, press_tick, saw, held_done, released, own_press;
    u32 presses, missed;
    const u8 *volatile object;      /* the live view exposure object, as the frame hook last got it */
    struct shot *cur, *volatile pend;
    volatile u32 pending;           /* pend holds a press not written yet */
    u32 events, ring_length;        /* the 16 bytes before the ring: section 11 is copied from here */
    u32 events_pad[2];
    struct event ring[RING];
    struct head mini;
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

static void event(struct state *s, u32 tick, u32 what, u32 x, u32 y)
{
    struct event *e = &s->ring[s->events % RING];
    e->tick = tick; e->what = what; e->a = x; e->b = y;
    s->events++;
}

static void clear(void *p, u32 n)
{
    u32 i;
    for (i = 0; i < n; i++) ((volatile u8 *)p)[i] = 0;
}

static void fill_head(const struct ctx *c, struct state *s, struct head *h, u8 *timer, u32 now, u32 kind, u32 flags)
{
    clear(h, sizeof *h);
    h->magic = MAGIC;
    h->version = VERSION;
    h->head_bytes = sizeof *h;
    h->total_bytes = sizeof *h;
    h->kind = kind;
    h->tick = now;
    h->press_us = s->in_press ? c->elapsed(timer, s->press_tick, now, 0) : 0;
    h->frame_us = s->have_frame ? c->elapsed(timer, s->last_frame_tick, now, 0) : 0;
    h->frames = s->frames;
    h->half = (*c->focus_guard & 1) ? c->focus_state[8] : 0;
    h->presses = s->presses;
    h->flags = flags | (s->cur && s->pend ? FLAG_BUFFERS : 0) | (s->own_press ? FLAG_OWN_PRESS : 0);
    h->missed = s->missed;
}

/* Take a record into `shot`: nothing is written to the card here. */
static void take(const struct ctx *c, struct state *s, struct shot *shot, u8 *timer, u32 now, u32 kind, u32 flags)
{
    struct head *h = &shot->head;
    const u8 *object = s->object, *raw;
    u8 *holder, *set, *result, *lvx, *rec, *fs, *d = shot->body;
    u32 columns, rows, n, k = 0;

    set = object ? rdp(object, P(8)) : 0;
    result = set ? rdp(set, P(8)) : 0;
    lvx = object ? rdp(object, P(0x1474)) : 0;
    holder = c->ae_holder();
    rec = holder ? rdp(holder, P(8)) : 0;
    fs = object ? rdp(object, P(0x20)) : 0;
    columns = result ? *(u16 *)result : 0;
    rows = result ? *(u16 *)(result + 2) : 0;
    raw = result ? rdp(result, P(RESULT_TAIL + 0xc)) : 0;
    if (!columns || !rows || rows > MAX_ROWS || columns * rows > MAX_BLOCKS || ((uptr)raw & 3)) raw = 0;

    fill_head(c, s, h, timer, now, kind, flags);
    h->columns = columns;
    h->rows = rows;
#define SECTION(p, len) do { n = put(d, (p), (len)); h->bytes[k++] = n; d += n; } while (0)
    SECTION(rec, N_RECORD);
    SECTION(set, N_SET);
    SECTION(lvx, N_LVX);
    SECTION(object, N_OBJECT);
    SECTION(object ? object + P(OBJECT_TAIL) : 0, N_OBJECT_TAIL);
    SECTION(result, N_RESULT);
    SECTION(result ? result + P(RESULT_TAIL) : 0, N_RESULT_TAIL);
    SECTION(fs, N_FS);
    SECTION(c->settings, N_SETTINGS);
    SECTION((*c->focus_guard & 1) ? (const u8 *)c->focus_state : 0, N_FOCUS);
    SECTION(raw, rows * 5u * columns * 4u);
    SECTION((const u8 *)&s->events, N_EVENTS);
#undef SECTION
    h->total_bytes = (u32)sizeof *h + (u32)(d - shot->body);
    h->copy_us = c->elapsed(timer, now, c->tick(timer), 0);
}

/* Write a record (its head and what follows it in memory): the frame hook only. */
static void write_out(const struct ctx *c, struct state *s, struct head *h, u8 *timer)
{
    u8 *holder, *fs;
    u32 i, v, handle = 0, t0;
    char name[16];

    h->seq = s->seq;
    h->written = s->written;
    h->failed = s->failed;
    h->write_us = s->write_us;
    name[0] = 'C'; name[1] = ':'; name[2] = '\\'; name[3] = 'M'; name[4] = 'L';
    v = (s->boot & 0xfffu) << 12 | (s->seq & 0xfffu);
    for (i = 0; i < 6; i++) {
        u32 x = (v >> (20 - 4 * i)) & 15;
        name[5 + i] = (char)(x < 10 ? '0' + x : 'A' + x - 10);
    }
    name[11] = '.'; name[12] = 'B'; name[13] = 'I'; name[14] = 'N'; name[15] = 0;
    s->seq++;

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
        write(fs, handle, h, h->total_bytes, 0); /* the head and the body are one block */
        close(fs, handle, 0);
        s->written++;
        s->write_us = c->elapsed(timer, t0, c->tick(timer), 0);
    }
}

static u8 *the_timer(const struct ctx *c)
{
    u8 *holder = c->timer_holder();
    return holder ? rdp(holder, P(0xc)) : 0;
}

static void frame(const struct ctx *c, const u8 *object)
{
    struct state *s = (struct state *)*c->slot;
    u8 *timer = the_timer(c);
    u32 now, half, gap;

    if (!object || !timer) return;
    now = c->tick(timer);
    if (!s) {
        s = (struct state *)c->alloc(sizeof *s);
        if (!s) return;
        clear(s, sizeof *s);
        s->ring_length = RING;
        s->boot = now ^ now >> 12 ^ now >> 24;
        *c->slot = (uptr)s;
    }
    half = (*c->focus_guard & 1) ? c->focus_state[8] : 0;
    gap = s->have_frame ? c->elapsed(timer, s->last_frame_tick, now, 0) : 0;
    s->object = object;
    s->frames++;
    if (gap > GAP_US) event(s, now, 3, gap, half);

    if (s->frames >= SHOTS_FRAME && !s->tried_buffers) {
        struct shot *x, *y;
        s->tried_buffers = 1;
        x = (struct shot *)c->alloc(sizeof *x);
        y = x ? (struct shot *)c->alloc(sizeof *y) : 0;
        if (y) { s->cur = x; s->pend = y; }
    }
    if (half && !s->in_press) { /* a press hook 1 did not announce */
        s->press_tick = now;
        s->saw = 0; s->held_done = 0; s->released = 0; s->own_press = 1;
        s->in_press = 1;
    }
    if (s->seq < MAX_FILES) {
        if (s->pending) {
            write_out(c, s, &s->pend->head, timer);
            s->pending = 0;
            now = c->tick(timer); /* writing took time */
        }
        if (s->frames >= START_FRAME && !s->start_done) {
            s->start_done = 1;
            if (s->cur) { take(c, s, s->cur, timer, now, 9, 0); write_out(c, s, &s->cur->head, timer); }
            else { fill_head(c, s, &s->mini, timer, now, 9, 0); write_out(c, s, &s->mini, timer); }
            now = c->tick(timer);
        }
    }
    if (s->in_press) {
        u32 kind = 99, can = s->cur && s->seq < MAX_FILES;
        if (half && !s->saw) { s->saw = 1; kind = 3; }
        else if (half && !s->held_done && c->elapsed(timer, s->press_tick, now, 0) >= HELD_US) { s->held_done = 1; kind = 1; }
        else if (!half && (s->released || s->saw)) kind = 2;
        if (kind != 99) {
            if (can) take(c, s, s->cur, timer, now, kind, 0);
            if (kind == 2) { s->in_press = 0; s->own_press = 0; }
            if (can) write_out(c, s, &s->cur->head, timer);
        }
    }
    s->last_frame_tick = c->tick(timer);
    s->have_frame = 1;
}

/* The camera is about to set (on) or clear the half-press request of `st`.  The task of the buttons: memory only. */
static void buttons(const struct ctx *c, u32 on, const u8 *st)
{
    struct state *s = (struct state *)*c->slot;
    u8 *timer;
    u32 now;

    if (!s || !st) return;
    timer = the_timer(c);
    if (!timer) return;
    now = c->tick(timer);
    event(s, now, on ? 1 : 2, *(const u32 *)(st + 8), *(const u32 *)(st + 0xc));
    if (!on) {
        if (st[8]) s->released = 1;
        return;
    }
    if (st[8] || st[0xb] || st[0xc] || st[0xd]) return; /* the camera's function sets nothing then */
    s->presses++;
    s->press_tick = now;
    s->saw = 0; s->held_done = 0; s->released = 0; s->own_press = 0;
    s->in_press = 1;
    if (s->pend && !s->pending && s->object && s->seq < MAX_FILES) {
        take(c, s, s->pend, timer, now, 0, FLAG_BUTTONS);
        s->pending = 1;
    } else s->missed++;
}

u32 meterlog(const struct ctx *c, u32 which, uptr a, uptr b)
{
    if (which == 0) frame(c, (const u8 *)a);
    else if (which == 1) buttons(c, (u32)a, (const u8 *)b);
    return 0;
}
