# Pilot v3 preregistration (written before any v3 task was given to a model)

New experiment. v1 and v2 stay recorded as they are, including the v2 E1 kill for the full arm.

## Question
Does the full arm's lead over the text arm in v2 survive once the baseline has the rules a normal coding agent has?

## Changes from v2, applied to every arm (`--guards`)
1. A change to an existing file is not run until its code has been shown (read, open, or a file the model wrote). The
   reply then returns that code. Map signatures and search hits do not count. This also covers `rename`.
2. `noMatch` and `ambiguousMatch` also return the current code of the target.
3. A reply identical to the one before is not run. The step still counts.
One sentence about rules 1 and 3 is added to every system prompt. No other tool changes: no arm gets `put` or `cut`.

## Smoke test (old tasks only, 12 runs, 1 repeat)
The rules fired as designed. full solved 2 of 6, text 1 of 6. The model often repeats a reply even after being told;
the rule stops it running but cannot make the model change it. No rule was altered after the smoke test.

## Run
`gemma4:latest`, constrained replies, 12 new tasks (`v3-*`, all held out), 3 repeats, 4 cells
(text, full, map-only, actions-only; transcript only), same budgets as v2. 144 runs. E1 is not retested.

## What will be reported
- Gate C rule unchanged, full against text. Pass, fail or inconclusive as the code says.
- Solved per task for every cell, and how often each rule fired.
- The answer to the question: the lead "survived" only if Gate C passes. A higher solve count without a pass is
  reported as "ahead, not shown". If text is equal or ahead, the v2 lead is reported as not reproduced.
- If the harness crashes: smallest fix, shown not to change any finished run, recorded here as a deviation.

## Known bias
The same author wrote the harness and the tasks, after seeing how v2 failed. One task is a function rename, which
suits `rename`. 12 tasks cannot support the 5-point success margin unless the gap is large.

