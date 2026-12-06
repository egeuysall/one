// The director: a model that turns an English request into small functions. It has one tool, build_function, and
// never writes code: it names a function, describes it and gives examples, and our model writes it. The loop is the
// owner's SDK (see build-sdk.ts). By default the director is a large model behind the hosted one proxy (Cloudflare
// Workers AI): the request text and the names of your functions are sent there, never your files. ONE_DIRECTOR=ollama
// keeps everything on this machine with a local Ollama model.
import ts from "typescript";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir, env } from "../packages/config/src/index.ts";
import { buildSdk } from "./build-sdk.ts";
import { parseLine, type Line } from "./prompt.ts";

export const DIRECTOR_MODEL = env("DIRECTOR_MODEL") ?? "qwen3.5:9b";
/** Fixed to this machine on purpose: the request and your function names are sent to it. */
const OLLAMA = "http://127.0.0.1:11434";

// The parts of the SDK's types used here. Its own type files cannot resolve outside its repo.
export type ToolCall = { id: string; toolId: string; arguments: unknown };
export type Message = { role: "system" | "user" | "assistant" | "tool"; content: string; toolCalls?: ToolCall[]; toolCallId?: string; name?: string };
export type ToolDefinition = { id: string; name: string; description: string; inputSchema: unknown };
export type Provider = { name: string; model: string; generate(r: { messages: Message[]; tools: ToolDefinition[]; instructions?: string; signal?: AbortSignal }): Promise<{ text?: string; toolCalls?: ToolCall[]; usage?: { inputTokens?: number; outputTokens?: number } }> };
type Sdk = {
  createRuntime(options: Record<string, unknown>): { run(r: Record<string, unknown>): Promise<{ output: string; metrics: { modelDurationMs: number; toolDurationMs: number; modelCalls: number; inputTokens: number; outputTokens: number } }> };
};

const SYSTEM = `You direct a very small code model that writes one tiny TypeScript function at a time. You never write code.
Call build_function once for every function the request needs, all in one reply.
The code model can only write short functions: about one to three lines, simple arithmetic, comparisons, and basic string or array operations. Split anything bigger into such functions. For a big request (a game, an app) pick the plain pieces that need no objects, like a rule or a check on numbers, text or lists (for chess: is a square name valid, which colour a square is, how far a rook moves), and build only those.
For each function give:
- signature: like  isEven(n: number): boolean  . Only number, string, boolean and arrays of them. No objects.
- description: one short sentence saying what it returns.
- examples: 6 to 10 cases that a lazy or half-right function would get wrong. The code model is checked only against these, and it will use any shortcut they allow. So include: values just below, at and just above every limit; for numbers an odd one, an even one, zero, a negative and a decimal when they make sense; for text an empty one, one word and several words; for lists an empty one and several items. "call" is a call with literal values, like isEven(4). "result" is the exact value it returns, written as TypeScript, like true or 12 or "a b".
Prefer whole numbers in examples. A result that needs rounding (money, percentages, division) is only allowed if the description says exactly how to round, for example "rounded to 2 decimals"; otherwise the code model cannot know and will fail. Avoid decimals that a float cannot hold exactly.
Work out every result carefully: a wrong result makes the function wrong.
If a request is rejected, fix what the message says and send it again.`;

export const TOOL = {
  id: "build_function",
  name: "build_function",
  description: "Have the code model write one new function so that every example holds.",
  inputSchema: {
    type: "object",
    properties: {
      signature: { type: "string" },
      description: { type: "string" },
      examples: { type: "array", items: { type: "object", properties: { call: { type: "string" }, result: {} }, required: ["call", "result"] } },
    },
    required: ["signature", "description", "examples"],
    additionalProperties: false,
  },
};

export const MIN_EXAMPLES = 5;
const SIMPLE = /^(number|string|boolean|null|undefined)(\[\])*(\s*\|\s*(number|string|boolean|null|undefined)(\[\])*)*$/;

