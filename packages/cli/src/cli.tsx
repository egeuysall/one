#!/usr/bin/env bun
import { readFileSync } from "node:fs";
import Pastel from "pastel";
import { CLI_NAME } from "../../config/src/index.ts";

// scripts/release.sh writes the release number into VERSION. A checkout has none and says "dev".
const version = (() => { try { return readFileSync(new URL("../../../VERSION", import.meta.url), "utf8").trim() || "dev"; } catch { return "dev"; } })();

await new Pastel({
  importMeta: import.meta,
  name: CLI_NAME,
  version,
  description: "try the from-scratch model on this machine",
}).run();
