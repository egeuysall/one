"""Writes the twelve pilot v3 task folders (all held out). Only writes files, so re-running reproduces them.
Written after the v3 guards were smoke tested on the old tasks. No model saw any of these before the v3 freeze."""
import json, hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "tasks"
# Same project files as the earlier tasks, copied from one of them.
SHARED = ROOT / "tsx-danger-button" / "repo"
read = lambda rel: (SHARED / rel).read_text()
BASE = {"tsconfig.json": read("tsconfig.json"), "package.json": read("package.json")}
UI = {"jsx.d.ts": read("jsx.d.ts"), "ui/h.ts": read("ui/h.ts")}

tasks = []
def task(id, category, instruction, repo, changes, test, extra=None):
    """`changes` maps a file to (old, new) pairs or to its whole new content."""
    reference = {}
    for path, change in changes.items():
        if isinstance(change, str):
            reference[path] = change
            continue
        text = repo[path]
        for old, new in change:
            assert text.count(old) == 1, (id, path, old)
            text = text.replace(old, new)
        reference[path] = text
    tasks.append((id, category, instruction, {**BASE, **(extra or {}), **repo}, reference, test))

HEAD = 'import { expect, test } from "bun:test";\n'

task("v3-clamp-volume", "single-file",
  "setVolume in audio/player.ts accepts any number. Clamp the stored volume to the range 0 to 100, round it to a whole number, and ignore NaN (keep the old volume).",
  {"audio/player.ts": """export class Player {
  volume = 50;

  setVolume(value: number): void {
    this.volume = value;
  }
}
"""},
  {"audio/player.ts": [("    this.volume = value;", "    if (Number.isNaN(value)) return;\n    this.volume = Math.round(Math.min(100, Math.max(0, value)));")]},
  HEAD + """import { Player } from "../audio/player";
test("clamp", () => {
  const p = new Player();
  const seen: number[] = [];
  for (const v of [120, -3, 41.6, NaN]) { p.setVolume(v); seen.push(p.volume); }
  expect(seen).toEqual([100, 0, 42, 42]);
});
""")

task("v3-cart-quantity", "multi-file",
  "Cart items need a quantity. Add a required number property `quantity` to Item in shop/item.ts. makeItem takes it as an optional third argument that defaults to 1. cartTotal must multiply each price by its quantity.",
  {"shop/item.ts": """export type Item = { name: string; price: number };

export const makeItem = (name: string, price: number): Item => ({ name, price });
""",
   "shop/cart.ts": """import type { Item } from "./item";

export function cartTotal(items: Item[]): number {
  return items.reduce((sum, i) => sum + i.price, 0);
}
"""},
  {"shop/item.ts": [("price: number };", "price: number; quantity: number };"), ("(name: string, price: number): Item => ({ name, price })", "(name: string, price: number, quantity = 1): Item => ({ name, price, quantity })")],
   "shop/cart.ts": [("sum + i.price,", "sum + i.price * i.quantity,")]},
  HEAD + """import { makeItem } from "../shop/item";
import { cartTotal } from "../shop/cart";
test("quantity", () => {
  expect(makeItem("a", 2)).toEqual({ name: "a", price: 2, quantity: 1 });
  expect(cartTotal([makeItem("a", 2, 3), makeItem("b", 5)])).toBe(11);
});
""")

task("v3-rename-function", "rename",
  "Rename the function getUser to findUserById everywhere in the repository. Do not keep the old name.",
  {"users/store.ts": """export type User = { id: number; name: string };

const users: User[] = [{ id: 1, name: "Ada" }, { id: 2, name: "Lin" }];

export function getUser(id: number): User | undefined {
  return users.find((u) => u.id === id);
}
""",
   "users/greet.ts": """import { getUser } from "./store";

export const greet = (id: number) => `Hi ${getUser(id)?.name ?? "stranger"}`;
""",
   "users/exists.ts": """import { getUser } from "./store";

export function exists(id: number): boolean {
  return getUser(id) !== undefined;
}
"""},
  {"users/store.ts": [("function getUser(", "function findUserById(")],
   "users/greet.ts": [("import { getUser }", "import { findUserById }"), ("${getUser(id)", "${findUserById(id)")],
   "users/exists.ts": [("import { getUser }", "import { findUserById }"), ("return getUser(id)", "return findUserById(id)")]},
  HEAD + """import { readFileSync } from "node:fs";
import * as store from "../users/store";
import { greet } from "../users/greet";
import { exists } from "../users/exists";
test("renamed", () => {
  expect((store as any).findUserById(2).name).toBe("Lin");
  expect([greet(1), greet(9), exists(1), exists(9)]).toEqual(["Hi Ada", "Hi stranger", true, false]);
  for (const f of ["store", "greet", "exists"]) expect(readFileSync(`users/${f}.ts`, "utf8")).not.toContain("getUser");
});
""")

