/**
 * Repo map: per-file facts from the compiler, assembled into the RepoMap schema.
 * Facts are cached by content hash. An edit recomputes the changed files; if a file's export surface changed,
 * also every file that imports it, directly or transitively. Added or removed files force a full rebuild.
 */
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { MapEdge, MapNode, RepoMap } from "@repo/schema";
import { canonicalType, isSourcePath, loadProjects, Service, toRel, ts, walkRepo, type ProjectConfig } from "@repo/ts";

export const sha = (s: string) => createHash("sha256").update(s).digest("hex");
type Symbol_ = { node: MapNode; surface: string; typeDeps: string[] };
export type FileFacts = { file: string; hash: string; global: boolean; imports: string[]; symbols: Symbol_[]; edges: MapEdge[]; unseen: RepoMap["unseen"]; exportSurface: string };
export type MapState = { root: string; projects: ProjectConfig[]; services: Service[]; owner: Map<string, number>; facts: Map<string, FileFacts> };

const declName = (n: ts.Node): string | undefined => {
  if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isEnumDeclaration(n) || ts.isMethodDeclaration(n) || ts.isVariableDeclaration(n)) && n.name && ts.isIdentifier(n.name)) return n.name.text;
  return undefined;
};

/** Mapped declarations: top level ones, plus methods of top level classes. */
function declarations(sf: ts.SourceFile): { node: ts.Node; name: string; qualified: string }[] {
  const out: { node: ts.Node; name: string; qualified: string }[] = [];
  const push = (node: ts.Node, prefix = "") => { const name = declName(node); if (name) out.push({ node, name, qualified: prefix + name }); };
  for (const s of sf.statements) {
    if (ts.isVariableStatement(s)) s.declarationList.declarations.forEach((d) => push(d));
    else {
      push(s);
      if (ts.isClassDeclaration(s) && s.name) s.members.forEach((m) => ts.isMethodDeclaration(m) && push(m, `${s.name!.text}.`));
    }
  }
  return out;
}

const symbolKind = (n: ts.Node, name: string, tsx: boolean): NonNullable<MapNode["symbolKind"]> =>
  ts.isClassDeclaration(n) ? "class" : ts.isInterfaceDeclaration(n) ? "iface" : ts.isTypeAliasDeclaration(n) ? "type" : ts.isEnumDeclaration(n) ? "enum" : ts.isMethodDeclaration(n) ? "method"
  : tsx && /^[A-Z]/.test(name) ? "component" : ts.isFunctionDeclaration(n) || (ts.isVariableDeclaration(n) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) ? "fn" : "var";

const MAX_TYPE_DEPTH = 12;
const MAX_TYPES_VISITED = 3_000;
export const fileId = (rel: string) => `file:${rel}`;
export const symbolId = (rel: string, qualified: string) => `sym:${rel}#${qualified}`;

