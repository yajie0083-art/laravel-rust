#!/usr/bin/env node
"use strict";

/**
 * Laravel 中文文档 MCP 服务（Rust / Go 双版本）
 *
 * 零依赖，stdio JSON-RPC。只读本地 source/<version>/zh 与 source/<version>/en，不访问网络。
 * 用法：node mcp/server.js
 * 可选环境变量：LARAVEL_DOCS_ROOT（默认为本文件上一级目录）
 */

const fs = require("fs");
const path = require("path");
const readline = require("readline");

const docsRoot = process.env.LARAVEL_DOCS_ROOT || process.env.LARAVEL_RUST_DOCS_ROOT;
const ROOT = docsRoot ? path.resolve(docsRoot) : path.resolve(__dirname, "..");

const SOURCE = path.join(ROOT, "source");
const VERSIONS_PATH = path.join(SOURCE, "versions.json");
const SERVER_NAME = "laravel-docs";
const SERVER_VERSION = "2.0.0";
const DEFAULT_VERSION = "rust";
const DEFAULT_MAX_CHARS = 30000;
const MAX_PAGE_CHARS = 80000;

function log(...args) {
  console.error(`[${SERVER_NAME}]`, ...args);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function clamp(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

function countOccurrences(haystack, needle) {
  if (!haystack || !needle) return 0;
  let count = 0;
  let index = 0;
  while ((index = haystack.indexOf(needle, index)) !== -1) {
    count += 1;
    index += Math.max(1, needle.length);
    if (count >= 30) break;
  }
  return count;
}

function stripMarkdown(text) {
  return String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/[>*_~|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractCodeBlocks(markdown) {
  const lines = String(markdown || "").split("\n");
  const blocks = [];
  let inFence = false;
  let language = "";
  let buffer = [];

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      if (!inFence) {
        inFence = true;
        language = line.replace(/^\s*```/, "").trim().split(/\s+/)[0] || "text";
        buffer = [];
      } else {
        const code = buffer.join("\n").trim();
        if (code) blocks.push({ language, code });
        inFence = false;
        language = "";
        buffer = [];
      }
      continue;
    }
    if (inFence) buffer.push(line);
  }

  return blocks;
}

function makeSnippet(plain, query, terms, codeBlocks) {
  const text = String(plain || "");
  const lower = text.toLowerCase();
  let index = lower.indexOf(query);

  if (index < 0) {
    for (const term of terms) {
      index = lower.indexOf(term);
      if (index >= 0) break;
    }
  }

  if (index < 0 && Array.isArray(codeBlocks) && codeBlocks.length) {
    const code = codeBlocks.map((block) => block.code).join("\n");
    const codeIndex = code.toLowerCase().indexOf(query);
    if (codeIndex >= 0) {
      const start = Math.max(0, codeIndex - 60);
      const end = Math.min(code.length, codeIndex + 180);
      return `${start > 0 ? "…" : ""}${code.slice(start, end).replace(/\s+/g, " ").trim()}${
        end < code.length ? "…" : ""
      }`;
    }
  }

  if (index < 0) {
    return `${text.slice(0, 180).replace(/\s+/g, " ").trim()}${text.length > 180 ? "…" : ""}`;
  }

  const start = Math.max(0, index - 80);
  const end = Math.min(text.length, index + 160);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+/g, " ").trim()}${
    end < text.length ? "…" : ""
  }`;
}

let versions;
try {
  versions = readJson(VERSIONS_PATH);
} catch (error) {
  log("无法读取 source/versions.json:", error.message);
  process.exit(1);
}

const versionData = new Map();

function readDoc(data, slug, language, allowFallback = true) {
  const order = language === "en" ? ["en", "zh"] : ["zh", "en"];
  for (const current of order) {
    const directory = current === "en" ? data.enDir : data.zhDir;
    const file = path.join(directory, `${slug}.md`);
    if (fs.existsSync(file)) {
      return {
        text: fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n"),
        path: path.relative(ROOT, file).replace(/\\/g, "/"),
        language: current,
      };
    }
    if (!allowFallback) break;
  }
  throw new Error(`未找到文档：${slug}（${language}）`);
}

function parseDoc(data, meta, language) {
  let source;
  try {
    source = readDoc(data, meta.slug, language, false);
  } catch (error) {
    return null;
  }

  const lines = source.text.split("\n");
  let title = language === "en" ? meta.titleEn : meta.titleZh;
  let titleFound = false;
  let inFence = false;
  let pendingAnchor = null;
  const headings = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];

    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const anchorMatch = line.match(/<a name="([^"]+)"><\/a>/);
    if (anchorMatch) {
      pendingAnchor = { anchor: anchorMatch[1], line: index };
      continue;
    }

    if (!titleFound) {
      const h1 = line.match(/^#\s+(.+?)\s*$/);
      if (h1) {
        title = h1[1].trim();
        titleFound = true;
        continue;
      }
    }

    const headingMatch = line.match(/^(#{2,6})\s+(.+?)\s*$/);
    if (!headingMatch) continue;

    const level = headingMatch[1].length;
    const headingTitle = headingMatch[2].replace(/\s+#+\s*$/, "").trim();
    let anchor = null;
    let anchorLine = null;

    if (pendingAnchor) {
      const between = lines
        .slice(pendingAnchor.line + 1, index)
        .every((value) => value.trim() === "");
      if (between) {
        anchor = pendingAnchor.anchor;
        anchorLine = pendingAnchor.line;
      }
    }

    if (!anchor) anchor = `section-${headings.length + 1}`;

    headings.push({
      level,
      title: headingTitle,
      anchor,
      startLine: index,
      anchorLine,
    });
    pendingAnchor = null;
  }

  for (let index = 0; index < headings.length; index += 1) {
    let endLine = lines.length;
    for (let next = index + 1; next < headings.length; next += 1) {
      if (headings[next].level <= headings[index].level) {
        endLine = headings[next].startLine;
        break;
      }
    }

    const startLine =
      headings[index].anchorLine !== null && headings[index].anchorLine < headings[index].startLine
        ? headings[index].anchorLine
        : headings[index].startLine;

    const markdown = lines.slice(startLine, endLine).join("\n").trim();
    headings[index].endLine = endLine;
    headings[index].markdown = markdown;
    headings[index].plain = stripMarkdown(markdown);
    headings[index].codeBlocks = extractCodeBlocks(markdown);
  }

  const firstHeadingStart = headings.length
    ? headings[0].anchorLine !== null
      ? headings[0].anchorLine
      : headings[0].startLine
    : lines.length;

  const introMarkdown = lines.slice(0, firstHeadingStart).join("\n").trim();
  const plain = [
    title,
    stripMarkdown(introMarkdown),
    ...headings.map((heading) => heading.plain),
  ]
    .filter(Boolean)
    .join("\n")
    .trim();

  return {
    slug: meta.slug,
    title,
    titleEn: meta.titleEn,
    titleZh: meta.titleZh,
    section: meta.sectionZh,
    sectionEn: meta.sectionEn,
    version: data.id,
    language: source.language,
    path: source.path,
    raw: source.text,
    intro: {
      anchor: "",
      title: "",
      markdown: introMarkdown,
      plain: stripMarkdown(introMarkdown),
      codeBlocks: extractCodeBlocks(introMarkdown),
    },
    headings,
    plain,
  };
}

for (const version of versions) {
  const base = path.join(SOURCE, version.id);
  let nav;
  let navZh;
  try {
    nav = readJson(path.join(base, "nav.json"));
    navZh = readJson(path.join(base, "nav.zh.json"));
  } catch (error) {
    log(`无法读取 ${version.id} 的导航文件:`, error.message);
    process.exit(1);
  }

  const data = {
    ...version,
    base,
    enDir: path.join(base, "en"),
    zhDir: path.join(base, "zh"),
    nav,
    navZh,
    sectionZh: Object.fromEntries((navZh.sections || []).map((item) => [item.en, item.zh])),
    titleZh: navZh.titles || {},
    pageMeta: [],
    docsBySlug: new Map(),
    codeIndex: [],
    parsedCount: 0,
  };

  for (const group of nav) {
    for (const item of group.items) {
      data.pageMeta.push({
        slug: item.slug,
        titleEn: item.title,
        titleZh: data.titleZh[item.slug] || item.title,
        sectionEn: group.section,
        sectionZh: data.sectionZh[group.section] || group.section,
      });
    }
  }

  for (const meta of data.pageMeta) {
    const entry = { meta };
    entry.zh = parseDoc(data, meta, "zh");
    entry.en = parseDoc(data, meta, "en");
    if (entry.zh) data.parsedCount += 1;
    if (!entry.zh && !entry.en) log(`[${version.id}] 缺少文档文件：${meta.slug}`);
    data.docsBySlug.set(meta.slug, entry);
  }

  for (const entry of data.docsBySlug.values()) {
    for (const doc of [entry.zh, entry.en]) {
      if (!doc) continue;
      for (const heading of doc.headings) {
        for (const block of heading.codeBlocks) {
          data.codeIndex.push({
            doc,
            heading,
            language: block.language,
            code: block.code,
          });
        }
      }
    }
  }

  versionData.set(version.id, data);
}

function getVersion(value) {
  const id = String(value || DEFAULT_VERSION);
  const data = versionData.get(id);
  if (!data) {
    throw new Error(`未知版本：${id}。可用版本：${[...versionData.keys()].join(", ")}`);
  }
  return data;
}

function docsFor(data, language) {
  const docs = [];
  for (const entry of data.docsBySlug.values()) {
    if (language === "en") {
      if (entry.en) docs.push(entry.en);
    } else if (language === "both") {
      if (entry.zh) docs.push(entry.zh);
      if (entry.en) docs.push(entry.en);
    } else {
      if (entry.zh) docs.push(entry.zh);
      else if (entry.en) docs.push(entry.en);
    }
  }
  return docs;
}

function pickDoc(data, slug, language) {
  if (!/^[a-z0-9-]+$/.test(String(slug || ""))) {
    throw new Error(`非法 slug：${slug}`);
  }
  const entry = data.docsBySlug.get(slug);
  if (!entry) throw new Error(`未找到文档：${slug}（版本：${data.id}）`);
  const doc = language === "en" ? entry.en || entry.zh : entry.zh || entry.en;
  if (!doc) throw new Error(`文档没有可用内容：${slug}`);
  return doc;
}

function officialUrl(data, slug, anchor) {
  return `${data.docsBase}/${slug}${anchor ? `#${anchor}` : ""}`;
}

function evaluateSection(data, doc, section, query, terms) {
  const title = String(doc.title || "").toLowerCase();
  const heading = String(section.title || "").toLowerCase();
  const plain = String(section.plain || "").toLowerCase();
  const code = (section.codeBlocks || [])
    .map((block) => block.code)
    .join("\n")
    .toLowerCase();

  let score = 0;
  if (title === query) score += 140;
  if (title.includes(query)) score += 60;
  if (heading === query) score += 100;
  else if (heading.includes(query)) score += 40;

  score += Math.min(48, countOccurrences(plain, query) * 4);
  score += Math.min(24, countOccurrences(code, query) * 2);

  for (const term of terms) {
    if (title.includes(term)) score += 20;
    if (heading.includes(term)) score += 10;
    if (plain.includes(term)) score += 3;
    if (code.includes(term)) score += 1;
  }

  if (
    terms.length > 1 &&
    terms.every(
      (term) =>
        title.includes(term) || heading.includes(term) || plain.includes(term) || code.includes(term)
    )
  ) {
    score += 25;
  }

  if (!score) return null;

  return {
    version: data.id,
    slug: doc.slug,
    title: doc.title,
    section: section.title || doc.title,
    anchor: section.anchor || "",
    language: doc.language,
    score,
    snippet: makeSnippet(section.plain, query, terms, section.codeBlocks),
    path: doc.path,
    url: officialUrl(data, doc.slug, section.anchor),
  };
}

function searchDocs(args) {
  const data = getVersion(args.version);
  const query = String(args.query || "").trim();
  if (!query) throw new Error("query 不能为空");
  const queryLower = query.toLowerCase();
  const terms = queryLower.split(/\s+/).filter(Boolean);
  const language = ["zh", "en", "both"].includes(args.lang) ? args.lang : "zh";
  const limit = clamp(args.limit, 1, 20, 8);
  const results = [];

  for (const doc of docsFor(data, language)) {
    for (const heading of doc.headings) {
      const result = evaluateSection(data, doc, heading, queryLower, terms);
      if (result) results.push(result);
    }
  }

  const byKey = new Map();
  for (const result of results) {
    const key = `${result.slug}#${result.anchor}`;
    const previous = byKey.get(key);
    if (
      !previous ||
      result.score > previous.score ||
      (result.score === previous.score && result.language === "zh")
    ) {
      byKey.set(key, result);
    }
  }

  const ordered = [...byKey.values()].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.language !== b.language) return a.language === "zh" ? -1 : 1;
    return a.slug.localeCompare(b.slug);
  });

  return {
    version: data.id,
    query,
    language,
    total: ordered.length,
    results: ordered.slice(0, limit),
    hint:
      ordered.length === 0
        ? "没有匹配结果。可以先用 laravel_docs_list_pages 查看主题，或改用英文 API 名称搜索。"
        : undefined,
  };
}

function pageText(data, doc, maxChars) {
  const header = [
    `文档：${doc.title}`,
    `- 版本：${data.label}（${data.id}）`,
    `- slug: ${doc.slug}`,
    `- 分区：${doc.section}`,
    `- 语言：${doc.language === "zh" ? "中文翻译" : "英文原文"}`,
    `- 源文件：${doc.path}`,
    `- 官方英文：${officialUrl(data, doc.slug)}`,
    "",
    "---",
    "",
  ].join("\n");

  const full = `${header}${doc.raw.trim()}`;
  if (full.length <= maxChars) {
    return { text: full, truncated: false };
  }

  const outline = doc.headings
    .slice(0, 12)
    .map((heading) => `- ${heading.title} (#${heading.anchor})`)
    .join("\n");

  return {
    text: `${full.slice(0, maxChars)}\n\n[文档过长，已截断。请用 laravel_docs_get_section 读取具体小节。]\n\n可用小节：\n${outline}`,
    truncated: true,
  };
}

function getPage(args) {
  const data = getVersion(args.version);
  const doc = pickDoc(data, args.slug, args.lang === "en" ? "en" : "zh");
  const maxChars = clamp(args.max_chars, 1000, MAX_PAGE_CHARS, DEFAULT_MAX_CHARS);
  return pageText(data, doc, maxChars).text;
}

function sectionText(data, doc, heading, anchor) {
  const actualAnchor = anchor || heading.anchor;
  const header = [
    `小节：${heading.title}`,
    `- 版本：${data.label}（${data.id}）`,
    `- slug: ${doc.slug}`,
    `- anchor: ${actualAnchor}`,
    `- 页面：${doc.title}`,
    `- 源文件：${doc.path}`,
    `- 官方英文：${officialUrl(data, doc.slug, actualAnchor)}`,
    "",
    "---",
    "",
  ].join("\n");

  const full = `${header}${heading.markdown}`;
  if (full.length <= DEFAULT_MAX_CHARS) return full;
  return `${full.slice(0, DEFAULT_MAX_CHARS)}\n\n[小节过长，已截断。]`;
}

function getSection(args) {
  const data = getVersion(args.version);
  const doc = pickDoc(data, args.slug, args.lang === "en" ? "en" : "zh");
  const anchor = String(args.anchor || "").trim();

  if (!anchor || anchor === "top") {
    return `${[
      `文档：${doc.title}`,
      `- 版本：${data.label}（${data.id}）`,
      `- slug: ${doc.slug}`,
      `- 源文件：${doc.path}`,
      `- 官方英文：${officialUrl(data, doc.slug)}`,
      "",
      "---",
      "",
    ].join("\n")}${doc.intro.markdown}`;
  }

  const heading = doc.headings.find((item) => item.anchor === anchor);
  if (heading) return sectionText(data, doc, heading, anchor);

  const marker = `<a name="${anchor}"></a>`;
  const markerIndex = doc.raw.indexOf(marker);
  if (markerIndex < 0) {
    const available = doc.headings
      .slice(0, 20)
      .map((item) => item.anchor)
      .join(", ");
    throw new Error(`未找到锚点：${anchor}。可用锚点（前 20 个）：${available}`);
  }

  const lineIndex = doc.raw.slice(0, markerIndex).split("\n").length - 1;
  let best = null;
  for (const item of doc.headings) {
    if (item.startLine <= lineIndex) best = item;
  }
  if (best && lineIndex < best.endLine) {
    return sectionText(data, doc, best, anchor);
  }
  return sectionText(
    data,
    doc,
    {
      title: doc.title,
      anchor,
      markdown: doc.intro.markdown,
    },
    anchor
  );
}

function outline(args) {
  const data = getVersion(args.version);
  const doc = pickDoc(data, args.slug, args.lang === "en" ? "en" : "zh");
  return {
    version: data.id,
    slug: doc.slug,
    title: doc.title,
    language: doc.language,
    path: doc.path,
    url: officialUrl(data, doc.slug),
    headings: doc.headings.map((heading) => ({
      level: heading.level,
      title: heading.title,
      anchor: heading.anchor,
      line: heading.startLine + 1,
    })),
  };
}

function listPages(args) {
  const data = getVersion(args.version);
  const filter = String(args.section || "").trim().toLowerCase();
  const sections = [];
  let total = 0;

  for (const group of data.nav) {
    const zh = data.sectionZh[group.section] || group.section;
    if (
      filter &&
      !group.section.toLowerCase().includes(filter) &&
      !zh.toLowerCase().includes(filter)
    ) {
      continue;
    }

    const pages = group.items.map((item) => ({
      slug: item.slug,
      title: data.titleZh[item.slug] || item.title,
      titleEn: item.title,
      url: officialUrl(data, item.slug),
      path: `source/${data.id}/zh/${item.slug}.md`,
    }));
    total += pages.length;
    sections.push({ section: group.section, sectionZh: zh, pages });
  }

  return { version: data.id, totalPages: total, sections };
}

function listVersions() {
  return {
    default: DEFAULT_VERSION,
    versions: versions.map((version) => {
      const data = versionData.get(version.id);
      return {
        id: version.id,
        name: version.name,
        label: version.label,
        status: version.status,
        sections: data.nav.length,
        totalPages: data.pageMeta.length,
        translatedPages: data.parsedCount,
        official: version.official,
        siteHome: `site/${version.id}/index.html`,
      };
    }),
  };
}

function getCodeExamples(args) {
  const data = getVersion(args.version);
  const query = String(args.query || "").trim().toLowerCase();
  const limit = clamp(args.limit, 1, 10, 5);
  const docLanguage = ["zh", "en", "both"].includes(args.doc_lang) ? args.doc_lang : "zh";
  const aliases = { rs: "rust", sh: "shell", bash: "shell", zsh: "shell", golang: "go" };
  const wanted = String(args.language || "").trim().toLowerCase();
  const language = aliases[wanted] || wanted;
  const scored = [];
  const seen = new Set();

  for (const item of data.codeIndex) {
    if (docLanguage === "zh" && item.doc.language !== "zh") continue;
    if (docLanguage === "en" && item.doc.language !== "en") continue;
    if (language && item.language.toLowerCase() !== language) continue;

    const key = `${item.doc.slug}:${item.code}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const codeLower = item.code.toLowerCase();
    let score = 0;

    if (query) {
      score += Math.min(60, countOccurrences(codeLower, query) * 12);
      if (item.heading.title.toLowerCase().includes(query)) score += 10;
      if (item.heading.plain.toLowerCase().includes(query)) score += 3;
      if (item.doc.title.toLowerCase().includes(query)) score += 5;
    } else {
      const primary = data.id === "go" ? "go" : "rust";
      score = item.language.toLowerCase() === primary ? 1 : 0;
    }

    if (!score) continue;

    scored.push({
      version: data.id,
      slug: item.doc.slug,
      title: item.doc.title,
      section: item.heading.title,
      anchor: item.heading.anchor,
      language: item.language,
      score,
      code: item.code.length > 5000 ? `${item.code.slice(0, 5000)}\n…[代码已截断]` : item.code,
      path: item.doc.path,
      url: officialUrl(data, item.doc.slug, item.heading.anchor),
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.slug.localeCompare(b.slug);
  });

  return {
    version: data.id,
    query,
    language: language || null,
    total: scored.length,
    examples: scored.slice(0, limit),
  };
}

const versionIds = versions.map((version) => version.id);

function versionSchema(description) {
  return {
    type: "string",
    enum: versionIds,
    default: DEFAULT_VERSION,
    description: description || "文档版本：rust 或 go，默认 rust",
  };
}

const TOOLS = [
  {
    name: "laravel_docs_search",
    description:
      "全文搜索 Laravel 中文文档，支持 Rust 与 Go 两个版本。返回最相关的页面/小节、锚点、摘要与官方链接。写代码前先用它定位文档。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "搜索词，可以是中文概念或英文 API 名" },
        version: versionSchema(),
        limit: { type: "integer", minimum: 1, maximum: 20, default: 8 },
        lang: { type: "string", enum: ["zh", "en", "both"], default: "zh" },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "laravel_docs_get_page",
    description:
      "读取整篇文档的 Markdown。长文档可能截断；大页面建议先用 outline 看结构，再用 get_section 读小节。",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", description: "文档 slug，例如 routing、models、queues" },
        version: versionSchema(),
        lang: { type: "string", enum: ["zh", "en"], default: "zh" },
        max_chars: { type: "integer", minimum: 1000, maximum: 80000, default: 30000 },
      },
      required: ["slug"],
      additionalProperties: false,
    },
  },
  {
    name: "laravel_docs_get_section",
    description:
      "按锚点读取某个页面的一节 Markdown，包含该节的子小节。适合大文档，避免整页内容占用上下文。",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", description: "文档 slug" },
        anchor: { type: "string", description: "小节锚点，例如 the-jobs-table" },
        version: versionSchema(),
        lang: { type: "string", enum: ["zh", "en"], default: "zh" },
      },
      required: ["slug", "anchor"],
      additionalProperties: false,
    },
  },
  {
    name: "laravel_docs_list_pages",
    description: "按官方侧边栏列出某个版本的全部章节与文档，可先用来确定该读哪一篇。",
    inputSchema: {
      type: "object",
      properties: {
        version: versionSchema(),
        section: { type: "string", description: "可选，按章节名过滤，支持中英文" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "laravel_docs_list_versions",
    description: "列出可用的文档版本（Rust / Go）、章节数、页面数与中文翻译进度。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "laravel_docs_get_code_examples",
    description:
      "搜索文档中的代码示例，可按代码语言过滤（rust、go、shell、toml、js、html 等）。",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "代码或主题关键词，例如 dispatch、Validate、migrate" },
        version: versionSchema(),
        limit: { type: "integer", minimum: 1, maximum: 10, default: 5 },
        language: { type: "string", description: "代码围栏语言，例如 rust、go、shell、toml" },
        doc_lang: { type: "string", enum: ["zh", "en", "both"], default: "zh" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "laravel_docs_outline",
    description: "列出某个页面在指定版本下的标题、层级和锚点，先看结构再决定读取哪些小节。",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", description: "文档 slug" },
        version: versionSchema(),
        lang: { type: "string", enum: ["zh", "en"], default: "zh" },
      },
      required: ["slug"],
      additionalProperties: false,
    },
  },
];

function textResult(text) {
  return { content: [{ type: "text", text }] };
}

function jsonResult(value) {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

function callTool(name, args) {
  switch (name) {
    case "laravel_rust_search":
    case "laravel_docs_search":
      return jsonResult(searchDocs(args || {}));
    case "laravel_rust_get_page":
    case "laravel_docs_get_page":
      return textResult(getPage(args || {}));
    case "laravel_rust_get_section":
    case "laravel_docs_get_section":
      return textResult(getSection(args || {}));
    case "laravel_rust_list_pages":
    case "laravel_docs_list_pages":
      return jsonResult(listPages(args || {}));
    case "laravel_rust_get_code_examples":
    case "laravel_docs_get_code_examples":
      return jsonResult(getCodeExamples(args || {}));
    case "laravel_rust_outline":
    case "laravel_docs_outline":
      return jsonResult(outline(args || {}));
    case "laravel_docs_list_versions":
      return jsonResult(listVersions());
    default:
      throw new Error(`未知工具：${name}`);
  }
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function handleMessage(message) {
  if (!message || message.jsonrpc !== "2.0") return;

  const { id, method, params } = message;

  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: params && params.protocolVersion ? params.protocolVersion : "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        instructions:
          "Laravel 中文文档检索服务，支持 Rust 与 Go 两个版本（version 参数，默认 rust）。先用 laravel_docs_search 定位，再用 get_section 读取小节；英文原文为准。",
      },
    });
    return;
  }

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return;
  }

  if (method === "ping") {
    send({ jsonrpc: "2.0", id, result: {} });
    return;
  }

  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    return;
  }

  if (method === "tools/call") {
    try {
      const result = callTool(params && params.name, (params && params.arguments) || {});
      send({ jsonrpc: "2.0", id, result });
    } catch (error) {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: `错误：${error.message}` }],
          isError: true,
        },
      });
    }
    return;
  }

  if (method === "shutdown") {
    send({ jsonrpc: "2.0", id, result: null });
    return;
  }

  if (method === "exit") {
    process.exit(0);
  }

  if (id !== undefined && id !== null) {
    send({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }
}

for (const data of versionData.values()) {
  log(
    `[${data.id}] indexed ${data.parsedCount}/${data.pageMeta.length} Chinese pages, ${data.codeIndex.length} code blocks`
  );
}

const reader = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

reader.on("line", (line) => {
  const value = line.trim();
  if (!value) return;

  try {
    const message = JSON.parse(value);
    if (Array.isArray(message)) {
      for (const item of message) handleMessage(item);
    } else {
      handleMessage(message);
    }
  } catch (error) {
    send({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: `Parse error: ${error.message}` },
    });
  }
});

process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
