# -*- coding: utf-8 -*-
"""Validate generated site: internal links, anchors, and basic structure."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
SLUGS = {p.name for p in SITE.glob("*.html")}
ANCHOR_CACHE = {}


def anchors_of(name: str):
    if name not in ANCHOR_CACHE:
        html = (SITE / name).read_text(encoding="utf-8", errors="ignore")
        ANCHOR_CACHE[name] = set(re.findall(r'id="([^"]+)"', html))
    return ANCHOR_CACHE[name]


broken = []
missing_asset = []
for page in SITE.glob("*.html"):
    html = page.read_text(encoding="utf-8", errors="ignore")
    for href in re.findall(r'href="([^"]+)"', html):
        if href.startswith(("http://", "https://", "mailto:", "javascript:", "data:")):
            continue
        if href.startswith("#"):
            if href[1:] and href[1:] not in anchors_of(page.name):
                broken.append((page.name, href, "missing anchor"))
            continue
        target, _, anchor = href.partition("#")
        if target.startswith("assets/"):
            continue
        if target in ("", page.name):
            if anchor and anchor not in anchors_of(page.name):
                broken.append((page.name, href, "missing anchor"))
            continue
        if target not in SLUGS:
            broken.append((page.name, href, "missing page"))
            continue
        if anchor and anchor not in anchors_of(target):
            broken.append((page.name, href, "missing anchor in target"))
    for src in re.findall(r'src="([^"]+)"', html):
        if src.startswith(("http://", "https://", "data:", "cid:")):
            continue
        path = (SITE / src.split("?")[0]).resolve()
        if not path.exists():
            missing_asset.append((page.name, src))

print(f"pages: {len(SLUGS)}")
print(f"broken links: {len(broken)}")
for item in broken[:40]:
    print("  ", item)
print(f"missing assets: {len(missing_asset)}")
for item in missing_asset[:20]:
    print("  ", item)
