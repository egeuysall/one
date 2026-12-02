// MCP servers the director can use. A server is a program the user configured in ~/.one/mcp.json; it speaks JSON-RPC
// over its stdin and stdout, one message per line. Nothing starts until the user connects it, and only the user's own
// config file is read: a project's files are untrusted and must never decide which programs run on this machine.
import { join } from "node:path";
import { dataDir, env } from "../packages/config/src/index.ts";
import { readFileSync } from "node:fs";

export type McpServerConfig = { command: string; args: string[]; env: Record<string, string> };
export type McpTool = { name: string; description: string; inputSchema: unknown };

export const mcpConfigPath = () => env("MCP_CONFIG") ?? join(dataDir(), "mcp.json");

/** Reads `{ "servers": { "name": { "command": "...", "args": [], "env": {} } } }` (`mcpServers` works too). Bad entries are skipped. */
export function loadMcpConfig(path = mcpConfigPath()): Record<string, McpServerConfig> {
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(path, "utf8")); } catch { return {}; }
  const table = (raw as { servers?: unknown; mcpServers?: unknown } | null)?.servers ?? (raw as { mcpServers?: unknown } | null)?.mcpServers;
  const out: Record<string, McpServerConfig> = {};
  if (!table || typeof table !== "object") return out;
  for (const [name, entry] of Object.entries(table as Record<string, unknown>)) {
    const e = entry as { command?: unknown; args?: unknown; env?: unknown };
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(name) || typeof e?.command !== "string" || !e.command) continue;
    const args = Array.isArray(e.args) ? e.args.filter((a): a is string => typeof a === "string") : [];
    const env = e.env && typeof e.env === "object" ? Object.fromEntries(Object.entries(e.env as Record<string, unknown>).filter(([, v]) => typeof v === "string")) as Record<string, string> : {};
    out[name] = { command: e.command, args, env };
  }
  return out;
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

export class McpConnection {
  tools: McpTool[] = [];
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private closed = false;

  private constructor(readonly name: string, private proc: Bun.Subprocess<"pipe", "pipe", "ignore">, private timeoutMs: number) {}

  /** Starts the server, shakes hands, and reads its tool list. Throws, with the program stopped, if any step fails. */
  static async connect(name: string, config: McpServerConfig, options: { timeoutMs?: number; cwd?: string } = {}): Promise<McpConnection> {
    // Only what the server was configured with, plus PATH and HOME so a normal install can find itself.
    const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: process.env.HOME ?? "", ...config.env };
    const proc = Bun.spawn([config.command, ...config.args], { stdin: "pipe", stdout: "pipe", stderr: "ignore", env, ...(options.cwd ? { cwd: options.cwd } : {}) }) as Bun.Subprocess<"pipe", "pipe", "ignore">;
    const connection = new McpConnection(name, proc, options.timeoutMs ?? 30_000);
    void connection.read();
    try {
      await connection.request("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "one", version: "0.0.1" } });
      connection.send({ jsonrpc: "2.0", method: "notifications/initialized" });
      const listed = (await connection.request("tools/list", {})) as { tools?: { name?: unknown; description?: unknown; inputSchema?: unknown }[] };
      connection.tools = (listed.tools ?? [])
        .filter((t) => typeof t.name === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(t.name))
        .map((t) => ({ name: t.name as string, description: typeof t.description === "string" ? t.description.slice(0, 300) : "", inputSchema: t.inputSchema && typeof t.inputSchema === "object" ? t.inputSchema : { type: "object", properties: {} } }));
    } catch (e) {
      connection.close();
      throw e;
    }
    return connection;
  }

  private send(message: unknown) {
    this.proc.stdin.write(`${JSON.stringify(message)}\n`);
    this.proc.stdin.flush();
  }

