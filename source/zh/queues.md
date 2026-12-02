# 队列

- [简介](#introduction)
    - [连接与队列](#connections-and-queues)
- [配置](#configuration)
    - [驱动](#drivers)
    - [jobs 表](#the-jobs-table)
    - [Redis](#redis)
    - [Amazon SQS](#amazon-sqs)
    - [Laravel Cloud](#laravel-cloud)
    - [定义自己的连接](#defining-your-own-connections)
- [创建任务](#creating-jobs)
    - [任务中的模型](#models-in-jobs)
    - [任务名称](#job-names)
- [分发任务](#dispatching-jobs)
    - [连接、队列与延迟](#connections-queues-and-delays)
    - [数据库事务](#database-transactions)
    - [同步分发](#synchronous-dispatching)
    - [批量分发任务](#dispatching-jobs-in-bulk)
    - [防抖任务](#debounced-jobs)
- [重试与超时](#job-options)
    - [限制错误次数](#limiting-errors)
- [任务内部](#inside-a-job)
    - [释放、删除与失败](#releasing-deleting-and-failing)
    - [处理失败](#handling-failures)
- [任务中间件](#job-middleware)
    - [定义中间件](#defining-middleware)
    - [为任务分配中间件](#assigning-middleware-to-jobs)
- [任务链](#job-chains)
    - [向链中添加任务](#adding-jobs-to-the-chain)
    - [链失败](#chain-failures)
- [任务批](#job-batches)
    - [批记录表](#the-batches-tables)
    - [批回调](#batch-callbacks)
    - [链与批](#chains-and-batches)
    - [添加任务与取消批](#adding-jobs-and-cancelling-batches)
    - [检查批](#inspecting-batches)
    - [批失败](#batch-failures)
    - [清理批](#pruning-batches)
- [运行工作进程](#running-the-worker)
    - [工作进程选项](#worker-options)
    - [工作进程并发](#worker-concurrency)
    - [在生产环境运行工作进程](#running-workers-in-production)
    - [在 Laravel Cloud 上运行工作进程](#laravel-cloud-workers)
    - [重启工作进程](#restarting-workers)
    - [暂停队列](#pausing-queues)
    - [统计任务数量](#counting-jobs)
- [失败的任务](#failed-jobs)
- [事件](#events)
- [编写驱动](#writing-a-driver)
- [测试](#testing)
    - [伪造队列](#faking-the-queue)
    - [测试任务](#testing-a-job)
    - [测试链](#testing-chains)
    - [测试批](#testing-batches)

<a name="introduction"></a>
## 简介

在构建 Web 应用时，有些工作耗时太长，没法让用户一直等着完成，比如转码上传的播客或发送一批邮件。队列让你把这类工作作为任务推迟执行，应用可以立即响应，而由独立的队列工作进程在后台处理。

Laravel 为数据库、Redis、Amazon SQS 和 Laravel Cloud 托管队列提供统一的队列 API。每个任务都是一个结构体，带有一个异步 `handle` 方法，工作进程通过 `laravel queue:work` 取到任务时就会运行它。

对于不需要在重启后存活的轻量工作，[`task::background`](/rust/docs/tasks#managed-background-work) 会在当前进程中运行，不经过队列。要把事件监听器放入队列，请使用[队列监听器](/rust/docs/events#queued-listeners)。

<a name="connections-and-queues"></a>
### 连接与队列

分发任务之前，先弄清连接与队列的区别很重要。连接是保存任务的后端，比如你的数据库或 Redis 服务器。队列是连接上一个有名字的任务列表，一个连接可以有任意多个队列。

分发任务时如果不指定队列，它会被推送到连接的 `default` 队列。使用独立的队列可以让你区分工作的优先级。例如，你可以把紧急任务推到 `high` 队列，并指示工作进程优先处理它们：

```shell
laravel queue:work --queue=high,default
```

<a name="configuration"></a>
## 配置

默认情况下，Laravel 使用 `database` 队列连接，把排队的任务保存在默认数据库连接的 `jobs` 表中。你可以通过环境变量选择其他连接或自定义默认值：

| 变量 | 设置内容 | 默认值 |
| --- | --- | --- |
| `QUEUE_CONNECTION` | 默认连接 | `database` |
| `DB_QUEUE_CONNECTION`、`DB_QUEUE_TABLE`、`DB_QUEUE` | `database` 连接的数据库连接、表和默认队列 | 默认数据库连接、`jobs` 和 `default` |
| `REDIS_QUEUE_CONNECTION`、`REDIS_QUEUE` | `redis` 连接的 Redis 连接和默认队列 | `default` 和 `default` |
| `DB_QUEUE_FAILED_CONNECTION`、`DB_QUEUE_FAILED_TABLE` | [失败的任务](#failed-jobs)存放的位置 | 默认数据库连接和 `failed_jobs` |

[Amazon SQS](#amazon-sqs) 和 [Laravel Cloud](#laravel-cloud) 连接有各自的环境变量。

<a name="drivers"></a>
### 驱动

Laravel 内置了几种队列驱动：

| 驱动 | 行为 |
| --- | --- |
| `database` | 把任务存放在某个[数据库连接](/rust/docs/database)的[表](#the-jobs-table)中 |
| `redis` | 把任务存放在 [Redis](#redis) 中。需要 `redis` feature |
| `sqs` | 把任务推送到 [Amazon SQS](#amazon-sqs) 队列。需要 `sqs` feature |
| `cloud` | 把任务推送到 [Laravel Cloud 的托管队列](#laravel-cloud)。需要 `sqs` feature |
| `sync` | 在当前进程中立即运行每个任务，并从分发调用中返回任何错误 |
| `discard` | 丢弃分发的任务，不运行它们 |

`sync` 驱动适合本地开发时不想单独运行工作进程的场景，Laravel 在测试中默认使用它。要完全禁用队列工作，请设置 `QUEUE_CONNECTION=discard`。

<a name="the-jobs-table"></a>
### jobs 表

`database` 驱动把排队的任务存放在 `jobs` 表中，并把永久[失败的任务](#failed-jobs)移到 `failed_jobs` 表，方便你之后检查和重试。新建应用会在 `create_jobs_table` 迁移中创建这两张表以及[任务批](#job-batches)相关的表，该迁移只包含 `queue::tables!` 宏：

```rust
// database/migrations/0001_01_01_000002_create_jobs_table.rs
laravel::queue::tables!();
```

在分发任务之前先运行迁移：

```shell
laravel migrate
```

如果你自定义了 `DB_QUEUE_TABLE` 或 `DB_QUEUE_FAILED_TABLE`，请把宏替换成它所代表的迁移，并修改表名以匹配：

```rust
// database/migrations/0001_01_01_000002_create_jobs_table.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("jobs", |table| {
            table.id();
            table.string("queue").index();
            table.long_text("payload");
            table.integer("attempts").default(0);
            table.timestamp("reserved_at").nullable();
            table.timestamp("available_at");
            table.timestamp("created_at");
        })
        .await?;

    tx.schema()
        .create("failed_jobs", |table| {
            table.id();
            table.string("job_id").length(36).unique();
            table.string("connection");
            table.string("queue");
            table.long_text("payload");
            table.long_text("error");
            table.timestamp("failed_at");

            table.index(["connection", "queue", "failed_at"]);
        })
        .await?;

    tx.schema()
        .create("job_batches", |table| {
            table.string("id").length(36).primary();
            table.string("name").nullable();
            table.integer("total_jobs");
            table.integer("pending_jobs");
            table.integer("failed_jobs");
            table.long_text("options");
            table.timestamp("created_at");
            table.timestamp("cancelled_at").nullable();
            table.timestamp("finished_at").nullable();
        })
        .await?;

    tx.schema()
        .create("job_batch_jobs", |table| {
            table.string("batch_id").length(36);
            table.string("job_id").length(36);
            table.string("status").length(16);

            table.primary(["batch_id", "job_id"]);
        })
        .await
}
```

无论使用哪种队列驱动，永久失败的任务都会写入 `failed_jobs`，[Laravel Cloud](#laravel-cloud) 除外：托管队列把失败的任务保存在 Laravel Cloud 控制台中，你可以在那里检查、重试或删除它们。如果你更希望丢弃失败的任务而不是保存它们，请在[队列配置](#defining-your-own-connections)中把 `queue.failed` 设为 `FailedJobs::Discard`：

```rust
use laravel::config::queue::FailedJobs;

queue.failed = FailedJobs::Discard;
```

<a name="redis"></a>
### Redis

要把排队的任务存进 Redis，请在 `Cargo.toml` 中启用 Laravel 的 `redis` feature，配置一个 [Redis 连接](/rust/docs/redis)，并设置 `QUEUE_CONNECTION=redis`：

```toml
laravel-rust = { version = "0.1", features = ["database-postgres", "redis"] }
```

请把排队的任务存放在与[缓存](/rust/docs/cache)不同的 Redis 数据库中，因为清空缓存会删除该数据库中的所有键。默认情况下，`default` Redis 连接使用 0 号数据库，`cache` 连接使用 1 号数据库。如果你的 `REDIS_URL` 指定了数据库编号，两个连接会共用它，因此你应当为队列配置一个专用的 Redis 连接。由于 Laravel 不会给队列的键加前缀，不同应用应各自使用独立的 Redis 服务器。

<a name="blocking"></a>
#### 阻塞

默认情况下，空闲的工作进程会先休眠 `--sleep` 秒，然后再轮询新任务。使用 `block_for` 时，工作进程会改为在 Redis 上阻塞最多这段时间，一旦有任务推入就立即领取。请在[队列配置](#defining-your-own-connections)中配置 `block_for`：

```rust
use laravel::config::queue::RedisQueue;

queue.add_connection("redis", RedisQueue::from_env(env).block_for(5.seconds()));
```

Redis Cluster 不支持 `block_for`。

<a name="amazon-sqs"></a>
### Amazon SQS

要用 [Amazon SQS](https://aws.amazon.com/sqs/) 作为队列，请在 `Cargo.toml` 中启用 Laravel 的 `sqs` feature，并设置 `QUEUE_CONNECTION=sqs`：

```toml
laravel-rust = { version = "0.1", features = ["database-postgres", "sqs"] }
```

你可以用以下环境变量配置 `sqs` 连接：

| 变量 | 说明 | 默认值 |
| --- | --- | --- |
| `AWS_DEFAULT_REGION` | AWS 区域 | 由 AWS SDK 解析出的区域，例如 `AWS_REGION` |
| `AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY`、`AWS_SESSION_TOKEN` | AWS 凭据 | 由 AWS SDK 解析出的凭据，例如容器的 IAM 角色 |
| `SQS_PREFIX` | 队列的基础 URL，例如 `https://sqs.us-east-1.amazonaws.com/123456789012` | 按名称查找每个队列的 URL |
| `SQS_SUFFIX` | 追加到每个队列名称后的后缀，例如 `-production` | 无 |
| `SQS_QUEUE` | 连接的默认队列 | `default` |
| `AWS_ENDPOINT_URL_SQS` | 自定义 SQS 端点，例如本地模拟器 | AWS 在该区域的端点 |
| `SQS_OVERFLOW_ENABLED`、`SQS_OVERFLOW_STORE` | 把超出 SQS 限制的载荷存进缓存存储 | 关闭，使用默认缓存存储 |

每个队列名称直接映射到一个 SQS 队列。使用上面的前缀和后缀时，`emails` 队列会解析为 `https://sqs.us-east-1.amazonaws.com/123456789012/emails-production`。Laravel 不会自动创建 SQS 队列，请先在 AWS 中创建它们。要启用长轮询，让空闲的工作进程高效地等待新任务，请在 AWS 中为每个队列配置最长 20 秒的接收消息等待时间。

你可以分发延迟超过 SQS 15 分钟上限的任务，Laravel 会保留它们直到到期。由于 SQS 中失败的任务会写入 [`failed_jobs` 表](#the-jobs-table)，`sqs` 驱动需要一个数据库 feature，除非你丢弃失败的任务。

<a name="fifo-queues"></a>
#### FIFO 队列

任何以 `.fifo` 结尾的队列名称都会被当作 SQS FIFO 队列处理，每个消息组内的任务按分发顺序逐个处理。设置了 `SQS_SUFFIX` 时，Laravel 会把它插在 `.fifo` 之前，因此 `orders.fifo` 会变成 `orders-production.fifo`。用 `on_group` 分配消息组；未指定消息组分发的任务会共享同一个组：

```rust
use laravel::prelude::*;

pub async fn ship(Params(order_id): Params<i64>) -> laravel::Result<Redirect> {
    let order = Order::find_or_fail(order_id).await?;

    ShipOrder { order_id }
        .dispatch()
        .on_queue("orders.fifo")
        .on_group(format!("customer-{}", order.customer_id))
        .await?;

    Ok(Redirect::back())
}
```

SQS FIFO 队列会丢弃去重 ID 与过去五分钟内分发的另一个任务相同的任何任务。默认情况下，Laravel 会为每次分发生成唯一的 ID，因此重复的分发会各自运行。如果你希望改为对任务去重，请传入自己的 `deduplication_id`：

```rust
ShipOrder { order_id }
    .dispatch()
    .on_queue("orders.fifo")
    .deduplication_id(format!("ship-order-{order_id}"))
    .await?;
```

SQS FIFO 队列不支持单条消息的延迟，因此请把延迟任务分发到标准队列。

<a name="large-payloads"></a>
#### 大载荷

SQS 消息限制为 1 MiB，分发更大的任务会返回错误。要支持更大的载荷，请设置 `SQS_OVERFLOW_ENABLED=true`。超出大小的载荷会被存进你的[缓存](/rust/docs/cache)存储，而 SQS 消息只携带缓存键。设置 `SQS_OVERFLOW_STORE` 可以选择特定的存储，省略则使用默认存储。请确保使用 `database` 或 `redis` 这类共享缓存存储，好让所有工作进程都能读取载荷。

<a name="laravel-cloud"></a>
### Laravel Cloud

在 [Laravel Cloud](https://cloud.laravel.com) 上，托管队列提供完全托管、自动扩缩的队列基础设施，无需任何 AWS 配置。由于托管队列会自动扩缩以吸收突发的大量任务，你不需要自行预置 SQS 队列、管理 IAM 凭据或调整队列服务器规格。使用托管队列的应用会自动获得一个预先配置好的 `cloud` 连接；启用 `sqs` feature 并设置 `QUEUE_CONNECTION=cloud`，即可把它用作默认连接。

托管队列由 SQS 支撑，因此支持 [`sqs` 驱动](#amazon-sqs)的所有特性，包括 [FIFO 队列](#fifo-queues)和[大载荷](#large-payloads)。你可以在 Laravel Cloud 的队列设置中启用载荷溢出，或使用 `CLOUD_QUEUE_OVERFLOW_ENABLED` 和 `CLOUD_QUEUE_OVERFLOW_STORE`。Laravel Cloud 控制台会跟踪每个任务的进度，并保存永久失败的任务，而不是把它们写入你的 `failed_jobs` 表，让你可以直接在控制台中检查、重试或删除失败的任务。

<a name="defining-your-own-connections"></a>
### 定义自己的连接

当你需要额外的连接时，比如一个 `reports` 连接，把它的任务存放在 `reporting` 数据库连接的 `report_jobs` 表中，请创建 `src/config/queue.rs` [配置文件](/rust/docs/configuration#config-files)。从 `Queue::from_env` 开始，继承默认连接并添加自己的连接。多个连接可以共用同一个驱动但使用不同设置：

```rust
// src/config/queue.rs
use laravel::config::queue::{DatabaseQueue, Queue};
use laravel::config::{self, Env};

#[config::section]
fn queue(env: &Env) -> Queue {
    let mut queue = Queue::from_env(env);

    queue.add_connection(
        "reports",
        DatabaseQueue::new()
            .connection("reporting")
            .table("report_jobs")
            .queue("reports"),
    );

    queue
}
```

然后把该文件加入 `src/config/mod.rs`：

```rust
mod queue;
```

之后你就可以按名称把任务分发到该连接，具体做法见[连接、队列与延迟](#connections-queues-and-delays)。

<a name="creating-jobs"></a>
## 创建任务

任务是一个派生 `Queueable` 的结构体，并与一个包含 `handle` 方法的 `#[job]` impl 配对。你可以把任务放在任何模块中，比如 `src/jobs/`；Laravel 会自动发现它们，因此无需注册。

例如，设想一个播客发布应用，它在发布每个上传的剧集之前先进行处理。这个任务接收播客的 ID，并在运行时加载 `Podcast` 模型：

```rust
// src/jobs/process_podcast.rs
use laravel::queue::{Queueable, job};

use crate::models::Podcast;

#[derive(Queueable)]
pub struct ProcessPodcast {
    pub podcast_id: i64,
}

#[job]
impl ProcessPodcast {
    async fn handle(self) -> laravel::Result<()> {
        let podcast = Podcast::find_or_fail(self.podcast_id).await?;

        // 处理上传的播客...

        Ok(())
    }
}
```

由于排队的任务会被序列化，直到工作进程执行它们，因此任务应当携带普通数据或[模型](#models-in-jobs)，而不是数据库连接或打开的文件句柄。

`handle` 消费 `self` 并返回 `()` 或 `laravel::Result<()>`。除了 `self`，它还可以按任意顺序接收通过 `Inject<T>` 注入的[服务](/rust/docs/container)、通过 `Section<T>` 注入的[配置段](/rust/docs/configuration#your-own-config-sections)，以及当前的 [`&Attempt`](#inside-a-job)：

```rust
use laravel::container::Inject;
use laravel::queue::job;

use crate::models::Podcast;
use crate::services::AudioProcessor;

#[job]
impl ProcessPodcast {
    async fn handle(self, processor: Inject<AudioProcessor>) -> laravel::Result<()> {
        let podcast = Podcast::find_or_fail(self.podcast_id).await?;

        processor.process(&podcast).await?;

        Ok(())
    }
}
```

每个任务都在全新的[应用上下文](/rust/docs/context)中执行，因此 `config`、`resolve`、URL 生成和 `once` 这些辅助函数都能正常工作，尽管此时没有 HTTP 请求或会话。Laravel 会把分发时存在的任何[上下文值](/rust/docs/context#adding-to-the-context)（比如当前租户）传播到任务的执行上下文中。

<a name="models-in-jobs"></a>
### 任务中的模型

任务不必自己保存 ID 再加载记录，可以直接把模型作为字段保存。分发时，Laravel 只序列化每个模型的主键。在 `handle` 运行之前，工作进程会从数据库重新加载模型，因此你的任务总是使用最新数据：

```rust
// src/jobs/process_podcast.rs
use laravel::queue::{Queueable, job};

use crate::models::Podcast;

#[derive(Queueable)]
pub struct ProcessPodcast {
    pub podcast: Podcast,
}

#[job]
impl ProcessPodcast {
    async fn handle(self) -> laravel::Result<()> {
        // 处理 self.podcast...

        Ok(())
    }
}
```

分发时直接传入模型，例如 `ProcessPodcast { podcast }.dispatch().await?`。`Option<Podcast>` 和 `Vec<Podcast>` 字段同样会保存键，并在任务运行时重新加载模型。关联不会被序列化，因此请在 `handle` 中按需加载关联，例如 `self.podcast.load(Podcast::episodes).await?`。

如果任务运行时模型的记录已不存在，工作进程会删除该任务而不运行它。例如，一个播客已被作者删除，就没有理由再去处理它，重试任务也无法让记录回来。工作进程会以 `info` 级别记录每个这样删除的任务，注明缺失的模型及其键，该任务的 [`JobProcessed`](#events) 事件会报告 `MissingModels` 结果。对于 `Vec<Podcast>` 字段，工作进程会略过已删除的记录，用其余模型运行任务。

当被删除的任务属于某个[链](#job-chains)时，链中其余任务不会运行，链的 [`catch` 回调](#chain-failures)也不会被调用，因为并没有任务失败。在[批](#job-batches)中，该任务及其链的其余部分都算作被跳过，因此批仍然可以完成并运行它的 `then` 回调。

如果记录被删除意味着出了问题，比如一个付款任务的发票绝不应该消失，或者某个链必须在 `catch` 中撤销先前的步骤，请添加 `fail_when_missing_models`，让任务以 `MissingModels` 错误永久失败：

```rust
#[job(fail_when_missing_models)]
impl ChargeInvoice {
    // ...
}
```

即使使用了 `fail_when_missing_models`，失败任务的 `failed` 钩子也不会运行，因为工作进程无法加载任务的模型来传给它。

<a name="job-names"></a>
### 任务名称

Laravel 会在队列载荷中记录每个任务的名称，并在工作进程执行时按该名称解析任务类型。默认名称是类型的模块路径，例如 `app::jobs::ProcessPodcast`。如果你重命名或移动了结构体，已经排在队列中的任务将无法解析。要让任务的标识符在重构后保持稳定，请显式指定名称：

```rust
#[job(name = "podcasts.process")]
impl ProcessPodcast {
    // ...
}
```

已经排在队列中的任务会保留它们序列化时携带的字段。添加新字段时，请用 `#[serde(default)]` 标注它，好让先前排队的任务仍能反序列化。重命名字段时，请用 `#[serde(alias = "...")]` 保留之前的名称：

```rust
#[derive(Queueable)]
pub struct TranscribeEpisode {
    #[serde(alias = "podcast_id")]
    pub episode_id: i64,
    #[serde(default)]
    pub include_timestamps: bool,
}
```

如果你给任务结构体添加新的模型字段，在使用 `#[serde(default)]` 时请用 `Option` 或 `Vec` 包裹它，因为模型本身没有默认值。

<a name="dispatching-jobs"></a>
## 分发任务

定义任务后，调用 `#[job]` 生成的 `dispatch` 方法并 await 它即可分发。默认情况下，await 会把任务推送到默认队列连接。下面这个处理器创建一个播客并把它排入队列进行后台处理：

```rust
use laravel::model::create;
use laravel::prelude::*;

use crate::jobs::ProcessPodcast;

#[laravel::input]
#[validate(anyone)]
pub struct NewPodcast {
    #[validate(required, max_length(255))]
    title: String,
}

pub async fn store(Valid(form): Valid<NewPodcast>) -> laravel::Result<Redirect> {
    let podcast = create!(Podcast { title: &form.title }).await?;

    ProcessPodcast { podcast }.dispatch().await?;

    Ok(Redirect::to("/podcasts"))
}
```

await `dispatch` 会返回任务的 `JobId`，与 `attempt.id()` 以及[失败任务](#failed-jobs)命令中暴露的 ID 一致。你可以从路由处理器、控制台命令、调度任务、事件监听器或其他任务中分发任务。

<a name="connections-queues-and-delays"></a>
### 连接、队列与延迟

在 await 分发之前，你可以指定连接、选择队列，或延迟任务变为可用的时间：

```rust
ProcessPodcast { podcast }
    .dispatch()
    .on_connection("redis")
    .on_queue("podcasts")
    .delay(10.minutes())
    .await?;
```

`delay` 接受 duration span、`Timestamp` 或 `ZonedDateTime`。`sync` 连接会忽略延迟，立即运行任务。

要把某个任务的每次分发默认路由到特定队列，请在任务本身上设置 [`queue` 选项](#job-options)，例如 `#[job(queue = "podcasts")]`。分发时调用 `on_queue` 会覆盖该默认值。

<a name="database-transactions"></a>
### 数据库事务

在[数据库事务](/rust/docs/database#transactions)内分发任务时，Laravel 会等到事务提交后才把任务推入队列，如果事务回滚则丢弃它。这确保工作进程绝不会在任务的数据库记录可见之前尝试处理它：

```rust
use laravel::db;
use laravel::model::create;

db::transaction(async |_tx| {
    let podcast = create!(Podcast { title: &form.title }).await?;

    ProcessPodcast { podcast }.dispatch().await?;

    Ok(())
})
.await?;
```

在事务内，`dispatch` 会立即返回 `JobId`，并在事务提交后推入任务。如果提交后推送到队列失败，`db::transaction` 会返回该错误，而数据库改动仍保持已提交状态，正如[提交后工作](/rust/docs/database#after-commit-work-from-business-logic)中所述。这种情况下，请重试分发任务，而不是重新运行事务。

在事务内分发的[事件](/rust/docs/events#database-transactions)同样会等到事务提交后才运行。

<a name="synchronous-dispatching"></a>
### 同步分发

如果你希望在当前进程中立即执行任务，而不是把它推送到队列，请调用 `dispatch_sync`：

```rust
ProcessPodcast { podcast }.dispatch_sync().await?;
```

任务会走完它正常的生命周期，`dispatch_sync` 会返回 `handle` 产生的任何错误。与 `dispatch` 不同，即使处于打开状态的数据库事务中它也会立即执行，因此任务能看到该事务中尚未提交的写入。

<a name="dispatching-jobs-in-bulk"></a>
### 批量分发任务

要一次把许多任务排入队列，请把它们传给 `queue::bulk`。Laravel 会尽可能少地发起后端请求来发送它们，而不是逐个推送：

```rust
use laravel::queue;

let subscriber_ids = Subscriber::query()
    .filter(Subscriber::podcast_id.eq(podcast.id))
    .pluck(Subscriber::id)
    .await?;

let jobs = subscriber_ids.into_iter().map(|subscriber_id| NotifySubscriber {
    podcast_id: podcast.id,
    subscriber_id,
});

queue::bulk(jobs).on_queue("notifications").await?;
```

`queue::bulk` 接受单个任务、同一类型任务的迭代器，或不同类型任务的元组，并按顺序返回它们的 `JobId`。如果推送进行到一半失败，批中较早的任务可能已经排入队列。当你需要把一组任务作为一个整体跟踪，或在它们完成时运行回调时，请改用[任务批](#job-batches)。

<a name="debounced-jobs"></a>
### 防抖任务

当某个任务可能在短时间内被反复分发时，你可能只希望最新的一次分发执行。例如，一篇文章在几秒内被编辑了三次，它的搜索索引只需要更新一次。在 `#[job]` 上配置 `debounce_for` 并实现 `debounce_id`，把应当互相取代的分发归为一组：

```rust
use laravel::prelude::*;
use laravel::queue::{Queueable, job};

#[derive(Queueable)]
pub struct UpdateSearchIndex {
    pub post_id: i64,
}

#[job(debounce_for = 30.seconds())]
impl UpdateSearchIndex {
    fn debounce_id(&self) -> i64 {
        self.post_id
    }

    async fn handle(self) -> laravel::Result<()> {
        // 更新文章的搜索索引...

        Ok(())
    }
}
```

每次分发都会等待 30 秒才变得可运行。轮到它时，如果同一个帖子还有更新的分发在等待，工作进程会丢弃它。`debounce_id` 可以返回任何实现了 `Display` 的类型；省略它会导致该任务类型的每次分发都取代更早的分发。

如果编辑连续不断地到来，每次分发都会无限重置窗口。要限制总延迟，请设置 `max_wait`。一旦最早的待处理分发达到这个时长，下一次分发就会立即运行：

```rust
#[job(debounce_for = 30.seconds(), max_wait = 2.minutes())]
```

Laravel 在默认[缓存](/rust/docs/cache)存储中跟踪防抖状态，因此请确保使用 `database` 或 `redis` 这类共享存储。由于 `sync` 连接会立即执行任务，它不会对分发做防抖。

<a name="job-options"></a>
## 重试与超时

默认情况下，返回错误或发生 panic 的任务只尝试一次，不会重试。你可以在 `#[job]` 上配置重试次数、退避延迟和执行超时：

```rust
use laravel::prelude::*;
use laravel::queue::job;

#[job(
    queue = "podcasts",
    tries = 3,
    backoff = [10.seconds(), 1.minutes()],
    timeout = 2.minutes(),
)]
impl ProcessPodcast {
    // ...
}
```

使用这些选项，失败的任务会在第二次尝试前等待 10 秒，第三次尝试前等待一分钟，然后永久失败。当 `backoff` 是列表时，每一项设置对应重试前的等待时间，最后一个时长会重复用于后续的重试。

| 选项 | 说明 | 默认值 |
| --- | --- | --- |
| `queue = "podcasts"` | 分发时未指定 `on_queue` 时使用的默认队列 | 连接的默认队列 |
| `tries = 3` | 最大尝试次数，包含释放 | `1` |
| `backoff = 30.seconds()` | 重试前的等待时间，或形如 `[10.seconds(), 1.minutes()]` 的列表 | 无延迟 |
| `timeout = 2.minutes()` | 单次尝试的最长持续时间 | 60 秒 |
| `retry_for = 1.hours()` | 分发后允许重试任务的时间窗口，取代 `tries` | 无限制 |
| `max_errors = 3` | [停止重试](#limiting-errors)前的最大失败尝试次数 | 由 `tries` 决定 |
| `debounce_for`、`max_wait` | [防抖任务](#debounced-jobs)的去重窗口 | 不防抖 |
| `name = "podcasts.process"` | 存入队列载荷的稳定[任务名称](#job-names) | 类型的路径 |
| `fail_when_missing_models` | 当[模型记录缺失](#models-in-jobs)时使任务失败 | 删除任务 |

任务选项附加在任务类型上，因此更新选项并部署新代码后，已经排在队列中的任务也会应用这些选项。

当任务超过 `timeout` 时，工作进程会在它的下一个 `.await` 点取消它，并以 `JobTimedOut` 错误使本次尝试失败。由于 Rust future 只能在 `.await` 点被取消，请把 CPU 密集型或阻塞型工作移到 [`task::spawn_blocking`](/rust/docs/tasks#blocking-work) 中。

当一次尝试失败且任务将被重试时，工作进程会以警告级别记录该错误。一旦任务永久失败，工作进程会把它记录到[失败任务表](#failed-jobs)，调用它的 [`failed` 钩子](#handling-failures)，并通过你的[错误处理器](/rust/docs/errors#reporting-errors)上报该错误。对于设置了 `retry_for` 的任务，如果时间窗口会在下次尝试之前结束，它就会立即永久失败，失败任务中保留的是那次尝试的错误。

<a name="limiting-errors"></a>
### 限制错误次数

一个反复[释放自己](#releasing-deleting-and-failing)的任务，比如等待外部速率限制放行的任务，可能需要很多次尝试，但遇到意外错误时又应当快速失败。把 `retry_for` 与 `max_errors` 搭配使用，任务就能在时间窗口内持续释放，同时在达到设定的错误次数后永久失败：

```rust
#[job(retry_for = 1.hours(), max_errors = 3)]
impl SyncContacts {
    // ...
}
```

工作进程在默认[缓存](/rust/docs/cache)存储中跟踪错误计数，因此请使用 `database` 或 `redis` 这类共享存储。

<a name="inside-a-job"></a>
## 任务内部

任务的 `handle` 方法可以接收 `&Attempt` 来检查当前执行。`number()` 返回从 1 开始的尝试次数，`id()` 返回任务的 `JobId`：

```rust
use laravel::queue::{Attempt, job};

#[job(tries = 3)]
impl ProcessPodcast {
    async fn handle(self, attempt: &Attempt) -> laravel::Result<()> {
        tracing::info!(id = %attempt.id(), run = attempt.number(), "processing podcast");

        // ...

        Ok(())
    }
}
```

你也可以用 `name()`、`connection()` 和 `queue()` 检查当前任务的元数据。

<a name="releasing-deleting-and-failing"></a>
### 释放、删除与失败

`Attempt` 还让任务能够控制自己的生命周期。例如，下面这个任务在播客已归档时删除自己，在音频仍在上传时把自己释放回队列：

```rust
use laravel::prelude::*;
use laravel::queue::{Attempt, job};

#[job(retry_for = 1.hours())]
impl ProcessPodcast {
    async fn handle(self, attempt: &Attempt) -> laravel::Result<()> {
        if self.podcast.archived {
            attempt.delete();
            return Ok(());
        }

        if !self.podcast.uploaded {
            attempt.release(30.seconds());
            return Ok(());
        }

        // 处理上传的播客...

        Ok(())
    }
}
```

- `release(delay)` 把任务推回它的队列，在给定延迟后再次运行。释放会计入 `tries`，因此频繁释放的任务应改用 `retry_for`，如[限制错误次数](#limiting-errors)所示。
- `delete()` 从队列中移除任务，不重试。
- `fail(error)` 让任务永久失败，不再重试。

这些指令会在 `handle` 返回 `Ok(())` 时生效。如果 `handle` 返回错误，即使你调用了 `release`，本次尝试也会失败。唯一的例外是[速率限制](/rust/docs/rate-limiting#outside-a-request)错误：返回 `TooManyAttempts` 会自动把任务释放回队列，直到速率限制允许它运行。

<a name="handling-failures"></a>
### 处理失败

当任务永久失败时，你可能想通知用户或清理未完成的工作。在 `handle` 旁边添加一个异步的 `failed` 方法，它接收 `&laravel::Error`，以及 `handle` 能接受的任何相同注入参数：

```rust
use laravel::model::update;
use laravel::queue::job;

#[job(tries = 3)]
impl ProcessPodcast {
    async fn handle(self) -> laravel::Result<()> {
        // 处理上传的播客...

        Ok(())
    }

    async fn failed(self, error: &laravel::Error) -> laravel::Result<()> {
        let mut podcast = self.podcast;

        update!(podcast { failure: Some(error.to_string()) }).await?;

        Ok(())
    }
}
```

`failed` 接收的是从已存储载荷反序列化出的新实例，模型字段会重新加载，因此在 `handle` 期间做的内存修改不会带过来。

<a name="job-middleware"></a>
## 任务中间件

当多个任务共用同一套守卫或速率限制逻辑时，比如遵守邮件服务商的发送上限，或跳过未验证的用户，请把它提取到任务中间件中，而不是在每个 `handle` 方法里重复。要阻止任务与自身重叠，请围绕[缓存锁](/rust/docs/cache#atomic-locks)编写中间件。

<a name="defining-middleware"></a>
### 定义中间件

任务中间件是用 `laravel::queue` 的 `#[middleware]` 标注的异步函数。它接收代表管道剩余部分的 `next`，并返回 `laravel::Result<()>`。例如，下面这个中间件把所有工作进程的邮件任务[速率限制](/rust/docs/rate-limiting#outside-a-request)为每秒 14 个，超过限制的任务会被释放回队列，直到有可用容量：

```rust
use laravel::queue::{Next, middleware};
use laravel::rate_limit::{self, Limit};

#[middleware]
pub async fn mail_rate_limit(next: Next) -> laravel::Result<()> {
    rate_limit::attempt("mail", Limit::per_second(14)).await??;

    next.run().await
}
```

`next.run()` 执行管道的其余部分并返回其结果，让你的任务中间件可以在 `handle` 前后运行代码，或完全跳过它。在 `next` 之前，中间件函数可以接收 `handle` 能接受的任何注入参数，包括用于释放、删除或使任务失败的 `&Attempt`。

要把任务中的数据（比如用户 ID）传入中间件函数，请把这些参数声明在 `next` 之后。`next` 之前的参数由 Laravel 注入，而 `next` 之后的参数会变成你在[把中间件分配给任务](#assigning-middleware-to-jobs)时传入的实参，例如 `skip_unverified_users(self.user_id)`。例如，下面这个中间件会在用户尚未验证邮箱时删除任务：

```rust
use laravel::queue::{Attempt, Next, middleware};

use crate::models::User;

#[middleware]
pub async fn skip_unverified_users(
    attempt: &Attempt,
    next: Next,
    user_id: i64,
) -> laravel::Result<()> {
    let verified = User::find(user_id)
        .await?
        .is_some_and(|user| user.email_verified_at.is_some());

    if !verified {
        attempt.delete();
        return Ok(());
    }

    next.run().await
}
```

中间件还可以拦截任务返回的错误。例如，下面这个中间件会在 `handle` 失败时把任务释放回队列，而不是让本次尝试失败：

```rust
#[middleware]
pub async fn release_on_error(attempt: &Attempt, next: Next) -> laravel::Result<()> {
    if let Err(error) = next.run().await {
        tracing::warn!(%error, "releasing the job after an error");
        attempt.release(1.minutes());
    }

    Ok(())
}
```

<a name="assigning-middleware-to-jobs"></a>
### 为任务分配中间件

要把中间件附加到任务上，请在其 `#[job]` impl 中添加一个 `middleware` 方法，接收 `&self` 并返回单个中间件或它们的元组。按顺序传入任务相关的参数：

```rust
use laravel::queue::{IntoMiddleware, job};

#[job(retry_for = 1.hours())]
impl SendNewsletter {
    fn middleware(&self) -> impl IntoMiddleware {
        (skip_unverified_users(self.user_id), mail_rate_limit)
    }

    async fn handle(self) -> laravel::Result<()> {
        // 发送简报...

        Ok(())
    }
}
```

任务中间件按列出的顺序执行，因此这里 `skip_unverified_users` 先运行，包裹 `mail_rate_limit`，后者再包裹 `handle`。

要只在满足条件时应用某个中间件，请把它包在 `Option` 中；Laravel 会跳过任何 `None` 项：

```rust
fn middleware(&self) -> impl IntoMiddleware {
    (
        skip_unverified_users(self.user_id),
        self.retry_errors.then_some(release_on_error),
    )
}
```

要在多个任务间共享一组中间件，请从辅助函数返回一个 `MiddlewareGroup`，并让每个任务的 `middleware` 方法返回它：

```rust
use laravel::queue::{IntoMiddleware, MiddlewareGroup, job};

pub fn mail() -> MiddlewareGroup {
    MiddlewareGroup::new().with(mail_rate_limit).with(release_on_error)
}

#[job]
impl SendNewsletter {
    fn middleware(&self) -> impl IntoMiddleware {
        mail()
    }

    async fn handle(self) -> laravel::Result<()> {
        // 发送简报...

        Ok(())
    }
}
```

任务的 [`timeout`](#job-options) 会同时应用于它的中间件和 `handle` 方法。中间件在任务执行的任何地方都会运行，包括 `sync` 连接和[测试尝试](#testing-a-job)中。

<a name="job-chains"></a>
## 任务链

任务链让你可以指定一串依次运行的任务。每个任务只在前一个任务成功后才会分发；如果任何任务失败，链中剩余的任务都不会运行。把任务作为元组传给 `queue::chain` 并 await 它：

```rust
use laravel::prelude::*;
use laravel::queue;

use crate::models::Podcast;

pub async fn publish(podcast: Podcast) -> laravel::Result<Redirect> {
    queue::chain((
        ProcessPodcast { podcast: podcast.clone() },
        OptimizePodcast { podcast_id: podcast.id },
        ReleasePodcast { podcast_id: podcast.id },
    ))
    .await?;

    Ok(Redirect::back())
}
```

`queue::chain` 也接受单个任务、同一类型任务的迭代器，并且你可以在动态构建链时用 `then` 追加更多任务：

```rust
let mut chain = queue::chain(ProcessPodcast { podcast: podcast.clone() });

if !podcast.transcribed {
    chain = chain.then(TranscribePodcast { podcast_id: podcast.id });
}

chain.then(ReleasePodcast { podcast_id: podcast.id }).await?;
```

每个任务保留它配置的[选项](#job-options)，因此它会在链继续之前独立重试。一个[释放自己](#releasing-deleting-and-failing)的任务会暂停链，直到它成功；而删除自己的任务会让链继续。因为[模型的记录已不存在](#models-in-jobs)而被删除的任务会终止链，不再运行后续任务。

默认情况下，链中的每个任务使用自己的连接和队列。要把链中每个任务发送到同一个连接或队列，请调用 `on_connection` 和 `on_queue`。调用 `delay` 会延迟链中的第一个任务：

```rust
queue::chain((
    ProcessPodcast { podcast: podcast.clone() },
    OptimizePodcast { podcast_id: podcast.id },
))
.on_connection("redis")
.on_queue("podcasts")
.await?;
```

> [!NOTE]
> 请把链中的每个任务设计成幂等的。如果一个任务成功了，但工作进程未能把链中的下一个任务加入队列，工作进程会重试这个已完成的任务。

<a name="adding-jobs-to-the-chain"></a>
### 向链中添加任务

正在运行的任务可以通过 [`&Attempt`](#inside-a-job) 向它所属的活动链添加更多任务。`prepend_to_chain` 插入一个或多个任务，紧跟其后运行；`append_to_chain` 则把它们加到链的末尾：

```rust
use laravel::queue::{Attempt, job};

#[job]
impl ProcessPodcast {
    async fn handle(self, attempt: &Attempt) -> laravel::Result<()> {
        // ...

        // 接下来运行...
        attempt.prepend_to_chain(TranscribePodcast { podcast_id: self.podcast.id });

        // 在链的末尾运行...
        attempt.append_to_chain((
            NotifyHosts { podcast_id: self.podcast.id },
            UpdatePodcastFeed { podcast_id: self.podcast.id },
        ));

        Ok(())
    }
}
```

这两个方法都接受单个任务、不同类型任务的元组，或同一类型任务的迭代器。当你向 `prepend_to_chain` 传入多个任务时，它们会按列出的顺序在链中剩余任务之前运行。添加的任务只有在当前任务成功或删除自己时才会加入队列。如果当前任务原本不属于任何链，添加任务会开启一条新链。

<a name="chain-failures"></a>
### 链失败

当链中的某个任务永久失败时，其余任务不会运行。要对链失败做出反应，请用 `catch` 注册回调：

```rust
queue::chain((
    ProcessPodcast { podcast: podcast.clone() },
    OptimizePodcast { podcast_id: podcast.id },
))
.catch(PodcastFailed { podcast_id: podcast.id })
.await?;
```

和任务一样，回调是一个派生 `Queueable` 的结构体，好让 Laravel 能把它与链一起存储。用 `#[callback]` 标注它的 `impl`，并实现一个接收失败错误的异步 `catch` 方法：

```rust
use laravel::model::update;
use laravel::queue::{Queueable, callback};

use crate::models::Podcast;

#[derive(Queueable)]
pub struct PodcastFailed {
    pub podcast_id: i64,
}

#[callback]
impl PodcastFailed {
    async fn catch(self, error: &laravel::Error) -> laravel::Result<()> {
        let mut podcast = Podcast::find_or_fail(self.podcast_id).await?;

        update!(podcast { failure: Some(error.to_string()) }).await?;

        Ok(())
    }
}
```

工作进程会在运行失败任务的 [`failed` 钩子](#handling-failures)之前立即调用 `catch`。由于回调是内联执行的，而不是作为队列任务执行，它们不会重试；它们返回的任何错误都会上报给你的错误处理器。如果回调的某个模型记录已被删除，工作进程会跳过该回调，除非你在它的 `#[callback]` 属性中添加 `fail_when_missing_models`，改为报告 `MissingModels` 错误。对于长时间运行或需要重试的清理工作，请从回调中分发一个任务。

如果你之后[重试失败的任务](#failed-jobs)并成功，链会从剩余任务继续。

<a name="job-batches"></a>
## 任务批

Laravel 的任务批让你并行执行一组任务，然后在整个批完成后运行回调。例如，如果用户上传了一个包含 300 个联系人的 CSV 文件，你可以把导入拆成三个各处理 100 行的任务，在工作进程间并发处理，并在三者全部完成后标记导入完成。

把任务传给 `queue::batch` 并 await 它。这里的 `ImportCsv` 是导入一段行的任务：

```rust
use laravel::prelude::*;
use laravel::queue;

pub async fn start(Params(import_id): Params<i64>) -> laravel::Result<Redirect> {
    let batch_id = queue::batch([
        ImportCsv { import_id, rows: 1..=100 },
        ImportCsv { import_id, rows: 101..=200 },
        ImportCsv { import_id, rows: 201..=300 },
    ])
    .name("Import CSV")
    .then(ImportFinished { import_id })
    .catch(ImportFinished { import_id })
    .await?;

    Ok(Redirect::to(format!("/imports/{import_id}/batches/{batch_id}")))
}
```

`queue::batch` 接受同一类型任务的迭代器或不同类型任务的元组。await 会分发每个任务并返回批的 `BatchId`，你可以用它[检查进度](#inspecting-batches)。批中的任务可以按任意顺序完成。调用 `on_connection` 和 `on_queue` 可以把批中的每个任务路由到特定的连接和队列。

<a name="the-batches-tables"></a>
### 批记录表

Laravel 用两张数据库表跟踪批进度：`job_batches` 和 `job_batch_jobs`。应用的 `create_jobs_table` 迁移会连同 [jobs 表](#the-jobs-table)一起创建它们，因此在分发第一个批之前请先运行迁移。

无论哪个队列驱动运行任务，批记录都会保存在默认数据库连接上。

<a name="batch-callbacks"></a>
### 批回调

你可以为批生命周期的三个时间点注册[回调](#chain-failures)。工作进程会在你的回调上调用对应的方法：

| 方法 | 调用时机 | 可选参数 |
| --- | --- | --- |
| `then` | 批中的每个任务都成功 | `&Batch` |
| `catch` | 批中的第一个任务永久失败 | `&Batch` 和 `&laravel::Error` |
| `finally` | 每个任务都已结束，无论成功、失败还是被跳过 | `&Batch` |

例如，下面这个回调会把 `Import` 模型标记为完成，或记录失败原因：

```rust
use laravel::model::update;
use laravel::queue::{Queueable, callback};

use crate::models::Import;

#[derive(Queueable)]
pub struct ImportFinished {
    pub import_id: i64,
}

#[callback]
impl ImportFinished {
    async fn then(self) -> laravel::Result<()> {
        let mut import = Import::find_or_fail(self.import_id).await?;

        update!(import { completed: true }).await?;

        Ok(())
    }

    async fn catch(self, error: &laravel::Error) -> laravel::Result<()> {
        let mut import = Import::find_or_fail(self.import_id).await?;

        update!(import { failure: Some(error.to_string()) }).await?;

        Ok(())
    }
}
```

`&Batch` 参数反映回调运行那一刻的批状态。你可以多次调用 `then`、`catch` 和 `finally` 来注册更多回调。

对于单一用途的回调，你可以改为用 `#[callback]` 标注一个异步函数。`import_id` 这类拥有所有权的参数会随批一起存储，而 `&Batch` 这类框架参数会在运行时注入：

```rust
use laravel::queue::Batch;

#[callback]
async fn log_import(import_id: i64, batch: &Batch) {
    tracing::info!(
        import_id,
        jobs = batch.total_jobs(),
        failed = batch.failed_jobs(),
        "import finished",
    );
}

queue::batch(jobs).finally(log_import(import_id)).await?;
```

<a name="chains-and-batches"></a>
### 链与批

一个批中可以包含[任务链](#job-chains)。每条链按顺序运行自己的任务，同时与批中的其他项并行运行：

```rust
queue::batch((
    queue::chain(ReleasePodcast { podcast_id: 1 })
        .then(SendReleaseNotification { podcast_id: 1 }),
    queue::chain(ReleasePodcast { podcast_id: 2 })
        .then(SendReleaseNotification { podcast_id: 2 }),
))
.then(ReleaseFinished)
.await?;
```

批也可以是链中的一个步骤。当批中的每个任务都完成后，链才继续：

```rust
queue::chain(FlushPodcastCache)
    .then(queue::batch([ReleasePodcast { podcast_id: 1 }, ReleasePodcast { podcast_id: 2 }]))
    .then(queue::batch([
        SendReleaseNotification { podcast_id: 1 },
        SendReleaseNotification { podcast_id: 2 },
    ]))
    .await?;
```

如果批被取消，比如因为其中一个任务失败，外层的链也会停止。

<a name="adding-jobs-and-cancelling-batches"></a>
### 添加任务与取消批

批中的任务可以通过 [`&Attempt`](#inside-a-job) 动态向它的批添加更多任务。对于大型导入，你的处理器可以分发一个启动任务，让它在后台拆分文件，而不是在 HTTP 请求期间构建成千上万个任务：

```rust
use laravel::queue::{Attempt, Queueable, job};

#[derive(Queueable)]
pub struct SplitImport {
    pub import_id: i64,
}

#[job]
impl SplitImport {
    async fn handle(self, attempt: &Attempt) -> laravel::Result<()> {
        let import = Import::find_or_fail(self.import_id).await?;

        let jobs = (0..import.total_rows)
            .step_by(100)
            .map(|start| ImportCsv { import_id: import.id, rows: start + 1..=start + 100 });

        attempt.add_to_batch(jobs);

        Ok(())
    }
}
```

批会保持打开，直到所有添加的任务也完成。要从任务内部取消批，请调用 `attempt.cancel_batch()`；工作进程会跳过所有剩余的待处理任务，批的 `then` 回调也不会运行。在任务之外，可以用 `queue::cancel_batch(batch_id).await?` 取消批。

<a name="inspecting-batches"></a>
### 检查批

用 `queue::find_batch` 按 ID 查找批并报告其进度。如果没有匹配的批，它返回 `None`：

```rust
use laravel::prelude::*;
use laravel::queue::{self, Batch, BatchId};

pub async fn show(Params(batch_id): Params<BatchId>) -> laravel::Result<Json<Batch>> {
    let batch = queue::find_batch(batch_id).await?.or_abort(404)?;

    Ok(Json(batch))
}
```

`Batch` 实现了 `Serialize`，因此你可以直接把它作为 JSON 返回。它提供 0 到 100 的百分比 `progress`，以及 `total_jobs`、`pending_jobs`、`failed_jobs`、`is_finished` 和 `is_cancelled`。

<a name="batch-failures"></a>
### 批失败

默认情况下，批中任何任务永久失败时，Laravel 会取消该批，调用它的 `catch` 回调，并跳过剩余任务。要在某些任务失败时仍继续处理剩余任务，请调用 `allow_failures`：

```rust
queue::batch(jobs).allow_failures().catch(ImportFinished { import_id }).await?;
```

使用 `allow_failures` 时，`catch` 回调会在第一次失败时运行，而 `then` 回调只有在所有失败任务都已重试并成功后才运行。你可以用 `queue:retry-batch` 重试批中所有失败的任务。未使用 `allow_failures` 的批会在第一次失败时被取消，无法用这种方式重试：

```shell
laravel queue:retry-batch 0199f3c2-5b8d-7f3e-9a16-2d4b8e0c7f53
```

重试的任务可能会向已完成的批添加新任务，或恢复它的链。这种情况下，批会保持打开，直到那些任务完成，然后再次运行它的 `finally` 回调，因此请把 `finally` 回调写成幂等的。

<a name="pruning-batches"></a>
### 清理批

已完成的批记录会留在数据库中，直到你清理它们。`queue:prune-batches` 会移除完成超过 24 小时的批。传入 `--hours` 可以保留更久，并在 `src/console/mod.rs` 中[调度](/rust/docs/scheduling)该命令每天运行：

```rust
use laravel::schedule::{self, Schedule};

#[schedule::tasks]
fn schedule(schedule: &mut Schedule) {
    schedule.command("queue:prune-batches --hours=48").daily();
}
```

传入 `--unfinished=N` 可以同时清理超过 `N` 小时仍未完成的批，传入 `--cancelled=N` 可以清理已取消的批。只应清理你不再打算重试的未完成批，因为它们一旦被删除，回调就永远不会运行。

<a name="running-the-worker"></a>
## 运行工作进程

用 `queue:work` 命令启动队列工作进程，开始处理排队的任务：

```shell
laravel queue:work
```

工作进程会持续运行，直到你停止它，并打印每个任务的名称（去掉开头的 `app::`）、结果和耗时：

```text
◆ jobs::ProcessPodcast  412.4ms
▲ jobs::SendInvoice retrying  18.2ms
  the payment service timed out
```

由于工作进程是长期运行的进程，它们会继续运行启动时所用的已编译二进制文件，直到被重启。本地开发时，你可以改用 `npm run dev`，而不必单独管理一个工作进程终端。它会一起启动 Web 服务器、队列工作进程和 Vite 开发服务器，并在 Rust 代码或 `.env` 文件变化时自动重新构建并重启服务器和工作进程：

```shell
npm run dev
```

<a name="worker-options"></a>
### 工作进程选项

默认情况下，工作进程处理默认连接上的默认队列。你可以传入特定的连接名，或按优先级顺序列出多个队列。列出多个队列时，工作进程会先排空高优先级队列，再从低优先级队列取任务：

```shell
laravel queue:work redis
laravel queue:work --queue=high,default
```

| 选项 | 说明 | 默认值 |
| --- | --- | --- |
| `[connection]` | 要处理的队列连接 | 默认连接 |
| `--queue=high,default` | 要处理的队列，按优先级排序 | 连接的默认队列 |
| `--concurrency=4` | 并发处理的任务数 | `1` |
| `--sleep=3` | 没有可用任务时再次轮询前的等待秒数 | `3` |
| `--max-jobs=1000` | 处理这么多任务后退出 | 无限制 |
| `--max-time=3600` | 运行这么多秒后退出 | 无限制 |
| `--stop-when-empty` | 所有被监视的队列为空后退出 | 关闭 |

退出之前，工作进程会完成当前正在处理的所有任务。

队列工作进程还会在 HTTP 服务器旁边运行应用的 [Tick](/rust/docs/tasks#ticks)。如果某个 Tick 只适用于 Web 请求（比如刷新 HTTP 处理器缓冲的计数器），请用 `.when(|host| host.is_server())` 限制它。

<a name="worker-concurrency"></a>
### 工作进程并发

要在单个工作进程内并发处理多个任务，请传入 `--concurrency`：

```shell
laravel queue:work --concurrency=8
```

由于并发任务共享一个工作进程，并发最适合等待网络或数据库的 I/O 密集型任务。请把图像处理这类 CPU 密集型或阻塞型工作交给 [`task::spawn_blocking`](/rust/docs/tasks#blocking-work)，以免拖住其他任务。你也可以在一台或多台服务器上运行多个工作进程；每个任务只会被一个工作进程领取。

<a name="running-workers-in-production"></a>
### 在生产环境运行工作进程

在生产环境中，请在 systemd 或 Supervisor 这类进程管理器下运行队列工作进程，好让它们在退出时自动重启：

```ini
# /etc/systemd/system/app-worker.service
[Unit]
Description=Queue worker
After=network.target

[Service]
WorkingDirectory=/srv/app
ExecStart=/srv/app/app queue:work --concurrency=4
Restart=always
KillSignal=SIGTERM
TimeoutStopSec=150

[Install]
WantedBy=multi-user.target
```

当工作进程收到 `SIGTERM` 时，它会停止领取新任务，并等待正在处理的任务完成。请把进程管理器的停止超时设置为最长任务 `timeout` 的两倍以上，这样即使任务在最后一次尝试时超时，也仍有时间运行它的 `failed` 钩子。

如果工作进程被突然杀死，或它的服务器崩溃，另一个工作进程会在大约一分钟后重新领取它正在处理的任务。被中断的运行算作一次尝试。

<a name="laravel-cloud-workers"></a>
### 在 Laravel Cloud 上运行工作进程

使用[托管队列](#laravel-cloud)部署到 [Laravel Cloud](https://cloud.laravel.com) 时，你不需要配置 systemd、Supervisor，也不需要手动调整工作进程集群的规模。Laravel Cloud 会持续监控你的队列，并根据队列深度、任务延迟和吞吐量自动扩缩工作进程并发。

流量高峰期间，Cloud 会启动更多工作进程来排空积压，避免等待时间不断累积。队列空闲时，工作进程可以缩容到零，这样你不会为两波流量之间的空闲计算付费。工作进程还会在每次部署时自动滚动更新，Laravel Cloud 控制台提供队列深度、吞吐量和失败任务的实时可见性。

<a name="restarting-workers"></a>
### 重启工作进程

由于工作进程会继续运行启动时所用的二进制文件，请在每次部署时重启它们。运行 `queue:restart` 会通知所有正在运行的工作进程完成当前任务并优雅退出，好让你的进程管理器用新版本启动它们：

```shell
laravel queue:restart
```

重启信号通过默认[缓存](/rust/docs/cache)存储协调，因此请使用 `database` 或 `redis` 这类共享存储。

<a name="pausing-queues"></a>
### 暂停队列

要在不关闭工作进程的情况下阻止它们从特定队列领取任务，比如在维护期间，请暂停该队列。指定 `connection:queue`，或只传队列名以针对默认连接：

```shell
laravel queue:pause database:emails
laravel queue:pause emails
```

工作进程会完成已经在运行的任务，并把新任务留在暂停的队列中不动，直到你用 `queue:continue` 恢复它：

```shell
laravel queue:continue database:emails
```

给 `queue:pause` 或 `queue:continue` 传入 `--all`，可以暂停或恢复所有连接上的每个队列。与 `queue:restart` 一样，暂停状态通过默认缓存存储共享。

<a name="counting-jobs"></a>
### 统计任务数量

要监控队列深度，请在队列管理器上调用 `sizes`，比如在某个调度的健康检查中调用，当队列积压时发出告警：

```rust
use laravel::queue;

if let Some(sizes) = queue::manager().sizes("database", "emails").await? {
    tracing::info!(
        pending = sizes.pending,
        running = sizes.reserved,
        total = sizes.total(),
        "emails",
    );
}
```

`pending` 报告已准备好运行的任务，`delayed` 报告正在等待延迟结束的任务，`reserved` 报告当前正在处理的任务。对于不支持队列深度查询的驱动，`sizes` 返回 `None`，SQS 的计数是近似值。

<a name="failed-jobs"></a>
## 失败的任务

事情并不总是按计划发展。当任务永久失败时，Laravel 会把它记录在 `failed_jobs` 表中。运行 `queue:failed` 可以检查失败的任务，最近的排在最前：

```shell
laravel queue:failed
```

要重试失败的任务，请把它的 ID 传给 `queue:retry`，或传 `all` 重试所有失败的任务。重试的任务会被推回原来的连接和队列，并重置尝试次数：

```shell
laravel queue:retry 0199f3c2-5b8d-7f3e-9a16-2d4b8e0c7f53
laravel queue:retry all
```

要删除单个失败的任务，请把它的 ID 传给 `queue:forget`。要清空整张表，请运行 `queue:flush`，或传入 `--hours=48` 只删除失败超过 48 小时的任务。你可以调度 `queue:flush` 来让表保持可控：

```shell
laravel queue:forget 0199f3c2-5b8d-7f3e-9a16-2d4b8e0c7f53
laravel queue:flush --hours=48
```

要删除队列中所有待处理的任务，请运行 `queue:clear`：

```shell
laravel queue:clear redis --queue=emails
```

> [!NOTE]
> 使用 [Laravel Cloud 托管队列](#laravel-cloud)时，永久失败的任务记录在 Laravel Cloud 控制台中，而不是数据库的 `failed_jobs` 表。你可以在控制台中查看错误详情和载荷、重试单个或批量失败的任务，并直接删除失败记录，无需对服务器运行 CLI 命令。

<a name="events"></a>
## 事件

工作进程在处理任务时会分发 `laravel::queue::events` 中的[事件](/rust/docs/events)。监听器在任务的上下文中运行，继承任务分发时携带的或执行期间添加的任何[上下文值](/rust/docs/context)。

`JobProcessed` 和 `JobFailed` 都包含一个 `event.job` 字段，类型为 `JobInfo`，描述该任务：`id`、`name`、`connection`、`queue`，以及从 1 开始的 `attempt` 编号。

`JobProcessed` 会在每次尝试后触发，携带 `event.duration` 和 `event.outcome`，后者是 `Succeeded`、`Released`、`Deleted`、`Debounced`、`MissingModels`、`Retrying` 或 `Failed` 之一。因为[模型的记录被删除](#models-in-jobs)而被工作进程删除的任务会报告 `MissingModels`，因此你可以统计这些任务或对其告警，而不必让它们失败。例如，下面这个监听器会在任务耗时超过 30 秒时记录一条警告：

```rust
use laravel::event::{Event, listener};
use laravel::prelude::*;
use laravel::queue::events::JobProcessed;

#[listener]
pub async fn warn_about_slow_jobs(event: Event<JobProcessed>) -> laravel::Result<()> {
    if event.duration > 30.seconds() {
        tracing::warn!(
            job = %event.job.name,
            queue = %event.job.queue,
            duration = %event.duration,
            "slow job",
        );
    }

    Ok(())
}
```

`JobFailed` 会在任务永久失败后触发一次，此时它的 `failed` 钩子已经运行。由于失败的任务已经上报给你的[错误处理器](/rust/docs/errors#reporting-errors)，当你需要自定义告警或指标时，请监听 `JobFailed`。除了 `event.job`，它还提供 `event.error`，你可以用 `is::<E>()` 或 `downcast_ref::<E>()` 检查它：

```rust
use laravel::event::{Event, listener};
use laravel::queue::events::JobFailed;
use laravel::queue::{JobTimedOut, MissingModels};

#[listener]
pub async fn notify_on_job_failure(event: Event<JobFailed>) -> laravel::Result<()> {
    let reason = if event.error.is::<JobTimedOut>() {
        "timed out"
    } else if event.error.is::<MissingModels>() {
        "lost its models"
    } else {
        "failed"
    };

    tracing::error!(
        id = %event.job.id,
        job = %event.job.name,
        queue = %event.job.queue,
        attempt = event.job.attempt,
        error = %event.error,
        "job {reason}",
    );

    Ok(())
}
```

`event.error` 中常见的错误类型包括：

| 错误类型 | 原因 |
| --- | --- |
| `laravel::queue::JobTimedOut` | 本次尝试超过了任务配置的 `timeout` |
| `laravel::queue::MissingModels` | 设置了 `fail_when_missing_models` 的任务运行前，某个模型字段的数据库记录已被删除 |
| `laravel::rate_limit::TooManyAttempts` | 受速率限制的任务在 `retry_for` 窗口结束前无法运行 |
| 应用错误 | 从 `handle` 返回或传给 `attempt.fail(error)` 的任何错误类型 |

`sync` 连接和 `dispatch_sync` 不会分发这些事件。

<a name="writing-a-driver"></a>
## 编写驱动

扩展包可以通过注册自定义驱动来支持更多队列后端，比如 Cloudflare Queues。实现 `Driver` 来推送、预留和清空任务，实现 `ReservedJob` 来管理每个已预留任务的租约和完成状态。Laravel 的工作进程会自动处理重试、超时和失败任务记录，并按 `LEASE` 时长在每个 `HEARTBEAT` 为活动预留续期，因此驱动只需管理任务的存储和预留。

下面是一个针对 Cloudflare Queues HTTP 拉取 API 的示例驱动，使用了 Laravel 的 [HTTP 客户端](/rust/docs/http-client)：

```rust
use std::time::Duration;

use laravel::http::client::{self, PendingRequest};
use laravel::queue::{Driver, LEASE, Reservation, ReservedJob};
use serde::Deserialize;
use serde_json::json;

#[derive(Debug, Clone)]
pub struct CloudflareSettings {
    pub account_id: String,
    pub token: String,
}

#[derive(Clone)]
pub struct CloudflareDriver {
    settings: CloudflareSettings,
}

impl CloudflareDriver {
    fn queue_api(&self, queue: &str) -> PendingRequest {
        client::base_url(format!(
            "https://api.cloudflare.com/client/v4/accounts/{}/queues/{queue}",
            self.settings.account_id
        ))
        .token(&self.settings.token)
        .accept_json()
        .ensure_successful()
    }
}

pub struct CloudflareJob {
    driver: CloudflareDriver,
    queue: String,
    payload: String,
    attempts: u32,
    lease_id: String,
}

#[derive(Deserialize)]
struct Envelope<T> {
    result: T,
}

#[derive(Deserialize)]
struct PullResult {
    messages: Vec<PulledMessage>,
}

#[derive(Deserialize)]
struct PulledMessage {
    body: String,
    attempts: u32,
    lease_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AckResult {
    #[serde(default)]
    ack_count: u64,
    #[serde(default)]
    retry_count: u64,
}

impl Driver for CloudflareDriver {
    type Job = CloudflareJob;

    async fn push(
        &self,
        queue: &str,
        payload: String,
        delay: Duration,
    ) -> laravel::Result<()> {
        self.queue_api(queue)
            .post("/messages")
            .json(json!({
                "body": payload,
                "content_type": "text",
                "delay_seconds": delay.as_secs(),
            }))
            .await?;

        Ok(())
    }

    async fn reserve(&self, queues: &[String]) -> laravel::Result<Option<CloudflareJob>> {
        for queue in queues {
            let response: Envelope<PullResult> = self
                .queue_api(queue)
                .post("/messages/pull")
                .json(json!({
                    "batch_size": 1,
                    "visibility_timeout_ms": LEASE.as_millis(),
                }))
                .await?
                .json()?;

            if let Some(message) = response.result.messages.into_iter().next() {
                return Ok(Some(CloudflareJob {
                    driver: self.clone(),
                    queue: queue.clone(),
                    payload: message.body,
                    attempts: message.attempts,
                    lease_id: message.lease_id,
                }));
            }
        }

        Ok(None)
    }

    async fn clear(&self, queue: &str) -> laravel::Result<u64> {
        self.queue_api(queue)
            .post("/purge")
            .json(json!({ "delete_messages_permanently": true }))
            .await?;

        Ok(0)
    }
}

impl ReservedJob for CloudflareJob {
    fn queue(&self) -> &str {
        &self.queue
    }

    fn payload(&self) -> &str {
        &self.payload
    }

    fn attempts(&self) -> u32 {
        self.attempts
    }

    async fn renew(&self) -> laravel::Result<Reservation> {
        // Cloudflare Queues 在拉取时设置可见性窗口，而不是按租约续期...
        Ok(Reservation::Held)
    }

    async fn delete(&self) -> laravel::Result<Reservation> {
        let response: Envelope<AckResult> = self
            .driver
            .queue_api(&self.queue)
            .post("/messages/ack")
            .json(json!({ "acks": [{ "lease_id": self.lease_id }] }))
            .await?
            .json()?;

        if response.result.ack_count > 0 {
            Ok(Reservation::Held)
        } else {
            Ok(Reservation::Lost)
        }
    }

    async fn release(&self, delay: Duration) -> laravel::Result<Reservation> {
        let response: Envelope<AckResult> = self
            .driver
            .queue_api(&self.queue)
            .post("/messages/ack")
            .json(json!({
                "retries": [{
                    "lease_id": self.lease_id,
                    "delay_seconds": delay.as_secs(),
                }],
            }))
            .await?
            .json()?;

        if response.result.retry_count > 0 {
            Ok(Reservation::Held)
        } else {
            Ok(Reservation::Lost)
        }
    }
}
```

如果预留已失效且另一个工作进程领取了该任务，请从 `renew`、`delete` 或 `release` 返回 `Reservation::Lost`，以此告知当前工作进程停止操作它。你还可以覆盖 `Driver::bulk` 以支持批量推送，覆盖 `Driver::sizes` 以报告 `QueueSizes`，以及在后端自行记录失败任务时覆盖 `ReservedJob::fail`。

在服务提供者的 `register` 方法中按名称注册驱动：

```rust
use laravel::container::Registrar;
use laravel::foundation::ServiceProvider;

impl ServiceProvider for CloudflareQueueServiceProvider {
    fn register(&self, app: &mut Registrar) {
        app.queue().extend("cloudflare", async |_app, definition| {
            let settings = definition.settings::<CloudflareSettings>()?.clone();

            Ok(CloudflareDriver { settings })
        });
    }
}
```

然后配置一个引用该驱动的[自定义连接](#defining-your-own-connections)，传入驱动期望的任何自定义设置：

```rust
use laravel::config::queue::ConnectionConfig;

queue.add_connection(
    "cloudflare",
    ConnectionConfig::custom("cloudflare")
        .queue("emails-queue-id")
        .settings(CloudflareSettings {
            account_id: env.get("CLOUDFLARE_ACCOUNT_ID").unwrap_or_default(),
            token: env.get("CLOUDFLARE_API_TOKEN").unwrap_or_default(),
        }),
);
```

> [!NOTE]
> Laravel 会在首次使用时为每个已配置的连接调用一次驱动工厂，并在应用的生命周期内缓存该实例，在并发请求和工作进程之间共享。基于 TCP 协议的驱动应在内部持有一个连接池或可重连的客户端，而基于 `laravel::http::client` 的驱动会自动共享 Laravel 的连接池化 HTTP 客户端。

<a name="testing"></a>
## 测试

在测试分发任务的代码时，你通常希望验证正确的任务已排入队列而不实际执行它，然后单独测试任务的逻辑。

在测试中，Laravel 默认把所有任务路由到 `sync` 连接，即使任务、链、批或队列通知指定了其他连接。除非你伪造队列，否则分发的任务会立即执行。要针对真实的队列后端测试，请在测试配置中覆盖 `QUEUE_CONNECTION`。

<a name="faking-the-queue"></a>
### 伪造队列

调用 `queue::fake()` 可以拦截分发的任务，而不推送或执行它们，然后对返回的伪造对象进行断言：

```rust
use laravel::queue;
use laravel::testing::prelude::*;

#[laravel::test]
async fn uploading_a_podcast_queues_it_for_processing(app: Application) {
    let queue = queue::fake();

    app.post("/podcasts").json(json!({ "title": "Episode 1" })).await.assert_redirect();

    queue.assert_pushed::<ProcessPodcast>();
    queue.assert_pushed_times::<ProcessPodcast>(1);

    queue.assert_pushed_where::<ProcessPodcast>(|job| {
        job.podcast.title == "Episode 1" && job.queue() == "default"
    });
}
```

断言谓词接收反序列化后的任务，以及 `id()`、`connection()`、`queue()` 和 `delay()`。`connection()` 反映分发时请求的连接，`delay()` 直接与 duration span 比较，例如 `job.delay() == 10.minutes()`。你也可以用 `assert_not_pushed::<T>()`、`assert_not_pushed_where` 和 `assert_nothing_pushed()` 进行断言。

伪造对象会遵循数据库事务，只在提交后记录任务。它还会让每个任务完整地走一遍序列化往返，因此序列化 bug 会立即让测试失败。`job.user` 这类模型字段会被保留，但不含关联，也不需要谓词内访问数据库。

要只伪造特定的任务类型，或伪造除某些任务之外的一切，请链式调用 `only` 或 `except`。未伪造的任务会正常分发：

```rust
let queue = queue::fake().only::<ProcessPodcast>();
let queue = queue::fake().except::<SendInvoice>();
```

伪造对象会一直有效，直到它的句柄被丢弃。

<a name="testing-a-job"></a>
### 测试任务

要直接测试任务的 `handle` 方法，请用 `app.job(..)` 执行一次尝试，并对结果断言。例如，下面这个测试验证 `ProcessPodcast` 在上传尚未完成时释放自己：

```rust
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn uploading_podcasts_are_released(app: Application) -> laravel::Result<()> {
    let podcast = create!(Podcast { title: "Episode 1", uploaded: false }).await?;

    app.job(ProcessPodcast { podcast })
        .await
        .assert_released_after(30.seconds());

    Ok(())
}
```

任务会像在工作进程上一样走完它的[中间件](#job-middleware)。调用 `attempt(n)` 可以为 `attempt.number()` 模拟特定的重试次数。可用的结果断言包括 `assert_succeeded`、`assert_released`、`assert_released_after`、`assert_deleted`、`assert_failed` 和 `assert_failed_with::<E>()`。测试尝试只运行一次，不会重试，也不会调用 `failed`。

<a name="testing-chains"></a>
### 测试链

[队列伪造](#faking-the-queue)会把每条链与它的第一个任务一起记录。用 `assert_chained` 配合任务类型元组来验证链的顺序：

```rust
let queue = queue::fake();

app.post("/orders/42/ship").await.assert_redirect();

queue.assert_chained::<(ShipOrder, RecordShipment, UpdateInventory)>();
```

要检查链中后续任务的载荷，请在 `assert_pushed_where` 内调用 `chain().get::<T>(index)`：

```rust
queue.assert_pushed_where::<ShipOrder>(|job| {
    job.chain().get::<RecordShipment>(0).is_some_and(|next| next.order_id == 42)
});
```

要测试[动态修改自己的链](#adding-jobs-to-the-chain)的任务，请用 [`app.job(..)`](#testing-a-job) 运行它，并用任务类型或任务类型元组调用 `assert_chained`：

```rust
app.job(ProcessPodcast { podcast })
    .await
    .assert_succeeded()
    .assert_chained::<TranscribePodcast>();
```

<a name="testing-batches"></a>
### 测试批

[队列伪造](#faking-the-queue)会拦截分发的批，而不写入批记录表或执行其中的任务。用 `assert_batched` 对分发的批进行断言：

```rust
let queue = queue::fake();

app.post("/imports").json(json!({ "file": "contacts.csv" })).await.assert_redirect();

queue.assert_batched(|batch| {
    batch.name() == Some("Import CSV")
        && batch.jobs().len() == 3
        && batch.jobs().get::<ImportCsv>(0).is_some_and(|job| job.rows == (1..=100))
});
```

在谓词内，你还可以检查 `then()`、`catch()`、`finally()` 和 `allows_failures()`。调用 `queue.assert_nothing_batched()` 可以验证没有分发任何批。

由于伪造对象不会执行批回调，你可以用 `app.callback` 直接测试回调。默认情况下，回调会收到一个合成的单任务批，你可以用 `total_jobs`、`failed_jobs` 及相关构建器自定义它：

```rust
app.callback(ImportFinished { import_id: 7 }).total_jobs(3).then().await?;
```

要测试向批添加任务或取消批的任务，请用 `app.job(..).in_batch()` 执行它，并用 `added_to_batch()` 或 `assert_batch_cancelled()` 断言：

```rust
let result = app.job(ImportCsv { rows: 1..=100 }).in_batch().await;

result.assert_succeeded();

assert_eq!(result.added_to_batch().len(), 1);
assert!(
    result
        .added_to_batch()
        .get::<ImportCsv>(0)
        .is_some_and(|job| job.rows == (101..=200))
);

app.job(ImportCsv { rows: 1..=0 })
    .in_batch()
    .await
    .assert_batch_cancelled();
```
