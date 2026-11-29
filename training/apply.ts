// The model's reply is data. It becomes one `sub` action, and the executor applies it only if the file still
// parses and no new type error appears. Nothing the model writes is ever run.
import { Workspace } from "../packages/actions/src/executor.ts";
import type { Result } from "../packages/schema/src/index.ts";
import ts from "typescript";

export type Command = { do: "sub"; old: string; new: string };

export function readCommand(reply: string): Command | null {
  try {
    const c = JSON.parse(reply) as Record<string, unknown>;
    return c && c.do === "sub" && typeof c.old === "string" && c.old !== "" && typeof c.new === "string" ? { do: "sub", old: c.old, new: c.new } : null;
  } catch { return null; }
}

/** The one function or method called `name`, with its text exactly as the model was trained to see it. */
export function findFunction(code: string, name: string): { text: string; start: number; end: number } {
  const source = ts.createSourceFile("x.ts", code, ts.ScriptTarget.Latest, true);
  const found: ts.Node[] = [];
  const visit = (n: ts.Node) => {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.body && n.name?.getText(source) === name) found.push(n);
    ts.forEachChild(n, visit);
  };
  visit(source);
  if (found.length !== 1) throw new Error(`expected one function named ${name}, found ${found.length}`);
  const n = found[0]!;
  return { text: n.getText(source), start: n.getStart(source), end: n.getEnd() };
}

/** The edit is limited to the function: `old` must occur exactly once inside it. */
export async function applyCommand(root: string, file: string, name: string, command: Command): Promise<Result> {
  const space = new Workspace(root, { typeCheck: true });
  const fn = findFunction(space.read(file), name);
  const item = space.items(file).find((i) => i.start === fn.start && i.end === fn.end);
  if (!item) throw new Error(`no handle covers ${name}`);
  return space.execute({ wip: false, actions: [{ verb: "sub", target: space.handle(file, item), all: false, old: command.old, new: command.new }] });
}
