// Part A data: function header (and doc comment, sometimes preceding code) -> body. Made by program only.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { Bpe, VOCAB } from "./bpe.ts";
import { T } from "./bugs.ts";

const root = join(import.meta.dir, "..");
const tok = Bpe.load(join(root, ".work/data/bpe.json"));
const files = readFileSync(join(root, ".work/data/manifest.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { split: string; file: string }).filter((f) => f.split === "train" && /\.tsx?$/.test(f.file) && !f.file.endsWith(".d.ts"));
const rows: Uint8Array[] = [], seen = new Set<string>();
for (const f of files) {
  const text = readFileSync(join(homedir(), ".bun/install/cache", f.file), "utf8");
  const source = ts.createSourceFile("x.ts", text, ts.ScriptTarget.Latest, true);
  for (const fn of source.statements) {
    if (!ts.isFunctionDeclaration(fn) || !fn.body || !fn.name || !fn.body.statements.length) continue;
    const start = fn.getStart(source), open = fn.body.getStart(source) + 1;
    const code = text.slice(start, fn.getEnd());
    if (code.length < 40 || code.length > 900 || seen.has(code)) continue;
    seen.add(code);
    const doc = (ts.getLeadingCommentRanges(text, fn.getFullStart()) ?? []).map((r) => text.slice(r.pos, r.end)).filter((s) => s.startsWith("/**")).at(-1);
    const withContext = createHash("sha1").update(code).digest()[0]! % 2 === 0;
    const before = withContext ? text.slice(Math.max(0, start - 600), start) : doc ? `${doc}\n` : "";
    const p = [VOCAB.end, ...tok.encode(before + text.slice(start, open))];
    const t = [...tok.encode(text.slice(open, fn.getEnd())), VOCAB.end];
    if (p.length + t.length > T + 1) continue;
    const ids = new Uint16Array(T + 1).fill(VOCAB.end), weight = new Uint8Array(T);
    ids.set([...p, ...t]);
    weight.fill(1, p.length - 1, p.length + t.length - 1);
    const row = new Uint8Array((T + 1) * 2 + T);
    row.set(new Uint8Array(ids.buffer));
    row.set(weight, (T + 1) * 2);
    rows.push(row);
  }
}
const out = new Uint8Array(rows.length * ((T + 1) * 2 + T));
rows.forEach((r, i) => out.set(r, i * r.length));
writeFileSync(join(root, ".work/data/functions-train.bin"), out);
console.log(`function rows ${rows.length}`);
