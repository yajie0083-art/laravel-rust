# 处理器

- [简介](#introduction)
- [编写处理器](#writing-handlers)
    - [基础处理器](#basic-handlers)
    - [处理器与路由](#handlers-and-routes)
- [读取请求](#reading-the-request)
- [带依赖的处理器](#handlers-with-dependencies)
- [标准处理器](#standard-handlers)

<a name="introduction"></a>
## 简介

与其把所有请求处理逻辑都写成路由文件中的函数字面量，你可以把它们组织到处理器中。处理器是一个接收请求并返回响应的函数，相关的处理器放在同一个包中。例如，一个 `posts` 包可以保存列出、展示和创建博客文章的处理器。你的应用把这些包放在 `handlers` 目录下。

<a name="writing-handlers"></a>
## 编写处理器

<a name="basic-handlers"></a>
### 基础处理器

处理器从[请求](/go/docs/requests)中读取它需要的内容，并返回一个[响应](/go/docs/responses)。例如，下面是 `handlers/posts/posts.go` 中的 `posts` 包。它的 `Index` 处理器列出所有文章，`Show` 展示单篇文章，`Store` 根据提交的表单创建一篇文章：

```go
package posts

import (
	"go.laravel.com/inertia"
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type NewPost struct {
	Title string `json:"title"`
	Body  string `json:"body"`
}

func (f *NewPost) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Title, rule.Required, rule.Max(255)),
		rule.Field(&f.Body, rule.Required),
	)
}

func Index(r *web.Request) *web.Response {
	posts, err := model.Query[models.Post]().Latest("created_at").Get(r)
	if err != nil {
		return web.Fail(err)
	}

	return inertia.Render("Posts/Index", inertia.Props{"posts": posts})
}

func Show(r *web.Request) *web.Response {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return web.Fail(err)
	}

	return inertia.Render("Posts/Show", inertia.Props{"post": post})
}

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[NewPost]()
	if err != nil {
		return web.Fail(err)
	}

	post := models.Post{Title: form.Title, Body: form.Body}
	if err := model.Create(r, &post); err != nil {
		return web.Fail(err)
	}

	return web.RedirectRoute("posts.show", "post", &post)
}
```

每个处理器只从请求中读取它需要的内容：

- `Show` 查找[路由路径所指定的文章](/go/docs/models#finding-a-model-from-a-route)，例如 `/posts/42` 对应 42 号文章。如果没有该 ID 的文章，`model.FromRoute` 会返回一个错误，`web.Fail` 则响应一个 `404` 页面。
- `Store` 把表单输入[验证](/go/docs/validation)并读入一个 `NewPost`。如果输入无效，`web.Fail` 会带着错误把用户送回表单。否则，`Store` 创建文章并重定向到新文章的页面。

当处理器收到返回的错误时，例如数据库查询失败，它返回 `web.Fail(err)`。Laravel 会把这个错误[渲染](/go/docs/errors)为一个响应，比如错误页面；如果它是服务器错误，还会上报它。如果处理器需要以自己的状态码响应，例如对无权查看某篇文章的用户返回 `403`，它返回 `web.Abort(http.StatusForbidden)`。要了解更多，请查看错误处理指南中 [HTTP 错误](/go/docs/errors#http-errors)一节。

<a name="handlers-and-routes"></a>
### 处理器与路由

编写好处理器后，在路由文件（比如 `routes/web.go`）中让一条路由指向它。当请求匹配该路由的路径时，Laravel 会读取请求体并调用处理器：

```go
package routes

import (
	"go.laravel.com/config"
	"go.laravel.com/routing"

	"app/handlers/posts"
)

func Web(route *routing.Router, cfg *config.Config) {
	route.Get("/posts", posts.Index).Name("posts.index")
	route.Get("/posts/{post}", posts.Show).Name("posts.show")
	route.Post("/posts", posts.Store).Name("posts.store")
}
```

路由的名称让应用的其他部分可以链接到它，而无需重复它的路径。例如，`urls.Route(r, "posts.show", "post", &post)` 返回该文章的 URL，比如 `http://example.com/posts/42`。要了解更多，请查看路由指南中[命名路由](/go/docs/routing#named-routes)一节。

有些处理器只应对特定用户运行，比如创建文章的处理器，只应由已登录用户访问。要在处理器运行前检查请求，可以给处理器的路由挂上[中间件](/go/docs/middleware#assigning-middleware-to-routes)。例如，`auth.Authenticate` 会把访客重定向到你的登录页：

```go
import "go.laravel.com/auth"

route.Post("/posts", posts.Store).Name("posts.store").Middleware(auth.Authenticate{})
```

许多包拥有同一组处理器：`Index`、`Create`、`Store`、`Show`、`Edit`、`Update` 和 `Destroy`，分别用于列出、创建、展示、修改和删除模型。与其逐个注册路由，你可以用 `route.Resource` 一次全部注册。要了解更多，请查看路由指南中[资源路由](/go/docs/routing#resource-routes)一节。

<a name="reading-the-request"></a>
## 读取请求

每个处理器的签名都相同，即 `func(r *web.Request) *web.Response`，它从 `r` 中读取自己需要的内容。请求内嵌了 Go 的 `*http.Request`，因此 `r.Header`、`r.URL` 和 `r.PathValue` 都是你熟悉的标准字段和方法。请求同时也是一个[上下文](/go/docs/context)，所以请把 `r` 传给任何需要等待的操作，比如数据库查询。这样查询会在[请求结束时](/go/docs/context#when-a-request-ends)停止，例如访客关闭页面时。

以下是处理器最常进行的调用：

| 调用 | 返回内容 |
| --- | --- |
| `model.FromRoute[models.Post](r, "post")` | [路由参数](/go/docs/models#finding-a-model-from-a-route)所指定的模型，或者一个会以 `404` 响应的错误。 |
| `r.User[models.User]()` | [已登录用户](/go/docs/authentication#retrieving-the-logged-in-user)，访客则为 nil。 |
| `r.Validate[NewPost]()` | 请求体输入，已[验证](/go/docs/validation)并读入你的结构体。 |
| `r.Query[PostFilters]()` | 请求的[查询字符串](/go/docs/requests#query-string-input)，已解析到你的结构体。 |
| `r.PathValue("post")` | 一个[路由参数](/go/docs/routing#route-parameters)，以字符串形式返回。 |
| `r.Session()` | 请求的[会话](/go/docs/session)，仅在 `web` 组的路由中可用。 |
| `services.From(r)` | 应用的[服务](#handlers-with-dependencies)。 |

Laravel 会在你的处理器运行之前读取请求体，因此格式错误或过大的请求体会在你的代码看到它之前就失败。然后，处理器可以按任意顺序、任意次数读取用户、路由模型和输入。例如，下面这个处理器位于 `auth.Authenticate` 之后的路由上，它根据验证过的表单更新已登录用户的资料，然后把用户送回他们来自的页面：

```go
package profile

import (
	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type EditProfile struct {
	Name string `json:"name"`
}

func (f *EditProfile) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Max(255)),
	)
}

func Update(r *web.Request) *web.Response {
	user := r.User[models.User]()

	form, err := r.Validate[EditProfile]()
	if err != nil {
		return web.Fail(err)
	}

	if err := model.Update(r, user, db.Values{"name": form.Name}); err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

由于请求内嵌了 `*http.Request`，你也可以调用它的标准方法，例如 `r.FormValue`。不过，与 `r.FormValue` 和自己解码 `r.Body` 相比，优先使用 `r.Validate` 和上面列出的输入方法。标准方法返回空值或错误，你的处理器必须自己把它转换成响应，因此输入无效的用户永远看不到出了什么问题。而使用 `r.Validate` 时，表单会在重定向后拿回错误，JSON 客户端则会以 JSON 形式收到错误。

<a name="handlers-with-dependencies"></a>
## 带依赖的处理器

许多处理器需要一些生命周期比请求更长的东西，比如支付提供商的客户端或搜索索引。这些就是应用的[服务](/go/docs/services)。Laravel 在应用启动时根据[你的配置](/go/docs/configuration#your-own-settings)构建它们，处理器通过 `services.From(r)` 取得它们。例如，下面这个处理器从你的账单服务中列出用户的发票：

```go
package invoices

import (
	"go.laravel.com/web"

	"app/services"
)

func Index(r *web.Request) *web.Response {
	invoices, err := services.From(r).Billing.Invoices(r)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(invoices)
}
```

中间件也会在它们收到的请求上调用 `services.From(r)`。处理器之下的函数接收 `ctx context.Context` 并调用 `services.From(ctx)`，因此它们也能在任务或命令中使用。包的服务则从包中获取，例如 `inspire.From(r)`。要了解更多，请查看扩展包指南中[服务](/go/docs/packages#services)一节。

在测试中，你可以用假实现替换某个服务，比如一个永远不会扣款的账单客户端。测试构建的每个应用都有自己独立的服务，因此事后无需换回任何东西。要了解怎么做，请查看测试指南中[替换依赖](/go/docs/testing#replacing-dependencies)一节。

属于单个请求的值，比如已登录用户，并不是服务，而是由请求的上下文携带。如果你希望中间件添加自己的值，比如子域名所指定的团队，请查看上下文指南中[添加自己的值](/go/docs/context#adding-values-of-your-own)一节。

<a name="standard-handlers"></a>
## 标准处理器

Go 生态的很大一部分是为 `net/http` 编写的，许多库会给你一个 `http.Handler`，比如 Prometheus 指标端点或反向代理。要在你的应用中提供这样一个处理器，请用 `route.Handle` 挂载它。此后该处理器会应答其路径上的所有方法：

```go
import (
	"github.com/prometheus/client_golang/prometheus/promhttp"

	"go.laravel.com/config"
	"go.laravel.com/routing"
)

func Web(route *routing.Router, cfg *config.Config) {
	route.Handle("/metrics", promhttp.Handler())
}
```

该路由仍会运行它的中间件，因此你可以把标准处理器放在 `auth.Authenticate` 之后。Laravel 会保持请求体不被读取，因此标准处理器可以自己读取它。

要为某一种方法挂载标准处理器，请让模式以该方法开头，就像使用 `http.ServeMux` 那样。例如，支付提供商的库可能会给你一个处理其 `POST` 请求的 `webhook` 处理器：

```go
route.Handle("POST /webhooks/stripe", webhook)
```

对于标准处理器，请使用 `route.Handle` 而不是 `route.Post`，因为 `route.Post` 路由会在其处理器运行之前读取表单请求体。如果你还想使用标准中间件，请查看中间件指南中[标准中间件](/go/docs/middleware#standard-middleware)一节。

你的应用本身就是一个 `http.Handler`。因此，你可以用自己的 `http.Server` 来提供 `laravel.New` 返回的值，或者把应用挂载到一个更大的程序中。
