// Shared: ask the trained base model for completions, and cut a completion at the end of the open function.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { Bpe, VOCAB } from "./bpe.ts";

const root = join(import.meta.dir, "..");
export const bpe = () => Bpe.load(join(root, ".work/data/bpe.json"));

export function complete(prompts: string[], weights = join(root, ".work/ckpt/base/weights.bin"), maxNew = 200): string[] {
  const tok = bpe();
  const dir = join(root, ".work/gen");
  Bun.spawnSync(["mkdir", "-p", dir]);
  // The end id first marks "start of a file", as in the training data.
  writeFileSync(join(dir, "prompts.json"), JSON.stringify(prompts.map((p) => [VOCAB.end, ...tok.encode(p)])));
  const r = Bun.spawnSync([join(root, ".work/bin/lm"), "generate", "--weights", weights, "--prompts", join(dir, "prompts.json"), "--max", String(maxNew), "--out", join(dir, "out.json")], { stderr: "inherit" });
  if (r.exitCode !== 0) throw new Error("generation failed");
  return (JSON.parse(readFileSync(join(dir, "out.json"), "utf8")) as number[][]).map((ids) => tok.decode(ids));
}

export const parses = (code: string) => (ts.transpileModule(code, { reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ESNext } }).diagnostics ?? []).length === 0;

/** `head` ends with "{". Returns the shortest head + body that is a complete, syntactically valid function, or null. */
export function closeFunction(head: string, completion: string): string | null {
  for (let i = completion.indexOf("}"); i >= 0; i = completion.indexOf("}", i + 1)) {
    const code = head + completion.slice(0, i + 1);
    if (parses(code)) return code;
  }
  return null;
}

// At most this many copies of the model run at once, however many searches ask. Each takes about 0.9 GB, and more than
// six at once were slower than six on this machine.
const MAX_RUNS = Math.max(1, Number(process.env.ONE_MAX_RUNS) || 6);
let running = 0;
const waiting: { give: () => void; reject: (e: unknown) => void }[] = [];
const release = () => { const next = waiting.shift(); if (next) next.give(); else running--; };
const acquire = (signal?: AbortSignal) => new Promise<() => void>((resolve, reject) => {
  const give = () => resolve(release);
  if (running < MAX_RUNS) { running++; return give(); }
  const waiter = { give, reject };
  waiting.push(waiter);
  signal?.addEventListener("abort", () => { const at = waiting.indexOf(waiter); if (at >= 0) { waiting.splice(at, 1); reject(signal.reason ?? new Error("stopped")); } }, { once: true });
});

let bracesCache: number[] | undefined;
/** For each token id, the number of "{" minus "}" in its text. Lets the model stop where a function ends. */
const braceTable = () => (bracesCache ??= (() => { const tok = bpe(); return Array.from({ length: VOCAB.size }, (_, id) => { const text = id === VOCAB.end ? "" : tok.decode([id]); return text.split("{").length - text.split("}").length; }); })());

/**
 * Same as `complete`, without blocking, so a terminal UI can animate while the model runs. Own temp files per call. */
export async function completeAsync(prompts: string[], weights: string, maxNew = 200, sample: { temperature?: number; seed?: number; signal?: AbortSignal; stopAtClose?: boolean } = {}): Promise<string[]> {
  const done = await acquire(sample.signal);
  const tok = bpe();
  const dir = mkdtempSync(join(tmpdir(), "tsact-gen-"));
  try {
    writeFileSync(join(dir, "prompts.json"), JSON.stringify(prompts.map((p) => [VOCAB.end, ...tok.encode(p)])));
    // `stopAtClose`: each text ends where its function's braces balance. Only for prompts that end with the "{" that opens the body.
    if (sample.stopAtClose) writeFileSync(join(dir, "braces.json"), JSON.stringify(braceTable()));
    const proc = Bun.spawn([join(root, ".work/bin/lm"), "generate", "--weights", weights, "--prompts", join(dir, "prompts.json"), "--max", String(maxNew), "--out", join(dir, "out.json"), "--temperature", String(sample.temperature ?? 0), "--seed", String(sample.seed ?? 1), ...(sample.stopAtClose ? ["--braces", join(dir, "braces.json")] : [])], { stdout: "ignore", stderr: "pipe", ...(sample.signal ? { signal: sample.signal } : {}) });
    const [code, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
    if (code !== 0) throw new Error(`the model failed to run (exit ${code}${proc.signalCode ? `, ${proc.signalCode}` : ""})${stderr.trim() ? `: ${stderr.trim().split("\n")[0]}` : ""}`);
    return (JSON.parse(readFileSync(join(dir, "out.json"), "utf8")) as number[][]).map((ids) => tok.decode(ids));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    done();
  }
}
