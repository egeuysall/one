// The agent loop around the from-scratch model. Plain code decides what to do; the model only proposes code.
// propose (model, many samples) -> run against the user's examples (offline sandbox) -> type check -> report.
// The model never reads English instructions, runs tools, or sees test results.
import { appendFileSync, existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, resolve } from "node:path";
import ts from "typescript";
import { readFileSafe } from "../packages/actions/src/pathGuard.ts";
import { env, SKIPPED_DIRS } from "../packages/config/src/index.ts";
import { Sandbox } from "../packages/harness/src/sandbox.ts";
import { IMAGE } from "../packages/eval/src/task.ts";
import { readCommand } from "./apply.ts";
import { thresholds, bind, otherNames, paramsOf, PRIMER, renameBack, wordsOf } from "./ask.ts";
import { promptOf } from "./bugs.ts";
import { closeFunction, completeAsync } from "./complete.ts";
import { current, EFFORTS, type Effort } from "./settings.ts";
import { WEIGHTS } from "./weights.ts";

const root = join(import.meta.dir, "..");
export { WEIGHTS };

export type Example = { call: string; expected: string };

/** "sum([1, 2]) => 3", or just the arguments: "[1, 2] => 3". */
export function parseExample(line: string, name: string): Example | null {
  const at = line.lastIndexOf("=>");
  if (at < 0) return null;
  const left = line.slice(0, at).trim(), expected = line.slice(at + 2).trim().replace(/;$/, "");
  if (!expected) return null;
  const call = new RegExp(`^${name.replace(/\$/g, "\\$")}\\s*(<[^()]*>)?\\(`).test(left) ? left : `${name}(${left})`;
  const ok = (code: string) => (ts.transpileModule(`(${code});`, { reportDiagnostics: true }).diagnostics ?? []).length === 0;
  return ok(call) && ok(expected) ? { call, expected } : null;
}

export type Target = { file: string; name: string; head: string; doc: string; text: string; stub: boolean; examples: Example[] };

const parse = (code: string) => ts.createSourceFile("x.ts", code, ts.ScriptTarget.Latest, true);
const topFunctions = (source: ts.SourceFile) => source.statements.filter((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && !!s.body && !!s.name);

/** Top-level functions of one file. A stub has no body, or its body only throws or says TODO. */
export function targetsIn(file: string, code: string): Target[] {
  const source = parse(code);
  return topFunctions(source).map((fn) => {
    const start = fn.getStart(source), body = fn.body!;
    const jsdoc = code.slice(fn.getFullStart(), start).match(/\/\*\*[\s\S]*?\*\//g)?.at(-1) ?? "";
    const lines = jsdoc.replace(/^\/\*\*|\*\/$/g, "").split("\n").map((l) => l.replace(/^\s*\*\s?/, "").trim()).filter(Boolean);
    const name = fn.name!.text;
    const inner = code.slice(body.getStart(source) + 1, body.getEnd() - 1);
    const only = body.statements.length === 1 ? body.statements[0]! : null;
    const stub = (body.statements.length === 0) || (!!only && ts.isThrowStatement(only) && /todo|not implemented/i.test(only.getText(source))) || /\/\/\s*TODO\b/.test(inner);
    return {
      file, name, stub,
      head: code.slice(start, body.getStart(source) + 1),
      doc: lines.filter((l) => !l.startsWith("@")).join(" "),
      text: fn.getText(source),
      examples: lines.filter((l) => l.startsWith("@example ")).map((l) => parseExample(l.slice(9), name)).filter((e): e is Example => e !== null),
    };
  });
}

/** Every top-level function under `dir`, unfinished ones first. Tests, declarations and large files are skipped. */
export function scan(dir: string, limit = 300): Target[] {
  const found: Target[] = [];
  let seen = 0;
  const walk = (rel: string) => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
      if (seen >= limit) return;
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!e.name.startsWith(".") && !(SKIPPED_DIRS as readonly string[]).includes(e.name.toLowerCase())) walk(path); continue; }
      if (!e.isFile() || !/\.ts$/.test(e.name) || /\.(d|test|spec)\.ts$/.test(e.name)) continue;
      seen++;
      try { const code = readFileSafe(dir, path); if (code.length < 100_000) found.push(...targetsIn(path, code)); } catch { /* refused by the path guard */ }
    }
  };
  walk("");
  return found.sort((a, b) => Number(b.stub) - Number(a.stub));
}

