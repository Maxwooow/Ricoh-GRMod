/* SPDX-License-Identifier: GPL-2.0-only
 *
 * GR Mod test builds: the live view's block statistics written to the card (GR IV 1.20 and 1.21;
 * `core/src/fw/gr4v121/aspect/meterlog.ts`, test option `meterLog`).  Step 1 of a metering display: the records are
 * what its zero point, the lens' fall-off towards the corners and the mapping of blocks onto the picture are worked
 * out from, on the computer (read_ml.py), and what tells how a half-press shows in the camera.  Nothing of the camera's
 * behaviour is changed.
 *
 * Five hooks, `meterlog(ctx, which, a, b)`:
 *   0  after the camera's per-frame live view AE (0x5368bd10, the call flash TTL's frame hook takes: one or the
 *      other), a = the live view exposure object.  All records are taken and written here.
 *   1  at the entry of the function that sets and clears the half-press request of the focus request state
 *      (0x533ad6e8 + 0x1D50), a = on, b = the state: an event.
 *   2  at the entry of SwitchModel::Notify (the keys of the shooting screen; sensor shift's hook), a = the switch,
 *      b = the event (two words): an event.
 *   3  the capture-ready fast path of a switch message (the call sensor shift takes), a = the message: an event.
 *   4  at the entry of the AE interface's message handler (0x536aaa88 - 0x474; flash TTL's notes have two of its
 *      commands), a = the message (its first word is the command): counted by command, and logged while a command
 *      is rare.  What the camera tells its AE at a half-press should be among them.
 * Hooks 1 to 4 run in other tasks and only add to the events and the commands.
 *
 * On the camera so far: version 1 (the frame hook alone, a record when a frame saw the half-press byte, 8, of the
 * focus request state set) wrote nothing; version 2 (the press taken by hook 1) wrote its start record and nothing
 * else, with pictures taken by half-press autofocus.  So neither that byte nor that function is the half-press of the
 * release.  Version 3 does not need to know what is: it keeps the last frames and writes around every pause of the
 * frame hook (a picture is one), and it logs the keys.
 *
 * Records (version 3), each a file "C:\MLbbbnnn.BIN" (bbb: three hex digits from the timer's count at the first frame of
 * this power-on, nnn: the record's number in this power-on), at most MAX_FILES per power-on:
 *   kind 9: the 90th frame hook of this power-on, whatever else happens; without the record buffers (no memory) it is
 *           the 128-byte head alone;
 *   kind 5: the rolling record (taken every third frame hook) as it was when the frame hook paused for more than
 *           100 ms: the last frames before a picture, or before whatever stopped the live view AE;
 *   kind 4: the first frame hook after such a pause;
 *   kind 3: the first frame hook that sees an autofocus request (byte 8, 0xB, 0xC, 0xD, 0x11 or 0x12 of the state);
 *   kind 2: the first frame hook that sees none again.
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
 *                                          each: the timer's count, what, two words:
 *                                            1 / 2  hook 1 called with on / off: the state's bytes 8..0xB, 0xC..0xF
 *                                            3      the frame hook ran after more than 100 ms without: the gap in
 *                                                   microseconds, 1 with an autofocus request
 *                                            4, 5   the frame hook found the state changed: bytes 8..0xB, 0xC..0xF
 *                                                   (4) and 0x10..0x13, 0x14..0x17 (5)
 *                                            6      a key (hook 2): the switch << 8 | the event's kind (its low
 *                                                   byte), the event's value
 *                                            7      a switch message on the fast path (hook 3): its first word
 *                                          a key or a message that repeats the one before it is not added again)
 *  12 the AE's commands                  (16 bytes: their number so far, the ring's length, the number of different
 *                                          commands, the number logged; then CMDS entries of 16 bytes: the command,
 *                                          how often, the timer's count at the first and at the last; then the ring,
 *                                          16 bytes each: the timer's count, the command, the message's second word,
 *                                          which one of this command it is.  A command is logged its first
 *                                          CMD_LOGGED times.)
 * A section whose object is not there has 0 bytes.  What the fields mean beyond the ones named here is for the
 * computer to find (records taken with one setting changed at a time).
 *
 * State: a small allocation (operator new) at the first frame, its pointer in the RAM word flash TTL uses, and two
 * record buffers at the 30th frame.  The events are added from several tasks without a lock: one can be lost.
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

#define VERSION 3
#define MAGIC 0x4c4d5247u /* "GRML" */
#define SECTIONS 13
#define MAX_BLOCKS 4096u
#define MAX_ROWS 128u
#define GAP_US 100000u
#define MAX_FILES 400u
#define SHOTS_FRAME 30u
#define START_FRAME 90u
#define ROLL_EVERY 3u
#define RING 256u
#define CMDS 48u
#define CMD_RING 160u
#define CMD_LOGGED 80u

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
#define N_COMMANDS (16u + 16u * CMDS + 16u * CMD_RING)
#define N_FIXED (N_RECORD + N_SET + N_LVX + N_OBJECT + N_OBJECT_TAIL + N_RESULT + N_RESULT_TAIL + N_FS + N_SETTINGS + N_FOCUS + N_EVENTS + N_COMMANDS)

