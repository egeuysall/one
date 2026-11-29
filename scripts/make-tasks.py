"""Writes the pilot task folders: six dev and six held out. Only writes files, so re-running reproduces them.
A file that is no longer generated stays on disk until a person removes it."""
import json, hashlib
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent / "tasks"

TS = json.dumps({"compilerOptions": {"strict": True, "module": "esnext", "moduleResolution": "bundler", "target": "es2022", "noEmit": True, "jsx": "react", "jsxFactory": "h", "jsxFragmentFactory": "Fragment"}, "include": ["**/*.ts", "**/*.tsx"], "exclude": ["hidden"]}, indent=2) + "\n"
JSX_DTS = "declare namespace JSX {\n  interface IntrinsicElements { [name: string]: any }\n  type Element = import(\"./ui/h\").VNode;\n}\n"
H = """export type VNode = { tag: string; props: Record<string, any>; children: unknown[] };
export function h(tag: string | ((p: any) => VNode), props: Record<string, any> | null, ...children: unknown[]): VNode {
  const all = children.flat(Infinity).filter((c) => c !== false && c !== null && c !== undefined);
  if (typeof tag === "function") return tag({ ...(props ?? {}), children: all });
  return { tag, props: props ?? {}, children: all };
}
export const Fragment = (p: { children?: unknown[] }): VNode => ({ tag: "fragment", props: {}, children: p.children ?? [] });
"""
BASE = {"tsconfig.json": TS, "package.json": '{ "name": "task", "private": true, "type": "module" }\n'}
UI = {"jsx.d.ts": JSX_DTS, "ui/h.ts": H}

tasks = []
def task(id, category, instruction, repo, reference, test):
    tasks.append((id, category, instruction, {**BASE, **repo}, reference, test))

page = """export type Page<T> = { items: T[]; pages: number };

/** Pages are numbered from 1. */
export function paginate<T>(all: T[], page: number, size: number): Page<T> {
  const start = page * size;
  return { items: all.slice(start, start + size), pages: Math.floor(all.length / size) };
}
"""
task("fix-pagination", "single-file", "paginate() in lib/page.ts is wrong: page 1 must return the first items, a last partial page must be counted, and a page below 1 must be treated as page 1.",
  {"lib/page.ts": page},
  {"lib/page.ts": page.replace("  const start = page * size;", "  const start = (Math.max(1, page) - 1) * size;").replace("Math.floor", "Math.ceil")},
  """import { expect, test } from "bun:test";
import { paginate } from "../lib/page";
test("first, partial and clamped pages", () => {
  const all = [1, 2, 3, 4, 5];
  expect(paginate(all, 1, 2)).toEqual({ items: [1, 2], pages: 3 });
  expect(paginate(all, 3, 2).items).toEqual([5]);
  expect(paginate(all, 0, 2).items).toEqual([1, 2]);
});
""")

types = """export type Todo = {
  id: string;
  title: string;
  done: boolean;
};
"""
create = """import type { Todo } from "./types";

let next = 1;
export function createTodo(title: string): Todo {
  return { id: String(next++), title, done: false };
}
"""
lst = """import type { Todo } from "./types";

export function openTodos(all: Todo[]): Todo[] {
  return all.filter((t) => !t.done);
}
"""
task("add-priority", "multi-file", 'Add a priority to todos. Todo gets `priority: "low" | "high"`. createTodo takes an optional second argument for it, default "low". openTodos must return high priority todos before low ones, keeping the original order within each group.',
  {"todo/types.ts": types, "todo/create.ts": create, "todo/list.ts": lst},
  {"todo/types.ts": types.replace("  done: boolean;\n", '  done: boolean;\n  priority: "low" | "high";\n'),
   "todo/create.ts": create.replace("title: string): Todo", 'title: string, priority: Todo["priority"] = "low"): Todo').replace("done: false }", "done: false, priority }"),
   "todo/list.ts": lst.replace("  return all.filter((t) => !t.done);", '  const open = all.filter((t) => !t.done);\n  return [...open.filter((t) => t.priority === "high"), ...open.filter((t) => t.priority === "low")];')},
  """import { expect, test } from "bun:test";
import { createTodo } from "../todo/create";
import { openTodos } from "../todo/list";
test("priority", () => {
  const a = createTodo("a"), b = createTodo("b", "high"), c = createTodo("c"), d = createTodo("d", "high");
  expect(a.priority).toBe("low");
  expect(openTodos([a, b, c, d]).map((t) => t.title)).toEqual(["b", "d", "a", "c"]);
});
""")

