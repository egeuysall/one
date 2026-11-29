import { z } from "zod";
import { LIMITS } from "@repo/config";
import { HandleId, Hash } from "./common.ts";

const Short = z.string().max(LIMITS.ledgerTextChars);
const Body = z.discriminatedUnion("t", [
  z.strictObject({ t: z.literal("edit"), verb: z.string(), target: HandleId, before: Hash.nullable(), after: Hash.nullable() }),
  z.strictObject({ t: z.literal("check"), command: z.string(), ok: z.boolean(), diagnostics: z.array(z.strictObject({ code: z.string(), handle: HandleId.optional(), shortMessage: z.string().max(LIMITS.diagnosticMessageChars) })) }),
  z.strictObject({ t: z.literal("observed"), handle: HandleId, reason: z.enum(["opened", "found"]) }),
  z.strictObject({ t: z.literal("hypothesis"), claim: Short, outcome: z.enum(["open", "failed", "confirmed"]), why: Short.optional(), evidence: z.array(z.int().nonnegative()) }),
  z.strictObject({ t: z.literal("decision"), choice: Short, why: Short }),
  z.strictObject({ t: z.literal("constraint"), text: Short, source: z.enum(["task", "repo"]) }),
]);

export const LedgerRecord = z.strictObject({
  id: z.int().nonnegative(),
  step: z.int().nonnegative(),
  deps: z.array(z.strictObject({ handle: HandleId, hash: Hash })),
  status: z.enum(["valid", "stale"]),
  body: Body,
});
export type LedgerRecord = z.infer<typeof LedgerRecord>;
