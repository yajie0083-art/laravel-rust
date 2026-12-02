# -*- coding: utf-8 -*-
"""Split docs into translation batches, balancing by source size."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EN = ROOT / "source" / "en"
NAV = json.loads((ROOT / "source" / "nav.json").read_text(encoding="utf-8"))
MAX_BATCH = 78 * 1024
LARGE = 45 * 1024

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
(ROOT / "translation" / "batches.json").write_text(
    json.dumps(batches, ensure_ascii=False, indent=2), encoding="utf-8"
)
print(f"\n{len(batches)} batches, max {MAX_BATCH/1024:.0f} KiB")
