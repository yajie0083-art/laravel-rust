# URL 生成

- [简介](#introduction)
- [配置](#configuration)
- [路由的 URL](#urls-for-routes)
    - [路由参数](#route-parameters)
    - [域名参数](#domain-parameters)
    - [模型与自定义类型](#models-and-your-own-types)
- [路径的 URL](#urls-for-paths)
    - [扩展包资源](#package-assets)
- [当前 URL](#the-current-url)
- [签名 URL](#signed-urls)
    - [验证签名路由请求](#validating-signed-route-requests)
    - [响应无效的签名路由](#responding-to-invalid-signed-routes)

<a name="introduction"></a>
## 简介

`laravel::url` 模块提供了一些辅助函数，用于生成指向应用路由、路径和扩展包资源的绝对 URL。例如，当你构建一个链接到文章评论的 API 响应，或者给客户发送包含退订链接的邮件时，`laravel::url` 会用正确的协议和主机构建完整 URL。

你也可以生成签名 URL，保护路由参数和查询参数不被篡改，或者让它们在过一段时间后自动过期。

<a name="configuration"></a>
## 配置

在处理 HTTP 请求期间，生成的 URL 使用请求到达时的协议和主机。在请求之外（例如在[队列任务](/rust/docs/queues)或[控制台命令](/rust/docs/console)中），Laravel 会改用 `APP_URL` 环境变量。在生产环境中，请务必把 `APP_URL` 设为应用的公开 URL，以免后台任务发出的链接指向 `http://localhost`：

```ini
APP_URL=https://example.com
```

<a name="urls-for-routes"></a>
## 路由的 URL

把路由的处理器函数传给 `route!`（[prelude](/rust/docs/prelude) 中提供），就能为应用中的任何路由生成 URL。由于链接直接引用处理器，你一旦修改路由的 URI，所有生成的 URL 都会自动更新；而重命名或删除处理器会产生编译期错误，而不是断链。

例如，假设某个路由注册为 `route.get("/users/{user}", users::show)`，你可以这样为用户 `1` 生成 URL：

```rust
use laravel::prelude::*;

let url = route!(users::show, 1)?; // "http://example.com/users/1"
```

`route!` 返回 `laravel::Result`，因为该处理器可能并未注册到任何路由上，或者缺少必需的参数。在处理器中，`?` 会把这种失败变成[错误](/rust/docs/errors)响应。当你需要函数而不是宏时（例如在泛型代码中），请直接调用 `url::route(handler, params)`。

在模板中，请改为以字符串形式传入处理器的路径，例如 `{{ route("users::show", user) }}`。想了解更多关于在视图中生成链接的内容，请查看模板指南中 [URL](/rust/docs/templates#urls) 一节。如果你想在处理器中把用户重定向到某个路由，请返回 [`redirect!`](/rust/docs/responses#redirecting-to-routes)，它接受相同的参数。

<a name="route-parameters"></a>
### 路由参数

路由没有参数时，只传处理器即可。对于带 `{placeholders}` 的路由，请按顺序传位置参数：

```rust
route!(home::show)?;           // "http://example.com"
route!(users::show, 1)?;       // "http://example.com/users/1"
route!(comments::show, 1, 2)?; // "http://example.com/posts/1/comments/2"
```

你也可以用 `key = value` 按名称传参数。具名参数可以在同一次调用中混用模型、数字和字符串；任何不匹配路由占位符的具名参数都会追加到 URL 的查询字符串中：

```rust
// "http://example.com/users?page=2"
route!(users::index, page = 2)?;

// "http://example.com/users/1?tab=posts"
route!(users::show, user = 1, tab = "posts")?;
```

对于不是 Rust 标识符的查询参数名，请给键加引号，例如 `route!(users::index, "utm-source" = "newsletter")?`。

要省略末尾的[可选参数](/rust/docs/routing#optional-parameters)，可以不传，或者传 `None`。传 `None` 可以让你把处理器收到的 `Option` 值直接转发给 `route!`。对于 `/archive/{year?}/{month?}` 这样的路由：

```rust
route!(archive::show)?;                 // "http://example.com/archive"
route!(archive::show, 2026, 10)?;       // "http://example.com/archive/2026/10"
route!(archive::show, 2026, None::<u8>)?; // "http://example.com/archive/2026"
```

<a name="domain-parameters"></a>
### 域名参数

当路由定义在[域名组](/rust/docs/routing#domain-routing)内时，`route!` 会用该域名构建 URL 的主机。你必须始终显式传入域名参数，因为 Laravel 绝不会从当前请求推断它们。位置参数会先填充域名的占位符，然后才填充路径的占位符。

例如，假设 `{account}.example.com` 组内有一个 `/users/{user}` 路由：

```rust
// "http://acme.example.com/users/42"
route!(users::show, "acme", 42)?;

// "http://acme.example.com/users/42"
route!(users::show, account = "acme", user = 42)?;
```

<a name="models-and-your-own-types"></a>
### 模型与自定义类型

由于你经常需要为[模型](/rust/docs/models)生成链接，可以把模型本身的引用作为路由参数传入。Laravel 会自动提取模型的主键、它自定义的 `route_key`，或者路由占位符中指定的具体列（例如 `{post:slug}` 中的 `slug`）。

例如，下面这个 API 处理器返回一篇文章以及它评论的 URL：

```rust
use laravel::prelude::*;
use serde_json::{Value, json};

use crate::models::Post;

pub async fn show(post: Post) -> laravel::Result<Json<Value>> {
    Ok(Json(json!({
        "title": post.title,
        // "http://example.com/posts/42/comments"
        "comments_url": route!(comments::index, &post)?,
    })))
}
```

字符串、整数、UUID 和 ULID 都可以直接作为路由参数使用。如果你想传入自己的自定义类型（例如枚举），请实现 `RouteParam` trait：

```rust
use laravel::prelude::*;
use laravel::url::RouteParam;

pub enum Category {
    Engineering,
    Design,
    Product,
}

impl RouteParam for Category {
    fn to_route_param(&self) -> String {
        match self {
            Self::Engineering => "engineering",
            Self::Design => "design",
            Self::Product => "product",
        }
        .to_owned()
    }
}

// "http://example.com/articles/engineering"
let url = route!(articles::by_category, Category::Engineering)?;
```

<a name="urls-for-paths"></a>
## 路径的 URL

有时你需要为没有对应路由处理器的路径生成绝对 URL，例如 `public` 目录中的静态文件。把路径传给 `url::to`，Laravel 会在前面加上应用的协议和主机。如果你传入 `https://laravel.com` 这样的完整 URL，`url::to` 会原样返回：

```rust
use laravel::url;

let url = url::to("/about"); // "http://example.com/about"
```

<a name="package-assets"></a>
### 扩展包资源

[扩展包](/rust/docs/packages#assets)可以自行提供 CSS、JavaScript 和图片。要为其中某个文件生成 URL，请调用 `url::vendor_asset`，传入包的资源命名空间和文件路径。Laravel 会把文件的哈希追加到查询字符串中，这样文件一旦变化，浏览器就会自动获取最新副本：

```rust
// "http://example.com/vendor/inspire/inspire.css?id=34b6aba934cd2bfe"
let url = url::vendor_asset("inspire", "inspire.css");
```

<a name="the-current-url"></a>
## 当前 URL

要在处理器中读取当前请求的 URL，请在 `Request` 上调用 `url` 或 `full_url`。要读取用户上次访问的页面，请在[会话](/rust/docs/session)上调用 `previous_url`：

```rust
use laravel::prelude::*;

pub async fn show(request: Request) -> laravel::Result<String> {
    let current = request.url();                       // "http://example.com/users"
    let with_query = request.full_url();               // "http://example.com/users?page=2"
    let previous = request.session()?.previous_url();  // Some("http://example.com/dashboard")

    // ...
}
```

想了解更多关于构建指向当前页面的链接（添加或移除查询参数）的内容，请查看请求指南中[请求路径、主机与方法](/rust/docs/requests#request-path-host-and-method)一节。

<a name="signed-urls"></a>
## 签名 URL

有些链接会代表用户执行操作，而不要求用户登录，例如邮件简报中的退订链接。由于该路由是公开可访问的，你需要验证没有人篡改 URL 中的用户 ID 或其他参数。签名 URL 会在查询字符串末尾追加一个加密的 `signature` 哈希，这样 Laravel 就能检测出 URL 的任何部分是否被修改过。

要创建指向某个路由的签名 URL，请调用 `url::signed_route`，它接受的参数与 `url::route` 相同：

```rust
use laravel::url;

// "http://example.com/unsubscribe/1?signature=…"
let url = url::signed_route(newsletter::unsubscribe, 1)?;
```

如果链接应该在一段时间后过期（例如临时的发票下载），请使用 `url::temporary_signed_route`。传入从现在开始计算的时长（例如 `30.minutes()`），或者传入链接失效的具体[时刻](/rust/docs/time)：

```rust
use laravel::prelude::*;
use laravel::url;

let url = url::temporary_signed_route(invoices::download, 30.minutes(), 42)?;
```

Laravel 使用应用的 `APP_KEY` 对 URL 签名，因此如果 `APP_KEY` 未设置，签名会失败。签名 URL 还保留了 `signature` 和 `expires` 这两个查询参数，请避免在自己的路由参数或查询参数中使用这些名称。

<a name="validating-signed-route-requests"></a>
### 验证签名路由请求

要拒绝没有有效签名的请求，请在路由文件中为路由指定 `ValidateSignature` [中间件](/rust/docs/middleware#assigning-middleware-to-routes)。当签名缺失、无效或已过期时，它会返回 `403`：

```rust
use laravel::http::middleware::ValidateSignature;

route
    .get("/unsubscribe/{user}", newsletter::unsubscribe)
    .middleware(ValidateSignature);
```

如果你更想在处理器中手动验证签名，请在 `Request` 上调用 `has_valid_signature`：

```rust
use laravel::prelude::*;

pub async fn unsubscribe(request: Request) -> laravel::Result<Redirect> {
    laravel::abort_unless(request.has_valid_signature(), 403)?;

    // 退订该用户...

    Ok(Redirect::to("/"))
}
```

> [!WARNING]
> 签名覆盖的是 URL，而不是请求体。请从路由参数中读取受签名保护的值，或者用 [`Query<T>`](/rust/docs/requests#query-string-input) 或 `request.query()` 从查询字符串中读取，绝不要从 `Valid<T>` 或 `request.parse()` 中读取。

有些邮件服务商会自动在发出的邮件链接后追加跟踪参数（例如 `utm_source`），这会使签名失效。要允许单个路由上出现特定的查询参数，请把它们传给 `ValidateSignature::ignore(...)`：

```rust
route
    .get("/unsubscribe/{user}", newsletter::unsubscribe)
    .middleware(ValidateSignature::ignore(["utm_source", "utm_campaign"]));
```

要在应用中所有签名 URL 上忽略跟踪参数，请改在 `APP_SIGNED_URL_IGNORE` 环境变量中列出它们。`request.has_valid_signature()` 同样会忽略这些参数：

```ini
APP_SIGNED_URL_IGNORE=utm_source,utm_campaign,fbclid
```

由于被忽略的参数不在签名覆盖范围内，任何人都可以修改它们，因此绝不要信任它们的值。

如果你的应用运行在终止 TLS 的负载均衡器之后，请[信任该负载均衡器](/rust/docs/middleware#trusting-proxies)。否则每个请求看起来都是通过 `http` 到达的，而为 `https` 签名的 URL 就会通不过签名校验。

<a name="responding-to-invalid-signed-routes"></a>
### 响应无效的签名路由

当有人打开已过期或被修改过的签名链接时，Laravel 会返回一个通用的 `403` 错误页面。底层的错误是 `InvalidSignature`，它区分了两种情况：`InvalidSignature::Expired` 表示临时链接已过期，`InvalidSignature::Incorrect` 表示签名缺失或无效。

要渲染自定义响应（例如在链接过期时提供重新发送新链接的选项），请在 `src/app.rs` 中注册一个错误[渲染器](/rust/docs/errors#rendering-errors)：

```rust
use laravel::url::InvalidSignature;

.with_errors(|errors, _| {
    errors.render(|invalid: &InvalidSignature, _request, status| {
        if *invalid == InvalidSignature::Expired {
            return Some((status, "This link has expired. Please request a new one."));
        }

        None
    });
})
```
