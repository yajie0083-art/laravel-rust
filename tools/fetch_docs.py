# -*- coding: utf-8 -*-
"""Download every Laravel Rust documentation page as Markdown and build a nav index."""
import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "source" / "en"
BASE = "https://laravel.com"
UA = {"User-Agent": "Mozilla/5.0 (compatible; docs-localizer/1.0)"}


def get(url: str) -> bytes:
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=60) as resp:
        return resp.read()


def main() -> None:
    html = get(BASE + "/rust/docs/installation").decode("utf-8")
    # Sidebar: <h2><button ...>Section</button></h2><ul ...><li ...><a ... href="/rust/docs/slug">Title</a>
    nav = []
    pattern = re.compile(
        r"<h2><button[^>]*>(?P<section>[^<]+)<svg.*?</button></h2><ul[^>]*>(?P<items>.*?)</ul>",
        re.S,
    )
    item_re = re.compile(r'href="/rust/docs/(?P<slug>[a-z0-9\-]+)"[^>]*>(?P<title>[^<]+)</a>')
    for match in pattern.finditer(html):
        section = match.group("section").strip()
        items = [
            {"slug": m.group("slug"), "title": m.group("title").strip()}
            for m in item_re.finditer(match.group("items"))
        ]
        if items:
            nav.append({"section": section, "items": items})

    # de-duplicate while preserving order
    seen = set()
    for group in nav:
        group["items"] = [i for i in group["items"] if not (i["slug"] in seen or seen.add(i["slug"]))]

    # pages reachable from nav plus a couple known entries
    slugs = [i["slug"] for g in nav for i in g["items"]]
    if not slugs:
        raise SystemExit("nav parse failed")

    RAW.mkdir(parents=True, exist_ok=True)
    total = 0
    for slug in slugs:
        target = RAW / f"{slug}.md"
        if target.exists() and target.stat().st_size > 0:
            total += target.stat().st_size
            continue
        data = get(f"{BASE}/rust/docs/{slug}.md")
        target.write_bytes(data)
        total += len(data)
        print(f"{slug:30s} {len(data):>8d} bytes")

    (ROOT / "source" / "nav.json").write_text(
        json.dumps(nav, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"\n{len(slugs)} pages, {total/1024:.0f} KiB total")
    print("sections:", ", ".join(f"{g['section']}({len(g['items'])})" for g in nav))


if __name__ == "__main__":
    sys.exit(main())
