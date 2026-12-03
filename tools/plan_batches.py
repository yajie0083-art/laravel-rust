# -*- coding: utf-8 -*-
"""Split one documentation set into translation batches, balancing by size.

Usage: python tools/plan_batches.py [version] [max_kib] [large_kib]
Default: rust, 78 KiB, 45 KiB
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VERSION = sys.argv[1] if len(sys.argv) > 1 else "rust"
MAX_BATCH = int(sys.argv[2]) * 1024 if len(sys.argv) > 2 else 78 * 1024
LARGE = int(sys.argv[3]) * 1024 if len(sys.argv) > 3 else 45 * 1024
BASE = ROOT / "source" / VERSION
EN = BASE / "en"
NAV = json.loads((BASE / "nav.json").read_text(encoding="utf-8"))

order = [item["slug"] for group in NAV for item in group["items"]]
sizes = {slug: (EN / f"{slug}.md").stat().st_size for slug in order}

batches = []
current = []
current_size = 0


def flush():
    global current, current_size
    if current:
        batches.append({"slugs": current, "bytes": current_size})
    current = []
    current_size = 0


for slug in order:
    size = sizes[slug]
    if size >= LARGE:
        flush()
        batches.append({"slugs": [slug], "bytes": size})
        continue
    if current and current_size + size > MAX_BATCH:
        flush()
    current.append(slug)
    current_size += size
flush()

for i, batch in enumerate(batches, 1):
    batch["id"] = i
    print(f"{i:02d}  {batch['bytes']/1024:6.1f} KiB  {' '.join(batch['slugs'])}")

(ROOT / "translation").mkdir(exist_ok=True)
(ROOT / "translation" / f"batches-{VERSION}.json").write_text(
    json.dumps(batches, ensure_ascii=False, indent=2), encoding="utf-8"
)
if VERSION == "rust":
    (ROOT / "translation" / "batches.json").write_text(
        json.dumps(batches, ensure_ascii=False, indent=2), encoding="utf-8"
    )
print(f"\n{len(batches)} batches, max {MAX_BATCH/1024:.0f} KiB")
