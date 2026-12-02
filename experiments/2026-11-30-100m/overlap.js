// How many of the 40 test tasks have a same-named or same-signature function in the 100M training text? Reads only.
import { readFileSync } from "node:fs";
import { bpe } from "/Users/egeuysal/Developer/tsact/training/complete.ts";
import { VOCAB } from "/Users/egeuysal/Developer/tsact/training/bpe.ts";
import { YARD } from "/Users/egeuysal/Developer/tsact/training/yard-tasks.ts";
const tok = bpe();
const named = new Map(), exact = new Map();
const flat = (s) => s.replace(/\s+/g, "");
const wanted = YARD.map((t) => ({ id: t.id, name: new RegExp(`\\b(?:function ${t.id}\\s*[(<]|(?:const|let) ${t.id}\\s*=\\s*(?:async\\s*)?(?:\\(|function|[a-zA-Z_]\\w*\\s*=>))`, "g"), signature: flat(t.head.replace(/^export /, "").replace(/\{\s*$/, "")) }));
for (const set of ["general", "docs"]) {
    const raw = readFileSync(`/Users/egeuysal/Developer/tsact/.work/data/${set}/train.bin`);
    const ids = new Uint16Array(raw.buffer, raw.byteOffset, raw.length / 2);
    let start = 0;
    for (let i = 0; i <= ids.length; i++) {
        if (i < ids.length && ids[i] !== VOCAB.end)
            continue;
        if (i > start) {
            const text = tok.decode(ids.subarray(start, i));
            let squeezed;
            for (const w of wanted) {
                if (!text.includes(w.id))
                    continue;
                const n = text.match(w.name)?.length ?? 0;
                if (!n)
                    continue;
                named.set(w.id, (named.get(w.id) ?? 0) + n);
                squeezed ??= flat(text);
                if (squeezed.includes(w.signature))
                    exact.set(w.id, (exact.get(w.id) ?? 0) + 1);
            }
        }
        start = i + 1;
    }
    console.log(`${set} scanned`);
}
console.log(`tasks with a same-named function in training: ${named.size} of ${YARD.length}`);
console.log(`tasks with the exact same signature in training: ${exact.size} of ${YARD.length}: ${[...exact.keys()].join(", ")}`);
console.log(JSON.stringify({ named: [...named.keys()], exact: [...exact.keys()] }));
