# 100M: measurements before any long run (2026-11-30)

Owner's decisions: 100M parameters, 1 billion training tokens, no The Stack for this model, documented code from
well-maintained open-source repos, quantization after training. (The finished 10M `writer-stack` did use The Stack.)
No long run has started. Nothing new was downloaded.

## Training speed on this Mac (M4 Pro, 16 GPU cores, 24 GB). Short runs, 15 to 45 steps.
GPU 97 to 99% busy during 100M steps.
| batch x tokens | tokens/s | peak memory |
|---|---|---|
| 8 x 512 | 4,800 to 5,060 | 11.6 to 11.8 GB |
| 16 x 256 | 4,933 | 10.8 GB |
| 10 x 512 | 4,641 | 14.6 GB |
| 6 x 512 | 4,737 | 9.8 GB |
| 4 x 512 | 4,730 | 8.2 GB |
| 16 x 512 | stalled (38 s/step) | 20.2 GB |
10M at 12 x 1024: about 24,500 tokens/s. 1B tokens at 100M: about 55 hours if the speed holds.

Tried, not kept: 16-bit matrix products (100M 6% faster; 10M 40% slower, more memory, worse loss after 40 steps);
one large matrix product instead of batched ones (4% slower).

## Data from well-maintained repos
`repos.json`: GitHub's license and TypeScript size for 77 well-known repos. 56 are permissive, pushed since May 2026
and not held out: about 1,014 MB of TypeScript, roughly 312M tokens before any filtering (3.25 bytes per token).
Licenses GitHub could not classify were left out. Per-folder licenses are not checked.

## Rented GPU (published figures, not measured with our code)
llm.c, 124M, one A100 40GB: about 178k tokens/s (karpathy/llm.c discussion 481).
NanoGPT speedrun worklog, 124M, two RTX 4090: 187k to 221k tokens/s.
RunPod, 2026-11: RTX 4090 $0.34 community, $0.89 secure per hour; A100 PCIe $1.19 and $2.09.
At about 100k tokens/s on one 4090, 1B tokens is about 3 hours. Needs a PyTorch trainer and a weight export that is
checked to give the same outputs in the Swift writer.

## Data count (2026-11-30, after the owner approved the download)
56 repos fetched (TypeScript, licenses, setup files; 1.9 GB on disk). `commits.json` pins them, `data.json` has counts.
54 used (`fastify`, `typeorm`: no strict checking found). Held out: angular, redwoodjs/graphql, react-spectrum.
- Fully documented examples: 54,997 of 307,190 functions, **19.8M training tokens** (0.43M held out). Median 275 tokens,
  21% over 512; vscode is 24% of the total.
- All files passing the same filters, documented or not: about **127M tokens** (sampled estimate, training repos).
**Short of the 200M suggested minimum.** At 19.8M, 1B tokens is about 50 passes; the trainer refuses above 6.
Limits of the filter: "useful comment" is a word-count and restatement rule, not a check that the comment is true;
"tests" and "strict" are per repo; folder licenses are checked only where a folder has its own license file.

## Second batch and two stages (2026-11-30, owner approved: more repos, at most 5 passes, about $10 for training)
180 more repos added (236 in all, all fetched; 3.9 GB). New ones: 2,000+ stars, **created before 2023** (stars alone put
brand-new projects on top), pushed since June 2026, permissive main license. Left out by hand: deliberately insecure
code, a piracy app, renamed copies. 25 repos failed the tests or strict-checking requirement; 211 used.
Example, demo, sample, playground, registry, snippet, codemod and mock folders are skipped (found by auditing).
| set | different training tokens | held-out tokens | planned | passes |
|---|---|---|---|---|
| general (whole files) | 243.8M | 3.5M | 1,000M | 4.1 |
| docs (fully documented) | 45.6M (127,732 examples) | 0.41M | 140M | 3.1 |
Audit of 4,000 random general files: all start with their path; 0% test, fixture or vendored paths, 0% generated
headers, 0 matches for common key formats (not a full secret scan). 45% have a doc comment. No held-out repo or
hono/kaibo in the documented training set. vscode is 12% of general.
Not done: general files are not filtered by yardstick function names (only the documented set is); the tokenizer is
the old one, built from the first local corpus.
