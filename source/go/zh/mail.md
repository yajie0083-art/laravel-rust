# 邮件

- [简介](#introduction)
- [配置](#configuration)
    - [邮件发送器](#mailers)
    - [Resend](#resend)
        - [模板与主题](#transport-options)
    - [Amazon SES](#amazon-ses)
    - [故障转移](#failing-over)
    - [定义你自己的邮件发送器](#defining-your-own-mailers)
- [编写 mailable](#writing-mailables)
    - [消息](#the-message)
- [邮件视图](#mail-views)
    - [邮件组件](#mail-components)
    - [纯文本版本](#plain-text-versions)
    - [自定义布局](#customizing-the-layout)
    - [自定义组件](#customizing-the-components)
    - [预览邮件](#previewing-mail)
- [发送邮件](#sending-mail)
    - [收件人](#recipients)
    - [排队邮件](#queueing-mail)
    - [在后台发送](#sending-in-the-background)
- [附件](#attachments)
    - [内联图片](#inline-images)
- [链路追踪与日志](#tracing-and-logging)
- [编写传输驱动](#writing-a-transport)
- [测试](#testing)

<a name="introduction"></a>
## 简介

大多数应用都会给用户发邮件，例如订单发货时的确认信，或重置忘记密码的链接。使用 `mail` 包，你把每种邮件表示为一个 mailable，这是一个类型，它的 `Build` 方法返回要发送的消息，并以邮件[视图](/go/docs/views)作为正文。然后你通过 Resend、Amazon SES 或[自己编写的传输驱动](#writing-a-transport)投递它。

<a name="configuration"></a>
## 配置

邮件配置指定默认邮件发送器、发件人以及各个邮件发送器本身。开始之前，请在 `.env` 中设置这些变量：

| 变量 | 设置内容 | 默认值 |
| --- | --- | --- |
| `MAIL_MAILER` | 默认邮件发送器 | `log` |
| `MAIL_FROM_ADDRESS`、`MAIL_FROM_NAME` | 所有未指定自己发件人的邮件的发件人 | `hello@example.com`，名称取自 `APP_NAME` |
| `MAIL_QUEUE_CONNECTION`、`MAIL_QUEUE` | [排队邮件](#queueing-mail)的去向 | 队列的默认连接，以及该连接的默认队列 |
| `MAIL_LOGO_URL` | [邮件页眉](#mail-views)中的图片 | 无，因此页眉显示 `APP_NAME` |

<a name="mailers"></a>
### 邮件发送器

邮件发送器是一种有名称的邮件发送方式，例如通过 Resend 或 Amazon SES 发送。`MAIL_MAILER` 选择每封邮件默认使用的邮件发送器，除非发送它的代码指定了另一个。Laravel 内置以下邮件发送器：

| 邮件发送器 | 描述 |
| --- | --- |
| `resend` | 通过 [Resend 的 API](#resend) 发送。 |
| `ses` | 通过 [Amazon SES](#amazon-ses) 发送。 |
| `log` | 把每封邮件写入应用日志，而不是发送。 |
| `failover` | 在[故障转移](#failing-over)时按顺序尝试各个邮件发送器，直到一个成功。 |

`log` 邮件发送器是默认值，因此新应用在你选择服务商之前不会发送任何东西。请在本地开发中保留它。它以 `info` 级别记录每封邮件的发件人、收件人、主题和纯文本正文，并以 `debug` 级别记录 HTML 正文，因此你可以看到应用本来会发送什么。

有时某一种邮件应该走不同的服务商，例如收据走 SES，而其余邮件走 Resend。要通过默认之外的邮件发送器发送一封邮件，请用 `mail.Use` 和该邮件发送器的名称开头，而不是 `mail.To`：

```go
err := mail.Use("ses").To(customer).Send(r, mails.OrderShipped{Order: order})
```

<a name="resend"></a>
### Resend

[Resend](https://resend.com) 只需要一个 API 密钥，因此它是从 `log` 邮件发送器走向真实邮件的最短路径。把 `RESEND_API_KEY` 设置为你的 API 密钥，并选择该邮件发送器：

```ini
MAIL_MAILER=resend
RESEND_API_KEY=re_123
```

<a name="transport-options"></a>
#### 模板与主题

Resend 可以把邮件的设计保存为托管模板，并允许收件人按主题退订。`mail/resend` 包把这两者作为选项提供，只有 `resend` 传输驱动会读取它们。请把它们列在消息的 `Options` 中：

```go
import (
	"go.laravel.com/mail"
	"go.laravel.com/mail/resend"
)

welcome := mail.Message{
	Subject: "Welcome to Acme",
	Options: []mail.TransportOption{
		resend.Template{
			ID:        "welcome",
			Variables: map[string]any{"CTA_LINK": "https://acme.test/start"},
		},
	},
}

changelog := mail.Message{
	Subject: "What's new in October",
	View:    "mails.changelog",
	Data:    "October",
	Options: []mail.TransportOption{resend.Topic{ID: "product-updates"}},
}
```

Resend 模板提供正文，因此第一封消息没有 `View`、`HTML` 或 `Text`。其他传输驱动会忽略 Resend 的选项，所以模板邮件在 SES 上会失败，因为没有正文可发送。

<a name="amazon-ses"></a>
### Amazon SES

要通过 Amazon SES 发送，请选择 `ses` 邮件发送器，并用 `AWS_DEFAULT_REGION` 指定你的区域。`SES_CONFIGURATION_SET` 是可选的，会让每封邮件都带上该配置集：

```ini
MAIL_MAILER=ses
AWS_DEFAULT_REGION=us-east-1
SES_CONFIGURATION_SET=transactional
```

`ses` 邮件发送器会读取 `AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY` 和 `AWS_SESSION_TOKEN`。没有它们时，它会像 [S3 磁盘](/go/docs/filesystem#aws-credentials)那样查找凭据，例如 `AWS_PROFILE` 指定的配置文件，或 EC2 实例、ECS 任务、EKS Pod 上的服务器 IAM 角色。SES 只能从你已在其中验证过的地址和域名发送。

<a name="failing-over"></a>
### 故障转移

当你的服务商发生故障时，故障转移邮件发送器会通过备用服务商发送。内置的 `failover` 邮件发送器先尝试 `resend`，然后尝试 `ses`，并在一个失败时记录警告，再转向下一个。要使用它，请把它选为默认邮件发送器：

```ini
MAIL_MAILER=failover
```

要以不同的顺序或在其他邮件发送器之间故障转移，请在 `bootstrap/app.go` 中选项的 [`configure` 函数](/go/docs/configuration#changing-laravels-configuration)里按顺序列出它尝试的邮件发送器：

```go
// bootstrap/app.go
func configure(cfg *config.Config, env *config.Env) {
	cfg.Mail.Failover = []string{"ses", "resend"}
}
```

<a name="defining-your-own-mailers"></a>
### 定义你自己的邮件发送器

当你需要默认值之外的另一个邮件发送器时，例如用于营销邮件的第二个 Resend 账号，请在 `bootstrap/app.go` 中选项的 `Register` 函数里，以你将用来发送的名称注册它。从 `app.Env()` 读取凭据，在测试中会遵循 `.env.testing` 和 `laraveltest.Env`：

```go
// bootstrap/app.go
func Options() laravel.Options {
	return laravel.Options{
		Register: func(app *laravel.Registrar) error {
			app.Mailer("marketing", &resend.Transport{
				Key: app.Env().String("RESEND_MARKETING_KEY", ""),
			})

			return nil
		},
		// ...
	}
}
```

之后你就可以按名称通过该邮件发送器发送，例如 `mail.Use("marketing").To(user).Queue(r, mails.Changelog{})`。要为 Laravel 未内置的服务商添加邮件发送器，请[编写自己的传输驱动](#writing-a-transport)。

<a name="writing-mailables"></a>
## 编写 mailable

mailable 是表示某一种邮件的类型，通常放在应用的 `mails` 包中。它的 `Build` 方法返回要发送的 `mail.Message`。例如，假设你的应用有一个 `Order` [模型](/go/docs/models)：

```go
// mails/order_shipped.go
package mails

import (
	"fmt"

	"go.laravel.com/mail"

	"app/models"
)

type OrderShipped struct {
	Order models.Order
}

func (m OrderShipped) Build() mail.Message {
	return mail.Message{
		Subject: fmt.Sprintf("Order #%d has shipped", m.Order.ID),
		View:    "mails.order-shipped",
		Data:    m,
	}
}
```

`View` 指定邮件的视图，因此 `mails.order-shipped` 会渲染 `resources/views/mails/order-shipped.html`。`Data` 是视图要显示的内容。传入 mailable 本身，视图就能按名称读取每个字段，例如 `{{.Order.ID}}`。

Laravel 会把该视图渲染为邮件的 HTML 正文，并据此自动生成匹配的[纯文本版本](#plain-text-versions)，因此邮件客户端和垃圾邮件过滤器会同时收到两种格式，而你无需维护两个模板。

发送邮件的代码填充 mailable 的字段，Laravel 在该代码调用 `Send` 或 `Queue` 时调用 `Build`。`Build` 不接收 `ctx`，所以请在视图中构造 URL，那里的 `route` 和 `url` 与其他视图中的用法一致。

mailable 也可以在自己的消息中指定收件人和附件，例如一封总是发给相关用户的发票邮件。`To`、`CC`、`BCC` 和 `ReplyTo` 接受[地址](#recipients)，`Attachments` 接受[附件](#attachments)：

```go
type InvoicePaid struct {
	User   models.User
	Number int
	PDF    []byte
}

func (m InvoicePaid) Build() mail.Message {
	return mail.Message{
		To:      []mail.Address{m.User.MailAddress()},
		Subject: fmt.Sprintf("Invoice #%d", m.Number),
		View:    "mails.invoice-paid",
		Data:    m,
		Attachments: []mail.Attachment{
			mail.AttachData(m.PDF, fmt.Sprintf("Invoice-%d.pdf", m.Number)),
		},
	}
}
```

<a name="the-message"></a>
### 消息

`mail.Message` 保存一封邮件的全部信息，而 mailable 只设置其邮件需要的字段：

| 字段 | 设置内容 |
| --- | --- |
| `From` | 发件人，代替 `MAIL_FROM_ADDRESS` 和 `MAIL_FROM_NAME`。 |
| `ReplyTo` | 回复要发送到的地址。 |
| `To`、`CC`、`BCC` | 收件人，会追加到发送代码指定的收件人之上。 |
| `Subject` | 主题。 |
| `View` | 渲染 HTML 正文的视图名称，以及由同一视图生成的文本正文。 |
| `Data` | `View` 和 `TextView` 显示的内容。 |
| `TextView` | 渲染文本正文的 [`.txt` 视图](#plain-text-versions)名称，代替自动生成的文本正文。 |
| `HTML` | 你自己构建的 HTML 正文，例如用 Markdown 渲染器生成的，用于没有 `View` 的邮件。 |
| `Text` | 纯文本正文，代替自动生成的版本。有 `Text` 且没有 `View` 时，邮件只有文本正文。 |
| `Attachments` | [要附加的文件](#attachments)。 |
| `Inline` | 按内容 ID 索引的[内联图片](#inline-images)。 |
| `Headers` | 自定义头，例如 `List-Unsubscribe`。 |
| `Tags` | 服务商随邮件存储的名称和值，用于过滤和 Webhook。 |
| `Options` | 某个服务商的选项，例如 [Resend 模板](#transport-options)。 |

因为 `mail.Message` 本身也是 mailable，你可以在不定义类型的情况下发送一次性的快捷邮件，例如夜间导入完成时给运维团队发一条消息：

```go
err := mail.To(mail.Addr("ops@example.com")).Send(ctx, mail.Message{
	Subject: "Import finished",
	Text:    "The nightly import finished.",
})
```

<a name="mail-views"></a>
## 邮件视图

邮件视图是 `resources/views` 中的 `html/template` 文件，与你的应用的其他[视图](/go/docs/views)一样。渲染 `mail::layout` 会把你的邮件包进 Laravel 的响应式布局，其中包含显示你的 logo 或 `APP_NAME` 并链接到 `APP_URL` 的页眉，以及页脚。把邮件正文放进布局的 `content` 块：

```html
<!-- resources/views/mails/order-shipped.html -->

{{template "mail::layout" .}}

{{define "content"}}
<h1>Your order shipped</h1>
<p>
    Thanks for shopping with us! We've packed up order #{{.Order.ID}} and handed it
    to the carrier.
</p>
<p>
    Use the tracking link below for the latest updates. It may take a few hours for
    the first scan to appear.
</p>

{{template "mail::panel" (render "delivery" .)}}

{{template "mail::button" (dict
    "Label" "Track your order"
    "URL" (route "orders.show" "order" .Order.ID)
)}}
{{end}}

{{define "delivery"}}<strong>Estimated delivery</strong><br>{{.Order.ETA}}{{end}}
```

邮件常常从任务或命令中发出，因此邮件视图在没有请求的情况下也能渲染，即使处理器发送邮件时也是如此。你仍然可以使用 `route`、`url` 和 `config`，它们生成的 URL 以 `APP_URL` 开头。读取请求的函数，例如 `old`、`csrfField` 和 `session`，会使渲染失败。

要在页眉中显示你的 logo，请把 `MAIL_LOGO_URL` 设置为一个公开 URL。请使用高 64 像素、宽最多 400 像素的 PNG，因为 Gmail 和 Outlook 不显示 SVG 图片。

<a name="mail-components"></a>
### 邮件组件

![An order-shipped email with an estimated delivery date range and a Track your order button](/go/docs/0.x/images/mail-order-shipped.webp)

Laravel 内置的邮件组件让你的邮件拥有干净、现代的设计，适用于大多数应用，也让你不必再为邮件 HTML 和内联样式费心。每个组件接受一个值，因此用 `dict` 把按钮的设置传给它，用 `render` 把自己定义的内容块传给包裹内容的组件，如上面的示例所示：

| 组件 | 显示内容 |
| --- | --- |
| `{{template "mail::button" (dict "Label" "Pay" "URL" .URL)}}` | 样式为按钮的链接：黑色，或在添加 `"Secondary" true` 时为带边框的白色。添加 `"Align" "center"` 或 `"Align" "right"` 可移动它。 |
| `{{template "mail::panel" (render "eta" .)}}` | 一个把内容区分开的方框。 |
| `{{template "mail::table" (render "items" .)}}` | HTML `<table>` 的包装器。 |
| `{{template "mail::subcopy" (render "link" .)}}` | 正文下方的小字说明。把它放在 `subcopy` 块中。 |
| `{{template "mail::header"}}` | `mail::layout` 显示的页眉行。 |
| `{{template "mail::footer" "Acme Inc."}}` | `mail::layout` 显示的页脚。 |

`render` 用你传入的值运行视图自己的某个 `{{define}}` 块，并返回该块的 HTML。例如，表格包裹的块可以遍历订单的条目：

```html
{{template "mail::table" (render "items" .)}}

{{define "items"}}
<table>
<tr><th>Item</th><th>Qty</th><th>Amount</th></tr>
{{range .Order.Items}}<tr><td>{{.Name}}</td><td>{{.Qty}}</td><td>{{.Amount}}</td></tr>{{end}}
</table>
{{end}}
```

`mail::layout` 有以下块：

| 块 | 内容 | 默认值 |
| --- | --- | --- |
| `content` | 邮件正文 | 空 |
| `subcopy` | 小字说明，例如按钮的 URL | 空 |
| `header` | 页眉行 | `{{template "mail::header"}}` |
| `footer` | 页脚 | `© {{config.App.Name}}. All rights reserved.` |
| `head` | `<head>` 中的额外标签 | 空 |

布局用 `config` 读取应用名称、URL 和 logo，例如 `{{config.App.Name}}`，你自己的邮件视图也可以这样做。

<a name="plain-text-versions"></a>
### 纯文本版本

有些人以纯文本方式阅读邮件，而垃圾邮件过滤器在邮件有文本正文时会更信任它。Laravel 会通过用简化的组件标记再次渲染视图，并把该 HTML 转换为纯文本，为每封邮件生成文本正文。上面的订单邮件会变成：

```text
Acme: https://acme.test

Your order shipped
==================

Thanks for shopping with us! We've packed up order #42 and handed it to the carrier.

Use the tracking link below for the latest updates. It may take a few hours for the first scan to appear.

    Estimated delivery
    November 27–30

Track your order: https://acme.test/orders/42

© Acme. All rights reserved.
```

在第二次渲染时，`isText` 为 true，因此你自己的视图可以省略在文本中没有意义的标记，例如 `{{if not isText}}<img src="https://acme.test/images/hero.png" alt="">{{end}}`。

如果你更愿意自己编写文本正文，请添加一个同名的 `.txt` 视图，例如 `resources/views/mails/order-shipped.txt`，并把消息的 `TextView` 设置为 `mails.order-shipped`。`text/template` 渲染该文件并不做任何转义，因此 `&` 和 `<` 会按原样显示：

```text
Your order #{{.Order.ID}} shipped, and arrives {{.Order.ETA}}.

Track it at {{route "orders.show" "order" .Order.ID}}
```

对于完全不需要视图的文本正文，请设置消息的 `Text`。

<a name="customizing-the-layout"></a>
### 自定义布局

要给每封邮件相同的页脚、页眉或额外 CSS，请编写你自己的基础视图。渲染 `mail::layout` 并定义你想更改的块：

```html
<!-- resources/views/mails/base.html -->

{{template "mail::layout" .}}

{{define "footer"}}{{template "mail::footer" (render "preferences" .)}}{{end}}

{{define "preferences"}}Acme Inc. · <a href="{{url "/settings/email"}}">Email preferences</a>{{end}}

{{define "head"}}<style>.content h1 { font-size: 20px; }</style>{{end}}
```

然后渲染你的基础视图，而不是 `mail::layout`：

```html
<!-- resources/views/mails/order-shipped.html -->

{{template "mails.base" .}}

{{define "content"}}
<h1>Your order shipped</h1>

{{template "mail::button" (dict
    "Label" "Track your order"
    "URL" (route "orders.show" "order" .Order.ID)
)}}
{{end}}
```

要为单封邮件更改某个块，请改为在该邮件的视图中定义它。生成的文本正文也会使用你的块。`head` 块中的 CSS 可以重新设置标题、段落、链接、列表和表格的样式。它无法更改组件的颜色，因为有些邮件客户端会忽略 `<style>` 块，所以组件以内联方式设置样式。要更改这些样式，请[复制组件](#customizing-the-components)。

<a name="customizing-the-components"></a>
### 自定义组件

要更改组件或布局本身，请把 Laravel 的视图复制到 `resources/views/vendor/mail/` 并编辑你的副本。`vendor:publish` 命令可以复制单个组件，例如按钮：

```shell
laravel vendor:publish mail button
```

运行该命令时不带组件名称，会复制所有组件和布局。此后 Laravel 会在任何使用该组件的邮件中渲染你的副本，包括 Laravel 自己的密码重置和验证邮件，而你没有复制的组件仍使用 Laravel 自己的视图：

| Laravel 的视图 | 你的副本 |
| --- | --- |
| `mail::button` | `resources/views/vendor/mail/button.html` |
| `mail::layout` | `resources/views/vendor/mail/layout.html` |

每个组件的视图都有一个 `{{if isText}}` 分支，它为文本渲染写出组件的标记，例如按钮的标签和 URL。修改组件 HTML 时请保留该分支。

<a name="outlook"></a>
> [!NOTE]
> 由于 `html/template` 会剥离 HTML 注释，请使用 `{{mso ...}}` 输出 Outlook 条件注释（`<!--[if mso]>...<![endif]-->`）。`mso` 写出未转义的标记，因此只传入视图中写死的字面量字符串，绝不要传用户数据。

<a name="previewing-mail"></a>
### 预览邮件

在设计邮件时，你可以在浏览器中预览它，而无需发送。`mail.Render` 返回传输驱动会收到的 `*mail.Email`，因此一个只在本机环境注册的路由可以返回邮件的 HTML：

```go
// handlers/mailpreview/mailpreview.go
package mailpreview

import (
	"go.laravel.com/mail"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/mails"
	"app/models"
)

func OrderShipped(r *web.Request) *web.Response {
	order, err := model.FromRoute[models.Order](r, "order")
	if err != nil {
		return web.Fail(err)
	}

	email, err := mail.Render(r, mails.OrderShipped{Order: order})
	if err != nil {
		return web.Fail(err)
	}

	return web.HTML(email.HTML)
}
```

<a name="sending-mail"></a>
## 发送邮件

要发送 mailable，请用 `mail.To` 指定收件人，然后调用 `Queue` 或 `Send`。大多数处理器应该排队邮件，这样响应不必等待邮件服务商，队列工作进程也可以重试失败的发送。例如，下面这个处理器把订单发货，并给客户发邮件：

```go
package orders

import (
	"go.laravel.com/mail"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/mails"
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

	if err := mail.To(customer).Queue(r, mails.OrderShipped{Order: order}); err != nil {
		return web.Fail(err)
	}

	return web.RedirectRoute("orders.show", "order", order.ID)
}
```

[队列任务](/go/docs/queues)、[命令](/go/docs/console)或应用中更深层的函数，发送邮件的方式与此处理器相同，只是传入它收到的 `ctx` 而不是 `r`。

两个方法都会在返回之前渲染并检查邮件，因此视图渲染失败、地址无效或缺少收件人，都会在调用处返回错误，而不会等到任何内容到达邮件服务商：

- **`Queue`** 把渲染好的邮件推入你的[队列](#queueing-mail)，并立即返回，由队列工作进程投递，其重试能够经受崩溃和部署。
- **`Send`** 立即投递邮件并等待服务商的答复，当服务商拒收邮件时返回其错误。Laravel 不会重试失败的发送，因此请在命令中使用 `Send`，或用在会自行重试的任务中：

```go
err := mail.To(customer).Send(ctx, mails.OrderShipped{Order: order})
```

如果 mailable 已经在其消息中指定了收件人，例如 [`InvoicePaid`](#writing-mailables) 那样，你可以跳过 `mail.To`，直接把 mailable 传给 `mail.Queue` 或 `mail.Send`：

```go
err := mail.Queue(r, mails.InvoicePaid{User: user, Number: 42, PDF: pdf})
```

<a name="recipients"></a>
### 收件人

`To`、`CC` 和 `BCC` 接受任意数量的、带 `MailAddress` 方法的值，例如 `mail.Address`。请在 `models/user.go` 中为 `User` 模型添加这个方法，这样你就可以直接传入一个用户：

```go
// models/user.go
func (u User) MailAddress() mail.Address {
	return mail.Address{Name: u.Name, Email: u.Email}
}
```

请为任何其他会接收邮件的模型添加它自己的 `MailAddress` 方法，例如一个在账单地址接收发票的团队。对于字面量邮箱地址，请使用 `mail.Addr(email, name...)`，它会构造一个 `mail.Address`。每次调用都会添加收件人并返回一个新的邮件发送器，因此你可以链式调用，并保留一个邮件发送器向同一批人发送多封邮件：

```go
mail.To(user)
mail.To(mail.Addr("taylor@laravel.com", "Taylor Otwell"))
mail.To(
	mail.Addr("taylor@laravel.com"),
	mail.Addr("james@laravel.com"),
)
mail.To(user).
	CC(mail.Addr("sales@example.com")).
	BCC(mail.Addr("audit@example.com"))
```

已登录的用户是 `*models.User`，它拥有相同的方法，因此处理器可以直接给他们发邮件。例如，假设你的应用定义了一个 `Welcome` mailable：

```go
func ResendWelcome(r *web.Request) *web.Response {
	if err := mail.To(models.CurrentUser(r)).Queue(r, mails.Welcome{}); err != nil {
		return web.Fail(err)
	}

	return web.Text("We've sent the welcome email again.")
}
```

<a name="queueing-mail"></a>
### 排队邮件

`Queue` 由[队列工作进程](/go/docs/queues#running-the-worker)发送邮件，并在服务商失败时重试。排队的邮件会进入 `MAIL_QUEUE_CONNECTION` 和 `MAIL_QUEUE` 指定的连接和队列。在调用 `Queue` 之前，你可以延迟邮件并选择其任务的去向。在上面的 `Ship` 处理器中：

```go
err := mail.To(customer).
	Delay(10*time.Minute).
	OnConnection("redis").
	OnQueue("mail").
	Queue(r, mails.OrderShipped{Order: order})
```

Laravel 在你排队时渲染邮件，并用应用密钥加密它，因此密码重置链接和其他机密在队列中是安全的。工作进程会尝试三次，间隔为十秒，然后一分钟。当服务商永久拒收邮件时，例如地址不存在，任务会失败而不再尝试，`laravel queue:failed` 会列出它。与每个任务一样，用事务的 `ctx` 排队的邮件会等待[事务](/go/docs/queues#jobs-and-database-transactions)提交，回滚则会丢弃它。

邮件的内容在排队时就固定下来，因此延迟发送的邮件显示的是当时的数据。当邮件必须显示发送时的数据时，请分发你自己的[任务](/go/docs/queues)，由它加载数据并调用 `Send`：

```go
// jobs/send_delivery_update.go
package jobs

import (
	"context"

	"go.laravel.com/mail"
	"go.laravel.com/model"

	"app/mails"
	"app/models"
)

type SendDeliveryUpdate struct {
	OrderID int64
}

func (j SendDeliveryUpdate) Handle(ctx context.Context) error {
	order, err := model.Find[models.Order](ctx, j.OrderID)
	if err != nil {
		return err
	}

	customer, err := model.Find[models.User](ctx, order.UserID)
	if err != nil {
		return err
	}

	return mail.To(customer).Send(ctx, mails.OrderShipped{Order: order})
}
```

<a name="sending-in-the-background"></a>
### 在后台发送

如果你想在不等待邮件服务商、也不运行队列工作进程的情况下发送邮件，请把它作为[后台工作](/go/docs/context#background-work)发送。在上面的 `Ship` 处理器中，处理器随后会返回，而不等待服务商：

```go
r.Background(func(ctx context.Context) error {
	return mail.To(customer).Send(ctx, mails.OrderShipped{Order: order})
})

return web.RedirectRoute("orders.show", "order", order.ID)
```

在[事务](/go/docs/database#transactions)内部，后台发送会在事务提交后开始，回滚则会丢弃它。Laravel 会报告失败的发送，服务器在关闭时也会等待后台发送完成。然而，后台工作不会被存储在任何地方，因此失败的发送不会重试，崩溃会丢失邮件。对于必须送达的邮件，请使用 [`Queue`](#queueing-mail)。

> [!NOTE]
> `Queue` 会自动等待活动的[数据库事务](/go/docs/database#transactions)提交后再分发，而 `Send` 会立即投递。如果你在事务内调用 `Send`，请把它包在 [`db.AfterCommit`](/go/docs/database#after-commit-work) 中。

<a name="attachments"></a>
## 附件

要把文件附加到邮件，请把它们列在消息的 `Attachments` 中。例如，下面这个 mailable 附加了你的应用渲染的发票 PDF，以及你的服务条款：

```go
type InvoicePaid struct {
	Number int
	PDF    []byte
}

func (m InvoicePaid) Build() mail.Message {
	return mail.Message{
		Subject: fmt.Sprintf("Invoice #%d", m.Number),
		View:    "mails.invoice-paid",
		Data:    m,
		Attachments: []mail.Attachment{
			mail.AttachData(m.PDF, fmt.Sprintf("Invoice-%d.pdf", m.Number)),
			mail.AttachFile("resources/terms.pdf"),
		},
	}
}
```

文件可以来自内存、应用自身的文件、存储磁盘或网络。Laravel 为每种来源都提供了一个函数：

| 函数 | 附加内容 |
| --- | --- |
| `AttachData(data, name)` | 你已在内存中的字节，例如应用生成的 PDF。 |
| `AttachUpload(upload, name)` | 访客随当前请求[上传](/go/docs/requests#files)的文件。 |
| `AttachFile(path)` | 随应用一起发布的文件。相对路径相对于应用的基础路径。 |
| `AttachDisk(disk, name)` | 应用某个[存储磁盘](/go/docs/filesystem)上的文件，例如 S3，按磁盘名称指定。 |
| `AttachFS(fsys, name)` | 任何 `fs.FS` 中的文件，例如你嵌入的文件。 |
| `AttachURL(url)` | HTTPS URL 上的文件。Resend 会自行抓取，其他传输驱动会下载它。 |

一封邮件的附件总量最多 25 MiB。你可以在任何附件上链式调用 `As` 和 `WithMime`，以设置收件人看到的文件名和内容类型。默认情况下，名称是路径或 URL 的最后一部分，内容类型依据名称的扩展名，例如 `Contract.pdf` 对应 `application/pdf`：

```go
mail.AttachURL("https://acme.test/guides/onboarding").
	As("Onboarding.pdf").
	WithMime("application/pdf")
```

`AttachFile`、`AttachDisk`、`AttachFS` 和 `AttachURL` 会在发送邮件时读取文件。排队邮件的任务只存储这些文件的位置，因此工作进程发送邮件时文件必须仍然存在，而 `Queue` 对来自 `AttachFS` 的附件会返回错误，因为任务无法存储它。`AttachData` 和 `AttachUpload` 是例外，因为任务持有它们的字节。

Laravel 会在响应发送后删除上传的文件，因此 `AttachUpload` 会在你调用 `Send` 或 `Queue` 时读取文件。它从文件内容检测内容类型，而不信任访客浏览器声称的类型。例如，下面这个处理器把用户上传的已签署合同副本通过邮件发给他们：

```go
func StoreContract(r *web.Request) *web.Response {
	var form struct {
		Contract *web.Upload `json:"contract"`
	}
	if err := r.BindInto(&form); err != nil {
		return web.Fail(err)
	}
	if form.Contract == nil {
		return web.Invalid("contract", "Choose the signed contract to upload.")
	}

	err := mail.To(models.CurrentUser(r)).Queue(r, mail.Message{
		Subject:     "Your signed contract",
		Text:        "Here's a copy of the contract you signed.",
		Attachments: []mail.Attachment{mail.AttachUpload(form.Contract, "Contract.pdf")},
	})
	if err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

文件名由访客的浏览器命名，因此请给你的附件起一个自己的名称，例如 `Contract.pdf`，或传入 `contract.Name` 保留访客的名称。任务会持有整个文件，直到工作进程发送邮件，因此对于大文件，请把[上传文件存储](/go/docs/requests#keeping-uploaded-files)到工作进程可以访问的磁盘上，并改用 `AttachDisk` 附加它。请确保文件在邮件及任何重试发送完毕之前一直保留在磁盘上，并用存储生命周期规则或[计划任务](/go/docs/scheduling)清理旧附件。

<a name="inline-images"></a>
### 内联图片

要在邮件内部显示图片，而不是作为附件，请把它放在消息的 `Inline` 中，以内容 ID 索引：

```go
mail.Message{
	Subject: "Welcome to Acme",
	View:    "mails.welcome",
	Inline:  map[string]mail.Attachment{"logo": mail.AttachFile("resources/images/logo.png")},
}
```

然后视图用 `cid:` URL 和相同的内容 ID 显示该图片：

```html
<img src="cid:logo" alt="Acme">
```

<a name="tracing-and-logging"></a>
## 链路追踪与日志

当你的应用[导出链路追踪](/go/docs/tracing)时，Laravel 会在发送邮件的请求、命令或任务的 span 内，用 `mail.render` span 和 `mail.send` span 追踪每封邮件。这些 span 携带 mailable 的类型、邮件发送器、传输驱动、邮件 ID 以及收件人数量，但绝不包含地址、主题或正文。Resend 和 SES 邮件发送器使用 Laravel 的 [HTTP 客户端](/go/docs/http-client)，因此每个 `mail.send` span 都包含一个服务商请求的子 span，而 [HTTP 客户端伪造](/go/docs/http-client#testing)会在测试中拦截这些请求。每次成功发送还会在 `debug` 级别写入一行 `mail sent`，其中包含邮件发送器、邮件 ID 和 mailable 的类型。

<a name="writing-a-transport"></a>
## 编写传输驱动

要通过其他服务商投递邮件，例如 Postmark，请编写一个传输驱动，即任何带 `Send(ctx, *mail.Email) error` 方法的类型。例如，下面这个 Postmark 传输驱动使用 Laravel 的 [HTTP 客户端](/go/docs/http-client)，因此你可以用 HTTP 客户端伪造来测试它：

```go
// mails/postmark.go
package mails

import (
	"context"
	"strings"

	"go.laravel.com/httpclient"
	"go.laravel.com/mail"
)

type Postmark struct {
	Token string
}

func (p Postmark) Send(ctx context.Context, email *mail.Email) error {
	var to []string
	for _, address := range email.To {
		to = append(to, address.String())
	}

	_, err := httpclient.Header("X-Postmark-Server-Token", p.Token).
		JSON(map[string]any{
			"From":     email.From.String(),
			"To":       strings.Join(to, ","),
			"Subject":  email.Subject,
			"HtmlBody": email.HTML,
			"TextBody": email.Text,
		}).
		EnsureSuccessful().
		Post(ctx, "https://api.postmarkapp.com/email")

	return err
}
```

传输驱动收到的邮件已经由 Laravel 渲染并检查过。对于接收原始消息的服务商，`email.MIME(ctx)` 会以 MIME 形式返回邮件及其附件。请从 `Send` 返回服务商的错误，这样发送邮件的代码能收到它们，队列工作进程也会重试失败的投递。来自 `EnsureSuccessful` 的 `4xx` 响应（`408`、`409` 或 `429` 除外）会让排队邮件立即失败而不重试，因为重复请求会收到同样的拒绝。

请在 `bootstrap/app.go` 中选项的 `Register` 函数里把该传输驱动注册为邮件发送器，名称由 `MAIL_MAILER` 选择。这个示例通过 `app.Env()` 从 `POSTMARK_TOKEN` 变量读取 API 令牌：

```go
// bootstrap/app.go
func Options() laravel.Options {
	return laravel.Options{
		Register: func(app *laravel.Registrar) error {
			app.Mailer("postmark", mails.Postmark{
				Token: app.Env().String("POSTMARK_TOKEN", ""),
			})

			return nil
		},
		// ...
	}
}
```

然后在 `.env` 中选择该邮件发送器并提供它的令牌：

```ini
MAIL_MAILER=postmark
POSTMARK_TOKEN=pm_123
```

用 Laravel 内置邮件发送器之一的名称注册邮件发送器，例如 `ses`，会替换 Laravel 的邮件发送器。如果你要在[扩展包](/go/docs/packages)中发布可复用的传输驱动，请改为在包的 `Register` 方法中用 `app.Mailer("postmark", transport)` 添加邮件发送器。应用自己的同名邮件发送器会优先。

自定义传输驱动也可以定义服务商特有的选项，例如 Resend 的模板和主题。选项是一个类型，它的 `TransportOption` 方法返回选项名称。排队邮件以 JSON 保存其选项，因此选项类型必须能编码为 JSON：

```go
type MessageStream struct {
	ID string `json:"id"`
}

func (MessageStream) TransportOption() string { return "postmark.message_stream" }
```

把选项列在消息的 `Options` 中，然后在传输驱动的 `Send` 里用邮件的 `Option` 方法读取它，该方法还会报告邮件是否有这个选项：

```go
// When building the message...
mail.Message{
	Subject: "Product updates",
	View:    "mails.updates",
	Options: []mail.TransportOption{MessageStream{ID: "broadcast"}},
}

// Inside Postmark's Send...
stream, ok, err := email.Option[MessageStream]()
if err != nil {
	return err
}
if !ok {
	stream.ID = "outbound"
}
```

<a name="testing"></a>
## 测试

当你测试发送邮件的代码时，你想知道它发送了哪封邮件、发给了谁，而不必联系服务商。`mailtest.New` 会给测试的应用安装一个伪造邮件发送器，它记录邮件而不是发送。这个伪造会保留每个 mailable 及其渲染出的邮件，因此你的断言可以检查 mailable 的字段以及视图，而渲染失败的视图会让测试失败：

```go
package feature_test

import (
	"strings"
	"testing"

	"go.laravel.com/mail"
	"go.laravel.com/mailtest"

	"app/mails"
	"app/tests"
)

func TestShippingAnOrderEmailsTheCustomer(t *testing.T) {
	client := tests.New(t)
	emails := mailtest.New(client)

	// Create the user and order 42...

	client.Post("/orders/42/ship", nil).AssertRedirect("/orders/42")

	emails.AssertQueued(func(m mails.OrderShipped, email mail.QueuedEmail) bool {
		return m.Order.ID == 42 && email.HasTo("taylor@laravel.com")
	})
}
```

`Send` 计为已发送，`Queue` 计为已排队。伪造会记录排队邮件而不是把它排队，因此测试不需要工作进程。断言接收 mailable 的类型，以及一个可选函数，该函数接收 mailable 及其邮件。当你传入该函数时，Go 会从函数的第一个参数推断类型：

| 方法 | 断言或返回 |
| --- | --- |
| `AssertSent[T](match...)`、`AssertQueued[T](match...)` | 类型为 `T` 的 mailable 已发送或已排队，并在你传入 `match` 时匹配 |
| `AssertSentTimes[T](count)`、`AssertQueuedTimes[T](count)` | 类型为 `T` 的 mailable 恰好发送或排队了 `count` 封 |
| `AssertNotSent[T]()` | 没有类型为 `T` 的 mailable 被发送或排队 |
| `AssertNothingSent()` | 没有邮件被发送或排队 |
| `Sent[T]()`、`Queued[T]()` | 按顺序返回每个已发送或已排队的类型为 `T` 的 mailable 及其邮件 |
| `Emails()`、`QueuedEmails()` | 按顺序返回每封已发送或已排队的邮件 |

传给匹配函数的邮件拥有传输驱动会读取的字段，例如 `Subject`、`HTML`、`Text` 和 `Attachments`，它的 `HasTo`、`HasCC` 和 `HasBCC` 方法用于检查收件人：

```go
emails.AssertSent(func(m mails.OrderShipped, email *mail.Email) bool {
	return m.Order.ID == 42 &&
		email.HasTo("taylor@laravel.com") &&
		email.HasCC("sales@example.com") &&
		email.Subject == "Order #42 has shipped" &&
		strings.Contains(email.HTML, "Track your order")
})
```

对于排队邮件，`AssertQueued` 的匹配函数接收一个 `mail.QueuedEmail`，它还保存邮件排队时使用的 `Connection`、`Queue` 和 `Delay`。空的 `Connection` 或 `Queue` 表示默认值：

```go
emails.AssertQueued(func(m mails.OrderShipped, email mail.QueuedEmail) bool {
	return email.Connection == "redis" && email.Queue == "mail" && email.Delay == 10*time.Minute
})
```

要在不经过路由的情况下单独测试一个 mailable，请用 `mail.Render` 渲染它并检查返回的邮件：

```go
email, err := mail.Render(client.Context(), mails.OrderShipped{Order: order})
if err != nil {
	t.Fatal(err)
}

if !strings.Contains(email.Text, "We've packed up order #42") {
	t.Errorf("text body = %q", email.Text)
}
```
