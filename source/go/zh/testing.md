# 测试

- [简介](#introduction)
- [编写测试](#writing-tests)
    - [运行测试](#running-tests)
- [配置测试](#configuring-your-tests)
- [发起请求](#making-requests)
    - [命名路由](#named-routes)
    - [自定义请求头](#customizing-request-headers)
    - [发送输入数据](#sending-input)
    - [上传文件](#uploading-files)
    - [Cookie 与会话](#cookies-and-sessions)
    - [以用户身份操作](#acting-as-a-user)
    - [跟随重定向](#following-redirects)
    - [重定向回原页面](#redirecting-back)
- [可用的断言](#available-assertions)
    - [状态断言](#status-assertions)
    - [重定向断言](#redirect-assertions)
    - [响应头与下载断言](#header-and-download-assertions)
    - [内容断言](#content-assertions)
    - [验证断言](#validation-assertions)
    - [直接检查响应](#inspecting-responses-directly)
- [测试 JSON API](#testing-json-apis)
    - [流式 JSON 断言](#fluent-json-assertions)
- [测试 Inertia 页面](#testing-inertia-pages)
- [测试视图](#testing-views)
- [测试 Head 元数据](#testing-head-metadata)
- [测试错误](#testing-errors)
- [测试数据库](#testing-the-database)
    - [刷新数据库](#refreshing-the-database)
    - [填充数据库](#seeding-the-database)
    - [数据库断言](#database-assertions)
- [伪造](#fakes)
- [替换依赖](#replacing-dependencies)
- [时间旅行](#time-travel)
- [直接调用你的代码](#calling-your-code-directly)
- [测试控制台命令](#testing-console-commands)

<a name="introduction"></a>
## 简介

Laravel 从设计之初就考虑到了测试。你可以不启动服务器，直接让 HTTP 请求穿过应用的中间件、路由和处理器，然后用几行代码检查响应：

```go
package feature_test

import (
	"testing"

	"app/tests"
)

func TestTheWelcomePageRenders(t *testing.T) {
	client := tests.New(t)

	client.Get("/").AssertOK()
}
```

在这个测试中，`tests.New` 构建你的应用并返回它的客户端。`Get` 会像浏览器发出请求那样，穿过中间件、路由和错误处理发送一个 `GET` 请求，`AssertOK` 则检查状态码是否为 `200`。你的大部分测试都应该像这个测试一样，因为发送请求的测试会同时检验路由、中间件和处理器。

当处理器启动[后台工作](/go/docs/context#background-work)时，请求会在该工作完成后才返回，因此测试可以检查这项工作做了什么。

<a name="writing-tests"></a>
## 编写测试

Laravel 测试就是普通的 Go 测试，因此你可以用已有的工具运行它们。测试是一个名称以 `Test` 开头的函数，位于名称以 `_test.go` 结尾的文件中。

应用的测试位于 `tests/feature` 目录下的 `feature_test` 包中。新应用从 `tests/feature/welcome_test.go` 开始，它检查欢迎页面。为应用的每个部分在旁边添加一个文件，例如为文章添加 `posts_test.go`。每个测试都用 `tests.New` 构建应用，`tests/tests.go` 定义了它：

```go
package tests

import (
	"testing"

	"go.laravel.com/laraveltest"

	"app/bootstrap"
)

func New(t testing.TB, with ...laraveltest.Option) *laraveltest.Client {
	with = append([]laraveltest.Option{
		laraveltest.Env(map[string]string{
			"APP_ENV":              "testing",
			"APP_DEBUG":            "true",
			"BCRYPT_ROUNDS":        "4",
			"BROADCAST_CONNECTION": "discard",
			"CACHE_STORE":          "memory",
			"FEATURE_STORE":        "memory",
			"INERTIA_SSR":          "false",
			"MAIL_MAILER":          "log",
			"OTEL_SDK_DISABLED":    "true",
			"QUEUE_CONNECTION":     "sync",
			"SESSION_DRIVER":       "memory",
			"SMS_SENDER":           "log",
			"WORKFLOW_STORE":       "memory",
		}),
		laraveltest.RefreshDatabase,
	}, with...)

	return laraveltest.New(t, bootstrap.Options(), with...)
}
```

`laraveltest.New` 会像 `main.go` 那样，基于 [`bootstrap.Options`](/go/docs/structure#configuring-your-application) 构建应用，包括你的[服务容器](/go/docs/services)。`with` 中的每个选项都会为单个测试改变应用，例如 [`laraveltest.FakeDisk("public")`](/go/docs/filesystem#testing)。应用的 `tests.New` 添加了 [`RefreshDatabase`](#refreshing-the-database)，因此每个测试都会得到自己的数据库。把每个测试都需要的东西留在 `tests.New` 中，这样每个测试只需写出它要改变的部分。针对任务、监听器和命令的测试也使用 `tests.New`，因此它们同样属于 `tests/feature`。

只计算值的代码，例如为订单定价的函数，不需要应用。请在代码旁边用普通的 Go 测试来测试它，放在同一个包里：

```go
package orders

import "testing"

func TestShippingIsFreeOverFiftyDollars(t *testing.T) {
	if got := Shipping(Order{Subtotal: 6000}); got != 0 {
		t.Errorf("shipping was %d, want 0", got)
	}
}
```

当断言失败时，它会在测试上报告失败，说明期望值和实际得到的响应，测试则继续执行。每个断言都返回响应，因此你可以链式调用它们：

```go
client.Get("/").AssertOK().AssertSee("Laravel").AssertHeader("Content-Type", "text/html; charset=utf-8")
```

每次调用 `tests.New` 都会构建一个拥有自己的服务、时钟、会话和配置的新应用，因此一个测试无法改变另一个测试所看到的内容，测试也可以用 `t.Parallel()` 并行运行。

<a name="running-tests"></a>
### 运行测试

使用 Go 的测试运行器运行测试。要只运行其中一部分，请指定包并传入一个匹配部分名称的模式：

```shell
go test ./...

go test ./tests/feature -run Invitations
```

被测应用会向测试日志输出，因此失败的测试会显示它发送的每个请求以及应用报告的每个错误。传入 `-v` 还可以看到通过测试的日志。在 CI 服务器上，请加上 `-race`，使用 Go 的竞态检测器运行测试，它能发现没有加锁就共享数据的处理器。

<a name="configuring-your-tests"></a>
## 配置测试

`laraveltest.New` 会读取你的 `.env` 文件（在 shell 中设置的变量优先），把 `APP_ENV` 设为 `testing`，并应用 `tests/tests.go` 中通过 `laraveltest.Env` 传入的覆盖项。`.env` 中任何未被 `tests/tests.go` 覆盖的变量，例如 `DATABASE_URL` 或应用自己的 API 密钥，都会照常生效。

如果 `.env` 中的变量缺失或为空，例如 CI 环境中没有 `.env` 文件时的 `APP_KEY`，`laraveltest.New` 会填入一个新的 `APP_KEY`，以及 `tests/tests.go` 设置的同样快速的内存回退方案，让测试仍能运行。

要为所有测试更改变量，请在 `tests/tests.go` 的 `laraveltest.Env` 中新增或修改条目。要让 `.env` 中的值代替 `tests/tests.go` 中的覆盖项生效，例如针对 `.env` 中配置的 Redis 缓存进行测试，请从 `tests/tests.go` 中删除对应条目。

你也可以在项目根目录创建 `.env.testing` 文件。当 `.env.testing` 存在时，`laraveltest.New` 会读取它而不是 `.env`，而 `tests/tests.go` 中的覆盖项仍会在其之上生效。

要为单个测试覆盖变量，请把 `laraveltest.Env` 传给 `tests.New`。后面的 `laraveltest.Env` 选项会叠加在之前的选项之上，它们会同时配置 Laravel 的设置以及你的[服务容器](/go/docs/services)和[扩展包](/go/docs/packages#testing-packages)读取的设置。例如，下面这个测试在关闭调试模式（如生产环境）的情况下检查一个页面：

```go
func TestErrorsHideTheirDetailsInProduction(t *testing.T) {
	client := tests.New(t, laraveltest.Env(map[string]string{
		"APP_DEBUG": "false",
	}))

	client.Get("/reports/broken").AssertStatus(500).AssertDontSee("connection refused")
}
```

同样的选项会设置你自己的服务在 `services.New` 中从 `env` 读取的变量：

```go
func TestPricesAreShownInEuros(t *testing.T) {
	client := tests.New(t, laraveltest.Env(map[string]string{
		"BILLING_CURRENCY": "eur",
	}))

	client.Get("/pricing").AssertSee("€")
}
```

传入空字符串，例如 `"STRIPE_KEY": ""`，可以为单个测试清除从 `.env` 继承的变量。

<a name="making-requests"></a>
## 发起请求

客户端为每种 HTTP 方法都提供了方法。每个方法接受一个路径（可以包含查询字符串），并返回一个 `*webtest.Response`，用于链式调用[断言](#available-assertions)：

```go
func TestPostsAreListed(t *testing.T) {
	client := tests.New(t)

	client.Get("/posts?page=2").AssertOK().AssertSee("Posts")
}
```

`Post`、`Put` 和 `Patch` 接受要发送的表单，而 `Delete` 和 `Head` 只接受路径。客户端会像浏览器访问你自己的页面那样，在每个请求中发送 `Sec-Fetch-Site: same-origin`，因此它的请求无需令牌就能通过 [CSRF 防护](/go/docs/csrf)。

<a name="named-routes"></a>
### 命名路由

为了避免硬编码路由已经命名的路径，请用 `client.Route`、`client.SignedRoute` 和 `client.TemporarySignedRoute` 构建 URL。如果路由名称或参数无效，每个方法都会让测试失败：

```go
post := client.Create(factories.Post)

client.Get(client.Route("posts.show", "post", &post)).AssertOK()

link := client.TemporarySignedRoute("invitations.accept", time.Hour, "invitation", invitation.ID)
client.Get(link).AssertOK()
```

<a name="customizing-request-headers"></a>
### 自定义请求头

`WithHeader` 返回一个会在每个请求中发送该请求头的客户端：

```go
client.WithHeader("Accept-Language", "fr").Get("/").AssertSee("Bienvenue")
```

要使用 bearer 令牌认证 API 请求，请调用 `WithToken`，它会设置 `Authorization` 请求头：

```go
client.WithToken("test-token").GetJSON("/api/user").AssertOK()
```

`WithHeader` 或 `WithToken` 返回的客户端与它来源的客户端共享 Cookie，因此你可以为单个请求添加请求头而不会丢失会话。

请求来自地址 `192.0.2.1`。要从另一个 IP 地址发送请求，例如测试[可信代理](/go/docs/middleware#trusting-proxies)或[速率限制](/go/docs/rate-limiting#testing)时，请使用 `WithIP`：

```go
client.WithIP("203.0.113.7").Post("/login", nil).AssertRedirect("/login")
```

<a name="sending-input"></a>
### 发送输入数据

`Post`、`Put` 和 `Patch` 会像浏览器提交表单那样发送表单，因此验证失败的表单会带着错误重定向回原页面。表单是 `url.Values`，即标准库中表示表单字段的类型，`nil` 表示不发送任何输入。要改为向 API 发送 JSON，请使用 `PostJSON`、`PutJSON` 或 `PatchJSON`，[测试 JSON API](#testing-json-apis) 一节对此作了介绍：

```go
func TestUsersCanSignUp(t *testing.T) {
	client := tests.New(t)

	client.Post("/sign-up", url.Values{
		"name":                  {"Taylor"},
		"email":                 {"taylor@laravel.com"},
		"password":              {"secret123"},
		"password_confirmation": {"secret123"},
	}).AssertRedirect("/dashboard")

	client.PostJSON("/api/users", map[string]any{"name": "Abigail", "email": "abigail@laravel.com"}).
		AssertCreated()
}
```

要原样发送你写好的原始请求体，例如签名过的 webhook 载荷，请使用 `PostBody`、`PutBody` 或 `PatchBody`，并传入内容类型和字节：

```go
client.WithHeader("Stripe-Signature", signature).
	PostBody("/webhooks/stripe", "application/json", []byte(`{"type": "invoice.paid"}`)).
	AssertOK()
```

对于其它 HTTP 方法或自定义请求设置，请用 `httptest.NewRequest` 构建一个 `*http.Request`，然后用 `Do` 发送：

```go
request := httptest.NewRequest("POST", "/webhooks/stripe", strings.NewReader(`{"type": "invoice.paid"}`))
request.Header.Set("Content-Type", "application/json")

client.Do(request).AssertOK()
```

<a name="uploading-files"></a>
### 上传文件

要测试文件上传，请调用 `Upload`，它会在 `POST` 请求中发送一个包含你给定字段和文件的 multipart 表单。`webtest.File` 指定表单字段、文件名和文件内容，内容可以从 `testdata` 目录中的夹具文件读取：

```go
png, err := os.ReadFile("testdata/avatar.png")
if err != nil {
	t.Fatal(err)
}

client.Upload("/profile/avatar", url.Values{"caption": {"Me"}}, webtest.File{
	Field:   "avatar",
	Name:    "avatar.png",
	Content: png,
}).AssertRedirect("/profile")
```

要在不把夹具文件提交到仓库的情况下测试大小限制或图片上传，请使用 `webtest.FakeFile(field, name, kilobytes)`（生成指定大小的文件），或 `webtest.FakeImage(field, name, width, height)`（生成指定尺寸的有效 PNG）：

```go
client.Upload("/profile/avatar", nil, webtest.FakeImage("avatar", "avatar.png", 640, 480)).
	AssertRedirect("/profile")

client.Upload("/documents", nil, webtest.FakeFile("document", "report.pdf", 6000)).
	AssertInvalid("document")
```

由于 `FakeFile` 会用零填充文件，检查文件内容的验证规则，例如 `rule.Image` 和 `rule.Mimes`，会拒绝它。

<a name="cookies-and-sessions"></a>
### Cookie 与会话

客户端会保存收到的 Cookie，并在后续请求中发送它们，就像浏览器一样。因此一个测试可以跨多个请求跟随一位访客，会话也会从每个请求延续到下一个：

```go
func TestTheCartRemembersItsItems(t *testing.T) {
	client := tests.New(t)

	client.Post("/cart", url.Values{"product": {"42"}}).AssertRedirect("/cart")

	client.Get("/cart").AssertOK().AssertSee("1 item")
}
```

每个测试都从空白会话开始。要预先放入数据，例如之前页面保存的优惠券，请调用 `WithSession`。然后用 `AssertSessionHas` 和 `AssertSessionMissing` 检查处理器存储或[闪存](/go/docs/session#flash-data)的内容：

```go
client.WithSession(map[string]any{"coupon": "WELCOME10"}).
	Post("/checkout", nil).
	AssertRedirect("/orders").
	AssertSessionHas("status", "Order placed!").
	AssertSessionMissing("coupon")
```

会话键可以使用点号表示法，例如 `settings.theme`。用 `AssertSessionPresent` 只检查键是否有值，或用 `AssertSessionWhere` 通过你自己的函数检查值，函数参数的类型就是读取该值所用的类型：

```go
client.Post("/cart", url.Values{"product": {"7"}}).
	AssertSessionPresent("cart").
	AssertSessionWhere("cart", func(cart []int) bool { return slices.Contains(cart, 7) })
```

会话断言只对运行了会话中间件的路由生效，例如 `routes/web.go` 中的路由。

要发送你自己的 Cookie，请用明文值调用 `WithCookie`，即使该路由[加密其 Cookie](/go/docs/cookies#cookies-and-encryption)。在响应上，`AssertCookie` 检查应用设置 Cookie 时的值（加密之前），`AssertCookieExpired` 检查响应移除了 Cookie。`AssertCookiePresent` 和 `AssertCookieMissing` 检查响应是否设置了 Cookie：

```go
client.WithCookie("theme", "dark").Get("/").AssertSee("dark")

client.Post("/theme", url.Values{"theme": {"dark"}}).AssertCookie("theme", "dark")

client.Post("/tour/dismiss", nil).AssertCookieExpired("tour")
```

一个客户端扮演一个浏览器。你通过 `WithHeader`、`WithCookie`、`From` 或 `ActingAs` 从它派生的每个客户端都共享它的 Cookie，因而共享它的会话。要跟随第二位访客，或同一用户在第二台设备上操作，请调用 `NewBrowser`。它返回同一应用的客户端，拥有相同的数据库、时钟和伪造工具，但有自己的 Cookie 容器。例如，下面这个测试检查修改密码会让用户在其他设备上退出登录：

```go
func TestChangingThePasswordLogsOutOtherDevices(t *testing.T) {
	client := tests.New(t)
	client.Create(factories.User, func(u *models.User) { u.Email = "taylor@laravel.com" })
	login := url.Values{"email": {"taylor@laravel.com"}, "password": {"password"}}

	laptop := client
	laptop.Post("/login", login).AssertAuthenticated()
	phone := client.NewBrowser()
	phone.Post("/login", login).AssertAuthenticated()

	laptop.Put("/settings/password", url.Values{
		"current_password":      {"password"},
		"password":              {"new-password"},
		"password_confirmation": {"new-password"},
	}).AssertValid()

	laptop.Get("/dashboard").AssertOK()
	phone.Get("/dashboard").AssertRedirect("/login")
}
```

第二次调用 `tests.New` 不会给你第二个浏览器。它会构建一个独立的应用，拥有自己的加密密钥、数据库事务和时钟。

<a name="acting-as-a-user"></a>
### 以用户身份操作

应用的大多数页面都是给已登录用户看的，例如仪表盘。要以用户身份发送请求，请用[工厂](/go/docs/factories)创建一个用户并传给 `ActingAs`，它返回的客户端的请求都以该用户身份发出：

```go
package feature_test

import (
	"testing"

	"app/database/factories"
	"app/tests"
)

func TestUsersSeeTheirDashboard(t *testing.T) {
	client := tests.New(t)
	user := client.Create(factories.User)

	client.ActingAs(&user).Get("/dashboard").AssertOK()
}
```

要在登录、注册或退出请求之后检查谁已登录，请使用 `AssertAuthenticated`、`AssertAuthenticatedAs(&user)` 或 `AssertGuest`。它们读取请求留下的会话，因此用 `ActingAs` 发送的请求会被视为访客，除非你的处理器让用户登录。工厂创建的用户密码是 `password`：

```go
client.Post("/login", url.Values{"email": {user.Email}, "password": {"password"}}).
	AssertRedirect("/dashboard").
	AssertAuthenticatedAs(&user)

client.NewBrowser().Post("/login", url.Values{"email": {user.Email}, "password": {"wrong"}}).
	AssertGuest()
```

要了解更多，请参阅认证指南中[测试](/go/docs/authentication#testing)一节。

<a name="following-redirects"></a>
### 跟随重定向

表单通常以重定向作答，访客会看到重定向指向的页面。客户端会像浏览器一样跟随每次重定向：它带上收到的 Cookie 发送 `GET` 请求，因此一个请求就能检查两个步骤。`AssertRedirect` 检查你发送的请求重定向到了哪里，其后的断言检查访客最终到达的页面，包括它的[闪存消息](/go/docs/session#flash-data)：

```go
client.Post("/posts", url.Values{"title": {"Hello"}}).
	AssertRedirect("/posts").
	AssertOK().
	AssertSee("Post created!")
```

验证断言和会话断言读取的是你发送的请求留下的会话，也就是客户端跟随重定向之前的状态，因此它们仍能看到闪存的错误和数据。

客户端会在重定向到其它站点时停止，例如支付服务商的结账页面，并返回该重定向让你用 `AssertRedirect` 检查。要检查重定向本身的状态码或响应头，请用 `WithoutRedirects` 发送请求：

```go
client.WithoutRedirects().Post("/posts", url.Values{"title": {"Hello"}}).
	AssertFound().
	AssertHeader("Location", "/posts")
```

<a name="redirecting-back"></a>
### 重定向回原页面

验证失败的表单会把浏览器送回它来源的页面，并闪存错误和提交的输入。用 `From` 告诉测试客户端请求来自哪个页面，然后用 `AssertRedirectBackWithErrors` 检查重定向：

```go
func TestSignUpsNeedAValidEmail(t *testing.T) {
	client := tests.New(t)

	form := url.Values{"name": {"Taylor"}, "email": {"taylor"}, "password": {"secret123"}}

	client.From("/sign-up").Post("/sign-up", form).
		AssertRedirectBackWithErrors("email").
		AssertSessionHasInput("email", "taylor").
		AssertSessionMissingInput("password")
}
```

`From` 会设置请求的 `Referer` 请求头。`AssertRedirectBack` 只检查重定向，`AssertRedirectBackWithoutErrors` 还会检查验证已通过。`AssertSessionHasInput` 检查下一页表单显示的[旧输入](/go/docs/validation#errors-and-old-input)，而密码字段永远不会被闪存。

<a name="available-assertions"></a>
## 可用的断言

响应上的每个断言都返回响应，因此你可以把多个检查链式组合起来。除了下面的断言，还有专门的章节介绍 [Cookie 与会话](#cookies-and-sessions)、[认证](#acting-as-a-user)、[JSON](#testing-json-apis)、[Inertia](#testing-inertia-pages)、[视图](#testing-views)、[Head 元数据](#testing-head-metadata) 和[错误](#testing-errors)。

<a name="status-assertions"></a>
### 状态断言

使用 `AssertStatus` 并传入状态码，或对常见 HTTP 状态调用对应的具名断言：

```go
client.Get("/posts").AssertOK()
client.PostJSON("/api/posts", map[string]any{"title": "Hello"}).AssertCreated()
client.Delete("/api/posts/1").AssertNoContent()
client.Get("/missing").AssertNotFound()
client.Get("/custom").AssertStatus(http.StatusTeapot)
```

| 断言 | 断言内容 |
| --- | --- |
| `AssertStatus(status)` | 精确的状态码 |
| `AssertOK()`, `AssertCreated()`, `AssertAccepted()`, `AssertNoContent()` | 状态码为 `200`、`201`、`202` 或 `204`，且响应体为空 |
| `AssertSuccessful()`, `AssertClientError()`, `AssertServerError()` | 任意 `2xx`、`4xx` 或 `5xx` 状态 |
| `AssertBadRequest()`, `AssertUnauthorized()`, `AssertPaymentRequired()`, `AssertForbidden()`, `AssertNotFound()` | 状态码为 `400`、`401`、`402`、`403` 或 `404` |
| `AssertMethodNotAllowed()`, `AssertNotAcceptable()`, `AssertRequestTimeout()`, `AssertConflict()`, `AssertGone()` | 状态码为 `405`、`406`、`408`、`409` 或 `410` |
| `AssertUnsupportedMediaType()`, `AssertUnprocessable()`, `AssertFailedDependency()`, `AssertTooManyRequests()` | 状态码为 `415`、`422`、`424` 或 `429` |
| `AssertInternalServerError()`, `AssertServiceUnavailable()` | 状态码为 `500` 或 `503` |

<a name="redirect-assertions"></a>
### 重定向断言

要检查请求重定向到了哪里，请把路径或 URL 传给 `AssertRedirect`。要检查它是否重定向到了命名路由，请使用 `AssertRedirectToRoute`，并传入路由名称和参数，格式与 [`urls.Route`](/go/docs/urls) 相同。`AssertRedirectToSignedRoute` 还会检查 URL 是否带有未过期的有效[签名](/go/docs/urls#signed-urls)：

```go
client.Post("/posts", url.Values{"title": {"Hello"}}).AssertRedirect("/posts")

client.Post("/orders", url.Values{"plan": {"pro"}}).AssertRedirectToRoute("orders.show", "order", 1)

client.Post("/invitations", url.Values{"email": {"abigail@laravel.com"}}).
	AssertRedirectToSignedRoute("invitations.accept", "invitation", 7)
```

| 断言 | 断言内容 |
| --- | --- |
| `AssertRedirect(location)`, `AssertRedirectContains(text)` | 你发送的请求重定向到了该路径或 URL，或重定向到包含该文本的位置 |
| `AssertRedirectToRoute(name, params...)` | 重定向到命名路由 |
| `AssertRedirectToSignedRoute(name, params...)` | 重定向到命名路由的有效[签名 URL](/go/docs/urls#signed-urls) |
| `AssertRedirectBack()`, `AssertRedirectBackWithErrors(fields...)`, `AssertRedirectBackWithoutErrors()` | 重定向回请求[来源](#redirecting-back)的页面 |
| `AssertMovedPermanently()`, `AssertFound()`, `AssertNotModified()`, `AssertTemporaryRedirect()`, `AssertPermanentRedirect()` | 状态码 `301`、`302`、`304`、`307` 或 `308`，只有在[不跟随重定向](#following-redirects)时才能看到 |

<a name="header-and-download-assertions"></a>
### 响应头与下载断言

要检查响应的响应头，或检查响应是否下载文件，请使用响应头和下载断言：

```go
client.Get("/api/posts").
	AssertHeader("X-Request-Id", "req_123").
	AssertHeaderContains("Cache-Control", "no-store").
	AssertHeaderPresent("ETag").
	AssertHeaderMissing("X-Powered-By")

client.Get("/invoices/1/download").AssertOK().AssertDownload("invoice-1.pdf")
```

| 断言 | 断言内容 |
| --- | --- |
| `AssertHeader(key, value)`, `AssertHeaderContains(key, text)` | 响应头的精确值，或其一部分 |
| `AssertHeaderPresent(key)`, `AssertHeaderMissing(key)` | 响应包含该响应头，或不包含 |
| `AssertDownload(name)` | 响应下载了具有该名称的文件 |

<a name="content-assertions"></a>
### 内容断言

要检查响应体中的文本或 HTML，请使用内容断言：

```go
client.Get("/posts").
	AssertOK().
	AssertSee("Taylor's Post").
	AssertDontSee("Draft Post").
	AssertSeeInOrder("First Post", "Second Post").
	AssertSeeHTML("<h1>Posts</h1>")
```

| 断言 | 断言内容 |
| --- | --- |
| `AssertSee(text)`, `AssertDontSee(text)` | 响应体包含（或不包含）该文本，无论是原文还是模板转义后的形式 |
| `AssertSeeInOrder(texts...)` | 响应体按顺序包含这些文本 |
| `AssertSeeHTML(markup)`, `AssertDontSeeHTML(markup)` | 响应体原样包含（或不包含）该标记 |

<a name="validation-assertions"></a>
### 验证断言

要检查哪些字段验证失败或通过，请使用验证断言。它们从 `422` JSON 响应中读取错误，或在表单被送回时从会话中读取错误：

```go
client.Post("/sign-up", url.Values{"name": {"Taylor"}, "email": {"not-an-email"}}).
	AssertInvalid("email", "password").
	AssertValid("name").
	AssertInvalidMessage("email", "valid email")

client.Post("/settings/password", url.Values{"password": {"short"}}).
	AssertInvalidIn("password", "password")
```

| 断言 | 断言内容 |
| --- | --- |
| `AssertInvalid(fields...)` | 每个字段都有验证错误 |
| `AssertValid(fields...)` | 这些字段都没有错误；不传字段时表示验证通过 |
| `AssertInvalidMessage(field, text)` | 该字段的某条错误消息包含该文本 |
| `AssertInvalidIn(bag, fields...)`, `AssertInvalidMessageIn(bag, field, text)`, `AssertValidIn(bag, fields...)` | 同样的检查，用于把错误放入[具名错误包](/go/docs/validation#pages-with-several-forms)的表单 |

<a name="inspecting-responses-directly"></a>
### 直接检查响应

对于断言覆盖不到的检查，请直接读取响应的 `Status`、`Header` 和 `Body` 字段，并像在任何 Go 测试中那样用 `t.Errorf` 报告。`Cookie(name)` 返回响应设置的 Cookie（包含解密后的值），`JSON[T]()` 把响应体解码为 `T` 类型的值。`Request` 字段保存应用看到的请求，例如哪个路由作出了响应：

```go
res := client.Get("/users/7").AssertOK()

if name := res.Request.Route().Name; name != "users.show" {
	t.Errorf("the route was %q", name)
}

t.Log(res.Body)
```

Go 只在测试失败时显示测试日志，或在给 `go test` 传入 `-v` 时显示。

<a name="testing-json-apis"></a>
## 测试 JSON API

`GetJSON` 发送一个要求返回 JSON 的 `GET` 请求。`PostJSON`、`PutJSON` 和 `PatchJSON` 做同样的事，并把你的值（例如结构体或映射）作为 JSON 请求体发送。`DeleteJSON` 发送一个要求返回 JSON 的 `DELETE` 请求，可以带可选的 JSON 请求体。

`AssertJSON` 检查响应体是否包含某个值。按你关心的字段逐层镜像结构，Laravel 会忽略对象中你没有提到的键，例如 `id`、`email` 或 `meta`，也会忽略列表中你给出项之后的项。列表项从第一项开始按顺序比较。例如，如果 `/api/users` 返回：

```json
{
	"data": [
		{ "id": 1, "name": "Taylor", "email": "taylor@laravel.com" },
		{ "id": 2, "name": "Abigail", "email": "abigail@laravel.com" }
	],
	"meta": { "total": 2 }
}
```

你只需给出想检查的键：

```go
func TestUsersAreListed(t *testing.T) {
	client := tests.New(t)

	client.GetJSON("/api/users").AssertOK().AssertJSON(map[string]any{
		"data": []any{
			map[string]any{"name": "Taylor"},
			map[string]any{"name": "Abigail"},
		},
	})
}
```

断言失败时，失败消息会指出 JSON 首次不同的位置，例如 `data.1.name`。

要用点路径检查单个值，请调用 `AssertJSONPath`。路径的每一段是对象键或列表索引，因此 `data.0.name` 读取第一个用户的名字。要统计列表或对象的项数，请使用 `AssertJSONCount`，其中路径 `""` 统计响应体本身：

```go
client.GetJSON("/api/users").
	AssertJSONPath("data.0.name", "Taylor").
	AssertJSONCount("data", 2)
```

要用自己的代码检查值，请把一个函数传给 `AssertJSONPathWhere`，其参数类型就是读取该值所用的类型。要检查某个路径没有值，请使用 `AssertJSONMissingPath`：

```go
client.GetJSON("/api/users").
	AssertJSONPathWhere("meta.total", func(total int) bool { return total >= 2 }).
	AssertJSONMissingPath("data.0.password")
```

要匹配整个响应体（不允许其它键或项），请使用 `AssertExactJSON`；要接受任意顺序的列表，请使用 `AssertSimilarJSON`。

`AssertJSON` 从响应体顶部开始匹配，而 `AssertJSONFragment` 检查某个对象是否出现在响应体的任意位置，例如列表中的某个用户，`AssertJSONMissing` 则检查它没有出现在任何位置：

```go
client.GetJSON("/api/users").
	AssertJSONFragment(map[string]any{"name": "Taylor", "role": "admin"}).
	AssertJSONMissing(map[string]any{"name": "Jess"})
```

要在不固定具体值的情况下检查响应体的键和嵌套结构，请使用 `AssertJSONStructure`。列表列出必需的键，映射给出每个键对应值的结构，`*` 键给出列表中每一项的结构：

```go
client.GetJSON("/api/users").AssertJSONStructure(map[string]any{
	"data": map[string]any{"*": []any{"id", "name", map[string]any{"team": []any{"id", "name"}}}},
	"meta": []any{"total"},
})
```

如果结构中没有列出的键也应该让测试失败，请使用 `AssertExactJSONStructure`。

要把响应体当作自己的类型处理，请用 `JSON[T]()` 解码，当响应体不是该类型的有效 JSON 时它会让测试失败。字段只匹配名称完全相同的键，因此请为每个字段加上 `json` 标签：

```go
type usersResponse struct {
	Data []struct {
		Name string `json:"name"`
	} `json:"data"`
}

body := client.GetJSON("/api/users").AssertOK().JSON[usersResponse]()
```

<a name="fluent-json-assertions"></a>
### 流式 JSON 断言

API 响应可能会开始发送没人想发送的字段，例如添加到模型上的敏感列。`AssertJSONMatches` 把响应体作为 `*webtest.JSON` 传给你的函数，如果响应体中有任何键未被检查，它就会失败，除非你用 `Etc` 允许其余部分：

```go
package feature_test

import (
	"testing"

	"go.laravel.com/webtest"

	"app/tests"
)

func TestUsersAreShownWithoutTheirPassword(t *testing.T) {
	client := tests.New(t)

	client.GetJSON("/api/users/1").AssertJSONMatches(func(j *webtest.JSON) {
		j.Equals("id", 1).
			Equals("name", "Taylor").
			Missing("password").
			Scope("team", func(team *webtest.JSON) { team.Has("id").Etc() })
	})
}
```

用 `Scope` 检查某个路径上的对象或列表（函数内的路径从该处开始），用 `First` 检查列表的第一项，用 `Each` 检查每一项，用 `Etc` 允许未检查的键：

```go
client.GetJSON("/api/users").AssertJSONMatches(func(j *webtest.JSON) {
	j.Count("data", 2).
		First("data", func(user *webtest.JSON) { user.Equals("name", "Taylor").Etc() }).
		Each("data", func(user *webtest.JSON) {
			user.Where("id", func(id int) bool { return id > 0 }).Missing("password").Etc()
		}).
		Etc()
})
```

| 方法 | 断言内容 |
| --- | --- |
| `Has(path)`, `HasAny(paths...)`, `Missing(path)` | 某个路径有值、其中一个路径有值，或没有值 |
| `Equals(path, want)` | 某个路径上的值 |
| `Where(path, check)` | 某个路径上的值通过你的检查，并按函数参数类型读取 |
| `Contains(path, item)` | 列表或对象包含该项 |
| `Count(path, n)`, `CountBetween(path, least, most)` | 列表或对象有多少项 |
| `Scope(path, check)`, `First(path, check)`, `Each(path, check)` | 某个路径上的值、列表的第一项或每一项，各自用独立的函数检查 |
| `Etc()` | 无：它允许函数未检查的键 |

<a name="testing-inertia-pages"></a>
## 测试 Inertia 页面

要测试 [Inertia](/go/docs/inertia) 页面，请用页面组件调用 `AssertInertia`，然后用 `AssertProp` 和 `AssertPropMissing` 按点路径检查其 props：

```go
client.Get("/users/1").
	AssertOK().
	AssertInertia("Users/Show").
	AssertProp("user.name", "Taylor").
	AssertPropMissing("user.password")
```

关于延迟 props、闪存数据、部分重载以及用 `AssertInertiaMatches` 检查每个 prop，请参阅 Inertia 指南中[测试页面](/go/docs/inertia#testing-pages)一节。

<a name="testing-views"></a>
## 测试视图

渲染了[视图](/go/docs/views)的响应会保留视图名称和处理器传给它的数据，因此你可以检查它们而不必匹配 HTML。`AssertViewIs` 检查名称，`AssertViewHas` 按点路径检查值，路径可以穿过映射键、导出的结构体字段、无参数的导出方法（例如分页器的 `Items`）和切片索引，例如 `Users.0.Name` 或 `Posts.Items.0.Title`：

```go
func TestTheUserListShowsEachUser(t *testing.T) {
	client := tests.New(t)
	client.Create(factories.User, func(u *models.User) { u.Name = "Taylor" })

	client.Get("/users").
		AssertOK().
		AssertViewIs("users.index").
		AssertViewHas("Users.0.Name", "Taylor")
}
```

要把整个页面与你根据预期数据渲染的视图进行比较，请使用 `AssertRenders`，视图指南中[测试视图](/go/docs/views#testing-views)一节对此作了介绍。

<a name="testing-head-metadata"></a>
## 测试 Head 元数据

要检查页面的 [Head 元数据](/go/docs/head)，例如标题和社交标签，请使用 `AssertTitle`、`AssertMeta` 和 `AssertMetaMissing`。它们读取 HTML 页面的 `<head>` 或 Inertia 页面的 `head` prop，因此一个测试对两者都适用：

```go
client.Get("/posts/1").
	AssertOK().
	AssertTitle("Hello World · Laravel").
	AssertMeta("og:title", "Hello World · Laravel").
	AssertMetaMissing("robots")
```

关于结构化数据、canonical URL 等链接以及其余 head 断言，请参阅 Head 元数据指南中[测试 Head](/go/docs/head#testing-the-head) 一节。

<a name="testing-errors"></a>
## 测试错误

为[错误](/go/docs/errors)渲染的响应会保留它来自的错误，因此你可以检查错误本身，而不必匹配页面文本。例如，假设你的结账处理器在信用卡被拒时返回 `store.ErrCardDeclined`。`AssertError` 像 `errors.Is` 那样检查响应中的错误，`AssertErrorWhere` 像 `errors.As` 那样找到某种类型的错误并检查其字段：

```go
client.Post("/checkout", nil).AssertPaymentRequired().AssertError(store.ErrCardDeclined)

client.Post("/checkout", nil).AssertErrorWhere(func(err *store.DeclinedError) bool {
	return err.Reason == "insufficient funds"
})
```

`AssertReported` 检查请求是否[报告](/go/docs/errors)了匹配的错误，可能是因为请求因该错误而失败，也可能是因为你的代码把它传给了 `r.Report`。`AssertNotReported` 检查请求没有报告匹配的错误，`AssertNothingReported` 检查它完全没有报告任何错误。

当 `laravel.Report` 在请求之外报告错误时，例如从任务中报告，没有任何响应持有该错误。这时请在客户端上调用 `AssertReported`，它会检查应用在测试期间报告的所有错误。要了解更多，请参阅错误处理指南中[测试错误](/go/docs/errors#testing-errors)一节。

<a name="testing-the-database"></a>
## 测试数据库

注册用户或下单的测试需要一个包含你的表、并且没有上一次测试残留数据行的数据库。Laravel 会给每个测试一个由迁移构建的数据库，并在测试结束时回滚测试写入的内容。

<a name="refreshing-the-database"></a>
### 刷新数据库

应用的 `tests.New` 会把 `laraveltest.RefreshDatabase` 传给 `laraveltest.New`，因此它构建的每个测试都有数据库：

```go
package feature_test

import (
	"net/url"
	"testing"

	"go.laravel.com/db"

	"app/tests"
)

func TestPublishingAPostSavesIt(t *testing.T) {
	client := tests.New(t)

	client.Post("/posts", url.Values{"title": {"Hello"}}).AssertRedirect("/posts")

	client.AssertDatabaseHas("posts", db.Values{"title": "Hello"})
}
```

测试不会针对 `DATABASE_URL` 指定的数据库运行，因为它们会改变你的开发数据。相反，每个测试包会借用旁边一个带编号的测试数据库副本，其它正在运行的包不会使用它，因此 `go test ./...` 可以同时运行你的各个包。例如，当 `DATABASE_URL` 为 `postgres://postgres@127.0.0.1/laravel` 时，测试会使用 `laravel_test_1`、`laravel_test_2` 等。`RefreshDatabase` 使用来自 `.env` 或 `.env.testing` 文件、shell 环境或 `laraveltest.Env` 的 `DATABASE_URL`。它会在 PostgreSQL 和 MySQL 上创建这些副本，因此数据库用户需要拥有创建数据库的权限。在 SQLite 上，每个客户端会得到一个全新的内存数据库。

这些副本会在多次测试运行之间保留，因此测试不必每次都等待迁移。当应用代码或包的测试发生变化时（包括迁移），Laravel 会根据你的所有[迁移](/go/docs/migrations)重建该包的副本。如果你已经把迁移[压缩](/go/docs/migrations#squashing-migrations)到一个表结构文件中，Laravel 会先加载该文件，然后只运行此后新增的迁移，这样在有数百个迁移时能更快地构建测试数据库。更改表结构文件也会触发副本重建。

如果你的应用没有数据库，请从 `tests/tests.go` 中移除 `laraveltest.RefreshDatabase`，测试就不再需要数据库服务器。

每个客户端都在一个永不提交的事务中运行，因此测试结束时它的更改就会消失。客户端的请求、它的工厂，以及你用 [`client.Context()`](#calling-your-code-directly) 调用的代码都使用该事务，而应用自己的事务会在其中作为保存点运行。请注意以下差异：

- 自增 ID 会从一个测试继续计数到下一个测试，因为回滚不会重置它们。请断言应用返回的 ID，而不是 `1` 这样的固定值。
- 在迁移中创建表，不要在测试中创建。在 MySQL 上，`CREATE TABLE` 这样的语句会提交事务。
- 测试写入的数据行对其他连接不可见，例如你自己启动的队列工作进程。

要给测试提供所需的数据行，请用客户端的 `Create` 和[模型工厂](/go/docs/factories)创建它们，如[以用户身份操作](#acting-as-a-user)所示。`Create` 通过客户端的事务插入模型，插入失败时会让测试失败。

<a name="seeding-the-database"></a>
### 填充数据库

如果测试只需要一两条记录，请优先使用[模型工厂](/go/docs/factories)而不是填充器，这样每个测试都能展示它所依赖的数据：

```go
user := client.Create(factories.User)

posts := client.CreateMany(3, factories.Post.For("user", user))
```

当测试需要更大的一组数据行时，请用你的某个[填充器](/go/docs/seeding)的名称调用客户端的 `Seed`。它在客户端的事务中运行，因此测试结束时其数据行就会消失。不传名称时，它会像 `db:seed` 那样运行所有填充器：

```go
func TestTheArchiveListsEveryPost(t *testing.T) {
	client := tests.New(t)

	client.Seed("posts").Get("/archive").AssertOK().AssertSee("Archive")
}
```

当大多数测试都需要相同的数据行时，例如角色数据，请改为对每个测试数据库副本只填充一次。在 `tests/tests.go` 中把 `laraveltest.SeedOnce` 加到 `RefreshDatabase` 旁边：

```go
func New(t testing.TB, with ...laraveltest.Option) *laraveltest.Client {
	with = append([]laraveltest.Option{
		laraveltest.RefreshDatabase,
		laraveltest.SeedOnce("roles"),
	}, with...)

	return laraveltest.New(t, bootstrap.Options(), with...)
}
```

填充器会在迁移重建副本之后立即运行，它们的数据行会被提交。每个测试只回滚自己的更改，因此每个测试开始时都带有已填充的数据行，包括统计或列出数据行的测试。与迁移一样，当你的代码或测试发生变化时，填充器会再次运行，并且运行时不会使用测试的伪造工具。

一个包的测试共享同一个副本，因此该包的每个测试都需要相同的 `SeedOnce`，这就是把它放在 `tests.New` 中的原因。传入了其他填充器的测试会失败，并说明该副本有哪些填充器。

`Seed` 和 `SeedOnce` 都需要 `RefreshDatabase`，因此测试无法把填充数据写入你的开发数据库。

<a name="database-assertions"></a>
### 数据库断言

要检查应用写入了什么，请在客户端上使用 `AssertDatabaseHas` 及其它数据库断言。每个断言都通过客户端的事务读取表：

```go
func TestCancellingAnImportFailsIt(t *testing.T) {
	client := tests.New(t)

	client.Post("/imports/7/cancel", nil).AssertRedirect("/imports")

	client.AssertDatabaseHas("imports", db.Values{"id": 7, "status": "failed"})
	client.AssertDatabaseMissing("imports", db.Values{"id": 7, "failed_at": nil})
	client.AssertDatabaseEmpty("import_chunks")
}
```

| 断言 | 断言内容 |
| --- | --- |
| `AssertDatabaseHas(table, values)` | 存在一行具有所有给定列值 |
| `AssertDatabaseMissing(table, values)` | 不存在具有所有给定列值的行 |
| `AssertDatabaseCount(table, count)` | 表恰好有 `count` 行 |
| `AssertDatabaseEmpty(table)` | 表没有任何行 |
| `AssertModelExists(&model)` | 按 ID 找到的模型数据行存在 |
| `AssertModelMissing(&model)` | 模型的数据库行不存在 |

`nil` 值匹配 NULL。`AssertDatabaseHas` 失败时，它会显示表的最初几行，让你看到应用实际写入了什么。

这些断言读取你的默认数据库。如果你的应用写入[具名连接](/go/docs/database#using-more-than-one-database)，例如 `reporting` 数据库中的审计数据行，请先用连接名调用 `OnConnection`：

```go
client.OnConnection("reporting").AssertDatabaseCount("audits", 1)
```

你也可以用 `client.Context()` 加载模型并自行检查字段，对于日期和计算值，这通常更清晰：

```go
imported, err := model.Find[models.Import](client.Context(), importID)
if err != nil {
	t.Fatal(err)
}

if imported.FailedAt == nil {
	t.Error("the import has no failed_at time")
}
```

<a name="fakes"></a>
## 伪造

与其在测试中调用外部 API、发送真实邮件或运行外部进程，Laravel 提供了伪造工具，它们会记录你的应用发送了什么，供你检查。先构建客户端，然后把客户端传给每个伪造工具的 `New`，它会把伪造工具安装到该客户端的应用中并返回该工具。请求运行之后，用伪造工具自己的断言检查它发送了什么：

```go
func TestPlacingAnOrder(t *testing.T) {
	client := tests.New(t)
	dispatched := eventtest.New(client)
	emails := mailtest.New(client)

	client.Post("/orders", url.Values{"total": {"2500"}}).AssertRedirect("/orders")

	emails.AssertSent[mails.OrderConfirmed]()
	dispatched.AssertDispatched[events.OrderPlaced]()
}
```

各子系统的指南介绍了它对应的伪造工具和断言：

- [广播](/go/docs/broadcasting#testing)（`broadcasttest.New`）
- [事件](/go/docs/events#testing-events)（`eventtest.New`）
- [HTTP 客户端](/go/docs/http-client#testing)（`httpclienttest.New`）
- [邮件](/go/docs/mail#testing)（`mailtest.New`）
- [通知](/go/docs/notifications#testing)（`notificationtest.New`）
- [进程](/go/docs/processes#testing)（`processtest.New`）
- [队列](/go/docs/queues#faking-the-queue)（`queuetest.New`）
- [Slack](/go/docs/slack#testing)（`slacktest.New`）
- [短信](/go/docs/sms#testing)（`smstest.New`）

少数伪造工具改变的是请求读取的内容，而不是它发送的内容。`laraveltest.FakeDisk("public")` 选项会用临时目录替换[存储磁盘](/go/docs/filesystem#testing)，而 `feature.Fake(client.Context(), features.NewAPI, true)` 会把[功能开关](/go/docs/feature-flags#testing)固定为某个值。

> [!NOTE]
> 一个应用每种伪造工具只持有一个，因此对同一包再次调用同一客户端的 `New` 会让测试失败。请保留第一次调用返回的伪造工具。

<a name="replacing-dependencies"></a>
## 替换依赖

要测试与外部系统（例如支付服务商）交互的代码，请把应用使用的服务替换为一个不会离开你进程的实现。你的处理器和任务通过 `services.From(ctx)` 获取服务，它返回 `services.New` 为应用构建的服务。每个测试都构建自己的应用，因此测试可以替换服务，之后也无需换回来。

如果服务通过 Laravel 的 [HTTP 客户端](/go/docs/http-client#base-urls-and-reusable-clients)发送请求，请用 `httpclienttest` 伪造它们，如[伪造](#fakes)一节所示。对于自行发送请求的客户端，例如服务商的 SDK，请让它指向你的测试启动的服务器。例如，假设你的 `billing.Client` 会向 `BaseURL` 字段中的地址调用服务商。下面这个测试用标准库的 `httptest` 包启动一个伪造服务商，并设置 `services.From(client.Context())` 返回的服务的 `Billing` 字段：

```go
package feature_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"app/billing"
	"app/services"
	"app/tests"
)

func TestInvoicesAreListed(t *testing.T) {
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `[{"id": 1, "total": 4200}]`)
	}))
	t.Cleanup(provider.Close)

	billingClient := billing.NewClient("sk_test_key", "usd")
	billingClient.BaseURL = provider.URL

	client := tests.New(t)
	services.From(client.Context()).Billing = billingClient

	client.Get("/invoices").AssertOK().AssertSee("4200")
}
```

应用会在每个请求中读取它的服务，因此下一个请求就会使用替换后的服务，而其它服务保持 `services.New` 构建它们时的样子。

当服务是接口时，例如一个查找地址坐标的 `Geocoder`，你的伪造实现可以是一个自行实现该接口的小类型。这个伪造实现返回固定坐标，并记录每个被查询的地址，因此测试永远不会调用真实的地理编码服务：

```go
package feature_test

import (
	"context"
	"slices"
	"testing"

	"app/geo"
	"app/services"
	"app/tests"
)

type fakeGeocoder struct {
	addresses []string
}

func (g *fakeGeocoder) Locate(ctx context.Context, address string) (geo.Coordinates, error) {
	g.addresses = append(g.addresses, address)

	return geo.Coordinates{Latitude: 41.8781, Longitude: -87.6298}, nil
}

func TestStoresAreFoundNearTheAddress(t *testing.T) {
	client := tests.New(t)
	geocoder := &fakeGeocoder{}
	services.From(client.Context()).Geocoder = geocoder

	client.Get("/stores?address=Chicago").AssertOK()

	if !slices.Equal(geocoder.addresses, []string{"Chicago"}) {
		t.Errorf("geocoded %v, want [Chicago]", geocoder.addresses)
	}
}
```

> [!WARNING]
> 请在第一个使用该服务的请求之前替换它，并且不要在请求运行期间更改它。

<a name="time-travel"></a>
## 时间旅行

要测试之后会发生什么，例如邀请过期，请把应用的时间向前推进，而不是等待。例如，假设你的邀请链接有效期为一天：

```go
package feature_test

import (
	"testing"
	"time"

	"app/tests"
)

func TestInvitationsExpireAfterADay(t *testing.T) {
	client := tests.New(t)

	type invitationResponse struct {
		Link string `json:"link"`
	}
	invitation := client.PostJSON("/invitations", nil).AssertCreated().JSON[invitationResponse]()

	client.Travel(25 * time.Hour)

	client.Get(invitation.Link).AssertForbidden()
}
```

`Travel` 通过 `time.Duration` 把时间向前推进。推进之后，应用的时间会静止不动，直到你调用 `TravelBack`。每个方法都返回客户端，因此你可以在其后链式调用请求。你还可以调用以下方法：

- `TravelTo(t)` 前往某个 `time.Time`。对于一个月或一年，请把它加到当前时间上，例如 `client.TravelTo(client.Now().AddDate(0, 1, 0))`。
- `Now()` 返回应用的当前时间，用于构建与应用自身时间比较的时间点，例如两小时后发布的文章：`client.Now().Add(2 * time.Hour)`。
- `Freeze()` 让时间停在当前位置。
- `FreezeSecond()` 让时间停在当前这一秒的开头，这样你的测试中的时间与数据库按秒存储的时间比较时会完全一致。
- `TravelBack()` 回到现在。

Laravel 在所有检查时间的地方读取推进后的时间，例如会话、缓存值、[签名 URL](/go/docs/urls#signed-urls)、[速率限制](/go/docs/rate-limiting)、延迟任务和模型时间戳。每个测试的应用都有自己的时钟，因此并行运行的测试不会互相移动对方的时间。在你自己的代码中，请用 [`date.Now(ctx)`](/go/docs/time#the-current-time) 读取时间，而不是 `time.Now()`，这样测试才能移动它。

<a name="calling-your-code-directly"></a>
## 直接调用你的代码

有些代码直接调用比通过请求测试更容易，例如监听器、模型的钩子，或给文章排序的函数。像调用任何 Go 函数那样调用它，需要上下文的地方传入 `client.Context()`。该上下文携带客户端的应用，因此你的代码能够访问与客户端请求相同的配置、服务和伪造工具，它的查询也会在客户端的事务中运行。

例如，假设你的应用有一个 `digest` 包，其中有一个返回用户得票最多文章的函数：

```go
package digest

import (
	"context"

	"go.laravel.com/model"

	"app/models"
)

func PopularPosts(ctx context.Context, user models.User) ([]models.Post, error) {
	return model.Query[models.Post]().WhereEq("user_id", user.ID).OrderByDesc("votes").Limit(5).Get(ctx)
}
```

这个测试创建两篇文章，然后用客户端的上下文调用该函数：

```go
package feature_test

import (
	"testing"

	"app/database/factories"
	"app/digest"
	"app/models"
	"app/tests"
)

func TestPopularPostsStartWithTheMostVoted(t *testing.T) {
	client := tests.New(t)
	user := client.Create(factories.User)
	client.Create(factories.Post.For("user", user), func(p *models.Post) { p.Votes = 10 })
	popular := client.Create(factories.Post.For("user", user), func(p *models.Post) { p.Votes = 150 })

	posts, err := digest.PopularPosts(client.Context(), user)
	if err != nil {
		t.Fatal(err)
	}

	if len(posts) != 2 || posts[0].ID != popular.ID {
		t.Errorf("got %v, want the post with 150 votes first", posts)
	}
}
```

对于用 `auth.User` 读取已登录用户的代码，请从以该用户身份操作的客户端获取上下文：`client.ActingAs(&user).Context()`。要像工作进程那样通过中间件运行队列任务的一次尝试，请使用 `client.Attempt`，队列指南中[测试任务](/go/docs/queues#testing-a-job)一节对此作了介绍。

> [!NOTE]
> 请传入 `client.Context()`，而不是 `t.Context()` 或 `context.Background()`。它们不携带应用，因此 Laravel 的函数会 panic，并告诉你应该传入哪个上下文。

<a name="testing-console-commands"></a>
## 测试控制台命令

要在测试中运行[控制台命令](/go/docs/console)，请用你在 `laravel` 之后会输入的命令行调用客户端的 `Command`。命令在客户端的应用和事务中运行，Laravel 会捕获它的输出和退出状态供你检查：

```go
func TestStaleDraftsArePruned(t *testing.T) {
	client := tests.New(t)

	client.Command("posts:prune --days=30").
		AssertSuccessful().
		AssertErrorOutputContains("Deleted 2 drafts.")
}
```

`Line` 和 `Table` 的结果进入标准输出，因此请用 `AssertOutputContains` 检查。`Info`、`Success`、`Warn` 和 `Error` 的消息，以及 `Run` 返回的错误，进入标准错误，因此请用 `AssertErrorOutputContains` 检查。你也可以用 `AssertOutputMissing`、`AssertErrorOutputMissing` 和 `AssertNoOutput` 检查输出不存在。

要回答命令的提示，请按命令询问的顺序为每个提示传入一个 `laraveltest.Answer`：

```go
client.Command("user:create",
	laraveltest.Answer("What is the user's name?", "Taylor"),
	laraveltest.Answer("Create the user?", "yes"),
).AssertSuccessful()
```

要了解更多，请参阅控制台指南中[测试命令](/go/docs/console#testing-commands)一节。
