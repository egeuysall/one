/** The only place the working name is written in code. */
export const PRODUCT_NAME = "tsact";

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
