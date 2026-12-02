// Builds two training sets from the fetched repos. Reads files only; runs nothing from them.
//   general: every file that passes the quality filters, behind its path. For pretraining.
//   docs: fully documented examples only (every function in one has a useful doc comment), with the imports and types
//         it uses and no other functions. For the second stage.
//   bun training/documented.ts [folder of repos]
// A later batch: bun training/documented.ts <folder> --only <list.json> --out <data folder> --report <file.json>
// Repos not on the list are read first, only so their copies are recognised; nothing of theirs is written again.
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import { basename, join } from "node:path";
import ts from "typescript";
import { Bpe, VOCAB } from "./bpe.ts";
import { YARD } from "./yard-tasks.ts";

const root = join(import.meta.dir, "..");
const SKIP_DIR = /^(node_modules|dist|build|out|vendor|vendored|third_party|third-party|\.next|\.git|coverage|__generated__|generated|fixtures|__fixtures__|__tests__|__mocks__|test|tests|testing|e2e|ee|enterprise|\.yarn|examples?|_examples?|demos?|_demos?|__demos?__|samples?|playgrounds?|registry|snippets|codemods?|mocks?)$/i;
const SKIP_FILE = /\.(d|test|spec|e2e|min|gen|generated|stories|bench)\.[cm]?tsx?$|^\.env/i;
const GENERATED = /@generated|auto[- ]?generated|code generated|do not (edit|modify)|this file (is|was) (automatically )?generated/i;
const RESTRICTED = /GNU (Affero |Lesser )?General Public License|\bAGPL|Business Source License|Elastic License|Server Side Public License|Sustainable Use License|commercial license|Enterprise License|PolyForm|Commons Clause/i;
const taken = new Set(YARD.map((t) => t.id.toLowerCase()));

/** Whether a license text found inside a repo is one of the permissive ones. Anything unclear is not. */
export function permissiveText(text: string): boolean {
  if (RESTRICTED.test(text)) return false;
  return /Permission is hereby granted, free of charge|Permission to use, copy, modify, and(\/or)? distribute|Apache License[\s\S]{0,200}Version 2\.0|Redistribution and use in source and binary forms/i.test(text);
}

const FILLER = new Set("a an the of this that to for and or is are get gets return returns set sets function method helper".split(" "));
const meaning = (text: string) => text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/)
  .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w)).filter((w) => w && !FILLER.has(w));

/** The description of a doc comment if it says something, else null. Tags alone and restated names do not count. */
export function usefulDoc(comment: string, name: string): string | null {
  const description = comment.replace(/^\/\*\*|\*\/$/g, "").split("\n").map((l) => l.replace(/^\s*\*\s?/, "").trim());
  const upTo = description.findIndex((l) => l.startsWith("@"));
  const words = (upTo < 0 ? description : description.slice(0, upTo)).join(" ").trim();
  const count = words.split(/\s+/).filter((w) => /[a-z]{2}/i.test(w)).length;
  if (count < 4 || words.length < 20) return null;
  if (/^(todo|fixme|xxx|eslint|prettier|ts-|copyright|\(c\)|spdx)/i.test(words) || /\b(todo|fixme)\b/i.test(words.slice(0, 60))) return null;
  // "getUserName: Gets the user name" adds nothing: every word that matters is already in the name.
  const named = new Set(meaning(name));
  if (meaning(words).every((w) => named.has(w))) return null;
  // Mostly letters and ordinary punctuation, in English as far as that can be told.
  if (words.replace(/[\x20-\x7e]/g, "").length > words.length * 0.05) return null;
  return words;
}

type Unit = { name: string; node: ts.Node; doc: string; text: string };

