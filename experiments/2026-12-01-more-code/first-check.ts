// First look at the 100M weights on the Mac: held-out token scores and greedy code writing. Writes only into the scratchpad.
import { readFileSync, writeFileSync } from "node:fs";
import ts from "/Users/egeuysal/Developer/tsact/node_modules/typescript";
import { VOCAB } from "/Users/egeuysal/Developer/tsact/training/bpe.ts";
import { bpe, closeFunction } from "/Users/egeuysal/Developer/tsact/training/complete.ts";

const root = "/Users/egeuysal/Developer/tsact";
const here = import.meta.dir;
const lm = `${root}/.work/bin/lm`;
const models = { stage1: `${root}/.work/ckpt/100m/stage1/weights-q8.bin`, stage2: `${root}/.work/ckpt/100m/stage3/weights-q8.bin` };
const tok = bpe();

type Row = { split: string; path: string; name: string; text: string; tokens: number };
const rows = readFileSync(`${root}/.work/data/docs/examples.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Row).filter((r) => r.split === "val");
let state = 7;
const next = (n: number) => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return Math.floor((state / 2 ** 32) * n); };
const shuffled = rows.map((r) => [next(1 << 30), r] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);

// A plain exported function after its doc comment. The prompt ends at the line that opens the body.
const cut = (r: Row) => {
  const m = /\*\/\n(export (?:async )?function [^\n]*\{\n)/.exec(r.text);
  if (!m) return null;
  const end = m.index + m[0].length;
  return { name: r.name, head: r.text.slice(0, end), signature: m[1]!, doc: r.text.slice(0, end), body: r.text.slice(end) };
};
const usable = shuffled.filter((r) => r.tokens <= 500).map(cut).filter((x) => x !== null);
const scoreSet = usable;
const writeSet = usable.filter((u) => tok.encode(u.body).length <= 100).slice(0, 80);
console.log(`held-out rows ${rows.length}, plain exported functions ${usable.length}; scoring ${scoreSet.length}, writing ${writeSet.length}`);

const run = (args: string[]) => {
  const t = performance.now();
  const r = Bun.spawnSync([lm, ...args], { stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString().slice(0, 600));
  return (performance.now() - t) / 1000;
};

writeFileSync(`${here}/score-in.json`, JSON.stringify(scoreSet.map((u) => {
  const head = [VOCAB.end, ...tok.encode(u.head)], body = tok.encode(u.body);
  return { ids: [...head, ...body], tail: body.length };
})));
const weightsOfTail = scoreSet.map((u) => tok.encode(u.body).length);
writeFileSync(`${here}/prompts.json`, JSON.stringify(writeSet.map((u) => [VOCAB.end, ...tok.encode(u.head)])));

const written: Record<string, (string | null)[]> = {};
for (const [label, weights] of Object.entries(models)) {
  const s1 = run(["score", "--weights", weights, "--prompts", `${here}/score-in.json`, "--out", `${here}/score-${label}.json`]);
  const scores = JSON.parse(readFileSync(`${here}/score-${label}.json`, "utf8")) as number[];
  const total = weightsOfTail.reduce((a, b) => a + b, 0);
  const loss = -scores.reduce((a, s, i) => a + s * weightsOfTail[i]!, 0) / total;
  console.log(`${label}: held-out body loss ${loss.toFixed(4)} per token over ${total} tokens (${s1.toFixed(1)} s)`);
  const s2 = run(["generate", "--weights", weights, "--prompts", `${here}/prompts.json`, "--max", "120", "--out", `${here}/gen-${label}.json`]);
  const outs = (JSON.parse(readFileSync(`${here}/gen-${label}.json`, "utf8")) as number[][]).map((ids) => tok.decode(ids));
  written[label] = outs.map((o, i) => closeFunction(writeSet[i]!.signature, o));
  const same = written[label]!.filter((code, i) => code && code.replace(/\s+/g, "") === (writeSet[i]!.signature + writeSet[i]!.body).replace(/\s+/g, "")).length;
  const made = outs.reduce((a, o) => a + tok.encode(o).length, 0);
  console.log(`${label}: ${written[label]!.filter(Boolean).length}/${writeSet.length} functions that parse, ${same} identical to the original. ${writeSet.length} prompts took ${s2.toFixed(1)} s (${made} tokens including anything after the function)`);
}
writeFileSync(`${here}/written-stage3.json`, JSON.stringify(writeSet.map((u, i) => ({ doc: u.doc, original: u.signature + u.body, stage1: written.stage1![i], stage2: written.stage2![i] })), null, 1));
void ts;