/** The file with the one function replaced. `code` is the whole new function, with or without `export`. */
export function replaceFunction(source: string, name: string, code: string): string {
  const parsed = parse(source);
  const found = topFunctions(parsed).filter((f) => f.name!.text === name);
  if (found.length !== 1) throw new Error(`expected one function named ${name}, found ${found.length}`);
  const fn = found[0]!;
  return source.slice(0, fn.getStart(parsed)) + code + source.slice(fn.getEnd());
}

/** The local files a file imports, so they can enter the sandbox with it. Packages are not available there. */
export function localImports(dir: string, file: string, content?: string): Map<string, string> {
  const files = new Map<string, string>();
  const visit = (path: string) => {
    const code = path === file && content !== undefined ? content : readFileSafe(dir, path);
    files.set(path, code);
    for (const s of parse(code).statements) {
      if (!(ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) || !s.moduleSpecifier || !ts.isStringLiteral(s.moduleSpecifier)) continue;
      const spec = s.moduleSpecifier.text;
      if (!spec.startsWith(".")) continue;
      const base = posix.normalize(posix.join(posix.dirname(path), spec));
      const next = [base, `${base}.ts`, base.replace(/\.js$/, ".ts"), `${base}/index.ts`].find((c) => /\.ts$/.test(c) && existsSync(join(dir, c)));
      if (next && !files.has(next) && files.size < 50) visit(next);
    }
  };
  visit(file);
  return files;
}

/** One sandbox kept for a whole search. Starting one per batch cost more than the checks in it. */
export type Warm = { box?: Sandbox };

/**
 * How long one version may take on all the examples before it is taken to hang. A version that ends takes about 7 ms,
 * so a long limit is spent almost entirely waiting on endless loops: 1500 ms was most of the time of a failing search.
 * A single version (the code the user already has) gets the long limit, and ONE_HANG_MS sets both for slow project
 * code. See experiments/2026-12-04-performance.
 */
const hangMs = (versions: number) => Math.max(50, Number(env("HANG_MS")) || (versions > 1 ? 500 : 1500));

