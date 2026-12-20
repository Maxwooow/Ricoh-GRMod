// SPDX-License-Identifier: GPL-2.0-only
/*
 * More ADJ lever slots on GR III / IIIx (2.10 / 2.20 / 2.21, IIIx 1.60 / 1.70 / 1.71): the parts of AdjModeController
 * that core/src/fw/gr3x/adjslots.ts replaces or extends for slots 6..N (N = 6..8). GR IV's module
 * (tools/adjslots/adjslots.c) with GR III's object layout, settings bytes and functions.
 *
 * Position independent (-fropi -frwpi), no global data. Every firmware address comes in a context (struct ctx below)
 * that adjslots.ts appends with the addresses of the release being built (the address tables), so one module serves
 * all three releases. The stubs pass the context as the last argument.
 *
 * The controller object (operator new 0x380 instead of 0x27C) gets, after its official members:
 *   +0x27C  frame views of slots 1..N (u32[8]; the first five are also the official +0x16C..+0x17C)
 *   +0x29C  icon views of slots 1..N  (u32[8]; the first five also +0x184..+0x194)
 *   +0x2C0  the per-slot state, 2 layouts x N x 12 bytes (officially 2 x 5 x 12 at +0x1F8; the official functions
 *           that use it are patched to this place and stride, see adjslots.ts)
 *
 * Slots 6..8 are kept in three padding bytes of the user-settings record (*0x55063F34; 0x932, 0x933, 0x9B1, see
 * menu-lines.ts): bits 0..4 the ADJ function (as the official slots at 0x918 + 2k), bits 5..7 of the first byte the
 * remembered slot when it is 6..8 (1..3; 0: the official CustomStillAdjFocusPos 0x914 holds it, which only ever gets
 * 0..4, what the official firmware knows). A function that the ADJ Mode Setting list does not offer counts as none.
 */
typedef unsigned int u32;
typedef unsigned char u8;
typedef int s32;

#define CALL0(a) ((u32(*)(void))(a))()
#define CALL1(a, x) ((u32(*)(u32))(a))(x)
#define CALL2(a, x, y) ((u32(*)(u32, u32))(a))(x, y)
#define CALL3(a, x, y, z) ((u32(*)(u32, u32, u32))(a))(x, y, z)
#define CALL4(a, x, y, z, w) ((u32(*)(u32, u32, u32, u32))(a))(x, y, z, w)

struct ctx {
  u32 n;              /* slots, 6..8 */
  u32 record_ptr;     /* the address of the settings-record pointer (0x55063F34) */
  u32 ext[3];         /* the record offsets of slots 6..8 */
  u32 valid;          /* bit f: function f can be kept in a slot (the ADJ Mode Setting list's values) */
  u32 fn_table;       /* the ADJ function table (0x53B39A14), records of 0x44 bytes */
  u32 app;            /* 0x5320AD88 */
  u32 resources;      /* 0x5320B67C (app) */
  u32 icon_of;        /* 0x53293A30 (resources, function) */
  u32 frame_colour;   /* 0x53393E00 (view, colour) */
  u32 view_icon;      /* 0x5339A9A0 (view, icon) */
  u32 view_show;      /* 0x533AD3C0 (view, shown) */
  u32 view_touchable; /* 0x533AC1B4 (view, on) */
  u32 view_set_x;     /* 0x533AC568 (view, x) */
  u32 operator_new;   /* 0x536AF2A8 */
  u32 register_tap;   /* 0x533ABEB0 (view, holder) */
  u32 tap_manager;    /* 0x531A16C4 */
  u32 tap_invoker;    /* 0x531A1874 */
  u32 bind_views;     /* 0x5316CD28 (this, out, table, count) */
  u32 slot_function;  /* 0x531A2820 (this, slot), patched for slots 6..N */
  u32 set_position;   /* 0x53243560 (user data, slot): CustomStillAdjFocusPos of all eight records */
  u32 view_table;     /* the view table of N slots (adjslots.ts) */
  u32 taps;           /* the tap handlers of slots 6..N */
  u32 x0;             /* the frames' x in the free layout: x0 + pitch * k */
  u32 pitch;
  u32 fn_list;        /* ADJ Mode Setting's list of functions (0x53B4EBA0) */
  u32 fn_count;       /* its length (19) */
  u32 sub_set_icon;   /* 0x533A6A70 (line, icon) */
};
_Static_assert(sizeof(struct ctx) == 29 * 4, "struct ctx is 29 words (adjslots.ts writes them)");

