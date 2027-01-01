/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * Lock-free seqlock state bus for asynchronous CEVA-XM4 DSP AI AF.
 * Decouples background DSP inference (5-15 Hz) from LiveView OSD rendering
 * and half-press AF handoff so neither ever stalls waiting on the other.
 *
 * Freestanding, integer-only, zero float, zero division, zero globals.
 */
#ifndef AI_STATE_BUS_H
#define AI_STATE_BUS_H

#include <stdint.h>

#define AI_BUS_MAGIC        0x41494231u /* "AIB1" */
#define AI_BUS_VERSION      1u
#define AI_MAX_BOXES        8u

/* Subject classes (aligned with future retrained 3-ch & multi-class models) */
enum ai_subject_class {
  AI_CLS_NONE     = 0,
  AI_CLS_HUMAN    = 1,
  AI_CLS_FACE_EYE = 2,
  AI_CLS_ANIMAL   = 3,
  AI_CLS_PET_FACE = 4,
  AI_CLS_VEHICLE  = 5,
  AI_CLS_GENERIC  = 6,
};

/* User-selectable AF recognition mode */
enum ai_subject_mode {
  AI_MODE_AUTO     = 0,
  AI_MODE_HUMAN    = 1,
  AI_MODE_ANIMAL   = 2,
  AI_MODE_VEHICLE  = 3,
};

/* Tracking lifecycle state */
enum ai_track_state {
  AI_TRK_IDLE      = 0,
  AI_TRK_LOCKED    = 1,
  AI_TRK_COASTING  = 2, /* Occlusion/dropout inertia hold */
};

struct ai_box {
  uint16_t x0_q16;      /* Normalized [0..65535] */
  uint16_t y0_q16;
  uint16_t x1_q16;
  uint16_t y1_q16;
  uint16_t score;       /* 0..1000 confidence */
  uint8_t  cls;         /* enum ai_subject_class */
  uint8_t  flags;       /* bit0: primary locked, bit1: coasting */
};

#define AI_BOX_FLAG_PRIMARY   0x01u
#define AI_BOX_FLAG_COASTING  0x02u

struct ai_snapshot {
  uint32_t frame_id;
  uint32_t timestamp_ms;
  uint8_t  box_count;
  uint8_t  primary_idx;     /* 0xff if none */
  uint8_t  track_state;     /* enum ai_track_state */
  uint8_t  active_mode;     /* enum ai_subject_mode */
  uint8_t  mask_fotonation; /* 1 when non-human mode should suppress stock face AF */
  uint8_t  reserved[3];
  struct ai_box boxes[AI_MAX_BOXES];
};

/* Shared-memory bus header + payload (caller allocates in uncached/flushed DDR) */
struct ai_state_bus {
  uint32_t magic;
  uint32_t version;
  volatile uint32_t seq;    /* Even = consistent, odd = write in progress */
  volatile uint32_t active_mode;
  volatile uint32_t tap_valid;
  volatile uint16_t tap_x_q16;
  volatile uint16_t tap_y_q16;
  struct ai_snapshot data;
};

void ai_bus_init(struct ai_state_bus *bus);
void ai_bus_publish(struct ai_state_bus *bus, const struct ai_snapshot *snap);
/* Returns 1 on clean consistent read, 0 if max retries exceeded or uninit. */
int  ai_bus_read(const struct ai_state_bus *bus, struct ai_snapshot *out, uint32_t max_retries);
void ai_bus_set_mode(struct ai_state_bus *bus, uint8_t mode);
uint8_t ai_bus_get_mode(const struct ai_state_bus *bus);
void ai_bus_set_tap_target(struct ai_state_bus *bus, uint16_t x_q16, uint16_t y_q16);
int  ai_bus_consume_tap_target(struct ai_state_bus *bus, uint16_t *x_q16, uint16_t *y_q16);

#endif
