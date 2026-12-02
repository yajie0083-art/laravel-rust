# -*- coding: utf-8 -*-
"""Compare fenced code blocks between English and Chinese docs.

Only non-comment lines are compared, so translated comments are allowed while
translated identifiers, strings, commands, and config keys are reported.
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EN = ROOT / "source" / "en"
ZH = ROOT / "source" / "zh"
NAV = json.loads((ROOT / "source" / "nav.json").read_text(encoding="utf-8"))
ORDER = [item["slug"] for group in NAV for item in group["items"]]

BLOCK = re.compile(r"^```([^\n]*)\n(.*?)^```\s*$", re.M | re.S)


def blocks(text: str):
    return [(m.group(1).strip(), m.group(2)) for m in BLOCK.finditer(text)]


def code_lines(block: str):
    out = []
    for line in block.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        if stripped.startswith(("//", "#", "--", "<!--", "*", "/*")):
            continue
        # Drop an inline comment when it is clearly separated from code.
        line = re.sub(r"\s+//\s.*$", "", line)
        line = re.sub(r"\s+#\s.*$", "", line)
        line = re.sub(r"\s+--\s.*$", "", line)
        out.append(line.rstrip())
    return out


def main() -> None:
    mismatches = 0
    for slug in ORDER:
        zh_path = ZH / f"{slug}.md"
        if not zh_path.exists():
            continue
        en_blocks = blocks((EN / f"{slug}.md").read_text(encoding="utf-8"))
        zh_blocks = blocks(zh_path.read_text(encoding="utf-8"))
        for index, ((en_lang, en_code), (zh_lang, zh_code)) in enumerate(
            zip(en_blocks, zh_blocks), 1
        ):
            if en_lang != zh_lang:
                print(f"{slug} block {index}: language {zh_lang!r} != {en_lang!r}")
                mismatches += 1
            en_lines = code_lines(en_code)
            zh_lines = code_lines(zh_code)
            if en_lines != zh_lines:
                print(f"{slug} block {index} ({en_lang}): code changed")
                for a, b in zip(en_lines, zh_lines):
                    if a != b:
                        print(f"   en: {a[:140]}")
                        print(f"   zh: {b[:140]}")
                        break
                if len(en_lines) != len(zh_lines):
                    print(f"   line count {len(zh_lines)} != {len(en_lines)}")
                mismatches += 1
    print(f"\n{mismatches} suspicious code blocks")


if __name__ == "__main__":
    main()
