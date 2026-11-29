/** The only module that touches the compiler API. Swapping to TypeScript 7.x means rewriting this and little else. */
import ts from "typescript";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { SKIPPED_DIRS } from "@repo/config";

export { ts };

const GENERATED = /(^|\/)(_generated|generated|__generated__)\/|\.d\.[cm]?ts$|\.gen\.tsx?$/;
/** Which repo files are mapped and editable. Generated and declaration files are still visible to the type checker. */
export const isSourcePath = (rel: string) => /\.tsx?$/.test(rel) && !GENERATED.test(rel) && !rel.split("/").some((s) => (SKIPPED_DIRS as readonly string[]).includes(s) || s.startsWith(".env"));

/** Repo files by relative path. Symlinks are never followed. */
export function walkRepo(root: string, keep: (rel: string) => boolean): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!(SKIPPED_DIRS as readonly string[]).includes(e.name)) walk(rel); }
      else if (e.isFile() && !e.name.startsWith(".env") && keep(rel)) out.push(rel);
    }
  };
  walk("");
  return out.sort();
}

export const toRel = (root: string, abs: string) => relative(root, abs).split(sep).join("/");

/** `files` are mapped and editable. `context` (declarations, generated code) is only shown to the type checker. */
export type ProjectConfig = { tsconfig: string; options: ts.CompilerOptions; files: string[]; context: string[] };

/** Parses tsconfig files. Parsing never executes repo code. Files outside any tsconfig go into one fallback project. */
export function loadProjects(root: string): ProjectConfig[] {
  const projects: ProjectConfig[] = [];
  const covered = new Set<string>();
  for (const rel of walkRepo(root, (r) => /(^|\/)tsconfig[^/]*\.json$/.test(r))) {
    const path = join(root, rel);
    const read = ts.readConfigFile(path, (p) => readFileSync(p, "utf8"));
    if (read.error) continue;
    const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(path), undefined, path);
    const listed = parsed.fileNames.map((f) => toRel(root, f));
    const files = listed.filter(isSourcePath);
    const context = listed.filter((f) => !isSourcePath(f) && !f.startsWith("..") && !f.split("/").some((s) => s.startsWith(".env") || s === "node_modules"));
    if (files.length === 0) continue;
    files.forEach((f) => covered.add(f));
    projects.push({ tsconfig: rel, options: parsed.options, files: files.sort(), context: context.sort() });
  }
  const rest = walkRepo(root, isSourcePath).filter((f) => !covered.has(f));
  if (rest.length) projects.push({ tsconfig: "", options: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.Preserve, strict: true, noEmit: true }, files: rest, context: walkRepo(root, (r) => /\.d\.[cm]?ts$/.test(r)) });
  return projects;
}

/** A language service whose file contents can be overridden in memory (used for checks before anything is written). */
export class Service {
  readonly overlay = new Map<string, string | null>();
  private versions = new Map<string, number>();
  private files: Set<string>;
  readonly ls: ts.LanguageService;
  constructor(readonly root: string, readonly project: ProjectConfig, registry: ts.DocumentRegistry = ts.createDocumentRegistry()) {
    this.files = new Set([...project.files, ...project.context].map((f) => resolve(root, f)));
    const read = (abs: string): string | undefined => {
      if (this.overlay.has(abs)) return this.overlay.get(abs) ?? undefined;
      return existsSync(abs) && statSync(abs).isFile() ? readFileSync(abs, "utf8") : undefined;
    };
    const host: ts.LanguageServiceHost = {
      getCompilationSettings: () => ({ ...project.options, noEmit: true, skipLibCheck: true }),
      getScriptFileNames: () => [...this.files],
      getScriptVersion: (f) => String(this.versions.get(f) ?? 0),
      getScriptSnapshot: (f) => { const t = read(f); return t === undefined ? undefined : ts.ScriptSnapshot.fromString(t); },
      getCurrentDirectory: () => (project.tsconfig ? dirname(join(root, project.tsconfig)) : root),
      getDefaultLibFileName: ts.getDefaultLibFilePath,
      fileExists: (f) => (this.overlay.has(f) ? this.overlay.get(f) !== null : ts.sys.fileExists(f)),
      readFile: read,
      readDirectory: ts.sys.readDirectory,
      // A file created in memory can live in a folder that does not exist on disk yet.
      directoryExists: (d) => ts.sys.directoryExists(d) || [...this.overlay].some(([f, t]) => t !== null && f.startsWith(`${d.replace(/\/$/, "")}/`)),
      getDirectories: ts.sys.getDirectories,
      ...(ts.sys.realpath ? { realpath: ts.sys.realpath } : {}),
    };
    this.ls = ts.createLanguageService(host, registry);
  }
  has(rel: string) { return this.files.has(resolve(this.root, rel)); }
  /** `null` deletes the file in the overlay. */
  set(rel: string, text: string | null) {
    const abs = resolve(this.root, rel);
    this.overlay.set(abs, text);
    if (text === null) this.files.delete(abs); else if (isSourcePath(rel)) this.files.add(abs);
    this.versions.set(abs, (this.versions.get(abs) ?? 0) + 1);
  }
  /** Forgets an override so the file on disk (or the given earlier override) is used again. */
  restore(rel: string, previous: string | null | undefined) {
    const abs = resolve(this.root, rel);
    if (previous === undefined) { this.overlay.delete(abs); if (existsSync(abs) && this.project.files.includes(rel)) this.files.add(abs); else this.files.delete(abs); this.versions.set(abs, (this.versions.get(abs) ?? 0) + 1); }
    else this.set(rel, previous);
  }
  program() { return this.ls.getProgram()!; }
}

/**
 * The checker prints union members in the order it happened to create them, so the same type can print
 * differently after an incremental update. Sort them before the text is hashed or shown.
 */
export function canonicalType(printed: string): string {
  const prefix = "type __T = ";
  const sf = ts.createSourceFile("t.ts", prefix + printed + ";", ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const statement = sf.statements[0];
  if (!statement || !ts.isTypeAliasDeclaration(statement) || (sf as unknown as { parseDiagnostics: unknown[] }).parseDiagnostics.length) return printed;
  const print = (n: ts.Node): string => {
    if (ts.isUnionTypeNode(n)) return n.types.map(print).sort().join(" | ");
    let out = "", at = n.getStart(sf);
    ts.forEachChild(n, (child) => { out += sf.text.slice(at, child.getStart(sf)) + print(child); at = child.getEnd(); });
    return out + sf.text.slice(at, n.getEnd());
  };
  return print(statement.type);
}

export const parse = (file: string, text: string) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
export const syntaxErrors = (file: string, text: string): readonly ts.Diagnostic[] => (parse(file, text) as unknown as { parseDiagnostics: ts.Diagnostic[] }).parseDiagnostics;
