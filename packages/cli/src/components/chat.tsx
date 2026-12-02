import { Box, Static, Text, useApp, useInput, useStdout } from "ink";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Select } from "@/components/ui/select";
import { Logo } from "@/components/logo";
import { Rule } from "@/components/rule";
import { TextInput } from "@/components/ui/text-input";
import { Answer, Banner, Fact, FileDiff, HeldLine, MODEL_ITEMS, Menu, PERMISSION_ITEMS, Result, StatusBar, Step, UserLine } from "@/components/transcript";
import { useTheme, useThemeUpdater } from "@/hooks/use-theme";
import { COMMAND_LIST, mentionItems, slashItems, trailingSlash, type MenuItem } from "@/lib/menu";
import { LABELS, THEMES } from "@/lib/terminal-themes/palettes";
import { clean } from "@/lib/model";
import { missingModelFiles } from "@/lib/writer";
import { sandboxRunner, type AgentEvent, type Turn } from "../../../harness/src/agent.ts";
import { Memory } from "../../../harness/src/memory.ts";
import { insertMention, listPaths, trailingMention, type Mention } from "../../../../training/mentions.ts";
import { McpHub } from "../../../../training/mcp.ts";
import { COMMANDS, Pilot } from "../../../../training/pilot.ts";
import { looksLikeLine, parseLine } from "../../../../training/prompt.ts";
import { discoverSkills, skillsIn, type Skill } from "../../../../training/skills.ts";
import { current, EFFORTS, EFFORT_NAMES, MODEL_NAMES, PERMISSION_NAMES, THEME_NAMES, update, type Effort, type ModelName, type Permission, type Settings, type ThemeName } from "../../../../training/settings.ts";
import { CLI_NAME } from "../../../config/src/index.ts";
import { IMAGE } from "../../../eval/src/task.ts";

type Line = { id: number; node: ReactNode };
type Picker = "model" | "effort" | "permissions" | "theme" | "mcp" | null;

const HELP = [
  "say what you want in english, or type examples like total([1, 2]) => 3. an empty line sends the examples.",
  "english goes to the director (a local model that only plans). our own model writes every function.",
  ...COMMANDS.map(([how, what]) => `  ${how}\n      ${what}`),
  "/model [mini|small|pro]   /effort [low|medium|high|ultra]   /permissions [bypass|ask|plan]   shift+tab cycles permissions (bypass runs any command, ask checks each one, plan writes PLAN.md and runs nothing)",
  "/theme [name]   colours.   @ points at a file or folder.   /skills lists skills: write `use /name` in a request to use one.",
  "/mcp [server]   connect or disconnect a tool server from ~/.one/mcp.json. Connected tools help the director plan.",
  "/note <text>   remember something about this project (the director sees it)    /memory   notes and past requests",
  "/forget [n]   delete notes    /clear   forget past requests",
  "/quit     leave. esc stops a command.",
];

/** What really happened, written by code so the model cannot overstate it. */
export function facts(turn: Turn): string[] {
  const out: string[] = [];
  const stale = (c: Turn["commands"][number]) => (c.current ? "" : " (ran before the last edit)");
  for (const c of turn.commands) out.push(`ran ${c.command}: ${c.ok ? "succeeded" : "FAILED"}${stale(c)}`);
  if (turn.changes.length && !turn.typeChecked) out.push("not type checked: the project is too large.");
  if (turn.changes.length && !turn.commands.some((c) => c.current)) out.push("no command was run after the last edit.");
  if (turn.newTypeErrors.length) out.push(`${turn.newTypeErrors.length} new type error(s): ${turn.newTypeErrors.slice(0, 3).join(" | ")}`);
  if (!turn.changes.length) out.push("no files changed.");
  return out;
}

/** `/mod` is `/model`. A skill with exactly that name wins over a command that only starts with it. */
function resolveCommand(typed: string, skills: Skill[]): string | null {
  const exact = COMMAND_LIST.find(([name]) => name === typed)?.[0];
  if (exact) return exact;
  if (skills.some((s) => `/${s.name.toLowerCase()}` === typed.toLowerCase())) return null;
  return COMMAND_LIST.find(([name]) => name.startsWith(typed))?.[0] ?? typed;
}
const cycle = <T extends string>(all: readonly T[], now: T): T => all[(all.indexOf(now) + 1) % all.length]!;

