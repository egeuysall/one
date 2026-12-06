# Search performance: preregistration (2026-12-04)

Written before any model ran on `training/bench-tasks.ts` (30 new tasks, 5 shown lines, 3 hidden, each checked against a
reference solution). `bun training/bench.ts <label>`: `pro` weights, 960 attempts at most, fixed seeds, one run per
label, no reruns. No money spent.

Arms: `baseline` (code at ebadc15), then the same bench with each change below on top.

Marks, decided now. A change is kept only if:
- correct is not lower than baseline, and wrong is not higher, and
- it improves one of: correct (by 2 or more), wrong (lower), or total time (by 15% or more).
A change that misses is removed or left off, and reported.

Limits known now: small tasks by one author; 1 task of difference means nothing; times move with the machine.
