// The prompt is what should be true: `name(values) => value`, or `name(values) throws`.
// Plain code finds or creates the function and turns the lines into a test file. The lines are saved in
// one.test.ts, so every later prompt has to keep the earlier ones true.
import ts from "typescript";
import type { Stage } from "../packages/harness/src/stage.ts";
import { isTest, unitsOf } from "./checks.ts";
import { bestOf, words, wordScores, type Candidate, type Wanted } from "./place.ts";

export const SPEC_FILE = "one.test.ts";
export const NEW_FILE = "one.ts";
const LEGACY_SPECS = ["vyke.test.ts", "acts.test.ts"];
/** `one.test.ts`, unless the project already keeps its lines in a file from before a rename: then that file keeps being used. */
export const specFile = (stage: { exists(path: string): boolean }) => (stage.exists(SPEC_FILE) ? SPEC_FILE : LEGACY_SPECS.find((f) => stage.exists(f)) ?? SPEC_FILE);

export type Line = { text: string; name: string; call: string; args: string[]; /** null: the call must throw */ expected: string | null };

const SHAPE = /^[A-Za-z_$][\w$]*\s*\(.*\)\s*(=>.*|throws)$/s;
/** Whether the input is meant as a prompt line (it may still be malformed). */
export const looksLikeLine = (text: string) => SHAPE.test(text.trim());

/** Only plain values, checked on the syntax tree, so a line can never carry code into the test file. */
function isValue(n: ts.Expression): boolean {
  if (ts.isNumericLiteral(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return true;
  if (n.kind === ts.SyntaxKind.TrueKeyword || n.kind === ts.SyntaxKind.FalseKeyword || n.kind === ts.SyntaxKind.NullKeyword) return true;
  if (ts.isIdentifier(n)) return ["undefined", "NaN", "Infinity"].includes(n.text);
  if (ts.isPrefixUnaryExpression(n)) return n.operator === ts.SyntaxKind.MinusToken && (ts.isNumericLiteral(n.operand) || (ts.isIdentifier(n.operand) && n.operand.text === "Infinity"));
  if (ts.isArrayLiteralExpression(n)) return n.elements.every(isValue);
  if (ts.isObjectLiteralExpression(n)) return n.properties.every((p) => ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) || ts.isNumericLiteral(p.name)) && p.name.getText() !== "__proto__" && isValue(p.initializer));
  return false;
}

function expression(text: string): { node: ts.Expression; source: ts.SourceFile } | null {
  const source = ts.createSourceFile("v.ts", `(${text}\n);`, ts.ScriptTarget.Latest, true);
  if ((source as unknown as { parseDiagnostics: unknown[] }).parseDiagnostics.length || source.statements.length !== 1) return null;
  const s = source.statements[0]!;
  return ts.isExpressionStatement(s) && ts.isParenthesizedExpression(s.expression) ? { node: s.expression.expression, source } : null;
}

const oneLine = (n: ts.Node, source: ts.SourceFile) => ts.createPrinter({ removeComments: true }).printNode(ts.EmitHint.Unspecified, n, source).replace(/\n\s*/g, " ");

export function parseLine(input: string): Line | { problem: string } {
  const text = input.trim().replace(/;$/, "");
  const bad = { problem: `i can't read this line: ${text.slice(0, 80)}\nlike: total([1, 2]) => 3   or: parse("x") throws` };
  if (!looksLikeLine(text) || text.includes("\n")) return bad;
  const throws = /\)\s*throws$/.test(text);
  // The last "=>" that leaves a valid call on its left, so strings containing "=>" work.
  const cuts = throws ? [text.length - "throws".length] : [...text.matchAll(/=>/g)].map((m) => m.index).reverse();
  for (const at of cuts) {
    const call = expression(text.slice(0, at).trim());
    if (!call || !ts.isCallExpression(call.node) || !ts.isIdentifier(call.node.expression) || call.node.typeArguments || !call.node.arguments.every(isValue)) continue;
    const args = call.node.arguments.map((a) => oneLine(a, call.source));
    const name = call.node.expression.text;
    const rendered = `${name}(${args.join(", ")})`;
    if (throws) return { text: `${rendered} throws`, name, call: rendered, args, expected: null };
    const value = expression(text.slice(at + 2).trim());
    if (!value || !isValue(value.node)) continue;
    const expected = oneLine(value.node, value.source);
    return { text: `${rendered} => ${expected}`, name, call: rendered, args, expected };
  }
  return bad;
}

