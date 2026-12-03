# Cookie

- [简介](#introduction)
- [读取 Cookie](#reading-cookies)
- [发送 Cookie](#sending-cookies)
    - [Cookie 属性](#cookie-attributes)
    - [删除 Cookie](#deleting-cookies)
- [Cookie 与加密](#cookies-and-encryption)
    - [排除 Cookie 加密](#excluding-cookies-from-encryption)
- [测试](#testing)

<a name="introduction"></a>
## 简介

Cookie 让应用可以在访客的浏览器中存储小块数据，并在之后的请求中读回，比如他们偏好的颜色主题，或者是否关闭了产品导览。你从请求中读取传入的 Cookie，并把外发 Cookie 附加到处理器返回的响应上。每个 Cookie 都是一个标准的 `*http.Cookie`，`cookie` 包会用大多数 Cookie 需要的属性来构建它。

`web` 中间件组中的路由会自动加密并签名 Cookie，因此访客无法读取或篡改它们。`web` 组之外的路由，比如 `routes/api.go` 中的路由，发送的 Cookie 是未加密的。对于应该留在服务器上的数据，请改用[会话](/go/docs/session)。

<a name="reading-cookies"></a>
## 读取 Cookie

要从传入请求中读取 Cookie，请调用请求上的 `Cookie`。它返回 `*http.Cookie`；如果浏览器没有发送该 Cookie，则返回 `http.ErrNoCookie`：

```go
package settings

import "go.laravel.com/web"

func Show(r *web.Request) *web.Response {
	theme := "light"
	if c, err := r.Cookie("theme"); err == nil {
		theme = c.Value
	}

	return web.Text("Your theme is " + theme)
}
```

在 `web` 中间件组的路由上，`c.Value` 自动就是解密后的值。如果客户端修改了 Cookie 的值导致解密失败，`r.Cookie` 会返回 `http.ErrNoCookie`。要读取请求发送的所有 Cookie，请调用 `r.Cookies`。

<a name="sending-cookies"></a>
## 发送 Cookie

要把 Cookie 附加到外发响应上，请调用 `WithCookie`。给 `cookie.New` 传入 Cookie 的名称、值以及以 [`time.Duration`](/go/docs/time#lengths-of-time) 表示的生命周期，比如 `30*24*time.Hour`：

```go
package settings

import (
	"time"

	"go.laravel.com/cookie"
	"go.laravel.com/web"
)

func Update(r *web.Request) *web.Response {
	return web.Text("Saved").WithCookie(cookie.New("theme", "dark", 30*24*time.Hour))
}
```

每个响应都支持 `WithCookie`，包括重定向、视图和 JSON。例如，一个在更新设置后重定向的处理器可以直接把 Cookie 附加到重定向上：

```go
func Update(r *web.Request) *web.Response {
	return web.Redirect("/settings").WithCookie(cookie.New("theme", "dark", 30*24*time.Hour))
}
```

附加 Cookie 会替换响应上任何名称、路径和域名都相同的现有 Cookie。[中间件](/go/docs/middleware#middleware-and-responses)也可以把 Cookie 附加到 `next` 返回的响应上。

<a name="cookie-attributes"></a>
### Cookie 属性

要让 Cookie 只在访客关闭浏览器之前有效，请用 `cookie.Session` 构建它，或给 `cookie.New` 传入 `0` 作为生命周期。要让 Cookie 保留到浏览器允许的最长时间，请使用 `cookie.Forever`。每个 `cookie` 函数都返回标准的 `*http.Cookie`，因此你可以通过设置字段来自定义任何其他属性：

```go
package settings

import (
	"net/http"
	"time"

	"go.laravel.com/cookie"
	"go.laravel.com/web"
)

func Update(r *web.Request) *web.Response {
	embed := cookie.Session("embed", "1")
	embed.SameSite = http.SameSiteNoneMode
	embed.Secure = true

	return web.Text("Saved").
		WithCookie(cookie.New("theme", "dark", 30*24*time.Hour)).
		WithCookie(cookie.Forever("cookie_consent", "accepted")).
		WithCookie(embed)
}
```

| 函数或字段 | 属性 | 作用 |
| --- | --- | --- |
| `cookie.New(name, value, lifetime)` | `Max-Age` | 让 Cookie 保留这么久。传 `0` 表示会话 Cookie。 |
| `cookie.Session(name, value)` | | 让 Cookie 保留到访客关闭浏览器。 |
| `cookie.Forever(name, value)` | `Max-Age` | 让 Cookie 保留 400 天，这是浏览器允许的最长时间。 |
| `Expires` | `Expires` | 让 Cookie 保留到某个时间，比如 `date.EndOfDay(date.Now(r))`。 |
| `Path`、`Domain` | `Path`、`Domain` | 浏览器发送 Cookie 的位置。 |
| `Secure` | `Secure` | 仅通过 HTTPS 发送 Cookie。 |
| `HttpOnly` | `HttpOnly` | 对 JavaScript 隐藏 Cookie。设为 `false` 可让脚本读取它。 |
| `SameSite` | `SameSite` | 浏览器是否在来自其他站点的请求中发送 Cookie：`http.SameSiteLaxMode`、`http.SameSiteStrictMode` 或 `http.SameSiteNoneMode`。 |

除非你自己设置，否则 Cookie 会继承[会话配置](/go/docs/session#configuration)中的 `Path`、`Domain`、`Secure` 和 `SameSite` 默认值，而 `cookie` 函数会启用 `HttpOnly`。这些默认值对大多数 Cookie 来说都是安全的，因此你通常只需要选择生命周期。

<a name="deleting-cookies"></a>
### 删除 Cookie

要从浏览器中移除 Cookie，请调用响应上的 `WithoutCookie`。Laravel 会发送一个已过期的 Cookie 来代替它，浏览器会将其删除：

```go
func Dismiss(r *web.Request) *web.Response {
	return web.Text("Dismissed").WithoutCookie("tour")
}
```

如果 Cookie 最初是用自定义路径或域名设置的，那么只有当删除用的 Cookie 指定相同的路径和域名时，浏览器才会删除它。这种情况下，请用 `cookie.Forget` 构建删除用的 Cookie，设置那些字段，然后用 `WithCookie` 附加它：

```go
tour := cookie.Forget("tour")
tour.Path = "/admin"

return web.Text("Dismissed").WithCookie(tour)
```

<a name="cookies-and-encryption"></a>
## Cookie 与加密

`EncryptCookies` 中间件在 `web` [中间件组](/go/docs/middleware#middleware-groups)中最先运行，并使用应用的[加密密钥](/go/docs/encryption#configuration)加密每个外发 Cookie。当浏览器在之后的请求中把这些 Cookie 发回来时，`EncryptCookies` 会在处理器运行之前解密它们。如果某个 Cookie 因为访客篡改而无法解密，`EncryptCookies` 会丢弃它，`r.Cookie` 会返回 `http.ErrNoCookie`，就像浏览器没有发送它一样。

> [!WARNING]
> `EncryptCookies` 只加密经过它返回的响应上的 Cookie。运行在 `web` 组之外的中间件，比如全局中间件，发送的 Cookie 是未加密的。

<a name="excluding-cookies-from-encryption"></a>
### 排除 Cookie 加密

有时 JavaScript 或另一个应用需要读取某个 Cookie，比如在页面渲染前应用访客颜色主题的脚本。要把特定 Cookie 排除在加密之外，请在 `bootstrap/app.go` 的 [`Middleware` 选项](/go/docs/middleware#customizing-the-defaults)中替换 `EncryptCookies`：

```go
import (
	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/middleware"
)

Middleware: func(m *laravel.Middleware, cfg *config.Config) {
	m.Replace(middleware.EncryptCookies{Except: []string{"theme"}})
},
```

为了让 JavaScript 能在浏览器中读取该 Cookie，在构建它时还要清除其 `HttpOnly` 字段：

```go
theme := cookie.Forever("theme", "dark")
theme.HttpOnly = false

return web.Text("Saved").WithCookie(theme)
```

> [!WARNING]
> 只排除不包含敏感数据的 Cookie。访客可以读取和修改未加密的 Cookie，因此始终要把它视为不可信的输入。

<a name="testing"></a>
## 测试

在测试中，用测试客户端的 `WithCookie` 发送传入的 Cookie，用 `AssertCookie` 和 `AssertCookieExpired` 断言外发 Cookie。两者都使用普通值，因此你不需要自己加密或解密 Cookie：

```go
package feature_test

import (
	"testing"

	"app/tests"
)

func TestTheThemeCanBeChanged(t *testing.T) {
	client := tests.New(t)

	client.WithCookie("theme", "dark").Get("/").AssertSee("Your theme is dark")

	client.Post("/theme", nil).AssertCookie("theme", "dark")

	client.Post("/tour/dismiss", nil).AssertCookieExpired("tour")
}
```

要了解更多关于测试客户端如何把一个响应中的 Cookie 带到下一个请求，请查看测试指南中 [Cookie 与会话](/go/docs/testing#cookies-and-sessions)一节。
