# 数据库：模型工厂

- [简介](#introduction)
- [定义工厂](#defining-factories)
    - [工厂的位置](#where-factories-live)
    - [工厂中的父模型](#parents-in-a-factory)
    - [工厂状态](#factory-states)
- [使用工厂创建模型](#creating-models-with-factories)
    - [在填充器中使用工厂](#using-factories-in-seeders)
    - [覆盖列](#overriding-columns)
    - [构建模型但不保存](#making-models-without-saving-them)
    - [序列](#sequences)
- [工厂关联](#factory-relationships)
    - [一对一与一对多](#has-one-and-has-many)
    - [从属关联](#belongs-to)
    - [多对多从属关联](#belongs-to-many)
    - [复用模型](#recycling-models)
- [创建后回调](#after-creating-callbacks)
- [插入多行](#inserting-many-rows)
- [假数据](#fake-data)
    - [唯一值](#unique-values)
    - [密码](#passwords)
    - [可重复的值](#repeatable-values)
- [使用工厂进行测试](#testing-with-factories)

<a name="introduction"></a>
## 简介

在测试应用或填充数据库时，你经常需要贴近真实的记录来开展工作，例如为授权测试准备一个用户和一篇文章，或者为本地演示准备五十个用户。在每个测试里逐一声明所有必需的列会带来大量样板代码，而且一旦新增一个必需列，这些测试就会全部失败。

模型工厂为每个模型的每一列提供合理的默认值，这样测试和填充器只需设置它们关心的列。在测试中，你通过测试客户端创建模型：

```go
user := client.Create(factories.User)
posts := client.CreateMany(3, factories.Post.For("user", user))
```

新应用会在 `database/factories/user.go` 中附带 `User` 模型的工厂：

```go
// database/factories/user.go
package factories

import (
	"go.laravel.com/factory"

	"app/models"
)

// User makes a verified user whose password is "password".
var User = factory.New(func(fake *factory.Faker) models.User {
	return models.User{
		Name:            fake.Name(),
		Email:           fake.Unique().Email(),
		EmailVerifiedAt: new(fake.Now()),
		Password:        fake.Password(),
	}
})

// Unverified makes the user's email address unverified.
func Unverified(_ *factory.Faker, user *models.User) {
	user.EmailVerifiedAt = nil
}
```

`factory.New` 接收工厂的定义，也就是一个函数：它接收用于生成[假数据](#fake-data)的 `*factory.Faker`，并返回带有默认值的模型。它返回 `*factory.Factory[models.User]`，你可以把它保存在包的变量中。`Unverified` 是一个可复用的[状态](#factory-states)，它只是一个普通函数，用于修改工厂构建出的模型。你不需要在任何地方注册工厂或状态。

工厂通过 [`model.Create`](/go/docs/models#creating-models) 插入模型，因此[钩子](/go/docs/models#hooks)、[事件](/go/docs/models#events)、时间戳和数据库默认值的行为与在处理器中一致。每次 `Create` 或 `CreateMany` 调用都在单个事务中执行，因此一个模型、它的父记录和子记录会一起提交或一起回滚。

<a name="defining-factories"></a>
## 定义工厂

<a name="where-factories-live"></a>
### 工厂的位置

把每个模型的工厂及其状态放在 `database/factories` 中，文件名与模型对应，例如 `database/factories/post.go`。该目录下的每个文件都属于 `factories` 包，因此测试和填充器只需导入一次 `app/database/factories`，就可以按名称引用每个工厂，例如 `factories.Post`。

定义要为数据库中每个没有默认值的列提供值。省略 ID 和时间戳，它们由数据库和 `model.Create` 填充；也省略你标记为 `db:",default"` 的列。当你为模型新增一个必需列时，也要把它加入模型的工厂，这样使用该工厂的测试才能继续通过。

<a name="parents-in-a-factory"></a>
### 工厂中的父模型

文章属于某个用户，因此文章的工厂需要为它创建的每篇文章准备一个用户。例如，下面是一个 `Post` 模型的工厂，该模型与[模型关联指南](/go/docs/model-relationships#belongs-to)中的类似，有一个 `UserID` 列、一个可为 NULL 的 `PublishedAt` 列，以及一个标记了 `model:"belongs_to"` 的 `User` 字段。在工厂末尾调用 `For("user", User)`，可以让每篇文章都有自己的用户：

```go
// database/factories/post.go
package factories

import (
	"go.laravel.com/factory"

	"app/models"
)

// Post makes a draft post, with a user of its own.
var Post = factory.New(func(fake *factory.Faker) models.Post {
	return models.Post{Title: fake.Sentence()}
}).For("user", User)
```

在工厂插入每篇文章之前，它会在同一个事务中用 `User` 工厂创建一个用户，设置文章的 `user_id`，并把该用户放入文章的 `User` 字段。只要调用方自己提供了用户，无论是通过后续的 [`For`](#belongs-to)、[`Has`](#has-one-and-has-many)，还是通过设置 `UserID` 的状态，Laravel 都会完全跳过 `User` 工厂。

[`morph_to`](/go/docs/model-relationships#polymorphic-relationships) 关联同样接受工厂，因此评论的工厂可以以 `For("commentable", Post)` 结尾，而调用 `For("commentable", video)` 的测试则会改为把评论挂到视频上。

<a name="factory-states"></a>
### 工厂状态

工厂状态让你可以为模型的默认值定义可复用的修改，例如已发布的文章或尚未验证邮箱地址的用户。每个状态都写成一个函数，它接收 faker 和指向模型的指针，并设置它要修改的列：

```go
// database/factories/post.go
func Published(fake *factory.Faker, post *models.Post) {
	post.PublishedAt = new(fake.Now().AddDate(0, 0, -1))
}

func Scheduled(fake *factory.Faker, post *models.Post) {
	post.PublishedAt = new(fake.Future(7 * 24 * time.Hour))
}
```

要应用状态，把它们传给工厂的 `State` 方法。状态在定义之后按传入顺序运行，因此当两个状态设置同一列时，后一个状态的值会获胜：

```go
post := client.Create(factories.Post.State(factories.Published))
```

如果某个状态需要调用方提供的值，例如文章的标题，请写一个接收该值并返回状态的函数：

```go
// database/factories/post.go
func Titled(title string) func(*factory.Faker, *models.Post) {
	return func(_ *factory.Faker, post *models.Post) {
		post.Title = title
	}
}
```

然后像使用其他状态一样，把返回的状态传给 `State`，例如 `factories.Post.State(factories.Titled("Hello"))`。

工厂的方法会返回一个新工厂，并保持你调用它们时所用的工厂不变。如果多个测试使用同一种变体，你可以调用一次 `State`，并把新工厂保存在变量中：

```go
// database/factories/post.go
var PublishedPost = Post.State(Published)
```

> [!NOTE]
> 设置时间的状态应当从 `fake.Now()`、`fake.Past` 或 `fake.Future` 读取时间，而不是从 `time.Now()` 读取。faker 以应用的时钟为基准计时，因此在[时间旅行](/go/docs/testing#time-travel)的测试中，`Published` 仍然会把文章的时间设在测试时间的前一天。

<a name="creating-models-with-factories"></a>
## 使用工厂创建模型

在测试中，使用测试客户端的 `Create` 和 `CreateMany` 方法创建模型。`Create` 插入单个模型，并返回数据库存储后的样子，包含 ID、时间戳和默认值。`CreateMany` 插入你要求的数量，并返回一个切片：

```go
user := client.Create(factories.User)

users := client.CreateMany(3, factories.User.State(factories.Unverified))
```

两个方法都通过客户端的数据库插入，因此在使用 [`laraveltest.RefreshDatabase`](/go/docs/testing#refreshing-the-database) 时，测试结束后这些行就会消失。两个方法在插入失败时也会让测试失败，因此你不需要检查错误。`CreateMany` 在一个事务中创建它的所有模型，因此当某次插入失败时，所有模型都不会保留。

<a name="using-factories-in-seeders"></a>
### 在填充器中使用工厂

[填充器](/go/docs/seeding)没有测试客户端，因此它调用工厂自身的 `Create`、`CreateMany` 和 `InsertMany` 方法，这些方法接收 `context.Context` 并返回错误。这些方法通过该上下文写入，因此这些行会加入填充器的事务。例如，下面的填充器创建十个用户，每个用户有三篇文章：

```go
// database/seeders/users.go
package seeders

import (
	"context"

	"app/database/factories"
)

func users(ctx context.Context) error {
	_, err := factories.User.Has("posts", 3, factories.Post).CreateMany(ctx, 10)

	return err
}
```

一次 `db:seed` 运行中的每个工厂共享该次运行的 faker，因此 faker 的[唯一值](#unique-values)不会在多个填充器之间重复，而且它只会计算一次[密码](#passwords)的哈希。

> [!NOTE]
> 工厂为它创建的每个模型分发[模型事件](/go/docs/models#events)，因此监听器可能会给每个填充出来的用户发送欢迎邮件。要在不触发事件的情况下填充，请用 `event.Muted(ctx)` 代替 `ctx`。

<a name="overriding-columns"></a>
### 覆盖列

要为某次调用设置特定的列，例如测试会在个人资料页面检查的用户姓名，请在工厂之后传入一个函数字面量。该函数在工厂的状态运行之后接收模型，编译器会检查每个字段的名称和类型：

```go
taylor := client.Create(factories.User, func(u *models.User) {
	u.Name = "Taylor"
	u.Email = "taylor@laravel.com"
})
```

你可以把覆盖与 [`Has`](#has-one-and-has-many) 结合使用，同时创建关联模型：

```go
user := client.Create(factories.User.Has("posts", 3, factories.Post), func(u *models.User) {
	u.Name = "Taylor"
})
```

传给 `CreateMany` 的覆盖会应用到它创建的每个模型。要让每个模型有不同的值，请改用[序列](#sequences)。

<a name="making-models-without-saving-them"></a>
### 构建模型但不保存

有些代码接收模型但从不读取数据库，例如[策略](/go/docs/authorization)或格式化用户姓名的函数。对于这类代码，`Make` 会使用定义和状态构建模型，但不插入它，因此它的 ID 为零：

```go
post := client.Make(factories.Post.State(factories.Published))
```

`Make` 不会创建父模型，因此除非你向 `For` 传入一个已经存在的用户，否则上面的文章没有用户。

<a name="sequences"></a>
### 序列

当某一列需要在每个创建的模型之间变化时，请使用 `Sequence`。该函数接收 faker、每个模型以及模型在调用中从零开始的索引。例如，下面的代码创建十个用户，并让每隔一个用户处于未验证状态：

```go
users := client.CreateMany(10, factories.User.Sequence(func(_ *factory.Faker, user *models.User, i int) {
	if i%2 == 1 {
		user.EmailVerifiedAt = nil
	}
}))
```

<a name="factory-relationships"></a>
## 工厂关联

大多数测试需要关联的行，例如带有几篇文章的用户，或带有标签的文章。工厂的关联方法会在创建模型的同时创建这些行。每个方法接收 snake case 形式的关联字段名，与 `model.Load` 一致，例如 `User` 对应 `"user"`，`Posts` 对应 `"posts"`。如果模型没有该名称的关联，或者关联类型不对，该方法会 panic，并在消息中指出如何修正，因此第一个使用该工厂的测试就能发现错误。

<a name="has-one-and-has-many"></a>
### 一对一与一对多

使用 `Has` 通过 `has_one` 或 `has_many` 关联为每个模型创建关联的子模型。向 `Has` 传入关联名、要创建的子模型数量以及它们的工厂：

```go
user := client.Create(factories.User.Has("posts", 3, factories.Post.State(factories.Published)))

fmt.Println(len(user.Posts)) // 3
```

Laravel 会把每个子模型的外键设置为新父模型的 ID，因此文章工厂自身的 `For("user", User)` 不会创建另一个用户。返回的模型持有工厂写入的关联，因此 `user.Posts` 中就是这三篇文章，每篇文章的 `User` 也就是新用户，无需额外查询。通过 `morph_one` 或 `morph_many` 关联创建的子模型还会填充它们的类型列和 `morph_to` 字段。你可以嵌套 `Has` 调用以构建多层树：

```go
users := client.CreateMany(5, factories.User.Has(
	"posts", 3, factories.Post.Has("comments", 2, factories.Comment),
))
```

这会在一个事务中创建 5 个用户、15 篇文章和 30 条评论。

由于 [`has_one`](/go/docs/model-relationships#has-one-and-has-many) 关联只持有一个模型，例如用户的 `Profile *Profile` 字段，请使用 `HasOne`：

```go
user := client.Create(factories.User.HasOne("profile", factories.Profile))
```

<a name="belongs-to"></a>
### 从属关联

使用 `For` 通过 `belongs_to` 关联为创建的模型提供父模型。`For` 既接受已存在的模型，也接受另一个工厂：

```go
user := client.Create(factories.User)

posts := client.CreateMany(3, factories.Post.For("user", user))

posts = client.CreateMany(3, factories.Post.For("user", factories.User.State(factories.Unverified)))
```

第一次调用把三篇文章都关联到 `user`。第二次调用为每篇文章创建一个未验证的用户。两次调用中，`Post` 工厂里的 `For("user", User)` 都不会运行，因为同一关联上后续的 `For` 会替换它。要给多个模型提供同一个新父模型，请先创建父模型并传入该模型，就像第一次调用那样。

`For` 也接受 [`morph_to`](/go/docs/model-relationships#polymorphic-relationships) 关联，可以传入模型，或传入实现了该关联接口的任意模型的工厂。`For` 会同时设置类型列和键：

```go
video := client.Create(factories.Video)

comments := client.CreateMany(3, factories.Comment.For("commentable", video))

comments = client.CreateMany(3, factories.Comment.For("commentable", factories.Post))
```

第一次调用把三条评论都放到 `video` 上，第二次调用则为每条评论创建一篇文章。当你传入 ID 为零的模型时，`For` 会 panic，因为尚不存在的模型不能作为父模型。请先创建该模型，或传入它的工厂。

<a name="belongs-to-many"></a>
### 多对多从属关联

通过 `belongs_to_many` 关联，`Has` 会创建新的关联模型，并用连接行链接每一个。要链接已经存在的模型，请把模型（或它们的键）传给 `Attach`：

```go
post := client.Create(factories.Post.Has("tags", 3, factories.Tag))

tags := client.CreateMany(3, factories.Tag)

posts := client.CreateMany(5, factories.Post.Attach("tags", tags[0], tags[1], tags[2]))
```

第二次调用把同样的三个标签链接到全部五篇文章，并且每个返回的文章都会持有它的标签。要设置连接表上的额外列，例如某个标签是否被固定在文章上，请使用 `HasWith`，它接收一个函数，按关联模型从零开始的索引返回每个连接行的值。在这个例子中，第一个标签被固定，第二个没有：

```go
post := client.Create(factories.Post.HasWith("tags", 2, factories.Tag, func(i int) db.Values {
	return db.Values{"pinned": i == 0}
}))
```

要在链接已存在标签的同时设置连接行列，请向 `AttachWith` 传入每个标签的键到其值的映射，与 [`model.AttachWith`](/go/docs/model-relationships#writing-join-row-columns) 的用法一致：

```go
posts := client.CreateMany(5, factories.Post.AttachWith("tags", map[int64]db.Values{
	tags[0].ID: {"pinned": true},
	tags[1].ID: {"pinned": false},
}))
```

`Has` 和 `Attach` 也适用于 [`morph_to_many` 和 `morphed_by_many`](/go/docs/model-relationships#many-to-many-polymorphic-relationships) 关联，并会在每个连接行上设置类型列。

<a name="recycling-models"></a>
### 复用模型

当一条评论同时属于一个用户和一篇文章，而这篇文章也属于一个用户时，用工厂创建评论通常会创建两个不同的用户。`Recycle` 会把已有的模型交给创建过程中的每个 `For`，包括父模型自己的工厂，只要该 `For` 原本会创建同类型的模型：

```go
user := client.Create(factories.User)

comments := client.CreateMany(3, factories.Comment.Recycle(user))
```

现在每条评论和每篇文章都属于 `user`。`Recycle` 也会作用到传给 `For` 的工厂，因此 `factories.Comment.For("commentable", factories.PublishedPost).Recycle(user)` 会为每条评论创建一篇由 `user` 发布的文章。你也可以向 `Recycle` 传入一个切片，例如 `users`，为每个父模型随机挑选其中一个模型。

<a name="after-creating-callbacks"></a>
## 创建后回调

当创建模型除了列和直接关联之外还需要额外工作时，请使用 `AfterCreating`，在创建事务内为每个创建的模型运行一个函数。例如，下面的 `Admin` 工厂会查找或创建一个共享的 `admin` 角色，并把它链接到它创建的每个用户：

```go
// database/factories/user.go
var Admin = User.AfterCreating(func(ctx context.Context, user *models.User) error {
	role, _, err := model.FirstOrCreate[models.Role](ctx, db.Values{"name": "admin"}, nil)
	if err != nil {
		return err
	}

	return model.Attach(ctx, user, "roles", role)
})
```

该函数收到的每个模型都已加载工厂通过 `Has` 写入的关联。请使用函数的 `ctx` 写入，这样这些工作会加入创建的事务。如果函数返回错误，整个创建过程会回滚，调用方会收到该错误。

<a name="inserting-many-rows"></a>
## 插入多行

当你需要填充数千行、又不需要以模型形式取回它们时，请调用 `InsertMany` 而不是 `CreateMany`。它通过批量多行插入写入行，并且只返回一个错误。例如，下面的[填充器](#using-factories-in-seeders)把一万条评论分摊到十个用户和五十篇文章上：

```go
func comments(ctx context.Context) error {
	users, err := factories.User.CreateMany(ctx, 10)
	if err != nil {
		return err
	}

	posts, err := factories.Post.Recycle(users).CreateMany(ctx, 50)
	if err != nil {
		return err
	}

	return factories.Comment.Recycle(users, posts).InsertMany(ctx, 10_000)
}
```

`InsertMany` 会设置时间戳，但会跳过钩子、事件和 `AfterCreating` 回调。由于它无法创建关联模型，请通过 `Recycle`、传给 `For` 的模型或设置外键的状态，为工厂提供已存在的父模型。否则，`InsertMany` 会在写入任何行之前返回错误。在测试中，`client.InsertMany` 以同样的方式写入行，并在出错时让测试失败。

<a name="fake-data"></a>
## 假数据

工厂定义、状态和序列都会接收 `*factory.Faker`，它在每次运行时生成贴近真实的随机值：

| 方法 | 返回值 |
| --- | --- |
| `Name()`, `FirstName()`, `LastName()`, `UserName()` | 人名，或人名的一部分 |
| `Email()` | 位于 `example.com`、`example.org` 或 `example.net` 的地址，这些地址无法接收邮件 |
| `Word()`, `Words(5)`, `Slug()`, `Sentence()`, `Paragraph()`, `Paragraphs(3)` | Lorem ipsum 文本，以及用连字符连接三个单词得到的 slug |
| `Number(1, 100)`, `Decimal(1, 999, 2)`, `Float(0, 5)` | 该范围内的一个 `int`、一个小数点后两位的 `numeric.Decimal`，或一个 `float64` |
| `Boolean(25)` | 有 25% 的概率为 `true` |
| `Pick("draft", "review", "live")` | 其中的一个值 |
| `Past(30 * 24 * time.Hour)`, `Future(7 * 24 * time.Hour)`, `Between(start, end)` | 应用时间之前或之后，或介于两个时间之间的 `time.Time` |
| `PastDate(30 * 24 * time.Hour)`, `FutureDate(365 * 24 * time.Hour)`, `DateBetween(start, end)` | 今天之前或之后，或介于两个日历日期之间的 `date.Date` |
| `Company()`, `StreetAddress()`, `City()`, `State()`, `PostalCode()`, `Country()`, `CountryCode()`, `PhoneNumber()` | 通讯录数据 |
| `URL()`, `IPv4()`, `IPv6()` | 保留给示例和文档使用的 Web 与网络地址 |
| `UUID()`, `ULID()`, `Alphanumeric(10)` | 标识符 |
| `Password()` | `"password"` 的哈希 |

<a name="unique-values"></a>
### 唯一值

对于带唯一索引的列，例如 `email`，请在方法之前调用 `Unique()`，这样 faker 不会两次给出相同的值：

```go
Email: fake.Unique().Email(),
```

当生成的值连续多次重复时，`Unique()` 会追加一个数字，例如 `ayla.hirthe.2@example.net`，因此它永远不会耗尽。`Unique().Number(..)` 和 `Unique().Alphanumeric(..)` 在不改变值的形态的情况下无法追加数字，因此当取值范围快要耗尽时它们会 panic。请注意，`Unique()` 只跟踪 faker 生成的值，不跟踪数据库表中已经存在的行。

<a name="passwords"></a>
### 密码

`Password()` 返回 `"password"` 的 bcrypt 哈希，因此测试可以用该密码以工厂创建的用户登录。faker 使用应用的[哈希器](/go/docs/hashing)计算一次密码哈希并复用它，因此创建 1,000 个测试用户只会计算一次哈希，而不是 1,000 次。

<a name="repeatable-values"></a>
### 可重复的值

当某个测试因为一个假值而失败时，你希望下次运行时仍然在这个值上失败。测试客户端会用测试名称作为 faker 的种子，因此同一个测试每次运行都会得到相同的假值。

如果你希望在测试之外获得相同的值，例如在构建演示数据库的填充器中，请通过 `factory.WithFaker` 为工厂提供一个带自定义 `Seed` 的 faker：

```go
ctx = factory.WithFaker(ctx, &factory.Faker{Hasher: hash.From(ctx), Seed: 42})
```

<a name="testing-with-factories"></a>
## 使用工厂进行测试

在测试中，使用工厂准备数据库、发送请求，并用 `AssertModelExists`、`AssertModelMissing` 以及其他[数据库断言](/go/docs/testing#database-assertions)验证结果：

```go
// tests/feature/posts_test.go
package feature_test

import (
	"fmt"
	"testing"

	"app/database/factories"
	"app/tests"
)

func TestUsersCanDeleteTheirPosts(t *testing.T) {
	client := tests.New(t)
	user := client.Create(factories.User)
	post := client.Create(factories.Post.For("user", user))

	client.ActingAs(&user).Delete(fmt.Sprintf("/posts/%d", post.ID)).AssertRedirect("/posts")

	client.AssertModelMissing(&post)
}
```

由于假值在每次测试之间都会变化，请针对测试中设置的值做断言，或者从工厂返回的模型中读取它们，例如 `user.Email`。
