# 队列

- [简介](#introduction)
    - [连接与队列](#connections-and-queues)
- [配置](#configuration)
    - [驱动](#drivers)
    - [jobs 表](#the-jobs-table)
    - [Redis](#redis)
    - [Amazon SQS](#amazon-sqs)
    - [Laravel Cloud](#laravel-cloud)
    - [定义自己的连接](#defining-your-own-connections)
- [创建任务](#creating-jobs)
    - [任务中的模型](#models-in-jobs)
    - [任务中的服务](#services-in-jobs)
    - [任务名称](#job-names)
- [分发任务](#dispatching-jobs)
    - [连接、队列与延迟](#connections-queues-and-delays)
    - [数据库事务](#jobs-and-database-transactions)
    - [同步分发](#synchronous-dispatching)
    - [批量分发任务](#dispatching-jobs-in-bulk)
    - [防抖任务](#debounced-jobs)
- [重试与超时](#job-options)
    - [限制错误次数](#limiting-errors)
- [任务内部](#inside-a-job)
    - [释放、删除与失败](#releasing-deleting-and-failing)
    - [处理失败](#handling-failures)
- [任务中间件](#job-middleware)
    - [定义中间件](#defining-middleware)
    - [为任务分配中间件](#assigning-middleware-to-jobs)
- [任务链](#job-chains)
    - [向链中添加任务](#adding-jobs-to-the-chain)
    - [链失败](#chain-failures)
- [任务批](#job-batches)
    - [批记录表](#the-batches-tables)
    - [批回调](#batch-callbacks)
    - [链与批](#chains-and-batches)
    - [添加任务与取消批](#adding-jobs-and-cancelling-batches)
    - [检查批](#inspecting-batches)
    - [批失败](#batch-failures)
    - [清理批](#pruning-batches)
- [运行工作进程](#running-the-worker)
    - [工作进程选项](#worker-options)
    - [工作进程并发](#worker-concurrency)
    - [在生产环境运行工作进程](#running-workers-in-production)
    - [在 Laravel Cloud 上运行工作进程](#laravel-cloud-workers)
    - [重启工作进程](#restarting-workers)
    - [暂停队列](#pausing-queues)
    - [统计任务数量](#counting-jobs)
- [失败的任务](#failed-jobs)
- [事件](#events)
- [编写驱动](#writing-a-driver)
- [测试](#testing)
    - [伪造队列](#faking-the-queue)
    - [测试任务](#testing-a-job)
    - [测试链](#testing-chains)
    - [测试批](#testing-batches)
    - [测试工作进程](#testing-the-worker)

<a name="introduction"></a>
## 简介

构建 Web 应用时，有些工作如果让用户等着完成就太耗时了，例如转码上传的播客或发送一批邮件。队列让你可以把这类工作作为任务推迟处理，应用立即响应，而由独立的队列工作进程在后台完成。

Laravel 为数据库、Redis、Amazon SQS 和 Laravel Cloud 的托管队列提供同一套队列 API，因此当你从一种后端切换到另一种时，任务无需改动。每个任务都是一个结构体，带有 `Handle` 方法，当通过 `laravel queue:work` 启动的工作进程取到它时便会运行。

对于即使崩溃丢失也能接受的快速工作，[`r.Background`](/go/docs/context#background-work) 会在当前进程中运行，不经过队列。有些功能也会替你排队：当用 `Queue` 代替 `Send` 时，[邮件](/go/docs/mail#queueing-mail)和[通知](/go/docs/notifications#queueing-notifications)会由工作进程发送，而[排队监听器](/go/docs/events#queued-listeners)会在队列上运行事件的监听器。

<a name="connections-and-queues"></a>
### 连接与队列

分发任务之前，先弄清连接与队列的区别很重要。连接是保存任务的后端，例如你的数据库或 Redis 服务器。队列是连接上一个有名字的任务列表，一个连接可以有任意多个队列。

分发任务时如果不指定队列，它会被推送到连接的 `default` 队列。使用独立的队列可以让你对工作划分优先级。例如，你可以把紧急任务推到 `high` 队列，并指示工作进程优先处理它们：

```shell
laravel queue:work --queue=high,default
```

<a name="configuration"></a>
## 配置

默认情况下，Laravel 使用 `database` 队列连接，把排队的任务保存在默认数据库连接的 `jobs` 表中。没有 `DATABASE_URL` 的应用会改用 `sync` 连接，该连接在任务分发的当下就运行它。你可以通过环境变量选择其他连接或自定义默认值：

| 变量 | 设置内容 | 默认值 |
| --- | --- | --- |
| `QUEUE_CONNECTION` | 默认连接 | `database`，没有数据库时为 `sync` |
| `DB_QUEUE_CONNECTION`、`DB_QUEUE_TABLE`、`DB_QUEUE` | `database` 连接的[数据库连接](/go/docs/database#using-more-than-one-database)、表和默认队列 | 默认数据库、`jobs` 和 `default` |
| `REDIS_QUEUE_CONNECTION`、`REDIS_QUEUE` | `redis` 连接的 Redis 连接和默认队列 | `default` 和 `default` |
| `DB_QUEUE_FAILED_CONNECTION`、`DB_QUEUE_FAILED_TABLE` | [失败的任务](#failed-jobs)存放的位置 | 默认数据库和 `failed_jobs` |

[Amazon SQS](#amazon-sqs) 和 [Laravel Cloud](#laravel-cloud) 连接有各自的环境变量。

<a name="drivers"></a>
### 驱动

Laravel 内置了几种队列驱动：

| 驱动 | 行为 |
| --- | --- |
| `database` | 把任务存放在某个[数据库连接](/go/docs/database)的[表](#the-jobs-table)中 |
| `redis` | 把任务存放在 [Redis](#redis) 中 |
| `sqs` | 把任务推送到 [Amazon SQS](#amazon-sqs) 队列 |
| `cloud` | 把任务推送到 [Laravel Cloud 的托管队列](#laravel-cloud) |
| `sync` | 在当前进程中于分发时立即运行每个任务，并从分发调用中返回它的错误 |
| `discard` | 丢弃分发的任务，不运行它们 |

`sync` 驱动适合本地开发时不想单独运行工作进程的场景，Laravel 在测试中默认使用它。要完全关闭排队工作，请设置 `QUEUE_CONNECTION=discard`。

<a name="the-jobs-table"></a>
### jobs 表

`database` 驱动把排队的任务存放在 `jobs` 表中，并把永久[失败的任务](#failed-jobs)移到 `failed_jobs` 表，方便你之后检查和重试。应用的 `create_jobs_table` 迁移会使用 `queue.CreateTables(ctx)` 创建这些表以及[批记录表](#the-batches-tables)，因此在分发任务之前请先运行迁移：

```shell
laravel migrate
```

如果需要把队列表添加到已有应用，请在一个[迁移](/go/docs/migrations)中调用 `queue.CreateTables(ctx)`。它会使用你配置的表名（`DB_QUEUE_TABLE` 和 `DB_QUEUE_FAILED_TABLE`）创建 `jobs`、`failed_jobs`、`job_batches` 和 `job_batch_jobs`。无论使用哪种队列驱动，永久失败的任务都会写入 `failed_jobs`，[Laravel Cloud](#laravel-cloud) 除外——托管队列会把失败的任务保存在 Laravel Cloud 控制台中，你可以在那里检查、重试或删除它们。如果你宁愿丢弃失败的任务也不愿保存它们，请在选项的 [`configure` 函数](/go/docs/configuration#changing-laravels-configuration)中设置 `cfg.Queue.Failed.Discard`：

```go
// bootstrap/app.go
func configure(cfg *config.Config, env *config.Env) {
	cfg.Queue.Failed.Discard = true
}
```

<a name="redis"></a>
### Redis

要把排队的任务存放在 Redis 中，请配置一个 [Redis 连接](/go/docs/redis#configuration)并设置 `QUEUE_CONNECTION=redis`。`redis` 队列连接使用 `default` Redis 连接，该连接由 `REDIS_URL` 和 `REDIS_DB` 设置，默认指向 `redis://127.0.0.1:6379` 的 0 号数据库。

请把排队的任务存放在与[缓存](/go/docs/cache)不同的 Redis 数据库中，因为清空缓存会清除该数据库中的每一个键。默认情况下，`default` Redis 连接使用 0 号数据库，`cache` 连接使用 1 号数据库。如果你的 `REDIS_URL` 指定了数据库编号，两个连接就会共用它，此时你应该为队列添加一个专用的 Redis 连接，并把 `REDIS_QUEUE_CONNECTION` 设为它的名字：

```go
// bootstrap/app.go
func configure(cfg *config.Config, env *config.Env) {
	cfg.Redis.Connections["queues"] = config.RedisConnection{
		URL: env.String("REDIS_QUEUES_URL", "redis://queues.internal:6379"),
	}
}
```

由于 Laravel 不会给队列键加前缀，不同应用应使用各自的 Redis 服务器或数据库。失败的任务和[任务批](#job-batches)仍然写入你的数据库，因此如果你使用它们，请保留 [jobs 表迁移](#the-jobs-table)。

<a name="blocking"></a>
#### 阻塞等待

默认情况下，空闲的工作进程会先休眠 `--sleep` 秒再轮询新任务。使用 `BlockFor` 后，工作进程会改为在 Redis 上最多等待这么久，一旦有任务推入就立即认领。请在 `configure` 函数中为 `redis` 连接设置 `BlockFor`：

```go
redisQueue := cfg.Queue.Connections["redis"]
redisQueue.BlockFor = 5 * time.Second
cfg.Queue.Connections["redis"] = redisQueue
```

<a name="amazon-sqs"></a>
### Amazon SQS

要使用 [Amazon SQS](https://aws.amazon.com/sqs/) 作为队列后端，请设置 `QUEUE_CONNECTION=sqs`。你可以使用以下环境变量配置 `sqs` 连接：

| 变量 | 描述 | 默认值 |
| --- | --- | --- |
| `AWS_DEFAULT_REGION` | AWS 区域 | [AWS 找到的区域](/go/docs/filesystem#aws-credentials)，例如 `AWS_REGION` |
| `AWS_ACCESS_KEY_ID`、`AWS_SECRET_ACCESS_KEY`、`AWS_SESSION_TOKEN` | AWS 凭证 | [默认凭证链](/go/docs/filesystem#aws-credentials)，例如容器的 IAM 角色 |
| `SQS_PREFIX` | 队列的基础 URL，例如 `https://sqs.us-east-1.amazonaws.com/123456789012` | 按名称查找每个队列的 URL |
| `SQS_SUFFIX` | 追加到每个队列名称的后缀，例如 `-production` | 无 |
| `SQS_QUEUE` | 连接的默认队列 | `default` |
| `AWS_ENDPOINT_URL_SQS` | 自定义 SQS 端点，例如本地模拟器 | 该区域的 AWS 端点 |
| `SQS_OVERFLOW_ENABLED`、`SQS_OVERFLOW_STORE` | 把超出 SQS 限制的载荷存放在缓存存储中 | 关闭，使用默认缓存存储 |

每个队列名称直接映射到一个 SQS 队列。结合上面的前缀和后缀，`emails` 队列会解析为 `https://sqs.us-east-1.amazonaws.com/123456789012/emails-production`。由于 Laravel 不会创建 SQS 队列，请先在 AWS 中创建它们。要启用长轮询，让空闲的工作进程高效地等待新任务，请在 AWS 中设置每个队列的接收消息等待时间，最长 20 秒。

你可以分发延迟超过 SQS 15 分钟上限的任务，Laravel 会保留它们直到到期。由于来自 SQS 的失败任务会写入 [`failed_jobs` 表](#the-jobs-table)，除非你丢弃失败的任务，否则请保留该迁移。

<a name="fifo-queues"></a>
#### FIFO 队列

任何以 `.fifo` 结尾的队列名称都会被当作 SQS FIFO 队列，它按分发顺序逐个处理每个消息组中的任务。设置 `SQS_SUFFIX` 时，Laravel 会把它插到 `.fifo` 之前，因此 `orders.fifo` 会变成 `orders-production.fifo`。使用 `OnGroup` 分配消息组；未分配消息组的任务会共用一个组。例如，下面的处理器为每位客户分配各自的组，这样一位客户的订单会按下了订单的顺序发货，而其他客户的订单则并行发货：

```go
func Ship(r *web.Request) *web.Response {
	order, err := model.FromRoute[models.Order](r, "order")
	if err != nil {
		return web.Fail(err)
	}

	_, err = queue.OnQueue("orders.fifo").
		OnGroup(fmt.Sprintf("customer-%d", order.CustomerID)).
		Dispatch(r, jobs.ShipOrder{OrderID: order.ID})
	if err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

使用 `OnGroup` 分发的[链](#job-chains)或[批](#job-batches)会把它所有的任务都放入该组。

SQS FIFO 队列会丢弃去重 ID 与最近五分钟内分发的其他任务相同的任务。默认情况下，Laravel 为每次分发生成唯一的 ID，因此重复分发会分别运行。如果你希望改为对任务去重，例如客户两次点击发货按钮时，请传入自己的 `DeduplicationID`：

```go
_, err := queue.OnQueue("orders.fifo").
	DeduplicationID(fmt.Sprintf("ship-order-%d", order.ID)).
	Dispatch(r, jobs.ShipOrder{OrderID: order.ID})
```

一个去重 ID 对应一个任务。使用 `DeduplicationID` 分发的链会把它交给链中的第一个任务，而 `Bulk` 或包含多个任务的批会分发失败，因为队列只会保留其中的第一个。

SQS FIFO 队列不支持逐消息延迟，因此请把延迟任务分发到标准队列。其他驱动会忽略 `OnGroup` 和 `DeduplicationID`。

<a name="large-payloads"></a>
#### 大载荷

SQS 消息限制为 1 MiB，分发更大的任务会返回错误。要支持更大的载荷，请设置 `SQS_OVERFLOW_ENABLED=true`。这样超大载荷会存放在你的[缓存](/go/docs/cache)中，而 SQS 消息只携带缓存键。设置 `SQS_OVERFLOW_STORE` 可选择特定的存储，省略则使用默认存储。请确保使用所有进程共享的缓存存储，例如 `database` 或 `redis`，以便所有工作进程都能读取载荷。

<a name="laravel-cloud"></a>
### Laravel Cloud

在 [Laravel Cloud](https://laravel.com/cloud) 上，托管队列提供完全托管、自动伸缩的队列基础设施，无需任何 AWS 设置。由于托管队列会自动伸缩以吸收任务的突发高峰，你无需预置 SQS 队列、管理 IAM 凭证或自行规划队列服务器的规模。启用了托管队列的应用会自动获得一个预配置的 `cloud` 连接；设置 `QUEUE_CONNECTION=cloud` 即可将它用作默认连接。

托管队列由 SQS 支撑，因此支持 [`sqs` 驱动](#amazon-sqs)的所有功能，包括 [FIFO 队列](#fifo-queues)和[大载荷](#large-payloads)。你可以在 Laravel Cloud 的队列设置中开启载荷溢出，或使用 `CLOUD_QUEUE_OVERFLOW_ENABLED` 和 `CLOUD_QUEUE_OVERFLOW_STORE`。Laravel Cloud 控制台会跟踪每个任务的进度，并保存永久失败的任务，而不是把它们写入你的 `failed_jobs` 表，因此你可以直接在控制台中检查、重试或删除失败的任务。

<a name="defining-your-own-connections"></a>
### 定义自己的连接

当你需要额外的连接时，例如一个 `reports` 连接把任务存放在 `reporting` [数据库连接](/go/docs/database#using-more-than-one-database)的 `report_jobs` 表中，请在选项的 [`configure` 函数](/go/docs/configuration#changing-laravels-configuration)中把它添加到 `cfg.Queue.Connections`。Laravel 调用 `configure` 时，默认连接已经就位（应用及其测试都是如此），多个连接可以共用同一个驱动但使用不同的设置：

```go
// bootstrap/app.go
func configure(cfg *config.Config, env *config.Env) {
	cfg.Queue.Connections["reports"] = config.QueueConnection{
		Driver:     "database",
		Connection: "reporting",
		Table:      "report_jobs",
		Queue:      "reports",
	}
}
```

之后，你就可以按名称向该连接分发任务，如[连接、队列与延迟](#connections-queues-and-delays)所示。

<a name="creating-jobs"></a>
## 创建任务

任务是一个带有 `Handle(ctx context.Context) error` 方法的结构体。新建应用把任务放在 `jobs` 包中，并在 `jobs.All` 中列出每种任务类型的一个值，这样工作进程运行时就能找到任务的类型。`make:job` 命令会写入一个新任务并将其加入该列表：

```shell
laravel make:job ProcessPodcast
```

例如，假设有一个播客发布应用，它会在发布前处理每个上传的单集。这个任务接收播客的 ID，并在运行时读取 `models.Podcast`：

```go
// jobs/process_podcast.go
package jobs

import (
	"context"

	"go.laravel.com/model"

	"app/models"
	"app/store"
)

type ProcessPodcast struct {
	PodcastID int64
}

func (j ProcessPodcast) Handle(ctx context.Context) error {
	podcast, err := model.Find[models.Podcast](ctx, j.PodcastID)
	if err != nil {
		return err
	}

	return store.ProcessPodcast(ctx, podcast)
}
```

手动编写任务时，请自己把它加入 `jobs.All`：

```go
// jobs/jobs.go
package jobs

var All = []any{
	ProcessPodcast{},
}
```

任务也可以放在你自己的包中，与分发它的代码相邻。例如，`FulfillOrder` 任务可以放在 `store` 中，与把它排入队列的 `store.PlaceOrder` 函数相邻。如果 `FulfillOrder` 放在 `jobs` 中，它执行工作时要导入 `store`，而 `store` 又要导入 `jobs` 来分发它，Go 不允许这种循环导入。要编写这样的任务，请在类型前写上它的包名：

```shell
laravel make:job store.FulfillOrder
```

该命令会写入 `store/fulfill_order.go`，并在 `jobs.All` 中列出 `store.FulfillOrder{}`。要深入了解如何组织应用的包，请查看结构指南中[添加自己的包](/go/docs/structure#adding-your-own-packages)一节。

由于队列会把任务的导出字段以 JSON 形式保存到工作进程运行它为止，任务应携带普通数据或[模型](#models-in-jobs)，而不是数据库连接或打开的文件。`json` 标签可以重命名字段，`json:"-"` 则会排除某个字段。

任务成功时 `Handle` 返回 `nil`，失败时返回错误。它的 `ctx` 携带你的应用，因此任务像命令一样通过 `ctx` 访问数据库、缓存、队列和配置，只是没有 HTTP 请求、会话或已登录用户。Laravel 会把分发任务的那个上下文的[日志值](/go/docs/context#adding-to-the-context)（例如当前租户）带入任务的 `ctx`。

<a name="models-in-jobs"></a>
### 任务中的模型

任务可以直接把[模型](/go/docs/models)存为字段，而不必保存 ID 再自行读取记录。给模型字段打上 `queue:"model"` 标签，队列就只保存模型的 ID。在 `Handle` 运行之前，工作进程会重新读取该行，因此你的任务始终使用最新数据：

```go
// jobs/send_welcome_email.go
package jobs

import (
	"context"

	"app/models"
)

type SendWelcomeEmail struct {
	User models.User `queue:"model"`
}

func (j SendWelcomeEmail) Handle(ctx context.Context) error {
	// Send the welcome email to j.User.Email...

	return nil
}
```

分发时请传入已保存的模型，例如 `jobs.SendWelcomeEmail{User: user}`，因为没有 ID 的模型会导致分发失败。`*models.User` 字段同样只保存用户的 ID，并且可以为 nil；`[]models.User` 字段会保存每个用户的 ID。关联不会被保存，因此请自行加载 `Handle` 需要的关联，例如 `model.Load(ctx, &j.User, "posts")`。

如果模型位于[另一个数据库](/go/docs/database#using-more-than-one-database)（例如报表数据库），请在标签中指定它的连接：

```go
type SummarizeRegion struct {
	Region models.Region `queue:"model,connection=reporting"`
}
```

如果任务运行时模型的行已不存在，工作进程会删除该任务而不运行它。例如，没必要给已经删除账户的用户发送欢迎邮件，而且重试任务也无法让那行数据回来。工作进程会以 `INFO` 级别记录每个这样删除的任务，指出缺失的模型及其 ID，并且该任务的 [`JobProcessed`](#events) 事件会报告 `queue.MissingModels` 结果。对于切片字段，工作进程会略去行已不存在的模型，任务用其余模型运行。

当被删除的任务属于一个[链](#job-chains)时，链的其余部分不会运行，而且由于没有任务失败，[链的 `Catch` 回调](#chain-failures)也不会被调用。在[批](#job-batches)中，该任务及其链的其余部分计为已跳过，因此批仍可完成并运行它的 `Then` 回调。

如果某行被删除意味着出了问题，例如付款任务的发票本不该消失，或者某个链必须在 `Catch` 中撤销先前的步骤，请设置 `FailWhenMissingModels` 选项，改为用 `*queue.MissingModelsError` 让任务永久失败：

```go
func (ChargeInvoice) JobOptions() queue.Options {
	return queue.Options{FailWhenMissingModels: true}
}
```

即使使用了 `FailWhenMissingModels`，失败任务的 `Failed` 方法也不会运行，因为工作进程无法读取任务的模型传给该方法。

[排队监听器](/go/docs/events#queued-listeners)的任务也可以在 `queue:"model"` 字段中保存模型。例如，`model.Created[models.User]` 的排队监听器可以把 `e.Model` 放进其任务的 `queue:"model"` 字段。

<a name="services-in-jobs"></a>
### 任务中的服务

任务的字段只保存数据和模型，因此需要你自己的服务（例如支付提供方的客户端）的任务无法携带该服务。任务应改为通过 `services.From` 从 `ctx` 访问应用的[服务](/go/docs/services)：

```go
// jobs/charge_invoice.go
package jobs

import (
	"context"

	"app/services"
)

type ChargeInvoice struct {
	InvoiceID int64
}

func (j ChargeInvoice) Handle(ctx context.Context) error {
	return services.From(ctx).Billing.Charge(ctx, j.InvoiceID)
}
```

任务的 `Failed` 方法、它的中间件以及批的回调同样通过各自的 `ctx` 访问服务。在测试中，任务使用测试的应用运行，因此[替换服务](#testing-a-job)的测试会把替换后的服务交给它的任务。

任务运行时没有分发它的用户，因此当任务需要该用户时，请通过模型字段把用户传给它。要运行读取已登录用户或检查权限的代码，请使用 [`auth.WithUser`](/go/docs/authentication#retrieving-the-logged-in-user) 让该用户登录。

<a name="job-names"></a>
### 任务名称

Laravel 会把每个任务的名称记录在队列载荷中，工作进程运行任务时按该名称找到任务的类型。默认情况下，名称是类型所在的包路径和类型名，例如 `app/jobs.ProcessPodcast`。如果你重命名或移动了该类型，队列中已有的任务就找不到可运行的类型。为了让任务名称在重构后保持稳定，请给它一个 `JobName` 方法：

```go
func (ProcessPodcast) JobName() string { return "podcasts.process" }
```

队列中已有的任务会保留它们被保存时的字段。你新增的字段从这些旧任务中读出的是零值，因此请选择一个能表达旧任务含义的零值。重命名字段时，请把旧名称保留在 `json` 标签中，以便之前排队的任务仍能解码。例如，这个任务把 `PodcastID` 重命名为 `EpisodeID`，并新增了 `IncludeTimestamps`，对于在它之前排队的任务，该字段为 false：

```go
type TranscribeEpisode struct {
	EpisodeID         int64 `json:"PodcastID"`
	IncludeTimestamps bool
}
```

如果你给任务新增模型字段，请使用指针或切片；对于队列中已有的任务，它们会读出 nil 或空值。

<a name="dispatching-jobs"></a>
## 分发任务

写好任务后，把它传给 `queue.Dispatch` 即可分发，该函数会把任务推送到默认队列连接。下面的处理器创建一个播客并将它排队进行后台处理：

```go
package podcasts

import (
	"go.laravel.com/model"
	"go.laravel.com/queue"
	"go.laravel.com/web"

	"app/jobs"
	"app/models"
)

func Store(r *web.Request) *web.Response {
	var form struct {
		Title string `json:"title"`
	}
	if err := r.BindInto(&form); err != nil {
		return web.Fail(err)
	}

	podcast := models.Podcast{Title: form.Title}
	if err := model.Create(r, &podcast); err != nil {
		return web.Fail(err)
	}

	if _, err := queue.Dispatch(r, jobs.ProcessPodcast{PodcastID: podcast.ID}); err != nil {
		return web.Fail(err)
	}

	return web.Redirect("/podcasts")
}
```

`Dispatch` 返回任务的 `queue.JobID`，它与 `queue.AttemptOf(ctx).ID()` 返回的 ID 以及[失败任务](#failed-jobs)命令显示的 ID 一致。你可以从处理器、命令、调度任务、监听器或其他任务中分发任务。处理器传 `r`，其他则传它们收到的 `ctx`。

<a name="connections-queues-and-delays"></a>
### 连接、队列与延迟

有时任务属于另一个连接或队列，或者不应立即运行。请以 `queue.OnConnection`、`queue.OnQueue` 或 `queue.Delay` 开始分发，并在 `Dispatch` 之前链接其他调用：

```go
_, err := queue.OnConnection("reports").
	OnQueue("podcasts").
	Delay(10*time.Minute).
	Dispatch(r, jobs.ProcessPodcast{PodcastID: podcast.ID})
```

当任务需要在某个时刻运行，例如活动开始前一小时的提醒，请使用 `queue.DelayUntil`，而不是自己计算延迟。延迟按应用的时钟倒计时，因此[时间旅行](/go/docs/testing#time-travel)的测试会看到它预期的延迟：

```go
_, err := queue.DelayUntil(event.StartsAt.Add(-time.Hour)).
	Dispatch(r, jobs.SendReminder{EventID: event.ID})
```

已经过去的时间会立即运行任务，不再等待。`sync` 连接忽略延迟，立即运行任务。

要让某个任务的每次分发默认都进入特定队列，请在任务自身上设置 [`Queue` 选项](#job-options)，例如 `queue.Options{Queue: "podcasts"}`。分发时调用 `OnQueue` 会覆盖该默认值。

<a name="jobs-and-database-transactions"></a>
### 数据库事务

当你在[数据库事务](/go/docs/database#transactions)内部使用事务的 `ctx` 分发任务时，Laravel 会等到最外层事务提交后才把任务推送到队列，并在事务回滚时丢弃它。这确保工作进程绝不会在任务的数据库记录可见之前尝试处理它：

```go
err := db.Transaction(r, func(ctx context.Context) error {
	podcast := models.Podcast{Title: form.Title}
	if err := model.Create(ctx, &podcast); err != nil {
		return err
	}

	_, err := queue.Dispatch(ctx, jobs.ProcessPodcast{PodcastID: podcast.ID})

	return err
})
```

在事务内部，`Dispatch` 立即返回 `JobID`，并在事务提交后推送任务。`Bulk`、[链](#job-chains)和[批](#job-batches)也会等待提交。如果提交后推送队列失败，你的数据仍保持提交状态，而 `db.Transaction` 会报告该错误而不是返回它，详见[提交之后的工作](/go/docs/database#after-commit-work)。

在事务内部分发的[事件](/go/docs/events#database-transactions)也会等到事务提交后才运行。

<a name="synchronous-dispatching"></a>
### 同步分发

如果你想在当前进程中立即执行任务，而不是把它推送到队列，例如在一个手动运行并想看着它结束的命令中，请调用 `queue.DispatchSync`：

```go
err := queue.DispatchSync(r, jobs.ProcessPodcast{PodcastID: podcast.ID})
```

任务会走完它正常的生命周期，包括它的[中间件](#job-middleware)，`DispatchSync` 会返回 `Handle` 的任何错误。与 `Dispatch` 不同，即使在已开启的数据库事务内部，它也会立即运行，因此任务能看到该事务尚未提交的写入。

<a name="dispatching-jobs-in-bulk"></a>
### 批量分发任务

要一次排队许多任务，例如为播客的每位订阅者各排一个，请把它们或它们的类型化切片传给 `queue.Bulk`。Laravel 会用尽可能少的后端请求发送它们，而不是逐个推送：

```go
subscriberIDs, err := db.Table("subscribers").
	WhereEq("podcast_id", podcast.ID).
	Pluck[int64](r, "id")
if err != nil {
	return web.Fail(err)
}

notify := make([]jobs.NotifySubscriber, len(subscriberIDs))
for i, id := range subscriberIDs {
	notify[i] = jobs.NotifySubscriber{PodcastID: podcast.ID, SubscriberID: id}
}

if _, err := queue.OnQueue("notifications").Bulk(r, notify); err != nil {
	return web.Fail(err)
}
```

`Bulk` 按顺序返回任务的 ID。如果推送中途失败，较早的任务可能已经排队。当你需要一起跟踪一组任务或在它们完成后运行回调时，请改用[任务批](#job-batches)。

<a name="debounced-jobs"></a>
### 防抖任务

当任务可能在短时间内被反复分发时，你可能只希望最后一次分发执行。例如，如果一篇文章在几秒内被编辑了三次，它的搜索索引只需要更新一次。请设置 `DebounceFor` 选项并添加 `DebounceID` 方法，把应相互取代的分发归为一组：

```go
type UpdateSearchIndex struct {
	PostID int64
}

func (UpdateSearchIndex) JobOptions() queue.Options {
	return queue.Options{DebounceFor: 30 * time.Second}
}

func (j UpdateSearchIndex) DebounceID() string {
	return strconv.FormatInt(j.PostID, 10)
}

func (j UpdateSearchIndex) Handle(ctx context.Context) error {
	// Update the post's search index...

	return nil
}
```

每次分发都要等待 30 秒才有资格运行。当它轮到执行时，如果同一篇文章有更新的分发仍在等待，工作进程会丢弃它。如果没有 `DebounceID` 方法，该任务类型的每次分发都会取代之前的那些。

如果编辑持续不断，每次分发都会无限重置窗口。要限制总延迟，请设置 `MaxWait`。一旦最早等待的分发达到该时长，下一次分发就会立即运行：

```go
return queue.Options{DebounceFor: 30 * time.Second, MaxWait: 2 * time.Minute}
```

Laravel 在默认[缓存](/go/docs/cache)存储中跟踪防抖状态，因此请确保使用共享存储，例如 `database` 或 `redis`。由于 `sync` 连接会立即执行任务，它不会对分发进行防抖。

<a name="job-options"></a>
## 重试与超时

默认情况下，返回错误或发生 panic 的任务只尝试一次，不会重试。调用其他服务的任务可能在第二次尝试时成功，因此你可以在 `JobOptions` 方法中配置重试、退避延迟和执行超时：

```go
func (ProcessPodcast) JobOptions() queue.Options {
	return queue.Options{
		Queue:   "podcasts",
		Tries:   3,
		Backoff: []time.Duration{10 * time.Second, time.Minute},
		Timeout: 2 * time.Minute,
	}
}
```

使用这些选项，失败的任务会在第二次尝试前等待 10 秒，在第三次尝试前等待一分钟，然后永久失败。`Backoff` 中的每一项设置对应重试前的等待时间，最后一个时长会用于之后的所有重试。

| 选项 | 描述 | 默认值 |
| --- | --- | --- |
| `Queue` | 分发未调用 `OnQueue` 时使用的默认队列 | 连接的默认队列 |
| `Tries` | 最大尝试次数，包括释放 | `1` |
| `Backoff` | 每次重试前的等待时间 | 无延迟 |
| `Timeout` | 单次尝试的最长时间 | 60 秒 |
| `RetryFor` | 分发后可重试的时间窗口，替代 `Tries` | 无限制 |
| `MaxErrors` | [停止重试](#limiting-errors)前的最大失败尝试次数 | 由 `Tries` 决定 |
| `DebounceFor`、`MaxWait` | [防抖任务](#debounced-jobs)的去重窗口 | 不防抖 |
| `FailWhenMissingModels` | [模型行缺失](#models-in-jobs)时让任务失败 | 删除任务 |

工作进程会在它从队列读取的任务上调用 `JobOptions`，因此更新该方法后，一旦部署新代码，队列中已有的任务也会应用新设置。由于该方法接收任务，它还可以根据任务的字段返回选项，例如由分发代码选定的 `Tries`。

当任务超过它的 `Timeout` 时，工作进程会结束该次尝试的 `ctx`，并以 `*queue.TimeoutError` 使这次尝试失败。Go 无法从外部停止 goroutine，因此请把 `ctx` 传给任务发起的查询和请求，上下文结束时它们就会停止。

当尝试失败而任务将被重试时，工作进程会以警告级别记录错误。一旦任务永久失败，工作进程会把它记录到[失败任务表](#failed-jobs)，调用它的 [`Failed` 方法](#handling-failures)，并报告该错误——报告会记录错误并把它传递给你的[错误上报](/go/docs/errors#reporting-errors)。带 `RetryFor` 的任务，如果它的窗口会在下次尝试之前结束，就会立即永久失败，失败记录保留该次尝试的错误。

<a name="limiting-errors"></a>
### 限制错误次数

反复[释放自己](#releasing-deleting-and-failing)的任务（例如等待外部速率限制的任务）可能需要很多次尝试，但当意外错误发生时仍应快速失败。把 `RetryFor` 与 `MaxErrors` 搭配使用，任务就能在时间窗口内持续释放，同时在达到设定错误次数后永久失败：

```go
func (SyncContacts) JobOptions() queue.Options {
	return queue.Options{RetryFor: time.Hour, MaxErrors: 3}
}
```

工作进程在默认[缓存](/go/docs/cache)存储中跟踪错误计数，因此请使用共享存储，例如 `database` 或 `redis`。

<a name="inside-a-job"></a>
## 任务内部

任务可以调用 `queue.AttemptOf(ctx)` 查看当前执行。`Number()` 返回尝试次数（从 1 开始），`ID()` 返回任务的 `JobID`：

```go
func (j ProcessPodcast) Handle(ctx context.Context) error {
	attempt := queue.AttemptOf(ctx)
	slog.InfoContext(ctx, "processing podcast", "id", attempt.ID(), "run", attempt.Number())

	// ...

	return nil
}
```

你还可以用 `Name()`、`Connection()` 和 `Queue()` 查看当前任务的名称、连接和队列。

<a name="releasing-deleting-and-failing"></a>
### 释放、删除与失败

任务还可以通过从 `Handle` 返回队列提供的某个错误来控制自己的生命周期。例如，下面的任务在播客被删除时删除自己，在音频仍在上传时把自己释放回队列：

```go
func (ProcessPodcast) JobOptions() queue.Options {
	return queue.Options{RetryFor: time.Hour}
}

func (j ProcessPodcast) Handle(ctx context.Context) error {
	podcast, err := model.Find[models.Podcast](ctx, j.PodcastID)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return queue.Delete()
	case err != nil:
		return err
	case !podcast.Uploaded:
		return queue.Release(30 * time.Second)
	}

	// Process the uploaded podcast...

	return nil
}
```

- `queue.Release(delay)` 把任务推回它的队列，在给定延迟后再次运行。释放会计入 `Tries`，因此频繁释放的任务应改用 `RetryFor`，如[限制错误次数](#limiting-errors)所示。
- `queue.Delete()` 从队列中移除任务，不重试。
- `queue.Fail(err)` 用 `err` 让任务永久失败，不再重试。

任何其他错误都会使尝试失败，如果任务的选项允许，工作进程会重试它。唯一的例外是[速率限制](/go/docs/rate-limiting#outside-a-request)的 `*rate.TooManyAttemptsError`：返回它会释放任务回队列，直到速率限制允许它运行；如果这段等待会超出它的 `RetryFor`，任务将永久失败。

<a name="handling-failures"></a>
### 处理失败

当任务永久失败时，你可能想通知用户或清理未完成的工作。在 `Handle` 旁边添加一个 `Failed` 方法，工作进程会用导致任务失败的错误调用它。例如，下面的方法把错误记录到播客上，这样应用就可以向播客的所有者显示出了什么问题：

```go
func (j ProcessPodcast) Failed(ctx context.Context, err error) error {
	_, updateErr := db.Table("podcasts").
		WhereEq("id", j.PodcastID).
		Update(ctx, db.Values{"failure": err.Error()})

	return updateErr
}
```

`Failed` 接收从保存的载荷解码出的任务新副本，其中的模型字段会重新读取，因此 `Handle` 对其自身副本所做的修改不会带过来。工作进程会记录 `Failed` 返回的任何错误。

<a name="job-middleware"></a>
## 任务中间件

当多个任务共用相同的守卫或速率限制逻辑时，例如保持在邮件提供方的发送上限内或跳过未验证用户，请把它抽取到任务中间件中，而不是在每个 `Handle` 方法里重复。要防止任务与自身重叠，请围绕[缓存锁](/go/docs/cache#atomic-locks)构建一个中间件。

<a name="defining-middleware"></a>
### 定义中间件

任务中间件是一个 `queue.Middleware`：一个接收本次尝试的 `ctx` 以及代表任务其余部分的 `next` 函数的函数。例如，下面的中间件把所有工作进程的邮件任务[速率限制](/go/docs/rate-limiting#outside-a-request)在每秒 14 个。当任务超出限制时，`rate.Attempt` 返回 `*rate.TooManyAttemptsError`，工作进程会把任务释放回队列，直到有可用容量：

```go
// jobs/middleware.go
package jobs

import (
	"context"

	"go.laravel.com/rate"
)

func MailRateLimit(ctx context.Context, next func(ctx context.Context) error) error {
	if _, err := rate.Attempt(ctx, "mail", rate.PerSecond(14)); err != nil {
		return err
	}

	return next(ctx)
}
```

`next(ctx)` 运行任务的其余部分并返回它的错误，让你的中间件可以在 `Handle` 前后运行代码，或完全跳过它。中间件的 `ctx` 就是任务的 `ctx`，因此它可以调用 `queue.AttemptOf(ctx)`，并像 `Handle` 一样返回 `queue.Release`、`queue.Delete` 或 `queue.Fail`。

要把任务中的数据（例如用户 ID）传给中间件，请编写一个接收该数据并返回 `queue.Middleware` 的函数。然后在[为任务分配中间件](#assigning-middleware-to-jobs)时用任务的字段调用它，例如 `SkipUnverifiedUsers(j.UserID)`。例如，下面的中间件在用户尚未验证邮箱地址时删除任务：

```go
func SkipUnverifiedUsers(userID int64) queue.Middleware {
	return func(ctx context.Context, next func(ctx context.Context) error) error {
		user, err := model.Find[models.User](ctx, userID)
		switch {
		case errors.Is(err, sql.ErrNoRows):
			return queue.Delete()
		case err != nil:
			return err
		case user.EmailVerifiedAt == nil:
			return queue.Delete()
		}

		return next(ctx)
	}
}
```

中间件还可以拦截任务返回的错误。例如，下面的中间件在 `Handle` 失败时把任务释放回队列，而不是让这次尝试失败：

```go
func ReleaseOnError(ctx context.Context, next func(ctx context.Context) error) error {
	if err := next(ctx); err != nil {
		slog.WarnContext(ctx, "releasing the job after an error", "error", err)

		return queue.Release(time.Minute)
	}

	return nil
}
```

<a name="assigning-middleware-to-jobs"></a>
### 为任务分配中间件

要给任务附加中间件，请添加一个返回它们的 `Middleware` 方法。工作进程会在从队列读取的任务上调用该方法，因此该方法可以把任务的字段传给中间件：

```go
type SendNewsletter struct {
	UserID      int64
	RetryErrors bool
}

func (j SendNewsletter) JobOptions() queue.Options {
	return queue.Options{RetryFor: time.Hour}
}

func (j SendNewsletter) Middleware() []queue.Middleware {
	return []queue.Middleware{SkipUnverifiedUsers(j.UserID), MailRateLimit}
}

func (j SendNewsletter) Handle(ctx context.Context) error {
	// Send the newsletter...

	return nil
}
```

任务中间件按列出的顺序运行，因此这里 `SkipUnverifiedUsers` 先运行，包裹 `MailRateLimit`，后者再包裹 `Handle`。

由于 `Middleware` 返回切片，你可以像构建任何其他切片一样构建这个列表。要仅在满足条件时应用某个中间件，请在 `if` 中追加它：

```go
func (j SendNewsletter) Middleware() []queue.Middleware {
	middleware := []queue.Middleware{SkipUnverifiedUsers(j.UserID)}
	if j.RetryErrors {
		middleware = append(middleware, ReleaseOnError)
	}

	return middleware
}
```

要在多个任务之间共享一组中间件，请从你自己的函数返回它，并在每个任务的 `Middleware` 方法中调用该函数：

```go
func Mail() []queue.Middleware {
	return []queue.Middleware{MailRateLimit, ReleaseOnError}
}

func (j SendNewsletter) Middleware() []queue.Middleware {
	return Mail()
}
```

任务的 [`Timeout`](#job-options) 同时作用于它的中间件和 `Handle`。中间件在任务执行的任何地方都会运行，包括 `sync` 连接、`DispatchSync` 以及[测试尝试](#testing-a-job)。

<a name="job-chains"></a>
## 任务链

任务链让你指定一系列依次运行的任务。例如，在播客上线之前，应用先处理它的音频，然后优化它，最后发布播客。每个任务只有在前一个任务成功后才会分发；如果有任务失败，链中剩余的任务不会运行。请按顺序把任务传给 `queue.NewChain` 并分发该链：

```go
func Publish(r *web.Request) *web.Response {
	podcast, err := model.FromRoute[models.Podcast](r, "podcast")
	if err != nil {
		return web.Fail(err)
	}

	_, err = queue.NewChain(
		jobs.ProcessPodcast{PodcastID: podcast.ID},
		jobs.OptimizePodcast{PodcastID: podcast.ID},
		jobs.ReleasePodcast{PodcastID: podcast.ID},
	).Dispatch(r)
	if err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

当你只能在运行时确定链中的任务时，可以用链的 `Then` 方法追加更多任务，它返回一个在末尾添加了这些任务的链副本。例如，下面的处理器只在播客尚未转写时添加一个转写步骤：

```go
chain := queue.NewChain(jobs.ProcessPodcast{PodcastID: podcast.ID})
if !podcast.Transcribed {
	chain = chain.Then(jobs.TranscribePodcast{PodcastID: podcast.ID})
}

_, err := chain.Then(jobs.ReleasePodcast{PodcastID: podcast.ID}).Dispatch(r)
```

每个任务保留自己配置的[选项](#job-options)，因此它会在链继续之前独立重试。一个[释放自己](#releasing-deleting-and-failing)的任务会暂停链，直到它成功；而删除自己的任务会让链继续。因[模型的行已不存在](#models-in-jobs)而被删除的任务会结束链，其后的任务不会运行。

默认情况下，链中的每个任务使用自己的连接和队列。要把链中的每个任务发送到相同的连接或队列，请在 `Dispatch` 之前链接 `OnConnection`、`OnQueue`、`Delay` 或 `DelayUntil`。`Delay` 会延迟链中的第一个任务：

```go
_, err := queue.NewChain(
	jobs.ProcessPodcast{PodcastID: podcast.ID},
	jobs.OptimizePodcast{PodcastID: podcast.ID},
).
	OnConnection("redis").
	OnQueue("podcasts").
	Dispatch(r)
```

> [!NOTE]
> 请把链中的每个任务设计成幂等的。如果任务成功但工作进程未能把链中的下一个任务加入队列，工作进程会重试这个已完成的任务。

<a name="adding-jobs-to-the-chain"></a>
### 向链中添加任务

正在运行的任务可以通过它的[尝试](#inside-a-job)向当前活动的链添加更多任务。`PrependToChain` 插入一个或多个接下来立即运行的任务，`AppendToChain` 则把它们添加到链的末尾：

```go
func (j ProcessPodcast) Handle(ctx context.Context) error {
	// ...

	attempt := queue.AttemptOf(ctx)

	// Run next...
	attempt.PrependToChain(TranscribePodcast{PodcastID: j.PodcastID})

	// Run at the end of the chain...
	attempt.AppendToChain(
		NotifyHosts{PodcastID: j.PodcastID},
		UpdatePodcastFeed{PodcastID: j.PodcastID},
	)

	return nil
}
```

当你向 `PrependToChain` 传入多个任务时，它们按列出的顺序在链中剩余任务之前运行。只有当前任务成功或删除自己时，添加的任务才会入队。如果当前任务原本不属于任何链，添加任务会开始一个新的链。

<a name="chain-failures"></a>
### 链失败

当链中的任务永久失败时，剩余任务不会运行。要对链失败做出反应，请把回调传给链的 `Catch`：

```go
_, err := queue.NewChain(
	jobs.ProcessPodcast{PodcastID: podcast.ID},
	jobs.OptimizePodcast{PodcastID: podcast.ID},
).
	Catch(jobs.PodcastFailed{PodcastID: podcast.ID}).
	Dispatch(r)
```

与任务一样，回调是一个结构体，Laravel 会把它与链一起保存，直到工作进程需要它，因此请和其他任务一起在 `jobs.All` 中列出每个回调。给它一个接收失败错误的 `Catch` 方法：

```go
// jobs/podcast_failed.go
package jobs

import (
	"context"

	"go.laravel.com/db"
)

type PodcastFailed struct {
	PodcastID int64
}

func (c PodcastFailed) Catch(ctx context.Context, err error) error {
	_, updateErr := db.Table("podcasts").
		WhereEq("id", c.PodcastID).
		Update(ctx, db.Values{"failure": err.Error()})

	return updateErr
}
```

工作进程会立即调用 `Catch`，在运行失败任务的 [`Failed` 方法](#handling-failures)之前。由于回调是内联运行的，而不是作为排队任务，它们不会被重试，工作进程会记录它们返回的任何错误。如果回调的某个模型行已被删除，工作进程会跳过该回调，除非它的 `JobOptions` 方法设置了 `FailWhenMissingModels`，此时会改为记录 `*queue.MissingModelsError`。对于耗时较长或需要重试的清理工作，请改为从回调中分发一个任务。

如果你之后[重试失败的任务](#failed-jobs)并且它成功了，链会带着剩余任务继续。

<a name="job-batches"></a>
## 任务批

Laravel 的任务批让你并行执行一组任务，并在整个批完成后运行回调。例如，如果用户上传了一个包含 300 个联系人的 CSV 文件，你可以把导入拆成三个各处理 100 行的任务，在工作进程之间并发处理它们，并在三个任务全部完成后把导入标记为完成。

把任务传给 `queue.NewBatch` 并分发该批。这里 `ImportCsv` 是一个导入一段行的任务：

```go
func Start(r *web.Request) *web.Response {
	importID, err := r.PathInt("import")
	if err != nil {
		return web.Fail(err)
	}

	batchID, err := queue.NewBatch(
		jobs.ImportCsv{ImportID: importID, From: 1, To: 100},
		jobs.ImportCsv{ImportID: importID, From: 101, To: 200},
		jobs.ImportCsv{ImportID: importID, From: 201, To: 300},
	).
		Name("Import CSV").
		Then(jobs.ImportFinished{ImportID: importID}).
		Catch(jobs.ImportFinished{ImportID: importID}).
		Dispatch(r)
	if err != nil {
		return web.Fail(err)
	}

	return web.Redirect(fmt.Sprintf("/imports/%d/batches/%s", importID, batchID))
}
```

`Dispatch` 会保存该批、分发每个任务，并返回批的 `queue.BatchID`，你可以用它[检查进度](#inspecting-batches)。批中的任务可以按任意顺序完成。要路由或延迟批中的每个任务，请在 `Dispatch` 之前链接 `OnConnection`、`OnQueue`、`Delay` 或 `DelayUntil`，例如 `queue.NewBatch(...).OnQueue("imports").Dispatch(r)`。

<a name="the-batches-tables"></a>
### 批记录表

Laravel 用两张数据库表跟踪批的进度：`job_batches` 和 `job_batch_jobs`。应用的 `create_jobs_table` 迁移会使用 `queue.CreateTables(ctx)` 创建它们以及 [jobs 表](#the-jobs-table)，因此在分发第一个批之前请先运行迁移。

无论哪个队列驱动运行任务，批记录都存放在你的默认数据库连接上。

<a name="batch-callbacks"></a>
### 批回调

你可以为批生命周期的三个时点注册[回调](#chain-failures)。与链的回调一样，它们是列在 `jobs.All` 中的结构体，工作进程会调用与时点同名的方法：

| 方法 | 调用时机 |
| --- | --- |
| `Then(ctx context.Context) error` | 批中的每个任务都成功 |
| `Catch(ctx context.Context, err error) error` | 批中的第一个任务永久失败 |
| `Finally(ctx context.Context) error` | 每个任务都已结束，无论成功、失败还是被跳过 |

例如，下面的回调把导入标记为完成或记录失败原因：

```go
// jobs/import_finished.go
package jobs

import (
	"context"

	"go.laravel.com/db"
)

type ImportFinished struct {
	ImportID int64
}

func (c ImportFinished) Then(ctx context.Context) error {
	_, err := db.Table("imports").
		WhereEq("id", c.ImportID).
		Update(ctx, db.Values{"completed": true})

	return err
}

func (c ImportFinished) Catch(ctx context.Context, err error) error {
	_, updateErr := db.Table("imports").
		WhereEq("id", c.ImportID).
		Update(ctx, db.Values{"failure": err.Error()})

	return updateErr
}
```

当回调需要批的任务计数时，例如记录有多少任务失败，它的方法还可以在 `ctx` 之后接收一个 `*queue.Batch`。该批反映回调运行那一刻的状态：

```go
func (c ImportFinished) Finally(ctx context.Context, batch *queue.Batch) error {
	slog.InfoContext(ctx, "import finished",
		"import", c.ImportID,
		"jobs", batch.TotalJobs,
		"failed", batch.FailedJobs,
	)

	return nil
}
```

链的回调没有批，因此接收 `*queue.Batch` 的 `Catch` 方法在那里收到的是 nil。你可以多次调用 `Then`、`Catch` 和 `Finally` 来注册额外的回调。

<a name="chains-and-batches"></a>
### 链与批

批可以包含[任务链](#job-chains)。每个链依次运行它的任务，同时与批中的其他项并行运行：

```go
_, err := queue.NewBatch(
	queue.NewChain(jobs.ReleasePodcast{PodcastID: 1}, jobs.SendReleaseNotification{PodcastID: 1}),
	queue.NewChain(jobs.ReleasePodcast{PodcastID: 2}, jobs.SendReleaseNotification{PodcastID: 2}),
).Then(jobs.ReleaseFinished{}).Dispatch(r)
```

批也可以是链中的一个步骤。批中的每个任务都完成后，链才会继续：

```go
_, err := queue.NewChain(
	jobs.FlushPodcastCache{},
	queue.NewBatch(jobs.ReleasePodcast{PodcastID: 1}, jobs.ReleasePodcast{PodcastID: 2}),
	queue.NewBatch(
		jobs.SendReleaseNotification{PodcastID: 1},
		jobs.SendReleaseNotification{PodcastID: 2},
	),
).Dispatch(r)
```

如果批被取消，例如它的某个任务失败时，外层链也会停止。

<a name="adding-jobs-and-cancelling-batches"></a>
### 添加任务与取消批

批中的任务可以通过它的[尝试](#inside-a-job)向批中添加更多任务。对于大型导入，你的处理器可以分发一个只含单个起始任务的批，由该任务在后台拆分文件，而不是在 HTTP 请求期间构建数千个任务：

```go
// jobs/split_import.go
package jobs

import (
	"context"

	"go.laravel.com/db"
	"go.laravel.com/queue"
)

type SplitImport struct {
	ImportID int64
}

func (j SplitImport) Handle(ctx context.Context) error {
	total, err := db.Table("imports").WhereEq("id", j.ImportID).Value[int64](ctx, "total_rows")
	if err != nil {
		return err
	}

	attempt := queue.AttemptOf(ctx)
	for from := int64(1); from <= total; from += 100 {
		attempt.AddToBatch(ImportCsv{ImportID: j.ImportID, From: from, To: from + 99})
	}

	return nil
}
```

批会保持开放，直到所有添加的任务也完成。要在任务内部取消批，请调用 `attempt.CancelBatch()`；工作进程会跳过所有剩余的待处理任务，批的 `Then` 回调也不会运行。在任务之外，请用 `queue.CancelBatch(ctx, batchID)` 取消批。

<a name="inspecting-batches"></a>
### 检查批

使用 `queue.FindBatch` 按 ID 查找批并报告它的进度，例如在导入页面上。如果没有匹配的批，它会返回 false：

```go
func Show(r *web.Request) *web.Response {
	batch, ok, err := queue.FindBatch(r, queue.BatchID(r.PathValue("batch")))
	switch {
	case err != nil:
		return web.Fail(err)
	case !ok:
		return web.Abort(http.StatusNotFound)
	}

	return web.JSON(batch)
}
```

`*queue.Batch` 编码为 JSON 时，除了它的字段外还会带上 `processed_jobs` 和 `progress`，因此你可以把它直接返回给轮询进度条的页面。它包含 `TotalJobs`、`PendingJobs` 和 `FailedJobs`，并提供返回 0 到 100 百分比的 `Progress()`，以及 `Finished()` 和 `Cancelled()`。

<a name="batch-failures"></a>
### 批失败

默认情况下，当批中有任务永久失败时，Laravel 会取消该批、调用它的 `Catch` 回调，并跳过剩余任务。要在某些任务失败时仍继续处理剩余任务，例如一个应保留每一行成功导入数据的导入，请调用 `AllowFailures`：

```go
_, err := queue.NewBatch(importJobs).
	AllowFailures().
	Catch(jobs.ImportFinished{ImportID: importID}).
	Dispatch(r)
```

使用 `AllowFailures` 时，`Catch` 回调在第一次失败时运行，而 `Then` 回调只有在每个失败的任务都已重试并成功后才运行。你可以用 `queue:retry-batch` 重试批中所有失败的任务。没有 `AllowFailures` 的批在第一次失败时就被取消，无法通过这种方式重试：

```shell
laravel queue:retry-batch 01a1cd68-56b9-78a0-97cb-35ffb6a41b05
```

重试的任务可能向已完成的批添加新任务或恢复它的链。这种情况下，批会保持开放直到那些任务完成，然后再次运行它的 `Finally` 回调，因此请把 `Finally` 回调写成幂等的。

<a name="pruning-batches"></a>
### 清理批

已完成的批记录会一直留在数据库中，直到你清理它们。`queue:prune-batches` 会移除完成超过 24 小时的批。传入 `--hours` 可以保留更久，并在 `commands/schedule.go` 中[调度](/go/docs/scheduling)该命令每天运行：

```go
func Schedule(ctx context.Context, s *schedule.Schedule) {
	s.Command("queue:prune-batches --hours=48").Daily()
}
```

传入 `--unfinished=N` 还可以清理超过 `N` 小时的未完成批，`--cancelled=N` 则清理已取消的批。只清理你不再打算重试的未完成批，因为一旦删除，它们的回调将永远不会运行。

<a name="running-the-worker"></a>
## 运行工作进程

使用 `queue:work` 命令启动队列工作进程，开始处理排队的任务：

```shell
laravel queue:work
```

工作进程会持续运行直到你停止它，并打印每个任务的名称（去掉开头的 `app/`）、结果和耗时：

```text
◆ jobs.ProcessPodcast  412.4ms
▲ jobs.SendInvoice retrying  18.2ms
  the payment service timed out
```

由于工作进程是长期运行的进程，它们会一直运行启动时的代码，直到被重启。在本地开发时，你可以使用 `npm run dev`，而不必再管理一个单独的工作进程终端。它会同时启动 Web 服务器、队列工作进程、调度器和 Vite 开发服务器，并在你的 Go 代码或 `.env` 文件变化时重启服务器和工作进程：

```shell
npm run dev
```

<a name="worker-options"></a>
### 工作进程选项

默认情况下，工作进程处理默认连接上的默认队列。你可以传入特定的连接名，或按优先级顺序列出多个队列。列出多个队列时，工作进程会先清空优先级较高的队列，再从优先级较低的队列取任务：

```shell
laravel queue:work redis
laravel queue:work --queue=high,default
```

| 选项 | 描述 | 默认值 |
| --- | --- | --- |
| `CONNECTION` | 要处理的队列连接 | 默认连接 |
| `--queue=high,default` | 要处理的队列，按优先级顺序 | 连接的默认队列 |
| `--concurrency=4` | 并发处理的任务数 | `1` |
| `--sleep=3` | 没有可用任务时再次轮询前等待的秒数 | `3` |
| `--max-jobs=1000` | 处理这么多任务后退出 | 无限制 |
| `--max-time=3600` | 运行这么多秒后退出 | 无限制 |
| `--stop-when-empty` | 所有受监控的队列都为空后退出 | 关闭 |

退出之前，工作进程会完成当前正在处理的任务。

<a name="worker-concurrency"></a>
### 工作进程并发

要在单个工作进程内并发处理多个任务，请传入 `--concurrency`：

```shell
laravel queue:work --concurrency=8
```

每个任务都在自己的 goroutine 中运行，因此并发最适合那些时间花在等待网络或数据库上的任务。你也可以在一台或多台服务器上运行多个工作进程；每个任务只会被一个工作进程认领。

<a name="running-workers-in-production"></a>
### 在生产环境运行工作进程

在生产环境中，请在 systemd 或 Supervisor 之类的进程管理器下运行队列工作进程，让它们在退出时自动重启：

```ini
# /etc/systemd/system/app-worker.service
[Unit]
Description=Queue worker
After=network.target

[Service]
WorkingDirectory=/srv/app
ExecStart=/srv/app/app queue:work --concurrency=4
Restart=always
KillSignal=SIGTERM
TimeoutStopSec=150

[Install]
WantedBy=multi-user.target
```

当工作进程收到 `SIGTERM` 时，它会停止认领新任务，并等待正在处理的任务完成。请把进程管理器的停止超时设置为你最长任务 `Timeout` 的两倍以上，这样在最后一次尝试中超时的任务仍有时间运行它的 `Failed` 方法。

如果工作进程被强制杀死或其服务器崩溃，大约一分钟后另一个工作进程会收回它正在处理的任务。被中断的运行计为一次尝试。

<a name="laravel-cloud-workers"></a>
### 在 Laravel Cloud 上运行工作进程

使用[托管队列](#laravel-cloud)部署到 [Laravel Cloud](https://laravel.com/cloud) 时，你无需配置 systemd 或 Supervisor，也无需手动规划工作进程集群的规模。Laravel Cloud 会持续监控你的队列，并根据队列深度、任务延迟和吞吐量自动伸缩工作进程并发数。

在流量高峰期间，Laravel Cloud 会启动额外的工作进程，在等待时间累积之前清空积压。当队列空闲时，工作进程可能缩减到零，因此你不会为高峰之间的空闲算力付费。工作进程还会在每次部署时自动轮换，Laravel Cloud 控制台会实时显示队列深度、吞吐量和失败的任务。

<a name="restarting-workers"></a>
### 重启工作进程

由于工作进程会一直运行启动时的代码，请在每次部署时重启它们。运行 `queue:restart` 会通知所有正在运行的工作进程完成当前任务并优雅退出，好让你的进程管理器用新版本启动它们：

```shell
laravel queue:restart
```

重启信号通过默认[缓存](/go/docs/cache)存储协调，因此请使用共享存储，例如 `database` 或 `redis`。

<a name="pausing-queues"></a>
### 暂停队列

要阻止工作进程从特定队列认领任务而不关闭工作进程，例如在维护期间，请暂停该队列。请指定 `connection:queue`，或只传队列名以指向默认连接：

```shell
laravel queue:pause database:emails
laravel queue:pause emails
```

工作进程会完成已在运行的任务，并让暂停队列中的新任务原封不动，直到你用 `queue:continue` 恢复它：

```shell
laravel queue:continue database:emails
```

给 `queue:pause` 或 `queue:continue` 传入 `--all` 可暂停或恢复所有连接上的每个队列。与 `queue:restart` 一样，暂停状态通过默认缓存存储共享。

<a name="counting-jobs"></a>
### 统计任务数量

要监控队列深度，请在应用的队列上调用 `Sizes`，例如在一个定时健康检查中，当队列积压时向你发出警报：

```go
sizes, ok, err := queue.From(ctx).Sizes(ctx, "database", "emails")
if err != nil {
	return err
}

if ok {
	slog.InfoContext(ctx, "emails",
		"pending", sizes.Pending,
		"running", sizes.Reserved,
		"total", sizes.Total(),
	)
}
```

`Pending` 报告已可运行的任务，`Delayed` 报告正在等待延迟结束的任务，`Reserved` 报告正在处理的任务。对于无法统计任务数量的驱动，`ok` 为 false。

<a name="failed-jobs"></a>
## 失败的任务

事情并不总是按计划进行。当任务永久失败时，Laravel 会把它记录到 `failed_jobs` 表中。运行 `queue:failed` 查看失败的任务，最新的排在最前面：

```shell
laravel queue:failed
```

要重试失败的任务，请把它的 ID 传给 `queue:retry`，或传 `all` 重试所有失败的任务。重试的任务会被推回它们原来的连接和队列，尝试次数重新计算：

```shell
laravel queue:retry 01a1cd68-56b9-7d71-b378-e1ee2d238aa1
laravel queue:retry all
```

要删除单个失败的任务，请把它的 ID 传给 `queue:forget`。要清空整张表，请运行 `queue:flush`，或传 `--hours=48` 只删除 48 小时前失败的任务。你可以[调度](/go/docs/scheduling) `queue:flush` 来让表保持可控：

```shell
laravel queue:forget 01a1cd68-56b9-7d71-b378-e1ee2d238aa1
laravel queue:flush --hours=48
```

要删除队列中所有待处理的任务，例如误排的邮件，请运行 `queue:clear`：

```shell
laravel queue:clear database --queue=emails
```

> [!NOTE]
> 使用 [Laravel Cloud 托管队列](#laravel-cloud)时，永久失败的任务会记录在 Laravel Cloud 控制台中，而不是数据库的 `failed_jobs` 表。你可以直接在控制台中查看错误详情和载荷、重试单个或批量失败的任务，并删除失败记录，无需对服务器运行命令。

<a name="events"></a>
## 事件

工作进程在处理任务时会分发[事件](/go/docs/events)，因此你可以记录任务的耗时，或把失败的任务上报给你自己的服务。`queue.JobProcessed` 和 `queue.JobFailed` 都有一个 `queue.JobInfo` 类型的 `Job` 字段，描述该任务：它的 `ID`、`Name`、`Connection`、`Queue` 以及从 1 开始的 `Attempt` 次数。

每次尝试后都会触发 `JobProcessed`，带有 `Duration` 和 `Outcome`，后者是 `queue.Succeeded`、`queue.Released`、`queue.Deleted`、`queue.Debounced`、`queue.MissingModels`、`queue.Retrying` 或 `queue.Failed` 之一。工作进程因[模型的行被删除](#models-in-jobs)而删除的任务会报告 `queue.MissingModels`，因此你可以统计这些任务或对其发出警报，而不会让它们失败。例如，下面的监听器在任务耗时超过 30 秒时记录一条警告：

```go
// listeners/warn_about_slow_jobs.go
package listeners

import (
	"context"
	"log/slog"
	"time"

	"go.laravel.com/queue"
)

func WarnAboutSlowJobs(ctx context.Context, e queue.JobProcessed) error {
	if e.Duration > 30*time.Second {
		slog.WarnContext(ctx, "slow job",
			"job", e.Job.Name,
			"queue", e.Job.Queue,
			"duration", e.Duration,
		)
	}

	return nil
}
```

在 `listeners.All` 中用 `laravel.Listen(WarnAboutSlowJobs)` 注册该监听器。没有谁会等待这些监听器，因此工作进程会记录它们返回的任何错误。

`JobFailed` 在任务永久失败后触发，此时它的 `Failed` 方法已经运行。由于工作进程已经记录失败的任务，当你需要自定义告警或指标时再监听 `JobFailed`。除了 `Job`，它还提供 `Err`，你可以用 `errors.AsType` 或 `errors.Is` 检查它：

```go
func NotifyOnJobFailure(ctx context.Context, e queue.JobFailed) error {
	reason := "failed"
	if _, ok := errors.AsType[*queue.TimeoutError](e.Err); ok {
		reason = "timed out"
	} else if _, ok := errors.AsType[*queue.MissingModelsError](e.Err); ok {
		reason = "lost its models"
	}

	slog.ErrorContext(ctx, "job "+reason,
		"id", e.Job.ID,
		"job", e.Job.Name,
		"queue", e.Job.Queue,
		"attempt", e.Job.Attempt,
		"error", e.Err,
	)

	return nil
}
```

你可以在 `Err` 上匹配的常见错误类型包括：

| 错误类型 | 原因 |
| --- | --- |
| `*queue.TimeoutError` | 该次尝试超过了任务配置的 `Timeout` |
| `*queue.MissingModelsError` | 带有 `FailWhenMissingModels` 的任务运行前，某个[模型字段](#models-in-jobs)的数据库行已被删除 |
| `*queue.PanicError` | 任务发生了 panic |
| `*rate.TooManyAttemptsError` | 受速率限制的任务在 `RetryFor` 窗口结束前无法运行 |
| 应用错误 | 从 `Handle` 返回或传给 `queue.Fail(err)` 的任何错误 |

`sync` 连接和 `DispatchSync` 不会分发这些事件。

<a name="writing-a-driver"></a>
## 编写驱动

扩展包可以通过添加自定义驱动来支持其他队列后端，例如 Cloudflare Queues。实现 `queue.Driver` 来推送、预留和清空任务，实现 `queue.Reserved` 来管理每个已预留任务的租约和完成。Laravel 的工作进程负责重试、超时和失败任务的记录，并按 `queue.Heartbeat` 的间隔续订活动预留，与 `queue.Lease` 时长对照，因此驱动只需管理任务的存储和预留。

下面是一个针对 Cloudflare Queues HTTP 拉取 API 的示例驱动，使用了 Laravel 的 [HTTP 客户端](/go/docs/http-client)：

```go
// cloudflare/driver.go
package cloudflare

import (
	"context"
	"fmt"
	"time"

	"go.laravel.com/httpclient"
	"go.laravel.com/queue"
)

type Driver struct {
	accountID string
	token     string
	http      *httpclient.Client
}

func New(accountID, token string) *Driver {
	return &Driver{accountID: accountID, token: token, http: httpclient.New(httpclient.Options{})}
}

func (d *Driver) queueAPI(queue string) *httpclient.Client {
	endpoint := fmt.Sprintf(
		"https://api.cloudflare.com/client/v4/accounts/%s/queues/%s",
		d.accountID,
		queue,
	)

	return d.http.
		BaseURL(endpoint).
		Token(d.token).
		AcceptJSON().
		EnsureSuccessful()
}

type pullResult struct {
	Result struct {
		Messages []struct {
			Body     string `json:"body"`
			Attempts int    `json:"attempts"`
			LeaseID  string `json:"lease_id"`
		} `json:"messages"`
	} `json:"result"`
}

type ackResult struct {
	Result struct {
		AckCount   int `json:"ackCount"`
		RetryCount int `json:"retryCount"`
	} `json:"result"`
}

func (d *Driver) Push(ctx context.Context, queue string, payload []byte, delay time.Duration) error {
	_, err := d.queueAPI(queue).
		JSON(map[string]any{
			"body":          string(payload),
			"content_type":  "text",
			"delay_seconds": int(delay.Seconds()),
		}).
		Post(ctx, "/messages")

	return err
}

func (d *Driver) Reserve(ctx context.Context, queues []string) (queue.Reserved, error) {
	for _, name := range queues {
		res, err := d.queueAPI(name).
			JSON(map[string]any{
				"batch_size":            1,
				"visibility_timeout_ms": queue.Lease.Milliseconds(),
			}).
			Post(ctx, "/messages/pull")
		if err != nil {
			return nil, err
		}

		pulled, err := res.JSON[pullResult]()
		if err != nil {
			return nil, err
		}

		if len(pulled.Result.Messages) > 0 {
			message := pulled.Result.Messages[0]

			return &Job{
				driver:   d,
				queue:    name,
				payload:  []byte(message.Body),
				attempts: message.Attempts,
				leaseID:  message.LeaseID,
			}, nil
		}
	}

	return nil, nil
}

func (d *Driver) Clear(ctx context.Context, queue string) (int64, error) {
	_, err := d.queueAPI(queue).
		JSON(map[string]any{"delete_messages_permanently": true}).
		Post(ctx, "/purge")

	return 0, err
}

type Job struct {
	driver   *Driver
	queue    string
	payload  []byte
	attempts int
	leaseID  string
}

func (j *Job) Queue() string   { return j.queue }
func (j *Job) Payload() []byte { return j.payload }
func (j *Job) Attempts() int   { return j.attempts }

func (j *Job) Renew(ctx context.Context) (bool, error) {
	// Cloudflare Queues sets the visibility window on pull rather than renewing per lease...
	return true, nil
}

func (j *Job) Delete(ctx context.Context) (bool, error) {
	acked, err := j.ack(ctx, map[string]any{
		"acks": []map[string]any{{"lease_id": j.leaseID}},
	})

	return acked.Result.AckCount > 0, err
}

func (j *Job) Release(ctx context.Context, delay time.Duration) (bool, error) {
	acked, err := j.ack(ctx, map[string]any{
		"retries": []map[string]any{{
			"lease_id":      j.leaseID,
			"delay_seconds": int(delay.Seconds()),
		}},
	})

	return acked.Result.RetryCount > 0, err
}

func (j *Job) ack(ctx context.Context, body map[string]any) (ackResult, error) {
	res, err := j.driver.queueAPI(j.queue).JSON(body).Post(ctx, "/messages/ack")
	if err != nil {
		return ackResult{}, err
	}

	return res.JSON[ackResult]()
}
```

如果预留已失效且另一个工作进程认领了该任务，请从 `Renew`、`Delete` 或 `Release` 返回 false，这会告诉当前工作进程停止操作它。你还可以实现 `queue.BulkPusher` 以支持批量推送，实现 `queue.Sizer` 以报告 `queue.Sizes`，如果你的后端自行记录失败任务，还可以在已预留的任务上实现 `queue.Failer`。

在 `bootstrap/app.go` 的选项 `Register` 函数中（或包的 `Register` 方法中）添加一个使用你的驱动的连接，并从 `app.Env()` 读取驱动需要的任何设置：

```go
// bootstrap/app.go
Register: func(app *laravel.Registrar) error {
	app.QueueConnection("cloudflare", queue.Connection{
		Driver: cloudflare.New(
			app.Env().String("CLOUDFLARE_ACCOUNT_ID", ""),
			app.Env().String("CLOUDFLARE_API_TOKEN", ""),
		),
		Queue: "emails-queue-id",
	})

	return nil
},
```

设置 `QUEUE_CONNECTION=cloudflare` 使它成为默认连接。包通过 `Registrar.Jobs` 列出自己的任务类型，与应用 `Options.Jobs` 并列。

要检查你的驱动是否遵守工作进程依赖的约定，请在驱动的测试中针对真实后端运行 `queuetest.TestDriver`：

```go
func TestTheDriverKeepsTheContract(t *testing.T) {
	driver := cloudflare.New(
		os.Getenv("CLOUDFLARE_ACCOUNT_ID"),
		os.Getenv("CLOUDFLARE_API_TOKEN"),
	)

	queuetest.TestDriver(t, driver)
}
```

> [!NOTE]
> 在应用生命周期内，Laravel 会把每个连接的驱动值共享给每次分发和每个工作进程 goroutine，因此它的方法必须可安全并发使用。基于 TCP 协议的驱动应持有一个连接池或可重连的客户端，基于 HTTP 客户端的驱动应持有一个由 `httpclient.New` 创建的客户端（如示例所示），该客户端会在请求之间复用连接。

<a name="testing"></a>
## 测试

测试分发任务的代码时，你通常希望验证正确的任务被排队而没有执行它，然后单独测试任务的逻辑。

在测试中，Laravel 默认把所有任务路由到 `sync` 连接，即使任务、链、批或排队通知指定了另一个连接。除非你伪造队列，否则分发的任务会立即执行。要[针对真实队列测试](#testing-the-worker)，请用 `laraveltest.Queue` 给测试一个队列连接。

<a name="faking-the-queue"></a>
### 伪造队列

用测试的客户端调用 `queuetest.New`，即可拦截分发的任务而不推送或执行它们，然后对返回的伪造对象进行断言：

```go
package feature_test

import (
	"net/url"
	"testing"

	"go.laravel.com/model"
	"go.laravel.com/queuetest"

	"app/jobs"
	"app/models"
	"app/tests"
)

func TestUploadingAPodcastQueuesItForProcessing(t *testing.T) {
	client := tests.New(t)
	queued := queuetest.New(client)

	client.Post("/podcasts", url.Values{"title": {"Episode 1"}}).AssertRedirect("/podcasts")

	podcast, err := model.Query[models.Podcast]().WhereEq("title", "Episode 1").First(client.Context())
	if err != nil {
		t.Fatal(err)
	}

	queued.AssertPushed[jobs.ProcessPodcast]()
	queued.AssertPushedTimes[jobs.ProcessPodcast](1)

	queued.AssertPushed(func(job queuetest.Job[jobs.ProcessPodcast]) bool {
		return job.Job.PodcastID == podcast.ID && job.Delay == 0
	})
}
```

匹配函数接收一个 `queuetest.Job`，它在 `Job` 中保存任务，并带有任务的 `ID`、`Connection`、`Queue` 和 `Delay`。`Connection` 反映分发时请求的连接，`Delay` 是 `time.Duration`，因此你可以直接比较，例如 `job.Delay == 10*time.Minute`。你还可以用 `AssertNotPushed[T]()`（接受同样的可选匹配函数）和 `AssertNothingPushed()` 进行断言，`Pushed[T]()` 则返回某个类型已记录的任务。

伪造对象会遵守数据库事务，只在提交后才记录任务。它还会像队列一样保存并读回每个任务，因此队列无法保存的任务会立即让你的测试失败。

要只伪造特定任务类型，或伪造除某些任务之外的所有任务，请传入 `queuetest.Only` 或 `queuetest.Except`，并为每个类型提供一个值。未被伪造的任务正常分发：

```go
queued := queuetest.New(client, queuetest.Only(jobs.ProcessPodcast{}))
queued := queuetest.New(client, queuetest.Except(jobs.SendInvoice{}))
```

<a name="testing-a-job"></a>
### 测试任务

要直接测试任务的 `Handle` 方法，请用 `client.Attempt` 执行一次尝试并断言结果。例如，下面的测试验证 [`ProcessPodcast` 任务](#releasing-deleting-and-failing)在上传尚未完成时会释放自己：

```go
func TestUploadingPodcastsAreReleased(t *testing.T) {
	client := tests.New(t)

	podcast := models.Podcast{Title: "Episode 1"}
	if err := model.Create(client.Context(), &podcast); err != nil {
		t.Fatal(err)
	}

	client.Attempt(jobs.ProcessPodcast{PodcastID: podcast.ID}).
		AssertReleasedAfter(30 * time.Second)
}
```

任务会像在工作进程上一样走完它的[中间件](#job-middleware)，并访问测试应用的[服务](#services-in-jobs)。要测试一个为发票扣款的任务而不真正扣款，请把计费客户端替换为与伪造提供方通信的客户端，如[替换依赖](/go/docs/testing#replacing-dependencies)所示：

```go
client := tests.New(t)
services.From(client.Context()).Billing = fakeBilling

client.Attempt(jobs.ChargeInvoice{InvoiceID: 42}).AssertSucceeded()
```

传入 `queuetest.Number(3)` 可为 `Number()` 模拟特定的重试次数。可用的结果断言包括 `AssertSucceeded`、`AssertReleased`、`AssertReleasedAfter`、`AssertDeleted`、`AssertFailed` 和 `AssertFailedWith(target)`，后者用 `errors.Is` 检查错误。测试尝试只运行一次，不会重试，也不会调用 `Failed`。

<a name="testing-chains"></a>
### 测试链

[队列伪造](#faking-the-queue)会把每个链与其第一个任务一起记录。使用 `AssertChained`，传入第一个任务的类型以及每个链中任务的类型的一个值，以验证链的顺序：

```go
queued := queuetest.New(client)

client.Post("/orders/42/ship", nil).AssertRedirect("/orders/42")

queued.AssertChained[jobs.ShipOrder](jobs.RecordShipment{}, jobs.UpdateInventory{})
```

要检查链中后续任务的载荷，请在 `AssertPushed` 中读取已记录任务的 `Chain`：

```go
queued.AssertPushed(func(job queuetest.Job[jobs.ShipOrder]) bool {
	if len(job.Chain) == 0 {
		return false
	}

	next, ok := job.Chain[0].(jobs.RecordShipment)

	return ok && next.OrderID == 42
})
```

`AssertPushedWithoutChain[T]()` 检查任务是否单独分发，后面没有链。

要测试[动态修改链](#adding-jobs-to-the-chain)的任务，请用 [`client.Attempt`](#testing-a-job) 运行它，并按运行顺序为每个添加的任务类型传入一个值调用 `AssertChained`。结果的 `Chained` 字段保存添加的任务本身，因此你可以检查它们的字段：

```go
client.Attempt(jobs.ProcessPodcast{PodcastID: podcast.ID}).
	AssertSucceeded().
	AssertChained(jobs.TranscribePodcast{}, jobs.NotifyHosts{}, jobs.UpdatePodcastFeed{})
```

<a name="testing-batches"></a>
### 测试批

[队列伪造](#faking-the-queue)会拦截分发的批，而不写入批记录表或执行它们的任务。使用 `AssertBatched` 对分发的批进行断言：

```go
queued := queuetest.New(client)

client.Post("/imports/7/start", nil)

queued.AssertBatched(func(batch queue.Batched) bool {
	if batch.Name != "Import CSV" || len(batch.Jobs) != 3 {
		return false
	}

	first, ok := batch.Jobs[0].(jobs.ImportCsv)

	return ok && first.From == 1 && first.To == 100
})
```

在匹配函数内部，你还可以检查批的 `Then`、`Catch` 和 `Finally` 回调以及 `AllowFailures`。调用 `queued.AssertBatchCount(n)` 检查分发了多少个批，或调用 `queued.AssertNothingBatched()` 验证没有批被分发。

由于伪造对象不运行批回调，你可以直接用 `client.Context()` 调用回调的方法来测试它，当方法接收 `*queue.Batch` 时自行构建一个：

```go
batch := &queue.Batch{TotalJobs: 3}

if err := (jobs.ImportFinished{ImportID: 7}).Finally(client.Context(), batch); err != nil {
	t.Fatal(err)
}
```

要测试向批中添加任务或取消批的任务，请把 `queuetest.InBatch()` 传给 `client.Attempt`，然后读取结果的 `AddedToBatch` 或调用 `AssertBatchCancelled()`。例如，下面的测试检查 [`SplitImport`](#adding-jobs-and-cancelling-batches) 为 300 行的导入添加了三个任务，以及 `ImportCsv` 在导入被删除时取消它的批：

```go
// Import 7 has 300 rows...

result := client.Attempt(jobs.SplitImport{ImportID: 7}, queuetest.InBatch()).AssertSucceeded()

if len(result.AddedToBatch) != 3 {
	t.Fatalf("SplitImport added %d jobs, want 3", len(result.AddedToBatch))
}

client.Attempt(jobs.ImportCsv{ImportID: 404, From: 1, To: 100}, queuetest.InBatch()).
	AssertBatchCancelled()
```

<a name="testing-the-worker"></a>
### 测试工作进程

要端到端地测试任务，请在测试数据库中运行迁移，并使用 `laraveltest.Queue` 把任务发送到 `database` 连接。这样任务在分发时会待在 `jobs` 表中而不会立即运行，直到测试运行工作进程：

```go
func TestQueuedPodcastsAreProcessed(t *testing.T) {
	client := tests.New(t, laraveltest.Queue("database"))

	if _, err := queue.Dispatch(client.Context(), jobs.ProcessPodcast{PodcastID: 42}); err != nil {
		t.Fatal(err)
	}

	client.Command("queue:work --stop-when-empty").AssertSuccessful()
	client.AssertDatabaseCount("jobs", 0)
}
```
