# Fetches the latest TypeScript, license and setup files of the listed public repos into .work/repos. Only data is
# read: nothing from a repo is run, no packages are installed, symlinks stay plain files and large-file storage is
# skipped. Run with: python3 -I training/fetch_repos.py experiments/2026-11-30-100m/repos.json
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / ".work/repos"
PERMISSIVE = {"MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "0BSD"}
HELD_OUT = {"honojs/hono"}
PATTERNS = ["*.ts", "*.tsx", "LICENSE*", "LICENCE*", "COPYING*", "package.json", "tsconfig*.json", "!.env*"]
SAFE = ["-c", "core.symlinks=false", "-c", "core.hooksPath=/dev/null", "-c", "protocol.file.allow=never"]


def git(args, cwd=None):
    env = {**os.environ, "GIT_LFS_SKIP_SMUDGE": "1", "GIT_TERMINAL_PROMPT": "0"}
    return subprocess.run(["git", *SAFE, *args], cwd=cwd, env=env, capture_output=True, text=True, timeout=900)


rows = json.load(open(sys.argv[1]))
wanted = [r["repo"] for r in rows if r["license"] in PERMISSIVE and r["repo"] not in HELD_OUT and not r["archived"] and r["pushed"] >= "2026-05"]
OUT.mkdir(parents=True, exist_ok=True)
record, failed = [], []
for index, name in enumerate(wanted, 1):
    folder = OUT / name.replace("/", "__")
    if not (folder / ".fetched").exists():
        if folder.exists():
            failed.append((name, "a half-fetched folder is already there"))
            continue
        steps = [
            (["clone", "--depth", "1", "--filter=blob:none", "--no-checkout", "--quiet", f"https://github.com/{name}.git", str(folder)], None),
            (["sparse-checkout", "set", "--no-cone", *PATTERNS], folder),
            (["checkout", "--quiet"], folder),
        ]
        problem = None
        for args, cwd in steps:
            result = git(args, cwd)
            if result.returncode != 0:
                problem = result.stderr.strip()[:200]
                break
        if problem:
            failed.append((name, problem))
            print(f"{index}/{len(wanted)} {name} FAILED: {problem}", flush=True)
            continue
        (folder / ".fetched").write_text("ok")
    commit = git(["rev-parse", "HEAD"], folder).stdout.strip()
    record.append({"repo": name, "commit": commit})
    print(f"{index}/{len(wanted)} {name} {commit[:10]}", flush=True)
# The commit record sits beside the list it came from, so a second list does not overwrite the first record.
json.dump(record, open(Path(sys.argv[1]).resolve().parent / "commits.json", "w"), indent=1)
print(f"{len(record)} fetched, {len(failed)} failed")
for name, why in failed:
    print(f"  failed: {name}: {why}")
