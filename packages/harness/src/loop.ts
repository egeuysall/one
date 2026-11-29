/** One agent loop for every arm. `history: "state"` is E1: the transcript is replaced by a rebuilt State_t. */
import { countTokens } from "gpt-tokenizer/encoding/o200k_base";
import { Workspace } from "@repo/actions";
import type { Program } from "@repo/schema";
import { fileOf, GUARD_PROMPT, REPEATED, unseenTarget } from "./guards.ts";
import { constrainedPrompt, liveHandles, replySchema, toCommands } from "./constrained.ts";
import { findCode, leadingReads, opening, openView, parseReply, showMap, systemPrompt, type Arm, type Command } from "./arms.ts";
import type { Message, Model } from "./model.ts";

export type Budget = { steps: number; inputTokens: number; wallMs: number };
export type History = "transcript" | "state";
export type LoopResult = { finished: boolean; steps: number; rejected: number; rolledBack: number; blockedUnseen: number; blockedRepeat: number; inputTokens: number; newInputTokens: number; outputTokens: number; wallMs: number; log: { reply: string; observation: string }[] };

const MAX_OBSERVATION = 6_000;
const MAX_WORKING_SET = 6;
const short = (s: string, n = MAX_OBSERVATION) => (s.length > n ? `${s.slice(0, n)}\n... (cut)` : s);

