# 任务调度

- [简介](#introduction)
- [定义调度](#defining-schedules)
    - [调度命令和程序](#scheduling-commands-and-programs)
    - [调度队列任务](#scheduling-queued-jobs)
- [运行调度器](#running-the-scheduler)
    - [在本地运行调度器](#running-the-scheduler-locally)
    - [列出任务](#listing-tasks)
- [频率与约束](#frequencies-and-constraints)
    - [附加约束](#additional-constraints)
    - [时区](#timezones)
- [防止重叠](#preventing-overlap)
- [在单个运行器上运行](#running-on-one-runner)
    - [为任务命名](#naming-tasks)
- [按顺序运行任务](#concurrent-tasks)
- [亚分钟级任务](#sub-minute-tasks)
    - [中断亚分钟级任务](#interrupting-sub-minute-tasks)
- [任务输出](#output-and-hooks)
- [任务钩子](#task-hooks)
- [事件](#lifecycle-events)
- [从扩展包中调度](#scheduling-from-packages)
- [测试](#testing)

<a name="introduction"></a>
## 简介

许多应用都有按计划重复运行的工作，而不是在收到 HTTP 请求时才运行，例如每周发送摘要邮件，或者每晚清理过期的记录。过去，你可能需要为每个任务在服务器上单独维护一条 cron 配置，导致调度计划游离于版本控制之外，而且每次改动都得 SSH 登录服务器。

Laravel 的调度器让你可以在应用代码中，顺畅地声明整套调度计划，并与它运行的命令放在一起。你的调度计划保存在版本控制中，随应用一起部署，而服务器只需要一条每分钟运行 `schedule:run` 的 cron 配置。

<a name="defining-schedules"></a>
## 定义调度

新建应用在 `src/console/mod.rs` 中使用 `#[schedule::tasks]` 属性定义调度，Laravel 会自动发现它。例如，下面这个调度计划每天午夜调用一个异步函数来清理数据表：

```rust
use laravel::db;
use laravel::schedule::{self, Schedule};

#[schedule::tasks]
fn schedule(schedule: &mut Schedule) {
    schedule.call(prune_recent_users).daily();
}

async fn prune_recent_users() -> laravel::Result<()> {
    db::table("recent_users").delete().await?;

    Ok(())
}
```

被调度的回调可以是异步函数，也可以是返回 `()` 或 `laravel::Result<()>` 的闭包。它们还可以通过 `Inject<T>` 接收注入的服务，通过 `Section<T>` 接收[配置节](/rust/docs/configuration#your-own-config-sections)，这些依赖会在每次运行时，于新的[应用上下文](/rust/docs/context)中重新解析：

```rust
use laravel::config::Section;
use laravel::container::Inject;
use laravel::schedule::{self, Schedule};

use crate::config::billing::Billing;
use crate::services::BillingService;

#[schedule::tasks]
fn schedule(schedule: &mut Schedule) {
    schedule.call(sync_invoices).hourly();
}

async fn sync_invoices(
    billing: Inject<BillingService>,
    config: Section<Billing>,
) -> laravel::Result<()> {
    billing.sync_due_invoices(&config.account_id).await?;

    Ok(())
}
```

当调度定义本身依赖于配置时，`schedule` 函数还可以接受 `&Config` 作为第二个参数：

```rust
use laravel::config::Config;
use laravel::schedule::{self, Schedule};

use crate::config::billing::Billing;

#[schedule::tasks]
fn schedule(schedule: &mut Schedule, config: &Config) {
    let billing = config.section::<Billing>();

    if billing.sync_enabled {
        schedule.call(sync_invoices).daily_at(&billing.sync_at);
    }
}
```

<a name="scheduling-commands-and-programs"></a>
### 调度命令和程序

除了回调之外，你还可以调度[控制台命令](/rust/docs/console#writing-commands)和外部程序。`command` 会在一个全新的进程中运行应用的某个命令。命令行按你在终端中的写法书写即可；调度器会用 shell 风格的引号规则拆分参数，但不会启动 shell，因此 `$HOME` 这样的变量和 `*` 这样的通配符都会按字面传递：

```rust
schedule.command("emails:send Taylor --force").daily_at("08:00");
```

当某个参数要在运行时才算出来，例如来自配置的值，请用 `args` 追加它，这样空格、引号和 `$` 都无需转义。调度外部可执行文件时也可以用 `args`，并通过 `exec` 完成：

```rust
use laravel::config::Config;
use laravel::schedule::{self, Schedule};

#[schedule::tasks]
fn schedule(schedule: &mut Schedule, config: &Config) {
    schedule.command("backup:run --disk").args([&config.filesystems.default]).daily();

    schedule.exec("node").args(["scripts/report.js"]).hourly();
}
```

要通过 shell 运行带管道或重定向的命令，请使用 `shell`：

```rust
schedule.shell("node scripts/report.js | gzip > storage/report.gz").daily();
```

只应把可信的命令字符串传给 `shell`，绝不要传入用户输入。所有被调度的进程都以应用的基础路径作为工作目录。

<a name="scheduling-queued-jobs"></a>
### 调度队列任务

由于回调是在 `schedule:run` 进程内运行的，一次部署或崩溃就可能中断耗时较长的工作。对于需要超过几秒才能完成的任务，请用 `job` 调度一个[队列任务](/rust/docs/queues)，让队列工作进程在后台处理它：

```rust
use laravel::schedule::{self, Schedule, Weekday};

use crate::jobs::SendWeeklyDigest;

#[schedule::tasks]
fn schedule(schedule: &mut Schedule) {
    schedule
        .job(SendWeeklyDigest)
        .weekly_on(Weekday::Monday, "08:00");
}
```

使用 `on_queue` 和 `on_connection` 可以覆盖任务的默认队列或队列连接：

```rust
schedule
    .job(SendWeeklyDigest)
    .on_connection("redis")
    .on_queue("emails")
    .weekly_on(Weekday::Monday, "08:00");
```

<a name="running-the-scheduler"></a>
## 运行调度器

`schedule:run` 命令会评估你的调度计划，并运行当前分钟内所有到期的任务。在服务器上，只需添加一条每分钟调用编译后二进制的 cron 配置：

```cron
* * * * * cd /path/to/your-app && ./your-app schedule:run >> /dev/null 2>&1
```

到期的任务会并发运行，`schedule:run` 会等待它们全部结束后才退出。如果某个任务失败，Laravel 会把错误上报给你的[错误处理器](/rust/docs/errors#reporting-errors)，并继续运行其余任务。调度器不会在停机后补跑错过的分钟。

> [!NOTE]
> 在 [Laravel Cloud](https://laravel.com/cloud) 上部署时，Cloud 可以自动管理和运行应用的调度器，无需手动配置 cron。

<a name="running-the-scheduler-locally"></a>
### 在本地运行调度器

在本地开发期间，你不需要配置 cron。改为运行 `schedule:work`，它会在每分钟开始时调用 `schedule:run`，直到你停止它：

```shell
laravel schedule:work
```

<a name="listing-tasks"></a>
### 列出任务

运行 `schedule:list` 可以查看每个被调度的任务，以及它的 cron 表达式和以 UTC 表示的下次运行时间。传入 `-v` 可以显示完整的命令行，传入 `--json` 可以获取便于机器处理的输出：

```shell
laravel schedule:list
```

<a name="frequencies-and-constraints"></a>
## 频率与约束

默认情况下，被调度的任务每分钟运行一次，所有频率都按 UTC 计算。你可以使用以下任意频率方法来定制调度：

| 方法 | 调度 |
| --- | --- |
| `cron("*/5 8-17 * * MON-FRI")` | 自定义的五段式 cron 表达式 |
| `every_second()`、`every_five_seconds()`、`every_thirty_seconds()` 等 | 在每分钟内运行多次，详见[亚分钟级任务](#sub-minute-tasks) |
| `every_minute()` | 每分钟 |
| `every_two_minutes()`、`every_five_minutes()`、`every_fifteen_minutes()` 等 | 每隔几分钟 |
| `hourly()`、`hourly_at(17)` | 每小时，在第 0 分钟或指定的分钟 |
| `every_two_hours()`、`every_six_hours()` 等 | 每隔几小时，从午夜开始计算 |
| `daily()`、`daily_at("13:00")` | 每天，在午夜或指定时间 |
| `twice_daily(1, 13)`、`twice_daily_at(1, 13, 15)` | 每天在给定的两个整点，在第 0 分钟或指定的分钟 |
| `weekly()`、`weekly_on(Weekday::Monday, "08:00")` | 周日午夜，或指定的星期几和时间 |
| `monthly()`、`monthly_on(4, "15:00")` | 每月第一天午夜，或指定的日期和时间 |
| `days_of_month([1, 10, 20])` | 每月的指定日期，在午夜 |
| `twice_monthly(1, 16, "13:00")` | 每月的两天，在指定时间 |
| `last_day_of_month("15:00")` | 每月的最后一天，在指定时间 |
| `quarterly()`、`quarterly_on(4, "14:00")` | 一月、四月、七月、十月第一天的午夜，或这些月份中指定的日期和时间 |
| `yearly()`、`yearly_on(6, 1, "17:00")` | 1 月 1 日午夜，或指定的月份、日期和时间 |

你可以用 `weekdays`、`weekends`，或者 `mondays` 到 `sundays`，把频率收窄到一周中的某些天。`days([Weekday::Sunday, Weekday::Wednesday])` 选择具体的星期几，`at("13:00")` 则设置一天中的时间。下面这个任务每周一 13:00 运行：

```rust
schedule.command("reports:generate").weekly().mondays().at("13:00");
```

<a name="additional-constraints"></a>
### 附加约束

用 `between` 让任务只在特定的时间窗口内运行，或者用 `unless_between` 在该窗口内跳过它。两个端点都包含在内，窗口也可以跨越午夜，例如从 `23:00` 到 `04:00`：

```rust
schedule.command("emails:send").hourly().between("08:00", "17:00");
```

用 `environments` 把任务限制在匹配 `APP_ENV` 的特定[环境](/rust/docs/configuration#determining-the-current-environment)中：

```rust
schedule.command("emails:send")
    .daily()
    .environments(["staging", "production"]);
```

用 `when` 让任务只在异步谓词返回 `true` 时运行，或者用 `skip` 在谓词返回 `true` 时抑制它。谓词返回 `bool` 或 `laravel::Result<bool>`，并且可以接收 `Inject<T>` 服务和 `Section<T>` 配置节。当附加了多个 `when` 谓词时，它们必须全部返回 `true`：

```rust
schedule
    .command("emails:send")
    .daily()
    .skip(async || {
        let today = laravel::now();

        today.month() == 12 && today.day() == 25
    });
```

<a name="timezones"></a>
### 时区

调度器按 UTC 计算所有时间。如果任务必须遵循某个本地时区、跨过夏令时切换，例如全年都在芝加哥时间上午 8:00 发送报告，请同时调度两个候选的 UTC 小时，并在 `when` 谓词中检查本地小时：

```rust
schedule
    .command("reports:send")
    .twice_daily(13, 14)
    .when(async || -> laravel::Result<bool> {
        Ok(laravel::now().in_tz("America/Chicago")?.hour() == 8)
    });
```

<a name="preventing-overlap"></a>
## 防止重叠

默认情况下，即使上一次运行还在执行，被调度的任务仍会照常运行。要在上一次运行尚未结束时跳过本次运行，请链式调用 `without_overlapping`：

```rust
schedule.command("emails:send").every_minute().without_overlapping();
```

`without_overlapping` 对耗时难以预测的任务尤其有用。任务运行期间，它会在[缓存](/rust/docs/cache)存储中获取一个锁。由于每次 `schedule:run` 调用都在独立的进程中运行，请配置共享的缓存存储，例如 `database` 或 `redis`；默认的 `memory` 存储只存在于单个进程内，无法在多次调用之间协调。

如果你的默认缓存存储不是共享的，请调用 `use_cache` 为所有被调度的任务选择一个共享存储。`database` 存储需要它的[锁表](/rust/docs/cache#the-database-store)：

```rust
#[schedule::tasks]
fn schedule(schedule: &mut Schedule) {
    schedule.use_cache("database");

    schedule.command("emails:send").every_minute().without_overlapping();
}
```

重叠锁会在 24 小时后自动过期，因此崩溃的进程不会永久阻塞任务。要设置更短的过期时间，请调用 `without_overlapping_for`，并传入比任务预期最长运行时间更长的时长：

```rust
use laravel::time::ToSpan;

schedule
    .call(prune_recent_users)
    .name("prune-recent-users")
    .every_minute()
    .without_overlapping_for(10.minutes());
```

使用 `without_overlapping` 的回调必须指定 `name`，这样调度器才能推导出稳定的锁键。

如果崩溃留下了重叠锁，请运行 `schedule:clear-cache` 清除所有重叠锁。只应在崩溃恢复时使用它，因为它也会释放仍在运行的任务所持有的锁：

```shell
laravel schedule:clear-cache
```

<a name="running-on-one-runner"></a>
## 在单个运行器上运行

如果你的应用在多台服务器上运行 `schedule:run`，除非进行协调，否则每台服务器都会执行每个到期的任务。例如，三台运行调度器的服务器会各自生成一遍你的周五晚间报告。链式调用 `on_one_runner`，即可让指定分钟内只有一台服务器执行该任务：

```rust
schedule.command("reports:generate")
    .fridays()
    .at("17:00")
    .on_one_runner();
```

第一个到达该任务的服务器会获取该分钟的缓存锁，其他所有服务器则会跳过它。所有服务器必须共享同一个缓存存储，如[防止重叠](#preventing-overlap)中所述。

由于 `on_one_runner` 只在单分钟内去重，对于可能运行超过一分钟的任务，请把它与 `without_overlapping` 结合使用。

<a name="naming-tasks"></a>
### 为任务命名

服务器通过名称、调度和命令来识别任务。使用 `on_one_runner` 的回调必须显式指定 `name`，因为 Rust 的函数类型名在不同构建之间可能发生变化。当同一个回调以不同参数被多次调度时，请为每个注册项分配唯一的名称：

```rust
for account in [42, 84] {
    schedule
        .call(move || async move { tracing::info!(account, "Checking account") })
        .name(format!("check-account-{account}"))
        .hourly()
        .on_one_runner();
}
```

<a name="concurrent-tasks"></a>
## 按顺序运行任务

到期的任务按定义顺序启动，并且并发执行，因此它们可能以任意顺序结束。当后续任务必须等待前一个任务完成后才能开始时，请把那个任务标记为 `blocking`：

```rust
schedule.command("reports:generate").hourly();
schedule.command("accounts:reconcile").hourly().blocking();
schedule.command("statements:send").hourly();
```

在这里，`statements:send` 会等待 `accounts:reconcile` 结束，而 `accounts:reconcile` 与 `reports:generate` 并发运行。如果若干步骤必须始终严格按顺序执行，请把它们合并成一个回调或一个命令。

<a name="sub-minute-tasks"></a>
## 亚分钟级任务

虽然 cron 每分钟才触发一次 `schedule:run`，但你仍可以调度任务以每秒一次的频率运行：

```rust
schedule.command("orders:sync").every_second();
```

当亚分钟级任务到期时，`schedule:run` 会在这个分钟剩余的时间里保持运行，并按计划重复执行该任务。附加约束仍然在分钟级别生效，因此 `every_ten_seconds().weekdays()` 只在工作日运行。如果下一个间隔到来时上一次迭代仍在运行，调度器会跳过该次触发。请保持亚分钟级任务足够轻量，把繁重的工作[分发为队列任务](#scheduling-queued-jobs)，并在多台服务器上把它们与 [`on_one_runner`](#running-on-one-runner) 结合使用。

对于作用范围是每个服务器进程或队列工作进程的重复工作，例如刷新内存中的缓冲区，请改用 [Tick](/rust/docs/tasks#ticks)。Tick 在 `serve` 和 `queue:work` 中运行，不需要 cron。

<a name="interrupting-sub-minute-tasks"></a>
### 中断亚分钟级任务

由于亚分钟级任务到期后，`schedule:run` 会在这个分钟剩余的时间里继续运行，你在部署之前启动的那次运行会用旧的构建继续重复执行任务，直到这一分钟结束。要让它更早停止，请把 `schedule:interrupt` 命令加入部署脚本，并放在新构建就位之后：

```shell
./your-app schedule:interrupt
```

每台服务器上正在进行的每个 `schedule:run` 都会在一秒内注意到该信号。它不再开始新的重复，等待已经在运行的任务结束，然后退出。下一分钟的 `schedule:run` 会使用你的新构建。该信号通过与调度器[重叠锁](#preventing-overlap)相同的缓存存储传递，因此该存储必须是所有进程共享的，例如 `database` 或 `redis`，而不是 `memory`。

<a name="output-and-hooks"></a>
## 任务输出

默认情况下，调度器会丢弃被调度命令和外部进程的控制台输出。要把这些输出捕获到文件中，请使用 `send_output_to` 覆盖文件，或使用 `append_output_to` 追加到文件末尾（事先确保目标目录存在）：

```rust
schedule
    .command("emails:send")
    .daily()
    .send_output_to("storage/logs/emails.log");

schedule
    .command("emails:send")
    .daily()
    .append_output_to("storage/logs/emails.log");
```

即使没有使用 `send_output_to`，被调度的命令所产生的日志消息和上报的错误，仍会自动进入你配置的[日志通道](/rust/docs/logging#channels)。被调度的闭包没有进程输出可以捕获，因此也请在闭包内使用[日志](/rust/docs/logging)。

<a name="task-hooks"></a>
## 任务钩子

使用 `before`、`after`、`on_success` 和 `on_failure`，可以在被调度的任务运行之前或之后执行代码。任务返回错误、发生 panic，或者以非零状态码退出，都算作失败。如果 `before` 钩子失败，任务本身就不会运行。运行后的钩子会收到一个 `Event<TaskResult>`，其中包含任务的 `error`、`exit_code`、`duration` 和 `output`：

```rust
use laravel::event::Event;
use laravel::schedule::TaskResult;

schedule
    .command("emails:send")
    .daily()
    .before(async || tracing::info!("Sending emails"))
    .on_success(async |result: Event<TaskResult>| {
        tracing::info!(duration = %result.duration, "Sent emails");
    })
    .on_failure(async |result: Event<TaskResult>| {
        tracing::error!(error = ?result.error, "Couldn't send emails");
    });
```

当任务通过 `send_output_to` 或 `append_output_to` 捕获输出时，`result.output` 中会包含一个 `TaskOutput`，它提供 `text()` 和 `bytes()` 把文件读入内存，提供 `stream()` 把数据分块流式写入[文件存储](/rust/docs/filesystem)而无需缓冲整个文件，还提供 `path()` 把文件路径直接传给[邮件附件](/rust/docs/mail#attachments)：

```rust
use laravel::event::Event;
use laravel::schedule::TaskResult;
use laravel::storage;

schedule
    .command("reports:generate")
    .daily()
    .send_output_to("storage/logs/report.log")
    .on_success(async |result: Event<TaskResult>| -> laravel::Result<()> {
        if let Some(output) = &result.output {
            let stream = output.stream().await?;

            storage::disk("s3")?.write_stream("logs/report.log", stream).await?;
        }

        Ok(())
    });
```

在 `after` 钩子中，调用 `result.succeeded()` 可以检查任务是否干净地结束。和调度回调一样，钩子也可以接收 `Inject<T>` 服务和 `Section<T>` 配置节。

<a name="lifecycle-events"></a>
## 事件

调度器会在每个任务的生命周期中分发 `laravel::schedule::events` 中的[事件](/rust/docs/events)。监听 `ScheduledTaskFailed` 可以集中处理所有被调度任务失败的告警：

| 事件 | 分发时机 |
| --- | --- |
| `ScheduledTaskStarting` | 任务开始时。 |
| `ScheduledTaskFinished` | 任务及其钩子结束时，无论结果如何。 |
| `ScheduledTaskSkipped` | 到期的任务因 `when` 或 `skip` 谓词、其他运行器或重叠锁而被跳过时。 |
| `ScheduledTaskFailed` | 任务、谓词、锁或钩子失败时。 |

在 `src/listeners/` 中定义一个[监听器](/rust/docs/events#defining-listeners)，用于监控任务执行或对失败发出告警：

```rust
use laravel::event::{Event, listener};
use laravel::schedule::events::ScheduledTaskFailed;

#[listener]
pub async fn log_failed_task(event: Event<ScheduledTaskFailed>) {
    tracing::error!(
        task = %event.result.task.name,
        error = ?event.result.error,
        "Scheduled task failed",
    );
}
```

<a name="scheduling-from-packages"></a>
## 从扩展包中调度

扩展包可以注册自己的调度任务，例如夜间清理或晨间报告，只需在[服务提供者](/rust/docs/packages#service-providers)的 `register` 方法中完成：

```rust
use laravel::container::Registrar;
use laravel::foundation::ServiceProvider;

impl ServiceProvider for ReportsProvider {
    fn register(&self, app: &mut Registrar) {
        app.commands().add::<GenerateReport>();

        app.schedule().command("reports:generate").daily_at("06:00");
    }
}
```

这里的 `ReportsProvider` 是该扩展包的服务提供者，`GenerateReport` 是它的[命令结构体](/rust/docs/console#command-structs)。

<a name="testing"></a>
## 测试

调度器只决定任务何时运行，所以你的测试并不需要运行它。每个任务要么是一个命令、一个队列任务，要么是一个异步函数，你可以直接测试其中任何一个。对每一个任务，都按「如果没有调度器会怎么写」的方式来写测试。

`schedule` 中的内联闭包无法从测试中调用，因此请把传给 `call` 的工作移到一个具名的 `pub async fn` 中，并按名称调度它。例如，把[定义调度](#defining-schedules)中的 `prune_recent_users` 在 `src/console/mod.rs` 中声明为 `pub`，并在 `src/lib.rs` 中声明 `pub mod console;`，以便集成测试可以导入它：

```rust
// src/console/mod.rs
use laravel::db;
use laravel::schedule::{self, Schedule};

#[schedule::tasks]
fn schedule(schedule: &mut Schedule) {
    schedule.call(prune_recent_users).daily();
}

pub async fn prune_recent_users() -> laravel::Result<()> {
    db::table("recent_users").delete().await?;

    Ok(())
}
```

然后在 `#[laravel::test]` 中直接调用该函数，它会在测试专属的应用和数据库中运行：

```rust
// tests/scheduling.rs
use laravel::db;
use laravel::testing::prelude::*;

#[laravel::test]
async fn pruning_recent_users_empties_the_table(app: Application) -> laravel::Result<()> {
    db::table("recent_users")
        .insert(db::values! { name: "Taylor" })
        .await?;

    app::console::prune_recent_users().await?;

    app.assert_database_count("recent_users", 0).await;

    Ok(())
}
```

要测试被调度的命令，请用 `app.command` 运行它的命令行，控制台指南中[测试命令](/rust/docs/console#testing-commands)一节有相关说明。要测试被调度的队列任务，请用 `app.job` 运行它的一次尝试，队列指南中[测试任务](/rust/docs/queues#testing-a-job)一节有相关说明：

```rust
app.command("emails:send Taylor --force").await.assert_successful();

app.job(SendWeeklyDigest).await.assert_succeeded();
```

如果任务的工作依赖日期，例如一份覆盖上个月的报告，请先[把时间推进](/rust/docs/testing#time-travel)到那个日期，再调用该函数、命令或队列任务。要查看每个任务何时运行，请运行 [`schedule:list`](#listing-tasks)，它会显示每个任务的下次运行时间。
