/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * CEVA-XM4 Hardware AI DSP backend for GRMod v1.21 subject recognition.
 * Implements the exact subject_net.h ABI (subj_check / subj_run) so GRMod's
 * proven LiveView NV12 2x2 sampler, AF getter injection, Follow/Continuous
 * point-move, and JPEG/DNG MakerNote diagnostics work unchanged.
 *
 * Target: Ricoh GR IV v1.21 (Socionext Milbeaut M10V, ARMv7-A + CEVA-XM4 DSP).
 * Strict PIC (-fropi -frwpi), freestanding, soft-float, zero VFP, zero division.
 */
#include "subject_net.h"
#include "ai_state_bus.h"
#include "ai_tracker.h"

/* ---- GR IV v1.21 verified RTOS addresses --------------------------------- */
#define V121_CREATE_DSP_SVC   0x5398eec4u
#define V121_GET_DSP_SVC      0x5398ef44u
#define V121_START_DSP        0x5398f894u
#define V121_SEND_MSG         0x5398fa40u
#define V121_WAIT_MSG         0x5398fd5cu
#define V121_STOP_DSP         0x539902d0u
#define V121_LOAD_DSP         0x539903f4u
#define V121_OS_EF_WAIT       0x53903d38u
#define V121_OS_EF_CLEAR      0x53903c80u
#define V121_GET_CACHE_MGR    0x53918d48u
#define V121_INVAL_DCACHE     0x53918d54u
#define V121_FLUSH_DCACHE     0x53918dc4u

#define V121_ORIENT_GUARD     0x5537b2a0u
#define V121_ORIENT_SVC_PTR   0x5537b2a8u
#define V121_ORIENT_LIVE_OFF  0xd8u   /* GetCameraOrientation (0x5377be40->0x53782538): 0=U 1=L 2=D 3=R 4=TU 5=TD */

/* ---- Zero-collision DSP shared DRAM layout (proven on GR IV hardware) ---- */
#define DSP_BOOT_ADDR         0x52100000u
#define MEAN_WEIGHTS_VA       0x52960000u
#define HEAD_WEIGHTS_VA       0x52a057c0u
#define TENSOR_IN_VA          0x52b00000u
#define TENSOR_IN_COL_OFF     4u          /* 06_DSP.bin reads centered cols 4..59 inside stride-64 input */
#define HEATMAP_OUT_VA        0x52b09a00u
#define HEATMAP_LEN           0x5400u
#define WORK_BUF_FLUSH_LEN    0xee00u
#define TENSOR_MSG_VA         0x52c00000u
#define RESP_BUF_VA           0x52c00040u
#define DSP_STATUS_VA         0x52c00100u
#define DSP_DESC_VA           0x52c00200u
#define AI_BUS_VA             0x52c00600u
#define AI_TRACKER_VA         0x52c00800u
#define DSP_DUMP_VA           0x52c10000u

#define DSP_STATUS_MAGIC      0x44535032u /* "DSP2" */
#define DSP_POLL_MAX_CYCLES   67500000u   /* ~150 ms @ 450 MHz */
#define DSP_POLL_MAX_ITERS    60000u      /* ~150 ms fallback cap if PMCCNTR is 0 */

/* ---- K-3 III Letterbox & Softmax constants ------------------------------- */
#define IN_W                  96u
#define IN_H                  64u
#define LB_ROW_MIN            9u
#define LB_ROW_MAX            46u
#define LB_ACTIVE_H           38u
#define CH1_OTHER_MAX               130u
#define CH1_PEAK_OTHER_MAX          85u
#define CH1_MAINTAIN_PEAK_OTHER_MAX 95u
#define CH1_MIN_LOCAL               3u
#define CH2_OTHER_MAX               45u
#define CH2_MAINTAIN_PEAK_OTHER_MAX 55u
#define CH2_MIN_LOCAL               14u
#define LOCAL_RADIUS_CH1            4
#define LOCAL_RADIUS_CH2            8
#define HYST_WIN_R                  8
#define HYST_WIN_C                  10
#define HYST_SWITCH_MARGIN_CH1      25u
#define HYST_SWITCH_MAX_OTHER_CH1   45u
#define HYST_SWITCH_MARGIN_CH2      15u
#define HYST_SWITCH_MAX_OTHER_CH2   25u

#define DSP_FAIL_BACKOFF_1    20u         /* ~2 s after 1st load/boot failure (card mount grace) */
#define DSP_FAIL_BACKOFF_2    40u         /* ~4 s after 2nd failure */
#define DSP_FAIL_BACKOFF_SLOW 50u         /* ~5 s periodic hot-plug probe after >=3 failures (never permanently latches off) */

struct dsp_runtime_status {
  uint32_t magic;
  uint32_t loaded;
  uint32_t last_orient;
  uint32_t runs;
  uint32_t last_err;       /* 0=ok, 1=no_svc, 2=load, 3=start, 4=send, 5=timeout, 6=wait, 7=no_subj, 8=cooldown */
  uint32_t last_tier;      /* 0=none, 1=ch1_head, 2=ch2_body */
  uint32_t last_other;
  uint32_t last_local_cnt;
  uint32_t last_cycles;
  uint32_t last_orient_diag;
  uint32_t fail_streak;    /* consecutive LoadDsp / StartDsp / timeout failures */
  uint32_t retry_after_run;/* cooldown gate: skip DSP until runs >= retry_after_run (0xffffffff = latched off) */
};

