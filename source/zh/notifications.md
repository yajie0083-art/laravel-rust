# 通知

- [简介](#introduction)
- [编写通知](#writing-notifications)
    - [邮件消息](#mail-messages)
    - [短信消息](#sms-messages)
    - [Slack 消息](#slack-messages)
- [可通知对象](#notifiables)
- [发送通知](#sending-notifications)
    - [将通知加入队列](#queueing-notifications)
- [为每个可通知对象选择渠道](#choosing-channels)
- [扩展包渠道](#package-channels)
    - [通过扩展包渠道发送](#sending-through-a-package-channel)
    - [编写渠道](#writing-a-channel)
- [测试](#testing)

<a name="introduction"></a>
## 简介

当客户付清一张发票时，你可能想给他们发邮件、发短信，并把这次付款发布到他们团队的 Slack 频道。一条通知只需描述一次这个事件，再为每个渠道构建一条消息，然后 Laravel 会把这些消息投递给你指定的每个用户或团队。

Laravel 可以通过邮件、短信、Slack 以及[自定义扩展包渠道](#package-channels)（例如 Discord）投递通知。邮件使用[邮件](/rust/docs/mail)功能，短信使用[短信](/rust/docs/sms)功能，并沿用这两份指南中的配置和队列，所以请先配置好你计划使用的每个渠道。

通知应当简短，只用于传达信息。如果要发送一封带独立布局和附件的邮件，比如订单收据，请直接发送 [mailable](/rust/docs/mail)。

<a name="writing-notifications"></a>
## 编写通知

每条通知都是一个结构体，存放它的消息所需的数据，并配有一个用 `#[notification]` 标注的 `impl` 块。为通知支持的每个渠道定义 `mail`、`sms` 或 `slack` 方法，通常放在 `src/notifications.rs` 这样的模块中。

例如，假设你的应用有一个 `Invoice` [模型](/rust/docs/models)和一个 `InvoicePaidEmail` [mailable](#mail-messages)。下面这条通知会在用户的发票付清时提醒他们：

```rust
use laravel::mail::Mailable;
use laravel::notification;

use crate::mail::InvoicePaidEmail;

pub struct InvoicePaid {
    pub invoice: Invoice,
}

#[notification]
impl InvoicePaid {
    fn mail(&self, user: &User) -> impl Mailable {
        InvoicePaidEmail { name: user.name.clone(), invoice_id: self.invoice.id }
    }

    fn sms(&self, _user: &User) -> String {
        format!("Invoice #{} is paid. Thanks!", self.invoice.id)
    }
}
```

每个方法的第二个参数是接收消息的可通知对象，这里是 `&User`。同一个 `impl` 中的所有方法都接收同一种可通知对象类型。如果还想把通知发送给团队，请再写一个 `#[notification]` impl，让它的方法接收 `&Team`，就像 [Slack 示例](#slack-messages)那样。

渠道方法是同步的，所以请在发送通知之前加载所需的关联模型或数据。由于 Laravel 会在分发通知的处理器或任务中调用这些方法，路由 URL、配置和[上下文值](/rust/docs/context)都可以直接使用。如果某个渠道方法可能失败（例如生成路由 URL 时），请改为返回 `laravel::Result`；任何错误都会在投递任何消息之前中止这次发送。

通知拥有自己的数据，就像 [mailable](/rust/docs/mail#writing-mailables) 一样，因此[伪造器](#testing)可以把它保留下来供你的测试使用。如果发送之后仍需要某个值，请把它克隆进通知，例如 `InvoicePaid { invoice: invoice.clone() }`。

<a name="mail-messages"></a>
### 邮件消息

`mail` 返回某个可通知对象收到的那封邮件。它可以是一个派生的 mailable、一个[自行构建消息的](/rust/docs/mail#building-the-message-yourself) mailable，或者一个 `Message`。`InvoicePaidEmail` 是一个派生的 mailable，它会用 `name` 和 `invoice_id` 渲染 `resources/views/mail/invoice-paid-email.html`：

```rust
use laravel::mail::Mailable;

#[derive(Mailable)]
#[mail(subject = "Invoice #{invoice_id} is paid")]
pub struct InvoicePaidEmail {
    pub name: String,
    pub invoice_id: i64,
}
```

Laravel 会自动把可通知对象的邮箱地址作为收件人附加上去，因此 mailable 不需要指定 `to`。要详细了解视图、主题和附件，请查看[邮件](/rust/docs/mail#writing-mailables)指南。

<a name="sms-messages"></a>
### 短信消息

`sms` 以 `String` 或 `&str` 返回文本，从你的 `SMS_FROM` 号码发出。要从其他号码发送，请改为返回 `sms::Message`：

```rust
use laravel::sms;

fn sms(&self, _user: &User) -> sms::Message {
    sms::Message::new(format!("Invoice #{} is paid.", self.invoice.id)).from("+15555550199")
}
```

<a name="slack-messages"></a>
### Slack 消息

`slack` 返回一个 [`slack::Message`](/rust/docs/slack#writing-messages)，其中可以包含 section 和按钮等块。Slack 消息通常发送到团队的频道，而不是发给单个用户。例如，假设你的应用有一个带 `slack_channel_id` 列的 `Team` 模型：

```rust
use laravel::notification;
use laravel::prelude::*;
use laravel::slack::{Button, Message, Section};

#[notification]
impl InvoicePaid {
    fn slack(&self, _team: &Team) -> laravel::Result<Message> {
        let url = route!(invoices::show, &self.invoice)?;
        let amount = format!("${:.2}", self.invoice.total as f64 / 100.0);

        Ok(Message::new(format!("Invoice #{} is paid", self.invoice.id))
            .section(Section::new("Invoice paid.").field("Amount", amount))
            .actions([Button::link("View invoice", url)]))
    }
}
```

消息会发送到团队的 [Slack 路由](#notifiables)。要设置 Slack 应用并处理按钮点击，请查看 [Slack 指南](/rust/docs/slack)。

<a name="notifiables"></a>
## 可通知对象

可通知对象是接收通知的类型，比如 `User` 或 `Team`。对于它支持的每个渠道，实现 `ReceivesMail`、`ReceivesSms` 或 `ReceivesSlack`，以提供邮箱地址、电话号码或 [Slack 路由](/rust/docs/slack#routing-notifications)。假设你的 users 表有一个可为空的 `phone` 列：

```rust
use laravel::mail::Address;
use laravel::notification::{ReceivesMail, ReceivesSlack, ReceivesSms};
use laravel::slack::Route;
use laravel::sms::PhoneNumber;

impl ReceivesMail for User {
    fn mail_address(&self) -> Option<Address> {
        Some(Address::new(&self.email).with_name(&self.name))
    }
}

impl ReceivesSms for User {
    fn sms_number(&self) -> Option<PhoneNumber> {
        self.phone.as_deref().map(PhoneNumber::new)
    }
}

impl ReceivesSlack for Team {
    fn slack_route(&self) -> Option<Route> {
        self.slack_channel_id.as_deref().map(Route::channel)
    }
}
```

当这些方法之一返回 `None` 时，这次发送会跳过该可通知对象在该渠道上的投递，且不会报错。注册时没有填写电话号码的用户仍然会收到邮件。

可通知对象需要为它的通知所构建的每个渠道都提供实现。把 `InvoicePaid` 发送给一个没有实现 `ReceivesSms` 的类型，代码无法通过编译。

<a name="sending-notifications"></a>
## 发送通知

要发送通知，先用 `notification::to` 指定接收者，然后调用 `queue` 或 `send`。大多数处理器都应该[把通知加入队列](#queueing-notifications)，这样 HTTP 响应就不必等待外部服务商。下面这个处理器为一张发票收款并通知客户：

```rust
use laravel::notification;
use laravel::prelude::*;

use crate::models::Invoice;
use crate::notifications::InvoicePaid;

pub async fn pay(Params(id): Params<i64>) -> laravel::Result<Redirect> {
    let invoice = Invoice::query()
        .with(Invoice::user)
        .find_or_fail(id)
        .await?;

    // 为发票收款……

    notification::to(&invoice.user)
        .queue(InvoicePaid { invoice: invoice.clone() })
        .await?;

    Ok(Redirect::back())
}
```

`send` 会立即投递消息，并等待每个服务商接受它们。`to` 接受单个可通知对象的引用、可通知对象的切片或 `Vec`、引用的 `Vec`、一个 [`Authenticated<User>`](/rust/docs/authentication#retrieving-the-logged-in-user)，或者一个已加载的[关联](/rust/docs/model-relationships#eager-loading)，例如 `&invoice.user` 或 `&team.members`。要一次通知多个团队：

```rust
let teams = Team::all().await?;

notification::to(&teams).send(WeeklySummary { report }).await?;
```

当同一条通知为多个可通知对象类型实现了 `#[notification]` 时，Rust 无法从 `&Vec<T>`、`&Authenticated<T>` 或已加载关联的包装类型推断目标类型。这种情况下，请改为传入切片，或解引用该包装类型：

```rust
let teams = Team::all().await?;

notification::to(teams.as_slice()).send(InvoicePaid { invoice }).await?;
```

<a name="queueing-notifications"></a>
### 将通知加入队列

`queue` 通过[队列工作进程](/rust/docs/queues#running-the-worker)发送消息，当某个消息的服务商失败时会重试该消息，所以在把通知加入队列之前要先启动一个工作进程。在 await `queue` 之前，你还可以延迟消息，并选择任务要进入的队列：

```rust
use laravel::time::ToSpan;

notification::to(&user)
    .queue(InvoicePaid { invoice })
    .delay(5.minutes())
    .on_queue("notifications")
    .await?;
```

`queue` 会为每个可通知对象和每个渠道各分发一个任务，就像[队列邮件](/rust/docs/mail#queueing-mail)和[队列短信](/rust/docs/sms#queueing-messages)那样。三个用户、两个渠道会产生六个任务，而一条短信发送失败只会重试那条短信，绝不会重试邮件。

如果没有指定 `on_connection` 和 `on_queue`，邮件任务使用 `MAIL_QUEUE_CONNECTION` 和 `MAIL_QUEUE`，短信任务使用 `SMS_QUEUE_CONNECTION` 和 `SMS_QUEUE`，Slack 和扩展包渠道的任务使用默认连接和队列。

如果你在[数据库事务](/rust/docs/database#transactions)中把通知加入队列，Laravel 会等到事务提交后才分发任务。如果事务回滚，已排队的通知会被丢弃，这样用户永远不会收到关于未保存更改的通知。

<a name="choosing-channels"></a>
## 为每个可通知对象选择渠道

默认情况下，通知会在其 `#[notification]` 块中定义的每个渠道上投递。不过，你可能想允许单个用户自行选择开启或关闭某些渠道，或者根据通知的数据决定使用哪些渠道。要按接收者控制投递，请在通知中添加 `channels` 方法。例如，假设你的 users 表有一个在设置页面配置的 `sms_alerts` 列：

```rust
use laravel::notification;
use laravel::notification::{Mail, Selected, Sms};

#[notification]
impl InvoicePaid {
    // `mail` 和 `sms` 与之前相同……

    fn channels(&self, user: &User, channels: &mut Selected<Self, User>) {
        channels.add(Mail);

        if user.sms_alerts && self.invoice.total >= 10_000 {
            channels.add(Sms);
        }
    }
}
```

`channels` 会为每个可通知对象运行一次，且在 Laravel 构建任何消息之前执行。它不能等待，也不能失败，因此不能查询数据库。请在发送之前把所需内容加载到可通知对象或通知上。

<a name="package-channels"></a>
## 扩展包渠道

你的用户可能想在 Laravel 尚未提供渠道的地方收到通知，比如 Discord。扩展包可以添加这样的渠道，你的通知就能在邮件和短信旁边构建它的消息。

<a name="sending-through-a-package-channel"></a>
### 通过扩展包渠道发送

要通过扩展包渠道发送，请在 `#[notification]` impl 中为方法标注 `#[via(..)]` 和渠道类型。例如，假设一个 `discord_notifications` 扩展包提供了 `Discord` 渠道，把 `DiscordMessage` 发送到 webhook URL：

```rust
use discord_notifications::{Discord, DiscordMessage};
use laravel::notification;
use laravel::notification::Receives;

#[notification]
impl InvoicePaid {
    // `mail` 和 `sms` 与之前相同……

    #[via(Discord)]
    fn discord(&self, _user: &User) -> DiscordMessage {
        DiscordMessage::new(format!("Invoice #{} is paid.", self.invoice.id))
    }
}
```

可通知对象要实现 `Receives<Discord>`，它的 `route` 方法返回扩展包定义的投递目标值。假设你的 users 表有一个可为空的 `discord_webhook_url` 列：

```rust
impl Receives<Discord> for User {
    fn route(&self) -> Option<String> {
        self.discord_webhook_url.clone()
    }
}
```

和内置渠道一样，只要 `Receives<Discord>::route` 返回 `Some`，扩展包渠道默认就会包含在内。如果你的通知定义了 [`channels`](#choosing-channels) 方法按接收者选择渠道，请把渠道类型传给 `channels.add` 来包含这个扩展包渠道：

```rust
use discord_notifications::Discord;
use laravel::notification;
use laravel::notification::{Mail, Selected};

#[notification]
impl InvoicePaid {
    // `mail`、`sms` 和 `discord` 与之前相同……

    fn channels(&self, user: &User, channels: &mut Selected<Self, User>) {
        channels.add(Mail);

        if user.discord_alerts {
            channels.add(Discord);
        }
    }
}
```

把渠道类型传给 `channels.add` 会做类型检查：只有当通知定义了 `#[via(Discord)]` 方法，且可通知对象实现了 `Receives<Discord>` 时，代码才能编译通过。

<a name="writing-a-channel"></a>
### 编写渠道

一个渠道就是一个单元结构体，在其 `impl` 上标注 `#[notification::channel]`。这个 `impl` 包含一个异步的 `send` 函数，接收路由和消息，并在服务商接受消息后返回。下面就是扩展包会提供的 Discord 渠道：

```rust
use laravel::http::client;
use laravel::notification;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy)]
pub struct Discord;

#[derive(Serialize, Deserialize)]
pub struct DiscordMessage {
    pub content: String,
}

impl DiscordMessage {
    pub fn new(content: impl Into<String>) -> Self {
        Self { content: content.into() }
    }
}

#[notification::channel(name = "discord")]
impl Discord {
    async fn send(webhook_url: String, message: DiscordMessage) -> laravel::Result<()> {
        client::post(webhook_url).json(&message).ensure_successful().await?;

        Ok(())
    }

    fn check(message: &DiscordMessage) -> laravel::Result<()> {
        if message.content.chars().count() > 2000 {
            return Err(laravel::abort_with(
                500,
                "a Discord message holds at most 2,000 characters",
            ));
        }

        Ok(())
    }
}
```

`send` 的参数类型会成为该渠道的路由类型和消息类型。两者都必须实现 `Serialize` 和 `Deserialize`，因为队列任务需要存储它们。`send` 在应用的上下文中运行，因此可以读取配置、解析服务，比如持有 API 令牌的[配置节](/rust/docs/configuration#your-own-config-sections)。

可选的 `check` 函数会在通知构建每条消息时运行。服务商会拒绝的消息因此会在发送它的代码中失败，也会在你的测试中失败，而不是等到队列工作进程才失败。可用它来检查服务商文档中说明的限制，例如 Discord 的 2,000 个字符。

当你为自定义渠道排队通知时，Laravel 会在队列任务的载荷中记录渠道的 `name`，以便工作进程知道该调用哪个渠道的 `send` 函数。如果省略 `name`，Laravel 默认使用结构体完整的 Rust 模块路径（例如 `discord_notifications::channels::Discord`）。

为渠道指定显式的 `name` 可以让队列任务与你的模块布局解耦。这样，即使你之后把结构体移到其他模块或重命名它，已经在队列中的任务也能继续运行而不会失败：

```rust
#[notification::channel(name = "discord")]
impl DiscordWebhook {
    async fn send(webhook_url: String, message: DiscordMessage) -> laravel::Result<()> {
        // ...
    }
}
```

<a name="testing"></a>
## 测试

大多数测试应该检查你的代码发出了通知，而不是检查服务商是否投递成功。`notification::fake()` 会记录通知，而不是真正发送。伪造器仍会像真实发送一样构建并渲染每条消息，因此模板错误或无效的电话号码会让测试失败：

```rust
use laravel::model::create;
use laravel::notification;
use laravel::testing::prelude::*;

#[laravel::test]
async fn paying_an_invoice_notifies_the_customer(app: Application) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor",
        email: "taylor@laravel.com",
        password: "password",
    })
    .await?;

    let invoice = create!(Invoice { user_id: user.id, total: 120_000 }).await?;

    let notifications = notification::fake();

    app.post(format!("/invoices/{}/pay", invoice.id)).await.assert_redirect();

    notifications.assert_sent_to_where::<InvoicePaid>(&user, |sent| {
        sent.notification().invoice.id == invoice.id && sent.sms().is_none()
    });

    Ok(())
}
```

传给谓词的每个 `SentNotification` 都可以通过 `notification()` 访问原始通知，还可以用 `queued()` 检查它是被加入了队列还是同步发送。你也可以用 `mail()` 检查渲染后的邮件，或用 `mailable::<M>()` 检查构建它的 mailable 结构体：

```rust
notifications.assert_sent_to_where::<InvoicePaid>(&user, |sent| {
    sent.queued()
        && sent
            .mail()
            .is_some_and(|email| email.subject() == format!("Invoice #{} is paid", invoice.id))
        && sent.mailable::<InvoicePaidEmail>().is_some_and(|mail| mail.name == user.name)
});
```

如果某个渠道跳过了该可通知对象，对应的渠道访问器会返回 `None`（例如上面的 Taylor 没有电话号码，所以 `sent.sms()` 是 `None`）。如果发送了短信，可用 `sms()` 检查消息：

```rust
notifications.assert_sent_to_where::<InvoicePaid>(&user, |sent| {
    sent.sms().is_some_and(|sms| sms.text().contains("Thanks!"))
});
```

对于 Slack 和自定义扩展包渠道，把渠道类型传给 `message::<C>()` 来检查构建出的消息：

```rust
use discord_notifications::Discord;
use laravel::notification::Slack;

notifications.assert_sent_to_where::<InvoicePaid>(&team, |sent| {
    sent.message::<Slack>()
        .is_some_and(|message| message.text().contains(&format!("Invoice #{}", invoice.id)))
});

notifications.assert_sent_to_where::<InvoicePaid>(&user, |sent| {
    sent.message::<Discord>()
        .is_some_and(|message| message.content.contains(&format!("Invoice #{}", invoice.id)))
});
```

伪造器提供以下断言：

| 方法 | 断言或返回 |
| --- | --- |
| `assert_sent::<T>()` | 至少发送或排队过一次类型为 `T` 的通知 |
| `assert_sent_to::<T>(&notifiable)` | 向该可通知对象发送或排队过类型为 `T` 的通知 |
| `assert_sent_to_where::<T>(&notifiable, predicate)` | 向该可通知对象发送的类型为 `T` 的通知匹配该谓词 |
| `assert_not_sent_to::<T>(&notifiable)` | 从未向该可通知对象发送或排队类型为 `T` 的通知 |
| `assert_sent_where::<T>(predicate)` | 某个可通知对象的类型为 `T` 的通知匹配该谓词 |
| `assert_sent_times::<T>(count)` | 类型为 `T` 的通知恰好到达 `count` 个可通知对象 |
| `assert_not_sent::<T>()` | 从未发送或排队类型为 `T` 的通知 |
| `assert_nothing_sent()` | 没有发送或排队任何通知 |
| `sent::<T>()` | 按顺序返回每个类型为 `T` 的 `SentNotification` 及其通知 |

伪造器会同时记录已发送和已排队的通知；用 `SentNotification::queued()` 区分两者。

当通知伪造器处于活动状态时，通知不会到达[邮件伪造器](/rust/docs/mail#testing)或[短信伪造器](/rust/docs/sms#testing)。如果不用它，那些伪造器会把通知消息和普通邮件、短信一起记录下来。