task("v3-config-timeout", "config",
  "Requests time out too early. In net/options.ts change the default timeoutMs to 10000 and add a new option retryOn, a list of HTTP status codes, defaulting to [429, 503]. shouldRetry must use retryOn instead of its hard coded check.",
  {"net/options.ts": """export type Options = {
  timeoutMs: number;
  retries: number;
};

export const defaultOptions: Options = {
  timeoutMs: 1000,
  retries: 2,
};
""",
   "net/retry.ts": """import type { Options } from "./options";

export function shouldRetry(status: number, attempt: number, options: Options): boolean {
  return status === 503 && attempt < options.retries;
}
"""},
  {"net/options.ts": [("  retries: number;\n};", "  retries: number;\n  retryOn: number[];\n};"), ("  timeoutMs: 1000,\n  retries: 2,\n", "  timeoutMs: 10000,\n  retries: 2,\n  retryOn: [429, 503],\n")],
   "net/retry.ts": [("status === 503 &&", "options.retryOn.includes(status) &&")]},
  HEAD + """import { defaultOptions } from "../net/options";
import { shouldRetry } from "../net/retry";
test("retry", () => {
  expect(defaultOptions as any).toEqual({ timeoutMs: 10000, retries: 2, retryOn: [429, 503] });
  const o: any = { ...defaultOptions, retryOn: [500] };
  expect([shouldRetry(429, 0, defaultOptions), shouldRetry(503, 2, defaultOptions), shouldRetry(500, 0, o), shouldRetry(503, 0, o)]).toEqual([true, false, true, false]);
});
""")

task("v3-tsx-avatar-size", "tsx-tailwind",
  'In ui/avatar.tsx add an optional `size` prop, "sm" or "lg", defaulting to "sm". "sm" uses the classes "h-8 w-8" and "lg" uses "h-12 w-12". Both keep "rounded-full". Also add an alt attribute to the img with the value of the name prop.',
  {"ui/avatar.tsx": """import { h } from "./h";

export function Avatar(props: { src: string; name: string }) {
  return <img className="rounded-full h-8 w-8" src={props.src} />;
}
"""},
  {"ui/avatar.tsx": [("props: { src: string; name: string }) {\n", 'props: { src: string; name: string; size?: "sm" | "lg" }) {\n  const box = props.size === "lg" ? "h-12 w-12" : "h-8 w-8";\n'), ('className="rounded-full h-8 w-8" src={props.src}', 'className={`rounded-full ${box}`} src={props.src} alt={props.name}')]},
  HEAD + """import { Avatar } from "../ui/avatar";
const classes = (v: any) => String(v.props.className).split(/\\s+/).filter(Boolean).sort();
test("sizes", () => {
  const a: any = (Avatar as any)({ src: "x.png", name: "Ada" });
  const b: any = (Avatar as any)({ src: "x.png", name: "Ada", size: "lg" });
  expect([a.tag, a.props.src, a.props.alt]).toEqual(["img", "x.png", "Ada"]);
  expect(classes(a)).toEqual(["h-8", "rounded-full", "w-8"]);
  expect(classes(b)).toEqual(["h-12", "rounded-full", "w-12"]);
});
""", UI)

task("v3-tsx-empty-list", "tsx-tailwind",
  'In ui/list.tsx, when items is empty render <p className="text-zinc-500">Nothing yet</p> instead of the list. When there are items, change the ul class "space-y-1" to "space-y-2".',
  {"ui/list.tsx": """import { h } from "./h";

export function List(props: { items: string[] }) {
  return (
    <ul className="space-y-1">
      {props.items.map((item) => (
        <li>{item}</li>
      ))}
    </ul>
  );
}
"""},
  {"ui/list.tsx": [("  return (\n    <ul", '  if (props.items.length === 0) return <p className="text-zinc-500">Nothing yet</p>;\n  return (\n    <ul'), ('"space-y-1"', '"space-y-2"')]},
  HEAD + """import { List } from "../ui/list";
test("empty and spacing", () => {
  expect(List({ items: [] })).toMatchObject({ tag: "p", props: { className: "text-zinc-500" }, children: ["Nothing yet"] });
  const u: any = List({ items: ["a", "b"] });
  expect([u.tag, u.props.className, u.children.length]).toEqual(["ul", "space-y-2", 2]);
});
""", UI)

