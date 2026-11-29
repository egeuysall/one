# Report (2026-11-28, v1, two improvement rounds, first from-scratch model)

## Answer
**The gates still do not justify training.** The owner later asked for a model written from scratch anyway, as research.
It is built: it **does not write working code** (0/10 tiny functions), the compiled-state design **failed** its check, and a
fine-tune fixes 83/129 planted one-token bugs (no-model rules: 39 and 40). See `experiments/2026-11-28-m6-from-scratch/result.md`.
Old verdicts and thresholds did not move.

| Question | Result | Strength of evidence |
|---|---|---|
| Gate B: output tokens vs strong search-and-replace | **Failed**: 4.1% on 20 preregistered changes (bar 30%) | Reasonably clear for that repo and converter |
| B2: new compact edits, unseen repo | **Failed**: 21.7% vs original search-and-replace, **7.3% vs the same edit forms** (bar 30%) | 98 of 100 Hono changes; one repo; converter sees the answer |
| Gate C: cost per solved task | v1, v2, v3 **all inconclusive**. v3, with a fairer baseline: full 15/36, text 10/36, cost ratio 0.34 (0.12 to 0.79). Missed the success lower bound: -5.6, needs -5 | Moderate to weak: 12 tiny tasks, one small model, baseline still loops |
| E1: rebuilt state instead of history | v2: full arm **killed** (steps +35%, success rose 22% to 42%); text arm not killed. v1 was uninformative | Weak: small model, 12 tasks |
| E0: compiled state cuts uncached work 5x | **Inconclusive**, also after attribution: optimistic 5.008x/3.66x, pessimistic 1.8x/1.3x | The one pass has 1.2 tokens per step to spare with no ledger or fan-out. I judge it failed in practice |
| Gate A: is there enough waste to target | **Not passed**: all tool results are 11.7-13.0% of cost | Clear for these logs; ignores savings from fewer steps |
| Pointers | 0 silent wrong in 100,000 sequences; 145,978/145,978 through Prettier | Strong for what was tested |
| Do the gates justify training | **No.** E0 and Gate C are not passed, E1 killed the full arm | |
| M6 from-scratch model (owner-approved research) | Compiled design **failed**; base writes no working code; repair 83/129 | One seed, artificial bugs, 51 test functions |

## Improved since v1
- Interface hash now follows nested inferred types (a real under-invalidation, reproduced by a test). 5 of 2,230 symbols
  are too deep and always count as changed.
- Compact edits `put`, `cut`, one-line `sub`. Real gain, but most of it is open to any search-and-replace tool.
- Constrained replies: badly formed replies fell to almost none.
- 6 held-out tasks (12 total).
- Harness crash fixed: a model that deleted every file produced an invalid reply schema.
- `replay` and `eval` no longer overwrite recorded results.
- Three baseline rules (no unshown edits, failed match returns the code, no identical reply twice), then 12 new tasks.
  Full stayed ahead (15 vs 10 of 36). **Ahead, not shown.** Details: `experiments/2026-11-27-m5-pilot-v3/result.md`.

## What works (you can run it)
Repo map (402 kaibo files in about 7 s), pointers, action language with atomic type-checked execution, converter and
20-change replay, offline sandbox, four-arm harness with a local model, pilot eval.

## What surprised me
- In v2 the text arm edited without reading in 27 of 36 runs and repeated the same reply in 202 of 337 steps. The harness allows both.
- Strong search-and-replace is very hard to beat: shortest unique anchors already echo little, and new code dominates.
- Showing handles costs input: labelling everything in edited files is roughly +50% on those reads.
- Your harness already almost never rereads unchanged files through Read (76 tokens in 7,399 steps), though shell reads are invisible to that check.
- Real code broke things the generated tests did not: union print order, missing `.d.ts` files, formatter spacing.

## Not built or not done, against the brief
- E2, E3 and M7 not run. `experiments/2026-11-27-m6-m7-not-run/` is the earlier state; M6 now has one exploratory model.
- 24 small pilot tasks, none from kaibo or other repos; no single run has the planned 48.
- No Next.js/Convex resolvers. E0b used 5 commits; no external repos.
- Heuristic precision not hand-checked. E0 FLOP view not computed.
- Edit gate uses the pinned compiler on the host, not the repo's compiler in the sandbox.
- No mini-SWE-agent sanity check. No systematic prior-work search; no novelty claim is made.
- The interface hash fix is tested on the found case only. Do not treat it as proven safe for a neural cache.

## Recommendation
1. **Next evidence needs a better model, not more of these runs.** gemma4 still wastes a third of the text arm's steps
   repeating itself. A larger local model needs download approval. A hosted one needs approval to send code out and a
   spend cap. Preregister before running, with new tasks, ideally from real repositories.
2. The arms with actions did better than the arms with text edits, with or without the map (post hoc). Test that directly.
3. **Cheap win, built after v3, not yet tried with a model:** `--range-edits` adds anchored insert and range replace to
   the text arms. Off by default and absent from every recorded run. A new comparison should turn it on, so handles are
   measured against the stronger editor.
4. Do not use "fewer output tokens" as the reason for handles: 7.3% on unseen code against the same edit forms.
5. **Stop the compiled design as built.** M6b found its latents had collapsed to nearly one value; the one fix made them
   informative but missed its quality mark (4.44 bits, needed under 3.48). A writing fine-tune went from 1 to 6 of 30
   tiny tasks (4 truly correct). See `experiments/2026-11-28-m6b-why-and-writing/result.md`.
   Bigger training runs and any product use still wait on E0, E1, Gate C and the terms question.

## Reproduce
```bash
bun run test
bun run replay        # Gate B; compares with the recorded report (needs .work/kaibo and ~/Developer/kaibo, read only)
bun run b0
bun run tasks:verify  # needs Docker and oven/bun:1.3.14-slim
bun run eval -- --report-only --model gemma4:latest --replies constrained --out experiments/2026-11-27-m5-pilot-v2
bun run eval -- --report-only --model gemma4:latest --split dev --out experiments/2026-11-27-m5-pilot   # v1; only the `note` text differs
bun run b2 -- --changes .work/b2/hundred.json --out .work/b2/again.json   # see the B2 result.md for setup
bun run eval -- --report-only --model gemma4:latest --replies constrained --guards --cells text:transcript,full:transcript,map-only:transcript,actions-only:transcript --out experiments/2026-11-27-m5-pilot-v3
bun run trace --dir <session logs>   # aggregates only
```
New model runs need a new `--out` folder. Runs are not deterministic.
Pilot v2 ran on the source in its `prereg.md` (frozen copy plus deviation 1); the live action code has since changed.
`replay` reads kaibo's uncommitted changes, so it reproduces only while those are unchanged.