/** Top-level functions, const arrow functions and class methods that have a useful doc comment. */
function documentedUnits(source: ts.SourceFile, code: string): { units: Unit[]; functions: number } {
  const units: Unit[] = [];
  let functions = 0;
  const docOf = (node: ts.Node) => (ts.getLeadingCommentRanges(code, node.getFullStart()) ?? []).map((r) => code.slice(r.pos, r.end)).filter((s) => s.startsWith("/**")).at(-1) ?? "";
  const add = (name: string, node: ts.Node, body: ts.Node | undefined, wrap: (text: string) => string = (t) => t) => {
    if (!body || (ts.isBlock(body) && !body.statements.length)) return;
    functions++;
    const comment = docOf(node);
    if (!comment || !usefulDoc(comment, name) || taken.has(name.toLowerCase())) return;
    const text = node.getText(source);
    if (text.length < 40 || text.length > 6_000 || /\bTODO\b|not implemented|@ts-ignore|@ts-nocheck/i.test(text)) return;
    units.push({ name, node, doc: comment, text: wrap(`${comment.replace(/\n\s+\*/g, "\n *")}\n${text}`) });
  };
  for (const s of source.statements) {
    if (ts.isFunctionDeclaration(s) && s.name) add(s.name.text, s, s.body);
    else if (ts.isVariableStatement(s) && s.declarationList.declarations.length === 1) {
      const d = s.declarationList.declarations[0]!;
      if (ts.isIdentifier(d.name) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) add(d.name.text, s, d.initializer.body);
    } else if (ts.isClassDeclaration(s) && s.name) {
      for (const m of s.members) if (ts.isMethodDeclaration(m) && ts.isIdentifier(m.name)) add(m.name.text, m, m.body, (t) => `class ${s.name!.text} {\n${t}\n}`);
    }
  }
  return { units, functions };
}

const namesIn = (node: ts.Node) => {
  const names = new Set<string>();
  const visit = (n: ts.Node) => { if (ts.isIdentifier(n)) names.add(n.text); ts.forEachChild(n, visit); };
  visit(node);
  return names;
};

/** The imports and the local types a function uses. No other functions come along. */
function contextOf(source: ts.SourceFile, unit: Unit): string {
  const used = namesIn(unit.node);
  const parts: string[] = [];
  let size = 0;
  for (const s of source.statements) {
    let keep = false;
    if (ts.isImportDeclaration(s) && s.importClause) {
      const bound = [s.importClause.name?.text, ...(s.importClause.namedBindings ? (ts.isNamespaceImport(s.importClause.namedBindings) ? [s.importClause.namedBindings.name.text] : s.importClause.namedBindings.elements.map((e) => e.name.text)) : [])];
      keep = bound.some((b) => b && used.has(b));
    } else if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isEnumDeclaration(s)) keep = used.has(s.name.text);
    if (!keep) continue;
    const text = s.getText(source);
    if (size + text.length > 1_500) continue;
    size += text.length;
    parts.push(text);
  }
  return parts.join("\n");
}

/** The same function with other names or values counts once. Very short ones must match exactly. */
export function sameKey(code: string): string {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, code);
  const shape: string[] = [];
  for (let t = scanner.scan(); t !== ts.SyntaxKind.EndOfFileToken; t = scanner.scan()) {
    shape.push(t === ts.SyntaxKind.Identifier ? "i" : t === ts.SyntaxKind.StringLiteral || t === ts.SyntaxKind.NumericLiteral ? "l" : scanner.getTokenText());
  }
  return createHash("sha1").update(shape.length >= 30 ? shape.join(" ") : code.replace(/\s+/g, "")).digest("base64");
}

export type Example = { path: string; name: string; text: string; key: string };

