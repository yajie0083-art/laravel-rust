# 缓存

- [简介](#introduction)
- [配置](#configuration)
    - [数据库存储](#the-database-store)
    - [Redis 存储](#the-redis-store)
    - [故障转移存储](#the-failover-store)
    - [使用多个存储](#using-several-stores)
- [使用缓存](#using-the-cache)
    - [读取条目](#retrieving-items)
    - [读取并存储](#retrieve-and-store)
    - [陈旧值重新验证](#stale-while-revalidate)
    - [存储条目](#storing-items)
    - [计数器](#counters)
    - [移除条目](#removing-items)
    - [记忆化读取](#memoizing-reads)
- [原子锁](#atomic-locks)
    - [管理锁](#managing-locks)
    - [跨进程管理锁](#managing-locks-across-processes)
    - [刷新锁](#refreshing-locks)
- [日志](#logging)
- [自定义缓存存储](#cache-stores-of-your-own)
- [测试](#testing)

<a name="introduction"></a>
## 简介

应用执行的一些工作可能很慢或代价高昂，例如生成一份需要数秒的报告，或调用一个限制了调用频率的外部 API。当这些数据不会在每个请求上变化时，你可以把它缓存一段时间，这样后续请求就会读取已存储的值，而不必重复执行工作。

Laravel 为所有缓存存储提供同一套 API，因此你可以从内存存储开始，然后迁移到数据库或 Redis，而无需修改应用代码。例如，这个仪表盘处理器最多每 10 分钟统计一次用户数量：

```go
package dashboard

import (
	"context"
	"fmt"
	"time"

	"go.laravel.com/cache"
	"go.laravel.com/db"
	"go.laravel.com/web"
)

func Show(r *web.Request) *web.Response {
	users, err := cache.Remember(
		r,
		"users:count",
		10*time.Minute,
		func(ctx context.Context) (int, error) {
			return db.Table("users").Count(ctx)
		},
	)
	if err != nil {
		return web.Fail(err)
	}

	return web.Text(fmt.Sprintf("%d users", users))
}
```

<a name="configuration"></a>
## 配置

`CACHE_STORE` 环境变量选择 `cache` 包函数默认使用的存储。Laravel 内置了几个存储：

| 存储 | 保存值的位置 |
| --- | --- |
| `memory` | 每个进程的内存中，只要进程运行就存在。当 `CACHE_STORE` 未设置时 Laravel 使用它。 |
| `database` | 共享的[数据库](/go/docs/database)表中，如[数据库存储](#the-database-store)所述。 |
| `redis` | 共享的 [Redis](/go/docs/redis) 服务器上，如 [Redis 存储](#the-redis-store)所述。 |
| `failover` | 在多个存储中第一个可用的存储里，如[故障转移存储](#the-failover-store)所述。 |
| `discard` | 不保存。每次读取都会未命中，相当于关闭缓存。 |

新建应用使用 `database` 存储，因此每个进程和服务器都共享缓存值、[锁](#atomic-locks)和[速率限制](/go/docs/rate-limiting)：

```ini
CACHE_STORE=database
```

当应用运行在单台服务器上、且不需要缓存在重启后仍然存在时，`memory` 存储很好用。

Laravel 会把 `CACHE_PREFIX` 放在每个缓存键之前，这样共享同一个存储的应用不会读到彼此的值。前缀默认由应用名称生成，例如 `laravel_cache_`。

<a name="the-database-store"></a>
### 数据库存储

`database` 存储把缓存值保存在 `cache` 表中，把[原子锁](#atomic-locks)保存在 `cache_locks` 表中。应用的 `create_cache_table` 迁移使用 `cache.CreateTables(ctx)` 创建这两个表，因此在使用 `database` 存储之前要先运行迁移：

```shell
laravel migrate
```

如果你需要把缓存表添加到已有应用，请在[迁移](/go/docs/migrations)中调用 `cache.CreateTables(ctx)`。它会使用你配置的表名（`DB_CACHE_TABLE` 和 `DB_CACHE_LOCK_TABLE`）创建这两个表。

默认情况下，`database` 存储使用 `DATABASE_URL` 指定的数据库。你可以用 `DB_CACHE_TABLE` 和 `DB_CACHE_LOCK_TABLE` 给这些表起别的名字。要把缓存放在另一个数据库上，请把该数据库添加到 [`cfg.Database.Connections`](/go/docs/database#defining-more-connections)，并在 `DB_CACHE_CONNECTION` 中指定它。

锁与缓存值位于同一个数据库。如果你希望把锁放在另一个数据库上，也请把该数据库添加到 `cfg.Database.Connections`，并在 `DB_CACHE_LOCK_CONNECTION` 中指定它：

```ini
DB_CACHE_LOCK_CONNECTION=locks
```

Laravel 大约每小时删除一次过期行，因此不需要安排调度任务。要立即删除过期行，请运行 `cache:prune`，并传入可选的存储名称以清理该存储而不是默认存储：

```shell
laravel cache:prune
laravel cache:prune database
```

> [!NOTE]
> 在存储所在数据库的[数据库事务](/go/docs/database#transactions)内部，缓存写入会加入该事务，并在事务失败时回滚。要让缓存写入独立于事务，请使用 `DB_CACHE_CONNECTION` 把缓存放在另一个数据库上。[锁](#atomic-locks)不会加入你的事务，因此其他请求在你取得锁的那一刻就能看到它，而回滚也不会释放它。在 SQLite 上，一次只允许一个写入，锁确实会加入事务，因为在事务之外取得的锁会等待事务结束。

<a name="the-redis-store"></a>
### Redis 存储

`redis` 存储把缓存值保存在 `cache` [Redis 连接](/go/docs/redis#configuration)上（除非你设置 `REDIS_CACHE_DB`，否则它使用数据库 1），并把锁保存在 `default` 连接上。它也适用于 Valkey，包括 [Laravel Cloud](https://laravel.com/cloud) 上托管的 Valkey。配置好 Redis 连接后，在 `.env` 文件中选择 `redis` 存储：

```ini
CACHE_STORE=redis
```

如果你希望把值或锁发送到其他 Redis 连接，请在 `REDIS_CACHE_CONNECTION` 和 `REDIS_CACHE_LOCK_CONNECTION` 中指定它们。Redis 会自动让键过期，因此不需要清理。

> [!WARNING]
> 清空 `redis` 存储会删除 `cache` 连接的 Redis 数据库中的每一个键，无论其前缀是什么。请像默认配置那样把 `cache` 连接放在单独的 Redis 数据库上，并把自己的 Redis 键放在另一个数据库中。

<a name="the-failover-store"></a>
### 故障转移存储

如果主缓存存储变得不可用，每个读取或写入缓存的请求都会随之失败。`failover` 存储按顺序尝试一组存储，并在某个操作失败时转到下一个存储。`CACHE_FAILOVER_STORES` 列出这些存储，默认为 `database,memory`：

```ini
CACHE_STORE=failover
CACHE_FAILOVER_STORES=redis,database
```

当某个存储开始失败时，Laravel 会记录一条警告。故障转移期间不会在存储之间复制值，并且[原子锁](#atomic-locks)从不故障转移：锁始终使用列表中的第一个存储，因此当该存储宕机时，取得锁会直接失败。

<a name="using-several-stores"></a>
### 使用多个存储

大多数应用只需要 `CACHE_STORE` 选择的存储。有时你还会想要第二个存储，例如把报告保存在数据库中，而其他内容都放在 Redis 中。把存储名称传给 `cache.Named`，它会返回一个 `*cache.Cache`，其中每个方法对应本页上的一个函数：

```go
reports := cache.Named(r, "database")

total, err := reports.Remember[int](
	r,
	"reports:total",
	time.Hour,
	func(ctx context.Context) (int, error) {
		return db.Table("orders").Count(ctx)
	},
)
```

`cache.Named` 接受[存储表](#configuration)中的任何存储名称、[自定义存储](#cache-stores-of-your-own)的名称，或某个[扩展包](/go/docs/packages)添加的存储。指定不存在的存储，或在不带数据库的应用中指定 `database` 存储，会触发 panic，并给出说明需要修复什么的消息。

<a name="using-the-cache"></a>
## 使用缓存

`cache` 包中的函数（例如 `Get` 和 `Remember`）首先接收一个 `context.Context`，并使用该上下文所携带的应用的缓存。在处理器中，传入请求 `r`。[排队的任务](/go/docs/queues)、[事件监听器](/go/docs/events)或[控制台命令](/go/docs/console)则传入它们收到的 `ctx`，因此同样的缓存代码在它们之中都能工作。

如果你希望在比请求存活更久的 goroutine 中使用缓存，请用 [`r.Background`](/go/docs/context#background-work) 启动该 goroutine，并使用它传给你函数的上下文，而不是用 `go` 自行启动 goroutine。

<a name="retrieving-items"></a>
### 读取条目

使用 `cache.Get` 按你在方括号中书写的类型读取值。Go 无法从键推断类型，因此方括号是必需的。当键不存在或已过期时，`Get` 会报告 `false`。你可以使用 `cache.Has` 检查某个键是否有值：

```go
name, ok, err := cache.Get[string](r, "user:42:name")

cached, err := cache.Has(r, "user:42:name")
```

要在一次调用中读取值并将其从缓存中移除，请使用 `cache.Pull`。例如，邀请码应该只能使用一次：

```go
code, ok, err := cache.Pull[string](r, "invitation:42:code")
```

要在一次调用中读取多个键，请使用 `cache.Many`。它返回一个映射，从每个有值的键映射到该值，因此不存在的键不会出现在映射中：

```go
names, err := cache.Many[string](r, "user:1:name", "user:2:name")
```

<a name="retrieve-and-store"></a>
### 读取并存储

你经常会想从缓存读取一个值，并在它不存在时计算它。`cache.Remember` 在一次调用中处理这两件事：如果有缓存值就返回它，否则调用你的函数，并按给定时长存储函数返回的内容。例如，下面把已发布文章的标题缓存一小时：

```go
titles, err := cache.Remember(r, "posts:titles", time.Hour, func(ctx context.Context) ([]string, error) {
	return db.Table("posts").WhereNotNull("published_at").Pluck[string](ctx, "title")
})
```

如果你的函数返回错误，`Remember` 会返回该错误，并且不缓存任何内容。

如果多个请求同时未命中缓存，它们每个都会调用该函数。当这项工作一次只应运行一个时，请用[原子锁](#atomic-locks)来协调它。

<a name="stale-while-revalidate"></a>
### 陈旧值重新验证

使用 `Remember` 时，第一个发现值已过期的请求必须等待你的函数重新计算它。对于缓慢的查询或 API 调用，`cache.Flexible` 可以避免这种等待：它立即返回陈旧值，同时在后台刷新该值。先传入值保持新鲜的时长，再传入 Laravel 最多可以继续返回它的总时长：

```go
posts, err := cache.Flexible(
	r,
	"posts:count",
	5*time.Minute,
	10*time.Minute,
	func(ctx context.Context) (int, error) {
		return db.Table("posts").Count(ctx)
	},
)
```

在前 5 分钟内，`Flexible` 直接返回缓存值。在 5 到 10 分钟之间，它立即返回陈旧值，并在一个新的 goroutine 中调用你的函数来替换它，因此请求不会等待。超过 10 分钟后，值过期，下一个请求会在 `Flexible` 返回之前调用该函数，就像 `Remember` 一样。

由于后台调用可能在响应发送之后才完成，它收到的上下文不会因为请求结束而被取消。请在这个函数内部使用该 `ctx`，而不是请求。如果后台调用失败，Laravel 会记录错误并继续返回陈旧值。

<a name="storing-items"></a>
### 存储条目

使用 `cache.Put` 按给定时长存储一个值。每个缓存值都需要一个存活时长，因此请给很少变化的值设置更长的时长：

```go
err := cache.Put(r, "user:42:name", "Taylor", 10*time.Minute)

err = cache.Put(r, "settings", map[string]string{"theme": "dark"}, 24*time.Hour)
```

值以 JSON 存储，因此你可以存储 `encoding/json` 能编码的任何内容，并按它能解码成的任何类型读回。如果 `Get` 找到的值无法解码为你请求的类型，它会返回错误而不是报告 `false`。相比之下，`Remember` 和 `Flexible` 会把这样的值视为不存在并重新计算它，因此一次修改结构体字段的部署仍能继续工作。

使用 `cache.Add` 仅在键尚不存在时存储值。Laravel 在一个步骤中完成检查和写入，如果存储了值，`Add` 报告 `true`；如果另一个请求抢先一步，则报告 `false`：

```go
started, err := cache.Add(r, "report:monthly:started", true, 10*time.Minute)
if err != nil {
	return web.Fail(err)
}
if started {
	// This request generates the report...
}
```

使用 `cache.PutMany` 以共享的存活时长存储多个键和值，使用 `cache.Touch` 为已存在的键设置新的存活时长而不重写它的值。`Touch` 报告该键是否有值可供更新：

```go
err := cache.PutMany(r, map[string]any{
	"user:1:name": "Taylor",
	"user:2:name": "Abigail",
}, 10*time.Minute)

touched, err := cache.Touch(r, "report:monthly", 30*time.Minute)
```

<a name="counters"></a>
### 计数器

使用 `cache.IncrementOrAdd` 递增一个整数计数器并返回它的新值。如果计数器还不存在，`IncrementOrAdd` 会用给定的数量和存活时长创建它。例如，下面统计客户端在一分钟窗口内的请求数：

```go
hits, err := cache.IncrementOrAdd(r, "hits:"+r.IP(), 1, time.Minute)
```

`cache.Increment` 调整已存在的计数器而不改变它的存活时长，如果键不存在则报告 `false`。要递减计数器，请传入负数：

```go
visits, ok, err := cache.Increment(r, "visits", 1)

remaining, ok, err := cache.Increment(r, "credits", -1)
```

<a name="removing-items"></a>
### 移除条目

使用 `cache.Forget` 移除单个键，或使用 `cache.Flush` 清空存储中的每一个值：

```go
err := cache.Forget(r, "user:42:name")

err = cache.Flush(r)
```

你也可以使用 `cache:clear` 命令清空默认存储，或按名称清空指定存储：

```shell
laravel cache:clear
laravel cache:clear database
```

每个运行中的进程都有自己的 `memory` 存储，因此 `cache:clear` 无法清空运行中 Web 服务器的 `memory` 存储。要清空 `memory` 存储，请重启服务器。

> [!WARNING]
> 清空操作会忽略 `CACHE_PREFIX`。清空 `database` 存储会清空整个缓存表，包括共享该表的其他应用写入的值。

<a name="memoizing-reads"></a>
### 记忆化读取

当单个请求多次读取同一个缓存键时，例如某个设置值同时被中间件、布局和处理器需要，`cache.Memo` 可以避免对存储的额外往返。它返回带记忆功能的默认存储，在当前请求剩余时间内把它读取的每个值保存在内存中：

```go
settings := cache.Memo(r)

theme, ok, err := settings.Get[string](r, "settings:theme") // Reads the store...
theme, ok, err = settings.Get[string](r, "settings:theme")  // Served from memory...
```

一个请求中的每个 `cache.Memo(r)` 共享同一份记忆，因此中间件和处理器在它们之间只读取存储一次。要记忆化另一个存储，请在该存储上调用 `Memo`，例如 `cache.Named(r, "database").Memo()`。写入或移除某个键会清除它的记忆值，因此请求总能看见自己写入的内容。

<a name="atomic-locks"></a>
## 原子锁

原子锁让你协调工作，使同一时间只有一个进程运行某个关键区段，例如生成一份多个用户同时请求、代价高昂的报告。`database` 和 `redis` 存储上的锁由每个进程和服务器共享。`memory` 存储上的锁只在单个进程内协调，而 `discard` 存储不强制执行锁。

<a name="managing-locks"></a>
### 管理锁

用锁名称和持有锁的最长时间调用 `cache.Lock`。`Run` 尝试取得锁，成功则运行你的函数，并在函数返回或 panic 时自动释放锁。在这个例子中，在报告生成期间到达的请求会收到一条消息，而不是第二次生成报告：

```go
package reports

import (
	"context"
	"time"

	"go.laravel.com/cache"
	"go.laravel.com/web"
)

func Generate(r *web.Request) *web.Response {
	lock := cache.Lock(r, "reports", 10*time.Second)

	acquired, err := lock.Run(r, func(ctx context.Context) error {
		// Generate the report...
		return nil
	})
	if err != nil {
		return web.Fail(err)
	}
	if !acquired {
		return web.Text("The report is already being generated.")
	}

	return web.Text("Report generated.")
}
```

如果锁不可用，你可以用 `BlockRun` 等待它，传入等待时长和要运行的函数。如果在时间耗尽前无法取得锁，`BlockRun` 会返回 `*cache.LockTimeoutError`；当你把它传给 `web.Fail` 时，Laravel 会将其渲染为 `423 Locked` 响应：

```go
lock := cache.Lock(r, "reports", 10*time.Second)
err := lock.BlockRun(r, 5*time.Second, func(ctx context.Context) error {
	// Lock acquired after waiting up to 5 seconds...
	return nil
})
if err != nil {
	return web.Fail(err)
}
```

要自行管理取得和释放，例如在[刷新锁](#refreshing-locks)或在另一个进程中释放锁时，请调用 `Acquire` 或 `Block`，并搭配 `defer lock.Release(r)`。

要自行处理超时，例如请用户稍后重试，请用 `errors.AsType` 检查错误：

```go
if _, ok := errors.AsType[*cache.LockTimeoutError](err); ok {
	// Unable to acquire the lock...
}
```

用锁保护[数据库事务](/go/docs/database#transactions)时，请在开始事务之前取得锁，这样锁只会在事务提交之后才被释放。

> [!WARNING]
> 使用 `Acquire` 或 `Block` 手动取得锁时，请用 `Release` 释放你取得的每一把锁（或者优先使用会自动释放的 `Run` 和 `BlockRun`）。未释放的锁会一直保持到时间耗尽，因此请选择比锁所保护的工作更长的时长，或者在工作进行时[刷新](#refreshing-locks)锁。

<a name="managing-locks-across-processes"></a>
### 跨进程管理锁

有时你需要在一个进程中取得锁，在另一个进程中释放它，例如在处理器中取得锁，并在[排队的任务](/go/docs/queues)完成时释放它。`Owner` 返回标识锁持有者的令牌，请把该令牌传给任务：

```go
package podcasts

import (
	"time"

	"go.laravel.com/cache"
	"go.laravel.com/queue"
	"go.laravel.com/web"

	"app/jobs"
)

func Process(r *web.Request) *web.Response {
	podcastID, err := r.PathInt("podcast")
	if err != nil {
		return web.Fail(err)
	}

	lock := cache.Lock(r, "processing", 2*time.Minute)

	acquired, err := lock.Acquire(r)
	if err != nil {
		return web.Fail(err)
	}
	if acquired {
		job := jobs.ProcessPodcast{PodcastID: podcastID, Owner: lock.Owner()}

		if _, err := queue.Dispatch(r, job); err != nil {
			return web.Fail(err)
		}
	}

	return web.Back()
}
```

在任务内部，使用 `cache.RestoreLock` 和所有者令牌恢复锁，并释放它：

```go
// jobs/process_podcast.go
package jobs

import (
	"context"

	"go.laravel.com/cache"
)

type ProcessPodcast struct {
	PodcastID int64
	Owner     string
}

func (j ProcessPodcast) Handle(ctx context.Context) error {
	// Process the podcast...

	_, err := cache.RestoreLock(ctx, "processing", j.Owner).Release(ctx)

	return err
}
```

要不管当前所有者而释放锁，请调用 `ForceRelease`：

```go
err := cache.RestoreLock(r, "processing", "").ForceRelease(r)
```

<a name="refreshing-locks"></a>
### 刷新锁

对于长时间运行的工作，请取得一个短时锁，并随着工作进展延长它，而不是一开始就猜一个很长的时长。`Refresh` 从当前时刻起按锁的原始时长延长它，如果另一个所有者持有锁则报告 `false`：

```go
lock := cache.Lock(r, "yearly-reports", time.Minute)

acquired, err := lock.Acquire(r)
if err != nil {
	return web.Fail(err)
}
if !acquired {
	return web.Text("The reports are already being generated.")
}
defer lock.Release(r)

for month := 1; month <= 12; month++ {
	refreshed, err := lock.Refresh(r)
	if err != nil {
		return web.Fail(err)
	}
	if !refreshed {
		return web.Text("Another process took over the reports.")
	}

	// Generate the month's report...
}
```

如果锁已过期且期间没有其他人取得它，`Refresh` 会再次取得它并报告 `true`。在锁空闲期间，另一个进程可能已经完成了一部分工作，因此请在每个步骤之前刷新，而不是之后。

由于恢复的锁不知道它的原始时长，请改用 `RefreshFor` 延长它，例如 `RefreshFor(ctx, 2*time.Minute)`。

<a name="logging"></a>
## 日志

缓存会为它读取、写入或移除的每个键写入一行 `debug` [日志](/go/docs/logging)。每一行都包含存储的名称和不带 `CACHE_PREFIX` 的键，并省略缓存值。在请求期间写入的行会带上请求的 ID，因此你可以找出一个请求读取过的每个键。将日志级别设置为 `debug` 即可显示这些行：

```ini
LOG_LEVEL=debug
```

| 消息 | 写入时机 |
| --- | --- |
| `cache hit` | 读取找到了值。 |
| `cache missed` | 读取没有找到值。 |
| `cache written` | 存储了值，或计数器发生变化。 |
| `cache forgotten` | 移除了键。 |
| `cache flushed` | 清空了存储。 |

<a name="cache-stores-of-your-own"></a>
## 自定义缓存存储

要把缓存值存储在某个没有内置存储的后端中，例如 Memcached，请实现 `cache.Store` 接口。你的存储只需要按键保存字节；JSON 编码、键前缀、存活时长和日志都由 Laravel 处理：

```go
type Store interface {
	Get(ctx context.Context, key string) ([]byte, error)
	Put(ctx context.Context, key string, value []byte, ttl time.Duration) error
	CompareAndSwap(ctx context.Context, key string, old, value []byte, ttl time.Duration) (bool, error)
	Increment(ctx context.Context, key string, by int64) (int64, bool, error)
	Forget(ctx context.Context, key string) error
	Flush(ctx context.Context) error
	AcquireLock(ctx context.Context, name, owner string, ttl time.Duration) (bool, error)
	ReleaseLock(ctx context.Context, name, owner string) (bool, error)
	LockOwner(ctx context.Context, name string) (string, error)
}
```

每个方法的文档注释说明了该方法必须做什么。`CompareAndSwap` 必须在一个步骤中完成检查和写入，因为 `Add` 和[速率限制](/go/docs/rate-limiting)依赖它。如果你的后端能在一次往返中读取和写入多个键，你也可以实现 `cache.ManyStore` 的 `GetMany` 和 `PutMany` 方法，`cache.Many` 和 `cache.PutMany` 将会使用它们。如果你的后端会保留过期值直到有东西删除它们，请实现 `cache.PruningStore` 的 `Prune` 方法，`cache:prune` 会调用它。

在 `bootstrap/app.go` 的 `Register` 选项中按名称注册你的存储。在这个例子中，`stores` 是你自己的一个包，其中包含 Memcached 存储：

```go
return laravel.Options{
	// ...

	Register: func(app *laravel.Registrar) error {
		app.CacheStore("memcached", stores.NewMemcachedStore(
			app.Env().String("MEMCACHED_ADDR", "127.0.0.1:11211"),
		))

		return nil
	},
}
```

[扩展包](/go/docs/packages#what-a-package-can-add)在其 `Register` 方法中用 `app.CacheStore` 以同样的方式注册存储。接下来，在 `.env` 文件中选择该存储：

```ini
CACHE_STORE=memcached
```

这个名称在任何可以使用存储名称的地方都能用，例如 `cache.Named(r, "memcached")` 或 `CACHE_FAILOVER_STORES=memcached,memory`。与内置存储同名的存储（例如 `redis`）会替换内置存储。

<a name="testing"></a>
## 测试

测试使用 `memory` 存储，如[配置测试](/go/docs/testing#configuring-your-tests)所述。每个测试都以自己的应用运行，并从空缓存开始。`client.Context()` 携带测试的应用，因此你可以在测试中把它传给 `cache` 包中的任何函数：

```go
package feature_test

import (
	"testing"

	"go.laravel.com/cache"

	"app/tests"
)

func TestReportsAreCached(t *testing.T) {
	client := tests.New(t)

	client.Get("/reports/monthly").AssertOK()

	cached, err := cache.Has(client.Context(), "report:monthly")
	if err != nil || !cached {
		t.Errorf("the monthly report isn't cached (%v)", err)
	}
}
```

缓存值按应用的时钟过期，因此你可以使用[时间旅行](/go/docs/testing#time-travel)测试值过期后的行为，例如 `client.Travel(2 * time.Hour)`，而不必等待。
