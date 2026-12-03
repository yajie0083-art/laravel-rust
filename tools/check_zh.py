# -*- coding: utf-8 -*-
"""Compare English and Chinese docs structure, report translation progress.

Usage: python tools/check_zh.py [version]
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VERSION = sys.argv[1] if len(sys.argv) > 1 else "rust"
BASE = ROOT / "source" / VERSION
EN = BASE / "en"
ZH = BASE / "zh"
NAV = json.loads((BASE / "nav.json").read_text(encoding="utf-8"))
ORDER = [item["slug"] for group in NAV for item in group["items"]]

HEADING = re.compile(r"^(#{1,6}) ", re.M)
FENCE = re.compile(r"^```", re.M)
ANCHOR = re.compile(r'<a name="([^"]+)"')
LINK = re.compile(r"\]\(([^)]+)\)")


def metrics(text: str):
    return {
        "headings": [len(m.group(1)) for m in HEADING.finditer(text)],
        "fences": len(FENCE.findall(text)),
        "anchors": ANCHOR.findall(text),
        "links": LINK.findall(text),
    }


def main() -> None:
    rows = []
    missing = []
    problems = []
    for slug in ORDER:
        en = (EN / f"{slug}.md").read_text(encoding="utf-8").replace("\r\n", "\n")
        zh_path = ZH / f"{slug}.md"
        if not zh_path.exists():
            missing.append(slug)
            continue
        zh = zh_path.read_text(encoding="utf-8").replace("\r\n", "\n")
        em, zm = metrics(en), metrics(zh)
        size_ratio = len(zh.encode("utf-8")) / max(len(en.encode("utf-8")), 1)
        issues = []
        for key in ("headings", "anchors"):
            a, b = em[key], zm[key]
            if a != b:
                detail = f"{len(b)}/{len(a)}"
                if isinstance(a, list):
                    for index, (x, y) in enumerate(zip(a, b)):
                        if x != y:
                            detail += f" @{index}: {y}≠{x}"
                            break
                issues.append(f"{key} {detail}")
        if Counter(em["links"]) != Counter(zm["links"]):
            issues.append(f"links {len(zm['links'])}/{len(em['links'])}")
        if em["fences"] != zm["fences"]:
            issues.append(f"fences {zm['fences']}/{em['fences']}")
        if size_ratio < 0.60:
            issues.append(f"size {size_ratio:.0%}")
        if issues:
            problems.append((slug, issues))
        rows.append((slug, size_ratio))

    print(f"[{VERSION}] 已翻译 {len(rows)}/{len(ORDER)} 篇")
    if missing:
        print("缺失:", " ".join(missing))
    if problems:
        print("\n结构异常:")
        for slug, issues in problems:
            print(f"  {slug:24s} {'; '.join(issues)}")
    else:
        print("结构检查: 全部通过")

    weak = [r for r in rows if r[1] < 0.72]
    if weak:
        print("\n篇幅偏短（需抽查）:")
        for slug, ratio in weak:
            print(f"  {slug:24s} {ratio:.0%}")


if __name__ == "__main__":
    main()
