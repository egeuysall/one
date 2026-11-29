# Pilot v2 preregistration (written before any held-out task was given to a model)

New experiment, not a retry: pilot v1 stays recorded as it is. v1 mostly measured whether gemma4 could write the
edit syntax. v2 asks the question v1 meant to ask.

## Changes from v1, all applied to every arm
- Replies are constrained by a JSON schema; targets are limited to existing paths (text arms) or issued handles (action arms).
- A reply either reads or edits. Rollback messages say "Nothing was changed." `wip` is available in every arm.
These were developed on the 6 dev tasks only (two smoke runs of 12; text and full each solved 1 to 2 of 6).

## Run
`gemma4:latest`, 12 tasks (6 dev, 6 held out), 3 repeats, 6 cells, same budgets as v1.
Held-out tasks were written before constrained mode existed and have never been shown to a model. Their code is frozen
as of this file (hashes below). No change to harness, prompts or tasks after the run starts.

## What will be reported
- Gate C rule unchanged, computed separately for dev and held out. **The held-out number is the one that counts.**
- E1 rule unchanged.
- Solved count per task, so a single task that suits one arm is visible.
- Expectation: still inconclusive. 12 tasks cannot support the 5-point success margin.
- The author of the tasks also wrote the harness. One held-out task is a property rename, which suits `rename`.

## Frozen hashes
3d6880975797f76bb849369ce998f528049c02c443164b692e337bc1e19d8003  tasks/h-currency/task.json
9cfce6be4ccdf6e0c5ca11fd02b28d2b3a101ab306eb5f9800ef154aaec7f97b  tasks/h-extract-slugify/task.json
2cdb7fb8d518a00823369d5e76d8346b52ca40b24763c46f40dcbab08f939dd0  tasks/h-fifo/task.json
f97082c8279a7f8214de08a11019e5948b77a72d0f990c1dd25d35d0d3ccdd3c  tasks/h-range-overlap/task.json
fa1a661c5c7eaa965eebd67e421efd217711316e53c15fa0f313ec95a6f75ed7  tasks/h-rename-property/task.json
49e0b4406073b9b8e6b8a424094fb627d58ab5392fd6fd30a87e0bc7a897b591  tasks/h-tsx-loading/task.json
e1a506c368e46d4e1a12b3abf4b249230bd429d6b029b4433d3d64c8c1b58e51  tasks/h-currency/hidden/hidden.test.ts
29ee84f32af90360054c69ef450719aaabe8ad731308fcf67d126ac1963bd183  tasks/h-extract-slugify/hidden/hidden.test.ts
bfc784173fb124923598e3f9b3523a5381f01478dc50cf32a45c183352ff42d7  tasks/h-fifo/hidden/hidden.test.ts
7c26a8f5bf48c18513e07e40d1b7bc4a19e267dc37aed6d85adbf22d5d1fa5d7  tasks/h-range-overlap/hidden/hidden.test.ts
fc80e1290a85f33a4b652dc48ab814541e527822f580dcc3c7d3db6903d02c8d  tasks/h-rename-property/hidden/hidden.test.ts
7360eafcc7142ac150dd7128ba81bd514d568c4f8ff23a8a89df0dd19dd4a2f6  tasks/h-tsx-loading/hidden/hidden.test.ts
8d13ee10ef7afdee9457f34629f77ff645af30430574af2f7b55c229f78709dc  packages/harness/src/allowlist.ts
69fb1d976c8b1cbe80e63ddf275cee202bdada0ccf7350750af5e550ec1192de  packages/harness/src/arms.ts
84fc2d39c925fd58ad33ea129c22dec09bddde36fb3007dc9f1d48fb971d1366  packages/harness/src/constrained.ts
893b5d1a672bf88b05078ebff8d9d9eb87a56c725adf54958f432882ee074bdb  packages/harness/src/index.ts
94cf6bdacb11d5fdc85e16be5fa356550bd4f121dde1c324cc1e881cbc72951a  packages/harness/src/loop.ts
167d285184b621b7f156670ba1fe4b2f5db9f2cd4072c5ff61f4dbdd1d6e7160  packages/harness/src/model.ts
9d30cecf2c9efd643e654ebd447af05a2a1b044061207f4af067b622adf1ba5b  packages/harness/src/sandbox.ts
6678adf484168c13d1862de1a1d654d380c0251c44322a2facd824c4b3592ecb  packages/actions/src/executor.ts

A copy of the frozen source is in `frozen-src/`. Work on new actions continued in `packages/` while the run process,
already loaded, kept using these versions.

## Deviation 1, recorded during the run (2026-11-27)
- The run stopped after 169 of 216 runs. The 170th (h-extract-slugify, full/transcript, repeat 2) crashed: the model had
  deleted both source files, so the reply schema held an empty enum and the model server returned HTTP 400.
- Fix: commands that name an existing file are left out when there is none. With one or more files the schema is
  byte-identical to the frozen one (checked in 16 cases), so no finished run is affected.
- New hash of constrained.ts: 489d120d45d1c4376c592778c3fb763c6dfbe689d4dcd1b7bb8d9274a6639c9f
- The run resumed from a copy with the frozen source plus this one change. The 169 finished runs were kept as they were.