#define FN_RECORD 0x44u
#define FIXED 0x270u
#define VIEWS 0x15cu
#define OFFICIAL_VIEWS 37u
#define FRAMES 0x27cu
#define ICONS 0x29cu
#define POSITION 0x914u
#define RECORDS 8u

#define AT(t, off) (*(volatile u32 *)((t) + (off)))
#define BYTE(a) (*(volatile u8 *)(a))

static u32 record(const struct ctx *c) { return AT(c->record_ptr, 0); }

/* The function kept for slot k (5 <= k < n); none for anything the list does not offer, or with no record. */
static u32 ext_function(const struct ctx *c, u32 k) {
  u32 r = record(c);
  if (!r || k < 5 || k >= c->n) return 0;
  u32 f = BYTE(r + c->ext[k - 5]) & 0x1f;
  return (c->valid >> f) & 1 ? f : 0;
}

/*
 * Call the pointer to member function at rec + off (ARM C++ ABI: {ptr, adj}; adj bit 0: virtual,
 * ptr the offset in the vtable of this + adj / 2). Returns 0 when there is none (ptr 0, not virtual).
 */
static u32 call_member(u32 t, u32 rec, u32 off, u32 *result) {
  u32 ptr = AT(rec, off), adj = AT(rec, off + 4);
  u32 obj = t + (u32)((s32)adj >> 1);
  u32 fn;
  if (adj & 1) {
    fn = AT(AT(obj, 0), ptr);
  } else {
    if (!ptr) return 0;
    fn = ptr;
  }
  *result = CALL1(fn, obj);
  return 1;
}

static u32 fn_record(const struct ctx *c, u32 f) { return c->fn_table + f * FN_RECORD; }
static u32 is_fixed(u32 t) { return BYTE(t + FIXED) == 1; }

/* SlotFunction (0x531A2820) for slot k > 4, from its out-of-range branch (officially an assertion and 0). */
u32 adj_slot_function(u32 t, u32 k, const struct ctx *c) {
  if (is_fixed(t)) return 0;
  return ext_function(c, k);
}

/*
 * After virtual function 9 (0x5319FF9C, "can the ADJ lever be used") gave 0: 1 when a slot 6..N holds a function
 * that is not disabled, as the official loop decides for slots 1..5 (none in the fixed layout).
 */
u32 adj_can_open_more(u32 t, const struct ctx *c) {
  if (is_fixed(t)) return 0;
  for (u32 k = 5; k < c->n; k++) {
    u32 f = ext_function(c, k);
    u32 r = 0;
    if (call_member(t, fn_record(c, f), 0x3c, &r)) {
      if (f == 0) r |= 1;
      if ((r & 0xff) == 0) return 1;
    } else if (f != 0) {
      return 1;
    }
  }
  return 0;
}

/* After the strip is drawn (0x531A4168, slots 1..5): slots 6..N as the official loop draws one; then the five
 * official slots at the official places in the fixed layout (movies), at the N-slot places otherwise. */
void adj_draw_more(u32 t, const struct ctx *c) {
  u32 res = CALL1(c->resources, CALL0(c->app));
  for (u32 k = 5; k < c->n; k++) {
    u32 frame = AT(t, FRAMES + 4 * k), icon = AT(t, ICONS + 4 * k);
    u32 f = CALL2(c->slot_function, t, k);
    u32 r = 0;
    u32 has = call_member(t, fn_record(c, f), 0x3c, &r);
    u32 picture = 0, shown = 0;
    if (!(has && r != 0) && f != 0) {
      picture = CALL2(c->icon_of, res, f);
      CALL2(c->frame_colour, frame, 0x10);
      shown = 1;
    }
    CALL2(c->view_icon, icon, picture);
    CALL2(c->view_show, frame, shown);
  }
  u32 fixed = is_fixed(t);
  u32 x = fixed ? 425 : c->x0, p = fixed ? 60 : c->pitch;
  for (u32 k = 0; k < 5; k++, x += p) {
    CALL2(c->view_set_x, AT(t, FRAMES + 4 * k), x);
    CALL2(c->view_set_x, AT(t, ICONS + 4 * k), x + 5);
  }
}

/* The selection frame's x (instead of View::SetX(selection, 425 + 60 slot) in 0x531A4114). */
void adj_selection_x(u32 view, u32 slot, u32 t, const struct ctx *c) {
  if (is_fixed(t)) CALL2(c->view_set_x, view, 425 + 60 * slot);
  else CALL2(c->view_set_x, view, c->x0 + c->pitch * slot);
}

/* After 0x531A2934 (which slot icons can be touched: those holding a function): slots 6..N. */
void adj_touchable_more(u32 t, const struct ctx *c) {
  for (u32 k = 5; k < c->n; k++)
    CALL2(c->view_touchable, AT(t, ICONS + 4 * k), CALL2(c->slot_function, t, k) != 0);
}

