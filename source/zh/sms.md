# 短信

- [简介](#introduction)
- [配置](#configuration)
    - [Telnyx](#telnyx)
    - [添加发送器](#adding-senders)
- [发送消息](#sending-messages)
    - [电话号码](#phone-numbers)
    - [将消息加入队列](#queueing-messages)
- [测试](#testing)

<a name="introduction"></a>
## 简介

短信能触达那些没有在看邮箱的用户，因此很适合用于登录验证码和紧急告警。`laravel::sms` 模块在生产环境通过 [Telnyx](https://telnyx.com) 发送短信，在开发环境则把短信写入日志。

当你需要同时通过多个渠道触达用户时，比如就同一张已付发票同时发一封邮件和一条短信，请改为发送[通知](/rust/docs/notifications#sms-messages)。通知会使用本页的配置发送短信。

<a name="configuration"></a>
## 配置

Laravel 从以下环境变量读取短信配置：

| 变量 | 作用 | 默认值 |
| --- | --- | --- |
| `SMS_SENDER` | 默认发送器 | `log` |
| `SMS_FROM` | 消息发出的号码、短代码或发送者 ID | 无 |
| `SMS_QUEUE_CONNECTION`, `SMS_QUEUE` | [队列消息](#queueing-messages)的去处 | 默认队列连接和队列 |

默认情况下，Laravel 使用 `log` 发送器，因此新应用在你配置 Telnyx 之前绝不会发送真实短信。它会以 `info` 级别记录每个收件人，以 `debug` 级别记录消息正文。要在本地查看消息正文，比如开发期间的登录验证码，请调高短信的日志级别：

```ini
LOG_LEVEL=info,laravel::sms=debug
```

<a name="telnyx"></a>
### Telnyx

在 Telnyx 门户中创建一个 API 密钥，然后选择 `telnyx` 发送器：

```ini
SMS_SENDER=telnyx
SMS_FROM=+15555550100
TELNYX_KEY=KEY0123
```

Telnyx 需要知道消息从哪个号码发出，所以请设置 `SMS_FROM`、`TELNYX_MESSAGING_PROFILE_ID`，或两者都设置。如果只设置消息配置文件，Telnyx 会从该配置文件的号码池中挑一个号码。

`send` 在 Telnyx 接受消息后就返回，但运营商仍可能拒绝投递。例如，美国运营商会拦截来自未注册 10DLC 的号码的消息。这类失败会体现在 Telnyx 门户中该消息的状态里，而不是 `send` 返回的错误中。

<a name="adding-senders"></a>
### 添加发送器

如果你的应用需要第二个 Telnyx 账户或消息配置文件，比如把值班告警和客户消息分开，请在 `src/app.rs` 中注册一个具名发送器：

```rust
use laravel::config::sms::Telnyx;

Application::configure()
    .with_config(|config, env| {
        let key: String = env.get("TELNYX_ALERTS_KEY").unwrap_or_default();

        config.sms.add_sender(
            "alerts",
            Telnyx::new(key)
                .messaging_profile_id("40017f8e-49bd-4f6a-a7a2-9c1b5d7a2f61")
                .from("+15555550150"),
        );
    })
```

发送器的 `from` 号码会替换它发出的消息所用的 `SMS_FROM`，未设置时则回退到 `SMS_FROM`。在[消息本身](#sending-messages)上设置号码会覆盖这两者。

要通过 `alerts` 发送器发送，请用 `sender` 指定它的名字。它适用于 `send` 和 `queue`：

```rust
use laravel::sms;

sms::to("+15555550123").sender("alerts").send("The deploy finished.").await?;
```

<a name="sending-messages"></a>
## 发送消息

要发送短信，把收件人的号码传给 `sms::to`，把正文传给 `send`。例如，假设你的应用有一个 `Order` [模型](/rust/docs/models)，`users` 表上有一个可为空的 `phone` 列：

```rust
use laravel::prelude::*;
use laravel::sms;

pub async fn ship(Params(id): Params<i64>) -> laravel::Result<Redirect> {
    let order = Order::find_or_fail(id).await?;
    let customer = User::find_or_fail(order.user_id).await?;

    // 发货……

    if let Some(phone) = &customer.phone {
        sms::to(phone).send(format!("Order #{} has shipped.", order.id)).await?;
    }

    Ok(Redirect::back())
}
```

`send` 会等待服务商接受消息。要从 `SMS_FROM` 以外的号码发送，请传入一个 `sms::Message`：

```rust
use laravel::sms::{self, Message};

sms::to("+15555550123")
    .send(Message::new("Your order shipped.").from("+15555550199"))
    .await?;
```

Laravel 会在调用 Telnyx 之前验证收件人和正文，因此无效的号码或空消息会立即在 `send` 调用处失败。消息不会被自动截断：Telnyx 会把长消息拆成多个分段并按段计费（GSM 文本最多 160 个字符；包含 emoji 或非 GSM 字符时最多 70 个字符），所以请让告警和验证码保持简洁。

<a name="phone-numbers"></a>
### 电话号码

收件人电话号码必须采用 E.164 格式，以 `+` 和国家代码开头，例如 `+15555550123`。`sms::to` 接受 `&str`、`String` 或 `PhoneNumber`，并会去掉空格、短横线、点和括号等格式字符（因此 `+1 (555) 555-0123` 是合法的）。

不带国家代码的号码（如 `555-0123`）无法通过验证，因为各国国内号码存在歧义，所以在收集用户电话号码时就应保存为 E.164 格式。

<a name="queueing-messages"></a>
### 将消息加入队列

在请求期间同步发送短信会增加外部网络延迟，并把请求的成功与否绑定到 Telnyx 的可用性上。请改为调用 `queue`，通过[队列工作进程](/rust/docs/queues#running-the-worker)投递消息，并在失败时自动重试。在 await 之前，你可以延迟投递或指定队列：

```rust
use laravel::sms;
use laravel::time::ToSpan;

sms::to("+15555550123")
    .queue("Your order shipped.")
    .delay(5.minutes())
    .on_queue("sms")
    .await?;
```

任务会持有用应用密钥加密后的消息，因此你可以把登录验证码加入队列。和所有任务一样，它会等待当前[数据库事务](/rust/docs/queues#database-transactions)提交，事务回滚则会丢弃它。重试不会给客户发两次短信，因为每次尝试都会向 Telnyx 发送相同的幂等键。

<a name="testing"></a>
## 测试

你肯定不希望测试套件给真实手机发短信。`sms::fake()` 会记录消息而不是发送，并像真实发送一样检查每条消息，因此无效号码仍然会让测试失败：

```rust
use laravel::model::create;
use laravel::sms;
use laravel::testing::prelude::*;

#[laravel::test]
async fn customers_hear_when_their_order_ships(app: Application) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor",
        email: "taylor@laravel.com",
        password: "password",
        phone: "+15555550123",
    })
    .await?;
    let order = create!(Order { user_id: user.id, total: 2500 }).await?;
    let sms = sms::fake();

    app.post(format!("/orders/{}/ship", order.id)).await.assert_redirect();

    sms.assert_sent_where(|message| {
        message.to() == "+15555550123" && message.text().contains("has shipped")
    });

    Ok(())
}
```

伪造器把 `send` 计为已发送，把 `queue` 计为已排队，并分别提供断言：

| 方法 | 断言或返回 |
| --- | --- |
| `assert_sent_where(predicate)`, `assert_queued_where(predicate)` | 已发送或已排队的消息匹配该谓词 |
| `assert_sent_times(count)`, `assert_queued_times(count)` | 恰好发送或排队了 `count` 条消息 |
| `assert_nothing_sent()` | 没有发送或排队任何消息 |
| `sent()`, `queued()` | 按顺序返回每条已发送或已排队的消息 |

谓词接收消息，可访问 `to()`、`from()` 和 `text()`。已排队的消息还有 `connection()`、`queue()` 和 `delay()`，因此你可以检查它的任务会去哪里：

```rust
sms.assert_queued_where(|message| message.queue() == "sms" && message.delay() == 5.minutes());
```
