# one: performance plan (speed, cost, accuracy)

> **Superseded by `experiments/2026-12-04-performance/result.md`.** Built and measured: only the shorter hang limit helped (about 22% faster, same accuracy). Dedupe, near-miss repair, voting and a shared process gave nothing and were removed. The "2 to 4x faster" estimate below did not happen, and several steps already existed in the code. Step 1 was a non-issue: stage 3 is a deliberate choice.

2026-12-04. Based on README.md, REPORT.md, `packages/config/src/gates.ts` and the four 2026-12-01 results. Source code was not read in depth.

## Where it stands
- **Pipeline:** a director (hosted model or local Ollama) plans functions. Our model (`pro`, 100M) proposes 240 to 1,920 versions of each. A Docker sandbox runs them against the examples, then a type check, then the change is applied.
- **Accuracy:** 16 of 24 fresh tasks for stage 3 and 13 of 24 for stage 1, which is what ships. Almost every failure is "nothing passed" (8 of 24 with stage 3, 10 with stage 1), not a wrong answer. Separately, passing tests don't prove correctness, because the director writes the examples.
- **Speed:** generation is already fast (6.7 s for 21 batches). What's left is sandbox time and searches that run to the end without finding anything.
- **Cost:** training is cheap (about $0.70 for 30M, about $2 for 1B more tokens on 100M). The recurring cost is director tokens (about 8k input per plan with 40 functions).

## Plan

### Phase 0: check and measure (do first)
1. **Find out which `pro` weights actually load.** The README says stage 3 is used when its file exists. The 12-01 results say `acts` stays on stage 1. If stage 3 is on disk, users may be running a model that was not adopted.
2. **One benchmark command:** a fresh task set it hasn't seen, reporting correct, wrong, nothing, p50/p95 time and $ per task. Every change below gets a preregistered mark against it, as the repo already does.

### Phase 1: accuracy from search (cheap, no training)
3. **Remove duplicates before running.** Normalize candidates (AST print, rename locals) and drop repeats. Each sandbox slot then holds a different program, so the same effort covers more ground.
4. **Repair near misses.** Keep the candidates that pass k of n examples. Then:
   - try literal and operator changes on them, the same idea as the boolean last resort but with limits;
   - or give them to the 10M repair model.

   This goes straight at the "nothing" failures, which are most of them.
5. **Pick a winner when several pass.** Group passing candidates by what they return on random inputs of the inferred types, and take the biggest group, preferring the shortest code. This catches overfit code such as the `isPositive` that returned true for -0.5.
6. **Hold out examples.** Keep 1 or 2 of the director's examples out of the search and use them only to confirm the pick. This lowers the chance that wrong code passes.
7. **Grammar-checked decoding.** Only 48 of 80 held-out functions parse. Masking tokens that can't parse wastes fewer attempts.

### Phase 2: speed
8. **Raise effort only when needed.** Run `low` (240) first and go to `high` only if nothing passes. Same idea between models: `small` first (about 2x faster), then `pro`.
9. **Stop at the first pass,** as long as step 5 doesn't need more passing candidates.
10. **Fewer Docker round trips.** Send all candidates for one search into one container, with a test runner that loops over them. Check THREAT_MODEL.md before adding any faster path outside Docker for pure functions.
11. **Overlap stages more.** Generation already overlaps testing. Run the type check during testing too, and start type checking as soon as a candidate passes.

### Phase 3: cost
12. **Skip the director for example-shaped input.** Input in the `f(x) => y` form goes straight to the writer.
13. **Prompt caching for the hosted director.** Cache the system prompt and tool schema only. That doesn't conflict with keeping result caching off for file edits.
14. **Trim the director's context.** Send only the names relevant to the request, not the whole function list.

### Phase 4: training (only after Phase 1 shows a gain)
15. **Train on solved searches.** Every search that finds verified-correct code is a training row. Fine-tune `pro` on those so it finds the answer with fewer attempts. That turns the 4x-attempts gain into model quality.
16. **Investigate self-calls (0 of 240).** The standalone fine-tune didn't fix it. Look at decoding: is the function's own name being masked or penalized?

## Order and expected payoff
| Step | Cost to build | Main effect |
|---|---|---|
| 1, 2 | hours | correctness of what ships, a fair yardstick |
| 3, 8, 9 | small | 2 to 4x faster for the same results |
| 4, 5, 6 | medium | fewer "nothing", fewer wrong passes |
| 12, 13, 14 | small | lower director cost per request |
| 7, 10, 11 | medium | more speed |
| 15, 16 | GPU time, a few $ | model quality |
