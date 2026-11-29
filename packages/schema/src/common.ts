import { z } from "zod";
export const HandleId = z.string().regex(/^@[1-9]\d*$/);
export const Hash = z.string().regex(/^[0-9a-f]{64}$/);
/** Repo-relative POSIX path. Shape check only: the path guard enforces filesystem safety. */
export const RelPath = z.string().min(1).refine((p) => !p.startsWith("/") && !p.includes("\0") && !p.split("/").includes(".."), "must be repo-relative");
export const Span = z.strictObject({ start: z.int().nonnegative(), end: z.int().nonnegative() }).refine((s) => s.end >= s.start, "end before start");
