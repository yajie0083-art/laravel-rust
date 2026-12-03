---
name: laravel-go-docs
description: Use when building, debugging, or reviewing Laravel for Go (Laravel Go 0.x) applications — routing, handlers, middleware, requests, validation, services, models, migrations, queries, queues, workflows, auth, testing. 中文触发：Laravel Go、Laravel for Go、Go 全栈框架、Laravel 的 Go 版本。
---

# Laravel Go 文档助手

Laravel Go（Laravel for Go）是 Laravel 官方基于 Go 标准库 `net/http` 的全栈 Go 框架，当前为 **0.x Beta**。它和 Laravel PHP 的 API 不一样，也不要直接套用 Laravel Rust 的写法。

## 第一原则：先查文档，再写代码

优先使用 `laravel-rust-docs` MCP 服务（工具名是通用的 `laravel_docs_*`）：

1. `laravel_docs_search({ query: "队列 重试", version: "go", limit: 8 })` — 先定位页面和小节。
2. `laravel_docs_outline({ slug: "queues", version: "go" })` — 看大页面的标题结构。
3. `laravel_docs_get_section({ slug: "queues", anchor: "job-options", version: "go" })` — 只读需要的小节。
4. `laravel_docs_get_code_examples({ query: "queue.Dispatch", language: "go", version: "go" })` — 找可运行示例。
5. `laravel_docs_list_pages({ version: "go" })` — 不确定主题时先看全站目录。
6. `laravel_docs_list_versions()` — 查看两个版本和中文翻译进度。

搜索时可以中英文混用：中文用来找概念，英文 API 名（如 `model.Query`、`web.Fail`、`queue.Dispatch`）用来精确定位。需要官方措辞时，用 `lang: "en"` 或 `laravel_docs_get_page({ slug, lang: "en", version: "go" })`。

如果 MCP 不可用：直接读仓库里的 `source/go/zh/<slug>.md`（中文）或 `source/go/en/<slug>.md`（英文原文，权威）。页面 slug 见 `references/index.md`。

引用文档时把页面和锚点一起写出来，例如 `（见 queues#job-options）`。

## 核心心智模型

- 应用基于 Go 标准库 `net/http`；每个请求运行在独立 goroutine 中，一个请求等待数据库或外部服务不会阻塞其他请求。
- 应用本身是 `http.Handler`，请求由 Laravel 包装成 `*web.Request`，其中嵌入了标准 `*http.Request`。
- `bootstrap/app.go` 的 `Options` 函数描述路由、中间件、迁移、命令、服务等；`main.go` 调用 `laravel.Run(bootstrap.Options())`。
- Go 模块名固定是 `app`，所以自己的包以 `app/` 开头导入，例如 `app/models`、`app/handlers/posts`。
- 典型目录：`bootstrap/`（应用装配）、`routes/`、`handlers/`、`models/`、`services/`、`jobs/`、`events/` 与 `listeners/`、`commands/`、`database/migrations/`、`resources/views/`、`tests/feature/`。
- 路由写在 `routes/web.go` 或 `routes/api.go`：`route.Get("/posts/{post}", posts.Show).Name("posts.show")`；API 路由自动带 `/api` 前缀，且默认没有会话和 Cookie。
- 处理器签名固定为 `func(r *web.Request) *web.Response`。路径参数用 `model.FromRoute[models.Post](r, "post")` 取模型，或用 `r.PathValue("post")` 取原始值。
- 处理错误时返回 `web.Fail(err)`；需要指定 HTTP 状态时用 `web.Abort(http.StatusForbidden)`；返回纯文本用 `web.Text("...")`；重定向用 `web.RedirectRoute(...)`。
- `*web.Request` 同时实现了 `context.Context`，数据库查询、队列分发、缓存等都应该把 `r` 或它的 context 传进去；请求结束后相关等待会被取消。
- 表单验证：定义输入结构体并实现 `Rules() validation.Rules`，在 handler 里调用 `r.Validate[NewPost]()`；验证失败时 `web.Fail` 会带着错误返回表单。
- 共享依赖放在 `services/services.go` 的 `Services` 结构体里，用 `services.New` 在启动时构建，用 `services.From(r)` 在 handler 中读取；在 `bootstrap/app.go` 里用 `Services: laravel.BuildServices(services.New)` 注册。
- 模型是普通 Go 结构体，字段对应列，可空列用指针；查询从 `model.Query[models.Post]()` 开始，创建用 `model.Create(r, &post)`，按主键查找用 `model.Find[models.Post](r, id)`。
- 迁移写在 `database/migrations/`，用 `schema.Create(ctx, "posts", func(table *schema.Blueprint) { ... })` 建表，用 `schema.Alter` 改表，然后运行 `laravel migrate`。
- 队列任务是一个带 `Handle(ctx context.Context) error` 方法的结构体，必须登记到 `jobs.All`；分发用 `queue.Dispatch(r, jobs.ProcessPodcast{...})`，同步执行用 `queue.DispatchSync`。
- 测试用 `tests.New(t)` 构建应用并拿到客户端，再调用 `client.Get("/").AssertOK()`、`AssertSee(...)`、`AssertStatus(...)`；测试文件放在 `tests/feature`，用 `go test ./...` 运行。
- 前端默认是 Inertia + React + TypeScript + Tailwind + Vite；handler 用 `inertia.Render("Posts/Index", inertia.Props{...})` 渲染页面。
- `bootstrap/app.go` 的 `Register`、`Configure`、`Middleware`、`Services` 等钩子用来放应用启动代码；Laravel 会在所有扩展包之后应用它们。

