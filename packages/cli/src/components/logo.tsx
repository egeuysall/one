import { Text } from "ink";

import { useAnimation } from "@/hooks/use-animation";
import { useTheme } from "@/hooks/use-theme";

export const LOGO_WIDTH = 5;
/** Shown only while the agent works: how far the outer two dots are from the middle one, frame by frame. */
export const SPREAD = [0, 0, 0, 0, 1, 2, 2, 2, 1, 0] as const;
const DOT = "∙";

/** One frame as text, `LOGO_WIDTH` columns wide: one dot, or three when the outer two have split off. */
export function logoFrame(step: number): string {
  const gap = SPREAD[((step % SPREAD.length) + SPREAD.length) % SPREAD.length]!;
  const cells = Array<string>(LOGO_WIDTH).fill(" ");
  const middle = Math.floor(LOGO_WIDTH / 2);
  cells[middle] = DOT;
  if (gap > 0) { cells[middle - gap] = DOT; cells[middle + gap] = DOT; }
  return cells.join("");
}

export function Logo() {
  const theme = useTheme();
  const frame = useAnimation({ intervalMs: 110 });
  return <Text color={theme.colors.primary}>{logoFrame(frame)}</Text>;
}
