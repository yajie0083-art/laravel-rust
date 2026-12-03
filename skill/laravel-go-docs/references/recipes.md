# 常用任务配方（Go）

每个配方都按「先搜什么 → 读哪篇 → 落地步骤」组织。不要跳过文档直接猜 API。

## 1. 新增一条路由和一个处理器

- 搜索：`laravel_docs_search({ query: "routing route parameters", version: "go", limit: 6 })`
- 先读：`routing`（基础路由、参数、路由组、资源路由）、`handlers`（基础处理器、处理器与路由）
- 步骤：
  1. 在 `routes/web.go`（或现有路由文件）里注册 `route.Get("/posts/{post}", posts.Show).Name("posts.show")`。
  2. 在 `handlers/posts/` 新建处理器，签名保持 `func(r *web.Request) *web.Response`。
  3. 读取路径参数时优先用 `model.FromRoute[models.Post](r, "post")`；读取查询字符串或表单用文档中的 request 方法。
  4. 需要认证时给路由加 `.Middleware(auth.Authenticate{})`。
  5. 用 `laravel route:list` 确认路由已注册。

## 2. 验证并授权一个表单

- 搜索：`laravel_docs_search({ query: "validation Rules Validate 表单", version: "go", limit: 8 })`
- 先读：`validation`（快速上手、规则、错误响应）、`authorization`（策略与授权检查）
- 步骤：
  1. 定义输入结构体，实现 `Rules() validation.Rules`，用 `validation.For(f, rule.Field(&f.Title, rule.Required, rule.Max(255)))` 描述字段。
  2. 在 handler 中调用 `form, err := r.Validate[StorePost]()`；失败时直接 `return web.Fail(err)`，Laravel 会带着错误返回表单。
  3. 需要「当前用户能否操作这条记录」时，按 `authorization` 文档在策略或 handler 中检查。
  4. 用测试客户端提交非法/合法表单，断言状态码、错误和重定向。

## 3. 新建模型和迁移

- 搜索：`laravel_docs_search({ query: "model schema migration Blueprint", version: "go", limit: 8 })`
- 先读：`models`（声明模型、查询、创建/更新）、`migrations`、`schema`
- 步骤：
  1. 在 `models/post.go` 定义结构体，字段对应列；可空列用指针；关联字段加 `model:"belongs_to"` 等标签。
  2. 在 `database/migrations/` 用 `schema.Create(ctx, "posts", func(table *schema.Blueprint) { ... })` 建表，用 `table.ID()`、`table.String(...)`、`table.Timestamps()` 等。
  3. 运行 `laravel migrate`。
  4. 读取用 `model.Query[models.Post]()`，创建用 `model.Create(r, &post)`，按主键查找用 `model.Find[models.Post](r, id)`。

## 4. 分发一个队列任务

- 搜索：`laravel_docs_search({ query: "queue job dispatch 队列", version: "go", limit: 8 })`
- 先读：`queues`（创建任务、分发、重试与超时、任务中的模型）
- 步骤：
  1. 定义任务结构体，提供 `Handle(ctx context.Context) error` 方法。
  2. 把任务值加入 `jobs.All`；用 `laravel make:job` 生成的任务会自动登记。
  3. 在 handler 里调用 `queue.Dispatch(r, jobs.ProcessPodcast{PodcastID: id})`；需要同步执行时用 `queue.DispatchSync`。
  4. 本地用 `laravel dev` 同时启动应用和队列工作进程，或按文档单独运行 `laravel queue:work`。
  5. 任务字段只放可序列化数据；模型字段加 `queue:"model"` 时只保存主键。

## 5. 写一个功能测试

- 搜索：`laravel_docs_search({ query: "testing AssertOK tests.New 测试", version: "go", limit: 8 })`
- 先读：`testing`（测试客户端、认证、Cookie/会话、JSON 断言、数据库刷新）、`factories`
- 步骤：
  1. 在 `tests/feature/` 新建 `_test.go` 文件，函数名以 `Test` 开头，包名 `feature_test`。
  2. 用 `client := tests.New(t)` 构建应用和测试客户端。
  3. 用 `client.Get("/posts").AssertOK().AssertSee("Posts")`、`AssertStatus(...)` 做断言。
  4. 需要覆盖环境变量时传 `laraveltest.Env(map[string]string{...})`；数据库由 `RefreshDatabase` 为每个测试准备。
  5. 运行 `go test ./...`。

## 6. 添加一个共享服务客户端

- 搜索：`laravel_docs_search({ query: "services BuildServices From 服务", version: "go", limit: 8 })`
- 先读：`services`（构建服务、依赖其他服务、接口与具体类型、并发安全）
- 步骤：
  1. 为外部服务单独建包，例如 `billing`，提供 `NewClient(...)`。
  2. 在 `services/services.go` 的 `Services` 结构体里加字段，并在 `services.New` 中构建。
  3. 用 `services.From(r).Billing` 在 handler 中读取。
  4. 在 `bootstrap/app.go` 里注册 `Services: laravel.BuildServices(services.New)`。
  5. 服务会被多个 goroutine 共享，字段必须并发安全；当前用户等请求级数据通过方法参数传入。

## 快速判断该读哪篇

- 不确定主题：先 `laravel_docs_list_pages({ version: "go" })`。
- 页面太大：先 `laravel_docs_outline({ slug, version: "go" })`，再 `laravel_docs_get_section({ slug, anchor, version: "go" })`。
- 只想要代码：`laravel_docs_get_code_examples({ query, language: "go", version: "go" })`。
- 中文看不懂某句：用 `lang: "en"` 读英文原文对照。
