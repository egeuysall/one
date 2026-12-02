// Skills: folders with a SKILL.md (a name, a one-line description, and instructions). `use /name` in a request hands the
// instructions to the director, the local model that plans. Our own model never reads them: it only writes code.
// Only folders under the user's own home are read. A project's files are untrusted and never become instructions.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { dataDir, env } from "../packages/config/src/index.ts";

export type Skill = { name: string; description: string; body: string; from: string };

const NAME = /^[a-z0-9][a-z0-9_:-]{0,48}$/i;
const MAX_BODY = 6_000;

/**
 * Where skills are looked for, first wins: `ONE_SKILLS_DIR`, `~/.one/skills`, `~/.skills`, then the folders other agents
 * on this machine keep theirs in (`~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`). Only folders under the
 * user's own home: a project's files are untrusted.
 */
export function skillDirs(home = homedir(), source: Record<string, string | undefined> = process.env): string[] {
  return [env("SKILLS_DIR", source), join(dataDir(home), "skills"), join(home, ".skills"), join(home, ".claude/skills"), join(home, ".agents/skills"), join(home, ".codex/skills")].filter((d): d is string => !!d);
}

/** At most about 90 characters, cut at a word with an ellipsis, so a menu row never ends in the middle of a word. */
export function shorten(text: string, limit = 90): string {
  const clean = text.trim();
  if (clean.length <= limit) return clean;
  const cut = clean.slice(0, limit - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), limit / 2))}…`;
}

/** Reads a SKILL.md. The name comes from its front matter, else from the folder. `null` if it has no usable body. */
export function parseSkill(text: string, folder: string, from = ""): Skill | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  const head = m?.[1] ?? "";
  const body = (m ? m[2]! : text).trim();
  /** A front matter value: on the same line, folded onto indented lines below it, or a `|` / `>` block. */
  const field = (key: string) => {
    const rows = head.split(/\r?\n/);
    const at = rows.findIndex((r) => new RegExp(`^${key}:`, "i").test(r));
    if (at < 0) return "";
    let first = rows[at]!.replace(/^[^:]*:\s*/, "").trim();
    const block = /^[|>][+-]?$/.test(first);
    if (block) first = "";
    const parts = first ? [first] : [];
    for (const row of rows.slice(at + 1)) {
      if (/^\s+\S/.test(row) || (block && !row.trim())) parts.push(row.trim());
      else break;
    }
    return parts.filter(Boolean).join(" ").replace(/^["']|["']$/g, "").trim();
  };
  const name = field("name") || folder;
  if (!NAME.test(name) || !body) return null;
  const description = shorten((field("description") || body.split("\n").find((l) => l.trim() && !l.startsWith("#")) || "").replace(/\s+/g, " "));
  return { name, description, body: body.slice(0, MAX_BODY), from };
}

export function discoverSkills(dirs: string[] = skillDirs()): Skill[] {
  const found = new Map<string, Skill>();
  for (const dir of dirs) {
    let folders: string[];
    try { folders = readdirSync(dir).sort(); } catch { continue; }
    for (const folder of folders) {
      const file = join(dir, folder, "SKILL.md");
      try {
        if (!existsSync(file) || statSync(file).size > 200_000) continue;
        const skill = parseSkill(readFileSync(file, "utf8"), folder, dir);
        if (skill && !found.has(skill.name.toLowerCase())) found.set(skill.name.toLowerCase(), skill);
      } catch { /* unreadable: skip */ }
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The `/name` tokens in a request that are skills, and the request without them. */
export function skillsIn(text: string, skills: Skill[]): { used: Skill[]; rest: string } {
  const used: Skill[] = [];
  const rest = text.replace(/(^|\s)\/([A-Za-z0-9][\w:-]*)(?=\s|$|[.,;!?])/g, (all, space: string, name: string) => {
    const skill = skills.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (!skill) return all;
    if (!used.includes(skill)) used.push(skill);
    return space;
  });
  return { used, rest: rest.replace(/\s+/g, " ").trim() };
}

/** What the director is told for a request that uses these skills. Capped, so it fits the director's window. */
export function skillBrief(skills: Skill[], limit = 7_000): string {
  if (!skills.length) return "";
  let left = limit;
  const parts: string[] = [];
  for (const s of skills) {
    const text = `The user asked you to use the skill "${s.name}". Follow it when you plan the functions:\n${s.body.slice(0, Math.max(0, left))}`;
    left -= text.length;
    parts.push(text);
    if (left <= 0) break;
  }
  return parts.join("\n\n");
}
