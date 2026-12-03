# Cookie

- [简介](#introduction)
- [读取 Cookie](#reading-cookies)
- [发送 Cookie](#sending-cookies)
    - [Cookie 属性](#cookie-attributes)
    - [删除 Cookie](#deleting-cookies)
- [Cookie 与加密](#cookies-and-encryption)
    - [将 Cookie 排除在加密之外](#excluding-cookies-from-encryption)
- [测试](#testing)

<a name="introduction"></a>
## 简介

Cookie 让应用可以在访客的浏览器中保存少量数据，并在之后的请求中读取它们，例如访客偏好的颜色主题，或者他们是否关闭了产品导览。你可以从 `Request` 中读取传入的 Cookie，并把要发送的 Cookie 附加到处理器返回的响应上。

`web` 中间件组中的路由会自动加密并签名 Cookie，因此访客无法读取或篡改它们。`web` 组之外的路由（例如 `src/routes/api.rs` 中的路由）发送的 Cookie 不加密。对于应当保存在服务器上的数据，请改用[会话](/rust/docs/session)。

<a name="reading-cookies"></a>
## 读取 Cookie

要从传入请求中读取 Cookie，请在 `Request` 上调用 `cookie`。它返回 `Option<String>`；如果浏览器没有发送该 Cookie，则返回 `None`：

```rust
use laravel::prelude::*;

pub async fn show(request: Request) -> String {
    let theme = request.cookie("theme").unwrap_or_else(|| "light".to_owned());

    format!("Your theme is {theme}")
}
```

在 `web` 中间件组的路由上，`request.cookie(...)` 会自动返回解密后的值。如果 Cookie 的值被客户端修改过并导致解密失败，`cookie` 会返回 `None`。

<a name="sending-cookies"></a>
## 发送 Cookie

要给即将发送的响应附加 Cookie，请调用 `with_cookie`。传入 `(name, value)` 元组会创建一个会话级 Cookie，它一直有效，直到用户关闭浏览器：

```rust
use laravel::prelude::*;

pub async fn update() -> Response {
    Response::new("Saved").with_cookie(("theme", "dark"))
}
```

所有响应类型都支持 `with_cookie`，包括重定向、视图和 `Json`。例如，更新设置后执行重定向的处理器可以直接把 Cookie 附加到 `Redirect` 上：

```rust
pub async fn update() -> Redirect {
    Redirect::to("/settings").with_cookie(("theme", "dark"))
}
```

附加 Cookie 会替换响应中名称、路径和域名都相同的现有 Cookie。[中间件](/rust/docs/middleware)也可以给 `next.run(request)` 返回的响应附加 Cookie。

<a name="cookie-attributes"></a>
### Cookie 属性

要给 Cookie 设置生命周期或自定义属性，请构建一个 `Cookie`，而不是传元组。生命周期以[时间跨度](/rust/docs/time)的形式传入，例如 `30.days()`：

```rust
use laravel::cookie::{Cookie, SameSite};
use laravel::prelude::*;

pub async fn update() -> Response {
    Response::new("Saved")
        .with_cookie(Cookie::new("theme", "dark").max_age(30.days()))
        .with_cookie(Cookie::new("cookie_consent", "accepted").forever())
        .with_cookie(Cookie::new("embed", "1").same_site(SameSite::None).secure(true))
}
```

| 方法 | 属性 | 作用 |
| --- | --- | --- |
| `max_age(span)` | `Max-Age` | 让 Cookie 保持这么久。 |
| `expires(time)` | `Expires` | 让 Cookie 一直保留到某个时间，例如 `laravel::now().end_of_day()?`。 |
| `forever()` | `Max-Age` | 让 Cookie 保留 400 天，这是浏览器允许的最长时间。 |
| `path(path)`, `domain(domain)` | `Path`, `Domain` | 浏览器把 Cookie 发送到哪个路径和域名。 |
| `secure(bool)` | `Secure` | 只通过 HTTPS 发送 Cookie。 |
| `http_only(bool)` | `HttpOnly` | 对 JavaScript 隐藏 Cookie。传 `false` 可让脚本读取它。 |
| `same_site(SameSite)` | `SameSite` | 浏览器是否在其他站点发起的请求中发送该 Cookie：`Lax`、`Strict` 或 `None`。 |

除非你覆盖它们，否则新 Cookie 会从[会话配置](/rust/docs/session#configuration)继承 `Path`、`Domain`、`Secure` 和 `SameSite` 的默认值，并启用 `HttpOnly`。这些默认值对大多数 Cookie 来说是安全的，因此你通常只需要设置生命周期。

<a name="deleting-cookies"></a>
### 删除 Cookie

要从浏览器中删除 Cookie，请在响应上调用 `without_cookie`。Laravel 会发送一个已过期的 Cookie 作为替代，让浏览器将其删除：

```rust
use laravel::prelude::*;

pub async fn dismiss() -> Response {
    Response::new("Dismissed").without_cookie("tour")
}
```

如果 Cookie 最初设置了自定义路径或域名，只有删除 Cookie 时指定相同的路径和域名，浏览器才会删除它。这种情况下，请传入带这些属性的 `Cookie`：

```rust
use laravel::cookie::Cookie;

Response::new("Dismissed").without_cookie(Cookie::new("tour", "").path("/admin"))
```

<a name="cookies-and-encryption"></a>
## Cookie 与加密

`EncryptCookies` 中间件在 `web` [中间件组](/rust/docs/middleware#middleware-groups)中最先运行，并使用应用的[加密密钥](/rust/docs/encryption#configuration)加密每个即将发送的 Cookie。当浏览器在后续请求中把这些 Cookie 发回来时，`EncryptCookies` 会在你的处理器运行之前解密它们。如果某个 Cookie 因为访客篡改而解密失败，`EncryptCookies` 会丢弃它，`request.cookie(...)` 返回 `None`。

> [!WARNING]
> `EncryptCookies` 只会加密那些回流经过它的响应上的 Cookie。在 `web` 组之外运行的中间件（例如全局中间件）发送的 Cookie 不会加密。

<a name="excluding-cookies-from-encryption"></a>
### 将 Cookie 排除在加密之外

有时 JavaScript 或其他应用需要读取某个 Cookie，例如在页面渲染前应用访客颜色主题的脚本。要把特定的 Cookie 排除在加密之外，请在 `src/app.rs` 的 `with_middleware` 中替换 `EncryptCookies`：

```rust
use laravel::cookie::EncryptCookies;
use laravel::prelude::*;

Application::configure()
    .with_middleware(|middleware, _| {
        middleware.replace(EncryptCookies::except(["theme"]));
    })
```

要让 JavaScript 能在浏览器中读取该 Cookie，附加它时还需要禁用 `HttpOnly`：

```rust
Response::new("Saved").with_cookie(Cookie::new("theme", "dark").http_only(false))
```

> [!WARNING]
> 只应排除不包含敏感数据的 Cookie。访客可以读取并修改未加密的 Cookie，因此始终要把它的值当作不可信输入。

<a name="testing"></a>
## 测试

在测试中，用 `cookie` 发送传入的 Cookie，并用 `assert_cookie` 和 `assert_cookie_expired` 断言即将发送的 Cookie。两者都使用明文值，因此你不需要自己加密或解密 Cookie：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_theme_can_be_changed(app: Application) {
    app.get("/").cookie("theme", "dark").await.assert_see("Your theme is dark");

    app.post("/theme").await.assert_cookie("theme", "dark");

    app.post("/tour/dismiss").await.assert_cookie_expired("tour");
}
```

想了解更多关于用 `with_cookies_from` 把一个响应中的 Cookie 带到下一次请求的内容，请查看测试指南中 [Cookie 与会话](/rust/docs/testing#cookies-and-sessions)一节。
