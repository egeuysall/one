// The director's tool, with a stand-in for Ollama. Parts that run code need SANDBOX_TEST_IMAGE. The small
// temporary projects are left for the system to clean up.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxRunner } from "../packages/harness/src/agent.ts";
import { Memory } from "../packages/harness/src/memory.ts";
import type { solve } from "./agent.ts";
import { thresholds } from "./ask.ts";
import { ollamaProvider, readArguments, readExamples, readRequest, readSignature, type Provider, type ToolCall } from "./director.ts";
import { Pilot } from "./pilot.ts";

const temp = () => mkdtempSync(join(tmpdir(), "acts-director-"));
const image = process.env.SANDBOX_TEST_IMAGE;
const examples = (name: string, f: (n: number) => number, ns = [1, 2, 3, 0, -4]) => ns.map((n) => ({ call: `${name}(${n})`, result: f(n) }));
const double = { signature: "double(n: number): number", description: "Twice n.", examples: examples("double", (n) => n * 2) };

describe("examples sent as text", () => {
  test("real JSON is read as it is", () => expect(readExamples('[{"call": "f(1)", "result": 2}]')).toEqual([{ call: "f(1)", result: 2 }]));
  test("an unquoted call, as the director really sent it, is picked apart", () => {
    const raw = '[{"call": double(0), "result": 0}, {"call": double(-4), "result": -8}, {"call": greet("Ada"), "result": "Hi Ada"}, {"call": isOk(1), "result": true}]';
    expect(readExamples(raw)).toEqual([{ call: "double(0)", result: 0 }, { call: "double(-4)", result: -8 }, { call: 'greet("Ada")', result: "Hi Ada" }, { call: "isOk(1)", result: true }]);
  });
  test("a quoted call with a result that is a list keeps both", () => {
    expect(readExamples('[{"call": "sum([1, 2])", "result": 3}, {"call": "dbl([1, 2])", "result": [2, 4]}]')).toEqual([{ call: "sum([1, 2])", result: 3 }, { call: "dbl([1, 2])", result: [2, 4] }]);
    expect(readExamples('[{call: "dbl([1, 2])", result: [2, 4]}]')).toEqual([{ call: "dbl([1, 2])", result: [2, 4] }]);
  });
  test("nothing readable is null, and arguments are only touched when examples is text", () => {
    expect(readExamples("no idea")).toBeNull();
    expect(readArguments({ signature: "f(): number", examples: [{ call: "f()", result: 1 }] })).toEqual({ signature: "f(): number", examples: [{ call: "f()", result: 1 }] });
    const asText = JSON.stringify({ signature: "f(a: number): number", examples: '[{"call": f(1), "result": 2}]' });
    expect(readArguments(asText)).toEqual({ signature: "f(a: number): number", examples: [{ call: "f(1)", result: 2 }] });
    expect(readArguments({ examples: "garbage" })).toEqual({ examples: "garbage" });
    expect(readArguments("not json")).toBe("not json");
  });
});

