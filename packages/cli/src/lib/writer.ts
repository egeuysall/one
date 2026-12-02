/** The agent runs on the from-scratch model, so its files have to be on this machine. */
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { WEIGHTS } from "../../../../training/weights.ts";

const root = join(import.meta.dir, "../../../..");
const NEEDED = [".work/bin/lm", ".work/data/bpe.json", ...Object.values(WEIGHTS).map((p) => relative(root, p))];
export const missingModelFiles = () => NEEDED.filter((p) => !existsSync(join(root, p)));
