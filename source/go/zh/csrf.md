# CSRF 防护

- [简介](#introduction)
- [Laravel 如何保护你的应用](#how-laravel-protects-your-application)
- [发送令牌](#sending-the-token)
    - [表单](#forms)
    - [JavaScript 与 Inertia](#javascript-and-inertia)
- [排除 URI 的防护](#excluding-uris-from-protection)
- [接受子域名的请求](#accepting-requests-from-subdomains)

<a name="introduction"></a>
## 简介

跨站请求伪造（CSRF）是一种攻击方式：另一个网站让已登录用户的浏览器向你的应用发送请求。例如，假设你的应用有一个 `/user/email` 路由，接受 `POST` 请求来修改用户的邮箱地址。如果没有防护，恶意站点可以放一个表单，把攻击者自己的邮箱地址提交到该路由，并在页面加载时立即提交：

```html
<form action="https://your-application.com/user/email" method="POST">
	<input type="email" name="email" value="malicious-email@example.com">
</form>

<script>
	document.forms[0].submit();
</script>
```

用户的浏览器会随请求一起发送他们的会话 Cookie。因此，如果攻击者诱使你的某个用户访问那个页面，你的应用就会把用户的邮箱地址改成攻击者的。

Laravel 默认保护你的应用免受这类请求的侵害。`web` [中间件组](/go/docs/middleware#middleware-groups)包含一个中间件，会检查除 `GET`、`HEAD` 和 `OPTIONS` 请求之外的每个请求。由于这三种方法从不被检查，请确保你响应它们的路由不会修改任何数据。

<a name="how-laravel-protects-your-application"></a>
## Laravel 如何保护你的应用

`web` 组中的 `ValidateCSRFToken` 中间件分两步检查每个请求：

1. 如果浏览器的 `Sec-Fetch-Site` 请求头表明请求来自应用自身的源，中间件就放行该请求。现代浏览器会通过 HTTPS 发送这个请求头，因此这一步覆盖了来自你自己页面的几乎每个请求。
2. 否则，请求必须携带存储在用户[会话](/go/docs/session)中的 CSRF 令牌。如果令牌缺失或不匹配，中间件会以 `419` 响应拒绝该请求。

其他站点无法读取你的用户的令牌，因此无法伪造携带该令牌的请求。Laravel 还会在用户每次登录或退出登录时更换令牌。

如果你的应用使用 [Inertia](/go/docs/inertia)，你可以把用户送回他们的表单并显示一条消息，而不是向他们展示 `419` 页面。要了解更多，请查看 Inertia 指南中[页面过期](/go/docs/inertia#expired-pages)一节。

<a name="sending-the-token"></a>
## 发送令牌

来自你自己页面的大多数请求都能通过 `Sec-Fetch-Site` 检查，因此 `ValidateCSRFToken` 从不需要查看它们的 CSRF 令牌。然而，较旧的浏览器不发送 `Sec-Fetch-Site` 请求头，而任何浏览器都不会通过纯 HTTP 发送它，因此这些请求必须携带令牌。为了确保每个请求都能正常工作，请从所有表单和 JavaScript 请求中发送 CSRF 令牌。

<a name="forms"></a>
### 表单

HTML 表单会在隐藏的 `_token` 字段中发送令牌。你不需要自己编写这个字段。在[视图](/go/docs/templates#forms-and-csrf)中，在表单内调用 `csrfField`，Laravel 就会用当前令牌渲染隐藏字段：

```html
<form method="POST" action="/profile">
    {{csrfField}}

    <!-- 渲染 <input type="hidden" name="_token" value="..."> -->
</form>
```

<a name="javascript-and-inertia"></a>
### JavaScript 与 Inertia

JavaScript 请求通常不需要额外处理。对于 `web` 组中路由的每个响应，`ValidateCSRFToken` 中间件都会把 CSRF 令牌放入一个 `XSRF-TOKEN` Cookie。Axios 这类 HTTP 客户端以及 [Inertia](/go/docs/inertia) 客户端会读取该 Cookie，并自动把它的值放在 `X-XSRF-TOKEN` 请求头中发回。

有些客户端，比如浏览器内置的 `fetch`，不会读取该 Cookie。对于这些客户端，请改为在 `X-CSRF-TOKEN` 请求头中发送令牌。首先，用 `csrfToken` 在布局视图的 `<meta>` 标签中渲染令牌：

```html
<meta name="csrf-token" content="{{csrfToken}}">
```

然后，每次发送请求时都读取该标签，而不是在页面加载时只读取一次，因为用户登录时令牌会变化：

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
## 排除 URI 的防护

有时你可能需要把少数 URI 排除在 CSRF 防护之外。例如，如果你用 Stripe 处理支付并使用它的 webhook，Stripe 的服务器会直接向你的应用发送 POST 请求，而 Stripe 无法知道你的用户的 CSRF 令牌。在适用的情况下，请改用提供商发送的签名来验证这些请求。

webhook 很少需要会话，因此它通常最适合放在 `routes/api.go` 中，那里不受 CSRF 防护。如果你想保留 `routes/web.go` 中的 webhook，可以改为把它从 `ValidateCSRFToken` 中排除。

要一次排除多个 URI，比如所有 webhook 路由，请在 `bootstrap/app.go` 中用列出了要跳过的 URI 的中间件替换 `ValidateCSRFToken`。`*` 可匹配 URI 的任意部分，因此 `stripe/*` 会排除 `/stripe/webhook`、`/stripe/refunds` 以及 `/stripe` 下的其他所有 URI：

```go
import (
	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/middleware"
)

Middleware: func(m *laravel.Middleware, cfg *config.Config) {
	m.Replace(middleware.ValidateCSRFToken{Except: []string{"stripe/*", "webhooks/*"}})
},
```

要排除单个路由，你也可以在路由文件中链式调用该路由定义上的 `Without`。这样可以让排除规则紧挨着它适用的路由：

```go
import "go.laravel.com/middleware"

route.Post("/stripe/webhook", webhooks.Stripe).Without(middleware.ValidateCSRFToken{})
```

<a name="accepting-requests-from-subdomains"></a>
## 接受子域名的请求

有些应用横跨多个子域名，它们之间会互相发送 POST 请求。例如，`dashboard.example.com` 上的页面可能会向 `example.com` 提交表单。浏览器会把该请求标记为来自同一站点而不是同一源，因此 `ValidateCSRFToken` 会检查它的 CSRF 令牌。要让来自其他子域名的请求无需令牌即可通过，请在 `bootstrap/app.go` 中用设置了 `AllowSameSite` 的中间件替换该中间件：

```go
import (
	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/middleware"
)

Middleware: func(m *laravel.Middleware, cfg *config.Config) {
	m.Replace(middleware.ValidateCSRFToken{AllowSameSite: true})
},
```
