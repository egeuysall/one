// 8-bit weights: bun training/quantize.ts <in.bin> <out.bin>
// Each matrix is stored as int8 with one float32 scale per channel; vectors (the norms) stay float32. The Mac loader
// turns them back into float32, so this shrinks the file. It does not by itself make the model faster or lighter in memory.
import { readFileSync, writeFileSync } from "node:fs";
import { VOCAB } from "./bpe.ts";

export type Axis = "row" | "col";

/** One scale per row or per column of a row-major matrix, so one large value only coarsens its own channel. */
export function quantize(values: Float32Array, channels: number, axis: Axis): { scales: Float32Array; ints: Int8Array } {
  if (!channels || values.length % channels) throw new Error(`${values.length} values do not split into ${channels} channels`);
  const per = values.length / channels;
  const channelOf = axis === "row" ? (i: number) => Math.floor(i / per) : (i: number) => i % channels;
  const scales = new Float32Array(channels);
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i]!)) throw new Error("a weight is not a finite number");
    const c = channelOf(i);
    scales[c] = Math.max(scales[c]!, Math.abs(values[i]!));
  }
  for (let c = 0; c < channels; c++) scales[c] = scales[c]! / 127;
  const ints = new Int8Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const scale = scales[channelOf(i)]!;
    ints[i] = scale === 0 ? 0 : Math.max(-127, Math.min(127, Math.round(values[i]! / scale)));
  }
  return { scales, ints };
}

/** How a named weight is stored. The sizes come from the file itself: the embedding is [vocabulary, d]. */
export function layout(name: string, count: number, d: number, ff: number): { channels: number; axis: Axis } | null {
  if (name === "embed") return { channels: VOCAB.size, axis: "row" };
  if (/\.att\.[qkvo]$/.test(name)) return count === d * d ? { channels: d, axis: "col" } : bad(name, count);
  if (/\.ff\.(up|gate)$/.test(name)) return count === d * ff ? { channels: ff, axis: "col" } : bad(name, count);
  if (/\.ff\.down$/.test(name)) return count === ff * d ? { channels: d, axis: "col" } : bad(name, count);
  if (/(\.n[12]|\.norm)$/.test(name)) return null;
  throw new Error(`unknown weight ${name}`);
}
const bad = (name: string, count: number): never => { throw new Error(`${name} has ${count} values, which does not fit the model's size`); };

export function quantizeFile(input: Buffer): Buffer {
  const length = input.readUInt32LE(0);
  const header = JSON.parse(input.subarray(4, 4 + length).toString()) as [string, number][];
  const counts = new Map(header);
  const d = counts.get("embed")! / VOCAB.size, ff = counts.get("l0.ff.up")! / d;
  let at = 4 + length;
  const entries: unknown[] = [], parts: Buffer[] = [];
  for (const [name, count, ...rest] of header as [string, number, ...unknown[]][]) {
    if (rest.length) throw new Error("this file is already quantized");
    const bytes = input.subarray(at, at + count * 4);
    at += count * 4;
    const how = layout(name, count, d, ff);
    if (!how) { entries.push([name, count]); parts.push(Buffer.from(bytes)); continue; }
    const values = new Float32Array(Uint8Array.from(bytes).buffer);
    const { scales, ints } = quantize(values, how.channels, how.axis);
    entries.push([name, count, how.channels, how.axis]);
    parts.push(Buffer.from(scales.buffer), Buffer.from(ints.buffer));
  }
  if (at !== input.length) throw new Error("the file is longer or shorter than its header says");
  const head = Buffer.from(JSON.stringify(entries));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(head.length);
  return Buffer.concat([size, head, ...parts]);
}

if (import.meta.main) {
  const [from, to] = process.argv.slice(2);
  if (!from || !to) throw new Error("usage: bun training/quantize.ts <in.bin> <out.bin>");
  const input = readFileSync(from);
  const out = quantizeFile(input);
  // Refuses to overwrite, so the full-precision weights cannot be lost to a typo.
  writeFileSync(to, out, { flag: "wx" });
  console.log(`${(input.length / 1e6).toFixed(0)} MB -> ${(out.length / 1e6).toFixed(0)} MB: ${to}`);
}
