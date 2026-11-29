// Collects licensed TypeScript from the local Bun cache, trains a byte-level BPE, writes uint16 token files.
// Local only. Nothing is downloaded. Output goes to .work/data (gitignored).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { collect } from "./corpus.ts";
import { Bpe, trainBpe, VOCAB } from "./bpe.ts";

const out = join(import.meta.dir, "..", ".work", "data");
mkdirSync(out, { recursive: true });
const files = collect(join(homedir(), ".bun/install/cache"));
const train = files.filter((f) => !f.val), val = files.filter((f) => f.val);
console.log(`files ${files.length}, packages ${new Set(files.map((f) => f.pkg)).size}, train ${train.length}, val ${val.length}`);

const tokenizerFile = join(out, "bpe.json");
// Every k-th training file, so the merge statistics cover many packages.
const sample: string[] = [];
let bytes = 0;
for (let i = 0; bytes < 12_000_000 && i < train.length; i++) { const f = train[(i * 7919) % train.length]!; const t = readFileSync(f.path, "utf8"); sample.push(t); bytes += t.length; }
const bpe = existsSync(tokenizerFile) ? Bpe.load(tokenizerFile) : new Bpe(trainBpe(sample));
bpe.save(tokenizerFile);

for (const [name, list] of [["train", train], ["val", val]] as const) {
  const chunks: Uint16Array[] = [];
  let total = 0;
  for (const f of list) { const ids = Uint16Array.from([...bpe.encode(readFileSync(f.path, "utf8")), VOCAB.end]); chunks.push(ids); total += ids.length; }
  const all = new Uint16Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  writeFileSync(join(out, `${name}.bin`), new Uint8Array(all.buffer));
  console.log(`${name}: ${total} tokens`);
}
writeFileSync(join(out, "manifest.jsonl"), files.map((f) => JSON.stringify({ pkg: f.pkg, version: f.version, license: f.license, split: f.val ? "val" : "train", sha1: f.sha1, file: f.path.split("/install/cache/")[1] })).join("\n") + "\n");
