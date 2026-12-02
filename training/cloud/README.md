# Training on a rented GPU

Only public open-source code is uploaded: token files and the two Python files. No keys, no project code of yours.

## Before renting (on the Mac, free)
```bash
python3 -I training/fetch_repos.py experiments/2026-11-30-100m/repos.json
bun training/documented.ts
uv run --with torch --with numpy python training/cloud/check_match.py     # must print MATCH
tar -czf .work/cloud-upload.tar.gz -C training/cloud model.py train.py -C ../../.work/data general/train.bin general/val.bin docs/train.bin docs/val.bin
```

## On the machine (RunPod, one RTX 4090, a PyTorch 2.x template, 30 GB disk)
```bash
tar -xzf cloud-upload.tar.gz && pip install numpy
python train.py --data general --out stage1 --benchmark 5 --price 0.89
```
Read the BENCHMARK line. Go on only if the hours and cost are acceptable (the owner's budget is about $10 in all).
Then, inside `tmux` so it survives a dropped connection. **Stage 1** learns general code from whole quality files,
**stage 2** continues from it on fully documented examples only:
```bash
python train.py --data general --out stage1 --tokens 1e9 --price 0.89 --max-hours 7
```
```bash
python train.py --data docs --out stage2 --init stage1/weights.bin --tokens 1.4e8 --lr 2e-4 --price 0.89 --max-hours 2 --stop-when-done
```
- Current data: 243.8M different general tokens (4.1 passes in stage 1), 45.6M documented (3.1 passes in stage 2).
- It refuses to repeat the data more than 5 times (`--max-passes`).
- It saves every 15 minutes. The same command continues a stopped run. Stage 1 has no `--stop-when-done`, so run stage 2 right after it.
- `--max-hours` caps the time: 7 + 2 hours at $0.89 is $8.01 of GPU time, plus storage and the time before and after.
- `--stop-when-done` ends the GPU charge. **Storage is still billed until you terminate the machine.** Download
  `stage2/weights.bin` and both `log.jsonl` files first, then terminate it.
- Add `--recompute` if it runs out of memory.

## Back on the Mac
`weights.bin` is in the format the Swift writer reads, and it detects the size from the file. The CPU writer has not
been timed or checked at 100M.

## What has been checked
On CPU with a tiny size: a run stopped twice and continued ends with the same weights as an unbroken one; the speed
check prints hours and cost; the repeat limit stops the run. PyTorch and Swift agree on a trained 10M checkpoint
(difference under 0.000005 in mean log probability, and re-saving it gives the same bytes) and on an untrained 100M
export. **Nothing has run on an NVIDIA GPU yet:** 16-bit math, compiling, fused AdamW and the shutdown command are
untested until the first rented benchmark.
