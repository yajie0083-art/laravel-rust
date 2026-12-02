/**
 * Laravel Rust 中文文档静态站生成器
 * 用法: node tools/build.js
 */
const fs = require("fs");
const path = require("path");
const { marked } = require("marked");
const markedAlert = require("marked-alert");
const hljs = require("highlight.js");

const ROOT = path.resolve(__dirname, "..");
const EN_DIR = path.join(ROOT, "source", "en");
const ZH_DIR = path.join(ROOT, "source", "zh");
const SITE = path.join(ROOT, "site");
const ASSETS = path.join(SITE, "assets");
const SOURCE_ASSETS = path.join(ROOT, "assets");
let assetVersion = "1";

const nav = JSON.parse(fs.readFileSync(path.join(ROOT, "source", "nav.json"), "utf8"));
const navZh = JSON.parse(fs.readFileSync(path.join(ROOT, "source", "nav.zh.json"), "utf8"));
const sectionZh = Object.fromEntries(navZh.sections.map((s) => [s.en, s.zh]));
const titleZh = navZh.titles;

const pages = [];
for (const group of nav) {
  for (const item of group.items) {
    pages.push({
      slug: item.slug,
      titleEn: item.title,
      title: titleZh[item.slug] || item.title,
      sectionEn: group.section,
      section: sectionZh[group.section] || group.section,
    });
  }
}
const pageBySlug = new Map(pages.map((p) => [p.slug, p]));
const order = pages.map((p) => p.slug);

marked.use(markedAlert());
marked.use({
  renderer: {
    code(token) {
      const rawLang = (token.lang || "").trim().split(/\s+/)[0];
      const lang = rawLang.toLowerCase();
      const known = lang && hljs.getLanguage(lang);
      let body;
      let cls = "hljs";
      if (known) {
        body = hljs.highlight(token.text, { language: lang, ignoreIllegals: true }).value;
        cls += ` language-${escapeAttr(lang)}`;
      } else {
        body = escapeHtml(token.text);
      }
      const label = lang ? lang.toUpperCase() : "CODE";
      return `<div class="code-block"><div class="code-bar"><span class="code-lang">${escapeHtml(
        label
      )}</span><button type="button" class="copy-code" aria-label="复制代码">复制</button></div><pre class="${cls}"><code>${body}</code></pre></div>`;
    },
  },
});

