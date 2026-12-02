# 事件

- [简介](#introduction)
- [定义事件](#defining-events)
- [定义监听器](#defining-listeners)
    - [自动发现带标记的监听器](#discovering-tagged-listeners)
    - [注册监听器](#registering-listeners)
- [分发事件](#dispatching-events)
    - [失败处理](#failures-and-cancellation)
    - [后台分发](#background-dispatch)
- [队列监听器](#queued-listeners)
    - [队列选项](#queue-options)
    - [监听器结构体](#listener-structs)
    - [监听器防抖](#debouncing-listeners)
- [数据库事务](#database-transactions)
    - [在事务中运行监听器](#running-listeners-in-the-transaction)
- [测试事件](#testing-events)
    - [只伪造指定事件](#faking-selected-events)
    - [测试单个监听器](#testing-a-listener)
    - [测试队列监听器](#testing-queued-listeners)

<a name="introduction"></a>
## 简介

事件提供了一种清晰的方式，把你的应用解耦，让单个动作可以触发多个副作用。当客户下订单时，你可能想发送一封收据邮件、写入一条审计日志，并通知仓库。与其每新增一个步骤就往订单逻辑里堆代码，不如分发一个 `OrderPlaced` 事件，让彼此独立的监听器去响应它。

事件就是一个普通的 Rust 结构体，监听器则是一个用 `#[listener]` 标记的异步函数。应用启动时，Laravel 会自动发现你的监听器，因此无需手动注册。模型在创建、更新或删除时也会分发[模型事件](/rust/docs/models#events)，而[广播](/rust/docs/broadcasting)让你可以通过 WebSocket 把事件推送到浏览器。

<a name="defining-events"></a>
## 定义事件

事件是一个派生 `Event` 的结构体。新应用把事件放在 `src/events/` 目录中：

```rust
use laravel::event::Event;

#[derive(Event)]
pub struct OrderPlaced {
    pub order_id: i64,
    pub email: String,
    pub total: i64,
}
```

事件保存拥有所有权的值（例如用 `String` 而不是 `&str`），因此监听器需要的数据请克隆或复制，而不是从请求中借用。

<a name="defining-listeners"></a>
## 定义监听器

监听器是一个用 `#[listener]` 标注的异步函数。它的第一个参数是 `Event<T>`，解引用后就是你的事件结构体，返回值是 `()` 或 `laravel::Result<()>`。新应用把监听器放在 `src/listeners/` 目录中。例如，下面这个监听器会发送一封 `OrderReceipt` [mailable 邮件](/rust/docs/mail#writing-mailables)：

```rust
use laravel::event::{Event, listener};
use laravel::mail;

use crate::events::OrderPlaced;
use crate::mail::OrderReceipt;

#[listener]
pub async fn send_receipt(event: Event<OrderPlaced>) -> laravel::Result<()> {
    mail::to(&event.email)
        .send(OrderReceipt {
            order_id: event.order_id,
        })
        .await?;

    Ok(())
}
```

与 HTTP 处理器一样，监听器可以在事件参数之后，以任意顺序接收通过 `Inject<T>` 注入的[服务](/rust/docs/container)和通过 `Section<T>` 注入的[配置段](/rust/docs/configuration#your-own-config-sections)。

<a name="discovering-tagged-listeners"></a>
### 自动发现带标记的监听器

Laravel 会自动发现应用 `app` 库 crate 中的 `#[listener]` 函数。你可以把它们放在任何模块里，只要 `src/lib.rs` 声明了该模块，让它参与编译即可。新应用会声明 `pub mod listeners`，并把监听器标记为 `pub`，以便测试直接引用它们。

扩展包在其服务提供者的 `register` 方法中选择启用监听器自动发现：

```rust
use laravel::container::Registrar;

fn register(&self, app: &mut Registrar) {
    app.events().discover(env!("CARGO_CRATE_NAME"));
}
```

如果应用库 crate 的名称不是 `app`，请在 `src/app.rs` 的 `with_events` 中调用 `events.discover(env!("CARGO_CRATE_NAME"))`。

<a name="registering-listeners"></a>
### 注册监听器

要注册一个不用 `#[listener]` 的监听器（例如内联闭包，或在另一个 crate 中定义的函数），请在 `src/app.rs` 的 `with_events` 中调用 `events.listen`。Laravel 会从监听器的第一个参数推断事件类型：

```rust
use laravel::event::Event;

Application::configure()
    .with_events(|events, _config| {
        events.listen(async |event: Event<OrderPlaced>| {
            tracing::info!(order_id = event.order_id, "Order placed");
        });
    })
```

扩展包可以在其服务提供者的 `register` 方法中使用 `app.events().listen(..)` 手动注册监听器。

> [!WARNING]
> 不要再把 `#[listener]` 函数同时传给 `events.listen`，否则每次分发时它都会执行两次。

<a name="dispatching-events"></a>
## 分发事件

在事件实例上调用 `dispatch`，即可通知它的监听器。例如，给定一个 `Order` [模型](/rust/docs/models)，下面这个函数会创建订单并分发 `OrderPlaced`：

```rust
use laravel::model::create;

use crate::events::OrderPlaced;
use crate::models::{Order, User};

pub async fn place_order(user: &User, total: i64) -> laravel::Result<Order> {
    let order = create!(Order {
        user_id: user.id,
        total,
    })
    .await?;

    OrderPlaced {
        order_id: order.id,
        email: user.email.clone(),
        total,
    }
    .dispatch()
    .await?;

    Ok(order)
}
```

`dispatch` 会依次调用该事件的所有监听器，等它们全部完成后才返回。

<a name="failures-and-cancellation"></a>
### 失败处理

如果某个监听器返回错误，剩余的监听器会被跳过，`dispatch` 会返回这个错误。处理器用 `?` 把错误向上抛出时，会返回一个[错误响应](/rust/docs/errors)。如果不想让某个监听器的失败导致请求失败，请上报该错误，而不是返回它：

```rust
let event = OrderPlaced {
    order_id: order.id,
    email: user.email.clone(),
    total,
};

if let Err(error) = event.dispatch().await {
    laravel::report(error);
}
```

在[数据库事务](#database-transactions)内部，监听器会在事务提交之后运行，因此监听器的错误会改由 `db::transaction` 返回。

<a name="background-dispatch"></a>
### 后台分发

当请求不需要等待监听器完成时，调用 `dispatch_background`。它会在当前进程的后台任务中启动监听器，并立即返回，无需 `.await`：

```rust
OrderPlaced {
    order_id: order.id,
    email: user.email.clone(),
    total,
}
.dispatch_background()?;
```

由于没有调用方等待这个任务，Laravel 会自动[上报](/rust/docs/errors)监听器的任何错误。在[数据库事务](#database-transactions)内部，后台任务只会在事务提交后启动，而事务回滚会丢弃它。在优雅关闭期间，服务器会等待正在执行的后台事件，最多等待 `SERVER_SHUTDOWN_TIMEOUT`。

> [!WARNING]
> 后台事件只保存在内存中，不会重试，因此崩溃或重启可能导致它们丢失。对于必须可靠完成的工作，请使用[队列监听器](#queued-listeners)。

<a name="queued-listeners"></a>
## 队列监听器

当监听器执行发送邮件、调用第三方 API 这类耗时工作时，可以用 `#[listener(queued)]` 让它在你的[队列](/rust/docs/queues)上运行。由于队列需要把事件序列化，直到工作进程处理它，因此事件还必须派生 `Queueable`：

```rust
use laravel::event::{Event, listener};
use laravel::mail;
use laravel::queue::Queueable;

use crate::mail::OrderReceipt;

#[derive(Event, Queueable)]
pub struct OrderPlaced {
    pub order_id: i64,
    pub email: String,
    pub total: i64,
}

#[listener(queued)]
pub async fn send_receipt(event: Event<OrderPlaced>) -> laravel::Result<()> {
    mail::to(&event.email)
        .send(OrderReceipt {
            order_id: event.order_id,
        })
        .await?;

    Ok(())
}
```

现在分发事件会推入一个包含该事件的 job，由[队列工作进程](/rust/docs/queues#running-the-worker)异步执行监听器，而未加队列的监听器仍然内联运行。在数据库事务中，job 只会在事务提交后推入，与任何[队列 job](/rust/docs/queues#database-transactions) 一样。

队列监听器的行为与 [job](/rust/docs/queues#inside-a-job) 类似。在 `Event<T>` 之后，它们可以接收 `Inject<T>` 服务、`Section<T>` 配置段，以及 `&Attempt`，用于释放、删除或标记 job 失败。事件字段中还可以保存[模型](/rust/docs/queues#models-in-jobs)，工作进程会在调用监听器前从数据库中重新加载它们。如果到那时模型对应的行已被删除，工作进程会删除该 job 而不调用监听器，除非监听器设置了 `fail_when_missing_models` 选项。

<a name="queue-options"></a>
### 队列选项

`#[listener(queued, ..)]` 支持所有 [`#[job]` 选项](/rust/docs/queues#job-options)（例如 `queue`、`tries`、`backoff` 和 `timeout`），也支持 `connection` 和 `delay`：

```rust
#[listener(
    queued,
    connection = "redis",
    queue = "emails",
    delay = 10.minutes(),
    tries = 3,
    backoff = 1.minutes(),
)]
pub async fn send_receipt(event: Event<OrderPlaced>) -> laravel::Result<()> {
    // Email the receipt...
    todo!()
}
```

Laravel 使用监听器的模块路径来标识队列 job，例如 `app::listeners::send_receipt`。在重命名或移动一个可能仍有排队 job 待处理的监听器之前，请设置 `name = "app::listeners::send_receipt"` 以保持兼容。

<a name="listener-structs"></a>
### 监听器结构体

当队列监听器需要在 `handle` 之外提供更多钩子时，可以把 `#[listener(queued)]` 放在一个单元结构体的 `impl` 块上。实现一个异步的 `handle` 函数，以及下面任意可选钩子（它们都不接收 `self`）：

| 函数 | 参数 | 用途 |
| --- | --- | --- |
| `handle` | `Event<T>`，以及服务、配置段和 `&Attempt` | 在工作进程上执行监听器。 |
| `failed` | `Event<T>`、`&laravel::Error`，以及服务、配置段和 `&Attempt` | 当 job [永久失败](/rust/docs/queues#handling-failures)时进行清理。 |
| `should_queue` | `&T` | 返回 `false` 可跳过为该事件排队监听器。 |
| `middleware` | `&T` | 返回包裹监听器的 [job 中间件](/rust/docs/queues#job-middleware)。 |
| `debounce_id` | `&T` | 将[防抖](#debouncing-listeners)的监听器运行分组。 |

例如，下面这个监听器会为金额不少于 50 美元（`total` 以美分为单位）的订单赠送一张礼品卡，并在所有重试都失败时记录一条警告：

```rust
use laravel::event::{Event, listener};
use laravel::model::create;

use crate::events::OrderPlaced;
use crate::models::GiftCard;

pub struct RewardGiftCard;

#[listener(queued, queue = "rewards", tries = 3)]
impl RewardGiftCard {
    fn should_queue(event: &OrderPlaced) -> bool {
        event.total >= 5000
    }

    async fn handle(event: Event<OrderPlaced>) -> laravel::Result<()> {
        create!(GiftCard {
            order_id: event.order_id,
            amount: 500,
        })
        .await?;

        Ok(())
    }

    async fn failed(event: Event<OrderPlaced>, error: &laravel::Error) {
        tracing::warn!(
            order_id = event.order_id,
            %error,
            "Couldn't reward a gift card",
        );
    }
}
```

`should_queue` 在 job 推入之前运行，因此被跳过的监听器完全不会接触队列。

<a name="debouncing-listeners"></a>
### 监听器防抖

当事件在短时间内反复触发时，你可能只想处理最后一次。例如，用户在 1 分钟内保存了 5 次个人资料，应该只收到一封确认邮件，而不是 5 封。请用 `debounce_for` 和一个能把相关事件分组的 `debounce_id`，来监听 [`Updated<User>`](/rust/docs/models#events) 模型事件：

```rust
use laravel::event::{Event, listener};
use laravel::mail;
use laravel::model::Updated;

use crate::mail::ProfileUpdated;
use crate::models::User;

pub struct SendProfileUpdatedEmail;

#[listener(queued, debounce_for = 1.minutes())]
impl SendProfileUpdatedEmail {
    fn debounce_id(event: &Updated<User>) -> i64 {
        event.model.id
    }

    async fn handle(event: Event<Updated<User>>) -> laravel::Result<()> {
        mail::to(&event.model.email)
            .send(ProfileUpdated {
                user: event.model.clone(),
            })
            .await?;

        Ok(())
    }
}
```

现在每位用户都会在最后一次更新的一分钟后收到一封邮件。如果不提供 `debounce_id`，所有 `Updated<User>` 事件会共用一个防抖键，不区分用户。为了保证用户持续不停保存时监听器仍能运行，可以用 `max_wait` 限制最长等待时间，例如 `#[listener(queued, debounce_for = 1.minutes(), max_wait = 5.minutes())]`。

防抖的 job 会记录在你的默认[缓存](/rust/docs/cache)存储中，因此在多台服务器上运行时，请使用 `database` 或 `redis` 这样的共享存储。你可以在[防抖 job](/rust/docs/queues#debounced-jobs)文档中进一步了解防抖选项。

<a name="database-transactions"></a>
## 数据库事务

在[数据库事务](/rust/docs/database#transactions)内分发的事件，会等到最外层事务提交后才运行其监听器。如果事务回滚，这些待处理的事件会被丢弃，监听器绝不会发送收据或读取未提交的行。在事务之外，`dispatch` 会立即运行监听器。[Job](/rust/docs/queues#database-transactions)和[广播](/rust/docs/broadcasting#delivery-and-transactions)同样会等事务提交。

例如，下面这个版本的 `place_order` 会原子地保存订单及其支付记录，并且只在两者都提交后分发 `OrderPlaced`：

```rust
use laravel::db;
use laravel::model::create;

use crate::events::OrderPlaced;
use crate::models::{Order, Payment, User};

pub async fn place_order(user: &User, total: i64) -> laravel::Result<Order> {
    let order = db::transaction(async |_| {
        let order = create!(Order {
            user_id: user.id,
            total,
        })
        .await?;

        create!(Payment {
            order_id: order.id,
            amount: total,
        })
        .await?;

        OrderPlaced {
            order_id: order.id,
            email: user.email.clone(),
            total,
        }
        .dispatch()
        .await?;

        Ok(order)
    })
    .await?;

    Ok(order)
}
```

在事务内部，`dispatch` 会立即返回 `Ok`，并把执行推迟到提交之后。如果某个被推迟的监听器在提交后失败，`db::transaction` 会返回 `AfterCommitError`，而数据库更改仍保持已提交状态。不要重试该事务，因为订单已经保存。你可以在[数据库事务](/rust/docs/database#after-commit-work-from-business-logic)文档中进一步了解如何处理提交后的失败。

<a name="running-listeners-in-the-transaction"></a>
### 在事务中运行监听器

有些监听器必须参与事务本身，例如预占库存——它应当与订单一起成功或回滚。请用 `#[listener(at_dispatch)]` 标注这些监听器，这样它们会在调用 `dispatch` 时立即运行，而不是等待提交：

```rust
use laravel::event::{Event, listener};
use laravel::model::create;

use crate::events::OrderPlaced;
use crate::models::Reservation;

#[listener(at_dispatch)]
pub async fn reserve_stock(event: Event<OrderPlaced>) -> laravel::Result<()> {
    create!(Reservation {
        order_id: event.order_id,
    })
    .await?;

    Ok(())
}
```

由于 `dispatch` 会在返回前运行 `at_dispatch` 监听器，它们的数据库写入会随外层事务一起提交或回滚，用 `?` 向上抛出错误也会让事务回滚。该事件的其他所有监听器仍然等待提交。请让 `at_dispatch` 监听器保持足够快，因为它们执行期间事务会一直持有行锁。

要让某个事件的所有监听器都在分发时运行，请用 `#[event(at_dispatch)]` 标记事件结构体。在 `with_events` 中手动注册监听器时，请调用 `events.listen_at_dispatch(reserve_stock)`。

<a name="testing-events"></a>
## 测试事件

在测试会分发事件的代码时，你通常希望断言预期的事件已被分发，同时单独测试监听器。调用 `event::fake()` 可以记录被分发的事件而不执行其监听器，然后对返回的伪造对象运行断言：

```rust
use laravel::event;
use laravel::model::create;
use laravel::testing::prelude::*;
use serde_json::json;

use app::events::OrderPlaced;
use app::models::User;

#[laravel::test]
async fn placing_an_order_dispatches_an_event(app: Application) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor",
        email: "taylor@example.com",
        password: "password",
    })
    .await?;

    let events = event::fake();

    app.post("/orders")
        .acting_as(&user)
        .json(json!({ "total": 2500 }))
        .await
        .assert_created();

    events.assert_dispatched::<OrderPlaced>();

    events.assert_dispatched_where::<OrderPlaced>(|event| {
        event.email == "taylor@example.com" && event.total == 2500
    });

    events.assert_dispatched_times::<OrderPlaced>(1);

    Ok(())
}
```

你也可以调用 `assert_not_dispatched::<T>()`、`assert_not_dispatched_where` 和 `assert_nothing_dispatched()`。要直接查看已记录的事件，`events.dispatched::<OrderPlaced>()` 会按分发顺序返回它们。

伪造对象在其句柄的整个生命周期内保持有效；丢弃句柄后，事件分发恢复正常。每个测试应用都维护一个独立的伪造对象，因此并发测试之间永远不会看到彼此的事件。

<a name="faking-selected-events"></a>
### 只伪造指定事件

要只伪造特定事件、让其他所有事件照常执行监听器，请在调用应用之前链式调用 `.only::<T>()`：

```rust
let events = event::fake()
    .only::<OrderPlaced>()
    .only::<OrderCancelled>();
```

要伪造除特定事件之外的所有事件，请链式调用 `.except::<T>()`，例如 `event::fake().except::<OrderShipped>()`。

<a name="testing-a-listener"></a>
### 测试单个监听器

要在隔离环境中测试单个监听器，而不运行同一事件的其他监听器，请把监听器和事件实例传给 `app.listener`。监听器会正常解析它注入的服务，因此[替换的伪造实现](/rust/docs/testing#swapping-services)和[邮件伪造](/rust/docs/mail#testing)之类的辅助函数都能按预期工作：

```rust
use laravel::mail;
use laravel::testing::prelude::*;

use app::events::OrderPlaced;
use app::listeners::send_receipt;
use app::mail::OrderReceipt;

#[laravel::test]
async fn customers_get_a_receipt(app: Application) -> laravel::Result<()> {
    let mail = mail::fake();

    app.listener(
        send_receipt,
        OrderPlaced {
            order_id: 42,
            email: "taylor@example.com".into(),
            total: 2500,
        },
    )
    .await?;

    mail.assert_sent_where::<OrderReceipt>(|email| email.has_to("taylor@example.com"));

    Ok(())
}
```

`app.listener` 会返回监听器产生的任何错误。对于队列监听器，`app.listener` 会把它的 job 推入队列；由于测试使用 `sync` 队列连接（即使监听器指定了自定义的 `connection`），job 会在 `app.listener` 返回之前执行。

<a name="testing-queued-listeners"></a>
### 测试队列监听器

队列监听器会推入一个 `Queued<L>` job，它解引用后就是事件。要确认分发事件确实把监听器排入了队列，请使用[队列伪造](/rust/docs/queues#faking-the-queue)：

```rust
use laravel::event::Queued;
use laravel::model::create;
use laravel::queue;
use laravel::testing::prelude::*;
use serde_json::json;

use app::listeners::send_receipt;
use app::models::User;

#[laravel::test]
async fn placing_an_order_queues_the_receipt(app: Application) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor",
        email: "taylor@example.com",
        password: "password",
    })
    .await?;

    let queue = queue::fake();

    app.post("/orders")
        .acting_as(&user)
        .json(json!({ "total": 2500 }))
        .await
        .assert_created();

    queue.assert_pushed_where::<Queued<send_receipt>>(|job| {
        job.email == "taylor@example.com" && job.queue() == "emails"
    });

    Ok(())
}
```

由于 `event::fake()` 会完全阻止监听器运行，两者同时启用时不会有任何东西进入队列。测试队列监听器时，请单独使用 `queue::fake()`。

要测试单次 job 尝试的行为（例如释放或失败），请用 [`app.job`](/rust/docs/queues#testing-a-job) 直接运行队列监听器 job：

```rust
app.job(Queued::<send_receipt>::new(OrderPlaced {
    order_id: 42,
    email: "taylor@example.com".into(),
    total: 2500,
}))
.await
.assert_succeeded();
```
