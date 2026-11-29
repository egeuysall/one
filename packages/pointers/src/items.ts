/** Everything in a source file that can be pointed at, plus formatting-insensitive structural hashes. */
import { createHash } from "node:crypto";
import { parse, ts } from "@repo/ts";

export type Kind = "symbol" | "node" | "prop" | "item" | "file";
export type Item = {
  kind: Kind;
  syntax: string;
  start: number;
  end: number;
  hash: string;
  /** Labels of enclosing items, outermost first. Contains no ordinals. */
  ancestry: string;
  name: string | undefined;
  parent: number;
  /** Index (into the item list) of the enclosing top-level statement, or -1 for the file itself. */
  top: number;
  node: ts.Node;
};

const digest = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 24);

/** Structure of a subtree, ignoring what a formatter may change: quotes, `;`, `,`, redundant parentheses, JSX indentation. */
export function structuralHasher(sf: ts.SourceFile) {
  const cache = new Map<ts.Node, string>();
  const hash = (n: ts.Node): string => {
    const hit = cache.get(n);
    if (hit !== undefined) return hit;
    let out: string;
    if (ts.isParenthesizedExpression(n) || ts.isParenthesizedTypeNode(n)) out = hash(ts.isParenthesizedExpression(n) ? n.expression : n.type);
    else if (ts.isJsxText(n)) out = digest(`jsxtext:${jsxText(sf.text.slice(n.pos, n.end))}`);
    else if (ts.isStringLiteralLike(n)) out = digest(`${n.kind === ts.SyntaxKind.StringLiteral ? "s" : n.kind}:${n.text}`);
    else if (n.kind === ts.SyntaxKind.SyntaxList && (ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent))) {
      // JSX children: adjacent text and `{" "}` are one run of text, with whitespace runs collapsed.
      const parts: string[] = [];
      let text = "";
      const flush = () => { const t = text.replace(/\s+/g, " "); if (t) parts.push(digest(`jsxtext:${t}`)); text = ""; };
      for (const c of n.getChildren(sf)) {
        if (ts.isJsxText(c)) text += jsxText(sf.text.slice(c.pos, c.end));
        else if (isSpaceExpression(c)) text += (c as ts.JsxExpression & { expression: ts.StringLiteral }).expression.text;
        else { flush(); parts.push(hash(c)); }
      }
      flush();
      out = digest(`jsxchildren:${parts.join()}`);
    } else {
      const parts: string[] = [];
      for (const c of n.getChildren(sf)) {
        const k = c.kind;
        if (k === ts.SyntaxKind.SemicolonToken || k === ts.SyntaxKind.CommaToken || k === ts.SyntaxKind.EndOfFileToken || k === ts.SyntaxKind.JSDoc || k === ts.SyntaxKind.EmptyStatement) continue;
        if (ts.isArrowFunction(n) && (k === ts.SyntaxKind.OpenParenToken || k === ts.SyntaxKind.CloseParenToken)) continue;
        // A leading `|` or `&` in a multi-line union is formatting.
        if ((k === ts.SyntaxKind.BarToken || k === ts.SyntaxKind.AmpersandToken) && (ts.isUnionTypeNode(n.parent) || ts.isIntersectionTypeNode(n.parent)) && c === n.getChildren(sf)[0]) continue;
        if (k === ts.SyntaxKind.SyntaxList && c.getChildCount(sf) === 0) continue;
        parts.push(hash(c));
      }
      out = digest(`${n.kind}:${parts.length ? parts.join() : n.getText(sf)}`);
    }
    cache.set(n, out);
    return out;
  };
  return hash;
}

const isSpaceExpression = (n: ts.Node) => ts.isJsxExpression(n) && !!n.expression && ts.isStringLiteral(n.expression) && /^\s+$/.test(n.expression.text);

