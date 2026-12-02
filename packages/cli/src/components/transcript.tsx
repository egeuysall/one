// The parts of the chat that stay on screen: what you typed, what the agent did, what it wrote. Quiet on purpose:
// one accent for actions, mint for what is true, red for what is not, grey for everything else.
import { Box, Text } from "ink";
import type { ReactNode } from "react";

import { useTheme } from "@/hooks/use-theme";
import { useUnicode } from "@/hooks/use-unicode";
import { lineDiff } from "@/lib/linediff";
import { clean } from "@/lib/model";
import type { MenuItem } from "@/lib/menu";
import type { Change } from "../../../harness/src/stage.ts";
import { CLI_NAME } from "../../../config/src/index.ts";
import { MODELS, PERMISSIONS, type Effort, type ModelName, type Permission } from "../../../../training/settings.ts";

/** Rows of a diff shown before the rest is hidden. Hidden rows are said out loud, never silently dropped. */
export const MAX_DIFF_LINES = 600;

/** Glyphs with plain fallbacks for terminals that cannot draw them. */
export function useGlyphs() {
  const u = useUnicode();
  return { dot: u ? "●" : "*", arrow: u ? "›" : ">", branch: u ? "⎿" : "|_", tick: u ? "✓" : "+", cross: u ? "✗" : "x", rule: u ? "─" : "-", bar: u ? "▌" : "|", diamond: u ? "◆" : "*", sep: u ? "·" : "-" };
}

export function Banner({ width }: { width: number }) {
  const theme = useTheme();
  const g = useGlyphs();
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box columnGap={1}>
        <Text bold color={theme.colors.primary}>{CLI_NAME}</Text>
        <Text color={theme.colors.mutedForeground}>the code model runs on your machine</Text>
      </Box>
      <Text color={theme.colors.border}>{g.rule.repeat(Math.max(10, Math.min(width, 40)))}</Text>
    </Box>
  );
}

/** What you typed: a bar in the accent colour and your words, on the terminal's own background. */
export const UserLine = ({ children, width }: { children: ReactNode; width: number }) => {
  const theme = useTheme();
  const g = useGlyphs();
  return (
    <Box marginTop={1} width={width} columnGap={1}>
      <Box flexShrink={0}><Text color={theme.colors.primary}>{g.bar}</Text></Box>
      <Box flexShrink={1}><Text bold>{children}</Text></Box>
    </Box>
  );
};

/** A line you typed that waits for an empty line. */
export const HeldLine = ({ children }: { children: ReactNode }) => {
  const theme = useTheme();
  const g = useGlyphs();
  return (
    <Box columnGap={1}>
      <Text color={theme.colors.primary}>{g.arrow}</Text>
      <Text>{children}</Text>
    </Box>
  );
};

export const Step = ({ label }: { label: string }) => {
  const theme = useTheme();
  const g = useGlyphs();
  return (
    <Box columnGap={1}>
      <Box flexShrink={0}><Text color={theme.colors.primary}>{g.dot}</Text></Box>
      <Box flexShrink={1}><Text>{clean(label)}</Text></Box>
    </Box>
  );
};

export const Result = ({ ok, text }: { ok: boolean; text: string }) => {
  const theme = useTheme();
  const g = useGlyphs();
  return (
    <Box columnGap={1} paddingLeft={2}>
      <Box flexShrink={0}><Text color={theme.colors.mutedForeground}>{g.branch}</Text></Box>
      <Box flexShrink={1}><Text color={ok ? theme.colors.mutedForeground : theme.colors.error}>{clean(text)}</Text></Box>
    </Box>
  );
};

export const Fact = ({ text }: { text: string }) => {
  const theme = useTheme();
  const g = useGlyphs();
  const bad = /FAILED|not type checked|no command was run|new type error/.test(text);
  const good = /succeeded/.test(text);
  return (
    <Box columnGap={1}>
      <Box flexShrink={0}><Text color={bad ? theme.colors.error : good ? theme.colors.success : theme.colors.mutedForeground}>{bad ? g.cross : good ? g.tick : g.sep}</Text></Box>
      <Box flexShrink={1}><Text color={theme.colors.mutedForeground}>{clean(text)}</Text></Box>
    </Box>
  );
};

/** What the agent says at the end of a turn. `tone` colours the marker, never the words. */
export const Answer = ({ tone, children }: { tone: "ok" | "failed" | "plain"; children: string }) => {
  const theme = useTheme();
  const g = useGlyphs();
  const color = tone === "failed" ? theme.colors.error : tone === "ok" ? theme.colors.success : theme.colors.primary;
  const [first = "", ...rest] = clean(children).split("\n");
  return (
    <Box flexDirection="column" marginTop={1}>
      <Box columnGap={1}>
        <Box flexShrink={0}><Text color={color}>{tone === "plain" ? g.diamond : tone === "ok" ? g.tick : g.cross}</Text></Box>
        <Box flexShrink={1}><Text bold={tone !== "plain"}>{first}</Text></Box>
      </Box>
      {rest.length > 0 && <Box paddingLeft={2} flexDirection="column">{rest.map((l, i) => <Text key={i} color={theme.colors.mutedForeground}>{l}</Text>)}</Box>}
    </Box>
  );
};