/*
 * After 0x531A1A58 (a tap on slot k's icon selects it): slots 6..N, with taps[k - 5] the handler (as
 * 0x531A48F0..0x531A4940). The functor and the holder are built as the official code does.
 */
void adj_taps_more(u32 t, const struct ctx *c) {
  for (u32 k = 5; k < c->n; k++) {
    u32 functor = CALL1(c->operator_new, 12);
    AT(functor, 0) = AT(c->taps, 4 * (k - 5));
    AT(functor, 4) = 0;
    AT(functor, 8) = t;
    volatile u32 holder[4];
    holder[0] = functor;
    holder[1] = 0;
    holder[2] = c->tap_manager;
    holder[3] = c->tap_invoker;
    CALL2(c->register_tap, AT(t, ICONS + 4 * k), (u32)holder);
    u32 manager = holder[2];
    if (manager) CALL3(manager, (u32)holder, (u32)holder, 3);
  }
}

/*
 * Instead of the constructor's BindViews(this, this + 0x15C, table, 37): the views of the table of 37 + 2 (n - 5)
 * entries (adjslots.ts: the official ones, frames and icons of n slots, in the official order of kinds: frames,
 * selection, icons) into a local array, then each to its member.
 */
void adj_bind(u32 t, const struct ctx *c) {
  u32 views[OFFICIAL_VIEWS + 6];
  u32 n = c->n;
  u32 more = 2 * (n - 5);
  CALL4(c->bind_views, t, (u32)views, c->view_table, OFFICIAL_VIEWS + more);
  for (u32 i = 0; i < OFFICIAL_VIEWS; i++) {
    u32 j;
    if (i < 9) j = i;                         /* root, texts, frames of slots 1..5 */
    else if (i == 9) j = 4 + n;               /* selection */
    else if (i < 15) j = 5 + n + (i - 10);    /* icons of slots 1..5 */
    else j = i + more;
    AT(t, VIEWS + 4 * i) = views[j];
  }
  for (u32 k = 0; k < 8; k++) {
    AT(t, FRAMES + 4 * k) = k < n ? views[4 + k] : 0;
    AT(t, ICONS + 4 * k) = k < n ? views[5 + n + k] : 0;
  }
}

/* The remembered slot of the free layout (instead of the getter of 0x914 in 0x531A2A7C). */
u32 adj_get_position(u32 user, const struct ctx *c) {
  u32 r = AT(user, 4);
  if (!r) return 0;
  u32 e = BYTE(r + c->ext[0]) >> 5;
  if (e && e + 4 < c->n) return e + 4;
  u32 p = BYTE(r + POSITION);
  return p < 5 ? p : 0;
}

/* Keep the remembered slot (instead of the setter of 0x914, which writes all eight records): 0x914 only ever
 * gets 0..4; slots 6..N in bits 5..7 of the first extra byte, of all eight records as well. */
u32 adj_set_position(u32 user, u32 p, const struct ctx *c) {
  u32 e = p >= 5 && p < c->n ? p - 4 : 0;
  for (u32 i = 0; i < RECORDS; i++) {
    u32 r = AT(user, 4 + 4 * i);
    if (r) BYTE(r + c->ext[0]) = (u8)((BYTE(r + c->ext[0]) & 0x1f) | (e << 5));
  }
  return CALL2(c->set_position, user, e ? 4 : (p < 5 ? p : 0));
}

/* ADJ Mode Setting N (j = N - 6): the list's set (value index i) ... */
void adj_menu_set(u32 i, u32 j, const struct ctx *c) {
  u32 r = record(c);
  if (i >= c->fn_count || !r) return;
  u32 f = BYTE(c->fn_list + i);
  if (f > 0x1f || !((c->valid >> f) & 1)) return;
  u32 a = r + c->ext[j];
  BYTE(a) = (u8)((BYTE(a) & 0xe0) | f);
}

/* ... and is value i current (exactly one is: anything not offered counts as none, the list's first value) ... */
u32 adj_menu_current(u32 i, u32 j, const struct ctx *c) {
  if (i >= c->fn_count) return 0;
  return BYTE(c->fn_list + i) == ext_function(c, 5 + j);
}

/* ... and the submenu line's value icon (as 0x531C4D20 for slot 1). */
void adj_menu_line(u32 line, u32 j, const struct ctx *c) {
  u32 res = CALL1(c->resources, CALL0(c->app));
  CALL2(c->sub_set_icon, line, CALL2(c->icon_of, res, ext_function(c, 5 + j)));
}
