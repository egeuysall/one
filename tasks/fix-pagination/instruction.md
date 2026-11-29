paginate() in lib/page.ts is wrong: page 1 must return the first items, a last partial page must be counted, and a page below 1 must be treated as page 1.
