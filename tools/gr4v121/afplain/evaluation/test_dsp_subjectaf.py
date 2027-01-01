#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Unicorn ARMv7-A end-to-end verification for GRMod v1.21 CEVA-XM4 DSP subject AF backend.

Runs the actual compiled & linked patched-RTOS.bin produced by tools/gr4v121/afplain/build.ts,
mocking the v1.21 RTOS DspService, OsEventFlag, CacheManager, and CameraPostureService.
"""
import argparse
import json
import math
import struct
import sys
from pathlib import Path

from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE, UC_HOOK_MEM_UNMAPPED
from unicorn.arm_const import (
    UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3,
    UC_ARM_REG_SP, UC_ARM_REG_LR, UC_ARM_REG_PC,
    UC_ARM_REG_C1_C0_2, UC_ARM_REG_FPEXC,
)

# Verified GR IV v1.21 RTOS addresses
RTOS_BASE = 0x53000000
V121_CREATE_DSP_SVC = 0x5398eec4
V121_GET_DSP_SVC    = 0x5398ef44
V121_START_DSP      = 0x5398f894
V121_SEND_MSG       = 0x5398fa40
V121_WAIT_MSG       = 0x5398fd5c
V121_STOP_DSP       = 0x539902d0
V121_LOAD_DSP       = 0x539903f4
V121_OS_EF_WAIT     = 0x53903d38
V121_OS_EF_CLEAR    = 0x53903c80
V121_GET_CACHE_MGR  = 0x53918d48
V121_INVAL_DCACHE   = 0x53918d54
V121_FLUSH_DCACHE   = 0x53918dc4

V121_ORIENT_GUARD   = 0x5537b2a0
V121_ORIENT_SVC_PTR = 0x5537b2a8
V121_ORIENT_LIVE_OFF = 0xd8

# DSP shared DRAM layout
DSP_BOOT_ADDR   = 0x52100000
MEAN_WEIGHTS_VA = 0x52960000
HEAD_WEIGHTS_VA = 0x52a057c0
TENSOR_IN_VA    = 0x52b00000
HEATMAP_OUT_VA  = 0x52b09a00
TENSOR_MSG_VA   = 0x52c00000
RESP_BUF_VA     = 0x52c00040
DSP_STATUS_VA   = 0x52c00100
DSP_DESC_VA     = 0x52c00200

# Mock objects in 0x60000000 scratch space
MOCK_FACTORY_PTR = 0x600ff000
MOCK_SVC_PTR     = 0x60100000
MOCK_SLOTS_PTR   = 0x60101000
MOCK_FLUSH_PTR   = 0x60102000
MOCK_CACHE_MGR   = 0x60103000
MOCK_ORIENT_SVC  = 0x60104000
MOCK_RGB_PTR     = 0x60200000
MOCK_WORK_PTR    = 0x60210000
MOCK_OUT_PTR     = 0x60220000
MOCK_HDR_PTR     = 0x60221000

STACK_TOP = 0x7e100000
SENTINEL  = 0x7e000010

LOAD_DSP_FIXES = {
    0x5398f740: 0xe3453210,
    0x53990464: 0xe3453210,
    0x53990540: 0xe345024e,
    0x5399057c: 0xe345024f,
    0x539904a4: 0xe353000f,
    0x53990530: 0xe24b1040,
    0x53990534: 0xe1a00000,
    0x53990574: 0xe24b1040,
    0x53990580: 0xe1a00000,
    0x5434177c: 0x445c3a43,
    0x5434178c: 0x445c3a43,
    0x5434179c: 0x445c3a43,
    0x543cf660: 0x52100000,
    0x5390c3bc: 0xe3423146,
    0x543cf6b0: 0x7ed00000,
}

SUBJ_OK = 0
SUBJ_BLANK = 4


class DspHarness:
    def __init__(self, rtos_bytes: bytes, manifest: dict, keep_build: dict):
        self.rtos = rtos_bytes
        self.manifest = manifest
        self.module_at = manifest['installed']['module']
        self.model_at = manifest['installed']['model']
        self.model_bytes = manifest['installed']['modelBytes']

        # Resolve subj_run and subj_check offsets from gen.py build.json
        m0 = keep_build['maps'][0]
        origin = m0['origin']
        syms = m0['symbols']
        self.subj_run_va = self.module_at + (syms['subj_run'] - origin)
        self.subj_check_va = self.module_at + (syms['subj_check'] - origin)

        mu = self.mu = Uc(UC_ARCH_ARM, UC_MODE_ARM)
        # Map DSP DRAM (0x52000000 .. 0x53000000)
        mu.mem_map(0x52000000, 0x01000000)
        # Map RTOS
        rtos_size = (len(rtos_bytes) + 0xfffff) & ~0xfffff
        mu.mem_map(RTOS_BASE, rtos_size)
        mu.mem_write(RTOS_BASE, rtos_bytes)
        # Map RAM / BSS (0x55000000 .. 0x56000000)
        mu.mem_map(0x55000000, 0x01000000)
        # Map scratch & stack
        mu.mem_map(0x60000000, 0x01000000)
        mu.mem_map(0x7e000000, 0x00200000)
        mu.mem_write(SENTINEL, struct.pack('<I', 0xe320f000))

        # Enable VFP access in CPACR just in case (our module has 0 VFP insns)
        mu.reg_write(UC_ARM_REG_C1_C0_2, mu.reg_read(UC_ARM_REG_C1_C0_2) | (0xf << 20))
        mu.reg_write(UC_ARM_REG_FPEXC, 0x40000000)

        self.reset_mock_state()

        self.hooks_map = {
            V121_GET_DSP_SVC: self._on_get_dsp_svc,
            V121_CREATE_DSP_SVC: self._on_create_dsp_svc,
            V121_LOAD_DSP: self._on_load_dsp,
            V121_START_DSP: self._on_start_dsp,
            V121_SEND_MSG: self._on_send_msg,
            V121_WAIT_MSG: self._on_wait_msg,
            V121_STOP_DSP: self._on_stop_dsp,
            V121_OS_EF_WAIT: self._on_ef_wait,
            V121_OS_EF_CLEAR: self._on_ef_clear,
            V121_GET_CACHE_MGR: self._on_get_cache_mgr,
            V121_INVAL_DCACHE: self._on_inval_dcache,
            V121_FLUSH_DCACHE: self._on_flush_dcache,
        }
        for addr in self.hooks_map:
            mu.hook_add(UC_HOOK_CODE, self._dispatch_mock, begin=addr, end=addr + 4)

        def on_unmapped(uc, access, addr, size, val, user):
            pc = uc.reg_read(UC_ARM_REG_PC)
            lr = uc.reg_read(UC_ARM_REG_LR)
            print(f'UNMAPPED access={access} addr={addr:#x} size={size} pc={pc:#x} lr={lr:#x}', file=sys.stderr)
            return False

        mu.hook_add(UC_HOOK_MEM_UNMAPPED, on_unmapped)

    def reset_mock_state(self):
        self.svc_created = False
        self.load_dsp_ok = True
        self.simulate_timeout = False
        self.ef_pending = False
        self.reply_ready = False
        self.synthetic_heatmap = None  # bytes of len 0x5400
        self.log = []
        self.captured_tensor = None
        self.captured_msg = None

        # Clear DSP status & buffers
        self.mu.mem_write(DSP_STATUS_VA, bytes(0x100))
        self.mu.mem_write(HEATMAP_OUT_VA, bytes(0x5400))
        self.mu.mem_write(TENSOR_IN_VA, bytes(0x3000))
        self.mu.mem_write(MOCK_FACTORY_PTR, bytes(0x20))
        self.mu.mem_write(MOCK_SLOTS_PTR, bytes(6 * 0x2c))
        self.mu.mem_write(MOCK_SVC_PTR, bytes(0x80))
        self.mu.mem_write(MOCK_FLUSH_PTR, bytes(0x20))
        # Wire svc->slots (+0x54) and svc->flush_desc (+0x58)
        self.w32(MOCK_SVC_PTR + 0x54, MOCK_SLOTS_PTR)
        self.w32(MOCK_SVC_PTR + 0x58, MOCK_FLUSH_PTR)
        if self.svc_created:
            self.w32(MOCK_FACTORY_PTR + 4, MOCK_SVC_PTR)
        # Wire orientation service (default landscape = 0)
        self.set_orientation(0)

    def set_orientation(self, orient: int):
        obj_ptr = MOCK_ORIENT_SVC + 0x1000
        buf_ptr = MOCK_ORIENT_SVC + 0x2000
        self.w32(V121_ORIENT_GUARD, 1)
        self.w32(V121_ORIENT_SVC_PTR, MOCK_ORIENT_SVC)
        self.w32(MOCK_ORIENT_SVC + 0x518, obj_ptr)
        self.w32(obj_ptr, buf_ptr)
        self.mu.mem_write(buf_ptr + V121_ORIENT_LIVE_OFF, bytes([orient & 0xff]))

    def w32(self, a: int, v: int):
        self.mu.mem_write(a, struct.pack('<I', v & 0xffffffff))

    def r32(self, a: int) -> int:
        return struct.unpack('<I', bytes(self.mu.mem_read(a, 4)))[0]

    def _ret(self, uc, val: int):
        uc.reg_write(UC_ARM_REG_R0, val & 0xffffffff)
        uc.reg_write(UC_ARM_REG_PC, uc.reg_read(UC_ARM_REG_LR))

    def _dispatch_mock(self, uc, addr, size, user):
        fn = self.hooks_map.get(addr)
        if fn:
            fn(uc)

    def _on_get_dsp_svc(self, uc):
        self.log.append(('GetInstance', self.svc_created))
        if self.svc_created:
            self.w32(MOCK_FACTORY_PTR + 4, MOCK_SVC_PTR)
        self._ret(uc, MOCK_FACTORY_PTR)

    def _on_create_dsp_svc(self, uc):
        self.svc_created = True
        self.w32(MOCK_FACTORY_PTR + 4, MOCK_SVC_PTR)
        self.log.append(('CreateDspService',))
        self._ret(uc, MOCK_SVC_PTR)

    def _on_load_dsp(self, uc):
        svc = uc.reg_read(UC_ARM_REG_R0)
        drive = uc.reg_read(UC_ARM_REG_R1)
        self.log.append(('LoadDsp', svc, chr(drive & 0xff)))
        # Mirror stock LoadDsp (0x539904fc-0x53990508): bit 1 is set unconditionally even on failure.
        self.w32(MOCK_SVC_PTR + 4, self.r32(MOCK_SVC_PTR + 4) | 2)
        self._ret(uc, 1 if self.load_dsp_ok else 0)

    def _on_start_dsp(self, uc):
        svc = uc.reg_read(UC_ARM_REG_R0)
        boot = uc.reg_read(UC_ARM_REG_R1)
        self.log.append(('StartDsp', svc, hex(boot)))
        self.w32(MOCK_SVC_PTR + 4, self.r32(MOCK_SVC_PTR + 4) | 4)
        self._ret(uc, 0)

    def _on_send_msg(self, uc):
        svc = uc.reg_read(UC_ARM_REG_R0)
        seq_ptr = uc.reg_read(UC_ARM_REG_R1)
        msg_id = uc.reg_read(UC_ARM_REG_R2)
        timeout = uc.reg_read(UC_ARM_REG_R3)
        sp = uc.reg_read(UC_ARM_REG_SP)
        msg_ptr = self.r32(sp)
        self.last_seq = 2
        self.mu.mem_write(seq_ptr, struct.pack('<H', self.last_seq))
        self.log.append(('SendMessage', msg_id, timeout, hex(msg_ptr)))
        self.captured_msg = struct.unpack('<10I', bytes(self.mu.mem_read(msg_ptr, 40)))
        self.captured_tensor = bytes(self.mu.mem_read(TENSOR_IN_VA, 0x2a00))
        if not self.simulate_timeout:
            # Stage 1: trigger 0x1f cache flush event flag
            self.ef_pending = True
            self.w32(MOCK_FLUSH_PTR + 4, HEATMAP_OUT_VA)
            self.w32(MOCK_FLUSH_PTR + 8, 0x5400)
        self._ret(uc, 0)

    def _on_ef_wait(self, uc):
        # OsEventFlag::Wait(ef, pattern, out_flgptn, timeout) -> non-zero if set
        out_ptr = uc.reg_read(UC_ARM_REG_R2)
        if self.ef_pending:
            self.w32(out_ptr, 0x10000)
            self._ret(uc, 1)
        else:
            self.w32(out_ptr, 0)
            self._ret(uc, 0)

    def _on_ef_clear(self, uc):
        self.log.append(('OsEventFlag::Clear', hex(uc.reg_read(UC_ARM_REG_R1))))
        self.ef_pending = False
        # After 0x1f cache flush is acknowledged, write heatmap and mark reply slot ready
        if self.synthetic_heatmap is not None:
            self.mu.mem_write(HEATMAP_OUT_VA, self.synthetic_heatmap)
        # slot[0] byte 0 = ready (1), uint16 at +2 = seq
        self.mu.mem_write(MOCK_SLOTS_PTR, struct.pack('<BBH', 1, 0, self.last_seq))
        self.reply_ready = True
        self._ret(uc, 0)

    def _on_wait_msg(self, uc):
        seq = uc.reg_read(UC_ARM_REG_R1)
        timeout = uc.reg_read(UC_ARM_REG_R2)
        self.log.append(('WaitMessage', seq, timeout))
        self.mu.mem_write(MOCK_SLOTS_PTR, bytes(4))
        self._ret(uc, 0)

    def _on_stop_dsp(self, uc):
        self.log.append(('StopDsp', uc.reg_read(UC_ARM_REG_R1)))
        self.w32(MOCK_SVC_PTR + 4, self.r32(MOCK_SVC_PTR + 4) & ~4)
        self._ret(uc, 0)

    def _on_get_cache_mgr(self, uc):
        self._ret(uc, MOCK_CACHE_MGR)

    def _on_inval_dcache(self, uc):
        addr = uc.reg_read(UC_ARM_REG_R1)
        length = uc.reg_read(UC_ARM_REG_R2)
        self.log.append(('InvalidateDCache', hex(addr), hex(length)))
        self._ret(uc, 0)

    def _on_flush_dcache(self, uc):
        addr = uc.reg_read(UC_ARM_REG_R1)
        length = uc.reg_read(UC_ARM_REG_R2)
        self.log.append(('FlushDCache', hex(addr), hex(length)))
        self._ret(uc, 0)

    def call(self, fn_va: int, *args, max_insns: int = 50_000_000) -> int:
        mu = self.mu
        regs = [UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3]
        for r, v in zip(regs, args[:4]):
            mu.reg_write(r, v & 0xffffffff)
        sp = STACK_TOP - 0x40
        extra = list(args[4:])
        sp -= 4 * len(extra)
        for i, v in enumerate(extra):
            mu.mem_write(sp + 4 * i, struct.pack('<I', v & 0xffffffff))
        mu.reg_write(UC_ARM_REG_SP, sp)
        mu.reg_write(UC_ARM_REG_LR, SENTINEL)
        mu.emu_start(fn_va, SENTINEL, count=max_insns)
        return mu.reg_read(UC_ARM_REG_R0)

    def run_subj(self, rgb_96x64: bytes) -> tuple[int, dict]:
        assert len(rgb_96x64) == 96 * 64 * 3
        self.mu.mem_write(MOCK_RGB_PTR, rgb_96x64)
        self.mu.mem_write(MOCK_OUT_PTR, bytes(44))
        rc = self.call(
            self.subj_run_va,
            MOCK_RGB_PTR,
            self.model_at,
            self.model_bytes,
            MOCK_WORK_PTR,
            0x20000,
            MOCK_OUT_PTR,
        )
        raw = bytes(self.mu.mem_read(MOCK_OUT_PTR, 44))
        vals = struct.unpack('<7I3iI', raw)
        res = {
            'grid_w': vals[0], 'grid_h': vals[1], 'best_index': vals[2],
            'x0_q16': vals[3], 'y0_q16': vals[4], 'x1_q16': vals[5], 'y1_q16': vals[6],
            'best_score': vals[7], 'center_score': vals[8], 'second_score': vals[9],
            'luma_variance': vals[10],
        }
        return rc, res


def make_synthetic_heatmap(peaks: list[tuple[int, int, int, int]]) -> bytes:
    """Build a 56x56x3 int16 Q10 heatmap (stride 64, plane size 0x1c00, total 0x5400).
    peaks: list of (ch, col, row, logit_q10). Background ch0 defaults to +2048 (+2.0), ch1/ch2 default to -2048.
    """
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
                    dist2 = dx * dx + dy * dy
                    val = peak_val - dist2 * 256
                    idx = y * 64 + x
                    struct.pack_into('<h', buf, ch * 0x1c00 + idx * 2, max(-32768, min(32767, val)))
                    struct.pack_into('<h', buf, 0x0000 + idx * 2, -1024)
    return bytes(buf)


def make_textured_rgb() -> bytes:
    """96x64 RGB image with strong R/G/B spatial variation (high luma variance)."""
    buf = bytearray(96 * 64 * 3)
    for y in range(64):
        for x in range(96):
            r = 220 if x < 48 else 40
            g = 200 if y < 32 else 30
            b = 180 if ((x // 8 + y // 8) % 2 == 0) else 20
            off = (y * 96 + x) * 3
            buf[off] = r
            buf[off + 1] = g
            buf[off + 2] = b
    return bytes(buf)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--build-dir', type=Path, default=Path('/home/syz/dev/gr4-workspace/out/v121-dsp-mvp'))
    ap.add_argument('--keep-dir', type=Path, default=Path('/home/syz/dev/gr4-workspace/out/dsp-gen-keep'))
    args = ap.parse_args()

    rtos_bytes = (args.build_dir / 'patched-RTOS.bin').read_bytes()
    manifest = json.loads((args.build_dir / 'manifest.json').read_text())
    keep_build = json.loads((args.keep_dir / 'build.json').read_text())

    # Test 1: Verify all 5 v1.21 LoadDsp ROM bugfix words in patched-RTOS.bin
    for va, expected in LOAD_DSP_FIXES.items():
        actual = struct.unpack_from('<I', rtos_bytes, va - RTOS_BASE)[0]
        assert actual == expected, f'LoadDsp fix mismatch at {va:#x}: got {actual:#x}, want {expected:#x}'
    print('[PASS] Test 1: All 15 GR IV v1.21 DSP ROM/Pool/String patch words verified in patched-RTOS.bin')

    h = DspHarness(rtos_bytes, manifest, keep_build)

    # Test 2: subj_check passes on embedded model
    rc = h.call(h.subj_check_va, h.model_at, h.model_bytes, MOCK_HDR_PTR)
    assert rc == SUBJ_OK, f'subj_check failed with rc={rc}'
    print('[PASS] Test 2: subj_check() passed on embedded GRMod model header')

    # Test 3: Full DSP lifecycle + 96x64 -> 56x38 RGB Letterbox + Ch1 Head priority over Ch2 Body
    h.reset_mock_state()
    h.synthetic_heatmap = make_synthetic_heatmap([
        (2, 12, 34, 4200),  # Strong Ch2 body on left-lower
        (1, 40, 20, 3800),  # Valid Ch1 head on right-upper (must win!)
    ])
    rgb = make_textured_rgb()
    rc, res = h.run_subj(rgb)
    assert rc == SUBJ_OK, f'Test 3 subj_run failed: rc={rc}'

    # Check lifecycle order
    ops = [entry[0] for entry in h.log]
    assert 'CreateDspService' in ops, f'CreateDspService not called: {ops}'
    assert ('LoadDsp', MOCK_SVC_PTR, 'C') in h.log, f'LoadDsp mismatch: {h.log}'
    assert ('StartDsp', MOCK_SVC_PTR, hex(DSP_BOOT_ADDR)) in h.log
    assert ('SendMessage', 4, 100, hex(TENSOR_MSG_VA)) in h.log
    assert ('OsEventFlag::Clear', '0x10000') in h.log
    assert ('FlushDCache', hex(TENSOR_IN_VA), '0xee00') in h.log
    assert ('InvalidateDCache', hex(HEATMAP_OUT_VA), '0x5400') in h.log
    assert ('WaitMessage', 2, 0) in h.log
    assert ('StopDsp', 100) in h.log

    # Check DspCommandParameter msg[0..9]
    assert h.captured_msg == (
        DSP_DESC_VA, 0, TENSOR_IN_VA, HEAD_WEIGHTS_VA, MEAN_WEIGHTS_VA,
        0x00080808, 0x0c0c0c0a, 0x0c0c0c0c, 0, 0
    ), f'DspCommandParameter mismatch: {[hex(x) for x in h.captured_msg]}'

    # Check 728-byte K3_DESC copied to DSP_DESC_VA
    desc_bytes = bytes(h.mu.mem_read(DSP_DESC_VA, 728))
    assert b'19DeepLearningService' in desc_bytes, 'K3_DESC missing 19DeepLearningService signature'

    # Check Letterbox top 9 & bottom 9 black bars + R/G/B plane ordering in 0x52b00000
    t = h.captured_tensor
    for plane in range(3):
        base = plane * 0x0e00
        for row in list(range(0, 9)) + list(range(47, 56)):
            row_bytes = t[base + row * 64 : base + row * 64 + 56]
            assert all(b == 0 for b in row_bytes), f'Non-zero letterbox bar plane={plane} row={row}'
    # Sample top-left active pixel (row=10, col=5): in rgb x<48 -> R=220, y<32 -> G=200
    r_tl = t[0x0000 + 10 * 64 + 5]
    g_tl = t[0x0e00 + 10 * 64 + 5]
    r_br = t[0x0000 + 42 * 64 + 50]
    g_br = t[0x0e00 + 42 * 64 + 50]
    assert r_tl >= 200 and g_tl >= 180, f'RGB TL mismatch: R={r_tl}, G={g_tl}'
    assert r_br <= 50 and g_br <= 50, f'RGB BR mismatch: R={r_br}, G={g_br}'

    # Check Ch1 head peak at (col=40, row=20) won over Ch2 body at (12, 34)
    cx_norm = (res['x0_q16'] + res['x1_q16']) / (2.0 * 65536.0)
    cy_norm = (res['y0_q16'] + res['y1_q16']) / (2.0 * 65536.0)
    assert 0.65 <= cx_norm <= 0.80, f'Expected Ch1 head X~0.72, got {cx_norm:.3f} (res={res})'
    assert 0.22 <= cy_norm <= 0.38, f'Expected Ch1 head Y~0.30, got {cy_norm:.3f} (res={res})'
    assert res['best_score'] > 0
    print(f'[PASS] Test 3: Full DSP lifecycle, 0x1f flush, RGB letterbox & Ch1 head priority verified (cx={cx_norm:.3f}, cy={cy_norm:.3f}, score={res["best_score"]})')

    # Test 4: Ch2 Body fallback when no Ch1 head is present
    h.mu.mem_write(0x52c00600, b'\x00' * 16)
    h.reset_mock_state()
    h.svc_created = True
    h.synthetic_heatmap = make_synthetic_heatmap([(2, 12, 34, 4200)])
    rc, res = h.run_subj(rgb)
    assert rc == SUBJ_OK, f'Test 4 failed: rc={rc}'
    cx_norm = (res['x0_q16'] + res['x1_q16']) / (2.0 * 65536.0)
    cy_norm = (res['y0_q16'] + res['y1_q16']) / (2.0 * 65536.0)
    assert 0.15 <= cx_norm <= 0.30, f'Expected Ch2 body X~0.22, got {cx_norm:.3f}'
    assert 0.58 <= cy_norm <= 0.74, f'Expected Ch2 body Y~0.67, got {cy_norm:.3f}'
    print(f'[PASS] Test 4: Ch2 body fallback verified (cx={cx_norm:.3f}, cy={cy_norm:.3f}, score={res["best_score"]})')

    # Test 5: 4-way gravity orientation (0, 1, 2, 3) maps DSP peak back to landscape coordinates
    # Place peak at DSP (col=44, row=16) under each orientation and verify distinct inverse-mapped centers
    centers = {}
    for orient in (0, 1, 2, 3):
        h.mu.mem_write(0x52c00600, b'\x00' * 16)
        h.reset_mock_state()
        h.svc_created = True
        h.set_orientation(orient)
        h.synthetic_heatmap = make_synthetic_heatmap([(1, 36, 20, 4000)])
        rc, res = h.run_subj(rgb)
        assert rc == SUBJ_OK, f'Orient {orient} failed: rc={rc}'
        cx = (res['x0_q16'] + res['x1_q16']) / (2.0 * 65536.0)
        cy = (res['y0_q16'] + res['y1_q16']) / (2.0 * 65536.0)
        centers[orient] = (round(cx, 3), round(cy, 3))
    # Verify 180-deg flip is symmetric: cx(2) ~= 1 - cx(0), cy(2) ~= 1 - cy(0)
    assert abs((centers[0][0] + centers[2][0]) - 1.0) < 0.06, f'180-deg X mismatch: {centers}'
    assert abs((centers[0][1] + centers[2][1]) - 1.0) < 0.06, f'180-deg Y mismatch: {centers}'
    # Verify 90-deg and 270-deg are also opposite each other
    assert abs((centers[1][0] + centers[3][0]) - 1.0) < 0.06, f'90/270 X mismatch: {centers}'
    assert abs((centers[1][1] + centers[3][1]) - 1.0) < 0.06, f'90/270 Y mismatch: {centers}'
    print(f'[PASS] Test 5: 4-way gravity orientation verified: {centers}')

    # Test 6: Empty scene (no peak above threshold) returns SUBJ_BLANK
    h.mu.mem_write(0x52c00600, b'\x00' * 16)
    h.reset_mock_state()
    h.svc_created = True
    h.synthetic_heatmap = make_synthetic_heatmap([])
    rc, res = h.run_subj(rgb)
    assert rc == SUBJ_BLANK, f'Expected SUBJ_BLANK on empty scene, got {rc}'
    print('[PASS] Test 6: Empty scene returns SUBJ_BLANK cleanly')

    # Test 7: Graceful fallback on LoadDsp failure & DSP timeout
    h.reset_mock_state()
    h.load_dsp_ok = False
    rc, _ = h.run_subj(rgb)
    assert rc == SUBJ_BLANK, f'Expected SUBJ_BLANK on LoadDsp failure, got {rc}'
    assert not any(e[0] == 'StartDsp' for e in h.log), 'StartDsp should not be called when LoadDsp fails'

    h.reset_mock_state()
    h.svc_created = True
    h.simulate_timeout = True
    rc, _ = h.run_subj(rgb)
    assert rc == SUBJ_BLANK, f'Expected SUBJ_BLANK on DSP timeout, got {rc}'
    assert ('StopDsp', 100) in h.log, 'StopDsp(100) must still be called on timeout'
    print('[PASS] Test 7: Graceful fallback on LoadDsp failure and DSP timeout verified')

    # Test 8: Compact GRDSPDMP v2 (5,884 B, fits JPEG 0x7800 MakerNote) bit-exact roundtrip
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'metadata'))
    import read_dsp_dump as rdd
    h.reset_mock_state()
    h.svc_created = True
    h.set_orientation(0)
    h.synthetic_heatmap = make_synthetic_heatmap([(1, 40, 20, 4000), (2, 12, 34, 4000)])
    rc, res = h.run_subj(rgb)
    assert rc == SUBJ_OK
    blob = bytes(h.mu.mem_read(0x52c10000, rdd.V2_DUMP_BYTES))
    parsed = rdd.parse_dump(blob)
    replayed = rdd.replay_k3_scan(parsed['o1'], parsed['o2'])
    assert parsed['version'] == 2 and len(blob) == 5884
    assert replayed['detected'] is True and replayed['tier'] == 1
    assert replayed['score'] == res['best_score']
    assert replayed['box_q16'] == [res['x0_q16'], res['y0_q16'], res['x1_q16'], res['y1_q16']]
    print(f"[PASS] Test 8: GRDSPDMP v2 ({len(blob)} B) bit-exact C<->Python roundtrip verified (best1_raw={parsed['best1_other_raw']}, best2_raw={parsed['best2_other_raw']})")

    # Test 9: Safety circuit breaker on missing SD/DF_*.BIN (zero repeated LoadDsp hammering + latch off)
    h.reset_mock_state()
    h.load_dsp_ok = False
    rc1, _ = h.run_subj(rgb)
    assert rc1 == SUBJ_BLANK
    load_calls_1 = sum(1 for e in h.log if e[0] == 'LoadDsp')
    assert load_calls_1 == 2, f'Expected 2 LoadDsp probes (C/I) on 1st failure, got {load_calls_1}'
    # Immediate next calls must short-circuit with ZERO LoadDsp/StartDsp calls
    h.log.clear()
    for _ in range(5):
        rc_cd, _ = h.run_subj(rgb)
        assert rc_cd == SUBJ_BLANK
    assert len(h.log) == 0, f'Expected zero DSP/FS calls during cooldown, got {h.log}'
    # Simulate 2 more failures after cooldown expires -> must stay in periodic 50-run (~5s) hot-plug probe, not 0xffffffff
    for _ in range(2):
        h.mu.mem_write(0x52c00100 + 44, (0).to_bytes(4, 'little'))  # clear retry_after_run to trigger retry
        rc_r, _ = h.run_subj(rgb)
        assert rc_r == SUBJ_BLANK
    runs_now = int.from_bytes(h.mu.mem_read(0x52c00100 + 12, 4), 'little')
    retry_after = int.from_bytes(h.mu.mem_read(0x52c00100 + 44, 4), 'little')
    assert retry_after == runs_now + 50, f'Expected periodic 50-run cooldown ({runs_now + 50}), got {retry_after:#x}'
    h.log.clear()
    rc_cd2, _ = h.run_subj(rgb)
    assert rc_cd2 == SUBJ_BLANK and len(h.log) == 0
    # Simulate hot-inserting SD card with DF_*.BIN once cooldown expires -> must recover automatically
    h.load_dsp_ok = True
    h.synthetic_heatmap = make_synthetic_heatmap([(1, 40, 20, 4096)])
    h.mu.mem_write(0x52c00100 + 44, (0).to_bytes(4, 'little'))
    h.log.clear()
    rc_rec, _ = h.run_subj(rgb)
    assert int.from_bytes(h.mu.mem_read(0x52c00100 + 4, 4), 'little') == 1, 'Expected loaded=1 after SD hot-plug'
    assert int.from_bytes(h.mu.mem_read(0x52c00100 + 40, 4), 'little') == 0, 'Expected fail_streak=0 after recovery'
    print('[PASS] Test 9: Missing SD/DF_*.BIN circuit breaker (backoff + hot-plug auto-recovery, zero FS hammering) verified')

    # Test 10: Minimal LiveView OSD status badge (normal auto-hide after ~4s, error persistent, clean lvFree dtor)
    from unicorn import UC_HOOK_CODE
    from unicorn.arm_const import UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3, UC_ARM_REG_SP, UC_ARM_REG_LR, UC_ARM_REG_PC
    inst = manifest['installed']
    dispatch_va = int(inst['dispatch'])
    ctx_va = int(inst['context'])
    state_word_va = int(inst['state'])

    FAKE_RAM = 0x59700000
    try:
        h.mu.mem_map(FAKE_RAM, 0x100000)
    except Exception:
        pass
    PL_STATE_VA = FAKE_RAM + 0x00000
    LV_VA       = FAKE_RAM + 0x30000
    ROOT_VA     = FAKE_RAM + 0x31000
    BADGE_VA    = FAKE_RAM + 0x32000
    VIEWS_VA    = FAKE_RAM + 0x33000
    REGS_VA     = FAKE_RAM + 0x34000
    VT_VA       = 0x53000200
    DTOR_VA     = 0x53000240

    h.mu.mem_write(PL_STATE_VA, b'\x00' * 0x28000)
    h.mu.mem_write(PL_STATE_VA + 0, (0x314e4c50).to_bytes(4, 'little'))  # PL_MAGIC "PLN1"
    h.mu.mem_write(PL_STATE_VA + 8, (10).to_bytes(4, 'little'))          # s->tick = 10
    h.mu.mem_write(state_word_va, PL_STATE_VA.to_bytes(4, 'little'))
    h.mu.mem_write(LV_VA + 0x15c, ROOT_VA.to_bytes(4, 'little'))
    h.mu.mem_write(VIEWS_VA + 0, ROOT_VA.to_bytes(4, 'little'))
    h.mu.mem_write(BADGE_VA + 0, VT_VA.to_bytes(4, 'little'))
    h.mu.mem_write(VT_VA + 4, DTOR_VA.to_bytes(4, 'little'))

    osd_log = []
    OSD_STUBS = {
        0x535adadc: 'factory',
        0x535abd50: 'add_child',
        0x535ad6ac: 'set_visible',
        0x53590db8: 'set_text',
        0x53590d64: 'set_align',
        0x53590d80: 'set_font',
        0x53590eb8: 'set_edge',
        DTOR_VA:    'dtor',
    }
    def osd_hook(uc, addr, size, _):
        name = OSD_STUBS.get(addr)
        if not name:
            return
        r0 = uc.reg_read(UC_ARM_REG_R0)
        r1 = uc.reg_read(UC_ARM_REG_R1)
        if name == 'factory':
            osd_log.append(('factory', r0))
            uc.reg_write(UC_ARM_REG_R0, BADGE_VA)
        elif name == 'set_text':
            raw = bytes(uc.mem_read(r1, 16)).split(b'\x00', 1)[0].decode('ascii')
            osd_log.append(('set_text', raw))
        elif name == 'set_visible':
            osd_log.append(('set_visible', r1))
        elif name == 'dtor':
            osd_log.append(('dtor', r0))
        else:
            osd_log.append((name, r0, r1))
        uc.reg_write(UC_ARM_REG_PC, uc.reg_read(UC_ARM_REG_LR))

    hk_ids = [h.mu.hook_add(UC_HOOK_CODE, osd_hook, begin=a, end=a) for a in OSD_STUBS]
    def call_disp(op, r0_val=0, r1_val=0, r2_val=0):
        h.mu.mem_write(REGS_VA, b'\x00' * 64)
        h.mu.mem_write(REGS_VA + 0, r0_val.to_bytes(4, 'little'))
        h.mu.mem_write(REGS_VA + 4, r1_val.to_bytes(4, 'little'))
        h.mu.mem_write(REGS_VA + 8, r2_val.to_bytes(4, 'little'))
        h.mu.reg_write(UC_ARM_REG_SP, 0x55800000)
        h.mu.reg_write(UC_ARM_REG_R0, op)
        h.mu.reg_write(UC_ARM_REG_R1, REGS_VA)
        h.mu.reg_write(UC_ARM_REG_R2, 0)
        h.mu.reg_write(UC_ARM_REG_R3, ctx_va)
        h.mu.reg_write(UC_ARM_REG_LR, 0x53000004)
        h.mu.emu_start(dispatch_va, 0x53000004, count=50000)

    # 10a. Normal DSP loaded=1 -> creates badge, shows "DSPAF", auto-hides after >120 ticks
    h.mu.mem_write(0x52c00100 + 0, (0x44535032).to_bytes(4, 'little'))  # magic "DSP2"
    h.mu.mem_write(0x52c00100 + 4, (1).to_bytes(4, 'little'))           # loaded = 1
    h.mu.mem_write(0x52c00100 + 40, (0).to_bytes(4, 'little'))          # fail_streak = 0
    call_disp(28, r0_val=LV_VA)
    assert ('set_text', 'DSPAF') in osd_log and ('set_visible', 1) in osd_log, f'Expected DSPAF shown, got {osd_log}'
    osd_log.clear()
    # Advance tick to 10 + 125 = 135 -> must auto-hide
    h.mu.mem_write(PL_STATE_VA + 8, (135).to_bytes(4, 'little'))
    call_disp(28, r0_val=LV_VA)
    assert osd_log == [('set_visible', 0)], f'Expected auto-hide after >120 ticks, got {osd_log}'

    # 10b. Load error (loaded=0, fail_streak>0) -> shows "!DSP AF" persistently, then recovers to "DSPAF" on hot-plug
    osd_log.clear()
    h.mu.mem_write(0x52c00100 + 4, (0).to_bytes(4, 'little'))
    h.mu.mem_write(0x52c00100 + 40, (1).to_bytes(4, 'little'))
    call_disp(28, r0_val=LV_VA)
    assert ('set_text', '!DSP AF') in osd_log and ('set_visible', 1) in osd_log, f'Expected !DSP AF shown, got {osd_log}'
    osd_log.clear()
    h.mu.mem_write(PL_STATE_VA + 8, (999).to_bytes(4, 'little'))
    call_disp(28, r0_val=LV_VA)
    assert osd_log == [], f'Expected !DSP AF to remain persistently visible with 0 redundant calls, got {osd_log}'
    # Hot-plug recovery: loaded=1, fail_streak=0 -> switches to "DSPAF" and auto-hides after >120 ticks
    h.mu.mem_write(0x52c00100 + 4, (1).to_bytes(4, 'little'))
    h.mu.mem_write(0x52c00100 + 40, (0).to_bytes(4, 'little'))
    call_disp(28, r0_val=LV_VA)
    assert ('set_text', 'DSPAF') in osd_log and ('set_visible', 1) in osd_log, f'Expected DSPAF on recovery, got {osd_log}'
    osd_log.clear()
    h.mu.mem_write(PL_STATE_VA + 8, (1125).to_bytes(4, 'little'))
    call_disp(28, r0_val=LV_VA)
    assert osd_log == [('set_visible', 0)], f'Expected auto-hide after recovery, got {osd_log}'

    # 10d. Loaded=1 but consecutive inference timeouts (fail_streak >= 3) -> switches to "!DSP AF", then recovers
    osd_log.clear()
    h.mu.mem_write(PL_STATE_VA + 8, (1130).to_bytes(4, 'little'))
    h.mu.mem_write(0x52c00100 + 4, (1).to_bytes(4, 'little'))
    h.mu.mem_write(0x52c00100 + 40, (2).to_bytes(4, 'little'))  # below threshold -> stays hidden/DSPAF
    call_disp(28, r0_val=LV_VA)
    assert osd_log == [], f'Expected no !DSP AF at fail_streak=2, got {osd_log}'
    h.mu.mem_write(0x52c00100 + 40, (3).to_bytes(4, 'little'))  # threshold reached -> !DSP AF
    call_disp(28, r0_val=LV_VA)
    assert ('set_text', '!DSP AF') in osd_log and ('set_visible', 1) in osd_log, f'Expected !DSP AF at fail_streak=3, got {osd_log}'
    osd_log.clear()
    h.mu.mem_write(0x52c00100 + 40, (0).to_bytes(4, 'little'))  # inference succeeds again -> DSPAF
    call_disp(28, r0_val=LV_VA)
    assert ('set_text', 'DSPAF') in osd_log and ('set_visible', 1) in osd_log, f'Expected DSPAF on timeout recovery, got {osd_log}'

    # 10c. LV_FREE_VIEWS (op 29) -> cleanly invokes deleting destructor on badge view
    osd_log.clear()
    call_disp(29, r0_val=0, r1_val=VIEWS_VA, r2_val=0x5e)
    assert osd_log == [('dtor', BADGE_VA)], f'Expected clean dtor on lvFree, got {osd_log}'
    for hk in hk_ids:
        h.mu.hook_del(hk)
    print('[PASS] Test 10: Minimal LiveView OSD badge (DSPAF auto-hide ~4s, !DSP AF persistent, hot-plug recovery, clean lvFree dtor) verified')

    # Test 11: Regression for stock LoadDsp unconditionally setting [svc+4] bit 1 on failure
    h.reset_mock_state()
    h.load_dsp_ok = False
    res_fail, st_fail = h.run_subj(rgb)
    load_drives = [e[2] for e in h.log if e[0] == 'LoadDsp']
    start_calls = [e for e in h.log if e[0] == 'StartDsp']
    assert load_drives == ['C', 'I'], f'Expected C then I fallback despite bit-1 set, got {load_drives}'
    assert start_calls == [], f'StartDsp must not be called when LoadDsp fails, got {start_calls}'
    st_loaded = h.r32(DSP_STATUS_VA + 4)
    st_err = h.r32(DSP_STATUS_VA + 16)
    assert res_fail != 0 and st_loaded == 0 and st_err == 2, f'Unexpected status on load failure: rc={res_fail}, loaded={st_loaded}, last_err={st_err}'
    assert (h.r32(MOCK_SVC_PTR + 4) & 2) == 0, 'Expected stale bit 1 cleared after failed LoadDsp'
    # Also verify subj_check() is pure/read-only and does not clear loaded or re-trigger LoadDsp
    h.reset_mock_state()
    h.load_dsp_ok = True
    h.synthetic_heatmap = make_synthetic_heatmap([(1, 40, 20, 4096)])
    h.run_subj(rgb)
    assert h.r32(DSP_STATUS_VA + 4) == 1
    h.log.clear()
    rc_chk = h.call(h.subj_check_va, h.model_at, h.model_bytes, MOCK_OUT_PTR)
    assert rc_chk == 0 and h.r32(DSP_STATUS_VA + 4) == 1, 'subj_check() must not clear DSP loaded state'
    h.run_subj(rgb)
    assert [e for e in h.log if e[0] == 'LoadDsp'] == [], f'Unexpected LoadDsp reload after subj_check(): {h.log}'
    print('[PASS] Test 11: LoadDsp failure clears stale bit 1, tries I: fallback, never calls StartDsp, and subj_check() is pure')

    # Test 12: Verify StopDsp bounded-timeout stub and ChunkLoader DF_EX.BIN bounds-check stub in Unicorn
    from unicorn.arm_const import UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6, UC_ARM_REG_R9, UC_ARM_REG_R10, UC_ARM_REG_R11
    def _cond_b(cond, at, to):
        return ((cond << 28) | 0x0a000000 | (((to - (at + 8)) >> 2) & 0xffffff)) & 0xffffffff
    def _movw(rd, val):
        return (0xe3000000 | ((val & 0xf000) << 4) | (rd << 12) | (val & 0xfff)) & 0xffffffff
    def _movt(rd, val):
        return (0xe3400000 | ((val & 0xf000) << 4) | (rd << 12) | (val & 0xfff)) & 0xffffffff

    STUB_BASE = 0x54400000
    STOP_STUB = STUB_BASE
    CHUNK_STUB = STUB_BASE + 0x20
    # Ensure stub memory and sentinel target addresses exist
    h.mu.mem_write(STOP_STUB, struct.pack('<4I',
        0xe2844001,
        0xe3540601,
        _cond_b(0x3, STOP_STUB + 8, 0x53990330),
        _cond_b(0xe, STOP_STUB + 12, 0x53990348),
    ))
    chunk_words = [
        0xe3540000,
        _cond_b(0x0, CHUNK_STUB + 0x04, CHUNK_STUB + 0x6c),
        0xe51b0040,
        0xe3500002,
        _cond_b(0x8, CHUNK_STUB + 0x10, CHUNK_STUB + 0x6c),
        0xe51b1044,
        0xe51b2048,
        0xe3520000,
        _cond_b(0x0, CHUNK_STUB + 0x20, CHUNK_STUB + 0x6c),
        0xe35a0000,
        _cond_b(0x1, CHUNK_STUB + 0x28, CHUNK_STUB + 0x40),
        0xe1510009,
        _cond_b(0x1, CHUNK_STUB + 0x30, CHUNK_STUB + 0x6c),
        0xe3520604,
        _cond_b(0x9, CHUNK_STUB + 0x38, CHUNK_STUB + 0x74),
        _cond_b(0xe, CHUNK_STUB + 0x3c, CHUNK_STUB + 0x6c),
        _movw(3, 0x0000),
        _movt(3, 0x5296),
        0xe1510003,
        _cond_b(0x3, CHUNK_STUB + 0x4c, CHUNK_STUB + 0x6c),
        _movw(3, 0x0000),
        _movt(3, 0x52b0),
        0xe1510003,
        _cond_b(0x2, CHUNK_STUB + 0x5c, CHUNK_STUB + 0x6c),
        0xe0433001,
        0xe1520003,
        _cond_b(0x9, CHUNK_STUB + 0x68, CHUNK_STUB + 0x74),
        0xe3a04000,
        _cond_b(0xe, CHUNK_STUB + 0x70, 0x5398f860),
        0xe3560000,
        _cond_b(0xe, CHUNK_STUB + 0x78, 0x5398f7d4),
    ]
    h.mu.mem_write(CHUNK_STUB, struct.pack(f'<{len(chunk_words)}I', *chunk_words))

    # 12a. StopDsp timeout stub: loops below 0x100000, exits at 0x100000
    for r4_in, expect_pc in [(0, 0x53990330), (0xffffe, 0x53990330), (0xfffff, 0x53990348)]:
        stop_pc = [None]
        def _stop_hk(uc, addr, size, _):
            stop_pc[0] = addr
            uc.emu_stop()
        hk_a = h.mu.hook_add(UC_HOOK_CODE, _stop_hk, begin=0x53990330, end=0x53990330)
        hk_b = h.mu.hook_add(UC_HOOK_CODE, _stop_hk, begin=0x53990348, end=0x53990348)
        h.mu.reg_write(UC_ARM_REG_R4, r4_in)
        h.mu.emu_start(STOP_STUB, 0x53990350, count=20)
        h.mu.hook_del(hk_a); h.mu.hook_del(hk_b)
        assert stop_pc[0] == expect_pc, f'StopDsp stub r4={r4_in:#x}: expected {expect_pc:#x}, got {stop_pc[0]}'

    # 12b. ChunkLoader bounds-check stub: accept valid layout, reject every corrupt case
    FP_VA = 0x55800200
    cases = [
        # (name, r4, n_chunks, idx, addr, size, expect_ok)
        ('valid chunk0',          1, 2, 0, 0x52100000, 0x003ec000, True),
        ('valid chunk1',          1, 2, 1, 0x52960000, 0x00116220, True),
        ('valid chunk1 exact end',1, 2, 1, 0x52960000, 0x001a0000, True),
        ('hdr read fail',         0, 2, 0, 0x52100000, 0x00100000, False),
        ('too many chunks',       1, 3, 0, 0x52100000, 0x00100000, False),
        ('zero size',             1, 2, 1, 0x52960000, 0x00000000, False),
        ('chunk0 bad addr',       1, 2, 0, 0x52200000, 0x00100000, False),
        ('chunk0 over 4MB',       1, 2, 0, 0x52100000, 0x00400001, False),
        ('chunk1 ModifiableWork', 1, 2, 1, 0x52810000, 0x00010000, False),
        ('chunk1 RTOS code',      1, 2, 1, 0x53990000, 0x00010000, False),
        ('chunk1 past 0x52b00000',1, 2, 1, 0x52a00000, 0x00100001, False),
        ('chunk1 u32 wraparound', 1, 2, 1, 0x52a00000, 0xffffffff, False),
    ]
    for name, r4_v, n_ch, idx_v, addr_v, size_v, expect_ok in cases:
        hit_pc = [None]
        def _chk_hk(uc, addr, size, _):
            hit_pc[0] = addr
            uc.emu_stop()
        hk_ok = h.mu.hook_add(UC_HOOK_CODE, _chk_hk, begin=0x5398f7d4, end=0x5398f7d4)
        hk_fl = h.mu.hook_add(UC_HOOK_CODE, _chk_hk, begin=0x5398f860, end=0x5398f860)
        h.mu.mem_write(FP_VA - 0x40, struct.pack('<I', n_ch))
        h.mu.mem_write(FP_VA - 0x44, struct.pack('<I', addr_v))
        h.mu.mem_write(FP_VA - 0x48, struct.pack('<I', size_v))
        h.mu.reg_write(UC_ARM_REG_R4, r4_v)
        h.mu.reg_write(UC_ARM_REG_R6, 0)
        h.mu.reg_write(UC_ARM_REG_R9, 0x52100000)
        h.mu.reg_write(UC_ARM_REG_R10, idx_v)
        h.mu.reg_write(UC_ARM_REG_R11, FP_VA)
        h.mu.emu_start(CHUNK_STUB, 0x5398f900, count=64)
        h.mu.hook_del(hk_ok); h.mu.hook_del(hk_fl)
        want = 0x5398f7d4 if expect_ok else 0x5398f860
        assert hit_pc[0] == want, f'ChunkLoader stub [{name}]: expected {want:#x}, got {hit_pc[0]}'
        if not expect_ok:
            assert h.mu.reg_read(UC_ARM_REG_R4) == 0, f'ChunkLoader stub [{name}] must clear r4=0'
    print('[PASS] Test 12: StopDsp bounded-timeout stub & ChunkLoader DF_EX.BIN bounds-check stub verified across 15 cases')

    print('\nALL 12 UNICORN END-TO-END TESTS PASSED!')


if __name__ == '__main__':
    main()
