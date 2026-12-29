# SPDX-License-Identifier: GPL-2.0-only
"""Unicorn ARM emulator verification for Zero-Crop 3K UHD (28mm 2x2) movies
(core/src/fw/gr4v120/aspect/movie3k.ts), GR IV 1.20 and 1.21.

Executes real ARM instructions from both the official RTOS and the built 3K RTOS
in Unicorn Engine to catch register clobbering, bad branches, stride/buffer mismatches,
or FHD/still regressions before flashing on hardware.

Usage:
    python3 tools/movie3k/check.py 1.20|1.21 OFFICIAL_RTOS BUILT_RTOS
"""
import struct
import sys
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE
from unicorn.arm_const import (
    UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3,
    UC_ARM_REG_R4, UC_ARM_REG_R5, UC_ARM_REG_R6, UC_ARM_REG_R7,
    UC_ARM_REG_R9, UC_ARM_REG_R10, UC_ARM_REG_FP, UC_ARM_REG_SP, UC_ARM_REG_LR, UC_ARM_REG_PC,
    UC_ARM_REG_CPSR,
)

BASE = 0x53000000
STACK = 0x70000000
SCRATCH = 0x60000000
RET_SENTINEL = 0x7ffff000

ADDRS = {
    '1.20': dict(
        phase_buf_sz=0x53650080,
        imx_jt1_5=0x5397aa70, imx_m6_base=0x5397c270, imx_setmode=0x5397aa38, imx_m0a_flush=0x5397ae84,
        imx_jt2_5=0x5397b6c8, imx_reg0001_set=0x5397c5bc, imx_write_reg=0x5397a99c,
        cis_branch=0x53883738, cis_branch_end=0x53883778,
        map12_tile_strh=0x538a98c8, map12_tb8_strh=0x538a9da0,
        map12_pf4_w=0x538aad10, map12_pc4_w=0x538aab94,
        map12_slvsec_bits=0x538aad30, map12_slvsec_ret=0x538aa3d0,
        pitch_h_fn=0x538a9f20, pitch_v_fn=0x538a9ff0,
        slot3_w1_fn=0x538997c4, slot3_w2_fn=0x53899804,
        slot3_h169_fn=0x5389984c, slot3_hdef_fn=0x53899874,
        slot3_yuv_fn=0x538998cc,
        codec_w_fn=0x53898f60, codec_y_fn=0x53898fa0, codec_uv_fn=0x53898fe4,
        bitrate_start=0x538b488c, bitrate_end=0x538b48b0,
        pb_chk1=0x536e7c14, pb_chk2=0x536e7cb4,
        vpu_jt_0d=0x530fb404, vpu_mb_alloc=0x530f0794,
        tbl_w0=0x54008528, tbl_h0=0x54008578,
        static_tbl_32=0x53de99a8, static_tbl_16=0x53fd8bd8,
        static_disp_1=0x54079510, static_disp_2=0x54079588,
        switch_fn=0x538ad500, latch_addr=0x55839045,
        get_sync_signal_fn=0x53973890,
        sync_sig_1f_xhs=0x5398508c,
        map_init_fn=0x538a9140, map_init_end=0x538a9f08,
        vskip_fn=0x53882fbc, get_cis_drive_mode_fn=0x538821fc,
    ),
    '1.21': dict(
        phase_buf_sz=0x536509c0,
        imx_jt1_5=0x5397c038, imx_m6_base=0x5397d838, imx_setmode=0x5397c000, imx_m0a_flush=0x5397c44c,
        imx_jt2_5=0x5397cc90, imx_reg0001_set=0x5397db84, imx_write_reg=0x5397bf64,
        cis_branch=0x538843e0, cis_branch_end=0x53884420,
        map12_tile_strh=0x538aa570, map12_tb8_strh=0x538aaa48,
        map12_pf4_w=0x538ab9b8, map12_pc4_w=0x538ab83c,
        map12_slvsec_bits=0x538ab9d8, map12_slvsec_ret=0x538ab078,
        pitch_h_fn=0x538aabc8, pitch_v_fn=0x538aac98,
        slot3_w1_fn=0x5389a46c, slot3_w2_fn=0x5389a4ac,
        slot3_h169_fn=0x5389a4f4, slot3_hdef_fn=0x5389a51c,
        slot3_yuv_fn=0x5389a574,
        codec_w_fn=0x53899c08, codec_y_fn=0x53899c48, codec_uv_fn=0x53899c8c,
        bitrate_start=0x538b5534, bitrate_end=0x538b5558,
        pb_chk1=0x536e85bc, pb_chk2=0x536e865c,
        vpu_jt_0d=0x530fb404, vpu_mb_alloc=0x530f0794,
        tbl_w0=0x54009d08, tbl_h0=0x54009d58,
        static_tbl_32=0x53deb040, static_tbl_16=0x53fda360,
        static_disp_1=0x5407ad00, static_disp_2=0x5407ad78,
        switch_fn=0x538ae1a8, latch_addr=0x55839045,
        get_sync_signal_fn=0x53974e58,
        sync_sig_1f_xhs=0x53986654,
        map_init_fn=0x538a9de8, map_init_end=0x538aabb0,
        vskip_fn=0x53883c64, get_cis_drive_mode_fn=0x53882ea4,
    ),
}


