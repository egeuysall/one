import { argument } from "pastel";
import { z } from "zod";
import { WrittenView } from "@/components/results";
import { RunCommand } from "@/components/shell";
import { write } from "@/lib/model";

export const description = "Write one function from its first line";
export const args = z.tuple([z.string().describe(argument({ name: "header", description: 'e.g. "function isNumber(v: unknown): boolean {"' }))]);
export const options = z.object({
  doc: z.string().optional().describe("One sentence on what it should do (added as a doc comment)"),
  base: z.boolean().default(false).describe("Use the older model, to compare"),
  json: z.boolean().default(false).describe("Machine readable output"),
});

export default function Write({ args: [header], options: o }: { args: z.infer<typeof args>; options: z.infer<typeof options> }) {
  return <RunCommand label="writing" json={o.json} action={() => write(header, { base: o.base, ...(o.doc ? { doc: o.doc } : {}) })} render={(w) => <WrittenView w={w} />} />;
}