#define FLAG_BUFFERS 1u  /* the two record buffers are there */

struct head {
    u32 magic, version, head_bytes, total_bytes;
    u32 seq;            /* records of this power-on written or tried before this one */
    u32 kind;
    u32 tick;           /* the timer's count when the record was taken */
    u32 af_us;          /* since the frame hook first saw the autofocus request that is on (0: none) */
    u32 frame_us;       /* since the frame hook before */
    u32 frames;         /* frame hook calls of this power-on when the record was taken */
    u32 columns, rows;
    u32 written;        /* records of this power-on the card took */
    u32 failed;         /* records the card did not take (open failed) */
    u32 write_us;       /* how long writing the record before this one took */
    u32 half;           /* byte 8 of the focus request state when the record was taken */
    u32 bytes[SECTIONS];
    u32 af;             /* the state's bytes 8, 0xB, 0xC, 0xD (low to high) */
    u32 flags;
    u32 copy_us;        /* how long taking this record took */
};
typedef char head_is_128_bytes[sizeof(struct head) == 128 ? 1 : -1];

struct shot {
    struct head head;
    u8 body[N_FIXED + MAX_BLOCKS * 5u * 4u];
};

struct event { u32 tick, what, a, b; };
struct command { u32 code, count, first, last; };

struct state {
    u32 frames, seq, written, failed, write_u;
    u32 last_frame_tick, have_frame, boot, start_done, tried_buffers;
    u32 af_was, af_tick, roll_valid;
    u32 focus_was[4];               /* the state's bytes 8..0x17 at the frame hook before */
    volatile u32 keys, last_key[2], last_message;
    const u8 *object;               /* the live view exposure object, as the frame hook last got it */
    struct shot *cur, *roll;
    volatile u32 events;            /* the 16 bytes before the ring: section 11 is copied from here */
    u32 ring_length;
    u32 events_pad[2];
    struct event ring[RING];
    volatile u32 commands;          /* the 16 bytes before the table: section 12 is copied from here */
    u32 command_ring_length, command_kinds, commands_logged;
    struct command table[CMDS];
    struct event command_ring[CMD_RING];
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

static const u8 *focus(const struct ctx *c) { return (*c->focus_guard & 1) ? (const u8 *)c->focus_state : 0; }

static void fill_head(const struct ctx *c, struct state *s, struct head *h, u8 *timer, u32 now, u32 kind)
{
    const u8 *st = focus(c);
    clear(h, sizeof *h);
    h->magic = MAGIC;
    h->version = VERSION;
    h->head_bytes = sizeof *h;
    h->total_bytes = sizeof *h;
    h->kind = kind;
    h->tick = now;
    h->af_us = s->af_was ? c->elapsed(timer, s->af_tick, now, 0) : 0;
    h->frame_us = s->have_frame ? c->elapsed(timer, s->last_frame_tick, now, 0) : 0;
    h->frames = s->frames;
    h->half = st ? st[8] : 0;
    h->af = st ? (u32)st[8] | (u32)st[0xb] << 8 | (u32)st[0xc] << 16 | (u32)st[0xd] << 24 : 0;
    h->flags = s->cur && s->roll ? FLAG_BUFFERS : 0;
}

/* Take a record into `shot`: nothing is written to the card here. */
static void take(const struct ctx *c, struct state *s, struct shot *shot, u8 *timer, u32 now, u32 kind)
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

    fill_head(c, s, h, timer, now, kind);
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
    SECTION(focus(c), N_FOCUS);
    SECTION(raw, rows * 5u * columns * 4u);
    SECTION((const u8 *)&s->events, N_EVENTS);
    SECTION((const u8 *)&s->commands, N_COMMANDS);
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
    h->write_us = s->write_u;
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
        s->write_u = c->elapsed(timer, t0, c->tick(timer), 0);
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
    const u8 *st;
    u32 now, any, gap, paused, k, f[4];

