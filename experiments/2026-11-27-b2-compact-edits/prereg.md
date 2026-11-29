# B2 preregistration (written before the unseen repository was downloaded)

A new experiment with a new question. Gate B stays **failed** and is not re-scored.

Question: with the compact edit actions `put` and `cut` (and one-line `sub`), does the action language save output
tokens on edits it was not developed on, and is the saving due to **handles**?

## Seen before writing this (development data: kaibo)
20 old changes: 30.4% vs original strong S&R, 8.8% vs S&R with the same compact operations. All 64: 11.2% and 3.5%.

## Data
`honojs/hono` (MIT), full history of the default branch, as downloaded. Never looked at before.
Newest first, non-merge commits, modified (not added or renamed) non-generated .ts/.tsx files. Same eligibility as
Gate B: at least 50% of changed lines in hunks that replace or delete. Also excluded: files over 100,000 characters
or patches over 300 changed lines (converter cost). Candidates come from the newest commits until 400 eligible files
are collected. From those, sorted by sha256 of the id, the first 100. The first 20 of that order are the Gate-B-sized set.

## Rules
- Converter, executor and language are frozen at the hashes below. One run. No change afterwards counts for B2.
- **Pass** needs, on the 100: at least 90 reproduced byte for byte, and at least 30% fewer output tokens than
  **the better of the two S&R baselines** (the brief says the real bar is a good S&R format).
- Also reported: the same on the first 20, and the saving against the original S&R alone (labelled as not isolating handles).

## Frozen hashes
1f99aca8314ec598e6c6501e3eb9b036ea1c4bc3c672139e910415e10340d3db  packages/actions/src/convert.ts
2733bac3868cbe0556373786787ff1f3a8fe9cd79e878d6a7adff85e704d6fbf  packages/actions/src/diff.ts
9f2d8304461f581705147cd8ee9de19a21781c5594efbd77efce12ba9268e2bc  packages/actions/src/executor.ts
67fae9750d316af803f805be7833fdf87670a7c77a89eb0f7a702330d8f9d62a  packages/actions/src/language.ts
783e3184b9a7c74bfd32a7cd5c61836262daf7dfec5624b7ec27b7ade6c604f8  packages/pointers/src/items.ts
76d359dbe9faa3ecb02c6f4e55e7b6ff4a94ebdc4bb1e6ff25a86045ee004186  packages/pointers/src/tracker.ts
e0a05f35d76b40051944fbb20faa944fc74d804388b54837c82b52c5b2613e05  scripts/b2.ts