export async function runLoop(options: { arm: Arm; model: Model; root: string; instruction: string; budget: Budget; history: History; seed: number; replies?: "text" | "constrained"; guards?: boolean; rangeEdits?: boolean; typeCheck?: boolean; runTests?: () => Promise<{ ok: boolean; output: string }> }): Promise<LoopResult> {
  const { arm, model, budget, history } = options;
  const ws = new Workspace(options.root, { typeCheck: options.typeCheck ?? true });
  const constrained = options.replies === "constrained";
  const system = [constrained ? constrainedPrompt(arm, options.rangeEdits) : systemPrompt(arm), options.guards ? GUARD_PROMPT : ""].filter(Boolean).join("\n");
  const start = opening(arm, ws, options.instruction);
  const transcript: Message[] = [{ role: "system", content: system }, { role: "user", content: start }];
  /** State_t pieces, all built by code. */
  const ledger: string[] = [];
  const working = new Map<string, () => string>();
  const remember = (key: string, view: () => string) => { working.delete(key); working.set(key, view); while (working.size > MAX_WORKING_SET) working.delete(working.keys().next().value!); };
  const stateMessages = (last: string): Message[] => {
    const views = [...working.values()].map((v) => { try { return short(v(), 4_000); } catch { return "(a viewed item no longer exists)"; } });
    return [{ role: "system", content: system }, { role: "user", content: [start, ledger.length ? `What happened so far:\n${ledger.slice(-30).join("\n")}` : "", views.length ? `Currently open (up to date):\n${views.join("\n\n")}` : "", last ? `Result of your last reply:\n${last}` : ""].filter(Boolean).join("\n\n") }];
  };

  /** Files whose code the model has been shown. Map signatures and search hits do not count. */
  const seen = new Set<string>();
  const fileText = (path: string, from = 1, to?: number) => { const lines = ws.read(path).split("\n"); return `${path}\n${lines.slice(from - 1, to ?? Math.min(lines.length, 220)).join("\n")}`; };
  /** The code behind a handle, the way this arm normally sees code. */
  const show = (handle: string, file: string): string => {
    seen.add(file);
    const view = arm.usesActions ? () => openView(ws, handle, 2) : () => fileText(file);
    const text = short(view(), 4_000);
    remember(arm.usesActions ? `open:${handle}` : `read:${file}:`, view);
    return `Current code:\n${text}`;
  };

  const result: LoopResult = { finished: false, steps: 0, rejected: 0, rolledBack: 0, blockedUnseen: 0, blockedRepeat: 0, inputTokens: 0, newInputTokens: 0, outputTokens: 0, wallMs: 0, log: [] };
  const started = performance.now();
  let observation = "";
  let previousSent = "";
  let previousReply: string | undefined;
  while (result.steps < budget.steps && result.inputTokens < budget.inputTokens && performance.now() - started < budget.wallMs) {
    const messages = history === "transcript" ? transcript : stateMessages(observation);
    const sent = messages.map((m) => m.content).join("\n");
    const total = countTokens(sent);
    // New input = everything after the longest shared prefix with the previous request (what an ideal prefix cache must process).
    let shared = 0;
    while (shared < sent.length && sent[shared] === previousSent[shared]) shared++;
    previousSent = sent;
    const schema = constrained ? replySchema(arm, ws.sourceFiles(), liveHandles(ws, ws.issuedHandles()), options.rangeEdits) : undefined;
    const reply = await model.chat(messages, options.seed + result.steps, schema);
    result.steps++;
    result.inputTokens += total;
    result.newInputTokens += countTokens(sent.slice(shared));
    result.outputTokens += reply.outputTokens;

    let commands: Command[];
    const outputs: string[] = [];
    let done = false;
    const repeated = options.guards === true && reply.text === previousReply;
    previousReply = reply.text;
    if (repeated) {
      result.blockedRepeat++;
      outputs.push(REPEATED);
      ledger.push("repeated reply was not run");
    } else try {
      commands = constrained ? toCommands(ws, reply.text) : parseReply(arm, ws, reply.text);
      if (!constrained && leadingReads(reply.text).ignored) outputs.push("note: only the reading commands ran. Send edits after you have seen the results.");
      if (!commands.length) outputs.push("error: your reply had no commands");
      for (const command of commands) {
        if (command.type === "read") {
          const view = () => fileText(command.path, command.from ?? 1, command.to);
          outputs.push(view()); seen.add(command.path); remember(`read:${command.path}:${command.from ?? ""}`, view); ledger.push(`read ${command.path}`);
        } else if (command.type === "grep") {
          const hits = ws.sourceFiles().flatMap((f) => ws.read(f).split("\n").flatMap((l, i) => (l.includes(command.query) ? [`${f}:${i + 1}: ${l.trim().slice(0, 150)}`] : []))).slice(0, 40).join("\n") || "no matches";
          outputs.push(hits); ledger.push(`grep ${JSON.stringify(command.query)} -> ${short(hits, 300)}`);
        } else if (command.type === "show") {
          const view = () => showMap(ws, command.target, arm.usesActions);
          outputs.push(view()); remember(`show:${command.target}`, view);
        } else if (command.type === "run") {
          const r = options.runTests ? await options.runTests() : { ok: false, output: "no tests are available" };
          outputs.push(`test ${r.ok ? "passed" : "failed"}\n${r.output}`); ledger.push(`run test -> ${r.ok ? "passed" : `failed: ${short(r.output, 300)}`}`);
        } else done = (await runProgram(command.program, outputs)) || done;
      }
    } catch (error) {
      result.rejected++;
      const message = `error: ${error instanceof Error ? error.message.slice(0, 200) : "invalid reply"}`;
      outputs.push(message);
      ledger.push(`rejected reply: ${message}`);
    }
    observation = short(outputs.join("\n\n"));
    result.log.push({ reply: reply.text, observation });
    transcript.push({ role: "assistant", content: reply.text }, { role: "user", content: observation || "ok" });
    if (done) { result.finished = true; break; }
  }
  result.wallMs = performance.now() - started;
  return result;

  async function runProgram(program: Program, out: string[]): Promise<boolean> {
    if (program.actions.every((a) => a.verb === "find" || a.verb === "open" || a.verb === "run")) {
      const outputs: string[] = [];
      for (const a of program.actions) {
        if (a.verb === "find") { const hits = findCode(ws, a.query); outputs.push(hits); ledger.push(`find ${JSON.stringify(a.query)} -> ${short(hits, 400)}`); }
        else if (a.verb === "open") for (const id of a.targets) { const view = () => openView(ws, id, a.depth ?? 2); outputs.push(view()); const file = fileOf(ws, id); if (file !== undefined) seen.add(file); remember(`open:${id}`, view); ledger.push(`opened ${id}`); }
        else if (a.verb === "run") { const r = options.runTests && a.name === "test" ? await options.runTests() : { ok: false, output: "only: run test" }; outputs.push(`test ${r.ok ? "passed" : "failed"}\n${r.output}`); ledger.push(`run test -> ${r.ok ? "passed" : "failed"}`); }
      }
      out.push(outputs.join("\n\n"));
      return false;
    }
    const blocked = options.guards ? unseenTarget(ws, program, seen) : undefined;
    if (blocked) {
      result.blockedUnseen++;
      ledger.push(`edit not run: ${blocked.file} had not been shown`);
      out.push(`error unseen: ${blocked.file} had not been shown to you, so nothing was changed. ${show(arm.usesActions ? blocked.handle : ws.fileHandle(blocked.file), blocked.file)}`);
      return false;
    }
    const r = await ws.execute(program);
    if (r.status === "rolledBack") {
      result.rolledBack++;
      const message = [...r.errors.map((e) => `error ${e.code}${e.handle ? ` ${e.handle}` : ""} (action ${e.actionIndex + 1}): ${e.message}`), "Nothing was changed."].join("\n");
      ledger.push(`edit rolled back: ${short(message, 400)}`);
      out.push(message);
      const missed = options.guards ? r.errors.find((e) => (e.code === "noMatch" || e.code === "ambiguousMatch") && e.handle) : undefined;
      const missedFile = missed ? fileOf(ws, missed.handle!) : undefined;
      if (missed && missedFile !== undefined) out.push(show(missed.handle!, missedFile));
      return false;
    }
    const summary = `applied: ${r.changedFiles.join(", ") || "no file changes"}${r.output ? `\n${r.output}` : ""}`;
    // The model wrote these, so a file it created counts as shown.
    for (const file of r.changedFiles) seen.add(file);
    if (r.changedFiles.length) ledger.push(`edit applied to ${r.changedFiles.join(", ")}: ${program.actions.map((a) => a.verb).join(", ")}`);
    out.push(summary);
    return program.actions.some((a) => a.verb === "done");
  }
}
