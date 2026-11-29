import { expect, test } from "bun:test";
import fc from "fast-check";
import type { Action, Program } from "@repo/schema";
import { parseProgram, ParseError, printProgram } from "../src/index.ts";

const h = fc.integer({ min: 1, max: 999 }).map((n) => `@${n}`);
const code = fc.oneof(fc.string({ unit: "binary" }), fc.array(fc.constantFrom("~", "~~", "with <<~", "done", "  x", "", "\r", "%{@3}"), { maxLength: 6 }).map((l) => l.join("\n")));
const text = fc.string({ unit: "binary" });
const nonEmpty = fc.string({ minLength: 1, unit: "binary" });
const ident = fc.constantFrom("a", "_b", "$c", "listMembers");
const path = fc.constantFrom("a.ts", "src/b c.tsx", 'q"uote.ts');
const pos = fc.constantFrom("before" as const, "after" as const, "start" as const, "end" as const);
const opt = <T>(a: fc.Arbitrary<T>) => fc.option(a, { nil: undefined });
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
const rec = (shape: Record<string, fc.Arbitrary<unknown>>) => fc.record(shape).map(clean) as unknown as fc.Arbitrary<Action>;
const action: fc.Arbitrary<Action> = fc.oneof(
  rec({ verb: fc.constant("find"), query: nonEmpty, within: opt(h), kind: opt(fc.constantFrom("symbol", "item")) }),
  rec({ verb: fc.constant("open"), targets: fc.array(h, { minLength: 1, maxLength: 3 }), depth: opt(fc.integer({ min: 1, max: 9 })) }),
  rec({ verb: fc.constant("replace"), target: h, splice: fc.boolean(), code }),
  rec({ verb: fc.constant("sub"), target: h, all: fc.boolean(), old: code.filter((c) => c !== ""), new: code }),
  rec({ verb: fc.constant("insert"), position: pos, anchor: h, body: fc.oneof(fc.record({ type: fc.constant("code" as const), code, splice: fc.boolean() }), fc.record({ type: fc.constant("copy" as const), from: h }), fc.record({ type: fc.constant("string" as const), value: text })) }),
  rec({ verb: fc.constant("put"), target: h, position: fc.constantFrom("before", "after"), anchor: nonEmpty, code }),
  rec({ verb: fc.constant("cut"), target: h, from: nonEmpty, to: nonEmpty, code }),
  rec({ verb: fc.constant("sub"), target: h, all: fc.boolean(), old: fc.constantFrom("a", "x y", "π"), new: fc.constantFrom("", "b c") }),
  rec({ verb: fc.constant("delete"), targets: fc.array(h, { minLength: 1, maxLength: 3 }) }),
  rec({ verb: fc.constant("move"), target: h, destination: fc.oneof(fc.record({ type: fc.constant("path" as const), path }), fc.record({ type: fc.constant("handle" as const), position: pos, anchor: h })) }),
  rec({ verb: fc.constant("rename"), target: h, name: ident }),
  rec({ verb: fc.constant("set"), target: h, attribute: opt(fc.constantFrom("disabled", "aria-busy")), value: fc.oneof(fc.record({ type: fc.constant("string" as const), value: text }), fc.constant({ type: "true" as const }), fc.record({ type: fc.constant("expression" as const), value: fc.constantFrom("pending", "a ? 'x' : { y: 1 }") })) }),
  rec({ verb: fc.constant("use"), symbol: h, file: h }),
  rec({ verb: fc.constant("create"), path, code }),
  rec({ verb: fc.constant("run"), name: fc.constantFrom("test", "build-web"), args: fc.array(text, { maxLength: 3 }) }),
  rec({ verb: fc.constant("check"), targets: fc.array(h, { maxLength: 3 }) }),
  rec({ verb: fc.constant("say"), message: nonEmpty }),
  rec({ verb: fc.constant("done"), message: opt(text) }),
);

test("property: print then parse returns the same program", () => {
  fc.assert(fc.property(fc.record({ wip: fc.boolean(), actions: fc.array(action, { minLength: 1, maxLength: 5 }) }), (program: Program) => {
    expect(parseProgram(printProgram(program))).toEqual(program);
  }), { numRuns: 5000, seed: 11 });
});

test.each(["", "rm -rf /", "Sure! I will edit the file.\ndone", "```\ndone\n```", "set @1 px-6", "sub @1 <<~\na\n~", "replace @1 <<~\nunclosed", "open 12", 'run test "a', "done extra words", 'create "../x.ts" <<~\n~'])("rejects %p", (bad) => {
  expect(() => parseProgram(bad)).toThrow(ParseError);
});