## Frozen hashes (the run uses a full copy of the source made at this point)
bdf206eeae6ff86225b391d7690e7e941685d9b5963df0ea22113de976b3f839  packages/actions/src/convert.ts
2733bac3868cbe0556373786787ff1f3a8fe9cd79e878d6a7adff85e704d6fbf  packages/actions/src/diff.ts
9f2d8304461f581705147cd8ee9de19a21781c5594efbd77efce12ba9268e2bc  packages/actions/src/executor.ts
ee78802c2d2cd62960d6b44b77cd180ac9b993d5bac4edc5e38cc6071e22e4d9  packages/actions/src/index.ts
cf5e50d036f40d9491af4eb55a7a32bc1c87a63e97e757f1f27ba724472c312c  packages/actions/src/language.ts
c08ca22d3a8675162159f591df165f9d45f98a3869e019d3c27b19f32ee149e6  packages/actions/src/pathGuard.ts
0e425f181d2635f9363b0dad9a8c1769a4270f0a3b5a0eef86d225bf62d6183c  packages/config/src/gates.ts
cd4e2e8e605fd3f8a11678a18dc1d9526835dfcf5ef6e69751687e97d8b12dec  packages/config/src/index.ts
9456a39a9cf20360bc35376878a8549369b91396e83a51f396fa79b03b0d8f9a  packages/config/src/prices.ts
9916d46b7f7c46c30aa93b3a53c1e162c28855756aa9409a1d88cf3e96096b20  packages/eval/src/index.ts
e4237e54d9c54db78fb0c579168a06c938ecef18b9696dbc1f9356a1b87937e5  packages/eval/src/stats.ts
709afdcdbbb8976dc0f499bbbcd7a1e5c0d452cb48ee94111ca5ea9a3ab5c2ef  packages/eval/src/task.ts
8d13ee10ef7afdee9457f34629f77ff645af30430574af2f7b55c229f78709dc  packages/harness/src/allowlist.ts
69fb1d976c8b1cbe80e63ddf275cee202bdada0ccf7350750af5e550ec1192de  packages/harness/src/arms.ts
489d120d45d1c4376c592778c3fb763c6dfbe689d4dcd1b7bb8d9274a6639c9f  packages/harness/src/constrained.ts
ea6ba1b586343d0a174a4b26564225f4e08c8c00a67dd166da3cbc1c630edc91  packages/harness/src/guards.ts
893b5d1a672bf88b05078ebff8d9d9eb87a56c725adf54958f432882ee074bdb  packages/harness/src/index.ts
eaa3957678dcbd1138826f814ba879576f00fc417cb249a6d0a522c372d586bf  packages/harness/src/loop.ts
167d285184b621b7f156670ba1fe4b2f5db9f2cd4072c5ff61f4dbdd1d6e7160  packages/harness/src/model.ts
9d30cecf2c9efd643e654ebd447af05a2a1b044061207f4af067b622adf1ba5b  packages/harness/src/sandbox.ts
8c88b67307988c03ecd868df06113daa3882d23b84cd9d5434f90cac4f3803a7  packages/map/src/build.ts
70eb80245511706d7de0211c749c4e9beb540efe4ce31baf9c09e41758beb6eb  packages/map/src/index.ts
1db73ac058c95247c6e306947b6f44c20d014ed70ea272f7d74bbbe32c6442cc  packages/map/src/render.ts
bc41f5ae6d7a31addfa968ea5f323d4c7af0192d888e8f2563b981ac8c7cd954  packages/pointers/src/index.ts
783e3184b9a7c74bfd32a7cd5c61836262daf7dfec5624b7ec27b7ade6c604f8  packages/pointers/src/items.ts
76d359dbe9faa3ecb02c6f4e55e7b6ff4a94ebdc4bb1e6ff25a86045ee004186  packages/pointers/src/tracker.ts
8e6104d0b6810a24942bb7aea005ddfe46e0ee99cef58cb59067b4822942cfd8  packages/schema/src/action.ts
48122ad8da73938519d66d88099650bb880175088a1c06aa73995d0ba48fb593  packages/schema/src/common.ts
8866a0d2b154ff1b0f9f5f331656ab06e0afd323ddc2642428004aacf44257cc  packages/schema/src/handle.ts
a7637256ee53ac7f20f49a1afe8c64b7911284a7b03cbe4fc3aa24e3e239efaa  packages/schema/src/index.ts
8270d7a40a79f20fe9e19b71a1cbf1abe01d29c59aec0e821142595219f3f6ac  packages/schema/src/ledger.ts
d5f26f115379d6f932219e294496fb6d338e7dd8c17f96237ee7bd8c4bd3891f  packages/schema/src/map.ts
5365c42d7f02515e7016d311c12a9a864fa363192254e73cc1b72c905a72d7fc  packages/schema/src/result.ts
4eadf70b87acfc51c578cef294c66b432cf32a9ed0e01b0055f5fc8d930f0cdb  packages/schema/src/run.ts
b40ec934cae79f365ce8ef05c8ed5fe68b6d4c2f225f7e5631c8499856990a20  packages/schema/src/task.ts
4965509efe97aa9d637a040cf0c33201ed8fda42cb965bafbb733b7dd2595234  packages/schema/src/trace.ts
8379b37386c65a11894cf2677740e36b8befe003fffe742153bae664bccf1dc9  packages/trace/src/analyze.ts
6641d064a70a61b9baf2c50afff7531049c2294fd019a958cd6aaa437db55eb6  packages/trace/src/cli.ts
1e70b598be39d8a3ad7339f2efe28153b7043fed18f6558a9ef9da64f90bac3a  packages/trace/src/e0.ts
e913b522c64ba206907d0e14c6e87e12fed89435ddbe2228c8c8042cf99a7b87  packages/trace/src/index.ts
df7cd52aa867d76d522790d24fd63446f9cf0368f48d5cf9c5b94eada2671d39  packages/trace/src/parse.ts
89b23e2fa71d484a04222a69e4c96854e76f3503840a6d50324982543e902a61  packages/ts/src/index.ts
2cdbdf73f72a140b6eae2a89e3c06af333d86f36c5a74b8cd9068a61e300b065  scripts/eval.ts
08def450ee363d27ff839c234d2747486e4b722b613a6d1a5aac5f2abd8ff46a  scripts/make-tasks-v3.py
37614b232e511d52316832733896b717ff0e167d510b61b5d510687ddc47ae01  tasks/v3-cart-quantity/task.json
0b0ce318102a0e4f0ac827ef05164f0afe3c6cda0fab0ccf03672de9e13daa4e  tasks/v3-clamp-volume/task.json
dedf45cf1f036f7d39327eca41a7c06fc3be9704cefd080c4c23c48ee7a53fae  tasks/v3-config-timeout/task.json
eda583cd8acc28cc936f8c419a936811254fe9d663c0c2fc2f7617ac67bb4a8b  tasks/v3-event-unsubscribe/task.json
08b954930254551be9ae57459fe0137db293aa9b0a89bc5b2478bfcea02d0ee6  tasks/v3-extract-money/task.json
0eb7bd4e8c0e9374dc1961bee55fe0a008bda54b976c59b11424330457a1d45a  tasks/v3-lru-limit/task.json
16a9f62111090a919945ea9b081e465e32e81022bbf5e9e5d82708c63d329100  tasks/v3-rename-function/task.json
01f917d3452849aa77e57d444a73edb1be0dc5447be2670e13f4b299746a65d3  tasks/v3-status-done/task.json
163bd4b70c16eef70633f9cd285e86caee7c7a8bd98544927f8286e755e3e3f7  tasks/v3-tsx-avatar-size/task.json
20a056adc90d182a3d5881f14fa9622822bceebf4a472fc37a63ad3f95e7bd89  tasks/v3-tsx-empty-list/task.json
6cfc60d87d5f31a53a795c517613918748cc9835f14534da917ef1dcd52c229d  tasks/v3-validate-signup/task.json
a74e250b105f05d6a227361425a59399bc28ac9c77e17e6ca6b20ead3e0fff4a  tasks/v3-word-count/task.json
aa368466224ee83e34252726616f8c174372c8b114498905b2af4f80a3540e96  tasks/v3-cart-quantity/hidden/hidden.test.ts
ea662ee5ccd861318b2c8476a043a56afb7df71fee76f876740e4b42bd9c4169  tasks/v3-clamp-volume/hidden/hidden.test.ts
bafd7eae2c3d8274abeb3c63123abdd0c77c6009adc29c8091744427d4763a44  tasks/v3-config-timeout/hidden/hidden.test.ts
e9e6eedc0254c94b3f84eb5d8966f69f54c0ee7504029ccb978e937288b9dfaf  tasks/v3-event-unsubscribe/hidden/hidden.test.ts
5da2f97a59c174405f407c5556a46320b6e94a7a3a7f42fc359d54dbb6cb36e1  tasks/v3-extract-money/hidden/hidden.test.ts
bf3461da25e8953ddf42190e5d49589c296828c532e3037b1ccdb26319a53cb5  tasks/v3-lru-limit/hidden/hidden.test.ts
ed0da2a6679e4d12f79315fa292b2a0f0fcf939a1aa999ccbf7aebe89bfb2f7f  tasks/v3-rename-function/hidden/hidden.test.ts
20909e3aa6a439c842233c175571af59eff13de0593113d92eb7894231c09354  tasks/v3-status-done/hidden/hidden.test.ts
e9be166390e49db0d13a4b0757f863c82c06b60d1a2f03e00bee4efd4fa20e1f  tasks/v3-tsx-avatar-size/hidden/hidden.test.ts
0dba2bdc7862f5e26b1887bf9d8875c6f9cbd8bbdfb8682337d4a519b84bb7e2  tasks/v3-tsx-empty-list/hidden/hidden.test.ts
9123115aa7bc9fd646e0827079ec7fa639ede20296c12400b32d20afa0e0da19  tasks/v3-validate-signup/hidden/hidden.test.ts
5d76410392107678e761268274ca817abf62cf91244abca495b526f830bed077  tasks/v3-word-count/hidden/hidden.test.ts

## Interruption 1 (2026-11-27, no code change)
The run stopped after 40 of 144 runs: the lid was closed at 22:18:41, the Mac slept, and the model request in flight
passed its 10 minute limit. The 40 saved runs finished before that (last saved 22:15; longest 37 s). The run in flight
was not saved and is run again from the start by the normal resume. Same frozen source.

## Interruption 2 (2026-11-27, no code change)
Same cause: the resumed run met another sleep with the lid closed on battery. No new run had been saved. The run now
resumes only while the lid is open (`.work/resume-when-awake.sh`), and is retried only after a request timeout.
Update 2026-11-28: the owner uses the Mac with the lid closed and an external monitor, so the resume script now waits
for wall power, not for an open lid. No change to the frozen source.