/** Reads a signature and rebuilds it from its parts, so nothing but names and plain types gets into a file. */
export function readSignature(text: string): { name: string; head: string; returns: string } | { problem: string } {
  const source = ts.createSourceFile("s.ts", `function ${text.trim().replace(/^export\s+/, "").replace(/^function\s+/, "")} {}`, ts.ScriptTarget.Latest, true);
  const fn = source.statements[0];
  const bad = { problem: `signature must look like isEven(n: number): boolean, using only number, string, boolean and arrays of them. got: ${text.slice(0, 120)}` };
  if (source.statements.length !== 1 || !fn || !ts.isFunctionDeclaration(fn) || !fn.name || !fn.type || fn.typeParameters || fn.modifiers || fn.asteriskToken || fn.body?.statements.length !== 0) return bad;
  const returns = fn.type.getText(source);
  if (!SIMPLE.test(returns)) return bad;
  const params: string[] = [];
  for (const p of fn.parameters) {
    if (!ts.isIdentifier(p.name) || p.initializer || p.dotDotDotToken || p.modifiers || !p.type || !SIMPLE.test(p.type.getText(source))) return bad;
    params.push(`${p.name.text}${p.questionToken ? "?" : ""}: ${p.type.getText(source)}`);
  }
  return { name: fn.name.text, head: `export function ${fn.name.text}(${params.join(", ")}): ${returns} {`, returns };
}

export type Request = { name: string; head: string; doc: string; lines: Line[] };