/** Newer lines replace saved ones for the same call. Two different answers in one prompt is a contradiction. */
export function merge(saved: Line[], fresh: Line[]): { lines: Line[]; replaced: string[] } | { problem: string } {
  const latest = new Map<string, Line>();
  for (const line of fresh) {
    const other = latest.get(line.call);
    if (other && other.text !== line.text) return { problem: `these two lines cannot both be true:\n  ${other.text}\n  ${line.text}` };
    latest.set(line.call, line);
  }
  const replaced = saved.filter((s) => latest.has(s.call) && latest.get(s.call)!.text !== s.text).map((s) => s.text);
  return { lines: [...saved.filter((s) => !latest.has(s.call)), ...latest.values()], replaced };
}

const HEADER = "// Written by one: what you asked to be true. Every later prompt must keep these lines true. Safe to delete lines.";
const TEST_LINE = /^test\(("(?:[^"\\]|\\.)*"), /;

export function readSaved(content: string): Line[] | { problem: string } {
  const lines: Line[] = [];
  for (const raw of content.split("\n")) {
    if (!raw.trim() || raw.startsWith("//") || raw.startsWith("import ")) continue;
    const match = TEST_LINE.exec(raw);
    const line = match ? parseLine(JSON.parse(match[1]!) as string) : null;
    if (!line || "problem" in line) return { problem: `the saved test file has a line i did not write, and i would lose it. move it to another test file.` };
    lines.push(line);
  }
  return lines;
}

export type Place = { file: string; isAsync: boolean };

export function renderSpec(lines: Line[], places: Map<string, Place>): string {
  const byFile = new Map<string, string[]>();
  for (const name of [...new Set(lines.map((l) => l.name))]) byFile.set(places.get(name)!.file, [...(byFile.get(places.get(name)!.file) ?? []), name]);
  const tests = lines.map((l) => {
    const a = places.get(l.name)!.isAsync;
    const body = l.expected === null ? (a ? `await expect(${l.call}).rejects.toThrow();` : `expect(() => ${l.call}).toThrow();`) : `expect(${a ? "await " : ""}${l.call}).toEqual(${l.expected});`;
    return `test(${JSON.stringify(l.text)}, ${a ? "async " : ""}() => { ${body} });`;
  });
  return [HEADER, 'import { expect, test } from "bun:test";', ...[...byFile].map(([file, names]) => `import { ${names.join(", ")} } from ${JSON.stringify(`./${file}`)};`), "", ...tests, ""].join("\n");
}

const sourceFiles = (stage: Stage) => stage.files().filter((f) => /\.tsx?$/.test(f) && !isTest(f) && !/\.d\.ts$|\.config\./.test(f));

/** Every file with a top-level function of this name. */
export function findName(stage: Stage, name: string): string[] {
  return sourceFiles(stage).filter((f) => unitsOf(f, stage.read(f)).some((u) => u.name === name && topLevel(f, stage.read(f), name)));
}
function declaration(file: string, code: string, name: string) {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  for (const s of source.statements) {
    if (ts.isFunctionDeclaration(s) && s.name?.text === name && s.body) return { statement: s, fn: s as ts.SignatureDeclaration, source };
    if (!ts.isVariableStatement(s)) continue;
    const d = s.declarationList.declarations[0]!;
    if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) return { statement: s, fn: d.initializer as ts.SignatureDeclaration, source };
  }
  return null;
}
const topLevel = (file: string, code: string, name: string) => declaration(file, code, name) !== null;
const has = (node: ts.Node, kind: ts.SyntaxKind) => ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);

/** The test file has to import the function, so it gets `export` if nothing exports it yet. */
export function ensureExported(file: string, code: string, name: string): { code: string; isAsync: boolean } {
  const found = declaration(file, code, name)!;
  const isAsync = has(found.fn, ts.SyntaxKind.AsyncKeyword);
  const listed = found.source.statements.some((s) => ts.isExportDeclaration(s) && !s.moduleSpecifier && s.exportClause && ts.isNamedExports(s.exportClause) && s.exportClause.elements.some((e) => e.name.text === name));
  if (listed || has(found.statement, ts.SyntaxKind.ExportKeyword)) return { code, isAsync };
  const at = found.statement.getStart(found.source);
  return { code: `${code.slice(0, at)}export ${code.slice(at)}`, isAsync };
}

