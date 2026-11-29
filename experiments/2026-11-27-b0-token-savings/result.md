# B0 result (2026-11-27). Reproduce: `bun run b0`

Output tokens (o200k_base proxy), modified TS/TSX files in 5 kaibo commits, 27 files.

| commit | whole rewrite | S/R | line handles | floor | line vs S/R | floor vs S/R |
|---|---|---|---|---|---|---|
| f12e6fb | 26275 | 1419 | 1506 | 1023 | -6.1% | 27.9% |
| 02aae79 | 18190 | 1016 | 870 | 758 | 14.4% | 25.4% |
| 03435c2 | 286 | 1118 | 245 | 239 | 78.1% | 78.6% |
| e21cc44 | 174 | 58 | 50 | 50 | 13.8% | 13.8% |
| total | 44925 | 3611 | 2671 | 2070 | 26.0% | 42.7% |

- With added files (same cost in every arm): line 14.3%, floor 23.5%.
- Without 03435c2 (one file, mostly deletion): line 2.7%, floor 26.6%.
- (4f60e3d modifies no TS file.)

## Reading, against the pre-registered rule
- The floor is above 30% on modified files only because of one deletion-heavy commit. Without it, even the floor is under 30%.
- Line-level handles are under 30% in total and near zero without that commit.
- So on this data Gate B depends on edit mix and on sub-line handles. It is at high risk. The 30% threshold is unchanged.

## Limits
- 5 commits, 27 files: too small to generalise. The uncommitted diff is not included.
- "floor" assumes a free handle for any exact span; no real language has that. It is not a strict lower bound either:
  a different region split or encoding could cost less.
- "line" assumes any line block has a handle; real handles are syntax nodes.
- S/R windows are cheap but not proven optimal.
- Output only. The input cost of showing handles is not counted.
- o200k_base is a proxy tokenizer.

## Changes after the first run
Review found and fixed: (1) the S/R check skipped itself after a sequential-apply failure; S/R is now an atomic
multi-edit, always verified; (2) pointer arms paid JSON escaping when a block was cheaper; (3) only pointer arms
dropped the trailing newline; (4) neighbouring S/R windows were not merged when cheaper.
First run: line 26.7%, floor 43.2%. Final: 26.0%, 42.7%.
