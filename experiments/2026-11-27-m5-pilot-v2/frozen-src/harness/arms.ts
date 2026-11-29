/**
 * The arms differ only in how the repository is shown and how edits are written. Execution, type checking,
 * rollback rules, `run`, `done` and budgets are shared: text edits are translated into actions on file handles.
 */
import { block, parseProgram, ParseError, type Workspace } from "@repo/actions";
import { buildMap, fileView, overview, packageView, toRepoMap } from "@repo/map";
import type { Program } from "@repo/schema";

export type ArmName = "text" | "full" | "map-only" | "actions-only";
export type Arm = { name: ArmName; usesMap: boolean; usesActions: boolean };
export const ARMS: Record<ArmName, Arm> = {
  text: { name: "text", usesMap: false, usesActions: false },
  full: { name: "full", usesMap: true, usesActions: true },
  "map-only": { name: "map-only", usesMap: true, usesActions: false },
  "actions-only": { name: "actions-only", usesMap: false, usesActions: true },
};

const COMMON = `You are a coding agent working in a TypeScript repository. Reply ONLY with commands, no prose and no markdown fences.
A block is written as <<~ on the command line, then raw lines, then a line with only ~
Finish with: done "short summary". Tests you cannot see will grade the final files.
run test                     runs the visible tests, if any`;

const TEXT_TOOLS = `Commands:
read "path"                  show a file
read "path" 10 40            show lines 10 to 40
grep "text"                  search all source files
edit "path" <<~              replace an exact, unique piece of text
old text
~
with <<~
new text
~
write "path" <<~             create or overwrite a whole file
content
~
Work one step at a time: first read, look at the result, then edit in your next reply.
Example reply that changes one line (the "with <<~" line and second block are required):
edit "src/a.ts" <<~
  return 1;
~
with <<~
  return 2;
~
done "fixed"`;

const ACTION_TOOLS = `Commands use handles like @12 that point at code. Get handles with find or open.
find "name or text"          list matching code with handles
open @3 depth 2              show code with handles of the parts inside it
sub @3 <<~                   replace exact text inside @3
old text
~
with <<~
new text
~
replace @3 <<~               replace the whole of @3
new code
~
insert after @3 <<~          also: before, start, end
new code
~
set @9 "px-6"                change a class item or string
set @4.disabled {pending}    set a JSX attribute
delete @9 @10
rename @5 newName            rename a symbol everywhere
create "path" <<~
content
~
Work one step at a time: first find or open, look at the result, then edit in your next reply.
Example reply that changes one line, where @7 came from an earlier find (the "with <<~" line and second block are required):
sub @7 <<~
  return 1;
~
with <<~
  return 2;
~
done "fixed"`;

const MAP_TOOLS = `show "path or package"       signatures of one file, or the files of one package`;

export const systemPrompt = (arm: Arm) => [COMMON, arm.usesActions ? ACTION_TOOLS : TEXT_TOOLS, arm.usesMap ? MAP_TOOLS : ""].filter(Boolean).join("\n\n");

export function opening(arm: Arm, ws: Workspace, instruction: string): string {
  const files = ws.sourceFiles();
  if (!arm.usesMap) return `Task:\n${instruction}\n\nFiles:\n${files.join("\n")}\npackage.json`;
  const map = toRepoMap(buildMap(ws.root));
  // Small repos show every file's signatures; larger ones start from the package overview.
  const detail = files.length <= 25 ? files.map((f) => (arm.usesActions ? withHandles(ws, f, fileView(map, f)) : fileView(map, f))).join("\n") : overview(map);
  return `Task:\n${instruction}\n\nRepository map:\n${detail}`;
}

