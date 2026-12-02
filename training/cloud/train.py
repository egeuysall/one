"""Pretraining on a rented NVIDIA GPU (also runs on CPU for a smoke test).

  python train.py --data data --out run --benchmark 5 --price 0.89      # 5 minute speed and cost check
  python train.py --data data --out run --tokens 1e9 --price 0.89 --max-hours 8 --stop-when-done

The data folder holds train.bin and val.bin: little-endian uint16 token ids. A stopped run continues from the last
checkpoint when started again with the same --out.
"""
import argparse
import contextlib
import json
import math
import os
import subprocess
import time

import numpy as np
import torch

from model import Model, load_swift, save_swift


def arguments():
    a = argparse.ArgumentParser()
    a.add_argument("--data", required=True)
    a.add_argument("--out", required=True)
    a.add_argument("--size", default="100m")
    a.add_argument("--tokens", type=float, default=1e9, help="training tokens in all, repeats included")
    a.add_argument("--batch", type=int, default=64)
    a.add_argument("--seq", type=int, default=512)
    a.add_argument("--accumulate", type=int, default=4)
    a.add_argument("--lr", type=float, default=6e-4)
    a.add_argument("--recompute", action="store_true", help="less memory, somewhat slower")
    a.add_argument("--price", type=float, default=0.0, help="dollars an hour, to show cost")
    a.add_argument("--max-hours", type=float, default=0.0, help="stop and save after this long, whatever happens")
    a.add_argument("--max-passes", type=float, default=5.0, help="refuse to repeat the data more often than this")
    a.add_argument("--mix", action="append", default=[], metavar="FOLDER=SHARE[:EARLIER]",
                   help="also draw this share of the windows from FOLDER/train.bin; EARLIER is how many passes it already had")
    a.add_argument("--init", help="start from these weights (a weights.bin from an earlier stage)")
    a.add_argument("--benchmark", type=float, default=0.0, help="minutes: measure speed, print the estimate, exit")
    a.add_argument("--stop-when-done", action="store_true", help="stop this RunPod machine after saving")
    a.add_argument("--save-minutes", type=float, default=15.0)
    return a.parse_args()


class Tokens:
    def __init__(self, path, seq):
        self.data = np.memmap(path, dtype="<u2", mode="r")
        self.seq = seq
        if len(self.data) < seq + 2:
            raise SystemExit(f"{path} is too small")

    def batch(self, step, count, device):
        # The windows depend only on the step, so a resumed run sees what an unbroken one would have.
        rng = np.random.default_rng(1_000_003 * (step + 1))
        starts = rng.integers(0, len(self.data) - self.seq - 1, size=count)
        both = np.stack([np.asarray(self.data[s:s + self.seq + 1], dtype=np.int64) for s in starts])
        t = torch.from_numpy(both)
        if device.type == "cuda":
            t = t.pin_memory().to(device, non_blocking=True)
        return t[:, :-1], t[:, 1:]


class Mixed:
    """Windows from several token files. Each window picks its file by share, from the same per-step generator."""

    def __init__(self, main, others, seq):
        self.streams = [main] + [Tokens(os.path.join(folder, "train.bin"), seq) for folder, _, _ in others]
        extra = [share for _, share, _ in others]
        if any(share <= 0 for share in extra) or sum(extra) >= 1:
            raise SystemExit("each --mix share must be above 0 and they must add up to less than 1")
        self.shares = [1 - sum(extra)] + extra
        self.earlier = [0.0] + [earlier for _, _, earlier in others]
        self.seq = seq

    def passes(self, tokens):
        """For each file: how many times it will have been repeated, counting any earlier run."""
        return [earlier + tokens * share / len(stream.data) for stream, share, earlier in zip(self.streams, self.shares, self.earlier)]

    def batch(self, step, count, device):
        rng = np.random.default_rng(1_000_003 * (step + 1))
        which = rng.choice(len(self.streams), size=count, p=self.shares)
        both = []
        for w in which:
            data = self.streams[w].data
            s = rng.integers(0, len(data) - self.seq - 1)
            both.append(np.asarray(data[s:s + self.seq + 1], dtype=np.int64))
        t = torch.from_numpy(np.stack(both))
        if device.type == "cuda":
            t = t.pin_memory().to(device, non_blocking=True)
        return t[:, :-1], t[:, 1:]


