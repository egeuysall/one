// What the menu above the input offers: commands, skills and MCP servers after a slash, files and folders after an @.
// Pure functions, so what is offered can be tested without a terminal.
import { rank, type Mention } from "../../../../training/mentions.ts";
import type { Skill } from "../../../../training/skills.ts";

export type MenuItem = {
  /** What picking it does: run a command, insert text, or flip a server. */
  action: { kind: "command"; command: string } | { kind: "insert"; text: string } | { kind: "mcp"; server: string };
  label: string;
  what: string;
  tag?: "skill" | "mcp" | "file" | "folder";
};

export const COMMAND_LIST: [string, string][] = [
  ["/model", "pick mini, small or pro"],
  ["/effort", "how hard it searches: low, medium, high, ultra"],
  ["/permissions", "bypass, ask or plan"],
  ["/theme", "pick the colours"],
  ["/mcp", "connect tool servers"],
  ["/skills", "list the skills it can use"],
  ["/note", "remember something about this project"],
  ["/memory", "notes and past requests"],
  ["/forget", "delete notes"],
  ["/clear", "forget past requests"],
  ["/help", "everything it understands"],
  ["/quit", "leave"],
];

const MAX = 40;

/**
 * After a slash. Commands and servers only when the slash starts the line. Skills anywhere, so `use /humanizer` works.
 * `typed` includes the slash.
 */
export function slashItems(typed: string, atStart: boolean, skills: Skill[], servers: { name: string; connected: boolean; tools: number }[]): MenuItem[] {
  const q = typed.toLowerCase();
  const items: MenuItem[] = [];
  if (atStart) {
    for (const [name, what] of COMMAND_LIST) if (name.startsWith(q)) items.push({ action: { kind: "command", command: name }, label: name, what });
    for (const s of servers) {
      const label = `/mcp ${s.name}`;
      if (label.startsWith(q)) items.push({ action: { kind: "mcp", server: s.name }, label, what: s.connected ? `disconnect (${s.tools} tool${s.tools === 1 ? "" : "s"})` : "connect", tag: "mcp" });
    }
  }
  for (const s of skills) {
    const label = `/${s.name}`;
    if (label.toLowerCase().startsWith(q)) items.push({ action: { kind: "insert", text: `${label} ` }, label, what: s.description, tag: "skill" });
  }
  return items.slice(0, MAX);
}

/** After an @: the files and folders that match what has been typed. */
export function mentionItems(all: Mention[], query: string): MenuItem[] {
  return rank(all, query, 20).map((m) => ({ action: { kind: "insert", text: `@${m.path}${m.kind === "dir" ? "/" : ""} ` }, label: `${m.path}${m.kind === "dir" ? "/" : ""}`, what: m.kind === "dir" ? "folder" : "file", tag: m.kind === "dir" ? "folder" : "file" }));
}

/** The slash token being typed at the end of the text: where it starts, what follows the slash, and whether it starts the line. */
export function trailingSlash(value: string): { start: number; typed: string; atStart: boolean } | null {
  // `/mcp d` keeps narrowing the list of servers, so a command followed by one word counts as one typed thing.
  if (/^\/\S+\s+\S*$/.test(value)) return { start: 0, typed: value, atStart: true };
  const m = /(^|\s)\/([^\s]*)$/.exec(value);
  if (!m) return null;
  const start = m.index + m[1]!.length;
  return { start, typed: `/${m[2]}`, atStart: start === 0 };
}
