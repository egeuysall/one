// Ways of asking the writing model for the same function. It reads names and what comes before the first line,
// so each way changes only those. The function the user gets keeps its own signature. Plain code, no model.
import ts from "typescript";

type Param = { name: string; type: string; start: number; end: number };

/** The simple named parameters of a function's first line. */
export function paramsOf(head: string): Param[] {
  const source = ts.createSourceFile("h.ts", `${head}\n}`, ts.ScriptTarget.Latest, true);
  const fn = source.statements[0];
  if (!fn || !ts.isFunctionDeclaration(fn)) return [];
  return fn.parameters.flatMap((p) => (ts.isIdentifier(p.name) ? [{ name: p.name.text, type: p.type?.getText(source) ?? "", start: p.name.getStart(source), end: p.name.getEnd() }] : []));
}

const OTHER: Record<string, string> = { number: "x", string: "str", boolean: "value", "number[]": "arr", "string[]": "arr" };

/** Different input names: the ones this kind of code usually uses. Unchanged if they would clash. */
export function otherNames(head: string): { head: string; names: [string, string][] } {
  const params = paramsOf(head);
  const wanted = params.map((p, i) => (params.length === 1 ? (OTHER[p.type] ?? "input") : ("xyzuvw"[i] ?? p.name)));
  const names = params.map((p, i): [string, string] => [wanted[i]!, p.name]);
  if (!params.length || new Set(wanted).size !== wanted.length || wanted.some((w) => params.some((p) => p.name === w))) return { head, names: [] };
  let out = head;
  for (const [i, p] of [...params.entries()].reverse()) out = out.slice(0, p.start) + wanted[i]! + out.slice(p.end);
  return { head: out, names };
}

/** Identifiers that stand for a value or a declaration, not property names. */
function identifiers(source: ts.SourceFile): ts.Identifier[] {
  const out: ts.Identifier[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isIdentifier(n)) {
      const p = n.parent;
      if (!((ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n))) out.push(n);
    }
    ts.forEachChild(n, visit);
  };
  visit(source);
  return out;
}
const declares = (n: ts.Identifier) => (ts.isVariableDeclaration(n.parent) || ts.isParameter(n.parent) || ts.isFunctionDeclaration(n.parent) || ts.isBindingElement(n.parent)) && n.parent.name === n;

function replaceAt(code: string, found: ts.Identifier[], source: ts.SourceFile, to: (name: string) => string): string {
  return [...found].sort((a, b) => b.getStart(source) - a.getStart(source)).reduce((c, n) => c.slice(0, n.getStart(source)) + to(n.text) + c.slice(n.getEnd()), code);
}

/** Puts the user's input names back. `null` if the code already uses one of them for something else. */
export function renameBack(code: string, names: [string, string][]): string | null {
  const map = new Map(names);
  const source = ts.createSourceFile("c.ts", code, ts.ScriptTarget.Latest, true);
  const all = identifiers(source);
  const originals = new Set(map.values());
  if (all.some((n) => originals.has(n.text) && !map.has(n.text))) return null;
  return replaceAt(code, all.filter((n) => map.has(n.text)), source, (name) => map.get(name)!);
}

// Short names the model likes to use without declaring them.
const STRAY = /^[a-z]$|^(num|value|str|arr|input|text|values|items)$/;

/** A name the model used but never declared is swapped for each of the function's own inputs. */
export function bind(code: string, params: string[]): string[] {
  const source = ts.createSourceFile("c.ts", code, ts.ScriptTarget.Latest, true);
  const all = identifiers(source);
  const known = new Set([...params, ...all.filter(declares).map((n) => n.text)]);
  const stray = [...new Set(all.filter((n) => STRAY.test(n.text) && !known.has(n.text)).map((n) => n.text))].slice(0, 3);
  return stray.flatMap((s) => params.map((p) => replaceAt(code, all.filter((n) => n.text === s), source, () => p)));
}

export const PRIMER = "export function identity(value: unknown): unknown {\n  return value\n}\n\n";

/** `isPositive` becomes `is positive`: the only description available without anyone writing English. */
export const wordsOf = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase().trim();

const COMPARISONS = new Set([ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken, ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken]);

/**
 * For true/false functions the model often compares the right thing with the wrong number. This takes what it
 * compared (`total`, `text.length`) and tries it against the numbers in the description and the examples. Plain
 * code does the choosing here, so results from it are reported as such. Best choice first: the description's
 * numbers before the examples', and `>=` before the rest. With few examples several choices can pass.
 */
export function thresholds(candidates: string[], head: string, doc: string, calls: string[]): string[] {
  if (!/\)\s*:\s*boolean\s*\{\s*$/.test(head)) return [];
  const inputs = new Set(paramsOf(head).map((p) => p.name));
  const numbers = [...new Set([doc, ...calls].flatMap((text) => text.match(/(?<![\w.])-?\d+(?:\.\d+)?/g) ?? []))].slice(0, 8);
  const compared = new Set<string>();
  for (const code of candidates) {
    const source = ts.createSourceFile("c.ts", code, ts.ScriptTarget.Latest, true);
    const visit = (n: ts.Node) => {
      if (ts.isBinaryExpression(n) && COMPARISONS.has(n.operatorToken.kind) && ts.isNumericLiteral(n.right)) {
        // Only an input, or a property of one: nothing else can reach the new line.
        const left = n.left;
        const root = ts.isPropertyAccessExpression(left) ? left.expression : left;
        if (ts.isIdentifier(root) && inputs.has(root.text)) compared.add(left.getText(source));
      }
      ts.forEachChild(n, visit);
    };
    visit(source);
  }
  const lefts = [...compared].slice(0, 3);
  return numbers.flatMap((n) => [">=", ">", "<=", "<"].flatMap((op) => lefts.map((left) => `${head}\n  return ${left} ${op} ${n};\n}`)));
}
