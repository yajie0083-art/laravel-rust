# CSRF 防护

- [简介](#introduction)
- [Laravel 如何保护你的应用](#how-laravel-protects-your-application)
- [发送令牌](#sending-the-token)
    - [表单](#forms)
    - [JavaScript 与 Inertia](#javascript-and-inertia)
- [将 URI 排除在防护之外](#excluding-uris-from-protection)
- [接受来自子域名的请求](#accepting-requests-from-subdomains)

<a name="introduction"></a>
## 简介

跨站请求伪造（CSRF）是一种攻击：另一个网站让已登录用户的浏览器向你的应用发送请求。例如，假设你的应用有一个 `/user/email` 路由，接受 `POST` 请求来修改用户的邮箱地址。如果没有防护，恶意网站可以放一个表单，把攻击者自己的邮箱地址提交到该路由，并在页面加载时立刻提交：

```html
<form action="https://your-application.com/user/email" method="POST">
    <input type="email" name="email" value="malicious-email@example.com">
</form>

<script>
    document.forms[0].submit();
</script>
```

用户的浏览器会随请求一起发送他们的会话 Cookie。因此，如果攻击者把你的某个用户引诱到那个页面，你的应用就会把该用户的邮箱地址改成攻击者的。

Laravel 默认会保护你的应用免受这类请求的侵害。`web` [中间件组](/rust/docs/middleware#middleware-groups)包含一个中间件，它会检查除 `GET`、`HEAD` 和 `OPTIONS` 之外的每个请求。由于这三种方法从不检查，请确保响应它们的路由不会修改任何数据。

<a name="how-laravel-protects-your-application"></a>
## Laravel 如何保护你的应用

`web` 组中的 `PreventRequestForgery` 中间件分两步检查每个请求：

1. 如果浏览器的 `Sec-Fetch-Site` 响应头表明请求来自应用自身的源，中间件就放行。现代浏览器会通过 HTTPS 发送这个响应头，因此这一步几乎覆盖了来自你自己页面的所有请求。
2. 否则，请求必须携带用户[会话](/rust/docs/session)中存储的 CSRF 令牌。如果令牌缺失或不匹配，中间件会以 `419` 响应拒绝该请求。

其他站点无法读取你用户的令牌，因此无法伪造携带该令牌的请求。Laravel 还会在用户每次登录或退出时更换令牌。

如果你的应用使用 [Inertia](/rust/docs/inertia)，你可以把用户带回到他们的表单并显示一条消息，而不是给他们看 `419` 页面。想了解更多，请查看 Inertia 指南中[过期页面](/rust/docs/inertia#expired-pages)一节。

<a name="sending-the-token"></a>
## 发送令牌

来自你自己页面的大多数请求都能通过 `Sec-Fetch-Site` 检查，因此 `PreventRequestForgery` 根本不需要查看它们的 CSRF 令牌。不过，旧版浏览器不会发送 `Sec-Fetch-Site` 响应头，而且没有浏览器会在纯 HTTP 上发送它，因此这些请求必须改为携带令牌。为了确保每个请求都能正常工作，请从所有表单和 JavaScript 请求中发送 CSRF 令牌。

<a name="forms"></a>
### 表单

HTML 表单会在隐藏的 `_token` 字段中发送令牌。你不需要自己写这个字段。在[视图](/rust/docs/templates#forms-and-csrf)中，在表单内调用 `csrf_field()`，Laravel 就会用当前令牌渲染这个隐藏字段：

```html
<form method="POST" action="/profile">
    {{ csrf_field() }}

    <!-- 渲染出 <input type="hidden" name="_token" value="..."> -->
</form>
```

<a name="javascript-and-inertia"></a>
### JavaScript 与 Inertia

JavaScript 请求通常不需要额外处理。对于 `web` 组中路由返回的每个响应，`PreventRequestForgery` 中间件都会把 CSRF 令牌放进 `XSRF-TOKEN` Cookie 中。Axios 这类 HTTP 客户端以及 [Inertia](/rust/docs/inertia) 客户端会读取该 Cookie，并自动把它的值通过 `X-XSRF-TOKEN` 请求头发送回来。

有些客户端（例如浏览器内置的 `fetch`）不会读取该 Cookie。对于这些客户端，请改为在 `X-CSRF-TOKEN` 请求头中发送令牌。首先，用 `csrf_token()` 在布局视图的 `<meta>` 标签中渲染令牌：

```html
<meta name="csrf-token" content="{{ csrf_token() }}">
```

然后，每次发送请求时都读取该标签，而不是在页面加载时只读一次，因为用户登录时令牌会变化：

```js
fetch("/messages", {
    method: "POST",
    headers: {
        "Content-Type": "application/json",
        "X-CSRF-TOKEN": document.querySelector('meta[name="csrf-token"]').content,
    },
    body: JSON.stringify({ body: "Hello!" }),
});
```

<a name="excluding-uris-from-protection"></a>
## 将 URI 排除在防护之外

有时你可能需要把少数 URI 排除在 CSRF 防护之外。例如，如果你用 Stripe 处理支付并使用它的 webhook，Stripe 的服务器会直接向你的应用发送 POST 请求，而 Stripe 无从得知你用户的 CSRF 令牌。在适用的情况下，请改用提供方发送的签名来验证这些请求。

Webhook 很少需要会话，所以通常最好把它放在 `src/routes/api.rs`，那里不受 CSRF 防护覆盖。如果你想把 webhook 留在 `src/routes/web.rs`，也可以把它从 `PreventRequestForgery` 中排除。

要一次排除多个 URI（例如所有 webhook 路由），请在 `src/app.rs` 中把 `PreventRequestForgery` 中间件替换为列出了要跳过 URI 的版本。`*` 匹配 URI 的任意部分，因此 `stripe/*` 会排除 `/stripe/webhook`、`/stripe/refunds` 以及 `/stripe` 下的其他所有 URI：

```rust
use laravel::http::middleware::PreventRequestForgery;

.with_middleware(|middleware, _| {
    middleware.replace(
        PreventRequestForgery::new().except(["stripe/*", "webhooks/*"]),
    );
})
```

要排除单个路由，你也可以在路由文件中对该路由的定义调用 `without_middleware`。这样排除配置就紧挨着它所适用的路由：

```rust
use laravel::http::middleware::PreventRequestForgery;

route
    .post("/stripe/webhook", webhooks::stripe)
    .without_middleware::<PreventRequestForgery>();
```

<a name="accepting-requests-from-subdomains"></a>
## 接受来自子域名的请求

有些应用跨越多个子域名，彼此之间会互相发送 POST 请求。例如，`dashboard.example.com` 上的页面可能会把表单提交到 `example.com`。浏览器会把该请求标记为来自同一站点，而非同一源，因此 `PreventRequestForgery` 会检查它的 CSRF 令牌。要让来自其他子域名的请求无需令牌即可通过，请在 `src/app.rs` 中把该中间件替换为调用 `allow_same_site` 的版本：

```rust
use laravel::http::middleware::PreventRequestForgery;

.with_middleware(|middleware, _| {
    middleware.replace(PreventRequestForgery::new().allow_same_site());
})
```
