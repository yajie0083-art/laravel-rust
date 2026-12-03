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
- [错误与 Panic](#errors-and-panics)
- [框架日志行](#framework-log-lines)
- [把日志发送到别处](#sending-logs-elsewhere)
    - [Sentry](#sentry)

<a name="introduction"></a>
## 简介

为了帮助你了解应用内部在出问题时发生了什么，Laravel 开箱即提供了结构化日志。你可以把日志消息写入标准错误、每日日志文件或两者，格式可以是纯文本或 JSON。Laravel 会自动为每一行日志打上写入它的请求、命令或任务的标签，因此你可以在繁忙的生产日志中追踪单个操作。

你使用 `log/slog`（Go 的结构化日志器）写入日志消息。应用启动时，Laravel 会把它自己的日志器设为默认的 `slog` 日志器，因此你使用的每个通过 `slog` 记录日志的包，都会以相同格式写入相同的通道。

<a name="configuration"></a>
## 配置

新应用的 `.env` 文件配置 Laravel 把 `info` 及更高级别的消息写入标准错误。除非你启用 `daily` 通道，否则 Laravel 不会写日志文件。

```ini
LOG_CHANNEL=stderr
LOG_LEVEL=info
```

Laravel 在配置日志时会读取以下环境变量：

| 变量 | 设置内容 | 默认值 |
| --- | --- | --- |
| `LOG_LEVEL` | 要写入的消息[级别](#log-levels)，可选地包含按包覆盖的设置，如 `info,sms=debug` | `info` |
| `LOG_FORMAT` | [格式](#formats)：`text` 或 `json` | `text` |
| `LOG_CHANNEL` | 要写入的[通道](#channels)，如 `stderr,daily` | `stderr` |
| `LOG_DAILY_LEVEL`、`LOG_STDERR_LEVEL`、`LOG_STDOUT_LEVEL` | [通道自己的级别](#channel-levels-and-formats) | `LOG_LEVEL` |
| `LOG_DAILY_FORMAT`、`LOG_STDERR_FORMAT`、`LOG_STDOUT_FORMAT` | [通道自己的格式](#channel-levels-and-formats) | `LOG_FORMAT` |
| `LOG_DAILY_DAYS` | `daily` 通道保留多少天的文件，`0` 表示全部保留 | `14` |

<a name="log-levels"></a>
### 日志级别

日志级别控制 Laravel 记录哪些消息：`debug`、`info`、`warning` 或 `error`。Laravel 会写入配置级别及以上的消息，因此 `info` 会记录 `info`、`warning` 和 `error` 消息，并丢弃 `debug` 消息。

该级别同样适用于你自己的消息和 Laravel 的消息。例如，设置 `LOG_LEVEL=debug` 还会显示应用执行的每个数据库查询，以及 Laravel 以 `debug` 级别写入的其他[框架日志行](#framework-log-lines)。

你还可以通过在 `LOG_LEVEL` 后追加逗号分隔的 `package=level` 条目，为特定包设置不同的级别。每个包名可以匹配完整导入路径，也可以匹配其末尾的路径片段。例如，下面的设置让大多数日志保持 `info`，为 `app/orders` 启用 `debug` 日志，并把 `sms` 提升到 `warning`：

```ini
LOG_LEVEL=info,app/orders=debug,sms=warning
```

<a name="formats"></a>
### 格式

`text` 格式把每条消息写成一行 `key=value` 对，便于在本地开发时于终端中阅读。`json` 格式每行写一个 JSON 对象，当日志服务收集并索引你的字段时，这在生产环境中很好用：

```ini
LOG_FORMAT=json
```

每个 JSON 行都以消息的 `time`（UTC 时间）、小写的 `level`（`debug`、`info`、`warning` 或 `error`）和 `message` 开头，后面跟着记录的结构化字段以及任何生效的请求、命令、任务或调度标签。你用 `log.With` [添加到上下文](#adding-context)的值会出现在 `context` 下。例如，一个在请求期间记录订单的处理器会在单行上写入这样的 JSON 对象（此处为便于阅读分成多行）：

```json
{
    "time": "2026-11-10T03:53:15.478213Z",
    "level": "info",
    "message": "Order placed.",
    "order": 1042,
    "total": 4999,
    "request_id": "ab42b08da41e7b2ddd21a1bf552b06d7",
    "context": {
        "tenant": "acme"
    }
}
```

在 [Laravel Cloud](https://laravel.com/cloud) 上，`laravel-cloud-socket` 通道会把这些相同的 JSON 行发送到 Cloud 的日志页面。当[链路追踪](/go/docs/tracing)已启用且某个 span 处于活动状态时，JSON 行还会包含 `trace_id` 和 `span_id`，以便你在日志和链路之间跳转。

<a name="channels"></a>
### 通道

通道控制 Laravel 把日志写到哪里：

| 通道 | 目标位置 |
| --- | --- |
| `stderr` | 标准错误，进程管理器和容器在这里收集日志。默认值。 |
| `stdout` | 标准输出。 |
| `daily` | `storage/logs` 中每天一个文件，比如 `laravel-2026-11-12.log`。 |

要同时写入多个通道，请在 `LOG_CHANNEL` 中用逗号分隔通道名称。

<a name="channel-levels-and-formats"></a>
### 通道级别与格式

默认情况下，`LOG_LEVEL` 和 `LOG_FORMAT` 适用于每个通道。要给特定通道设置不同的最低级别，请设置 `LOG_DAILY_LEVEL`、`LOG_STDERR_LEVEL` 或 `LOG_STDOUT_LEVEL`。

如果你想保留警告和错误的本地副本，请在 `.env` 文件的 `LOG_CHANNEL` 中添加 `daily`。下面的配置把 `info` 及更高级别的消息保留在标准错误中，但只把警告和错误保存到磁盘：

```ini
LOG_CHANNEL=stderr,daily
LOG_LEVEL=info
LOG_DAILY_LEVEL=warning
```

要给某个通道设置自己的格式，请设置 `LOG_DAILY_FORMAT`、`LOG_STDERR_FORMAT` 或 `LOG_STDOUT_FORMAT`。例如，下面的配置让 `stderr` 保持文本格式，同时把每日文件写成 JSON：

```ini
LOG_CHANNEL=stderr,daily
LOG_FORMAT=text
LOG_DAILY_FORMAT=json
```

<a name="writing-log-messages"></a>
## 写入日志消息

你可以使用 `log/slog` 中的函数从应用的任何地方写入日志消息。每个日志级别都有一个对应的函数：

```go
slog.DebugContext(ctx, "Looking up the user.")
slog.InfoContext(ctx, "Order placed.")
slog.WarnContext(ctx, "The mail provider is slow.")
slog.ErrorContext(ctx, "The welcome email couldn't be sent.")
```

在处理器中把请求 `r` 作为上下文传入，在其他地方传入代码收到的 `ctx`。这样每条消息都会自动包含当前请求、命令或任务的[上下文](#request-context)，因此你不需要手动记录请求 ID。没有上下文记录的消息，比如用 `slog.Info` 记录的，不会携带这些信息，因此请始终使用名称以 `Context` 结尾的函数。

<a name="structured-fields"></a>
### 结构化字段

当日志消息涉及特定记录（比如订单或用户）时，请把它的详细信息作为结构化字段传入，而不是把它们格式化进消息文本。文本永不改变的消息才是你可以搜索和计数的消息。每个字段是一个键，后面跟着它的值。例如，下面这个处理器记录客户下的每个订单：

```go
package orders

import (
	"log/slog"

	"go.laravel.com/web"

	"app/store"
)

func Store(r *web.Request) *web.Response {
	var form struct {
		Product int `json:"product"`
	}
	if err := r.BindInto(&form); err != nil {
		return web.Fail(err)
	}

	order, err := store.PlaceOrder(r, form.Product)
	if err != nil {
		return web.Fail(err)
	}

	slog.InfoContext(r, "Order placed.", "order", order.ID, "total", order.Total)

	return web.Created(order)
}
```

在 `text` 格式中，字段出现在消息之后。在 `json` 格式中，每个字段变成一个 JSON 键，因此你的日志服务可以搜索到与订单 `1042` 相关的每一行：

```text
time=2026-11-10T03:53:15.478Z level=INFO msg="Order placed." order=1042 total=4999 request_id=ab42b08da41e7b2ddd21a1bf552b06d7
```

要把属于同一实体的多个字段嵌套在一个键下，比如客户的 ID 和邮箱地址，请使用 `slog.Group`。在 `text` 格式中，组的名称会成为其每个键的前缀，比如 `customer.id=7`：

```go
slog.InfoContext(r, "Order placed.",
	"order", order.ID,
	slog.Group("customer", "id", order.UserID, "email", order.Email),
)
```

<a name="request-context"></a>
## 请求上下文

由于应用会并发处理许多请求，来自不同请求的日志行会交错在一起。为了帮你追踪单个请求，Laravel 会给每个请求一个 ID，并把它作为 `request_id` 添加到用该请求上下文记录的每条消息中，无论消息来自你的应用还是某个包：

```text
time=2026-11-10T03:53:15.478Z level=INFO msg="Looking up the user." request_id=4bf92f3577b34da6a3ce929d0e0e4736
```

请求结束时，Laravel 还会写一行记录它的[状态和耗时](#framework-log-lines)。

<a name="request-ids"></a>
### 请求 ID

每个响应都会在 `X-Request-Id` 响应头中包含它的请求 ID，因此当用户报告错误时，你可以用该 ID 搜索日志。如果请求到达时已经带有 `X-Request-Id` 响应头（例如来自负载均衡器），Laravel 会保留它。要在处理器内部读取请求 ID，请调用 `r.ID()`：

```go
func Show(r *web.Request) *web.Response {
	return web.Text("Your request was " + r.ID())
}
```

在只接收上下文的代码中，比如处理器调用的服务，请改用 `web.RequestID(ctx)`。

<a name="command-context"></a>
### 命令、任务与调度任务

在 HTTP 请求之外运行的工作也会被打上标签。用[控制台命令](/go/docs/console)上下文记录的每一行都会记录命令的名称：

```text
time=2026-11-10T04:00:00.112Z level=INFO msg="Generating the monthly report." command=reports:generate
```

[长时间运行的命令](/go/docs/console#long-running-commands)，比如 `serve`、`schedule:work` 和 `queue:work`，不会用自己的名称标记它们的日志行。相反，它们运行的每个请求、[调度任务](/go/docs/scheduling)、[tick](/go/docs/tasks#ticks)、[队列任务](/go/docs/queues)或[工作流](/go/docs/workflows)都会标记自己的日志行：调度任务把名称记录为 `task`，tick 把名称记录为 `tick`，任务把名称和 ID 记录为 `job` 和 `job_id`，工作流把名称和运行 ID 记录为 `workflow` 和 `workflow_run`（运行步骤时还会加上 `step` 和 `attempt`）。

<a name="adding-context"></a>
### 添加上下文

有时请求期间写入的每行日志都应包含共享信息，比如多租户应用中的当前租户。你用 Laravel `log` 包中的 `log.With` 添加到请求上下文的任何值，都会自动附加到之后用该上下文记录的每一行。[中间件](/go/docs/middleware)是添加它的好地方：

```go
package middleware

import (
	"strings"

	"go.laravel.com/log"
	"go.laravel.com/web"
)

func IdentifyTenant(r *web.Request, next web.Next) *web.Response {
	tenant, _, _ := strings.Cut(r.Host, ".")

	return next(r.WithContext(log.With(r, "tenant", tenant)))
}
```

该值会到达请求所调用代码的日志行、请求上报的错误，以及请求分发的[队列任务](/go/docs/queues)。在 `text` 格式中，该值出现在消息自身字段之后；在 `json` 格式中，它出现在 `context` 下：

```text
time=2026-11-10T03:53:15.478Z level=INFO msg="Order placed." order=1042 total=4999 request_id=ab42b08da41e7b2ddd21a1bf552b06d7 tenant=acme
```

Laravel 写每个已完成请求的日志行时使用的是请求开始时的上下文，因此该行包含请求 ID，但不包含中间件添加的值。要存储一个值而不把它写入日志，请改用 [`log.WithHidden`](/go/docs/context#hidden-values)。要了解更多，请查看上下文指南中[用于日志行和任务的值](/go/docs/context#adding-to-the-context)一节。

<a name="errors-and-panics"></a>
## 错误与 Panic

[错误处理器](/go/docs/errors)会以 `error` 级别记录每个 `5xx` 服务器失败，记录错误的消息、请求的方法和路径以及请求上下文。由于 Go 错误不携带调用栈，该行还会包含一个 `location` 字段，保存处理器或中间件调用 `web.Fail` 的文件和行号，以及一个 `type` 字段，保存错误的 Go 类型。当处理器发生 panic 时，`location` 是发生 panic 的那一行，该行还会包含从那一行开始的 panic `stack`：

```text
time=2026-11-10T03:53:15.478Z level=ERROR msg="charge declined" method=POST path=/orders location=/srv/app/handlers/orders/orders.go:42 type=*errors.errorString request_id=6f1c0a9d2b3e4f5a8c7d9e0f1a2b3c4d
time=2026-11-10T03:54:02.031Z level=ERROR msg="panic: runtime error: index out of range [3] with length 3" method=GET path=/reports location=/srv/app/handlers/reports/reports.go:27 type=*web.PanicError stack="goroutine 34 [running]:\n…" request_id=0b7e2d4c9a1f4e6b8d3c5a7f9e1b2d4c
```

错误处理器只记录 `5xx` 失败。`404` 或验证失败之类的客户端错误是预期结果，不会产生 `error` 日志行。要把某个特定的服务器错误也排除在日志之外，请[忽略它](/go/docs/errors#ignoring-errors)。

当你处理一个错误并继续运行时，请上报它，而不是自行记录。在处理器中调用 [`r.Report`](/go/docs/errors#reporting-and-carrying-on)，或在其他代码中调用 `laravel.Report(ctx, err)`，Laravel 会记录该错误并把它传给你的错误跟踪器。

<a name="framework-log-lines"></a>
## 框架日志行

Laravel 也会记录自己的活动。这些日志行大多以 `debug` 级别写入，因此在默认的 `info` 级别下保持安静。要查看它们，请把 `LOG_LEVEL` 设为 `debug`：

```ini
LOG_LEVEL=debug
```

| 消息 | 级别 | 记录内容 |
| --- | --- | --- |
| 方法、路径和状态，比如 `GET /users/7 200` | 本地为 `info`，其他环境为 `debug` | 每个完成的请求，包括 `status` 和 `duration_ms`。发往[健康检查路由](/go/docs/routing#the-health-route)的请求始终以 `debug` 记录。 |
| `command finished` | `debug` | 每个完成的[控制台命令](/go/docs/console)，包括 `exit_code` 和 `duration_ms` |
| 任务或调度任务的错误 | `error` | [队列任务](/go/docs/queues)的每次失败尝试，包括 `attempt`，以及每个失败的[调度任务](/go/docs/scheduling) |
| `a workflow step failed and will be tried again` | `warning` | 每次将重试的失败[工作流](/go/docs/workflows)步骤尝试，包括 `workflow`、`workflow_run`、`step`、`attempt` 和 `error` |
| 方法、URL 和状态，比如 `GET https://api.example.com/rates 200` | `debug` | 每个完成的[外发请求](/go/docs/http-client#logging)，包括 `status` 或 `error` 以及 `duration_ms` |
| `cache hit`、`cache missed`、`cache written`、`cache forgotten` | `debug` | [缓存](/go/docs/cache#logging)读取、写入或删除的每个键 |
| `mail sent` | `debug` | [邮件器](/go/docs/mail#tracing-and-logging)发送的每封邮件，包括 `mailer`、`id` 和 `mailable` |
| `SMS sent` | `debug` | [短信](/go/docs/sms)发送器发送的每条短信，包括 `sender` 和 `id` |
| `Slack message posted` | `debug` | 发布的每条 [Slack](/go/docs/slack) 消息，包括 `route` |
| `process finished` | `debug` | 应用运行的每个[进程](/go/docs/processes)，包括 `program`、`exit_code` 和 `duration_ms` |
| `query` | `debug` | 每条[数据库](/go/docs/database#logging-queries)语句，包括 `sql` 和 `duration_ms` |

在开发时，当 `APP_ENV=local` 且格式为 `text` 时，Laravel 会把标准错误和标准输出上的请求行简化为方法、状态、路径和耗时。每日文件则保留所有字段：

```text
GET     200  /users/7  1.5ms
```

如果你想隐藏请求行，请把 `LOG_LEVEL` 提高到 `warning`。你仍然会看到每个被上报的错误。

只有当 `APP_ENV` 为 `local` 时，请求行才以 `info` 记录。在生产环境中，托管平台的访问日志通常已经记录了每个请求，因此 Laravel 以 `debug` 级别记录这些行，避免把每个请求写两遍。如果应用前面没有任何东西保留访问日志，你可以重新打开这些行：

```ini
LOG_LEVEL=info,web=debug
```

<a name="sending-logs-elsewhere"></a>
## 把日志发送到别处

虽然通道写入标准输出或本地文件，你可能还想把错误转发到外部跟踪器，以便提醒团队。任何提供 `slog.Handler` 的服务都可以通过 `bootstrap/app.go` 中的 `LogHandler` 选项接收你的日志。你的函数会把应用自己的处理器作为 `next` 接收，并返回一个把每条记录同时传给 `next` 和该服务的处理器，就像 [Sentry](#sentry) 示例展示的那样。

如果你更想完全替换通道，请用 `Logger` 选项为应用提供自己的日志器。用 `web.LogHandler` 包装它的处理器，后者会为每一行添加请求 ID、命令、任务或调度任务，以及[你添加的值](#adding-context)。你提供的日志器会忽略 `LOG_` 变量：

```go
Logger: slog.New(web.LogHandler(slog.NewJSONHandler(os.Stdout, nil))),
```

[扩展包](/go/docs/packages)也可以在其 `Register` 方法中用 `app.LogHandler` 添加处理器。要了解更多关于从扩展包添加处理器的内容，请查看扩展包开发指南中[日志](/go/docs/packages#logging)一节。如果你想导出分布式链路追踪而不是日志消息，请查看[链路追踪指南](/go/docs/tracing)。

<a name="sentry"></a>
### Sentry

要把错误发送到 [Sentry](https://sentry.io)，请把 Sentry 的 Go SDK 及其 `slog` 处理器添加到应用中：

```shell
go get github.com/getsentry/sentry-go github.com/getsentry/sentry-go/slog
```

然后初始化 Sentry，并在 `bootstrap/app.go` 的 `LogHandler` 选项中为错误注册它的处理器：

```go
package bootstrap

import (
	"context"
	"log/slog"
	"time"

	"github.com/getsentry/sentry-go"
	sentryslog "github.com/getsentry/sentry-go/slog"

	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/web"
)

func Options() laravel.Options {
	return laravel.Options{
		LogHandler: errorTracking,

		// ...
	}
}

func errorTracking(next slog.Handler, env *config.Env) (slog.Handler, error) {
	transport := sentry.NewHTTPSyncTransport()
	transport.Timeout = 3 * time.Second

	err := sentry.Init(sentry.ClientOptions{
		Dsn:         env.String("SENTRY_DSN", ""),
		Environment: env.String("APP_ENV", "production"),
		Transport:   transport,
	})
	if err != nil {
		return nil, err
	}

	errors := sentryslog.Option{
		LogLevel: []slog.Level{slog.LevelError},
	}.NewSentryHandler(context.Background())

	return slog.NewMultiHandler(next, web.LogHandler(errors)), nil
}
```

请在 `LogHandler` 中初始化 Sentry，而不是在 `services.New` 中。Laravel 会在你的服务之前构建日志器，而 Sentry 的处理器通过创建处理器时存在的客户端发送。该函数会收到 `.env` 文件中的值，因此 `SENTRY_DSN` 是从那里读取的。当 `SENTRY_DSN` 为空时，比如在开发和测试中，Sentry 不会发送任何内容；而无效的 `SENTRY_DSN` 会阻止应用启动。

由于错误处理器以 `error` 级别记录每个服务器失败，失败会作为日志行与你自己记录的错误一起到达 Sentry。用 `web.LogHandler` 包装 Sentry 的处理器，会让每一行都带上请求 ID、任务或调度任务，以及[你添加到请求上下文的值](#adding-context)。

要同时为每个服务器错误打开一个带调用栈的 Sentry issue，请从你的[上报钩子](/go/docs/errors#reporting-errors)发送错误。Laravel 会用请求、`r.Report` 或 `laravel.Report` 上报的每个服务器错误，以及使命令、队列任务或调度任务失败的错误来调用该钩子。这个钩子会用请求 ID 和你添加到请求上下文的值来标记错误：

```go
package bootstrap

import (
	"context"

	"github.com/getsentry/sentry-go"

	"go.laravel.com/log"
	"go.laravel.com/web"
)

func reportError(ctx context.Context, err error) {
	sentry.WithScope(func(scope *sentry.Scope) {
		if id := web.RequestID(ctx); id != "" {
			scope.SetTag("request_id", id)
		}
		for _, attr := range log.Attrs(ctx) {
			scope.SetTag(attr.Key, attr.Value.String())
		}

		sentry.CaptureException(err)
	})
}
```

然后在 `bootstrap/app.go` 中用 `Errors: web.Errors{Report: reportError}` 设置该钩子。同步传输会在钩子返回之前发送每个 issue，因此即使部署在错误发生后立刻停止服务器，错误也不会丢失。要把链路追踪也导出到 Sentry，请查看链路追踪指南中 [Sentry](/go/docs/tracing#sentry) 一节。
