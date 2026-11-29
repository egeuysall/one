# Gate B preregistration (written before the converter was run)

Rule (frozen in config): at least 18 of 20 changes reproduced byte for byte, 0 silent pointer errors,
at least 30% fewer total output tokens than strong search-and-replace.

- Unit: one modified, non-generated .ts/.tsx file in one source (a commit, or the uncommitted diff). This is mechanical,
  not a "logical change": cross-file renames therefore are not exercised here.
- Candidates: 5 non-initial kaibo commits plus the tracked, modified source files of the uncommitted diff (read only).
- Eligible: at least 50% of changed lines sit in hunks that replace or delete existing lines.
- Selection: eligible, sorted by sha256 of the id, first 20. IDs and content hashes are in `changes.json`.
- Disclosed: B0 had already been run on the committed files. 30% is unchanged.
- Baselines: strong atomic search-and-replace (as in B0) and whole-file rewrite. Tokenizer o200k_base (proxy).
  Handles in the pointer programs are counted as `@123`. Read and open calls are excluded for every arm.
- Programs are produced by a converter, not by hand. The converter sees the final file, so it is an oracle for what
  a perfect model could write, not evidence that any model will.
- Also reported: the same totals over every candidate (unfiltered), raw file-level fallback share, per-change median.
