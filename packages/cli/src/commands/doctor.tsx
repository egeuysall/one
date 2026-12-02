import { existsSync } from "node:fs";
import { relative } from "node:path";
import { Box, Text } from "ink";
import { z } from "zod";
import { RunCommand } from "@/components/shell";
import { StatusMessage } from "@/components/ui/status-message";
import { PATHS, ROOT } from "@/lib/model";

export const description = "Check that the model files are here";
export const options = z.object({ json: z.boolean().default(false).describe("Machine readable output") });

export default function Doctor({ options: o }: { options: z.infer<typeof options> }) {
  return (
    <RunCommand
      label="checking"
      json={o.json}
      action={async () => {
        const checks = Object.entries(PATHS).map(([name, path]) => ({ name, ok: existsSync(path), path: relative(ROOT, path) }));
        return { ok: checks.every((c) => c.ok), checks };
      }}
      exitCode={(r) => (r.ok ? 0 : 1)}
      render={(r) => (
        <Box flexDirection="column">
          {r.checks.map((c) => (
            <StatusMessage key={c.name} variant={c.ok ? "success" : "error"}>
              {c.name.padEnd(10)}
              {c.path}
            </StatusMessage>
          ))}
          {!r.ok && <Text dimColor>model files are not in git. see experiments/*/result.md to rebuild them.</Text>}
        </Box>
      )}
    />
  );
}
