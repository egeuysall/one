import { Box, Text, useApp } from "ink";
import { useEffect, useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { ThemeContext } from "@/hooks/use-theme";
import { clean } from "@/lib/model";
import { THEMES } from "@/lib/terminal-themes/palettes";
import type { Theme } from "@/components/ui/types";
import { current } from "../../../../training/settings.ts";

/** The colours in force: the saved theme, changeable while running with `/theme`. */
export function Themed({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() => THEMES[current().theme] ?? THEMES.brand!);
  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

export const Problem = ({ message }: { message: string }) => (
  <Alert variant="error" title="error">
    <Text>{clean(message)}</Text>
  </Alert>
);

/** Closes Ink after the first frame. Without it, piped output of a still screen is never written. */
export function useExitAfterRender(active = true) {
  const { exit } = useApp();
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => exit(), 0);
    return () => clearTimeout(timer);
  }, [active]);
}

type State<T> = { s: "running" } | { s: "done"; value: T } | { s: "failed"; message: string };

/** Runs one action once: spinner, then the result. With `json`, prints plain JSON for scripts. */
export function RunCommand<T>({ label, json, action, render, exitCode }: { label: string; json: boolean; action: () => Promise<T>; render: (value: T) => ReactNode; exitCode?: (value: T) => number }) {
  const { exit } = useApp();
  const [state, setState] = useState<State<T>>({ s: "running" });
  useEffect(() => {
    Promise.resolve()
      .then(action)
      .then(
        (value) => {
          process.exitCode = exitCode?.(value) ?? 0;
          if (json) process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
          setState({ s: "done", value });
          setTimeout(() => exit(), 0);
        },
        (e: unknown) => {
          const message = e instanceof Error ? e.message : String(e);
          process.exitCode = 1;
          if (json) process.stdout.write(`${JSON.stringify({ error: { message } })}\n`);
          setState({ s: "failed", message });
          setTimeout(() => exit(), 0);
        },
      );
    // Flags are fixed for the life of the process, so the action runs once.
  }, []);
  if (json) return null;
  return <Themed>{state.s === "running" ? <Spinner label={label} /> : state.s === "failed" ? <Problem message={state.message} /> : <Box flexDirection="column">{render(state.value)}</Box>}</Themed>;
}
