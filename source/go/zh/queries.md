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
- [排序、分组、限制与偏移](#ordering-grouping-limit-and-offset)
- [条件子句](#conditional-clauses)
- [连接](#joins)
- [联合](#unions)
- [原生表达式](#raw-expressions)
- [插入](#inserts)
    - [Upsert](#upserts)
- [更新](#updates)
- [删除](#deletes)
- [连接与事务](#connections-and-transactions)
    - [悲观锁](#pessimistic-locking)
- [调试](#debugging)

<a name="introduction"></a>
## 简介

大多数数据库交互归根结底都是读写行：列出最近的文章、统计订单数，或归档不活跃的记录。查询构建器让你以 Go 方法调用的方式构建这些查询，并把行扫描进你自己的结构体。

Laravel 会为你的数据库写出 SQL，把每个值作为参数绑定，并在 PostgreSQL、MySQL、MariaDB 或 SQLite 上运行查询，使用的连接、读副本和事务与[原生查询](/go/docs/database#running-queries)相同。由于[模型](/go/docs/models)构建在查询构建器之上，本页中的读取、更新和删除同样适用于模型查询。

你可以用 `db.Table` 开始一个针对某张表的查询。它返回 `*db.Query`，因此你可以在用 `Get` 之类的方法运行查询之前，把子句链式调用到查询上。例如，这个处理器列出十篇最受欢迎的已发布文章：

```go
// handlers/posts/posts.go
package posts

import (
	"time"

	"go.laravel.com/db"
	"go.laravel.com/web"
)

type Post struct {
	ID          int64      `json:"id"`
	UserID      int64      `json:"user_id"`
	Title       string     `json:"title"`
	Votes       int64      `json:"votes"`
	PublishedAt *time.Time `json:"published_at"`
}

func Index(r *web.Request) *web.Response {
	posts, err := db.Table("posts").
		WhereGt("votes", 100).
		WhereNotNull("published_at").
		OrderByDesc("votes").
		Limit(10).
		Get[Post](r)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(posts)
}
```

如[将行映射到结构体](/go/docs/database#mapping-rows-to-structs)所述，`Get` 返回行的切片，并按名称把列匹配到字段。

查询是普通的 Go 值。每个子句方法都返回一个新的查询，并保持原来的查询不变，因此你可以保存查询、把它传给函数，并运行多次。在你调用接受上下文的方法（例如 `Get`、`Count` 或 `Update`）之前，什么都不会到达数据库。在处理器中，传入请求 `r`。在任务、命令或你自己的函数中，传入它收到的 `context.Context`。查询在上下文携带的数据库上运行，并加入上下文所处的任何[事务](#connections-and-transactions)：

```go
published := db.Table("posts").WhereNotNull("published_at")

total, err := published.Count(ctx)
if err != nil {
	return err
}

posts, err := published.OrderByDesc("votes").Limit(20).Get[Post](ctx)
```

<a name="running-queries"></a>
## 运行查询

<a name="retrieving-rows"></a>
### 获取行

以下每个方法都会运行查询，并把读取到的内容扫描进你在方括号中指定的类型：

| 方法 | 返回 |
| --- | --- |
| `Get[T](ctx)` | 所有行，类型为 `[]T` |
| `First[T](ctx)` | 第一行，类型为 `T`。没有行时返回 `*db.NotFoundError` |
| `Find[T](ctx, id)` | `id` 列等于 `id` 的行，类型为 `T`。没有行时返回 `*db.NotFoundError` |
| `Sole[T](ctx)` | 唯一匹配的行，类型为 `T`。没有行时返回 `*db.NotFoundError`，有多行时返回 `*db.MultipleRowsError` |
| `Value[V](ctx, column)` | 第一行的某一列。没有行时返回 `*db.NotFoundError` |
| `Pluck[V](ctx, column)` | 每一行的某一列，类型为 `[]V` |
| `Exists(ctx)` | 是否有任何行匹配 |

例如，你可以读取用户的电子邮件地址，或精选文章的标题：

```go
email, err := db.Table("users").WhereEq("name", "Taylor").Value[string](ctx, "email")

titles, err := db.Table("posts").WhereEq("featured", true).Pluck[string](ctx, "title")
```

对于可能为 `NULL` 的列，请读取指针，例如 `Value[*string]`，它在 `NULL` 时为 `nil`。（当扫描到已有的指针时，`GetInto`、`FirstInto`、`FindInto` 和 `SoleInto` 接受指针作为目标。）

`*db.NotFoundError` 会以 `404` 响应，因此显示单条记录的处理器把错误传给 `web.Fail` 即可，无需自己检查。请给 `Find` 传入来自 `r.PathInt` 的整数，而不是 `r.PathValue` 的字符串，因为 PostgreSQL 会拒绝把 `hello` 这样的文本用于整数列，请求会以 `500` 而不是 `404` 失败：

```go
func Show(r *web.Request) *web.Response {
	id, err := r.PathInt("post")
	if err != nil {
		return web.Fail(err)
	}

	post, err := db.Table("posts").Find[Post](r, id)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(post)
}
```

<a name="aggregates"></a>
### 聚合

`Count` 和 `CountDistinct` 返回 `int`。`Sum`、`Avg`、`Min` 和 `Max` 以方括号中的类型返回列的聚合值：

```go
users, err := db.Table("users").Count(ctx)

votes, err := db.Table("posts").WhereEq("user_id", 42).Sum[int64](ctx, "votes")

rating, err := db.Table("reviews").Avg[*float64](ctx, "stars")

buyers, err := db.Table("orders").WhereMonth("created_at", "=", 11).CountDistinct(ctx, "user_id")
```

没有行匹配时，`Sum` 返回 `0`，但 `Avg`、`Min` 和 `Max` 会读取 `NULL`。如果查询可能匹配不到任何行，请从这些方法读取指针，例如 `Max[*int64]`，它在 `NULL` 时为 `nil`。

把 `decimal` 列（例如订单总额）求和到 [`numeric.Decimal`](/go/docs/database#dates-times-and-decimals) 中，它会保留 `float64` 会舍入掉的每一位：

```go
import "go.laravel.com/numeric"

revenue, err := db.Table("orders").WhereEq("status", "paid").Sum[numeric.Decimal](ctx, "total")
```

<a name="chunking-and-streaming"></a>
### 分块与流式处理

当你需要处理数千行时，你不会希望它们一次全部载入内存。`ChunkByID` 返回一个迭代器，它按键列（整数列）排序，每次产出一页行。每一页都从上一页最后一个键之后开始，因此循环可以更新或删除它读取的行。请在方括号中给出行的类型：

```go
type User struct {
	ID    int64
	Email string
}

inactive := db.Table("users").WhereEq("active", false)

for users, err := range inactive.ChunkByID[User](ctx, 100, "id") {
	if err != nil {
		return err
	}

	ids := make([]int64, len(users))
	for i, user := range users {
		ids[i] = user.ID
	}

	_, err = db.Table("users").
		WhereIn("id", ids).
		Update(ctx, db.Values{"archived": true})
	if err != nil {
		return err
	}
}
```

要从高到低遍历键，请使用 `ChunkByIDDesc`。`LazyByID` 和 `LazyByIDDesc` 接受相同的参数并一次产出一行，但仍然一次查询一页：

```go
for user, err := range db.Table("users").LazyByIDDesc[User](ctx, 500, "id") {
	if err != nil {
		return err
	}

	fmt.Println(user.ID, user.Email)
}
```

`Chunk(ctx, size)` 改为使用 limit 和 offset 分页，因此查询需要 `OrderBy`。只有当循环不会改变匹配的行时才使用它。`Cursor` 流式读取单个查询的每一行，并在循环结束前一直持有其连接。在事务中，游标循环内的查询会以 `db.ErrCursorOpen` 失败，因此当循环需要写入时，请先用 `Get` 读取这些行。

<a name="select-statements"></a>
## Select 语句

你可能并不总是想从数据库表中选择每一列。使用 `Select` 指定你需要的列，包括可选的 `as` 别名，并用 `Distinct` 只返回唯一的行。每次调用 `Select` 都会追加到查询已读取的列中：

```go
type author struct {
	ID     int64
	Author string
}
authors, err := db.Table("users").Select("id", "users.name as author").Get[author](ctx)

roles, err := db.Table("users").Distinct().Pluck[string](ctx, "role")
```

Laravel 会为你传给 `Select` 的每个名称加引号，因此 `Select("count(*)")` 会读取一个名为 `count(*)` 的列。要选择表达式，请使用 `SelectRaw`：

```go
type userTotal struct {
	UserID        int64
	LifetimeTotal int64
}
totals, err := db.Table("orders").
	Select("user_id").
	SelectRaw("sum(total) as lifetime_total").
	GroupBy("user_id").
	Get[userTotal](ctx)
```

> [!WARNING]
> 尽管 Laravel 会给每个表和列名加引号以防 SQL 注入，但把不受信任的请求输入作为列名传入仍可能暴露用户不应读取或排序的列。在把用户提供的列名传给查询之前，请始终对照明确的允许列表进行验证。

<a name="conditions"></a>
## 条件

<a name="comparing-columns-and-values"></a>
### 比较列与值

常见比较请使用运算符辅助方法，或在你想要显式传入运算符时使用 `Where`：

```go
db.Table("users").WhereEq("active", true).WhereGe("votes", 100)

db.Table("users").Where("votes", ">=", 100)
```

| 辅助方法 | `Or` 辅助方法 | 运算符 | SQL |
| --- | --- | --- | --- |
| `WhereEq(column, value)` | `OrWhereEq` | `=` | `=` |
| `WhereNe(column, value)` | `OrWhereNe` | `<>`、`!=` | `<>` |
| `WhereLt(column, value)` | `OrWhereLt` | `<` | `<` |
| `WhereLe(column, value)` | `OrWhereLe` | `<=` | `<=` |
| `WhereGt(column, value)` | `OrWhereGt` | `>` | `>` |
| `WhereGe(column, value)` | `OrWhereGe` | `>=` | `>=` |
| `Where(column, "like", value)` | `OrWhere` | `like`、`not like` | `like`、`not like` |

使用其他任何运算符的查询在运行时都会失败，因此来自变量的运算符无法注入 SQL。

`Where` 的值始终是绑定参数，因此其中的字符串永远不会被当作列名读取。要比较同一行的两列，例如创建后又被编辑过的文章，请使用 `WhereColumn`：

```go
db.Table("posts").WhereColumn("updated_at", ">", "created_at")
```

`like` 运算符在 MySQL 和 SQLite 上忽略大小写，但在 PostgreSQL 上不忽略，在 PostgreSQL 上 `T%` 不匹配 `taylor`。要在每个数据库上行为一致，请使用 `WhereLike`，它的最后一个参数说明是否区分大小写。搜索框通常忽略大小写，而优惠码可能不忽略，因此 `SUMMER25` 和 `summer25` 是不同的代码：

```go
db.Table("users").WhereLike("name", "%taylor%", false)
db.Table("coupons").WhereLike("code", "SUMMER%", true)
```

`WhereNotLike` 接受相同的参数，并保留不匹配的行。`OrWhereLike` 和 `OrWhereNotLike` 用 `or` 连接它们的条件。

`WhereNull` 检查 `NULL`，`WhereNotNull` 检查 `IS NOT NULL`。与 `nil` 比较，例如 `Where("deleted_at", "=", nil)`，也会写出 `is null`：

```go
db.Table("users").WhereNotNull("email_verified_at")
```

在 SQL 中，`Where("team_id", "<>", 2)` 会排除 `team_id` 为 `NULL` 的行。当你希望包含这些行时，请使用 `WhereDistinctFrom`，它把 `NULL` 视为独立的值。`WhereNotDistinctFrom` 是它的反面，是一种 `NULL` 匹配 `NULL` 的相等比较：

```go
var teamID *int64 // 没有团队的用户的值为 nil

db.Table("users").WhereDistinctFrom("team_id", 2)
db.Table("users").WhereNotDistinctFrom("team_id", teamID)
```

对于没有对应方法的数据库特定运算符，例如 PostgreSQL 的正则运算符（`~*`），请用 [`WhereRaw`](#raw-expressions) 编写条件：

```go
db.Table("users").WhereRaw("email ~* ?", pattern)
```

<a name="combining-conditions"></a>
### 组合条件

每个 `Where` 添加一个用 `and` 连接的条件，`OrWhere` 添加一个用 `or` 连接的条件。它们按 SQL 的方式分组，其中 `and` 先于 `or`，因此 `Where(a).OrWhere(b).Where(c)` 会按 `a or (b and c)` 求值。要自己分组条件，请给 `WhereGroup` 传入一个函数，它会把该函数添加的条件包裹在括号中：

```go
posts := db.Table("posts").
	WhereNotNull("published_at").
	WhereGroup(func(q *db.Query) *db.Query {
		return q.WhereEq("featured", true).OrWhereGe("votes", 50)
	})
```

```sql
select * from "posts" where "published_at" is not null and ("featured" = $1 or "votes" >= $2)
```

`OrWhereGroup` 用 `or` 连接它的分组。当查询除了 `OrWhere` 之外还有其他条件时，请把 `OrWhere` 放进一个分组，这样共享函数稍后添加的条件仍然适用于每一行。

<a name="lists-and-ranges"></a>
### 列表与范围

`WhereIn` 保留值在切片中的行，`WhereNotIn` 保留值不在其中的行。空切片在 `WhereIn` 中不匹配任何行，在 `WhereNotIn` 中匹配所有行：

```go
ids := []int64{3, 7, 42}

db.Table("users").WhereIn("id", ids)
db.Table("posts").WhereNotIn("status", []string{"draft", "archived"})
```

`WhereBetween` 保留值在包含端点的范围内的行：

```go
db.Table("users").WhereBetween("votes", 1, 100)
```

<a name="subqueries-and-exists"></a>
### 子查询与 exists

你可以把另一个查询传给 `WhereIn` 和 `WhereNotIn`，以根据子查询的结果过滤，或作为 `Where` 中的值与子查询的单个值比较。用 `db.Table` 构建子查询，并省略运行它的方法：

```go
following := db.Table("follows").Select("followed_id").WhereEq("follower_id", 42)

feed := db.Table("posts").WhereIn("user_id", following)

largest := db.Table("orders").SelectRaw("max(total)")

biggestOrders := db.Table("orders").WhereEq("total", largest)
```

当你想把子查询放在比较的左侧时，请使用 `WhereSub`。子查询通过表名和 `WhereColumn` 引用外层查询的列。例如，这个查询检索所有套餐名为 `"Pro"` 的用户：

```go
plan := db.Table("plans").Select("name").WhereColumn("plans.id", "=", "users.plan_id")

proUsers := db.Table("users").WhereSub(plan, "=", "Pro")
```

要把子查询的值作为列选择，请使用带别名的 `SelectSub`。例如，这个查询选择每个用户的名字及其文章总数，命名为 `posts_count`：

```go
posts := db.Table("posts").SelectRaw("count(*)").WhereColumn("posts.user_id", "=", "users.id")

type author struct {
	Name       string
	PostsCount int64
}
authors, err := db.Table("users").Select("name").SelectSub(posts, "posts_count").Get[author](ctx)
```

要按子查询的值排序行，请使用 `OrderBySub` 或 `OrderBySubDesc`。例如，这个查询按最近登录时间列出用户，最后登录的用户排在最前：

```go
lastLogin := db.Table("logins").
	SelectRaw("max(created_at)").
	WhereColumn("logins.user_id", "=", "users.id")

users := db.Table("users").OrderBySubDesc(lastLogin)
```

`WhereExists` 匹配子查询至少返回一行的行，`WhereNotExists` 匹配其余的行。例如，这个查询检索所有至少下过一笔订单的用户：

```go
orders := db.Table("orders").WhereColumn("orders.user_id", "=", "users.id")

customers := db.Table("users").WhereExists(orders)
```

<a name="json-columns"></a>
### JSON 列

在列名中使用 `->` 读取 JSON 列内部，使用 `[n]` 读取数组元素。带路径的列可用于 `Where`、`WhereIn`、`WhereNull`、`Select`、`OrderBy`、`GroupBy` 以及各聚合方法：

```go
db.Table("users").WhereEq("options->language", "en")
db.Table("users").WhereEq("options->languages[0]", "en")
db.Table("users").WhereEq("options->notifications->mentions", true)
```

请按文档中值的类型进行比较：JSON 数字用数字，JSON 字符串用字符串。在 SQLite 上，`WhereEq("options->size", "3")` 不匹配 `{"size": 3}`。

你也可以查询 JSON 数组和对象键。`WhereJSONContains` 保留数组包含某个值或切片中所有值的行，`WhereJSONDoesntContain` 保留其余的行。`WhereJSONContainsKey` 保留文档包含某个键的行（即使该键的值为 `null`），`WhereJSONDoesntContainKey` 保留其余的行。`WhereJSONLength` 比较数组的长度：

```go
db.Table("users").WhereJSONContains("options->languages", "en")
db.Table("users").WhereJSONContains("options->languages", []string{"en", "de"})
db.Table("users").WhereJSONDoesntContainKey("options->theme")
db.Table("users").WhereJSONLength("options->languages", ">", 1)
```

被选中的 JSON 路径在包含文本时会扫描进 `string`。要把该路径扫描进结构体字段，请给它一个与字段匹配的别名：

```go
type userLanguage struct {
	Name     string
	Language string
}
users, err := db.Table("users").Select("name", "options->language as language").Get[userLanguage](ctx)
```

<a name="dates"></a>
### 日期

你可以使用 `WhereDate`、`WhereTime`、`WhereYear`、`WhereMonth` 或 `WhereDay` 比较日期时间列的一部分。`WhereDate` 和 `WhereTime` 接受文本或 `time.Time`：

```go
db.Table("orders").WhereDate("created_at", "=", "2026-10-31")
db.Table("orders").WhereYear("created_at", "=", 2026)
```

这些子句会把列包裹在函数中，因此数据库无法使用该列上的索引。在大表上，请改用范围比较该列，例如 `WhereBetween("created_at", start, end)`。

许多日期条件与当前时间比较，例如已逾期的发票或今天下的订单。`WherePast` 和 `WhereFuture` 把列与现在比较。`WhereToday`、`WhereBeforeToday` 和 `WhereAfterToday` 把它与今天的日期比较：

```go
db.Table("invoices").WherePast("due_at").WhereNull("paid_at")
db.Table("orders").WhereToday("created_at")
db.Table("events").WhereAfterToday("starts_at")
```

要包含当前时刻，请使用 `WhereNowOrPast`、`WhereNowOrFuture`、`WhereTodayOrBefore` 或 `WhereTodayOrAfter`。日期列值为 `NULL` 的行不匹配这些条件中的任何一个。

这些条件在查询运行时从上下文读取 Laravel 以 UTC 表示的时钟。当你需要特定用户时区中的「今天」时，请查询他们当天开始与结束之间的范围：

```go
chicago, err := time.LoadLocation("America/Chicago")
if err != nil {
	return err
}

start := date.TodayIn(ctx, chicago).In(chicago)
end := start.AddDate(0, 0, 1)

db.Table("orders").WhereGe("created_at", start).WhereLt("created_at", end)
```

<a name="full-text-search"></a>
### 全文搜索

在大文本列上，`like` 条件会变慢，而且无法对匹配结果排序。对于文章或帖子上的搜索框，请改用全文搜索。`db.FullText` 描述一种搜索，它匹配那些列以单词（而不是精确子串）形式包含搜索词的行。它可在 PostgreSQL、MySQL 和 MariaDB 上运行。用 `WhereFullText` 按搜索过滤不会对结果排序，因此如果你希望最相关的结果排在前面，请把同一个搜索传给 `OrderByRelevance`：

```go
func Search(r *web.Request) *web.Response {
	var params struct {
		Q string `json:"q"`
	}
	if err := r.QueryInto(&params); err != nil {
		return web.Fail(err)
	}

	search := db.FullText{Columns: []string{"title", "body"}, Terms: params.Q}

	posts, err := db.Table("posts").
		WhereFullText(search).
		OrderByRelevance(search).
		Limit(10).
		Get[Post](r)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(posts)
}
```

这些列需要在被搜索的列上恰好有一个全文索引。请在迁移中用 [`table.FullText`](/go/docs/schema#creating-indexes) 创建它，例如 `table.FullText("title", "body")`。

你可以用 `db.FullText` 的 `Mode` 字段自定义数据库解析搜索词的方式，并用它的 `Language` 字段设置 PostgreSQL 的文本搜索配置，除非你设置其他值，否则为 `english`：

```go
search := db.FullText{
	Columns:  []string{"title", "body"},
	Terms:    `"query builder" -legacy`,
	Mode:     db.WebSearch,
	Language: "english",
}
```

| 模式 | 数据库 | 说明 |
| --- | --- | --- |
| `db.NaturalLanguage` | PostgreSQL、MySQL、MariaDB | 默认值。PostgreSQL 匹配包含所有单词的行，而 MySQL 和 MariaDB 匹配包含其中任一单词的行 |
| `db.WebSearch` | PostgreSQL | 搜索引擎语法：引号表示短语，`or`，以及 `-` 排除单词 |
| `db.Phrase` | PostgreSQL | 按顺序匹配相邻的单词 |
| `db.Boolean` | MySQL、MariaDB | 布尔模式：`+` 在必需单词之前，`-` 在排除单词之前，`*` 在前缀之后 |
| `db.Expanded` | MySQL、MariaDB | 用最佳匹配中的单词扩展搜索 |

使用其他数据库模式的查询在运行时会失败。PostgreSQL 会提取词干，因此 "running" 能找到 "run"。MySQL 不会，因此在 `db.Boolean` 模式下搜索 `run*` 以匹配单词开头。

MySQL 和 MariaDB 无法搜索尚未提交的行，而测试的行永远不会提交，因此插入所搜索行的测试会一无所获。请把它们插入测试用 [`laraveltest.SeedOnce`](/go/docs/testing#seeding-the-database) 运行的填充器中，该填充器的行会被提交。

> [!WARNING]
> `db.Boolean` 模式在 `taylor@example.com` 或 `C++` 这样的普通输入上会以语法错误失败。只把它用于应用自己写入的搜索词。对于来自搜索框的文本，请在 MySQL 上使用默认模式，或在 PostgreSQL 上使用 `db.WebSearch`。

<a name="vector-similarity"></a>
### 向量相似度

向量搜索按含义而不是精确单词匹配来查找行。为每一行存储一个向量嵌入，例如 AI 模型返回的嵌入，然后查询最接近目标嵌入的行。向量查询可在带 [pgvector](https://github.com/pgvector/pgvector) 扩展的 PostgreSQL 上以及 MariaDB 11.7 或更高版本上运行。请用 [`table.Vector`](/go/docs/schema#vector-columns) 创建该列。

要存储嵌入，请把它包裹在 `db.Vector` 中，后者是 `[]float32`：

```go
// 你的 AI 提供方为该文档文本返回的嵌入……
embedding := []float32{0.12, -0.53, 0.88}

err := db.Table("documents").Insert(ctx, db.Values{
	"title":     "Napa Valley wineries",
	"embedding": db.Vector(embedding),
})
```

`WhereVectorSimilarTo(column, embedding, minSimilarity)` 过滤出与嵌入的相似度至少为 `minSimilarity` 的行，并把最接近的匹配排在前面。相似度分数范围为 0 到 1，其中 1 表示完全匹配：

```go
type Document struct {
	ID        int64     `json:"id"`
	Title     string    `json:"title"`
	Embedding db.Vector `json:"-"`
}

documents, err := db.Table("documents").
	WhereVectorSimilarTo("embedding", embedding, 0.4).
	Limit(10).
	Get[Document](ctx)
```

你用于搜索的嵌入必须与列具有相同的维度数。要找出最接近的行而不论其相似度如何，例如与读者正在查看的文档最接近的五篇文档，请使用 `OrderByVectorDistance("embedding", document.Embedding)` 并加上限制。存储的向量会扫描进 `db.Vector` 字段，你可以原样传给这两个方法中的任意一个。

<a name="ordering-grouping-limit-and-offset"></a>
## 排序、分组、限制与偏移

`OrderBy` 按列升序排序查询结果，`OrderByDesc` 按降序排序。你可以链式调用多次以按多列排序：

```go
db.Table("users").OrderByDesc("created_at").OrderBy("name")
```

`Latest` 和 `Oldest` 按日期列排序，最新或最旧优先，这涵盖了大多数信息流和活动日志：

```go
db.Table("logins").Latest("created_at").Limit(10)
```

请按不可能为 `NULL` 的列排序，例如 `created_at`，因为各数据库对 `NULL` 的位置没有一致约定。

要按你选择的顺序根据一组值排序行，例如按支持团队处理工单的顺序排列工单状态，请使用 `InOrderOf`。值不在列表中的行排在最后：

```go
db.Table("tickets").InOrderOf("status", "escalated", "open", "pending").OrderBy("id")
```

你可以使用 `InRandomOrder` 以随机顺序排序行。要移除你复用查询中的排序（例如共享的信息流查询），请调用 `Reorder`，之后的 `OrderBy` 调用会开始新的排序：

```go
quote, err := db.Table("quotes").InRandomOrder().Value[string](ctx, "body")

newest := db.Table("posts").Latest("created_at")
byTitle := newest.Reorder().OrderBy("title")
```

要从请求中获取排序方向，例如 `?direction=desc`，请用 `db.ParseDirection` 解析它并传给 `OrderByDirection`。它接受任意大小写的 `asc` 和 `desc`，其他任何值都会成为以 `400` 响应的错误：

```go
var params struct {
	Direction string `json:"direction"`
}
if err := r.QueryInto(&params); err != nil {
	return web.Fail(err)
}

direction, err := db.ParseDirection(cmp.Or(params.Direction, "asc"))
if err != nil {
	return web.Fail(err)
}

posts := db.Table("posts").OrderByDirection("title", direction)
```

`GroupBy` 和 `Having` 方法对查询结果分组并过滤得到的组。请在 `Having` 中重复聚合表达式，而不是引用它的别名，因为 PostgreSQL 不允许在 `having` 子句中使用列别名。`OrHaving` 用 `or` 连接条件，`HavingRaw` 接受任何其他表达式：

```go
type authorCount struct {
	UserID int64
	Posts  int64
}
authors, err := db.Table("posts").
	Select("user_id").
	SelectRaw("count(*) as posts").
	GroupBy("user_id").
	Having("count(*)", ">", 10).
	Get[authorCount](ctx)
```

你可以使用 `Limit` 和 `Offset` 限制返回的行数或跳过给定数量的行。`ForPage(page, perPage)` 方法使用从 1 开始的页码同时设置两者：

```go
db.Table("users").OrderBy("id").ForPage(3, 15) // limit 15 offset 30
```

列出文章的页面通常会显示每篇文章最新的评论。`Limit(3)` 只会给你总共三条评论，因此请加上 `LimitPer("post_id")` 把限制应用到每篇文章的评论上。当你通过模型关联加载评论时，带限制的[受限预加载](/go/docs/model-relationships#constraining-eager-loads)会为你完成这件事：

```go
newest := db.Table("comments").
	WhereIn("post_id", postIDs).
	Latest("created_at").
	Limit(3).
	LimitPer("post_id")
```

要从请求读取当前页并自动生成分页链接，请改用 `Paginate`。要了解更多，请查看[分页](/go/docs/pagination)指南。

<a name="conditional-clauses"></a>
## 条件子句

有时你可能希望查询子句只在满足条件时才应用，例如根据传入请求的可选参数进行过滤。`When` 只在条件为真时应用函数中的子句。例如，这个处理器按查询字符串中的任意过滤条件搜索文章，当请求没有任何过滤条件时列出每篇文章：

```go
func Search(r *web.Request) *web.Response {
	var filters struct {
		Title  string `json:"title"`
		Author int    `json:"author"`
	}
	if err := r.QueryInto(&filters); err != nil {
		return web.Fail(err)
	}

	posts, err := db.Table("posts").
		When(filters.Title != "", func(q *db.Query) *db.Query {
			return q.WhereLike("title", "%"+filters.Title+"%", false)
		}).
		When(filters.Author != 0, func(q *db.Query) *db.Query {
			return q.WhereEq("user_id", filters.Author)
		}).
		Latest("created_at").
		Get[Post](r)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(posts)
}
```

当多个查询共享相同的约束时，请把它们提取到一个接受并返回 `*db.Query` 的函数中，并用 `Scope` 应用：

```go
func published(q *db.Query) *db.Query {
	return q.WhereEq("status", "published").WhereNotNull("published_at")
}

posts := db.Table("posts").Scope(published).Latest("published_at").Limit(10)
count, err := db.Table("posts").Scope(published).WhereEq("user_id", 42).Count(ctx)
```

<a name="joins"></a>
## 连接

你可以使用 `Join`、`LeftJoin` 和 `RightJoin` 把其他表连接到查询中。每个方法接受一个表名（可以带别名）和两个用运算符比较的列。在连接查询中，请用表名限定每个列，如 `o.id`，并把左连接的列扫描进指针字段，因为当没有行匹配时它们为 `NULL`：

```go
type orderLine struct {
	ID       int64
	Email    string
	Refunded *int64
}
lines, err := db.Table("orders as o").
	Join("users as u", "u.id", "=", "o.user_id").
	LeftJoin("refunds as r", "r.order_id", "=", "o.id").
	Select("o.id", "u.email", "r.amount as refunded").
	Get[orderLine](ctx)
```

当连接需要多个条件时，例如只连接已批准的退款，请使用 `JoinOn`、`LeftJoinOn` 或 `RightJoinOn`。你传入的函数会添加连接条件，列使用 `WhereColumn`，值使用其他 `Where` 方法：

```go
refunds := db.Table("orders as o").
	LeftJoinOn("refunds as r", func(q *db.Query) *db.Query {
		return q.WhereColumn("r.order_id", "=", "o.id").WhereEq("r.status", "approved")
	}).
	Select("o.id", "r.amount as refunded")
```

要得到没有连接条件的笛卡尔积，请使用 `CrossJoin`：

```go
variants := db.Table("sizes").CrossJoin("colors")
```

你也可以用 `JoinSub` 或 `LeftJoinSub` 连接子查询，并给它一个别名。例如，这个查询把每个用户与他们最近一篇文章的时间戳连接起来：

```go
latest := db.Table("posts").
	Select("user_id").
	SelectRaw("max(created_at) as last_posted_at").
	GroupBy("user_id")

authors := db.Table("users").
	JoinSub(latest, "latest", "latest.user_id", "=", "users.id").
	Select("users.name", "latest.last_posted_at")
```

你也可以把子查询和别名传给 `db.TableSub`，直接从派生表查询，例如找出总消费超过 1,000 的客户：

```go
totals := db.Table("orders").Select("user_id").SelectRaw("sum(total) as spent").GroupBy("user_id")

bigSpenders, err := db.TableSub(totals, "totals").WhereGt("spent", 1000).Pluck[int64](ctx, "user_id")
```

<a name="unions"></a>
## 联合

你可以使用 `Union`（会移除重复行）或 `UnionAll`（保留所有行）合并两个或更多查询的结果。这些查询必须选择相同数量的列。第一个查询的排序、限制和偏移会应用到合并后的结果集，`Count`、`Exists` 和[分页器](/go/docs/pagination)会统计合并后的行：

```go
noFirstName := db.Table("users").Select("id", "email").WhereNull("first_name")

type userEmail struct {
	ID    int64
	Email string
}
users, err := db.Table("users").
	Select("id", "email").
	WhereNull("last_name").
	Union(noFirstName).
	OrderBy("id").
	Get[userEmail](ctx)
```

<a name="raw-expressions"></a>
## 原生表达式

有时你可能需要插入查询构建器没有直接建模的 SQL 表达式，例如窗口函数或自定义算术。原生方法会把你的 SQL 嵌入查询，并为每个 `?` 绑定一个值，就像[原生查询](/go/docs/database#binding-values)那样。要绑定列表，请用 [`db.In`](/go/docs/database#binding-values) 传入：

| 方法 | 添加 |
| --- | --- |
| `SelectRaw(sql, args...)` | 一个选中的列 |
| `WhereRaw(sql, args...)`、`OrWhereRaw(sql, args...)` | 一个条件，放在括号中 |
| `HavingRaw(sql, args...)` | 一个针对分组的条件 |
| `OrderByRaw(sql, args...)` | 一个排序 |

```go
multiplier, minimum := 1.5, 1000
seasons := []int{2025, 2026}

type rankedPlayer struct {
	Name     string
	Position int64
}
ranked, err := db.Table("players").
	Select("name").
	SelectRaw("rank() over (order by score desc) as position").
	WhereRaw("score * ? > ?", multiplier, minimum).
	WhereRaw("season in (?)", db.In(seasons)).
	OrderByRaw("score * ? desc", multiplier).
	Get[rankedPlayer](ctx)
```

要在值的位置使用表达式，例如找出反对票数不到赞成票数一半的文章，请把它包裹在 `db.Raw` 中。`db.Raw` 可以作为 `Where` 中的值、插入或更新中的值：

```go
db.Table("posts").WhereGt("votes", db.Raw("downvotes * ?", 2))
```

> [!WARNING]
> Laravel 会把原生表达式的 SQL 原样嵌入查询。请通过 `?` 的参数传入输入，绝不要用用户输入构建 SQL 字符串。

<a name="inserts"></a>
## 插入

下面的写入方法通过 `db.Table` 直接操作数据库表。如果你在使用模型，请改用 [`model.Create`](/go/docs/models#creating-models)，这样 Laravel 会替你设置模型的时间戳。查询构建器不会设置 `created_at` 之类的时间戳列，因此请自行包含它们。

使用 `Insert` 和从列名映射到值的 `db.Values` 把新行插入表中：

```go
err := db.Table("users").Insert(ctx, db.Values{
	"name":  "Taylor",
	"email": "taylor@example.com",
	"votes": 0,
})
```

要在单条语句中插入多行，请传入多个指定相同列的 `db.Values`。当这些行来自切片时，用 `...` 传入：

```go
emails := []string{"taylor@example.com", "abigail@example.com", "jess@example.com"}

rows := make([]db.Values, len(emails))
for i, email := range emails {
	rows[i] = db.Values{"email": email, "subscribed": true}
}

err := db.Table("subscribers").Insert(ctx, rows...)
```

由于每个值都作为绑定参数发送，非常大的批量插入可能触及数据库的参数上限。对于大型导入，请把行分成块，例如用 `slices.Chunk(rows, 1000)`，并为每块运行单独的 `Insert`。

如果表有自增 ID，请使用 `InsertGetID` 插入一行并取回生成的 `id`，例如用于重定向到新行的页面。在 MySQL 和 MariaDB 上，`id` 必须是表的自增列：

```go
func Store(r *web.Request) *web.Response {
	var form struct {
		Title string `json:"title"`
	}
	if err := r.BindInto(&form); err != nil {
		return web.Fail(err)
	}

	now := date.Now(r)

	id, err := db.Table("posts").InsertGetID(r, db.Values{
		"title":      form.Title,
		"created_at": now,
		"updated_at": now,
	})
	if err != nil {
		return web.Fail(err)
	}

	return web.RedirectRoute("posts.show", "post", id)
}
```

在你的应用中，请在插入之前[验证](/go/docs/validation)输入。

要静默跳过会违反唯一索引的行，请使用 `InsertOrIgnore`。它返回插入了多少行：

```go
inserted, err := db.Table("users").InsertOrIgnore(ctx,
	db.Values{"id": 1, "email": "taylor@example.com"},
	db.Values{"id": 2, "email": "abigail@example.com"},
)
```

要直接插入另一个查询的结果，请使用 `InsertUsing`。它按子查询所选列的顺序填充你指定的列，并返回插入了多少行：

```go
inactive := db.Table("users").Select("id", "email").WhereEq("active", false)

archived, err := db.Table("archived_users").InsertUsing(ctx, []string{"user_id", "email"}, inactive)
```

<a name="upserts"></a>
### Upsert

`Upsert` 方法插入尚不存在的行，并更新已存在的匹配行。上下文之后的第一个参数提供要插入的行，第二个列出标识现有记录的唯一列，第三个列出找到匹配行时要更新的列：

```go
_, err := db.Table("flights").Upsert(ctx,
	[]db.Values{
		{"departure": "Oakland", "destination": "San Diego", "price": 99},
		{"departure": "Chicago", "destination": "New York", "price": 150},
	},
	[]string{"departure", "destination"},
	[]string{"price"},
)
```

用于标识的列必须有唯一索引。把 `nil` 作为最后一个参数传入可更新所有不属于这些标识列的列。

当你需要根据现有行计算更新值而不是直接替换它们时，请使用 `UpsertSet`，它接收要设置的值而不是列列表，并用 `db.Excluded(column)` 引用传入的值。请用表名限定现有列，以便 PostgreSQL 区分它们与传入值。例如，这个 upsert 在路径已存在时递增页面的浏览次数：

```go
_, err := db.Table("page_views").UpsertSet(ctx,
	[]db.Values{{"path": "/", "views": 1}},
	[]string{"path"},
	db.Values{"views": db.Raw("page_views.views + ?", db.Excluded("views"))},
)
```

<a name="updates"></a>
## 更新

使用 `Update` 和 `db.Values` 修改匹配查询约束的行。它返回匹配的行数，每个值可以是 Go 值、`db.Raw` 表达式或 [`validation.Sometimes`](/go/docs/validation#fields-a-request-may-leave-out) 字段（存在时写入该值，不存在时省略该列）：

```go
_, err := db.Table("users").
	WhereEq("id", 1).
	Update(ctx, db.Values{"votes": db.Raw("votes + ?", 1), "name": "Taylor"})
```

要更新计数器或余额之类的数值列，查询构建器提供了 `Increment` 和 `Decrement`。对于金额和其他精确数值，请传入 `numeric.Decimal`：

```go
_, err := db.Table("users").WhereEq("id", 1).Increment(ctx, "votes", 5)

_, err = db.Table("accounts").WhereEq("id", 42).Decrement(ctx, "balance", numeric.MustParse("25.00"))
```

要在不覆盖 JSON 列其余内容的情况下更新其中的单个字段，请在列键中使用 `->` 语法：

```go
_, err := db.Table("users").WhereEq("id", 1).Update(ctx, db.Values{"options->theme": "dark"})
```

如果你想更新已有记录，或在没有匹配记录时插入它，请使用 `UpdateOrInsert`。第一个 `db.Values` 参数定义用于定位现有行的属性，第二个提供要更新或插入的值：

```go
err := db.Table("users").UpdateOrInsert(ctx,
	db.Values{"email": "taylor@example.com"},
	db.Values{"name": "Taylor", "votes": 2},
)
```

由于 `UpdateOrInsert` 在写入之前检查匹配行，两个并发请求可能都会插入。当你需要原子化的冲突处理时，请优先使用 [`Upsert`](#upserts)。

表级更新和删除不能包含连接、分组、排序或限制，如果包含则会返回错误。如果你需要用这些子句约束写入，请改为通过子查询过滤，例如 `WhereIn("id", db.Table(...))`。

<a name="deletes"></a>
## 删除

使用 `Delete` 删除匹配查询约束的行。它返回删除的行数。要删除表中的所有行并重置其自增计数器，请调用 `Truncate`：

```go
_, err := db.Table("users").WhereLt("votes", 10).Delete(ctx)

err = db.Table("sessions").Truncate(ctx)
```

在 PostgreSQL 和 MySQL 上，`Truncate` 对另一张表的外键所引用的表会失败，因此请改用 `Delete` 清空这样的表。

<a name="connections-and-transactions"></a>
## 连接与事务

查询在默认数据库连接上运行，除非上下文选择了另一个已配置的连接。使用 `db.Connection` 获取一个上下文，其查询在指定名称的连接上运行：

```go
reporting := db.Connection(ctx, "reporting")

signups, err := db.Table("events").WhereEq("kind", "signup").Count(reporting)
```

在 `db.Transaction` 函数内部，你用函数上下文运行的每个查询都在事务内运行，因此所有语句会一起提交或回滚：

```go
func Transfer(ctx context.Context, from, to, amount int64) error {
	return db.Transaction(ctx, func(ctx context.Context) error {
		_, err := db.Table("accounts").
			WhereEq("id", from).
			Decrement(ctx, "balance", amount)
		if err != nil {
			return err
		}

		_, err = db.Table("accounts").
			WhereEq("id", to).
			Increment(ctx, "balance", amount)
		if err != nil {
			return err
		}

		return db.Table("transfers").Insert(ctx, db.Values{
			"from_id": from,
			"to_id":   to,
			"amount":  amount,
		})
	})
}
```

当连接配置了[读写连接](/go/docs/database#read-and-write-connections)时，读查询会自动使用副本。要强制某个查询改为从写入库读取，例如读取另一个请求刚刚写入的行，请在 `db.Writer(r)` 上运行它：

```go
order, err := db.Table("orders").On(db.Writer(r)).Find[Order](r, id)
```

<a name="pessimistic-locking"></a>
### 悲观锁

当两个并发请求读取并更新同一行时，例如账户余额，一次写入可能悄无声息地覆盖另一次。在事务中，你可以用 `LockForUpdate` 防止竞态条件，它会阻止其他事务更改或锁定选中的行，直到你的事务结束；或者用 `SharedLock`，它允许其他读取而阻止更改：

```go
var ErrInsufficientFunds = errors.New("the account's balance is too low")

func Withdraw(ctx context.Context, id, amount int64) error {
	return db.Transaction(ctx, func(ctx context.Context) error {
		balance, err := db.Table("accounts").
			WhereEq("id", id).
			LockForUpdate().
			Value[int64](ctx, "balance")
		if err != nil {
			return err
		}
		if balance < amount {
			return ErrInsufficientFunds
		}

		_, err = db.Table("accounts").WhereEq("id", id).Decrement(ctx, "balance", amount)

		return err
	})
}
```

加锁查询总是在写入库上运行。SQLite 不支持行级锁，因此这两个方法在那里什么也不做，但由于它一次只允许一个写入者，你可以用 [`db.TransactionWithAttempts`](/go/docs/database#handling-deadlocks) 安全地重试有竞争的事务。

默认情况下，加锁查询会等到冲突的锁被释放。调用 `SkipLocked` 可省略被其他事务锁定的行，这在多个工作进程从共享表领取任务时很有用；或调用 `NoWait` 在行被锁定时立即失败。对于该错误，`db.FailureOf` 会返回 `db.LockTimeout`。当查询本身没有锁时，这两个方法都会把行锁定以进行更新。在 MySQL 上，这两个方法需要 MySQL 8.0 或更高版本；在 MariaDB 上，它们需要 MariaDB 10.6 或更高版本：

```go
id, err := db.Table("exports").
	WhereNull("started_at").
	OrderBy("id").
	SkipLocked().
	Value[int64](ctx, "id")
```

<a name="debugging"></a>
## 调试

要在不运行查询的情况下查看它将要发送给数据库的 SQL 和绑定值，请调用 `ToSQL`：

```go
sql, args, err := db.Table("users").WhereGt("votes", 100).ToSQL(ctx)

// 在 PostgreSQL 上，sql 为：select * from "users" where "votes" > $1
// args 为 []any{100}。
```

要查看应用运行的每个查询，请把 `LOG_LEVEL` 设为 `debug`。要对每个查询采取操作，例如报告慢查询，请注册[查询监听器](/go/docs/database#listening-for-queries)。
