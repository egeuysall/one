// The token files for the second 100M run: bun training/mix-data.ts
// new/        the later batch of repos, without data-like files or files with key-like strings
// old/        the first batch, filtered the same way (a small share keeps it fresh)
// standalone/ documented functions that need nothing from outside, from the training repos of both batches
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { VOCAB } from "./bpe.ts";
import { CHAT } from "./chat-tasks.ts";
import { bpe } from "./complete.ts";
import { dataLike } from "./datalike.ts";
import { standalone } from "./standalone.ts";
import { YARD } from "./yard-tasks.ts";

export const KEY_LIKE = /(sk-[A-Za-z0-9_-]{32,}|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|xox[baprs]-[A-Za-z0-9-]{20,}|-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY)/;
const root = join(import.meta.dir, "..");
const out = join(root, ".work/mix");

if (import.meta.main) {
  const tok = bpe();
  for (const [name, from] of [["new", ".work/data2/general/train.bin"], ["old", ".work/data/general/train.bin"]] as const) {
    const raw = readFileSync(join(root, from));
    const ids = new Uint16Array(raw.buffer, raw.byteOffset, raw.length / 2);
    const kept: Buffer[] = [];
    let start = 0, tokens = 0, keys = 0, data = 0;
    for (let i = 0; i < ids.length; i++) {
      if (ids[i] !== VOCAB.end) continue;
      const text = tok.decode(ids.subarray(start, i));
      if (KEY_LIKE.test(text)) keys++;
      else if (dataLike(text)) data++;
      else { kept.push(raw.subarray(start * 2, (i + 1) * 2)); tokens += i + 1 - start; }
      start = i + 1;
    }
    mkdirSync(join(out, name), { recursive: true });
    writeFileSync(join(out, name, "train.bin"), Buffer.concat(kept));
    console.log(`${name}: ${tokens} tokens kept; left out ${data} data-like and ${keys} key-like files`);
  }
  const taken = new Set([...YARD, ...CHAT].map((t) => t.id).concat("initials", "sumPrices", "longestWord", "isPalindrome", "countAdults", "greeting"));
  const seen = new Set<string>(), parts: number[] = [];
  let count = 0;
  for (const file of [".work/data/docs/examples.jsonl", ".work/data2/docs/examples.jsonl"]) {
    for (const line of readFileSync(join(root, file), "utf8").split("\n")) {
      if (!line) continue;
      const r = JSON.parse(line) as { split: string; text: string };
      if (r.split !== "train") continue;
      const s = standalone(r.text);
      if (!s || taken.has(s.name) || KEY_LIKE.test(s.text)) continue;
      const key = s.text.slice(s.text.indexOf("*/") + 2).replace(/\s+/g, "");
      if (seen.has(key)) continue;
      seen.add(key);
      for (const id of tok.encode(s.text)) parts.push(id);
      parts.push(VOCAB.end);
      count++;
    }
  }
  mkdirSync(join(out, "standalone"), { recursive: true });
  writeFileSync(join(out, "standalone", "train.bin"), Buffer.from(Uint16Array.from(parts).buffer));
  console.log(`standalone: ${count} functions, ${parts.length} tokens`);
  // The same held-out repos as the first run.
  copyFileSync(join(root, ".work/data/general/val.bin"), join(out, "new", "val.bin"));
}
