# 数据库

- [简介](#introduction)
- [配置](#configuration)
    - [驱动](#drivers)
    - [SQLite](#sqlite)
    - [定义更多连接](#defining-more-connections)
    - [时间精度](#time-precision)
    - [驱动选项](#driver-options)
- [运行查询](#running-queries)
    - [运行 select 查询](#running-a-select-query)
    - [运行 insert、update 和 delete 语句](#running-insert-update-and-delete-statements)
    - [绑定值](#binding-values)
    - [把行映射到结构体](#mapping-rows-to-structs)
    - [返回插入的 ID](#returning-inserted-ids)
    - [JSON 列与你自己的类型](#json-columns-and-types-of-your-own)
    - [枚举、UUID 和 IP 地址](#enums-uuids-and-ip-addresses)
    - [日期、时间和小数](#dates-times-and-decimals)
    - [流式处理结果](#streaming-results)
    - [处理错误](#handling-errors)
- [事务](#transactions)
    - [处理死锁](#handling-deadlocks)
    - [提交之后的工作](#after-commit-work)
    - [自己管理事务](#managing-a-transaction-yourself)
    - [事务中的并发工作](#concurrent-work-in-a-transaction)
- [使用多个数据库](#using-more-than-one-database)
    - [在运行时打开数据库](#opening-databases-at-runtime)
- [读写连接](#read-and-write-connections)
    - [防止跨请求的过期读取](#preventing-stale-reads-across-requests)
- [记录查询日志](#logging-queries)
- [监听查询](#listening-for-queries)
- [直接使用 database/sql](#using-databasesql-directly)
- [测试](#testing)

<a name="introduction"></a>
## 简介

几乎所有现代 Web 应用都要与数据库交互。Laravel 基于 Go 的 `database/sql` 构建，对 PostgreSQL、MySQL、MariaDB 和 SQLite 提供一等支持，无论你是在编写原生 SQL、使用流畅的[查询构建器](/go/docs/queries)，还是使用[模型](/go/docs/models)。这三种方式都通过你传给它们的上下文找到数据库，并加入该上下文所在的事务。

应用的大部分查询都会经由模型和查询构建器。本指南会带你了解如何配置数据库连接、如何使用事务和只读副本，以及在某条查询用 SQL 本身表达最清楚时如何编写原生 SQL。要创建和修改数据表，请参阅[数据库迁移](/go/docs/migrations)。

<a name="configuration"></a>
## 配置

Laravel 从 `.env` 文件读取数据库设置。请在 `DATABASE_URL` 中设置数据库的连接字符串。新应用将它指向 PostgreSQL：

```ini
DATABASE_URL=postgres://postgres@127.0.0.1/laravel
```

Laravel 根据 URL 的协议选择驱动：`postgres://`、`mysql://`、`mariadb://` 或 `sqlite:`。虽然 MySQL 和 MariaDB 共用同一个驱动，但它们的 SQL 在某些地方有所不同，因此对于 MariaDB 服务器请使用 `mariadb://`，这样查询构建器生成的 SQL 才能被 MariaDB 接受。

<a name="drivers"></a>
### 驱动

每个数据库驱动都是独立的包，因此你的程序只会编译它用到的驱动。请在 `bootstrap/app.go` 中应用选项的 `Drivers` 字段里列出它们。新应用列出 PostgreSQL 驱动：

```go
// bootstrap/app.go
package bootstrap

import (
	laravel "go.laravel.com"
	"go.laravel.com/db"
	"go.laravel.com/db/postgres"
)

func Options() laravel.Options {
	return laravel.Options{
		// ...
		Drivers: []db.Driver{postgres.Driver},
	}
}
```

| 包 | 驱动 | 数据库 |
| --- | --- | --- |
| `db/postgres` | `postgres.Driver` | PostgreSQL |
| `db/mysql` | `mysql.Driver` | MySQL 和 MariaDB |
| `db/sqlite` | `sqlite.Driver` | SQLite |

如果 `DATABASE_URL` 使用的协议没有任何已列出的驱动支持，应用会在启动时停止，错误信息会指出需要添加哪个驱动。

<a name="sqlite"></a>
### SQLite

SQLite 把整个数据库保存在单个文件中，无需运行单独的服务器，因此非常适合本地开发和小型应用。它的驱动用 Go 编写，因此不需要 C 编译器。要用它代替 PostgreSQL，请在 `bootstrap/app.go` 中用 `sqlite.Driver` 替换 `postgres.Driver`，然后把 `DATABASE_URL` 指向该文件：

```ini
DATABASE_URL=sqlite:storage/database.sqlite
```

该路径相对于应用的[基础路径](/go/docs/configuration#the-base-path)，而像 `sqlite:///var/data/app.sqlite` 这样的 URL 包含绝对路径。只要目录已经存在，Laravel 会在首次使用时创建该文件，并开启外键约束，让 SQLite 像其他数据库一样强制执行它们。

<a name="defining-more-connections"></a>
### 定义更多连接

当应用要与多个数据库交互时，例如一个单独的报告数据库，请在选项的 [`configure` 函数](/go/docs/configuration#changing-laravels-configuration)中向 `cfg.Database.Connections` 添加命名连接，Laravel 会为你的应用及其测试运行该函数。从你选择的变量中读取每个连接的 URL：

```go
// bootstrap/app.go
package bootstrap

import "go.laravel.com/config"

func configure(cfg *config.Config, env *config.Env) {
	cfg.Database.Connections = map[string]config.Connection{
		"reporting": {
			URL:            env.String("REPORTING_DATABASE_URL", ""),
			MaxConnections: 20,
		},
	}
}
```

命名连接使用 `Options.Drivers` 中的驱动，因此请为每个 URL 的协议列出对应的驱动。如果某个连接的 URL 为空，例如该变量在你的机器上没有设置，那么该连接上的每个查询都会失败，并给出说明这一点的错误。

一旦应用定义了命名连接，`DB_CONNECTION` 就可以让其中某个连接代替 `DATABASE_URL` 成为默认数据库，例如在本地 SQLite 文件和 PostgreSQL 之间切换：

```ini
DB_CONNECTION=sqlite
```

默认情况下，每个连接维护一个最多 10 个打开连接的池。在高并发场景下，你可以用 `DB_MAX_CONNECTIONS` 提高默认连接的池大小，同时保证应用所有副本合计的连接总数低于数据库服务器的连接上限：

```ini
DB_MAX_CONNECTIONS=25
```

对于命名连接，请设置 `config.Connection` 的 `MaxConnections` 字段，就像上面的 `reporting` 那样。Laravel 在第一个查询时才惰性打开连接，因此无法访问的数据库不会阻止应用启动。

如果每个新建的池化连接都需要会话设置，例如 PostgreSQL 的 `search_path` 或 SQLite 的 `PRAGMA`，请把这些语句列在 `cfg.Database.Init` 或某个命名 `config.Connection` 的 `Init` 中：

```go
func configure(cfg *config.Config, env *config.Env) {
	cfg.Database.Init = []string{"set search_path to app, public"}
}
```

要在命名连接上运行查询，请参阅[使用多个数据库](#using-more-than-one-database)。

> [!NOTE]
> 测试会忽略 `DB_CONNECTION`，因为 [`RefreshDatabase`](#testing) 会依据 `DATABASE_URL` 为测试数据库命名。要在其他数据库上运行测试，请为该次运行设置 `DATABASE_URL`，例如 `DATABASE_URL=mysql://root@127.0.0.1/laravel go test ./...`。

<a name="time-precision"></a>
### 时间精度

默认情况下，每个数据库连接以微秒精度（6 位小数秒）存储时间，这与 PostgreSQL 和 MySQL 支持的最高精度一致。在查询写入 `time.Time` 之前，Laravel 会按连接的精度截断它，而不是让数据库进行四舍五入；[表结构构建器](/go/docs/schema#column-types)的时间列默认也使用相同的精度。这样，以 `date.Now(ctx)` 写入的行绝不会被向前舍入到未来，因此查询截至当前时间的记录时总能找到它。

要改为存储整秒，或 `0` 到 `6` 位之间的任意精度，请在 `.env` 文件中设置 `DB_TIME_PRECISION`：

```ini
DB_TIME_PRECISION=0
```

对于命名连接，请在 `configure` 函数中设置 `config.Connection` 的 `TimePrecision` 字段，取值从 `time.Microsecond` 到 `time.Second`：

```go
cfg.Database.Connections = map[string]config.Connection{
	"legacy": {
		URL:           env.String("LEGACY_DATABASE_URL", ""),
		TimePrecision: time.Second,
	},
}
```

在迁移中用 `.Precision(n)` 自定义列时，请至少给它连接的精度。精度低于其连接的列会导致数据库对传入的值进行四舍五入而不是截断，而精度更高的列收到的值仍然只会按连接的精度截断。

> [!NOTE]
> 如果你在已经运行过迁移的应用中修改 `DB_TIME_PRECISION`，请编写一个新的迁移，用 `.Precision(n).Change()` 更新现有的时间列。

<a name="driver-options"></a>
### 驱动选项

你的数据库主机可能要求 TLS，或者你可能希望连接超时比默认值更短。请把这类设置放进 URL 的查询字符串，并使用你的驱动所读取的参数名：

```ini
# PostgreSQL
DATABASE_URL=postgres://app:secret@db.internal/app?sslmode=require

# MySQL and MariaDB
DATABASE_URL=mysql://app:secret@db.internal/app?tls=true
```

PostgreSQL 接受与其 `psql` 工具相同的参数，例如 `sslmode` 和 `connect_timeout`。MySQL 和 MariaDB 接受 [Go MySQL 驱动的选项](https://github.com/go-sql-driver/mysql#parameters)，例如 `tls` 和 `timeout`。如果你的密码包含 `@`、`/` 或 `:` 等字符，请在 URL 中对其进行百分号编码，例如 `p@ss` 变成 `p%40ss`。

<a name="running-queries"></a>
## 运行查询

连接配置好后，你就可以用 `db.Select`、`db.SelectOne` 和 `db.Exec` 运行查询。像平常一样编写 SQL，并在需要放值的地方写 `?`。Laravel 会把每个值作为查询参数绑定，因此值永远无法注入 SQL。下面这个处理器根据 URL 中的 ID 查找用户，并在没有该用户时返回 `404` 响应：

```go
// handlers/users/users.go
package users

import (
	"go.laravel.com/db"
	"go.laravel.com/web"
)

func Show(r *web.Request) *web.Response {
	id, err := r.PathInt("user")
	if err != nil {
		return web.Fail(err)
	}

	type userSummary struct {
		ID   int64  `json:"id"`
		Name string `json:"name"`
	}
	user, err := db.SelectOne[userSummary](r, "select id, name from users where id = ?", id)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(user)
}
```

`?` 在所有数据库上都可用。在 PostgreSQL 上，Laravel 会在发送查询之前把占位符编号为 `$1`、`$2` 等，因此你在错误信息和日志中看到的就是这种形式。

第一个参数是一个携带应用的 `context.Context`，`db` 通过它找到你的数据库。在处理器中请传入请求，这样[请求结束时](/go/docs/context#when-a-request-ends)查询也会停止。处理器以下的代码改为接收 `context.Context`，并用它运行查询：

```go
// orders/orders.go
package orders

import (
	"context"

	"go.laravel.com/db"
)

func Ship(ctx context.Context, id int64) error {
	_, err := db.Exec(ctx, "update orders set status = 'shipped' where id = ?", id)

	return err
}
```

处理器调用 `orders.Ship(r, id)`。控制台命令、队列任务、监听器和测试也会收到携带应用的上下文，因此它们也可以调用 `orders.Ship`。当调用方位于[事务](#transactions)中时，该函数的查询会加入那个事务。

<a name="running-a-select-query"></a>
### 运行 select 查询

要读取行，请在方括号中给 `db.Select` 指定行类型，它会返回包含每一行的切片。`db.SelectOne` 只返回第一行。每一行按列名扫描到结构体中，详见[把行映射到结构体](#mapping-rows-to-structs)：

```go
// users/users.go
package users

import (
	"context"

	"go.laravel.com/db"

	"app/models"
)

func Verified(ctx context.Context) ([]models.User, error) {
	return db.Select[models.User](ctx, "select * from users where email_verified_at is not null")
}
```

当查询只选择一列时，例如每个用户的邮箱地址或一个计数，每一行会扫描成普通值：

```go
emails, err := db.Select[string](ctx, "select email from users where name like ?", "T%")

count, err := db.SelectOne[int64](ctx, "select count(*) from users")
```

当没有匹配的行时，`Select` 返回空切片，`SelectOne` 返回一个 `*db.NotFoundError`，它会以 `404` 响应，详见[处理错误](#handling-errors)。（当你需要扫描到已有的指针中时，例如在反射辅助函数里，可以使用 `db.SelectInto` 和 `db.SelectOneInto`，它们接收指针作为目标。）

在 MySQL 或 MariaDB 上调用返回多个结果集的存储过程时，例如先返回客户详情再返回其订单，请使用 `db.SelectSets`。它把每个结果集扫描到列表中相同位置的切片里：

```go
var users []models.User
var orders []models.Order

err := db.SelectSets(ctx, []any{&users, &orders}, "call customer_summary(?)", 42)
```

<a name="running-insert-update-and-delete-statements"></a>
### 运行 insert、update 和 delete 语句

使用 `Exec` 运行会修改行的语句。它返回一个 `sql.Result`，其 `RowsAffected` 方法返回语句修改的行数：

```go
_, err := db.Exec(ctx, "insert into users (name, email) values (?, ?)", "Taylor", "taylor@example.com")
if err != nil {
	return err
}

result, err := db.Exec(ctx, "update users set votes = 100 where name = ?", "Taylor")
if err != nil {
	return err
}

updated, err := result.RowsAffected()
```

不返回任何内容的语句，例如 `drop table`，也用 `Exec` 运行。要取回新行的 ID，请参阅[返回插入的 ID](#returning-inserted-ids)。

要运行以分号分隔的多条语句，而不预处理它们或绑定值，请使用 `db.Unprepared`：

```go
_, err := db.Unprepared(ctx, `
	create table audit_logs (id integer primary key, message text);
	create index audit_logs_message_index on audit_logs (message);
`)
```

> [!WARNING]
> 绝不要把用户输入插值到 `db.Unprepared` 中。它会直接发送 SQL，而不进行参数绑定。

<a name="binding-values"></a>
### 绑定值

每个 `?` 按你传入的顺序绑定一个值。值可以是字符串、数字、`bool`、`time.Time`、`[]byte`，或指向这些类型的指针，而 `nil` 指针会绑定 `NULL`：

```go
var nickname *string // nil，因此该列会变为 NULL

_, err := db.Exec(ctx, "update users set nickname = ? where id = ?", nickname, 42)
```

要与一个列表匹配，例如拥有任意几个角色之一的用户，请用 `db.In` 包装切片。它会为其中的每一项各绑定一个值，替代其 `?`：

```go
roles := []string{"admin", "editor"}

users, err := db.Select[models.User](ctx, "select * from users where role in (?)", db.In(roles))
```

空切片会返回错误而不运行查询，因为 `in ()` 不是合法的 SQL，因此当列表来自输入时，请先检查它是否为空。不经过 `db.In` 直接传入切片会作为单个值绑定，大多数驱动都会拒绝。

<a name="inserting-many-rows"></a>
#### 插入多行

要在一个语句中插入一个切片，例如你正在导入的用户列表，请在 `values` 之后用 `db.Rows` 传入它。`db.Rows` 会为每一项写出一行带括号的行，包含你按该顺序指定的列。每一项要么是一个结构体（其字段按[把行映射到结构体](#mapping-rows-to-structs)所述映射到列），要么是一个 `db.Values`：

```go
type NewUser struct {
	Name  string
	Email string
}

users := []NewUser{
	{Name: "Taylor", Email: "taylor@example.com"},
	{Name: "Jess", Email: "jess@example.com"},
}

result, err := db.Exec(ctx, "insert into users (name, email) values ?", db.Rows(users, "name", "email"))
```

请把 `db.Rows` 的 `?` 直接放在 `values` 之后，不要在它周围加括号。每一行的每一列都是一个参数，PostgreSQL 和 MySQL 允许一个查询中有 65,535 个参数，而 SQLite 允许 32,766 个。更大的切片请分块插入。

<a name="mapping-rows-to-structs"></a>
### 把行映射到结构体

大多数查询会把行读取到你自己的结构体中。Laravel 按字段名的 snake_case 形式把每个字段匹配到列，因此 `CreatedAt` 读取 `created_at`，`UserID` 读取 `user_id`。`db` 标签可以指定另一个列名，`db:"-"` 会跳过该字段。对于可能为 `NULL` 的列，请给它一个指针字段，该字段在 `NULL` 时为 `nil`：

```go
type Subscriber struct {
	ID          int64      `json:"id"`
	Email       string     `json:"email" db:"email_address"`
	Nickname    *string    `json:"nickname"`
	GitHubLogin string     `json:"github_login" db:"github_login"`
	ConfirmedAt *time.Time `json:"confirmed_at"`
	Unread      int        `json:"unread" db:"-"`
}

subscribers, err := db.Select[Subscriber](ctx, "select * from subscribers order by id")
```

要注意 Go 在单词内部大写的名称：除非标签指定 `github_login`，否则 `GitHubLogin` 会读取 `git_hub_login`。`db` 和 `json` 标签是彼此独立的，因此作为 JSON 返回的结构体需要同时提供两者。

映射会忽略多余的列。非指针字段中遇到 `NULL` 会返回错误。当[模型](/go/docs/models)或[查询构建器](/go/docs/queries)查询读取所有列时，没有对应列的字段也会报错，因此拼错的标签会以 `db: subscribers has no column git_hub_login for Subscriber.GitHubLogin` 失败。对于不是列的字段，请用 `db:"-"` 标记，就像示例中对 `Unread` 所做的那样。

当多张表共享列时，例如 `created_at` 和 `updated_at`，你可以把这些字段放进单独的结构体并嵌入它。嵌入结构体的字段会像外层结构体声明了它们一样映射到列：

```go
type Timestamps struct {
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type Post struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
	Timestamps
}
```

<a name="returning-inserted-ids"></a>
### 返回插入的 ID

插入之后，你经常需要新行的 ID，例如重定向到显示它的页面。查询构建器的 [`InsertGetID`](/go/docs/queries#inserts) 在所有数据库上都会返回它。在 PostgreSQL、SQLite 和 MariaDB 上的原生 SQL 中，请写出 `returning` 子句，并用 `SelectOne` 读取 ID：

```go
id, err := db.SelectOne[int64](ctx, "insert into users (name) values (?) returning id", "Taylor")
```

MySQL 不支持 `returning`。请用 `Exec` 运行插入，并用 `sql.Result` 的 `LastInsertId` 方法读取自增 ID，该方法在 MySQL、MariaDB 和 SQLite 上都可用：

```go
result, err := db.Exec(ctx, "insert into users (name) values (?)", "Taylor")
if err != nil {
	return err
}

id, err := result.LastInsertId()
```

要从 insert、update 或 delete 中取回整行，包括数据库填入的默认值和键，请使用查询构建器的 `InsertReturning`、`UpdateReturning` 或 `DeleteReturning` 方法（在 PostgreSQL、SQLite 上受支持，insert 和 delete 在 MariaDB 上也受支持）。

<a name="json-columns-and-types-of-your-own"></a>
### JSON 列与你自己的类型

有些数据有结构但没有自己的列，例如用户的通知偏好。请把它存储在 `json` 列中，并把它的字段声明为持有该 Go 类型的 `db.JSON`：

```go
import "go.laravel.com/db"

type Preferences struct {
	Theme         string `json:"theme"`
	Notifications bool   `json:"notifications"`
}

type User struct {
	ID          int64                 `json:"id"`
	Roles       db.JSON[[]string]     `json:"roles"`
	Preferences *db.JSON[Preferences] `json:"preferences"`
}
```

`db.JSON` 把它的值保存在字段 `V` 中，就像标准库的 `sql.Null` 那样。用 `db.NewJSON` 包装值，像绑定字符串或数字那样在查询中绑定它们，并在行扫描完成后读取 `V`：

```go
preferences := db.NewJSON(Preferences{Theme: "dark", Notifications: true})

_, err := db.Exec(ctx, "update users set preferences = ? where id = ?", preferences, 42)

user, err := db.SelectOne[User](ctx, "select id, roles, preferences from users where id = ?", 42)

theme := user.Preferences.V.Theme
```

可空列的字段请声明为指针，例如 `*db.JSON[Preferences]`，它在 `NULL` 时为 `nil`。当你把用户作为 JSON 返回时，`db.JSON` 字段会编码为它持有的值，例如 `"roles": ["admin", "billing"]`，而不是一个带 `V` 键的对象。要按文档内部的键进行筛选，例如所有主题为深色的用户，请查看查询构建器中关于 [JSON 列](/go/docs/queries#json-columns)的小节。

对于自定义转换，例如以 `#ff2d20` 这样的文本存储的品牌颜色，请给类型一个 `Value` 方法（返回要写入的内容）和一个 `Scan` 方法（把列读回来）。它们对应标准库的 `driver.Valuer` 和 `sql.Scanner` 接口：

```go
import (
	"database/sql/driver"
	"fmt"
)

type Color struct {
	R, G, B uint8
}

func (c Color) Value() (driver.Value, error) {
	return fmt.Sprintf("#%02x%02x%02x", c.R, c.G, c.B), nil
}

func (c *Color) Scan(src any) error {
	var text string
	switch src := src.(type) {
	case string:
		text = src
	case []byte:
		text = string(src)
	default:
		return fmt.Errorf("color: can't scan a %T", src)
	}

	_, err := fmt.Sscanf(text, "#%02x%02x%02x", &c.R, &c.G, &c.B)

	return err
}
```

`Scan` 同时接受字符串和字节，因为有些驱动把文本列返回为字符串，另一些则返回为字节。

<a name="enums-uuids-and-ip-addresses"></a>
### 枚举、UUID 和 IP 地址

要存储少数几个固定值之一，例如文章的发布状态，请声明一个字符串类型，并为每个值定义一个常量。字符串类型会按其持有的字符串绑定和扫描，因此它不需要自己的方法：

```go
type Status string

const (
	Draft     Status = "draft"
	Published Status = "published"
)

_, err := db.Exec(ctx, "update posts set status = ? where id = ?", Published, 42)
```

对于 UUID，请使用标准库的 `uuid.UUID`；对于 IP 地址，请使用 `netip.Addr`。Laravel 在每个数据库上都会把它们写成文本，例如 `203.0.113.7`，再把文本读回该类型。表结构构建器的 [`UUID` 和 `IPAddress` 列](/go/docs/schema#column-types)就用来保存这种文本：

```go
import (
	"context"
	"net/netip"
	"uuid"

	"go.laravel.com/db"
)

func RecordLogin(ctx context.Context, userID int64, ip netip.Addr) error {
	_, err := db.Exec(ctx,
		"insert into logins (id, user_id, ip_address) values (?, ?, ?)",
		uuid.NewV7(), userID, ip,
	)

	return err
}
```

你自己的任何类型，只要同时具有 `MarshalText` 和 `UnmarshalText` 方法，也会以文本形式读写，除非它是字符串、数字或 bool，或者它有 `Value` 和 `Scan` 方法。读取 `UnmarshalText` 拒绝的值会返回错误。可空列需要一个指针字段，例如 `*netip.Addr`。

<a name="dates-times-and-decimals"></a>
### 日期、时间和小数

把时刻（例如订单支付的时间）存储为 `time.Time`，把没有时间的日历日期（例如订单发货的日期）存储为 [`date.Date`](/go/docs/time#calendar-dates)。可空列需要一个指针字段，例如 `*time.Time`：

```go
import (
	"context"
	"time"

	"go.laravel.com/date"
	"go.laravel.com/db"
)

type Order struct {
	ID      int64      `json:"id"`
	ShipsOn date.Date  `json:"ships_on"`
	PaidAt  *time.Time `json:"paid_at"`
}

func MarkPaid(ctx context.Context, id int64) (Order, error) {
	_, err := db.Exec(ctx, "update orders set paid_at = ? where id = ?", date.Now(ctx), id)
	if err != nil {
		return Order{}, err
	}

	return db.SelectOne[Order](ctx, "select id, ships_on, paid_at from orders where id = ?", id)
}
```

| Go 类型 | 保存的内容 | PostgreSQL | MySQL | SQLite |
| --- | --- | --- | --- | --- |
| `date.Date` | 日历日期 | `date` | `DATE` | 文本 |
| `time.Time` | 时刻 | `timestamptz` 或 `timestamp` | `TIMESTAMP` 或 `DATETIME` | 文本 |

无论 `time.Time` 位于哪个时区，Laravel 都以 UTC 写入它，并以 UTC 读回时间，因此 `time.Time` 字段在每个数据库上都能读取表结构构建器的 `Timestamps()` 列，即使其中有些列没有时区信息。

对于价格或账户余额这类精确小数，请使用 `numeric.Decimal` 而不是 `float64`，因为浮点数会舍入：`0.1 + 0.2` 是 `0.30000000000000004`。例如，下面这个函数给订单总额加上运费：

```go
import (
	"context"

	"go.laravel.com/db"
	"go.laravel.com/numeric"
)

func AddShipping(ctx context.Context, id int64) error {
	total, err := db.SelectOne[numeric.Decimal](ctx, "select total from orders where id = ?", id)
	if err != nil {
		return err
	}

	total = total.Add(numeric.MustParse("4.99"))
	_, err = db.Exec(ctx, "update orders set total = ? where id = ?", total, id)

	return err
}
```

`Add`、`Sub` 和 `Mul` 是精确的，而 `Div` 和 `Round` 会按你指定的小数位进行远离零的四舍五入。比较小数时请使用 `Cmp` 或 `Equal` 而不是 `==`，因为 `==` 可能把 `1.5` 和 `1.50` 这样相等的金额报告为不同。可空列请使用 `*numeric.Decimal` 字段。`Decimal` 会编码为 JSON 字符串，例如 `"149.99"`，因此 JavaScript 客户端能保留每一位数字。

`Decimal` 对应 `decimal` 列，表结构构建器用 `table.Decimal` 创建它。请用 `numeric.Parse` 从文本解析小数，而不是从浮点数解析，这样才能保留每一位数字。由于 SQLite 没有精确的小数类型，并且会把 `decimal` 列的小数部分存为浮点数（约 15 位有效数字），在 SQLite 上请把更高精度的小数存储在文本列中。

<a name="streaming-results"></a>
### 流式处理结果

`Select` 会把所有匹配的行一次性加载到内存中，在处理大表（例如完整的订阅者列表）时可能耗尽内存。要逐行处理，请对 `db.Cursor` 使用 range 循环，它会在数据库发送每一行时将其扫描为你指定的类型：

```go
for subscriber, err := range db.Cursor[Subscriber](ctx, "select * from subscribers order by id") {
	if err != nil {
		return err
	}

	// 发送简报...
}
```

游标在循环结束前会一直占用连接池中的一个连接，因此请把缓慢的工作移出循环。要在遍历的同时更新行，请使用查询构建器的 [`LazyByID`](/go/docs/queries#chunking-and-streaming)，它一次读取一页行。

<a name="handling-errors"></a>
### 处理错误

失败的查询会返回 `*db.QueryError`，因此从处理器把它传给 `web.Fail` 会产生 `500` 响应并报告该错误。错误信息包含数据库错误和 SQL，但不包含绑定的值，因此密码和令牌不会出现在日志中。

有两类失败通常需要不同于 `500` 的响应：

- 当 `SelectOne` 找不到行时，它返回 `*db.NotFoundError`，该错误会以 `404` 响应，因此显示某条记录的处理器无需自己检查。要自行处理缺失的行，请检查 `db.IsNotFound(err)`，它同时匹配 `*db.NotFoundError` 和 `sql.ErrNoRows`。
- 当写入违反唯一索引时，例如用同一邮箱地址注册第二个账户，`db.IsUniqueViolation(err)` 会报告这种情况。

例如，下面这个处理器把一个邮箱地址订阅到简报。当该地址已经订阅时，它会向用户显示验证错误，而不是 `500`：

```go
// handlers/subscribers/subscribers.go
package subscribers

import (
	"go.laravel.com/db"
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"
)

type Subscribe struct {
	Email string `json:"email"`
}

func (f *Subscribe) Rules() validation.Rules {
	return validation.For(f, rule.Field(&f.Email, rule.Required, rule.Email))
}

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[Subscribe]()
	if err != nil {
		return web.Fail(err)
	}

	_, err = db.Exec(r, "insert into subscribers (email_address) values (?)", form.Email)
	if db.IsUniqueViolation(err) {
		return web.Invalid("email", "That email address is already subscribed.")
	}
	if err != nil {
		return web.Fail(err)
	}

	return web.Back().With("status", "You're subscribed!")
}
```

要在 PostgreSQL、MySQL、MariaDB 和 SQLite 之间归类其他常见的数据库错误，`db.FailureOf(err)` 会返回失败的类别：

| 失败 | 匹配的情况 |
| --- | --- |
| `db.UniqueViolation` | 唯一约束或主键约束冲突 |
| `db.ForeignKeyViolation` | 外键约束冲突 |
| `db.CheckViolation` | [检查约束](/go/docs/schema#check-constraints)冲突 |
| `db.Deadlock`、`db.LockTimeout` | 数据库取消的事务，或放弃等待锁的语句 |
| `db.ConnectionFailure`、`db.MissingDatabase` | 无法打开的连接，或不存在的数据库 |
| `db.LostConnection` | 连接断开、服务器重启，或故障转移后拒绝写入的新主库 |
| `db.InvalidValue` | 列类型无法容纳的值 |

<a name="transactions"></a>
## 事务

在两个账户之间转账时，两次更新必须一起成功或一起失败。使用 `db.Transaction` 在数据库事务中运行一个函数。函数返回 `nil` 时 Laravel 提交，返回错误或发生 panic 时回滚。函数会收到一个处于事务中的上下文，用它运行的每个查询都会加入该事务：

```go
// accounts/accounts.go
package accounts

import (
	"context"

	"go.laravel.com/db"
)

func Transfer(ctx context.Context, from, to, amount int64) error {
	return db.Transaction(ctx, func(ctx context.Context) error {
		_, err := db.Exec(ctx, "update accounts set balance = balance - ? where id = ?", amount, from)
		if err != nil {
			return err
		}

		_, err = db.Exec(ctx, "update accounts set balance = balance + ? where id = ?", amount, to)

		return err
	})
}
```

`Transaction` 会原样返回函数的错误，因此其中的 `*db.NotFoundError` 仍会以 `404` 响应，`errors.Is` 也仍能匹配你自己的错误。当事务需要产生一个值时，请使用 `db.TransactionValue`（或 `db.TransactionValueWithAttempts`），这样就不必在闭包外声明变量：

```go
order, err := db.TransactionValue(r, func(ctx context.Context) (models.Order, error) {
	return createOrder(ctx, form)
})
```

要在命名连接上运行事务，请把 [`db.Connection`](#using-more-than-one-database) 返回的上下文传给 `Transaction` 或 `TransactionValue`。

在函数内部，一切使用其上下文运行的东西都会加入事务：原生查询、[查询构建器](/go/docs/queries)、[模型](/go/docs/models)写入及其钩子、[模型工厂](/go/docs/factories)、[`Unique` 和 `Exists`](/go/docs/validation#database-records) 验证规则，以及你传入了该上下文的任何自己的函数。对[数据库缓存存储](/go/docs/cache#the-database-store)的写入也会加入其中，前提是缓存位于同一个数据库上。

用一个已经处于事务中的上下文调用 `db.Transaction` 会创建一个保存点。内层函数失败时，只有它的写入会回滚，外层事务继续进行。因此像 `accounts.Transfer` 这样的函数可以把自己的写入包装在 `db.Transaction` 中，而无论调用方是否在事务中，行为都相同。

有几种查询在事务中的行为有所不同：

- 你自己启动的 goroutine 如果在 `Transaction` 返回后查询，会以 `db.ErrTransactionEnded` 失败，因为事务已经结束。请在函数内部等待该工作完成，或给 goroutine 传入 `db.Outside(ctx)`。
- 要写入必须能在回滚后保留的内容，例如失败支付尝试的记录，请用 `db.Outside(ctx)` 运行它，该函数返回一个副本上下文，其查询在事务之外运行。在 SQLite 上（同一时间只允许一个事务写入），请在事务开始之前或结束之后进行这类写入，因为它们会等待事务的锁。
- [`db.Cursor`](#streaming-results) 循环内的查询会以 `db.ErrCursorOpen` 失败，因为游标占用了事务的连接。请先用 `Select` 读取这些行。
- MySQL 和 MariaDB 在运行修改表的语句（例如 `create table`）时会提交事务，因此请把表结构变更放在事务之外。

<a name="handling-deadlocks"></a>
### 处理死锁

在高并发下，两个事务可能互相死锁，数据库会取消其中一个。`TransactionWithAttempts` 会在发生死锁或锁等待超时时再次运行函数，直到达到你给定的总尝试次数：

```go
err := db.TransactionWithAttempts(ctx, 3, func(ctx context.Context) error {
	_, err := db.Exec(ctx, "update accounts set balance = balance + 1 where id = ?", 42)

	return err
})
```

其他错误，例如唯一约束冲突，不会重试。请把不能运行两次的副作用（例如发送邮件）移出函数，并改为用 [`AfterCommit`](#after-commit-work) 把它们保留到提交之后。

<a name="after-commit-work"></a>
### 提交之后的工作

有些工作只应在它所描述的数据提交之后发生，例如为订单发送收据邮件。`db.AfterCommit` 可以从事务内的任何位置注册这类工作，而无需传递事务。下面这个函数记录一笔订单，并在订单提交后发送收据：

```go
import (
	"context"

	"go.laravel.com/db"

	"app/store"
)

func PlaceOrder(ctx context.Context, email string, total int64) error {
	_, err := db.Exec(ctx, "insert into orders (email, total) values (?, ?)", email, total)
	if err != nil {
		return err
	}

	return db.AfterCommit(ctx, func(ctx context.Context) error {
		return store.SendReceipt(ctx, email, total)
	})
}

err := db.Transaction(ctx, func(ctx context.Context) error {
	return PlaceOrder(ctx, "taylor@example.com", 4999)
})
```

这里的 `app/store` 代表你自己的包。当没有活动事务时，函数会立即运行。如果事务回滚，Laravel 会丢弃它。在保存点内部，函数会等到最外层事务提交。

如果被保留的函数失败，数据已经提交，因此调用方没有可撤销的内容。`Transaction` 会[报告](/go/docs/errors#reporting-and-carrying-on)该错误为 `*db.AfterCommitError` 并返回 `nil`，失败函数之后被保留的函数不会运行。

被保留的函数存在于内存中，因此如果进程在它们运行之前停止，它们就会丢失。对于需要持久化的后续工作，请改为[分发队列任务](/go/docs/queues#jobs-and-database-transactions)。使用处于事务中的上下文分发的任务和[事件](/go/docs/events#database-transactions)会自动等待提交。

<a name="managing-a-transaction-yourself"></a>
### 自己管理事务

`db.Transaction` 会为你提交和回滚，对大多数代码来说这是正确的选择。当你需要自己决定何时提交或回滚时，请在 `db.From` 返回的 `*db.DB` 上调用 `Begin`，然后在 `Begin` 返回的事务上调用 `Commit` 或 `Rollback`。回滚一个已提交的事务不会做任何事，因此在 `Begin` 之后立即 defer `Rollback`，任何提前返回都会回滚事务：

```go
tx, err := db.From(ctx).Begin(ctx)
if err != nil {
	return err
}
defer tx.Rollback(ctx)

if _, err := tx.Exec(ctx, "insert into notes (body) values ('Keep this note')"); err != nil {
	return err
}

savepoint, err := tx.Begin(ctx)
if err != nil {
	return err
}

if _, err := savepoint.Exec(ctx, "insert into notes (body) values ('Discard this note')"); err != nil {
	return err
}
if err := savepoint.Rollback(ctx); err != nil {
	return err
}

return tx.Commit(ctx)
```

如示例所示，在事务上调用 `Begin` 会创建一个保存点。只有当你给查询构建器和模型传入 `tx.Context(ctx)` 时，它们才会加入该事务，该函数返回一个副本上下文，其查询在 `tx` 上运行。

<a name="concurrent-work-in-a-transaction"></a>
### 事务中的并发工作

有时事务内的工作会拆分成彼此不依赖的部分，例如在调用仓库服务的同时为订单中的每件商品预留库存。事务运行在一个连接上，而一个连接一次只运行一个查询，因此各部分的查询会轮流执行，而它们的其他工作则同时进行。嵌套的 `db.Transaction` 在结束前会一直占用该连接，因此另一部分的写入无法落入它的保存点。要在自己的 goroutine 中运行各部分，请给每个 goroutine 传入 `db.Concurrent(ctx)`，它会把其查询标记为需要等待其他工作的类型：

```go
// orders/orders.go
package orders

import (
	"context"
	"errors"
	"sync"

	"go.laravel.com/db"

	"app/inventory"
	"app/models"
)

func Reserve(ctx context.Context, items []models.OrderItem) error {
	return db.Transaction(ctx, func(ctx context.Context) error {
		var wg sync.WaitGroup
		errs := make([]error, len(items))
		for i, item := range items {
			wg.Go(func() {
				errs[i] = inventory.Reserve(db.Concurrent(ctx), item)
			})
		}
		wg.Wait()

		return errors.Join(errs...)
	})
}
```

这里的 `app/inventory` 代表你自己的包，其 `Reserve` 会运行自己的查询和嵌套事务。[`task`](/go/docs/tasks#tasks-in-a-transaction) 包的函数（例如 `task.Run`）会为你给每个函数一个 `db.Concurrent` 上下文。

在另一个 goroutine 的嵌套事务打开期间，没有 `db.Concurrent` 的 goroutine 会以 `db.ErrSavepointOpen` 失败。在嵌套的 `db.Transaction` 内部，请用内层函数收到的 `ctx` 运行查询，因为用外层函数的 `ctx` 运行查询会以同样的错误失败。

<a name="using-more-than-one-database"></a>
## 使用多个数据库

`db.Select`、`db.Exec` 以及其他函数在默认数据库上运行。要在[命名连接](#defining-more-connections)上运行查询，请把上下文和连接名称传给 `db.Connection`。它返回一个副本上下文，其查询在该连接上运行，因此原生 SQL、[查询构建器](/go/docs/queries)、[模型](/go/docs/models)和事务在你传入该上下文时都会在那里运行：

```go
func Totals(r *web.Request) *web.Response {
	type regionTotal struct {
		Region string `json:"region"`
		Total  int64  `json:"total"`
	}

	reporting := db.Connection(r, "reporting")

	totals, err := db.Select[regionTotal](
		reporting,
		"select region, sum(total) as total from sales group by region",
	)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(totals)
}
```

如果名称不在 `cfg.Database.Connections` 中，会 panic 并列出可用的名称，因为拼错的名称是代码中的错误，而不是请求中的错误。要在命名连接上运行[数据库迁移](/go/docs/migrations#choosing-a-connection)，请把它的名称传给 `migrate --database`。

由于 Laravel 不会在不同数据库引擎之间转换原生 SQL，在编写特定数据库的 SQL 时，你可以检查连接的 `Dialect`。例如，PostgreSQL 的 `like` 区分大小写，因此在那里搜索姓名要使用 `ilike`：

```go
query := "select * from users where name like ?"
if db.From(ctx).Dialect() == db.Postgres {
	query = "select * from users where name ilike ?"
}

users, err := db.Select[models.User](ctx, query, "tay%")
```

方言有 `db.Postgres`、`db.MySQL`、`db.MariaDB` 和 `db.SQLite`。

<a name="opening-databases-at-runtime"></a>
### 在运行时打开数据库

有些应用把每个客户放在自己的数据库中，并把每个客户的数据库 URL 存在表里而不是配置中。请用 `db.Open` 打开这样的数据库，它接收 URL 和供选择的驱动。`*db.DB` 的 `Context` 方法返回一个副本上下文，其查询在该数据库上运行：

```go
conn, err := db.Open(db.Config{URL: customer.DatabaseURL, MaxConnections: 5}, postgres.Driver)
if err != nil {
	return err
}

ctx = conn.Context(ctx)

unpaid, err := db.Table("invoices").WhereEq("paid", false).Count(ctx)
```

`*db.DB` 是一个连接池，`db.Open` 在第一个查询之前不会建立连接。请为每个客户的数据库只打开一次并复用，例如放在你的某个[服务](/go/docs/services)中用互斥锁保护的 map 里，因为为每个请求打开一个会使其连接一直保持打开。对于不再需要的 `*db.DB`，请调用 `Close` 关闭它的连接池。

<a name="read-and-write-connections"></a>
## 读写连接

随着流量增长，你可能希望把 `select` 语句发送到只读副本，把所有写入发送到主数据库。请在 `DB_READ_HOSTS` 中列出副本的主机：

```ini
DATABASE_URL=postgres://app:secret@primary.internal/app
DB_READ_HOSTS=replica-1.internal,replica-2.internal:5433
DB_STICKY=true
```

每个副本都使用 `DATABASE_URL` 的凭据、数据库和选项进行连接，只改变主机。没有端口的主机（例如 `replica-1.internal`）会使用 `DATABASE_URL` 的端口。Laravel 会为每个 select 随机选择一个副本。

有时某个副本需要自己的凭据，例如只读用户，或不同的数据库名。对于这样的副本，请列出它的完整 URL 而不是主机名，Laravel 会按原样使用该 URL。你可以在同一个列表中混用两种形式：

```ini
DATABASE_URL=postgres://app:secret@primary.internal/app
DB_READ_HOSTS=replica-1.internal,postgres://reader:secret@replica-2.internal/app
```

如果你的服务商给主库提供了自己的 URL，例如一个会故障转移到新主库的写入端点，请把它设置在 `DB_WRITE_URL` 中。这样写入和事务会使用 `DB_WRITE_URL`，而只写主机的副本仍从 `DATABASE_URL` 获取凭据、数据库和选项：

```ini
DATABASE_URL=postgres://app:secret@db.internal/app
DB_WRITE_URL=postgres://app:secret@writer.db.internal/app
DB_READ_HOSTS=reader-1.db.internal,reader-2.db.internal
```

一个连接上的所有 URL 必须使用同一个数据库驱动，因此你无法把 PostgreSQL 写入端与 MySQL 副本配对。对于命名连接，请改为设置其 `config.Connection` 的 `WriteURL`、`ReadHosts` 和 `Sticky` 字段。

事务之外的 select 会从副本读取，除非它用 `LockForUpdate` 或 `SharedLock` 锁定行。其他所有语句以及事务中的每个查询都使用主库：设置了 `DB_WRITE_URL` 时使用它，否则使用 `DATABASE_URL`。原生查询、查询构建器和模型都遵循这些规则。

副本可能短暂落后于主库。把 `DB_STICKY` 设置为 `true` 后，一旦某个请求、队列任务或控制台命令向某个连接写入，它之后在该连接上的读取都会使用主库，因此它总能读到自己写入的内容。要把单条查询强制发往主库，例如读取另一个请求刚刚写入的行的查询，请在 `db.Writer(r)` 上运行该查询：

```go
post, err := db.Table("posts").On(db.Writer(r)).Find[models.Post](r, id)
```

要在请求剩余的时间里把所有读取都发送到主库，请用请求调用 `db.ReadFromWriter`：

```go
db.ReadFromWriter(r)
```

<a name="preventing-stale-reads-across-requests"></a>
### 防止跨请求的过期读取

当有人编辑了一篇文章，浏览器随后再次加载它时，副本可能仍持有旧的标题。要给副本留出追赶的时间，请在 `bootstrap/app.go` 中把 `PreventStaleDatabaseReads` 追加到 `web` 中间件组：

```go
import (
	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/middleware"
)

Middleware: func(m *laravel.Middleware, cfg *config.Config) {
	m.Web.Append(middleware.PreventStaleDatabaseReads{})
},
```

在某个请求向默认数据库连接写入并结束后的两秒内，同一会话中之后的请求会从该连接的主库读取。其他连接上的读取以及其他会话的请求仍保持通常的路由。如果发起写入的那个请求中的读取也应该使用主库，请保持 `DB_STICKY=true`。

如果副本通常需要更长时间才能追赶，请用 `middleware.PreventStaleDatabaseReads{Window: 5 * time.Second}` 设置更长的窗口。该中间件必须在[会话启动](/go/docs/session#interacting-with-the-session)之后运行，并且要同时应用于写入的路由和读取的路由。

<a name="logging-queries"></a>
## 记录查询日志

要在开发时查看应用运行的每条查询，请把 `LOG_LEVEL` 设置为 `debug`：

```ini
LOG_LEVEL=debug
```

Laravel 随后会[记录](/go/docs/logging)每条查询的 SQL 及其耗时，但不包含绑定的值。由处理器运行的查询会带上请求的 ID，因此你可以找出某个请求执行过的每条查询：

```text
time=2026-11-10T14:03:27.512Z level=DEBUG msg=query sql="select * from users where id = $1" duration_ms=0.42 dialect=postgres request_id=6f1c0a9d2b3e4f5a8c7d9e0f1a2b3c4d
```

<a name="listening-for-queries"></a>
## 监听查询

要对应用运行的每条查询采取行动，例如报告慢查询，请在 `bootstrap/app.go` 中为选项设置一个 `QueryListener`：

```go
// bootstrap/app.go
package bootstrap

import (
	"context"
	"log/slog"
	"time"

	laravel "go.laravel.com"
	"go.laravel.com/db"
)

func Options() laravel.Options {
	return laravel.Options{
		// ...
		QueryListener: func(ctx context.Context, q db.ExecutedQuery) {
			if q.Duration > 500*time.Millisecond {
				slog.WarnContext(
					ctx,
					"slow query",
					"connection", q.Connection,
					"sql", q.SQL,
					"duration", q.Duration,
				)
			}
		},
	}
}
```

Laravel 会在所有连接上的每条成功查询之后调用该监听器，包括[事务](#transactions)的 begin、commit、rollback 和保存点。它接收运行该查询的上下文和一个 `db.ExecutedQuery`，其中暴露 `SQL`、`Duration`、`Dialect` 和 `Connection`（例如 `default` 或 `reporting`）。SQL 保留占位符但不包含绑定的值，因此密码和令牌不会出现在日志中。监听器在查询返回之前运行（对于返回行的查询，是在行关闭时），因此请让它保持快速。对于你自己用 `db.Open` 打开的连接，请设置其 `db.Config` 的 `Listener` 字段。

<a name="using-databasesql-directly"></a>
## 直接使用 database/sql

当你需要 Laravel 未封装的功能时，请使用 `database/sql` 自己的方法。`*db.DB` 具有 `ExecContext`、`QueryContext`、`QueryRowContext` 和 `PrepareContext`，因此你可以把它传给调用这些方法的库，例如 [sqlc](https://sqlc.dev) 生成的代码。`db.From` 返回上下文中的 `*db.DB`。在 `db.Transaction` 内部，该 `*db.DB` 就是事务，因此该库的查询会加入事务：

```go
// sqlc 根据你的 SQL 生成了 queries 包。
post, err := queries.New(db.From(r)).FindPost(r, id)
```

这些方法会按原样把 SQL 发送给驱动，因此查询使用驱动自己的占位符：PostgreSQL 上是 `$1`、`$2` 等，MySQL 和 SQLite 上是 `?`。缺失的行是 `sql.ErrNoRows` 而不是 `*db.NotFoundError`，因此请用 `errors.Is` 检查它，并在需要时返回 `web.Abort(http.StatusNotFound)`。

如果某个库需要一个 `*sql.DB`，`Pool` 方法会返回底层的那个。在该 `*sql.DB` 上的查询会跳过 Laravel 的查询监听器，并且永远不会加入事务，即使你在事务上调用 `Pool`。

<a name="testing"></a>
## 测试

涉及数据库的测试需要可查询的表，并且每次都要有干净的状态。新应用在 `tests/tests.go` 中传入 [`laraveltest.RefreshDatabase`](/go/docs/testing#refreshing-the-database)，因此每个测试都会在你的数据库旁边得到一个数据库，例如 `laravel_test_1`，由你的[数据库迁移](/go/docs/migrations)构建，并运行在一个测试结束时回滚的事务中。测试的请求以及你用 `client.Context()` 调用的代码都在该事务中运行。要全面了解测试中的数据库断言、数据填充和数据库刷新，请查看测试指南中关于[测试数据库](/go/docs/testing#testing-the-database)的小节。
