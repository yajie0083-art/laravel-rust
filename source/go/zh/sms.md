# 短信

- [简介](#introduction)
- [配置](#configuration)
    - [Telnyx](#telnyx)
    - [添加发送者](#adding-senders)
- [发送消息](#sending-messages)
    - [电话号码](#phone-numbers)
    - [排队消息](#queueing-messages)
- [测试](#testing)

<a name="introduction"></a>
## 简介

短信能触达那些没有在看邮箱的用户，因此非常适合登录验证码和紧急提醒。`sms` 包在生产环境中通过 [Telnyx](https://telnyx.com) 发送短信，在开发环境中则把它们写入你的日志。

当你需要跨多个渠道触达用户时，例如针对同一张已支付发票发一封邮件和一条短信，请改为发送[通知](/go/docs/notifications#sms-messages)。通知会用本页的配置发送它们的短信。

<a name="configuration"></a>
## 配置

Laravel 从以下环境变量读取其短信配置：

| 变量 | 设置内容 | 默认值 |
| --- | --- | --- |
| `SMS_SENDER` | 默认发送者 | `log` |
| `SMS_FROM` | 消息来自的号码、短代码或发送者 ID | 无 |
| `SMS_QUEUE_CONNECTION`、`SMS_QUEUE` | [排队消息](#queueing-messages)的去向 | 默认队列连接和队列 |

默认情况下，Laravel 使用 `log` 发送者，因此新应用在你配置 Telnyx 之前绝不会发送真实短信。它以 `info` 级别记录每个收件人，以 `debug` 级别记录消息文本。要在本地查看消息文本而不在所有地方开启调试日志，请提高 `sms` 包的日志级别：

```ini
LOG_LEVEL=info,sms=debug
```

<a name="telnyx"></a>
### Telnyx

在 Telnyx 门户中创建一个 API 密钥，然后选择 `telnyx` 发送者：

```ini
SMS_SENDER=telnyx
SMS_FROM=+15555550100
TELNYX_KEY=KEY0123
```

Telnyx 需要知道消息来自哪个号码，因此请设置 `SMS_FROM`、`TELNYX_MESSAGING_PROFILE_ID` 或两者都设置。只有消息配置时，Telnyx 会从该配置的号码池中选择一个号码。

`Send` 在 Telnyx 接受消息后就会返回，但运营商仍可能拒绝投递它。例如，美国运营商会屏蔽来自未注册 10DLC 的号码的消息。你会在 Telnyx 门户中该消息的状态里发现这些失败，而不是在 `Send` 返回的错误中。

<a name="adding-senders"></a>
### 添加发送者

如果你的应用需要第二个 Telnyx 账号或消息配置，例如把值班告警与客户消息分开，请在 `bootstrap/app.go` 中选项的 [`Configure` 函数](/go/docs/configuration#changing-laravels-configuration)里添加一个命名发送者：

```go
func configure(cfg *config.Config, env *config.Env) {
	cfg.SMS.Senders = map[string]config.Telnyx{
		"alerts": {
			Key:                env.String("TELNYX_ALERTS_KEY", ""),
			MessagingProfileID: "40017f8e-49bd-4f6a-a7a2-9c1b5d7a2f61",
			From:               "+15555550150",
		},
	}
}
```

发送者的 `From` 号码会替换其消息的 `SMS_FROM`，为空时则回退到 `SMS_FROM`。在[消息本身](#sending-messages)上设置号码会同时覆盖两者。

要通过 `alerts` 发送者发送，请用 `sms.Use` 指定它。它可与 `Send` 和 `Queue` 一起使用：

```go
err := sms.Use("alerts").To("+15555550123").Send(ctx, "The deploy finished.")
```

<a name="sending-messages"></a>
## 发送消息

要发送短信，请把收件人的号码传给 `sms.To`，然后把请求和文本传给 `Send`。例如，假设你的应用有一个 `Order` [模型](/go/docs/models)，并且 `users` 上有一个可为空的 `phone` 列。下面这个处理器在订单发货时给客户发短信：

```go
package orders

import (
	"fmt"

	"go.laravel.com/model"
	"go.laravel.com/sms"
	"go.laravel.com/web"

	"app/models"
)

func Ship(r *web.Request) *web.Response {
	order, err := model.FromRoute[models.Order](r, "order")
	if err != nil {
		return web.Fail(err)
	}

	customer, err := model.Find[models.User](r, order.UserID)
	if err != nil {
		return web.Fail(err)
	}

	// Ship the order...

	if customer.Phone != "" {
		text := fmt.Sprintf("Order #%d has shipped.", order.ID)
		if err := sms.To(customer.Phone).Send(r, text); err != nil {
			return web.Fail(err)
		}
	}

	return web.Back()
}
```

`Send` 会等待服务商接受消息。[命令](/go/docs/console)、任务或监听器会传入它收到的 `ctx` 来代替 `r`。要从 `SMS_FROM` 之外的号码发送，请在 `Send` 之前调用 `From`：

```go
err := sms.To("+15555550123").From("+15555550199").Send(r, "Your order shipped.")
```

Laravel 在调用 Telnyx 之前会验证收件人和文本，因此无效号码或空消息会立即从 `Send` 返回错误。消息不会自动截断：Telnyx 会把长消息拆成多个分段，并按分段计费（GSM 文本最多 160 个字符，包含 emoji 或非 GSM 字符时为 70 个字符），因此请让告警和验证码保持简洁。

<a name="phone-numbers"></a>
### 电话号码

收件人电话号码必须采用 E.164 格式，带前导 `+` 和国家代码，例如 `+15555550123`。`sms.To` 会去除空格、短横线、点和括号等格式字符，因此 `+1 (555) 555-0123` 是有效的。

没有国家代码的号码，例如 `555-0123`，会验证失败，因为各国国内的号码在不同国家之间会有歧义，因此请在收集用户电话号码时以 E.164 格式存储。`sms.Normalize` 返回该格式的号码或错误，因此保存用户设置的处理器可以检查号码并告诉用户需要修正什么：

```go
phone, err := sms.Normalize(form.Phone)
if err != nil {
	return web.Invalid(
		"phone",
		"Enter your phone number with its country code, such as +1 555 555 0123.",
	)
}
```

<a name="queueing-messages"></a>
### 排队消息

在请求中同步发送短信会增加外部网络延迟，并把请求的成功与 Telnyx 的可用性绑定在一起。请改为调用 `Queue`，通过[队列工作进程](/go/docs/queues#running-the-worker)投递消息，并在失败时自动重试。在调用 `Queue` 之前，你可以用 `Delay` 延迟投递，或用 `OnQueue` 选择特定队列，用 `OnConnection` 选择连接：

```go
err := sms.To("+15555550123").
	Delay(5*time.Minute).
	OnQueue("sms").
	Queue(r, "Your order shipped.")
```

任务会用你的应用密钥加密消息，因此你可以排队登录验证码。与每个任务一样，它会等待当前[数据库事务](/go/docs/queues#jobs-and-database-transactions)提交，回滚则会丢弃它。重试不会给客户发两次短信，因为每次尝试都会给 Telnyx 发送相同的幂等键。

<a name="testing"></a>
## 测试

你不会希望测试套件给真实手机发短信。`smstest.New` 会在测试的应用中安装一个伪造，它记录消息而不是发送，并像真实发送那样检查每条消息，因此无效号码仍会让测试失败：

```go
package feature_test

import (
	"fmt"
	"strings"
	"testing"

	"go.laravel.com/model"
	"go.laravel.com/sms"
	"go.laravel.com/smstest"

	"app/models"
	"app/tests"
)

func TestCustomersHearWhenTheirOrderShips(t *testing.T) {
	client := tests.New(t)
	texts := smstest.New(client)

	user := models.User{Name: "Taylor", Email: "taylor@laravel.com", Phone: "+15555550123"}
	if err := model.Create(client.Context(), &user); err != nil {
		t.Fatal(err)
	}

	order := models.Order{UserID: user.ID, Total: 2500}
	if err := model.Create(client.Context(), &order); err != nil {
		t.Fatal(err)
	}

	page := fmt.Sprintf("/orders/%d", order.ID)
	client.From(page).Post(page+"/ship", nil).AssertRedirectBack()

	texts.AssertSent(func(message sms.Message) bool {
		return message.To == "+15555550123" && strings.Contains(message.Text, "has shipped")
	})
}
```

伪造把 `Send` 计为已发送，把 `Queue` 计为已排队，并为每种情况提供断言：

| 方法 | 断言或返回 |
| --- | --- |
| `AssertSent(match)`、`AssertQueued(match)` | 一条已发送或已排队的消息与 `match` 匹配 |
| `AssertSentTimes(count)`、`AssertQueuedTimes(count)` | 恰好发送或排队了 `count` 条消息 |
| `AssertNothingSent()` | 没有消息被发送或排队 |
| `Sent()`、`Queued()` | 按顺序返回每条已发送或已排队的消息 |

`AssertSent` 传给 `match` 一个 `sms.Message`，带有 `To`、`From` 和 `Text` 字段。`AssertQueued` 传入一个 `sms.QueuedMessage`，它还有 `Sender`、`Connection`、`Queue` 和 `Delay` 字段，因此你可以检查其任务的去向：

```go
texts.AssertQueued(func(message sms.QueuedMessage) bool {
	return message.Queue == "sms" && message.Delay == 5*time.Minute
})
```
