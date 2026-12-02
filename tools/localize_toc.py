# -*- coding: utf-8 -*-
"""Localize the leading Markdown TOC using the translated heading text."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ZH = ROOT / "source" / "zh"

ANCHOR_HEADING = re.compile(
    r'^<a name="([^"]+)"></a>\s*\n^#{2,4}\s+(.+?)\s*$', re.M
)
TOC_LINE = re.compile(r"^(\s*)- \[([^\]]+)\]\(#([^)]+)\)\s*$", re.M)


def process(text: str) -> str:
    mapping = {}
    for match in ANCHOR_HEADING.finditer(text):
        anchor, heading = match.group(1), match.group(2).strip()
        heading = re.sub(r"\s*#+\s*$", "", heading)
        mapping[anchor] = heading

    h1 = re.search(r"^# .+$", text, re.M)
    if not h1:
        return text
    start = h1.end()
    tail = text[start:]
    first_heading = re.search(r"^<a name=.*$|^##\s", tail, re.M)
    toc_region = tail[: first_heading.start()] if first_heading else tail

    def replace(line: str) -> str:
        match = TOC_LINE.match(line)
        if not match:
            return line
        indent, label, anchor = match.group(1), match.group(2), match.group(3)
        translated = mapping.get(anchor)
        if not translated or translated == label:
            return line
        return f"{indent}- [{translated}](#{anchor})"

    localized = "\n".join(replace(line) for line in toc_region.split("\n"))
    return text[:start] + localized + tail[len(toc_region) :]


def main() -> None:
    changed = 0
    for path in sorted(ZH.glob("*.md")):
        original = path.read_text(encoding="utf-8")
        updated = process(original)
        if updated != original:
            path.write_text(updated, encoding="utf-8")
            changed += 1
            print("updated", path.name)
    print(f"{changed} files updated")


if __name__ == "__main__":
    main()
