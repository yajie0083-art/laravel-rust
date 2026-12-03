/**
 * Laravel 中文文档静态站生成器（Rust / Go 双版本）
 * 用法: node tools/build.js
 */
const fs = require("fs");
const path = require("path");
const { marked } = require("marked");
const markedAlert = require("marked-alert");
const hljs = require("highlight.js");

const ROOT = path.resolve(__dirname, "..");
const SOURCE = path.join(ROOT, "source");
const SITE = path.join(ROOT, "site");
const ASSETS = path.join(SITE, "assets");
const SOURCE_ASSETS = path.join(ROOT, "assets");
let assetVersion = "1";

const versions = JSON.parse(fs.readFileSync(path.join(SOURCE, "versions.json"), "utf8"));

for (const version of versions) {
  const base = path.join(SOURCE, version.id);
  version.nav = JSON.parse(fs.readFileSync(path.join(base, "nav.json"), "utf8"));
  version.navZh = JSON.parse(fs.readFileSync(path.join(base, "nav.zh.json"), "utf8"));
  version.sectionZh = Object.fromEntries(version.navZh.sections.map((s) => [s.en, s.zh]));
  version.titleZh = version.navZh.titles || {};
  version.pages = [];
  for (const group of version.nav) {
    for (const item of group.items) {
      version.pages.push({
        slug: item.slug,
        titleEn: item.title,
        title: version.titleZh[item.slug] || item.title,
        sectionEn: group.section,
        section: version.sectionZh[group.section] || group.section,
      });
    }
  }
  version.pageBySlug = new Map(version.pages.map((page) => [page.slug, page]));
  version.order = version.pages.map((page) => page.slug);
  version.enDir = path.join(base, "en");
  version.zhDir = path.join(base, "zh");
}

const versionById = new Map(versions.map((version) => [version.id, version]));

const versionCopy = {
  rust: {
    eyebrow: "Laravel for Rust · 0.x Beta 中文文档",
    heroTitle: '用 Rust 构建<br><span class="accent">全栈 Web 应用</span>',
    lead: "Laravel Rust 是 Laravel 官方推出的全栈 Web 框架，基于 Axum 与 Tokio 构建。路由、中间件、会话、数据库、队列、认证与测试工具一应俱全，让你专注业务本身。",
    description:
      "Laravel Rust 中文文档：Laravel 官方全栈 Rust 框架的完整中文翻译，涵盖安装、路由、中间件、模型、队列、认证与测试。",
    code: `<span class="hljs-keyword">use</span> laravel::prelude::*;

<span class="hljs-meta">#[tokio::main]</span>
<span class="hljs-keyword">async fn</span> <span class="hljs-title function_">main</span>() {
    Application::builder()
        .with_routing(routes::web::routes)
        .run()
        .<span class="hljs-keyword">await</span>;
}`,
    features: [
      ["⚡", "完全异步的底座", "构建在 Axum 与 Tokio 之上，少量线程即可承载数千并发请求。"],
      ["🧩", "熟悉的全栈能力", "路由、中间件、会话、验证、队列、邮件、通知与广播开箱即用。"],
      ["🛠️", "Eloquent 式模型", "用模型、关联、查询构建器与迁移管理数据，保持 Laravel 的开发体验。"],
      ["🚀", "为生产而生", "健康检查、队列工作进程、任务调度与部署指南一应俱全。"],
    ],
    ctaText: "安装 Rust、Node.js 与 Laravel CLI，几分钟内创建第一个 Laravel Rust 应用。",
    cardPoints: ["基于 Axum 与 Tokio 的异步运行时", "Eloquent 式模型、关联与迁移", "路由、队列、认证、广播与测试"],
  },
  go: {
    eyebrow: "Laravel for Go · 0.x Beta 中文文档",
    heroTitle: '用 Go 构建<br><span class="accent">全栈 Web 应用</span>',
    lead: "Laravel Go 是 Laravel 官方推出的全栈 Web 框架，构建在 Go 标准库 net/http 之上。每个请求运行在独立的 goroutine 中，路由、中间件、会话、数据库、队列、认证与测试工具一应俱全。",
    description:
      "Laravel Go 中文文档：Laravel 官方全栈 Go 框架的完整中文翻译，涵盖安装、路由、中间件、模型、队列、认证与测试。",
    code: `<span class="hljs-keyword">package</span> main

<span class="hljs-keyword">import</span> (
    <span class="hljs-string">"app/bootstrap"</span>
    laravel <span class="hljs-string">"go.laravel.com"</span>
)

<span class="hljs-keyword">func</span> <span class="hljs-title function_">main</span>() {
    laravel.Run(bootstrap.Options())
}`,
    features: [
      ["⚡", "原生并发模型", "每个请求运行在独立 goroutine 中，等待数据库或外部服务时不会阻塞其他请求。"],
      ["🧩", "熟悉的全栈能力", "路由、中间件、会话、验证、队列、邮件、通知与广播开箱即用。"],
      ["🛠️", "服务与模型", "用 services 包管理共享依赖，用模型、关联、查询构建器与迁移管理数据。"],
      ["🚀", "单二进制部署", "编译为单个二进制文件，健康检查、队列工作进程与任务调度一应俱全。"],
    ],
    ctaText: "安装 Go、Node.js 与 Laravel CLI，几分钟内创建第一个 Laravel Go 应用。",
    cardPoints: ["基于标准库 net/http 与 goroutine", "services 包、模型、关联与迁移", "路由、队列、认证、广播与测试"],
  },
};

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

