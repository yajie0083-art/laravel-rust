# 工作流

- [简介](#introduction)
    - [运行如何推进](#how-a-run-advances)
- [准备工作](#setup)
    - [工作流数据表](#the-workflow-tables)
    - [选择存储](#choosing-a-store)
- [定义工作流](#defining-workflows)
- [启动运行](#starting-runs)
    - [只启动一次运行](#starting-a-run-once)
    - [属性](#attributes)
    - [删除运行的数据](#deleting-a-runs-data)
- [步骤](#steps)
    - [重试与超时](#retries-and-timeouts)
    - [步骤的永久失败](#permanent-step-failures)
    - [并行步骤](#parallel-steps)
- [`Handle` 的规则](#rules-for-handle)
    - [在有运行进行中时修改工作流](#changing-a-workflow-with-runs-in-flight)
- [休眠](#sleeping)
- [等待与恢复](#waiting-and-resuming)
    - [提前恢复](#early-resumes)
    - [带类型的令牌](#typed-tokens)
    - [恢复 URL](#resume-urls)
    - [收件箱](#inboxes)
- [检查与取消运行](#inspecting-and-cancelling-runs)
    - [命令](#commands)
- [事件](#events)
- [编写存储](#writing-a-store)
- [测试](#testing)
    - [伪造启动](#faking-starts)
    - [在测试中运行工作流](#running-a-workflow-in-a-test)
    - [测试等待与恢复](#testing-waits-and-resumes)

<a name="introduction"></a>
## 简介

应用中的某些流程会持续数天而不是几秒钟。引导新用户上手可能意味着发送欢迎邮件、等待三天，然后在这个用户尚未创建项目时发送入门提示。仅用[队列任务](/go/docs/queues)实现这套流程，意味着串联延迟任务、在状态列中跟踪进度，并扫描找出中途卡住的用户。

工作流让你把整条流程写成一个 Go 方法。Laravel 会让每个步骤只运行一次，保存其返回值，并让这次运行跨越休眠、webhook、部署和工作进程重启：

```go
// workflows/onboard_user.go
package workflows

import (
	"context"
	"time"

	"go.laravel.com/workflow"
)

type OnboardUser struct {
	UserID int64 `json:"user_id"`
}

func (o OnboardUser) Handle(run *workflow.Run) error {
	if err := run.Do("send welcome email", o.sendWelcomeEmail); err != nil {
		return err
	}
	if err := run.Sleep(3 * 24 * time.Hour); err != nil {
		return err
	}
	projects, err := run.Step("count projects", o.countProjects)
	if err != nil || projects > 0 {
		return err
	}

	return run.Do("send tips", o.sendTips)
}

func (o OnboardUser) sendWelcomeEmail(ctx context.Context) error {
	// 发送欢迎邮件...
	return nil
}

func (o OnboardUser) countProjects(ctx context.Context) (int, error) {
	// 统计用户的项目数量...
	return 0, nil
}

func (o OnboardUser) sendTips(ctx context.Context) error {
	// 发送入门提示...
	return nil
}
```

<a name="how-a-run-advances"></a>
### 运行如何推进

工作流运行在你现有的队列工作进程和连接上，因此无需部署任何新东西。运行的每次推进都是一个队列任务。工作进程从头调用 `Handle`，为每个已经运行过的步骤返回记录的结果，并运行第一个尚未运行的步骤。

当运行到达休眠、等待或步骤的重试退避时，它会挂起。该操作不会返回，工作进程结束这个队列任务，Laravel 会在运行有事情可做时为下一次推进排队。工作流休眠期间没有任何工作进程处于空闲状态，因此一个等待两周的运行在此期间不占用任何资源。

<a name="setup"></a>
## 准备工作

工作流需要一个位于能够延迟任务的连接上的[队列工作进程](/go/docs/queues#running-the-worker)，例如 `database`、`redis` 或 `sqs`。

工作进程推进运行时，Laravel 通过名称查找该运行对应的工作流，因此请向应用注册每种工作流类型的一个值。创建 `workflows/workflows.go`，列出你的工作流：

```go
// workflows/workflows.go
package workflows

var All = []any{
	OnboardUser{},
	ApproveExpense{},
}
```

然后在 `bootstrap/app.go` 中把该列表传给应用：

```go
return laravel.Options{
	// ...
	Jobs:      jobs.All,
	Workflows: workflows.All,
}
```

<a name="the-workflow-tables"></a>
### 工作流数据表

`database` 工作流存储把运行保存在默认数据库连接上的五张表中。新应用没有这些表，因此请在启动工作流之前，在[数据库迁移](/go/docs/migrations)中用 `workflow.CreateTables` 创建它们：

```go
// database/migrations/2026_01_01_000000_create_workflow_tables.go
package migrations

import (
	"context"

	"go.laravel.com/workflow"
)

func createWorkflowTables(ctx context.Context) error {
	return workflow.CreateTables(ctx)
}
```

`workflow.CreateTables` 会创建 `workflow_runs`、`workflow_steps`、`workflow_waits`、`workflow_resumes` 和 `workflow_attributes` 及其索引。把该迁移加入 `migrations.All`，然后运行 `laravel migrate`。要把这些表放在另一个数据库连接上，请把 `DB_WORKFLOW_CONNECTION` 设置为该连接的名称。

<a name="choosing-a-store"></a>
### 选择存储

默认情况下，Laravel 把工作流运行保存在 `database` 存储中，并在测试中切换到 `memory` 存储，因此你的工作流测试不需要任何表。设置 `WORKFLOW_STORE` 可以选择其他存储。`memory` 存储在进程退出时会丢失所有运行，因此绝不要在生产环境中使用它。

在 `bootstrap/app.go` 的 `Register` 选项中按名称注册[你编写的存储](#writing-a-store)，然后用 `WORKFLOW_STORE=dynamodb` 选择它：

```go
return laravel.Options{
	// ...
	Workflows: workflows.All,
	Register: func(app *laravel.Registrar) error {
		app.WorkflowStore("dynamodb", dynamo.NewStore(
			app.Env().String("DYNAMO_WORKFLOWS_TABLE", "workflows"),
		))

		return nil
	},
}
```

由于是 `WORKFLOW_STORE` 选择存储，你的测试仍会停留在它们为你选择的 `memory` 存储上。[扩展包](/go/docs/packages)也用同样的方式，在其 `Register` 方法中通过 `app.WorkflowStore` 注册存储。

<a name="defining-workflows"></a>
## 定义工作流

和[队列任务](/go/docs/queues#creating-jobs)一样，工作流是一个结构体，其字段就是它的输入。它的 `Handle` 方法负责完成工作。请把每个工作流放在 `workflows` 目录下自己的文件中，并在 `workflows.All` 中注册它的一个值。

`Handle` 接收 `*workflow.Run`，它的方法就是工作流的持久化操作：步骤、休眠和等待。`Handle` 返回一个错误，或返回一个值和一个错误。返回的值就是运行的输出，[`workflow.Find`](#inspecting-and-cancelling-runs) 和 `workflow:show` 会显示它。返回错误会让运行失败。

Laravel 在运行开始时把工作流的字段编码为 JSON，并在每次推进时解码，因此请为字段加上 `json` 标签，并让它们只包含普通数据，例如 ID。在步骤内部，请通过步骤的 `ctx` 访问你的服务和数据库，例如 `services.From(ctx)`。例如，下面是一个完整的工作流文件，它向订单扣款、把收据通过邮件发送出去，并把收据作为运行的输出返回：

```go
// workflows/checkout.go
package workflows

import (
	"context"

	"go.laravel.com/mail"
	"go.laravel.com/model"
	"go.laravel.com/workflow"

	"app/mails"
	"app/models"
	"app/services"
)

type Receipt struct {
	ChargeID string `json:"charge_id"`
}

type Checkout struct {
	OrderID int64 `json:"order_id"`
}

func (c Checkout) Handle(run *workflow.Run) (Receipt, error) {
	receipt, err := run.Step("charge card", c.chargeCard)
	if err != nil {
		return Receipt{}, err
	}

	if err := run.Do("send receipt", c.sendReceipt(receipt)); err != nil {
		return Receipt{}, err
	}

	return receipt, nil
}

func (c Checkout) chargeCard(ctx context.Context) (Receipt, error) {
	order, err := model.Find[models.Order](ctx, c.OrderID)
	if err != nil {
		return Receipt{}, err
	}

	chargeID, err := services.From(ctx).Billing.Charge(ctx, order)
	if err != nil {
		return Receipt{}, err
	}

	return Receipt{ChargeID: chargeID}, nil
}

func (c Checkout) sendReceipt(receipt Receipt) func(context.Context) error {
	return func(ctx context.Context) error {
		order, err := model.Find[models.Order](ctx, c.OrderID)
		if err != nil {
			return err
		}

		return mail.To(mail.Addr(order.Email)).Send(ctx, mails.OrderReceipt{
			Order:    order,
			ChargeID: receipt.ChargeID,
		})
	}
}
```

Laravel 以工作流的包路径和类型来命名它，例如 `app/workflows.Checkout`，并把该名称与每次运行一起保存。重命名或移动类型会让它的运行持有一个无人应答的名称，因此请为可能需要移动的工作流提供一个 `WorkflowName` 方法。要把工作流的队列任务发送到它们自己的队列，请再添加一个 `WorkflowOptions` 方法：

```go
func (Checkout) WorkflowName() string {
	return "orders.checkout"
}

func (Checkout) WorkflowOptions() workflow.Options {
	return workflow.Options{Queue: "workflows"}
}
```

工作流还可以有一个 `Failed` 方法，Laravel 会在运行最终失败后调用它一次，例如把订单标记为失败，让你的支持团队看到：

```go
func (c Checkout) Failed(ctx context.Context, err error) error {
	_, updateErr := db.Table("orders").
		WhereEq("id", c.OrderID).
		Update(ctx, db.Values{"status": "failed"})

	return updateErr
}
```

Laravel 会把 `Failed` 返回的错误报告给你的[错误报告](/go/docs/errors)。要对每一个失败的运行采取行动，而不是只针对某个工作流，请监听 [`workflow.RunFailed`](#events)。

<a name="starting-runs"></a>
## 启动运行

要启动一次运行，请把工作流传给 `workflow.Start`，就像分发队列任务那样。`Start` 保存运行、为它的第一次推进排队，并返回运行的 ID：

```go
package registration

import (
	"go.laravel.com/web"
	"go.laravel.com/workflow"

	"app/models"
	"app/workflows"
)

func Store(r *web.Request) *web.Response {
	user := models.CurrentUser(r)
	if _, err := workflow.Start(r, workflows.OnboardUser{UserID: user.ID}); err != nil {
		return web.Fail(err)
	}

	return web.Redirect("/dashboard")
}
```

你可以把运行的队列任务发送到特定的队列连接或队列，或延迟运行的启动时间。你在启动时选择的连接和队列会应用于运行的整个生命周期：

```go
id, err := workflow.OnConnection("redis").
	OnQueue("workflows").
	Delay(time.Hour).
	Start(r, workflows.OnboardUser{UserID: user.ID})
```

要在指定时间启动运行，例如团队的试用期结束时，请使用 `DelayUntil`：

```go
id, err := workflow.DelayUntil(team.TrialEndsAt).
	Start(r, workflows.ConvertTrial{TeamID: team.ID})
```

在 `db.Transaction` 内部启动的运行会等待事务提交，如果事务回滚则完全不会启动，这与[分发队列任务](/go/docs/queues#jobs-and-database-transactions)的行为一致。Laravel 还会保留请求的[上下文值](/go/docs/context#adding-to-the-context)，例如当前租户，并在运行的每次推进时恢复它们。

<a name="starting-a-run-once"></a>
### 只启动一次运行

表单被提交两次，或 webhook 被投递两次，都可能把同一个工作流启动两次。要防止第二次运行，请用 `workflow.StartOnce` 和一个 key 来启动它。如果某个未完成的运行已经持有该 key，`StartOnce` 不会保存任何内容，而是返回那个运行：

```go
func Submit(r *web.Request) *web.Response {
	expenseID, err := r.PathInt("expense")
	if err != nil {
		return web.Abort(http.StatusNotFound)
	}
	key := fmt.Sprintf("expenses.%d", expenseID)

	started, err := workflow.StartOnce(r, key, workflows.ApproveExpense{ExpenseID: expenseID})
	if err != nil {
		return web.Fail(err)
	}
	if started.Outcome == workflow.StartedExisting {
		slog.InfoContext(r, "The expense is already waiting for approval.", "run", started.ID)
	}

	return web.Redirect("/expenses")
}
```

`started.Outcome` 是 `workflow.StartedNew` 或 `workflow.StartedExisting`，`started.ID` 是新运行的 ID，或持有该 key 的运行的 ID。运行在完成、失败或被取消后会释放它的 key，因此一笔报销在被拒绝后再次提交会启动新的运行。在 `db.Transaction` 内部，`StartOnce` 返回 `workflow.StartedOnCommit`，并在事务提交时检查该 key。

<a name="attributes"></a>
### 属性

属性是运行上的简短标签，例如它所属的租户或它当前所处的阶段。你可以用 `workflow:list --attribute` 按属性筛选运行，并在 `workflow:show` 和 `RunInfo.Attributes` 中读取它们。要在运行启动时为其设置属性，请使用 `workflow.Attribute`：

```go
id, err := workflow.Attribute("tenant", "acme").
	Attribute("plan", "pro").
	Start(r, workflows.OnboardUser{UserID: user.ID})
```

你也可以在运行推进过程中修改它的属性，这样运维你应用的人无需阅读步骤就能看出运行处于哪个阶段。再次设置某个属性会替换它的值：

```go
if _, err := run.Step("charge card", c.chargeCard); err != nil {
	return err
}
run.SetAttribute("phase", "shipping")
```

Laravel 会在每次推进结束时保存属性，无论是休眠、等待、完成还是失败。请让属性值保持简短且不含敏感数据，因为只要你还保留这次运行，它们就会一直跟随运行。

<a name="deleting-a-runs-data"></a>
### 删除运行的数据

运行会保留它的输入、各步骤的输出以及它自己的输出，直到 `workflow:prune` 将其删除。对于处理敏感数据（例如银行账户信息）的工作流，请用 `PurgeWhenFinished` 启动运行，它会在运行完成、失败或被取消后立即删除这些数据：

```go
id, err := workflow.PurgeWhenFinished().
	Start(r, workflows.VerifyBankAccount{AccountID: account.ID})
```

运行会保留它的 ID、状态、属性以及步骤的名称和时间，因此 `workflow:list` 和 `workflow:show` 仍会显示它，只是用 `<data deleted>` 代替了它的输入。它的 `RunInfo.Purged` 为 `true`，`Output` 为空，因此请在步骤内部保存你需要的任何输出。已被清除数据的失败运行无法重试。

<a name="steps"></a>
## 步骤

`run.Step` 运行一个函数一次，并以步骤名称保存它返回的内容。在之后的推进中，`Step` 会直接返回保存的值，而不会再次调用该函数。函数会收到一个属于自己的 `ctx`，并返回一个值和一个错误，因此它可以是工作流的方法，也可以是内联函数：

```go
receipt, err := run.Step("charge card", c.chargeCard)
if err != nil {
	return err
}

total, err := run.Step("total the order", func(ctx context.Context) (int64, error) {
	order, err := model.Find[models.Order](ctx, c.OrderID)
	if err != nil {
		return 0, err
	}

	return order.Total, nil
})
```

每次推进（包括第一次）时，该值都会经过 JSON 编码，因此请返回一个能经受 JSON 编码与解码的类型，例如带 `json` 标签的结构体。对于只返回错误、不返回值的步骤，请使用 `run.Do`：

```go
if err := run.Do("send receipt", c.sendReceipt(receipt)); err != nil {
	return err
}
```

步骤名称在多次推进之间标识保存的结果，会显示在 `workflow:show` 中，并允许测试替换某个步骤的输出。每个名称在一次运行内必须唯一，因此在循环中调用步骤时，请包含索引或 key：

```go
for _, day := range []int{1, 3, 7} {
	if err := run.Sleep(time.Duration(day) * 24 * time.Hour); err != nil {
		return err
	}
	if err := run.Do(fmt.Sprintf("send reminder %d", day), o.sendReminder(day)); err != nil {
		return err
	}
}
```

<a name="retries-and-timeouts"></a>
### 重试与超时

默认情况下，Laravel 最多尝试一个失败的步骤三次。它在第二次尝试前等待 10 秒，在第三次前等待一分钟，panic 也算一次失败的尝试。你可以修改步骤的尝试次数、退避时间以及单次尝试的运行时长：

```go
receipt, err := run.Step("charge card", c.chargeCard,
	workflow.Tries(5),
	workflow.Backoff(10*time.Second, time.Minute, 10*time.Minute),
	workflow.Timeout(30*time.Second),
)
```

每次退避期间运行都会挂起，因此等待时不会占用工作进程。当退避的等待序列用完后，最后一次会重复使用。超过超时的尝试会失败，其 `ctx` 也会结束。

有些服务会告诉你何时重试，例如某个 API 的 `429` 响应带有 `Retry-After` 头。要按该时长等待而不是使用步骤的退避，请通过 `workflow.RetryAfter` 返回错误，或使用带时间的 `workflow.RetryAt`。这次尝试仍然计入步骤的尝试次数：

```go
func (s SyncContacts) syncContacts(ctx context.Context) error {
	res, err := httpclient.Post(ctx, "https://crm.example.com/contacts/sync")
	if err != nil {
		return err
	}
	if wait, ok := res.RetryAfter(ctx); ok {
		return workflow.RetryAfter(wait, errors.New("the CRM is busy"))
	}

	return res.EnsureSuccessful()
}
```

`res.RetryAfter` 只在 `429` 或 `503` 响应带有 `Retry-After` 头时报出等待时间。任何其他失败的响应都会通过 `EnsureSuccessful` 让本次尝试失败，步骤会在退避之后再次尝试。

如果工作进程在步骤的工作完成之后、Laravel 保存其结果之前崩溃，该步骤会再次运行，因此请让你的步骤可以安全地重复执行。在步骤内部，`workflow.CurrentStep(ctx)` 返回正在进行的尝试。它的 `Key` 组合了运行的 ID 和步骤名称，并在多次尝试之间保持不变，因此你可以把它作为幂等键传给支付服务商，避免重试造成重复扣款：

```go
func (c Checkout) chargeCard(ctx context.Context) (Receipt, error) {
	res, err := httpclient.Header("Idempotency-Key", workflow.CurrentStep(ctx).Key).
		JSON(map[string]int64{"order_id": c.OrderID}).
		EnsureSuccessful().
		Post(ctx, "https://payments.example.com/charges")
	if err != nil {
		return Receipt{}, err
	}

	return res.JSON[Receipt]()
}
```

`CurrentStep(ctx).Number` 是本次尝试的序号，从 1 开始，例如可以用它在最后一次尝试时改变步骤的行为。

<a name="permanent-step-failures"></a>
### 步骤的永久失败

有些错误不会因为再试一次而消失，例如银行拒绝的银行卡。要立即让步骤失败，请通过 `workflow.Fatal` 返回错误：

```go
receipt, err := gateway.Charge(ctx, c.OrderID)
if errors.Is(err, gateway.ErrDeclined) {
	return Receipt{}, workflow.Fatal(err)
}
```

当步骤用完尝试次数或返回 `Fatal` 错误时，`Step` 会返回一个 `*workflow.StepFailedError`，其中包含步骤名称和它最后一次的错误。从 `Handle` 返回它会让运行失败。在之后的每次推进中，该步骤都会返回同样的错误，因此检查它的代码每次都会走同一个分支。

这让你可以用普通的 Go 编写补偿步骤。例如，一个旅行预订工作流可以在预订酒店失败时取消航班：

```go
flight, err := run.Step("book flight", t.bookFlight)
if err != nil {
	return err
}
if _, err := run.Step("book hotel", t.bookHotel); err != nil {
	if cancelErr := run.Do("cancel flight", t.cancelFlight(flight)); cancelErr != nil {
		return cancelErr
	}

	return err
}
```

`"cancel flight"` 是一个普通步骤，因此 Laravel 会像对待 `"book flight"` 和 `"book hotel"` 那样重试它并保存其结果。

<a name="parallel-steps"></a>
### 并行步骤

`run.Go` 在属于自己的 goroutine 中运行一个步骤，因此多个步骤可以在当前工作进程上同时运行。它返回一个任务，该任务的 `Wait` 返回该步骤的返回值：

```go
projects := run.Go("count projects", o.countProjects)
teammates := run.Go("count teammates", o.countTeammates)

p, err := projects.Wait()
if err != nil {
	return err
}
t, err := teammates.Wait()
if err != nil {
	return err
}
```

请在下一个操作之前等待每一个任务。当某个任务的步骤需要等待重试时，运行会在其他任务完成后挂起，它们的结果会保留到下一次推进。

要把工作分散到许多队列工作进程并等待全部完成，请在一个步骤内分发[任务批](/go/docs/queues#job-batches)，然后等待一个由批的 `Then` 回调[恢复](#waiting-and-resuming)的令牌。Laravel 会把该回调作为队列任务运行，因此请把它的类型列入 `jobs.All`：

```go
// jobs/import_finished.go
type ImportFinished struct {
	Token workflow.Token[bool] `json:"token"`
}

func (c ImportFinished) Then(ctx context.Context, batch *queue.Batch) error {
	_, err := workflow.Resume(ctx, c.Token, true)

	return err
}
```

```go
func (i ImportContacts) Handle(run *workflow.Run) error {
	token := workflow.Token[bool](fmt.Sprintf("imports.%d.done", i.ImportID))

	if err := run.Do("dispatch batch", func(ctx context.Context) error {
		chunks := make([]jobs.ImportCSV, len(i.Chunks))
		for n, rows := range i.Chunks {
			chunks[n] = jobs.ImportCSV{Rows: rows}
		}
		_, err := queue.NewBatch(chunks).
			Then(jobs.ImportFinished{Token: token}).
			Dispatch(ctx)

		return err
	}); err != nil {
		return err
	}
	if _, err := run.WaitFor(token); err != nil {
		return err
	}

	return run.Do("mark import complete", i.markComplete)
}
```

<a name="rules-for-handle"></a>
## `Handle` 的规则

`Handle` 在每次推进时都从头运行，因此它每次到达同一个位置时必须走同一条路径。Laravel 会尽可能检查这一点，并以一个指明所违反规则的错误让运行失败：

- **在步骤内完成所有 I/O。** 步骤之外的查询或 HTTP 调用在下次推进时可能返回不同的结果。
- **只根据工作流的字段以及步骤、休眠和等待返回的内容进行分支。** 在步骤内部读取时间和随机值。`run.ID()` 和 `run.StartedAt()` 在每次推进时都返回相同的值，因此可以在任何地方使用它们。
- **为每个步骤和休眠指定各自的名称，并且每个令牌只等待一次。** 重复使用某个步骤的名称或某个等待的令牌会让运行失败，通过两个收件箱读取同一个令牌的收件箱同样如此。
- **只通过 `run.Go` 在 goroutine 中运行步骤，并在休眠或生成令牌之前等待每个任务。** 在有任务尚未完成时进行未命名的休眠或调用 `run.NewToken` 会让运行失败，因为它的编号在下次推进时可能发生变化。

当某个操作让运行挂起时，它不会返回，该次推进中它之后的代码也不会运行。`Handle` 中的 defer 函数仍会运行，因此不要 defer 那些只应发生一次的工作，例如发送邮件。

<a name="changing-a-workflow-with-runs-in-flight"></a>
### 在有运行进行中时修改工作流

工作流会休眠和等待数天，因此你经常会在某些运行仍在进行中时部署对工作流的修改。当一个休眠中的运行醒来时，工作进程会运行你新的 `Handle`，并按名称把每个步骤与该运行已保存的步骤进行匹配。添加和删除步骤是安全的，但重命名步骤或改变其返回类型则需要小心：

| 变更 | 对进行中运行的影响 |
| --- | --- |
| 添加步骤 | 运行到达该步骤时会运行这个新步骤。 |
| 删除步骤 | 运行会忽略该步骤保存的结果。 |
| 重命名步骤 | 运行会以新名称再次运行该步骤，因此不要重命名有副作用的步骤。 |
| 改变步骤的类型 | 运行会失败并指明该步骤，除非保存的 JSON 仍能按新类型解码。 |
| 重写流程 | 编写一个新的工作流类型，并保留旧的类型直到它的运行全部结束。 |

<a name="sleeping"></a>
## 休眠

调用 `run.Sleep` 让运行挂起一段时间，或调用 `run.SleepUntil` 让它挂起到某个时间。Laravel 按运行到达休眠的顺序为其编号，因此 `workflow:show` 会把它们列为 `sleep 1`、`sleep 2`，依此类推。你也可以改用 `workflow.Named` 为休眠命名：

```go
if err := run.Sleep(3 * 24 * time.Hour); err != nil {
	return err
}
if err := run.Sleep(time.Hour, workflow.Named("trial grace period")); err != nil {
	return err
}
if err := run.SleepUntil(t.TrialEndsAt); err != nil {
	return err
}
```

休眠是延迟的队列任务，因此它们需要一个能够延迟任务的队列连接。SQS FIFO 队列无法做到这一点，而 `sync` 连接会在任务分发时立即运行它，因此在其上运行的运行会停在第一个休眠处，直到某个测试或 `workflow:recover` 推进它。

<a name="waiting-and-resuming"></a>
## 等待与恢复

有些工作流会等待某个人或另一个服务，例如等待经理批准一笔报销。`run.WaitFor` 会让运行挂起，直到应用的另一个部分用 `workflow.Resume` 给运行的令牌赋予一个值。例如，下面这个工作流等待经理的决定：

```go
// workflows/approve_expense.go
package workflows

import (
	"fmt"

	"go.laravel.com/workflow"
)

type Decision string

const (
	Approved Decision = "approved"
	Rejected Decision = "rejected"
)

type ApproveExpense struct {
	ExpenseID int64 `json:"expense_id"`
}

func (a ApproveExpense) Handle(run *workflow.Run) error {
	if err := run.Do("ask the manager", a.askManager); err != nil {
		return err
	}
	token := workflow.Token[Decision](fmt.Sprintf("expenses.%d.decision", a.ExpenseID))
	decision, err := run.WaitFor(token)
	if err != nil {
		return err
	}
	if decision == Approved {
		return run.Do("pay out", a.payOut)
	}

	return run.Do("notify the employee", a.notifyRejected)
}
```

当运行到达 `WaitFor` 时，它会认领 `expenses.42.decision`，并拥有该令牌，直到运行完成、失败或被取消。在这个例子中，发给经理的邮件链接到一个路由，其处理器会恢复该运行：

```go
func Approve(r *web.Request) *web.Response {
	token := workflow.Token[workflows.Decision](
		"expenses." + r.PathValue("expense") + ".decision",
	)
	resumed, err := workflow.Resume(r, token, workflows.Approved)
	if err != nil {
		return web.Fail(err)
	}
	if resumed == workflow.ResumeNotFound {
		return web.Redirect("/expenses").With(
			"status",
			"This expense was already decided.",
		)
	}

	return web.Redirect("/expenses")
}
```

当某个未完成的运行拥有该令牌并收到值时，`workflow.Resume` 返回 `workflow.ResumeDelivered`。当没有未完成的运行拥有该令牌时，Laravel 不会保存任何内容并返回 `workflow.ResumeNotFound`，因此对已经决定过的报销再次点击，不会影响之后的运行。在 `db.Transaction` 内部，`Resume` 会等待事务提交并返回 `workflow.ResumeOnCommit`。

令牌是一个标识符，而不是秘密。任何能访问该路由的人都可以恢复运行，因此请用[策略](/go/docs/authorization)（例如检查登录用户是否管理这笔报销）或[签名 URL](/go/docs/urls#signed-urls)来保护该路由。

像 `expenses.42.decision` 这样的令牌指向当前拥有它的那个未完成运行，因此一个在旧标签页中打开的审批页面仍可能决定一个更新的运行。如果页面只应恢复渲染它的那个运行，请把运行的 ID 包含在令牌中，并在页面的表单或链接中传递该令牌（[恢复 URL](#resume-urls)会自动携带它的令牌）：

```go
token := workflow.Token[Decision](
	fmt.Sprintf("expenses.%d.decision.%s", a.ExpenseID, run.ID()),
)
decision, err := run.WaitFor(token)
```

同一时间只允许一个未完成的运行拥有某个令牌。如果第二个运行等待一个已被另一个未完成运行拥有的令牌，第二个运行会失败，并给出指明拥有者的错误。请把记录的 ID 包含在令牌中，并在一条记录最多只应有一个未完成运行时使用 [`StartOnce`](#starting-a-run-once)。

要在一段时间后停止等待，请使用带超时的 `run.WaitWithin`。当时间在恢复到达之前过去时，它报告 `false`：

```go
decision, decided, err := run.WaitWithin(token, 3*24*time.Hour)
if err != nil {
	return err
}
if !decided {
	return run.Do("escalate", a.escalate)
}
```

要在恢复之前检查正在等待某个令牌的运行，例如读取它的属性，请调用 `workflow.WaitingFor`。当当前没有运行在等待该令牌时，包括某个运行已经[认领](#early-resumes)了令牌但尚未到达其等待点的情况，它报告 `false`：

```go
run, found, err := workflow.WaitingFor(r, token)
if err != nil {
	return web.Fail(err)
}
if !found {
	return web.Abort(http.StatusNotFound)
}
// 恢复之前检查 run.Attributes...
```

<a name="early-resumes"></a>
### 提前恢复

有时恢复会在运行到达其等待点之前到达。例如，某个步骤可能请求支付服务商向银行卡扣款，而服务商的 webhook 可能在该步骤完成、运行到达 `WaitFor` 之前就到达你的应用。由于还没有运行拥有该令牌，`workflow.Resume` 会返回 `workflow.ResumeNotFound`。

要捕获提前到来的恢复，请在用 `workflow.ClaimToken` 启动运行时认领令牌。运行会立即拥有该令牌，而在它到达 `WaitFor` 之前发送的任何值都会按到达顺序排队：

```go
id, err := workflow.ClaimToken(workflows.ChargedFor(order.ID)).
	Start(r, workflows.ChargeOrder{OrderID: order.ID})
```

如果另一个未完成的运行已经拥有该令牌，启动运行会以 `*workflow.TokenOwnedError` 失败。你可以为运行将要等待的每个令牌链式调用 `ClaimToken`。

如果你在运行启动时不知道令牌，请在 `workflow.Resume` 返回 `workflow.ResumeNotFound` 时用非 `2xx` 状态响应 webhook，以便服务商在运行进入等待后重试。[Webhook URL](#webhook-urls)会自动返回 `404 Not Found`；在你自己的路由中，请检查结果：

```go
func Charged(r *web.Request) *web.Response {
	charge, err := r.JSON[workflows.Charge]()
	if err != nil {
		return web.Fail(err)
	}
	orderID, err := r.PathInt("order")
	if err != nil {
		return web.Abort(http.StatusNotFound)
	}
	resumed, err := workflow.Resume(r, workflows.ChargedFor(orderID), charge)
	if err != nil {
		return web.Fail(err)
	}
	if resumed == workflow.ResumeNotFound {
		return web.Abort(http.StatusNotFound)
	}

	return web.NoContent().WithStatus(http.StatusAccepted)
}
```

<a name="typed-tokens"></a>
### 带类型的令牌

`workflow.Token[T]` 是一个字符串，同时也指明了其值的类型。工作流和恢复它的处理器共享同一个令牌，因此编译器会检查处理器发送的是 `Decision`，运行解码该值时也不会出错。请定义一个返回令牌的函数，并在两边都调用它：

```go
func DecisionFor(expenseID int64) workflow.Token[Decision] {
	return workflow.Token[Decision](fmt.Sprintf("expenses.%d.decision", expenseID))
}
```

```go
// 在工作流中...
decision, err := run.WaitFor(DecisionFor(a.ExpenseID))

// 在路由的处理器中...
_, err := workflow.Resume(r, workflows.DecisionFor(expenseID), workflows.Approved)
```

令牌就是一个字符串，因此模型或工作流结构体可以保存一个。

当你的代码无需知道令牌时，例如某个等待只能通过[恢复 URL](#resume-urls) 到达，`run.NewToken` 会基于运行的 ID 生成一个：

```go
decision := run.NewToken[Decision]()
```

<a name="resume-urls"></a>
### 恢复 URL

当某个路由只用于恢复工作流时，例如上面的 `Approve` 处理器，Laravel 可以为你生成恢复运行的签名 URL。

`workflow.ResumeURL` 返回一个签名链接，用固定值恢复运行，例如邮件中的「Approve」按钮。请在发送邮件的步骤内构建该 URL：

```go
token := DecisionFor(a.ExpenseID)

if err := run.Do("email the manager", func(ctx context.Context) error {
	approve, err := workflow.ResumeURL(
		ctx,
		token,
		Approved,
		workflow.Expires(3*24*time.Hour),
	)
	if err != nil {
		return err
	}

	return mail.To(mail.Addr(a.ManagerEmail)).Send(ctx, mails.ApproveExpense{ApproveURL: approve})
}); err != nil {
	return err
}
decision, err := run.WaitFor(token)
```

该 URL 会以 `202 Accepted` 响应 `GET` 和 `POST` 请求，或在没有未完成运行拥有该令牌时返回 `404 Not Found`。`HEAD` 请求不会恢复任何内容，因此链接检查器无法批准这笔报销；签名无效或已过期的请求会收到 `403`。

<a name="webhook-urls"></a>
#### Webhook URL

`workflow.WebhookURL` 返回一个签名 URL，其他服务可以向其 POST JSON，运行会把请求体作为它的值。例如，下面这个步骤把收据发送给一个扫描服务并带上回调 URL，工作流则等待扫描服务把收据总额 POST 回来：

```go
type Scan struct {
	TotalCents int64 `json:"total_cents"`
}
```

```go
token := workflow.Token[Scan](fmt.Sprintf("expenses.%d.scan", a.ExpenseID))

if err := run.Do("request receipt scan", func(ctx context.Context) error {
	callback, err := workflow.WebhookURL(ctx, token)
	if err != nil {
		return err
	}
	_, err = httpclient.JSON(map[string]string{
		"receipt_url":  a.ReceiptURL,
		"callback_url": callback,
	}).
		EnsureSuccessful().
		Post(ctx, "https://scanner.example.com/scans")

	return err
}); err != nil {
	return err
}
scan, err := run.WaitFor(token)
```

请求体不是 JSON 的请求会收到 `400`，运行则继续等待。运行会在下一次推进时按令牌的类型解码请求体，如果无法解码则失败。

<a name="customizing-the-resume-response"></a>
#### 自定义响应

要用你自己的页面代替 `202 Accepted` 来响应，例如一个「谢谢，报销已批准」的视图，请用 `workflow.Through` 把 URL 指向你的某个路由，并以名称和值的形式给出该路由的参数。路由的处理器用 `workflow.Accept` 恢复运行，它会检查签名并返回值：

```go
approve, err := workflow.ResumeURL(ctx, token, Approved,
	workflow.Expires(3*24*time.Hour),
	workflow.Through("expenses.decided", "expense", a.ExpenseID),
)
```

```go
// routes/web.go
route.Get("/expenses/{expense}/decided", expenses.Decided).Name("expenses.decided")
```

```go
func Decided(r *web.Request) *web.Response {
	resume, err := workflow.Accept[workflows.Decision](r)
	if err != nil {
		return web.Fail(err)
	}

	return web.View("expenses.decided", map[string]any{
		"expense":        r.PathValue("expense"),
		"approved":       resume.Value == workflows.Approved,
		"alreadyDecided": resume.Outcome == workflow.ResumeNotFound,
	})
}
```

当签名无效或过期时，`Accept` 返回一个会以 `403` 响应的错误，因此 `web.Fail` 会发送正确的响应。当没有未完成运行拥有该令牌时，例如经理在运行结束后再次点击链接，`resume.Outcome` 为 `workflow.ResumeNotFound`。路由中间件在处理器之前运行，因此把 `Authenticate` 放在该路由上可以确保只有登录用户才能恢复运行。

签名只能证明 URL 是由你的应用生成的，而不能证明是谁打开了它，因此任何拿到链接的人都能恢复运行，包括邮件服务商的链接扫描器。对于敏感的审批，请把该路由置于 `Authenticate` 之后，或链接到一个表单会调用 `workflow.Resume` 的页面。

<a name="inboxes"></a>
### 收件箱

`run.WaitFor` 等待一个值。要随时间接收多个值，例如投票或回复，请用 `run.Inbox` 为该令牌打开一个收件箱。每次调用收件箱的 `Next` 都会让运行挂起，直到下一个值到达，并按值到达的顺序返回它们。

例如，一笔大额报销可能需要两位经理批准。下面这个工作流会询问审批人，然后读取他们的投票。只要有人投反对票，它就拒绝这笔报销；当两位不同的经理投赞成票后，它就批准；如果五天过去仍没有投票，就让其过期：

```go
type Vote struct {
	ApproverID int64 `json:"approver_id"`
	Approve    bool  `json:"approve"`
}

type Outcome string

type ApproveLargeExpense struct {
	ExpenseID int64 `json:"expense_id"`
}

func VotesFor(expenseID int64) workflow.Token[Vote] {
	return workflow.Token[Vote](fmt.Sprintf("expenses.%d.votes", expenseID))
}

func (a ApproveLargeExpense) Handle(run *workflow.Run) (Outcome, error) {
	if err := run.Do("ask the approvers", a.askApprovers); err != nil {
		return "", err
	}

	votes := run.Inbox(VotesFor(a.ExpenseID))
	approvers := map[int64]bool{}
	for len(approvers) < 2 {
		vote, ok, err := votes.NextWithin(5 * 24 * time.Hour)
		switch {
		case err != nil:
			return "", err
		case !ok:
			return "expired", nil
		case !vote.Approve:
			return "rejected", nil
		}
		approvers[vote.ApproverID] = true
	}

	return "approved", nil
}
```

每个投票都通过 `workflow.Resume` 和收件箱的令牌到达收件箱，就像单个等待的值一样。循环会在你的代码返回时结束，或在五天过去且 `NextWithin` 报告 `false` 时结束。

Laravel 会记录超时的读取，因此之后的每次推进都会让循环停留在同一个读取处，即使之后有投票到达。迟到的投票不会丢失。超时只作用于那一次读取，因此同一收件箱上之后的 `NextWithin` 会立即返回该投票。

你也可以为收件箱的令牌构建[恢复 URL 和 Webhook URL](#resume-urls)，例如每位审批人邮件中的「Approve」和「Reject」链接：

```go
approve, err := workflow.ResumeURL(
	ctx,
	VotesFor(a.ExpenseID),
	Vote{ApproverID: approver.ID, Approve: true},
)
```

对该 URL 的每个请求都会向收件箱添加另一个值，因此连点两次链接的审批人会投两次票。请统计不同的审批人，而不是统计值的数量，就像上面的 `approvers` map 那样。

第一次 `Next` 或 `NextWithin` 会像 `WaitFor` 一样为运行认领令牌，之后收件箱会接收发送给该令牌的每一个值，包括运行正在执行步骤期间到达的值。要捕获第一次读取之前发送的值，请在[启动运行时认领令牌](#early-resumes)。一次运行最多可以读取收件箱 1,000 次，因此请把更长的对话交给新的运行。

<a name="inspecting-and-cancelling-runs"></a>
## 检查与取消运行

`workflow.Find` 返回运行的状态、它的步骤，以及它的输出或错误。`workflow.RunInfo` 可以编码为 JSON，因此处理器可以把它返回用于进度页面：

```go
func Show(r *web.Request) *web.Response {
	run, found, err := workflow.Find(r, workflow.RunID(r.PathValue("run")))
	if err != nil {
		return web.Fail(err)
	}
	if !found {
		return web.Abort(http.StatusNotFound)
	}

	return web.JSON(run)
}
```

`RunInfo` 包含运行的 `Status`、带尝试次数和时间的 `Steps`、作为 JSON 的 `Output`、`Error` 以及 `Attributes`。它的 `WaitingFor` 方法返回运行正在等待的令牌，而某个等待的 `StepInfo.TimedOut` 可以区分超时的等待和被恢复响应的等待。

要停止一次运行，请调用 `workflow.Cancel`，`workflow:cancel` 也会调用它。正在运行的步骤会完成，之后不会再有步骤启动。Laravel 会用你给出的原因分发 `workflow.RunCancelled`，该原因也会显示在 `workflow:show` 和 `RunInfo.Error` 中：

```go
cancelled, err := workflow.Cancel(ctx, id, "the customer closed their account")
```

当运行不存在或已经结束时，`Cancel` 报告 `false`。

你可以在模型上保存运行的 ID，以便之后查找或取消该运行，例如每个用户的上手引导运行。在迁移中添加一个可空的 `onboarding_run_id` 列，类型为 `uuid` 列或 36 个字符的字符串，然后在模型中添加一个 `*workflow.RunID` 字段：

```go
type User struct {
	ID              int64           `db:"id"`
	OnboardingRunID *workflow.RunID `db:"onboarding_run_id"`
}
```

在启动运行时保存 ID，在需要该运行时再读回来：

```go
// 启动工作流时...
id, err := workflow.Start(r, workflows.OnboardUser{UserID: user.ID})
if err != nil {
	return web.Fail(err)
}
if err := model.Update(r, user, db.Values{"onboarding_run_id": id}); err != nil {
	return web.Fail(err)
}

// 之后检查或取消运行时...
if user.OnboardingRunID != nil {
	run, found, err := workflow.Find(r, *user.OnboardingRunID)
}
```

<a name="commands"></a>
### 命令

| 命令 | 说明 |
| --- | --- |
| `workflow:list` | 列出运行，最新的在前。用 `--status failed`、`--name orders.checkout` 和 `--attribute tenant=acme` 筛选。 |
| `workflow:show ID` | 显示运行的输入、状态、属性以及输出或错误，以及每个步骤的尝试次数、时间和错误。 |
| `workflow:retry ID` | 从失败的步骤继续一个失败的运行。该步骤之前的步骤保留结果，失败的步骤重新获得尝试次数。 |
| `workflow:cancel ID` | 取消未完成的运行。传入 `--reason` 说明原因。 |
| `workflow:recover` | 为休眠、超时、重试或恢复已到期但没有排队唤醒的运行重新排队。 |
| `workflow:prune` | 删除完成超过 24 小时的运行，以及它们的步骤和恢复值。用 `--hours 72` 修改时间。 |

给 `workflow:list` 或 `workflow:show` 传入 `--json` 可以输出一行 JSON，供脚本和仪表盘使用。

不带 ID 时，`workflow:cancel` 会取消由 `--status`、`--name` 和 `--attribute` 选中的未完成运行，最多到 `--limit`（默认 50）。除非你传入 `--force`，否则它会在取消前询问：

```shell
laravel workflow:cancel --attribute tenant=acme --reason "the tenant closed their account"
```

唤醒是延迟的队列任务，因此如果工作进程在保存运行和排队唤醒之间崩溃，或者队列被某人清空，运行就可能被搁置。[调度](/go/docs/scheduling) `workflow:recover` 和 `workflow:prune` 到 `commands/schedule.go` 中，以恢复被搁置的运行并保持工作流表精简：

```go
func Schedule(ctx context.Context, s *schedule.Schedule) {
	s.Command("workflow:recover").EveryFiveMinutes()
	s.Command("workflow:prune").Daily()
}
```

<a name="events"></a>
## 事件

Laravel 会在运行结束时分发[事件](/go/docs/events)：工作流返回时分发 `workflow.RunCompleted`，运行最终失败且其 `Failed` 方法运行后分发 `workflow.RunFailed`，运行被取消时分发带 `Reason` 的 `workflow.RunCancelled`。Laravel 还会把失败运行的错误报告给你的[错误报告](/go/docs/errors)。监听器会收到运行启动时的[上下文值](/go/docs/context#adding-to-the-context)，例如当前租户，因此它们的日志条目会包含这些值：

```go
// listeners/log_failed_workflow.go
package listeners

import (
	"context"
	"log/slog"

	"go.laravel.com/workflow"
)

func LogFailedWorkflow(ctx context.Context, e workflow.RunFailed) error {
	slog.ErrorContext(ctx, "A workflow run failed.", "run", e.RunID, "error", e.Err)

	return nil
}
```

运行的每次推进都会得到一个以工作流命名的[链路追踪](/go/docs/tracing) span，例如 `workflow orders.checkout`，而步骤的每次尝试都会得到一个子 span，例如 `step charge card`。这些 span 会记录运行的 ID、步骤名称和尝试序号。当某次推进或尝试失败时，对应的 span 会被标记为失败。当请求启动或恢复运行时，它排队的推进延续该请求的 trace，因此请求和它引发的工作会出现在同一条 trace 中。

<a name="writing-a-store"></a>
## 编写存储

要把运行保存在其他后端，例如 DynamoDB，请实现 `workflow.Store`。Laravel 负责重放运行、重试步骤、编码值和分发任务，因此你的存储只需持久化运行，并协调四个原子操作：用全新的 `workflow.Lease` 令牌认领运行的租约，把每个令牌分配给一个未完成的运行，为令牌拥有者保留的值编号，以及把等待与恢复匹配起来。推进期间的每次写入（`Record`、`Wait`、`StopWaiting`、`SetAttributes`、`Renew` 和 `Release`）都会收到该 `workflow.Lease`，如果租约已不再有效，必须在不改变状态的情况下返回 `workflow.ErrLeaseLost`。当没有未完成的运行拥有某个令牌时，`Resume` 不保存任何内容。`workflow.Store` 的文档描述了每个方法的完整约定：

```go
package dynamo

import (
	"context"
	"time"

	"go.laravel.com/workflow"
)

type Store struct {
	table string
	// DynamoDB 客户端...
}

func NewStore(table string) *Store {
	return &Store{table: table}
}

func (s *Store) Create(
	ctx context.Context,
	run workflow.NewRun,
) (workflow.RunID, error) {
	// 保存运行并认领它的令牌，除非不唯一或已被占用...
	return "", nil
}

func (s *Store) Claim(
	ctx context.Context,
	id workflow.RunID,
	lease time.Duration,
) (workflow.Claim, error) {
	// 用全新的 workflow.Lease 获取租约并返回运行...
	return workflow.Claim{State: workflow.Ended}, nil
}

func (s *Store) Record(
	ctx context.Context,
	id workflow.RunID,
	lease workflow.Lease,
	entry workflow.Entry,
) error {
	// 在租约有效时保存步骤、休眠或等待条目...
	return nil
}

func (s *Store) Wait(
	ctx context.Context,
	id workflow.RunID,
	lease workflow.Lease,
	token string,
	number int,
) (string, bool, error) {
	// 在租约有效时认领令牌、记录等待，或返回一个值...
	return "", false, nil
}

func (s *Store) StopWaiting(
	ctx context.Context,
	id workflow.RunID,
	lease workflow.Lease,
	token string,
) error {
	// 在租约有效时，超时后清除运行对该令牌的等待...
	return nil
}

func (s *Store) Resume(
	ctx context.Context,
	token, value string,
) (workflow.RunID, bool, error) {
	// 把值排入令牌拥有者的队列，若无拥有者则忽略...
	return "", false, nil
}

func (s *Store) Waiting(
	ctx context.Context,
	token string,
) (workflow.RunID, bool, error) {
	// 返回当前正在等待该令牌的运行...
	return "", false, nil
}

func (s *Store) SetAttributes(
	ctx context.Context,
	id workflow.RunID,
	lease workflow.Lease,
	attributes map[string]string,
) error {
	// 在租约有效时替换运行的属性...
	return nil
}

func (s *Store) Renew(
	ctx context.Context,
	id workflow.RunID,
	lease workflow.Lease,
	duration time.Duration,
) error {
	// 在租约有效时延长运行的租约...
	return nil
}

func (s *Store) Release(
	ctx context.Context,
	id workflow.RunID,
	lease workflow.Lease,
	outcome workflow.Outcome,
	now time.Time,
) error {
	// 在租约有效时保存结果、清除租约并释放令牌...
	return nil
}

func (s *Store) Find(
	ctx context.Context,
	id workflow.RunID,
) (workflow.RunRecord, bool, error) {
	// 按 ID 加载运行...
	return workflow.RunRecord{}, false, nil
}

func (s *Store) Entries(
	ctx context.Context,
	id workflow.RunID,
) ([]workflow.Entry, error) {
	// 按顺序加载运行的条目...
	return nil, nil
}

func (s *Store) List(
	ctx context.Context,
	filter workflow.Filter,
) ([]workflow.RunRecord, error) {
	// 返回匹配的运行，最新的在前...
	return nil, nil
}

func (s *Store) Cancel(
	ctx context.Context,
	id workflow.RunID,
	reason string,
	now time.Time,
) (bool, error) {
	// 取消未完成的运行，并释放它的唯一键和令牌...
	return false, nil
}

func (s *Store) Retry(
	ctx context.Context,
	id workflow.RunID,
	now time.Time,
) (bool, error) {
	// 把失败的运行重新标记为待处理，并去掉失败的条目...
	return false, nil
}

func (s *Store) Overdue(
	ctx context.Context,
	now time.Time,
) ([]workflow.RunRecord, error) {
	// 返回存在逾期唤醒、租约或恢复的运行...
	return nil, nil
}

func (s *Store) Prune(
	ctx context.Context,
	before time.Time,
) (int64, error) {
	// 删除截止时间之前完成的运行，以及条目和值...
	return 0, nil
}
```

`workflowtest.StoreContract` 会按该约定检查一个存储。请在一个针对空存储的测试中运行它：

```go
func TestDynamoStore(t *testing.T) {
	workflowtest.StoreContract(t, t.Context(), dynamo.NewStore(testTable(t)))
}
```

然后使用该存储。在选项的 `Register` 函数（或扩展包的 `Register` 方法）中用 `app.WorkflowStore` 按名称注册它，以便 `WORKFLOW_STORE` 可以指定它，如[选择存储](#choosing-a-store)所示。

<a name="testing"></a>
## 测试

在测试中，Laravel 默认使用 `memory` 工作流存储和 `sync` 队列连接，因此你的工作流测试既不需要数据库表，也不需要工作进程。

<a name="faking-starts"></a>
### 伪造启动

当你测试一个处理器，只想知道它启动了一个工作流时，请调用 `workflowtest.New`。这个伪造对象会记录你的应用启动的运行，而不保存或运行它们：

```go
func TestRegisteringStartsOnboarding(t *testing.T) {
	client := tests.New(t)
	started := workflowtest.New(client)

	client.Post("/register", url.Values{"email": {"taylor@laravel.com"}}).
		AssertRedirect("/dashboard")

	started.AssertStarted[workflows.OnboardUser]()
	started.AssertStarted(func(w workflows.OnboardUser) bool { return w.UserID == 1 })
}
```

这个伪造对象还提供 `AssertStartedTimes`、`AssertNotStarted` 和 `AssertNothingStarted`。要只伪造部分工作流而让其他工作流正常启动，请传入 `workflowtest.Only` 或 `workflowtest.Except`。

<a name="running-a-workflow-in-a-test"></a>
### 在测试中运行工作流

`workflowtest.Start` 启动一次运行并推进它，直到它完成或挂起。之后你可以用 `client.Travel` 移动时钟，并像唤醒运行的队列工作进程那样调用运行的 `Advance`：

```go
func TestOnboardingSendsTipsWhenTheUserHasNoProjects(t *testing.T) {
	client := tests.New(t)
	sent := mailtest.New(client)
	user := client.Create(factories.User)

	run := workflowtest.Start(client, workflows.OnboardUser{UserID: user.ID})

	sent.AssertSent[mails.Welcome]()
	run.AssertSleeping()

	client.Travel(3 * 24 * time.Hour)
	run.Advance()

	sent.AssertSent[mails.GettingStartedTips]()
	run.AssertCompleted()
}
```

运行还提供 `AssertCompletedWith`、`AssertFailed`、`AssertFailedWith`、`AssertCancelled`、`AssertRetrying`、`AssertStepRan`、`AssertStepNotRan` 和 `AssertStepTries`。每个方法都返回该运行，因此你可以链式调用它们。

步骤有名称，因此测试可以用 `workflowtest.WithStep` 替换某个步骤的输出，而不必伪造该步骤调用的服务：

```go
run := workflowtest.Start(client, workflows.Checkout{OrderID: 1},
	workflowtest.WithStep("charge card", workflows.Receipt{ChargeID: "ch_1"}),
)
```

被替换的步骤在 0 次尝试后记录为已完成，因此 `run.AssertStepTries("charge card", 0)` 可以确认使用了测试提供的输出。

<a name="testing-waits-and-resumes"></a>
### 测试等待与恢复

当工作流用 `WaitFor` 等待或读取收件箱时，请用 `run.AssertWaitingFor` 检查它的令牌，然后用一个值调用 `run.Resume`。`Resume` 把值赋给令牌并立即推进运行：

```go
func TestApprovedExpensesArePaidOut(t *testing.T) {
	client := tests.New(t)
	token := workflows.DecisionFor(42)

	run := workflowtest.Start(client, workflows.ApproveExpense{ExpenseID: 42})
	run.AssertWaitingFor(token)

	run.Resume(token, workflows.Approved).AssertStepRan("pay out").AssertCompleted()
}
```

对于[收件箱](#inboxes)，请按顺序为每个值调用一次 `run.Resume`：

```go
token := workflows.VotesFor(42)
run := workflowtest.Start(client, workflows.ApproveLargeExpense{ExpenseID: 42})
run.AssertWaitingFor(token)

run.Resume(token, workflows.Vote{ApproverID: 1, Approve: true}).
	AssertWaitingFor(token)
run.Resume(token, workflows.Vote{ApproverID: 2, Approve: true}).
	AssertCompletedWith(workflows.Outcome("approved"))
```

要测试在运行到达等待点之前到达的[提前恢复](#early-resumes)，请在启动测试运行时用 `workflowtest.ClaimToken` 认领令牌：

```go
run := workflowtest.Start(
	client,
	workflows.ChargeOrder{OrderID: 42},
	workflowtest.ClaimToken(workflows.ChargedFor(42)),
)
```

要测试 `WaitWithin` 超时时会发生什么，请把时间推进到超过超时，并在不恢复的情况下推进运行：

```go
run := workflowtest.Start(client, workflows.ApproveExpense{ExpenseID: 42})

client.Travel(4 * 24 * time.Hour)
run.Advance().AssertCompleted()
```
