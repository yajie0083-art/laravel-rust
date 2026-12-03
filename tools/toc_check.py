# -*- coding: utf-8 -*-
"""Check that the TOC under each page's H1 has been translated.

Usage: python tools/toc_check.py [version]
"""
import re
import sys
from pathlib import Path

VERSION = sys.argv[1] if len(sys.argv) > 1 else "rust"
root = Path(__file__).resolve().parent.parent / "source" / VERSION / "zh"

# 术语表要求保留英文的目录项，避免误报
ALLOWED = {
    "sqlite",
    "websocket",
    "panic",
    "props",
    "sentry",
    "upsert",
    "redis",
    "amazon sqs",
    "laravel cloud",
    "cookie",
    "html",
    "inertia",
    "cors",
    "tick",
    "url",
    "tls",
    "json",
    "uuid",
    "s3",
    "sqs",
    "smtp",
    "resend",
    "amazon ses",
    "telnyx",
    "google",
    "github",
    "microsoft",
    "slack",
    "block",
    "laravel",
    "rust",
    "go",
    "php",
    "node",
    "npm",
    "vite",
    "react",
    "vue",
    "svelte",
    "mysql",
    "postgresql",
    "postgres",
    "mariadb",
    "valkey",
    "stripe",
    "pusher",
    "reverb",
    "horizon",
    "octane",
    "sail",
}

bad = []
for path in sorted(root.glob("*.md")):
    text = path.read_text(encoding="utf-8")
    h1 = re.search(r"^# .+$", text, re.M)
    if not h1:
        continue
    tail = text[h1.end() :]
    nxt = re.search(r"^<a name=.*$|^##\s", tail, re.M)
    region = tail[: nxt.start()] if nxt else tail
    for line in region.splitlines():
        match = re.match(r"^\s*- \[([^\]]+)\]", line)
        if not match:
            continue
        title = match.group(1).strip()
        if re.search(r"[\u4e00-\u9fff]", title):
            continue
        if title.lower() in ALLOWED:
            continue
        bad.append(f"{path.name}: {title}")

print("\n".join(bad) if bad else f"[{VERSION}] 所有顶部目录均已中文化")
