# 路由

- [基础路由](#basic-routing)
    - [默认路由文件](#the-default-route-files)
    - [可用的路由方法](#available-router-methods)
    - [重定向路由](#redirect-routes)
    - [视图与 Inertia 路由](#view-and-inertia-routes)
    - [列出你的路由](#listing-your-routes)
- [路由参数](#route-parameters)
    - [可选参数](#optional-parameters)
    - [限制参数值](#restricting-parameter-values)
    - [路由参数中的模型](#models-in-route-parameters)
- [命名路由](#named-routes)
- [路由组](#route-groups)
    - [前缀](#prefixes)
    - [中间件](#middleware)
    - [路由名称前缀](#route-name-prefixes)
    - [域名路由](#domain-routing)
    - [Head 元数据](#head-metadata)
- [资源路由](#resource-routes)
    - [嵌套资源](#nested-resources)
    - [单例资源](#singleton-resources)
    - [部分动作上的中间件](#resource-middleware)
- [回退路由](#fallback-routes)
- [表单方法伪装](#form-method-spoofing)
- [访问当前路由](#accessing-the-current-route)
- [请求限制](#request-limits)
- [超时](#timeouts)
- [CORS](#cors)
- [健康路由](#the-health-route)

<a name="basic-routing"></a>
## 基础路由

当有人访问应用中的某个页面或提交表单时，Laravel 会查看请求的方法和路径，例如 `GET /greeting`，并找到与之匹配的路由。路由告诉 Laravel 应该由哪个函数来响应请求。最基本的路由把一个路径与一个返回响应的函数字面量配对：

```go
package routes

import (
	"go.laravel.com/config"
	"go.laravel.com/routing"
	"go.laravel.com/web"
)

func Web(route *routing.Router, cfg *config.Config) {
	route.Get("/greeting", func(r *web.Request) *web.Response {
		return web.Text("Hello World")
	})
}
```

函数字面量对于快速实现一个页面很方便，但随着应用成长，充满函数字面量的路由文件会变得难以阅读，因为每个页面的逻辑都挤在同一个地方。因此大多数路由指向[处理器](/go/docs/handlers)：`handlers/` 下某个包中具名的函数。路由文件保持为一份简短的路径列表，每个处理器存放一个页面的代码。处理器接收[请求](/go/docs/requests)（其中包含路由的[参数](#route-parameters)），并返回[响应](/go/docs/responses)：

```go
import (
	"go.laravel.com/config"
	"go.laravel.com/routing"

	"app/handlers/users"
)

func Web(route *routing.Router, cfg *config.Config) {
	route.Get("/users", users.Index)
	route.Get("/users/{user}", users.Show)
	route.Post("/users", users.Store)
}
```

<a name="the-default-route-files"></a>
### 默认路由文件

你的路由位于 `routes` 包中的两个函数里：`Web` 和 `API`。应用在 `bootstrap/app.go` 中把这两个函数都交给 Laravel：

```go
package bootstrap

import (
	laravel "go.laravel.com"

	"app/routes"
)

func Options() laravel.Options {
	return laravel.Options{
		Routes: laravel.Routes{
			Web:    routes.Web,
			API:    routes.API,
			Health: "/up",
		},
	}
}
```

对大多数应用来说，你会先在 `routes/web.go` 中定义路由。这些是浏览器访问的页面，它们在 `web` [中间件组](/go/docs/middleware#middleware-groups)中运行，因此拥有加密 Cookie、[会话](/go/docs/session)和 [CSRF 防护](/go/docs/csrf)。

如果其他应用、脚本或服务会调用你应用的 API，请把这些路由定义在 `routes/api.go` 中。这些路由是无状态的，它们在 `api` 中间件组中运行，该组默认为空。Laravel 会为 `routes/api.go` 中的每个路径加上 `/api` 前缀，因此在该文件中定义的 `/users` 路由会在 `/api/users` 上响应。这些路由的[错误](/go/docs/errors)始终是 JSON。如果你的应用没有 API，请从选项中省略 `API`。

你可以把 API 放在其他前缀下，例如带版本号的前缀。请在 `bootstrap/app.go` 中路由函数旁设置 `APIPrefix`：

```go
Routes: laravel.Routes{
	Web:       routes.Web,
	API:       routes.API,
	APIPrefix: "/api/v1",
},
```

默认情况下，[CORS](#cors) 只允许其他源调用 `/api` 下的路径。如果你的前缀以其他位置开头，例如 `/v1`，请把这些路径也加入 CORS 中间件的 `Paths`。

有时你需要一些不属于这两个文件的路由，例如支付服务商的 webhook。Webhook 不来自浏览器，因此不需要会话或 CSRF 检查，而服务商期望它们位于你选择的路径（例如 `/webhooks/stripe`），而不是 `/api` 下。请在自己的函数中注册这些路由，并把它作为 `Bare` 交给 Laravel。它的路由没有会话、没有 CSRF 检查、也没有前缀，因此中间件由你自己选择：

```go
// bootstrap/app.go
Routes: laravel.Routes{
	Web:    routes.Web,
	API:    routes.API,
	Bare:   routes.Webhooks,
	Health: "/up",
},
```

```go
// routes/webhooks.go
package routes

import (
	"go.laravel.com/config"
	"go.laravel.com/routing"

	"app/handlers/webhooks"
	"app/stripe"
)

func Webhooks(route *routing.Router, cfg *config.Config) {
	route.Middleware(stripe.VerifySignature{}).Post("/webhooks/stripe", webhooks.Stripe)
}
```

每个路由函数都会接收应用的[配置](/go/docs/configuration)，因此你可以在某些环境中只注册部分路由。例如，预览邮件的页面在开发邮件时很有用，但它不应该出现在生产环境中：

```go
// routes/web.go
func Web(route *routing.Router, cfg *config.Config) {
	route.Get("/", welcome.Show)

	if cfg.App.Env == config.Local {
		route.Get("/previews/welcome-email", previews.WelcomeEmail)
	}
}
```

<a name="available-router-methods"></a>
### 可用的路由方法

路由器为每种 HTTP 方法都提供了对应的方法：

```go
route.Get(uri, handler)
route.Post(uri, handler)
route.Put(uri, handler)
route.Patch(uri, handler)
route.Delete(uri, handler)
route.Options(uri, handler)
```

`Get` 路由也会响应 `HEAD` 请求。要响应多个方法，请使用 `Match`。要响应所有方法，请使用 `Any`：

```go
import "net/http"

route.Match([]string{http.MethodGet, http.MethodPost}, "/search", search.Show)

route.Any("/webhooks/stripe", webhooks.Stripe)
```

有些库提供的是标准的 `http.Handler`（例如指标端点），而不是 Laravel 处理器。要了解如何用 `route.Handle` 挂载它，请查看处理器指南中[标准处理器](/go/docs/handlers#standard-handlers)一节。

<a name="redirect-routes"></a>
### 重定向路由

只重定向到另一个 URI 的路由不需要处理器。用 `Redirect` 实现 `302` 重定向，用 `PermanentRedirect` 实现 `301` 重定向：

```go
route.Redirect("/here", "/there")

route.PermanentRedirect("/here", "/there")
```

当你重命名站点的一部分时，重定向特别有用。假设你博客的文章从 `/posts` 移到了 `/articles`。访问者和搜索引擎仍然持有旧链接，因此请把它们重定向到新链接。目标 URI 可以使用与旧 URI 相同的参数：

```go
route.PermanentRedirect("/posts/{post}", "/articles/{post}")

route.PermanentRedirect("/blog/{slug...}", "https://blog.example.com/{slug...}")
```

第二个重定向使用了[通配符参数](#wildcard-parameters) `{slug...}`，它会捕获路径的剩余部分，包括其中的斜杠。因此 `/blog/2026/hello-world` 会重定向到 `https://blog.example.com/2026/hello-world`，当你把站点的整个部分迁移到另一个域名时非常方便。

<a name="view-and-inertia-routes"></a>
### 视图与 Inertia 路由

有些页面背后没有逻辑，例如内容完全在模板中的关于页面或定价页面。只为渲染该页面的处理器会是一个空函数，因此路由本身就可以渲染[视图](/go/docs/views)或 [Inertia 页面组件](/go/docs/inertia)。用 `View` 传入视图名称及其数据，或用 `Inertia` 传入页面组件的名称：

```go
route.View("/about", "about", nil)

route.Inertia("/pricing", "Pricing")
```

视图会接收你传入的数据（这里是 `nil`），以及[与所有视图共享的数据](/go/docs/views#sharing-data-with-all-views)。页面组件只接收你的[共享 props](/go/docs/inertia#shared-data)。当页面需要来自数据库或请求的数据时，请编写处理器。

<a name="listing-your-routes"></a>
### 列出你的路由

`route:list` [控制台命令](/go/docs/console)为你提供应用定义的所有路由的概览。它会列出每条路由的方法、URI、处理器和[名称](#named-routes)：

```shell
laravel route:list
```

你还可以给该命令添加一些选项。`--middleware`（或 `-v`）显示每条路由的中间件，`--json` 以 JSON 形式输出列表，供脚本和其他工具使用。如果只想查看部分路由，可以用 `--path=admin` 按 URI 过滤，用 `--name=users` 按名称过滤，用 `--handler=photos` 按处理器过滤，或用 `--method=POST` 按方法过滤。

<a name="route-parameters"></a>
## 路由参数

要捕获路径中的某一段，例如用户的 ID，请在大括号中定义路由参数。每个参数对应完整的路径段，因此 `/users/user-{id}` 不是合法的路径：

```go
route.Get("/users/{user}", users.Show)
route.Get("/posts/{post}/comments/{comment}", comments.Show)
```

处理器用 `r.PathValue` 按名称读取每个参数，它以字符串返回该路径段。当你需要把参数当作数字时，请改调用 `r.PathInt`，它返回 `int64`。如果该路径段不是整数，例如 `/users/taylor`，`PathInt` 会返回错误，把该错误传给 `web.Fail` 会以 `404` 响应：

```go
package comments

import (
	"fmt"

	"go.laravel.com/web"
)

func Show(r *web.Request) *web.Response {
	post, err := r.PathInt("post")
	if err != nil {
		return web.Fail(err)
	}

	return web.Text(fmt.Sprintf("Comment %s on post %d", r.PathValue("comment"), post))
}
```

<a name="wildcard-parameters"></a>
通配符参数在名称后写上 `...`，它会捕获路径的剩余部分，包括其中的斜杠。通配符必须是路径的最后一段。例如，对 `/files/reports/2026/summary.pdf` 的请求会到达下面这条路由，`r.PathValue("path")` 返回 `reports/2026/summary.pdf`：

```go
route.Get("/files/{path...}", files.Show)
```

当多条路由匹配同一个路径时，Laravel 会选择最具体的路由，而不是你最先注册的那条。固定路径段（如 `create`）比参数（如 `{user}`）更具体，参数又比通配符（如 `{path...}`）更具体。因此即使你先注册了 `/users/{user}`，`/users/create` 仍会到达 `/users/create` 路由。如果两条路由都不比对方更具体，例如 `/teams/{team}/new` 和 `/teams/all/{view}` 都匹配 `/teams/all/new`，应用会拒绝启动，Laravel 会指出注册每条路由的文件和行号。

> [!WARNING]
> 通配符中可能包含 `..`，它会向上跳出目录。如果你要打开通配符所指的文件，请用 `os.OpenInRoot` 打开，它会拒绝目录之外的路径。

<a name="optional-parameters"></a>
### 可选参数

在参数名后加上 `?` 可以让它的路径段变为可选。可选参数必须位于路径末尾：

```go
route.Get("/archive/{year?}/{month?}", archive.Show)
```

这条路由匹配 `/archive`、`/archive/2026` 和 `/archive/2026/10`。当请求省略某个参数时，`PathValue` 返回 `""`，因此由你的处理器决定缺失参数的含义：

```go
func Show(r *web.Request) *web.Response {
	year := r.PathValue("year")
	if year == "" {
		return web.Text("All archives")
	}

	return web.Text("Archive for " + year + ", month " + r.PathValue("month"))
}
```

<a name="restricting-parameter-values"></a>
### 限制参数值

参数会匹配其路径段中的任何文本，但许多路由只对某些值有意义。例如，用户的 ID 是数字，因此 `/users/taylor` 应该返回 `404`，而不是到达你的处理器。请把参数名和 `routing` 包中的约束传给路由的 `Where` 方法：

```go
import "go.laravel.com/routing"

route.Get("/users/{user}", users.Show).Where("user", routing.Number)
```

参数不符合约束的请求会得到 `404`，而且是在路由的中间件和处理器运行之前。请求省略的可选参数不会受到检查。以下是 `routing` 包提供的约束：

| 约束 | 接受的内容 |
| --- | --- |
| `routing.Number` | 数字，例如 `42` |
| `routing.Alpha` | 字母，例如 `taylor` |
| `routing.AlphaNumeric` | 字母和数字，例如 `abc123` |
| `routing.UUID` | UUID，例如 `9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d` |
| `routing.ULID` | ULID，例如 `01ARZ3NDEKTSV4RRFFQ69G5FAV` |
| `routing.In(values...)` | 仅限你列出的值 |
| `routing.Matches(pattern)` | 整体匹配该正则表达式的文本 |

例如，某商店只销售电影、歌曲和画作，它的文章 slug 由小写字母、数字和短横线组成：

```go
route.Get("/categories/{category}", categories.Show).
	Where("category", routing.In("movies", "songs", "paintings"))

route.Get("/posts/{slug}", posts.Show).Where("slug", routing.Matches(`[a-z0-9-]+`))
```

有了这些路由，`/categories/songs` 会到达商店的歌曲分类，而 `/categories/podcasts` 会返回 `404`。约束是一个 `func(string) bool`，因此你也可以传入自己的函数。

如果许多路由共享同一个参数，例如每条管理路由中的 `id`，请改为在路由器上调用 `Where`。在它返回的路由器上注册的路由会限制该参数，而不含该参数的路由不受影响。路由自身的 `Where` 会替换路由器对同一参数的限制：

```go
admin := route.Prefix("/admin").Where("id", routing.Number)

admin.Get("/users/{id}", adminusers.Show)
admin.Get("/teams/{id}", adminteams.Show)
```

`Where` 也会限制[域名](#domain-routing)参数，例如 `{account}.example.com` 中的 `{account}`。

<a name="models-in-route-parameters"></a>
### 路由参数中的模型

当参数持有[模型](/go/docs/models)的 ID 时，例如 `/posts/{post}` 中文章的 ID，请在处理器中调用 `model.FromRoute` 来查找该模型。如果没有文章拥有该 ID，或者该值根本不是 ID，`FromRoute` 返回的错误会以 `404` 响应：

```go
package posts

import (
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Show(r *web.Request) *web.Response {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(post)
}
```

如果要按其他列查找文章，例如按 slug，请在冒号后指定列名，如 `/blog/{post:slug}`，`model.FromRoute` 会按该列查找文章。`FromRoute` 在[中间件](/go/docs/middleware)中同样可用，因为它只需要请求。在 `/users/{user}/posts/{post}` 这样的嵌套路由中，请通过用户来查找文章，这样某个用户的文章永远不会出现在另一个用户的 URL 下。要了解更多，请查看模型指南中[从路由查找模型](/go/docs/models#finding-a-model-from-a-route)一节。

<a name="named-routes"></a>
## 命名路由

名称让应用的其他部分在链接到某条路由时无需重复它的路径。要给路由命名，请在定义后链式调用 `Name`：

```go
route.Get("/users/{user}", users.Show).Name("users.show")
```

在处理器或中间件中，把名称和路由参数传给 `urls.Route` 来生成路由的 URL，或传给 `web.RedirectRoute` 来重定向到它：

```go
import (
	"go.laravel.com/urls"
	"go.laravel.com/web"
)

link, err := urls.Route(r, "users.show", "user", 7) // http://localhost/users/7

return web.RedirectRoute("users.show", "user", 7)
```

你可以传入模型来代替它的 ID。Laravel 会用模型的路由键填充参数：除非模型通过 [`RouteKeyName`](/go/docs/models#finding-a-model-from-a-route) 设置了其他列，或路由指定了列（例如 `/blog/{post:slug}` 中的 slug），否则路由键就是它的 ID：

```go
link, err := urls.Route(r, "posts.show", "post", &post) // http://localhost/posts/42

return web.RedirectRoute("blog.show", "post", &post) // http://localhost/blog/hello-world
```

对于有多个参数的路由，请依次传入每个名称和值。模型在这里同样适用：

```go
// http://localhost/posts/42/comments/7
link, err := urls.Route(r, "comments.show", "post", &post, "comment", &comment)
```

由于你的链接使用的是路由名称而不是路径，你以后可以修改路由的路径，而无需改动任何链接到它的代码。

如果你需要在[视图](/go/docs/templates#urls)中链接到路由，请把路由名称交给 `route`，随后依次传入参数的名称和值：

```html
<a href="{{route "posts.show" "post" .Post.ID}}">{{.Post.Title}}</a>
```

要了解更多关于生成 URL 的内容，包括添加查询字符串和创建签名 URL，请查看 [URL 生成指南](/go/docs/urls)。

<a name="route-groups"></a>
## 路由组

路由常常共享前缀、中间件或域名。例如，管理区域的每条路由都可能以 `/admin` 开头，并且需要已登录用户。与其在每条路由上重复这些设置，不如从路由器获取一个带这些设置的新路由器。`Prefix`、`Name`、`Middleware` 和 `Domain` 各自返回一个新路由器，它把路由注册到同一个应用中，因此你可以把一组路由保存在变量里。下面，[`auth.Authenticate`](/go/docs/authentication#protecting-routes) 会把未登录的访问者送到登录页面：

```go
import "go.laravel.com/auth"

admin := route.Prefix("/admin").Middleware(auth.Authenticate{})

admin.Get("/", dashboard.Show)
admin.Get("/users", adminusers.Index)
```

原来的路由器不会改变，因此之后在 `route` 上注册的路由既没有该前缀，也没有该中间件。

如果你希望该组的路由缩进在它们的设置之下，请调用 `Group` 并传入一个接收新路由器的函数。这个例子注册的路由与上一个例子相同：

```go
route.Prefix("/admin").Middleware(auth.Authenticate{}).Group(func(route *routing.Router) {
	route.Get("/", dashboard.Show)
	route.Get("/users", adminusers.Index)
})
```

你也可以把一个组放进另一个组。内层组的前缀会加在外层组的前缀之后，内层组的路由会运行两个组的中间件。

<a name="prefixes"></a>
### 前缀

`Prefix` 方法为组内每条路由的开头添加一个路径。例如，你可能希望每条管理路由都以 `/admin` 开头：

```go
admin := route.Prefix("/admin")

admin.Get("/users", adminusers.Index) // Answers /admin/users.
```

<a name="middleware"></a>
### 中间件

要在组内每条路由上运行[中间件](/go/docs/middleware)，请调用 `Middleware`。你可以把它与其他设置组合使用，例如前缀。Laravel 按你列出的顺序运行中间件：

```go
admin := route.Prefix("/admin").Middleware(auth.Authenticate{})

admin.Get("/", dashboard.Show)
admin.Get("/reports", reports.Index)
```

你也可以给单条路由分配中间件。在组内，路由会在组的中间件之后运行自己的中间件。下面，每个管理页面都要求已登录用户，而计费页面还要求已验证的邮箱地址：

```go
admin := route.Prefix("/admin").Middleware(auth.Authenticate{})

admin.Get("/", dashboard.Show)
admin.Get("/billing", billing.Show).Middleware(auth.RequireVerifiedEmail{})
```

有时组内的某条路由不应运行组的某个中间件。请在该路由上调用 `Without`。下面这个状态页面位于 `/admin` 下，但任何人都可以查看：

```go
admin := route.Prefix("/admin").Middleware(auth.Authenticate{})

admin.Get("/", dashboard.Show)
admin.Get("/status", status.Show).Without(auth.Authenticate{})
```

`Without` 对来自 `web` 和 `api` 组的中间件（例如 CSRF 防护）同样有效，也可以作用于整个组，方法是在路由器上调用它，例如 `route.Without(middleware.ValidateCSRFToken{})`。要了解更多，请查看中间件指南中[排除中间件](/go/docs/middleware#excluding-middleware)一节。

<a name="route-name-prefixes"></a>
### 路由名称前缀

管理区域常常有与公开路由对应的路由，例如各自都有一个用户列表，它们的名称会发生冲突。`Name` 方法为组内每条路由的名称添加前缀。Laravel 会严格按照你写的内容添加前缀，因此请在前缀末尾写上 `.`：

```go
admin := route.Prefix("/admin").Name("admin.")

admin.Get("/users", adminusers.Index).Name("users.index") // Named admin.users.index.
```

<a name="domain-routing"></a>
### 域名路由

用 `Domain` 把组限制到某个主机上。域名可以把主机的一部分捕获为参数，例如多租户应用中每个客户自己的账户：

```go
route.Domain("admin.example.com").Group(func(route *routing.Router) {
	route.Get("/dashboard", admin.Dashboard)
})

route.Domain("{account}.example.com").Group(func(route *routing.Router) {
	route.Get("/users/{user}", users.Show)
})
```

第二个组匹配 `acme.example.com/users/42`。它的处理器用 `r.PathValue` 从域名中读取账户，这与从路径中读取用户使用的是同一个方法：

```go
func Show(r *web.Request) *web.Response {
	account, user := r.PathValue("account"), r.PathValue("user")

	return web.Text("User " + user + " on the " + account + " account")
}
```

域名参数只匹配主机的一部分，因此 `{account}.example.com` 匹配 `acme.example.com`，但不匹配 `eu.acme.example.com`。带域名的路由优先于不带域名的路由，参数更少的域名优先于参数更多的域名，因此无论你先注册哪个组，`admin.example.com` 都会到达它自己的路由。

> [!WARNING]
> 在生产环境中，Laravel 只响应发往 `APP_URL` 中主机及其子域的请求。如果域名路由使用了其他主机，例如你的 `APP_URL` 是 `https://example.com` 而路由使用 `example.org`，请把该主机加入你的[受信任主机](/go/docs/middleware#trusting-hosts)。否则，Laravel 会以 `400` 拒绝它的请求。

当你链接到这些域名上的路由时，请把域名的参数与路径的参数一起传入：

```go
// http://acme.example.com/users/42
link, err := urls.Route(r, "users.show", "account", "acme", "user", 42)
```

要了解更多，请查看 URL 生成指南中[域名参数](/go/docs/urls#domain-parameters)一节。

<a name="head-metadata"></a>
### Head 元数据

`WithHead` 为一条路由或一个组指定 [head 元数据](/go/docs/head#metadata-for-routes)，例如页面标题或 robots 规则。例如，搜索引擎不应索引管理区域，而它的仪表盘需要标题：

```go
import "go.laravel.com/head"

admin := route.Prefix("/admin").WithHead(head.Head{Robots: "noindex, nofollow"})

admin.Get("/dashboard", dashboard.Show).WithHead(head.Head{Title: "Dashboard"})
```

当路由和它所属的组都设置了同一个标签（例如标题）时，Laravel 使用路由的值。处理器仍然可以通过调用 [`head.Merge`](/go/docs/head#metadata-for-a-page) 修改自己页面的任何标签。

<a name="resource-routes"></a>
## 资源路由

大多数应用都有需要同一套创建、读取、更新和删除（CRUD）路由的模型。例如，一个照片库需要一个列出照片的页面、一个上传新照片的表单、一个显示单张照片的页面，以及编辑和删除它的路由。为每个模型注册这七条路由会非常重复，因此 Laravel 可以一次注册它们全部。请把资源名称及其各动作的[处理器](/go/docs/handlers)传给 `Resource`：

```go
import (
	"go.laravel.com/routing"

	"app/handlers/photos"
)

route.Resource("photos", routing.Resource{
	Index:   photos.Index,
	Create:  photos.Create,
	Store:   photos.Store,
	Show:    photos.Show,
	Edit:    photos.Edit,
	Update:  photos.Update,
	Destroy: photos.Destroy,
})
```

你设置的每个字段都会获得对应动作的路由和名称：

| 字段 | 方法 | URI | 路由名称 |
| --- | --- | --- | --- |
| `Index` | `GET` | `/photos` | `photos.index` |
| `Create` | `GET` | `/photos/create` | `photos.create` |
| `Store` | `POST` | `/photos` | `photos.store` |
| `Show` | `GET` | `/photos/{photo}` | `photos.show` |
| `Edit` | `GET` | `/photos/{photo}/edit` | `photos.edit` |
| `Update` | `PUT` 或 `PATCH` | `/photos/{photo}` | `photos.update` |
| `Destroy` | `DELETE` | `/photos/{photo}` | `photos.destroy` |

你省略的字段不会获得路由。例如，一个只列出和显示照片的 API 只需设置 `Index` 和 `Show`。

这些路由就是普通路由，因此它们的处理器可以以[模型](#models-in-route-parameters)的形式查找照片。`model.FromRoute` 通过 `{photo}` 参数查找照片，或返回一个以 `404` 响应的错误，你也可以直接用模型链接到该路由：

```go
// handlers/photos/photos.go
func Show(r *web.Request) *web.Response {
	photo, err := model.FromRoute[models.Photo](r, "photo")
	if err != nil {
		return web.Fail(err)
	}

	return web.Text(photo.Title)
}
```

```go
link, err := urls.Route(r, "photos.show", "photo", &photo) // http://localhost/photos/42
```

参数是资源名称的单数形式，其中的短横线写作下划线。因此 `photos` 对应 `{photo}`，`blog-posts` 对应 `{blog_post}`，处理器用 `r.PathValue("blog_post")` 读取它。如果你想要其他名称，请设置 `Parameter` 字段：

```go
route.Resource("categories", routing.Resource{
	Show:      categories.Show,
	Parameter: "slug",
})
```

要给资源添加前缀或中间件，请在[组](#route-groups)上注册该资源。

<a name="nested-resources"></a>
### 嵌套资源

有些资源只有位于另一个资源内部时才有意义。例如，照片库中的每条评论都发布在某张照片上。你会在 `/photos/42/comments` 列出照片 42 的评论，并在 `/photos/42/comments/7` 显示单条评论。要这样嵌套资源，请把它注册在一个组上，该组以父资源的路径作为前缀，并使用[名称前缀](#route-name-prefixes)。评论处理器随后读取 `photo` 和 `comment` 两个参数：

```go
route.Prefix("/photos/{photo}").Name("photos.").Resource("comments", routing.Resource{
	Index: comments.Index, // GET /photos/{photo}/comments, named photos.comments.index.
	Store: comments.Store,
	Show:  comments.Show, // GET /photos/{photo}/comments/{comment}, named photos.comments.show.
})
```

一旦评论已经存在，通常只用它自己的 ID 就足以找到它，而不需要在前面带上照片的 ID。如果你希望在这种情况下使用更短的 URI，请把针对单条评论的动作注册为它自己的资源。列出和存储评论的路由仍留在照片之下，因为它们需要知道评论属于哪张照片：

```go
route.Prefix("/photos/{photo}").Name("photos.").Resource("comments", routing.Resource{
	Index: comments.Index, // GET /photos/{photo}/comments
	Store: comments.Store, // POST /photos/{photo}/comments
})

route.Resource("comments", routing.Resource{
	Show:    comments.Show,    // GET /comments/{comment}
	Update:  comments.Update,  // PUT /comments/{comment}
	Destroy: comments.Destroy, // DELETE /comments/{comment}
})
```

<a name="singleton-resources"></a>
### 单例资源

有些资源不是一组事物的列表。每个用户都只有一个个人资料，因此它的 URI 中不需要 ID：`/profile` 显示当前登录用户的个人资料，`/profile/edit` 显示修改它的表单。要注册这样的资源，请调用 `Singleton`。单例可以拥有除 `Index` 之外的任何动作，因为只有一个实例可供列出：

```go
route.Singleton("profile", routing.Singleton{
	Show:   profile.Show,   // GET /profile, named profile.show.
	Edit:   profile.Edit,   // GET /profile/edit
	Update: profile.Update, // PUT or PATCH /profile
})
```

单例也可以属于另一个资源。例如，每个用户在 `/users/{user}/avatar` 都有一个头像：

```go
route.Prefix("/users/{user}").Name("users.").Singleton("avatar", routing.Singleton{
	Show:   avatars.Show, // GET /users/{user}/avatar, named users.avatar.show.
	Update: avatars.Update,
})
```

<a name="resource-middleware"></a>
### 部分动作上的中间件

有时资源只有部分动作需要某个中间件。每个动作都是普通路由，因此你可以通过一个路由器注册部分动作，通过另一个路由器注册其余动作。在这个例子中，任何已登录用户都可以列出和显示照片，但只有[已验证邮箱地址](/go/docs/verification#requiring-a-verified-email)的用户才能存储、修改或删除照片：

```go
signedIn := route.Middleware(auth.Authenticate{})

signedIn.Resource("photos", routing.Resource{
	Index: photos.Index,
	Show:  photos.Show,
})

signedIn.Middleware(auth.RequireVerifiedEmail{}).Resource("photos", routing.Resource{
	Store:   photos.Store,
	Update:  photos.Update,
	Destroy: photos.Destroy,
})
```

每条路由都保留其惯用的路径和名称，例如 `photos.store`。如果要让某些动作不运行组中的某个中间件，请把这些动作注册到由 `Without` 返回的路由器上。

<a name="fallback-routes"></a>
## 回退路由

没有回退路由时，不匹配任何路由的请求会得到 `404` 页面。`Fallback` 方法定义一条路由来专门处理这些请求：

```go
route.Fallback(pages.NotFound)
```

新应用在 `routes/web.go` 末尾以一个返回 `web.Abort(http.StatusNotFound)` 的回退路由结束。`routes/web.go` 中的回退路由与该文件的其他路由一样运行 `web` 中间件组，因此未知页面会渲染为你的 Inertia [错误页面](/go/docs/inertia#error-pages)。回退路由只处理其组前缀下的路径。例如，注册在 `route.Prefix("/v2")` 上的回退路由处理 `/v2` 下的未知路径，而 `routes/web.go` 末尾的回退路由处理其他所有路径。

在请求到达你的回退路由之前，如果应用的 `public` 目录中存在匹配的文件，Laravel 会提供该文件。例如，对 `/robots.txt` 的请求会得到 `public/robots.txt`。

<a name="form-method-spoofing"></a>
## 表单方法伪装

HTML 表单只能发送 `GET` 和 `POST` 请求。要从表单调用 `PUT`、`PATCH` 或 `DELETE` 路由，请添加一个隐藏的 `_method` 字段。Laravel 会把该字段的值当作请求的方法。在视图中，`methodField` 会为你写出该字段：

```html
<form action="/photos/7" method="POST">
    {{methodField "DELETE"}}
    {{csrfField}}

    <button>Delete photo</button>
</form>
```

在上传文件的表单中，请把 `_method` 字段放在文件输入之前，因为 Laravel 只在请求体的开头查找该字段。[Inertia](/go/docs/inertia) 和其他 JavaScript 客户端发送的是真正的 `PUT`、`PATCH` 和 `DELETE` 请求，因此它们不需要 `_method`。

<a name="accessing-the-current-route"></a>
## 访问当前路由

有时处理器之外的代码需要知道匹配了哪条路由，例如只对某些页面生效的[中间件](/go/docs/middleware)。路由中间件像处理器一样用 `r.PathValue` 读取域名或路径参数，当路由没有该参数时得到 `""`：

```go
if account := r.PathValue("account"); account != "" {
	slog.InfoContext(r, "Serving an account page", "account", account)
}
```

`r.Route()` 返回匹配该请求的路由。它的字段保存路由的名称、URI、域名、方法和处理器：

```go
current := r.Route()

current.Name    // "users.show"
current.URI     // "/users/{user}"
current.Handler // "app/handlers/users.Show"
```

要用一个或多个模式检查路由的名称，请调用 `r.RouteIs`。模式中的 `*` 代表任意文本：

```go
if r.RouteIs("admin.*") {
	// ...
}
```

[全局中间件](/go/docs/middleware#global-middleware)在路由之前运行，因此在那里 `r.Route()` 返回空路由。路由中间件和处理器能看到匹配到的路由。

<a name="request-limits"></a>
## 请求限制

如果服务器接受任意大小的请求体，一个客户端就能耗尽它的内存或磁盘。因此 Laravel 限制每个请求体，并在请求超过限制时以 `413 Content Too Large` 响应：

| 限制 | 默认值 | 限制的内容 |
| --- | --- | --- |
| `Body` | 2 MiB | JSON 或表单请求体的大小。 |
| `Uploads` | 16 MiB | multipart 请求体的大小，包括其中的文件。 |
| `Fields` | 1000 | JSON 请求体、表单请求体或查询字符串中的字段数量。 |
| `Files` | 20 | 请求体中的文件数量。 |

默认值适用于大多数路由，但有些路由需要更多空间，例如视频上传。请在该路由上调用 `Limits` 提高它的限制，应用的其他部分保持默认值。对于自行流式处理请求体的路由，传入 `web.NoLimit` 可以移除限制：

```go
import "go.laravel.com/web"

route.Post("/videos", videos.Store).Limits(web.Limits{Uploads: 512 << 20})
route.Post("/streams", streams.Ingest).Limits(web.Limits{Body: web.NoLimit})
```

你也可以在路由器上调用 `Limits`，例如 `route.Prefix("/imports").Limits(...)`，来修改组内每条路由的限制。你留为零的字段会保留路由原有的限制。要修改整个应用的默认字段和文件数量，请在 `.env` 文件中设置 `SERVER_MAX_INPUT_VARS` 和 `SERVER_MAX_FILE_UPLOADS`。

<a name="timeouts"></a>
## 超时

在慢查询上永远等待的处理器会一直占用一个连接，足够多的这类请求就会让其他访问者无连接可用。因此每条路由有 30 秒的时间来响应。如果路由耗时更长，访问者会得到 `503 Service Unavailable`，Laravel 会报告一个指明该路由的错误。

有些路由需要更多时间，例如生成大型报表的路由。请在路由或组上调用 `Timeout` 来修改它的超时时间。超时为零表示让路由按需花费任意长的时间：

```go
import "time"

route.Post("/reports", reports.Store).Timeout(2 * time.Minute)

exports := route.Prefix("/exports").Timeout(5 * time.Minute)
```

超时覆盖路由的中间件和处理器，但不包括发送响应，因此[流式响应](/go/docs/responses#streamed-responses)或大型下载可以在超时之后继续进行。

> [!WARNING]
> 到达截止时间时，Laravel 会响应访问者并取消[请求的上下文](/go/docs/context#when-a-request-ends)，但它无法停止你的处理器。请把 `r` 传给每个查询和 HTTP 调用，让它们的工作也停下来。

<a name="cors"></a>
## CORS

当另一个源上的 JavaScript 调用你的应用时，例如 `app.example.com` 上的单页应用调用你的 API，浏览器会先询问你是否允许。Laravel 的 `HandleCORS` 中间件会为你响应这些跨源资源共享（CORS）请求。默认情况下，任何源都可以调用 `/api` 下的路径，其他路径则不行。

要修改谁可以调用你的应用，请替换 `bootstrap/app.go` 中 `Middleware` 选项里的中间件。这个例子只允许 `https://app.example.com`，让它的请求携带 Cookie，并允许浏览器记住结果一小时：

```go
import (
	"time"

	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/middleware"
)

Middleware: func(m *laravel.Middleware, cfg *config.Config) {
	m.Replace(middleware.HandleCORS{
		Paths:            []string{"api/*"},
		AllowedOrigins:   []string{"https://app.example.com"},
		AllowCredentials: true,
		MaxAge:           time.Hour,
	})
},
```

以下是 `HandleCORS` 接受的设置：

| 字段 | 允许的内容 | 为空时 |
| --- | --- | --- |
| `Paths` | 响应其他源的路径，其中 `*` 代表任意文本 | `api/*` |
| `AllowedOrigins` | 可以调用你应用的源，例如 `https://*.example.com` | 除非你设置 `AllowedOriginPatterns`，否则允许所有源 |
| `AllowedOriginPatterns` | 可以调用你应用的其他源的正则表达式 | 无 |
| `AllowedMethods` | 其他源可以使用的请求方法 | 所有方法 |
| `AllowedHeaders` | 其他源可以发送的请求头 | 所有请求头 |
| `ExposedHeaders` | 它们的 JavaScript 可以读取的响应头 | 无 |
| `MaxAge` | 浏览器可以记住预检结果的时间 | 浏览器的默认值 |
| `AllowCredentials` | 请求是否可以携带访问者的 Cookie | `false` |

当你需要允许符合 `*` 无法表达的模式的源时，例如每个 pull request 在 `https://pr-42.preview.example.com` 的预览部署，请在 `AllowedOriginPatterns` 中为它们列出一个正则表达式。当表达式匹配源的任意部分时，Laravel 就允许该源，因此请以 `^` 开头、以 `$` 结尾，让表达式匹配整个源：

```go
m.Replace(middleware.HandleCORS{
	AllowedOrigins: []string{"https://app.example.com"},
	AllowedOriginPatterns: []*regexp.Regexp{
		regexp.MustCompile(`^https://pr-\d+\.preview\.example\.com$`),
	},
})
```

如果你设置了 `AllowCredentials`，请同时在 `AllowedOrigins` 或 `AllowedOriginPatterns` 中列出你信任的源。否则，任何网站都可以以已登录访问者的身份调用你的应用。

<a name="the-health-route"></a>
## 健康路由

负载均衡器、容器平台和在线监控服务在向应用发送流量之前，会先询问它是否正常。新应用在 `/up` 上响应它们，该路径由 `bootstrap/app.go` 中的 `Health` 选项设置：

```go
Routes: laravel.Routes{
	Web:    routes.Web,
	Health: "/up",
},
```

健康路由在任何中间件运行之前就以 `200` 响应 `GET` 请求，因此检查不需要会话，并且在任何主机上都有效。如果你不想有健康路由，请把 `Health` 留空。
