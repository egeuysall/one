# M2: repo map on a clean kaibo clone. Reproduce: `bun scripts/m2-measure.ts` (needs .work/kaibo with node_modules)

402 files, 2230 symbols, 11,548 edges, 85 unseen entries. Full build 7.6 s (varies about 7-12 s). o200k token proxy.

| layer | tokens |
|---|---|
| L0 overview (14 packages) | 180 |
| L1 package | median 237, max 3,478 |
| L2 file | median 147, max 1,805; all files 80,185 |
| L3 symbol (source + users) | median 95, max 4,639 |
| raw source file | median 678, max 8,363; all files 440,850 |

All file views together are 5.5x smaller than all source. This says nothing about whether a model can work from them.

Incremental equals full on all 5 commits, but only 1 of 5 took the incremental path (the rest add or remove files,
which forces a rebuild). So updates are usually as slow as a build on real commits. The property test covers the
incremental path on a small fixture (25 random sequences).

**Bug found only on real code:** the checker prints union members in creation order, so incremental and full maps
differed. Types are now canonicalised before hashing. Other order-dependent printing may exist.

## E0b: interface-hash fan-out (5 commits: far too few for a distribution)
| commit | symbols | interface hashes changed | of those in files the commit did not edit |
|---|---|---|---|
| f12e6fb | 2150 | 36 | 31 |
| 02aae79 | 2140 | 15 | 11 |
| 03435c2 | 2144 | 6 | 5 |
| e21cc44 | 2137 | 5 | 5 |
| 4f60e3d | 2143 | 5 | 5 |

Worst case 1.7% of symbols. No sign here that inference invalidates much of the repo; not enough data to rule it out.
All 5 commits: incremental == full.

**Under-invalidation found and fixed (same day).** The first version did not follow nested inferred member types, so
some real interface changes were missed; a test reproduced it. The hash now walks inferred types deeply, up to depth 12
and 3,000 types. Of 2,230 symbols, 5 hit that limit. They are marked `!truncated` and treated as changed after any edit,
which is why the last two commits show 5. The first run reported 36/31, 9/6, 1/0, 0/0, 0/0.
Tests cover the case that was found. They do not prove no other kind of change is missed.
External repos were not downloaded.

## Not built
Next.js and Convex resolvers (optional in the plan). The map cannot see: non-literal dynamic imports, computed
access, names inside strings, runtime wiring, config-driven routes.
