// Mechanical one-token bugs. The "model" never produces data; this program does.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { Bpe, VOCAB } from "./bpe.ts";

const K = ts.SyntaxKind;
const FLIP = new Map<ts.SyntaxKind, string>([[K.LessThanToken, "<="], [K.LessThanEqualsToken, "<"], [K.GreaterThanToken, ">="], [K.GreaterThanEqualsToken, ">"], [K.EqualsEqualsEqualsToken, "!=="], [K.ExclamationEqualsEqualsToken, "==="], [K.AmpersandAmpersandToken, "||"], [K.BarBarToken, "&&"], [K.PlusToken, "-"], [K.MinusToken, "+"], [K.TrueKeyword, "false"], [K.FalseKeyword, "true"]]);
export const T = 512;
export type Site = { start: number; end: number; to: string };

const syntaxOk = (code: string) => (ts.transpileModule(code, { reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ESNext } }).diagnostics ?? []).length === 0;

/** A method only parses inside a class. Outside one, `Promise<T>` reads as two comparisons. */
export function sites(code: string): Site[] {
  const prefix = ["", "class _C {\n"].find((p) => syntaxOk(p ? `${p}${code}\n}` : code));
  if (prefix === undefined) return [];
  const source = ts.createSourceFile("x.ts", prefix ? `${prefix}${code}\n}` : code, ts.ScriptTarget.Latest, true);
  const found: Site[] = [];
  const visit = (n: ts.Node) => {
    const token = ts.isBinaryExpression(n) ? n.operatorToken : n.kind === K.TrueKeyword || n.kind === K.FalseKeyword ? n : null;
    const to = token && FLIP.get(token.kind);
    if (token && to) found.push({ start: token.getStart(source) - prefix.length, end: token.getEnd() - prefix.length, to });
    ts.forEachChild(n, visit);
  };
  visit(source);
  return found.sort((a, b) => a.start - b.start);
}
export const flip = (code: string, s: Site) => code.slice(0, s.start) + s.to + code.slice(s.end);
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

export type Bug = { fixed: string; broken: string; old: string; neu: string; command: string };

/** null when the bugged line would be ambiguous. */
export function makeBug(fixed: string, s: Site): Bug | null {
  const broken = flip(fixed, s);
  const lineAt = (code: string) => { const from = code.lastIndexOf("\n", s.start - 1) + 1; const to = code.indexOf("\n", s.start); return code.slice(from, to < 0 ? code.length : to).trim(); };
  const old = lineAt(broken), neu = lineAt(fixed);
  if (!old || count(broken, old) !== 1) return null;
  return { fixed, broken, old, neu, command: JSON.stringify({ do: "sub", old, new: neu }) };
}

export function functionsOf(path: string): string[] {
  const text = readFileSync(path, "utf8");
  const source = ts.createSourceFile("x.ts", text, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.body) { const code = n.getText(source); if (code.length >= 60 && code.length <= 1200) out.push(code); return; }
    ts.forEachChild(n, visit);
  };
  visit(source);
  return out;
}

export function bugs(split: "train" | "val", limit: number): Bug[] {
  const root = join(import.meta.dir, "..");
  const files = readFileSync(join(root, ".work/data/manifest.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { split: string; file: string; sha1: string }).filter((f) => f.split === split && /\.tsx?$/.test(f.file) && !f.file.endsWith(".d.ts")).sort((a, b) => a.sha1.localeCompare(b.sha1));
  const seen = new Set<string>(), out: Bug[] = [];
  for (const f of files) {
    for (const code of functionsOf(join(homedir(), ".bun/install/cache", f.file))) {
      const all = sites(code);
      if (!all.length || seen.has(code)) continue;
      seen.add(code);
      // At most 4 bugs per function, chosen by hash so reruns agree.
      const h = createHash("sha1").update(code).digest();
      for (let k = 0; k < Math.min(4, all.length); k++) { const b = makeBug(code, all[(h[0]! + k) % all.length]!); if (b) out.push(b); }
    }
    if (out.length >= limit) break;
  }
  return out;
}

export const promptOf = (b: Bug) => `${b.broken}\n//fix\n`;

/** Rows of T+1 uint16 tokens followed by T bytes of loss weight (1 on target tokens). */
export function encodeRows(list: Bug[], tok: Bpe): { bytes: Uint8Array; rows: number } {
  const rows: Uint8Array[] = [];
  for (const b of list) {
    const p = [VOCAB.end, ...tok.encode(promptOf(b))], t = [...tok.encode(b.command), VOCAB.end];
    if (p.length + t.length > T + 1) continue;
    const ids = new Uint16Array(T + 1).fill(VOCAB.end), weight = new Uint8Array(T);
    ids.set([...p, ...t]);
    for (let i = p.length - 1; i < p.length + t.length - 1; i++) weight[i] = 1;
    const row = new Uint8Array((T + 1) * 2 + T);
    row.set(new Uint8Array(ids.buffer));
    row.set(weight, (T + 1) * 2);
    rows.push(row);
  }
  const bytes = new Uint8Array(rows.length * ((T + 1) * 2 + T));
  rows.forEach((r, i) => bytes.set(r, i * r.length));
  return { bytes, rows: rows.length };
}

if (import.meta.main) {
  const root = join(import.meta.dir, "..");
  const train = bugs("train", 100_000);
  const enc = encodeRows(train, Bpe.load(join(root, ".work/data/bpe.json")));
  writeFileSync(join(root, ".work/data/bugs-train.bin"), enc.bytes);
  console.log(`training bugs ${train.length}, rows that fit ${enc.rows}`);
}
