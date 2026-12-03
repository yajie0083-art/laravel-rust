# 数据库：数据填充

- [简介](#introduction)
- [编写填充器](#writing-seeders)
    - [填充器的位置](#where-seeders-live)
    - [使用模型工厂](#using-model-factories)
    - [调用其他填充器](#calling-other-seeders)
    - [静默模型事件](#muting-model-events)
    - [可以重复运行的填充器](#seeders-you-can-run-again)
- [运行填充器](#running-seeders)
    - [在迁移后填充](#seeding-after-migrating)
    - [选择连接](#choosing-a-connection)
    - [强制在生产环境运行填充器](#forcing-seeders-to-run-in-production)
- [在测试中填充](#seeding-in-tests)

<a name="introduction"></a>
## 简介

Laravel 提供了用填充器向数据库写入测试数据的能力，让你在运行迁移后立刻拥有测试账户、示例记录和基础参考数据。

填充器是一个写入数据行的具名函数。新应用在 `database/seeders/seeders.go` 中列出它们的填充器，`db:seed` 会按顺序运行列表中的每个填充器。例如，这个填充器使用新应用自带的 `User` [工厂](/go/docs/factories)创建一个测试用户：

```go
// database/seeders/seeders.go
package seeders

import (
	"context"

	laravel "go.laravel.com"

	"app/database/factories"
	"app/models"
)

var All = []laravel.Seeder{
	{Name: "users", Run: users},
}

func users(ctx context.Context) error {
	_, err := factories.User.Create(ctx, func(user *models.User) {
		user.Name = "Test User"
		user.Email = "test@example.com"
	})

	return err
}
```

要用列表中的每个填充器填充数据库，请运行 `db:seed` 命令：

```shell
laravel db:seed
```

<a name="writing-seeders"></a>
## 编写填充器

填充器的 `Run` 函数接收一个上下文并返回一个错误。上下文携带填充运行的事务，因此你用该 `ctx` 写入的每一行都会随运行的其余部分一起提交或回滚。在填充器内部，你可以用[模型](/go/docs/models)、[查询构建器](/go/docs/queries)、原生 SQL 或[模型工厂](/go/docs/factories)写入数据行。填充器的 `Name` 是你传给 `db:seed` 以单独运行它的名称。例如，这个填充器创建应用的默认角色：

```go
// database/seeders/roles.go
package seeders

import (
	"context"

	"go.laravel.com/db"
)

func roles(ctx context.Context) error {
	_, err := db.Table("roles").InsertOrIgnore(ctx,
		db.Values{"name": "admin"},
		db.Values{"name": "editor"},
		db.Values{"name": "viewer"},
	)

	return err
}
```

由于 `InsertOrIgnore` 会跳过已存在的行（假设 `name` 上有唯一索引），再次运行这个填充器不会插入重复的角色。

填充器的 `ctx` 可以到达应用的其余部分，就像[控制台命令的上下文](/go/docs/console)一样，所以你可以在填充器中调用 `config.From(ctx)`、`storage.From(ctx)` 以及你的模型：

```go
disk := storage.From(ctx)
```

<a name="where-seeders-live"></a>
### 填充器的位置

新应用为每个填充器在 `database/seeders` 中提供独立的文件，并在 `database/seeders/seeders.go` 的 `All` 中列出它们。添加一个填充器需要两步：编写它的函数，然后把它加入 `All`。`db:seed` 按列表顺序运行填充器，所以请把某个填充器放在它所依赖的填充器之后：

```go
// database/seeders/seeders.go
var All = []laravel.Seeder{
	{Name: "users", Run: users},
	{Name: "roles", Run: roles},
	{Name: "posts", Run: posts},
}
```

新应用在 `bootstrap/app.go` 中把该列表传给 Laravel：

```go
// bootstrap/app.go
return laravel.Options{
	// ...
	Migrations: migrations.All,
	Seeders:    seeders.All,
}
```

已安装的[扩展包](/go/docs/packages#seeders)可能会添加自己的填充器，例如计费扩展包的套餐数据。`db:seed` 会先运行扩展包的填充器再运行你的，因此你的填充器可以使用它们的行。

<a name="using-model-factories"></a>
### 使用模型工厂

手写几十条记录的列很快会变得乏味。你可以在填充器内使用[模型工厂](/go/docs/factories#using-factories-in-seeders)生成逼真的测试数据。例如，这个填充器使用 `User` 工厂和一个类似工厂指南中的 `Post` 工厂，创建十个用户，每个用户有五篇已发布的文章：

```go
// database/seeders/posts.go
package seeders

import (
	"context"

	"app/database/factories"
)

func posts(ctx context.Context) error {
	published := factories.Post.State(factories.Published)

	_, err := factories.User.Has("posts", 5, published).CreateMany(ctx, 10)

	return err
}
```

当你要填充数千行、且不需要把它们作为模型取回时，请在工厂上调用 [`InsertMany`](/go/docs/factories#inserting-many-rows) 而不是 `CreateMany`，它会在每条语句中写入多行，而不是为每个模型执行一次插入。

<a name="calling-other-seeders"></a>
### 调用其他填充器

当一个填充器需要另一个填充器写入的行时，你可以先运行另一个填充器。用你的填充器收到的 `ctx` 和另一个填充器的名称调用 `laravel.CallSeeder`。另一个填充器写入的行会加入本次运行的事务。

每个填充器在每次 `db:seed` 运行中最多运行一次，即使 `All` 列出了它且其他填充器也调用了它。这意味着填充器可以安全地调用它所依赖的填充器，而不会产生重复记录。例如，`comments` 调用 `posts` 填充器，因此单独运行 `db:seed comments` 时仍然有文章可供评论。然后它使用一个类似[工厂指南中关于回收模型的小节](/go/docs/factories#recycling-models)里的 `Comment` 工厂，在现有用户和文章之间分配三百条评论：

```go
// database/seeders/comments.go
package seeders

import (
	"context"

	laravel "go.laravel.com"
	"go.laravel.com/model"

	"app/database/factories"
	"app/models"
)

func comments(ctx context.Context) error {
	if err := laravel.CallSeeder(ctx, "posts"); err != nil {
		return err
	}

	users, err := model.Query[models.User]().Get(ctx)
	if err != nil {
		return err
	}

	posts, err := model.Query[models.Post]().Get(ctx)
	if err != nil {
		return err
	}

	return factories.Comment.Recycle(users, posts).InsertMany(ctx, 300)
}
```

如果你需要一个可复用的辅助函数，能以不同参数多次运行，例如创建两个规模不同的团队，请编写一个接收 `ctx` 和这些值的普通函数，而不是填充器，并从你的填充器中调用它。它的写入同样会加入本次运行的事务。

<a name="muting-model-events"></a>
### 静默模型事件

填充开发数据时，你通常不希望模型事件触发欢迎邮件之类的副作用。在 `database/seeders/seeders.go` 中为填充器设置 `WithoutEvents: true` 可静默整个填充器的[模型事件](/go/docs/models#muting-events)，或者用 `event.Muted(ctx)` 包裹单个写入：

```go
// database/seeders/users.go
package seeders

import (
	"context"

	"go.laravel.com/event"

	"app/database/factories"
)

func users(ctx context.Context) error {
	_, err := factories.User.CreateMany(event.Muted(ctx), 50)

	return err
}
```

模型[钩子](/go/docs/models#hooks)仍会运行，因此在 `Creating` 钩子中设置的字段（例如 slug）仍会被设置。如果要同时静默填充器所调用的填充器的事件，请把 `event.Muted(ctx)` 传给 `laravel.CallSeeder`。

<a name="seeders-you-can-run-again"></a>
### 可以重复运行的填充器

把简介中的 `users` 填充器运行两次会因 `email` 列的唯一索引而失败，因为测试用户已经存在。在本地开发期间，`migrate:fresh --seed` 通过从空数据库开始来避免这个问题。对于你打算在生产环境中运行的填充器，例如添加默认角色的填充器，请使用 [`model.FirstOrCreate`](/go/docs/models#finding-or-creating-models)、`model.UpdateOrCreate`、`model.Upsert` 或 `InsertOrIgnore`（如上面的 `roles` 填充器）让它能安全地重复运行。

例如，这个版本的 `users` 填充器按电子邮件地址查找测试用户，只有没有匹配行时才用两组值创建用户：

```go
password, err := hash.Make(ctx, "password")
if err != nil {
	return err
}

_, _, err = model.FirstOrCreate[models.User](ctx,
	db.Values{"email": "test@example.com"},
	db.Values{"name": "Test User", "password": password},
)
```

应用在处理请求之前就需要的数据行应该放在[迁移](/go/docs/migrations)中，这样它们会在每个数据库上作为每次部署的一部分被写入一次。

<a name="running-seeders"></a>
## 运行填充器

运行 `db:seed` 可运行 `All` 中的每个填充器，或传入填充器的名称只运行该填充器：

```shell
laravel db:seed
laravel db:seed posts
```

`db:seed` 会在每个填充器完成时打印它以及耗时。一个[调用另一个填充器](#calling-other-seeders)的填充器会在它调用的填充器之后完成：

```text
◆ roles  2.1ms
◆ posts  118.0ms
◆ comments  41.6ms
◆ Database seeded.
```

Laravel 会把每次 `db:seed` 运行包裹在单个事务中，因此如果有任何填充器失败，Laravel 会回滚本次运行写入的所有内容。在 MySQL 和 MariaDB 上，改变表的语句（例如 `TRUNCATE` 或 `CREATE TABLE`）会提前提交事务，因此它们之前写入的行会被保留。

如果外键约束让你难以安排插入顺序，请把写入包裹在 [`schema.WithoutForeignKeyConstraints`](/go/docs/schema#turning-foreign-key-checks-off) 中。在 PostgreSQL 上，这只适用于用 `.Deferrable()` 创建的外键。

<a name="seeding-after-migrating"></a>
### 在迁移后填充

要用一条命令重建并填充你的开发数据库，请给 `migrate:fresh` 传入 `--seed`，或传入 `--seeder` 加填充器名称以只运行该填充器。`migrate` 命令接受相同的选项：

```shell
laravel migrate:fresh --seed
laravel migrate:fresh --seeder posts
```

<a name="choosing-a-connection"></a>
### 选择连接

填充器会写入默认数据库，除非你用 `--database` 指定另一个[连接](/go/docs/database#using-more-than-one-database)。命令运行期间，填充器的 `ctx` 携带该连接上的事务，因此你的模型和查询会写入该连接：

```shell
laravel db:seed --database reporting
```

<a name="forcing-seeders-to-run-in-production"></a>
### 强制在生产环境运行填充器

由于填充可能更改或替换数据，`db:seed` 在生产环境中会要求确认。传入 `--force` 可不经提示直接运行，例如在部署脚本中。在服务器上，请运行编译后的二进制文件而不是 `laravel`：

```shell
./app db:seed roles --force
```

<a name="seeding-in-tests"></a>
## 在测试中填充

要在测试套件中运行填充器（针对单个测试，或为每个测试数据库副本运行一次），请查看[测试指南中关于填充数据库的小节](/go/docs/testing#seeding-the-database)。
