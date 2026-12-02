// What the agent session decides without the model: which function is meant, and how a result reaches disk.
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { readFileSafe, writeFileSafe } from "../../../actions/src/pathGuard.ts";
import { replaceFunction, targetsIn, type Target } from "../../../../training/agent.ts";
import { splitDescription } from "@/lib/model";

export const NEW_FILE = "one.ts";

export type Chosen = { target: Target; /** the file as the agent should see it */ source: string; /** the file on disk now, null if there is none */ disk: string | null };

const readIfThere = (dir: string, file: string) => (existsSync(join(dir, file)) ? readFileSafe(dir, file) : null);

/** A number from the list, a function name, a sentence that names one function, or the first line of a new one. */
export function choose(dir: string, targets: Target[], input: string): Chosen | { problem: string } {
  const text = input.trim();
  const open = (t: Target): Chosen => {
    const disk = readFileSafe(dir, t.file);
    // Read again: the file may have changed since the list was made.
    const now = targetsIn(t.file, disk).filter((x) => x.name === t.name);
    if (now.length !== 1) throw new Error(`${t.name} is no longer in ${t.file}. type "list".`);
    return { target: now[0]!, source: disk, disk };
  };
  if (/\bfunction\b[^{]*\(.*\{/s.test(text)) return create(dir, text);
  const number = /^\d+$/.test(text) ? targets[Number(text) - 1] : undefined;
  if (number) return open(number);
  const words = new Set(text.split(/[^\w$]+/));
  const named = targets.filter((t) => words.has(t.name));
  if (named.length === 1) return open(named[0]!);
  if (named.length > 1) return { problem: `that matches ${named.length} functions. type its number.` };
  return { problem: "i can't read english, only function names. type a number, a name, or the first line of a new function." };
}

function create(dir: string, input: string): Chosen | { problem: string } {
  const { head: typed, doc = "" } = splitDescription(input);
  const head = typed.startsWith("export ") ? typed : `export ${typed}`;
  const parsed = targetsIn(NEW_FILE, `${head}\n}\n`);
  if (parsed.length !== 1 || !head.endsWith("{")) return { problem: "that is not the first line of one function ending in {" };
  const name = parsed[0]!.name;
  const disk = readIfThere(dir, NEW_FILE);
  if (disk !== null && targetsIn(NEW_FILE, disk).some((t) => t.name === name)) return { problem: `${name} is already in ${NEW_FILE}. type its name to work on it.` };
  const comment = doc ? `/** ${doc.replaceAll("*/", "")} */\n` : "";
  const source = `${disk === null ? "" : `${disk.trimEnd()}\n\n`}${comment}${head}\n}\n`;
  const target = targetsIn(NEW_FILE, source).find((t) => t.name === name)!;
  return { target: { ...target, stub: true, doc }, source, disk };
}

/** Writes the result, only if the file is still what the agent worked from. */
export function save(dir: string, chosen: Chosen, code: string) {
  const root = realpathSync(dir);
  if (readIfThere(root, chosen.target.file) !== chosen.disk) throw new Error(`${chosen.target.file} changed while the agent worked. nothing written.`);
  writeFileSafe(root, chosen.target.file, replaceFunction(chosen.source, chosen.target.name, code));
}
