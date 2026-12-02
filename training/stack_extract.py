# Streams files out of The Stack's parquet shards as JSON lines on stdout, so no large copy is written to disk.
# Run with: uv run --with pyarrow python -I training/stack_extract.py <shard.parquet>...
# Reads data only. Nothing in the files is executed.
import json
import sys

import pyarrow.parquet as pq

NEEDED = ["content", "max_stars_repo_name", "max_stars_repo_licenses"]

for path in sys.argv[1:]:
    shard = pq.ParquetFile(path)
    missing = [c for c in NEEDED if c not in shard.schema_arrow.names]
    if missing:
        sys.exit(f"{path} lacks {missing}. it has: {shard.schema_arrow.names}")
    for batch in shard.iter_batches(batch_size=500, columns=NEEDED):
        for row in batch.to_pylist():
            sys.stdout.write(json.dumps({"text": row["content"], "repo": row["max_stars_repo_name"], "licenses": row["max_stars_repo_licenses"]}) + "\n")
