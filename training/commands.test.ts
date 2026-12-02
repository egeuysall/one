import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Memory } from "../packages/harness/src/memory.ts";
import { loadTools, runShell, toolBrief } from "./commands.ts";
import type { Provider, ToolCall } from "./director.ts";
import { Pilot } from "./pilot.ts";
import { use } from "./settings.ts";

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); use({ permissions: "bypass" }); });
const temp = () => { const d = mkdtempSync(join(tmpdir(), "one-cmd-")); made.push(d); return d; };
process.env.ONE_SETTINGS = join(temp(), "settings.json");
const tools = [{ name: "echo", about: "prints" }];
const here = mkdtempSync(join(tmpdir(), "one-cmd-here-"));

test("the defaults are bri, ibx and one, the config adds to them, and it can be turned off", () => {
  expect(loadTools(join(here, "none.json"), {}).map((t) => t.name)).toEqual(["ibx", "bri", "one"]);
  const cfg = join(here, "config.json");
  writeFileSync(cfg, JSON.stringify({ commands: { gh: "github", "bad name": "x", ibx: "my ibx" } }));
  const got = loadTools(cfg, {});
  expect(got.map((t) => t.name).sort()).toEqual(["bri", "gh", "ibx", "one"]);
  expect(got.find((t) => t.name === "ibx")!.about).toBe("my ibx");
  expect(loadTools(cfg, { ONE_COMMANDS: "off" })).toEqual([]);
  expect(loadTools(cfg, { ONE_COMMANDS: "ibx,bri" }).map((t) => t.name).sort()).toEqual(["bri", "ibx"]);
  writeFileSync(cfg, JSON.stringify({ commands: false }));
  expect(loadTools(cfg, {})).toEqual([]);
});

test("any shell line runs, in the folder, and shell syntax works", async () => {
  expect(await runShell("echo hello && echo $((1+2)) | cat", { cwd: here })).toMatchObject({ ok: true, code: 0, text: "hello\n3" });
  expect((await runShell("pwd", { cwd: here })).text).toContain("one-cmd-here");
  expect((await runShell("false", { cwd: here })).ok).toBe(false);
  expect((await runShell("   ", { cwd: here })).ok).toBe(false);
});

test("a slow command is stopped, long output is cut, and a password prompt cannot hang it", async () => {
  const slow = await runShell("sleep 5", { cwd: here, timeoutMs: 300 });
  expect(slow.ok).toBe(false);
  expect(slow.text).toContain("stopped");
  expect((await runShell("echo " + "x".repeat(500), { cwd: here, limit: 100 })).text).toContain("more characters");
  expect((await runShell("read -r answer; echo got:$answer", { cwd: here })).text).toBe("got:");
});

test("one can start another one", async () => {
  process.env.ONE_DEPTH = "3";
  try { expect((await runShell("echo $ONE_DEPTH", { cwd: here })).text).toBe("3"); } finally { delete process.env.ONE_DEPTH; }
});

test("the brief names the tools and when to use them", () => {
  expect(toolBrief(tools)).toContain("- echo: prints");
  expect(toolBrief(tools)).toContain("run_command");
  expect(toolBrief([])).toBe("");
});

const image = process.env.SANDBOX_TEST_IMAGE;
const seen: string[] = [];
/** A director that calls run_command once, then says what came back. */
const director = (): Provider => {
  let round = 0;
  return { name: "fake", model: "fake", async generate(r) {
    const request = r as { messages: { content: string }[] };
    seen.push(request.messages.map((m) => m.content).join("\n"));
    return round++ === 0
      ? { toolCalls: [{ id: "1", toolId: "run_command", arguments: { command: "echo from the tool" } } as ToolCall] }
      : { text: "it said: from the tool" };
  } };
};
const make = (approve?: (what: string) => Promise<boolean>) => {
  const root = temp();
  return new Pilot({ root, memory: new Memory(root, temp()), run: async () => ({ ok: true, output: "" }), director: director(), commands: tools, load: async () => [], ...(approve ? { approve } : {}) });
};

test.skipIf(!image)("bypass runs the command and the director sees the result; plan refuses; ask needs a yes", async () => {
  use({ permissions: "bypass" });
  seen.length = 0;
  const a = await make().send("say hi with echo");
  expect(a.answer).toBe("it said: from the tool");
  expect(seen.join("\n")).toContain("exit 0\\nfrom the tool");

  use({ permissions: "plan" });
  seen.length = 0;
  const planRoot = temp();
  await new Pilot({ root: planRoot, memory: new Memory(planRoot, temp()), run: async () => ({ ok: true, output: "" }), director: director(), commands: tools, load: async () => [] }).send("say hi with echo");
  expect(seen.join("\n")).toContain("planned for PLAN.md");
  expect(seen.join("\n")).not.toContain("exit 0");
  expect(readFileSync(join(planRoot, "PLAN.md"), "utf8")).toContain("`echo from the tool`");

  use({ permissions: "ask" });
  const asked: string[] = [];
  seen.length = 0;
  await make(async (what) => { asked.push(what); return false; }).send("say hi with echo");
  expect(asked).toEqual(["echo from the tool"]);
  expect(seen.join("\n")).toContain("did not approve");
  seen.length = 0;
  await make(async () => true).send("say hi with echo");
  expect(seen.join("\n")).toContain("exit 0\\nfrom the tool");
  seen.length = 0;
  await make().send("say hi with echo");
  expect(seen.join("\n")).toContain("did not approve");
}, 60_000);

/** A director that never stops running commands: it runs out of rounds without a closing answer. */
const endless = (): Provider => {
  let round = 0;
  return { name: "fake", model: "fake", async generate() {
    return { toolCalls: [{ id: String(round), toolId: "run_command", arguments: { command: `echo step ${round++}` } } as ToolCall] };
  } };
};

test.skipIf(!image)("a director that runs out of rounds after running commands still shows what they printed, as a success", async () => {
  use({ permissions: "bypass" });
  const root = temp();
  const r = await new Pilot({ root, memory: new Memory(root, temp()), run: async () => ({ ok: true, output: "" }), director: endless(), commands: tools, load: async () => [] }).send("keep going");
  expect(r.answer).toContain("step 0");
  expect(r.answer).toContain("without a closing answer");
  expect(r.answer).not.toContain("nothing was built");
}, 60_000);