function stripLeadingToc(md) {
  // 删除一级标题后紧邻的目录列表（链接全部指向页内锚点）
  return md.replace(/^(#[^\n]*\n)(\n*)((?:[ \t]*- \[[^\]]+\]\(#[^)]+\)[^\n]*\n)+)/m, "$1\n");
}

function escapeHtml(value) {  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
function escapeAttr(value) {
  return escapeHtml(value).replace(/'/g, "&#39;");
}
function stripTags(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

const alertLabels = {
  Note: "注意",
  Warning: "警告",
  Tip: "提示",
  Important: "重要",
  Caution: "小心",
};

function rewriteHref(href, currentSlug) {
  if (!href) return href;
  if (/^(mailto:|tel:|javascript:|data:)/i.test(href)) return href;
  if (href.startsWith("#")) return href;

  let match = href.match(/^(?:https?:\/\/laravel\.com)?\/rust\/docs\/([a-z0-9-]+)(#[^?]*)?$/);
  if (match) {
    const slug = match[1];
    const hash = match[2] || "";
    if (!pageBySlug.has(slug)) return href;
    return slug === currentSlug ? hash || "#" : `${slug}.html${hash}`;
  }
  match = href.match(/^\/rust\/docs\/0\.x\/images\/(.+)$/);
  if (match) return `assets/images/${match[1]}`;
  return href;
}

function isExternal(href) {
  return /^https?:\/\//i.test(href) && !/^https?:\/\/(www\.)?laravel\.com\/rust\/docs/i.test(href);
}

function renderMarkdown(md, slug) {
  md = stripLeadingToc(md);
  let html = marked.parse(md);

  // 锚点段落 -> 标题 id
  html = html.replace(
    /<p><a name="([^"]+)"><\/a><\/p>\s*<h([1-6])>/g,
    (_m, id, level) => `<h${level} id="${escapeAttr(id)}">`
  );
  html = html.replace(
    /<a name="([^"]+)"><\/a>\s*<h([1-6])>/g,
    (_m, id, level) => `<h${level} id="${escapeAttr(id)}">`
  );

  // 为没有 id 的标题生成 id，并给 h2/h3 加锚点链接
  let auto = 0;
  html = html.replace(/<h([1-6])([^>]*)>([\s\S]*?)<\/h\1>/g, (full, level, attrs, inner) => {
    let idMatch = attrs.match(/id="([^"]+)"/);
    let id = idMatch ? idMatch[1] : "";
    if (!id) {
      auto += 1;
      id = `section-${auto}`;
      attrs += ` id="${id}"`;
    }
    const anchor =
      Number(level) > 1
        ? `<a class="heading-anchor" href="#${escapeAttr(id)}" aria-label="本节链接">#</a>`
        : "";
    return `<h${level}${attrs}>${inner}${anchor}</h${level}>`;
  });

  // 正文中的零散锚点（非标题前）转为可跳转的 span
  html = html.replace(/<a name="([^"]+)"><\/a>/g, '<span id="$1" class="anchor-target"></span>');

  // 提示框标题中文化
  html = html.replace(
    /(<p class="markdown-alert-title">[\s\S]*?)(Note|Warning|Tip|Important|Caution)(<\/p>)/g,
    (_m, before, label, after) => before + (alertLabels[label] || label) + after
  );

  // 表格包裹
  html = html.replace(/<table>/g, '<div class="table-wrap"><table>').replace(/<\/table>/g, "</table></div>");

  // 链接重写与外部链接
  html = html.replace(/<a\s+([^>]*?)href="([^"]*)"([^>]*)>/g, (full, pre, href, post) => {
    const rewritten = rewriteHref(href, slug);
    let extra = "";
    if (isExternal(rewritten)) {
      extra = ' target="_blank" rel="noopener noreferrer"';
    }
    return `<a ${pre}href="${escapeAttr(rewritten)}"${post}${extra}>`;
  });

  // 图片路径
  html = html.replace(/(<img\s+[^>]*?)src="([^"]*)"/g, (_m, pre, src) => {
    let out = src;
    const imgMatch = src.match(/^\/rust\/docs\/0\.x\/images\/(.+)$/);
    if (imgMatch) out = `assets/images/${imgMatch[1]}`;
    return `${pre}src="${escapeAttr(out)}"`;
  });

  // 顶部目录由构建器统一生成，隐藏原文自带的目录列表
  // （marked 会把标题后的目录渲染为 h1 的相邻 ul）

  // 提取目录
  const toc = [];
  const tocRe = /<h([23])\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/h\1>/g;
  let m;
  while ((m = tocRe.exec(html))) {
    const text = stripTags(m[3].replace(/<a class="heading-anchor"[\s\S]*?<\/a>/g, ""));
    toc.push({ level: Number(m[1]), id: m[2], text });
  }

  return { html, toc };
}

function titleOf(md) {
  const m = md.match(/^#\s+(.+)$/m);
  return m ? m[1].trim() : "";
}

function descriptionOf(html) {
  const withoutHeading = html.replace(/<h1[\s\S]*?<\/h1>/, "");
  let text = "";
  for (const match of withoutHeading.matchAll(/<p>([\s\S]*?)<\/p>/g)) {
    const candidate = stripTags(match[1]);
    if (candidate.length > 20) {
      text = candidate;
      break;
    }
  }
  if (!text) text = stripTags(withoutHeading);
  if (text.length > 150) text = text.slice(0, 150) + "…";
  return text;
}

function pageIcon() {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5V6a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2Z"/><path d="M8 8h8M8 12h6"/></svg>`;
}

function renderNav(activeSlug) {
  return nav
    .map(
      (group) => `<div class="nav-group">
  <div class="nav-group-title">${sectionZh[group.section] || group.section}</div>
  <ul class="nav-list">
    ${group.items
      .map((item) => {
        const active = item.slug === activeSlug;
        return `<li><a class="nav-link${active ? " active" : ""}" href="${
          item.slug
        }.html"${active ? ' aria-current="page"' : ""}>${titleZh[item.slug] || item.title}</a></li>`;
      })
      .join("\n    ")}
  </ul>
