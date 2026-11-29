#!/bin/bash
# M6b Part B. B2 first (short), then B1. The B1 control runs only if the preregistered rule asks for it.
set -euo pipefail
cd "$(dirname "$0")/.."
D=experiments/2026-11-28-m6b-why-and-writing
.work/bin/lm probe --weights .work/ckpt/compiled/weights.bin --steps 3000 --out $D/probe.json 2>&1 | tee $D/probe.log
gap() { python3 -I -c "import json,sys;d=json.load(open(sys.argv[1]));print(d['swappedContext']['bitsPerToken']-d['fullContext']['bitsPerToken'])" "$1"; }
rm -rf .work/ckpt/base-target .work/ckpt/base-control
.work/bin/lm train --model base --batch 12 --steps 3000 --target-only --out .work/ckpt/base-target 2>&1 | tee $D/b1-target.log
.work/bin/lm eval --model base --weights .work/ckpt/base-target/weights.bin --batches 64 --out $D/b1-target.json
if python3 -I -c "import sys;sys.exit(0 if float(sys.argv[1])<0.05 else 1)" "$(gap $D/b1-target.json)"; then
  .work/bin/lm train --model base --batch 12 --steps 3000 --out .work/ckpt/base-control 2>&1 | tee $D/b1-control.log
  .work/bin/lm eval --model base --weights .work/ckpt/base-control/weights.bin --batches 64 --out $D/b1-control.json
fi
echo "B1 target-only gap: $(gap $D/b1-target.json)"
echo DIAGNOSIS DONE
