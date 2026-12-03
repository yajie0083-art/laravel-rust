# 广播

- [简介](#introduction)
- [配置](#configuration)
- [广播事件](#broadcasting-events)
    - [频道](#channels)
    - [载荷](#the-payload)
    - [自定义广播](#custom-broadcasts)
- [授权订阅](#authorizing-subscriptions)
- [接收广播](#receiving-broadcasts)
    - [安装 Echo](#installing-echo)
    - [监听事件](#listening-for-events)
    - [公开频道与存在频道](#public-and-presence-channels)
    - [客户端事件](#client-events)
    - [连接状态](#connection-status)
- [分发选项](#dispatch-options)
- [一次性广播](#one-off-broadcasts)
- [队列与事务](#delivery-and-transactions)
- [测试](#testing)

<a name="introduction"></a>
## 简介

在许多现代 Web 应用中，WebSocket 支撑着实时、自动更新的用户界面。当订单发货、部署完成或队友加入房间时，你的应用可以通过 WebSocket 连接把[事件](/rust/docs/events)广播到浏览器，而不必让页面轮询服务器来获取变化。

设想一位顾客在仓库打包其货物时一直开着订单页面。订单发货时，你的应用分发一个 `OrderShipped` 事件，它的监听器会发送包含运单号的邮件。借助广播，同一个事件也会到达顾客的浏览器，页面无需刷新就能显示运单号。

Laravel 把广播事件发布到 [Reverb](https://reverb.laravel.com) 服务器，由它维护用户的 WebSocket 连接。每个事件发布到一个或多个命名频道，每个页面使用 Laravel Echo 或 Inertia 的[实时 props](/rust/docs/inertia#live-props) 订阅它需要的频道。任何人都可以订阅公开频道。你的应用负责授权对私有频道和存在频道的订阅，其中存在频道还会告诉订阅者当前还有谁在订阅。

<a name="configuration"></a>
## 配置

`BROADCAST_CONNECTION` 环境变量控制 Laravel 如何发布广播：

| 连接 | 行为 |
| --- | --- |
| `reverb` | 把事件发布到 Reverb 服务器。 |
| `log` | 把每个广播的事件名、频道和载荷写入日志，而不是发布。新建应用在本地开发时使用它。 |
| `discard` | 丢弃所有广播，不记录日志。当 `BROADCAST_CONNECTION` 未设置或为空时选中。 |

要在你机器上的浏览器中接收广播事件，需要一个运行中的 Reverb 服务器。对于本地开发，Laravel 通过 `reverb` feature 提供了一个。请在 `Cargo.toml` 中为 `laravel-rust` 已启用的 features 加上 `reverb`：

```toml
[dependencies]
laravel-rust = { version = "0.1", features = ["database-postgres", "redis", "sqs", "reverb"] }
```

接下来，把 `BROADCAST_CONNECTION` 切换为 `reverb`，并在 `.env` 文件中选择凭据。本地 Reverb 服务器读取与 `reverb` 广播连接相同的 `REVERB_APP_ID`、`REVERB_APP_KEY` 和 `REVERB_APP_SECRET` 变量，因此像下面这样的值无需额外配置即可用于本地开发：

```ini
BROADCAST_CONNECTION=reverb
REVERB_APP_ID=my-app
REVERB_APP_KEY=my-key
REVERB_APP_SECRET=my-secret
REVERB_HOST=localhost
REVERB_PORT=8080
REVERB_SCHEME=http
```

`REVERB_APP_SECRET` 要留在服务器上。浏览器只需要应用的 key。

用 `reverb:start` 命令启动本地 Reverb 服务器：

```shell
laravel reverb:start
```

想进一步了解如何配置和运行本地服务器，请查看 [WebSocket 指南](/rust/docs/websockets)。在生产环境中，请使用 Laravel Cloud 托管的 [Reverb 服务器](https://laravel.com/cloud/docs/resources/websockets)，而不是运行 `reverb:start`。

Laravel 通过你的[队列](/rust/docs/queues)投递广播。要让事件在本地到达浏览器，你的应用、[队列工作进程](/rust/docs/queues#running-the-worker)和 `laravel reverb:start` 都需要运行。由于 `laravel dev` 会启动应用、队列工作进程和 Vite，请在 `laravel dev` 旁边另开一个终端运行 `laravel reverb:start`。你可以用 `BROADCAST_QUEUE_CONNECTION` 和 `BROADCAST_QUEUE` 选择专用队列连接或队列名，它们默认使用应用的默认队列连接和队列。如果某个广播需要不等待工作进程就到达浏览器，可以[立即发布](#delivery-and-transactions)。

<a name="broadcasting-events"></a>
## 广播事件

任何[事件](/rust/docs/events#defining-events)都可以通过在 `#[event(broadcast(..))]` 属性中列出频道来广播。例如，这个 `OrderShipped` 事件在其订单的私有频道上广播：

```rust
use laravel::event::Event;

#[derive(Event)]
#[event(broadcast(private = "orders.{order_id}"))]
pub struct OrderShipped {
    pub order_id: i64,
    pub tracking_number: String,
    pub(crate) internal_note: String,
}
```

像平常一样分发事件，例如在把订单标记为已发货的处理器中：

```rust
use crate::events::OrderShipped;

OrderShipped {
    order_id: 42,
    tracking_number: "TRACK-123".into(),
    internal_note: "Packed by warehouse B".into(),
}
.dispatch()
.await?;
```

这会把 `OrderShipped` 事件发布到 `private-orders.42` 频道，载荷中包含 `order_id` 和 `tracking_number`。为该事件注册的[监听器](/rust/docs/events#defining-listeners)仍会照常运行。

<a name="channels"></a>
### 频道

使用 `public`、`private` 或 `presence` 选择每个频道的可见性，并重复使用它们来在多个频道上广播。每个 `{field}` 占位符会被替换为事件上该字段的值，包括私有字段。[模型](/rust/docs/models)字段会按其路由键格式化，以便你的[频道授权回调](#authorizing-subscriptions)可以重新绑定该模型：

```rust
use laravel::event::Event;

use crate::models::Order;

#[derive(Event)]
#[event(broadcast(
    name = "order.shipped",
    private = "orders.{order}",
    private = "users.{user_id}",
    public = "shipping",
))]
pub struct OrderShipped {
    pub order: Order,
    pub user_id: i64,
}
```

对于用户特定或订单特定的更新，请使用私有频道，因为任何人都可以订阅公开频道。

默认情况下，事件以结构体名称广播，例如 `OrderShipped`。你可以用 `name` 选项覆盖它。在 Echo 中[监听事件](#listening-for-events)时，任何包含点号的自定义名称都要加上前导点，例如 `'.order.shipped'`。

<a name="the-payload"></a>
### 载荷

Laravel 从事件的 `pub` 字段构建广播载荷，并省略私有字段和 `pub(crate)` 字段。载荷中包含的每个 `pub` 字段都必须实现 `Serialize`。你也可以用属性重命名或排除单个 `pub` 字段：

```rust
use laravel::event::Event;

#[derive(Event)]
#[event(broadcast(private = "orders.{order_id}"))]
pub struct OrderShipped {
    pub order_id: i64,
    #[event(rename = "trackingNumber")]
    pub tracking_number: String,
    #[event(skip)]
    pub warehouse: String,
    pub(crate) internal_note: String,
}
```

在这个例子中，`order_id` 和 `trackingNumber` 会发送到浏览器，而 `warehouse` 和 `internal_note` 会被省略。

频道上的每个订阅者都会收到相同的载荷，因此只应包含每个已授权订阅者都有权查看的数据。

<a name="custom-broadcasts"></a>
### 自定义广播

当属性不够灵活时，例如需要自定义载荷结构，或只想在特定条件下广播，请用 `#[event(broadcast)]` 标记事件并实现 `Broadcast` trait。实现 `broadcast_on` 返回频道，可选地实现 `broadcast_with` 提供载荷、`broadcast_as` 提供事件名、`broadcast_when` 按条件跳过广播：

```rust
use laravel::broadcast::{Broadcast, Channel};
use laravel::event::Event;
use serde_json::{Value, json};

#[derive(Event)]
#[event(broadcast)]
pub struct OrderUpdated {
    pub order_id: i64,
    pub status: String,
    notify: bool,
}

impl Broadcast for OrderUpdated {
    fn broadcast_on(&self) -> laravel::Result<Vec<Channel>> {
        Ok(vec![Channel::private(format!("orders.{}", self.order_id))?])
    }

    fn broadcast_with(&self) -> laravel::Result<Value> {
        Ok(json!({ "id": self.order_id, "status": self.status }))
    }

    fn broadcast_when(&self) -> bool {
        self.notify
    }
}
```

`broadcast_with` 必须返回 JSON 对象。当 `broadcast_when` 返回 `false` 时，Laravel 会跳过广播，但仍会运行事件的监听器。要把更新后的值推送到 Inertia 的实时 props，请实现 `broadcast_props`，详见 [Inertia 指南](/rust/docs/inertia#broadcast-new-values)。

<a name="authorizing-subscriptions"></a>
## 授权订阅

在浏览器订阅私有频道或存在频道之前，Echo 会向你的应用发送授权请求，验证当前用户可以监听。新建应用在 `src/routes/channels.rs` 中注册频道，`src/app.rs` 把它传给 `routing.channels`，以便在 `POST /broadcasting/auth` 处理 Echo 的请求。每个频道把一个模式与一个授权回调配对，回调接受与[处理器](/rust/docs/handlers)相同的参数，例如 `Authenticated<User>`、`Auth<User>`、`Inject<T>`、`Params` 和模型。

例如，假设你的应用有一个 `Order` [模型](/rust/docs/models)，每个用户有一个 `team_id` 列。下面的频道定义允许已登录用户订阅自己的订单以及其团队的存在频道：

```rust
use laravel::broadcast::{Channels, Member};
use laravel::prelude::*;
use serde_json::json;

use crate::models::{Order, User};

pub fn routes(channel: &mut Channels) {
    channel.private("orders.{order}", order);
    channel.presence("teams.{team}", team);
}

async fn order(order: Order, user: Authenticated<User>) -> bool {
    order.user_id == user.id
}

async fn team(Params(team): Params<i64>, user: Authenticated<User>) -> laravel::Result<Option<Member>> {
    if user.team_id != team {
        return Ok(None);
    }

    Ok(Some(Member::new(
        user.id.to_string(),
        json!({ "id": user.id, "name": user.name }),
    )?))
}
```

提取 `Authenticated<User>` 会自动以 `403` 响应拒绝访客，既不调用你的回调，也不重定向到登录页。如果频道需要检查可选的认证状态，请提取 `Auth<User>`。

私有频道回调返回 `true` 授权订阅，返回 `false` 拒绝。存在频道回调返回 `Some(Member)`，其中成员数据对其他订阅者可见，或返回 `None` 拒绝订阅。只应包含频道上每个订阅者都有权查看的成员字段。

频道模式省略 `private-` 或 `presence-` 前缀，每个 `{parameter}` 匹配单个以点分隔的片段。浏览器无法订阅任何未注册的私有频道或存在频道。

回调像处理器一样绑定模型，按名称匹配每个[路由参数](/rust/docs/models#route-model-binding)，因此 `order: Order` 读取 `{order}`。与嵌套路由一样，`teams.{team}.orders.{order}` 把订单限定到该团队。如果没有匹配的行或参数解析失败，Laravel 会以 `403` 响应拒绝订阅，且不调用你的回调：

```rust
use laravel::broadcast::Channels;
use laravel::prelude::*;

use crate::models::{Order, Team, User};

pub fn routes(channel: &mut Channels) {
    channel.private("teams.{team}.orders.{order}", team_order);
}

async fn team_order(team: Team, order: Order, user: Authenticated<User>) -> bool {
    user.team_id == team.id && order.user_id == user.id
}
```

新建应用在 `src/routes/channels.rs` 中包含一个示例 `example-channel`，它返回 `true`；请用你自己的频道替换它。

> [!WARNING]
> 注册频道本身并不要求认证。如果回调不检查用户就返回 `true`，访客也能订阅。

<a name="receiving-broadcasts"></a>
## 接收广播

在浏览器中，[Laravel Echo](https://github.com/laravel/echo) 订阅频道并监听事件。Echo 提供 React hooks，可以与 Laravel 的 React 前端干净地集成。

如果页面只是在事件到达时重新加载或更新 Inertia props，请使用[实时 props](/rust/docs/inertia#live-props)，而不是手写 Echo 监听器。

<a name="installing-echo"></a>
### 安装 Echo

Reverb 使用 Pusher 协议，因此请把 Echo 的 React 包与 `laravel-echo`、`pusher-js` 一起安装：

```shell
npm install @laravel/echo-react laravel-echo pusher-js
```

Echo 从 Vite 的环境变量读取 Reverb 服务器的地址。应用的 `.env` 文件把这些值暴露给 Vite，以便浏览器可以连接（只共享应用的 key，绝不要共享 secret）：

```ini
VITE_REVERB_APP_KEY="${REVERB_APP_KEY}"
VITE_REVERB_HOST="${REVERB_HOST}"
VITE_REVERB_PORT="${REVERB_PORT}"
VITE_REVERB_SCHEME="${REVERB_SCHEME}"
```

接下来，在 `resources/js/app.tsx` 顶部配置一次 Echo：

```js
import { configureEcho } from '@laravel/echo-react';

configureEcho({
    broadcaster: 'reverb',
    namespace: false,
});
```

默认情况下，Echo 会给事件名加上 `App.Events` 前缀，而 Laravel Rust 的事件不使用这个前缀。设置 `namespace: false` 会禁用该前缀，这样你就可以用事件广播时的确切名称来监听，例如 `'OrderShipped'`。

最后，用 `npm run build` 重新构建资源，或者在本地开发期间运行 `laravel dev`。

<a name="listening-for-events"></a>
### 监听事件

在组件中调用 `useEcho`，传入频道名、事件名和回调。Echo 会自动授权私有频道订阅，并在组件卸载时离开频道：

```js
import { useEcho } from '@laravel/echo-react';

export function OrderStatus({ order }) {
    useEcho(`orders.${order.id}`, 'OrderShipped', (event) => {
        console.log(event.tracking_number);
    });

    // ...
}
```

回调接收事件的载荷。要监听同一频道上的多个事件，请传入事件名数组：

```js
useEcho(`orders.${order.id}`, ['OrderShipped', 'OrderCancelled'], (event) => {
    console.log(event.order_id);
});
```

在 TypeScript 中，传入类型参数来为事件载荷标注类型：

```ts
type OrderShippedPayload = {
    order_id: number;
    tracking_number: string;
};

useEcho<OrderShippedPayload>(`orders.${order.id}`, 'OrderShipped', (event) => {
    console.log(event.tracking_number);
});
```

`useEcho` 还返回用于暂停监听、恢复监听或提前离开频道的辅助函数：

```js
const { stopListening, listen, leaveChannel } = useEcho(
    `orders.${order.id}`,
    'OrderShipped',
    (event) => {
        console.log(event.tracking_number);
    },
);

// Stop listening without leaving the channel...
stopListening();

// Start listening again...
listen();

// Leave the channel...
leaveChannel();
```

> [!WARNING]
> 即使设置了 `namespace: false`，Echo 仍会把事件名中的点号转换成反斜杠。任何包含点号的事件名都要加上前导点，例如 `'.order.shipped'` 或 `'.export.progress'`，这样 Echo 才会按原样使用该名称。

<a name="public-and-presence-channels"></a>
### 公开频道与存在频道

`useEcho` 默认订阅私有频道。要订阅公开频道，请使用 `useEchoPublic`：

```js
import { useEchoPublic } from '@laravel/echo-react';

useEchoPublic('deploys', 'DeployFinished', (event) => {
    console.log(event.environment);
});
```

存在频道还会跟踪当前订阅者。用 `useEchoPresence` 订阅，然后给频道附加 `here`、`joining` 和 `leaving` 回调。`here` 接收已在场的成员列表，而 `joining` 和 `leaving` 在用户到达或离开时接收单个成员。每个成员对象与频道授权回调返回的 `Member` 载荷一致：

```js
import { useEffect, useState } from 'react';
import { useEchoPresence } from '@laravel/echo-react';

export function TeamMembers({ team }) {
    const [members, setMembers] = useState([]);
    const { channel } = useEchoPresence(`teams.${team.id}`);

    useEffect(() => {
        channel()
            ?.here((members) => setMembers(members))
            .joining((member) => setMembers((members) => [...members, member]))
            .leaving((member) =>
                setMembers((members) =>
                    members.filter((other) => other.id !== member.id),
                ),
            );
    }, [channel]);

    return members.map((member) => <span key={member.id}>{member.name}</span>);
}
```

<a name="client-events"></a>
### 客户端事件

有时浏览器需要直接通知其他浏览器而不经过应用服务器，例如显示「正在输入」指示。用 `whisper` 通过 Reverb 发送客户端事件，用 `listenForWhisper` 接收它们。客户端事件在私有频道和存在频道上有效：

```js
import { useEffect } from 'react';
import { useEchoPresence } from '@laravel/echo-react';

export function MessageBox({ team, user }) {
    const { channel } = useEchoPresence(`teams.${team.id}`);

    useEffect(() => {
        channel()?.listenForWhisper('typing', (event) => {
            console.log(`${event.name} is typing...`);
        });
    }, [channel]);

    const typing = () => channel()?.whisper('typing', { name: user.name });

    return <textarea onChange={typing} />;
}
```

<a name="connection-status"></a>
### 连接状态

要显示浏览器是否已连接到 Reverb，请调用 `useConnectionStatus`。它返回 `connected`、`connecting`、`reconnecting`、`disconnected` 或 `failed`：

```js
import { useConnectionStatus } from '@laravel/echo-react';

export function ConnectionIndicator() {
    const status = useConnectionStatus();

    return <div>Connection: {status}</div>;
}
```

<a name="dispatch-options"></a>
## 分发选项

通常，触发操作的浏览器已经反映了变化，不需要收到广播。要排除当前用户的浏览器标签页，请用 `broadcast::event` 分发事件并调用 `to_others`：

```rust
use laravel::broadcast;

use crate::events::OrderShipped;

broadcast::event(OrderShipped {
    order_id: 42,
    tracking_number: "TRACK-123".into(),
    internal_note: "Packed by warehouse B".into(),
})
.to_others()
.await?;
```

`to_others` 从请求的 `X-Socket-ID` 请求头读取 socket ID，只排除那个浏览器标签页，用户打开的其他标签页仍然保持订阅。如果请求不包含 socket ID，`to_others` 会向所有人广播。

要在每个 Inertia 请求（包括没有[实时 prop](/rust/docs/inertia#live-props) 的页面）中自动发送 `X-Socket-ID` 请求头，请在 `resources/js/app.tsx` 中与 `configureEcho` 一起注册 socket ID 解析器：

```js
import { socketId } from '@inertiajs/react';
import { configureEcho, echo } from '@laravel/echo-react';

configureEcho({
    broadcaster: 'reverb',
    namespace: false,
});

socketId.resolveUsing(() => echo().socketId());
```

使用 `fetch` 发起请求时，从 Echo 的 `useSocketId` hook 读取 socket ID，并放进 `X-Socket-ID` 请求头。在请求之外（例如在队列任务中），你可以用 `except_socket("123.456")` 直接排除特定 socket。

`broadcast::event` 像 `dispatch` 一样分发事件并运行其监听器，还提供以下额外选项：

| 方法 | 作用 |
| --- | --- |
| `to_others()` | 排除发送当前请求的浏览器标签页。 |
| `except_socket(id)` | 排除给定的 socket ID。 |
| `via(name)` | 通过指定的广播连接发布。 |
| `on_connection(name)`、`on_queue(name)` | 通过给定的队列连接或队列投递广播。 |

<a name="one-off-broadcasts"></a>
## 一次性广播

有些消息不值得单独定义一个事件结构体，例如长时间运行的导出任务的进度更新。你可以直接向频道发布事件名和载荷。例如，导出报表的任务可以用它的 `export_id` 广播进度：

```rust
use laravel::broadcast;
use serde_json::json;

broadcast::private(format!("exports.{export_id}"))
    .send("export.progress", json!({ "percent": 75 }))
    .await?;
```

`broadcast::public`、`broadcast::private` 和 `broadcast::presence` 接受不带前缀的频道名。`send` 像广播事件一样通过队列投递，而 `send_now` 立即发布。两者都支持所有[分发选项](#dispatch-options)。由于上面的事件名包含点号，在 Echo 中监听时要加上前导点：`'.export.progress'`。

一次性广播不会分发应用事件，因此不会有监听器运行。

<a name="delivery-and-transactions"></a>
## 队列与事务

分发广播事件时，Laravel 先准备频道和载荷，然后把一个 job 推入队列来发布它们。如果 Reverb 暂时不可达，该 job 会自动重试。如果 Reverb 拒绝广播（例如 `REVERB_APP_SECRET` 无效），该 job 会立即失败并带上 Reverb 的错误消息。在[数据库事务](/rust/docs/events#database-transactions)内，广播会等到事务提交，回滚则会丢弃它，因此浏览器绝不会收到已回滚数据的更新。

要绕过队列直接发布，请在 `broadcast` 属性中添加 `immediately`。分发时会立即发布，并直接返回任何 Reverb 错误。在事务内，广播仍会等待提交，而 `db::transaction` 会把任何发布失败作为 `AfterCommitError` 返回：

```rust
use laravel::event::Event;

#[derive(Event)]
#[event(broadcast(public = "orders", immediately))]
pub struct OrderShipped {
    pub order_id: i64,
}
```

大多数应用应让广播走队列，这样 Reverb 故障不会导致传入请求失败。只有当更新必须不等待队列工作进程就到达浏览器时，才使用 `immediately`。

<a name="testing"></a>
## 测试

在测试中调用 `broadcast::fake()`，把广播记录在内存中而不是发布它们。事件的监听器仍会照常运行：

```rust
use laravel::broadcast;
use laravel::testing::prelude::*;

use crate::events::OrderShipped;

#[laravel::test]
async fn shipping_an_order_broadcasts_it(_app: Application) -> laravel::Result<()> {
    let broadcasts = broadcast::fake();

    OrderShipped {
        order_id: 42,
        tracking_number: "TRACK-123".into(),
        internal_note: "Packed by warehouse B".into(),
    }
    .dispatch()
    .await?;

    broadcasts.assert_broadcasted_where::<OrderShipped>(|event| {
        event.channels == ["private-orders.42"]
            && event.payload["tracking_number"] == "TRACK-123"
            && event.payload.get("internal_note").is_none()
    });

    Ok(())
}
```

广播 fake 还提供 `assert_broadcasted`、`assert_broadcasted_times`、`assert_not_broadcasted` 和 `assert_nothing_broadcasted`。要检查一次性广播，请按事件名查找：

```rust
use serde_json::json;

let records = broadcasts.broadcast_named("export.progress");

assert_eq!(records[0].channels, ["private-exports.42"]);
assert_eq!(records[0].payload, json!({ "percent": 75 }));
```

[事件 fake](/rust/docs/events#testing-events) 会记录事件但不广播，因此测试广播时请单独使用 `broadcast::fake()`。