## 常见任务 → 先读哪一篇

| 任务 | 先读 |
| --- | --- |
| 安装、创建项目、`laravel dev` | `installation`、`development` |
| 配置、`.env`、启动钩子 | `configuration` |
| 目录结构、请求生命周期、服务 | `structure`、`lifecycle`、`services` |
| 路由、参数、路由组、资源路由 | `routing` |
| 处理器、参数读取、响应 | `handlers`、`requests`、`responses` |
| 中间件、标准 `http.Handler` 中间件 | `middleware` |
| 表单验证、`Rules()`、`r.Validate` | `validation` |
| 会话、Cookie、CSRF | `session`、`cookies`、`csrf` |
| 错误处理、日志、追踪 | `errors`、`logging`、`tracing` |
| Inertia、视图、模板、Head、Vite | `inertia`、`views`、`templates`、`head`、`vite` |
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
| 测试、工厂、时间 | `testing`、`factories`、`time` |

## 容易踩的坑

- **不要套用 Laravel PHP 或 Laravel Rust 的 API**：这里是 Go，路由、模型、验证、队列的写法都不同。
- 应用模块名固定是 `app`；导入自己的包用 `app/...`，不要在模块名里写项目名。
- `*web.Request` 是 context：数据库查询要传 `r`，不要传 `context.Background()`，否则请求取消后查询不会停止。
- 服务在启动时构建一次并被所有请求共享；服务内部的字段必须并发安全，当前用户等请求级数据要通过方法参数传入，不要存到服务字段里。
- 队列任务会被序列化成 JSON：只放可序列化的普通数据或模型；模型字段加 `queue:"model"` 时只存主键，worker 执行前会重新加载。
- 手写任务后一定要加入 `jobs.All`，否则分发时会报错；监听器要加入 `listeners.All`，否则永远不会被调用。
- 路由的 `route.Post` 会预先读取表单 body；接标准库 `http.Handler` 时用 `route.Handle`，否则 handler 读不到 body。
- `resources/views` 通过 `resources/resources.go` 嵌入二进制；生产部署只需要一个二进制文件加前端构建产物。
- 生产环境确认 `APP_ENV=production`、`APP_DEBUG=false`；`APP_KEY` 必须保密。
- 文档是 0.x Beta，API 可能变化；关键行为以 `source/go/en` 为准。

## 回答规范

- 先用 1–2 句话给出结论，再给最小可运行代码。
- 代码中的类型名、方法名、包名保持英文；解释用中文。
- 引用你实际读过的页面和小节，例如 `（见 routing#route-parameters）`。
- 不确定 API 时，明确说“需要查文档”，不要编造方法名。

更多按任务拆解的步骤见 `references/recipes.md`，完整页面清单见 `references/index.md`。