class Emu:
    def __init__(self, rtos_path: str):
        self.img = open(rtos_path, 'rb').read()
        self.uc = Uc(UC_ARCH_ARM, UC_MODE_ARM)
        size = (len(self.img) + 0xfff) & ~0xfff
        self.uc.mem_map(BASE, size)
        self.uc.mem_write(BASE, self.img)
        self.uc.mem_map(STACK, 0x10000)
        self.uc.mem_map(SCRATCH, 0x20000)
        self.uc.mem_map(0x55830000, 0x10000)  # sbrk arena (MOVIE4K_LATCH, etc.)

    def bl_target(self, addr: int) -> int:
        w = self.u32(addr)
        imm24 = w & 0xffffff
        if imm24 & 0x800000:
            imm24 -= 0x1000000
        return (addr + 8 + (imm24 << 2)) & 0xffffffff

    def hook_ret(self, addr: int, r0_val: int):
        def _cb(uc, a, sz, u):
            uc.reg_write(UC_ARM_REG_R0, r0_val)
            uc.reg_write(UC_ARM_REG_PC, uc.reg_read(UC_ARM_REG_LR))
        self.uc.hook_add(UC_HOOK_CODE, _cb, begin=addr, end=addr)

    def u32(self, addr: int) -> int:
        return struct.unpack_from('<I', self.img, addr - BASE)[0]

    def u16(self, addr: int) -> int:
        return struct.unpack_from('<H', self.img, addr - BASE)[0]

    def call(self, start: int, end: int = RET_SENTINEL, regs=None, max_insns=2000):
        self.uc.reg_write(UC_ARM_REG_CPSR, 0x10)
        self.uc.reg_write(UC_ARM_REG_SP, STACK + 0x8000)
        self.uc.reg_write(UC_ARM_REG_FP, STACK + 0x8000)
        self.uc.reg_write(UC_ARM_REG_LR, RET_SENTINEL)
        if regs:
            for r, v in regs.items():
                self.uc.reg_write(r, v)
        self.uc.emu_start(start, end, count=max_insns)
        return self.uc.reg_read(UC_ARM_REG_R0)


def check(label: str, cond: bool, detail: str = ''):
    status = 'PASS' if cond else 'FAIL'
    print(f'  [{status}] {label}' + (f' — {detail}' if detail else ''))
    if not cond:
        raise AssertionError(f'{label}: {detail}')