static const uint8_t K3_DESC[728] = {
  0x70u, 0xc3u, 0x02u, 0x53u, 0x74u, 0xc3u, 0x02u, 0x53u, 0xffu, 0xffu, 0xffu, 0xffu, 0x01u, 0x00u, 0x00u, 0x00u,
  0x01u, 0x00u, 0x00u, 0x00u, 0x40u, 0x00u, 0x00u, 0x00u, 0x01u, 0x00u, 0x00u, 0x00u, 0xc0u, 0xffu, 0xffu, 0xffu,
  0xc0u, 0xffu, 0xffu, 0xffu, 0x40u, 0x00u, 0x00u, 0x00u, 0x40u, 0x00u, 0x00u, 0x00u, 0xffu, 0xffu, 0xffu, 0xffu,
  0x40u, 0x00u, 0x00u, 0x00u, 0x01u, 0x00u, 0x00u, 0x00u, 0x9au, 0x99u, 0x99u, 0x99u, 0x99u, 0x99u, 0xe9u, 0x3fu,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0xcdu, 0xccu, 0xccu, 0xccu, 0xccu, 0xccu, 0xecu, 0x3fu, 0x33u, 0x33u, 0x33u, 0x33u, 0x33u, 0x33u, 0xd3u, 0xbfu,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x66u, 0x66u, 0x66u, 0x66u, 0x66u, 0x66u, 0xe6u, 0x3fu,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x04u, 0x56u, 0x0eu, 0x2du, 0xb2u, 0x9du, 0xefu, 0x3fu, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x02u, 0x2bu, 0x87u, 0x16u, 0xd9u, 0xceu, 0xefu, 0x3fu,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x66u, 0x66u, 0x66u, 0x66u, 0x66u, 0x66u, 0xeeu, 0x3fu, 0xe8u, 0xc1u, 0xcdu, 0x53u, 0x10u, 0x25u, 0x93u, 0x53u,
  0xb0u, 0x3bu, 0x87u, 0x53u, 0xf7u, 0x0du, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x37u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0xc0u, 0x0du, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0xf0u, 0x3fu, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0xf0u, 0x3fu,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0xf0u, 0x3fu, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0xf0u, 0x3fu,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0xf0u, 0x3fu, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u,
  0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0xf0u, 0x3fu,
  0x31u, 0x39u, 0x44u, 0x65u, 0x65u, 0x70u, 0x4cu, 0x65u, 0x61u, 0x72u, 0x6eu, 0x69u, 0x6eu, 0x67u, 0x53u, 0x65u,
  0x72u, 0x76u, 0x69u, 0x63u, 0x65u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0x00u, 0xc8u, 0x23u, 0x93u, 0x53u,
  0x70u, 0xd2u, 0x02u, 0x53u, 0x98u, 0xd2u, 0x02u, 0x53u, 0x90u, 0xc3u, 0x02u, 0x53u, 0x44u, 0xc4u, 0x02u, 0x53u,
  0xd8u, 0xc3u, 0x02u, 0x53u, 0x00u, 0x00u, 0x00u, 0x00u,
};

static const uint8_t EXP_LUT[16] = {
  255u, 199u, 155u, 121u, 94u, 73u, 57u, 44u,
  35u,  27u,  21u,  16u,  13u, 10u,  8u,  6u
};

static inline uint32_t rd32(uintptr_t a) { return *(const volatile uint32_t *)a; }
static inline uint16_t rd16(uintptr_t a) { return *(const volatile uint16_t *)a; }
static inline uint8_t  rd8(uintptr_t a)  { return *(const volatile uint8_t *)a; }
static inline void wr32(uintptr_t a, uint32_t v) { *(volatile uint32_t *)a = v; }
static inline void dmb(void) { __asm__ volatile("dmb sy" ::: "memory"); }
static inline uint32_t cyc(void) {
  uint32_t c;
  __asm__ volatile("mrc p15, 0, %0, c9, c13, 0" : "=r"(c));
  return c;
}

static inline int ddr_ok(uintptr_t p) {
  return (p - 0x40000000u) < 0xa0000000u;
}

static uint32_t dsp_udiv(uint32_t n, uint32_t d) {
  uint32_t q = 0, r = 0, i;
  if (!d) return 0;
  for (i = 32u; i > 0u; i--) {
    r = (r << 1) | ((n >> (i - 1u)) & 1u);
    if (r >= d) {
      r -= d;
      q |= (1u << (i - 1u));
    }
  }
  return q;
}

static void dsp_zero_u32(uintptr_t dst, uint32_t bytes) {
  volatile uint32_t *p = (volatile uint32_t *)dst;
  uint32_t n = bytes >> 2;
  while (n--) *p++ = 0;
}

static void dsp_copy_bytes(uintptr_t dst, const uint8_t *src, uint32_t n) {
  volatile uint8_t *d = (volatile uint8_t *)dst;
  uint32_t i;
  for (i = 0; i < n; i++) d[i] = src[i];
}

static uint32_t read_live_orient(volatile struct dsp_runtime_status *st) {
  uint32_t o = st->last_orient;
  if (o > 3u) o = 0u;
  if (!(rd32(V121_ORIENT_GUARD) & 1u)) { st->last_orient_diag = 0xf1u; return o; }
  uintptr_t svc = rd32(V121_ORIENT_SVC_PTR);
  if (!ddr_ok(svc)) { st->last_orient_diag = 0xf2u; return o; }
  uintptr_t obj = rd32(svc + 0x518u);
  if (!ddr_ok(obj)) { st->last_orient_diag = 0xf3u; return o; }
  uintptr_t buf = rd32(obj);
  if (!ddr_ok(buf)) { st->last_orient_diag = 0xf4u; return o; }
  uint32_t raw = rd8(buf + V121_ORIENT_LIVE_OFF);
  st->last_orient_diag = raw;
  if (raw <= 3u) {
    o = raw;
    st->last_orient = o;
  }
  return o;
}

/* Map 96x64 RGB888 (already 2x2 NV12 box-averaged by GRMod) into K-3 III
 * 56x38 letterbox (rows 9..46, rows 0..8 and 47..55 = 0) with 2x2 area average
 * and upright gravity rotation into planar RGB @ TENSOR_IN_VA (stride 64). */
