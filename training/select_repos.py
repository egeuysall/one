# Finds more well-maintained TypeScript projects on GitHub and adds them to repos.json. Public details only; nothing
# is downloaded here. "Well-maintained" means: at least 2,000 stars, started before 2023 (stars alone proved a poor sign: new projects
# topped the list), pushed since June 2026, not archived, not a fork, and a permissive main license. Tests and strict checking are verified later, from the files.
#   python3 -I training/select_repos.py <megabytes of TypeScript to add> [new list file] [stars, e.g. ">2000" or "1000..2000"]
# With a new list file, only the newly chosen repos are written there and the first list is left as it is.
import json
import re
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import quote

FILE = Path(__file__).resolve().parent.parent / "experiments/2026-11-30-100m/repos.json"
PERMISSIVE = {"MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "0BSD"}
# Renamed or lightly edited copies of projects already chosen.
COPIES = {"prisma/orm", "calcom/cal.diy", "meta/lexical", "QwikDev/qwik"}
# Left out by hand: deliberately insecure code, and a piracy app.
COPIES |= {"juice-shop/juice-shop", "popcorntime/popcorntime"}
# Never trained on: test projects, and anything that is a copy of one.
HELD_OUT = re.compile(r"(^|/)(hono|kaibo)$", re.I)
# Not real projects to learn from: type declaration collections, lists, exercises, tutorials and generated clients.
NOT_PROJECTS = re.compile(r"DefinitelyTyped|awesome|type-challenges|algorithm|interview|roadmap|tutorial|examples?$|cheatsheet|30-seconds|learn|course|leetcode|boilerplate|template|starter|sdk-for-js|-sdk-js$|googleapis|public-apis|icons?$", re.I)


def api(path):
    for attempt in range(3):
        r = subprocess.run(["gh", "api", path], capture_output=True, text=True, timeout=90)
        if r.returncode == 0:
            return json.loads(r.stdout)
        if "rate limit" not in r.stderr.lower():
            return None
        time.sleep(65)
    return None


rows = json.load(open(FILE))
known = {r["repo"].lower() for r in rows}
NEW = Path(sys.argv[2]) if len(sys.argv) > 2 else None
STARS = sys.argv[3] if len(sys.argv) > 3 else ">2000"
earlier = json.load(open(NEW)) if NEW and NEW.exists() else []
known |= {r["repo"].lower() for r in earlier}
target = float(sys.argv[1]) * 1e6
added = []
for page in range(1, 11):
    if sum(r["ts"] for r in added) >= target:
        break
    found = api(f"search/repositories?q=language:TypeScript+stars:{quote(STARS)}+created:%3C2023-01-01+pushed:%3E2026-06-01+archived:false+fork:false&sort=stars&order=desc&per_page=100&page={page}")
    if not found:
        print("search stopped at page", page)
        break
    for item in found["items"]:
        name = item["full_name"]
        license_id = (item.get("license") or {}).get("spdx_id") or "none"
        if name.lower() in known or license_id not in PERMISSIVE or name in COPIES or HELD_OUT.search(name) or NOT_PROJECTS.search(name):
            continue
        languages = api(f"repos/{name}/languages") or {}
        ts = languages.get("TypeScript", 0)
        # Mostly TypeScript, and enough of it to be worth a download.
        if ts < 500_000 or ts < 0.6 * sum(languages.values()) or ts > 150_000_000:
            continue
        added.append({"repo": name, "license": license_id, "ts": ts, "pushed": item["pushed_at"][:10], "archived": False, "stars": item["stargazers_count"]})
        known.add(name.lower())
        if sum(r["ts"] for r in added) >= target:
            break
    print(f"page {page}: {len(added)} chosen so far, {sum(r['ts'] for r in added) / 1e6:.0f} MB of TypeScript", flush=True)
json.dump(earlier + added if NEW else rows + added, open(NEW or FILE, "w"))
print(f"added {len(added)} repos with {sum(r['ts'] for r in added) / 1e6:.0f} MB of TypeScript")
