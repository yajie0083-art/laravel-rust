# 数据库：迁移

- [简介](#introduction)
- [生成迁移](#generating-migrations)
- [迁移结构](#migration-structure)
    - [框架数据表](#framework-tables)
    - [修改已运行的迁移](#changing-a-migration-that-has-run)
    - [在不使用事务的情况下运行迁移](#running-a-migration-without-a-transaction)
    - [支持多个数据库](#supporting-several-databases)
- [运行迁移](#running-migrations)
    - [创建缺失的数据库](#creating-a-missing-database)
    - [查看哪些迁移已运行](#checking-which-migrations-have-run)
    - [重建数据库](#rebuilding-the-database)
    - [选择连接](#choosing-a-connection)
    - [在生产环境运行迁移](#running-migrations-in-production)
- [注册迁移](#registering-migrations)
    - [扩展包迁移](#package-migrations)
- [压缩迁移](#squashing-migrations)
- [测试](#testing)

<a name="introduction"></a>
## 简介

迁移就像数据库的版本控制。它们让团队用代码定义表结构并共享它。如果你曾经不得不告诉队友在拉取你的更改后往本地数据库添加一列，那你就遇到了迁移要解决的问题。

每个迁移都是 `database/migrations` 中的一个 Go 函数，它用[表结构构建器](/go/docs/schema)或 SQL 修改你的表结构。Laravel 在 `migrations` 表中记录它运行的每个迁移，因此 `migrate` 命令只运行数据库尚未见过的迁移。迁移会编译进应用的二进制文件，所以部署的服务器无需你的源文件就能运行它们。

<a name="generating-migrations"></a>
## 生成迁移

你可以使用 `make:migration` 命令生成迁移。它会在 `database/migrations` 中写入一个文件，文件名以当前 UTC 时间开头，因此你的迁移会按创建顺序运行：

```shell
laravel make:migration create_posts_table
```

该命令还会把新迁移添加到 `database/migrations/migrations.go` 的 `All` 列表中，应用正是通过它找到迁移。要了解更多关于该列表的信息，请查看[注册迁移](#registering-migrations)一节。

`make:migration` 使用迁移名称来猜测表名以及该迁移是否创建表。像 `create_posts_table` 或 `create_posts` 这样的名称会让迁移以一个带有 `id` 和时间戳的新 `posts` 表开始，而像 `add_slug_to_posts_table` 这样的名称会让迁移以一个针对 `posts` 的空 `schema.Alter` 开始，表名取自最后一个 `_to_`、`_from_` 或 `_in_` 之后的部分。

如果名称没有说明是哪张表，生成的迁移会以空内容开始。你也可以自己指定表名，用 `--create=posts` 表示新表，或者用 `--table=posts` 表示已有表：

```shell
laravel make:migration add_featured_flag --table=posts
```

<a name="migration-structure"></a>
## 迁移结构

每个迁移都是一个接收上下文并返回错误的函数，Laravel 会在每个数据库上调用它一次。`make:migration` 按迁移名称给函数命名，因此 `create_posts_table` 会变成 `createPostsTable`。例如，这个迁移用[表结构构建器](/go/docs/schema)创建一个 `posts` 表，它会为 PostgreSQL、MySQL、MariaDB 或 SQLite 写出正确的 SQL：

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
		table.Timestamp("published_at").Nullable()
		table.Timestamps()

		table.Index("user_id", "published_at")
	})
}
```

要查看可以添加到表的所有列类型、索引和约束，请查看[表结构构建器指南](/go/docs/schema)。迁移也可以像应用的其余部分一样查询数据库，使用 [`db.Exec`](/go/docs/database#running-queries)、[查询构建器](/go/docs/queries)或[模型](/go/docs/models)，例如为现有行填充新列。

Laravel 在单个事务中运行每个迁移及其在 `migrations` 表中的条目，该事务由迁移的 `ctx` 携带。你用 `ctx` 执行的每次表结构构建器调用、查询和模型写入都会加入该事务。在 PostgreSQL 和 SQLite 上，失败的迁移会干净地回滚，不留下部分表结构更改，因此你可以修复迁移并再次运行 `migrate`。

MySQL 和 MariaDB 在运行任何改变表的语句（例如 `CREATE TABLE`）时都会提交事务，因此在这些数据库上失败的迁移可能会留下之前已执行的语句。为了避免 MySQL 和 MariaDB 上只应用一半的迁移，请把每项表更改放在单独的迁移中。

<a name="framework-tables"></a>
### 框架数据表

Laravel 的一些数据库驱动把数据保存在你很少更改的表中，例如 `database` 缓存存储的 `cache` 表或 `database` 队列驱动的 `jobs` 表。你无需在应用中写出每个驱动的列，可以直接把驱动的迁移辅助函数作为 `Run` 传入 `database/migrations/migrations.go`：

```go
// database/migrations/migrations.go
package migrations

import (
	"go.laravel.com/cache"
	"go.laravel.com/db"
	"go.laravel.com/queue"
)

var All = []db.Migration{
	{Name: "0001_01_01_000001_create_cache_table", Run: cache.CreateTables},
	{Name: "0001_01_01_000002_create_jobs_table", Run: queue.CreateTables},
}
```

| 辅助函数 | 创建 |
| --- | --- |
| `cache.CreateTables` | [缓存存储](/go/docs/cache#the-database-store)的 `cache` 和 `cache_locks` 表 |
| `feature.CreateTable` | [功能开关存储](/go/docs/feature-flags#the-features-table)的 `features` 表 |
| `queue.CreateTables` | [队列](/go/docs/queues#the-jobs-table)的 `jobs`、`failed_jobs`、`job_batches` 和 `job_batch_jobs` 表 |
| `session.CreateTable` | [会话驱动](/go/docs/session#the-database-session-table)的 `sessions` 表 |
| `workflow.CreateTables` | [工作流存储](/go/docs/workflows#the-workflow-tables)的五个 `workflow_*` 表 |

如果你之后想自定义其中某个表，例如添加索引或列，请在其运行之后编写一个新的向前迁移。

<a name="changing-a-migration-that-has-run"></a>
### 修改已运行的迁移

迁移只向前运行：没有 `down` 函数，也没有回滚命令。在生产环境中回滚表结构更改通常不安全，因为删除表或列有丢失实时数据的风险。要更改或撤销较早迁移在运行中的应用中做过的事，请编写新的迁移，例如删除较早迁移添加的列：

```go
// database/migrations/2026_11_12_090000_drop_posts_published_at.go
func dropPostsPublishedAt(ctx context.Context) error {
	return schema.Alter(ctx, "posts", func(table *schema.Blueprint) {
		table.DropColumn("published_at")
	})
}
```

Laravel 通过迁移在 `All` 中条目的 `Name` 跟踪每个迁移，`make:migration` 会把该名称设为去掉 `.go` 的文件名。一旦迁移在共享或生产环境中运行过，就绝不要编辑或重命名它：编辑过的迁移不会再次运行，而重命名的迁移会第二次运行。

> [!NOTE]
> 在本地开发期间，在应用上线之前或新迁移部署之前，你可以直接编辑表的现有迁移，并运行 [`migrate:fresh`](#rebuilding-the-database) 从头重建本地数据库。

<a name="running-a-migration-without-a-transaction"></a>
### 在不使用事务的情况下运行迁移

有些语句无法在事务内运行，例如 PostgreSQL 上的 [`Online`](/go/docs/schema#changing-large-tables) 索引构建，而大规模回填通常需要分批提交，而不是保持一个长事务打开。要运行不带自动事务的迁移，请在 `All` 中它的条目上设置 `NoTransaction`：

```go
// database/migrations/migrations.go
var All = []db.Migration{
	// ...
	{Name: "2026_11_10_160000_index_posts_slug", Run: indexPostsSlug, NoTransaction: true},
}
```

迁移的 `ctx` 此时携带的是连接池而不是事务。例如，这个迁移在 PostgreSQL 上构建索引而不会阻塞对 `posts` 的写入：

```go
// database/migrations/2026_11_10_160000_index_posts_slug.go
func indexPostsSlug(ctx context.Context) error {
	// 并发构建失败会留下无效索引，因此在重试之前先删除它。
	if _, err := db.Exec(ctx, "drop index concurrently if exists posts_slug_index"); err != nil {
		return err
	}

	return schema.Alter(ctx, "posts", func(table *schema.Blueprint) {
		table.Index("slug").Online()
	})
}
```

每条语句会立即提交，Laravel 在函数返回 `nil` 后记录该迁移。如果无事务的迁移在中途失败，已经运行的语句会保持应用状态，下一次 `migrate` 会从头再次运行整个迁移。请把这些迁移写得可以安全地运行两次，例如使用上面的 `if exists`。

<a name="supporting-several-databases"></a>
### 支持多个数据库

虽然大多数应用只针对单个数据库，但[扩展包](#package-migrations)通常提供需要在应用所用任意数据库上运行的迁移。表结构构建器会为你转换可移植的表结构定义，但 Laravel 会按你写的方式原样发送传给 `db.Exec` 的 SQL。当迁移需要针对某个数据库的 SQL 时，请用 `db.From(ctx).Dialect()` 检查连接的方言：

```go
// database/migrations/2026_11_11_090000_index_published_posts.go
func indexPublishedPosts(ctx context.Context) error {
	var query string

	switch db.From(ctx).Dialect() {
	case db.Postgres, db.SQLite:
		query = "create index posts_published_at_index on posts (published_at) " +
			"where published_at is not null"
	case db.MySQL, db.MariaDB:
		// MySQL 和 MariaDB 没有部分索引，因此会为每一行建立索引。
		query = "create index posts_published_at_index on posts (published_at)"
	}

	_, err := db.Exec(ctx, query)

	return err
}
```

<a name="running-migrations"></a>
## 运行迁移

要运行所有尚未运行的迁移，请使用 `migrate` 命令：

```shell
laravel migrate
```

`migrate` 第一次会创建 `migrations` 表，然后按名称顺序运行待处理的迁移。如果某个迁移失败，`migrate` 会停止，并打印数据库的错误以及导致错误的 SQL。它之前的迁移会保持应用状态，因此修复失败的迁移后，再次运行 `migrate` 即可运行其余的迁移。

<a name="creating-a-missing-database"></a>
### 创建缺失的数据库

在新机器上，`DATABASE_URL` 可能指向一个尚不存在的数据库。在 PostgreSQL、MySQL 和 MariaDB 上，`migrate` 和 `migrate:fresh` 会提议创建它，你也可以传入 `--force` 不经询问直接创建。Laravel 使用 URL 中的凭据连接，因此该 URL 的用户必须拥有创建数据库的权限。

SQLite 会在应用第一次打开数据库文件时自行创建它，前提是该文件的目录存在，如[数据库指南](/go/docs/database#sqlite)所示。

<a name="checking-which-migrations-have-run"></a>
### 查看哪些迁移已运行

`migrate:status` 列出每个迁移以及它是否已运行。每次运行 `migrate` 时，它运行的迁移共享一个批次号：

```text
Migration                                Batch  Status
2026_09_01_120000_create_audits_table    1      ran, not registered
2026_10_20_090000_create_teams_table     1      ran
2026_10_21_110000_add_team_to_users             pending, out of order
2026_10_27_143000_create_posts_table     2      ran
2026_10_28_101500_create_comments_table         pending
```

`pending, out of order` 标记的是比某个已运行迁移更旧的待处理迁移，例如从其他分支合并来的迁移，`migrate` 仍会运行它。`ran, not registered` 标记的是数据库已运行但 `All` 不再列出的迁移，通常是因为你重命名或删除了它。

当 `database/migrations` 中有一个 `All` 未列出的迁移文件时，例如你手工添加的文件，`migrate:status` 会提醒你，因为在你把它加入 `All` 之前 `migrate` 不会运行它。

<a name="rebuilding-the-database"></a>
### 重建数据库

在本地开发期间，你可能想从头重建数据库。`migrate:fresh` 命令会删除数据库中的每个表和视图，然后从头运行所有迁移。在 PostgreSQL 上，它还会删除搜索路径中各 schema 里的函数、过程、自定义类型（包括枚举）、域和序列，同时保留已安装的扩展（例如 `citext`）及其对象：

```shell
laravel migrate:fresh
```

`migrate:fresh` 会删除数据库中的每个表，包括没有迁移创建的表，所以不要对它指向与其他应用共享的数据库运行。

要在重建后立即用数据行填充数据库，请传入 `--seed` 运行你的[填充器](/go/docs/seeding)，或传入 `--seeder=posts` 按名称运行一个填充器：

```shell
laravel migrate:fresh --seed
```

<a name="choosing-a-connection"></a>
### 选择连接

迁移在默认数据库（即 `DATABASE_URL` 指向的数据库）上运行，除非你向 `migrate`、`migrate:fresh` 或 `migrate:status` 传入 `--database` 并指定[另一个连接](/go/docs/database#using-more-than-one-database)的名称，例如报表数据库：

```shell
laravel migrate --database reporting
```

迁移的 `ctx` 携带该连接，因此迁移中的表结构构建器和 `db.Exec` 调用也会作用于它。每个连接维护自己的 `migrations` 表，因此每个数据库都会记录自己运行了哪些迁移。

<a name="running-migrations-in-production"></a>
### 在生产环境运行迁移

由于迁移可能更改或删除生产数据，只要 `APP_ENV` 为 `production` 或未设置，`migrate` 和 `migrate:fresh` 都会要求确认。传入 `--force` 可不经提示直接运行，例如在部署脚本中。没有 `--force` 时，没有终端可回答提示的部署脚本会失败而不是执行迁移。在服务器上，请直接运行编译后的二进制文件而不是 `laravel`：

```shell
./app migrate --force
```

当你部署到多台服务器时，请从单台服务器或单个部署步骤运行 `migrate`。如果两台服务器确实同时运行它，`migrate` 在运行期间会持有数据库锁，因此每个迁移仍然只运行一次。

> [!NOTE]
> 在 [Laravel Cloud](https://laravel.com/cloud) 上部署时，请把 `./app migrate --force` 放入你的部署命令中。无论你有多少实例，Cloud 每次部署都会运行它们一次，因此你无需自己协调。

<a name="registering-migrations"></a>
## 注册迁移

Go 无法在运行时发现目录中的函数，因此 `database/migrations/migrations.go` 在 `All` 中列出你的迁移，而 `make:migration` 会把每个新迁移添加到列表末尾：

```go
// database/migrations/migrations.go
package migrations

import "go.laravel.com/db"

// All 是应用的迁移，migrate 按名称顺序运行它们。
var All = []db.Migration{
	{Name: "2026_11_10_120000_create_posts_table", Run: createPostsTable},
	{Name: "2026_11_10_160000_index_posts_slug", Run: indexPostsSlug, NoTransaction: true},
}
```

新应用在 `bootstrap/app.go` 中把该列表传给 Laravel，因此 `All` 中的每个迁移都会自动运行：

```go
return laravel.Options{
	// ...
	Migrations: migrations.All,
}
```

`migrate` 按名称顺序运行迁移，与它们在 `All` 中的顺序无关，因此你从其他分支合并来的迁移可以放在列表中的任何位置。如果两个迁移名称相同，`migrate` 会拒绝运行。

<a name="package-migrations"></a>
### 扩展包迁移

扩展包可以提供自己的迁移，例如计费扩展包存储发票的表，并从它们的 [`Register` 方法](/go/docs/packages#the-register-method)添加：

```go
func (b *Billing) Register(app *laravel.Registrar) error {
	app.Migrations(migrations.All...)

	return nil
}
```

扩展包把自己的迁移放在自己的 `migrations` 包中，该包有一个像你的应用一样的 `All` 列表。要了解更多，请查看[扩展包开发指南中关于迁移的小节](/go/docs/packages#migrations)。

<a name="squashing-migrations"></a>
## 压缩迁移

随着你构建应用，`database/migrations` 目录可能积累数百个迁移，每个新数据库（包括你的测试数据库）都必须运行它们。如果你愿意，可以用 `schema:dump` 命令把迁移压缩为单个 SQL 文件：

```shell
laravel schema:dump

# 导出数据库表结构并删除它所包含的迁移……
laravel schema:dump --prune
```

运行此命令时，Laravel 会把数据库的表结构及其 `migrations` 表中的行写入 `database/schema/<connection>-schema.sql`。对于默认连接，该文件是 `database/schema/default-schema.sql`（当 `DB_CONNECTION` 选择了一个具名[连接](/go/docs/database#using-more-than-one-database)时则为 `<name>-schema.sql`）。传入 `--database` 可导出另一个连接，`--path` 可把文件写到别处，`--without-migration-data` 可省略 `migrations` 表的行。

传入 `--prune` 会删除 `database/migrations` 中的迁移文件（保留 `migrations.go` 和任何 `_test.go` 文件）并清空 `All`，以便扩展包继续编译。

当你在 `migrations` 表为空的数据库上运行 `migrate` 时，例如新数据库或执行 `migrate:fresh` 之后，Laravel 会先加载该连接的表结构文件，然后运行导出之后新增的任何迁移。`migrate:status` 会从表中省略已压缩的迁移，并用一行概括它们：

```text
Migration                              Batch  Status
2026_11_20_090000_add_avatar_to_users         pending

42 migrations are squashed into the schema dump.
```

新应用把 `database/schema` 嵌入到 `database/schema/schema.go` 中，并在 `bootstrap/app.go` 中传给 Laravel，这样只运行编译后二进制文件的服务器仍能从导出文件构建新数据库：

```go
return laravel.Options{
	// ...
	Migrations: migrations.All,
	Schema:     schema.Dumps,
}
```

导出表结构后要重新构建二进制文件，就像添加迁移后那样。如果某个连接没有嵌入的导出文件，Laravel 会改为从磁盘读取 `database/schema/<connection>-schema.sql`。你可以给 `migrate` 或 `migrate:fresh` 传入 `--schema-path` 加载特定文件，或传入 `--schema-only` 只加载表结构而不运行待处理的迁移。

你应该把表结构文件提交到版本控制，这样团队中的其他开发者可以快速创建应用的初始数据库结构。

你的测试也会加载默认连接的表结构文件。如果你的测试使用与本地开发不同的数据库驱动，例如在 PostgreSQL 上开发而测试使用 SQLite，请在 `bootstrap/app.go` 中定义一个专用[连接](/go/docs/database#defining-more-connections)，让它拥有自己的表结构文件：

```go
// bootstrap/app.go
func configure(cfg *config.Config, env *config.Env) {
	cfg.Database.Connections = map[string]config.Connection{
		"testing": {
			URL: env.String("TESTING_DATABASE_URL", "sqlite:database/testing.sqlite"),
		},
	}
}
```

在 [`.env.testing`](/go/docs/testing#configuring-your-tests) 中选择该连接：

```ini
DB_CONNECTION=testing
```

然后导出两个连接，以便 `laraveltest.RefreshDatabase` 把 `database/schema/testing-schema.sql` 加载到每个测试数据库：

```shell
laravel schema:dump
laravel migrate --database=testing
laravel schema:dump --database=testing --prune
```

> [!WARNING]
> 迁移压缩支持 PostgreSQL、MySQL、MariaDB 和 SQLite，并使用数据库的命令行客户端（`pg_dump` 和 `psql`、`mysqldump` 和 `mysql`，或 `sqlite3`）。请在任何导出或加载表结构的机器上安装该客户端，包括 CI 和生产服务器。内存中的 SQLite 测试数据库会直接加载表结构文件，无需该客户端。

<a name="testing"></a>
## 测试

要在测试之前运行迁移，请在构建测试客户端时传入 [`laraveltest.RefreshDatabase`](/go/docs/testing#refreshing-the-database)，新应用就是这样做的。Laravel 在两次运行之间保留已迁移的测试数据库，并在你的代码或表结构文件变化时从[表结构文件](#squashing-migrations)和每个迁移重建它，因此你不需要自己迁移测试数据库。
