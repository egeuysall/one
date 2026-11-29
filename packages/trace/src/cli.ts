/** bun run trace -- --dir <logs>. Prints aggregates only. Reads logs; writes nothing unless --out is given. */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RATES } from "@repo/config";
import { TraceReport } from "@repo/schema";
import { analyze } from "./analyze.ts";
import { e0 } from "./e0.ts";
import { parseSession } from "./parse.ts";

const flag = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const dir = flag("dir");
if (!dir) throw new Error("usage: bun run trace -- --dir <directory of .jsonl session logs> [--out file.json]");

try {
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".jsonl")).map((f) => join(dir, f)).filter((f) => statSync(f).isFile()).sort();
  const seen = new Set<string>();
  const records = new Set<string>();
  const until = flag("until") ? Date.parse(flag("until")!) : Infinity;
  const sessions = files.map((f) => parseSession(readFileSync(f, "utf8"), seen, until, records)).filter((s) => s.steps.length > 0);
  const gateA = Object.fromEntries(Object.entries(RATES).map(([name, rate]) => {
    const r = analyze(sessions, rate);
    TraceReport.parse({ source: "claude-code", sessions: sessions.length, steps: r.steps, rows: r.rows });
    return [name, { sheet: rate.sheet, ...r }];
  }));
  const report = { files: files.length, sessions: sessions.length, unparsedLines: sessions.reduce((s, x) => s + x.unparsedLines, 0), gateA, e0: e0(sessions) };
  const text = JSON.stringify(report, null, 1);
  console.log(text);
  const out = flag("out");
  if (out) writeFileSync(out, text + "\n");
} catch (error) {
  // Error messages can quote log content, so only the error type is printed.
  console.error(`trace failed: ${error instanceof Error ? error.constructor.name : "unknown error"}`);
  process.exit(1);
}