</div>`
    )
    .join("\n");
}

function renderToc(toc) {
  if (!toc.length) return "";
  const items = toc
    .map(
      (item) =>
        `<li class="toc-level-${item.level}"><a href="#${escapeAttr(item.id)}">${escapeHtml(
          item.text
        )}</a></li>`
    )
    .join("\n      ");
  return `<aside class="toc" aria-label="本页目录">
  <div class="toc-inner">
    <div class="toc-title">本页目录</div>
    <ul class="toc-list">
      ${items}
    </ul>
  </div>
</aside>`;
}

function mobileToc(toc) {
  const items = toc.filter((item) => item.level === 2);
  if (items.length < 2) return "";
  return `<div class="page-toc"><ul class="page-toc-list">${items
    .map(
      (item) =>
        `<li><a href="#${escapeAttr(item.id)}">${escapeHtml(item.text)}</a></li>`
    )
    .join("")}</ul></div>`;
}

function topbar(searchPlaceholder) {
  return `<header class="topbar">
  <button class="icon-btn menu-btn" type="button" aria-label="打开导航" aria-expanded="false" data-menu-btn>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
  </button>
  <a class="brand" href="index.html" aria-label="Laravel Rust 中文文档首页">
    <span class="brand-mark">L</span>
    <span class="brand-text">Laravel <strong>Rust</strong></span>
    <span class="brand-badge">中文</span>
  </a>
  <div class="topbar-spacer"></div>
  <button class="search-trigger" type="button" data-search-open>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
    <span>${searchPlaceholder || "搜索文档"}</span>
    <kbd>Ctrl K</kbd>
  </button>
  <a class="topbar-link" href="https://laravel.com/rust/docs/installation" target="_blank" rel="noopener noreferrer">英文原文</a>
  <button class="icon-btn theme-btn" type="button" aria-label="切换深色模式" data-theme-toggle>
    <svg class="icon-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
    <svg class="icon-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z"/></svg>
  </button>
</header>`;
}

function searchModal() {
  return `<div class="search-overlay" data-search-overlay hidden>
  <div class="search-dialog" role="dialog" aria-modal="true" aria-label="搜索文档">
    <div class="search-field">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input type="search" placeholder="搜索页面、章节或代码…" autocomplete="off" spellcheck="false" data-search-input>
      <button type="button" class="search-close" data-search-close>Esc</button>
    </div>
    <div class="search-results" data-search-results></div>
    <div class="search-hint">↑↓ 选择 · Enter 打开 · Esc 关闭</div>
  </div>
</div>`;
}

function pager(slug) {
  const index = order.indexOf(slug);
  const prev = index > 0 ? pageBySlug.get(order[index - 1]) : null;
  const next = index < order.length - 1 ? pageBySlug.get(order[index + 1]) : null;
  const link = (page, dir) =>
    page
      ? `<a class="pager-card ${dir}" href="${page.slug}.html"><span class="pager-label">${
          dir === "prev" ? "上一页" : "下一页"
        }</span><span class="pager-title">${page.title}</span></a>`
      : `<span class="pager-card ${dir} disabled"></span>`;
  return `<nav class="pager" aria-label="翻页">${link(prev, "prev")}${link(next, "next")}</nav>`;
}

function footer(slug) {
  const en = slug ? `https://laravel.com/rust/docs/${slug}` : "https://laravel.com/rust/docs/installation";
  return `<footer class="doc-footer">
  <p>本页内容译自 Laravel 官方英文文档，如有出入请以 <a href="${en}" target="_blank" rel="noopener noreferrer">英文原文</a> 为准。</p>
  <p>Laravel Rust 0.x · 非官方中文翻译 · <a href="about.html">翻译说明</a></p>
</footer>`;
}

