# 请求上下文

- [简介](#introduction)
- [向上下文添加值](#adding-to-the-context)
    - [隐藏值](#hidden-values)
- [用 once 做记忆化](#memoizing-with-once)
    - [带键的值](#keyed-values)
    - [once 闭包](#once-closures)
- [派生任务](#spawned-tasks)

<a name="introduction"></a>
## 简介

你的应用处理的每个请求和控制台命令都运行在自己的上下文中。上下文是一个 [Tokio task-local](https://docs.rs/tokio/latest/tokio/macro.task_local.html) 值，其中保存着你的应用，以及属于该请求或命令的值。

在应用的深处，函数经常需要某个配置值、某条路由的 URL，或者某个服务。与其把应用一路传递到每个可能需要的函数，你可以在任意函数中调用 `laravel::config`、`laravel::url::route` 和 `laravel::resolve` 这样的辅助函数，它们会从上下文中读取所需内容。

例如，应用中的任何函数都可以在不需要把应用作为参数的情况下构建用户的个人主页 URL：

```rust
use crate::http::handlers::users;
use crate::models::User;

pub fn profile_url(user: &User) -> laravel::Result<String> {
    laravel::url::route(users::show, user.id)
}
```

队列任务、[队列监听器](/rust/docs/events#queued-listeners) 和计划任务也各自运行在自己的上下文中，你的[测试](/rust/docs/testing#unit-and-application-tests)在接收 `Application` 参数时同样如此。

<a name="adding-to-the-context"></a>
## 向上下文添加值

查看日志时，你常常想知道某一行来自哪个租户或哪个用户。上下文可以替你保存这类值。在上下文中写出的每一行日志都会带上它们，于是你可以找出某个租户的请求记录过的所有日志行。[中间件](/rust/docs/middleware)是添加这些值的好地方：

```rust
use laravel::http::{Next, middleware};
use laravel::prelude::*;

#[middleware]
pub async fn identify_tenant(request: Request, next: Next) -> Response {
    // `acme.example.com` 对应 `acme` 这个租户……
    let tenant = request.host().split('.').next().unwrap_or_default().to_owned();

    laravel::context::add("tenant", tenant);

    next.run(request).await
}
```

再次添加同一个键会替换它的值。请求中稍后运行的任何代码都可以用 `get` 读回该值，键没有值时 `get` 返回 `None`：

```rust
use laravel::context;

let tenant: Option<String> = context::get("tenant");
```

你也可以用 `context::has("tenant")` 检查某个键是否存在，用 `context::forget("tenant")` 删除它。

请求结束时，Laravel 会移除你添加到其上下文中的值。[队列任务](/rust/docs/queues)会以分发它的那段代码的值作为起点，因此它的日志行会带上与请求相同的租户。任务失败时，上报的错误会附带这些值以及任务自己添加的值。想看这些值在日志文件里是什么样子（纯文本或 JSON），请参阅日志指南中[添加上下文](/rust/docs/logging#adding-context)一节。

<a name="hidden-values"></a>
### 隐藏值

对于只有你自己的代码需要的值，使用 `add_hidden`，它会让该值不进入日志。用 `get_hidden` 读回，用 `forget_hidden` 删除：

```rust
use laravel::context;

context::add_hidden("plan", "pro");

let plan: Option<String> = context::get_hidden("plan");
```

<a name="memoizing-with-once"></a>
## 用 once 做记忆化

有时请求中的多个部分需要同一个值，比如处理器和某个共享的 Inertia prop 都要展示的计数。与其查询两次，不如给一个异步函数标上 `#[laravel::once]`。它的函数体每个请求只运行一次，后续调用拿到的是第一次结果的克隆。这些函数可以放在任何模块里，比如放在 `src/models/mod.rs` 中你的模型旁边：

```rust
use crate::models::User;

#[laravel::once]
pub async fn user_count() -> laravel::Result<u64> {
    User::query().count().await
}
```

即使多个调用者同时索取，函数体也只运行一次。结果只在当前请求内被记住，下一个请求会重新运行函数体。`once` 会像记住其他结果一样记住错误，因此失败的查询要到下一个请求才会重试。

每个调用者拿到的是结果的克隆，所以值必须实现 `Clone`。如果它没有实现，或者体积很大，比如由数千行数据生成的报表，就用 `Arc` 返回。这样所有调用者共享同一个值，克隆 `Arc` 只是复制一个指针：

```rust
use std::sync::Arc;

use crate::reports::SalesReport;

#[laravel::once]
pub async fn sales_report() -> laravel::Result<Arc<SalesReport>> {
    Ok(Arc::new(SalesReport::build().await?))
}
```

<a name="keyed-values"></a>
### 带键的值

当函数带参数时，`once` 会为每组参数分别记住一个结果。在一个请求中调用两次 `find_user(1)` 只会查询一次数据库，而 `find_user(2)` 会执行自己的查询并记住自己的结果：

```rust
use crate::models::User;

#[laravel::once]
pub async fn find_user(id: i64) -> laravel::Result<Option<User>> {
    User::find(id).await
}
```

参数必须是拥有所有权的值，并实现 `Hash`，比如 `i64` 类型的 ID 或 `String`。例如传 `user.id` 而不是整个 `User`，传 `slug.to_owned()` 而不是 `&str`。

<a name="once-closures"></a>
### once 闭包

如果想在函数中间对某个值做记忆化，可以调用 `laravel::once` 并传入闭包，或者调用 `laravel::once_for` 并传入一个键和接收该键的闭包：

```rust
use crate::models::User;

pub async fn find_user(id: i64) -> laravel::Result<Option<User>> {
    laravel::once_for(id, async |id| User::find(id).await).await
}
```

闭包不能捕获变量，所以把值所依赖的东西作为键传进去。

<a name="spawned-tasks"></a>
## 派生任务

用 `tokio::spawn` 派生的任务启动时没有上下文，因为 task-local 值不会带到新任务中。任务里调用某个辅助函数会 panic，消息中会指出是哪个辅助函数：

```text
`laravel::url::to()` can only be used inside the application: while it handles a request or runs a command, in `Application::scope`, or in a task spawned with `laravel::task::spawn`
```

改用 [`laravel::task::spawn`](/rust/docs/tasks#spawned-tasks)。它会把当前上下文和 tracing span 带入新任务：

```rust
use laravel::task;

let handle = task::spawn(async { laravel::url::to("/users") });

let url = handle.await?;
```

任务共享上下文，所以 `once` 仍然只会为每个值计算一次，任务的日志行也会带上你[添加](#adding-to-the-context)的值。当你准备同时执行更多工作时，[并发与任务指南](/rust/docs/tasks)会介绍如何并行运行多个操作，以及如何让用户无需等待、在后台完成工作。
