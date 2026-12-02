/**
 * The agent never edits the real project. It edits a private copy, and the person applies the result.
 * `.env*`, symlinks, `.git` and dependency folders never enter the copy (the path guard refuses them).
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, parse } from "node:path";
import { readFileSafe, resolveInRoot, writeFileSafe } from "@repo/actions";
import { SKIPPED_DIRS } from "@repo/config";

export const STAGE_LIMITS = { files: 3_000, bytes: 50_000_000 };
/** A file bigger than this is data (weights, images, archives), not source. It is left out and not counted. */
const MAX_FILE_BYTES = 1_000_000;

/**
 * In a git project, the files git knows (tracked, plus new ones that are not ignored). That keeps build output, model files
 * and anything else in `.gitignore` out of the copy, and it does not walk the ignored folders at all. `null` when it is not a git
 * project or git is missing.
 */
function gitFiles(root: string): string[] | null {
  const run = spawnSync("git", ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8", maxBuffer: 64_000_000, timeout: 20_000 });
  if (run.status !== 0 || !run.stdout) return null;
  return run.stdout.split("\0").filter(Boolean);
}

export type Change = { path: string; before: string | null; after: string };

/** Files under root that the agent may see. Stops as soon as the project is too big, before walking all of it. */
export function projectFiles(root: string): string[] {
  const real = realpathSync(root);
  if (real === parse(real).root || real === realpathSync(homedir())) throw new Error("run this inside a project folder, not your home folder or the disk root");
  const files: string[] = [];
  let bytes = 0;
  const take = (rel: string): void => {
    try { resolveInRoot(real, rel, "read"); } catch { return; }
    let size: number;
    try { const stat = lstatSync(join(real, rel)); if (!stat.isFile()) return; size = stat.size; } catch { return; }
    if (size > MAX_FILE_BYTES) return;
    files.push(rel);
    bytes += size;
    if (files.length > STAGE_LIMITS.files || bytes > STAGE_LIMITS.bytes) throw new Error(`this folder is too big (limit ${STAGE_LIMITS.files} files, ${STAGE_LIMITS.bytes / 1e6} MB). run in a smaller project folder.`);
  };
  const skipped = (rel: string) => rel.split("/").slice(0, -1).some((part) => (SKIPPED_DIRS as readonly string[]).includes(part.toLowerCase()));
  const known = gitFiles(real);
  if (known) { for (const rel of known) if (!skipped(rel)) take(rel); return files.sort(); }
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(real, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!(SKIPPED_DIRS as readonly string[]).includes(entry.name.toLowerCase())) walk(rel);
        continue;
      }
      take(rel);
    }
  };
  walk("");
  return files.sort();
}

export class Stage {
  readonly root: string;
  readonly dir: string;
  private readonly originals = new Map<string, string | null>();

  constructor(root: string) {
    this.root = realpathSync(root);
    const files = projectFiles(this.root);
    this.dir = realpathSync(mkdtempSync(join(tmpdir(), "one-stage-")));
    for (const file of files) {
      mkdirSync(dirname(join(this.dir, file)), { recursive: true });
      copyFileSync(join(this.root, file), join(this.dir, file));
    }
  }

  files(): string[] { return projectFiles(this.dir); }
  exists(path: string): boolean { return existsSync(join(this.dir, path)); }
  read(path: string): string { return readFileSafe(this.dir, path); }

  write(path: string, content: string): void {
    resolveInRoot(this.dir, path, "write");
    if (!this.originals.has(path)) {
      // The real file is the baseline. A path that exists but was refused from the copy must not be overwritten.
      const real = existsSync(join(this.root, path)) ? readFileSafe(this.root, path) : null;
      const staged = this.exists(path) ? this.read(path) : null;
      if (real !== staged) throw new Error(`${path} changed on disk, or is a file the agent may not touch`);
      this.originals.set(path, real);
    }
    writeFileSafe(this.dir, path, content);
  }

  changes(): Change[] {
    return [...this.originals].map(([path, before]) => ({ path, before, after: this.read(path) })).filter((c) => c.before !== c.after).sort((a, b) => a.path.localeCompare(b.path));
  }

  /** Writes the changes to the real project. Nothing is written if any of those files changed in the meantime. */
  apply(): string[] {
    const changes = this.changes();
    for (const c of changes) {
      resolveInRoot(this.root, c.path, "write");
      const now = existsSync(join(this.root, c.path)) ? readFileSafe(this.root, c.path) : null;
      if (now !== c.before) throw new Error(`${c.path} changed while the agent worked. nothing was written.`);
    }
    for (const c of changes) writeFileSafe(this.root, c.path, c.after);
    return changes.map((c) => c.path);
  }

  /** Puts one file in the working copy back to how the real project has it. */
  revert(path: string): void {
    if (!this.originals.has(path)) return;
    const before = this.originals.get(path)!;
    if (before === null) rmSync(resolveInRoot(this.dir, path, "write"), { force: true });
    else writeFileSafe(this.dir, path, before);
    this.originals.delete(path);
  }

  dispose(): void { rmSync(this.dir, { recursive: true, force: true }); }
}
