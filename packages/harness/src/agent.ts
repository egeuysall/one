/**
 * What every agent action shares: the type check, the offline command runner and the fixed command list.
 * The agent itself is in training/pilot.ts: plain code picks the tools, the from-scratch model only writes code.
 */
import ts from "typescript";
import { buildArgv } from "./allowlist.ts";
import { Sandbox } from "./sandbox.ts";
import type { Change, Stage } from "./stage.ts";

export type CommandKind = "test" | "script" | "file";
export type RunResult = { ok: boolean; output: string };
export type Runner = (dir: string, argv: string[], signal?: AbortSignal) => Promise<RunResult>;
export type AgentEvent =
  | { type: "thinking"; what: string }
  | { type: "tool"; label: string }
  | { type: "result"; ok: boolean; summary: string };

export type CommandRecord = { command: string; ok: boolean; /** false when files changed after it ran */ current: boolean };
export type Turn = {
  /** `done`: it did what was asked and the checks it ran agree. */
  status: "done" | "stopped" | "failed";
  /** Written by code from what happened. No model writes this. */
  answer: string;
  changes: Change[];
  commands: CommandRecord[];
  /** Type errors the staged files have that the project did not have before. */
  newTypeErrors: string[];
  typeChecked: boolean;
};

const isTs = (path: string) => /\.[cm]?tsx?$/.test(path);

/** Installed packages and their types are not loaded here, so a missing one is not the code's fault. */
function needsInstalledTypes(d: ts.Diagnostic): boolean {
  // "Cannot find name Bun / process / require / describe": the codes where TypeScript asks for a types package.
  if ([2580, 2581, 2582, 2591, 2592, 2593, 2867, 2868].includes(d.code)) return true;
  const missing = /^Cannot find module '([^']+)'|^Could not find a declaration file for module '([^']+)'/.exec(ts.flattenDiagnosticMessageText(d.messageText, " "));
  const name = missing?.[1] ?? missing?.[2];
  return name !== undefined && !name.startsWith(".") && !name.startsWith("/");
}

export const MAX_CHECKED_FILES = 400;
/** Type errors across the TypeScript files, without positions. Runs nothing. `null`: too many files to check. */
export function typeCheck(stage: Stage): string[] | null {
  const files = stage.files().filter(isTs);
  if (files.length > MAX_CHECKED_FILES) return null;
  if (!files.length) return [];
  const program = ts.createProgram(files.map((f) => `${stage.dir}/${f}`), { strict: true, noEmit: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, allowImportingTsExtensions: true, jsx: ts.JsxEmit.Preserve, types: [], skipLibCheck: true });
  return [...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()].filter((d) => !needsInstalledTypes(d)).flatMap((d) =>
    d.file?.fileName.startsWith(`${stage.dir}/`) ? [`${d.file.fileName.slice(stage.dir.length + 1)}: ${ts.flattenDiagnosticMessageText(d.messageText, " ").replaceAll(`${stage.dir}/`, "")}`.slice(0, 300)] : []);
}
export const added = (before: string[], after: string[]) => {
  const count = new Map<string, number>();
  for (const e of before) count.set(e, (count.get(e) ?? 0) + 1);
  return after.filter((e) => { const n = count.get(e) ?? 0; count.set(e, n - 1); return n <= 0; });
};

export const sandboxRunner = (image: string): Runner => async (dir, argv, signal) => {
  const box = await Sandbox.start(image).catch((e: unknown) => { throw new Error(`could not start the sandbox. is Docker running? try: orb start (${e instanceof Error ? e.message : e})`); });
  const stop = () => void box.destroy().catch(() => {});
  signal?.addEventListener("abort", stop, { once: true });
  try {
    await box.copyIn(dir);
    const r = await box.exec(argv, 60_000);
    const output = [r.stdout, r.stderr].filter(Boolean).join("\n").trim() || "(no output)";
    return { ok: r.exitCode === 0 && !r.timedOut, output: r.timedOut ? `${output}\ntimed out after 60s` : output };
  } finally {
    signal?.removeEventListener("abort", stop);
    await box.destroy().catch(() => {});
  }
};

/** The fixed argv for a requested command, or an error. The model never supplies a shell string. */
export function commandArgv(stage: Stage, kind: CommandKind, target: string): string[] {
  const args = target ? [target] : [];
  if (kind === "test") return buildArgv({ test: ["bun", "test"] }, "test", args);
  if (kind === "file") {
    if (!/\.[cm]?[jt]sx?$/.test(target) || !stage.files().includes(target)) throw new Error("kind file needs the path of a .ts or .js file in the project");
    buildArgv({ file: ["bun"] }, "file", [target]);
    return ["bun", `./${target}`];
  }
  if (kind === "script") {
    let scripts: Record<string, unknown> = {};
    try { scripts = (JSON.parse(stage.read("package.json")) as { scripts?: Record<string, unknown> }).scripts ?? {}; } catch { /* no package.json */ }
    if (!Object.hasOwn(scripts, target) || !/^[\w][\w:.-]*$/.test(target)) throw new Error(`no such script. available: ${Object.keys(scripts).join(", ") || "none"}`);
    return ["bun", "run", target];
  }
  throw new Error("kind must be test, script or file");
}
