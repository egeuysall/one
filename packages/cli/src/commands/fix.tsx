import { argument } from "pastel";
import { z } from "zod";
import { FixView } from "@/components/results";
import { RunCommand } from "@/components/shell";
import { fix } from "@/lib/model";

export const description = "Fix a one-operator bug in a short function (preview unless --apply)";
export const args = z
  .array(z.string())
  .min(1)
  .max(2)
  .describe(argument({ name: "file [function]", description: "TypeScript file, and the function if it has more than one" }));
export const options = z.object({
  apply: z.boolean().default(false).describe("Write the change to the file"),
  root: z.string().optional().describe("Project folder for the type check with --apply (default: the file's folder)"),
  json: z.boolean().default(false).describe("Machine readable output"),
});

export default function FixCommand({ args: [file, name], options: o }: { args: z.infer<typeof args>; options: z.infer<typeof options> }) {
  return (
    <RunCommand
      label="looking for the bug"
      json={o.json}
      action={() => fix(file!, name, { apply: o.apply, ...(o.root ? { root: o.root } : {}) })}
      exitCode={(f) => (f.status === "applied" || f.status === "preview" ? 0 : 1)}
      render={(f) => <FixView f={f} />}
    />
  );
}
