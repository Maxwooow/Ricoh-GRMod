/* SPDX-License-Identifier: GPL-2.0-only */
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include "../runtime/ai_state_bus.h"
#include "../runtime/ai_tracker.h"

static struct ai_box make_box(uint16_t cx, uint16_t cy, uint16_t w, uint16_t h,
                              uint16_t score, uint8_t cls) {
  struct ai_box b;
  b.x0_q16 = (uint16_t)(cx - w / 2);
  b.y0_q16 = (uint16_t)(cy - h / 2);
  b.x1_q16 = (uint16_t)(cx + w / 2);
  b.y1_q16 = (uint16_t)(cy + h / 2);
  b.score = score;
  b.cls = cls;
  b.flags = 0u;
  return b;
}

int main(void) {
  /* 1. Seqlock bus init, publish, consistent read, torn-write rejection */
  struct ai_state_bus bus;
  ai_bus_init(&bus);
  assert(bus.magic == AI_BUS_MAGIC);
  assert(ai_bus_get_mode(&bus) == AI_MODE_AUTO);

  struct ai_snapshot snap, out;
  struct ai_tracker trk;
  ai_tracker_init(&trk, NULL);

  struct ai_box d0[2];
  d0[0] = make_box(20000, 30000, 8000, 10000, 700, AI_CLS_HUMAN);
  d0[1] = make_box(48000, 32000, 6000, 6000, 650, AI_CLS_PET_FACE);

  /* AUTO mode should prefer PET_FACE (650+220=870 > HUMAN 700+80=780) */
  ai_tracker_step(&trk, d0, 2, AI_MODE_AUTO, 1000, &snap);
  assert(snap.track_state == AI_TRK_LOCKED);
  assert(snap.primary_idx == 1);
  assert(snap.mask_fotonation == 0);
  assert(snap.boxes[snap.primary_idx].cls == AI_CLS_PET_FACE);
  ai_bus_publish(&bus, &snap);
  assert(ai_bus_read(&bus, &out, 4) == 1);
  assert(out.primary_idx == 1);
  assert(out.frame_id == 1);

  /* Simulated mid-write (odd seq) must reject tear read */
  bus.seq |= 1u;
  assert(ai_bus_read(&bus, &out, 2) == 0);
  bus.seq++;

  /* 2. Mode switch to ANIMAL sets mask_fotonation=1 and ignores HUMAN */
  ai_tracker_step(&trk, d0, 2, AI_MODE_ANIMAL, 1100, &snap);
  assert(snap.mask_fotonation == 1);
  assert(snap.box_count == 1);
  assert(snap.boxes[snap.primary_idx].cls == AI_CLS_PET_FACE);

  /* 3. Stationary jitter suppression (One Euro low alpha) */
  int32_t max_drift = 0;
  for (int i = 0; i < 6; i++) {
    uint16_t jitter = (i & 1) ? 48400 : 47600; /* +/- 400 q16 */
    struct ai_box dj = make_box(jitter, 32000, 6000, 6000, 680, AI_CLS_PET_FACE);
    ai_tracker_step(&trk, &dj, 1, AI_MODE_ANIMAL, (uint32_t)(1200 + i * 100), &snap);
    int32_t cx = (snap.boxes[snap.primary_idx].x0_q16 + snap.boxes[snap.primary_idx].x1_q16) / 2;
    int32_t drift = abs(cx - 48000);
    if (drift > max_drift) max_drift = drift;
  }
  assert(max_drift < 150); /* strongly suppressed vs raw +/-400 */

  /* 4. Occlusion coasting (dropout at +100ms holds, +500ms releases) */
  ai_tracker_step(&trk, NULL, 0, AI_MODE_ANIMAL, 1800, &snap);
  assert(snap.track_state == AI_TRK_COASTING);
  assert(snap.primary_idx == 0);
  assert((snap.boxes[0].flags & AI_BOX_FLAG_COASTING) != 0);

  ai_tracker_step(&trk, NULL, 0, AI_MODE_ANIMAL, 2300, &snap);
  assert(snap.track_state == AI_TRK_IDLE);
  assert(snap.primary_idx == 0xff);

  /* 5. Tap-to-track switches immediately to tapped subject */
  ai_bus_set_tap_target(&bus, 20000, 30000);
  uint16_t tx = 0, ty = 0;
  assert(ai_bus_consume_tap_target(&bus, &tx, &ty) == 1);
  assert(ai_bus_consume_tap_target(&bus, &tx, &ty) == 0);
  ai_tracker_request_tap(&trk, tx, ty);
  ai_tracker_step(&trk, d0, 2, AI_MODE_AUTO, 2400, &snap);
  assert(snap.track_state == AI_TRK_LOCKED);
  assert(snap.primary_idx == 0);
  assert(snap.boxes[0].cls == AI_CLS_HUMAN);

  /* 6. Fast pan responsiveness (high alpha tracks jump quickly) */
  struct ai_box df = make_box(32000, 30000, 8000, 10000, 720, AI_CLS_HUMAN);
  ai_tracker_step(&trk, &df, 1, AI_MODE_AUTO, 2500, &snap);
  int32_t cx_after = (snap.boxes[snap.primary_idx].x0_q16 + snap.boxes[snap.primary_idx].x1_q16) / 2;
  assert(cx_after > 28000); /* > 66% of 12000 jump in 1 frame */

  printf("PASS: test_modern_tracker (seqlock, mode_mask, one_euro_jitter=%d, coasting, tap_switch, fast_pan=%d)\n",
         max_drift, cx_after);
  return 0;
}