/** How many examples each version of the file satisfies. All of it runs inside one offline container. */
export async function runExamples(files: Map<string, string>, file: string, name: string, versions: string[], examples: Example[], warm?: Warm): Promise<number[]> {
  const dir = mkdtempSync(join(tmpdir(), "tsact-agent-"));
  const limit = hangMs(versions.length);
  const nonce = crypto.randomUUID();
  const write = (path: string, text: string) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
  const kept = warm?.box && !warm.box.gone ? warm.box : undefined;
  const box = kept ?? await Sandbox.start(IMAGE).catch((e: unknown) => {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(`could not start the sandbox. is Docker running? try: orb start (${e instanceof Error ? e.message : e})`);
  });
  try {
    for (const [path, text] of files) write(path, text);
    const checks = examples.map((e) => `try { if (Bun.deepEquals(await (${e.call}), (${e.expected}), true)) passed++; } catch {}`).join("\n");
    versions.forEach((version, i) => {
      const candidate = join(posix.dirname(file), `__candidate_${i}.ts`);
      write(candidate, `${version}\nexport { ${name} as __target };\n`);
      write(`__check_${i}.ts`, `import { __target as ${name} } from "./${candidate}";\nlet passed = 0;\n${checks}\nconsole.log("${nonce} " + passed);\nprocess.exit(0);\n`);
    });
    // One at a time. Four at once was tried and was slower.
    write("__run.ts", `for (let i = 0; i < ${versions.length}; i++) {
  const r = Bun.spawnSync(["bun", "__check_" + i + ".ts"], { timeout: ${limit}, stdout: "pipe", stderr: "ignore", maxBuffer: 20000 });
  const line = r.stdout.toString().trim().split("\\n").pop() ?? "";
  console.log(i + " " + line);
}\n`);
    await box.copyIn(dir);
    const result = await box.exec(["bun", "__run.ts"], 20_000 + (limit + 100) * versions.length);
    const scores = versions.map(() => 0);
    for (const line of result.stdout.split("\n")) {
      const [i, token, passed] = line.split(" ");
      if (token === nonce && scores[Number(i)] !== undefined) scores[Number(i)] = Number(passed);
    }
    return scores;
  } finally {
    if (warm) warm.box = box;
    else await box.destroy();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** TypeScript's own type files never change, so they are parsed once per run instead of once per check. */
const libraries = new Map<string, ts.SourceFile>();
const LIBRARY = `${dirname(ts.getDefaultLibFilePath({}))}/`;

/** Type errors in one version of a file, checked with the real compiler against the files around it. */
export function typeErrors(dir: string, file: string, version: string): string[] {
  const full = resolve(dir, file);
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, allowImportingTsExtensions: true, types: [], skipLibCheck: true };
  const host = ts.createCompilerHost(options);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (path, language, ...rest) => {
    if (resolve(path) === full) return ts.createSourceFile(path, version, language, true);
    if (!resolve(path).startsWith(LIBRARY)) return read(path, language, ...rest);
    const known = libraries.get(path) ?? read(path, language, ...rest);
    if (known) libraries.set(path, known);
    return known;
  };
  host.fileExists = ((exists) => (path: string) => resolve(path) === full || exists(path))(host.fileExists.bind(host));
  const program = ts.createProgram([full], options, host);
  const source = program.getSourceFile(full)!;
  return [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)].map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "));
}

export type Source = {
  label: string;
  weights: keyof typeof WEIGHTS;
  temperature: number;
  /** What goes in the comment above the first line: the user's description, the name in words, the examples, or nothing. */
  doc: "given" | "name" | "examples" | "none";
  /** Ask with other input names, then put the real ones back. */
  otherNames?: boolean;
  /** Show a tiny unrelated function first. */
  primer?: boolean;
  /** Also try each version with undeclared names swapped for the inputs. */
  bind?: boolean;
};
const way = (label: string, weights: keyof typeof WEIGHTS, temperature: number, extra: Partial<Source> = {}): Source => ({ label, weights, temperature, doc: "none", bind: true, ...extra });
// Cheap and likely first. Each entry is one batch of 20. Chosen on the practice tasks in
// experiments/2026-11-29-prompt-lines: no single way of asking solved most of them.
export const REWRITE: Source[] = [
  way("writer", "writer", 0.4, { doc: "given" }),
  way("older model, primed", "base", 0.6, { primer: true }),
  way("writer, other names", "writer", 0.6, { otherNames: true }),
  way("writer, name as description", "writer", 0.6, { doc: "name" }),
  way("older model", "base", 0.6, { doc: "given" }),
  way("writer, shown the examples", "writer", 0.6, { doc: "examples" }),
  way("writer, looser", "writer", 0.8, { doc: "given" }),
  way("older model, primed, other names", "base", 0.8, { primer: true, otherNames: true }),
  way("writer, other names, looser", "writer", 0.9, { otherNames: true }),
  way("older model, name as description", "base", 0.8, { primer: true, doc: "name" }),
  way("writer, loose", "writer", 1.0),
  way("older model, loose", "base", 1.0, { primer: true }),
];
/**
 * What the agent tries by default: the ways above four times over, each round with its own seeds. A search that works
 * stops early, so this costs time only when nothing has passed yet. On the 24 chat tasks of 2026-12-01 (not a fresh
 * set) it took the new model from 15 to 20 correct, at 35 to 45 s for a task it could not do. See
 * experiments/2026-12-01-free-ways.
 */
