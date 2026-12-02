// What the user chose in the agent: which model writes the code, how hard it searches, and whether it asks before
// writing. Kept in ~/.one/settings.json. `ONE_MODEL`, `ONE_EFFORT`, `ONE_PERMISSIONS` and `ONE_THEME` override it for one run.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { dataDir, env } from "../packages/config/src/index.ts";

export type ModelName = "mini" | "small" | "pro";
export type Effort = "low" | "medium" | "high" | "ultra";
export type Permission = "bypass" | "ask" | "plan";
export type Settings = { model: ModelName; effort: Effort; permissions: Permission; theme: ThemeName };
export const THEME_NAMES = ["brand", "vesper", "mono", "nord", "gruvbox", "tokyo", "rosepine", "light"] as const;
export type ThemeName = (typeof THEME_NAMES)[number];

/** Smallest to best. Only these three files are writers; `file` is relative to the repo. `small` is the 30M model from experiments/2026-12-01-small-30m. */
export const MODELS: Record<ModelName, { detail: string; file: string }> = {
  mini: { detail: "10M weights. the first from-scratch writer: fastest, writes the least", file: ".work/ckpt/writer/weights.bin" },
  small: { detail: "30M weights, trained from scratch on 1 billion tokens. about twice as fast as pro", file: ".work/ckpt/30m/weights-q8.bin" },
  pro: { detail: "100M weights, 2 billion tokens of training. the best so far", file: ".work/ckpt/100m/stage3/weights-q8.bin" },
};

/** How many times the twelve ways of asking the model are run before it gives up on a function. */
export const EFFORTS: Record<Effort, { passes: number; detail: string }> = {
  low: { passes: 1, detail: "240 attempts a function, gives up fast" },
  medium: { passes: 2, detail: "480 attempts a function" },
  high: { passes: 4, detail: "960 attempts a function. the default" },
  ultra: { passes: 8, detail: "1,920 attempts a function. slowest, for the hard ones" },
};

export const PERMISSIONS: Record<Permission, string> = {
  bypass: "writes a change as soon as the checks pass. no questions",
  ask: "shows the change and waits for y or n",
  plan: "shows the change and never writes it",
};

export const DEFAULTS: Settings = { model: "pro", effort: "high", permissions: "bypass", theme: "brand" };
export const MODEL_NAMES = Object.keys(MODELS) as ModelName[];
export const EFFORT_NAMES = Object.keys(EFFORTS) as Effort[];
export const PERMISSION_NAMES = Object.keys(PERMISSIONS) as Permission[];

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
export const settingsPath = () => env("SETTINGS") ?? join(dataDir(), "settings.json");

/** Reads the file and the environment. A missing or broken file means the defaults. */
export function load(): Settings {
  let saved: Partial<Record<keyof Settings, unknown>> = {};
  try { saved = JSON.parse(readFileSync(settingsPath(), "utf8")); } catch { /* first run, or not readable */ }
  return {
    model: pick(env("MODEL") ?? saved.model, MODEL_NAMES, DEFAULTS.model),
    effort: pick(env("EFFORT") ?? saved.effort, EFFORT_NAMES, DEFAULTS.effort),
    permissions: pick(env("PERMISSIONS") ?? saved.permissions, PERMISSION_NAMES, DEFAULTS.permissions),
    theme: pick(env("THEME") ?? saved.theme, THEME_NAMES, DEFAULTS.theme),
  };
}

let now: Settings | undefined;
/** The settings in force. Read once, then kept in memory. */
export const current = (): Settings => (now ??= load());

/** Changes some settings for this run only (command line flags). Nothing is saved. */
export function use(patch: Partial<Settings>): Settings { now = { ...current(), ...patch }; return now; }

/** Changes some settings for the rest of this run and saves them. Saving may fail (read-only home): the run still uses them. */
export function update(patch: Partial<Settings>): Settings {
  now = { ...current(), ...patch };
  try {
    mkdirSync(dirname(settingsPath()), { recursive: true });
    writeFileSync(settingsPath(), `${JSON.stringify(now, null, 2)}\n`);
  } catch { /* kept for this run only */ }
  return now;
}
