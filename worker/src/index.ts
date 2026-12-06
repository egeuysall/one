// The hosted director and the download server for one.egeuysal.com. The writer model, the search and the checks run on the user's machine.
//   POST /v1/chat/completions  an OpenAI style chat endpoint backed by Workers AI. The model is fixed here, the client cannot pick one.
//   GET  /one-version.json, /one-darwin-arm64.tar.gz  the release, from R2.
// Everything else is the static site (site/), served by the assets binding.
// Abuse limits: a body cap, a token cap, a per install and per address daily count, and a global daily count.

export interface Env {
  AI: { run(model: string, input: Record<string, unknown>, options?: { extraHeaders?: Record<string, string> }): Promise<unknown> };
  LIMITS: KVNamespace;
  RELEASES: R2Bucket;
  ASSETS: { fetch(request: Request): Promise<Response> };
  MODEL: string;
  PER_INSTALL_DAILY: string;
  PER_IP_DAILY: string;
  GLOBAL_DAILY: string;
}

const MAX_BODY = 64 * 1024;
const MAX_TOKENS = 1600;
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { "cache-control": "no-store", ...headers } });
const fail = (status: number, message: string, headers: Record<string, string> = {}) => json({ error: { message } }, status, headers);

/** Counts one use of `key` today. KV is not atomic, so the limits are a brake, not an exact meter. */
async function count(kv: KVNamespace, key: string, limit: number): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);
  const k = `${day}:${key}`;
  const used = Number((await kv.get(k)) ?? 0);
  if (used >= limit) return false;
  await kv.put(k, String(used + 1), { expirationTtl: 60 * 60 * 26 });
  return true;
}

type Message = { role: string; content?: unknown; tool_calls?: unknown; tool_call_id?: unknown };

/** What the client may send on: messages, tools, and a temperature. Nothing else reaches the model. */
function clean(body: unknown): { messages: Message[]; tools?: unknown[]; temperature: number; max_tokens: number } | null {
  if (!body || typeof body !== "object") return null;
  const { messages, tools } = body as { messages?: unknown; tools?: unknown };
  if (!Array.isArray(messages) || !messages.length || messages.length > 60) return null;
  const roles = new Set(["system", "user", "assistant", "tool"]);
  if (!messages.every((m) => m && typeof m === "object" && roles.has((m as Message).role))) return null;
  if (tools !== undefined && (!Array.isArray(tools) || tools.length > 24)) return null;
  const t = (body as { temperature?: unknown }).temperature;
  return { messages: messages as Message[], ...(tools ? { tools } : {}), temperature: typeof t === "number" ? Math.min(Math.max(t, 0), 1) : 0, max_tokens: MAX_TOKENS };
}

/** Workers AI answers in the OpenAI shape for chat models, or with `response` and `tool_calls` for older ones. */
function openai(result: unknown, model: string): unknown {
  const r = result as { choices?: unknown; response?: string; tool_calls?: { id?: string; name: string; arguments: unknown }[]; usage?: unknown };
  if (r?.choices) return r;
  return {
    object: "chat.completion", model,
    choices: [{ index: 0, finish_reason: r?.tool_calls?.length ? "tool_calls" : "stop", message: { role: "assistant", content: r?.response ?? null, ...(r?.tool_calls?.length ? { tool_calls: r.tool_calls.map((c, i) => ({ id: c.id ?? `call_${i}`, type: "function", function: { name: c.name, arguments: typeof c.arguments === "string" ? c.arguments : JSON.stringify(c.arguments) } })) } : {}) } }],
    usage: r?.usage,
  };
}

/** The director call. */
async function chat(body: ReturnType<typeof clean>, env: Env, session: string): Promise<Response> {
  try {
    // The same id for one install's requests sends them to the same model instance, so Workers AI can reuse the
    // part they share (the instructions and the tool) where the model supports prefix caching.
    return json(openai(await env.AI.run(env.MODEL, body as unknown as Record<string, unknown>, { extraHeaders: { "x-session-affinity": session } }), env.MODEL));
  } catch (e) {
    console.error("director failed", e instanceof Error ? e.message : e);
    return fail(502, "the model failed. try again");
  }
}

export async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/v1/health") return json({ ok: true, model: env.MODEL });

  if (url.pathname === "/v1/chat/completions") {
    if (request.method !== "POST") return fail(405, "POST only");
    const id = request.headers.get("x-one-install") ?? "";
    if (!/^[0-9a-f]{32}$/.test(id)) return fail(401, "missing or invalid x-one-install");
    const text = await request.text();
    if (text.length > MAX_BODY) return fail(413, "the request is too large");
    let body: ReturnType<typeof clean>;
    try { body = clean(JSON.parse(text)); } catch { body = null; }
    if (!body) return fail(400, "expected { messages, tools? }");
    const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
    const limited = { "retry-after": "3600" };
    if (!(await count(env.LIMITS, "all", Number(env.GLOBAL_DAILY)))) return fail(429, "the hosted director is at its daily limit", limited);
    if (!(await count(env.LIMITS, `ip:${ip}`, Number(env.PER_IP_DAILY)))) return fail(429, "daily limit for this address", limited);
    if (!(await count(env.LIMITS, `id:${id}`, Number(env.PER_INSTALL_DAILY)))) return fail(429, "daily limit for this install", limited);
    return chat(body, env, id);
  }

  if (url.pathname === "/one-version.json" || url.pathname === "/one-darwin-arm64.tar.gz") {
    if (request.method !== "GET" && request.method !== "HEAD") return fail(405, "GET only");
    const object = await env.RELEASES.get(url.pathname.slice(1));
    if (!object) return fail(404, "no release has been published yet");
    const type = url.pathname.endsWith(".json") ? "application/json" : "application/gzip";
    return new Response(request.method === "HEAD" ? null : object.body, { headers: { "content-type": type, "content-length": String(object.size), etag: object.httpEtag, "cache-control": "public, max-age=300" } });
  }

  return env.ASSETS.fetch(request);
}

export default { fetch: handle } satisfies ExportedHandler<Env>;
