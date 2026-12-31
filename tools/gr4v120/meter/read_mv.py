# SPDX-License-Identifier: GPL-2.0-only
"""Read the meter view's state files (C:\\MVbbbbnn.BIN, written at each release of a half-press; struct state in meterview.c).

    read_mv.py FILE.BIN ...     per file: the keys' state, the counters of every step, what was measured and what was shown"""
import struct, sys

ZONES = [14, 33, 67, 0, 15, 35, 77, 0]    # by `density`: bits 0..1 the density, bit 2 squares (version 3)
BYTES = ['half', 'full', 'frozen', 'show', 'density', 'crop', 'map_density', 'map_crop', 'dump', 'jump', 'have', 'drawn', 'blocked', 'burn', 'burn_density', 'fast_half']   # the last four from version 5
COUNTS = ['pending', 'pending_frames', 'changes', 'frames', 'computes', 'bad', 'jumps', 'posts', 'callbacks', 'invalidated', 'renders', 'draws', 'skipped', 'written', 'failed', 'keys', 'dumps', 'elsewhere', 'erased']
INPUTS = ['columns', 'rows', 'gain', 'base', 'time_us', 'lv_av_bits', 'tv_bits', 'av_bits', 'sv_bits', 'gain_9c', 'av_1488_bits']


def parse(d):
    magic, version, size, boot = struct.unpack_from('<4I', d, 0)
    if magic != 0x564d5247 or (version, size) not in ((1, 2340), (2, 2364), (3, 2368), (4, 2372), (5, 2472), (6, 2472), (7, 2472)) or len(d) < size: raise ValueError('not a meter view state of version 1 to 6')
    r = dict(boot=boot, version=version)
    counts, inputs = (COUNTS[:17], INPUTS[:9]) if version == 1 else (COUNTS, INPUTS)
    nb = 16 if version >= 5 else 12; first = 16 + nb
    o = first + 4 * len(counts)
    r.update(dict.fromkeys(COUNTS + INPUTS, 0)); r.update(ctrl=0, seen=0, style=0, settings=None, burn_style=0, burn_frame=0, burns=0, blocks=0, burn_shown=None)
    r.update(dict.fromkeys(BYTES, 0)); r.update(zip(BYTES, d[16:16 + nb])); r.update(zip(counts, struct.unpack_from(f'<{len(counts)}I', d, first))); r.update(zip(inputs, struct.unpack_from(f'<{len(inputs)}I', d, o)))
    o += 4 * len(inputs)
    r['exposure'], r['mean'] = struct.unpack_from('<2i', d, o)
    r['surface'] = struct.unpack_from('<4I', d, o + 8); r['root'], r['map'] = struct.unpack_from('<2I', d, o + 24)
    o += 32
    if version >= 2: r['ctrl'], r['seen'] = struct.unpack_from('<2I', d, o); o += 8
    if version >= 3: r['style'], = struct.unpack_from('<I', d, o); o += 4     # the two setting bytes the values were drawn with
    if version >= 4: r['settings'], = struct.unpack_from('<I', d, o); o += 4  # and as they were at the last frame
    if version >= 5:      # the picture to draw into (settings, frame number), pictures drawn into, full presses kept from the camera; what the screen showed then
        r['burn_style'], r['burn_frame'], r['burns'], r['blocks'] = struct.unpack_from('<4I', d, o); r['burn_shown'] = struct.unpack_from('<80b', d, o + 16); o += 96
    for k, name in enumerate(('scene', 'older', 'fresh', 'falloff')): r[name] = struct.unpack_from('<80h', d, o + 160 * k)
    o += 640
    r['shown'] = struct.unpack_from('<80b', d, o); r['next'] = struct.unpack_from('<80b', d, o + 80)
    r['sum'] = struct.unpack_from('<80I', d, o + 160); r['count'] = struct.unpack_from('<80H', d, o + 480)
    f = lambda bits: struct.unpack('<f', struct.pack('<I', bits))[0]
    r['tv'], r['av'], r['sv'], r['lv_av'], r['av_1488'] = (f(r[k]) for k in ('tv_bits', 'av_bits', 'sv_bits', 'lv_av_bits', 'av_1488_bits'))
    return r


def main(argv):
    for path in argv:
        r = parse(open(path, 'rb').read()); n = ZONES[r['density'] & 7]
        print(f"{path}: boot {r['boot']:08x}  layout {r['density']} ({n} zones)  crop {r['crop']}  keys: half {r['half']} full {r['full']} frozen {r['frozen']} shown {r['show']}")
        print('  ' + '  '.join(f"{k} {r[k]}" for k in COUNTS))
        print(f"  blocks {r['columns']} x {r['rows']}  live view: gain {r['gain']} / {r['base']}, {r['time_us']} us, Av {r['lv_av']:.2f}  set: Tv {r['tv']:.3f} Av {r['av']:.3f} Sv {r['sv']:.3f} -> {r['exposure'] / 256:.3f}  frame mean {r['mean'] / 256:.3f}")
        print(f"  surface: format {r['surface'][0]}, {r['surface'][1]} x {r['surface'][2]}, buffer {r['surface'][3]:#x}  root {r['root']:#x}  controller of the values {r['ctrl']:#x}, at the last render {r['seen']:#x}  (version 1's fields: gain {r['gain_9c']}, Av {r['av_1488']:.2f})")
        ev = lambda v: '   .' if v == -32768 else f"{(v - r['exposure'] - 2214) / 256:+.1f}"
        print('  zones, EV against the exposure set (last frame): ' + ' '.join(ev(v) for v in r['scene'][:n]))
        print('  shown, thirds: ' + ' '.join(f'{v:+d}' for v in r['shown'][:n]))
        # version 6: `frozen`, `blocked`, `fast_half` and `blocks` are no longer used (a full press only notes the imprint)
        # version 7: the word that was `blocks` is the matte's ARGB the zones on the screen were last drawn over (0: none)
        if r['version'] >= 7: print(f"  drawn over a matte of {r['blocks']:#010x}  pictures drawn into {r['burns']} (one waiting: {r['burn']})")
        elif r['version'] >= 5: print(f"  full presses kept from the camera {r['blocks']} (now kept: {r['blocked']})  pictures drawn into {r['burns']} (one waiting: {r['burn']})")


if __name__ == '__main__':
    main(sys.argv[1:])