/** A name that does not change with formatting. */
const stableName = (n: ts.PropertyName | ts.Expression): string =>
  ts.isIdentifier(n) || ts.isStringLiteralLike(n) || ts.isPrivateIdentifier(n) || ts.isNumericLiteral(n) ? n.text : ts.isPropertyAccessExpression(n) ? n.name.text : ts.SyntaxKind[n.kind];

/** React's whitespace rule: lines are trimmed and blank lines dropped; same-line spaces are kept. */
const jsxText = (raw: string) => {
  const lines = raw.split(/\r?\n/);
  return lines.map((l, i) => (i > 0 ? l.replace(/^\s+/, "") : l)).map((l, i) => (i < lines.length - 1 ? l.replace(/\s+$/, "") : l)).filter(Boolean).join(" ");
};

const CLASS_HELPERS = new Set(["cn", "clsx", "twMerge", "classNames", "cva"]);

/** String literals that hold class lists, following only the supported shapes. */
function classLiterals(e: ts.Expression, out: ts.Node[]): void {
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) out.push(e);
  else if (ts.isTemplateExpression(e)) { out.push(e.head, ...e.templateSpans.map((s) => s.literal)); }
  else if (ts.isParenthesizedExpression(e)) classLiterals(e.expression, out);
  else if (ts.isConditionalExpression(e)) { classLiterals(e.whenTrue, out); classLiterals(e.whenFalse, out); }
  else if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) classLiterals(e.right, out);
  else if (ts.isArrayLiteralExpression(e)) e.elements.forEach((x) => classLiterals(x, out));
  else if (ts.isObjectLiteralExpression(e)) for (const p of e.properties) { if (ts.isPropertyAssignment(p) && ts.isStringLiteral(p.name)) out.push(p.name); }
}
/** cva(base, { variants: { group: { name: classes } } }) : the values, not the keys, are class lists. */
function cvaLiterals(call: ts.CallExpression, out: ts.Node[]) {
  if (call.arguments[0]) classLiterals(call.arguments[0], out);
  const config = call.arguments[1];
  const prop = (o: ts.Expression | undefined, name: string) => (o && ts.isObjectLiteralExpression(o) ? o.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText() === name)?.initializer : undefined);
  const variants = prop(config, "variants");
  if (variants && ts.isObjectLiteralExpression(variants))
    for (const group of variants.properties)
      if (ts.isPropertyAssignment(group) && ts.isObjectLiteralExpression(group.initializer))
        for (const v of group.initializer.properties) if (ts.isPropertyAssignment(v)) classLiterals(v.initializer, out);
}

/** Class tokens inside one literal. In template parts, tokens touching `${}` are unsupported and skipped. */
export function classTokens(sf: ts.SourceFile, literal: ts.Node): { start: number; end: number; text: string }[] {
  const raw = literal.getText(sf);
  if (raw.includes("\\")) return [];
  const k = literal.kind;
  const open = k === ts.SyntaxKind.TemplateMiddle || k === ts.SyntaxKind.TemplateTail;
  const close = k === ts.SyntaxKind.TemplateHead || k === ts.SyntaxKind.TemplateMiddle;
  const from = 1, to = raw.length - (close ? 2 : 1);
  const body = raw.slice(from, to);
  return [...body.matchAll(/\S+/g)]
    .filter((m) => !(open && m.index === 0) && !(close && m.index + m[0].length === body.length))
    .map((m) => ({ start: literal.getStart(sf) + from + m.index, end: literal.getStart(sf) + from + m.index + m[0].length, text: m[0] }));
}

const isDeclaration = (n: ts.Node) => ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isEnumDeclaration(n) || ts.isMethodDeclaration(n) || ts.isVariableDeclaration(n);