def parse_mix(text):
    folder, _, rest = text.partition("=")
    share, _, earlier = rest.partition(":")
    if not folder or not share:
        raise SystemExit(f"--mix needs FOLDER=SHARE, not {text}")
    return folder, float(share), float(earlier or 0)


def rate(step, total, peak):
    warm = min(1000, total // 20 + 1)
    if step < warm:
        return peak * (step + 1) / warm
    progress = (step - warm) / max(1, total - warm)
    return peak * (0.1 + 0.45 * (1 + math.cos(math.pi * min(1.0, progress))))


def save(path, model, optimizer, step, config):
    torch.save({"model": model.state_dict(), "optimizer": optimizer.state_dict(), "step": step, "config": config}, path + ".tmp")
    os.replace(path + ".tmp", path)


def stop_machine():
    pod = os.environ.get("RUNPOD_POD_ID")
    if not pod:
        print("no RunPod machine id: stop it yourself", flush=True)
        return
    # Stopping ends the GPU charge. Storage is still billed until the machine is terminated.
    subprocess.run(["runpodctl", "stop", "pod", pod], check=False)


def main():
    args = arguments()
    os.makedirs(args.out, exist_ok=True)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    cuda = device.type == "cuda"
    if cuda:
        torch.set_float32_matmul_precision("high")
        torch.backends.cuda.matmul.allow_tf32 = True
    train = Tokens(os.path.join(args.data, "train.bin"), args.seq)
    val = Tokens(os.path.join(args.data, "val.bin"), args.seq)

    per_step = args.batch * args.seq * args.accumulate
    total = max(1, int(args.tokens // per_step))
    others = [parse_mix(m) for m in args.mix]
    if others:
        train = Mixed(train, others, args.seq)
        each = train.passes(args.tokens)
        for folder, share, passed, stream in zip([args.data] + [o[0] for o in others], train.shares, each, train.streams):
            print(f"{folder}: {len(stream.data) / 1e6:.1f} million different tokens, {share:.1%} of the windows, {passed:.2f} passes in all", flush=True)
        passes = max(each)
        different = sum(len(stream.data) for stream in train.streams)
    else:
        passes = args.tokens / len(train.data)
        different = len(train.data)
        print(f"{different / 1e6:.0f} million different tokens, {args.tokens / 1e9:.2f} billion to train: {passes:.1f} passes", flush=True)
    if passes > args.max_passes * 1.001 and not args.benchmark:
        raise SystemExit(f"that repeats the data more than {args.max_passes:g} times, which invites memorizing. add data or lower --tokens")

    torch.manual_seed(1)
    model = Model(args.size, recompute=args.recompute).to(device)
    if args.init:
        earlier = load_swift(args.init)
        if earlier.size != model.size:
            raise SystemExit(f"{args.init} is a different size from --size {args.size}")
        model.load_state_dict(earlier.state_dict())
        print(f"starting from {args.init}", flush=True)
    parameters = sum(p.numel() for p in model.parameters())
    decay = [p for n, p in model.w.items() if p.dim() == 2 and n != "embed"]
    rest = [p for n, p in model.w.items() if not (p.dim() == 2 and n != "embed")]
    optimizer = torch.optim.AdamW([{"params": decay, "weight_decay": 0.1}, {"params": rest, "weight_decay": 0.0}], lr=args.lr, betas=(0.9, 0.95), eps=1e-8, fused=cuda)

    checkpoint = os.path.join(args.out, "checkpoint.pt")
    config = {"size": args.size, "seq": args.seq, "batch": args.batch, "accumulate": args.accumulate, "tokens": args.tokens, "lr": args.lr, "train_tokens": different, "init": bool(args.init), **({"mix": args.mix} if args.mix else {})}
    start = 0
    if os.path.exists(checkpoint) and not args.benchmark:
        state = torch.load(checkpoint, map_location=device, weights_only=True)
        if state["config"] != config:
            raise SystemExit(f"the checkpoint was made with other settings: {state['config']}")
        model.load_state_dict(state["model"])
        optimizer.load_state_dict(state["optimizer"])
        start = state["step"]
        print(f"continuing from step {start}", flush=True)

    forward = torch.compile(model) if cuda else model
    precision = torch.autocast("cuda", dtype=torch.bfloat16) if cuda else contextlib.nullcontext()
    print(f"{parameters / 1e6:.1f}M parameters on {torch.cuda.get_device_name() if cuda else 'CPU'}; {total} steps of {per_step} tokens", flush=True)

    began = last_save = last_log = time.time()
    done_since_log, loss_since_log, measured_from, measured_tokens = 0, 0.0, None, 0
    log = open(os.path.join(args.out, "log.jsonl"), "a")
    step = start
    while step < total:
        for group in optimizer.param_groups:
            group["lr"] = rate(step, total, args.lr)
        optimizer.zero_grad(set_to_none=True)
        step_loss = 0.0
        for part in range(args.accumulate):
            ids, labels = train.batch(step * args.accumulate + part, args.batch, device)
            with precision:
                loss = forward(ids, labels) / args.accumulate
            loss.backward()
            step_loss += loss.item()
        if not math.isfinite(step_loss):
            raise SystemExit(f"loss is not finite at step {step}. the last checkpoint is kept")
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        optimizer.step()
        step += 1
        done_since_log += per_step
        loss_since_log += step_loss
        now = time.time()
        # The first minute is compiling, so it is left out of the speed.
        if measured_from is None and now - began > min(60.0, args.benchmark * 20 or 60.0):
            measured_from = now
        elif measured_from is not None:
            measured_tokens += per_step
        if now - last_log > 30 or step == total:
            steps = done_since_log // per_step
            speed = done_since_log / (now - last_log)
            left = (total - step) * per_step / speed / 3600
            entry = {"step": step, "loss": loss_since_log / steps, "tokens_per_s": round(speed), "hours_left": round(left, 2), "cost_left": round(left * args.price, 2)}
            print(json.dumps(entry), flush=True)
            log.write(json.dumps(entry) + "\n")
            log.flush()
            done_since_log, loss_since_log, last_log = 0, 0.0, now
        if args.benchmark and now - began > args.benchmark * 60 and measured_tokens:
            speed = measured_tokens / (now - measured_from)
            hours = args.tokens / speed / 3600
            print(f"BENCHMARK {speed:,.0f} tokens a second. {args.tokens / 1e9:.2f} billion tokens: {hours:.1f} hours" + (f", ${hours * args.price:.2f} at ${args.price}/hour" if args.price else ""))
            return
        if not args.benchmark and now - last_save > args.save_minutes * 60:
            save(checkpoint, model, optimizer, step, config)
            last_save = now
        if args.max_hours and (now - began) / 3600 > args.max_hours:
            print(f"time limit of {args.max_hours} hours reached at step {step}", flush=True)
            break

    if args.benchmark:
        return
    save(checkpoint, model, optimizer, step, config)
    save_swift(model, os.path.join(args.out, "weights.bin"))
    model.eval()
    with torch.no_grad(), precision:
        losses = [forward(*val.batch(10_000_000 + i, args.batch, device)).item() for i in range(20)]
    print(f"saved step {step} of {total}. validation loss {sum(losses) / len(losses):.4f}", flush=True)


if __name__ == "__main__":
    args = arguments()
    try:
        main()
    finally:
        if args.stop_when_done:
            stop_machine()
