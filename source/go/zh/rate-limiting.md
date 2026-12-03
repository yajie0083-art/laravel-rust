# 速率限制

- [简介](#introduction)
    - [缓存配置](#cache-configuration)
- [路由限流](#throttling-routes)
    - [请求如何计数](#how-requests-are-counted)
    - [多个限制](#several-limits)
    - [所有客户端共用一个限制](#one-limit-for-every-client)
    - [为每个请求选择限制](#choosing-a-limit-for-each-request)
    - [响应](#responses)
- [为自己的代码限流](#limiting-your-own-code)
    - [只统计部分尝试](#counting-only-some-attempts)
    - [在请求之外](#outside-a-request)
- [测试](#testing)

<a name="introduction"></a>
## 简介

速率限制让你可以限制某个操作在给定时间窗口内发生的频率。例如，你可以允许每个用户每分钟发布 60 条消息。一旦用户超出该限制，Laravel 会用 `429 Too Many Requests` 响应拒绝其接下来的请求。

速率限制还能帮助应用抵御暴力破解登录尝试，避免高流量的 API 客户端拖慢其他用户的应用体验，并让后台任务保持在其调用的第三方 API 的配额之内。

<a name="cache-configuration"></a>
### 缓存配置

Laravel 在应用的默认[缓存存储](/go/docs/cache)中记录速率限制的尝试。`memory`、`database` 和 `redis` 存储都支持速率限制。由于 `memory` 存储仅存在于单个进程内，并会在进程重启时重置，因此只应在本地开发和测试中使用。在生产环境中，请使用 `database` 或 `redis` 存储，这样速率限制的计数才能跨部署保留，并在每台应用服务器之间共享。`discard` 存储完全不保存计数，因此使用 `discard` 存储时，Laravel 不会限制任何操作。

<a name="throttling-routes"></a>
## 路由限流

要限制客户端调用某个路由的频率，请在路由文件中附加来自 `middleware` 包的限流中间件。例如，下面这个路由允许每个客户端每分钟最多发布 60 条消息：

```go
package routes

import (
	"go.laravel.com/config"
	"go.laravel.com/middleware"
	"go.laravel.com/routing"

	"app/handlers/messages"
)

func API(route *routing.Router, cfg *config.Config) {
	route.Post("/messages", messages.Store).
		Middleware(middleware.ThrottlePerMinute(60))
}
```

除了 `middleware.ThrottlePerMinute`，你还可以使用 `middleware.ThrottlePerSecond`、`middleware.ThrottlePerHour`、`middleware.ThrottlePerDay`，或使用 `middleware.ThrottlePer` 传入自定义的时间跨度，例如 `middleware.ThrottlePer(100, 5*time.Minute)`。每个函数都返回一个 `middleware.Throttle` 值，你可以通过链式方法进一步调整。

限制并不会在时间窗口结束时一次性重置。Laravel 使用的是[令牌桶](https://en.wikipedia.org/wiki/Token_bucket)算法：客户端可以一次性用完自己的全部配额，然后在之后的时间里平稳地恢复尝试次数。在每分钟 60 次请求的限制下，如果一个客户端在几秒内发出了 60 次请求，它大约一秒后就能发出下一个请求，此后每秒再增加一个。

由于 `Throttle` 就是普通的[中间件](/go/docs/middleware)，你还可以把它附加到路由组和中间件组上。要限制 API 中的所有路由，请在 `bootstrap/app.go` 中给 `api` 中间件组追加一个限流：

```go
Middleware: func(m *laravel.Middleware, cfg *config.Config) {
	m.API.Append(middleware.ThrottlePerMinute(60))
},
```

具有相同限制的路由会按客户端共享计数。例如，一个对上面的 `/messages` 发出 60 次请求的客户端，在其他任何限制为每分钟 60 次的路由上也都已用完了配额。要让某个路由拥有独立的计数，请用桶名称链式调用 `WithBucket`：

```go
route.Post("/uploads", uploads.Store).
	Middleware(middleware.ThrottlePerMinute(60).WithBucket("uploads"))
```

如果一个路由位于多个各自带有限流的组中，每个限流都会统计该请求。若要让某个路由不受某个组的限流影响，例如监控服务轮询的健康检查路由，请在该路由上调用 [`Without`](/go/docs/middleware#excluding-middleware)：

```go
route.Get("/status", status.Show).Without(middleware.Throttle{})
```

<a name="how-requests-are-counted"></a>
### 请求如何计数

每个限流为每个客户端维护独立的计数。对于已登录用户，Laravel 按用户 ID 计数，因此该用户在所有设备和 IP 地址上的请求共用一个限制。对于访客，Laravel 按 IP 地址计数，其地址以[可信代理](/go/docs/middleware#trusting-proxies)报告的为准。

Laravel 从会话中查找已登录用户，或从[请求守卫](/go/docs/authentication#stateless-authentication)中查找，例如读取 API 令牌的 `apitokens.User` 守卫。由于请求守卫是在 `auth.Via` 内部完成登录的，请把限流放在 `auth.Via` 之后，这样限流才能识别出用户，而不是退回到用户的 IP 地址：

```go
import "go.laravel.com/auth"

route.Middleware(auth.Via(apitokens.User), middleware.ThrottlePerMinute(60)).
	Get("/me", users.Me)
```

<a name="several-limits"></a>
### 多个限制

有时单个时间窗口不够用。例如，一个导出路由可能允许每分钟突发 10 次导出，同时把每天的总使用量限制在 100 次。用额外的 `rate.Limit` 值链式调用 `WithLimits`。只有同时处于每个限制之内，请求才会到达处理器：

```go
route.Prefix("/exports").
	Middleware(middleware.ThrottlePerMinute(10).WithLimits(rate.PerDay(100))).
	Group(func(route *routing.Router) {
		// ...
	})
```

<a name="one-limit-for-every-client"></a>
### 所有客户端共用一个限制

有些限制保护的是整个应用而不是每个用户，例如限制所有流量中每分钟的注册总数。链式调用 `Globally` 让所有客户端共用一个计数，并用 `WithBucket` 给限流一个桶名称，以免它的计数与其他全局限流冲突：

```go
route.Post("/signups", signups.Store).
	Middleware(middleware.ThrottlePerMinute(1000).WithBucket("signups").Globally())
```

<a name="choosing-a-limit-for-each-request"></a>
### 为每个请求选择限制

当合适的限制取决于调用方时，例如付费计划拥有更高的 API 配额，请编写一个[中间件](/go/docs/middleware#defining-middleware)，为每个请求构建 `Throttle` 并调用其 `Handle` 方法。

例如，假设每个 `models.User` 属于一个 `models.Team`，该团队的计划设置了 `APIRequestsPerMinute`。这个中间件链式调用 `WithKey`，让已登录用户所在团队的每个成员共用一个计数，并为访客提供更低的限制，按 IP 地址计数：

```go
package teams

import (
	"fmt"

	"go.laravel.com/auth"
	"go.laravel.com/middleware"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

// ThrottleAPI 将每个团队的 API 请求限制在其计划的上限内。
type ThrottleAPI struct{}

func (ThrottleAPI) Handle(r *web.Request, next web.Next) *web.Response {
	if !auth.Check(r) {
		return middleware.ThrottlePerMinute(10).Handle(r, next)
	}

	user := r.User[models.User]()

	team, err := model.Find[models.Team](r, user.TeamID)
	if err != nil {
		return web.Fail(err)
	}

	return middleware.ThrottlePerMinute(team.APIRequestsPerMinute).
		WithKey(fmt.Sprintf("team:%d", team.ID)).
		Handle(r, next)
}
```

`WithBucket` 命名的是被计数的功能或路由组，而 `WithKey` 选择计数跟踪的是谁的请求，用来替代已登录用户或 IP 地址；`Globally` 则让所有客户端共用一个计数。你可以组合使用 `WithBucket` 和 `WithKey`，为使用同一 key 的每个功能保留独立的计数。带桶的限流在命名计数时不包含限制值，因此当团队计划的限制发生变化时，桶会沿用团队已有的用量。

然后把 `teams.ThrottleAPI` 附加到 `routes/web.go` 中的路由或路由组上：

```go
package routes

import (
	"go.laravel.com/config"
	"go.laravel.com/routing"

	"app/handlers/projects"
	"app/teams"
)

func Web(route *routing.Router, cfg *config.Config) {
	route.Prefix("/api").
		Middleware(teams.ThrottleAPI{}).
		Group(func(route *routing.Router) {
			route.Get("/projects", projects.Index)
			route.Post("/projects", projects.Store)
		})
}
```

<a name="responses"></a>
### 响应

Laravel 会为限流路由的每个响应添加两个响应头，分别给出该路由的限制和客户端剩余的尝试次数：

```text
X-RateLimit-Limit: 60
X-RateLimit-Remaining: 42
```

超出限制的请求永远不会到达你的处理器。Laravel 会改为返回 `429 Too Many Requests` 和一个 `Retry-After` 响应头，后者给出客户端在再次尝试之前应等待的秒数。

由于 `429` 响应来自 `*rate.TooManyAttemptsError` [错误](/go/docs/errors)，Laravel 会为期望 JSON 的请求渲染 JSON，其他情况下渲染错误页面。要渲染自己的响应，例如一个显示剩余等待时间的 Inertia 页面，请在 `bootstrap/app.go` 中 `Errors` 选项的 `Render` 函数里检查该错误。Laravel 仍会把速率限制响应头添加到你的响应中：

```go
import (
	"errors"
	"math"

	"go.laravel.com/inertia"
	"go.laravel.com/rate"
	"go.laravel.com/web"
)

Errors: web.Errors{
	Render: func(r *web.Request, err error) *web.Response {
		tooMany, ok := errors.AsType[*rate.TooManyAttemptsError](err)
		if !ok || r.ExpectsJSON() {
			return nil
		}

		seconds := max(int(math.Ceil(tooMany.RetryAfter.Seconds())), 1)

		return inertia.Render("Errors/TooManyAttempts", inertia.Props{"seconds": seconds}).
			WithStatus(429)
	},
},
```

<a name="limiting-your-own-code"></a>
## 为自己的代码限流

并非每个速率限制都属于整个路由。你可能需要在一个更大的处理器中把用户限制为每分钟发送 5 条消息，或对后台任务调用第三方 API 进行限流。对于这些情况，请直接调用 `rate` 包中的函数。每个函数都先接收一个上下文（在处理器中就是请求），然后是一个字符串 key，用于命名你在限制什么，例如 `messages:` 后跟用户 ID。

`rate.Attempt` 记录一次尝试，并检查它是否在限制之内。当尝试被允许时，它返回剩余的 `rate.Quota`；当尝试被限流时，它返回一个 `*rate.TooManyAttemptsError`。在处理器中，把错误传给 `web.Fail`，被限流的调用就会得到与 `Throttle` 相同的 `429` 响应。下面这个处理器位于一个要求用户登录的路由上，它允许每个用户每分钟发送 5 条消息：

```go
package messages

import (
	"fmt"

	"go.laravel.com/rate"
	"go.laravel.com/web"

	"app/models"
)

func Store(r *web.Request) *web.Response {
	user := r.User[models.User]()

	if _, err := rate.Attempt(r, fmt.Sprintf("messages:%d", user.ID), rate.PerMinute(5)); err != nil {
		return web.Fail(err)
	}

	// 发送消息...

	return web.Back()
}
```

要对同一个操作施加多个时间窗口的限制（就像路由中间件上的 `WithLimits`），请在第一个限制之后传入额外的限制。只有同时处于每个限制之内，尝试才会被允许。请给每个限制不同的时间跨度，因为一个 key 会为每个时间跨度保留一个计数：

```go
_, err := rate.Attempt(r, fmt.Sprintf("messages:%d", user.ID), rate.PerMinute(5), rate.PerDay(100))
```

<a name="counting-only-some-attempts"></a>
### 只统计部分尝试

有时只有失败的尝试才应该计入限制。例如在登录表单上，你希望限制反复输错密码，但不把成功登录计入其中。调用 `rate.Check` 可以在不统计尝试的情况下检查剩余容量，只在尝试失败时调用 `rate.Hit`，并在成功时调用 `rate.Clear` 重置计数。

下面这个登录处理器允许每个邮箱地址和 IP 地址每分钟失败 5 次，并在用户登录成功后清除计数：

```go
package sessions

import (
	"errors"
	"strings"

	"go.laravel.com/auth"
	"go.laravel.com/rate"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"
)

type Login struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

func (f *Login) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Email, rule.Required, rule.Email),
		rule.Field(&f.Password, rule.Required),
	)
}

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[Login]()
	if err != nil {
		return web.Fail(err)
	}

	limit := rate.PerMinute(5)

	key := "login:" + strings.ToLower(form.Email) + "|" + r.IP()

	if _, err := rate.Check(r, key, limit); err != nil {
		if tooMany, ok := errors.AsType[*rate.TooManyAttemptsError](err); ok {
			return web.Fail(tooMany.On(
				"email",
				"Too many login attempts. Please try again in :seconds seconds.",
			))
		}

		return web.Fail(err)
	}

	if err := auth.Attempt(r, form.Email, form.Password, false); err != nil {
		if _, failed := errors.AsType[*web.InputError](err); failed {
			if hitErr := rate.Hit(r, key, limit); hitErr != nil {
				return web.Fail(hitErr)
			}
		}

		return web.Fail(err)
	}

	if err := rate.Clear(r, key); err != nil {
		return web.Fail(err)
	}

	return auth.RedirectIntended("/dashboard")
}
```

在表单上，`429` 页面会替换登录页面，用户会丢失已经输入的内容。因此这个处理器调用了错误的 `On` 方法，把它转换成 `email` 字段上的验证错误。Laravel 会把用户连同其输入一起送回表单并显示该消息，其中 `:seconds` 会被替换为等待时间，向上取整到整秒。

<a name="outside-a-request"></a>
### 在请求之外

在[队列任务](/go/docs/queues)中，从 `Handle` 返回 `*rate.TooManyAttemptsError` 会让任务重新回到队列，直到速率限制允许它运行，而不是让任务失败。例如，下面这个任务无论有多少工作进程在运行，都会遵守邮件服务商每秒 14 封的发送限制：

```go
package jobs

import (
	"context"
	"time"

	"go.laravel.com/queue"
	"go.laravel.com/rate"
)

type SendNewsletter struct {
	UserID int64
}

func (SendNewsletter) JobOptions() queue.Options {
	return queue.Options{RetryFor: time.Hour}
}

func (j SendNewsletter) Handle(ctx context.Context) error {
	if _, err := rate.Attempt(ctx, "newsletter", rate.PerSecond(14)); err != nil {
		return err
	}

	// 发送简报...

	return nil
}
```

由于一个被限流的任务可能在真正运行之前被释放很多次，请给任务设置 `RetryFor`，而不是固定的尝试次数。如果下一次可用的尝试时间超出了任务的 `RetryFor`，工作进程会立即以 `*rate.TooManyAttemptsError` 让任务失败，而不是让它继续等待。要同时限制真正的失败次数、又允许释放重试，请设置 `MaxErrors`，详见[限制错误](/go/docs/queues#limiting-errors)。

如果你希望在任务遇到速率限制时自定义行为，例如丢弃这份简报，请用 `errors.AsType` 检查错误，而不是返回它。返回 `nil` 会在不发送任何内容的情况下结束任务：

```go
_, err := rate.Attempt(ctx, "newsletter", rate.PerSecond(14))
if _, ok := errors.AsType[*rate.TooManyAttemptsError](err); ok {
	return nil
}
if err != nil {
	return err
}

// 发送简报...
```

<a name="testing"></a>
## 测试

每个测试都会用空的 `memory` 缓存构建自己的应用，因此速率限制的计数绝不会在测试之间泄漏。要验证限制会随时间恢复，请[向前推进时间](/go/docs/testing#time-travel)，而不是 sleep：

```go
package feature_test

import (
	"testing"
	"time"

	"app/tests"
)

func TestMessagesAreThrottled(t *testing.T) {
	client := tests.New(t)

	for range 60 {
		client.PostJSON("/api/messages", map[string]any{"body": "Hello"}).AssertOK()
	}

	client.PostJSON("/api/messages", map[string]any{"body": "Hello"}).
		AssertTooManyRequests().
		AssertHeader("X-RateLimit-Remaining", "0")

	client.Travel(2 * time.Minute)

	client.PostJSON("/api/messages", map[string]any{"body": "Hello"}).AssertOK()
}
```

测试请求默认来自 `192.0.2.1`。使用 `WithIP` 模拟多个访客客户端，或使用 `ActingAs` 测试按用户计算的限制：

```go
client.WithIP("203.0.113.7").PostJSON("/api/messages", map[string]any{"body": "Hello"}).AssertOK()

client.ActingAs(&user).PostJSON("/api/messages", map[string]any{"body": "Hello"}).AssertOK()
```
