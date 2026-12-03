# 数据库：模型

- [简介](#introduction)
- [声明模型](#declaring-models)
    - [表名与列名](#table-and-column-names)
    - [主键](#primary-keys)
    - [定义字段](#defining-fields)
    - [数据库默认值](#database-defaults)
    - [时间戳](#timestamps)
    - [枚举列](#enum-columns)
    - [JSON 列](#json-columns)
    - [跨多列的值](#values-over-several-columns)
- [获取模型](#retrieving-models)
    - [筛选模型](#filtering-models)
    - [聚合](#aggregates)
    - [与子查询比较](#comparing-with-subqueries)
    - [分页结果](#paginating-results)
    - [作用域](#scopes)
    - [分块与流式处理](#chunking-and-streaming)
    - [排序结果](#ordering-results)
    - [比较模型](#comparing-models)
- [从路由中查找模型](#finding-a-model-from-a-route)
    - [自定义键](#customizing-the-key)
    - [嵌套模型](#nested-models)
- [创建模型](#creating-models)
    - [从表单取值](#taking-values-from-a-form)
    - [创建多个模型](#creating-many-models)
    - [查找或创建模型](#finding-or-creating-models)
    - [Upsert](#upserts)
    - [复制模型](#replicating-models)
- [更新模型](#updating-models)
    - [只更新请求发送的字段](#updating-only-the-fields-a-request-sends)
    - [保存每一列](#saving-every-column)
    - [递增列](#incrementing-a-column)
    - [更新多行](#updating-many-rows)
    - [从数据库重新加载](#reloading-from-the-database)
- [删除模型](#deleting-models)
- [事务中的模型](#models-in-transactions)
- [序列化模型](#serializing-models)
- [钩子](#hooks)
- [事件](#events)
    - [静默事件](#muting-events)
    - [哪些写入会运行钩子和事件](#which-writes-run-hooks-and-events)
- [测试](#testing)

<a name="introduction"></a>
## 简介

Laravel 内置了一个对象关系映射器（ORM），让你使用普通的 Go 结构体操作数据库。每张数据库表都有一个对应的模型，让你可以干净利落地查询、插入、更新和删除记录，而无需编写样板 SQL。

模型就是一个 Go 结构体：每个字段映射到一列，每个实例代表一行。模型构建在与原生表相同的[查询构建器](/go/docs/queries)之上，无需基结构体，也无需代码生成。

开始之前，请先[配置数据库](/go/docs/database#configuration)，并用[迁移](/go/docs/migrations)创建模型对应的表。模型位于应用的 `models` 包中，每个模型一个文件，与自带的 `User` 模型放在一起：

```go
// models/post.go
package models

import "time"

type Post struct {
	ID          int64      `json:"id"`
	UserID      int64      `json:"user_id"`
	Title       string     `json:"title"`
	Body        *string    `json:"body"`
	Votes       int64      `json:"votes" db:",default"`
	PublishedAt *time.Time `json:"published_at"`
	CreatedAt   time.Time  `json:"created_at"`
	UpdatedAt   time.Time  `json:"updated_at"`

	User *User `json:"user,omitzero" model:"belongs_to"`
}
```

可空列使用指针（`*string`、`*time.Time`），Go 在读取 `NULL` 时会将其表示为 `nil`。`db:",default"` 标签标记该列具有[数据库默认值](#database-defaults)，允许你在创建记录时省略它，并把数据库赋予的值读回结构体。`User` 字段不是数据库列；它定义了指向文章作者的[关联](/go/docs/model-relationships#belongs-to)。

你可以直接在路由处理器中查询模型。`model` 包的每个函数都接收一个携带应用数据库连接的 `context.Context`，而 `*web.Request` 实现了 `context.Context`：

```go
package posts

import (
	"go.laravel.com/inertia"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Index(r *web.Request) *web.Response {
	posts, err := model.Query[models.Post]().
		WhereGt("votes", 100).
		WhereNotNull("published_at").
		Latest("published_at").
		Get(r)
	if err != nil {
		return web.Fail(err)
	}

	return inertia.Render("Posts/Index", inertia.Props{"posts": posts})
}
```

`Get` 返回 `[]models.Post`。没有匹配行时，它返回空切片而不是 `nil`，因此 JSON 响应会序列化为 `[]` 而不是 `null`。

<a name="declaring-models"></a>
## 声明模型

模型就是一个带有 `ID` 字段以及每个[列](#defining-fields)对应字段的 Go 结构体。字段的 Go 类型决定了其列如何读取和写入，可空列使用指针（`*T`）。

模型使用标准的 `json` 结构体标签序列化为 JSON。若要控制哪些字段出现在 JSON 和 Inertia 响应中，请参阅[序列化模型](#serializing-models)。

<a name="table-and-column-names"></a>
### 表名与列名

Laravel 按约定推断表名和列名，因此大多数模型无需任何覆盖：

| 约定 | 规则 | 覆盖方式 |
| --- | --- | --- |
| 表 | 结构体名称转为蛇形并复数化：`BlogPost` 对应 `blog_posts`，`Category` 对应 `categories` | 实现 `TableName() string` |
| 列 | 字段名转为蛇形：`UserID` 对应 `user_id`，`PublishedAt` 对应 `published_at`，`GitHubToken` 对应 `git_hub_token` | 字段上的 `db:"is_admin"` 标签 |
| 非列字段 | 被 ORM 忽略 | `db:"-"`，或用于[关联](/go/docs/model-relationships)的 `model` 标签 |

```go
type Person struct {
	ID    int64  `json:"id"`
	Admin bool   `json:"admin" db:"is_admin"`
	Notes string `json:"-" db:"-"`
}

func (Person) TableName() string {
	return "members"
}
```

<a name="primary-keys"></a>
### 主键

Laravel 根据 `ID` 字段的类型和 `db` 标签决定新主键如何生成。大多数表使用数据库分配的自增 `int64` 键：

| 键字段 | 新键 |
| --- | --- |
| `int64`、`int32` 及其他整数类型 | 由数据库分配，例如 `table.ID()` 创建的自增列 |
| `uuid.UUID` | `Create`、`FirstOrCreate`、`InsertMany` 和 `Upsert` 在零值时生成按时间排序的版本 7 UUID（使用 `db:",default"` 标签可改为由数据库分配） |
| 标记 `db:",uuid"` 的 `string` | 为空时生成版本 7 UUID 字符串 |
| 标记 `db:",ulid"` 的 `string` | 为空时生成 26 个字符的 ULID 字符串 |
| 普通 `string` 或自定义类型 | 创建模型时必须显式提供 |

如果你在创建模型前自行设置了 `uuid.UUID`、`db:",uuid"` 或 `db:",ulid"` 键，Laravel 会保留你的值。实现了 `encoding.TextUnmarshaler` 的自定义键类型（例如 `uuid.UUID`）可让 [`model.FromRoute`](#finding-a-model-from-a-route) 从路由参数中解析它。

<a name="defining-fields"></a>
### 定义字段

模型结构体上的每个字段对应数据库表中的一列。可空列使用指针（`*T`），有数据库默认值的列请标记 `db:",default"`，这样创建记录时可以省略它们。

例如，`Invoice` 模型可以组合数字、精确小数、日历日期、IP 地址和时间戳：

```go
// models/invoice.go
package models

import (
	"net/netip"
	"time"
	"uuid"

	"go.laravel.com/date"
	"go.laravel.com/numeric"
)

type Invoice struct {
	ID         uuid.UUID       `json:"id"`
	Number     string          `json:"number"`
	Subtotal   numeric.Decimal `json:"subtotal"`
	Paid       bool            `json:"paid" db:",default"`
	DueOn      *date.Date      `json:"due_on"`
	BilledFrom *netip.Addr     `json:"billed_from"`
	CreatedAt  time.Time       `json:"created_at"`
	UpdatedAt  time.Time       `json:"updated_at"`
}
```

Laravel 开箱支持以下字段类型（其中任何一种都可以用指针 `*T` 表示可空列）：

| Go 类型 | 导入 | 列类型 |
| --- | --- | --- |
| `int64`、`int32` 及其他整数类型 | 内置 | 有符号和无符号整数 |
| `float32`、`float64` | 内置 | 浮点数 |
| `numeric.Decimal` | `go.laravel.com/numeric` | 精确[小数](/go/docs/database#dates-times-and-decimals)（金额、费率） |
| `bool` | 内置 | 布尔值 |
| `string` 或自定义字符串类型 | 内置 | 文本 / `VARCHAR`，以及[枚举列](#enum-columns) |
| `[]byte` | 内置 | 二进制 / `BLOB` / `BYTEA` |
| `time.Time` | `time` | 时间戳（`TIMESTAMPTZ` / `TIMESTAMP`） |
| `date.Date` | `go.laravel.com/date` | 日历日期 |
| `uuid.UUID` | `uuid` | [UUID](/go/docs/database#enums-uuids-and-ip-addresses) |
| `netip.Addr` | `net/netip` | [IP 地址](/go/docs/database#enums-uuids-and-ip-addresses) |
| `db.JSON[T]` | `go.laravel.com/db` | [JSON 列](#json-columns) |
| `db.Vector` | `go.laravel.com/db` | 向量嵌入（`pgvector` / MariaDB） |
| `crypt.Encrypted[T]` | `go.laravel.com/crypt` | [加密列](/go/docs/encryption#encrypting-model-columns) |

实现了 `driver.Valuer` 和 `sql.Scanner` 的自定义类型也可以直接用作模型字段。当多个模型共享 `CreatedAt`、`UpdatedAt` 这类列时，你可以把它们归入一个内嵌结构体；其中的字段会映射为列，如同直接声明在模型上一样。

<a name="database-defaults"></a>
### 数据库默认值

默认情况下，`model.Create` 会写入每一列，包括仍为类型零值的字段。当某列有数据库默认值（例如 `status` 列默认为 `'draft'`）时，写入 Go 的零值会用 `""` 覆盖该默认值。

请为这些字段加上 `db:",default"` 标签。当带标签的字段仍为类型零值时，`model.Create` 会将该列从 `INSERT` 中省略，从而应用数据库默认值，然后把存储的值读回结构体：

```go
type Order struct {
	ID        int64     `json:"id"`
	Status    string    `json:"status" db:",default"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}
```

显式设置该字段（例如 `Order{Status: "paid"}`）则会写入你的值。`default` 也可以与自定义列名组合，如 `db:"state,default"`。

由于 Go 无法区分显式零值和省略的字段，当你需要向有默认值的列写入零值时，请使用指针（例如 `active` 默认为 `true` 时使用 `Active *bool`）：`nil` 表示使用数据库默认值，而指向 `false` 的指针会写入 `false`。

<a name="timestamps"></a>
### 时间戳

如果模型定义了 `CreatedAt` 和 `UpdatedAt` 字段（使用 `time.Time` 或 `*time.Time`，与 [`table.Timestamps()`](/go/docs/schema#column-types) 保持一致），Laravel 会在 `model.Create` 时自动填充两者，并在每次更新时刷新 `UpdatedAt`。如果在创建模型前显式设置了时间戳，Laravel 会保留你的值，这在导入历史记录时很有用。

模型查询方法（`Update`、`Increment` 和 `Decrement`）也会维护 `updated_at`。原生的 [`db.Table`](/go/docs/queries) 查询不会自动设置时间戳，需要时请显式提供。

<a name="enum-columns"></a>
### 枚举列

要在文本列中存储枚举，请定义一个字符串类型，并为每个变体定义常量。命名字符串类型可以直接按文本读写，无需额外方法：

```go
// models/customer.go
package models

type Plan string

const (
	Free Plan = "free"
	Pro  Plan = "pro"
)

type Customer struct {
	ID    int64  `json:"id"`
	Email string `json:"email"`
	Plan  Plan   `json:"plan"`
}
```

枚举字段可直接用于查询和写入，例如 `WhereEq("plan", models.Pro)` 和 `db.Values{"plan": models.Pro}`。如果要存储携带额外字段的结构化值，请改用 [JSON 列](#json-columns)。

<a name="json-columns"></a>
### JSON 列

当某列存储结构化 JSON 数据时（例如用户偏好或集成设置），请为该数据结构定义一个结构体，并用 [`db.JSON[T]`](/go/docs/database#json-columns-and-types-of-your-own) 包装它。在迁移中用 `table.JSON` 或 `table.JSONB` 创建该列：

```go
// models/user.go
type Preferences struct {
	Theme         string `json:"theme"`
	Notifications bool   `json:"notifications"`
}

type User struct {
	ID          int64                `json:"id"`
	Email       string               `json:"email"`
	Preferences db.JSON[Preferences] `json:"preferences"`
}
```

`model.Create` 会把该值序列化为 JSON，读取模型时会将其解码到 `user.Preferences.V`。若要在不替换整个 JSON 文档的情况下就地更新单个嵌套键，请在 [`model.Update`](#updating-models) 中使用箭头语法（`column->key`）。调用 `model.Update` 会以 SQL 写入变更并重新加载结构体上的该列；而在查询上调用 `Update` 则用单条语句更新所有匹配行：

```go
err := model.Update(r, &user, db.Values{"preferences->theme": "dark"})

_, err = model.Query[models.User]().
	WhereEq("id", user.ID).
	Update(r, db.Values{"preferences->notifications": false})
```

也可以使用相同的箭头语法按 JSON 键筛选模型：

```go
darkModeUsers, err := model.Query[models.User]().
	WhereEq("preferences->theme", "dark").
	Get(r)
```

如需了解 JSON 路径表达式、`WhereJSONContains` 和 `WhereJSONLength` 的更多信息，请查看[查询构建器的 JSON 列章节](/go/docs/queries#json-columns)。

<a name="values-over-several-columns"></a>
### 跨多列的值

当一个值跨多列时（例如包含金额和币种的价格，你希望分别求和和建立索引），请定义一个持有这些列的结构体，并给模型字段加上 `db:",embed"` 标签：

```go
// models/order.go
type Money struct {
	Amount   int64  `json:"amount"`
	Currency string `json:"currency"`
}

type Order struct {
	ID       int64 `json:"id"`
	Total    Money `json:"total" db:",embed"`
	Refunded Money `json:"refunded" db:"refund,embed"`
}
```

默认情况下，Laravel 会用模型字段的列名为每个内嵌列加前缀，因此 `Total` 映射到 `total_amount` 和 `total_currency`，而 `Refunded`（标记 `db:"refund,embed"`）映射到 `refund_amount` 和 `refund_currency`。若要使用内嵌结构体自身的列名而不加前缀，请匿名内嵌它（`struct { ID int64; Money }`）。

传入 `Money` 值会在 `model.Create`、`model.Update` 和 `WhereEq` 中填充其全部底层列，而各个子列也可以按名称直接筛选、排序或提取：

```go
order := models.Order{Total: models.Money{Amount: 1500, Currency: "USD"}}
err := model.Create(r, &order)

err = model.Update(r, &order, db.Values{"refund": models.Money{Amount: 500, Currency: "USD"}})

matching, err := model.Query[models.Order]().WhereEq("total", order.Total).Get(r)
large, err := model.Query[models.Order]().WhereGt("total_amount", 1000).Get(r)
```

JSON 序列化会把内嵌字段表示为嵌套对象（例如 `"total": {"amount": 1500, "currency": "USD"}`）。`db:",embed"` 标签同样适用于 [`db.Table`](/go/docs/queries) 查询。

<a name="retrieving-models"></a>
## 获取模型

声明模型并迁移其表后，你可以使用 `model.Query` 和 `Get` 获取表中的所有记录：

```go
posts, err := model.Query[models.Post]().Get(r)
```

要进行筛选、排序、限制或[分页](/go/docs/pagination)，请在调用 `Get` 之前链式调用[查询构建器](/go/docs/queries)子句：

```go
posts, err := model.Query[models.Post]().
	WhereNotNull("published_at").
	Latest("published_at").
	Limit(10).
	Get(r)
```

要按主键获取单个模型，请调用 `model.Find`。如果没有匹配行，`Find` 返回 `*db.NotFoundError`，`web.Fail` 会自动把它转换为 `404` 响应：

```go
package posts

import (
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Show(r *web.Request) *web.Response {
	post, err := model.Find[models.Post](r, r.PathValue("post"))
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(post)
}
```

当模型的键来自路由参数时，你通常会改用 [`model.FromRoute`](#finding-a-model-from-a-route)，它在参数解析失败时（例如 `/posts/hello`）同样返回 `404`。若要自行处理缺失的行，请检查 `db.IsNotFound(err)`，它同时匹配 `*db.NotFoundError` 和 `sql.ErrNoRows`。

要在单个查询中按 ID 获取多个模型，请把 ID 传给 `FindMany`。它按查询的顺序返回匹配的模型，并跳过没有对应行的 ID：

```go
posts, err := model.Query[models.Post]().OrderBy("title").FindMany(r, form.PostIDs)
```

要获取匹配查询的第一个模型，请调用 `First`（无匹配行时返回 `*db.NotFoundError`）。当查询必须恰好匹配一行时，请改用 `Sole`，它在匹配到多行时还会返回 `*db.MultipleRowsError`：

```go
post, err := model.Query[models.Post]().
	WhereGt("votes", 100).
	Latest("published_at").
	First(r)

post, err = model.Query[models.Post]().WhereEq("slug", slug).Sole(r)
```

要从模型切片中提取主键，请把切片传给 `model.Keys`：

```go
users, err := model.Query[models.User]().OrderBy("name").Limit(10).Get(r)
if err != nil {
	return web.Fail(err)
}

posts, err := model.Query[models.Post]().WhereIn("user_id", model.Keys(users)).Get(r)
```

要在不加载完整模型的情况下获取单个列，请调用 `Pluck` 获取值切片，或调用 `Value` 获取第一个匹配行的值：

```go
titles, err := model.Query[models.Post]().OrderBy("title").Pluck[string](r, "title")

title, err := model.Query[models.Post]().WhereEq("id", 1).Value[string](r, "title")
```

> [!NOTE]
> 模型查询会选取每一列来填充结构体。若要包含关联行中的计算值（例如每篇文章的评论数），请使用 [`WithCount` 及其他关联聚合](/go/docs/model-relationships#counting-related-models)。若要把部分列选取到自定义结构体，请改用 [`db.Table`](/go/docs/queries#retrieving-rows)。

<a name="filtering-models"></a>
### 筛选模型

使用运算符辅助方法（`WhereEq`、`WhereNe`、`WhereLt`、`WhereLe`、`WhereGt`、`WhereGe`），或使用带显式运算符的 `Where` 来缩小结果范围。链式添加的每个子句都以 `AND` 组合：

```go
posts, err := model.Query[models.Post]().
	WhereEq("user_id", user.ID).
	WhereGe("votes", 10).
	WhereNotNull("published_at").
	Get(r)
```

模型查询支持与查询构建器相同的条件：

| 方法 | 匹配满足以下条件的模型 |
| --- | --- |
| `WhereEq`、`WhereNe`、`WhereLt`、`WhereLe`、`WhereGt`、`WhereGe` | 使用 `=`、`<>`、`<`、`<=`、`>` 或 `>=` 与 `value` 比较 |
| `Where(column, operator, value)` | 使用 `=`、`<>`、`<`、`<=`、`>`、`>=`、`like` 或 `not like` 与 `value` 比较 |
| `WhereIn(column, values)`、`WhereNotIn` | 在（或不在）切片或[子查询](#comparing-with-subqueries)中；空切片不匹配任何行 |
| `WhereBetween(column, low, high)` | 处于两个值之间 |
| `WhereNull(column)`、`WhereNotNull` | 为（或不为）`NULL` |
| `WhereLike(column, pattern, caseSensitive)` | 匹配 `like` 模式（也可使用 `OrWhereLike`、`WhereNotLike` 和 `OrWhereNotLike`） |
| `WhereColumn(first, operator, second)` | 与同一行上的另一列比较 |
| `WherePast(column)`、`WhereFuture` | 早于（或晚于）当前时间 |
| `WhereToday(column)`、`WhereBeforeToday`、`WhereAfterToday` | 处于 UTC 今天、今天之前或今天之后 |

使用 `OrWhere`（以及 `OrWhereEq`、`OrWhereGt` 等）以 `OR` 连接条件，使用 `WhereGroup` 把分组条件包在括号中：

```go
posts, err := model.Query[models.Post]().
	WhereNotNull("published_at").
	WhereGroup(func(q *model.Builder[models.Post]) *model.Builder[models.Post] {
		return q.WhereGt("votes", 100).OrWhereEq("user_id", user.ID)
	}).
	Get(r)
```

Laravel 在构建查询时会根据模型的表结构校验每个列名，遇到拼写错误会立即 panic：

```text
model: Post has no column "vots": its columns are id, user_id, title, body, votes, published_at, created_at, updated_at
```

由于未知列会触发 panic，请始终先根据允许列表校验用户提供的列名（例如排序参数），再传给查询子句。

要按连接的表筛选，请给它的列加上表名前缀。不带前缀的列指向模型自身的表：

```go
posts, err := model.Query[models.Post]().
	Join("users", "users.id", "=", "user_id").
	WhereEq("users.active", true).
	Get(r)
```

对于查询方法未覆盖的数据库特定表达式，请使用 `WhereRaw`（它会跳过列校验）：

```go
posts, err := model.Query[models.Post]().
	WhereGt("votes", 100).
	WhereRaw("extract(dow from created_at) = ?", 1).
	Get(r)
```

模型查询是不可变的值：每个子句都会返回一个新的构建器而不修改原对象，因此你可以把一个基础查询存入变量，再从中派生多个查询。

<a name="aggregates"></a>
### 聚合

模型查询提供与 [`db.Table` 查询](/go/docs/queries#aggregates)相同的聚合方法：`Count`、`CountDistinct`、`Exists`、`Sum`、`Avg`、`Min` 和 `Max`。`Sum`、`Avg`、`Min` 和 `Max` 通过类型参数指定结果类型：

```go
published, err := model.Query[models.Post]().WhereNotNull("published_at").Count(r)

hasDrafts, err := model.Query[models.Post]().WhereNull("published_at").Exists(r)

totalVotes, err := model.Query[models.Post]().Sum[int64](r, "votes")
averageVotes, err := model.Query[models.Post]().Avg[*float64](r, "votes")
topVotes, err := model.Query[models.Post]().Max[*int64](r, "votes")
```

没有匹配行时 `Sum` 返回 `0`。由于 SQL 在空集上对 `Avg`、`Min` 和 `Max` 返回 `NULL`，当查询可能匹配零行时请请求指针类型（例如 `*float64` 或 `*int64`）。

<a name="comparing-with-subqueries"></a>
### 与子查询比较

当筛选条件依赖另一张表的值或跨行的聚合时，请在模型查询（或 `db.Table` 查询）上调用 `Select`，并直接把它传给 `WhereIn` 或 `Where`，让数据库在单条语句中将其作为子查询求值：

```go
banned := model.Query[models.User]().WhereEq("banned", true).Select("id")

posts, err := model.Query[models.Post]().WhereIn("user_id", banned).Get(r)

average := db.Table("posts").SelectRaw("avg(votes)")

popular, err := model.Query[models.Post]().WhereGt("votes", average).Get(r)
```

`Select` 与其他子句一样，会根据模型字段校验列名。

<a name="paginating-results"></a>
### 分页结果

对于较长的模型列表，请用 `Paginate` 替代 `Get`，返回一页记录以及分页元数据。`r.Page` 会从请求中读取当前页码：

```go
posts, err := model.Query[models.Post]().
	WhereNotNull("published_at").
	Latest("published_at").
	Paginate(r, r.Page(15))
```

你也可以使用 `SimplePaginate` 获得不含总行数的上一页/下一页链接，或对大型数据集使用 `CursorPaginate`。如需了解如何渲染分页链接和自定义 URL，请查看[分页指南](/go/docs/pagination)。

<a name="scopes"></a>
### 作用域

作用域让你把可复用的查询约束封装为模型旁边的普通函数，并通过 `Scope` 应用它们：

```go
// models/post.go
func Popular(q *model.Builder[Post]) *model.Builder[Post] {
	return q.WhereGt("votes", 100)
}

func Published(q *model.Builder[Post]) *model.Builder[Post] {
	return q.WhereNotNull("published_at")
}
```

```go
posts, err := model.Query[models.Post]().
	Scope(models.Popular).
	Scope(models.Published).
	Latest("published_at").
	Get(r)
```

对于带参数的作用域，请返回一个作用域函数：

```go
func By(userID int64) func(*model.Builder[Post]) *model.Builder[Post] {
	return func(q *model.Builder[Post]) *model.Builder[Post] {
		return q.WhereEq("user_id", userID)
	}
}
```

要根据运行时输入有条件地应用子句，请使用 `When`：

```go
posts, err := model.Query[models.Post]().
	When(search != "", func(q *model.Builder[models.Post]) *model.Builder[models.Post] {
		return q.WhereLike("title", "%"+search+"%", false)
	}).
	Get(r)
```

<a name="chunking-and-streaming"></a>
### 分块与流式处理

在[控制台命令](/go/docs/console)或后台任务中处理数千行数据时，请分批加载记录，而不是把整张表都放在内存中。`ChunkByID` 按主键排序分页遍历表，因此你可以在迭代过程中安全地更新或删除行：

```go
func DeleteUnvotedPosts(ctx context.Context) error {
	unvoted := model.Query[models.Post]().WhereEq("votes", 0)

	for posts, err := range unvoted.ChunkByID(ctx, 100) {
		if err != nil {
			return err
		}
		for _, post := range posts {
			if err := model.Delete(ctx, &post); err != nil {
				return err
			}
		}
	}

	return nil
}
```

`LazyByID` 在后台获取相同的分页，但一次只产出一个模型（`for post, err := range unvoted.LazyByID(ctx, 100)`）。`ChunkByIDDesc` 和 `LazyByIDDesc` 按主键降序遍历。

`Chunk` 使用查询自身的 `OrderBy` 和 `OFFSET` 分页，适合按自定义顺序进行只读遍历；当要修改或删除会影响查询筛选或排序的行时，请避免使用它。`Chunk`、`ChunkByID` 和 `LazyByID` 都支持[预加载](/go/docs/model-relationships#eager-loading)。

`Cursor` 执行单个查询并逐个流式产出一个模型，不缓冲分页。它不会预加载关联，并且在迭代结束前会一直保持数据库游标打开，因此请保持循环内的工作简短。

<a name="ordering-results"></a>
### 排序结果

使用 `OrderBy` 升序排列，使用 `OrderByDesc` 降序排列。链式调用会依次打破平局：

```go
posts, err := model.Query[models.Post]().
	OrderByDesc("votes").
	OrderBy("title").
	Get(r)
```

`Latest` 和 `Oldest` 按时间戳列降序或升序排序：

```go
posts, err := model.Query[models.Post]().Latest("created_at").Limit(10).Get(r)
```

要按另一张表中的值排序模型（例如按最近登录时间排序用户），请把标量 [`db.Table`](/go/docs/queries) 子查询传给 `OrderBySub` 或 `OrderBySubDesc`：

```go
lastLogin := db.Table("logins").
	SelectRaw("max(created_at)").
	WhereColumn("logins.user_id", "=", "users.id")

users, err := model.Query[models.User]().OrderBySubDesc(lastLogin).Get(r)
```

要按关联数量排序，请查看[按关联数量排序](/go/docs/model-relationships#filtering-by-the-number-of-related-models)。

要按自定义业务顺序（而非字母或数值顺序）排列行（例如让紧急支持工单排在高优先级工单之前），请使用 `InOrderOf`。值不在列表中的行会排在最后：

```go
// models/ticket.go
package models

import "time"

type Priority string

const (
	Low    Priority = "low"
	Medium Priority = "medium"
	High   Priority = "high"
	Urgent Priority = "urgent"
)

type Ticket struct {
	ID        int64     `json:"id"`
	Priority  Priority  `json:"priority"`
	CreatedAt time.Time `json:"created_at"`
}
```

```go
tickets, err := model.Query[models.Ticket]().
	InOrderOf("priority", models.Urgent, models.High).
	OrderBy("created_at").
	Get(r)
```

这会先返回紧急工单，然后是高优先级工单，最后是中低优先级工单，各组内按时间从早到晚排序。

<a name="comparing-models"></a>
### 比较模型

要检查两个模型实例是否代表同一数据库行（例如验证评论作者是否也是文章作者），请把指针传给 `model.Is`：

```go
post, err := model.Query[models.Post]().With("user", "comments.user").Find(r, r.PathValue("post"))
if err != nil {
	return web.Fail(err)
}

for _, comment := range post.Comments {
	fromAuthor := model.Is(comment.User, post.User)
	// ...
}
```

`model.Is` 比较主键，忽略内存中的字段变更；当任一指针为 `nil` 或任一模型的 ID 为零值时返回 `false`。要在测试中比较字段值，请使用 `==` 或 `cmp.Diff`。

<a name="finding-a-model-from-a-route"></a>
## 从路由中查找模型

对于按键引用模型的路由（例如 `/posts/{post}`），`model.FromRoute` 会解析路由参数并加载匹配的记录：

```go
// routes/web.go
route.Get("/posts/{post}", posts.Show).Name("posts.show")
```

```go
func Show(r *web.Request) *web.Response {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return web.Fail(err)
	}

	return inertia.Render("Posts/Show", inertia.Props{"post": post})
}
```

`FromRoute` 会把参数解析为模型 `ID` 字段的类型，并在解析失败或没有匹配行时返回 `*db.NotFoundError`（即 `404` 响应）。当你已经持有带类型的键（例如 `post.UserID`）时，请直接调用 `model.Find`：

```go
author, err := model.Find[models.User](r, post.UserID)
```

<a name="customizing-the-key"></a>
### 自定义键

如果某个模型的所有路由都应通过 `id` 之外的列（例如 `slug`）解析，请在模型上实现 `RouteKeyName() string`：

```go
// models/post.go
func (Post) RouteKeyName() string { return "slug" }
```

传入模型时，URL 生成会自动遵循 `RouteKeyName`：

```go
return web.RedirectRoute("posts.show", "post", &post) // /posts/hello-world
```

要在单条路由上按另一列绑定、而在其他地方仍使用 `id`，请在路由路径中冒号后写出该列名：

```go
// routes/web.go
route.Get("/blog/{post:slug}", posts.Show).Name("blog.show")
```

你也可以用 `model.FromRouteBy` 显式指定列，或通过模型查询限定查找范围（不匹配查询的记录会返回 `404`）：

```go
post, err := model.FromRouteBy[models.Post](r, "post", "slug")

post, err = model.Query[models.Post]().Scope(models.Published).FromRoute(r, "post")
```

<a name="nested-models"></a>
### 嵌套模型

对于 `/users/{user}/posts/{post}` 这类嵌套路由，请通过父模型的[关联](/go/docs/model-relationships#querying-related-models)解析子模型。请求其他用户的文章会返回 `404`，而两个用户可以各自拥有一条 slug 相同的文章：

```go
func Show(r *web.Request) *web.Response {
	user, err := model.FromRoute[models.User](r, "user")
	if err != nil {
		return web.Fail(err)
	}

	post, err := model.Related[models.Post](&user, "posts").FromRoute(r, "post")
	if err != nil {
		return web.Fail(err)
	}

	return inertia.Render("Posts/Show", inertia.Props{"user": user, "post": post})
}
```

这同样适用于 `belongs_to_many` 关联（例如 `/teams/{team}/members/{user}`），只会匹配该团队的成员。

<a name="creating-models"></a>
## 创建模型

`model.Create` 插入一行，并把生成的主键、[时间戳](#timestamps)和[数据库默认值](#database-defaults)填充到结构体中：

```go
post := models.Post{Title: "My first post", UserID: user.ID}
if err := model.Create(r, &post); err != nil {
	return web.Fail(err)
}

return web.RedirectRoute("posts.show", "post", &post)
```

当插入违反唯一约束（例如邮箱地址重复）时，`db.IsUniqueViolation(err)` 返回 `true`，这样你可以返回友好的验证错误，而不是让请求失败。

<a name="taking-values-from-a-form"></a>
### 从表单取值

从请求输入创建模型时，客户端可能提交表单从未渲染的字段。请把请求验证到一个专用的表单结构体，然后只把允许的字段复制到模型中：

```go
package posts

import (
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type StorePost struct {
	Title string `json:"title"`
	Body  string `json:"body"`
}

func (f *StorePost) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Title, rule.Required, rule.Max(255)),
		rule.Field(&f.Body, rule.Required),
	)
}

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[StorePost]()
	if err != nil {
		return web.Fail(err)
	}

	post := models.Post{Title: form.Title, Body: &form.Body}
	if err := model.Create(r, &post); err != nil {
		return web.Fail(err)
	}

	return web.RedirectRoute("posts.show", "post", &post)
}
```

绝不要把请求输入直接验证到模型结构体中，否则客户端就能填充 `votes` 或 `is_admin` 这类敏感列。

<a name="creating-many-models"></a>
### 创建多个模型

要在单个事务中插入多个模型，请把切片传给 `model.CreateMany`。每条记录都会运行其[钩子](#hooks)、分发其[事件](#events)，并获得生成的键；如果任何插入失败，事务会回滚，切片保持不变：

```go
posts := []models.Post{
	{Title: "Release notes", UserID: user.ID},
	{Title: "Upgrade guide", UserID: user.ID},
}
if err := model.CreateMany(r, posts); err != nil {
	return web.Fail(err)
}

// posts[0].ID 和 posts[1].ID 保存了新生成的 ID...
```

对于插入数千行的批量导入或填充器，请改用 `model.InsertMany`。它执行多行 `INSERT` 语句，不读回生成的键，并跳过[钩子](#hooks)和[事件](#events)。

要通过关联创建模型，请查看[创建关联模型](/go/docs/model-relationships#creating-related-models)。

<a name="finding-or-creating-models"></a>
### 查找或创建模型

要获取匹配一组属性的记录，或在没有匹配行时创建它，请调用 `model.FirstOrCreate`。第一个参数是查找属性，第二个参数是新建行的附加属性（不需要时传 `nil`）：

```go
// models/tag.go
type Tag struct {
	ID        int64     `json:"id"`
	Slug      string    `json:"slug"`
	Name      string    `json:"name"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}
```

```go
tag, _, err := model.FirstOrCreate[models.Tag](r,
	db.Values{"slug": form.Slug},
	db.Values{"name": form.Name},
)
```

`model.UpdateOrCreate` 接收相同的参数，在找到匹配时用第二组属性更新现有行：

```go
tag, _, err := model.UpdateOrCreate[models.Tag](r,
	db.Values{"slug": form.Slug},
	db.Values{"name": form.Name},
)
```

两个函数都返回一个 `bool`，表示是否创建了新行：

```go
user, created, err := model.FirstOrCreate[models.User](r,
	db.Values{"email": profile.Email},
	db.Values{"name": profile.Name},
)
if err != nil {
	return web.Fail(err)
}

if created {
	// 向 user.Email 排队发送欢迎邮件...
}
```

请为查找列（例如 `slug` 或 `email`）添加唯一索引，这样并发请求无法插入重复行；当两个请求竞争时，唯一约束会捕获冲突，第二次调用会返回第一次调用创建的行。

<a name="upserts"></a>
### Upsert

要在单条 SQL 语句中插入新行并更新现有行（例如同步商品数据源），请调用 `model.Upsert`，传入模型、唯一标识列以及冲突时要更新的列：

```go
func ImportProducts(ctx context.Context) error {
	products := []models.Product{
		{SKU: "TSHIRT-M", Name: "T-shirt, medium", Price: 2500},
		{SKU: "TSHIRT-L", Name: "T-shirt, large", Price: 2500},
	}

	_, err := model.Upsert(ctx, products, []string{"sku"}, "name", "price")

	return err
}
```

标识列必须有唯一索引。发生冲突时，`Upsert` 会更新列出的列以及 `updated_at`（如果未传入更新列，则更新除 `id` 和 `created_at` 之外的所有非标识列）。与 `InsertMany` 一样，`Upsert` 不会填充生成的 ID，也不运行钩子和事件。

<a name="replicating-models"></a>
### 复制模型

要把现有模型复制成新行（例如根据收货地址创建账单地址），请调用 `model.Replicate`。它返回一个副本，其 ID、时间戳和关联都已置零，你可以修改后用 `model.Create` 插入：

```go
billing := model.Replicate(shipping)
billing.Kind = "billing"
billing.Instructions = nil

if err := model.Create(r, &billing); err != nil {
	return web.Fail(err)
}
```

你重置为零值的任何字段（例如 `Instructions = nil`）在创建时会存储 `NULL` 或该列的数据库默认值。

<a name="updating-models"></a>
## 更新模型

`model.Update` 只写入你指定的列以及 `updated_at`，然后把更新后的字段重新加载到结构体上：

```go
package posts

import (
	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Update(r *web.Request) *web.Response {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return web.Fail(err)
	}

	form, err := r.Validate[UpdatePost]()
	if err != nil {
		return web.Fail(err)
	}

	if err := model.Update(r, &post, db.Values{"title": form.Title}); err != nil {
		return web.Fail(err)
	}

	return web.RedirectRoute("posts.show", "post", &post)
}
```

`model.Update` 会把每个值与模型当前字段比较，若没有任何变化，则跳过查询、[`Updating` 钩子](#hooks)和 [`Updated` 事件](#events)。如果行已不存在，`Update` 返回 `*db.NotFoundError`。

要在单条语句中更新多行，请查看[更新多行](#updating-many-rows)。

<a name="updating-only-the-fields-a-request-sends"></a>
### 只更新请求发送的字段

对于 `PATCH` 请求或客户端只发送已修改字段的部分表单，请把可选字段包装为 [`validation.Sometimes`](/go/docs/validation#fields-a-request-may-leave-out)，并直接在 `db.Values` 中传入。Laravel 会解包每个出现的字段，并省略请求未提供的字段：

```go
package profile

import (
	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"

	"app/models"
)

type EditProfile struct {
	Name validation.Sometimes[string]  `json:"name"`
	Bio  validation.Sometimes[*string] `json:"bio"`
}

func (f *EditProfile) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Max(255)),
		rule.Field(&f.Bio, rule.Max(1000)),
	)
}

func Update(r *web.Request) *web.Response {
	form, err := r.Validate[EditProfile]()
	if err != nil {
		return web.Fail(err)
	}

	user := r.User[models.User]()
	if err := model.Update(r, user, db.Values{
		"name": form.Name,
		"bio":  form.Bio,
	}); err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

使用这个表单时，`{"name": "Taylor"}` 只更新 `name` 而不触碰 `bio`，而 `{"bio": null}` 只清空 `bio` 而不触碰 `name`。在 `db.Values` 中直接传入 `Sometimes` 值适用于 `model.Update`、`model.Query[T]().Update`、`model.UpdateJoinRow`、`model.AttachWith` 和 `model.SyncWith`。

<a name="saving-every-column"></a>
### 保存每一列

当你已经修改了模型结构体上的多个字段时，`model.Save` 会写入除 `id` 和 `created_at` 之外的每一列，刷新 `updated_at`，并重新加载存储的行：

```go
published := date.Now(r)
post.Title = "Release notes"
post.PublishedAt = &published

err := model.Save(r, &post)
```

`Save` 只更新已存在的行，如果模型 ID 为零值则返回错误；新记录请使用 `model.Create`。

<a name="incrementing-a-column"></a>
### 递增列

要在并发下原子地调整数值计数器（例如文章的投票数）而不丢失更新，请使用 `model.Increment` 或 `model.Decrement`。两者都在 SQL 中执行（`votes = votes + 1`），刷新 `updated_at`，运行[钩子](#hooks)和[事件](#events)，并用存储的值更新结构体：

```go
err := model.Increment(r, &post, "votes", 1)
err = model.Decrement(r, &post, "votes", 1)
```

对于其他 SQL 表达式，请把 `db.Raw` 传给 `model.Update`，例如 `db.Values{"rating": db.Raw("rating * ?", 1.1)}`。

<a name="updating-many-rows"></a>
### 更新多行

要在不把模型加载到内存的情况下用单条 `UPDATE` 语句更新匹配查询的每一行，请在模型查询上调用 `Update`。它会自动刷新 `updated_at`（除非你显式设置），并返回受影响的行数：

```go
package posts

import (
	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func PublishDrafts(r *web.Request) *web.Response {
	user := r.User[models.User]()

	_, err := model.Query[models.Post]().
		WhereEq("user_id", user.ID).
		WhereNull("published_at").
		Update(r, db.Values{"published_at": date.Now(r)})
	if err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

查询也支持 `Increment` 和 `Decrement`：

```go
changed, err := model.Query[models.Post]().WhereNotNull("published_at").Increment(r, "votes", 1)
```

查询更新会根据模型的表结构校验列名，并支持 [JSON 路径](#json-columns)和 `db.Raw` 表达式。由于它们直接在 SQL 中修改行而不加载模型，因此不会运行[钩子](#hooks)或分发[事件](#events)。查询更新不能包含 join、`OrderBy` 或 `Limit`。

<a name="reloading-from-the-database"></a>
### 从数据库重新加载

要从数据库就地重新加载模型及其已加载的关联，请调用 `model.Refresh`：

```go
if err := model.Refresh(r, &post); err != nil {
	return web.Fail(err)
}
```

要从数据库获取全新副本而不修改现有结构体（也不重新加载关联），请调用 `model.Fresh`。如果行已被删除，两者都返回 `*db.NotFoundError`：

```go
stored, err := model.Fresh(r, &post)
```

<a name="deleting-models"></a>
## 删除模型

要删除模型实例，请把它传给 `model.Delete`。如果行已被删除，`Delete` 返回 `*db.NotFoundError`：

```go
func Destroy(r *web.Request) *web.Response {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return web.Fail(err)
	}

	if err := model.Delete(r, &post); err != nil {
		return web.Fail(err)
	}

	return web.RedirectRoute("posts.index")
}
```

要按主键删除多个模型，同时仍运行每个模型的 [`Deleting` 钩子](#hooks)和 [`Deleted` 事件](#events)，请调用 `model.Destroy`。它在一个事务中加载并删除匹配的行，返回删除的数量，并跳过缺失的 ID：

```go
deleted, err := model.Destroy[models.Post](r, form.PostIDs...)
```

要直接在 SQL 中删除匹配的行而不加载模型，请在模型查询上调用 `Delete`。与[查询更新](#updating-many-rows)一样，查询删除会跳过钩子和事件：

```go
deleted, err := model.Query[models.Post]().WhereNull("published_at").Delete(r)
```

<a name="models-in-transactions"></a>
## 事务中的模型

`model` 包的每个函数都针对其 `context.Context` 携带的数据库连接执行。在 [`db.Transaction`](/go/docs/database#transactions) 内部，请把回调的 `ctx` 传给每个模型调用，让所有写入一起提交或回滚：

```go
func Vote(r *web.Request) *web.Response {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return web.Fail(err)
	}

	err = db.Transaction(r, func(ctx context.Context) error {
		vote := models.Vote{PostID: post.ID}
		if err := model.Create(ctx, &vote); err != nil {
			return err
		}

		return model.Increment(ctx, &post, "votes", 1)
	})
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(post)
}
```

任何传入 `r` 而不是 `ctx` 的调用都会在事务之外执行，出错时不会回滚。

<a name="serializing-models"></a>
## 序列化模型

当通过 `web.JSON` 返回或作为 [Inertia](/go/docs/inertia) props 传递时，模型会使用标准的 `json` 结构体标签直接序列化为 JSON。

要从 JSON 响应中隐藏密码哈希、记住令牌或内部备注等敏感列，请给它们加上 `json:"-"`。没有 `json:"-"` 的 [`crypt.Encrypted`](/go/docs/encryption#encrypting-model-columns) 字段会在序列化时失败，因此加密的机密不会意外泄露到浏览器：

```go
// models/user.go
type User struct {
	ID            int64     `json:"id"`
	Name          string    `json:"name"`
	Email         string    `json:"email"`
	Password      string    `json:"-"`
	RememberToken *string   `json:"-"`
	InternalNotes *string   `json:"-"`
	CreatedAt     time.Time `json:"created_at"`
}
```

标准的 `json` 标签选项照常工作，包括 `omitzero`（会省略未加载的[关联](/go/docs/model-relationships#serializing-relationships)和零值）以及自定义字段名如 `json:"createdAt"`。

当端点需要与模型不同的 JSON 结构时，请定义一个专用的响应结构体并用 `web.JSON` 返回：

```go
type PublicProfile struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

func Show(r *web.Request) *web.Response {
	user, err := model.FromRoute[models.User](r, "user")
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(PublicProfile{ID: user.ID, Name: user.Name})
}
```

<a name="hooks"></a>
## 钩子

有些不变量应当适用于模型的每次写入，无论写入来自哪里，例如让文章的 slug 与标题保持同步，或阻止编辑已锁定的文章。模型钩子是使用指针接收者的方法，在每次单模型写入中、行发生变化之前运行，让你可以修改待写入的值，或返回错误以中止写入。只需实现你需要的钩子：

```go
// models/article.go
package models

import (
	"context"
	"errors"
	"strings"
	"time"

	"go.laravel.com/db"
)

var ErrLocked = errors.New("the article is locked")

type Article struct {
	ID        int64     `json:"id"`
	Title     string    `json:"title"`
	Slug      string    `json:"slug"`
	Locked    bool      `json:"locked"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

func (a *Article) Creating(ctx context.Context) error {
	a.Slug = slug(a.Title)

	return nil
}

func (a *Article) Updating(ctx context.Context, values db.Values) error {
	if a.Locked {
		return ErrLocked
	}
	if title, ok := values["title"].(string); ok {
		values["slug"] = slug(title)
	}

	return nil
}

func (a *Article) Deleting(ctx context.Context) error {
	if a.Locked {
		return ErrLocked
	}

	return nil
}

func slug(title string) string {
	return strings.ToLower(strings.Join(strings.Fields(title), "-"))
}
```

| 钩子 | 接收 | 运行时机 |
| --- | --- | --- |
| `Creating(ctx)` | 即将插入的模型 | 插入之前；插入会写入钩子所做的更改 |
| `Updating(ctx, values)` | 当前模型和正在写入的 `db.Values` | 更新之前；更新会写入对 `values` 所做的更改 |
| `Deleting(ctx)` | 模型 | 删除之前 |

在 `Updating` 期间，模型仍持有之前的值，而 `values` 包含传入的变更（对 `model.Save` 则是每一列），因此请从 `values` 读取更新后的字段。

钩子与写入在同一个事务中运行，`ctx` 携带该事务，因此钩子内执行的任何数据库查询都会在写入失败时回滚。要把 `ErrLocked` 这类钩子错误映射到特定的 HTTP 状态码，可以在处理器中检查 `errors.Is(err, models.ErrLocked)`，或为该错误提供 [`StatusCode() int`](/go/docs/errors#errors-with-their-own-status) 方法。

<a name="events"></a>
## 事件

每次单模型写入之后，Laravel 会分发 `model.Created[M]`、`model.Updated[M]` 或 `model.Deleted[M]` [事件](/go/docs/events)。注册监听器即可响应模型写入，而无需把副作用耦合到处理器中，例如每当新用户注册时发送欢迎邮件：

```go
// listeners/send_welcome_email.go
package listeners

import (
	"context"

	"go.laravel.com/model"

	"app/models"
)

func SendWelcomeEmail(ctx context.Context, e model.Created[models.User]) error {
	// 向 e.Model.Email 发送欢迎邮件...

	return nil
}
```

在 `listeners.All` 中注册该监听器：

```go
// listeners/listeners.go
var All = []laravel.Listener{
	laravel.Listen(SendWelcomeEmail),
}
```

每个模型事件都通过 `e.Model` 暴露受影响的记录。在[事务](#models-in-transactions)内部，监听器会等到事务提交后才执行，若事务回滚则被跳过，从而避免注册失败时还发出邮件。如果希望监听器改为在事务内同步运行，请使用 [`laravel.ListenAtDispatch`](/go/docs/events#running-listeners-in-the-transaction) 注册。

`model.Updated` 事件还包含 `e.Changes` 和 `e.Changed(column)`，用于查看哪些列发生了变化及其 `Old` 和 `New` 值：

```go
func NotifyPreviousEmail(ctx context.Context, e model.Updated[models.User]) error {
	change, ok := e.Changed("email")
	if !ok {
		return nil
	}

	// 通知 change.Old.(string)，该账户现在使用 e.Model.Email...

	return nil
}
```

<a name="muting-events"></a>
### 静默事件

要在不分发模型事件的情况下执行写入（例如在不该发送欢迎邮件的[填充器](/go/docs/seeding)中），请传入 `event.Muted(ctx)`。模型钩子仍会运行，因此 slug 这类派生字段仍会被填充：

```go
// database/seeders/users.go
package seeders

import (
	"context"

	"go.laravel.com/event"
	"go.laravel.com/model"

	"app/models"
)

func users(ctx context.Context) error {
	users := []models.User{
		{Name: "Taylor", Email: "taylor@laravel.com"},
		{Name: "Abigail", Email: "abigail@laravel.com"},
	}

	return model.CreateMany(event.Muted(ctx), users)
}
```

<a name="which-writes-run-hooks-and-events"></a>
### 哪些写入会运行钩子和事件

钩子和事件仅对操作模型实例的写入运行。批量查询写入、`model.Upsert` 和 `model.InsertMany` 直接在 SQL 中修改行而不加载模型，因此两者都会跳过：

| 写入 | 钩子 | 事件 |
| --- | --- | --- |
| `model.Create`、`model.CreateMany`、`model.CreateRelated` 和 `model.CreateManyRelated` | `Creating` | `Created` |
| `model.FirstOrCreate` | 插入时 `Creating` | 插入时 `Created` |
| `model.UpdateOrCreate` | 插入时 `Creating`，更新时 `Updating` | 插入时 `Created`，更新时 `Updated` |
| `model.Update`、`model.Save`、`model.Increment` 和 `model.Decrement` | `Updating` | `Updated` |
| `model.Delete` 和 `model.Destroy` | `Deleting` | 每个模型的 `Deleted` |
| `model.Upsert`、`model.InsertMany`，以及查询上的 `Update` / `Delete` | 无 | 无 |

<a name="testing"></a>
## 测试

在测试中，请用[工厂](/go/docs/factories)填充记录，调用你的路由，并用[数据库断言](/go/docs/testing#database-assertions)验证数据库状态。应用的 `tests.New` 辅助函数会[自动刷新数据库](/go/docs/testing#refreshing-the-database)，让每个测试都从干净的表结构开始：

```go
// tests/feature/posts_test.go
func TestUsersCanDeleteTheirPosts(t *testing.T) {
	client := tests.New(t)
	user := client.Create(factories.User)
	post := client.Create(factories.Post.For("user", user))

	client.ActingAs(&user).Delete(fmt.Sprintf("/posts/%d", post.ID)).AssertRedirect("/posts")

	client.AssertModelMissing(&post)
}
```

由于自增序列会跨测试持续递增，请针对工厂返回的 ID（例如 `post.ID`）断言，而不要使用 `1` 这样的硬编码数字。如需了解数据库断言、刷新和填充测试数据库以及测试模型事件的更多信息，请查看测试指南中的[数据库断言](/go/docs/testing#database-assertions)章节。
