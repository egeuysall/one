# M1: Gate A and E0 (2026-11-27). Reproduce: `bun run trace --dir ~/.claude/projects`

Data: 77 local Claude Code log files, 74 sessions, 7,399 model steps after removing history copied by forks (7,792 before).
Processed locally; only aggregates saved (`aggregates.json`). Codex logs (1 file) not analysed. Token counts of content are
an o200k proxy; billed usage fields are as logged. Prices: `packages/config/src/prices.ts`.

## Terms checked before analysis (not legal advice)
- Anthropic consumer terms (effective 2025-10-08) and OpenAI terms (2026-01-01): inputs stay yours and output rights are assigned to you. No clause found against local statistics on your own files.
- Anthropic section 3 bars using the services to develop competing products, "including to develop or train any artificial intelligence or machine learning algorithms or models". OpenAI bars using Output to develop competing models.
  So: never train on these logs. The same Anthropic wording may also cover using Claude Code to build a competing model
  or its training pipeline. **Resolve before any training work.**

## Gate A: not passed
| cost share | DeepSeek sheet | frontier sheet |
|---|---|---|
| cached input / uncached / output | 46.7 / 27.0 / 26.3% | 63.7 / 18.4 / 17.9% |
| realistic saving, frozen capture fractions, all heuristics counted | 0.62% | 0.67% |
| ceiling if EVERY tool result and its replay cost nothing | 11.7% | 13.0% |

- Cost: **fail** (bar 25%). The ceiling needs no heuristic, so hand-checking cannot change it.
- Why category numbers are near zero: most reading went through shell commands (about half of tool-result tokens), which the
  read and reread rules cannot see. Duplicate file text through the Read tool: 76 tokens. This harness already avoids it.
- Time: **unmeasurable**. Logs give tool wall time (23.6 h, includes permission waits) but not model time. Per the brief,
  that half of the question moves to Gate C.
- Not covered by the frozen formula: savings from fewer steps, and shorter edit output. Output is 26% of cost here.
  The formula credits only the removed tokens, so it can understate a design that removes whole round trips.
- Heuristic precision was NOT hand-checked (samples would send log text to a hosted model if I read them). It does not affect the verdict.

## E0 (kill if <5x vs better baseline OR <2x vs ideal-cache append-only): inconclusive
| bound for compiled state | tokens | vs better baseline | vs ideal append-only |
|---|---|---|---|
| unattributed context is free | 5.0M | 6.0x (passes) | 4.4x (passes) |
| unattributed context must be encoded | 21.8M | 1.4x (fails) | 1.0x (fails) |

- 16.8M of 22.0M ideal-cache new tokens (77%) are not tool results or user messages: system prompt, tool listings and other
  injected context. The logs hold some of it as attachments, which this analyzer does not attribute.
- Both bounds also give the compiled arm zero ledger tokens, zero cache misses and no dependency fan-out.
- The real-cache baseline (30.0M) is 1.37x the ideal one (22.0M): cache misses alone.
- My planning prediction that E0 would fail by construction was too strong: it depends on what the unattributed text is.
- Frozen outcome "inconclusive" means E2-E4 do not start.
- Smallest next step (post-hoc, label it so): attribute attachment records by content hash, then rerun. No threshold changes.
- FLOP view: not computed here; the plan's section 10 table is illustrative only.

Follow-up (post-hoc): `../2026-11-27-e0-attribution/result.md`.
