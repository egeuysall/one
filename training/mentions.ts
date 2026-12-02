// `@path` in a request points the agent at a file or folder. This lists what can be pointed at, ranks it for the
// picker, and reads the mentions back out of a request. Plain code, nothing here calls a model.
import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

export type Mention = { path: string; kind: "file" | "dir" };

const SKIP = new Set([".git", "node_modules", "dist", "build", "out", ".next", ".turbo", ".work", ".cache", "coverage", ".vercel", ".output"]);

/** Files and folders under `root`, folders first by depth. Symlinks are left out, so a mention can never point outside the project. */
export function listPaths(root: string, limit = 4000): Mention[] {
  const found: Mention[] = [];
  const queue: string[] = [""];
  while (queue.length && found.length < limit) {
    const rel = queue.shift()!;
    let entries: string[];
    try { entries = readdirSync(join(root, rel)).sort(); } catch { continue; }
    for (const name of entries) {
      if (found.length >= limit) break;
      if (SKIP.has(name) || name.startsWith(".env")) continue;
      const path = rel ? `${rel}/${name}` : name;
      let stat;
      try { stat = lstatSync(join(root, path)); } catch { continue; }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) { found.push({ path, kind: "dir" }); queue.push(path); }
      else if (stat.isFile()) found.push({ path, kind: "file" });
    }
  }
  return found;
}

/** Best matches first: a name that starts with the query, then one that contains it, then a path that contains it, then letters in order. */
export function rank(all: Mention[], query: string, limit = 8): Mention[] {
  const q = query.toLowerCase();
  if (!q) return all.slice(0, limit);
  const scored: { m: Mention; score: number }[] = [];
  for (const m of all) {
    // A folder is typed with its slash (`src/`), so it is matched with one.
    const path = `${m.path}${m.kind === "dir" ? "/" : ""}`.toLowerCase();
    const base = m.path.toLowerCase().slice(m.path.lastIndexOf("/") + 1);
    let score = -1;
    if (base.startsWith(q)) score = 4;
    else if (base.includes(q)) score = 3;
    else if (path.includes(q)) score = 2;
    else { let at = 0; for (const c of path) if (c === q[at]) at++; if (at === q.length) score = 1; }
    if (score > 0) scored.push({ m, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.m.path.length - b.m.path.length || a.m.path.localeCompare(b.m.path)).slice(0, limit).map((s) => s.m);
}

/** The `@word` being typed at the end of the text, if any, and where it starts. */
export function trailingMention(value: string): { start: number; query: string } | null {
  const m = /(^|\s)@([^\s@]*)$/.exec(value);
  return m ? { start: m.index + m[1]!.length, query: m[2]! } : null;
}

/** Replaces the `@word` that starts at `start` with the chosen path (folders end in a slash) and a space. */
export function insertMention(value: string, start: number, picked: Mention): string {
  return `${value.slice(0, start)}@${picked.path}${picked.kind === "dir" ? "/" : ""} `;
}

/** Every `@path` in a request, without the trailing punctuation a sentence puts after it. */
export function mentionsIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(?:^|\s)@([^\s@]+)/g)) {
    const path = m[1]!.replace(/[.,;:!?)\]]+$/, "").replace(/\/+$/, "");
    if (path && !out.includes(path)) out.push(path);
  }
  return out;
}

/**
 * Mentions that really exist under `root`, as project-relative paths. `..`, absolute paths and anything that resolves
 * outside the project (a symlink, say) are dropped, because a request is untrusted text.
 */
export function existing(root: string, paths: string[]): Mention[] {
  const base = realpathSync(root);
  const out: Mention[] = [];
  for (const raw of paths) {
    if (raw.startsWith("/") || raw.split("/").includes("..") || raw.startsWith(".env")) continue;
    try {
      const full = resolve(base, raw);
      const real = realpathSync(full);
      if (real !== base && !real.startsWith(base + sep)) continue;
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) continue;
      out.push({ path: relative(base, full).split(sep).join("/"), kind: stat.isDirectory() ? "dir" : "file" });
    } catch { /* not there */ }
  }
  return out;
}
