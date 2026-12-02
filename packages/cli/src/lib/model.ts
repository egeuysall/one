import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { CLI_NAME } from "../../../config/src/index.ts";
import { readFileSafe } from "../../../actions/src/pathGuard.ts";
import { applyCommand, findFunction, readCommand, type Command } from "../../../../training/apply.ts";
import { promptOf } from "../../../../training/bugs.ts";
import { closeFunction, completeAsync } from "../../../../training/complete.ts";
import { WEIGHTS } from "../../../../training/weights.ts";

export const ROOT = join(import.meta.dir, "..", "..", "..", "..");
export const PATHS = {
  binary: join(ROOT, ".work/bin/lm"),
  tokenizer: join(ROOT, ".work/data/bpe.json"),
  ...WEIGHTS,
};

function need(...files: string[]) {
  const missing = files.filter((f) => !existsSync(f));
  if (missing.length) throw new Error(`missing model file: ${relative(ROOT, missing[0]!)}. run: ${CLI_NAME} doctor`);
}

/** Model output is untrusted. Control characters (terminal escape codes) never reach the screen. */
export const clean = (text: string) => text.replace(/\t/g, "  ").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");

/** Where the output starts going in circles: the second copy of the first 20-character piece seen 4 times. -1 if none. */
export function loopStart(text: string): number {
  const seen = new Map<string, number[]>();
  for (let i = 0; i + 20 <= text.length; i++) {
    const piece = text.slice(i, i + 20);
    if (!piece.trim()) continue;
    const at = seen.get(piece) ?? [];
    // Overlapping copies ("aaaa") count once per 6 characters.
    if (at.length && i - at.at(-1)! < 6) continue;
    at.push(i);
    seen.set(piece, at);
    if (at.length === 4) return at[1]!;
  }
  return -1;
}

/** "header { // what it does" gives the header and the description. */
export function splitDescription(input: string): { head: string; doc?: string } {
  const m = /^(.*\{)\s*\/\/\s*(\S.*)$/s.exec(input.trim());
  return m ? { head: m[1]!, doc: m[2]!.trim() } : { head: input.trim() };
}

export type Written = { prompt: string; code: string; parses: boolean; looped: boolean; seconds: number; model: "writer" | "base" };

export async function write(input: string, options: { doc?: string; base?: boolean } = {}): Promise<Written> {
  const model = options.base ? "base" : "writer";
  need(PATHS.binary, PATHS.tokenizer, PATHS[model]);
  const { head, doc = options.doc } = splitDescription(input);
  if (!head) throw new Error("type the start of a TypeScript function");
  if (head.length > 2000) throw new Error("prompt is longer than 2000 characters");
  const prompt = doc ? `/** ${doc.replaceAll("*/", "")} */\n${head}` : head;
  const start = performance.now();
  const [text] = await completeAsync([prompt], PATHS[model]);
  const closed = prompt.endsWith("{") ? closeFunction(prompt, text!) : null;
  // An answer that is not a whole function and goes in circles is cut where the circle starts.
  const cut = closed ? -1 : loopStart(text!);
  const raw = prompt + (cut >= 0 ? text!.slice(0, cut) : text!);
  return { prompt, code: clean(closed ?? raw).trimEnd(), parses: closed !== null, looped: cut >= 0, seconds: (performance.now() - start) / 1000, model };
}

/** Names of the functions and methods in a piece of code. */
export function functionNames(code: string): string[] {
  const source = ts.createSourceFile("x.ts", code, ts.ScriptTarget.Latest, true);
  const names: string[] = [];
  const visit = (n: ts.Node) => {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.body && n.name) names.push(n.name.getText(source));
    ts.forEachChild(n, visit);
  };
  visit(source);
  return names;
}

export type Fix = {
  file: string;
  name: string;
  reply: string;
  status: "applied" | "preview" | "rejected" | "invalid";
  before: string;
  after: string | null;
  reasons: string[];
  seconds: number;
};

export async function fix(path: string, wanted: string | undefined, options: { apply?: boolean; root?: string } = {}): Promise<Fix> {
  need(PATHS.binary, PATHS.tokenizer, PATHS.repair);
  const full = resolve(path);
  if (!existsSync(full) || !statSync(full).isFile()) throw new Error(`no such file: ${path}`);
  // The root bounds what the executor may write, and what the type check can see.
  const root = realpathSync(options.root ? resolve(options.root) : dirname(full));
  const file = options.root ? relative(root, realpathSync(full)).split(sep).join("/") : basename(full);
  const text = readFileSafe(root, file);
  const names = functionNames(text);
  const name = wanted ?? (names.length === 1 ? names[0]! : "");
  if (!name) throw new Error(names.length ? `say which function: ${clean(names.join(", "))}` : "no function found in that file");
  const before = findFunction(text, name).text;
  const start = performance.now();
  const [reply] = await completeAsync([promptOf({ broken: before, fixed: "", old: "", neu: "", command: "" })], PATHS.repair, 100);
  const done = (status: Fix["status"], after: string | null, reasons: string[] = []): Fix => ({ file, name, reply: clean(reply!), status, before: clean(before), after: after === null ? null : clean(after), reasons: reasons.map(clean), seconds: (performance.now() - start) / 1000 });
  const command: Command | null = readCommand(reply!);
  if (!command) return done("invalid", null, ["the reply is not a valid edit command"]);
  // A preview edits a throwaway copy of this one file.
  const target = options.apply ? root : mkdtempSync(join(tmpdir(), "tsact-fix-"));
  try {
    if (!options.apply) { mkdirSync(dirname(join(target, file)), { recursive: true }); copyFileSync(join(root, file), join(target, file)); }
    const result = await applyCommand(target, file, name, command);
    if (result.status !== "applied") return done("rejected", null, "errors" in result ? result.errors.map((e) => e.message) : []);
    return done(options.apply ? "applied" : "preview", findFunction(readFileSafe(target, file), name).text);
  } finally {
    if (!options.apply) rmSync(target, { recursive: true, force: true });
  }
}
