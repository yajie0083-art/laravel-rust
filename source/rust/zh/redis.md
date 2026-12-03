# Redis

- [简介](#introduction)
- [配置](#configuration)
    - [集群](#clusters)
- [运行命令](#running-commands)
    - [选择连接](#choosing-a-connection)
    - [其他命令与返回类型](#other-commands-and-return-types)
- [管道与事务](#pipelines-and-transactions)
    - [Lua 脚本](#lua-scripts)
- [发布 / 订阅](#pubsub)
- [阻塞命令](#blocking-commands)
- [连接丢失](#lost-connections)
- [在运行时添加连接](#adding-connections-at-runtime)

<a name="introduction"></a>
## 简介

[Redis](https://redis.io) 是一个开源的内存键值存储，支持字符串、哈希、列表、集合和有序集合，非常适合跨多台应用服务器共享计数器、排行榜和分布式锁。Laravel 在 [`redis`](https://docs.rs/redis) crate 之上提供了具名 Redis 连接，其配置方式与[数据库连接](/rust/docs/database)类似。

Redis 支持通过 `redis` Cargo feature 启用，该 feature 默认关闭。请在 `Cargo.toml` 中启用它：

```toml
[dependencies]
laravel-rust = { version = "0.1", features = ["redis"] }
```

不启用该 feature 时，`laravel::redis` 模块不会被编译。启用它还会让[缓存](/rust/docs/cache#the-redis-store)、[会话](/rust/docs/session#redis-sessions)和[队列](/rust/docs/queues#redis)可以把数据存进 Redis。

<a name="configuration"></a>
## 配置

应用的 Redis 设置位于 `config.redis`，它同样完全兼容 Valkey，包括 [Laravel Cloud](https://laravel.com/cloud) 上托管的 Laravel Valkey。它定义了两个连接：大多数代码使用的 `default`，以及缓存存储使用的 `cache`。两者读取相同的环境变量，默认值已按本地 Redis 服务器预配置好：

| 连接 | URL | 默认数据库 |
| --- | --- | --- |
| `default` | `REDIS_URL`，或 `redis://127.0.0.1:6379` | `REDIS_DB`，或 0 |
| `cache` | `REDIS_URL`，或 `redis://127.0.0.1:6379` | `REDIS_CACHE_DB`，或 1 |

缓存使用自己独立的数据库，因此清空缓存不会抹掉应用的数据。URL 中的数据库（例如 `redis://redis.internal:6379/2` 里的 `2`）反而会同时作用于这两个连接，所以除非你希望它们共用一个数据库，否则请省略它。

URL 还包含 scheme、主机以及凭据。`redis://` 通过 TCP 连接，`rediss://` 通过 TLS 连接，`redis+unix:///run/redis.sock` 通过 Unix socket 连接：

```ini
REDIS_URL=rediss://app:secret@redis.internal:6380
```

请对在 URL 中有特殊含义的字符进行百分号编码，例如 `@`、`:`、`/` 和 `#`，因此密码 `p@ss` 会变成 `p%40ss`。

当你需要 `default` 和 `cache` 之外的额外 Redis 连接时，请创建一个 `src/config/redis.rs` [配置文件](/rust/docs/configuration#config-files)。以 `Redis::from_env` 为基础，它已经包含了这两个连接，然后添加你自己的连接。下面这个例子在数据库 2 上添加一个 `reports` 连接：

```rust
// src/config/redis.rs
use laravel::config::redis::{ConnectionConfig, Redis};
use laravel::config::{self, Env};

#[config::section]
fn redis(env: &Env) -> Redis {
    let mut redis = Redis::from_env(env);

    redis.add_connection(
        "reports",
        ConnectionConfig::new("redis://reports.internal:6379").database(2),
    );

    redis
}
```

然后把该文件加入 `src/config/mod.rs`：

```rust
mod redis;
```

默认情况下，连接使用 1 秒的连接超时和 5 秒的响应超时。你可以在 `ConnectionConfig` 上覆盖其中任意一项，例如 `.response_timeout(10.seconds())`。

> [!WARNING]
> 队列键（例如 `queues:{default}`）以及你自己存储的键都没有应用前缀。如果你的生产环境和预发布环境共用一个 Redis 服务器，请用 `REDIS_DB` 和 `REDIS_CACHE_DB` 让它们各自使用独立的数据库。否则一个环境的队列工作进程会执行另一个环境的任务。

<a name="clusters"></a>
### 集群

如果你的应用使用 [Redis 集群](https://redis.io/docs/latest/operate/oss_and_stack/management/scaling/)，请在 `src/config/redis.rs` 中列出一个或多个种子节点，客户端会自动发现其余的拓扑：

```rust
redis.add_connection("sessions", ConnectionConfig::cluster([
    "redis://10.0.0.1:6379",
    "redis://10.0.0.2:6379",
]));
```

Redis 集群只支持数据库 `0`。多键命令和事务要求所有涉及的键位于同一个哈希槽中，因此请用哈希标签把相关的键归到一起，例如 `{user:42}:name` 和 `{user:42}:email`。集群连接不支持[发布 / 订阅](#pubsub)或[阻塞命令](#blocking-commands)。

<a name="running-commands"></a>
## 运行命令

你可以直接在 `laravel::redis` 上调用常用的 Redis 命令，让它们在默认连接上执行。例如，这个处理器递增文章的浏览计数并返回更新后的数值：

```rust
use laravel::prelude::*;
use laravel::redis;

pub async fn view(Params(id): Params<i64>) -> laravel::Result<Json<isize>> {
    let views = redis::incr(format!("post:{id}:views"), 1).await?;

    Ok(Json(views))
}
```

每个辅助函数都返回具体的 Rust 类型，例如 `get` 返回 `Option<String>`，`lrange` 返回 `Vec<String>`，`incr` 返回 `isize`，`exists` 返回 `bool`，`hgetall` 返回 `HashMap<String, String>`。查询不存在的键会返回 `None` 或空集合，而不是报错：

```rust
redis::set("name", "Taylor").await?;

let name = redis::get("name").await?;
let names = redis::lrange("names", 5, 10).await?;
```

顶层辅助函数覆盖字符串与键（`get`、`set`、`set_ex`、`set_nx`、`del`、`exists`、`expire`、`ttl`、`incr`、`decr`）、哈希（`hget`、`hset`、`hdel`、`hgetall`）、列表（`lpush`、`rpush`、`lpop`、`rpop`、`lrange`、`llen`）、集合（`sadd`、`srem`、`smembers`、`sismember`）和有序集合（`zadd`、`zrem`、`zrange`、`zscore`）。要在默认连接上运行其他任意 Redis 命令，请导入 `Commands` 并在 `redis::default_connection()?` 上调用它：

```rust
use laravel::redis::{self, Commands};

let mut redis = redis::default_connection()?;

let names = redis.mget(&["user:1:name", "user:2:name"]).await?;
let token = redis.get_del("invite:42").await?;
```

要让键自动过期，请给 `set_ex` 或 `expire` 传入时长，例如 `5.minutes()`：

```rust
redis::expire("name", 5.minutes()).await?;
```

由于 Redis 的值以字符串存储，存储结构化 Rust 类型时请自行序列化。例如，这些处理器用 JSON 存储和读取用户的偏好设置：

```rust
use laravel::prelude::*;
use laravel::redis;
use serde::Serialize;

#[laravel::input]
#[derive(Serialize)]
pub struct Preferences {
    pub theme: String,
}

pub async fn update(
    Params(id): Params<i64>,
    Json(preferences): Json<Preferences>,
) -> laravel::Result<()> {
    let json = serde_json::to_string(&preferences)?;

    redis::set(format!("user:{id}:preferences"), json).await?;

    Ok(())
}

pub async fn show(Params(id): Params<i64>) -> laravel::Result<Json<Option<Preferences>>> {
    let json = redis::get(format!("user:{id}:preferences")).await?;

    Ok(Json(json.map(|json| serde_json::from_str(&json)).transpose()?))
}
```

<a name="choosing-a-connection"></a>
### 选择连接

调用 `redis::default_connection()` 访问默认连接，或调用 `redis::connection(name)` 访问其他已配置的连接：

```rust
use laravel::redis::{self, Commands};

let mut reports = redis::connection("reports")?;

reports.hset("report:42", "status", "done").await?;
reports.expire("report:42", 3600).await?;
```

查找连接的代价很低，返回的是共享连接的轻量句柄，因此请在使用处查找连接，而不要把它们存到结构体上。Laravel 会等到你执行第一条命令时才连接 Redis，所以在命令真正运行之前不会出现连接错误。

<a name="other-commands-and-return-types"></a>
### 其他命令与返回类型

要把回复解码成其他类型（例如原始字节），请通过 `client::AsyncCommands` 调用命令：

```rust
use laravel::redis::{self, client::AsyncCommands};

let mut redis = redis::default_connection()?;

let avatar: Option<Vec<u8>> = AsyncCommands::get(&mut redis, "avatar:42").await?;
```

对于没有类型化辅助方法的命令，请用 `command` 构建命令，用 `arg` 附加参数，然后 await 它。请标注期望的返回类型，或用 `let () =` 绑定回复以忽略它：

```rust
let info: String = redis.command("CLIENT").arg("INFO").await?;
```

<a name="pipelines-and-transactions"></a>
## 管道与事务

当你需要一次性向 Redis 发送许多命令时，请用 `pipeline` 把它们批处理成一次往返，而不是逐个 await 每条命令。Redis 会按顺序执行管道中的命令，不过其他客户端的命令可能穿插其间。例如，下面这个管道重置了一千篇文章的浏览计数（对每条命令调用 `ignore`，以便丢弃它的回复）：

```rust
use laravel::redis;

let () = redis::default_connection()?
    .pipeline(|pipe| {
        for id in 1..=1000 {
            pipe.set(format!("post:{id}:views"), 0).ignore();
        }
    })
    .await?;
```

当你的命令必须原子地执行、不允许其他客户端穿插其间时，请改用 `transaction`。它会把所有命令放在单个 `MULTI` / `EXEC` 块中发送，并以元组的形式返回结果：

```rust
let (user_visits, total_visits): (i64, i64) = redis::default_connection()?
    .transaction(|tx| {
        tx.incr("user_visits", 1).incr("total_visits", 1);
    })
    .await?;
```

由于 Redis 在收到整个块之后才会一起执行事务中的每条命令，某条命令无法查看同一事务中更早命令的结果。当你需要基于中间值做条件判断时，请使用 Lua 脚本。

<a name="lua-scripts"></a>
### Lua 脚本

Lua 脚本在 Redis 服务器上原子执行，同时允许你读取值并根据结果分支。请把脚本传给 `eval`，用 `key` 附加键名（在 Lua 中暴露为 `KEYS`），用 `arg` 附加其他参数（在 Lua 中暴露为 `ARGV`）。例如，下面这个脚本递增一个计数器，并在第一个计数器超过五时再递增第二个计数器：

```rust
use laravel::redis;

let counter: i64 = redis::default_connection()?
    .eval(r#"
        local counter = redis.call("incr", KEYS[1])

        if counter > 5 then
            redis.call("incr", KEYS[2])
        end

        return counter
    "#)
    .key("first-counter")
    .key("second-counter")
    .await?;
```

要了解更多关于编写 Redis 脚本的内容，请参阅 [Redis Lua 脚本编程文档](https://redis.io/docs/latest/develop/programmability/eval-intro/)。

<a name="pubsub"></a>
## 发布 / 订阅

Redis 的发布 / 订阅让一个进程把消息广播给任意数量的监听进程。例如，处理器可以在订单发货时发布一个事件，好让订阅 `orders` 频道的每个进程都能收到它。调用 `publish` 时可以传入任意 `Serialize` 值；字符串和数字以纯文本发送，结构体则序列化为 JSON：

```rust
use laravel::redis;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
pub struct OrderShipped {
    pub id: i64,
}

redis::default_connection()?.publish("orders", OrderShipped { id: 42 }).await?;
redis::default_connection()?.publish("news", "We're open").await?;
```

调用 `subscribe` 会打开一个专用连接，并返回传入消息的异步流。由于订阅者会一直监听直到被停止，请把它放在[控制台命令](/rust/docs/console)中运行：

```rust
use laravel::redis;
use laravel::stream::StreamExt;

let mut messages = redis::default_connection()?.subscribe("orders").await?;

while let Some(message) = messages.next().await {
    let order: OrderShipped = message.json()?;

    // 处理已发货的订单……
}
```

每个 `Message` 提供以下方法：

| 方法 | 返回 |
| --- | --- |
| `channel()` | 消息发布所在的频道 |
| `pattern()` | 模式订阅中它匹配到的模式，没有则为 `None` |
| `body()` | 发布时的原始消息字节 |
| `text()` | 消息载荷的 UTF-8 文本 |
| `json::<T>()` | 从 JSON 反序列化得到的消息载荷 |

你可以传入 `&["orders", "refunds"]` 之类的切片一次订阅多个频道，或调用 `psubscribe("users.*")` 订阅匹配某个 glob 模式的所有频道。丢弃该流会自动取消订阅。

如果订阅的连接丢失，它会尝试重连最多 30 秒，之后结束该流并退出你的 `while let` 循环。由于 Redis 在订阅者断开期间不会缓存消息，重连期间发布的消息会丢失。要保证送达，请改用[队列](/rust/docs/queues)。

<a name="blocking-commands"></a>
## 阻塞命令

默认情况下，每个请求共用一个多路复用的连接（每个具名 Redis 连接一个）。在那个共享连接上运行 `BLPOP` 之类的阻塞命令会让等待它的其他请求停滞，而 `WATCH` 会干扰其他请求的事务。请改为在专用连接上运行阻塞命令。

例如，下面这个工作进程最多等待 5 秒，从 `uploads` 列表中取一个条目，返回列表名和条目，超时则返回 `None`：

```rust
use laravel::redis::{self, Commands};

let mut worker = redis::default_connection()?.dedicated().await?;

let upload: Option<[String; 2]> = worker.blpop("uploads", 5.0).await?;
```

`dedicated` 会向同一服务器和数据库打开一个独立的连接，不设响应超时，并在被丢弃时关闭。专用连接不会自动重连，因此发生错误时请新开一个。

<a name="lost-connections"></a>
## 连接丢失

当 Redis 重启或发生故障转移时，Laravel 会在下一条命令上自动打开新的连接。连接断开时正在进行的读命令（例如 `GET`）会重试一次；而写命令会返回错误，因为服务器可能已经执行过它们。

一些 Redis 服务器和代理会关闭空闲连接。如果服务器超过五秒没有响应，Laravel 会在下一条命令之前发送 `PING`。如果连接已丢失，Laravel 会在发送命令之前打开新连接。

<a name="adding-connections-at-runtime"></a>
## 在运行时添加连接

当某个 Redis 连接的 URL 直到启动时才能确定（例如从数据库中加载的连接），你可以在 `src/app.rs` 的 `booted` 钩子中添加或替换连接：

```rust
use laravel::config::redis::ConnectionConfig;
use laravel::redis::RedisManager;

Application::configure().booted(async |app| {
    app.resolve::<RedisManager>().await?.add_connection(
        "reports",
        ConnectionConfig::new("redis://reports.internal:6379"),
    );

    Ok(())
});
```

你也可以直接在处理器或控制台命令中调用 `redis::manager().add_connection(..)` 和 `redis::manager().remove_connection(..)`。已经在使用被替换或已移除连接的任何请求都会正常完成，旧连接会在它们结束后关闭。由于注册的连接会一直保留在内存中直到被移除，退役按租户分配的服务器之类的动态连接时，请务必调用 `remove_connection`。