static uint32_t prepare_tensor_and_luma_var(const uint8_t *rgb, uint32_t orient) {
  uint32_t ar, sc, sum_y = 0, sum_y2 = 0, n_px = 0;
  volatile uint8_t *plane_r = (volatile uint8_t *)(TENSOR_IN_VA + 0x0000u);
  volatile uint8_t *plane_g = (volatile uint8_t *)(TENSOR_IN_VA + 0x0e00u);
  volatile uint8_t *plane_b = (volatile uint8_t *)(TENSOR_IN_VA + 0x1c00u);

  dsp_zero_u32(TENSOR_IN_VA, WORK_BUF_FLUSH_LEN);

  for (ar = 0; ar < LB_ACTIVE_H; ar++) {
    uint32_t sr = LB_ROW_MIN + ar;
    uint32_t y0 = ((2u * ar) * IN_H * 108u) >> 13;
    uint32_t y1 = ((2u * ar + 1u) * IN_H * 108u) >> 13;
    if (y0 >= IN_H) y0 = IN_H - 1u;
    if (y1 >= IN_H) y1 = IN_H - 1u;

    for (sc = 0; sc < 56u; sc++) {
      uint32_t x0 = ((2u * sc) * IN_W * 73u) >> 13;
      uint32_t x1 = ((2u * sc + 1u) * IN_W * 73u) >> 13;
      uint32_t r = 2u, g = 2u, b = 2u, tr, tc, off, yy;
      const uint8_t *p00, *p01, *p10, *p11;
      if (x0 >= IN_W) x0 = IN_W - 1u;
      if (x1 >= IN_W) x1 = IN_W - 1u;

      p00 = rgb + (y0 * IN_W + x0) * 3u;
      p01 = rgb + (y0 * IN_W + x1) * 3u;
      p10 = rgb + (y1 * IN_W + x0) * 3u;
      p11 = rgb + (y1 * IN_W + x1) * 3u;
      r += (uint32_t)p00[0] + p01[0] + p10[0] + p11[0];
      g += (uint32_t)p00[1] + p01[1] + p10[1] + p11[1];
      b += (uint32_t)p00[2] + p01[2] + p10[2] + p11[2];
      r >>= 2; g >>= 2; b >>= 2;

      yy = (77u * r + 150u * g + 29u * b) >> 8;
      sum_y += yy;
      sum_y2 += yy * yy;
      n_px++;

      if (orient == 0u)      { tr = sr;       tc = sc; }
      else if (orient == 1u) { tr = 55u - sc; tc = sr; }
      else if (orient == 2u) { tr = 55u - sr; tc = 55u - sc; }
      else                   { tr = sc;       tc = 55u - sr; }

      off = (tr << 6) + tc + TENSOR_IN_COL_OFF;
      plane_r[off] = (uint8_t)r;
      plane_g[off] = (uint8_t)g;
      plane_b[off] = (uint8_t)b;
    }
  }

  if (!n_px) return 0u;
  uint32_t mean = dsp_udiv(sum_y, n_px);
  uint32_t mean2 = dsp_udiv(sum_y2, n_px);
  return mean2 > mean * mean ? (mean2 - mean * mean) : 0u;
}

static uint32_t softmax_other(int32_t target, int32_t a, int32_t b) {
  int32_t da = target - a;
  int32_t db = target - b;
  if (da < 0 || db < 0) return 512u;
  uint32_t ea = (da >= 16) ? 0u : EXP_LUT[da];
  uint32_t eb = (db >= 16) ? 0u : EXP_LUT[db];
  return ea + eb;
}

