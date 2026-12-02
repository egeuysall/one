import { Box, Text, useInput } from "ink";
import { useEffect, useState } from "react";

import { useTheme } from "@/hooks/use-theme";
import { useUnicode } from "@/hooks/use-unicode";

export interface SelectItem<T extends string> {
  value: T;
  label: string;
  hint?: string;
}

export interface SelectProps<T extends string> {
  title: string;
  items: SelectItem<T>[];
  /** The value in force now. It starts highlighted and is marked. */
  current?: T;
  onSelect: (value: T) => void;
  onCancel?: () => void;
  /** Called each time the highlight moves (and once at the start), for a live preview. */
  onHighlight?: (value: T) => void;
  width?: number;
}

/** One-column list. Up and down (or k and j) move, enter picks, esc leaves. */
export function Select<T extends string>({ title, items, current, onSelect, onCancel, onHighlight, width = 60 }: SelectProps<T>) {
  const theme = useTheme();
  const unicode = useUnicode();
  const [at, setAt] = useState(Math.max(0, items.findIndex((i) => i.value === current)));
  useEffect(() => { onHighlight?.(items[at]!.value); }, [at]);
  useInput((input, key) => {
    if (key.upArrow || input === "k") setAt((i) => (i + items.length - 1) % items.length);
    else if (key.downArrow || input === "j") setAt((i) => (i + 1) % items.length);
    else if (key.return) onSelect(items[at]!.value);
    else if (key.escape) onCancel?.();
    else if (/^[1-9]$/.test(input) && items[Number(input) - 1]) onSelect(items[Number(input) - 1]!.value);
  });
  const pointer = unicode ? "›" : ">";
  const tick = unicode ? "✓" : "*";
  const labelWidth = Math.max(...items.map((i) => i.label.length)) + 2;
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={theme.colors.border} paddingX={1} width={width}>
      <Text bold color={theme.colors.primary}>{title}</Text>
      {items.map((item, i) => {
        const on = i === at;
        return (
          <Box key={item.value}>
            <Text color={on ? theme.colors.primary : theme.colors.mutedForeground}>{on ? pointer : " "} </Text>
            <Box width={labelWidth} flexShrink={0}>
              <Text bold={on}>{item.label}</Text>
            </Box>
            <Text color={theme.colors.success}>{item.value === current ? `${tick} ` : "  "}</Text>
            {item.hint ? <Text color={theme.colors.mutedForeground} wrap="truncate-end">{item.hint}</Text> : null}
          </Box>
        );
      })}
      <Text color={theme.colors.mutedForeground}>up and down move, enter picks, esc leaves</Text>
    </Box>
  );
}
