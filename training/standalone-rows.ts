// Rows for `lm finetune` from standalone documented functions: bun training/standalone-rows.ts
// A row is 513 little-endian uint16 tokens, then 512 bytes of loss weight (1 on real tokens, 0 on padding).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { VOCAB } from "./bpe.ts";
import { CHAT } from "./chat-tasks.ts";
import { bpe } from "./complete.ts";
import { standalone } from "./standalone.ts";
import { YARD } from "./yard-tasks.ts";

const T = 512;

/** Fills rows with whole functions, each preceded by the end token, which is how a prompt starts. */
export function pack(examples: number[][], length = T + 1): { ids: number[]; real: number }[] {
  const rows: { ids: number[]; real: number }[] = [];
  let row: number[] = [];
  const close = () => {
    if (!row.length) return;
    row.push(VOCAB.end);
    rows.push({ ids: [...row, ...Array(Math.max(0, length - row.length)).fill(VOCAB.end)].slice(0, length), real: Math.min(row.length, length) });
    row = [];
  };
  for (const example of examples) {
    // One end token before it, and room for the one that closes the row.
    if (example.length + 2 > length) continue;
    if (row.length + example.length + 2 > length) close();
    row.push(VOCAB.end, ...example);
  }
  close();
  return rows;
}

if (import.meta.main) {
  const root = join(import.meta.dir, "..");
  const taken = new Set([...YARD, ...CHAT].map((t) => t.id).concat("initials", "sumPrices", "longestWord", "isPalindrome", "countAdults", "greeting"));
  const tok = bpe(), seen = new Set<string>(), examples: number[][] = [];
  let excluded = 0;
  for (const line of readFileSync(join(root, ".work/data/docs/examples.jsonl"), "utf8").split("\n")) {
    if (!line) continue;
    const r = JSON.parse(line) as { split: string; text: string };
    if (r.split !== "train") continue;
    const s = standalone(r.text);
    if (!s) continue;
    const key = s.text.slice(s.text.indexOf("*/") + 2).replace(/\s+/g, "");
    if (seen.has(key)) continue;
    seen.add(key);
    if (taken.has(s.name)) { excluded++; continue; }
    examples.push(tok.encode(s.text));
  }
  // A fixed shuffle, so neighbours in a row do not come from one repo.
  let state = 5;
  const order = examples.map((e) => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return [state, e] as const; }).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  const rows = pack(order);
  const out = Buffer.alloc(rows.length * ((T + 1) * 2 + T));
  let at = 0, real = 0;
  for (const row of rows) {
    for (const id of row.ids) at = out.writeUInt16LE(id, at);
    // Weight i belongs to predicting token i + 1.
    for (let i = 0; i < T; i++) at = out.writeUInt8(i + 1 < row.real ? 1 : 0, at);
    real += row.real;
  }
  writeFileSync(join(root, ".work/data/standalone.rows"), out);
  console.log(`${examples.length} functions (${excluded} left out for their names), ${rows.length} rows, ${real} real tokens. 3 passes at batch 8: ${Math.ceil((rows.length * 3) / 8)} steps`);
}
