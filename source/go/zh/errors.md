# 错误处理

- [简介](#introduction)
- [调试模式](#debug-mode)
- [返回错误](#returning-errors)
    - [定义自己的错误](#defining-your-own-errors)
    - [带自己状态的错误](#errors-with-their-own-status)
    - [自己构建响应的错误](#errors-that-build-their-own-response)
    - [添加上下文](#adding-context)
- [HTTP 错误](#http-errors)
    - [响应头](#headers)
- [无效输入](#invalid-input)
- [失败与预期结果](#failures-and-expected-outcomes)
    - [上报并继续](#reporting-and-carrying-on)
    - [Panic](#panics)
- [错误页面](#error-pages)
- [自定义错误处理器](#customizing-the-error-handler)
    - [上报错误](#reporting-errors)
    - [忽略错误](#ignoring-errors)
    - [渲染错误](#rendering-errors)
    - [调整每个错误响应](#adjusting-every-error-response)
    - [让输入不进入旧输入](#keeping-input-out-of-old-input)
    - [来自扩展包的错误](#errors-from-packages)
    - [检查错误](#inspecting-errors)
- [测试错误](#testing-errors)

<a name="introduction"></a>
## 简介

当你创建一个新的 Laravel 项目时，错误处理已经为你配置好了。每当处理器因错误而失败，比如请求的文章不存在或数据库查询失败，Laravel 都会把错误转换为 HTTP 响应：对 API 客户端返回 JSON，对浏览器返回错误页面。当错误是服务器[失败](#failures-and-expected-outcomes)时，Laravel 还会记录日志，以便你调查出了什么问题。

每当需要自定义应用上报或渲染错误的方式时，请设置 `bootstrap/app.go` 中的 `Errors` 选项。

<a name="debug-mode"></a>
## 调试模式

`APP_DEBUG` 环境变量控制服务器失败发生时 Laravel 暴露多少细节。当 `APP_DEBUG=true` 时，失败的错误页面会显示错误的消息及其 Go 类型、失败或 panic 所在行附近的源码、它包装的错误、请求的响应头和路由，对于 panic 还会显示调用栈。JSON 响应会在 `error` 键中包含类型，并在 `trace` 键中包含 panic 的调用栈。该类型是你用 `fmt.Errorf` 添加上下文之前的那一层类型，因此一个被包装为 `loading post 7: %w` 的 `*db.QueryError` 仍然显示为 `*db.QueryError`。

当 `APP_DEBUG=false` 时，Laravel 会把失败消息替换为 "Server Error"，因此为你日志编写的内部消息绝不会泄露给用户。唯一的例外是你用 `web.Abort` 或 `web.Abortf` 有意为客户端抛出的失败，比如 `web.Abortf(http.StatusServiceUnavailable, "We're upgrading. Back in a minute.")`，JSON 响应会包含它的消息。无论该设置如何，Laravel 都会[记录](/go/docs/logging)完整的错误。除非你打开调试模式，否则它是关闭的，新应用会在 `.env` 中为本地开发启用它：

```ini
APP_DEBUG=true
```

> [!WARNING]
> 在生产环境始终把 `APP_DEBUG` 设为 `false`。调试页面会把调用栈和内部错误消息（比如查询语句或文件路径）暴露给你的用户。

<a name="returning-errors"></a>
## 返回错误

处理器和中间件返回 `*web.Response`。当处理器从它调用的代码那里收到错误时，通过返回 `web.Fail(err)` 以该错误失败。除非错误自己选择了状态码，否则 Laravel 会返回 `500 Internal Server Error`：

```go
package users

import (
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Show(r *web.Request) *web.Response {
	user, err := model.FromRoute[models.User](r, "user")
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(user)
}
```

如果数据库查询失败，`model.FromRoute` 会返回一个以 `500` 响应的错误。如果没有用户匹配路由的 ID，它会返回 `*db.NotFoundError`，该错误以 `404` 响应，因为它[自带状态](#errors-with-their-own-status)。

只有处理器会把错误变成响应。处理器调用的代码，比如[你自己的某个包](/go/docs/structure#adding-your-own-packages)中同时也被任务调用的函数，返回的是普通的 `error`。当你想返回一个一次性错误时，请用 `errors.New` 或 `fmt.Errorf` 创建它：

```go
func headerRow(contents string) (string, error) {
	header, _, _ := strings.Cut(contents, "\n")
	if header == "" {
		return "", errors.New("the import file has no header row")
	}

	return header, nil
}
```

当处理器以这个错误失败时，Laravel 会把它当作 `500` 失败处理，记录消息，并在调试模式之外向用户显示 "Server Error"。

<a name="defining-your-own-errors"></a>
### 定义自己的错误

当调用你的代码需要区分不同的失败时，比如区分卡片被拒和数据库故障，请为该失败定义自己的错误。对于不需要细节的失败，用 `errors.New` 声明一个哨兵错误。对于携带细节的失败，比如卡片被拒的原因，定义一个带 `Error` 方法的类型：

```go
package billing

import "errors"

// ErrBelowMinimum 表示金额太小，无法扣款。
var ErrBelowMinimum = errors.New("The amount is below the minimum.")

// DeclinedError 表示发卡机构拒绝了这笔扣款。
type DeclinedError struct {
	Reason string
}

func (e *DeclinedError) Error() string {
	return "The card was declined: " + e.Reason
}
```

调用方用 `errors.Is` 检查哨兵错误，用 `errors.As` 或 `errors.AsType` 检查错误类型。两者都会穿透[包装](#adding-context)在目标错误周围的每一层错误：

```go
if declined, ok := errors.AsType[*billing.DeclinedError](err); ok {
	// 向客户显示 declined.Reason……
}
```

<a name="errors-with-their-own-status"></a>
### 带自己状态的错误

要把 HTTP 状态码与错误关联起来，比如为被拒的卡片关联 `402 Payment Required`，请给错误一个 `StatusCode` 方法。这样每个以该错误失败的处理器都会用该状态响应，而无需自行转换错误：

```go
func (e *DeclinedError) StatusCode() int {
	return http.StatusPaymentRequired
}
```

来自 `errors.New` 的哨兵错误本身没有方法，因此需要状态的哨兵错误应改为未导出类型的值：

```go
// ErrBelowMinimum 表示金额太小，无法扣款。
var ErrBelowMinimum = belowMinimum{}

type belowMinimum struct{}

func (belowMinimum) Error() string   { return "The amount is below the minimum." }
func (belowMinimum) StatusCode() int { return http.StatusUnprocessableEntity }
```

来自某个库的错误没有 `StatusCode` 方法，你也不能为它添加一个。要在返回该错误的地方为它指定状态，请把它包装进一个 `web.Error`，把状态和错误分别设为 `Status` 和 `Err` 字段。例如，下面这个处理器在搜索服务不可用时返回 `503`：

```go
results, err := search.Posts(r, filters.Query)
if err != nil {
	return web.Fail(&web.Error{Status: http.StatusServiceUnavailable, Err: err})
}
```

<a name="errors-that-build-their-own-response"></a>
### 自己构建响应的错误

有些失败总是把用户送到同一个地方。例如，当某个功能需要订阅时，你可能会把浏览器重定向到套餐页面，而给 API 客户端返回 `402`。错误可以通过实现 `web.Responder` 来构建完整的响应，这样每个以该错误失败的处理器都会发送相同的响应：

```go
package billing

import (
	"net/http"

	"go.laravel.com/web"
)

// ErrSubscriptionRequired 把用户送到套餐页面。
var ErrSubscriptionRequired = subscriptionRequired{}

type subscriptionRequired struct{}

func (subscriptionRequired) Error() string { return "A subscription is required." }

func (subscriptionRequired) Respond(r *web.Request) *web.Response {
	if r.ExpectsJSON() {
		return web.Abort(http.StatusPaymentRequired)
	}

	return web.RedirectRoute("billing.plans")
}
```

如果你的应用使用 Inertia，`Respond` 方法也可以把错误渲染为自己的页面。要了解更多，请查看 Inertia 指南中[把错误渲染为页面](/go/docs/inertia#rendering-an-error-as-a-page)一节。

<a name="adding-context"></a>
### 添加上下文

像 `connection refused` 这类底层错误很少能说明应用当时在做什么。要为日志附加上下文，请用 `fmt.Errorf` 和 `%w` 包装错误：

```go
post, err := model.FromRoute[models.Post](r, "post")
if err != nil {
	return web.Fail(fmt.Errorf("loading post %s for editing: %w", r.PathValue("post"), err))
}
```

上下文会成为消息的开头，因此你的日志会写成 `loading post 42 for editing: ...`，后面跟着原始错误的消息。被包装的错误保留原始错误的状态，因此带上下文的 `404` 仍然是 `404`，`errors.Is` 和 `errors.As` 也仍然能找到原始错误。

上下文是给开发者看的，不是给最终用户看的。Laravel 会记录并上报完整的消息，但响应只显示那个选择了状态的错误的消息，因此你可以放心地包含 ID 或租户名称。带上下文的 `404` 仍然以 "Not Found" 响应。要自定义用户看到的页面，请自定义你的[错误页面](#error-pages)。

<a name="http-errors"></a>
## HTTP 错误

有时处理器需要停下来直接返回一个 HTTP 状态，比如 `404 Not Found` 或 `403 Forbidden`。`web.Abort` 返回你给定状态码对应的错误响应。例如，下面这个处理器只允许文章的作者删除它：

```go
package posts

import (
	"net/http"

	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Destroy(r *web.Request) *web.Response {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return web.Fail(err)
	}

	if post.UserID != models.CurrentUser(r).ID {
		return web.Abort(http.StatusForbidden)
	}

	// 删除文章……

	return web.RedirectRoute("posts.index")
}
```

用户看到的是该状态的标准文本，比如 "Forbidden"。要改为显示你自己的消息，请使用 `web.Abortf`，它按 `fmt.Errorf` 的方式格式化消息：

```go
return web.Abortf(http.StatusConflict, "The name %q is taken.", user.Name)
```

`web.Abort` 和 `web.Abortf` 返回的是响应，因此只有处理器或中间件能返回它们。处理器之下的代码改为返回 `error`。例如，解决一个已经解决的工单是一种冲突。请返回 `web.Errorf`，它接受与 `web.Abortf` 相同的状态和消息：

```go
func Resolve(ctx context.Context, ticket *models.Ticket) error {
	if ticket.Status == models.StatusResolved {
		return web.Errorf(http.StatusConflict, "Ticket #%d is already resolved.", ticket.ID)
	}

	// 解决工单……

	return nil
}
```

处理器像处理其他错误一样把该错误传给 `web.Fail`，用户会收到带该消息的 `409`。调用 `Resolve` 的任务会得到一个普通错误，其文本就是该消息。

对于需要在多个处理器之间复用的权限检查，[策略](/go/docs/authorization)通常比在每个处理器中重复条件更清晰。

<a name="headers"></a>
### 响应头

任何错误响应都可以携带响应头，比如 `503 Service Unavailable` 响应上的 `Retry-After`，无论错误渲染为 JSON 还是 HTML，Laravel 都会包含它们。在处理器中，请把 `WithHeader` 链式附加到 `web.Abort` 返回的响应上：

```go
return web.Abort(http.StatusServiceUnavailable).WithHeader("Retry-After", "60")
```

处理器之下的代码返回的是错误而不是响应，因此它把响应头放在错误本身上。例如，一个导出函数可能限制用户导出数据的频率。构建一个 `web.Error` 并设置其 `Header` 字段，处理器照常把错误传给 `web.Fail`：

```go
return &web.Error{
	Status:  http.StatusTooManyRequests,
	Message: "You've already exported your data this minute. Try again shortly.",
	Header:  http.Header{"Retry-After": {"60"}},
}
```

<a name="invalid-input"></a>
## 无效输入

验证规则会在处理器处理大多数无效输入之前将其拦截。当处理器发现规则无法表达的问题时，比如某个邮箱地址已经被邀请过，请返回 `web.Invalid`，传入字段名及其消息：

```go
return web.Invalid("email", "That email is already invited.")
```

Laravel 会把该错误当作失败的[验证](/go/docs/validation#adding-errors-after-validation)处理。对于浏览器表单提交，Laravel 会带着错误和旧输入重定向回表单。对于 API 请求，Laravel 会返回 `422 Unprocessable Content`，以及列出每个字段错误的 JSON 载荷：

```json
{
    "message": "That email is already invited.",
    "errors": {
        "email": ["That email is already invited."]
    }
}
```

要了解更多关于定义验证规则和返回验证错误的内容，请查看[验证指南](/go/docs/validation)。

<a name="failures-and-expected-outcomes"></a>
## 失败与预期结果

Laravel 根据错误的 HTTP 状态码以不同方式处理它们：

- **失败**的状态是 `5xx` 服务器状态，比如 `500` 或 `503`。Laravel 会通过记录错误并把它传给你的[上报钩子](#reporting-errors)来上报它们，并在调试模式之外对用户隐藏其消息。
- **预期结果**的状态是其他任何状态，通常是 `4xx` 客户端状态，比如 `404`、`403` 或 `422`。Laravel 不会上报它们。JSON 响应包含错误的消息，而 HTML 错误页面只显示其状态。

你用 `web.Abort`、`web.Abortf` 选择的状态，或不带 `Err` 字段的 `web.Error`，不是故障，因此 Laravel 不会上报它，即使是 `503` 也一样。当状态背后确实出了问题，请用 `%w` 或 `Err` 字段给错误一个原因，Laravel 会带着该原因上报失败。

<a name="reporting-and-carrying-on"></a>
### 上报并继续

有时失败不应中断整个请求。例如，即使推荐服务不可用，产品页面也仍然可以在没有推荐内容的情况下渲染，尽管你仍希望知道该服务出了问题。请调用 `r.Report` 记录并上报错误，同时让处理器继续运行。

下面这个处理器用 [HTTP 客户端](/go/docs/http-client)获取推荐内容。如果请求失败，它会上报错误并渲染带空列表的页面：

```go
package products

import (
	"fmt"

	"go.laravel.com/httpclient"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Show(r *web.Request) *web.Response {
	product, err := model.FromRoute[models.Product](r, "product")
	if err != nil {
		return web.Fail(err)
	}

	var recommendations []map[string]any

	url := fmt.Sprintf("https://recommendations.example.com/products/%d", product.ID)
	res, err := httpclient.EnsureSuccessful().Get(r, url)
	if err == nil {
		recommendations, err = res.JSON[[]map[string]any]()
	}
	if err != nil {
		r.Report(err)
	}

	return web.View("products.show", map[string]any{
		"Product":         product,
		"Recommendations": recommendations,
	})
}
```

`r.Report` 会带着请求的[上下文](/go/docs/logging#adding-context)记录错误，并把它传给你的上报钩子。它会跳过预期结果，因此上报一个 `404` 不会做任何事。

处理器之下的代码，比如任务，或同时被处理器和命令调用的函数，拥有的是 `ctx` 而不是请求。这类代码用 `laravel.Report` 上报，它在请求、任务、命令、监听器或调度任务中都可以使用：

```go
if err := search.Index(ctx, post); err != nil {
	laravel.Report(ctx, fmt.Errorf("indexing post %d for search: %w", post.ID, err))
}
```

<a name="panics"></a>
### Panic

如果处理器或中间件发生 panic，Laravel 会恢复该 panic，上报一个保存 panic 值及其调用栈的 `*web.PanicError`，并渲染 `500` 响应，同时应用继续处理其他请求。即便如此，对于你能预料到的失败仍应返回错误，把 panic 留给 bug。

> [!WARNING]
> Laravel 不会恢复你自己启动的 goroutine 中的 panic，因此该 panic 会终止整个进程。请用 [`r.Background`](/go/docs/context#background-work) 启动工作，它会恢复并上报 panic，或者由你自己在 goroutine 中恢复。

<a name="error-pages"></a>
## 错误页面

[期望 JSON](/go/docs/requests#content-negotiation) 的请求，以及发往 `routes/api.go` 中路由的每个请求，都会以 JSON 收到错误，比如 `{"message": "Not Found"}`。其他所有请求都会收到 HTML 错误页面。

在 JSON 中，消息来自设置状态码的那个错误，无论是传给 `web.Abortf` 或 `web.Errorf` 的，还是由带 [`StatusCode` 方法](#errors-with-their-own-status)的错误的 `Error` 方法返回的：

```go
return web.Abortf(http.StatusNotFound, "That post doesn't exist.")
```

例如，以一个 `*billing.DeclinedError`（`402`）失败会产生 "The card was declined: insufficient funds"，即使你在它周围包装了上下文也一样。`web.Abort` 产生状态的原因短语，比如 "Not Found" 或 "Page Expired"，而缺少数据库行在调试模式之外会产生 "Not Found"。服务器失败会产生 "Server Error"，除非调试模式已打开，或你使用了 `web.Abort` 或 `web.Abortf`。

HTML 错误页面显示状态码和原因短语，比如 "404 Not Found" 或 "419 Page Expired"，无论调试模式是否打开。`403` 页面改为显示错误的消息，这样[策略的拒绝](/go/docs/authorization#denying-with-a-message)可以解释为什么拒绝访问。当调试模式打开时，服务器失败会渲染调试页面。

要自定义错误页面，请创建一个以状态码命名的[视图](/go/docs/views)，比如 `resources/views/errors/404.html`。你也可以为任何没有专用视图的状态创建 `errors/4xx.html` 和 `errors/5xx.html` 回退视图。每个视图都会收到一个 `web.ErrorPage`，其中包含 `Status`、它的 `Title`（比如 "Not Found"）以及页面显示的 `Message`：

```html
{{template "layout" .}}

{{define "content"}}
	<h1>{{.Status}}</h1>
	<p>{{.Message}}</p>
{{end}}
```

如果你的应用使用 [Inertia](/go/docs/inertia)，你可以改为用前端页面组件渲染错误。在 `bootstrap/app.go` 中 `inertia.Middleware` 的 `ErrorPage` 字段中指定组件名称，就像新应用用 `ErrorPage: "Error"` 所做的那样。要了解更多，请查看 Inertia 指南中[错误页面](/go/docs/inertia#error-pages)一节。

要了解更多关于在错误页面上设置标题和其他元数据的内容，请查看 Head 元数据指南中[错误页面](/go/docs/head#error-pages)一节。

<a name="customizing-the-error-handler"></a>
## 自定义错误处理器

要自定义应用上报和渲染错误的方式，请设置 `bootstrap/app.go` 中的 `Errors` 选项。`web.Errors` 的每个字段都是可选的，因此你可以只设置需要的那些：

```go
package bootstrap

import (
	laravel "go.laravel.com"
	"go.laravel.com/web"
)

func Options() laravel.Options {
	return laravel.Options{
		Errors: web.Errors{
			Ignore:  ignoreError,
			Report:  reportError,
			Render:  renderError,
			Respond: finishError,
		},

		// ...
	}
}
```

下面的各节将在 `bootstrap` 包中定义这些函数。

<a name="reporting-errors"></a>
### 上报错误

Laravel 会自动以 `error` 级别记录每个服务器失败。要把失败同时发送到外部服务，请设置 `Report` 函数。Laravel 会用每个被上报的错误及其上报时的上下文调用它。在请求期间，上下文就是 `*web.Request` 本身，因此你可以读取请求的路由。由 `laravel.Report` 从任务或命令上报的错误没有请求，[命令](/go/docs/console#exit-status)、[队列任务](/go/docs/queues)或[调度任务](/go/docs/scheduling)失败时产生的错误也没有，Laravel 同样会上报它们：

```go
func reportError(ctx context.Context, err error) {
	if r, ok := ctx.(*web.Request); ok {
		// 用 r.Route().Name 给错误打标签……
	}

	// 把错误发送到你的错误跟踪器……
}
```

如果你的错误跟踪器与 `slog` 集成，比如 Sentry，你就不需要 `Report` 函数。Laravel 会以 `error` 级别记录每个失败，因此[添加跟踪器的 `slog` 处理器](/go/docs/logging#sentry)即可自动捕获它们。

Go 错误不携带调用栈。为了帮你找到失败发生的位置，Laravel 会在日志行中添加一个 `location` 字段，保存处理器或中间件调用 `web.Fail`、`web.Abort` 或 `web.Abortf` 的文件和行号。每个被上报的错误还会记录其 Go `type`：

```text
level=ERROR msg="charge failed: connection refused" method=POST path=/orders location=/srv/app/handlers/orders/orders.go:42 type=*net.OpError request_id=6f1c0a9d2b3e4f5a8c7d9e0f1a2b3c4d
```

<a name="ignoring-errors"></a>
### 忽略错误

要把预期内的失败排除在日志和错误跟踪器之外，请对每个 Laravel 不应上报的错误从 `Ignore` 返回 `true`。例如，一个已经在别处监控其搜索服务的应用可以忽略该服务的错误：

```go
func ignoreError(err error) bool {
	return errors.Is(err, search.ErrUnavailable)
}
```

被忽略的错误仍然照常渲染响应。

<a name="rendering-errors"></a>
### 渲染错误

要用自己的方式渲染某些错误，请设置 `Render` 函数。它接收请求和错误，返回要发送的响应，或返回 `nil` 回退到 Laravel 的默认渲染。Laravel 会为每个错误调用 `Render`，包括没有路由匹配的路径所产生的 `404`，并且调用发生在错误自身的 [`Respond` 方法](#errors-that-build-their-own-response)之前。

例如，如果你的博客迁移到了自己的域名，下面这个函数会把旧的 `/blog/` 地址重定向到新域名，并把其他所有错误交给 Laravel：

```go
func renderError(r *web.Request, err error) *web.Response {
	if web.StatusOf(err) == http.StatusNotFound && strings.HasPrefix(r.URL.Path, "/blog/") {
		return web.Redirect("https://blog.example.com" + strings.TrimPrefix(r.URL.Path, "/blog"))
	}

	return nil
}
```

Laravel 会原样发送 `Render` 返回的任何响应，因此当它表示错误时，请用 `WithStatus` 设置状态，否则响应会是 `200 OK`。当 `Render` 自己构建页面时，请用 `web.PublicMessage(r, err)` 而不是 `err.Error()` 来展示错误，这样页面会省略你的上下文，并在调试模式之外对失败显示 "Server Error"。

<a name="adjusting-every-error-response"></a>
### 调整每个错误响应

要修改每个渲染后的错误响应，请设置 `Respond` 函数。它接收请求、渲染后的响应和错误，返回要发送的响应，无论响应是由 `Render` 构建的还是 Laravel 构建的。例如，下面这个函数阻止浏览器和代理缓存错误页面：

```go
func finishError(r *web.Request, res *web.Response, err error) *web.Response {
	return res.WithHeader("Cache-Control", "no-store")
}
```

如果你的应用使用 Inertia，当发生 `419` 页面过期错误时，你也可以用 `Respond` 把用户送回他们的表单并显示一条消息。要了解更多，请查看 Inertia 指南中[页面过期](/go/docs/inertia#expired-pages)一节。

<a name="keeping-input-out-of-old-input"></a>
### 让输入不进入旧输入

当无效表单重定向回去时，Laravel 会把提交的字段作为[旧输入](/go/docs/validation#errors-and-old-input)闪存到会话中。Laravel 绝不会闪存 `password`、`password_confirmation` 或 `current_password`。要排除额外的敏感字段，请在 `DontFlash` 字段中列出它们，嵌套字段使用「点」语法：

```go
Errors: web.Errors{
	DontFlash: []string{"ssn", "card.number", "card.cvc"},
},
```

当你自己通过[重定向](/go/docs/responses#redirecting-with-flashed-session-data)上的 `WithInput` 闪存输入时，Laravel 也会排除这些字段。

<a name="errors-from-packages"></a>
### 来自扩展包的错误

扩展包在其包的 `Register` 方法中把 `web.Errors` 传给 `app.Errors` 来配置自己的错误。应用的 `Errors` 选项在每个包的选项之后生效，因此你的 `Render` 会在包的 `Render` 之前运行，而你的 `Respond` 最后看到响应。要了解更多关于在扩展包中注册错误的内容，请查看扩展包开发指南中[错误](/go/docs/packages#errors)一节。

<a name="inspecting-errors"></a>
### 检查错误

在错误处理器的函数和测试中，你可以用以下函数检查错误：

| 函数 | 返回 |
| --- | --- |
| `web.StatusOf(err)` | 错误响应的状态，比如 `402`，对于未选择状态的错误则为 `500`。 |
| `web.PublicMessage(r, err)` | 错误响应向用户显示的消息。 |
| `errors.Is(err, billing.ErrBelowMinimum)` | 错误是否为或包装了 `billing.ErrBelowMinimum`。 |
| `errors.AsType[*billing.DeclinedError](err)` | 底层的 `*billing.DeclinedError`，如果存在的话。 |
| `err.Error()` | 它的完整消息，包括你在它周围包装的任何上下文。 |

<a name="testing-errors"></a>
## 测试错误

在 [HTTP 测试](/go/docs/testing)中，每个响应都会保留它渲染自的错误，因此你可以直接对错误进行断言，而不必匹配 HTML 文本。使用 `AssertError` 通过 `errors.Is` 检查渲染的错误，使用 `AssertReportedWhere` 检查请求是否上报了给定类型的错误（包括传给 `r.Report` 的错误），并使用 `AssertNothingReported` 验证完全没有上报任何失败：

```go
package feature_test

import (
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"go.laravel.com/httpclient"
	"go.laravel.com/httpclienttest"
	"go.laravel.com/model"

	"app/billing"
	"app/models"
	"app/tests"
)

func TestASmallChargeIsRejected(t *testing.T) {
	client := tests.New(t)

	client.Post("/checkout", url.Values{"amount": {"10"}}).
		AssertStatus(http.StatusUnprocessableEntity).
		AssertError(billing.ErrBelowMinimum).
		AssertNothingReported()
}

func TestProductsShowWithoutRecommendations(t *testing.T) {
	client := tests.New(t)
	httpclienttest.New(client).
		Respond("recommendations.example.com/*", httpclienttest.FailedConnection())

	product := models.Product{Name: "Desk lamp"}
	if err := model.Create(client.Context(), &product); err != nil {
		t.Fatal(err)
	}

	client.Get(fmt.Sprintf("/products/%d", product.ID)).
		AssertOK().
		AssertReportedWhere(func(err *httpclient.ConnectionError) bool {
			return strings.HasPrefix(err.URL, "https://recommendations.example.com/")
		})
}
```

`AssertReportedWhere` 会像 `errors.AsType` 一样找到其函数参数类型的已上报错误，并在函数返回 `true` 时通过。要检查响应渲染自的那个错误的类型和字段，请使用 `AssertErrorWhere`。要用 `errors.Is` 检查已上报的错误，请使用 `AssertReported`；对于不应被上报的错误，请使用 `AssertNotReported`：

```go
client.Post("/checkout", url.Values{"card": {"4000000000000002"}}).
	AssertErrorWhere(func(err *billing.DeclinedError) bool {
		return err.Reason == "insufficient funds"
	}).
	AssertNotReported(billing.ErrBelowMinimum)
```

当 `laravel.Report` 在请求之外上报错误时，比如测试用 `client.Attempt` 运行的任务，没有任何响应会保存该错误。这时请改为在测试客户端上调用 `AssertReported`，它记录了应用在测试期间上报的每个错误：

```go
client.Attempt(jobs.PublishPost{PostID: post.ID}).AssertSucceeded()
client.AssertReported(search.ErrUnavailable)
```

被测应用运行在调试模式下并把日志写入测试，因此当请求以你没预料到的 `500` 失败时，测试输出会显示导致它的错误。
