import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseProgram, Workspace } from "../src/index.ts";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const FILES: Record<string, string> = {
  "tsconfig.json": `{"compilerOptions":{"strict":true,"jsx":"preserve","module":"esnext","moduleResolution":"bundler","noEmit":true},"include":["**/*.ts","**/*.tsx"]}`,
  "package.json": `{"name":"fx","version":"1.0.0"}\n`,
  "env.d.ts": `declare namespace JSX { interface IntrinsicElements { [name: string]: any } }\ndeclare function cn(...x: unknown[]): string;\n`,
  "lib/age.ts": `export function isFresh(age: number, ttl: number) {\n  if (age > ttl) return false;\n  return true;\n}\n`,
  "app/use.ts": `import { isFresh } from "../lib/age";\n// isFresh is used here\nexport const ok = isFresh(1, 2);\n`,
  "app/button.tsx": `export function Button({ pending }: { pending: boolean }) {\n  return <button className={cn("px-4 py-2 font-bold", pending && "opacity-50")}>Go</button>;\n}\n`,
};
function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "exec-")));
  dirs.push(root);
  for (const [f, t] of Object.entries(FILES)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), t); }
  const ws = new Workspace(root);
  const find = (file: string, syntax: string, name?: string) => ws.handle(file, ws.items(file).find((i) => i.syntax === syntax && (name === undefined || i.name === name))!);
  const run = (source: string) => ws.execute(parseProgram(source));
  const text = (f: string) => readFileSync(join(root, f), "utf8");
  return { root, ws, find, run, text };
}