button = """import { h } from "./h";

export function Button(props: { variant: "primary" | "ghost"; label: string }) {
  const tone = props.variant === "primary" ? "bg-black text-white" : "bg-transparent text-black";
  return <button className={`rounded-md px-4 py-2 ${tone}`}>{props.label}</button>;
}
"""
task("tsx-danger-button", "tsx-tailwind", 'In ui/button.tsx add a "danger" variant with classes "bg-red-600 text-white". Also add an optional `disabled` prop: when true the button element gets the disabled attribute and the class "opacity-50". All variants must use "px-6" instead of "px-4".',
  {**UI, "ui/button.tsx": button},
  {"ui/button.tsx": """import { h } from "./h";

export function Button(props: { variant: "primary" | "ghost" | "danger"; label: string; disabled?: boolean }) {
  const tone = props.variant === "primary" ? "bg-black text-white" : props.variant === "danger" ? "bg-red-600 text-white" : "bg-transparent text-black";
  return <button disabled={props.disabled} className={`rounded-md px-6 py-2 ${tone}${props.disabled ? " opacity-50" : ""}`}>{props.label}</button>;
}
"""},
  """import { expect, test } from "bun:test";
import { Button } from "../ui/button";
const classes = (v: any) => String(v.props.className).split(/\\s+/).filter(Boolean);
test("danger and disabled", () => {
  const d: any = Button({ variant: "danger", label: "x" });
  expect(classes(d)).toEqual(expect.arrayContaining(["bg-red-600", "text-white", "px-6", "py-2"]));
  expect(classes(d)).not.toContain("px-4");
  expect(classes(d)).not.toContain("opacity-50");
  expect(d.props.disabled).toBeFalsy();
  const off: any = Button({ variant: "primary", label: "x", disabled: true });
  expect(off.props.disabled).toBe(true);
  expect(classes(off)).toContain("opacity-50");
});
""")

users = """export type User = { id: string; name: string };
const USERS: User[] = [{ id: "1", name: "Ada" }, { id: "2", name: "Lin" }];

export function getUser(id: string): User | undefined {
  return USERS.find((u) => u.id === id);
}
"""
greet = """import { getUser } from "../../core/src/users";

export function greet(id: string): string {
  return `Hello, ${getUser(id)?.name ?? "stranger"}`;
}
"""
badge = """import { getUser } from "../../core/src/users";

export const initials = (id: string) => getUser(id)?.name.slice(0, 1) ?? "?";
export const exists = (id: string) => getUser(id) !== undefined;
"""
task("rename-across-packages", "rename", "Rename the function getUser to findUser everywhere in the repository. Do not leave an alias under the old name.",
  {"packages/core/src/users.ts": users, "packages/app/src/greet.ts": greet, "packages/app/src/badge.ts": badge},
  {k: v.replace("getUser", "findUser") for k, v in {"packages/core/src/users.ts": users, "packages/app/src/greet.ts": greet, "packages/app/src/badge.ts": badge}.items()},
  """import { expect, test } from "bun:test";
import * as users from "../packages/core/src/users";
import { greet } from "../packages/app/src/greet";
import { exists, initials } from "../packages/app/src/badge";
test("renamed", () => {
  expect((users as any).getUser).toBeUndefined();
  expect((users as any).findUser("1").name).toBe("Ada");
  expect([greet("2"), initials("1"), exists("9")]).toEqual(["Hello, Lin", "A", false]);
});
""")

settings = """export const settings = {
  retries: 1,
  timeoutMs: 1000,
  backoff: "none" as "none" | "linear",
};
"""
retry = """import { settings } from "./settings";

export function delays(): number[] {
  return Array.from({ length: settings.retries }, () => 0);
}
"""
task("config-backoff", "config", "Change the settings: 3 retries, a 5000 ms timeout and linear backoff. With linear backoff, delays() in net/retry.ts must return 100, 200, 300 and so on, one entry per retry. With no backoff it returns zeros.",
  {"net/settings.ts": settings, "net/retry.ts": retry},
  {"net/settings.ts": settings.replace("retries: 1", "retries: 3").replace("1000", "5000").replace('"none" as', '"linear" as'),
   "net/retry.ts": retry.replace("() => 0", '(_, i) => (settings.backoff === "linear" ? (i + 1) * 100 : 0)')},
  """import { expect, test } from "bun:test";
import { settings } from "../net/settings";
import { delays } from "../net/retry";
test("backoff", () => {
  expect([settings.retries, settings.timeoutMs, settings.backoff]).toEqual([3, 5000, "linear"]);
  expect(delays()).toEqual([100, 200, 300]);
  settings.backoff = "none";
  expect(delays()).toEqual([0, 0, 0]);
});
""")