task("v3-word-count", "single-file",
  "countWords in text/stats.ts counts empty strings as words when the text has extra spaces, tabs or newlines. Fix it. An empty or blank text has 0 words. Also export a function longestWord(text: string): string that returns the first longest word, or an empty string.",
  {"text/stats.ts": """export function countWords(text: string): number {
  return text.split(" ").length;
}
"""},
  {"text/stats.ts": r"""const words = (text: string) => text.split(/\s+/).filter(Boolean);

export function countWords(text: string): number {
  return words(text).length;
}

export function longestWord(text: string): string {
  return words(text).reduce((best, w) => (w.length > best.length ? w : best), "");
}
"""},
  HEAD + """import * as s from "../text/stats";
test("words", () => {
  expect([s.countWords("  a  bb\\n\\tccc "), s.countWords(""), s.countWords("   ")]).toEqual([3, 0, 0]);
  const longest = (s as any).longestWord;
  expect([longest("aa b cc"), longest("a bbb cc"), longest("  ")]).toEqual(["aa", "bbb", ""]);
});
""")

task("v3-extract-money", "multi-file",
  "invoice() and refund() both round money with the same expression. Move it into a new file billing/round.ts that exports roundMoney(value: number): number, and use it from both. roundMoney must return 0 for values that are not finite.",
  {"billing/invoice.ts": """export function invoice(amounts: number[]): number {
  const total = amounts.reduce((a, b) => a + b, 0);
  return Math.round(total * 100) / 100;
}
""",
   "billing/refund.ts": """export function refund(paid: number, share: number): number {
  return Math.round(paid * share * 100) / 100;
}
"""},
  {"billing/round.ts": """export function roundMoney(value: number): number {
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
}
""",
   "billing/invoice.ts": [("export function invoice", 'import { roundMoney } from "./round";\n\nexport function invoice'), ("Math.round(total * 100) / 100", "roundMoney(total)")],
   "billing/refund.ts": [("export function refund", 'import { roundMoney } from "./round";\n\nexport function refund'), ("Math.round(paid * share * 100) / 100", "roundMoney(paid * share)")]},
  HEAD + """import { readFileSync } from "node:fs";
import { invoice } from "../billing/invoice";
import { refund } from "../billing/refund";
import { roundMoney } from "../billing/round";
test("shared rounding", () => {
  expect([roundMoney(1.234), roundMoney(NaN), roundMoney(Infinity), invoice([0.1, 0.2]), refund(10, 1 / 3)]).toEqual([1.23, 0, 0, 0.3, 3.33]);
  for (const f of ["billing/invoice.ts", "billing/refund.ts"]) expect(readFileSync(f, "utf8")).not.toContain("Math.round");
});
""")

task("v3-event-unsubscribe", "single-file",
  "Emitter in core/emitter.ts has no way to stop listening. Make on() return a function that removes that listener. Calling the returned function twice must be harmless. Also add a count() method that returns the number of active listeners.",
  {"core/emitter.ts": """export type Listener = (value: string) => void;

export class Emitter {
  private listeners: Listener[] = [];

  on(listener: Listener): void {
    this.listeners.push(listener);
  }

  emit(value: string): void {
    for (const l of this.listeners) l(value);
  }
}
"""},
  {"core/emitter.ts": [("  on(listener: Listener): void {\n    this.listeners.push(listener);\n  }\n", "  on(listener: Listener): () => void {\n    this.listeners.push(listener);\n    let active = true;\n    return () => {\n      if (!active) return;\n      active = false;\n      this.listeners.splice(this.listeners.indexOf(listener), 1);\n    };\n  }\n\n  count(): number {\n    return this.listeners.length;\n  }\n")]},
  HEAD + """import { Emitter } from "../core/emitter";
test("unsubscribe", () => {
  const e: any = new Emitter();
  const got: string[] = [];
  const offA = e.on((v: string) => got.push("a" + v));
  e.on((v: string) => got.push("b" + v));
  e.emit("1"); offA(); offA(); e.emit("2");
  expect([got, e.count()]).toEqual([["a1", "b1", "b2"], 1]);
});
""")