export function Chat({ dir }: { dir: string }) {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const theme = useTheme();
  const setTheme = useThemeUpdater();
  const width = Math.max(30, Math.min(100, (stdout.columns || 80) - 2));
  const [cfg, setCfg] = useState<Settings>(() => current());
  const next = useRef(1);
  const [lines, setLines] = useState<Line[]>(() => [{ id: 0, node: <Banner width={width} /> }]);
  const [value, setValue] = useState("");
  /** Prompt lines typed so far. An empty line sends them. */
  const [held, setHeld] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [review, setReview] = useState<number | null>(null);
  /** A command waiting for a yes or no (permissions: ask). */
  const [approving, setApproving] = useState<{ what: string; answer: (yes: boolean) => void } | null>(null);
  const [picker, setPicker] = useState<Picker>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const skills = useMemo(() => discoverSkills(), []);
  const hub = useRef(new McpHub());
  const [servers, setServers] = useState(() => hub.current.servers());
  const [paths, setPaths] = useState<Mention[]>(() => listPaths(dir));
  /** Skills named on a line of their own, kept for the next request. */
  const [pending, setPending] = useState<string[]>([]);
  const [menuAt, setMenuAt] = useState(0);
  const memory = useRef<Memory | null>(null);
  const agent = useRef<Pilot | null>(null);
  const stop = useRef<AbortController | null>(null);

  const add = (node: ReactNode) => { const id = next.current++; setLines((l) => [...l, { id, node }]); };
  const info = (text: string) => add(<Text color={theme.colors.mutedForeground}>{clean(text)}</Text>);
  const fail = (e: unknown) => add(<Text color={theme.colors.error}>{clean(e instanceof Error ? e.message : String(e))}</Text>);
  const change = (patch: Partial<Settings>, said: string) => { setCfg(update(patch)); info(said); };

  useEffect(() => {
    try {
      const missing = missingModelFiles();
      if (missing.length) throw new Error(`the model files are missing: ${missing.join(", ")}. run ${CLI_NAME} doctor.`);
      memory.current = new Memory(dir);
      agent.current = new Pilot({ root: dir, memory: memory.current, run: sandboxRunner(IMAGE), mcp: hub.current, approve: (what) => new Promise<boolean>((resolve) => setApproving({ what, answer: resolve })) });
    } catch (e) {
      setBroken(e instanceof Error ? e.message : String(e));
    }
    return () => { stop.current?.abort(); agent.current?.dispose(); hub.current.dispose(); };
  }, []);

  useEffect(() => {
    if (busy === null) return;
    const timer = setInterval(() => setSeconds((s) => s + 1), 1_000);
    return () => clearInterval(timer);
  }, [busy === null]);

  const onEvent = (e: AgentEvent) => {
    if (e.type === "thinking") setBusy(e.what);
    else if (e.type === "tool") { setBusy(e.label); add(<Step label={e.label} />); }
    else add(<Result ok={e.ok} text={e.summary} />);
  };

  /** What happens to a finished change depends on the permission mode. */
  const settle = (turn: Turn) => {
    const pilot = agent.current!;
    if (!pilot.waiting) return;
    const mode = current().permissions;
    if (mode === "plan") {
      pilot.resolve(false);
      return info("plan mode: nothing was built. shift+tab changes the mode.");
    }
    // Bypass writes without asking, but only a change that passed its checks and added no type error.
    if (mode === "bypass" && turn.status === "done" && !turn.newTypeErrors.length) {
      try { return add(<Answer tone="ok">{`wrote ${pilot.resolve(true).join(", ")}`}</Answer>); } catch (e) { return fail(e); }
    }
    setReview(turn.changes.length);
  };

  const ask = async (request: string, used: Skill[] = []) => {
    const controller = (stop.current = new AbortController());
    setSeconds(0);
    setBusy("starting");
    // Let the spinner draw before the synchronous copy and type check.
    await new Promise((r) => setTimeout(r, 30));
    try {
      const turn = await agent.current!.send(request, { onEvent, signal: controller.signal, skills: used });
      const edited = turn.changes.length > 0;
      add(
        <Box flexDirection="column">
          {turn.status === "stopped" ? <Answer tone="failed">stopped. nothing written.</Answer> : <Answer tone={turn.status === "failed" ? "failed" : edited ? "ok" : "plain"}>{turn.answer}</Answer>}
          {agent.current!.waiting && turn.changes.map((c) => <FileDiff key={c.path} change={c} />)}
          {(edited || turn.commands.length > 0) && <Box flexDirection="column" marginTop={1}>{facts(turn).map((f, i) => <Fact key={i} text={f} />)}</Box>}
        </Box>,
      );
      settle(turn);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
      setPaths(listPaths(dir));
    }
  };

  /** Connects the server if it is off, disconnects it if it is on. */
  const toggleServer = async (name: string) => {
    try {
      if (hub.current.connected.has(name)) { hub.current.disconnect(name); info(`disconnected ${name}`); }
      else {
        info(`connecting ${name}...`);
        const c = await hub.current.connect(name);
        info(`connected ${name}: ${c.tools.length} tool${c.tools.length === 1 ? "" : "s"}${c.tools.length ? ` (${c.tools.slice(0, 4).map((t) => t.name).join(", ")}${c.tools.length > 4 ? ", ..." : ""})` : ""}`);
      }
    } catch (e) { fail(e); }
    setServers(hub.current.servers());
  };

  /** `/model pro` sets it. `/model` alone opens the picker. */
  const choose = <T extends string>(arg: string, all: readonly T[], what: string, open: Picker, apply: (v: T) => void) => {
    if (!arg) return setPicker(open);
    if (!all.includes(arg as T)) return info(`${what} is one of: ${all.join(", ")}.`);
    apply(arg as T);
  };

  const slash = (text: string) => {
    const [typed = "", ...rest] = text.split(/\s+/);
    const name = (resolveCommand(typed, skills) ?? "").slice(1);
    const arg = rest.join(" ");
    const mem = memory.current!;
    if (name === "quit" || name === "exit") return exit();
    if (name === "help") return HELP.forEach(info);
    if (name === "model") return choose<ModelName>(arg, MODEL_NAMES, "model", "model", (m) => change({ model: m }, `model: ${m}`));
    if (name === "effort") return choose<Effort>(arg, EFFORT_NAMES, "effort", "effort", (e) => change({ effort: e }, `effort: ${e} (${EFFORTS[e].detail})`));
    if (name === "permissions") return choose<Permission>(arg, PERMISSION_NAMES, "permissions", "permissions", (p) => change({ permissions: p }, `permissions: ${p}`));
    if (name === "theme") return choose<ThemeName>(arg, THEME_NAMES, "theme", "theme", (t) => { setTheme(THEMES[t]!); change({ theme: t }, `theme: ${t}`); });
    if (name === "skills") {
      if (!skills.length) return info("no skills found. a skill is a folder with a SKILL.md in ~/.one/skills, ~/.skills, ~/.claude/skills, ~/.agents/skills or ~/.codex/skills.");
      info(`${skills.length} skills. type / and a few letters of one to find it. the first ones:`);
      return skills.slice(0, 6).forEach((k) => info(`/${k.name}  ${k.description}`));
    }
    if (name === "mcp") {
      const all = hub.current.servers();
      if (!all.length) return info('no servers. add them to ~/.one/mcp.json: { "servers": { "docs": { "command": "npx", "args": ["-y", "some-mcp-server"] } } }');
      if (!arg) return setPicker("mcp");
      const hit = all.find((x) => x.name === arg) ?? all.find((x) => x.name.startsWith(arg));
      return hit ? void toggleServer(hit.name) : info(`servers: ${all.map((x) => x.name).join(", ")}`);
    }
    if (name === "note") {
      if (!arg) return info("note what? example: /note we use bun, not npm");
      mem.remember(arg);
      return info("saved. the director sees your notes with every request. /memory lists them.");
    }
    if (name === "memory") {
      if (!mem.notes.length && !mem.turns.length) return info("nothing remembered yet.");
      mem.notes.forEach((n, i) => info(`note ${i + 1}: ${n}`));
      mem.turns.slice(-5).forEach((t) => info(`asked: ${t.request}`));
      return info(`stored in ${mem.path}`);
    }
    if (name === "forget") {
      const n = arg ? Number(arg) : undefined;
      if (n !== undefined && !(Number.isInteger(n) && n >= 1 && n <= mem.notes.length)) return info("there is no note with that number.");
      mem.forget(n);
      return info(n === undefined ? "all notes deleted." : `note ${n} deleted.`);
    }
    if (name === "clear") { mem.clearTurns(); return info("earlier requests forgotten. notes kept."); }
    info("unknown command. /help lists them.");
  };

  const submit = (text: string) => {
    const line = text.trim();
    setValue("");
    if (line === "quit" || line === "exit") return exit();
    if (line.startsWith("/") && resolveCommand(line.split(/\s+/)[0]!, skills) !== null) return void slash(line);
    if (looksLikeLine(line)) {
      const parsed = parseLine(line);
      if ("problem" in parsed) return fail(parsed.problem);
      add(<HeldLine>{clean(parsed.text)}</HeldLine>);
      return setHeld((h) => [...h, parsed.text]);
    }
    if (!line && held.length) {
      setHeld([]);
      return void ask(held.join("\n"), pendingSkills());
    }
    // `use /name` or `/name`: the skills named go to the director with this request.
    const { used, rest } = skillsIn(line, skills);
    if (used.length && !rest) {
      setPending((p) => [...new Set([...p, ...used.map((k) => k.name)])]);
      return info(`${used.map((k) => `/${k.name}`).join(" ")} will be used for your next request.`);
    }
    add(<UserLine width={width}>{clean(line || "fix")}</UserLine>);
    void ask(used.length ? rest : line || "fix", [...pendingSkills(), ...used.filter((k) => !pending.includes(k.name))]);
  };
  const pendingSkills = () => { const list = skills.filter((k) => pending.includes(k.name)); if (list.length) setPending([]); return list; };

  /** A paste arrives in one piece with its line breaks inside. Each finished line counts as typed. */
  const typed = (text: string) => {
    const parts = text.split(/\r\n|\r|\n/);
    const rest = parts.pop()!;
    const full = parts.filter((p) => p.trim());
    // Only prompt lines are taken this way: two pasted commands must not run at once.
    if (!full.every((p) => looksLikeLine(p.trim()))) return setValue([...full, rest].join(" ").trim());
    for (const part of full) submit(part);
    setValue(rest);
  };

  // What the menu offers for the text typed so far: files after an @, commands and skills after a slash.
  const at = trailingMention(value);
  const slashed = at ? null : trailingSlash(value);
  const items: MenuItem[] = busy !== null || review !== null || picker ? [] : at ? mentionItems(paths, at.query) : slashed ? slashItems(slashed.typed, slashed.atStart, skills, servers) : [];
  useEffect(() => setMenuAt(0), [value]);

  /** Does what the highlighted row says: run the command, flip the server, or put the text in the input. */
  const pickItem = (item: MenuItem) => {
    const a = item.action;
    if (a.kind === "command") { setValue(""); return slash(a.command); }
    if (a.kind === "mcp") { setValue(""); return void toggleServer(a.server); }
    const start = at ? at.start : slashed!.start;
    setValue(`${value.slice(0, start)}${a.text}`);
  };

  useInput((input, key) => {
    if (picker) return; // the picker has the keys
    if (items.length) {
      if (key.upArrow) return setMenuAt((i) => (i + items.length - 1) % items.length);
      if (key.downArrow) return setMenuAt((i) => (i + 1) % items.length);
      if (key.tab && !key.shift) return pickItem(items[Math.min(menuAt, items.length - 1)]!);
    }
    if (key.tab && key.shift) {
      // Silent: the status bar shows the mode, and a line for every press would fill the screen.
      return setCfg(update({ permissions: cycle(PERMISSION_NAMES, current().permissions) }));
    }
    if (key.escape) {
      if (busy !== null) { stop.current?.abort(); setBusy("stopping"); }
      else if (held.length) { setHeld([]); info("dropped those lines."); }
      return;
    }
    if (approving) {
      if (input === "y" || input === "n" || key.escape) { approving.answer(input === "y"); setApproving(null); }
      return;
    }
    if (review === null || (input !== "y" && input !== "n")) return;
    setReview(null);
    try {
      const written = agent.current!.resolve(input === "y");
      info(input === "y" ? `wrote ${written.join(", ")}` : "discarded. your files are unchanged.");
    } catch (e) {
      fail(e);
    }
  });

  if (broken) return <Text color={theme.colors.error}>{clean(broken)}</Text>;
  const rows = stdout.rows || 24;
  const home = process.env.HOME;
  const shortDir = home && dir.startsWith(home) ? `~${dir.slice(home.length)}` : dir;
  const working = busy === null ? "" : `${clean(busy)} · ${seconds}s · esc stops`;
  return (
    <>
      <Static items={lines}>{(l) => <Box key={l.id} flexDirection="column">{l.node}</Box>}</Static>
      {/* Before the first request the input sits at the bottom of the screen, as pi's does. */}
      <Box flexDirection="column" marginTop={1} {...(lines.length === 1 ? { height: Math.max(8, rows - 6), justifyContent: "flex-end" as const } : {})}>
        {picker === "model" ? (
          <Select title="model" items={MODEL_ITEMS} current={cfg.model} width={Math.min(width, 78)} onCancel={() => setPicker(null)} onSelect={(m) => { setPicker(null); change({ model: m }, `model: ${m}`); }} />
        ) : picker === "effort" ? (
          <Select title="effort" items={EFFORT_NAMES.map((value) => ({ value, label: value, hint: EFFORTS[value].detail }))} current={cfg.effort} width={Math.min(width, 78)} onCancel={() => setPicker(null)} onSelect={(e) => { setPicker(null); change({ effort: e }, `effort: ${e} (${EFFORTS[e].detail})`); }} />
        ) : picker === "permissions" ? (
          <Select title="permissions" items={PERMISSION_ITEMS} current={cfg.permissions} width={Math.min(width, 78)} onCancel={() => setPicker(null)} onSelect={(p) => { setPicker(null); change({ permissions: p }, `permissions: ${p}`); }} />
        ) : picker === "theme" ? (
          <Select title="theme" items={THEME_NAMES.map((value) => ({ value, label: value, hint: LABELS[value] ?? "" }))} current={cfg.theme} width={Math.min(width, 78)} onHighlight={(t) => setTheme(THEMES[t]!)} onCancel={() => { setPicker(null); setTheme(THEMES[cfg.theme]!); }} onSelect={(t) => { setPicker(null); setTheme(THEMES[t]!); change({ theme: t }, `theme: ${t}`); }} />
        ) : picker === "mcp" ? (
          <Select title="mcp servers" items={servers.map((x) => ({ value: x.name, label: x.name, hint: x.connected ? `connected, ${x.tools} tools. enter disconnects` : `${x.command}. enter connects` }))} current={servers.find((x) => x.connected)?.name} width={Math.min(width, 78)} onCancel={() => setPicker(null)} onSelect={(name) => { setPicker(null); void toggleServer(name); }} />
        ) : (
          <>
            {busy === null && review === null && <Menu items={items} selected={Math.min(menuAt, Math.max(0, items.length - 1))} hint={at ? "up and down choose, enter or tab inserts the path" : "up and down choose, enter picks"} />}
            <Rule width={width} focused={busy === null} />
            {approving ? (
              <Box columnGap={1} paddingLeft={1}>
                <Text bold color={theme.colors.primary} wrap="truncate-end">run {clean(approving.what).slice(0, Math.max(10, width - 20))}?</Text>
                <Text bold>y</Text><Text color={theme.colors.mutedForeground}>/</Text><Text bold>n</Text>
              </Box>
            ) : busy !== null ? (
              <Box paddingLeft={0}>
                <Logo />
                <Box flexShrink={1}><Text color={theme.colors.mutedForeground} wrap="truncate-end"> {working}</Text></Box>
              </Box>
            ) : review !== null ? (
              <Box columnGap={1} paddingLeft={1}>
                <Text bold color={theme.colors.primary}>apply these changes to {review} file{review === 1 ? "" : "s"}?</Text>
                <Text bold>y</Text><Text color={theme.colors.mutedForeground}>/</Text><Text bold>n</Text>
              </Box>
            ) : (
              <TextInput bordered={false} paddingX={1} value={value} onValueChange={typed} onSubmit={(t) => (items.length ? pickItem(items[Math.min(menuAt, items.length - 1)]!) : submit(t))} placeholder={held.length ? "another line, or enter to go" : `ask ${CLI_NAME}`} width={width} autoFocus />
            )}
            <Rule width={width} focused={busy === null} />
            <StatusBar model={cfg.model} effort={cfg.effort} permissions={cfg.permissions} width={width} held={held.length} mcp={servers.filter((x) => x.connected).length} skills={pending} cwd={shortDir} />
          </>
        )}
      </Box>
    </>
  );
}
