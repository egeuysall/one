#!/bin/bash
# Trains both models then evaluates them. Safe to rerun: training resumes from the last checkpoint.
set -euo pipefail
cd "$(dirname "$0")/.."
for m in base compiled; do
  .work/bin/lm train --model $m --batch 12 --steps 20000 --out .work/ckpt/$m 2>&1 | tee -a .work/ckpt-$m.log
done
for m in base compiled; do
  .work/bin/lm eval --model $m --weights .work/ckpt/$m/weights.bin --batches 64 --out .work/eval-$m.json
done
echo ALL DONE
