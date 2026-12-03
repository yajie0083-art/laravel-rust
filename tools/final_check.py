# -*- coding: utf-8 -*-
"""Final sanity check for the generated multi-version site."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
VERSIONS = json.loads((ROOT / "source" / "versions.json").read_text(encoding="utf-8"))

for version in VERSIONS:
    version_dir = SITE / version["id"]
    index_path = SITE / "assets" / f"search-index-{version['id']}.json"
    index = json.loads(index_path.read_text(encoding="utf-8"))
    print(f"[{version['id']}] search entries: {len(index)}")
    print(
        f"[{version['id']}] untranslated notices:",
        [
            page.name
            for page in version_dir.glob("*.html")
            if "untranslated-notice" in page.read_text(encoding="utf-8", errors="ignore")
        ],
    )
    print(
        f"[{version['id']}] empty descriptions:",
        [
            page.name
            for page in version_dir.glob("*.html")
            if 'name="description" content=""' in page.read_text(encoding="utf-8", errors="ignore")
        ],
    )
    print(
        f"[{version['id']}] pages without h1:",
        [
            page.name
            for page in version_dir.glob("*.html")
            if "<h1" not in page.read_text(encoding="utf-8", errors="ignore")
        ],
    )
    weak = []
    for item in index:
        cjk = len(re.findall(r"[\u4e00-\u9fff]", item["text"]))
        if cjk < 200:
            weak.append((item["slug"], cjk))
    print(f"[{version['id']}] low-CJK pages:", weak)

print("root pages:", sorted(page.name for page in SITE.glob("*.html")))
print(
    "total site bytes:",
    sum(page.stat().st_size for page in SITE.rglob("*") if page.is_file()),
)
