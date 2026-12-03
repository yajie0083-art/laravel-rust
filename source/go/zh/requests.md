# 请求

- [简介](#introduction)
- [访问请求](#accessing-the-request)
- [请求路径、主机与方法](#request-path-host-and-method)
- [请求头](#request-headers)
- [内容协商](#content-negotiation)
- [Cookie](#cookies)
- [输入](#input)
    - [获取输入](#retrieving-input)
    - [查询字符串输入](#query-string-input)
    - [原始请求体与 JSON](#the-raw-body-and-json)
    - [旧输入](#old-input)
- [文件](#files)
    - [获取上传的文件](#retrieving-uploaded-files)
    - [文件名、类型与扩展名](#file-names-types-and-extensions)
    - [保留上传的文件](#keeping-uploaded-files)
- [类型化且经过验证的输入](#typed-validated-input)
- [中间件中的输入](#input-in-middleware)
    - [转换输入](#transforming-input)

<a name="introduction"></a>
## 简介

Laravel 的 `web.Request` 让你可以处理应用当前正在处理的 HTTP 请求。通过它，你可以读取请求的 URL、请求头和 Cookie，以及客户端提交的输入和文件。例如，注册表单的处理器可以读取用户输入的名字和邮箱地址，API 端点则可以读取客户端发送的 JSON。

对于大多数表单和 API 端点来说，你不需要逐个读取字段。你可以用结构体描述期望的输入，Laravel 会为你填充结构体并验证输入。

<a name="accessing-the-request"></a>
## 访问请求

每个[处理器](/go/docs/handlers)和[中间件](/go/docs/middleware)都会把当前请求作为第一个参数接收，因此你可以从 `r` 中读取请求头、Cookie、路由参数和输入：

```go
package users

import (
	"go.laravel.com/web"
)

func Show(r *web.Request) *web.Response {
	id := r.PathValue("user")
	agent := r.Header.Get("User-Agent")

	// ...
	return web.Text(id + " (" + agent + ")")
}
```

Laravel 会在你的处理器运行之前读取请求体，因此 JSON 和表单输入都已就绪。`web.Request` 内嵌了 Go 的 `*http.Request`，因此你从 `net/http` 熟悉的字段和方法保持原有的名称，例如 `r.Method`、`r.URL`、`r.Header` 和 `r.PathValue`。如果某个库需要一个标准请求，你可以把 `r.Request` 传给它。

请求同时也是一个 `context.Context`。当你执行查询、调用缓存，或调用自己的某个接收 `ctx` 的函数时，请传入 `r` 本身。

<a name="request-path-host-and-method"></a>
## 请求路径、主机与方法

你的处理器经常需要知道请求被发送到了哪里。例如，你可能根据请求的路径在导航中高亮当前页面，或者根据完整 URL 构建一个链接。路径和方法是标准请求的字段，请求还提供了若干方法来读取它的 URL 和主机：

```go
import "net/http"

r.URL.Path     // "/users/1"
r.FullURL()    // "https://example.com/users/1?tab=posts"
r.Root()       // "https://example.com"
r.Host         // "example.com"，URL 带端口时包含端口
r.Hostname()   // "example.com"，不含端口
r.IsSecure()   // 是否通过 HTTPS 发起
r.IP()         // 客户端的 IP 地址，例如 "203.0.113.5"

if r.Method == http.MethodPost {
	// ...
}
```

要检查路径是否匹配某个模式，请使用 `r.Is`。`*` 可匹配路径中的任意部分，因此 `admin/*` 会匹配 `/admin/users` 和 `/admin/users/1`。如果传入多个模式，只要路径匹配其中任意一个，`r.Is` 就返回 `true`：

```go
if r.Is("admin/*") {
	// ...
}
```

如果你的应用运行在负载均衡器之后，`r.IP`、`r.Host` 和 `r.IsSecure` 描述的是负载均衡器发往你应用的请求，而不是客户端的原始请求。一旦你把[负载均衡器信任为代理](/go/docs/middleware#trusting-proxies)，它们描述的就会变成客户端的请求。

有时你想用不同的查询字符串链接到当前页面，例如对列表排序或在页面之间翻页。使用 `r.FullURLWithQuery` 添加或替换查询参数，使用 `r.FullURLWithoutQuery` 移除它们。例如，在 `https://example.com/users?page=2` 上：

```go
import "net/url"

r.FullURLWithQuery(url.Values{"sort": {"name"}}) // "https://example.com/users?page=2&sort=name"
r.FullURLWithoutQuery("page")                    // "https://example.com/users"
```

要读取路由参数，例如 `/users/{user}` 中的 `{user}`，请使用 `r.PathValue` 或 `r.PathInt`。要了解更多关于路由参数的内容，或如何用 `r.RouteIs` 检查哪个路由匹配了请求，请查看路由指南中[路由参数](/go/docs/routing#route-parameters)和[访问当前路由](/go/docs/routing#accessing-the-current-route)两节。

<a name="request-headers"></a>
## 请求头

要读取客户端发送的某个请求头，例如发起请求的浏览器的 `User-Agent`，请使用标准的 `r.Header.Get`。当客户端没有发送该请求头时，它返回 `""`。如果你的 API 使用令牌认证客户端，`r.BearerToken` 会从 `Authorization: Bearer` 请求头中读取令牌，没有时同样返回 `""`：

```go
agent := r.Header.Get("User-Agent")

token := r.BearerToken()
```

有时你需要客户端发送的所有请求头，例如在配置 webhook 提供方的集成时，记录对方发来的内容。`r.Header` 是一个标准的 `http.Header`，即从每个请求头名称到其值的映射，因此你可以遍历它：

```go
import "log/slog"

for name, values := range r.Header {
	slog.InfoContext(r, "Webhook header.", "header", name, "values", values)
}
```

客户端可能为同一个请求头名称发送多个值，例如多次发送 `Accept` 请求头。`r.Header.Get` 只返回第一个值。要读取全部值，请使用 `r.Header.Values`：

```go
for _, value := range r.Header.Values("Accept") {
	// ...
}
```

<a name="content-negotiation"></a>
## 内容协商

有时同一个 URL 要服务多种客户端，例如想要 HTML 页面的浏览器和想要 JSON 的脚本。每个客户端都会在 `Accept` 请求头中列出它能处理的响应类型，请求则提供了几个方法来读取这份列表。

要检查客户端是否接受某种类型，请使用 `r.Accepts`。例如，在提供报表的 CSV 导出之前，你可以先确认客户端能接收 CSV：

```go
if r.Accepts("text/csv") {
	// Offer the CSV export...
}
```

要以客户端最偏好的格式响应，请把你提供的类型传给 `r.Prefers`。它会遵循客户端 `Accept` 请求头中的顺序和质量值，当客户端不接受你提供的任何类型时返回 `""`。没有 `Accept` 请求头的请求会偏好你列出的第一个类型。例如，下面这个处理器会向请求 Markdown 的 AI 代理提供 Markdown 格式的文档页面，而向浏览器提供 HTML：

```go
package docs

import "go.laravel.com/web"

func Show(r *web.Request) *web.Response {
	markdown := "# Installation\n\nRun `laravel new example-app`."

	if r.Prefers("text/html", "text/markdown") == "text/markdown" {
		return web.Text(markdown).WithHeader("Content-Type", "text/markdown")
	}

	return web.View("docs.page", map[string]any{"markdown": markdown})
}
```

如果你只需要知道是否该用 JSON 响应，请使用 `r.ExpectsJSON`。对于发往 `routes/api.go` 中路由的每个请求，即使像 `curl` 这样的 API 客户端没有发送 `Accept` 请求头，它也返回 `true`；对于任何 `Accept` 请求头偏好 JSON 的请求，它也返回 `true`。Laravel 在决定是否把错误渲染为 JSON 时也会做同样的检查，因此对于同时注册在 `routes/web.go` 和 `routes/api.go` 中的处理器，请使用 `ExpectsJSON`。例如，下面这个处理器会把文章以 JSON 返回给 API 客户端，而把页面返回给其他所有客户端：

```go
package posts

import (
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Index(r *web.Request) *web.Response {
	posts, err := model.Query[models.Post]().Get(r)
	if err != nil {
		return web.Fail(err)
	}

	if r.ExpectsJSON() {
		return web.JSON(posts)
	}

	return web.View("posts.index", posts)
}
```

浏览器和某些前端库（包括 Inertia）可以在用户点击链接之前就预加载页面，这样用户点击时页面就会立刻出现。这类请求会携带 `Sec-Purpose: prefetch` 或 `Purpose: prefetch` 请求头，`r.IsPrefetch` 对它们返回 `true`。用户可能永远看不到预加载的页面，因此请跳过统计页面浏览量之类的副作用：

```go
if !r.IsPrefetch() {
	// Count the page view...
}
```

<a name="cookies"></a>
## Cookie

要读取某个 Cookie 的值，例如用户选择的颜色主题，请使用 `r.CookieValue`。当浏览器没有发送该 Cookie 时，它返回 `""`，因此你可以搭配 `cmp.Or` 设置默认值：

```go
theme := cmp.Or(r.CookieValue("theme"), "light")
```

要检查 `*http.Cookie` 本身，或区分空 Cookie 与缺失的 Cookie，请使用 `r.Cookie`；当浏览器没有发送该 Cookie 时，它返回 `http.ErrNoCookie`：

```go
if c, err := r.Cookie("theme"); err == nil {
	// ...
}
```

在 `web` 中间件组的路由上，Laravel 会加密你的 Cookie，因此 `r.CookieValue` 和 `c.Value` 保存的是解密后的值。如果浏览器改动了 Cookie 的值，`r.CookieValue` 会返回 `""`，`r.Cookie` 会返回 `http.ErrNoCookie`，就好像浏览器没有发送它一样。要了解更多关于设置和删除 Cookie 的内容，请查看 Cookie 指南中[发送 Cookie](/go/docs/cookies#sending-cookies)一节。

<a name="input"></a>
## 输入

<a name="retrieving-input"></a>
### 获取输入

请求体输入来自 JSON 对象、URL 编码表单或 `multipart/form-data` 请求体。要读取请求体输入，请为期望的字段定义一个带 `json` 标签的结构体，这样处理器只会看到它请求的字段，查询字符串参数也不会混入表单或 JSON 请求体。当这些字段需要诸如最大长度之类的验证规则时，请使用 [`r.Validate`](#typed-validated-input)。当你不需要验证规则时，可以用 `r.Bind` 直接解码请求体：

```go
package users

import "go.laravel.com/web"

type newUser struct {
	Name      string   `json:"name"`
	Email     string   `json:"email"`
	Roles     []string `json:"roles"`
	Subscribe bool     `json:"subscribe"`
}

func Store(r *web.Request) *web.Response {
	input, err := r.Bind[newUser]()
	if err != nil {
		return web.Fail(err)
	}

	// Store the user...

	return web.RedirectRoute("users.index")
}
```

`r.Bind` 会按照字段要求的类型读取表单文本。例如，`age=42` 会填充一个 `int`，已勾选复选框的 `on` 会以 `true` 填充一个 `bool`。嵌套的表单字段会填充嵌套结构体和切片，因此 `address[city]` 会填充 `Address` 结构体的 `City` 字段，`items[0][sku]` 会填充 `Items` 切片中第一项的 `SKU`。如果请求没有发送某个字段，结构体的该字段会保持零值。如果你需要绑定到一个已经填充过的结构体，请调用 `r.BindInto(&input)`。

如果某个值不符合字段的类型，例如 `age=abc`，`r.Bind` 会返回一个[无效输入](/go/docs/errors#invalid-input)错误，逐一指出每个错误的字段，并给出类似 “The age field must be an integer.” 的消息。把这个错误原样传给 `web.Fail`，Laravel 的处理方式与验证失败相同：把浏览器重定向回表单，并给其他客户端返回 `422` 响应。要修改消息或为字段指定更友好的名称，请改用 [`r.Validate`](#typed-validated-input)。

Laravel 的默认中间件会去除除密码以外每个字符串输入的首尾空白，并把空字符串转换为 `nil`，因此用户留空的字段会被视为缺失。查询字符串和请求体都适用这些处理。要了解更多关于关闭其中任一项或豁免某个字段的内容，请查看中间件指南中[自定义默认中间件](/go/docs/middleware#customizing-the-defaults)一节。

<a name="query-string-input"></a>
### 查询字符串输入

搜索页或列表页通常从查询字符串读取筛选条件，例如 `/products?status=archived&max_price=50`。用一个带 `json` 标签的结构体描述这些参数，并调用 `r.Query` 或 `r.QueryInto`。它们只读取查询字符串，忽略请求可能带有的任何请求体，并把文本解析成日期、数字、切片和其他类型化字段：

```go
package products

import (
	"fmt"

	"go.laravel.com/date"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"
)

type ProductFilters struct {
	Q        string     `json:"q"`
	Page     int        `json:"page"`
	Status   string     `json:"status"`
	MaxPrice *float64   `json:"max_price"`
	Since    *date.Date `json:"since"`
}

func (f *ProductFilters) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Page, rule.Min(1)),
		rule.Field(&f.Status, rule.In("active", "archived")),
	)
}

func Index(r *web.Request) *web.Response {
	filters := ProductFilters{Page: 1}
	if err := r.QueryInto(&filters); err != nil {
		return web.Fail(err)
	}

	// List the products...

	return web.Text(fmt.Sprintf("Page %d for %q", filters.Page, filters.Q))
}
```

`r.Query` 和 `r.QueryInto` 对可选字段采取宽容策略。当访客提交空白搜索表单（`?q=&page=`）或打开过期的书签（`?status=deleted&page=abc&page=0`）时，Laravel 会丢弃错误参数，保留字段的零值（在 `r.QueryInto` 中是它的初始值，例如上面的 `Page: 1`），而不是让页面失败。

当某个查询参数是必填的（例如 OAuth 回调上的 `code` 和 `state`），请在 `Rules()` 中添加 `rule.Required`。如果必填参数缺失、为空或无效，`r.Query` 会返回一个包装了 `*web.InputError` 的 `400 Bad Request` 错误：API 客户端会收到列出各字段错误的 `400` JSON 响应，浏览器则会收到 `400` 错误页面，而不是重定向：

```go
type OAuthCallback struct {
	Code  string `json:"code"`
	State string `json:"state"`
}

func (f *OAuthCallback) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Code, rule.Required),
		rule.Field(&f.State, rule.Required),
	)
}

func Callback(r *web.Request) *web.Response {
	params, err := r.Query[OAuthCallback]()
	if err != nil {
		return web.Fail(err)
	}

	// Exchange params.Code and verify params.State...
	return web.Redirect("/")
}
```

<a name="the-raw-body-and-json"></a>
### 原始请求体与 JSON

`r.Validate` 和 `r.Bind` 只读取具名字段，因此无法读取顶层是数组或单个值的 JSON 请求体，例如 `[{"sku": "A-1", "quantity": 2}]`。要把 JSON 请求体直接解码为任意类型，请调用 `r.JSON[T]()`；它对空或格式错误的 JSON 返回 `400` 错误，并让 `r.Body` 重新可读（使用 `r.JSONInto(&dst)` 可解码到已有的值中）：

```go
package orders

import (
	"fmt"

	"go.laravel.com/web"
)

type item struct {
	SKU      string `json:"sku"`
	Quantity int    `json:"quantity"`
}

func Import(r *web.Request) *web.Response {
	items, err := r.JSON[[]item]()
	if err != nil {
		return web.Fail(err)
	}

	// Import the items...

	return web.Text(fmt.Sprintf("Imported %d items", len(items)))
}
```

有时你需要客户端发送的确切字节，例如验证 Stripe webhook 上的签名。Laravel 会在你的处理器运行之前读取表单或 JSON 请求体，但会把请求体的字节留在原处，因此你可以像在任何 Go 程序中那样读取 `r.Body`。它保存的是客户端发送的原始内容，未经 Laravel 去除任何空白。对于 JSON 请求体，它是 JSON 文本，例如 `{"name":"  Taylor  "}`。对于 URL 编码表单，它是编码后的文本，例如 `name=++Taylor++`。对于 `multipart/form-data` 请求体，`r.Body` 是空的，因为 Laravel 在读取请求体时会把上传的文件保存到磁盘，而不是把请求体留在内存中：

```go
import "io"

payload, err := io.ReadAll(r.Body)
if err != nil {
	return web.Fail(err)
}

signature := r.Header.Get("Stripe-Signature")

// 使用载荷验证签名...
```

<a name="old-input"></a>
### 旧输入

当表单验证失败时，Laravel 会把表单输入闪存到[会话](/go/docs/session#flash-data)中，这样你就可以用用户输入过的内容重新填充表单。你的视图通常用 `old` 读取这些旧输入。要了解更多，请查看模板指南中[验证错误与旧输入](/go/docs/templates#validation-errors-and-old-input)一节。

如果你更想在处理器中读取旧输入，请使用会话的 `OldInput` 方法。它返回字段的值，以及旧输入中是否存在该字段：

```go
email, ok := r.Session().OldInput("email")
```

要自己闪存输入，例如在你自己的某项检查失败之后，可以携带请求的输入重定向回去。Laravel 从不会把 `password`、`password_confirmation` 和 `current_password` 字段保留在旧输入中：

```go
return web.Back().WithInput()
```

> [!NOTE]
> 如果你的应用使用 [Inertia](/go/docs/inertia)，则不需要旧输入。Inertia 表单会把用户的输入保留在浏览器中。

<a name="files"></a>
## 文件

<a name="retrieving-uploaded-files"></a>
### 获取上传的文件

当用户上传头像或为文章附加照片时，文件会通过 `multipart/form-data` 请求体到达，因此表单需要 `enctype="multipart/form-data"`。在输入结构体上把每个上传声明为 `*web.Upload` 字段（对于 `<input type="file" name="photos[]" multiple>` 这样的多文件输入，则用 `[]*web.Upload`），并用 `r.Validate` 或 `r.Bind` 读取它。用户没有选择文件时，`*web.Upload` 字段为 `nil`：

```go
package avatars

import "go.laravel.com/web"

type UpdateAvatar struct {
	Avatar *web.Upload   `json:"avatar"`
	Photos []*web.Upload `json:"photos"`
}

func Update(r *web.Request) *web.Response {
	form, err := r.Bind[UpdateAvatar]()
	if err != nil {
		return web.Fail(err)
	}

	if form.Avatar != nil {
		// ...
	}

	for _, photo := range form.Photos {
		// ...
	}

	return web.Back()
}
```

要在使用文件之前检查它的类型和大小，请在 `Rules()` 中添加文件规则并调用 `r.Validate`。要了解更多，请查看验证指南中[验证文件](/go/docs/validation#files)一节。

默认情况下，带上传的表单最大为 16 MiB，最多可上传 20 个文件。如果某个路由需要接受更大的文件，请用 `Limits` 提高它的限制，例如 `.Limits(web.Limits{Uploads: 100 << 20})` 表示 100 MiB。要允许更多文件，请设置 `SERVER_MAX_FILE_UPLOADS` 环境变量。超过任一限制的表单会在你的处理器运行之前收到 `413` 响应。要了解更多，请查看路由指南中[请求限制](/go/docs/routing#request-limits)一节。

<a name="file-names-types-and-extensions"></a>
### 文件名、类型与扩展名

`*web.Upload` 会告诉你用户上传文件的信息，例如大小和类型：

```go
avatar.Name          // "Taylor's photo.PNG"
avatar.Size          // 单位为字节
avatar.ContentType() // "image/png"
avatar.Extension()   // "png"
```

Laravel 通过读取文件自身的字节来确定 `ContentType` 和 `Extension`，而不是信任用户给出的名称。因此请根据 `ContentType` 决定接受什么。当 Laravel 无法识别文件类型时，`ContentType` 返回 `application/octet-stream`，`Extension` 返回 `""`。

> [!WARNING]
> `Name` 是用户浏览器发送的名称，其中任何目录部分都已被移除。绝不要用它判断文件究竟是什么，也绝不要把它用作路径。

有时你需要自己读取上传文件的内容，例如导入 CSV 文件中的联系人。Laravel 会把每个上传保存到临时文件，`Open` 会打开该文件以供读取。例如，下面这个处理器会逐行读取上传的 CSV 文件，因此即使文件很大，也不会一次性全部驻留内存，并把每一行添加到 `contacts` 表中：

```go
package contacts

import (
	"encoding/csv"
	"errors"
	"io"
	"net/http"

	"go.laravel.com/db"
	"go.laravel.com/web"
)

func Import(r *web.Request) *web.Response {
	var form struct {
		Contacts *web.Upload `json:"contacts"`
	}
	if err := r.BindInto(&form); err != nil {
		return web.Fail(err)
	}
	if form.Contacts == nil {
		return web.Abortf(http.StatusUnprocessableEntity, "Choose a CSV file to import.")
	}

	file, err := form.Contacts.Open()
	if err != nil {
		return web.Fail(err)
	}
	defer file.Close()

	rows := csv.NewReader(file)
	rows.FieldsPerRecord = 2

	for {
		row, err := rows.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return web.Abortf(
				http.StatusUnprocessableEntity,
				"Each row needs a name and an email address.",
			)
		}

		contact := db.Values{"name": row[0], "email": row[1]}
		if err := db.Table("contacts").Insert(r, contact); err != nil {
			return web.Fail(err)
		}
	}

	return web.Back()
}
```

如果某个库需要自己读取文件，例如接收文件名的图片处理器，请把 `Path` 传给它，它返回临时文件的位置：

```go
path := upload.Path()
```

<a name="keeping-uploaded-files"></a>
### 保留上传的文件

Laravel 会把每个上传保存到临时文件中，并在响应发送之后删除它。要保留某个上传，请在处理器返回之前用 `Store` 把它保存到你的某个[存储磁盘](/go/docs/filesystem)上。传入请求、磁盘以及用于保存文件的目录，Laravel 会为文件生成一个带正确扩展名的唯一随机名称：

```go
import "go.laravel.com/storage"

path, err := avatar.Store(r, storage.Use("public"), "avatars")
```

`Store` 返回文件在磁盘上的路径，你可以把它保存到数据库中，以便以后再次找到该文件。

如果你想自己决定文件名，请使用 `StoreAs`，并在目录之后传入名称：

```go
path, err := avatar.StoreAs(r, storage.Use("public"), "avatars", "profile.png")
```

要了解更多关于保存上传文件的内容，例如先验证上传，请查看文件存储指南中[文件上传](/go/docs/filesystem#file-uploads)一节。

<a name="typed-validated-input"></a>
## 类型化且经过验证的输入

要把表单输入接收为你自己的类型，请用一个带 `json` 标签的结构体描述字段，为该结构体提供一个 `Rules` 方法，并在处理器中调用 `r.Validate`。例如，下面这个处理器接收新用户的名字和邮箱地址：

```go
package users

import (
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"
)

type NewUser struct {
	Name  string `json:"name"`
	Email string `json:"email"`
}

func (f *NewUser) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Max(100)),
		rule.Field(&f.Email, rule.Required, rule.Email),
	)
}

func Store(r *web.Request) *web.Response {
	user, err := r.Validate[NewUser]()
	if err != nil {
		return web.Fail(err)
	}

	// Store the user...

	return web.RedirectRoute("users.index")
}
```

当输入通过其规则时，`Validate` 会填充结构体，处理器继续执行。否则，请把这个错误原样传给 `web.Fail`。Laravel 会把浏览器连同错误和用户输入的内容重定向回表单，并给 API 客户端返回列出错误的 `422` JSON 响应。要了解更多可用的规则，请查看[验证指南](/go/docs/validation)。

<a name="input-in-middleware"></a>
## 中间件中的输入

[中间件](/go/docs/middleware)同样会接收请求，并使用与处理器相同的方法读取输入。第一次调用 `r.Bind` 或 `r.Validate` 时会读取请求体，因此路由中间件能像处理器一样看到表单或 JSON 请求体的字段。例如，下面这个中间件会记录每次登录尝试的邮箱地址：

```go
package auth

import (
	"log/slog"

	"go.laravel.com/web"
)

type LogLoginAttempts struct{}

func (LogLoginAttempts) Handle(r *web.Request, next web.Next) *web.Response {
	var form struct {
		Email string `json:"email"`
	}
	if err := r.BindInto(&form); err == nil && form.Email != "" {
		slog.InfoContext(r, "Login attempt.", "email", form.Email)
	}

	return next(r)
}
```

只在挂到路由或组的中间件中读取请求体输入。[全局中间件](/go/docs/middleware#global-middleware)会在 Laravel 应用路由的[请求限制](/go/docs/routing#request-limits)之前运行，因此在那里读取请求体输入会让每个路由都受默认限制约束。要在全局中间件中规范化输入而又不强制加载请求体，请使用 [`r.Transform`](#transforming-input)。

<a name="transforming-input"></a>
### 转换输入

有时中间件应该在所有路由中，每当某个字段被读取时就改变它的值，同时又不强制加载请求体。为此，请使用 `r.Transform`。Laravel 会用每个值的“点号”表示法键和该值调用你的函数，并使用函数返回的值。它会先对请求目前已有的输入运行你的函数，等请求读取请求体字段后再对这些字段运行一次。Laravel 自带的 `TrimStrings` 和 `ConvertEmptyStrings` 中间件就是这样工作的。例如，下面这个中间件会把 `email` 字段转换为小写：

```go
package input

import (
	"strings"

	"go.laravel.com/web"
)

type LowercaseEmails struct{}

func (LowercaseEmails) Handle(r *web.Request, next web.Next) *web.Response {
	r.Transform(func(key string, value any) any {
		if email, ok := value.(string); ok && key == "email" {
			return strings.ToLower(email)
		}

		return value
	})

	return next(r)
}
```

如果你只需要对输入结构体中的特定字段做小写或大写转换，可以直接用 `transform:"lowercase"` 或 `transform:"uppercase"` 标注这些字段，而无需编写中间件。要了解更多，请查看验证指南中[转换输入字段](/go/docs/validation#transforming-input-fields)一节。
