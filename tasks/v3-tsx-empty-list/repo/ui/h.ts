export type VNode = { tag: string; props: Record<string, any>; children: unknown[] };
export function h(tag: string | ((p: any) => VNode), props: Record<string, any> | null, ...children: unknown[]): VNode {
  const all = children.flat(Infinity).filter((c) => c !== false && c !== null && c !== undefined);
  if (typeof tag === "function") return tag({ ...(props ?? {}), children: all });
  return { tag, props: props ?? {}, children: all };
}
export const Fragment = (p: { children?: unknown[] }): VNode => ({ tag: "fragment", props: {}, children: p.children ?? [] });