function extract(state: MapState, rel: string): FileFacts {
  const service = state.services[state.owner.get(rel)!]!;
  const program = service.program();
  const checker = program.getTypeChecker();
  const sf = program.getSourceFile(join(state.root, rel))!;
  const tsx = rel.endsWith(".tsx");

  const isRepoFile = (fileName: string) => { const r = toRel(state.root, fileName); return !r.startsWith("..") && !r.split("/").includes("node_modules"); };

  /** Stable id for the repo declaration a node refers to, or undefined for locals and externals. */
  const idOf = (ref: ts.Node): string | undefined => {
    let s = checker.getSymbolAtLocation(ref);
    if (s && s.flags & ts.SymbolFlags.Alias) s = checker.getAliasedSymbol(s);
    return idOfSymbol(s);
  };
  const idOfSymbol = (s: ts.Symbol | undefined): string | undefined => {
    const d = s?.declarations?.[0];
    if (!d) return undefined;
    const target = toRel(state.root, d.getSourceFile().fileName);
    if (target.startsWith("..") || !isSourcePath(target)) return undefined;
    const name = declName(d);
    if (!name) return undefined;
    const topLevel = ts.isSourceFile(d.parent) || (ts.isVariableDeclaration(d) && ts.isSourceFile(d.parent.parent.parent));
    if (topLevel) return symbolId(target, name);
    if (ts.isMethodDeclaration(d) && ts.isClassDeclaration(d.parent) && d.parent.name && ts.isSourceFile(d.parent.parent)) return symbolId(target, `${d.parent.name.text}.${name}`);
    return undefined;
  };

  /**
   * Repo declarations reachable from a type. A named repo declaration ends the walk, because its own hash
   * already covers what is inside it. Anonymous shapes are walked; for library types only the type arguments are.
   */
  const reachable = (root: ts.Type, at: ts.Node): { deps: string[]; truncated: boolean } => {
    const deps: string[] = [];
    const seen = new Set<ts.Type>();
    let truncated = false;
    const walk = (t: ts.Type, depth: number) => {
      if (seen.has(t)) return;
      if (depth > MAX_TYPE_DEPTH || seen.size > MAX_TYPES_VISITED) { truncated = true; return; }
      seen.add(t);
      t.aliasTypeArguments?.forEach((a) => walk(a, depth + 1));
      if (t.flags & ts.TypeFlags.Object && (t as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) checker.getTypeArguments(t as ts.TypeReference).forEach((a) => walk(a, depth + 1));
      const named = idOfSymbol(t.aliasSymbol) ?? idOfSymbol(t.getSymbol());
      if (named) { deps.push(named); if (depth > 0) return; }
      if (t.isUnionOrIntersection()) { t.types.forEach((x) => walk(x, depth + 1)); return; }
      const declaration = t.getSymbol()?.declarations?.[0];
      if (declaration && !isRepoFile(declaration.getSourceFile().fileName)) return;
      for (const signature of [...t.getCallSignatures(), ...t.getConstructSignatures()]) {
        walk(signature.getReturnType(), depth + 1);
        for (const parameter of signature.getParameters()) walk(checker.getTypeOfSymbolAtLocation(parameter, at), depth + 1);
      }
      if (t.flags & ts.TypeFlags.Object) {
        for (const property of t.getProperties()) walk(checker.getTypeOfSymbolAtLocation(property, at), depth + 1);
        for (const index of checker.getIndexInfosOfType(t)) walk(index.type, depth + 1);
      }
    };
    walk(root, 0);
    return { deps, truncated };
  };

  const symbols: Symbol_[] = [];
  const edges: MapEdge[] = [];
  const unseen: RepoMap["unseen"] = [];
  const imports = new Set<string>();
  const exported = new Set((checker.getSymbolAtLocation(sf) ? checker.getExportsOfModule(checker.getSymbolAtLocation(sf)!) : []).map((s) => s.name));
  const edge = (from: string, to: string, kind: MapEdge["kind"], at: ts.Node) => edges.push({ from, to, kind, origin: { type: "compiler" }, site: { start: at.getStart(sf), end: at.getEnd() } });

  for (const { node, name, qualified } of declarations(sf)) {
    const id = symbolId(rel, qualified);
    const sym = checker.getSymbolAtLocation((node as ts.NamedDeclaration).name!);
    const typeDeps = new Set<string>();
    let typeText = "";
    let truncated = false;
    if (sym && !ts.isInterfaceDeclaration(node) && !ts.isTypeAliasDeclaration(node)) {
      const type = checker.getTypeOfSymbolAtLocation(sym, node);
      typeText = canonicalType(checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation));
      // Inferred types reference symbols that never appear in the source text, at any depth.
      const found = reachable(type, node);
      for (const d of found.deps) if (d !== id) typeDeps.add(d);
      truncated = found.truncated;
    }
    // Header = declaration text without function bodies and initialisers.
    let header = node.getText(sf);
    const body = (node as ts.FunctionDeclaration).body ?? (ts.isVariableDeclaration(node) ? node.initializer : undefined);
    if (body) header = header.slice(0, body.getStart(sf) - node.getStart(sf));
    if (ts.isClassDeclaration(node)) header = node.members.map((m) => (m as ts.MethodDeclaration).body ? m.getText(sf).slice(0, (m as ts.MethodDeclaration).body!.getStart(sf) - m.getStart(sf)) : m.getText(sf)).join(";");
    const visitTypes = (n: ts.Node) => {
      if (ts.isTypeReferenceNode(n) || ts.isExpressionWithTypeArguments(n)) {
        const target = idOf(ts.isTypeReferenceNode(n) ? n.typeName : n.expression);
        if (target && target !== id) { typeDeps.add(target); edge(id, target, "typeUses", n); }
      }
      ts.forEachChild(n, visitTypes);
    };
    visitTypes(node);
    if (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node))
      for (const clause of node.heritageClauses ?? []) for (const t of clause.types) { const target = idOf(t.expression); if (target) edge(id, target, clause.token === ts.SyntaxKind.ExtendsKeyword ? "extends" : "implements", t); }
    // A walk that hit its limit cannot prove anything is unchanged, so it is marked for conservative invalidation.
    const surface = `${header.replace(/\s+/g, " ")}\n${typeText}${truncated ? "\n!truncated" : ""}`;
    const isExported = exported.has(name) || (qualified.includes(".") && exported.has(qualified.split(".")[0]!));
    symbols.push({
      surface, typeDeps: [...typeDeps].sort(),
      node: { id, kind: "symbol", name: qualified, file: rel, span: { start: node.getStart(sf), end: node.getEnd() }, symbolKind: symbolKind(node, name, tsx), exported: isExported,
        signature: (typeText && !ts.isClassDeclaration(node) ? `${qualified}: ${typeText}` : header.replace(/\s+/g, " ").replace(/^(export )?(default )?(declare )?(type|interface|class|enum) /, "")).slice(0, 200), contentHash: sha(node.getText(sf)), parent: fileId(rel) },
    });
  }

  const owners = symbols.map((s) => s.node);
  const ownerOf = (pos: number) => owners.filter((o) => o.span!.start <= pos && pos < o.span!.end).sort((a, b) => a.span!.end - a.span!.start - (b.span!.end - b.span!.start))[0]?.id ?? fileId(rel);
  const seen = new Set<string>();
  const visit = (n: ts.Node) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
      const resolved = ts.resolveModuleName(n.moduleSpecifier.text, sf.fileName, program.getCompilerOptions(), ts.sys).resolvedModule?.resolvedFileName;
      const target = resolved ? toRel(state.root, resolved) : undefined;
      const local = target && !target.startsWith("..") && !target.includes("node_modules/") ? target : undefined;
      if (local) imports.add(local);
      edge(fileId(rel), local ? fileId(local) : `external:${n.moduleSpecifier.text}`, ts.isImportDeclaration(n) ? "imports" : "reexports", n);
      return;
    }
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && !ts.isStringLiteral(n.arguments[0]!)) unseen.push({ kind: "dynamicImport", file: rel, note: "import() with a non-literal specifier" });
    if (ts.isElementAccessExpression(n) && !ts.isStringLiteralLike(n.argumentExpression) && !ts.isNumericLiteral(n.argumentExpression) && !seen.has("computed")) { seen.add("computed"); unseen.push({ kind: "computedAccess", file: rel, note: "computed member access: targets unknown" }); }
    let kind: MapEdge["kind"] | undefined, ref: ts.Node | undefined;
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) { kind = "calls"; ref = ts.isPropertyAccessExpression(n.expression) ? n.expression.name : n.expression; }
    else if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && /^[A-Z]|\./.test(n.tagName.getText(sf))) { kind = "jsxUses"; ref = ts.isPropertyAccessExpression(n.tagName) ? n.tagName.name : n.tagName; }
    else if (ts.isIdentifier(n) && !(n.parent && "name" in n.parent && n.parent.name === n) && !ts.isTypeReferenceNode(n.parent)) { kind = "references"; ref = n; }
    if (kind && ref) {
      const from = ownerOf(n.getStart(sf)), to = idOf(ref);
      if (to && to !== from && !seen.has(`${kind}|${from}|${to}`)) { seen.add(`${kind}|${from}|${to}`); edge(from, to, kind, n); }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  for (const s of symbols) if (s.node.exported) edges.push({ from: fileId(rel), to: s.node.id, kind: "exports", origin: { type: "compiler" } });
  const global = !ts.isExternalModule(sf) || sf.statements.some((s) => ts.isModuleDeclaration(s) && (s.flags & ts.NodeFlags.GlobalAugmentation || ts.isStringLiteral(s.name)));
  const reexports = sf.statements.filter(ts.isExportDeclaration).map((s) => s.getText(sf)).join(";");
  return { file: rel, hash: sha(sf.text), global, imports: [...imports].sort(), symbols, edges, unseen,
    exportSurface: sha([...symbols.filter((s) => s.node.exported).map((s) => `${s.node.name}|${s.surface}`), reexports, [...exported].sort().join()].join("\n")) };
}

