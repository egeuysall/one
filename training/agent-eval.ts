// One greedy attempt against the agent loop on the same 30 tasks. See the prereg.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { localImports, parseExample, replaceFunction, runExamples, solve, targetsIn, type Example } from "./agent.ts";
import { HIDDEN } from "./agent-hidden.ts";
import { FRESH, TINY } from "./cases.ts";
import { closeFunction, completeAsync } from "./complete.ts";

const root = join(import.meta.dir, "..");
const dir = join(root, ".work/agent-eval");
mkdirSync(dir, { recursive: true });
const out = join(root, "experiments/2026-11-29-agent-search/runs.jsonl");
writeFileSync(out, "", { flag: "wx" });
for (const c of [...TINY, ...FRESH]) {
  const visible: Example[] = [...c.test.matchAll(/expect\((.*?)\)\.(?:toBe|toEqual)\((.*?)\);/g)].map((m) => ({ call: m[1]!, expected: m[2]! }));
  if (visible.length !== c.test.split("expect(").length - 1) throw new Error(`could not read every check of ${c.name}`);
  const hidden = HIDDEN[c.name]!.map((l) => { const e = parseExample(l, c.name); if (!e) throw new Error(`bad hidden check: ${l}`); return e; });
  const file = `${c.name}.ts`;
  writeFileSync(join(dir, file), `${c.head}\n}\n`);
  const target = { ...targetsIn(file, `${c.head}\n}\n`)[0]!, stub: true };
  const files = localImports(dir, file);
  const correct = async (fn: string) => (await runExamples(files, file, c.name, [replaceFunction(files.get(file)!, c.name, fn)], [...visible, ...hidden]))[0] === visible.length + hidden.length;
  const [greedy] = await completeAsync([c.head], join(root, ".work/ckpt/writer/weights.bin"), 120);
  const closed = closeFunction(c.head, greedy!);
  const greedyFn = closed?.slice(closed.indexOf("export "));
  const result = await solve(dir, target, visible);
  const row = { name: c.name, visible: visible.length, greedyCorrect: greedyFn ? await correct(greedyFn) : false, returned: result.code !== null, agentCorrect: result.code ? await correct(result.code) : false, tried: result.tried, seconds: Math.round(result.seconds), code: result.code };
  appendFileSync(out, JSON.stringify(row) + "\n");
  console.log(JSON.stringify({ ...row, code: undefined }));
}
