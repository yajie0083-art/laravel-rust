---
name: laravel-rust-docs
description: Use when building, debugging, or reviewing Laravel for Rust (Laravel Rust 0.x) applications — routing, handlers, middleware, requests, validation, models, migrations, queries, queues, workflows, auth, testing. 中文触发：Laravel Rust、Laravel for Rust、Rust 全栈框架、Laravel 的 Rust 版本。
---

# Laravel Rust 文档助手

Laravel Rust（Laravel for Rust）是 Laravel 官方基于 Axum + Tokio 的全栈 Rust 框架，当前为 **0.x Beta**。它和 Laravel PHP 的 API 不一样，不要凭记忆套 `Route::get`、Eloquent、Blade 之类的 PHP 写法。

## 第一原则：先查文档，再写代码

优先使用 `laravel-rust-docs` MCP 服务：

1. `laravel_docs_search({ query: "队列 重试", limit: 8 })` — 先定位页面和小节。
2. `laravel_docs_outline({ slug: "queues" })` — 看大页面的标题结构。
3. `laravel_docs_get_section({ slug: "queues", anchor: "job-options" })` — 只读需要的小节。
4. `laravel_docs_get_code_examples({ query: "dispatch", language: "rust" })` — 找可运行示例。
5. `laravel_docs_list_pages()` — 不确定主题时先看全站目录。

搜索时可以中英文混用：中文用来找概念，英文 API 名（如 `Valid`、`Queueable`、`run.step`）用来精确定位。需要官方措辞时，用 `lang: "en"` 或 `laravel_docs_get_page({ slug, lang: "en" })`。

如果 MCP 不可用：直接读仓库里的 `source/rust/zh/<slug>.md`（中文）或 `source/rust/en/<slug>.md`（英文原文，权威）。页面 slug 见 `references/index.md`。

引用文档时把页面和锚点一起写出来，例如 `（见 queues#job-options）`。

## 核心心智模型

- 应用基于 Axum + Tokio；`laravel dev` 同时启动 HTTP server、队列工作进程和 Vite。
- 应用库固定叫 `app`，所以导入以 `app::` 开头；项目名在 `Cargo.toml` 的 `[package] name` 中改。
- 典型目录：`src/app.rs`（应用装配）、`src/routes/`、`src/http/handlers/`、`src/models/`、`src/jobs/`、`src/workflows/`、`src/config/`、`migrations/`、`resources/views/`。
- 路由用 `route.get("/posts/{post}", posts::show)`；处理器是 `async fn`，返回 `impl IntoResponse`、`Page` 或 `laravel::Result<T>`。
- 请求输入用提取器：`Params<T>`、`Query<T>`、`Json<T>`、`Valid<T>`、`Authenticated<T>`、`Auth<T>`、`Inject<T>`、`Section<T>`。
- `Valid<T>` 在进入处理器前完成验证和授权；验证类型通常用 `#[derive(Validate)]` 和 `#[validate(...)]` 描述字段，授权用 `#[validate(authorize(...))]`。
- 模型用 `#[derive(Model)]`；创建/更新用 `create!`、`update!` 宏或 `Post::create()`；查询从 `Post::query()` 开始。
- 迁移用 `Schema`/`Blueprint`，由 `laravel migrate` 执行。
- 队列任务用 `#[derive(Queueable)]` + `#[job] impl ... { async fn handle(self) ... }`，分发用 `.dispatch()`。
- 工作流用 `#[workflow(name = "...")] impl ... { async fn handle(self, run: &Run, ...) }`，启动用 `.start()`，步骤用 `run.step("name", future)`。
- 测试用 `#[laravel::test]`；`Application` 提供 `app.get/post/...` 和 `assert_ok`、`assert_see`、`assert_redirect_to` 等断言。

## 常见任务 → 先读哪一篇

| 任务 | 先读 |
| --- | --- |
| 安装、创建项目、`laravel dev` | `installation`、`development` |
| 配置、`.env`、`src/config/` | `configuration` |
| 目录结构、请求生命周期 | `structure`、`lifecycle` |
| 路由、参数、路由组、资源路由 | `routing` |
| 处理器、参数提取、响应 | `handlers`、`requests`、`responses` |
| 中间件 | `middleware` |
| 表单验证、`Valid<T>` | `validation` |
| 会话、Cookie、CSRF | `session`、`cookies`、`csrf` |
| 错误处理、日志、追踪 | `errors`、`logging`、`tracing` |
| Inertia、视图、模板、Head | `inertia`、`views`、`templates`、`head` |
| 数据库、查询构建器、分页 | `database`、`queries`、`pagination` |
| 表结构、迁移、填充 | `schema`、`migrations`、`seeding` |
| 模型、关联、工厂、搜索 | `models`、`model-relationships`、`factories`、`search` |
| 缓存、任务、控制台、调度 | `cache`、`tasks`、`console`、`scheduling` |
| 事件、广播、WebSocket | `events`、`broadcasting`、`websockets` |
| 文件系统、HTTP 客户端、扩展包 | `filesystem`、`http-client`、`packages` |
| 队列、工作流 | `queues`、`workflows` |
| 认证、授权、邮箱验证、密码 | `authentication`、`authorization`、`verification`、`passwords` |
| 加密、哈希、社交登录 | `encryption`、`hashing`、`social-login` |
| 邮件、通知、Slack、短信 | `mail`、`notifications`、`slack`、`sms` |
| 测试、工厂、时间旅行 | `testing`、`factories`、`time` |

## 容易踩的坑

- **不要套用 Laravel PHP API**：这里是 Rust，路由、模型、验证、队列都换了写法。
- 应用 crate 名固定是 `app`；`Cargo.toml` 里改的是项目名，不是导入前缀。
- 数据库默认 PostgreSQL；SQLite/MySQL 需要在 `Cargo.toml` 的 `laravel-rust` 依赖上切换 `database-sqlite` / `database-mysql` feature，并改 `.env`。
- 队列任务会被序列化：不要放数据库连接、文件句柄等不可序列化值；模型字段只序列化主键，执行时重新加载。
- 工作流步骤要放在 `run.step(...)` 里，不要在步骤外做不可重放的副作用；工作流可能长时间挂起并在之后恢复。
- 测试里的 `app.get(...)` 会走完整中间件、路由和错误处理管线；认证用 `acting_as`，会话用 `with_cookies_from`，时间用 `app.travel(...)`。
- 生产环境确认 `APP_ENV=production`、`APP_DEBUG=false`；`APP_KEY` 必须保密。
- 文档是 0.x Beta，API 可能变化；关键行为以 `source/rust/en` 为准。

## 回答规范

- 先用 1–2 句话给出结论，再给最小可运行代码。
- 代码中的类型名、方法名、宏、crate 名保持英文；解释用中文。
- 引用你实际读过的页面和小节，例如 `（见 routing#route-parameters）`。
- 不确定 API 时，明确说“需要查文档”，不要编造方法名。

更多按任务拆解的步骤见 `references/recipes.md`，完整页面清单见 `references/index.md`。

