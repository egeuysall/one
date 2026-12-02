import type { Theme } from "@/components/ui/types";
import { vesperTheme } from "./vesper";

type Palette = { label: string; primary: string; success: string; error: string; warning: string; info: string; muted: string; border: string; on: string };

/**
 * One accent (`primary`) does most of the work: prompts, steps, the picker, the focus ring. Mint-like `success` and
 * red-like `error` keep their meaning in every theme. Plain text keeps the terminal's own colour (empty string) so a
 * theme never paints a background and reads on any terminal.
 */
const make = (name: string, p: Palette): Theme => ({
  name,
  border: { color: p.border, focusColor: p.primary, style: "round" },
  colors: {
    accent: p.primary, accentForeground: p.on,
    background: "",
    border: p.border,
    error: p.error, errorForeground: p.on,
    focusRing: p.primary,
    foreground: "",
    info: p.info, infoForeground: p.on,
    muted: p.border, mutedForeground: p.muted,
    primary: p.primary, primaryForeground: p.on,
    secondary: p.border, secondaryForeground: "",
    selection: p.primary, selectionForeground: p.on,
    success: p.success, successForeground: p.on,
    warning: p.warning, warningForeground: p.on,
  },
  spacing: { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 6: 6, 8: 8 },
  typography: { base: "", bold: true, lg: "bold", sm: "dim", xl: "bold" },
});

/** The brand colour: the warm clay orange Claude uses (#d97757). */
export const BRAND = "#d97757";

export const LABELS: Record<string, string> = {
  brand: "clay orange, the brand colour",
  vesper: "warm peach on near black",
  mono: "no colour at all",
  nord: "cold blue and grey",
  gruvbox: "warm yellow, retro",
  tokyo: "soft blue night",
  rosepine: "dusty rose",
  light: "dark text colours for light terminals",
};

export const THEMES: Record<string, Theme> = {
  brand: make("brand", { label: LABELS.brand!, primary: BRAND, success: "#8fe3b0", error: "#ff5c7a", warning: "#ffd166", info: "#7cc4ff", muted: "#8b8b8b", border: "#3d3d3d", on: "#101010" }),
  vesper: { ...vesperTheme, colors: { ...vesperTheme.colors, foreground: "" } },
  mono: make("mono", { label: LABELS.mono!, primary: "#ffffff", success: "#d4d4d4", error: "#ffffff", warning: "#bdbdbd", info: "#a3a3a3", muted: "#8b8b8b", border: "#4a4a4a", on: "#101010" }),
  nord: make("nord", { label: LABELS.nord!, primary: "#88c0d0", success: "#a3be8c", error: "#bf616a", warning: "#ebcb8b", info: "#81a1c1", muted: "#7b88a1", border: "#4c566a", on: "#2e3440" }),
  gruvbox: make("gruvbox", { label: LABELS.gruvbox!, primary: "#fabd2f", success: "#b8bb26", error: "#fb4934", warning: "#fe8019", info: "#83a598", muted: "#928374", border: "#504945", on: "#282828" }),
  tokyo: make("tokyo", { label: LABELS.tokyo!, primary: "#7aa2f7", success: "#9ece6a", error: "#f7768e", warning: "#e0af68", info: "#7dcfff", muted: "#565f89", border: "#3b4261", on: "#1a1b26" }),
  rosepine: make("rosepine", { label: LABELS.rosepine!, primary: "#ebbcba", success: "#9ccfd8", error: "#eb6f92", warning: "#f6c177", info: "#c4a7e7", muted: "#6e6a86", border: "#403d52", on: "#191724" }),
  light: make("light", { label: LABELS.light!, primary: "#c2410c", success: "#15803d", error: "#b91c1c", warning: "#a16207", info: "#1d4ed8", muted: "#6b7280", border: "#d1d5db", on: "#ffffff" }),
};
