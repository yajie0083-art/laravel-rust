# 数据库：模型

- [简介](#introduction)
- [声明模型](#declaring-models)
    - [表名与列名](#table-and-column-names)
    - [主键](#primary-keys)
    - [定义字段](#defining-fields)
    - [时间戳](#timestamps)
    - [枚举列](#enum-columns)
    - [JSON 列](#json-columns)
    - [跨多列的值](#values-over-several-columns)
- [获取模型](#retrieving-models)
    - [用类型化列筛选](#filtering-with-typed-columns)
    - [聚合](#aggregates)
    - [与子查询比较](#comparing-with-subqueries)
    - [分页结果](#paginating-results)
    - [作用域](#scopes)
    - [分块与流式处理](#chunking-and-streaming)
    - [排序结果](#ordering-results)
    - [比较模型](#comparing-models)
- [路由模型绑定](#route-model-binding)
    - [自定义键](#customizing-the-key)
    - [嵌套模型](#nested-models)
- [创建模型](#creating-models)
    - [填充结构体](#fill-structs)
    - [必需列](#required-columns)
    - [一起创建关联模型](#creating-related-models-together)
    - [逐步构建创建操作](#building-a-create-in-steps)
    - [查找或创建模型](#finding-or-creating-models)
    - [插入多行](#inserting-many-rows)
    - [复制模型](#replicating-models)
- [更新模型](#updating-models)
    - [只更新请求发送的字段](#updating-only-the-fields-a-request-sends)
    - [递增列](#incrementing-a-column)
    - [逐步构建更新操作](#building-an-update-in-steps)
    - [更新多行](#updating-many-rows)
    - [从数据库重新加载](#reloading-from-the-database)
- [删除模型](#deleting-models)
- [序列化模型](#serializing-models)
- [钩子](#hooks)
- [事件](#events)
    - [静默事件](#muting-events)
    - [哪些写入会运行钩子和事件](#which-writes-run-hooks-and-events)
- [测试](#testing)

<a name="introduction"></a>
## 简介

Laravel 内置了一个对象关系映射器（ORM），让你用带类型的 Rust 结构体操作数据库。每张数据库表都有一个对应的模型，让你可以查询、插入、更新和删除记录，并在编译期检查列名、关联和类型。

模型就是标注了 `#[model]` 的 Rust 结构体：每个字段映射到一列，每个实例代表一行。模型构建在与原生表相同的[查询构建器](/rust/docs/queries)之上，并使用 `create!` 和 `update!` 宏安全地写入变更。

开始之前，请先[配置数据库连接](/rust/docs/database#configuration)，并用[迁移](/rust/docs/migrations)创建模型对应的表。模型放在 `src/models/` 下，每个模型一个文件，与自带的 `User` 模型放在一起：

```rust
// src/models/post.rs
use laravel::model::{BelongsTo, model};
use laravel::time::Timestamp;

use crate::models::User;

#[model]
pub struct Post {
    pub id: i64,
    pub user_id: i64,
    pub title: String,
    pub body: Option<String>,
    #[default]
    pub votes: i64,
    #[default]
    pub views: i64,
    pub published_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,

    #[belongs_to]
    pub user: BelongsTo<User>,
}
```

`#[default]` 标记带有数据库默认值的列（例如 `votes` 和 `views`），让你在 `create!` 中省略这些字段，并拿回数据库赋的值。`user` 字段不是数据库列；它定义了指向文章作者的[关联](/rust/docs/model-relationships#belongs-to)。

你可以直接在路由处理器中查询模型：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::Post;

pub async fn index() -> laravel::Result<Page> {
    let posts = Post::query()
        .filter(Post::votes.gt(100) & Post::published_at.is_not_null())
        .order_by(Post::published_at.desc())
        .get()
        .await?;

    Ok(inertia::render("Posts/Index", props! { posts }))
}
```

`Post::votes` 和 `Post::published_at` 是[类型化列](#filtering-with-typed-columns)。由于每列都携带自己的 Rust 类型，拿 `Post::votes` 与字符串比较会在编译期失败，而不是留到运行时才失败。

<a name="declaring-models"></a>
## 声明模型

把 `#[model]` 应用到带具名[字段](#defining-fields)的结构体上。每个字段的 Rust 类型决定了对应列的读写方式，可空列用 `Option<T>` 包裹。

`#[model]` 宏会自动派生 `Clone`、`Debug` 和 `Serialize`，因此你不需要自己派生。要控制哪些字段出现在 JSON 和 Inertia 响应中，请参阅[序列化模型](#serializing-models)。

<a name="table-and-column-names"></a>
### 表名与列名

Laravel 按约定推断表名、主键名和列名，所以大多数模型不需要任何覆盖配置：

| 约定 | 规则 | 覆盖方式 |
| --- | --- | --- |
| 连接 | 默认连接 | `#[model(connection = "directory")]` |
| 表 | 结构体名称转为蛇形命名并变为复数：`BlogPost` 对应 `blog_posts`，`Category` 对应 `categories` | `#[model(table = "people")]` |
| 键 | `id` 字段 | 在另一个字段上标注 `#[key]` |
| 列 | 字段名 | 在字段上标注 `#[column("is_admin")]` |
| 路由键 | 主键 | `#[model(route_key = "slug")]` |

```rust
use laravel::model::model;
use laravel::str::Uuid;

#[model(table = "people", connection = "directory", route_key = "slug")]
pub struct Person {
    #[key]
    pub uuid: Uuid,
    pub slug: String,
    #[column("is_admin")]
    pub admin: bool,
}
```

`#[model]` 会生成 `query`、`find`、`create`、`update` 和 `delete` 等关联函数和方法，因此结构体字段不能复用这些名字。如果某张表有一列名为 `query`，请把 Rust 字段改成别的名字，并用 `#[column("query")]` 标注它。

<a name="primary-keys"></a>
### 主键

Laravel 根据键字段的类型决定新主键的生成方式。大多数表使用由数据库分配的自增 `i64` 主键：

| 键类型 | 新键的生成方式 |
| --- | --- |
| `i64`、`i32` 以及其他整数类型 | 由数据库分配，例如 `table.id()` 创建的自增列 |
| `Uuid` | `create` 生成按时间排序的版本 7 UUID |
| `Ulid` | `create` 生成 ULID |
| `String` | 创建模型时必须显式提供 |

<a name="defining-fields"></a>
### 定义字段

模型结构体上的每个字段都对应数据库表里的一列。可空列用 `Option<T>` 包裹；带数据库默认值的列用 `#[default]` 标注，这样创建记录时就可以省略它们。

例如，一个 `Invoice` 模型可能同时包含数字、精确小数、日历日期、IP 地址和时间戳：

```rust
use std::net::IpAddr;

use laravel::model::model;
use laravel::numeric::Decimal;
use laravel::str::Uuid;
use laravel::time::{Timestamp, civil::Date};

#[model]
pub struct Invoice {
    pub id: Uuid,
    pub number: String,
    pub subtotal: Decimal,
    #[default]
    pub paid: bool,
    pub due_on: Option<Date>,
    pub billed_from: Option<IpAddr>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}
```

Laravel 开箱即支持以下字段类型（其中任何一种都可以用 `Option<T>` 包裹，表示可空列）：

| Rust 类型 | 导入 | 列类型 |
| --- | --- | --- |
| `i8`、`i16`、`i32`、`i64` | Prelude | 有符号整数 |
| `u8`、`u16`、`u32`、`u64`、`usize` | Prelude | 无符号整数 |
| `f32`、`f64` | Prelude | 浮点数 |
| `Decimal` | `laravel::numeric::Decimal` | 精确[小数](/rust/docs/database#decimals)（金额、费率） |
| `bool` | Prelude | 布尔值 |
| `String` | Prelude | 文本 / `VARCHAR` |
| `Vec<u8>` | Prelude | 二进制 / `BLOB` / `BYTEA` |
| `Timestamp` | `laravel::time::Timestamp` | 时间戳（`TIMESTAMPTZ` / `TIMESTAMP`） |
| `civil::Date`、`civil::Time`、`civil::DateTime` | `laravel::time::civil` | 日历日期、时间和日期时间 |
| `Uuid`、`Ulid` | `laravel::str` | UUID 和 ULID |
| `IpAddr`、`Ipv4Addr`、`Ipv6Addr` | `std::net` | IP 地址 |
| `Json<T>`、`serde_json::Value`、`#[derive(db::Json)]` | `laravel::db` | [JSON 列](#json-columns) |
| `#[derive(Enum)]` | Prelude | [枚举列](#enum-columns) |
| `Vector` | `laravel::db::Vector` | 向量嵌入（`pgvector` / MariaDB） |
| `Encrypted<T>` | `laravel::crypt::Encrypted` | [加密列](/rust/docs/encryption#encrypting-model-columns) |
| `PasswordHash` | `laravel::hash::PasswordHash` | 哈希后的密码 |
| `RememberToken` | `laravel::auth::RememberToken` | 认证的记住令牌 |

<a name="timestamps"></a>
### 时间戳

如果你的模型定义了 `created_at` 和 `updated_at` 字段（类型为 `Timestamp`，或与 [`table.timestamps()`](/rust/docs/schema#column-types) 匹配的 `Option<Timestamp>`），Laravel 会在 `create!` 时自动填充这两个字段，并在每次更新时刷新 `updated_at`。如果你在创建或更新时显式传入时间戳，Laravel 会保留你的值，这在导入历史记录时很有用。Laravel 会按连接的[时间精度](/rust/docs/database#time-precision)截断模型时间戳，使它们与数据库实际存储的值一致。

模型的查询方法（`update`、`increment` 和 `decrement`）也会维护 `updated_at`。批量 `insert` 调用和原生 [`db::table`](/rust/docs/queries) 查询不会自动设置时间戳，需要时请显式提供。

<a name="enum-columns"></a>
### 枚举列

要把 Rust 枚举存入文本列，请同时派生 `Enum` 以及 `Clone`、`Debug`、`Serialize` 和 `Deserialize`。Laravel 使用每个变体的 Serde 名称来存储（例如配合 `#[serde(rename_all = "snake_case")]` 时存为 `"pro"`）：

```rust
// src/models/customer.rs
use laravel::prelude::*;
use laravel::model::model;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum Plan {
    Free,
    Pro,
}

#[model]
pub struct Customer {
    pub id: i64,
    pub email: String,
    pub plan: Plan,
}
```

枚举列支持类型化查询和写入，例如 `Customer::plan.eq(Plan::Pro)` 和 `update!(customer { plan: Plan::Pro })`。如果要存储变体携带数据的枚举，请改为派生 [`db::Json`](#json-columns) 并存入 JSON 列。

<a name="json-columns"></a>
### JSON 列

当某一列存储结构化 JSON 数据时（例如用户偏好或集成配置），请为这种结构定义一个 Rust 结构体，并同时派生 `db::Json` 以及 `Clone`、`Debug`、`Serialize` 和 `Deserialize`。在迁移中用 `table.json(..)` 或 `table.jsonb(..)` 创建该列：

```rust
// src/models/user.rs
use laravel::db;
use laravel::model::model;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, db::Json)]
pub struct Preferences {
    pub theme: String,
    pub notifications: bool,
}

#[model]
pub struct User {
    pub id: i64,
    pub email: String,
    pub preferences: Preferences,
}
```

如果不需要专门的结构体，字段也可以直接使用 `Json<Vec<T>>`、`Json<HashMap<K, V>>` 或 `serde_json::Value`。

用 `db::Json` 字段创建模型时，在 `create!` 中传入变量，或者把内联的结构体字面量用括号包起来，以免它被解析成嵌套的[关联模型](#creating-related-models-together)：

```rust
use laravel::model::create;

let preferences = Preferences {
    theme: "light".into(),
    notifications: true,
};

let mut user = create!(User { email: "taylor@laravel.com", preferences }).await?;
```

要替换整个 JSON 值，请把更新后的结构体传给 `update!`：

```rust
use laravel::model::update;

let mut preferences = user.preferences.clone();
preferences.theme = "dark".into();

update!(user { preferences }).await?;
```

如果只想就地更新某个嵌套键而不替换整个 JSON 文档，可以用 `db::values!` 和箭头写法（`column->key`）调用 `update_values`。在模型上调用 `update_values` 会用 SQL 写入变更并就地重新加载模型，而在查询上调用它则用一条语句更新所有匹配的行：

```rust
use laravel::db::values;

user.update_values(values! { "preferences->theme": "dark" }).await?;

User::query()
    .filter(User::id.eq(user.id))
    .update_values(values! { "preferences->notifications": false })
    .await?;
```

你也可以直接在类型化列上用 `path` 按 JSON 键筛选模型：嵌套键用 `->` 分隔，数组用 `[n]` 索引；还可以用 `json_contains` 和 `json_length` 检查 JSON 数组的成员和长度：

```rust
let dark_mode_users = User::query()
    .filter(User::preferences.path("theme").eq("dark"))
    .get()
    .await?;

let email_subscribers = User::query()
    .filter(User::preferences.path("notifications->email").eq(true))
    .filter(User::preferences.path("languages[0]").eq("en"))
    .get()
    .await?;
```

要详细了解 JSON 路径表达式、`json_contains` 和 `json_length`，请参阅[查询构建器的 JSON 列一节](/rust/docs/queries#json-columns)。

<a name="values-over-several-columns"></a>
### 跨多列的值

当一个值跨越多个列时（例如价格由金额和货币组成，而你希望分别对它们求和和建立索引），请在容纳这些列的结构体上派生 `db::Embed`，并把模型字段标记为 `#[embed]`：

```rust
// src/models/order.rs
use laravel::db;
use laravel::model::model;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, db::Embed)]
pub struct Money {
    pub amount: i64,
    pub currency: String,
}

#[model]
pub struct Order {
    pub id: i64,
    #[embed]
    pub total: Money,
    #[embed(prefix = "refunded")]
    pub refunded: Money,
}
```

默认情况下，Laravel 会为每个嵌入列加上模型字段名前缀，因此 `total` 映射到 `total_amount` 和 `total_currency`，`refunded` 映射到 `refunded_amount` 和 `refunded_currency`。传入 `#[embed(prefix = "")]` 可以不加前缀，直接使用嵌入结构体的字段名。嵌入结构体应同时派生 `Clone`、`Debug`、`Serialize`、`Deserialize` 和 `db::Embed`，它的每个字段都必须是有效的列类型。

在 `create!`、`update!`、[填充结构体](#fill-structs)和查询更新中，传入单个 `Money` 值就会填充它底层的所有列。在 `create!` 中要把结构体字面量用括号包起来，以免被解析成嵌套的关联模型：

```rust
use laravel::model::{create, update};

let usd = |amount| Money { amount, currency: "USD".into() };

let mut order = create!(Order {
    total: usd(1500),
    refunded: (Money { amount: 0, currency: "USD".into() }),
})
.await?;

update!(order { refunded: usd(500) }).await?;
```

`Order::total` 为每个嵌入字段暴露一个类型化列，让你可以筛选或提取单个子列，也可以用 `eq` 和 `ne` 一次性比较整个嵌入值：

```rust
let large_orders = Order::query()
    .filter(Order::total.amount.gt(1000))
    .get()
    .await?;

let currencies = Order::query()
    .pluck(Order::total.currency)
    .await?;

let price = Money { amount: 1500, currency: "USD".into() };

let matching = Order::query().filter(Order::total.eq(&price)).get().await?;
let others = Order::query().filter(Order::total.ne(&price)).get().await?;
```

更新时只会写入实际发生变化的子列，JSON 序列化则把该字段表示为嵌套对象（例如 `"total": { "amount": 1500, "currency": "USD" }`）。

<a name="retrieving-models"></a>
## 获取模型

声明模型并迁移它的表之后，就可以用 `all` 获取表中的所有记录：

```rust
use crate::models::Post;

let posts = Post::all().await?;
```

需要进行筛选、排序、限制数量或[分页](/rust/docs/pagination)时，用 `Post::query()` 开始一个查询（它封装了针对模型表的[查询构建器](/rust/docs/queries)），并以 `get` 结束：

```rust
let posts = Post::query()
    .filter(Post::published_at.is_not_null())
    .order_by(Post::published_at.desc())
    .limit(10)
    .get()
    .await?;
```

要按主键获取单个模型，请调用 `find`，它返回 `Option<Post>`：

```rust
let post: Option<Post> = Post::find(1).await?;
```

如果希望在没有匹配行时以 `404` 响应失败，请使用 `find_or_fail`。它返回 `ModelNotFound` 错误，Laravel 会自动把它转换为 `404` 响应（对 JSON 客户端渲染 ``No query results for model `Post` with the key `1`.``，对浏览器渲染 404 错误页）：

```rust
use laravel::prelude::*;

use crate::models::Post;

pub async fn show(Params(id): Params<i64>) -> laravel::Result<Json<Post>> {
    // Returns a 404 response automatically if no post has this ID...
    let post = Post::find_or_fail(id).await?;

    Ok(Json(post))
}
```

当模型的 ID 像这样直接来自路由参数时，通常可以让[路由模型绑定](#route-model-binding)加载模型，并自动为你返回 `404`。

要在单条查询中按主键获取多个模型，请把键列表传给 `find_many`：

```rust
let posts = Post::find_many([1, 2, 3]).await?;
```

要获取匹配某个条件的第一个模型，请使用 `first_where`，或者在查询上链式调用 `first` 或 `first_or_fail`。与 `find_or_fail` 一样，`first_or_fail` 在没有行匹配时返回 `404` 响应：

```rust
let post = Post::first_where(Post::title.eq("Hello")).await?;

let post = Post::query()
    .filter(Post::votes.gt(100))
    .order_by(Post::published_at.desc())
    .first()
    .await?;

let post = Post::query()
    .filter(Post::slug.eq(slug))
    .first_or_fail()
    .await?;
```

当你已有一组模型并需要它们的主键时，可以在切片或 `Vec` 上调用 `keys()`，按顺序提取主键：

```rust
let users = User::query()
    .order_by(User::name)
    .limit(10)
    .get()
    .await?;

let posts = Post::query()
    .filter(Post::user_id.is_in(users.keys()))
    .get()
    .await?;
```

如果只想取出单列的值而不必填充完整模型，请把类型化列传给 `pluck`（返回 `Vec<T>`）或 `value`（返回 `Option<T>`）。两者都会自动推断列的确切 Rust 类型：

```rust
let titles = Post::query()
    .order_by(Post::title)
    .pluck(Post::title)
    .await?;

let title = Post::query()
    .filter(Post::id.eq(1))
    .value(Post::title)
    .await?;
```

> [!NOTE]
> 由于填充模型需要所有列，模型查询总是选择全部列，不提供 `select` 或 `add_select`。要包含关联记录中的计算值（例如每篇文章的评论数），请使用 [`with_count` 和其他关联聚合](/rust/docs/model-relationships#counting-related-rows)。如果只想把部分列选入自定义结构体，请改用 [`db::table`](/rust/docs/queries#retrieving-rows)。

<a name="filtering-with-typed-columns"></a>
### 用类型化列筛选

`#[model]` 会为结构体上的每个字段生成一个类型化列常量，例如 `Post::title` 和 `Post::votes`。每个列都提供经过类型检查的比较方法，如 `eq`、`ne`、`lt`、`gt`、`is_in` 和 `is_null`，因此用错误的类型比较列会在编译期失败：

```rust
let posts = Post::query()
    .filter(Post::user_id.eq(user.id))
    .filter(Post::votes.ge(10))
    .filter(Post::published_at.is_not_null())
    .get()
    .await?;

let selected = Post::query()
    .filter(Post::id.is_in([1, 2, 3]))
    .filter(Post::title.ne("Draft"))
    .get()
    .await?;
```

每个比较都接受所有权值、引用，或另一个同类型的列；`String` 列还接受 `&str`，`Option<T>` 列接受 `T`。用 `&`、`|` 和 `!` 组合条件：

```rust
let posts = Post::query()
    .filter(Post::title.starts_with("Laravel") & Post::votes.ge(10))
    .filter(Post::updated_at.gt(Post::created_at))
    .order_by(Post::votes.desc())
    .get()
    .await?;
```

以下是类型化列上可用的全部比较和排序方法：

| 方法 | 适用列 | SQL |
| --- | --- | --- |
| `eq`、`ne`、`lt`、`le`、`gt`、`ge` | 所有列 | `=`、`<>`、`<`、`<=`、`>`、`>=` |
| `is_in(values)`、`is_not_in(values)` | 所有列 | `in (...)`、`not in (...)`。空的 `is_in` 不匹配任何行，空的 `is_not_in` 匹配所有行，[子查询](#comparing-with-subqueries)则匹配它返回的行 |
| `between(low, high)` | 所有列 | `between ... and ...` |
| `is_null()`、`is_not_null()` | `Option<T>` 列 | `is null`、`is not null` |
| `like(pattern)` | `String` 和 `Option<String>` 列 | `like`，其中 `%` 和 `_` 是通配符 |
| `like_case_sensitive(pattern)` | `String` 和 `Option<String>` 列 | 在所有数据库上都区分大小写的 `like` |
| `starts_with`、`ends_with`、`contains` | `String` 和 `Option<String>` 列 | `like`，文本中的 `%` 和 `_` 只匹配它们本身 |
| `is_past()`、`is_future()` | `Timestamp` 和 `Option<Timestamp>` 列 | 与[当前时间](/rust/docs/queries#dates)比较的 `<` 或 `>` |
| `is_today()`、`is_before_today()`、`is_after_today()` | `Timestamp` 和 `Option<Timestamp>` 列 | 列的日期与 UTC 今天的日期做 `=`、`<` 或 `>` 比较 |
| `asc()`、`desc()` | 所有列 | 一种排序 |

查询构建器任何需要列的地方也都可以传入类型化列，包括 `order_by`、`pluck` 和 `group_by([Post::user_id])`。

当需要类型化列无法表达的 SQL 条件时，可以用 `db::raw!` 把它们组合起来：

```rust
use laravel::db;

let posts = Post::query()
    .filter(Post::votes.gt(100) & db::raw!("extract(dow from created_at) = 1"))
    .get()
    .await?;
```

<a name="aggregates"></a>
### 聚合

模型查询支持与 [`db::table`](/rust/docs/queries#aggregates) 相同的聚合方法，包括 `count`、`exists`、`sum`、`avg`、`min` 和 `max`：

```rust
let published = Post::query()
    .filter(Post::published_at.is_not_null())
    .count()
    .await?;

let has_drafts = Post::query()
    .filter(Post::published_at.is_null())
    .exists()
    .await?;

let total_votes: Option<i64> = Post::query().sum(Post::votes).await?;
let average_votes: Option<f64> = Post::query().avg(Post::votes).await?;
let top_votes: Option<i64> = Post::query().max(Post::votes).await?;
```

<a name="comparing-with-subqueries"></a>
### 与子查询比较

有时你想比较的值位于另一张表中，或者需要对多行做聚合。例如，你可能想列出所有评论过某篇精选文章的人所写的文章，或者列出票数高于全站平均值的文章。与其先把这些值加载出来，不如在模型查询上调用 `select_column`，把它收窄为单个列或聚合表达式，再传给 `is_in` 或任意比较方法，让数据库把它作为子查询执行：

```rust
let commented = Comment::query()
    .join("posts", Post::id.eq(Comment::post_id))
    .filter(Post::featured.eq(true))
    .select_column(Comment::user_id);

let posts = Post::query()
    .filter(Post::user_id.is_in(commented))
    .get()
    .await?;

let average = Post::query().select_column(Post::votes.avg());

let popular = Post::query()
    .filter(Post::votes.gt(average))
    .get()
    .await?;
```

你可以传入任意类型化列、列聚合（`count`、`count_distinct`、`sum`、`avg`、`min`、`max`），或只选择单列的 `db::table` 查询。

<a name="paginating-results"></a>
### 分页结果

展示较长的模型列表时，可以在模型查询上调用 `paginate`，返回一页记录以及分页链接和总数：

```rust
let posts = Post::query()
    .filter(Post::published_at.is_not_null())
    .order_by(Post::published_at.desc())
    .paginate(15)
    .await?;
```

也可以调用 `simple_paginate` 实现上一页/下一页分页（不查询总数），或在大型数据集上调用 `cursor_paginate` 实现基于游标的分页。要详细了解如何渲染分页链接、无限滚动以及自定义页面 URL，请参阅[分页指南](/rust/docs/pagination)。

<a name="scopes"></a>
### 作用域

如果你发现自己在多个查询中重复使用同一个筛选条件（例如热门文章或已发布文章），可以把作用域定义为模型上的关联函数，返回 `db::Condition`，再把它传给 `filter`：

```rust
use laravel::db::Condition;

impl Post {
    pub fn popular() -> Condition {
        Post::votes.gt(100)
    }

    pub fn is_published() -> Condition {
        Post::published_at.is_not_null()
    }
}

let posts = Post::query()
    .filter(Post::popular() & Post::is_published())
    .get()
    .await?;
```

由于 `#[model]` 会为每个字段定义类型化列常量，作用域的名字要与列字段区分开（例如用 `is_published` 而不是 `published_at`）。

作用域也可以接受参数，例如按特定作者筛选文章：

```rust
impl Post {
    pub fn by(user: &User) -> Condition {
        Post::user_id.eq(user.id)
    }
}

let posts = Post::query()
    .filter(Post::by(&user) & Post::is_published())
    .get()
    .await?;
```

如果可复用的作用域除了筛选还需要应用排序、限制或预加载，请让它接收并返回 `Builder<Self>`，再用 `scope` 把它链到任意查询上：

```rust
use laravel::db::Builder;

impl Post {
    pub fn trending(query: Builder<Post>) -> Builder<Post> {
        query.filter(Post::votes.gt(10)).order_by(Post::votes.desc()).limit(10)
    }
}

let posts = Post::query()
    .filter(Post::is_published())
    .scope(Post::trending)
    .get()
    .await?;
```

<a name="chunking-and-streaming"></a>
### 分块与流式处理

当控制台命令或后台任务需要处理数万个模型时，一次性把它们全部加载到内存中并不现实。可以改用 `chunk_by_id` 分页流式处理模型：它按主键分页，因此即使循环过程中更新或删除了行也依然安全：

```rust
use laravel::stream::TryStreamExt;

let mut pages = Post::query().filter(Post::votes.eq(0)).chunk_by_id(100);

while let Some(posts) = pages.try_next().await? {
    for post in posts {
        post.delete().await?;
    }
}
```

`lazy_by_id` 以逐个模型的方式产出同样的分页结果，`chunk` 则使用查询自身的 `order_by` 子句分页。用 `chunk_by_id_desc` 或 `lazy_by_id_desc` 可以按主键从高到低遍历。所有这些分块方法都会为每一页预加载通过 `with` 请求的[关联](/rust/docs/model-relationships#eager-loading)。相比之下，`cursor` 在单条查询上流式处理每一行，因此无法预加载关联。

<a name="ordering-results"></a>
### 排序结果

要对模型查询排序，请把类型化列传给 `order_by`（默认升序，调用 `.desc()` 则为降序）。链式调用多个 `order_by` 会按顺序添加次级排序条件：

```rust
let posts = Post::query()
    .order_by(Post::votes.desc())
    .order_by(Post::title)
    .get()
    .await?;
```

按时间戳列排序时，`latest` 把最新的排在前面，`oldest` 把最旧的排在前面：

```rust
let posts = Post::query().latest(Post::created_at).limit(10).get().await?;
```

有时你需要按业务自定义的顺序而不是字母或数字顺序来排列行。例如，客服队列应把紧急工单排在高优先级工单之前，尽管按字母顺序 `"urgent"` 排在 `"high"` 之后：

```rust
// src/models/ticket.rs
use laravel::prelude::*;
use laravel::model::model;
use laravel::time::Timestamp;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum Priority {
    Low,
    Medium,
    High,
    Urgent,
}

#[model]
pub struct Ticket {
    pub id: i64,
    pub priority: Priority,
    pub created_at: Timestamp,
}
```

用 `in_order_of` 可以按列值在列表中的位置排序。值不在列表中的行会排在最后：

```rust
use crate::models::{Priority, Ticket};

let tickets = Ticket::query()
    .in_order_of(Ticket::priority, [Priority::Urgent, Priority::High])
    .order_by(Ticket::created_at)
    .get()
    .await?;
```

这个查询先返回紧急工单，然后是高优先级工单，最后是低优先级和中优先级工单混在一起（每组内部按最旧优先排序）。由于 `in_order_of` 会针对列做类型检查，`[Priority::Urgent]` 可以编译，而 `["urgent"]` 不行。

<a name="comparing-models"></a>
### 比较模型

要检查两个模型实例是否代表同一条数据库记录（例如检查评论作者是否也是文章作者），请调用 `is` 或 `is_not`。已加载的 `#[belongs_to]` 和 `#[has_one]` 关联直接支持这两个方法：

```rust
let post = Post::query()
    .with(Post::user)
    .with(Post::comments.with(Comment::user))
    .find_or_fail(id)
    .await?;

for comment in &post.comments {
    let from_author = comment.user.is(&post.user);
}
```

`is` 只比较模型的主键和数据库连接，因此从 `archive` 连接加载的用户不会被认为等于默认连接上主键相同的用户；而一个其他列已被更新的模型仍然匹配它原来的记录。如果你想按每个字段做值级别比较（例如在测试中），请派生 `PartialEq` 并使用 `==`。当 `#[belongs_to]` 关联尚未加载时，直接比较外键（`post.user_id == user.id`）。

<a name="route-model-binding"></a>
## 路由模型绑定

对模型进行查看或修改的路由通常会在 URL 中包含它的键，例如 `/posts/42`。与其手动查询文章，不如把它声明为处理器参数。Laravel 会从与结构体蛇形命名相匹配的路由参数中解析模型：`Post` 对应 `{post}`，`BlogPost` 对应 `{blog_post}`：

```rust
// src/routes/web.rs
route.get("/posts/{post}", posts::show);
```

```rust
use laravel::inertia::{self, Page, props};

use crate::models::Post;

pub async fn show(post: Post) -> Page {
    inertia::render("Posts/Show", props! { post })
}
```

Laravel 会用该参数去匹配模型的主键或配置的 `route_key`。记录不存在或值无法解析时（例如 `i64` 主键收到 `/posts/hello`），会自动返回 `404` 响应。

你也可以把模型直接传给 `route!` 和 `redirect!`，代替它的原始主键：

```rust
// "/posts/42", or "/posts/hello-world" with route_key = "slug"
Ok(redirect!(posts::show, &post))
```

当一条路由绑定同一模型类型的两个参数时（例如 `/users/{user}/friends/{friend}`），把其中一个提取为 `user: User`，另一个用 `request.model::<User>("friend").await?` 解析。

<a name="customizing-the-key"></a>
### 自定义键

有时某条路由需要用另一列来解析模型。例如，公开博客路由可能按 `slug` 查找文章，而管理后台路由继续使用主键。在路由参数中冒号后面指定列名，处理器里仍然提取 `post: Post`：

```rust
// src/routes/web.rs
route.get("/blog/{post:slug}", blog::show);
route.get("/admin/posts/{post}", admin::posts::show);
```

Laravel 会按该列的 Rust 类型解析路由片段，该类型必须是文本、整数、UUID 或 ULID。如果指定的字段在模型上不存在，会返回 `500` 错误并指出未知字段。

URL 生成会自动遵循各路由的参数语法，因此传入同一个 `Post` 就能为两条路由分别生成正确的 URL：

```rust
route!(blog::show, &post)?;         // "http://localhost/blog/hello-world"
route!(admin::posts::show, &post)?; // "http://localhost/admin/posts/42"
```

如果所有路由都应按同一列绑定模型，请改为在 `#[model]` 上设置 `route_key`，如[表名与列名](#table-and-column-names)所示。

<a name="nested-models"></a>
### 嵌套模型

一条路由可以把一个模型嵌套在另一个模型之下，例如 `/users/{user}/blog/{post:slug}`。当子参数使用[自定义键](#customizing-the-key)（如 `{post:slug}`）时，Laravel 会自动把文章限定在该用户范围内。请求其他用户的文章会返回 `404`，因此两个用户可以各自拥有一个 slug 为 `hello-world` 的文章：

```rust
route.get("/users/{user}/blog/{post:slug}", blog::show);

pub async fn show(user: User, post: Post) -> Page {
    inertia::render("Posts/Show", props! { user, post })
}
```

当子参数按主键绑定（如 `/users/{user}/posts/{post}`）时，Laravel 默认独立绑定它。要要求子模型属于父模型，请在路由或嵌套的 [`resource!`](/rust/docs/routing#nested-resources) 上调用 `scope_bindings`：

```rust
route.get("/users/{user}/posts/{post}", posts::show).scope_bindings();

resource!(users::posts).scope_bindings();
```

要为整组路由启用限定作用域的绑定，请在 `group` 之前调用 `scope_bindings`：

```rust
route.scope_bindings().group(|route| {
    route.get("/users/{user}/posts/{post}", posts::show);
    route.get("/teams/{team}/members/{user}", members::show);
});
```

Laravel 通过连接两个模型的[关联](/rust/docs/model-relationships)来解析限定作用域的子模型。首先，它在父模型上查找与子参数名复数形式相匹配的关联（例如 `{post}` 对应 `User::posts`），支持 `#[has_one]`、`#[has_many]`、`#[belongs_to_many]` 和[远层关联](/rust/docs/model-relationships#has-many-through)。启用 `scope_bindings` 后，`/teams/{team}/members/{user}` 只匹配该团队的成员，`/projects/{project}/deployments/{deployment}` 只匹配属于该项目各环境的部署。如果父模型上没有匹配的关联名，Laravel 会退回到子模型上指向父模型的 `#[belongs_to]` 关联，或两个模型之间唯一的那条关联。[Has-one-of-many](/rust/docs/model-relationships#has-one-of-many) 关联（如 `latest_order`）永远不会用于限定绑定，而[经过筛选的关联](/rust/docs/model-relationships#filtered-relationships)（如 `admins`）也永远不会遮蔽未筛选的关联（如 `members`）。

父参数是紧挨在子参数前面的那个参数，按它的模型命名（例如 `User` 对应 `{user}`）。你也可以按子模型上的 `#[belongs_to]` 关联来命名父参数，例如 `Post` 声明了 `author` 关联时用 `{author}`：

```rust
use laravel::model::{BelongsTo, model};

#[model]
pub struct Post {
    pub id: i64,
    pub author_id: i64,
    pub title: String,
    #[belongs_to]
    pub author: BelongsTo<User>,
}
```

```rust
route.get("/authors/{author}/posts/{post}", posts::show).scope_bindings();
```

在这个处理器中，提取 `post: Post`，并用 `request.model::<User>("author").await?` 查找作者。

如果两个模型之间有多条关联且没有一条匹配参数名，Laravel 会返回 `500` 错误并列出有歧义的关联。如果两个模型之间没有任何关联，子模型会在不限定作用域的情况下绑定。

要禁用带自定义键的路由上的自动作用域限制，请在路由或路由组上调用 `without_scoped_bindings`：

```rust
route.get("/users/{user}/blog/{post:slug}", blog::show).without_scoped_bindings();
```

路由级别的调用会覆盖它所在组的设置，因此 `scope_bindings` 组内的单条路由可以用 `without_scoped_bindings` 选择退出，反之亦然。

<a name="creating-models"></a>
## 创建模型

`create!` 插入一行，并返回已存储的模型，其中包含生成的键、[时间戳](#timestamps)和数据库默认值。下面这个处理器为当前登录用户创建一篇文章：

```rust
use laravel::model::create;
use laravel::prelude::*;

use crate::models::{Post, User};

pub async fn store(Authenticated(user): Authenticated<User>) -> laravel::Result<Redirect> {
    let post = create!(Post { title: "My first post", user: &user }).await?;

    Ok(redirect!(posts::show, &post))
}
```

每个字段设置同名的列，省略的列则得到 `NULL` 或数据库默认值。简写字段语法与标准 Rust 结构体字面量一致；[`#[belongs_to]` 关联](/rust/docs/model-relationships#belongs-to)接受关联模型，因此 `user: &user` 会填充 `user_id`。

每个字段接受其列类型的值，或一个用于克隆的引用，也支持常见转换：`String` 接受 `&str`，`Option<T>` 接受 `T`，`Timestamp` 接受 `laravel::now()`，`PasswordHash` 接受明文密码或 [`Password`](/rust/docs/hashing#password-fields)，Laravel 会在存储前用 [`hash::make`](/rust/docs/hashing) 对它做哈希。如果值与列不匹配，编译器错误会列出可接受的类型。

<a name="fill-structs"></a>
### 填充结构体

根据请求输入创建模型时，客户端可以提交你的表单从未渲染过的字段。如果允许任意字段填充模型，攻击者就能发送 `is_admin=1` 来提升自己的权限。

填充结构体显式列出请求允许写入的列。用 `#[laravel::input(fills = Post)]` 标注它以指定目标模型，并派生 `Deserialize`、[`Validate`](/rust/docs/validation) 和 `Fill`，然后在 `create!` 末尾展开 `..input`：

```rust
use laravel::model::create;
use laravel::prelude::*;

use crate::models::{Post, User};

#[laravel::input(fills = Post)]
#[validate(authenticated)]
pub struct NewPost {
    #[validate(required, max_length(255))]
    pub title: String,
    #[validate(required)]
    pub body: String,
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    Valid(input): Valid<NewPost>,
) -> laravel::Result<Redirect> {
    let post = create!(Post { user: &user, ..input }).await?;

    Ok(redirect!(posts::show, &post))
}
```

由于填充结构体只写入你在它上面声明的字段，客户端无法篡改 `user_id` 之类的列。请为每个表单定义一个专用填充结构体，只包含该表单允许修改的字段。放在 `..input` 之前的显式字段会覆盖 `input` 中的值，这与 Rust 的结构体更新语法一致。

有两个字段属性可以自定义字段到模型的映射：

- `#[fill(column = "nickname")]` 把表单字段映射到模型上名称不同的列。
- `#[fill(skip)]` 将该字段排除在模型写入之外，适用于 `tag_ids` 这类由你单独处理的额外输入。

如果在创建模型后还需要继续使用 `input`（例如读取 `#[fill(skip)]` 字段），请改用 `..&input` 借用它。例如，下面这个处理器先创建文章，然后通过 [`#[belongs_to_many]` 关联](/rust/docs/model-relationships#belongs-to-many)附加标签：

```rust
use crate::models::Tag;

#[laravel::input(fills = Post)]
#[validate(authenticated)]
pub struct NewPost {
    #[validate(required, max_length(255))]
    pub title: String,
    #[fill(skip)]
    #[serde(default)]
    #[validate(max_items(10), each(exists(Tag::id)))]
    pub tag_ids: Vec<i64>,
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    Valid(input): Valid<NewPost>,
) -> laravel::Result<Redirect> {
    let post = create!(Post { user: &user, ..&input }).await?;

    post.tags().attach(&input.tag_ids).await?;

    Ok(redirect!(posts::show, &post))
}
```

`update!(post { ..&input })` 和构建器的 `fill(&input)` 也接受借用的引用。

构建只提交变更字段的部分更新端点时，请用 `Sometimes<T>` 包裹可选表单字段。要了解更多，请参阅[只更新请求发送的字段](#updating-only-the-fields-a-request-sends)。

要详细了解 `#[laravel::input]` 结构体、验证规则、授权和自定义错误消息，请参阅[验证指南](/rust/docs/validation#validation-quickstart)。

<a name="fill-structs-outside-a-request"></a>
#### 在请求之外使用填充结构体

当填充结构体不是来自 HTTP 请求时（例如控制台命令或后台任务使用的领域结构体），请直接用 `#[fills(Post)]` 派生 `Fill`；如果还想用 [`validate`](/rust/docs/validation#validating-outside-a-request) 检查它的字段，再加上 `Validate`：

```rust
use laravel::model::{Fill, create};
use laravel::validation::Validate;

use crate::models::{Post, User};

#[derive(Validate, Fill)]
#[fills(Post)]
pub struct PublishPost {
    #[validate(required, max_length(255))]
    pub title: String,
    #[validate(required)]
    pub body: String,
}

pub async fn publish(author: &User, input: PublishPost) -> laravel::Result<Post> {
    input.validate().await?;

    create!(Post {
        user: author,
        ..input
    })
    .await
}
```

<a name="required-columns"></a>
### 必需列

每个不可空列都是必需的，除非它带有 `#[default]`、是生成的主键，或是由框架管理的时间戳。如果在 `create!` 中省略了必需列，编译会失败，并给出列出缺失字段的消息：

```text
error[E0080]: evaluation panicked: can't create a `Post` without `user` (or `user_id`) and `title`
```

当必需列由填充结构体、[`creating` 钩子](#hooks)或 `user.posts()` 之类的关联构建器动态提供时，Laravel 会把检查推迟到运行时；如果有任何缺失，会在执行插入之前返回错误。你也可以用 `..` 结束字段列表，显式跳过编译期检查，如 [`first_or_create`](#finding-or-creating-models) 所示。

<a name="creating-related-models-together"></a>
### 一起创建关联模型

在 `create!` 中为关联字段传入结构体字面量，会自动插入那条关联记录。Laravel 会先插入 `#[belongs_to]` 父记录、再插入主行，最后插入 `#[has_one]`、`#[has_many]`、`#[belongs_to_many]` 及其[多态](/rust/docs/model-relationships#polymorphic-relationships)对应物：

```rust
use laravel::model::create;

use crate::models::{Post, User};

let post = create!(Post {
    title: "Hello",
    user: User { name: "Abigail", email: "abigail@laravel.com", password: "secret" },
})
.await?;
```

要一次插入多个同类型模型，请把带方括号的列表传给 `create!`，它按顺序返回已创建模型的 `Vec`：

```rust
let posts = create!([
    Post { title: "One", user: &user },
    Post { title: "Two", user: &user },
])
.await?;
```

这两种形式都会把所有插入包在同一个事务中，因此任何失败都会全部回滚。返回的模型已经在内存中填充了刚创建的关联，所以上面读取 `post.user` 不需要额外查询；与父模型一起创建的子模型也已经在其 `#[belongs_to]` 或 `#[morph_to]` 字段中持有该父模型。

<a name="building-a-create-in-steps"></a>
### 逐步构建创建操作

当要设置的列取决于运行时条件时，请使用 `Post::create()` 返回的构建器，而不是 `create!`。它为每个列和关联都提供了 setter，还提供 `.fill(input)` 作为 `..input` 的构建器等价写法。下面这个版本的 `store` 处理器会在作者邮箱已验证时立即发布文章：

```rust
use laravel::prelude::*;

use crate::models::{Post, User};

pub async fn store(
    Authenticated(user): Authenticated<User>,
    Valid(input): Valid<NewPost>,
) -> laravel::Result<Redirect> {
    let mut create = Post::create().user(&user).fill(input);

    if user.email_verified_at.is_some() {
        create = create.published_at(laravel::now());
    }

    let post = create.await?;

    Ok(redirect!(posts::show, &post))
}
```

<a name="finding-or-creating-models"></a>
### 查找或创建模型

有时你想获取匹配某个条件的已有记录，若不存在则插入它（例如按邮箱查找用户）。请把条件和 `create!` 表达式或填充结构体传给 `first_or_create`：

```rust
use laravel::model::create;

use crate::models::User;

let user = User::first_or_create(
    User::email.eq(email),
    create!(User { name, password, .. }),
)
.await?;
```

插入新行时，Laravel 会自动复制查找条件中用 `&` 组合的 `eq` 值，因此你不需要在 `create!` 里重复 `email`（末尾的 `..` 告诉 `create!` 该值由条件提供）。`gt` 或 `|` 之类的非相等子句只用于查找。

`update_or_create` 接受相同的参数，但如果匹配的行已存在，它会用提供的值更新该行，而不是原样返回：

```rust
let user = User::update_or_create(
    User::email.eq("taylor@laravel.com"),
    create!(User { name: "Taylor Otwell", password: "secret", .. }),
)
.await?;
```

当你需要知道记录是新建的还是已存在时（例如只在创建时发送欢迎邮件），在 await 之前链式调用 `.found_or_created()`。它返回 `FoundOrCreated::Created(model)` 或 `FoundOrCreated::Found(model)`：

```rust
use laravel::mail;
use laravel::model::FoundOrCreated;

use crate::mail::Welcome;

let user = User::first_or_create(User::email.eq(email), create!(User { name, password, .. }))
    .found_or_created()
    .await?;

if let FoundOrCreated::Created(user) = &user {
    mail::to(user).queue(Welcome::new(user)?).await?;
}

let user = user.into_model();
```

如果另一个并发请求在查找和插入之间插入了该行，竞争失败的那个请求会解析为 `Found`，从而确保欢迎邮件只发送一次。

请在查找列（如 `email`）上添加唯一索引，这样并发请求就无法插入重复行。有了唯一索引，Laravel 会捕获竞争失败的插入引发的约束冲突，并自动取回成功插入的行。

<a name="inserting-many-rows"></a>
### 插入多行

导入大批记录时，用 `create!` 逐条插入很慢，而且你很少需要拿回每一个填充好的模型。请用 `insert` 配合 `row!` 宏（或[填充结构体](#fill-structs)列表）在单条 SQL 语句中写入所有行，并返回插入的行数：

```rust
use laravel::model::row;

use crate::models::User;

let inserted = User::insert(row!([
    User { email: "taylor@laravel.com", name: "Taylor", password: "secret" },
    User { email: "abigail@laravel.com", name: "Abigail", password: "secret" },
]))
.await?;
```

插入动态的记录列表时（例如从 CSV 解析出的行），请改为用单行的 `row!(User { .. })` 映射每一项：

```rust
let rows = imports.into_iter().map(|item| {
    row!(User {
        email: item.email,
        name: item.name,
        password: item.password,
    })
});

let inserted = User::insert(rows).await?;
```

`insert` 仍会自动设置时间戳并哈希 `PasswordHash` 列。`row!` 在编译期校验必需列，而填充结构体则在语句执行前校验。

<a name="upserts"></a>
当部分传入的行可能已存在时，请使用 `upsert` 在单条语句中插入新行并更新已有行。传入行、用于标识已有记录的唯一列，以及冲突时要更新的列：

```rust
let rows = row!([
    User { email: "taylor@laravel.com", name: "Taylor Otwell", password: "secret" },
    User { email: "jess@laravel.com", name: "Jess", password: "secret" },
]);

let affected = User::upsert(rows, [User::email], [User::name]).await?;
```

由于类型化列携带各自的 Rust 类型，Rust 数组只能接受同类型的列。当用于匹配或更新的列类型不同时（例如 `String` 和 `Option<Timestamp>`），请改为传入元组：

```rust
// Same column types (`i64` and `i64`): pass an array...
Post::upsert(posts, [Post::id], [Post::votes, Post::views]).await?;

// Mixed column types (`String` and `Option<Timestamp>`): pass a tuple...
User::upsert(users, [User::email], (User::name, User::email_verified_at)).await?;
```

当邮箱匹配的用户已存在时，`upsert` 只更新 `name` 和 `updated_at`，其他列保持不变。PostgreSQL 和 SQLite 要求在标识列上有唯一索引。MySQL 和 MariaDB 会使用表上的每一个主键或唯一索引来检测冲突，与[查询构建器的 `upsert`](/rust/docs/queries#upserts)相同。

由于 `insert` 和 `upsert` 直接写入行而不填充模型，它们不会运行[钩子](#hooks)、分发[事件](#events)，也不会创建嵌套的关联模型（请改为传入已有父模型，如 `user: &user`）。

<a name="replicating-models"></a>
### 复制模型

如果你想创建一条与现有模型大部分属性相同的新记录（例如把收货地址复制一份作为账单地址），请在 `create!` 末尾展开 `..shipping.replicate()`，只覆盖不同的字段：

```rust
use laravel::model::create;

use crate::models::Address;

let shipping = create!(Address {
    kind: "shipping",
    line_1: "123 Example Street",
    city: "Victorville",
    state: "CA",
    postcode: "90001",
})
.await?;

let billing = create!(Address { kind: "billing", ..shipping.replicate() }).await?;
```

新行会获得新的主键和时间戳，`..shipping.replicate()` 之前的任何字段都会覆盖复制来的列。`shipping` 上已加载的关联不会被复制，因为订单之类的关联行仍然链接到原来的行；需要时请在新模型上[加载它们](/rust/docs/model-relationships#loading-into-models-you-already-have)。创建构建器也接受通过 `.fill(shipping.replicate())` 传入的副本。

要把特定列排除在复制之外，让它们回落到数据库默认值或 `NULL`，请链式调用 `.except(...)`：同类型列传数组，混合类型传元组。例如，下面这个处理器复制一次航班，但不复制它最后飞行时间和飞行员：

```rust
use laravel::model::create;
use laravel::prelude::*;

use crate::models::Flight;

pub async fn duplicate(flight: Flight) -> laravel::Result<Redirect> {
    let copy = create!(Flight {
        ..flight.replicate().except((Flight::last_flown_at, Flight::last_pilot_id))
    })
    .await?;

    Ok(redirect!(flights::show, &copy))
}
```

<a name="updating-models"></a>
## 更新模型

`update!` 修改已有模型，只写入发生变化的列以及 `updated_at`。例如，下面这个处理器通过[路由模型绑定](#route-model-binding)解析文章，并用经过验证的表单更新它：

```rust
use laravel::model::update;
use laravel::prelude::*;

use crate::models::Post;

#[laravel::input(fills = Post)]
#[validate(anyone)]
pub struct EditPost {
    #[validate(required, max_length(255))]
    pub title: String,
}

pub async fn update(
    mut post: Post,
    Valid(input): Valid<EditPost>,
) -> laravel::Result<Redirect> {
    update!(post { published_at: laravel::now(), ..input }).await?;

    Ok(redirect!(posts::show, &post))
}
```

字段赋值遵循与 `create!` 相同的规则：传入 `None` 会清空 `Option` 列，向 `#[belongs_to]` 字段（如 `user: &other`）传入关联模型会更新 `user_id`。await 之后，`post` 在内存中反映更新后的值。如果没有任何字段值实际发生变化，Laravel 会完全跳过查询、钩子和事件。

要在单条查询中更新多条记录，请参阅[更新多行](#updating-many-rows)。

<a name="updating-only-the-fields-a-request-sends"></a>
### 只更新请求发送的字段

`Option` 字段在请求中缺失时会写入 `NULL`。这符合 HTML 表单的行为：表单会提交每个字段，并把空的文本输入发送为 `null`。而 JSON `PATCH` 请求或只发送变更字段的 Inertia 表单会省略未改动的字段，这样 `Option` 字段就会清空那些列。

要区分省略的字段和显式的 `null` 值，请把这些字段声明为 `Sometimes<T>`。省略的字段解码为 `Sometimes::Missing`，会被 `..input` 跳过，从而保留列中现有的值；提交的字段则解码为 `Sometimes::Present`。对于 `Sometimes<Option<T>>` 字段，显式 `null` 会解码为 `Present(None)` 并清空该列。例如，假设 `users` 有一个可空的 `bio` 列：

```rust
use laravel::model::update;
use laravel::prelude::*;
use laravel::validation::Sometimes;

use crate::models::User;

#[laravel::input(fills = User)]
#[validate(authenticated)]
pub struct EditProfile {
    #[validate(required, max_length(255))]
    pub name: Sometimes<String>,
    #[validate(max_length(1000))]
    pub bio: Sometimes<Option<String>>,
}

pub async fn update(
    Authenticated(mut user): Authenticated<User>,
    Valid(input): Valid<EditProfile>,
) -> laravel::Result<Redirect> {
    update!(user { ..input }).await?;

    Ok(Redirect::back())
}
```

使用这个表单时，发送 `{"name": "Taylor"}` 只会更新 `name`，不会碰 `bio`；而发送 `{"bio": null}` 只会清空 `bio`，不会碰 `name`。

验证会跳过请求中省略的任何 `Sometimes` 字段，因此 `name` 上的 `required` 表示该值只要出现就不能为空。要详细了解验证规则和 `present()` 之类的辅助方法，请参阅[请求可以省略的字段](/rust/docs/validation#fields-a-request-may-leave-out)。

`create!` 也会跳过缺失的 `Sometimes` 字段，让它们的列获得数据库默认值。创建表单必须始终提供的字段不要使用 `Sometimes`。

<a name="incrementing-a-column"></a>
### 递增列

文章的浏览量之类的计数器经常被并发请求更新。在 `update!` 中使用 `+=` 或 `-=` 会发出原子性的数据库更新（如 `views = views + 1`），因此并发递增永远不会互相覆盖，之后再更新内存中的模型：

```rust
update!(post { views += 1 }).await?;
update!(post { votes -= 1 }).await?;
```

`+=` 和 `-=` 适用于整数、浮点数和 `Decimal` 列。你也可以直接调用 `post.increment(Post::views, 1)` 或 `post.decrement(Post::votes, 1)`。

<a name="building-an-update-in-steps"></a>
### 逐步构建更新操作

正如 `Post::create()` 可以动态构建插入，`post.update()` 返回的构建器为每个列提供 setter，还提供 `fill`、`increment` 和 `decrement`。例如，下面这段代码从表单更新文章，并在保存为草稿时清空 `published_at`：

```rust
use laravel::time::Timestamp;

let mut update = post.update().fill(&input);

if input.draft {
    update = update.published_at(None::<Timestamp>);
}

update.await?;
```

由于 `Option` 列的 setter 接受多种可选类型，请给 `None` 标注内部类型（如 `None::<Timestamp>`）。

<a name="updating-many-rows"></a>
### 更新多行

当你需要对匹配某个查询的每条记录应用相同的变更时（例如发布某个用户的所有草稿），请把查询而不是单个模型传给 `update!`，以执行一条批量 `UPDATE` 语句，而无需把行加载到内存：

```rust
use laravel::model::update;
use laravel::prelude::*;

use crate::models::{Post, User};

pub async fn publish_drafts(
    Authenticated(user): Authenticated<User>,
) -> laravel::Result<Redirect> {
    update!(user.posts().filter(Post::published_at.is_null()) {
        published_at: laravel::now(),
    })
    .await?;

    Ok(Redirect::back())
}
```

`update!` 返回受影响的行数。字段的行为与单模型更新相同，因此拼错的列和类型不匹配都会导致编译失败，而 `views += 1`、`..input` 和 `user: &editor` 都可以使用。Laravel 还会自动更新 `updated_at`，除非你显式设置它：

```rust
update!(Post::query().filter(Post::user_id.eq(old_author.id)) {
    user: &new_author,
})
.await?;

update!(Post::query().filter(!Post::published_at.is_null()) {
    views += 1,
})
.await?;
```

由于批量查询更新从不实例化模型，它们不会运行[钩子](#hooks)，也不会分发[事件](#events)。如果监听器必须为每条变化的记录收到事件，请加载模型并逐个更新。

你也可以把关联查询传给 `update!`（包括 `#[belongs_to_many]` 关联），或者用 `update()`、`increment` 和 `decrement` 动态构建批量更新：

```rust
update!(post.tags() { featured: true }).await?;

Post::query()
    .filter(Post::published_at.is_null())
    .update()
    .published_at(laravel::now())
    .await?;

Post::query()
    .filter(!Post::published_at.is_null())
    .increment(Post::views, 1)
    .await?;
```

对于类型化 setter 无法表达的写入（例如更新单个 JSON 路径，或用 SQL 从另一列计算某列），请用 `db::values!` 调用 `update_values`。查询的筛选条件、表、连接和 `updated_at` 时间戳仍然生效，不过列名和值类型不会在编译期检查：

```rust
use laravel::db::{col, values};

Post::query()
    .filter(Post::votes.gt(100))
    .update_values(values! { "options->theme": "dark", score: col("votes") * 2 })
    .await?;
```

模型也提供 `update_values`，它会更新该行并像 [`refresh`](#reloading-from-the-database) 那样重新加载它，使模型反映数据库写入的列：

```rust
post.update_values(values! { "options->theme": "dark" }).await?;
```

<a name="reloading-from-the-database"></a>
### 从数据库重新加载

如果在加载记录之后，另一个请求、监听器或批量查询更新了它，可以用 `fresh` 从数据库取回一个全新的 `Option<Post>`（行已被删除时返回 `None`），或用 `refresh` 就地重新加载现有模型及其所有[已加载的关联](/rust/docs/model-relationships#eager-loading)：

```rust
let latest: Option<Post> = post.fresh().await?;

post.refresh().await?;
```

<a name="deleting-models"></a>
## 删除模型

在模型上调用 `delete` 即可从数据库删除它的行。由于 `delete` 按值消耗模型，Rust 会阻止你在删除后意外继续使用该模型：

```rust
post.delete().await?;
```

如果你已经知道要删除记录的主键（例如批量操作中选中的 ID），请把它们传给 `destroy`。它会在删除前加载每个模型，因此[钩子](#hooks)和[事件](#events)仍会运行，并返回删除的记录数：

```rust
let deleted = Post::destroy([1, 2, 3]).await?;
```

要在 SQL 中直接删除匹配的行而不加载它们，请在查询上调用 `delete`。它返回删除的行数，并且与[批量更新](#updating-many-rows)一样跳过钩子和事件：

```rust
let deleted = Post::query()
    .filter(Post::votes.eq(0))
    .delete()
    .await?;
```

请注意，在 `#[belongs_to_many]` 关联上调用 `post.tags().delete()` 会删除 `Tag` 行本身；如果只想解除标签与文章的关联，请改为调用 [`detach`](/rust/docs/model-relationships#attaching-and-syncing-join-rows)。

模型查询删除也支持 `order_by` 和 `limit`，因此可以轻松地按有界批次清理旧行。例如，下面这个查询删除最旧的 1,000 篇文章：

```rust
let deleted = Post::query().oldest(Post::created_at).limit(1000).delete().await?;
```

[批量更新](#updating-many-rows)同样支持 `order_by` 和 `limit`。例如，下面这个查询发布最旧的十篇草稿：

```rust
let drafts = Post::query()
    .filter(Post::published_at.is_null())
    .oldest(Post::created_at)
    .limit(10);

update!(drafts { published_at: laravel::now() }).await?;
```

<a name="serializing-models"></a>
## 序列化模型

由于 `#[model]` 会自动派生 `Serialize`，你可以直接从 JSON 端点返回模型（`Json(post)`），或把它们传给 Inertia 页面（`props! { post }`）和视图（`data! { post }`）。默认情况下，结构体上的每一列都会包含在序列化输出中。

要从序列化响应中隐藏某一列（例如内部备注或账单标识符），请用 `#[serde(skip)]` 标注它（如果模型还派生了 `Deserialize`，则用 `#[serde(skip_serializing)]`）：

```rust
use laravel::auth::RememberToken;
use laravel::crypt::Encrypted;
use laravel::hash::PasswordHash;
use laravel::model::model;

#[model]
pub struct User {
    pub id: i64,
    pub name: String,
    pub email: String,
    #[serde(skip)]
    pub password: PasswordHash,
    #[serde(skip)]
    pub remember_token: Option<RememberToken>,
    #[serde(skip)]
    pub api_secret: Option<Encrypted<String>>,
    #[serde(skip)]
    pub internal_notes: Option<String>,
}
```

敏感包装类型（`PasswordHash`、`RememberToken` 和 `Encrypted<T>`）故意不实现 `Serialize`；除非标记 `#[serde(skip)]`，否则 `#[model]` 会在编译期拒绝它们，从而防止机密意外泄露到前端。

有几个字段无需任何属性就会自动跳过：

- **未加载的关联：**除非用 `with` 预加载，否则 `BelongsTo`、`HasOne`、`HasMany` 以及其他关联字段都不会出现在 JSON 中（`posts_count` 之类的关联聚合也只有在用 `with_count` 请求时才会出现）。
- **框架元数据：**`#[model]` 添加的内部字段（例如记录是从哪个数据库连接加载的）总会被跳过。

标准 Serde 属性在模型上同样有效：在列上用 `#[serde(rename = "...")]`，在结构体上用 `#[serde(rename_all = "camelCase")]`（它会重命名列、已加载的关联和关联聚合），或用 `#[serde(skip_serializing_if = "Option::is_none")]` 省略 `None` 值。只有在需要从 JSON 反序列化回模型时（例如把它存入[缓存](/rust/docs/cache)），才需要在模型上派生 `Deserialize`。

当端点需要的 JSON 结构与模型不同时（例如只向管理员暴露额外字段，或包含计算属性），请定义一个派生 `Serialize` 的专用响应结构体，并用 `Json` 返回它：

```rust
use laravel::prelude::*;
use serde::Serialize;

use crate::models::User;

#[derive(Serialize)]
pub struct PublicProfile {
    pub id: i64,
    pub name: String,
}

impl From<User> for PublicProfile {
    fn from(user: User) -> Self {
        Self {
            id: user.id,
            name: user.name,
        }
    }
}

pub async fn show(user: User) -> Json<PublicProfile> {
    Json(user.into())
}
```

<a name="hooks"></a>
## 钩子

有些约束应当适用于模型的每一次写入，无论写入来自哪里，例如让文章的 slug 与标题保持同步，或阻止编辑已锁定的文章。模型钩子在写入执行之前运行，可以修改待写入的值，或返回错误来中止操作。请用 `#[model(hooks)]` 标注模型并实现 `Hooks`。每个方法都有默认的空实现，因此只需实现你需要的钩子：

```rust
use laravel::model::{Changes, Draft, Hooks, model};
use laravel::str::Str;

#[model(hooks)]
pub struct Article {
    pub id: i64,
    pub title: String,
    pub slug: String,
    pub locked: bool,
}

impl Hooks for Article {
    async fn creating(article: &mut Draft<Self>) -> laravel::Result<()> {
        if let Some(slug) = article.get(Article::title).map(|title| title.slug()) {
            article.set(Article::slug, slug);
        }

        Ok(())
    }

    async fn updating(&mut self, changes: &Changes<Self>) -> laravel::Result<()> {
        if changes.has(Article::title) {
            laravel::abort_if(self.locked, 409)?;

            self.slug = self.title.slug();
        }

        Ok(())
    }

    async fn deleting(&self) -> laravel::Result<()> {
        laravel::abort_if(self.locked, 409)
    }
}
```

| 钩子 | 接收的参数 | 运行时机 |
| --- | --- | --- |
| `creating` | 即将插入的列组成的 `Draft` | 插入之前 |
| `updating` | 带有变更的模型，以及 `Changes` | 更新之前。更新还会写入钩子对模型所做的变更 |
| `deleting` | 模型 | 删除之前 |

由于插入之前还不存在模型实例，`creating` 接收的是 `Draft` 而不是 `&mut Self`。调用 `draft.get(column)` 查看待写入的列值（返回 `Option`），调用 `draft.set(column, value)` 修改它。同时实现 `creating` 和 `updating`，就能在记录插入时以及标题每次变化时都保持 `slug` 同步。

<a name="events"></a>
## 事件

每次单模型写入之后，Laravel 会从 `laravel::model` 分发 `Created<M>`、`Updated<M>` 或 `Deleted<M>` [事件](/rust/docs/events)。注册监听器即可对模型写入做出反应，而无需把副作用耦合到处理器中，例如每当新用户注册时发送欢迎邮件：

```rust
// src/listeners/send_welcome_email.rs
use laravel::event::{Event, listener};
use laravel::model::Created;

use crate::models::User;

#[listener]
async fn send_welcome_email(event: Event<Created<User>>) -> laravel::Result<()> {
    let user = &event.model;

    // Send the welcome email to user.email...

    Ok(())
}
```

每个模型事件都通过 `event.model` 暴露受影响的记录。在[事务](/rust/docs/database#transactions)中，模型事件监听器会等到事务提交后才执行，如果事务回滚则跳过，从而避免为失败的注册发送邮件。如果希望监听器在事务内同步运行，让它自己的数据库写入也一起回滚，请用 [`#[listener(at_dispatch)]`](/rust/docs/events#running-listeners-in-the-transaction) 标注它。

`Updated` 事件还包含 `event.changes`，详细说明更新期间哪些列发生了变化：

```rust
use laravel::event::{Event, listener};
use laravel::model::Updated;

#[listener]
async fn verify_new_email(event: Event<Updated<User>>) -> laravel::Result<()> {
    if event.changes.has(User::email) {
        let previous: &str = event.changes.old(User::email);

        // Notify the previous address about the change...
    }

    Ok(())
}
```

用 `changes.new(column)` 查看更新后的值，或遍历 `changes` 获取每个变化列的名称及其旧值和新值（适合编写审计日志）。

要在队列工作进程上异步处理事件，请把监听器标记为 [`#[listener(queued)]`](/rust/docs/events#queued-listeners)。Laravel 只序列化模型的键，并在任务运行时重新加载记录。在队列监听器中，`changes` 只跟踪变化的列名而不含值，因此请用 `changes.has(column)` 或 `changes.columns()` 检查它。队列监听器无法订阅 `Deleted`，因为记录已不在数据库中。[队列任务](/rust/docs/queues#models-in-jobs)使用相同的基于键的查找来序列化和重新加载模型。

<a name="muting-events"></a>
### 静默事件

要在不分发模型事件的情况下执行写入（例如在不该发送邮件的填充器里），请在创建或更新上链式调用 `quietly()`，或调用 `delete_quietly()`：

```rust
create!(Post { title: "Hello", user: &user }).quietly().await?;
update!(post { views += 1 }).quietly().await?;
post.delete_quietly().await?;
```

要在多个操作中静默模型事件，请把异步块包在 `model::without_events` 中。模型钩子在块内仍会执行，因此 slug 之类的派生字段仍会被填充：

```rust
use laravel::model::{self, create};

model::without_events(async {
    create!(User { name: "Taylor", email: "taylor@laravel.com", password: "secret" }).await?;
    create!(User { name: "Abigail", email: "abigail@laravel.com", password: "secret" }).await?;

    Ok::<_, laravel::Error>(())
})
.await?;
```

<a name="which-writes-run-hooks-and-events"></a>
### 哪些写入会运行钩子和事件

钩子和事件只对作用于模型实例的写入运行。批量查询写入、`insert` 和 `upsert` 直接在 SQL 中修改行而不填充模型，因此两者都会跳过：

| 写入方式 | 钩子 | 事件 |
| --- | --- | --- |
| `create!`、`create`、列表、关联模型，以及通过关联创建 | 每一行运行 `creating` | 每一行触发 `Created` |
| `first_or_create` 和 `update_or_create` | 插入时运行 `creating`，更新时运行 `updating` | 插入时触发 `Created`，更新时触发 `Updated` |
| `update!`、`update`、`increment` 和 `decrement` | `updating` | `Updated` |
| `delete` 和 `destroy` | `deleting` | 每个模型触发 `Deleted` |
| `insert`、`upsert`、`update_values`，以及查询上的 `update!`、`update` 和 `delete` | 无 | 无 |

<a name="testing"></a>
## 测试

在测试中，用[工厂](/rust/docs/factories)填充记录，调用路由，并用[数据库断言](/rust/docs/testing#database-assertions)验证数据库状态。启用 [`refresh_database`](/rust/docs/testing#refreshing-the-database)，让每个测试都针对干净且已迁移的表结构运行：

```rust
// tests/posts.rs
use laravel::testing::prelude::*;

use app::models::{Post, User};

#[laravel::test]
async fn users_can_delete_their_posts(app: Application) -> laravel::Result<()> {
    let user = User::factory().create().await?;
    let post = Post::factory().for_(Post::user, &user).create().await?;

    app.delete(&format!("/posts/{}", post.id)).acting_as(&user).await.assert_redirect();

    app.assert_model_missing(&post).await;

    Ok(())
}
```

由于自增序列会跨测试持续递增，请针对你创建的模型返回的键做断言，而不是硬编码的 ID（如 `1`）。

要详细了解数据库断言、刷新和填充测试数据库以及测试模型事件，请参阅[测试指南的数据库测试一节](/rust/docs/testing#testing-the-database)。
