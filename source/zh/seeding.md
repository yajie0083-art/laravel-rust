# 数据库：数据填充

- [简介](#introduction)
- [编写填充器](#writing-seeders)
    - [填充器的位置](#where-seeders-live)
    - [使用模型工厂](#using-model-factories)
    - [调用其他填充器](#calling-additional-seeders)
    - [静默模型事件](#muting-model-events)
    - [可以重复运行的填充器](#seeders-you-can-run-again)
- [运行填充器](#running-seeders)
    - [迁移后填充](#seeding-after-migrating)
    - [选择连接](#choosing-a-connection)
    - [强制在生产环境运行填充器](#forcing-seeding-production)
- [在测试中填充](#seeding-in-tests)

<a name="introduction"></a>
## 简介

Laravel 支持用填充器函数向数据库填充测试数据，让你在运行迁移之后立即拥有测试账号、示例记录和基线参考数据。

填充器是用 `#[seeder]` 标注的 async 函数。新应用把填充器放在 `database/seeders` 中，`db:seed` 会运行默认的 `database` 填充器，除非你指定其他填充器：

```rust
// database/seeders/mod.rs
use laravel::db::seeder;
use laravel::model::create;

use crate::models::User;

/// 填充应用的数据库。
#[seeder(default, without_events)]
pub async fn database() -> laravel::Result<()> {
    // User::factory().count(10).create().await?;

    create!(User::factory() {
        name: "Test User",
        email: "test@example.com",
    })
    .await?;

    Ok(())
}
```

要使用默认填充器填充数据库，请执行 `db:seed` 命令：

```shell
laravel db:seed
```

<a name="writing-seeders"></a>
## 编写填充器

填充器不接受参数，并返回 `laravel::Result<()>`。在填充器中，你可以使用 [`create!`](/rust/docs/models#creating-models)、[查询构建器](/rust/docs/queries)、原生 SQL 或[模型工厂](/rust/docs/factories)插入记录。函数的名称就是该填充器的 CLI 名称。例如，这个填充器创建应用的默认角色：

```rust
// database/seeders/roles.rs
use laravel::db::seeder;
use laravel::model::row;

use crate::models::Role;

#[seeder]
pub async fn roles() -> laravel::Result<()> {
    let roles = ["admin", "editor", "viewer"].map(|name| row!(Role { name }));

    Role::upsert(roles, [Role::name], [Role::name]).await?;

    Ok(())
}
```

由于 `upsert` 按 `name` 匹配角色（假定 `name` 上有唯一索引），重新运行这个填充器不会插入重复的行。

填充器和[控制台命令](/rust/docs/console)一样在应用上下文中运行，因此 `config()`、`laravel::resolve` 以及你的模型都可以使用：

```rust
let importer = laravel::resolve::<CatalogImporter>().await?;
```

<a name="where-seeders-live"></a>
### 填充器的位置

新应用会在 `src/lib.rs` 中把 `database/seeders` 挂载为 `seeders` 模块：

```rust
// src/lib.rs
#[path = "../database/seeders/mod.rs"]
pub mod seeders;
```

Laravel 会自动发现编译进你的 crate 的每个 `#[seeder]` 函数，因此新增填充器只需在 `database/seeders/mod.rs` 中声明它的模块。同时请重新导出该填充器函数，好让其他填充器和测试可以调用它：

```rust
// database/seeders/mod.rs
mod posts;
mod roles;

pub use posts::posts;
pub use roles::roles;
```

<a name="using-model-factories"></a>
### 使用模型工厂

手动为几十条记录逐个写出各列很快就会变得乏味。你可以在填充器中使用[模型工厂](/rust/docs/factories)生成贴近真实的测试数据。例如，这个填充器创建十个用户，每个用户各有五篇已发布的文章：

```rust
// database/seeders/posts.rs
use laravel::db::seeder;

use crate::models::{Post, User};

#[seeder]
pub async fn posts() -> laravel::Result<()> {
    User::factory()
        .count(10)
        .has(User::posts, Post::factory().published().count(5))
        .create()
        .await?;

    Ok(())
}
```

当你需要填充数千行、又不需要以模型实例的形式返回时，请对工厂调用 [`insert`](/rust/docs/factories#inserting-many-rows) 而不是 `create`，这样会用批量语句写入，而不是为每条记录执行一次插入。

<a name="calling-additional-seeders"></a>
### 调用其他填充器

随着填充数据不断增长，请把它拆分成职责单一的填充器函数，并在默认的 `database` 填充器中按顺序调用它们：

```rust
#[seeder(default, without_events)]
pub async fn database() -> laravel::Result<()> {
    roles().await?;
    posts().await?;
    comments().await?;

    Ok(())
}
```

每次 `db:seed` 运行中，每个填充器最多执行一次，即使有多个填充器调用它也是如此。这意味着填充器可以安全地调用它所依赖的填充器，而不会产生重复记录。例如，`comments` 调用 `super::posts()`，这样单独运行 `db:seed comments` 时依然有文章可供评论：

```rust
// database/seeders/comments.rs
use laravel::db::seeder;

use crate::models::{Comment, Post, User};

#[seeder]
pub async fn comments() -> laravel::Result<()> {
    super::posts().await?;

    let users = User::all().await?;
    let posts = Post::all().await?;

    Comment::factory()
        .count(300)
        .recycle(&users)
        .recycle(&posts)
        .insert()
        .await?;

    Ok(())
}
```

如果你需要一个可复用、会以不同参数多次运行的辅助函数，例如创建两个规模不同的团队，请编写普通的 `async fn` 而不是 `#[seeder]`，并在填充器中调用它。

<a name="muting-model-events"></a>
### 静默模型事件

填充开发数据时，你通常不希望模型事件触发欢迎邮件之类的副作用。在 `#[seeder(without_events)]` 中加上 `without_events` 会为该填充器以及它调用的每个填充器静默[模型事件](/rust/docs/models#muting-events)，因此 `Created<User>` 之类的监听器不会运行：

```rust
// database/seeders/users.rs
use laravel::db::seeder;

use crate::models::User;

#[seeder(without_events)]
pub async fn users() -> laravel::Result<()> {
    User::factory().count(50).create().await?;

    Ok(())
}
```

模型钩子仍会执行，因此在 `creating` 钩子中填充的字段（例如 slug）仍会被设置。默认的 `database` 填充器开箱即启用了 `without_events`。

<a name="seeders-you-can-run-again"></a>
### 可以重复运行的填充器

第二次运行默认填充器会因 `email` 列的唯一索引而失败，因为测试用户已经存在。在本地开发中，`migrate:fresh --seed` 会从空数据库开始，从而避免这个问题。对于你打算在生产环境运行的填充器（例如添加默认角色的填充器），请使用 [`first_or_create`](/rust/docs/models#finding-or-creating-models)、`update_or_create` 或 `upsert`（如上面的 `roles` 填充器）让它具备幂等性。

把工厂传给 `first_or_create` 时，请同时在工厂属性中包含用于查找的列：

```rust
User::first_or_create(
    User::email.eq("test@example.com"),
    create!(User::factory() { name: "Test User", email: "test@example.com" }),
)
.await?;
```

如果不在工厂中覆盖 `email`，每次运行都会生成随机邮箱地址并插入一个重复用户。

应用在处理请求之前所依赖的必需参考数据应当放在[迁移](/rust/docs/migrations)中，这样它会在每次部署时对每个数据库运行一次。

<a name="running-seeders"></a>
## 运行填充器

运行 `db:seed` 执行默认填充器，或传入填充器名称只运行该填充器：

```shell
laravel db:seed
laravel db:seed posts
```

`db:seed` 会打印每个已完成的填充器及其执行时间：

```text
◆ roles  2.1ms
◆ posts  118.0ms
◆ comments  41.6ms
◆ database  163.2ms
◆ Database seeded.
```

Laravel 会把每次 `db:seed` 调用包在单个事务中，因此只要有任何一个填充器失败，所有改动都会干净地回滚。在 MySQL 和 MariaDB 上，`TRUNCATE` 或 `CREATE TABLE` 之类的语句会触发隐式提交，因此在这些语句之前插入的行会被保留。

如果外键约束让插入顺序变得棘手，请把该操作包在 [`without_foreign_key_constraints`](/rust/docs/schema#turning-foreign-key-checks-off) 中（在 PostgreSQL 上，这仅适用于用 `.deferrable()` 定义的外键）。

<a name="seeding-after-migrating"></a>
### 迁移后填充

要用一条命令重建并填充开发数据库，请给 `migrate:fresh` 传入 `--seed`（或传入 `--seeder=posts` 运行指定的填充器）。`migrate` 命令也接受同样的选项：

```shell
laravel migrate:fresh --seed
laravel migrate:fresh --seeder=posts
```

<a name="choosing-a-connection"></a>
### 选择连接

填充器默认在默认连接上运行，除非你用 `--database` 指定其他连接。命令运行期间该连接会成为默认连接，因此你的模型和查询会自动指向它：

```shell
laravel db:seed --database=reporting
```

<a name="forcing-seeding-production"></a>
### 强制在生产环境运行填充器

由于填充可能修改或覆盖数据，`db:seed` 在生产环境会要求确认。请传入 `--force` 在不询问的情况下运行，例如在部署脚本中：

```shell
./app db:seed roles --force
```

<a name="seeding-in-tests"></a>
## 在测试中填充

要在测试套件中运行填充器（针对单个测试、在每个测试之前，或每个测试数据库运行一次），请参阅[测试指南中关于数据库填充的部分](/rust/docs/testing#seeding-the-database)。
