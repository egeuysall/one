"""Do the PyTorch and Swift models give the same numbers for the same weights? Needs the built Swift program.
  uv run --with torch --with numpy python training/cloud/check_match.py
"""
import filecmp
import json
import os
import random
import subprocess
import sys
import tempfile

import torch

from model import Model, VOCAB, load_swift, save_swift

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../..")
lm = os.path.join(root, ".work/bin/lm")
folder = tempfile.mkdtemp(prefix="acts-match-")


def compare(label, model, weights):
    random.seed(7)
    items = [{"ids": [random.randrange(VOCAB - 1) for _ in range(n)], "tail": 40} for n in (60, 200, 500)]
    with open(os.path.join(folder, "in.json"), "w") as f:
        json.dump(items, f)
    subprocess.run([lm, "score", "--weights", weights, "--prompts", os.path.join(folder, "in.json"), "--out", os.path.join(folder, "out.json")], check=True)
    swift = json.load(open(os.path.join(folder, "out.json")))
    worst = 0.0
    model.eval()
    with torch.no_grad():
        for item, theirs in zip(items, swift):
            ids = torch.tensor([item["ids"]])
            logp = model(ids).log_softmax(-1)[0]
            n = item["tail"]
            mine = logp[-n - 1:-1].gather(1, ids[0, -n:, None]).mean().item()
            worst = max(worst, abs(mine - theirs))
            print(f"  {label}: length {len(item['ids']):3d}  pytorch {mine:.5f}  swift {theirs:.5f}")
    return worst


ok = True
trained = os.path.join(root, ".work/ckpt/writer/weights.bin")
model = load_swift(trained)
worst = compare("trained 10M", model, trained)
copy = os.path.join(folder, "copy.bin")
save_swift(model, copy)
same_file = filecmp.cmp(trained, copy, shallow=False)
print(f"trained 10M: worst difference {worst:.2e}; saved again byte for byte the same: {same_file}")
ok &= worst < 1e-3 and same_file
# A fresh 100M model, exported from PyTorch: the Swift program must read its size from the file.
torch.manual_seed(3)
big = Model("100m")
path = os.path.join(folder, "big.bin")
save_swift(big, path)
worst = compare("exported 100M", big, path)
print(f"exported 100M ({sum(p.numel() for p in big.parameters()) / 1e6:.1f}M parameters): worst difference {worst:.2e}")
ok &= worst < 1e-3
print("MATCH" if ok else "NO MATCH")
sys.exit(0 if ok else 1)
