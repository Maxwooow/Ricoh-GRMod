# SPDX-License-Identifier: GPL-2.0-only
"""Compile flttl.c for the camera (ARMv7-A, ARM mode, soft float) and write core/src/fw/gr4v120/aspect/flttl-code.ts.
1.21 shares the 1.20 port's module (core/overlays.mjs): it names no firmware address (the context passes them in), so this
compiles tools/gr4v120/flash/ttl/flttl.c, the same as the 1.20 copy does.
Checks: identical when linked at two addresses (position independent), no .data / .bss / .rodata / .got, no undefined symbol
(no library calls), entry `flttl` at offset 0; the order of the two stores hook 4 reads (store_order()).  Needs
`python -m ziglang` and capstone; the ELF is read here."""
import base64, hashlib, os, struct, subprocess, sys, tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
OUT = ROOT / 'core' / 'src' / 'fw' / 'gr4v120' / 'aspect'
SRC = ROOT / 'tools' / 'gr4v120' / 'flash' / 'ttl' / 'flttl.c'   # the shared module's source
Z = [sys.executable, '-m', 'ziglang']
FLAGS = ['-target', 'arm-freestanding-eabi', '-mcpu=cortex_a7', '-marm', '-mfloat-abi=soft', '-O2', '-fomit-frame-pointer', '-ffreestanding', '-fno-builtin',
         '-fno-unwind-tables', '-fno-asynchronous-unwind-tables', '-nostdlib', '-fropi', '-frwpi', '-fno-jump-tables', '-Wall', '-Wextra', '-Werror']
LOG_BYTES = 852


def run(cmd):
    r = subprocess.run([str(c) for c in cmd], capture_output=True, text=True)
    if r.returncode: sys.exit(' '.join(map(str, cmd)) + '\n' + r.stdout + r.stderr)
    return r.stdout


def elf32(d):
    """Section sizes by name, and symbols as name -> (value, defined), of a little-endian ELF32 file."""
    assert d[:6] == b'\x7fELF\x01\x01'
    shoff, = struct.unpack_from('<I', d, 0x20); shentsize, shnum, shstrndx = struct.unpack_from('<3H', d, 0x2e)
    sh = [struct.unpack_from('<10I', d, shoff + i * shentsize) for i in range(shnum)]
    text = lambda tab, off: d[tab + off:d.index(b'\0', tab + off)].decode()
    sections = {text(sh[shstrndx][4], s[0]): s[5] for s in sh}
    symbols = {}
    for s in sh:
        if s[1] == 2:                                                    # SHT_SYMTAB
            for o in range(s[4], s[4] + s[5], 16):
                name, value, _, info, _, shndx = struct.unpack_from('<IIIBBH', d, o)
                if info & 15 in (0, 1, 2) and name: symbols[text(sh[s[6]][4], name)] = (value, shndx != 0)
    return sections, symbols


def build():
    os.environ.setdefault('ZIG_GLOBAL_CACHE_DIR', os.path.join(tempfile.gettempdir(), 'zigg')); os.environ.setdefault('ZIG_LOCAL_CACHE_DIR', os.path.join(tempfile.gettempdir(), 'zigl'))
    with tempfile.TemporaryDirectory() as t:
        t = Path(t); obj = t / 'flttl.o'
        run(Z + ['cc'] + FLAGS + [f'-DLOG_BYTES={LOG_BYTES}', '-c', SRC, '-o', obj])
        outs = []
        for origin in (0x10000, 0x54430000):
            elf = t / f'a{origin:x}.elf'
            run(Z + ['ld.lld', f'-Ttext=0x{origin:x}', '--entry=flttl', '-o', elf, obj])
            run(Z + ['objcopy', '-O', 'binary', '-j', '.text', elf, t / 'a.bin'])
            outs.append((t / 'a.bin').read_bytes())
            sections, symbols = elf32(elf.read_bytes())
            for name, size in sections.items():
                if size and name.split('.')[1:2] and name.split('.')[1] in ('data', 'bss', 'rodata', 'got'): sys.exit(f'module has a {name} section')
            if symbols.get('flttl') != (origin, True): sys.exit('flttl is not at the start of .text')
            if any(not defined for n, (_, defined) in symbols.items() if n): sys.exit('undefined symbols')
        if outs[0] != outs[1]: sys.exit('not position independent')
        return outs[0] + b'\0' * (-len(outs[0]) % 4)


FLAGS_OFF, DV_OFF = 0x20, 0xb4   # struct log: flags, dv_q8 (flttl.c asserts these offsets)


def store_order(code):
    """face() stores Dv' and the flags around a dmb: valid, Dv' then the flags; not valid, the flags then Dv'. Every dmb of
    the module must sit between such a pair (no other store of either between), and both orders must be there."""
    from capstone import Cs, CS_ARCH_ARM, CS_MODE_ARM
    ins = [(i.mnemonic, i.op_str) for i in Cs(CS_ARCH_ARM, CS_MODE_ARM).disasm(code, 0)]
    def which(k):
        m, o = ins[k]
        if m != 'str': return None
        return 'flags' if o.endswith(f', #{FLAGS_OFF:#x}]') else 'dv' if o.endswith(f', #{DV_OFF:#x}]') else None
    def near(k, step):
        for j in range(k + step, k + step * 13, step):   # 12 instructions: the masks of the flags take movw / movt pairs
            if not 0 <= j < len(ins) or ins[j][0] in ('dmb', 'b', 'bx', 'pop'): return None
            if which(j): return which(j)
        return None
    pairs = []
    for k, (m, _) in enumerate(ins):
        if m == 'dmb': pairs.append((near(k, -1), near(k, 1)))
    if not pairs or any(p not in (('dv', 'flags'), (None, 'flags'), ('flags', 'dv')) for p in pairs) or ('dv', 'flags') not in pairs or ('flags', 'dv') not in pairs:
        sys.exit(f'store order around the dmb not as written: {pairs}')
    return len(pairs)


def main():
    code = build()
    barriers = store_order(code)
    src = hashlib.sha256(SRC.read_bytes()).hexdigest()
    (OUT / 'flttl-code.ts').write_text(
        '// SPDX-License-Identifier: GPL-2.0-only\n'
        '// GENERATED by tools/gr4v120/flash/ttl/gen.py from flttl.c -- do not edit.\n'
        f'// Source SHA-256: {src}\n'
        '// Position independent; entry `flttl(ctx, which, a, b)` at offset 0; ctx layout: struct ctx in flttl.c.\n\n'
        f"export const FLTTL_CODE = '{base64.b64encode(code).decode()}';\n"
        f'export const FLTTL_CODE_LENGTH = {len(code)};\n'
        f'export const FLTTL_LOG_BYTES = {LOG_BYTES};\n')
    print(f'module {len(code)} bytes; {barriers} barriers, stores of Dv\' and the flags in order')


if __name__ == '__main__':
    main()
