# M5 pilot (2026-11-27)

Run: `bun run eval --model gemma4:latest --repeats 3`. Report only: `bun run eval -- --report-only --model gemma4:latest`
(regenerates identically from `runs.jsonl`). Model runs themselves are not deterministic.

6 self-written dev tasks (the plan calls for 48), 3 runs each, 6 cells, 108 runs. Local `gemma4` through Ollama;
nothing left the machine and nothing was spent. All 6 tasks fail 5/5 before and pass 5/5 after their reference
(`bun run tasks:verify`).

| arm / history | solved of 18 | mean steps | rejected replies | input tok | output tok | wall s |
|---|---|---|---|---|---|---|
| text / transcript | 0 | 10.0 | 6.8 | 7278 | 829 | 16.7 |
| full / transcript | 3 | 8.3 | 4.9 | 8557 | 752 | 15.5 |
| map-only | 0 | 9.5 | 6.0 | 8199 | 891 | 18.2 |
| actions-only | 0 | 9.0 | 5.6 | 8188 | 612 | 13.2 |
| full / state | 3 | 8.5 | 5.7 | 6477 | 878 | 19.0 |
| text / state | 1 | 9.7 | 7.8 | 4424 | 656 | 14.4 |

## Gate C: inconclusive
Success +16.7 points (one-sided lower bound 0), median wall ratio 0.83. **Cost per solved cannot be compared:** the
text arm solved nothing. This is not a pass.

## E1: "not killed", which here means nothing
full: 3/18 against 3/18, steps +2%. text: 0/18 against 1/18. With almost everything failing, a drop cannot show.
No failure could be attributed to a missing fact, so the labelling the brief asks for was not possible.

## Why these numbers say little about the format
- **The model mostly could not write the edit syntax.** The most common error in every arm was a two-block edit
  (`edit`/`sub`) sent without its `with` block: 80 times (actions-only), 101 (map-only), and 168 each for text and full
  (those two cover both histories).
  The pilot largely measured whether gemma4 could follow this syntax.
- **All six solves by `full` are one task, the cross-package rename** (3 transcript, 3 state), which one `rename`
  action does exactly. The other solve is text/state on the danger button. That is one task, chosen by me, that suits the language.
- `actions-only` solved 0 of the rename runs, so on this evidence the map's handles and `rename` were needed together.
  With one task this is an anecdote.
- The tasks, harness and prompts share one author, and prompts were adjusted on these dev tasks (a worked example per
  arm, a shared "only leading reads run" rule, map handle placement). There is no held-out set.
- qwen3:4b was dropped after a smoke test: it ignored `think: false` and replied in prose (10 of 10 replies rejected).
- The executor's type-check baseline bug (fixed after the pilot started) cannot affect these tasks: none has existing errors.
- Dollar figures in `report.json` price local tokens at a hosted sheet. They are hypothetical.
- Not done: held-out split, tasks from other repos or kaibo itself, mini-SWE-agent sanity check of the text arm,
  a model that can actually do the tasks.

## What would make Gate C answerable
1. A capable model (hosted needs your approval: task or kaibo code would go to that provider).
2. Single-block edit syntax or constrained decoding, changed for all arms and preregistered.
3. Far more tasks. For a 5-point success margin, about 250-500 (plan section 8).