/** TypeScript's own reading of the values: `[1, 2]` is `number[]`. */
function typesOf(values: string[]): string[] {
  const code = values.map((v, i) => `let v${i} = ${v};`).join("\n");
  const options: ts.CompilerOptions = { strict: true, noLib: false, types: [] };
  const host = ts.createCompilerHost(options);
  const real = host.getSourceFile.bind(host);
  host.getSourceFile = (path, language, ...rest) => (path === "__values.ts" ? ts.createSourceFile(path, code, language, true) : real(path, language, ...rest));
  const program = ts.createProgram(["__values.ts"], options, host);
  const checker = program.getTypeChecker();
  const out: string[] = [];
  for (const s of program.getSourceFile("__values.ts")!.statements) {
    if (!ts.isVariableStatement(s)) continue;
    const d = s.declarationList.declarations[0]!;
    // A bare null or undefined widens to `any` in a `let`, so those are named directly.
    const init = d.initializer!;
    if (init.kind === ts.SyntaxKind.NullKeyword) out.push("null");
    else if (ts.isIdentifier(init) && init.text === "undefined") out.push("undefined");
    else out.push(checker.typeToString(checker.getTypeAtLocation(d.name), undefined, ts.TypeFormatFlags.NoTruncation).replace(/\n\s*/g, " "));
  }
  return out;
}

function union(types: string[]): string {
  let all = [...new Set(types)];
  // An empty list says nothing about its items when another line shows them.
  if (all.some((t) => t.endsWith("[]") && t !== "never[]" && t !== "any[]")) all = all.filter((t) => t !== "never[]" && t !== "any[]");
  return all.map((t) => (t === "never[]" || t === "any[]" ? "unknown[]" : t === "any" ? "unknown" : t)).join(" | ") || "unknown";
}

const SINGLE_NAMES: Record<string, string> = { number: "n", string: "text", boolean: "flag", "number[]": "values" };

/** A new function's first line and a body that says it is unfinished. */
export function stubFor(name: string, lines: Line[]): { head: string; code: string } {
  const count = Math.max(...lines.map((l) => l.args.length));
  const params = Array.from({ length: count }, (_, i) => {
    const given = lines.flatMap((l) => (i < l.args.length ? [l.args[i]!] : []));
    const optional = given.length < lines.length ? "?" : "";
    const type = union(typesOf(given));
    // The model reads names. Its training code pairs `a` with `b`, so a lone `a` made it use a `b` that did not exist.
    const name = count > 1 ? String.fromCharCode(97 + i) : (SINGLE_NAMES[type] ?? (type.endsWith("[]") ? "items" : "value"));
    return `${name}${optional}: ${type}`;
  });
  const results = lines.flatMap((l) => (l.expected === null ? [] : [l.expected]));
  const head = `export function ${name}(${params.join(", ")}): ${union(typesOf(results))} {`;
  return { head, code: `${head}\n  return undefined as never; // TODO\n}\n` };
}

/** Next.js gives exports of these files a meaning, so a helper does not belong in them. */
const FRAMEWORK = /(^|\/)(page|layout|route|loading|error|global-error|not-found|template|default|middleware|proxy|instrumentation|sitemap|robots|manifest|icon|opengraph-image)\.tsx?$|(^|\/)(pages|convex|_generated|migrations|scripts)\//;

/** Whether a new function can be added to this file and then tested offline. */
export function canHold(file: string, code: string): boolean {
  if (!file.endsWith(".ts") || FRAMEWORK.test(file)) return false;
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  return source.statements.every((s) => {
    // A "use server" export becomes something anyone using the app can call. "use client" splits where code runs.
    if (ts.isExpressionStatement(s)) return false; // directives, and code that runs when a test imports the file
    // The sandbox has no installed packages, and only relative imports are copied into it.
    if (ts.isImportDeclaration(s) && !s.importClause?.isTypeOnly && ts.isStringLiteral(s.moduleSpecifier)) return /^(\.|node:|bun:)/.test(s.moduleSpecifier.text);
    return ts.isImportDeclaration(s) || ts.isExportDeclaration(s) || ts.isExportAssignment(s) || ts.isFunctionDeclaration(s) || ts.isVariableStatement(s) || ts.isClassDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isEnumDeclaration(s);
  });
}

