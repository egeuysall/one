import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { GATES } from "../src/index.ts";

const digest = createHash("sha256").update(JSON.stringify(GATES)).digest("hex");

test("frozen gate thresholds are unchanged", () => {
  expect(digest).toBe("92ced4257e4ee0ebb102eafc45e5e499b1a0aebadeb35f34a511af79dbd5a91d");
});
