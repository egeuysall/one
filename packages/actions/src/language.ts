/** Parser and printer for the action language (grammar: plan section 7). Every model output must parse. */
import { Program, type Action } from "@repo/schema";

export class ParseError extends Error {
  constructor(message: string, readonly line: number, readonly actionIndex: number) {
    super(`line ${line}: ${message}`.slice(0, 200));
    this.name = "ParseError";
  }
}
type Block = { tag: string };
type Token = { t: "word"; v: string } | { t: "string"; v: string } | { t: "block"; v: Block } | { t: "expr"; v: string };

function tokenize(line: string, fail: (m: string) => never): Token[] {
  const out: Token[] = [];
  let rest = line.trim();
  while (rest) {
    let m: RegExpExecArray | null;
    if ((m = /^"(?:[^"\\]|\\.)*"/.exec(rest))) {
      try { out.push({ t: "string", v: JSON.parse(m[0]) as string }); } catch { fail("bad string"); }
    } else if ((m = /^<<(\S+)$/.exec(rest))) out.push({ t: "block", v: { tag: m[1]! } });
    else if (rest.startsWith("{")) { if (!rest.endsWith("}")) fail("expression must end the line with }"); out.push({ t: "expr", v: rest.slice(1, -1) }); m = [rest] as unknown as RegExpExecArray; }
    else if ((m = /^[^\s"]+/.exec(rest))) out.push({ t: "word", v: m[0] });
    else fail("unterminated string");
    rest = rest.slice(m![0].length).trimStart();
  }
  return out;
}

export function parseProgram(source: string): Program {
  const lines = source.split("\n");
  let at = 0;
  const actions: unknown[] = [];
  let wip = false;
  const fail = (message: string): never => { throw new ParseError(message, at, actions.length); };
  const readBlock = (tag: string): string => {
    const end = lines.indexOf(tag, at);
    if (end < 0) fail(`block is not closed with ${tag}`);
    const body = lines.slice(at, end).join("\n");
    at = end + 1;
    return body;
  };
  while (at < lines.length) {
    const line = lines[at++]!;
    if (!line.trim()) continue;
    if (line.trim() === "wip" && actions.length === 0 && !wip) { wip = true; continue; }
    const tokens = tokenize(line, fail);
    let i = 0;
    const peek = () => tokens[i];
    const word = (): string => { const t = tokens[i++]; return t?.t === "word" ? t.v : fail("expected a word"); };
    const string = (): string => { const t = tokens[i++]; return t?.t === "string" ? t.v : fail("expected a quoted string"); };
    const eat = (w: string) => { const t = peek(); if (t?.t === "word" && t.v === w) { i++; return true; } return false; };
    const expect = (w: string) => { if (!eat(w)) fail(`expected ${w}`); };
    const block = (): string => { const t = tokens[i++]; return t?.t === "block" ? readBlock(t.v.tag) : fail("expected <<TAG"); };
    const handles = () => { const out: string[] = []; while (peek()?.t === "word" && (peek() as { v: string }).v.startsWith("@")) out.push(word()); return out; };
    const position = () => { const p = word(); return ["before", "after", "start", "end"].includes(p) ? p : fail("expected before, after, start or end"); };
    const verb = word();
    let action: unknown;
    switch (verb) {
      case "find": { const query = string(); const within = eat("in") ? word() : undefined; const kind = eat("kind") ? word() : undefined; action = { verb, query, ...(within ? { within } : {}), ...(kind ? { kind } : {}) }; break; }
      case "open": { const targets = handles(); const depth = eat("depth") ? Number(word()) : undefined; action = { verb, targets, ...(depth === undefined ? {} : { depth }) }; break; }
      case "replace": { const target = word(); const splice = eat("splice"); action = { verb, target, splice, code: block() }; break; }
      case "put": { const target = word(); const where = word(); if (where !== "before" && where !== "after") fail("expected before or after"); const anchor = string(); action = { verb, target, position: where, anchor, code: peek()?.t === "string" ? string() : block() }; break; }
      case "cut": { const target = word(); const from = string(), to = string(); action = { verb, target, from, to, code: !peek() ? "" : peek()!.t === "string" ? string() : block() }; break; }
      case "sub": { const target = word(); const all = eat("all"); if (peek()?.t === "string") { action = { verb, target, all, old: string(), new: string() }; break; } const old = block(); const next = lines[at++] ?? ""; const w = /^with <<(\S+)$/.exec(next.trim()) ?? fail("expected: with <<TAG"); action = { verb, target, all, old, new: readBlock(w[1]!) }; break; }
      case "insert": {
        const pos = position(), anchor = word();
        const splice = eat("splice");
        let body: unknown;
        if (eat("copy")) body = { type: "copy", from: word() };
        else if (peek()?.t === "string") body = { type: "string", value: string() };
        else body = { type: "code", splice, code: block() };
        action = { verb, position: pos, anchor, body };
        break;
      }
      case "delete": action = { verb, targets: handles() }; break;
      case "move": { const target = word(); if (eat("to")) action = { verb, target, destination: { type: "path", path: string() } }; else { const pos = position(); action = { verb, target, destination: { type: "handle", position: pos, anchor: word() } }; } break; }
      case "rename": action = { verb, target: word(), name: word() }; break;
      case "set": {
        const [target, ...attr] = word().split(".");
        const t = tokens[i++];
        const value = t?.t === "string" ? { type: "string", value: t.v } : t?.t === "expr" ? { type: "expression", value: t.v } : t?.t === "word" && t.v === "true" ? { type: "true" } : fail("expected a string, {expression} or true");
        action = { verb, target, ...(attr.length ? { attribute: attr.join(".") } : {}), value };
        break;
      }
      case "use": { const symbol = word(); expect("in"); action = { verb, symbol, file: word() }; break; }
      case "create": { const path = string(); action = { verb, path, code: block() }; break; }
      case "run": { const name = word(); const args: string[] = []; while (peek()) args.push(string()); action = { verb, name, args }; break; }
      case "check": action = { verb, targets: handles() }; break;
      case "say": action = { verb, message: string() }; break;
      case "done": action = { verb, ...(peek() ? { message: string() } : {}) }; break;
      default: fail("unknown verb");
    }
    if (i < tokens.length) fail("unexpected text after action");
    actions.push(action);
  }
  const parsed = Program.safeParse({ wip, actions });
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new ParseError(`invalid ${issue.path.slice(2).join(".") || "program"}: ${issue.message}`, 0, Number(issue.path[1] ?? 0));
  }
  return parsed.data;
}

/** The tag is fixed by the runtime: the shortest run of `~` that is not a line of the code. */
export function block(code: string): string {
  const used = new Set(code.split("\n"));
  let tag = "~";
  while (used.has(tag)) tag += "~";
  return `<<${tag}\n${code}\n${tag}`;
}
const q = JSON.stringify;
/** Text that reads the same inside quotes: one line, nothing to escape. */
const plain = (s: string) => !/["\\\u0000-\u001f\u2028\u2029]/.test(s) && s.isWellFormed();

/** `blockSub` always prints `sub` in block form, which is how the recorded Gate B run counted it. */
export function printAction(a: Action, options: { blockSub?: boolean } = {}): string {
  switch (a.verb) {
    case "find": return `find ${q(a.query)}${a.within ? ` in ${a.within}` : ""}${a.kind ? ` kind ${a.kind}` : ""}`;
    case "open": return `open ${a.targets.join(" ")}${a.depth === undefined ? "" : ` depth ${a.depth}`}`;
    case "replace": return `replace ${a.target}${a.splice ? " splice" : ""} ${block(a.code)}`;
    case "sub": return !options.blockSub && plain(a.old) && plain(a.new) ? `sub ${a.target}${a.all ? " all" : ""} ${q(a.old)} ${q(a.new)}` : `sub ${a.target}${a.all ? " all" : ""} ${block(a.old)}\nwith ${block(a.new)}`;
    case "put": return `put ${a.target} ${a.position} ${q(a.anchor)} ${plain(a.code) ? q(a.code) : block(a.code)}`;
    case "cut": return `cut ${a.target} ${q(a.from)} ${q(a.to)}${a.code === "" ? "" : ` ${plain(a.code) ? q(a.code) : block(a.code)}`}`;
    case "insert": return `insert ${a.position} ${a.anchor} ${a.body.type === "copy" ? `copy ${a.body.from}` : a.body.type === "string" ? q(a.body.value) : `${a.body.splice ? "splice " : ""}${block(a.body.code)}`}`;
    case "delete": return `delete ${a.targets.join(" ")}`;
    case "move": return a.destination.type === "path" ? `move ${a.target} to ${q(a.destination.path)}` : `move ${a.target} ${a.destination.position} ${a.destination.anchor}`;
    case "rename": return `rename ${a.target} ${a.name}`;
    case "set": return `set ${a.target}${a.attribute ? `.${a.attribute}` : ""} ${a.value.type === "string" ? q(a.value.value) : a.value.type === "true" ? "true" : `{${a.value.value}}`}`;
    case "use": return `use ${a.symbol} in ${a.file}`;
    case "create": return `create ${q(a.path)} ${block(a.code)}`;
    case "run": return `run ${a.name}${a.args.map((x) => ` ${q(x)}`).join("")}`;
    case "check": return ["check", ...a.targets].join(" ");
    case "say": return `say ${q(a.message)}`;
    case "done": return a.message === undefined ? "done" : `done ${q(a.message)}`;
  }
}
export const printProgram = (p: Program) => [...(p.wip ? ["wip"] : []), ...p.actions.map((a) => printAction(a))].join("\n") + "\n";
