# 通知

- [简介](#introduction)
- [编写通知](#writing-notifications)
    - [邮件消息](#mail-messages)
    - [短信消息](#sms-messages)
    - [Slack 消息](#slack-messages)
- [可通知对象](#notifiables)
- [发送通知](#sending-notifications)
    - [排队通知](#queueing-notifications)
    - [按需通知](#on-demand-notifications)
- [为每个可通知对象选择渠道](#choosing-channels)
- [扩展包渠道](#package-channels)
    - [通过扩展包渠道发送](#sending-through-a-package-channel)
    - [编写渠道](#writing-a-channel)
- [测试](#testing)

<a name="introduction"></a>
## 简介

当客户支付发票时，你可能想给他们发邮件、发一条短信，并把这次付款发布到他们团队的 Slack 频道。通知把这个事件描述一次，并为每个渠道构建一条消息，然后 Laravel 把这些消息投递给你指定的每个用户或团队。

Laravel 通过邮件、短信、Slack 以及[扩展包渠道](#package-channels)（例如 Discord）投递通知。邮件使用[邮件](/go/docs/mail)，短信使用[短信](/go/docs/sms)。两个渠道都使用那些指南中的配置和队列，因此请先配置你计划使用的每个渠道。

请让通知保持简短，以传递信息为目的。要发送一封带有自己布局和附件的邮件，例如订单收据，请直接发送 [mailable](/go/docs/mail)。

<a name="writing-notifications"></a>
## 编写通知

通知是一个类型，保存其消息需要的数据。它的 `Messages` 方法返回一个 `notification.Messages`，其中 `Mail` 字段保存邮件，`Channels` 字段保存其他每个渠道的消息，例如一条短信。你可以把通知放在一个包里，例如 `app/notifications`，每个通知一个文件。

例如，假设你的应用有一个 `Invoice` [模型](/go/docs/models)和一个 `InvoicePaidEmail` [mailable](#mail-messages)。下面这个通知在用户的发票被支付时提醒他们：

```go
// notifications/invoice_paid.go
package notifications

import (
	"fmt"

	"go.laravel.com/notification"
	"go.laravel.com/sms"

	"app/mails"
	"app/models"
)

type InvoicePaid struct {
	Invoice models.Invoice
}

func (n InvoicePaid) Messages(user *models.User) (notification.Messages, error) {
	return notification.Messages{
		Mail: mails.InvoicePaidEmail{Name: user.Name, InvoiceID: n.Invoice.ID},
		Channels: []any{
			sms.Text{Body: fmt.Sprintf("Invoice #%d is paid. Thanks!", n.Invoice.ID)},
		},
	}, nil
}
```

该方法的参数是接收消息的可通知对象，这里是 `*models.User`，其类型决定通知可以发给谁。要把同样的消息也发给团队，请编写第二个通知类型，让它的 `Messages` 方法接收 `*models.Team`，正如 [Slack 示例](#slack-messages)那样。

Laravel 在发送通知的处理器或任务中，为每个可通知对象调用一次 `Messages`，然后再发送任何内容。`Messages` 不接收 `ctx`，因此它不能查询数据库或构造路由 URL。请在发送通知之前加载所需的相关模型并构造好 URL，并为每个值给通知一个字段。如果 `Messages` 返回错误，发送会在任何消息发出之前停止。

<a name="mail-messages"></a>
### 邮件消息

`Mail` 保存一个可通知对象收到的邮件。它可以是自己的 [mailable](/go/docs/mail#writing-mailables)，也可以是一个 `mail.Message`，后者同样是 mailable。`InvoicePaidEmail` 是一个 mailable，它用 `Name` 和 `InvoiceID` 渲染 `resources/views/mails/invoice-paid.html`：

```go
// mails/invoice_paid.go
package mails

import (
	"fmt"

	"go.laravel.com/mail"
)

type InvoicePaidEmail struct {
	Name      string
	InvoiceID int64
}

func (m InvoicePaidEmail) Build() mail.Message {
	return mail.Message{
		Subject: fmt.Sprintf("Invoice #%d is paid", m.InvoiceID),
		View:    "mails.invoice-paid",
		Data:    m,
	}
}
```

Laravel 会自动把邮件发送到可通知对象的[邮件地址](#notifiables)，因此 mailable 不指定收件人。要了解更多关于视图、主题和附件的内容，请查看[邮件指南](/go/docs/mail#writing-mailables)。

<a name="sms-messages"></a>
### 短信消息

短信是通知 `Channels` 中的一个 `sms.Text`。Laravel 会从你的 `SMS_FROM` 号码发送它的 `Body`。要从其他号码发送，请设置该短信的 `From`：

```go
sms.Text{Body: fmt.Sprintf("Invoice #%d is paid.", n.Invoice.ID), From: "+15555550199"}
```

<a name="slack-messages"></a>
### Slack 消息

Slack 消息是通知 `Channels` 中的一个 [`slack.Message`](/go/docs/slack#writing-messages)，带有 section、button 等 block。Slack 消息通常发往团队的频道而不是某个用户，因此它们位于 `Messages` 方法接收团队的通知中。例如，假设你的应用有一个带 `slack_channel_id` 列的 `Team` 模型。由于 `Messages` 不能构造路由 URL，处理器用 `urls.Route(r, "invoices.show", "invoice", invoice.ID)` 构造发票的 URL 并把它传入：

```go
// notifications/team_invoice_paid.go
package notifications

import (
	"go.laravel.com/notification"
	"go.laravel.com/slack"

	"app/models"
)

type TeamInvoicePaid struct {
	Invoice models.Invoice
	URL     string
}

func (n TeamInvoicePaid) Messages(team *models.Team) (notification.Messages, error) {
	amount := slack.Markdownf("$%.2f", float64(n.Invoice.Total)/100)

	return notification.Messages{
		Channels: []any{slack.Message{
			Text: slack.Markdownf("Invoice #%d is paid", n.Invoice.ID),
			Blocks: []slack.Block{
				slack.Section{
					Text:   "Invoice paid.",
					Fields: []slack.Field{{Label: "Amount", Value: amount}},
				},
				slack.Actions{Elements: []slack.Element{
					slack.Button{Label: "View invoice", URL: n.URL},
				}},
			},
		}},
	}, nil
}
```

消息会发往团队的 [Slack 路由](#notifiables)。要设置 Slack 应用并处理按钮点击，请查看 [Slack 指南](/go/docs/slack)。

<a name="notifiables"></a>
## 可通知对象

可通知对象是接收通知的类型，例如 `*models.User` 或 `*models.Team`。对于它支持的每个渠道，可通知对象都有一个 `MailAddress`、`SMSNumber` 或 `SlackRoute` 方法，返回其邮箱地址、电话号码或 [Slack 路由](/go/docs/slack#routing-notifications)。假设你的 users 表还有一个 `phone` 列，保存 [E.164 格式](/go/docs/sms#phone-numbers)的号码或为空，而你的 teams 表有一个 `slack_channel_id` 列：

```go
// models/user.go
func (u User) MailAddress() mail.Address {
	return mail.Address{Name: u.Name, Email: u.Email}
}

func (u User) SMSNumber() string {
	return u.Phone
}

// models/team.go
func (t Team) SlackRoute() slack.Route {
	return slack.Route{Channel: t.SlackChannelID}
}
```

当这些方法之一返回其零值，例如空的电话号码时，发送会跳过该可通知对象的该渠道，而不报错。没有留下电话号码的用户仍然会收到邮件。

可通知对象需要为它的通知构建的每个渠道提供一个方法。如果 `User` 没有 `SMSNumber` 方法，发送会构建短信的 `InvoicePaid` 就会 panic，并指出需要实现的接口，这里是 `sms.Notifiable`。

<a name="sending-notifications"></a>
## 发送通知

要发送通知，请把请求、通知及其可通知对象传给 `notification.Queue` 或 `notification.Send`。大多数处理器应该[排队](#queueing-notifications)通知，这样 HTTP 响应不必等待外部服务商。下面这个处理器对发票扣款并通知客户：

```go
// handlers/invoices/pay.go
package invoices

import (
	"go.laravel.com/model"
	"go.laravel.com/notification"
	"go.laravel.com/web"

	"app/models"
	"app/notifications"
)

func Pay(r *web.Request) *web.Response {
	invoice, err := model.FromRoute[models.Invoice](r, "invoice")
	if err != nil {
		return web.Fail(err)
	}
	customer, err := model.Find[models.User](r, invoice.UserID)
	if err != nil {
		return web.Fail(err)
	}

	// Charge the invoice...

	if err := notification.Queue(r, notifications.InvoicePaid{Invoice: invoice}, &customer); err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

`Send` 立即投递消息，并等待每个服务商接受它们。[命令](/go/docs/console)、任务或监听器会传入它收到的 `ctx` 来代替 `r`。两个函数都接受任意数量的可通知对象，当你从查询中得到一个模型切片时，例如 `[]models.Team`，可以直接把它传给 `notification.QueueAll` 或 `notification.SendAll`：

```go
err := notification.SendAll(ctx, notifications.WeeklySummary{Report: report}, teams)
```

<a name="queueing-notifications"></a>
### 排队通知

`Queue` 由[队列工作进程](/go/docs/queues#running-the-worker)发送消息，它会在某个消息的服务商失败时重试该消息，因此在排队通知之前请先启动工作进程。你可以用 `notification.Delay`、`notification.OnQueue` 或 `notification.OnConnection` 开头，并在 `Queue` 之前链式调用其余方法，以延迟消息并选择其任务所在的队列：

```go
err := notification.OnQueue("notifications").
	Delay(5*time.Minute).
	Queue(r, notifications.InvoicePaid{Invoice: invoice}, &customer)
```

`Queue` 会立即构建并渲染每条消息，因此模板错误不会排队任何内容。然后它为每个可通知对象和渠道分发一个任务，就像[排队邮件](/go/docs/mail#queueing-mail)和[排队短信](/go/docs/sms#queueing-messages)那样。三个用户和两个渠道会产生六个任务，而一条失败的短信只会重试那条短信，绝不会重试邮件。

没有 `OnConnection` 和 `OnQueue` 时，邮件任务使用 `MAIL_QUEUE_CONNECTION` 和 `MAIL_QUEUE`，短信任务使用 `SMS_QUEUE_CONNECTION` 和 `SMS_QUEUE`，而 Slack 和扩展包渠道的任务使用默认连接和队列。

如果你在[数据库事务](/go/docs/database#transactions)内排队通知，并传入该事务的 `ctx`，Laravel 会等到事务提交后再分发任务。如果事务回滚，排队的通知会被丢弃，这样用户永远不会收到关于未保存更改的通知。`Send` 不会等待提交，因此请在事务内排队你发送的通知。

<a name="on-demand-notifications"></a>
### 按需通知

有时你需要通知某个不是你的模型的人，例如运维团队的邮箱。`notification.Routes` 是一个可通知对象，它把每个渠道的名称映射到该渠道上的地址。例如，一个导入数据的[命令](/go/docs/console)可以在导入完成时告知运维：

```go
ops := notification.Routes{
	"mail":  mail.Addr("ops@example.com", "Operations"),
	"slack": slack.Route{Channel: "C0123ABCDEF"},
}

err := notification.Send(ctx, notifications.ImportFinished{Rows: count}, ops)
```

`"mail"` 使用 `mail.Address`，`"sms"` 使用电话号码字符串，`"slack"` 使用 `slack.Route`。Laravel 会跳过路由未指定的每个渠道。按需发送的通知以 `notification.Routes` 作为其 `Messages` 参数：

```go
func (n ImportFinished) Messages(ops notification.Routes) (notification.Messages, error) {
	return notification.Messages{
		Mail:     mail.Message{Subject: fmt.Sprintf("Imported %d rows", n.Rows)},
		Channels: []any{slack.Message{Text: slack.Markdownf("Imported %d rows", n.Rows)}},
	}, nil
}
```

<a name="choosing-channels"></a>
## 为每个可通知对象选择渠道

默认情况下，可通知对象会在 `Messages` 为其填充的每个渠道上收到一条消息。然而，你可能想允许单个用户选择加入或退出特定渠道，或根据通知的数据决定使用哪些渠道。因为 `Messages` 接收可通知对象，它可以为该收件人省略某个渠道的消息。例如，假设你的 users 表有一个在设置页面配置的 `sms_alerts` 列：

```go
func (n InvoicePaid) Messages(user *models.User) (notification.Messages, error) {
	messages := notification.Messages{
		Mail: mails.InvoicePaidEmail{Name: user.Name, InvoiceID: n.Invoice.ID},
	}

	if user.SMSAlerts && n.Invoice.Total >= 10_000 {
		text := sms.Text{Body: fmt.Sprintf("Invoice #%d is paid.", n.Invoice.ID)}
		messages.Channels = append(messages.Channels, text)
	}

	return messages, nil
}
```

在这个示例中，每个用户都会收到邮件，只有开启了短信提醒的用户才会收到短信，而且只针对 100 美元及以上的发票。

<a name="package-channels"></a>
## 扩展包渠道

你的用户可能希望在某些 Laravel 没有渠道的地方收到通知，例如 Discord。扩展包可以添加该渠道，你的通知则可以在邮件和短信消息旁边构建它的消息。

<a name="sending-through-a-package-channel"></a>
### 通过扩展包渠道发送

要通过扩展包渠道发送，请把该渠道的消息加到通知的 `Channels` 中。Laravel 根据消息的类型找到该渠道。例如，假设一个 `github.com/example/discord` 包提供了一个渠道，它把 `discord.Message` 发送到 Webhook URL：

```go
func (n InvoicePaid) Messages(user *models.User) (notification.Messages, error) {
	return notification.Messages{
		Mail: mails.InvoicePaidEmail{Name: user.Name, InvoiceID: n.Invoice.ID},
		Channels: []any{
			discord.Message{Content: fmt.Sprintf("Invoice #%d is paid.", n.Invoice.ID)},
		},
	}, nil
}
```

可通知对象实现包的 `discord.Notifiable` 接口，其 `DiscordWebhookURL` 方法返回 Webhook URL。假设你的 users 表有一个可为空的 `discord_webhook_url` 列：

```go
// models/user.go
func (u User) DiscordWebhookURL() string {
	if u.DiscordWebhook == nil {
		return ""
	}

	return *u.DiscordWebhook
}
```

与内置渠道一样，只要 `DiscordWebhookURL` 返回 URL，用户就会收到 Discord 消息。要让用户[选择他们的渠道](#choosing-channels)，请为关闭了该渠道的用户把 Discord 消息从 `Channels` 中省略。

<a name="writing-a-channel"></a>
### 编写渠道

一个渠道有一个名称、一个由可通知对象实现以给出其路由的方法，以及一个把一条消息发送到一个路由并在服务商接受消息后返回的函数。`notification.NewChannel` 用这三部分构建渠道。下面是该包会提供的 Discord 渠道，它用 Laravel 的 [HTTP 客户端](/go/docs/http-client)发布每条消息：

```go
// Package discord sends Laravel notifications to Discord webhooks.
package discord

import (
	"context"
	"errors"

	"go.laravel.com/httpclient"
	"go.laravel.com/notification"
)

// Notifiable receives Discord notifications at a webhook URL.
type Notifiable interface {
	DiscordWebhookURL() string
}

// Message is a Discord message.
type Message struct {
	Content string `json:"content"`
}

// Validate checks the message against Discord's limits.
func (m Message) Validate() error {
	if len([]rune(m.Content)) > 2000 {
		return errors.New("a Discord message holds at most 2,000 characters")
	}

	return nil
}

// Channel sends Discord messages to each notifiable's webhook URL.
var Channel = notification.NewChannel("discord", Notifiable.DiscordWebhookURL, send)

func send(ctx context.Context, webhookURL string, message Message) error {
	_, err := httpclient.JSON(message).EnsureSuccessful().Post(ctx, webhookURL)

	return err
}
```

发送函数的参数类型成为该渠道的路由类型和消息类型。排队的任务以 JSON 存储两者，因此它们必须能编码为 JSON 并再解码回来，带 `json` 标签的字符串和结构体就能做到。发送函数接收工作进程或发送者的 `ctx`，因此它可以读取配置和应用的服务，例如某个 API 令牌。

当消息类型有 `Validate() error` 方法时，如 `Message` 一样，Laravel 会在通知构建每条消息时调用它。服务商会拒绝的消息因此会在发送它的代码中失败，也会在你的测试中失败，而不是在队列工作进程上失败。请用它检查服务商文档中说明的限制，例如 Discord 的 2,000 个字符。

当发送函数失败时，排队的任务会再次尝试，除非错误有返回 true 的 `Permanent() bool` 方法。`EnsureSuccessful` 对已删除 Webhook 的 `404` 返回的错误已经带有该方法，因此上面的 Discord 渠道无需自己的代码就能停止重试。

当你为扩展包渠道排队通知时，Laravel 会把渠道名称，这里是 `"discord"`，记录在排队任务中，这样工作进程知道该调用哪个渠道的发送函数。包一旦投入使用，请保持名称不变，这样已经排在队列中的任务可以继续运行。

扩展包在其 `Register` 方法中注册渠道，之后每个安装该包的应用都可以通过它发送：

```go
func (p *Package) Register(app *laravel.Registrar) error {
	app.NotificationChannels(Channel)

	return nil
}
```

如果你改为在自己的应用内编写渠道，请在 `bootstrap/app.go` 的应用选项中列出它，例如 `NotificationChannels: []notification.Channel{discord.Channel}`。当两个渠道共享一个名称或一个消息类型时，应用会启动失败。

<a name="testing"></a>
## 测试

大多数测试应该检查你的代码发送了通知，而不是服务商投递了它。`notificationtest.Fake` 记录通知而不是发送它们。先构建客户端，再把它传给 `notificationtest.New`，后者会把伪造安装到客户端的应用中。伪造仍会像真实发送那样构建、渲染和验证每条消息，因此模板错误或过长的 Discord 消息会让测试失败：

```go
package feature_test

import (
	"fmt"
	"testing"

	"go.laravel.com/model"
	"go.laravel.com/notificationtest"

	"app/models"
	"app/notifications"
	"app/tests"
)

func TestPayingAnInvoiceNotifiesTheCustomer(t *testing.T) {
	client := tests.New(t)
	sent := notificationtest.New(client)

	customer := models.User{Name: "Taylor", Email: "taylor@laravel.com"}
	if err := model.Create(client.Context(), &customer); err != nil {
		t.Fatal(err)
	}

	invoice := models.Invoice{UserID: customer.ID, Total: 120_000}
	if err := model.Create(client.Context(), &invoice); err != nil {
		t.Fatal(err)
	}

	client.Post(fmt.Sprintf("/invoices/%d/pay", invoice.ID), nil).AssertRedirectBack()

	sent.AssertSentTo(&customer, func(paid notificationtest.Sent[notifications.InvoicePaid]) bool {
		return paid.Notification.Invoice.ID == invoice.ID && paid.Mail != nil
	})
}
```

伪造为每个可通知对象记录一个 `notificationtest.Sent`。它的 `Notification` 字段是原始通知，`Queued` 字段告诉你它是排队发送还是直接发送。你也可以检查其 `Mail` 字段中渲染后的邮件，并用 `Mailable` 提取构建该邮件的 mailable：

```go
sent.AssertSentTo(&customer, func(paid notificationtest.Sent[notifications.InvoicePaid]) bool {
	if !paid.Queued || paid.Mail == nil {
		return false
	}
	email, ok := paid.Mailable[mails.InvoicePaidEmail]()

	return ok &&
		paid.Mail.Subject == fmt.Sprintf("Invoice #%d is paid", invoice.ID) &&
		email.Name == customer.Name
})
```

当可通知对象没有收到邮件时，`Mail` 为 `nil`。对于其他每个渠道，`Message` 返回可通知对象收到的消息，当渠道被跳过时返回 `false`。例如，上面的 Taylor 没有电话号码，因此没有发送短信。对于有电话号码的客户，请检查短信：

```go
sent.AssertSentTo(&customer, func(paid notificationtest.Sent[notifications.InvoicePaid]) bool {
	text, ok := paid.Message[sms.Text]()

	return ok && strings.Contains(text.Body, "Thanks!")
})
```

要检查 Slack 或扩展包渠道的消息，请同样用该消息的类型调用 `Message`：

```go
sent.AssertSentTo(&team, func(paid notificationtest.Sent[notifications.TeamInvoicePaid]) bool {
	message, ok := paid.Message[slack.Message]()

	return ok && strings.Contains(string(message.Text), fmt.Sprintf("Invoice #%d", invoice.ID))
})

sent.AssertSentTo(&customer, func(paid notificationtest.Sent[notifications.InvoicePaid]) bool {
	message, ok := paid.Message[discord.Message]()

	return ok && strings.Contains(message.Content, fmt.Sprintf("Invoice #%d", invoice.ID))
})
```

伪造的断言接收通知的类型。`AssertSent` 和 `AssertSentTo` 还接收可选函数，这些函数接收每个 `notificationtest.Sent`，当你传入一个时，Go 会从中推断类型，如上面的示例所示。没有它时，请指明类型，例如 `sent.AssertSentTo[notifications.InvoicePaid](&customer)`。伪造有以下断言：

| 方法 | 断言或返回 |
| --- | --- |
| `AssertSent[T](match...)` | 类型为 `T` 的通知至少发送或排队了一次，并在你传入 `match` 时匹配 |
| `AssertSentTo[T](notifiable, match...)` | 类型为 `T` 的通知发送或排队给了该可通知对象，并在你传入 `match` 时匹配 |
| `AssertNotSentTo[T](notifiable)` | 没有类型为 `T` 的通知发送或排队给该可通知对象 |
| `AssertSentTimes[T](count)` | 类型为 `T` 的通知恰好到达 `count` 个可通知对象 |
| `AssertNotSent[T]()` | 没有类型为 `T` 的通知被发送或排队 |
| `AssertNothingSent()` | 没有通知被发送或排队 |
| `Sent[T]()` | 按顺序返回每个类型为 `T` 的 `notificationtest.Sent` 及其通知 |

伪造通过可通知对象的地址和路由区分它们，因此测试自己的 `customer` 与处理器加载的用户匹配。它记录排队通知而不是把它排队，因此测试不需要工作进程，而在事务内排队的通知会在事务提交时被记录。用 `Queued` 字段区分已发送和已排队的通知。

当通知伪造处于活动状态时，通知不会到达[邮件伪造](/go/docs/mail#testing)或[短信伪造](/go/docs/sms#testing)。没有它时，那些伪造会把通知消息与其他邮件和短信一起记录。
