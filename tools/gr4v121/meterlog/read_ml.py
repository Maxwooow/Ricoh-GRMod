# SPDX-License-Identifier: GPL-2.0-only
"""Read the meter log's records (MLbbbnnn.BIN, meterlog.c) and print what is known of them.

usage: read_ml.py FILE.BIN ...        one line per record, and per record FILE.pgm (the blocks' green means as a picture)
       read_ml.py --csv OUT.csv FILE.BIN ...    the same numbers as a table
       --events: each record's last events too (keys, switch messages, the focus request state, pauses of the frame hook)"""
import struct, sys

MAGIC = 0x4c4d5247
NAMES = ['record', 'set', 'lvx', 'object', 'object_tail', 'result', 'result_tail', 'snapshot', 'settings', 'focus', 'blocks', 'events', 'commands']
KINDS = {2: 'af-off', 3: 'af-on', 4: 'after-pause', 5: 'before-pause', 9: 'start'}
WHAT = {1: 'on', 2: 'off', 3: 'gap', 4: 'focus8', 5: 'focus16', 6: 'key', 7: 'message'}


def parse(d):
    h = struct.unpack_from('<32I', d, 0)
    if h[0] != MAGIC: raise ValueError('not a meter log record')
    if h[1] != 3 or h[2] != 128: raise ValueError(f'version {h[1]}, head of {h[2]} bytes: not known to this reader')
    r = dict(zip(('seq', 'kind', 'tick', 'af_us', 'frame_us', 'frames', 'columns', 'rows', 'written', 'failed', 'write_us', 'half'), h[4:16]))
    r['sizes'] = list(h[16:29])
    r['af'], r['flags'], r['copy_us'] = h[29:32]
    if h[3] != 128 + sum(r['sizes']) or len(d) < h[3]: raise ValueError(f'{len(d)} bytes, the head says {h[3]}')
    o = 128
    for name, n in zip(NAMES, r['sizes']):
        r[name] = d[o:o + n]; o += n
    return r


def events(r):
    """The last events, oldest first: (the timer's count, what, a, b)."""
    e = r['events']
    if not e: return []
    total, ring = struct.unpack_from('<2I', e, 0)
    rows = [struct.unpack_from('<4I', e, 16 + 16 * k) for k in range(ring)]
    n = min(total, ring)
    return [rows[(total - n + k) % ring] for k in range(n)]


def commands(r):
    """The AE interface's commands: how many in all, the table (command, count, first and last timer's count), the last ones logged
    (the timer's count, the command, the message's second word, which one of this command), oldest first."""
    e = r['commands']
    if not e: return dict(total=0, table=[], last=[])
    total, ring, kinds, logged = struct.unpack_from('<4I', e, 0)
    n_table = (len(e) - 16 - 16 * ring) // 16
    table = [struct.unpack_from('<4I', e, 16 + 16 * k) for k in range(kinds)]
    rows = [struct.unpack_from('<4I', e, 16 + 16 * n_table + 16 * k) for k in range(ring)]
    n = min(logged, ring)
    return dict(total=total, table=table, last=[rows[(logged - n + k) % ring] for k in range(n)])


f32 = lambda b, o: struct.unpack_from('<f', b, o)[0]
u32 = lambda b, o: struct.unpack_from('<I', b, o)[0]


def known(r):
    """The fields flash TTL's module already reads (tools/gr4v121/flash/ttl/flttl.c)."""
    k = {}
    if r['record']:
        k['tv'], k['av'], k['sv'] = (f32(r['record'], o) for o in (0xd0, 0xd4, 0xd8))
        k['ev'] = f32(r['record'], 0x140)
        k['distance_mm'] = u32(r['record'], 0x584)
    if r['lvx']: k['lv_gain'], k['lv_time_us'] = u32(r['lvx'], 0x9c), u32(r['lvx'], 0xa0)
    if r['set']: k['base_gain'] = u32(r['set'], 0x94)
    if r['object_tail']: k['lv_av'] = f32(r['object_tail'], 0x28)
    if r['result_tail']: k['blacks'] = struct.unpack_from('<4H', r['result_tail'], 0x10)
    return k


def blocks(r):
    """Per block: (luminance word, pixel count, red sum, green sum, blue sum), rows of columns."""
    c, n = r['columns'], r['rows']
    if not r['blocks']: return []
    w = struct.unpack_from(f'<{n * 5 * c}I', r['blocks'], 0)
    out = []
    for row in range(n):
        base = row * 5 * c
        out.append([(w[base + col],) + tuple(w[base + c + 4 * col:base + c + 4 * col + 4]) for col in range(c)])
    return out


def green_means(r):
    """Green mean less black per block (floats), rows of columns."""
    k = known(r); black = (k['blacks'][1] + k['blacks'][2]) / 2 if 'blacks' in k else 0
    return [[max(0.0, b[3] / b[1] - black) if b[1] else 0.0 for b in row] for row in blocks(r)]


def main(argv):
    csv = None
    if argv[:1] == ['--csv']: csv, argv = argv[1], argv[2:]
    argv = [a for a in argv if a != '--events']
    rows = []
    for path in argv:
        r = parse(open(path, 'rb').read()); k = known(r); g = green_means(r)
        flat = sorted(v for row in g for v in row)
        mean = sum(flat) / len(flat) if flat else 0
        line = dict(file=path, seq=r['seq'], kind=KINDS.get(r['kind'], r['kind']), frames=r['frames'], tick=r['tick'], af_ms=r['af_us'] // 1000, frame_ms=round(r['frame_us'] / 1000, 1), write_ms=r['write_us'] // 1000, copy_us=r['copy_us'],
                    half=r['half'], af=hex(r['af']), flags=r['flags'],
                    grid=f"{r['columns']}x{r['rows']}", green_mean=round(mean, 1), green_median=round(flat[len(flat) // 2], 1) if flat else 0, green_max=round(flat[-1], 1) if flat else 0,
                    **{a: (round(b, 3) if isinstance(b, float) else b) for a, b in k.items() if a != 'blacks'}, blacks=' '.join(map(str, k.get('blacks', ()))), failed=r['failed'])
        rows.append(line)
        print(' '.join(f'{a}={b}' for a, b in line.items()))
        if '--events' in sys.argv:
            for t, what, a, b in events(r): print(f'    {t:#010x} {WHAT.get(what, what)} {a:#010x} {b:#010x}')
            cm = commands(r)
            print(f"    AE commands: {cm['total']}")
            for code, count, first, last in cm['table']: print(f'      {code:#010x} x{count}  {first:#010x}..{last:#010x}')
            for t, code, arg, nth in cm['last']: print(f'    {t:#010x} command {code:#010x} {arg:#010x} #{nth}')
        if g:
            top = max(flat[-1], 1.0)
            with open(path + '.pgm', 'wb') as f:
                f.write(b'P5 %d %d 255\n' % (r['columns'], r['rows']))
                f.write(bytes(min(255, int(255 * (v / top) ** 0.4545)) for row in g for v in row))
    if csv and rows:
        keys = list(rows[0])
        with open(csv, 'w') as f:
            f.write(','.join(keys) + '\n')
            for line in rows: f.write(','.join(str(line.get(a, '')) for a in keys) + '\n')


if __name__ == '__main__':
    main(sys.argv[1:])
