# SPDX-License-Identifier: GPL-2.0-only
"""Reusable Unicorn mock for GR IV v1.21 CEVA-XM4 DspService, OsEventFlag, CacheManager & PostureService.

Can be attached to any Unicorn harness (test_plain_units.py, native_plain_probe.py, etc.)
to run GRMod's full RTOS replay against the CEVA-XM4 DSP subject recognition backend.
"""
import struct
from unicorn import UC_HOOK_CODE
from unicorn.arm_const import (
    UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3,
    UC_ARM_REG_SP, UC_ARM_REG_LR, UC_ARM_REG_PC,
)

V121_CREATE_DSP_SVC  = 0x5398eec4
V121_GET_DSP_SVC     = 0x5398ef44
V121_START_DSP       = 0x5398f894
V121_SEND_MSG        = 0x5398fa40
V121_WAIT_MSG        = 0x5398fd5c
V121_STOP_DSP        = 0x539902d0
V121_LOAD_DSP        = 0x539903f4
V121_OS_EF_WAIT      = 0x53903d38
V121_OS_EF_CLEAR     = 0x53903c80
V121_GET_CACHE_MGR   = 0x53918d48
V121_INVAL_DCACHE    = 0x53918d54
V121_FLUSH_DCACHE    = 0x53918dc4

V121_ORIENT_GUARD    = 0x5537b2a0
V121_ORIENT_SVC_PTR  = 0x5537b2a8
V121_ORIENT_LIVE_OFF = 0xd8

TENSOR_IN_VA   = 0x52b00000
HEATMAP_OUT_VA = 0x52b09a00
DSP_STATUS_VA  = 0x52c00100
DSP_DUMP_VA    = 0x52c10000
DSP_DUMP_BYTES = 32 + 56 * 38 * 2 + 28 * 19 * 3

# Non-overlapping scratch block inside 0x63f00000..0x63ffffff
MOCK_BASE        = 0x63f00000
MOCK_FACTORY_PTR = MOCK_BASE + 0x0000
MOCK_SVC_PTR     = MOCK_BASE + 0x1000
MOCK_SLOTS_PTR   = MOCK_BASE + 0x2000
MOCK_FLUSH_PTR   = MOCK_BASE + 0x3000
MOCK_CACHE_MGR   = MOCK_BASE + 0x4000
MOCK_ORIENT_SVC  = MOCK_BASE + 0x5000
MOCK_ORIENT_OBJ  = MOCK_BASE + 0x6000
MOCK_ORIENT_BUF  = MOCK_BASE + 0x7000


def make_synthetic_heatmap(peaks: list[tuple[int, int, int, int]]) -> bytes:
    """Build 56x56x3 int16 Q10 heatmap (stride 64, plane size 0x1c00, total 0x5400)."""
    buf = bytearray(0x5400)
    for y in range(56):
        for x in range(56):
            idx = y * 64 + x
            struct.pack_into('<h', buf, 0x0000 + idx * 2, 2048)
            struct.pack_into('<h', buf, 0x1c00 + idx * 2, -2048)
            struct.pack_into('<h', buf, 0x3800 + idx * 2, -2048)
    for ch, cx, cy, peak_val in peaks:
        for dy in range(-2, 3):
            for dx in range(-2, 3):
                x, y = cx + dx, cy + dy
                if 0 <= x < 56 and 0 <= y < 56:
                    val = max(-32768, min(32767, peak_val - (dx * dx + dy * dy) * 256))
                    idx = y * 64 + x
                    struct.pack_into('<h', buf, ch * 0x1c00 + idx * 2, val)
                    struct.pack_into('<h', buf, 0x0000 + idx * 2, -1024)
    return bytes(buf)


