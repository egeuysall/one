import { expect, test } from "bun:test";
import { ARMS } from "../src/arms.ts";
import { replySchema } from "../src/constrained.ts";

// A model can delete every source file. The model server rejects a schema with an empty enum.
test("no arm builds an empty enum when no file and no handle is left", () => {
  for (const arm of Object.values(ARMS)) expect(JSON.stringify(replySchema(arm, [], []))).not.toContain('"enum":[]');
});