static int run_dsp_inference(volatile struct dsp_runtime_status *st) {
  typedef uintptr_t (*fn_get_svc_t)(void);
  typedef uintptr_t (*fn_create_svc_t)(uintptr_t, uint32_t);
  typedef uint32_t  (*fn_load_dsp_t)(uintptr_t, uint32_t, uint32_t, uint32_t);
  typedef uint32_t  (*fn_start_dsp_t)(uintptr_t, uint32_t, uint32_t);
  typedef uint32_t  (*fn_stop_dsp_t)(uintptr_t, uint32_t);
  typedef uint32_t  (*fn_send_msg_t)(uintptr_t, uint16_t *, uint32_t, uint32_t, uintptr_t);
  typedef uint32_t  (*fn_wait_msg_t)(uintptr_t, uint32_t, uint32_t, uintptr_t);
  typedef uint32_t  (*fn_ef_wait_t)(uintptr_t, uint32_t, uint32_t *, uint32_t);
  typedef uint32_t  (*fn_ef_clear_t)(uintptr_t, uint32_t);
  typedef uintptr_t (*fn_get_cm_t)(void);
  typedef void      (*fn_cache_t)(uintptr_t, uintptr_t, uint32_t);

  uintptr_t cm = ((fn_get_cm_t)V121_GET_CACHE_MGR)();
  uintptr_t factory = ((fn_get_svc_t)V121_GET_DSP_SVC)();
  if (!ddr_ok(factory)) { st->last_err = 1u; return -1; }

  uintptr_t svc = rd32(factory + 4u);
  if (!ddr_ok(svc)) {
    svc = ((fn_create_svc_t)V121_CREATE_DSP_SVC)(factory, 0u);
    if (!ddr_ok(svc)) svc = rd32(factory + 4u);
    if (!ddr_ok(svc)) { st->last_err = 1u; return -1; }
  }

  /* Lazy one-shot LoadDsp('C', 0, 0) + copy 728B K3_DESC into DSP shared DRAM */
  if (!st->loaded || !(rd32(svc + 4u) & 2u)) {
    dsp_copy_bytes(DSP_DESC_VA, K3_DESC, sizeof(K3_DESC));
    ((fn_cache_t)V121_FLUSH_DCACHE)(cm, DSP_DESC_VA, (sizeof(K3_DESC) + 63u) & ~63u);
    /* Stock LoadDsp (0x539903f4) unconditionally sets [svc+4] bit 1 at
     * 0x539904fc-0x53990508 even when r4==0 (failure). Gate strictly on the
     * return value (lret == 1u) and clear bit 1 whenever load fails so 'I'
     * fallback still runs and StartDsp is never called on unloaded memory. */
    if (!st->loaded || !(rd32(svc + 4u) & 2u)) {
      uint32_t lret = ((fn_load_dsp_t)V121_LOAD_DSP)(svc, (uint32_t)'C', 0u, 0u);
      if (lret != 1u) {
        wr32(svc + 4u, rd32(svc + 4u) & ~2u);
        lret = ((fn_load_dsp_t)V121_LOAD_DSP)(svc, (uint32_t)'I', 0u, 0u);
      }
      if (lret != 1u) {
        wr32(svc + 4u, rd32(svc + 4u) & ~2u);
        st->loaded = 0u;
        st->last_err = 2u;
        return -1;
      }
    }
    st->loaded = 1u;
  }

  /* Flush input tensor + zeroed heatmap before DSP DMA */
  ((fn_cache_t)V121_FLUSH_DCACHE)(cm, TENSOR_IN_VA, WORK_BUF_FLUSH_LEN);
  dmb();

  /* Per-inference K-3 III lifecycle: Start -> Send(4) -> 0x1f/Poll -> Wait -> Stop(100) */
  ((fn_start_dsp_t)V121_START_DSP)(svc, DSP_BOOT_ADDR, 0u);
  if (!(rd32(svc + 4u) & 4u)) {
    st->loaded = 0u;
    st->last_err = 3u;
    return -1;
  }

  wr32(TENSOR_MSG_VA + 0x00u, DSP_DESC_VA);
  wr32(TENSOR_MSG_VA + 0x04u, 0u);
  wr32(TENSOR_MSG_VA + 0x08u, TENSOR_IN_VA);
  wr32(TENSOR_MSG_VA + 0x0cu, HEAD_WEIGHTS_VA);
  wr32(TENSOR_MSG_VA + 0x10u, MEAN_WEIGHTS_VA);
  wr32(TENSOR_MSG_VA + 0x14u, 0x00080808u);
  wr32(TENSOR_MSG_VA + 0x18u, 0x0c0c0c0au);
  wr32(TENSOR_MSG_VA + 0x1cu, 0x0c0c0c0cu);
  wr32(TENSOR_MSG_VA + 0x20u, 0u);
  wr32(TENSOR_MSG_VA + 0x24u, 0u);
  ((fn_cache_t)V121_FLUSH_DCACHE)(cm, TENSOR_MSG_VA, 0x40u);

  uint16_t seq = 0u;
  uint32_t sret = ((fn_send_msg_t)V121_SEND_MSG)(svc, &seq, 4u, 100u, TENSOR_MSG_VA);
  if (sret != 0u || seq > 5u) {
    ((fn_stop_dsp_t)V121_STOP_DSP)(svc, 100u);
    st->last_err = 4u;
    return -1;
  }

  /* Bounded poll: service 0x1f cache flush requests and watch [svc+0x54] reply slots.
   * Use incremental PMCCNTR delta ignoring cross-core jumps (>= 16M cycles) so SMP
   * task migration never causes a false immediate timeout. */
  uint32_t prev_c = cyc(), elapsed = 0u, iters = 0u;
  int ready = 0;
  while (iters < DSP_POLL_MAX_ITERS) {
    uint32_t flg = 0u;
    if (((fn_ef_wait_t)V121_OS_EF_WAIT)(svc + 0x0cu, 0x10000u, &flg, 0u) != 0u) {
      uintptr_t fbuf = rd32(svc + 0x58u);
      if (ddr_ok(fbuf)) {
        uint32_t faddr = rd32(fbuf + 4u);
        uint32_t flen  = rd32(fbuf + 8u);
        if (flen != 0u && ddr_ok(faddr)) {
          ((fn_cache_t)V121_FLUSH_DCACHE)(cm, faddr, flen);
          wr32(fbuf + 4u, 0u);
          wr32(fbuf + 8u, 0u);
        }
      }
      ((fn_ef_clear_t)V121_OS_EF_CLEAR)(svc + 0x0cu, 0x10000u);
    }

    uintptr_t slots = rd32(svc + 0x54u);
    if (ddr_ok(slots)) {
      uint32_t off;
      for (off = 0u; off < 6u * 0x2cu; off += 0x2cu) {
        if (rd8(slots + off) != 0u && rd16(slots + off + 2u) == seq) {
          ready = 1;
          break;
        }
      }
      if (ready) break;
    }

    iters++;
    uint32_t now_c = cyc();
    uint32_t step = now_c - prev_c;
    prev_c = now_c;
    if (step < 0x01000000u) elapsed += step;
    if (elapsed > DSP_POLL_MAX_CYCLES) break;
  }

  if (!ready) {
    ((fn_stop_dsp_t)V121_STOP_DSP)(svc, 100u);
    st->last_cycles = elapsed;
    st->last_err = 5u;
    return -1;
  }

  uint32_t wret = ((fn_wait_msg_t)V121_WAIT_MSG)(svc, seq, 0u, RESP_BUF_VA);
  ((fn_stop_dsp_t)V121_STOP_DSP)(svc, 100u);
  if (wret != 0u) {
    st->last_cycles = elapsed;
    st->last_err = 6u;
    return -1;
  }

  ((fn_cache_t)V121_INVAL_DCACHE)(cm, HEATMAP_OUT_VA, HEATMAP_LEN);
  dmb();
  st->last_cycles = elapsed;
  return 0;
}

