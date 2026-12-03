# 测试

- [简介](#introduction)
- [编写测试](#unit-and-application-tests)
    - [运行测试](#running-tests)
- [配置测试](#configuring-your-tests)
- [发起请求](#making-requests)
    - [自定义请求头](#customizing-request-headers)
    - [发送输入数据](#sending-input)
    - [上传文件](#uploading-files)
    - [Cookie 与会话](#cookies-and-sessions)
    - [以用户身份操作](#acting-as-a-user)
    - [跟随重定向](#following-redirects)
    - [重定向回原页面](#redirecting-back)
- [可用的断言](#available-assertions)
    - [状态断言](#status-assertions)
    - [重定向断言](#redirect-assertions)
    - [响应头与下载断言](#header-and-download-assertions)
    - [内容断言](#content-assertions)
    - [验证断言](#validation-assertions)
    - [直接检查响应](#inspecting-responses-directly)
- [测试 JSON API](#testing-json-apis)
    - [流式 JSON 断言](#fluent-json-assertions)
- [测试 Inertia 页面](#testing-inertia-pages)
- [测试视图](#testing-views)
- [测试 Head 元数据](#testing-head-metadata)
- [测试错误](#testing-errors)
- [测试数据库](#testing-the-database)
    - [刷新数据库](#refreshing-the-database)
    - [填充数据库](#seeding-the-database)
    - [数据库断言](#database-assertions)
- [伪造](#fakes)
- [替换服务](#swapping-services)
- [时间旅行](#time-travel)
- [不发送请求进行测试](#testing-without-requests)
- [测试控制台命令](#testing-console-commands)

<a name="introduction"></a>
## 简介

Laravel 在设计之初就考虑到了测试。你可以不绑定网络端口，直接让 HTTP 请求穿过应用完整的中间件、路由和处理器栈，然后用几行代码对返回的响应进行断言：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_application_returns_a_successful_response(app: Application) {
    app.get("/").await.assert_ok();
}
```

在这个测试中，`app.get("/")` 会通过完整的中间件、路由和错误处理管线分发一个 `GET` 请求，`assert_ok()` 则验证状态码为 `200`。像这样编写功能测试，可以在真实浏览器请求命中应用时，让路由、中间件和处理器一起接受检验。

`laravel::testing::prelude` 会导入 [prelude](/rust/docs/prelude) 中的全部内容，以及 `Application` 上的测试客户端 trait 和用于构建 JSON 载荷与断言的 `json!` 宏。

<a name="unit-and-application-tests"></a>
## 编写测试

把集成测试放在 `tests/` 目录中，并为每个测试函数标注 `#[laravel::test]`。测试的参数声明了它需要什么，因此不带参数的测试会作为轻量级单元测试运行，不会启动应用：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
fn titles_become_slugs() {
    assert_eq!("Laravel Is Here!".slug(), "laravel-is-here");
}
```

对于通用的值断言，请使用 Rust 内置的 `assert!`、`assert_eq!` 和 `assert_ne!` 宏：

```rust
assert!(user.is_admin);
assert!(!user.is_suspended);
assert_eq!(invoice.total, 12_000);
assert_ne!(user.email, "other@example.com");
```

`Application` 参数会为测试提供一个属于它自己的全新应用，[配置测试](#configuring-your-tests) 一节对此作了说明。整个测试都在应用内部运行，因此你可以直接调用 `crypt::encrypt_string` 或 `laravel::config()` 之类的函数。当你只需要这些函数时，请把参数命名为 `_app`：

```rust
use laravel::crypt;
use laravel::testing::prelude::*;

#[laravel::test]
fn secrets_can_be_decrypted(_app: Application) -> laravel::Result<()> {
    let payload = crypt::encrypt_string("secret")?;

    assert_eq!(crypt::decrypt_string(&payload)?, "secret");

    Ok(())
}
```

测试可以是 `async` 的，并返回 `Result`，这样就能使用 `?`。每个测试都运行在相互隔离的服务、时钟和记忆化值中，因此并发测试之间绝不会互相干扰。

<a name="running-tests"></a>
### 运行测试

用 Cargo 运行测试。要只运行其中一部分，请传入它们名称的一部分：

```shell
cargo test

cargo test invitations
```

Cargo 会并行运行测试，`cargo nextest run` 也同样可用。每个测试都在独立的应用中运行；当你启用 [`refresh_database`](#refreshing-the-database) 时，还会使用独立的数据库，因此测试之间永远不必互相等待。

<a name="configuring-your-tests"></a>
## 配置测试

应用测试会调用 `src/testing.rs` 中定义的 `app::testing::create`。它通过 `for_testing` 构建应用：加载 `.env` 文件（shell 中设置的变量优先），把 `APP_ENV` 设为 `testing`，并应用 `src/testing.rs` 中列出的测试覆盖项：

```rust
use laravel::Application;
use laravel::foundation::ApplicationBuilder;

pub fn create() -> Application {
    configure().create()
}

pub fn configure() -> ApplicationBuilder {
    crate::configure()
        .for_testing(env!("CARGO_MANIFEST_DIR"))
        .with_envs([
            ("APP_ENV", "testing"),
            ("APP_DEBUG", "true"),
            ("BCRYPT_ROUNDS", "4"),
            ("BROADCAST_CONNECTION", "discard"),
            ("CACHE_STORE", "memory"),
            ("FEATURE_STORE", "memory"),
            ("INERTIA_SSR", "false"),
            ("MAIL_MAILER", "log"),
            ("OTEL_SDK_DISABLED", "true"),
            ("QUEUE_CONNECTION", "sync"),
            ("SESSION_DRIVER", "memory"),
            ("SMS_SENDER", "log"),
            ("WORKFLOW_STORE", "memory"),
        ])
        .refresh_database()
}
```

`.env` 中任何未在 `src/testing.rs` 里覆盖的变量，例如 `DATABASE_URL` 或应用自己的 API 密钥，都会照常生效。如果 `.env` 中的变量缺失或为空，例如没有 `.env` 文件的 CI 环境中的 `APP_KEY`，`for_testing` 会填入一个新的 `APP_KEY`，并采用上面那些快速的内存回退方案，让测试仍能运行。

要为所有测试更改变量，请在 `src/testing.rs` 的 `with_envs` 中新增或修改条目。如果希望某个 `.env` 值代替上面的覆盖项生效，例如针对 `.env` 中配置的 Redis 缓存进行测试，请从 `with_envs` 中删除对应行。

在 `testing` 环境中，每个任务都会进入默认的队列连接，即使是自己指定了连接的任务也一样，因此排队的工作会在测试期间执行。

你也可以在项目根目录创建 `.env.testing` 文件。当 `.env.testing` 存在时，`for_testing` 会读取它而不是 `.env`，而 `src/testing.rs` 中的覆盖项仍会在其之上生效。

如果只想为部分测试覆盖变量，可以编写一个从 `app::testing::configure()` 开始、链式调用 `with_env` 或 `with_envs` 并返回 `Application` 的函数，然后在测试属性中指定它：

```rust
use laravel::testing::prelude::*;

fn app_in_euros() -> Application {
    app::testing::configure().with_env("BILLING_CURRENCY", "eur").create()
}

#[laravel::test(app = app_in_euros)]
async fn prices_are_shown_in_euros(app: Application) {
    app.get("/pricing").await.assert_see("€");
}
```

指定了应用工厂的测试，即使不带参数，也仍然运行在该应用内部；因此当它只调用 `laravel::config()` 之类的函数时，可以省略这个参数。

<a name="making-requests"></a>
## 发起请求

在测试中，通过对 `app` 调用 `get`、`post`、`put`、`patch` 或 `delete` 并 await 请求来发送 HTTP 请求。请求会返回 `TestResponse`，以便链式调用[断言](#available-assertions)：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn posts_are_listed(app: Application) {
    app.get("/posts").await.assert_ok().assert_see("Posts");
}
```

请求会从 `127.0.0.1` 发往 `APP_URL` 中配置的主机，测试客户端会自动把它们标记为同源请求，因此 [CSRF 防护](/rust/docs/csrf) 会放行。

<a name="customizing-request-headers"></a>
### 自定义请求头

用 `header` 为测试请求附加自定义请求头：

```rust
app.get("/users")
    .header("accept", "application/json")
    .header("accept-language", "fr")
    .await
    .assert_ok();
```

要使用 bearer 令牌认证 API 请求，请调用 `token`，它会设置 `Authorization` 请求头：

```rust
app.get("/api/me").token("my-api-token").await.assert_ok();
```

要模拟来自特定 IP 地址的请求，例如测试[可信代理](/rust/docs/middleware#trusting-proxies)或[速率限制](/rust/docs/rate-limiting#testing)时，请调用 `with_ip`：

```rust
app.post("/login").with_ip([203, 0, 113, 7]).await.assert_redirect();
```

<a name="sending-input"></a>
### 发送输入数据

用 `form` 像浏览器一样向 Web 和 [Inertia](/rust/docs/inertia) 路由提交表单字段（验证失败时会携带错误重定向回原页面），或用 `json` 把 JSON 载荷发送到 API 端点，并带上 `Accept: application/json` 请求头：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn users_can_sign_up(app: Application) {
    app.post("/sign-up")
        .form([
            ("name", "Taylor"),
            ("email", "taylor@laravel.com"),
            ("password", "secret123"),
            ("password_confirmation", "secret123"),
        ])
        .await
        .assert_redirect_to("/dashboard");

    app.post("/api/users")
        .json(json!({ "name": "Abigail", "email": "abigail@laravel.com" }))
        .await
        .assert_created();
}
```

要原样发送原始请求体，例如签名过的 webhook 载荷，请使用 `body`，并用 `header` 指定内容类型：

```rust
app.post("/webhooks/stripe")
    .header("content-type", "application/json")
    .body(r#"{"type": "invoice.paid"}"#)
    .await
    .assert_ok();
```

<a name="uploading-files"></a>
### 上传文件

要测试文件上传，请把 [`Attachment`](/rust/docs/http-client#attaching-files) 传给 `attach`，它会将请求编码为 multipart 表单，并与任何 `form` 字段一起发送。`Attachment::from_path` 会相对于应用的基础路径读取夹具文件：

```rust
use laravel::http::client::Attachment;

app.post("/avatar")
    .attach("avatar", Attachment::from_path("tests/fixtures/taylor.png"))
    .form([("name", "Taylor")])
    .await
    .assert_ok();
```

对于测试期间就地创建的文件，请使用 `Attachment::from_data(bytes, "taylor.png")`。

要在不把夹具文件提交到仓库的情况下测试文件大小限制或图片上传，请使用 `Attachment::fake(name, kilobytes)` 或 `Attachment::fake_image(name, width, height)`（后者会生成一张有效的 PNG）：

```rust
app.post("/avatar")
    .attach("avatar", Attachment::fake_image("taylor.png", 640, 480))
    .await
    .assert_ok();

app.post("/documents")
    .attach("document", Attachment::fake("report.pdf", 6_000))
    .await
    .assert_invalid(&["document"]);
```

由于 `Attachment::fake` 会用零字节填充文件，检查文件内容的验证规则（例如 `image` 或 `mimes`）会拒绝它。

<a name="cookies-and-sessions"></a>
### Cookie 与会话

每个测试请求都从一个空的 Cookie 容器开始。要把某个响应中的 Cookie（包括会话 Cookie）带到后续请求中，请把第一个响应传给 `with_cookies_from`：

```rust
let first = app.post("/settings/theme").form([("theme", "dark")]).await;

app.get("/settings")
    .with_cookies_from(&first)
    .await
    .assert_see("Dark theme");
```

用 `with_session` 在请求运行前预置会话数据，用 `assert_session_has` 或 `assert_session_missing` 验证处理器存入或闪存的内容：

```rust
app.post("/checkout")
    .with_session(json!({ "coupon": "WELCOME10" }))
    .await
    .assert_redirect_to("/orders")
    .assert_session_has("status", "Order placed!")
    .assert_session_missing("coupon");
```

会话键支持 `settings.theme` 这样的点号表示法。用 `assert_session_present` 只检查键是否存在，或用 `assert_session_where` 通过闭包检查反序列化后的会话值：

```rust
app.post("/cart")
    .form([("product", "7")])
    .await
    .assert_session_present("cart")
    .assert_session_where("cart", |cart: Vec<u64>| cart.contains(&7));
```

会话辅助方法只对运行了会话中间件的路由生效（例如 `web` 分组中的路由）。

要在请求中发送 Cookie，请把它的明文值传给 `cookie(name, value)`。Laravel 会自动处理 Cookie 加密，因此无论该路由是否运行 [`EncryptCookies`](/rust/docs/cookies)，处理器都能收到这个值。在响应上，可以用 `assert_cookie` 断言解密后的 Cookie 值，用 `assert_cookie_expired` 断言 Cookie 被移除，或用 `assert_cookie_present` 和 `assert_cookie_missing` 断言其存在与否：

```rust
app.get("/").cookie("theme", "dark").await.assert_see("dark");

app.post("/theme")
    .form([("theme", "dark")])
    .await
    .assert_cookie("theme", "dark");

app.post("/tour/dismiss").await.assert_cookie_expired("tour");
```

<a name="acting-as-a-user"></a>
### 以用户身份操作

要以已登录用户的身份发送请求，请使用 `acting_as`：

```rust
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn users_see_their_dashboard(app: Application) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor",
        email: "taylor@laravel.com",
        password: "password",
    })
    .await?;

    app.get("/dashboard").acting_as(&user).await.assert_ok();

    Ok(())
}
```

要在登录、注册或退出请求之后验证认证状态，请使用 `assert_authenticated`、`assert_authenticated_as(&user)` 或 `assert_guest`：

```rust
app.post("/login")
    .form([("email", "taylor@laravel.com"), ("password", "password")])
    .await
    .assert_redirect_to("/dashboard")
    .assert_authenticated_as(&user);

app.post("/login")
    .form([("email", "taylor@laravel.com"), ("password", "wrong")])
    .await
    .assert_guest();
```

<a name="following-redirects"></a>
### 跟随重定向

要测试表单重定向到的页面，请调用 `follow_redirects`：

```rust
app.post("/posts")
    .form([("title", "Hello")])
    .follow_redirects()
    .await
    .assert_ok()
    .assert_see("Post created!");
```

测试客户端会用 `GET` 跟随每一次重定向，并一路携带 Cookie，因此会话及其闪存数据能够到达最终页面。遇到指向其他站点（例如支付服务商）的重定向时它会停止，并返回该重定向，让你用 `assert_redirect_to` 检查。

<a name="redirecting-back"></a>
### 重定向回原页面

验证失败的表单会携带验证错误和闪存的输入重定向回上一页。用 `from` 告诉测试客户端请求来自哪个页面，然后用 `assert_redirect_back_with_errors` 验证重定向：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn sign_ups_need_a_valid_email(app: Application) {
    app.post("/sign-up")
        .from("/sign-up")
        .form([("name", "Taylor"), ("email", "taylor"), ("password", "secret123")])
        .await
        .assert_redirect_back_with_errors(&["email"])
        .assert_session_has_input("email", "taylor")
        .assert_session_missing_input("password");
}
```

`from` 会设置请求的 `Referer` 请求头。`assert_redirect_back` 只检查重定向，`assert_redirect_back_without_errors` 还会检查会话中没有验证错误。`assert_session_has_input` 检查下一页通过 `request.old` 读取的旧输入，而密码字段永远不会被闪存。

<a name="available-assertions"></a>
## 可用的断言

`TestResponse` 上的每个断言都会借用响应并返回它，因此你可以把多个检查链式组合起来。除了下面的断言，还有专门的章节介绍 [Cookie 与会话](#cookies-and-sessions)、[认证](#acting-as-a-user)、[JSON](#testing-json-apis)、[Inertia](#testing-inertia-pages)、[视图](#testing-views)、[Head 元数据](#testing-head-metadata) 和 [错误](#testing-errors)。

<a name="status-assertions"></a>
### 状态断言

使用 `assert_status` 并传入状态码数字或 `StatusCode`，或者对常见 HTTP 状态调用对应的具名辅助方法：

```rust
app.get("/posts").await.assert_ok();
app.post("/api/posts").json(json!({ "title": "Hello" })).await.assert_created();
app.delete("/api/posts/1").await.assert_no_content();
app.get("/missing").await.assert_not_found();
app.get("/custom").await.assert_status(418);
```

| 方法 | 断言内容 |
| --- | --- |
| `assert_status(code)` | 精确的状态码，可以是数字或 `StatusCode` |
| `assert_ok()`, `assert_created()`, `assert_accepted()`, `assert_no_content()` | 状态码为 `200`、`201`、`202` 或 `204`，且响应体为空 |
| `assert_successful()`, `assert_client_error()`, `assert_server_error()` | 任意 `2xx`、`4xx` 或 `5xx` 状态 |
| `assert_bad_request()`, `assert_unauthorized()`, `assert_forbidden()`, `assert_not_found()` | 状态码为 `400`、`401`、`403` 或 `404` |
| `assert_unprocessable()`, `assert_too_many_requests()`, `assert_internal_server_error()` | 状态码为 `422`、`429` 或 `500` |

<a name="redirect-assertions"></a>
### 重定向断言

验证重定向响应及其目标 URL 或路由：

```rust
app.post("/posts")
    .form([("title", "Hello")])
    .await
    .assert_redirect_to(route!(posts::index)?);

app.post("/orders")
    .form([("plan", "pro")])
    .await
    .assert_redirect_to(route!(orders::show, &order)?);

app.post("/invitations")
    .form([("email", "abigail@laravel.com")])
    .await
    .assert_redirect_to_signed_route(invitations::accept, &invitation);
```

| 方法 | 断言内容 |
| --- | --- |
| `assert_redirect()`, `assert_found()`, `assert_moved_permanently()` | 任意重定向、`302` 或 `301` |
| `assert_redirect_to(path)`, `assert_redirect_contains(text)` | 重定向到该路径或 URL，或重定向到包含该文本的 URL |
| `assert_redirect_to_route(handler, params)` | 重定向到某个处理器的路由 |
| `assert_redirect_to_signed_route(handler, params)` | 重定向到该路由的有效[签名 URL](/rust/docs/urls#signed-urls) |
| `assert_redirect_back()`, `assert_redirect_back_with_errors(&[..])`, `assert_redirect_back_without_errors()` | 重定向回请求[来源](#redirecting-back)页面 |

<a name="header-and-download-assertions"></a>
### 响应头与下载断言

检查响应头，或验证响应触发了文件下载：

```rust
app.get("/api/posts")
    .await
    .assert_header("x-request-id", "req_123")
    .assert_header_contains("cache-control", "no-store")
    .assert_header_present("etag")
    .assert_header_missing("x-powered-by");

app.get("/invoices/1/download")
    .await
    .assert_ok()
    .assert_download("invoice-1.pdf");
```

| 方法 | 断言内容 |
| --- | --- |
| `assert_header(name, value)`, `assert_header_contains(name, text)` | 响应头的精确值，或其子串 |
| `assert_header_present(name)`, `assert_header_missing(name)` | 响应头存在或不存在 |
| `assert_download(name)` | 响应下载的文件具有给定文件名 |

<a name="content-assertions"></a>
### 内容断言

对响应体中渲染的文本或原始 HTML 进行断言：

```rust
app.get("/posts")
    .await
    .assert_ok()
    .assert_see("Taylor's Post")
    .assert_dont_see("Draft Post")
    .assert_see_in_order(&["First Post", "Second Post"])
    .assert_see_html("<h1>Posts</h1>");
```

| 方法 | 断言内容 |
| --- | --- |
| `assert_see(text)`, `assert_dont_see(text)` | 响应体包含（或不包含）该文本，同时匹配纯文本和 HTML 转义后的文本 |
| `assert_see_in_order(&[..])` | 响应体按顺序包含每个字符串 |
| `assert_see_html(markup)`, `assert_dont_see_html(markup)` | 响应体原样包含（或不包含）该原始 HTML 标记 |

<a name="validation-assertions"></a>
### 验证断言

检查哪些字段验证失败或通过。这些断言同时适用于 JSON `422` 响应和闪存到会话中的 Web 错误：

```rust
app.post("/sign-up")
    .form([("name", "Taylor"), ("email", "not-an-email")])
    .await
    .assert_invalid(&["email", "password"])
    .assert_valid(&["name"])
    .assert_invalid_messages(&[("email", "valid email")]);

app.post("/settings/password")
    .form([("password", "short")])
    .await
    .assert_invalid_in("password", &["password"]);
```

| 方法 | 断言内容 |
| --- | --- |
| `assert_invalid(&[..])`, `assert_valid(&[..])` | 列出的字段存在验证错误，或没有错误 |
| `assert_invalid_messages(&[(field, text)])` | 每个字段都有一条包含给定文本的错误消息 |
| `assert_invalid_in(form, &[..])` | 列出的字段在[具名表单](/rust/docs/validation#pages-with-several-forms)中存在错误 |

<a name="inspecting-responses-directly"></a>
### 直接检查响应

如果需要这些辅助方法之外的定制断言，请直接用 `status()`、`header(name)`、`cookie(name)`、`text()` 和 `json()` 检查响应。由于每个断言都会借用响应，如果你想复用它的 Cookie 或在调试时打印响应体，请先把响应绑定到变量：

```rust
let response = app.get("/posts").await;

response.assert_ok().assert_see("Posts");

println!("{}", response.text());
```

除非给 `cargo test` 传入 `-- --nocapture`，否则 Cargo 会抑制通过测试的输出。

<a name="testing-json-apis"></a>
## 测试 JSON API

`assert_json` 会从响应 JSON 的根开始执行部分匹配。只需按你关心的字段逐层镜像出结构，Laravel 会忽略对象上的额外键（例如 `id`、`email` 或 `meta`），也会忽略数组中多余的尾部元素。数组元素从索引 `0` 开始按顺序比较。

例如，如果 `/api/users` 返回：

```json
{
    "data": [
        { "id": 1, "name": "Taylor", "email": "taylor@laravel.com" },
        { "id": 2, "name": "Abigail", "email": "abigail@laravel.com" }
    ],
    "meta": { "total": 2 }
}
```

你只需要指定想验证的键：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn users_are_listed(app: Application) {
    app.get("/api/users")
        .await
        .assert_ok()
        .assert_json(json!({
            "data": [
                { "name": "Taylor" },
                { "name": "Abigail" },
            ],
        }));
}
```

断言失败时，失败消息会直接指向第一个不匹配的路径，例如 `data.1.name`。

要用点号表示法断言单个值，请调用 `assert_json_path`；要检查数组长度，请使用 `assert_json_count` 或 `assert_json_count_at`：

```rust
app.get("/api/users")
    .await
    .assert_json_path("data.0.name", "Taylor")
    .assert_json_count_at("data", 2);
```

要用自定义逻辑检查反序列化后的值，请把带类型的闭包传给 `assert_json_path_where`；要验证某个键不存在，请使用 `assert_json_missing_path`：

```rust
app.get("/api/users")
    .await
    .assert_json_path_where("meta.total", |total: u64| total >= 2)
    .assert_json_missing_path("data.0.password");
```

如果你想匹配整个 JSON 载荷、不允许任何多余的键或元素，请使用 `assert_exact_json`；如果想忽略数组顺序，请使用 `assert_similar_json`。

`assert_json` 从响应根开始匹配，而 `assert_json_fragment` 验证某个 JSON 对象出现在载荷中的任意位置（例如数组中的某一项），`assert_json_missing` 则验证它没有出现在任何位置：

```rust
app.get("/api/users")
    .await
    .assert_json_fragment(json!({ "name": "Taylor", "role": "admin" }))
    .assert_json_missing(json!({ "name": "Jess" }));
```

要在不固定具体值的情况下验证 JSON 载荷的键和嵌套结构，请使用 `assert_json_structure`。数组列出必需的键，对象把键映射到嵌套结构，`"*"` 则验证数组中的每一项：

```rust
app.get("/api/users")
    .await
    .assert_json_structure(json!({
        "data": { "*": ["id", "name", { "team": ["id", "name"] }] },
        "meta": ["total"],
    }));
```

如果意外的额外键也应让测试失败，请使用 `assert_exact_json_structure`。

<a name="fluent-json-assertions"></a>
### 流式 JSON 断言

API 响应可能会意外开始暴露不该暴露的字段，例如添加到模型上的敏感属性。`assert_json_matches` 会把一个流式断言构建器传给你的闭包，如果响应中有任何键未被检查，测试就会失败，除非你显式用 `etc()` 声明忽略：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn users_are_shown_without_their_password(app: Application) {
    app.get("/api/users/1").await.assert_json_matches(|json| {
        json.equals("id", 1)
            .equals("name", "Taylor")
            .missing("password")
            .scope("team", |team| team.has("id").etc())
    });
}
```

用 `scope` 深入嵌套的对象或数组（闭包内的路径相对于该路径），用 `first` 检查数组的第一个元素，用 `each` 对每个元素进行断言，用 `etc()` 允许剩余未检查的键：

```rust
app.get("/api/users").await.assert_json_matches(|json| {
    json.has_count("data", 2)
        .first("data", |user| user.equals("name", "Taylor").etc())
        .each("data", |user| user.satisfies("id", |id: u64| id > 0).missing("password").etc())
        .etc()
});
```

| 方法 | 断言内容 |
| --- | --- |
| `has(path)`, `has_any(&[..])`, `missing(path)` | 某个路径有值、其中一个路径有值，或都没有值 |
| `equals(path, value)` | 某个路径上的值 |
| `satisfies(path, check)` | 某个路径上的值通过你的检查，并按闭包参数类型读取 |
| `contains(path, item)` | 列表项或对象值完整等于 `item` |
| `has_count(path, n)`, `has_count_in(path, range)` | 列表或对象拥有的条目数量，或该数量是否落在给定范围内 |
| `scope(path, ..)`, `first(path, ..)`, `each(path, ..)` | 闭包中某个路径的值、列表的第一项或每一项 |
| `etc()` | 无：它允许闭包未断言的键通过 |

<a name="testing-inertia-pages"></a>
## 测试 Inertia 页面

要测试 [Inertia](/rust/docs/inertia) 页面，请调用 `assert_inertia`，然后对页面的组件和 props 进行断言：

```rust
app.get("/users/1")
    .await
    .assert_inertia()
    .component("Users/Show")
    .has("user")
    .equals("user.name", "Taylor")
    .missing("user.password");
```

完整的 Inertia 页面断言列表和部分重载测试，请参阅 Inertia 指南中的[测试页面](/rust/docs/inertia#testing-pages)。

<a name="testing-views"></a>
## 测试视图

渲染了[视图](/rust/docs/views)的响应会记录视图名称以及传给它的模板数据：

```rust
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_user_list_shows_each_user(app: Application) -> laravel::Result<()> {
    create!(User { name: "Taylor", email: "taylor@laravel.com", password: "password" }).await?;

    app.get("/users")
        .await
        .assert_view_is("users.index")
        .assert_view_has("users.0.name", "Taylor");

    Ok(())
}
```

<a name="testing-head-metadata"></a>
## 测试 Head 元数据

`assert_head` 会读取响应的 [Head 元数据](/rust/docs/head)，无论它是 HTML 页面还是 Inertia 页面：

```rust
app.get("/posts/1")
    .await
    .assert_head()
    .title("Hello World · Laravel")
    .meta("og:title", "Hello World · Laravel")
    .missing("robots");
```

完整的 `<head>` 断言列表，请参阅 Head 元数据指南中的[测试 Head](/rust/docs/head#testing-the-head)。

<a name="testing-errors"></a>
## 测试错误

为[错误](/rust/docs/errors)渲染的响应会保留原始错误，因此你可以直接对错误类型进行断言，而不必匹配 HTML 输出。例如，假设你的结账处理器因自定义的 `PaymentFailed` 错误而失败。`assert_error` 检查错误类型，`assert_error_where` 还会检查它的字段：

```rust
app.post("/checkout").await.assert_payment_required().assert_error::<PaymentFailed>();

app.post("/checkout")
    .await
    .assert_error_where(|error: &PaymentFailed| error.reason == "insufficient funds");
```

`assert_reported::<E>()` 验证类型为 `E` 的错误已被[上报](/rust/docs/errors#failures-and-expected-outcomes)（要么因为它导致请求失败，要么因为它被传给了 [`laravel::report`](/rust/docs/errors#reporting-and-carrying-on)）。用 `assert_not_reported::<E>()` 验证没有上报类型为 `E` 的错误，用 `assert_nothing_reported()` 断言完全没有上报任何错误。

<a name="testing-the-database"></a>
## 测试数据库

创建用户或下单的测试需要一个已执行迁移、且与其他测试隔离的数据库。Laravel 为每个测试提供自己的数据库副本，并在测试结束时自动回滚所有写入。

<a name="refreshing-the-database"></a>
### 刷新数据库

要让每个测试都使用一个由[数据库迁移](/rust/docs/migrations)构建的干净数据库，请在 `src/testing.rs` 中调用 `refresh_database`（新应用默认包含它）。它会从 `.env` 或 `.env.testing` 文件读取 `DATABASE_URL`，你也可以在 `src/testing.rs` 中把它指向单独的测试数据库：

```rust
use laravel::foundation::ApplicationBuilder;

pub fn configure() -> ApplicationBuilder {
    crate::configure()
        .for_testing(env!("CARGO_MANIFEST_DIR"))
        .with_env("DATABASE_URL", "postgres://postgres@127.0.0.1/laravel_test")
        .refresh_database()
}
```

每个测试会借用该数据库的一个带编号副本，例如 `laravel_test_1`，且不会有其他正在运行的测试使用同一个副本，因此测试可以并行运行。Laravel 会在 PostgreSQL 和 MySQL 上创建这些副本，所以数据库用户需要拥有创建数据库的权限。

这些副本在多次测试运行之间会保留下来，因此测试不必每次都等待迁移执行。当你更改应用代码（包括迁移或表结构文件）时，Laravel 会重建副本；只更改测试则不会。如果仍想重建副本，例如在编辑了迁移会读取的文件之后，请在运行测试前 touch 一个源文件：

```shell
touch src/app.rs && cargo test
```

每个测试都在一个永不提交的事务中运行，因此测试结束时其更改就会消失。请注意以下差异：

- 自增 ID 会从一个测试继续计数到下一个测试，因为回滚不会重置它们。请断言应用返回的 ID，而不是 `1` 这样的固定值。
- 在迁移中创建表，不要在测试中创建。在 MySQL 上，`CREATE TABLE` 这样的语句会提交事务。
- 测试写入的行对其他进程不可见，例如你自己启动的队列工作进程。

如果你的应用有数百个迁移，重建副本可能需要一段时间。为了加快构建，请把迁移[压缩](/rust/docs/migrations#squashing-migrations)成一个表结构文件。Laravel 会把该文件加载到每个副本中，然后只运行此后新增的迁移。

要给测试提供所需的数据行，请用 [`create!`](/rust/docs/models#creating-models) 创建它们（如[以用户身份操作](#acting-as-a-user)所示），或使用[模型工厂](/rust/docs/factories)。

<a name="seeding-the-database"></a>
### 填充数据库

如果测试只需要一两条记录，请优先使用[模型工厂](/rust/docs/factories)而不是填充器，这样每个测试都能清楚地展示它所依赖的数据：

```rust
let user = User::factory().create().await?;

let posts = Post::factory()
    .for_(Post::user, &user)
    .count(3)
    .create()
    .await?;
```

当测试需要更大的一组夹具数据时，请用你的某个[填充器](/rust/docs/seeding)调用 `seed`。它会在测试的事务中运行，因此测试结束时其数据行就会消失：

```rust
use app::seeders;
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_archive_lists_every_post(app: Application) -> laravel::Result<()> {
    app.seed(seeders::posts).await;

    app.get("/archive").await.assert_ok().assert_see("Archive");

    Ok(())
}
```

如果大多数测试都需要相同的数据行，例如角色数据，请改为对每个测试数据库只填充一次。在 `src/testing.rs` 中调用 `seed_once`：

```rust
pub fn configure() -> ApplicationBuilder {
    crate::configure()
        .for_testing(env!("CARGO_MANIFEST_DIR"))
        .refresh_database()
        .seed_once(crate::seeders::roles)
}
```

填充器会在每个测试数据库副本上运行一次，紧跟在迁移之后。每个测试只回滚自己的更改，因此每个测试开始时都带有填充好的数据行，包括统计或列出数据行的测试。与迁移一样，当你更改应用代码时，填充器会再次运行。

测试仍然可以调用 `seed` 来补充额外的数据行。已经在该副本上运行过的填充器不会再次运行，因此一个填充 `users`（它会调用 `roles`）的测试不会重复创建角色。

要在测试应用的每个测试之前运行某个填充器，同时不在测试之间保留其数据行，请在构建器上调用 `seed`：

```rust
fn app_with_posts() -> Application {
    app::testing::configure().seed(app::seeders::posts).create()
}

#[laravel::test(app = app_with_posts)]
async fn the_archive_paginates(app: Application) {
    app.get("/archive?page=2").await.assert_ok();
}
```

`seed` 和 `seed_once` 都要求测试应用启用 [`refresh_database`](#refreshing-the-database)。由于 `refresh_database` 让每个测试针对独立的数据库副本运行并自动回滚更改，这项要求可以防止测试填充器意外把夹具数据写入共享数据库或本地开发数据库。

<a name="database-assertions"></a>
### 数据库断言

要检查应用写入了什么，请使用 `assert_database_has` 及其他数据库断言。每个断言都会在你 await 它时读取表：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn cancelling_an_import_fails_it(app: Application) {
    app.post("/imports/7/cancel").await.assert_redirect();

    app.assert_database_has("imports", json!({ "id": 7, "status": "failed" })).await;
    app.assert_database_missing("imports", json!({ "id": 7, "failed_at": null })).await;
    app.assert_database_empty("import_chunks").await;
}
```

| 断言 | 断言内容 |
| --- | --- |
| `assert_database_has(table, columns)` | 存在一行具有全部给定列值 |
| `assert_database_missing(table, columns)` | 不存在具有全部给定列值的行 |
| `assert_database_count(table, count)` | 表恰好有 `count` 行 |
| `assert_database_empty(table)` | 表没有任何行 |
| `assert_model_exists(&model)` | 模型对应的表中存在具有该模型键的行 |
| `assert_model_missing(&model)` | 模型对应的表中不存在具有该模型键的行 |

`null` 匹配 SQL NULL，数字和布尔值则按数据库存储它们的方式匹配。日期和时间请使用数据库自身的文本格式：PostgreSQL 会把 `timestamptz` 写成 `2026-10-23 12:00:00+00`，MySQL 会把 `DATETIME` 写成 `2026-10-23 12:00:00`。当 `assert_database_has` 失败时，它会以该格式显示最接近的行。

要读取默认连接之外的连接，请用 `connection` 指定名称，例如 `app.assert_database_count("audits", 1).connection("reporting").await`。

你也可以在测试中直接查询模型，并用 `assert_eq!`、`assert!` 等标准断言检查其字段；在验证枚举、日期或计算值时，这通常更简洁：

```rust
let import = Import::find_or_fail(import.id).await?;

assert_eq!(import.status, "failed");
assert!(import.failed_at.is_some());
```

<a name="fakes"></a>
## 伪造

与其在测试中访问外部 API、发送真实邮件或运行外部进程，Laravel 提供了内置的伪造工具，可以拦截调用并记录下来供断言使用。每个 `fake()` 函数都返回一个守卫（guard）句柄，它在被丢弃之前一直保持有效，因此请把它绑定到变量（例如 `let mail = mail::fake();`），而不要用 `let _ = ...` 丢弃它。

各子系统的测试指南中介绍了对应的伪造与断言 API：

- [广播](/rust/docs/broadcasting#testing)（`broadcast::fake`）
- [事件](/rust/docs/events#testing-events)（`event::fake`）
- [功能开关](/rust/docs/feature-flags#testing)（`feature::fake`）
- [文件存储](/rust/docs/filesystem#testing)（`storage::fake`）
- [HTTP 客户端](/rust/docs/http-client#testing)（`client::fake`）
- [邮件](/rust/docs/mail#testing)（`mail::fake`）
- [通知](/rust/docs/notifications#testing)（`notification::fake`）
- [进程](/rust/docs/processes#testing)（`process::fake`）
- [队列](/rust/docs/queues#testing)（`queue::fake`）
- [短信](/rust/docs/sms#testing)（`sms::fake`）

<a name="swapping-services"></a>
## 替换服务

要测试与外部系统（例如支付网关）交互的代码，请把容器中的真实[服务](/rust/docs/container)替换为伪造实现。例如，假设你的结账处理器注入了 `Stripe` 服务：

```rust
use app::services::Stripe;
use laravel::prelude::*;

pub async fn store(stripe: Inject<Stripe>) -> laravel::Result<Redirect> {
    stripe.charge(2_000).await?;

    Ok(Redirect::to("/orders"))
}
```

你可以给 `Stripe` 添加一个 `fake` 构造函数，把扣款记录在内存中，而不是调用 Stripe API：

```rust
// src/services/stripe.rs
use std::sync::Mutex;

pub struct Stripe {
    mode: Mode,
}

enum Mode {
    Live { api_key: String },
    Fake(Mutex<Vec<u64>>),
}

impl Stripe {
    pub fn fake() -> Self {
        Self { mode: Mode::Fake(Mutex::default()) }
    }

    pub async fn charge(&self, cents: u64) -> laravel::Result<()> {
        match &self.mode {
            Mode::Live { api_key } => {
                // 向 Stripe 发送扣款请求……
                Ok(())
            }
            Mode::Fake(charges) => {
                charges.lock().unwrap().push(cents);
                Ok(())
            }
        }
    }

    pub fn assert_charged(&self, cents: u64) {
        let Mode::Fake(charges) = &self.mode else {
            panic!("Stripe is not faked");
        };

        assert!(charges.lock().unwrap().contains(&cents));
    }
}
```

在测试中，`app.swap` 会替换容器中的服务，并返回一个用于断言的 `Arc<Stripe>` 句柄：

```rust
use app::services::Stripe;
use laravel::testing::prelude::*;

#[laravel::test]
async fn checkout_charges_the_customer(app: Application) {
    let stripe = app.swap(Stripe::fake());

    app.post("/checkout").await.assert_redirect();

    stripe.assert_charged(2_000);
}
```

务必在发送任何会解析该服务的请求之前完成替换。

当处理器接收 [trait 契约](/rust/docs/container#trait-contracts)（例如 `Inject<dyn Geocoder>`）时，你的伪造实现可以是一个自行实现该 trait 的小结构体。自己保留一份 `Arc` 用于断言，并用 `swap_as` 把它替换进去。这个伪造的地理编码器会返回固定坐标，并记录每个被查询的地址，因此测试永远不会调用真实的地理编码服务：

```rust
use std::sync::{Arc, Mutex};

use app::services::geocoder::{Coordinates, Geocoder};
use async_trait::async_trait;
use laravel::testing::prelude::*;

#[derive(Default)]
struct FakeGeocoder {
    addresses: Mutex<Vec<String>>,
}

#[async_trait]
impl Geocoder for FakeGeocoder {
    async fn locate(&self, address: &str) -> laravel::Result<Coordinates> {
        self.addresses.lock().unwrap().push(address.to_owned());

        Ok(Coordinates { latitude: 41.8781, longitude: -87.6298 })
    }
}

#[laravel::test]
async fn stores_are_found_near_the_address(app: Application) {
    let geocoder = Arc::new(FakeGeocoder::default());

    app.swap_as(Arc::clone(&geocoder) as Arc<dyn Geocoder>);

    app.get("/stores?address=Chicago").await.assert_ok();

    assert_eq!(*geocoder.addresses.lock().unwrap(), ["Chicago"]);
}
```

<a name="time-travel"></a>
## 时间旅行

要测试与时间相关的行为，例如邀请过期，请推进应用的时钟，而不是 sleep。例如，假设邀请链接在 24 小时后过期：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn invitations_expire_after_a_day(app: Application) {
    let invitation = app.post("/invitations").await;

    let link = invitation.json()["link"].as_str().unwrap().to_owned();

    app.travel(25.hours());

    app.get(&link).await.assert_forbidden();
}
```

`travel` 接受任意单位的时间跨度，例如 `25.hours()` 或 `1.month()`。时间旅行之后，应用的时间会静止不动，直到你调用 `travel_back`。你也可以调用以下方法：

- `travel_to(time)` 前往某个时间点，例如 `ZonedDateTime` 或 `Timestamp`。
- `freeze_time()` 让时间停在当前位置。
- `freeze_second()` 让时间停在当前这一秒的开头，这样测试中的时间与数据库按秒存储的时间比较时会完全一致。
- `travel_back()` 回到当前时间。

每个测试应用都维护独立的时钟，因此并发测试绝不会互相移动对方的时间。请用 [`laravel::now()`](/rust/docs/time#the-current-time) 读取当前时间，而不要使用 `ZonedDateTime::now()` 或 `SystemTime::now()`，这样测试才能控制时间。

<a name="testing-without-requests"></a>
## 不发送请求进行测试

有些代码直接调用比通过 HTTP 请求更容易测试。由于接受 `Application` 的测试运行在应用上下文中，你可以调用自己的函数，并用 `app.resolve::<T>()` 解析[服务](/rust/docs/container)，返回的实例与处理器收到的完全相同。例如，假设你的应用注册了一个带有 `count` 方法的 `Cart` 服务：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_cart_starts_empty(app: Application) {
    let cart = app.resolve::<Cart>().await;

    assert_eq!(cart.count(), 0);
}
```

<a name="testing-console-commands"></a>
## 测试控制台命令

调用 `app.command(...)` 执行[控制台命令](/rust/docs/console)，捕获其输出，并对退出状态和输出流进行断言：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn newsletters_can_be_sent(app: Application) {
    app.command("newsletter:send --queue=high")
        .await
        .assert_successful()
        .assert_error_output_contains("Sent.");
}
```

`console.success` 之类的状态消息会写入 stderr，因此请用 `assert_error_output_contains` 验证它们。来自 `line` 和表格的 stdout 输出则用 `assert_output_contains` 验证。你也可以用 `assert_output_missing`、`assert_error_output_missing` 和 `assert_no_output` 断言内容不存在。

要模拟交互式用户输入，请在 await 命令之前链式调用 `expects_question`、`expects_confirmation` 或其他 `expects_` 辅助方法。了解更多，请参阅控制台指南中的[测试命令](/rust/docs/console#testing-commands)。
