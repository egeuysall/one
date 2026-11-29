// Try the model: bun training/write.ts "function add(a: number, b: number): number {"
// Uses the M6b writing fine-tune.
import { join } from "node:path";
import { closeFunction, complete } from "./complete.ts";

const prompt = process.argv[2];
if (!prompt) throw new Error('pass the start of some TypeScript, for example: bun training/write.ts "function add(a: number, b: number): number {"');
const [text] = complete([prompt], join(import.meta.dir, "..", ".work/ckpt/writer/weights.bin"));
const closed = prompt.trimEnd().endsWith("{") ? closeFunction(prompt, text!) : null;
console.log(closed ?? prompt + text);
console.log(closed ? "\n(complete function that parses; that does not mean it is correct)" : "\n(raw continuation)");
