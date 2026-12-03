# 邮件

- [简介](#introduction)
- [配置](#configuration)
    - [邮件发送器](#mailers)
    - [Resend](#resend)
        - [模板与主题](#transport-options)
    - [Amazon SES](#amazon-ses)
    - [故障转移](#failing-over)
    - [定义自己的邮件发送器](#defining-your-own-mailers)
- [编写 mailable](#writing-mailables)
    - [自行构建消息](#building-the-message-yourself)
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
- [编写传输](#writing-a-transport)
- [测试](#testing)

<a name="introduction"></a>
## 简介

发送订单确认、密码重置这类事务性邮件，过程应当清晰且可预期。使用 `laravel::mail`，你把每种邮件表示为一个 mailable 结构体，其字段填充邮件的[视图](/rust/docs/views)，再通过 Resend、Amazon SES 或自定义传输投递。

Laravel 开箱时并未附带 SMTP 传输，不过应用和扩展包可以通过[编写自定义传输](#writing-a-transport)来添加。

<a name="configuration"></a>
## 配置

邮件配置指定默认邮件发送器、发件人以及各个邮件发送器本身。开始时，在 `.env` 中设置这些变量：

| 变量 | 作用 | 默认值 |
| --- | --- | --- |
| `MAIL_MAILER` | 默认邮件发送器 | `log` |
| `MAIL_FROM_ADDRESS`, `MAIL_FROM_NAME` | 所有未自行设置发件人的邮件的发件人 | `hello@example.com`，名称取自 `APP_NAME` |
| `MAIL_QUEUE_CONNECTION`, `MAIL_QUEUE` | [排队邮件](#queueing-mail)的去向 | 默认队列连接和队列 |
| `MAIL_LOGO_URL` | [邮件页眉](#mail-views)中的图片 | 无，因此页眉显示 `APP_NAME` |

<a name="mailers"></a>
### 邮件发送器

每个邮件发送器通过一种传输发送邮件：

| 传输 | 说明 |
| --- | --- |
| `resend` | 通过 [Resend 的 API](#resend) 发送。 |
| `ses` | 通过 [Amazon SES](#amazon-ses) 发送。需要 `ses` feature。 |
| `log` | 不发送，而是把每封邮件写入应用日志。 |
| `failover` | [故障转移](#failing-over)时按顺序尝试各邮件发送器，直到有一个成功。 |

`log` 邮件发送器是默认值，所以在选择提供商之前，新应用不会发送任何邮件。本地开发时请保留它。它以 `info` 级别记录每封邮件的发件人、收件人、主题和纯文本正文，以 `debug` 级别记录 HTML 正文，这样你可以看到应用本会发送的内容。

如果要通过默认之外的邮件发送器发送单封邮件，例如 `ses` 邮件发送器，请从 `mail::mailer` 开始，而不是 `mail::to`：

```rust
mail::mailer("ses").to(&customer).send(OrderShipped::new(order)?).await?;
```

<a name="resend"></a>
### Resend

[Resend](https://resend.com) 只需要 API key，不需要 Cargo feature，因此是从 `log` 邮件发送器走向真实邮件的最短路径。把 `RESEND_API_KEY` 设置为你的 API key，并选择该邮件发送器：

```ini
MAIL_MAILER=resend
RESEND_API_KEY=re_123
```

<a name="transport-options"></a>
#### 模板与主题

Resend 可以把邮件的设计保存为托管模板，并让收件人按主题退订。`with` 添加一个只有 `resend` 传输会读取的选项：

```rust
use laravel::mail::{Message, resend};
use laravel::view::{data, view};

Message::new()
    .subject("Welcome to Acme")
    .with(
        resend::Template::new("welcome")
            .variable("CTA_LINK", "https://acme.test/start"),
    );

Message::new()
    .subject("What's new in October")
    .view(view("mail.changelog", data! { month => "October" }))
    .with(resend::Topic::new("product-updates"));
```

Resend 模板提供正文，因此第一条消息没有 `view`、`html` 或 `text`。其他传输会忽略 Resend 的选项，所以模板邮件在 SES 上会失败，因为没有正文可发送。

<a name="amazon-ses"></a>
### Amazon SES

要通过 Amazon SES 发送，请在 `Cargo.toml` 中启用 Laravel 的 `ses` feature：

```toml
laravel-rust = { version = "0.1", features = ["ses"] }
```

`ses` 邮件发送器读取 `AWS_DEFAULT_REGION`、`AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY` 和 `AWS_SESSION_TOKEN`。没有这些变量时，它使用 AWS SDK 的默认值，例如服务器的 IAM 角色。`SES_CONFIGURATION_SET` 会让每封邮件都带上该 configuration set：

```ini
MAIL_MAILER=ses
AWS_DEFAULT_REGION=us-east-1
SES_CONFIGURATION_SET=transactional
```

<a name="failing-over"></a>
### 故障转移

当你的提供商发生故障时，故障转移邮件发送器会通过备用通道发送。内置的 `failover` 邮件发送器先尝试 `resend`，再尝试 `ses`，某个失败时记录一条警告，然后继续下一个。要使用它，把它选为默认邮件发送器：

```ini
MAIL_MAILER=failover
```

如果要以不同顺序、或在不同邮件发送器之间故障转移，请[定义自己的](#defining-your-own-mailers) `failover` 邮件发送器：

```rust
mail.add_mailer("failover", MailerConfig::failover(["ses", "resend"]));
```

<a name="defining-your-own-mailers"></a>
### 定义自己的邮件发送器

当你需要默认之外的邮件发送器，例如用于营销邮件的第二个 Resend 账号时，创建一个 `src/config/mail.rs` [配置文件](/rust/docs/configuration#config-files)。从 `Mail::from_env` 开始，它已包含上面的邮件发送器，然后添加你自己的：

```rust
// src/config/mail.rs
use laravel::config::mail::{Mail, Resend};
use laravel::config::{self, Env};

#[config::section]
fn mail(env: &Env) -> Mail {
    let mut mail = Mail::from_env(env);

    mail.add_mailer("marketing", Resend::new(env.require::<String>("RESEND_MARKETING_KEY")));

    mail
}
```

然后把该文件加入 `src/config/mod.rs`：

```rust
mod mail;
```

之后就可以按名称通过该邮件发送器发送，例如 `mail::mailer("marketing")`。

<a name="writing-mailables"></a>
## 编写 mailable

mailable 是表示某一类邮件的结构体，通常放在 `src/mail.rs`。派生 `Mailable` 可以把它的字段直接暴露给邮件视图。例如，假设你的应用有一个 `Order` [模型](/rust/docs/models)：

```rust
use laravel::mail::Mailable;

#[derive(Mailable)]
#[mail(subject = "Your order has shipped")]
pub struct OrderShipped {
    pub order: Order,
    pub url: String,
}
```

邮件的视图按结构体名称的 kebab case 命名，因此 `OrderShipped` 渲染 `resources/views/mail/order-shipped.html`。视图按字段名读取每个字段，例如 `{{ order.id }}`，因此每个字段的类型都必须实现 `Serialize`。

默认情况下，`#[derive(Mailable)]` 会把该视图渲染为邮件的 HTML 正文，并自动据此生成匹配的[纯文本版本](#plain-text-versions)，确保邮件客户端和垃圾邮件过滤器同时收到两种格式，而你无需维护两套模板。

你可以用 `#[mail(..)]` 中的选项自定义主题、HTML 视图和纯文本视图。如果省略 `subject`，Laravel 会把结构体名称转换成单词（例如 `"Order Shipped"`）。主题字符串还可以用 `{field}` 占位符插入结构体字段，而 `view` 会覆盖默认模板路径：

```rust
#[derive(Mailable)]
#[mail(subject = "Order #{order_id} has shipped", view = "mail.shipped")]
pub struct OrderShipped {
    pub order_id: i64,
    pub url: String,
}
```

如果你更愿意编写专门的纯文本模板，而不是使用生成的文本正文，请在 `view` 之外传入 `text`（或只指定 `text`，发送纯文本邮件）：

```rust
#[derive(Mailable)]
#[mail(
    subject = "Your order has shipped",
    view = "mail.shipped",
    text = "mail.shipped-text",
)]
pub struct OrderShipped {
    pub order: Order,
    pub url: String,
}
```

当 mailable 需要计算字段（例如路由 URL 或格式化后的总额）时，请在结构体上定义构造函数，这样调用方不必每次发送邮件时都构造这些值。由于你在处理器或任务中构造 mailable，构造函数可以访问 `route!`、`laravel::config()` 和当前请求上下文：

```rust
use laravel::prelude::*;

impl OrderShipped {
    pub fn new(order: Order) -> laravel::Result<Self> {
        let url = route!(orders::show, &order)?;

        Ok(Self { order, url })
    }
}
```

你也可以给结构体字段加注解，直接在 mailable 上设置收件人和附件。`#[mail(to)]`、`#[mail(cc)]`、`#[mail(bcc)]` 和 `#[mail(reply_to)]` 接受任何能转换为[收件人](#recipients)的类型，同时该字段仍可在模板中使用；而 `#[mail(attach)]` 会附加一个 [`Attachment`](#attachments)，但不会把它传给模板：

```rust
use laravel::mail::{Attachment, Mailable};

#[derive(Mailable)]
pub struct InvoicePaid {
    #[mail(to)]
    pub user: User,
    pub total: String,
    #[mail(attach)]
    pub pdf: Attachment,
}
```

<a name="building-the-message-yourself"></a>
### 自行构建消息

如果需要标签、自定义头，或者消息内容随数据变化，请自行实现 `Mailable`。它的 `build` 方法返回要发送的 `Message`：

```rust
use laravel::mail::{Mailable, Message};
use laravel::prelude::*;
use laravel::view::{data, view};

pub struct OrderShipped {
    pub order: Order,
}

impl Mailable for OrderShipped {
    fn build(&self) -> laravel::Result<Message> {
        let url = route!(orders::show, &self.order)?;

        Ok(Message::new()
            .subject(format!("Order #{} has shipped", self.order.id))
            .view(view("mail.order-shipped", data! { order => self.order, url }))
            .tag("category", "shipping"))
    }
}
```

`Message` 是一个构建器，包含以下方法：

| 方法 | 作用 |
| --- | --- |
| `from` | 发件人，替代 `MAIL_FROM_ADDRESS`。 |
| `reply_to` | 回复要发往的地址。 |
| `to`, `cc`, `bcc` | 收件人，附加到发送时指定的收件人上。 |
| `subject` | 主题。 |
| `view` | HTML 正文，以及由同一视图生成的文本正文。 |
| `html`, `text` | 单独的 HTML 或纯文本正文，来自 `View` 或字符串。 |
| `attach` | 一个[附件](#attachments)。 |
| `embed` | 一张[内联图片](#inline-images)。 |
| `header` | 自定义头，例如 `List-Unsubscribe`。 |
| `tag` | 提供商随邮件存储的名称和值，用于过滤和 webhook。 |
| `with` | 针对某个提供商的选项，例如 [Resend 模板](#transport-options)。 |

`build` 借用 `&self`，这样[邮件伪造](#testing)可以在测试中保留 mailable 以进行断言。请按引用传递字段（例如 `.to(&self.user)` 和 `.text(&self.summary)`），需要时克隆所有权值（例如 `.attach(self.pdf.clone())`，因为 `Attachment` 会以很低的成本共享底层字节）。

由于 `Message` 本身实现了 `Mailable`，你可以在不定义专用结构体的情况下发送一次性的简单邮件：

```rust
use laravel::mail::{self, Message};

mail::to("ops@example.com")
    .send(Message::new().subject("Import finished").text("The nightly import finished."))
    .await?;
```

<a name="mail-views"></a>
## 邮件视图

邮件视图是存放在 `resources/views` 中的标准[视图](/rust/docs/views)。继承 `laravel::mail.message` 会把你的邮件包进 Laravel 默认的响应式布局，包括带品牌的页眉（显示你的 logo 或链接到 `APP_URL` 的 `APP_NAME`）和页脚。把邮件正文放进 `content` 块：

```html
<!-- resources/views/mail/order-shipped.html -->
{% extends "laravel::mail.message" %}
{% import "laravel::mail.components" as mail %}

{% block content %}
    <h1>Your order shipped</h1>
    <p>
        Thanks for shopping with us! We've packed up order #{{ order.id }} and handed it
        to the carrier.
    </p>
    <p>
        Use the tracking link below for the latest updates. It may take a few hours for
        the first scan to appear.
    </p>

    {% call mail.panel() %}
        <strong>Estimated delivery</strong><br>
        {{ order.eta }}
    {% endcall %}

    {{ mail.button("Track your order", url) }}
{% endblock %}
```

邮件视图渲染时没有当前请求，因此不会收到会话、验证错误或通过 `laravel::view::share` 共享的数据。

要在页眉中显示 logo，请把 `MAIL_LOGO_URL` 设置为公开 URL。请使用高 64 像素、最宽 400 像素的 PNG，因为 Gmail 和 Outlook 不显示 SVG 图片。

<a name="mail-components"></a>
### 邮件组件

![一封订单已发货邮件，包含预计送达日期范围和 Track your order 按钮](/rust/docs/0.x/images/mail-order-shipped.webp)

Laravel 内置的邮件组件为你的邮件提供干净、现代的设计，开箱即用且效果出色，适合大多数应用，让你不必再与邮件 HTML 和内联样式较劲。在每个使用它们的视图中，从 `laravel::mail.components` 导入[宏组件](/rust/docs/templates#components-with-macros)，如上面的示例所示：

| 组件 | 显示内容 |
| --- | --- |
| `mail.button(label, url, color="primary", align="left")` | 样式为按钮的链接：黑色；当 `color` 为 `"secondary"` 时为带边框的白色。`align` 还接受 `"center"` 和 `"right"` |
| `{% call mail.panel() %}..{% endcall %}` | 用来突出内容的盒子 |
| `{% call mail.table() %}..{% endcall %}` | HTML `<table>` 的包装器 |
| `{% call mail.subcopy() %}..{% endcall %}` | 正文下方的小字说明。放在 `subcopy` 块中 |
| `mail.header(name, url, logo=none)` | `laravel::mail.message` 显示的页眉行 |
| `{% call mail.footer() %}..{% endcall %}` | `laravel::mail.message` 显示的页脚行 |

`laravel::mail.message` 包含以下块：

| 块 | 内容 | 默认值 |
| --- | --- | --- |
| `content` | 邮件正文 | 空 |
| `subcopy` | 小字说明，例如按钮的 URL | 空 |
| `header` | 页眉行 | `mail.header(app_name, app_url, logo=mail_logo)` |
| `footer` | 页脚行 | `© {{ app_name }}. All rights reserved.` |
| `head` | `<head>` 中的额外标签 | 空 |

每个邮件视图都可以读取 `app_name`、`app_url` 和 `mail_logo`，它们分别来自 `APP_NAME`、`APP_URL` 和 `MAIL_LOGO_URL`。

<a name="plain-text-versions"></a>
### 纯文本版本

有些人以纯文本方式阅读邮件，而带有文本正文的邮件更容易获得垃圾邮件过滤器的信任。`view` 会为每封邮件生成文本正文：用简化后的组件标记渲染模板，再把该 HTML 转换为纯文本。上面的订单邮件会变成：

```text
Acme: https://acme.test

Your order shipped
==================

Order #42 is on its way.

    Arriving Friday

Track your order: https://acme.test/orders/42/track

© Acme. All rights reserved.
```

在第二次渲染期间，`mail_text` 变量为 true，因此你自己的视图可以省略在文本中没有意义的标记，例如 `{% if not mail_text %}<img src="..." alt="">{% endif %}`。如果你要自己编写文本正文，请把视图或字符串传给 `text`，或在派生的 mailable 上设置 `text` 选项。

<a name="customizing-the-layout"></a>
### 自定义布局

如果想让每封邮件使用相同的页脚、页眉或额外 CSS，请编写自己的基础视图。继承 `laravel::mail.message` 并覆盖它的块：

```html
<!-- resources/views/mail/base.html -->
{% extends "laravel::mail.message" %}
{% import "laravel::mail.components" as mail %}

{% block footer %}
    {% call mail.footer() %}
        Acme Inc. · <a href="{{ url('/settings/email') }}">Email preferences</a>
    {% endcall %}
{% endblock %}

{% block head %}
    <style>.content h1 { font-size: 20px; }</style>
{% endblock %}
```

然后继承你的基础视图，而不是 `laravel::mail.message`：

```html
<!-- resources/views/mail/order-shipped.html -->
{% extends "mail.base" %}
{% import "laravel::mail.components" as mail %}

{% block content %}
    <h1>Your order shipped</h1>

    {{ mail.button("Track your order", url) }}
{% endblock %}
```

生成的文本正文也会使用你的块。`head` 块中的 CSS 可以重新设置标题、段落、链接、列表和表格的样式。它无法更改组件的颜色，因为有些邮件客户端会忽略 `<style>` 块，所以组件使用内联样式。要更改这些样式，请[复制组件](#customizing-the-components)。

<a name="customizing-the-components"></a>
### 自定义组件

要更改组件或框架本身，请把框架的视图从它的 `resources/views/mail/` 目录复制到 `resources/views/vendor/laravel/mail/`，保持文件名不变，然后编辑你的副本。Laravel 会用你的副本替代它自己的：

| 框架视图 | 你的副本 |
| --- | --- |
| `laravel::mail.components` | `resources/views/vendor/laravel/mail/components.html` |
| `laravel::mail.message` | `resources/views/vendor/laravel/mail/message.html` |
| `laravel::mail.layout` | `resources/views/vendor/laravel/mail/layout.html` |

复制 `components.html` 会替换所有组件，因此请保留你未改动的组件。在组件中，`{% if mail_text %}` 决定文本渲染时使用的标记。

<a name="previewing-mail"></a>
### 预览邮件

设计邮件时，你可以直接在浏览器中预览，而不必发送。派生 `Mailable` 的结构体会自动实现 `IntoResponse`，因此开发路由可以直接返回 mailable：

```rust
use laravel::prelude::*;

pub async fn preview(order: Order) -> laravel::Result<OrderShipped> {
    OrderShipped::new(order)
}
```

`Message` 和 `Email` 也实现了 `IntoResponse`。对于手动实现 `Mailable` 的 mailable（没有 `#[derive(Mailable)]`），请把它传给 `mail::render`，并返回渲染后的 `Email`：

```rust
use laravel::mail::{self, Email};
use laravel::prelude::*;

pub async fn preview(order: Order) -> laravel::Result<Email> {
    mail::render(OrderShipped::new(order)?)
}
```

两者都会在邮件有 HTML 正文时渲染 HTML，对于纯文本邮件则回退到纯文本正文。

<a name="sending-mail"></a>
## 发送邮件

要发送 mailable，用 `mail::to` 指定收件人，然后调用 `queue`、`send` 或 `send_background`。大多数处理器应使用 `queue` 排队邮件，这样 HTTP 响应不必等待邮件提供商，队列工作进程也能重试临时故障：

```rust
use laravel::mail;
use laravel::prelude::*;

use crate::mail::OrderShipped;
use crate::models::Order;

pub async fn ship(Params(id): Params<i64>) -> laravel::Result<Redirect> {
    let order = Order::query().with(Order::user).find_or_fail(id).await?;

    // 发货……

    mail::to(&order.user).queue(OrderShipped::new(order)?).await?;

    Ok(Redirect::back())
}
```

发送会取得 mailable 的所有权。如果发送后还要继续使用某个值，请给 mailable 一个克隆，例如 `OrderShipped::new(order.clone())?`。

三种投递方式都会在返回前立即渲染并校验邮件，因此模板错误或无效地址会在调用点暴露，而不会到达你的邮件提供商：

- **`queue`** 把渲染好的邮件推入你的[队列](#queueing-mail)，立即返回，由队列工作进程投递，并带有能跨崩溃和部署的自动重试。
- **`send`** 同步投递邮件并等待提供商的响应，这在控制台命令或已处理重试的后台任务中很有用：

```rust
mail::to(&order.user).send(OrderShipped::new(order)?).await?;
```

- **`send_background`** 派生一个进程内任务来投递邮件，无需等待提供商，也不需要队列工作进程，但它不会重试，也无法在重启后存活。

如果 mailable 已用 `#[mail(to)]` 定义了收件人，你可以完全跳过 `mail::to`，直接把 mailable 传给 `mail::queue`、`mail::send` 或 `mail::send_background`：

```rust
mail::queue(InvoicePaid { user, total, pdf }).await?;
```

<a name="recipients"></a>
### 收件人

`to`、`cc` 和 `bcc` 接受 `&str`、`String`、`(email, name)` 元组、`Address`，或它们的数组、`Vec`、切片。要直接发给你的用户，只需实现一次 `From<&User> for Address`，例如在 `src/models/user.rs` 中：

```rust
use laravel::mail::Address;

impl From<&User> for Address {
    fn from(user: &User) -> Self {
        Address::new(&user.email).with_name(&user.name)
    }
}
```

实现之后，你就可以把 `&User`（以及已加载的关联数据，如 `&order.user` 或 `&team.members`、纯邮箱字符串、`(email, name)` 元组，或它们的集合）传给 `to`、`cc` 和 `bcc`：

```rust
mail::to(&user);
mail::to(&order.user);
mail::to(("taylor@laravel.com", "Taylor Otwell"));
mail::to(["taylor@laravel.com", "james@laravel.com"]);
mail::to(&user).cc("sales@example.com").bcc("audit@example.com");
```

同样的转换也适用于 [`Authenticated<User>`](/rust/docs/authentication#retrieving-the-logged-in-user)，因此处理器可以直接发给已登录用户。例如，假设你的应用定义了 `Welcome` mailable：

```rust
use laravel::auth::Authenticated;

pub async fn resend_welcome(user: Authenticated<User>) -> laravel::Result<&'static str> {
    mail::to(&user).queue(Welcome).await?;

    Ok("We've sent the welcome email again.")
}
```

<a name="queueing-mail"></a>
### 排队邮件

`queue` 由[队列工作进程](/rust/docs/queues#running-the-worker)发送邮件，当提供商失败时会重试。在 await 之前，你可以延迟邮件并选择其任务去往何处。在上面的 `ship` 处理器中：

```rust
use laravel::time::ToSpan;

mail::to(&order.user)
    .queue(OrderShipped::new(order)?)
    .delay(10.minutes())
    .on_connection("redis")
    .on_queue("mail")
    .await?;
```

Laravel 在排队时就渲染邮件，并用应用密钥加密，因此密码重置链接和其他机密在队列中是安全的。与所有任务一样，邮件会等当前[数据库事务](/rust/docs/queues#database-transactions)提交，回滚则丢弃它。

邮件内容在排队时就已固定，因此延迟发送的邮件显示的是当时的数据。如果邮件必须显示发送时的数据，请分派自己的[任务](/rust/docs/queues)，由它加载数据并调用 `send`：

```rust
use laravel::mail;
use laravel::queue::{Queueable, job};

#[derive(Queueable)]
pub struct SendDeliveryUpdate {
    pub order_id: i64,
}

#[job]
impl SendDeliveryUpdate {
    async fn handle(self) -> laravel::Result<()> {
        let order = Order::query()
            .with(Order::user)
            .find_or_fail(self.order_id)
            .await?;

        mail::to(&order.user).send(OrderShipped::new(order)?).await?;

        Ok(())
    }
}
```

<a name="sending-in-the-background"></a>
### 在后台发送

如果你想在不等待邮件提供商、也不运行队列工作进程的情况下发送邮件，请调用 `send_background`。与 `send` 和 `queue` 不同，`send_background` 是同步的（无需 `.await`），因为它立即渲染邮件，并把投递交给进程内后台任务：

```rust
mail::to(&order.user).send_background(OrderShipped::new(order)?)?;
```

如果在数据库事务中调用，后台发送会等到事务提交后再投递邮件，任何投递错误都会自动报告。由于后台任务不会被持久化，失败时不会重试，也无法在进程重启或部署后存活，因此对于必须可靠投递的邮件，请使用 [`queue`](#queueing-mail)。

<a name="attachments"></a>
## 附件

要给派生的 mailable 添加附件，请添加一个用 `#[mail(attach)]` 注解的 `Attachment` 字段（或在[手动构建 `Message`](#building-the-message-yourself) 时链式调用 `.attach(..)`）：

```rust
use laravel::mail::{self, Attachment, Mailable};

#[derive(Mailable)]
#[mail(subject = "Invoice #{number}")]
pub struct InvoicePaid {
    pub number: i64,
    #[mail(attach)]
    pub invoice: Attachment,
    #[mail(attach)]
    pub terms: Attachment,
}

mail::to(&user)
    .queue(InvoicePaid {
        number,
        invoice: Attachment::from_bytes(pdf, format!("Invoice-{number}.pdf")),
        terms: Attachment::from_path("resources/terms.pdf"),
    })
    .await?;
```

一封邮件的附件总计最多 25 MiB。你可以在任何 `Attachment` 上链式调用 `.name(..)` 和 `.content_type(..)`，覆盖收件人看到的文件名和 MIME 类型（默认情况下，名称来自路径或 URL，MIME 类型由扩展名推断）。

#### 从磁盘或 URL 附加文件

使用 `Attachment::from_path` 附加随应用一起发布的文件（相对于应用基础路径），或使用 `Attachment::from_url` 通过 HTTPS 附加远程文件。两者都会在发送邮件时读取文件：

```rust
let terms = Attachment::from_path("resources/terms.pdf");

let guide = Attachment::from_url("https://acme.test/guides/onboarding.pdf")
    .name("Onboarding.pdf")
    .content_type("application/pdf");
```

#### 附加内存中的字节和上传文件

当你已经在内存中拥有文件内容时（例如生成的 `Vec<u8>` 或 `String`），请使用 `Attachment::from_bytes`；要附加[上传的文件](/rust/docs/requests#files)，例如已验证表单的 `receipt` 字段，请使用 `Attachment::from_upload`：

```rust
let invoice = Attachment::from_bytes(pdf, format!("Invoice-{number}.pdf"));

let receipt = Attachment::from_upload(&form.receipt).await?;
```

#### 从存储中附加文件

使用 `Attachment::from_storage`（针对默认[存储磁盘](/rust/docs/filesystem)）或 `Attachment::from_storage_disk`，附加存储在磁盘或 S3 上的文件。

`from_bytes` 和 `from_upload` 会把完整文件字节序列化进排队邮件的任务载荷，而存储附件只保存文件路径，并在工作进程发送邮件时读取文件。对于包含大文件的排队邮件，请先把上传内容存到共享磁盘，再用 `from_storage_disk` 附加：

```rust
use laravel::auth::Authenticated;
use laravel::http::UploadedFile;
use laravel::mail::{self, Attachment, Mailable};
use laravel::prelude::*;

#[derive(Mailable)]
pub struct ContractReceived {
    #[mail(attach)]
    pub contract: Attachment,
}

#[laravel::input]
#[validate(authenticated)]
pub struct StoreContract {
    #[validate(required, mimes("pdf"))]
    contract: UploadedFile,
}

pub async fn store(
    user: Authenticated<User>,
    Valid(form): Valid<StoreContract>,
) -> laravel::Result<Redirect> {
    let path = form.contract.store("mail-attachments").disk("s3").await?;

    mail::to(&user)
        .queue(ContractReceived {
            contract: Attachment::from_storage_disk("s3", path)
                .name("Contract.pdf"),
        })
        .await?;

    Ok(Redirect::back())
}
```

由于 `store` 会生成随机文件名，请链式调用 `.name(..)`，让收件人看到友好的文件名。确保文件在邮件及任何重试完成之前一直保留在磁盘上；可以用存储生命周期规则或[计划任务](/rust/docs/scheduling)清理旧附件。

<a name="inline-images"></a>
### 内联图片

要在邮件内部显示图片，而不是作为附件，请用 `embed` 把它嵌入到内容 ID 下。HTML 正文或邮件视图通过 `cid:` URL 显示它：

```rust
use laravel::mail::{Attachment, Message};

Message::new()
    .subject("Welcome to Acme")
    .embed("logo", Attachment::from_path("resources/images/logo.png"))
    .html(r#"<img src="cid:logo" alt="Acme"><p>Thanks for signing up.</p>"#)
```

<a name="tracing-and-logging"></a>
## 链路追踪与日志

Laravel 会在 `mail.render` 和 `mail.send` 两个 span 中[追踪](/rust/docs/tracing)每封邮件。这些 span 携带 mailable 的类型、邮件发送器和 ID，但不包含地址、主题或正文。排队邮件的任务会延续排队代码的追踪。每次成功发送还会在 `laravel::mail` 目标下写入一条 `debug` 日志，如[框架日志行](/rust/docs/logging#framework-log-lines)所述。

<a name="writing-a-transport"></a>
## 编写传输

要通过其他提供商投递邮件，请实现 `laravel::mail::Transport` trait。例如，下面这个 Postmark 传输使用 Laravel 的 [HTTP 客户端](/rust/docs/http-client)，因此你可以用 HTTP 伪造干净地测试它：

```rust
use laravel::http::client;
use laravel::mail::{Email, SentMessage, Transport};
use serde::Deserialize;
use serde_json::json;

pub struct PostmarkTransport {
    pub token: String,
}

#[derive(Deserialize)]
struct Accepted {
    #[serde(rename = "MessageID")]
    id: String,
}

impl Transport for PostmarkTransport {
    async fn send(&self, email: &Email) -> laravel::Result<SentMessage> {
        let to: Vec<String> = email.to().iter().map(ToString::to_string).collect();

        let accepted: Accepted = client::post("https://api.postmarkapp.com/email")
            .header("X-Postmark-Server-Token", &self.token)
            .json(json!({
                "From": email.from().to_string(),
                "To": to.join(","),
                "Subject": email.subject(),
                "HtmlBody": email.html(),
                "TextBody": email.text(),
            }))
            .ensure_successful()
            .await?
            .json()?;

        Ok(SentMessage::new(accepted.id))
    }
}
```

传输收到的是 Laravel 已经渲染并校验过的邮件。请从 `send` 返回提供商错误，让队列工作进程重试失败的投递。`ensure_successful` 返回的 `4xx` 响应（`408`、`409`、`429` 除外）会立即让邮件失败且不重试，因为重复请求只会得到同样的拒绝。

在 `src/app.rs` 中注册传输驱动并为它添加邮件发送器。驱动工厂在邮件发送器首次发送时惰性运行（如果你要把可复用的传输作为 crate 发布，请改在[服务提供者](/rust/docs/packages#service-providers)中注册）：

```rust
// src/app.rs
use laravel::Application;
use laravel::config::mail::MailerConfig;

pub struct PostmarkConfig {
    pub token: String,
}

Application::configure()
    .with_config(|config, env| {
        config.set(PostmarkConfig {
            token: env.get("POSTMARK_TOKEN").unwrap_or_default(),
        });

        config
            .mail
            .add_mailer("postmark", MailerConfig::custom("postmark"));
    })
    .with_services(|app| {
        app.mail().extend("postmark", async |app, _mailer| {
            let token = app.config().section::<PostmarkConfig>().token.clone();

            Ok(PostmarkTransport { token })
        });
    })
```

然后在 `.env` 中选择该邮件发送器并提供它的令牌：

```ini
MAIL_MAILER=postmark
POSTMARK_TOKEN=pm_123
```

自定义传输还可以通过实现 `TransportOption` 来定义提供商特有的选项（例如 Resend 的模板和主题）：

```rust
use laravel::mail::TransportOption;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
pub struct MessageStream(pub String);

impl TransportOption for MessageStream {
    const NAME: &'static str = "postmark.message_stream";
}
```

在构建 `Message` 时用 `with` 附加该选项，然后在传输的 `send` 方法中用 `email.option` 读取它：

```rust
// 构建消息时……
Message::new()
    .subject("Product updates")
    .view(view("mail.updates", data! {}))
    .with(MessageStream("broadcast".into()));

// 在 PostmarkTransport::send 中……
let stream = email
    .option::<MessageStream>()?
    .map(|option| option.0)
    .unwrap_or_else(|| "outbound".into());
```

<a name="testing"></a>
## 测试

测试发送邮件的代码时，你想知道它发送了什么邮件、发给了谁，而不想真的联系提供商。`mail::fake()` 会记录邮件而不发送。伪造会保存每个 mailable 及其渲染出的邮件，因此你的断言既能检查 mailable 的字段，也能检查视图。它还会读取用 `from_path` 或 `from_storage` 附加的每个文件，因此模板错误或缺失的附件会让测试失败，即使是你排队的邮件：

```rust
use laravel::mail;
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn shipping_an_order_emails_the_customer(app: Application) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor",
        email: "taylor@laravel.com",
        password: "password",
    })
    .await?;

    let order = create!(Order { user_id: user.id, total: 2500 }).await?;

    let mail = mail::fake();

    app.post(format!("/orders/{}/ship", order.id)).await.assert_redirect();

    mail.assert_queued_where::<OrderShipped>(|queued| {
        queued.mailable().order.id == order.id
            && queued.has_to("taylor@laravel.com")
    });

    Ok(())
}
```

`send` 和 `send_background` 计为已发送，`queue` 计为已排队：

| 方法 | 断言或返回 |
| --- | --- |
| `assert_sent::<T>()`, `assert_queued::<T>()` | 类型为 `T` 的 mailable 至少被发送或排队过一次 |
| `assert_sent_where::<T>(predicate)`, `assert_queued_where::<T>(predicate)` | 类型为 `T` 的已发送或已排队邮件匹配断言 |
| `assert_sent_times::<T>(count)`, `assert_queued_times::<T>(count)` | 类型为 `T` 的 mailable 恰好被发送或排队 `count` 次 |
| `assert_not_sent::<T>()` | 没有类型为 `T` 的 mailable 被发送或排队 |
| `assert_nothing_sent()` | 没有邮件被发送或排队 |
| `sent::<T>()`, `queued::<T>()` | 按顺序返回类型为 `T` 的每个已发送或已排队邮件及其 mailable |

传给 `assert_sent_where` 或 `assert_queued_where` 的断言函数会收到记录的邮件，它提供 `subject()`、`html()`、`text()`、`has_to`、`has_cc`、`has_bcc` 和 `mailable()`，用于检查渲染后的消息和原始 mailable 的字段：

```rust
mail.assert_sent_where::<OrderShipped>(|sent| {
    sent.has_to("taylor@laravel.com")
        && sent.has_cc("sales@example.com")
        && sent.subject() == "Your order has shipped"
        && sent.html().is_some_and(|html| html.contains("Track your order"))
        && sent.mailable().order.id == order.id
});
```

对于排队的邮件，断言函数还可以通过 `connection()`、`queue()` 和 `delay()` 验证配置的队列连接、队列名称和延迟：

```rust
mail.assert_queued_where::<OrderShipped>(|queued| {
    queued.connection() == "redis"
        && queued.queue() == "mail"
        && queued.delay() == 10.minutes()
});
```

要在不经过路由的情况下单独测试 mailable，请用 `mail::render` 渲染它并检查返回的 `Email`：

```rust
let email = mail::render(OrderShipped::new(order)?)?;

assert_eq!(email.subject(), "Your order has shipped");
assert!(email.text().unwrap().contains("Order #42 is on its way."));
```
