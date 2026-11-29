# Pilot v2 result: Gate C inconclusive, and the text baseline is too weak to trust the gap

216 of 216 runs, `gemma4:latest`, constrained replies. Method and one deviation: `prereg.md`.
Regenerate: `bun run eval -- --report-only --model gemma4:latest --replies constrained --out experiments/2026-11-27-m5-pilot-v2`
(checked: every field matches).

| cell | solved of 36 | dev of 18 | held out of 18 | mean output tokens | mean steps |
|---|---|---|---|---|---|
| text / transcript | 5 | 4 | 1 | 2,009 | 9.36 |
| full / transcript | 8 | 3 | 5 | 729 | 7.28 |
| map-only / transcript | 8 | 5 | 3 | 1,701 | 9.25 |
| actions-only / transcript | 9 | 7 | 2 | 1,170 | 7.42 |
| full / state | 15 | 9 | 6 | 1,158 | 9.83 |
| text / state | 5 | 4 | 1 | 1,764 | 9.92 |

## Verdicts under the frozen rules
- **Gate C, held out (the number that counts): inconclusive.** Success +22.2 points for full over text, one-sided lower
  bound -5.6 (pass needs -5 or better). Cost ratio 0.07 has an interval with no upper limit, because text solved 1 of 18.
  Do not quote that ratio.
- Gate C, dev: fail (success -5.6 points). All 12: inconclusive (+8.3 points, lower bound -11.1, cost ratio 0.27,
  interval 0.05 to 1.30).
- **E1, full arm: killed.** Mean steps rose from 7.28 to 9.83 (+35%, limit 25%). Success also rose, 22% to 42%. The rule
  kills on either condition, so the verdict stands. In 14 of its 15 solves the state arm never said `done`: the files
  passed and it kept going.
- E1, text arm: not killed (14% to 14%).

## Held-out solves rest on few tasks
full/transcript solved only `h-fifo` (3) and `h-tsx-loading` (2). text/transcript solved only `h-range-overlap` (1).
Nobody solved `h-rename-property` or `h-extract-slugify`.

## Constrained replies did their job
Rejected (badly formed) replies: 0.00 to 0.03 per run.

## The finding that limits everything above (post hoc, not preregistered)
| cell | runs that never read or searched | replies identical to the one before |
|---|---|---|
| text / transcript | 27 of 36 | 202 of 337 |
| map-only / transcript | 25 of 36 | 168 of 333 |
| full / transcript | 19 of 36 | 83 of 262 |
| actions-only / transcript | 3 of 36 | 93 of 267 |

- The text arm starts with file names only. gemma4 usually edited without reading, guessed the old text, got `noMatch`,
  and sent the same reply again. text/transcript: 249 `noMatch` out of 296 rolled-back error lines.
- Checked in text and map-only runs, for `noMatch` before any applied edit: the quoted text was never present exactly.
  Most was invented; about 30 differed only in whitespace. So the matcher did not wrongly reject exact text.
- The harness still allows editing unread files and gives no help after `noMatch`. Normal coding agents do both better.
  This is the weak-baseline risk the plan named. The gap between full and text may be mostly this.
- Action arms mostly fail differently (`typeCheck`, then `syntax`): their opening already shows signatures and handles.

## Limits
Same author for tasks and harness. 12 tasks. One small local model. Cost is a hypothetical hosted price on local tokens.

## Smallest next experiment (not run)
New preregistration, new untuned tasks (these 12 are now seen). For every arm: no edit to a file not yet shown;
`noMatch` returns the current text of the target; an identical reply is not accepted twice. Then ask Gate C again.