inbox = """import { h } from "./h";

export type Row = { id: string; title: string; unread: boolean };

export function Inbox(props: { rows: Row[] }) {
  return (
    <ul className="divide-y">
      {props.rows.map((r) => (
        <li className="py-2">{r.title}</li>
      ))}
    </ul>
  );
}
"""
task("tsx-unread-badge", "tsx-tailwind", 'Create ui/badge.tsx exporting a Badge component that renders <span className="rounded-full bg-blue-600 px-2 text-white">new</span>. In ui/inbox.tsx show it inside the li of every unread row, after the title. When rows is empty, Inbox must render <p className="text-zinc-500">Nothing here</p> instead of the list.',
  {**UI, "ui/inbox.tsx": inbox},
  {"ui/badge.tsx": """import { h } from "./h";

export function Badge() {
  return <span className="rounded-full bg-blue-600 px-2 text-white">new</span>;
}
""", "ui/inbox.tsx": inbox.replace('import { h } from "./h";\n', 'import { h } from "./h";\nimport { Badge } from "./badge";\n').replace('export function Inbox(props: { rows: Row[] }) {\n', 'export function Inbox(props: { rows: Row[] }) {\n  if (props.rows.length === 0) return <p className="text-zinc-500">Nothing here</p>;\n').replace('<li className="py-2">{r.title}</li>', '<li className="py-2">\n          {r.title}\n          {r.unread && <Badge />}\n        </li>')},
  """import { expect, test } from "bun:test";
import { Inbox } from "../ui/inbox";
test("badge and empty state", () => {
  const tree: any = Inbox({ rows: [{ id: "1", title: "a", unread: true }, { id: "2", title: "b", unread: false }] });
  expect(tree.tag).toBe("ul");
  const [first, second] = tree.children as any[];
  expect(first.children[0]).toBe("a");
  expect(first.children[1]).toMatchObject({ tag: "span", props: { className: "rounded-full bg-blue-600 px-2 text-white" }, children: ["new"] });
  expect(second.children).toEqual(["b"]);
  expect(Inbox({ rows: [] })).toMatchObject({ tag: "p", props: { className: "text-zinc-500" }, children: ["Nothing here"] });
});
""")

# ---- Held out. Written on 2026-11-27 before any constrained-reply run. Never tune prompts or the harness on these. ----
DEV_COUNT = len(tasks)

overlap = """export type Range = { start: number; end: number };

/** Ranges are half open: [start, end). */
export function overlaps(a: Range, b: Range): boolean {
  return a.start <= b.end && b.start <= a.end;
}
"""
task("h-range-overlap", "single-file", "overlaps() in time/range.ts treats ranges as closed. They are half open, [start, end), so ranges that only touch do not overlap. An empty range (start equals end) overlaps nothing.",
  {"time/range.ts": overlap},
  {"time/range.ts": overlap.replace("return a.start <= b.end && b.start <= a.end;", "return a.start < a.end && b.start < b.end && a.start < b.end && b.start < a.end;")},
  """import { expect, test } from "bun:test";
import { overlaps } from "../time/range";
test("half open", () => {
  const r = (start: number, end: number) => ({ start, end });
  expect([overlaps(r(0, 5), r(5, 9)), overlaps(r(0, 5), r(4, 9)), overlaps(r(2, 2), r(0, 9)), overlaps(r(0, 9), r(3, 4))]).toEqual([false, true, false, true]);
});
""")