function classify(n: ts.Node, sf: ts.SourceFile): { kind: Kind; name?: string } | undefined {
  if (isDeclaration(n)) { const name = (n as ts.NamedDeclaration).name; return name && ts.isIdentifier(name) ? { kind: "symbol", name: name.text } : { kind: "node" }; }
  if (ts.isJsxAttribute(n)) return { kind: "prop", name: n.name.getText(sf) };
  if (ts.isJsxElement(n)) return { kind: "node", name: n.openingElement.tagName.getText(sf) };
  if (ts.isJsxSelfClosingElement(n)) return { kind: "node", name: n.tagName.getText(sf) };
  if (ts.isJsxFragment(n) || ts.isBlock(n)) return { kind: "node" };
  if (ts.isPropertyAssignment(n) || ts.isPropertySignature(n)) return { kind: "prop", name: stableName(n.name) };
  if (ts.isCallExpression(n)) return { kind: "node", name: stableName(n.expression) };
  if (isSpaceExpression(n) || ts.isEmptyStatement(n)) return undefined;
  if (ts.isJsxExpression(n)) return { kind: "node" };
  if (ts.isStatement(n) || ts.isClassElement(n) || ts.isTypeElement(n) || ts.isParameter(n) || ts.isImportSpecifier(n)) return { kind: "node" };
  return undefined;
}

/** Items in document order. Index 0 is the file. */
export function itemsOf(file: string, text: string): { sf: ts.SourceFile; items: Item[]; fileHash: string } {
  if (!/\.[cm]?[tj]sx?$/.test(file)) {
    // Other files (JSON, YAML, ...) have a file handle only and are edited as text.
    const sf = parse("plain.ts", "");
    return { sf, items: [{ kind: "file", syntax: "SourceFile", start: 0, end: text.length, hash: digest(`text:${text}`), ancestry: "", name: undefined, parent: -1, top: -1, node: sf }], fileHash: digest(`text:${text}`) };
  }
  const sf = parse(file, text);
  const hash = structuralHasher(sf);
  const items: Item[] = [{ kind: "file", syntax: "SourceFile", start: 0, end: text.length, hash: hash(sf), ancestry: "", name: undefined, parent: -1, top: -1, node: sf }];
  const classHolders = new Set<ts.Node>();
  const visit = (n: ts.Node, parent: number) => {
    if (ts.isJsxAttribute(n) && /^(className|class)$/.test(n.name.getText(sf)) && n.initializer) {
      const found: ts.Node[] = [];
      if (ts.isStringLiteral(n.initializer)) found.push(n.initializer);
      else if (ts.isJsxExpression(n.initializer) && n.initializer.expression) classLiterals(n.initializer.expression, found);
      found.forEach((f) => classHolders.add(f));
    }
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && CLASS_HELPERS.has(n.expression.text)) {
      const found: ts.Node[] = [];
      if (n.expression.text === "cva") cvaLiterals(n, found);
      else n.arguments.forEach((a) => classLiterals(a, found));
      found.forEach((f) => classHolders.add(f));
    }
    let own = parent;
    const push = (item: Omit<Item, "parent" | "top" | "ancestry">, under: number) => {
      const p = items[under]!;
      const index = items.length;
      items.push({ ...item, parent: under, top: under === 0 ? index : p.top, ancestry: under === 0 ? "" : `${p.ancestry}/${p.syntax}:${p.name ?? ""}` });
      return index;
    };
    const c = classify(n, sf);
    if (c) own = push({ kind: c.kind, name: c.name, syntax: ts.SyntaxKind[n.kind], start: n.getStart(sf), end: n.getEnd(), hash: hash(n), node: n }, parent);
    if (classHolders.has(n)) {
      const holder = push({ kind: "node", name: undefined, syntax: "ClassString", start: n.getStart(sf), end: n.getEnd(), hash: hash(n), node: n }, own);
      for (const t of classTokens(sf, n)) push({ kind: "item", name: t.text, syntax: "ClassItem", start: t.start, end: t.end, hash: digest(`class:${t.text}`), node: n }, holder);
    }
    ts.forEachChild(n, (child) => visit(child, own));
  };
  sf.statements.forEach((s) => visit(s, 0));
  return { sf, items, fileHash: items[0]!.hash };
}
