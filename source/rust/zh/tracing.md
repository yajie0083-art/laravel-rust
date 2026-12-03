# 链路追踪

- [简介](#introduction)
- [导出追踪](#exporting-traces)
    - [Sentry](#sentry)
    - [采样](#sampling)
- [追踪的内容](#whats-traced)
- [你自己的 span](#your-own-spans)
- [跨服务的追踪](#traces-across-services)
- [用其他方式导出](#exporting-another-way)

<a name="introduction"></a>
## 简介

当页面或 API 端点变慢时，追踪能准确告诉你时间花在了哪里。每个请求都会生成一条时间线，由每个数据库查询、缓存查找和传出 HTTP 请求的计时 span 组成，让你轻松发现瓶颈。Laravel 使用 [OpenTelemetry](https://opentelemetry.io) 把追踪导出到任何接受 OTLP 的工具，例如 Sentry 或 Grafana。

你不需要手动为应用插桩才能开始。请求、控制台命令、队列任务、数据库查询以及[追踪的内容](#whats-traced)中列出的其他一切都已经会发出 span，因此一旦启用导出器，追踪就会立即开始流动。

<a name="exporting-traces"></a>
## 导出追踪

要导出追踪，请在 `Cargo.toml` 中为 `laravel-rust` 添加 `opentelemetry` feature：

```toml
[dependencies]
laravel-rust = { version = "0.1", features = ["database-postgres", "opentelemetry"] }
```

然后在 `.env` 文件中配置 OpenTelemetry 的标准环境变量。只要配置了端点，Laravel 就会开始导出追踪：

```ini
OTEL_SERVICE_NAME=storefront
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
```

要在本地试用链路追踪，你可以在 Docker 中运行 [Jaeger](https://www.jaegertracing.io)。它在上述端点接收追踪，并在 `http://localhost:16686` 提供 UI：

```shell
docker run --rm -p 4318:4318 -p 16686:16686 jaegertracing/jaeger
```

大多数应用会配置以下环境变量：

| 变量 | 作用 |
| --- | --- |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | 发送追踪的基础 URL。Laravel 会追加 `/v1/traces`。 |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | 发送追踪的完整 URL，用来代替在基础 URL 后追加 `/v1/traces`。 |
| `OTEL_EXPORTER_OTLP_HEADERS`、`OTEL_EXPORTER_OTLP_TRACES_HEADERS` | 要包含的请求头，例如 API 密钥：`x-api-key=secret`。 |
| `OTEL_SERVICE_NAME` | 你的追踪工具用来分组追踪的服务名。默认为 `APP_NAME`。 |
| `OTEL_RESOURCE_ATTRIBUTES` | 附加的服务属性，例如 `deployment.environment.name=production`。 |
| `OTEL_SDK_DISABLED` | 设为 `true` 可在不移除端点配置的情况下禁用导出。 |

Laravel 会在后台批量导出 span，因此传入请求从不需要等待你的追踪工具。如果收集器不可达，应用会继续运行并记录错误。控制台命令退出或服务器关闭之前，Laravel 会冲刷所有缓冲的 span。

<a name="sentry"></a>
### Sentry

[Sentry](https://sentry.io) 通过 OTLP 接受追踪。在项目设置的 **Client Keys (DSN)** 下找到项目的 OTLP 追踪端点和公钥，然后把它们添加到 `.env`：

```ini
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=https://o123456.ingest.us.sentry.io/api/7891011/integration/otlp/v1/traces
OTEL_EXPORTER_OTLP_TRACES_HEADERS="x-sentry-auth=sentry sentry_key=your-public-key"
```

要同时把错误转发到 Sentry，请查看日志指南中 [Sentry](/rust/docs/logging#sentry) 一节。

<a name="sampling"></a>
### 采样

默认情况下，Laravel 会导出每一条追踪。在繁忙的生产应用中，导出 100% 的追踪可能开销很大，因此你可以配置采样器来保留一定比例的追踪：

```ini
OTEL_TRACES_SAMPLER=parentbased_traceidratio
OTEL_TRACES_SAMPLER_ARG=0.1
```

使用这些设置，Laravel 会保留 10% 源自你服务的追踪。当请求延续来自另一个服务的现有追踪时，Laravel 会遵循上游的采样决定，因此追踪绝不会被切成两半。

`OTEL_TRACES_SAMPLER` 接受 `always_on`、`always_off`、`traceidratio`、`parentbased_always_on`（默认值）、`parentbased_always_off` 和 `parentbased_traceidratio`。

<a name="whats-traced"></a>
## 追踪的内容

Laravel 按照 OpenTelemetry 的语义约定为每个 span 命名并附加属性：

| Span | 名称 |
| --- | --- |
| 每个 HTTP 请求，[健康检查路由](/rust/docs/routing#the-health-route)除外 | 方法和路由，例如 `GET /users/{user}`；非标准方法（例如 `PURGE`）用 `HTTP` 代替 |
| 每个[控制台命令](/rust/docs/console)，[长时间运行的命令](/rust/docs/console#long-running-commands)除外 | 命令名称，例如 `reports:generate` |
| [队列任务](/rust/docs/queues)的每次尝试 | 任务名称 |
| 每个[调度任务](/rust/docs/scheduling) | 任务描述 |
| 每个 [tick](/rust/docs/tasks#ticks) | tick 名称 |
| 每个用 `task::background` 启动的[后台任务](/rust/docs/tasks#managed-background-work) | `background` |
| [工作流运行](/rust/docs/workflows#events)的每一步推进 | `workflow` 加上工作流名称，例如 `workflow users.onboard` |
| [工作流步骤](/rust/docs/workflows#steps)的每次尝试 | `step` 加上步骤名称，例如 `step charge card` |
| [传出 HTTP 请求](/rust/docs/http-client)的每次尝试 | HTTP 方法，例如 `GET`；非标准方法用 `HTTP` |
| 每次[数据库](/rust/docs/database)查询 | SQL 操作和表，例如 `SELECT orders`；没有表适用时只用操作 |
| 每个开始、提交或回滚的[数据库事务](/rust/docs/database#transactions) | `BEGIN`、`COMMIT` 或 `ROLLBACK`；嵌套事务为 `SAVEPOINT` 或 `RELEASE` |
| 每次[缓存](/rust/docs/cache)操作 | 操作名称，例如 `cache.get` |
| 每条 [Redis](/rust/docs/redis) 命令或管道 | 命令名称，例如 `GET`，或 `PIPELINE` |
| 每封渲染并发送的[邮件](/rust/docs/mail#tracing-and-logging) | `mail.render` 或 `mail.send` |
| 每条发送的[短信](/rust/docs/sms) | `sms.send` |

当请求返回 `5xx` 状态、命令以错误退出、队列任务尝试、调度任务、tick、后台任务、工作流运行或工作流步骤失败，或者数据库查询、缓存操作、Redis 命令、传出请求、邮件发送、短信发送失败时，Laravel 会把 span 标记为失败。

当你自己的代码让 span 失败时，例如处理器返回 `laravel::Error::msg("the payment gateway timed out")`，span 会显示你错误的消息，这样追踪工具就能告诉你失败原因。当错误来自 Laravel 时，span 会改为显示一段简短摘要，因为错误的消息可能引用用户数据。例如，一条引用了无法转换的值的 PostgreSQL 错误会显示 `database error 22P02`；被拒绝的传出请求会显示 `HTTP 404`，但不含响应体；Resend 的拒绝会显示 `Resend rejected the email with HTTP 422`，但不含 Resend 的消息；Laravel 无法解码或编码为 JSON 的值会显示 `JSON error`，但不引用该值。即使你的代码为 Laravel 的错误添加上下文，摘要仍然优先。每个失败的 span 还会记录 `error.type`，例如 `22P02`、`404` 或 `timeout`，这样你就能在追踪工具中对失败进行分组。你的日志和错误报告仍会收到完整错误。

span 绝不会包含绑定的查询参数、Redis 命令参数、电话号码，或邮箱地址、主题和正文。Laravel 会把查询 SQL 中的每个字面量替换为 `?`，因此 `where email = 'taylor@laravel.com'` 会被导出为 `where email = ?`。传出请求的 URL 会保留查询字符串的参数名，但把参数值替换为 `REDACTED`。

当 HTTP 客户端重试请求时，每次尝试都是独立的 span，每次重试都会记录 `http.request.resend_count`。一个先收到 `503` 然后成功的请求，会显示为一个失败的 span，随后是一个成功的 span。

> [!WARNING]
> Laravel 会导出请求路径（例如 `/reset-password/8f2c...`）、按原样写出的每个缓存键，以及你在 span 内记录的日志消息原文。不要把机密放进路径、缓存键或你自己的日志消息中。

启用 OpenTelemetry 链路追踪后，JSON 日志行还会包含当前 span 的 `trace_id` 和 `span_id`，这样日志工具就能直接链接到追踪。

<a name="your-own-spans"></a>
## 你自己的 span

Laravel 内置的 span 会告诉你哪个查询慢，但不会告诉你这是由你自己代码的哪一部分触发的。要在追踪中看到你自己的函数，请使用 [`tracing`](https://docs.rs/tracing) crate 把它们包在自定义 span 中，你的应用已经依赖了这个 crate。你的 span 会成为当前请求或命令 span 的子 span，其中的任何查询或传出请求都会成为你这个 span 的子 span。

`#[tracing::instrument]` 属性会把整个函数包在一个以函数名命名的 span 中。例如，下面这个函数会为每周摘要邮件查找用户最受欢迎的文章：

```rust
use laravel::prelude::*;

use crate::models::{Post, User};

#[tracing::instrument(skip_all, fields(user.id = user.id))]
pub async fn popular_posts(user: &User) -> laravel::Result<Vec<Post>> {
    let posts = Post::query()
        .filter(Post::user_id.eq(user.id) & Post::votes.gt(100))
        .order_by(Post::votes.desc())
        .limit(5)
        .get()
        .await?;

    Ok(posts)
}
```

默认情况下，`#[tracing::instrument]` 会把每个函数参数记录为 span 属性。传入 `skip_all` 可以把用户的邮箱地址等敏感字段排除在追踪之外，而 `fields(user.id = user.id)` 只记录用户的 ID。

如果只想把单个 future 包在 span 中，而不是整个函数，请导入 `tracing::Instrument` 并调用 `.instrument(...)`：

```rust
use tracing::Instrument;

let posts = load_posts(&user)
    .instrument(tracing::info_span!("popular_posts", user.id = user.id))
    .await?;
```

Laravel 会导出 `debug` 及更高级别的 span，因此 `trace_span!` 不会出现在导出的追踪中。你在 span 内以等于或高于配置日志级别的级别[记录](/rust/docs/logging)的任何消息，都会作为事件附加到该 span 上。Laravel 自己的日志行只附带 ID、计数、耗时和名称；涉及错误的行会像失败的 span 一样显示错误摘要。`log` 邮件发送器和短信发送器对消息的预览只留在本地日志中，其他库记录的行也是如此，例如 SQLx 的语句行，它会连同参数值引用你的 SQL。

用 [`task::spawn`](/rust/docs/tasks#spawned-tasks) 生成的后台任务会自动继承当前 span。用 `tokio::spawn` 生成的任务则不会，因此它的查询会出现在单独的追踪中。

<a name="traces-across-services"></a>
## 跨服务的追踪

当一个服务调用另一个服务时，Laravel 会使用 W3C Trace Context 请求头自动传播追踪。携带 `traceparent` 请求头的传入请求会延续上游追踪，每个[传出 HTTP 请求](/rust/docs/http-client)都会发送 `traceparent` 请求头，让下游服务能加入你的追踪。

[队列任务](/rust/docs/queues)也会延续分发它的请求或命令的追踪，即使任务由另一台服务器上的工作进程处理也是如此。同样，当[调度器](/rust/docs/scheduling)运行调度的控制台命令时，Laravel 会把命令的 span 链接到调度任务之下，让整个 `schedule:run` 出现在同一条追踪中。由于 Laravel 通过 `TRACEPARENT` 和 `TRACESTATE` 环境变量传递追踪上下文，通过 `exec` 或 `shell` 运行并读取这些变量的外部程序会自动加入同一条追踪。

<a name="exporting-another-way"></a>
## 用其他方式导出

`OTEL_*` 环境变量配置的是基于 HTTP 的 OTLP 导出器。如果你需要其他导出器，例如来自厂商 crate 的导出器，或用于本地调试的 stdout 导出器，请构建你自己的 OpenTelemetry tracer provider。首先，使用与 Laravel 相同的版本把 OpenTelemetry crate 添加到 `Cargo.toml`，让你 provider 的类型与 `tracer_provider` 期望的类型一致：

```toml
opentelemetry_sdk = "0.33"
opentelemetry-stdout = "0.33"
```

然后在 `src/app.rs` 的 `with_logging` 中用 `tracer_provider` 注册 provider。例如，下面这个 provider 会在你本地检查 span 属性时把每个 span 打印到终端：

```rust
use laravel::prelude::*;
use opentelemetry_sdk::trace::SdkTracerProvider;

Application::configure()
    .with_logging(|logging, _| {
        let provider = SdkTracerProvider::builder()
            .with_batch_exporter(opentelemetry_stdout::SpanExporter::default())
            .build();

        logging.tracer_provider(provider);
    })
```

注册自定义 provider 后，Laravel 会使用它而不是 `OTEL_*` 导出器，并在应用退出时干净地关闭它。由于 Laravel 会在 Tokio runtime 启动之前安装 provider，那些在初始化期间需要活跃 Tokio runtime 的导出器（例如基于 gRPC 的 OTLP）会 panic。
