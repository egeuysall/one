// Why did 6 of 9 chat requests fail? Each is asked five ways, 40 samples each, and counted when a sample passes all of
// its 5 lines. These six are now practice tasks: they cannot be used to show that a change worked.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localImports, replaceFunction, runExamples, type Example } from "../../training/agent.ts";
import { closeFunction, completeAsync } from "../../training/complete.ts";
import { parseLine, type Line } from "../../training/prompt.ts";
import { writerPath } from "../../training/weights.ts";

type Task = { name: string; plain: string; named: string; doc: string; lines: string[] };
const T: Task[] = [
  { name: "initials", plain: "text: string): string", named: "fullName: string): string", doc: "Returns the first letter of each word, in capitals.", lines: ['initials("Ada Lovelace") => "AL"', 'initials("grace hopper") => "GH"', 'initials("Alan") => "A"', 'initials("a b c") => "ABC"', 'initials("Linus Benedict Torvalds") => "LBT"'] },
  { name: "sumPrices", plain: "items: { price: number; qty: number }[]): number", named: "items: { price: number; qty: number }[]): number", doc: "Returns the sum of price times qty over all items.", lines: ["sumPrices([{ price: 2, qty: 3 }]) => 6", "sumPrices([]) => 0", "sumPrices([{ price: 5, qty: 1 }, { price: 2, qty: 2 }]) => 9", "sumPrices([{ price: 10, qty: 0 }]) => 0", "sumPrices([{ price: 1, qty: 1 }, { price: 1, qty: 1 }, { price: 3, qty: 3 }]) => 11"] },
  { name: "longestWord", plain: "text: string): string", named: "sentence: string): string", doc: "Returns the longest word in the sentence, the first one on a tie.", lines: ['longestWord("a bb ccc") => "ccc"', 'longestWord("hello hi") => "hello"', 'longestWord("one") => "one"', 'longestWord("to the moon") => "moon"', 'longestWord("cat elephant ox") => "elephant"'] },
  { name: "isPalindrome", plain: "text: string): boolean", named: "word: string): boolean", doc: "Returns true if the word reads the same backwards.", lines: ['isPalindrome("level") => true', 'isPalindrome("hello") => false', 'isPalindrome("a") => true', 'isPalindrome("abca") => false', 'isPalindrome("noon") => true'] },
  { name: "countAdults", plain: "values: number[]): number", named: "ages: number[]): number", doc: "Returns how many of the ages are 18 or more.", lines: ["countAdults([20, 5, 40]) => 2", "countAdults([]) => 0", "countAdults([18]) => 1", "countAdults([17, 17]) => 0", "countAdults([30, 2, 19, 50]) => 3"] },
  { name: "greeting", plain: "text: string): string", named: "name: string): string", doc: 'Returns a greeting for the name, like "Hello, Sam!".', lines: ['greeting("Ada") => "Hello, Ada!"', 'greeting("Bob") => "Hello, Bob!"', 'greeting("x") => "Hello, x!"', 'greeting("") => "Hello, !"', 'greeting("Grace") => "Hello, Grace!"'] },
];
const examplesOf = (lines: string[]): Example[] => lines.map((l) => { const p = parseLine(l) as Line | { problem: string }; if ("problem" in p) throw new Error(`bad line ${l}: ${p.problem}`); return { call: p.call, expected: p.expected! }; });
// Only the first two lines are ever shown to the model, so passing the other three cannot come from copying them.
const shown = (t: Task) => ` *\n * @example\n${t.lines.slice(0, 2).map((l) => ` * ${l.replace(" => ", " // => ")}`).join("\n")}\n`;
const WAYS: [string, (t: Task) => { params: string; comment: string }][] = [
  ["A as acts asks", (t) => ({ params: t.plain, comment: "" })],
  ["B better input name", (t) => ({ params: t.named, comment: "" })],
  ["C description", (t) => ({ params: t.named, comment: `/** ${t.doc} */\n` })],
  ["D two examples", (t) => ({ params: t.plain, comment: `/**\n * ${t.name}${shown(t)} */\n` })],
  ["E description + two examples", (t) => ({ params: t.named, comment: `/**\n * ${t.doc}\n${shown(t)} */\n` })],
];
const model = process.argv[2] ?? writerPath();
const totals = WAYS.map(() => 0), solved = WAYS.map(() => 0);
console.log(`model: ${model.replace(/.*ckpt\//, "")}`);
console.log(`${"task".padEnd(14)}${WAYS.map(([l]) => l[0]).join("    ")}   (samples of 40 that pass all 5 lines)`);
for (const [index, task] of T.entries()) {
  const row: number[] = [];
  for (const [w, [, way]] of WAYS.entries()) {
    const { params, comment } = way(task);
    const head = `export function ${task.name}(${params} {`;
    const stub = `${head}\n  return undefined as never; // TODO\n}\n`;
    const dir = mkdtempSync(join(tmpdir(), "acts-why-"));
    writeFileSync(join(dir, "acts.ts"), stub);
    const prompt = comment + head;
    const bodies: string[] = [];
    for (const [k, temperature] of [0.4, 0.8].entries()) {
      for (const text of await completeAsync(Array(20).fill(prompt), model, 120, { temperature, seed: 900 + index * 2 + k })) {
        const code = closeFunction(prompt, text);
        if (code) bodies.push(code.slice(comment.length));
      }
    }
    const unique = [...new Set(bodies)];
    const scores = unique.length ? await runExamples(localImports(dir, "acts.ts", stub), "acts.ts", task.name, unique.map((b) => replaceFunction(stub, task.name, b)), examplesOf(task.lines)) : [];
    const passing = new Set(unique.filter((_, i) => scores[i] === 5));
    const n = bodies.filter((b) => passing.has(b)).length;
    row.push(n); totals[w] += n; solved[w] += Number(n > 0);
  }
  console.log(`${task.name.padEnd(14)}${row.map((n) => String(n).padEnd(5)).join("")}`);
}
console.log(WAYS.map(([l], i) => `${l}: ${solved[i]} of ${T.length} tasks, ${totals[i]} passing samples of ${T.length * 40}`).join("\n"));
