# 会话

- [简介](#introduction)
    - [配置](#configuration)
    - [数据库会话表](#the-database-session-table)
    - [Redis 会话](#redis-sessions)
- [与会话交互](#interacting-with-the-session)
    - [读取数据](#retrieving-data)
    - [存储数据](#storing-data)
    - [闪存数据](#flash-data)
    - [删除数据](#deleting-data)
    - [重新生成会话 ID](#regenerating-the-session-id)
- [自定义会话存储](#session-stores-of-your-own)
- [测试](#testing)

<a name="introduction"></a>
## 简介

由于 HTTP 是无状态的，会话提供了一种在多次请求之间保存用户信息的方式。例如，会话记录谁处于登录状态、保存用户选择的颜色主题，或者在重定向之间传递状态消息。

Laravel 的 `StartSession` 中间件会在每个请求开始时加载会话，并在发送响应时保存它。由于 `web` [中间件组](/rust/docs/middleware#middleware-groups)包含 `StartSession`，`src/routes/web.rs` 中的每个路由都自动可以访问会话。`src/routes/api.rs` 中的路由是无状态的，不会启动会话。

<a name="configuration"></a>
### 配置

`SESSION_DRIVER` 环境变量配置 Laravel 把会话数据存储在哪里。新应用使用 `database` 驱动，它对大多数应用来说都是合适的选择，因为每台服务器共享同一份会话，而且会话能在部署后继续存在。

Laravel 内置了几种会话驱动：

- `database` 把会话存储在数据库的[一张表](#the-database-session-table)中。
- `redis` 把会话存储在 [Redis / Valkey](#redis-sessions) 中。
- `file` 把会话存储在磁盘上的 `storage/framework/sessions` 中。
- `cookie` 把会话存储在加密的 Cookie 中，不需要服务端存储。当 `SESSION_DRIVER` 未设置时，它是默认值。
- `memory` 把会话存储在内存中，服务器重启时会清空，因此非常适合测试。

会话在闲置 `SESSION_LIFETIME` 分钟（默认 120 分钟）后过期。`cookie` 驱动始终加密会话数据。如果也要加密其他驱动存储的会话数据，请设置 `SESSION_ENCRYPT=true`：

```ini
SESSION_DRIVER=database
SESSION_LIFETIME=120
SESSION_ENCRYPT=false
```

你可以用下面这些环境变量自定义会话 Cookie 本身，不过默认值对大多数应用来说已经够用：

| 变量 | 作用 | 默认值 |
| --- | --- | --- |
| `SESSION_COOKIE` | Cookie 的名称 | 应用名称，形式为 `my_app_session` |
| `SESSION_DOMAIN` | Cookie 的 `Domain` | 无 |
| `SESSION_SECURE_COOKIE` | Cookie 是否只通过 HTTPS 发送 | 当 `APP_URL` 为 `https` 时 |
| `SESSION_SAME_SITE` | Cookie 的 `SameSite` | `lax` |
| `SESSION_EXPIRE_ON_CLOSE` | 浏览器关闭时会话是否结束 | `false` |

只要会话数据保持较小，`cookie` 驱动就能很好地工作。浏览器会忽略大于 4 KB 的 Cookie，而这个上限还包括表单提交失败后闪存的旧输入和验证错误，因此一个较长的文本字段就可能让 Cookie 溢出。在调试模式和测试中，超出 Cookie 大小限制的会话会导致请求失败。如果你遇到这个限制，请减少会话中存储的数据，或者改用 `database` 或 `redis` 驱动。

<a name="the-database-session-table"></a>
### 数据库会话表

`database` 驱动把会话存储在 `sessions` 表中。新应用的初始迁移会连同 `users` 表一起包含这张表。如果你的应用还没有这张表，请添加一个只包含 `session::table!` 宏的[迁移](/rust/docs/migrations)，该宏会创建这张表：

```rust
// database/migrations/2026_01_01_000000_create_sessions_table.rs
laravel::session::table!();
```

如果你想修改这张表，例如因为用户以 UUID 作为主键而要在 `user_id` 中存储 UUID，请用该宏所代表的迁移替换它，然后进行编辑。对于 UUID，请用 `table.uuid("user_id")` 定义 `user_id`：

```rust
// database/migrations/2026_01_01_000000_create_sessions_table.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("sessions", |table| {
            table.string("id").primary();
            table.big_integer("user_id").nullable().index();
            table.string("ip_address").length(45).nullable();
            table.text("user_agent").nullable();
            table.long_text("payload");
            table.timestamp("last_activity").index();
        })
        .await
}
```

每一行记录已登录用户的 ID、IP 地址以及该会话最近一次请求的 user agent，从而可以给用户显示活跃设备列表。

默认情况下，`database` 驱动使用默认的[数据库连接](/rust/docs/database#configuration)和名为 `sessions` 的表。要使用其他连接或表名，请设置 `SESSION_CONNECTION` 或 `SESSION_TABLE`。

你不需要安排清理任务，因为 Laravel 会通过[抽奖](/rust/docs/lottery)在每 100 个请求中的 2 个上自动删除过期的行。要自定义这些清理概率，请设置 `src/config/session.rs` 中的 `lottery` 字段：

```rust
// src/config/session.rs
use laravel::config::session::Session;
use laravel::config::{self, Env};
use laravel::lottery::Lottery;

#[config::section]
fn session(env: &Env) -> Session {
    Session {
        lottery: Lottery::odds(1, 50),
        ..Session::from_env(env)
    }
}
```

<a name="redis-sessions"></a>
### Redis 会话

要把会话存储在 Redis 中，请在 `Cargo.toml` 中为 `laravel-rust` 添加 Laravel 的 `redis` Cargo feature：

```toml
[dependencies]
laravel-rust = { version = "0.1", features = ["database-postgres", "redis"] }
```

然后在 `.env` 文件中选择 `redis` 驱动：

```ini
SESSION_DRIVER=redis
```

该驱动使用默认的 [Redis 连接](/rust/docs/redis#configuration)，或者由 `SESSION_CONNECTION` 指定的连接。Redis 会自动让闲置的会话过期；默认情况下，会话使用的 Redis 数据库与缓存分开，因此清空缓存不会让用户退出登录。

<a name="interacting-with-the-session"></a>
## 与会话交互

要在处理器中读写会话数据，请接收一个 `Session` 参数。`Session` 已包含在 [prelude](/rust/docs/prelude) 中：

```rust
use laravel::prelude::*;

pub async fn show(session: Session) -> String {
    let theme: Option<String> = session.get("theme");

    format!("You're using the {} theme", theme.as_deref().unwrap_or("light"))
}
```

路由中间件也可以接收 `Session` 参数。在没有运行 `StartSession` 的路由（例如 `api` 路由）上接收 `Session`，会让请求以服务器错误失败。如果你的处理器已经接收了 `Request` 参数，或者运行在可能没有会话的路由上，请改用 `request.session()`，它返回 `laravel::Result<&Session>`。

> [!NOTE]
> Laravel 会在处理器返回之后、发送响应体之前保存会话。如果你返回[流式响应](/rust/docs/responses#streamed-responses)，请务必在处理器中、返回流之前完成会话修改。

<a name="retrieving-data"></a>
### 读取数据

`get` 方法从会话中读取一个条目，并把它反序列化为你指定的类型。如果键不存在，或者存储的值与请求的类型不匹配，它会返回 `None`。你可以使用「点」记法读取嵌套的值：

```rust
let theme: Option<String> = session.get("settings.theme");

let locale: String = session.get("settings.locale").unwrap_or_else(|| "en".to_owned());
```

要检查某个条目是否存在且不为 `null`，请使用 `has`。要检查某个键是否存在（即使它的值为 `null`），请使用 `exists`：

```rust
if session.has("settings") {
    // ...
}

if session.exists("settings") {
    // ...
}
```

要一步读取某个条目并从会话中删除它，请使用 `pull`。要把会话中的所有条目作为 JSON 映射读取出来，请使用 `all`：

```rust
let coupon: Option<String> = session.pull("coupon");

let data = session.all();
```

<a name="storing-data"></a>
### 存储数据

要在会话中存储条目，请调用 `put`，传入键和任何实现了 `Serialize` 的值：

```rust
session.put("theme", "dark");
```

你也可以使用「点」记法存储嵌套的值。Laravel 会自动创建嵌套的 JSON 对象，因此你之后可以用 `session.get("settings")` 把它读回结构体（或 `serde_json::Value`）：

```rust
#[derive(Deserialize)]
pub struct Settings {
    pub theme: String,
    pub locale: String,
}

session.put("settings.theme", "dark");
session.put("settings.locale", "fr");

let settings: Option<Settings> = session.get("settings");
```

<a name="flash-data"></a>
### 闪存数据

有时你只想把某个条目在会话中保留到下一次请求，例如表单提交后的确认横幅。`flash` 方法会把值存储到当前请求和下一次请求，之后 Laravel 就会删除它：

```rust
use laravel::prelude::*;

pub async fn store(session: Session) -> laravel::Result<Redirect> {
    // 创建文章...

    session.flash("status", "Post published!");

    Ok(Redirect::to("/posts"))
}
```

在下一次请求中，用 `session.get("status")` 读取闪存的值。你也可以在重定向对象上用 [`with`](/rust/docs/responses#redirecting-with-flashed-session-data) 直接闪存数据：

```rust
Ok(Redirect::to("/posts").with("status", "Post published!"))
```

如果你需要让闪存数据再多保留一次请求，请调用 `reflash` 保留所有闪存条目，或者调用 `keep` 只保留特定的键：

```rust
session.reflash();
session.keep(["status", "error"]);
```

如果只想为当前请求闪存一个条目，请使用 `now`：

```rust
session.now("status", "Post published!");
```

<a name="deleting-data"></a>
### 删除数据

要从会话中删除单个条目，请调用 `forget`。要一次清空会话中的所有数据，请调用 `flush`。调用 `flush` 会保留会话的 [CSRF 令牌](/rust/docs/csrf)，因此用户已经打开的页面上的表单仍然可以提交：

```rust
session.forget("coupon");

session.flush();
```

<a name="regenerating-the-session-id"></a>
### 重新生成会话 ID

重新生成会话 ID 可以防止攻击者在用户登录前，把一个已知的会话 ID 植入用户浏览器，从而利用会话固定攻击。Laravel 的[认证](/rust/docs/authentication)会在用户登录时自动重新生成会话 ID；但如果你自己实现登录流程，请调用 `regenerate`。你现有的会话数据会在新 ID 下保留：

```rust
session.regenerate()?;
```

当用户退出登录时，请调用 `invalidate`，一步清空所有会话数据并生成新的会话 ID。如果你使用 Laravel 内置的认证，[`auth.logout()`](/rust/docs/authentication#logging-out) 已经替你调用了 `invalidate`：

```rust
session.invalidate()?;
```

`regenerate` 和 `invalidate` 都会生成新的 CSRF 令牌。对于 `database` 或 `redis` 这样的服务端驱动，旧会话 ID 会立即失效。由于 `cookie` 驱动在服务端不存储任何状态，旧会话 Cookie 的副本在过期前仍然有效，因此如果退出登录必须在所有地方撤销会话，请使用服务端驱动。

<a name="session-stores-of-your-own"></a>
## 自定义会话存储

如果你需要把会话存储到 Laravel 内置驱动不支持的后端中，例如 Memcached，请实现 `SessionStore` trait：

```rust
use std::time::Duration;

use laravel::session::{Identity, SessionStore, Write};

pub struct MemcachedStore {
    // 你的 Memcached 客户端...
}

impl SessionStore for MemcachedStore {
    async fn read(&self, id: &str, lifetime: Duration) -> laravel::Result<Option<String>> {
        // 返回存储在该 ID 下的载荷...
        todo!()
    }

    async fn write(
        &self,
        id: &str,
        payload: String,
        lifetime: Duration,
        identity: &Identity,
        write: Write,
    ) -> laravel::Result<()> {
        // 把载荷存储在该 ID 下，并在 lifetime 之后让它过期...
        todo!()
    }

    async fn destroy(&self, id: &str) -> laravel::Result<()> {
        // 删除存储在该 ID 下的载荷...
        todo!()
    }
}
```

Laravel 会替你完成会话的序列化和加密，因此你的存储只需保存每个载荷，并在读取时原样返回：

- `read` 返回存储在 ID 下的载荷；当会话不存在，或者会话闲置时间超过 `lifetime` 时，返回 `None`。
- `write` 存储载荷。当 `write` 为 `Write::Existing` 时，只在会话仍然存在时才更新记录，这样在请求运行期间被退出登录销毁的会话就会保持销毁状态。对于会记录这些信息的存储，`identity` 包含用户的 ID、IP 地址和 user agent。
- `destroy` 删除会话，例如在会话 ID 被重新生成或作废之后。

还有两个可选方法。如果你的后端不会自动让键过期，请实现 `collect_garbage` 来删除过期的会话；如果你的存储能按用户 ID 查找会话，请实现 `destroy_others`，在用户修改密码时删除该用户的其他会话。

实现存储之后，请在 `src/app.rs` 中把它注册为一个驱动，并用 `SESSION_DRIVER=memcached` 选择它：

```rust
use laravel::prelude::*;

Application::configure()
    .with_services(|app| {
        app.sessions().extend("memcached", |_app| async { Ok(MemcachedStore {}) });
    })
```

工厂会收到[容器](/rust/docs/container)，因此可以解析服务，例如注册为单例的客户端。扩展包也可以在其[服务提供者](/rust/docs/packages#service-providers)的 `register` 方法中调用 `app.sessions().extend(...)` 来注册自定义驱动。

<a name="testing"></a>
## 测试

测试默认使用 `memory` 会话驱动。要给请求预置会话数据，请调用 `with_session`。要断言请求在会话中留下了什么（包括闪存数据），请使用 `assert_session_has` 和 `assert_session_missing`：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn placing_an_order_uses_the_coupon(app: Application) {
    app.post("/orders")
        .with_session(json!({ "coupon": "WELCOME10" }))
        .await
        .assert_session_has("status", "Order placed!")
        .assert_session_missing("coupon");
}
```

如果只想验证会话中存在某个键而不校验具体值，请使用 `assert_session_present`。想了解更多关于用自定义断言检查会话值，或者在多个请求之间保持会话的内容，请查看测试指南中 [Cookie 与会话](/rust/docs/testing#cookies-and-sessions)一节。