const LEADING = new Set("is has can should get set check calc calculate compute make create format parse to find".split(" "));
const fileName = (name: string) => {
  const parts = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const topic = parts.length > 1 && LEADING.has(parts[0]!) ? parts.slice(1) : parts;
  return topic.join("-") || "helpers";
};
const folderOf = (file: string) => file.split("/").slice(0, -1).join("/");
const HELPERS = /(^|\/)(lib|utils|helpers)$/;

export type Home = { file: string; why: string };

/** A plain relative path to a source file, for a file the user names that does not exist yet (`src/even.ts`). */
const NAMED = /^(?!\/)(?!.*\.\.)(?:[\w.-]+\/)*[\w-][\w.-]*(?<!\.d|\.test|\.spec)\.tsx?$/;
/** The first new source file a request names, like "put it in src/even.ts". Test files and anything odd are ignored. */
export const namedFile = (request: string): string | undefined => request.match(/(?:^|[\s"'`(])((?:[\w.-]+\/)*[\w-][\w.-]*\.tsx?)(?=$|[\s"'`).,;:])/g)?.map((m) => m.replace(/^[\s"'`(]/, "")).find((f) => NAMED.test(f));

/** Where a new function goes when the user pointed at a file (it goes there) or a folder (a new file in it). */
export function homeIn(stage: Stage, into: string, head: string): Home {
  if (/\.tsx?$/.test(into) && !/\.(d|test|spec)\.tsx?$/.test(into) && stage.exists(into)) return { file: into, why: "you pointed at it with @" };
  if (NAMED.test(into)) return { file: into, why: "you named it" };
  const base = `${into.replace(/\/+$/, "")}/${fileName(/function\s+([\w$]+)/.exec(head)?.[1] ?? "helpers")}`;
  let file = `${base}.ts`;
  for (let n = 2; stage.exists(file); n++) file = `${base}-${n}.ts`;
  return { file, why: "you pointed at its folder with @" };
}

/**
 * Which file a new function belongs in. Plain word matching: on 126 real cases it chose right 90% of the time, and
 * our model alone 62 to 74% (experiments/2026-11-29-placement). A weak match makes a new file instead.
 */
export function chooseHome(stage: Stage, wanted: Wanted): Home {
  const sources = sourceFiles(stage);
  const files: Candidate[] = sources.flatMap((path) => { try { const text = stage.read(path); return canHold(path, text) ? [{ path, text }] : []; } catch { return []; } });
  const scores = files.length ? wordScores(wanted, files) : [];
  const best = files[bestOf(scores)];
  const want = new Set(words(`${wanted.doc} ${wanted.head}`));
  if (best) {
    const inPath = [...new Set(words(best.path))].filter((w) => want.has(w));
    const inText = [...new Set(words(best.text))].filter((w) => want.has(w));
    if (inPath.length || inText.length >= 2) return { file: best.path, why: inPath.length ? `its path matches: ${inPath.join(", ")}` : `it talks about: ${inText.slice(0, 4).join(", ")}` };
  }
  let next = false;
  try { const manifest = JSON.parse(stage.read("package.json")) as { dependencies?: object; devDependencies?: object }; next = "next" in { ...manifest.dependencies, ...manifest.devDependencies }; } catch { /* no readable package.json */ }
  if (!sources.length && !next) return { file: NEW_FILE, why: "the project has no source files yet" };
  const folders = [...new Set(sources.map(folderOf))].filter((f) => HELPERS.test(f) && !FRAMEWORK.test(`${f}/x.ts`));
  const inSrc = sources.some((f) => f.startsWith("src/"));
  const near = best ? folderOf(best.path) : "";
  const folder = ["src/lib", "lib", "src/utils", "utils"].find((f) => folders.includes(f))
    ?? (folders.includes(near) ? near : folders.sort((a, b) => sources.filter((f) => folderOf(f) === b).length - sources.filter((f) => folderOf(f) === a).length)[0])
    ?? (next ? (inSrc ? "src/lib" : "lib") : inSrc ? "src" : "");
  const base = `${folder ? `${folder}/` : ""}${fileName(/function\s+([\w$]+)/.exec(wanted.head)?.[1] ?? "helpers")}`;
  let file = `${base}.ts`;
  for (let n = 2; stage.exists(file); n++) file = `${base}-${n}.ts`;
  return { file, why: "no existing file matched well enough, so a new one" };
}
