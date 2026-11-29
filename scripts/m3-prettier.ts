/** Real formatter check: reformat every kaibo source file and require handles to keep pointing at the same structure. */
import { join } from "node:path";
import { format } from "prettier";
import { isSourcePath, walkRepo } from "@repo/ts";
import { HandleError, Tracker } from "@repo/pointers";

const root = join(import.meta.dir, "../.work/kaibo");
const styles = [{ semi: false, singleQuote: true, trailingComma: "none" as const, printWidth: 50 }, { semi: true, trailingComma: "all" as const, printWidth: 200, arrowParens: "avoid" as const, jsxSingleQuote: true }];
let files = 0, changedFiles = 0, handles = 0, kept = 0, wrong = 0, structurallyDifferent = 0;
for (const rel of walkRepo(root, isSourcePath)) {
  const original = await Bun.file(join(root, rel)).text();
  files++;
  for (const style of styles) {
    const formatted = await format(original, { ...style, parser: "typescript", filepath: rel });
    if (formatted === original) continue;
    changedFiles++;
    const t = new Tracker();
    t.load(rel, original);
    const before = t.items(rel).slice(1);
    const issued = before.map((item) => ({ id: t.handle(rel, item), item }));
    t.external(rel, formatted);
    if (t.items(rel).length !== before.length + 1 || t.items(rel)[0]!.hash !== new Tracker().load(rel, original).items[0]!.hash) structurallyDifferent++;
    issued.forEach(({ id, item }, index) => {
      handles++;
      try {
        const now = t.resolve(id);
        kept++;
        // Same position in document order and same structure.
        if (now.item.syntax !== item.syntax || now.item.hash !== item.hash || now.item.name !== item.name) wrong++;
        else if (t.items(rel).indexOf(now.item) !== index + 1 && t.items(rel).length === before.length + 1) wrong++;
      } catch (error) {
        if (!(error instanceof HandleError)) throw error;
      }
    });
  }
}
console.log(JSON.stringify({ files, reformattedVersions: changedFiles, structurallyDifferent, handles, kept, keptShare: +(kept / handles).toFixed(5), wrong }));
