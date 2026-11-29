# B0: how many output tokens could pointers save? (written before running)

Question: against a strong search-and-replace (S/R) format, what saving is possible on real kaibo edits?
This is an estimate to steer Gate B. It is not Gate B and cannot pass or fail it.

Disclosure: during planning a rough line-level character count was already seen
(42-49% old-text echo on committed changes, 24-34% including the uncommitted diff).

Data: modified .ts/.tsx files (not generated) in commits f12e6fb, 02aae79, 03435c2, e21cc44, 4f60e3d,
read from a clean local clone. The uncommitted diff is excluded: not yet approved.
Tokenizer: gpt-tokenizer o200k_base, a proxy for any particular model.

Arms, all counted as model output:
- rewrite: every changed file written out whole.
- sr: per change region, the shortest unique old substring (lexeme steps) and its replacement. Overlapping
  regions are merged. Each S/R program is applied and must reproduce the new file exactly.
- line: `replace @h` with the full new lines of each changed line block. Assumes a handle exists for any line block.
  This is optimistic: real handles are syntax nodes.
- floor: only the changed lexemes plus addressing. Assumes a free handle for ANY exact span. No language reaches this.

Region rule: lexeme diff inside each git line hunk; changes separated by fewer than 4 equal lexemes are one region.
Added and deleted files cost the same in sr/line/floor; totals are shown with and without added files.

Reading the result: if floor saves under 30% against sr on modified files, Gate B is out of reach for this data.
If floor is well above 30% but line is under, Gate B depends on sub-line handles (set, sub, class items).
