# 事件

- [简介](#introduction)
- [定义事件](#defining-events)
- [定义监听器](#defining-listeners)
    - [注册监听器](#registering-listeners)
    - [监听多个事件](#listening-for-several-events)
    - [来自扩展包的监听器](#listeners-from-packages)
- [分发事件](#dispatching-events)
    - [失败](#failures)
    - [在后台分发](#dispatching-in-the-background)
- [排队监听器](#queued-listeners)
    - [队列选项](#queue-options)
    - [任务方法](#job-methods)
    - [防抖监听器](#debouncing-listeners)
- [数据库事务](#database-transactions)
    - [在事务中运行监听器](#running-listeners-in-the-transaction)
- [测试事件](#testing-events)
    - [伪造选定的事件](#faking-selected-events)
    - [测试监听器](#testing-a-listener)
    - [测试排队监听器](#testing-queued-listeners)

<a name="introduction"></a>
## 简介

事件让你解耦应用的各个部分，使一个动作可以触发多个副作用。当顾客下单时，你可能想发送包含收据的邮件、记录一条审计日志，并通知仓库。与其让订单代码随着每个新步骤不断膨胀，不如分发一个 `OrderPlaced` 事件，让独立的监听器对它做出反应。

事件是一个普通的 Go 结构体，监听器是一个接收上下文和事件的函数。你在 `listeners.All` 中列出监听器，代码用 `event.Dispatch` 分发事件。模型在你创建、更新或删除它们时也会分发[模型事件](/go/docs/models#events)，而[广播](/go/docs/broadcasting)让你可以通过 WebSocket 把事件推送到浏览器。

<a name="defining-events"></a>
## 定义事件

事件是一个结构体，用来保存监听器需要知道的内容。你可以把事件放在一个 `events` 包中：

```go
// events/order_placed.go
package events

type OrderPlaced struct {
	OrderID int64
	Email   string
	Total   int64
}
```

事件不需要任何方法或标签。请把监听器需要的 ID 和值复制到事件中，而不是放入 `*web.Request`，这样当命令或测试分发事件时，监听器也能工作。

<a name="defining-listeners"></a>
## 定义监听器

监听器是一个接收 `context.Context` 和事件、并返回 `error` 的函数。新建应用把监听器放在 `listeners` 包中。例如，这个监听器向顾客发送一封包含 `OrderReceipt` [可邮寄类](/go/docs/mail#writing-mailables)的邮件：

```go
// listeners/send_receipt.go
package listeners

import (
	"context"

	"go.laravel.com/mail"

	"app/events"
	"app/mails"
)

func SendReceipt(ctx context.Context, e events.OrderPlaced) error {
	receipt := mails.OrderReceipt{OrderID: e.OrderID}

	return mail.To(mail.Addr(e.Email)).Send(ctx, receipt)
}
```

监听器通过它的 `ctx` 访问应用的其余部分，就像处理器通过 `r` 一样。使用 `ctx` 的查询和模型写入会在你的数据库上运行，`config.From(ctx)` 返回你的配置，而 [`services.From(ctx)`](/go/docs/services) 返回你自己的服务，例如支付提供方的客户端。监听器收到的是分发事件时使用的上下文，因此在请求期间，[`auth.User`](/go/docs/authentication#retrieving-the-logged-in-user) 会返回已登录用户。

<a name="registering-listeners"></a>
### 注册监听器

监听器只有注册后才会运行。新建应用在 `listeners.All` 中列出监听器，`bootstrap.Options` 会把它传给应用。请用 `laravel.Listen` 包装每个函数，它会从函数的第二个参数推断事件的类型：

```go
// listeners/listeners.go
package listeners

import laravel "go.laravel.com"

var All = []laravel.Listener{
	laravel.Listen(SendReceipt),
	laravel.Listen(RecordAuditEntry),
}
```

一个事件可以有任意数量的监听器。它们按照你列出的顺序一个接一个地运行。

<a name="listening-for-several-events"></a>
### 监听多个事件

有时一个监听器应该响应多种事件，例如为用户所做的每一次更改记录一条审计条目。当监听器的事件类型是一个接口时，监听器会收到实现该接口的每个事件。例如，如果每个可审计的事件都有一个 `AuditEntry` 方法，一个监听器就能记录它们全部：

```go
// listeners/record_audit_entry.go
package listeners

import (
	"context"

	"go.laravel.com/db"
)

type Auditable interface {
	AuditEntry() string
}

func RecordAuditEntry(ctx context.Context, e Auditable) error {
	return db.Table("audit_entries").Insert(ctx, db.Values{"entry": e.AuditEntry()})
}
```

`any` 类型的监听器会收到应用分发的每一个事件。

<a name="listeners-from-packages"></a>
### 来自扩展包的监听器

[扩展包](/go/docs/packages)也可以响应你应用的事件，例如向每个新用户发送报价。扩展包在其 `Register` 方法中用 `app.Listeners` 注册监听器：

```go
func (q *Quotes) Register(app *laravel.Registrar) error {
	app.Listeners(laravel.Listen(q.QuoteOnSignUp))

	return nil
}
```

扩展包的监听器会在应用自身的同事件监听器之前运行。

<a name="dispatching-events"></a>
## 分发事件

要通知事件的监听器，请把事件和一个上下文传给 `event.Dispatch`。例如，给定一个 `Order` [模型](/go/docs/models)，这个函数创建一个订单并分发 `OrderPlaced`：

```go
// store/orders.go
package store

import (
	"context"

	"go.laravel.com/event"
	"go.laravel.com/model"

	"app/events"
	"app/models"
)

func PlaceOrder(ctx context.Context, customer models.User, total int64) (models.Order, error) {
	order := models.Order{UserID: customer.ID, Total: total}
	if err := model.Create(ctx, &order); err != nil {
		return models.Order{}, err
	}

	err := event.Dispatch(ctx, events.OrderPlaced{
		OrderID: order.ID,
		Email:   customer.Email,
		Total:   total,
	})

	return order, err
}
```

`Dispatch` 一个接一个地运行事件的监听器，并在它们全部完成后返回。处理器用 `r` 调用 `PlaceOrder`，`r` 就是一个 `context.Context`，而[命令](/go/docs/console)或任务则传入它们收到的 `ctx`。

<a name="failures"></a>
### 失败

如果某个监听器返回错误，事件剩余的监听器不会运行，并且 `Dispatch` 返回该错误。把错误传给 `web.Fail` 的处理器会以[错误响应](/go/docs/errors)响应。订单已经保存，因此要让失败的监听器不导致请求失败，请改用 `laravel.Report` 报告错误，而不是返回它：

```go
err := event.Dispatch(ctx, events.OrderPlaced{
	OrderID: order.ID,
	Email:   customer.Email,
	Total:   total,
})
if err != nil {
	laravel.Report(ctx, err)
}

return order, nil
```

在[数据库事务](#database-transactions)内部，监听器会在事务提交后运行，因此 `db.Transaction` 会报告它们的错误。

<a name="dispatching-in-the-background"></a>
### 在后台分发

当调用方不需要等待监听器时，例如某个监听器要通知分析服务，请把事件作为[后台工作](/go/docs/context#background-work)分发。`laravel.Background` 会在它自己的 goroutine 中运行分发并立即返回：

```go
placed := events.OrderPlaced{OrderID: order.ID, Email: customer.Email, Total: total}

laravel.Background(ctx, func(ctx context.Context) error {
	return event.Dispatch(ctx, placed)
})
```

在处理器中，请用同一个函数调用 `r.Background`。由于没有人等待监听器，Laravel 会[报告](/go/docs/errors#reporting-errors)它们的错误。在[数据库事务](#database-transactions)内部，后台工作只会在事务提交后开始，而回滚会丢弃它。当服务器[关闭](/go/docs/lifecycle#shutting-down)时，它会等待后台工作最多 `SERVER_SHUTDOWN_TIMEOUT`。

> [!WARNING]
> 后台工作只保存在内存中，并且不会重试，因此崩溃或重启可能会丢失它。对于必须可靠完成的工作，请使用[排队监听器](#queued-listeners)。

<a name="queued-listeners"></a>
## 排队监听器

当监听器执行缓慢的工作时，例如发送邮件或调用另一个服务，请改为在[队列](/go/docs/queues)上运行它。队列会保存工作直到工作进程运行它，因此排队监听器有两个部分：一个[任务](/go/docs/queues#creating-jobs)，其字段保存工作所需的内容，其 `Handle` 方法执行工作；以及一个从事件构建该任务的函数。例如，这个排队监听器替换了[定义监听器](#defining-listeners)中的 `SendReceipt` 函数：

```go
// listeners/send_receipt.go
package listeners

import (
	"context"

	"go.laravel.com/mail"

	"app/events"
	"app/mails"
)

type SendReceipt struct {
	OrderID int64
	Email   string
}

func QueueReceipt(e events.OrderPlaced) SendReceipt {
	return SendReceipt{OrderID: e.OrderID, Email: e.Email}
}

func (j SendReceipt) Handle(ctx context.Context) error {
	receipt := mails.OrderReceipt{OrderID: j.OrderID}

	return mail.To(mail.Addr(j.Email)).Send(ctx, receipt)
}
```

使用 `laravel.ListenQueued` 注册监听器，它会从函数的参数推断事件的类型：

```go
var All = []laravel.Listener{
	laravel.ListenQueued(QueueReceipt),
}
```

现在分发 `OrderPlaced` 会推入一个 `SendReceipt` 任务，因此[队列工作进程](/go/docs/queues#running-the-worker)会执行监听器的工作，而事件的其他监听器仍然在分发过程中运行。Laravel 会把每个排队监听器的任务类型添加到队列的任务列表中，因此你不需要在 `jobs.All` 中列出它。在数据库事务内部，任务只会在事务提交后推入，就像任何[排队任务](/go/docs/queues#jobs-and-database-transactions)一样。

该任务是一个普通任务，因此它的 `Handle` 可以[释放、删除或使其失败](/go/docs/queues#releasing-deleting-and-failing)。队列把任务的字段以 JSON 存储，因此请像 `QueueReceipt` 那样，把工作需要的 ID 和值从事件中复制出来。任务字段也可以保存一个[模型](/go/docs/queues#models-in-jobs)，工作进程会在 `Handle` 运行之前从数据库重新读取它。如果届时模型的行已被删除，工作进程会删除该任务而不运行它，除非任务的选项设置了 `FailWhenMissingModels`。

<a name="queue-options"></a>
### 队列选项

一封收据邮件可能应该放在 `emails` 队列上，并在邮件提供方宕机时重试几次。给任务一个 `JobOptions` 方法，以选择它的队列、尝试次数、退避和超时，与[任何任务](/go/docs/queues#job-options)一样：

```go
func (SendReceipt) JobOptions() queue.Options {
	return queue.Options{
		Queue:   "emails",
		Tries:   3,
		Backoff: []time.Duration{time.Minute},
	}
}
```

要把任务推送到另一个连接，或延迟它，请在 `listeners.All` 中注册监听器时对监听器调用 `Connection` 和 `Delay`：

```go
laravel.ListenQueued(QueueReceipt).Connection("redis").Delay(10 * time.Minute)
```

队列以任务的类型名称保存任务，例如 `app/listeners.SendReceipt`。在重命名或移动一个仍有任务在等待的排队监听器之前，请给任务一个返回旧名称的 [`JobName`](/go/docs/queues#job-names) 方法。

<a name="job-methods"></a>
### 任务方法

当排队监听器需要的不止 `Handle` 时，请给它的任务添加下表 `Handle` 之下的任何可选方法：

| 方法 | 用途 |
| --- | --- |
| `Handle(ctx) error` | 在工作进程上运行监听器的工作。 |
| `Failed(ctx, err) error` | 当任务[最终失败](/go/docs/queues#handling-failures)时进行清理。 |
| `ShouldQueue() bool` | 返回 `false` 以跳过为该事件推入任务。 |
| `JobOptions() queue.Options` | 选择任务的队列、尝试次数、退避、超时和[防抖](#debouncing-listeners)。 |
| `Middleware() []queue.Middleware` | 返回包装 `Handle` 的[任务中间件](/go/docs/queues#job-middleware)。 |
| `DebounceID() string` | 对[防抖](#debouncing-listeners)运行进行分组。 |

例如，这个监听器为 50 美元及以上的订单赠送礼品卡（`Total` 以美分为单位），并在每次尝试都失败时记录一条警告：

```go
// listeners/reward_gift_card.go
package listeners

import (
	"context"
	"log/slog"

	"go.laravel.com/model"
	"go.laravel.com/queue"

	"app/events"
	"app/models"
)

type RewardGiftCard struct {
	OrderID int64
	Total   int64
}

func QueueGiftCard(e events.OrderPlaced) RewardGiftCard {
	return RewardGiftCard{OrderID: e.OrderID, Total: e.Total}
}

func (j RewardGiftCard) ShouldQueue() bool {
	return j.Total >= 5000
}

func (RewardGiftCard) JobOptions() queue.Options {
	return queue.Options{Queue: "rewards", Tries: 3}
}

func (j RewardGiftCard) Handle(ctx context.Context) error {
	return model.Create(ctx, &models.GiftCard{OrderID: j.OrderID, Amount: 500})
}

func (j RewardGiftCard) Failed(ctx context.Context, err error) error {
	slog.WarnContext(ctx, "Couldn't reward a gift card.", "order", j.OrderID, "error", err)

	return nil
}
```

`ShouldQueue` 在任务推入之前运行，因此被跳过的事件永远不会到达队列。

<a name="debouncing-listeners"></a>
### 防抖监听器

当某个事件快速连续多次触发时，你可能只想处理最后一次。例如，一个用户在一分钟内五次保存个人资料，应该只收到一封确认邮件，而不是五封。请监听 [`model.Updated[models.User]`](/go/docs/models#events) 事件，并给任务一个 `DebounceFor` 选项和一个对相关事件进行分组的 `DebounceID` 方法：

```go
// listeners/send_profile_updated_email.go
package listeners

import (
	"context"
	"strconv"
	"time"

	"go.laravel.com/mail"
	"go.laravel.com/model"
	"go.laravel.com/queue"

	"app/mails"
	"app/models"
)

type SendProfileUpdatedEmail struct {
	User models.User `queue:"model"`
}

func QueueProfileUpdatedEmail(e model.Updated[models.User]) SendProfileUpdatedEmail {
	return SendProfileUpdatedEmail{User: e.Model}
}

func (SendProfileUpdatedEmail) JobOptions() queue.Options {
	return queue.Options{DebounceFor: time.Minute}
}

func (j SendProfileUpdatedEmail) DebounceID() string {
	return strconv.FormatInt(j.User.ID, 10)
}

func (j SendProfileUpdatedEmail) Handle(ctx context.Context) error {
	return mail.To(j.User).Send(ctx, mails.ProfileUpdated{User: j.User})
}
```

现在每个用户都会在最后一次更新一分钟后收到一封邮件。没有 `DebounceID` 时，每个 `SendProfileUpdatedEmail` 任务都会替换它之前的所有任务，不分用户。为了确保用户持续保存时邮件仍会发出，请用 `MaxWait` 限制等待时间，例如 `queue.Options{DebounceFor: time.Minute, MaxWait: 5 * time.Minute}`。

队列在默认的[缓存](/go/docs/cache)存储中跟踪防抖任务，因此请使用每个服务器共享的存储，例如 `database` 或 `redis`。要了解更多关于防抖选项的内容，请查阅队列指南中关于[防抖任务](/go/docs/queues#debounced-jobs)的一节。

<a name="database-transactions"></a>
## 数据库事务

在[数据库事务](/go/docs/database#transactions)内部署分发的事件，会等到最外层事务提交后才运行监听器。如果事务回滚，Laravel 会丢弃待处理的事件，因此监听器永远不会发送收据或读取从未保存的行。在事务之外，`Dispatch` 会立即运行监听器。[任务](/go/docs/queues#jobs-and-database-transactions)和[广播](/go/docs/broadcasting#delivery-and-transactions)也会等待事务提交。

例如，这个版本的 `PlaceOrder` 一起保存订单和它的付款，并且只在两者都提交后分发 `OrderPlaced`：

```go
// store/orders.go
package store

import (
	"context"

	"go.laravel.com/db"
	"go.laravel.com/event"
	"go.laravel.com/model"

	"app/events"
	"app/models"
)

func PlaceOrder(ctx context.Context, customer models.User, total int64) (models.Order, error) {
	order := models.Order{UserID: customer.ID, Total: total}
	err := db.Transaction(ctx, func(ctx context.Context) error {
		if err := model.Create(ctx, &order); err != nil {
			return err
		}

		payment := models.Payment{OrderID: order.ID, Amount: total}
		if err := model.Create(ctx, &payment); err != nil {
			return err
		}

		return event.Dispatch(ctx, events.OrderPlaced{
			OrderID: order.ID,
			Email:   customer.Email,
			Total:   total,
		})
	})

	return order, err
}
```

在事务内部，`Dispatch` 会立即返回 `nil` 并保留事件直到提交。如果某个被保留的监听器在提交后失败，订单已经保存，因此 `db.Transaction` 会[报告](/go/docs/errors#reporting-and-carrying-on)监听器的错误并返回 `nil`。要了解更多关于等待提交的工作，请查阅数据库指南中关于[提交后工作](/go/docs/database#after-commit-work)的一节。

请使用 `db.Transaction` 传给其函数的 `ctx` 来分发。函数之外的上下文，例如处理器的 `r`，不在事务中，因此用它分发会在提交之前立即运行监听器。

<a name="running-listeners-in-the-transaction"></a>
### 在事务中运行监听器

有些监听器必须参与事务本身，例如一个预留库存的监听器，它应该与订单一起成功或回滚。请用 `laravel.ListenAtDispatch` 注册这些监听器，这样它们会在你分发事件时立即运行，而不是等待提交：

```go
// listeners/reserve_stock.go
package listeners

import (
	"context"

	"go.laravel.com/model"

	"app/events"
	"app/models"
)

func ReserveStock(ctx context.Context, e events.OrderPlaced) error {
	return model.Create(ctx, &models.Reservation{OrderID: e.OrderID})
}
```

```go
var All = []laravel.Listener{
	laravel.ListenAtDispatch(ReserveStock),
	laravel.ListenQueued(QueueReceipt),
}
```

监听器收到分发的 `ctx`，它位于事务中，因此它的写入会与订单一起提交或回滚。它的错误会让 `Dispatch` 失败，而从事务函数返回该错误会回滚事务。事件的其他监听器仍然等待提交。请让这些监听器保持快速，因为事务在它们运行时持有行锁。

有些事件整体上都属于事务的一部分，例如某个 `StockReserved` 事件，它的每个监听器写入的行都必须与订单一起回滚。要在分发时运行一个事件的所有监听器，包括用 `laravel.Listen` 注册的监听器，请给事件一个返回 `true` 的 `AtDispatch` 方法：

```go
type StockReserved struct {
	OrderID int64
}

func (StockReserved) AtDispatch() bool {
	return true
}
```

<a name="testing-events"></a>
## 测试事件

当你测试分发事件的代码时，通常想检查它分发了正确的事件，并单独测试监听器。`eventtest.New` 会在测试的应用中安装一个假件，它会记录被分发的事件，而不是运行它们的监听器。把测试客户端传给它，然后对返回的假件进行断言：

```go
// tests/feature/orders_test.go
package feature_test

import (
	"testing"

	"go.laravel.com/eventtest"

	"app/database/factories"
	"app/events"
	"app/tests"
)

func TestPlacingAnOrderDispatchesAnEvent(t *testing.T) {
	client := tests.New(t)
	user := client.Create(factories.User)
	dispatched := eventtest.New(client)

	client.ActingAs(&user).
		PostJSON("/api/orders", map[string]any{"total": 2500}).
		AssertCreated()

	dispatched.AssertDispatched[events.OrderPlaced]()

	dispatched.AssertDispatched(func(e events.OrderPlaced) bool {
		return e.Email == user.Email && e.Total == 2500
	})

	dispatched.AssertDispatchedTimes[events.OrderPlaced](1)
}
```

你也可以调用 `AssertNotDispatched`（接收一个类型或匹配函数）和 `AssertNothingDispatched()`。要直接检查记录的事件，`dispatched.Dispatched[events.OrderPlaced]()` 会按分发顺序返回它们。

假件也会记录模型事件，例如工厂创建用户时的 `model.Created[models.User]` 事件。请像上面的测试那样，在安装假件之前创建测试需要的行，这样假件只会记录请求分发的内容。每个测试都用 `tests.New` 构建自己的应用，因此并行运行的测试永远不会看到彼此的事件。

<a name="faking-selected-events"></a>
### 伪造选定的事件

要只伪造特定事件，同时让所有其他事件照常运行监听器，请用 `eventtest.Only` 指定它们：

```go
dispatched := eventtest.New(client,
	eventtest.Only(events.OrderPlaced{}, events.OrderCancelled{}),
)
```

要伪造除特定事件之外的所有事件，请使用 `eventtest.Except`，例如 `eventtest.New(client, eventtest.Except(events.OrderShipped{}))`。

<a name="testing-a-listener"></a>
### 测试监听器

要测试单个监听器而不运行同一事件的其他监听器，请用 `client.Context()` 和一个事件调用该监听器。上下文携带被测应用，因此监听器的查询会在测试的数据库上运行，而你在客户端上安装的假件（例如[邮件假件](/go/docs/mail#testing)）也会对监听器生效：

```go
func TestReservingStock(t *testing.T) {
	client := tests.New(t)

	if err := listeners.ReserveStock(client.Context(), events.OrderPlaced{OrderID: 42}); err != nil {
		t.Fatal(err)
	}

	client.AssertDatabaseHas("reservations", db.Values{"order_id": 42})
}
```

使用 [`RefreshDatabase`](/go/docs/testing#refreshing-the-database) 时，等待提交的监听器仍会在应用自己的事务提交后运行，即使测试随后会回滚所有内容。

<a name="testing-queued-listeners"></a>
### 测试排队监听器

排队监听器会推入一个任务。要验证分发事件时是否推入了监听器的任务，请使用[队列假件](/go/docs/queues#faking-the-queue)：

```go
func TestPlacingAnOrderQueuesTheReceipt(t *testing.T) {
	client := tests.New(t)
	user := client.Create(factories.User)
	queued := queuetest.New(client)

	client.ActingAs(&user).
		PostJSON("/api/orders", map[string]any{"total": 2500}).
		AssertCreated()

	queued.AssertPushed(func(job queuetest.Job[listeners.SendReceipt]) bool {
		return job.Job.Email == user.Email && job.Queue == "emails"
	})
}
```

由于事件假件会完全阻止监听器运行，当两个假件都安装时，什么都不会到达队列。在测试排队监听器时，请单独使用队列假件。

要测试任务的工作，例如释放或失败，请用你的函数构建任务，并用 [`client.Attempt`](/go/docs/queues#testing-a-job) 运行一次尝试：

```go
job := listeners.QueueReceipt(events.OrderPlaced{
	OrderID: 42,
	Email:   "taylor@example.com",
	Total:   2500,
})

client.Attempt(job).AssertSucceeded()
```