describe("what the director may send", () => {
  test("signatures are rebuilt from plain parts", () => {
    expect(readSignature("function f(a: number, b?: string[]): boolean")).toMatchObject({ head: "export function f(a: number, b?: string[]): boolean {" });
    for (const bad of ["f(a = process.exit()): number", "f(a: any): number", "f(): number { return 1 } evil()", "f(a: number): { x: number }", "f<T>(a: number): number", "f(a: number): number; import x from 'y'"]) expect(readSignature(bad)).toHaveProperty("problem");
  });
  test("examples must be plain values, enough of them, and about that function", () => {
    expect(readRequest(double)).toHaveProperty("lines");
    expect(readRequest({ ...double, examples: double.examples.slice(0, 3) })).toHaveProperty("problem");
    expect(readRequest({ ...double, examples: [...double.examples.slice(1), { call: "double(process.env.X)", result: 1 }] })).toHaveProperty("problem");
    expect(readRequest({ ...double, examples: [...double.examples.slice(1), { call: "other(1)", result: 1 }] })).toHaveProperty("problem");
    // One unreadable example is left out when enough good ones remain.
    const six = readRequest({ ...double, examples: [...double.examples, { call: "double(Number.MIN_VALUE)", result: 5e-324 }] });
    expect(six).toHaveProperty("lines");
    expect((six as { lines: unknown[] }).lines).toHaveLength(double.examples.length);
  });
  test("a description cannot close its comment, and unquoted text gets quotes", () => {
    const read = readRequest({ signature: "hi(name: string): string", description: "x */ evil() /*", examples: ["a", "b", "c", "d", "e"].map((s) => ({ call: `hi("${s}")`, result: `hi ${s}` })) });
    expect("doc" in read && !read.doc.includes("*/")).toBe(true);
    expect("lines" in read && read.lines[0]!.expected).toBe('"hi a"');
  });
  test("cloud models are refused", () => expect(() => ollamaProvider("gpt-oss:120b-cloud")).toThrow("this machine"));
});

describe("thresholds", () => {
  const head = "export function ok(total: number): boolean {";
  test("tries the request's numbers against what the model compared", () => {
    expect(thresholds([`${head}\n  return total <= 0 || other > 2;\n}`], head, "At least 50.", ["ok(49)"])).toContain(`${head}\n  return total >= 50;\n}`);
  });
  test("the request's number comes before the examples'", () => {
    const all = thresholds([`${head}\n  return total <= 0;\n}`], head, "50 or more.", ["ok(49)"]);
    expect(all.indexOf(`${head}\n  return total >= 50;\n}`)).toBeLessThan(all.indexOf(`${head}\n  return total > 49;\n}`));
  });
  test("only for true or false, and only for inputs", () => {
    expect(thresholds([`${head}\n  return other > 2;\n}`], head, "At least 50.", [])).toEqual([]);
    const number = "export function ok(total: number): number {";
    expect(thresholds([`${number}\n  return total > 2 ? 1 : 0;\n}`], number, "At least 50.", [])).toEqual([]);
  });
});

