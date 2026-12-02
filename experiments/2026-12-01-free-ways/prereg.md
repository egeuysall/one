# Free ways to reach 17 of 24: preregistration (2026-12-01)

Written before any model ran on the fresh tasks. The owner asked for all the free options. Nothing here spends money.

## What was found on the 24 chat tasks (now development data, not a score)
- Showing the agent the one-line description: 14 correct against 15 without. Not the cause. Dropped.
- The agent missed tasks the model can do because the model gets them right in about 1 sample in 200 or less on
  those tasks (`maxOf`, `lastItems`: 1 passing sample in about 240). The default search tried at most 240 samples.
- Four times the attempts (the same twelve ways, new seeds each round): new model **20** of 24 (1 wrong, 237 s in all,
  35 to 45 s on a task it cannot do); old model 16 of 24 (2 wrong, 496 s). Before: 15 (new model) and 13 (old).
  Chosen after seeing these numbers, so they are not a result. The repeat of 4 was the only value tried.

## The change, frozen before the fresh run
`training/agent.ts`: the default search is `ATTEMPTS`, the twelve ways four times over (960 samples at most). A search
that passes stops early, so only a task it cannot do takes longer. Nothing else in the agent changes.

## Fresh test
`training/fresh-tasks.ts`: 24 new requests like the chat ones (5 shown lines, 3 hidden), names new to every earlier
set, each line checked against a plain reference solution first (0 mismatches). One exact signature appears in the
training repos, in a vitest test fixture; test files are not in the training data. Run as the owner types
requests: no description. One run per row, no reruns, no seed choice.

| Row | Weights | Search |
|---|---|---|
| A | new (stage 3, 8-bit) | default (`ATTEMPTS`) |
| B | current (stage 1, 8-bit) | default (`ATTEMPTS`) |

## Marks (decided before the run)
- **Adopt the new model** only if row A is at least **17 of 24** correct **and** the new model with the default search
  gets at least **26 of 40** on the yardstick (`yard-tasks.ts`). If either misses, `acts` keeps stage 1.
- **Keep the new default search** for whichever model `acts` uses unless that model returns more than 3 wrong answers
  on the fresh tasks. Otherwise it goes back to the twelve ways.
- Row B is reported for comparison only. It does not decide anything.
- Reported either way: correct, wrong answers returned, nothing returned, time in all and on failures.

## Limits known now
The fresh tasks have the same author and style as the chat tasks and a similar difficulty by design, not by
measurement. 1 or 2 tasks of difference mean little. A pass here means 17 or more on tasks the search was not tuned
on, not that real requests are solved at that rate. Nothing was trained on any of these tasks.
