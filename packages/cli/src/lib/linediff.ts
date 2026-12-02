/** A small line diff, so every proposed change can be read before it is applied. */
export type DiffLine = { kind: "same" | "add" | "del" | "gap"; text: string };

export function lineDiff(before: string, after: string, context = 2): DiffLine[] {
  const split = (s: string) => (s === "" ? [] : s.replace(/\n$/, "").split("\n"));
  const a = split(before), b = split(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail), y = b.slice(head, b.length - tail);
  const middle: DiffLine[] = [];
  const same = (text: string): DiffLine => ({ kind: "same", text });
  if (x.length * y.length > 4_000_000) middle.push(...x.map((text): DiffLine => ({ kind: "del", text })), ...y.map((text): DiffLine => ({ kind: "add", text })));
  else {
    const w = y.length + 1;
    const lcs = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--)
      for (let j = y.length - 1; j >= 0; j--)
        lcs[i * w + j] = x[i] === y[j] ? lcs[(i + 1) * w + j + 1]! + 1 : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);
    for (let i = 0, j = 0; i < x.length || j < y.length; ) {
      if (i < x.length && j < y.length && x[i] === y[j]) { middle.push(same(x[i]!)); i++; j++; }
      else if (i < x.length && (j >= y.length || lcs[(i + 1) * w + j]! >= lcs[i * w + j + 1]!)) middle.push({ kind: "del", text: x[i++]! });
      else middle.push({ kind: "add", text: y[j++]! });
    }
  }
  const all = [...a.slice(0, head).map(same), ...middle, ...a.slice(a.length - tail).map(same)];
  const near = all.map(() => false);
  all.forEach((l, i) => { if (l.kind !== "same") for (let k = Math.max(0, i - context); k <= Math.min(all.length - 1, i + context); k++) near[k] = true; });
  const out: DiffLine[] = [];
  all.forEach((l, i) => { if (near[i]) out.push(l); else if (out.at(-1)?.kind !== "gap") out.push({ kind: "gap", text: "..." }); });
  return out;
}
