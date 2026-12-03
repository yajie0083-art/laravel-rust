# 重置密码

- [简介](#introduction)
- [准备你的应用](#preparing-your-application)
- [路由](#routing)
- [发送重置链接](#sending-reset-links)
- [重置密码](#resetting-the-password)
    - [重置后让用户登录](#logging-in-after-a-reset)
    - [在显示表单前检查链接](#checking-a-link)
- [自定义重置邮件](#customizing-the-reset-email)
- [测试](#testing)

<a name="introduction"></a>
## 简介

Laravel 可以通过 `Passwords<User>` 提取器处理密码重置令牌的生成与校验、发送重置邮件以及更新用户密码，而路由和表单仍由你的应用负责。

开始之前，请先配置[认证](/rust/docs/authentication)，让用户能够登录。

<a name="preparing-your-application"></a>
## 准备你的应用

Laravel 通过 [mail](/rust/docs/mail) 系统发送密码重置邮件，具体做法是把你的用户传给 `mail::to(&user)`。要让 `User` 能作为收件人使用，请在 `src/models/user.rs` 中为它实现 `From<&User> for Address`（参见[收件人](/rust/docs/mail#recipients)）：

```rust
use laravel::mail::Address;

impl From<&User> for Address {
    fn from(user: &User) -> Self {
        Address::new(&user.email).with_name(&user.name)
    }
}
```

重置邮件是[排队](/rust/docs/mail#queueing-mail)发送的，因此响应不必等待你的邮件服务商，这也意味着必须有[队列工作进程](/rust/docs/queues#running-the-worker)在运行才能投递它们。

Laravel 把重置令牌保存在默认的[缓存](/rust/docs/cache)存储中。当你运行多台服务器时，请使用所有服务器共享的存储，例如 `database` 或 `redis`，而不是 `memory`。

重置链接以请求的 host 开头。在生产环境中，Laravel 只应答 `APP_URL` 中配置的 host 及其子域名的请求，因此伪造的 `Host` 头无法把链接指向其他站点。如果你还提供其他域名，请把它们加入[受信任的 host](/rust/docs/middleware#trusting-hosts)。

<a name="routing"></a>
## 路由

一次重置需要四个路由：两个用于显示忘记密码表单和发送链接，两个用于显示重置表单和保存新密码。把它们加入 `web` 路由，并放在 `RedirectIfAuthenticated` 之后，后者会把已登录的用户送到其首页：

```rust
use laravel::auth::RedirectIfAuthenticated;

route.middleware(RedirectIfAuthenticated).group(|route| {
    route.get("/forgot-password", passwords::show_forgot_password);
    route.post("/forgot-password", passwords::send_reset_link);
    route.get("/reset-password/{token}", passwords::show_reset_password);
    route.post("/reset-password", passwords::reset_password);
});
```

<a name="sending-reset-links"></a>
## 发送重置链接

你的忘记密码页面应显示一个含 `email` 字段的表单。用户提交后，验证邮箱并将其传给 `send_reset_link`，它会向该用户发送一封包含重置页面链接的邮件：

```rust
use laravel::auth::Passwords;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct ForgotPassword {
    #[validate(required, email)]
    email: String,
}

pub async fn show_forgot_password() -> Page {
    inertia::render("auth/ForgotPassword", props! {})
}

pub async fn send_reset_link(
    passwords: Passwords<User>,
    Valid(form): Valid<ForgotPassword>,
) -> laravel::Result<Redirect> {
    passwords.send_reset_link(&form.email).await?;

    Ok(
        Redirect::back()
            .with("status", "If that email has an account, we've sent it a reset link."),
    )
}
```

当没有用户匹配该邮箱时，`send_reset_link` 什么也不发送，并返回同样的结果，这样响应永远不会暴露账号是否存在。请让两种情况下的状态消息保持完全一致。如果用户在 60 秒内再次请求链接，`send_reset_link` 会跳过发送；否则新链接会取代先前的链接。

<a name="resetting-the-password"></a>
## 重置密码

邮件中的链接会打开你用 `#[laravel::auth::page(reset_password)]` [标记](/rust/docs/authentication#marking-pages)的处理器。重置令牌通过 `{token}` 路由参数传入，邮箱地址通过查询字符串传入，例如 `https://acme.test/reset-password/4Fq…?email=taylor%40laravel.com`。

你的重置页面应显示一个表单，包含邮箱、新密码及其确认，并在隐藏字段中放入令牌。用户提交后，把表单的值传给 `reset`：

```rust
use laravel::auth::Passwords;
use laravel::hash::Password;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct ResetPassword {
    #[validate(required)]
    token: String,
    #[validate(required, email)]
    email: String,
    #[validate(required, password, confirmed)]
    password: Password,
}

#[laravel::query]
pub struct ResetLink {
    #[default]
    email: String,
}

#[laravel::auth::page(reset_password)]
pub async fn show_reset_password(
    Params(token): Params<String>,
    Query(ResetLink { email }): Query<ResetLink>,
) -> Page {
    inertia::render(
        "auth/ResetPassword",
        props! { "token" => token, "email" => email },
    )
}

pub async fn reset_password(
    passwords: Passwords<User>,
    Valid(form): Valid<ResetPassword>,
) -> laravel::Result<Redirect> {
    passwords.reset(&form.email, &form.token, &form.password).await?;

    Ok(redirect!(auth::show_login).with("status", "Your password has been reset."))
}
```

让邮箱字段只读，并设置 `autocomplete="username"`，这样密码管理器会为该账号保存新密码。

`reset` 会校验重置令牌、保存新密码并返回用户。每个重置令牌只能使用一次，有效期为 60 分钟。如果重置令牌无效或已过期，`reset` 会在 `email` 字段上返回验证错误，消息为 `"This password reset token is invalid."`，所以要为该字段显示错误。与[修改密码](/rust/docs/authentication#changing-a-password)一样，重置会让用户在所有设备上退出登录。

<a name="logging-in-after-a-reset"></a>
### 重置后让用户登录

`reset` 不会让用户登录。如果你想让用户直接登录，而不是被送到登录页，可以把 `reset` 返回的用户传给 `login`：

```rust
use laravel::auth::{Auth, Passwords};
use laravel::prelude::*;

pub async fn reset_password(
    passwords: Passwords<User>,
    auth: Auth<User>,
    Valid(form): Valid<ResetPassword>,
) -> laravel::Result<Redirect> {
    let user = passwords.reset(&form.email, &form.token, &form.password).await?;

    auth.login(&user).await?;

    Ok(redirect!(dashboard::show))
}
```

<a name="checking-a-link"></a>
### 在显示表单前检查链接

用户可能打开一个已过期或已使用过的链接。为了在他们输入新密码之前给出提示，请在重置页面调用 `validate`。它会返回匹配的用户或 `None`，且不会消耗重置令牌：

```rust
use laravel::auth::Passwords;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

#[laravel::auth::page(reset_password)]
pub async fn show_reset_password(
    passwords: Passwords<User>,
    Params(token): Params<String>,
    Query(ResetLink { email }): Query<ResetLink>,
) -> laravel::Result<Page> {
    if passwords.validate(&email, &token).await?.is_none() {
        return Ok(inertia::render("auth/ResetLinkExpired", props! {}));
    }

    Ok(inertia::render(
        "auth/ResetPassword",
        props! { "token" => token, "email" => email },
    ))
}
```

<a name="customizing-the-reset-email"></a>
## 自定义重置邮件

默认情况下，Laravel 使用内置的 `laravel::auth::ResetPasswordEmail` mailable 发送密码重置链接，它的主题是 "Reset your password"，并使用 Laravel 的[邮件组件](/rust/docs/mail#mail-components)渲染。

如果你不想编写自定义 mailable，又希望调整邮件的措辞或布局，可以把 `resources/views/auth/reset-password.html` 复制到应用的 `resources/views/vendor/laravel/auth/reset-password.html`，再按你的品牌风格修改。模板会收到 `url`（重置链接）和 `minutes`（有效期）。

如果要发送自定义的 [mailable](/rust/docs/mail#writing-mailables)，例如按名字问候用户的 `ResetYourPassword` 邮件，请调用 `send_reset_link_with`。它会生成重置令牌，并把用户和令牌一起传给你的闭包，这样你可以自行构造链接并排队邮件。由于每个重置令牌都绑定到传入的邮箱地址，链接中必须包含同一个邮箱地址：

```rust
use laravel::auth::Passwords;
use laravel::mail;
use laravel::prelude::*;

pub async fn send_reset_link(
    passwords: Passwords<User>,
    Valid(form): Valid<ForgotPassword>,
) -> laravel::Result<Redirect> {
    passwords
        .send_reset_link_with(&form.email, async |user, token| {
            let url = route!(show_reset_password, token = &token, email = &form.email)?;

            mail::to(&user).queue(ResetYourPassword { name: user.name.clone(), url }).await
        })
        .await?;

    Ok(
        Redirect::back()
            .with("status", "If that email has an account, we've sent it a reset link."),
    )
}
```

由于重置令牌可以更改用户密码，请不要把它存入未加密的存储。应通过 `mail::to(..).queue(..)` 排队邮件，它会加密排队邮件，而不要把重置令牌放进普通的[队列任务](/rust/docs/queues)。

<a name="testing"></a>
## 测试

要测试密码重置，先[伪造邮件](/rust/docs/mail#testing)，从排队的 `ResetPasswordEmail` 中读取 `token`，再用它提交重置表单：

```rust
use app::models::User;
use laravel::auth::ResetPasswordEmail;
use laravel::mail;
use laravel::testing::prelude::*;

#[laravel::test]
async fn users_can_reset_their_password(app: Application) -> laravel::Result<()> {
    let mail = mail::fake();
    let user = User::factory().create().await?;

    app.post("/forgot-password")
        .form([("email", user.email.as_str())])
        .await
        .assert_redirect();

    let emails = mail.queued::<ResetPasswordEmail>();
    let token = &emails[0].mailable().token;

    app.post("/reset-password")
        .form([
            ("token", token.as_str()),
            ("email", user.email.as_str()),
            ("password", "new-password"),
            ("password_confirmation", "new-password"),
        ])
        .await
        .assert_redirect_to(route!(auth::show_login)?);

    Ok(())
}
```