    if (!object || !timer) return;
    now = c->tick(timer);
    if (!s) {
        s = (struct state *)c->alloc(sizeof *s);
        if (!s) return;
        clear(s, sizeof *s);
        s->ring_length = RING;
        s->command_ring_length = CMD_RING;
        s->boot = now ^ now >> 12 ^ now >> 24;
        *c->slot = (uptr)s;
    }
    st = focus(c);
    for (k = 0; k < 4; k++) f[k] = st ? *(const u32 *)(st + 8 + 4 * k) : 0;
    any = st && (st[8] || st[0xb] || st[0xc] || st[0xd] || st[0x11] || st[0x12]);
    gap = s->have_frame ? c->elapsed(timer, s->last_frame_tick, now, 0) : 0;
    paused = gap > GAP_US;
    s->object = object;
    s->frames++;
    if (paused) event(s, now, 3, gap, any);
    if (f[0] != s->focus_was[0] || f[1] != s->focus_was[1] || f[2] != s->focus_was[2] || f[3] != s->focus_was[3]) {
        event(s, now, 4, f[0], f[1]);
        event(s, now, 5, f[2], f[3]);
        for (k = 0; k < 4; k++) s->focus_was[k] = f[k];
    }
    if (any && !s->af_was) s->af_tick = now;

    if (s->frames >= SHOTS_FRAME && !s->tried_buffers) {
        struct shot *x, *y;
        s->tried_buffers = 1;
        x = (struct shot *)c->alloc(sizeof *x);
        y = x ? (struct shot *)c->alloc(sizeof *y) : 0;
        if (y) { s->cur = x; s->roll = y; }
    }
    if (s->frames >= START_FRAME && !s->start_done && s->seq < MAX_FILES) {
        s->start_done = 1;
        if (s->cur) { take(c, s, s->cur, timer, now, 9); write_out(c, s, &s->cur->head, timer); }
        else { fill_head(c, s, &s->mini, timer, now, 9); write_out(c, s, &s->mini, timer); }
        now = c->tick(timer); /* writing took time */
    }
    if (s->cur) {
        if (paused) {
            if (s->roll_valid && s->seq < MAX_FILES) { write_out(c, s, &s->roll->head, timer); now = c->tick(timer); }
            s->roll_valid = 0;
            if (s->seq < MAX_FILES) { take(c, s, s->cur, timer, now, 4); write_out(c, s, &s->cur->head, timer); now = c->tick(timer); }
        }
        if (!any != !s->af_was && s->seq < MAX_FILES) {
            take(c, s, s->cur, timer, now, any ? 3 : 2);
            write_out(c, s, &s->cur->head, timer);
            now = c->tick(timer);
        }
    }
    s->af_was = any;
    if (s->roll && s->seq < MAX_FILES && s->frames % ROLL_EVERY == 0) {
        take(c, s, s->roll, timer, now, 5);
        s->roll_valid = 1;
    }
    s->last_frame_tick = c->tick(timer);
    s->have_frame = 1;
}

/* Hooks 1 to 3, in other tasks: an event, nothing else. */
static void note(const struct ctx *c, u32 what, u32 x, u32 y)
{
    struct state *s = (struct state *)*c->slot;
    u8 *timer;

    if (!s) return;
    if (what == 6) {
        s->keys++;
        if (s->last_key[0] == x && s->last_key[1] == y) return;
        s->last_key[0] = x; s->last_key[1] = y;
    } else if (what == 7) {
        if (s->last_message == x) return;
        s->last_message = x;
    }
    timer = the_timer(c);
    if (!timer) return;
    event(s, c->tick(timer), what, x, y);
}

/* Hook 4, in the AE interface's task: the command counted, and logged while it is rare. */
static void command(const struct ctx *c, u32 code, u32 arg)
{
    struct state *s = (struct state *)*c->slot;
    struct command *e = 0;
    u8 *timer;
    u32 k, now;

    if (!s) return;
    timer = the_timer(c);
    if (!timer) return;
    now = c->tick(timer);
    s->commands++;
    for (k = 0; k < s->command_kinds; k++) if (s->table[k].code == code) { e = &s->table[k]; break; }
    if (!e) {
        if (s->command_kinds >= CMDS) return;
        e = &s->table[s->command_kinds];
        e->code = code; e->count = 0; e->first = now;
        s->command_kinds++;
    }
    e->count++;
    e->last = now;
    if (e->count <= CMD_LOGGED) {
        struct event *r = &s->command_ring[s->commands_logged % CMD_RING];
        r->tick = now; r->what = code; r->a = arg; r->b = e->count;
        s->commands_logged++;
    }
}

u32 meterlog(const struct ctx *c, u32 which, uptr a, uptr b)
{
    if (which == 0) frame(c, (const u8 *)a);
    else if (which == 1) { if (b) note(c, a ? 1 : 2, *(const u32 *)(b + 8), *(const u32 *)(b + 0xc)); }
    else if (which == 2) { if (b) note(c, 6, (u32)a << 8 | (*(const u32 *)b & 0xffu), *(const u32 *)(b + 4)); }
    else if (which == 3) { if (a) note(c, 7, *(const u32 *)a, 0); }
    else if (which == 4) { if (a) command(c, *(const u32 *)a, *(const u32 *)(a + 4)); }
    return 0;
}
