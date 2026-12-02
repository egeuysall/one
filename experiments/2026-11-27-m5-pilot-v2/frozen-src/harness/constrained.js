/**
 * Constrained replies: the model fills a JSON schema, so a reply can never be malformed. The schema is rebuilt every
 * step and lists only targets that exist right now: file paths for text arms, issued handles for action arms. Both
 * kinds of arm get the same kind of restriction. Replies become the same Command values the text protocol produces.
 */
import { Program } from "@repo/schema";
const str = { type: "string" };
const oneOf = (values) => ({ type: "string", enum: values });
const command = (name, fields = {}) => ({ type: "object", additionalProperties: false, required: ["do", ...Object.keys(fields)], properties: { do: { const: name }, ...fields } });
const MAX_COMMANDS = 6;
const MAX_HANDLES = 300;
const list = (items) => ({ type: "array", minItems: 1, maxItems: MAX_COMMANDS, items: { anyOf: items } });
/** Handles that resolve right now. */
export function liveHandles(ws, issued) {
    return [...issued].filter((id) => { try {
        ws.tracker.resolve(id);
        return true;
    }
    catch {
        return false;
    } }).slice(-MAX_HANDLES);
}
export function replySchema(arm, files, handles) {
    const reading = [command("run_test")];
    const editing = [command("done", { summary: str }), command("wip")];
    if (arm.usesMap)
        reading.push(command("show", { path: oneOf(files) }));
    if (arm.usesActions) {
        reading.push(command("find", { query: str }));
        editing.push(command("create", { path: str, content: str }));
        if (handles.length) {
            const target = oneOf(handles);
            reading.push(command("open", { target }));
            editing.push(command("sub", { target, old: str, new: str }), command("replace", { target, code: str }), command("insert", { position: oneOf(["before", "after", "start", "end"]), target, code: str }), command("set", { target, value: str }), command("delete", { target }), command("rename", { target, name: str }));
        }
    }
    else {
        reading.push(command("read", { path: oneOf(files) }), command("grep", { query: str }));
        editing.push(command("edit", { path: oneOf(files), old: str, new: str }), command("write", { path: str, content: str }));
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
export function constrainedPrompt(arm) {
    const kind = arm.usesActions ? "actions" : "text";
    return `You are a coding agent working in a TypeScript repository. Reply with JSON: {"commands":[...]}.
One reply either reads or edits, never both. Read first, look at the result, then edit.
Reading commands:
${READ_HELP[kind]}  {"do":"run_test"}${arm.usesMap ? `  {"do":"show","path":P}` : ""}
Editing commands:
${EDIT_HELP[kind]}
All edits in one reply are applied together and type checked. If they add a type error, none are applied.
Put changes that depend on each other in the same reply, or add {"do":"wip"} to keep a step with type errors.
When the task is complete, end with {"do":"done","summary":S}. Tests you cannot see will grade the final files.`;
}
export function toCommands(ws, reply) {
    const parsed = JSON.parse(reply);
    const commands = [];
    const actions = [];
    const existing = new Set(ws.sourceFiles());
    let wip = false;
    for (const c of parsed.commands) {
        switch (c.do) {
            case "read":
                commands.push({ type: "read", path: c.path });
                break;
            case "grep":
                commands.push({ type: "grep", query: c.query });
                break;
            case "show":
                commands.push({ type: "show", target: c.path });
                break;
            case "run_test":
                commands.push({ type: "run" });
                break;
            case "find":
                actions.push({ verb: "find", query: c.query });
                break;
            case "open":
                actions.push({ verb: "open", targets: [c.target] });
                break;
            case "edit":
                actions.push({ verb: "sub", target: ws.fileHandle(c.path), all: false, old: c.old, new: c.new });
                break;
            case "write":
                actions.push(existing.has(c.path) ? { verb: "replace", target: ws.fileHandle(c.path), splice: false, code: c.content } : { verb: "create", path: c.path, code: c.content });
                break;
            case "create":
                actions.push({ verb: "create", path: c.path, code: c.content });
                break;
            case "sub":
                actions.push({ verb: "sub", target: c.target, all: false, old: c.old, new: c.new });
                break;
            case "replace":
                actions.push({ verb: "replace", target: c.target, splice: false, code: c.code });
                break;
            case "insert":
                actions.push({ verb: "insert", position: c.position, anchor: c.target, body: { type: "code", splice: false, code: c.code } });
                break;
            case "set":
                actions.push({ verb: "set", target: c.target, value: { type: "string", value: c.value } });
                break;
            case "delete":
                actions.push({ verb: "delete", targets: [c.target] });
                break;
            case "rename":
                actions.push({ verb: "rename", target: c.target, name: c.name });
                break;
            case "done":
                actions.push({ verb: "done", message: c.summary });
                break;
            case "wip":
                wip = true;
                break;
            default: throw new Error("unknown command");
        }
    }
    if (actions.length)
        commands.push({ type: "program", program: Program.parse({ wip, actions }) });
    return commands;
}
