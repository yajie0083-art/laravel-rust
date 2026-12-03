# 日期与时间

- [简介](#introduction)
- [当前时间](#the-current-time)
    - [时区](#timezones)
- [格式化日期](#formatting-dates)
    - [视图中的日期](#dates-in-views)
- [日期运算](#date-arithmetic)
    - [比较日期](#comparing-dates)
    - [日期之间的时间](#the-time-between-dates)
- [日历日期](#calendar-dates)
- [时间长度](#lengths-of-time)
- [解析日期](#parsing-dates)
- [存储日期](#storing-dates)
- [测试](#testing)

<a name="introduction"></a>
## 简介

Web 应用不断与日期和时间戳打交道，从显示文章何时发布，到让邀请和试用过期。Laravel 中的日期就是标准库的 `time` 值，因此它们与你已经在用的每个 Go 库兼容，你也不需要额外的依赖。

大多数应用代码会用到三种类型：

| 类型 | 用途 |
| --- | --- |
| `time.Time` | 与位置配对的一个时刻，用于格式化、比较和存储（`date.Now` 返回它）。 |
| `time.Duration` | 一段时间长度，例如缓存条目的有效期或任务的延迟。 |
| `date.Date` | 没有时刻的[日历日期](#calendar-dates)，例如发票的到期日。 |

`date` 包补充了标准库遗漏的内容：你的测试可以拨动的时钟上的当前时间、诸如 `date.IsPast` 和 `date.IsToday` 的检查、在短月月末停止的月份运算，以及诸如 "3 minutes ago" 的相对时间。

<a name="the-current-time"></a>
## 当前时间

`date.Now` 以 `time.Time` 返回当前时间。它从你传入的上下文读取应用的时钟，在处理器中是 `r`，在命令或任务中是其 `ctx`：

```go
import "go.laravel.com/date"

now := date.Now(r)

now.Year()    // 2026
now.Month()   // October
now.Weekday() // Monday
```

始终用 `date.Now` 读取时间，而不是标准库的 `time.Now`，这样你的[测试](#testing)才能拨动时钟。要获取不带时刻的今天日期，请调用 `date.Today`，它返回服务器位置（通常是 UTC）的 [`date.Date`](#calendar-dates)。要获取用户所在位置的今天日期，请改为调用 `date.TodayIn(r, chicago)`。

<a name="timezones"></a>
### 时区

Laravel 没有应用范围的时区设置。`date.Now` 返回服务器位置的时间，通常是 UTC。在计算和存储时请让日期保持 UTC，并在向用户显示其本地时间时用时间的 `In` 方法转换：

```go
chicago, err := time.LoadLocation("America/Chicago")
if err != nil {
	return web.Fail(err)
}

local := post.CreatedAt.In(chicago)
```

Laravel 会把 IANA 时区数据库包含在应用的二进制文件中，因此即使服务器或容器没有安装时区数据，诸如 `America/Chicago` 的名称也能加载。

<a name="formatting-dates"></a>
## 格式化日期

要显示日期，请用布局调用它的 `Format` 方法。布局是 2006 年 1 月 2 日下午 3:04:05 这个日期，按你希望日期呈现的样子书写：

```go
now := date.Now(r)

now.Format("January 2, 2006") // October 5, 2026
now.Format("Jan 2, 15:04")    // Oct 5, 14:30
now.Format("Monday, 3:04 PM") // Monday, 2:30 PM
now.Format(time.DateOnly)     // 2026-10-05
```

`time` 包的文档列出了每个[布局元素](https://pkg.go.dev/time#pkg-constants)和预定义布局，例如 `time.DateOnly` 和 `time.RFC3339`。时间会以其自身位置格式化，因此要显示用户的本地时间，请先用 `In` 转换它。

<a name="dates-in-views"></a>
### 视图中的日期

在[模板](/go/docs/templates)中，`date` 函数用相同的布局格式化时间，而 `forHumans` 函数以相对现在的方式描述它，就像 Go 代码中的 [`date.ForHumans`](#the-time-between-dates) 那样。没有布局时，`date` 会把时间渲染成 `October 5, 2026` 这样的形式。时间会以其自身位置显示，除非你在布局之后给出位置名称：

```html
{{/* October 5, 2026 */}}
<time datetime="{{date "2006-01-02T15:04:05Z07:00" .CreatedAt}}">{{date .CreatedAt}}</time>

{{date "Jan 2, 15:04" .CreatedAt}}                     {{/* Oct 5, 14:30 */}}
{{date "Jan 2, 15:04" "America/Chicago" .CreatedAt}}   {{/* Oct 5, 09:30 */}}
{{forHumans .CreatedAt}}                               {{/* 3 minutes ago */}}
```

<a name="date-arithmetic"></a>
## 日期运算

要得到两小时后的时间，请用 `time.Duration` 调用时间的 `Add` 方法。对于天，请改为调用 `AddDate`，这样跨夏令时变化加一天仍保持相同的时刻。每个方法都返回新的时间，并保持原来的时间不变：

```go
now := date.Now(r)

now.Add(2*time.Hour + 30*time.Minute)
now.Add(-15 * time.Minute)
now.AddDate(0, 0, 7)  // A week from now
now.AddDate(0, 0, -3) // Three days ago
```

对于月和年，请使用 `date.AddMonths` 和 `date.AddYears`。当新的月份没有该日时，它们会停在该月最后一天，因此 1 月 31 日开始的月度订阅会在 2 月 28 日续订。`AddDate` 则会溢出到 3 月：

```go
renewsAt := date.AddMonths(subscription.StartedAt, 1)
anniversary := date.AddYears(user.CreatedAt, 1)
```

要把时间移到某个周期的开始或结束，例如统计今天下的订单，请使用这些函数。每个函数都保留时间的位置，而时间的 `Truncate` 方法会把它向下取整到一个单位：

```go
date.StartOfDay(now)      // October 5, 00:00:00
date.EndOfDay(now)        // October 5, 23:59:59.999999999
date.StartOfWeek(now)     // Monday, October 5, 00:00:00
date.FirstOfMonth(now)    // October 1, 00:00:00
date.LastOfMonth(now)     // October 31, 23:59:59.999999999
now.Truncate(time.Minute) // October 5, 14:30:00
```

<a name="comparing-dates"></a>
### 比较日期

要检查某个日期是否已经过去，请使用 `date.IsPast`，对于尚未到来的日期使用 `date.IsFuture`。两者都与 `date.Now` 比较，因此它们需要上下文。下面这个处理器在用户的 30 天试用结束后把他们送到账单页面：

```go
func Show(r *web.Request) *web.Response {
	user := r.User[models.User]()
	if date.IsPast(r, user.CreatedAt.AddDate(0, 0, 30)) {
		return web.Redirect("/billing")
	}

	return web.View("dashboard", user)
}
```

其他检查有 `date.IsToday`、`date.IsTomorrow`、`date.IsYesterday`、`date.IsWeekend` 和 `date.IsWeekday`。它们使用时间自身的位置。刚过 UTC 午夜时，芝加哥仍是昨天，因此在询问用户所在日期的相关问题之前，请先转换时间：

```go
date.IsToday(r, user.CreatedAt.In(chicago))
```

要比较两个时间，请使用它们的 `Before`、`After` 和 `Equal` 方法，或 `date.IsSameDay` 和 `date.IsBetween`（`date.IsBetween` 包含两端）。比较时间请用 `Equal` 而不是 `==`，后者还会比较它们的位置：

```go
startsAt := date.Now(r)
endsAt := startsAt.AddDate(0, 0, 7)

if invoice.PaidAt.Before(invoice.DueAt) {
	// Paid before the due date...
}

if date.IsSameDay(event.StartsAt, event.EndsAt) {
	// Single-day event...
}

if date.IsBetween(date.Now(r), startsAt, endsAt) {
	// Promotion is currently active...
}
```

<a name="the-time-between-dates"></a>
### 日期之间的时间

要显示试用还剩多少天，请用 `date.DiffInDays` 计算到结束为止的整天数，或用 `date.DiffInMonths` 计算整月数。当第二个时间更早时，结果为负数。两者都按日历计算而不是数小时，因此跨夏令时变化的 23 小时的一天仍算作一天：

```go
trialEndsAt := user.CreatedAt.AddDate(0, 0, 30)

daysLeft := date.DiffInDays(date.Now(r), trialEndsAt)
```

对于小时、分钟和秒，请用 `Sub` 相减，它返回一个 `time.Duration`：

```go
elapsed := finishedAt.Sub(startedAt)

elapsed.Hours()   // 2.5
elapsed.Minutes() // 150
```

`date.ForHumans` 把时间格式化为人类可读的相对字符串，使用其最大的整数单位：

```go
date.ForHumans(r, user.CreatedAt)                   // 3 minutes ago
date.ForHumans(r, user.CreatedAt.AddDate(0, 0, 30)) // in 4 weeks
```

在表格或活动流中，请使用 `date.CompactForHumans` 缩短单位，同时保留 `ago` 或 `in`：

```go
date.CompactForHumans(r, user.CreatedAt) // 3m ago
```

要改为描述一段时间长度，例如一次故障持续了多久，请把 `time.Duration` 传给 `date.DurationForHumans`：

```go
date.DurationForHumans(incident.ResolvedAt.Sub(incident.StartedAt)) // 4 minutes
```

<a name="calendar-dates"></a>
## 日历日期

有时你需要日历上的一天，而不带时刻，例如发票的到期日或用户的生日。`time.Time` 会给日期一个时刻和一个位置，而把它转换为用户的位置可能会把 11 月 20 日移到 11 月 19 日晚上。请改用 `date.Date`，它只保存年、月、日：

```go
type Invoice struct {
	ID     int64      `json:"id"`
	DueOn  date.Date  `json:"due_on"`
	PaidOn *date.Date `json:"paid_on"`
}
```

要判断一张发票对某个用户是否逾期，请把它的日期与用户所在位置的今天日期比较。用 `==`、`Before` 和 `After` 比较日期，并用 `DaysUntil` 计算它们之间的天数，当另一个日期更早时该值为负数：

```go
today := date.TodayIn(r, chicago)

overdue := invoice.DueOn.Before(today)
dueToday := invoice.DueOn == today
daysLeft := today.DaysUntil(invoice.DueOn)
```

要移动日期，请调用它的 `AddDays`、`AddMonths` 或 `AddYears` 方法。`AddMonths` 会像 `date.AddMonths` 对时间那样在短月月末停止。要显示日期，请用布局调用 `Format`、用 `String` 得到 `2026-11-20`，或用 `ForHumans` 得到诸如 `in 3 days` 的字符串：

```go
invoice.DueOn.AddDays(-3)               // 2026-11-17
invoice.DueOn.Format("January 2, 2006") // November 20, 2026
invoice.DueOn.ForHumans(r)              // in 3 days
```

要获取某个时间的日期，请调用 `date.Of(t.In(chicago))`，它按时间自身的位置取日期。要反过来，例如查询某一天下的订单，`invoice.DueOn.In(chicago)` 返回芝加哥该日期开始的午夜时刻。

<a name="lengths-of-time"></a>
## 时间长度

每当 Laravel 函数接受一段时间长度时，例如缓存条目的有效期或任务的延迟，请传入 `10 * time.Minute` 这样的 `time.Duration`。例如，下面这个处理器把用户数缓存十分钟：

```go
import (
	"time"

	"go.laravel.com/cache"
	"go.laravel.com/db"
)

count, err := db.Table("users").Count(r)
if err != nil {
	return web.Fail(err)
}

err = cache.Put(r, "users:count", count, 10*time.Minute)
```

任务延迟和临时签名 URL 也通过它们的 `Until` 形式接受明确的目标时间，例如 `queue.DelayUntil` 和 `urls.TemporarySignedRouteUntil`。

配置也把时间长度保存为 `time.Duration` 值，例如会话有效期，大多数应用用 `SESSION_LIFETIME` 以分钟为单位设置它。要在代码中设置，请在 `bootstrap/app.go` 中选项的 `Configure` 函数里更改它的字段：

```go
func Options() laravel.Options {
	return laravel.Options{
		Configure: func(cfg *config.Config, env *config.Env) {
			cfg.Session.Lifetime = 2 * time.Hour
		},
		// ...
	}
}
```

要了解更多，请查看配置指南中[更改 Laravel 配置](/go/docs/configuration#changing-laravels-configuration)一节。

<a name="parsing-dates"></a>
## 解析日期

当日期以文本形式来自表单、API 或文件时，请用 `time.Parse` 和布局解析它们。对于没有 UTC 偏移量的时间，请使用 `time.ParseInLocation` 并给出文本书写时所在的位置。对于日历日期，请使用 `date.Parse`：

```go
publishedAt, err := time.Parse(time.RFC3339, "2026-10-05T19:30:00Z")
meetingAt, err := time.ParseInLocation("01/02/2006 3:04 PM", "10/05/2026 2:30 PM", chicago)
dueOn, err := date.Parse("2026-10-05")
```

要按日历各部分构造时间，例如安排在芝加哥下午 2:30 的会议，请使用 `time.Date`：

```go
meeting := time.Date(2026, time.October, 5, 14, 30, 0, 0, chicago)
```

请求输入会直接[绑定](/go/docs/requests#retrieving-input)到这些类型：`time.Time` 字段读取带 UTC 偏移量的时间戳，例如 `2026-10-05T19:30:00Z`，而 `date.Date` 字段读取诸如 `2026-10-05` 的日期。在已验证的表单中，[日期规则](/go/docs/validation#dates-and-times)检查字段的文本：`Date` 用于日历日期，`DateTime` 用于时间戳，`DateFormat` 用于你自己布局的文本，之后再使用 `time.ParseInLocation` 解析它。

<a name="storing-dates"></a>
## 存储日期

把诸如文章 `created_at` 这样的时刻存储为 `time.Time`，并在显示时把它们转换为用户的位置。`time.Time` 字段映射到 [`Timestamps()`](/go/docs/schema#column-types) 和 `SoftDeletes()` 创建的列，以 UTC 存储，而 `date.Date` 字段映射到 `date` 列。可能为 NULL 的列，例如 `published_at`，使用指针，它把 NULL 读取为 `nil`：

```go
type Post struct {
	ID          int64      `json:"id"`
	Title       string     `json:"title"`
	PublishedOn *date.Date `json:"published_on"`
	CreatedAt   time.Time  `json:"created_at"`
}

recent, err := model.Query[models.Post]().
	Where("created_at", ">", date.Now(r).AddDate(0, 0, -7)).
	Get(r)
```

默认情况下，Laravel 以微秒精度存储时间，并在把出站时间写入数据库之前截断到该精度。你可以用 `DB_TIME_PRECISION` 更改它。要了解更多，请查看数据库指南中[时间精度](/go/docs/database#time-precision)一节。

`time.Time` 编码为 JSON 时是 RFC 3339 文本，例如 `"2026-10-05T19:30:00Z"`，因此它可以在 JSON 和 [Inertia](/go/docs/inertia) props 之间往返。要了解每种数据库如何存储日期和时间，请查看数据库指南中[日期、时间与小数](/go/docs/database#dates-times-and-decimals)一节。

<a name="testing"></a>
## 测试

要测试依赖时间的代码，例如[比较日期](#comparing-dates)中的试用，请用测试客户端的 `Travel` 方法把应用的时钟向前拨，而不是等待：

```go
package feature_test

import (
	"testing"
	"time"

	"app/database/factories"
	"app/tests"
)

func TestTheDashboardRedirectsToBillingAfterTheTrial(t *testing.T) {
	client := tests.New(t)
	user := client.Create(factories.User)

	client.Travel(31 * 24 * time.Hour)

	client.ActingAs(&user).Get("/dashboard").AssertRedirect("/billing")
}
```

关于其他时钟方法，例如 `TravelTo` 和 `Freeze`，以及时间在拨动后如何静止不动的细节，请查看测试指南中[时间旅行](/go/docs/testing#time-travel)一节。
