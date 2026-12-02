import pathlib, re
bad = []
for p in sorted(pathlib.Path("source/zh").glob("*.md")):
    text = p.read_text(encoding="utf-8")
    h1 = re.search(r"^# .+$", text, re.M)
    if not h1: continue
    tail = text[h1.end():]
    nxt = re.search(r"^<a name=.*$|^##\s", tail, re.M)
    region = tail[:nxt.start()] if nxt else tail
    for line in region.splitlines():
        m = re.match(r"^\s*- \[([^\]]+)\]", line)
        if m and not re.search(r"[\u4e00-\u9fff]", m.group(1)):
            bad.append(f"{p.name}: {m.group(1)}")
print("\n".join(bad) if bad else "所有顶部目录均已中文化")
