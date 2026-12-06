# Search performance: result (2026-12-04)

**One change adopted: a version in a batch is taken to hang after 500 ms, not 1500 ms.** Same results, 22% less time.
Accuracy did not improve: nothing tried here changed the 19 of 30.

Benchmark: `training/bench.ts`, 30 new tasks, `pro` weights (stage 3, 8-bit), 960 attempts at most, one M4 Pro.
Marks were set in `prereg.md` before the baseline ran.

| Arm | Correct | Wrong | Nothing | Time | Verdict |
|---|---|---|---|---|---|
| baseline | 19 | 2 | 9 | 214 s | |
| dedupe (same program once) | 19 | 2 | 9 | 212 s | missed, off |
| vote (agreement on new inputs) | 19 | 2 | 9 | 212 s | missed, off |
| repair (one change to near misses) | 19 | 2 | 9 | 209 s | missed, off |
| one shared process per batch | 19 | 2 | 9 | 195 s | missed (needed 15%), removed |
| small model first | 19 | 1 | 10 | 224 s | met on one task only, left off |
| **500 ms hang limit** | 19 | 2 | 9 | **164 s** | adopted |
| 500 ms and shared process | 19 | 2 | 9 | 168 s | no further gain |

Alternating runs, to check the timing: 1500 ms took 218 and 214 s; 500 ms took 162 and 174 s. One other 500 ms run
took 194 s (`noise.log`), so single timings on this machine can be off by that much.

## Where the time goes (before the change)
Of 214 s: 184 s in the sandbox, 27 s waiting for the model, 2 s removing containers. A version that ends takes about
7 ms. On 1,749 versions from the nine failed tasks, limits of 1500, 300 and 150 ms gave identical scores. 500 was
chosen for room on slower or busy machines, after seeing those numbers.

With 6 searches at once, 27 of 30 returned the same code as `baseline.jsonl`. The other 3 differ in every later arm
too (see below), so the limit cut off nothing there.

## Notes
- The code for dedupe, voting, repair and the shared process was removed after these runs (it did not meet its mark).
  The records above stay; the arms cannot be rerun from this tree.
- The arms are not exactly "baseline plus one": the code under them also drops whitespace-only duplicates inside one
  batch (8,617 to 8,562 sandbox runs). That changes the returned code on 3 tasks, with the same verdicts.
- Parse failures and self-calls are not the main problem now: 20 of 2,160 samples called themselves (`diagnose.log`).
  Grammar-checked decoding was not built.
- Holding out examples was not built: the model never sees test results, so it filters the same code as using them all.
- Already in the code before this: stop at the first pass, one container per search, no director for example lines,
  context trimmed to 600 tokens.
- `ONE_LOG_SOLVED=<file>` keeps solved searches for a later fine-tune. Off by default. Nothing was trained.
- The worker now sends `x-session-affinity`. Not deployed; whether the director model discounts cached input was not
  checked.
- The 30 tasks are now seen. A later change needs new ones.
