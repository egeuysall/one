import { z } from "zod";

const Count = z.int().nonnegative();
export const Run = z.strictObject({
  runId: z.string(),
  taskId: z.string(),
  arm: z.enum(["text", "full", "map-only", "actions-only"]),
  model: z.string(),
  priceSheet: z.string(),
  peak: z.boolean(),
  tokens: z.strictObject({ cachedInput: Count, uncachedInput: Count, output: Count }),
  steps: Count,
  rejectedOutputs: Count,
  wallMs: z.number().nonnegative(),
  costUsd: z.number().nonnegative(),
  outcome: z.enum(["solved", "failed", "budget", "error"]),
});
export type Run = z.infer<typeof Run>;
