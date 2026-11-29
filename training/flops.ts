// Computed FLOPs (multiply-add = 2) per 256-token target window, forward only, and paired per-batch differences.
// Teacher-forced, full recompute: no KV cache and no latent cache. Norms, softmax, activations and embedding lookup are left out.
import { readFileSync, writeFileSync } from "node:fs";
const D = 256, FF = 680, V = 8192, CTX = 768, TGT = 256, NODES = 8, LEN = 96, M = 4, SLOTS = 64;
/** Attention from tq queries to tk keys: four d x d projections and the score and value products. */
export const attn = (tq: number, tk: number) => 2 * D * D * (2 * tq + 2 * tk) + 4 * tq * tk * D;
export const ffn = (t: number) => 2 * 3 * D * FF * t;
const self = (t: number, causal: boolean) => (causal ? attn(t, t) - 2 * t * t * D : attn(t, t)) + ffn(t);
const head = (t: number) => 2 * D * V * t;
const baseAll = (t: number) => 11 * self(t, true);
const encoder = NODES * (4 * self(LEN, false) + attn(M, LEN));
const composer = 2 * (attn(SLOTS, NODES * M) + self(SLOTS, false));
const decoder = 3 * (self(TGT, true) + attn(TGT, SLOTS));

export const flops = {
  baseFull: baseAll(CTX + TGT) + head(TGT),
  baseNoContext: baseAll(TGT) + head(TGT),
  compiled: encoder + composer + decoder + head(TGT),
  compiledIfLatentsCached: composer + decoder + head(TGT),
};

if (import.meta.main) {
  const dir = "experiments/2026-11-28-m6-from-scratch";
  const read = (m: string) => JSON.parse(readFileSync(`${dir}/eval-${m}.json`, "utf8"));
  const base = read("base"), compiled = read("compiled");
  const paired = (a: number[], b: number[]) => {
    const d = a.map((x, i) => x - b[i]!);
    const mean = d.reduce((s, x) => s + x, 0) / d.length;
    const se = Math.sqrt(d.reduce((s, x) => s + (x - mean) ** 2, 0) / (d.length - 1) / d.length);
    return { batches: d.length, meanBits: mean, ci95: [mean - 1.96 * se, mean + 1.96 * se] };
  };
  const out = {
    note: "Positive meanBits means the first one is worse. CI over 64 validation batches of 8 windows; one training seed.",
    swappedMinusFullLatents: paired(compiled.swappedLatents.perBatch, compiled.fullContext.perBatch),
    compiledMinusBaseNoContext: paired(compiled.fullContext.perBatch, base.noContext.perBatch),
    compiledMinusBaseFull: paired(compiled.fullContext.perBatch, base.fullContext.perBatch),
    baseNoContextMinusFull: paired(base.noContext.perBatch, base.fullContext.perBatch),
    gflops: Object.fromEntries(Object.entries(flops).map(([k, v]) => [k, v / 1e9])),
    msPerBatchOf8: { baseFull: base.fullContext.msPerBatch, baseNoContext: base.noContext.msPerBatch, compiled: compiled.fullContext.msPerBatch },
  };
  writeFileSync(`${dir}/compare.json`, JSON.stringify(out, null, 2) + "\n");
  console.log(JSON.stringify(out, null, 2));
}
