# 工作流

- [简介](#introduction)
    - [运行如何推进](#how-a-run-advances)
- [安装](#setup)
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
- [`handle` 的规则](#rules-for-handle)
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

应用中的某些流程会持续数天，而不是几秒钟。引导新用户上手可能包括发送欢迎邮件、等待三天，然后在这个用户还没有创建项目时发送入门提示。仅用[队列](/rust/docs/queues)实现这套流程，需要串联延迟任务、在状态列中跟踪进度，并为停滞的用户安排扫描命令。

工作流让你把整条流程表达为一个异步函数。Laravel 会执行每个步骤一次，持久化其结果，并在休眠、外部 webhook、部署和工作进程重启之间恢复执行：

```rust
// src/workflows/onboard_user.rs
use laravel::queue::Queueable;
use laravel::time::ToSpan;
use laravel::workflow::{Run, workflow};

#[derive(Queueable)]
pub struct OnboardUser {
    pub user_id: i64,
}

#[workflow]
impl OnboardUser {
    async fn handle(self, run: &Run) -> laravel::Result<()> {
        run.step("send welcome email", self.send_welcome_email()).await?;

        run.sleep(3.days()).await?;

        if run.step("count projects", self.count_projects()).await? == 0 {
            run.step("send tips", self.send_tips()).await?;
        }

        Ok(())
    }
}
```

<a name="how-a-run-advances"></a>
### 运行如何推进

工作流运行在你已有的队列工作进程和连接上，因此不需要部署额外的基础设施。每次推进都作为一个队列任务执行：工作进程从开头调用 `handle`，立即重放所有已存储结果的步骤，然后执行下一个尚未记录的步骤。

当执行到达休眠、等待或步骤重试退避时，运行会挂起。工作进程完成当前任务，并按相应的延迟安排下一次推进。工作流休眠期间没有工作进程空转，因此一个等待两周的运行在这段时间不消耗任何资源。

<a name="setup"></a>
## 安装

工作流需要一个[队列工作进程](/rust/docs/queues#running-the-worker)，其底层连接要支持延迟任务，例如 `database`、`redis` 或 `sqs`。

<a name="the-workflow-tables"></a>
### 工作流数据表

`database` 工作流存储会把运行持久化到你默认数据库连接上的五张表中。由于新应用默认不包含这些表，请在启动工作流之前添加一个只包含 `workflow::tables!` 宏的[迁移](/rust/docs/migrations)。这个宏会创建全部五张表：

```rust
// database/migrations/2026_01_01_000000_create_workflow_tables.rs
laravel::workflow::tables!();
```

如果你想修改这些表，比如添加索引，可以把宏替换成它展开后的迁移代码，然后再编辑：

```rust
// database/migrations/2026_01_01_000000_create_workflow_tables.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("workflow_runs", |table| {
            table.string("id").length(36).primary();
            table.string("workflow");
            table.long_text("input");
            table.long_text("context");
            table.string("connection");
            table.string("queue");
            table.string("status").length(16);
            table.long_text("output").nullable();
            table.text("error").nullable();
            table.timestamp("wake_at").nullable();
            table.timestamp("leased_until").nullable();
            table.string("lease_token").length(36).nullable();
            table.timestamp("created_at");
            table.timestamp("finished_at").nullable();
            table.string("unique_key").nullable().unique();
            table.boolean("purge_data").default(false);

            table.index(["workflow", "id"]);
            table.index(["status", "wake_at"]);
            table.index("finished_at");
        })
        .await?;

    tx.schema()
        .create("workflow_steps", |table| {
            table.id();
            table.string("run_id").length(36);
            table.string("kind").length(8);
            table.string("name");
            table.string("status").length(16);
            table.integer("tries");
            table.long_text("output").nullable();
            table.text("error").nullable();
            table.timestamp("wake_at").nullable();
            table.timestamp("started_at");
            table.timestamp("finished_at").nullable();

            table.unique(["run_id", "kind", "name"]);
        })
        .await?;

    tx.schema()
        .create("workflow_waits", |table| {
            table.string("token").primary();
            table.string("run_id").length(36);
            table.integer("number").nullable();
            table.timestamp("resumed_at").nullable();

            table.index("run_id");
        })
        .await?;

    tx.schema()
        .create("workflow_resumes", |table| {
            table.string("run_id").length(36);
            table.string("token");
            table.big_integer("number");
            table.long_text("value");
            table.timestamp("created_at");

            table.primary(["run_id", "token", "number"]);
        })
        .await?;

    tx.schema()
        .create("workflow_attributes", |table| {
            table.string("run_id").length(36);
            table.string("name");
            table.string("value");

            table.primary(["run_id", "name"]);
            table.index(["name", "value"]);
        })
        .await
}
```

要把这些表存放在单独的数据库连接上，请设置 `DB_WORKFLOW_CONNECTION`。

<a name="choosing-a-store"></a>
### 选择存储

默认情况下，Laravel 把工作流运行存放在 `database` 存储中，在测试中则切换到 `memory` 存储，因此工作流测试不需要数据库表。设置 `WORKFLOW_STORE` 可以选择其他存储。由于 `memory` 存储在进程退出时会丢失所有状态，绝不要在生产环境中使用它。

你可以在 `src/config/workflow.rs` 中定义额外的存储，例如指向另一个连接的数据库存储，或扩展包提供的自定义存储：

```rust
// src/config/workflow.rs
use laravel::config::workflow::{DatabaseStore, Workflow};
use laravel::config::{self, Env};

#[config::section]
fn workflow(env: &Env) -> Workflow {
    let mut workflow = Workflow::from_env(env);

    workflow.add_store("database", DatabaseStore::new().connection("workflows"));

    workflow
}
```

<a name="defining-workflows"></a>
## 定义工作流

与[任务](/rust/docs/queues#creating-jobs)类似，工作流是一个派生 `Queueable` 的结构体，搭配一个 `#[workflow]` 的 impl。请把每个工作流放在 `src/workflows/` 下各自的文件中。

结构体的字段构成工作流的输入。Laravel 在运行启动时持久化这些字段，并在每次推进时向 `handle` 提供一份重新反序列化得到的副本。模型字段只序列化其主键，并在每次推进时重新加载，因此它们始终反映最新的数据库状态，而不是运行开始时的状态。只应在已记录的步骤内部依据可变的模型列做分支判断；当数据行可能在运行休眠期间发生变化时，优先存储 ID 而不是模型。

`handle` 接收 `self` 和 `&Run`，还可以按任意顺序接收 `Inject<T>` 服务和 `Section<T>` 配置段。它返回 `laravel::Result<T>`，其中 `T` 是 `()` 或任何可序列化的输出类型。

`#[workflow]` 接受两个选项：

| 选项 | 描述 |
| --- | --- |
| `name = "users.onboard"` | 随运行一起持久化的稳定标识符。默认为类型的模块路径 |
| `queue = "workflows"` | 启动时未设置 `on_queue` 时，运行任务使用的默认队列 |

进行中的运行会按名称解析其工作流实现，因此如果重命名或移动一个没有显式 `name` 的结构体，活跃的运行就会失去归属。在把工作流部署到生产环境之前，请为它指定一个稳定的 `name`。

工作流还可以定义一个 `failed` 方法，当运行永久失败时执行一次。它接收 `&laravel::Error`，以及任意 `Inject<T>` 服务和 `Section<T>` 配置段，返回 `()` 或 `laravel::Result<()>`；如果它返回错误，Laravel 会上报该错误。由于 `failed` 会从已存储的输入恢复工作流，如果某个模型字段对应的数据行已被删除，它就不会执行。要观察每一次失败，请监听 [`RunFailed`](#events)：

```rust
use laravel::container::Inject;
use laravel::workflow::{Run, workflow};

#[workflow(name = "orders.checkout")]
impl Checkout {
    async fn handle(self, run: &Run, payments: Inject<Payments>) -> laravel::Result<()> {
        run.step("charge card", payments.charge(self.order_id)).await?;

        Ok(())
    }

    async fn failed(self, error: &laravel::Error, slack: Inject<Slack>) {
        slack.alert(format!("checkout {} failed: {error}", self.order_id)).await;
    }
}
```

<a name="starting-runs"></a>
## 启动运行

`#[workflow]` 会生成一个 `start` 方法，类似任务的 `dispatch`。对它 `.await` 会持久化运行、把首次推进排入队列，并返回 `RunId`：

```rust
use laravel::prelude::*;

use crate::workflows::OnboardUser;

pub async fn store(user: User) -> laravel::Result<Redirect> {
    OnboardUser { user_id: user.id }.start().await?;

    Ok(Redirect::to("/dashboard"))
}
```

你可以把运行的任务路由到指定的队列连接或队列，也可以延迟它的启动时间。启动时选定的连接和队列会在运行的整个生命周期内生效：

```rust
use laravel::time::ToSpan;

let run_id = OnboardUser { user_id: user.id }
    .start()
    .on_connection("redis")
    .on_queue("workflows")
    .delay(1.hours())
    .await?;
```

在 `db::transaction` 内部启动工作流时，启动会等到事务提交后才进行，并在回滚时被丢弃，就像[分发任务](/rust/docs/queues#database-transactions)一样。Laravel 会捕获当前的[上下文值](/rust/docs/context)，例如当前活跃的租户，并在每次推进时恢复它们。

<a name="starting-a-run-once"></a>
### 只启动一次运行

重复的表单提交或反复触发的 webhook 可能会把同一个工作流触发两次。为了防止重复运行，请向 `unique` 传入一个唯一键。如果某个活跃运行已持有该键，`start` 会返回现有运行，而不是创建新的运行：

```rust
use laravel::prelude::*;
use laravel::workflow::Started;

pub async fn submit(Params(expense_id): Params<i64>) -> laravel::Result<Redirect> {
    let started = ApproveExpense { expense_id }
        .start()
        .unique(format!("expenses.{expense_id}"))
        .await?;

    if let Started::Existing(run_id) = started {
        tracing::info!(%run_id, "the expense is already waiting for approval");
    }

    Ok(Redirect::to("/expenses"))
}
```

唯一启动会返回 `Started::New(run_id)` 或 `Started::Existing(run_id)`。如果你只想要 `RunId` 而不想匹配具体变体，请调用 `started.id()`。运行在完成、失败或被取消后会释放它的键，因此在报销被拒绝后重新提交会启动新的运行。在 `db::transaction` 内部，`start` 返回 `Started::Pending`，并在提交时检查唯一性。

<a name="attributes"></a>
### 属性

属性为运行附加可搜索的元数据，例如它所属的租户或当前阶段。你可以用 `workflow:list --attribute` 按属性过滤，并通过 `workflow:show` 或 `RunInfo::attributes()` 查看它们。在启动运行时设置初始属性：

```rust
let run_id = OnboardUser { user_id: user.id }
    .start()
    .attribute("tenant", "acme")
    .attribute("plan", "pro")
    .await?;
```

你也可以在工作流推进过程中更新属性，让运维人员无需检查各个步骤就能看到运行的当前阶段。对同名属性，后一次赋值会覆盖先前的值：

```rust
run.step("charge card", self.charge_card()).await?;
run.set_attribute("phase", "shipping");
```

每当一次推进以休眠、等待、完成或失败结束时，属性都会被持久化。重放会按相同顺序重新应用它们，而不会产生额外的写入。

请让属性值保持简短且不包含敏感信息，因为它们会在运行的整个生命周期内一直保存。

<a name="deleting-a-runs-data"></a>
### 删除运行的数据

工作流运行会一直保留其输入、步骤输出和最终输出，直到 `workflow:prune` 将它们删除。对于处理银行账户详情等敏感数据的工作流，请链式调用 `purge_when_finished`，在运行完成、失败或被取消时立即清除这些载荷：

```rust
let run_id = VerifyBankAccount { account_id }
    .start()
    .purge_when_finished()
    .await?;
```

运行仍会保留 ID、状态、属性，以及步骤名称和时间戳，因此 `workflow:list` 和 `workflow:show` 仍会显示它，只是用 `<data deleted>` 替代其输入。`RunInfo::purged()` 返回 `true`，`output()` 返回 `None`，所以请把需要的任何工作流输出持久化到某个步骤里。已清除数据且失败的运行无法重试。

<a name="steps"></a>
## 步骤

`run.step(name, work)` 会执行一次 `work`，并把结果以 `name` 持久化。工作可以是任何返回 `laravel::Result<T>`（其中 `T` 可序列化）的 future，例如工作流结构体上的异步方法，或内联的 async 代码块：

```rust
let receipt = run.step("charge card", self.charge_card()).await?;

let total = run
    .step("total the order", async {
        let order = Order::find_or_fail(self.order_id).await?;

        order.total().await
    })
    .await?;
```

传入 future 时不要先 await 它。只有在该步骤尚未被记录时，Laravel 才会 await `work`；在后续推进中，它会立即返回已存储的结果。

步骤名称用于在重放中标识已记录的结果，会出现在 `workflow:show` 中，也让测试可以替换单个步骤。每个步骤名称在单次运行中必须唯一，因此在循环中调用步骤时，请带上可区分的索引或键：

```rust
for day in [1, 3, 7] {
    run.sleep(day.days()).await?;
    run.step(format!("send reminder {day}"), self.send_reminder(day)).await?;
}
```

<a name="retries-and-timeouts"></a>
### 重试与超时

默认情况下，失败的步骤最多重试三次，退避时间分别为 10 秒和 1 分钟。panic 也计入失败尝试。你可以自定义步骤的重试次数、退避计划和超时：

```rust
let receipt = run
    .step("charge card", self.charge_card())
    .tries(5)
    .backoff([10.seconds(), 1.minutes(), 10.minutes()])
    .timeout(30.seconds())
    .await?;
```

在每次退避延迟期间，运行会挂起，因此不会有工作进程被占用着空等。当 `backoff` 是列表时，列表中最后的时长会重复用于所有剩余的重试。

有些外部失败会告诉你何时重试，例如 API 返回 `Retry-After` 响应头。返回 `workflow::retry_after(when, error)`，就可以用指定的时长或时间戳覆盖该步骤的退避。这次重试仍会计入步骤的 `tries`：

```rust
use laravel::http::client;
use laravel::prelude::*;
use laravel::workflow;

#[derive(Debug, thiserror::Error)]
#[error("the CRM is busy")]
struct CrmBusy;

async fn sync_contacts(&self) -> laravel::Result<()> {
    let response = client::post("https://crm.example.com/contacts/sync").await?;

    if response.status() == StatusCode::TOO_MANY_REQUESTS {
        let seconds: i64 = response
            .header("retry-after")
            .and_then(|seconds| seconds.parse().ok())
            .unwrap_or(60);

        return Err(workflow::retry_after(seconds.seconds(), CrmBusy));
    }

    Ok(())
}
```

如果工作进程在步骤完成外部工作之后、Laravel 记录其结果之前崩溃，该步骤会再次执行，因此请把步骤设计成幂等的。在步骤内部，`workflow::current_step()` 返回当前活跃的步骤句柄，它的 `key()` 会在重试之间确定性地组合运行 ID 和步骤名称。请把 `step.key()` 作为幂等键传给支付网关或外部 API，以避免重复的副作用：

```rust
use serde_json::json;

async fn charge_card(&self) -> laravel::Result<()> {
    let step = workflow::current_step();

    client::post("https://payments.example.com/charges")
        .header("Idempotency-Key", step.key())
        .json(json!({ "order_id": self.order_id }))
        .await?;

    Ok(())
}
```

你也可以检查 `step.attempt()` 来查看从 1 开始的尝试序号，例如在最后一次重试时调整行为。

<a name="permanent-step-failures"></a>
### 步骤的永久失败

要让步骤立即失败而不重试，例如银行卡被银行拒绝时，请用 `workflow::fatal` 包装错误：

```rust
use laravel::workflow;

async fn charge_card(&self) -> laravel::Result<Receipt> {
    self.gateway.charge(self.order_id).await.map_err(workflow::fatal)
}
```

当步骤耗尽重试次数或返回 `fatal` 时，`run.step(..).await` 会解析为一个 `workflow::StepFailed` 错误，其中包含步骤名称和最终错误。用 `?` 把它向上传播会使运行失败。在之后的每次重放中，该步骤都会返回这个已记录的错误，因此错误处理和分支在各次重放之间表现一致。

你可以用纯 Rust 表达补偿事务。例如，一个旅行预订工作流可以在酒店预订失败时取消航班：

```rust
let flight = run.step("book flight", self.book_flight()).await?;

if let Err(error) = run.step("book hotel", self.book_hotel()).await {
    run.step("cancel flight", self.cancel_flight(&flight)).await?;

    return Err(error);
}
```

`"cancel flight"` 是一个普通的工作流步骤，因此 Laravel 会像对待 `"book flight"` 和 `"book hotel"` 一样重试并记录它。

<a name="parallel-steps"></a>
### 并行步骤

使用 `task::try_join!` 可以在当前工作进程上并发运行多个步骤。如果某个步骤永久失败，`task::try_join!` 会取消其余步骤并返回该错误：

```rust
use laravel::task;

let (projects, teammates) = task::try_join!(
    run.step("count projects", self.count_projects()),
    run.step("count teammates", self.count_teammates()),
)?;
```

要把工作分散到多个队列工作进程并等待全部完成，请在启动工作流时[认领](#early-resumes)完成令牌，以免快速完成的批任务在 `wait_for` 执行之前就结束；然后分发一个[任务批](/rust/docs/queues#job-batches)，让它的 `finally` 回调调用 [`workflow::resume`](#waiting-and-resuming) 并告知批是否成功；最后用 `run.wait_for` 暂停工作流：

```rust
use laravel::queue::{self, Batch, callback};
use laravel::workflow::{self, Run};

#[callback]
async fn batch_finished(token: String, batch: &Batch) -> laravel::Result<()> {
    workflow::resume(token, batch.failed_jobs() == 0).await?;

    Ok(())
}

// 在启动前认领令牌，这样提前到达的恢复会被缓冲：
// ImportContacts { import_id, chunks }
//     .start()
//     .claim(format!("imports.{import_id}.done"))
//     .await?;

async fn handle(self, run: &Run) -> laravel::Result<()> {
    let token = format!("imports.{}.done", self.import_id);

    run.step("dispatch batch", async {
        let jobs = self.chunks.iter().cloned().map(|rows| ImportCsv { rows });

        queue::batch(jobs).finally(batch_finished(token.clone())).await?;

        Ok(())
    })
    .await?;

    let succeeded = run.wait_for::<bool>(&token).await?;

    if !succeeded {
        return Err(laravel::Error::msg("one or more import jobs failed"));
    }

    run.step("mark import complete", self.mark_complete()).await?;

    Ok(())
}
```

<a name="rules-for-handle"></a>
## `handle` 的规则

由于 `handle` 在每次推进时都会从头重放，它必须遵循确定性的控制流。Laravel 会尽可能强制执行这些规则，一旦违反，就会让运行失败并给出描述性的错误：

- **把所有 I/O 都放在步骤内。** 步骤之外的数据库查询或 HTTP 调用在重放时可能返回不同的结果。如果 `handle` await 的对象不是 `&Run` 上的操作，运行就会失败，并报告它最后经过的步骤。
- **只依据工作流输入，以及已记录的步骤、休眠或等待结果来分支。** 请在步骤内部读取当前时间和随机值。`run.id()` 和 `run.started_at()` 在重放之间是确定性的，可以在任何地方安全调用。
- **在同一次运行中保持步骤名称和等待令牌唯一。** 重用步骤名称或等待令牌会让运行失败；通过两个独立的 `Inbox` 句柄读取同一个收件箱令牌同样会让运行失败。
- **避免围绕步骤使用 `task::select!` 和派生任务。** 被取消的分支会在步骤中途停止，并在下次推进时重新开始。要让等待在某个时长后过期，请在 `wait_for` 上链式调用 `.timeout(..)`，而不是在 `task::select!` 中把它与 `run.sleep` 组合使用。

<a name="changing-a-workflow-with-runs-in-flight"></a>
### 在有运行进行中时修改工作流

由于工作流可能休眠或等待数天，你经常会在已有运行仍在进行时部署工作流的更改。当休眠的运行唤醒时，Laravel 会运行你新部署的 `handle` 方法，并把每个 `run.step` 调用与该运行已记录的步骤名称进行匹配。因此在大多数情况下，新增或删除步骤是安全的；而重命名步骤或更改已存储的返回类型则需要格外小心：

| 更改 | 对进行中运行的影响 |
| --- | --- |
| 新增步骤 | 执行到该步骤时会运行它 |
| 删除步骤 | 忽略先前记录的结果 |
| 重命名步骤 | 会以新名称再次执行该步骤，因此请避免重命名有副作用的步骤 |
| 更改步骤的输出类型 | 除非已存储的 JSON 仍能反序列化，否则会失败并指出该步骤；可使用 `#[serde(default)]` 和 `#[serde(alias)]` |
| 重写流程 | 引入新的工作流结构体，并保留旧结构体直到现有运行结束 |

<a name="sleeping"></a>
## 休眠

调用 `run.sleep` 可以让运行挂起一段时间，调用 `run.sleep_until` 则可以等到指定的 `Timestamp` 或 `ZonedDateTime`。连续的休眠会自动编号，在 `workflow:show` 中显示为 `sleep 1`、`sleep 2` 等，不过你也可以用 `named` 给任意休眠命名：

```rust
use laravel::time::ToSpan;

run.sleep(3.days()).await?;

run.sleep(1.hours()).named("trial grace period").await?;

run.sleep_until(self.trial_ends_at).await?;
```

由于休眠是通过延迟队列任务实现的，因此需要支持延迟的队列连接。SQS FIFO 队列不支持延迟，而 `sync` 连接会立即执行任务，在第一个休眠处暂停，直到测试或 `workflow:recover` 推进该运行。

<a name="waiting-and-resuming"></a>
## 等待与恢复

`run.wait_for::<T>(token)` 会挂起运行，直到应用的另一个部分通过 `workflow::resume(token, value)` 送来一个值。例如，下面这个工作流会暂停，直到经理批准或拒绝一笔报销：

```rust
use laravel::workflow::{Run, workflow};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
pub enum Decision {
    Approved,
    Rejected { reason: String },
}

#[workflow]
impl ApproveExpense {
    async fn handle(self, run: &Run) -> laravel::Result<()> {
        run.step("ask the manager", self.ask_manager()).await?;

        let decision = run
            .wait_for::<Decision>(format!("expenses.{}.decision", self.expense_id))
            .await?;

        match decision {
            Decision::Approved => run.step("pay out", self.pay_out()).await,
            Decision::Rejected { reason } => {
                run.step("notify the employee", self.reject(&reason)).await
            }
        }
    }
}
```

当运行到达 `wait_for` 时，它会取得 `expenses.42.decision` 的所有权，直到运行完成、失败或被取消。在这个例子中，审批邮件链接到一个路由，其处理器会恢复正在等待的运行：

```rust
use laravel::prelude::*;
use laravel::workflow::{self, Resumed};

pub async fn approve(Params(expense_id): Params<i64>) -> laravel::Result<Redirect> {
    let resumed =
        workflow::resume(format!("expenses.{expense_id}.decision"), Decision::Approved).await?;

    if resumed == Resumed::NotFound {
        return Ok(
            Redirect::to("/expenses")
                .with("status", "This expense was already decided."),
        );
    }

    Ok(Redirect::to("/expenses"))
}
```

当某个活跃运行拥有该令牌并接收了值时，`workflow::resume` 返回 `Resumed::Delivered`；当没有活跃运行拥有该令牌时，返回 `Resumed::NotFound`（不存储任何值，因此对已经处理过的报销重复点击，不会意外恢复将来某个新运行）。在 `db::transaction` 内部，`workflow::resume` 会把投递推迟到提交之后，并返回 `Resumed::Pending`。

等待令牌是一个标识符，而不是密钥。任何能访问该路由的人都可以恢复运行，因此请用授权[策略](/rust/docs/authorization)保护它（例如检查已登录用户是否管理这笔报销），或使用[签名 URL](/rust/docs/urls#signed-urls)。

由于像 `expenses.42.decision` 这样按记录生成的令牌总会路由到该报销当前活跃的那个运行，旧标签页中一直打开的审批页面仍可能决定一个更新的运行。如果某个页面只应恢复渲染它的那个特定运行，请把 `run.id()` 加入令牌，并在表单或链接中传递该令牌（或者使用[恢复 URL](#resume-urls)，它会替你嵌入令牌）：

```rust
let token = format!("expenses.{}.decision.{}", self.expense_id, run.id());

let decision = run.wait_for::<Decision>(token).await?;
```

同一时间只能有一个活跃运行拥有给定令牌；如果第二个运行对已被另一个活跃运行拥有的令牌调用 `wait_for`，第二个运行会失败，并在错误中指出所有者。请在令牌中包含记录的 ID，并在某条记录同一时间只应有一个活跃运行时使用[唯一启动](#starting-a-run-once)。

链式调用 `.timeout(span)` 会把等待的返回类型改为 `Option<T>`；如果在恢复到达之前时长已耗尽，就返回 `None`：

```rust
let decision = run
    .wait_for::<Decision>(format!("expenses.{}.decision", self.expense_id))
    .timeout(3.days())
    .await?;
```

要在恢复之前检查正在等待的运行（例如查看它的属性），请调用 `workflow::waiting_for(token)`。对于当前挂起在该令牌上的运行，它返回 `Some(RunInfo)`；如果没有运行在等待（包括已[认领](#early-resumes)该令牌但尚未到达 `wait_for` 的运行），则返回 `None`：

```rust
let waiting = workflow::waiting_for(format!("expenses.{expense_id}.decision")).await?;

if let Some(run) = waiting {
    // 恢复之前检查 run.attributes()...
}
```

<a name="early-resumes"></a>
### 提前恢复

有时恢复会在工作流到达 `wait_for` 之前就到达。例如，某个步骤可能请求支付网关扣款，而网关的 webhook 可能在步骤完成、工作流推进到 `run.wait_for` 之前就访问了你的应用。由于此时还没有运行拥有该令牌，`workflow::resume` 会返回 `Resumed::NotFound`。

要为运行缓冲提前到达的恢复，请在启动运行时认领令牌。运行会立即拥有该令牌，在它到达 `wait_for` 之前发送的任何值都会排队，并按顺序投递：

```rust
let run_id = ChargeOrder { order_id }
    .start()
    .claim(format!("orders.{order_id}.charged"))
    .await?;
```

如果另一个活跃运行已经拥有该令牌，启动这次运行就会失败。你可以为运行将要等待的每个令牌链式调用 `claim`。

如果你在启动时不知道令牌，可以在 `workflow::resume` 返回 `Resumed::NotFound` 时，让你的 webhook 处理器返回非 2xx 状态码，这样提供方会在运行进入等待后重试。[Webhook URL](#webhook-urls) 会自动这样做，响应 `404 Not Found`。在自定义路由处理器中，请对结果进行匹配：

```rust
use laravel::prelude::*;
use laravel::workflow::{self, Resumed};

pub async fn charged(
    Params(order_id): Params<i64>,
    Json(charge): Json<Charge>,
) -> StatusCode {
    match workflow::resume(format!("orders.{order_id}.charged"), charge).await {
        Ok(Resumed::NotFound) => StatusCode::NOT_FOUND,
        Ok(_) => StatusCode::ACCEPTED,
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR,
    }
}
```

<a name="typed-tokens"></a>
### 带类型的令牌

使用字符串令牌时，工作流与恢复它的处理器是解耦的，因此无法阻止处理器发送错误的类型，导致运行时反序列化失败。请定义一个返回 `workflow::Token<T>` 的辅助函数，让双方在编译期共享相同的令牌字符串和载荷类型：

```rust
use laravel::workflow::Token;

pub fn decision(expense_id: i64) -> Token<Decision> {
    Token::new(format!("expenses.{expense_id}.decision"))
}
```

之后工作流等待时无需指定 turbofish，处理器也会针对 `Decision` 进行类型检查：

```rust
// 在工作流中...
let decided = run.wait_for(decision(self.expense_id)).await?;

// 在路由的处理器中...
workflow::resume(decision(expense_id), Decision::Approved).await?;
```

在可接受令牌的任何地方，仍然支持普通字符串。`Token<T>` 会序列化为其底层字符串，因此你可以把它存储在模型或工作流结构体上。

<a name="resume-urls"></a>
### 恢复 URL

当某个路由仅用于恢复工作流时，比如上面的 `approve` 处理器，Laravel 可以按两种风格为你生成签名 URL。

`workflow::resume_url(token, value)` 返回一个 `ResumeUrl`，它表示一个嵌入了固定载荷的签名链接，例如邮件中的「批准」按钮。`ResumeUrl` 实现了 `Display` 和 `Serialize`，因此你可以调用 `.to_string()`，或把它直接传入 mailable、模板或 JSON 载荷：

```rust
use laravel::mail;
use laravel::time::ToSpan;
use laravel::workflow;

let token = format!("expenses.{}.decision", self.expense_id);

run.step("email the manager", async {
    let approval_url = workflow::resume_url(&token, Decision::Approved)?
        .expires(3.days())
        .to_string();

    mail::to(&self.manager_email)
        .send(ApproveExpenseMail { approval_url })
        .await
})
.await?;

let decision = run.wait_for::<Decision>(&token).await?;
```

<a name="webhook-urls"></a>
#### Webhook URL

`workflow::webhook_url(token)` 会生成一个签名回调 URL，外部服务可以向它 POST JSON，从而恢复你的工作流。例如，在下面这个步骤中，我们把上传的收据 URL 和一个签名回调 URL 一起发送给外部收据扫描服务，然后暂停工作流，直到扫描器把以美分为单位的扫描总额 POST 回来：

```rust
use laravel::http::client;
use serde::Deserialize;
use serde_json::json;

#[derive(Deserialize)]
pub struct Scan {
    pub total_cents: i64,
}

let token = format!("expenses.{}.scan", self.expense_id);

run.step("request receipt scan", async {
    let callback_url = workflow::webhook_url(&token)?.to_string();

    client::post("https://scanner.example.com/scans")
        .json(json!({ "receipt_url": self.receipt_url, "callback_url": callback_url }))
        .ensure_successful()
        .await?;

    Ok(())
})
.await?;

let scan = run.wait_for::<Scan>(&token).await?;
```

请求体不是有效 JSON 的 webhook 请求会收到 `400` 响应，而运行会继续等待。默认情况下，工作流会在下次推进时把请求体解码为 `T`，如果结构不匹配就让运行失败。

<a name="customizing-the-resume-response"></a>
#### 自定义响应

默认情况下，Laravel 会自动提供这些 URL 的服务，并响应 `202 Accepted`（当没有活跃运行拥有该令牌时响应 `404 Not Found`）。如果要改为返回自定义视图、JSON 载荷或重定向，请链式调用 `respond`，传入你的某个路由处理器及其参数，并让该处理器的最后一个参数接收 `workflow::Resume<T>`：

```rust
use laravel::prelude::*;
use laravel::view::View;
use laravel::workflow::{self, Resume, Resumed};

pub async fn decided(
    Params(expense_id): Params<i64>,
    resume: Resume<Decision>,
) -> View {
    let approved = matches!(resume.value, Decision::Approved);
    let already_decided = resume.outcome == Resumed::NotFound;

    view(
        "expenses.decided",
        data! {
            expense_id => expense_id,
            approved => approved,
            already_decided => already_decided,
        },
    )
}
```

```rust
let approval_url = workflow::resume_url("expenses.42.decision", Decision::Approved)?
    .expires(3.days())
    .respond(expenses::decided, 42)?;
```

提取 `Resume<T>` 会验证签名、在你的处理器运行之前恢复工作流，并提供解码后的载荷。无效或过期的签名会返回 `403`，不会调用处理器。如果没有未完成的运行拥有该令牌，例如用户在运行已完成后再次点击链接，`resume.outcome` 就是 `Resumed::NotFound`。没有提取 `Resume<T>` 的路由与 `respond` 一起使用时无法通过编译。路由中间件会先运行，因此附加 `Authenticate` 可以确保只有已登录用户才能恢复运行。

由于签名只能证明 URL 由 Laravel 生成，而不能证明是谁打开它，任何拿到链接的人都可以触发它，包括自动化的邮件链接扫描器。对于敏感的审批，请用 `Authenticate` 保护该路由，或链接到一个确认页面，在表单提交时调用 `workflow::resume`。

<a name="inboxes"></a>
### 收件箱

`run.wait_for` 等待单个值，而 `run.inbox_for::<T>(token)` 让工作流可以随时间接收多条消息。每次调用 `next()` 都会挂起运行，直到该令牌上又有一条消息到达，消息按到达顺序投递。

例如，假设一笔大额报销需要两位不同经理的签批。下面的工作流会通知审批人，并循环处理传入的 `Vote` 消息：只要有人投反对票就立即拒绝该报销；一旦两位不同经理投赞成票就批准；如果两次投票之间超过五天，则过期：

```rust
use std::collections::HashSet;

use laravel::queue::Queueable;
use laravel::time::ToSpan;
use laravel::workflow::{Run, workflow};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
pub struct Vote {
    pub approver_id: i64,
    pub approve: bool,
}

#[derive(Serialize, Deserialize)]
pub enum Outcome {
    Approved,
    Rejected,
    Expired,
}

#[derive(Queueable)]
pub struct ApproveLargeExpense {
    pub expense_id: i64,
}

#[workflow]
impl ApproveLargeExpense {
    async fn handle(self, run: &Run) -> laravel::Result<Outcome> {
        let mut votes = run.inbox_for::<Vote>(format!("expenses.{}.votes", self.expense_id));

        run.step("ask the approvers", self.ask_approvers()).await?;

        let mut approvers = HashSet::new();

        while let Some(vote) = votes.next().timeout(5.days()).await? {
            if !vote.approve {
                return Ok(Outcome::Rejected);
            }

            approvers.insert(vote.approver_id);

            if approvers.len() == 2 {
                return Ok(Outcome::Approved);
            }
        }

        Ok(Outcome::Expired)
    }
}
```

每位审批人的投票都在路由处理器中通过 `workflow::resume(format!("expenses.{expense_id}.votes"), vote)` 投递。当你的代码返回或 `break`，或者 `.timeout(span)` 到期且 `next()` 返回 `None` 时，循环结束。

某次读取超时后，Laravel 会记录这次超时，让执行照常继续到循环之后的步骤；即使之后有迟到的消息到达，重放也会在同一位置退出循环。由于超时是按每次读取计算的，超时后再次调用 `next()` 会继续监听，并接收之后到达的任何消息，而不会跳过它们。

你也可以为收件箱令牌构建[恢复 URL 和 webhook URL](#resume-urls)。由于每个请求都会追加一条消息，点击两次链接就会投出两票，因此请像上面的 `HashSet` 那样按审批人 ID 去重，而不是统计原始消息数。

第一次调用 `next()` 会像 `wait_for` 一样为该运行认领令牌，之后收件箱会投递发送到该令牌的每条消息，包括运行正忙于某个步骤时到达的消息。要保留第一次读取之前发送的消息，请[在启动时认领令牌](#early-resumes)。由于消息会在每次推进时重放，单次运行从一个收件箱最多只能读取 1,000 次，超过就会失败。

<a name="inspecting-and-cancelling-runs"></a>
## 检查与取消运行

`workflow::find` 按 ID 加载运行，返回其状态、步骤，以及输出或错误。`RunInfo` 实现了 `Serialize`，因此处理器可以直接把它作为 JSON 返回，用于进度页面：

```rust
use laravel::prelude::*;
use laravel::workflow::{self, RunId, RunInfo};

pub async fn show(Params(run_id): Params<RunId>) -> laravel::Result<Json<RunInfo>> {
    let run = workflow::find(run_id).await?.or_abort(404)?;

    Ok(Json(run))
}
```

`RunInfo` 提供 `status()`、带有尝试次数和耗时的 `steps()`、`output::<T>()`、`error()`、`attributes()` 和 `waiting_for()`。对于等待记录，`timed_out()` 可以区分超时的等待和已被恢复的等待。

调用 `workflow::cancel(run_id)` 可以停止活跃运行并分发 `RunCancelled`，行为与 `workflow:cancel` 命令一致。当前正在执行的步骤会执行完毕，之后不会再启动新的步骤。你还可以附加一个原因，它会出现在 `workflow:show`、`RunInfo::error()` 和 `RunCancelled` 事件中：

```rust
workflow::cancel(run_id).reason("the customer closed their account").await?;
```

`RunId` 是一个 UUID，可以直接绑定并解码为 `uuid` 数据库列，因此你可以把它存储在模型上，以便日后跟踪或检查运行。请在你的迁移中添加 `table.uuid("onboarding_run_id").nullable()` 列，然后在模型中添加 `RunId` 字段：

```rust
use laravel::model::{model, update};
use laravel::workflow::{self, RunId};

#[model]
pub struct User {
    pub id: i64,
    pub onboarding_run_id: Option<RunId>,
}

// 启动工作流时...
let run_id = OnboardUser { user_id: user.id }.start().await?;

update!(user { onboarding_run_id: Some(run_id) }).await?;

// 之后检查或取消该运行时...
if let Some(run_id) = user.onboarding_run_id {
    let run = workflow::find(run_id).await?;
}
```

<a name="commands"></a>
### 命令

| 命令 | 描述 |
| --- | --- |
| `workflow:list` | 列出运行，最新的在前。可以用 `--status=failed`、`--name=users.onboard` 和 `--attribute tenant=acme` 过滤 |
| `workflow:show {id}` | 显示运行的输入、状态、属性、输出或错误，以及每个步骤的尝试次数、耗时和错误 |
| `workflow:retry {id}` | 从失败的步骤开始恢复失败的运行，同时保留先前已记录的步骤，并重置该步骤的重试次数 |
| `workflow:cancel {id}` | 取消活跃运行。传入 `--reason="..."` 记录原因 |
| `workflow:recover` | 重新排队那些休眠、超时、重试或恢复已到期、但没有待处理唤醒任务的运行 |
| `workflow:prune` | 删除完成超过 24 小时的运行及其步骤和恢复值。用 `--hours=72` 自定义保留时长 |

向 `workflow:list` 或 `workflow:show {id}` 传入 `--json`，可以获得适合脚本和仪表盘使用的单行 JSON 输出。

不带 ID 调用时，`workflow:cancel` 会以匹配 `--status`、`--name` 和 `--attribute` 的未完成运行为目标，数量上限由 `--limit` 控制，默认 50。除非传入 `--force`，否则它会提示确认：

```shell
laravel workflow:cancel --attribute tenant=acme --reason="the tenant closed their account"
```

由于唤醒是通过延迟队列任务调度的，如果工作进程在持久化运行和把唤醒任务入队之间崩溃，或者队列被清空，运行就可能被搁置。请在 `src/console/mod.rs` 中[调度](/rust/docs/scheduling) `workflow:recover` 和 `workflow:prune`，以恢复被搁置的运行并保持工作流表整洁：

```rust
use laravel::schedule::{self, Schedule};

#[schedule::tasks]
fn schedule(schedule: &mut Schedule) {
    schedule.command("workflow:recover").every_five_minutes();
    schedule.command("workflow:prune").daily();
}
```

<a name="events"></a>
## 事件

Laravel 会从 `laravel::workflow::events` 分发[事件](/rust/docs/events)：工作流完成时发出 `RunCompleted`；永久失败并执行其 `failed` 钩子之后发出 `RunFailed`；运行被取消时发出 `RunCancelled`，并带上其 `reason`。失败的运行还会上报给你的错误处理器。运行启动时捕获的任何[上下文值](/rust/docs/context)（例如当前活跃的租户）都会在你的[监听器](/rust/docs/events#defining-listeners)执行之前恢复，因此日志条目会自动包含它们：

```rust
use laravel::event::{Event, listener};
use laravel::workflow::events::RunFailed;

#[listener]
pub async fn log_failed_workflow(event: Event<RunFailed>) {
    tracing::error!(run = %event.run_id, error = %event.error, "A workflow run failed");
}
```

每次运行推进时，Laravel 都会创建一个以工作流命名的[链路追踪](/rust/docs/tracing) span，例如 `workflow users.onboard`。每次步骤尝试都会创建一个子 span，例如 `step charge card`，并记录运行 ID、步骤名称和尝试次数。两个 span 在出错时都会标记为失败；启动或恢复运行会延续调用方的 trace，因此触发它的 HTTP 请求和工作流的执行会出现在同一条 trace 中。

<a name="writing-a-store"></a>
## 编写存储

要把工作流运行持久化到其他后端，例如 DynamoDB，请实现 `laravel::workflow::store::Store`。Laravel 负责重放编排、步骤重试、序列化和任务分发，因此自定义存储只需处理持久化和原子性协调。有四种操作必须是原子的：用新的 `Lease` 令牌认领运行租约、把令牌所有权分配给单个活跃运行、为追加到令牌所有者队列的值编号，以及把等待与待处理的恢复进行匹配。推进期间的每次写入（`record`、`wait`、`stop_waiting`、`set_attributes`、`renew` 和 `release`）都会接收该 `Lease`；如果租约已不再活跃，就必须拒绝这次写入且不改变任何状态。当没有活跃运行拥有某个令牌时，`resume` 必须丢弃该值，而不是存储它：

```rust
use std::collections::BTreeMap;
use std::time::Duration;

use laravel::time::Timestamp;
use laravel::workflow::RunId;
use laravel::workflow::store::{
    Claim, Created, Delivery, Entry, Filter, Lease, NewRun, Outcome, RunRecord, Store, Waited,
};

#[derive(Debug)]
pub struct DynamoSettings {
    pub table: String,
}

pub struct DynamoStore {
    table: String,
    // DynamoDB 客户端...
}

impl DynamoStore {
    pub async fn connect(table: &str) -> laravel::Result<Self> {
        Ok(Self { table: table.to_owned() })
    }
}

impl Store for DynamoStore {
    async fn create(&self, run: NewRun) -> laravel::Result<Created> {
        // 保存运行并认领 `run.tokens`，除非唯一键或令牌冲突...
        Ok(Created::Saved)
    }

    async fn claim(&self, id: RunId, lease: Duration) -> laravel::Result<Claim> {
        // 用新的 `Lease` 令牌获取租约并返回该运行...
        Ok(Claim::Ended)
    }

    async fn record(
        &self,
        id: RunId,
        lease: &Lease,
        entry: Entry,
    ) -> laravel::Result<bool> {
        // 在 `lease` 活跃期间 upsert 步骤、休眠或等待条目...
        Ok(true)
    }

    async fn wait(
        &self,
        id: RunId,
        lease: &Lease,
        token: &str,
        number: u32,
    ) -> laravel::Result<Waited> {
        // 在 `lease` 活跃期间认领 `token`、登记等待，或返回一个值...
        Ok(Waited::Waiting)
    }

    async fn stop_waiting(
        &self,
        id: RunId,
        lease: &Lease,
        token: &str,
    ) -> laravel::Result<bool> {
        // 在 `lease` 活跃期间，超时后清除运行对 `token` 的等待...
        Ok(true)
    }

    async fn resume(&self, token: &str, value: String) -> laravel::Result<Delivery> {
        // 把 `value` 追加到令牌所有者的队列，若无人拥有则丢弃...
        Ok(Delivery::NotFound)
    }

    async fn waiting(&self, token: &str) -> laravel::Result<Option<RunId>> {
        // 返回当前正在等待 `token` 的运行 ID...
        Ok(None)
    }

    async fn set_attributes(
        &self,
        id: RunId,
        lease: &Lease,
        attributes: BTreeMap<String, String>,
    ) -> laravel::Result<bool> {
        // 在 `lease` 活跃期间替换运行已存储的属性...
        Ok(true)
    }

    async fn renew(
        &self,
        id: RunId,
        lease: &Lease,
        duration: Duration,
    ) -> laravel::Result<bool> {
        // 在 `lease` 活跃期间延长运行的租约...
        Ok(true)
    }

    async fn release(
        &self,
        id: RunId,
        lease: &Lease,
        outcome: Outcome,
        now: Timestamp,
    ) -> laravel::Result<bool> {
        // 在 `lease` 活跃期间应用 `outcome`、清除租约并释放令牌...
        Ok(true)
    }

    async fn find(&self, id: RunId) -> laravel::Result<Option<RunRecord>> {
        // 按 ID 加载运行记录...
        Ok(None)
    }

    async fn entries(&self, id: RunId) -> laravel::Result<Vec<Entry>> {
        // 按顺序加载该运行的所有已记录条目...
        Ok(Vec::new())
    }

    async fn list(&self, filter: Filter) -> laravel::Result<Vec<RunRecord>> {
        // 查询匹配 `filter` 的运行，最新的在前...
        Ok(Vec::new())
    }

    async fn cancel(
        &self,
        id: RunId,
        reason: Option<String>,
        now: Timestamp,
    ) -> laravel::Result<bool> {
        // 通过 `RunRecord::cancel` 取消运行并释放其键...
        Ok(false)
    }

    async fn retry(&self, id: RunId, now: Timestamp) -> laravel::Result<bool> {
        // 把失败的运行在 `now` 重置为 pending，并清除失败的条目...
        Ok(false)
    }

    async fn overdue(&self, now: Timestamp) -> laravel::Result<Vec<RunRecord>> {
        // 返回 `wake_at` 已过期、租约已过期或等待已就绪的运行...
        Ok(Vec::new())
    }

    async fn prune(&self, before: Timestamp) -> laravel::Result<u64> {
        // 删除在 `before` 之前完成的运行及其条目和值...
        Ok(0)
    }
}
```

在 `src/app.rs` 或扩展包的服务提供者中按名称注册存储驱动：

```rust
use laravel::container::Registrar;
use laravel::foundation::ServiceProvider;

impl ServiceProvider for DynamoWorkflowServiceProvider {
    fn register(&self, app: &mut Registrar) {
        app.workflow().extend("dynamodb", async |_app, definition| {
            let settings = definition.settings::<DynamoSettings>()?;

            DynamoStore::connect(&settings.table).await
        });
    }
}
```

然后使用该驱动配置一个存储，并通过 `WORKFLOW_STORE=dynamodb` 选择它：

```rust
// src/config/workflow.rs
use laravel::config::workflow::{StoreConfig, Workflow};
use laravel::config::{self, Env};

#[config::section]
fn workflow(env: &Env) -> Workflow {
    let mut workflow = Workflow::from_env(env);

    workflow.add_store(
        "dynamodb",
        StoreConfig::custom("dynamodb").settings(DynamoSettings { table: "workflows".into() }),
    );

    workflow
}
```

<a name="testing"></a>
## 测试

在测试中，Laravel 默认使用 `memory` 工作流存储和 `sync` 队列连接，因此工作流测试既不需要数据库表，也不需要运行中的工作进程。

<a name="faking-starts"></a>
### 伪造启动

测试某个路由处理器、且只需要验证工作流已启动时，请调用 `workflow::fake()` 来记录启动，而不保存或执行它们：

```rust
use laravel::testing::prelude::*;
use laravel::workflow;

#[laravel::test]
async fn registering_starts_onboarding(app: Application) {
    let workflows = workflow::fake();

    app.post("/register")
        .json(json!({ "email": "taylor@laravel.com" }))
        .await
        .assert_redirect();

    workflows.assert_started::<OnboardUser>();
    workflows.assert_started_where::<OnboardUser>(|run| run.user_id == 1);
}
```

这个伪造对象还提供 `assert_started_times::<T>(count)` 和 `assert_nothing_started()`，并会一直保持有效，直到它的句柄被丢弃。

<a name="running-a-workflow-in-a-test"></a>
### 在测试中运行工作流

`app.workflow(..)` 会启动一次运行，并推进它直到完成或挂起。之后你可以用 `app.travel` 移动时钟，并调用 `run.advance()` 模拟工作进程唤醒该运行：

```rust
use laravel::mail;
use laravel::testing::prelude::*;

#[laravel::test]
async fn onboarding_sends_tips_when_user_has_no_projects(
    app: Application,
) -> laravel::Result<()> {
    let mail = mail::fake();
    let user = User::factory().create().await?;

    let run = app.workflow(OnboardUser { user_id: user.id }).await;

    mail.assert_sent::<Welcome>();
    run.assert_sleeping();

    app.travel(3.days());
    run.advance().await;

    mail.assert_sent::<GettingStartedTips>();
    run.assert_completed();

    Ok(())
}
```

返回的运行还支持这些断言：`assert_completed`、`assert_completed_with`、`assert_failed`、`assert_failed_with(message)`、`assert_retrying(name)`、`assert_step_ran(name)`、`assert_step_not_ran(name)` 和 `assert_step_tries(name, count)`。

由于步骤有名称，你可以在测试中直接替换某个步骤的输出，而无需伪造底层服务：

```rust
let run = app
    .workflow(Checkout { order_id: 1 })
    .with_step("charge card", Receipt { id: "re_1".into() })
    .await;
```

替换后的步骤会记录为已完成且尝试次数为零，因此 `run.assert_step_tries("charge card", 0)` 可以验证该替换确实被使用。

<a name="testing-waits-and-resumes"></a>
### 测试等待与恢复

当工作流在 `run.wait_for` 或 `run.inbox_for` 处暂停时，用 `run.assert_waiting_for(token)` 断言等待令牌，然后调用 `run.resume(token, value)` 投递载荷并立即推进运行。这两个方法都接受普通字符串或[带类型的 `Token<T>`](#typed-tokens)：

```rust
use laravel::testing::prelude::*;

use crate::workflows::approve_expense::{ApproveExpense, Decision, decision};

#[laravel::test]
async fn approved_expenses_are_paid_out(app: Application) -> laravel::Result<()> {
    let token = decision(42);

    let run = app.workflow(ApproveExpense { expense_id: 42 }).await;

    run.assert_waiting_for(&token);

    run.resume(token, Decision::Approved)
        .await
        .assert_step_ran("pay out")
        .assert_completed();

    Ok(())
}
```

对于[收件箱](#inboxes)，请按顺序为每条传入消息调用一次 `run.resume`：

```rust
use crate::workflows::approve_large_expense::{ApproveLargeExpense, Outcome, Vote};

let token = "expenses.42.votes";
let run = app.workflow(ApproveLargeExpense { expense_id: 42 }).await;

run.assert_waiting_for(token);

run.resume(token, Vote { approver_id: 1, approve: true })
    .await
    .assert_waiting_for(token);

run.resume(token, Vote { approver_id: 2, approve: true })
    .await
    .assert_completed_with(Outcome::Approved);
```

要测试在运行到达 `wait_for` 之前就到达的[提前恢复](#early-resumes)，请在启动测试运行时认领令牌：

```rust
let run = app
    .workflow(ChargeOrder { order_id: 42 })
    .claim("orders.42.charged")
    .await;
```

要测试等待的 `.timeout(..)` 分支，请把时间推进到超时之后，并在不恢复的情况下调用 `run.advance()`：

```rust
let run = app.workflow(ApproveExpense { expense_id: 42 }).await;

app.travel(4.days());
run.advance().await.assert_completed();
```
