/**
 * Ground truth for the pointer property test. A small source model where every item has a hidden id that never
 * appears in the rendered text. Class names come from a tiny alphabet so that identical items are common.
 */
import fc from "fast-check";
import { itemsOf } from "../src/index.ts";
import { Tracker, type Edit, HandleError } from "../src/index.ts";

export type Cls = { id: number; name: string };
export type El = { id: number; tag: string; classes: Cls[] };
export type Fn = { id: number; name: string | null; elements: El[] };
export type Model = { fns: Fn[]; next: number };
export type Style = { quote: '"' | "'"; semi: boolean; indent: string; parens: boolean };
const PLAIN: Style = { quote: '"', semi: true, indent: "  ", parens: true };

/** Renders and records the span of every id. A null function name renders as a call statement, so identical top-level statements can exist. */
export function render(model: Model, style: Style = PLAIN) {
  const spans = new Map<number, [number, number]>();
  let out = "";
  const semi = style.semi ? ";" : "";
  const mark = (id: number, emit: () => void) => { const start = out.length; emit(); spans.set(id, [start, out.length]); };
  for (const fn of model.fns) {
    mark(fn.id, () => {
      out += fn.name ? `function ${fn.name}() {\n${style.indent}return ${style.parens ? "(" : ""}<>\n` : `register(<>\n`;
      for (const el of fn.elements) {
        out += style.indent.repeat(2);
        mark(el.id, () => {
          out += `<${el.tag} className=${style.quote}`;
          el.classes.forEach((c, i) => { if (i) out += " "; mark(c.id, () => (out += c.name)); });
          out += `${style.quote}>x</${el.tag}>`;
        });
        out += "\n";
      }
      out += fn.name ? `${style.indent}</>${style.parens ? ")" : ""}${semi}\n}` : `</>)${semi}`;
    });
    out += "\n";
  }
  return { text: out, spans };
}

const CLASSES = ["a", "b", "c", "p-2"];
const TAGS = ["div", "span"];
type Op = { kind: number; i: number; j: number; k: number };
export const opArb = fc.record({ kind: fc.nat(9), i: fc.nat(20), j: fc.nat(20), k: fc.nat(20) });
export const styleArb: fc.Arbitrary<Style> = fc.record({ quote: fc.constantFrom('"' as const, "'" as const), semi: fc.boolean(), indent: fc.constantFrom("  ", "    ", "\t"), parens: fc.boolean() });
const modelArb = fc.array(fc.record({ anonymous: fc.boolean(), elements: fc.array(fc.record({ tag: fc.nat(1), classes: fc.array(fc.nat(3), { minLength: 1, maxLength: 3 }) }), { minLength: 1, maxLength: 3 }) }), { minLength: 1, maxLength: 3 });
export const sequenceArb = fc.record({ seed: modelArb, steps: fc.array(fc.record({ external: fc.boolean(), reformat: fc.boolean(), ops: fc.array(opArb, { minLength: 0, maxLength: 3 }), style: styleArb }), { minLength: 1, maxLength: 4 }) });

export function seedModel(seed: { anonymous: boolean; elements: { tag: number; classes: number[] }[] }[]): Model {
  let next = 1;
  const fns = seed.map((f, n) => ({ id: next++, name: f.anonymous ? null : `fn${n}`, elements: f.elements.map((e) => ({ id: next++, tag: TAGS[e.tag]!, classes: e.classes.map((c) => ({ id: next++, name: CLASSES[c]! })) })) }));
  return { fns, next };
}

/** Mutates the model. Returns false when the op does not apply. */
export function mutate(m: Model, op: Op): boolean {
  const fn = m.fns[op.i % m.fns.length];
  if (!fn) return false;
  const el = fn.elements[op.j % Math.max(1, fn.elements.length)];
  const freshEl = (from?: El): El => ({ id: m.next++, tag: from?.tag ?? TAGS[op.k % 2]!, classes: (from?.classes ?? [{ id: 0, name: CLASSES[op.k % 4]! }]).map((c) => ({ id: m.next++, name: c.name })) });
  switch (op.kind) {
    case 0: fn.elements.splice(op.k % (fn.elements.length + 1), 0, freshEl()); return true;
    case 1: if (!el) return false; fn.elements.splice(op.k % (fn.elements.length + 1), 0, freshEl(el)); return true;
    case 2: if (!el || fn.elements.length < 2) return false; fn.elements.splice(fn.elements.indexOf(el), 1); return true;
    case 3: if (!el) return false; el.classes.splice(op.k % (el.classes.length + 1), 0, { id: m.next++, name: CLASSES[op.k % 4]! }); return true;
    case 4: if (!el || el.classes.length < 2) return false; el.classes.splice(op.k % el.classes.length, 1); return true;
    case 5: { if (!el) return false; const c = el.classes[op.k % el.classes.length]!; const name = CLASSES[(CLASSES.indexOf(c.name) + 1 + (op.k % 3)) % 4]!; el.classes[el.classes.indexOf(c)] = { id: m.next++, name }; return true; }
    case 6: if (!el || fn.elements.length < 2) return false; fn.elements.reverse(); return true;
    case 7: m.fns.splice(op.k % (m.fns.length + 1), 0, { id: m.next++, name: fn.name ? `copy${m.next++}` : null, elements: fn.elements.map(freshEl) }); return true;
    case 8: if (m.fns.length < 2) return false; m.fns.splice(m.fns.indexOf(fn), 1); return true;
    default: m.fns.reverse(); return true;
  }
}

