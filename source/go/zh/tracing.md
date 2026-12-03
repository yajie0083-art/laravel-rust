# 链路追踪

- [简介](#introduction)
- [导出链路](#exporting-traces)
    - [Sentry](#sentry)
    - [采样](#sampling)
- [追踪的内容](#whats-traced)
    - [Span 导出什么](#what-spans-export)
- [自己的 Span](#your-own-spans)
- [跨服务的链路](#traces-across-services)
- [以其他方式导出](#exporting-another-way)

<a name="introduction"></a>
## 简介

当页面或 API 端点变慢时，链路会准确告诉你时间花在了哪里。每个请求都会产生一条时间线，由针对每次数据库查询、缓存操作和外发 HTTP 请求的计时 span 组成，因此你可以看到哪一步耗时最长。Laravel 使用 [OpenTelemetry](https://opentelemetry.io) 把链路导出到任何接受 OTLP 的工具，比如 Sentry 或 Grafana。

你不需要手动为应用埋点就能开始。请求、控制台命令、队列任务、数据库查询，以及[追踪的内容](#whats-traced)中列出的其他所有内容都已经记录 span，因此一旦你设置好导出器的端点，链路就会开始到达你的追踪工具。

<a name="exporting-traces"></a>
## 导出链路

要导出链路，请在 `.env` 文件中配置 OpenTelemetry 的标准环境变量。一旦配置了端点，Laravel 就会开始导出链路：

```ini
OTEL_SERVICE_NAME=storefront
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
```

要在本地试用链路追踪，你可以在 Docker 中运行 [Jaeger](https://www.jaegertracing.io)。它在上述端点接收链路，并在 `http://localhost:16686` 提供 UI：

```shell
docker run --rm -p 4318:4318 -p 16686:16686 jaegertracing/jaeger
```

以下是大多数应用会配置的环境变量：

| 变量 | 作用 |
| --- | --- |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | 发送链路的基础 URL。Laravel 会追加 `/v1/traces`。 |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | 发送链路的完整 URL，代替在基础 URL 后追加 `/v1/traces`。 |
| `OTEL_EXPORTER_OTLP_HEADERS`、`OTEL_EXPORTER_OTLP_TRACES_HEADERS` | 要包含的请求头，比如 API 密钥：`x-api-key=secret`。 |
| `OTEL_SERVICE_NAME` | 追踪工具用来分组链路的服务名称。默认为 `APP_NAME`。 |
| `OTEL_RESOURCE_ATTRIBUTES` | 额外的服务属性，比如 `deployment.environment.name=production`。 |
| `OTEL_SDK_DISABLED` | 设为 `true` 可在不移除端点配置的情况下禁用导出。 |

Laravel 会在后台批量导出 span，因此传入的请求从不会等待你的追踪工具。如果追踪工具不可达，应用会继续运行并记录一条警告。在控制台命令退出或服务器关闭之前，Laravel 会导出仍在等待中的所有 span。在配置端点之前，Laravel 完全不会记录 span，因此链路追踪不会给应用带来任何开销。

<a name="sentry"></a>
### Sentry

[Sentry](https://sentry.io) 通过 OTLP 接受链路。在项目设置的 **Client Keys (DSN)** 下找到项目的 OTLP 链路端点和公钥，然后把它们添加到 `.env` 文件：

```ini
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=https://o123456.ingest.us.sentry.io/api/7891011/integration/otlp/v1/traces
OTEL_EXPORTER_OTLP_TRACES_HEADERS="x-sentry-auth=sentry sentry_key=your-public-key"
```

要把错误也转发到 Sentry，请查看日志指南中 [Sentry](/go/docs/logging#sentry) 一节。

<a name="sampling"></a>
### 采样

默认情况下，Laravel 会导出每条链路。在繁忙的生产应用中，导出每条链路可能成本很高，因此你可以配置采样器只保留一定百分比的链路：

```ini
OTEL_TRACES_SAMPLER=parentbased_traceidratio
OTEL_TRACES_SAMPLER_ARG=0.1
```

使用这些设置，Laravel 会保留 10% 源自你服务的链路。当请求延续来自另一个服务的现有链路时，Laravel 会改为遵循该服务的采样决定，因此链路永远不会被拆成两半。

<a name="whats-traced"></a>
## 追踪的内容

Laravel 按 OpenTelemetry 的语义约定为每个 span 命名并附加属性：

| Span | 名称 |
| --- | --- |
| 每个 HTTP 请求，[健康检查路由](/go/docs/routing#the-health-route)除外 | 方法和路由，比如 `GET /users/{user}`；对于非标准方法，则为 `HTTP` 加路由 |
| 每个[控制台命令](/go/docs/console)，[长时间运行的命令](/go/docs/console#long-running-commands)除外 | 命令的名称，比如 `reports:generate` |
| [队列任务](/go/docs/queues)的每次尝试 | 任务的名称 |
| 每个[调度任务](/go/docs/scheduling) | 任务的名称 |
| 每个 [tick](/go/docs/tasks#ticks) | tick 的名称 |
| 用 `r.Background` 或 `laravel.Background` 启动的每个[后台任务](/go/docs/tasks#background-work) | `background` |
| [工作流运行](/go/docs/workflows#how-a-run-advances)的每次推进 | `workflow` 加工作流的名称，比如 `workflow orders.checkout` |
| [工作流步骤](/go/docs/workflows#steps)的每次尝试 | `step` 加步骤的名称，比如 `step charge card` |
| [外发 HTTP 请求](/go/docs/http-client)的每次尝试 | HTTP 方法，比如 `GET`，或 `HTTP` |
| 每次[数据库](/go/docs/database)查询 | SQL 操作和表，比如 `SELECT orders`；没有表时则仅为操作 |
| 每个开始、提交或回滚的[数据库事务](/go/docs/database#transactions) | `BEGIN`、`COMMIT` 或 `ROLLBACK` |
| 每次[缓存](/go/docs/cache)操作 | 操作名称，比如 `cache.get` |
| 每条 [Redis](/go/docs/redis) 命令、管道或事务 | 命令名称，比如 `GET`，或 `PIPELINE` 或 `MULTI` |
| 每封渲染并发送的[邮件](/go/docs/mail#tracing-and-logging) | `mail.render` 或 `mail.send` |
| 每条发送的[短信](/go/docs/sms) | `sms.send` |

当请求返回 `5xx` 状态、命令以错误退出，或任务的某次尝试、调度任务、tick、后台任务、工作流运行、工作流步骤、数据库查询、缓存操作、Redis 命令、邮件发送、短信发送失败，或外发请求收到 `4xx` 或 `5xx` 响应或完全没有响应时，Laravel 会把 span 标记为失败。缓存读取的值若无法解码为请求的类型，也会失败。

当外发请求被重试时，每次尝试都是自己的 span，并且各自发送自己的 `traceparent`。例如，一个先收到 `503`、重试后收到 `200` 的请求，会显示为一个失败的 `GET` span，后面跟着一个成功的 span，第二个 span 会把 `http.request.resend_count` 记录为 `1`。

<a name="what-spans-export"></a>
### Span 导出什么

链路常常会离开你的基础设施前往托管工具，因此 Laravel 会让用户数据留在链路之外。Span 绝不会包含绑定查询的参数、Redis 命令参数、缓存值、邮箱地址、邮件主题和正文、短信的手机号和文本，或外发请求响应的正文：

- 查询的 `db.query.text` 是将其每个字面量替换为 `?` 后的 SQL，因此 `where email = 'taylor@laravel.com'` 会导出为 `where email = ?`。`$1` 之类的占位符保持你书写时的原样。
- 外发请求的 `url.full` 会省略任何用户名和密码，并把每个查询字符串的值替换为 `REDACTED`，因此 `?token=abc` 会导出为 `?token=REDACTED`。
- 当 Laravel 自己的某个操作失败时，span 会把失败的类型记录为 `error.type`，并记录一段不包含数据的简短描述，比如 PostgreSQL 无法转换某个值时为 `database error 22P02`，以及 `redis error WRONGTYPE`、`HTTP 404`、`timeout`、`cache decode failed` 或 `Resend rejected the email with HTTP 422`。对于错误包装了这些失败的请求、命令或任务 span（比如你以 `fmt.Errorf("charge: %w", err)` 返回的错误），同样的描述会替换错误的消息。
- JSON 错误（它可能引用无法处理的值）会记录为 `JSON error`，`error.type` 设为 `json`。这包括载荷已无法解码的队列任务、无法编码的 JSON 响应，以及你自己代码包装的任何 `encoding/json` 错误。
- 来自你自己代码的其他任何错误会保留其消息，比如 `the payment gateway timed out`，`error.type` 设为 `_OTHER`，因为消息是你写的。

完整错误仍会到达你的日志和[错误上报](/go/docs/errors#reporting-errors)，因此你可以在那里准确看到出了什么问题。

Laravel 自己的日志行只把 ID、计数、耗时、状态、名称以及错误的简短描述导出为 span 事件，日志邮件和短信传输对每条消息的预览只留在你的日志中。第三方包通过 `slog` 记录的日志行也只留在你的日志中，因为 Laravel 无法判断它们引用了什么。你自己记录的日志行会按你书写的内容导出，URL 路径、路由参数和缓存键也是如此，因此请让它们远离机密信息。

当查询返回行时（比如使用 `QueryContext`），它的 span 会保持打开，直到行被关闭，以便 span 覆盖读取这些行所花的时间。Redis span 还会记录服务器的地址、端口和数据库编号，让你能判断是哪台服务器执行了慢命令。

当 OpenTelemetry 链路追踪启用时，JSON 日志行还会包含活动 span 的 `trace_id` 和 `span_id`，以便日志工具直接链接到链路。

Laravel 通过你传入的 `context.Context` 查找当前 span，因此只有当你用请求、命令、任务或[自己的 span](#your-own-spans)的上下文调用查询、缓存操作或外发请求时，它们才会出现在链路中。请把 `r`，或命令、任务收到的 `ctx`，向下传给执行工作的代码。新的 `context.Background()` 既不携带 span，也不携带你的应用，因此它的查询不会出现在任何链路中。

<a name="your-own-spans"></a>
## 自己的 Span

Laravel 内置的 span 能告诉你哪条查询很慢，但不能告诉你是什么触发了它。要在链路中看到自己的函数，请使用 `tracing.Start` 把它们包装在自定义 span 中。你的 span 会成为当前请求或命令 span 的子 span，而用 `tracing.Start` 返回的上下文运行的任何查询或外发请求，都会成为你的 span 的子 span。

例如，下面这个函数为一封每周摘要邮件查找用户最受欢迎的文章：

```go
package digest

import (
	"context"

	"go.laravel.com/model"
	"go.laravel.com/tracing"

	"app/models"
)

func PopularPosts(ctx context.Context, user models.User) ([]models.Post, error) {
	ctx, span := tracing.Start(ctx, "PopularPosts", "user.id", user.ID)
	defer span.End()

	return model.Query[models.Post]().
		WhereEq("user_id", user.ID).
		WhereGt("votes", 100).
		OrderByDesc("votes").
		Limit(5).
		Get(ctx)
}
```

span 只记录你传给 `tracing.Start` 的属性。你可以像在 `slog` 中那样传入键值对（`"user.id", user.ID`），也可以传入 `slog.Attr` 值或 OpenTelemetry 的 `attribute.KeyValue` 值。这个 span 记录用户的 ID，而用户的邮箱地址这类敏感字段则留在链路之外。返回的 `tracing.Span` 是 OpenTelemetry `trace.Span` 的别名，因此你可以在工作推进时用 `span.SetAttributes` 添加属性，或用 `span.SetStatus(codes.Error, err.Error())` 把 span 标记为失败。

你用 span 的上下文[记录](/go/docs/logging)的任何达到或高于所配置日志级别的消息，都会作为事件附加到该 span。你用 [`task` 包](/go/docs/tasks)运行的工作，以及你用 `r.Background` 或 `laravel.Background` 启动的[后台工作](/go/docs/context#background-work)，会留在启动它们的 span 内部。

[长时间运行的命令](/go/docs/console#long-running-commands)没有自己的 span，因此 Laravel 不会追踪它的查询。在长时间运行的命令内部，`tracing.Start` 会开始一条新链路而不是子 span，因此你可以为每一轮工作各启动一个 span。例如，如果你的 `feeds:watch` 命令每五分钟刷新一次订阅源，它每轮调用的函数可以启动一个 span，每次刷新就会显示为一条独立的链路：

```go
func refresh(ctx context.Context) error {
	ctx, span := tracing.Start(ctx, "feeds:refresh")
	defer span.End()

	return refreshFeeds(ctx)
}
```

在这个例子中，`refreshFeeds` 代表应用自己的代码，负责获取每个订阅源并存储其新文章。

<a name="traces-across-services"></a>
## 跨服务的链路

当一个服务调用另一个服务时，Laravel 使用 W3C Trace Context 请求头自动传播链路。携带 `traceparent` 请求头的传入请求会延续上游链路，每个[外发 HTTP 请求](/go/docs/http-client)都会发送 `traceparent` 请求头，以便下游服务加入你的链路。

[队列任务](/go/docs/queues)也会延续分发它的请求或命令的链路，即使由另一台服务器上的工作进程处理该任务也是如此。[链](/go/docs/queues#job-chains)中的每个任务都会延续前一个任务的链路。同样，当[调度器](/go/docs/scheduling)运行一个调度的控制台命令时，Laravel 会把命令的 span 链接到调度任务之下，使整个 `schedule:run` 出现在一条链路中。由于 `schedule:work` 是一个没有自己 span 的长时间运行命令，它执行的每个任务都会开始自己的链路，并把该任务的命令链接在其下。Laravel 通过 `TRACEPARENT` 和 `TRACESTATE` 环境变量传递链路上下文，因此读取这些变量的外部程序或 shell 命令会自动加入同一条链路。

<a name="exporting-another-way"></a>
## 以其他方式导出

`OTEL_*` 环境变量配置的是基于 HTTP 的 OTLP 导出器。如果你需要不同的导出器，比如追踪供应商 Go 模块中的导出器，或用于本地调试的 stdout 导出器，请构建自己的 OpenTelemetry tracer provider。首先，把 OpenTelemetry 的 SDK 和导出器添加到模块中：

```shell
go get go.opentelemetry.io/otel/sdk go.opentelemetry.io/otel/exporters/stdout/stdouttrace
```

然后在 `main.go` 的 `TracerProvider` 选项中设置你的 provider。例如，下面这个 provider 会在你本地检查 span 属性时把每个 span 打印到终端：

```go
package main

import (
	"log"

	laravel "go.laravel.com"
	"go.opentelemetry.io/otel/exporters/stdout/stdouttrace"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"

	"app/bootstrap"
)

func main() {
	options := bootstrap.Options()

	exporter, err := stdouttrace.New(stdouttrace.WithPrettyPrint())
	if err != nil {
		log.Fatal(err)
	}
	options.TracerProvider = sdktrace.NewTracerProvider(sdktrace.WithBatcher(exporter))

	laravel.Run(options)
}
```

当你设置了 provider 时，Laravel 会用它代替 `OTEL_*` 导出器，并在应用退出时干净地关闭它。在 `main.go` 而不是 `bootstrap/app.go` 中设置 provider，可以避免测试打印 span。

由于 `main` 在 Laravel 读取 `.env` 之前构建 provider，OpenTelemetry 的 SDK 只会从进程环境中读取 `OTEL_SERVICE_NAME` 和 `OTEL_TRACES_SAMPLER` 之类的变量，而不会从 `.env` 文件读取。如果要在代码中为服务命名，请给 provider 传入带 `sdktrace.WithResource` 的 resource。
