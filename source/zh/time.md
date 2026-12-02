# 日期与时间

- [简介](#introduction)
- [当前时间](#the-current-time)
    - [时区](#timezones)
- [格式化日期](#formatting-dates)
    - [视图中的日期](#dates-in-views)
- [日期运算](#date-arithmetic)
    - [比较日期](#comparing-dates)
    - [两个日期之间的时间](#the-time-between-dates)
- [时间长度](#lengths-of-time)
- [解析日期](#parsing-dates)
- [存储日期](#storing-and-serializing-dates)
- [测试](#testing)

<a name="introduction"></a>
## 简介

Web 应用无时无刻不在处理日期和时间戳，从显示文章的发布时间，到让邀请和试用期到期。Laravel 把 [Jiff](https://docs.rs/jiff) 日期时间库重新导出为 `laravel::time`，因此你不需要额外添加依赖。Jiff 处理时区转换、夏令时切换以及感知日历的运算（因此给 1 月 31 日加一个月会落在 2 月底）。

大多数应用代码会用到三种类型：

| 类型 | 用途 |
| --- | --- |
| `ZonedDateTime` | 与时区配对的某个时刻，用于格式化和日历计算（`laravel::now()` 返回的就是它）。 |
| `Timestamp` | 与时区无关的瞬时时间点，非常适合数据库存储和比较。 |
| `civil::Date` | 不含时间的日历日期，比如生日。 |

`laravel::time` 中的 `Dates` trait 为这三种类型都添加了 `is_past`、`plus`、`minus`、`diff_in_days` 和 `format` 等便捷辅助方法，并且已包含在 [prelude](/rust/docs/prelude) 中。

<a name="the-current-time"></a>
## 当前时间

`laravel::now()` 以 UTC 返回当前时间的 `ZonedDateTime`。你可以在应用中的任何地方调用它，比如处理器或任务中：

```rust
let now = laravel::now();

now.year();          // 2026
now.date();          // 2026-10-05
now.weekday();       // Monday
```

请始终使用 `laravel::now()` 读取时间，而不要用 Jiff 的 `ZonedDateTime::now()` 或标准库的 `SystemTime::now()`，这样你的[测试](#testing)才能拨动时钟。如果只需要今天的日期而不需要时间，请调用 `laravel::time::today()`，它返回 UTC 的 `civil::Date`。

<a name="timezones"></a>
### 时区

Laravel 没有应用级的时区设置。它的时钟、测试中的时间旅行以及[调度任务](/rust/docs/scheduling#timezones)都使用 UTC。在计算和存储日期时请保持 UTC，在向用户显示本地时间时用 `in_tz` 转换：

```rust
let chicago = laravel::now().in_tz("America/Chicago")?;
```

Jiff 内置 IANA 时区数据库，因此即使服务器上没有安装，`America/Chicago` 这样的名称也能使用。

<a name="formatting-dates"></a>
## 格式化日期

要显示日期，请用 `strftime` 的 `%` 指令调用 `format`：

```rust
use laravel::time::Dates;

let now = laravel::now();

now.format("%B %-d, %Y");        // October 5, 2026
now.format("%b %-d, %H:%M");     // Oct 5, 14:30
now.format("%A, %-I:%M %p");     // Monday, 2:30 PM
now.format("%Y-%m-%d");          // 2026-10-05
```

Jiff 的文档列出了[所有指令](https://docs.rs/jiff/latest/jiff/fmt/strtime/)。`format` 在格式无效时会 panic，所以请为你写的格式补上测试。`Timestamp` 按 UTC 格式化，因此要显示用户本地时间，请先用 `in_tz` 转换。

<a name="dates-in-views"></a>
### 视图中的日期

在[模板](/rust/docs/templates)中，`date` 过滤器用相同的指令格式化日期，`for_humans` 过滤器则按 Rust 中 [`for_humans`](#the-time-between-dates) 的行为格式化相对时间字符串。不传格式时，`date` 会把日期渲染成 `October 5, 2026` 这样的形式。除非传入 `tz`，日期都按 UTC 显示：

```html
<time datetime="{{ post.created_at }}">{{ post.created_at|date }}</time>   {# October 5, 2026 #}
{{ post.created_at|date("%b %-d, %H:%M") }}                               {# Oct 5, 14:30 #}
{{ post.created_at|date(tz="America/Chicago") }}                          {# October 5, 2026 #}
{{ post.created_at|for_humans }}                                           {# 3 minutes ago #}
```

<a name="date-arithmetic"></a>
## 日期运算

要找出从现在起一周后或三天前的日期，请用时间跨度调用 `plus` 或 `minus`。两者都返回新日期，原日期保持不变。`ToSpan`（prelude 也会导入）可以用任意单位的整数构建跨度：

```rust
use laravel::time::{Dates, ToSpan};

let now = laravel::now();

now.plus(1.week());
now.minus(3.days());
now.plus(2.hours().minutes(30));
now.plus(1.month());   // 1 月 31 日之后的一个月是 2 月 28 日
```

天、周和月遵循日期自身的时区，因此跨夏令时切换加一天仍会保持相同的时刻。对于来自用户输入的跨度，请改用 Jiff 的 `checked_add` 和 `checked_sub`，它们在计算出的日期超出 -9999 到 9999 年范围时会返回错误而不是 panic。

要把日期移到某个周期的开始或结束，比如统计今天下的订单，请使用这些 Jiff 方法。每个方法都返回 `Result`：

```rust
use laravel::time::Unit;

now.start_of_day()?;
now.end_of_day()?;
now.first_of_month()?;
now.last_of_month()?;
now.round(Unit::Minute)?;
```

<a name="comparing-dates"></a>
### 比较日期

要检查某个日期是否已经过去，用 `is_past`；尚未到来的则用 `is_future`。两者都与 `laravel::now()` 比较。下面这个处理器会在用户的 30 天试用期结束后把他们送到账单页面：

```rust
use laravel::prelude::*;

pub async fn show(user: Authenticated<User>) -> laravel::Result<Response> {
    if user.created_at.plus(30.days()).is_past() {
        return Ok(Redirect::to("/billing").into_response());
    }

    Ok(view("dashboard", data! { name => &user.name }).into_response())
}
```

其他检查还有 `is_today`、`is_tomorrow`、`is_yesterday`、`is_weekend` 和 `is_weekday`。它们使用 `ZonedDateTime` 自身的时区，`Timestamp` 则使用 UTC。刚过 UTC 午夜时，芝加哥还是昨天，所以在判断用户的「今天」之前请先转换日期：

```rust
user.created_at.in_tz("America/Chicago")?.is_today();
```

要比较两个日期，可以使用 `<` 和 `==` 等运算符，或 `is_same_day` 和 `is_between`（`is_between` 包含两端）：

```rust
let starts_at = laravel::now();
let ends_at = starts_at.plus(7.days());

if invoice.paid_at < invoice.due_at {
    // 在到期日之前支付……
}

if event.starts_at.is_same_day(&event.ends_at) {
    // 单日活动……
}

if laravel::now().is_between(&starts_at, &ends_at) {
    // 促销当前有效……
}
```

<a name="the-time-between-dates"></a>
### 两个日期之间的时间

要显示试用期还剩多少天，用 `diff_in_days` 计算到结束时的整天数。`diff_in_hours`、`diff_in_minutes` 和 `diff_in_seconds` 按其他单位计算。当另一个日期更早时，结果为负数：

```rust
let trial_ends_at = user.created_at.plus(30.days());

let days_left = laravel::now().timestamp().diff_in_days(&trial_ends_at);
```

要得到拆分成多个单位的跨度，比如 2 小时 30 分钟，请使用 Jiff 的 `until` 和 `since`。如果想指定跨度中最大的单位，请传入 `(Unit, &date)` 元组：

```rust
use laravel::time::Unit;

let elapsed = finished_at.since(&started_at)?;

elapsed.get_hours();    // 2
elapsed.get_minutes();  // 30

let remaining = laravel::now().until((Unit::Day, &deadline))?;

remaining.get_days();   // 4
remaining.get_hours();  // 6
```

`for_humans` 会把日期格式化为人类可读的相对字符串：

```rust
user.created_at.for_humans();                   // 3 minutes ago
user.created_at.plus(30.days()).for_humans();   // in 4 weeks
laravel::time::today().for_humans();            // today
```

在表格或动态流中，可用 `compact_for_humans` 缩短单位，同时保留 `ago` 或 `in`：

```rust
user.created_at.compact_for_humans();   // 3m ago
```

<a name="lengths-of-time"></a>
## 时间长度

只要 Laravel API 接受时长，比如缓存 TTL 或任务延迟，就传入 `10.minutes()` 这样的跨度。例如，下面把用户数缓存十分钟：

```rust
use laravel::cache;
use laravel::time::ToSpan;

let count = User::query().count().await?;

cache::put("users:count", count, 10.minutes()).await?;
```

任务延迟和临时 URL 过期时间也接受明确的目标日期，例如 `laravel::now().end_of_day()?`。

当 Laravel 存储或暴露配置的时长（比如会话生命周期）时，它使用 `ExactDuration`。你可以直接把它与跨度比较（例如 `lifetime > 1.hour()`），它还会解引用为 `std::time::Duration`，以便用于标准库或第三方 API。要在[配置](/rust/docs/configuration)中赋值，请在 `src/app.rs` 中对跨度调用 `.into()`：

```rust
Application::configure()
    .with_config(|config, _| {
        config.session.lifetime = 2.hours().into();
    })
```

<a name="parsing-dates"></a>
## 解析日期

当日期以字符串形式来自表单、API 或文件时，请用目标类型调用 `parse`：

```rust
use laravel::time::{Timestamp, ZonedDateTime, civil};

let timestamp: Timestamp = "2026-10-05T19:30:00Z".parse()?;
let zoned: ZonedDateTime = "2026-10-05T14:30:00-05:00[America/Chicago]".parse()?;
let date: civil::Date = "2026-10-05".parse()?;
```

要从各个日历组成部分构造日期，比如安排在芝加哥下午 2:30 的会议，请从 `civil::date` 开始：

```rust
let meeting = civil::date(2026, 10, 5).at(14, 30, 0, 0).in_tz("America/Chicago")?;
```

请求[输入](/rust/docs/requests#retrieving-input)可以直接反序列化为这些类型。在[经过验证的表单](/rust/docs/validation#calendar-dates)中，`civil::Date` 字段会验证日历日期，`Timestamp` 字段会验证[带 UTC 偏移的时间戳](/rust/docs/validation#date-times)。对于自定义格式，请把 [`date_format`](/rust/docs/validation#date-formats) 应用于 `String` 字段，并用 `civil::Date::strptime("%d/%m/%Y", &input)?` 解析它。

<a name="storing-and-serializing-dates"></a>
## 存储日期

把 `created_at` 这类瞬时时间点存为 `Timestamp`，在按用户本地时区格式化时再转换为 `ZonedDateTime`。`Timestamp` 对应 [`timestamps()`](/rust/docs/schema#column-types) 和 `soft_deletes()` 创建的列，而 `civil::Date` 对应 `date` 列：

```rust
use laravel::db;
use laravel::time::{Timestamp, civil::Date};

#[derive(db::FromRow)]
pub struct Post {
    pub title: String,
    pub published_on: Option<Date>,
    pub created_at: Timestamp,
}

let recent: Vec<Post> = db::table("posts")
    .filter(db::col("created_at").gt(laravel::now().minus(7.days()).timestamp()))
    .get()
    .await?;
```

默认情况下，Laravel 以微秒精度（6 位小数）存储时间戳，并在写入数据库之前把要发送的值截断到该精度。你可以用 `DB_TIME_PRECISION` 自定义；详情见数据库指南中的[时间精度](/rust/docs/database#time-precision)。

Jiff 的类型支持 Serde。`Timestamp` 会序列化为 RFC 3339 文本，例如 `"2026-10-05T19:30:00Z"`，因此可以在 JSON 和 [Inertia](/rust/docs/inertia) props 之间往返。要了解各数据库引擎如何存储日期和时间戳，请查看数据库指南中的[日期和时间戳](/rust/docs/database#dates-and-timestamps)。

<a name="testing"></a>
## 测试

要测试依赖时间的代码，比如[比较日期](#comparing-dates)中的试用期，请用 `travel` 把应用时钟向前拨，而不是等待：

```rust
use app::models::User;
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_dashboard_redirects_to_billing_after_the_trial(
    app: Application,
) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor Otwell",
        email: "taylor@laravel.com",
        password: "password",
    })
    .await?;

    app.travel(31.days());

    app.get("/dashboard").acting_as(&user).await.assert_redirect_to("/billing");

    Ok(())
}
```

更多时钟辅助方法以及关于在调用之间冻结时间的细节，请查看测试指南中的[时间旅行](/rust/docs/testing#time-travel)。
