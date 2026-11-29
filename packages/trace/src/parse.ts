/**
 * Claude Code session JSONL -> content-free steps. Raw text never leaves this module:
 * it is reduced to token counts, line hashes and fixed enum labels.
 */
import { createHash } from "node:crypto";
import { countTokens } from "gpt-tokenizer/encoding/o200k_base";

export type ToolKind = "read" | "search" | "edit" | "write" | "test" | "shell" | "other";
/** `hash` covers the line with its neighbours (used to judge rereads, so a lone "}" does not count);
 *  `alone` covers just the line (used for E0's deliberately generous dedup). */
export type Line = { hash: string; alone: string; tokens: number };
export type ToolCall = {
  kind: ToolKind;
  /** Hash of the file path or of the command. */
  target: string | null;
  resultTokens: number;
  argTokens: number;
  isError: boolean;
  /** Present for file reads: one entry per line of the returned content. */
  lines: Line[] | null;
  durationMs: number | null;
};
export type Step = { uncached: number; cacheWrite: number; cacheRead: number; output: number; calls: ToolCall[]; userTokens: number; userHashes: Line[] };
/** One injected-context record: its size, a hash of the whole text, and one entry per line. */
export type Injected = { whole: string; tokens: number; lines: { hash: string; tokens: number }[] };
export type Session = { steps: Step[]; unparsedLines: number; injected: Injected[] };

/** Attachment types whose text reaches the model. Everything else is UI or bookkeeping. */
const MODEL_VISIBLE = new Set(["prompt_snapshot", "skill_listing", "deferred_tools_delta", "mcp_instructions_delta", "agent_listing_delta", "output_style", "output_style_instructions", "instructions", "environment", "session_context", "nested_memory", "file", "edited_text_file", "plan_file_reference", "queued_command", "hook_additional_context", "invoked_skills", "plan_mode", "silent_turn_reminder", "compact_file_reference", "task_status", "date", "model"]);
/** Name lists, digests and second renderings of text that is already counted. */
const NOT_CONTENT = new Set(["type", "names", "addedNames", "removedNames", "readdedNames", "digests", "addedTypes", "removedTypes", "contentWithoutServedSkills", "contextRendering", "server", "name"]);

function strings(value: unknown, out: string[]): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) strings(v, out);
  else for (const [k, v] of Object.entries(obj(value))) if (!NOT_CONTENT.has(k)) strings(v, out);
  return out;
}

const lineCache = new Map<string, number>();
const lineTokens = (line: string) => {
  let n = lineCache.get(line);
  if (n === undefined) lineCache.set(line, (n = countTokens(line) + 1));
  return n;
};
export function injectedOf(attachment: unknown): Injected | undefined {
  if (!MODEL_VISIBLE.has(str(obj(attachment).type))) return undefined;
  const text = strings(attachment, []).filter((s) => s.length > 0).join("\n");
  if (!text) return undefined;
  const lines = text.split("\n").map((l) => ({ hash: hash(l), tokens: lineTokens(l) }));
  return { whole: hash(text), tokens: lines.reduce((s, l) => s + l.tokens, 0), lines };
}

export const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
const str = (v: unknown) => (typeof v === "string" ? v : "");

const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((b) => str(obj(b).text)).join("\n") : "";

const SEARCH_CMD = /^\s*(?:cd [^&;]+(?:&&|;)\s*)?(?:rg|grep|find|fd|ag|git grep|ls)\b/;
const TEST_CMD = /\b(?:bun (?:run )?test|vitest|jest|pytest|go test|cargo test|npm test|pnpm test|tsc|typecheck|turbo run)\b/;

export function classify(name: string, input: Record<string, unknown>): { kind: ToolKind; target: string | null } {
  const file = str(input.file_path);
  if (name === "Read") return { kind: "read", target: file ? hash(file) : null };
  if (name === "Grep" || name === "Glob") return { kind: "search", target: null };
  if (name === "Edit" || name === "MultiEdit" || name === "NotebookEdit") return { kind: "edit", target: file ? hash(file) : null };
  if (name === "Write") return { kind: "write", target: file ? hash(file) : null };
  if (name === "Bash") {
    const command = str(input.command);
    return { kind: TEST_CMD.test(command) ? "test" : SEARCH_CMD.test(command) ? "search" : "shell", target: hash(command) };
  }
  return { kind: "other", target: null };
}

