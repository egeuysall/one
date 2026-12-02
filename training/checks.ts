// What the agent checks on its own, with no tests or file names from you: types, lint rules, whether each
// file loads, `@example` comments, tests if there are any, and a package.json lint script if there is one.
// The static checks only parse. Anything that runs code runs in the offline sandbox.
import ts from "typescript";
import type { Stage } from "../packages/harness/src/stage.ts";
import { MAX_CHECKED_FILES } from "../packages/harness/src/agent.ts";

export const isTest = (path: string) => /\.(test|spec)\.[cm]?tsx?$|(^|\/)(test|tests|__tests__)\//.test(path);
const isTs = (path: string) => /\.[cm]?tsx?$/.test(path);

export type Problem = { file: string; at: number; line: number; code: number; message: string; kind: "type" | "lint" };

/** Missing installed packages are not the code's fault: packages are never loaded here. */
function environmental(code: number, message: string): boolean {
  if ([2580, 2581, 2582, 2591, 2592, 2593, 2867, 2868].includes(code)) return true;
  const name = /^Cannot find module '([^']+)'|^Could not find a declaration file for module '([^']+)'/.exec(message);
  const module = name?.[1] ?? name?.[2];
  return module !== undefined && !module.startsWith(".") && !module.startsWith("/");
}
// Compiler findings that are style or likely mistakes, not broken types.
const LINT_CODES = new Set([6133, 6192, 6196, 6198, 7027, 7028, 7029, 7030]);

/** The project's own tsconfig.json settings if it has one, otherwise strict. */
function settings(stage: Stage): ts.CompilerOptions {
  let own: ts.CompilerOptions = { strict: true };
  if (stage.exists("tsconfig.json")) {
    const read = ts.parseConfigFileTextToJson("tsconfig.json", stage.read("tsconfig.json"));
    if (read.config) own = ts.convertCompilerOptionsFromJson((read.config as { compilerOptions?: object }).compilerOptions ?? { strict: true }, stage.dir).options;
  }
  return { ...own, baseUrl: own.baseUrl, noEmit: true, composite: false, incremental: false, types: [], skipLibCheck: true, allowImportingTsExtensions: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.Preserve,
    noUnusedLocals: true, noImplicitReturns: true, noFallthroughCasesInSwitch: true, allowUnreachableCode: false };
}

function service(stage: Stage, files: string[], override = new Map<string, string>()) {
  const full = (f: string) => `${stage.dir}/${f}`;
  const text = new Map(files.map((f) => [full(f), override.get(f) ?? stage.read(f)]));
  const options = settings(stage);
  return ts.createLanguageService({
    getCompilationSettings: () => options, getScriptFileNames: () => [...text.keys()], getScriptVersion: () => "1",
    getScriptSnapshot: (p) => { const s = text.get(p) ?? ts.sys.readFile(p); return s === undefined ? undefined : ts.ScriptSnapshot.fromString(s); },
    getCurrentDirectory: () => stage.dir, getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o), fileExists: (p) => text.has(p) || ts.sys.fileExists(p), readFile: (p) => text.get(p) ?? ts.sys.readFile(p),
  });
}

/** Two mistakes the compiler accepts. */
function ownRules(source: ts.SourceFile): { at: number; message: string }[] {
  const found: { at: number; message: string }[] = [];
  const visit = (n: ts.Node) => {
    const condition = ts.isIfStatement(n) || ts.isWhileStatement(n) ? n.expression : ts.isConditionalExpression(n) ? n.condition : null;
    if (condition && ts.isBinaryExpression(condition) && condition.operatorToken.kind === ts.SyntaxKind.EqualsToken) found.push({ at: condition.getStart(source), message: "assignment inside a condition" });
    if (ts.isBinaryExpression(n) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.LessThanToken, ts.SyntaxKind.GreaterThanToken].includes(n.operatorToken.kind)
      && ts.isIdentifier(n.left) && ts.isIdentifier(n.right) && n.left.text === n.right.text) found.push({ at: n.getStart(source), message: `${n.left.text} is compared with itself` });
    ts.forEachChild(n, visit);
  };
  visit(source);
  return found;
}

/** Type errors and lint findings in every TypeScript file. `null`: too many files to check. */
export function staticProblems(stage: Stage, override = new Map<string, string>()): Problem[] | null {
  const files = stage.files().filter(isTs);
  if (files.length > MAX_CHECKED_FILES) return null;
  if (!files.length) return [];
  const ls = service(stage, files, override);
  const program = ls.getProgram()!;
  return files.flatMap((file) => {
    const path = `${stage.dir}/${file}`;
    const source = program.getSourceFile(path)!;
    const line = (at: number) => source.getLineAndCharacterOfPosition(at).line + 1;
    const compiler = [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)].flatMap((d): Problem[] => {
      const message = ts.flattenDiagnosticMessageText(d.messageText, " ").replaceAll(`${stage.dir}/`, "").slice(0, 300);
      return environmental(d.code, message) ? [] : [{ file, at: d.start ?? 0, line: line(d.start ?? 0), code: d.code, message, kind: LINT_CODES.has(d.code) ? "lint" : "type" }];
    });
    return [...compiler, ...ownRules(source).map((r): Problem => ({ file, at: r.at, line: line(r.at), code: 0, message: r.message, kind: "lint" }))];
  });
}

/** Problems keyed without positions, so lines moving does not make an old one look new. */
export const keys = (problems: Problem[]) => problems.map((p) => `${p.file}: ${p.message}`);

