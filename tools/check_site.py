# -*- coding: utf-8 -*-
"""Validate the generated multi-version site: links, anchors, and assets."""
import posixpath
import re
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
ANCHOR_CACHE = {}


def anchors_of(relative: str):
    if relative not in ANCHOR_CACHE:
        html = (SITE / relative).read_text(encoding="utf-8", errors="ignore")
        ANCHOR_CACHE[relative] = set(re.findall(r'id="([^"]+)"', html))
    return ANCHOR_CACHE[relative]


def normalize(base: str, target: str) -> str:
    """Resolve a relative link against the directory of base page."""
    base_dir = posixpath.dirname(base)
    joined = posixpath.normpath(posixpath.join(base_dir, target))
    return joined.lstrip("./")


pages = sorted(SITE.rglob("*.html"))
page_names = {page.relative_to(SITE).as_posix() for page in pages}
broken = []
missing_asset = []

for page in pages:
    page_name = page.relative_to(SITE).as_posix()
    html = page.read_text(encoding="utf-8", errors="ignore")
    for href in re.findall(r'href="([^"]+)"', html):
        if not href or href.startswith(("http://", "https://", "mailto:", "javascript:", "data:")):
            continue
        if href.startswith("#"):
            if href[1:] and href[1:] not in anchors_of(page_name):
                broken.append((page_name, href, "missing anchor"))
            continue
        split = urlsplit(href)
        target = unquote(split.path)
        if not target:
            if split.fragment and split.fragment not in anchors_of(page_name):
                broken.append((page_name, href, "missing anchor"))
            continue
        if target.startswith("/"):
            resolved = target.lstrip("/")
        else:
            resolved = normalize(page_name, target)
        if resolved == page_name:
            if split.fragment and split.fragment not in anchors_of(page_name):
                broken.append((page_name, href, "missing anchor"))
            continue
        if not resolved.endswith(".html"):
            if not (SITE / resolved).is_file():
                missing_asset.append((page_name, href))
            continue
        if resolved not in page_names:
            broken.append((page_name, href, f"missing page {resolved}"))
            continue
        if split.fragment and split.fragment not in anchors_of(resolved):
            broken.append((page_name, href, f"missing anchor in {resolved}"))
    for src in re.findall(r'src="([^"]+)"', html):
        if not src or src.startswith(("http://", "https://", "data:", "cid:")):
            continue
        split = urlsplit(src)
        target = unquote(split.path)
        if not target:
            continue
        if target.startswith("/"):
            resolved = target.lstrip("/")
        else:
            resolved = normalize(page_name, target)
        if not (SITE / resolved).is_file():
            missing_asset.append((page_name, src))

print(f"pages: {len(pages)}")
print(f"broken links: {len(broken)}")
for item in broken[:60]:
    print("  ", item)
print(f"missing assets: {len(missing_asset)}")
for item in missing_asset[:30]:
    print("  ", item)

missing_switcher = []
for page in pages:
    name = page.relative_to(SITE).as_posix()
    if not (name.startswith("rust/") or name.startswith("go/")):
        continue
    html = page.read_text(encoding="utf-8", errors="ignore")
    if "data-version-switcher" not in html:
        missing_switcher.append((name, "missing version switcher"))
    elif len(re.findall(r'class="version-option', html)) < 2:
        missing_switcher.append((name, "version switcher has fewer than 2 options"))
print(f"version switcher issues: {len(missing_switcher)}")
for item in missing_switcher[:20]:
    print("  ", item)
