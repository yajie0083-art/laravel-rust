# 数据库：表结构构建器

- [简介](#introduction)
- [表](#tables)
    - [创建表](#creating-tables)
    - [修改表](#changing-tables)
    - [重命名与删除表](#renaming-and-dropping-tables)
    - [表选项](#table-options)
- [列](#columns)
    - [列类型](#column-types)
    - [列修饰符](#column-modifiers)
    - [默认值](#defaults)
    - [生成列](#generated-columns)
    - [修改列](#changing-columns)
    - [重命名与删除列](#renaming-and-dropping-columns)
- [索引](#indexes)
    - [创建索引](#creating-indexes)
    - [重命名与删除索引](#renaming-and-dropping-indexes)
- [外键](#foreign-keys)
    - [关闭外键检查](#turning-foreign-key-checks-off)
- [检查约束](#check-constraints)
- [向量列](#vector-columns)
- [修改大表](#changing-large-tables)
- [检查表结构](#inspecting-the-schema)

<a name="introduction"></a>
## 简介

每种数据库对 `CREATE TABLE` 和 `ALTER TABLE` 的写法都略有不同，因此为 PostgreSQL 编写的 SQL 表可能无法在队友笔记本电脑上的 SQLite 数据库中运行。Laravel 的表结构构建器让你用 Go 一次性描述表、列和索引。随后 Laravel 会为你的数据库写出 SQL，因此同一份代码可以在 PostgreSQL、MySQL、MariaDB 和 SQLite 上运行。

你大多数时候会在[迁移](/go/docs/migrations)中使用表结构构建器。`schema` 包中的函数会修改 `ctx` 所运行数据库中的表，而在迁移中，它就是迁移的事务。例如，这个迁移向 `schema.Create` 传入一个描述 `posts` 表的函数：

```go
// database/migrations/2026_11_10_120000_create_posts_table.go
package migrations

import (
	"context"

	"go.laravel.com/schema"
)

func createPostsTable(ctx context.Context) error {
	return schema.Create(ctx, "posts", func(table *schema.Blueprint) {
		table.ID()
		table.ForeignID("user_id").Constrained().CascadeOnDelete()
		table.String("title")
		table.String("slug").Unique()
		table.Text("body").Nullable()
		table.Timestamp("published_at").Nullable()
		table.Timestamps()

		table.Index("user_id", "published_at")
	})
}
```

`schema` 包中的每个函数在你调用时立即执行其更改并返回错误，因此进行多项更改的迁移会在进行下一项更改之前检查每个错误：

```go
if err := schema.DropIfExists(ctx, "drafts"); err != nil {
	return err
}

return schema.Rename(ctx, "articles", "posts")
```

<a name="tables"></a>
## 表

<a name="creating-tables"></a>
### 创建表

要创建新表，请向 `schema.Create` 传入表名和一个函数。该函数接收一个 `*schema.Blueprint`，你把表的列、索引和外键添加到这个 blueprint 中：

```go
return schema.Create(ctx, "flights", func(table *schema.Blueprint) {
	table.ID()
	table.String("name")
	table.String("airline")
	table.Timestamps()
})
```

<a name="changing-tables"></a>
### 修改表

要修改已存在的表，请用同类的函数调用 `schema.Alter`。`Alter` 会把你定义的每一列添加到表中，而 `RenameColumn` 和 `DropColumn` 等方法则修改表中已有的列：

```go
return schema.Alter(ctx, "users", func(table *schema.Blueprint) {
	table.Integer("votes").Default(0)
	table.RenameColumn("bio", "about")
	table.DropColumn("legacy_flags")
})
```

SQLite 无法就地完成某些更改，例如修改或删除列，或添加外键。对于这些更改，Laravel 会替你重建表，并保留其行和索引。

<a name="renaming-and-dropping-tables"></a>
### 重命名与删除表

要给表一个新名称，请调用 `schema.Rename`。要删除表及其行，请调用 `schema.Drop` 或 `schema.DropIfExists`：

```go
if err := schema.Rename(ctx, "articles", "posts"); err != nil {
	return err
}

return schema.Drop(ctx, "legacy_posts")
```

表不存在时 `Drop` 会返回错误，而 `DropIfExists` 不会。重命名表不会重命名它的索引或外键，因此后续迁移会按它们的旧名称删除它们，例如 `articles_user_id_foreign`。

<a name="table-options"></a>
### 表选项

你可以在 `Create` 中为 blueprint 设置这些选项。MySQL 和 MariaDB 会使用全部选项，其他数据库会忽略它们不支持的选项：

| 方法 | 作用 |
| --- | --- |
| `table.Temporary()` | 创建临时表，只有当前数据库会话能看到它 |
| `table.Engine("InnoDB")` | 设置 MySQL 和 MariaDB 的存储引擎 |
| `table.Charset("utf8mb4")` | 设置 MySQL 和 MariaDB 的默认字符集 |
| `table.Collation("utf8mb4_unicode_ci")` | 设置 MySQL 和 MariaDB 的默认排序规则 |
| `table.Comment("Blog posts")` | 在 PostgreSQL、MySQL 和 MariaDB 上添加注释。它在 `Alter` 中同样有效 |

<a name="columns"></a>
## 列

<a name="column-types"></a>
### 列类型

blueprint 为每种常见列类型都有一个方法。除非方法以 `()` 显示，否则它接收列的名称：

| 方法 | 列 |
| --- | --- |
| `ID()` | 一个名为 `id` 的自增大整数主键 |
| `Increments`、`BigIncrements`、`MediumIncrements`、`SmallIncrements`、`TinyIncrements` | 对应大小的自增整数主键 |
| `Integer`、`BigInteger`、`MediumInteger`、`SmallInteger`、`TinyInteger` | 对应大小的整数 |
| `Float`、`Double` | 浮点数 |
| `Decimal(name, total, places)` | 精确小数，共 `total` 位，其中小数点后 `places` 位 |
| `Boolean` | 布尔值 |
| `Char`、`String` | 最多 255 个字符的文本。用 `.Length(n)` 设置其他长度 |
| `TinyText`、`Text`、`MediumText`、`LongText` | 更长的文本。只有 MySQL 和 MariaDB 区分这些大小 |
| `Enum(name, "draft", "published")` | 必须是所列值之一的文本 |
| `Set(name, "parking", "wifi")` | 所列值的任意组合，在 MySQL 和 MariaDB 上 |
| `JSON`、`JSONB` | JSON 文档。只有 PostgreSQL 区分 `JSONB` |
| `Date`、`Time`、`TimeTZ` | 日历日期或一天中的时间。只有 PostgreSQL 存储 `TimeTZ` 的时区 |
| `DateTime` | 不带时区的墙上时钟日期和时间，例如无论在哪里举行都定在 9:00 的预约 |
| `Timestamp` | 时间中的一个瞬间，Laravel 以 UTC 写入：在 PostgreSQL 上为 `timestamp`，在 MySQL、MariaDB 和 SQLite 上为 `datetime` |
| `Timestamps()` | 可为空的 `created_at` 和 `updated_at` 时间戳 |
| `SoftDeletes()` | 可为空的 `deleted_at` 时间戳 |
| `Year` | 年份 |
| `Binary` | 二进制数据 |
| `UUID`、`ULID` | UUID 或 ULID |
| `ForeignID`、`ForeignUUID`、`ForeignULID` | 另一张表的键，可直接用于[外键](#foreign-keys) |
| `IPAddress`、`MACAddress` | 网络地址 |
| `Geometry`、`Geography` | 空间值。PostgreSQL 需要 PostGIS 扩展 |
| `Vector(name, dimensions)` | 用于[向量列](#vector-columns)的固定长度嵌入向量 |
| `Morphs`、`UUIDMorphs`、`ULIDMorphs` 及其 `Nullable` 形式 | `{name}_type` 和 `{name}_id` 列，并在两者上建立索引 |
| `RememberToken()` | 可为空的 100 字符 `remember_token` |

每个列在每个数据库上都读取为相同的 Go 类型，无论你把它扫描到[模型](/go/docs/models)还是自己的结构体中：

| 列 | Go 类型 |
| --- | --- |
| `ID`、`ForeignID` 和各整数类型 | `int64`，或更小的整数如 `int32` |
| `Float`、`Double` | `float64` |
| `Decimal` | [`numeric.Decimal`](/go/docs/database#dates-times-and-decimals)，因此不会丢失任何位数 |
| `Boolean` | `bool` |
| `Char`、`String`、各文本类型、`Enum`、`Set`、`ULID` 和 `MACAddress` | `string` |
| `UUID`、`ForeignUUID` | `uuid.UUID`，来自标准库的 `uuid` 包 |
| `IPAddress` | `netip.Addr`，来自 `net/netip` |
| `JSON`、`JSONB` | 你在 [`db.JSON`](/go/docs/database#json-columns-and-types-of-your-own) 中自定义的类型，或 `string`、`[]byte` |
| `Date` | [`date.Date`](/go/docs/time#calendar-dates)，或 `time.Time` |
| `DateTime`、`Timestamp`，以及 `Timestamps()` 和 `SoftDeletes()` 的列 | `time.Time` |
| `Time`、`TimeTZ` | `string` |
| `Year` | `int64` |
| `Binary` | `[]byte` |
| `Vector` | `db.Vector` |

当列是 `.Nullable()` 时，请把它读取为其类型的指针，例如 `*string` 或 `*time.Time`。当列保存 NULL 时，该指针为 nil。

<a name="column-modifiers"></a>
### 列修饰符

除非你另有说明，列都是 `not null`。要更改列的定义，请把修饰符链式调用到列上。例如，这一列最多容纳 50 个字符、允许 NULL，并带有注释：

```go
return schema.Alter(ctx, "users", func(table *schema.Blueprint) {
	table.String("nickname").Length(50).Nullable().Comment("Shown next to posts")
})
```

| 修饰符 | 作用 |
| --- | --- |
| `.Nullable()` | 允许 NULL |
| `.Default(value)` | 为省略该列的插入设置列的[默认值](#defaults) |
| `.UseCurrent()` | 把日期或时间列默认为当前时间 |
| `.UseCurrentOnUpdate()` | 在 MySQL 和 MariaDB 上，每当行发生变化时把时间戳设为当前时间 |
| `.StoredAs(expr)`、`.VirtualAs(expr)` | 定义[生成列](#generated-columns) |
| `.Unsigned()` | 在 MySQL 和 MariaDB 上让数字无符号 |
| `.AutoIncrement()` | 让整数自增，这也会使它成为主键 |
| `.StartingValue(1000)` | 在 PostgreSQL、MySQL 和 MariaDB 上设置自增列的起始值 |
| `.Length(n)` | 设置 `String`、`Char` 或 `Binary` 列的长度 |
| `.Precision(n)` | 设置时间列保留的秒的小数位数，替代连接的[时间精度](/go/docs/database#time-precision)，或设置 `Float` 的位数 |
| `.Comment(text)` | 在 PostgreSQL、MySQL 和 MariaDB 上添加注释 |
| `.Charset(name)`、`.Collation(name)` | 在 MySQL 和 MariaDB 上设置文本列的字符集或排序规则 |
| `.After(column)`、`.First()` | 在 MySQL 和 MariaDB 上放置新列 |
| `.Invisible()` | 在 MySQL 和 MariaDB 上让列不出现在 `select *` 中 |
| `.Instant()`、`.Lock(schema.LockNone)` | 在 MySQL 和 MariaDB 上修改[大表](#changing-large-tables)而不复制其行或阻塞写入 |
| `.Primary()`、`.Unique()`、`.Index()`、`.FullText()`、`.SpatialIndex()` | 在列上添加[索引](#indexes) |

要在 MySQL 或 MariaDB 上把若干列添加到指定列之后，例如把地址的各行添加到 `password` 之后，请在 `table.After` 中定义它们。每列都紧跟前一列之后，因此这些列会保持你编写的顺序。其他数据库会把列添加到表的末尾：

```go
return schema.Alter(ctx, "users", func(table *schema.Blueprint) {
	table.After("password", func(table *schema.Blueprint) {
		table.String("address_line1")
		table.String("address_line2").Nullable()
		table.String("city")
	})
})
```

<a name="defaults"></a>
### 默认值

当插入省略某列时，默认值会填充该列。`.Default` 接收字符串、数字、布尔值或来自 `db.Raw` 的原始表达式。Laravel 会把字符串、数字或布尔值转义为你数据库的字面量，并把 `db.Raw` 表达式按你写的样子复制到 SQL 中：

```go
return schema.Create(ctx, "flights", func(table *schema.Blueprint) {
	table.ID()
	table.String("status").Default("scheduled")
	table.Integer("seats").Default(180)
	table.Boolean("international").Default(false)
	table.JSON("movies").Default("[]")
	table.Date("booked_on").Default(db.Raw("(current_date)"))
})
```

MySQL 只接受带括号的表达式默认值，例如本例中的 `(current_date)`，PostgreSQL 和 SQLite 也接受括号。

要让[模型](/go/docs/models)在插入时省略某列以便应用数据库的默认值，请给模型的字段打上 [`db:",default"`](/go/docs/models#database-defaults) 标签。

<a name="generated-columns"></a>
### 生成列

有时一列的值总是由同一行中的其他列推导而来，例如订单项的总价。生成列让数据库替你计算该值。请把 SQL 表达式传给 `StoredAs` 或 `VirtualAs`：

```go
return schema.Create(ctx, "line_items", func(table *schema.Blueprint) {
	table.ID()
	table.Integer("price")
	table.Integer("quantity")
	table.Integer("total").StoredAs("price * quantity")
})
```

`StoredAs` 在插入或更新行时计算值，并把值存储在表中。`VirtualAs` 在你每次读取该列时计算值，在 PostgreSQL 上需要 PostgreSQL 18 或更高版本。

<a name="changing-columns"></a>
### 修改列

要修改现有列的类型或修饰符，请在 `Alter` 中重新定义该列，并以 `.Change()` 结束链式调用：

```go
return schema.Alter(ctx, "users", func(table *schema.Blueprint) {
	table.String("name").Length(100).Nullable().Change()
})
```

新定义会替换旧定义，因此请列出该列应保留的每个修饰符。例如，一个可为空的列如果你不再标记 `.Nullable()`，就会变成 `not null`。

当 PostgreSQL 无法自行把列的现有值转换为新类型时，请把转换传给 `.Using`：

```go
table.Date("birthday").Change().Using("birthday::date")
```

<a name="renaming-and-dropping-columns"></a>
### 重命名与删除列

要重命名或删除列，请在 `Alter` 中调用 `RenameColumn` 和 `DropColumn`：

```go
return schema.Alter(ctx, "users", func(table *schema.Blueprint) {
	table.RenameColumn("bio", "about")
	table.DropColumn("legacy_flags", "legacy_notes")
})
```

`DropColumn` 接收一个或多个名称，并且也会删除这些列上的索引。你也可以调用 `DropTimestamps`、`DropSoftDeletes`、`DropRememberToken` 和 `DropMorphs` 来删除 `Timestamps`、`SoftDeletes`、`RememberToken` 和 `Morphs` 添加的列。

<a name="indexes"></a>
## 索引

<a name="creating-indexes"></a>
### 创建索引

索引让数据库无需读取整张表就能找到行，唯一索引还会拒绝具有相同值的第二行。你可以用列修饰符在一列上添加索引，或用 blueprint 方法在多列上添加索引：

```go
return schema.Create(ctx, "users", func(table *schema.Blueprint) {
	table.ID()
	table.String("email").Unique()
	table.ForeignID("team_id")
	table.Timestamps()

	table.Index("team_id", "created_at")
})
```

| 方法 | 索引 |
| --- | --- |
| `Primary(columns...)` | 主键 |
| `Unique(columns...)` | 唯一索引 |
| `Index(columns...)` | 普通索引 |
| `FullText(columns...)` | 用于[全文搜索](/go/docs/queries#full-text-search)的全文索引，在 PostgreSQL、MySQL 和 MariaDB 上 |
| `SpatialIndex(columns...)` | `Geometry` 或 `Geography` 列上的空间索引，SQLite 除外 |
| `VectorIndex(column)` | 用于[向量相似度](/go/docs/queries#vector-similarity)搜索的余弦距离索引，在 PostgreSQL 和 MariaDB 上 |

Laravel 把索引命名为 `{table}_{columns}_{kind}`，例如 `users_email_unique` 或 `users_team_id_created_at_index`。要给索引另一个名称，请调用 `.Name`：

```go
table.Unique("team_id", "email").Name("users_team_email_unique")
```

要选择索引算法，例如为 PostgreSQL 的 `JSONB` 列选择 `gin`，请调用 `.Algorithm`：

```go
table.Index("attributes").Algorithm("gin")
```

在 PostgreSQL 上，全文索引默认使用 `english` 文本搜索配置。要使用其他配置，请在索引上调用 `.Language("simple")`，并给你的[全文搜索](/go/docs/queries#full-text-search)指定相同的语言，以便搜索能够使用该索引。

<a name="renaming-and-dropping-indexes"></a>
### 重命名与删除索引

要删除或重命名索引，请在 `Alter` 中传入索引的名称：

```go
return schema.Alter(ctx, "users", func(table *schema.Blueprint) {
	table.DropUnique("users_email_unique")
	table.DropIndex("users_team_id_created_at_index")
	table.RenameIndex("users_name_index", "users_display_name_index")
})
```

请使用与索引种类匹配的删除方法：唯一索引用 `DropUnique`，全文索引、空间索引和向量索引用 `DropFullText`、`DropSpatialIndex` 或 `DropVectorIndex`，普通索引用 `DropIndex`。`DropPrimary()` 不接受参数，因为一张表只有一个主键。

<a name="foreign-keys"></a>
## 外键

外键让数据库检查某一行的键指向了确实存在的行。例如，每篇文章都属于一个用户，因此文章的 `user_id` 应始终匹配某个用户的 `id`。`Constrained` 为键列添加外键，并根据列名找到被引用的表，因此 `user_id` 引用 `users` 上的 `id`：

```go
return schema.Create(ctx, "posts", func(table *schema.Blueprint) {
	table.ID()
	table.ForeignID("user_id").Constrained().CascadeOnDelete()
})
```

当列名与表名不匹配时，请调用 `References` 并传入表名，如果被引用的列不是 `id`，也一并传入。要在已经定义好的列上添加外键，例如由多列组成的键，请把列传给 `Foreign`。请把 `.Nullable()` 等列修饰符链在 `Constrained` 或 `References` 之前，因为这些方法返回的是外键而不是列：

```go
table.ForeignID("author_id").Nullable().References("users").NullOnDelete()
table.ForeignUUID("team_uuid").References("teams", "uuid")
table.Foreign("order_number").References("orders", "number").CascadeOnUpdate()
```

当被引用的行被删除或其键发生变化时，数据库需要知道如何处理引用它的行。用这些方法选择：

| 方法 | 作用 |
| --- | --- |
| `CascadeOnDelete()`、`CascadeOnUpdate()` | 删除该行，或更改其键 |
| `RestrictOnDelete()`、`RestrictOnUpdate()` | 拒绝该更改 |
| `NullOnDelete()`、`NullOnUpdate()` | 把键设为 NULL |
| `NoActionOnDelete()`、`NoActionOnUpdate()` | 拒绝该更改，在语句结束时检查 |

Laravel 把外键命名为 `{table}_{columns}_foreign`，例如 `posts_user_id_foreign`，你可以用 `.Name` 给它另一个名称。要删除外键，请把它的名称传给 `DropForeign`。要同时删除外键及其列，请用列名调用 `DropConstrainedForeignID`：

```go
table.DropForeign("posts_user_id_foreign")
table.DropConstrainedForeignID("author_id")
```

<a name="turning-foreign-key-checks-off"></a>
### 关闭外键检查

当你清空或填充相关联的表时，外键会强迫你遵守顺序。例如，你必须先删除评论，再删除它们所属的文章。`schema.WithoutForeignKeyConstraints` 在关闭外键检查的事务中运行你的函数，并在事务结束时重新打开检查，即使你的函数返回错误。你可以在迁移、[填充器](/go/docs/seeding)或控制台命令中调用它：

```go
err := schema.WithoutForeignKeyConstraints(ctx, func(ctx context.Context) error {
	if _, err := db.Table("posts").Delete(ctx); err != nil {
		return err
	}

	_, err := db.Table("comments").Delete(ctx)

	return err
})
```

请用函数的 `ctx` 运行其中的查询，因为只有该事务的连接上关闭了检查。

在 PostgreSQL 和 SQLite 上，函数返回时每个引用都必须再次有效。SQLite 会在提交前检查每个引用。PostgreSQL 无法关闭检查，因此它只会把用 `.Deferrable()` 创建的外键的检查推迟到提交时：

```go
table.ForeignID("post_id").Constrained().Deferrable()
```

<a name="check-constraints"></a>
## 检查约束

检查约束是每一行都必须满足的条件，例如商品价格永远不为负。无论哪段代码写入该行，数据库都会拒绝任何违反该条件的插入或更新。请给检查一个名称，并用 SQL 写出它的条件：

```go
return schema.Create(ctx, "products", func(table *schema.Blueprint) {
	table.ID()
	table.Decimal("price", 8, 2)
	table.Check("products_price_check", "price >= 0")
})
```

检查的条件不能接受绑定参数，因此请把每个值写进 SQL。要删除检查，请在 `Alter` 中把它的名称传给 `table.DropCheck("products_price_check")`。

<a name="vector-columns"></a>
## 向量列

如果你的应用按含义搜索文档，例如查找与用户问题相似的帮助文章，你会把每篇文档的嵌入向量存储在向量列中。向量列保存你的 AI 模型嵌入向量的维度数，并与[向量相似度](/go/docs/queries#vector-similarity)查询配合使用。向量列可在带 pgvector 扩展的 PostgreSQL 上以及 MariaDB 11.7 或更高版本上使用。

在 PostgreSQL 上，如果数据库还没有该扩展，`schema.EnsureVectorExtension` 会安装 pgvector。MariaDB 内置向量支持，因此在 MariaDB 上该函数什么也不做：

```go
func createDocumentsTable(ctx context.Context) error {
	if err := schema.EnsureVectorExtension(ctx); err != nil {
		return err
	}

	return schema.Create(ctx, "documents", func(table *schema.Blueprint) {
		table.ID()
		table.String("title")
		table.Vector("embedding", 1536).Index()
	})
}
```

在向量列上调用 `.Index()` 会添加余弦距离索引，因此相似度搜索无需读取每一行。要为已存在的向量列建立索引，请在 `Alter` 中调用 `table.VectorIndex("embedding")` 而不是 `table.Index("embedding")`。MariaDB 每张表最多为一个向量列建立索引，并且该列必须是 `not null`。

<a name="changing-large-tables"></a>
## 修改大表

在新表上瞬间完成的更改，在繁忙的生产表上可能会阻塞数分钟，因为数据库要复制其行或对其加锁。PostgreSQL、MySQL 和 MariaDB 各自提供了一些选项，让你在修改表时保持表可用。

在 PostgreSQL 上，构建索引会阻塞对表的写入，直到索引就绪。调用 `.Online()` 可并发构建索引，让写入继续进行。PostgreSQL 无法在事务内并发构建索引，因此在 `All` 中为迁移条目设置 `NoTransaction` 来[在没有事务的情况下运行迁移](/go/docs/migrations#running-a-migration-without-a-transaction)。其他数据库会忽略 `.Online()`：

```go
// database/migrations/migrations.go
var All = []db.Migration{
	// ...
	{Name: "2026_11_12_090000_index_users_last_seen_at", Run: indexUsersLastSeenAt, NoTransaction: true},
}
```

```go
// database/migrations/2026_11_12_090000_index_users_last_seen_at.go
func indexUsersLastSeenAt(ctx context.Context) error {
	return schema.Alter(ctx, "users", func(table *schema.Blueprint) {
		table.Index("last_seen_at").Online()
	})
}
```

在 MySQL 和 MariaDB 上，`.Instant()` 只修改表的元数据来添加、修改或删除列，而不复制其行。在列、索引或外键上调用 `.Lock(...)` 可设置数据库在执行更改时最多可取的锁：`schema.LockNone` 允许读写继续，`schema.LockShared` 允许读继续而写入等待。如果数据库无法在这些限制内完成更改，语句会失败而不是复制或锁定表，因此你能在部署卡住之前发现问题。其他数据库会忽略这两者：

```go
return schema.Alter(ctx, "orders", func(table *schema.Blueprint) {
	table.String("coupon").Nullable().Instant()
	table.Index("coupon").Lock(schema.LockNone)
	table.DropColumn("legacy_notes").Instant()
})
```

<a name="inspecting-the-schema"></a>
## 检查表结构

有时迁移需要知道数据库已有什么，例如较早的部署是否手工添加了某一列。`schema.HasTable` 和 `schema.HasColumn` 会读取数据库的当前表结构：

```go
has, err := schema.HasColumn(ctx, "users", "email")
if err != nil {
	return err
}
if !has {
	return schema.Alter(ctx, "users", func(table *schema.Blueprint) {
		table.String("email").Nullable()
	})
}

return nil
```

`schema` 包提供这些函数来读取数据库的表结构：

| 函数 | 返回 |
| --- | --- |
| `HasTable(ctx, table)` | 表是否存在 |
| `HasColumn(ctx, table, column)`、`HasColumns(ctx, table, columns...)` | 表是否有该列，或是否拥有所有指定的列 |
| `HasView(ctx, view)` | 视图是否存在 |
| `HasIndex(ctx, table, nameOrColumns...)`、`HasUnique(...)` | 表是否有该名称的索引或唯一索引，或在指定列（按顺序）上的索引 |
| `Tables(ctx)`、`Views(ctx)` | 数据库的表和视图 |
| `Columns(ctx, table)`、`Indexes(ctx, table)`、`ForeignKeys(ctx, table)` | 表的列、索引和外键 |
| `Types(ctx)` | PostgreSQL 数据库自己的类型，例如它的枚举 |

`Columns` 会按数据库报告的样子返回每个列的类型和默认值，因此同一个列在 PostgreSQL、MySQL、MariaDB 和 SQLite 上的读取结果不同。
