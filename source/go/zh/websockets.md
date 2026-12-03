# WebSocket

- [简介](#introduction)
    - [Pusher 协议](#the-pusher-protocol)
- [配置](#configuration)
    - [应用凭据](#application-credentials)
    - [服务器地址](#server-address)
    - [TLS](#tls)
    - [允许的来源](#allowed-origins)
    - [连接超时与限制](#connection-timeouts-and-limits)
    - [客户端事件](#client-events)
    - [速率限制](#rate-limiting)
    - [同时服务多个应用](#serving-multiple-applications)
- [运行服务器](#running-the-server)
    - [调试](#debugging)
- [生产环境](#production)

<a name="introduction"></a>
## 简介

Laravel 自带 Reverb，这是一个本地 WebSocket 服务器，让你可以在自己的机器上使用[广播](/go/docs/broadcasting)和 Laravel Echo 开发实时功能，而无需运行外部服务。

例如，在构建订单跟踪页面时，你可以让 Reverb 与应用一起启动，从处理器分发一个 `OrderShipped` 事件，然后看着更新通过本地 WebSocket 连接到达浏览器。

这个服务器用于本地开发。部署到生产环境时，请把凭据切换为 [Laravel Cloud](https://laravel.com/cloud) 上的托管 Reverb。要了解如何广播事件、授权私有频道和存在频道，以及在浏览器中用 Echo 订阅，请查看[广播指南](/go/docs/broadcasting)。

<a name="the-pusher-protocol"></a>
### Pusher 协议

Reverb 实现的是 Pusher 协议，而不是原始的 WebSocket 线路格式。因此，你无需自己实现消息分帧、重连处理或通道路由。Laravel Echo、`pusher-js` 以及任何其他兼容 Pusher 的客户端库都能在没有自定义适配器的情况下连接到 Reverb；从本地的 `reverb:start` 迁移到 [Laravel Cloud](https://laravel.com/cloud) 上的托管 Reverb 时，也只需更新环境变量。

该协议并不在单个 socket 之间直接传递消息，而是围绕命名频道和客户端事件来组织连接：

- **公开频道**允许任何已连接的客户端在无需授权的情况下订阅并接收广播事件，例如部署通知或实时比分。
- **私有频道**（`private-*`）把针对特定用户的更新（例如订单状态变化）限制在已授权的订阅者范围内。在 Laravel 中，你在 `routes/channels.go` 中用一个返回 `true` 或 `false` 的回调来[授权私有频道](/go/docs/broadcasting#authorizing-subscriptions)。
- **存在频道**（`presence-*`）建立在私有频道之上，会跟踪当前有哪些用户已订阅。Reverb 会向每个新订阅者发送当前的成员列表，并在成员加入或离开时通知其他订阅者。你在 `routes/channels.go` 中返回一个带有成员信息的 `*broadcast.Member` 来[授权存在频道](/go/docs/broadcasting#authorizing-subscriptions)，并用 Echo 的 [`useEchoPresence`](/go/docs/broadcasting#public-and-presence-channels) hook 跟踪谁在线。
- **缓存频道**（`cache-*`、`private-cache-*` 和 `presence-cache-*`）会记住发布到该频道的最新事件，并在新客户端订阅时立即重放它。
- **客户端事件**（`client-*`）让已订阅的浏览器可以直接通过 Reverb 向私有频道或存在频道上的其他订阅者发送消息，例如输入状态提示，而无需向你的应用发起 HTTP 请求。使用 Echo 的 [`whisper`](/go/docs/broadcasting#client-events) 辅助方法收发它们。

Reverb 不需要访问你的数据库或会话。当浏览器订阅私有频道或存在频道时，Echo 会向你的应用发起 `POST /broadcasting/auth` 请求，Laravel 会用 `REVERB_APP_SECRET` 对授权进行签名，以便 Reverb 直接验证。你的应用使用同一个密钥来签名把广播事件发布到 Reverb 的 HTTP 请求。

<a name="configuration"></a>
## 配置

Reverb 从 `.env` 文件的环境变量中读取服务器地址和应用设置。对于大多数本地环境，你只需要设置应用凭据，其他一切都可以保留默认值。

<a name="application-credentials"></a>
### 应用凭据

在浏览器或你的应用能够与 Reverb 通信之前，双方都需要匹配的应用凭据，以验证 WebSocket 连接和已签名的广播请求。请把 `REVERB_APP_ID`、`REVERB_APP_KEY` 和 `REVERB_APP_SECRET` 添加到 `.env` 文件：

```ini
REVERB_APP_ID=my-app-id
REVERB_APP_KEY=my-app-key
REVERB_APP_SECRET=my-app-secret
```

`reverb:start` 读取的正是 `reverb` [广播连接](/go/docs/broadcasting#configuration)使用的这三个变量，因此你的应用和本地 Reverb 服务器无需重复填写凭据就能保持一致。请在启动服务器之前设置好这三个值，否则 `reverb:start` 会报错退出。

`REVERB_APP_SECRET` 只保留在服务器上。浏览器只需要 `REVERB_APP_KEY`，你的 `.env` 文件会把它作为 `VITE_REVERB_APP_KEY` 暴露给 Vite。要了解如何启用 `BROADCAST_CONNECTION=reverb` 并在浏览器中配置 Echo，请查看[广播指南](/go/docs/broadcasting#installing-echo)。

<a name="server-address"></a>
### 服务器地址

默认情况下，Reverb 监听 `0.0.0.0` 和端口 `8080`，因此它接受所有网络接口上的连接。如果 `8080` 端口在你的机器上已被占用，或你只想绑定回环地址，请在 `.env` 文件中设置 `REVERB_SERVER_HOST` 和 `REVERB_SERVER_PORT`。

请把 `REVERB_SERVER_HOST`、`REVERB_SERVER_PORT` 与 `REVERB_HOST`、`REVERB_PORT` 区分开。`REVERB_SERVER_HOST` 和 `REVERB_SERVER_PORT` 告诉 `reverb:start` 绑定到哪个地址，而 `REVERB_HOST` 和 `REVERB_PORT` 告诉你的应用和浏览器连接到哪个地址。例如，Reverb 可以监听 `0.0.0.0:8080`，而你的应用和浏览器连接到 `localhost:8080`：

```ini
REVERB_SERVER_HOST=0.0.0.0
REVERB_SERVER_PORT=8080

REVERB_HOST=localhost
REVERB_PORT=8080
```

当本地环境需要时，你还可以在 `.env` 中配置两个可选的服务器设置：

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `REVERB_SERVER_PATH` | 空 | 为每个 Reverb 路由加上路径前缀，例如 `/reverb`，用于反向代理把子路径转发给 Reverb 的场景。 |
| `REVERB_MAX_REQUEST_SIZE` | `10000` | 设置 Reverb 接受的最大 HTTP API 请求体大小（字节）。更大的请求会收到 `413` 响应。 |

<a name="tls"></a>
### TLS

当你的本地应用通过 HTTPS 提供页面时，浏览器会阻止这些页面发起不安全的 `ws://` 连接。你可以在 `.env` 文件中把 `REVERB_SERVER_TLS_CERT` 指向一个 PEM 证书文件，让 `reverb:start` 直接提供 `wss://` 和 `https://`。

应用的 `reverb` 广播器信任操作系统的证书存储，因此由本地受信任的证书颁发机构签名的证书对浏览器和应用都有效。例如，你可以安装一个本地证书颁发机构，并用 [mkcert](https://github.com/FiloSottile/mkcert) 在应用根目录生成一个 `localhost` 证书：

```shell
mkcert -install
mkcert localhost
```

`mkcert localhost` 会创建 `localhost.pem` 和 `localhost-key.pem`。在 `.env` 中把 `REVERB_SERVER_TLS_CERT` 和 `REVERB_SERVER_TLS_KEY` 指向这两个文件，把 `REVERB_HOST` 设置为证书覆盖的主机名，并把 `REVERB_SCHEME` 设置为 `https`：

```ini
REVERB_SERVER_TLS_CERT=localhost.pem
REVERB_SERVER_TLS_KEY=localhost-key.pem

REVERB_HOST=localhost
REVERB_SCHEME=https
```

设置了 `REVERB_SCHEME=https` 后，Echo 会通过 `wss://` 连接，你的应用则通过 `https://` 发布广播。当设置了 `REVERB_SERVER_TLS_CERT` 时，`reverb:start` 会在其端口上只接受 TLS 连接，并在启动时打印 `Reverb running at wss://...`。

相对路径会基于应用的基础路径解析，证书文件可以在服务器证书之后附带中间证书。只有当私钥位于单独的文件中时，你才需要 `REVERB_SERVER_TLS_KEY`。未设置 `REVERB_SERVER_TLS_KEY` 时，`reverb:start` 会从证书文件中读取密钥。如果证书文件不含密钥，`reverb:start` 会报错退出，并提示你设置 `REVERB_SERVER_TLS_KEY`。

<a name="allowed-origins"></a>
### 允许的来源

默认情况下，Reverb 接受来自任何来源（`*`）的 WebSocket 连接。如果你希望在本地开发时采用更严格的来源规则，请把 `REVERB_APP_ALLOWED_ORIGINS` 设置为以逗号分隔的主机名列表：

```ini
REVERB_APP_ALLOWED_ORIGINS=localhost,*.myapp.test
```

Reverb 会把每个条目与浏览器 `Origin` 请求头的主机名进行比较，因此请列出主机名，而不是带协议或端口的完整 URL。`*` 通配符匹配主机名中的任意字符序列。例如，`*.myapp.test` 允许 `http://app.myapp.test:5173`，同时会拒绝 `https://myapp.test` 以及没有 `Origin` 请求头的连接。

<a name="connection-timeouts-and-limits"></a>
### 连接超时与限制

Reverb 会检查空闲连接是否仍然存活，并为每个应用限制消息大小和订阅数量。默认值适用于大多数本地开发场景，你可以在 `.env` 中覆盖其中任意一项：

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `REVERB_APP_PING_INTERVAL` | `60` | 连接可以保持静默多少秒后 Reverb 会向其发送 ping。如果连接再次静默同样长的时间，Reverb 会关闭它。 |
| `REVERB_APP_ACTIVITY_TIMEOUT` | `30` | 浏览器在多久没有收到 Reverb 的消息后会发送 ping（秒）。 |
| `REVERB_APP_MAX_MESSAGE_SIZE` | `10000` | 浏览器可以发送的最大 WebSocket 消息大小（字节）。 |
| `REVERB_APP_MAX_CONNECTIONS` | 无限制 | 该应用同时打开的 WebSocket 连接数上限。 |
| `REVERB_APP_MAX_CHANNELS_PER_CONNECTION` | `1000` | 单个浏览器连接可以同时订阅的频道数上限。 |

<a name="client-events"></a>
### 客户端事件

当浏览器用 Echo 的 `whisper` 方法发送[客户端事件](/go/docs/broadcasting#client-events)（例如输入状态提示）时，Reverb 会把这些 `client-` 事件直接转发给该频道上的其他订阅者。`REVERB_APP_ACCEPT_CLIENT_EVENTS_FROM` 变量控制哪些连接可以发送它们：

- `members`（默认）：只允许已订阅该频道的连接发送客户端事件。在存在频道上，Reverb 会附带发送者的存在 `user_id`，因此浏览器无法冒充其他成员。
- `all`：允许任何已打开的连接发送客户端事件，即使它并未订阅该频道。
- `none`：禁用客户端事件，并对每个事件回复一个错误。

例如，要为本地应用关闭客户端事件，请在 `.env` 中把该变量设置为 `none`：

```ini
REVERB_APP_ACCEPT_CLIENT_EVENTS_FROM=none
```

<a name="rate-limiting"></a>
### 速率限制

Reverb 可以限制每个浏览器连接在时间窗口内可以发送的消息数量。速率限制默认关闭，你可以在测试前端如何处理被限流的连接时在 `.env` 中开启它：

```ini
REVERB_APP_RATE_LIMITING_ENABLED=true
REVERB_APP_RATE_LIMIT_MAX_ATTEMPTS=60
REVERB_APP_RATE_LIMIT_DECAY_SECONDS=60
REVERB_APP_RATE_LIMIT_TERMINATE=false
```

每个时间窗口从连接发送第一条消息时开始，持续 `REVERB_APP_RATE_LIMIT_DECAY_SECONDS` 秒（默认 `60`）。在该窗口内，一个连接最多可以发送 `REVERB_APP_RATE_LIMIT_MAX_ATTEMPTS` 条消息（默认 `60`）。当连接超出限制时，Reverb 会回复一个速率限制错误，并默认保持连接打开。把 `REVERB_APP_RATE_LIMIT_TERMINATE=true` 设置为关闭连接。

<a name="serving-multiple-applications"></a>
### 同时服务多个应用

环境变量配置一个应用，这覆盖了大多数项目。当你在机器上同时开发两个应用（例如一个商店前台和一个管理后台）时，只要你在 `bootstrap/app.go` 的 `Configure` 函数中注册第二个应用，一个本地 Reverb 服务器就可以同时服务它们，如[配置指南](/go/docs/configuration#changing-laravels-configuration)所述。

当 `configure` 运行时，`cfg.Reverb` 已经持有来自 `.env` 的主应用。用 `config.NewReverbApp` 构建每个额外的 `config.ReverbApp`，按需调整字段，然后把它追加到 `cfg.Reverb.Apps`：

```go
// bootstrap/app.go
package bootstrap

import (
	laravel "go.laravel.com"
	"go.laravel.com/config"
)

func Options() laravel.Options {
	return laravel.Options{
		Configure: configure,
		// ...
	}
}

func configure(cfg *config.Config, env *config.Env) {
	admin := config.NewReverbApp(
		env.Require("ADMIN_REVERB_APP_ID"),
		env.Require("ADMIN_REVERB_APP_KEY"),
		env.Require("ADMIN_REVERB_APP_SECRET"),
	)
	admin.AllowedOrigins = []string{"admin.myapp.test"}
	admin.ClientEvents = config.ClientEventsFromNone

	cfg.Reverb.Apps = append(cfg.Reverb.Apps, admin)
}
```

<a name="running-the-server"></a>
## 运行服务器

在 `.env` 中设置好凭据后，使用 `reverb:start` 命令启动本地 Reverb 服务器：

```shell
laravel reverb:start
```

Reverb 默认监听 `0.0.0.0:8080`，并在就绪时打印其 WebSocket URL。按 Ctrl+C 停止服务器。Reverb 会在退出前关闭已打开的连接。

如果你只想在某次运行中使用不同的主机或端口而不修改 `.env`，请传入 `--host` 或 `--port`：

```shell
laravel reverb:start --host=127.0.0.1 --port=9000
```

如果你的环境在某个路径前缀下提供 Reverb，可以传入 `--path` 在本次运行中覆盖 `REVERB_SERVER_PATH`：

```shell
laravel reverb:start --path=/reverb
```

由于 Laravel 默认通过队列投递广播事件，请在另一个终端中同时运行 Web 服务器、[队列工作进程](/go/docs/queues#running-the-worker)和 `laravel reverb:start`。运行 [`laravel dev`](/go/docs/development#running-your-application-locally) 会同时启动 Web 服务器、队列工作进程和 Vite。

<a name="debugging"></a>
### 调试

默认情况下，Reverb 只打印其启动地址。当你排查丢失的事件或失败的订阅时，传入 `--debug` 来观察服务器的实时活动：

```shell
laravel reverb:start --debug
```

启用 `--debug` 后，Reverb 会打印连接的建立与关闭、频道的订阅与退订、whisper、发布的事件及其接收者数量，以及协议错误。

<a name="production"></a>
## 生产环境

`reverb:start` 服务器用于本地开发。它在单个进程中运行，把所有连接和频道状态保存在内存中，并且无法跨多台服务器扩展。

在生产环境中，请使用 [Laravel Cloud](https://laravel.com/cloud) 上的托管 Reverb，它会为你处理 TLS 和扩展。把生产环境的 `REVERB_APP_ID`、`REVERB_APP_KEY`、`REVERB_APP_SECRET`、`REVERB_HOST`、`REVERB_PORT` 和 `REVERB_SCHEME` 变量指向你的 Laravel Cloud Reverb 集群，你的应用就会向它发布事件，而无需运行 `reverb:start`。
