import json, re, pathlib
site = pathlib.Path("site")
index = json.loads((site/"assets/search-index.json").read_text(encoding="utf-8"))
print("search entries:", len(index))
print("untranslated notices:", [p.name for p in site.glob("*.html") if "untranslated-notice" in p.read_text(encoding="utf-8", errors="ignore")])
print("empty descriptions:", [p.name for p in site.glob("*.html") if 'name="description" content=""' in p.read_text(encoding="utf-8", errors="ignore")])
print("pages without h1:", [p.name for p in site.glob("*.html") if "<h1" not in p.read_text(encoding="utf-8", errors="ignore")])
weak = []
for item in index:
    cjk = len(re.findall(r"[\u4e00-\u9fff]", item["text"]))
    if cjk < 200:
        weak.append((item["slug"], cjk))
print("low-CJK pages:", weak)
print("total site bytes:", sum(p.stat().st_size for p in site.rglob("*") if p.is_file()))
