/* SPDX-License-Identifier: GPL-2.0-only */
#include "ai_state_bus.h"

static inline void ai_dmb(void) {
#if defined(__arm__) || defined(__ARM_ARCH_7A__)
  __asm__ volatile("dmb" ::: "memory");
#else
  __asm__ volatile("" ::: "memory");
#endif
}

static void ai_copy_u8(void *dst, const void *src, uint32_t n) {
  uint8_t *d = (uint8_t *)dst;
  const uint8_t *s = (const uint8_t *)src;
  while (n--) *d++ = *s++;
}

static void ai_zero_u8(void *dst, uint32_t n) {
  uint8_t *d = (uint8_t *)dst;
  while (n--) *d++ = 0u;
}

void ai_bus_init(struct ai_state_bus *bus) {
  if (!bus) return;
  ai_zero_u8(bus, (uint32_t)sizeof(*bus));
  bus->magic = AI_BUS_MAGIC;
  bus->version = AI_BUS_VERSION;
  bus->seq = 0u;
  bus->active_mode = AI_MODE_AUTO;
  bus->data.primary_idx = 0xffu;
  ai_dmb();
}

void ai_bus_publish(struct ai_state_bus *bus, const struct ai_snapshot *snap) {
  if (!bus || !snap) return;
  if (bus->magic != AI_BUS_MAGIC) ai_bus_init(bus);
  uint32_t s = bus->seq;
  if (s & 1u) s++; /* recover if interrupted */
  bus->seq = s + 1u;
  ai_dmb();
  ai_copy_u8(&bus->data, snap, (uint32_t)sizeof(*snap));
  ai_dmb();
  bus->seq = s + 2u;
  ai_dmb();
}

int ai_bus_read(const struct ai_state_bus *bus, struct ai_snapshot *out, uint32_t max_retries) {
  if (!bus || !out) return 0;
  if (bus->magic != AI_BUS_MAGIC || bus->version != AI_BUS_VERSION) return 0;
  if (max_retries == 0u) max_retries = 4u;
  for (uint32_t i = 0; i < max_retries; i++) {
    uint32_t s0 = bus->seq;
    if (s0 & 1u) continue;
    ai_dmb();
    ai_copy_u8(out, &bus->data, (uint32_t)sizeof(*out));
    ai_dmb();
    uint32_t s1 = bus->seq;
    if (s0 == s1) return 1;
  }
  return 0;
}

void ai_bus_set_mode(struct ai_state_bus *bus, uint8_t mode) {
  if (!bus || bus->magic != AI_BUS_MAGIC) return;
  if (mode > AI_MODE_VEHICLE) mode = AI_MODE_AUTO;
  bus->active_mode = mode;
  ai_dmb();
}

uint8_t ai_bus_get_mode(const struct ai_state_bus *bus) {
  if (!bus || bus->magic != AI_BUS_MAGIC) return AI_MODE_AUTO;
  return (uint8_t)(bus->active_mode & 0xffu);
}

void ai_bus_set_tap_target(struct ai_state_bus *bus, uint16_t x_q16, uint16_t y_q16) {
  if (!bus || bus->magic != AI_BUS_MAGIC) return;
  bus->tap_x_q16 = x_q16;
  bus->tap_y_q16 = y_q16;
  ai_dmb();
  bus->tap_valid = 1u;
  ai_dmb();
}

int ai_bus_consume_tap_target(struct ai_state_bus *bus, uint16_t *x_q16, uint16_t *y_q16) {
  if (!bus || !x_q16 || !y_q16 || bus->magic != AI_BUS_MAGIC) return 0;
  if (!bus->tap_valid) return 0;
  *x_q16 = bus->tap_x_q16;
  *y_q16 = bus->tap_y_q16;
  bus->tap_valid = 0u;
  ai_dmb();
  return 1;
}
