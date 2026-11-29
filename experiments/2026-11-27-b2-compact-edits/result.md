# B2 result: FAIL. Method: `prereg.md`
Reproduce: clone honojs/hono into `.work/hono` at the head in `changes.json`, then `bun scripts/b2-select.ts` and
`bun run b2 -- --changes .work/b2/hundred.json --out <file>`.

| | reproduced | actions | original S&R | S&R with same ops | saving vs original | **saving vs same ops** (bar 30%) |
|---|---|---|---|---|---|---|
| 100 unseen Hono changes | 98 (bar 90) | 11,492 | 14,683 | 12,397 | 21.7% | **7.3%** |
| first 20 of those | 19 | 1,248 | 1,572 | 1,454 | 20.6% | 14.2% |
| kaibo 20 (development, seen) | 20 | 2,697 | 3,872 | 2,958 | 30.4% | 8.8% |
| kaibo 64 (development, seen) | 64 | 12,206 | 13,741 | 12,652 | 11.2% | 3.5% |

Totals count reproduced changes only, so the two failures are left out of every arm.

## What improved
Compared with the first version of the language (4.1% on the kaibo 20), the compact edits `put`, `cut` and one-line
`sub` cut action output a lot. They are real improvements to the edit format.

## What that improvement is
Most of it is **better text anchoring, which any search-and-replace tool can adopt.** Given the same operations, plain
file-scoped editing gets within 7.3% of handles on unseen code. That 7.3% is the part handles can claim on this data,
before counting what it costs to show handles to the model (about +50% on reads in the M4 rough estimate).
On the development data alone, this change would have appeared to meet the Gate B bar. The control and the unseen
repository are what show otherwise.

## Limits
- Converter output, which sees the answer; one unseen repository; o200k token proxy.
- `cut` anchors are the shortest the converter found. A model may not choose anchors that short in either arm.
- Neither arm uses `rename` or `move`.
- Failures: `76d5589e9b` (cors) and `b20d4225c9` (utils/body): no candidate combination reproduced the file.

## Practical takeaway
Add range-replace and anchored-insert to a normal edit tool. That is a small harness change with no new model.
