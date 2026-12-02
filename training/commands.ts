// The director can run shell commands. Bypass runs whatever it sends, ask checks each one with the person first, plan only writes it
// into PLAN.md. The tools in the list (bri, ibx, one, and anything added in ~/.one/config.json) are what the director is told about.
// sudo works when the person already has a sudo ticket (`sudo -v`) or a sudoers rule of their own: input is closed, so it never hangs on a password.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { dataDir, env } from "../packages/config/src/index.ts";

export type CommandTool = { name: string; about: string };

/** What the director is told about each tool, from their own help text. Short on purpose: it has a small window. */
export const DEFAULT_TOOLS: CommandTool[] = [
  { name: "ibx", about: 'the user\'s tasks and schedule. create a task: ibx todos add "email pat". list: ibx todos list --view today (or ibx list). finish: ibx todos done --id <id>. plan a thought into a schedule: ibx add "plan the launch". who: ibx whoami' },
  { name: "bri", about: "the user's notes and links. list notes: bri notes list. read: bri notes read <user> <slug>. publish a markdown file: bri publish --path <file>. links: bri links list" },
  { name: "one", about: "this agent. one --help" },
];

export const configPath = () => env("CONFIG") ?? join(dataDir(), "config.json");

/**
 * The tools the director may run. `ONE_COMMANDS=off` (or `"commands": false` in the config) turns it off, `ONE_COMMANDS=a,b`
 * picks names, and `"commands": { "name": "what it is for" }` in `~/.one/config.json` adds to the defaults.
 */
export function loadTools(path = configPath(), source: Record<string, string | undefined> = process.env): CommandTool[] {
  const setting = env("COMMANDS", source);
  if (setting === "off" || setting === "0" || setting === "false") return [];
  let configured: unknown;
  try { configured = (JSON.parse(readFileSync(path, "utf8")) as { commands?: unknown }).commands; } catch { /* no config */ }
  if (configured === false) return [];
  const tools = new Map(DEFAULT_TOOLS.map((t) => [t.name, t]));
  if (configured && typeof configured === "object" && !Array.isArray(configured)) {
    for (const [name, about] of Object.entries(configured as Record<string, unknown>)) {
      if (!/^[A-Za-z0-9._-]{1,32}$/.test(name) || /^$/.test(name)) continue;
      tools.set(name, { name, about: typeof about === "string" ? about.slice(0, 200) : "" });
    }
  }
  const only = setting && !/^(on|1|true)$/.test(setting) ? new Set(setting.split(",").map((x) => x.trim())) : null;
  return [...tools.values()].filter((t) => !only || only.has(t.name));
}

/** The program for a name. The directories a person's own tools usually live in are searched even if PATH lacks them. */
export function findProgram(name: string, home = homedir(), path = process.env.PATH ?? ""): string | null {
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return null;
  for (const dir of [...path.split(delimiter), join(home, ".local/bin"), join(home, ".bun/bin"), "/opt/homebrew/bin", "/usr/local/bin"]) {
    const full = join(dir, name);
    if (dir && existsSync(full)) return full;
  }
  return null;
}

export type CommandResult = { ok: boolean; code: number | null; text: string };
const ANSI = /\u001B\[[0-9;?]*[A-Za-z]/g;

/**
 * Runs one shell line in `cwd`: anything the user could type. Only called in bypass mode or after the user said yes in ask mode.
 * Never throws for a failing command: the failure is the result. Input is closed, so a command that wants a password
 * (sudo without a cached ticket) fails at once instead of hanging. `one` may start another `one`.
 */
export async function runShell(line: string, options: { cwd: string; signal?: AbortSignal; timeoutMs?: number; limit?: number }): Promise<CommandResult> {
  const text = String(line ?? "").trim();
  if (!text || text.includes("\0")) return { ok: false, code: null, text: "command must be one non-empty line of text" };
  const home = homedir();
  const path = [process.env.PATH ?? "", join(home, ".local/bin"), join(home, ".bun/bin"), "/opt/homebrew/bin", "/usr/local/bin"].join(delimiter);
  const proc = Bun.spawn(["/bin/sh", "-c", text], {
    cwd: options.cwd,
    env: { ...process.env, PATH: path, NO_COLOR: "1", FORCE_COLOR: "0", CI: "1" },
    stdin: "ignore", stdout: "pipe", stderr: "pipe",
    killSignal: "SIGKILL",
    ...(options.signal ? { signal: options.signal } : {}),
    timeout: options.timeoutMs ?? 120_000,
  });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  const limit = options.limit ?? 6_000;
  const all = `${out}${err ? `${out && !out.endsWith("\n") ? "\n" : ""}${err}` : ""}`.replace(ANSI, "").trim();
  const shown = all.length > limit ? `${all.slice(0, limit)}\n... ${all.length - limit} more characters` : all;
  const stopped = proc.signalCode === "SIGKILL" && code !== 0;
  return { ok: code === 0, code, text: stopped ? `${shown}\n(stopped: it took longer than ${Math.round((options.timeoutMs ?? 120_000) / 1000)}s or was cancelled)`.trim() : shown };
}

/** What the director is told: the tools, how to call them, and that results are real. */
export function toolBrief(tools: CommandTool[]): string {
  if (!tools.length) return "";
  return `Two kinds of request. (1) Write code: use build_function, never run_command. (2) Do something on the user's machine or in their own tools (create or list tasks, notes, git, files, installed programs): use run_command with one line of shell in the project folder and do not write a function for it. Pick the line from the tool list. When it returns, tell the user what happened in plain words and stop. For a program you do not know, run its --help once, then use it: send every command you already know you need in the same reply. Always finish with a plain-words answer for the user, even a short one. If a command fails, change it once, then say what went wrong. The user's tools:\n${tools.map((t) => `- ${t.name}: ${t.about}`).join("\n")}\nDo not repeat a command that already worked.`;
}
