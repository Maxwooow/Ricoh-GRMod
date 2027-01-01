/* SPDX-License-Identifier: GPL-2.0-only */
#include "ai_tracker.h"

static inline int32_t iabs32(int32_t v) { return v < 0 ? -v : v; }

static inline int32_t clamp32(int32_t v, int32_t lo, int32_t hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

static inline uint16_t clamp_u16(int32_t v) {
  if (v < 0) return 0u;
  if (v > 65535) return 65535u;
  return (uint16_t)v;
}

static void box_to_geom(const struct ai_box *b, int32_t *cx, int32_t *cy, int32_t *w, int32_t *h) {
  int32_t x0 = (int32_t)b->x0_q16;
  int32_t y0 = (int32_t)b->y0_q16;
  int32_t x1 = (int32_t)b->x1_q16;
  int32_t y1 = (int32_t)b->y1_q16;
  if (x1 < x0) x1 = x0;
  if (y1 < y0) y1 = y0;
  *w = x1 - x0;
  *h = y1 - y0;
  *cx = x0 + (*w >> 1);
  *cy = y0 + (*h >> 1);
}

static void geom_to_box(int32_t cx, int32_t cy, int32_t w, int32_t h,
                        uint16_t score, uint8_t cls, uint8_t flags,
                        struct ai_box *out) {
  int32_t hw = w >> 1;
  int32_t hh = h >> 1;
  out->x0_q16 = clamp_u16(cx - hw);
  out->y0_q16 = clamp_u16(cy - hh);
  out->x1_q16 = clamp_u16(cx + hw);
  out->y1_q16 = clamp_u16(cy + hh);
  out->score = score;
  out->cls = cls;
  out->flags = flags;
}

static int class_allowed(uint8_t cls, uint8_t mode) {
  if (mode == AI_MODE_AUTO) return cls != AI_CLS_NONE;
  if (mode == AI_MODE_HUMAN) return (cls == AI_CLS_HUMAN || cls == AI_CLS_FACE_EYE);
  if (mode == AI_MODE_ANIMAL) return (cls == AI_CLS_ANIMAL || cls == AI_CLS_PET_FACE);
  if (mode == AI_MODE_VEHICLE) return (cls == AI_CLS_VEHICLE);
  return 0;
}

/* Priority boost for fine head/eye/pet-face classes over coarse bodies */
static uint32_t class_priority_weight(uint8_t cls) {
  switch (cls) {
    case AI_CLS_FACE_EYE: return 220u;
    case AI_CLS_PET_FACE: return 220u;
    case AI_CLS_HUMAN:    return 80u;
    case AI_CLS_ANIMAL:   return 80u;
    case AI_CLS_VEHICLE:  return 60u;
    default:              return 0u;
  }
}

/* Fixed-point One Euro inspired adaptive alpha in Q8 [alpha_min_q8..alpha_max_q8].
 * Zero division: approximates linear ramp via bit shifts. */
static uint32_t adaptive_alpha_q8(const struct ai_tracker_cfg *cfg, int32_t dx, int32_t dy) {
  int32_t dist = iabs32(dx) + iabs32(dy);
  int32_t thr = (int32_t)(cfg->speed_thr_q16 ? cfg->speed_thr_q16 : 4096u);
  if (dist >= thr) return (uint32_t)cfg->alpha_max_q8;
  int32_t span = (int32_t)cfg->alpha_max_q8 - (int32_t)cfg->alpha_min_q8;
  if (span <= 0) return (uint32_t)cfg->alpha_min_q8;
  /* Compute ratio in Q8 without division: approximate using power-of-two shift */
  uint32_t ratio_q8;
  if (dist <= (thr >> 3)) ratio_q8 = 16u;
  else if (dist <= (thr >> 2)) ratio_q8 = 64u;
  else if (dist <= (thr >> 1)) ratio_q8 = 128u;
  else if (dist <= ((thr * 3) >> 2)) ratio_q8 = 192u;
  else ratio_q8 = 232u;
  return (uint32_t)cfg->alpha_min_q8 + (((uint32_t)span * ratio_q8) >> 8);
}

static inline int32_t ema_q8(int32_t cur, int32_t target, uint32_t alpha_q8) {
  return cur + (((target - cur) * (int32_t)alpha_q8) >> 8);
}

void ai_tracker_init(struct ai_tracker *t, const struct ai_tracker_cfg *cfg) {
  if (!t) return;
  uint8_t *p = (uint8_t *)t;
  for (uint32_t i = 0; i < (uint32_t)sizeof(*t); i++) p[i] = 0u;
  if (cfg) {
    t->cfg = *cfg;
  } else {
    t->cfg.acquire_score  = 420u;
    t->cfg.maintain_score = 260u;
    t->cfg.alpha_min_q8   = 56u;
    t->cfg.alpha_max_q8   = 210u;
    t->cfg.speed_thr_q16  = 4500u;
    t->cfg.coast_max_ms   = 320u;
    t->cfg.assoc_dist_q16 = 14000u;
    t->cfg.fast_acquire_score = 860u;
  }
  t->state = AI_TRK_IDLE;
}

void ai_tracker_request_tap(struct ai_tracker *t, uint16_t x_q16, uint16_t y_q16) {
  if (!t) return;
  t->tap_pending = 1u;
  t->tap_x_q16 = x_q16;
  t->tap_y_q16 = y_q16;
}

void ai_tracker_step(struct ai_tracker *t,
                     const struct ai_box *dets,
                     uint8_t det_count,
                     uint8_t mode,
                     uint32_t now_ms,
                     struct ai_snapshot *out) {
  if (!t || !out) return;
  if (det_count > AI_MAX_BOXES) det_count = AI_MAX_BOXES;

  uint8_t *op = (uint8_t *)out;
  for (uint32_t i = 0; i < (uint32_t)sizeof(*out); i++) op[i] = 0u;
  t->frame_id++;
  out->frame_id = t->frame_id;
  out->timestamp_ms = now_ms;
  out->active_mode = mode;
  out->primary_idx = 0xffu;
  out->mask_fotonation = (mode == AI_MODE_ANIMAL || mode == AI_MODE_VEHICLE) ? 1u : 0u;

  /* Copy filtered candidate boxes into snapshot */
  uint8_t cand_count = 0u;
  int32_t cand_cx[AI_MAX_BOXES], cand_cy[AI_MAX_BOXES];
  int32_t cand_w[AI_MAX_BOXES], cand_h[AI_MAX_BOXES];
  for (uint8_t i = 0; i < det_count; i++) {
    if (!class_allowed(dets[i].cls, mode)) continue;
    if (dets[i].score < t->cfg.maintain_score) continue;
    out->boxes[cand_count] = dets[i];
    out->boxes[cand_count].flags = 0u;
    box_to_geom(&dets[i], &cand_cx[cand_count], &cand_cy[cand_count],
                &cand_w[cand_count], &cand_h[cand_count]);
    cand_count++;
  }
  out->box_count = cand_count;

  int best_idx = -1;

  /* 1. Tap-to-track / manual subject switch takes immediate precedence */
  if (t->tap_pending && cand_count > 0u) {
    int32_t tx = (int32_t)t->tap_x_q16;
    int32_t ty = (int32_t)t->tap_y_q16;
    int32_t best_dist = 0x7fffffff;
    for (uint8_t i = 0; i < cand_count; i++) {
      int32_t d = iabs32(cand_cx[i] - tx) + iabs32(cand_cy[i] - ty);
      if (d < best_dist) {
        best_dist = d;
        best_idx = (int)i;
      }
    }
    t->tap_pending = 0u;
    if (best_idx >= 0) {
      /* Reset filter cleanly to the newly tapped target */
      t->cx_q16 = cand_cx[best_idx];
      t->cy_q16 = cand_cy[best_idx];
      t->w_q16 = cand_w[best_idx];
      t->h_q16 = cand_h[best_idx];
      t->vx_q16 = 0;
      t->vy_q16 = 0;
      t->locked_cls = out->boxes[best_idx].cls;
      t->locked_score = out->boxes[best_idx].score;
      t->last_seen_ms = now_ms;
      t->state = AI_TRK_LOCKED;
    }
  } else if (t->state == AI_TRK_LOCKED || t->state == AI_TRK_COASTING) {
    /* 2. Associate with existing tracked target (predicted center nearest-neighbor) */
    int32_t pred_cx = clamp32(t->cx_q16 + (t->vx_q16 >> 1), 0, 65535);
    int32_t pred_cy = clamp32(t->cy_q16 + (t->vy_q16 >> 1), 0, 65535);
    int32_t best_cost = 0x7fffffff;
    for (uint8_t i = 0; i < cand_count; i++) {
      int32_t d = iabs32(cand_cx[i] - pred_cx) + iabs32(cand_cy[i] - pred_cy);
      if (d > (int32_t)t->cfg.assoc_dist_q16) continue;
      /* Mild bonus for matching same class or upgrading body -> head/eye */
      int32_t bonus = (out->boxes[i].cls == t->locked_cls) ? 1600 : 0;
      if ((out->boxes[i].cls == AI_CLS_FACE_EYE || out->boxes[i].cls == AI_CLS_PET_FACE) &&
          (t->locked_cls == AI_CLS_HUMAN || t->locked_cls == AI_CLS_ANIMAL)) {
        bonus = 2400;
      }
      int32_t cost = d - bonus;
      if (cost < best_cost) {
        best_cost = cost;
        best_idx = (int)i;
      }
    }
    if (best_idx >= 0) {
      int32_t dx = cand_cx[best_idx] - t->cx_q16;
      int32_t dy = cand_cy[best_idx] - t->cy_q16;
      uint32_t a_q8 = adaptive_alpha_q8(&t->cfg, dx, dy);
      int32_t new_cx = ema_q8(t->cx_q16, cand_cx[best_idx], a_q8);
      int32_t new_cy = ema_q8(t->cy_q16, cand_cy[best_idx], a_q8);
      t->vx_q16 = ema_q8(t->vx_q16, new_cx - t->cx_q16, 128u);
      t->vy_q16 = ema_q8(t->vy_q16, new_cy - t->cy_q16, 128u);
      t->cx_q16 = new_cx;
      t->cy_q16 = new_cy;
      t->w_q16 = ema_q8(t->w_q16, cand_w[best_idx], a_q8);
      t->h_q16 = ema_q8(t->h_q16, cand_h[best_idx], a_q8);
      t->locked_cls = out->boxes[best_idx].cls;
      t->locked_score = out->boxes[best_idx].score;
      t->last_seen_ms = now_ms;
      t->state = AI_TRK_LOCKED;
    } else {
      /* 3. Occlusion coasting: hold with damped inertia up to coast_max_ms */
      uint32_t age_ms = (now_ms >= t->last_seen_ms) ? (now_ms - t->last_seen_ms) : 0u;
      if (age_ms <= (uint32_t)t->cfg.coast_max_ms) {
        t->vx_q16 = (t->vx_q16 * 3) >> 2;
        t->vy_q16 = (t->vy_q16 * 3) >> 2;
        t->cx_q16 = clamp32(t->cx_q16 + t->vx_q16, 0, 65535);
        t->cy_q16 = clamp32(t->cy_q16 + t->vy_q16, 0, 65535);
        t->state = AI_TRK_COASTING;
      } else {
        t->state = AI_TRK_IDLE;
        t->locked_cls = AI_CLS_NONE;
        t->locked_score = 0u;
        t->vx_q16 = 0;
        t->vy_q16 = 0;
      }
    }
  }

  /* 4. If idle, acquire highest-priority qualifying subject (Phase 3: 2-frame confirm in LiveView) */
  if (t->state == AI_TRK_IDLE && cand_count > 0u) {
    uint32_t best_rank = 0u;
    for (uint8_t i = 0; i < cand_count; i++) {
      if (out->boxes[i].score < t->cfg.acquire_score) continue;
      uint32_t rank = (uint32_t)out->boxes[i].score + class_priority_weight(out->boxes[i].cls);
      if (rank > best_rank) {
        best_rank = rank;
        best_idx = (int)i;
      }
    }
    if (best_idx >= 0) {
      int confirmed = 0;
      if (t->frame_id == 1u ||
          (t->cfg.fast_acquire_score > 0u &&
           out->boxes[best_idx].score >= t->cfg.fast_acquire_score)) {
        confirmed = 1;
      } else if (t->pending_valid) {
        int32_t pd = iabs32(cand_cx[best_idx] - t->pending_cx_q16) +
                     iabs32(cand_cy[best_idx] - t->pending_cy_q16);
        if (pd <= (int32_t)t->cfg.assoc_dist_q16) {
          confirmed = 1;
        }
      }
      if (confirmed) {
        t->cx_q16 = (t->pending_valid && t->frame_id > 1u)
                      ? ((t->pending_cx_q16 + cand_cx[best_idx]) >> 1)
                      : cand_cx[best_idx];
        t->cy_q16 = (t->pending_valid && t->frame_id > 1u)
                      ? ((t->pending_cy_q16 + cand_cy[best_idx]) >> 1)
                      : cand_cy[best_idx];
        t->w_q16 = cand_w[best_idx];
        t->h_q16 = cand_h[best_idx];
        t->vx_q16 = 0;
        t->vy_q16 = 0;
        t->locked_cls = out->boxes[best_idx].cls;
        t->locked_score = out->boxes[best_idx].score;
        t->last_seen_ms = now_ms;
        t->pending_valid = 0u;
        t->state = AI_TRK_LOCKED;
      } else {
        t->pending_valid = 1u;
        t->pending_cls = out->boxes[best_idx].cls;
        t->pending_cx_q16 = cand_cx[best_idx];
        t->pending_cy_q16 = cand_cy[best_idx];
        best_idx = -1;
      }
    } else {
      t->pending_valid = 0u;
    }
  } else if (t->state == AI_TRK_IDLE) {
    t->pending_valid = 0u;
  }

  /* 5. Emit smoothed primary box */
  out->track_state = t->state;
  if (t->state == AI_TRK_LOCKED && best_idx >= 0) {
    geom_to_box(t->cx_q16, t->cy_q16, t->w_q16, t->h_q16,
                t->locked_score, t->locked_cls, AI_BOX_FLAG_PRIMARY,
                &out->boxes[best_idx]);
    out->primary_idx = (uint8_t)best_idx;
  } else if (t->state == AI_TRK_COASTING) {
    uint8_t slot = (cand_count < AI_MAX_BOXES) ? cand_count : (AI_MAX_BOXES - 1u);
    geom_to_box(t->cx_q16, t->cy_q16, t->w_q16, t->h_q16,
                t->locked_score, t->locked_cls,
                (uint8_t)(AI_BOX_FLAG_PRIMARY | AI_BOX_FLAG_COASTING),
                &out->boxes[slot]);
    out->primary_idx = slot;
    if (slot == cand_count && out->box_count < AI_MAX_BOXES) {
      out->box_count++;
    }
  }
}
