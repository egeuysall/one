import { Box, Text } from "ink";
import { Code, CodeLine } from "@/components/ui/code";
import { StatusMessage } from "@/components/ui/status-message";
import { useTheme } from "@/hooks/use-theme";
import type { Fix, Written } from "@/lib/model";
import { VESPER } from "@/lib/theme";

/** One line of TypeScript, coloured by termcn's highlighter in Vesper. */
const Highlighted = ({ line }: { line: string }) => (
  <CodeLine line={line || " "} keywordColor={VESPER.keyword} stringColor={VESPER.string} numberColor={VESPER.number} commentColor={VESPER.comment} operatorColor={VESPER.punctuation} plainColor={VESPER.text} />
);

export const WrittenView = ({ w }: { w: Written }) => (
  <Box flexDirection="column" gap={1}>
    <Code>{w.code}</Code>
    <Box flexDirection="column">
      {w.parses ? (
        <StatusMessage variant="warning">parses, but not tested. check the logic yourself.</StatusMessage>
      ) : (
        <StatusMessage variant="error">{w.looped ? "failed: the model got stuck repeating itself. cut off there." : "failed: not a complete function."}</StatusMessage>
      )}
      {!w.parses && <Text dimColor>{"  "}it does better with types and a description: {"{"} // what it does</Text>}
      <Text dimColor>
        {"  "}{w.model} model, {w.seconds.toFixed(1)}s
      </Text>
    </Box>
  </Box>
);

/** Lines that differ, found by trimming the equal start and end. The model makes one small edit. */
export function changedLines(before: string, after: string) {
  const a = before.split("\n"), b = after.split("\n");
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return { same: a.slice(0, head), removed: a.slice(head, a.length - tail), added: b.slice(head, b.length - tail), rest: a.slice(a.length - tail) };
}

const Lines = ({ lines, mark, color, plain }: { lines: string[]; mark: string; color?: string; plain?: boolean }) => (
  <>
    {lines.map((line, i) => (
      <Box key={i}>
        <Box width={2} flexShrink={0}>
          <Text color={color}>{mark}</Text>
        </Box>
        {plain ? <Text color={color}>{line || " "}</Text> : <Highlighted line={line} />}
      </Box>
    ))}
  </>
);

export const FixView = ({ f }: { f: Fix }) => {
  const { colors } = useTheme();
  const d = f.after === null ? null : changedLines(f.before, f.after);
  return (
    <Box flexDirection="column" gap={1}>
      <Box gap={1}>
        <Text bold>{f.name}</Text>
        <Text dimColor>{f.file}</Text>
      </Box>
      {d ? (
        <Box flexDirection="column">
          <Lines lines={d.same} mark=" " />
          <Lines lines={d.removed} mark="-" color={colors.error} plain />
          <Lines lines={d.added} mark="+" color={colors.success} />
          <Lines lines={d.rest} mark=" " />
        </Box>
      ) : (
        <Code showLineNumbers={false}>{f.reply || "(empty reply)"}</Code>
      )}
      <Box flexDirection="column">
        {f.status === "applied" && <StatusMessage variant="success">written to the file. it can still be wrong, so read it.</StatusMessage>}
        {f.status === "preview" && <StatusMessage variant="warning">preview only. your file is unchanged. add --apply to write it.</StatusMessage>}
        {(f.status === "rejected" || f.status === "invalid") && <StatusMessage variant="error">not applied: {f.reasons[0] ?? "rejected"}</StatusMessage>}
        <Text dimColor>
          {"  "}repair model, {f.seconds.toFixed(1)}s
        </Text>
      </Box>
    </Box>
  );
};