money = """export function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}
"""
line_ts = """import { formatCents } from "./money";

export type Line = { name: string; cents: number };
export const renderLine = (l: Line) => `${l.name}: ${formatCents(l.cents)}`;
"""
total_ts = """import type { Line } from "./line";
import { formatCents } from "./money";

export const renderTotal = (lines: Line[]) => `Total: ${formatCents(lines.reduce((s, l) => s + l.cents, 0))}`;
"""
task("h-currency", "multi-file", 'Support euros in the receipt code. formatCents takes a currency argument, "USD" or "EUR", defaulting to "USD". EUR renders as "12.50 €". renderLine and renderTotal accept the currency as an optional second argument and pass it through.',
  {"receipt/money.ts": money, "receipt/line.ts": line_ts, "receipt/total.ts": total_ts},
  {"receipt/money.ts": """export type Currency = "USD" | "EUR";

export function formatCents(cents: number, currency: Currency = "USD"): string {
  const amount = (cents / 100).toFixed(2);
  return currency === "EUR" ? `${amount} €` : `$${amount}`;
}
""",
   "receipt/line.ts": line_ts.replace('import { formatCents } from "./money";', 'import { formatCents, type Currency } from "./money";').replace("(l: Line) => `${l.name}: ${formatCents(l.cents)}`", "(l: Line, currency?: Currency) => `${l.name}: ${formatCents(l.cents, currency)}`"),
   "receipt/total.ts": total_ts.replace('import { formatCents } from "./money";', 'import { formatCents, type Currency } from "./money";').replace("(lines: Line[]) =>", "(lines: Line[], currency?: Currency) =>").replace("s + l.cents, 0))}`", "s + l.cents, 0), currency)}`")},
  """import { expect, test } from "bun:test";
import { renderLine } from "../receipt/line";
import { renderTotal } from "../receipt/total";
test("currency", () => {
  const lines = [{ name: "a", cents: 1250 }, { name: "b", cents: 50 }];
  expect(renderLine(lines[0]!)).toBe("a: $12.50");
  expect(renderLine(lines[0]!, "EUR")).toBe("a: 12.50 €");
  expect(renderTotal(lines, "EUR")).toBe("Total: 13.00 €");
  expect(renderTotal(lines)).toBe("Total: $13.00");
});
""")

table = """import { h } from "./h";

export function Table(props: { rows: string[] }) {
  return (
    <table className="w-full text-sm">
      {props.rows.map((r) => (
        <tr className="border-b">
          <td className="p-2">{r}</td>
        </tr>
      ))}
    </table>
  );
}
"""
task("h-tsx-loading", "tsx-tailwind", 'In ui/table.tsx add an optional `loading` prop. While loading, Table renders <div className="animate-pulse text-zinc-400">Loading</div> instead of the table. In the table, change every cell class "p-2" to "px-3" and add the class "even:bg-zinc-50" to each row.',
  {**UI, "ui/table.tsx": table},
  {"ui/table.tsx": table.replace("props: { rows: string[] }) {\n", 'props: { rows: string[]; loading?: boolean }) {\n  if (props.loading) return <div className="animate-pulse text-zinc-400">Loading</div>;\n').replace('"border-b"', '"border-b even:bg-zinc-50"').replace('"p-2"', '"px-3"')},
  r"""import { expect, test } from "bun:test";
import { Table } from "../ui/table";
const classes = (v: any) => String(v.props.className).split(/\s+/).filter(Boolean).sort();
test("loading and classes", () => {
  expect(Table({ rows: ["a"], loading: true })).toMatchObject({ tag: "div", props: { className: "animate-pulse text-zinc-400" }, children: ["Loading"] });
  const t: any = Table({ rows: ["a", "b"] });
  expect(t.tag).toBe("table");
  expect(t.children).toHaveLength(2);
  expect(classes(t.children[0])).toEqual(["border-b", "even:bg-zinc-50"]);
  expect(classes(t.children[1].children[0])).toEqual(["px-3"]);
});
""")

