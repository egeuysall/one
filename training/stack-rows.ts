// Comment-and-function training rows from The Stack, in the format `lm finetune` reads. Input: JSON lines from
// stack_extract.py on stdin. Output: .work/data/stack-functions.bin and a manifest with each function's source.
//   uv run --with pyarrow python -I training/stack_extract.py .work/data/stack/*.parquet | bun training/stack-rows.ts
import { createHash } from "node:crypto";
import { closeSync, openSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { Bpe, VOCAB } from "./bpe.ts";
import { T } from "./bugs.ts";
import { YARD } from "./yard-tasks.ts";

const root = join(import.meta.dir, "..");
/** Evaluation repositories must never be trained on. */
export const excludedRepo = (repo: string) => /(^|\/)(hono|kaibo)$/i.test(repo);
/** Stricter than asked: any function sharing a name with a yardstick task is left out. */
const taken = new Set(YARD.map((t) => t.id.toLowerCase()));
export const ROW_BYTES = (T + 1) * 2 + T;

export type Pair = { before: string; head: string; body: string; code: string; name: string };

/** Every top-level function worth learning from. Those with a doc comment keep it, since that is how the model is asked. */
export function pairsOf(text: string): Pair[] {
  if (text.length > 100_000 || !text.includes("function")) return [];
  const source = ts.createSourceFile("x.ts", text, ts.ScriptTarget.Latest, true);
  // A file that does not parse cleanly teaches broken code.
  if ((source as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics?.length) return [];
  return source.statements.flatMap((fn) => {
    if (!ts.isFunctionDeclaration(fn) || !fn.body || !fn.name || !fn.body.statements.length || taken.has(fn.name.text.toLowerCase())) return [];
    const start = fn.getStart(source), open = fn.body.getStart(source) + 1;
    const code = text.slice(start, fn.getEnd());
    if (code.length < 30 || code.length > 600 || /\bTODO\b|not implemented/i.test(code)) return [];
    const comment = (ts.getLeadingCommentRanges(text, fn.getFullStart()) ?? []).map((r) => text.slice(r.pos, r.end)).filter((s) => s.startsWith("/**")).at(-1) ?? "";
    // One line, like the comments `acts` writes. Tags and long blocks are dropped.
    const words = comment.replace(/^\/\*\*|\*\/$/g, "").split("\n").map((l) => l.replace(/^\s*\*\s?/, "").trim()).filter((l) => l && !l.startsWith("@")).join(" ");
    const before = words && words.length <= 200 && /^[\x20-\x7e]+$/.test(words) ? `/** ${words} */\n` : "";
    return [{ before, head: text.slice(start, open), body: text.slice(open, fn.getEnd()), code, name: fn.name.text }];
  });
}

export function rowOf(tok: Bpe, pair: Pair): Uint8Array | null {
  const p = [VOCAB.end, ...tok.encode(pair.before + pair.head)];
  const t = [...tok.encode(pair.body), VOCAB.end];
  if (p.length + t.length > T + 1) return null;
  const ids = new Uint16Array(T + 1).fill(VOCAB.end), weight = new Uint8Array(T);
  ids.set([...p, ...t]);
  weight.fill(1, p.length - 1, p.length + t.length - 1);
  const row = new Uint8Array(ROW_BYTES);
  row.set(new Uint8Array(ids.buffer));
  row.set(weight, (T + 1) * 2);
  return row;
}

/** Documented functions are kept first, up to this many rows in all. */
const LIMIT = 400_000;

if (import.meta.main) {
  const tok = Bpe.load(join(root, ".work/data/bpe.json"));
  const seen = new Set<string>();
  const documented: { pair: Pair; repo: string; licenses: string[] }[] = [], bare: typeof documented = [];
  let files = 0, skippedRepo = 0;
  let rest = "";
  const take = (line: string) => {
    const { text, repo, licenses } = JSON.parse(line) as { text: string; repo: string; licenses: string[] };
    files++;
    if (excludedRepo(repo)) { skippedRepo++; return; }
    for (const pair of pairsOf(text)) {
      const key = createHash("sha1").update(pair.code.replace(/\s+/g, "")).digest("base64");
      if (seen.has(key)) continue;
      seen.add(key);
      const list = pair.before ? documented : bare;
      if (list.length < LIMIT) list.push({ pair, repo, licenses });
    }
    if (files % 50_000 === 0) console.log(`${files} files, ${documented.length} documented and ${bare.length} other functions`);
  };
  const decoder = new TextDecoder();
  for await (const chunk of Bun.stdin.stream()) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    rest = lines.pop()!;
    for (const line of lines) take(line);
  }
  if (rest.trim()) take(rest);
  const chosen = [...documented, ...bare].slice(0, LIMIT);
  if (!chosen.length) throw new Error("no usable functions arrived. did the extract step fail?");
  const out = openSync(join(root, ".work/data/stack-functions.bin"), "w");
  const manifest: string[] = [];
  let rows = 0, withComment = 0;
  for (const { pair, repo, licenses } of chosen) {
    const row = rowOf(tok, pair);
    if (!row) continue;
    writeSync(out, row);
    rows++; withComment += Number(!!pair.before);
    manifest.push(JSON.stringify({ repo, name: pair.name, licenses }));
  }
  closeSync(out);
  writeFileSync(join(root, ".work/data/stack-manifest.jsonl"), `${manifest.join("\n")}\n`);
  console.log(`${files} files read (${skippedRepo} from evaluation repositories skipped). ${rows} rows written, ${withComment} with a comment.`);
}
