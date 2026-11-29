# E0 attribution result (POST-HOC). Method: `prereg.md`
Reproduce: `bun run trace --dir ~/.claude/projects --until 2026-11-27T23:42:26Z`. The base E0 numbers match the first
run closely (78 files now; 7,400 steps against 7,399).

6.45M injected tokens (repeats included) were found in model-visible attachment records. That explains part of the
16.8M previously unattributed tokens. **10.4M are still unexplained.** Unique injected text: 0.99M by line, 3.00M by block.

| compiled-state bound | tokens | vs better baseline (bar 5x) | vs ideal append-only (bar 2x) |
|---|---|---|---|
| **by line, optimistic** | 6.00M | **5.008x passes** | 3.66x passes |
| by line, pessimistic | 16.38M | 1.83x fails | 1.34x fails |
| by block, optimistic (sensitivity) | 8.00M | 3.76x fails | 2.75x passes |
| by block, pessimistic (sensitivity) | 18.38M | 1.63x fails | 1.20x fails |

## Verdict under the written rule: still **inconclusive**. Model path stays blocked.

## How thin the one pass is
- The optimistic by-line bound clears 5x with **9,015 tokens to spare**: 0.15% of the compiled total, about
  **1.2 tokens per step**.
- It gets there by giving the compiled arm: an empty ledger, no dependency fan-out, no cache misses, line-level dedup
  (a real node cache does not dedup single lines), and all 10.4M unexplained tokens free.
- The frozen E0 text says the ideal compiled state **includes dependency fan-out**, and the design needs a ledger.
  Neither is in this number, and each can only push the ratio down. Any real value of either, above 1.2 tokens per
  step in total, puts it under 5x. A single ledger record is longer than that.

## My judgement, separate from the rule
I would treat E0 as failed in practice and close the model path. That is a judgement made after seeing the numbers,
using a cost the written method left at zero, so I have not recorded it as the verdict. It is the owner's call.

## What more analysis cannot do
Explaining the remaining 10.4M can only change the pessimistic side. The optimistic pass would stay as it is. Settling
it by measurement needs the exact requests, a real ledger size and measured fan-out, for example by logging them in
our own harness with a model that can do the tasks.
