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
- [查看表结构](#inspecting-the-schema)

<a name="introduction"></a>
## 简介

每种数据库引擎用于 `CREATE TABLE` 和 `ALTER TABLE` 的 DDL 语法都略有不同，因此为 PostgreSQL 编写的原生表结构 SQL 在本地测试所用的 SQLite 数据库上可能会失败。Laravel 的表结构构建器让你用 Rust 一次性定义表、列和索引，同时为 PostgreSQL、MySQL、MariaDB 和 SQLite 生成各自数据库专用的 SQL。

大部分表结构变更都写在[数据库迁移](/rust/docs/migrations)里。你可以在迁移的事务上调用 `schema()` 来创建或修改表：

```rust
// database/migrations/2026_10_27_143000_create_posts_table.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("posts", |table| {
            table.id();
            table.foreign_id("user_id").constrained().cascade_on_delete();
            table.string("title");
            table.string("slug").unique();
            table.text("body").nullable();
            table.timestamp("published_at").nullable();
            table.timestamps();

            table.index(["user_id", "published_at"]);
        })
        .await
}
```

每个表结构操作都会在你 `.await` 它时执行，因此在迁移的 `migrate` 函数中，每追加一条语句都要重新调用 `tx.schema()`：

```rust
tx.schema().drop_if_exists("drafts").await?;
tx.schema().rename("articles", "posts").await?;
```

如果你想在不执行的情况下查看某个表结构操作会执行什么 SQL，请调用 `to_sql()`，而不是 await 它。

<a name="tables"></a>
## 表

<a name="creating-tables"></a>
### 创建表

要创建新的数据库表，请把表名和一个闭包传给 `create`。该闭包会收到一个 `Blueprint` 实例，你可以用它定义表的列、索引和约束：

```rust
tx.schema()
    .create("flights", |table| {
        table.id();
        table.string("name");
        table.string("airline");
        table.timestamps();
    })
    .await?;
```

<a name="changing-tables"></a>
### 修改表

要修改已有的表，请调用 `alter`，传入表名和一个 `Blueprint` 闭包。在 `alter` 中定义列会把列添加到表中，而 `rename_column`、`drop_column` 之类的方法则用于修改已有的列：

```rust
tx.schema()
    .alter("users", |table| {
        table.integer("votes").default(0);
        table.rename_column("bio", "about");
        table.drop_column("legacy_flags");
    })
    .await?;
```

SQLite 无法就地执行某些修改，例如更改列类型或添加外键。对于这类操作，Laravel 会自动重建该表，同时保留其中的行和索引。

<a name="renaming-and-dropping-tables"></a>
### 重命名与删除表

用 `rename` 重命名已有的表，用 `drop` 或 `drop_if_exists` 删除表及其数据：

```rust
tx.schema().rename("posts", "articles").await?;
tx.schema().drop("articles").await?;
tx.schema().drop_if_exists("drafts").await?;
```

表不存在时，调用 `drop` 会返回错误，而 `drop_if_exists` 会静默成功。由于重命名表并不会重命名它已有的索引或外键（例如 `posts_user_id_foreign`），如果你打算在后续迁移中删除它们，请使用它们原来的名称。

<a name="table-options"></a>
### 表选项

你可以在 `create` 中配置下列表选项。MySQL 和 MariaDB 支持全部选项，其他数据库会忽略它们不支持的选项：

| 方法 | 作用 |
| --- | --- |
| `table.temporary()` | 创建临时表，只有当前数据库会话能看到它 |
| `table.engine("InnoDB")` | 设置 MySQL 和 MariaDB 的存储引擎 |
| `table.charset("utf8mb4")` | 设置 MySQL 和 MariaDB 的默认字符集 |
| `table.collation("utf8mb4_unicode_ci")` | 设置 MySQL 和 MariaDB 的默认排序规则 |
| `table.comment("Blog posts")` | 在 PostgreSQL、MySQL 和 MariaDB 上添加注释。它在 `alter` 中同样有效 |

<a name="columns"></a>
## 列

<a name="column-types"></a>
### 列类型

表结构构建器提供了向表的 blueprint 添加各种常见列类型的方法。除非标注了 `()`，否则每个方法都接受列名：

| 方法 | 列 |
| --- | --- |
| `id()` | 名为 `id`、自增的大整数主键 |
| `increments`, `big_increments`, `medium_increments`, `small_increments`, `tiny_increments` | 该尺寸的自增整数主键 |
| `integer`, `big_integer`, `medium_integer`, `small_integer`, `tiny_integer` | 该尺寸的整数 |
| `float`, `double` | 浮点数 |
| `decimal(name, total, places)` | 精确小数，共 `total` 位，其中小数点后 `places` 位 |
| `boolean` | 布尔值 |
| `char`, `string` | 最多 255 个字符的文本。可用 `.length(n)` 设置其他长度 |
| `tiny_text`, `text`, `medium_text`, `long_text` | 更长的文本。只有 MySQL 和 MariaDB 区分这些尺寸 |
| `enumeration(name, ["draft", "published"])` | 限定为所列允许值的文本 |
| `set(name, values)` | MySQL 和 MariaDB 的 `set` |
| `json`, `jsonb` | JSON 文档。只有 PostgreSQL 区分 `jsonb` |
| `date`, `time`, `time_tz` | 日历日期或一天中的时间。只有 PostgreSQL 会存储 `time_tz` 的时区 |
| `date_time` | 不带时区的本地日期和时间，例如不论在何处举行都定在 9:00 的约会 |
| `timestamp` | 某个时刻，Laravel 以 UTC 写入：在 PostgreSQL 上是 `timestamp`，在 MySQL、MariaDB 和 SQLite 上是 `datetime` |
| `timestamps()` | 可为空的 `created_at` 和 `updated_at` 时间戳 |
| `soft_deletes()` | 可为空的 `deleted_at` 时间戳 |
| `year` | 年份 |
| `binary` | 二进制数据 |
| `uuid`, `ulid` | UUID 或 ULID |
| `foreign_id`, `foreign_uuid`, `foreign_ulid` | 另一张表的键，可直接用于[外键](#foreign-keys) |
| `ip_address`, `mac_address` | 网络地址，以文本存储 |
| `geometry`, `geography` | 空间值。PostgreSQL 需要 PostGIS 扩展 |
| `vector(name, dimensions)` | 用于[向量列](#vector-columns)的定长嵌入 |
| `morphs`, `uuid_morphs`, `ulid_morphs` 及其 `nullable_` 形式 | `{name}_type` 和 `{name}_id` 列，并在两者上建立索引 |
| `remember_token()` | 可为空的 100 字符 `remember_token` |

无论你把它映射到[模型](/rust/docs/models)还是 [`db::FromRow`](/rust/docs/database#mapping-rows-to-structs) 结构体，每一列在所有受支持的数据库上都会解码为相同的 Rust 类型：

| 列 | Rust 类型 |
| --- | --- |
| `id`、`foreign_id` 以及各种整数 | `i64`，或更小的整数类型，例如 `i32` |
| `float`, `double` | `f64` |
| `decimal` | `laravel::numeric::Decimal` |
| `boolean` | `bool` |
| `char`、`string`、各种文本类型、`enumeration`、`set` 和 `mac_address` | `String` |
| `json`, `jsonb` | `serde_json::Value`，或在 `db::Json<T>` 中使用你自己的类型 |
| `date` | `laravel::time::civil::Date` |
| `time`, `time_tz` | `laravel::time::civil::Time` |
| `timestamps()`、`soft_deletes()` 以及其他日期和时间类型 | `laravel::time::Timestamp`，本地时间则为 `civil::DateTime` |
| `year` | `i32` |
| `binary` | `Vec<u8>` |
| `uuid`, `foreign_uuid` | `laravel::str::Uuid` |
| `ulid`, `foreign_ulid` | `laravel::str::Ulid` |
| `ip_address` | `std::net::IpAddr` |
| `vector` | `laravel::db::Vector` |

当列被标记为 `.nullable()` 时，请把对应的 Rust 字段类型包在 `Option<T>` 中。

<a name="column-modifiers"></a>
### 列修饰符

列默认是 `NOT NULL`。链式调用列修饰符可以自定义列的定义：

```rust
tx.schema()
    .alter("users", |table| {
        table.string("nickname").length(50).nullable().comment("Shown next to posts");
    })
    .await?;
```

| 修饰符 | 作用 |
| --- | --- |
| `.nullable()` | 允许 NULL |
| `.default(value)` | 设置插入时省略该列所用的[默认值](#defaults) |
| `.use_current()` | 让日期或时间列默认取当前时间 |
| `.use_current_on_update()` | 在 MySQL 和 MariaDB 上，每当所在行发生变化时把时间戳设为当前时间 |
| `.stored_as(expr)`, `.virtual_as(expr)` | 定义[生成列](#generated-columns) |
| `.unsigned()` | 在 MySQL 和 MariaDB 上把整数设为无符号 |
| `.auto_increment()` | 让整数自增，这同时会使它成为主键 |
| `.starting_value(1000)` | 在 PostgreSQL、MySQL 和 MariaDB 上设置自增列的起始值 |
| `.length(n)` | 设置 `string`、`char` 或 `binary` 列的长度 |
| `.precision(n)` | 设置时间列秒的小数位数（覆盖连接的[时间精度](/rust/docs/database#time-precision)），或设置浮点位宽 |
| `.comment(text)` | 在 PostgreSQL、MySQL 和 MariaDB 上添加注释 |
| `.charset(name)`, `.collation(name)` | 在 MySQL 和 MariaDB 上设置文本列的字符集或排序规则 |
| `.after(column)`, `.first()` | 在 MySQL 和 MariaDB 上放置新列 |
| `.invisible()` | 在 MySQL 和 MariaDB 上让该列不出现在 `select *` 中 |
| `.instant()`, `.lock(Lock::None)` | 在 MySQL 和 MariaDB 上修改[大表](#changing-large-tables)时不复制行、不阻塞写入 |
| `.primary()`, `.unique()`, `.index()`, `.full_text()`, `.spatial_index()` | 在该列上添加[索引](#indexes) |

在 MySQL 和 MariaDB 上，如果要在某个列之后放置多个新列，请把它们放进 `table.after(column, |table| { .. })`，其中每一列都会紧跟在上一列之后：

```rust
table.after("password", |table| {
    table.string("address_line1");
    table.string("address_line2").nullable();
    table.string("city");
});
```

<a name="defaults"></a>
### 默认值

插入语句省略某列时，默认值会为该列填入值。`.default` 接受字面值或原生表达式。`0`、`false` 或 `"draft"` 之类的字面值会按当前数据库进行转义，而 `db::raw!` 表达式则原样输出：

```rust
use laravel::db;

tx.schema()
    .create("flights", |table| {
        table.id();
        table.string("status").default("scheduled");
        table.integer("seats").default(180);
        table.boolean("international").default(false);
        table.json("movies").default("[]");
        table.date("booked_on").default(db::raw!("current_date"));
    })
    .await?;
```

当你给模型的字段标注 [`#[default]`](/rust/docs/models#table-and-column-names) 时，模型会读取该列在数据库中的默认值。

<a name="generated-columns"></a>
### 生成列

生成列会自动从同一行的其他列推导出自己的值。请把用 `col` 构建的表达式传给 `stored_as` 或 `virtual_as`：

```rust
use laravel::db::col;

tx.schema()
    .create("line_items", |table| {
        table.id();
        table.integer("price");
        table.integer("quantity");
        table.integer("total").stored_as(col("price") * col("quantity"));
    })
    .await?;
```

每当插入或更新行时，`stored_as` 都会计算并持久化该值。`virtual_as` 在读取时计算值，在 PostgreSQL 上使用时需要 PostgreSQL 18 或更高版本。

<a name="changing-columns"></a>
### 修改列

要修改已有列的类型或属性，请在 `alter` 中重新定义它，并链式调用 `.change()`：

```rust
tx.schema()
    .alter("users", |table| {
        table.string("name").length(100).nullable().change();
    })
    .await?;
```

因为 `.change()` 会替换列的完整定义，所以要写上该列应当保留的每一个修饰符。任何被你省略的修饰符都会被移除；例如省略 `.nullable()` 会把可为空的列改回 `NOT NULL`。

在 PostgreSQL 上更改列类型需要显式转换时，请链式调用 `.using(...)` 来转换已有的值：

```rust
use laravel::db;

table.date("birthday").change().using(db::raw!("birthday::date"));
```

<a name="renaming-and-dropping-columns"></a>
### 重命名与删除列

在 `alter` 中使用 `rename_column` 和 `drop_column` 可以重命名或删除表中已有的列：

```rust
tx.schema()
    .alter("users", |table| {
        table.rename_column("bio", "about");
        table.drop_column(["legacy_flags", "legacy_notes"]);
    })
    .await?;
```

`drop_column` 接受单个列名或列名列表。当你从复合索引中删除一列时，MySQL 和 MariaDB 可以把索引保留在剩余的列上。如果你希望在所有数据库上都删除该索引，请先删除索引。

你也可以使用 `drop_timestamps`、`drop_soft_deletes`、`drop_remember_token` 和 `drop_morphs` 来删除由对应辅助方法创建的列。

<a name="indexes"></a>
## 索引

<a name="creating-indexes"></a>
### 创建索引

索引让数据库无需扫描整张表就能定位匹配的行，而唯一索引还能防止出现重复值。你可以用列修饰符在单个列上附加索引，也可以在 blueprint 上定义跨多列的复合索引：

```rust
tx.schema()
    .create("users", |table| {
        table.id();
        table.string("email").unique();
        table.foreign_id("team_id");
        table.timestamps();

        table.index(["team_id", "created_at"]);
    })
    .await?;
```

| 方法 | 索引 |
| --- | --- |
| `primary(columns)` | 主键 |
| `unique(columns)` | 唯一索引 |
| `index(columns)` | 普通索引 |
| `full_text(columns)` | 用于 [`db::search`](/rust/docs/queries#full-text-search) 的全文索引，支持 PostgreSQL、MySQL 和 MariaDB |
| `spatial_index(columns)` | 空间索引，SQLite 除外 |
| `vector_index(column)` | 用于[向量列](#vector-columns)的余弦距离索引 |

Laravel 按 `{table}_{columns}_{kind}` 的约定生成索引名，例如 `users_email_unique` 或 `users_team_id_created_at_index`。你可以用 `.name(..)` 指定自定义名称：

```rust
table.unique(["team_id", "email"]).name("users_team_email_unique");
```

要选择特定的索引算法，例如为 PostgreSQL 的 `jsonb` 列使用 `gin`，请链式调用 `.algorithm(..)`：

```rust
table.index("attributes").algorithm("gin");
```

在 PostgreSQL 上，全文索引默认使用 `english` 文本搜索配置。要使用其他配置，请在索引上链式调用 `.language("simple")`，并把相同的语言传给 [`db::search`](/rust/docs/queries#full-text-search)，这样查询才能用上该索引。

<a name="renaming-and-dropping-indexes"></a>
### 重命名与删除索引

要删除索引，你可以传入它的显式名称，或传入被索引的列列表，让 Laravel 推导出约定的名称：

```rust
tx.schema()
    .alter("users", |table| {
        table.drop_unique(["email"]);
        table.drop_index("users_team_id_created_at_index");
        table.rename_index("users_name_index", "users_display_name_index");
    })
    .await?;
```

除了 `drop_index` 和 `drop_unique`，blueprint 还提供 `drop_full_text`、`drop_spatial_index`、`drop_vector_index` 和 `drop_primary()`（它不接受参数，因为一张表只有一个主键）。

<a name="foreign-keys"></a>
## 外键

外键约束用于维护跨表的引用完整性。调用 `constrained` 会根据列名推断被引用的表，因此 `user_id` 会自动引用 `users` 上的 `id`：

```rust
tx.schema()
    .create("posts", |table| {
        table.id();
        table.foreign_id("user_id").constrained().cascade_on_delete();
    })
    .await?;
```

用 `references` 指定明确的目标表，用 `.column(..)` 引用 `id` 之外的列，或用 `foreign` 处理复合键。请把 `.nullable()` 之类的列修饰符链式调用在 `constrained` 或 `references` 之前，因为这些方法会把构建器切换到外键约束：

```rust
table.foreign_id("author_id").nullable().references("users").null_on_delete();
table.foreign_uuid("team_uuid").references("teams").column("uuid");
table.foreign(["order_number"]).references("orders", ["number"]).cascade_on_update();
```

用以下方法配置删除和更新动作：

| 方法 | 作用 |
| --- | --- |
| `cascade_on_delete()`, `cascade_on_update()` | 删除该行，或更改它的键 |
| `restrict_on_delete()`, `restrict_on_update()` | 拒绝该变更 |
| `null_on_delete()`, `null_on_update()` | 把键设为 NULL |
| `no_action_on_delete()`, `no_action_on_update()` | 拒绝该变更，在语句结束时检查 |

Laravel 按 `{table}_{columns}_foreign` 的约定生成外键名（例如 `posts_user_id_foreign`），你也可以用 `.name(..)` 指定自定义名称。你可以按名称或按列删除外键，或调用 `drop_constrained_foreign_id` 一步删除约束及其列：

```rust
table.drop_foreign("posts_user_id_foreign");
table.drop_foreign(["user_id"]);
table.drop_constrained_foreign_id("author_id");
```

<a name="turning-foreign-key-checks-off"></a>
### 关闭外键检查

在清空或填充相关联的表时，外键约束可能会迫使你采用别扭的执行顺序。`without_foreign_key_constraints` 会在禁用外键检查的事务中运行你的回调，并在事务结束时自动恢复检查，即使回调返回错误也是如此。请在某个连接的表结构上调用它，例如在填充器或控制台命令中：

```rust
use laravel::db;

db::default_connection()?
    .schema()
    .without_foreign_key_constraints(async |_| {
        db::table("posts").truncate().await?;
        db::table("users").truncate().await
    })
    .await?;
```

在 PostgreSQL 和 SQLite 上，事务提交前所有外键引用必须重新变为有效。SQLite 在提交时校验每一个引用，而 PostgreSQL 只对用 `.deferrable()` 创建的外键推迟检查。

<a name="check-constraints"></a>
## 检查约束

检查约束对写入表的每一行强制执行一个条件，例如确保商品价格永不为负。数据库会拒绝任何违反该约束的插入或更新。请使用[查询构建器条件 API](/rust/docs/queries#conditions)构建表达式：

```rust
use laravel::db::col;

tx.schema()
    .create("products", |table| {
        table.id();
        table.decimal("price", 8, 2);
        table.check("products_price_check", col("price").ge(0));
    })
    .await?;
```

要移除已有的检查约束，请调用 `table.drop_check("products_price_check")`。

<a name="vector-columns"></a>
## 向量列

向量列存储定长嵌入，用于[向量相似度](/rust/docs/queries#vector-similarity)查询。PostgreSQL（配合 `pgvector` 扩展）以及 MariaDB 11.7 或更高版本支持向量列。在 PostgreSQL 上，请先在服务器上安装 `pgvector`，然后调用 `ensure_vector_extension` 为你的数据库启用它。MariaDB 内置向量支持，因此可以跳过这一步：

```rust
use laravel::db::Driver;

if tx.driver() == Driver::Postgres {
    tx.schema().ensure_vector_extension().await?;
}

tx.schema()
    .create("documents", |table| {
        table.id();
        table.string("title");
        table.vector("embedding", 3).index();
    })
    .await?;
```

请使用你的嵌入模型返回的维度数。这个示例使用的是[向量相似度示例](/rust/docs/queries#vector-similarity)中的三维嵌入。

直接在 `vector` 列上链式调用 `.index()` 会自动创建余弦距离向量索引（在 PostgreSQL 上是使用 `vector_cosine_ops` 的 HNSW，在 MariaDB 上是 `VECTOR INDEX ... DISTANCE=cosine`）。在 `alter` 中为已有的列添加向量索引时，请调用 `table.vector_index("embedding")`，而不是 `table.index("embedding")`。MariaDB 每张表最多支持为一个向量列建立索引，并且该列必须是 `NOT NULL`。

<a name="changing-large-tables"></a>
## 修改大表

在新表上瞬间完成的变更，如果数据库需要重写行或锁住写入，可能会让繁忙的生产表阻塞数分钟。每种数据库引擎都提供了特定选项，让表在变更期间保持可用。

在 PostgreSQL 上，创建索引通常会阻塞对表的写入，直到索引构建完成。链式调用 `.online()` 会生成 `CREATE INDEX CONCURRENTLY`，使写入可以继续。由于 PostgreSQL 不允许在事务中并发创建索引，请把它放在接受 `&AnyConnection` 的[非事务迁移](/rust/docs/migrations#running-a-migration-without-a-transaction)中。其他数据库会忽略 `.online()`：

```rust
use laravel::db::AnyConnection;

pub async fn migrate(db: &AnyConnection) -> laravel::Result<()> {
    db.schema()
        .alter("users", |table| {
            table.index("last_seen_at").online();
        })
        .await
}
```

在 MySQL 和 MariaDB 上，链式调用 `.instant()` 时，添加、修改或删除列只更新表的元数据，不复制行。在列、索引或外键上链式调用 `.lock(..)` 会限制该语句允许的加锁级别：`Lock::None` 允许并发读写，`Lock::Shared` 允许并发读。如果数据库无法在这些约束下执行该操作，语句会失败，而不是复制或锁定整张表。其他数据库会忽略这两个选项：

```rust
use laravel::db::schema::Lock;

tx.schema()
    .alter("orders", |table| {
        table.string("coupon").nullable().instant();
        table.index("coupon").lock(Lock::None);
    })
    .await?;
```

<a name="inspecting-the-schema"></a>
## 查看表结构

你可以在迁移或控制台命令中查看数据库已有的表、列和索引：

```rust
if !tx.schema().has_table("flights").await? {
    // ...
}

if tx.schema().has_column("users", "email").await? {
    // ...
}
```

| 方法 | 返回 |
| --- | --- |
| `has_table(table)` | 表是否存在 |
| `has_column(table, column)`, `has_columns(table, columns)` | 表是否有给定的列，或是否拥有给定的全部列 |
| `has_index(table, index)`, `has_unique(table, index)` | 表是否有该名称或覆盖这些列的索引或唯一索引 |
| `has_view(view)` | 视图是否存在 |
| `tables()`, `views()`, `types()` | 数据库中的表、视图和 PostgreSQL 类型 |
| `columns(table)`, `indexes(table)`, `foreign_keys(table)` | 表的列、索引和外键 |

列类型名称和默认表达式会以各数据库引擎的原生格式返回，因此在 PostgreSQL、MySQL、MariaDB 和 SQLite 之间会有所不同。
