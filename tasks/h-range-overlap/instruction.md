overlaps() in time/range.ts treats ranges as closed. They are half open, [start, end), so ranges that only touch do not overlap. An empty range (start equals end) overlaps nothing.