static int scan_heatmap_k3(uint32_t orient, uint32_t luma_var,
                           const struct ai_tracker *trk,
                           volatile struct dsp_runtime_status *st,
                           struct subj_result *out) {
  const volatile int16_t *hm0 = (const volatile int16_t *)(HEATMAP_OUT_VA + 0x0000u);
  const volatile int16_t *hm1 = (const volatile int16_t *)(HEATMAP_OUT_VA + 0x1c00u);
  const volatile int16_t *hm2 = (const volatile int16_t *)(HEATMAP_OUT_VA + 0x3800u);

  int has_lock = (trk != 0 &&
                  (trk->state == AI_TRK_LOCKED || trk->state == AI_TRK_COASTING));
  int32_t pred_sr = 28, pred_sc = 28;
  if (has_lock) {
    int32_t pred_cx = trk->cx_q16 + (trk->vx_q16 >> 1);
    int32_t pred_cy = trk->cy_q16 + (trk->vy_q16 >> 1);
    if (pred_cx < 0) pred_cx = 0; else if (pred_cx > 65535) pred_cx = 65535;
    if (pred_cy < 0) pred_cy = 0; else if (pred_cy > 65535) pred_cy = 65535;
    pred_sc = (pred_cx * 56) >> 16;
    pred_sr = (int32_t)LB_ROW_MIN + ((pred_cy * (int32_t)LB_ACTIVE_H) >> 16);
  }

  uint32_t best1_other = 512u, best2_other = 512u;
  int32_t  best1_sr = 28, best1_sc = 28, best2_sr = 28, best2_sc = 28;
  uint32_t loc1_other = 512u, loc2_other = 512u;
  int32_t  loc1_sr = 28, loc1_sc = 28, loc2_sr = 28, loc2_sc = 28;
  uint32_t ar, sc;

  /* Pass 1: find global peaks AND spatial-hysteresis local peaks near locked target */
  for (ar = 0u; ar < LB_ACTIVE_H; ar++) {
    uint32_t sr = LB_ROW_MIN + ar;
    int32_t dr = (int32_t)sr - pred_sr;
    if (dr < 0) dr = -dr;
    for (sc = 0u; sc < 56u; sc++) {
      uint32_t tr, tc, idx;
      if (orient == 0u)      { tr = sr;       tc = sc; }
      else if (orient == 1u) { tr = 55u - sc; tc = sr; }
      else if (orient == 2u) { tr = 55u - sr; tc = 55u - sc; }
      else                   { tr = sc;       tc = 55u - sr; }
      idx = (tr << 6) + tc;

      int32_t dc = (int32_t)sc - pred_sc;
      if (dc < 0) dc = -dc;
      int in_hyst = (has_lock && dr <= HYST_WIN_R && dc <= HYST_WIN_C);

      int32_t v0 = hm0[idx], v1 = hm1[idx], v2 = hm2[idx];
      uint32_t o1 = softmax_other(v1, v0, v2);
      if (o1 <= CH1_PEAK_OTHER_MAX && o1 < best1_other) {
        best1_other = o1; best1_sr = (int32_t)sr; best1_sc = (int32_t)sc;
      }
      if (in_hyst && o1 <= CH1_MAINTAIN_PEAK_OTHER_MAX && o1 < loc1_other) {
        loc1_other = o1; loc1_sr = (int32_t)sr; loc1_sc = (int32_t)sc;
      }
      uint32_t o2 = softmax_other(v2, v0, v1);
      if (o2 <= CH2_OTHER_MAX && o2 < best2_other) {
        best2_other = o2; best2_sr = (int32_t)sr; best2_sc = (int32_t)sc;
      }
      if (in_hyst && o2 <= CH2_MAINTAIN_PEAK_OTHER_MAX && o2 < loc2_other) {
        loc2_other = o2; loc2_sr = (int32_t)sr; loc2_sc = (int32_t)sc;
      }
    }
  }

  /* Spatial hysteresis selection: keep locked-region peak unless a strong distant target
   * clearly beats it by HYST_SWITCH_MARGIN (prevents edge-clutter focus stealing). */
  if (has_lock && loc1_other <= CH1_MAINTAIN_PEAK_OTHER_MAX) {
    int strong_override = (best1_other <= HYST_SWITCH_MAX_OTHER_CH1 &&
                           best1_other + HYST_SWITCH_MARGIN_CH1 < loc1_other);
    if (!strong_override) {
      best1_other = loc1_other;
      best1_sr = loc1_sr;
      best1_sc = loc1_sc;
    }
  }
  if (has_lock && loc2_other <= CH2_MAINTAIN_PEAK_OTHER_MAX) {
    int strong_override = (best2_other <= HYST_SWITCH_MAX_OTHER_CH2 &&
                           best2_other + HYST_SWITCH_MARGIN_CH2 < loc2_other);
    if (!strong_override) {
      best2_other = loc2_other;
      best2_sr = loc2_sr;
      best2_sc = loc2_sc;
    }
  }

  /* Pass 2: 2-iteration probability-weighted local centroid (Ch1 strict priority over Ch2) */
  uint32_t tier;
  for (tier = 1u; tier <= 2u; tier++) {
    uint32_t ch1_lim = has_lock ? CH1_MAINTAIN_PEAK_OTHER_MAX : CH1_PEAK_OTHER_MAX;
    uint32_t ch2_lim = has_lock ? CH2_MAINTAIN_PEAK_OTHER_MAX : CH2_OTHER_MAX;
    if (tier == 1u && best1_other > ch1_lim) continue;
    if (tier == 2u && best2_other > ch2_lim) continue;

    int32_t cr = (tier == 1u) ? best1_sr : best2_sr;
    int32_t cc = (tier == 1u) ? best1_sc : best2_sc;
    int32_t rad = (tier == 1u) ? LOCAL_RADIUS_CH1 : LOCAL_RADIUS_CH2;
    uint32_t omax = (tier == 1u) ? CH1_OTHER_MAX : CH2_OTHER_MAX;
    uint32_t min_cnt = (tier == 1u) ? CH1_MIN_LOCAL : CH2_MIN_LOCAL;
    uint32_t iter, cnt = 0u, sum_w = 0u, sum_r = 0u, sum_c = 0u;
    int32_t min_r = 55, max_r = 0, min_c = 55, max_c = 0;

    for (iter = 0u; iter < 2u; iter++) {
      int32_t r0 = cr - rad, r1 = cr + rad;
      int32_t c0 = cc - rad, c1 = cc + rad;
      int32_t r, c;
      if (r0 < (int32_t)LB_ROW_MIN) r0 = (int32_t)LB_ROW_MIN;
      if (r1 > (int32_t)LB_ROW_MAX) r1 = (int32_t)LB_ROW_MAX;
      if (c0 < 0) c0 = 0;
      if (c1 > 55) c1 = 55;

      cnt = 0u; sum_w = 0u; sum_r = 0u; sum_c = 0u;
      min_r = 55; max_r = 0; min_c = 55; max_c = 0;

      for (r = r0; r <= r1; r++) {
        for (c = c0; c <= c1; c++) {
          uint32_t tr, tc, idx, oth;
          if (orient == 0u)      { tr = (uint32_t)r;       tc = (uint32_t)c; }
          else if (orient == 1u) { tr = 55u - (uint32_t)c; tc = (uint32_t)r; }
          else if (orient == 2u) { tr = 55u - (uint32_t)r; tc = 55u - (uint32_t)c; }
          else                   { tr = (uint32_t)c;       tc = 55u - (uint32_t)r; }
          idx = (tr << 6) + tc;

          int32_t v0 = hm0[idx], v1 = hm1[idx], v2 = hm2[idx];
          oth = (tier == 1u) ? softmax_other(v1, v0, v2) : softmax_other(v2, v0, v1);
          if (oth <= omax) {
            uint32_t w = 256u - oth;
            cnt++;
            sum_w += w;
            sum_r += w * (uint32_t)r;
            sum_c += w * (uint32_t)c;
            if (r < min_r) min_r = r;
            if (r > max_r) max_r = r;
            if (c < min_c) min_c = c;
            if (c > max_c) max_c = c;
          }
        }
      }
      if (cnt < min_cnt || !sum_w) break;
      cr = (int32_t)dsp_udiv(sum_r + (sum_w >> 1), sum_w);
      cc = (int32_t)dsp_udiv(sum_c + (sum_w >> 1), sum_w);
    }

    if (cnt >= min_cnt && sum_w > 0u) {
      /* Gravity-aware upper-head bias for tall Ch1 human blobs: in upright tensor
       * coords (tr in 0..55), smaller tr is always gravity-UP regardless of orient.
       * When a Ch1 blob spans >= 8 upright rows (torso+head), lock onto its upper 30% band. */
      if (tier == 1u) {
        int32_t ctr, ctc;
        if (orient == 0u)      { ctr = cr;       ctc = cc; }
        else if (orient == 1u) { ctr = 55 - cc;  ctc = cr; }
        else if (orient == 2u) { ctr = 55 - cr;  ctc = 55 - cc; }
        else                   { ctr = cc;       ctc = 55 - cr; }

        int32_t min_tr = 55, max_tr = 0, min_tc = 55, max_tc = 0;
        for (ar = 0u; ar < LB_ACTIVE_H; ar++) {
          int32_t sr_i = (int32_t)(LB_ROW_MIN + ar);
          for (sc = 0u; sc < 56u; sc++) {
            int32_t sc_i = (int32_t)sc, tr_i, tc_i;
            if (orient == 0u)      { tr_i = sr_i;      tc_i = sc_i; }
            else if (orient == 1u) { tr_i = 55 - sc_i; tc_i = sr_i; }
            else if (orient == 2u) { tr_i = 55 - sr_i; tc_i = 55 - sc_i; }
            else                   { tr_i = sc_i;      tc_i = 55 - sr_i; }
            if (tr_i < ctr - 16 || tr_i > ctr + 8 || tc_i < ctc - 10 || tc_i > ctc + 10) continue;
            uint32_t idx = ((uint32_t)tr_i << 6) + (uint32_t)tc_i;
            uint32_t o1 = softmax_other(hm1[idx], hm0[idx], hm2[idx]);
            if (o1 <= CH1_OTHER_MAX) {
              if (tr_i < min_tr) min_tr = tr_i;
              if (tr_i > max_tr) max_tr = tr_i;
              if (tc_i < min_tc) min_tc = tc_i;
              if (tc_i > max_tc) max_tc = tc_i;
            }
          }
        }
        if (max_tr >= min_tr && (max_tr - min_tr + 1) >= 14 && (max_tr - min_tr) > (max_tc - min_tc)) {
          uint32_t span_tr = (uint32_t)(max_tr - min_tr + 1);
          uint32_t band_h = dsp_udiv(span_tr * 3u, 10u);
          if (band_h < 3u) band_h = 3u;
          int32_t band_max = min_tr + (int32_t)band_h;
          uint32_t u_cnt = 0u, u_sw = 0u, u_sr = 0u, u_sc = 0u;
          int32_t u_min_r = 55, u_max_r = 0, u_min_c = 55, u_max_c = 0;
          for (ar = 0u; ar < LB_ACTIVE_H; ar++) {
            int32_t sr_i = (int32_t)(LB_ROW_MIN + ar);
            for (sc = 0u; sc < 56u; sc++) {
              int32_t sc_i = (int32_t)sc, tr_i, tc_i;
              if (orient == 0u)      { tr_i = sr_i;      tc_i = sc_i; }
              else if (orient == 1u) { tr_i = 55 - sc_i; tc_i = sr_i; }
              else if (orient == 2u) { tr_i = 55 - sr_i; tc_i = 55 - sc_i; }
              else                   { tr_i = sc_i;      tc_i = 55 - sr_i; }
              if (tr_i < min_tr || tr_i > band_max || tc_i < ctc - 10 || tc_i > ctc + 10) continue;
              uint32_t idx = ((uint32_t)tr_i << 6) + (uint32_t)tc_i;
              uint32_t o1 = softmax_other(hm1[idx], hm0[idx], hm2[idx]);
              if (o1 <= CH1_OTHER_MAX) {
                uint32_t w = 256u - o1;
                u_cnt++; u_sw += w;
                u_sr += w * (uint32_t)sr_i;
                u_sc += w * (uint32_t)sc_i;
                if (sr_i < u_min_r) u_min_r = sr_i;
                if (sr_i > u_max_r) u_max_r = sr_i;
                if (sc_i < u_min_c) u_min_c = sc_i;
                if (sc_i > u_max_c) u_max_c = sc_i;
              }
            }
          }
          if (u_cnt >= min_cnt && u_sw > 0u) {
            sum_w = u_sw; sum_r = u_sr; sum_c = u_sc;
            min_r = u_min_r; max_r = u_max_r; min_c = u_min_c; max_c = u_max_c;
          }
        }
      }

      /* Convert active sensor coords (sr in 9..46, sc in 0..55) -> Q16 [0..65536] without 32-bit overflow */
      uint32_t cx_q8  = dsp_udiv((sum_c << 8) + (sum_w >> 1), sum_w);
      uint32_t cx_q16 = dsp_udiv((cx_q8 << 8) + 28u, 56u);
      uint32_t sr_num = (sum_r > sum_w * LB_ROW_MIN) ? (sum_r - sum_w * LB_ROW_MIN) : 0u;
      uint32_t cy_q8  = dsp_udiv((sr_num << 8) + (sum_w >> 1), sum_w);
      uint32_t cy_q16 = dsp_udiv((cy_q8 << 8) + (LB_ACTIVE_H >> 1), LB_ACTIVE_H);
      if (cx_q16 > 65535u) cx_q16 = 65535u;
      if (cy_q16 > 65535u) cy_q16 = 65535u;

      /* Tight half-size clamped to 1.0..1.75 cells of 12x8 grid */
      uint32_t span_c = (uint32_t)(max_c - min_c + 1);
      uint32_t span_r = (uint32_t)(max_r - min_r + 1);
      uint32_t hw = dsp_udiv(span_c * 32768u, 56u);
      uint32_t hh = dsp_udiv(span_r * 32768u, LB_ACTIVE_H);
      if (hw < 2800u) hw = 2800u;
      if (hw > 4600u) hw = 4600u;
      if (hh < 3800u) hh = 3800u;
      if (hh > 6200u) hh = 6200u;

      uint32_t x0 = (cx_q16 > hw) ? (cx_q16 - hw) : 0u;
      uint32_t y0 = (cy_q16 > hh) ? (cy_q16 - hh) : 0u;
      uint32_t x1 = (cx_q16 + hw < 65536u) ? (cx_q16 + hw) : 65536u;
      uint32_t y1 = (cy_q16 + hh < 65536u) ? (cy_q16 + hh) : 65536u;

      uint32_t col = (cx_q16 * 12u) >> 16;
      uint32_t row = (cy_q16 * 8u) >> 16;
      if (col >= 12u) col = 11u;
      if (row >= 8u)  row = 7u;

      uint32_t pk_other = (tier == 1u) ? best1_other : best2_other;
      st->last_err = 0u;
      st->last_tier = tier;
      st->last_other = pk_other;
      st->last_local_cnt = cnt;

      out->grid_w = 12u;
      out->grid_h = 8u;
      out->best_index = row * 12u + col;
      out->x0_q16 = x0;
      out->y0_q16 = y0;
      out->x1_q16 = x1;
      out->y1_q16 = y1;
      out->best_score = (int32_t)((256u - pk_other) << 5);
      out->center_score = (int32_t)((tier * 100u + (cnt > 99u ? 99u : cnt)) << 5);
      out->second_score = out->center_score;
      out->luma_variance = luma_var;
      return SUBJ_OK;
    }
  }

  st->last_err = 7u;
  st->last_tier = 0u;
  st->last_other = best1_other < best2_other ? best1_other : best2_other;
  st->last_local_cnt = 0u;
  return SUBJ_BLANK;
}