function escapeHtml(value) {
  return String(value)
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

function rewriteImage(src, version) {
  const match = src.match(/^\/(rust|go)\/docs\/(?:[\w.-]+\/)?images\/(.+)$/);
  if (!match) return src;
  return `${version ? "../assets" : "assets"}/images/${match[2]}`;
}

function rewriteHref(href, version, currentSlug) {
  if (!href) return href;
  if (/^(mailto:|tel:|javascript:|data:)/i.test(href)) return href;
  if (href.startsWith("#")) return href;

  let match = href.match(
    /^(?:https?:\/\/laravel\.com)?\/(rust|go)\/docs\/([a-z0-9-]+)(#[^?]*)?$/
  );
  if (match) {
    const targetVersion = versionById.get(match[1]);
    const slug = match[2];
    const hash = match[3] || "";
    if (!targetVersion) return href;
    if (!targetVersion.pageBySlug.has(slug)) {
      return `${targetVersion.docsBase}/${slug}${hash}`;
    }
    if (targetVersion.id === (version && version.id)) {
      return slug === currentSlug ? hash || "#" : `${slug}.html${hash}`;
    }
    return `../${targetVersion.id}/${slug}.html${hash}`;
  }

  match = href.match(/^\/(rust|go)\/docs\/(?:[\w.-]+\/)?images\/(.+)$/);
  if (match) {
    return `${version ? "../assets" : "assets"}/images/${match[2]}`;
  }

  return href;
}

function isExternal(href) {
  return (
    /^https?:\/\//i.test(href) && !/^https?:\/\/(www\.)?laravel\.com\/(rust|go)\/docs/i.test(href)
  );
}

function renderMarkdown(md, version, slug) {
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
    const rewritten = rewriteHref(href, version, slug);
    let extra = "";
    if (isExternal(rewritten)) {
      extra = ' target="_blank" rel="noopener noreferrer"';
    }
    return `<a ${pre}href="${escapeAttr(rewritten)}"${post}${extra}>`;
  });

  // 图片路径
  html = html.replace(/(<img\s+[^>]*?)src="([^"]*)"/g, (_m, pre, src) => {
    return `${pre}src="${escapeAttr(rewriteImage(src, version))}"`;
  });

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
  const withoutHeading = html
    .replace(/<h1[\s\S]*?<\/h1>/, "")
    .replace(/<div class="markdown-alert[\s\S]*?<\/div>/g, "");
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

function versionSwitchHref(currentVersion, targetVersion, slug) {
  if (!currentVersion) return `${targetVersion.id}/index.html`;
  if (slug && targetVersion.pageBySlug.has(slug)) {
    return `../${targetVersion.id}/${slug}.html`;
  }
  return `../${targetVersion.id}/index.html`;
}

function versionSwitcher(version, slug) {
  const checkIcon = `<svg class="version-option-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5L20 7"/></svg>`;
  const chevron = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;

  const options = versions
    .map((item) => {
      const current = version && item.id === version.id;
      let href;
      if (!version) {
        href = `${item.id}/index.html`;
      } else if (current) {
        href = slug ? `${slug}.html` : "index.html";
      } else {
        href = versionSwitchHref(version, item, slug);
      }
      return `<a class="version-option${current ? " current" : ""}" href="${escapeAttr(
        href
      )}" role="menuitem"${current ? ' aria-current="true"' : ""}>
  <span class="version-option-mark">${escapeHtml(item.name.slice(0, 1))}</span>
  <span class="version-option-body"><span class="version-option-name">${escapeHtml(
    item.name
  )}<span class="version-option-tag">${escapeHtml(item.status)}</span></span><span class="version-option-desc">${escapeHtml(
    item.label
  )}</span></span>
  ${checkIcon}
</a>`;
    })
    .join("\n");

  return `<div class="version-switcher" data-version-switcher>
  <button class="version-btn" type="button" data-version-toggle aria-haspopup="menu" aria-expanded="false" aria-label="切换文档版本" title="切换文档版本">
    <span class="version-btn-dot" aria-hidden="true"></span><span>${escapeHtml(
      version ? version.name : "选择版本"
    )}</span>${chevron}
  </button>
  <div class="version-menu" role="menu" data-version-menu hidden>
    <div class="version-menu-title">切换文档版本</div>
    ${options}
    ${version ? '<a class="version-menu-all" href="../index.html">查看全部版本</a>' : ""}
  </div>
</div>`;
}

function renderNav(version, activeSlug) {
  return version.nav
    .map(
      (group) => `<div class="nav-group">
  <div class="nav-group-title">${escapeHtml(version.sectionZh[group.section] || group.section)}</div>
  <ul class="nav-list">
    ${group.items
      .map((item) => {
        const active = item.slug === activeSlug;
        return `<li><a class="nav-link${active ? " active" : ""}" href="${item.slug}.html"${
          active ? ' aria-current="page"' : ""
        }>${escapeHtml(version.titleZh[item.slug] || item.title)}</a></li>`;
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
    .map((item) => `<li><a href="#${escapeAttr(item.id)}">${escapeHtml(item.text)}</a></li>`)
    .join("")}</ul></div>`;
}

function topbar({ version, slug, landing }) {
  const menuButton = landing
    ? ""
    : `<button class="icon-btn menu-btn" type="button" aria-label="打开导航" aria-expanded="false" data-menu-btn>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
  </button>`;
  const searchTrigger = version
    ? `<button class="search-trigger" type="button" data-search-open>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
    <span>搜索 ${escapeHtml(version.name)} 文档</span>
    <kbd>Ctrl K</kbd>
  </button>`
    : "";
  const englishLink = version
    ? `<a class="topbar-link" href="${escapeAttr(
        `${version.docsBase}/${slug || "installation"}`
      )}" target="_blank" rel="noopener noreferrer">英文原文</a>`
    : `<a class="topbar-link" href="about.html">翻译说明</a>`;

  return `<header class="topbar">
  ${menuButton}
  <a class="brand" href="index.html" aria-label="Laravel 中文文档首页">
    <span class="brand-mark">L</span>
    <span class="brand-text">Laravel <strong>Docs</strong></span>
    <span class="brand-badge">中文</span>
  </a>
  ${versionSwitcher(version, slug)}
  <div class="topbar-spacer"></div>
  ${searchTrigger}
  ${englishLink}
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

function pager(version, slug) {
  const index = version.order.indexOf(slug);
  const prev = index > 0 ? version.pageBySlug.get(version.order[index - 1]) : null;
  const next = index < version.order.length - 1 ? version.pageBySlug.get(version.order[index + 1]) : null;
  const link = (page, dir) =>
    page
      ? `<a class="pager-card ${dir}" href="${page.slug}.html"><span class="pager-label">${
          dir === "prev" ? "上一页" : "下一页"
        }</span><span class="pager-title">${escapeHtml(page.title)}</span></a>`
      : `<span class="pager-card ${dir} disabled"></span>`;
  return `<nav class="pager" aria-label="翻页">${link(prev, "prev")}${link(next, "next")}</nav>`;
}

function footer(version, slug) {
  const en = slug ? `${version.docsBase}/${slug}` : `${version.docsBase}/installation`;
  return `<footer class="doc-footer">
  <p>本页内容译自 Laravel 官方英文文档，如有出入请以 <a href="${escapeAttr(
    en
  )}" target="_blank" rel="noopener noreferrer">英文原文</a> 为准。</p>
  <p>${escapeHtml(version.label)} ${escapeHtml(
    version.status
  )} · 非官方中文翻译 · <a href="../about.html">翻译说明</a> · <a href="../index.html">全部版本</a></p>
</footer>`;
}

function pageShell({ title, description, body, toc, version, slug, home, landing }) {
  const assetPrefix = version ? "../assets" : "assets";
  const fullTitle = home || landing ? title : `${title} | ${version ? version.label : "Laravel"} 中文文档`;
  const htmlAttrs = version
    ? ` data-docs-version="${version.id}" data-search-index="${assetPrefix}/search-index-${version.id}.json"`
    : "";
  const bodyClass = landing ? "home-page landing-page" : home ? "home-page" : "";
  return `<!doctype html>
<html lang="zh-CN" data-theme="light"${htmlAttrs}>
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
  <link rel="icon" href="${assetPrefix}/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="${assetPrefix}/style.css?v=${assetVersion}">
  <script>
    (function () {
      try {
        var saved = localStorage.getItem("laravel-docs-theme") || localStorage.getItem("laravel-rust-theme");
        var dark = saved ? saved === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
        document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
      } catch (e) {}
    })();
  </script>
</head>
<body${bodyClass ? ` class="${bodyClass}"` : ""}>
  <a class="skip-link" href="#main-content">跳到正文</a>
  <div class="reading-progress" data-progress></div>
  ${topbar({ version, slug, landing })}
  <div class="layout">
    <div class="sidebar-backdrop" data-sidebar-close></div>
    ${
      home || landing
        ? ""
        : `<aside class="sidebar" data-sidebar><nav class="sidebar-nav" aria-label="文档导航">${renderNav(
            version,
            slug
          )}</nav></aside>`
    }
    <main class="main" id="main-content">
      ${body}
      ${home ? footer(version, null) : ""}
    </main>
    ${home || landing ? "" : renderToc(toc)}
  </div>
  ${version ? searchModal() : ""}
  <button class="back-to-top" type="button" data-back-to-top aria-label="返回顶部">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 14 6-6 6 6"/></svg>
  </button>
  <script src="${assetPrefix}/app.js?v=${assetVersion}"></script>
</body>
</html>`;
}

function sectionCards(version) {
  return version.nav
    .map((group) => {
      const items = group.items
        .map(
          (item) =>
            `<a class="section-link" href="${item.slug}.html">${escapeHtml(
              version.titleZh[item.slug] || item.title
            )}<span>→</span></a>`
        )
        .join("");
      return `<div class="section-card">
  <div class="section-card-head"><h3>${escapeHtml(
    version.sectionZh[group.section] || group.section
  )}</h3><span class="section-count">${group.items.length} 篇</span></div>
  <div class="section-links">${items}</div>
</div>`;
    })
    .join("\n");
}

function buildVersionHome(version) {
  const copy = versionCopy[version.id] || versionCopy.rust;
  const features = copy.features
    .map(
      ([icon, title, text]) =>
        `<div class="feature"><div class="feature-icon">${icon}</div><h3>${escapeHtml(
          title
        )}</h3><p>${escapeHtml(text)}</p></div>`
    )
    .join("\n  ");
  const firstSlug = version.order[0] || "installation";

  const body = `<section class="hero">
  <div class="hero-inner">
    <div class="hero-eyebrow"><span class="dot"></span>${escapeHtml(copy.eyebrow)}</div>
    <h1>${copy.heroTitle}</h1>
    <p class="hero-lead">${escapeHtml(copy.lead)}</p>
    <div class="hero-actions">
      <a class="btn btn-primary" href="${firstSlug}.html">开始安装<span>→</span></a>
      <a class="btn btn-ghost" href="routing.html">阅读路由文档</a>
    </div>
    <div class="hero-meta">共 ${version.pages.length} 篇文档 · 全文简体中文 · 支持 Ctrl K 搜索</div>
  </div>
  <div class="hero-art" aria-hidden="true">
    <div class="art-card code-art">
      <div class="art-dots"><span></span><span></span><span></span></div>
      <pre><code>${copy.code}</code></pre>
    </div>
    <div class="art-card stat-art"><span class="stat-number">${version.pages.length}</span><span class="stat-label">篇中文文档</span></div>
  </div>
</section>
<section class="features">
  ${features}
</section>
<section class="doc-index">
  <div class="doc-index-head"><h2>浏览 ${escapeHtml(version.name)} 全部文档</h2><p>按主题浏览 ${
    version.pages.length
  } 篇中文文档，或使用顶部的搜索框快速定位。</p></div>
  <div class="section-grid">${sectionCards(version)}</div>
</section>
<section class="cta">
  <div><h2>从安装开始</h2><p>${escapeHtml(copy.ctaText)}</p></div>
  <a class="btn btn-primary" href="${firstSlug}.html">查看安装指南<span>→</span></a>
</section>`;

  return pageShell({
    title: `${version.label} 中文文档`,
    description: copy.description,
    body,
    toc: [],
    version,
    home: true,
  });
}

function buildLanding() {
  const cards = versions
    .map((version) => {
      const copy = versionCopy[version.id] || versionCopy.rust;
      const points = copy.cardPoints.map((point) => `<li>${escapeHtml(point)}</li>`).join("");
      return `<a class="version-card" href="${version.id}/index.html">
  <div class="version-card-top">
    <span class="version-card-mark">${escapeHtml(version.name.slice(0, 1))}</span>
    <span class="version-card-badge">${escapeHtml(version.status)}</span>
  </div>
  <h2>${escapeHtml(version.label)}</h2>
  <p>${escapeHtml(copy.lead)}</p>
  <ul>${points}</ul>
  <span class="version-card-meta">${version.pages.length} 篇文档 · ${version.nav.length} 个章节</span>
  <span class="version-card-link">进入 ${escapeHtml(version.name)} 文档 <span>→</span></span>
</a>`;
    })
    .join("\n");

  const totalPages = versions.reduce((sum, version) => sum + version.pages.length, 0);
  const body = `<section class="landing-hero">
  <div class="hero-inner">
    <div class="hero-eyebrow"><span class="dot"></span>Laravel 官方全栈框架 · 简体中文</div>
    <h1>Laravel 中文文档<br><span class="accent">Rust 与 Go 双版本</span></h1>
    <p class="hero-lead">同一套 Laravel 开发体验，两种系统级语言。选择你正在使用的版本，进入完整的中文文档；页面顶部可随时切换。</p>
    <div class="hero-actions">
      <a class="btn btn-primary" href="rust/index.html">浏览 Rust 文档<span>→</span></a>
      <a class="btn btn-ghost" href="go/index.html">浏览 Go 文档</a>
    </div>
    <div class="hero-meta">2 个版本 · ${totalPages} 篇中文文档 · 支持 Ctrl K 搜索</div>
  </div>
  <div class="hero-art landing-art" aria-hidden="true">
    <div class="art-card version-art-card">
      <span class="version-art-mark">R</span>
      <div><strong>Laravel for Rust</strong><span>Axum · Tokio · 异步</span></div>
      <span class="version-art-arrow">→</span>
    </div>
    <div class="art-card version-art-card go-card">
      <span class="version-art-mark">G</span>
      <div><strong>Laravel for Go</strong><span>net/http · goroutine</span></div>
      <span class="version-art-arrow">→</span>
    </div>
  </div>
</section>
<section class="version-grid">
  ${cards}
</section>
<section class="landing-note">
  <h2>两个版本，同一套 Laravel 体验</h2>
  <p>Laravel for Rust 和 Laravel for Go 都是 Laravel 官方推出的全栈 Web 框架。它们共享熟悉的路由、中间件、模型、队列、认证与测试概念，同时分别拥抱 Rust 的异步生态和 Go 的标准库并发模型。本站在两个版本之间保持一致的导航、搜索和翻译术语，方便你对照阅读。</p>
  <p class="landing-note-links"><a href="about.html">了解翻译说明</a><span>·</span><a href="rust/index.html">Rust 文档</a><span>·</span><a href="go/index.html">Go 文档</a></p>
</section>
<footer class="landing-footer">
  <p>Laravel 中文文档 · 非官方翻译 · 内容以官方英文文档为准</p>
  <p><a href="about.html">翻译说明</a><span>·</span><a href="https://laravel.com/rust/docs/installation" target="_blank" rel="noopener noreferrer">Laravel for Rust 官方文档</a><span>·</span><a href="https://laravel.com/go/docs/installation" target="_blank" rel="noopener noreferrer">Laravel for Go 官方文档</a></p>
</footer>`;

  return pageShell({
    title: "Laravel 中文文档 · Rust 与 Go",
    description:
      "Laravel 中文文档站，同时收录 Laravel for Rust 与 Laravel for Go 两个版本的完整中文翻译，支持版本切换、全文搜索与深色模式。",
    body,
    toc: [],
    landing: true,
  });
}

function buildAbout() {
  const totalPages = versions.reduce((sum, version) => sum + version.pages.length, 0);
  const versionRows = versions
    .map(
      (version) =>
        `<li><strong>${escapeHtml(version.label)}</strong>（${escapeHtml(
          version.status
        )}）：${version.pages.length} 篇文档，${version.nav.length} 个章节，<a href="${version.id}/index.html">进入 ${escapeHtml(
          version.name
        )} 文档</a>。</li>`
    )
    .join("\n");
  const body = `<div class="content"><article class="markdown">
<h1>翻译说明</h1>
<p>本站是 Laravel 官方文档的非官方简体中文翻译，同时收录 <a href="https://laravel.com/rust/docs/installation" target="_blank" rel="noopener noreferrer">Laravel for Rust</a> 与 <a href="https://laravel.com/go/docs/installation" target="_blank" rel="noopener noreferrer">Laravel for Go</a> 两个版本，共 ${totalPages} 篇文档。目的是让中文开发者更快了解这两个全栈框架的路由、模型、队列、认证、测试等能力。</p>
<h2>文档版本</h2>
<ul>
${versionRows}
</ul>
<p>两个版本共用同一套站点外壳。阅读任意页面时，可以使用顶部品牌名旁边的版本选择器切换到另一个版本；如果另一个版本存在同名页面，会直接跳到对应页面，否则回到该版本的首页。</p>
<h2>翻译约定</h2>
<ul>
<li>正文、标题、列表、表格与提示框翻译为简体中文；代码围栏、命令、配置项、标识符、路径和 URL 保持原样。</li>
<li>Laravel、Rust、Go、Axum、Tokio、Inertia、React、TypeScript、Tailwind、Vite、PostgreSQL、MySQL、SQLite、Redis 等专有名词保留英文。</li>
<li>原文标题前的 <code>&lt;a name="..."&gt;&lt;/a&gt;</code> 锚点原样保留，翻译不会破坏站内跳转。</li>
<li>译文由当前模型生成，术语统一但可能存在措辞偏差；关键配置和 API 行为请核对英文原文。</li>
</ul>
<h2>站点功能</h2>
<ul>
<li>版本切换器：在 Rust 与 Go 文档之间直接跳转，尽量停留在同名页面。</li>
<li>左侧按官方章节分组导航，右侧为当前页面的 h2/h3 目录。</li>
<li>按 <kbd>Ctrl K</kbd>（macOS 为 <kbd>⌘ K</kbd>）打开当前版本的全文搜索，支持方向键和回车。</li>
<li>深色模式默认跟随系统，可在右上角切换；代码块支持一键复制。</li>
<li>纯静态站点，无后端依赖；搜索索引在构建时生成，通过 <code>fetch</code> 加载。</li>
</ul>
<h2>免责声明</h2>
<p>Laravel 英文文档内容与相关商标归 Laravel 及其权利人所有。本项目仅提供非官方中文翻译，用于学习和查阅。Laravel Rust 与 Laravel Go 仍处于 Beta 阶段，1.0 之前的 API 和配置可能发生破坏性变更，请以官方英文文档为准。</p>
<p><a href="index.html">← 返回文档首页</a></p>
</article><footer class="doc-footer"><p>Laravel 中文文档 · 非官方翻译 · Rust / Go 共 ${totalPages} 篇</p></footer></div>`;
  return pageShell({
    title: "翻译说明",
    description: "Laravel Rust 与 Laravel Go 中文文档的翻译范围、版本切换、翻译约定、站点功能与免责声明。",
    body,
    toc: [],
    landing: true,
  });
}

function redirectPage(target, title) {
  const safeTarget = escapeAttr(target);
  const safeTitle = escapeHtml(title || "页面已移动");
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${safeTitle} | 页面已移动</title>
  <link rel="canonical" href="${safeTarget}">
  <meta name="robots" content="noindex">
  <meta http-equiv="refresh" content="0; url=${safeTarget}">
  <script>location.replace(${JSON.stringify(target)} + location.hash);</script>
</head>
<body>
  <p>此页已移动到 <a href="${safeTarget}">${safeTarget}</a>。</p>
</body>
</html>`;
}