export const ATTEMPTS: Source[] = Array.from({ length: 4 }, () => REWRITE).flat();
/** The ways for an effort level the user can pick (low 1 pass, medium 2, high 4). The default is what is chosen now. */
export const attemptsFor = (effort: Effort = current().effort): Source[] => Array.from({ length: EFFORTS[effort].passes }, () => REWRITE).flat();
/** The six ways used before, kept so the old and new agent can be compared. */
export const CLASSIC: Source[] = [
  { label: "writer, careful", weights: "writer", temperature: 0.4, doc: "given" },
  { label: "writer, looser", weights: "writer", temperature: 0.8, doc: "given" },
  { label: "writer, no description", weights: "writer", temperature: 0.6, doc: "none" },
  { label: "older model", weights: "base", temperature: 0.6, doc: "given" },
  { label: "writer, loose", weights: "writer", temperature: 1.0, doc: "given" },
  { label: "older model, no description", weights: "base", temperature: 0.8, doc: "none" },
];
export const REPAIR: Source = { label: "repair model", weights: "repair", temperature: 0.7, doc: "none" };
export const BATCH = 20;
/** Batches the model writes at the same time. */
export const AT_ONCE = 4;

export const MIN_FOR_NUMBERS = 5;
/** Versions whose comparison was chosen by `thresholds`, with their place in its order (0 is best). */
export const tuned = new Map<string, number>();

export async function propose(target: Target, source: Source, seed: number, signal?: AbortSignal): Promise<string[]> {
  const options = { temperature: source.temperature, seed, ...(signal ? { signal } : {}) };
  if (source.weights === "repair") {
    const prompt = promptOf({ broken: target.text, fixed: "", old: "", neu: "", command: "" });
    const replies = await completeAsync(Array(BATCH).fill(prompt), WEIGHTS.repair, 100, options);
    return replies.flatMap((reply) => {
      const c = readCommand(reply);
      return c && target.text.split(c.old).length === 2 ? [target.text.replace(c.old, () => c.new)] : [];
    });
  }
  const exported = /^export\s/.test(target.head) ? target.head : `export ${target.head}`;
  const asked = source.otherNames ? otherNames(exported) : { head: exported, names: [] };
  const safe = (text: string) => text.replaceAll("*/", "");
  const comment = source.doc === "given" ? target.doc : source.doc === "name" ? wordsOf(target.name) : "";
  const doc = source.doc === "examples" && target.examples.length
    ? `/**\n${target.examples.slice(0, 5).map((e) => ` * ${safe(`${e.call} => ${e.expected}`)}`).join("\n")}\n */\n`
    : comment ? `/** ${safe(comment)} */\n` : "";
  const prefix = (source.primer ? PRIMER : "") + doc;
  const prompt = prefix + asked.head;
  const outputs = await completeAsync(Array(BATCH).fill(prompt), WEIGHTS[source.weights], 120, { ...options, stopAtClose: true });
  const closed = outputs.flatMap((out) => {
    const code = closeFunction(prompt, out);
    return code ? [code.slice(prefix.length)] : [];
  });
  const inputs = paramsOf(asked.head).map((p) => p.name);
  const bound = source.bind ? [...new Set(closed.flatMap((c) => bind(c, inputs)))].slice(0, 2 * BATCH) : [];
  const own = new Set([...closed, ...bound].map((c) => c.replace(/[\s;]+/g, "")));
  // Only for new functions, so working code is never swapped for a bare comparison. With three examples this
  // once turned isEven into `n < 3`, so it also needs more evidence.
  const compared = source.bind && target.stub && target.examples.length >= MIN_FOR_NUMBERS ? thresholds([...closed, ...bound], asked.head, target.doc, target.examples.map((e) => e.call)).filter((c) => !own.has(c.replace(/[\s;]+/g, ""))) : [];
  const chosen = new Set(compared);
  return [...closed, ...bound, ...compared].flatMap((code) => {
    const fn = asked.names.length ? renameBack(code, asked.names) : code;
    if (fn === null) return [];
    const result = /^export\s/.test(target.head) ? fn : fn.slice("export ".length);
    if (chosen.has(code)) tuned.set(result, compared.indexOf(code));
    return [result];
  });
}