// Compiler suggestions that rename, import or tidy. Ones that silence an error (casts, `any`, ignore comments) are left out.
const SAFE_FIXES = new Set(["spelling", "import", "forgottenThisPropertyAccess", "fixMissingMember_awaitInSyncFunction", "addMissingAwait", "fixAwaitInSyncFunction", "unusedIdentifier", "fixImportNonExportedMember", "constructorForDerivedNeedSuperCall"]);
export type QuickFix = { what: string; files: Map<string, string> };

/** The compiler's own fixes for one problem: misspelled or renamed names, missing imports, unused imports. */
export function quickFixes(stage: Stage, problem: Problem, override = new Map<string, string>()): QuickFix[] {
  if (!problem.code) return [];
  const files = stage.files().filter(isTs);
  const ls = service(stage, files, override);
  const path = `${stage.dir}/${problem.file}`;
  const source = ls.getProgram()!.getSourceFile(path)!;
  const diagnostic = [...ls.getSyntacticDiagnostics(path), ...ls.getSemanticDiagnostics(path)].find((d) => d.start === problem.at && d.code === problem.code);
  if (!diagnostic) return [];
  const inImport = source.statements.some((s) => ts.isImportDeclaration(s) && s.getStart(source) <= problem.at && problem.at < s.getEnd());
  const format = ts.getDefaultFormatCodeSettings("\n");
  return ls.getCodeFixesAtPosition(path, problem.at, problem.at + (diagnostic.length ?? 0), [problem.code], { ...format, indentSize: 2, tabSize: 2 }, { importModuleSpecifierEnding: "js", quotePreference: "double" })
    .filter((f) => SAFE_FIXES.has(f.fixName))
    // Removing unused things is only safe for imports: an unused local often marks the real bug.
    .filter((f) => f.fixName !== "unusedIdentifier" || (inImport && f.description.startsWith("Remove ")))
    .flatMap((f) => {
      const out = new Map<string, string>();
      for (const change of f.changes) {
        const file = change.fileName.slice(stage.dir.length + 1);
        if (!files.includes(file) || isTest(file)) return [];
        let text = override.get(file) ?? stage.read(file);
        for (const c of [...change.textChanges].sort((a, b) => b.span.start - a.span.start)) text = text.slice(0, c.span.start) + c.newText.replace(/(from ["']\.[^"']*)\.js(["'])/g, "$1.ts$2") + text.slice(c.span.start + c.span.length);
        out.set(file, text);
      }
      return out.size ? [{ what: f.description, files: out }] : [];
    });
}

/**
 * A fix plus the fixes for whatever it uncovers: correcting a misspelled import can reveal the same misspelling
 * where it is used. The chain counts only if it ends with fewer problems and none that were not there before.
 */
export function fixChain(stage: Stage, problem: Problem, before: Problem[], added: (a: string[], b: string[]) => string[]): (QuickFix & { left: number }) | null {
  for (const first of quickFixes(stage, problem)) {
    const files = new Map(first.files);
    const what = [first.what];
    for (let step = 0; step < 10; step++) {
      const after = staticProblems(stage, files);
      if (!after) break;
      const fresh = added(keys(before), keys(after));
      if (!fresh.length) {
        if (after.length < before.length) return { what: [...new Set(what)].join(", then "), files, left: after.length };
        break;
      }
      // Type errors first. A newly "unused" import is a symptom here, and removing it would undo the fix.
      const next = after.filter((p) => p.kind === "type" && fresh.includes(`${p.file}: ${p.message}`)).flatMap((p) => quickFixes(stage, p, files))[0];
      if (!next) break;
      for (const [file, text] of next.files) files.set(file, text);
      what.push(next.what);
    }
  }
  return null;
}

export type Unit ={ file: string; name: string; start: number; end: number; text: string };

/** The pieces of a file the model can work on: top-level functions, arrow functions, classes and their methods. */
export function unitsOf(file: string, code: string): Unit[] {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const out: Unit[] = [];
  const add = (node: ts.Node, name: string) => out.push({ file, name, start: node.getStart(source), end: node.getEnd(), text: node.getText(source) });
  for (const s of source.statements) {
    if (ts.isFunctionDeclaration(s) && s.body && s.name) add(s, s.name.text);
    else if (ts.isVariableStatement(s)) {
      const d = s.declarationList.declarations[0]!;
      if (d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)) && ts.isIdentifier(d.name)) add(s, d.name.text);
    } else if (ts.isClassDeclaration(s)) for (const m of s.members) if (ts.isMethodDeclaration(m) && m.body) add(m, m.name.getText(source));
  }
  return out;
}

/** Imports every source file once in the sandbox and says which ones throw while loading. */
export function loadScript(files: string[], nonce: string): string {
  return `for (const f of ${JSON.stringify(files)}) {
  const r = Bun.spawnSync(["bun", "-e", "await import(" + JSON.stringify("./" + f) + "); process.exit(0)"], { timeout: 3000, stdout: "ignore", stderr: "pipe" });
  if (r.exitCode === 0) continue;
  const err = r.stderr.toString();
  const message = /^(?:error|[A-Za-z]*Error): .*$/m.exec(err)?.[0] ?? "stopped while loading";
  console.log(${JSON.stringify(nonce)} + " " + JSON.stringify([f, message.slice(0, 200)]));
}
`;
}
