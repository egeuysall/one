"""The base model of training/swift/Net.swift, written in PyTorch with the same weight names, so a checkpoint moves
between the two. `check_match.py` verifies that both give the same numbers."""
import json
import struct

import torch
import torch.nn.functional as F

VOCAB = 8192
# (width, feed-forward width, layers). Heads are 64 wide. Same table as SIZES in Net.swift.
SIZES = {"test": (128, 256, 2), "10m": (256, 680, 11), "30m": (384, 1024, 17), "100m": (640, 1704, 19)}


def shapes(size):
    d, ff, layers = SIZES[size] if isinstance(size, str) else size
    out = [("embed", (VOCAB, d))]
    for i in range(layers):
        out.append((f"l{i}.n1", (d,)))
        out += [(f"l{i}.att.{k}", (d, d)) for k in "qkvo"]
        out.append((f"l{i}.n2", (d,)))
        out += [(f"l{i}.ff.up", (d, ff)), (f"l{i}.ff.gate", (d, ff)), (f"l{i}.ff.down", (ff, d))]
    out.append(("final.norm", (d,)))
    return out


class Model(torch.nn.Module):
    def __init__(self, size, recompute=False):
        super().__init__()
        self.size = SIZES[size] if isinstance(size, str) else tuple(size)
        self.d, self.ff, self.layers = self.size
        self.heads = self.d // 64
        self.recompute = recompute
        self.w = torch.nn.ParameterDict()
        for name, shape in shapes(self.size):
            if len(shape) == 1:
                value = torch.ones(shape)
            else:
                std = 0.02
                if name.endswith(".att.o") or name.endswith(".ff.down"):
                    std = 0.02 / (2 * self.layers) ** 0.5
                value = torch.randn(shape) * std
            # ParameterDict keys cannot contain dots.
            self.w[name.replace(".", "/")] = torch.nn.Parameter(value)
        self.rope_cache = None

    def p(self, name):
        return self.w[name.replace(".", "/")]

    def norm(self, name, x):
        scale = torch.rsqrt(x.float().pow(2).mean(-1, keepdim=True) + 1e-6)
        return (x.float() * scale).type_as(x) * self.p(name).type_as(x)

    def rope(self, length, device):
        if self.rope_cache is None or self.rope_cache[0].shape[0] < length or self.rope_cache[0].device != device:
            half = 32
            t = torch.arange(max(length, 1024), device=device, dtype=torch.float32)
            freq = torch.pow(10000.0, -torch.arange(half, device=device, dtype=torch.float32) / half)
            angle = torch.outer(t, freq)
            self.rope_cache = (angle.cos(), angle.sin())
        return self.rope_cache[0][:length], self.rope_cache[1][:length]

    def rotate(self, x, cos, sin):
        a, b = x[..., :32], x[..., 32:]
        cos, sin = cos.type_as(x), sin.type_as(x)
        return torch.cat([a * cos - b * sin, a * sin + b * cos], dim=-1)

    def block(self, i, x, cos, sin):
        batch, length, _ = x.shape
        h = self.norm(f"l{i}.n1", x)
        q, k, v = ((h @ self.p(f"l{i}.att.{n}").type_as(h)).view(batch, length, self.heads, 64).transpose(1, 2) for n in "qkv")
        a = F.scaled_dot_product_attention(self.rotate(q, cos, sin), self.rotate(k, cos, sin), v, is_causal=True)
        x = x + a.transpose(1, 2).reshape(batch, length, self.d) @ self.p(f"l{i}.att.o").type_as(x)
        h = self.norm(f"l{i}.n2", x)
        gate = h @ self.p(f"l{i}.ff.gate").type_as(h)
        up = h @ self.p(f"l{i}.ff.up").type_as(h)
        return x + (gate * torch.sigmoid(gate) * up) @ self.p(f"l{i}.ff.down").type_as(h)

    def hidden(self, ids):
        x = F.embedding(ids, self.p("embed"))
        cos, sin = self.rope(ids.shape[1], ids.device)
        for i in range(self.layers):
            if self.recompute and self.training:
                x = torch.utils.checkpoint.checkpoint(self.block, i, x, cos, sin, use_reentrant=False)
            else:
                x = self.block(i, x, cos, sin)
        return self.norm("final.norm", x)

    def forward(self, ids, labels=None):
        h = self.hidden(ids)
        logits = h @ self.p("embed").t().type_as(h)
        if labels is None:
            return logits
        return F.cross_entropy(logits.reshape(-1, VOCAB).float(), labels.reshape(-1))


# Checkpoint format of the Swift program: u32 header length, JSON [[name, count]], then raw float32.
def save_swift(model, path):
    entries = [(name, model.p(name).detach().float().cpu().numpy().astype("<f4")) for name, _ in shapes(model.size)]
    header = json.dumps([[name, int(a.size)] for name, a in entries], separators=(",", ":")).encode()
    with open(path, "wb") as f:
        f.write(struct.pack("<I", len(header)))
        f.write(header)
        for _, a in entries:
            f.write(a.tobytes(order="C"))


def load_swift(path):
    import numpy as np

    with open(path, "rb") as f:
        data = f.read()
    length = struct.unpack("<I", data[:4])[0]
    header = json.loads(data[4:4 + length])
    at, values = 4 + length, {}
    for name, count in header:
        values[name] = np.frombuffer(data, dtype="<f4", count=count, offset=at).copy()
        at += count * 4
    d = values["embed"].size // VOCAB
    size = (d, values["l0.ff.up"].size // d, sum(1 for n in values if n.startswith("l") and n.endswith(".n1")))
    model = Model(size)
    with torch.no_grad():
        for name, shape in shapes(size):
            model.p(name).copy_(torch.from_numpy(values[name]).reshape(shape))
    return model
