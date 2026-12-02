# 并发与任务

- [简介](#introduction)
- [并发运行操作](#concurrent-operations)
    - [限制并发数](#limiting-concurrency)
- [超时与暂停](#time-limits-and-pauses)
- [后台工作](#managed-background-work)
- [派生的任务](#spawned-tasks)
- [阻塞型工作](#blocking-work)
- [Tick 定时回调](#ticks)
    - [选择 Tick 在哪里运行](#choosing-where-ticks-run)
    - [测试 Tick](#testing-ticks)

<a name="introduction"></a>
## 简介

请求经常需要执行几项互不依赖的操作，比如为仪表盘同时统计用户数和订单数。并发执行这些操作，可以让响应的耗时只等于最慢的那个查询，而不是所有查询耗时之和。而另一些工作，比如订单发货后通知 webhook，则完全不需要拖慢 HTTP 响应。

`laravel::task` 模块提供了一些辅助函数，用于并发执行工作和在后台执行工作。请优先使用这些辅助函数而不是 `tokio::spawn`：它们会把应用的上下文和链路追踪 span 传播到派生出的工作中，让 `resolve`、`config`、HTTP 客户端和日志都能正常工作。

<a name="concurrent-operations"></a>
## 并发运行操作

要并发执行多个操作并等待它们全部完成，请使用 `task::try_join!`。它按你传入操作的顺序返回各个结果，遇到第一个错误时立即短路返回。例如，下面这个仪表盘处理器并行统计用户数和订单数：

```rust
use laravel::db;
use laravel::prelude::*;
use laravel::task;
use serde_json::json;

pub async fn show() -> laravel::Result<Json<serde_json::Value>> {
    let (users, orders) = task::try_join!(
        db::table("users").count(),
        db::table("orders").count(),
    )?;

    Ok(Json(json!({ "users": users, "orders": orders })))
}
```

传入 future 时不要加 `.await`，因为宏会替你 await 它们。当操作不返回 `Result` 时，请改用 `task::join!`。

要让多个操作竞速，并在第一个完成时立即继续，请使用 `task::select!`。它会执行胜出的分支，丢弃其余 future 并取消它们。例如，下面这个处理器查询两个汇率提供商，返回最先响应的那个：

```rust
use laravel::http::client;
use laravel::task;

pub async fn rates() -> laravel::Result<String> {
    let response = task::select! {
        response = client::get("https://rates.example.com/latest") => response?,
        response = client::get("https://backup-rates.example.com/latest") => response?,
    };

    Ok(response.text().into_owned())
}
```

这些宏是 Tokio 宏的再导出。由于它们在当前任务内运行，操作可以借用你处理器中的局部变量。它们共享同一个线程，在等待 I/O 时交替执行，这对数据库查询和 HTTP 请求来说很合适。会阻塞线程的代码同样会卡住其他操作，所以请把阻塞型工作交给 [`spawn_blocking`](#blocking-work)。

<a name="limiting-concurrency"></a>
### 限制并发数

有时你有一个待处理的项目列表，比如获取用户账号下每个组织的 GitHub 资料，而上游 API 限制了同一时间允许发送的请求数。请把集合、最大同时运行的操作数和异步闭包传给 `task::map`：

```rust
use laravel::http::client;
use laravel::prelude::*;
use laravel::task;
use serde_json::Value;

pub async fn index() -> laravel::Result<Json<Vec<Value>>> {
    let orgs = ["laravel", "rust-lang", "tokio-rs"];

    let profiles = task::map(orgs, 5, async |org| {
        client::get("https://api.github.com/orgs/{org}")
            .url_parameters([("org", org)])
            .await?
            .json::<Value>()
    })
    .await?;

    Ok(Json(profiles))
}
```

`task::map` 按输入项的顺序返回结果，所以无论哪个请求先完成，`profiles[0]` 始终是 `laravel` 的资料。只要有某次调用返回错误，`task::map` 就会停止启动剩余项目，丢弃其他正在进行的 future 以取消它们，并返回该错误。

<a name="time-limits-and-pauses"></a>
## 超时与暂停

发出的请求会一直等待远程服务的响应，如果上游服务卡住，你的处理器也会被拖住。要强制一个截止时间，请把时长和 future 传给 `task::timeout`。由于操作自身的 `Result` 嵌套在超时的 `Result` 之内，需要用 `??` 解开两层：

```rust
use laravel::http::client;
use laravel::prelude::*;
use laravel::task;

pub async fn rates() -> laravel::Result<String> {
    let response = task::timeout(
        3.seconds(),
        client::get("https://rates.example.com/latest"),
    )
    .await??;

    Ok(response.text().into_owned())
}
```

如果操作没有按时完成，`timeout` 会取消它，并返回 `task::TimedOut` 错误；Laravel 会把它渲染为 `504 Gateway Timeout` 响应。由于外层 `Result` 只在超时时失败，你可以对它做模式匹配以干净地降级，比如返回缓存的汇率：

```rust
use laravel::cache;
use laravel::http::client;
use laravel::prelude::*;
use laravel::task;

pub async fn rates() -> laravel::Result<String> {
    let request = client::get("https://rates.example.com/latest");

    match task::timeout(3.seconds(), request).await {
        Ok(response) => Ok(response?.text().into_owned()),
        Err(_) => Ok(cache::get::<String>("rates").await?.unwrap_or_default()),
    }
}
```

要在不阻塞线程的情况下暂停执行（例如在受速率限制的 API 调用之间），请 await `task::sleep`。任务休眠期间其他请求仍会继续运行：

```rust
use laravel::prelude::*;
use laravel::task;

task::sleep(500.milliseconds()).await;
```

<a name="managed-background-work"></a>
## 后台工作

当用户不需要等待某项操作完成时，可以用 `task::background` 来运行它。任务会立即启动，而你的处理器照常返回响应。例如，下面这个处理器把订单标记为已发货，并在后台通知 webhook：

```rust
use laravel::http::client;
use laravel::prelude::*;
use laravel::task;
use serde_json::json;

pub async fn ship(Params(id): Params<u64>) -> laravel::Result<Redirect> {
    // Mark the order as shipped...

    task::background(async move {
        client::post("https://example.com/webhooks/shipped")
            .json(json!({ "order_id": id }))
            .ensure_successful()
            .await?;

        Ok(())
    })?;

    Ok(Redirect::back())
}
```

传入的 future 返回 `laravel::Result<()>`，Laravel 会像处理处理器一样[上报](/rust/docs/errors#reporting-errors)其中的错误或 panic。请用 `async move` 捕获 ID 这类需要所有权归属的值，并避免在任务内读取请求或会话，因为任务的生命周期可能长于 HTTP 响应。`background` 本身只在应用已经开始关闭时才返回错误，所以请用 `?` 向外传播。

优雅关闭期间，服务器会等待正在进行的后台工作完成，最长等待 `SERVER_SHUTDOWN_TIMEOUT`。控制台命令在退出前同样会等待后台工作，因此你也可以在[命令](/rust/docs/console#background-work)和[定时任务](/rust/docs/scheduling)回调中使用 `task::background`。

> [!WARNING]
> 后台工作不能替代[队列](/rust/docs/queues)。任务失败不会重试，进程意外退出时未完成的工作会丢失。对于必须可靠成功的工作，比如扣款或发送收据，请分发一个队列任务。

<a name="spawned-tasks"></a>
## 派生的任务

有时你想先启动一项操作，在此期间做别的事，然后在同一个处理器里稍后取回它的结果。`task::spawn` 会把 future 作为一个独立任务启动，它可能运行在另一个工作线程上，并返回一个可以 await 的句柄。和 `laravel::task` 中的其他辅助函数一样，它会把当前应用上下文和链路追踪 span 带入新任务：

```rust
use laravel::db;
use laravel::prelude::*;
use laravel::task;
use serde_json::json;

pub async fn show() -> laravel::Result<Json<serde_json::Value>> {
    let orders = task::spawn(async { db::table("orders").count().await });

    let users = db::table("users").count().await?;
    let orders = orders.await??;

    Ok(Json(json!({ "users": users, "orders": orders })))
}
```

派生出的任务必须拥有它使用的所有数据，所以请用 `async move` 捕获值。如果任务发生 panic，await 句柄会失败；否则它返回任务的输出。当输出本身也是 `Result` 时，`??` 会解开两层。派生任务的错误不会被自动上报，请把它们从处理器返回，或直接[上报](/rust/docs/errors#reporting-errors)。

丢弃句柄不会取消任务；任务会在后台继续运行，不过服务器关闭时不会等待它。若某段工作应当被优雅关闭等待，请使用 [`task::background`](#managed-background-work)。

<a name="blocking-work"></a>
## 阻塞型工作

CPU 密集型工作或同步库（比如调整图片尺寸、构建大型导出文件）会阻塞其所在的 OS 线程直到完成，从而拖慢共享该线程的其他请求。请用 `task::spawn_blocking` 把阻塞代码移出去，它会在专用的阻塞线程池上运行闭包，同时保留你的应用上下文和链路追踪 span：

```rust
use laravel::task;

pub async fn export() -> laravel::Result<String> {
    let csv = task::spawn_blocking(move || {
        // Build a large CSV report with a synchronous library...
        String::from("id,total\n1,100\n")
    })
    .await?;

    Ok(csv)
}
```

数据库查询和 HTTP 客户端请求本身就是异步的，不需要 `spawn_blocking`。阻塞闭包一旦开始运行，就无法中途取消；把它的句柄包进 `task::timeout` 只会停止等待输出，闭包本身仍会运行到结束。

<a name="ticks"></a>
## Tick 定时回调

有时应用的每个进程都维护着一些内存中的状态，比如缓冲的浏览量计数，你希望定期把它们写出，而不是每次请求都写数据库。Tick 会在每个服务器进程和每个队列工作进程中，按固定间隔运行一个异步回调。请在 `src/app.rs` 中用 `with_ticks` 注册 Tick：

```rust
use laravel::prelude::*;

use crate::services::ViewCounts;

async fn flush_view_counts(counts: Inject<ViewCounts>) -> laravel::Result<()> {
    counts.flush().await
}

Application::configure()
    .with_ticks(|ticks, _| {
        ticks
            .every(10.seconds(), flush_view_counts)
            .name("flush-view-counts")
            .when(|host| host.is_server())
            .run_on_shutdown();
    })
```

Tick 回调是一个返回 `()` 或 `laravel::Result<()>` 的异步函数或闭包，可以注入 `Inject<T>` [服务](/rust/docs/container)和 `Section<T>` [配置节](/rust/docs/configuration#your-own-config-sections)。每个 Tick 都在自己的应用上下文中运行，其中 `resolve`、`config` 和 `once` 的行为与在请求中一致。Laravel 会上报 Tick 中的任何错误或 panic，并继续安排后续的 Tick。[服务提供者](/rust/docs/packages#service-providers)可以在 `register` 中通过 `app.ticks()` 注册 Tick。

每个间隔都在上一个 Tick 结束后才开始计算，所以 Tick 之间永远不会重叠。你可以用以下方法配置 Tick：

| 方法 | 作用 |
| --- | --- |
| `name("flush-view-counts")` | 为 Tick 命名，供日志输出和[测试](#testing-ticks)使用。 |
| `immediately()` | 进程启动时立刻运行第一次 Tick，而不是先等一个间隔。 |
| `jitter(2.seconds())` | 把每次等待随机化最多给定时长，避免同时启动的进程齐步执行。 |
| `run_on_shutdown()` | 在关闭期间、正在处理的请求或任务完成后，最后再运行一次 Tick，把剩余的缓冲状态写出。 |
| `when(\|host\| host.is_server())` | 只在闭包接受的进程中运行该 Tick。 |

Tick 会在 HTTP 服务器（`serve`）和每个[队列工作进程](/rust/docs/queues#running-the-worker)（`queue:work`）中运行。其他控制台命令、调度器和测试不会自动运行它们。

<a name="choosing-where-ticks-run"></a>
### 选择 Tick 在哪里运行

有些 Tick 只适用于特定类型的进程。例如，如果只有 HTTP 请求会增加缓冲的浏览量计数，那么队列工作进程就没有东西需要写出。请把闭包传给 `when`，在其中检查当前的 `Host`，需要运行该 Tick 时返回 `true`（Laravel 会在每次 Tick 前求值该闭包，因此你也可以检查配置值）：

```rust
use laravel::foundation::Host;
use laravel::prelude::*;

Application::configure()
    .with_ticks(|ticks, _| {
        ticks
            .every(10.seconds(), flush_view_counts)
            .when(|host| host.is_server());

        ticks
            .every(10.seconds(), flush_job_metrics)
            .when(|host| host.is_worker());

        ticks
            .every(10.seconds(), flush_priority_metrics)
            .when(|host| match host {
                Host::Worker { queues, .. } => queues.iter().any(|queue| queue == "high"),
                _ => false,
            });
    })
```

`Host::Server` 表示 HTTP 服务器，`Host::Worker` 表示队列工作进程，并携带它处理的连接名和队列名。要在你自己的[长时间运行的控制台命令](/rust/docs/console#long-running-commands)中运行 Tick，请给 `#[command]` 加上 `with_ticks`（例如 `#[command("feeds:watch", long_running, with_ticks)]`），这会把宿主设为包含命令名的 `Host::Command`。

你也可以在应用的任何地方检查当前进程宿主，比如在任务或服务内部，方法是调用 `foundation::host()`。在一次性控制台命令和测试中，它返回 `None`：

```rust
use laravel::foundation;

if foundation::host().is_some_and(|host| host.is_worker()) {
    // Running in a queue worker...
}
```

> [!NOTE]
> 每个服务器进程和队列工作进程都会独立运行各自匹配的 Tick。对于应当在整个服务集群中只运行一次、或在一天中特定时间运行的工作，请改用[调度器](/rust/docs/scheduling)。

<a name="testing-ticks"></a>
### 测试 Tick

测试不会按计时器运行 Tick。要在测试中执行某个具名 Tick，请调用 `app.tick`（它会直接调用该 Tick，不求值其 `when` 闭包），然后对它的效果做断言：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn flushing_saves_view_counts(app: Application) -> laravel::Result<()> {
    app.tick("flush-view-counts").await?;

    // Assert on what the tick saved...

    Ok(())
}
```