describe.skipIf(!image)("build (needs the sandbox and the built SDK)", () => {
  /** A director that makes the given tool calls, one list per round, then stops. */
  const script = (rounds: unknown[][]): Provider => {
    let round = 0;
    return { name: "fake", model: "fake", async generate() {
      const calls = (rounds[round++] ?? []).map((a, i): ToolCall => ({ id: `${round}-${i}`, toolId: "build_function", arguments: a }));
      return calls.length ? { toolCalls: calls } : { text: "done" };
    } };
  };
  const writes: typeof solve = async (_d, target) => ({ code: target.name === "double" ? `${target.head}\n  return n * 2;\n}` : null, tried: 20, tested: 1, passing: 1, best: 0, alreadyPasses: false, seconds: 0 });
  const make = (root: string, provider: Provider) => new Pilot({ root, memory: new Memory(root, temp()), run: sandboxRunner(image!), solve: writes, director: provider, load: async () => [] });

  test("keeps what was written when a later function fails", async () => {
    const hard = { signature: "hard(n: number): number", description: "Hard.", examples: examples("hard", (n) => n + 7, [1, 2, 3, 4, 5, 6]) };
    const pilot = make(temp(), script([[double, hard]]));
    const turn = await pilot.send("build two helpers");
    expect(turn.status).toBe("failed");
    expect(turn.answer).toContain("built 1: double");
    expect(turn.answer).toContain("not built: hard");
    expect(turn.changes.find((c) => c.path === "one.ts")?.after).toContain("return n * 2;");
    expect(turn.changes.find((c) => c.path === "one.ts")?.after).not.toContain("hard");
    expect(turn.changes.find((c) => c.path === "one.test.ts")?.after).not.toContain("hard");
    pilot.dispose();
  }, 60_000);

  test("searches for every function at the same time, then writes them in order, and a repeat is harmless", async () => {
    const triple = { signature: "triple(n: number): number", description: "Three times.", examples: examples("triple", (n) => n * 3, [1, 2, 3, 4, 5, 6]) };
    const events: string[] = [];
    const slow: typeof solve = async (_d, target) => {
      events.push(`start ${target.name}`);
      await new Promise((r) => setTimeout(r, 150));
      events.push(`end ${target.name}`);
      return { code: `${target.head}\n  return n * ${target.name === "double" ? 2 : 3};\n}`, tried: 20, tested: 1, passing: 1, best: 0, alreadyPasses: false, seconds: 0 };
    };
    const root = temp();
    const pilot = new Pilot({ root, memory: new Memory(root, temp()), run: sandboxRunner(image!), solve: slow, director: script([[double, triple, double]]), load: async () => [] });
    const turn = await pilot.send("build two helpers");
    expect(events.slice(0, 2).sort()).toEqual(["start double", "start triple"]);
    expect(turn.status).toBe("done");
    expect(turn.answer).toContain("built 2: double, triple");
    expect(turn.changes.some((c) => c.after.includes("return n * 2;"))).toBe(true);
    expect(turn.changes.some((c) => c.after.includes("return n * 3;"))).toBe(true);
    pilot.dispose();
  }, 60_000);

  test("leaves out one example the code disagrees with and says so", async () => {
    const wrong = { signature: "double(n: number): number", description: "Twice.", examples: [...examples("double", (n) => n * 2, [1, 2, 3, 4, 5, 6]).slice(0, 5), { call: "double(7)", result: 99 }] };
    const near: typeof solve = async (_d, target, ex) => ({ code: null, near: { code: `${target.head}\n  return n * 2;\n}`, missed: ex.filter((e) => e.expected === "99") }, tried: 240, tested: 100, passing: 0, best: 5, alreadyPasses: false, seconds: 0 });
    const root = temp();
    const turn = await new Pilot({ root, memory: new Memory(root, temp()), run: sandboxRunner(image!), solve: near, director: script([[wrong]]), load: async () => [] }).send("build double");
    expect(turn.answer).toContain("built 1: double");
    expect(turn.answer).toContain("double(7) => 99");
    expect(turn.answer).toContain("left out");
    expect(turn.changes.find((c) => c.path === "one.test.ts")?.after).not.toContain("double(7)");
  }, 60_000);

  test("a question the director asked is shown to it again with the answer", async () => {
    const seen: string[] = [];
    let round = 0;
    const provider: Provider = { name: "fake", model: "fake", async generate(request) {
      seen.push(request.messages.map((m) => m.content).join("\n") + (request.instructions ?? ""));
      round++;
      if (round === 1) return { text: "which one: pricing or stock?" };
      return round === 2 ? { toolCalls: [{ id: "a", toolId: "build_function", arguments: double }] } : { text: "done" };
    } };
    const pilot = make(temp(), provider);
    const first = await pilot.send("build selling platform");
    expect(first.answer).toContain("which one");
    const second = await pilot.send("build all of them");
    expect(seen[1]).toContain("all of them");
    expect(seen[1]).toContain("which one: pricing or stock?");
    expect(second.answer).toContain("built 1: double");
    pilot.dispose();
  }, 60_000);

  test("asks once more when the director sends nothing", async () => {
    // Round 1 is empty, round 2 asks for a function.
    const pilot = make(temp(), script([[], [double]]));
    const turn = await pilot.send("build chess");
    expect(turn.answer).toContain("built 1: double");
    pilot.dispose();
  }, 60_000);

  test("will not rebuild a function that exists", async () => {
    const root = temp();
    writeFileSync(join(root, "a.ts"), "export function double(n: number): number {\n  return n + n;\n}\n");
    const turn = await make(root, script([[double]])).send("build double");
    expect(turn.status).toBe("failed");
    expect(turn.changes).toEqual([]);
    expect(turn.answer).toContain("already exists");
  }, 60_000);
});