export type Step =
  | { kind: "batch"; label: string; round: number; rounds: number }
  | { kind: "tested"; fresh: number; best: number; of: number; tried: number };

export type Outcome = {
  /** The new function, only when it passes every example and adds no type error. */
  code: string | null;
  tried: number;
  tested: number;
  /** How many different versions passed everything. */
  passing: number;
  best: number;
  alreadyPasses: boolean;
  seconds: number;
  /** Only with `allowMiss`, when nothing passed everything: a version that passes all but one example, and that example. */
  near?: { code: string; missed: Example[] };
};

/** `allowMiss`: for examples that someone else wrote (the director). A wrong example can make the right code fail it. */
type SolveOptions = { onStep?: (s: Step) => void; signal?: AbortSignal; rounds?: number; seed?: number; source?: string; ways?: Source[]; allowMiss?: boolean };

/**
 * With ONE_LOG_SOLVED=<file>, each search that worked is added to that file on this machine, as data for a later
 * fine-tune. Off unless set. Nothing is sent anywhere. Versions whose numbers plain code chose are left out.
 */
function logSolved(target: Target, examples: Example[], code: string): void {
  const file = env("LOG_SOLVED");
  if (!file || tuned.has(code)) return;
  try { appendFileSync(file, `${JSON.stringify({ head: target.head, doc: target.doc, examples, code })}\n`, { mode: 0o600 }); }
  catch { /* a log that cannot be written must not fail the search */ }
}

export async function solve(dir: string, target: Target, examples: Example[], options: SolveOptions = {}): Promise<Outcome> {
  const warm: Warm = {};
  try {
    const outcome = await search(dir, target, examples, options, warm);
    if (outcome.code) logSolved(target, examples, outcome.code);
    return outcome;
  } finally {
    await warm.box?.destroy();
  }
}

