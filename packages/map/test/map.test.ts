import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import fc from "fast-check";
import { RepoMap } from "@repo/schema";
import { canonicalType } from "@repo/ts";
import { buildMap, toRepoMap, updateMap } from "../src/index.ts";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

export const FIXTURE: Record<string, string> = {
  "tsconfig.json": `{"compilerOptions":{"strict":true,"jsx":"preserve","module":"esnext","moduleResolution":"bundler","paths":{"@lib/*":["./lib/*"]}},"include":["**/*.ts","**/*.tsx"]}`,
  "package.json": `{"name":"fx"}`,
  "lib/types.ts": `export interface Item { id: string; count: number }\n`,
  "lib/make.ts": `import type { Item } from "./types";\nexport function make(id: string) { const item: Item = { id, count: 1 }; return item; }\n`,
  "lib/use.ts": `import { make } from "@lib/make";\nexport const first = () => make("a");\n`,
  "app/total.ts": `import { first } from "../lib/use";\nexport function total() { return first().count + 1; }\n`,
  "app/view.tsx": `import { total } from "./total";\nexport function Badge() { return <span>{total()}</span>; }\nexport const Page = () => <Badge />;\n`,
  ".env": "SECRET=fake\n",
  "lib/_generated/api.ts": "export const generated = 1;\n",
};
export function fixture(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "map-")));
  dirs.push(root);
  for (const [rel, text] of Object.entries(FIXTURE)) { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); }
  return root;
}

test("finds aliases, calls, types and JSX use; skips generated files", () => {
  const map = RepoMap.parse(toRepoMap(buildMap(fixture())));
  const has = (from: string, kind: string, to: string) => map.edges.some((e) => e.from === from && e.kind === kind && e.to === to);
  expect(has("file:lib/use.ts", "imports", "file:lib/make.ts")).toBe(true);
  expect(has("sym:lib/use.ts#first", "calls", "sym:lib/make.ts#make")).toBe(true);
  expect(has("sym:lib/make.ts#make", "typeUses", "sym:lib/types.ts#Item")).toBe(true);
  expect(has("sym:app/view.tsx#Page", "jsxUses", "sym:app/view.tsx#Badge")).toBe(true);
  expect(map.nodes.some((n) => n.file?.includes("_generated") || n.file?.includes(".env"))).toBe(false);
});

test("changing a type changes inferred interfaces downstream; a body edit does not", () => {
  const root = fixture();
  let state = buildMap(root);
  const hash = (id: string) => toRepoMap(state).nodes.find((n) => n.id === id)!.interfaceHash!;
  const before = hash("sym:lib/use.ts#first");
  writeFileSync(join(root, "lib/make.ts"), FIXTURE["lib/make.ts"]!.replace("count: 1", "count: 2"));
  let r = updateMap(state, ["lib/make.ts"]);
  state = r.state;
  expect(r.recomputed).toEqual(["lib/make.ts"]);
  expect(hash("sym:lib/use.ts#first")).toBe(before);
  writeFileSync(join(root, "lib/types.ts"), "export interface Item { id: string; count: number; extra?: boolean }\n");
  r = updateMap(state, ["lib/types.ts"]);
  state = r.state;
  expect(hash("sym:lib/use.ts#first")).not.toBe(before);
});

test("union member order does not change a printed type", () => {
  expect(canonicalType(`(r: Pick<R, "path" | "method">) => { a: "y" | "x" }`)).toBe(canonicalType(`(r: Pick<R, "method" | "path">) => { a: "x" | "y" }`));
  expect(canonicalType("typeof import(\"./x\")")).toBe("typeof import(\"./x\")");
});

const EDITS: [string, (t: string) => string][] = [
  ["lib/types.ts", (t) => t.replace("count: number", "count: string")],
  ["lib/types.ts", (t) => t.replace("count: string", "count: number")],
  ["lib/types.ts", (t) => t + `export type Extra${t.length} = Item;\n`],
  ["lib/make.ts", (t) => t.replace(/return item;|return \{ \.\.\.item, ok: true \};/, (m) => (m === "return item;" ? "return { ...item, ok: true };" : "return item;"))],
  ["lib/make.ts", (t) => t.replace("function make(", "function make2(")],
  ["lib/make.ts", (t) => t.replace("function make2(", "function make(")],
  ["lib/use.ts", (t) => t + `export const n${t.length} = first;\n`],
  ["app/total.ts", (t) => t.replace("+ 1", "+ first().count")],
  ["app/view.tsx", (t) => t.replace("<Badge />", "<div><Badge /><Badge /></div>")],
];

test("property: incremental map equals a full rebuild after random edit sequences", () => {
  fc.assert(fc.property(fc.array(fc.nat(EDITS.length - 1), { minLength: 1, maxLength: 6 }), (picks) => {
    const root = fixture();
    let state = buildMap(root);
    for (const p of picks) {
      const [file, edit] = EDITS[p]!;
      writeFileSync(join(root, file), edit(readFileSync(join(root, file), "utf8")));
      state = updateMap(state, [file]).state;
      expect(toRepoMap(state)).toEqual(toRepoMap(buildMap(root)));
    }
  }), { numRuns: 25, seed: 7 });
}, 120_000);

test("a change deep inside an inferred type reaches every interface hash that exposes it", () => {
  const root = fixture();
  const files: Record<string, string> = {
    "lib/deep.ts": "export interface Deep { flag: boolean }\n",
    "lib/wrap.ts": `import type { Deep } from "./deep";\nexport function wrap(d: Deep) { return { list: [{ inner: d }], later: Promise.resolve(d), pick: (n: number) => (n ? d : null) }; }\n`,
    "app/far.ts": `import { wrap } from "../lib/wrap";\nexport const exposed = () => wrap({ flag: true });\n`,
  };
  for (const [f, t] of Object.entries(files)) writeFileSync(join(root, f), t);
  let state = buildMap(root);
  const hash = (id: string) => toRepoMap(state).nodes.find((n) => n.id === id)!.interfaceHash!;
  const before = [hash("sym:lib/wrap.ts#wrap"), hash("sym:app/far.ts#exposed")];
  writeFileSync(join(root, "lib/deep.ts"), "export interface Deep { flag: boolean; extra?: string }\n");
  state = updateMap(state, ["lib/deep.ts"]).state;
  expect(hash("sym:lib/wrap.ts#wrap")).not.toBe(before[0]);
  expect(hash("sym:app/far.ts#exposed")).not.toBe(before[1]);
  expect(toRepoMap(state)).toEqual(toRepoMap(buildMap(root)));
});
