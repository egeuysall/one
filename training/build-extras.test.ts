// Skills, @ mentions and MCP tools in a build request, with a stand-in for the director and for the code model.
// The parts that run code need SANDBOX_TEST_IMAGE.
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxRunner } from "../packages/harness/src/agent.ts";
import { Memory } from "../packages/harness/src/memory.ts";
import type { solve } from "./agent.ts";
import type { Provider, ToolCall } from "./director.ts";
import { McpHub } from "./mcp.ts";
import { Pilot } from "./pilot.ts";
import { use } from "./settings.ts";
import type { Skill } from "./skills.ts";

const temp = () => mkdtempSync(join(tmpdir(), "acts-extras-"));
// Settings are only ever changed in memory here (`use`), and anything saved goes to a temporary file, never ~/.one.
process.env.ONE_SETTINGS = join(temp(), "settings.json");
const image = process.env.SANDBOX_TEST_IMAGE;
const examples = (name: string, f: (n: number) => number) => [1, 2, 3, 0, -4].map((n) => ({ call: `${name}(${n})`, result: f(n) }));
const double = { signature: "double(n: number): number", description: "Twice n.", examples: examples("double", (n) => n * 2) };
const writes: typeof solve = async (_d, target) => ({ code: `${target.head}\n  return n * 2;\n}`, tried: 20, tested: 1, passing: 1, best: 0, alreadyPasses: false, seconds: 0 });

type Seen = { instructions: string; text: string }[];
/** A director that records what it was told, and makes the given tool calls, one list per round. */
const recording = (rounds: unknown[][][], seen: Seen): Provider => {
  let round = 0;
  return { name: "fake", model: "fake", async generate(r) {
    const request = r as { instructions?: string; messages: { content: string }[]; tools: { id: string }[] };
    seen.push({ instructions: request.instructions ?? "", text: request.messages.map((m) => m.content).join("\n") });
    const calls = (rounds[round++] ?? []).map((a, i): ToolCall => ({ id: `${round}-${i}`, toolId: String((a as unknown[])[0]), arguments: (a as unknown[])[1] }));
    return calls.length ? { toolCalls: calls } : { text: "done" };
  } };
};
const make = (root: string, provider: Provider, extra: Partial<ConstructorParameters<typeof Pilot>[0]> = {}) => new Pilot({ root, memory: new Memory(root, temp()), run: sandboxRunner(image!), solve: writes, director: provider, load: async () => [], ...extra });

describe.skipIf(!image)("skills, mentions and tools in build (needs the sandbox and the built SDK)", () => {
  test("a skill's instructions reach the director, and nobody else", async () => {
    const seen: Seen = [];
    const skill: Skill = { name: "tiny", description: "", body: "Always plan functions of one line.", from: "" };
    const pilot = make(temp(), recording([[["build_function", double]]], seen));
    const turn = await pilot.send("build a doubler", { skills: [skill] });
    expect(turn.answer).toContain("built 1: double");
    expect(seen[0]!.instructions).toContain('skill "tiny"');
    expect(seen[0]!.instructions).toContain("Always plan functions of one line.");
    pilot.dispose();
  }, 60_000);

  test("@ a folder puts the new function in a new file there, @ a file puts it in that file, and the director is told", async () => {
    const root = temp();
    mkdirSync(join(root, "lib"));
    writeFileSync(join(root, "lib/math.ts"), "export function add(a: number, b: number): number {\n  return a + b;\n}\n");
    const seen: Seen = [];
    const inFolder = await make(root, recording([[["build_function", double]]], seen)).send("build a doubler in @lib/");
    expect(inFolder.changes.some((c) => c.path === "lib/double.ts")).toBe(true);
    expect(seen[0]!.text).toContain("The user pointed at: lib/ (a folder)");
    const triple = { signature: "triple(n: number): number", description: "Three times.", examples: examples("triple", (n) => n * 3) };
    const tripleWrites: typeof solve = async (_d, target) => ({ code: `${target.head}\n  return n * 3;\n}`, tried: 1, tested: 1, passing: 1, best: 0, alreadyPasses: false, seconds: 0 });
    const seen2: Seen = [];
    const inFile = await make(root, recording([[["build_function", triple]]], seen2), { solve: tripleWrites }).send("build a tripler next to @lib/math.ts");
    expect(inFile.changes.find((c) => c.path === "lib/math.ts")?.after).toContain("export function triple");
    expect(seen2[0]!.text).toContain("lib/math.ts (has: function add(a: number, b: number): number)");
  }, 90_000);

  test("a mention that points outside the project is ignored", async () => {
    const seen: Seen = [];
    const turn = await make(temp(), recording([[["build_function", double]]], seen)).send("build a doubler like @../../etc/passwd or @/etc/hosts");
    expect(turn.answer).toContain("built 1: double");
    expect(seen[0]!.text).not.toContain("The user pointed at");
  }, 60_000);

  test("a connected MCP tool is offered to the director, its answer comes back to the plan, and plan mode refuses it", async () => {
    const server = join(temp(), "server.ts");
    writeFileSync(server, `
const decoder = new TextDecoder(); let buffer = "";
const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
for await (const chunk of process.stdin) {
  buffer += decoder.decode(chunk, { stream: true });
  let at; while ((at = buffer.indexOf("\\n")) >= 0) {
    const m = JSON.parse(buffer.slice(0, at)); buffer = buffer.slice(at + 1);
    if (m.method === "initialize") reply(m.id, { protocolVersion: "2024-11-05", capabilities: {}, serverInfo: { name: "f", version: "1" } });
    else if (m.method === "tools/list") reply(m.id, { tools: [{ name: "lookup", description: "Looks a rule up", inputSchema: { type: "object", properties: { topic: { type: "string" } } } }] });
    else if (m.method === "tools/call") reply(m.id, { content: [{ type: "text", text: "RULE: doubling means times two" }] });
  }
}`);
    const hub = new McpHub(() => ({ docs: { command: process.execPath, args: [server], env: {} } }));
    await hub.connect("docs");
    try {
      use({ permissions: "bypass" });
      const seen: Seen = [];
      const first = await make(temp(), recording([[["mcp__docs__lookup", { topic: "doubling" }]], [["build_function", double]]], seen), { mcp: hub }).send("build a doubler, check the docs");
      expect(first.answer).toContain("built 1: double");
      expect(seen[1]!.text).toContain("RULE: doubling means times two");
      expect(first.commands.length).toBeGreaterThan(0);

      use({ permissions: "plan" });
      const seen2: Seen = [];
      await make(temp(), recording([[["mcp__docs__lookup", { topic: "doubling" }]], [["build_function", double]]], seen2), { mcp: hub }).send("build a doubler, check the docs");
      expect(seen2[1]!.text).toContain("plan mode does not call tools");
      expect(seen2[1]!.text).not.toContain("RULE: doubling");
    } finally {
      hub.dispose();
      use({ permissions: "bypass" });
    }
  }, 90_000);
});
