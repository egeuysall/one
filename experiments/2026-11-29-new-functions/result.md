# Writing new functions: result (2026-11-29)

One run per task and arm, as preregistered. Raw records: `runs.jsonl`.

| | old | new |
|---|---|---|
| Returned code | 5 of 16 | 11 of 16 |
| Correct on hidden lines | 4 | **9** |
| Right when read by hand | 2 | 7 |
| Total time | 1,094 s | 1,360 s |

| Mark | Needed | Got | Verdict |
|---|---|---|---|
| New correct | at least 5 of 16 | 9 | met |
| New ahead of old | by at least 3 | by 5 | met |
| New returned answers correct | at least half | 9 of 11 | met |

**All three marks met: this counts as an improvement.** The new arm had twice the attempt limit, which is part of the
change, so this does not say which part helped.

Passed the hidden lines but wrong on reading: `isZero` is also true for 19 (both arms wrote this), and `trimText` also
squeezes spaces inside the text (both arms). Returned and wrong: `largest`, `hasItem`. No code returned: `cube`,
`firstChar`, `exclaim`, `odds`, `fullName`.

## Speed (changed after the comparison)
Timing one batch showed the model program was most of the time. It always processed 512 token positions; it now uses
only as many as the prompt and answer need (in steps of 64). On 21 fixed batches: **270 s to 90 s, 420 of 420
outputs identical**. On 8 of the tasks above, rerun with the same seeds: **499 s to 173 s, same code on all 8**
(the earlier times are from the recorded run, not a back-to-back timing). The type check now stops at the first
passing version; its effect was not timed separately.

Tried and removed: stopping attempts at their closing brace (no faster on the same batches, changed results); testing
four versions at once in the sandbox (slower, 2.8 s against 1.8 s for one batch).

## Speed, second change
The old path looked up each token by multiplying through the whole vocabulary table, reread the whole text for every
new token and scored every position. Generation now runs on the CPU with cached keys and values. Same prompts, seeds
and weights (7 function headers x 3 weight files): **111.0 s to 6.7 s (5.3 s to 0.32 s per batch), 420 of 420 outputs
identical**, M4 Pro. A search also keeps one sandbox instead of starting one per batch. One failing 240-attempt
request (`printName`): 69-76 s before, 9 s after (single runs). The marks above were not rerun.

The program still reloads for every batch; that is now a small part of the time.

## Limits
Same author for code and tasks, very small functions, three hidden lines, no no-model search baseline.
