# 中间件

- [简介](#introduction)
- [定义中间件](#defining-middleware)
    - [中间件实参](#middleware-arguments)
    - [中间件与响应](#middleware-and-responses)
- [注册中间件](#registering-middleware)
    - [全局中间件](#global-middleware)
    - [为路由分配中间件](#assigning-middleware-to-routes)
    - [中间件组](#middleware-groups)
    - [排除中间件](#excluding-middleware)
    - [执行顺序](#ordering)
- [中间件参数](#middleware-parameters)
- [Laravel 的默认中间件](#laravels-default-middleware)
    - [自定义默认中间件](#customizing-the-defaults)
    - [信任代理](#trusting-proxies)
    - [信任主机](#trusting-hosts)
    - [安全响应头](#security-headers)
- [限制](#limits)
    - [请求体大小](#body-size)
    - [超时](#timeouts)
- [速率限制](#rate-limiting)
- [缓存响应头](#cache-headers)
- [Tower 层](#tower-layers)

<a name="introduction"></a>
## 简介

中间件可以检查并过滤进入应用的 HTTP 请求。例如，Laravel 自带一个中间件，用来检查用户是否已登录。如果用户尚未登录，中间件会将其重定向到应用的登录页；如果已经登录，中间件则让请求继续传递给处理器。

除了认证之外，你还可以编写中间件来完成各种各样的任务。例如，一个日志中间件可以记录应用收到的每个请求，另一个中间件则可以为每个响应添加一个响应头。Laravel 自身包含若干中间件，比如用于启动会话、为表单提供跨站请求伪造防护的中间件。你自己的中间件通常放在应用的 `src/http/middleware` 目录中。

<a name="defining-middleware"></a>
## 定义中间件

中间件是一个标注了 `#[middleware]` 的异步函数。它接收请求和 `next`，其中 `next` 负责把请求传递给应用的其他部分，函数最后返回响应。你可以把中间件放在 `src/http/middleware` 中。例如，下面这个中间件只在请求携带正确的 API 令牌时才放行：

```rust
use laravel::http::{Next, Request, Response, middleware};

#[middleware]
pub async fn ensure_token_is_valid(request: Request, next: Next) -> laravel::Result<Response> {
    if request.header("x-api-token") != Some("my-secret-token") {
        laravel::abort!(403);
    }

    Ok(next.run(request).await)
}
```

如果令牌不匹配，中间件会以 `403` [错误页面](/rust/docs/errors)终止请求。否则，`next.run(request)` 会把请求继续向应用内部传递，中间件则返回调用得到的响应。一个永远不会失败的中间件可以返回 `Response`，而不必返回 `laravel::Result<Response>`。

> [!NOTE]
> 这个例子只读取了一个响应头。Laravel 在有代码请求之前不会读取请求体，因此需要表单或 JSON 输入的中间件必须先加载请求体。要了解更多，请查看请求指南中的[中间件中的输入](/rust/docs/requests#input-in-middleware)一节。

<a name="middleware-arguments"></a>
### 中间件实参

中间件可以像处理器一样声明自己需要的实参，例如一个[服务](/rust/docs/container)、一个[配置节](/rust/docs/configuration#your-own-config-sections)、一个[路由参数](/rust/docs/routing#route-parameters)，或者当前登录的用户。请把这些实参放在 `request` 之前。例如，下面这个中间件会记录每个请求是由哪个用户发出的：

```rust
use laravel::auth::Auth;
use laravel::http::{Next, Request, Response, middleware};

#[middleware]
pub async fn log_user(
    auth: Auth<User>,
    request: Request,
    next: Next,
) -> laravel::Result<Response> {
    if let Some(user) = auth.user().await? {
        tracing::info!(user.id = user.id, path = request.path(), "Handling request");
    }

    Ok(next.run(request).await)
}
```

请记住，`log_user` 只有在会话启动之后才能找到已登录的用户，而全局中间件在会话启动之前就运行了。因此，不要以全局方式注册这样的中间件，而应把它附加到路由上，或加入 `web` 中间件组。

<a name="middleware-and-responses"></a>
### 中间件与响应

有些中间件在处理器之后才完成自己的工作，比如为每个响应添加一个响应头。`next.run` 之前的代码在你的处理器之前运行，之后的代码则在响应就绪后运行。例如，下面这个中间件测量请求耗时，并向响应添加一个 `Server-Timing` 响应头：

```rust
use std::time::Instant;

use laravel::http::{Next, Request, Response, middleware};

#[middleware]
pub async fn add_server_timing(request: Request, next: Next) -> Response {
    let started = Instant::now();

    let response = next.run(request).await;

    response.with_header("server-timing", format!("app;dur={}", started.elapsed().as_millis()))
}
```

<a name="registering-middleware"></a>
## 注册中间件

<a name="global-middleware"></a>
### 全局中间件

如果希望某个中间件在应用收到的每个 HTTP 请求上运行，例如上面的 `add_server_timing` 中间件，可以在 `src/app.rs` 中把它追加到全局中间件：

```rust
use crate::http::middleware::add_server_timing;

Application::configure()
    .with_middleware(|middleware, _| {
        middleware.append(add_server_timing);
    })
```

`append` 会把中间件添加到全局中间件的末尾，`prepend` 则把它添加到开头。闭包的第二个参数是应用的配置，因此你可以只在某些环境下添加某个中间件。例如，下面这段代码只在调试模式开启时添加计时响应头：

```rust
.with_middleware(|middleware, config| {
    if config.app.debug {
        middleware.append(add_server_timing);
    }
})
```

<a name="assigning-middleware-to-routes"></a>
### 为路由分配中间件

大多数中间件只属于某些路由，而不是所有路由。要为某个路由或某个[路由组](/rust/docs/routing#route-groups)分配中间件，可以在路由文件中调用 `middleware`：

```rust
use laravel::auth::Authenticate;

route.get("/profile", profile::show).middleware(Authenticate);

route.middleware(Authenticate).group(|route| {
    route.get("/settings", settings::show);
});
```

要一次分配多个中间件，可以传入一个元组。Laravel 会按你列出的顺序运行它们，因此在下面的例子中，`Authenticate` 会先确认用户已登录，然后才由 `RequireVerifiedEmail` 检查其邮箱地址：

```rust
use laravel::auth::{Authenticate, RequireVerifiedEmail};

route.get("/billing", billing::show).middleware((Authenticate, RequireVerifiedEmail));
```

<a name="middleware-groups"></a>
### 中间件组

当若干路由共享同一组中间件时，例如需要已登录且邮箱已验证的用户的账单页面，你可以把这些中间件打包成一个 `MiddlewareGroup`。在一个函数中构建该组，然后像附加单个中间件那样把它附加到路由上：

```rust
use laravel::auth::{Authenticate, RequireVerifiedEmail};
use laravel::http::MiddlewareGroup;

pub fn verified() -> MiddlewareGroup {
    MiddlewareGroup::new().with(Authenticate).with(RequireVerifiedEmail)
}

pub fn routes(route: &mut Router) {
    route.prefix("/billing").middleware(verified()).group(|route| {
        // ...
    });
}
```

Laravel 自身还提供两个中间件组。`src/routes/web.rs` 中的路由在 `web` 组内运行，`src/routes/api.rs` 中的路由在 `api` 组内运行。要向其中任一组件添加中间件，可以在 `src/app.rs` 中调用 `web` 或 `api`。下面这段代码让每个 Web 页面都带上计时响应头，并要求每个 API 请求都携带有效令牌：

```rust
.with_middleware(|middleware, _| {
    middleware.web(|web| {
        web.append(add_server_timing);
    });

    middleware.api(|api| {
        api.prepend(ensure_token_is_valid);
    });
})
```

<a name="excluding-middleware"></a>
### 排除中间件

有时某个路由不应该运行其所属组中的某个中间件。例如，Stripe 无法在 webhook 请求中携带 CSRF 令牌，因此你的 webhook 路由需要跳过 `web` 组的 CSRF 防护。可以按中间件的类型调用 `without_middleware`：

```rust
use laravel::http::middleware::PreventRequestForgery;

route
    .post("/webhooks/stripe", webhooks::stripe)
    .without_middleware::<PreventRequestForgery>();
```

如果多个路由需要同样的例外，例如你所有的 webhook，可以改为在 `group` 之前调用 `without_middleware`。嵌套组中的路由同样会跳过该中间件：

```rust
route.prefix("/webhooks").without_middleware::<PreventRequestForgery>().group(|route| {
    route.post("/stripe", webhooks::stripe);
    route.post("/github", webhooks::github);
});
```

要排除你用 `#[middleware]` 编写的中间件，请写出它的函数名，例如 `without_middleware::<ensure_token_is_valid>()`。

`without_middleware` 无法排除全局中间件，因为全局中间件在 Laravel 知道匹配了哪个路由之前就已运行。要改动全局中间件，请[替换或移除](#customizing-the-defaults)它。

<a name="ordering"></a>
### 执行顺序

当请求到达某个路由时，其中间件按以下顺序运行：

1. 全局中间件，它们在每个请求上运行。
2. `web` 或 `api` 中间件组，具体取决于路由定义在 `src/routes/web.rs` 还是 `src/routes/api.rs`。
3. 你分配给包含该路由的[路由组](/rust/docs/routing#route-groups)的任何中间件。当组发生嵌套时，外层组的中间件先于内层组运行。
4. 直接附加在路由定义上的任何中间件，例如 `route.get(..).middleware(Authenticate)`。

在每一步中，中间件按你添加它们的顺序运行。在返回途中，它们以相反的顺序看到响应。

全局中间件在 Laravel 匹配路由之前运行，因此对于没有匹配任何路由的请求，它们也会运行。它们同样在 `web` 组启动会话之前运行，所以看不到会话，也看不到已登录的用户。需要其中任何一项的中间件应放在你的路由上，或放进 `web` 组，在那里它会在 `StartSession` 之后运行。

<a name="middleware-parameters"></a>
## 中间件参数

有些中间件需要从使用它的路由中取得一个值，例如用户查看某个页面必须拥有的角色。请把这些参数放在 `next` 之后。例如，假设每个 `User` 都有一个 `role`，而某些路由只对编辑或管理员开放：

```rust
use laravel::auth::Auth;
use laravel::http::{Next, Request, Response, middleware};

#[derive(Clone, Copy, PartialEq)]
pub enum Role {
    Editor,
    Admin,
}

#[middleware]
pub async fn ensure_role(
    auth: Auth<User>,
    request: Request,
    next: Next,
    role: Role,
) -> laravel::Result<Response> {
    let user = auth.user().await?;

    laravel::abort_unless(user.is_some_and(|user| user.role == role), 403)?;

    Ok(next.run(request).await)
}
```

要在路由上使用 `ensure_role`，请按该路由所需的角色调用它，例如 `ensure_role(Role::Admin)`。你不需要自己传入 `auth`、`request` 或 `next`，因为 Laravel 会在请求到来时提供它们。在下面的例子中，编辑可以更新文章，但只有管理员可以删除文章：

```rust
route.put("/posts/{post}", posts::update).middleware(ensure_role(Role::Editor));
route.delete("/posts/{post}", posts::destroy).middleware(ensure_role(Role::Admin));
```

Laravel 会为每个请求克隆参数，因此参数的类型必须实现 `Clone`。

<a name="laravels-default-middleware"></a>
## Laravel 的默认中间件

新建的 Laravel 应用已经注册了若干中间件。有些在每个请求上运行，例如去除表单输入首尾空白、应答 API 跨域请求的中间件。另一些只为 `web` 组中的路由运行，它们在其中启动会话、加密 Cookie，并为表单提供跨站请求伪造防护。你不需要自己配置其中任何一个，但了解它们各自的作用会有帮助。它们按下列顺序运行：

| 中间件 | 位置 | 作用 |
| --- | --- | --- |
| Trusted proxies | 在所有其他中间件之前 | 除非请求经过[受信任的代理](#trusting-proxies)，否则移除 `X-Forwarded-*` 响应头。 |
| `SecurityHeaders` | 全局 | 为每个响应添加[安全响应头](#security-headers)。 |
| `TrustHosts` | 全局 | 拒绝针对[你的应用不提供服务的主机](#trusting-hosts)的请求。 |
| `HandleCors` | 全局 | 应答发往你的 API 的[跨域请求](/rust/docs/routing#cors)。 |
| `SpoofMethods` | 全局 | 让 [HTML 表单](/rust/docs/routing#form-method-spoofing)能够发送 `PUT`、`PATCH` 和 `DELETE` 请求。 |
| `TrimStrings` | 全局 | 去除字符串输入的首尾空白，密码除外。 |
| `ConvertEmptyStringsToNull` | 全局 | 把空字符串输入转换为 `null`。 |
| `EncryptCookies` | `web` | 加密你设置的 [Cookie](/rust/docs/cookies)，并在它们返回时解密。 |
| `StartSession` | `web` | 在请求之前加载[会话](/rust/docs/session)，并在请求之后保存。 |
| `PreventRequestForgery` | `web` | 拒绝会改变状态的跨站请求，详见 [CSRF 防护](/rust/docs/csrf)。 |

<a name="customizing-the-defaults"></a>
### 自定义默认中间件

有时某个默认中间件需要不同的设置，或者根本不需要。例如，你可能希望除 webhook 之外处处启用 CSRF 防护，让 `secret` 字段不被去除空白，或者让空字符串保持为字符串。`replace` 会在原位置换入一个使用不同配置的中间件，`remove` 则移除某个中间件。两者都会查找全局中间件以及 `web`、`api` 组。如果该中间件出现在不止一处，例如同时出现在 `web` 和 `api` 组中，那么每一处都会被替换或移除：

```rust
use laravel::http::middleware::{ConvertEmptyStringsToNull, PreventRequestForgery, TrimStrings};

.with_middleware(|middleware, _| {
    middleware.replace(PreventRequestForgery::new().except(["webhooks/*"]));
    middleware.replace(TrimStrings::except(["secret"]));
    middleware.remove::<ConvertEmptyStringsToNull>();
})
```

你的 `with_middleware` 闭包会在每个[扩展包](/rust/docs/packages#service-providers)添加完自己的中间件之后运行，因此你也可以对扩展包的中间件使用 `replace` 和 `remove`。

<a name="trusting-proxies"></a>
### 信任代理

当应用运行在负责终止 TLS 的负载均衡器之后时，负载均衡器会在 `X-Forwarded-*` 响应头中描述原始请求：客户端的 IP 地址，以及请求是否使用了 HTTPS。任何客户端都能发送这些响应头，因此除非请求经过你信任的代理，Laravel 会忽略它们。没有受信任的代理时，`request.ip()` 得到的是负载均衡器的地址，URL 也以 `http://` 开头。

在 `src/app.rs` 中列出负载均衡器的 IP 地址或网段：

```rust
.with_middleware(|middleware, _| {
    middleware.trust_proxies(["10.0.0.0/8"]);
})
```

如果你不知道负载均衡器的地址，可以用 `"*"` 信任所有代理。此时客户端的 IP 地址取 `X-Forwarded-For` 中的第一个。

在 [Laravel Cloud](https://laravel.com/cloud) 上，你无需做任何配置。除非你自己列出代理，否则 Laravel 在那里信任所有代理。

> [!WARNING]
> 只有当你的负载均衡器会替换客户端发送的任何 `X-Forwarded-For` 响应头时，才可以信任 `"*"`。否则，第一个地址就是客户端自己声称的地址。

<a name="trusting-hosts"></a>
### 信任主机

Laravel 会根据请求的主机构建绝对 URL，例如密码重置链接，因此伪造的 `Host` 响应头可能把这些链接指向其他站点。在生产环境中，Laravel 只应答主机为 `APP_URL` 及其子域的请求，其他主机会收到 `400 Bad Request`。在 `local` 和 `testing` 环境中，它不检查主机。

如果你的应用还服务其他主机，请把它们列出来。该列表会替换默认值，所以也要包含 `APP_URL` 的主机。`*.example.com` 表示 `example.com` 的所有子域，但不包括 `example.com` 本身：

```rust
.with_middleware(|middleware, _| {
    middleware.trust_hosts(["example.com", "*.example.com", "example.org"]);
})
```

<a name="security-headers"></a>
### 安全响应头

Laravel 会自动为每个响应添加两个安全响应头，包括错误页面和 `public/` 中的静态文件，以保护用户免受点击劫持和 MIME 类型嗅探的威胁：

| 响应头 | 作用 |
| --- | --- |
| `X-Frame-Options: SAMEORIGIN` | 阻止其他站点用 `<iframe>` 嵌入你的页面，同时仍允许来自你自己源的嵌入。 |
| `X-Content-Type-Options: nosniff` | 告诉浏览器遵循你发送的 `Content-Type` 响应头，而不是根据内容猜测响应的类型。 |

如果某个响应已经设置了其中任一响应头，Laravel 会保留你提供的值。如果你的反向代理或 CDN 已经为你管理安全响应头，可以用 `middleware.remove::<SecurityHeaders>()` 在全局范围禁用 `SecurityHeaders`。

有时某个特定页面需要被嵌入到其他站点，例如一个公开的小部件。由于 `SecurityHeaders` 是全局中间件，单个路由无法用 `without_middleware` 跳过它。此时，应在 `src/app.rs` 中把 `SecurityHeaders` 从全局中间件栈移入 `web` 组（如果你希望 API 响应保留这些响应头，也移入 `api` 组）：

```rust
// src/app.rs
use laravel::http::middleware::SecurityHeaders;

.with_middleware(|middleware, _| {
    middleware
        .remove::<SecurityHeaders>()
        .web(|web| {
            web.prepend(SecurityHeaders);
        })
        .api(|api| {
            api.prepend(SecurityHeaders);
        });
})
```

然后在 `src/routes/web.rs` 中把 `SecurityHeaders` 从可嵌入的路由中排除：

```rust
// src/routes/web.rs
route.get("/widget", widget::show).without_middleware::<SecurityHeaders>();
```

请记住，把 `SecurityHeaders` 移出全局中间件意味着 `public/` 中的静态文件和未匹配路由的 `404` 响应将不再包含这些响应头。

<a name="limits"></a>
## 限制

每个路由都会限制请求体的最大大小，以及处理请求可花费的最长时间。默认值适用于大多数路由，但有些路由可能需要更大的空间，例如视频上传或大型导出。每项限制都是一个中间件，因此你可以在全局、组或单个路由上设置它。当你在多处设置同一项限制时，Laravel 会使用最接近路由的那个设置。

<a name="body-size"></a>
### 请求体大小

读入内存的请求体，例如 JSON 或表单，最大为 2 MB。文件会流式写入磁盘的 multipart 表单，最大为 16 MB。超过限制的请求体会在路由的中间件和处理器运行之前收到 `413 Content Too Large` 响应，即使没有任何代码读取它也是如此。一个表单最多还可以包含 1,000 个字段、上传 20 个文件，你可以通过 `SERVER_MAX_INPUT_VARS` 和 `SERVER_MAX_FILE_UPLOADS` 环境变量提高这些上限。

`LimitBody` 设置读入内存的请求体的限制，`LimitUploads` 设置 multipart 表单的限制：

```rust
use laravel::http::middleware::{LimitBody, LimitUploads};

route.post("/videos", videos::store).middleware(LimitUploads::megabytes(500));
route.post("/imports", imports::store).middleware(LimitBody::megabytes(10));
```

两者都提供 `bytes(..)` 用于指定精确大小，以及 `none()` 用于取消限制，例如某个自己流式处理请求体的路由。要更改每个路由的限制，可在 `src/app.rs` 中把它们追加到全局中间件：

```rust
.with_middleware(|middleware, _| {
    middleware
        .append(LimitBody::megabytes(8))
        .append(LimitUploads::megabytes(64));
})
```

<a name="timeouts"></a>
### 超时

处理请求最长可花费 30 秒。更慢的请求会收到 `503 Service Unavailable` 响应。要给某个路由更多时间，请设置一个 `Timeout`：

```rust
use laravel::http::middleware::Timeout;

route.get("/reports/export", reports::export).middleware(Timeout::after(2.minutes()));
```

`Timeout::none()` 会取消限制，例如用于长轮询。超时在你的处理器返回后即停止，因此[流式响应](/rust/docs/responses#streamed-responses)在超过超时时间后仍可继续流式传输。

<a name="rate-limiting"></a>
## 速率限制

有些路由很容易被滥用，例如给你发送邮件的联系表单，或执行昂贵工作的 API 端点。为了保护它们，你可以给路由添加 `Throttle` 中间件，限制每个客户端可以发起的请求数量。一旦客户端超出限制，Laravel 会返回 `429 Too Many Requests`，直到经过足够的时间。例如，下面这个路由每分钟最多接受每个客户端的 60 条消息：

```rust
use laravel::http::middleware::Throttle;

route.post("/messages", messages::store).middleware(Throttle::per_minute(60));
```

要了解更多，包括如何分别为每个用户设置限制，以及如何为每个请求选择限制，请查看[速率限制文档](/rust/docs/rate-limiting)。

<a name="cache-headers"></a>
## 缓存响应头

有些页面对每个访客看起来都一样，例如定价页。要让浏览器和 CDN 缓存某个路由的响应，请给该路由或某个组添加 `CacheHeaders`。它的方法对应 `Cache-Control` 指令：`public`、`private`、`no_cache`、`no_store`、`must_revalidate`、`immutable`、`max_age` 和 `s_maxage`。使用 `etag` 时，已经拥有该响应内容的浏览器会收到不带响应体的 `304 Not Modified`：

```rust
use laravel::http::middleware::CacheHeaders;

route
    .get("/pricing", pages::pricing)
    .middleware(CacheHeaders::new().public().max_age(5.minutes()).etag());
```

`CacheHeaders` 只会修改对 `GET` 和 `HEAD` 请求的成功响应，因此错误页面永远不会被缓存。

> [!WARNING]
> `web` 组会在其响应上设置 Cookie，例如会话 Cookie，而共享缓存不应保留设置了 Cookie 的响应。只在 `web` 组之外的路由上使用 `public`，例如你的 API 路由。

<a name="tower-layers"></a>
## Tower 层

Laravel 构建在 Axum 之上，因此任何 Tower 层都可以作为中间件使用。把该层所属的 crate 添加到 `Cargo.toml`，例如启用 `compression-gzip` 特性的 `tower-http`，然后用 `layer` 包装该层：

```rust
use laravel::http::layer;
use tower_http::compression::CompressionLayer;

.with_middleware(|middleware, _| {
    middleware.append(layer(CompressionLayer::new()));
})
```

要移除以这种方式添加的层，请写出该层的类型，例如 `middleware.remove::<CompressionLayer>()`。
