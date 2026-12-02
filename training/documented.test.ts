import { expect, test } from "bun:test";
import { examplesOf, permissiveText, sameKey, usefulDoc } from "./documented.ts";

test("a comment has to say something", () => {
  expect(usefulDoc("/** Splits the path into its folder and file name. */", "splitPath")).toContain("folder");
  for (const bad of ["/** @param a the value */", "/** Gets it. */", "/** TODO: describe what this one does later */", "/** Gets the user display name */"]) expect(usefulDoc(bad, "getUserDisplayName")).toBeNull();
});

test("only documented functions, with the imports and types they use", () => {
  const code = `import { join } from "node:path";
import { unused } from "./other";
type Parts = { folder: string; file: string };
/** Splits a path into the folder it is in and the file name. */
export function splitPath(path: string): Parts {
  return { folder: join(path, ".."), file: path };
}
export function secret(): number {
  return 42;
}
`;
  const { examples, functions } = examplesOf("src/a.ts", code);
  expect(functions).toBe(2);
  expect(examples).toHaveLength(1);
  expect(examples[0]!.text).toContain('import { join } from "node:path";');
  expect(examples[0]!.text).toContain("type Parts");
  expect(examples[0]!.text).not.toContain("unused");
  expect(examples[0]!.text).not.toContain("secret");
});

test("generated, broken and restricted files give nothing", () => {
  const fn = "/** Adds the two numbers and returns the total. */\nexport function add(a: number, b: number) { return a + b; }\n";
  expect(examplesOf("a.ts", `// @generated\n${fn}`).skipped).toBe("generated");
  expect(examplesOf("a.ts", `// Licensed under the GNU Affero General Public License\n${fn}`).skipped).toBe("restricted license header");
  expect(examplesOf("a.ts", `${fn}export function broken( {`).skipped).toBe("does not parse");
});

test("renamed copies count once, and only clear licenses pass", () => {
  const long = (a: string) => `function ${a}(${a}x: number[]) { let total = 0; for (const v of ${a}x) { if (v > 0) total += v; } return total; }`;
  expect(sameKey(long("first"))).toBe(sameKey(long("second")));
  expect(permissiveText("Permission is hereby granted, free of charge, to any person")).toBe(true);
  expect(permissiveText("This directory is under the Enterprise License")).toBe(false);
  expect(permissiveText("All rights reserved.")).toBe(false);
});
