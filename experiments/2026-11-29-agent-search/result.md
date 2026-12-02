# Result: the agent loop passes both preregistered marks

Same weights, no training. One run, one seed. Raw rows with the returned code: `runs.jsonl`.

| | Correct on all checks (of 30) |
|---|---|
| One greedy attempt | 5 |
| Agent loop (up to 120 attempts) | 17 |

- Mark 1 (at least 2x and +3): **met**, 3.4x, +12.
- Mark 2 (at least half of returned answers pass hidden checks): **met**, 17 of 19.
- 1,329 s of agent time for 30 tasks. Solved tasks took 2 to 55 s. Tasks with no answer took 51 to 152 s.
  Part of the run shared the GPU and Docker with a manual session test, so times are rough.

## Reading the code (post hoc, my judgment)
Of the 17 that pass the hidden checks, **3 are still wrong**: `lower` also collapses whitespace, `getKeys` sorts the
keys, and `isArray` is nonsense that happens to pass 4 checks. So **14 of 30 are correct by reading**.
The 2 returned answers that failed hidden checks were `average` and `isDefined`.

## What this means
- Checking turns a model that is usually wrong into one that often either answers or says it has no answer.
- It does not make the model smarter. "Passes your examples" is weak evidence, especially with 1 or 2 examples.
- 30 tiny, single-function tasks seen in earlier experiments. Nothing here is about real repositories.
- A non-model program search could solve some of these tasks too. That comparison was not run.
