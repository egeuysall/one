// Try the from-scratch model on one function:  bun training/fix.ts <root> <file.ts> <functionName> [--apply]
// Without --apply it works on a throwaway copy of that one file, so the type check sees only that file.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readFileSafe } from "../packages/actions/src/pathGuard.ts";
import { applyCommand, findFunction, readCommand } from "./apply.ts";
import { promptOf } from "./bugs.ts";
import { complete } from "./complete.ts";

const args = process.argv.slice(2).filter((a) => a !== "--apply");
const apply = process.argv.includes("--apply");
const [root, file, name] = args;
if (!root || !file || !name) { console.log("usage: bun training/fix.ts <root> <file.ts> <functionName> [--apply]"); process.exit(2); }

const fn = findFunction(readFileSafe(root, file), name);
const weights = join(import.meta.dir, "..", ".work/ckpt/repair/weights.bin");
const [reply] = complete([promptOf({ broken: fn.text, fixed: "", old: "", neu: "", command: "" })], weights, 100);
console.log(`model reply: ${reply}`);
const command = readCommand(reply!);
if (!command) { console.log("not a valid command; nothing changed"); process.exit(1); }

let target = root;
if (!apply) {
  target = mkdtempSync(join(tmpdir(), "tsact-fix-"));
  mkdirSync(dirname(join(target, file)), { recursive: true });
  copyFileSync(join(root, file), join(target, file));
}
const result = await applyCommand(target, file, name, command);
console.log(result);
if (result.status === "applied") console.log(`\n${findFunction(readFileSync(join(target, file), "utf8"), name).text}`);
if (!apply) { rmSync(target, { recursive: true, force: true }); console.log("\ndry run: your file was not changed (add --apply to write it)"); }
