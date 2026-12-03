# 常用任务配方

每个配方都按「先搜什么 → 读哪篇 → 落地步骤」组织。不要跳过文档直接猜 API。

## 1. 新增一条路由和一个处理器

- 搜索：`laravel_docs_search({ query: "routing route parameters", limit: 6 })`
- 先读：`routing`（基础路由、参数、路由组）、`handlers`（基础处理器、处理器与路由）
- 步骤：
  1. 在 `src/routes/web.rs`（或项目现有路由模块）里注册 `route.get/post(...)`。
  2. 在 `src/http/handlers/` 新建或复用处理器模块，并在 `mod.rs` 声明。
  3. 处理器返回 `impl IntoResponse`、`Page` 或 `laravel::Result<T>`；需要路径参数时用 `Params<T>`。
  4. 用 `laravel route:list` 确认路由已注册。

## 2. 验证并授权一个表单

- 搜索：`laravel_docs_search({ query: "Valid Validate 表单验证", limit: 8 })`
- 先读：`validation`（快速上手、规则、错误响应）、`authorization`（策略与 `Valid<T>` 授权）
- 步骤：
  1. 定义输入结构体，派生 `Validate`，字段上加 `#[validate(...)]`。
  2. 需要「当前用户能否操作这条记录」时，用 `#[validate(authorize(...))]` 指向策略方法。
  3. 处理器参数写 `Valid(input): Valid<YourInput>`；验证失败会在进入处理器前返回错误响应。
  4. 用测试客户端提交非法/合法表单，断言重定向和错误。

## 3. 新建模型和迁移

- 搜索：`laravel_docs_search({ query: "Model migration Schema Blueprint", limit: 8 })`
- 先读：`models`（定义模型、创建/更新、查询）、`migrations`、`schema`
- 步骤：
  1. 在 `src/models/` 定义结构体，派生 `Model`，按文档声明表名、主键、时间戳和关联。
  2. 在 `migrations/` 用 `Schema`/`Blueprint` 写建表或改表迁移。
  3. 运行 `laravel migrate`。
  4. 用 `create!` / `update!` 或 `Model::create()` 写入，先用 `find_or_fail` 做读取验证。

## 4. 分发一个队列任务

- 搜索：`laravel_docs_search({ query: "Queueable job dispatch 队列", limit: 8 })`
- 先读：`queues`（创建任务、分发、重试与超时、任务中的模型）
- 步骤：
  1. 定义任务结构体，派生 `Queueable`，字段只放可序列化数据或模型。
  2. 用 `#[job] impl YourJob { async fn handle(self) -> laravel::Result<()> { ... } }` 写处理逻辑。
  3. 在处理器里调用 `YourJob { ... }.dispatch().await?`；需要指定连接/队列/延迟时链式调用 `.on_connection`、`.on_queue`、`.delay`。
  4. 本地用 `laravel dev` 启动队列工作进程，或按文档单独启动。

## 5. 启动一个工作流

- 搜索：`laravel_docs_search({ query: "workflow step start 工作流", limit: 8 })`
- 先读：`workflows`（定义、启动运行、步骤、等待与恢复、失败处理）
- 步骤：
  1. 定义输入结构体，用 `#[workflow(name = "...")] impl YourWorkflow` 写 `handle(self, run: &Run, ...)`。
  2. 所有会产生副作用的操作都放进 `run.step("name", future)`；步骤要可重放。
  3. 用 `.start().await?` 启动；需要等待外部事件时按文档用 `run.wait(...)` / `resume`。
  4. 为工作流指定稳定的 `name`，避免重命名后活跃运行失去归属。

## 6. 写一个功能测试

- 搜索：`laravel_docs_search({ query: "testing assert 测试客户端", limit: 8 })`
- 先读：`testing`（测试客户端、认证、Cookie/会话、JSON 断言、数据库断言）、`factories`
- 步骤：
  1. 用 `#[laravel::test] async fn ...(app: Application)` 声明测试。
  2. 用 `app.get("/path").await.assert_ok()` 或 `assert_see`、`assert_redirect_to` 做断言。
  3. 认证用 `acting_as(&user)`；会话用 `with_cookies_from(&response)`；时间用 `app.travel(...)`。
  4. 需要数据库时用模型工厂或 `create!` 准备数据，并在测试结束前按文档刷新/填充。

## 快速判断该读哪篇

- 不确定主题：先 `laravel_docs_list_pages()`。
- 页面太大：先 `laravel_docs_outline({ slug })`，再 `laravel_docs_get_section({ slug, anchor })`。
- 只想要代码：`laravel_docs_get_code_examples({ query, language: "rust" })`。
- 中文看不懂某句：用 `lang: "en"` 读英文原文对照。

