# 上下文

- [简介](#introduction)
    - [每个上下文的来源](#where-each-context-comes-from)
- [向上下文中添加内容](#adding-to-the-context)
    - [隐藏值](#hidden-values)
    - [添加你自己的值](#adding-values-of-your-own)
- [用 Once 记忆化](#memoizing-with-once)
    - [带键的值](#keyed-values)
- [请求结束时](#when-a-request-ends)
- [在响应之后运行工作](#running-work-after-the-response)
- [后台工作](#background-work)

<a name="introduction"></a>
## 简介

应用处理的每个请求和控制台命令都运行在自己的上下文中，这是一个标准的 Go `context.Context`，其中包含你的应用，以及属于该请求或命令的值。在处理器中，请求 `r` 就是那个上下文。

在应用的深处，一个函数常常需要某个配置值、某条路由的 URL 或某个服务。与其把应用逐层传给每一个可能用到它的函数，不如让函数把 `ctx context.Context` 作为第一个参数。Laravel 的函数（例如 `config.From`、`urls.Route` 和 `services.From`）会从该上下文中读取它们需要的内容。

例如，`models/user.go` 中 `User` 模型的一个方法可以在不接收应用参数的情况下构建用户的个人资料 URL：

```go
package models

import (
	"context"

	"go.laravel.com/urls"
)

func (u *User) ProfileURL(ctx context.Context) (string, error) {
	return urls.Route(ctx, "users.show", "user", u.ID)
}
```

处理器调用 `user.ProfileURL(r)`，而在请求之外运行的代码则传入它收到的 `ctx`。由于 `r` 与 `r.Context()` 返回的是同一个上下文，你也可以把 `r` 传给任何接收上下文的 Go 库，例如 HTTP 客户端。

<a name="where-each-context-comes-from"></a>
### 每个上下文的来源

无论 Laravel 在哪里运行你的代码，它都会交给你的代码一个携带应用的上下文。处理器和[中间件](/go/docs/middleware)接收请求 `r`。[队列任务](/go/docs/queues)、[监听器](/go/docs/events)、[命令](/go/docs/console)和[计划任务](/go/docs/scheduling)各自接收自己的 `ctx`，你的[测试](/go/docs/testing#calling-your-code-directly)通过 `client.Context()` 也是如此。任务、命令或计划任务没有已登录用户，因此请通过[模型字段](/go/docs/queues#models-in-jobs)告诉任务它要代表哪个用户行事。

请把你自己的函数参数声明为 `context.Context`，而不是 `*web.Request`。接收 `*web.Request` 的函数只能在请求期间运行，而接收上下文的函数也能从任务、命令或测试中运行。请求的其他一切仍保留在请求本身上，例如它的输入、会话和路由，因此请在处理器中读取你需要的值，再作为参数传递下去。

如果你传入的上下文不携带应用，例如 `context.Background()` 或 `t.Context()`，Laravel 的函数会 panic，并在消息中指明该函数以及应该传入哪个上下文：

```text
urls.Route needs the application's context, but ctx doesn't carry it: pass the request, the ctx that your job, listener, or command received, or client.Context() in a test, not context.Background() or t.Context()
```

在持有应用但运行于上述所有位置之外的代码中，例如你自己的 `main` 函数，`app.Context(ctx)` 会返回一个携带应用的上下文。

<a name="adding-to-the-context"></a>
## 向上下文中添加内容

查看日志时，你常常想知道某一行来自哪个租户或用户。`log` 包会把这类值添加到上下文中，你用该上下文记录的每一行都会携带它们，这样你就能找到某个租户的请求记录的所有日志行。[中间件](/go/docs/middleware)是添加它们的好地方：

```go
package tenants

import (
	"strings"

	"go.laravel.com/log"
	"go.laravel.com/web"
)

func Identify(r *web.Request, next web.Next) *web.Response {
	// acme.example.com is the acme tenant...
	tenant, _, _ := strings.Cut(r.Host, ".")

	return next(r.WithContext(log.With(r, "tenant", tenant)))
}
```

与 `context.WithValue` 一样，`log.With` 返回一个新的上下文，而不是修改你传入的那个，因此 `Identify` 中间件用 `r.WithContext` 把请求继续传递下去。再次添加同一个键会替换它的值。请使用 `slog` 的上下文函数记录日志，例如 `slog.InfoContext`，这样日志行会携带这些日志值，以及 Laravel 为你添加的[请求 ID](/go/docs/logging#request-ids)：

```go
slog.InfoContext(ctx, "Order placed.", "order", order.ID)
```

在请求中稍后运行的任何代码都可以用 `log.Value` 读回值，它还会报告上下文是否携带该键。你可以用 `log.Without` 移除一个键，它同样返回一个新的上下文：

```go
if tenant, ok := log.Value(ctx, "tenant"); ok {
	slog.InfoContext(ctx, "Tenant found.", "slug", tenant.String())
}
```

[队列任务](/go/docs/queues)会以分发它的上下文的日志值作为起点，因此任务的日志行携带与请求相同的租户。当请求上报服务器错误时，上报内容也会携带这些日志值，你的[上报钩子](/go/docs/errors#reporting-errors)可以用 `log.Attrs(r)` 读取它们，例如在你的错误追踪器中给该错误打标签。要了解日志值在日志文件中的样子，请查看日志指南中[添加上下文](/go/docs/logging#adding-context)一节。

<a name="hidden-values"></a>
### 隐藏值

有时队列任务需要一个不应出现在日志中的值，例如正在冒充其他用户的管理员 ID。请用 `log.WithHidden` 添加它，上下文中运行的任务会携带它，但日志行不会显示它。用 `log.Hidden` 读回该值，它会以你指定的类型返回，用 `log.WithoutHidden` 移除它：

```go
ctx = log.WithHidden(ctx, "impersonator", admin.ID)

impersonator, ok := log.Hidden[int64](ctx, "impersonator")
```

任务以 JSON 形式接收隐藏值，因此请指定一个能由该值的 JSON 解码得到的类型，例如用 `int64` 表示 ID。

<a name="adding-values-of-your-own"></a>
### 添加你自己的值

对于只有同一请求中的代码才会用到的值，例如子域名所指的团队，请改用 `context.WithValue` 把它添加到上下文中。请把上下文键保持为某个包私有的，并让该包提供一个读取该值的函数，这样其他包就无法覆盖该值或以错误的类型读取它。例如，下面这个 `teams` 包在它的 `Resolve` 中间件中加载团队，并通过 `FromContext` 返回它：

```go
package teams

import (
	"context"

	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

type contextKey struct{}

func Resolve(r *web.Request, next web.Next) *web.Response {
	team, err := model.Query[models.Team]().
		WhereEq("slug", r.PathValue("team")).
		First(r)
	if err != nil {
		return web.Fail(err)
	}

	ctx := context.WithValue(r.Context(), contextKey{}, team)

	return next(r.WithContext(ctx))
}

func FromContext(ctx context.Context) (models.Team, bool) {
	team, ok := ctx.Value(contextKey{}).(models.Team)

	return team, ok
}
```

位于 `Resolve` 中间件之后的处理器调用 `teams.FromContext(r)`，处理器把上下文传给的其他函数也是如此。请只用上下文存放描述整个请求的值，例如团队。当只有一个函数需要某个值时，请把该值作为参数传入，因为函数的签名无法表明它从上下文中读取了什么。

<a name="memoizing-with-once"></a>
## 用 Once 记忆化

有时请求中的多个部分需要同一个值，例如处理器和某个共享的 Inertia prop 都显示一个用户数量。与其查询两次，不如用 `laravel.Once` 包装加载该值的函数。该函数在每个请求中只运行一次，同一请求中的后续调用会得到第一次调用的结果。请把包装后的函数声明为包变量，例如放在 `models/user.go` 中 `User` 模型的旁边：

```go
package models

import (
	"context"

	laravel "go.laravel.com"
	"go.laravel.com/model"
)

var UserCount = laravel.Once(func(ctx context.Context) (int, error) {
	return model.Query[User]().Count(ctx)
})
```

处理器调用 `models.UserCount(r)`。即使多个 goroutine 同时请求，该函数也只会运行一次。结果只为当前请求保留，因此下一个请求会再次运行该函数，而每次任务尝试、命令和计划任务的每次运行都会记住自己的结果。`Once` 会像记住其他结果一样记住错误，因此失败的查询在下一个请求之前不会再次运行。发生 panic 的调用，或因上下文结束而失败的调用，不会被记住。

每个调用者都会得到同一个结果，因此当函数返回指针、切片或映射时，所有调用者共享它所指向的内容。请勿在某个调用者中修改该值，或者在修改之前先复制它。

<a name="keyed-values"></a>
### 带键的值

当函数接收参数（例如用户的 ID）时，请使用 `laravel.OnceFor`，它会为每个参数分别记住结果。在一个请求中调用 `models.FindUser(r, 1)` 两次只会查询一次数据库，而 `models.FindUser(r, 2)` 会执行自己的查询并记住自己的结果：

```go
var FindUser = laravel.OnceFor(func(ctx context.Context, id int64) (User, error) {
	return model.Find[User](ctx, id)
})
```

参数必须是 Go 能用 `==` 比较的值，例如 `int64` 类型的 ID 或 `string`。例如，请传 `user.ID`，而不是整个 `User`。

<a name="when-a-request-ends"></a>
## 请求结束时

请求的上下文还携带另一件事：是否还有人需要该请求的工作。当访问者离开（例如关闭页面）、路由的[超时](/go/docs/routing#timeouts)到期、服务器正在[关闭](/go/docs/lifecycle#shutting-down)而请求在截止时间时仍在运行，以及 Laravel 已发送响应之后，Laravel 都会取消该上下文。对于超时或关闭，Laravel 会以 `503` 响应访问者。

Go 无法从外部停止正在运行的函数，因此取消上下文并不会结束你的处理器。它结束的是监视该上下文的工作。接收 `r` 的查询会在片刻内返回错误，你的处理器因该错误而失败，Laravel 会在不报告该错误的情况下响应，因为处理器并没有做错什么。因此，只要处理器把 `r` 传给每个查询和 HTTP 调用，就不需要额外的代码来处理超时和关闭。

只在计算、不等待查询或调用的循环永远不会感知到取消。如果循环运行时间较长，请在每一轮自行检查上下文：

```go
for _, row := range rows {
	if err := r.Err(); err != nil {
		return web.Fail(err)
	}

	total += score(row)
}
```

<a name="running-work-after-the-response"></a>
## 在响应之后运行工作

有些清理工作不应让访问者等待，例如删除下载所发送的临时文件。请用 `r.OnFinish` 注册清理工作，Laravel 会在响应发送之后运行它，无论请求成功还是失败：

```go
package reports

import (
	"os"

	"go.laravel.com/web"
)

func Download(r *web.Request) *web.Response {
	path, err := build(r, r.PathValue("report"))
	if err != nil {
		return web.Fail(err)
	}

	r.OnFinish(func() { os.Remove(path) })

	return web.Download(path, "report.pdf")
}
```

这里的 `build` 代表你自己的某个函数，它生成报表并返回其路径。到你的 `OnFinish` 函数运行时，请求的上下文已经结束，而连接在这些函数返回之前会一直占用，因此请把 `OnFinish` 用于这类快速清理，任何较慢的操作都应作为[后台工作](#background-work)运行。

<a name="background-work"></a>
## 后台工作

用 `go` 启动的 goroutine 只会得到你传给它的上下文。如果你传入 `r`，goroutine 的查询会在响应发送后立即失败，因为那时请求的上下文已经结束；而 goroutine 中的 panic 会终止整个应用。要运行无需拖住响应的工作，例如通知 webhook 订单已发货，请改用 `r.Background` 启动它，处理器无需等待它就会返回：

```go
package orders

import (
	"context"

	"go.laravel.com/web"

	"app/store"
	"app/webhooks"
)

func Ship(r *web.Request) *web.Response {
	order, err := store.ShipOrder(r, r.PathValue("order"))
	if err != nil {
		return web.Fail(err)
	}

	r.Background(func(ctx context.Context) error {
		return webhooks.OrderShipped(ctx, order.ID)
	})

	return web.Back()
}
```

这里的 `app/store` 和 `app/webhooks` 代表你自己的代码。工作的 `ctx` 携带应用和你[添加](#adding-to-the-context)的值，并共享请求的 `Once` 结果，但它不会在响应发送时结束，因此请把这个 `ctx` 传给该工作，而不是 `r`。如果你在[事务](/go/docs/database#transactions)内部启动该工作，它会在事务提交后才开始，回滚则会丢弃它。请在启动工作之前从请求中读取它需要的内容，就像上面的处理器加载 `order` 那样，因为处理器返回后 Laravel 会关闭请求体并移除上传的文件。

当工作返回错误或发生 panic 时，Laravel 会像[上报](/go/docs/errors#reporting-errors)处理器的错误一样上报它。当服务器[关闭](/go/docs/lifecycle#shutting-down)时，它会等待后台工作，最多等待 `SERVER_SHUTDOWN_TIMEOUT`。在你的测试中，请求只会在它启动的后台工作完成后才返回，因此你的断言能看到该工作的结果。

拥有 `ctx` 而不是请求的代码，例如[控制台命令](/go/docs/console#background-work)、任务或计划任务，请用 `laravel.Background` 启动后台工作。控制台命令会在进程退出之前等待它启动的后台工作：

```go
laravel.Background(ctx, func(ctx context.Context) error {
	return webhooks.PostPublished(ctx, post.ID)
})
```

当你需要在同一个处理器中稍后获取工作的结果，或者希望同时运行多个操作时，请查看[并发与任务指南](/go/docs/tasks)。

> [!WARNING]
> 后台工作不是[队列](/go/docs/queues)。不会有人重试它，而崩溃或超过关闭超时时间的部署都会让它丢失。对于必须发生的工作，例如扣款或发送收据，请改为分发一个队列任务。
