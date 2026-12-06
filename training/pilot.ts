// The agent. Plain code decides which tool to use next; the from-scratch model only proposes code.
// You give short commands, not English. For `fix`, your tests are the task: it runs them, picks suspect
// functions, asks the model for versions, tries each one against the tests, keeps what helps, and repeats.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import ts from "typescript";
import { added, commandArgv, typeCheck, type AgentEvent, type CommandRecord, type Runner, type Turn } from "../packages/harness/src/agent.ts";
import type { Memory } from "../packages/harness/src/memory.ts";
import { Sandbox } from "../packages/harness/src/sandbox.ts";
import { projectFiles, Stage } from "../packages/harness/src/stage.ts";
import { IMAGE } from "../packages/eval/src/task.ts";
import { tuned, BATCH, localImports, parseExample, propose, REPAIR, replaceFunction, REWRITE, runExamples, solve, targetsIn, type Example, type Source, type Target } from "./agent.ts";
import { paramsOf } from "./ask.ts";
import { direct, readRequest, type BuildResult, type ExtraTool, type Provider } from "./director.ts";
import { existing, mentionsIn } from "./mentions.ts";
import type { McpHub } from "./mcp.ts";
import { skillBrief, type Skill } from "./skills.ts";
import { current } from "./settings.ts";
import { loadTools, runShell, toolBrief, type CommandTool } from "./commands.ts";
import { fixChain, isTest, keys, loadScript, staticProblems, unitsOf, type Problem, type Unit } from "./checks.ts";
import { ensureExported, findName, looksLikeLine, merge, chooseHome, homeIn, namedFile, parseLine, readSaved, renderSpec, specFile, stubFor, type Line, type Place } from "./prompt.ts";

export const COMMANDS: [string, string][] = [
  ["build <what you want, in english>", "a local ollama model plans small functions; our model writes them"],
  ["total([1, 2]) => 3     (or: parse(\"x\") throws)", "say what should be true. one per line, then enter on an empty line"],
  ["press enter (or: fix)", "check everything, find what is wrong, fix what it can"],
  ["write <file> <first line> ;; in => out ;; in => out", "write one function from examples"],
  ["rename <old> <new>", "rename a function or type in every file"],
  ["test [file]  |  run <file>  |  script <name>", "run in the offline sandbox"],
  ["ls [folder]  |  read <file>  |  search <text>", "look at the project"],
  ["note <text>", "save a note about this project"],
];

export type Score = { ok: boolean; pass: number; fail: number };
/** Runs the tests once for each version of one file. */
export type Scorer = (dir: string, file: string, versions: string[], testArgv: string[], signal?: AbortSignal) => Promise<Score[]>;
export type Proposer = (target: Target, source: Source, seed: number, signal?: AbortSignal) => Promise<string[]>;

export const counts = (output: string) => ({ pass: Number(/^\s*(\d+) pass$/m.exec(output)?.[1] ?? 0), fail: Number(/^\s*(\d+) fail$/m.exec(output)?.[1] ?? 0) });
const PER_TEST_MS = 5_000;
const BY_NUMBERS = "the model chose what to compare; plain code picked the number and the comparison";

/** All versions run inside one offline container, one after another, each with its own time limit. */
export const sandboxScorer: Scorer = async (dir, file, versions, testArgv, signal) => {
  const copy = mkdtempSync(join(tmpdir(), "one-try-"));
  const nonce = crypto.randomUUID();
  let box: Sandbox | undefined;
  const stop = () => void box?.destroy().catch(() => {});
  try {
    for (const path of projectFiles(dir)) { mkdirSync(dirname(join(copy, path)), { recursive: true }); copyFileSync(join(dir, path), join(copy, path)); }
    mkdirSync(join(copy, "__acts_try__"));
    versions.forEach((v, i) => writeFileSync(join(copy, "__acts_try__", `${i}.txt`), v));
    writeFileSync(join(copy, "__acts_run__.mjs"), `import { readFileSync, writeFileSync } from "node:fs";
for (let i = 0; i < ${versions.length}; i++) {
  writeFileSync(${JSON.stringify(file)}, readFileSync("__acts_try__/" + i + ".txt"));
  const r = Bun.spawnSync(${JSON.stringify(testArgv)}, { timeout: ${PER_TEST_MS}, stdout: "pipe", stderr: "pipe", maxBuffer: 100000 });
  const text = r.stdout.toString() + r.stderr.toString();
  const n = (word) => Number(new RegExp("^\\\\s*(\\\\d+) " + word + "$", "m").exec(text)?.[1] ?? 0);
  console.log(${JSON.stringify(nonce)}, i, r.exitCode === 0 ? 1 : 0, n("pass"), n("fail"));
}\n`);
    box = await Sandbox.start(IMAGE).catch((e: unknown) => { throw new Error(`could not start the sandbox. is Docker running? try: orb start (${e instanceof Error ? e.message : e})`); });
    signal?.addEventListener("abort", stop, { once: true });
    await box.copyIn(copy);
    const result = await box.exec(["bun", "__acts_run__.mjs"], 20_000 + (PER_TEST_MS + 500) * versions.length);
    const scores: Score[] = versions.map(() => ({ ok: false, pass: 0, fail: 0 }));
    for (const line of result.stdout.split("\n")) {
      const [token, i, ok, pass, fail] = line.split(" ");
      if (token === nonce && scores[Number(i)]) scores[Number(i)] = { ok: ok === "1", pass: Number(pass), fail: Number(fail) };
    }
    return scores;
  } finally {
    signal?.removeEventListener("abort", stop);
    await box?.destroy().catch(() => {});
    rmSync(copy, { recursive: true, force: true });
  }
};

/** Which source files throw while being imported, in the sandbox. */
export type Loader = (dir: string, files: string[], signal?: AbortSignal) => Promise<[string, string][]>;

