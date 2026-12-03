# Redis

- [简介](#introduction)
- [配置](#configuration)
    - [集群](#clusters)
- [运行命令](#running-commands)
    - [选择连接](#choosing-a-connection)
    - [其他命令与返回类型](#other-commands-and-return-types)
- [管道与事务](#pipelines-and-transactions)
    - [Lua 脚本](#lua-scripts)
- [发布 / 订阅](#pubsub)
- [阻塞命令](#blocking-commands)
- [连接丢失](#lost-connections)
- [运行时添加连接](#adding-connections-at-runtime)

<a name="introduction"></a>
## 简介

[Redis](https://redis.io) 是一个开源的内存键值存储，支持字符串、哈希、列表、集合和有序集合，非常适合在多个应用服务器之间共享计数器、排行榜和分布式锁。Laravel 提供具名的 Redis 连接，配置方式与[数据库连接](/go/docs/database)类似，并为每个连接提供一个 [go-redis](https://redis.uptrace.dev) 客户端。

客户端执行所有 Redis 命令、管道、脚本和订阅。这些连接同样让[缓存](/go/docs/cache#the-redis-store)、[会话](/go/docs/session#redis-sessions)和[队列](/go/docs/queues#redis)把数据存储在 Redis 中。

<a name="configuration"></a>
## 配置

应用的 Redis 设置位于 `cfg.Redis.Connections`，它同样适用于 Valkey，包括 [Laravel Cloud](https://laravel.com/cloud) 上托管的 Laravel Valkey。新应用有两个连接：大多数代码使用的 `default`，以及缓存存储使用的 `cache`。两者读取相同的环境变量，默认值已按本地 Redis 服务器预配置：

| 连接 | URL | 默认数据库 |
| --- | --- | --- |
| `default` | `REDIS_URL`，或 `redis://127.0.0.1:6379` | `REDIS_DB`，或 0 |
| `cache` | `REDIS_URL`，或 `redis://127.0.0.1:6379` | `REDIS_CACHE_DB`，或 1 |

缓存使用自己的数据库，因此清空缓存不会抹掉应用的数据。URL 中的数据库，例如 `redis://redis.internal:6379/2` 里的 `2`，则会同时作用于两个连接，所以除非你想让它们共用一个数据库，否则不要写它。

URL 还包含协议、主机和凭据。`redis://` 通过 TCP 连接，`rediss://` 通过 TLS 连接，`unix:///run/redis.sock` 通过 Unix socket 连接：

```ini
REDIS_URL=rediss://app:secret@redis.internal:6380
```

请对 URL 中有特殊含义的字符进行百分号编码，例如 `@`、`:`、`/` 和 `#`，这样密码 `p@ss` 会变成 `p%40ss`。

当你需要 `default` 和 `cache` 之外的额外 Redis 连接时，请在 `bootstrap/app.go` 中选项的 [`Configure` 函数](/go/docs/configuration#changing-laravels-configuration)里把它加入 `cfg.Redis.Connections`。下面这个例子在数据库 2 上添加了一个 `reports` 连接：

```go
func configure(cfg *config.Config, env *config.Env) {
	cfg.Redis.Connections["reports"] = config.RedisConnection{
		URL: env.String("REDIS_REPORTS_URL", "redis://reports.internal:6379"),
		DB:  2,
	}
}
```

默认情况下，连接使用 5 秒的连接超时和 5 秒的响应超时。你可以在 URL 的查询参数中覆盖其中任意一个，例如 `?read_timeout=10s`，它还接受客户端的其他选项，例如 `pool_size=20`。

> [!WARNING]
> 队列键（例如 `queues:{default}`）和你自己存储的键都没有应用前缀。如果生产环境和预发布环境共用一台 Redis 服务器，请用 `REDIS_DB` 和 `REDIS_CACHE_DB` 为它们各自分配数据库。否则，一个环境的队列工作进程会执行另一个环境的任务。

<a name="clusters"></a>
### 集群

如果你的应用使用 [Redis Cluster](https://redis.io/docs/latest/operate/oss_and_stack/management/scaling/)，请在连接的 `Cluster` 字段中列出一个或多个种子节点来替代它的 `URL`，客户端会自动发现其余的拓扑：

```go
cfg.Redis.Connections["sessions"] = config.RedisConnection{
	Cluster: []string{"redis://10.0.0.1:6379", "redis://10.0.0.2:6379"},
}
```

第一个节点的凭据和查询参数会应用于每个节点。Redis Cluster 只支持数据库 0，因此设置了 `DB` 的集群连接会失败。多键命令和事务要求所有涉及的键位于同一个哈希槽中，所以请用哈希标签把相关的键分到一组，例如 `{user:42}:name` 和 `{user:42}:email`。

<a name="running-commands"></a>
## 运行命令

用上下文调用 `redis.Default` 可获取默认连接的客户端，它为每个 Redis 命令都提供一个方法。在处理器中，把请求作为上下文传入。每个方法也接收上下文，并返回一个命令，其 `Result` 方法会等待回复。例如，这个处理器递增文章的浏览计数器并返回更新后的计数：

```go
package posts

import (
	"fmt"

	"go.laravel.com/redis"
	"go.laravel.com/web"
)

func View(r *web.Request) *web.Response {
	id, err := r.PathInt("post")
	if err != nil {
		return web.Fail(err)
	}

	views, err := redis.Default(r).Incr(r, fmt.Sprintf("post:%d:views", id)).Result()
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(views)
}
```

在请求之外，例如在[控制台命令](/go/docs/console)或[任务](/go/docs/queues)中，请改为传入 `Run` 或 `Handle` 方法收到的 `ctx`。

每个命令的回复都有对应的 Go 类型，例如 `Get` 返回 `string`，`LRange` 返回 `[]string`，`Incr` 返回 `int64`，`HGetAll` 返回 `map[string]string`。查找不存在的列表或哈希会返回空集合，但对不存在的键调用 `Get` 会返回错误 `redis.Nil`，所以在预期键可能不存在时要检查该错误：

```go
name, err := redis.Default(r).Get(r, "user:42:name").Result()
if errors.Is(err, redis.Nil) {
	name = "Guest"
} else if err != nil {
	return web.Fail(err)
}
```

要让键自动过期，请给 `Set` 传入有效期，例如 `Set(r, "report:42", data, 10*time.Minute)`，或者调用 `Expire`。给 `Set` 传 `0` 会让键一直保留，直到你删除它。

由于 Redis 的值以字符串存储，存储结构化值时需要你自己编码。例如，下面这些处理器以 JSON 形式存储和读取用户的偏好设置：

```go
package preferences

import (
	"encoding/json/v2"
	"errors"
	"fmt"

	"go.laravel.com/redis"
	"go.laravel.com/web"
)

type Preferences struct {
	Theme string `json:"theme"`
}

func Update(r *web.Request) *web.Response {
	id, err := r.PathInt("user")
	if err != nil {
		return web.Fail(err)
	}

	preferences, err := r.Bind[Preferences]()
	if err != nil {
		return web.Fail(err)
	}

	data, err := json.Marshal(preferences)
	if err != nil {
		return web.Fail(err)
	}

	key := fmt.Sprintf("user:%d:preferences", id)
	if err := redis.Default(r).Set(r, key, data, 0).Err(); err != nil {
		return web.Fail(err)
	}

	return web.NoContent()
}

func Show(r *web.Request) *web.Response {
	id, err := r.PathInt("user")
	if err != nil {
		return web.Fail(err)
	}

	data, err := redis.Default(r).Get(r, fmt.Sprintf("user:%d:preferences", id)).Bytes()
	if errors.Is(err, redis.Nil) {
		return web.JSON(Preferences{Theme: "light"})
	} else if err != nil {
		return web.Fail(err)
	}

	var preferences Preferences
	if err := json.Unmarshal(data, &preferences); err != nil {
		return web.Fail(err)
	}

	return web.JSON(preferences)
}
```

如果你不想自己编码值，可以把它们放在[缓存](/go/docs/cache)中，缓存会替你编码。

<a name="choosing-a-connection"></a>
### 选择连接

调用 `redis.Default` 访问默认连接，或调用 `redis.Connection` 并传入名称来访问另一个已配置的连接：

```go
reports := redis.Connection(r, "reports")

if err := reports.HSet(r, "report:42", "status", "done").Err(); err != nil {
	return web.Fail(err)
}
if err := reports.Expire(r, "report:42", time.Hour).Err(); err != nil {
	return web.Fail(err)
}
```

用相同名称的每次调用都会返回同一个客户端，它维护一个供所有请求共享的连接池，所以请在需要的地方查找客户端，而不是把它们存到结构体上，也不要关闭它们。对于 `cfg.Redis.Connections` 中不存在的名称，`redis.Connection` 会 panic。Laravel 会等到你执行第一条命令时才连接 Redis，因此在命令真正运行之前，你不会看到连接错误。

<a name="other-commands-and-return-types"></a>
### 其他命令与返回类型

要把回复解码为其他类型，例如原始字节或数字，请用 `Bytes`、`Int` 或 `Bool` 等方法替代 `Result`：

```go
avatar, err := redis.Default(r).Get(r, "avatar:42").Bytes()
```

对于客户端上没有对应方法的命令，请把命令及其参数传给 `Do`，然后用 `Text`、`Int64`、`Slice` 或它的其他方法读取回复：

```go
info, err := redis.Default(r).Do(r, "CLIENT", "INFO").Text()
```

<a name="pipelines-and-transactions"></a>
## 管道与事务

当你需要一次向 Redis 发送多条命令时，使用 `Pipelined` 把它们批量合并为一次往返，而不是逐条等待每条命令。Redis 按顺序执行管道中的命令，不过来自其他客户端的命令可能会穿插在它们之间。

管道的函数接收一个 `redis.Pipeliner`，它从 Laravel 的 `redis` 包重新导出，因此你不需要额外导入。例如，这个控制台命令的 `Run` 方法重置了一千篇文章的浏览计数器：

```go
func (*ResetViews) Run(ctx context.Context, c *console.Console) error {
	_, err := redis.Default(ctx).Pipelined(ctx, func(pipe redis.Pipeliner) error {
		for id := 1; id <= 1000; id++ {
			pipe.Set(ctx, fmt.Sprintf("post:%d:views", id), 0, 0)
		}

		return nil
	})

	return err
}
```

当你的命令必须以原子方式执行、不允许其他客户端穿插时，请改用 `TxPipelined`。它把所有命令放在一个 `MULTI` / `EXEC` 块中发送，`TxPipelined` 返回时每条命令都已持有自己的回复：

```go
var userVisits, totalVisits *redis.IntCmd

_, err := redis.Default(r).TxPipelined(r, func(tx redis.Pipeliner) error {
	userVisits = tx.Incr(r, "user_visits")
	totalVisits = tx.Incr(r, "total_visits")

	return nil
})
if err != nil {
	return web.Fail(err)
}

return web.JSON(map[string]int64{"user": userVisits.Val(), "total": totalVisits.Val()})
```

由于 Redis 在收到整个块之后才一起执行事务中的每条命令，所以一条命令无法检查同一事务中较早命令的结果。当你需要基于中间值做条件逻辑时，请使用 Lua 脚本。

<a name="lua-scripts"></a>
### Lua 脚本

Lua 脚本在 Redis 服务器上原子执行，同时允许你读取值并根据结果分支。用 `redis.NewScript` 定义一次脚本，然后用客户端、键名（在 Lua 中以 `KEYS` 暴露）和任何附加参数（以 `ARGV` 暴露）调用它的 `Run` 方法。例如，这个脚本递增一个计数器，并在第一个计数器超过五之后递增第二个计数器：

```go
var countVisit = redis.NewScript(`
local counter = redis.call("incr", KEYS[1])

if counter > 5 then
	redis.call("incr", KEYS[2])
end

return counter
`)

counter, err := countVisit.Run(r, redis.Default(r), []string{"first-counter", "second-counter"}).Int64()
```

要了解更多关于编写 Redis 脚本的内容，请查看 [Redis Lua 脚本文档](https://redis.io/docs/latest/develop/programmability/eval-intro/)。

<a name="pubsub"></a>
## 发布 / 订阅

Redis 发布 / 订阅让一个进程向任意数量的监听进程广播消息。例如，处理器可以在订单发货时发布一个事件，让订阅了 `orders` 频道的每个进程都能收到。`Publish` 发送字符串或字节，所以需要先把结构体编码为 JSON：

```go
type OrderShipped struct {
	ID int64 `json:"id"`
}

message, err := json.Marshal(OrderShipped{ID: 42})
if err != nil {
	return web.Fail(err)
}

if err := redis.Default(r).Publish(r, "orders", message).Err(); err != nil {
	return web.Fail(err)
}
```

调用 `Subscribe` 会打开一个专用连接，并通过 Go channel 投递收到的消息。由于订阅者会一直监听直到被停止，请把它放在[控制台命令](/go/docs/console)中运行，该命令的上下文会在你按下 Ctrl+C 时结束：

```go
func (*WatchOrders) Run(ctx context.Context, c *console.Console) error {
	subscription := redis.Default(ctx).Subscribe(ctx, "orders")
	defer subscription.Close()

	messages := subscription.Channel()
	for {
		select {
		case <-ctx.Done():
			return nil
		case message := <-messages:
			var order OrderShipped
			if err := json.Unmarshal([]byte(message.Payload), &order); err != nil {
				return err
			}

			// 处理已发货的订单……
		}
	}
}
```

每条消息包含以下字段：

| 字段 | 内容 |
| --- | --- |
| `Channel` | 消息发布所在的频道 |
| `Pattern` | 模式订阅匹配到的模式，否则为空字符串 |
| `Payload` | 发布时的消息，以字符串表示 |

你可以传入多个名称一次订阅多个频道，例如 `Subscribe(ctx, "orders", "refunds")`，或者调用 `PSubscribe(ctx, "users.*")` 订阅匹配 glob 模式的每个频道。关闭订阅会取消订阅并关闭其连接。

如果订阅丢失了连接，客户端会替你重连。由于 Redis 在订阅者断开期间不会缓冲消息，重连期间发布的消息会丢失。需要保证送达时，请改用[队列](/go/docs/queues)。

<a name="blocking-commands"></a>
## 阻塞命令

像 `BLPOP` 这样的阻塞命令会等待直到有值到达。该命令在等待期间占用客户端连接池中的一个连接，因此其他请求会继续在池中的其他连接上运行它们的命令，你也不需要自己打开连接。

例如，这个工作进程最多等待 5 秒，从 `uploads` 列表中取一个条目，返回列表名和条目，超时则返回 `redis.Nil`：

```go
upload, err := redis.Default(ctx).BLPop(ctx, 5*time.Second, "uploads").Result()
```

阻塞命令会按你要求的时长等待，即使超过客户端的响应超时，并在其上下文结束时停止等待。

<a name="lost-connections"></a>
## 连接丢失

当 Redis 重启或发生故障转移时，客户端会自动为后续命令打开新的连接。连接失败的命令最多重试三次，包括写入，因此在连接断开之前已经到达 Redis 的写入可能会执行两次。在重复计数会造成影响的地方，请优先使用可以安全重复的写入，例如用 `SET` 而不是 `INCR`。

<a name="adding-connections-at-runtime"></a>
## 运行时添加连接

当 Redis 连接的 URL 要到应用运行时才能确定，例如从数据库中加载团队自己的服务器时，你可以用 `redis.From` 上的 `Add` 添加或替换连接。你可以在处理器、控制台命令或任务中调用它：

```go
redis.From(ctx).Add("team:"+team.Slug, config.RedisConnection{URL: team.RedisURL})

keys, err := redis.Connection(ctx, "team:"+team.Slug).DBSize(ctx).Result()
```

之后对 `redis.Connection` 的调用会使用新设置。你之前获得的客户端会继续与旧服务器通信，直到应用关闭，缓存和会话存储也是如此。用连接已有的设置再次添加连接会保留现有客户端，所以你可以在每个需要它的请求中添加团队的连接，而不必每次都打开新连接池。请为每台服务器使用各自的连接名称，因为对不同的服务器复用同一个名称会在设置变化时打开新的连接池。

由于添加的连接会保留在内存中直到被移除，在停用动态连接时一定要调用 `Remove`，例如在删除团队之后。`Remove` 会关闭该连接的客户端，仍在它上面运行的任何命令都会失败：

```go
if err := redis.From(ctx).Remove("team:" + team.Slug); err != nil {
	return err
}
```
