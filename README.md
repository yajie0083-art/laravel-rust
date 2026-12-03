# Laravel Rust & Go 中文文档

[Laravel for Rust](https://laravel.com/rust/docs/installation) 与 [Laravel for Go](https://laravel.com/go/docs/installation) 官方英文文档的简体中文翻译，以及一个可直接部署的双版本静态文档站。

- 文档版本：**Rust 0.x（Beta）** 与 **Go 0.x（Beta）**
- 文档数量：每个版本 **67 篇**，共 **134 篇**，分别分为 11 个章节
- 站点特性：版本切换器、左侧分组导航、右侧本页目录、全文搜索（`Ctrl K`）、深色模式、代码高亮与一键复制、移动端适配
- 翻译方式：使用当前模型逐篇翻译，统一术语；代码、标识符、命令和 URL 保持原样
- 当前状态：Rust **67/67**、Go **67/67** 已完成；结构、链接、代码块与交互检查全部通过

> 这是非官方翻译。Laravel Rust 与 Laravel Go 仍处于 Beta 阶段，英文原文可能随时更新；如遇内容出入，请以官方英文文档为准。

## 站点结构

`site/` 是完整的静态站点，入口是一个版本选择页：

```text
site/
├─ index.html          版本选择首页（Rust / Go）
├─ about.html          翻译说明
├─ rust/
│  ├─ index.html       Rust 文档首页
│  ├─ installation.html
│  └─ ...              67 篇 Rust 文档
├─ go/
│  ├─ index.html       Go 文档首页
│  ├─ installation.html
│  └─ ...              67 篇 Go 文档
└─ assets/             两个版本共用的 CSS、JS、图片和搜索索引
```

阅读任意页面时，可以通过顶部品牌名旁边的版本选择器在 Rust 和 Go 之间切换。如果目标版本存在同名页面，会直接跳到对应页面；否则回到该版本的首页。

旧版 Rust 文档曾直接位于站点根目录，构建器会为这些路径生成重定向（例如 `installation.html` → `rust/installation.html`），已有书签不会失效。

## 快速开始

需要 Node.js 18+。首次使用先安装依赖：

```shell
npm install
```

构建静态站点：

```shell
npm run build
```

启动本地预览（默认 <http://127.0.0.1:8099>）：

```shell
npm run serve
```

`site/` 目录可直接部署到 Nginx、对象存储、GitHub Pages 等任意静态托管环境。由于搜索索引通过 `fetch` 加载，请通过 HTTP 访问，不要直接双击 `file://` 打开 HTML。

## 目录结构

```text
laravel-rust-docs-zh/
├─ .github/workflows/pages.yml  GitHub Pages 自动部署
├─ assets/           站点静态资源（CSS/JS/图标/图片）
├─ source/
│  ├─ versions.json  版本注册表（Rust / Go 的元数据）
│  ├─ rust/
│  │  ├─ en/         官方英文原文（Markdown，67 篇）
│  │  ├─ zh/         简体中文译文（Markdown，同名 slug）
│  │  ├─ nav.json    官方侧边栏结构
│  │  └─ nav.zh.json 中文章节名与页面标题
│  └─ go/
│     ├─ en/         官方英文原文（Markdown，67 篇）
│     ├─ zh/         简体中文译文（Markdown，同名 slug）
│     ├─ nav.json    官方侧边栏结构
│     └─ nav.zh.json 中文章节名与页面标题
├─ tools/
│  ├─ fetch_docs.py  抓取各版本官方 Markdown 原文并生成 nav.json
│  ├─ plan_batches.py 生成翻译分批计划
│  ├─ check_zh.py    校验译文结构（标题、代码围栏、锚点、链接、篇幅）
│  ├─ audit_zh.py    检查正文是否残留整段英文
│  ├─ term_audit.py  检查常见英文术语是否漏译
│  ├─ code_audit.py  对比中英文代码块，避免代码被误翻译
│  ├─ gen_skill_index.js 生成两个 Skill 的页面索引
│  ├─ build.js       Markdown -> 双版本静态站点生成器
│  ├─ check_site.py  校验站内链接、跨页锚点与资源引用
│  ├─ test_app_js.js 用 JSDOM 测试主题、版本切换、导航、搜索交互
│  └─ serve.js       零依赖静态预览服务器
├─ mcp/              MCP 服务（stdio，检索两个版本共 134 篇文档）
├─ skill/
│  ├─ laravel-rust-docs/  Rust 文档 Skill
│  └─ laravel-go-docs/    Go 文档 Skill
├─ site/             构建产物（自动生成，不要手改）
└─ translation/      分批计划 batches-rust.json / batches-go.json
```

## 翻译约定

- 正文、标题、列表、表格和提示框翻译为简体中文；代码围栏、行内代码、命令、配置项、标识符、路径和 URL 保持原样。
- Laravel、Rust、Go、Axum、Tokio、Inertia、React、TypeScript、Tailwind、Vite、PostgreSQL、MySQL、SQLite、Redis 等专有名词保留英文。
- 原文标题前的 `<a name="..."></a>` 锚点原样保留，因此站内跨页锚点（如 `rust/routing.html#route-parameters`）不会因为翻译而失效。
- 尚未翻译的页面会在构建时回退显示英文原文，并在页面顶部标注。
- 翻译 Go 文档时可以参考 Rust 同页的语气和术语，但内容必须以 Go 英文原文为准，不能混用两种语言的 API。

完整规范见 [`TRANSLATION_GUIDE.md`](./TRANSLATION_GUIDE.md)。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run build` | 生成 `site/` 双版本静态站点与两个搜索索引 |
| `npm run serve` | 本地预览，默认端口 8099 |
| `npm run fetch` | 抓取两个版本缺失的英文原文（已存在文件不会覆盖） |
| `npm run fetch -- go` | 只抓取 Go 版本 |
| `npm run check:zh` | 检查两个版本的译文进度与结构一致性 |
| `npm run check:audit` | 检查两个版本的英文残留、术语漏译与代码块改动 |
| `npm run check:site` | 检查站内链接、跨页锚点和资源引用 |
| `npm run check` | 运行前端交互烟雾测试（JSDOM） |
| `npm run mcp` | 启动文档 MCP 服务（stdio） |
| `npm run mcp:test` | 测试 MCP 的版本列表、搜索、小节、代码示例等工具 |
| `npm run skill:index` | 重新生成两个 Skill 的页面索引 |
| `npm run plan:batches -- go 150 65` | 重新生成 Go 的翻译分批计划 |

## 翻译与更新流程

1. 英文原文位于 `source/<version>/en/<slug>.md`，中文译文位于 `source/<version>/zh/<slug>.md`，文件名与 URL slug 一致。
2. 修改或新增译文后运行 `npm run build`，构建器会自动生成版本首页、导航、目录、搜索索引和所有页面。
3. 提交前建议依次运行 `npm run check:zh`、`npm run check:site`、`npm run check`。
4. 如果官方文档有更新，删除对应版本 `source/<version>/en/` 中的文件后运行 `npm run fetch -- <version>` 重新抓取，再同步更新译文和 `nav.zh.json` 中的标题。
5. 新增第三个版本文档时，在 `source/versions.json` 中登记元数据，创建 `source/<id>/` 目录与 `nav.json`、`nav.zh.json`，构建器会自动生成新版本的页面和切换入口。

## 部署到 GitHub Pages

仓库已包含 `.github/workflows/pages.yml`。每次推送到 `main` 分支，GitHub Actions 会安装依赖、执行 `npm run build`，然后把 `site/` 作为 Pages 产物发布。

1. 在 GitHub 新建一个**空仓库**（不要勾选 README、`.gitignore` 或 License），例如 `laravel-rust-docs-zh`。
2. 在项目目录初始化并推送：

   ```shell
   cd E:\project\laravel-rust-docs-zh
   git init -b main
   git add .
   git commit -m "docs: Laravel Rust & Go 中文文档"
   git remote add origin https://github.com/<你的用户名>/<仓库名>.git
   git push -u origin main
   ```

3. 打开仓库的 **Settings → Pages → Build and deployment → Source**，选择 **GitHub Actions**。
4. 等待 Actions 中的 `Deploy docs to GitHub Pages` 工作流完成，然后访问：

   ```text
   https://<你的用户名>.github.io/<仓库名>/
   ```

补充说明：

- 站点全部使用相对路径，部署在 `/<仓库名>/` 这样的子路径下也能正常加载样式、搜索索引和站内链接。
- 公开仓库可免费使用 GitHub Pages；私有仓库使用 Pages 需要 GitHub Pro、Team 或 Enterprise。
- **必须先在 Settings → Pages 手动把 Source 设为 GitHub Actions**。如果工作流在 `configure-pages` 步骤报 `Resource not accessible by integration`，说明 Pages 还没有启用；不要使用 `enablement: true`，`GITHUB_TOKEN` 没有创建 Pages 站点的权限。
- 工作流也支持手动触发：Actions → `Deploy docs to GitHub Pages` → Run workflow。
- 需要自定义域名时，在 Pages 设置中填写域名即可；也可以把域名写入 `site/CNAME`（构建器会保留该文件）。

## 站点实现说明

- `assets/` 保存站点源码级的 CSS、JavaScript、图标和图片；`npm run build` 会把它们复制到 `site/assets/`，再生成两个版本目录、HTML、搜索索引和 `.nojekyll`。
- 构建器会把 Markdown 渲染为 HTML，并用 `highlight.js` 在构建阶段完成代码高亮，页面运行时不需要额外的 CDN。
- 每个版本生成独立的搜索索引 `site/assets/search-index-rust.json` / `search-index-go.json`；浏览器端按标题、章节和正文打分排序，支持方向键选择与回车打开。
- 右侧目录由页面内的 `h2`/`h3` 自动生成，滚动时通过轻量滚动监听高亮当前小节。
- 深色模式默认跟随系统，用户选择会写入 `localStorage`（键名 `laravel-docs-theme`）。
- 所有内部链接在构建时重写为相对路径：`/rust/docs/<slug>` 变成同目录的 `<slug>.html`，`/go/docs/<slug>` 同理；跨版本页面变成 `../rust/...` 或 `../go/...`。
- 旧版 Rust 文档的根路径会生成轻量重定向页（例如 `installation.html` → `rust/installation.html`），并保留 URL hash，避免已有书签失效。
- 版本切换器的逻辑在 `assets/app.js`：点击后展开下拉菜单，支持点击外部和 Esc 关闭；当前版本会标记 `aria-current`。

## 给 AI 使用：MCP 与 Skill

134 篇文档约 3MB，不适合整篇塞进上下文。项目提供两层能力：

- **MCP 服务**（`mcp/`）：零依赖 stdio 服务，提供全文搜索、按页/按节读取、版本列表、目录和代码示例检索。所有工具都接受 `version` 参数（`rust` 或 `go`），默认 `rust`。
- **Skill**（`skill/laravel-rust-docs/` 与 `skill/laravel-go-docs/`）：分别规定 Rust / Go 的文档查询顺序、核心心智模型、任务到页面的映射和常见坑。

两者配合使用：Skill 决定「什么时候查、查哪篇、怎么写」，MCP 负责「把原文检索出来」。

### 配置 MCP

在 Cursor 全局 `C:\Users\Administrator\.cursor\mcp.json` 或项目 `.cursor/mcp.json` 中加入：

```json
{
  "mcpServers": {
    "laravel-rust-docs": {
      "command": "node",
      "args": ["E:\\project\\laravel-rust-docs-zh\\mcp\\server.js"],
      "env": {
        "LARAVEL_DOCS_ROOT": "E:\\project\\laravel-rust-docs-zh"
      }
    }
  }
}
```

重启 Cursor 后可以直接说：“用 laravel-rust-docs 查一下 Go 版本的队列重试怎么做”。

如果调用时提示 **MCP 工具被权限配置拦截**：Cursor 默认逐次审批 MCP 工具；在 `C:\Users\Administrator\.cursor\permissions.json` 中加入：

```json
{
  "mcpAllowlist": [
    "laravel-rust-docs:*"
  ]
}
```

并把 **Settings → Agents → Approvals & Execution** 的 Run Mode 设为 **Auto-review** 或 **Allowlist**。`permissions.json` 会整体替换 IDE 的 MCP 白名单；如果还要自动运行其他 MCP 服务，把它们的 `server:*` 一并列出。

### 安装 Skill

把对应版本的文件夹复制到：

- Cursor：`C:\Users\Administrator\.cursor\skills\laravel-rust-docs` 或 `laravel-go-docs`
- 或项目内：`<项目>\.cursor\skills\laravel-rust-docs`

重启编辑器后，Skill 会根据 `description` 自动触发，也可以显式说“用 laravel-go-docs skill”。

### 验证

```shell
npm run mcp:test
```

会验证 `initialize`、工具列表、版本列表、Rust 中文搜索、按锚点读取、代码示例、目录、整页读取，以及 Go 版本的搜索、目录和代码示例。MCP 是本地只读服务，不访问网络。

详细说明见 [`mcp/README.md`](./mcp/README.md) 和两个 Skill 目录下的 `README.md`。

## 免责声明

- 英文文档内容与商标归 Laravel 及其权利人所有；本项目仅提供非官方中文翻译，用于学习和查阅。
- 译文由当前模型生成，可能存在措辞偏差或遗漏；关键配置与 API 行为请核对英文原文。
- Laravel Rust 与 Laravel Go 处于 Beta 阶段，1.0 之前 API 和配置可能发生破坏性变更。
