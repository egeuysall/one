import { expect, test } from "bun:test";
import { VOCAB } from "./bpe.ts";
import { layout, quantize, quantizeFile } from "./quantize.ts";

const back = (q: { scales: Float32Array; ints: Int8Array }, channelOf: (i: number) => number) => Array.from(q.ints, (v, i) => v * q.scales[channelOf(i)]!);

test("each value comes back within half a step of its own channel", () => {
  const values = Float32Array.from({ length: 24 }, (_, i) => Math.sin(i * 1.7) * (i % 4 === 3 ? 100 : 0.01));
  for (const axis of ["row", "col"] as const) {
    const channelOf = axis === "row" ? (i: number) => Math.floor(i / 6) : (i: number) => i % 4;
    const q = quantize(values, 4, axis);
    back(q, channelOf).forEach((v, i) => expect(Math.abs(v - values[i]!)).toBeLessThanOrEqual(q.scales[channelOf(i)]! / 2 + 1e-6));
  }
});

test("a large column does not coarsen the others, and an all-zero channel stays zero", () => {
  const q = quantize(Float32Array.from([0.01, 1000, 0, -0.02, 500, 0]), 3, "col");
  expect(back(q, (i) => i % 3)[0]).toBeCloseTo(0.01, 3);
  expect([q.ints[2], q.ints[5], q.scales[2]]).toEqual([0, 0, 0]);
});

test("refuses shapes, names and numbers it does not understand", () => {
  expect(() => quantize(new Float32Array(10), 3, "col")).toThrow();
  expect(() => quantize(Float32Array.from([1, NaN]), 2, "col")).toThrow();
  expect(() => layout("l0.att.q", 5, 4, 6)).toThrow();
  expect(() => layout("surprise", 16, 4, 6)).toThrow();
  expect(layout("final.norm", 4, 4, 6)).toBeNull();
});

test("writes a smaller file, keeps the norms exact, and will not quantize twice", () => {
  const d = 16, ff = 24; // At very small widths the one-scale-per-token overhead is as big as the saving.
  const entries: [string, number][] = [["embed", VOCAB.size * d], ["l0.n1", d], ["l0.att.q", d * d], ["l0.ff.up", d * ff], ["l0.ff.down", ff * d]];
  const head = Buffer.from(JSON.stringify(entries));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(head.length);
  const body = entries.map(([, n], k) => Buffer.from(Float32Array.from({ length: n }, (_, i) => Math.cos(i + k)).buffer));
  const input = Buffer.concat([size, head, ...body]);
  const out = quantizeFile(input);
  expect(out.length).toBeLessThan(input.length / 2);
  const header = JSON.parse(out.subarray(4, 4 + out.readUInt32LE(0)).toString()) as unknown[][];
  expect(header[1]).toEqual(["l0.n1", d]);
  const start = 4 + out.readUInt32LE(0) + VOCAB.size * 4 + VOCAB.size * d;
  expect(out.subarray(start, start + d * 4).equals(body[1]!)).toBe(true);
  expect(() => quantizeFile(out)).toThrow("already quantized");
});