async function search(dir: string, target: Target, examples: Example[], options: SolveOptions, warm: Warm): Promise<Outcome> {
  if (!examples.length) throw new Error("the agent needs at least one example: it is how it knows an attempt is right");
  const start = performance.now();
  // `source` stands in for the file when the function is new and not on disk yet.
  const files = localImports(dir, target.file, options.source);
  const original = files.get(target.file)!;
  const done = (o: Partial<Outcome>): Outcome => ({ code: null, tried: 0, tested: 0, passing: 0, best: 0, alreadyPasses: false, seconds: (performance.now() - start) / 1000, ...o });
  if (!target.stub && (await runExamples(files, target.file, target.name, [original], examples, warm))[0] === examples.length) return done({ alreadyPasses: true, best: examples.length });

  const plan = [...(target.stub ? [] : [REPAIR]), ...(options.ways ?? attemptsFor())].slice(0, options.rounds);
  // One of the ways shows the model the examples, so the target has to carry them.
  const described: Target = { ...target, examples };
  const baseline = new Set(typeErrors(dir, target.file, original));
  const seen = new Set<string>();
  let tried = 0, tested = 0, best = 0;
  /** Versions that miss exactly one example. Only kept when `allowMiss`. */
  const near: string[] = [];
  // The model writes the next batch while this one is tested. Seeds are per round, so the results do not change.
  const unused = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, unused.signal]) : unused.signal;
  // A single run of the model leaves most cores idle, so several batches are written at once (about 2.6x more
  // batches a second with four). Seeds are per round and rounds are read in order, so the answer does not change.
  const batches = new Map<number, Promise<string[]>>();
  const ask = (round: number) => {
    let batch = batches.get(round);
    if (!batch) {
      batch = propose(described, plan[round]!, (options.seed ?? 1) * 1000 + round, signal);
      batch.catch(() => {}); // Read later, or dropped when the search ends first.
      batches.set(round, batch);
    }
    return batch;
  };
  /** A pass that plain code helped choose. Used only if the search finds nothing the model wrote itself. */
  let fallback: { code: string; passing: number; rank: number } | undefined;
  try {
    for (const [round, source] of plan.entries()) {
      if (options.signal?.aborted) break;
      options.onStep?.({ kind: "batch", label: source.label, round: round + 1, rounds: plan.length });
      const current = ask(round);
      for (let next = round + 1; next < Math.min(plan.length, round + AT_ONCE); next++) ask(next);
      const proposals = await current.catch((e: unknown) => { if (options.signal?.aborted) return []; throw e; });
      if (options.signal?.aborted) break;
      tried += BATCH;
      const fresh = [...new Set(proposals)].filter((p) => !seen.has(p.replace(/\s+/g, "")));
      for (const p of fresh) seen.add(p.replace(/\s+/g, ""));
      if (!fresh.length) { options.onStep?.({ kind: "tested", fresh: 0, best, of: examples.length, tried }); continue; }
      const versions = fresh.map((code) => replaceFunction(original, target.name, code));
      const scores = await runExamples(files, target.file, target.name, versions, examples, warm);
      tested += fresh.length;
      best = Math.max(best, ...scores);
      if (options.allowMiss && examples.length >= 5) fresh.forEach((code, i) => { if (scores[i] === examples.length - 1) near.push(code); });
      options.onStep?.({ kind: "tested", fresh: fresh.length, best, of: examples.length, tried });
      // Shortest first: with equal evidence, the version with less in it has less room to be wrong.
      const passing = fresh.map((code, i) => ({ code, version: versions[i]!, score: scores[i]! }))
        .filter((p) => p.score === examples.length)
        .sort((a, b) => a.code.length - b.code.length);
      // The type check is the slow part, so it stops at the first version that gets through it.
      const chosen = passing.find((p) => !typeErrors(dir, target.file, p.version).some((e) => !baseline.has(e)));
      if (chosen && !tuned.has(chosen.code)) return done({ code: chosen.code, tried, tested, passing: passing.length, best });
      // Passing versions are sorted by length, so one the model wrote may sit behind a shorter one that code chose.
      const own = chosen && passing.find((p) => !tuned.has(p.code) && !typeErrors(dir, target.file, p.version).some((e) => !baseline.has(e)));
      if (own) return done({ code: own.code, tried, tested, passing: passing.length, best });
      // Among code's own choices the shortest is not the best: "> 49" is shorter than ">= 50" and wrong at 49.5.
      const picked = chosen && passing.filter((p) => tuned.has(p.code)).sort((a, b) => tuned.get(a.code)! - tuned.get(b.code)!).find((p) => !typeErrors(dir, target.file, p.version).some((e) => !baseline.has(e)));
      if (picked && (!fallback || tuned.get(picked.code)! < fallback.rank)) fallback = { code: picked.code, passing: passing.length, rank: tuned.get(picked.code)! };
      // After one pass through every way, two different versions that miss the same single example are likelier a wrong example than bad luck.
      if (!fallback && options.allowMiss && round >= 11 && new Set(near).size >= 2) break;
    }
    if (!fallback && options.allowMiss && near.length && !options.signal?.aborted) {
      for (const code of [...new Set(near)].sort((a, b) => a.length - b.length).slice(0, 8)) {
        const version = replaceFunction(original, target.name, code);
        if (typeErrors(dir, target.file, version).some((e) => !baseline.has(e))) continue;
        const missed: Example[] = [];
        for (const example of examples) if ((await runExamples(files, target.file, target.name, [version], [example], warm))[0] !== 1) missed.push(example);
        if (missed.length === 1) return done({ near: { code, missed }, tried, tested, best });
      }
    }
    return done({ ...(fallback && !options.signal?.aborted ? { code: fallback.code, passing: fallback.passing } : {}), tried, tested, best });
  } finally {
    // Wait for the dropped batch to stop, so no model program is left running.
    unused.abort();
    await Promise.allSettled(batches.values());
  }
}
