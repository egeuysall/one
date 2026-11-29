import { z } from "zod";
import { HandleId, RelPath } from "./common.ts";

const h = HandleId;
const Pos = z.enum(["before", "after", "start", "end"]);
const Body = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("code"), code: z.string(), splice: z.boolean() }),
  z.strictObject({ type: z.literal("copy"), from: h }),
  z.strictObject({ type: z.literal("string"), value: z.string() }),
]);

export const Action = z.discriminatedUnion("verb", [
  z.strictObject({ verb: z.literal("find"), query: z.string().min(1), within: h.optional(), kind: z.enum(["symbol", "node", "prop", "item", "file"]).optional() }),
  z.strictObject({ verb: z.literal("open"), targets: z.array(h).min(1), depth: z.int().positive().optional() }),
  z.strictObject({ verb: z.literal("replace"), target: h, code: z.string(), splice: z.boolean() }),
  z.strictObject({ verb: z.literal("sub"), target: h, all: z.boolean(), old: z.string().min(1), new: z.string() }),
  z.strictObject({ verb: z.literal("insert"), position: Pos, anchor: h, body: Body }),
  z.strictObject({ verb: z.literal("delete"), targets: z.array(h).min(1) }),
  // Compact text edits inside a target. Each anchor must be unambiguous or the action fails.
  z.strictObject({ verb: z.literal("put"), target: h, position: z.enum(["before", "after"]), anchor: z.string().min(1), code: z.string() }),
  z.strictObject({ verb: z.literal("cut"), target: h, from: z.string().min(1), to: z.string().min(1), code: z.string() }),
  z.strictObject({
    verb: z.literal("move"),
    target: h,
    destination: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("handle"), position: Pos, anchor: h }),
      z.strictObject({ type: z.literal("path"), path: RelPath }),
    ]),
  }),
  z.strictObject({ verb: z.literal("rename"), target: h, name: z.string().regex(/^[A-Za-z_$][\w$]*$/) }),
  z.strictObject({
    verb: z.literal("set"),
    target: h,
    attribute: z.string().regex(/^[A-Za-z_][\w:-]*$/).optional(),
    value: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("string"), value: z.string() }),
      z.strictObject({ type: z.literal("expression"), value: z.string() }),
      z.strictObject({ type: z.literal("true") }),
    ]),
  }),
  z.strictObject({ verb: z.literal("use"), symbol: h, file: h }),
  z.strictObject({ verb: z.literal("create"), path: RelPath, code: z.string() }),
  z.strictObject({ verb: z.literal("run"), name: z.string().regex(/^[a-z][a-z0-9-]*$/), args: z.array(z.string()) }),
  z.strictObject({ verb: z.literal("check"), targets: z.array(h) }),
  z.strictObject({ verb: z.literal("say"), message: z.string().min(1) }),
  z.strictObject({ verb: z.literal("done"), message: z.string().optional() }),
]);

/** Cross-action rules (what may share a program) are enforced by the M4 executor. */
export const Program = z.strictObject({ wip: z.boolean(), actions: z.array(Action).min(1) });
export type Action = z.infer<typeof Action>;
export type Program = z.infer<typeof Program>;