export const sandboxLoader: Loader = async (dir, files, signal) => {
  if (!files.length) return [];
  const copy = mkdtempSync(join(tmpdir(), "acts-load-"));
  const nonce = crypto.randomUUID();
  let box: Sandbox | undefined;
  const stop = () => void box?.destroy().catch(() => {});
  try {
    for (const path of projectFiles(dir)) { mkdirSync(dirname(join(copy, path)), { recursive: true }); copyFileSync(join(dir, path), join(copy, path)); }
    writeFileSync(join(copy, "__acts_load__.mjs"), loadScript(files, nonce));
    box = await Sandbox.start(IMAGE).catch((e: unknown) => { throw new Error(`could not start the sandbox. is Docker running? try: orb start (${e instanceof Error ? e.message : e})`); });
    signal?.addEventListener("abort", stop, { once: true });
    await box.copyIn(copy);
    const result = await box.exec(["bun", "__acts_load__.mjs"], 20_000 + 3_500 * files.length);
    return result.stdout.split("\n").flatMap((line) => (line.startsWith(`${nonce} `) ? [JSON.parse(line.slice(nonce.length + 1)) as [string, string]] : []))
      // An installed package that is missing here, or a server the timeout stopped, is not a fault in the code.
      .filter(([, message]) => !/Cannot find (package|module) '[^./]|stopped while loading/.test(message));
  } finally {
    signal?.removeEventListener("abort", stop);
    await box?.destroy().catch(() => {});
    rmSync(copy, { recursive: true, force: true });
  }
};

const word = (text: string, name: string) => new RegExp(`(?<![\\w$])${name.replace(/\$/g, "\\$")}(?![\\w$])`).test(text);
const isStub = (file: string, code: string, name: string) => targetsIn(file, code).some((t) => t.name === name && t.stub);

/** Code the failing tests can reach, most likely culprits first. Test files are never changed. */
export function suspects(stage: Stage, testFiles: string[], output: string): (Unit & { stub: boolean })[] {
  const reached = new Map<string, string>();
  const tests: string[] = [];
  for (const test of testFiles) {
    tests.push(stage.read(test));
    try { for (const [path, code] of localImports(stage.dir, test)) if (!isTest(path)) reached.set(path, code); } catch { /* an import the path guard refuses */ }
  }
  const rank = (u: Unit & { stub: boolean }) => (u.stub ? 4 : 0) + (word(output, u.name) ? 2 : 0) + (tests.some((x) => word(x, u.name)) ? 1 : 0);
  return [...reached].flatMap(([path, code]) => unitsOf(path, code).map((u) => ({ ...u, stub: isStub(path, code, u.name) }))).sort((a, b) => rank(b) - rank(a)).slice(0, 12);
}

const swapUnit = (code: string, unit: Unit, text: string) => code.slice(0, unit.start) + text + code.slice(unit.end);
const targetFor = (code: string, unit: Unit): Target => targetsIn(unit.file, code).find((t) => t.name === unit.name && t.text === unit.text) ?? { file: unit.file, name: unit.name, head: "", doc: "", text: unit.text, stub: false, examples: [] };

/** What the director knows about a new function and the lines alone do not say. */
type Hint = { head: string; doc: string; /** A file or folder the user pointed at with @. */ into?: string };
/** A request with more than one part: worth asking the director once more whether it left something out. */
const MULTI_PART = /,|;|\band\b|\balso\b|\bthen\b|\bplus\b/i;

export type PilotOptions = { director?: Provider; /** The command line tools the director may run (default: bri, ibx, one and the user's config). */ commands?: CommandTool[]; /** Asks the person before a command runs in `ask` mode. Without it, `ask` mode runs nothing. */ approve?: (what: string) => Promise<boolean>; /** MCP servers the user connected. Their tools are offered to the director. */ mcp?: McpHub;  root: string; memory: Memory; run: Runner; score?: Scorer; propose?: Proposer; load?: Loader; examples?: typeof runExamples; solve?: typeof solve; timeLimitMs?: number };
export type SendOptions = { onEvent?: (e: AgentEvent) => void; signal?: AbortSignal; /** Skills the user asked for with /name. Only the director reads them. */ skills?: Skill[] };
type Outcome = { ok: boolean; answer: string };

export class Pilot {
  private pending: { stage: Stage; request: string; turn: Turn } | undefined;
  /** Which file the user meant, when a name is in several. */
  private readonly chosen = new Map<string, string>();
  private question: { name: string; files: string[]; request: string } | undefined;
  /** What the director last answered in words instead of building ("which one?"), so the next request can answer it. */
  private asked: { request: string; said: string; at: string } | undefined;
  constructor(readonly options: PilotOptions) {}

  /** True while changes wait for the user's yes or no. */
  get waiting(): boolean { return this.pending !== undefined; }

  private skills: Skill[] = [];

  async send(request: string, { onEvent = () => {}, signal, skills = [] }: SendOptions = {}): Promise<Turn> {
    if (this.pending) throw new Error("answer the pending changes first");
    this.skills = skills;
    const stage = new Stage(this.options.root);
    let keep = false;
    try {
      const initial = typeCheck(stage);
      const commands: CommandRecord[] = [];

      const tool = (label: string) => onEvent({ type: "tool", label });
      const result = (ok: boolean, summary: string) => onEvent({ type: "result", ok, summary });
      const newErrors = () => { const now = initial ? typeCheck(stage) : null; return now ? added(initial!, now) : []; };
      const write = (path: string, text: string) => { stage.write(path, text); for (const c of commands) c.current = false; };
      /** One command in a clean sandbox. Its real exit status is what gets reported. */
      const exec = async (kind: "test" | "script" | "file", target: string) => {
        const argv = commandArgv(stage, kind, target);
        tool(`run ${argv.join(" ")}`);
        const r = await this.options.run(stage.dir, argv, signal);
        commands.push({ command: argv.join(" "), ok: r.ok, current: true });
        const n = counts(r.output);
        result(r.ok, kind === "test" ? `${n.pass} pass, ${n.fail} fail` : r.ok ? "succeeded" : "failed");
        return { ...r, argv };
      };

      let outcome: Outcome;
      try {
        outcome = await this.dispatch(request.trim(), { stage, signal, onEvent, tool, result, newErrors, write, exec });
      } catch (error) {
        outcome = { ok: false, answer: error instanceof Error ? error.message : String(error) };
      }
      const status: Turn["status"] = signal?.aborted ? "stopped" : outcome.ok ? "done" : "failed";
      const turn: Turn = { status, answer: signal?.aborted ? "" : outcome.answer, changes: stage.changes(), commands, newTypeErrors: newErrors(), typeChecked: initial !== null };
      if (turn.changes.length && status !== "stopped") {
        this.pending = { stage, request, turn };
        keep = true;
      } else this.options.memory.record({ request, answer: status, files: [], applied: null });
      return turn;
    } finally {
      if (!keep) stage.dispose();
    }
  }

  private async dispatch(request: string, t: Tools): Promise<Outcome> {
    const inputs = request.split("\n").map((l) => l.trim()).filter(Boolean);
    if (inputs.length && inputs.every(looksLikeLine)) return this.prompt(inputs, request, t);
    const answer = /^use (\d+)$/.exec(request);
    if (answer && this.question) {
      const { name, files, request: earlier } = this.question;
      const file = files[Number(answer[1]) - 1];
      if (!file) return { ok: false, answer: `pick 1 to ${files.length}` };
      this.chosen.set(name, file);
      this.question = undefined;
      return this.dispatch(earlier, t);
    }
    const [verb = "", ...words] = (request || "fix").split(/\s+/);
    const rest = request.slice(verb.length).trim();
    const path = (words[0] ?? "").replace(/^@/, "").replace(/^\.\//, "");
    const say = (answer: string, ok = true) => ({ ok, answer });
    // A skill is for the director, so a request that uses one is English. So is a command word followed by something
    // that is not a file here: "check this" is a request, not `check <file>`.
    const FILE_VERBS = new Set(["read", "fix", "check", "test", "run", "script"]);
    // Only a plain word counts: `src/x.ts` or `.env` is meant as a file, and must be refused as one if it is not allowed.
    const plainWord = path !== "" && !/[/.]/.test(path);
    const notAFile = plainWord && !t.stage.exists(path) && !t.stage.files().some((f) => f.startsWith(`${path}/`));
    if (this.skills.length || (FILE_VERBS.has(verb) && notAFile)) return this.build(request, request, t);
    switch (verb) {
      case "ls": {
        const files = t.stage.files().filter((f) => !path || f === path || f.startsWith(`${path.replace(/\/$/, "")}/`));
        return say(files.slice(0, 200).join("\n") || "no files there", files.length > 0);
      }
      case "read": {
        const lines = t.stage.read(path).split("\n");
        return say(`${lines.slice(0, 200).join("\n")}${lines.length > 200 ? `\n... ${lines.length - 200} more lines` : ""}`);
      }
      case "search": {
        if (!rest) return say("search what? example: search total", false);
        const hits: string[] = [];
        for (const f of t.stage.files()) {
          if (hits.length >= 50) break;
          let text: string;
          try { text = t.stage.read(f); } catch { continue; }
          if (!text.includes("\0")) text.split("\n").forEach((l, i) => { if (hits.length < 50 && l.includes(rest)) hits.push(`${f}:${i + 1}: ${l.trim().slice(0, 150)}`); });
        }
        return say(hits.join("\n") || "no matches", hits.length > 0);
      }
      case "note": {
        if (!rest) return say("note what?", false);
        this.options.memory.remember(rest);
        return say("saved. /memory shows your notes.");
      }
      case "test": case "run": case "script": {
        if (verb !== "test" && !path) return say(`${verb} what?`, false);
        const r = await t.exec(verb === "run" ? "file" : verb, path);
        return say(r.output.slice(-4_000), r.ok);
      }
      case "build": return this.build(rest, request, t);
      case "rename": return this.rename(words, t);
      case "write": return this.writeFunction(rest, t);
      case "fix": case "check": return this.fix(path, t);
      // Anything else is English. The director reads it and plans small functions; our model writes them. Same as `build`.
      default: return this.build(request, request, t);
    }
  }

  /** Everything that can be checked without being told what to check. */
  private async inspect(target: string, t: Tools): Promise<Findings> {
    const { stage } = t;
    t.tool("check types and lint");
    const found = staticProblems(stage);
    t.result(found !== null && found.length === 0, found === null ? "too many files, not checked" : `${found.length} problem(s)`);
    const testFiles = stage.files().filter((f) => (target ? f === target : /\.(test|spec)\.[cm]?tsx?$/.test(f)));
    const tests = testFiles.length ? await t.exec("test", target) : undefined;
    const sources = stage.files().filter((f) => /\.[cm]?tsx?$/.test(f) && !isTest(f) && !/\.d\.ts$|\.config\./.test(f));
    const loads: [string, string][] = [];
    if (sources.length && sources.length <= 40 && !t.signal?.aborted) {
      t.tool(`load ${sources.length} file(s)`);
      loads.push(...await (this.options.load ?? sandboxLoader)(stage.dir, sources, t.signal));
      t.result(!loads.length, loads.length ? loads.map(([f, m]) => `${f}: ${m}`).join(" | ").slice(0, 200) : "all load");
    }
    const examples: Findings["examples"] = [];
    const empty: Target[] = [];
    for (const file of sources.filter((f) => f.endsWith(".ts"))) {
      const code = stage.read(file);
      for (const fn of targetsIn(file, code)) {
        if (!fn.examples.length) { if (fn.stub) empty.push(fn); continue; }
        if (t.signal?.aborted || examples.length >= 20) continue;
        t.tool(`check @example of ${fn.name}`);
        const [passed = 0] = await (this.options.examples ?? runExamples)(localImports(stage.dir, file), file, fn.name, [code], fn.examples);
        t.result(passed === fn.examples.length, `${passed} of ${fn.examples.length} pass`);
        examples.push({ target: fn, passed });
      }
    }
    let lint: Findings["lint"];
    let scripts: Record<string, unknown> = {};
    try { scripts = (JSON.parse(stage.read("package.json")) as { scripts?: Record<string, unknown> }).scripts ?? {}; } catch { /* no package.json */ }
    if (Object.hasOwn(scripts, "lint") && !t.signal?.aborted) {
      const r = await t.exec("script", "lint");
      lint = r.ok ? "passed" : /command not found|not found: |Cannot find (package|module)|Script not found/i.test(r.output) ? "could not run here (it needs installed packages)" : `failed:\n${r.output.slice(-600)}`;
    }
    return { static: found ?? [], checkedTypes: found !== null, testFiles, tests, loads, examples, empty: testFiles.length ? [] : empty, lint };
  }

  private async fix(target: string, t: Tools): Promise<Outcome> {
    if (target && !t.stage.files().includes(target)) return { ok: false, answer: `no file ${target}` };
    if (!t.stage.files().some((f) => /\.[cm]?tsx?$/.test(f))) return { ok: false, answer: "no TypeScript files here." };
    const started = performance.now();
    const clock = { over: () => performance.now() - started > (this.options.timeLimitMs ?? 300_000) };
    const first = await this.inspect(target, t);
    if (!problemsIn(first).length) return { ok: true, answer: `nothing found.\n${whatWasChecked(first)}` };
    const fixed: string[] = [];
    this.fixStatic(t, fixed);
    let asked = await this.modelStatic(t, fixed, clock);
    // A repair can expose a problem the compiler knows how to fix.
    this.fixStatic(t, fixed);
    if (first.tests && !first.tests.ok && !t.signal?.aborted) asked += await this.fixTests(target, first.testFiles, t, fixed, clock);
    for (const { target: fn, passed } of first.examples) {
      if (passed === fn.examples.length || t.signal?.aborted || clock.over()) continue;
      const code = t.stage.read(fn.file);
      const now = targetsIn(fn.file, code).find((x) => x.name === fn.name);
      if (!now) continue;
      t.tool(`fix ${fn.name} using its @example lines`);
      const solved = await solve(t.stage.dir, now, now.examples, { ...(t.signal ? { signal: t.signal } : {}), onStep: (s) => { if (s.kind === "batch") t.onEvent({ type: "thinking", what: `${s.label}: ${fn.name}` }); } });
      asked += solved.tried;
      if (solved.code) { t.write(fn.file, replaceFunction(code, fn.name, solved.code)); fixed.push(`${fn.name} in ${fn.file} (model, checked by its examples)`); t.result(true, "all examples pass"); }
      else t.result(solved.alreadyPasses, solved.alreadyPasses ? "passes now" : "no version passed");
    }
    if (t.signal?.aborted) return { ok: false, answer: "" };
    const last = fixed.length ? await this.inspect(target, t) : first;
    const left = problemsIn(last);
    return {
      ok: !left.length,
      answer: [
        fixed.length ? `fixed:\n${fixed.map((f) => `  ${f}`).join("\n")}` : "i could not fix anything.",
        left.length ? `still wrong (${left.length}):\n${left.slice(0, 8).map((x) => `  ${x}`).join("\n")}` : "no check reports a problem now.",
        `${asked} attempts from the model, ${Math.round((performance.now() - started) / 1000)}s.`,
        whatWasChecked(last),
      ].join("\n"),
    };
  }

  /** The compiler's own fixes, kept only when they remove a problem and add none. No model. */
  private fixStatic(t: Tools, fixed: string[]): void {
    for (let round = 0; round < 25 && !t.signal?.aborted; round++) {
      const before = staticProblems(t.stage);
      if (!before?.length) break;
      let applied = false;
      for (const problem of before.slice(0, 25)) {
        const fix = fixChain(t.stage, problem, before, added);
        if (!fix) continue;
        for (const [file, text] of fix.files) t.write(file, text);
        t.tool(`edit ${[...fix.files.keys()].join(", ")}: ${fix.what}`);
        t.result(true, `${fix.left} problem(s) left`);
        fixed.push(`${problem.file}:${problem.line} ${fix.what} (compiler)`);
        applied = true;
        break;
      }
      if (!applied) break;
    }
  }

  /** The model's turn at what the compiler could not fix. */
  private async modelStatic(t: Tools, fixed: string[], clock: { over: () => boolean }): Promise<number> {
    const ask = this.options.propose ?? propose;
    let asked = 0, seed = 101;
    const skipped = new Set<string>();
    while (!t.signal?.aborted && !clock.over()) {
      const before = staticProblems(t.stage) ?? [];
      // Unused names are left alone: deleting code is not a fix, and often the unused name marks the real bug.
      const problem = before.find((p) => !isTest(p.file) && ![6133, 6192, 6196, 6198].includes(p.code) && !skipped.has(`${p.file}: ${p.message}`));
      if (!problem) break;
      skipped.add(`${problem.file}: ${problem.message}`);
      const code = t.stage.read(problem.file);
      const unit = unitsOf(problem.file, code).find((u) => u.start <= problem.at && problem.at <= u.end);
      if (!unit) continue;
      const target = targetFor(code, unit);
      for (const source of target.stub ? REWRITE.slice(0, 2) : [REPAIR]) {
        t.onEvent({ type: "thinking", what: `${source.label}: ${unit.name} in ${unit.file}` });
        const proposals = await ask(target, source, seed++, t.signal);
        asked += BATCH;
        const best = [...new Set(proposals)].filter((p) => p !== unit.text).map((p) => ({ text: swapUnit(code, unit, p), size: p.length }))
          .map((c) => ({ ...c, after: staticProblems(t.stage, new Map([[unit.file, c.text]]))! }))
          .filter((c) => c.after.length < before.length && !added(keys(before), keys(c.after)).length)
          .sort((a, b) => a.after.length - b.after.length || a.size - b.size)[0];
        if (!best) continue;
        t.write(unit.file, best.text);
        t.tool(`edit ${unit.file}: ${unit.name} (${source.label})`);
        t.result(true, `${best.after.length} problem(s) left`);
        fixed.push(`${unit.name} in ${unit.file} (model, only the type check supports this)`);
        break;
      }
    }
    return asked;
  }

  private async fixTests(target: string, testFiles: string[], t: Tools, fixed: string[], clock: { over: () => boolean }, leave: ReadonlySet<string> = new Set()): Promise<number> {
    const { stage } = t;
    let run = await t.exec("test", target);
    const score = this.options.score ?? sandboxScorer;
    const ask = this.options.propose ?? propose;
    let now = counts(run.output);
    let output = run.output;
    const tried = new Set<string>();
    let asked = 0, seed = 1;
    // Cheapest first: small repairs everywhere, then rewrites of unfinished functions, then rewrites of the rest.
    const plan: { source: Source; wants: (x: { stub: boolean }) => boolean }[] = [
      { source: REPAIR, wants: (x) => !x.stub },
      ...REWRITE.map((source) => ({ source, wants: (x: { stub: boolean }) => x.stub })),
      { source: { ...REPAIR, temperature: 1.0 }, wants: (x) => !x.stub },
      ...REWRITE.map((source) => ({ source, wants: (x: { stub: boolean }) => !x.stub })),
    ];
    let progressed = true;
    while (progressed && !run.ok && !t.signal?.aborted && !clock.over()) {
      progressed = false;
      const list = suspects(stage, testFiles, output).filter((u) => !leave.has(u.name));
      search: for (const { source, wants } of plan) {
        for (const unit of list.filter(wants)) {
          if (t.signal?.aborted || clock.over()) break search;
          const current = stage.read(unit.file);
          const fn = targetFor(current, unit);
          // Writing from scratch needs a function header; arrow functions and methods only get small repairs.
          if (source.weights !== "repair" && !fn.head) continue;
          t.onEvent({ type: "thinking", what: `${source.label}: ${unit.name} in ${unit.file}` });
          const proposals = await ask(fn, source, seed++, t.signal);
          asked += BATCH;
          const fresh = [...new Set(proposals)].filter((p) => { const key = `${unit.file}\0${unit.name}\0${p.replace(/\s+/g, "")}`; if (p === unit.text || tried.has(key)) return false; tried.add(key); return true; });
          if (!fresh.length || t.signal?.aborted) continue;
          const versions = fresh.map((code) => swapUnit(current, unit, code));
          const scores = await score(stage.dir, unit.file, versions, run.argv, t.signal);
          // Better means more tests pass and fewer fail. A version that only makes failures vanish does not count.
          const better = fresh.map((code, i) => ({ code, version: versions[i]!, ...scores[i]! }))
            .filter((c) => c.pass > now.pass && (c.ok || c.fail < now.fail))
            .sort((a, b) => Number(b.ok) - Number(a.ok) || b.pass - a.pass || a.code.length - b.code.length);
          const errors = keys(staticProblems(stage) ?? []);
          const candidate = better.find((c) => !added(errors, keys(staticProblems(stage, new Map([[unit.file, c.version]])) ?? [])).length);
          if (!candidate) continue;
          t.write(unit.file, candidate.version);
          t.tool(`edit ${unit.file}: ${unit.name} (${source.label})`);
          t.result(true, `${candidate.pass} pass, ${candidate.fail} fail`);
          fixed.push(`${unit.name} in ${unit.file} (model, checked by your tests)`);
          progressed = true;
          break search;
        }
      }
      if (progressed) {
        run = await t.exec("test", target);
        now = counts(run.output);
        output = run.output;
      }
    }
    return asked;
  }

  /** The lines say what must be true. Everything else (files, signatures, what to change) is worked out here. */
  /** `ready` is a version of the one new function that was already searched for and passes its lines. */
  private async prompt(inputs: string[], request: string, t: Tools, hint?: Hint, ready?: string): Promise<Outcome> {
    const { stage } = t;
    // A failure puts the files back to how this request found them, which may already include earlier work.
    const before = new Map(stage.changes().map((c) => [c.path, c.after]));
    const restore = () => {
      for (const c of stage.changes()) {
        const kept = before.get(c.path);
        if (kept === undefined) stage.revert(c.path);
        else if (kept !== c.after) t.write(c.path, kept);
      }
    };
    const fail = (answer: string): Outcome => ({ ok: false, answer });
    const parsed = inputs.map(parseLine);
    const wrong = parsed.find((p): p is { problem: string } => "problem" in p);
    if (wrong) return fail(wrong.problem);
    const spec = specFile(stage);
    const hadSpec = stage.exists(spec);
    const saved = hadSpec ? readSaved(stage.read(spec)) : [];
    if (!Array.isArray(saved)) return fail(saved.problem);
    const merged = merge(saved, parsed as Line[]);
    if ("problem" in merged) return fail(merged.problem);
    const asked = parsed as Line[];

    // Find each function, or add an unfinished one with types read from the values.
    const places = new Map<string, Place>();
    const created: { name: string; file: string; head: string }[] = [];
    const exported: string[] = [];
    for (const name of [...new Set(merged.lines.map((l) => l.name))]) {
      let files = findName(stage, name);
      const chosen = this.chosen.get(name);
      if (chosen && files.includes(chosen)) files = [chosen];
      if (files.length > 1) {
        this.question = { name, files, request };
        return fail(`${name} is in ${files.length} files. type use and a number:\n${files.map((f, i) => `  use ${i + 1}   ${f}`).join("\n")}`);
      }
      let file = files[0];
      if (!file) {
        const inferred = stubFor(name, merged.lines.filter((l) => l.name === name));
        const stub = hint ? { head: hint.head, code: `${hint.doc ? `/** ${hint.doc} */\n` : ""}${hint.head}\n  return undefined as never; // TODO\n}\n` } : inferred;
        if (merged.lines.filter((l) => l.name === name).every((l) => l.expected === null)) return fail(`${name} does not exist yet. give at least one line with a result, not only throws.`);
        const home = hint?.into ? homeIn(stage, hint.into, hint.head) : chooseHome(stage, { head: hint?.head ?? inferred.head, doc: hint?.doc ?? "" });
        file = home.file;
        const current = stage.exists(file) ? stage.read(file) : "";
        t.write(file, `${current.trim() ? `${current.trimEnd()}\n\n` : ""}${stub.code}`);
        created.push({ name, file, head: stub.head });
        t.tool(`new function in ${file} (${home.why})`);
        t.result(true, stub.head.replace(/ \{$/, ""));
      } else {
        t.tool(`found ${name} in ${file}`);
      }
      const { code, isAsync } = ensureExported(file, stage.read(file), name);
      if (code !== stage.read(file)) { t.write(file, code); exported.push(`${name} in ${file}`); }
      places.set(name, { file, isAsync });
    }
    t.write(spec, renderSpec(merged.lines, places));

    let run = await t.exec("test", spec);
    if (run.ok) {
      if (!created.length && merged.lines.length === saved.length && !merged.replaced.length) {
        restore();
        return { ok: true, answer: "all of these are already true. nothing changed." };
      }
      return { ok: true, answer: `all of these are already true. saving them in ${spec} so later changes keep them.` };
    }

    const started = performance.now();
    const clock = { over: () => performance.now() - started > (this.options.timeLimitMs ?? 300_000) };
    const fixed: string[] = [];
    let attempts = 0;
    // A new or empty function has to satisfy all of its lines at once. Keeping a half-right body would only mislead.
    const leave = new Set<string>();
    for (const [name, { file }] of places) {
      if (t.signal?.aborted || clock.over() || !file.endsWith(".ts")) continue;
      const code = stage.read(file);
      const target = targetsIn(file, code).find((x) => x.name === name);
      const examples = merged.lines.filter((l) => l.name === name && l.expected !== null).map((l): Example => ({ call: l.call, expected: l.expected! }));
      if (!target?.stub || !examples.length) continue;
      t.tool(`write ${name}`);
      // With no inputs the lines can only name one value, so there is nothing for the model to work out.
      const values = new Set(examples.map((x) => x.expected));
      if (merged.lines.every((l) => l.name !== name || !l.args.length) && values.size === 1 && !paramsOf(target.head).length) {
        t.write(file, replaceFunction(code, name, `${target.head}\n  return ${examples[0]!.expected};\n}`));
        fixed.push(`wrote ${name} in ${file} (no inputs, so the value comes from your line, not the model)`);
        t.result(true, "returns the value from your line");
        continue;
      }
      const solved: { code: string | null; tried: number } = ready !== undefined ? { code: ready, tried: 0 } : await (this.options.solve ?? solve)(stage.dir, target, examples, {
        ...(t.signal ? { signal: t.signal } : {}),
        onStep: (s) => { if (s.kind === "batch") t.onEvent({ type: "thinking", what: `${s.label}: round ${s.round} of ${s.rounds}` }); },
      });
      attempts += solved.tried;
      if (solved.code) {
        t.write(file, replaceFunction(code, name, solved.code));
        fixed.push(`wrote ${name} in ${file}${tuned.has(solved.code) ? ` (${BY_NUMBERS})` : ""}`);
        t.result(true, "passes its lines");
      }
      else { leave.add(name); t.result(false, `no version passed all ${examples.length} line(s)`); break; }
    }
    // A new function that cannot be written already decides the request. Changing other code would not help.
    if (leave.size && !t.signal?.aborted) {
      restore();
      return fail(`i could not make all of it true: no version of ${[...leave].join(", ")} passed. nothing changed.\n${attempts} attempts from the model, ${Math.round((performance.now() - started) / 1000)}s.\ntip: give lines for the smaller functions it is built from, one prompt at a time.`);
    }
    if (!t.signal?.aborted) {
      this.fixStatic(t, fixed);
      run = await t.exec("test", spec);
      if (!run.ok) attempts += await this.fixTests(spec, [spec], t, fixed, clock, leave);
    }
    if (t.signal?.aborted) return fail("");
    // Everything: these lines, the earlier ones, and the project's own tests.
    const all = await t.exec("test", "");
    const effort = `${attempts} attempts from the model, ${Math.round((performance.now() - started) / 1000)}s.`;
    if (!all.ok) {
      const failing = counts(all.output).fail;
      // Saving lines that are not true would block every later prompt, and half a change is hard to trust.
      restore();
      return fail(`i could not make all of it true${failing ? ` (${failing} test(s) still failed)` : ""}. nothing changed.\n${effort}\ntip: give lines for the smaller functions it is built from, one prompt at a time.`);
    }
    const thin = [...new Set(asked.map((l) => l.name))].filter((n) => merged.lines.filter((l) => l.name === n).length < 3);
    return {
      ok: true,
      answer: [
        "every line is true now, and the other tests pass.",
        ...created.map((c) => `new: ${c.head.replace(/ \{$/, "")} in ${c.file}`),
        ...[...fixed, ...exported.map((e) => `added export to ${e}`)].map((f) => `  ${f}`),
        ...(merged.replaced.length ? [`replaced earlier line(s): ${merged.replaced.join(" ; ")}`] : []),
        ...(thin.length ? [`fewer than 3 lines for ${thin.join(", ")}: the code may only fit those inputs. read the diff.`] : ["that does not prove it is right for other inputs. read the diff."]),
        effort,
      ].join("\n"),
    };
  }

  /** The director splits an English request into small functions; each one goes through `prompt`. */
  /** Notes and the last few requests of this project, as plain text for the director. Capped, so it stays small. */
  private remembered(): string {
    const { notes, turns } = this.options.memory;
    const parts: string[] = [];
    if (notes.length) parts.push(`Notes the user asked you to remember about this project:\n${notes.map((n) => `- ${n}`).join("\n")}`);
    const lately = turns.slice(-5).filter((x) => x.request.trim());
    if (lately.length) parts.push(`What the user asked for lately here (oldest first):\n${lately.map((x) => `- ${x.request}${x.applied === true ? " (written)" : x.applied === false ? " (discarded)" : ""}${x.files.length ? ` [${x.files.slice(0, 3).join(", ")}]` : ""}`).join("\n")}`);
    return parts.join("\n\n").slice(0, 1_200);
  }

  private async build(wanted: string, request: string, t: Tools): Promise<Outcome> {
    if (!wanted) return { ok: false, answer: "build what? example: build helpers to add tax and check free shipping" };
    const built: string[] = [];
    const byNumbers: string[] = [];
    const dropped: string[] = [];
    const failed = new Map<string, string>();
    const tried = new Set<string>();
    const known = t.stage.files()
      .filter((f) => f.endsWith(".ts") && !isTest(f))
      .flatMap((file) => { try { return targetsIn(file, t.stage.read(file)).filter((x) => !x.stub).map((x) => ({ file, name: x.name, head: x.head.replace(/\s*\{$/, "") })); } catch { return []; } })
      .slice(0, 100);
    const started = performance.now();
    // `@path` points at a file or folder: the director is told what is in it, and new functions go there.
    const pointed = existing(t.stage.dir, mentionsIn(wanted));
    const focus = pointed.map((m) => {
      if (m.kind === "dir") return `${m.path}/ (a folder)`;
      const heads = /\.tsx?$/.test(m.path) ? (() => { try { return targetsIn(m.path, t.stage.read(m.path)).filter((x) => !x.stub).slice(0, 8).map((x) => x.head.replace(/^export\s+/, "").replace(/\s*\{$/, "")); } catch { return []; } })() : [];
      return heads.length ? `${m.path} (has: ${heads.join("; ")})` : m.path;
    });
    const into = pointed.find((m) => m.kind === "file" ? /\.tsx?$/.test(m.path) && !/\.(d|test|spec)\.tsx?$/.test(m.path) : true)?.path ?? namedFile(wanted);
    const asked_ = wanted.replace(/(^|\s)@(?=\S)/g, "$1");
    const pointedAt = focus.length ? `${asked_}\n\nThe user pointed at: ${focus.join(" | ")}. Put new functions there.` : asked_;
    // Every build starts a new conversation with the director, so a question it asked would be forgotten ("all of them").
    // Only while that request is still in this project's remembered history: /clear and /forget end it.
    const earlier = this.asked && this.options.memory.turns.some((x) => x.at >= this.asked!.at) ? this.asked : undefined;
    const task = earlier ? `${pointedAt}\n\nEarlier the user asked: "${earlier.request}". You answered: "${earlier.said}". If this message answers that, build what it chose.` : pointedAt;
    // Tools from MCP servers the user connected. They only gather facts for the plan. Plan mode calls none.
    const mcp = this.options.mcp;
    const extra: ExtraTool[] = (mcp?.directorTools() ?? []).map((d) => ({
      id: d.id, description: d.description, inputSchema: d.inputSchema,
      run: async (input) => {
        if (current().permissions === "plan") throw new Error("plan mode does not call tools. shift+tab changes the mode.");
        t.tool(`${d.server}: ${d.tool}`);
        const r = await mcp!.call(d.id, input);
        t.result(!r.isError, (r.text.split("\n")[0] ?? "").slice(0, 120) || "no text");
        return r.text;
      },
    }));
    // Shell commands. Bypass runs them as sent, ask checks with the person first, plan only writes them into PLAN.md.
    // Always offered, like a typed tool in eve: the director decides from what the request is about. Its brief says when.
    const tools = this.options.commands ?? loadTools();
    const ran = new Map<string, string>();
    const planned: string[] = [];
    if (tools.length) {
      extra.push({
        id: "run_command",
        description: "Run one line of shell in the project folder and get what it printed. Use the user's own tools (" + tools.map((x) => x.name).join(", ") + ") or anything else.",
        inputSchema: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
        run: async (input, signal) => {
          const line = String(((input ?? {}) as { command?: unknown }).command ?? "").trim();
          const mode = current().permissions;
          if (ran.has(line)) return `you already ran that. it returned:\n${ran.get(line)}\nDo not run it again: answer, or use another command.`;
          if (mode === "plan") { planned.push(line); ran.set(line, "planned"); return "planned for PLAN.md, not run"; }
          if (mode === "ask" && !(await this.options.approve?.(line))) throw new Error("the user did not approve running it");
          t.tool(`$ ${line}`);
          const r = await runShell(line, { cwd: this.options.root, signal: t.signal ? AbortSignal.any([t.signal, signal]) : signal });
          t.result(r.ok, (r.text.split("\n")[0] ?? "").slice(0, 120) || (r.ok ? "done, no output" : `failed (${r.code})`));
          const out = `${r.ok ? "exit 0" : `failed, exit ${r.code}`}\n${r.text}`.trim();
          ran.set(line, out);
          return out;
        },
      });
    }
    // Each function the director asks for starts being written at once, in parallel with the others and with the
    // director's next reply. Nothing is changed in the project until every search is done. Then each one is checked
    // and written in order, so the files are only ever edited one function at a time.
    type Job = { name: string; head: string; doc: string; lines: Line[]; found: Promise<Awaited<ReturnType<typeof solve>> | null> };
    const jobs: Job[] = [];
    const tool = async (input: unknown, _call: AbortSignal): Promise<BuildResult> => {
      const asked = readRequest(input);
      if ("problem" in asked) { t.result(false, `the director sent a bad request: ${asked.problem}`); return { ok: false, error: asked.problem }; }
      const refuse = (error: string): BuildResult => { failed.set(asked.name, error); t.result(false, `${asked.name}: ${error}`); return { ok: false, error }; };
      const key = JSON.stringify([asked.head, asked.doc, asked.lines.map((l) => l.text)]);
      // Repeating one is harmless: it is already being written. Saying ok ends the director's turn instead of costing another call.
      if (tried.has(key)) return { ok: true };
      tried.add(key);
      if (known.some((k) => k.name === asked.name)) return refuse("a function with this name already exists. the director only adds new ones.");
      // Saved lines are what the user already approved. The director may not rewrite them.
      const saved = t.stage.exists(specFile(t.stage)) ? readSaved(t.stage.read(specFile(t.stage))) : [];
      if (Array.isArray(saved) && asked.lines.some((l) => saved.some((s) => s.call === l.call && s.expected !== l.expected))) return refuse("an example contradicts a line that is already saved.");
      t.tool(`director asks for ${asked.head.replace(/^export function | \{$/g, "")}`);
      for (const l of asked.lines) t.result(true, l.text);
      const examples = asked.lines.filter((l) => l.expected !== null).map((l): Example => ({ call: l.call, expected: l.expected! }));
      const stub = `${asked.doc ? `/** ${asked.doc} */\n` : ""}${asked.head}\n  return undefined as never; // TODO\n}\n`;
      const target = targetsIn("asked.ts", stub)[0]!;
      const planning = current().permissions === "plan";
      const found = examples.length && !planning
        ? (this.options.solve ?? solve)(t.stage.dir, target, examples, {
            source: stub,
            allowMiss: true,
            ...(t.signal ? { signal: t.signal } : {}),
            onStep: (s) => { if (s.kind === "batch") t.onEvent({ type: "thinking", what: `${asked.name}: ${s.label}, round ${s.round} of ${s.rounds}` }); },
          })
        : Promise.resolve(null);
      found.catch(() => {}); // Read after the director is done.
      jobs.push({ name: asked.name, head: asked.head, doc: asked.doc, lines: asked.lines, found });
      known.push({ file: "(asked)", name: asked.name, head: asked.head.replace(/\s*\{$/, "") });
      return { ok: true };
    };
    // What the user asked it to remember, and what they asked for lately in this project. Only the director sees it.
    const brief = [skillBrief(this.skills), this.remembered(), toolBrief(tools)].filter(Boolean).join("\n\n");
    const options = { ...(this.options.director ? { provider: this.options.director } : {}), ...(t.signal ? { signal: t.signal } : {}), known, ...(brief ? { instructions: brief } : {}), ...(extra.length ? { tools: extra } : {}), onThinking: () => t.onEvent({ type: "thinking", what: "director is planning (first time loads the model)" }) };
    const run = await direct(task, tool, options);
    // Sometimes the director sends nothing at all for a big request ("chess"). One more try, told to pick plain pieces.
    if (!jobs.length && !run.text && !run.error && !ran.size && !planned.length && !t.signal?.aborted) {
      const again = await direct(`${task}\n\nCall build_function now for three to six plain pieces of this: rules and checks on numbers, text or lists. Do not answer in words alone.`, tool, options);
      run.modelSeconds += again.modelSeconds; run.modelCalls += again.modelCalls;
      if (!run.text && again.text) run.text = again.text;
      if (again.error && !run.error) run.error = again.error;
    }
    // A small model often asks for only the first function of several. One more look, while the first ones are written.
    if (jobs.length && MULTI_PART.test(wanted) && !t.signal?.aborted) {
      const more = await direct(`${task}\n\nThese are already asked for: ${jobs.map((j) => j.name).join(", ")}. Ask only for functions the request needs that are not in that list. If nothing is missing, ask for nothing.`, tool, options);
      run.modelSeconds += more.modelSeconds; run.modelCalls += more.modelCalls;
      if (!run.text && more.text) run.text = more.text;
      if (more.error && !run.error) run.error = more.error;
    }
    // Plan mode: nothing is solved or written. What the director asked for goes into PLAN.md for the person to read and build from.
    if (current().permissions === "plan" && (jobs.length || planned.length)) {
      const md = [`# Plan`, ``, `Request: ${wanted}`, ``, ...(jobs.length ? [`## Functions`, ``, ...jobs.flatMap((j) => [`### ${j.head.replace(/^export function | \{$/g, "")}`, j.doc, ``, ...j.lines.map((l) => `- \`${l.text}\``), ``])] : []), ...(planned.length ? [`## Commands`, ``, ...planned.map((c) => `- \`${c}\``), ``] : [])].join("\n");
      writeFileSync(join(this.options.root, "PLAN.md"), md);
      t.result(true, "wrote PLAN.md");
      return { ok: true, answer: `plan mode: wrote PLAN.md with ${jobs.length} function(s) and ${planned.length} command(s). nothing was built or run. shift+tab changes the mode.` };
    }
    if (jobs.length > 1) t.tool(`writing ${jobs.map((j) => j.name).join(", ")} at the same time`);
    const solved = await Promise.all(jobs.map((j) => j.found));
    for (const [i, job] of jobs.entries()) {
      if (t.signal?.aborted) break;
      const result = solved[i];
      let lines = job.lines;
      let ready = result?.code ?? undefined;
      if (!ready && result?.near) {
        const gone = new Set(result.near.missed.map((m) => m.call));
        ready = result.near.code;
        lines = lines.filter((l) => !gone.has(l.call));
        dropped.push(`${job.name}: the code disagreed with ${result.near.missed.map((m) => `${m.call} => ${m.expected}`).join(" ; ")}, so that line was left out. it may be a wrong example. read the code.`);
      }
      if (!ready && result) { failed.set(job.name, "the code model could not write it"); t.result(false, `${job.name}: no version passed all ${job.lines.length} line(s)`); continue; }
      const outcome = await this.prompt(lines.map((l) => l.text), request, t, { head: job.head, doc: job.doc, ...(into ? { into } : {}) }, ready);
      if (!outcome.ok) { failed.set(job.name, outcome.answer.split("\n")[0] ?? "it could not be written"); continue; }
      built.push(job.name);
      if (outcome.answer.includes(BY_NUMBERS)) byNumbers.push(job.name);
    }
    const seconds = Math.round((performance.now() - started) / 1000);
    // Only a real question is kept: a plain "ok" or "hi" is not something the next message answers.
    this.asked = !jobs.length && run.text && !run.error && run.text.includes("?") ? { request: wanted, said: run.text.slice(0, 800), at: new Date().toISOString() } : undefined;
    // Nothing to build and the director answered in words ("hi", a question): show what it said, not a complaint.
    if (!jobs.length && run.text && !run.error) return { ok: true, answer: run.text };
    // It ran commands and built nothing: the commands were the work. Show what they did, even if the director ran out of
    // rounds before it could sum up. That is not a failure of the request.
    const commandsRun = [...ran].filter(([, out]) => out !== "planned");
    if (!jobs.length && !built.length && !failed.size && commandsRun.length) {
      const worked = commandsRun.filter(([, out]) => out.startsWith("exit 0"));
      const cut = run.error && /max steps/i.test(run.error);
      return {
        ok: worked.length > 0,
        answer: [
          ...(run.text ? [run.text] : commandsRun.map(([cmd, out]) => `$ ${cmd}\n${out.split("\n").slice(0, 15).join("\n")}`)),
          ...(cut ? [`the director stopped after ${run.modelCalls} rounds without a closing answer. that is what the commands printed.`] : run.error ? [`the director stopped early: ${run.error}`] : []),
          `${seconds}s total, ${Math.round(run.modelSeconds)}s of it the director (${run.modelCalls} call(s)).`,
        ].join("\n"),
      };
    }
    return {
      ok: built.length > 0 && failed.size === 0,
      answer: [
        built.length ? `built ${built.length}: ${built.join(", ")}` : "nothing was built.",
        ...byNumbers.map((name) => `${name}: ${BY_NUMBERS}.`),
        ...dropped,
        ...[...failed].map(([name, why]) => `not built: ${name} (${why})`),
        ...(run.error ? [/max steps/i.test(run.error) ? "the director used all its rounds." : `the director stopped early: ${run.error}`] : []),
        ...(!built.length && !failed.size && !run.error ? ["the director did not ask for any function. say what the functions should do."] : []),
        ...(built.length ? [`the director wrote the examples in ${specFile(t.stage)}, not you. a wrong example means wrong code: read them before saying y.`] : []),
        `${seconds}s total, ${Math.round(run.modelSeconds)}s of it the director (${run.modelCalls} call(s)).`,
      ].join("\n"),
    };
  }

  private async writeFunction(rest: string, t: Tools): Promise<Outcome> {
    const usage = "like: write src/math.ts function max(a: number, b: number): number { ;; 2, 9 => 9 ;; 7, 3 => 7";
    const [first = "", ...lines] = rest.split(";;").map((x) => x.trim());
    const match = /^(\S+\.ts)\s+(.*\{)$/s.exec(first);
    if (!match || lines.filter(Boolean).length < 2) return { ok: false, answer: `needs a .ts file, the first line ending in {, and 2 or more examples.\n${usage}` };
    const file = match[1]!.replace(/^\.\//, "");
    const head = match[2]!.startsWith("export ") ? match[2]! : `export ${match[2]!}`;
    const parsed = targetsIn(file, `${head}\n}\n`);
    if (parsed.length !== 1) return { ok: false, answer: `that is not the first line of one function.\n${usage}` };
    const name = parsed[0]!.name;
    const examples = lines.filter(Boolean).map((x) => parseExample(x, name));
    if (examples.some((e) => e === null)) return { ok: false, answer: `every example looks like: input => output.\n${usage}` };
    const current = t.stage.exists(file) ? t.stage.read(file) : "";
    const there = targetsIn(file, current).find((x) => x.name === name);
    const source = there ? current : `${current.trim() ? `${current.trimEnd()}\n\n` : ""}${head}\n}\n`;
    const target = there ?? { ...targetsIn(file, source).find((x) => x.name === name)!, stub: true };
    t.tool(`write ${name} in ${file}`);
    const solved = await solve(t.stage.dir, target, examples as Example[], {
      source, ...(t.signal ? { signal: t.signal } : {}),
      onStep: (s) => { if (s.kind === "batch") t.onEvent({ type: "thinking", what: `${s.label}: round ${s.round} of ${s.rounds}` }); },
    });
    if (solved.alreadyPasses) return { ok: true, answer: `${name} already passes those examples.` };
    if (!solved.code) return { ok: false, answer: `no version passed all ${examples.length} examples after ${solved.tried} attempts. nothing changed.` };
    t.write(file, replaceFunction(source, name, solved.code));
    t.result(true, `passes all ${examples.length} examples`);
    return { ok: true, answer: `wrote ${name}. it passes your ${examples.length} examples, which does not prove it is right.` };
  }

  /** No model here: the TypeScript compiler finds every use. */
  private async rename(words: string[], t: Tools): Promise<Outcome> {
    const [from = "", to = ""] = words;
    if (words.length !== 2 || ![from, to].every((w) => /^[A-Za-z_$][\w$]*$/.test(w))) return { ok: false, answer: "like: rename total cartTotal" };
    t.tool(`rename ${from} to ${to}`);
    const changed = renameSymbol(t.stage, from, to);
    for (const [file, text] of changed) t.write(file, text);
    t.result(true, `${changed.size} file(s)`);
    const errors = t.newErrors();
    const word = new RegExp(`(?<![\\w$])${from.replace(/\$/g, "\\$")}(?![\\w$])`);
    const left = t.stage.files().filter((f) => /\.[cm]?[jt]sx?$|\.md$|\.json$/.test(f) && word.test(t.stage.read(f)));
    const tests = t.stage.files().some((f) => /\.(test|spec)\.[cm]?tsx?$/.test(f));
    const run = tests ? await t.exec("test", "") : undefined;
    return { ok: !errors.length && (run?.ok ?? true), answer: `renamed ${from} to ${to} in ${[...changed.keys()].join(", ")}.${left.length ? `\nthe word ${from} is still in ${left.slice(0, 8).join(", ")} (text, comments or another symbol). check those.` : ""}` };
  }

  /** The user's decision on the pending changes. Returns the files written. */
  resolve(apply: boolean): string[] {
    const pending = this.pending;
    if (!pending) throw new Error("there are no pending changes");
    this.pending = undefined;
    let applied = false;
    try {
      const written = apply ? pending.stage.apply() : [];
      applied = apply;
      return written;
    } finally {
      this.options.memory.record({ request: pending.request, answer: pending.turn.status, files: pending.turn.changes.map((c) => c.path), applied });
      pending.stage.dispose();
    }
  }

  dispose(): void { this.pending?.stage.dispose(); this.pending = undefined; }
}

type Findings = {
  static: Problem[]; checkedTypes: boolean; testFiles: string[]; tests: { ok: boolean; output: string } | undefined; loads: [string, string][];
  examples: { target: Target; passed: number }[]; /** unfinished functions that nothing describes */ empty: Target[]; lint: string | undefined;
};

export function problemsIn(f: Findings): string[] {
  return [
    ...f.static.map((p) => `${p.file}:${p.line} ${p.kind}: ${p.message}`),
    ...(f.tests && !f.tests.ok ? [`tests: ${counts(f.tests.output).fail || "some"} failing`] : []),
    ...f.loads.map(([file, message]) => `${file} crashes when loaded: ${message}`),
    ...f.examples.filter((e) => e.passed < e.target.examples.length).map((e) => `${e.target.file}: ${e.target.name} fails its @example lines`),
    ...f.empty.map((e) => `${e.file}: ${e.name} is unfinished and has no test or @example, so i cannot know what it should do`),
    ...(f.lint?.startsWith("failed") ? [`lint script ${f.lint}`] : []),
  ];
}

/** Says exactly what was looked at, so "nothing found" is never read as "no bugs". */
export function whatWasChecked(f: Findings): string {
  const done = [f.checkedTypes ? "types, lint rules" : "", f.tests ? `${f.testFiles.length} test file(s)` : "", "whether files load", f.examples.length ? `@example lines of ${f.examples.length} function(s)` : "", f.lint ? `your lint script (${f.lint.split("\n")[0]!.replace(/:$/, "")})` : ""].filter(Boolean);
  const blind = !f.tests && !f.examples.length ? "\nthere are no tests or @example lines, so a wrong result that breaks no rule (like > instead of >=) cannot be seen." : "\nthat does not prove there are no bugs.";
  return `checked: ${done.join(", ")}.${blind}`;
}

type Tools = {
  stage: Stage;
  signal: AbortSignal | undefined;
  onEvent: (e: AgentEvent) => void;
  tool: (label: string) => void;
  result: (ok: boolean, summary: string) => void;
  newErrors: () => string[];
  write: (path: string, text: string) => void;
  exec: (kind: "test" | "script" | "file", target: string) => Promise<{ ok: boolean; output: string; argv: string[] }>;
};

/** New text for every file that uses the one top-level declaration called `from`. */
export function renameSymbol(stage: Stage, from: string, to: string): Map<string, string> {
  const files = stage.files().filter((f) => /\.[cm]?tsx?$/.test(f));
  const text = new Map(files.map((f) => [`${stage.dir}/${f}`, stage.read(f)]));
  const options: ts.CompilerOptions = { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, allowImportingTsExtensions: true, jsx: ts.JsxEmit.Preserve, types: [] };
  const service = ts.createLanguageService({
    getCompilationSettings: () => options, getScriptFileNames: () => [...text.keys()], getScriptVersion: () => "1",
    getScriptSnapshot: (p) => { const s = text.get(p) ?? ts.sys.readFile(p); return s === undefined ? undefined : ts.ScriptSnapshot.fromString(s); },
    getCurrentDirectory: () => stage.dir, getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o), fileExists: (p) => text.has(p) || ts.sys.fileExists(p), readFile: (p) => text.get(p) ?? ts.sys.readFile(p),
  });
  const declared: { file: string; at: number }[] = [];
  const taken: string[] = [];
  for (const [file, code] of text) {
    for (const s of ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true).statements) {
      const names = ts.isVariableStatement(s) ? s.declarationList.declarations.map((d) => d.name)
        : (ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isEnumDeclaration(s)) && s.name ? [s.name] : [];
      for (const n of names) {
        if (!ts.isIdentifier(n)) continue;
        if (n.text === from) declared.push({ file, at: n.getStart() });
        if (n.text === to) taken.push(file);
      }
    }
  }
  if (!declared.length) throw new Error(`no top-level function, type or variable called ${from}`);
  const starts = new Set(declared.map((d) => d.file));
  if (starts.size > 1) throw new Error(`${from} is declared in ${starts.size} files, so it is not clear which one you mean`);
  if (taken.length) throw new Error(`${to} already exists in ${taken[0]!.slice(stage.dir.length + 1)}`);
  const found = service.findRenameLocations(declared[0]!.file, declared[0]!.at, false, false, { providePrefixAndSuffixTextForRename: true }) ?? [];
  const out = new Map<string, string>();
  for (const l of [...found].sort((a, b) => b.textSpan.start - a.textSpan.start)) {
    if (!text.has(l.fileName)) throw new Error("the rename reaches outside the project");
    const key = l.fileName.slice(stage.dir.length + 1);
    const code = out.get(key) ?? text.get(l.fileName)!;
    out.set(key, `${code.slice(0, l.textSpan.start)}${l.prefixText ?? ""}${to}${l.suffixText ?? ""}${code.slice(l.textSpan.start + l.textSpan.length)}`);
  }
  return out;
}
