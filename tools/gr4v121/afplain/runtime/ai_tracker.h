/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * Modern mirrorless temporal tracker for Ricoh GR IV CEVA-XM4 AI AF.
 * Features:
 *   - Subject mode filtering (Auto / Human / Animal / Vehicle)
 *   - FotoNation masking flag in non-human modes
 *   - Tap-to-track / subject switching
 *   - Velocity-adaptive fixed-point One Euro smoothing (zero float, zero div)
 *   - Occlusion coasting (inertia hold across transient dropouts)
 *   - Hysteresis acquire/release to prevent complex-scene jitter & drift
 */
#ifndef AI_TRACKER_H
#define AI_TRACKER_H

#include "ai_state_bus.h"

struct ai_tracker_cfg {
  uint16_t acquire_score;     /* Minimum score to lock a new subject (default 420) */
  uint16_t maintain_score;    /* Lower hysteresis score to keep lock (default 260) */
  uint16_t alpha_min_q8;      /* One Euro low-speed alpha in Q8 (default 56 ~= 0.22) */
  uint16_t alpha_max_q8;      /* One Euro high-speed alpha in Q8 (default 210 ~= 0.82) */
  uint16_t speed_thr_q16;     /* Motion speed reaching alpha_max (default 4500 ~= 7% frame) */
  uint16_t coast_max_ms;      /* Max occlusion coasting window in ms (default 420 ms) */
  uint16_t assoc_dist_q16;    /* Max center distance for same-target match (default 14000) */
  uint16_t fast_acquire_score;/* High-confidence 1-frame instant lock threshold (default 860, b1<=35) */
};

struct ai_tracker {
  struct ai_tracker_cfg cfg;
  uint8_t  state;             /* enum ai_track_state */
  uint8_t  locked_cls;
  uint16_t locked_score;
  int32_t  cx_q16;
  int32_t  cy_q16;
  int32_t  w_q16;
  int32_t  h_q16;
  int32_t  vx_q16;            /* Estimated velocity per update step */
  int32_t  vy_q16;
  uint32_t last_seen_ms;
  uint32_t frame_id;
  uint8_t  tap_pending;
  uint16_t tap_x_q16;
  uint16_t tap_y_q16;
  /* Phase 3: 2-frame temporal confirmation before IDLE -> LOCKED */
  uint8_t  pending_valid;
  uint8_t  pending_cls;
  int32_t  pending_cx_q16;
  int32_t  pending_cy_q16;
};

void ai_tracker_init(struct ai_tracker *t, const struct ai_tracker_cfg *cfg);
void ai_tracker_request_tap(struct ai_tracker *t, uint16_t x_q16, uint16_t y_q16);
void ai_tracker_step(struct ai_tracker *t,
                     const struct ai_box *dets,
                     uint8_t det_count,
                     uint8_t mode,
                     uint32_t now_ms,
                     struct ai_snapshot *out);

#endif
