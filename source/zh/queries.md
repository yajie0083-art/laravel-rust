# 数据库：查询构建器

- [简介](#introduction)
- [运行查询](#running-queries)
    - [获取行](#retrieving-rows)
    - [聚合](#aggregates)
    - [分块与流式处理](#chunking-and-streaming)
- [Select 语句](#select-statements)
- [条件](#conditions)
    - [比较列与值](#comparing-columns-and-values)
    - [组合条件](#combining-conditions)
    - [列表与范围](#lists-and-ranges)
    - [子查询与 exists](#subqueries-and-exists)
    - [JSON 列](#json-columns)
    - [日期](#dates)
    - [全文搜索](#full-text-search)
    - [向量相似度](#vector-similarity)
- [排序、分组、limit 与 offset](#ordering-grouping-limit-and-offset)
- [条件子句](#conditional-clauses)
- [连接](#joins)
- [联合](#unions)
- [原生表达式](#raw-expressions)
- [插入](#inserts)
    - [更新插入（Upsert）](#upserts)
- [更新](#updates)
- [删除](#deletes)
- [连接与事务](#connections-and-transactions)
    - [悲观锁](#pessimistic-locking)
- [调试](#debugging)

<a name="introduction"></a>
## 简介

大多数数据库交互归根结底就是读写行：列出最新文章、统计订单数量，或归档不活跃的记录。查询构建器让你用 Rust 流畅地构建这些查询，并把结果解码为带类型的行。

Laravel 会为当前使用的数据库驱动生成 SQL，把所有值绑定为参数，并通过与[原生查询](/rust/docs/database#raw-queries)相同的连接、只读副本和事务在 PostgreSQL、MySQL、MariaDB 和 SQLite 上执行查询。由于[模型](/rust/docs/models)构建在查询构建器之上，本页介绍的读取、更新和删除操作同样适用于模型查询。

你可以用 `db::table` 开始对一个表的查询。它返回一个流畅的查询构建器，让你在调用 `get` 取回结果之前，把各种约束链式地加到查询上。例如，下面这个处理器列出最近十个活跃用户：

```rust
use laravel::db::{self, col};
use laravel::prelude::*;
use serde::Serialize;

#[derive(db::FromRow, Serialize)]
struct User {
    id: i64,
    name: String,
    email: String,
}

pub async fn index() -> laravel::Result<Json<Vec<User>>> {
    let users: Vec<User> = db::table("users")
        .filter(col("active").eq(true) & col("votes").gt(100))
        .order_by(col("created_at").desc())
        .limit(10)
        .get()
        .await?;

    Ok(Json(users))
}
```

查询就是一个普通的 Rust 值。你可以保存它、从函数返回它，也可以克隆它。在你 await `get`、`count` 或 `update` 之类的方法之前，什么都不会发送到数据库；而运行查询只会借用它，因此同一个查询可以先统计行数，再获取这些行：

```rust
let active = db::table("users").filter(col("active").eq(true));

let total = active.count().await?;
let users: Vec<User> = active.order_by("id").limit(20).get().await?;
```

<a name="running-queries"></a>
## 运行查询

<a name="retrieving-rows"></a>
### 获取行

`get` 会用 [`db::FromRow`](/rust/docs/database#mapping-rows-to-structs) 映射每一行，因此查询返回的是结构体；当只选择一列时，则返回单个值：

| 方法 | 返回 |
| --- | --- |
| `get::<T>()` | 所有行，类型为 `Vec<T>` |
| `first::<T>()` | 第一行；没有则返回 `None` |
| `find::<T>(id)` | `id` 列等于 `id` 的行；没有则返回 `None` |
| `sole::<T>()` | 唯一匹配的行。没有行匹配时报 `404`，有多行匹配时报 `500` |
| `value::<T>(column)` | 第一行的某一列；没有则返回 `None` |
| `pluck::<T>(column)` | 每一行的某一列，类型为 `Vec<T>` |
| `exists()` | 是否有任何行匹配 |

用类型标注或 turbofish 指定行类型，例如 `first::<User>()`：

```rust
let user: Option<User> = db::table("users").find(42).await?;

let email: Option<String> = db::table("users")
    .filter(col("name").eq("Taylor"))
    .value("email")
    .await?;

let titles: Vec<String> = db::table("posts")
    .filter(col("featured").eq(true))
    .pluck("title")
    .await?;
```

要把缺失的行变成 `404` 响应，请使用 prelude 中的 `or_abort`：

```rust
pub async fn show(Params(id): Params<i64>) -> laravel::Result<Json<User>> {
    let user: User = db::table("users").find(id).await?.or_abort(404)?;

    Ok(Json(user))
}
```

你也可以把行解码成元组，按顺序匹配所选的列。例如，你可以把两列作为键值对选出，并收集到 `HashMap` 中：

```rust
use std::collections::HashMap;

let titles: HashMap<String, String> = db::table("roles")
    .select(["name", "title"])
    .get::<(String, String)>()
    .await?
    .into_iter()
    .collect();
```

<a name="aggregates"></a>
### 聚合

`count` 返回 `u64`，`avg` 返回 `Option<f64>`。`min`、`max` 和 `sum` 对列的解码类型是泛型的，并返回 `Option<T>`（适用于任何实现了 [`db::Decode`](/rust/docs/database#mapping-rows-to-structs) 的类型），没有匹配行时返回 `None`：

```rust
use laravel::numeric::Decimal;

let users: u64 = db::table("users").count().await?;

let highest: Option<i64> = db::table("users").max("votes").await?;

let revenue: Option<Decimal> = db::table("orders")
    .filter(col("status").eq("paid"))
    .sum("total")
    .await?;

let rating: Option<f64> = db::table("reviews").avg("stars").await?;
```

对整数求 `sum` 会解码为 `i64` 或 `Decimal`，对小数求 `sum` 会解码为 `Decimal`。要统计去重后的值，请选择 `col("user_id").count_distinct()`。

<a name="chunking-and-streaming"></a>
### 分块与流式处理

当你需要处理成千上万行时，肯定不希望它们一次性全部驻留内存。`chunk_by_id` 返回一个按整数键排序的行分页流。每一页都从上一页最后一个键之后开始，因此循环可以更新或删除它读到的行：

```rust
use laravel::db::{self, col, values};
use laravel::stream::TryStreamExt;

let mut pages = db::table("users")
    .filter(col("active").eq(false))
    .chunk_by_id::<User>(100, "id");

while let Some(users) = pages.try_next().await? {
    let ids: Vec<i64> = users.iter().map(|user| user.id).collect();

    db::table("users")
        .filter(col("id").is_in(&ids))
        .update(values! { archived: true })
        .await?;
}
```

查询必须选出键列。要从最大键向最小键遍历，请传入 `col("id").desc()` 而不是 `"id"`。`lazy_by_id` 接受相同的参数，每次产出一行，但仍然是每次查询一页：

```rust
let mut newest_first = db::table("users").lazy_by_id::<User>(500, col("id").desc());

while let Some(user) = newest_first.try_next().await? {
    println!("{}: {}", user.id, user.name);
}
```

`chunk(size)` 则用 limit 和 offset 分页，因此查询需要一个 `order_by`。只有当循环不会改变哪些行匹配时才能使用它。`cursor` 会流式读取单个查询的所有行，并在流结束前一直占用其连接。

<a name="select-statements"></a>
## Select 语句

你并不总是需要选出数据库表中的每一列。用 `select` 指定需要的列（可以带可选的 `as` 别名），用 `add_select` 向已有的 select 子句追加更多列，用 `distinct` 只返回不重复的行：

```rust
let users = db::table("users")
    .select(["id", "users.name as author"])
    .add_select(["email"])
    .distinct();
```

数组只能容纳同一类型的元素。要混合列名和表达式，请传入元组：

```rust
let totals = db::table("orders")
    .select(("user_id", col("total").sum().alias("lifetime_total")))
    .group_by(["user_id"]);
```

> [!WARNING]
> 尽管 Laravel 会给每个表和列名加引号以防止 SQL 注入，但把不可信的请求输入当作列名传入，仍可能暴露用户本不该读取或按其排序的列。在把用户提供的列名传给查询之前，请务必用显式的允许列表校验它们。

<a name="conditions"></a>
## 条件

<a name="comparing-columns-and-values"></a>
### 比较列与值

`filter` 把查询限制为匹配某个条件的行。用 `col` 和比较方法构建条件：

```rust
db::table("users").filter(col("votes").ge(100));
```

| 方法 | SQL |
| --- | --- |
| `eq`, `ne` | `=`, `<>` |
| `lt`, `le`, `gt`, `ge` | `<`, `<=`, `>`, `>=` |
| `like` | `like`；在 PostgreSQL 上为 `ilike` |
| `starts_with`, `ends_with`, `contains` | `like`，并自动转义 `%` 和 `_` |
| `like_case_sensitive` | `like`；在 SQLite 上为 `glob` |
| `is_in`, `is_not_in` | `in (...)`, `not in (...)` |
| `is_null`, `is_not_null` | `is null`, `is not null` |
| `between` | `between ... and ...` |

比较方法的参数是一个值，所以传入字符串时会作为绑定参数。要比较两列，请把另一列也用 `col` 包裹起来：

```rust
db::table("posts").filter(col("updated_at").gt(col("created_at")));
```

`like` 按模式匹配，并按各数据库的默认设置忽略大小写。如果要对用户输入做字面的前缀、后缀或子串匹配，请使用 `starts_with`、`ends_with` 或 `contains`，它们会自动转义 `%`、`_` 和 `\`。

当大小写有影响时（比如优惠码），请使用 `like_case_sensitive`。无论列的排序规则如何，它在所有数据库上都能区分 `SUMMER25` 和 `summer25`：

```rust
db::table("coupons").filter(col("code").like_case_sensitive("SUMMER%"));
```

在 SQLite 上，它的模式必须是值（例如字符串），而不能是另一列。

`is_null` 和 `is_not_null` 分别检查 `NULL` 和 `NOT NULL`。与 `None`（例如 `Option` 字段）比较同样会生成 `is null`：

```rust
db::table("users").filter(col("email_verified_at").is_not_null());
```

在 SQL 中，`col("team_id").ne(2)` 会排除 `team_id` 为 `NULL` 的行。如果你希望包含这些行，请使用 `is_distinct_from`，它把 `NULL` 当作一个独立的值：

```rust
let team_id: Option<i64> = Some(2);

db::table("users").filter(col("team_id").is_distinct_from(team_id));
```

对于没有专属方法的数据库特有或自定义运算符（例如 PostgreSQL 的正则运算符 `~*`），请把 [`db::raw!`](#raw-expressions) 条件传给 `filter`：

```rust
db::table("users").filter(db::raw!("email ~* {pattern}"));
```

<a name="combining-conditions"></a>
### 组合条件

用 `&` 表示 `and`、`|` 表示 `or`、`!` 表示 `not` 来组合条件。运算符优先级与 SQL 一致，因此 `a & b | c` 会按 `(a and b) or c` 求值；你也可以用括号包裹子表达式，显式地对条件分组：

```rust
use laravel::time::Timestamp;

let since: Timestamp = "2026-10-01T00:00:00Z".parse()?;

let posts = db::table("posts")
    .filter(col("published").eq(true))
    .filter(
        col("status").eq("featured")
            | (col("votes").ge(50) & col("created_at").gt(since)),
    );
```

```sql
select * from "posts"
where "published" = $1
  and ("status" = $2 or ("votes" >= $3 and "created_at" > $4))
```

多个 `filter` 调用之间用 `and` 组合，并且在生成的 SQL 中，每次调用都会被自己的一对括号包裹。由于每次调用都被这样隔离，一次 `filter` 调用内部的 `or`（`|`）永远不会绕过另一次 `filter` 调用添加的约束。

条件是一个值，因此你可以给它命名、把它传给函数，也可以在循环中构建它。`db::any` 和 `db::all` 用于组合一组条件；`filter` 会跳过 `None` 值，这在构建带可选筛选条件的搜索表单时非常方便：

```rust
use laravel::db::{self, Condition, col};
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct UserSearch {
    role: Option<String>,
    name: Option<String>,
    email: Option<String>,
}

pub async fn index(search: Valid<UserSearch>) -> laravel::Result<Json<Vec<User>>> {
    let terms: Vec<Condition> = [
        search.name.as_deref().map(|name| col("name").contains(name)),
        search.email.as_deref().map(|email| col("email").contains(email)),
    ]
    .into_iter()
    .flatten()
    .collect();

    let users = db::table("users")
        .filter(search.role.as_deref().map(|role| col("role").eq(role)))
        .when(!terms.is_empty(), |query| query.filter(db::any(terms)))
        .get()
        .await?;

    Ok(Json(users))
}
```

该处理器在筛选前会先检查列表是否为空，因为不含任何条件的 `db::any` 不会匹配任何行，而空的搜索表单应当显示所有人。不含任何条件的 `db::all` 则匹配所有行。

<a name="lists-and-ranges"></a>
### 列表与范围

`is_in` 和 `is_not_in` 接受数组、`Vec`、切片，或对它们的引用。空的 `is_in` 列表不匹配任何行，空的 `is_not_in` 列表则匹配所有行：

```rust
let ids = vec![3, 7, 42];

db::table("users").filter(col("id").is_in(&ids));
db::table("posts").filter(col("status").is_not_in(["draft", "archived"]));
```

`between` 接受一个闭区间。其边界可以是值，也可以是列：

```rust
db::table("users").filter(col("votes").between(1, 100));
db::table("patients").filter(col("weight").between(col("min_weight"), col("max_weight")));
```

<a name="subqueries-and-exists"></a>
### 子查询与 exists

你可以把另一个查询直接传给 `is_in`，以便针对子查询的结果筛选；也可以在比较方法期望一个值的任何位置传入标量子查询：

```rust
let user_id = 42;

let following = db::table("follows")
    .select(["followed_id"])
    .filter(col("follower_id").eq(user_id));

let feed = db::table("posts").filter(col("user_id").is_in(following));

let largest = db::table("orders").select([col("total").max()]);

let biggest_orders = db::table("orders").filter(col("total").eq(largest));
```

如果你想在比较的左侧放一个子查询或普通值，请用 `db::expr` 包裹它。例如，下面这个查询获取所有套餐名为 `"Pro"` 的用户：

```rust
let plan = db::table("plans")
    .select(["name"])
    .filter(col("plans.id").eq(col("users.plan_id")));

let pro_users = db::table("users").filter(db::expr(plan).eq("Pro"));
```

要把子查询的值作为一列选出，请用 `alias` 给它起个名字。例如，下面这个查询选出每个用户的名字，以及他们的发帖总数，并命名为 `posts_count`：

```rust
let posts = db::table("posts")
    .select([col("*").count()])
    .filter(col("posts.user_id").eq(col("users.id")));

let users = db::table("users").select(("name", posts.alias("posts_count")));
```

如果你想保留表的所有列，并把子查询作为额外的一列追加，请把子查询传给 `add_select`：

```rust
let users = db::table("users").add_select([posts.alias("posts_count")]);
```

要按子查询的值对行排序，请在 `order_by` 中对子查询调用 `asc` 或 `desc`。例如，下面这个查询按最近一次登录时间列出用户，最后登录的用户排在最前面：

```rust
let last_login = db::table("logins")
    .select([col("created_at").max()])
    .filter(col("logins.user_id").eq(col("users.id")));

let users = db::table("users").order_by(last_login.desc());
```

`db::exists` 匹配子查询至少返回一行的那些行，你可以用 `col` 引用外层查询的列。例如，下面这个查询获取所有至少下过一笔订单的用户：

```rust
let customers = db::table("users")
    .filter(db::exists(db::table("orders").filter(col("orders.user_id").eq(col("users.id")))));
```

<a name="json-columns"></a>
### JSON 列

在列名中使用 `->` 可以读取 JSON 列内部的值，用 `[n]` 读取数组元素：

```rust
db::table("users").filter(col("options->language").eq("en"));
db::table("users").filter(col("options->languages[0]").eq("en"));
db::table("users").filter(col("options->notifications->mentions").eq(true));
```

比较时要使用文档中实际持有的类型：JSON 数字用数字，JSON 字符串用字符串。在 SQLite 上，`col("options->size").eq("3")` 不会匹配 `{"size": 3}`。

你还可以用 `json_contains`、`json_has_key` 和 `json_length` 查询 JSON 数组和对象键。与其他条件一样，`json_contains` 和 `json_has_key` 可以用 `!` 取反：

```rust
db::table("users").filter(col("options->languages").json_contains("en"));
db::table("users").filter(col("options->languages").json_contains(["en", "de"]));
db::table("users").filter(!col("options->theme").json_has_key());
db::table("users").filter(col("options->languages").json_length().gt(1));
```

在 PostgreSQL、MySQL 和 MariaDB 上，`json_contains` 还可以匹配部分 JSON 对象，例如 `col("options").json_contains(json!({ "theme": "dark" }))`。SQLite 只支持单个值和值的数组，因此传入 JSON 对象会返回错误。

选出的 JSON 路径如果持有文本，会解码为 `String`。PostgreSQL、MySQL 和 MariaDB 会把提取出的 JSON 数字和布尔值作为文本返回，而 SQLite 会把它们作为数字返回（布尔值为 `1` 或 `0`），因此对于非文本的 JSON 值，请在条件中比较，而不要直接把它们选出来。

<a name="dates"></a>
### 日期

你可以用 `date`、`time`、`year`、`month` 或 `day` 提取日期或时间戳列的一部分，并按该组成部分进行筛选或选择：

```rust
use laravel::time::civil::Date;

let halloween: Date = "2026-10-31".parse()?;

db::table("orders").filter(col("created_at").date().eq(halloween));
db::table("orders").filter(col("created_at").year().eq(2026));
```

许多日期条件都要与当前时间比较，比如已逾期的发票或今天下的订单。`is_past` 和 `is_future` 把列与 `laravel::now()` 比较。`is_today`、`is_before_today` 和 `is_after_today` 把它的日期与今天的日期比较：

```rust
db::table("invoices").filter(col("due_at").is_past() & col("paid_at").is_null());
db::table("orders").filter(col("created_at").is_today());
db::table("events").filter(col("starts_at").is_after_today());
```

用 `!` 对条件取反可以把当下包含进来：`!col("starts_at").is_future()` 匹配现在或更早开始的事件，`!col("due_at").is_before_today()` 匹配今天或之后到期的发票。即使条件被取反，日期列为 `NULL` 的行也会被排除。

这些辅助方法在构建条件时基于 Laravel 应用时钟的 UTC 时间求值。当你需要某个用户所在时区的「今天」时，请改为查询该用户当天开始与结束之间的范围：

```rust
use laravel::time::{Dates, ToSpan};

let start = laravel::now().in_tz("America/Chicago")?.start_of_day()?;
let end = start.plus(1.day());

db::table("orders").filter(col("created_at").ge(&start) & col("created_at").lt(&end));
```

<a name="full-text-search"></a>
### 全文搜索

在大型文本列上，`like` 条件会变得很慢，而且无法对匹配结果排序。如果搜索框要覆盖文章或帖子，请改用全文搜索。`db::search(columns, terms)` 是一个条件，它匹配那些列中包含搜索词（按词匹配，而非精确子串）的行。它可在 PostgreSQL、MySQL 和 MariaDB 上运行。按搜索条件筛选并不会对结果排序，因此如果你希望最相关的结果排在最前面，请把同一个搜索传给 `order_by`：

```rust
let search = db::search(["title", "body"], "query builder");

let articles = db::table("articles").filter(search.clone()).order_by(search).limit(10);
```

这些列需要建立恰好覆盖所搜索列的全文索引。可以在迁移中通过 [`table.full_text`](/rust/docs/schema#creating-indexes) 创建，例如 `table.full_text(["title", "body"])`。

你可以通过在 `db::search` 上链式调用各种方法，自定义数据库解析搜索词的方式：

```rust
let search = db::search(["title", "body"], "\"query builder\" -legacy")
    .language("english")
    .websearch();

let articles = db::table("articles")
    .select(("title", search.relevance().alias("score")))
    .filter(search.clone())
    .order_by(search)
    .limit(10);
```

| 方法 | 数据库 | 说明 |
| --- | --- | --- |
| `websearch()` | PostgreSQL | 搜索引擎语法：用引号表示短语，`or` 表示或，`-` 排除某个词 |
| `phrase()` | PostgreSQL | 按顺序匹配相邻的词 |
| `language(name)` | PostgreSQL | 设置文本搜索配置（默认为 `english`） |
| `boolean()` | MySQL, MariaDB | 布尔模式：必含词前加 `+`，排除词前加 `-`，前缀后加 `*` |
| `expanded()` | MySQL, MariaDB | 用最佳匹配中的词扩展搜索 |
| `relevance()` | PostgreSQL, MySQL, MariaDB | 以表达式的形式返回相关性得分，你可以将其选出 |

使用了其他数据库方法的查询在执行时会失败。PostgreSQL 会对单词做词干化处理，所以「running」能匹配「run」。MySQL 不会，因此要用 `boolean()` 搜索 `run*` 来匹配词的开头。

> [!WARNING]
> MySQL 的 `boolean()` 模式在遇到 `taylor@example.com` 或 `C++` 这样的普通输入时会报语法错误。只应对应用自己写入的词使用它。对于来自搜索框的文本，在 MySQL 上使用默认模式，或在 PostgreSQL 上使用 `websearch()`。

<a name="vector-similarity"></a>
### 向量相似度

向量搜索按语义而非精确的词匹配来查找行。为每一行存储一个向量嵌入（例如 AI 模型返回的嵌入），然后查询与目标嵌入最接近的行。向量查询可在装有 [pgvector](https://github.com/pgvector/pgvector) 扩展的 PostgreSQL 上运行，也可在 MariaDB 11.7 或更高版本上运行。

要存储嵌入，请用 `db::vector` 包裹它：

```rust
use laravel::db::{self, values};

// AI 服务商为文档文本返回的嵌入……
let embedding: Vec<f32> = vec![0.12, -0.53, 0.88];

db::table("documents")
    .insert(values! { title: "Napa Valley wineries", embedding: db::vector(&embedding) })
    .await?;
```

`similar_to(column, embedding, min_similarity)` 筛选出与嵌入的相似度至少为 `min_similarity` 的行，并把最接近的匹配排在最前面。余弦相似度的范围是 -1 到 1。方向相同的向量得分为 1，垂直的向量得分为 0，方向相反的向量得分为 -1：

```rust
#[derive(db::FromRow)]
pub struct Document {
    id: i64,
    title: String,
}

let documents: Vec<Document> = db::table("documents")
    .similar_to("embedding", &embedding, 0.4)
    .limit(10)
    .get()
    .await?;
```

用于搜索的嵌入维度必须与列一致。如果需要更精细的控制，`col("embedding").cosine_distance(&embedding)` 是一个表达式，你可以将其选出、用于筛选和排序。要读回已存储的向量，请将其解码为 `db::Vector`，它可以直接传给 `similar_to`。

<a name="ordering-grouping-limit-and-offset"></a>
## 排序、分组、limit 与 offset

`order_by` 方法按给定的列对查询结果排序。传入列名会按升序排序；也可以传入带 `.asc()` 或 `.desc()` 的 `col` 表达式来选择方向。你可以链式调用多个 `order_by` 来按多列排序：

```rust
db::table("users").order_by(col("created_at").desc()).order_by("name");
```

`latest` 和 `oldest` 按日期列排序，分别把最新或最旧的排在前面，足以应对大多数信息流和活动日志：

```rust
db::table("logins").latest("created_at").limit(10);
```

与 `order_by` 一样，`latest` 和 `oldest` 也接受列表达式和原生 SQL。例如，你可以按最新回复对论坛主题排序，当主题还没有回复时回退到 `created_at`：

```rust
db::table("threads").latest(db::raw!("coalesce(last_reply_at, created_at)"));
```

如果要按自定义的值顺序对行排序（比如按支持团队处理工单状态的顺序），请使用 `in_order_of`。值不在列表中的行会排在最后。这些值可以是字符串、数字，或派生 `Enum` 的枚举：

```rust
db::table("tickets").in_order_of("status", ["escalated", "open", "pending"]).order_by("id");
```

你可以用 `db::random()` 以随机顺序对行排序：

```rust
let quote: Option<String> = db::table("quotes").order_by(db::random()).value("body").await?;
```

要从查询中移除已有的 `order_by` 子句，并可选地应用新的排序，请调用 `unordered`：

```rust
let query = db::table("users").order_by("name");

let unordered_users: Vec<User> = query.clone().unordered().get().await?;
let reordered_users: Vec<User> = query.unordered().order_by("email").get().await?;
```

`group_by` 和 `having` 方法可用于对查询结果分组并筛选分组结果。在 `having` 中请重复聚合表达式，而不要引用它的别名，因为 PostgreSQL 不允许在 `HAVING` 子句中使用列别名：

```rust
let busy_days = db::table("orders")
    .select((col("created_at").date().alias("day"), col("*").count().alias("orders")))
    .group_by([col("created_at").date()])
    .having(col("*").count().gt(100));
```

你可以用 `limit` 和 `offset` 限制返回的行数或跳过指定的行数。`for_page(page, per_page)` 方法使用从 1 开始的页码，一次性设置两者：

```rust
db::table("users").order_by("id").for_page(3, 15); // limit 15 offset 30
```

如果要读取请求中的当前页码并自动生成分页链接，请改用 `paginate`。想了解更多，请参阅[分页](/rust/docs/pagination)指南。

<a name="conditional-clauses"></a>
## 条件子句

有时你可能希望某些查询子句只在满足条件时才生效，比如按传入请求中的可选参数进行筛选。用 `when` 在布尔值为 true 时应用子句，用 `when_some` 在 `Option` 含有值时应用它们：

```rust
let only_verified = true;
let per_page: Option<u64> = Some(25);

let users = db::table("users")
    .when(only_verified, |query| query.filter(!col("email_verified_at").is_null()))
    .when_some(per_page, |query, per_page| query.limit(per_page));
```

当多个查询共享相同的约束时，可以把它们提取到一个接受并返回 `db::Builder` 的辅助函数中：

```rust
use laravel::db::{self, col};

fn published(query: db::Builder) -> db::Builder {
    query.filter(col("published").eq(true) & !col("published_at").is_null())
}

let posts = published(db::table("posts")).latest("published_at").limit(10);
let count = published(db::table("posts")).filter(col("user_id").eq(42)).count().await?;
```

<a name="joins"></a>
## 连接

你可以用 `join`、`left_join` 和 `right_join` 把其他表连接到查询中。每个方法接受一个表名（可带别名）和一个使用与 `filter` 相同条件 API 构建的连接条件。例如，下面这个查询把订单与其用户以及已批准的退款连接起来：

```rust
let lines = db::table("orders as o")
    .join("users as u", col("u.id").eq(col("o.user_id")))
    .left_join(
        "refunds as r",
        col("r.order_id").eq(col("o.id")) & col("r.status").eq("approved"),
    )
    .select(["o.id", "u.email", "r.amount as refunded"]);
```

要得到不带连接条件的笛卡尔积，请使用 `cross_join`：

```rust
let variants = db::table("sizes").cross_join("colors");
```

你还可以用 `db::sub` 给子查询起别名，并对其连接。例如，下面这个查询把每个用户与其最近一次发帖的时间戳连接起来：

```rust
let latest = db::table("posts")
    .select(("user_id", col("created_at").max().alias("last_posted_at")))
    .group_by(["user_id"]);

let authors = db::table("users")
    .join(db::sub(latest, "latest"), col("latest.user_id").eq(col("users.id")))
    .select(["users.name", "latest.last_posted_at"]);
```

你也可以把 `db::sub` 传给 `db::table`，直接从派生表查询。

<a name="unions"></a>
## 联合

你可以用 `db::union`（会去除重复行）或 `db::union_all`（保留所有行）合并两个或多个查询的结果。链式加到联合查询上的任何子句（如 `order_by`、`limit` 或 `filter`）都会作用于合并后的结果集：

```rust
use laravel::db::{self, col};

let no_first_name = db::table("users").filter(col("first_name").is_null());
let no_last_name = db::table("users").filter(col("last_name").is_null());

let users = db::union([no_first_name, no_last_name]).order_by("id");
```

联合中的每个查询都可以定义自己的排序和 limit。例如，下面这个查询返回最大的三笔订单和最小的三笔订单：

```rust
let largest = db::table("orders").order_by(col("total").desc()).limit(3);
let smallest = db::table("orders").order_by("total").limit(3);

let extremes = db::union_all([largest, smallest]);
```

各查询选出的列数必须相同。当你合并模型查询时（例如 `db::union([Post::query().filter(..), Post::query().filter(..)])`），联合查询返回的是模型。

<a name="raw-expressions"></a>
## 原生表达式

有时你可能需要插入查询构建器没有直接建模的 SQL 表达式，比如窗口函数或自定义算术。使用 `db::raw!` 可以嵌入原生 SQL，同时用 `{name}` 安全地绑定 Rust 变量（或用 `{...name}` 展开列表），方式类似 [`db::query!`](/rust/docs/database#captured-bindings)。在构建器期望条件、值、选中的列、排序或表的任何位置，你都可以传入原生表达式：

```rust
let (multiplier, minimum) = (1.5, 1000);
let seasons = [2025, 2026];

let ranked = db::table("players")
    .select(["name"])
    .add_select([db::raw!("rank() over (order by score desc)").alias("position")])
    .filter(db::raw!("score * {multiplier} > {minimum}"))
    .filter(db::raw!("season in ({...seasons})"))
    .order_by(db::raw!("score * {multiplier}").desc());
```

原生排序默认按升序排序，因此请在 `db::raw!` 上链式调用 `.desc()`，而不是在 SQL 字符串里写 `DESC`。

你可以用 `&`、`|` 和 `!` 把 `db::raw!` 条件与其他条件组合起来。例如，下面这个查询获取不是草稿的热门帖子：

```rust
let views = 1000;

let popular = db::table("posts").filter(db::raw!("views > {views}") & col("draft").eq(false));
```

当你需要在运行时动态构造原生 SQL 时，请先确认字符串中不含不可信的用户输入，然后用 `AssertSqlSafe` 包裹它。Laravel 会原样嵌入该字符串，不进行参数绑定：

```rust
use laravel::db::sqlx::AssertSqlSafe;

let latest = true;
let function = if latest { "max" } else { "min" };

db::table("posts").select([
    db::raw!(AssertSqlSafe(format!("{function}(created_at)"))).alias("at"),
]);
```

<a name="inserts"></a>
## 插入

下面的写入方法通过 `db::table` 直接作用于数据库表。如果你在使用模型，请改用 [`create!`、`insert` 和 `upsert`](/rust/docs/models#creating-models)，这样 Laravel 会自动检查列并管理时间戳。

使用 `insert` 配合 `db::values!` 宏向表中插入新行。每个列写成 `column: value` 对；当列名不是合法的 Rust 标识符时，使用带引号的字符串键：

```rust
use laravel::db::{self, values};

db::table("users")
    .insert(values! {
        name: "Taylor",
        email: "taylor@example.com",
        votes: 0,
    })
    .await?;
```

要在单条语句中插入多行，请传入一个数组或 `Vec`，其中每个 `values!` 行都指定相同的列。`insert` 方法返回插入的行数：

```rust
db::table("users")
    .insert([
        values! { name: "Taylor", votes: 0 },
        values! { name: "Abigail", votes: 3 },
    ])
    .await?;
```

当行来自动态集合（如 `Vec`）时，把每个条目映射为 `values!` 并收集到 `Vec` 中：

```rust
let emails = vec!["taylor@example.com", "abigail@example.com", "jess@example.com"];

let rows: Vec<_> = emails
    .iter()
    .map(|email| values! { email: *email, subscribed: true })
    .collect();

db::table("subscribers").insert(rows).await?;
```

由于每个值都作为绑定参数发送，非常大的批量插入可能触及数据库的参数上限（PostgreSQL 和 MySQL 为 65,535，SQLite 为 32,766）。对于大批量导入，请分块迭代（例如 `emails.chunks(1_000)`），并为每个块单独执行一次 `insert`。

如果表有自增 ID，请使用 `insert_get_id` 插入一行并立即取回生成的键，把键列名作为第二个参数传入（在 MySQL 上，这必须是表的自增列）：

```rust
let id = db::table("users").insert_get_id(values! { name: "Taylor" }, "id").await?;
```

要跳过会违反唯一约束的行，请使用 `insert_or_ignore`：

```rust
db::table("users")
    .insert_or_ignore([
        values! { id: 1, email: "taylor@example.com" },
        values! { id: 2, email: "abigail@example.com" },
    ])
    .await?;
```

> [!WARNING]
> `insert_or_ignore` 可能会抑制重复键之外的错误。例如，MySQL 可能用默认值替代无效值并插入该行。当无效输入必须导致写入失败时，请使用 `insert`。

要从另一个查询的结果直接插入行，请使用 `insert_using`。目标列名会按子查询所选列的顺序依次填充：

```rust
let inactive = db::table("users").select(["id", "email"]).filter(col("active").eq(false));

db::table("archived_users").insert_using(["user_id", "email"], inactive).await?;
```

<a name="upserts"></a>
### 更新插入（Upsert）

`upsert` 方法会插入尚不存在的行，并更新已存在的匹配行。第一个参数提供要插入的行，第二个参数列出用于标识已有记录的唯一列，第三个参数列出找到匹配行时要更新的列：

```rust
db::table("flights")
    .upsert(
        [
            values! { departure: "Oakland", destination: "San Diego", price: 99 },
            values! { departure: "Chicago", destination: "New York", price: 150 },
        ],
        ["departure", "destination"],
        ["price"],
    )
    .await?;
```

在 PostgreSQL 和 SQLite 上，标识列必须具有唯一索引。MySQL 和 MariaDB 会忽略标识列清单，并使用表上的每一个主键或唯一索引来检测冲突。

当你需要基于现有行计算更新值，而不是直接替换时，请把 `values!` 作为第三个参数传入，并用 `db::excluded(column)` 引用传入的值。用表名限定现有的列，以便 PostgreSQL 区分它们与传入的值。例如，下面这个 upsert 在路径已存在时递增页面的浏览次数：

```rust
db::table("page_views")
    .upsert(
        values! { path: "/", views: 1 },
        ["path"],
        values! { views: col("page_views.views") + db::excluded("views") },
    )
    .await?;
```

<a name="updates"></a>
## 更新

使用 `update` 配合 `db::values!` 修改匹配查询约束的行。它返回受影响的行数，每个值既可以是字面量，也可以是列表达式：

```rust
db::table("users")
    .filter(col("id").eq(1))
    .update(values! { votes: col("votes") + 1, name: "Taylor" })
    .await?;
```

对于计数器或余额这类数值列的更新，查询构建器提供了 `increment` 和 `decrement`：

```rust
db::table("users").filter(col("id").eq(1)).increment("votes", 5).await?;
```

要在不覆盖文档其余部分的情况下更新 JSON 列中的单个字段，请在列键中使用 `->` 语法。路径上的父键必须已经存在：

```rust
db::table("users").filter(col("id").eq(1)).update(values! { "options->theme": "dark" }).await?;
```

如果你想更新已有记录，或在没有匹配记录时插入它，请使用 `update_or_insert`。第一个 `values!` 参数定义用于定位已有行的属性，第二个参数提供要更新或插入的值：

```rust
db::table("users")
    .update_or_insert(
        values! { email: "taylor@example.com" },
        values! { name: "Taylor", votes: 2 },
    )
    .await?;
```

由于 `update_or_insert` 在写入前会先检查匹配行，两个并发请求可能都会执行插入。当你需要原子性的冲突处理时，请优先使用 [`upsert`](#upserts)。

表级更新和删除不能包含连接、`having`、联合、排序或 limit。如果你需要用这些子句约束写入，请改为通过子查询筛选，例如 `col("id").is_in(db::table(..))`。[模型查询](/rust/docs/models#deleting-models)会自动把查询包进子查询，因此它们直接支持连接、排序和 limit。

<a name="deletes"></a>
## 删除

使用 `delete` 删除匹配查询约束的行，它返回删除的行数。要移除表中的所有行并重置自增计数器，请调用 `truncate`：

```rust
db::table("users").filter(col("votes").lt(10)).delete().await?;

db::table("sessions").truncate().await?;
```

在 PostgreSQL 上，`truncate` 还会清空那些以目标表为外键引用的表。在 SQLite 上，Laravel 会在一个事务中删除行并重置计数器，因此通过 `before_starting_transaction` 注册的守卫都会生效。

<a name="connections-and-transactions"></a>
## 连接与事务

查询默认针对默认数据库连接运行，除非你用 `connection` 选择另一个已配置的连接：

```rust
let signups = db::table("events")
    .connection("reporting")
    .filter(col("kind").eq("signup"))
    .count()
    .await?;
```

在 `db::transaction` 回调内部，该连接上的每次查询构建器调用都会自动在事务中运行，因此所有语句会一起提交或回滚：

```rust
use laravel::db::{self, col, values};

let (from, to, amount) = (1_i64, 2_i64, 25_i64);

db::transaction(async |_| {
    db::table("accounts").filter(col("id").eq(from)).decrement("balance", amount).await?;
    db::table("accounts").filter(col("id").eq(to)).increment("balance", amount).await?;

    db::table("transfers").insert(values! { from_id: from, to_id: to, amount: amount }).await?;

    Ok(())
})
.await?;
```

当连接配置了[读写副本](/rust/docs/database#read-and-write-connections)时，读查询会自动使用副本。要强制某个查询改为从主写入节点读取，请在查询上链式调用 `use_write_connection()`。

<a name="pessimistic-locking"></a>
### 悲观锁

当两个并发请求读取并更新同一行（例如账户余额）时，一次写入可能会悄悄覆盖另一次。在事务内部，你可以用 `lock_for_update`（阻止其他事务修改或锁定所选行，直到你的事务结束）或 `shared_lock`（允许其他读取，但阻止修改）来防止竞态条件：

```rust
use laravel::db::{self, col};
use laravel::numeric::Decimal;

let (id, amount) = (1_i64, Decimal::from(25));

db::transaction(async |_| {
    let balance: Decimal = db::table("accounts")
        .filter(col("id").eq(id))
        .lock_for_update()
        .value("balance")
        .await?
        .or_abort(404)?;

    if balance >= amount {
        db::table("accounts").filter(col("id").eq(id)).decrement("balance", &amount).await?;
    }

    Ok(())
})
.await?;
```

加锁查询始终针对主写入连接运行。SQLite 不支持行级锁，但由于它同一时间只允许一个写入者，你可以用 [`db::transaction_with_attempts`](/rust/docs/database#retrying-concurrency-failures) 安全地重试发生争用的事务。

默认情况下，加锁查询会一直等待，直到冲突的锁被释放。调用 `skip_locked()` 可以略过被其他事务锁定的行，这在多个工作进程从共享表中领取任务时很有用；调用 `no_wait()` 则会在行被锁定时立即失败。在 MySQL 上，这两个方法都需要 MySQL 8.0 或更高版本；在 MariaDB 上，`skip_locked` 需要 MariaDB 10.6 或更高版本：

```rust
let next: Option<i64> = db::table("exports")
    .filter(col("started_at").is_null())
    .order_by("id")
    .skip_locked()
    .value("id")
    .await?;
```

<a name="debugging"></a>
## 调试

要在不执行查询的情况下查看它将发送给数据库的 SQL 和绑定参数，请调用 `to_sql`：

```rust
let sql = db::table("users").filter(col("votes").gt(100)).to_sql()?;

assert_eq!(sql.text(), r#"select * from "users" where "votes" > $1"#); // 在 PostgreSQL 上。
```

每个执行的查询还会被分发给你的[查询监听器](/rust/docs/database#query-diagnostics)。
