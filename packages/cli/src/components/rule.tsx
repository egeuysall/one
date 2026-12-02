import { Box, Text } from "ink";
import type { ReactNode } from "react";

import { useTheme } from "@/hooks/use-theme";
import { useGlyphs } from "@/components/transcript";

/** A full-width line above or below the input. `label` sits in it, as `── label ─────`, and `labelWidth` is its width. */
export function Rule({ width, label, labelWidth = 0, focused = false }: { width: number; label?: ReactNode; labelWidth?: number; focused?: boolean }) {
  const theme = useTheme();
  const g = useGlyphs();
  const color = focused ? theme.colors.primary : theme.colors.border;
  if (!label) return <Text color={color}>{g.rule.repeat(Math.max(1, width))}</Text>;
  return (
    <Box>
      <Text color={color}>{g.rule.repeat(2)} </Text>
      {label}
      <Text color={color}> {g.rule.repeat(Math.max(1, width - 4 - labelWidth))}</Text>
    </Box>
  );
}
