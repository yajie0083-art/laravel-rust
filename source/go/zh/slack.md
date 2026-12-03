# Slack

- [简介](#introduction)
- [设置 Slack 应用](#setting-up-a-slack-app)
- [路由通知](#routing-notifications)
    - [发布到自己的工作区](#posting-to-your-own-workspace)
    - [发布到用户的工作区](#posting-to-your-users-workspaces)
- [编写消息](#writing-messages)
    - [文本与转义](#text-and-escaping)
    - [Block](#blocks)
    - [消息选项](#message-options)
    - [Slack 的限制](#slacks-limits)
- [按钮与菜单](#buttons-and-menus)
    - [接收交互](#receiving-interactions)
    - [编写动作](#writing-actions)
    - [菜单](#menus)
    - [回复用户](#replying-to-the-user)
- [测试](#testing)

<a name="introduction"></a>
## 简介

许多团队已经在 Slack 中关注部署、支付和运维告警，因此它是投递通知的天然场所。Laravel 可以把[通知](/go/docs/notifications)以 [Block Kit](https://docs.slack.dev/block-kit) 消息的形式发送到 Slack，其中包含 section、字段、图片和交互按钮，当有人点击按钮时会运行你的应用代码，例如从支付告警中给发票退款。

例如，假设你的应用有一个 `Team` 模型。下面这个通知在团队站点部署时提醒团队：

```go
// notifications/deployed.go
package notifications

import (
	"go.laravel.com/notification"
	"go.laravel.com/slack"

	"app/models"
)

type Deployed struct {
	Site   string
	Commit string
	URL    string
}

func (n Deployed) Messages(team *models.Team) (notification.Messages, error) {
	return notification.Messages{
		Channels: []any{slack.Message{
			Text: slack.Markdownf("%s was deployed", n.Site),
			Blocks: []slack.Block{
				slack.Header{Text: "Deployment finished"},
				slack.Section{Text: slack.Markdownf("Deployed `%s` to *%s*.", n.Commit, n.Site)},
				slack.Actions{Elements: []slack.Element{
					slack.Button{Label: "View deployment", URL: n.URL, Style: slack.Primary},
				}},
			},
		}},
	}, nil
}
```

在[设置好 Slack 应用](#setting-up-a-slack-app)并给团队一个 [Slack 路由](#routing-notifications)之后，用 `notification.Send(r, deployed, team)` 发送它。

<a name="setting-up-a-slack-app"></a>
## 设置 Slack 应用

在发送 Slack 消息之前，请创建一个 Slack 应用。该应用就是发布你消息的机器人，它的令牌放在 `SLACK_BOT_TOKEN` 中。要发布到你自己的工作区，例如给你团队的告警：

1. 打开 [Your Apps](https://api.slack.com/apps)，选择 **Create New App**，然后选择 **From scratch**。为应用命名并选择你的工作区。
2. 打开 **OAuth & Permissions**。在 **Bot Token Scopes** 下添加 `chat:write`。
3. 选择 **Install to Workspace**，然后选择 **Allow**。
4. 复制以 `xoxb-` 开头的 **Bot User OAuth Token**，填入 `SLACK_BOT_TOKEN`。
5. 在它发布到的每个频道中邀请该应用，方法是在频道中输入 `/invite @YourApp`。

要无需邀请就发布到任何公开频道，请再添加 `chat:write.public` 作用域。私有频道始终需要邀请。

当你的消息包含按钮或菜单时，还需要设置 `SLACK_SIGNING_SECRET` 以[接收交互](#receiving-interactions)。只发布到客户工作区的应用会为每个工作区存储一个令牌，并让 `SLACK_BOT_TOKEN` 保持未设置，正如[发布到用户的工作区](#posting-to-your-users-workspaces)所述。

<a name="routing-notifications"></a>
## 路由通知

可通知对象有一个 `SlackRoute` 方法，返回一个 `slack.Route`，说明它的 Slack 消息投递到哪里。

<a name="posting-to-your-own-workspace"></a>
### 发布到自己的工作区

假设你的 teams 表有一个 `slack_channel_id` 列，对于尚未选择频道的团队为空：

```go
// models/team.go
func (t Team) SlackRoute() slack.Route {
	return slack.Route{Channel: t.SlackChannelID}
}
```

当 `SlackRoute` 返回的路由既没有频道也没有 Webhook 时，例如这里尚未选择频道的团队，该可通知对象不会收到 Slack 消息。

路由的 `Channel` 接受频道 ID，例如 `C0123ABCDEF`，或名称，例如 `#ops`。优先使用 ID，因为即使有人重命名频道它们仍然有效。你可以在 Slack 中频道详情的底部找到频道 ID。用户 ID，例如 `U0123ABCDEF`，会在你打开 Slack 应用设置中 **App Home** 下的 **Messages Tab** 后，向该用户与你的应用之间的私信发布消息。

如果你不需要在应用运行期间选择频道，也不需要管理机器人令牌，可以改为设置路由的 `Webhook`，把通知路由到 Slack 的[传入 Webhook](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks)。这对于让客户把 Webhook URL 粘贴到他们的通知设置中很有用，也适合在不设置 `SLACK_BOT_TOKEN` 的情况下发布内部告警：

```go
// models/team.go
func (t Team) SlackRoute() slack.Route {
	return slack.Route{Webhook: t.SlackWebhookURL}
}
```

每个传入 Webhook 都绑定到在 Slack 中创建它时选择的频道，因此 Laravel 会把每条消息都发布到那个频道。与机器人令牌不同，传入 Webhook 无法发布到其他频道，也无法更改发送者的名称和图标。

<a name="posting-to-your-users-workspaces"></a>
### 发布到用户的工作区

一个要给客户发送通知的平台，例如在每个团队的频道中发送部署消息，需要把它的应用安装到每个客户的工作区中。每个客户通过 Slack 的 OAuth 流程添加你的应用，该流程会为你的应用提供他们工作区的机器人令牌。

<a name="distributing-your-app"></a>
#### 分发你的应用

1. 在你应用的设置中，打开 **OAuth & Permissions**。在 **Redirect URLs** 下添加你的回调 URL，例如 `https://example.com/slack/callback`。它必须使用 HTTPS。
2. 添加你的应用所需的机器人令牌作用域，例如 `chat:write` 和 `incoming-webhook`。使用 `incoming-webhook` 时，添加应用的人可在 Slack 的同意屏幕上选择一个频道。
3. 打开 **Manage Distribution** 并启用公开分发。此后其他工作区无需在 Slack Marketplace 中上架即可添加你的应用。
4. 从 **Basic Information** 中复制 **Client ID** 和 **Client Secret**，并把它们加到你的 `.env` 文件：

```ini
SLACK_CLIENT_ID=1234567890.1234567890
SLACK_CLIENT_SECRET=your-client-secret
```

Laravel 会为你读取这两个值，下一节中的 `slack` 函数会使用它们，因此你的应用不必自己传递它们。

<a name="adding-the-app-to-a-workspace"></a>
#### 把应用添加到工作区

有两个处理器负责添加应用：一个把客户送到 Slack，另一个接收 Slack 送回来的客户。第一个在[会话](/go/docs/session)中存储一个随机的 `state`，第二个检查它，这样其他网站就无法把它自己的工作区连接到你的客户的团队。

假设每个用户有一个 `team_id` 列，而你的 teams 表有一个 `slack_channel_id` 列和一个名为 `slack_bot_token` 的可为空 `text` 列。任何持有机器人令牌的人都能在客户的工作区中冒充你的应用发布消息，因此请[加密该列](/go/docs/encryption#encrypting-model-columns)：

```go
// models/team.go
type Team struct {
	ID             int64                    `json:"id"`
	Name           string                   `json:"name"`
	SlackChannelID string                   `json:"slack_channel_id"`
	SlackBotToken  *crypt.Encrypted[string] `json:"-"`
	CreatedAt      time.Time                `json:"created_at"`
	UpdatedAt      time.Time                `json:"updated_at"`
}
```

`slack.AuthorizeURL` 返回 Slack 同意屏幕的地址，其中包含你的客户端 ID、作用域和 state。客户允许应用后，`slack.Install` 用 Slack 送回给你的 code 换取工作区的机器人令牌和客户选择的频道。回调把两者都存储到团队上：

```go
// handlers/slackapp/slackapp.go
package slackapp

import (
	"crypto/rand"
	"net/http"

	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/slack"
	"go.laravel.com/web"

	"app/models"
)

func Connect(r *web.Request) *web.Response {
	state := rand.Text()

	r.Session().Put("slack.state", state)

	return web.Redirect(slack.AuthorizeURL(r, state, "chat:write", "incoming-webhook"))
}

func Callback(r *web.Request) *web.Response {
	var params struct {
		State string `json:"state"`
		Code  string `json:"code"`
	}
	if err := r.QueryInto(&params); err != nil {
		return web.Fail(err)
	}

	state, _ := r.Session().Pull[string]("slack.state")
	if state == "" || state != params.State {
		return web.Abort(http.StatusForbidden)
	}

	if params.Code == "" {
		return web.Abort(http.StatusBadRequest)
	}

	installation, err := slack.Install(r, params.Code)
	if err != nil {
		return web.Fail(err)
	}

	team, err := model.Find[models.Team](r, r.User[models.User]().TeamID)
	if err != nil {
		return web.Fail(err)
	}

	err = model.Update(r, &team, db.Values{
		"slack_channel_id": installation.Webhook.ChannelID,
		"slack_bot_token":  installation.BotToken,
	})
	if err != nil {
		return web.Fail(err)
	}

	return web.Redirect("/settings/notifications")
}
```

当客户取消时，Slack 会带着 `error` 查询参数而不是 `code` 把他们送回来，因此回调会以 `400` 响应。

在 `routes/web.go` 中为已认证用户注册这两个处理器，这样会话中间件才会生效：

```go
// routes/web.go
route.Middleware(auth.Authenticate{}).Group(func(route *routing.Router) {
	route.Get("/slack/connect", slackapp.Connect)
	route.Get("/slack/callback", slackapp.Callback)
})
```

然后在团队设置页面上用一个 **Add to Slack** 按钮链接到第一个路由：

```html
<a href="/slack/connect">Add to Slack</a>
```

<a name="routing-to-an-installation"></a>
#### 路由到某个安装

团队连接好他们的工作区后，请更新团队的 `SlackRoute` 方法，让它用该团队自己的机器人令牌而不是 `SLACK_BOT_TOKEN` 发布每条通知。因为 `SlackBotToken` 是 `crypt.Encrypted[string]`，Laravel 在加载模型时会解密它，因此你可以把它的 `Value` 作为路由的 `Token` 传入：

```go
// models/team.go
func (t Team) SlackRoute() slack.Route {
	if t.SlackBotToken == nil || t.SlackChannelID == "" {
		return slack.Route{}
	}

	return slack.Route{Channel: t.SlackChannelID, Token: t.SlackBotToken.Value}
}
```

尚未添加你应用的团队会得到一个空路由，因此该团队不会收到 Slack 消息。

团队常常希望以后把消息发到另一个频道，例如他们在你的设置页面上选择的频道。请改为把该频道的 ID 存入 `slack_channel_id`，并让团队用 `/invite @YourApp` 邀请你的应用加入该频道。当应用拥有 `chat:write.public` 作用域时，公开频道无需邀请。

<a name="writing-messages"></a>
## 编写消息

通知通过把 `slack.Message` 加到其 `Channels` 中来发布到 Slack。消息以其回退文本开头。Slack 会在桌面和移动通知中显示这段文本，并把它代替 block 提供给屏幕阅读器，因此请让它与你的 block 保持一致：

```go
message := slack.Message{Text: "Invoice #42 was paid by Taylor"}
```

<a name="text-and-escaping"></a>
### 文本与转义

Slack 会把 `&`、`<` 和 `>` 当作标记。例如，`<!channel>` 会通知整个频道，而 `<https://example.com|click>` 是一个链接。消息的文本、section 的文本以及 section 的字段都是 `slack.Markdown`，Laravel 会原样发送，因此你在代码中写的文本可以使用 Slack 的格式，例如 `*bold*`、`_italic_` 和 `` `code` ``。

来自其他任何地方的文本，例如客户的名字，必须转义，这样把自己命名为 `<!channel>` 的客户就无法通知你的整个频道。Go 不会把 `string` 变量放进 `slack.Markdown` 字段，因此请用以下函数构建 markdown：

| 函数 | 返回 |
| --- | --- |
| `slack.Markdownf("*%s* paid", name)` | 像 `fmt.Sprintf` 一样格式化 markdown，它会转义每个参数，除非参数是 `slack.Markdown` |
| `slack.Escape(text)` | 转义了 `&`、`<` 和 `>` 的文本 |
| `slack.Mention(userID)` | 会通知用户的提及，例如 `<@U0123ABCDEF>` |
| `slack.Link(url, label)` | 带转义标签的链接 |
| `slack.Date(t)` | 每个读者会以自己时区看到的日期和时间 |

用 `Markdownf` 组合它们，因为每个都已经是 `slack.Markdown`，所以 `Markdownf` 会原样保留它们：

```go
text := slack.Markdownf(
	"%s deployed %s at %s",
	slack.Mention("U0123ABCDEF"),
	slack.Link("https://forge.test", "forge.test"),
	slack.Date(date.Now(ctx)),
)
```

要发送自己的标记，例如 `<!here>`，请转换一个常量，例如 `slack.Markdown("<!here> The deploy failed.")`。绝不要转换用户写的文本。

<a name="blocks"></a>
### Block

![An invoice-paid Slack message with amount and plan fields, plus buttons to view the invoice and open billing](/go/docs/0.x/images/slack-invoice-paid.webp)

按从上到下的顺序把 [Block Kit 元素](https://docs.slack.dev/reference/block-kit/block-elements)列在消息的 `Blocks` 中：

```go
message := slack.Message{
	Text: "Invoice #42 was paid",
	Blocks: []slack.Block{
		slack.Header{Text: "Invoice paid"},
		slack.Section{
			Text: "Taylor paid invoice *#42*.",
			Fields: []slack.Field{
				{Label: "Amount", Value: "$1,200"},
				{Label: "Plan", Value: "Pro"},
			},
			Accessory: slack.Image{URL: "https://example.com/avatars/taylor.png", AltText: "Taylor"},
		},
		slack.Divider{},
		slack.Image{URL: "https://example.com/charts/revenue.png", AltText: "Revenue this month"},
		slack.Actions{Elements: []slack.Element{
			slack.Button{
				Label: "View invoice",
				URL:   "https://example.com/invoices/42",
				Style: slack.Primary,
			},
			slack.Button{Label: "Billing", URL: "https://example.com/billing"},
		}},
		slack.Context{Elements: []slack.ContextElement{slack.Markdown("Sent by Example")}},
	},
}
```

| Block | 添加内容 |
| --- | --- |
| `slack.Header` | 大号、加粗的纯文本 |
| `slack.Section` | Markdown 文本，最多十个双列字段，以及一个 accessory（按钮、菜单或图片） |
| `slack.Divider` | block 之间的分隔线 |
| `slack.Image` | 一张图片 |
| `slack.Actions` | 并排的按钮和菜单 |
| `slack.Context` | 小号文本和图片，例如 `slack.Markdown("Deployed by Taylor")` 旁边的 `slack.Image` |
| `slack.JSONBlock` | 任何 block，以 Slack 的 JSON 书写，用于这里没有对应类型的 block，例如 `rich_text` |

带 `URL` 的 `slack.Button` 会打开该 URL，带 `Action` 的会运行一个[交互动作](#writing-actions)。设置 `Style: slack.Primary` 为绿色按钮，或 `slack.Danger` 为红色按钮，设置 `Confirm: &slack.Confirm{Text: "Refund $1,200?"}` 以在动作运行前要求确认。

> [!NOTE]
> 要在设计时检查消息的布局，请打印 `message.BuilderURL()` 返回的链接，它会打开预加载了你 block 的 Slack Block Kit Builder。

<a name="message-options"></a>
### 消息选项

除了 block，消息还有用于线程和链接预览的字段：把 `Thread` 设置为某条消息的时间戳以在其线程中回复，把 `ReplyBroadcast` 设置为同时在频道中显示该回复，以及用 `HideLinkPreviews` 或 `HideMediaPreviews` 关闭 Slack 的自动预览。

要以另一个名称或图标发布消息，例如一个带火箭的 "Deploy bot"，请设置 `Username` 以及 `IconEmoji` 或 `IconURL`。这些字段需要 `chat:write.customize` 作用域，而 Webhook 会忽略它们：

```go
message := slack.Message{
	Text:             "Deploy finished.",
	Thread:           "1700000000.000100",
	HideLinkPreviews: true,
	Username:         "Deploy bot",
	IconEmoji:        ":rocket:",
}
```

<a name="slacks-limits"></a>
### Slack 的限制

Slack 会拒绝超出其 Block Kit 限制的消息，例如每条消息 50 个 block、section 文本 3,000 个字符、按钮标签 75 个字符。Laravel 在通知构建每条消息时、发送任何内容之前就按这些限制检查它，因此超出限制的消息会在你的测试中失败，而不是只在生产环境中失败。

当 Slack 因其他原因拒收消息时，发送会以 Slack 的错误失败，例如 `channel_not_found` 或 `not_in_channel`。

<a name="buttons-and-menus"></a>
## 按钮与菜单

有些消息需要响应，例如带 **Refund** 按钮的支付告警，或带设置优先级菜单的事件。当有人点击按钮或从菜单中选择时，Slack 会向你的应用发送请求。Laravel 会检查该请求由 Slack 签名，然后运行按钮的动作，动作可以更新消息或回复点击的人。

<a name="receiving-interactions"></a>
### 接收交互

只有当你的消息包含带 `Action` 的按钮或菜单时，才需要交互端点。如果你只发送单向通知或带 `URL` 的按钮，可以跳过这个设置。

1. 在 `routes/api.go` 中挂载 `slack.Interactions`，该文件中的路由会跳过 CSRF 防护：

    ```go
    // routes/api.go
    route.Handle("POST /slack/interactions", slack.Interactions{})
    ```

2. 在你应用的设置中，打开 **Interactivity & Shortcuts** 并开启 **Interactivity**。把 **Request URL** 设置为该路由的 URL，例如 `https://example.com/api/slack/interactions`。如果启用了 **Socket Mode**，请先在 **Settings** 下关闭它，因为 `slack.Interactions` 通过 HTTP 接收请求。
3. 从 **Basic Information** 复制 **Signing Secret**，填入 `SLACK_SIGNING_SECRET`。

Slack 期望在三秒内收到响应，因此 `slack.Interactions` 会把每个动作排队并立即响应。[运行队列工作进程](/go/docs/queues#running-the-worker)，或在开发环境中设置 `QUEUE_CONNECTION=sync`，在请求期间运行动作。

<a name="writing-actions"></a>
### 编写动作

动作是一个类型，它的字段就是它的数据。它的 `Handle` 方法接收 `ctx` 和一个 `*slack.Interaction`。你可以把动作定义在渲染其按钮的通知旁边，或者随着应用增长，把动作集中到一个 `actions` 包中。

例如，假设你的 users 表有 `slack_id` 和 `is_admin` 列，而你的 invoices 表有一个可为空的 `refunded_at` 列。下面这个动作在管理员点击按钮时给发票退款：

```go
// actions/refund.go
package actions

import (
	"context"
	"database/sql"
	"errors"

	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/slack"

	"app/models"
)

type Refund struct {
	InvoiceID int64 `json:"invoice_id"`
}

func (a Refund) Handle(ctx context.Context, interaction *slack.Interaction) error {
	user, err := model.Query[models.User]().Where("slack_id", "=", interaction.UserID).First(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		return interaction.Reply(ctx, slack.Message{
			Text: "Connect your Slack account to refund invoices.",
		})
	}
	if err != nil {
		return err
	}

	if !user.IsAdmin {
		return interaction.Reply(ctx, slack.Message{Text: "Only admins can refund invoices."})
	}

	_, err = db.Table("invoices").
		Where("id", "=", a.InvoiceID).
		Update(ctx, db.Values{"refunded_at": date.Now(ctx)})
	if err != nil {
		return err
	}

	text := slack.Markdownf("Invoice #%d refunded by %s", a.InvoiceID, slack.Mention(interaction.UserID))

	return interaction.Update(ctx, slack.Message{Text: text})
}
```

在 `bootstrap/app.go` 的应用选项中列出每个动作类型的一个值，这样当 Slack 把动作送回时，队列工作进程能够找到它。点击一个未列出的动作类型不会有任何效果：

```go
SlackActions: []slack.Action{actions.Refund{}},
```

把动作放进按钮，Slack 会在每次点击时把它送回：

```go
slack.Button{
	Label:   "Refund",
	Action:  actions.Refund{InvoiceID: 42},
	Style:   slack.Danger,
	Confirm: &slack.Confirm{Text: "Refund $1,200?"},
}
```

`Handle` 返回一个 `error`，它会让该动作的任务失败，就像错误让任何其他任务失败一样。

消息会把动作的字段以 JSON 存储，因此请只保留 ID，并在 `Handle` 中加载其余内容。由于 Slack 会对每个请求签名，没有人能更改这些字段，但任何能看到消息的人都可以点击按钮。请始终在 `Handle` 中检查点击的人是否有权执行该动作，正如上面的 `Refund` 所做的那样。

由于动作以[队列任务](/go/docs/queues)运行，动作可以拥有与[其他任务](/go/docs/queues#job-options)相同的 `JobOptions` 方法，例如给它自己的队列和几次尝试：

```go
func (Refund) JobOptions() queue.Options {
	return queue.Options{Queue: "slack", Tries: 3}
}
```

Slack 还会在每次点击时把动作的名称送回。默认情况下，名称是类型的包路径和名称，例如 `app/actions.Refund`，因此移动或重命名该类型会破坏你已发送消息中的按钮。在重命名动作之前，请给它一个返回旧名称的 `ActionName` 方法。例如，如果你把 `Refund` 重命名为 `IssueRefund`：

```go
func (IssueRefund) ActionName() string { return "app/actions.Refund" }
```

> [!NOTE]
> 要填充用户的 `slack_id`，大多数应用要么用 Slack 的 [`users.lookupByEmail`](https://docs.slack.dev/reference/methods/users.lookupByEmail) Web API 方法按邮箱查找它（该方法需要 `users:read.email` 机器人作用域）并把 ID 存到用户上，要么在用户通过 OAuth 连接 Slack 账号时存储它。

<a name="menus"></a>
### 菜单

你可以在 `Actions` block 中添加菜单，或把它作为 section 的 `Accessory` 附加在 section 文本旁边。

`slack.Select` 显示最多 100 个选项的下拉菜单，每个选项带一个相同类型的动作，选择某个选项就会运行其动作。例如，假设你的应用定义了一个带 `IncidentID` 和 `Level` 的 `SetPriority` 动作：

```go
priority := slack.Select{Placeholder: "Set priority", Options: []slack.Option{
	{Label: "Low", Action: actions.SetPriority{IncidentID: 7, Level: "low"}},
	{Label: "High", Action: actions.SetPriority{IncidentID: 7, Level: "high"}},
}}

message := slack.Message{
	Text:   "Incident #7 opened",
	Blocks: []slack.Block{slack.Actions{Elements: []slack.Element{priority}}},
}
```

当你想要一个紧凑的 "⋯" 按钮而不是完整下拉菜单时，请使用最多五个选项的 `slack.Overflow`。它很适合与 section 的 `Accessory` 搭配用于次要动作：

```go
menu := slack.Overflow{Options: []slack.Option{
	{Label: "Acknowledge", Action: actions.ManageIncident{IncidentID: 7, Status: "acknowledged"}},
	{Label: "Close", Action: actions.ManageIncident{IncidentID: 7, Status: "closed"}},
}}

section := slack.Section{Text: "Incident *#7*: API latency spike", Accessory: menu}
```

要让某人从工作区的用户中选择，请使用 `slack.UsersSelect` 并指定要运行的动作：

```go
assign := slack.UsersSelect{
	Placeholder: "Assign to...",
	Action:      actions.AssignIncident{IncidentID: 7},
}
```

在动作的 `Handle` 方法中，从 `interaction.SelectedUser` 读取所选用户的 Slack ID：

```go
if slackUserID := interaction.SelectedUser; slackUserID != "" {
	// Assign the incident...
}
```

类似地，`slack.ConversationsSelect` 让某人从工作区中选择一个频道或会话，`interaction.SelectedConversation` 在 `Handle` 中保存所选会话的 ID：

```go
forward := slack.ConversationsSelect{
	Placeholder: "Forward to channel...",
	Action:      actions.ForwardIncident{IncidentID: 7},
}
```

<a name="replying-to-the-user"></a>
### 回复用户

`*slack.Interaction` 通过 Slack 随每次点击发送的响应 URL 进行响应，因此它不需要机器人令牌。

要发送一条只有点击按钮或菜单的人才能看到的消息，请调用 `Reply`：

```go
err := interaction.Reply(ctx, slack.Message{Text: "Only admins can refund invoices."})
```

要替换包含按钮或菜单的消息，请调用 `Update`。`Reply` 和 `Update` 都接收一个 `slack.Message`，因此响应也可以包含 block：

```go
err := interaction.Update(ctx, slack.Message{
	Text:   "Invoice #42 refunded",
	Blocks: []slack.Block{slack.Section{Text: "Invoice *#42* has been refunded."}},
})
```

要完全删除该消息，请调用 `Delete`：

```go
err := interaction.Delete(ctx)
```

Slack 允许在 30 分钟内对一次点击最多做出五次响应。超过之后，请改为发送通知。

<a name="testing"></a>
## 测试

在测试中，你可以检查 Slack 通知是否以预期内容发送，而无需发布到真实工作区。[通知伪造](/go/docs/notifications#testing)会与其他渠道一起记录 Slack 消息，`Message[slack.Message]()` 返回构建出的消息：

```go
package feature_test

import (
	"fmt"
	"strings"
	"testing"

	"go.laravel.com/model"
	"go.laravel.com/notificationtest"
	"go.laravel.com/slack"

	"app/models"
	"app/notifications"
	"app/tests"
)

func TestDeployingNotifiesTheTeam(t *testing.T) {
	client := tests.New(t)
	sent := notificationtest.New(client)

	team := &models.Team{Name: "Forge", SlackChannelID: "C0123ABCDEF"}
	if err := model.Create(client.Context(), team); err != nil {
		t.Fatal(err)
	}

	client.Post(fmt.Sprintf("/teams/%d/deployments", team.ID), nil).AssertOK()

	sent.AssertSentTo(team, func(deployed notificationtest.Sent[notifications.Deployed]) bool {
		message, ok := deployed.Message[slack.Message]()

		return ok && strings.Contains(string(message.Text), "was deployed")
	})
}
```

超出 [Slack 限制](#slacks-limits)的消息会让测试失败，就像它会真实发送失败一样。要检查 Slack 收到的 JSON，请改为伪造 [HTTP 客户端](/go/docs/http-client#testing)，并读取发往 `slack.com/api/chat.postMessage` 的请求体。

要测试动作，你可以用自己的 `Interaction` 调用它的 `Handle` 方法。`slacktest.Fake` 会记录动作的响应而不是把它发给 Slack，并把响应的 `Response` 字段设置为 `slack.Replied`、`slack.Updated` 或 `slack.Deleted`。例如，下面这个测试检查 [`Refund`](#writing-actions) 动作会拒绝非管理员用户：

```go
func TestOnlyAdminsCanRefundInvoices(t *testing.T) {
	client := tests.New(t)
	posts := slacktest.New(client)

	// Create a user who isn't an admin, with the Slack ID U0123ABCDEF...

	interaction := &slack.Interaction{UserID: "U0123ABCDEF", ChannelID: "C0123ABCDEF"}

	err := actions.Refund{InvoiceID: 42}.Handle(client.Context(), interaction)
	if err != nil {
		t.Fatal(err)
	}

	posts.AssertSent(func(post slack.Post) bool {
		return post.Response == slack.Replied && post.Message.Text == "Only admins can refund invoices."
	})
}
```
