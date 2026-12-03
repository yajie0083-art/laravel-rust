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
- [按顺序运行任务](#running-tasks-in-order)
- [亚分钟级任务](#sub-minute-tasks)
    - [中断亚分钟级任务](#interrupting-sub-minute-tasks)
- [任务输出](#task-output)
- [任务钩子](#task-hooks)
- [事件](#events)
- [从扩展包中调度](#scheduling-from-packages)
- [测试](#testing)

<a name="introduction"></a>
## 简介

应用中有一些工作是按时钟触发的，而不是响应请求，例如每周发送摘要邮件，或每晚删除过期的记录。过去，你可能为每个这样的任务在服务器上写一条 cron 配置。这会让调度计划留在服务器上而不是源代码管理中，而且每次查看或修改都必须登录服务器。

Laravel 的调度器让你可以在应用的代码中定义调度计划，并与它运行的命令放在一起。调度计划会经过代码审查，随应用的其他部分一起部署，而服务器只需要一条每分钟运行一次调度器的 cron 配置。

<a name="defining-schedules"></a>
## 定义调度

新应用在 `commands/schedule.go` 的 `Schedule` 函数中定义调度计划，`bootstrap/app.go` 会把它作为 `Options.Schedule` 传给应用。例如，下面的调度计划每天午夜调用一个函数来清空一张表：

```go
package commands

import (
	"context"

	"go.laravel.com/db"
	"go.laravel.com/schedule"
)

func Schedule(ctx context.Context, s *schedule.Schedule) {
	s.Call("prune-recent-users", func(ctx context.Context) error {
		_, err := db.Table("recent_users").Delete(ctx)

		return err
	}).Daily()
}
```

`Call` 接收任务名称和要运行的函数。该名称在 `schedule:list`、日志和调度器的锁中标识这个任务。如果函数返回错误或发生 panic，任务就会失败。

任务每次运行时，它的函数都会收到一个属于自己的 `ctx`，其中携带你的应用。把该 `ctx` 传下去，就能访问数据库、队列，以及通过 `services.From(ctx)` 访问应用的[服务容器](/go/docs/services)。例如，下面这个任务每小时把到期的发票同步到你的计费服务商：

```go
func Schedule(ctx context.Context, s *schedule.Schedule) {
	s.Call("sync-invoices", func(ctx context.Context) error {
		return services.From(ctx).Billing.SyncDueInvoices(ctx)
	}).Hourly()
}
```

这里的 `Billing` 代表你自己编写的计费客户端，它由 `services.New` 在 `services/services.go` 中构建。

`Schedule` 函数同样会收到一个上下文，因此调度计划本身也可以依赖你的设置。例如，你可以只在计费功能开启时同步发票，并在计费设置指定的时间执行：

```go
func Schedule(ctx context.Context, s *schedule.Schedule) {
	billing := services.From(ctx).Billing

	if billing.SyncEnabled {
		s.Call("sync-invoices", billing.SyncDueInvoices).DailyAt(billing.SyncAt)
	}
}
```

Laravel 自身的设置也可以通过 `config.From(ctx)` 获取。

<a name="scheduling-commands-and-programs"></a>
### 调度命令和程序

除了函数，你还可以调度自己的[控制台命令](/go/docs/console#writing-commands)和其他程序。`Command` 会在应用的一个新进程中运行你的某个命令。命令行按照你在 `laravel` 之后会输入的样子来写。调度器会像 shell 那样把该行拆分成单词，但它不会启动 shell，因此 `$HOME` 和 `*` 会原样传给命令：

```go
s.Command("emails:send Taylor --force").DailyAt("08:00")
```

当你的代码计算出一个参数（例如来自配置的值）时，请改在命令行之后传入该值。调度器会按原样添加这些参数，因此空格、引号和 `$` 都无需转义。要运行另一个程序，请使用 `Exec`，它接收程序名称及其参数：

```go
s.Command("backup:run --disk", config.From(ctx).Filesystems.Default).Daily()
s.Exec("node", "scripts/report.js").Hourly()
```

如果命令行需要 shell 的管道或重定向，请使用 `Shell`：

```go
s.Shell("node scripts/report.js | gzip > storage/report.gz").Daily()
```

只把你亲自编写的命令行传给 `Shell`，绝不要传入用户输入。每个进程都在应用的基础目录中运行，因此相对路径从那里开始。

<a name="scheduling-queued-jobs"></a>
### 调度队列任务

被调度的函数运行在 `schedule:run` 进程内，因此一次部署或一次崩溃都可能让函数中途停止。对于需要超过几秒钟的工作，请用 `Job` 调度一个[队列任务](/go/docs/queues)。当任务到期时，调度器会把该任务推送到你的队列，由工作进程来运行它：

```go
s.Job(jobs.SendWeeklyDigest{}).WeeklyOn(time.Monday, "08:00")
```

使用 `OnQueue` 和 `OnConnection` 覆盖任务的默认队列或队列连接：

```go
s.Job(jobs.SendWeeklyDigest{}).
	OnConnection("redis").
	OnQueue("emails").
	WeeklyOn(time.Monday, "08:00")
```

和分发任何任务一样，请把该任务的类型列入 `jobs.All`。

<a name="running-the-scheduler"></a>
## 运行调度器

`schedule:run` 命令会启动当前分钟内所有到期的任务。在服务器上，添加一条每分钟运行它的 cron 配置，使用你构建好的可执行文件：

```cron
* * * * * cd /path/to/your-app && ./app schedule:run >> /dev/null 2>&1
```

到期的任务会同时运行，`schedule:run` 会等它们全部结束后才退出。如果某个任务失败，调度器会记录错误，仍会运行其他任务，然后以状态码 1 退出。调度器不会补执行错过的分钟，例如服务器停机期间。

> [!NOTE]
> 在 [Laravel Cloud](https://laravel.com/cloud) 上，Cloud 会为你的应用运行调度器，因此你无需配置 cron。

<a name="running-the-scheduler-locally"></a>
### 在本地运行调度器

在本地机器上，你通常不需要添加 cron 配置。改为运行 `schedule:work`，它会在每分钟开始时运行到期的任务，并显示它们的输出，直到你停止它：

```shell
laravel schedule:work
```

<a name="listing-tasks"></a>
### 列出任务

要查看每个任务及其调度计划和 UTC 格式的下次运行时间，请运行 `schedule:list`。加上 `-v` 可以包含每个任务的完整命令行，或使用 `--json` 获得其他工具可读取的输出：

```shell
laravel schedule:list
```

<a name="frequencies-and-constraints"></a>
## 频率与约束

调度器以 UTC 评估 cron 表达式、星期几和时间窗口。除非你指定其他频率，否则任务每分钟运行一次。你可以选择以下任意频率方法：

| 方法 | 调度计划 |
| --- | --- |
| `Cron("*/5 8-17 * * MON-FRI")` | 自定义的五字段 cron 表达式 |
| `EverySecond()`、`EveryFiveSeconds()`、`EveryThirtySeconds()` 等 | 在每分钟内运行多次，详见[亚分钟级任务](#sub-minute-tasks) |
| `EveryMinute()` | 每分钟 |
| `EveryTwoMinutes()`、`EveryFiveMinutes()`、`EveryFifteenMinutes()` 等 | 每隔几分钟 |
| `Hourly()`、`HourlyAt(17)` | 每小时，在整分或指定分钟 |
| `EveryTwoHours()`、`EverySixHours()` 等 | 每隔几小时，从午夜开始计算 |
| `Daily()`、`DailyAt("13:00")` | 每天，在午夜或指定时间 |
| `TwiceDaily(1, 13)`、`TwiceDailyAt(1, 13, 15)` | 每天在两个指定的小时，在整分或指定分钟 |
| `Weekly()`、`WeeklyOn(time.Monday, "08:00")` | 周日午夜，或指定的星期几和时间 |
| `Monthly()`、`MonthlyOn(4, "15:00")` | 每月第一天午夜，或指定的日期和时间 |
| `DaysOfMonth(1, 10, 20)` | 每月的指定日期，在午夜 |
| `TwiceMonthly(1, 16, "13:00")` | 每月的两天，在指定时间 |
| `LastDayOfMonth("15:00")` | 每月最后一天，在指定时间 |
| `Quarterly()`、`QuarterlyOn(4, "14:00")` | 1 月、4 月、7 月和 10 月的第一天午夜，或这些月份中指定的日期和时间 |
| `Yearly()`、`YearlyOn(time.June, 1, "17:00")` | 1 月 1 日午夜，或指定的月份、日期和时间 |

你可以用 `Weekdays`、`Weekends`，或 `Mondays` 到 `Sundays` 把频率缩小到一周中的某些天。`Days(time.Sunday, time.Wednesday)` 选择你指定的那些天，`At("13:00")` 设置一天中的时间。下面这个任务每周一 13:00 运行：

```go
s.Command("reports:generate").Weekly().Mondays().At("13:00")
```

<a name="additional-constraints"></a>
### 附加约束

有时任务只应在特定时间运行，例如只在工作时间内发送邮件。`Between` 让任务只在某个时间窗口内运行，`UnlessBetween` 则在该窗口内跳过任务。两个方法都包含结束时间，窗口也可以跨越午夜，例如 `23:00` 到 `04:00`：

```go
s.Command("emails:send").Hourly().Between("08:00", "17:00")
```

`Environments` 让任务只在指定的[环境](/go/docs/configuration#determining-the-current-environment)中运行，环境由 `APP_ENV` 设定：

```go
s.Command("emails:send").Daily().Environments("staging", "production")
```

`When` 只在你提供的函数返回 `true` 时运行任务，`Skip` 则在其函数返回 `true` 时跳过任务。如果你添加了多个 `When` 函数，只有每一个都返回 `true` 时任务才会运行。函数返回错误会让任务失败。例如，下面这个任务会跳过圣诞节：

```go
s.Command("emails:send").Daily().Skip(func(ctx context.Context) (bool, error) {
	_, month, day := date.Now(ctx).UTC().Date()

	return month == time.December && day == 25, nil
})
```

<a name="timezones"></a>
### 时区

调度器以 UTC 评估所有时间。如果任务必须遵循某个本地时区并跨越夏令时切换，例如全年都在芝加哥时间上午 8:00 发送报告，请把两个候选的 UTC 小时都调度上，并在 `When` 谓词中检查本地小时：

```go
chicago, _ := time.LoadLocation("America/Chicago")

s.Command("reports:send").TwiceDaily(13, 14).When(func(ctx context.Context) (bool, error) {
	return date.Now(ctx).In(chicago).Hour() == 8, nil
})
```

<a name="preventing-overlap"></a>
## 防止重叠

默认情况下，即使上一次运行仍在进行，任务也会启动。要在上一次运行尚未结束时跳过本次运行，请使用 `WithoutOverlapping`：

```go
s.Command("emails:send").EveryMinute().WithoutOverlapping()
```

`WithoutOverlapping` 会在任务运行期间在你的[缓存](/go/docs/cache)中持有一把锁。每次 `schedule:run` 都是独立的进程，因此这把锁需要一个所有进程共享的存储，例如带锁表的 [`database` 存储](/go/docs/cache#the-database-store)。`memory` 存储把锁保存在单个进程内，下一分钟的 `schedule:run` 看不到它。如果你在 `memory` 存储上使用锁，`schedule:list` 会给出警告。

如果你的默认缓存存储不是所有进程共享的，可以用 `UseCache` 把调度器的锁保存在另一个存储中。传入一个来自 [`cache.Named`](/go/docs/cache#using-several-stores) 的存储，所有任务的锁都会放在那里：

```go
func Schedule(ctx context.Context, s *schedule.Schedule) {
	s.UseCache(cache.Named(ctx, "database"))

	s.Command("emails:send").EveryMinute().WithoutOverlapping()
}
```

锁会在 24 小时后过期，以防崩溃后遗留。要选择更短的时间，请使用 `WithoutOverlappingFor`，并给出比任务最长运行时间更长的时长：

```go
s.Call("prune-recent-users", pruneRecentUsers).EveryMinute().WithoutOverlappingFor(10 * time.Minute)
```

如果崩溃后遗留了某个任务的锁，`schedule:clear-cache` 命令会释放所有任务的重叠锁。请只在崩溃恢复时运行它，因为它也会释放仍在运行的任务的锁：

```shell
laravel schedule:clear-cache
```

<a name="running-on-one-runner"></a>
## 在单个运行器上运行

当 `schedule:run` 在多台服务器上运行时，每台服务器都会运行每个任务。例如，如果有三台服务器运行调度器，你的周五傍晚报告就会被生成三次。`OnOneRunner` 让每分钟只有一个服务器运行该任务：

```go
s.Command("reports:generate").Fridays().At("17:00").OnOneRunner()
```

第一个到达该任务的服务器会在缓存中为这一分钟获取一把锁，其他服务器则跳过该任务。所有服务器必须共享同一个缓存存储，因此请按[防止重叠](#preventing-overlap)所述设置该存储。

`OnOneRunner` 不能阻止一个长任务与下一分钟的运行重叠，因此当一个运行可能持续超过一分钟时，请把它与 `WithoutOverlapping` 结合使用。

<a name="naming-tasks"></a>
### 为任务命名

服务器通过任务名称、调度计划和它运行的命令来识别任务。队列任务对应的调度任务以任务的类型命名，因此如果你用不同的值多次调度同一个任务类型，请用 `Name` 为每个任务指定各自的名称。否则，服务器无法区分这些任务，只会运行其中一个：

```go
s.Job(jobs.SendDigest{Plan: "pro"}).Name("pro-digest").Daily().OnOneRunner()
s.Job(jobs.SendDigest{Plan: "free"}).Name("free-digest").Daily().OnOneRunner()
```

<a name="running-tasks-in-order"></a>
## 按顺序运行任务

到期的任务按你定义的顺序启动，但它们会同时运行，因此完成的顺序可能不同。有时后面的任务需要前面任务的结果，例如只有在账目核对完成之后才发送对账单。把前面的任务标记为 `Blocking`，在它之后定义的任务就会等它结束：

```go
s.Command("reports:generate").Hourly()
s.Command("accounts:reconcile").Hourly().Blocking()
s.Command("statements:send").Hourly()
```

这里，`statements:send` 会等 `accounts:reconcile` 结束，但 `accounts:reconcile` 不会等 `reports:generate`，因为后者先于它启动。如果若干步骤必须始终一起运行，请把它们放进同一个函数或命令中。

<a name="sub-minute-tasks"></a>
## 亚分钟级任务

cron 每分钟最多启动一次 `schedule:run`，但被调度的任务可以每秒运行一次：

```go
s.Command("orders:sync").EveryTenSeconds()
```

当亚分钟级任务到期时，`schedule:run` 会在这一分钟剩余的时间里持续运行，并在其中重复该任务。其他频率方法仍然决定运行哪些分钟，因此 `EveryTenSeconds().Weekdays()` 只在工作日重复。如果某次重复到期时上一次运行仍在进行，调度器会跳过该次重复。请通过[调度队列任务](#scheduling-queued-jobs)来处理耗时更长的工作，让亚分钟级任务保持简短，并在多台服务器运行调度器时使用 [`OnOneRunner`](#running-on-one-runner)。

对于在每个服务器进程内重复进行的工作，例如刷出内存中缓冲的计数，请改用 [tick](/go/docs/tasks#ticks)。tick 在 `serve` 内运行，无需 cron 配置。

<a name="interrupting-sub-minute-tasks"></a>
### 中断亚分钟级任务

由于亚分钟级任务到期时 `schedule:run` 会在这一分钟剩余的时间里持续运行，在你部署之前启动的运行会一直用旧的构建重复执行任务，直到这一分钟结束。要更早停止它，请把 `schedule:interrupt` 命令加入部署脚本，放在新的可执行文件就位之后：

```shell
./app schedule:interrupt
```

每台服务器上正在进行的每个 `schedule:run` 都会在一秒内注意到该信号。它不再开始新的重复，等待已经在运行的任务结束，然后退出。下一分钟的 `schedule:run` 会使用新的可执行文件。信号通过与调度器[重叠锁](#preventing-overlap)相同的缓存存储传递，因此该存储必须是所有进程共享的，例如 `database` 或 `redis`，而不是 `memory`。

<a name="task-output"></a>
## 任务输出

调度器会丢弃命令、程序或 shell 命令打印的内容。要保留输出，请使用 `SendOutputTo`（用输出替换文件内容）或 `AppendOutputTo`（把输出追加到文件末尾）。相对路径从应用的基础目录开始，且文件所在目录必须已经存在：

```go
s.Command("emails:send").Daily().SendOutputTo("storage/logs/emails.log")

s.Command("emails:send").Daily().AppendOutputTo("storage/logs/emails.log")
```

函数或队列任务没有可捕获的输出，因此请改为在其中写入[日志](/go/docs/logging)条目。

<a name="task-hooks"></a>
## 任务钩子

有时你需要知道任务的执行情况，例如在每晚的导入失败时通知某人。你可以用 `Before` 在任务之前运行代码，用 `After`、`OnSuccess` 和 `OnFailure` 在任务之后运行代码。任务返回错误、发生 panic，或以非 0 状态退出时即为失败。如果 `Before` 钩子失败，任务不会运行。其他钩子会收到一个 `schedule.Result`，其中包含任务的 `Err`、`ExitCode`、`Duration`，以及其 `Output` 文件的路径：

```go
s.Command("emails:send").Daily().
	Before(func(ctx context.Context) error {
		slog.InfoContext(ctx, "Sending the emails.")

		return nil
	}).
	OnSuccess(func(ctx context.Context, result schedule.Result) error {
		slog.InfoContext(ctx, "Sent the emails.", "duration", result.Duration)

		return nil
	}).
	OnFailure(func(ctx context.Context, result schedule.Result) error {
		slog.ErrorContext(ctx, "Couldn't send the emails.", "error", result.Err)

		return nil
	})
```

当任务通过 `SendOutputTo` 或 `AppendOutputTo` 把输出发送到文件时，`result.Output` 保存该文件的路径（已与应用的基础目录拼接），因此钩子可以读取该文件。例如，下面这个钩子把报告的输出复制到[文件存储](/go/docs/filesystem)，以流式方式传输文件，而不是把它读入内存：

```go
s.Command("reports:generate").Daily().
	SendOutputTo("storage/logs/report.log").
	OnSuccess(func(ctx context.Context, result schedule.Result) error {
		output, err := os.Open(result.Output)
		if err != nil {
			return err
		}
		defer output.Close()

		return storage.Use("s3").WriteStream(ctx, "logs/report.log", output)
	})
```

如果要改为把输出作为邮件附件，请把路径传给 [`mail.AttachFile`](/go/docs/mail#attachments)。

在 `After` 钩子中（无论任务是否成功都会运行），调用 `result.Succeeded()` 检查任务是否干净地结束。与被调度的函数一样，每个钩子都会收到一个携带应用的 `ctx`，因此它可以通过 `services.From(ctx)` 访问你的服务。

<a name="events"></a>
## 事件

钩子一次处理一个任务。要在一处处理所有任务的失败，例如把它们全部报告到团队的聊天群，请监听调度器在任务运行时从 `schedule` 包分发的[事件](/go/docs/events)：

| 事件 | 分发时机 |
| --- | --- |
| `TaskStarting` | 任务启动时。 |
| `TaskFinished` | 任务及其钩子结束时，无论任务是否成功。 |
| `TaskSkipped` | 到期的任务因 `When` 或 `Skip` 函数、另一个运行器或重叠锁而未运行。 |
| `TaskFailed` | 任务、检查、锁或钩子失败时。 |

在你的 `listeners` 包中定义一个[监听器](/go/docs/events#defining-listeners)，在任何任务失败时提醒你：

```go
func ReportFailedTask(ctx context.Context, e schedule.TaskFailed) error {
	slog.ErrorContext(ctx, "A scheduled task failed.", "task", e.Result.Task.Name, "error", e.Result.Err)

	return nil
}
```

要注册该监听器，请把 `laravel.Listen(ReportFailedTask)` 加入 `listeners.All`。要了解更多关于监听器的内容，请查看[事件指南](/go/docs/events#registering-listeners)。

任务运行期间，Laravel 会用任务的 `ctx` 在你记录的每一行日志中加上任务名称，作为 `task` 字段，因此你无需自己记录名称就能在日志中找到某个任务的行：

```text
level=INFO msg="Sent the emails." duration=1.204s task=emails:send
```

要了解更多 Laravel 添加到日志行中的字段，请查看日志指南中关于[命令、任务和调度任务](/go/docs/logging#command-context)的小节。

<a name="scheduling-from-packages"></a>
## 从扩展包中调度

扩展包可以自带任务，例如它每天早上生成的报告。扩展包通过 `app.Schedule` 在其 `Register` 方法中调度它们，Laravel 会在应用自身的调度计划之前定义它们：

```go
func (Package) Register(app *laravel.Registrar) error {
	app.Commands(&GenerateReport{})
	app.Schedule(func(ctx context.Context, s *schedule.Schedule) {
		s.Command("reports:generate").DailyAt("06:00")
	})

	return nil
}
```

这里的 `GenerateReport` 是该扩展包的命令。要了解更多关于编写扩展包的内容，请查看[扩展包指南](/go/docs/packages)。

<a name="testing"></a>
## 测试

调度器只决定任务何时运行，因此你的测试不需要运行它。每个任务都是一个命令、一个队列任务或一个函数，你可以直接用测试客户端测试它们中的每一个。对每个任务，编写你在没有任何调度的情况下会写的测试。

内联写在 `Schedule` 中的函数无法从测试中调用，因此请给传给 `Call` 的函数起一个自己的名称，并用该名称调度它。例如，[定义调度](#defining-schedules)中的夜间清理可以移入 `commands/schedule.go` 中的 `PruneRecentUsers` 函数：

```go
package commands

import (
	"context"

	"go.laravel.com/db"
	"go.laravel.com/schedule"
)

func Schedule(ctx context.Context, s *schedule.Schedule) {
	s.Call("prune-recent-users", PruneRecentUsers).Daily()
}

func PruneRecentUsers(ctx context.Context) error {
	_, err := db.Table("recent_users").Delete(ctx)

	return err
}
```

然后你的测试用测试客户端的上下文调用该函数，该上下文携带测试的应用和数据库：

```go
package feature_test

import (
	"testing"

	"go.laravel.com/db"

	"app/commands"
	"app/tests"
)

func TestPruningRecentUsersEmptiesTheTable(t *testing.T) {
	client := tests.New(t)

	err := db.Table("recent_users").Insert(client.Context(), db.Values{"name": "Taylor"})
	if err != nil {
		t.Fatal(err)
	}

	if err := commands.PruneRecentUsers(client.Context()); err != nil {
		t.Fatal(err)
	}

	client.AssertDatabaseCount("recent_users", 0)
}
```

要测试被调度的命令，请用 `client.Command` 运行它的命令行，如控制台指南中[测试命令](/go/docs/console#testing-commands)的小节所示。要测试被调度的队列任务，请用 `client.Attempt` 运行一次尝试，如队列指南中[测试任务](/go/docs/queues#testing-a-job)的小节所示：

```go
client.Command("emails:send Taylor --force").AssertSuccessful()
client.Attempt(jobs.SendWeeklyDigest{}).AssertSucceeded()
```

如果任务的工作依赖日期，例如一份覆盖上个月的报告，请在调用函数、命令或任务之前[把时间推进](/go/docs/testing#time-travel)到那个日期。要检查每个任务何时运行，请运行 [`schedule:list`](#listing-tasks)，它会显示每个任务的下次运行时间。