export function buildMap(rootPath: string): MapState {
  const root = realpathSync(rootPath);
  const projects = loadProjects(root);
  const registry = ts.createDocumentRegistry();
  const owner = new Map<string, number>();
  // The most specific (deepest) tsconfig owns a file.
  const order = projects.map((_, i) => i).sort((a, b) => projects[b]!.tsconfig.split("/").length - projects[a]!.tsconfig.split("/").length);
  for (const i of order) for (const f of projects[i]!.files) if (!owner.has(f)) owner.set(f, i);
  const state: MapState = { root, projects, services: projects.map((p) => new Service(root, p, registry)), owner, facts: new Map() };
  for (const f of [...owner.keys()].sort()) state.facts.set(f, extract(state, f));
  return state;
}

/** Returns the updated state and which files were re-extracted. `changed` are repo-relative paths already written to disk. */
export function updateMap(state: MapState, changed: string[]): { state: MapState; recomputed: string[]; full: boolean } {
  const onDisk = new Set(walkRepo(state.root, isSourcePath));
  const needsFull = onDisk.size !== state.owner.size || [...onDisk].some((f) => !state.owner.has(f)) || changed.some((f) => /(tsconfig[^/]*|package)\.json$/.test(f) || (!isSourcePath(f) && /\.tsx?$/.test(f)));
  const full = () => { const s = buildMap(state.root); return { state: s, recomputed: [...s.facts.keys()], full: true }; };
  if (needsFull) return full();
  const dirty = changed.filter((f) => state.facts.has(f));
  for (const f of dirty) { const text = readFileSync(join(state.root, f), "utf8"); for (const s of state.services) if (s.has(f)) s.set(f, text); }
  const importers = new Map<string, string[]>();
  for (const facts of state.facts.values()) for (const i of facts.imports) importers.set(i, [...(importers.get(i) ?? []), facts.file]);
  // Early cutoff happens only at the edited files. Once an edited file's export surface changes, its whole
  // reverse-import closure is recomputed: a dependent's printed type can stay equal while the shape behind it changed.
  const done = new Set<string>();
  const queue = dirty.map((file) => ({ file, edited: true }));
  while (queue.length) {
    const { file, edited } = queue.shift()!;
    if (done.has(file)) continue;
    done.add(file);
    const before = state.facts.get(file)!;
    const after = extract(state, file);
    if (before.global || after.global) return full();
    state.facts.set(file, after);
    if (!edited || before.exportSurface !== after.exportSurface) queue.push(...(importers.get(file) ?? []).map((f) => ({ file: f, edited: false })));
  }
  return { state, recomputed: [...done].sort(), full: false };
}