  private request(method: string, params: unknown): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error(`${this.name} is not running`));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${this.name} did not answer ${method} in ${Math.round(this.timeoutMs / 1000)}s`)); }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try { this.send({ jsonrpc: "2.0", id, method, params }); } catch (e) { clearTimeout(timer); this.pending.delete(id); reject(e as Error); }
    });
  }

  private async read() {
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for await (const chunk of this.proc.stdout) {
        buffer += decoder.decode(chunk, { stream: true });
        let at: number;
        while ((at = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, at).trim();
          buffer = buffer.slice(at + 1);
          if (!line) continue;
          let message: { id?: number; result?: unknown; error?: { message?: string } };
          try { message = JSON.parse(line); } catch { continue; }
          const waiting = typeof message.id === "number" ? this.pending.get(message.id) : undefined;
          if (!waiting) continue; // a notification or a request from the server: not handled
          this.pending.delete(message.id!);
          clearTimeout(waiting.timer);
          if (message.error) waiting.reject(new Error(String(message.error.message ?? "the server returned an error").slice(0, 300)));
          else waiting.resolve(message.result);
        }
      }
    } catch { /* the process ended */ }
    this.closed = true;
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error(`${this.name} stopped`)); }
    this.pending.clear();
  }

  /** Calls one tool and returns what it said as text, cut to `limit` characters. */
  async call(tool: string, args: unknown, limit = 4_000): Promise<{ text: string; isError: boolean }> {
    if (!this.tools.some((t) => t.name === tool)) throw new Error(`${this.name} has no tool called ${tool}`);
    const result = (await this.request("tools/call", { name: tool, arguments: args && typeof args === "object" ? args : {} })) as { content?: { type?: string; text?: string }[]; isError?: boolean };
    const text = (result.content ?? []).map((c) => (c.type === "text" && typeof c.text === "string" ? c.text : `[${c.type ?? "content"}]`)).join("\n");
    return { text: text.length > limit ? `${text.slice(0, limit)}\n... ${text.length - limit} more characters` : text, isError: result.isError === true };
  }

  close() {
    this.closed = true;
    try { this.proc.kill(); } catch { /* already gone */ }
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error(`${this.name} stopped`)); }
    this.pending.clear();
  }
}

/** A tool the director may call: the server's name and the tool's, joined so two servers cannot clash. */
export type DirectorTool = { id: string; server: string; tool: string; description: string; inputSchema: unknown };

export class McpHub {
  readonly connected = new Map<string, McpConnection>();
  constructor(private readonly load: () => Record<string, McpServerConfig> = loadMcpConfig) {}

  servers(): { name: string; command: string; connected: boolean; tools: number }[] {
    return Object.entries(this.load()).map(([name, c]) => ({ name, command: [c.command, ...c.args].join(" ").slice(0, 80), connected: this.connected.has(name), tools: this.connected.get(name)?.tools.length ?? 0 }));
  }

  async connect(name: string): Promise<McpConnection> {
    const have = this.connected.get(name);
    if (have) return have;
    const config = this.load()[name];
    if (!config) throw new Error(`no server called ${name} in ${mcpConfigPath()}`);
    const connection = await McpConnection.connect(name, config);
    this.connected.set(name, connection);
    return connection;
  }

  disconnect(name: string): boolean {
    const have = this.connected.get(name);
    have?.close();
    return this.connected.delete(name);
  }

  dispose() { for (const name of [...this.connected.keys()]) this.disconnect(name); }

  /** Every tool of every connected server, as the director sees them. */
  directorTools(): DirectorTool[] {
    return [...this.connected.values()].flatMap((c) => c.tools.map((t) => ({ id: `mcp__${c.name}__${t.name}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64), server: c.name, tool: t.name, description: `[${c.name}] ${t.description}`.slice(0, 400), inputSchema: t.inputSchema })));
  }

  async call(id: string, args: unknown): Promise<{ text: string; isError: boolean; server: string; tool: string }> {
    const found = this.directorTools().find((t) => t.id === id);
    if (!found) throw new Error(`no connected tool called ${id}`);
    return { ...(await this.connected.get(found.server)!.call(found.tool, args)), server: found.server, tool: found.tool };
  }
}
