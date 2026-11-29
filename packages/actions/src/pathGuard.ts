/**
 * Filesystem boundary for every model- or repo-controlled path.
 * Assumes nothing else writes inside the root while these run (the sandbox works on its own copy).
 */
import { chmodSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { LIMITS, SKIPPED_DIRS } from "@repo/config";

export type Access = "read" | "write";
export class PathDenied extends Error {
  constructor(readonly reason: string) {
    super(`path denied: ${reason}`);
    this.name = "PathDenied";
  }
}

/** macOS is case-insensitive by default, so names are compared after NFC + lower-casing. */
const fold = (s: string) => s.normalize("NFC").toLowerCase();

function checkSegment(segment: string, isLast: boolean, access: Access): void {
  if (segment === "" || segment === "." || segment === "..") throw new PathDenied("empty or dot segment");
  const name = fold(segment);
  if (name === ".git") throw new PathDenied(".git");
  if (access === "write" && !isLast && (SKIPPED_DIRS as readonly string[]).includes(name)) throw new PathDenied("dependency or build output");
  if (name.startsWith(".env")) {
    if (!(segment === ".env.example" && isLast && access === "read")) throw new PathDenied(".env file");
  }
}

/** Returns the absolute path for `rel` inside `root`, or throws. Missing trailing parts are allowed only for writes. */
export function resolveInRoot(root: string, rel: string, access: Access): string {
  if (rel === "" || rel.startsWith("/") || rel.includes("\0") || rel.includes("\\")) throw new PathDenied("not a clean relative path");
  const segments = rel.split("/");
  segments.forEach((s, i) => checkSegment(s, i === segments.length - 1, access));

  let current = realpathSync(root);
  for (const [i, segment] of segments.entries()) {
    current = join(current, segment);
    const info = lstatSync(current, { throwIfNoEntry: false });
    if (!info) {
      if (access === "read") throw new PathDenied("does not exist");
      return join(current, ...segments.slice(i + 1));
    }
    if (info.isSymbolicLink()) throw new PathDenied("symbolic link");
    if (i < segments.length - 1) {
      if (!info.isDirectory()) throw new PathDenied("parent is not a directory");
    } else {
      if (!info.isFile()) throw new PathDenied("not a regular file");
      if (info.nlink > 1) throw new PathDenied("hard-linked file");
    }
  }
  return current;
}

export function readFileSafe(root: string, rel: string): string {
  const path = resolveInRoot(root, rel, "read");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink > 1) throw new PathDenied("changed during open");
    if (info.size > LIMITS.maxFileBytes) throw new PathDenied("file too large");
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

/** Atomic replace: write a new temp file, then rename over the target. Keeps the old file mode. */
export function writeFileSafe(root: string, rel: string, content: string): void {
  if (Buffer.byteLength(content) > LIMITS.maxFileBytes) throw new PathDenied("file too large");
  const path = resolveInRoot(root, rel, "write");
  mkdirSync(dirname(path), { recursive: true });
  resolveInRoot(root, rel, "write");
  const mode = statSync(path, { throwIfNoEntry: false })?.mode ?? 0o644;
  const temp = join(dirname(path), `.tmp-${randomUUID()}`);
  try {
    writeFileSync(temp, content, { flag: "wx" });
    chmodSync(temp, mode & 0o777); // chmod is not filtered by the umask
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}
