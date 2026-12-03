# HTTP 客户端

- [简介](#introduction)
- [发起请求](#making-requests)
    - [响应](#responses)
    - [请求数据](#request-data)
    - [附加文件](#attaching-files)
    - [请求头](#headers)
    - [认证](#authentication)
    - [基础 URL 与可复用客户端](#base-urls-and-reusable-clients)
    - [URL 参数](#url-parameters)
    - [超时](#timeouts)
    - [重试](#retries)
    - [错误处理](#error-handling)
- [并发请求](#concurrent-requests)
- [流式响应](#streaming-responses)
    - [服务器发送事件](#server-sent-events)
- [配置客户端](#configuring-the-client)
    - [传输选项](#transport-options)
    - [专用客户端](#dedicated-clients)
- [日志](#logging)
- [测试](#testing)
    - [伪造响应](#faking-responses)
    - [响应序列](#response-sequences)
    - [伪造回调](#fake-callbacks)
    - [伪造流式响应](#faking-streamed-responses)
    - [检查请求](#inspecting-requests)
    - [游离请求](#stray-requests)

<a name="introduction"></a>
## 简介

大多数应用都会调用其他服务的 API。例如，你可能需要获取用户的 GitHub 个人资料、通过支付服务商扣款，或向客户的 webhook 发送请求。Laravel 的 HTTP 客户端为每个请求设置了超时，在你要求时重试请求，并把失败转换为可以用 `web.Fail` 返回的错误。在测试中，你可以伪造所有响应，因此测试套件永远不会访问网络。

该客户端位于 `httpclient` 包中，构建在 `net/http` 之上。

<a name="making-requests"></a>
## 发起请求

要发起请求，请调用 `Get`、`Post`、`Put`、`Patch`、`Delete` 或 `Head`，传入上下文和 URL。例如，这个处理器获取一个 GitHub 个人资料：

```go
package profiles

import (
	"go.laravel.com/httpclient"
	"go.laravel.com/web"
)

func Show(r *web.Request) *web.Response {
	res, err := httpclient.Get(r, "https://api.github.com/users/taylorotwell")
	if err != nil {
		return web.Fail(err)
	}

	return web.Text(res.Text())
}
```

发送请求会读取整个响应体。无论状态码是什么，你都会拿回响应，因此 `404` 或 `500` 并不算错误。只有当请求无法发送或始终没有收到响应时，错误才非 nil。要把失败的状态视为错误，请参阅[错误处理](#error-handling)一节。对于其他 HTTP 方法，请使用 `Send(ctx, method, url)`。

你可以从处理器、控制台命令、队列任务和监听器中发送请求。上下文携带了应用的客户端，因此你的[设置](#configuring-the-client)和测试的[伪造](#testing)会作用于每个请求。处理器传入 `r`，而任务、监听器或命令传入它们收到的 `ctx`。当你在自己的 goroutine 中运行工作时，请使用 [`task.Run`](/go/docs/tasks#running-work-concurrently)，并用它提供的 `ctx` 发送每个请求。

<a name="responses"></a>
### 响应

`*httpclient.Response` 的字段包含响应的 `Status`、`Header`、`Body` 和最终的 `URL`。它还提供了以下用于检查响应的方法：

| 方法 | 返回值 |
| --- | --- |
| `Successful()` | 状态码是否为 2xx |
| `Redirect()` | 状态码是否为 3xx |
| `Failed()` | 状态码是否为 4xx 或 5xx |
| `ClientError()`、`ServerError()` | 状态码是否为 4xx 或 5xx |
| `Text()` | 响应体作为字符串 |
| `JSON[T]()` | 解码后的值，若响应体不是符合 `T` 的 JSON 则返回错误 |
| `EnsureSuccessful()` | 状态码不是 2xx 时返回 `*StatusError` |

要读取 JSON 响应体，请把它解码到自己定义的结构体中。为结构体的字段加上 `json` 标签，因为 Laravel 使用 `encoding/json/v2` 解码 JSON，它要求名称完全匹配。当你只需要一两个字段时，也可以改为解码到 `map[string]any`：

```go
type GitHubUser struct {
	Login string `json:"login"`
	Name  string `json:"name"`
}

user, err := res.JSON[GitHubUser]()
if err != nil {
	return web.Fail(err)
}

raw, err := res.JSON[map[string]any]()
if err != nil {
	return web.Fail(err)
}

name := raw["name"]
```

当你期望 2xx 的 JSON 响应，且不需要自己检查响应头或状态码时，请调用 `GetJSON`、`PostJSON`、`PutJSON`、`PatchJSON` 或 `DeleteJSON`。每个方法在非 2xx 状态时都会以 `*StatusError` 失败，并把响应体解码到目标类型：

```go
user, err := httpclient.Token(token).
	GetJSON[GitHubUser](r, "https://api.github.com/user")
```

<a name="request-data"></a>
### 请求数据

大多数 API 接收 JSON。要发送 JSON 请求体，请使用 `JSON`，它接受任何 `encoding/json/v2` 能编码的值：

```go
res, err := httpclient.JSON(map[string]string{"name": "Steve", "role": "Network Administrator"}).
	Post(r, "https://example.com/users")
```

要添加查询参数，请为单个参数链式调用 `QueryParam`，或把 `url.Values` 传给 `Query`。每次调用都会把参数追加到 URL 中已有的参数之后：

```go
res, err := httpclient.QueryParam("name", "Taylor").
	QueryParam("page", "2").
	Get(r, "https://example.com/users")
```

要发送表单而不是 JSON，请使用 `Form`。要发送任意内容类型的原始请求体，请使用 `Body`。要发送磁盘上的文件而不把整个文件读入内存，请使用 `BodyFile`，它会相对于应用的基础路径解析相对路径：

```go
res, err := httpclient.Form(url.Values{"name": {"Sara"}, "role": {"Privacy Consultant"}}).
	Post(r, "https://example.com/users")

res, err = httpclient.Body([]byte("Remember the milk."), "text/plain").
	Put(r, "https://example.com/notes/1")

res, err = httpclient.BodyFile("storage/app/backup.zip", "application/zip").
	Put(r, "https://example.com/backups/latest")
```

<a name="attaching-files"></a>
### 附加文件

有些 API 接收文件，例如要存储的报表或要处理的图片。要以 multipart 表单上传文件，请把表单字段名和一个 `httpclient.Attachment` 传给 `Attach`。客户端会连同文件一起发送所有 `Form` 字段：

```go
res, err := httpclient.Attach("report", httpclient.AttachFile("storage/app/reports/q3.pdf")).
	Form(url.Values{"quarter": {"Q3"}}).
	Post(r, "https://example.com/reports")
```

`httpclient.AttachFile` 从磁盘流式读取文件，并相对于应用的基础路径解析相对路径。`httpclient.AttachData(data, "avatar.png")` 以你给定的文件名发送已经在内存中的字节。客户端根据文件名推测每个文件的内容类型。要发送不同的文件名或内容类型，请使用 `As` 和 `WithMime`：

```go
httpclient.AttachFile("storage/app/exports/1234.tmp").As("export.csv").WithMime("text/csv")
```

要转发用户上传的文件，请附加该上传文件的 `Attachment()`。该附件保留用户提供的文件名，以及文件字节所显示的内容类型。例如，这个处理器把上传的照片转发给一个存储服务：

```go
type PhotoForm struct {
	Photo *web.Upload `json:"photo"`
}

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[PhotoForm]()
	if err != nil {
		return web.Fail(err)
	}

	_, err := httpclient.EnsureSuccessful().
		Attach("photo", form.Photo.Attachment()).
		Post(r, "https://storage.example.com/photos")
	if err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

请在处理器内部转发上传的文件，而不要在队列任务或 `r.Background` 中进行，因为 Laravel 在响应发送后会[删除上传文件](/go/docs/requests#keeping-uploaded-files)。

<a name="headers"></a>
### 请求头

许多 API 要求使用自己的请求头，例如租户标识或幂等键。要添加请求头，请使用 `Header`。要一次添加多个，请使用 `Headers`。每个请求头都会替换之前同名的请求头：

```go
res, err := httpclient.Headers(map[string]string{"X-Tenant": "acme", "X-Locale": "en"}).
	Header("Idempotency-Key", "user-1234").
	JSON(map[string]string{"name": "Taylor"}).
	Post(r, "https://example.com/users")
```

要声明你期望返回的内容类型，请使用 `Accept`，JSON 则使用 `AcceptJSON`：

```go
res, err := httpclient.AcceptJSON().Get(r, "https://example.com/users")

res, err = httpclient.Accept("text/csv").Get(r, "https://example.com/reports/monthly")
```

<a name="authentication"></a>
### 认证

大多数 API 要求每个请求都带上密钥或令牌。要在 `Authorization` 请求头中发送 bearer 令牌（`Authorization: Bearer <token>`），请使用 `Token`：

```go
res, err := httpclient.Token("your-token").Get(r, "https://api.github.com/user")
```

如果 API 改用 HTTP 基本认证，请把用户名和密码传给 `BasicAuth`：

```go
res, err := httpclient.BasicAuth("taylor@laravel.com", "secret").Get(r, "https://example.com/user")
```

对于要求在自有请求头中携带密钥的 API，请用 `Header` 发送该请求头：

```go
res, err := httpclient.Header("X-Api-Key", "your-api-key").Get(r, "https://api.example.com/events")
```

在生产应用中，请把密钥和令牌排除在源代码之外。在 `services.New` 中从[你自己的设置](/go/docs/configuration#your-own-settings)里读取每一个密钥，并把它存放在应用的服务容器中：

```go
// services/services.go
type Services struct {
	GitHubToken string
}

func New(env *config.Env, app *laravel.App) Services {
	return Services{GitHubToken: env.String("GITHUB_TOKEN", "")}
}
```

处理器随后用 [`services.From(r)`](/go/docs/handlers#handlers-with-dependencies) 读取令牌：

```go
package profiles

import (
	"go.laravel.com/httpclient"
	"go.laravel.com/web"

	"app/services"
)

func Show(r *web.Request) *web.Response {
	res, err := httpclient.Token(services.From(r).GitHubToken).Get(r, "https://api.github.com/user")
	if err != nil {
		return web.Fail(err)
	}

	return web.Text(res.Text())
}
```

<a name="base-urls-and-reusable-clients"></a>
### 基础 URL 与可复用客户端

当你从多个地方调用同一个 API 时，请只配置一次客户端。每个选项都返回一个新客户端，并保持你调用它的那个客户端不变，因此配置好的客户端是一个模板，发往该 API 的每个请求都从它开始。客户端可以在 goroutine 之间安全共享，因此你可以在[服务容器](/go/docs/services)中用基础 URL、令牌和错误处理构建一次：

```go
// services/services.go
type Services struct {
	GitHub *httpclient.Client
}

func New(env *config.Env, app *laravel.App) Services {
	return Services{
		GitHub: httpclient.BaseURL("https://api.github.com").
			Token(env.String("GITHUB_TOKEN", "")).
			AcceptJSON().
			EnsureSuccessful(),
	}
}
```

请从 `httpclient` 包的函数（如这里的 `BaseURL`）开始构建模板，而不是从 `httpclient.New` 开始。这样模板的请求会经由你发送它们时所用上下文中的应用客户端，因此你的[测试](#testing)仍然可以伪造它们。

在处理器中，用相对 URL 从模板发送请求，客户端会相对于基础 URL 解析它们：

```go
func Dashboard(r *web.Request) *web.Response {
	github := services.From(r).GitHub

	user, err := github.Get(r, "/user")
	if err != nil {
		return web.Fail(err)
	}

	repos, err := github.Query(url.Values{"per_page": {"100"}}).Get(r, "/user/repos")
	if err != nil {
		return web.Fail(err)
	}

	// ...
}
```

<a name="url-parameters"></a>
### URL 参数

不要用 `fmt.Sprintf` 从用户输入构建 URL，因为像 `../admin` 这样的值会改变你请求的路径。请改为在 URL 中写入 `{name}` 占位符，并依次把每个占位符的名称和值传给 `URLParameters`。客户端会把每个值编码为单个路径段：

```go
res, err := httpclient.URLParameters("owner", "laravel", "repo", "framework").
	Get(r, "https://api.github.com/repos/{owner}/{repo}")
```

要插入一个不进行编码的值，例如整个基础 URL，请写 `{+name}`。例如，`{+api}/users` 配合 `"api", "https://api.example.com/v2"` 会请求 `https://api.example.com/v2/users`。

<a name="timeouts"></a>
### 超时

缓慢的服务不应该让用户无限等待。默认情况下，请求最多等待 30 秒获取完整响应，连接最多等待 10 秒。要为单个请求更改限制，请使用 `Timeout`：

```go
res, err := httpclient.Timeout(3*time.Second).Get(r, "https://example.com")
```

超时的请求会返回 `*httpclient.ConnectionError`，其 `Timeout()` 方法返回 `true`。要更改请求等待连接的时间，请使用 `ConnectTimeout`。请求在其上下文结束时也会停止，例如访客离开页面时。要更改所有请求的默认值，请[配置客户端](#configuring-the-client)。

<a name="retries"></a>
### 重试

服务有时会短暂失败，例如在部署期间或高负载下，而同一个请求在一秒后就会成功。要在无法连接或收到 2xx 以外的状态时重试请求，请使用 `Retry`。把尝试次数和每次尝试之间的等待时间传给 `Retry`。如果传入多个等待时间，客户端会依次使用它们，然后重复最后一个：

```go
res, err := httpclient.JSON(map[string]string{"event": "order.shipped"}).
	Retry(3, 100*time.Millisecond).
	Post(r, "https://example.com/webhooks")

res, err = httpclient.Retry(
	5,
	100*time.Millisecond,
	200*time.Millisecond,
	400*time.Millisecond,
	800*time.Millisecond,
).Get(r, "https://example.com")
```

当每次尝试都失败时，请求会返回最后一次尝试的错误。

被限流或过载的服务通常会告知何时可以回来。当 `429` 或 `503` 响应带有 `Retry-After` 请求头（以秒数或日期表示）时，只要等待时间在请求的[超时](#timeouts)或 `TotalTimeout` 之内，客户端就会至少等待那么久再进行下一次尝试。否则，客户端会停止重试并返回响应的错误，以便你处理它或稍后重试。

每次尝试都有自己的[超时](#timeouts)，因此多次重试可能让页面等待的时间远超你的预期。要同时限制尝试次数和它们之间的等待时间，请使用 `TotalTimeout`：

```go
res, err := httpclient.Timeout(2*time.Second).
	Retry(5, 200*time.Millisecond, 400*time.Millisecond, 800*time.Millisecond).
	TotalTimeout(5*time.Second).
	Get(r, "https://api.github.com/users/taylorotwell")
```

在 `TotalTimeout` 为 5 秒的情况下，当还剩 3 秒时，客户端会遵守 3 秒的 `Retry-After`，即使每次尝试最多只花 2 秒。`Retry-After` 为 24 小时时，则会立即返回错误。

要只重试部分失败，请使用 `RetryWhen`。它的函数接收失败尝试的错误和尝试的序号（从 1 开始计数）。例如，这个请求只在无法连接时重试：

```go
res, err := httpclient.Retry(3, 100*time.Millisecond).
	RetryWhen(func(err error, attempt int) bool {
		_, unreachable := errors.AsType[*httpclient.ConnectionError](err)

		return unreachable
	}).
	Get(r, "https://example.com")
```

> [!WARNING]
> 重试会再次发送同一个请求。请只重试可以安全重复的请求，例如读取操作，或带幂等键的支付。

<a name="error-handling"></a>
### 错误处理

4xx 或 5xx 响应本身并不是错误。不过通常来说，没有成功的响应，你的代码就无法继续。要把失败的状态视为错误，请在客户端上调用 `EnsureSuccessful`。这样发送请求时，任何 2xx 以外的状态都会返回 `*httpclient.StatusError`：

```go
res, err := httpclient.EnsureSuccessful().Get(r, "https://api.github.com/users/taylorotwell")
```

你也可以对已经检查过的响应调用 `res.EnsureSuccessful()`。客户端会返回以下错误：

| 错误 | 何时出现 |
| --- | --- |
| `*httpclient.ConnectionError` | 没有收到响应，因为无法访问主机、TLS 失败或请求超时 |
| `*httpclient.StatusError` | 使用 `EnsureSuccessful` 或 `Retry` 时状态在 2xx 之外。其 `Response` 字段保存着响应 |
| `*httpclient.DecodeError` | `JSON` 无法把响应体解码为你给定的值 |
| 其他任意错误 | 请求无法发送，例如 URL 或请求头无效 |

要处理特定的失败，例如超时或用户不存在，请用 `errors.As` 匹配错误：

```go
res, err := httpclient.EnsureSuccessful().Get(r, "https://api.github.com/users/taylorotwell")

var failed *httpclient.ConnectionError
var status *httpclient.StatusError
switch {
case errors.As(err, &failed) && failed.Timeout():
	// ...
case errors.As(err, &status) && status.Response.Status == http.StatusNotFound:
	// ...
case err != nil:
	return web.Fail(err)
}
```

当处理器返回 `web.Fail(err)` 时，Laravel 会[报告](/go/docs/errors)该错误并响应 `500`。报告会列出 URL 并显示响应体的开头部分：

```text
httpclient: the request to https://api.example.com/users returned 404 Not Found: {"message":"Not found"}
```

<a name="concurrent-requests"></a>
## 并发请求

有时你需要多个互不依赖的响应，例如一个仓库及其最新发布版本。依次发送请求会让用户逐个等待。相反，请把每个请求的函数传给 [`task.Run`](/go/docs/tasks#running-work-concurrently)，它会同时运行这些函数，并在它们全部返回后返回。每个函数用它收到的 `ctx` 发送请求：

```go
package releases

import (
	"context"

	"go.laravel.com/httpclient"
	"go.laravel.com/task"
	"go.laravel.com/web"
)

func Show(r *web.Request) *web.Response {
	var repo, release *httpclient.Response
	err := task.Run(r,
		func(ctx context.Context) (err error) {
			repo, err = httpclient.EnsureSuccessful().
				Get(ctx, "https://api.github.com/repos/laravel/framework")
			return err
		},
		func(ctx context.Context) (err error) {
			release, err = httpclient.EnsureSuccessful().
				Get(ctx, "https://api.github.com/repos/laravel/framework/releases/latest")
			return err
		},
	)
	if err != nil {
		return web.Fail(err)
	}

	// ...
}
```

当某个请求失败时，`task.Run` 会结束另一个函数的上下文，因此仍在等待的请求会提前停止，而 `task.Run` 会返回失败请求的错误。

当你发送大量请求时，可能希望限制同时运行的数量，以免淹没 API。[`task.Map`](/go/docs/tasks#limiting-how-many-run-at-once) 为每个条目调用一次函数，同时运行的数量最多为你指定的值，并按条目顺序返回结果：

```go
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
```

<a name="streaming-responses"></a>
## 流式响应

发送请求会把整个响应体读入内存。对于大文件下载，或分块返回的 API（例如流式输出回复的 AI 模型），请改用 `Stream`。`Stream` 接收 HTTP 方法和 URL，并在响应头到达时立即返回标准的 `*http.Response`，因此你可以在响应体到达时读取它。完成后请关闭响应体。

例如，这个处理器把一个大型导出文件写入你的 [`local` 磁盘](/go/docs/filesystem#streaming-large-files)，而无需把整个导出文件保存在内存中：

```go
res, err := httpclient.EnsureSuccessful().
	Stream(r, http.MethodGet, "https://example.com/exports/orders.csv")
if err != nil {
	return web.Fail(err)
}
defer res.Body.Close()

if err := storage.Use("local").WriteStream(r, "exports/orders.csv", res.Body); err != nil {
	return web.Fail(err)
}
```

进行流式读取时，[超时](#timeouts)限制的是每次等待更多响应体的时间，而不是整个响应体的时间，因此持续发送数据的长时间流永远不会超时。如果流停止发送数据，下一次读取会以 `*httpclient.ConnectionError` 失败。

<a name="server-sent-events"></a>
### 服务器发送事件

许多 AI 和实时 API 以[服务器发送事件](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events)的形式流式输出回复，这样聊天页面可以在模型每写出一个词时显示它。`httpclient.Events` 从响应体中读取事件，并在每个事件完整后交给你。每个事件包含其 `Data`，其 `JSON` 方法会解码数据。

例如，这个处理器向 OpenAI 请求一首俳句，并把回复的每一部分作为自己的[事件流](/go/docs/responses#event-streams)转发给浏览器。处理器在事件发送之前就返回了，因此它传给 `web.StreamEvents` 的函数会在回复完成后关闭 OpenAI 的响应体：

```go
package chat

import (
	"net/http"

	"go.laravel.com/httpclient"
	"go.laravel.com/web"

	"app/services"
)

type completionChunk struct {
	Choices []struct {
		Delta struct {
			Content string `json:"content"`
		} `json:"delta"`
	} `json:"choices"`
}

func Show(r *web.Request) *web.Response {
	res, err := httpclient.Token(services.From(r).OpenAIKey).
		JSON(map[string]any{
			"model":    "gpt-6.2-sol",
			"stream":   true,
			"messages": []map[string]string{{"role": "user", "content": "Write a haiku about Go."}},
		}).
		EnsureSuccessful().
		Stream(r, http.MethodPost, "https://api.openai.com/v1/chat/completions")
	if err != nil {
		return web.Fail(err)
	}

	return web.StreamEvents(func(send func(web.Event) error) error {
		defer res.Body.Close()

		for event, err := range httpclient.Events(res.Body) {
			if err != nil {
				return err
			}
			if event.Data == "[DONE]" {
				return nil
			}

			chunk, err := event.JSON[completionChunk]()
			if err != nil || len(chunk.Choices) == 0 {
				continue
			}

			if err := send(web.Event{Data: chunk.Choices[0].Delta.Content}); err != nil {
				return err
			}
		}

		return nil
	})
}
```

<a name="configuring-the-client"></a>
## 配置客户端

应用发送的每个请求，无论来自 `httpclient.Get` 还是你服务容器中的模板，都会经过应用的客户端。共享同一个客户端可以让应用中的请求复用连接、默认超时和钩子。客户端从以下默认值开始，这些默认值对大多数应用来说已经足够：

| 设置 | 默认值 |
| --- | --- |
| 超时 | 30 秒 |
| 连接超时 | 10 秒 |
| 重定向 | 最多 10 次 |
| `User-Agent` | `Laravel-Go/` 加上框架版本 |

要为所有请求更改这些设置，请在 `bootstrap/app.go` 的 `laravel.Options` 中设置 `HTTP`。你的函数接收 Laravel 的客户端，并返回应用使用的客户端：

```go
HTTP: func(client *httpclient.Client) *httpclient.Client {
	return client.
		Timeout(10 * time.Second).
		ConnectTimeout(5 * time.Second).
		UserAgent("Acme/1.0").
		BeforeSending(func(req *http.Request) error {
			req.Header.Set("X-Tenant", "acme")

			return nil
		}).
		AfterResponse(func(res *httpclient.Response) {
			slog.Debug("API response", "status", res.Status)
		})
},
```

请从你收到的客户端构建要返回的客户端，而不是从 `httpclient.New` 构建，这样你的测试仍然可以伪造其请求。

钩子让你检查或更改流经客户端的每个请求和响应。`BeforeSending` 钩子按你添加的顺序运行，在每次尝试发送之前执行，返回错误的钩子会使请求失败。`AfterResponse` 钩子会看到每个返回的响应，包括每次重试尝试的响应以及测试中的伪造响应。如果某个钩子要对请求体签名，请用 `req.GetBody` 读取请求体，这样请求仍然保留可发送的请求体。

如果某个 `BeforeSending` 钩子只应作用于一个 API，例如添加凭证的钩子，请在更改请求之前检查请求的 URL：

```go
client.BeforeSending(func(req *http.Request) error {
	if req.URL.Host == "api.example.com" {
		req.Header.Set("Authorization", "Bearer secret")
	}

	return nil
})
```

<a name="transport-options"></a>
### 传输选项

当 API 需要连接选项时，例如代理、私有证书颁发机构或客户端证书，请把带有这些选项的 `*http.Transport` 传给 `Transport`。`Transport` 也接受任何包装了另一个 `http.RoundTripper` 的实现，例如记录指标的实现。要更改客户端跟随重定向的方式，请把策略传给 `CheckRedirect`，其工作方式与 `http.Client` 的 `CheckRedirect` 字段相同。要完全不跟随重定向，请返回 `http.ErrUseLastResponse`：

```go
transport := http.DefaultTransport.(*http.Transport).Clone()
transport.TLSClientConfig = &tls.Config{RootCAs: pool}

api := httpclient.Transport(transport).CheckRedirect(func(*http.Request, []*http.Request) error {
	return http.ErrUseLastResponse
})
```

拥有自己传输实现的客户端会保留自己的连接，与应用中的其他请求相互独立。

<a name="dedicated-clients"></a>
### 专用客户端

有时某个集成需要自己的 `User-Agent`、更长的超时、私有证书或你不希望应用于所有请求的重定向策略。在这些情况下，请从 `httpclient` 包的函数构建一个专用客户端，并从它发送该集成的请求。

由于拥有自己传输实现的客户端会保留自己的连接，请不要在每个处理器中构建它。请改为在[服务容器](/go/docs/services)中构建一次，并在需要的地方读取它：

```go
// services/services.go
type Services struct {
	Reports *httpclient.Client
}

func New(env *config.Env, app *laravel.App) Services {
	return Services{
		Reports: httpclient.BaseURL("https://reports.example.com").
			Timeout(60 * time.Second).
			UserAgent("Acme Reports/1.0").
			EnsureSuccessful(),
	}
}
```

```go
func Monthly(r *web.Request) *web.Response {
	res, err := services.From(r).Reports.Get(r, "/monthly")
	if err != nil {
		return web.Fail(err)
	}

	return web.Text(res.Text())
}
```

即使请求经过专用客户端，你的[测试](#testing)仍然可以伪造它们。

<a name="logging"></a>
## 日志

每个请求都会记录一行 `debug` 日志，显示其方法、URL、状态和 `duration_ms`，或它失败时的错误。要查看这些日志，请设置 `LOG_LEVEL=debug`。日志和错误消息中的 URL 会省略凭证和查询字符串，因为 API 密钥经常出现在那里。

当你[导出链路追踪](/go/docs/tracing#traces-across-services)时，每个请求及其重试构成一个 span。每次尝试都会发送 W3C 的 `traceparent` 请求头，因此你调用的服务可以加入追踪。

<a name="testing"></a>
## 测试

<a name="faking-responses"></a>
### 伪造响应

你的测试不应等待另一个服务，也不应真实扣款。`httpclienttest.New` 会在测试的应用中安装一个伪造实现。伪造实现会在不访问网络的情况下响应应用的请求，并记录每个请求以供断言使用。默认情况下，每个请求都会得到空的 `200`：

```go
package feature_test

import (
	"testing"

	"go.laravel.com/httpclienttest"

	"app/tests"
)

func TestShowsAGitHubProfile(t *testing.T) {
	client := tests.New(t)
	github := httpclienttest.New(client)

	client.Get("/profile").AssertOK()

	github.AssertSentCount(1)
}
```

每个测试的应用都有自己的伪造实现，因此并行运行的测试绝不会共享同一个。一个应用只能接受一个伪造实现，对同一个测试客户端第二次调用 `httpclienttest.New` 会使测试失败，因此请为测试调用的每个 API 给这唯一的伪造实现提供一个模式。伪造实现也会响应测试通过 `client.Context()` 自行发送的请求，例如直接调用任务的 `Handle` 时。

要伪造特定的 URL，请把 URL 模式传给 `Respond`。模式可以匹配 URL 中的任意位置，`*` 匹配任意内容。每个请求会得到第一个匹配它的模式的响应。`httpclienttest.Status`、`Text` 和 `JSON` 用于构造响应，`WithStatus`、`WithHeader` 和 `WithBody` 用于修改响应：

```go
github := httpclienttest.New(client).
	Respond("api.github.com/users/*", httpclienttest.JSON(map[string]string{
		"login": "taylorotwell",
		"name":  "Taylor Otwell",
	})).
	Respond("api.stripe.com/*", httpclienttest.JSON(map[string]string{
		"error": "card_declined",
	}).WithStatus(402)).
	Respond("example.com/health", httpclienttest.Status(503)).
	Respond("*", httpclienttest.Text("Hello World"))
```

要测试主机无法访问时会发生什么，请使用 `httpclienttest.FailedConnection()`。匹配其模式的请求会以 `*httpclient.ConnectionError` 失败：

```go
github := httpclienttest.New(client).Respond("api.github.com/*", httpclienttest.FailedConnection())
```

伪造的请求与真实请求一样经过客户端的钩子和重试，但它们不会在重试之间等待。

> [!NOTE]
> 伪造实现只响应使用 Laravel HTTP 客户端发送的请求。它不会伪造自行发起请求的库，例如拥有自己的 `http.Client` 的 SDK。要了解如何让这类库指向测试启动的服务器，请查看测试指南中关于[替换依赖](/go/docs/testing#replacing-dependencies)的小节。

<a name="response-sequences"></a>
### 响应序列

要测试会重试的代码，你可能希望某个 URL 失败几次然后成功。`httpclienttest.NewSequence` 会依次为每个请求提供下一个响应：

```go
github := httpclienttest.New(client).Respond("api.github.com/*", httpclienttest.NewSequence(
	httpclienttest.FailedConnection(),
	httpclienttest.Status(503),
	httpclienttest.JSON(map[string]string{"login": "taylorotwell"}),
))
```

序列用完后，其请求会以 `httpclient.ErrNotFaked` 失败。要继续响应，请把之后每个请求的响应传给 `WhenEmpty`。`WhenEmpty` 接受任何响应，例如一个响应、`FailedConnection()` 或 [`AnswerFunc`](#fake-callbacks)：

```go
httpclienttest.NewSequence(httpclienttest.Text("Hello World")).
	WhenEmpty(httpclienttest.JSON(map[string]string{"error": "not_found"}).WithStatus(404))
```

<a name="fake-callbacks"></a>
### 伪造回调

有时响应取决于请求，例如状态取决于请求发送的令牌。请使用 `httpclienttest.AnswerFunc`，它的函数接收请求并返回任意响应：

```go
api := httpclienttest.New(client).Respond(
	"api.example.com/*",
	httpclienttest.AnswerFunc(func(req *httpclienttest.Request) httpclienttest.Answer {
		if req.HasHeader("Authorization", "Bearer secret") {
			return httpclienttest.Status(200)
		}

		return httpclienttest.Status(401)
	}),
)
```

该函数可以检查请求的任何部分，使用的 [`Request` 字段和方法](#inspecting-requests)与断言相同。

<a name="faking-streamed-responses"></a>
### 伪造流式响应

伪造实现响应 `Stream` 的方式与其他请求相同。要伪造服务器发送事件流，请给响应一个事件流格式的响应体。例如，这个测试为[聊天处理器](#server-sent-events)伪造 OpenAI 的回复。处理器把回复的每一部分作为自己的事件发送给浏览器，因此测试会查找每个事件的 `data:` 行：

```go
func TestChatRepliesStream(t *testing.T) {
	client := tests.New(t)
	httpclienttest.New(client).Respond("api.openai.com/*", httpclienttest.Text(
		"data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}\n\n"+
			"data: {\"choices\":[{\"delta\":{\"content\":\"lo!\"}}]}\n\n"+
			"data: [DONE]\n\n",
	).WithHeader("Content-Type", "text/event-stream"))

	client.Get("/chat").AssertOK().AssertSee("data: Hel").AssertSee("data: lo!")
}
```

<a name="inspecting-requests"></a>
### 检查请求

伪造实现会记录应用发送的每个请求，包括每次重试。`AssertSent` 接收一个函数，该函数会收到每个请求，当它对至少一个请求返回 `true` 时断言通过：

```go
github.AssertSent(func(req *httpclienttest.Request) bool {
	return req.Method == http.MethodPost &&
		req.URL == "https://example.com/users" &&
		req.HasHeader("X-Tenant", "acme") &&
		req.Data()["name"] == "Taylor"
})

github.AssertNotSent(func(req *httpclienttest.Request) bool {
	return strings.Contains(req.URL, "/posts")
})
github.AssertSentCount(5)
github.AssertNothingSent()
```

`*httpclienttest.Request` 保存完整的请求，在 `AssertSent` 函数和[伪造回调](#fake-callbacks)中都是如此：

| 字段或方法 | 说明 |
| --- | --- |
| `Method` | HTTP 方法，例如 `GET` |
| `URL` | 完整 URL，包括基础 URL 和查询字符串 |
| `Header` | 所有请求头，类型为 `http.Header` |
| `HasHeader(name, value)` | 是否以完全相同的值发送了该请求头 |
| `Body` | 原始请求体，类型为 `[]byte` |
| `Data()` | JSON 对象请求体或表单字段，类型为 `map[string]any` |
| `JSON[T]()` | 把 JSON 请求体解码为你自己的类型 |
| `Files` | 附加到 multipart 表单的文件 |
| `HasFile(field, name)` | 是否在该表单字段下附加了该文件名的文件 |

例如，用 `HasFile` 检查 multipart 上传：

```go
github.AssertSent(func(req *httpclienttest.Request) bool { return req.HasFile("report", "q3.pdf") })
```

对于其他检查，`Sent()` 返回所有请求。`Recorded()` 把每个请求与其伪造响应配对，没有收到响应的请求其响应为 nil：

```go
recorded := github.Recorded()
if recorded[0].Response.Status != 500 {
	t.Errorf("the first request got %d", recorded[0].Response.Status)
}
```

<a name="stray-requests"></a>
### 游离请求

没有模式匹配的请求会得到空的 `200`。要确保测试伪造了它期望的每个请求，请调用 `PreventStrayRequests`。这样没有模式匹配的请求会以 `httpclient.ErrNotFaked` 失败，错误中会指出请求的方法和 URL：

```go
github := httpclienttest.New(client).
	Respond("api.github.com/*", httpclienttest.JSON(map[string]string{"login": "taylorotwell"})).
	PreventStrayRequests()
```

要让某些请求进入网络，例如发往测试启动的服务器的请求，请用 `AllowStrayRequests` 放行它们的 URL 模式。这也是测试中途停滞或中断的流的方式：

```go
server := httptest.NewServer(handler)
t.Cleanup(server.Close)

github := httpclienttest.New(client).
	Respond("api.github.com/*", httpclienttest.JSON(map[string]string{"login": "taylorotwell"})).
	AllowStrayRequests(server.URL + "/*")
```
