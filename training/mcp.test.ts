import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadMcpConfig, McpConnection, McpHub } from "./mcp.ts";

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
const temp = () => { const d = mkdtempSync(join(tmpdir(), "acts-mcp-")); made.push(d); return d; };

/** A real MCP server in a few lines: initialize, list one tool, answer calls. */
const SERVER = `
const decoder = new TextDecoder(); let buffer = "";
const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
for await (const chunk of process.stdin) {
  buffer += decoder.decode(chunk, { stream: true });
  let at; while ((at = buffer.indexOf("\\n")) >= 0) {
    const m = JSON.parse(buffer.slice(0, at)); buffer = buffer.slice(at + 1);
    if (m.method === "initialize") reply(m.id, { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } });
    else if (m.method === "tools/list") reply(m.id, { tools: [{ name: "echo", description: "Repeats text", inputSchema: { type: "object", properties: { text: { type: "string" } } } }, { name: "bad name!", description: "skipped" }] });
    else if (m.method === "tools/call") {
      if (m.params.name === "slow") continue;
      reply(m.id, { content: [{ type: "text", text: "you said: " + m.params.arguments.text }, { type: "image" }], isError: m.params.arguments.text === "boom" });
    }
  }
}`;
function server() {
  const file = join(temp(), "server.ts");
  writeFileSync(file, SERVER);
  return { command: process.execPath, args: [file], env: {} };
}

test("config: reads servers from either key, skips bad entries", () => {
  const dir = temp();
  const path = join(dir, "mcp.json");
  writeFileSync(path, JSON.stringify({ mcpServers: { docs: { command: "npx", args: ["-y", "x"], env: { A: "1", B: 2 } }, "bad name": { command: "x" }, nocmd: {}, ok: { command: "bun" } } }));
  expect(loadMcpConfig(path)).toEqual({ docs: { command: "npx", args: ["-y", "x"], env: { A: "1" } }, ok: { command: "bun", args: [], env: {} } });
  expect(loadMcpConfig(join(dir, "missing.json"))).toEqual({});
  writeFileSync(path, "{broken");
  expect(loadMcpConfig(path)).toEqual({});
});

test("connects to a real server, lists its tools (skipping bad names), calls one, and reports errors and non-text parts", async () => {
  const c = await McpConnection.connect("fake", server());
  try {
    expect(c.tools.map((t) => t.name)).toEqual(["echo"]);
    expect(await c.call("echo", { text: "hi" })).toEqual({ text: "you said: hi\n[image]", isError: false });
    expect((await c.call("echo", { text: "boom" })).isError).toBe(true);
    await expect(c.call("nothing", {})).rejects.toThrow("no tool called nothing");
  } finally { c.close(); }
});

test("a server that never answers times out, and a program that is not an MCP server fails to connect", async () => {
  await expect(McpConnection.connect("dead", { command: process.execPath, args: ["-e", "setInterval(() => {}, 1000)"], env: {} }, { timeoutMs: 300 })).rejects.toThrow("did not answer initialize");
  await expect(McpConnection.connect("gone", { command: process.execPath, args: ["-e", "process.exit(0)"], env: {} }, { timeoutMs: 2000 })).rejects.toThrow();
});

test("the hub connects on request, names tools so servers cannot clash, calls them, and disconnects", async () => {
  const hub = new McpHub(() => ({ fake: server(), other: { command: "no-such-program-xyz", args: [], env: {} } }));
  expect(hub.servers().map((s) => [s.name, s.connected])).toEqual([["fake", false], ["other", false]]);
  await hub.connect("fake");
  expect(hub.servers()[0]).toMatchObject({ connected: true, tools: 1 });
  const [tool] = hub.directorTools();
  expect(tool!.id).toBe("mcp__fake__echo");
  expect((await hub.call("mcp__fake__echo", { text: "x" })).text).toContain("you said: x");
  await expect(hub.call("mcp__fake__missing", {})).rejects.toThrow("no connected tool");
  await expect(hub.connect("other")).rejects.toThrow();
  await expect(hub.connect("unknown")).rejects.toThrow("no server called unknown");
  expect(hub.disconnect("fake")).toBe(true);
  expect(hub.directorTools()).toEqual([]);
});
