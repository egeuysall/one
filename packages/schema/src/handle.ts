import { z } from "zod";
import { HandleId, Hash, RelPath, Span } from "./common.ts";

export const Handle = z.strictObject({
  id: HandleId,
  session: z.string().min(1),
  kind: z.enum(["symbol", "node", "prop", "item", "file"]),
  file: RelPath,
  span: Span,
  fingerprint: z.strictObject({
    syntaxKind: z.string(),
    tokenHash: Hash,
    ancestry: z.array(z.string()),
    ordinal: z.int().nonnegative(),
    neighborHashes: z.array(Hash),
    name: z.string().optional(),
  }),
  state: z.enum(["live", "dead", "stale"]),
  atFileHash: Hash,
});
export type Handle = z.infer<typeof Handle>;
