# Laravel 中文文档翻译规范

本项目的任务是把 `source/<version>/en/*.md`（Laravel 官方英文文档原文）逐篇翻译为简体中文，写入 `source/<version>/zh/<slug>.md`，再由构建脚本生成静态文档站。

当前支持的版本：

| 版本 | 目录 | 官方文档 |
| --- | --- | --- |
| Rust | `source/rust/` | <https://laravel.com/rust/docs/installation> |
| Go | `source/go/` | <https://laravel.com/go/docs/installation> |

## 总体要求

1. **完整翻译，不删减。** 每一篇都必须逐段翻译，禁止摘要、合并、省略。小节数量、顺序、标题层级必须与原文一致。
2. **术语统一。** 使用下方术语表；同一术语全篇保持一致。
3. **中文表达自然。** 采用技术文档语气，句子通顺，避免逐词硬译。英文的长句可以拆分。正文人称统一用「你」，不用「您」。
4. **保留 Markdown 结构。** 标题层级、列表、表格、引用、代码围栏、链接、加粗/斜体等格式保持原样。
5. **保留锚点。** 原文中形如 `<a name="meet-laravel"></a>` 的锚点行原样保留，不要翻译、不要删除。目录里的链接文字翻译，`href`（如 `#meet-laravel`）保持英文原样。
6. **保留代码。** 代码围栏内的代码、标识符、字符串、命令、配置项、路径、类型名、方法名一律不翻译；代码注释可以翻译成中文。行内代码（反引号内容）保持原样。
7. **保留专有名词。** Laravel、Laravel Cloud、Rust、Cargo、Axum、Tokio、Go、Inertia、React、TypeScript、Tailwind、Vite、Vite Plus、PostgreSQL、MySQL、SQLite、Redis、Valkey、Composer、Herd、routing 的 API 名等保持英文。Go 版本中的 `net/http`、`goroutine`、`http.Handler`、`*http.Request`、`go.laravel.com/...` 等同样保持原样。
8. **保留站内链接。** 译文必须与原文使用相同的链接路径：Rust 文档中的 `/rust/docs/xxx`、Go 文档中的 `/go/docs/xxx` 不改，只翻译链接文字。外部链接同样只翻译文字。
9. **提示框语法保留。** `> [!NOTE]`、`> [!WARNING]` 原样保留，只翻译其后的正文。
10. **输出编码 UTF-8。** 文件开头不要加 `# 翻译说明` 之类的额外内容，直接以原文的一级标题开始。

## 版本差异

- Rust 版本使用 `crate`、`struct`、`trait`、`enum`、`Cargo` 等概念；Go 版本使用 `package`、`struct`、interface、goroutine 等概念，翻译时不要混用另一门语言的术语。
- Go 版本没有 `prelude`、`container` 页面，新增了 `services`、`vite` 页面。
- 翻译 Go 文档时，可以参考 `source/rust/zh/` 中同名页面的语气和术语，但**必须以 Go 英文原文为准**，不能照搬 Rust 的内容。

## 术语表

| 英文 | 中文 |
| --- | --- |
| Installation | 安装 |
| Routing | 路由 |
| Handlers | 处理器 |
| Middleware | 中间件 |
| Requests | 请求 |
| Responses | 响应 |
| Validation | 验证 |
| Session | 会话 |
| Cookies | Cookie |
| CSRF Protection | CSRF 防护 |
| Errors / Error Handling | 错误 / 错误处理 |
| Logging | 日志 |
| Tracing | 链路追踪 |
| Lifecycle | 请求生命周期 |
| Services | 服务容器 |
| Request Context | 请求上下文 |
| Views | 视图 |
| Templates | 模板 |
| Head | Head 元数据 |
| Asset Bundling | 资源打包 |
| Broadcasting | 广播 |
| Cache | 缓存 |
| Tasks | 任务 |
| Console | 控制台命令 |
| Events | 事件 |
| Feature Flags | 功能开关 |
| Filesystem / File Storage | 文件系统 / 文件存储 |
| HTTP Client | HTTP 客户端 |
| Packages / Package Development | 扩展包 / 扩展包开发 |
| Processes | 进程 |
| Queues | 队列 |
| Rate Limiting | 速率限制 |
| Scheduling / Task Scheduling | 调度 / 任务调度 |
| WebSockets | WebSocket |
| Workflows | 工作流 |
| Database | 数据库 |
| Query Builder | 查询构建器 |
| Pagination | 分页 |
| Schema | 表结构 |
| Migrations | 数据库迁移 |
| Seeding | 数据填充 |
| Models | 模型 |
| Model Relationships | 模型关联 |
| Factories | 模型工厂 |
| Authentication | 认证 |
| Authorization | 授权 |
| Email Verification | 邮箱验证 |
| Encryption | 加密 |
| Hashing | 哈希 |
| Resetting Passwords | 重置密码 |
| Social Login | 社交登录 |
| Mail | 邮件 |
| Notifications | 通知 |
| SMS | 短信 |
| Testing | 测试 |
| driver | 驱动 |
| connection | 连接 |
| queue worker | 队列工作进程 |
| job | 任务（队列中的 job） |
| dispatch | 分发 |
| payload | 载荷 |
| migration | 迁移 |
| seeder | 填充器 |
| factory | 工厂 |
| guard | 守卫 |
| token | 令牌 |
| cookie | Cookie |
| session | 会话 |
| request | 请求 |
| response | 响应 |
| handler | 处理器 |
| route | 路由 |
| endpoint | 端点 |
| closure | 闭包 |
| function literal | 函数字面量 |
| trait | trait |
| struct | 结构体 |
| enum | 枚举 |
| crate | crate |
| package | 包 |
| goroutine | goroutine |
| feature flag | 功能开关 |
| callout | 提示框 |

## 质量自查

写完每个文件后：

1. 确认文件存在且非空；
2. 确认一级标题只有 1 个，标题层级与原文对应；
3. 确认代码围栏数量（```）与原文一致；
4. 确认锚点数量与原文一致；
5. 确认没有遗留整段英文正文（代码、标识符、链接除外）；
6. 不要修改 `source/<version>/en/`、`tools/`、`site/` 下的任何文件。
