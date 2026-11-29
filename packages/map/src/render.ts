/** Layered text views. L0 overview, L1 package, L2 file, L3 symbol (code nodes are opened through pointers). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { RepoMap } from "@repo/schema";

export function overview(map: RepoMap): string {
  const files = map.nodes.filter((n) => n.kind === "file");
  return map.nodes.filter((n) => n.kind === "package").map((p) => `${p.name} (${p.id.slice(4)}) ${files.filter((f) => f.parent === p.id).length} files`).join("\n");
}
export function packageView(map: RepoMap, id: string): string {
  return map.nodes.filter((n) => n.kind === "file" && n.parent === id).map((f) => `${f.name}: ${map.nodes.filter((s) => s.parent === f.id && s.exported).map((s) => s.name).join(", ")}`).join("\n");
}
export function fileView(map: RepoMap, file: string): string {
  const symbols = map.nodes.filter((n) => n.kind === "symbol" && n.file === file).sort((a, b) => a.span!.start - b.span!.start);
  const imports = map.edges.filter((e) => e.from === `file:${file}` && e.kind === "imports").map((e) => e.to.replace(/^(file|external):/, ""));
  return [`${file}`, `imports: ${imports.join(", ")}`, ...symbols.map((s) => `  ${s.exported ? "export " : ""}${s.symbolKind} ${s.signature}`)].join("\n");
}
export function symbolView(map: RepoMap, id: string, root: string): string {
  const n = map.nodes.find((x) => x.id === id);
  if (!n?.file || !n.span) return "";
  const users = map.edges.filter((e) => e.to === id && e.kind !== "contains" && e.kind !== "exports").map((e) => `${e.kind} from ${e.from.replace(/^(sym|file):/, "")}`);
  return `${readFileSync(join(root, n.file), "utf8").slice(n.span.start, n.span.end)}\n${users.join("\n")}`;
}
