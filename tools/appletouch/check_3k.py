# SPDX-License-Identifier: GPL-2.0-only
"""The iOS Style theme's movie page with 3K movies in the build, in an emulator: what the left column shows, what the quick grid's quality
says and what choosing one does to the camera's setting, the frame rate and the live view.

  python tools/appletouch/check_3k.py RTOS.bin      RTOS.bin: the decoded RTOS section of a build with the iOS Style theme, 3K and 4K

aptouch.c is compiled with -DMOVIE_3K and a few entries of its own and runs with the build's drawing data and its real Resolution list
setter; the camera's other functions are stand-ins. Needs ziglang (gen.py), unicorn."""
import os, struct, subprocess, sys, tempfile
from pathlib import Path
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE
from unicorn.arm_const import UC_ARM_REG_LR, UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R3, UC_ARM_REG_SP, UC_ARM_REG_PC
sys.path.insert(0, str(Path(__file__).resolve().parent))
import gen

BASE, CODE, RAM, STUB, STOP = 0x53000000, 0x60000000, 0x41000000, 0x61000000, 0x61f00000
SETTINGS = RAM + 0x1000
ENTRIES = '''
#include "%s"
__attribute__((section(".text.entry"), used)) void entries(void) { }
__attribute__((used)) u32 t_item(const struct ctx *c) { return movie_item(c, V_RES); }
__attribute__((used)) u32 t_quality(const struct ctx *c) { return quality_of(c->settings(c->app())); }
__attribute__((used)) void t_draw(const struct ctx *c, u8 *s) { draw_movie_item(c, (const struct r2 *)c->r2, s, V_RES, 200); }
__attribute__((used)) u32 t_offer(const struct ctx *c, u8 *pos) { return strip_offer(c, (const struct r2 *)c->r2, 2, c->settings(c->app()), pos); }
__attribute__((used)) void t_set(const struct ctx *c, u32 v)
{
    u8 pos[STRIP_MAX], *s = c->settings(c->app());
    const struct r2 *d = (const struct r2 *)c->r2;
    u32 n = strip_offer(c, d, 2, s, pos), k;
    for (k = 0; k < n; k++) if (strip_of(d, 2)->it[pos[k]].value == v) { strip_set(c, d, 2, s, pos, n, (s32)k); return; }
}
'''


def compile_test():
    with tempfile.TemporaryDirectory() as t:
        t = Path(t); (t / 't.c').write_text(ENTRIES % (gen.HERE / 'aptouch.c'))
        flags = [f for f in gen.FLAGS if f not in ('-Werror', '-Wall', '-Wextra')]
        gen.run(gen.Z + ['cc'] + flags + ['-DMOVIE_3K', '-c', t / 't.c', '-o', t / 't.o'])
        gen.run(gen.Z + ['ld.lld', f'-Ttext=0x{CODE:x}', '--entry=entries', '-o', t / 't.elf', t / 't.o'])
        gen.run(gen.Z + ['objcopy', '-O', 'binary', '-j', '.text', t / 't.elf', t / 't.bin'])
        return (t / 't.bin').read_bytes(), gen.elf32((t / 't.elf').read_bytes())[1]