/** Merkle hash over each symbol's type surface and the surfaces it references; cycles hash as one group. */
export function interfaceHashes(facts: Iterable<FileFacts>): Map<string, string> {
  const list = [...facts];
  const everything = sha(list.map((f) => `${f.file}:${f.hash}`).sort().join("\n"));
  const nodes = new Map<string, Symbol_>();
  for (const f of list) for (const s of f.symbols) nodes.set(s.node.id, s.surface.endsWith("!truncated") ? { ...s, surface: `${s.surface}\n${everything}` } : s);
  const index = new Map<string, number>(), low = new Map<string, number>(), onStack = new Set<string>();
  const stack: string[] = [];
  const out = new Map<string, string>();
  let counter = 0;
  const strong = (v: string) => {
    index.set(v, counter); low.set(v, counter++); stack.push(v); onStack.add(v);
    for (const w of nodes.get(v)!.typeDeps) {
      if (!nodes.has(w)) continue;
      if (!index.has(w)) { strong(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)); }
      else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) !== index.get(v)) return;
    const group: string[] = [];
    let w: string;
    do { w = stack.pop()!; onStack.delete(w); group.push(w); } while (w !== v);
    group.sort();
    const members = new Set(group);
    const outside = group.flatMap((g) => nodes.get(g)!.typeDeps).filter((d) => !members.has(d)).map((d) => `${d}=${out.get(d) ?? "?"}`).sort();
    const combined = sha([...group.map((g) => `${g}\n${nodes.get(g)!.surface}`), ...outside].join("\n"));
    for (const g of group) out.set(g, sha(`${g}\n${combined}`));
  };
  for (const v of [...nodes.keys()].sort()) if (!index.has(v)) strong(v);
  return out;
}