function pageShell({ title, description, body, toc, slug, home }) {
  const fullTitle = home ? title : `${title} | Laravel Rust 中文文档`;
  return `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(fullTitle)}</title>
  <meta name="description" content="${escapeAttr(description)}">
  <meta property="og:title" content="${escapeAttr(fullTitle)}">
  <meta property="og:description" content="${escapeAttr(description)}">
  <meta property="og:type" content="website">
  <meta property="og:locale" content="zh_CN">
  <meta name="theme-color" content="#ff2d20">
  <link rel="icon" href="assets/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="assets/style.css?v=${assetVersion}">
  <script>
    (function () {
      try {
        var saved = localStorage.getItem("laravel-rust-theme");
        var dark = saved ? saved === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
        document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
      } catch (e) {}
    })();
  </script>
</head>
<body${home ? ' class="home-page"' : ""}>
  <a class="skip-link" href="#main-content">跳到正文</a>
  <div class="reading-progress" data-progress></div>
  ${topbar(home ? "搜索文档" : "搜索文档")}
  <div class="layout">
    <div class="sidebar-backdrop" data-sidebar-close></div>
    ${home ? "" : `<aside class="sidebar" data-sidebar><nav class="sidebar-nav" aria-label="文档导航">${renderNav(slug)}</nav></aside>`}
    <main class="main" id="main-content">
      ${body}
      ${home ? "" : footer(slug)}
    </main>
    ${home ? "" : renderToc(toc)}
  </div>
  ${searchModal()}
  <button class="back-to-top" type="button" data-back-to-top aria-label="返回顶部">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 14 6-6 6 6"/></svg>
  </button>
  <script src="assets/app.js?v=${assetVersion}"></script>
</body>
</html>`;
}

function buildAbout() {
  const body = `<div class="content"><article class="markdown">
<h1>翻译说明</h1>
<p>本站是 <a href="https://laravel.com/rust/docs/installation" target="_blank" rel="noopener noreferrer">Laravel for Rust 官方文档</a> 的非官方简体中文翻译，覆盖 0.x（Beta）版本的全部 ${pages.length} 篇文档。目的是让中文开发者更快了解 Laravel Rust 的路由、模型、队列、认证、测试等能力。</p>
<h2>文档范围</h2>
<p>站点按官方侧边栏分为 ${nav.length} 个章节，共 ${pages.length} 篇。每篇译文与英文原文的 slug 一一对应，站内链接和跨页锚点均已保留。</p>
<h2>翻译约定</h2>
<ul>
<li>正文、标题、列表、表格与提示框翻译为简体中文；代码围栏、命令、配置项、标识符、路径和 URL 保持原样。</li>
<li>Laravel、Rust、Axum、Tokio、Inertia、React、TypeScript、Tailwind、Vite、PostgreSQL、MySQL、SQLite、Redis 等专有名词保留英文。</li>
<li>原文标题前的 <code>&lt;a name="..."&gt;&lt;/a&gt;</code> 锚点原样保留，翻译不会破坏站内跳转。</li>
<li>译文由当前模型生成，术语统一但可能存在措辞偏差；关键配置和 API 行为请核对英文原文。</li>
</ul>
<h2>站点功能</h2>
<ul>
<li>左侧按官方章节分组导航，右侧为当前页面的 h2/h3 目录。</li>
<li>按 <kbd>Ctrl K</kbd>（macOS 为 <kbd>⌘ K</kbd>）打开全文搜索，支持方向键和回车。</li>
<li>深色模式默认跟随系统，可在右上角切换；代码块支持一键复制。</li>
<li>纯静态站点，无后端依赖；搜索索引在构建时生成，通过 <code>fetch</code> 加载。</li>
</ul>
<h2>免责声明</h2>
<p>Laravel 英文文档内容与相关商标归 Laravel 及其权利人所有。本项目仅提供非官方中文翻译，用于学习和查阅。Laravel Rust 仍处于 Beta 阶段，1.0 之前的 API 和配置可能发生破坏性变更，请以 <a href="https://laravel.com/rust/docs/installation" target="_blank" rel="noopener noreferrer">官方英文文档</a> 为准。</p>
<p><a href="index.html">← 返回文档首页</a></p>
</article><footer class="doc-footer"><p>Laravel Rust 0.x · 非官方中文翻译 · ${pages.length} 篇文档</p></footer></div>`;
  return pageShell({
    title: "翻译说明",
    description: "Laravel Rust 中文文档的翻译范围、翻译约定、站点功能与免责声明。",
    body,
    toc: [],
    home: true,
  });
}

