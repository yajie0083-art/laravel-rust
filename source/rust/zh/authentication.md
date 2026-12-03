# 认证

- [简介](#introduction)
- [设置](#setting-up)
    - [你的用户类型](#your-user-type)
    - [注册会话守卫](#registering-a-guard)
    - [标记页面](#marking-pages)
- [让用户登录](#logging-users-in)
    - [尝试登录](#attempting-a-login)
    - [限制登录尝试](#throttling-login-attempts)
    - [记住用户](#remembering-users)
    - [登录已有的用户](#logging-in-a-user-you-already-have)
    - [自行处理登录失败](#handling-a-failed-login-yourself)
- [获取已登录用户](#retrieving-the-logged-in-user)
- [保护路由](#protecting-routes)
    - [重定向访客](#redirecting-guests)
    - [仅限访客的页面](#pages-for-guests-only)
- [退出登录](#logging-out)
    - [退出其他设备](#logging-out-other-devices)
- [修改密码](#changing-a-password)
- [无状态认证](#request-guards)
- [测试](#testing)

<a name="introduction"></a>
## 简介

Laravel 提供内置的认证功能，由[会话](/rust/docs/session)和「记住我」Cookie 支撑，同时还提供[重置密码](/rust/docs/passwords)和[邮箱验证](/rust/docs/verification)。登录页面和表单由你的应用自行掌控。如果你希望用户使用 Google、GitHub 或 Microsoft 登录，请查看[社交登录](/rust/docs/social-login)指南。

认证通过「守卫」和「用户提供者」协作完成。守卫为每个进入的请求识别用户，提供者则从存储（通常是你的 `users` 表）中加载该用户。内置的会话守卫在 `web` 路由上使用会话 Cookie；对于基于令牌的 API，你可以定义[请求守卫](#request-guards)。

一旦认证确定了用户是谁，[授权](/rust/docs/authorization)便决定允许他们执行哪些操作。

<a name="setting-up"></a>
## 设置

新应用包含一个 `User` 模型、一个 `users` 迁移，以及在 `src/app.rs` 中注册的会话守卫，而登录、注册和退出登录路由则留给你的应用来实现。下面几节会逐一介绍各部分，方便你进行定制，例如让用户使用用户名而不是邮箱登录。

<a name="your-user-type"></a>
### 你的用户类型

你的用户是一个派生了 `Authenticatable` 的[模型](/rust/docs/models)。该派生会从 `id`、`password` 和 `remember_token` 字段读取用户 ID、密码哈希和「记住我」令牌。`src/models/user.rs` 中默认的 `User` 模型如下：

```rust
use laravel::auth::{Authenticatable, RememberToken};
use laravel::hash::PasswordHash;
use laravel::model::model;
use laravel::time::Timestamp;

#[model]
#[derive(Authenticatable)]
pub struct User {
    pub id: i64,
    pub name: String,
    pub email: String,
    pub email_verified_at: Option<Timestamp>,
    #[serde(skip)]
    pub password: PasswordHash,
    #[serde(skip)]
    pub remember_token: Option<RememberToken>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}
```

`PasswordHash` 和 `RememberToken` 都没有实现 `Serialize`，因此只有跳过这两个字段，`User` 才能通过编译。这样密码哈希和「记住我」令牌都不会泄漏到页面或 JSON 响应中。

用户使用邮箱地址登录。如果要用其他列（例如用户名）登录，请在该字段上标注 `#[auth(username)]`。

`users` 表需要一个 `password` 列和一个可为空的 `remember_token` 列。默认迁移会创建这两列：

```rust
tx.schema()
    .create("users", |table| {
        table.id();
        table.string("name");
        table.string("email").unique();
        table.timestamp("email_verified_at").nullable();
        table.string("password");
        table.remember_token();
        table.timestamps();
    })
    .await
```

<a name="registering-a-guard"></a>
### 注册会话守卫

会话守卫把已登录用户的 ID 保存在会话中，并在每次请求时向提供者查询用户。当你的用户是一个模型时，提供者是 `model::Users`，它通过模型的查询找到用户。请在 `src/app.rs` 中用它注册守卫：

```rust
use laravel::model;

use crate::models::User;

Application::configure()
    .with_auth(|auth, _| {
        auth.session::<model::Users<User>>();
    })
```

`model::Users` 按邮箱地址（或任何标记了 `#[auth(username)]` 的列）查找用户。如果你需要阻止特定账户（例如被停用的用户）访问应用，可以在[中间件](/rust/docs/middleware)中拒绝他们的请求，或者在[登录](#handling-a-failed-login-yourself)时检查账户状态。

一个应用只为一个用户类型注册一个会话守卫。对于管理员之类的角色，请把角色存储在 `User` 模型上，并在[策略](/rust/docs/authorization)中检查。

<a name="marking-pages"></a>
### 标记页面

Laravel 需要知道哪些路由提供几个核心认证页面，以便把访客重定向到你的登录表单，并生成密码重置或邮箱验证链接。请为每个对应的处理器标注 `#[laravel::auth::page(..)]`：

```rust
use laravel::inertia::{self, Page, props};

#[laravel::auth::page(login)]
pub async fn show_login() -> Page {
    inertia::render("auth/Login", props! {})
}
```

该属性不会改变处理器，因此你可以像平常一样为它设置路由并链接到它。你不需要标记每个页面，只需标注应用实际使用的页面（例如，如果你的应用不要求邮箱验证，可以省略 `verification_notice` 和 `verify_email`）：

| 属性 | 页面 | 谁会引导用户前往 |
| --- | --- | --- |
| `#[laravel::auth::page(login)]` | 登录页面 | [`Authenticate`](#redirecting-guests)，面向访客 |
| `#[laravel::auth::page(home)]` | 已登录用户的主页，例如仪表盘 | [`RedirectIfAuthenticated`](#pages-for-guests-only)，面向已登录用户 |
| `#[laravel::auth::page(reset_password)]` | 设置新密码的表单 | [密码重置邮件](/rust/docs/passwords#sending-reset-links)中的链接 |
| `#[laravel::auth::page(verification_notice)]` | 提示用户验证邮箱的页面 | [`RequireVerifiedEmail`](/rust/docs/verification#requiring-a-verified-email)，面向尚未验证的用户 |
| `#[laravel::auth::page(verify_email)]` | 验证邮箱的处理器 | [验证邮件](/rust/docs/verification#sending-verification-links)中的链接 |

<a name="logging-users-in"></a>
## 让用户登录

用户通过登录页面上的表单登录。表单提交到的处理器会检查用户的邮箱和密码，然后把用户存入会话，这样后续请求中的处理器就能取到该用户。

<a name="attempting-a-login"></a>
### 尝试登录

在该处理器中，把 `Auth<User>` 作为实参，并用表单里的邮箱和密码调用 `attempt`。它会查找用户、校验密码并让用户登录：

```rust
use laravel::auth::Auth;
use laravel::hash::Password;
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct Login {
    #[transform(lowercase)]
    #[validate(required, email)]
    email: String,
    #[validate(required)]
    password: Password,
    #[serde(default)]
    remember: bool,
}

pub async fn login(auth: Auth<User>, form: Valid<Login>) -> laravel::Result<Redirect> {
    auth.attempt(&form.email, &form.password).remember(form.remember).await?;

    Ok(Redirect::intended(dashboard::show, ()))
}
```

该表单把 `password` 字段声明为 `laravel::hash::Password`，而不是 `String`。`Password` 可以避免明文密码进入日志，并在密码过长无法哈希时让该字段的验证失败。要了解更多，请查看哈希指南中[密码字段](/rust/docs/hashing#password-fields)一节。

当邮箱或密码错误时，`attempt` 会返回一个[验证](/rust/docs/validation)错误。浏览器会返回表单，并在 `email` 字段上显示 "These credentials do not match our records."；JSON 客户端则会收到 `422`。如果 `User` 把某个字段标记为 `#[auth(username)]`，错误会落在该字段上，因此请让表单字段使用相同的名称。

成功时，`attempt` 会重新生成会话 ID、把用户存入会话并返回该用户。`Redirect::intended` 会把用户送回他们最初想访问、却被 [`Authenticate`](#redirecting-guests) 重定向到登录页的 URL；如果没有这样的 URL，则回退到你指定的路由。

Laravel 使用 Bcrypt 哈希密码。当你提高 `BCRYPT_ROUNDS` 时，`attempt` 会在用户下次登录时自动用新的工作因子重新哈希其密码，正如[哈希](/rust/docs/hashing#determining-if-a-password-needs-to-be-rehashed)指南所述。

<a name="throttling-login-attempts"></a>
### 限制登录尝试

请对登录处理器进行限流，避免攻击者一分钟内尝试数千个密码。为了只统计失败的尝试、并在用户登录成功后清零计数，请提取 `ValidRequest<Login>` 以取得客户端 IP 地址，在调用 `attempt` 之前检查[速率限制](/rust/docs/rate-limiting#counting-only-some-attempts)，并只在失败时调用 `hit`：

```rust
use laravel::auth::Auth;
use laravel::prelude::*;
use laravel::rate_limit::{self, Limit};
use laravel::validation::ValidRequest;

pub async fn login(auth: Auth<User>, login: ValidRequest<Login>) -> laravel::Result<Redirect> {
    let limit = Limit::per_minute(5);

    let key = format!("login:{}|{}", login.email.to_lowercase(), login.request().ip());

    rate_limit::check(&key, limit).await??;

    if let Err(error) = auth.attempt(&login.email, &login.password).remember(login.remember).await {
        rate_limit::hit(&key, limit).await?;
        return Err(error);
    }

    rate_limit::clear(&key).await?;

    Ok(Redirect::intended(dashboard::show, ()))
}
```

<a name="remembering-users"></a>
### 记住用户

许多应用会在登录表单上显示「记住我」复选框。调用 `attempt` 时，把它的布尔值传给 `remember`：

```rust
auth.attempt(&form.email, &form.password)
    .remember(form.remember)
    .await?;
```

被记住的用户会收到一个有效期为 400 天的加密 Cookie。会话过期后，该 Cookie 会在用户下次访问时自动让他们重新登录。

<a name="logging-in-a-user-you-already-have"></a>
### 登录已有的用户

如果要在不校验密码的情况下让用户登录，例如在注册之后立即登录，请把他们传给 `login`：

```rust
use laravel::auth::Auth;
use laravel::hash::Password;
use laravel::model::create;
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct SignUp {
    #[validate(required, max_length(255))]
    name: String,
    #[transform(lowercase)]
    #[validate(required, email, unique(User::email))]
    email: String,
    #[validate(required, password, confirmed)]
    password: Password,
}

pub async fn sign_up(
    auth: Auth<User>,
    Valid(form): Valid<SignUp>,
) -> laravel::Result<Redirect> {
    let user = create!(User {
        name: &form.name,
        email: &form.email,
        password: &form.password,
    })
    .await?;

    auth.login(&user).await?;

    Ok(redirect!(dashboard::show))
}
```

`create!` 会为你哈希密码，因此明文永远不会进入数据库。`login` 也接受 `.remember(true)`。

在 PostgreSQL 和 SQLite 上，文本比较区分大小写，因此 `Taylor@example.com` 和 `taylor@example.com` 在注册或登录时不会匹配。添加 `#[transform(lowercase)]` 可以在 `unique(User::email)` 和 `attempt` 运行之前把邮箱地址规范化。要了解更多，请查看验证指南中[转换输入字段](/rust/docs/validation#transforming-input-fields)一节。

<a name="handling-a-failed-login-yourself"></a>
### 自行处理登录失败

在内部，`attempt` 会先调用 `validate`，再调用 `login`。当你希望在失败时执行自定义行为，请自行调用这两个方法：`validate` 会检查邮箱和密码并返回 `Option<User>`，但不会让用户登录。

例如，假设你的 `users` 表有一个可为空的 `suspended_at` 列。下面这个用于[上文](#attempting-a-login) `Login` 表单的处理器会记录失败的尝试，并告知被停用的用户其账户为何被锁定：

```rust
use laravel::auth::Auth;
use laravel::prelude::*;
use laravel::validation::invalid;

pub async fn login(auth: Auth<User>, form: Valid<Login>) -> laravel::Result<Redirect> {
    let Some(user) = auth.validate(&form.email, &form.password).await? else {
        tracing::info!(email = form.email, "failed login");

        invalid!(email => "These credentials do not match our records.");
    };

    if user.suspended_at.is_some() {
        invalid!(email => "This account has been suspended.");
    }

    auth.login(&user).remember(form.remember).await?;

    Ok(Redirect::intended(dashboard::show, ()))
}
```

<a name="retrieving-the-logged-in-user"></a>
## 获取已登录用户

对于需要已认证用户的处理器，请提取 `Authenticated<User>`，它会直接解引用为你的 `User` 模型：

```rust
use laravel::auth::Authenticated;
use laravel::inertia::{self, Page, props};

pub async fn show(user: Authenticated<User>) -> Page {
    inertia::render("Dashboard", props! { "name" => &user.name })
}
```

如果访客访问该路由，Laravel 会在处理器运行之前把他们重定向到登录页（对于 JSON 请求则返回 `401`），行为与 [`Authenticate`](#redirecting-guests) 中间件一致。

对于访客和已登录用户都能访问的路由，请提取 `Auth<User>` 并调用 `auth.user().await?`，它返回 `Option<User>`：

```rust
use laravel::auth::Auth;
use laravel::inertia::{self, Page, props};

pub async fn home(auth: Auth<User>) -> laravel::Result<Page> {
    let name = auth.user().await?.map(|user| user.name);

    Ok(inertia::render("Home", props! { "name" => name }))
}
```

`Auth<User>` 还提供 `check()`（返回 `bool`）和 `id()`（返回 `Option<Id>`），并且可以在任何支持提取器的地方使用，包括[中间件](/rust/docs/middleware)：

```rust
if auth.check().await? {
    // 用户已登录……
}

if let Some(user_id) = auth.id().await? {
    // ...
}
```

当你只有 `&Request` 而没有提取器时，例如在 Inertia 中间件的 [`share`](/rust/docs/inertia#shared-data) 方法中，请带上显式类型标注调用 `request.user()`：

```rust
async fn share(&self, request: &Request) -> laravel::Result<Props> {
    let user: Option<User> = request.user().await?;

    Ok(props! { user => user })
}
```

如果你只需要检查是否有人已登录，而不想加载模型，请调用 `request.authenticated()`，它返回 `bool`，且不需要类型参数：

```rust
if request.authenticated().await? {
    // ...
}
```

Laravel 会在请求期间缓存解析出的用户，因此 `Auth`、`Authenticated`、`request.user()` 和 `request.authenticated()` 共享同一次查找。

<a name="protecting-routes"></a>
## 保护路由

`Authenticate` 中间件只放行已登录用户。请在你的路由文件中把它附加到一组路由上：

```rust
use laravel::auth::Authenticate;
use laravel::prelude::*;

pub fn routes(route: &mut Router) {
    route.middleware(Authenticate).group(|route| {
        route.get("/dashboard", dashboard::show);
        route.get("/settings", settings::show);
    });
}
```

<a name="redirecting-guests"></a>
### 重定向访客

`Authenticate` 会把访客送到[登录页面](#marking-pages)。如果访客是通过 `GET` 访问页面，会话会保存该 URL，以便登录后 `Redirect::intended` 把他们送回。期望 JSON 的请求，或者没有登录页面的应用，则会收到 `401`。

<a name="pages-for-guests-only"></a>
### 仅限访客的页面

`RedirectIfAuthenticated` 中间件会把已登录用户送到[主页](#marking-pages)，如果没有主页则送到 `/`。请把它用于只有访客需要的页面，例如登录页：

```rust
use laravel::auth::RedirectIfAuthenticated;

route.middleware(RedirectIfAuthenticated).group(|route| {
    route.get("/login", auth::show_login);
    route.post("/login", auth::login);
});
```

<a name="logging-out"></a>
## 退出登录

要让用户退出登录，请调用 `logout`。它会清空会话、重新生成会话 ID 和 CSRF 令牌，并使该用户在所有设备上的「记住我」Cookie 失效：

```rust
use laravel::auth::Auth;
use laravel::inertia::Inertia;
use laravel::prelude::*;

pub async fn logout(auth: Auth<User>, inertia: Inertia) -> laravel::Result<Redirect> {
    auth.logout().await?;

    inertia.clear_history();

    Ok(Redirect::to("/"))
}
```

退出登录后，浏览器的后退按钮仍然可能显示用户在登录状态下看过的页面。使用 [Inertia](/rust/docs/inertia#history-encryption) 时，可以在 Inertia 中间件中开启历史记录加密，并在用户退出登录时调用 `clear_history`，如上所示。这样后退按钮就无法恢复那些页面：

```rust
impl inertia::Middleware for HandleInertiaRequests {
    // ...

    fn configure(&self, config: inertia::Config) -> inertia::Config {
        config.encrypt_history(true)
    }
}
```

<a name="logging-out-other-devices"></a>
### 退出其他设备

如果要在不退出当前设备的情况下，让用户在其他活跃会话中退出登录，请确认他们的当前密码并传给 `update_password`：

```rust
use laravel::auth::Auth;
use laravel::hash::Password;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct LogoutOtherDevices {
    #[validate(required, current_password)]
    password: Password,
}

pub async fn logout_other_devices(
    auth: Auth<User>,
    Valid(form): Valid<LogoutOtherDevices>,
) -> laravel::Result<Redirect> {
    auth.update_password(&form.password).await?;

    Ok(Redirect::back().with("status", "You're logged out on your other devices."))
}
```

在底层，Laravel 会在每个会话和「记住我」Cookie 中存储用户密码哈希的签名指纹，并在每次请求时校验它。由于 Bcrypt 每次哈希密码都会生成新的随机盐，即使密码相同，调用 `update_password` 也会产生不同的存储哈希。Laravel 会刷新当前设备上的指纹（保持其登录状态），而其他所有设备的会话和「记住我」Cookie 会在下一次请求时无法通过指纹校验，从而被自动退出登录。

<a name="changing-a-password"></a>
## 修改密码

要修改已登录用户的密码，请调用 `update_password`。它会哈希密码、存储哈希，并保持当前设备处于登录状态。同时也要要求用户输入当前密码，这样即使有人发现用户的笔记本电脑未锁屏，也无法接管账户：

```rust
use laravel::auth::Auth;
use laravel::hash::Password;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct UpdatePassword {
    #[validate(required, current_password)]
    current_password: Password,
    #[validate(required, password, confirmed)]
    password: Password,
}

pub async fn update(
    auth: Auth<User>,
    Valid(form): Valid<UpdatePassword>,
) -> laravel::Result<Redirect> {
    auth.update_password(&form.password).await?;

    Ok(Redirect::back().with("status", "Password updated."))
}
```

修改密码会让用户在所有其他会话和「记住我」Cookie 中退出登录，包括攻击者正在使用的那些。只要存储的哈希发生变化就会如此，即使你通过其他方式写入它（例如从控制台命令中写入）也一样。

<a name="request-guards"></a>
## 无状态认证

API 客户端（例如移动应用或其他服务器）通常使用 bearer 令牌、API key 请求头或签名凭证来认证每个请求，而不是会话 Cookie。要认证无状态请求，请在一个[服务](/rust/docs/container)上实现 `RequestGuard`。它的 `user` 方法会检查传入的 `Request`，返回匹配的用户；如果请求无法通过认证，则返回 `None`。

请存储每个 API 令牌的哈希，而不是明文令牌，这样即使数据库泄漏也不会暴露可用的凭证。假设你的 `users` 表有一个 `api_token` 列，保存用 [`sha2`](https://docs.rs/sha2) 和 [`hex`](https://docs.rs/hex) crate 计算出的 SHA-256 哈希，这两个 crate 可以通过 `cargo add sha2 hex` 安装。位于 `src/http/guards.rs` 的这个守卫从 `Authorization: Bearer` 请求头读取 bearer 令牌：

```rust
use laravel::auth::RequestGuard;
use laravel::container::singleton;
use laravel::prelude::*;
use sha2::{Digest, Sha256};

use crate::models::User;

#[singleton]
pub struct ApiTokens;

impl RequestGuard for ApiTokens {
    type User = User;

    async fn user(&self, request: &Request) -> laravel::Result<Option<User>> {
        let Some(token) = request.bearer_token() else {
            return Ok(None);
        };

        let hash = hex::encode(Sha256::digest(token));

        User::first_where(User::api_token.eq(hash)).await
    }
}
```

要用该守卫保护路由，请使用 `Authenticate::via`，它会为每个请求运行该守卫：

```rust
use laravel::auth::Authenticate;

route.middleware(Authenticate::via::<ApiTokens>()).group(|route| {
    route.get("/me", users::me);
});
```

如果守卫返回 `None`，Laravel 会返回与 `Authenticate` 相同的未认证响应：JSON 请求收到 `401`，浏览器请求则重定向到登录页。否则，`Authenticated<User>`、`Auth<User>` 和 `request.user()` 都会解析为已认证的用户：

```rust
use laravel::prelude::*;

pub async fn me(Authenticated(user): Authenticated<User>) -> Json<User> {
    Json(user)
}
```

请求守卫不需要会话，因此它适用于 `api` 组中的路由。由于这些路由没有会话，`login`、`attempt`、`logout` 和 `update_password` 在这些路由上会返回服务器错误。

<a name="testing"></a>
## 测试

要以已登录用户的身份发送测试请求，请使用 `acting_as`：

```rust
use app::models::User;
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_dashboard_greets_the_user(app: Application) -> laravel::Result<()> {
    let user = User::factory().create().await?;

    app.get("/dashboard")
        .acting_as(&user)
        .await
        .assert_ok()
        .assert_see(&format!("Hello, {}", user.name));

    Ok(())
}
```

`acting_as` 也适用于由[请求守卫](#request-guards)保护的路由，而且不会运行该守卫。

要测试登录本身，请用工厂创建一个用户，并把他们的凭证 POST 到登录路由：

```rust
use app::models::User;
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn users_can_log_in(app: Application) -> laravel::Result<()> {
    let user = create!(User::factory() { password: "password" }).await?;

    let response = app
        .post("/login")
        .form([("email", user.email.as_str()), ("password", "password")])
        .await;

    response
        .assert_redirect_to("/dashboard")
        .assert_authenticated_as(&user);

    app.get("/dashboard")
        .with_cookies_from(&response)
        .await
        .assert_ok();

    Ok(())
}
```

`assert_authenticated` 验证会话中已有用户登录，`assert_authenticated_as(&user)` 验证登录的是哪个用户，`assert_guest` 则确认没有用户处于认证状态（例如在提交了错误密码之后）。传入 `with_cookies_from(&response)` 会把响应的会话 Cookie 带入下一个请求。