task("v3-status-done", "multi-file",
  'Tasks can now be archived. Add "archived" to the Status type in board/status.ts. statusLabel must return "Archived" for it. isOpen must be false for both "done" and "archived".',
  {"board/status.ts": """export type Status = "todo" | "doing" | "done";
""",
   "board/label.ts": """import type { Status } from "./status";

const labels: Record<Status, string> = {
  todo: "To do",
  doing: "In progress",
  done: "Done",
};

export const statusLabel = (s: Status) => labels[s];
""",
   "board/open.ts": """import type { Status } from "./status";

export function isOpen(s: Status): boolean {
  return s !== "done";
}
"""},
  {"board/status.ts": [('"done";', '"done" | "archived";')],
   "board/label.ts": [('  done: "Done",\n', '  done: "Done",\n  archived: "Archived",\n')],
   "board/open.ts": [('return s !== "done";', 'return s !== "done" && s !== "archived";')]},
  HEAD + """import { statusLabel } from "../board/label";
import { isOpen } from "../board/open";
test("archived", () => {
  const all: any[] = ["todo", "doing", "done", "archived"];
  expect(all.map((s) => statusLabel(s))).toEqual(["To do", "In progress", "Done", "Archived"]);
  expect(all.map((s) => isOpen(s))).toEqual([true, true, false, false]);
});
""")

task("v3-lru-limit", "single-file",
  "Cache in store/cache.ts grows without limit. Make the constructor accept a maximum size (default 100). When a set() of a new key would pass the limit, remove the key that was set longest ago. Setting an existing key again counts as setting it now.",
  {"store/cache.ts": """export class Cache {
  private data = new Map<string, number>();

  set(key: string, value: number): void {
    this.data.set(key, value);
  }

  get(key: string): number | undefined {
    return this.data.get(key);
  }
}
"""},
  {"store/cache.ts": [("  private data = new Map<string, number>();\n", "  private data = new Map<string, number>();\n\n  constructor(private max = 100) {}\n"), ("    this.data.set(key, value);\n", "    this.data.delete(key);\n    this.data.set(key, value);\n    if (this.data.size > this.max) this.data.delete(this.data.keys().next().value!);\n")]},
  HEAD + """import { Cache } from "../store/cache";
test("limit", () => {
  const c: any = new (Cache as any)(2);
  c.set("a", 1); c.set("b", 2); c.set("a", 3); c.set("c", 4);
  expect([c.get("a"), c.get("b"), c.get("c")]).toEqual([3, undefined, 4]);
  const d: any = new Cache();
  for (let i = 0; i < 101; i++) d.set("k" + i, i);
  expect([d.get("k0"), d.get("k1"), d.get("k100")]).toEqual([undefined, 1, 100]);
});
""")

task("v3-validate-signup", "multi-file",
  'validate() in forms/signup.ts only checks the email. Also require a password of at least 8 characters, and add the error "password too short" after any email error. errorText() in forms/message.ts must join all errors with "; " instead of showing only the first.',
  {"forms/signup.ts": """export type Signup = { email: string; password: string };

export function validate(input: Signup): string[] {
  const errors: string[] = [];
  if (!input.email.includes("@")) errors.push("invalid email");
  return errors;
}
""",
   "forms/message.ts": """import { validate, type Signup } from "./signup";

export const errorText = (input: Signup) => validate(input)[0] ?? "";
"""},
  {"forms/signup.ts": [('errors.push("invalid email");\n', 'errors.push("invalid email");\n  if (input.password.length < 8) errors.push("password too short");\n')],
   "forms/message.ts": [('validate(input)[0] ?? ""', 'validate(input).join("; ")')]},
  HEAD + """import { validate } from "../forms/signup";
import { errorText } from "../forms/message";
test("password", () => {
  expect(validate({ email: "x", password: "123" })).toEqual(["invalid email", "password too short"]);
  expect(errorText({ email: "x", password: "123" })).toBe("invalid email; password too short");
  expect(errorText({ email: "a@b", password: "12345678" })).toBe("");
});
""")

for id, category, instruction, repo, reference, test in tasks:
    d = ROOT / id
    def put(rel, text):
        p = d / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text)
    for k, v in repo.items(): put(f"repo/{k}", v)
    for k, v in reference.items(): put(f"reference/{k}", v)
    put("hidden/hidden.test.ts", test)
    put("instruction.md", instruction + "\n")
    sha = hashlib.sha1("".join(f"{k}\0{v}\0" for k, v in sorted(repo.items())).encode()).hexdigest()
    put("task.json", json.dumps({"id": id, "repo": "repo", "sha": sha, "instruction": "instruction.md", "hiddenTests": "hidden", "referencePatch": "reference", "allowlist": {"test": ["bun", "test"]}, "split": "heldout", "category": category}, indent=2) + "\n")
print(len(tasks), "tasks written")
