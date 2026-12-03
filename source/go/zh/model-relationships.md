# 数据库：模型关联

- [简介](#introduction)
- [声明关联](#declaring-relationships)
    - [一对一与一对多](#has-one-and-has-many)
    - [从属](#belongs-to)
    - [多对多](#belongs-to-many)
    - [一对多中的单条](#has-one-of-many)
    - [远程一对一与远程一对多](#has-many-through)
    - [带过滤条件的关联](#filtered-relationships)
- [查询关联模型](#querying-related-models)
- [按关联模型筛选](#filtering-by-related-models)
    - [按关联模型的数量筛选](#filtering-by-the-number-of-related-models)
- [预加载](#eager-loading)
    - [嵌套预加载](#nested-eager-loading)
    - [约束预加载](#constraining-eager-loads)
    - [统计关联模型数量](#counting-related-models)
    - [求和、极值、平均值与存在性](#sums-extremes-averages-and-existence)
    - [加载到已有模型](#loading-into-models-you-already-have)
    - [读取已加载的关联](#reading-loaded-relationships)
- [创建和更新关联模型](#creating-related-models)
- [附加与同步连接行](#attaching-and-syncing-join-rows)
    - [写入连接行列](#writing-join-row-columns)
- [定义连接行模型](#defining-join-row-models)
    - [访问连接行属性](#accessing-join-row-attributes)
    - [直接查询连接行](#querying-join-rows-directly)
    - [按连接行列筛选和排序](#filtering-and-ordering-by-join-row-columns)
- [多态关联](#polymorphic-relationships)
    - [声明多态关联](#declaring-polymorphic-relationships)
    - [加载多态关联](#loading-polymorphic-relationships)
    - [按关联指向的模型筛选](#filtering-polymorphic-relationships)
    - [写入多态关联](#writing-polymorphic-relationships)
    - [多对多多态关联](#many-to-many-polymorphic-relationships)
- [序列化关联](#serializing-relationships)

<a name="introduction"></a>
## 简介

数据库表之间常常相互关联。例如，一篇博客文章从属于撰写它的用户，并且可能有很多条评论。关联让你在[模型](/go/docs/models)上一次性声明这些连接关系。之后就可以加载关联模型、按它们筛选并创建它们，而无需自己编写 join 查询。

关联是模型上的一个字段，带有 `model` 标签，标签指明关联的种类。例如，下面这个 `Post` 从属于一个用户，并拥有多条评论：

```go
// models/post.go
package models

import "time"

type Post struct {
	ID          int64      `json:"id"`
	UserID      int64      `json:"user_id"`
	Title       string     `json:"title"`
	Votes       int64      `json:"votes" db:",default"`
	PublishedAt *time.Time `json:"published_at"`
	CreatedAt   time.Time  `json:"created_at"`
	UpdatedAt   time.Time  `json:"updated_at"`

	User     *User     `json:"user,omitzero" model:"belongs_to"`
	Comments []Comment `json:"comments,omitzero" model:"has_many"`
}
```

```go
// models/comment.go
package models

type Comment struct {
	ID       int64  `json:"id"`
	PostID   int64  `json:"post_id"`
	UserID   int64  `json:"user_id"`
	Body     string `json:"body"`
	Approved bool   `json:"approved" db:",default"`

	User *User `json:"user,omitzero" model:"belongs_to"`
}
```

声明关联之后，你可以在查询模型时[预加载](#eager-loading)它。下面这个处理器加载一篇文章及其作者和评论，然后像读取文章自身字段那样读取作者和评论：

```go
package posts

import (
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func Show(r *web.Request) *web.Response {
	post, err := model.Query[models.Post]().
		With("user", "comments").
		FromRoute(r, "post")
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(map[string]any{
		"title":    post.Title,
		"author":   post.User.Name,
		"comments": len(post.Comments),
	})
}
```

读取关联字段从不会在背后执行查询。你要么预先用 `With` 加载需要的关联，要么用 `model.Related` 直接查询它们，而每个查询都接收一个类似 `r` 的上下文。因此你始终能看清代码在哪里与数据库交互，遍历文章集合时也不会悄悄为每篇文章执行一次查询。

<a name="declaring-relationships"></a>
## 声明关联

每种关联要么持有一个关联模型，要么持有多个。例如，一篇文章有一个作者，但有很多条评论，所以它的 `User` 字段是指针，而 `Comments` 字段是切片。要声明关联，就给字段打上关联种类的标签，并让字段使用下表列出的类型：

| 标签 | 字段类型 | 持有 |
| --- | --- | --- |
| `model:"has_one"` | `*Profile` | 外键指向本模型的那个模型 |
| `model:"has_many"` | `[]Comment` | 外键指向本模型的那些模型 |
| `model:"belongs_to"` | `*User` | 本模型的外键所指向的模型 |
| `model:"belongs_to_many"` | `[]Tag` | 通过连接表与本模型相连的那些模型 |
| `model:"has_one_through,through=car.owner"` | `*Owner` | 通过另一个关联到达的模型，例如某位技师的车的车主 |
| `model:"has_many_through,through=environments.deployments"` | `[]Deployment` | 通过另一个关联到达的那些模型，例如某个项目各环境的部署 |
| `model:"morph_to"` | `Commentable`，一个接口 | 本模型的类型列和键列所指向的模型，可能是若干类型之一 |
| `model:"morph_one,name=imageable"` | `*Image` | 类型列和键列指向本模型的那个模型 |
| `model:"morph_many,name=commentable"` | `[]Comment` | 类型列和键列指向本模型的那些模型 |
| `model:"morph_to_many,name=taggable"` | `[]Tag` | 通过多态连接表与本模型相连的那些模型 |
| `model:"morphed_by_many,name=taggable"` | `[]Post` | 通过多态连接表与本模型相连的某一类型的那些模型 |

`morph` 系列是[多态关联](#polymorphic-relationships)，指向不止一种模型，例如针对文章或视频的评论。

关联字段不是数据库列，所以查询会让该字段保持为空，直到你用[预加载](#eager-loading)请求该关联。关联的名称是字段名的 snake_case 形式，与列的命名方式相同，因此 `Comments` 是 `comments`，`BlogPosts` 是 `blog_posts`。你把这个名称传给 `With`、`Has` 以及本页的其他方法。如果把关联名称拼错，Laravel 会 panic，并列出模型确实拥有的关联：

```text
model: Post has no relationship "coments": its relationships are user, comments
```

关联遵循 Laravel 的键和表命名约定。如果你的列用了其他名称，可以在标签中关联种类之后用逗号给出，例如 `model:"belongs_to,foreign_key=author_id"`。

<a name="has-one-and-has-many"></a>
### 一对一与一对多

`has_many` 关联把一个模型与任意数量的关联行连接起来。例如，一个用户有很多篇文章，每篇文章的 `user_id` 列保存该用户的 ID。默认情况下，Laravel 期望关联表上的外键是本模型类型名的 snake_case 形式后接 `_id`，例如 `User` 对应 `user_id`，`BlogPost` 对应 `blog_post_id`。要让你应用中的 `User` 模型拥有它的文章，添加一个字段：

```go
// models/user.go
type User struct {
	ID    int64  `json:"id"`
	Name  string `json:"name"`
	Email string `json:"email"`
	// Other fields...

	Posts []Post `json:"posts,omitzero" model:"has_many"`
}
```

`has_one` 关联遵循同样的约定，适用于每个用户最多只有一条关联行的情况，例如带 `user_id` 列的 `Profile`。它的字段是指针，用户没有资料时为 nil：

```go
Profile *Profile `json:"profile,omitzero" model:"has_one"`
```

如果关联模型的列用了其他名称，或保存的不是本模型的 ID，就用 `foreign_key` 和 `local_key` 指定列。例如，下面这个关联持有 `author_email` 列与用户 `email` 匹配的文章：

```go
AuthoredPosts []Post `json:"authored_posts,omitzero" model:"has_many,foreign_key=author_email,local_key=email"`
```

<a name="belongs-to"></a>
### 从属

`belongs_to` 关联是 `has_one` 或 `has_many` 关联的另一侧。它读取本模型上保存关联模型 ID 的外键列。默认情况下，外键是关联名称后接 `_id`，所以 `User` 读取 `user_id`。如果该列可为空，例如文章的 `editor_id`，请把键字段设为指针。没有编辑的文章会加载一个 nil 的 `Editor`：

```go
// models/post.go
type Post struct {
	ID       int64  `json:"id"`
	UserID   int64  `json:"user_id"`
	EditorID *int64 `json:"editor_id"`

	User   *User `json:"user,omitzero" model:"belongs_to"`
	Editor *User `json:"editor,omitzero" model:"belongs_to"`
}
```

如果你的列不符合约定，就在标签中指定它们。`foreign_key` 是本模型的列，`owner_key` 是它所匹配的关联模型的列。例如，下面这个 `Author` 关联读取文章的 `author_email` 列，该列保存的是用户的 `email` 而不是其 ID：

```go
Author *User `json:"author,omitzero" model:"belongs_to,foreign_key=author_email,owner_key=email"`
```

<a name="belongs-to-many"></a>
### 多对多

有些关联是双向的。例如，一篇文章可以有很多标签，每个标签也可以出现在很多文章上。`belongs_to_many` 关联通过一张连接表把这样的两个模型连接起来，连接表的每一行保存一篇文章的键和一个标签的键。在两个模型上都声明该关联：

```go
// models/post.go
type Post struct {
	ID int64 `json:"id"`
	// ...

	Tags []Tag `json:"tags,omitzero" model:"belongs_to_many"`
}
```

```go
// models/tag.go
type Tag struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`

	Posts []Post `json:"posts,omitzero" model:"belongs_to_many"`
}
```

默认情况下，Laravel 期望连接表及其列使用这些名称：

| 选项 | 默认值 | 对 `Post` 和 `Tag` |
| --- | --- | --- |
| `table` | 两个模型的类型名转为 snake_case，按字母顺序排列，用 `_` 连接 | `post_tag` |
| `parent_column` | 本模型的类型名转为 snake_case，后接 `_id` | `post_id` |
| `related_column` | 关联模型的类型名转为 snake_case，后接 `_id` | `tag_id` |

在[数据库迁移](/go/docs/migrations)中创建连接表。为它的两个键列建立唯一索引，这样一篇文章不会重复获得同一个标签：

```go
// database/migrations/2026_11_10_130000_create_post_tag_table.go
package migrations

import (
	"context"

	"go.laravel.com/schema"
)

func createPostTagTable(ctx context.Context) error {
	return schema.Create(ctx, "post_tag", func(table *schema.Blueprint) {
		table.ForeignID("post_id").Constrained().CascadeOnDelete()
		table.ForeignID("tag_id").Constrained().CascadeOnDelete()

		table.Unique("post_id", "tag_id")
	})
}
```

如果连接表或其列用了其他名称，就在标签中传入选项。例如，下面这个关联从 `role_user` 表读取用户的角色，该表的用户列是 `member_id`：

```go
Roles []Role `json:"roles,omitzero" model:"belongs_to_many,table=role_user,parent_column=member_id,related_column=role_id"`
```

<a name="has-one-of-many"></a>
### 一对多中的单条

有时一个模型拥有很多关联模型，但你经常只需要其中一条。例如，一个用户可能下过很多订单，而他的账户页面只显示最新的一笔。在 `has_many` 字段旁边再声明一个带 `of_many` 选项的 `has_one` 字段：

```go
// models/user.go
type User struct {
	ID int64 `json:"id"`
	// ...

	Orders      []Order `json:"orders,omitzero" model:"has_many"`
	LatestOrder *Order  `json:"latest_order,omitzero" model:"has_one,of_many=latest"`
}
```

`LatestOrder` 持有 ID 最大的订单，而 `of_many=oldest` 会选择 ID 最小的订单。对于还没有下过订单的用户，该字段为 nil。

如果要按其他列来选取，例如按下单时间或订单金额，就把该列写在 `max:` 或 `min:` 之后。下面这两个关联分别选取最近下的订单和最贵的订单：

```go
LatestOrder  *Order `json:"latest_order,omitzero" model:"has_one,of_many=max:placed_at"`
LargestOrder *Order `json:"largest_order,omitzero" model:"has_one,of_many=max:price"`
```

如果两个订单的价格并列最高，Laravel 选取 ID 较大的那个订单，而 `min:` 选取 ID 较小的那个订单。某一列为 NULL 的订单永远不会被选中。`morph_one` 和 [`has_one_through`](#has-many-through) 关联同样接受 `of_many`。

带 `of_many` 的 `has_one` 关联与其他 `has_one` 关联一样，可以配合 `With`、`WithCount` 和 `WhereHas` 使用。条件只作用于关联所选取的那一笔订单。例如，下面这个查询查找的是「最新一笔订单仍为待处理」的用户，而不是「存在任意待处理订单」的用户：

```go
waiting, err := model.Query[models.User]().
	WhereHas("latest_order", func(q *model.Builder[models.Order]) *model.Builder[models.Order] {
		return q.WhereEq("status", "pending")
	}).
	With("latest_order").
	Get(r)
```

[约束预加载](#constraining-eager-loads)同样在 Laravel 选取订单之后才生效，因此 `WithQuery("latest_order", ...)` 只有在每个用户的最新订单满足这些条件时才加载它。如果你想在「满足条件的订单中」取最新的一笔，例如最近一笔已支付订单，就给关联指定一个[作用域](#filtered-relationships)。Laravel 会在选取订单之前应用该作用域。

<a name="has-many-through"></a>
### 远程一对一与远程一对多

远程关联通过一个中间模型访问较远的行。例如，一个项目可能有很多环境，每个环境又可能有很多部署。`deployments` 表没有任何列引用项目，但一个项目的部署就是它各个环境的部署。声明一个穿过项目环境的 `has_many_through` 关联：

```go
// models/project.go
type Project struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`

	Environments []Environment `json:"environments,omitzero" model:"has_many"`
	Deployments  []Deployment  `json:"deployments,omitzero" model:"has_many_through,through=environments.deployments"`
}
```

```go
// models/environment.go
type Environment struct {
	ID        int64  `json:"id"`
	ProjectID int64  `json:"project_id"`
	Name      string `json:"name"`

	Deployments []Deployment `json:"deployments,omitzero" model:"has_many"`
}
```

`through` 选项用点号连接两个关联名。第一个是本模型到中间模型的关联，第二个是中间模型到关联模型的关联。两者都可以是不带 `of_many` 的 `has_one`、`has_many`、`morph_one` 或 `morph_many` 关联。Laravel 从这两个关联中取得键和列，因此远程关联没有键或列的选项。

当关联行最多只有一条时，`has_one_through` 关联遵循同样的模式。例如，一位技师有一辆车，一辆车有一位车主，所以技师的 `CarOwner` 穿过技师的 `car` 关联：

```go
// models/mechanic.go
Car      *Car   `json:"car,omitzero" model:"has_one"`
CarOwner *Owner `json:"car_owner,omitzero" model:"has_one_through,through=car.owner"`
```

要穿过中间模型从多行中选出一行，例如某个项目在任意环境中的最新一次部署，请把 [`of_many`](#has-one-of-many) 放在远程关联本身，而不是放在中间模型的关联上：

```go
LatestDeployment *Deployment `json:"latest_deployment,omitzero" model:"has_one_through,through=environments.deployments,of_many=latest"`
```

你可以像使用 `has_many` 或 `has_one` 关联那样，把远程关联用于 `With`、`WithCount`、`Has`、`WhereHas` 和 `model.Related`。它的查询会 join 中间表，因此你也可以按该表的列筛选。例如，下面这个查询只读取项目的生产环境部署：

```go
deployments, err := model.Related[models.Deployment](&project, "deployments").
	WhereEq("environments.name", "production").
	Get(r)
```

远程关联是只读的，因为 Laravel 无法判断一次新的部署应该属于哪个环境。请改为通过环境创建部署，例如 `model.CreateRelated(r, &environment, "deployments", &deployment)`。如果你通过项目的 `deployments` 关联调用 `model.CreateRelated`，Laravel 会 panic，并提示你改用 `Environment` 的 `deployments` 关联。

<a name="filtered-relationships"></a>
### 带过滤条件的关联

有时你希望一个关联只持有部分关联行。例如，用户的个人主页可能只列出他发布的文章，而管理页面可能只需要用户管理的角色。在关联模型上写一个添加条件的方法，形态与[作用域](/go/docs/models#scopes)相同，然后在未过滤关联旁边的 `scope` 选项中写出方法名：

```go
// models/post.go
func (Post) Published(q *model.Builder[Post]) *model.Builder[Post] {
	return q.WhereNotNull("published_at")
}
```

```go
// models/user.go
type User struct {
	ID int64 `json:"id"`
	// ...

	Posts          []Post `json:"posts,omitzero" model:"has_many"`
	PublishedPosts []Post `json:"published_posts,omitzero" model:"has_many,scope=Published"`
}
```

`PublishedPosts` 与其他 `has_many` 关联用法相同，但只读取已发布的文章。`model.Related`、`With`、`WithCount`、`Has`、`WhereHas`、`DoesntHave` 以及[聚合](#sums-extremes-averages-and-existence)也是如此。例如，下面这个查询取出所有发布过文章的用户，以及这些已发布的文章：

```go
authors, err := model.Query[models.User]().Has("published_posts").With("published_posts").Get(r)
```

除 `morph_to` 之外，每种关联都接受 `scope`。如果标签指定的方法不存在，或者方法不接受并返回关联模型的构建器，Laravel 会在你第一次使用该关联时 panic，并指出它期望的方法名。

#### 筛选连接行列

`belongs_to_many` 的作用域还可以按连接表的列筛选。例如，下面这个作用域保留 `role_user` 行中 level 为 `admin` 的角色：

```go
// models/role.go
func (Role) Administered(q *model.Builder[Role]) *model.Builder[Role] {
	return q.WhereEq("role_user.level", "admin")
}
```

```go
// models/user.go
AdminRoles []Role `json:"admin_roles,omitzero" model:"belongs_to_many,table=role_user,scope=Administered"`
```

#### 通过过滤关联创建和更新

通过过滤关联执行写入时，不会设置其作用域检查的列，所以你需要自己设置这些列。例如，除非你设置文章的 `PublishedAt`，否则 `model.CreateRelated(r, &user, "published_posts", &post)` 创建的是草稿。同样，`model.Attach(r, &user, "admin_roles", role.ID)` 插入的连接行中 `level` 是列的默认值。要以管理员身份授予该角色，请用 [`model.AttachWith`](#writing-join-row-columns) 传入 level：

```go
err := model.AttachWith(r, &user, "admin_roles", map[int64]db.Values{
	role.ID: {"level": "admin"},
})
```

通过过滤的 `belongs_to_many` 关联[同步连接行](#attaching-and-syncing-join-rows)时，`model.Detach`、`Sync`、`Toggle` 和 `UpdateJoinRow` 只会改动作用域所保留的那些角色的连接行。因此下面这个调用会替换用户的管理员角色，而保留他的其他角色：

```go
_, err := model.Sync(r, &user, "admin_roles", form.RoleIDs)
```

因为每个角色对用户只有一行 `role_user`，把用户已经以另一个 level 持有的角色再次附加时，会因连接表的唯一索引而失败。要改为提升现有的成员关系，请通过未过滤的关联更新它的连接行：

```go
err := model.UpdateJoinRow(r, &user, "roles", role.ID, db.Values{"level": "admin"})
```

#### 将过滤条件与其他关联组合

作用域在你使用该关联的任何地方都生效，因此你可以把它与 [`of_many`](#has-one-of-many) 以及[远程关联](#has-many-through)组合：

```go
// Picks the latest published post...
LatestPublishedPost *Post `json:"latest_published_post,omitzero" model:"has_one,of_many=latest,scope=Published"`

// Reads only the comments on the user's published posts...
PublishedComments []Comment `json:"published_comments,omitzero" model:"has_many_through,through=published_posts.comments"`
```

一个通过过滤关联查找模型的[嵌套路由](/go/docs/models#nested-models)，例如 `model.Related[models.Post](&user, "published_posts").FromRoute(r, "post")`，同样只会找到作用域保留的那些行。

<a name="querying-related-models"></a>
## 查询关联模型

有时你需要某个模型的关联模型，并带上它们自己的查询条件。`model.Related` 会开始一个针对某个模型关联模型的查询。它的类型参数是关联模型，接收一个指向模型的指针和关联名称。例如，`model.Related[models.Post](user, "posts")` 返回一个[模型查询](/go/docs/models#retrieving-models)，该查询已经只保留该用户的文章，因此你可以对它使用所有查询子句和读取方法。下面这个处理器返回已登录用户的草稿，最新的在前：

```go
func Drafts(r *web.Request) *web.Response {
	user := r.User[models.User]()

	drafts, err := model.Related[models.Post](user, "posts").
		WhereNull("published_at").
		Latest("created_at").
		Get(r)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(drafts)
}
```

计数和删除关联行遵循同样的模式：

```go
count, err := model.Related[models.Post](user, "posts").Count(r)

deleted, err := model.Related[models.Post](user, "posts").WhereLt("votes", -10).Delete(r)
```

Laravel 用 `and` 把你的条件与「只保留该用户文章」的条件连接起来。用 `OrWhere` 添加的条件则会以 `or` 连接，从而也会匹配其他用户的文章。要用 `or` 组合条件，请把它们放进 `WhereGroup`。例如，下面这个查询读取该用户的热门文章和标题为 "Hello" 的文章，并且绝不会读取其他用户的文章：

```go
posts, err := model.Related[models.Post](user, "posts").
	WhereGroup(func(q *model.Builder[models.Post]) *model.Builder[models.Post] {
		return q.WhereGt("votes", 100).OrWhereEq("title", "Hello")
	}).
	Get(r)
```

`model.Related` 适用于除 `morph_to` 之外的每种关联。通过 `belongs_to_many` 关联时，查询会经由连接表读取关联模型。例如，下面这个查询按字母顺序读取一篇文章的标签：

```go
tags, err := model.Related[models.Tag](&post, "tags").OrderBy("name").Get(r)
```

<a name="filtering-by-related-models"></a>
## 按关联模型筛选

有时你只需要那些拥有关联模型的模型。例如，作者页面可能只列出写过文章的用户。把关联传给 `Has`。要查找没有写过文章的用户，请使用 `DoesntHave`：

```go
authors, err := model.Query[models.User]().Has("posts").Get(r)

lurkers, err := model.Query[models.User]().DoesntHave("posts").Get(r)
```

如果只想按单个条件保留关联模型匹配的模型，而不想编写回调，请使用 `WhereRelation` 或 `WhereRelationEq`。下面这些查询查找写过获票超过 10 的文章或写过已发布文章的用户：

```go
popular, err := model.Query[models.User]().
	WhereRelation("posts", "votes", ">", 10).
	Get(r)

publishers, err := model.Query[models.User]().
	WhereRelationEq("posts", "published", true).
	Get(r)
```

当筛选需要多个条件、一个作用域或一个 `morph_to` 关联时，请使用 `WhereHas`。它接收一个函数，函数收到关联模型的构建器，并向其查询添加条件：

```go
popular, err := model.Query[models.User]().
	WhereHas("posts", func(q *model.Builder[models.Post]) *model.Builder[models.Post] {
		return q.WhereGt("votes", 10).WhereNotNull("published_at")
	}).
	Get(r)
```

`WhereDoesntHave` 和 `WhereDoesntHaveRelation`（以及 `WhereDoesntHaveRelationEq`）是它们的反面。下表列出了按用户的文章筛选时，每个方法保留的内容：

| 方法 | 保留拥有以下情况的模型 |
| --- | --- |
| `Has("posts")` | 至少一篇文章 |
| `WhereRelation("posts", "votes", ">", 10)` | 至少一篇满足条件的文章 |
| `WhereHas("posts", query)` | 至少一篇被 `query` 匹配的文章 |
| `DoesntHave("posts")` | 没有任何文章 |
| `WhereDoesntHaveRelation("posts", "status", "=", "flagged")` | 没有任何匹配条件的文章，也包括没有文章的情况 |
| `WhereDoesntHave("posts", query)` | 没有任何被 `query` 匹配的文章，也包括没有文章的情况 |

带点号的名称会依次穿过每个关联。例如，`Has("posts.comments")` 保留拥有至少一条评论的文章的用户，而 `WhereRelationEq("posts.tags", "name", "go")` 保留拥有打了 `go` 标签的文章的用户。

每个方法都用 `and` 把它的条件与之前的条件连接。要改用 `or` 连接，请使用 `OrHas`、`OrDoesntHave`、`OrWhereRelation`、`OrWhereRelationEq`、`OrWhereDoesntHaveRelation`、`OrWhereDoesntHaveRelationEq`、`OrWhereHas` 或 `OrWhereDoesntHave`。例如，下面这个查询查找要么写过获票超过 10 的文章、要么拥有 `laravel.com` 邮箱地址的用户：

```go
users, err := model.Query[models.User]().
	WhereLike("email", "%@laravel.com", false).
	OrWhereRelation("posts", "votes", ">", 10).
	Get(r)
```

<a name="filtering-by-the-number-of-related-models"></a>
### 按关联模型的数量筛选

当只检查一个关联模型还不够时，例如排行榜只列出写过三篇及以上文章的用户，请把关联、运算符和数量传给 `HasCount`。Laravel 会把每个用户的文章数与该数量比较：

```go
prolific, err := model.Query[models.User]().HasCount("posts", ">=", 3).Get(r)
```

如果只想统计部分关联模型，请使用 `WhereHasCount`，它还接收一个向关联模型查询添加条件的函数。下面这个查询查找至少拥有三篇文章、且每篇的获票都超过 10 的用户：

```go
popular, err := model.Query[models.User]().
	WhereHasCount("posts", ">=", 3, func(q *model.Builder[models.Post]) *model.Builder[models.Post] {
		return q.WhereGt("votes", 10)
	}).
	Get(r)
```

传给 `WhereHas` 的函数也可以进行计数。例如，下面这个查询查找有一篇文章至少有五条评论的用户：

```go
discussed, err := model.Query[models.User]().
	WhereHas("posts", func(q *model.Builder[models.Post]) *model.Builder[models.Post] {
		return q.HasCount("comments", ">=", 5)
	}).
	Get(r)
```

运算符可以是 `=`、`<>`、`<`、`<=`、`>` 或 `>=`。如果零也满足比较条件，例如 `HasCount("posts", "<", 3)`，查询也会保留完全没有文章的用户。

排行榜还会把最多产的作者排在前面。`OrderByCountDesc` 按每个模型拥有的关联模型数量排序，`OrderByCount` 则按从少到多排序。没有文章的用户计为零。下面这个查询取出文章最多的十位用户，并把数量相同的用户按姓名排序：

```go
busiest, err := model.Query[models.User]().
	OrderByCountDesc("posts").
	OrderBy("name").
	Limit(10).
	Get(r)
```

[过滤关联](#filtered-relationships)只统计其作用域保留的行，因此 `OrderByCountDesc("published_posts")` 会按用户已发布的文章数排名。

<a name="eager-loading"></a>
## 预加载

假设一个页面列出 25 篇文章及每篇的作者姓名。如果你在循环中查找每篇文章的作者，就会执行 26 个查询：一个用于文章，另一个用于每个作者。预加载只需要两个查询。把关联名称传给 `With`，Laravel 就会把该关联加载到查询返回的每个模型中：

```go
posts, err := model.Query[models.Post]().With("user").Latest("created_at").Get(r)
if err != nil {
	return web.Fail(err)
}

for _, post := range posts {
	fmt.Println(post.Title, "by", post.User.Name)
}
```

文章查询先执行。然后再执行一个查询，加载所有这些文章的作者，Laravel 把每个作者放进对应文章的 `User` 字段。要加载多个关联，就逐一命名，例如 `With("user", "comments")`。无论有多少篇文章，每个关联只执行一个查询。

`With` 适用于所有读取模型的方法，包括 `Get`、`First`、`Find`、`Sole`、`ChunkByID`、`LazyByID` 以及[分页器](/go/docs/pagination)。

<a name="nested-eager-loading"></a>
### 嵌套预加载

有时你还需要关联模型的关联，例如一篇文章下每条评论的作者。要加载它们，请用点号连接关联名称。下面这个查询加载每篇文章的作者、每篇文章的评论，以及每条评论的作者：

```go
posts, err := model.Query[models.Post]().With("user", "comments.user").Get(r)
```

每个层级执行一个查询，所以这个例子一共执行四个查询：文章、文章的作者、文章的评论以及评论的作者。

<a name="constraining-eager-loads"></a>
### 约束预加载

有时你并不需要每一个关联模型。例如，作者列表可能只显示每位作者最近发布的三篇文章。要筛选、排序或限制预加载取回的关联模型，请使用 `WithQuery`。它接收关联名称和一个函数，函数收到关联模型的构建器，并向加载这些模型的查询添加条件：

```go
users, err := model.Query[models.User]().
	WithQuery("posts", func(q *model.Builder[models.Post]) *model.Builder[models.Post] {
		return q.WhereNotNull("published_at").Latest("published_at").Limit(3)
	}).
	Get(r)
```

`Limit` 或 `Offset` 作用于每位用户的文章，而不是所有文章的整体，因此每位用户都能得到属于自己的最多三篇文章。当你限制加载数量时，也要给它一个排序，这样你才能决定每位用户得到哪些文章。

函数中的构建器本身就是一个模型查询，因此你可以对它调用 `With` 来加载关联模型的关联。例如，下面这个查询加载每位用户最近发布的三篇文章，以及这些文章下仅有的已批准评论：

```go
users, err := model.Query[models.User]().
	WithQuery("posts", func(q *model.Builder[models.Post]) *model.Builder[models.Post] {
		return q.
			WhereNotNull("published_at").
			Latest("published_at").
			Limit(3).
			WithQuery("comments", func(q *model.Builder[models.Comment]) *model.Builder[models.Comment] {
				return q.WhereEq("approved", true)
			})
	}).
	Get(r)
```

如果你把带点号的名称传给 `WithQuery`，条件只作用于最后一个关联，而它之前的关联会被完整加载。例如，`WithQuery("posts.comments", ...)` 会加载每位用户的全部文章，但只加载匹配这些条件的评论。

<a name="counting-related-models"></a>
### 统计关联模型数量

有时你需要知道有多少个关联模型，而不加载它们。例如，文章列表可能显示每篇文章有多少条评论。给模型一个以关联名加 `Count` 命名的指针字段，并给该字段打上 `model:"count"` 标签：

```go
// models/post.go
type Post struct {
	// ...

	Comments      []Comment `json:"comments,omitzero" model:"has_many"`
	CommentsCount *int      `json:"comments_count,omitzero" model:"count"`
}
```

使用 `*int` 配合 `omitzero`，在查询未统计评论时，`comments_count` 不会出现在 JSON 响应中，而加载到的计数为零仍会编码为 `"comments_count": 0`。如果你不序列化该模型，或不需要区分数未加载与零值，也可以改用普通的 `int`。

然后把这个关联传给 `WithCount`，Laravel 会设置每篇文章的 `CommentsCount` 字段：

```go
posts, err := model.Query[models.Post]().WithCount("comments").Get(r)
if err != nil {
	return web.Fail(err)
}

for _, post := range posts {
	fmt.Println(post.Title, "has", *post.CommentsCount, "comments")
}
```

如果只想统计部分关联模型，请使用 `WithCountQuery`。与 `WithQuery` 一样，它接收一个向关联模型查询添加条件的函数。例如，下面这个查询统计每篇文章的已批准评论：

```go
posts, err := model.Query[models.Post]().
	WithCountQuery("comments", func(q *model.Builder[models.Comment]) *model.Builder[models.Comment] {
		return q.WhereEq("approved", true)
	}).
	Get(r)
```

<a name="sums-extremes-averages-and-existence"></a>
### 求和、极值、平均值与存在性

除了统计关联模型数量，Laravel 还可以在不加载关联模型的情况下，对关联模型某一列求和、求平均值，或取最大值、最小值。例如，作者目录可能显示每位作者所有文章的获票总数，以及他最后一次发布的时间。给模型为每个值添加一个字段，并用函数、关联和关联模型的列给该字段打标签：

```go
// models/user.go
type User struct {
	ID int64 `json:"id"`
	// ...

	Posts         []Post     `json:"posts,omitzero" model:"has_many"`
	PostsVotes    *int64     `json:"posts_votes,omitzero" model:"sum=posts.votes"`
	LastPublished *time.Time `json:"last_published,omitzero" model:"max=posts.published_at"`
	HasPosts      *bool      `json:"has_posts,omitzero" model:"exists=posts"`
}
```

然后把关联和列传给 `WithSum`、`WithAvg`、`WithMin` 或 `WithMax`。要检查是否存在任何关联模型，请把关联传给 `WithExists`：

```go
users, err := model.Query[models.User]().
	WithSum("posts", "votes").
	WithMax("posts", "published_at").
	WithExists("posts").
	Get(r)
if err != nil {
	return web.Fail(err)
}

for _, user := range users {
	if user.PostsVotes != nil {
		fmt.Println(user.Name, "has", *user.PostsVotes, "votes")
	}
}
```

每个函数都需要一个能存放其结果的字段类型。带 `omitzero` 的指针字段在查询未加载它们时保持 nil，并且不会出现在 JSON 响应中，普通值类型同样可用。下表列出了每个标签对应的字段类型，以及用户没有文章时字段持有的值：

| 标签 | 字段 | 没有关联模型时 |
| --- | --- | --- |
| `sum=posts.votes` | 指向整数或浮点数的指针（或值类型） | `nil`，值类型则为 `0` |
| `avg=posts.votes` | 浮点数，通常是 `*float64` | `nil` |
| `min=posts.votes`、`max=posts.votes` | 该列的类型，通常是指向它的指针 | `nil`，或零值 |
| `exists=posts` | `*bool`（或 `bool`） | `false`（`*bool` 时为非 nil） |

无论有多少用户，每个聚合只执行一个查询。如果模型没有某个聚合对应的字段，Laravel 会 panic，并指出要添加的标签。如果只想聚合部分关联行，例如已发布文章的获票数，请聚合一个[过滤关联](#filtered-relationships)，例如 `sum=published_posts.votes`。

<a name="loading-into-models-you-already-have"></a>
### 加载到已有模型

有时你已经有了一个模型，例如从路由取得的用户，之后才需要它的关联。把模型和关联名称传给 `model.Load`，关联名称可以是像传给 `With` 那样的带点号名称：

```go
func Show(r *web.Request) *web.Response {
	user, err := model.FromRoute[models.User](r, "user")
	if err != nil {
		return web.Fail(err)
	}

	if err := model.Load(r, &user, "posts.comments", "profile"); err != nil {
		return web.Fail(err)
	}

	return web.JSON(user)
}
```

要把关联加载到一组模型中，请使用 `model.LoadMany`。与 `With` 一样，无论切片里有多少个模型，每个关联只执行一个查询：

```go
err := model.LoadMany(r, users, "posts", "profile")
```

要[约束加载](#constraining-eager-loads)，请把向关联模型查询添加条件的函数传给 `model.LoadQuery` 或 `model.LoadManyQuery`，就像传给 `WithQuery` 那样。例如，个人主页可能只显示用户最近发布的五篇文章：

```go
err := model.LoadQuery(
	r,
	&user,
	"posts",
	func(q *model.Builder[models.Post]) *model.Builder[models.Post] {
		return q.WhereNotNull("published_at").Latest("published_at").Limit(5)
	},
)
```

与 `WithQuery` 一样，`LoadManyQuery` 中的 `Limit` 作用于每个模型的关联模型，因此切片中的每位用户最多得到五篇文章。

`Load` 和 `LoadMany` 每次都会执行查询，并替换关联字段原来持有的内容。如果你的一些模型可能已经持有某个关联，请改用 `model.LoadMissing` 或 `model.LoadManyMissing`。例如，某个辅助函数可能准备一个带作者的文章信息流，而它的一些调用者已经用 `With` 加载了作者。`LoadManyMissing` 只会把作者加载到 `User` 字段为 nil 的文章中，当每篇文章都已持有作者时不执行任何查询：

```go
func withAuthors(ctx context.Context, posts []models.Post) error {
	return model.LoadManyMissing(ctx, posts, "user")
}
```

带点号的名称会跳过每一层级中已经加载的关联。例如，`model.LoadManyMissing(r, users, "posts.comments")` 会把文章加载到尚未持有文章的用户的模型中，然后把评论加载到每篇尚未持有评论的文章中，包括之前已经加载的文章。

#### 加载计数与聚合值

你也可以为已有模型统计关联模型数量，或[聚合它们的列](#sums-extremes-averages-and-existence)。`model.LoadCount` 像查询中的 `WithCount` 那样设置模型的计数字段，而 `model.LoadSum`、`LoadAvg`、`LoadMin`、`LoadMax` 和 `LoadExists` 设置聚合字段。例如，下面这个处理器显示从路由取得的用户及其 `PostsCount` 和文章获票总数：

```go
func Show(r *web.Request) *web.Response {
	user, err := model.FromRoute[models.User](r, "user")
	if err != nil {
		return web.Fail(err)
	}

	if err := model.LoadCount(r, &user, "posts"); err != nil {
		return web.Fail(err)
	}

	if err := model.LoadSum(r, &user, "posts", "votes"); err != nil {
		return web.Fail(err)
	}

	return web.JSON(user)
}
```

这些函数一次只加载到一个模型中。当你读取多个模型时，请改为在查询中添加 `WithCount` 和其他聚合，这样一次查询就能统计每个模型的关联模型。

<a name="reading-loaded-relationships"></a>
### 读取已加载的关联

关联加载之后，它的字段就持有这些关联模型，因此你可以像读取其他字段一样读取它们：`post.User` 是 `*User`，`post.Comments` 是可以 range 的 `[]Comment`：

```go
post, err := model.Query[models.Post]().With("user", "comments").FromRoute(r, "post")
if err != nil {
	return web.Fail(err)
}

fmt.Println(post.Title, "by", post.User.Name)

for _, comment := range post.Comments {
	fmt.Println(comment.Body)
}
```

nil 指针或 nil 切片表示该关联未被加载。`has_many` 或 `belongs_to_many` 关联一旦加载，即使没有关联模型，它的字段也持有一个非 nil 的切片。已加载但没有关联模型的 `belongs_to` 或 `has_one` 关联仍为 nil。因此，当某个关联可能未加载，或可能没有关联模型时，在通过它读取之前请先检查字段：

```go
if post.Editor != nil {
	fmt.Println("Edited by", post.Editor.Name)
}
```

计数或聚合只会填充它自己的字段。例如，`WithCount("comments")` 设置 `CommentsCount`，而让 `Comments` 保持 nil，因此 `LoadMissing` 仍会加载评论。同样，由于已加载但没有关联模型的 `belongs_to` 或 `has_one` 关联仍为 nil，`LoadMissing` 和 `LoadManyMissing` 会再次查询该关联。

> [!WARNING]
> 通过未加载的关联读取，例如在没有 `With("user")` 的查询之后读取 `post.User.Name`，会因 nil 指针解引用而 panic。对未加载的 `has_many` 关联进行 range 不会 panic，但找不到任何模型，因此忘记 `With("comments")` 的页面会显示没有评论，而不是报错。

<a name="creating-related-models"></a>
## 创建和更新关联模型

当读者评论一篇文章时，新评论的 `post_id` 列必须保存文章的 ID。与其自己设置这个 ID，你可以通过文章的 `comments` 关联创建评论。把文章、关联名称和评论传给 `model.CreateRelated`，Laravel 会在创建评论之前设置 `post_id`，就像 [`model.Create`](/go/docs/models#creating-models) 那样：

```go
type StoreComment struct {
	Body string `json:"body"`
}

func (f *StoreComment) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Body, rule.Required, rule.Max(2000)),
	)
}

func Store(r *web.Request) *web.Response {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return web.Fail(err)
	}

	form, err := r.Validate[StoreComment]()
	if err != nil {
		return web.Fail(err)
	}

	comment := models.Comment{UserID: r.User[models.User]().ID, Body: form.Body}
	if err := model.CreateRelated(r, &post, "comments", &comment); err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

之后，`comment` 持有它的新 ID 和 `post_id`。如果关联指定了自己的键，例如 `foreign_key=author_email,local_key=email`，Laravel 会改为设置那些列。`model.CreateRelated` 可通过 `has_one`、`has_many`、`morph_one`、`morph_many` 以及带连接表的关联使用。

通过 `belongs_to_many` 关联时，`model.CreateRelated` 会在一个事务中插入关联模型和连接它的连接行。例如，下面这段代码创建一个标签并把它链接到文章。如果插入连接行失败，Laravel 也会删除新标签：

```go
tag := models.Tag{Name: "Go"}
if err := model.CreateRelated(r, &post, "tags", &tag); err != nil {
	return web.Fail(err)
}
```

要一次创建多个关联模型，请把切片传给 `model.CreateManyRelated`。与 [`model.CreateMany`](/go/docs/models#creating-many-models) 一样，它在一个事务中创建每个模型，因此只要有一个插入失败，Laravel 就一个也不会创建：

```go
tags := []models.Tag{{Name: "Go"}, {Name: "Laravel"}}
if err := model.CreateManyRelated(r, &post, "tags", tags); err != nil {
	return web.Fail(err)
}
```

与 `model.Create` 一样，通过关联创建的每个模型都会运行其 `Creating` [钩子](/go/docs/models#hooks)，并分发其 `model.Created` [事件](/go/docs/models#events)。

`belongs_to` 关联的工作方式相反，因为外键在你正在写入的模型上。要设置文章的作者，请把用户传给 `model.Associate`。它把文章的 `user_id` 设为用户的 ID，并把用户的副本放入文章的 `User` 字段，因此你无需再次查询就能读取 `post.User`。然后像平常一样创建文章：

```go
post := models.Post{Title: "Release notes"}
model.Associate(&post, "user", r.User[models.User]())

if err := model.Create(r, &post); err != nil {
	return web.Fail(err)
}
```

要把已存在的文章转给另一位作者，例如编辑将文章转交他人时，请关联新的作者并用 [`model.Save`](/go/docs/models#saving-every-column) 保存文章：

```go
model.Associate(&post, "user", &author)

if err := model.Save(r, &post); err != nil {
	return web.Fail(err)
}
```

<a name="attaching-and-syncing-join-rows"></a>
## 附加与同步连接行

与 `has_many` 关联把外键放在关联表上不同，`belongs_to_many` 关联把链接保存在连接表中，例如 `posts` 与 `tags` 之间的 `post_tag`。与其自己插入和删除这些行，你可以用 `model` 包中的函数来附加、分离、同步和切换它们。每个函数都接收上下文、指向模型的指针、关联名称，以及关联模型或它们的 ID。

要把关联模型链接到某个模型，请把它们（或它们的 ID）传给 `model.Attach`。例如，一个每次点击都会保存的标签选择器，可能通过 `/posts/{post}/tags/{tag}` 这样的路由给文章添加一个标签：

```go
func AddTag(r *web.Request) *web.Response {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return web.Fail(err)
	}

	tag, err := model.FromRoute[models.Tag](r, "tag")
	if err != nil {
		return web.Fail(err)
	}

	if err := model.Attach(r, &post, "tags", tag); err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

`Attach` 接受任意数量的已持久化模型或 ID，例如 `model.Attach(r, &post, "tags", tag1, tag2)` 或 `model.Attach(r, &post, "tags", 1, 2)`。即使标签已经链接，它也会插入连接行，而这次插入会因连接表的唯一索引而失败。如果部分标签可能已经链接，请改用 `Sync`。

要移除链接而不删除关联模型本身，请把模型或 ID 传给 `model.Detach`。它返回删除的连接行数量：

```go
removed, err := model.Detach(r, &post, "tags", tag)
```

当表单提交某个模型应该拥有的完整关联模型集合时，例如作者编辑文章时选中的标签，请使用 `model.Sync`。它在一个事务中附加尚未链接的 ID，并分离已链接但不在列表中的 ID。要分离所有标签，请同步一个空列表：

```go
type PostTags struct {
	TagIDs []int64 `json:"tag_ids"`
}

func (f *PostTags) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.TagIDs, rule.Max(20), rule.Each(model.Exists[models.Tag]())),
	)
}

func UpdateTags(r *web.Request) *web.Response {
	post, err := model.FromRoute[models.Post](r, "post")
	if err != nil {
		return web.Fail(err)
	}

	form, err := r.Validate[PostTags]()
	if err != nil {
		return web.Fail(err)
	}

	if _, err := model.Sync(r, &post, "tags", form.TagIDs); err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

如果你想翻转一些关联模型的链接，即分离已链接的、附加未链接的，请使用 `model.Toggle`：

```go
_, err := model.Toggle(r, &post, "tags", []int64{tutorial.ID, release.ID})
```

`Sync` 和 `Toggle` 返回一个 `model.Changes`，其 `Attached` 和 `Detached` 字段列出本次调用链接和取消链接的 ID。它的 `Updated` 字段列出已经链接、且其连接行被 [`SyncWith`](#writing-join-row-columns) 写入过的 ID。例如，你可以通知每个新增标签的关注者：

```go
changes, err := model.Sync(r, &post, "tags", form.TagIDs)
if err != nil {
	return web.Fail(err)
}

if len(changes.Attached) > 0 {
	// Notify the followers of the new tags...
}
```

<a name="writing-join-row-columns"></a>
### 写入连接行列

连接表常常保存的不止两个键。例如，用户可能以某个 level 持有每个角色，因此 `role_user` 在 `user_id` 和 `role_id` 之外还有一个 `level` 列。当管理员给用户授予角色时，管理页面还会设置 level。`model.AttachWith` 和 `model.SyncWith` 接收一个映射，从每个关联模型的 ID 到其连接行的列值：

```go
type GrantRole struct {
	RoleID int64  `json:"role_id"`
	Level  string `json:"level"`
}

func (f *GrantRole) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.RoleID, rule.Required, model.Exists[models.Role]()),
		rule.Field(&f.Level, rule.Required, rule.In("owner", "member")),
	)
}

func Grant(r *web.Request) *web.Response {
	user, err := model.FromRoute[models.User](r, "user")
	if err != nil {
		return web.Fail(err)
	}

	form, err := r.Validate[GrantRole]()
	if err != nil {
		return web.Fail(err)
	}

	err = model.AttachWith(r, &user, "roles", map[int64]db.Values{
		form.RoleID: {"level": form.Level},
	})
	if err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

`SyncWith` 会把每个 ID 的列值写入它插入的连接行，也会写入它保留的连接行。因此，提交每个角色及其 level 的表单既会链接角色，也会更新它们的 level。与 `Sync` 一样，`SyncWith` 返回一个 `model.Changes`，其 `Updated` 字段列出用户已经持有、且 level 被写入的角色。在本例中，`owner` 和 `editor` 是 `models.Role` 值：

```go
changes, err := model.SyncWith(r, &user, "roles", map[int64]db.Values{
	owner.ID:  {"level": "owner"},
	editor.ID: {"level": "member"},
})
if err != nil {
	return web.Fail(err)
}

for _, roleID := range changes.Updated {
	// Record each level that was set in the audit log...
}
```

要更改某一连接行的列而不附加或分离任何内容，请把关联模型（或其 ID）和新的列值传给 `model.UpdateJoinRow`。如果用户不持有该角色，`UpdateJoinRow` 不会做任何更改：

```go
err := model.UpdateJoinRow(r, &user, "roles", owner, db.Values{"level": "member"})
```

要一步创建新角色并授予它，使授予失败时不会留下一个角色，请把两次写入包在[事务](/go/docs/database#transactions)中。把事务的 `ctx` 传给每次写入：

```go
err := db.Transaction(r, func(ctx context.Context) error {
	role := models.Role{Name: "Billing"}
	if err := model.Create(ctx, &role); err != nil {
		return err
	}

	return model.AttachWith(ctx, &user, "roles", map[int64]db.Values{
		role.ID: {"level": "owner"},
	})
})
```

`db.Values` 映射可以指定连接表的任何列。要随关联模型一起读回这些列，并让 Laravel 设置连接行的 `created_at` 和 `updated_at` 列，请声明一个[连接行](#defining-join-row-models)。

<a name="defining-join-row-models"></a>
## 定义连接行模型

当连接行保存了用户的 level 之后，管理页面就会想显示用户的每个角色及其 level。要随关联模型一起读取连接行列，请声明两个结构体。第一个结构体为你用到的每个连接行列提供一个字段。第二个结构体是关联的元素类型，它嵌入关联模型，并在一个带 `model:"join"` 标签的字段中持有连接行：

```go
// models/role.go
package models

import "time"

type Role struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

// Membership is a row of role_user: a user's level in a role.
type Membership struct {
	Level     string    `json:"level"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

// UserRole is one of a user's roles, with its row of role_user.
type UserRole struct {
	Role
	Join Membership `json:"join" model:"join"`
}
```

连接行的字段像模型的字段一样映射到列，因此 `CreatedAt` 读取 `created_at`。只列出你需要的列。你也可以把键列 `user_id` 和 `role_id` 作为字段包含进来。

与模型上一样，`CreatedAt` 和 `UpdatedAt` 字段会启用时间戳。当关联的写入函数插入连接行时，会设置这两列；当它们更改连接行时，会设置 `updated_at`，除非你为该列传入了自己的值。字段持有普通 `[]Role` 的关联没有声明连接行，因此它的写入不会改动这些列。

然后给关联字段指定元素类型。该关联仍然读取 `roles` 表，并以 `role_user` 作为连接表：

```go
// models/user.go
type User struct {
	ID int64 `json:"id"`
	// ...

	Roles []UserRole `json:"roles,omitzero" model:"belongs_to_many"`
}
```

<a name="accessing-join-row-attributes"></a>
### 访问连接行属性

加载关联时，Laravel 会随角色一起读取每个角色的连接行。由于 `UserRole` 嵌入了 `Role`，你可以直接读取角色的字段，并从其 `Join` 字段读取连接行：

```go
func Show(r *web.Request) *web.Response {
	user, err := model.Query[models.User]().With("roles").FromRoute(r, "user")
	if err != nil {
		return web.Fail(err)
	}

	for _, role := range user.Roles {
		fmt.Println(role.Name, "as", role.Join.Level)
	}

	return web.JSON(user)
}
```

要把角色传给接收 `models.Role` 的函数，或传给 `model.Update` 这样的写入，请传 `role.Role`。

<a name="querying-join-rows-directly"></a>
### 直接查询连接行

有时你想要用户的角色及其连接行，而不把角色加载到用户中，例如只显示长列表中的一页。把元素类型传给 `model.Related`。例如，下面这个查询把用户的角色按每页 15 条分页，按每个成员关系的创建时间排序，并返回每个角色及其 `Membership`：

```go
roles, err := model.Related[models.UserRole](&user, "roles").
	Latest("role_user.created_at").
	Paginate(r, r.Page(15))
```

查询读取 `roles` 表，但它的读取方法，例如 `Get`、`First`、`Find`、`ChunkByID` 以及分页器，返回 `UserRole` 值。`Find` 按角色 ID 读取一个已链接的角色及其连接行，当用户不持有该角色时返回 `*db.NotFoundError`：

```go
role, err := model.Related[models.UserRole](&user, "roles").Find(r, 2)
```

这适用于每个 `belongs_to_many` 关联，包括字段持有普通 `[]Role` 的关联。因此，如果只有少数页面需要连接行，关联字段可以保持 `[]Role`，并用 `model.Related[models.Role]` 读取普通角色。

<a name="filtering-and-ordering-by-join-row-columns"></a>
### 按连接行列筛选和排序

有时你只需要连接行满足某个条件的关联模型，例如用户拥有的角色。`belongs_to_many` 关联的查询会 join 连接表，因此你可以在条件中使用连接表的列，只要用表名作为前缀，例如 `role_user.level`。这在 `model.Related` 查询以及传给 `WithQuery`、`WithCountQuery`、`WhereHas` 和 `WhereDoesntHave` 的函数中都有效。例如，下面这个查询加载每个用户的 owner 角色，最新的在前：

```go
users, err := model.Query[models.User]().
	WithQuery("roles", func(q *model.Builder[models.UserRole]) *model.Builder[models.UserRole] {
		return q.WhereEq("role_user.level", "owner").Latest("role_user.created_at")
	}).
	Get(r)
```

要查找拥有任意角色的用户，请按连接表的列筛选 `WhereHas`：

```go
owners, err := model.Query[models.User]().
	WhereHas("roles", func(q *model.Builder[models.Role]) *model.Builder[models.Role] {
		return q.WhereEq("role_user.level", "owner")
	}).
	Get(r)
```

要在不加载角色的情况下检查某个用户的 level，例如在[查询数据库的权限](/go/docs/authorization#abilities-that-query-the-database)中，请筛选关联的查询并调用 `Exists`。下面这个查询检查用户是否以 owner 身份持有 `billing` 角色：

```go
isOwner, err := model.Related[models.Role](&user, "roles").
	WhereEq("name", "billing").
	WhereEq("role_user.level", "owner").
	Exists(r)
```

Laravel 把不带表前缀的列名视为关联模型的列，并根据模型的字段校验该名称。Laravel 不校验连接表列的名称，因此拼错的连接表列会在数据库执行查询时失败。

<a name="polymorphic-relationships"></a>
## 多态关联

有时一种模型从属于不止一种父模型。例如，你的应用可能允许用户同时评论博客文章和视频。多态关联不按父模型种类分别维护评论表，而是把所有评论放在一张 `comments` 表中。每一行记录评论从属于哪种模型，以及该模型的键。

`comments` 表为父模型保存一个类型列和一个键列。在该表的迁移中，schema 构建器的 `Morphs` 方法会添加这两列，以及这一对列上的索引：

```go
// database/migrations/2026_11_13_090000_create_comments_table.go
package migrations

import (
	"context"

	"go.laravel.com/schema"
)

func createCommentsTable(ctx context.Context) error {
	return schema.Create(ctx, "comments", func(table *schema.Blueprint) {
		table.ID()
		table.Text("body")
		table.Morphs("commentable")
		table.Timestamps()
	})
}
```

`Morphs("commentable")` 添加一个字符串列 `commentable_type` 和一个大整数列 `commentable_id`。当父模型使用 UUID 或 ULID 键时，请使用 `UUIDMorphs` 或 `ULIDMorphs`；当一行可能不从属于任何模型时，请使用对应的 `Nullable` 形式。

<a name="declaring-polymorphic-relationships"></a>
### 声明多态关联

一条评论的父模型可能是文章，也可能是视频，因此评论的关联字段持有一个同时被 `*Post` 和 `*Video` 实现的接口。在 `Comment` 模型旁边声明该接口，给接口一个未导出的方法，并给字段打上 `model:"morph_to"` 标签：

```go
// models/comment.go
package models

import "time"

// Commentable is a model that users comment on: a *Post or a *Video.
type Commentable interface{ commentable() }

type Comment struct {
	ID              int64     `json:"id"`
	Body            string    `json:"body"`
	CommentableType string    `json:"commentable_type"`
	CommentableID   int64     `json:"commentable_id"`
	CreatedAt       time.Time `json:"created_at"`
	UpdatedAt       time.Time `json:"updated_at"`

	Commentable Commentable `json:"commentable,omitzero" model:"morph_to"`
}
```

然后给每个父模型实现该接口的方法。有了这个方法，编译器就会拒绝任何你试图设为评论父模型的其他模型：

```go
// models/post.go
func (*Post) commentable() {}
```

```go
// models/video.go
func (*Video) commentable() {}
```

`morph_to` 字段读取以该字段命名的两个列，因此 `Commentable` 读取 `commentable_type` 和 `commentable_id`。如果这些列可为空，请把两个列字段都设为指针，`*string` 和 `*int64`。

类型列保存每个模型的 morph 名称。默认情况下，模型的 morph 名称是其类型名的 snake_case 形式，因此针对 `Post` 的评论保存 `post`，针对 `BlogPost` 的评论保存 `blog_post`。因此重命名 Go 类型会改变其行所需的名称。要保留行中已经使用的名称，例如在你把 `Clip` 重命名为 `Video` 之后，请给模型一个 `MorphName` 方法：

```go
// models/video.go
func (Video) MorphName() string { return "clip" }
```

Go 无法列出实现某个接口的类型，因此你要在应用选项的 `Morphs` 字段中列出类型列可能指定的每个模型，位置在 `bootstrap/app.go`。每个 `morph_to` 关联都会读取 `Morphs` 中实现了其接口的模型：

```go
// bootstrap/app.go
return laravel.Options{
	// ...
	Morphs: []any{models.Post{}, models.Video{}},
}
```

如果某一行的类型列保存了 `Morphs` 中没有任何模型使用的名称，读取该行会返回错误。

接下来，在每个父模型上声明关联的另一侧。`morph_many` 字段的 `name` 选项指定关联模型上的 `morph_to` 关联，因此 `name=commentable` 指向 `Comment` 的 `Commentable` 字段：

```go
// models/post.go
type Post struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`

	Comments []Comment `json:"comments,omitzero" model:"morph_many,name=commentable"`
	Image    *Image    `json:"image,omitzero" model:"morph_one,name=imageable"`
}
```

当父模型最多只有一条关联行时，`morph_one` 关联遵循与 `morph_many` 相同的模式，例如文章的封面图。在本例中，`Image` 有 `ImageableType` 和 `ImageableID` 字段，以及一个名为 `Imageable` 的 `morph_to` 字段，正如 `Comment` 有 `Commentable`。

你可以像使用 `has_many` 和 `has_one` 关联那样，把 `morph_many` 和 `morph_one` 关联用于 `With`、`Has`、`WhereHas`、`WithCount`、`model.Related` 和 `model.CreateRelated`。它们只读取类型列保存父模型 morph 名称的行，因此某个视频的评论绝不会出现在 ID 相同的文章下：

```go
post, err := model.Query[models.Post]().With("comments", "image").FromRoute(r, "post")
if err != nil {
	return web.Fail(err)
}

recent, err := model.Related[models.Comment](&post, "comments").Latest("created_at").Limit(10).Get(r)
```

在 `morph_one` 关联上，你还可以用 [`of_many`](#has-one-of-many) 选取单条突出的记录，例如文章最新的图片：

```go
LatestImage *Image `json:"latest_image,omitzero" model:"morph_one,name=imageable,of_many=latest"`
```

<a name="loading-polymorphic-relationships"></a>
### 加载多态关联

你像加载 `belongs_to` 关联一样，用 `With` 加载 `morph_to` 关联。例如，最近评论页面可能显示每条评论下方文章的标题或视频的名称。因为 `Commentable` 字段持有一个指向任一种父模型的指针，请用类型 switch 取得模型：

```go
func Index(r *web.Request) *web.Response {
	comments, err := model.Query[models.Comment]().
		With("commentable").
		Latest("created_at").
		Limit(50).
		Get(r)
	if err != nil {
		return web.Fail(err)
	}

	for _, comment := range comments {
		switch parent := comment.Commentable.(type) {
		case *models.Post:
			fmt.Println(comment.Body, "on", parent.Title)
		case *models.Video:
			fmt.Println(comment.Body, "on", parent.Name)
		}
	}

	return web.JSON(comments)
}
```

Laravel 会为评论涉及的每种类型各运行一个查询，因此加载 50 条针对文章和视频的评论需要三个查询。如果某条评论的父模型已被删除，该评论会加载一个 nil 的 `Commentable`。

每种父模型都有自己的关联，例如文章的作者或视频的频道。要加载这些关联，请为每个需要其关联的父模型调用一次 `WithQuery`。Laravel 只会在该函数对应模型的查询上运行每个函数。下面这个查询加载每条评论及其父模型，并加载每篇文章的作者以及每个视频的频道和标签：

```go
comments, err := model.Query[models.Comment]().
	WithQuery("commentable", func(q *model.Builder[models.Post]) *model.Builder[models.Post] {
		return q.With("user")
	}).
	WithQuery("commentable", func(q *model.Builder[models.Video]) *model.Builder[models.Video] {
		return q.With("channel", "tags")
	}).
	Get(r)
```

带点号的名称无法穿过 `morph_to` 关联，因为每种父模型的关联都不同。因此 `With("commentable.user")` 会 panic，并提示你改用 `WithQuery`。

你也可以用 `model.Load`、`model.LoadMany` 和 `model.LoadManyMissing` 把 `morph_to` 关联加载到已有的评论中。要查找某条评论的父模型而不把它加载到评论里，请把评论的类型列和键列传给 [`model.FindMorph`](#writing-polymorphic-relationships)：

```go
parent, err := model.FindMorph[models.Commentable](r, comment.CommentableType, comment.CommentableID)
```

`morph_to` 关联只指向一个模型，因此 `WithCount("commentable")` 会 panic。要检查某条评论的父模型是否存在，请改用 `Has` 筛选。

<a name="filtering-polymorphic-relationships"></a>
### 按关联指向的模型筛选

你可以像按其他关联筛选那样，按 `morph_to` 关联筛选。`Has("commentable")` 保留父模型仍然存在的评论，`DoesntHave("commentable")` 保留父模型不存在的评论。要按父模型的列筛选，请把接收某一父模型构建器的函数传给 `WhereHas`。`WhereHas` 随后只保留针对该种模型的评论。例如，下面这个查询查找标题提到 Go 的文章下的评论，并跳过所有针对视频的评论：

```go
aboutGo, err := model.Query[models.Comment]().
	WhereHas("commentable", func(q *model.Builder[models.Post]) *model.Builder[models.Post] {
		return q.WhereLike("title", "%Go%", false)
	}).
	Get(r)
```

要在一次查询中匹配不止一种父模型，请用 `OrWhereHas` 连接第二个 `WhereHas`。例如，下面这个查询查找标题提到 Go 的文章下的评论，以及名称提到 Go 的视频下的评论：

```go
aboutGo, err := model.Query[models.Comment]().
	WhereHas("commentable", func(q *model.Builder[models.Post]) *model.Builder[models.Post] {
		return q.WhereLike("title", "%Go%", false)
	}).
	OrWhereHas("commentable", func(q *model.Builder[models.Video]) *model.Builder[models.Video] {
		return q.WhereLike("name", "%Go%", false)
	}).
	Get(r)
```

要查找针对某个已有模型的评论，请把父模型传给 `WhereBelongsTo`。它会同时比较类型列和键列，因此 ID 与文章相同的视频不会匹配：

```go
comments, err := model.Query[models.Comment]().WhereBelongsTo("commentable", &post).Get(r)
```

`model.Related[models.Comment](&post, "comments")` 会从父模型一侧读取相同的行。

要在手头没有模型的情况下按父模型种类筛选，请把类型列与 `model.MorphName` 返回的 morph 名称比较。下面这个查询查找针对视频的每一条评论：

```go
onVideos, err := model.Query[models.Comment]().
	WhereEq("commentable_type", model.MorphName[models.Video]()).
	Get(r)
```

<a name="writing-polymorphic-relationships"></a>
### 写入多态关联

当你[通过父模型的关联创建评论](#creating-related-models)时，Laravel 会同时设置类型列和键列。例如，下面这段代码在文章上创建一条评论：

```go
comment := models.Comment{Body: form.Body}
if err := model.CreateRelated(r, &post, "comments", &comment); err != nil {
	return web.Fail(err)
}
```

要直接设置父模型，请把任何实现了该接口的模型传给 `model.Associate`。它设置类型列和键列，并把父模型的副本放入 `Commentable` 字段，因此之后读取 `comment.Commentable` 不会执行查询：

```go
comment := models.Comment{Body: "Great video!"}
model.Associate(&comment, "commentable", &video)

if err := model.Create(r, &comment); err != nil {
	return web.Fail(err)
}
```

要把评论移到另一位父模型下，请关联新的父模型，然后用 `model.Save(r, &comment)` 保存评论。

有时表单会指定父模型。例如，图片的编辑表单可能让用户从列表中选择拥有该图片的文章或用户。把父模型的类型和键作为表单字段，并用 `model.FindMorph` 查找父模型。它的类型参数是 `morph_to` 关联的接口，并且只会在 `Morphs` 中实现了该接口的模型里查找：

```go
type ImageOwner struct {
	ImageableType string `json:"imageable_type"`
	ImageableID   int64  `json:"imageable_id"`
}

func (f *ImageOwner) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.ImageableType, rule.Required, rule.In("post", "user")),
		rule.Field(&f.ImageableID, rule.Required),
	)
}

func UpdateOwner(r *web.Request) *web.Response {
	image, err := model.FromRoute[models.Image](r, "image")
	if err != nil {
		return web.Fail(err)
	}

	form, err := r.Validate[ImageOwner]()
	if err != nil {
		return web.Fail(err)
	}

	owner, err := model.FindMorph[models.Imageable](r, form.ImageableType, form.ImageableID)
	if err != nil {
		return web.Fail(err)
	}

	model.Associate(&image, "imageable", owner)

	if err := model.Save(r, &image); err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

如果类型没有指定该接口的任何模型，或者该模型没有任何一行拥有这个键，`FindMorph` 会返回 `*db.NotFoundError`。把这个错误传给 `web.Fail` 会以 404 响应。

<a name="many-to-many-polymorphic-relationships"></a>
### 多对多多态关联

标签是多对多多态关联的常见用途。例如，一篇文章可以有很多标签，一个视频也可以有很多标签，而每个标签可以出现在很多文章和很多视频上。一张 `taggables` 连接表保存所有链接。每一行保存标签的键，以及标签所在模型的类型和键：

```go
func createTaggablesTable(ctx context.Context) error {
	return schema.Create(ctx, "taggables", func(table *schema.Blueprint) {
		table.ForeignID("tag_id").Constrained().CascadeOnDelete()
		table.Morphs("taggable")

		table.Unique("tag_id", "taggable_type", "taggable_id")
	})
}
```

每个可以被标记的模型都声明一个 `morph_to_many` 关联，而 `Tag` 模型为它标记的每种类型各声明一个 `morphed_by_many` 关联。`name` 选项是连接表类型列和键列的前缀，因此 `name=taggable` 读取 `taggable_type` 和 `taggable_id`：

```go
// models/post.go
Tags []Tag `json:"tags,omitzero" model:"morph_to_many,name=taggable"`
```

```go
// models/tag.go
type Tag struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`

	Posts  []Post  `json:"posts,omitzero" model:"morphed_by_many,name=taggable"`
	Videos []Video `json:"videos,omitzero" model:"morphed_by_many,name=taggable"`
}
```

默认情况下，连接表的名称是 `name` 的复数形式，因此 `taggable` 变成 `taggables`。标签列是标签模型名称的 snake_case 形式后接 `_id`，因此 `Tag` 读取 `tag_id`。如果你的表或列用了其他名称，请设置 `table`，并在 `morph_to_many` 上设置 `related_column`，或在 `morphed_by_many` 上设置 `parent_column`。这些关联的每一侧都在字段中指定自己的模型类型，因此它们不需要接口，也不需要 `Morphs` 中的条目。

这些关联的用法与 [`belongs_to_many`](#belongs-to-many) 关联相同，包括使用[持有连接行](#defining-join-row-models)的元素类型。它们只读取保存该模型 morph 名称的连接行。`model.Attach`、`Detach`、`Sync`、`Toggle`、`UpdateJoinRow` 和 `CreateRelated` 会为你写入 `taggable_type` 列，因此同步文章的标签绝不会碰到视频的标签：

```go
if _, err := model.Sync(r, &post, "tags", form.TagIDs); err != nil {
	return web.Fail(err)
}

if err := model.Attach(r, &video, "tags", tag.ID); err != nil {
	return web.Fail(err)
}
```

<a name="serializing-relationships"></a>
## 序列化关联

当你把模型作为 JSON 返回时，例如用 `web.JSON` 或在 [Inertia](/go/docs/inertia) props 中，每个已加载的关联都会以其字段的 `json` 名称编码。因此页面无需自己的响应结构体就能获得关联模型。由于未加载的关联为 nil，`json` 标签中的 `omitzero` 会把它省略，响应中只包含你加载的关联：

```go
func Show(r *web.Request) *web.Response {
	user, err := model.Query[models.User]().With("posts").FromRoute(r, "user")
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(user)
}
```

这个处理器返回用户及其已加载的 `posts` 数组。已加载但没有模型的关联编码为 `[]`：

```json
{
	"id": 1,
	"name": "Taylor",
	"posts": [
		{
			"id": 1,
			"user_id": 1,
			"title": "Hello"
		}
	]
}
```

已加载但没有关联模型的 `belongs_to` 或 `has_one` 关联也是 nil，因此 `omitzero` 同样会省略它。没有 `omitzero` 时，每个未加载的关联都会编码为 `null`。关联模型遵循与你返回的模型相同的[序列化规则](/go/docs/models#serializing-models)，因此关联模型上带 `json:"-"` 的字段会留在服务器上。

#### 序列化聚合值

计数或聚合会以其字段的 `json` 名称编码，例如 `comments_count` 或 `posts_votes`，与模型的列并列：

```json
{
	"id": 1,
	"title": "Hello",
	"comments_count": 3
}
```

由于 `*int` 和 `*bool` 这类指针字段在查询加载它们之前保持 nil，`omitzero` 会把未加载的计数和聚合排除在 JSON 响应之外。已加载的计数为零仍会编码为 `"comments_count": 0`，已加载但没有关联模型的存在性检查仍会编码为 `"has_posts": false`。如果你把聚合声明为普通的 `int` 或 `bool`，未加载它的查询仍会向客户端发送 `0` 或 `false`，而加上 `omitzero` 会连已加载的零值和 `false` 也一并省略。

#### 序列化连接行

当关联的元素类型[持有连接行](#defining-join-row-models)时，每个关联模型都会编码，并把它连接行嵌套在连接行字段的 `json` 名称下，例如 `join`：

```json
{
	"id": 1,
	"name": "Taylor",
	"roles": [
		{
			"id": 2,
			"name": "admin",
			"join": {
				"level": "owner",
				"created_at": "2026-11-10T09:00:00Z",
				"updated_at": "2026-11-10T09:00:00Z"
			}
		}
	]
}
```

#### 序列化多态关联

已加载的 `morph_to` 关联会编码为它所持有的模型，不带指明模型类型的字段。要判断父模型是哪一种，请读取评论的类型列，例如视频的 `"commentable_type": "clip"`：

```json
{
	"id": 4,
	"body": "Great video!",
	"commentable_type": "clip",
	"commentable_id": 1,
	"commentable": {
		"id": 1,
		"name": "Intro"
	}
}
```