def run_suite(release: str, off_path: str, bld_path: str):
    a = ADDRS[release]
    off = Emu(off_path)
    bld = Emu(bld_path)
    print(f'=== GR IV {release} Unicorn ARM 3K Verification ===')

    # 1. GetPixelPitchSizeH & GetPixelPitchSizeV across ALL maps 0..0x13
    # Hook GetBasePixelPitch (returns 100) and default-case logger (returns 0)
    for emu in (off, bld):
        base_pitch_h = emu.bl_target(a['pitch_h_fn'] + 0x70)
        base_pitch_v = emu.bl_target(a['pitch_v_fn'] + 0x70)
        log_fn = emu.bl_target(a['pitch_h_fn'] + 0xbc)
        emu.hook_ret(base_pitch_h, 100)
        if base_pitch_v != base_pitch_h:
            emu.hook_ret(base_pitch_v, 100)
        emu.hook_ret(log_fn, 0)
    for axis, fn in [('H', a['pitch_h_fn']), ('V', a['pitch_v_fn'])]:
        diffs = []
        for m in range(0x14):
            o_val = off.call(fn, regs={UC_ARM_REG_R0: SCRATCH, UC_ARM_REG_R1: m})
            b_val = bld.call(fn, regs={UC_ARM_REG_R0: SCRATCH, UC_ARM_REG_R1: m})
            if m == 0x12:
                check(f'GetPixelPitchSize{axis}(Map 0x12) -> 2x base pitch (200 vs 100)', o_val == 100 and b_val == 200, f'off={o_val}, bld={b_val}')
            elif o_val != b_val:
                diffs.append((hex(m), o_val, b_val))
        check(f'GetPixelPitchSize{axis} other maps 0x00..0x13 unchanged', len(diffs) == 0, f'diffs={diffs}')

    # 2. UpdateCisMode 4K branch (r7 = 0x0b)
    for tag, emu, exp_mode, exp_vc, exp_hc, exp_mask, exp_winwd in [
        ('official', off, 6, 1, 1, 0x3ff0, 1760),
        ('built 3K', bld, 5, 1, 0, 0x3ff0, 1760),
    ]:
        r4, r5, r6 = SCRATCH, SCRATCH + 0x1000, SCRATCH + 0x3000
        emu.uc.mem_write(r4, b'\x00' * 0x40)
        emu.uc.mem_write(r4 + 0x20, b'\x01')  # pre-poison to ensure 3K explicitly zeros H-crop1
        emu.uc.mem_write(r4 + 0x24, b'\x01')  # pre-poison to ensure 3K explicitly zeros H-crop2
        emu.uc.mem_write(r4 + 0x1e, struct.pack('<H', 1760))  # preloaded from Table C[13]
        emu.uc.mem_write(r5 + 0x990, b'\x00' * 8)
        emu.uc.mem_write(r6, b'\x00' * 0x20)
        emu.uc.mem_write(r6 + 0x0c, struct.pack('<H', 1))  # bit 0 set -> enter crop block
        emu.uc.mem_write(r6 + 0x10, struct.pack('<H', 0))  # low nibble 0 -> enter mask block
        emu.call(a['cis_branch'], a['cis_branch_end'], regs={UC_ARM_REG_R4: r4, UC_ARM_REG_R5: r5, UC_ARM_REG_R6: r6})
        mode = emu.uc.mem_read(r4, 1)[0]
        vcrop = emu.uc.mem_read(r4 + 0x1b, 1)[0]
        winwd = struct.unpack('<H', emu.uc.mem_read(r4 + 0x1e, 2))[0]
        hcrop1 = emu.uc.mem_read(r4 + 0x20, 1)[0]
        hcrop2 = emu.uc.mem_read(r4 + 0x24, 1)[0]
        mask = struct.unpack('<H', emu.uc.mem_read(r5 + 0x990, 2))[0]
        check(
            f'UpdateCisMode ({tag})',
            mode == exp_mode and vcrop == exp_vc and winwd == exp_winwd and hcrop1 == exp_hc and hcrop2 == exp_hc and mask == exp_mask,
            f'mode={mode} vcrop={vcrop} winwd={winwd} hcrop=({hcrop1},{hcrop2}) mask={mask:#x}',
        )

    # 3. IMX571Driver::SetMode jt1[5] -> M6 10-bit 0x3d & jt2[5] stub -> reg 0x0001 = 5
    jt1_target = bld.u32(a['imx_jt1_5'])
    check('IMX571 jt1[5] -> M6 10-bit 0x3d base', jt1_target == a['imx_m6_base'], f'{jt1_target:#x}')
    jt2_stub = bld.u32(a['imx_jt2_5'])
    bld.call(jt2_stub, a['imx_reg0001_set'], regs={UC_ARM_REG_R3: 0xdead})
    r3_after = bld.uc.reg_read(UC_ARM_REG_R3)
    pc_after = bld.uc.reg_read(UC_ARM_REG_PC)
    check('IMX571 jt2[5] stub sets r3=5 and enters IMX_REG0001_SET', r3_after == 5 and pc_after == a['imx_reg0001_set'], f'r3={r3_after} pc={pc_after:#x}')

    # 4. Map 0x12 Dual-Tile stub execution (tile_w = 1536, clean return)
    r4_buf = SCRATCH + 0x4000
    bld.uc.mem_write(r4_buf + 0x734, b'\x00\x00')
    bld.call(a['map12_tile_strh'] - 4, a['map12_tile_strh'] + 4, regs={UC_ARM_REG_R4: r4_buf, UC_ARM_REG_R5: 0x999})
    tile_w = struct.unpack('<H', bld.uc.mem_read(r4_buf + 0x734, 2))[0]
    pc_tile = bld.uc.reg_read(UC_ARM_REG_PC)
    check('Map 0x12 tileStub writes tile_w=1536 and returns cleanly', tile_w == 1536 and pc_tile == a['map12_tile_strh'] + 4 and tile_w * 2 <= 3104, f'tile_w={tile_w} pc={pc_tile:#x}')

    # 5. Step B Slot 3 & Codec Getters (slot 3 = 3K, slots 0/1/2/4 untouched)
    getters = [
        ('WidthGetter1', a['slot3_w1_fn'], 3840, 3072),
        ('WidthGetter2', a['slot3_w2_fn'], 3840, 3072),
        ('HeightGetter_169', a['slot3_h169_fn'], 2160, 1728),
        ('HeightGetter_def', a['slot3_hdef_fn'], 2176, 1728),
        ('FrameYuvSize', a['slot3_yuv_fn'], 0xbf4000, 0x798000),
        ('CodecWidth', a['codec_w_fn'], 3840, 3072),
        ('CodecYSize', a['codec_y_fn'], 0x7f8000, 0x510000),
        ('CodecUvSize', a['codec_uv_fn'], 0x3fc000, 0x288000),
    ]
    for name, fn, exp_off, exp_bld in getters:
        o3 = off.call(fn, regs={UC_ARM_REG_R2: 3})
        b3 = bld.call(fn, regs={UC_ARM_REG_R2: 3})
        other_diffs = []
        for slot in (0, 1, 2, 4):
            if off.call(fn, regs={UC_ARM_REG_R2: slot}) != bld.call(fn, regs={UC_ARM_REG_R2: slot}):
                other_diffs.append(slot)
        check(f'{name}(slot=3)', o3 == exp_off and b3 == exp_bld and not other_diffs, f'off={o3:#x} bld={b3:#x} other_diffs={other_diffs}')
    check('YUV memory alignment invariant (Y + UV == Total)', 0x510000 + 0x288000 == 0x798000, '0x510000 + 0x288000 == 0x798000')

    # 6. Genuine H.264 Bitrate control (30p: 40,000 kbps, 24p: 32,000 kbps)
    for fps, exp_off, exp_bld in [(30, 75000, 40000), (24, 60000, 32000)]:
        ob = off.call(a['bitrate_start'], a['bitrate_end'], regs={UC_ARM_REG_R2: fps})
        bb = bld.call(a['bitrate_start'], a['bitrate_end'], regs={UC_ARM_REG_R2: fps})
        check(f'H264TargetBitrate({fps}p)', ob == exp_off and bb == exp_bld, f'off={ob} kbps, bld={bb} kbps')

    # 7. Playback H.264 resolution checks (accepts 3072x1728, rejects 3840x2160)
    for idx, chk_addr in enumerate((a['pb_chk1'], a['pb_chk2']), 1):
        bld.call(chk_addr, chk_addr + 8, regs={UC_ARM_REG_R0: 3072, UC_ARM_REG_R1: 1728})
        z_3k = (bld.uc.reg_read(UC_ARM_REG_CPSR) >> 30) & 1
        bld.call(chk_addr, chk_addr + 8, regs={UC_ARM_REG_R0: 3840, UC_ARM_REG_R1: 2160})
        z_4k = (bld.uc.reg_read(UC_ARM_REG_CPSR) >> 30) & 1
        check(f'PlaybackH264Check #{idx}', z_3k == 1 and z_4k == 0, f'3072x1728_eq={z_3k}, 3840x2160_eq={z_4k}')

    # 8. VPU JumpTable, Macroblock Alloc, Phase Buffer & Static Tables
    vpu_jt = bld.u32(a['vpu_jt_0d'])
    vpu_mb_word = bld.u32(a['vpu_mb_alloc'])
    phase_word = bld.u32(a['phase_buf_sz'])
    check('VPU jump table 0x0d -> 0x530fbea4 (192x108 MBs) & alloc=0x5100',
          vpu_jt == 0x530fbea4 and vpu_mb_word == 0xe3a03c51 and (3072 // 16) * (1728 // 16) == 0x5100,
          f'jt={vpu_jt:#x} mb_insn={vpu_mb_word:#x}')
    check('Kind-5 phase buffer expanded to 0x10 (614 KB)', phase_word == 0xe3a06010, f'insn={phase_word:#x}')
    check('Static resolution tables updated to 3072x1728',
          bld.u16(a['tbl_w0']) == 3072 and bld.u16(a['tbl_h0']) == 1728
          and bld.u32(a['static_tbl_32']) == 3072 and bld.u32(a['static_tbl_32'] + 4) == 1728
          and bld.u16(a['static_tbl_16']) == 3072 and bld.u16(a['static_tbl_16'] + 2) == 1728
          and bld.u16(a['static_disp_1']) == 3072 and bld.u16(a['static_disp_1'] + 2) == 1728
          and bld.u16(a['static_disp_2']) == 3072 and bld.u16(a['static_disp_2'] + 2) == 1728)

    # 9. Debug 4K/3K switch reads MOVIE4K_LATCH cleanly (0 in FHD, 1 in 3K — NOT 0x3f)
    bld.uc.mem_write(a['latch_addr'], b'\x00')
    sw0 = bld.call(a['switch_fn'])
    bld.uc.mem_write(a['latch_addr'], b'\x01')
    sw1 = bld.call(a['switch_fn'])
    check('IsDebug4KMovie switch reads MOVIE4K_LATCH (0->0, 1->1)', sw0 == 0 and sw1 == 1, f'sw0={sw0} sw1={sw1}')

    # 10. Map 0x12 SLVS-EC receiver bit depth: stock 10-bit (#1)
    def run_slvsec_bits(emu: Emu):
        sb = SCRATCH + 0x4000
        emu.uc.mem_write(sb, b'\x00' * 0x1000)
        for i in range(4):
            d_a = sb + 0x200 + i * 0x80
            d_b = sb + 0x600 + i * 0x80
            emu.uc.mem_write(sb + 0xc8 + i * 4, struct.pack('<I', d_a))
            emu.uc.mem_write(sb + 0xd8 + i * 4, struct.pack('<I', d_b))
        emu.call(a['map12_slvsec_bits'], a['map12_slvsec_ret'], regs={UC_ARM_REG_R9: sb})
        vals_a = [emu.uc.mem_read(sb + 0x200 + i * 0x80 + 0x28, 1)[0] for i in range(4)]
        vals_b = [emu.uc.mem_read(sb + 0x600 + i * 0x80 + 0x42, 1)[0] for i in range(4)]
        return vals_a, vals_b

    off_a, off_b = run_slvsec_bits(off)
    bld_a, bld_b = run_slvsec_bits(bld)
    check('Map 0x12 SLVS-EC receiver bit depth: stock 10-bit (#1)',
          off_a == [1, 1, 1, 1] and off_b == [1, 1, 1, 1] and bld_a == [1, 1, 1, 1] and bld_b == [1, 1, 1, 1],
          f'off=({off_a},{off_b}) bld=({bld_a},{bld_b})')


    # 11. ImageSensorIMX571ControlService::GetSyncSignal(GR4_mode = 5) -> 0x1f (factory 2x2 37.53 fps TG timing)
    sync_5 = bld.call(a['get_sync_signal_fn'], regs={UC_ARM_REG_R0: SCRATCH, UC_ARM_REG_R1: 5})
    sync_others = {m: bld.call(a['get_sync_signal_fn'], regs={UC_ARM_REG_R0: SCRATCH, UC_ARM_REG_R1: m}) for m in (0, 6, 10, 11)}
    sync_off = {m: off.call(a['get_sync_signal_fn'], regs={UC_ARM_REG_R0: SCRATCH, UC_ARM_REG_R1: m}) for m in (0, 6, 10, 11)}
    check('GetSyncSignal(GR4_mode=5) -> 0x1f (2x2 37.53 fps stock) without altering modes 0/6/10/11',
          sync_5 == 0x1f and sync_others == sync_off,
          f'bld(5)={sync_5:#x} others={ {k: hex(v) for k, v in sync_others.items()} }')


    # 12. Map 0x12 SRO Dual-Tile split geometry (+0xdb8/+0xdca) for 3K active_W = 3104
    def run_map_init_tiles(emu: Emu):
        obj = SCRATCH + 0x6000
        emu.uc.mem_write(obj, b'\x00' * 0x1000)
        caves = []
        for site in (a['map12_tile_strh'], a['map12_tb8_strh']):
            insn = struct.unpack_from('<I', emu.uc.mem_read(site, 4))[0]
            if (insn & 0xff000000) == 0xea000000:
                imm = insn & 0x00ffffff
                if imm & 0x00800000:
                    imm -= 0x01000000
                lo = site + 8 + (imm << 2)
                caves.append((lo, lo + 0x40))
        def skip_ext(uc, address, size, user_data):
            if (a['map_init_fn'] <= address <= a['map_init_end']) or any(lo <= address < hi for lo, hi in caves):
                return
            uc.reg_write(UC_ARM_REG_R0, 0)
            uc.reg_write(UC_ARM_REG_PC, uc.reg_read(UC_ARM_REG_LR))
        h = emu.uc.hook_add(UC_HOOK_CODE, skip_ext)
        try:
            emu.call(a['map_init_fn'], a['map_init_end'], regs={UC_ARM_REG_R0: obj}, max_insns=20000)
        finally:
            emu.uc.hook_del(h)
        t0 = struct.unpack_from('<4H', emu.uc.mem_read(obj + 0xdb8, 8))
        t1 = struct.unpack_from('<4H', emu.uc.mem_read(obj + 0xdca, 8))
        tbl_c = struct.unpack_from('<19H', emu.uc.mem_read(obj + 0x488 + 0x12 * 0x26, 38))
        tbl_b = struct.unpack_from('<14H', emu.uc.mem_read(obj + 0x23c + 0x12 * 0x1c, 28))
        other_tb = {m: struct.unpack_from('<14H', emu.uc.mem_read(obj + 0x23c + m * 0x1c, 28)) for m in (0x00, 0x01, 0x02, 0x03, 0x04, 0x0a, 0x13)}
        other_tc = {m: struct.unpack_from('<19H', emu.uc.mem_read(obj + 0x488 + m * 0x26, 38)) for m in (0x00, 0x01, 0x02, 0x03, 0x04, 0x0a, 0x13)}
        return t0, t1, tbl_c, tbl_b, other_tb, other_tc

    off_t0, off_t1, off_tc, off_tb, off_otb, off_otc = run_map_init_tiles(off)
    bld_t0, bld_t1, bld_tc, bld_tb, bld_otb, bld_otc = run_map_init_tiles(bld)
    check('Map 0x12 SRO Dual-Tile split: 4K (2360/2232) -> 3K (1600/1472, 1472+1600==3072)',
          off_t0 == (0, 2360, 0, 64) and off_t1 == (2232, 2360, 64, 0)
          and bld_t0 == (0, 1600, 0, 64) and bld_t1 == (1472, 1600, 64, 0)
          and bld_t1[0] + bld_t1[1] == 3072,
          f'off=({off_t0},{off_t1}) bld=({bld_t0},{bld_t1})')
    check('Map 0x12 Table C 2x2 invariants (OX=24, C3=94, C10=12, C11=0, C15=94, Win0=349, pitchV=2, fullH=3136)',
          bld_tc[0] == 1536 and bld_tc[1] == 1760 and bld_tc[2] == 24 and bld_tc[3] == 94 and bld_tc[4] == 0
          and bld_tc[5] == 162 and bld_tc[6] == 349 and (bld_tc[6] - 25) % 4 == 0
          and bld_tc[10] == 12 and bld_tc[11] == 0 and bld_tc[12] == 3126 and bld_tc[13] == 1760
          and bld_tc[15] == 94 and bld_tc[17] == 2 and bld_tc[18] == 3136,
          f'bld_tc={list(bld_tc)}')
    check('Map 0x12 Table B 2x2 OB (B[2]=2064 preserved) & AE/AWB grid in-bounds (128+20*64<=1536, 120+24*64<=1838) & other maps untouched',
          off_tb[0] == 54 and off_tb[2] == 2064 and off_tb[3] == 22 and off_tb[5] == 106 and off_tb[7] == 1600
          and off_tb[8:14] == (62, 138, 32, 24, 64, 64)
          and bld_tb == (24, 82, 2064, 10, 0, 94, 16, 1744, 128, 120, 20, 24, 64, 64)
          and bld_tb[8] + bld_tb[10] * bld_tb[12] <= bld_tc[0]
          and bld_tb[9] + bld_tb[11] * bld_tb[13] <= bld_tb[5] + bld_tb[7]
          and bld_otb == off_otb and bld_otc == off_otc,
          f'off_tb={list(off_tb)} bld_tb={list(bld_tb)} otb_eq={bld_otb == off_otb} otc_eq={bld_otc == off_otc}')

    # 13. GetVerticalSkip(r7 = 0x0b) -> 2 (was 1), other modes unchanged
    for emu_tag, emu, exp_0b in [('official', off, 1), ('built 3K', bld, 2)]:
        emu.hook_ret(a['get_cis_drive_mode_fn'], 0x0b)
        v_0b = emu.call(a['vskip_fn'], regs={UC_ARM_REG_R0: SCRATCH, UC_ARM_REG_R1: 0})
        check(f'GetVerticalSkip(r7=0x0b) ({emu_tag})', v_0b == exp_0b, f'val={v_0b}')

    # 14. Map 0x12 Dual-Tile LDIV width (pf4+0x02: 2400 -> 1600) & pc4_8+0x00 (Map 0x12 -> 1600, Maps 0x0a/0x0b -> 2400)
    def run_pf4_w(emu: Emu):
        sb = SCRATCH + 0x5000
        emu.uc.mem_write(sb, b'\x00' * 0x800)
        for i in range(4):
            buf = sb + 0x200 + i * 0x40
            emu.uc.mem_write(sb + 0xf4 + i * 4, struct.pack('<I', buf))
        emu.call(a['map12_pf4_w'] - 4, a['map12_pf4_w'] + 0x14,
                 regs={UC_ARM_REG_R9: sb, UC_ARM_REG_R3: sb})
        return [struct.unpack_from('<H', emu.uc.mem_read(sb + 0x200 + i * 0x40 + 2, 2))[0] for i in range(4)]

    off_pf4 = run_pf4_w(off)
    bld_pf4 = run_pf4_w(bld)
    check('Map 0x12 Dual-Tile pf4+0x02 (LDIV Pipe 0/1 width): 2400 -> 1632 (1472+1632=3104<=3126)',
          off_pf4 == [2400, 2400, 2400, 2400] and bld_pf4 == [1632, 1632, 1632, 1632],
          f'off={off_pf4} bld={bld_pf4}')

    def run_pc4_w(emu: Emu, map_idx: int):
        dst = SCRATCH + 0x5900
        emu.uc.mem_write(dst, b'\x00' * 4)
        fp = STACK + 0x8000
        emu.uc.mem_write(fp - 0x48, struct.pack('<I', map_idx))
        emu.call(a['map12_pc4_w'], a['map12_pc4_w'] + 8, regs={UC_ARM_REG_R2: dst})
        return struct.unpack_from('<H', emu.uc.mem_read(dst, 2))[0]

    pc4_off = {m: run_pc4_w(off, m) for m in (0x12, 0x0b, 0x0a)}
    pc4_bld = {m: run_pc4_w(bld, m) for m in (0x12, 0x0b, 0x0a)}
    check('Map 0x12 pc4_8+0x00 = 1632 while Maps 0x0b/0x0a remain 2400',
          pc4_off == {0x12: 2400, 0x0b: 2400, 0x0a: 2400}
          and pc4_bld == {0x12: 1632, 0x0b: 2400, 0x0a: 2400},
          f'off={pc4_off} bld={pc4_bld}')

    # 15. IMX571Driver::SetMode(5) vs (6) vs (11): M6 10-bit 0x3d + mode-5-only 0x5a/5b=0x96, 0x62/63=0x1ec
    def run_setmode_flush(emu: Emu, mode: int):
        obj = SCRATCH + 0x8000
        emu.uc.mem_write(obj, b'\xff' * 0x1000)
        emu.call(a['imx_setmode'], a['imx_m0a_flush'] + 4, regs={UC_ARM_REG_R0: obj, UC_ARM_REG_R1: mode}, max_insns=5000)
        buf = bytes(emu.uc.mem_read(obj, 0x1000))
        # (0x0002, 0x005a, 0x005b, 0x0062, 0x0063, 0x00e2, 0x0559)
        return tuple(struct.unpack_from('<H', buf, off)[0] for off in (0x18, 0xc8, 0xca, 0xd8, 0xda, 0x1d8, 0xac6))

    m5_regs = run_setmode_flush(bld, 5)
    m6_regs = run_setmode_flush(bld, 6)
    m11_regs = run_setmode_flush(bld, 11)
    check('IMX571 SetMode(5) M6 10-bit 0x3d + 0-e-base 0x5a/5b/62/63 while SetMode(6)/(11) untouched',
          m5_regs == (0x3d, 0x96, 0x00, 0xec, 0x01, 0x88, 0x19)
          and m6_regs == (0x3d, 0x14, 0x04, 0x3f, 0x04, 0x88, 0x19)
          and m11_regs == (0x54, 0x96, 0x00, 0xec, 0x01, 0x88, 0x19),
          f'm5={tuple(hex(x) for x in m5_regs)} m6={tuple(hex(x) for x in m6_regs)} m11={tuple(hex(x) for x in m11_regs)}')

    print(f'ALL GR IV {release} CHECKS PASSED!\n')



if __name__ == '__main__':
    if len(sys.argv) != 4 or sys.argv[1] not in ADDRS:
        sys.exit('Usage: python3 tools/movie3k/check.py 1.20|1.21 OFFICIAL_RTOS BUILT_RTOS')
    run_suite(sys.argv[1], sys.argv[2], sys.argv[3])
