# 中间件

- [简介](#introduction)
- [定义中间件](#defining-middleware)
    - [中间件与响应](#middleware-and-responses)
- [注册中间件](#registering-middleware)
    - [全局中间件](#global-middleware)
    - [为路由分配中间件](#assigning-middleware-to-routes)
    - [中间件组](#middleware-groups)
    - [排除中间件](#excluding-middleware)
    - [执行顺序](#ordering)
- [带设置的中间件](#middleware-with-settings)
- [Laravel 的默认中间件](#laravels-default-middleware)
    - [自定义默认中间件](#customizing-the-defaults)
    - [信任代理](#trusting-proxies)
    - [信任主机](#trusting-hosts)
    - [安全响应头](#security-headers)
- [速率限制](#rate-limiting)
- [缓存响应头](#cache-headers)
- [标准中间件](#standard-middleware)

<a name="introduction"></a>
## 简介

中间件可以检查并过滤进入应用的 HTTP 请求。例如，Laravel 自带一个中间件，用来检查用户是否已登录。如果用户尚未登录，中间件会将其重定向到应用的登录页；如果已经登录，中间件则让请求继续传递给处理器。

除了认证之外，你还可以为自己的各种任务编写中间件。例如，一个中间件可以检查用户是否拥有付费订阅，另一个中间件可以为每个响应添加一个响应头。Laravel 自身包含若干中间件，比如用于启动会话、为表单提供跨站请求伪造防护的中间件。你自己的中间件通常放在它们所属功能的包中，例如检查订阅的中间件放在 `billing` 包中。

Laravel 还会限制每个请求体的大小以及每个请求可以花费的时间。这些限制是在路由上设置的，而不是通过中间件。要了解更多，请查看路由指南中[请求限制](/go/docs/routing#request-limits)和[超时](/go/docs/routing#timeouts)两节。

<a name="defining-middleware"></a>
## 定义中间件

中间件是一个带有 `Handle` 方法的类型。`Handle` 接收请求和 `next`（一个把请求传递给应用其余部分的函数），并返回响应。由于每个中间件都位于其功能的包中，使用它的路由读起来很自然，例如 `billing.Subscribed{}`。例如，下面这个中间件会把没有订阅的用户送到定价页：

```go
package billing

import (
	"go.laravel.com/web"

	"app/models"
	"app/store"
)

// Subscribed 把没有有效订阅的用户送到定价页。
type Subscribed struct{}

func (Subscribed) Handle(r *web.Request, next web.Next) *web.Response {
	user := r.User[models.User]()

	subscribed, err := store.HasSubscription(r, user.ID)
	if err != nil {
		return web.Fail(err)
	}
	if !subscribed {
		return web.Redirect("/pricing")
	}

	return next(r)
}
```

如果用户没有订阅，中间件会以一个重定向作为响应，并且永远不会调用 `next`，因此处理器不会运行。如果查询失败，`web.Fail(err)` 会把错误变成[错误响应](/go/docs/errors)，就像在处理器中一样。否则，`next(r)` 会把请求继续向应用内部传递，中间件则返回传回来的响应。

中间件像处理器一样从 `r` 中读取它需要的内容：响应头和输入，用 `r.PathValue` 读取路由参数，用 `r.User` 读取已登录用户，用 `services.From(r)` 取得应用的[服务](/go/docs/services)。请记住，`Subscribed` 会读取已登录用户，因此它必须运行在 `auth.Authenticate` 之后的路由上。要把一个值交给处理器，比如子域名所指定的账户，请把这个值放进请求的上下文中。要了解怎么做，请查看上下文指南中[添加自己的值](/go/docs/context#adding-values-of-your-own)一节。

> [!NOTE]
> 这个例子只读取了用户。读取请求体输入（例如使用 `r.Bind`）会读取请求体，而全局中间件在 Laravel 读取路由的请求限制之前就会运行。要了解如何安全地读取和转换输入，请查看请求指南中[中间件中的输入](/go/docs/requests#input-in-middleware)一节。

有些中间件足够简短，单独定义一个类型反而显得累赘。你可以把这样的中间件写成一个函数，并用 `web.MiddlewareFunc` 转换它。例如，下面这个中间件要求搜索引擎不要索引预览页面：

```go
func noIndex(r *web.Request, next web.Next) *web.Response {
	return next(r).WithHeader("X-Robots-Tag", "noindex")
}

route.Get("/preview", preview.Show).Middleware(web.MiddlewareFunc(noIndex))
```

<a name="middleware-and-responses"></a>
### 中间件与响应

有些中间件在处理器之后才完成自己的工作，比如为每个响应添加一个响应头。`next` 之前的代码在你的处理器之前运行，之后的代码则在响应就绪后运行。例如，下面这个中间件测量请求耗时，并向响应添加一个 `Server-Timing` 响应头：

```go
package metrics

import (
	"fmt"
	"time"

	"go.laravel.com/web"
)

// Timing 在 Server-Timing 响应头中报告应用处理请求的耗时。
type Timing struct{}

func (Timing) Handle(r *web.Request, next web.Next) *web.Response {
	start := time.Now()

	res := next(r)
	res.Header.Set("Server-Timing", fmt.Sprintf("app;dur=%d", time.Since(start).Milliseconds()))

	return res
}
```

即使处理器失败，`next` 也总是返回一个响应。到那时，Laravel 已经把处理器的错误变成了错误页面，因此你的中间件会在 `res.Status` 中看到 `404` 或 `500` 之类的状态码，它添加的响应头也会到达错误页面。

要在响应发送之后做点什么，比如删除临时文件，请用 `r.OnFinish` 注册一个函数。要了解更多，请查看上下文指南中[在响应之后运行工作](/go/docs/context#running-work-after-the-response)一节。

<a name="registering-middleware"></a>
## 注册中间件

<a name="global-middleware"></a>
### 全局中间件

要让某个中间件在应用收到的每个 HTTP 请求上运行，例如上面的 `metrics.Timing` 中间件，请把它追加到全局中间件中。使用 `bootstrap/app.go` 中的 `Middleware` 选项，它的函数会接收 Laravel 的默认中间件：

```go
package bootstrap

import (
	laravel "go.laravel.com"
	"go.laravel.com/config"

	"app/metrics"
)

func Options() laravel.Options {
	return laravel.Options{
		// ...

		Middleware: func(m *laravel.Middleware, cfg *config.Config) {
			m.Global.Append(metrics.Timing{})
		},
	}
}
```

`Append` 会把中间件添加到全局中间件的末尾，也就是最靠近处理器的位置，`Prepend` 则把它添加到开头。函数的第二个参数是应用的[配置](/go/docs/configuration)，因此你可以只在某些环境下添加某个中间件。例如，下面这段代码只在调试模式开启时添加计时响应头：

```go
Middleware: func(m *laravel.Middleware, cfg *config.Config) {
	if cfg.App.Debug {
		m.Global.Append(metrics.Timing{})
	}
},
```

<a name="assigning-middleware-to-routes"></a>
### 为路由分配中间件

大多数中间件只属于某些路由，而不是所有路由。要为单个路由分配中间件，请在路由文件中把 `Middleware` 链接到路由定义上：

```go
import (
	"go.laravel.com/auth"
	"go.laravel.com/config"
	"go.laravel.com/routing"

	"app/handlers/profile"
)

func Web(route *routing.Router, cfg *config.Config) {
	route.Get("/profile", profile.Show).Middleware(auth.Authenticate{})
}
```

要为多个路由分配中间件，请在路由器上调用 `Middleware`。它返回一个[路由组](/go/docs/routing#route-groups)，组中的所有路由都会运行该中间件：

```go
account := route.Middleware(auth.Authenticate{})

account.Get("/profile", profile.Show)
account.Get("/invoices", invoices.Index)
```

要一次分配多个中间件，请把它们全部传给 `Middleware`。Laravel 会按你列出的顺序运行它们，因此在下面的例子中，`auth.Authenticate` 会先确认用户已登录，然后才由 `auth.RequireVerifiedEmail` 检查其邮箱地址：

```go
route.Get("/billing", subscriptions.Edit).Middleware(auth.Authenticate{}, auth.RequireVerifiedEmail{})
```

<a name="middleware-groups"></a>
### 中间件组

当多个路由共享同一组中间件时，例如需要已登录且邮箱已验证的订阅者才能查看的报表，你可以把这些中间件打包到自己定义的函数中。这样的组不需要注册。从函数中返回列表，并把它传给 `Middleware`：

```go
func subscribers() []web.Middleware {
	return []web.Middleware{auth.Authenticate{}, auth.RequireVerifiedEmail{}, billing.Subscribed{}}
}

route.Prefix("/reports").Middleware(subscribers()...).Group(func(route *routing.Router) {
	// ...
})
```

Laravel 自身还有两个中间件组，每个[路由文件](/go/docs/routing#the-default-route-files)对应一个。`routes/web.go` 中的路由在 `web` 组内运行，`routes/api.go` 中的路由在 `api` 组内运行。要向其中任一组添加中间件，请在 `bootstrap/app.go` 的 `Middleware` 选项中追加它。在下面的例子中，每个 Web 页面都带上计时响应头，每个 API 请求都必须携带 API 密钥，由你自己的 `apikeys.Required` 中间件检查：

```go
Middleware: func(m *laravel.Middleware, cfg *config.Config) {
	m.Web.Append(metrics.Timing{})
	m.API.Append(apikeys.Required{})
},
```

<a name="excluding-middleware"></a>
### 排除中间件

有时某个路由不应该运行其所属组中的某个中间件。例如，订阅已过期的用户仍然需要访问账单页面来续订。请在该路由上链接 `Without`：

```go
account := route.Middleware(auth.Authenticate{}, billing.Subscribed{})

account.Get("/invoices", invoices.Index)
account.Get("/billing", subscriptions.Edit).Without(billing.Subscribed{})
```

`Without` 也会移除 `web` 和 `api` 组中的中间件。例如，Stripe 无法在其 webhook 请求中发送 CSRF 令牌，因此你的 webhook 路由需要跳过 `web` 组的 [CSRF 防护](/go/docs/csrf#excluding-uris-from-protection)。如果多个路由需要同样的例外，例如你所有的 webhook，请改为在路由器上调用 `Without`。在它返回的路由器上注册的每个路由都会跳过该中间件：

```go
import "go.laravel.com/middleware"

hooks := route.Prefix("/webhooks").Without(middleware.ValidateCSRFToken{})

hooks.Post("/stripe", webhooks.Stripe)
hooks.Post("/github", webhooks.GitHub)
```

`Without` 按类型匹配中间件，因此 `Without(billing.Plan{})` 会排除一个 [`billing.Plan`](#middleware-with-settings)，无论它的 `Name` 是什么。要排除你写成函数的中间件，请再次转换同一个函数，例如 `Without(web.MiddlewareFunc(noIndex))`。

`Without` 无法排除全局中间件，因为全局中间件在 Laravel 匹配路由之前就已运行。要改动全局中间件，请[替换或移除](#customizing-the-defaults)它。

<a name="ordering"></a>
### 执行顺序

当请求到达某个路由时，其中间件按以下顺序运行：

1. 全局中间件，它们在每个请求上运行。
2. `web` 或 `api` 中间件组，具体取决于路由定义在 `routes/web.go` 还是 `routes/api.go` 中。[裸路由](/go/docs/routing#the-default-route-files)会跳过这一步。
3. 你分配给包含该路由的[路由组](/go/docs/routing#route-groups)的任何中间件。当组发生嵌套时，外层组的中间件先于内层组运行。
4. 直接附加在路由定义上的任何中间件，例如 `route.Get(...).Middleware(auth.Authenticate{})`。

在每一步中，中间件按你添加它们的顺序运行。在返回途中，它们以相反的顺序看到响应。

全局中间件在 Laravel 匹配路由之前运行，因此对于没有匹配任何路由的请求，它们也会运行。它们同样在 `web` 组启动会话之前运行，所以无法读取[当前路由](/go/docs/routing#accessing-the-current-route)、会话或已登录用户。需要其中任何一项的中间件应放在你的路由上，或放进 `web` 组。路由上的中间件总是在 `StartSession` 和 `auth.Session` 之后运行。如果你要向 `web` 组追加中间件，请在 `bootstrap/app.go` 中添加 `auth.Session` 的那一行之后追加。

要检查路由上的顺序，请列出路由及其中间件。每个路由的中间件会显示在其处理器下方，按运行顺序排列，不包含全局中间件：

```shell
laravel route:list --middleware
```

<a name="middleware-with-settings"></a>
## 带设置的中间件

有些中间件需要从使用它们的路由中取得一个值，例如用户查看某个页面必须拥有的套餐。请把这些设置保存在中间件的字段中。例如，下面这个中间件会返回 `403`，除非已登录用户的套餐正是其 `Name` 字段中的套餐：

```go
package billing

import (
	"net/http"

	"go.laravel.com/web"

	"app/models"
	"app/store"
)

// Plan 禁止套餐不是 Name 的用户。
type Plan struct {
	Name string
}

func (m Plan) Handle(r *web.Request, next web.Next) *web.Response {
	user := r.User[models.User]()

	plan, err := store.PlanOf(r, user.ID)
	if err != nil {
		return web.Fail(err)
	}
	if plan != m.Name {
		return web.Abort(http.StatusForbidden)
	}

	return next(r)
}
```

要在路由上使用 `Plan`，请把它的 `Name` 设成该路由所需的套餐，例如 `billing.Plan{Name: "team"}`。`Plan` 会读取已登录用户，因此请在 `auth.Authenticate` 之后列出它。在下面的例子中，team 套餐的用户可以查看团队成员，但只有 enterprise 套餐的用户可以查看其审计日志：

```go
import "go.laravel.com/auth"

team := route.Middleware(auth.Authenticate{})

team.Get("/team/members", members.Index).Middleware(billing.Plan{Name: "team"})
team.Get("/team/audit-log", auditlog.Index).Middleware(billing.Plan{Name: "enterprise"})
```

<a name="laravels-default-middleware"></a>
## Laravel 的默认中间件

新建的 Laravel 应用已经注册了若干中间件。有些在每个请求上运行，例如去除表单输入首尾空白、应答发往你的 API 的跨域请求的中间件。另一些只为 `web` 组中的路由运行，它们在其中启动会话、加密 Cookie，并为表单提供跨站请求伪造防护。你不需要自己配置其中任何一个，但了解它们各自的作用会有帮助。它们按下列顺序运行，每一个都是 `middleware` 包中的类型：

| 中间件 | 位置 | 作用 |
| --- | --- | --- |
| Trusted proxies | 在所有其他中间件之前 | 除非请求经过[受信任的代理](#trusting-proxies)，否则移除 `X-Forwarded-*` 响应头。 |
| `SecurityHeaders` | 全局 | 为每个响应添加[安全响应头](#security-headers)。 |
| `TrustHosts` | 全局 | 拒绝针对[你的应用不提供服务的主机](#trusting-hosts)的请求。 |
| `HandleCORS` | 全局 | 应答发往你的 API 的[跨域请求](/go/docs/routing#cors)。 |
| `SpoofMethods` | 全局 | 让 [HTML 表单](/go/docs/routing#form-method-spoofing)能够发送 `PUT`、`PATCH` 和 `DELETE` 请求。 |
| `TrimStrings` | 全局 | 去除字符串输入的首尾空白，密码除外。 |
| `ConvertEmptyStrings` | 全局 | 把空字符串输入转换为 `nil`，这样空白字段会被视为缺失。 |
| `EncryptCookies` | `web` | 加密你设置的 [Cookie](/go/docs/cookies)，并在它们返回时解密。 |
| `StartSession` | `web` | 在请求之前加载[会话](/go/docs/session)，并在请求之后保存。 |
| `ValidateCSRFToken` | `web` | 拒绝会改变状态的跨站请求，详见 [CSRF 防护](/go/docs/csrf)。 |

`api` 组是空的。新建应用还会在 `bootstrap/app.go` 中向 `web` 组追加两个中间件。[`auth.Session`](/go/docs/authentication#the-session-middleware) 负责找到已登录用户，[`inertia.Middleware`](/go/docs/inertia#the-inertia-middleware) 负责渲染你的 Inertia 页面。

<a name="customizing-the-defaults"></a>
### 自定义默认中间件

有时某个默认中间件需要不同的设置，或者根本不需要。例如，你可能希望除 webhook 之外处处启用 CSRF 防护，让用户的个人简介不被去除空白，或者让空字符串保持为字符串。`m.Replace` 会在原位置换入一个使用其他设置的中间件，`m.Remove` 则移除某个中间件。两者都会查找全局中间件以及 `web`、`api` 组，因此你不需要指明组名。如果该中间件出现在不止一处，那么每一处都会被替换或移除：

```go
import (
	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/middleware"
)

Middleware: func(m *laravel.Middleware, cfg *config.Config) {
	m.Replace(middleware.ValidateCSRFToken{Except: []string{"webhooks/*"}})
	m.Replace(middleware.TrimStrings{Except: []string{"profile.bio"}})

	m.Remove(middleware.ConvertEmptyStrings{})
},
```

`TrimStrings` 和 `ConvertEmptyStrings` 接受 `Except` 中要豁免的字段。嵌套字段用点号表示，因此 `profile.bio` 表示 `profile` 中的 `bio` 字段。

你的 `Middleware` 函数会在每个[扩展包](/go/docs/packages#middleware)添加完自己的中间件之后运行，因此你也可以对扩展包的中间件使用 `m.Replace` 和 `m.Remove`。

<a name="trusting-proxies"></a>
### 信任代理

当应用运行在负责终止 TLS 的负载均衡器之后时，负载均衡器会在 `X-Forwarded-*` 响应头中描述原始请求：访客的 IP 地址，以及他们是否使用了 HTTPS。任何客户端都能发送这些响应头，因此除非请求经过你信任的代理，否则 Laravel 会忽略它们。没有受信任的代理时，`r.IP()` 返回的是负载均衡器的地址，应用生成的 URL 也以 `http://` 开头。

在 `bootstrap/app.go` 的 `Middleware` 选项中列出负载均衡器的 IP 地址或网段：

```go
Middleware: func(m *laravel.Middleware, cfg *config.Config) {
	m.Proxies = []string{"10.0.0.0/8"}
},
```

如果你不知道负载均衡器的地址，例如在地址会变化的云负载均衡器之后，你可以用 `"*"` 信任所有代理。此时访客的 IP 地址取 `X-Forwarded-For` 中的第一个。

在 [Laravel Cloud](https://laravel.com/cloud) 上，你无需做任何配置。除非你自己列出代理，否则 Laravel 在那里信任所有代理。

> [!WARNING]
> 只有当你的负载均衡器会替换访客发送的任何 `X-Forwarded-For` 响应头时，才可以信任 `"*"`。否则，第一个地址就是访客自己声称的地址，访客就可能选择[速率限制](/go/docs/rate-limiting)所统计的地址。

<a name="trusting-hosts"></a>
### 信任主机

Laravel 会根据请求的主机构建绝对 URL，例如密码重置链接，因此伪造的 `Host` 响应头可能把这些链接指向其他站点。在生产环境中，Laravel 只应答针对 `APP_URL` 中的主机及其子域的请求，其他主机会收到 `400 Bad Request`。在 `local` 和 `testing` 环境中，Laravel 不检查主机，因此你可以在任何地址上开发。

如果你的应用还服务其他主机，请把 `TrustHosts` 替换为一个列出这些主机的中间件。该列表会替换默认值，所以也要包含 `APP_URL` 的主机。`*.example.com` 表示 `example.com` 的所有子域，但不包括 `example.com` 本身：

```go
Middleware: func(m *laravel.Middleware, cfg *config.Config) {
	m.Replace(middleware.TrustHosts{
		Hosts: []string{"example.com", "*.example.com", "example.org"},
	})
},
```

<a name="security-headers"></a>
### 安全响应头

Laravel 会为每个响应添加两个安全响应头，包括错误页面和 `public` 目录中的文件，以保护访客免受点击劫持和内容嗅探的威胁：

| 响应头 | 作用 |
| --- | --- |
| `X-Frame-Options: SAMEORIGIN` | 阻止其他站点用 `<iframe>` 显示你的页面，同时你自己的页面仍然可以这样做。 |
| `X-Content-Type-Options: nosniff` | 告诉浏览器使用你发送的 `Content-Type`，而不是根据响应的内容猜测其类型。 |

如果某个响应已经设置了其中任一响应头，Laravel 会保留你提供的值。如果你的负载均衡器或 CDN 已经添加了这些响应头，你可以用 `m.Remove(middleware.SecurityHeaders{})` 移除该中间件。

有时某个页面需要出现在其他站点上，例如客户要嵌入的小部件。`SecurityHeaders` 是全局中间件，因此单个路由无法用 `Without` 跳过它。此时，请在 `bootstrap/app.go` 中把 `SecurityHeaders` 移入 `web` 组；如果你希望 API 的响应保留这些响应头，也把它移入 `api` 组：

```go
Middleware: func(m *laravel.Middleware, cfg *config.Config) {
	m.Remove(middleware.SecurityHeaders{})

	m.Web.Prepend(middleware.SecurityHeaders{})
	m.API.Prepend(middleware.SecurityHeaders{})
},
```

然后在 `routes/web.go` 中把小部件的路由排除 `SecurityHeaders`：

```go
route.Get("/widget", widget.Show).Without(middleware.SecurityHeaders{})
```

请记住，一旦 `SecurityHeaders` 只在 `web` 和 `api` 组中运行，`public` 中的文件，以及未匹配任何路由的路径所返回的 `404` 页面，就不再带有这些响应头。

<a name="rate-limiting"></a>
## 速率限制

有些路由很容易被滥用，例如给你发送邮件的联系表单，或执行昂贵工作的 API 端点。为了保护它们，你可以给路由添加 `Throttle` 中间件，限制每个客户端可以发起的请求数量。一旦客户端超出限制，Laravel 会返回 `429 Too Many Requests`，直到经过足够的时间。例如，下面这个路由每分钟最多接受每个客户端发来的 60 条消息：

```go
import "go.laravel.com/middleware"

route.Post("/messages", messages.Store).Middleware(middleware.ThrottlePerMinute(60))
```

要了解更多，包括如何分别为每个用户设置限制，以及如何在一个路由上设置多个限制，请查看[速率限制文档](/go/docs/rate-limiting)。

<a name="cache-headers"></a>
## 缓存响应头

有些响应对每个访客看起来都一样，例如定价页展示的套餐列表。要让浏览器和 CDN 缓存某个路由的响应，请给该路由或某个组添加 `CacheHeaders`。`CacheHeaders` 会为 `GET` 和 `HEAD` 请求的成功响应设置 `Cache-Control` 响应头，因此错误页面永远不会被缓存。例如，下面这个位于 `routes/api.go` 中的路由允许任何缓存保留套餐列表一小时：

```go
import (
	"time"

	"go.laravel.com/middleware"
)

route.Get("/plans", plans.Index).Middleware(middleware.CacheHeaders{
	Public: true,
	MaxAge: time.Hour,
	ETag:   true,
})
```

`Public` 允许 CDN 等共享缓存存储响应，`Private` 则只允许访客的浏览器存储。`MaxAge` 是响应保持新鲜的时间。其他字段，例如 `NoStore` 和 `SharedMaxAge`，用于设置 `Cache-Control` 的其余指令。

使用 `ETag` 时，已经拥有响应当前版本的浏览器会收到空的 `304 Not Modified`，而不是响应体。你的处理器仍会运行，因此 ETag 节省的是带宽，而不是构建响应的工作。

> [!WARNING]
> `web` 组会在其响应上设置 Cookie，例如会话 Cookie，而共享缓存不应保留设置了 Cookie 的响应。只在 `web` 组之外的路由上使用 `Public`，例如你的 API 路由，绝不要在展示已登录用户任何信息的响应上使用它。

<a name="standard-middleware"></a>
## 标准中间件

Go 的许多中间件都是为 `net/http` 编写的，形式是接收一个 `http.Handler` 并返回另一个 `http.Handler` 的函数。要把这样的函数用作 Laravel 中间件，请用 `web.WrapMiddleware` 包装它。之后你就可以在本页出现中间件的任何地方使用这个包装后的中间件。例如，下面这段代码使用 `unrolled/secure` 包为每个响应添加 `Referrer-Policy` 和 `Permissions-Policy` 响应头：

```go
import (
	"github.com/unrolled/secure"

	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/web"
)

Middleware: func(m *laravel.Middleware, cfg *config.Config) {
	headers := secure.New(secure.Options{
		ReferrerPolicy:    "strict-origin-when-cross-origin",
		PermissionsPolicy: "camera=(), microphone=(), geolocation=()",
	})

	m.Global.Append(web.WrapMiddleware(headers.Handler))
},
```

Laravel 通过你包装的函数来区分包装后的中间件。要[排除](#excluding-middleware)或[移除](#customizing-the-defaults)一个包装后的中间件，请再次包装同一个函数，例如 `Without(web.WrapMiddleware(headers.Handler))`。

> [!NOTE]
> 包装后的中间件可以修改你的处理器在内存中构建的响应体，也可以修改文件响应或流式响应的响应头。

如果你更想从路由提供一个标准的 `http.Handler`，请查看处理器指南中[标准处理器](/go/docs/handlers#standard-handlers)一节。
