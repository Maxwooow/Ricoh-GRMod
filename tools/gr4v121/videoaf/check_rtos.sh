#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-only
# The movie AF of a build in the emulator: every check and closed loop of this folder on the build's RTOS section, against the official one
# of the same release (each release has its copy of this folder, tools/gr4v12x/videoaf). Needs unicorn and capstone.
#   tools/gr4v12x/videoaf/check_rtos.sh OFFICIAL_RTOS PATCHED_RTOS      (PYTHON: the interpreter, python3 by default)
set -euo pipefail
D="$(cd "$(dirname "$0")" && pwd)"
OFFICIAL="$1"; RTOS="$2"; PY="${PYTHON:-python3}"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
export PYTHONDONTWRITEBYTECODE=1
run() { echo "== $*"; "$@" > "$T/log" 2>&1 || { cat "$T/log"; exit 1; }; tail -n 1 "$T/log"; }
run "$PY" "$D/test_quick.py" "$OFFICIAL" "$RTOS"
run "$PY" "$D/test_inplace.py" "$OFFICIAL" "$RTOS"
run "$PY" "$D/sim_quick.py" "$OFFICIAL" "$RTOS"
run "$PY" "$D/sim_follow.py" "$RTOS"
VAFQUICK_FPS=29.98 run "$PY" "$D/sim_follow.py" "$RTOS"
run "$PY" "$D/sweep_quick.py" "$RTOS"
run "$PY" "$D/untaken_quick.py" "$RTOS"
echo "movie AF: all checks passed ($RTOS)"
