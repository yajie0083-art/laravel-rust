const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const version = process.argv[2] || "rust";
const BASE = path.join(ROOT, "source", version);
const nav = JSON.parse(fs.readFileSync(path.join(BASE, "nav.json"), "utf8"));
const navZh = JSON.parse(fs.readFileSync(path.join(BASE, "nav.zh.json"), "utf8"));
const versions = JSON.parse(fs.readFileSync(path.join(ROOT, "source", "versions.json"), "utf8"));
const meta = versions.find((item) => item.id === version);
if (!meta) throw new Error(`未知版本：${version}`);
const titles = navZh.titles;
const sections = Object.fromEntries((navZh.sections || []).map((item) => [item.en, item.zh]));

let total = 0;
const lines = [
  `# ${meta.label} 文档索引`,
  "",
  `> MCP 可用时优先用 \`laravel_docs_list_pages({ version: "${version}" })\`；本文件是离线索引。`,
  "",
];

for (const group of nav) {
  lines.push(`## ${sections[group.section] || group.section}`, "");
  for (const item of group.items) {
    total += 1;
    lines.push(`- ${titles[item.slug] || item.title} — \`${item.slug}\`（${item.title}）`);
  }
  lines.push("");
}

lines.splice(3, 0, `> 共 ${total} 篇，按官方侧边栏分组。`, "");

const target = path.join(ROOT, "skill", `laravel-${version}-docs`, "references", "index.md");
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, lines.join("\n"), "utf8");
console.log(`generated ${target} (${total} pages)`);
