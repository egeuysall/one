import { useIsScreenReaderEnabled, Box, Text } from "ink";

import { useTheme } from "@/hooks/use-theme";
import { useUnicode } from "@/hooks/use-unicode";
import { resolveBorderStyle } from "@/lib/terminal-style";
import { VESPER } from "@/lib/theme";
import type { BorderStyle } from "@/components/ui/types";

export interface CodeProps {
  children: string;
  language?: string;
  inline?: boolean;
  borderStyle?: BorderStyle;
  showLineNumbers?: boolean;
  lineNumberSeparator?: string;
  keywordColor?: string;
  stringColor?: string;
  numberColor?: string;
  commentColor?: string;
  operatorColor?: string;
  plainColor?: string;
  "aria-label"?: string;
}

const KEYWORDS = new Set([
  "const",
  "let",
  "var",
  "function",
  "return",
  "if",
  "else",
  "import",
  "export",
  "from",
  "class",
  "interface",
  "type",
  "async",
  "await",
  "new",
  "this",
  "true",
  "false",
  "null",
  "undefined",
  "void",
  "typeof",
  "instanceof",
  "in",
  "of",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "break",
  "continue",
  "try",
  "catch",
  "finally",
  "throw",
  "extends",
  "implements",
  "static",
  "public",
  "private",
  "protected",
  "readonly",
  "enum",
  "default",
  "delete",
  "yield",
  "super",
]);

// tsact change
const CONSTANTS = new Set(["true", "false", "null", "undefined"]);
const TYPES = new Set(["string", "number", "boolean", "unknown", "any", "never", "object", "bigint", "symbol"]);

const OPERATORS = /^[=+\-*/<>!&|?%^~]+$/;

interface Token {
  text: string;
  // tsact change: "name" is a function or type name, as Vesper colours both.
  kind: "keyword" | "string" | "number" | "comment" | "operator" | "name" | "plain";
}