def main():
    rtos = Path(sys.argv[1]).read_bytes()
    os.environ.setdefault('ZIG_GLOBAL_CACHE_DIR', os.path.join(tempfile.gettempdir(), 'zigg')); os.environ.setdefault('ZIG_LOCAL_CACHE_DIR', os.path.join(tempfile.gettempdir(), 'zigl'))
    code, syms = compile_test()
    at = [i for i in range(0, len(rtos) - 500, 16) if rtos[i:i + 4] == b'ATP1']
    at = [i for i in at if rtos[(q := struct.unpack_from('<I', rtos, i + 66 * 4)[0] - BASE):q + 4] == b'AR2D'] if at else []
    assert len(at) == 1, 'no iOS Style touch module in this build'
    ctx = list(struct.unpack_from('<125I', rtos, at[0]))
    r2 = ctx[66] - BASE
    magic, size = struct.unpack_from('<II', rtos, r2)
    real_set, latch = ctx[115], ctx[100]
    mu = Uc(UC_ARCH_ARM, UC_MODE_ARM)
    mu.mem_map(BASE, 0x3000000); mu.mem_write(BASE, rtos)      # the image and the camera's RAM up to 0x56000000
    for a, n in ((CODE, 0x100000), (RAM, 0x100000), (STUB, 0x1000000)): mu.mem_map(a, n)
    mu.mem_write(CODE, code)
    mu.mem_write(STUB, struct.pack('<I', 0xe12fff1e) * 0x400)
    log, movie = [], [1]
    # stand-ins, by the word of struct ctx: a value, or a function of (r0, r1)
    obj = lambda n: RAM + 0x8000 + n * 0x1000
    shooting = obj(1)
    zero = lambda *_: 0
    fps = lambda s, v: (log.append(('fps', v)), mu.mem_write(REAL + 0x772, bytes([v])), 0)[2]
    stand = {5: lambda *_: obj(0), 6: lambda *_: REAL, 7: lambda *_: shooting, 8: lambda *_: obj(2), 9: lambda *_: obj(3), 10: lambda *_: obj(4), 11: lambda *_: movie[0],
             12: lambda *_: 1, 22: lambda *_: 1, 26: zero, 29: lambda *_: obj(5), 30: zero, 31: lambda *_: 1, 24: zero, 67: lambda s, x: (log.append(('image', mu.reg_read(UC_ARM_REG_R3))), 1)[1],
             119: lambda *_: (log.append('stop'), 0)[1], 120: lambda *_: (log.append('start'), 0)[1], 118: fps}
    for i in list(range(15, 22)) + [23, 25]: stand[i] = zero
    # the settings object as the camera has it, where the Resolution setter's byte (movie4k.ts MOVIE_BYTE) is
    word = lambda a: struct.unpack_from('<I', rtos, a - BASE)[0]
    movw = lambda w: (w >> 4 & 0xf000) | (w & 0xfff)
    byte = next(movw(word(a)) | movw(word(a + 4)) << 16 for a in range(real_set, real_set + 0x40, 4)
                if word(a) >> 20 == 0xe30 and word(a) >> 12 & 15 == 3 and word(a + 4) >> 20 == 0xe34 and word(a + 4) >> 12 & 15 == 3)
    REAL = byte - 0x775
    table = list(ctx)
    table[1], table[2], table[32], table[33] = RAM, 0, 0, 0
    for i, f in stand.items(): table[i] = STUB + 4 * i
    c = RAM + 0x2000
    mu.mem_write(c, struct.pack('<125I', *table))
    mu.mem_write(RAM + 14 * 4, struct.pack('<I', obj(6)))

    def hook(_, a, __, ___):
        i = a - STUB >> 2
        if i in stand: mu.reg_write(UC_ARM_REG_R0, stand[i](mu.reg_read(UC_ARM_REG_R0), mu.reg_read(UC_ARM_REG_R1)) & 0xffffffff)
    mu.hook_add(UC_HOOK_CODE, hook, begin=STUB, end=STUB + 0x1000)

    def call(name, *args):
        for r, v in zip((UC_ARM_REG_R0, UC_ARM_REG_R1), (c, *args)): mu.reg_write(r, v)
        mu.reg_write(UC_ARM_REG_SP, RAM + 0xff000); mu.reg_write(UC_ARM_REG_LR, STOP)
        mu.emu_start(syms[name][0], STOP, count=200000)
        assert mu.reg_read(UC_ARM_REG_PC) == STOP, name
        return mu.reg_read(UC_ARM_REG_R0)

    def state(bits, rate, lat):
        mu.mem_write(byte, bytes([bits])); mu.mem_write(REAL + 0x772, bytes([rate])); mu.mem_write(latch, bytes([lat]))
        mu.mem_write(shooting + 8, bytes([2, 0, 0])); log.clear()
    images = {n: struct.unpack_from('<I', rtos, r2 + o)[0] for n, o in RES.items()}
    assert len(set(images.values())) == 3 and all(images.values())
    checks = 0
    LATCH = {'FHD': (0,), '3K': (0x41,), '4K': (1, 0x3f)}
    BIT = {'FHD': 0, '3K': 4, '4K': 2}
    KEY = {'FHD': 0, '3K': 8, '4K': 4}
    for res in BIT:
        for lat in LATCH[res]:
            for rate in (0, 1, 2):
                for other in (0, 1):                # Movie SR's bit
                    state(BIT[res] | other, rate, lat)
                    want = res if rate else 'FHD'
                    assert call('t_quality') == (rate | KEY[want]), ('quality', res, rate)
                    assert call('t_item') == 1 + rate + {'FHD': 0, '3K': 0x20, '4K': 0x10}[want], ('column', res, rate)
                    call('t_draw', 0)
                    drawn = [x[1] for x in log if x[0] == 'image']
                    assert drawn[0] == images[want] and len(drawn) == 2, ('image', res, rate, drawn)
                    checks += 3
    state(6, 1, 0x41); assert call('t_quality') == 9; checks += 1      # both bits: 3K, as movie4k.ts
    n = call('t_offer', RAM + 0x3000); assert n == 7, n; checks += 1
    # every change: the camera's bits, the frame rate before 4K / 3K and after FHD, the live view's restart when the resolution changes
    for a in BIT:
        for ra in (0, 1, 2):
            if ra == 0 and a != 'FHD': continue
            for b in BIT:
                for rb in (0, 1, 2):
                    if rb == 0 and b != 'FHD': continue
                    state(BIT[a] | 1, ra, LATCH[a][-1])
                    call('t_set', rb | KEY[b])
                    bits, rate = mu.mem_read(byte, 1)[0], mu.mem_read(REAL + 0x772, 1)[0]
                    assert bits == (BIT[b] | 1) and rate == rb, (a, ra, b, rb, bits, rate)
                    assert [x for x in log if x in ('stop', 'start')] == (['stop', 'start'] if a != b else []), (a, ra, b, rb, log)
                    assert [x for x in log if x[0] == 'fps'] == ([('fps', rb)] if ra != rb else []), (a, ra, b, rb, log)
                    checks += 3
    print(f'{checks} checks passed (Resolution setter 0x{real_set:x}, setting 0x{byte:x})')


# struct r2: the images' id words (FHD and 4K: res[], 3K at the end)
RES = {'FHD': 1540, '4K': 1564, '3K': 6380}

if __name__ == '__main__':
    main()
