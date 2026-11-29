import { z } from "zod";
import { RelPath } from "./common.ts";

export const Task = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  repo: z.string().min(1),
  sha: z.string().regex(/^[0-9a-f]{40}$/),
  instruction: RelPath,
  hiddenTests: RelPath,
  referencePatch: RelPath,
  /** Names of runnable commands, mapped to fixed argv. Never a shell string. */
  allowlist: z.record(z.string().regex(/^[a-z][a-z0-9-]*$/), z.array(z.string()).min(1)),
  split: z.enum(["dev", "heldout"]),
  category: z.enum(["config", "single-file", "multi-file", "tsx-tailwind", "rename", "visual-review"]),
});
export type Task = z.infer<typeof Task>;