/* Compact GRDSPDMP v2 (5,884 B) for JPEG MakerNote tag 0xc7a4 (~7.3 KB free budget):
 *   [0..31]     32 B header (magic "GRDSPDMP", ver=2, orient, runs, cycles, err, tier,
 *               best1_other, best2_other, local_cnt, luma_var)
 *   [32..4287]  56x38x2 B uint8 exact clamped softmax_other(Ch1_head, Ch2_body) (0..255)
 *   [4288..5883] 28x19x3 B uint8 2x2 box-averaged RGB888 preview of TENSOR_IN_VA. */
static void save_dsp_dump(uint32_t orient, uint32_t luma_var,
                          volatile struct dsp_runtime_status *st, int has_hm) {
  volatile uint8_t *dst = (volatile uint8_t *)DSP_DUMP_VA;
  const volatile uint8_t *pr = (const volatile uint8_t *)(TENSOR_IN_VA + 0x0000u);
  const volatile uint8_t *pg = (const volatile uint8_t *)(TENSOR_IN_VA + 0x0e00u);
  const volatile uint8_t *pb = (const volatile uint8_t *)(TENSOR_IN_VA + 0x1c00u);
  const volatile int16_t *hm0 = (const volatile int16_t *)(HEATMAP_OUT_VA + 0x0000u);
  const volatile int16_t *hm1 = (const volatile int16_t *)(HEATMAP_OUT_VA + 0x1c00u);
  const volatile int16_t *hm2 = (const volatile int16_t *)(HEATMAP_OUT_VA + 0x3800u);

  /* Clear magic first so concurrent readers never see a half-written dump */
  wr32(DSP_DUMP_VA + 0u, 0u);
  wr32(DSP_DUMP_VA + 4u, 0u);

  volatile uint8_t *hm_out = dst + 32u;
  uint32_t raw_b1 = 512u, raw_b2 = 512u;
  uint32_t ar, sc, p = 0u;
  for (ar = 0u; ar < LB_ACTIVE_H; ar++) {
    uint32_t sr = LB_ROW_MIN + ar;
    for (sc = 0u; sc < 56u; sc++) {
      uint32_t tr, tc, idx;
      if (orient == 0u)      { tr = sr;       tc = sc; }
      else if (orient == 1u) { tr = 55u - sc; tc = sr; }
      else if (orient == 2u) { tr = 55u - sr; tc = 55u - sc; }
      else                   { tr = sc;       tc = 55u - sr; }
      idx = (tr << 6) + tc;
      if (has_hm) {
        int32_t v0 = hm0[idx], v1 = hm1[idx], v2 = hm2[idx];
        uint32_t o1 = softmax_other(v1, v0, v2);
        uint32_t o2 = softmax_other(v2, v0, v1);
        if (o1 < raw_b1) raw_b1 = o1;
        if (o2 < raw_b2) raw_b2 = o2;
        hm_out[p * 2u + 0u] = (o1 >= 255u) ? 255u : (uint8_t)o1;
        hm_out[p * 2u + 1u] = (o2 >= 255u) ? 255u : (uint8_t)o2;
      } else {
        hm_out[p * 2u + 0u] = 255u;
        hm_out[p * 2u + 1u] = 255u;
      }
      p++;
    }
  }

  /* 28x19x3 RGB888 2x2 box-averaged preview of active letterbox */
  volatile uint8_t *rgb_out = dst + 32u + 56u * LB_ACTIVE_H * 2u;
  uint32_t q = 0u;
  for (ar = 0u; ar < LB_ACTIVE_H; ar += 2u) {
    for (sc = 0u; sc < 56u; sc += 2u) {
      uint32_t sum_r = 2u, sum_g = 2u, sum_b = 2u, dr, dc;
      for (dr = 0u; dr < 2u; dr++) {
        uint32_t sr = LB_ROW_MIN + ar + dr;
        for (dc = 0u; dc < 2u; dc++) {
          uint32_t scc = sc + dc;
          uint32_t tr, tc, idx;
          if (orient == 0u)      { tr = sr;        tc = scc; }
          else if (orient == 1u) { tr = 55u - scc; tc = sr; }
          else if (orient == 2u) { tr = 55u - sr;  tc = 55u - scc; }
          else                   { tr = scc;       tc = 55u - sr; }
          idx = (tr << 6) + tc + TENSOR_IN_COL_OFF;
          sum_r += pr[idx];
          sum_g += pg[idx];
          sum_b += pb[idx];
        }
      }
      rgb_out[q * 3u + 0u] = (uint8_t)(sum_r >> 2);
      rgb_out[q * 3u + 1u] = (uint8_t)(sum_g >> 2);
      rgb_out[q * 3u + 2u] = (uint8_t)(sum_b >> 2);
      q++;
    }
  }

  uint32_t lv16 = (luma_var > 65535u) ? 65535u : luma_var;
  uint32_t orient_word = (orient & 0xffu) | ((st->last_orient_diag & 0xffu) << 8);
  wr32(DSP_DUMP_VA + 8u,  2u | (orient_word << 16));
  wr32(DSP_DUMP_VA + 12u, st->runs);
  wr32(DSP_DUMP_VA + 16u, st->last_cycles);
  wr32(DSP_DUMP_VA + 20u, (st->last_err & 0xffffu) | ((st->last_tier & 0xffffu) << 16));
  wr32(DSP_DUMP_VA + 24u, (raw_b1 & 0xffffu) | ((raw_b2 & 0xffffu) << 16));
  wr32(DSP_DUMP_VA + 28u, (st->last_local_cnt & 0xffffu) | ((lv16 & 0xffffu) << 16));
  dmb();
  /* Publish magic "GRDSPDMP" last */
  dst[0] = 'G'; dst[1] = 'R'; dst[2] = 'D'; dst[3] = 'S';
  dst[4] = 'P'; dst[5] = 'D'; dst[6] = 'M'; dst[7] = 'P';
}

