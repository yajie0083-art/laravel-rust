# 哈希

- [简介](#introduction)
- [配置](#configuration)
- [基本用法](#basic-usage)
    - [哈希密码](#hashing-passwords)
    - [存储哈希](#storing-hashes)
    - [验证密码是否与哈希匹配](#verifying-that-a-password-matches-a-hash)
    - [判断密码是否需要重新哈希](#determining-if-a-password-needs-to-be-rehashed)

<a name="introduction"></a>
## 简介

`laravel::hash` 模块使用 bcrypt 为用户密码生成哈希。Bcrypt 是处理密码的绝佳选择，因为你可以调整哈希所需的时间，并随着硬件速度提升而调高它。哈希密码时慢一点是好事：每次猜测耗时越长，攻击者破解窃取到的哈希所需的时间就越久。

在大多数应用中，你不需要直接调用这个模块。[认证](/rust/docs/authentication)会自动验证和更新密码哈希，而 [`create!` 和 `update!`](/rust/docs/models#creating-models) 会对赋值给 `PasswordHash` 列的明文密码进行哈希。当你在模型写入之外需要哈希时，请直接调用 `hash::make`。

<a name="configuration"></a>
## 配置

默认情况下，Laravel 使用成本因子为 `12` 的 bcrypt 为密码生成哈希。你可以通过 `BCRYPT_ROUNDS` 调整工作因子，每增加 1，哈希时间就会翻倍：

```ini
BCRYPT_ROUNDS=12
```

使用 [`for_testing`](/rust/docs/testing#configuring-your-tests) 的测试会自动使用更少的轮数进行哈希，以保持速度。

<a name="basic-usage"></a>
## 基本用法

<a name="hashing-passwords"></a>
### 哈希密码

你可以调用 `make` 来哈希密码。它返回一个 [`PasswordHash`](#storing-hashes)，可存入你的 users 表。下面这个注册处理器会哈希表单中的密码并创建用户：

```rust
use laravel::hash::{self, Password};
use laravel::model::create;
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct SignUp {
    #[validate(required, max_length(255))]
    name: String,
    #[validate(required, email)]
    email: String,
    #[validate(required, password, confirmed)]
    password: Password,
}

pub async fn sign_up(Valid(form): Valid<SignUp>) -> laravel::Result<Redirect> {
    let password = hash::make(&form.password).await?;

    create!(User { name: &form.name, email: &form.email, password }).await?;

    Ok(Redirect::to("/login"))
}
```

由于 `create!` 和 `update!` 在给 `PasswordHash` 列赋值时会自动哈希明文密码，上面的处理器可以跳过 `hash::make`，直接传入 `password: &form.password`。当你在模型操作之外需要哈希时，请自行调用 `hash::make`。

<a name="password-fields"></a>
#### 密码字段

请在表单中把密码字段声明为 `Password` 而不是 `String`。它的调试输出是 `Password([redacted])`，因此明文密码不会进入你的日志。

`Password` 还会强制执行 bcrypt 的长度限制。Bcrypt 只使用密码的前 72 个字节，因此 `make` 会用 `422` 错误拒绝更长的输入。而 `Password` 字段会让验证失败，并给该字段附加一条错误消息供展示给用户。

<a name="storing-hashes"></a>
### 存储哈希

请把哈希存储在 `PasswordHash` 字段中。[数据库查询](/rust/docs/database)会把它作为文本绑定和读取，它的调试输出是 `PasswordHash([redacted])`：

```rust
use laravel::hash::PasswordHash;
use laravel::model::model;

#[model]
pub struct User {
    pub id: i64,
    pub name: String,
    pub email: String,
    #[serde(skip)]
    pub password: PasswordHash,
}
```

`PasswordHash` 不实现 `Serialize`，因此 JSON 响应不会意外包含哈希。派生 `Serialize` 的结构体必须把该字段标记为 `#[serde(skip)]`，否则无法编译。

<a name="verifying-that-a-password-matches-a-hash"></a>
### 验证密码是否与哈希匹配

`hash::check` 函数验证给定的明文密码是否与已存储的 bcrypt 哈希匹配；如果密码不匹配或哈希格式错误，则返回 `false`：

```rust
use laravel::hash;

if hash::check(&form.password, &user.password).await {
    // 密码匹配……
}
```

要让用户登录，请改用 [`Auth::attempt`](/rust/docs/authentication#attempting-a-login)。它会为你检查密码，而且无论账户是否存在，失败所需的时间都相同。

<a name="determining-if-a-password-needs-to-be-rehashed"></a>
### 判断密码是否需要重新哈希

当已存储的哈希使用的成本因子与当前配置不同时，`needs_rehash` 会返回 `true`。请在 `check` 成功后、你仍持有明文密码时立即重新哈希：

```rust
use laravel::hash;

if hash::check(&form.password, &user.password).await {
    if hash::needs_rehash(&user.password) {
        let password = hash::make(&form.password).await?;
        // 存储新的哈希……
    }

    // 让用户登录……
}
```

`Auth::attempt` 会为你完成这件事，因此在你提高 `BCRYPT_ROUNDS` 之后，每个用户的哈希会在下次登录时升级。新的哈希还会让用户从其[其他设备](/rust/docs/authentication#changing-a-password)退出登录，因此提高轮数会让每个用户从其他设备退出登录一次。
