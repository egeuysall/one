# Gate B: FAIL (2026-11-27). Reproduce: `bun run replay`

| | preregistered 20 | all 64 candidates (unfiltered) |
|---|---|---|
| reproduced byte for byte | 20/20 (bar 18) | 64/64 |
| silent pointer errors | 0 observed (bytes verified; see M3) | 0 |
| output tokens: actions / strong S&R / whole rewrite | 3712 / 3872 / 48594 | 13619 / 13741 / 155349 |
| **saving vs strong S&R** | **4.1%** (bar 30%) | 0.9% |
| median per change | 7.7% | 5.1% |
| saving vs whole rewrite | 92.4% | 91.2% |
| share of action tokens in file-level `sub` (same as text editing) | 33.4% | 29.0% |

- The one deletion-heavy change (03435c2) saves little here (1058 vs 1118) although B0's idealised handles saved 79% on it:
  no single syntax node covered what was deleted.
- Showing handles costs input: labelling every item in the 20 edited files is about 23.9k tokens against 47.5k of source
  (rough: 3 tokens per label). That is about +50% on reads. It would likely erase a 4% output saving.
- Rewrite is not the real comparison, as the brief said.

## Limits
- The converter sees the answer. A better converter could do somewhat better, so 4.1% is what THIS converter achieved,
  not a proven maximum of the language. B0's idealised floor on committed changes was 23.5-42.7% depending on mix.
- It never uses `rename`, `move` or `copy`, and the file-level unit hides cross-file renames, where the language
  plausibly does best. That is an untested hypothesis, not a result.
- 20 files from one repo, with 9 from uncommitted work. Token counts use an o200k proxy.
- Programs were not hand-written.

## What the failure means
The output-token advantage the brief expected is not there on this edit mix: new code dominates, and search-and-replace
with shortest anchors already echoes very little. Smallest honest change: drop "fewer output tokens" as a claim.
If anything is tried next, preregister a rename/move-heavy set as a NEW experiment with a new question, not a retry of B.
Recommendation: stop the language as a cost lever. Pointers remain useful as a safety property.
