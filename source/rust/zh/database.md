# 数据库

- [简介](#introduction)
- [配置](#configuration)
    - [驱动](#drivers)
    - [SQLite](#sqlite)
    - [定义更多连接](#defining-more-connections)
    - [时间精度](#time-precision)
    - [驱动选项](#typed-options-and-session-policy)
- [运行查询](#raw-queries)
    - [运行 select 查询](#running-a-select-query)
    - [运行 insert、update 和 delete 语句](#running-insert-update-and-delete-statements)
    - [绑定值](#captured-bindings)
    - [把行映射到结构体](#mapping-rows-to-structs)
    - [返回插入的 ID 与行](#typed-and-bulk-returning-writes)
    - [JSON 列](#json-collections-and-identifiers)
    - [枚举、UUID 与 IP 地址](#enums-and-ip-addresses)
    - [日期与时间戳](#dates-and-timestamps)
    - [小数](#decimals)
    - [流式处理结果](#scalars-streaming-and-multiple-results)
    - [处理错误](#metadata-errors-and-escaping)
- [事务](#transactions)
    - [处理死锁](#retrying-concurrency-failures)
    - [提交后工作](#after-commit-work-from-business-logic)
    - [自己管理事务](#managing-a-transaction-yourself)
- [使用多个连接](#driver-neutral-connections)
    - [限定作用域的默认连接](#scoped-default-connections)
    - [运行时添加连接](#laziness-and-dynamic-connections)
- [读写连接](#read-and-write-connections)
    - [防止跨请求的过期读取](#preventing-stale-database-reads)
- [监听查询](#query-diagnostics)
- [原生 SQLx 访问](#native-sqlx-access)
- [测试](#testing)

<a name="introduction"></a>
## 简介

几乎每个现代 Web 应用都要与数据库交互。Laravel 基于 [SQLx](https://github.com/launchbadge/sqlx) 构建，对 PostgreSQL、MySQL、MariaDB 和 SQLite 提供一等支持，无论你是通过 `db::query!` 使用原生 SQL、使用流畅的[查询构建器](/rust/docs/queries)，还是使用[模型](/rust/docs/models)。

应用的大部分查询都会经由模型和查询构建器。本指南会带你了解如何配置数据库连接、如何使用事务和只读副本，以及在某条查询用 SQL 本身表达最清楚时如何编写原生 SQL。要创建和修改数据表，请参阅[数据库迁移](/rust/docs/migrations)。

<a name="configuration"></a>
## 配置

数据库设置位于 `src/config/database.rs`。新应用默认定义一个 `postgres` 连接。用 `DB_CONNECTION` 配置默认连接的名称，用 `DATABASE_URL` 配置它的连接字符串：

```ini
DB_CONNECTION=postgres
DATABASE_URL=postgres://postgres@127.0.0.1/laravel
```

Laravel 根据 URL 的 scheme 选择驱动：`postgres://`、`mysql://`、`mariadb://` 或 `sqlite:`。虽然 MySQL 和 MariaDB 共用同一种线路协议，但两者的 SQL 语法在某些地方存在差异，所以对 MariaDB 服务器请使用 `mariadb://`，这样查询构建器才会生成与 MariaDB 兼容的 SQL。

<a name="drivers"></a>
### 驱动

每个数据库驱动都通过 `laravel-rust` 上的 Cargo feature 启用，这样应用只会编译它用到的驱动。新应用会在 `Cargo.toml` 中启用 `database-postgres`。要切换驱动或添加另一种数据库引擎，请更新 `Cargo.toml` 中的 feature 列表：

```toml
[dependencies]
laravel-rust = { version = "0.1", features = ["database-postgres", "database-sqlite"] }
```

| Feature | 数据库 |
| --- | --- |
| `database-postgres` | PostgreSQL |
| `database-mysql` | MySQL 和 MariaDB |
| `database-sqlite` | SQLite |

如果没有启用任何驱动 feature，`laravel::db` 模块就不存在，数据库会话、缓存和队列驱动也无法运行。

<a name="sqlite"></a>
### SQLite

SQLite 把整个数据库保存在单个文件中，不需要单独运行服务器，因此很适合本地开发和小型应用。要用它替代 PostgreSQL，请在 `Cargo.toml` 中把 `database-postgres` 换成 `database-sqlite`，然后配置 `.env` 文件：

```ini
DB_CONNECTION=sqlite
DATABASE_URL=sqlite://storage/app/database.sqlite?mode=rwc
```

路径相对于应用的根目录。只要父目录已经存在，`mode=rwc` 就会在首次使用时创建该文件。

你也可以在 URL 中设置 SQLite 的 [`journal_mode`](https://www.sqlite.org/pragma.html#pragma_journal_mode)、[`synchronous`](https://www.sqlite.org/pragma.html#pragma_synchronous) 以及 `busy_timeout`（以毫秒为单位）。未指定的选项保持默认值。例如，`wal` 日志模式允许在另一个连接写入时继续读取：

```ini
DATABASE_URL=sqlite://storage/app/database.sqlite?mode=rwc&journal_mode=wal&synchronous=normal
```

<a name="defining-more-connections"></a>
### 定义更多连接

当应用要与多个数据库交互时，比如使用一个单独的报告数据库，请在 `src/config/database.rs` 中注册额外的具名连接。请从 `Database::from_env(env)` 开始，这样默认连接仍会从环境读取 `DB_CONNECTION`、`DATABASE_URL`、`DB_MAX_CONNECTIONS`、`DB_TIME_PRECISION` 以及[读写](#read-and-write-connections)相关的变量：

```rust
use laravel::config::database::{ConnectionConfig, Database};
use laravel::config::{self, Env};

#[config::section]
fn database(env: &Env) -> Database {
    let mut database = Database::from_env(env);

    database.add_connection(
        "reporting",
        ConnectionConfig::new(env.get("REPORTING_DATABASE_URL").unwrap_or_default())
            .max_connections(20),
    );

    database
}
```

默认情况下，每个连接维护一个最多 10 个连接的连接池。在并发很高的情况下，你可以用 `DB_MAX_CONNECTIONS` 提高默认连接池的大小，同时让所有应用实例的连接总数保持在数据库服务器的连接上限之下：

```ini
DB_MAX_CONNECTIONS=20
```

对于额外的连接，请在 `ConnectionConfig` 上链式调用 `max_connections`，如上面的 `reporting` 所示。查询从连接池获取连接时最多等待 30 秒，超时后返回错误。要调整连接池超时，可以在 `ConnectionConfig` 上调用 `acquire_timeout`、`idle_timeout` 或 `max_lifetime`，例如 `.acquire_timeout(5.seconds())`。

Laravel 在首次查询时才惰性打开连接池，所以只要你的启动钩子没有查询它，无法访问的数据库不会妨碍应用启动。

要在具名连接上运行查询，请参阅[使用多个连接](#driver-neutral-connections)。

<a name="time-precision"></a>
### 时间精度

默认情况下，每个数据库连接以微秒精度（6 位小数秒）存储时间戳、日期时间和时间，这与 PostgreSQL 和 MySQL 支持的最大精度一致。在把时间值发送给数据库之前，Laravel 会按连接的精度截断它，而不是让数据库进行舍入；[表结构构建器](/rust/docs/schema#column-types)的时间列默认也使用相同的精度。这样一来，用 `laravel::now()` 写入的行永远不会被向前舍入到未来，查询 `laravel::now()` 及之前的记录时总能查到它。

如果要改为存储整秒，或 `0` 到 `6` 之间的其他精度，请在 `.env` 文件中设置 `DB_TIME_PRECISION`：

```ini
DB_TIME_PRECISION=0
```

对于额外的连接，请在 `src/config/database.rs` 中的 `ConnectionConfig` 上链式调用 `time_precision`：

```rust
database.add_connection(
    "legacy",
    ConnectionConfig::new("mysql://app@10.0.0.5/legacy").time_precision(0),
);
```

在迁移中用 `.precision(n)` 自定义列时，请给它至少与连接精度相同的精度。精度低于连接的列会让数据库对传入的值进行舍入而不是截断，而精度更高的列仍然只会收到按连接精度截断后的值。

> [!NOTE]
> 如果你在已经运行过迁移的应用中修改了 `DB_TIME_PRECISION`，请编写一个新的迁移，用 `.precision(n).change()` 更新现有的时间列。

<a name="typed-options-and-session-policy"></a>
### 驱动选项

对于 TLS、Unix socket 或其他无法放进 URL 的设置，可以在 `src/config/database.rs` 中用对应驱动的 SQLx 选项构建连接。`initialize` 会在连接池每次打开新连接时执行 SQL：

```rust
use laravel::config::database::{ConnectionConfig, Database};
use laravel::config::{self, Env};
use laravel::db::sqlx::postgres::{PgConnectOptions, PgSslMode};

#[config::section]
fn database(env: &Env) -> Database {
    let mut database = Database::from_env(env);

    let postgres = ConnectionConfig::postgres(
        PgConnectOptions::new()
            .host("db.internal")
            .username("app")
            .database("app")
            .ssl_mode(PgSslMode::Require),
    )
    .initialize("SET search_path TO app, public");

    database.add_connection("postgres", postgres);

    database
}
```

`ConnectionConfig::mysql`、`ConnectionConfig::mariadb` 和 `ConnectionConfig::sqlite` 接受相同的构建器选项。当用驱动选项替换默认连接时，如果你需要自定义连接池大小或时间精度，请直接在 `ConnectionConfig` 上链式调用 `max_connections` 或 `time_precision`。

<a name="raw-queries"></a>
## 运行查询

配置好连接后，就可以用 `db::query!` 宏运行查询了。像平常一样编写 SQL，并把任何 Rust 变量用花括号包起来。宏会把每个变量绑定为查询参数，因此变量永远不会造成 SQL 注入。下面这个处理器根据 URL 中的 ID 查找用户，当用户不存在时返回 `404`：

```rust
use laravel::db;
use laravel::prelude::*;

pub async fn show(Params(id): Params<i64>) -> laravel::Result<String> {
    let user = db::query!("SELECT id, name FROM users WHERE id = {id}")
        .select_one()
        .await?
        .or_abort(404)?;

    let name: String = user.try_get("name")?;

    Ok(name)
}
```

这个宏在你的默认连接上运行查询。它不会在编译时对照表结构检查 SQL，所以拼错的列名会在查询运行时成为错误，而不是编译错误。

<a name="running-a-select-query"></a>
### 运行 select 查询

`select` 返回所有匹配的行，`select_one` 返回第一行（如果存在）。用 `try_get` 读取行的列，可以按名称，也可以按从 0 开始的位置：

```rust
use laravel::db;

let active = true;

let users = db::query!("SELECT id, name FROM users WHERE active = {active}")
    .select()
    .await?;

for user in users {
    let name: String = user.try_get("name")?;
}
```

大多数情况下，你会希望把行映射为结构体，如[把行映射到结构体](#mapping-rows-to-structs)所示。当查询返回单个值时，例如计数，`scalar` 会直接返回它；没有行时返回 `None`：

```rust
let count = db::query!("SELECT COUNT(*) FROM users").scalar::<i64>().await?.unwrap_or(0);
```

调用返回多个结果集的存储过程时，用 `select_result_sets` 按顺序收集每个结果集，并读取它的 `rows`：

```rust
let account_id = 42;

let sets = db::query!("CALL account_summary({account_id})")
    .select_result_sets()
    .await?;

for row in &sets[0].rows {
    let balance: i64 = row.try_get("balance")?;
}

for row in &sets[1].rows {
    let invoice_id: i64 = row.try_get("id")?;
}
```

<a name="running-insert-update-and-delete-statements"></a>
### 运行 insert、update 和 delete 语句

用 `insert`、`update` 和 `delete` 方法对数据库执行写语句。`update` 和 `delete` 都会返回受查询影响的行数：

```rust
use laravel::db;

let (name, email) = ("Taylor", "taylor@example.com");

db::query!("INSERT INTO users (name, email) VALUES ({name}, {email})")
    .insert()
    .await?;

let updated = db::query!("UPDATE users SET votes = 100 WHERE name = {name}")
    .update()
    .await?;

let deleted = db::query!("DELETE FROM users WHERE votes < 10").delete().await?;
```

要取回新插入行的 ID，请参阅[返回插入的 ID 与行](#typed-and-bulk-returning-writes)。对于不返回任何内容的语句，例如 `DROP TABLE`，请使用 `statement`：

```rust
db::query!("DROP TABLE users").statement().await?;
```

要运行以分号分隔的多条语句，请使用 `unprepared`。由于它会按原样直接发送 SQL 而不做预处理，所以无法绑定值，如果查询中包含任何捕获变量就会返回错误：

```rust
db::query!(
    "CREATE TABLE audit_logs (id INTEGER PRIMARY KEY, message TEXT);
     CREATE INDEX audit_logs_message_index ON audit_logs (message);"
)
.unprepared()
.await?;
```

<a name="captured-bindings"></a>
### 绑定值

捕获项可以是一个变量名或字段，例如 `{email}`、`{user.id}` 或 `{form.address.city}`。宏会借用每个捕获项，所以你之后仍可继续使用这些变量。它只接受名称和字段，因此其他任何表达式（例如方法调用）都要先计算到变量中。

要与列表匹配，请用 `{...name}` 展开一个 `Vec`、数组或切片。它会为每一项绑定一个参数：

```rust
use laravel::db;

let roles = vec!["admin", "editor"];

let users = db::query!("SELECT * FROM users WHERE role IN ({...roles})")
    .select()
    .await?;
```

空列表会在不运行查询的情况下返回错误，所以当列表来自输入时，请先检查是否为空。请把捕获项放在 SQL 引号和注释之外，并把字面花括号写成 `{{` 或 `}}`。

<a name="bulk-row-expansion"></a>
#### 插入多行

要在一条语句中插入一个集合，请用 `{...users(name, email)}` 展开它。展开会为每一项写入一行带括号的记录，并绑定你列出的字段：

```rust
use laravel::db;

struct NewUser {
    name: String,
    email: String,
}

let users = vec![
    NewUser { name: "Taylor".into(), email: "taylor@example.com".into() },
    NewUser { name: "Jess".into(), email: "jess@example.com".into() },
];

let inserted = db::query!("INSERT INTO users (name, email) VALUES {...users(name, email)}")
    .insert()
    .await?;

let count = inserted.rows_affected();
```

请把展开项直接放在 `VALUES` 之后，外面不要加括号。每个字段都是一个参数，PostgreSQL 和 MySQL 允许一条查询中有 65,535 个参数，SQLite 允许 32,766 个。更大的集合请分块插入。

<a name="mapping-rows-to-structs"></a>
### 把行映射到结构体

要把行映射到你自己的结构体，请派生 `db::FromRow`，并调用 `select_as` 或 `select_one_as`。字段按名称映射到列，`#[db(rename = "...")]` 可以把字段映射到其他名称的列：

```rust
use laravel::db;

#[derive(Debug, db::FromRow)]
struct Subscriber {
    id: i64,
    #[db(rename = "email_address")]
    email: String,
    nickname: Option<String>,
}

let id = 42;

let subscriber: Option<Subscriber> =
    db::query!("SELECT id, email_address, nickname FROM subscribers WHERE id = {id}")
        .select_one_as()
        .await?;

let subscribers = db::query!("SELECT id, email_address, nickname FROM subscribers")
    .select_as::<Subscriber>()
    .await?;
```

映射会忽略多余的列。缺少列，或者非 `Option` 字段中出现 NULL，都会返回错误。要读取每一行的某一列，请把每行映射为该列的类型：

```rust
let ids = db::query!("SELECT id FROM users WHERE active").select_as::<i64>().await?;
```

`#[db(json)]` 可把 JSON 列解码到任何实现了 `Deserialize` 的字段。在 `Option` 字段上，SQL NULL 和 JSON `null` 都会读取为 `None`：

```rust
#[derive(db::FromRow)]
struct User {
    id: i64,
    #[db(json)]
    roles: Vec<String>,
    #[db(json)]
    preferences: Option<serde_json::Value>,
}
```

要把列映射到单字段包装结构体，请派生 `Newtype`，[prelude](/rust/docs/prelude) 会导入它。该结构体随后会按它包装的值进行绑定和解码，因此既可用作 `FromRow` 字段，也可用作[模型](/rust/docs/models)的列：

```rust
use laravel::db;
use laravel::prelude::*;

#[derive(Debug, Newtype)]
struct Email(String);

#[derive(Debug, db::FromRow)]
struct Subscriber {
    id: i64,
    email: Email,
}
```

对于自定义转换，例如把文本列中的 IANA 时区名解析为 `TimeZone`，请实现 `db::Decode`。`index` 是列在该行中从 0 开始的位置，你可以把它传给 `row.try_get` 来读取底层的数据库值：

```rust
use laravel::db::{AnyRow, Decode};
use laravel::time::tz::TimeZone;

struct UserTimeZone(TimeZone);

impl Decode for UserTimeZone {
    fn decode(row: &AnyRow, index: usize) -> laravel::Result<Self> {
        let name: String = row.try_get(index)?;

        Ok(Self(TimeZone::get(&name)?))
    }
}
```

<a name="typed-and-bulk-returning-writes"></a>
### 返回插入的 ID 与行

要取回新插入行的 ID，请调用 `insert_returning_id`。在 PostgreSQL 和 SQLite 上要包含 `RETURNING id` 子句；在 MySQL 和 MariaDB 上省略该子句，Laravel 会自动读取自增 ID：

```rust
use laravel::db;

let name = "Taylor";

let id: Option<i64> = db::query!("INSERT INTO users (name) VALUES ({name}) RETURNING id")
    .insert_returning_id()
    .await?;
```

要从写语句取回整行，请编写 `RETURNING` 子句并使用某个 returning 方法。`_as` 方法会用 `db::FromRow` 映射这些行：

```rust
#[derive(db::FromRow)]
struct User {
    id: i64,
    name: String,
}

let (id, name) = (42, "Taylor Otwell");

let user = db::query!("UPDATE users SET name = {name} WHERE id = {id} RETURNING id, name")
    .update_returning_as::<User>()
    .await?;
```

| 语句 | 第一行，类型为 `Option<T>` | 所有行，类型为 `Vec<T>` |
| --- | --- | --- |
| `INSERT` | `insert_returning_as` | `insert_returning_all_as` |
| `UPDATE` | `update_returning_as` | `update_returning_all_as` |
| `DELETE` | `delete_returning_as` | `delete_returning_all_as` |

每个方法也有一个不带 `_as` 后缀的原生变体，例如 `insert_returning` 或 `update_returning_all`，它返回可用 `try_get` 读取的 `AnyRow` 值：

```rust
if let Some(row) = db::query!(
    "UPDATE users SET name = {name} WHERE id = {id} RETURNING id, name"
)
.update_returning()
.await?
{
    let updated_name: String = row.try_get("name")?;
}
```

PostgreSQL 和 SQLite 支持在 `INSERT`、`UPDATE` 和 `DELETE` 上使用 `RETURNING`，MariaDB 支持在 `INSERT` 和 `DELETE` 上使用，MySQL 则不支持 `RETURNING`。

<a name="json-collections-and-identifiers"></a>
### JSON 列

要把自定义 Rust 类型存储为 JSON，请结合 Serde 的 trait 派生 `db::Json`。在查询中把它绑定为标准参数，也可以通过 `try_get` 或 `FromRow` 字段回读：

```rust
use laravel::db;
use laravel::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, db::Json)]
struct Preferences {
    theme: String,
    notifications: bool,
}

let id = 42;
let preferences = Preferences { theme: "dark".into(), notifications: true };

db::query!("UPDATE users SET preferences = {preferences} WHERE id = {id}")
    .update()
    .await?;

let row = db::query!("SELECT preferences FROM users WHERE id = {id}")
    .select_one()
    .await?
    .or_abort(404)?;

let preferences: Preferences = row.try_get("preferences")?;
```

以 `{roles}` 捕获的 `Vec` 或其他集合会绑定为单个 JSON 值，而 `{...roles}` 会把它展开为每项一个参数。PostgreSQL 和 MySQL 把 JSON 存储在原生 JSON 列中，SQLite 则以文本存储。

<a name="enums-and-ip-addresses"></a>
### 枚举、UUID 与 IP 地址

要把不带字段的枚举存储为文本，请派生 `Enum`，[prelude](/rust/docs/prelude) 会导入它。它使用与 Serde 相同的名称，所以 `#[serde(rename_all)]` 和 `#[serde(rename)]` 决定存储的内容：

```rust
use laravel::db;
use laravel::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
enum Status {
    PendingReview,
    Active,
}

let id = 42;
let status = Status::PendingReview;

db::query!("UPDATE posts SET status = {status} WHERE id = {id}")
    .update()
    .await?;
```

这会存储 `pending_review`。读取到不匹配任何变体的字符串会返回错误。对于变体携带数据的枚举，请改为派生 `db::Json`，并把它们存储在 JSON 列中，例如 `table.json("payment_method")` 或 `table.jsonb("payment_method")`：

```rust
use laravel::db;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, db::Json)]
enum PaymentMethod {
    Card { last4: String },
    BankTransfer,
}

let id = 42;
let method = PaymentMethod::Card { last4: "4242".into() };

db::query!("UPDATE orders SET payment_method = {method} WHERE id = {id}")
    .update()
    .await?;
```

对于 UUID 和 ULID，请使用 `laravel::str::Uuid` 和 `laravel::str::Ulid`。`Uuid` 在 PostgreSQL 上绑定为原生 UUID，在其他数据库上绑定为文本，而 `Ulid` 始终绑定为文本。`IpAddr` 也绑定为文本，所以要把它存储在文本列中，正如表结构构建器的 `ip_address` 列那样：

```rust
use std::net::IpAddr;

use laravel::db;
use laravel::str::{self, Ulid, Uuid};

let id: Uuid = str::uuid();
let trace_id: Ulid = str::ulid();
let ip_address: IpAddr = "203.0.113.7".parse()?;

db::query!(
    "INSERT INTO logins (id, trace_id, ip_address) VALUES ({id}, {trace_id}, {ip_address})"
)
.insert()
.await?;
```

<a name="dates-and-timestamps"></a>
### 日期与时间戳

日期和时间使用 [`laravel::time`](/rust/docs/time) 中的类型：

```rust
use laravel::db;
use laravel::prelude::*;
use laravel::time::Timestamp;
use laravel::time::civil::Date;

let id = 42;
let ships_on: Date = "2026-11-20".parse()?;
let paid_at = laravel::now().timestamp();

db::query!("UPDATE orders SET ships_on = {ships_on}, paid_at = {paid_at} WHERE id = {id}")
    .update()
    .await?;

let order = db::query!("SELECT ships_on, paid_at FROM orders WHERE id = {id}")
    .select_one()
    .await?
    .or_abort(404)?;

let paid_at: Option<Timestamp> = order.try_get("paid_at")?;
```

| Rust 类型 | 保存的内容 | PostgreSQL | MySQL | SQLite |
| --- | --- | --- | --- | --- |
| `time::civil::Date` | 日历日期 | `DATE` | `DATE` | 文本 |
| `time::civil::Time` | 一天中的时间 | `TIME` | `TIME` | 文本 |
| `time::civil::DateTime` | 不带时区的日期和时间 | `TIMESTAMP` | `DATETIME` | 文本 |
| `time::Timestamp` | 某个时刻 | `TIMESTAMPTZ` 或 `TIMESTAMP` | `TIMESTAMP` 或 `DATETIME` | 文本 |

Laravel 以 UTC 存储时间，所以 `Timestamp` 字段在每个数据库上都能读取表结构构建器的 `timestamps()` 列，即使其中某些列没有时区。

<a name="decimals"></a>
### 小数

对于价格或账户余额这类需要精确小数的值，请使用 `laravel::numeric::Decimal`，而不是浮点数：

```rust
use laravel::db;
use laravel::numeric::Decimal;
use laravel::prelude::*;

let id = 42;
let subtotal: Decimal = "149.99".parse()?;
let tax: Decimal = "12.37".parse()?;
let total = (&subtotal + &tax).round(2);

db::query!("UPDATE orders SET total = {total} WHERE id = {id}")
    .update()
    .await?;

let order = db::query!("SELECT total FROM orders WHERE id = {id}")
    .select_one()
    .await?
    .or_abort(404)?;

let total: Decimal = order.try_get("total")?;
```

`Decimal` 支持标准算术运算（`+`、`-`、`*`、`/`）、比较，以及 `.round(2)`、`.with_scale(2)` 之类的舍入辅助方法。如果你想在之后复用操作数，请像 `&subtotal + &tax` 那样借用它们。

`Decimal` 在 PostgreSQL 上映射为 `NUMERIC`，在 MySQL 上映射为 `DECIMAL`，在 SQLite 上映射为 `NUMERIC` 或文本。请从字符串而不是浮点数解析小数，这样才能保留每一位数字。由于 SQLite 没有原生的精确小数类型，会把小数部分的 `NUMERIC` 值存为浮点数（大约 15 位精度），所以在 SQLite 上请把更高精度的小数存储在文本列中。

<a name="scalars-streaming-and-multiple-results"></a>
### 流式处理结果

`select` 会一次性把所有匹配的行加载到内存中，在处理整份订阅者名单这样的大表时可能会耗尽内存。要逐行处理，请用异步闭包调用 `each`；遇到第一个错误时迭代会立即停止：

```rust
use laravel::db;

db::query!("SELECT email FROM subscribers").each(async |row| {
    let email: String = row.try_get("email")?;

    // Send the newsletter...

    Ok(())
}).await?;
```

`each` 在结束前会一直占用连接池中的一个连接，所以不要把耗时的工作放进闭包。闭包不能修改其外部的变量。要收集行、维护累计值或提前停止，请使用 `cursor`，它返回一个行的流：

```rust
use laravel::db;
use laravel::stream::TryStreamExt;

let mut cursor = db::query!("SELECT id, email FROM subscribers ORDER BY id").cursor();
let mut sent = 0;

while let Some(row) = cursor.try_next().await? {
    let email: String = row.try_get("email")?;

    // Send the newsletter...

    sent += 1;
}
```

要把每个流式行直接映射到派生 `db::FromRow` 的结构体，请使用 `cursor_as`：

```rust
use laravel::db;
use laravel::stream::TryStreamExt;

#[derive(db::FromRow)]
struct Subscriber {
    id: i64,
    email: String,
}

let mut cursor = db::query!("SELECT id, email FROM subscribers ORDER BY id")
    .cursor_as::<Subscriber>();

while let Some(subscriber) = cursor.try_next().await? {
    tracing::info!(id = subscriber.id, email = %subscriber.email, "Processing subscriber");
}
```

<a name="metadata-errors-and-escaping"></a>
### 处理错误

查询失败会返回标准的 `laravel::Error` 值，所以从处理器中用 `?` 传播它们会产生 `500` 响应。每条错误消息都包含数据库错误、连接名、驱动和 SQL 查询，例如 `no such table: subscribers (Connection: primary, Driver: SQLite, SQL: INSERT INTO subscribers (email) VALUES (?))`。绑定的值会从消息中省略，错误还会记录构建该查询的调用位置。要处理特定的约束失败，例如重复的邮箱地址，请用 `db::is_unique_violation` 检查错误：

```rust
use laravel::db;
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct Subscribe {
    #[validate(required, email)]
    email: String,
}

pub async fn subscribe(
    Valid(Subscribe { email }): Valid<Subscribe>,
) -> laravel::Result<Redirect> {
    match db::query!("INSERT INTO subscribers (email) VALUES ({email})").insert().await {
        Ok(_) => {}
        Err(error) if db::is_unique_violation(&error) => {
            // Already subscribed...
        }
        Err(error) => return Err(error),
    }

    Ok(Redirect::back())
}
```

Laravel 提供了一些辅助函数，可跨 PostgreSQL、MySQL、MariaDB 和 SQLite 归类常见的数据库错误：

| 辅助函数 | 匹配的错误 |
| --- | --- |
| `db::is_unique_violation(&error)` | 唯一键或主键约束冲突 |
| `db::is_foreign_key_violation(&error)` | 外键约束冲突 |
| `db::is_check_violation(&error)` | `CHECK` 约束冲突 |
| `db::is_lost_connection(&error)` | 连接被断开、服务器重启，或只读主库故障切换到其他节点 |

<a name="transactions"></a>
## 事务

在两个账户之间转账时，两次更新必须同时成功或同时失败。用 `db::transaction` 在默认连接的数据库事务中运行异步闭包；闭包返回 `Ok` 时 Laravel 自动提交，出错时回滚：

```rust
use laravel::db;

let (from, to, amount) = (1_i64, 2_i64, 25_i64);

db::transaction(async |tx| {
    db::query!(tx, "UPDATE accounts SET balance = balance - {amount} WHERE id = {from}")
        .update()
        .await?;

    db::query!(tx, "UPDATE accounts SET balance = balance + {amount} WHERE id = {to}")
        .update()
        .await?;

    Ok(())
})
.await?;
```

闭包可以借用你的变量并返回一个值，`db::transaction` 会在提交后返回该值：

```rust
let order_id: i64 = db::transaction(async |tx| {
    let order_id = db::query!(
        tx,
        "INSERT INTO orders (user_id, total) VALUES ({user_id}, {total}) RETURNING id"
    )
        .insert_returning_id()
        .await?
        .expect("inserted order ID");

    db::query!(tx, "INSERT INTO order_items (order_id, sku) VALUES ({order_id}, {sku})")
        .insert()
        .await?;

    Ok(order_id)
})
.await?;
```

要在另一个连接上运行事务，请在该连接上调用 `transaction`：`db::connection("reporting")?.transaction(async |tx| { .. })`。

在闭包内部，事务连接上的每个查询都会加入该事务，即使查询没有经过 `tx` 执行。辅助函数可以运行普通的 `db::query!` 或模型查询，并且仍能看到未提交的行，它的写入也会随你的事务一起回滚。数据库会话、缓存和队列存储，`unique` 和 `exists` [验证规则](/rust/docs/validation#database-records)，以及被 await 的监听器，都会参与当前活动的事务。

在另一个事务的闭包内调用 `db::transaction` 会创建一个保存点。内层闭包失败时，只有它的写入会回滚，外层事务继续进行。函数可以把自身的写入包装在 `db::transaction` 中，无论你是否在自己的事务中调用它，行为都相同。

少数查询在事务中的行为会有所不同：

- 用 `task::spawn` 启动的任务中的查询会失败，因为该任务的生命周期可能比事务更长。请改为在事务内 await 这些工作，或在提交之后再启动。
- 要写入即使在回滚后仍须保留的内容，例如审计记录，请在 `db::default_connection()?.outside_transaction()` 上运行它。
- 在 MySQL 和 SQLite 上，`each` 闭包内的查询会失败，因为游标占用了事务的连接。请先用 `select` 读取这些行。
- MySQL 在执行会更改表的语句（例如 `CREATE TABLE`）时会提交事务，所以请把表结构变更放在事务之外。

<a name="retrying-concurrency-failures"></a>
### 处理死锁

在高并发下，两个事务可能发生死锁，导致数据库中止其中一个。当发生死锁或 MySQL/SQLite 锁等待超时时，`transaction_with_attempts` 会自动重试闭包，直到达到指定的总尝试次数：

```rust
use laravel::db;

let id = 42_i64;

db::transaction_with_attempts(3, async |tx| {
    db::query!(tx, "UPDATE accounts SET balance = balance + 1 WHERE id = {id}")
        .update()
        .await?;

    Ok(())
})
.await?;
```

每次尝试都会运行闭包的一个全新副本，所以闭包必须是 `Clone`。它可以借用你的变量，但不能修改它们。其他错误，例如约束冲突，不会重试。请把不能执行两次的副作用（例如发送邮件）移出闭包，改为把它们注册为[提交后工作](#after-commit-work-from-business-logic)。

<a name="after-commit-work-from-business-logic"></a>
### 提交后工作

有些工作只应在它所描述的数据提交之后才执行，例如发送订单确认。`db::after_commit` 可以在事务内的任何位置注册这类工作，而无需把事务四处传递。下面这个函数记录一笔订单，并在订单提交后记录日志：

```rust
use laravel::db;

pub async fn place_order(user_id: i64, total: i64) -> laravel::Result<()> {
    db::query!("INSERT INTO orders (user_id, total) VALUES ({user_id}, {total})")
        .insert()
        .await?;

    db::after_commit(async move || {
        tracing::info!(user_id, "Order placed");

        Ok(())
    })
    .await
}

db::transaction(async |_| place_order(1, 4_999).await).await?;
```

当没有活动事务时，回调会立即运行。如果事务回滚，Laravel 会丢弃该回调。在嵌套的保存点内，回调会等到最外层事务提交后才运行。

回调在连接释放后运行，因此它可以查询已提交的数据。它的闭包必须拥有其捕获的内容，这就是示例使用 `async move` 的原因。如果回调失败，`db::transaction` 会返回 `AfterCommitError`，而已提交的数据仍然保留。

提交后回调保存在内存中，所以如果进程在它们运行之前停止，它们就会丢失。对于需要持久化的后续工作，请改为[分发队列任务](/rust/docs/queues)。在事务内分发的任务会自动等待提交，[事件](/rust/docs/events#database-transactions)也是如此，但标记为 `at_dispatch` 的监听器除外。

<a name="managing-a-transaction-yourself"></a>
### 自己管理事务

`db::transaction` 会替你提交和回滚，对大多数代码来说它是合适的选择。当你需要自己决定何时提交或回滚时，请调用 `db::begin`，或在某个连接上调用 `begin`。在事务上调用 `begin` 会创建一个保存点：

```rust
use laravel::db;

let mut transaction = db::begin().await?;

db::query!(transaction, "INSERT INTO notes (body) VALUES ('Keep this note')")
    .insert()
    .await?;

let mut savepoint = transaction.begin().await?;

db::query!(savepoint, "INSERT INTO notes (body) VALUES ('Discard this note')")
    .insert()
    .await?;

savepoint.rollback().await?;

transaction.commit().await?;
```

丢弃一个尚未提交的事务会将它回滚。不经过该事务的查询以及 `db::after_commit`，只有在 `transaction.scope(async |tx| { .. })` 内部才会加入它。

<a name="driver-neutral-connections"></a>
## 使用多个连接

`db::query!` 在默认连接上运行。要在另一个连接上运行查询，请用 `db::connection` 按名称查找连接，并把它放在 SQL 之前：

```rust
use laravel::db;

let reporting = db::connection("reporting")?;
let month = "2026-10";

let totals = db::query!(
    reporting,
    "SELECT region, SUM(total) FROM sales WHERE month = {month} GROUP BY region"
)
.select()
.await?;
```

`db::default_connection()` 返回默认连接。连接句柄的克隆开销很小，并且在首次查询运行之前不会打开连接池。由于 Laravel 不会在不同数据库引擎之间翻译原生 SQL，你可以在编写特定于数据库的 SQL 时对 `connection.driver()` 进行匹配：

```rust
use laravel::db::{self, Driver};

let connection = db::default_connection()?;

let version = match connection.driver() {
    Driver::Postgres => db::query!(connection, "SELECT version()")
        .scalar::<String>()
        .await?,
    Driver::MySql | Driver::MariaDb => db::query!(connection, "SELECT VERSION()")
        .scalar::<String>()
        .await?,
    Driver::Sqlite => db::query!(connection, "SELECT sqlite_version()")
        .scalar::<String>()
        .await?,
};
```

<a name="scoped-default-connections"></a>
### 限定作用域的默认连接

有些应用把每个租户放在各自的数据库中，因此请求中的每个查询都必须发往该租户的连接。`db::using_connection` 会在一个 future 运行期间更改默认连接，影响其中的每个查询，包括查询构建器和你的模型的查询：

```rust
use laravel::db;

db::using_connection("tenant_42", async {
    let count = db::query!("SELECT COUNT(*) FROM projects").scalar::<i64>().await?;

    // ...

    Ok::<_, laravel::Error>(())
})
.await?;
```

future 结束后，默认连接会恢复为之前的那一个。用 `task::spawn` 启动的任务会继承这个覆盖，但原生 Tokio 任务不会。

<a name="laziness-and-dynamic-connections"></a>
### 运行时添加连接

你可以通过注入 `DatabaseManager`，在运行时注册和移除具名连接。调用 `add_connection` 会惰性注册连接，在首次查询运行之前不会打开它的连接池；`remove_connection` 会取消注册，并在活动查询结束后关闭它的连接池：

```rust
use laravel::config::database::ConnectionConfig;
use laravel::container::Inject;
use laravel::db::DatabaseManager;

pub async fn connect_shard(database: Inject<DatabaseManager>, shard: &str, url: String) {
    database.add_connection(shard, ConnectionConfig::new(url));
}

pub async fn disconnect_shard(database: Inject<DatabaseManager>, shard: &str) {
    database.remove_connection(shard);
}
```

已注册的连接会一直保留在 `DatabaseManager` 中，直到被移除，所以请让具名连接的数量保持有限。对于一次性或临时连接，例如从客户提供的数据库导入，请改为调用 `database.connect`，创建一个未注册的连接，其连接池会在句柄被丢弃时自动关闭：

```rust
use laravel::config::database::ConnectionConfig;
use laravel::container::Inject;
use laravel::db::{self, DatabaseManager};

pub async fn import_from(
    database: Inject<DatabaseManager>,
    url: String,
) -> laravel::Result<i64> {
    let external = database.connect(ConnectionConfig::new(url))?;

    let count = db::query!(external, "SELECT COUNT(*) FROM customers")
        .scalar::<i64>()
        .await?
        .unwrap_or(0);

    Ok(count)
}
```

<a name="read-and-write-connections"></a>
## 读写连接

随着流量增长，你可能希望把 `SELECT` 语句发往只读副本，而把所有写入发往主数据库。请在 `DB_READ_HOSTS` 中列出各个副本的主机，用逗号分隔：

```ini
DATABASE_URL=postgres://app:secret@primary.internal/app
DB_READ_HOSTS=replica-1.internal,replica-2.internal:5433
DB_STICKY=true
```

每个副本都使用 `DATABASE_URL` 的凭据、数据库和选项进行连接，只更改主机，以及在你提供时的端口。Laravel 会为每个新连接随机选择一个副本。

有时某个副本需要自己的凭据，例如一个只读用户，或者不同的数据库名。对于这种副本，请列出它的完整 URL 而不是主机，Laravel 会按原样使用该 URL。你可以在同一个列表中混用两种形式：

```ini
DATABASE_URL=postgres://app:secret@primary.internal/app
DB_READ_HOSTS=replica-1.internal,postgres://reader:secret@replica-2.internal/app
```

如果你的服务商为主库提供了单独的 URL，例如会故障切换到新主库的 writer 端点，请在 `DB_WRITE_URL` 中设置它。之后写入和事务会使用 `DB_WRITE_URL`，而只写主机的副本仍会从 `DATABASE_URL` 取用凭据、数据库和选项：

```ini
DATABASE_URL=postgres://app:secret@db.internal/app
DB_WRITE_URL=postgres://app:secret@writer.db.internal/app
DB_READ_HOSTS=reader-1.db.internal,reader-2.db.internal
```

一个连接上的每个 URL 都必须使用相同的数据库驱动，所以你不能把 PostgreSQL 写入端与 MySQL 副本配对。刷新数据库的测试仍然从 `DATABASE_URL` 创建它们的数据库。

这些变量配置的是默认连接。要给另一个连接配置副本，或在代码中配置它们，请在 `src/config/database.rs` 中为该连接提供一个 `read` 端点，以及可选的 `write` 端点：

```rust
use laravel::config::database::{ConnectionConfig, Endpoint};

database.add_connection(
    "reporting",
    ConnectionConfig::new("postgres://app:password@reporting/app")
        .read(Endpoint::hosts(["reporting-replica-1", "reporting-replica-2"]))
        .sticky(true),
);
```

`Endpoint::hosts` 保留连接的凭据、数据库和选项，只更改主机。要用其他凭据连接，请改用 `Endpoint::new(url)`。要从你自己的变量中读取与 `DB_READ_HOSTS` 相同格式的列表，请使用 `env.get::<Endpoint>("REPORTING_READ_HOSTS")`。

当你在代码中配置默认连接并调用 `apply_env` 时，其中每个已设置的变量都会替换它所对应的设置，而变量未设置的设置则保持不变。

Laravel 按执行查询的方法来路由每个查询。`select`、`select_one`、`scalar` 和游标从副本读取。写入、returning 方法以及事务中的每个查询都使用写入端：设置了 `DB_WRITE_URL` 时用它，否则用 `DATABASE_URL`。原生查询、查询构建器和模型都遵循这些规则。

副本可能会短暂落后于写入端。启用 `sticky` 后，一旦某个请求、队列任务或控制台命令向连接写入，后续读取就会在该请求、任务或命令的剩余时间内使用写入端，这样它总能读到自己写入的内容。要强制某个查询走写入端，例如读取另一个请求写入的行，请调用 `use_write_connection`：

```rust
use laravel::db;

let id = 42_i64;

let order = db::query!("SELECT * FROM orders WHERE id = {id}")
    .use_write_connection()
    .select_one()
    .await?;
```

要在当前请求的剩余时间内把所有读取都发往写入端，请在连接上调用 `use_write_connection_when_reading(true)`。

<a name="preventing-stale-database-reads"></a>
### 防止跨请求的过期读取

如果用户更新了一篇文章然后重新加载页面，只读副本可能仍显示旧的标题。`sticky` 选项会在更新请求结束时失效。要在副本追赶期间把用户的下一个请求发往写入端，请在 `src/app.rs` 中把 `PreventStaleDatabaseReads` 追加到 `web` 中间件组：

```rust
use laravel::http::middleware::PreventStaleDatabaseReads;

.with_middleware(|middleware, _| {
    middleware.web(|web| {
        web.append(PreventStaleDatabaseReads::default());
    });
})
```

在向默认连接写入后的两秒内，该中间件会把同一会话中请求对该连接的读取发往写入端。如果你的副本需要更多时间，请传入一个时长：

```rust
use laravel::time::ToSpan;

web.append(PreventStaleDatabaseReads::new(5.seconds()));
```

该中间件必须在 `StartSession` 之后运行。当你使用数据库会话驱动时，Laravel 甚至会在中间件运行之前就从写入端加载会话。来自其他会话和其他连接的读取仍保持通常的路由。

<a name="query-diagnostics"></a>
## 监听查询

要查看应用运行的每条查询，例如记录慢查询，请用 `db::listen` 注册一个监听器。可以在 `src/app.rs` 的 `booted` 回调中注册，也可以在服务提供者的 `boot` 方法中注册：

```rust
use laravel::db;
use laravel::time::ToSpan;

.booted(async |_| {
    db::listen(|query| {
        if query.elapsed > 500.milliseconds() {
            let types: Vec<_> = query
                .bindings
                .iter()
                .map(|binding| binding.type_name)
                .collect();

            tracing::warn!(
                connection = %query.connection,
                sql = %query.sql,
                bindings = ?types,
                elapsed = %query.elapsed,
                location = %query.location,
                "Slow query",
            );
        }
    });
})
```

监听器会收到所有连接上每条成功查询的 `QueryInfo`，包括[事务](#transactions)的开始、提交、回滚和保存点，并暴露 `connection`、`sql`、`elapsed`、`location` 和 `bindings`。`query.bindings` 中的每一项提供参数的 Rust `type_name`，而 `value` 默认保持为 `None`，这样密码和令牌就不会进入你的日志。

<a name="native-sqlx-access"></a>
## 原生 SQLx 访问

当你需要 Laravel 未封装的功能时，例如只有某个数据库才有的类型，请直接使用 SQLx。Laravel 以 `laravel::db::sqlx` 重新导出它。`db::default_connection_for` 和 `db::connection_for` 返回面向单个驱动的连接，其查询用 `bind` 绑定值，并返回 SQLx 自己的行：

```rust
use laravel::db::{self, sqlx::{Postgres, Row}};

let connection = db::default_connection_for::<Postgres>()?;

let rows = connection
    .query("SELECT name FROM users WHERE tags @> $1")
    .bind(vec!["beta"])
    .select()
    .await?;

let names = rows.iter().map(|row| row.try_get("name")).collect::<Result<Vec<String>, _>>()?;
```

PostgreSQL 的占位符编号为 `$1`、`$2` 等，而 MySQL 和 SQLite 使用 `?`。对于 SQLx 自己的查询函数，请用 `acquire` 从连接池签出一个原生连接。它在被丢弃时会回到连接池，所以完成后要尽快丢弃：

```rust
let mut native = connection.acquire().await?;

let count: i64 = db::sqlx::query_scalar("SELECT count(*) FROM users")
    .fetch_one(&mut *native)
    .await?;
```

在你于这样的连接上开启的事务中，请改为在 `tx.native()` 上运行 SQLx 查询，这样它们才会加入该事务。

在原生连接上运行的查询会跳过 Laravel 的查询监听器和 sticky 读取。在 sticky 连接上通过原生连接写入之后，请调用 `connection.set_record_modification_state(true)`。

<a name="testing"></a>
## 测试

涉及数据库的测试需要有表可查询，并且每次都要有干净的状态。新应用会在 `src/testing.rs` 中调用 [`refresh_database`](/rust/docs/testing#refreshing-the-database)，让每个测试都从你的迁移开始，并在结束时回滚。关于测试中的数据库断言、数据填充和刷新数据库的完整概览，请参阅[测试数据库](/rust/docs/testing#testing-the-database)。
