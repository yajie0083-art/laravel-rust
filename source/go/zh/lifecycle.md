# 请求生命周期

- [简介](#introduction)
- [启动](#starting-up)
    - [创建应用](#creating-the-application)
    - [运行命令](#running-a-command)
- [处理请求](#handling-a-request)
    - [内核](#the-kernel)
    - [全局中间件与路由](#global-middleware-and-routing)
    - [路由](#the-route)
    - [发送响应](#sending-the-response)
- [关闭](#shutting-down)
- [启动代码应该放在哪里](#where-your-startup-code-goes)

<a name="introduction"></a>
## 简介

当你理解一个工具的工作原理时，使用起来会更有底气。本指南带你从高处俯瞰一个 Laravel 应用：它如何启动，请求在到达你的处理器之前经历了什么，响应又如何回到浏览器。沿途你还会看到应该在哪里构建服务、添加中间件和处理错误。如果有些术语是新的，不必担心。每个术语都链接到介绍它的指南，对整体流程有个大致印象就足以开始。

<a name="starting-up"></a>
## 启动

<a name="creating-the-application"></a>
### 创建应用

你在 `bootstrap/app.go` 中描述应用，其中的 `Options` 函数返回一个 `laravel.Options` 值。选项列出了你的路由、中间件、迁移、命令和其他设置，但此时还没有任何东西运行。`main.go` 中的 `main` 函数把它们交给 `laravel.Run`：

```go
func main() {
	laravel.Run(bootstrap.Options())
}
```

你的测试通过 `tests/tests.go` 中的 `tests.New` 函数，从同一份选项构建同一个应用。

无论应用是在处理请求还是运行测试，Laravel 都按以下顺序把它组装起来：

1. **配置。** Laravel 找到应用的根目录，从环境和 `.env` 文件读取你的[配置](/go/docs/configuration)，并为环境变量无法很好表达的设置（例如第二个数据库）运行你的 [`Configure`](/go/docs/configuration#changing-laravels-configuration) 函数（如果你提供了的话）。
2. **包注册。** 你的每个[包](/go/docs/packages)都会看到最终配置，并添加自己的路由、中间件、视图、迁移和命令。
3. **应用注册。** 如果你在 `bootstrap/app.go` 中提供了 `Register` 函数，Laravel 会在包之后调用它，这样你就可以用 `app.Env()` 添加自定义存储、邮件发送器、队列连接或 OAuth 提供者。随后 Laravel 构建[默认中间件](/go/docs/middleware#laravels-default-middleware)，让你的包修改这些列表，并把它们交给你的 `Middleware` 函数，因此你的修改排在最后。`routes/` 中的路由文件在包的路由之后运行。Laravel 还会准备配置所描述的[数据库](/go/docs/database)、缓存、会话和队列，但在第一次查询之前不会连接数据库。
4. **Laravel 检查结果。** 任何错误（例如无效的环境变量，或两条路由响应同一个请求）都会让应用停止运行。Laravel 会一次性列出所有问题，`laravel.Run` 会把它们打印出来并退出，应用不会接受任何一个请求。

最后，Laravel 调用 `services.New`，构建应用自己的[服务](/go/docs/services)，例如它调用的各 API 的客户端。这些服务只构建一次，之后每个请求、任务和命令都共享它们。

Laravel 不把应用状态保存在全局变量中。相反，它把应用放进它运行的每个请求、任务和命令的[上下文](/go/docs/context)中。正因如此，你的每个测试都可以构建自己的应用，拥有自己的路由、会话和配置，并与其他测试并行运行。

<a name="running-a-command"></a>
### 运行命令

应用构建完成后，`laravel.Run` 会把应用的日志器设为默认的 `slog` 日志器，并把 `.env` 文件中的变量复制到进程的环境中，这样自己读取环境的库也能看到它们。然后它从命令行读取命令名。

没有命令名时，`laravel.Run` 运行 `serve`，它默认在 `127.0.0.1:8000` 上提供应用服务。当你指定一个[控制台命令](/go/docs/console)时，例如 `laravel route:list` 或应用自己定义的命令，`laravel.Run` 会改为运行该命令，使用相同的配置、数据库和服务。

<a name="handling-a-request"></a>
## 处理请求

<a name="the-kernel"></a>
### 内核

每个请求首先进入 Laravel 的 HTTP 内核。Go 的 HTTP 服务器用一个标准的 `*http.Request` 调用你的应用，内核把它包装成一个 [`web.Request`](/go/docs/requests)。只有当请求经过[受信任的代理](/go/docs/middleware#trusting-proxies)时，内核才会从 `X-Forwarded-*` 头中读取访问者的地址和协议。它会给请求分配一个用于日志的[请求 ID](/go/docs/logging#request-ids)，并去掉路径末尾的斜杠，因此 `/users/` 会到达 `/users` 对应的路由。它还会把应用放进请求的[上下文](/go/docs/context#where-each-context-comes-from)，因此你传入 `r` 的代码能够访问配置、数据库和服务。

如果你的应用有[健康路由](/go/docs/routing#the-health-route)，例如 `/up`，内核会在这个阶段就直接响应，早于任何中间件的运行。

<a name="global-middleware-and-routing"></a>
### 全局中间件与路由

接下来，请求会经过全局[中间件](/go/docs/middleware)，它们在每个请求上运行。它们添加安全响应头、拒绝应用不提供服务的 Host、响应 CORS 请求，并裁剪表单输入中的字符串。它们在路由之前运行，因此[方法伪装](/go/docs/routing#form-method-spoofing)可以把 HTML 表单的 `POST` 变成路由期望的 `PUT` 或 `DELETE`。

然后路由器会找到与请求匹配的路由。如果路由匹配了路径但都不接受请求的方法，响应就是 `405`。如果完全没有路由匹配，Laravel 会提供 `public/` 中匹配的文件。如果也没有文件匹配，就由你的[回退路由](/go/docs/routing#fallback-routes)处理该请求，否则响应就是 `404`。

<a name="the-route"></a>
### 路由

一旦 Laravel 得到了路由，路由的[超时](/go/docs/routing#timeouts)就开始计时，请求会依次经过路由的中间件及其处理器：

1. **路由文件的中间件组。** `routes/web.go` 中的路由运行 `web` [中间件组](/go/docs/middleware#laravels-default-middleware)中的中间件，它们负责解密 Cookie、启动会话并检查 CSRF 令牌。你的应用还会在 `bootstrap/app.go` 中把会话认证和 Inertia 中间件加入 `web` 组。`routes/api.go` 中的路由改为运行 `api` 中间件组，在你添加之前它没有任何中间件，因此 API 路由没有会话，也没有 Cookie。
2. **路由自身的中间件。** 这些是你[分配给](/go/docs/middleware#assigning-middleware-to-routes)该路由或包含它的路由组的中间件，例如 `auth.Authenticate`。
3. **处理器。** Laravel 先读取请求体，因此格式错误或[过大](/go/docs/routing#request-limits)的请求体在你的代码看到它之前就会失败。然后你的[处理器](/go/docs/handlers)完成应用的工作，并返回一个 `*web.Response`。

<a name="sending-the-response"></a>
### 发送响应

响应会按相反的顺序再次经过路由的中间件，因此每个中间件都可以检查或修改响应的状态、响应头和 Cookie。当处理器返回 `web.Fail(err)` 或发生 panic 时，Laravel 会先把错误[渲染](/go/docs/errors)成一个响应。随后路由的中间件看到的就只是一个普通响应，例如 `404` 或 `500` 页面，与处理器成功时完全一样。

如果中间件本身失败或 panic，Laravel 也会把它转换成错误响应。单个请求失败永远不会拖垮服务器。

最外层的中间件返回后，内核会写出响应。此时会话已经保存，因此[流式响应](/go/docs/responses#streamed-responses)或文件要在这之后才开始发送。最后，内核运行处理器通过 [`r.OnFinish`](/go/docs/context#running-work-after-the-response) 注册的函数，并记录请求及其状态和耗时。

<a name="shutting-down"></a>
## 关闭

当服务器收到 `SIGTERM`，或你按下 Ctrl+C 时，它会停止接受新连接，关闭已打开的[事件流](/go/docs/responses#event-streams)，并最多等待 `SERVER_SHUTDOWN_TIMEOUT`（默认 20 秒）让请求、[tick](/go/docs/tasks#ticks) 和[后台工作](/go/docs/context#background-work)完成，然后运行标记了 `RunOnShutdown` 的 tick。要了解更多，请查看部署指南中[优雅停止](/go/docs/deployment#stopping-gracefully)一节。

<a name="where-your-startup-code-goes"></a>
## 启动代码应该放在哪里

包通过它们的 `Register` 方法参与上述每个步骤，该方法负责添加包的路由、中间件、服务和命令，并可以在应用启动时[检查它们的设置](/go/docs/packages#checks-at-startup)。你的应用不需要自己的包，因为 `bootstrap/app.go` 中的选项拥有相同的钩子，例如 `Configure`、`Register`、`Middleware` 和 `Services`，并且 Laravel 总是在所有包之后应用它们。请把应用自己的启动代码放在那里。

如果你编写的 Laravel 包想要发布并与社区分享，你将实现 `Register`，从环境中读取包的设置，添加它的路由、中间件和命令，并完成应用原本会在 `bootstrap/app.go` 中完成的任何其他事情。[扩展包开发指南](/go/docs/packages)会向你展示如何操作。
