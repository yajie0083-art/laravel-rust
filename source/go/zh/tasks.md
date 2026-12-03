# 并发与任务

- [简介](#introduction)
- [并发运行工作](#running-work-concurrently)
    - [取第一个结果](#taking-the-first-result)
    - [限制同时运行的数量](#limiting-how-many-run-at-once)
- [时间限制与暂停](#time-limits-and-pauses)
- [后台工作](#background-work)
- [启动任务](#starting-a-task)
- [事务中的任务](#tasks-in-a-transaction)
- [Tick](#ticks)
    - [选择 tick 在哪里运行](#choosing-where-ticks-run)
    - [测试 tick](#testing-ticks)

<a name="introduction"></a>
## 简介

请求经常需要几份相互独立的数据，例如仪表盘需要的用户数量和订单数量。如果你并发加载它们，响应的耗时只取决于最慢的那个查询，而不是所有查询之和。其他工作，例如通知 webhook 某个订单已发货，则完全不需要拖住响应。

`task` 包可以并发运行工作、为工作设置时间限制，并在一个 goroutine 中启动工作、稍后收集其结果。优先使用它，而不是裸的 `go` 语句。你传入的每个函数都会收到一个上下文，其中携带调用方的应用、已登录用户和链路追踪，因此查询、缓存、HTTP 客户端和日志在其中都能像在你的处理器中一样工作。函数中的 panic 会作为错误返回给你，并以 `500` 响应；而你自己启动的 goroutine 中的 panic 会结束整个进程。

<a name="running-work-concurrently"></a>
## 并发运行工作

要同时运行多个函数并等待它们全部完成，请把它们传给 `task.Run`。每个函数写入自己的结果，`Run` 会在每个函数都返回后返回，因此处理器可以在之后读取结果。例如，这个仪表盘处理器并发统计用户和订单数量：

```go
package dashboard

import (
	"context"

	"go.laravel.com/db"
	"go.laravel.com/task"
	"go.laravel.com/web"
)

func Show(r *web.Request) *web.Response {
	var users, orders int

	err := task.Run(r,
		func(ctx context.Context) (err error) {
			users, err = db.Table("users").Count(ctx)
			return err
		},
		func(ctx context.Context) (err error) {
			orders, err = db.Table("orders").Count(ctx)
			return err
		},
	)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(map[string]int{"users": users, "orders": orders})
}
```

请把每个函数的 `ctx` 传给它的工作，而不是 `r`。当某个函数失败时，`Run` 会返回该函数的错误，其他函数的上下文会以它为原因结束，因此仍在进行的查询或 HTTP 请求会提前停止，而不是去做没人会读取的工作。

当你有两个各自返回一个值的函数时，`task.Both` 会并发运行它们并返回两个值，无需声明外部变量：

```go
users, orders, err := task.Both(r,
	func(ctx context.Context) (int, error) { return db.Table("users").Count(ctx) },
	func(ctx context.Context) (int, error) { return db.Table("orders").Count(ctx) },
)
```

当任务集合是动态决定的，例如在循环中或根据条件决定时，请用 `task.NewGroup` 创建一个组，用 `g.Go` 启动每个函数，并用 `g.Wait` 等待它们全部完成：

```go
g := task.NewGroup(r)
g.Go(func(ctx context.Context) error { return syncContacts(ctx) })
if includeBilling {
	g.Go(func(ctx context.Context) error { return syncInvoices(ctx) })
}
if err := g.Wait(); err != nil {
	return web.Fail(err)
}
```

<a name="taking-the-first-result"></a>
### 取第一个结果

有时两个服务都能回答同一个问题，而你只需要先回答的那个。要让多个函数竞争，并在其中一个完成时立即继续，请把它们传给 `task.First`，它会返回第一个返回的函数的结果。例如，这个处理器查询两个汇率提供方，并返回最先应答的那个：

```go
package rates

import (
	"context"

	"go.laravel.com/httpclient"
	"go.laravel.com/task"
	"go.laravel.com/web"
)

func Latest(r *web.Request) *web.Response {
	res, err := task.First(r,
		func(ctx context.Context) (*httpclient.Response, error) {
			return httpclient.Get(ctx, "https://rates.example.com/latest")
		},
		func(ctx context.Context) (*httpclient.Response, error) {
			return httpclient.Get(ctx, "https://backup-rates.example.com/latest")
		},
	)
	if err != nil {
		return web.Fail(err)
	}

	return web.Text(res.Text())
}
```

第一个返回的函数获胜，即使它返回的是错误。一旦某个函数获胜，`First` 就会结束其他函数的上下文并立即返回，不再等待它们，因此它们的请求会被取消，结果会被丢弃。查询和 HTTP 请求会在其上下文结束时停止，但你自己写的函数也应检查 `ctx`，以免在已经失败后继续运行。

<a name="limiting-how-many-run-at-once"></a>
### 限制同时运行的数量

有时你有一个需要获取的列表，例如用户所属每个组织的资料，而你调用的 API 限制了同时可以发送的请求数。`task.Map` 为每个条目调用一个函数，同时最多运行你给定的调用数，并按条目的顺序返回结果。例如，这个处理器以每次五个的方式获取每个组织的资料：

```go
package organizations

import (
	"context"

	"go.laravel.com/httpclient"
	"go.laravel.com/task"
	"go.laravel.com/web"
)

func Index(r *web.Request) *web.Response {
	orgs := []string{"laravel", "golang", "kubernetes"}

	responses, err := task.Map(
		r,
		orgs,
		5,
		func(ctx context.Context, org string) (*httpclient.Response, error) {
			return httpclient.URLParameters("org", org).Get(ctx, "https://api.github.com/orgs/{org}")
		},
	)
	if err != nil {
		return web.Fail(err)
	}

	profiles := make([]map[string]any, len(responses))
	for i, res := range responses {
		profile, err := res.JSON[map[string]any]()
		if err != nil {
			return web.Fail(err)
		}
		profiles[i] = profile
	}

	return web.JSON(profiles)
}
```

`responses[0]` 是 `laravel` 的响应，无论哪个请求先完成。当某个调用失败时，`Map` 会返回该调用的错误，不再启动新的调用，并结束仍在运行的调用的上下文，就像 `task.Run` 一样。

当工作不产生结果切片时，例如向一组收件人发送通知，请改用 `task.Each`：

```go
err := task.Each(r, emails, 5, func(ctx context.Context, email string) error {
	return mail.Send(ctx, email, welcome)
})
```

<a name="time-limits-and-pauses"></a>
## 时间限制与暂停

发出的请求会一直等待远程服务，如果服务挂起，就可能拖住你的处理器。要强制执行截止时间，请把一个限制时长和一个函数传给 `task.Timeout`。函数的上下文会在限制处结束，`Timeout` 返回函数的结果；如果限制先到，则返回 `*task.TimeoutError`：

```go
package rates

import (
	"context"
	"time"

	"go.laravel.com/httpclient"
	"go.laravel.com/task"
	"go.laravel.com/web"
)

func Latest(r *web.Request) *web.Response {
	res, err := task.Timeout(r, 3*time.Second, func(ctx context.Context) (*httpclient.Response, error) {
		return httpclient.Get(ctx, "https://rates.example.com/latest")
	})
	if err != nil {
		return web.Fail(err)
	}

	return web.Text(res.Text())
}
```

即使函数忽略它的上下文，`Timeout` 也会在限制一到就返回，而以 `*task.TimeoutError` 失败的处理器会以 `504 Gateway Timeout` 响应。当工作有后备方案时，请用 `errors.AsType` 检查该错误并改用后备方案，例如你上次存储在[缓存](/go/docs/cache)中的汇率：

```go
func Latest(r *web.Request) *web.Response {
	res, err := task.Timeout(r, 3*time.Second, func(ctx context.Context) (*httpclient.Response, error) {
		return httpclient.Get(ctx, "https://rates.example.com/latest")
	})
	if _, ok := errors.AsType[*task.TimeoutError](err); ok {
		rates, _, err := cache.Get[string](r, "rates")
		if err != nil {
			return web.Fail(err)
		}

		return web.Text(rates)
	}
	if err != nil {
		return web.Fail(err)
	}

	return web.Text(res.Text())
}
```

要暂停，例如在调用一个限制调用频率的 API 之间暂停，请使用 `task.Sleep`。与 `time.Sleep` 不同，当它的上下文结束时，例如访客离开或服务器关闭时，它会提前返回错误，因此长时间的暂停不会让没人需要的工作继续运行：

```go
if err := task.Sleep(ctx, 500*time.Millisecond); err != nil {
	return err
}
```

<a name="background-work"></a>
## 后台工作

当用户不需要等待某些工作完成时，请用 `r.Background` 启动它。工作会立即在它自己的 goroutine 中开始，同时你的处理器返回响应。例如，这个处理器把订单标记为已发货，并在后台通知一个 webhook：

```go
package orders

import (
	"context"

	"go.laravel.com/httpclient"
	"go.laravel.com/web"
)

func Ship(r *web.Request) *web.Response {
	id, err := r.PathInt("order")
	if err != nil {
		return web.Fail(err)
	}

	// Mark the order as shipped...

	r.Background(func(ctx context.Context) error {
		_, err := httpclient.JSON(map[string]int64{"order_id": id}).
			EnsureSuccessful().
			Post(ctx, "https://example.com/webhooks/shipped")

		return err
	})

	return web.Back()
}
```

工作的上下文携带应用，但不携带请求的取消或事务，因此响应发送之后工作仍会继续。请在启动工作之前从请求中读取它需要的内容，例如上面的订单 ID，因为处理器返回后请求的 body 和上传内容就不存在了。Laravel 会像[报告](/go/docs/errors#reporting-errors)处理器的错误或 panic 那样报告工作的错误或 panic。在事务内部，工作会在事务提交后开始，因此 webhook 永远不会得知一个已被回滚的订单。

在优雅关闭期间，服务器会等待正在进行中的后台工作，最多等待 `SERVER_SHUTDOWN_TIMEOUT`。命令和任务通过把它们的 `ctx` 传给 `laravel.Background` 来启动后台工作，命令会在进程退出前等待它的后台工作完成。要了解更多，请查阅控制台指南中关于[后台工作](/go/docs/console#background-work)的一节。

> [!WARNING]
> 后台工作不能替代[队列](/go/docs/queues)。失败时没有任何东西会重试它，崩溃会丢失尚未完成的工作。对于必须成功的工作，例如扣款或发送收据，请改为分发一个排队任务。

<a name="starting-a-task"></a>
## 启动任务

有时你想启动一些工作，在此期间做别的事情，然后在同一个处理器中稍后收集工作的结果。`task.Go` 在它自己的 goroutine 中启动一个函数，并立即返回一个 `*task.Task`，任务的 `Wait` 方法等待该函数并返回其结果。像 `db.Table("orders").Count` 这样的方法值本身已经是一个接收上下文的函数，因此你可以直接传入它：

```go
package dashboard

import (
	"go.laravel.com/db"
	"go.laravel.com/task"
	"go.laravel.com/web"
)

func Show(r *web.Request) *web.Response {
	orders := task.Go(r, db.Table("orders").Count)

	users, err := db.Table("users").Count(r)
	if err != nil {
		return web.Fail(err)
	}

	orderCount, err := orders.Wait()
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(map[string]int{"users": users, "orders": orderCount})
}
```

`Wait` 返回函数的错误，或把其中的 panic 作为错误返回。Laravel 不会自行报告任务的错误，因此请从你的处理器返回它，或自己[报告](/go/docs/errors#reporting-errors)它。

函数的上下文会随请求结束而结束。如果你从不调用 `Wait`，函数仍会运行，但服务器在关闭时不会等待它。对于优雅关闭应当等待的工作，请使用[后台工作](#background-work)。

<a name="tasks-in-a-transaction"></a>
## 事务中的任务

在事务内部，例如在 `db.Transaction` 内部，或在使用 [`RefreshDatabase`](/go/docs/testing#refreshing-the-database) 的测试中，你传给 `task` 包的函数仍然会同时运行，而它们的查询会在事务中运行。事务一次运行一个查询，因此这些函数的查询会在它的连接上轮流进行，而它们的其他工作（例如 HTTP 请求）会同时运行。这意味着用 `task.Run` 加载数据的处理器在测试中的行为与在生产环境中相同。要在事务内部运行你自己的 goroutine，请查阅数据库指南中关于[事务中的并发工作](/go/docs/database#concurrent-work-in-a-transaction)的一节。

<a name="ticks"></a>
## Tick

有时应用的每个进程都在内存中保存状态，例如缓冲起来并每隔几秒刷新的浏览次数，而不是在每个请求上都写入数据库。tick 会在每个运行中的服务器进程和每个[队列工作进程](/go/docs/queues#running-the-worker)中按间隔运行一个函数。请在 `bootstrap/app.go` 的 `Options.Ticks` 中列出你的 tick：

```go
func Options() laravel.Options {
	return laravel.Options{
		// ...
		Ticks: []laravel.Tick{
			{
				Name:          "flush-view-counts",
				Every:         10 * time.Second,
				When:          func(host laravel.Host) bool { return host.IsServer() },
				Run:           flushViewCounts,
				RunOnShutdown: true,
			},
		},
	}
}

func flushViewCounts(ctx context.Context) error {
	return services.From(ctx).ViewCounts.Flush(ctx)
}
```

这里的 `ViewCounts` 代表你自己的一个服务，它在内存中缓冲计数。tick 的 `Run` 函数收到的上下文携带应用，因此你的服务、配置、查询和日志在其中都能像在处理器中一样工作。Laravel 会像[报告](/go/docs/errors#reporting-errors)处理器的错误或 panic 那样报告 tick 的错误或 panic，而下一次 tick 仍会照常运行。[扩展包](/go/docs/packages)在其 `Register` 方法中用 `app.Ticks` 添加 tick。

间隔从上一次 tick 结束时开始计算，因此 tick 永远不会重叠。你可以用这些字段配置 tick：

| 字段 | 作用 |
| --- | --- |
| `Name` | 在日志行和[测试](#testing-ticks)中命名 tick。每个 tick 都需要自己独有的名称。 |
| `Immediately` | 在进程启动时立即运行第一次 tick，而不是等一个间隔之后。 |
| `Jitter` | 在间隔基础上随机延长或缩短最多这么多时间，这样同时启动的进程不会同步触发 tick。它必须短于 `Every`。 |
| `RunOnShutdown` | 在进程停止时最后运行一次 tick，时机是在进行中的请求、任务和后台工作完成之后，这样它们缓冲的内容不会丢失。 |
| `When` | 只在函数返回 `true` 的[宿主](#choosing-where-ticks-run)中运行 tick。 |

tick 会在 `serve` 中、在每个[队列工作进程](/go/docs/queues#running-the-worker)（`queue:work`）中，以及在实现了 `WithTicks() bool` 的[长时间运行的控制台命令](/go/docs/console#long-running-commands)中运行。其他命令、调度器和测试不会自行运行它们。

> [!NOTE]
> 每个匹配的进程都会独立运行每个 tick。对于应在所有服务器上只运行一次，或在一天中某个时刻运行的工作，请改用[调度器](/go/docs/scheduling)。

<a name="choosing-where-ticks-run"></a>
### 选择 tick 在哪里运行

有些 tick 只适用于某一类进程。例如，如果只有 HTTP 请求会递增你缓冲的浏览次数，那么队列工作进程就没有什么可刷新的。在 tick 上设置 `When` 来检查当前的 `laravel.Host`，并在 tick 应该运行时返回 `true`（Laravel 在每次 tick 之前调用 `When`，因此你也可以检查配置值）：

```go
Ticks: []laravel.Tick{
	{
		Name:  "flush-view-counts",
		Every: 10 * time.Second,
		When:  func(host laravel.Host) bool { return host.IsServer() },
		Run:   flushViewCounts,
	},
	{
		Name:  "flush-job-metrics",
		Every: 10 * time.Second,
		When:  func(host laravel.Host) bool { return host.IsWorker() },
		Run:   flushJobMetrics,
	},
	{
		Name:  "flush-priority-metrics",
		Every: 10 * time.Second,
		When: func(host laravel.Host) bool {
			return host.IsWorker() && slices.Contains(host.Queues, "high")
		},
		Run: flushPriorityMetrics,
	},
}
```

`host.IsServer()` 匹配 HTTP 服务器，`host.IsWorker()` 匹配 `queue:work`（带有 `host.Connection` 和 `host.Queues`），`host.IsCommand()` 匹配启用 tick 的[长时间运行的命令](/go/docs/console#long-running-commands)（带有 `host.Command`）。

你也可以在应用的任何位置检查当前宿主，例如在任务或服务内部，方法是调用 `laravel.CurrentHost(ctx)`。在一次性的控制台命令和测试中，它返回 `false`：

```go
if host, ok := laravel.CurrentHost(ctx); ok && host.IsWorker() {
	// Running in a queue worker...
}
```

<a name="testing-ticks"></a>
### 测试 tick

测试不会按定时器运行 tick。要在测试中运行 tick，请用 tick 的名称调用客户端的 `Tick` 方法，然后对 tick 所做的事进行断言。使用 [`RefreshDatabase`](/go/docs/testing#refreshing-the-database) 时，tick 的查询会在客户端的事务中运行：

```go
func TestFlushingSavesViewCounts(t *testing.T) {
	client := tests.New(t)

	if err := client.Tick("flush-view-counts"); err != nil {
		t.Fatal(err)
	}

	// Assert on what the tick saved...
}
```