const tokenizeLine = (line: string): Token[] => {
  const trimmed = line.trimStart();
  // tsact change: block comment lines count as comments too.
  if (trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("* ")) {
    return [{ kind: "comment", text: line }];
  }

  const tokens: Token[] = [];
  let i = 0;

  while (i < line.length) {
    if (line[i] === "/" && line[i + 1] === "/") {
      tokens.push({ kind: "comment", text: line.slice(i) });
      break;
    }

    const quote = line[i];
    if (quote === '"' || quote === "'" || quote === "`") {
      let j = i + 1;
      while (j < line.length && line[j] !== quote) {
        if (line[j] === "\\") {
          j += 1;
        }
        j += 1;
      }
      j += 1;
      tokens.push({ kind: "string", text: line.slice(i, j) });
      i = j;
      continue;
    }

    if (/[0-9]/.test(line[i])) {
      let j = i;
      while (j < line.length && /[0-9._xXa-fA-FbBoO]/.test(line[j])) {
        j += 1;
      }
      tokens.push({ kind: "number", text: line.slice(i, j) });
      i = j;
      continue;
    }

    if (/[a-zA-Z_$]/.test(line[i])) {
      let j = i;
      while (j < line.length && /[a-zA-Z0-9_$]/.test(line[j])) {
        j += 1;
      }
      const word = line.slice(i, j);
      // tsact change: constants are coloured like numbers; calls, declarations and types are names.
      const called = /^\s*(<[^<>()]*>)?\(/.test(line.slice(j));
      tokens.push({
        kind: CONSTANTS.has(word) ? "number" : KEYWORDS.has(word) ? "keyword" : called || TYPES.has(word) || /^[A-Z]/.test(word) ? "name" : "plain",
        text: word,
      });
      i = j;
      continue;
    }

    if (/[=+\-*/<>!&|?%^~]/.test(line[i])) {
      let j = i;
      while (j < line.length && OPERATORS.test(line[j])) {
        j += 1;
      }
      tokens.push({ kind: "operator", text: line.slice(i, j) });
      i = j;
      continue;
    }

    // tsact change: Vesper greys punctuation like operators.
    tokens.push({ kind: /[()[\]{}.,;:]/.test(line[i]) ? "operator" : "plain", text: line[i] });
    i += 1;
  }

  return tokens;
};

// tsact change: exported, and one wrapping <Text> instead of a row of boxes, which squeezed tokens on narrow terminals.
export const CodeLine = ({
  line,
  keywordColor,
  stringColor,
  numberColor,
  commentColor: _commentColor,
  operatorColor,
  plainColor,
}: {
  line: string;
  keywordColor: string;
  stringColor: string;
  numberColor: string;
  commentColor: string;
  operatorColor: string;
  plainColor: string;
}) => {
  const tokens = tokenizeLine(line);

  return (
    <Text wrap="wrap">
      {tokens.map((token, idx) => {
        switch (token.kind) {
          case "keyword": {
            return (
              <Text key={idx} color={keywordColor}>
                {token.text}
              </Text>
            );
          }
          case "string": {
            return (
              <Text key={idx} color={stringColor}>
                {token.text}
              </Text>
            );
          }
          case "number": {
            return (
              <Text key={idx} color={numberColor}>
                {token.text}
              </Text>
            );
          }
          case "name": {
            return (
              <Text key={idx} color={VESPER.name}>
                {token.text}
              </Text>
            );
          }
          case "comment": {
            return (
              <Text key={idx} color={_commentColor}>
                {token.text}
              </Text>
            );
          }
          case "operator": {
            return (
              <Text key={idx} color={operatorColor}>
                {token.text}
              </Text>
            );
          }
          default: {
            return (
              <Text key={idx} color={plainColor}>
                {token.text}
              </Text>
            );
          }
        }
      })}
    </Text>
  );
};

export const Code = ({
  children,
  language,
  inline = false,
  borderStyle = "single",
  showLineNumbers = true,
  lineNumberSeparator,
  keywordColor: keywordColorProp,
  stringColor: stringColorProp,
  numberColor: numberColorProp,
  commentColor: commentColorProp,
  operatorColor: operatorColorProp,
  plainColor: plainColorProp,
  "aria-label": ariaLabel,
}: CodeProps) => {
  const unicode = useUnicode();
  const theme = useTheme();
  const isScreenReaderEnabled = useIsScreenReaderEnabled();
  const resolvedLineNumberSeparator =
    lineNumberSeparator ?? (unicode ? "│ " : "| ");

  const keywordColor = keywordColorProp ?? VESPER.keyword;
  const stringColor = stringColorProp ?? VESPER.string;
  const numberColor = numberColorProp ?? VESPER.number;
  const commentColor = commentColorProp ?? VESPER.comment;
  const operatorColor = operatorColorProp ?? VESPER.punctuation;
  const plainColor = plainColorProp ?? VESPER.text;

  const lines = children.split("\n");

  if (isScreenReaderEnabled) {
    return (
      <Text aria-label={ariaLabel ?? `${language ?? "Code"}: ${children}`}>
        {""}
      </Text>
    );
  }

  if (inline) {
    const displayLine = lines[0] ?? "";
    return (
      <Box
        borderStyle={resolveBorderStyle(borderStyle, unicode)}
        borderColor={theme.colors.border}
        paddingX={1}
      >
        {ariaLabel && <Text aria-label={ariaLabel}>{""}</Text>}
        <CodeLine
          line={displayLine}
          keywordColor={keywordColor}
          stringColor={stringColor}
          numberColor={numberColor}
          commentColor={commentColor}
          operatorColor={operatorColor}
          plainColor={plainColor}
        />
      </Box>
    );
  }

  const lineNumberWidth = String(lines.length).length;

  return (
    // tsact change: no border or background, and plain text keeps the terminal's own color.
    <Box flexDirection="column">
      {ariaLabel && <Text aria-label={ariaLabel}>{""}</Text>}
      {language && (
        <Box justifyContent="flex-end" paddingX={1}>
          <Text color={theme.colors.mutedForeground}>{language}</Text>
        </Box>
      )}
      {lines.map((line, idx) => (
        <Box key={idx} flexDirection="row" paddingX={1}>
          {/* tsact change: the gutter never shrinks when a long line wraps. */}
          {showLineNumbers && (
            <Box flexShrink={0}>
              <Text color={VESPER.gutter}>
                {String(idx + 1).padStart(lineNumberWidth, " ")}{" "}
              </Text>
              <Text color={VESPER.gutter}>
                {resolvedLineNumberSeparator}
              </Text>
            </Box>
          )}
          <CodeLine
            line={line}
            keywordColor={keywordColor}
            stringColor={stringColor}
            numberColor={numberColor}
            commentColor={commentColor}
            operatorColor={operatorColor}
            plainColor={plainColor}
          />
        </Box>
      ))}
    </Box>
  );
};
