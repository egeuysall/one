import { expect, test } from "bun:test";
import fc from "fast-check";
import { HandleError, itemsOf, Tracker } from "../src/index.ts";
import { newStats, runSequence, sequenceArb } from "./model.ts";

const find = (t: Tracker, file: string, syntax: string, name?: string) => t.items(file).find((i) => i.syntax === syntax && (name === undefined || i.name === name))!;
const SRC = `export function A({ on }: { on: boolean }) {
  return <button className={cn("px-4 py-2", on && "bg-black", { "opacity-50": !on }, \`m-1 text-\${size} font-bold\`)} onClick={go}>Go</button>;
}
const v = cva("base", { variants: { tone: { loud: "text-xl", quiet: "text-sm" } } });
const dyn = cn(prefix + "-x", other);
`;

test("class items cover supported shapes and skip dynamic fragments", () => {
  const names = itemsOf("a.tsx", SRC).items.filter((i) => i.kind === "item").map((i) => i.name);
  expect(names.sort()).toEqual(["base", "bg-black", "font-bold", "m-1", "opacity-50", "px-4", "py-2", "text-sm", "text-xl"].sort());
});

test("handles follow executor edits, die when replaced, and are never reused", () => {
  const t = new Tracker();
  t.load("a.tsx", SRC);
  const item = find(t, "a.tsx", "ClassItem", "px-4");
  const cls = t.handle("a.tsx", item);
  const fnHandle = t.handle("a.tsx", find(t, "a.tsx", "FunctionDeclaration", "A"));
  t.apply(new Map([["a.tsx", [{ start: 0, end: 0, text: "// header\n" }]]]));
  expect(t.resolve(cls).text).toBe("px-4");
  const at = t.resolve(cls).item;
  t.apply(new Map([["a.tsx", [{ start: at.start, end: at.end, text: "px-6" }]]]), { targets: new Map([[cls, 0]]) });
  expect(() => t.resolve(cls)).toThrow(HandleError);
  expect(t.resolve(fnHandle).text).toContain("px-6");
  expect(t.handle("a.tsx", find(t, "a.tsx", "ClassItem", "px-6"))).not.toBe(cls);
  expect(() => t.resolve("@999")).toThrow("unknownHandle");
});

test("moved text keeps its handles across files", () => {
  const t = new Tracker();
  const a = "export const keep = 1;\nexport const go = 2;\n";
  t.load("a.ts", a);
  t.load("b.ts", "");
  const go = t.handle("a.ts", find(t, "a.ts", "VariableDeclaration", "go"));
  const start = a.indexOf("export const go");
  const text = a.slice(start);
  t.apply(new Map([["a.ts", [{ start, end: a.length, text: "" }]], ["b.ts", [{ start: 0, end: 0, text }]]]), { carries: new Map([["b.ts", [{ file: "a.ts", start, end: a.length, edit: 0, offset: 0 }]]]) });
  expect(t.resolve(go).file).toBe("b.ts");
});

test("external changes: formatting keeps handles, ambiguity fails loudly", () => {
  const t = new Tracker();
  t.load("a.tsx", `const x = () => <ul><li className="a">1</li></ul>;\nconst y = () => <ul><li className="a">1</li></ul>;\n`);
  const handles = t.items("a.tsx").filter((i) => i.syntax === "ClassItem").map((i) => t.handle("a.tsx", i));
  t.external("a.tsx", `const x = () => (\n  <ul>\n    <li className='a'>1</li>\n  </ul>\n)\nconst y = () => <ul><li className="a">1</li></ul>\n`);
  expect(handles.map((h) => t.resolve(h).text)).toEqual(["a", "a"]);
  t.external("a.tsx", `const x = () => <ul><li className="b">1</li></ul>;\nconst y = () => <ul><li className="a">1</li><li className="a">1</li></ul>;\n`);
  for (const h of handles) expect(() => t.resolve(h)).toThrow("staleHandle");
});

const RUNS = Number(process.env.PROPERTY_RUNS ?? 1500);
test(`property: zero silent wrong resolutions over ${RUNS} random edit sequences`, () => {
  const stats = newStats();
  fc.assert(fc.property(sequenceArb, (s) => runSequence(s, stats)), { numRuns: RUNS, seed: Number(process.env.PROPERTY_SEED ?? 20261127) });
  console.log(JSON.stringify(stats));
  expect(stats.silentWrong).toBe(0);
  expect(stats.executorUntouchedLost).toBe(0);
  expect(stats.formatOnlyLost / Math.max(1, stats.formatOnly)).toBeLessThanOrEqual(0.05);
}, 3_600_000);
