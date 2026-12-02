import { Box, Text, useApp, useInput, useStdin, useStdout } from "ink";
import { useState } from "react";
import { z } from "zod";
import { WrittenView } from "@/components/results";
import { Problem, Themed, useExitAfterRender } from "@/components/shell";
import { Spinner } from "@/components/ui/spinner";
import { TextInput } from "@/components/ui/text-input";
import { write, type Written } from "@/lib/model";
import { CLI_NAME } from "../../../config/src/index.ts";

export const description = "Type function headers and see what the model writes";
export const options = z.object({ base: z.boolean().default(false).describe("Use the older model, to compare") });

const EXAMPLE = "function add(a: number, b: number): number { // adds a and b";

function Session({ base }: { base: boolean }) {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Written | null>(null);
  const [error, setError] = useState<string | null>(null);
  useInput((_input, key) => { if (key.escape) exit(); });

  const submit = async (text: string) => {
    if (busy || !text.trim()) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await write(text, { base }));
      setValue("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  return (
    <Box flexDirection="column" gap={1}>
      {result && <WrittenView w={result} />}
      {error && <Problem message={error} />}
      {busy ? (
        <Spinner label="writing" />
      ) : (
        <Box flexDirection="column">
          <Text>Type the first line of a function, ending in {"{"}. Add // and a description for better results.</Text>
          <TextInput value={value} onValueChange={setValue} onSubmit={submit} placeholder={EXAMPLE} width={Math.max(30, Math.min(100, (stdout.columns || 80) - 2))} autoFocus />
          <Text dimColor>enter to run, esc to quit. {base ? "older" : "writing"} model.</Text>
        </Box>
      )}
    </Box>
  );
}

export default function Try({ options: o }: { options: z.infer<typeof options> }) {
  const { isRawModeSupported } = useStdin();
  useExitAfterRender(!isRawModeSupported);
  if (!isRawModeSupported) process.exitCode = 1;
  return <Themed>{isRawModeSupported ? <Session base={o.base} /> : <Problem message={`try needs an interactive terminal. use: ${CLI_NAME} write`} />}</Themed>;
}
