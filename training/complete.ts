// Shared: ask the trained base model for completions, and cut a completion at the end of the open function.
import { readFileSync, writeFileSync } from "node:fs";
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
