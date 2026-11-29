/**
 * Model adapters. Only a local Ollama server is implemented: nothing leaves this machine and nothing costs money.
 * A hosted adapter needs the owner's explicit approval and does not exist yet.
 */
export type Message = { role: "system" | "user" | "assistant"; content: string };
export type Reply = { text: string; inputTokens: number; outputTokens: number; ms: number };
/** `schema` is a JSON schema the reply must satisfy (constrained decoding). */
export interface Model { name: string; chat(messages: Message[], seed: number, schema?: Record<string, unknown>): Promise<Reply> }

export function ollama(model: string, options: { contextTokens?: number; maxOutputTokens?: number; baseUrl?: string } = {}): Model {
  const base = new URL(options.baseUrl ?? "http://127.0.0.1:11434");
  if (!["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)) throw new Error("the Ollama adapter only talks to this machine");
  return {
    name: `ollama:${model}`,
    async chat(messages, seed, schema) {
      const started = performance.now();
      const response = await fetch(new URL("/api/chat", base), {
        method: "POST",
        signal: AbortSignal.timeout(600_000),
        body: JSON.stringify({ model, messages, stream: false, think: false, keep_alive: "30m", ...(schema ? { format: schema } : {}), options: { temperature: 0.2, seed, num_ctx: options.contextTokens ?? 16_384, num_predict: options.maxOutputTokens ?? 1_200 } }),
      });
      if (!response.ok) throw new Error(`ollama returned ${response.status}`);
      const body = (await response.json()) as { message?: { content?: string }; prompt_eval_count?: number; eval_count?: number };
      // Ollama reports only tokens it had to evaluate when its own cache hits, so input is also estimated by the loop.
      return { text: body.message?.content ?? "", inputTokens: body.prompt_eval_count ?? 0, outputTokens: body.eval_count ?? 0, ms: performance.now() - started };
    },
  };
}
export const scripted = (replies: string[]): Model => {
  let i = 0;
  return { name: "scripted", chat: async () => ({ text: replies[i++] ?? "done", inputTokens: 0, outputTokens: 1, ms: 1 }) };
};