/** Puts the file handle on the file's own line and a symbol handle in front of each of its symbols. */
export function withHandles(ws: Workspace, file: string, view: string): string {
  const symbols = ws.items(file).filter((i) => i.kind === "symbol");
  return view.split("\n").map((line, n) => {
    if (n === 0) return `${ws.fileHandle(file)} file ${line}`;
    const m = /^  (?:export )?\w+ ([\w$.]+)/.exec(line);
    const item = m && symbols.find((s) => s.name === m[1]!.split(".").at(-1));
    return item ? `  ${ws.handle(file, item)}${line.slice(1)}` : line;
  }).join("\n");
}

export function showMap(ws: Workspace, target: string, handles = false): string {
  const map = toRepoMap(buildMap(ws.root));
  if (map.nodes.some((n) => n.kind === "file" && n.name === target)) return handles ? withHandles(ws, target, fileView(map, target)) : fileView(map, target);
  const pkg = map.nodes.find((n) => n.kind === "package" && (n.name === target || n.id === `pkg:${target}`));
  return pkg ? packageView(map, pkg.id) : `no file or package called ${target}`;
}

const MAX_VIEW_LINES = 220;
const clip = (s: string) => { const l = s.split("\n"); return l.length > MAX_VIEW_LINES ? `${l.slice(0, MAX_VIEW_LINES).join("\n")}\n... ${l.length - MAX_VIEW_LINES} more lines` : s; };
const first = (s: string) => s.split("\n")[0]!.slice(0, 90);

/** The code of a handle, followed by handles for the parts inside it. */
export function openView(ws: Workspace, id: string, depth: number): string {
  const { file, item, text } = ws.tracker.resolve(id);
  const items = ws.items(file);
  const self = items.indexOf(item);
  const level = (i: number) => { let d = 0; for (let p = i; p > self && p >= 0; p = items[p]!.parent) d++; return d; };
  const parts = items.map((x, i) => [x, i] as const)
    .filter(([x, i]) => i > self && x.start >= item.start && x.end <= item.end && (level(i) <= depth || x.kind === "item"))
    .filter(([x]) => x.syntax !== "ClassString")
    .slice(0, 80)
    .map(([x]) => `  ${ws.handle(file, x)} ${x.syntax}${x.name ? ` ${x.name}` : ""}: ${first(ws.read(file).slice(x.start, x.end))}`);
  return `${id} (${file})\n${clip(text)}\n${parts.length ? `parts:\n${parts.join("\n")}` : ""}`;
}

export function findCode(ws: Workspace, query: string): string {
  const hits: string[] = [];
  const needle = query.toLowerCase();
  for (const file of ws.sourceFiles()) {
    if (file.toLowerCase().includes(needle)) hits.push(`${ws.fileHandle(file)} file ${file}`);
    const text = ws.read(file);
    const items = ws.items(file);
    for (const item of items) if (item.kind === "symbol" && item.name?.toLowerCase().includes(needle)) hits.push(`${ws.handle(file, item)} ${item.syntax} ${item.name} in ${file}: ${first(text.slice(item.start, item.end))}`);
    for (let at = text.indexOf(query); at >= 0 && hits.length < 40; at = text.indexOf(query, at + query.length)) {
      const owner = items.filter((i) => i.start <= at && at + query.length <= i.end).sort((a, b) => a.end - a.start - (b.end - b.start))[0]!;
      hits.push(`${ws.handle(file, owner)} ${owner.syntax} in ${file}: ${first(text.slice(text.lastIndexOf("\n", at) + 1))}`);
    }
  }
  return [...new Set(hits)].slice(0, 25).join("\n") || "no matches";
}

export type Command =
  | { type: "read"; path: string; from?: number; to?: number }
  | { type: "grep"; query: string }
  | { type: "show"; target: string }
  | { type: "run" }
  | { type: "program"; program: Program };

const unquote = (s: string) => JSON.parse(s) as string;