function buildHome() {  const sectionCards = nav
    .map((group) => {
      const items = group.items
        .map(
          (item) =>
            `<a class="section-link" href="${item.slug}.html">${titleZh[item.slug] || item.title}<span>→</span></a>`
        )
        .join("");
      return `<div class="section-card">
  <div class="section-card-head"><h3>${sectionZh[group.section] || group.section}</h3><span class="section-count">${
        group.items.length
      } 篇</span></div>
  <div class="section-links">${items}</div>
</div>`;
    })
    .join("\n");

  const body = `<section class="hero">
  <div class="hero-inner">
    <div class="hero-eyebrow"><span class="dot"></span>Laravel for Rust · 0.x Beta 中文文档</div>
    <h1>用 Rust 构建<br><span class="accent">全栈 Web 应用</span></h1>
    <p class="hero-lead">Laravel Rust 是 Laravel 官方推出的全栈 Web 框架，基于 Axum 与 Tokio 构建。路由、中间件、会话、数据库、队列、认证与测试工具一应俱全，让你专注业务本身。</p>
    <div class="hero-actions">
      <a class="btn btn-primary" href="installation.html">开始安装<span>→</span></a>
      <a class="btn btn-ghost" href="routing.html">阅读路由文档</a>
    </div>
    <div class="hero-meta">共 ${pages.length} 篇文档 · 全文简体中文 · 支持 Ctrl K 搜索</div>
  </div>
  <div class="hero-art" aria-hidden="true">
    <div class="art-card code-art">
      <div class="art-dots"><span></span><span></span><span></span></div>
      <pre><code><span class="hljs-keyword">use</span> laravel::prelude::*;

<span class="hljs-meta">#[tokio::main]</span>
<span class="hljs-keyword">async fn</span> <span class="hljs-title function_">main</span>() {
    Application::builder()
        .with_routing(routes::web::routes)
        .run()
        .<span class="hljs-keyword">await</span>;
}</code></pre>
    </div>
    <div class="art-card stat-art"><span class="stat-number">${pages.length}</span><span class="stat-label">篇中文文档</span></div>
  </div>
</section>
<section class="features">
  <div class="feature"><div class="feature-icon">⚡</div><h3>完全异步的底座</h3><p>构建在 Axum 与 Tokio 之上，少量线程即可承载数千并发请求。</p></div>
  <div class="feature"><div class="feature-icon">🧩</div><h3>熟悉的全栈能力</h3><p>路由、中间件、会话、验证、队列、邮件、通知与广播开箱即用。</p></div>
  <div class="feature"><div class="feature-icon">🛠️</div><h3>Eloquent 式模型</h3><p>用模型、关联、查询构建器与迁移管理数据，保持 Laravel 的开发体验。</p></div>
  <div class="feature"><div class="feature-icon">🚀</div><h3>为生产而生</h3><p>健康检查、队列工作进程、任务调度与部署指南一应俱全。</p></div>
</section>
<section class="doc-index">
  <div class="doc-index-head"><h2>浏览全部文档</h2><p>按主题浏览 ${pages.length} 篇中文文档，或使用顶部的搜索框快速定位。</p></div>
  <div class="section-grid">${sectionCards}</div>
</section>
<section class="cta">
  <div><h2>从安装开始</h2><p>安装 Rust、Node.js 与 Laravel CLI，几分钟内创建第一个 Laravel Rust 应用。</p></div>
  <a class="btn btn-primary" href="installation.html">查看安装指南<span>→</span></a>
</section>`;

  return pageShell({
    title: "Laravel Rust 中文文档",
    description:
      "Laravel Rust 中文文档：Laravel 官方全栈 Rust 框架的完整中文翻译，涵盖安装、路由、中间件、模型、队列、认证与测试。",
    body,
    toc: [],
    home: true,
  });
}

