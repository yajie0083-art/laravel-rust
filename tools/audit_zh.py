# -*- coding: utf-8 -*-
"""Heuristic audit for untranslated English prose in source/zh."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ZH = ROOT / "source" / "zh"
NAV = json.loads((ROOT / "source" / "nav.json").read_text(encoding="utf-8"))
ORDER = [item["slug"] for group in NAV for item in group["items"]]

PROPER = re.compile(
    r"\b(Laravel|Rust|Cargo|Axum|Tokio|Inertia|React|TypeScript|Tailwind|Vite|"
    r"PostgreSQL|Postgres|MySQL|SQLite|Redis|Valkey|Composer|Herd|Pusher|Reverb|"
    r"WebSocket|HTTP|JSON|HTML|CSS|SQL|API|CLI|URL|UUID|JWT|S3|SQS|SMTP|PDF|"
    r"PHP|Node|npm|Mutex|RwLock|Option|Result|String|Vec|HashMap|DateTime|"
    r"OpenTelemetry|Grafana|Prometheus|Sentry|Horizon|Octane|Sail|Envoy|Nginx)\b"
)
CJK = re.compile(r"[\u4e00-\u9fff]")
LATIN_WORD = re.compile(r"[A-Za-z][A-Za-z'’\-]*")


def prose_of(text: str) -> str:
    text = re.sub(r"```.*?```", "", text, flags=re.S)
    text = re.sub(r"`[^`]*`", "", text)
    text = re.sub(r"!\[[^\]]*\]\([^)]+\)", "", text)
    text = re.sub(r"\[([^\]]*)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = re.sub(r"https?://\S+", "", text)
    text = re.sub(r"^#{1,6}\s*", "", text, flags=re.M)
    text = re.sub(r"^\s*[-*+]\s+", "", text, flags=re.M)
    text = re.sub(r"^\s*\d+\.\s+", "", text, flags=re.M)
    text = re.sub(r"^\s*>\s?", "", text, flags=re.M)
    text = re.sub(r"^\s*\|?\s*:?-{3,}:?\s*\|.*$", "", text, flags=re.M)
    return text


def main() -> None:
    suspicious_files = []
    for slug in ORDER:
        path = ZH / f"{slug}.md"
        if not path.exists():
            continue
        raw = path.read_text(encoding="utf-8").replace("\r\n", "\n")
        prose = prose_of(raw)
        flags = []
        for line in prose.splitlines():
            line = line.strip()
            if len(line) < 30:
                continue
            latin = LATIN_WORD.findall(PROPER.sub("", line))
            cjk = CJK.findall(line)
            if len(latin) >= 12 and len(cjk) <= 2:
                flags.append(line)
        total_cjk = len(CJK.findall(prose))
        total_latin = len(LATIN_WORD.findall(PROPER.sub("", prose)))
        if flags or (total_latin > 300 and total_cjk / max(total_latin, 1) < 0.9):
            suspicious_files.append((slug, total_cjk, total_latin, flags))

    if not suspicious_files:
        print("未发现明显的整段英文残留。")
        return

    for slug, cjk, latin, flags in suspicious_files:
        print(f"\n{slug}: 中文 {cjk} 字 / 英文 {latin} 词")
        for line in flags[:4]:
            print("  !", line[:160])


if __name__ == "__main__":
    main()
