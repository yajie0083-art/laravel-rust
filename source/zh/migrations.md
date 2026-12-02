# 数据库：迁移

- [简介](#introduction)
- [生成迁移](#generating-migrations)
- [迁移结构](#migration-structure)
    - [框架表](#framework-tables)
    - [修改已运行的迁移](#changing-a-migration-that-has-run)
    - [以非事务方式运行迁移](#running-a-migration-without-a-transaction)
    - [支持多种数据库](#supporting-several-databases)
- [运行迁移](#running-migrations)
    - [创建缺失的数据库](#creating-a-missing-database)
    - [查看哪些迁移已经运行](#checking-which-migrations-have-run)
    - [重建数据库](#rebuilding-the-database)
    - [选择连接](#choosing-a-connection)
    - [在生产环境运行迁移](#running-migrations-in-production)
- [注册迁移](#registering-migrations)
    - [添加迁移后重新构建](#rebuilding-after-adding-a-migration)
    - [扩展包迁移](#package-migrations)
- [压缩迁移](#squashing-migrations)
- [测试](#testing)

<a name="introduction"></a>
## 简介

迁移就像数据库的版本控制。它让你的团队用代码定义表结构并共享。如果你曾经不得不在队友拉取你的改动之后告诉他去给本地数据库加一个列，那你已经遇到过迁移要解决的问题了。

每个迁移都是 `database/migrations` 中的一个 Rust 文件，它通过[表结构构建器](/rust/docs/schema)或 SQL 修改你的表结构。Laravel 会把运行过的每个迁移记录到 `migrations` 表中，因此 `migrate` 命令只会执行数据库还没见过的迁移。迁移会编译进应用的二进制文件，所以部署后的服务器无需你的源文件也能运行它们。

<a name="generating-migrations"></a>
## 生成迁移

你可以使用 `make:migration` 命令生成迁移。它会在 `database/migrations` 中写入一个文件名以当前 UTC 时间开头的文件，这样迁移就会按你创建的顺序运行：

```shell
laravel make:migration create_posts_table
```

`make:migration` 会从迁移名推断目标表和操作。`create_posts_table` 或 `create_posts` 之类的名称会生成一个新的 `posts` 表骨架，包含 `id` 和时间戳；而 `add_slug_to_posts_table` 之类的名称则会提取最后一个 `_to_`、`_from_` 或 `_in_` 之后的表名，生成 `alter("posts", ..)` 代码块。

如果无法从名称推断出表，生成的迁移内容为空。你也可以显式指定表：新表用 `--create=posts`，已有的表用 `--table=posts`。

<a name="migration-structure"></a>
## 迁移结构

每个迁移定义一个公开的 `migrate` 函数，Laravel 在每个数据库上执行它一次。例如，这个迁移使用[表结构构建器](/rust/docs/schema)创建 `posts` 表，并自动为 PostgreSQL、MySQL、MariaDB 或 SQLite 生成合适的 SQL：

```rust
// database/migrations/2026_10_27_143000_create_posts_table.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("posts", |table| {
            table.id();
            table.foreign_id("user_id").constrained().cascade_on_delete();
            table.string("title");
            table.timestamp("published_at").nullable();
            table.timestamps();

            table.index(["user_id", "published_at"]);
        })
        .await
}
```

要了解表的 blueprint 上可用的全部列类型、索引和约束，请参阅[表结构构建器](/rust/docs/schema)指南。迁移也可以使用与应用其他部分相同的[查询 API](/rust/docs/database#raw-queries)执行查询，例如运行 `db::query!` 为新列回填数据。由于 `migrate` 在应用上下文中运行，`config()` 和容器服务同样可用。

当 `migrate` 接受 `&mut AnyTransaction<'_>` 时，Laravel 会把你的迁移以及它在 `migrations` 表中的记录一起包在同一个事务里。在 PostgreSQL 和 SQLite 上，失败的迁移会干净地回滚，不会留下部分表结构变更，因此你可以修正文件后重新运行 `migrate`。在该迁移所用连接上执行的任何查询都会自动加入这个事务。

每当执行 `CREATE TABLE` 之类的 DDL 语句时，MySQL 和 MariaDB 都会隐式提交，因此在这些引擎上，失败的迁移可能让之前的语句已经生效。为避免在 MySQL 和 MariaDB 上出现只应用一半的迁移，请把每个表变更放在单独的迁移文件中。

<a name="framework-tables"></a>
### 框架表

Laravel 的一些数据库驱动把数据存放在你很少改动的表中，例如 `database` 缓存存储的 `cache` 表，或 `database` 队列驱动的 `jobs` 表。与其把每个驱动的表结构复制到应用中，你可以用一个只包含该驱动宏的迁移来创建这些表：

```rust
// database/migrations/0001_01_01_000001_create_cache_table.rs
laravel::cache::tables!();
```

| 宏 | 创建 |
| --- | --- |
| `laravel::cache::tables!()` | [缓存存储](/rust/docs/cache#the-database-store)的 `cache` 和 `cache_locks` 表 |
| `laravel::feature::table!()` | [功能开关存储](/rust/docs/feature-flags#the-features-table)的 `features` 表 |
| `laravel::queue::tables!()` | [队列](/rust/docs/queues#the-jobs-table)的 `jobs`、`failed_jobs`、`job_batches` 和 `job_batch_jobs` 表 |
| `laravel::session::table!()` | [会话驱动](/rust/docs/session#the-database-session-table)的 `sessions` 表 |
| `laravel::workflow::tables!()` | [工作流存储](/rust/docs/workflows#the-workflow-tables)的五张 `workflow_*` 表 |

每个宏都会定义迁移的 `migrate` 函数，并在事务中运行它。如果你之后想改动这些表，例如重命名或添加列，请把宏替换成对应指南中展示的迁移并加以修改。已经运行过的迁移不会再次运行，所以对已存在的表做改动要写在新迁移里。

<a name="changing-a-migration-that-has-run"></a>
### 修改已运行的迁移

迁移只能向前：没有 `down` 函数，也没有回滚命令。在生产环境回滚表结构变更通常不安全，因为删除表或列有丢失线上数据的风险，所以在运行中的应用里修改或撤销先前的迁移，要通过编写一个新的向前迁移来完成（例如删除之前添加的列）：

```rust
// database/migrations/2026_11_02_090000_drop_posts_published_at.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .alter("posts", |table| {
            table.drop_column("published_at");
        })
        .await
}
```

Laravel 按文件名（不含 `.rs`）记录每个迁移。迁移一旦在共享或生产环境运行过，就永远不要修改或重命名它：修改过的迁移不会再次运行，而重命名的迁移会再运行一次。

> [!NOTE]
> 在应用尚未上线之前的本地开发阶段（或新的迁移尚未部署时），你可以直接修改该表已有的迁移，并运行 [`migrate:fresh`](#rebuilding-the-database) 从头重建本地数据库。

<a name="running-a-migration-without-a-transaction"></a>
### 以非事务方式运行迁移

有些语句无法在事务中执行，例如 PostgreSQL 上的 [`online`](/rust/docs/schema#changing-large-tables) 并发索引构建；而大规模数据回填往往需要分批提交，而不是一直持有一个长时间运行的事务。要退出自动事务，请改为接受 `&AnyConnection`，而不是 `&mut AnyTransaction<'_>`：

```rust
// database/migrations/2026_10_27_160000_index_posts_slug.rs
use laravel::db::AnyConnection;

pub async fn migrate(db: &AnyConnection) -> laravel::Result<()> {
    // 并发构建失败会留下一个无效索引，所以在重试之前先删除它。
    db.query("DROP INDEX CONCURRENTLY IF EXISTS posts_slug_index").statement().await?;

    db.schema()
        .alter("posts", |table| {
            table.index("slug").online();
        })
        .await?;

    Ok(())
}
```

每条语句都会立即提交，Laravel 会在 `migrate` 返回 `Ok(())` 后记录该迁移。如果非事务迁移在中途失败，已经执行的语句仍会生效，下一次 `migrate` 会从头执行该文件，因此这类迁移要写成幂等的（例如像上面那样使用 `IF EXISTS`）。

<a name="supporting-several-databases"></a>
### 支持多种数据库

大多数应用只面向一种数据库引擎，但扩展包附带的迁移往往需要在应用所使用的任意数据库上运行。表结构构建器会为你转换可移植的表结构定义，而原生 SQL 则按原样发送。当迁移需要特定引擎的 SQL 时，请根据 `tx.driver()` 分支：

```rust
// database/migrations/2026_10_28_090000_index_published_posts.rs
use laravel::db::{AnyTransaction, Driver};

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    // MySQL 和 MariaDB 没有部分索引，所以它们会为每一行建立索引……
    let sql = match tx.driver() {
        Driver::Postgres | Driver::Sqlite => {
            "CREATE INDEX posts_published_at_index ON posts (published_at) WHERE published_at IS NOT NULL"
        }
        Driver::MySql | Driver::MariaDb => {
            "CREATE INDEX posts_published_at_index ON posts (published_at)"
        }
    };

    tx.query(sql).statement().await?;

    Ok(())
}
```

<a name="running-migrations"></a>
## 运行迁移

要运行所有尚未运行的迁移，请使用 `migrate` 命令：

```shell
laravel migrate
```

`migrate` 会在第一次运行时创建 `migrations` 表，然后按名称顺序运行待执行的迁移。如果某个迁移失败，`migrate` 会停止，并连同导致错误的 SQL 一起打印数据库返回的错误。它之前的迁移保持已应用状态，因此修正失败的迁移后再次运行 `migrate` 即可执行剩下的部分。

<a name="creating-a-missing-database"></a>
### 创建缺失的数据库

在新机器上，你的配置可能指向一个尚不存在的数据库。在 PostgreSQL、MySQL 和 MariaDB 上，`migrate` 和 `migrate:fresh` 会询问是否自动创建它，或者传入 `--force` 在不询问的情况下创建。配置的数据库用户必须拥有创建数据库的权限。

当连接 URL 以 `?mode=rwc` 结尾时，SQLite 会自行创建数据库文件，如[数据库指南](/rust/docs/database#sqlite)所示。

<a name="checking-which-migrations-have-run"></a>
### 查看哪些迁移已经运行

`migrate:status` 会列出每个迁移以及它是否已经运行。每次你运行 `migrate`，它运行的那些迁移都会共享同一个批次号：

```text
Migration                                  Batch  Status
2026_09_01_120000_create_audits_table      1      ran, not registered
2026_10_20_090000_create_teams_table       1      ran
2026_10_21_110000_add_team_to_users               pending, out of order
2026_10_27_143000_create_posts_table       2      ran
2026_10_28_101500_create_comments_table           pending
```

`pending, out of order` 表示某个待执行的迁移，其时间戳早于已经运行的某个迁移（例如从其他分支合并过来的迁移）；`migrate` 仍然会执行它。`ran, not registered` 表示数据库中有记录、但应用中已不存在的迁移，通常是因为它的文件被重命名或删除了。

在你[压缩迁移](#squashing-migrations)之后，表结构转储中的迁移不再有对应的文件。`migrate:status` 会把它们从列表中略去，改为在列表下方用一行汇总，例如 `42 migrations are squashed into the schema dump.`

<a name="rebuilding-the-database"></a>
### 重建数据库

在本地开发中，你可能想从头重建数据库。`migrate:fresh` 命令会删除数据库中的每张表和每个视图，然后从头运行所有迁移：

```shell
laravel migrate:fresh
```

`migrate:fresh` 会删除数据库中的所有表，包括在 Laravel 迁移之外创建的表，因此不要对与其他应用共享的数据库运行它。在 PostgreSQL 上，它还会删除搜索路径上各 schema 中的函数、过程、自定义类型（包括枚举）、域和序列，但会保留已安装的扩展（例如 `citext`）及其对象。

如果要在重建后立即填充数据库，请传入 `--seed` 运行你的[默认填充器](/rust/docs/seeding)，或传入 `--seeder=posts` 运行指定的填充器：

```shell
laravel migrate:fresh --seed
```

<a name="choosing-a-connection"></a>
### 选择连接

迁移默认在默认连接上运行，除非你给 `migrate`、`migrate:fresh` 或 `migrate:status` 传入 `--database`。命令运行期间该连接也会成为默认连接，因此迁移中的原生 `db::query!` 调用也会自动指向它：

```shell
laravel migrate --database reporting
```

<a name="running-migrations-in-production"></a>
### 在生产环境运行迁移

由于迁移可能修改或删除生产数据，只要 `APP_ENV` 为 `production` 或未设置，`migrate` 和 `migrate:fresh` 都会要求确认。请传入 `--force` 在不询问的情况下运行，例如在部署脚本中（在服务器上请直接调用编译后的二进制文件，而不是 `laravel`）：

```shell
./app migrate --force
```

在多台服务器上部署时，请从单台服务器或单个部署步骤运行 `migrate`。由于 `migrate` 不会获取分布式锁，从多个实例并发运行可能导致两台服务器同时执行同一个迁移。

> [!NOTE]
> 在 [Laravel Cloud](https://laravel.com/cloud) 上部署时，部署命令在每次部署中只会自动运行一次，因此你无需自己协调。

<a name="registering-migrations"></a>
## 注册迁移

新应用会在 `src/app.rs` 中注册 `database/migrations` 目录，因此你在其中添加的每个迁移都会自动运行：

```rust
use laravel::Application;
use laravel::foundation::ApplicationBuilder;

pub fn configure() -> ApplicationBuilder {
    Application::configure()
        .with_migrations(laravel::db::migrations!("database/migrations"))
        // ...
}
```

`migrations!` 宏会在编译期读取该目录，并把其中的每个 `.rs` 文件直接嵌入。子目录不会被扫描，因此请把所有迁移文件直接放在 `database/migrations` 中。

<a name="rebuilding-after-adding-a-migration"></a>
### 添加迁移后重新构建

修改已有的迁移时 Cargo 会自动重新编译，但它无法自行发现新增或删除的文件。应用的 `build.rs` 会让 Cargo 监视迁移目录：

```rust
// build.rs
fn main() {
    println!("cargo::rerun-if-changed=database/migrations");
}
```

如果你把迁移移到其他目录，请同时更新 `src/app.rs` 和 `build.rs` 中的路径。

<a name="package-migrations"></a>
### 扩展包迁移

扩展包可以附带自己的迁移，并在[服务提供者](/rust/docs/packages#service-providers)的 `register` 方法中注册它们。Laravel 会按文件名顺序把扩展包的迁移与应用迁移一起运行：

```rust
use laravel::container::Registrar;

fn register(&self, app: &mut Registrar) {
    app.migrations().add(laravel::db::migrations!("database/migrations"));
}
```

该路径相对于扩展包的 `Cargo.toml`，并且扩展包需要一个监视 `database/migrations` 的 `build.rs`，详见[扩展包开发指南](/rust/docs/packages#migrations)。

<a name="squashing-migrations"></a>
## 压缩迁移

随着应用不断开发，你的迁移可能会越积越多。这可能导致 `database/migrations` 目录里有数百个迁移，而每个新数据库（包括测试数据库）都必须把它们全部跑一遍。如果需要，你可以把迁移「压缩」成单个 SQL 文件。要开始使用，请运行 `schema:dump` 命令：

```shell
laravel schema:dump

# 转储当前数据库表结构并清理所有已有的迁移……
laravel schema:dump --prune
```

运行该命令时，Laravel 会把表结构文件写入应用的 `database/schema` 目录，文件名取自数据库连接名，例如 `database/schema/postgres-schema.sql`。该文件包含数据库的表、索引和其他对象，随后是 `migrations` 表中记录的行。传入 `--path` 可以把文件写到其他位置；如果你只想要表结构而不需要 `migrations` 表中的行，请传入 `--without-migration-data`。

传入 `--prune` 会删除 `database/migrations` 中的 `.rs` 迁移文件，但不会触碰扩展包的迁移。

当你迁移一个还没有迁移记录的数据库时，Laravel 会先执行该连接的表结构文件中的 SQL 语句，然后运行自转储以来新增的其余迁移。`migrate:fresh` 在删除表之后也会做同样的事。你可以传入 `--schema-path` 加载其他文件，或传入 `--schema-only` 只加载表结构而不运行待执行的迁移：

```shell
laravel migrate:fresh --schema-path=database/schema/archive-schema.sql
```

新应用会连同迁移一起把 `database/schema` 嵌入编译后的二进制文件，这样仅运行二进制文件的服务器在压缩迁移后依然能构建新的数据库。这两个目录都会在 `src/app.rs` 中注册，并在 `build.rs` 中被监视：

```rust
// src/app.rs
pub fn configure() -> ApplicationBuilder {
    Application::configure()
        .with_migrations(laravel::db::migrations!("database/migrations"))
        .with_schema(laravel::db::schema!("database/schema"))
        // ...
}

// build.rs
fn main() {
    println!("cargo::rerun-if-changed=database/migrations");
    println!("cargo::rerun-if-changed=database/schema");
}
```

如果某个连接没有嵌入的表结构文件，Laravel 会改为从磁盘读取 `database/schema/<connection>-schema.sql`。

如果应用的测试使用的数据库连接与本地开发不同，请也为该连接转储一个表结构文件，好让测试能据此构建数据库：

```shell
laravel schema:dump
laravel schema:dump --database=testing --prune
```

你应该把表结构文件提交到版本控制，这样团队中的其他开发者就能快速创建应用的初始数据库结构。

> [!WARNING]
> 迁移压缩支持 PostgreSQL、MySQL、MariaDB 和 SQLite，并使用数据库的命令行客户端（`pg_dump` 和 `psql`、`mysqldump` 和 `mysql`，或 `sqlite3`）。请在所有需要转储或加载表结构的机器上安装该客户端，包括 CI 和生产服务器。内存中的 SQLite 测试数据库会直接加载表结构文件，无需该客户端。

<a name="testing"></a>
## 测试

要在每个测试前自动运行迁移，请在构建测试应用时调用 [`refresh_database`](/rust/docs/testing#refreshing-the-database)。Laravel 会缓存迁移后的表结构，并在迁移文件发生变化时重新运行迁移。如果你已经[压缩了迁移](#squashing-migrations)，Laravel 会先加载表结构文件，然后运行其后新增的迁移。
