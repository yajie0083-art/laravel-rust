# 社交登录

- [简介](#introduction)
- [配置](#configuration)
    - [Google](#google)
    - [GitHub](#github)
    - [Microsoft](#microsoft)
- [准备 users 表](#preparing-your-users-table)
- [认证](#authentication)
    - [路由](#routing)
    - [让用户登录](#logging-the-user-in)
    - [关联已有账号](#linking-existing-accounts)
    - [用户取消时](#when-the-user-cancels)
    - [访问范围与可选参数](#access-scopes-and-optional-parameters)
- [获取用户详情](#retrieving-user-details)
    - [限制为你的组织登录](#restricting-logins-to-your-organization)
- [添加提供商](#adding-providers)
    - [从提供商的 API 读取资料](#reading-profiles-from-the-providers-api)
- [测试](#testing)

<a name="introduction"></a>
## 简介

让用户使用已有的 Google、GitHub 或 Microsoft 账号登录，可以免去再记一个密码的麻烦。你也可以[添加其他提供商](#adding-providers)，比如 GitLab、Discord 或公司自建的 OAuth 服务器。`laravel::auth::social` 模块负责 OAuth 重定向、state 校验和资料查询，返回用户在提供商处的 ID、姓名和邮箱地址，你的应用可以保存所需的信息，再用 [`Auth`](/rust/docs/authentication#logging-in-a-user-you-already-have) 让用户登录。

由于社交登录把 OAuth state 保存在[会话](/rust/docs/session)中，请把它的路由注册在 `web` 中间件组里。

<a name="configuration"></a>
## 配置

在用户能用某个提供商登录之前，先在该提供商的开发者控制台创建一个 OAuth 应用。控制台会给你 client ID 和 client secret，把它们加到 `.env` 文件。只添加你的应用实际提供的提供商：

```ini
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=

GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=

MICROSOFT_CLIENT_ID=
MICROSOFT_CLIENT_SECRET=
```

创建应用时，控制台还会要求填写回调 URL。用户批准你的应用后，提供商就会把他们送回这个地址。Laravel 期望的路径是应用 URL 上的 `/auth/{provider}/callback`，例如 `https://example.com/auth/google/callback`。本地开发时，请同时注册 `http://localhost:8000/auth/google/callback`。

如果要使用其他回调 URL，把 `GOOGLE_REDIRECT_URI`、`GITHUB_REDIRECT_URI` 或 `MICROSOFT_REDIRECT_URI` 设置为你在提供商处注册的 URL，并让[回调路由](#routing)使用相同的路径。只写路径时，它相对于应用的 URL：

```ini
GOOGLE_REDIRECT_URI=/login/google/callback
```

<a name="google"></a>
### Google

在 [Google Cloud 控制台](https://console.cloud.google.com/apis/credentials)中，创建一个类型为 **Web application** 的 **OAuth client ID**，并在 **Authorized redirect URIs** 下添加你的回调 URL。

<a name="github"></a>
### GitHub

在你的 GitHub 设置中打开 **Developer settings**，然后打开 **OAuth Apps**，创建一个新应用。它的 **Authorization callback URL** 就是你的回调 URL。

如果你的公司运行 GitHub Enterprise Server，请改在该服务器上创建 OAuth 应用，并把 `GITHUB_URL` 设置为你的服务器地址。Laravel 会把用户送到那里登录，并从其 `/api/v3` API 读取资料：

```ini
GITHUB_URL=https://github.example.com
```

<a name="microsoft"></a>
### Microsoft

在 Microsoft Entra 管理中心打开 **App registrations**，注册一个新应用。把你的回调 URL 添加为 **Web** 重定向 URI，然后在 **Certificates & secrets** 下创建 client secret。

你选择的 **Supported account types** 必须与 `MICROSOFT_TENANT` 匹配：

| `MICROSOFT_TENANT` | 谁可以登录 |
| --- | --- |
| `common` | 任何拥有工作、学校或个人 Microsoft 账号的人。默认值 |
| `organizations` | 任何拥有工作或学校账号的人 |
| `consumers` | 任何拥有个人 Microsoft 账号的人 |
| 租户 ID | 只有该组织内的人 |

在 **Token configuration** 下，为 ID token 添加 `xms_edov` 可选声明。该声明确认工作或学校账号的邮箱地址已由 Microsoft 验证；没有它，Laravel 会把这些地址视为未验证，不会把账号[关联](#linking-existing-accounts)到已有用户。个人 Microsoft 账号不需要该声明。

<a name="preparing-your-users-table"></a>
## 准备 users 表

你的 `users` 表需要 `provider` 和 `provider_id` 列来保存每个用户关联的社交账号，并为不使用密码注册的用户提供一个可为空的 `password` 列。这个迁移会更新默认的 `users` 表：

```rust
// database/migrations/2026_11_06_120000_add_social_login_to_users_table.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .alter("users", |table| {
            table.string("password").nullable().change();
            table.string("provider").nullable();
            table.string("provider_id").nullable();

            table.unique(["provider", "provider_id"]);
        })
        .await
}
```

然后把这些字段加入 `User` 模型，并把它的密码设为 `Option`。`Provider` 字段保存提供商的名称，例如 `google` 或 `github`：

```rust
// src/models/user.rs
use laravel::auth::social::Provider;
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
    pub password: Option<PasswordHash>,
    #[serde(skip)]
    pub remember_token: Option<RememberToken>,
    pub provider: Option<Provider>,
    pub provider_id: Option<String>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}
```

对于设置了密码的用户，登录表单仍然可用。通过提供商注册的用户在通过[重置密码](/rust/docs/passwords)设置密码之前，无法使用表单登录。

<a name="authentication"></a>
## 认证

<a name="routing"></a>
### 路由

要用提供商让用户登录，你需要两个路由：一个把用户送到提供商，另一个在用户返回时接收他们。`{provider}` 参数让一对路由就能服务所有提供商。把它们和其他仅限访客的页面一起加入 `src/routes/web.rs` 中的 [`RedirectIfAuthenticated`](/rust/docs/authentication#pages-for-guests-only) 组：

```rust
use laravel::auth::RedirectIfAuthenticated;
use laravel::prelude::*;

use crate::http::handlers::social;

pub fn routes(route: &mut Router) {
    route.middleware(RedirectIfAuthenticated).group(|route| {
        route.get("/auth/{provider}/redirect", social::redirect);
        route.get("/auth/{provider}/callback", social::callback);
    });
}
```

重定向处理器把提供商传给 `social::redirect`，后者把用户送到提供商的登录页：

```rust
// src/http/handlers/social.rs
use laravel::auth::social::{self, Provider};
use laravel::prelude::*;

pub async fn redirect(Params(provider): Params<Provider>) -> laravel::Result<Redirect> {
    social::redirect(provider)
}
```

`social::redirect` 接受 `google`、`github`、`microsoft`，以及你[添加的提供商](#adding-providers)的名称。URL 中的其他名称会返回 `404`。未配置 client ID 和 secret 的提供商同样返回 `404`，并记录一条警告，指出缺少的环境变量。

从登录页链接到重定向路由。Inertia 的 `<Link>` 和普通的 `<a>` 标签都可以。对于 `<Link>` 访问，`social::redirect` 会让 Inertia 以整页加载的方式离开你的应用，因为后台请求无法跟随到提供商的重定向：

```tsx
import { Link } from "@inertiajs/react";

<Link href="/auth/google/redirect">Continue with Google</Link>
<Link href="/auth/microsoft/redirect">Continue with Microsoft</Link>
```

<a name="logging-the-user-in"></a>
### 让用户登录

当用户批准你的应用后，提供商会把他们重定向回你的回调路由。`social::user` 会校验回调 state 是否与会话中当前登录尝试匹配，并从提供商获取用户资料。这个回调处理器在首次登录时创建账号，并让用户登录：

```rust
use laravel::auth::Auth;
use laravel::auth::social::{self, Provider};
use laravel::model::{create, update};
use laravel::prelude::*;

use crate::http::handlers::{dashboard, login};
use crate::models::User;

pub async fn callback(
    Params(provider): Params<Provider>,
    auth: Auth<User>,
) -> laravel::Result<Redirect> {
    let profile = social::user(provider).await?;

    let Some(user) = find_or_create_user(&profile).await? else {
        return Ok(
            redirect!(login::show)
                .with("status", "We couldn't confirm your email address."),
        );
    };

    auth.login(&user).remember(true).await?;

    Ok(Redirect::intended(dashboard::show, ()))
}

async fn find_or_create_user(profile: &social::User) -> laravel::Result<Option<User>> {
    let linked = User::first_where(
        User::provider.eq(&profile.provider) & User::provider_id.eq(&profile.id),
    )
    .await?;

    if linked.is_some() {
        return Ok(linked);
    }

    let Some(email) = profile.verified_email() else {
        return Ok(None);
    };

    if let Some(mut user) = User::first_where(User::email.eq(email)).await? {
        if user.email_verified_at.is_none() {
            update!(user { password: None, email_verified_at: laravel::now() }).await?;
        }

        if user.provider.is_none() {
            update!(user { provider: &profile.provider, provider_id: &profile.id }).await?;
        }

        return Ok(Some(user));
    }

    let user = create!(User {
        name: profile.name.as_deref().unwrap_or(email),
        email,
        email_verified_at: laravel::now(),
        provider: &profile.provider,
        provider_id: &profile.id,
    })
    .await?;

    Ok(Some(user))
}
```

处理器通过用户在提供商处的 ID 找到回访用户，该 ID 在用户更换其在提供商处的邮箱地址后保持不变。务必先用 `profile.provider` 和 `profile.id` 查找用户，绝不要只凭邮箱查找。

提供商已确认新用户的邮箱地址，因此处理器把它标记为已验证，用户不会收到[验证邮件](/rust/docs/verification)。当提供商没有返回已验证的地址时，处理器会附带一条消息把用户送回登录页。

<a name="linking-existing-accounts"></a>
### 关联已有账号

用密码注册的人之后可能点击 **Continue with Google**。上面的处理器会按邮箱地址找到他们的账号，关联到其 Google 账号，并让他们登录。

在关联一个邮箱地址从未验证过的账号之前，处理器会清除该账号的密码。没有这一步，攻击者可以用别人的邮箱和一个自选的密码注册，等真正的所有者用 Google 登录后，再用那个密码登录。清除密码同时会让所有现有会话和记住我 Cookie 失效。由于提供商已验证该邮箱地址的所有权，处理器会将其标记为已验证；如果用户之后想要密码，可以通过[重置密码](/rust/docs/passwords)设置。

只通过 `verified_email` 返回的邮箱地址关联账号。只有当提供商确认用户控制该地址时，它才会返回该地址。未验证的地址可能属于任何人。例如，任何 Microsoft 组织的管理员都能把某个账号的邮箱设成你的用户的邮箱。通过该地址关联账号，会让管理员能以你的用户身份登录。

当你需要邮箱用于展示或联系，而不是关联账号时，请读取 `profile.email`。即使未验证，它也会提供地址，而 `verified` 表示提供商是否确认了所有权。

<a name="when-the-user-cancels"></a>
### 用户取消时

当用户在提供商的授权页面拒绝时，`social::user` 返回 `social::Error::Denied`；如果通过 `?` 传播，它会响应 `403`。若想把用户送回登录页，请在回调处理器中匹配结果：

```rust
let profile = match social::user(provider).await {
    Ok(profile) => profile,
    Err(social::Error::Denied) => return Ok(redirect!(login::show)),
    Err(error) => return Err(error.into()),
};
```

其余错误用 `?` 传播。当回调 state 与本会话中发起的登录不匹配时（例如重新打开一个旧的回调 URL），`Error::InvalidState` 返回 `403`。当提供商返回错误或不可信的响应时，`Error::Provider` 返回 `502`，Laravel 会自动记录详细信息。

<a name="access-scopes-and-optional-parameters"></a>
### 访问范围与可选参数

每个提供商默认都会请求用户的资料和邮箱地址。如果你需要更多权限，例如访问用户的 GitHub 仓库，可以先从 `social::provider` 开始，在重定向前添加 scope。这些 scope 会追加到默认值上：

```rust
use laravel::auth::social::{self, Provider};
use laravel::prelude::*;

pub async fn connect_github() -> laravel::Result<Redirect> {
    social::provider(Provider::GITHUB).scopes(["repo"]).redirect()
}
```

有些提供商接受重定向时的其他参数。例如，`prompt=select_account` 会让 Google 和 Microsoft 显示账号选择器，即便用户只登录了一个账号：

```rust
social::provider(Provider::GOOGLE).with([("prompt", "select_account")]).redirect()
```

社交登录会自行设置 `state`、`scope`、`redirect_uri` 以及其他几个参数，如果你传入其中之一，`with` 会 panic。要请求 scope，请使用 `scopes`。

<a name="retrieving-user-details"></a>
## 获取用户详情

`social::user` 返回一个 `social::User`，包含提供商返回的资料字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `provider` | `Provider` | 用户登录所用的提供商 |
| `id` | `String` | 用户在提供商处的稳定 ID |
| `name` | `Option<String>` | 用户的全名 |
| `nickname` | `Option<String>` | 用户的用户名，例如 GitHub 用户名（Google 和 Microsoft 为 `None`） |
| `email` | `Option<Email>` | 邮箱地址（`email.address`）以及提供商是否已验证它（`email.verified`） |
| `avatar` | `Option<String>` | 用户的头像 URL（Microsoft 为 `None`） |
| `token` | `Token` | OAuth 访问令牌，用于代表用户调用提供商的 API |
| `raw` | `serde_json::Value` | 提供商返回的原始声明或资料载荷 |

`Token` 保存 OAuth 凭据：`access`（`String`）、`refresh`（`Option<String>`）、`expires_at`（`Option<Timestamp>`）和 `scopes`（`Vec<String>`）。如果之后需要调用提供商的 API，请把 `Token` 存到[加密列](/rust/docs/encryption#encrypted-lists-and-structs)中：

```rust
// src/models/user.rs
use laravel::auth::social::Token;
use laravel::crypt::Encrypted;
use laravel::model::model;

#[model]
pub struct User {
    pub id: i64,
    // ...
    #[serde(skip)]
    pub github_token: Option<Encrypted<Token>>,
}
```

在回调中保存 `profile.token`，之后需要调用提供商 API 时读取 `token.access`：

```rust
use laravel::http::client;
use laravel::model::update;

// 在回调中存储加密令牌……
update!(user { github_token: profile.token }).await?;

// 之后读取解密后的令牌，调用提供商的 API……
if let Some(token) = &user.github_token {
    let repos = client::get("https://api.github.com/user/repos")
        .token(&token.access)
        .await?;
}
```

对于提供商发送的其他内容，可以在回调中读取 `raw`。对于 Google 和 Microsoft，`raw` 保存用户 ID token 的声明。对于 GitHub，它保存 GitHub `/user` API 的响应，其中包含用户所在公司：

```rust
let company = profile.raw["company"].as_str();
```

<a name="restricting-logins-to-your-organization"></a>
### 限制为你的组织登录

如果只允许你所在组织的 Microsoft 账号登录，请把 [`MICROSOFT_TENANT`](#microsoft) 设为你的租户 ID。Microsoft 会拒绝其他所有人。

Google 需要在回调处理器中检查，位置就在 `social::user` 返回资料之后。Google Workspace 账号在 `hd` 声明中携带其域名，个人账号没有该声明：

```rust
laravel::abort_if(profile.provider == Provider::GOOGLE && profile.raw["hd"] != "example.com", 403)?;
```

你也可以把 `("hd", "example.com")` 传给 [`with`](#access-scopes-and-optional-parameters)，这样 Google 的账号选择器只会提供你所在组织的账号。但仍要保留检查，因为任何人都能从 URL 中移除该参数。

<a name="adding-providers"></a>
## 添加提供商

如果你的用户通过 Laravel 未内置的服务登录，例如 GitLab、Okta 或 Keycloak，你可以用任意名称注册自己的 OAuth 2.0 提供商。注册后，`social::redirect`、`social::user` 和 `social::fake` 都会像接受 `google` 一样接受该名称，因此本页的路由、回调处理器和测试无需改动。像对 Google 那样，把 `/auth/gitlab/callback` 注册为提供商的回调 URL。

Laravel 会自动为自定义提供商处理 OAuth state、PKCE、会话校验和令牌交换。

要添加提供商，请实现 `social::Driver` trait。你的驱动负责给出提供商的授权 URL、令牌 URL 和默认 scope，其 `user` 方法根据签发的令牌加载用户资料。例如，下面这个 GitLab 驱动把服务器地址放在字段里，因此既适用于 `gitlab.com`，也适用于自建 GitLab 实例：

```rust
// src/social.rs
use laravel::auth::social::{self, Driver, Profile, Tokens};

pub struct GitLab {
    pub url: String,
}

impl Driver for GitLab {
    fn authorize_url(&self) -> String {
        format!("{}/oauth/authorize", self.url)
    }

    fn token_url(&self) -> String {
        format!("{}/oauth/token", self.url)
    }

    fn scopes(&self) -> &[&str] {
        &["openid", "profile", "email"]
    }

    async fn user(&self, tokens: &Tokens<'_>) -> Result<Profile, social::Error> {
        tokens.user_info(format!("{}/oauth/userinfo", self.url)).await
    }
}
```

`tokens.user_info` 从 OpenID Connect 用户信息端点获取资料，GitLab、Okta、Keycloak 和 Auth0 都提供该端点。它把 `sub` 映射为 `id`，`preferred_username` 映射为 `nickname`，`picture` 映射为 `avatar`，并把 `name`、`email` 和 `email_verified` 映射到同名字段，同时把所有声明保留在 `raw` 中，因此你可以读取额外信息，例如 GitLab 的 `groups`。请在 `scopes` 中包含 `openid` scope，让提供商返回这些标准声明。

给服务器地址一个独立的[配置节](/rust/docs/configuration#your-own-config-sections)，与其他服务并列，这样每个环境都可以在 `.env` 中设置它：

```rust
// src/config/services.rs
use laravel::config::Section;

#[derive(Debug, Clone, Section)]
pub struct GitLabConfig {
    #[env("GITLAB_URL", default = "https://gitlab.com")]
    pub url: String,
}
```

然后在 `src/app.rs` 中按名称注册驱动。传给 `social().extend` 的闭包会收到应用的配置，因此可以读取该配置节：

```rust
// src/app.rs
use crate::config::services::GitLabConfig;
use crate::social::GitLab;

pub fn configure() -> ApplicationBuilder {
    Application::configure()
        .with_services(|app| {
            app.social().extend("gitlab", |config| GitLab {
                url: config.section::<GitLabConfig>().url.clone(),
            });
        })
        // ...
}
```

Laravel 从以提供商命名的环境变量读取 client ID 和 secret（把 `-` 替换为 `_`，所以 `gitlab-work` 读取 `GITLAB_WORK_CLIENT_ID`）：

```ini
GITLAB_URL=https://gitlab.example.com
GITLAB_CLIENT_ID=
GITLAB_CLIENT_SECRET=
```

在两个凭据都设置之前，该提供商的路由返回 `404`，并记录一条警告，指出缺少的变量。要为单次登录请求额外的 scope，请把它们传给 [`scopes`](#access-scopes-and-optional-parameters)。

在 `google`、`github` 或 `microsoft` 下注册提供商会替换 Laravel 的内置驱动。如果你要在[扩展包](/rust/docs/packages)中发布驱动，请改在服务提供者的 `register` 方法中调用 `app.social().extend(..)`。应用的注册在扩展包之后运行，因此应用总能通过在同名下注册自己的提供商来覆盖扩展包的提供商。

> [!WARNING]
> `verified_email` 信任提供商的 `email_verified` 声明。在由他人管理的提供商上，例如客户的 Okta 组织，那位管理员决定哪些地址算作已验证。请只通过你信任其管理员的提供商，用邮箱地址[关联已有账号](#linking-existing-accounts)。

<a name="reading-profiles-from-the-providers-api"></a>
### 从提供商的 API 读取资料

有些提供商返回自己的 JSON 格式，而不是 OpenID Connect 的标准声明。例如，Discord 把用户名放在 `username` 中，并在 `verified` 中报告邮箱验证状态。对于 Discord 这样的提供商，请在 `user` 中用 [HTTP 客户端](/rust/docs/http-client)获取用户资料，并把字段映射到 `social::Profile`：

```rust
// src/social.rs
use laravel::auth::social::{self, Driver, Email, Profile, Tokens};
use laravel::http::client;
use serde_json::Value;

pub struct Discord;

impl Driver for Discord {
    fn authorize_url(&self) -> String {
        "https://discord.com/oauth2/authorize".to_owned()
    }

    fn token_url(&self) -> String {
        "https://discord.com/api/oauth2/token".to_owned()
    }

    fn scopes(&self) -> &[&str] {
        &["identify", "email"]
    }

    async fn user(&self, tokens: &Tokens<'_>) -> Result<Profile, social::Error> {
        let user: Value = client::get("https://discord.com/api/users/@me")
            .token(tokens.access_token())
            .ensure_successful()
            .await
            .and_then(|response| response.json())
            .map_err(|error| social::Error::Provider(error.to_string()))?;

        Ok(Profile {
            id: user["id"].as_str().unwrap_or_default().to_owned(),
            name: user["global_name"].as_str().map(str::to_owned),
            nickname: user["username"].as_str().map(str::to_owned),
            email: user["email"].as_str().map(|address| Email {
                address: address.to_owned(),
                verified: user["verified"] == true,
            }),
            avatar: None,
            raw: user,
        })
    }
}
```

Laravel 会把提供商名称和访问令牌附加到你的 `Profile` 上，构成 `social::user` 返回的 `social::User`。如果 `user` 返回错误或空的 `id`，Laravel 会以 `502` 响应让登录失败，并报告该错误。只有当提供商明确报告已验证邮箱地址时，才设置 `verified: true`，因为[账号关联](#linking-existing-accounts)依赖它。

如果提供商像 Google 那样在访问令牌之外还返回 OpenID Connect ID token，你可以用 `tokens.id_token()` 解码其声明，而不必调用 API。Laravel 会验证该 ID token 是签发给你的 client ID 的，而你的 `user` 方法应验证其 `iss`（签发者）声明。

<a name="testing"></a>
## 测试

你的测试不应该真的去登录 Google。`social::fake()` 会在你持有其返回句柄期间替换所有提供商。在此期间，`social::redirect` 把用户送到一个伪造的 URL，`social::user` 返回你给定的用户，既不询问提供商也不检查会话。

用 `social::User::fake` 构造该用户，它接收用户在提供商处的 ID：

```rust
use laravel::auth::social::{self, Provider};
use laravel::testing::prelude::*;

#[laravel::test]
async fn people_can_sign_up_with_google(app: Application) {
    let social = social::fake().with(
        Provider::GOOGLE,
        social::User::fake("google-123")
            .name("Taylor Otwell")
            .verified_email("taylor@laravel.com"),
    );

    app.get("/auth/google/redirect").await.assert_redirect();

    social.assert_redirected(Provider::GOOGLE);

    let response = app.get("/auth/google/callback").await;

    response.assert_redirect_to("/dashboard");

    app.get("/dashboard").with_cookies_from(&response).await.assert_ok();

    app.assert_database_has(
        "users",
        json!({ "email": "taylor@laravel.com", "provider_id": "google-123" }),
    ).await;
}
```

伪造用户的 `raw` 是 `null`，因此读取它的代码（例如 [`hd` 检查](#restricting-logins-to-your-organization)）找不到声明，会拒绝该用户。用 `raw` 给伪造用户提供商会发送的声明：

```rust
let _social = social::fake().with(
    Provider::GOOGLE,
    social::User::fake("google-123")
        .verified_email("taylor@example.com")
        .raw(json!({ "hd": "example.com" })),
);
```

要测试邮箱地址未验证的用户，请用 `unverified_email` 替代 `verified_email`。要测试取消的用户，请使用 `denied`。这个测试期待[用户取消时](#when-the-user-cancels)中描述的回调行为，即把用户送回登录页：

```rust
let _social = social::fake().denied(Provider::MICROSOFT);

app.get("/auth/microsoft/callback").await.assert_redirect_to("/login");
```

`social::fake()` 也接受你[添加的提供商](#adding-providers)的名称，例如 `.with("gitlab", social::User::fake("1234"))`。