class DspServiceMock:
    def __init__(self, mu, default_peaks=None):
        self.mu = mu
        self.svc_created = False
        self.load_ok = True
        self.ef_pending = False
        self.last_seq = 1
        self.infer_count = 0
        self.heatmap = make_synthetic_heatmap(default_peaks if default_peaks is not None else [(1, 36, 22, 4000)])

        # Map DSP DRAM 0x52000000..0x53000000 if not already mapped
        try:
            mu.mem_map(0x52000000, 0x01000000)
        except Exception:
            pass
        # Map mock scratch page if not already inside 0x60000000..0x64000000
        try:
            mu.mem_map(MOCK_BASE, 0x00100000)
        except Exception:
            pass

        mu.mem_write(MOCK_FACTORY_PTR, bytes(0x20))
        mu.mem_write(MOCK_SVC_PTR, bytes(0x80))
        mu.mem_write(MOCK_SLOTS_PTR, bytes(6 * 0x2c))
        mu.mem_write(MOCK_FLUSH_PTR, bytes(0x20))
        self._w32(MOCK_SVC_PTR + 0x54, MOCK_SLOTS_PTR)
        self._w32(MOCK_SVC_PTR + 0x58, MOCK_FLUSH_PTR)
        self.set_orientation(0)

        # Install hooks; OsEventFlag hooks check r0 == MOCK_SVC_PTR + 0x0c so native Caf/Router hooks keep working!
        for addr, fn in [
            (V121_GET_DSP_SVC, self._get_svc),
            (V121_CREATE_DSP_SVC, self._create_svc),
            (V121_LOAD_DSP, self._load_dsp),
            (V121_START_DSP, self._start_dsp),
            (V121_SEND_MSG, self._send_msg),
            (V121_WAIT_MSG, self._wait_msg),
            (V121_STOP_DSP, self._stop_dsp),
            (V121_OS_EF_WAIT, self._ef_wait),
            (V121_OS_EF_CLEAR, self._ef_clear),
            (V121_GET_CACHE_MGR, self._get_cm),
            (V121_INVAL_DCACHE, self._cache_nop),
            (V121_FLUSH_DCACHE, self._cache_nop),
        ]:
            mu.hook_add(UC_HOOK_CODE, fn, begin=addr, end=addr)

    def _w32(self, a: int, v: int):
        self.mu.mem_write(a, struct.pack('<I', v & 0xffffffff))

    def _r32(self, a: int) -> int:
        return struct.unpack('<I', bytes(self.mu.mem_read(a, 4)))[0]

    def _ret(self, uc, v: int = 0):
        uc.reg_write(UC_ARM_REG_R0, v & 0xffffffff)
        uc.reg_write(UC_ARM_REG_PC, uc.reg_read(UC_ARM_REG_LR))

    def set_orientation(self, orient: int):
        self._w32(V121_ORIENT_GUARD, 1)
        self._w32(V121_ORIENT_SVC_PTR, MOCK_ORIENT_SVC)
        self._w32(MOCK_ORIENT_SVC + 0x518, MOCK_ORIENT_OBJ)
        self._w32(MOCK_ORIENT_OBJ, MOCK_ORIENT_BUF)
        self.mu.mem_write(MOCK_ORIENT_BUF + V121_ORIENT_LIVE_OFF, bytes([orient & 0xff]))

    def _get_svc(self, uc, *_):
        if self.svc_created:
            self._w32(MOCK_FACTORY_PTR + 4, MOCK_SVC_PTR)
        self._ret(uc, MOCK_FACTORY_PTR)

    def _create_svc(self, uc, *_):
        self.svc_created = True
        self._w32(MOCK_FACTORY_PTR + 4, MOCK_SVC_PTR)
        self._ret(uc, MOCK_SVC_PTR)

    def _load_dsp(self, uc, *_):
        # Mirror stock LoadDsp (0x539904fc-0x53990508): bit 1 is set unconditionally even on failure.
        self._w32(MOCK_SVC_PTR + 4, self._r32(MOCK_SVC_PTR + 4) | 2)
        self._ret(uc, 1 if self.load_ok else 0)

    def _start_dsp(self, uc, *_):
        self._w32(MOCK_SVC_PTR + 4, self._r32(MOCK_SVC_PTR + 4) | 4)
        self._ret(uc, 0)

    def _send_msg(self, uc, *_):
        seq_ptr = uc.reg_read(UC_ARM_REG_R1)
        self.last_seq = (self.last_seq % 5) + 1
        self.mu.mem_write(seq_ptr, struct.pack('<H', self.last_seq))
        self.infer_count += 1
        self.ef_pending = True
        self._w32(MOCK_FLUSH_PTR + 4, HEATMAP_OUT_VA)
        self._w32(MOCK_FLUSH_PTR + 8, 0x5400)
        self._ret(uc, 0)

    def _ef_wait(self, uc, *_):
        if uc.reg_read(UC_ARM_REG_R0) != MOCK_SVC_PTR + 0x0c:
            return  # Let native_plain_probe's Caf/Router hook handle non-DSP event flags
        out_ptr = uc.reg_read(UC_ARM_REG_R2)
        if self.ef_pending:
            self._w32(out_ptr, 0x10000)
            self._ret(uc, 1)
        else:
            self._w32(out_ptr, 0)
            self._ret(uc, 0)

    def _ef_clear(self, uc, *_):
        if uc.reg_read(UC_ARM_REG_R0) != MOCK_SVC_PTR + 0x0c:
            return
        self.ef_pending = False
        if self.heatmap is not None:
            self.mu.mem_write(HEATMAP_OUT_VA, self.heatmap)
        self.mu.mem_write(MOCK_SLOTS_PTR, struct.pack('<BBH', 1, 0, self.last_seq))
        self._ret(uc, 0)

    def _wait_msg(self, uc, *_):
        self.mu.mem_write(MOCK_SLOTS_PTR, bytes(4))
        self._ret(uc, 0)

    def _stop_dsp(self, uc, *_):
        self._w32(MOCK_SVC_PTR + 4, self._r32(MOCK_SVC_PTR + 4) & ~4)
        self._ret(uc, 0)

    def _get_cm(self, uc, *_):
        self._ret(uc, MOCK_CACHE_MGR)

    def _cache_nop(self, uc, *_):
        self._ret(uc, 0)
