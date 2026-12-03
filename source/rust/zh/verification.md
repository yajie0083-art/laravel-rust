# 邮箱验证

- [简介](#introduction)
- [设置验证](#setting-up-verification)
- [发送验证链接](#sending-verification-links)
- [验证邮箱](#verifying-the-email)
- [要求验证邮箱](#requiring-a-verified-email)
- [修改用户邮箱](#changing-the-email)
- [自定义验证邮件](#customizing-the-verification-email)
- [测试](#testing)

<a name="introduction"></a>
## 简介

许多 Web 应用要求用户在访问敏感功能或接收事务性邮件之前先确认邮箱地址。Laravel 可以向用户收件箱发送签名验证链接，在链接被打开时进行校验，并用中间件保护路由，而验证提示页面的渲染仍由你的应用负责。

在开始之前，请配置[认证](/rust/docs/authentication)，让用户能够登录。

<a name="setting-up-verification"></a>
## 设置验证

要启用邮箱验证，请在 `User` 模型上派生 `MustVerifyEmail`。该派生会从 `email` 读取用户邮箱地址，从 `email_verified_at` 读取验证时间戳。新应用会在 `User` 及其迁移中包含这两列：

```rust
use laravel::auth::{Authenticatable, MustVerifyEmail};
use laravel::model::model;
use laravel::time::Timestamp;

#[model]
#[derive(Authenticatable, MustVerifyEmail)]
pub struct User {
    pub id: i64,
    pub email: String,
    pub email_verified_at: Option<Timestamp>,
    // ...
}
```

Laravel 通过[邮件](/rust/docs/mail)系统发送验证链接，方式是把你的用户传给 `mail::to(&user)`。为了让 `User` 能作为收件人使用，请在 `src/models/user.rs` 中实现 `From<&User> for Address`（参见[收件人](/rust/docs/mail#recipients)）：

```rust
use laravel::mail::Address;

impl From<&User> for Address {
    fn from(user: &User) -> Self {
        Address::new(&user.email).with_name(&user.name)
    }
}
```

邮箱验证需要三个位于 `Authenticate` 之后的路由：提示用户检查收件箱的提示页面、重发验证邮件的路由，以及处理点击验证链接的路由。请用各自独立的[桶](/rust/docs/rate-limiting#throttling-routes)对重发和验证路由限流，以防收件箱被刷爆和暴力尝试，同时让请求新链接的用户能立即打开它：

```rust
use laravel::auth::Authenticate;
use laravel::http::middleware::Throttle;

route.middleware(Authenticate).group(|route| {
    route.get("/verify-email", verification::notice);

    route
        .post("/verify-email", verification::resend)
        .middleware(Throttle::per_minute(6).bucket("verification-resend"));

    route
        .get("/verify-email/{id}/{hash}", verification::verify)
        .middleware(Throttle::per_minute(6).bucket("verification-verify"));
});
```

每个验证链接都会在 `{id}` 和 `{hash}` 参数中携带用户 ID 及其邮箱地址的哈希，因此验证路由需要这两个参数。为了让 Laravel 找到提示页面和验证路由，请用 `#[laravel::auth::page(..)]` [标记](/rust/docs/authentication#marking-pages)这两个处理器：

```rust
#[laravel::auth::page(verification_notice)]
pub async fn notice(user: Authenticated<User>) -> laravel::Result<Response> {
    // ...
}

#[laravel::auth::page(verify_email)]
pub async fn verify(verification: EmailVerification<User>) -> laravel::Result<Redirect> {
    // ...
}
```

<a name="sending-verification-links"></a>
## 发送验证链接

用户注册后应立即发送第一封链接。请把 `EmailVerification<User>` 作为处理器实参，并把新用户传给 `send_link`。下面这个注册处理器会创建用户、让其登录并发送链接：

```rust
use laravel::auth::{Auth, EmailVerification};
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
    verification: EmailVerification<User>,
    Valid(form): Valid<SignUp>,
) -> laravel::Result<Redirect> {
    let user = create!(User {
        name: &form.name,
        email: &form.email,
        password: &form.password,
    })
    .await?;

    auth.login(&user).await?;

    verification.send_link(&user).await?;

    Ok(redirect!(dashboard::show))
}
```

`send_link` 会[排队](/rust/docs/mail#queueing-mail)一封 `VerificationEmail`，其中包含一个有效期为 60 分钟的签名链接。如果用户的邮箱已经验证，它什么也不做。

邮件可能丢失，链接也会过期，因此提示页面上有一个请求新链接的表单，它会 POST 到 `resend` 处理器。如果用户已经在其他标签页中验证了邮箱，这两个处理器都会把他们送到原本想去的页面：

```rust
use laravel::auth::{EmailVerification, MustVerifyEmail};
use laravel::inertia::{self, props};
use laravel::prelude::*;

#[laravel::auth::page(verification_notice)]
pub async fn notice(user: Authenticated<User>) -> Response {
    if user.has_verified_email() {
        return Redirect::intended(dashboard::show, ()).into_response();
    }

    inertia::render("auth/VerifyEmail", props! { "email" => &user.email }).into_response()
}

pub async fn resend(
    user: Authenticated<User>,
    verification: EmailVerification<User>,
) -> laravel::Result<Redirect> {
    if user.has_verified_email() {
        return Ok(Redirect::intended(dashboard::show, ()));
    }

    verification.send_link(&user).await?;

    Ok(Redirect::back().with("status", "We've sent you a new verification link."))
}
```

提示页面返回 `Response`，这样其中一个分支可以重定向，另一个分支可以渲染页面。

<a name="verifying-the-email"></a>
## 验证邮箱

用户打开链接时，会运行标记为 `#[laravel::auth::page(verify_email)]` 的处理器。请在那里调用 `verify`：

```rust
use laravel::auth::EmailVerification;
use laravel::prelude::*;

#[laravel::auth::page(verify_email)]
pub async fn verify(verification: EmailVerification<User>) -> laravel::Result<Redirect> {
    verification.verify().await?;

    Ok(Redirect::intended(dashboard::show, ()).with("status", "Your email is verified."))
}
```

`verify` 会检查链接是否被篡改或已过期，以及它是否发给了当前登录用户的当前邮箱地址。然后它把用户的 `email_verified_at` 设置为当前时间，并返回该用户。同一个用户打开同一链接两次会得到相同的结果。

`verify` 在三种情况下会拒绝无效请求：

- 访客会被重定向到登录页；登录后，`Redirect::intended` 会把他们送回验证链接。
- 已过期或被篡改的链接会返回 `403` 和 [`InvalidSignature`](/rust/docs/urls#responding-to-invalid-signed-routes)。
- 属于其他用户或已过时邮箱地址的链接会返回 `403` 和 `InvalidVerificationLink`。

与其为过期或无效链接显示 `403` 错误页，你可以在处理器内部捕获 `InvalidSignature` 和 `InvalidVerificationLink`，并带着状态消息把用户重定向回验证提示页面：

```rust
use laravel::auth::{EmailVerification, InvalidVerificationLink};
use laravel::prelude::*;
use laravel::url::InvalidSignature;

#[laravel::auth::page(verify_email)]
pub async fn verify(verification: EmailVerification<User>) -> laravel::Result<Redirect> {
    if let Err(error) = verification.verify().await {
        if error.is::<InvalidSignature>() || error.is::<InvalidVerificationLink>() {
            return Ok(redirect!(notice).with(
                "status",
                "That verification link has expired or is invalid. Please request a new one.",
            ));
        }

        return Err(error);
    }

    Ok(Redirect::intended(dashboard::show, ()).with("status", "Your email is verified."))
}
```

你也可以通过注册自定义的[错误渲染器](/rust/docs/errors#rendering-errors)来全局处理其中任一错误。

<a name="requiring-a-verified-email"></a>
## 要求验证邮箱

有些页面（例如账单页面）应当等待用户验证邮箱。`RequireVerifiedEmail` 中间件只放行已验证的用户。请把它放在 `Authenticate` 之后：

```rust
use laravel::auth::{Authenticate, RequireVerifiedEmail};

route.middleware(Authenticate).middleware(RequireVerifiedEmail).group(|route| {
    route.get("/billing", billing::show);
});
```

`RequireVerifiedEmail` 会把未验证用户重定向到你的提示页面。一旦他们打开链接，`verify` 处理器中的 `Redirect::intended` 就会把他们送回最初请求的页面。期望 JSON 的请求则会收到 `403`。

如果 `User` 没有派生 `MustVerifyEmail`，`RequireVerifiedEmail` 会放行所有已登录用户。要在自己的代码中直接检查验证状态，请调用 `user.has_verified_email()`：

```rust
use laravel::auth::MustVerifyEmail;

if !user.has_verified_email() {
    // ...
}
```

<a name="changing-the-email"></a>
## 修改用户邮箱

每当用户更新邮箱地址时，都要在同一次更新中清除 `email_verified_at`，并向更新后的地址发送新的验证链接：

```rust
use laravel::auth::EmailVerification;
use laravel::model::update;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct UpdateEmail {
    #[transform(lowercase)]
    #[validate(required, email)]
    email: String,
}

pub async fn update_email(
    Authenticated(mut user): Authenticated<User>,
    verification: EmailVerification<User>,
    Valid(form): Valid<UpdateEmail>,
) -> laravel::Result<Redirect> {
    update!(user { email: &form.email, email_verified_at: None }).await?;

    verification.send_link(&user).await?;

    Ok(Redirect::back())
}
```

发送到旧地址的任何验证链接都会立即失效，因为每个链接都是基于用户当前邮箱地址计算哈希的。

<a name="customizing-the-verification-email"></a>
## 自定义验证邮件

默认情况下，Laravel 使用内置的 `laravel::auth::VerificationEmail` mailable 发送验证链接，其主题是 "Verify your email address"，并使用 Laravel 的[邮件组件](/rust/docs/mail#mail-components)渲染。

如果不想编写自定义 mailable，又想调整邮件的措辞或布局，可以把 `resources/views/auth/verify-email.html` 复制到应用的 `resources/views/vendor/laravel/auth/verify-email.html`，然后按你的品牌修改。模板会收到 `url`（签名验证链接）和 `minutes`（有效期窗口）。

如果要发送自己的 [mailable](/rust/docs/mail#writing-mailables)，请用 `url` 构建链接，并在原本调用 `send_link` 的地方排队你的 mailable。下面这个 `VerifyYourEmail` mailable 会按名字问候用户，并渲染 `resources/views/mail/verify-your-email.html`：

```rust
use laravel::auth::{EmailVerification, MustVerifyEmail};
use laravel::mail::{self, Mailable};
use laravel::prelude::*;

#[derive(Mailable)]
#[mail(subject = "Verify your email address")]
pub struct VerifyYourEmail {
    pub name: String,
    pub url: String,
}

pub async fn resend(
    user: Authenticated<User>,
    verification: EmailVerification<User>,
) -> laravel::Result<Redirect> {
    if user.has_verified_email() {
        return Ok(Redirect::intended(dashboard::show, ()));
    }

    let url = verification.url(&user)?;

    mail::to(&user).queue(VerifyYourEmail { name: user.name.clone(), url }).await?;

    Ok(Redirect::back().with("status", "We've sent you a new verification link."))
}
```

与 `send_link` 不同，你自己的邮件即使对已验证邮箱的用户也会发出，因此请像这个处理器一样先做检查。

<a name="testing"></a>
## 测试

要测试邮箱验证，请[伪造邮件](/rust/docs/mail#testing)，从排队的 `VerificationEmail` 中读取签名的 `url`，并以该用户身份访问它：

```rust
use app::models::User;
use laravel::auth::VerificationEmail;
use laravel::mail;
use laravel::testing::prelude::*;

#[laravel::test]
async fn users_can_verify_their_email(app: Application) -> laravel::Result<()> {
    let mail = mail::fake();
    let user = User::factory().unverified().create().await?;

    app.post("/verify-email").acting_as(&user).await.assert_redirect();

    let emails = mail.queued::<VerificationEmail>();
    let link = &emails[0].mailable().url;

    app.get(link)
        .acting_as(&user)
        .await
        .assert_redirect_to(route!(dashboard::show)?);

    Ok(())
}
```

默认的 `User` [工厂](/rust/docs/factories)开箱即会创建已验证用户，因此测试已验证用户时使用 `User::factory().create().await?`，测试未验证账户时使用 `.unverified()`。
