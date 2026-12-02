import { vesperTheme } from "@/lib/terminal-themes/vesper";
import type { Theme } from "@/components/ui/types";

/** termcn's Vesper theme. Plain text keeps the terminal's own colour (empty string), so it reads on any background. */
export const theme: Theme = { ...vesperTheme, colors: { ...vesperTheme.colors, foreground: "" } };

/**
 * Colours of the original Vesper editor theme (github.com/raunofreiberg/vesper). termcn's `vesper` theme only maps its
 * UI tokens, and its code component then paints keywords red. Comments are Vesper's 58% grey flattened on the background.
 */
export const VESPER = {
  background: "#101010",
  text: "",
  keyword: "#a0a0a0",
  punctuation: "#a0a0a0",
  name: "#ffc799",
  number: "#ffc799",
  string: "#99ffe4",
  comment: "#575757",
  gutter: "#505050",
} as const;