export function toRepoMap(state: MapState): RepoMap {
  const facts = [...state.facts.values()].sort((a, b) => a.file.localeCompare(b.file));
  const hashes = interfaceHashes(facts);
  const packages = walkRepo(state.root, (r) => /(^|\/)package\.json$/.test(r)).map((r) => ({ dir: r.slice(0, -"package.json".length).replace(/\/$/, ""), text: readFileSync(join(state.root, r), "utf8") }));
  const nameOf = (p: { dir: string; text: string }) => { try { return String(JSON.parse(p.text).name ?? (p.dir || ".")); } catch { return p.dir || "."; } };
  const packageNodes: MapNode[] = packages.map((p) => ({ id: `pkg:${p.dir || "."}`, kind: "package", name: nameOf(p), contentHash: sha(p.text) }));
  const packageOf = (file: string) => packages.filter((p) => p.dir === "" || file.startsWith(`${p.dir}/`)).sort((a, b) => b.dir.length - a.dir.length)[0];
  const nodes: MapNode[] = [...packageNodes];
  const edges: MapEdge[] = [];
  for (const f of facts) {
    const pkg = packageOf(f.file);
    nodes.push({ id: fileId(f.file), kind: "file", name: f.file, file: f.file, contentHash: f.hash, ...(pkg ? { parent: `pkg:${pkg.dir || "."}` } : {}) });
    for (const s of f.symbols) { nodes.push({ ...s.node, interfaceHash: hashes.get(s.node.id)! }); edges.push({ from: fileId(f.file), to: s.node.id, kind: "contains", origin: { type: "compiler" } }); }
    edges.push(...f.edges);
  }
  const key = (e: MapEdge) => `${e.from}|${e.kind}|${e.to}|${e.site?.start ?? -1}`;
  return {
    schemaVersion: 1, tsVersion: ts.version, projects: state.projects.map((p) => p.tsconfig).filter(Boolean).sort(),
    repoState: sha(facts.map((f) => `${f.file}:${f.hash}`).join("\n")),
    nodes: nodes.sort((a, b) => a.id.localeCompare(b.id)), edges: edges.sort((a, b) => key(a).localeCompare(key(b))),
    unseen: [...facts.flatMap((f) => f.unseen), { kind: "stringReference", file: ".", note: "names used inside strings are not linked" }, { kind: "runtimeWiring", file: ".", note: "framework and runtime registration is not followed without a resolver" }],
  };
}
