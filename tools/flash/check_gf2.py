# SPDX-License-Identifier: GPL-2.0-only
"""Run Ricoh's A32 FlashOutput dispatch on the RTOS images from gf2-power.test.ts.

    GRMOD_DUMP=/tmp/gf2 npm -w core test -- gf2-power
    python3 tools/flash/check_gf2.py /tmp/gf2

Needs Capstone. The refresh and physical send are stubbed. This checks control
flow, arguments and return values, not the GF-2's response or the power rails.
"""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'gr4v120/flash/ttl'))
from armlite import Arm

BASE, OBJ, DATA, SP = 0x53000000, 0x56000000, 0x56001000, 0x56004000
SITES = {'1.11': 0x53a7371c, '1.20': 0x53a9b94c, '1.21': 0x53a9cf14}


def exercise(path, site, enabled):
    cpu = Arm()
    cpu.map(BASE, path.read_bytes())
    cpu.map(OBJ, SP - OBJ)
    cpu.wr(OBJ + 12, DATA)
    cpu.wr(OBJ + 0x30, 1)
    cpu.wr(DATA + 0x14, 0x10, 1)
    calls = []

    def send(c):
        assert c.r[0] == OBJ
        calls.append((c.r[1] & 0xffff, c.rd(c.r[2], 2)))
        c.ret(0)

    cpu.hooks[site - 0x690] = send
    refresh = site - 0xbc
    branch = cpu.rd(refresh)
    assert branch >> 24 == 0xeb
    cpu.hooks[refresh + 8 + ((branch & 0xffffff) - 0x1000000) * 4] = lambda c: c.ret()

    def dispatch(selector):
        calls.clear()
        saved = cpu.r[4:12]
        result = cpu.call(site - 0xe4, (OBJ, selector), sp=SP, limit=500)
        assert cpu.r[13] == SP and cpu.r[4:12] == saved
        return result

    for value in (0, 1, 0x1234, 0xffff) * 5:
        cpu.wr(DATA + 0x72, value, 2)
        assert dispatch(0x12) == 1
        assert calls == ([] if enabled else [(0x02a6, value)])
        # Another dispatch path still sends A0 through A4, then A6.
        assert dispatch(0x0c) == 1
        assert [cmd for cmd, _ in calls] == [0x01a0 + i for i in range(5)] + [0x02a6], calls
        assert calls[-1][1] == value
        cpu.wr(OBJ + 0x30, 0)
        assert dispatch(0x12) == 0 and not calls
        cpu.wr(OBJ + 0x30, 1)
    print(path, 'OK')


if __name__ == '__main__':
    root = Path(sys.argv[1])
    for version, address in SITES.items():
        for name in ('official', 'modes', 'keep', 'combined'):
            exercise(root / version / (name + '.rtos'), address, name in ('keep', 'combined'))
