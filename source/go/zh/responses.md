# 响应

- [简介](#introduction)
- [创建响应](#creating-responses)
    - [文本与 JSON](#text-and-json)
    - [HTML](#html)
    - [Inertia](#inertia)
    - [已创建与无内容](#created-and-no-content)
    - [状态码与响应头](#status-codes-and-headers)
    - [Cookie](#cookies)
- [重定向](#redirects)
    - [重定向到路由](#redirecting-to-routes)
    - [带闪存会话数据的重定向](#redirecting-with-flashed-session-data)
    - [重定向到预期页面](#redirecting-to-the-intended-page)
    - [重定向状态码](#redirect-status-codes)
- [文件](#files)
    - [文件下载](#file-downloads)
    - [文件响应](#file-responses)
    - [生成内容的下载](#downloads-of-generated-content)
- [流式响应](#streamed-responses)
    - [流式 JSON 响应](#streamed-json-responses)
    - [事件流](#event-streams)
- [自定义响应](#responses-of-your-own)
- [测试](#testing)

<a name="introduction"></a>
## 简介

应用中的每个路由和处理器都会向用户的浏览器或 API 客户端返回一个 HTTP 响应。在 Laravel 中，每个[处理器](/go/docs/handlers)都返回 `*web.Response`，而 `web` 包为每种响应都提供了函数，例如 `web.JSON`、`web.View` 和 `web.Redirect`。

无论处理器返回的是纯文本、JSON、渲染后的视图、重定向、文件下载还是实时流，Laravel 都会为你处理好状态码、响应头和响应体。每个函数返回的响应，你都可以在返回它之前继续修改，例如设置状态码或附加响应头。

<a name="creating-responses"></a>
## 创建响应

<a name="text-and-json"></a>
### 文本与 JSON

最基本的响应是纯文本，用 `web.Text` 返回：

```go
package routes

import (
	"go.laravel.com/config"
	"go.laravel.com/routing"
	"go.laravel.com/web"
)

func Web(route *routing.Router, cfg *config.Config) {
	route.Get("/", func(r *web.Request) *web.Response {
		return web.Text("Hello World")
	})
}
```

构建 API 或返回结构化数据时，把任意值传给 `web.JSON`。Laravel 会把该值编码为 JSON，并把 `Content-Type` 响应头设为 `application/json`。结构体按其 `json` 标签进行编码：

```go
package health

import "go.laravel.com/web"

type Health struct {
	Status  string `json:"status"`
	Version string `json:"version"`
}

func Show(r *web.Request) *web.Response {
	return web.JSON(Health{Status: "ok", Version: "1.0.0"})
}
```

如果载荷很小，定义结构体没有什么额外价值，你可以改传一个 map：

```go
return web.JSON(map[string]any{"status": "ok", "version": "1.0.0"})
```

由于[模型](/go/docs/models)是带 `json` 标签的结构体，你也可以直接返回一个模型或模型切片：

```go
package users

import (
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Index(r *web.Request) *web.Response {
	users, err := model.Query[models.User]().Get(r)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(users)
}
```

任何标记为 `json:"-"` 的字段都不会出现在 JSON 中。应用的 `User` 模型就是这样标记 `Password` 和 `RememberToken` 字段的，因此它们不会暴露在 JSON 响应中。

<a name="html"></a>
### HTML

如果你想在服务器上渲染 HTML 页面，请用 `web.View` 返回一个[视图](/go/docs/views)。传入视图的名称以及它要渲染的数据：

```go
package pages

import "go.laravel.com/web"

func About(r *web.Request) *web.Response {
	return web.View("about", map[string]any{"Company": "Laravel"})
}
```

有时你手上已经有可信的 HTML，比如构建步骤从 Markdown 生成的服务条款页面。把它传给 `web.HTML`，即可作为 HTML 页面发送。`web.HTML` 会原封不动地发送你给出的字符串，不进行转义，因此绝不要把用户提供的值放进去。在这个例子中，生成的 `terms.html` 与处理器的文件位于同一目录，`//go:embed` 会把它构建进应用：

```go
package legal

import (
	_ "embed"

	"go.laravel.com/web"
)

//go:embed terms.html
var terms string

func Terms(r *web.Request) *web.Response {
	return web.HTML(terms)
}
```

<a name="inertia"></a>
### Inertia

如果你想用 React、Vue 或 Svelte 构建前端，又不想另外构建和维护一套 API，可以返回 [Inertia](/go/docs/inertia) 响应，而不是服务端渲染的视图。把前端页面组件的名称及其 props 传给 `inertia.Render`：

```go
package posts

import (
	"go.laravel.com/inertia"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Show(r *web.Request) *web.Response {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return web.Fail(err)
	}

	return inertia.Render("Posts/Show", inertia.Props{"post": post})
}
```

要了解更多关于渲染 Inertia 页面、共享数据以及在前端处理表单的内容，请查看 [Inertia 指南](/go/docs/inertia)。

<a name="created-and-no-content"></a>
### 已创建与无内容

构建 JSON API 时，你通常会在创建资源后响应 `201 Created`，在删除资源后响应 `204 No Content`。Laravel 提供了 `web.Created`，用于把值编码为 JSON 并附带 `201` 状态码；还提供了 `web.NoContent`，用于发送空的 `204` 响应。

在这个 `posts` 处理器包中，`StorePost` 是文章的[已验证输入](/go/docs/validation#defining-the-input)，`Store` 为已登录用户创建文章，`Destroy` 删除路由所指定的文章：

```go
package posts

import (
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type StorePost struct {
	Title string `json:"title"`
	Body  string `json:"body"`
}

func (f *StorePost) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Title, rule.Required, rule.Max(255)),
		rule.Field(&f.Body, rule.Required),
	)
}

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[StorePost]()
	if err != nil {
		return web.Fail(err)
	}

	post := models.Post{UserID: models.CurrentUser(r).ID, Title: form.Title, Body: &form.Body}
	if err := model.Create(r, &post); err != nil {
		return web.Fail(err)
	}

	return web.Created(post)
}

func Destroy(r *web.Request) *web.Response {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return web.Fail(err)
	}

	if err := model.Delete(r, &post); err != nil {
		return web.Fail(err)
	}

	return web.NoContent()
}
```

如果你还想告诉客户端新文章位于哪里，可以附加一个 `Location` 响应头，其值为文章的 URL。[`urls.Route`](/go/docs/urls#models-and-your-own-types) 会根据路由名称和文章构建 URL：

```go
link, err := urls.Route(r, "posts.show", "post", &post)
if err != nil {
	return web.Fail(err)
}

return web.Created(post).WithHeader("Location", link)
```

<a name="status-codes-and-headers"></a>
### 状态码与响应头

有时处理器需要返回 `200 OK` 之外的状态码，比如在把后台导出任务放入队列后返回 `202 Accepted`。要给任意响应设置状态码，请链式调用 `WithStatus`：

```go
package exports

import (
	"net/http"

	"go.laravel.com/web"
)

func Store(r *web.Request) *web.Response {
	// 把导出任务放入队列……

	return web.Text("Your export is being prepared.").WithStatus(http.StatusAccepted)
}
```

要给任意响应附加响应头，请链式调用 `WithHeader`，每个响应头调用一次。你附加的响应头会替换任何同名的现有响应头，包括视图的 `Content-Type` 之类的默认响应头：

```go
func Feed(r *web.Request) *web.Response {
	return web.View("feed", nil).WithHeader("Content-Type", "application/rss+xml")
}

func Report(r *web.Request) *web.Response {
	return web.View("reports.show", nil).
		WithHeader("Cache-Control", "no-store").
		WithHeader("X-Frame-Options", "DENY")
}
```

如果你想给某个响应头再添加一个值而不是替换它，请使用响应的 `Header` 字段，它是一个标准的 `http.Header`，例如 `res.Header.Add("Link", next)`。要为整个路由设置缓存响应头，请使用 [`CacheHeaders` 中间件](/go/docs/middleware#cache-headers)。

由于每种响应都是 `*web.Response`，处理器的不同分支可以返回不同类型的响应。例如，下面这个处理器对 API 客户端返回 JSON，对浏览器返回视图：

```go
func Show(r *web.Request) *web.Response {
	report := map[string]any{"title": "Q3 Sales", "total": 1200}

	if r.ExpectsJSON() {
		return web.JSON(report)
	}

	return web.View("reports.show", report)
}
```

要返回错误状态，请返回带状态码的 `web.Abort`，或带错误的 `web.Fail`。Laravel 会把[错误](/go/docs/errors)渲染为面向浏览器的页面或面向 API 客户端的 JSON，并把你链式附加到错误响应上的任何响应头和 Cookie 一并发送：

```go
return web.Abort(http.StatusServiceUnavailable).WithHeader("Retry-After", "60")
```

<a name="cookies"></a>
### Cookie

有时处理器需要在用户的浏览器中存储一个小值，比如用户偏好的颜色主题。你可以用 `WithCookie` 把 Cookie 附加到任何外发响应上，用 `WithoutCookie` 从浏览器中移除 Cookie。`cookie` 包负责构建 Cookie，`cookie.Forever` 创建的 Cookie 会保留到浏览器允许的最长时间：

```go
package settings

import (
	"go.laravel.com/cookie"
	"go.laravel.com/web"
)

func UpdateTheme(r *web.Request) *web.Response {
	return web.Back().WithCookie(cookie.Forever("theme", "dark"))
}

func ForgetTheme(r *web.Request) *web.Response {
	return web.Back().WithoutCookie("theme")
}
```

要了解更多关于 Cookie 生命周期、属性以及 Laravel 如何加密 Cookie 的内容，请查看 [Cookie 指南](/go/docs/cookies)。

<a name="redirects"></a>
## 重定向

保存表单或完成某个操作后，你通常会引导用户前往另一个页面，而不是直接渲染一个页面。要重定向到某个路径或完整 URL，比如支付提供商的结账页面，请返回 `web.Redirect`。要把用户送回他们来自的页面，请返回 `web.Back`：

```go
func Dashboard(r *web.Request) *web.Response {
	return web.Redirect("/home/dashboard")
}

func Update(r *web.Request) *web.Response {
	// 保存用户的设置……

	return web.Back()
}
```

当提交的表单无效时，你不需要自己重定向回去。当你把验证错误传给 `web.Fail` 时，Laravel 会把用户重定向回表单，并带上错误和他们的输入。要了解更多，请查看验证指南中[验证响应](/go/docs/validation#validation-responses)一节。

<a name="redirecting-to-routes"></a>
### 重定向到路由

要重定向到应用中的某个[命名路由](/go/docs/routing#named-routes)，请返回 `web.RedirectRoute` 并传入路由名称。如果你之后修改了路由的路径，重定向会自动跟随新的路径。在名称之后传入路由参数，以名称和值成对的形式给出。例如，一个创建文章的处理器可以重定向到新文章的页面：

```go
return web.RedirectRoute("posts.show", "post", &post)
```

Laravel 会用文章的 ID 填充 `post` 参数；如果路由指定了 slug 列，比如 `/posts/{post:slug}`，则使用文章的 slug。要了解更多，请查看 URL 生成指南中[模型与你自己的类型](/go/docs/urls#models-and-your-own-types)一节。

要给重定向附加查询参数，比如当前标签页或某个过滤器，请链式调用 `WithQuery` 并传入 `url.Values`。要把用户滚动到目标页面的特定部分，比如文章评论区，请链式调用 `WithFragment`。例如，下面的代码会重定向到 `/posts/42?tab=comments#reply`：

```go
return web.RedirectRoute("posts.show", "post", &post).
	WithQuery(url.Values{"tab": {"comments"}}).
	WithFragment("reply")
```

<a name="redirecting-with-flashed-session-data"></a>
### 带闪存会话数据的重定向

重定向到新页面和[把数据闪存到会话](/go/docs/session#flash-data)经常一起使用，比如显示一条横幅确认表单已保存。要为下一次请求闪存一个值，请链式调用重定向上的 `With`：

```go
func Update(r *web.Request) *web.Response {
	// 更新用户的个人资料……

	return web.Back().With("status", "Profile saved.")
}
```

闪存的值只在下次请求中可用。视图可以用 [`session "status"`](/go/docs/templates#session-data) 读取它。如果你的应用使用 Inertia，请改用 [`inertia.Flash`](/go/docs/inertia#flash-data) 闪存该值，这样下一个页面会在它的闪存数据中收到它。

如果处理器中的某个检查失败，比如优惠券已过期，你可以把用户送回，并在该字段旁显示错误。把字段名和消息传给重定向的 `WithError`，并链式调用 `WithInput`，以便表单能[重新填充](/go/docs/requests#old-input)：

```go
return web.Back().WithError("coupon", "That coupon has expired.").WithInput()
```

继续链式调用 `WithError` 可以为更多字段附加错误；在[表单验证](/go/docs/validation)失败后重定向时，也可以把一个 `*web.InputError` 传给 `WithErrors`。由于闪存数据存储在会话中，重定向上的 `With`、`WithInput`、`WithError` 和 `WithErrors` 只对 `web` 中间件组中的路由有效。

<a name="redirecting-to-the-intended-page"></a>
### 重定向到预期页面

当访客访问需要认证的页面时，[`Authenticate`](/go/docs/authentication#redirecting-guests) 中间件会把该页面的 URL 存入会话，并把访客送到你的登录页。用户登录后，`auth.RedirectIntended` 会把他们送到最初请求的页面。如果会话中没有这样的页面，它会重定向到你传入的路径（或者使用 `auth.RedirectIntendedRoute` 回退到某个命名路由）：

```go
package login

import (
	"go.laravel.com/auth"
	"go.laravel.com/web"
)

func Store(r *web.Request) *web.Response {
	// 让用户登录……

	return auth.RedirectIntendedRoute("dashboard")
}
```

<a name="redirect-status-codes"></a>
### 重定向状态码

默认情况下，重定向返回 `302 Found` 状态码。如果你需要其他状态码，请链式调用重定向上的 `WithStatus`，比如用 `http.StatusSeeOther` 表示 `303`，或用 `http.StatusMovedPermanently` 表示永久迁移的页面：

```go
return web.Redirect("/login").WithStatus(http.StatusSeeOther)

return web.Redirect("/pricing").WithStatus(http.StatusMovedPermanently)
```

如果旧地址不需要自己的处理器，你可以改为注册一个[重定向路由](/go/docs/routing#redirect-routes)。

如果你的应用使用 Inertia，在 `PUT`、`PATCH` 和 `DELETE` 请求之后，Laravel 会[自动把 `302` 重定向转换为 `303`](/go/docs/inertia#redirects)，因此你不需要自己设置状态码。

<a name="files"></a>
## 文件

有些文件不应公开访问，比如只有所有者才能查看的发票和报告。在确认用户有权访问之后，你可以从处理器返回磁盘上的文件。

<a name="file-downloads"></a>
### 文件下载

要提示用户的浏览器下载文件，请返回 `web.Download`，并传入文件路径和浏览器保存时使用的名称。把名称传为 `""` 可以保留文件自身的名称：

```go
func Report(r *web.Request) *web.Response {
	return web.Download("storage/reports/q3.pdf", "Q3 Report.pdf")
}
```

<a name="file-responses"></a>
### 文件响应

要在浏览器中直接显示文件而不是下载它，比如图片或 PDF，请返回 `web.File`。例如，下面这个处理器显示路由所指定 ID 的发票，如 `/invoices/{invoice}`：

```go
package invoices

import (
	"fmt"

	"go.laravel.com/web"
)

func Show(r *web.Request) *web.Response {
	id, err := r.PathInt("invoice")
	if err != nil {
		return web.Fail(err)
	}

	return web.File(fmt.Sprintf("storage/invoices/%d.pdf", id))
}
```

对于 `web.Download` 和 `web.File`，Laravel 都会根据文件扩展名设置 `Content-Type` 响应头，并响应条件请求和范围请求，因此浏览器可以缓存文件并续传中断的下载。如果文件不存在，Laravel 会返回 `404`。相对路径会基于应用的[基础路径](/go/docs/configuration#the-base-path)解析，而不是进程的工作目录。

> [!WARNING]
> 绝不要直接用不可信的用户输入构建文件路径，比如 `r.PathValue` 返回的原始文件名。包含 `..` 或以 `/` 开头的路径可能让用户读取应用能读取的任何文件。请使用 `r.PathInt` 返回的整数 ID、在数据库中查询路径，或者改为从[存储磁盘](/go/docs/filesystem)提供文件。

如果文件存储时没有扩展名，请用 `WithHeader` 自行设置其内容类型：

```go
return web.File(fmt.Sprintf("storage/avatars/%d", id)).WithHeader("Content-Type", "image/png")
```

如果你只是为了这次响应在磁盘上生成了一个临时文件，比如一次性导出，请用 `r.OnFinish` 注册一个删除该文件的函数。Laravel 会在响应发送后调用该函数：

```go
path := "storage/exports/tmp-users.csv"

// 写入导出内容……

r.OnFinish(func() { os.Remove(path) })

return web.Download(path, "users.csv")
```

对于某个[存储磁盘](/go/docs/filesystem)上的文件，比如 S3 存储桶，请使用 `web.DiskFile` 和 `web.DiskDownload`。两者都接收磁盘和文件在磁盘上的路径，`storage.From` 返回应用的默认磁盘：

```go
return web.DiskDownload(storage.From(r), "invoices/2026-11.pdf", "invoice.pdf")
```

> [!NOTE]
> Laravel 无需路由即可提供 `public` 目录中的文件。对于由处理器决定是否提供的私有文件，请使用 `web.File` 和 `web.Download`。

<a name="downloads-of-generated-content"></a>
### 生成内容的下载

有时你想把生成的内容作为下载提供，比如 CSV 导出，而又不想先往磁盘写一个临时文件。返回 `web.Attachment`，传入文件名和任意 `io.Reader`，Laravel 会根据文件名设置内容类型：

```go
package users

import (
	"encoding/csv"
	"strings"

	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Export(r *web.Request) *web.Response {
	users, err := model.Query[models.User]().Get(r)
	if err != nil {
		return web.Fail(err)
	}

	var export strings.Builder

	rows := csv.NewWriter(&export)
	rows.Write([]string{"name", "email"})
	for _, user := range users {
		rows.Write([]string{user.Name, user.Email})
	}
	rows.Flush()

	return web.Attachment("users.csv", strings.NewReader(export.String()))
}
```

`web.Attachment` 会在读取内容的同时发送它，因此你也可以把来自另一个服务的下载内容转发出去，而不必把它整个放进内存。例如，下面这个处理器发送计费服务返回的发票 PDF。下载发送完毕后，Laravel 会关闭计费服务的响应体：

```go
package invoices

import (
	"net/http"

	"go.laravel.com/httpclient"
	"go.laravel.com/web"
)

func Download(r *web.Request) *web.Response {
	invoice, err := httpclient.EnsureSuccessful().
		Stream(r, http.MethodGet, "https://billing.example.com/invoices/7.pdf")
	if err != nil {
		return web.Fail(err)
	}

	return web.Attachment("invoice.pdf", invoice.Body)
}
```

对于大型导出，把整个文件放进内存并不现实。这时请返回 [`web.StreamDownload`](#streamed-responses)，它会随着你的代码写入逐行发送。

<a name="streamed-responses"></a>
## 流式响应

有些响应需要一段时间才能生成，比如 AI 模型逐令牌返回的回复，或部署过程的实时输出。流式响应不必等到整个响应准备就绪，而是你的代码一写入，就把每一部分发送给客户端。

要流式发送响应，请返回 `web.Stream`，并传入一个负责写入响应体的函数。处理器返回后，Laravel 会调用该函数，并立刻把每次写入发送给客户端：

```go
package deploys

import (
	"fmt"
	"io"

	"go.laravel.com/web"
)

func Deploy(r *web.Request) *web.Response {
	return web.Stream(func(w io.Writer) error {
		for _, step := range []string{"Building", "Migrating", "Done"} {
			// 执行该步骤……

			if _, err := fmt.Fprintln(w, step); err != nil {
				return err
			}
		}

		return nil
	})
}
```

客户端断开连接后，写入就会失败，因此返回写入的错误会停止你的函数。如果你的函数返回其他任何错误，Laravel 会[上报](/go/docs/errors#reporting-errors)该错误并突然结束响应，这样客户端就能判断流被中断了。等到函数运行时，Laravel 已经发送了状态码和响应头，因此错误无法再变成错误页面。请在返回流之前，在处理器中检查你能检查的内容，比如用户是否有权查看这次部署。

流式响应默认使用 `text/plain`。要发送其他内容类型，请链式调用响应上的 `WithHeader`：

```go
func Answer(r *web.Request) *web.Response {
	return web.Stream(func(w io.Writer) error {
		_, err := io.WriteString(w, "# Summary\n\nHere is the streamed Markdown reply.")

		return err
	}).WithHeader("Content-Type", "text/markdown")
}
```

如果你希望浏览器把流保存为文件，请改为返回 `web.StreamDownload`。它接收文件名和同样类型的函数，并根据文件名设置内容类型。例如，下面这个处理器把每篇文章作为一行 CSV 流式发送，使用 [`LazyByID`](/go/docs/models#chunking-and-streaming) 每次从数据库读取 1,000 篇文章：

```go
package posts

import (
	"encoding/csv"
	"io"
	"strconv"

	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Export(r *web.Request) *web.Response {
	posts := model.Query[models.Post]().LazyByID(r, 1000)

	return web.StreamDownload("posts.csv", func(w io.Writer) error {
		rows := csv.NewWriter(w)
		for post, err := range posts {
			if err != nil {
				return err
			}
			if err := rows.Write([]string{strconv.FormatInt(post.ID, 10), post.Title}); err != nil {
				return err
			}
		}

		rows.Flush()

		return rows.Error()
	})
}
```

路由的[超时](/go/docs/routing#timeouts)只覆盖处理器，不覆盖流，因此只要流还有内容要发送，它就可以一直运行。

> [!NOTE]
> Laravel 会在处理器返回之后、发送响应体之前保存会话。请在处理器中、返回流之前对[会话](/go/docs/session)做任何修改，而不要在负责写入的函数内部修改。

在前端，你可以使用 `@laravel/stream-react` 或 `@laravel/stream-vue` 中的 `useStream` hook 消费流式响应。请为你的前端安装相应的包：

```shell
npm install @laravel/stream-react
```

`useStream` 会发送 `POST` 请求，因此请在 `routes/web.go` 中用 `route.Post` 注册路由，比如 `route.Post("/deploy", deploys.Deploy)`。该 hook 会从 `web` 组设置的 `XSRF-TOKEN` Cookie 中读取 CSRF 令牌。一旦你调用 `send`，hook 就会自动把每个到达的数据块追加到 `data`：

```tsx
import { useStream } from "@laravel/stream-react";

export default function Deploy() {
    const { data, isFetching, isStreaming, send } = useStream("/deploy");

    return (
        <div>
            <pre>{data}</pre>
            {isFetching && <p>Connecting...</p>}
            <button onClick={() => send({})} disabled={isStreaming}>
                Deploy
            </button>
        </div>
    );
}
```

<a name="streamed-json-responses"></a>
### 流式 JSON 响应

当你需要以 JSON 返回一个大列表时，比如数据库中的每个用户，一次性把整个列表加载到内存可能既慢又昂贵。这时请返回 `web.StreamJSON`，它会在每个条目到达时对其进行编码并发送。

给 `web.StreamJSON` 传入一个迭代器，比如模型查询的 [`LazyByID`](/go/docs/models#chunking-and-streaming)，它会分批从数据库读取行。Laravel 会把条目作为 JSON 数组发送：

```go
package users

import (
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Index(r *web.Request) *web.Response {
	return web.StreamJSON(model.Query[models.User]().LazyByID(r, 500)) // [{"id":1,...},...]
}
```

如果你更希望把数组包在一个带顶层键的 JSON 对象中，请构建带 `Key` 的 `web.JSONStream`，并调用它的 `Response` 方法：

```go
return web.JSONStream[models.User]{
	Items: model.Query[models.User]().LazyByID(r, 500),
	Key:   "users",
}.Response() // {"users":[{"id":1,...},...]}
```

如果查询中途失败，Laravel 会[上报](/go/docs/errors#reporting-errors)该错误并突然结束响应，这样客户端看到的是不完整的 JSON，而不是一个看起来已经完成的列表。

在前端，`@laravel/stream-react` 或 `@laravel/stream-vue` 中的 `useJsonStream` hook 会读取流式响应，并在流结束后解析 JSON：

```tsx
import { useJsonStream } from "@laravel/stream-react";

type User = {
    id: number;
    name: string;
    email: string;
};

export default function Users() {
    const { data, send } = useJsonStream<{ users: User[] }>("/users");

    return (
        <div>
            <ul>
                {data?.users.map((user) => (
                    <li key={user.id}>{user.name}</li>
                ))}
            </ul>
            <button onClick={() => send({})}>Load Users</button>
        </div>
    );
}
```

<a name="event-streams"></a>
### 事件流

当你希望在服务器上发生事情时向页面推送更新，比如让仪表盘在作者发布文章时显示文章数量，请在一条长连接上发送服务器发送事件（`text/event-stream`）。返回 `web.StreamEvents`，传入一个为每个 `web.Event` 调用 `send` 并返回任何错误的函数。没有 `Name` 的事件会作为 `update` 事件发送。例如，下面这个处理器每五秒发送一次文章数量：

```go
package posts

import (
	"time"

	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Count(r *web.Request) *web.Response {
	return web.StreamEvents(func(send func(web.Event) error) error {
		ticker := time.NewTicker(5 * time.Second)
		defer ticker.Stop()

		for {
			count, err := model.Query[models.Post]().Count(r)
			if err != nil {
				return err
			}
			if err := send(web.Event{Data: count}); err != nil {
				return err
			}

			select {
			case <-r.Done():
				return nil
			case <-ticker.C:
			}
		}
	})
}
```

客户端断开连接后 `send` 会失败，因此返回它的错误可以干净地停止函数。如果你的函数返回其他任何错误，Laravel 会[上报](/go/docs/errors#reporting-errors)它，并在不发送最后的 `</stream>` 事件的情况下结束流。请让函数在请求结束时停止，就像示例中用 `r.Done()` 所做的那样，否则用户离开页面后它仍会继续运行。如果你已经有一个不会出错的 `iter.Seq[web.Event]`，可以改传给 `web.Events`。

当事件的数据是字符串或 `[]byte` 时，Laravel 会原样发送 `Data`，否则作为 JSON 发送。如果你想给事件一个自定义名称，让浏览器可以单独监听它，请设置它的 `Name`。要发送 HTML，比如每篇文章发布时对应的表格行，请传入带有视图名称及其数据的 `web.Partial`，Laravel 会为该事件渲染视图：

```go
if err := send(web.Event{
	Name: "post-published",
	Data: web.Partial{View: "posts.row", Data: post},
}); err != nil {
	return err
}
```

在前端，`@laravel/stream-react` 或 `@laravel/stream-vue` 中的 `useEventStream` hook 会监听 `update` 事件，并在每个事件到达时更新 `message`：

```tsx
import { useEventStream } from "@laravel/stream-react";

export default function PostCount() {
    const { message } = useEventStream("/posts/count");

    return <div>{message}</div>;
}
```

当迭代器中没有更多事件时，Laravel 会发送一个包含 `</stream>` 的最终 `update` 事件，让 `@laravel/stream` 的 hook 知道流已结束。如果你用浏览器的 `EventSource` API 手动消费流，请在收到 `</stream>` 时关闭连接，以免浏览器自动重连：

```js
const source = new EventSource("/posts/count");

source.addEventListener("update", (event) => {
    if (event.data === "</stream>") {
        source.close();

        return;
    }

    console.log(event.data);
});
```

如果你想发送不同的最终事件，或者完全不发送，请构建 `web.EventStream` 并调用它的 `Response` 方法：

```go
return web.EventStream{
	Events: events,
	End:    &web.Event{Name: "done", Data: "complete"},
}.Response()

return web.EventStream{
	Events:          events,
	WithoutEndEvent: true,
}.Response()
```

在没有事件到达期间，Laravel 每 15 秒发送一条注释，以免代理关闭连接。

<a name="responses-of-your-own"></a>
## 自定义响应

如果应用中有多个处理器返回同一种响应，你可以为它定义一个自己的函数，返回 `*web.Response`。例如，一个会把后台工作放入队列的 API 可能定义一个 `Accepted` 函数，把载荷编码为 JSON 并附带 `202 Accepted` 状态：

```go
package responses

import (
	"net/http"

	"go.laravel.com/web"
)

// Accepted 响应一个工作已入队的请求。
func Accepted(value any) *web.Response {
	return web.JSON(value).WithStatus(http.StatusAccepted)
}
```

现在处理器可以返回 `responses.Accepted(job)`，而且因为它返回 `*web.Response`，处理器可以像对待其他响应一样，在它上面链式调用 `WithHeader`、`WithCookie` 和 `WithoutCookie`。

<a name="testing"></a>
## 测试

要测试路由返回的响应，请用[测试客户端](/go/docs/testing)发送请求，并在每个响应上链式调用断言。例如，下面这些测试检查 `/feed` 返回 RSS 内容类型，以及保存个人资料后会带着状态消息重定向回去。`From` 设置请求来自哪个页面，`AssertRedirectBack` 检查响应是否重定向到了该页面：

```go
package feature_test

import (
	"net/url"
	"testing"

	"app/tests"
)

func TestTheFeedIsRSS(t *testing.T) {
	tests.New(t).Get("/feed").
		AssertOK().
		AssertHeader("Content-Type", "application/rss+xml")
}

func TestSavingTheProfileRedirectsBack(t *testing.T) {
	tests.New(t).From("/profile").Post("/profile", url.Values{"name": {"Taylor"}}).
		AssertRedirectBack().
		AssertSessionHas("status", "Profile saved.")
}
```

测试客户端会在返回之前把流式响应读取到结尾，因此 `AssertSee` 会检查整个流的内容。要了解更多关于断言状态码、响应头、Cookie、重定向和 JSON 响应的内容，请查看测试指南中[可用断言](/go/docs/testing#available-assertions)一节。如果你想检查重定向指向的页面，请查看[跟随重定向](/go/docs/testing#following-redirects)。
