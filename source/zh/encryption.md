# 加密

- [简介](#introduction)
- [配置](#configuration)
    - [轮换加密密钥](#gracefully-rotating-encryption-keys)
- [使用加密器](#using-the-encrypter)
    - [加密一个值](#encrypting-a-value)
    - [解密一个值](#decrypting-a-value)
    - [加密其他类型](#encrypting-other-types)
- [加密模型列](#encrypting-model-columns)
    - [列表与结构体](#encrypted-lists-and-structs)
    - [查询加密列](#querying-encrypted-columns)
    - [用新密钥重新加密列](#re-encrypting-columns)

<a name="introduction"></a>
## 简介

有时你需要存储一个稍后再读回来的秘密，例如用户用于访问另一个服务的 API 令牌。[哈希](/rust/docs/hashing)做不到这一点，因为你无法从哈希中取回原值。`laravel::crypt` 模块使用 AES-256 加密值，并为每个值附上消息认证码（MAC）签名，因此被他人修改过的值将无法解密。

Laravel 也会用加密器处理你的 [Cookie](/rust/docs/cookies)，包括会话 Cookie，因此即使你从未亲自调用该模块，应用也依赖它。

<a name="configuration"></a>
## 配置

加密器使用 `.env` 文件中 `APP_KEY` 变量里的密钥。Laravel CLI 会在你[创建应用](/rust/docs/installation#creating-your-application)时设置它。如果你还没有 `.env` 文件（例如把应用克隆到另一台机器之后），请运行 `key:generate` 命令。它会从 `.env.example` 创建 `.env`，并写入一个安全的随机密钥：

```shell
laravel key:generate
```

请对密钥保密。任何拿到它的人都能读取你的加密值、伪造你的 Cookie，并创建你的应用会信任的[签名 URL](/rust/docs/urls#signed-urls)。

默认情况下，Laravel 使用 `AES-256-CBC` 加密。你可以通过 `APP_CIPHER` 选择 `AES-128-CBC`、`AES-128-GCM` 或 `AES-256-GCM`。请在生成 `APP_KEY` 之前配置好加密算法，因为 AES-128 算法需要更短的密钥。之后再更改算法会使现有密文无法读取，即使 `APP_PREVIOUS_KEYS` 中列出了旧密钥也一样。

<a name="gracefully-rotating-encryption-keys"></a>
### 轮换加密密钥

如果你更改应用的密钥，所有加密 Cookie（包括会话 Cookie）都将变得无法读取，于是所有用户都会被退出登录。你用旧密钥加密的其他内容也无法解密。

为避免这种情况，请把旧密钥列在 `APP_PREVIOUS_KEYS` 中，用逗号分隔，并保持与它们在 `APP_KEY` 中设置时完全一致：

```ini
APP_KEY="base64:J63qRTDLub5NuZvP+kb8YIorGS6qFYHKVo6u7179stY="
APP_PREVIOUS_KEYS="base64:2nLsGFGzyoae2ax3EF2Lyq/hH6QghBGLIq5uL+Gp8/w="
```

Laravel 始终使用当前密钥加密。解密时，它会先尝试当前密钥，再逐个尝试之前的密钥，因此用户能保持登录状态，你已经发送的签名 URL 和密码重置链接也能继续使用。

要轮换密钥，请把当前的 `APP_KEY` 复制到 `APP_PREVIOUS_KEYS`，然后生成新密钥。`key:generate` 会拒绝替换已设置的密钥，因此请传入 `--force`：

```shell
laravel key:generate --force
```

现有的数据库值在重写之前仍会用旧密钥加密，因此在迁移完这些行之前，请把旧密钥保留在 `APP_PREVIOUS_KEYS` 中。要了解具体做法，请查看[用新密钥重新加密列](#re-encrypting-columns)。

<a name="using-the-encrypter"></a>
## 使用加密器

`laravel::crypt` 模块提供了直接加密和解密字符串及可序列化值的函数。如果你希望 Laravel 在模型字段上自动处理加密和解密，请查看[加密模型列](#encrypting-model-columns)。

<a name="encrypting-a-value"></a>
### 加密一个值

你可以用 `encrypt_string` 加密字符串。假设你的 `users` 表有一个可为空的 `github_token` 列，存储在 `String` 字段中，并且你的设置页面允许用户粘贴 GitHub 令牌。下面这个处理器会在存储之前加密 GitHub 令牌：

```rust
use laravel::crypt;
use laravel::model::update;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct GitHubToken {
    #[validate(required)]
    token: String,
}

pub async fn store(
    Authenticated(mut user): Authenticated<User>,
    Valid(form): Valid<GitHubToken>,
) -> laravel::Result<Redirect> {
    let github_token = crypt::encrypt_string(&form.token)?;

    update!(user { github_token: Some(github_token) }).await?;

    Ok(Redirect::to("/settings"))
}
```

<a name="decrypting-a-value"></a>
### 解密一个值

你可以用 `decrypt_string` 解密值。当值无法解密时（例如有人修改了它，或者它是用你已经没有的密钥加密的），它会返回错误。下面这个处理器会解密上面处理器存储的令牌，以同步用户的仓库：

```rust
use laravel::crypt;
use laravel::prelude::*;

pub async fn sync(user: Authenticated<User>) -> laravel::Result<Redirect> {
    let Some(encrypted) = &user.github_token else {
        return Ok(Redirect::to("/settings"));
    };

    let Ok(token) = crypt::decrypt_string(encrypted) else {
        return Ok(
            Redirect::to("/settings")
                .with("status", "Please connect your GitHub account again."),
        );
    };

    // 使用该令牌调用 GitHub……

    Ok(Redirect::to("/repositories"))
}
```

当你不需要处理失败时，可以用 `crypt::decrypt_string(encrypted)?` 直接返回错误，请求则会收到服务器错误。

<a name="encrypting-other-types"></a>
### 加密其他类型

要加密非字符串的值（例如结构体），请使用 `encrypt`。它会以 JSON 形式加密任何实现了 `Serialize` 的值，而 `decrypt` 会把它还原为你的类型。下面这个[社交登录](/rust/docs/social-login)回调会把 GitHub 签发的令牌存储到可为空的 `github_token` 列中：

```rust
use laravel::auth::social::{self, Provider};
use laravel::crypt;
use laravel::model::update;
use laravel::prelude::*;

pub async fn github_callback(
    Authenticated(mut user): Authenticated<User>,
) -> laravel::Result<Redirect> {
    let token = social::user(Provider::GITHUB).await?.token;

    let github_token = crypt::encrypt(token)?;

    update!(user { github_token: Some(github_token) }).await?;

    Ok(Redirect::to("/repositories"))
}
```

读取该列时，请指定 `decrypt` 应返回的类型：

```rust
if let Some(encrypted) = &user.github_token {
    let token: social::Token = crypt::decrypt(encrypted)?;

    // 使用 token.access 调用 GitHub……
}
```

<a name="encrypting-model-columns"></a>
## 加密模型列

当在模型上存储敏感值（例如在设置页面输入的第三方 API 令牌）时，请把字段声明为 `Encrypted<String>`。Laravel 会在创建和更新时自动加密该值，并在加载模型时解密，因此你的应用代码处理的是明文，而数据库只存储密文。

密文比它加密的值更长，而且长度会变化，因此在迁移中把该列设为 `text` 类型，例如 `table.text("github_token").nullable()`。然后在模型上声明该字段：

```rust
// src/models/user.rs
use laravel::crypt::Encrypted;
use laravel::model::model;

#[model]
pub struct User {
    pub id: i64,
    pub name: String,
    #[serde(skip)]
    pub github_token: Option<Encrypted<String>>,
}
```

与[密码哈希](/rust/docs/hashing)一样，加密值默认不会出现在序列化响应中。`Encrypted<T>` 会把它的 `Debug` 输出隐去为 `Encrypted([redacted])`，并且不实现 `Serialize`，因此除非字段标有 `#[serde(skip)]`，模型将无法编译。当响应确实需要明文值时，请手动传入。

创建或更新接受明文值。例如，下面这个处理器会存储从设置表单提交的 API 令牌：

```rust
use laravel::model::update;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct GitHubToken {
    #[validate(required)]
    token: String,
}

pub async fn store(
    Authenticated(mut user): Authenticated<User>,
    Valid(form): Valid<GitHubToken>,
) -> laravel::Result<Redirect> {
    update!(user { github_token: &form.token }).await?;

    Ok(Redirect::to("/settings"))
}
```

加载后的模型保存的是解密后的值。`Encrypted<String>` 会解引用为 `String`（以及 `&str`）并实现 `AsRef<str>`，因此你可以直接把它传给期望 `&str` 或 `impl AsRef<str>` 的函数：

```rust
use laravel::http::client;
use laravel::prelude::*;

pub async fn sync(user: Authenticated<User>) -> laravel::Result<Redirect> {
    let Some(token) = &user.github_token else {
        return Ok(Redirect::to("/settings"));
    };

    let response = client::get("https://api.github.com/user/repos")
        .token(token)
        .await?;

    // ...

    Ok(Redirect::to("/repositories"))
}
```

加载时会先用当前密钥解密，然后依次尝试 `APP_PREVIOUS_KEYS` 中的每个密钥。当没有任何密钥能解密某个值时（例如它是由你已经没有的密钥加密的），查询会失败，并给出指明该列名的错误。

<a name="encrypted-lists-and-structs"></a>
### 列表与结构体

要加密列表或映射，请把字段声明为 `Encrypted<Vec<T>>`、`Encrypted<HashMap<K, V>>` 或 `Encrypted<serde_json::Value>`，Laravel 会加密其 JSON。下面这个字段保存用户的二次验证恢复代码：

```rust
use laravel::crypt::Encrypted;

#[serde(skip)]
pub recovery_codes: Option<Encrypted<Vec<String>>>,
```

创建或更新接受明文列表，例如 `update!(user { recovery_codes: codes })`；加载后的字段会解引用到该列表，因此 `user.recovery_codes.as_ref().map(|codes| codes.len())` 可以统计恢复代码数量。

要加密自己的结构体，请像处理 JSON 列那样在其上派生 [`db::Json`](/rust/docs/database#json-collections-and-identifiers)。下面这个例子中，一个项目存储了它在每次部署后调用的 webhook 的 URL 和签名密钥：

```rust
use laravel::crypt::Encrypted;
use laravel::db;
use laravel::model::{model, update};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize, db::Json)]
pub struct DeployHook {
    pub url: String,
    pub secret: String,
}

#[model]
pub struct Project {
    pub id: i64,
    #[serde(skip)]
    pub deploy_hook: Option<Encrypted<DeployHook>>,
}

let hook = DeployHook { url, secret };

update!(project { deploy_hook: hook }).await?;
```

[社交登录](/rust/docs/social-login)的 `Token` 类型也可以在 `Encrypted<Token>` 中用于存储 OAuth 令牌。`Encrypted<String>` 加密原始字符串，而其他类型会先序列化为 JSON。

<a name="querying-encrypted-columns"></a>
### 查询加密列

由于对同一个值加密两次会产生不同的密文，数据库无法直接按加密值过滤。因此，像 `User::github_token` 这样的类型化列不会暴露值比较方法（`User::github_token.eq(token)` 将无法编译），不过 `is_null()` 在 `Option` 列上仍然可用。当你需要通过秘密（例如 API key）查找记录时，请在旁边一个单独建索引的列中存储单向[哈希](/rust/docs/hashing)，并改为查询该列。

<a name="re-encrypting-columns"></a>
### 用新密钥重新加密列

[轮换加密密钥](#gracefully-rotating-encryption-keys)之后，现有数据库行在重写之前仍会用旧密钥加密。在更新中给该列赋值会使用当前密钥重新加密它，而保持不变则会跳过写入。在从 `APP_PREVIOUS_KEYS` 中移除旧密钥之前，请检查 `uses_previous_key()` 来找出仍需要重新加密的行：

```rust
use laravel::console::{Console, command};
use laravel::model::update;
use laravel::stream::TryStreamExt;

use crate::models::User;

/// 使用当前密钥加密每个用户的 GitHub 令牌。
#[command("users:reencrypt-tokens")]
pub async fn reencrypt_tokens(console: &mut Console) -> laravel::Result<()> {
    let mut users = User::query().filter(!User::github_token.is_null()).lazy_by_id(100);

    while let Some(mut user) = users.try_next().await? {
        let Some(token) = user.github_token.clone() else {
            continue;
        };

        if token.uses_previous_key() {
            update!(user { github_token: token.into_inner() }).await?;
        }
    }

    console.success("Tokens re-encrypted.");

    Ok(())
}
```
