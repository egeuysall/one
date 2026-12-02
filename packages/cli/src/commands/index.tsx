import { Box, Text, useStdin, useStdout } from "ink";
import { z } from "zod";
import { Chat } from "@/components/chat";
import { Themed, useExitAfterRender } from "@/components/shell";

import { EFFORT_NAMES, MODEL_NAMES, PERMISSION_NAMES, use } from "../../../../training/settings.ts";
import { CLI_NAME } from "../../../config/src/index.ts";

export const description = "coding agent for your project, running on the from-scratch model";

const GROUPS: [string, [string, string][]][] = [
  ["our model", [["functions", "one function from examples"], ["try", "type function headers, see what it writes"], ["write", "write one function"], ["fix", "fix a one-operator bug in a function"]]],
  ["set up", [["doctor", "check the model files are here"]]],
];

export const options = z.object({
  model: z.enum(MODEL_NAMES as [string, ...string[]]).optional().describe("mini, small or pro (this run only; /model saves it)"),
  effort: z.enum(EFFORT_NAMES as [string, ...string[]]).optional().describe("low, medium, high or ultra: how many attempts a function gets"),
  permissions: z.enum(PERMISSION_NAMES as [string, ...string[]]).optional().describe("bypass writes once checks pass, ask waits for y or n, plan never writes"),
});

/** In a terminal, `one` is the agent. Piped, it prints what there is. */
export default function Index({ options: o }: { options: z.infer<typeof options> }) {
  const { isRawModeSupported } = useStdin();
  if (o.model || o.effort || o.permissions) use({ ...(o.model ? { model: o.model as never } : {}), ...(o.effort ? { effort: o.effort as never } : {}), ...(o.permissions ? { permissions: o.permissions as never } : {}) });
  return isRawModeSupported ? <Themed><Chat dir={process.cwd()} /></Themed> : <Help />;
}

function Help() {
  useExitAfterRender();
  const { stdout } = useStdout();
  return (
    <Box flexDirection="column">
      <Box flexDirection="column" borderStyle="single" borderColor="gray" paddingX={1} width={Math.min(56, stdout.columns || 80)}>
        <Box columnGap={1} flexWrap="wrap">
          <Text bold>{CLI_NAME}</Text>
          <Text dimColor>agent: the code model runs on your machine, the planner on our server</Text>
        </Box>
        {GROUPS.map(([group, rows]) => (
          <Box key={group} flexDirection="column" marginTop={1}>
            <Text dimColor>{group}</Text>
            {rows.map(([name, text]) => (
              <Box key={name}>
                <Box width={11} flexShrink={0}>
                  <Text bold>{name}</Text>
                </Box>
                <Box flexShrink={1}>
                  <Text>{text}</Text>
                </Box>
              </Box>
            ))}
          </Box>
        ))}
      </Box>
      <Text dimColor>it is often wrong. always read what it writes.</Text>
      <Text dimColor>start the agent: run {CLI_NAME} in your project folder</Text>
      <Text dimColor>options: {CLI_NAME} {"<command>"} --help</Text>
    </Box>
  );
}
