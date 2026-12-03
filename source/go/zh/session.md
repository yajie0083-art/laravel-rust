# 会话

- [简介](#introduction)
    - [配置](#configuration)
    - [数据库会话表](#the-database-session-table)
    - [Redis 会话](#redis-sessions)
- [与会话交互](#interacting-with-the-session)
    - [读取数据](#retrieving-data)
    - [存储数据](#storing-data)
    - [闪存数据](#flash-data)
    - [删除数据](#deleting-data)
    - [重新生成会话 ID](#regenerating-the-session-id)
- [自定义会话存储](#session-stores-of-your-own)
- [测试](#testing)

<a name="introduction"></a>
## 简介

由于 HTTP 是无状态的，会话提供了一种在多次请求之间存储用户信息的方式。例如，会话可以记录谁已登录、保存用户选择的颜色主题，或在一次重定向中携带状态消息。

Laravel 的 `StartSession` 中间件会在处理器运行之前加载会话，并在之后保存它。由于 `web` [中间件组](/go/docs/middleware#middleware-groups)包含 `StartSession`，`routes/web.go` 中的每个路由自动都可以访问会话。`api` 组中的路由是无状态的，不会启动会话。

<a name="configuration"></a>
### 配置

`SESSION_DRIVER` 环境变量配置 Laravel 在哪里存储会话数据。新应用使用 `database` 驱动，这对大多数应用来说是正确选择，因为所有服务器共享同一份会话，而且会话在部署后依然存在。

Laravel 内置了几种会话驱动：

- `database` 把会话存储在数据库的[表](#the-database-session-table)中。
- `redis` 把会话存储在 [Redis / Valkey](#redis-sessions) 中。
- `file` 把会话存储在磁盘上的 `storage/framework/sessions` 中。
- `cookie` 把会话存储在加密的 Cookie 中，无需任何服务端存储。当未设置 `SESSION_DRIVER` 时，这是默认值。
- `memory` 把会话存储在内存中，并在服务器重启时清空，因此非常适合测试。

会话在闲置 `SESSION_LIFETIME` 分钟（默认 120 分钟）后过期。`cookie` 驱动始终加密会话数据。要同时加密其他驱动存储的会话数据，请设置 `SESSION_ENCRYPT=true`：

```ini
SESSION_DRIVER=database
SESSION_LIFETIME=120
SESSION_ENCRYPT=false
```

你可以用以下环境变量自定义会话 Cookie 本身，不过默认值对大多数应用来说已经足够好用：

| 变量 | 设置内容 | 默认值 |
| --- | --- | --- |
| `SESSION_COOKIE` | Cookie 的名称 | 应用名称，形如 `laravel_session` |
| `SESSION_DOMAIN` | Cookie 的 `Domain` | 无 |
| `SESSION_SECURE_COOKIE` | 是否仅通过 HTTPS 发送 Cookie | 请求通过 HTTPS 到达时 |
| `SESSION_SAME_SITE` | Cookie 的 `SameSite` | `lax` |
| `SESSION_EXPIRE_ON_CLOSE` | 浏览器关闭时会话是否结束 | `false` |

只要会话保持较小，`cookie` 驱动就能很好地工作。浏览器会忽略大于 4 KB 的 Cookie，而这个限制包括表单提交失败后闪存的旧输入和验证错误，因此一个长文本字段就可能让 Cookie 溢出。在调试模式和测试中，超过 Cookie 大小限制的会话会使请求失败。如果碰到这个限制，请减少会话中存储的内容，或改用 `database` 或 `redis` 驱动。

<a name="the-database-session-table"></a>
### 数据库会话表

`database` 驱动把会话存储在 `sessions` 表中。新应用会在初始迁移中把该表与 `users` 表一起包含进来。如果你的应用还没有它，请生成一个[迁移](/go/docs/migrations)，`make:migration` 也会把它加入 `database/migrations/migrations.go` 中的 `All` 列表：

```shell
laravel make:migration create_sessions_table
```

然后在迁移中调用 `session.CreateTable(ctx)`，用 `database` 驱动期望的列创建 `sessions` 表：

```go
// database/migrations/2026_01_01_000000_create_sessions_table.go
package migrations

import (
	"context"

	"go.laravel.com/session"
)

func createSessionsTable(ctx context.Context) error {
	return session.CreateTable(ctx)
}
```

如果你的用户使用 UUID 作为主键，请改用 `schema.Create` 创建表，并用 `table.UUID("user_id")` 定义 `user_id`。每一行都记录已登录用户在会话最近一次请求中的 ID、IP 地址和用户代理，因此可以向用户展示活跃设备列表。

默认情况下，`database` 驱动使用你的默认[数据库连接](/go/docs/database#configuration)和名为 `sessions` 的表。要使用[不同的连接](/go/docs/database#using-more-than-one-database)或表名，请设置 `SESSION_CONNECTION` 或 `SESSION_TABLE`。

你不需要安排清理任务，因为 Laravel 会通过[抽签](/go/docs/lottery)在每 100 次请求中的 2 次自动删除过期行。要自定义这个清理概率，请在 `bootstrap/app.go` 中选项的 [`Configure` 函数](/go/docs/configuration#changing-laravels-configuration)里设置 `cfg.Session.Lottery`：

```go
import (
	"go.laravel.com/config"
	"go.laravel.com/lottery"
)

func configure(cfg *config.Config, env *config.Env) {
	cfg.Session.Lottery = lottery.Odds(1, 50)
}
```

<a name="redis-sessions"></a>
### Redis 会话

要把会话存储在 Redis 中，请在 `.env` 文件中选择 `redis` 驱动：

```ini
SESSION_DRIVER=redis
```

该驱动使用你的 `default` [Redis 连接](/go/docs/redis#configuration)，它读取 `REDIS_URL`，或使用 `SESSION_CONNECTION` 指定的连接。Redis 会自动让闲置会话过期，而且默认情况下会话使用的 Redis 数据库与[缓存](/go/docs/cache#the-redis-store)分开，因此清空缓存不会把用户登出。

<a name="interacting-with-the-session"></a>
## 与会话交互

要在处理器中读写会话数据，请调用请求上的 `r.Session()`：

```go
package settings

import (
	"fmt"

	"go.laravel.com/web"
)

func Show(r *web.Request) *web.Response {
	theme, ok := r.Session().Value[string]("theme")
	if !ok {
		theme = "light"
	}

	return web.Text(fmt.Sprintf("You're using the %s theme", theme))
}
```

路由中间件也可以调用 `r.Session()`。在没有运行 `StartSession` 的路由上调用 `r.Session()`（例如 `api` 路由）会触发 panic，请求会以服务器错误失败。如果你的中间件运行在可能没有会话的路由上，请先检查 `r.HasSession()`。

> [!NOTE]
> Laravel 会在处理器返回之后、发送响应之前保存会话。如果你返回[流式响应](/go/docs/responses#streamed-responses)，请在处理器中、返回 `web.Stream` 之前完成所有会话修改，因为 Laravel 会在会话保存之后才调用流的函数。

<a name="retrieving-data"></a>
### 读取数据

`Value` 方法从会话中读取一项数据，并把它转换为你在方括号中指定的类型。如果键不存在，或存储的值无法转换为请求的类型，它的第二个返回值是 `false`。你可以使用「点」语法读取嵌套值：

```go
theme, ok := r.Session().Value[string]("settings.theme")

locale, ok := r.Session().Value[string]("settings.locale")
if !ok {
	locale = "en"
}
```

会话把数据存储为 JSON，因此当你需要特定类型时，`Value` 就是该用的方法。`Get` 方法返回按 JSON 解码后的数据，缺失时返回 `nil`，因此你以 `int` 存储的数字从 `Get` 取出时会变成 `float64`，结构体会变成 `map[string]any`：

```go
status := r.Session().Get("status")
```

要检查某项数据是否存在且不为 `nil`，请使用 `Has`。要检查某个键是否存在，即使其值为 `nil`，请使用 `Exists`：

```go
if r.Session().Has("settings") {
	// ...
}

if r.Session().Exists("settings") {
	// ...
}
```

要一步读取带类型的数据并将其从会话中移除，请使用 `Pull`。与 `Value` 一样，它会把存储的值转换为你在方括号中指定的类型，并在键缺失或类型不匹配时返回 `false`。要以 map 形式读取会话中所有数据的副本，请使用 `All`：

```go
coupon, ok := r.Session().Pull[string]("coupon")

data := r.Session().All()
```

<a name="storing-data"></a>
### 存储数据

要在会话中存储一项数据，请调用 `Put`，传入键和任何 JSON 可以编码的值，比如字符串、数字、切片、map，或带导出字段的结构体：

```go
r.Session().Put("theme", "dark")
```

你也可以使用「点」语法存储嵌套值。Laravel 会自动创建嵌套的 JSON 对象，因此你之后可以用 `Value` 把它读回结构体：

```go
type Settings struct {
	Theme  string `json:"theme"`
	Locale string `json:"locale"`
}

r.Session().Put("settings.theme", "dark")
r.Session().Put("settings.locale", "fr")

settings, ok := r.Session().Value[Settings]("settings")
```

<a name="flash-data"></a>
### 闪存数据

有时你只想在会话中为下一次请求存储一项数据，比如表单提交后的确认横幅。`Flash` 方法会为当前请求和下一次请求存储一个值，之后 Laravel 会删除它：

```go
package posts

import "go.laravel.com/web"

func Store(r *web.Request) *web.Response {
	// 创建文章……

	r.Session().Flash("status", "Post published!")

	return web.Redirect("/posts")
}
```

在下一次请求中，用 `r.Session().Value[string]("status")` 读取闪存的值。你也可以通过 [`With`](/go/docs/responses#redirecting-with-flashed-session-data) 直接在重定向上闪存数据：

```go
return web.Redirect("/posts").With("status", "Post published!")
```

如果你需要让闪存数据再保留一次请求，请调用 `Reflash` 保留所有闪存项，或调用 `Keep` 只保留特定键：

```go
r.Session().Reflash()
r.Session().Keep("status", "error")
```

要仅为当前请求闪存一项数据，请使用 `Now`：

```go
r.Session().Now("status", "Post published!")
```

<a name="deleting-data"></a>
### 删除数据

要从会话中移除数据，请把它们的键传给 `Forget`。要一次性清空会话中的所有数据，请调用 `Flush`。调用 `Flush` 会保留会话的 [CSRF 令牌](/go/docs/csrf)，因此用户已经打开的表单仍然可以提交：

```go
r.Session().Forget("coupon")

r.Session().Flush()
```

<a name="regenerating-the-session-id"></a>
### 重新生成会话 ID

重新生成会话 ID 可以防止攻击者在用户登录前把一个已知的会话 ID 植入其浏览器，从而利用会话固定攻击。Laravel 的[认证](/go/docs/authentication)会在用户登录时自动重新生成会话 ID，但如果你构建自定义登录流程，请调用 `Regenerate`。你现有的会话数据会在新 ID 下保留：

```go
r.Session().Regenerate()
```

当用户退出登录时，请调用 `Invalidate`，一步清空所有会话数据并生成新的会话 ID。如果你使用 Laravel 内置的认证，[`auth.Logout`](/go/docs/authentication#logging-out) 已经为你调用了 `Invalidate`：

```go
r.Session().Invalidate()
```

`Regenerate` 和 `Invalidate` 也会生成新的 CSRF 令牌。使用 `database` 或 `redis` 这样的服务端驱动时，旧会话 ID 会立即失效。由于 `cookie` 驱动在服务器上不存储任何状态，旧会话 Cookie 的副本在过期之前仍然有效，因此当退出登录必须在所有地方吊销会话时，请使用服务端驱动。

<a name="session-stores-of-your-own"></a>
## 自定义会话存储

如果你需要把会话存储在 Laravel 内置驱动未覆盖的后端中，比如 Memcached，请实现 `session.Store` 接口：

```go
package sessions

import (
	"context"
	"time"

	"go.laravel.com/session"
)

type MemcachedStore struct {
	Addr     string
	Lifetime time.Duration
	// 你的 Memcached 客户端……
}

func (s *MemcachedStore) Read(ctx context.Context, id string) ([]byte, error) {
	// 返回存储在 ID 下的载荷……
	return nil, nil
}

func (s *MemcachedStore) Write(
	ctx context.Context,
	id string,
	payload []byte,
	write session.Write,
) error {
	// 把载荷存储在 ID 下，并在生命周期结束后使其过期……
	return nil
}

func (s *MemcachedStore) Destroy(ctx context.Context, id string) error {
	// 删除存储在 ID 下的载荷……
	return nil
}
```

Laravel 会为你编码会话，并在 `SESSION_ENCRYPT` 为 `true` 时加密它，因此你的存储只需保存每个载荷并原样返回：

- `Read` 返回存储在 ID 下的载荷；当会话不存在，或会话闲置时间超过其生命周期时，返回 `nil` 且不返回错误。
- `Write` 存储载荷。当 `write.Existing` 为 `true` 时，只在会话仍然存在时才更新记录，这样在请求运行期间因退出登录而被销毁的会话会保持已销毁状态。`write` 还包含用户的 ID、IP 地址和用户代理，供需要记录这些信息的存储使用。
- `Destroy` 删除会话，比如在会话 ID 被重新生成或失效之后。

每个方法都接收请求的上下文，因此你的存储可以用 `services.From(ctx)` 获取[服务](/go/docs/services#in-jobs-commands-and-domain-packages)中的客户端。

另外两个接口是可选的。如果你的后端不会自动让键过期，请实现 `session.GarbageCollector` 来删除过期会话；如果你的存储能按用户 ID 查找会话，请实现 `session.UserSessions`，以便在用户修改密码时删除该用户的其他会话。

实现存储之后，请在 `bootstrap/app.go` 中选项的 `Register` 函数里按名称注册它，然后用 `SESSION_DRIVER=memcached` 选择它：

```go
Register: func(app *laravel.Registrar) error {
	app.SessionStore("memcached", &sessions.MemcachedStore{
		Addr:     app.Env().String("MEMCACHED_ADDR", "127.0.0.1:11211"),
		Lifetime: 2 * time.Hour,
	})

	return nil
},
```

由于 `SESSION_DRIVER` 才决定使用哪个存储，你的测试仍会使用为你选好的 `memory` 驱动。扩展包也在其 `Register` 方法中用 `app.SessionStore("memcached", store)` 以相同方式注册自定义驱动。要了解更多，请查看扩展包指南中[扩展包可以添加什么](/go/docs/packages#what-a-package-can-add)一节。

<a name="testing"></a>
## 测试

测试默认使用 `memory` 会话驱动。要为请求预置会话数据，请调用 `WithSession`。要断言请求在会话中留下了什么（包括闪存数据），请使用 `AssertSessionHas` 和 `AssertSessionMissing`：

```go
package feature_test

import (
	"net/url"
	"testing"

	"app/tests"
)

func TestPlacingAnOrderUsesTheCoupon(t *testing.T) {
	client := tests.New(t)

	client.WithSession(map[string]any{"coupon": "WELCOME10"}).
		Post("/orders", url.Values{"product": {"42"}}).
		AssertSessionHas("status", "Order placed!").
		AssertSessionMissing("coupon")
}
```

要只验证会话中存在某个键而不检查它的确切值，请使用 `AssertSessionPresent`。要了解更多关于在多次请求之间保持会话或跟随第二个浏览器的内容，请查看测试指南中 [Cookie 与会话](/go/docs/testing#cookies-and-sessions)一节。
