# Slack

- [简介](#introduction)
- [设置 Slack 应用](#setting-up-a-slack-app)
- [路由通知](#routing-notifications)
    - [发布到你自己的工作区](#posting-to-your-own-workspace)
    - [发布到用户的工作区](#posting-to-your-users-workspaces)
- [编写消息](#writing-messages)
    - [文本与转义](#text-and-escaping)
    - [块](#blocks)
    - [消息选项](#message-options)
    - [Slack 的限制](#slacks-limits)
- [按钮与菜单](#buttons-and-menus)
    - [接收交互](#receiving-interactions)
    - [编写操作](#writing-actions)
    - [菜单](#menus)
    - [回复用户](#replying-to-the-user)
- [测试](#testing)

<a name="introduction"></a>
## 简介

许多团队已经在用 Slack 监控部署、付款和运维告警，因此它是投递通知的天然场所。Laravel 可以把[通知](/rust/docs/notifications)以 [Block Kit](https://docs.slack.dev/block-kit) 消息的形式发送到 Slack，消息中可以包含 section、字段、图片和交互按钮，而这些按钮可以直接触发应用代码，比如从一条付款告警中直接为发票退款。

例如，假设你的应用有一个 `Team` 模型。下面这条通知会在团队的站点完成部署时提醒他们：

```rust
use laravel::notification;
use laravel::slack::{self, Button, Message, Section};

pub struct Deployed {
    pub site: String,
    pub commit: String,
    pub url: String,
}

#[notification]
impl Deployed {
    fn slack(&self, _team: &Team) -> Message {
        Message::new(format!("{} was deployed", self.site))
            .header("Deployment finished")
            .section(Section::new(slack::markdown!(
                "Deployed `{}` to *{}*.",
                self.commit,
                self.site,
            )))
            .actions([Button::link("View deployment", &self.url).primary()])
    }
}
```

在你[设置好 Slack 应用](#setting-up-a-slack-app)并给团队指定 [Slack 路由](#routing-notifications)之后，通过 `notification::to(&team).send(deployed)` 发送它。

<a name="setting-up-a-slack-app"></a>
## 设置 Slack 应用

在发送 Slack 消息之前，先创建一个 Slack 应用。这个应用就是发布你的消息的机器人，它的令牌要放进 `SLACK_BOT_TOKEN`。要发布到你自己的工作区，比如给你的团队发告警：

1. 打开 [Your Apps](https://api.slack.com/apps)，选择 **Create New App**，然后选择 **From scratch**。为应用命名并选择你的工作区。
2. 打开 **OAuth & Permissions**。在 **Bot Token Scopes** 下添加 `chat:write`。
3. 选择 **Install to Workspace**，然后点击 **Allow**。
4. 复制以 `xoxb-` 开头的 **Bot User OAuth Token**，填入 `SLACK_BOT_TOKEN`。
5. 在它要发布消息的每个频道中输入 `/invite @YourApp`，把应用邀请进去。

要无需邀请就能向任意公开频道发布消息，请再添加 `chat:write.public` 权限范围。私有频道始终需要邀请。

当你的消息包含按钮或菜单时，还要为[接收交互](#receiving-interactions)配置 `SLACK_SIGNING_SECRET`。只向客户工作区发布消息的应用会保存每个工作区的令牌，并把 `SLACK_BOT_TOKEN` 留空；这类应用请按[发布到用户的工作区](#posting-to-your-users-workspaces)进行配置。

<a name="routing-notifications"></a>
## 路由通知

可通知对象实现 `ReceivesSlack`，以指定它们的 Slack 消息投递到哪里。

<a name="posting-to-your-own-workspace"></a>
### 发布到你自己的工作区

假设你的 teams 表有一个可为空的 `slack_channel_id` 列：

```rust
use laravel::notification::ReceivesSlack;
use laravel::slack::Route;

impl ReceivesSlack for Team {
    fn slack_route(&self) -> Option<Route> {
        self.slack_channel_id.as_deref().map(Route::channel)
    }
}
```

当 `slack_route` 返回 `None` 时——就像这里尚未选择频道的团队那样——该可通知对象不会收到 Slack 消息。

`Route::channel` 接受频道 ID（如 `C0123ABCDEF`）或名称（如 `#ops`）。优先使用 ID，因为即使有人重命名了频道，ID 仍然有效。你可以在 Slack 中频道详情底部找到频道 ID。传入用户 ID（如 `U0123ABCDEF`）会向该用户与你的应用之间的私信发送消息，前提是你已在 Slack 应用设置的 **App Home** 下启用 **Messages Tab**。

如果你不需要动态选择频道，也不想管理机器人令牌，可以用 `Route::webhook` 把通知路由到 Slack [传入 webhook](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks)。这对于让客户把 webhook URL 粘贴到通知设置中，或者在不配置 `SLACK_BOT_TOKEN` 的情况下发布内部告警很有用：

```rust
use laravel::notification::ReceivesSlack;
use laravel::slack::Route;

impl ReceivesSlack for Team {
    fn slack_route(&self) -> Option<Route> {
        self.slack_webhook_url.as_deref().map(Route::webhook)
    }
}
```

每个传入 webhook 都绑定到创建它时在 Slack 中选定的特定频道，因此 Laravel 会把每条消息直接发布到那个频道。与机器人令牌不同，传入 webhook 不能向任意频道发布消息，也不能自定义发送者的用户名和图标。

<a name="posting-to-your-users-workspaces"></a>
### 发布到用户的工作区

一个向客户发送通知的平台——比如把部署消息发到每个团队的频道——需要把自己的应用装进每个客户的工作区。每个客户通过 Slack 的 OAuth 流程添加你的应用，该流程会为你的应用发放对应工作区的机器人令牌。

<a name="distributing-your-app"></a>
#### 分发你的应用

1. 在应用设置中打开 **OAuth & Permissions**。在 **Redirect URLs** 下添加你的回调 URL，例如 `https://example.com/slack/callback`。它必须使用 HTTPS。
2. 添加应用需要的机器人令牌权限范围，例如 `chat:write` 和 `incoming-webhook`。使用 `incoming-webhook` 时，添加应用的人会在 Slack 的授权页面上选择一个频道。
3. 打开 **Manage Distribution** 并启用公开分发。这样其他工作区就能添加你的应用，而无需在 Slack Marketplace 上架。
4. 从 **Basic Information** 复制 **Client ID** 和 **Client Secret**，添加到 `.env` 文件：

```ini
SLACK_CLIENT_ID=1234567890.1234567890
SLACK_CLIENT_SECRET=your-client-secret
```

Laravel 会把这两个值读入你的 `slack` 配置，因此 `slack::authorize_url` 和 `slack::install` 会自动使用它们。

<a name="adding-the-app-to-a-workspace"></a>
#### 将应用添加到工作区

有两个处理器负责添加应用：一个把客户送到 Slack，另一个接收 Slack 送回来的客户。第一个在会话中保存一个随机的 `state`，第二个校验它，这样别的站点就无法把它自己的工作区连接到你的客户的团队。

假设每个用户都有 `team_id` 列，你的 `Team` 模型定义了一个可为空的 `slack_channel_id` 列，以及一个[加密的](/rust/docs/encryption#encrypting-model-columns) `slack_bot_token: Option<Encrypted<String>>` 列。`slack::authorize_url` 会用你的客户端 ID、请求的权限范围和 `state` 构建 Slack 的授权页面 URL。客户批准你的应用后，`slack::install` 会把 Slack 回传的 code 换成该工作区的机器人令牌以及客户选择的频道，回调再把两者保存到团队上：

```rust
use laravel::auth::Authenticated;
use laravel::model::update;
use laravel::prelude::*;
use laravel::slack;

pub async fn connect(session: Session) -> laravel::Result<Redirect> {
    let state = laravel::str::random(40);

    session.put("slack_state", &state);

    Ok(Redirect::to(slack::authorize_url(
        &state,
        ["chat:write", "incoming-webhook"],
    )?))
}

#[laravel::query]
pub struct Callback {
    code: String,
    state: String,
}

pub async fn callback(
    user: Authenticated<User>,
    session: Session,
    Query(Callback { code, state: sent }): Query<Callback>,
) -> laravel::Result<Redirect> {
    let state = session.pull::<String>("slack_state");
    laravel::abort_unless(state.as_deref() == Some(sent.as_str()), 403)?;

    let installation = slack::install(&code).await?;

    let mut team = Team::find_or_fail(user.team_id).await?;

    update!(team {
        slack_channel_id: installation.webhook.map(|webhook| webhook.channel_id),
        slack_bot_token: installation.bot_token,
    })
    .await?;

    Ok(Redirect::to("/settings/notifications"))
}
```

当客户取消时，Slack 会带着 `error` 查询参数而不是 `code` 把他们送回来，因此回调会响应 `400`。

把这两个处理器都注册到 `routes::web` 中供已认证用户使用，这样会话中间件才会生效。假设这些处理器位于 `http::handlers::slack_app`：

```rust
use laravel::auth::Authenticate;

pub fn routes(route: &mut Router) {
    route.middleware(Authenticate).group(|route| {
        route.get("/slack/connect", slack_app::connect);
        route.get("/slack/callback", slack_app::callback);
    });
}
```

然后在团队设置页面上用一个 **Add to Slack** 按钮链接到第一个路由：

```html
<a href="/slack/connect">Add to Slack</a>
```

<a name="routing-to-an-installation"></a>
#### 路由到安装实例

团队连接好工作区之后，请更新 `ReceivesSlack` 实现，让每条通知都用该团队自己的机器人令牌认证，而不是全局的 `SLACK_BOT_TOKEN`。因为 `slack_bot_token` 是 `Encrypted<String>` 列，Laravel 会在模型加载时自动解密，所以你可以直接把它传给 `.token(...)`：

```rust
use laravel::notification::ReceivesSlack;
use laravel::slack::Route;

impl ReceivesSlack for Team {
    fn slack_route(&self) -> Option<Route> {
        Some(
            Route::channel(self.slack_channel_id.as_deref()?)
                .token(self.slack_bot_token.as_ref()?.as_str()),
        )
    }
}
```

团队常常希望之后把消息发到另一个频道，比如他们在你的设置页面上选择的频道。请把那个频道的 ID 存进 `slack_channel_id`，并请团队用 `/invite @YourApp` 把你的应用邀请进该频道。如果应用拥有 `chat:write.public` 权限范围，公开频道就不需要邀请。

<a name="writing-messages"></a>
## 编写消息

通知的 `slack` 方法返回一个用回退文本初始化的 `slack::Message`。Slack 会在桌面端和移动端通知中显示这段文本，也会把它而不是块内容暴露给屏幕阅读器，所以请让它与块内容保持一致：

```rust
use laravel::slack::Message;

let message = Message::new("Invoice #42 was paid by Taylor");
```

<a name="text-and-escaping"></a>
### 文本与转义

Slack 会把 `&`、`<` 和 `>` 当作标记解析。例如，`<!channel>` 会提醒整个频道，`<https://example.com|click>` 是一个链接。Laravel 会转义你传给消息的每个字符串中的这些字符，因此一个把自己命名为 `<!channel>` 的客户无法提醒你的整个频道。Slack 的其他格式在字符串中仍然有效，比如 `*bold*`、`_italic_` 和 `` `code` ``。

要发送提及、链接和日期，请构建 `slack::Markdown`，Laravel 会原样发送它：

| 函数 | 返回 |
| --- | --- |
| `slack::markdown!("*{}* paid", name)` | 类似 `format!` 的 Markdown 格式，会转义插值参数，除非参数本身是 `Markdown` |
| `slack::mention(user_id)` | 会提醒用户的提及，如 `<@U0123ABCDEF>` |
| `slack::link(url, label)` | 带已转义标签的链接 |
| `slack::date(timestamp)` | 每个读者都会按自己时区看到的日期和时间 |
| `Markdown::raw(markup)` | 你自己编写的标记，例如 `<!here>` |

把它们和 `markdown!` 组合起来：

```rust
use laravel::slack;

let text = slack::markdown!(
    "{} deployed {} at {}",
    slack::mention("U0123ABCDEF"),
    slack::link("https://forge.test", "forge.test"),
    slack::date(laravel::now()),
);
```

绝不要把用户编写的文本传给 `Markdown::raw`。

<a name="blocks"></a>
### 块

![一条已付款的发票 Slack 消息，包含金额和套餐字段，以及查看发票和打开账单的按钮](/rust/docs/0.x/images/slack-invoice-paid.webp)

在 `Message` 上链式调用块方法，可以自上而下依次堆叠 [Block Kit 元素](https://docs.slack.dev/reference/block-kit/block-elements)：

```rust
use laravel::slack::{Button, Image, Message, Section};

let message = Message::new("Invoice #42 was paid")
    .header("Invoice paid")
    .section(
        Section::new("Taylor paid invoice *#42*.")
            .field("Amount", "$1,200")
            .field("Plan", "Pro")
            .accessory(Image::new("https://example.com/avatars/taylor.png", "Taylor")),
    )
    .divider()
    .image("https://example.com/charts/revenue.png", "Revenue this month")
    .actions([
        Button::link("View invoice", "https://example.com/invoices/42").primary(),
        Button::link("Billing", "https://example.com/billing"),
    ])
    .context(["Sent by Example"]);
```

| 方法 | 添加 |
| --- | --- |
| `header(text)` | 大号、加粗的纯文本 |
| `section(section)` | 一个 `Section`，或用于一个 section 的文本 |
| `divider()` | 块之间的分隔线 |
| `image(url, alt_text)` | 一张图片 |
| `actions(elements)` | 并排的按钮和菜单 |
| `context(elements)` | 小号文本和图片 |
| `block(block)` | 任意块，包括用于没有构建器的块的 `serde_json::Value`，例如 `rich_text` |

一个 `Section` 可以包含 Markdown 文本、最多十个两列字段，以及单个附件元素（按钮、菜单或图片）。`actions` 和 `context` 接受同类型元素组成的数组；混合元素类型时使用元组（例如 `.context((Image::new(avatar_url, "Taylor"), "Deployed by Taylor"))`）。

用 `Button::link(label, url)` 打开 URL，用 `Button::action(label, action)` 触发[交互操作](#writing-actions)。链式调用 `.primary()` 得到绿色按钮，`.danger()` 得到红色按钮，`.confirm("Refund $1,200?")` 则在触发操作前要求确认。

> [!NOTE]
> 设计消息时如果想查看它的布局，可以打印 `message.builder_url()`，它会打开预载了你的块的 Slack Block Kit Builder。

<a name="message-options"></a>
### 消息选项

除了块之外，`Message` 还支持用于线程和链接预览的选项：调用 `thread(ts)` 在现有线程内回复，`reply_broadcast()` 把回复同时回显到频道，`unfurl_links(false)` 或 `unfurl_media(false)` 关闭自动预览。

要用其他名称或图标发布消息，比如一个带火箭图标的「Deploy bot」，可以调用 `username(name)`、`icon_emoji(":rocket:")` 或 `icon_url(url)`。这些需要 `chat:write.customize` 权限范围，而 webhook 会忽略它们：

```rust
use laravel::slack::Message;

Message::new("Deploy finished.")
    .thread(&self.thread_ts)
    .unfurl_links(false)
    .username("Deploy bot")
    .icon_emoji(":rocket:")
```

<a name="slacks-limits"></a>
### Slack 的限制

Slack 会拒绝超出 Block Kit 限制的消息，例如每条消息 50 个块、section 文本 3,000 个字符、按钮标签 75 个字符。Laravel 会在发送任何内容之前按这些限制检查每条消息，因此超出限制的消息会在你的测试中失败，而不是只在生产环境才失败。

当 Slack 因其他原因拒绝消息时，发送会以 Slack 的错误失败，例如 `channel_not_found` 或 `not_in_channel`。

<a name="buttons-and-menus"></a>
## 按钮与菜单

有些消息需要对方回应，比如带 **Refund** 按钮的付款告警，或带设置优先级菜单的事件。当有人点击按钮或从菜单中选择时，Slack 会向你的应用发送请求。Laravel 会校验请求确实由 Slack 签名，然后运行按钮对应的操作，该操作可以更新消息或回复点击的人。

<a name="receiving-interactions"></a>
### 接收交互

只有当 Slack 消息包含交互操作按钮（`Button::action`）或菜单时，你才需要配置交互端点。如果你只发送单向通知或链接按钮（`Button::link`），可以跳过这部分设置。

1. 在 `routes::api` 中添加 `slack::interactions` 路由，该路由组会跳过 CSRF 防护：

    ```rust
    use laravel::slack;

    pub fn routes(route: &mut Router) {
        route.post("/slack/interactions", slack::interactions);
    }
    ```

2. 在应用设置中打开 **Interactivity & Shortcuts** 并开启 **Interactivity**。把 **Request URL** 设为该路由的 URL，例如 `https://example.com/api/slack/interactions`。如果启用了 **Socket Mode**，请先在 **Settings** 下关闭它，因为 `slack::interactions` 通过 HTTP 接收请求。
3. 从 **Basic Information** 复制 **Signing Secret**，填入 `SLACK_SIGNING_SECRET`。

Slack 期望在三秒内收到响应，因此 `slack::interactions` 会把每个操作加入队列并立即响应。[运行一个队列工作进程](/rust/docs/queues#running-the-worker)，或者在开发环境中设置 `QUEUE_CONNECTION=sync`，以便在请求期间同步执行操作。

<a name="writing-actions"></a>
### 编写操作

一个操作就是一个可序列化的结构体，在其 `impl` 上标注 `#[slack::action]`，并在其中定义异步的 `handle` 方法。只要操作的模块在 `src/lib.rs` 中声明过，Laravel 就会自动发现它们，因此你可以把操作直接放在渲染其按钮的通知旁边（例如 `src/notifications/` 中），也可以随着应用增长把它们归入专门的 `src/slack/` 模块。

例如，假设你的 users 表有可为空的 `slack_id` 和 `is_admin` 列，invoices 表有可为空的 `refunded_at` 列。下面这个操作会在管理员点击按钮时为发票退款：

```rust
use laravel::model::update;
use laravel::slack::{self, Interaction};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
pub struct Refund {
    pub invoice_id: i64,
}

#[slack::action]
impl Refund {
    async fn handle(self, interaction: &Interaction) -> laravel::Result<()> {
        let user = User::first_where(User::slack_id.eq(interaction.user_id())).await?;

        let Some(user) = user else {
            return interaction.reply("Connect your Slack account to refund invoices.").await;
        };

        if !user.is_admin {
            return interaction.reply("Only admins can refund invoices.").await;
        }

        let mut invoice = Invoice::find_or_fail(self.invoice_id).await?;

        update!(invoice { refunded_at: laravel::now() }).await?;

        let message = slack::markdown!(
            "Invoice #{} refunded by {}",
            self.invoice_id,
            slack::mention(interaction.user_id()),
        );

        interaction.update(message).await
    }
}
```

把操作放进按钮，Slack 就会在每次点击时把它送回：

```rust
use laravel::slack::Button;

Button::action("Refund", Refund { invoice_id: 42 }).danger().confirm("Refund $1,200?")
```

`handle` 接收 `self`，还可以接收 `&Interaction`、`Inject<T>` 服务和 `Section<T>` 配置节。它返回 `()` 或 `laravel::Result<()>`。

消息会存储操作的字段，所以字段应只保留 ID，其余内容在 `handle` 中加载。没人能篡改这些字段，因为 Slack 会为每个请求签名；但任何能看到消息的人都能点击按钮。因此在 `handle` 中一定要检查点击者是否有权执行该操作，就像上面的 `Refund` 那样。

由于操作以[队列任务](/rust/docs/queues)的形式运行，`#[slack::action]` 接受与 [`#[job]`](/rust/docs/queues#job-options) 相同的选项，例如 `queue`、`tries` 和稳定的 `name`：

```rust
#[slack::action(name = "refund", queue = "slack", tries = 3)]
impl Refund {
    async fn handle(self, interaction: &Interaction) -> laravel::Result<()> {
        // ...
    }
}
```

> [!NOTE]
> 要为某个用户填充 `slack_id`，大多数应用要么使用 Slack 的 [`users.lookupByEmail`](https://docs.slack.dev/reference/methods/users.lookupByEmail) Web API 方法按邮箱查找（这需要 `users:read.email` 机器人权限范围）并把 ID 缓存在用户上，要么在用户通过 OAuth 连接 Slack 账户时保存它。

<a name="menus"></a>
### 菜单

你可以在 `actions` 块中添加交互菜单，也可以用 `Section::accessory` 把一个菜单附加在 section 文本旁边。

`Select` 显示一个最多包含 100 个自定义选项的下拉菜单，选项绑定到同一类型的操作，选中某项时会分发该选项对应的操作。例如，假设你的应用定义了一个带 `incident_id` 和 `Level` 枚举的 `SetPriority` 操作：

```rust
use laravel::slack::{Message, Select};

let priority = Select::new("Set priority")
    .option("Low", SetPriority { incident_id: 7, level: Level::Low })
    .option("High", SetPriority { incident_id: 7, level: Level::High });

Message::new("Incident #7 opened").actions([priority])
```

当你想要一个紧凑的「⋯」按钮而不是完整下拉菜单时，可以使用最多五个选项的 `Overflow`。它很适合配合 `Section::accessory` 做次要操作：

```rust
use laravel::slack::{Overflow, Section};

let menu = Overflow::new()
    .option(
        "Acknowledge",
        ManageIncident { incident_id: 7, action: IncidentAction::Acknowledge },
    )
    .option("Close", ManageIncident { incident_id: 7, action: IncidentAction::Close });

Section::new("Incident *#7*: API latency spike").accessory(menu)
```

要让某人从工作区的用户中选择，使用 `UsersSelect` 并传入要分发的操作：

```rust
use laravel::slack::{Message, UsersSelect};

Message::new("Incident #7 opened").actions([
    UsersSelect::new("Assign to...", AssignIncident { incident_id: 7 }),
])
```

在操作的 `handle` 方法中，调用 `interaction.selected_user()` 读取所选用户的 Slack ID：

```rust
if let Some(slack_user_id) = interaction.selected_user() {
    // 分配这个事件……
}
```

类似地，`ConversationsSelect` 可以让某人从工作区中选择一个 Slack 频道或会话，`interaction.selected_conversation()` 会在 `handle` 中返回所选会话的 ID：

```rust
use laravel::slack::{ConversationsSelect, Message};

Message::new("Incident #7 opened").actions([
    ConversationsSelect::new("Forward to channel...", ForwardIncident { incident_id: 7 }),
])
```

<a name="replying-to-the-user"></a>
### 回复用户

`Interaction` 通过 Slack 随每个交互载荷附带的响应 URL 进行回复，因此不需要机器人令牌。

要发送只有点击按钮或菜单的人可见的临时消息，调用 `reply`：

```rust
interaction.reply("Only admins can refund invoices.").await?;
```

要替换包含按钮或菜单的原始消息，调用 `update`。`reply` 和 `update` 都接受纯文本、`slack::Markdown`，或带块的完整 `slack::Message`：

```rust
use laravel::slack::{Message, Section};

interaction
    .update(
        Message::new("Invoice #42 refunded")
            .section(Section::new("Invoice *#42* has been refunded.")),
    )
    .await?;
```

要完全删除原始消息，调用 `delete`：

```rust
interaction.delete().await?;
```

Slack 允许每次交互在 30 分钟内最多回复五次；超过这个时间窗口后，请改为发送普通通知。

<a name="testing"></a>
## 测试

在测试中，你可以验证 Slack 通知是否以预期内容发送，而无需发布到真实工作区。[通知伪造器](/rust/docs/notifications#testing)会把 Slack 消息和其他渠道一起记录下来，`message::<Slack>()` 返回构建出的消息：

```rust
use laravel::model::create;
use laravel::notification::{self, Slack};
use laravel::testing::prelude::*;

#[laravel::test]
async fn deploying_notifies_the_team(app: Application) -> laravel::Result<()> {
    let team = create!(Team { name: "Forge", slack_channel_id: "C0123ABCDEF" }).await?;

    let notifications = notification::fake();

    app.post(format!("/teams/{}/deployments", team.id)).await.assert_ok();

    notifications.assert_sent_to_where::<Deployed>(&team, |sent| {
        sent.message::<Slack>().is_some_and(|message| message.text().contains("was deployed"))
    });

    Ok(())
}
```

超出 [Slack 限制](#slacks-limits)的消息会让测试失败，就像真实发送会失败一样。要检查 Slack 收到的 JSON，请改为伪造 [HTTP 客户端](/rust/docs/http-client#testing)，然后读取发往 `slack.com/api/chat.postMessage` 的请求体。
