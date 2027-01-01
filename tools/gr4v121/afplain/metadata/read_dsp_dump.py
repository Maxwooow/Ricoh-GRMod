#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Extract and offline-replay GRDSPDMP (MakerNote tag 0xc7a4) from GR IV v1.21 CEVA-XM4 DSP photos.

Supports:
  - v2 compact format (5,884 B, fits inside JPEG 0x7800 MakerNote):
      32 B header + 56x38x2 B uint8 clamped softmax_other(Ch1, Ch2) + 28x19x3 B RGB888 preview
  - v1 legacy format (19,184 B):
      32 B header + 56x38x3 B RGB888 + 56x38x3x2 B int16 logits

Usage:
  python3 tools/gr4v121/afplain/metadata/read_dsp_dump.py PHOTO.JPG [--out-bin dump.bin]
  python3 tools/gr4v121/afplain/metadata/read_dsp_dump.py dump.bin --ch1-peak 135 --ch1-other 170 --ch2-other 75
"""
import argparse
import json
import struct
from pathlib import Path

MAGIC = b'GRDSPDMP'
W, H = 56, 38
LB_ROW_MIN = 9
LB_ROW_MAX = 46

V2_HM_BYTES = W * H * 2
V2_RGB_BYTES = (W // 2) * (H // 2) * 3
V2_DUMP_BYTES = 32 + V2_HM_BYTES + V2_RGB_BYTES  # 5,884 B

V1_RGB_BYTES = W * H * 3
V1_HM_BYTES = W * H * 3 * 2
V1_DUMP_BYTES = 32 + V1_RGB_BYTES + V1_HM_BYTES  # 19,184 B

EXP_LUT = (255, 199, 155, 121, 94, 73, 57, 44, 35, 27, 21, 16, 13, 10, 8, 6)


def extract_dump(data: bytes) -> bytes:
    idx = data.find(MAGIC)
    if idx < 0 or idx + 12 > len(data):
        raise ValueError(f'GRDSPDMP not found in input ({len(data)} B)')
    ver = struct.unpack_from('<H', data, idx + 8)[0]
    need = V2_DUMP_BYTES if ver == 2 else V1_DUMP_BYTES
    if idx + need > len(data):
        raise ValueError(f'GRDSPDMP v{ver} truncated (need {need} B from offset {idx}, total {len(data)} B)')
    return data[idx : idx + need]


def softmax_other(vt: int, va: int, vb: int) -> int:
    da, db = vt - va, vt - vb
    if da < 0 or db < 0:
        return 512
    ea = 0 if da >= 16 else EXP_LUT[da]
    eb = 0 if db >= 16 else EXP_LUT[db]
    return ea + eb


def parse_dump(blob: bytes) -> dict:
    if len(blob) < 32 or blob[:8] != MAGIC:
        raise ValueError('invalid GRDSPDMP blob')
    ver = struct.unpack_from('<H', blob, 8)[0]
    if ver == 2:
        if len(blob) < V2_DUMP_BYTES:
            raise ValueError(f'GRDSPDMP v2 too short ({len(blob)} < {V2_DUMP_BYTES})')
        ver, orient_word, runs, cycles, err, tier, b1, b2, local_cnt, luma_var = struct.unpack_from('<HHIIHHHHHH', blob, 8)
        orient = orient_word & 0xff
        orient_diag = (orient_word >> 8) & 0xff
        hm_raw = blob[32 : 32 + V2_HM_BYTES]
        rgb = blob[32 + V2_HM_BYTES : V2_DUMP_BYTES]
        o1_map = [512 if hm_raw[i * 2] >= 255 else hm_raw[i * 2] for i in range(W * H)]
        o2_map = [512 if hm_raw[i * 2 + 1] >= 255 else hm_raw[i * 2 + 1] for i in range(W * H)]
        return {
            'version': ver, 'orient': orient, 'orient_diag': orient_diag, 'runs': runs, 'cycles': cycles,
            'last_err': err, 'last_tier': tier,
            'best1_other_raw': b1, 'best2_other_raw': b2,
            'last_local_cnt': local_cnt, 'luma_var': luma_var,
            'rgb_size': [W // 2, H // 2], 'rgb': rgb, 'o1': o1_map, 'o2': o2_map,
        }
    if len(blob) < V1_DUMP_BYTES:
        raise ValueError(f'GRDSPDMP v{ver} too short ({len(blob)} < {V1_DUMP_BYTES})')
    ver, orient, runs, cycles, err, tier, other, local_cnt, luma_var = struct.unpack_from('<HHIIHHHHI', blob, 8)
    rgb = blob[32 : 32 + V1_RGB_BYTES]
    hm = struct.unpack_from(f'<{W * H * 3}h', blob, 32 + V1_RGB_BYTES)
    o1_map = [softmax_other(hm[i * 3 + 1], hm[i * 3], hm[i * 3 + 2]) for i in range(W * H)]
    o2_map = [softmax_other(hm[i * 3 + 2], hm[i * 3], hm[i * 3 + 1]) for i in range(W * H)]
    return {
        'version': ver, 'orient': orient, 'runs': runs, 'cycles': cycles,
        'last_err': err, 'last_tier': tier, 'last_other': other,
        'last_local_cnt': local_cnt, 'luma_var': luma_var,
        'rgb_size': [W, H], 'rgb': rgb, 'o1': o1_map, 'o2': o2_map,
    }


def replay_k3_scan(o1_map: list[int], o2_map: list[int], ch1_peak: int = 65, ch1_other: int = 115,
                   ch2_other: int = 45, ch1_min: int = 6, ch2_min: int = 14,
                   rad_ch1: int = 4, rad_ch2: int = 8) -> dict:
    """Bit-exact Python mirror of scan_heatmap_k3() in dsp_subject_net.c for instant offline tuning."""
    best1_other, best2_other = 512, 512
    best1_sr, best1_sc = 28, 28
    best2_sr, best2_sc = 28, 28

    for ar in range(H):
        sr = LB_ROW_MIN + ar
        for sc in range(W):
            p = ar * W + sc
            o1 = o1_map[p]
            if o1 <= ch1_peak and o1 < best1_other:
                best1_other, best1_sr, best1_sc = o1, sr, sc
            o2 = o2_map[p]
            if o2 <= ch2_other and o2 < best2_other:
                best2_other, best2_sr, best2_sc = o2, sr, sc

    for tier in (1, 2):
        if tier == 1 and best1_other > ch1_peak:
            continue
        if tier == 2 and best2_other > ch2_other:
            continue
        cr = best1_sr if tier == 1 else best2_sr
        cc = best1_sc if tier == 1 else best2_sc
        rad = rad_ch1 if tier == 1 else rad_ch2
        omax = ch1_other if tier == 1 else ch2_other
        min_cnt = ch1_min if tier == 1 else ch2_min
        omap = o1_map if tier == 1 else o2_map

        cnt = sum_w = sum_r = sum_c = 0
        min_r, max_r, min_c, max_c = 55, 0, 55, 0
        for _ in range(2):
            r0, r1 = max(LB_ROW_MIN, cr - rad), min(LB_ROW_MAX, cr + rad)
            c0, c1 = max(0, cc - rad), min(55, cc + rad)
            cnt = sum_w = sum_r = sum_c = 0
            min_r, max_r, min_c, max_c = 55, 0, 55, 0
            for r in range(r0, r1 + 1):
                ar = r - LB_ROW_MIN
                for c in range(c0, c1 + 1):
                    oth = omap[ar * W + c]
                    if oth <= omax:
                        w = 256 - oth
                        cnt += 1
                        sum_w += w
                        sum_r += w * r
                        sum_c += w * c
                        min_r, max_r = min(min_r, r), max(max_r, r)
                        min_c, max_c = min(min_c, c), max(max_c, c)
            if cnt < min_cnt or not sum_w:
                break
            cr = (sum_r + (sum_w >> 1)) // sum_w
            cc = (sum_c + (sum_w >> 1)) // sum_w

        if cnt >= min_cnt and sum_w > 0:
            cx_q8 = ((sum_c << 8) + (sum_w >> 1)) // sum_w
            cx_q16 = min(65535, ((cx_q8 << 8) + 28) // 56)
            sr_num = max(0, sum_r - sum_w * LB_ROW_MIN)
            cy_q8 = ((sr_num << 8) + (sum_w >> 1)) // sum_w
            cy_q16 = min(65535, ((cy_q8 << 8) + (H >> 1)) // H)
            hw = max(2800, min(4600, ((max_c - min_c + 1) * 32768) // 56))
            hh = max(3800, min(6200, ((max_r - min_r + 1) * 32768) // H))
            x0, y0 = max(0, cx_q16 - hw), max(0, cy_q16 - hh)
            x1, y1 = min(65536, cx_q16 + hw), min(65536, cy_q16 + hh)
            pk_other = best1_other if tier == 1 else best2_other
            return {
                'detected': True, 'tier': tier, 'pk_other': pk_other, 'local_cnt': cnt,
                'cx_norm': round(cx_q16 / 65536.0, 4), 'cy_norm': round(cy_q16 / 65536.0, 4),
                'box_q16': [x0, y0, x1, y1], 'score': (256 - pk_other) << 5,
            }
    return {'detected': False, 'best1_other': best1_other, 'best2_other': best2_other}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('input', type=Path, help='JPEG, DNG, or raw GRDSPDMP .bin file')
    ap.add_argument('--out-bin', type=Path, help='Save extracted GRDSPDMP blob')
    ap.add_argument('--ch1-peak', type=int, default=135)
    ap.add_argument('--ch1-other', type=int, default=170)
    ap.add_argument('--ch2-other', type=int, default=75)
    ap.add_argument('--ch1-min', type=int, default=3)
    ap.add_argument('--ch2-min', type=int, default=8)
    ap.add_argument('--rad-ch1', type=int, default=6)
    ap.add_argument('--rad-ch2', type=int, default=8)
    args = ap.parse_args()

    blob = extract_dump(args.input.read_bytes())
    if args.out_bin:
        args.out_bin.parent.mkdir(parents=True, exist_ok=True)
        args.out_bin.write_bytes(blob)

    d = parse_dump(blob)
    replay = replay_k3_scan(
        d['o1'], d['o2'], ch1_peak=args.ch1_peak, ch1_other=args.ch1_other, ch2_other=args.ch2_other,
        ch1_min=args.ch1_min, ch2_min=args.ch2_min, rad_ch1=args.rad_ch1, rad_ch2=args.rad_ch2,
    )
    summary = {k: v for k, v in d.items() if k not in ('rgb', 'o1', 'o2')}
    summary['replay'] = replay
    print(json.dumps(summary, indent=2))


if __name__ == '__main__':
    main()