describe("executor", () => {
  test("class items: set, insert, delete, attributes", async () => {
    const { find, run, text } = setup();
    const px = find("app/button.tsx", "ClassItem", "px-4");
    const bold = find("app/button.tsx", "ClassItem", "font-bold");
    const element = find("app/button.tsx", "JsxElement", "button");
    expect((await run(`set ${px} "px-6"\ndelete ${bold}\nset ${element}.disabled {pending}\nset ${element}.aria-busy true`)).status).toBe("applied");
    expect(text("app/button.tsx")).toContain(`<button className={cn("px-6 py-2", pending && "opacity-50")} disabled={pending} aria-busy>`);
  });

  test("a type error rolls everything back, wip allows it, done requires a clean tree", async () => {
    const { find, run, text } = setup();
    const fn = find("lib/age.ts", "FunctionDeclaration", "isFresh");
    const bad = `sub ${fn} <<~\nttl: number\n~\nwith <<~\nttl: string\n~`;
    const r = await run(bad);
    expect(r.status).toBe("rolledBack");
    expect(r.status === "rolledBack" && r.errors[0]!.code).toBe("typeCheck");
    expect(text("lib/age.ts")).toBe(FILES["lib/age.ts"]!);
    expect((await run(`wip\n${bad}`)).status).toBe("applied");
    expect((await run(`done`)).status).toBe("rolledBack");
    expect((await run(`sub ${fn} <<~\nttl: string\n~\nwith <<~\nttl: number\n~\ndone "ok"`)).status).toBe("applied");
  });

  test("errors that already existed never block edits or done", async () => {
    const { root, find, run } = setup();
    writeFileSync(join(root, "app/broken.ts"), `import { isFresh } from "../lib/age";\nexport const n: string = isFresh(1, 2);\n`);
    const fn = find("lib/age.ts", "FunctionDeclaration", "isFresh");
    expect(await run(`sub ${fn} <<~\nage > ttl\n~\nwith <<~\nage >= ttl\n~\ndone "ok"`)).toMatchObject({ status: "applied" });
    expect(await run(`done`)).toMatchObject({ status: "applied" });
  });

  test("one refused file means no file is written", async () => {
    const { ws, run, text } = setup();
    const r = await run(`sub ${ws.fileHandle("package.json")} <<~\n"1.0.0"\n~\nwith <<~\n"2.0.0"\n~\ncreate "big.txt" <<~\n${"x".repeat(2_000_001)}\n~`);
    expect(r.status).toBe("rolledBack");
    expect(text("package.json")).toContain("1.0.0");
  });

  test("put and cut edit inside a target and refuse ambiguous anchors", async () => {
    const { find, run, text } = setup();
    const fn = find("lib/age.ts", "FunctionDeclaration", "isFresh");
    expect(await run(`put ${fn} after "ttl: number" ", slack = 0"\ncut ${fn} "if (age" "false;" "if (age > ttl + slack) return false;"`)).toMatchObject({ status: "applied" });
    expect(text("lib/age.ts")).toBe("export function isFresh(age: number, ttl: number, slack = 0) {\n  if (age > ttl + slack) return false;\n  return true;\n}\n");
    const ambiguous = await run(`put ${fn} before "return" "x"`);
    expect(ambiguous.status === "rolledBack" && ambiguous.errors[0]!.code).toBe("ambiguousMatch");
    const missing = await run(`cut ${fn} "return true" "nothing here"`);
    expect(missing.status === "rolledBack" && missing.errors[0]!.code).toBe("noMatch");
  });

  test("a failing later action undoes earlier ones, including handles", async () => {
    const { find, run, text, ws } = setup();
    const fn = find("lib/age.ts", "FunctionDeclaration", "isFresh");
    const r = await run(`sub ${fn} <<~\nage > ttl\n~\nwith <<~\nage >= ttl\n~\ndelete @999`);
    expect(r.status === "rolledBack" && r.errors[0]).toMatchObject({ code: "unknownHandle", actionIndex: 1, handle: "@999" });
    expect(text("lib/age.ts")).toBe(FILES["lib/age.ts"]!);
    expect(ws.tracker.resolve(fn).text).toContain("age > ttl");
  });

  test("syntax errors always roll back, even with wip", async () => {
    const { find, run } = setup();
    const r = await run(`wip\nreplace ${find("lib/age.ts", "IfStatement")} <<~\nif (age > {\n~`);
    expect(r.status === "rolledBack" && r.errors[0]!.code).toBe("syntax");
  });

  test("rename updates importers and reports untouched mentions", async () => {
    const { find, run, text } = setup();
    const r = await run(`rename ${find("lib/age.ts", "FunctionDeclaration", "isFresh")} stillFresh`);
    expect(r.status).toBe("applied");
    expect(text("app/use.ts")).toContain(`import { stillFresh } from "../lib/age";`);
    expect(text("app/use.ts")).toContain("stillFresh(1, 2)");
    expect(r.status === "applied" && r.output).toContain("app/use.ts x1");
  });

  test("wrap with splice, create, use, move a file and keep imports working", async () => {
    const { ws, find, run, text, root } = setup();
    const element = find("app/button.tsx", "JsxElement", "button");
    expect(await run(`replace ${element} splice <<~\n(<div>%{${element}}</div>)\n~`)).toMatchObject({ status: "applied" });
    expect(text("app/button.tsx")).toContain("<div><button");
    expect((await run(`create "lib/limit.ts" <<~\nexport const LIMIT = 3;\n~`)).status).toBe("applied");
    expect(await run(`use ${find("lib/limit.ts", "VariableDeclaration", "LIMIT")} in ${ws.fileHandle("app/use.ts")}`)).toMatchObject({ status: "applied" });
    expect(text("app/use.ts")).toContain(`import { LIMIT } from "../lib/limit";`);
    const moved = await run(`move ${ws.fileHandle("lib/age.ts")} to "lib/time/age.ts"`);
    expect(moved).toMatchObject({ status: "applied" });
    expect(existsSync(join(root, "lib/age.ts"))).toBe(false);
    expect(text("app/use.ts")).toContain(`"../lib/time/age"`);
  });

  test("non-TypeScript files use sub on the file handle and must stay valid JSON", async () => {
    const { ws, run, text } = setup();
    const pkg = ws.fileHandle("package.json");
    expect((await run(`sub ${pkg} <<~\n"1.0.0"\n~\nwith <<~\n"1.1.0"\n~`)).status).toBe("applied");
    expect(text("package.json")).toContain("1.1.0");
    expect((await run(`sub ${pkg} <<~\n}\n~\nwith <<~\n~`)).status).toBe("rolledBack");
  });

  test("paths cannot escape, and run without a runner is refused", async () => {
    const { run, root } = setup();
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "out-")));
    dirs.push(outside);
    symlinkSync(outside, join(root, "link"));
    for (const p of ["link/x.ts", ".env", "node_modules/x.ts", ".git/hooks/pre-commit"]) {
      const r = await run(`create "${p}" <<~\nx\n~`);
      expect(r.status === "rolledBack" && r.errors[0]!.code).toBe("pathDenied");
    }
    expect(existsSync(join(outside, "x.ts"))).toBe(false);
    expect((await run(`run test`)).status).toBe("rolledBack");
    expect((await run(`delete @1\nrun test`)).status).toBe("rolledBack");
  });
});
