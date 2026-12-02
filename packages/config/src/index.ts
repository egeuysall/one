/** The only place the name is written in code. */
export const PRODUCT_NAME = "one";
/** The terminal command. Not `act`: that is the GitHub Actions runner. */
export const CLI_NAME = "one";

export const LIMITS = {
  errorMessageChars: 200,
  ledgerTextChars: 200,
  diagnosticMessageChars: 200,
  maxFileBytes: 2_000_000,
  sandbox: { memory: "2g", cpus: "4", pids: 512, workTmpfs: "1g", tmpTmpfs: "256m", timeoutMs: 120_000, outputBytes: 200_000 },
} as const;

/** Directory names never mapped, edited, or copied into a sandbox. */
export const SKIPPED_DIRS = [".git", "node_modules", "dist", ".next", ".open-next", ".turbo"] as const;
export const LOCKFILES = ["bun.lock", "bun.lockb", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"] as const;

export * from "./gates.ts";
export * from "./prices.ts";

import { existsSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Where `one` keeps its settings, memory, skills and tool servers. A folder from before a rename (`~/.vyke`, `~/.acts`) is moved here the first time. */
export function dataDir(home = homedir()): string {
  const now = join(home, ".one");
  if (!existsSync(now)) {
    for (const old of [".vyke", ".acts"]) {
      if (!existsSync(join(home, old))) continue;
      try { renameSync(join(home, old), now); } catch { /* left where it is: the next run tries again */ }
      break;
    }
  }
  return now;
}

/** An environment setting: `ONE_NAME`, or the same name from before a rename (`VYKE_`, then `ACTS_`). */
export function env(name: string, source: Record<string, string | undefined> = process.env): string | undefined {
  return source[`ONE_${name}`] ?? source[`VYKE_${name}`] ?? source[`ACTS_${name}`];
}