cfg = """export type Cfg = { host: string; port: number };

export const defaults: Cfg = { host: "localhost", port: 80 };
"""
load_ts = """import { defaults, type Cfg } from "./config";

export function load(over: Partial<Cfg>): Cfg {
  return { ...defaults, ...over };
}
"""
url_ts = """import type { Cfg } from "./config";

export const toUrl = (c: Cfg) => `http://${c.host}:${c.port}`;
"""
task("h-rename-property", "rename", "Rename the property `host` of the Cfg type to `hostname`, and update every use of it across the repository.",
  {"server/config.ts": cfg, "server/load.ts": load_ts, "server/url.ts": url_ts},
  {"server/config.ts": cfg.replace("host: string", "hostname: string").replace('host: "localhost"', 'hostname: "localhost"'), "server/url.ts": url_ts.replace("c.host}", "c.hostname}")},
  """import { expect, test } from "bun:test";
import { defaults } from "../server/config";
import { load } from "../server/load";
import { toUrl } from "../server/url";
test("renamed property", () => {
  expect(Object.keys(defaults).sort()).toEqual(["hostname", "port"]);
  expect(toUrl(load({ port: 3000 }))).toBe("http://localhost:3000");
});
""")

label_ts = r"""export function label(name: string): string {
  const slug = name.trim().toLowerCase().replace(/\s+/g, "-");
  return `tag:${slug}`;
}
"""
route_ts = r"""export function route(title: string): string {
  const slug = title.trim().toLowerCase().replace(/\s+/g, "-");
  return `/posts/${slug}`;
}
"""
task("h-extract-slugify", "multi-file", "label() and route() build the same slug. Move that logic into a new file text/slug.ts that exports slugify(input: string): string, and use it from both. slugify must also remove leading and trailing hyphens.",
  {"text/label.ts": label_ts, "text/route.ts": route_ts},
  {"text/slug.ts": r"""export function slugify(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, "-").replace(/^-+|-+$/g, "");
}
""",
   "text/label.ts": 'import { slugify } from "./slug";\n\nexport function label(name: string): string {\n  return `tag:${slugify(name)}`;\n}\n',
   "text/route.ts": 'import { slugify } from "./slug";\n\nexport function route(title: string): string {\n  return `/posts/${slugify(title)}`;\n}\n'},
  """import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { label } from "../text/label";
import { route } from "../text/route";
import { slugify } from "../text/slug";
test("shared slug", () => {
  expect(slugify(" - Hello  World - ")).toBe("hello-world");
  expect(label("A B")).toBe("tag:a-b");
  expect(route("A B")).toBe("/posts/a-b");
  for (const f of ["text/label.ts", "text/route.ts"]) expect(readFileSync(f, "utf8")).not.toContain("toLowerCase");
});
""")

queue = """export class Queue {
  private items: string[] = [];

  push(item: string): void {
    this.items.push(item);
  }

  pop(): string | undefined {
    return this.items.pop();
  }

  get size(): number {
    return this.items.length;
  }
}
"""
task("h-fifo", "single-file", "Queue in jobs/queue.ts returns items last in, first out. Make pop() return the oldest item, add a peek() method that returns the oldest item without removing it, and make push() ignore an item that is already waiting.",
  {"jobs/queue.ts": queue},
  {"jobs/queue.ts": queue.replace("    this.items.push(item);", "    if (!this.items.includes(item)) this.items.push(item);").replace("    return this.items.pop();\n  }\n", "    return this.items.shift();\n  }\n\n  peek(): string | undefined {\n    return this.items[0];\n  }\n")},
  """import { expect, test } from "bun:test";
import { Queue } from "../jobs/queue";
test("fifo", () => {
  const q: any = new Queue();
  q.push("a"); q.push("b"); q.push("a");
  expect([q.size, q.peek(), q.size, q.pop(), q.pop(), q.pop()]).toEqual([2, "a", 2, "a", "b", undefined]);
});
""")

for index, (id, category, instruction, repo, reference, test) in enumerate(tasks):
    d = ROOT / id
    def put(rel, text):
        p = d / rel; p.parent.mkdir(parents=True, exist_ok=True); p.write_text(text)
    for k, v in repo.items(): put(f"repo/{k}", v)
    for k, v in reference.items(): put(f"reference/{k}", v)
    put("hidden/hidden.test.ts", test)
    put("instruction.md", instruction + "\n")
    sha = hashlib.sha1("".join(f"{k}\0{v}\0" for k, v in sorted(repo.items())).encode()).hexdigest()
    put("task.json", json.dumps({"id": id, "repo": "repo", "sha": sha, "instruction": "instruction.md", "hiddenTests": "hidden", "referencePatch": "reference", "allowlist": {"test": ["bun", "test"]}, "split": "dev" if index < DEV_COUNT else "heldout", "category": category}, indent=2) + "\n")
print(len(tasks), "tasks written")
