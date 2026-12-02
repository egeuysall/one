# Does more training data make a better writer? Preregistration (2026-11-29)

Written before any model ran on these tasks.

**Data.** The first 3 TypeScript files (592 MB) of `bigcode/the-stack` (permissive licenses only, opt-outs removed as
of its latest version). The owner approved this on 2026-11-29. `hono` and `kaibo` repositories are removed, and so is
any function identical, ignoring whitespace, to a solution in the yardstick. No hosted model output is used.

**Yardstick** (`training/yard-tasks.ts`, 40 new tasks, 4 shown and 4 hidden lines each).
- **model:** writer weights only, with the comment, 40 samples (20 at 0.4, 20 at 0.8), no repairs by code. A task
  counts if any sample passes all 8 lines.
- **agent:** the whole search in `acts` with the 4 shown lines, `writer` weights replaced; older and repair weights
  unchanged. A task counts if the returned code passes the 4 hidden lines.
With 4 shown lines the number-filling fallback stays off. One run each. The current weights are scored first.

**Step 1: writer fine-tune** on comment-and-function pairs from the new data, starting from the current base.
**Mark to adopt it:** `model` solves at least **6 more tasks** than now, and `agent` solves no fewer than now.

**Step 2: retrain the base** (same size, same number of training windows as before, new data mixed in), then the
same fine-tune. **Only if step 1 meets its mark.** Mark to adopt: `model` at least 4 more than step 1, `agent` no fewer.

**If a mark is missed** the old weights stay. Marks do not move.

**Limits known now.** Tiny functions only; the same person wrote the tasks and the code; sampling is random, so a
difference of 1 or 2 tasks means nothing.

## Added before the data arrived
- Step 1 settings: 10,000 steps, batch 24, learning rate 2e-4, rows of 512 tokens (the earlier writer used 2,500 steps
  on 9,336 rows). At most 400,000 rows, functions with a doc comment first.
- The name exclusion is stricter than written above: any function named like a yardstick task is left out.
- **Baseline recorded** (`yard-before.jsonl`): model **6 of 40**, agent correct **10 of 40**. So step 1 needs model >= 12
  and agent >= 10.