/** The innermost id that produced each character. */
function owners(r: { text: string; spans: Map<number, [number, number]> }): number[] {
  const out = new Array<number>(r.text.length).fill(0);
  for (const [id, [s, e]] of [...r.spans].sort((a, b) => b[1][1] - b[1][0] - (a[1][1] - a[1][0]))) out.fill(id, s, e);
  return out;
}

/**
 * The single contiguous replacement between two renderings, as the executor would know it: characters count as
 * unchanged only if the same id produced them, so inserted duplicates are never mistaken for the original.
 */
export function exactEdit(a: ReturnType<typeof render>, b: ReturnType<typeof render>): Edit | undefined {
  const x = owners(a), y = owners(b);
  const same = (i: number, j: number) => a.text[i] === b.text[j] && x[i] === y[j];
  let p = 0;
  while (p < a.text.length && p < b.text.length && same(p, p)) p++;
  if (p === a.text.length && p === b.text.length) return undefined;
  let s = 0;
  while (s < a.text.length - p && s < b.text.length - p && same(a.text.length - 1 - s, b.text.length - 1 - s)) s++;
  return { start: p, end: a.text.length - s, text: b.text.slice(p, b.text.length - s) };
}

export type Stats = { sequences: number; resolved: number; failedLoudly: number; silentWrong: number; indistinguishable: number; executorUntouched: number; executorUntouchedLost: number; formatOnly: number; formatOnlyLost: number };
export const newStats = (): Stats => ({ sequences: 0, resolved: 0, failedLoudly: 0, silentWrong: 0, indistinguishable: 0, executorUntouched: 0, executorUntouchedLost: 0, formatOnly: 0, formatOnlyLost: 0 });

export function runSequence(seq: { seed: Parameters<typeof seedModel>[0]; steps: { external: boolean; reformat: boolean; ops: Op[]; style: Style }[] }, stats: Stats): void {
  stats.sequences++;
  const file = "a.tsx";
  const model = seedModel(seq.seed);
  let style = PLAIN;
  let current = render(model, style);
  const tracker = new Tracker();
  tracker.load(file, current.text);
  const held = new Map<string, number>();
  const allocate = () => {
    for (const item of tracker.items(file)) {
      if (!["FunctionDeclaration", "ExpressionStatement", "JsxElement", "ClassItem"].includes(item.syntax)) continue;
      const id = [...current.spans].find(([, [s, e]]) => s === item.start && e === item.end)?.[0];
      if (id !== undefined) { const h = tracker.handle(file, item); if (!held.has(h)) held.set(h, id); }
    }
  };
  allocate();
  /** The text an id had when its handle was issued, used to recognise changes no algorithm could detect. */
  const originalText = new Map<number, string>();
  const remember = () => { for (const id of held.values()) { const span = current.spans.get(id); if (span && !originalText.has(id)) originalText.set(id, current.text.slice(...span)); } };
  remember();

  for (const step of seq.steps) {
    const previous = current;
    const live = [...held].filter(([h]) => { try { tracker.resolve(h); return true; } catch { return false; } });
    let applied = 0;
    if (step.external) {
      for (const op of step.ops) if (mutate(model, op)) applied++;
      if (step.reformat) style = step.style;
      current = render(model, style);
      tracker.external(file, current.text);
    } else {
      let edit: Edit | undefined;
      for (const op of step.ops.slice(0, 1)) {
        if (!mutate(model, op)) continue;
        applied++;
        current = render(model, style);
        edit = exactEdit(previous, current);
      }
      if (edit) tracker.apply(new Map([[file, [edit]]]));
    }
    for (const [handle, id] of live) {
      let resolved;
      try {
        resolved = tracker.resolve(handle);
      } catch (error) {
        if (!(error instanceof HandleError)) throw error;
        stats.failedLoudly++;
        resolved = undefined;
      }
      const truth = current.spans.get(id);
      const oldSpan = previous.spans.get(id)!;
      const unchanged = truth && current.text.slice(...truth) === previous.text.slice(...oldSpan);
      if (step.external && applied === 0) { stats.formatOnly++; if (!resolved) stats.formatOnlyLost++; }
      if (!step.external && unchanged) {
        const edit = exactEdit(previous, current);
        if (!edit || edit.end <= oldSpan[0] || edit.start >= oldSpan[1]) { stats.executorUntouched++; if (!resolved) stats.executorUntouchedLost++; }
      }
      if (!resolved) continue;
      stats.resolved++;
      if (truth && resolved.item.start === truth[0] && resolved.item.end === truth[1]) continue;
      // After an external change, identical code in an identical place cannot be told apart from the original:
      // there is no information that could. Count it, and require that the text and its whole statement match.
      const was = tracker.items(file).filter((i) => i.syntax === resolved.item.syntax && i.hash === resolved.item.hash);
      const oldItems = itemsOf(file, previous.text).items;
      const before = oldItems.find((i) => i.start === oldSpan[0] && i.end === oldSpan[1])!;
      const topHashBefore = oldItems[before.top]!.hash;
      const topHashNow = tracker.items(file)[resolved.item.top]!.hash;
      if (step.external && was.length >= 1 && before.hash === resolved.item.hash && topHashBefore === topHashNow) { stats.indistinguishable++; held.set(handle, idAt(current.spans, resolved.item.start, resolved.item.end) ?? id); continue; }
      stats.silentWrong++;
      throw new Error(`silent wrong resolution: ${handle} (id ${id})\n--- before\n${previous.text}\n--- after (${step.external ? "external" : "executor"})\n${current.text}`);
    }
    allocate();
    remember();
  }
}
const idAt = (spans: Map<number, [number, number]>, s: number, e: number) => [...spans].find(([, [a, b]]) => a === s && b === e)?.[0];