/** Text-tool replies become the same Program type, using file handles. */
function parseText(ws: Workspace, reply: string): Command[] {
  const lines = reply.split("\n");
  const commands: Command[] = [];
  const edits: string[] = [];
  let at = 0;
  const readBlock = (header: string) => {
    const tag = /<<(\S+)\s*$/.exec(header)?.[1];
    if (!tag) throw new ParseError("expected <<~", at, 0);
    const end = lines.indexOf(tag, at);
    if (end < 0) throw new ParseError("block is not closed", at, 0);
    const body = lines.slice(at, end).join("\n");
    at = end + 1;
    return body;
  };
  const STRING = `("(?:[^"\\\\]|\\\\.)*")`;
  while (at < lines.length) {
    const line = lines[at++]!.trim();
    if (!line) continue;
    let m: RegExpExecArray | null;
    if ((m = new RegExp(`^read ${STRING}(?: (\\d+) (\\d+))?$`).exec(line))) commands.push({ type: "read", path: unquote(m[1]!), ...(m[2] ? { from: Number(m[2]), to: Number(m[3]) } : {}) });
    else if ((m = new RegExp(`^grep ${STRING}$`).exec(line))) commands.push({ type: "grep", query: unquote(m[1]!) });
    else if (/^run test$/.test(line)) commands.push({ type: "run" });
    else if ((m = new RegExp(`^edit ${STRING} <<\\S+$`).exec(line))) {
      const path = unquote(m[1]!);
      const old = readBlock(line);
      const header = lines[at++]?.trim() ?? "";
      if (!header.startsWith("with <<")) throw new ParseError("expected: with <<~", at, 0);
      edits.push(`sub ${ws.fileHandle(path)} ${block(old)}\nwith ${block(readBlock(header))}`);
    } else if ((m = new RegExp(`^write ${STRING} <<\\S+$`).exec(line))) {
      const path = unquote(m[1]!);
      const code = readBlock(line);
      edits.push(ws.sourceFiles().includes(path) ? `replace ${ws.fileHandle(path)} ${block(code)}` : `create ${JSON.stringify(path)} ${block(code)}`);
    } else if (/^(done|check|say)\b/.test(line) || line === "wip") edits.push(line);
    else throw new ParseError(`unknown command: ${line.slice(0, 60)}`, at, 0);
  }
  if (edits.length) commands.push({ type: "program", program: parseProgram(edits.join("\n")) });
  return commands;
}

/** Models like to wrap replies in a code fence; removing one outer fence is applied to every arm alike. */
export const unfence = (reply: string) => reply.trim().replace(/^```[\w-]*\n([\s\S]*?)\n?```$/, "$1");

const READING = /^(read |grep |show |find |open |run )/;
/**
 * Same rule for every arm: if a reply starts by reading, only its leading reading lines run, because anything after
 * them was written without seeing the result.
 */
export function leadingReads(reply: string): { source: string; ignored: boolean } {
  const lines = unfence(reply).split("\n").filter((l, i, all) => l.trim() !== "" || i < all.length - 1);
  const head = lines.findIndex((l) => l.trim() !== "");
  if (head < 0 || !READING.test(lines[head]!.trim())) return { source: unfence(reply), ignored: false };
  const stop = lines.findIndex((l) => l.trim() !== "" && !READING.test(l.trim()));
  return stop < 0 ? { source: lines.join("\n"), ignored: false } : { source: lines.slice(0, stop).join("\n"), ignored: true };
}

export function parseReply(arm: Arm, ws: Workspace, reply: string): Command[] {
  const source = leadingReads(reply).source;
  const shows: Command[] = [];
  let rest = source;
  if (arm.usesMap) rest = source.split("\n").filter((l) => { const m = /^show "([^"]+)"\s*$/.exec(l); if (m) shows.push({ type: "show", target: m[1]! }); return !m; }).join("\n");
  if (!rest.trim()) return shows;
  return [...shows, ...(arm.usesActions ? [{ type: "program" as const, program: parseProgram(rest) }] : parseText(ws, rest))];
}
