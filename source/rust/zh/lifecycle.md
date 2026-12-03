# 请求生命周期

- [简介](#introduction)
- [启动](#starting-up)
    - [创建应用](#creating-the-application)
    - [引导](#booting)
- [处理请求](#handling-a-request)
    - [内核](#the-kernel)
    - [全局中间件与路由](#global-middleware-and-routing)
    - [路由](#the-route)
    - [发送响应](#sending-the-response)
- [启动代码应该放在哪里](#focus-on-service-providers)

<a name="introduction"></a>
## 简介

当你理解一个工具的工作原理时，使用它会更有信心。本指南将带你从较高层面浏览一个 Laravel 应用：它如何启动，请求在到达处理器之前会经历什么，以及响应如何返回浏览器。在此过程中，你会了解在哪里注册服务、添加中间件和处理错误。如果有些术语对你来说是新的，不必担心。每个术语都链接到介绍它的指南，对整体有个粗略印象就足以开始了。

<a name="starting-up"></a>
## 启动

<a name="creating-the-application"></a>
### 创建应用

你在 `src/app.rs` 中描述应用，其中的 `configure` 函数调用 `Application::configure()`。构建器会收集你的提供者、路由、中间件和其他设置，但此时还不会运行任何东西。`src/main.rs` 中的 `main` 函数会在构建器上调用 `run`：

```rust
use std::process::ExitCode;

fn main() -> ExitCode {
    app::configure().run()
}
```

你的测试则通过 `src/testing.rs` 中的 `app::testing::create` 构建同一个应用。

无论应用是在处理请求还是运行测试，Laravel 都会按以下顺序把它组装起来：

1. **配置。** Laravel 读取你的环境变量和 `.env` 文件。[服务提供者](/rust/docs/packages#service-providers)先设置各自的默认值，然后运行你的[配置文件](/rust/docs/configuration#config-files)，因此你的值会覆盖扩展包的默认值。
2. **提供者注册。** 每个扩展包的提供者注册自己的服务，并添加路由、中间件、命令和其他定义。
3. **你的应用注册。** Laravel 找到你的 [`#[singleton]` 和 `#[bind]` 服务](/rust/docs/container#service-functions)、监听器和命令。然后 `src/app.rs` 中的 `with_services`、`with_routing`、`with_middleware` 等回调会在所有提供者之后运行。
4. **Laravel 检查结果。** 诸如无效的环境变量、两条冲突的路由，或为不存在的命令安排了任务之类的错误，都会让应用停止。

<a name="booting"></a>
### 引导

接下来，应用进入引导阶段。每个提供者的 `boot` 方法都会运行，随后是 `src/app.rs` 中的 `booted` 回调。应用只引导一次，发生在它处理第一个请求或运行第一条命令之前，之后每个请求和命令都会共享它的[服务](/rust/docs/container#services-are-shared)。如果某个引导钩子返回错误，应用会在处理任何内容之前停止。

引导并不会构建你的服务。Laravel 会在某个东西第一次请求服务时构建它，例如处理器的 `Inject<T>` 参数，之后便会一直共享同一个实例。

应用引导完成后，`run` 会启动它，默认在 `127.0.0.1:8000` 上监听。当你指定一个[控制台命令](/rust/docs/console)时，例如 `laravel route:list`，`run` 会改为运行该命令，并使用相同的配置和服务。

<a name="handling-a-request"></a>
## 处理请求

<a name="the-kernel"></a>
### 内核

每个请求首先进入 Laravel 的 HTTP 内核。对服务器而言，内核就是你的整个应用：它接收请求并返回响应。除非请求经过了[受信任的代理](/rust/docs/middleware#trusting-proxies)，否则内核会移除转发头。它会给请求分配一个[请求 ID](/rust/docs/logging#request-ids)供日志使用，并附加一个[上下文](/rust/docs/context)，`laravel::config()` 和 `laravel::url::route` 等辅助方法都会从该上下文中读取信息。

<a name="global-middleware-and-routing"></a>
### 全局中间件与路由

接下来，请求会经过全局[中间件](/rust/docs/middleware)，这些中间件在每个请求上都会运行。它们会拒绝应用不提供服务的主机、响应 CORS 请求，并修剪表单输入中的字符串。它们在路由之前运行，因此[方法伪造](/rust/docs/routing#form-method-spoofing)可以把 HTML 表单的 `POST` 变成路由期望的 `PUT` 或 `DELETE`。

然后路由器会找到与请求匹配的路由。如果没有路由匹配，Laravel 会提供 `public/` 中匹配的文件。如果也没有文件匹配，则由你的回退路由处理请求，或者返回 `404` 响应。

<a name="the-route"></a>
### 路由

匹配到的路由会先运行它的中间件，再运行处理器：

1. **路由文件所属的中间件组。** `src/routes/web.rs` 中的路由会运行 `web` [中间件组](/rust/docs/middleware#laravels-default-middleware)中的中间件，它们负责解密 Cookie、启动会话并检查 CSRF 令牌。你的应用还会把 `HandleInertiaRequests` 加入 `web` 组，它负责与 Inertia 页面共享数据。`src/routes/api.rs` 中的路由则运行 `api` 中间件组，该组在你添加中间件之前没有任何中间件，因此 API 路由没有会话，也没有 Cookie。
2. **路由自身的中间件。** 这些是你[分配给路由](/rust/docs/middleware#assigning-middleware-to-routes)或包含该路由的路由组的中间件，例如 `Authenticate`。
3. **处理器。** 它执行应用的实际工作并返回响应。

<a name="sending-the-response"></a>
### 发送响应

响应会按相反的顺序再次经过路由的中间件返回，因此每个中间件都可以检查或修改它。当处理器返回错误或 panic 时，Laravel 会先[把错误渲染](/rust/docs/errors)为响应。随后路由的中间件看到的就是一个普通响应，例如 `404` 或 `500` 页面，和处理器成功时一样。

如果某个中间件失败或 panic，内核也会把它转换成错误响应。单个请求失败绝不会拖垮服务器。最后，内核会记录请求的状态和耗时，并发送响应。

<a name="focus-on-service-providers"></a>
## 启动代码应该放在哪里

扩展包通过服务提供者参与上述每个步骤，提供者会添加它的服务、路由、中间件和命令，并可以在应用引导时检查自己的配置。你的应用不需要自己的提供者，因为 `src/app.rs` 拥有相同的钩子，例如 `with_services` 和 `booted`，而且它们总是在每个扩展包的提供者之后运行。请把应用自己的启动代码放在那里。

如果你编写了一个想发布并与社区分享的 Laravel Rust 扩展包，你会使用服务提供者来设置它的配置默认值、添加路由、中间件和命令，以及完成应用在 `src/app.rs` 中会做的其他事情。[扩展包开发指南](/rust/docs/packages#service-providers)会告诉你如何操作，并列出每个构建器及其在 `src/app.rs` 中的对应项。
