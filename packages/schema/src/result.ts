import { z } from "zod";
import { LIMITS } from "@repo/config";
import { HandleId, RelPath } from "./common.ts";

export const ActionError = z.strictObject({
  code: z.enum(["parse", "unknownHandle", "deadHandle", "staleHandle", "wrongKind", "noMatch", "ambiguousMatch", "syntax", "typeCheck", "pathDenied", "notAllowed", "timeout", "internal"]),
  actionIndex: z.int().nonnegative(),
  handle: HandleId.optional(),
  message: z.string().max(LIMITS.errorMessageChars),
});

export const Result = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("applied"), changedFiles: z.array(RelPath), newHandles: z.array(HandleId), output: z.string() }),
  z.strictObject({ status: z.literal("rolledBack"), errors: z.array(ActionError).min(1) }),
]);
export type ActionError = z.infer<typeof ActionError>;
export type Result = z.infer<typeof Result>;
