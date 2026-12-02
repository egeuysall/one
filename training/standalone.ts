// Picks functions that stand on their own: everything the body uses is an input, a local, or part of the language.
// That is what `acts` has to write. In whole projects most functions call helpers from elsewhere, and a model that
// learned mostly from those tends to answer `greeting(text)` with a call to `greeting(text)`.
import ts from "typescript";

/** Names a function may use without declaring them. No I/O, timers, network, DOM or host globals. */
export const LANGUAGE = new Set(["Array", "BigInt", "Boolean", "Date", "Error", "Infinity", "Intl", "JSON", "Map", "Math", "NaN", "Number", "Object", "Promise", "RangeError", "RegExp", "Set", "String", "Symbol", "TypeError", "URL", "URLSearchParams", "WeakMap", "WeakSet", "decodeURIComponent", "encodeURIComponent", "isFinite", "isNaN", "parseFloat", "parseInt", "structuredClone", "undefined", "arguments"]);

/** Names the code reads that it does not declare itself. Property names and type names are not reads. */
export function outsideNames(fn: ts.FunctionLikeDeclaration): string[] {
  const declared = new Set<string>(), used = new Set<string>();
  // Not called `declare`: Bun takes a statement that starts with that word for a type declaration and drops it.
  const bindNames = (name: ts.BindingName) => {
    if (ts.isIdentifier(name)) declared.add(name.text);
    else for (const e of name.elements) if (ts.isBindingElement(e)) bindNames(e.name);
  };
  const visit = (n: ts.Node) => {
    if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return;
    if ((ts.isParameter(n) || ts.isVariableDeclaration(n)) && n.name) bindNames(n.name);
    if ((ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isClassDeclaration(n)) && n.name && n !== fn) declared.add(n.name.text);
    if (ts.isIdentifier(n)) {
      const p = n.parent;
      const isName = (ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n)
        || ((ts.isParameter(p) || ts.isVariableDeclaration(p) || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isMethodDeclaration(p)) && p.name === n)
        || (ts.isBindingElement(p) && (p.name === n || p.propertyName === n)) || ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p);
      if (!isName) used.add(n.text);
      return;
    }
    n.forEachChild(visit);
  };
  for (const p of fn.parameters) visit(p);
  if (fn.body) visit(fn.body);
  return [...used].filter((name) => !declared.has(name));
}

export type Row = { name: string; text: string };

/**
 * The same code written the way `acts` asks: a `function` declaration. Arrow constants are converted, and so are class
 * methods that never use `this` or `super`. `from` is where the doc comment sits in the original text.
 */
function rewrite(node: ts.Statement, source: ts.SourceFile): { code: string; from: number } | null {
  if (ts.isFunctionDeclaration(node)) return { code: node.getText(source), from: node.pos };
  const text = (n: ts.Node) => n.getText(source);
  const build = (name: string, fn: ts.ArrowFunction | ts.FunctionExpression | ts.MethodDeclaration, from: number) => {
    if (!fn.body) return null;
    const isAsync = fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) ? "async " : "";
    const generics = fn.typeParameters ? `<${fn.typeParameters.map(text).join(", ")}>` : "";
    const body = ts.isBlock(fn.body) ? text(fn.body) : `{\n  return ${text(fn.body)};\n}`;
    const star = "asteriskToken" in fn && fn.asteriskToken ? "*" : "";
    return { code: `export ${isAsync}function${star} ${name}${generics}(${fn.parameters.map(text).join(", ")})${fn.type ? `: ${text(fn.type)}` : ""} ${body}`, from };
  };
  if (ts.isVariableStatement(node)) {
    const [only, ...more] = node.declarationList.declarations;
    const value = only?.initializer;
    // A typed constant takes its input types from that annotation, which a function declaration would lose.
    if (!only || more.length || !ts.isIdentifier(only.name) || only.type || !value || !(ts.isArrowFunction(value) || ts.isFunctionExpression(value))) return null;
    return build(only.name.text, value, node.pos);
  }
  if (ts.isClassDeclaration(node)) {
    const [method, ...more] = node.members;
    if (!method || more.length || !ts.isMethodDeclaration(method) || !ts.isIdentifier(method.name) || method.questionToken) return null;
    let usesObject = false;
    const look = (n: ts.Node) => { if (n.kind === ts.SyntaxKind.ThisKeyword || n.kind === ts.SyntaxKind.SuperKeyword) usesObject = true; n.forEachChild(look); };
    look(method);
    return usesObject ? null : build(method.name.text, method, method.pos);
  }
  return null;
}

/**
 * A documented top-level function as `acts` would ask for it: the comment, then `export function`, with no path,
 * imports or helpers around it. Null when it needs anything from outside, calls itself, or is long.
 */
export function standalone(example: string, limit = 700): Row | null {
  const original = ts.createSourceFile("x.ts", example, ts.ScriptTarget.Latest, true);
  const final = original.statements.at(-1);
  if (!final) return null;
  const asFunction = rewrite(final, original);
  if (!asFunction) return null;
  const source = ts.createSourceFile("y.ts", asFunction.code, ts.ScriptTarget.Latest, true);
  const last = source.statements.at(-1);
  if (!last || !ts.isFunctionDeclaration(last) || !last.name || !last.body) return null;
  const name = last.name.text;
  const outside = outsideNames(last);
  if (outside.some((used) => !LANGUAGE.has(used))) return null;
  // Types made up elsewhere cannot be named in a request, so the inputs and result must be built from plain ones.
  let foreign = false;
  const types = (n: ts.Node) => {
    if (ts.isTypeReferenceNode(n) && !(ts.isIdentifier(n.typeName) && (LANGUAGE.has(n.typeName.text) || /^(T|K|V|U|Record|Partial|Readonly|ReadonlyArray|Pick|Omit)$/.test(n.typeName.text)))) foreign = true;
    n.forEachChild(types);
  };
  types(last);
  if (foreign) return null;
  const comment = (ts.getLeadingCommentRanges(example, asFunction.from) ?? []).filter((r) => example.startsWith("/**", r.pos)).at(-1);
  if (!comment) return null;
  const code = last.getText(source);
  const text = `${example.slice(comment.pos, comment.end).replace(/\n\s+\*/g, "\n *")}\n${/^export\s/.test(code) ? "" : "export "}${code.replace(/^export\s+default\s+/, "export ")}\n`;
  return text.length > limit * 4 || last.body.statements.length === 0 ? null : { name, text };
}
