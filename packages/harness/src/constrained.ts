/**
 * Constrained replies: the model fills a JSON schema, so a reply can never be malformed. The schema is rebuilt every
 * step and lists only targets that exist right now: file paths for text arms, issued handles for action arms. Both
 * kinds of arm get the same kind of restriction. Replies become the same Command values the text protocol produces.
 */
import { Program } from "@repo/schema";
import type { Workspace } from "@repo/actions";
import type { Arm, Command } from "./arms.ts";

type Json = Record<string, unknown>;
const str: Json = { type: "string" };
const oneOf = (values: string[]): Json => ({ type: "string", enum: values });
const command = (name: string, fields: Record<string, Json> = {}): Json => ({ type: "object", additionalProperties: false, required: ["do", ...Object.keys(fields)], properties: { do: { const: name }, ...fields } });
const MAX_COMMANDS = 6;
const MAX_HANDLES = 300;
const list = (items: Json[]): Json => ({ type: "array", minItems: 1, maxItems: MAX_COMMANDS, items: { anyOf: items } });

/** Handles that resolve right now. */
export function liveHandles(ws: Workspace, issued: Iterable<string>): string[] {
  return [...issued].filter((id) => { try { ws.tracker.resolve(id); return true; } catch { return false; } }).slice(-MAX_HANDLES);
}

/** `rangeEdits` gives text arms an anchored insert and a range replace. It is off in every recorded pilot. */
export function replySchema(arm: Arm, files: string[], handles: string[], rangeEdits = false): Json {
  const reading: Json[] = [command("run_test")];
  const editing: Json[] = [command("done", { summary: str }), command("wip")];
  // An empty enum is not a valid schema, so commands that name an existing file drop out when no file is left.
  const hasFiles = files.length > 0;
  if (arm.usesMap && hasFiles) reading.push(command("show", { path: oneOf(files) }));
  if (arm.usesActions) {
    reading.push(command("find", { query: str }));
    editing.push(command("create", { path: str, content: str }));
    if (handles.length) {
      const target = oneOf(handles);
      reading.push(command("open", { target }));
      editing.push(
        command("sub", { target, old: str, new: str }),
        command("replace", { target, code: str }),
        command("insert", { position: oneOf(["before", "after", "start", "end"]), target, code: str }),
        command("set", { target, value: str }),
        command("delete", { target }),
        command("rename", { target, name: str }),
      );
    }
  } else {
    if (hasFiles) reading.push(command("read", { path: oneOf(files) }));
    reading.push(command("grep", { query: str }));
    if (hasFiles) editing.push(command("edit", { path: oneOf(files), old: str, new: str }));
    editing.push(command("write", { path: str, content: str }));
    if (rangeEdits && hasFiles) editing.push(
      command("insert_at", { path: oneOf(files), position: oneOf(["before", "after"]), anchor: str, code: str }),
      command("replace_range", { path: oneOf(files), from: str, to: str, code: str }),
    );
  }
  // A reply either reads or edits. The structure enforces for every arm what the text protocol only asked for.
  return { type: "object", additionalProperties: false, required: ["commands"], properties: { commands: { anyOf: [list(reading), list(editing)] } } };
}

const READ_HELP = { text: `{"do":"read","path":P}  {"do":"grep","query":Q}`, actions: `{"do":"find","query":Q}  {"do":"open","target":"@3"}` };
const EDIT_HELP = {
  text: `{"do":"edit","path":P,"old":exact unique text,"new":replacement}
{"do":"write","path":P,"content":whole file}`,
  actions: `Targets are handles such as "@3". Get them from the map, find or open.
{"do":"sub","target":H,"old":exact text inside H,"new":replacement}
{"do":"replace","target":H,"code":new code for all of H}
{"do":"insert","position":"before"|"after"|"start"|"end","target":H,"code":code}
{"do":"set","target":H,"value":new class or string}
{"do":"delete","target":H}
{"do":"rename","target":symbol handle,"name":new name}   renames everywhere
{"do":"create","path":P,"content":file content}`,
};

const RANGE_HELP = `
{"do":"insert_at","path":P,"position":"before"|"after","anchor":exact unique text,"code":code}
{"do":"replace_range","path":P,"from":unique start text,"to":end text,"code":replaces everything from the start of "from" to the end of "to"}`;

export function constrainedPrompt(arm: Arm, rangeEdits = false): string {
  const kind = arm.usesActions ? "actions" : "text";
  return `You are a coding agent working in a TypeScript repository. Reply with JSON: {"commands":[...]}.
One reply either reads or edits, never both. Read first, look at the result, then edit.
Reading commands:
${READ_HELP[kind]}  {"do":"run_test"}${arm.usesMap ? `  {"do":"show","path":P}` : ""}
Editing commands:
${EDIT_HELP[kind]}${rangeEdits && !arm.usesActions ? RANGE_HELP : ""}
All edits in one reply are applied together and type checked. If they add a type error, none are applied.
Put changes that depend on each other in the same reply, or add {"do":"wip"} to keep a step with type errors.
When the task is complete, end with {"do":"done","summary":S}. Tests you cannot see will grade the final files.`;
}

export function toCommands(ws: Workspace, reply: string): Command[] {
  const parsed = JSON.parse(reply) as { commands: Record<string, string>[] };
  const commands: Command[] = [];
  const actions: unknown[] = [];
  const existing = new Set(ws.sourceFiles());
  let wip = false;
  for (const c of parsed.commands) {
    switch (c.do) {
      case "read": commands.push({ type: "read", path: c.path! }); break;
      case "grep": commands.push({ type: "grep", query: c.query! }); break;
      case "show": commands.push({ type: "show", target: c.path! }); break;
      case "run_test": commands.push({ type: "run" }); break;
      case "find": actions.push({ verb: "find", query: c.query }); break;
      case "open": actions.push({ verb: "open", targets: [c.target] }); break;
      case "edit": actions.push({ verb: "sub", target: ws.fileHandle(c.path!), all: false, old: c.old, new: c.new }); break;
      case "insert_at": actions.push({ verb: "put", target: ws.fileHandle(c.path!), position: c.position, anchor: c.anchor, code: c.code }); break;
      case "replace_range": actions.push({ verb: "cut", target: ws.fileHandle(c.path!), from: c.from, to: c.to, code: c.code }); break;
      case "write": actions.push(existing.has(c.path!) ? { verb: "replace", target: ws.fileHandle(c.path!), splice: false, code: c.content } : { verb: "create", path: c.path, code: c.content }); break;
      case "create": actions.push({ verb: "create", path: c.path, code: c.content }); break;
      case "sub": actions.push({ verb: "sub", target: c.target, all: false, old: c.old, new: c.new }); break;
      case "replace": actions.push({ verb: "replace", target: c.target, splice: false, code: c.code }); break;
      case "insert": actions.push({ verb: "insert", position: c.position, anchor: c.target, body: { type: "code", splice: false, code: c.code } }); break;
      case "set": actions.push({ verb: "set", target: c.target, value: { type: "string", value: c.value } }); break;
      case "delete": actions.push({ verb: "delete", targets: [c.target] }); break;
      case "rename": actions.push({ verb: "rename", target: c.target, name: c.name }); break;
      case "done": actions.push({ verb: "done", message: c.summary }); break;
      case "wip": wip = true; break;
      default: throw new Error("unknown command");
    }
  }
  if (actions.length) commands.push({ type: "program", program: Program.parse({ wip, actions }) });
  return commands;
}
