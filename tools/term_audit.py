# -*- coding: utf-8 -*-
"""Report common English terms left in Chinese prose (code blocks excluded).

Usage: python tools/term_audit.py [version]
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VERSION = sys.argv[1] if len(sys.argv) > 1 else "rust"
BASE = ROOT / "source" / VERSION
ZH = BASE / "zh"
NAV = json.loads((BASE / "nav.json").read_text(encoding="utf-8"))
ORDER = [item["slug"] for group in NAV for item in group["items"]]

TERMS = [
    "middleware", "routing", "request", "response", "queue", "job", "model",
    "migration", "controller", "handler", "validation", "session", "cookie",
    "cache", "event", "listener", "command", "schedule", "task", "workflow",
    "factory", "seeder", "guard", "token", "driver", "connection", "payload",
    "dispatch", "closure", "trait", "struct", "enum", "crate", "feature flag",
    "dependency injection", "service container", "route model binding",
]
PATTERN = re.compile(r"\b(" + "|".join(re.escape(t) for t in TERMS) + r")\b", re.I)


def prose_of(text: str) -> str:
    text = re.sub(r"```.*?```", "", text, flags=re.S)
    text = re.sub(r"`[^`]*`", "", text)
    text = re.sub(r"!\[[^\]]*\]\([^)]+\)", "", text)
    text = re.sub(r"\[([^\]]*)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = re.sub(r"https?://\S+", "", text)
    return text


counts = Counter()
examples = {}
for slug in ORDER:
    path = ZH / f"{slug}.md"
    if not path.exists():
        continue
    prose = prose_of(path.read_text(encoding="utf-8"))
    for match in PATTERN.finditer(prose):
        term = match.group(1).lower()
        counts[term] += 1
        examples.setdefault(
            term,
            (slug, prose[max(0, match.start() - 40) : match.end() + 40].replace("\n", " ")),
        )

if not counts:
    print(f"[{VERSION}] 正文中未发现常见英文术语残留。")
else:
    for term, count in counts.most_common():
        slug, example = examples[term]
        print(f"[{VERSION}] {term:22s} {count:3d}  {slug}: …{example}…")
