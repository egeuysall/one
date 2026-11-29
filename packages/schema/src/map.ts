import { z } from "zod";
import { Hash, RelPath, Span } from "./common.ts";

export const MapNode = z.strictObject({
  id: z.string().min(1),
  kind: z.enum(["package", "file", "symbol", "code"]),
  name: z.string(),
  file: RelPath.optional(),
  span: Span.optional(),
  symbolKind: z.enum(["fn", "class", "iface", "type", "enum", "var", "method", "component"]).optional(),
  codeKind: z.enum(["jsx", "block", "stmt", "prop", "classItem"]).optional(),
  exported: z.boolean().optional(),
  signature: z.string().optional(),
  contentHash: Hash,
  interfaceHash: Hash.optional(),
  parent: z.string().optional(),
});

export const MapEdge = z.strictObject({
  from: z.string(),
  to: z.string(),
  kind: z.enum(["contains", "imports", "exports", "reexports", "calls", "references", "typeUses", "jsxUses", "extends", "implements"]),
  origin: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("compiler") }),
    z.strictObject({ type: z.literal("inferred"), resolver: z.string(), reason: z.string() }),
  ]),
  site: Span.optional(),
});

export const RepoMap = z.strictObject({
  schemaVersion: z.literal(1),
  repoState: Hash,
  tsVersion: z.string(),
  projects: z.array(RelPath),
  nodes: z.array(MapNode),
  edges: z.array(MapEdge),
  unseen: z.array(z.strictObject({ kind: z.enum(["dynamicImport", "stringReference", "computedAccess", "runtimeWiring", "configRoute"]), file: RelPath, note: z.string() })),
});
export type MapNode = z.infer<typeof MapNode>;
export type MapEdge = z.infer<typeof MapEdge>;
export type RepoMap = z.infer<typeof RepoMap>;