/** Turns one tool call into prompt lines, or says what is wrong with it. */
export function readRequest(input: unknown): Request | { problem: string } {
  const { signature, description, examples } = input as { signature: string; description: string; examples: { call: string; result: unknown }[] };
  const read = readSignature(signature);
  if ("problem" in read) return read;
  // With fewer, wrong code passed in the first real run: it only had to fit three cases.
  if (!Array.isArray(examples) || examples.length < MIN_EXAMPLES || examples.length > 12) return { problem: `${read.name}: examples must be a list of ${MIN_EXAMPLES} to 12 {call, result} objects${Array.isArray(examples) ? `, got ${examples.length}` : ", got something that is not a list"}` };
  const lines: Line[] = [];
  let first: string | undefined;
  for (const e of examples) {
    let result = typeof e.result === "string" ? e.result.trim() : JSON.stringify(e.result);
    const text = () => `${String(e.call).trim()} ${result === "throws" ? "throws" : `=> ${result}`}`;
    let line = parseLine(text());
    // A text result is often sent without its quotes.
    if (read.returns === "string" && typeof e.result === "string" && result !== "throws" && !/^["'`]/.test(result)) { result = JSON.stringify(e.result); line = parseLine(text()); }
    // One example it cannot read (a call like `f(Number.MIN_VALUE)`) must not sink the rest. It is left out, and the
    // request only fails if too few are left.
    if ("problem" in line) { first ??= `${line.problem} (in ${text().slice(0, 120)})`; continue; }
    if (line.name !== read.name) { first ??= `every call must be to ${read.name}, got ${line.name}`; continue; }
    lines.push(line);
  }
  if (lines.length < MIN_EXAMPLES) return { problem: first ?? `${read.name}: only ${lines.length} usable calls, give at least ${MIN_EXAMPLES}` };
  const doc = String(description).replaceAll("*/", "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (new Set(lines.map((l) => l.call)).size < MIN_EXAMPLES) return { problem: `${read.name}: only ${new Set(lines.map((l) => l.call)).size} different calls, give at least ${MIN_EXAMPLES} with different arguments` };
  return { name: read.name, head: read.head, doc, lines };
}

type OllamaCall = { id?: string; function: { name: string; arguments: unknown } };

/**
 * The director sometimes sends `examples` as one string, and sometimes not as JSON: `{"call": double(0), "result": 0}`
 * with the call unquoted. Real JSON is read as it is. Otherwise each `call` and `result` pair is picked out. `null`
 * when nothing can be read, so the request is refused with the SDK's own message instead of guessed at.
 */
export function readExamples(text: string): { call: string; result: unknown }[] | null {
  try { const v: unknown = JSON.parse(text); if (Array.isArray(v)) return v as { call: string; result: unknown }[]; } catch { /* not JSON: pick the pairs out below */ }
  const out: { call: string; result: unknown }[] = [];
  for (const m of text.matchAll(/\{\s*["']?call["']?\s*:\s*(.*?)\s*,\s*["']?result["']?\s*:\s*(.*?)\s*\}(?=\s*[,\]]|\s*$)/gs)) {
    let call = m[1]!.trim();
    if (/^(".*"|'.*')$/s.test(call)) { try { call = JSON.parse(call.startsWith("'") ? `"${call.slice(1, -1).replaceAll('"', '\\"')}"` : call) as string; } catch { call = call.slice(1, -1); } }
    let result: unknown = m[2]!.trim();
    try { result = JSON.parse(result as string); } catch { /* a bare word: kept as the text it is */ }
    out.push({ call, result });
  }
  return out.length ? out : null;
}

/** Arguments as the SDK expects them: an object, with `examples` an array when it could be read as one. */
export function readArguments(args: unknown): unknown {
  let value = args;
  if (typeof value === "string") { try { value = JSON.parse(value); } catch { return args; } }
  if (value && typeof value === "object" && typeof (value as { examples?: unknown }).examples === "string") {
    const examples = readExamples((value as { examples: string }).examples);
    if (examples) return { ...(value as object), examples };
  }
  return value;
}

/** Whether nothing in the last round is worth another try. Then there is no reason to ask the model again. */
function allSettled(messages: Message[]): boolean {
  const last = messages.findLastIndex((m) => m.role === "assistant");
  const results = messages.slice(last + 1).filter((m) => m.role === "tool");
  return last >= 0 && results.length > 0 && results.every((m) => m.content.includes('"ok":true') || m.content.includes('"final":true'));
}

/** Where the hosted director lives. Change it to run your own copy of worker/. */
export const DIRECTOR_URL = env("DIRECTOR_URL") ?? "https://one.egeuysal.com/v1";

/** A random id made once per install. It is how the hosted director counts requests per person. It identifies no one. */
export function installId(dir = dataDir()): string {
  const file = join(dir, "install-id");
  try { const id = readFileSync(file, "utf8").trim(); if (/^[0-9a-f]{32}$/.test(id)) return id; } catch { /* first run */ }
  const id = randomBytes(16).toString("hex");
  try { mkdirSync(dir, { recursive: true, mode: 0o700 }); writeFileSync(file, `${id}\n`, { mode: 0o600 }); } catch { /* read-only home: the id lasts for this run */ }
  return id;
}

type ChatReply = { error?: { message?: string } | string; choices?: { message?: { content?: string | null; tool_calls?: { id?: string; function: { name: string; arguments: unknown } }[] } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };

/** The hosted director: an OpenAI style chat endpoint. The model is chosen by the server, not by this client. */
export function hostedProvider(url: string = DIRECTOR_URL, id: string = installId()): Provider {
  return {
    name: "one",
    model: "hosted",
    async generate({ messages, tools, instructions, signal }) {
      if (allSettled(messages)) return { text: "done", toolCalls: [] };
      const body = {
        temperature: 0, max_tokens: 1600,
        messages: [
          { role: "system", content: [SYSTEM, instructions].filter(Boolean).join("\n\n") },
          ...messages.map((m) => m.role === "tool"
            ? { role: "tool", content: m.content, tool_call_id: m.toolCallId ?? "" }
            : { role: m.role, content: m.content, ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.toolId, arguments: typeof c.arguments === "string" ? c.arguments : JSON.stringify(c.arguments) } })) } : {}) }),
        ],
        tools: tools.map((t) => ({ type: "function", function: { name: t.id, description: t.description, parameters: t.inputSchema } })),
      };
      const response = await fetch(`${url.replace(/\/$/, "")}/chat/completions`, {
        method: "POST", body: JSON.stringify(body), redirect: "error",
        headers: { "content-type": "application/json", "x-one-install": id },
        ...(signal ? { signal } : {}),
      }).catch((e: unknown) => {
        if (signal?.aborted) throw e;
        throw new Error(`could not reach the director at ${new URL(url).host}. check your connection, or run with ONE_DIRECTOR=ollama to use a local model`);
      });
      const reply = (await response.json().catch(() => ({}))) as ChatReply;
      if (response.status === 429) throw new Error("the hosted director is rate limited for today. try again tomorrow, or run with ONE_DIRECTOR=ollama to use a local model");
      const message = reply.choices?.[0]?.message;
      if (!response.ok || !message) throw new Error(`the director failed: ${typeof reply.error === "string" ? reply.error : reply.error?.message ?? response.status}`);
      return {
        text: message.content ?? "",
        toolCalls: (message.tool_calls ?? []).map((c, i) => ({ id: c.id ?? `call_${messages.length}_${i}`, toolId: c.function.name, arguments: readArguments(c.function.arguments) })),
        usage: { inputTokens: reply.usage?.prompt_tokens ?? 0, outputTokens: reply.usage?.completion_tokens ?? 0 },
      };
    },
  };
}

/** The director to use: hosted by default, a local Ollama model with ONE_DIRECTOR=ollama. */
export function directorProvider(): Provider {
  return (env("DIRECTOR") ?? "hosted") === "ollama" ? ollamaProvider() : hostedProvider();
}

export function ollamaProvider(model: string = DIRECTOR_MODEL): Provider {
  // Ollama can also run models on its own servers. Those would send your request away, so they are refused.
  if (/cloud/i.test(model)) throw new Error(`${model} is a cloud model. the director must run on this machine.`);
  return {
    name: "ollama",
    model,
    async generate({ messages, tools, instructions, signal }) {
      if (allSettled(messages)) return { text: "done", toolCalls: [] };
      const body = (attempt: number) => ({
        model, stream: false, think: false, keep_alive: "10m",
        // Temperature 0 gives the same reply every time, so a retry draws a little instead.
        options: { temperature: attempt ? 0.3 : 0, seed: 1 + attempt, num_ctx: (instructions?.length ?? 0) > 1500 ? 8192 : 4096, num_predict: 1600 },
        messages: [
          { role: "system", content: [SYSTEM, instructions].filter(Boolean).join("\n\n") },
          ...messages.map((m) => m.role === "tool" ? { role: "tool", content: m.content, tool_name: m.name } : { role: m.role, content: m.content, ...(m.toolCalls ? { tool_calls: m.toolCalls.map((c) => ({ function: { name: c.toolId, arguments: c.arguments } })) } : {}) }),
        ],
        tools: tools.map((t) => ({ type: "function", function: { name: t.id, description: t.description, parameters: t.inputSchema } })),
      });
      type Reply = { error?: string; message?: { content?: string; tool_calls?: OllamaCall[] }; prompt_eval_count?: number; eval_count?: number };
      let reply: Reply = {}, inputTokens = 0, outputTokens = 0;
      // Some models (gemma4 on longer requests) write a tool call Ollama cannot read and it comes back empty. Retry twice.
      for (let attempt = 0; attempt < 3; attempt++) {
        const response = await fetch(`${OLLAMA}/api/chat`, { method: "POST", body: JSON.stringify(body(attempt)), redirect: "error", ...(signal ? { signal } : {}) }).catch((e: unknown) => {
          if (signal?.aborted) throw e;
          throw new Error("could not reach Ollama on this machine. start the Ollama app, or run: ollama serve");
        });
        reply = (await response.json()) as Reply;
        // Nothing is downloaded from here. A missing model is reported.
        if (!response.ok || !reply.message) throw new Error(`the director model failed: ${reply.error ?? response.status}`);
        inputTokens += reply.prompt_eval_count ?? 0; outputTokens += reply.eval_count ?? 0;
        if ((reply.message.tool_calls?.length ?? 0) > 0 || (reply.message.content ?? "").trim() || !(reply.eval_count ?? 0)) break;
      }
      const message = reply.message!;
      return {
        text: message.content ?? "",
        toolCalls: (message.tool_calls ?? []).map((c, i) => ({ id: c.id ?? `call_${messages.length}_${i}`, toolId: c.function.name, arguments: readArguments(c.function.arguments) })),
        usage: { inputTokens, outputTokens },
      };
    },
  };
}

export type BuildResult = { ok: true } | { ok: false; error: string; final?: boolean };
export type DirectorRun = { modelSeconds: number; modelCalls: number; inputTokens: number; outputTokens: number; error?: string; /** What the director said in words when it did not ask for a function. */ text?: string };

/** Runs the director over `task`. `build` is the tool. `known` are the first lines of functions that already exist. */
/** A tool besides `build_function`, for example one from an MCP server. It only gathers information for the plan. */
export type ExtraTool = { id: string; description: string; inputSchema: unknown; run: (input: unknown, signal: AbortSignal) => Promise<string> };

export async function direct(task: string, build: (input: unknown, signal: AbortSignal) => Promise<BuildResult>, options: { provider?: Provider; known?: { file: string; head: string }[]; signal?: AbortSignal; onThinking?: () => void; /** Added to the director's instructions, for example a skill. */ instructions?: string; tools?: ExtraTool[] } = {}): Promise<DirectorRun> {
  const sdk = (await import(await buildSdk())) as Sdk;
  const inner = options.provider ?? directorProvider();
  let modelSeconds = 0, modelCalls = 0, inputTokens = 0, outputTokens = 0, said = "";
  const provider: Provider = {
    ...inner,
    async generate(request) {
      options.onThinking?.();
      const started = performance.now();
      const reply = await inner.generate(options.instructions ? { ...request, instructions: [request.instructions, options.instructions].filter(Boolean).join("\n\n") } : request);
      if (reply.text?.trim() && !reply.toolCalls?.length && reply.text !== "done") said = reply.text.trim();
      if (reply.usage) { modelCalls++; modelSeconds += (performance.now() - started) / 1000; inputTokens += reply.usage.inputTokens ?? 0; outputTokens += reply.usage.outputTokens ?? 0; }
      return reply;
    },
  };
  const runtime = sdk.createRuntime({
    provider,
    tools: [
      { ...TOOL, metadata: { sideEffect: "write", idempotent: false }, execute: (input: unknown, context: { signal: AbortSignal }) => build(input, context.signal) },
      // No "ok" in what these return: the director must see the answer and plan with it, not stop at once.
      ...(options.tools ?? []).map((t) => ({
        id: t.id, name: t.id, description: t.description, inputSchema: t.inputSchema,
        metadata: { sideEffect: "write", idempotent: false },
        execute: async (input: unknown, context: { signal: AbortSignal }) => { try { return { result: await t.run(input, context.signal) }; } catch (e) { return { error: e instanceof Error ? e.message.slice(0, 300) : String(e) }; } },
      })),
    ],
    // Calls run one at a time: they edit the same files. The SDK's cache is off for the same reason.
    optimizations: { schemaCompiler: true, contextCompiler: { enabled: true, tokenBudget: 600 }, resultCompiler: { enabled: true, maxInlineBytes: 2_000, conciseResponse: false } },
    policy: { allowedTools: [TOOL.id, ...(options.tools ?? []).map((t) => t.id)], maxSteps: options.tools?.length ? 14 : 3, maxToolCalls: 30 },
  });
  let error: string | undefined;
  try {
    await runtime.run({
      task,
      timeoutMs: 600_000,
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.known?.length ? { context: options.known.map((k, i) => ({ id: String(i), source: k.file, text: `already exists, do not rebuild: ${k.head}` })) } : {}),
    });
  } catch (e) {
    // Running out of rounds keeps whatever was built. The reason is still reported.
    error = e instanceof Error ? e.message : String(e);
  }
  return { modelSeconds, modelCalls, inputTokens, outputTokens, ...(error ? { error } : {}), ...(said ? { text: said } : {}) };
}