function main() {
  fs.mkdirSync(SITE, { recursive: true });
  fs.rmSync(ASSETS, { recursive: true, force: true });
  fs.mkdirSync(ASSETS, { recursive: true });
  fs.cpSync(SOURCE_ASSETS, ASSETS, { recursive: true });
  if (!fs.existsSync(ZH_DIR)) fs.mkdirSync(ZH_DIR, { recursive: true });

  try {
    const crypto = require("crypto");
    assetVersion = crypto
      .createHash("md5")
      .update(fs.readFileSync(path.join(ASSETS, "style.css")))
      .update(fs.readFileSync(path.join(ASSETS, "app.js")))
      .digest("hex")
      .slice(0, 8);
  } catch (error) {
    assetVersion = String(Date.now());
  }

  const searchIndex = [];
  let translated = 0;

  for (const page of pages) {
    const enPath = path.join(EN_DIR, `${page.slug}.md`);
    const zhPath = path.join(ZH_DIR, `${page.slug}.md`);
    const hasZh = fs.existsSync(zhPath) && fs.statSync(zhPath).size > 100;
    if (hasZh) translated += 1;
    const md = fs
      .readFileSync(hasZh ? zhPath : enPath, "utf8")
      .replace(/\r\n/g, "\n");
    const { html, toc } = renderMarkdown(md, page.slug);
    const h1 = titleOf(md);
    const title = h1 || page.title;
    const description = descriptionOf(html);
    const notice = hasZh
      ? ""
      : `<div class="untranslated-notice">本页尚未完成中文翻译，当前显示英文原文。</div>`;
    const articleHtml = html.replace(/(<\/h1>)/, (_m, h1) => h1 + mobileToc(toc));
    const article = `<div class="content"><div class="doc-breadcrumb"><a href="index.html">文档</a><span>/</span><span>${
      page.section
    }</span></div>
${notice}
<article class="markdown" data-page="${page.slug}">${articleHtml}</article>
${pager(page.slug)}</div>`;
    const body = article;
    fs.writeFileSync(
      path.join(SITE, `${page.slug}.html`),
      pageShell({
        title,
        description,
        body,
        toc,
        slug: page.slug,
      }),
      "utf8"
    );

    searchIndex.push({
      slug: page.slug,
      title,
      section: page.section,
      headings: toc.map((t) => t.text),
      text: stripTags(html).slice(0, 60000),
    });
  }

  fs.writeFileSync(path.join(SITE, "index.html"), buildHome(), "utf8");
  fs.writeFileSync(path.join(SITE, "about.html"), buildAbout(), "utf8");
  fs.writeFileSync(path.join(SITE, ".nojekyll"), "");
  fs.writeFileSync(
    path.join(ASSETS, "search-index.json"),
    JSON.stringify(searchIndex),
    "utf8"
  );

  console.log(`已生成 ${pages.length} 篇文档，${translated} 篇已翻译 -> ${SITE}`);
  if (translated < pages.length) {
    const missing = pages.filter((p) => !fs.existsSync(path.join(ZH_DIR, `${p.slug}.md`)));
    console.log(`待翻译 ${missing.length} 篇: ${missing.map((p) => p.slug).join(", ")}`);
  }
}

main();
