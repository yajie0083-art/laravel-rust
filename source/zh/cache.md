# 缓存

- [简介](#introduction)
- [配置](#configuration)
    - [database 存储](#the-database-store)
    - [Redis 存储](#the-redis-store)
    - [故障转移](#failing-over)
    - [定义自己的存储](#defining-your-own-stores)
- [使用缓存](#using-the-cache)
    - [读取条目](#retrieving-items)
    - [读取并存储](#retrieve-and-store)
    - [陈旧读取并后台刷新](#stale-while-revalidate)
    - [存储条目](#storing-items)
    - [计数器](#counters)
    - [删除条目](#removing-items)
    - [记忆化读取](#memoizing-reads)
- [原子锁](#atomic-locks)
    - [管理锁](#managing-locks)
    - [跨进程管理锁](#managing-locks-across-processes)
    - [刷新锁](#refreshing-locks)
- [日志](#logging)
- [自定义驱动](#custom-drivers)
- [测试](#testing)

<a name="introduction"></a>
## 简介

应用要做的某些工作可能很慢或代价很高，比如生成一份耗时数秒的报表，或者调用一个有速率限制的外部 API。当这些数据并非每次请求都会变化时，你可以把它缓存一段时间，让后续请求直接读取已存储的值，而不必重复执行那项工作。

Laravel 为所有缓存后端提供了统一的 API，让你可以从内存存储起步，随后切换到数据库或 Redis，而无需改动应用代码。例如，下面这个仪表盘处理器最多每 10 分钟统计一次用户数：

```rust
use laravel::cache;
use laravel::prelude::*;

use crate::models::User;

pub async fn show() -> laravel::Result<String> {
    let users: u64 = cache::remember("users:count", 10.minutes(), async || {
        User::query().count().await
    })
    .await?;

    Ok(format!("{users} users"))
}
```

<a name="configuration"></a>
## 配置

环境变量 `CACHE_STORE` 决定 `laravel::cache` 中各个函数默认使用哪个存储。Laravel 内置了几个存储：

| 存储 | 存放位置 |
| --- | --- |
| `memory` | 各进程的内存中，随进程生命周期存在。当未设置 `CACHE_STORE` 时 Laravel 使用它。 |
| `database` | 一张共享的[数据库](/rust/docs/database)表中，按[数据库存储](#the-database-store)进行配置。 |
| `redis` | 一个共享的 [Redis](/rust/docs/redis) 服务器中，按 [Redis 存储](#the-redis-store)进行配置。 |
| `failover` | `database` 存储中，[故障转移](#failing-over)时回退到 `memory`。 |
| `discard` | 哪里都不存。每次读取都未命中，相当于禁用缓存。 |

新应用使用 `database` 存储，因此每个进程和服务器共享同一份缓存数据：

```ini
CACHE_STORE=database
```

如果你的应用运行在单台服务器上，且不要求缓存在重启后仍然存在，那么 `memory` 存储就很合适。

`CACHE_PREFIX` 会被加到每个缓存键前面，避免多个应用共用同一个存储时发生键冲突。它的默认值是根据应用名称生成的前缀，例如 `my_app_cache_`。

<a name="the-database-store"></a>
### database 存储

`database` 存储把缓存值放在 `cache` 表中，把[原子锁](#atomic-locks)放在 `cache_locks` 表中。新应用会在 `create_cache_table` 迁移中创建这两张表，该迁移里只有一个 `cache::tables!` 宏：

```rust
// database/migrations/0001_01_01_000001_create_cache_table.rs
laravel::cache::tables!();
```

在使用 `database` 存储之前，请先运行迁移：

```shell
laravel migrate
```

默认情况下，`database` 存储使用你的默认数据库连接。你可以通过 `DB_CACHE_CONNECTION` 和 `DB_CACHE_TABLE` 把它指向别的连接或表，并用 `DB_CACHE_LOCK_CONNECTION` 和 `DB_CACHE_LOCK_TABLE` 单独定制锁的配置。如果你重命名了表，请用宏所代表的迁移替换该宏，并把表名改成一致：

```rust
// database/migrations/0001_01_01_000001_create_cache_table.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("cache", |table| {
            table.string("key").primary();
            table.medium_text("value");
            table.timestamp("expiration").index();
        })
        .await?;

    tx.schema()
        .create("cache_locks", |table| {
            table.string("key").primary();
            table.string("owner");
            table.timestamp("expiration").index();
        })
        .await
}
```

Laravel 大约每小时会自动清理一次过期行，因此不需要配置定时任务。如果想立刻清理过期条目，可以运行 `cache:prune`（可选传入存储名，以指定要清理的存储）：

```shell
laravel cache:prune
laravel cache:prune reports
```

> [!NOTE]
> 在该存储所用连接的[数据库事务](/rust/docs/database#transactions)中，缓存写入也会参与事务，事务失败时随之回滚。若想让缓存写入不受事务影响，请通过 `DB_CACHE_CONNECTION` 给缓存存储指定一个独立的连接。

<a name="the-redis-store"></a>
### Redis 存储

`redis` 存储把缓存值放在 `cache` [Redis 连接](/rust/docs/redis#configuration)上，把锁放在 `default` 连接上。它同样完全兼容 Valkey，包括 [Laravel Cloud](https://laravel.com/cloud) 上托管的 Laravel Valkey。启用 Laravel 的 `redis` Cargo 特性后（参见 [Redis 指南](/rust/docs/redis)），在 `.env` 文件中选择 `redis` 存储：

```ini
CACHE_STORE=redis
```

如果你想把缓存值或锁路由到不同的 Redis 连接，可以使用 `REDIS_CACHE_CONNECTION` 和 `REDIS_CACHE_LOCK_CONNECTION`。Redis 会自动让键过期，因此无需清理。

> [!WARNING]
> 清空 `redis` 存储会删除该连接所对应 Redis 数据库中的每一个键，不论前缀为何。请像默认配置那样，让 `cache` 连接独占一个 Redis 数据库。当缓存值与锁共用同一个数据库时（例如在[集群](/rust/docs/redis#clusters)中），同名的缓存值和锁会共用同一个 Redis 键，所以要给它们起不同的名字。

<a name="failing-over"></a>
### 故障转移

如果主缓存存储不可用，那么读取或写入缓存的请求就会失败，除非你配置了故障转移。`failover` 存储会按顺序尝试一组存储，某个操作失败时回退到下一个存储。内置的 `failover` 存储先尝试 `database`，再尝试 `memory`：

```ini
CACHE_STORE=failover
```

若要在其他存储之间做故障转移，请[定义一个自定义的 `failover` 存储](#defining-your-own-stores)：

```rust
cache.add_store("failover", StoreConfig::failover(["redis", "database"]));
```

只要有存储开始失败，Laravel 就会记录一条警告日志。故障转移期间不会在存储之间复制数据，而且[原子锁](#atomic-locks)从不故障转移：锁始终作用于列表中的第一个存储，因此在该存储宕机期间加锁会明确地失败。

<a name="defining-your-own-stores"></a>
### 定义自己的存储

大多数应用只需要内置存储。当你需要额外的存储时，比如为缓存报表准备一张专用表，可以新建 `src/config/cache.rs` [配置文件](/rust/docs/configuration#config-files)，以 `Cache::from_env` 为基础添加你的存储：

```rust
// src/config/cache.rs
use laravel::config::cache::{Cache, DatabaseStore};
use laravel::config::{self, Env};

#[config::section]
fn cache(env: &Env) -> Cache {
    let mut cache = Cache::from_env(env);

    cache.add_store(
        "reports",
        DatabaseStore::new()
            .connection("reporting")
            .table("report_cache"),
    );

    cache
}
```

在 `src/config/mod.rs` 中注册该模块：

```rust
mod cache;
```

之后你就可以用 `cache::store("reports")` 按名称访问这个存储。

<a name="using-the-cache"></a>
## 使用缓存

`laravel::cache` 中的顶层函数作用于默认缓存存储。要与其他存储交互，请用存储名调用 `cache::store`；它返回一个拥有相同方法的仓储对象：

```rust
use laravel::cache;

let report: Option<String> = cache::store("reports")?.get("monthly").await?;
```

你可以在处理器、中间件、控制台命令、队列任务以及应用运行的任何其他地方使用缓存。如果你自己派生了一个异步任务并想在任务内访问缓存，请使用 [`laravel::task::spawn`](/rust/docs/tasks#spawned-tasks)，而不是 `tokio::spawn`。

<a name="retrieving-items"></a>
### 读取条目

使用 `cache::get` 以指定类型读取值。如果键不存在或已过期，`get` 返回 `None`。你可以用 `cache::has` 检查某个键是否存在：

```rust
use laravel::cache;

let name: Option<String> = cache::get("user:42:name").await?;

if cache::has("user:42:name").await? {
    // ...
}
```

要读取值并立即把它从缓存中移除，请使用 `cache::pull`：

```rust
let token: Option<String> = cache::pull("invite:42").await?;
```

要在一次调用中获取多个键，请使用 `cache::many`，它返回的值顺序与请求的键顺序一致：

```rust
let names: Vec<Option<String>> = cache::many(["user:1:name", "user:2:name"]).await?;
```

<a name="retrieve-and-store"></a>
### 读取并存储

你经常需要从缓存读取一项数据，并在未命中时把它计算出来。`cache::remember` 在一次调用中同时处理这两件事：如果缓存中有值就直接返回，否则运行你的闭包，并把返回的值存储指定时长。例如，下面这段代码把已发布的文章标题缓存一小时：

```rust
use laravel::cache;
use laravel::prelude::*;

use crate::models::Post;

let titles: Vec<String> = cache::remember("posts:titles", 1.hour(), async || {
    Post::query()
        .filter(!Post::published_at.is_null())
        .pluck(Post::title)
        .await
})
.await?;
```

由于闭包返回的是 `laravel::Result`，你可以在其中使用 `?`。如果闭包返回错误，`remember` 会把这个错误向外传播，不缓存任何内容。

如果多个并发请求同时未命中缓存，每个请求都会运行各自的闭包。当某项工作在同一时间只应执行一次时，请用[原子锁](#atomic-locks)来协调。

<a name="stale-while-revalidate"></a>
### 陈旧读取并后台刷新

使用 `remember` 时，第一个发现条目已过期的请求必须等待闭包重新计算完成。对于较慢的查询或 API 调用，`cache::flexible` 可以避免这种延迟尖峰：它立刻返回陈旧值，同时在后台刷新。需要传入新鲜期时长和总宽限期时长：

```rust
use laravel::cache;
use laravel::prelude::*;

use crate::models::Post;

let posts: u64 = cache::flexible("posts:count", 5.minutes(), 10.minutes(), async || {
    Post::query().count().await
})
.await?;
```

在前 5 分钟内，`flexible` 直接返回缓存值。5 到 10 分钟之间，它立刻返回陈旧值，同时由[受管理的后台工作](/rust/docs/tasks#managed-background-work)重新计算新值，请求不会阻塞。超过 10 分钟后，条目过期，下一个请求会像 `remember` 一样内联重新计算。

由于闭包可能在 HTTP 响应发出之后才执行，请把捕获的数据移动或克隆进闭包。

<a name="storing-items"></a>
### 存储条目

使用 `cache::put` 按指定生命周期存储一个值。每个缓存条目都需要一个过期时长，所以请给那些很少变化的值设置更长的生命周期：

```rust
use laravel::cache;
use laravel::prelude::*;
use serde_json::json;

cache::put("user:42:name", "Taylor", 10.minutes()).await?;

cache::put("settings", json!({ "theme": "dark" }), 1.day()).await?;
```

值会序列化为 JSON，因此你可以存储任何实现了 `Serialize` 的类型，并以任何实现了 `Deserialize` 的类型读回。如果 `get` 读到的值无法反序列化为请求的类型，它会返回错误而不是 `None`。相比之下，`remember` 和 `flexible` 会把不兼容的缓存值视为未命中并重新计算，因此改动结构体形状的部署也能平稳恢复。

使用 `cache::add` 可以只在键不存在时存储值。检查和写入是原子完成的，若值已存储则返回 `true`，若被其他请求抢先则返回 `false`：

```rust
if cache::add("report:monthly:started", true, 10.minutes()).await? {
    // This request generates the report...
}
```

使用 `cache::put_many` 可以一次存储多组键值对并共用同一个生命周期，使用 `cache::touch` 可以在不重写值的情况下延长已有键的生命周期：

```rust
cache::put_many([("user:1:name", "Taylor"), ("user:2:name", "Abigail")], 10.minutes()).await?;

cache::touch("report:monthly", 30.minutes()).await?;
```

<a name="counters"></a>
### 计数器

使用 `cache::increment_or_add` 递增一个整数计数器；如果计数器还不存在，就以给定的初始值和生命周期创建它，并返回新的值。例如，下面这段代码统计某个客户端在一分钟窗口内的请求数：

```rust
use laravel::cache;
use laravel::prelude::*;

let hits = cache::increment_or_add("hits:203.0.113.7", 1, 1.minute()).await?;
```

`cache::increment` 和 `cache::decrement` 用于调整已有的计数器，且不改变其过期时间；如果键不存在则返回 `None`：

```rust
let visits: Option<i64> = cache::increment("visits", 1).await?;
let remaining: Option<i64> = cache::decrement("credits", 1).await?;
```

<a name="removing-items"></a>
### 删除条目

使用 `cache::forget` 删除单个键，或使用 `cache::flush` 清空存储中的全部条目：

```rust
use laravel::cache;

cache::forget("user:42:name").await?;

cache::flush().await?;
```

你也可以通过 `cache:clear` 命令清空默认存储，或按名称清空指定存储：

```shell
laravel cache:clear
laravel cache:clear reports
```

每个正在运行的进程都拥有一份独立的 `memory` 存储，因此 `cache:clear` 无法清空运行中 Web 服务器的内存缓存。要清空 `memory` 存储，请重启服务器。

> [!WARNING]
> 清空操作会忽略 `CACHE_PREFIX`。清空 `database` 存储会清掉整张缓存表，包括其他共用该表的应用写入的条目。

<a name="memoizing-reads"></a>
### 记忆化读取

当单个请求多次读取同一个缓存键时，比如多个组件都需要某个配置值，`cache::memo()` 可以避免对存储的重复往返。它会包装默认存储，并把读取结果留在内存中供当前请求的剩余部分使用：

```rust
use laravel::cache;

let cache = cache::memo()?;

let theme: Option<String> = cache.get("settings:theme").await?; // Reads the store...
let theme: Option<String> = cache.get("settings:theme").await?; // Served from memory...
```

要对其他存储做记忆化，可在其上调用 `.memo()`，例如 `cache::store("reports")?.memo()`。写入或删除某个键会清掉它的记忆化条目，因此请求总能看到自己写入的内容。

<a name="atomic-locks"></a>
## 原子锁

原子锁让你能够协调分布式工作，使同一时刻只有一个进程执行某个临界区，例如多个用户同时请求生成一份昂贵的报表。`database` 和 `redis` 存储上的锁在所有进程和服务器之间共享。`memory` 存储上的锁只能在单个进程内协调，而 `discard` 存储不提供锁。

<a name="managing-locks"></a>
### 管理锁

调用 `cache::lock` 并传入锁名称和最长持有时间。调用 `acquire` 会立即尝试获取锁，成功时返回 `true`：

```rust
use laravel::cache;
use laravel::prelude::*;

let lock = cache::lock("reports", 10.seconds())?;

if lock.acquire().await? {
    // Lock acquired for 10 seconds...

    lock.release().await?;
}
```

另一种方式是把闭包传给 `get`。Laravel 会获取锁、运行你的闭包，然后自动释放锁，即使闭包返回错误也会释放。如果锁已被其他进程持有，`get` 不运行闭包，直接返回 `None`：

```rust
let sent: Option<()> = cache::lock("invoices", 2.minutes())?
    .get(async || {
        // Send the invoices...

        Ok(())
    })
    .await?;
```

如果锁不可用，你可以用 `block` 让 Laravel 等待指定的秒数。若在超时之前仍无法获取锁，`block` 会以 `LockTimeout` 错误失败；该错误从处理器返回时，Laravel 会渲染为 `423 Locked` 响应：

```rust
let report: String = cache::lock("reports", 10.seconds())?
    .block(5.seconds())
    .get(async || {
        // Generate the report...

        Ok(String::from("..."))
    })
    .await?;
```

如果你想自己处理超时，可以直接 await `block`，并用 `is::<LockTimeout>()` 判断错误：

```rust
use laravel::cache::{self, LockTimeout};
use laravel::prelude::*;

let lock = cache::lock("reports", 10.seconds())?;

match lock.block(5.seconds()).await {
    Ok(()) => {
        // Lock acquired after waiting up to 5 seconds...

        lock.release().await?;
    }
    Err(error) if error.is::<LockTimeout>() => {
        // Unable to acquire the lock...
    }
    Err(error) => return Err(error),
}
```

用锁保护[数据库事务](/rust/docs/database#transactions)时，请在开启事务之前获取锁，这样锁只会在事务提交之后释放。

> [!WARNING]
> 通过 `acquire` 获取的锁，或通过 await `block` 获取的锁，必须显式调用 `release` 释放。丢弃锁或发生 panic 都不会释放它，锁会一直持有到其时长结束。请选择比受保护工作更长的时长，或者在工作推进过程中[刷新](#refreshing-locks)锁。使用 `get` 则会自动释放锁，即使请求被取消也一样。

<a name="managing-locks-across-processes"></a>
### 跨进程管理锁

有时你需要在某个进程中获取锁，在另一个进程中释放它，比如在 HTTP 处理器中加锁，等[队列任务](/rust/docs/queues)完成后释放。请把锁的 `owner` 令牌传给该任务：

```rust
use laravel::cache;
use laravel::prelude::*;

use crate::jobs::ProcessPodcast;

pub async fn process(Params(podcast_id): Params<i64>) -> laravel::Result<Redirect> {
    let lock = cache::lock("processing", 2.minutes())?;

    if lock.acquire().await? {
        let owner = lock.owner().to_owned();

        ProcessPodcast { podcast_id, owner }.dispatch().await?;
    }

    Ok(Redirect::back())
}
```

在任务内部，用 owner 令牌恢复锁并释放它：

```rust
// src/jobs/process_podcast.rs
use laravel::cache;
use laravel::queue::{Queueable, job};

#[derive(Queueable)]
pub struct ProcessPodcast {
    pub podcast_id: i64,
    pub owner: String,
}

#[job]
impl ProcessPodcast {
    async fn handle(self) -> laravel::Result<()> {
        // Process the podcast...

        cache::restore_lock("processing", &self.owner)?.release().await?;

        Ok(())
    }
}
```

如果希望不检查当前持有者就释放锁，请调用 `force_release`。

<a name="refreshing-locks"></a>
### 刷新锁

对于长时间运行的任务，与其一开始就估算一个过长的时长，不如先获取一个短时锁，随着工作推进不断延长它。`refresh` 会把锁的过期时间重置为从当前时间起算的原始时长；如果锁已过期或已被其他持有者持有，则返回 `false`：

```rust
use laravel::cache;
use laravel::prelude::*;

let lock = cache::lock("yearly-reports", 1.minute())?;

if lock.acquire().await? {
    for month in 1..=12 {
        // Generate the month's report...

        lock.refresh().await?;
    }

    lock.release().await?;
}
```

由于恢复出来的锁不知道原始时长，请改用 `refresh_for(1.minute())` 来延长它。

<a name="logging"></a>
## 日志

缓存每读取、写入或删除一个键，都会在 `laravel::cache` 目标下写一条 `debug` [日志](/rust/docs/logging#framework-log-lines)。每条记录包含存储名称和去掉前缀的键，不会记录缓存的值。要启用这些日志，请提高 `laravel::cache` 的日志级别：

```ini
LOG_LEVEL=info,laravel::cache=debug
```

| 消息 | 写入时机 |
| --- | --- |
| `Cache hit` | 读取时找到了值。 |
| `Cache missed` | 读取时没有找到值。 |
| `Cache key written` | 存储了一个值。 |
| `Cache key forgotten` | 删除了一个键。 |
| `Cache flushed` | 清空了一个存储。 |

<a name="custom-drivers"></a>
## 自定义驱动

如果要把缓存值存到没有内置驱动的后端，比如 Memcached，请实现 `laravel::cache::Store` trait。你的驱动只需要按名称存取编码后的字符串；JSON 序列化、键前缀、时长和日志都由 Laravel 负责：

```rust
use std::time::Duration;

use laravel::cache::Store;

pub struct MemcachedStore {
    pub server: String,
}

impl Store for MemcachedStore {
    async fn get(&self, key: &str) -> laravel::Result<Option<String>> {
        // Return the value stored under the key...
        todo!()
    }

    async fn put(&self, key: &str, value: String, ttl: Duration) -> laravel::Result<()> {
        // Store the value under the key, and expire it after the TTL...
        todo!()
    }

    async fn add(&self, key: &str, value: String, ttl: Duration) -> laravel::Result<bool> {
        // Store the value only if the key is missing, and return whether you stored it...
        todo!()
    }

    async fn increment(&self, key: &str, by: i64) -> laravel::Result<Option<i64>> {
        // Add to an existing counter and return its new value, or `None` when the key is missing...
        todo!()
    }

    async fn forget(&self, key: &str) -> laravel::Result<bool> {
        // Delete the key, and return whether it existed...
        todo!()
    }

    async fn flush(&self) -> laravel::Result<()> {
        // Delete every key...
        todo!()
    }
}
```

原子锁和[速率限制](/rust/docs/rate-limiting)的支持是可选的。要让你自己的存储支持锁，还需在 `Store` 上实现 `acquire_lock`、`release_lock`、`force_release_lock`、`refresh_lock` 和 `lock_owner`。要支持速率限制，请实现 `compare_and_swap`：

```rust
async fn acquire_lock(&self, name: &str, owner: &str, ttl: Duration) -> laravel::Result<bool> {
    // Acquire the lock for `owner` until `ttl` elapses if it is currently free...
    todo!()
}

async fn release_lock(&self, name: &str, owner: &str) -> laravel::Result<bool> {
    // Release the lock only if `owner` holds it...
    todo!()
}

async fn force_release_lock(&self, name: &str) -> laravel::Result<()> {
    // Release the lock regardless of owner...
    todo!()
}

async fn refresh_lock(&self, name: &str, owner: &str, ttl: Duration) -> laravel::Result<bool> {
    // Extend an unexpired lock held by `owner` to `ttl` from now...
    todo!()
}

async fn lock_owner(&self, name: &str) -> laravel::Result<Option<String>> {
    // Return the current owner if the lock is held and unexpired...
    todo!()
}

async fn compare_and_swap(
    &self,
    key: &str,
    current: Option<&str>,
    new: String,
    ttl: Duration,
) -> laravel::Result<bool> {
    // Atomically store `new` for `ttl` only if the current value matches `current`...
    todo!()
}
```

在 `src/app.rs` 中按名称注册你的驱动。应用第一次通过该驱动访问存储时，Laravel 才会惰性调用工厂：

```rust
Application::configure()
    .with_services(|app| {
        app.cache().extend("memcached", async |_app, _definition| {
            Ok(MemcachedStore {
                server: "127.0.0.1:11211".into(),
            })
        });
    })
```

扩展包可以在其[服务提供者](/rust/docs/packages#service-providers)的 `register` 方法中注册驱动。接着[定义一个存储](#defining-your-own-stores)并引用你的驱动名，然后在 `.env` 中选中它：

```rust
cache.add_store("memcached", StoreConfig::custom("memcached"));
```

```ini
CACHE_STORE=memcached
```

如果多个存储共用同一个驱动但配置不同，比如两台 Memcached 服务器，可以用 `StoreConfig::custom("memcached").settings(..)` 附加按存储区分的设置，并在工厂里通过 `definition.settings::<T>()` 读取。

<a name="testing"></a>
## 测试

测试默认使用 `memory` 存储，如[配置测试](/rust/docs/testing#configuring-your-tests)中所述。每个测试都在隔离的应用中运行，并从空缓存开始，因此你可以在测试里直接操作缓存：

```rust
use laravel::cache;
use laravel::testing::prelude::*;

#[laravel::test]
async fn reports_are_cached(app: Application) -> laravel::Result<()> {
    app.get("/reports/monthly").await.assert_ok();

    assert!(cache::has("report:monthly").await?);

    Ok(())
}
```

缓存的过期时间跟随应用时钟，因此你可以用[时间旅行](/rust/docs/testing#time-travel)来测试过期行为，而不必真的 sleep。
