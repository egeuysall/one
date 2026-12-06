// Which model files this machine uses. One place, so the CLI, the agent and `doctor` agree.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { env } from "../packages/config/src/index.ts";
import { current, MODELS, MODEL_NAMES, type ModelName } from "./settings.ts";

const root = join(import.meta.dir, "..");
const ckpt = (name: string) => join(root, ".work/ckpt", name);

/**
 * The file for the chosen model (`pro` by default: 100M, 2 billion tokens, 8-bit). If it is not here, the next smaller
 * one that is. `ONE_WRITER_WEIGHTS` overrides all of it. `pro` missed the preregistered 17 of 24 by one (16, against 13
 * for `small`) and was chosen anyway by the owner: experiments/2026-12-01-free-ways/result.md.
 */
export function writerPath(override = env("WRITER_WEIGHTS"), has: (path: string) => boolean = existsSync, model: ModelName = current().model): string {
  if (override) return override;
  const order = MODEL_NAMES.slice(0, MODEL_NAMES.indexOf(model) + 1).reverse();
  return order.map((name) => join(root, MODELS[name].file)).find(has) ?? ckpt("writer/weights.bin");
}

/** The older and repair models are still 10M. The writer follows the model the user picked, each time it is asked. */
export const WEIGHTS = {
  get writer() { return writerPath(); },
  /** The 30M model whatever the user picked, for a search that tries the faster model first. */
  get small() { return writerPath(undefined, existsSync, "small"); },
  base: ckpt("base/weights.bin"),
  repair: ckpt("repair/weights.bin"),
};
