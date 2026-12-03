# -*- coding: utf-8 -*-
"""Download Laravel documentation sets as Markdown and build their nav indexes.

Usage:
    python tools/fetch_docs.py            # 抓取所有版本中缺失的页面
    python tools/fetch_docs.py go         # 只抓取 Go 版本
    python tools/fetch_docs.py go --force # 重新抓取 Go 版本全部页面
"""
import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "source"
BASE = "https://laravel.com"
UA = {"User-Agent": "Mozilla/5.0 (compatible; docs-localizer/1.0)"}


def get(url: str) -> bytes:
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=60) as resp:
        return resp.read()


def load_versions() -> list:
    return json.loads((SOURCE / "versions.json").read_text(encoding="utf-8"))


def parse_nav(html: str, version_id: str) -> list:
    nav = []
    pattern = re.compile(
        r"<h2><button[^>]*>(?P<section>[^<]+)<svg.*?</button></h2><ul[^>]*>(?P<items>.*?)</ul>",
        re.S,
    )
    item_re = re.compile(
        rf'href="/{re.escape(version_id)}/docs/(?P<slug>[a-z0-9\-]+)"[^>]*>(?P<title>[^<]+)</a>'
    )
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
        group["items"] = [
            item for item in group["items"] if not (item["slug"] in seen or seen.add(item["slug"]))
        ]
    return nav


def fetch_version(version: dict, force: bool) -> None:
    version_id = version["id"]
    en_dir = SOURCE / version_id / "en"
    en_dir.mkdir(parents=True, exist_ok=True)

    html = get(f"{BASE}/{version_id}/docs/installation").decode("utf-8")
    nav = parse_nav(html, version_id)
    slugs = [item["slug"] for group in nav for item in group["items"]]
    if not slugs:
        raise SystemExit(f"{version_id}: nav parse failed")

    total = 0
    fetched = 0
    for slug in slugs:
        target = en_dir / f"{slug}.md"
        if target.exists() and target.stat().st_size > 0 and not force:
            total += target.stat().st_size
            continue
        data = get(f"{BASE}/{version_id}/docs/{slug}.md")
        target.write_bytes(data)
        total += len(data)
        fetched += 1
        print(f"[{version_id}] {slug:30s} {len(data):>8d} bytes")

    (SOURCE / version_id / "nav.json").write_text(
        json.dumps(nav, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(
        f"[{version_id}] {len(slugs)} pages, {total/1024:.0f} KiB total, "
        f"{fetched} fetched, {len(slugs) - fetched} skipped"
    )
    print(
        f"[{version_id}] sections: "
        + ", ".join(f"{group['section']}({len(group['items'])})" for group in nav)
    )


def main() -> None:
    args = [arg for arg in sys.argv[1:] if not arg.startswith("-")]
    force = "--force" in sys.argv[1:]
    versions = load_versions()
    if args:
        wanted = set(args)
        versions = [version for version in versions if version["id"] in wanted]
        if not versions:
            raise SystemExit(f"未知版本：{' '.join(args)}")

    for version in versions:
        fetch_version(version, force)


if __name__ == "__main__":
    sys.exit(main())
