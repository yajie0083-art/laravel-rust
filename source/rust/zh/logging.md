# 日志

- [简介](#introduction)
- [配置](#configuration)
    - [日志级别](#log-levels)
    - [格式](#formats)
    - [通道](#channels)
    - [通道级别与格式](#channel-levels-and-formats)
- [写入日志消息](#writing-log-messages)
    - [结构化字段](#structured-fields)
- [请求上下文](#request-context)
    - [请求 ID](#request-ids)
    - [命令、任务与调度任务](#command-context)
    - [添加上下文](#adding-context)
- [错误与 panic](#errors-and-panics)
- [框架日志行](#framework-log-lines)
- [把日志发送到其他地方](#sending-logs-elsewhere)
    - [Sentry](#sentry)

<a name="introduction"></a>
## 简介

为了帮助你了解应用内部出了什么问题，Laravel 开箱即用提供了结构化日志。你可以把日志消息写入标准错误、每日日志文件，或者两者都写，格式可以是纯文本或 JSON。Laravel 会自动为每条日志条目打上产生它的请求、命令或任务的标记，因此你可以在繁忙的生产日志中追踪单次操作。

你使用 [`tracing`](https://docs.rs/tracing) crate 的宏来写入日志消息。由于 Laravel 构建在 `tracing` 之上，依赖树中每个使用 `tracing` 的 crate（包括扩展包和 SQLx）都会以相同格式写入相同的通道。

<a name="configuration"></a>
## 配置

新应用的 `.env` 文件会配置 Laravel 把 `info` 及更高级别的消息写入标准错误。除非你启用 `daily` 通道，否则 Laravel 不会写日志文件。

```ini
LOG_CHANNEL=stderr
LOG_LEVEL=info
```

Laravel 在配置日志时会读取以下环境变量：

| 变量 | 作用 | 默认值 |
| --- | --- | --- |
| `LOG_LEVEL` 或 `RUST_LOG` | 要写入的消息[级别](#log-levels) | `info` |
| `LOG_FORMAT` | [格式](#formats)：`text` 或 `json` | `text` |
| `LOG_CHANNEL` | 要写入的[通道](#channels)，例如 `stderr,daily` | `stderr` |
| `LOG_DAILY_LEVEL`、`LOG_STDERR_LEVEL`、`LOG_STDOUT_LEVEL` | [通道自己的级别](#channel-levels-and-formats) | `LOG_LEVEL` |
| `LOG_DAILY_DAYS` | `daily` 通道保留多少天的文件，`0` 表示全部保留 | `14` |

<a name="log-levels"></a>
### 日志级别

日志级别控制 Laravel 记录哪些消息：`trace`、`debug`、`info`、`warn` 或 `error`。Laravel 会写入配置级别及更高级别的消息，因此 `info` 会记录 `info`、`warn` 和 `error` 消息。要完全关闭日志，请把级别设为 `off`。

你也可以使用 `tracing` 的过滤语法为不同模块设置不同级别。例如，下面这个过滤器为你的应用启用 `debug` 日志，同时让 SQLx 保持在 `warn`：

```ini
LOG_LEVEL=info,app=debug,sqlx=warn
```

`RUST_LOG` 接受相同的过滤语法。如果两个变量都设置了，`RUST_LOG` 优先，因此在 shell 中导出的 `RUST_LOG` 会覆盖 `.env` 中的 `LOG_LEVEL`。

<a name="formats"></a>
### 格式

`text` 格式每条消息写一行人类可读的文本，方便你在本地开发时在终端阅读。`json` 格式每行写一个 JSON 对象，适合生产环境，让日志聚合器收集并索引你的字段：

```ini
LOG_FORMAT=json
```

每条 JSON 日志条目都写在单独一行。它以条目的 `time`（UTC 时间）、`level`（`trace`、`debug`、`info`、`warning` 或 `error`）、`message` 和 `target`（记录它的模块）开头。随后是写入该条目的请求、命令、调度任务、tick、任务或工作流，作为独立的对象，例如 `request` 或 `job`，这样日志聚合器就能查询 `request.path`、`job.queue` 或 `workflow.step` 这样的路径。条目自身的字段位于 `fields` 下，你添加的[上下文值](#adding-context)位于 `context` 下。下面的示例为了便于阅读分成了多行：

```json
{
    "time": "2026-11-25T15:02:58.476885Z",
    "level": "info",
    "message": "Order shipped",
    "target": "app::orders",
    "request": {
        "id": "4bf92f…",
        "method": "POST",
        "path": "/orders/42/ship",
        "route": "/orders/{order}/ship"
    },
    "fields": {
        "order.id": 42
    }
}
```

命令、调度任务、tick、任务或工作流会用 `name` 标识自己，例如 `"job": {"name": "podcasts.process", "queue": "podcasts", …}` 或 `"workflow": {"name": "orders.fulfil", "run": "…", "step": "charge", "attempt": 1}`。在 [Laravel Cloud](https://laravel.com/cloud) 上，`laravel-cloud-socket` 通道会把这些相同的行发送到 Cloud 的 Logs 页面，请求对象还会以 `cloud_request_id` 携带 Cloud 的请求 ID。启用 [OpenTelemetry 链路追踪](/rust/docs/tracing)后，JSON 行还会包含 `trace_id` 和 `span_id`。

<a name="channels"></a>
### 通道

通道控制 Laravel 把日志写到哪里：

| 通道 | 目标位置 |
| --- | --- |
| `stderr` | 标准错误，进程管理器和容器从这里收集日志。默认值。 |
| `stdout` | 标准输出。 |
| `daily` | `storage/logs` 中按天轮转的文件，例如 `laravel.2026-10-04.log`。 |

要同时写入多个通道，请在 `LOG_CHANNEL` 中用逗号分隔通道名称。

<a name="channel-levels-and-formats"></a>
### 通道级别与格式

默认情况下，`LOG_LEVEL` 和 `LOG_FORMAT` 适用于所有通道。要给某个通道设置不同的最低级别，请设置 `LOG_DAILY_LEVEL`、`LOG_STDERR_LEVEL` 或 `LOG_STDOUT_LEVEL`。

如果你想在本地保留一份警告和错误的副本，请在 `.env` 文件的 `LOG_CHANNEL` 中添加 `daily`。下面的配置会把 `info` 及更高级别的消息保留在标准错误，但只把警告和错误保存到磁盘：

```ini
LOG_CHANNEL=stderr,daily
LOG_LEVEL=info
LOG_DAILY_LEVEL=warn
```

要给某个通道设置自己的格式，请在 `src/config/logging.rs` [配置文件](/rust/docs/configuration#config-files)中配置通道。例如，下面的配置让 `stderr` 保持文本格式，同时把每日文件写成 JSON：

```rust
// src/config/logging.rs
use laravel::config::logging::{LogChannel, LogFormat, Logging};
use laravel::config::{self, Env};

#[config::section]
fn logging(env: &Env) -> Logging {
    Logging {
        channels: vec![
            LogChannel::stderr(),
            LogChannel::daily().level("warn").format(LogFormat::Json),
        ],
        ..Logging::from_env(env)
    }
}
```

在 `src/config/mod.rs` 中用 `mod logging;` 声明该模块。在代码中配置的通道会取代 `LOG_CHANNEL`，并忽略 `LOG_<CHANNEL>_LEVEL` 变量，因此请像上面那样用 `.level(...)` 指定每个通道的级别。

<a name="writing-log-messages"></a>
## 写入日志消息

你可以在应用的任何地方使用 `tracing` 的宏写入日志消息。每个日志级别都有一个对应的宏：

```rust
tracing::trace!("Checking the post's tags");
tracing::debug!("Looking up the user");
tracing::info!("Post published");
tracing::warn!("The mail provider is slow");
tracing::error!("The welcome email couldn't be sent");
```

每条消息都会自动包含当前请求、命令或任务的[上下文](#request-context)，因此你不需要手动记录请求 ID 或路径。

<a name="structured-fields"></a>
### 结构化字段

当日志消息涉及某条具体记录（例如文章或用户）时，请把它的 ID 作为结构化字段传入，而不是插入到消息字符串中。例如，下面这个处理器会记录用户发布的每篇文章：

```rust
use laravel::model::update;
use laravel::prelude::*;

use crate::models::{Post, User};

pub async fn publish(
    Authenticated(user): Authenticated<User>,
    mut post: Post,
) -> laravel::Result<Redirect> {
    update!(post { published_at: laravel::now() }).await?;

    tracing::info!(post.id = post.id, user.id = user.id, "Post published");

    Ok(Redirect::back())
}
```

在 `text` 格式中，字段出现在消息之后。在 `json` 格式中，每个字段会成为条目 `fields` 对象的一个键，这样你的日志聚合器就能搜索与文章 `42` 相关的所有事件：

```text
INFO request{id=4bf92f… method=POST path=/posts/42/publish route=/posts/{post}/publish}: app::http::handlers::posts: Post published post.id=42 user.id=7
```

结构化字段直接接受数字、字符串和布尔值。要用另一个类型的 `Display` 或 `Debug` 实现来记录它，请在字段前加上 `%`（用于 `Display`）或 `?`（用于 `Debug`）。不加前缀的话，`Timestamp` 这样的类型无法编译：

```rust
tracing::warn!(%user.email, ?user.email_verified_at, "The welcome email bounced");
```

<a name="request-context"></a>
## 请求上下文

由于应用会并发处理许多请求，来自不同请求的日志行会交织在一起。为了帮你追踪单个请求，Laravel 会在一个 `request` span 中运行每个请求，该 span 包含请求的 `id`、`method`、`path` 和 `route`。该请求期间写入的每一行日志都会继承这些字段，无论它来自你的应用还是扩展包：

```text
INFO request{id=4bf92f3577b34da6a3ce929d0e0e4736 method=GET path=/users/1 route=/users/{user}}: app::users: Looking up the user
```

请求结束时，Laravel 还会写一行摘要，记录其[状态码和耗时](#framework-log-lines)。对于[流式响应](/rust/docs/responses#streamed-responses)、下载或[事件流](/rust/docs/responses#event-streams)，Laravel 会在最后一块数据发送之后才写这一行，这样耗时覆盖整个响应。如果客户端在响应完成前断开连接，Laravel 会把状态记录为 `499`。

<a name="request-ids"></a>
### 请求 ID

每个响应都会在 `X-Request-Id` 响应头中包含其请求 ID，因此当用户报告错误时，你可以在日志中搜索这个 ID。如果请求到达时已经带有 `X-Request-Id` 响应头（例如来自负载均衡器），Laravel 会保留它。要在处理器中读取请求 ID，请接收一个 `RequestId` 参数：

```rust
use laravel::http::RequestId;

pub async fn show(id: RequestId) -> String {
    format!("Your request was {id}")
}
```

<a name="command-context"></a>
### 命令、任务与调度任务

在 HTTP 请求之外运行的工作也会获得一个 span。每个控制台命令都在一个 `command` span 中运行，记录命令的名称：

```text
INFO command{command=reports:generate}: app::reports: Generating the monthly report
```

[长时间运行的命令](/rust/docs/console#long-running-commands)（例如 `serve`、`schedule:work` 和 `queue:work`）不会把整个生命周期包在单个 `command` span 中。相反，它们执行的每个请求、[调度任务](/rust/docs/scheduling)或[队列任务](/rust/docs/queues)都在各自的 span 中运行：`scheduled_task` span 记录任务的描述，`job` span 记录任务的 ID、名称、连接、队列和尝试次数。

<a name="adding-context"></a>
### 添加上下文

有时请求期间写入的每条日志条目都应该包含共享信息，例如多租户应用中的当前租户。你用 [`laravel::context::add`](/rust/docs/context#adding-to-the-context) 添加的任何上下文值都会自动附加到该请求中后续的每条日志条目上，包括被报告的错误。在 `text` 格式中，上下文字段出现在消息的字段之后；在 `json` 格式中，它们出现在条目的 `context` 对象下：

```text
INFO request{id=4bf92f… method=POST path=/posts/42/publish route=/posts/{post}/publish}: app::http::handlers::posts: Post published post.id=42 user.id=7 tenant="acme"
```

如果只想存储上下文值而不写入日志，请改用 [`add_hidden`](/rust/docs/context#hidden-values)。

<a name="errors-and-panics"></a>
## 错误与 panic

[错误处理器](/rust/docs/errors)会在 `error` 级别记录每个 `5xx` 服务器故障。条目的消息就是错误自身的消息，其字段记录错误的类型、源代码位置和请求上下文，以及错误的原因链（如果有的话）。当处理器发生 panic 时，日志条目会包含发生 panic 的文件和行号：

```text
ERROR request{id=… method=GET path=/reports}: laravel::errors: No such file or directory (os error 2) type="core::io::error::Error" location=src/http/handlers/reports.rs:42:31
ERROR request{id=… method=GET path=/reports}: laravel::errors: panic at src/http/handlers/reports.rs:42:9: the disk is full type="laravel::errors::panic::Panic" location=src/http/handlers/reports.rs:42:9
```

在 `json` 格式中，错误的类型、位置和原因位于条目的 `error` 对象下，而不是 `fields` 下：

```json
{"time": "2026-11-25T15:02:58.476885Z", "level": "error", "message": "the report couldn't be read", "target": "laravel::errors", "error": {"type": "core::io::error::Error", "location": "src/http/handlers/reports.rs:42:31", "causes": ["No such file or directory (os error 2)"]}, "request": {"id": "4bf92f…", "method": "GET", "path": "/reports", "route": "/reports"}}
```

错误处理器只记录 `5xx` 故障。像 `404` 或验证失败这样的客户端错误属于预期结果，不会产生 `error` 日志条目。如果还想把某个特定的服务器错误排除在日志之外，请[忽略它的类型](/rust/docs/errors#ignoring-errors-by-type)。

<a name="framework-log-lines"></a>
## 框架日志行

Laravel 会在 `laravel::` 目标下记录其内部活动。这些条目大多以 `debug` 级别发出，因此在默认的 `info` 级别下保持安静。要查看它们，请在 `LOG_LEVEL` 中提高某个目标的级别。例如，下面这个过滤器会记录每次数据库查询和缓存操作：

```ini
LOG_LEVEL=info,laravel::cache=debug,sqlx::query=debug
```

| 目标 | 级别 | 记录内容 |
| --- | --- | --- |
| `laravel::request` | 本地为 `info`，其他环境为 `debug` | 每个完成的请求，包括 `status` 和 `duration_ms` |
| `laravel::console` | `debug` | 每个完成的[控制台命令](/rust/docs/console)，包括 `exit_code` 和 `duration_ms` |
| `laravel::queue` | `debug` | 每个处理过的[任务](/rust/docs/queues)，包括 `outcome` 和 `duration_ms` |
| `laravel::workflow` | `warn` | 每次失败且将要重试的[工作流](/rust/docs/workflows)步骤尝试，包括 `run`、`step` 和 `error` |
| `laravel::http::client` | `debug` | 每个完成的[传出请求](/rust/docs/http-client)，包括 `status` 或 `error` 以及 `duration_ms` |
| `laravel::cache` | `debug` | [缓存](/rust/docs/cache#logging)读取、写入或删除的每个键 |
| `laravel::redis` | `debug` | 每条 [Redis](/rust/docs/redis) 命令，不含其参数 |
| `laravel::mail` | `debug` | [邮件发送器](/rust/docs/mail#tracing-and-logging)发送的每封邮件 |
| `laravel::view` | `debug` | 每个渲染的[视图](/rust/docs/views)，包括 `duration_ms` |
| `sqlx::query` | `debug` | 每条[数据库](/rust/docs/database)语句（耗时超过一秒的语句以 `warn` 记录） |

只有在 `APP_ENV` 为 `local` 时，请求日志行才以 `info` 级别记录，这样你在开发时可以在终端里观察请求。在生产环境中，托管平台的访问日志通常已经记录了每个请求，因此 Laravel 以 `debug` 级别记录这些行，避免把每个请求写两次。如果应用前面没有任何组件保留访问日志，你可以重新打开这些日志行：

```ini
LOG_LEVEL=info,laravel::request=debug
```

<a name="sending-logs-elsewhere"></a>
## 把日志发送到其他地方

通道写入标准输出或本地文件，除此之外，你可能还想把错误转发到能提醒团队的外部追踪服务。任何与 `tracing` 集成的服务都可以通过 `tracing` 层接收你的日志，只需在 `src/app.rs` 中用 `with_logging` 注册。自定义层默认会接收所有级别的事件，因此请用 `tracing_subscriber` 的 `with_filter` 附加过滤器。

[服务提供者](/rust/docs/packages#service-providers)也可以在 `register` 方法中通过 `app.logging()` 注册层。要了解更多关于从扩展包注册层的内容，请查看扩展包开发指南中[日志](/rust/docs/packages#logging)一节。如果你想导出分布式追踪而不是日志消息，请查看[链路追踪指南](/rust/docs/tracing)。

<a name="sentry"></a>
### Sentry

要把错误发送到 [Sentry](https://sentry.io)，请在 `Cargo.toml` 中添加 `sentry` crate（启用它的 `tracing` feature）和 `tracing-subscriber`。然后在 `src/app.rs` 的启动钩子中注册 Sentry 的 `tracing` 错误层并初始化 Sentry：

```rust
// src/app.rs
use laravel::prelude::*;
use tracing_subscriber::Layer;
use tracing_subscriber::filter::LevelFilter;

Application::configure()
    .with_logging(|logging, _| {
        logging.layer(
            sentry::integrations::tracing::layer().with_filter(LevelFilter::ERROR),
        );
    })
    .with_services(|app| {
        app.singleton(|_| async { Ok(sentry::init(sentry::ClientOptions::new())) });
    })
    .booted(|app| async move { app.resolve::<sentry::ClientInitGuard>().await.map(drop) })
```

请在启动钩子中初始化 Sentry，而不是在 `main` 中。Laravel 会在启动前把 `.env` 加载到进程环境，因此 `sentry::init` 能读到其中定义的 `SENTRY_DSN`。把 `ClientInitGuard` 存放在容器中，可以确保应用退出时 Sentry 会冲刷所有待发送事件，从而避免短命控制台命令产生的错误被丢弃。

由于错误处理器会在 `error` 级别记录每个服务器故障，故障会和你自己记录的日志一起到达 Sentry。注意，Sentry 的 tracing 层不会自动包含你[添加到请求上下文](#adding-context)的值。要包含这些上下文值（或把故障转发到没有 tracing 层的服务），请注册错误[报告器](/rust/docs/errors#reporting-errors)，并用 `context::all()` 读取它们。
