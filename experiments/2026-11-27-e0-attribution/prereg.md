# E0 attribution (POST-HOC): method, written before running it

**Status: post-hoc.** E0 came out inconclusive and this was designed after seeing that. Thresholds are unchanged
(at least 5x vs the better baseline AND at least 2x vs ideal-cache append-only).

Seen before writing this: field names and character counts of attachment records, and the arithmetic that the 5x bar
leaves the compiled arm room for about 1.0M tokens beyond its current 5.0M.

## Idea
A compiled state still has to encode every distinct piece of text the model needs at least once. Injected context that
the logs record (system prompt, tool descriptions, skill and tool listings, instructions, files, reminders) was
counted as free in the optimistic bound. Count it.

## Rules
- Model-visible attachment types (fixed list in `parse.ts`). UI or bookkeeping types are ignored.
- Text = string values of those records, excluding name lists, digests and duplicated renderings.
- Dedup is by single line across ALL sessions: the most generous choice for the compiled arm. A line already seen in a
  tool result or user message costs nothing again. Whole-block dedup is reported as sensitivity only.
- U = previously unattributed new tokens. I = injected tokens observed, repeats included. Explained = min(U, I).
- optimistic compiled = old base + unique injected lines (the unexplained rest stays free)
- pessimistic compiled = optimistic + (U - explained)
- Verdict: optimistic fails a bar -> **killed**. Pessimistic passes both -> **not killed**. Else **inconclusive**.
- Only records up to the first E0 run (2026-11-27T23:42:26Z) are used, so both runs see about the same data.

## Weaknesses, stated in advance
- The logs may record text that was never sent to the model. That would overstate the compiled arm's cost.
- o200k tokens are a proxy for the model's tokenizer.
- The compiled arm still gets zero ledger tokens, zero misses and no dependency fan-out.
