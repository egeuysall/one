/** Task loading and grading. Hidden tests only ever enter a fresh grading container, never the agent's workspace. */
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Task } from "@repo/schema";
import { listCopyableFiles, Sandbox } from "@repo/harness";

export const IMAGE = "oven/bun:1.3.14-slim";
export type LoadedTask = Task & { dir: string; text: string };
export function loadTask(dir: string): LoadedTask {
  const task = Task.parse(JSON.parse(readFileSync(join(dir, "task.json"), "utf8")));
  return { ...task, dir, text: readFileSync(join(dir, task.instruction), "utf8").trim() };
}
export function workspaceCopy(task: LoadedTask, withReference = false): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), `task-${task.id}-`)));
  cpSync(join(task.dir, task.repo), root, { recursive: true });
  if (withReference) cpSync(join(task.dir, task.referencePatch), root, { recursive: true });
  return root;
}

/** Files the agent may not change or add: tests and anything that configures the verifier. */
const PROTECTED = /(^|\/)(hidden\/.*|[^/]*\.(test|spec)\.[cm]?[tj]sx?|__tests__\/.*|tsconfig[^/]*\.json|package\.json|bunfig\.toml|[^/]*\.toml)$/;
export function protectedChanges(original: string, final: string): string[] {
  const read = (root: string) => new Map(listCopyableFiles(root).files.map((f) => [f, readFileSync(join(root, f), "utf8")]));
  const a = read(original), b = read(final);
  return [...new Set([...a.keys(), ...b.keys()])].filter((f) => PROTECTED.test(f) && a.get(f) !== b.get(f)).sort();
}

export type Grade = { passed: boolean; testsRan: number; output: string };
export async function grade(task: LoadedTask, workspace: string): Promise<Grade> {
  const touched = protectedChanges(join(task.dir, task.repo), workspace);
  if (touched.length) return { passed: false, testsRan: 0, output: `changed protected files: ${touched.join(", ")}` };
  const staging = realpathSync(mkdtempSync(join(tmpdir(), "grade-")));
  const box = await Sandbox.start(IMAGE);
  try {
    cpSync(workspace, staging, { recursive: true, verbatimSymlinks: true });
    cpSync(join(task.dir, task.hiddenTests), join(staging, "hidden"), { recursive: true });
    await box.copyIn(staging);
    const r = await box.exec(["bun", "test", "./hidden"], 60_000);
    const output = r.stdout + r.stderr;
    const testsRan = Number(/Ran (\d+) tests?/.exec(output)?.[1] ?? 0);
    // Exit code alone can be faked by code that exits early, so a test count is required too.
    return { passed: r.exitCode === 0 && !r.timedOut && testsRan > 0 && /\b0 fail\b/.test(output), testsRan, output: output.slice(-1500) };
  } finally {
    await box.destroy();
    rmSync(staging, { recursive: true, force: true });
  }
}