function cleanSite() {
  let cname = null;
  const cnamePath = path.join(SITE, "CNAME");
  if (fs.existsSync(cnamePath)) {
    cname = fs.readFileSync(cnamePath, "utf8");
  }
  fs.rmSync(SITE, { recursive: true, force: true });
  fs.mkdirSync(SITE, { recursive: true });
  if (cname !== null) fs.writeFileSync(cnamePath, cname, "utf8");
}

function main() {
  cleanSite();
  fs.mkdirSync(ASSETS, { recursive: true });
  fs.cpSync(SOURCE_ASSETS, ASSETS, { recursive: true });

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

  for (const version of versions) {
    const outDir = path.join(SITE, version.id);
    fs.mkdirSync(outDir, { recursive: true });
    if (!fs.existsSync(version.zhDir)) fs.mkdirSync(version.zhDir, { recursive: true });

    const searchIndex = [];
    let translated = 0;

    for (const page of version.pages) {
      const enPath = path.join(version.enDir, `${page.slug}.md`);
      const zhPath = path.join(version.zhDir, `${page.slug}.md`);
      const hasZh = fs.existsSync(zhPath) && fs.statSync(zhPath).size > 100;
      if (hasZh) translated += 1;
      const md = fs.readFileSync(hasZh ? zhPath : enPath, "utf8").replace(/\r\n/g, "\n");
      const { html, toc } = renderMarkdown(md, version, page.slug);
      const h1 = titleOf(md);
      const title = h1 || page.title;
      const description = descriptionOf(html);
      const notice = hasZh
        ? ""
        : `<div class="untranslated-notice">本页尚未完成中文翻译，当前显示英文原文。</div>`;
      const articleHtml = html.replace(/(<\/h1>)/, (_m, h1Tag) => h1Tag + mobileToc(toc));
      const article = `<div class="content"><div class="doc-breadcrumb"><a href="index.html">文档</a><span>/</span><span>${escapeHtml(
        page.section
      )}</span></div>
${notice}
<article class="markdown" data-page="${page.slug}">${articleHtml}</article>
${pager(version, page.slug)}</div>`;
      fs.writeFileSync(
        path.join(outDir, `${page.slug}.html`),
        pageShell({
          title,
          description,
          body: article,
          toc,
          version,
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

    fs.writeFileSync(path.join(outDir, "index.html"), buildVersionHome(version), "utf8");
    fs.writeFileSync(
      path.join(ASSETS, `search-index-${version.id}.json`),
      JSON.stringify(searchIndex),
      "utf8"
    );

    console.log(
      `[${version.id}] 已生成 ${version.pages.length} 篇文档，${translated} 篇已翻译 -> ${outDir}`
    );
    if (translated < version.pages.length) {
      const missing = version.pages.filter(
        (page) => !fs.existsSync(path.join(version.zhDir, `${page.slug}.md`))
      );
      console.log(`[${version.id}] 待翻译 ${missing.length} 篇: ${missing.map((p) => p.slug).join(", ")}`);
    }
  }

  fs.writeFileSync(path.join(SITE, "index.html"), buildLanding(), "utf8");
  fs.writeFileSync(path.join(SITE, "about.html"), buildAbout(), "utf8");

  // 旧版 Rust 文档位于站点根目录，保留重定向以兼容已有链接。
  const legacy = versions.find((version) => version.id === "rust");
  if (legacy) {
    for (const page of legacy.pages) {
      fs.writeFileSync(
        path.join(SITE, `${page.slug}.html`),
        redirectPage(`rust/${page.slug}.html`, page.title),
        "utf8"
      );
    }
  }

  fs.writeFileSync(path.join(SITE, ".nojekyll"), "");
  console.log(`已生成站点首页与旧链接重定向 -> ${SITE}`);
}

main();
