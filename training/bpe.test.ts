import { expect, test } from "bun:test";
import fc from "fast-check";
import { Bpe, trainBpe, VOCAB } from "./bpe.ts";
import { excluded, isVal } from "./corpus.ts";

const bpe = new Bpe(trainBpe(["export function add(a: number, b: number): number {\n  return a + b;\n}\n".repeat(20)]));

test("decode(encode(x)) is x for any string", () => {
  fc.assert(fc.property(fc.string({ unit: "binary" }).filter((s) => s.isWellFormed()), (s) => bpe.decode(bpe.encode(s)) === s), { numRuns: 2000 });
});
test("merges compress and ids stay below the end id", () => {
  const ids = bpe.encode("export function add(a: number)");
  expect(ids.length).toBeLessThan(15);
  expect(Math.max(...ids)).toBeLessThan(VOCAB.end);
});
test("eval repos are excluded and the split is stable", () => {
  expect(excluded("hono") && excluded("@hono/node-server") && excluded("kaibo")).toBe(true);
  expect(excluded("honor") || excluded("zod")).toBe(false);
  expect(isVal("zod")).toBe(isVal("zod"));
});
