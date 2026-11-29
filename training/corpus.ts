import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ALLOWED = new Set(["MIT", "Apache-2.0", "ISC", "BSD-2-Clause", "BSD-3-Clause", "0BSD"]);
/** Repos used for evaluation must never be trained on. */
export const excluded = (name: string) => /(^|[@/-])(hono|kaibo)($|[/-])/i.test(name);
export const isVal = (name: string) => createHash("sha1").update(name).digest()[0]! < 13; // 13/256, about 5%

export type CorpusFile = { path: string; pkg: string; version: string; license: string; val: boolean; sha1: string };

export function collect(root: string): CorpusFile[] {
  const latest = new Map<string, { dir: string; version: string; license: string }>();
  const find = (dir: string) => {
    const entries = readdirSync(dir, { withFileTypes: true });
    if (entries.some((e) => e.isFile() && e.name === "package.json")) {
      try {
        const m = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name?: string; version?: string; license?: unknown };
        if (m.name && m.version) {
          const old = latest.get(m.name);
          if (!old || Bun.semver.order(m.version, old.version) > 0) latest.set(m.name, { dir, version: m.version, license: typeof m.license === "string" ? m.license : "?" });
          return;
        }
      } catch { return; }
    }
    for (const e of entries) if (e.isDirectory()) find(join(dir, e.name));
  };
  find(root);
  const seen = new Set<string>(), files: CorpusFile[] = [];
  for (const [pkg, p] of [...latest].sort(([a], [b]) => a.localeCompare(b))) {
    if (!ALLOWED.has(p.license) || excluded(pkg)) continue;
    // Type packages and their runtime package share a split, so `x` and `@types/x` cannot straddle it.
    const val = isVal(pkg.replace(/^@types\//, ""));
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const path = join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== "node_modules") walk(path); continue; }
        if (!e.isFile() || !/\.tsx?$/.test(e.name) || statSync(path).size > 200_000) continue;
        const body = readFileSync(path);
        if (body.includes(0)) continue;
        const sha1 = createHash("sha1").update(body).digest("hex");
        if (seen.has(sha1)) continue;
        seen.add(sha1);
        files.push({ path, pkg, version: p.version, license: p.license, val, sha1 });
      }
    };
    walk(p.dir);
  }
  return files;
}
