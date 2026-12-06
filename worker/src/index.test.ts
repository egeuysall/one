import { expect, test } from "bun:test";
import { handle, type Env } from "./index.ts";

const store = new Map<string, string>();
const kv = { get: async (k: string) => store.get(k) ?? null, put: async (k: string, v: string) => void store.set(k, v) } as unknown as KVNamespace;
const calls: unknown[] = [];
const env = (over: Partial<Env> = {}): Env => ({
  AI: { run: async (model, input, options) => { calls.push({ model, input, options }); return { response: null, tool_calls: [{ name: "build_function", arguments: { signature: "f(): number" } }], usage: { prompt_tokens: 3, completion_tokens: 2 } }; } },
  LIMITS: kv, RELEASES: { get: async () => null } as unknown as R2Bucket, ASSETS: { fetch: async () => new Response("site") },
  MODEL: "@cf/test/model", PER_INSTALL_DAILY: "2", PER_IP_DAILY: "50", GLOBAL_DAILY: "50", ...over,
});
const ID = "0123456789abcdef0123456789abcdef";
const post = (body: unknown, headers: Record<string, string> = { "x-one-install": ID }) =>
  new Request("https://one.test/v1/chat/completions", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
const good = { messages: [{ role: "user", content: "hi" }], tools: [], model: "@cf/evil/other", max_tokens: 99999 };

test("a request is answered in the OpenAI shape, with the server's model and token cap", async () => {
  store.clear(); calls.length = 0;
  const r = await handle(post(good), env());
  expect(r.status).toBe(200);
  const body = (await r.json()) as { choices: { message: { tool_calls: { function: { name: string; arguments: string } }[] } }[] };
  expect(body.choices[0]!.message.tool_calls[0]!.function.name).toBe("build_function");
  expect(JSON.parse(body.choices[0]!.message.tool_calls[0]!.function.arguments)).toEqual({ signature: "f(): number" });
  expect(calls[0]).toMatchObject({ model: "@cf/test/model", input: { max_tokens: 1600 }, options: { extraHeaders: { "x-session-affinity": ID } } });
});

test("bad requests are refused before the model is called", async () => {
  store.clear(); calls.length = 0;
  expect((await handle(post(good, {}), env())).status).toBe(401);
  expect((await handle(post(good, { "x-one-install": "short" }), env())).status).toBe(401);
  expect((await handle(post("not json"), env())).status).toBe(400);
  expect((await handle(post({ messages: [{ role: "root", content: "x" }] }), env())).status).toBe(400);
  expect((await handle(post({ messages: [{ role: "user", content: "x".repeat(70_000) }] }), env())).status).toBe(413);
  expect((await handle(new Request("https://one.test/v1/chat/completions"), env())).status).toBe(405);
  expect(calls).toHaveLength(0);
});

test("one install is limited per day, and others are not affected", async () => {
  store.clear();
  expect((await handle(post(good), env())).status).toBe(200);
  expect((await handle(post(good), env())).status).toBe(200);
  expect((await handle(post(good), env())).status).toBe(429);
  expect((await handle(post(good, { "x-one-install": "f".repeat(32) }), env())).status).toBe(200);
});

test("the global limit stops everyone, and a model failure is hidden", async () => {
  store.clear();
  expect((await handle(post(good), env({ GLOBAL_DAILY: "0" }))).status).toBe(429);
  store.clear();
  const broken = env({ AI: { run: async () => { throw new Error("secret detail"); } } });
  const r = await handle(post(good), broken);
  expect(r.status).toBe(502);
  expect(await r.text()).not.toContain("secret");
});

test("downloads come from R2 and the rest is the site", async () => {
  const none = await handle(new Request("https://one.test/one-version.json"), env());
  expect(none.status).toBe(404);
  const has = env({ RELEASES: { get: async () => ({ body: "{}", size: 2, httpEtag: '"x"' }) } as unknown as R2Bucket });
  expect((await handle(new Request("https://one.test/one-version.json"), has)).status).toBe(200);
  expect(await (await handle(new Request("https://one.test/"), env())).text()).toBe("site");
});