/** One file's change: its name, how much moved, and every changed line with its number. */
export function FileDiff({ change }: { change: Change }) {
  const theme = useTheme();
  const g = useGlyphs();
  const all = lineDiff(change.before ?? "", change.after);
  const shown = all.slice(0, MAX_DIFF_LINES);
  const added = all.filter((l) => l.kind === "add").length;
  const removed = all.filter((l) => l.kind === "del").length;
  // Line numbers of the new file, counted over the lines that exist there.
  let oldAt = 0, newAt = 0;
  const numbered = shown.map((l) => {
    if (l.kind !== "add") oldAt++;
    if (l.kind !== "del") newAt++;
    return { ...l, n: l.kind === "del" ? oldAt : newAt };
  });
  const gutter = String(Math.max(oldAt, newAt, 1)).length;
  return (
    <Box flexDirection="column" marginTop={1}>
      <Box columnGap={1}>
        <Text color={theme.colors.primary}>{g.bar}</Text>
        <Text bold>{clean(change.path)}</Text>
        <Text color={theme.colors.mutedForeground}>{change.before === null ? "new file" : "changed"}</Text>
        <Text color={theme.colors.success}>+{added}</Text>
        {removed > 0 && <Text color={theme.colors.error}>-{removed}</Text>}
      </Box>
      {numbered.map((l, i) => (
        <Text key={i} wrap="truncate-end">
          <Text color={theme.colors.border}>{String(l.n).padStart(gutter)} </Text>
          {l.kind === "add" ? <Text color={theme.colors.success}>+ {clean(l.text)}</Text> : l.kind === "del" ? <Text color={theme.colors.error}>- {clean(l.text)}</Text> : <Text color={theme.colors.mutedForeground}>  {clean(l.text)}</Text>}
        </Text>
      ))}
      {all.length > shown.length && <Text color={theme.colors.error}>{all.length - shown.length} more lines are NOT shown. say n if you cannot check them.</Text>}
    </Box>
  );
}

/** One line under the input: the model, effort and permissions on the left, the folder on the right. */
export function StatusBar({ model, effort, permissions, width, held, mcp = 0, skills = [], cwd = "" }: { model: ModelName; effort: Effort; permissions: Permission; width: number; held: number; mcp?: number; skills?: string[]; cwd?: string }) {
  const theme = useTheme();
  const g = useGlyphs();
  const mode = permissions === "bypass" ? theme.colors.primary : permissions === "ask" ? theme.colors.success : theme.colors.mutedForeground;
  const extras = `${mcp > 0 ? ` ${g.sep} mcp ${mcp}` : ""}${skills.length ? ` ${g.sep} ${skills.map((n) => `/${n}`).join(" ")}` : ""}`;
  const left = `${model} ${g.sep} ${effort} ${g.sep} ${permissions}${extras}`;
  const held_ = `${held} line${held === 1 ? "" : "s"} held. enter runs them, esc drops them`;
  const hints = "/ commands  @ files  shift+tab mode";
  const place = cwd.length > 28 ? `…${cwd.slice(-27)}` : cwd;
  const right = held ? held_ : width > left.length + hints.length + place.length + 8 ? `${hints}   ${place}` : place;
  return (
    <Box justifyContent="space-between" width={width}>
      <Box columnGap={1}>
        <Text bold color={theme.colors.primary}>{model}</Text>
        <Text color={theme.colors.mutedForeground}>{g.sep} {effort}</Text>
        <Text color={mode}>{g.sep} {permissions}</Text>
        {mcp > 0 && <Text color={theme.colors.mutedForeground}>{g.sep} mcp {mcp}</Text>}
        {skills.length > 0 && <Text color={theme.colors.primary}>{g.sep} {skills.map((n) => `/${n}`).join(" ")}</Text>}
      </Box>
      {width > left.length + right.length + 2 && <Text color={theme.colors.mutedForeground}>{right}</Text>}
    </Box>
  );
}

/** The list above the input while a slash or an @ is being typed. The highlighted row is what enter picks. */
export function Menu({ items, selected, hint, rows = 8 }: { items: MenuItem[]; selected: number; hint: string; rows?: number }) {
  const theme = useTheme();
  if (!items.length) return null;
  // A window of `rows` that follows the highlight, so a long list (every command and skill) still fits.
  const first = Math.max(0, Math.min(selected - Math.floor(rows / 2), items.length - rows));
  const shown = items.slice(first, first + rows);
  const width = Math.min(34, Math.max(...items.map((i) => i.label.length)) + 2);
  const after = items.length - first - shown.length;
  return (
    <Box flexDirection="column" paddingLeft={1}>
      {shown.map((item, k) => {
        const on = first + k === selected;
        return (
          <Box key={`${item.label}-${first + k}`} columnGap={1}>
            <Box width={width} flexShrink={0}><Text bold={on} color={on ? theme.colors.primary : undefined} wrap="truncate-end">{item.label}</Text></Box>
            <Box flexShrink={1}><Text color={theme.colors.mutedForeground} wrap="truncate-end">{item.tag && item.tag !== "file" && item.tag !== "folder" ? `${item.tag}  ` : ""}{item.what}</Text></Box>
          </Box>
        );
      })}
      <Text color={theme.colors.mutedForeground}>{hint}{first > 0 ? `  ${first} above` : ""}{after > 0 ? `  ${after} more below` : ""}</Text>
    </Box>
  );
}

export const MODEL_ITEMS = (Object.keys(MODELS) as ModelName[]).map((value) => ({ value, label: value, hint: MODELS[value].detail }));
export const PERMISSION_ITEMS = (Object.keys(PERMISSIONS) as Permission[]).map((value) => ({ value, label: value, hint: PERMISSIONS[value] }));