/** Read results prefix each line with a line number; strip it so unchanged lines hash the same after shifts. */
const readLines = (text: string): Line[] =>
  text.split("\n").map((l) => l.replace(/^\s*\d+(?:\t|→)/, "")).map((l, i, all) => ({ hash: hash(`${all[i - 1] ?? ""}\n${l}\n${all[i + 1] ?? ""}`), alone: hash(l), tokens: countTokens(l) + 1 }));

/** `seenMessages` is shared across files: forked and resumed sessions copy earlier history. */
export function parseSession(jsonl: string, seenMessages: Set<string> = new Set(), until = Infinity, seenRecords: Set<string> = new Set()): Session {
  const steps: Step[] = [];
  const injected: Injected[] = [];
  const byMessage = new Map<string, Step>();
  const pending = new Map<string, { call: ToolCall; at: number }>();
  let unparsedLines = 0;
  let userTokens = 0;
  let userHashes: Line[] = [];
  for (const raw of jsonl.split("\n")) {
    if (!raw) continue;
    let record: Record<string, unknown>;
    try {
      record = obj(JSON.parse(raw));
    } catch {
      unparsedLines++;
      continue;
    }
    const message = obj(record.message);
    const at = Date.parse(str(record.timestamp));
    if (at > until) continue;
    if (record.type === "attachment") {
      // Forked sessions copy history, attachments included.
      const id = str(record.uuid);
      if (id && seenRecords.has(id)) continue;
      if (id) seenRecords.add(id);
      const found = injectedOf(record.attachment);
      if (found) injected.push(found);
      continue;
    }
    const blocks = Array.isArray(message.content) ? message.content.map(obj) : [];
    if (record.type === "assistant") {
      const id = str(message.id);
      if (!id) continue;
      let step = byMessage.get(id);
      if (!step && seenMessages.has(id)) continue;
      const usage = obj(message.usage);
      if (!step) {
        step = { uncached: 0, cacheWrite: 0, cacheRead: 0, output: 0, calls: [], userTokens, userHashes };
        userTokens = 0;
        userHashes = [];
        byMessage.set(id, step);
        seenMessages.add(id);
        steps.push(step);
      }
      // One message is logged as several records with repeated usage: take the maximum, never the sum.
      step.uncached = Math.max(step.uncached, num(usage.input_tokens));
      step.cacheWrite = Math.max(step.cacheWrite, num(usage.cache_creation_input_tokens));
      step.cacheRead = Math.max(step.cacheRead, num(usage.cache_read_input_tokens));
      step.output = Math.max(step.output, num(usage.output_tokens));
      for (const b of blocks) {
        if (b.type !== "tool_use") continue;
        const { kind, target } = classify(str(b.name), obj(b.input));
        const call: ToolCall = { kind, target, resultTokens: 0, argTokens: countTokens(JSON.stringify(b.input ?? {})), isError: false, lines: null, durationMs: null };
        step.calls.push(call);
        pending.set(str(b.id), { call, at });
      }
    } else if (record.type === "user") {
      let isToolResult = false;
      for (const b of blocks) {
        if (b.type !== "tool_result") continue;
        isToolResult = true;
        const open = pending.get(str(b.tool_use_id));
        if (!open) continue;
        pending.delete(str(b.tool_use_id));
        const text = textOf(b.content);
        open.call.isError = b.is_error === true;
        if (open.call.kind === "read" && !open.call.isError) {
          open.call.lines = readLines(text);
          open.call.resultTokens = open.call.lines.reduce((s, l) => s + l.tokens, 0);
        } else open.call.resultTokens = countTokens(text);
        if (Number.isFinite(at) && Number.isFinite(open.at)) open.call.durationMs = Math.max(0, at - open.at);
      }
      if (!isToolResult) {
        const text = textOf(message.content);
        if (text) {
          userTokens += countTokens(text);
          userHashes.push({ hash: hash(text), alone: hash(text), tokens: countTokens(text) });
        }
      }
    }
  }
  return { steps, unparsedLines, injected };
}