export function examplesOf(path: string, code: string): { examples: Example[]; functions: number; skipped?: string } {
  const none = (skipped: string) => ({ examples: [], functions: 0, skipped });
  if (code.length > 100_000) return none("too large");
  const lines = code.split("\n");
  if (code.length / lines.length > 120 || lines.some((l) => l.length > 2_000)) return none("minified or data");
  const header = code.slice(0, 600);
  if (GENERATED.test(header)) return none("generated");
  if (RESTRICTED.test(header)) return none("restricted license header");
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  if ((source as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics?.length) return none("does not parse");
  const { units, functions } = documentedUnits(source, code);
  return {
    functions,
    examples: units.map((u) => {
      const context = contextOf(source, u);
      return { path, name: u.name, text: `// ${path}\n${context ? `${context}\n\n` : "\n"}${u.text}\n`, key: sameKey(u.text.slice(u.text.indexOf("*/") + 2)) };
    }),
  };
}

type RepoFacts = { files: string[]; tests: boolean; strict: boolean; blocked: string[] };

/** Walks a repo: which files may be read, whether it has tests and strict checking, and folders with other licenses. */
export function walkRepo(dir: string): RepoFacts {
  const facts: RepoFacts = { files: [], tests: false, strict: false, blocked: [] };
  const walk = (rel: string, skipped: boolean) => {
    const entries = readdirSync(join(dir, rel), { withFileTypes: true });
    if (rel) {
      const licenses = entries.filter((e) => e.isFile() && /^(LICEN[CS]E|COPYING)/i.test(e.name));
      if (licenses.some((e) => !permissiveText(readFileSync(join(dir, rel, e.name), "utf8")))) { facts.blocked.push(rel); return; }
    }
    for (const e of entries) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (e.name === ".git" || e.name === "node_modules") continue;
        walk(path, skipped || SKIP_DIR.test(e.name));
        continue;
      }
      if (!e.isFile()) continue;
      if (/\.(test|spec|e2e)\.tsx?$/.test(e.name) || (/\.tsx?$/.test(e.name) && /(^|\/)(__tests__|tests?|e2e)\//.test(path))) facts.tests = true;
      if (/^tsconfig.*\.json$/.test(e.name) && !facts.strict) {
        const parsed = ts.parseConfigFileTextToJson(path, readFileSync(join(dir, path), "utf8")).config as { compilerOptions?: { strict?: boolean }; extends?: unknown } | undefined;
        if (parsed?.compilerOptions?.strict === true || /strict/i.test(String(parsed?.extends ?? ""))) facts.strict = true;
      }
      if (!skipped && /\.tsx?$/.test(e.name) && !SKIP_FILE.test(e.name)) facts.files.push(path);
    }
  };
  walk("", false);
  facts.files.sort();
  return facts;
}

/** Kept for measuring and never trained on. Fixed when the first batch was counted, so adding repos cannot move them. */
export const HELD_OUT = new Set(["angular/angular", "redwoodjs/graphql", "adobe/react-spectrum"]);

if (import.meta.main) {
  const flag = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
  const base = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : join(root, ".work/repos");
  const listed = flag("only"), outRoot = flag("out"), reportTo = flag("report");
  // A later batch must say where it writes, so it can never overwrite the first batch or its record.
  if (listed && !(outRoot && reportTo)) throw new Error("--only needs --out and --report");
  const only = listed ? new Set((JSON.parse(readFileSync(listed, "utf8")) as { repo: string }[]).map((r) => r.repo)) : null;
  const out = join(outRoot ?? join(root, ".work/data"), "docs"), general = join(outRoot ?? join(root, ".work/data"), "general");
  mkdirSync(out, { recursive: true });
  mkdirSync(general, { recursive: true });
  const tok = Bpe.load(join(root, ".work/data/bpe.json"));
  const seen = new Set<string>();
  const files = { train: openSync(join(out, "train.bin"), "w"), val: openSync(join(out, "val.bin"), "w") };
  const jsonl = openSync(join(out, "examples.jsonl"), "w");
  const tokens = { train: 0, val: 0 };
  const skippedWhy = new Map<string, number>();
  const report: Record<string, unknown>[] = [];
  let allFunctions = 0, kept = 0, copies = 0;
  // Held-out repos go first, so a copy of their code found elsewhere counts as a copy and is dropped from training.
  const isHeld = (folder: string) => HELD_OUT.has(folder.replace("__", "/"));
  const isNew = (folder: string) => !!only?.has(folder.replace("__", "/"));
  const folders = readdirSync(base).filter((f) => existsSync(join(base, f, ".fetched"))).sort((a, b) => Number(isHeld(b)) - Number(isHeld(a)) || Number(isNew(a)) - Number(isNew(b)) || a.localeCompare(b));
  const generalFiles = { train: openSync(join(general, "train.bin"), "w"), val: openSync(join(general, "val.bin"), "w") };
  const generalTokens = { train: 0, val: 0 };
  const wholeSeen = new Set<string>();
  const generalPerRepo = new Map<string, number>();
  let wholeFiles = 0;
  for (const folder of folders) {
    const dir = join(base, folder);
    const repo = folder.replace("__", "/");
    const writing = !only || only.has(repo);
    const facts = walkRepo(dir);
    if (!facts.tests || !facts.strict) {
      if (writing) report.push({ repo, excluded: !facts.tests ? "no tests found" : "no strict type checking found" });
      continue;
    }
    const split = HELD_OUT.has(repo) ? "val" : "train";
    let repoTokens = 0, repoKept = 0, repoFunctions = 0;
    for (const path of facts.files) {
      const code = readFileSync(join(dir, path), "utf8");
      const result = examplesOf(path, code);
      if (!result.skipped) {
        // The same file with other names or values counts once.
        const key = sameKey(code);
        if (!wholeSeen.has(key) && !writing) wholeSeen.add(key);
        if (!wholeSeen.has(key)) {
          wholeSeen.add(key);
          const ids = Uint16Array.from([...tok.encode(`// ${path}\n${code}`), VOCAB.end]);
          writeSync(generalFiles[split], new Uint8Array(ids.buffer));
          generalTokens[split] += ids.length;
          generalPerRepo.set(repo, (generalPerRepo.get(repo) ?? 0) + ids.length);
          wholeFiles++;
        }
      }
      if (!writing) { for (const example of result.examples) seen.add(example.key); continue; }
      if (result.skipped) skippedWhy.set(result.skipped, (skippedWhy.get(result.skipped) ?? 0) + 1);
      repoFunctions += result.functions;
      for (const example of result.examples) {
        if (seen.has(example.key)) { copies++; continue; }
        seen.add(example.key);
        const ids = Uint16Array.from([...tok.encode(example.text), VOCAB.end]);
        writeSync(files[split], new Uint8Array(ids.buffer));
        writeSync(jsonl, `${JSON.stringify({ repo, split, path, name: example.name, tokens: ids.length, text: example.text })}\n`);
        tokens[split] += ids.length;
        repoTokens += ids.length;
        repoKept++;
      }
    }
    if (!writing) continue;
    allFunctions += repoFunctions;
    kept += repoKept;
    report.push({ repo, split, files: facts.files.length, functions: repoFunctions, documented: repoKept, tokens: repoTokens, blockedFolders: facts.blocked.length });
    console.log(`${basename(dir).padEnd(44)} ${split.padEnd(5)} ${String(repoKept).padStart(6)} of ${String(repoFunctions).padStart(7)} functions  ${(repoTokens / 1e6).toFixed(2).padStart(6)} M tokens`);
  }
  for (const f of [...Object.values(files), ...Object.values(generalFiles)]) closeSync(f);
  closeSync(jsonl);
  const summary = { repos: report.filter((r) => !r.excluded).length, excluded: report.filter((r) => r.excluded), functions: allFunctions, documentedKept: kept, nearCopiesDropped: copies, trainTokens: tokens.train, valTokens: tokens.val, heldOutRepos: [...HELD_OUT], general: { files: wholeFiles, trainTokens: generalTokens.train, valTokens: generalTokens.val, largestRepo: [...generalPerRepo].sort((a, b) => b[1] - a[1])[0] }, filesSkipped: Object.fromEntries(skippedWhy) };
  writeFileSync(reportTo ?? join(root, "experiments/2026-11-30-100m/data.json"), JSON.stringify({ ...summary, perRepo: report }, null, 1));
  console.log(JSON.stringify(summary, null, 1));
}