int subj_check(const uint8_t *model, uint32_t model_bytes, struct subj_header *copy) {
  (void)model;
  (void)model_bytes;
  if (copy) {
    copy->magic = SUBJ_MAGIC;
    copy->version = SUBJ_VERSION;
    copy->bytes = model_bytes;
    copy->checksum = 0u;
    copy->in_w = IN_W;
    copy->in_h = IN_H;
    copy->grid_w = 12u;
    copy->grid_h = 8u;
    copy->layers = 1u;
    copy->work_bytes = 64u;
    copy->step_x_q16 = 5461u;
    copy->step_y_q16 = 8192u;
  }
  return SUBJ_OK;
}

int subj_run(const uint8_t *rgb, const uint8_t *model, uint32_t model_bytes,
             void *work, uint32_t work_bytes, struct subj_result *out) {
  (void)model;
  (void)model_bytes;
  (void)work;
  (void)work_bytes;
  if (!rgb || !out) return SUBJ_BAD_ARGUMENT;

  volatile struct dsp_runtime_status *st = (volatile struct dsp_runtime_status *)DSP_STATUS_VA;
  if (st->magic != DSP_STATUS_MAGIC) {
    dsp_zero_u32(DSP_STATUS_VA, sizeof(struct dsp_runtime_status));
    st->magic = DSP_STATUS_MAGIC;
  }
  st->runs++;

  /* Circuit breaker with low-rate hot-plug recovery: skip FS/DSP during cooldown
   * so half-press AF never stalls, then probe every ~5 s to pick up hot-inserted SD cards. */
  if (st->retry_after_run != 0u && st->runs < st->retry_after_run) {
    st->last_err = 8u;
    st->last_tier = 0u;
    st->last_local_cnt = 0u;
    return SUBJ_BLANK;
  }

  uint32_t orient = read_live_orient(st);
  uint32_t luma_var = prepare_tensor_and_luma_var(rgb, orient);
  if (luma_var < 4u) {
    st->last_err = 7u;
    st->last_tier = 0u;
    st->last_local_cnt = 0u;
    st->last_cycles = 0u;
    save_dsp_dump(orient, luma_var, st, 0);
    return SUBJ_BLANK;
  }

  if (run_dsp_inference(st) != 0) {
    st->fail_streak++;
    if (st->fail_streak >= 3u) {
      st->retry_after_run = st->runs + DSP_FAIL_BACKOFF_SLOW;
    } else if (st->fail_streak == 2u) {
      st->retry_after_run = st->runs + DSP_FAIL_BACKOFF_2;
    } else {
      st->retry_after_run = st->runs + DSP_FAIL_BACKOFF_1;
    }
    st->last_tier = 0u;
    st->last_local_cnt = 0u;
    save_dsp_dump(orient, luma_var, st, 0);
    return SUBJ_BLANK;
  }
  st->fail_streak = 0u;
  st->retry_after_run = 0u;

  struct ai_state_bus *bus = (struct ai_state_bus *)AI_BUS_VA;
  struct ai_tracker *trk = (struct ai_tracker *)AI_TRACKER_VA;
  if (bus->magic != AI_BUS_MAGIC) {
    ai_bus_init(bus);
    ai_tracker_init(trk, 0);
  }
  uint16_t tx = 0u, ty = 0u;
  if (ai_bus_consume_tap_target(bus, &tx, &ty)) {
    ai_tracker_request_tap(trk, tx, ty);
  }
  uint8_t mode = ai_bus_get_mode(bus);
  uint32_t now_ms = st->runs * 100u;

  int rc = scan_heatmap_k3(orient, luma_var, trk, st, out);
  struct ai_snapshot snap;
  if (rc == SUBJ_OK) {
    struct ai_box det;
    uint32_t pk_other = st->last_other;
    uint32_t conf = (pk_other < 256u) ? (((256u - pk_other) * 1000u) >> 8) : 0u;
    if (conf > 1000u) conf = 1000u;
    det.x0_q16 = (uint16_t)((out->x0_q16 > 65535u) ? 65535u : out->x0_q16);
    det.y0_q16 = (uint16_t)((out->y0_q16 > 65535u) ? 65535u : out->y0_q16);
    det.x1_q16 = (uint16_t)((out->x1_q16 > 65535u) ? 65535u : out->x1_q16);
    det.y1_q16 = (uint16_t)((out->y1_q16 > 65535u) ? 65535u : out->y1_q16);
    det.score = (uint16_t)conf;
    det.cls = (st->last_tier == 1u) ? (uint8_t)AI_CLS_FACE_EYE : (uint8_t)AI_CLS_GENERIC;
    det.flags = 0u;
    ai_tracker_step(trk, &det, 1u, mode, now_ms, &snap);
  } else {
    ai_tracker_step(trk, 0, 0u, mode, now_ms, &snap);
  }
  ai_bus_publish(bus, &snap);

  if (snap.primary_idx != 0xffu && snap.primary_idx < snap.box_count) {
    const struct ai_box *pb = &snap.boxes[snap.primary_idx];
    out->x0_q16 = pb->x0_q16;
    out->y0_q16 = pb->y0_q16;
    out->x1_q16 = pb->x1_q16;
    out->y1_q16 = pb->y1_q16;
    if (rc != SUBJ_OK && snap.track_state == AI_TRK_COASTING) {
      out->grid_w = 12u;
      out->grid_h = 8u;
      out->best_index = 0u;
      out->best_score = (int32_t)pb->score;
      out->center_score = 0;
      out->second_score = 0;
      out->luma_variance = luma_var;
      rc = SUBJ_OK;
    }
  } else if (rc == SUBJ_OK) {
    /* Phase 3: 2-frame temporal confirmation pending -> suppress 1-frame flash */
    rc = SUBJ_BLANK;
  }

  save_dsp_dump(orient, luma_var, st, (rc == SUBJ_OK) ? 1 : 0);
  return rc;
}
