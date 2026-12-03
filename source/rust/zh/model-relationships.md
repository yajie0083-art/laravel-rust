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
- [按关联记录筛选](#filtering-by-related-rows)
    - [按关联记录数量筛选](#filtering-by-the-number-of-related-rows)
- [预加载](#eager-loading)
    - [嵌套预加载](#nested-eager-loading)
    - [约束预加载](#constraining-eager-loads)
    - [统计关联记录数量](#counting-related-rows)
    - [求和、极值、平均值与存在性](#other-aggregate-functions)
    - [加载到已有模型](#loading-into-models-you-already-have)
    - [读取已加载的关联](#reading-loaded-relationships)
- [创建和更新关联模型](#creating-related-models)
- [附加与同步连接行](#attaching-and-syncing-join-rows)
- [定义连接行模型](#defining-join-row-models)
    - [访问连接行属性](#accessing-join-row-attributes)
    - [直接查询连接行](#querying-join-rows-directly)
    - [按连接行列筛选和排序](#filtering-by-join-row-columns)
    - [写入连接行列](#writing-join-row-columns)
- [多态关联](#polymorphic-relationships)
    - [声明多态关联](#declaring-polymorphic-relationships)
    - [加载多态关联](#loading-polymorphic-relationships)
    - [按关联指向的模型筛选](#filtering-polymorphic-relationships)
    - [写入多态关联](#writing-polymorphic-relationships)
    - [多对多多态关联](#many-to-many-polymorphic-relationships)
- [序列化关联](#serializing-relationships)

<a name="introduction"></a>
## 简介

数据表之间常常相互关联：一篇博客文章有一个作者，还有很多评论。关联让你在[模型](/rust/docs/models)上一次性声明这些连接关系，之后就能加载、筛选和创建关联模型，而不必手写 join 查询。

关联就是模型上的一个字段，用 `#[belongs_to]` 或 `#[has_many]` 之类的属性进行标注。例如，下面这个 `Post` 从属于一个用户，并拥有多条评论：

```rust
// src/models/post.rs
use laravel::model::{BelongsTo, HasMany, model};
use laravel::time::Timestamp;

use crate::models::{Comment, User};

#[model]
pub struct Post {
    pub id: i64,
    pub user_id: i64,
    pub title: String,
    #[default]
    pub votes: i64,
    pub published_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,

    #[belongs_to]
    pub user: BelongsTo<User>,
    #[has_many]
    pub comments: HasMany<Comment>,
}
```

声明关联后，你可以在查询模型时预加载它：

```rust
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::models::Post;

pub async fn show(Params(id): Params<i64>) -> laravel::Result<Page> {
    let post = Post::query()
        .with((Post::user, Post::comments))
        .find_or_fail(id)
        .await?;

    Ok(inertia::render("Posts/Show", props! { post }))
}
```

关联永远不会在背后被懒加载。你需要什么关联，就提前用 `with` 加载（或通过 `post.comments()` 之类的方法直接查询），从设计上避免意外的 N+1 查询。

<a name="declaring-relationships"></a>
## 声明关联

用一个关联属性和与之匹配的包装类型来标注模型字段（例如 `#[belongs_to]` 搭配 `BelongsTo<User>`，或 `#[has_many]` 搭配 `HasMany<Comment>`）。关联字段不是数据库列，查询返回的关联字段默认处于未加载状态，除非你通过[预加载](#eager-loading)请求它们。

<a name="has-one-and-has-many"></a>
### 一对一与一对多

`#[has_many]` 关联把父模型与任意数量的子记录连接起来。例如，一个用户有多篇文章，每篇文章的 `user_id` 列保存该用户的主键。默认情况下，Laravel 期望子表上的外键等于父结构体名称的蛇形命名加上 `_id`（`User` 对应 `user_id`，`BlogPost` 对应 `blog_post_id`）：

```rust
// src/models/user.rs
use laravel::auth::Authenticatable;
use laravel::model::{HasMany, model};

use crate::models::Post;

#[model]
#[derive(Authenticatable)]
pub struct User {
    pub id: i64,
    pub name: String,
    pub email: String,
    // 其他字段……

    #[has_many]
    pub posts: HasMany<Post>,
}
```

当每个父模型最多只有一条关联记录时，`#[has_one]` 关联遵循同样的命名约定，例如一个拥有 `user_id` 列的 `Profile`。只要记录可能不存在，就把目标类型包进 `Option`（`HasOne<Option<Profile>>`），因为加载非可选的 `HasOne<Profile>` 在找不到 profile 时会失败：

```rust
#[has_one]
pub profile: HasOne<Option<Profile>>,
```

如果外键或父键使用了非默认的列名，可以用 `foreign_key` 和 `local_key` 覆盖。例如，下面的关联会匹配 `author_email` 列等于用户 `email` 的文章：

```rust
#[has_many(foreign_key = "author_email", local_key = "email")]
pub authored_posts: HasMany<Post>,
```

<a name="belongs-to"></a>
### 从属

`#[belongs_to]` 关联是 `#[has_one]` 和 `#[has_many]` 的逆向，它把当前模型上的外键列链接到另一个模型的主键。按照约定，Laravel 会在字段名后追加 `_id`，所以 `user` 读取的是 `user_id`：

```rust
use laravel::model::{BelongsTo, model};

use crate::models::User;

#[model]
pub struct Post {
    pub id: i64,
    pub user_id: i64,
    pub editor_id: Option<i64>,

    #[belongs_to]
    pub user: BelongsTo<User>,
    #[belongs_to]
    pub editor: BelongsTo<Option<User>>,
}
```

只要外键可为空（像上面的 `editor_id`），或者被引用的记录可能不存在，就应使用 `BelongsTo<Option<User>>`；因为预加载非可选的 `BelongsTo<User>` 在父记录缺失时会返回错误。

如果你的表使用了非标准列名，就显式指定它们。`foreign_key` 是本模型上的列，`owner_key` 是关联模型上被引用的列。这里 `author` 会把文章的 `author_email` 列与用户的 `email` 列匹配：

```rust
#[belongs_to(foreign_key = "author_email", owner_key = "email")]
pub author: BelongsTo<User>,
```

<a name="belongs-to-many"></a>
### 多对多

多对多关联通过一张中间连接表，把两个方向的模型连接起来。例如，一篇文章可以有很多标签，每个标签也可以属于很多文章：

```rust
// src/models/post.rs
use laravel::model::{BelongsToMany, model};

use crate::models::Tag;

#[model]
pub struct Post {
    pub id: i64,
    // ...

    #[belongs_to_many]
    pub tags: BelongsToMany<Tag>,
}
```

```rust
// src/models/tag.rs
use laravel::model::model;

#[model]
pub struct Tag {
    pub id: i64,
    pub name: String,
}
```

默认情况下，Laravel 会把两个模型名称的蛇形形式按字母顺序用下划线连接，作为连接表名（因此 `Post` 和 `Tag` 使用 `post_tag`），并期望外键列由各模型名加上 `_id` 命名（`post_id` 和 `tag_id`）。

在[数据库迁移](/rust/docs/migrations)中创建连接表，并为这对键添加唯一索引，防止同一个标签被重复附加到同一篇文章：

```rust
// database/migrations/2026_11_07_120000_create_post_tag_table.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("post_tag", |table| {
            table.foreign_id("post_id").constrained().cascade_on_delete();
            table.foreign_id("tag_id").constrained().cascade_on_delete();

            table.unique(["post_id", "tag_id"]);
        })
        .await
}
```

要自定义连接表或列名，把它们作为属性参数传入：

```rust
#[belongs_to_many(
    table = "role_user",
    foreign_join_key = "member_id",
    related_join_key = "role_id",
)]
pub roles: BelongsToMany<Role>,
```

<a name="has-one-of-many"></a>
### 一对多中的单条

当一个模型拥有多条关联记录时，你往往需要方便地访问其中一条突出的记录，比如用户最近的一笔订单。在 `#[has_many]` 关联旁边再声明一个 `#[has_one(latest_of_many)]` 关联：

```rust
// src/models/user.rs
use laravel::model::{HasMany, HasOne, model};

use crate::models::Order;

#[model]
pub struct User {
    pub id: i64,
    // ...

    #[has_many]
    pub orders: HasMany<Order>,
    #[has_one(latest_of_many)]
    pub latest_order: HasOne<Option<Order>>,
}
```

`latest_of_many` 选择主键最大的订单，`oldest_of_many` 选择主键最小的订单。除非能保证每个用户都有订单，否则请把字段声明为 `HasOne<Option<Order>>`。

如果要按时间戳或其他列而不是主键排序，把该列传给 `latest_of_many` 或 `oldest_of_many`：

```rust
#[has_one(latest_of_many = Order::placed_at)]
pub latest_order: HasOne<Option<Order>>,
```

如果要按某列的最大值或最小值选择记录，例如用户按价格计算的最大订单，请使用 `of_many` 搭配 `max` 或 `min`：

```rust
#[has_one(of_many(Order::price, max))]
pub largest_order: HasOne<Option<Order>>,
```

当出现并列时，`max` 和 `latest_of_many` 取较大的主键，`min` 和 `oldest_of_many` 取较小的主键。排序列为 `NULL` 的行会被排除。`#[morph_one]` 和 `#[has_one_through]` 接受相同的选项，例如 `#[morph_one(Image::imageable, latest_of_many)]`。

一对多中的单条关联与其他 `#[has_one]` 一样，支持 `with`、`with_count` 和 `has_where`。条件只作用于被选中的那一条记录，因此下面的查询查找的是「最近一笔订单为待处理」的用户，而不是「存在任意待处理订单」的用户：

```rust
use crate::models::{Order, User};

let waiting = User::query()
    .has_where(User::latest_order, Order::status.eq("pending"))
    .with(User::latest_order)
    .get()
    .await?;
```

[约束预加载](#constraining-eager-loads)同样在记录被选中之后才生效：`User::latest_order.query(|orders| orders.filter(..))` 会先选出最新订单，只有它满足过滤条件时才加载。如果你想在「满足条件的记录中」取最新的一笔（例如最近一笔已支付订单），请在关联属性上声明 [`filter`](#filtered-relationships)，让过滤在选取之前执行。

<a name="has-many-through"></a>
### 远程一对一与远程一对多

远程关联通过一个中间模型访问较远的记录。例如，假设一个项目有多个环境，每个环境又有多个部署。虽然 `deployments` 并不直接引用 `projects`，项目仍然可以通过它的环境查询到所有部署：

```rust
// src/models/project.rs
use laravel::model::{HasMany, HasManyThrough, model};

use crate::models::{Deployment, Environment};

#[model]
pub struct Project {
    pub id: i64,
    pub name: String,

    #[has_many]
    pub environments: HasMany<Environment>,
    #[has_many_through(Project::environments, Environment::deployments)]
    pub deployments: HasManyThrough<Deployment>,
}
```

```rust
// src/models/environment.rs
use laravel::model::{HasMany, model};

use crate::models::Deployment;

#[model]
pub struct Environment {
    pub id: i64,
    pub project_id: i64,
    pub name: String,

    #[has_many]
    pub deployments: HasMany<Deployment>,
}
```

`#[has_many_through]` 引用两个已有的关联：先是父模型指向中间模型的关联，然后是中间模型指向目标模型的关联。两步都可以是 `#[has_one]`、`#[has_many]`、`#[morph_one]` 或 `#[morph_many]`（不包括[一对多中的单条](#has-one-of-many)关联）。由于键是从这两个关联继承的，远程关联属性不接受键相关选项。

当最多只有一条关联记录时，`#[has_one_through]` 遵循同样的模式，例如通过技师的车辆找到车主：

```rust
#[has_one]
pub car: HasOne<Option<Car>>,
#[has_one_through(Mechanic::car, Car::owner)]
pub car_owner: HasOneThrough<Option<Owner>>,
```

如果要在通过中间模型得到的多条记录中挑一条，例如项目在所有环境中的最新部署，请把 [`latest_of_many`](#has-one-of-many) 选项直接写在 `#[has_one_through]` 上，而不是把 `latest_of_many` 关联作为第二步：

```rust
#[has_one_through(
    Project::environments,
    Environment::deployments,
    latest_of_many,
)]
pub latest_deployment: HasOneThrough<Option<Deployment>>,
```

远程关联的查询和预加载与 `#[has_many]` 或 `#[has_one]` 一样：`project.deployments` 读取已加载的部署，`project.deployments()` 构建查询，`Project::deployments` 可用于 `with`、`has` 和 `with_count`。由于查询会连接中间表，你也可以按中间表的列筛选（例如只获取生产环境中的部署）：

```rust
let deployments = project
    .deployments()
    .filter(Environment::name.eq("production"))
    .get()
    .await?;
```

远程关联是只读的，因为它无法确定新的部署应该归属于哪个中间环境。请改为通过环境创建部署，例如 `create!(environment.deployments() { .. })`。通过 `project.deployments()` 创建会在插入任何数据之前失败，并返回一个指明 `Environment::deployments` 的错误。

<a name="filtered-relationships"></a>
### 带过滤条件的关联

有时你需要一个具名关联，只暴露关联记录的子集，例如用户已发布的文章或管理员角色。在未过滤的关联旁边，给关联属性传一个 `filter` 条件：

```rust
// src/models/user.rs
use laravel::model::{HasMany, model};

use crate::models::Post;

#[model]
pub struct User {
    pub id: i64,
    // ...

    #[has_many]
    pub posts: HasMany<Post>,
    #[has_many(filter = !Post::published_at.is_null())]
    pub published_posts: HasMany<Post>,
}
```

带过滤条件的关联与任何 `#[has_many]` 行为一致：`user.published_posts()`、`with`、`with_count`、`has`、`has_where` 和 `doesnt_have_where` 都会自动限定为匹配的记录。例如，下面的查询会取出至少有一篇已发布文章的用户，以及这些已发布的文章：

```rust
use crate::models::User;

let authors = User::query()
    .has(User::published_posts)
    .with(User::published_posts)
    .get()
    .await?;
```

`filter` 表达式使用与 `query().filter(...)` 相同的类型化列，因此列名和值类型都会在编译期校验。你可以用 `&` 组合条件，或调用[作用域](/rust/docs/models#scopes)，例如 `filter = Post::published()`。除 `#[morph_to]` 外，所有关联属性都支持 `filter`。

#### 筛选连接行列

在 `#[belongs_to_many]` 上，`filter` 还可以约束[连接行](#defining-join-row-models)上的列。例如，下面的关联只返回用户在 `role_user` 中的成员记录满足 `level = "admin"` 的角色：

```rust
#[belongs_to_many(filter = Membership::level.eq("admin"))]
pub admin_roles: BelongsToMany<Role, Membership>,
```

#### 通过带过滤条件的关联创建和更新

通过带过滤条件的关联创建记录时，Laravel 会自动填充所有用 `eq` 约束的列，使插入的行满足过滤条件：

```rust
use laravel::model::create;

// 自动把 `approved` 设为 `true`……
let comment = create!(post.approved_comments() { body: "Thanks!" }).await?;

// 自动把连接行上的 `level` 设为 `"admin"`……
user.admin_roles().attach(&role).await?;
```

像 `!Post::published_at.is_null()` 这样的非等值过滤不会被自动填充，所以通过 `user.published_posts()` 创建的文章仍然是草稿，除非你自己设置 `published_at`。

在带过滤条件的 `#[belongs_to_many]` 关联上，写入方法（`detach`、`sync`、`toggle` 和 `update_join_row`）只影响匹配过滤条件的连接行，不会动其他角色：

```rust
// 只替换用户的管理员角色，保留非管理员角色……
user.admin_roles().sync(&input.role_ids).await?;
```

由于每个用户对每个角色只有一条 `role_user` 记录，对用户已以其他级别持有的角色调用 `attach` 会违反唯一索引。要提升现有的成员身份，请通过未过滤的关联更新连接行：

```rust
use laravel::model::joined;

user.roles()
    .update_join_row(&role, joined!(Membership { level: "admin" }))
    .await?;
```

#### 将过滤与其他关联组合

你可以把 `filter` 与[一对多中的单条](#has-one-of-many)以及[远程关联](#has-many-through)组合使用：

```rust
// 选出最新一篇已发布的文章……
#[has_one(latest_of_many, filter = !Post::published_at.is_null())]
pub latest_published_post: HasOne<Option<Post>>,

// 只获取用户已发布文章上的评论……
#[has_many_through(User::published_posts, Post::comments)]
pub published_comments: HasManyThrough<Comment>,
```

通过带过滤条件的关联限定范围的[嵌套路由绑定](/rust/docs/models#nested-models)，同样只会解析匹配的记录。

<a name="querying-related-models"></a>
## 查询关联模型

以方法形式调用关联，会返回一个已经限定到该父模型的查询构建器。例如，`user.posts()` 返回限定为该用户文章的 `db::Builder<Post>`，支持所有[查询构建器](/rust/docs/queries)子句。下面的处理器返回当前登录用户的草稿，最新的在前：

```rust
use laravel::prelude::*;

use crate::models::{Post, User};

pub async fn drafts(
    Authenticated(user): Authenticated<User>,
) -> laravel::Result<Json<Vec<Post>>> {
    let drafts = user
        .posts()
        .filter(Post::published_at.is_null())
        .order_by(Post::created_at.desc())
        .get()
        .await?;

    Ok(Json(drafts))
}
```

统计和删除关联记录也遵循同样的方式：

```rust
let count = user.posts().count().await?;

user.posts().filter(Post::votes.lt(-10)).delete().await?;
```

由于 Laravel 会把每次 `filter` 调用包在自己的括号里，用 `|` 组合条件后结果仍然限定为该用户的文章：`user.posts().filter(Post::votes.gt(100) | Post::title.eq("Hello"))` 永远不会匹配到其他用户的文章。

在 `#[belongs_to_many]` 关联上，该方法返回 `model::ManyToMany`，它同时提供[连接表写入](#attaching-and-syncing-join-rows)和 `get()`、`count()` 之类的快捷方法。要链式追加 `filter` 或 `order_by` 等查询子句，请先调用 `query()`：

```rust
let post = Post::find_or_fail(1).await?;

let tags = post.tags().query().order_by(Tag::name).get().await?;
```

<a name="filtering-by-related-rows"></a>
## 按关联记录筛选

你可以使用 `has`、`has_where`、`doesnt_have` 和 `doesnt_have_where`，根据关联记录是否存在来筛选模型查询：

```rust
use crate::models::{Post, User};

let authors = User::query()
    .has(User::posts)
    .get()
    .await?;

let popular = User::query()
    .has_where(User::posts, Post::votes.gt(10))
    .get()
    .await?;

let lurkers = User::query()
    .doesnt_have(User::posts)
    .get()
    .await?;

let unrecognized = User::query()
    .doesnt_have_where(User::posts, Post::votes.gt(10))
    .get()
    .await?;
```

`User::posts.exists()` 生成与可组合的 `db::Condition` 相同的检查，让你可以用 `|`、`&`、`!` 组合它，或把它嵌套进 `has_where`。例如，下面这些查询分别查找「有文章或有 `@laravel.com` 邮箱」的用户，以及「至少有一篇带评论的文章」的用户：

```rust
let users = User::query()
    .filter(User::posts.exists() | User::email.ends_with("@laravel.com"))
    .get()
    .await?;

let commented = User::query()
    .has_where(User::posts, Post::comments.exists())
    .get()
    .await?;
```

`exists_where` 构建 `has_where` 的条件形式，方便你与 `|` 或其他过滤器组合。例如，下面的查询查找「有票数超过 10 的文章或有 `@laravel.com` 邮箱」的用户：

```rust
let users = User::query()
    .filter(
        User::posts.exists_where(Post::votes.gt(10))
            | User::email.ends_with("@laravel.com"),
    )
    .get()
    .await?;
```

<a name="filtering-by-the-number-of-related-rows"></a>
### 按关联记录数量筛选

当只检查「至少存在一条关联记录」不够用时（例如排行榜要列出有三篇及以上文章的作者），请使用 `User::posts.count()` 并与数字比较：

```rust
use crate::models::{Post, User};

let prolific = User::query()
    .filter(User::posts.count().ge(3))
    .get()
    .await?;
```

如果只想统计满足条件的关联记录，请使用 `count_where`。例如，下面的查询查找至少有三篇文章票数超过 10 的用户：

```rust
let popular = User::query()
    .filter(User::posts.count_where(Post::votes.gt(10)).ge(3))
    .get()
    .await?;
```

由于计数比较返回标准的 `db::Condition`，你可以用 `|` 组合它们，或把它们嵌套进 `has_where`。下面的查询分别查找「恰好有一篇文章或有 `@laravel.com` 邮箱」的用户，以及「有一篇文章至少带五条评论」的用户：

```rust
let users = User::query()
    .filter(User::posts.count().eq(1) | User::email.ends_with("@laravel.com"))
    .get()
    .await?;

let discussed = User::query()
    .has_where(User::posts, Post::comments.count().ge(5))
    .get()
    .await?;
```

你也可以把关联计数传给 `order_by`，按关联记录数量对模型排序。例如，下面的代码获取文章数量最多的十个用户：

```rust
let busiest = User::query()
    .order_by(User::posts.count().desc())
    .limit(10)
    .get()
    .await?;
```

关联计数支持整数形式的 `eq`、`ne`、`lt`、`le`、`gt`、`ge` 和 `between`。

<a name="eager-loading"></a>
## 预加载

假设你要列出 25 篇文章以及每篇的作者名。如果循环中逐个查询文章作者，会执行 26 次查询：一次查文章，每篇文章一次查作者。预加载可以把这减少到两次查询。把关联传给 `with`，就会为查询返回的每个模型加载该关联：

```rust
use crate::models::Post;

let posts = Post::query().with(Post::user).get().await?;

for post in &posts {
    println!("{} by {}", post.title, post.user.name);
}
```

Laravel 先执行 `posts` 查询，再执行一次查询获取所有被引用的用户，并填充每篇文章的 `user` 字段。要一次预加载多个关联，把它们作为元组传入（每个关联执行一次查询）：

```rust
let posts = Post::query()
    .with((Post::user, Post::comments))
    .get()
    .await?;
```

<a name="nested-eager-loading"></a>
### 嵌套预加载

要预加载关联模型自身的关联，可在关联描述符上链式调用 `with`。例如，下面的代码加载每个用户的文章，以及每篇文章的评论和标签：

```rust
use crate::models::{Post, User};

let users = User::query()
    .with(User::posts.with((Post::comments, Post::tags)))
    .get()
    .await?;
```

<a name="constraining-eager-loads"></a>
### 约束预加载

要在预加载时筛选、排序或限制获取的关联记录，给关联的 `query` 方法传一个闭包。例如，下面的代码加载每个用户最近的三篇已发布文章：

```rust
use crate::models::{Post, User};

let users = User::query()
    .with(User::posts.query(|posts| {
        posts
            .filter(!Post::published_at.is_null())
            .order_by(Post::published_at.desc())
            .limit(3)
    }))
    .get()
    .await?;
```

预加载中的 `limit` 和 `offset` 是按父记录而非全局生效的，所以每个用户最多得到三篇文章。限制预加载数量时务必带上 `order_by`，让选择结果确定。

`with` 和 `query` 可以任意顺序链式调用，约束也可以嵌套多层。例如，下面的代码加载每个用户最近的三篇已发布文章，并且只加载这些文章上已批准的评论：

```rust
use crate::models::{Comment, Post, User};

let users = User::query()
    .with(
        User::posts
            .query(|posts| {
                posts
                    .filter(!Post::published_at.is_null())
                    .order_by(Post::published_at.desc())
                    .limit(3)
            })
            .with(Post::comments.query(|comments| {
                comments.filter(Comment::approved.eq(true))
            })),
    )
    .get()
    .await?;
```

<a name="counting-related-rows"></a>
### 统计关联记录数量

如果只想获取关联记录的数量而不加载记录本身，可以在查询上调用 `with_count`，并通过关联字段上的 `count()` 读取结果：

```rust
use crate::models::Post;

let posts = Post::query().with_count(Post::comments).get().await?;

for post in &posts {
    println!("{} has {} comments", post.title, post.comments.count());
}
```

传入带约束的关联，可以只统计关联记录的子集。例如，下面的代码统计每篇文章已批准的评论数：

```rust
use crate::models::{Comment, Post};

let posts = Post::query()
    .with_count(Post::comments.query(|comments| {
        comments.filter(Comment::approved.eq(true))
    }))
    .get()
    .await?;
```

<a name="other-aggregate-functions"></a>
### 求和、极值、平均值与存在性

除了计数，Laravel 还能在不加载关联记录的情况下，对关联模型的列做求和、平均值、最小值和最大值计算。例如，作者目录可以用 `with_sum`、`with_max`、`with_min` 或 `with_avg` 获取每个用户的文章总票数和最近发布时间，再从关联字段上对应的方法读取值：

```rust
use laravel::time::Timestamp;

use crate::models::{Post, User};

let users = User::query()
    .with_sum(User::posts, Post::votes)
    .with_max(User::posts, Post::published_at)
    .get()
    .await?;

for user in &users {
    let votes: i64 = user.posts.sum(Post::votes);
    let latest: Option<Timestamp> = user.posts.max(Post::published_at);
}
```

返回类型取决于聚合函数和列类型：

| 方法 | 列 | 返回类型 |
| --- | --- | --- |
| `sum(column)` | 数值列 | 整数返回 `i64`，浮点数返回 `f64`，小数返回 `Decimal`（没有关联记录时为 `0`） |
| `avg(column)` | 数值列 | `Option<f64>` |
| `max(column)`、`min(column)` | 数字、文本、日期和时间 | 列内部类型对应的 `Option<T>` |

用 `with_exists` 检查是否存在关联记录，并通过 `exists()` 读取布尔值。与 `with_count` 一样，它接受单个关联或元组：

```rust
let users = User::query()
    .with_exists((User::posts, User::profile))
    .get()
    .await?;

let writers = users
    .iter()
    .filter(|user| user.posts.exists())
    .count();
```

带约束的关联适用于所有聚合方法，你也可以聚合[连接行列](#defining-join-row-models)，例如 `with_max(User::roles, Membership::expires_at)`。同一个关联字段可以同时保存多个已计算的聚合值（例如同时使用 `with_count(User::posts)` 和 `with_sum(User::posts, Post::votes)`）。

由于模型查询会填充模型的每一列，它们不提供 `select` 或 `add_select`。这些关联聚合方法已覆盖大多数汇总视图；如果需要任意自定义投影，请查询 [`db::table`](/rust/docs/queries#retrieving-rows) 并映射到派生 `db::FromRow` 的结构体。

<a name="loading-into-models-you-already-have"></a>
### 加载到已有模型

当你已经持有一个模型（例如通过[路由模型绑定](/rust/docs/models#route-model-binding)注入的模型）或一个模型 `Vec` 时，可以用 `with` 接受的任何关联或元组调用 `load`：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::{Post, User};

pub async fn show(mut user: User) -> laravel::Result<Page> {
    user.load(User::posts.with(Post::comments)).await?;

    Ok(inertia::render("Users/Show", props! { user }))
}
```

```rust
let mut users = User::all().await?;

users.load((User::posts, User::profile)).await?;
```

也可以用 `.query(..)` 约束 `load`，如[约束预加载](#constraining-eager-loads)所示：

```rust
user.load(User::posts.query(|posts| {
    posts
        .filter(Post::published_at.is_not_null())
        .order_by(Post::published_at.desc())
        .limit(5)
}))
.await?;
```

`load` 总是执行查询并替换之前已加载的值。当部分模型可能已经加载了某个关联时，请改用 `load_missing`。例如，某个辅助函数负责渲染文章及其作者，而有些调用方已经预加载了 `Post::user`，此时 `load_missing` 只查询缺失的作者，当每篇文章都已有作者时则完全跳过查询：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::Post;

pub async fn render_feed(mut posts: Vec<Post>) -> laravel::Result<Page> {
    posts.load_missing(Post::user).await?;

    Ok(inertia::render("Posts/Feed", props! { posts }))
}
```

嵌套关联也会在每一层跳过已加载的关联。下面的代码为尚未加载文章的用户加载文章，然后为所有缺少评论的文章加载评论，包括此前已经加载过的文章：

```rust
users.load_missing(User::posts.with(Post::comments)).await?;
```

#### 加载计数与聚合值

`load_count` 对已持有的模型统计关联记录，与查询上的 `with_count` 对应。`load_exists`、`load_sum`、`load_max`、`load_min` 和 `load_avg` 同样适用于单个模型和 `Vec` 切片。下面的处理器展示通过路由模型绑定得到的用户，并带上其文章数和总票数：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::{Post, User};

pub async fn show(mut user: User) -> laravel::Result<Page> {
    user.load_count(User::posts).await?;
    user.load_sum(User::posts, Post::votes).await?;

    Ok(inertia::render("Users/Show", props! { user }))
}
```

你也可以对已加载的关联字段调用这些加载方法，例如在加载用户的文章之后统计每篇文章的评论数：

```rust
user.load(User::posts).await?;
user.posts.load_count(Post::comments).await?;
```

通过 [`with_count`](#counting-related-rows) 得到的计数不会把关联本身标记为已加载，因此 `load_missing` 仍然会加载关联模型。传给 `load_missing` 的约束只作用于尚未加载该关联的模型；已经持有已加载记录的模型保持原样，除非你调用 `load`。

<a name="reading-loaded-relationships"></a>
### 读取已加载的关联

加载之后，关联字段会直接解引用到它的底层值（`BelongsTo<User>` 对应 `User`，`HasMany<Comment>` 对应 `&[Comment]`）：

```rust
let post = Post::query().with((Post::user, Post::comments)).find_or_fail(1).await?;

let author = &post.user.name;
let count = post.comments.len();

for comment in &post.comments {
    // ...
}
```

访问尚未加载的关联会 panic，并在消息中指明缺失的预加载：

```text
Post::comments isn't loaded; add `.with(Post::comments)` to the query
```

当某个关联可能已加载也可能没有时，用 `is_loaded()` 检查，或用 `try_loaded()` 安全读取，后者返回 `Option<&T>` 且不会 panic：

```rust
if post.user.is_loaded() {
    println!("Author: {}", post.user.name);
}

if let Some(comments) = post.comments.try_loaded() {
    println!("{} comments loaded", comments.len());
}
```

如果你加载了关联而不是调用 `with_count` 或 `with_exists`，`post.comments.count()` 和 `post.comments.exists()` 仍然可以通过检查已加载的记录工作。读取任何其他未被请求的聚合值（如 `sum`、`max`、`min` 或 `avg`）会 panic，并给出需要添加的准确调用，例如 ``add `.with_max(User::posts, Post::votes)` to the query``。

<a name="creating-related-models"></a>
## 创建和更新关联模型

要向已有父模型插入子记录，把父模型的关联查询传给 `create!`。Laravel 会自动填充外键（`post_id`）：

```rust
use laravel::model::create;
use laravel::prelude::*;

use crate::models::{Post, User};

pub async fn store(
    post: Post,
    Authenticated(user): Authenticated<User>,
) -> laravel::Result<Redirect> {
    create!(post.comments() { body: "First!", user: &user }).await?;

    Ok(Redirect::back())
}
```

关联创建也接受[填充结构体](/rust/docs/models#fill-structs)（`create!(post.comments() { ..input })`）或记录列表：

```rust
let comments = create!([
    post.comments() { body: "One", user: &user },
    post.comments() { body: "Two", user: &user },
])
.await?;
```

在 `#[belongs_to_many]` 关联上，`create!` 会同时插入新的关联模型和连接表中的链接行：

```rust
let tag = create!(post.tags() { name: "Rust" }).await?;
```

需要动态构建插入时，调用 `post.comments().create()` 获得预填充的创建构建器，或用 `create_many` 在一个事务中插入一组构建器或填充结构体：

```rust
let comment = post
    .comments()
    .create()
    .body("Nice post!")
    .user(&user)
    .await?;

let tags = post
    .tags()
    .create_many([
        Tag::create().name("Rust"),
        Tag::create().name("Laravel"),
    ])
    .await?;
```

你还可以在单次 `create!` 调用中，通过为关联字段嵌套结构体字面量，同时插入父模型和它的关联模型。所有插入在同一个事务中执行，并在内存中填充该关联：

```rust
let post = create!(Post {
    title: "Hello",
    user: User {
        name: "Abigail",
        email: "abigail@laravel.com",
        password: "secret",
    },
})
.await?;
```

要了解更多嵌套和批量创建的内容，请参阅[一起创建关联模型](/rust/docs/models#creating-related-models-together)。

要把 `#[belongs_to]` 关联改指向另一个父模型（例如把文章转给另一位作者），请在 `update!` 中赋值新的父模型：

```rust
use laravel::model::update;

update!(post { user: &user }).await?;
```

Laravel 会更新数据库中的 `user_id`，并刷新内存中的 `post.user`，你可以立即读取，无需再查一次。

<a name="attaching-and-syncing-join-rows"></a>
## 附加与同步连接行

与一对一/一对多关联把外键直接放在子表上不同，多对多关联把链接保存在中间连接表中（例如 `post_tag` 连接 `posts` 和 `tags`）。与其手动在连接表中插入和删除行，Laravel 在 `#[belongs_to_many]` 关联上直接提供了附加、解除、同步、切换和更新连接行的方法。

要为一个模型链接一条或多条关联记录，可以把模型、主键，或它们组成的数组、`Vec`、切片传给 `attach`：

```rust
post.tags().attach(&rust).await?;
post.tags().attach([&rust, &release]).await?;
post.tags().attach([1, 2]).await?;
```

如果只想从连接表中移除链接而不删除关联模型本身，请调用 `detach`。它接受与 `attach` 相同的参数，并返回被移除的连接行数量：

```rust
post.tags().detach(&release).await?;
post.tags().detach([1, 2]).await?;
```

当表单提交模型应拥有的完整关联记录集合时（例如编辑文章时选中的标签），请使用 `sync`。它会附加尚未链接的 ID，并解除列表中未出现的现有链接：

```rust
use laravel::prelude::*;

use crate::models::Post;

#[laravel::input]
#[validate(anyone)]
pub struct PostTags {
    pub tag_ids: Vec<i64>,
}

pub async fn update(post: Post, Valid(input): Valid<PostTags>) -> laravel::Result<Redirect> {
    post.tags().sync(&input.tag_ids).await?;

    Ok(Redirect::back())
}
```

如果要翻转一组记录的链接状态——已链接的解除，未链接的附加——请调用 `toggle`：

```rust
post.tags().toggle([&rust, &release]).await?;
```

`sync` 和 `toggle` 都返回 `model::SyncChanges` 结构体，列出 `attached`、`detached` 和 `updated` 键：

```rust
let changes = post.tags().sync([2, 3]).await?;

if !changes.attached.is_empty() {
    // 通知关注者新增了标签……
}
```

要在链接的同时设置连接行上的额外列，把每个模型或键与 `db::values!` 配对。`attach` 和 `toggle` 会在新插入的行上写入这些列，`sync` 则还会更新每个保留行上的对应列：

```rust
use laravel::db;

post.tags()
    .attach((&rust, db::values! { pinned: true }))
    .await?;

post.tags()
    .sync([
        (&release, db::values! { pinned: true }),
        (&rust, db::values! { pinned: false }),
    ])
    .await?;
```

要在不附加或解除任何记录的情况下更新现有连接行上的额外列，请调用 `update_join_row`：

```rust
post.tags()
    .update_join_row(&rust, db::values! { pinned: true })
    .await?;
```

若要随关联模型一起读回这些列，并让编译器检查列名和类型，请在[连接行](#defining-join-row-models)中描述它们。

<a name="defining-join-row-models"></a>
## 定义连接行模型

连接表往往不只保存两个外键。例如，用户的角色可能通过 `role_user` 上的 `expires_at` 列过期。要随关联模型一起读取额外的连接列，请定义一个用 `#[join_row]` 标注的结构体，为每一列声明一个字段：

```rust
// src/models/membership.rs
use laravel::model::join_row;
use laravel::time::Timestamp;

#[join_row(table = "role_user")]
pub struct Membership {
    pub level: String,
    pub expires_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}
```

只列出你关心的连接表列。按照约定，表名是结构体名称的蛇形形式（例如 `RoleUser` 对应 `role_user`）；用 `#[join_row(table = "..")]` 指定不同的表名。字段类型、`#[column("..")]`、`#[default]` 以及 `created_at` / `updated_at` 时间戳的行为都与模型字段一致，并且 `#[join_row]` 会自动派生 `Clone`、`Debug` 和 `Serialize`，使连接属性[序列化到 `join` 键下](#serializing-relationships)。

在模型上定义关联时，把连接行结构体作为第二个类型参数传给关联的两端（关联会自动从连接行继承表名）：

```rust
// src/models/user.rs
use laravel::model::{BelongsToMany, model};

use crate::models::{Membership, Role};

#[model]
pub struct User {
    pub id: i64,
    // ...

    #[belongs_to_many]
    pub roles: BelongsToMany<Role, Membership>,
}
```

```rust
// src/models/role.rs
#[model]
pub struct Role {
    pub id: i64,
    pub name: String,

    #[belongs_to_many]
    pub users: BelongsToMany<User, Membership>,
}
```

<a name="accessing-join-row-attributes"></a>
### 访问连接行属性

预加载会把 `user.roles` 的每一项填充为 `model::Joined<Role, Membership>`，它解引用到 `Role`，并在 `.join` 上暴露连接表属性：

```rust
pub async fn show(mut user: User) -> laravel::Result<Page> {
    user.load(User::roles).await?;

    let admin_until = user
        .roles
        .iter()
        .find(|role| role.name == "admin")
        .and_then(|role| role.join.expires_at);

    Ok(inertia::render("Users/Show", props! { user, admin_until }))
}
```

由于 `Joined<Role, Membership>` 解引用到 `Role`，角色字段和方法可以直接在它上面使用，`&Joined<Role, Membership>` 可以传给任何需要 `&Role` 的地方，关联写入方法也直接接受它：

```rust
let role = &user.roles[0];

println!("{} ({})", role.name, role.join.level);

audit_role(role); // 接受 `&Role`

user.roles().detach(role).await?;
```

<a name="querying-join-rows-directly"></a>
### 直接查询连接行

要在不把连接行填充到 `user` 上的情况下查询用户的角色及其连接行（例如分页一长串列表时），请在关联上调用 `joined()`，用 `query` 链式追加可选子句，最后以 `get`、`first`、`paginate`、`simple_paginate` 或 `cursor` 结束。例如，下面的查询按成员创建时间排序，每次分页返回 15 个角色，并把每个 `Role` 与它的 `Membership` 连接行配对返回：

```rust
let roles = user
    .roles()
    .joined()
    .query(|roles| roles.order_by(Membership::created_at.desc()))
    .paginate(15)
    .await?;
```

`find` 和 `find_or_fail` 按主键获取单个已附加的模型及其连接行，其中 `find` 在记录未链接时返回 `None`：

```rust
let expires_at = user
    .roles()
    .joined()
    .find(2)
    .await?
    .and_then(|role| role.join.expires_at);
```

直接调用 `user.roles().get()` 仍然返回不带连接行的普通 `Role` 模型。

<a name="filtering-by-join-row-columns"></a>
### 按连接行列筛选和排序

`#[join_row]` 会生成类型化的列常量（例如 `Membership::expires_at`），它们可用于任何涉及该连接表的查询：关联查询、约束预加载、`has_where`、`doesnt_have_where` 和 `with_count`。你可以在连接行结构体上直接定义可复用的查询作用域和实例方法：

```rust
use laravel::db::Condition;

impl Membership {
    /// 尚未过期的成员关系……
    pub fn current() -> Condition {
        Membership::expires_at.is_null() | Membership::expires_at.gt(laravel::now())
    }

    /// 该成员关系是否尚未过期……
    pub fn is_current(&self) -> bool {
        self.expires_at
            .is_none_or(|expires_at| expires_at > laravel::now().timestamp())
    }
}

// 加载用户的有效角色，最新的在前……
let user = User::query()
    .with(User::roles.query(|roles| {
        roles
            .filter(Membership::current())
            .order_by(Membership::created_at.desc())
    }))
    .find_or_fail(1)
    .await?;

// 查找拥有有效管理员角色的用户……
let admins = User::query()
    .has_where(User::roles, Role::name.eq("admin") & Membership::current())
    .get()
    .await?;

// 查找没有任何有效角色的用户……
let lapsed = User::query()
    .doesnt_have_where(User::roles, Membership::current())
    .get()
    .await?;
```

`user.roles` 加载后，`is_current` 可以让你在内存中过滤已过期的角色：

```rust
let expired: Vec<&str> = user
    .roles
    .iter()
    .filter(|role| !role.join.is_current())
    .map(|role| role.name.as_str())
    .collect();
```

要在不加载用户所有角色的情况下检查其是否拥有某个有效角色（例如在授权策略中），请过滤关联查询并调用 `exists`：

```rust
let is_admin = user
    .roles()
    .query()
    .filter(Role::name.eq("admin") & Membership::current())
    .exists()
    .await?;
```

`latest`、`oldest`、`pluck` 和 `value` 也接受连接行列：

```rust
let newest: Vec<String> = user
    .roles()
    .query()
    .latest(Membership::created_at)
    .pluck(Role::name)
    .await?;
```

<a name="writing-join-row-columns"></a>
### 写入连接行列

要在 `attach`、`sync`、`toggle` 或 `update_join_row` 中填充连接表列并享受编译期类型检查，请把每个关联模型与 `joined!` 配对。Rust 标准的字段简写在这里同样适用：

```rust
use laravel::model::joined;
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct GrantRole {
    pub level: String,
}

pub async fn grant(
    user: User,
    role: Role,
    Valid(GrantRole { level }): Valid<GrantRole>,
) -> laravel::Result<Redirect> {
    user.roles()
        .attach((
            &role,
            joined!(Membership {
                level,
                expires_at: laravel::now().plus(30.days()),
            }),
        ))
        .await?;

    Ok(Redirect::back())
}
```

#### 同步和更新连接行

向 `sync` 传入由键值对组成的数组，或向 `update_join_row` 传入关联模型和 `joined!` 值：

```rust
user.roles()
    .sync([
        (1, joined!(Membership { level: "owner", expires_at: None })),
        (
            2,
            joined!(Membership {
                level: "member",
                expires_at: laravel::now().plus(7.days()),
            }),
        ),
    ])
    .await?;

user.roles()
    .update_join_row(&role, joined!(Membership { expires_at: None }))
    .await?;
```

同步动态的角色列表并附带连接行值时，先把这些键值对收集到 `Vec` 中再传给 `sync`：

```rust
let memberships: Vec<_> = input
    .roles
    .into_iter()
    .map(|role| {
        (
            role.id,
            joined!(Membership {
                level: role.level,
                expires_at: role.expires_at,
            }),
        )
    })
    .collect();

user.roles().sync(memberships).await?;
```

#### 使用填充结构体做部分更新

对于 `PATCH` 表单这类部分更新，请定义一个以连接行为目标的[填充结构体](/rust/docs/models#fill-structs)，字段使用 [`Sometimes`](/rust/docs/models#updating-only-the-fields-a-request-sends)，并在 `joined!` 末尾展开 `..input`，让未提交的字段保留现有值：

```rust
use laravel::prelude::*;
use laravel::validation::Sometimes;

#[laravel::input(fills = Membership)]
#[validate(anyone)]
pub struct EditMembership {
    pub level: Sometimes<String>,
    pub expires_at: Sometimes<Option<Timestamp>>,
}

pub async fn update(
    user: User,
    role: Role,
    Valid(input): Valid<EditMembership>,
) -> laravel::Result<Redirect> {
    user.roles().update_join_row(&role, joined!(Membership { ..input })).await?;

    Ok(Redirect::back())
}
```

#### 动态构建连接行值

当要写入的连接列取决于运行时逻辑时，调用 `Membership::values()` 获得一个流式构建器，它带有列 setter 和 `.fill(input)`，可以传给任何接受 `joined!` 的地方：

```rust
let mut values = Membership::values().fill(input);

if role.name == "admin" {
    values = values.expires_at(laravel::now().plus(30.days()));
}

user.roles().update_join_row(&role, values).await?;
```

#### 在事务中创建并附加

要创建新角色并以连接行列原子地附加它，请把两次写入包进一个[事务](/rust/docs/database#transactions)：

```rust
use laravel::db;
use laravel::model::create;

let role = db::transaction(async |_| {
    let role = create!(Role { name: "Billing" }).await?;

    user.roles().attach((&role, joined!(Membership { level: "owner" }))).await?;

    Ok(role)
})
.await?;
```

<a name="polymorphic-relationships"></a>
## 多态关联

有时一个模型可以挂到多种父类型上，例如用户既评论博客文章也评论视频。多态关联无需创建多张 `comments` 表，而是把所有评论存放在一张表里，记录每个父模型的类型和键。

`comments` 表包含一个类型列和一个指向父模型的键列。表结构构建器的 `morphs` 辅助方法会添加这两列并为它们建立索引：

```rust
tx.schema()
    .create("comments", |table| {
        table.id();
        table.text("body");
        table.morphs("commentable");
        table.timestamps();
    })
    .await?;
```

`morphs("commentable")` 会添加字符串列 `commentable_type` 和大整数列 `commentable_id`。当父模型使用 UUID 或 ULID 键时，请使用 `uuid_morphs` 或 `ulid_morphs`；父模型可选时，使用带 `nullable_` 前缀的变体。

<a name="declaring-polymorphic-relationships"></a>
### 声明多态关联

首先，在一个用 `#[morph]` 标注的枚举中列出评论可以挂接的所有父模型，每个变体持有一个模型：

```rust
// src/models/comment.rs
use laravel::model::{MorphTo, MorphType, model, morph};
use laravel::time::Timestamp;

use crate::models::{Post, Video};

#[morph]
pub enum Commentable {
    Post(Post),
    Video(Video),
}

#[model]
pub struct Comment {
    pub id: i64,
    pub body: String,
    pub commentable_type: MorphType<Commentable>,
    pub commentable_id: i64,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,

    #[morph_to]
    pub commentable: MorphTo<Commentable>,
}
```

`#[morph_to]` 字段会读取以它命名的两个列（`commentable_type` 和 `commentable_id`）。如果父模型可选，请把这两列和关联（`MorphTo<Option<Commentable>>`）都包进 `Option`。

类型列保存每个模型的 morph 名称，默认是结构体名称的蛇形形式（`Post` 对应 `post`，`BlogPost` 对应 `blog_post`）。要自定义保存的名称（例如保留数据库中已有的值），请用 `#[model(morph = "..")]` 标注模型：

```rust
#[model(morph = "clip")]
pub struct Video {
    // ...
}
```

`#[morph]` 枚举定义了允许的父模型全集：`MorphType<Commentable>` 只会解码和写入枚举中列出的名称（`post` 和 `clip`），枚举中的所有模型必须共享相同的主键类型，且 morph 名称互不相同。如果之后重命名了模型结构体，请用 `#[model(morph = "..")]` 保留它原来的数据库标识。

接着，在每个父模型上声明反向关联，用 `#[morph_many]` 或 `#[morph_one]` 指向子模型的 `#[morph_to]` 描述符（拼写错误或未列出的父模型会在编译期失败）：

```rust
// src/models/post.rs
use laravel::model::{MorphMany, MorphOne, model};

use crate::models::{Comment, Image};

#[model]
pub struct Post {
    pub id: i64,
    pub title: String,

    #[morph_many(Comment::commentable)]
    pub comments: MorphMany<Comment>,
    #[morph_one(Image::imageable)]
    pub image: MorphOne<Option<Image>>,
}
```

`#[morph_many]` 和 `#[morph_one]` 对应 `#[has_many]` 和 `#[has_one]`，会自动按父模型的 morph 类型过滤，因此即使视频和文章的 ID 相同，视频的评论也绝不会出现在该文章下：

```rust
let post = Post::query()
    .with((Post::comments, Post::image))
    .find_or_fail(id)
    .await?;

let recent = post
    .comments()
    .order_by(Comment::created_at.desc())
    .limit(10)
    .get()
    .await?;
```

如果父键使用非默认列名，请传入 `local_key`：

```rust
#[morph_many(Comment::commentable, local_key = "uuid")]
pub comments: MorphMany<Comment>,
```

在 `#[morph_one]` 上，你还可以使用 [`latest_of_many`](#has-one-of-many) 和其他 `of_many` 选项来选取单条突出的记录：

```rust
#[morph_one(Image::imageable, latest_of_many)]
pub latest_image: MorphOne<Option<Image>>,
```

<a name="loading-polymorphic-relationships"></a>
### 加载多态关联

像加载 `#[belongs_to]` 一样，用 `with` 加载 `#[morph_to]` 关联。加载后的字段会解引用到 morph 枚举，因此你可以对它 `match`，分别处理每种父类型：

```rust
use crate::models::{Comment, Commentable};

pub async fn index() -> laravel::Result<Page> {
    let comments = Comment::query()
        .with(Comment::commentable)
        .order_by(Comment::created_at.desc())
        .limit(50)
        .get()
        .await?;

    for comment in &comments {
        let title = match &*comment.commentable {
            Commentable::Post(post) => post.title.as_str(),
            Commentable::Video(video) => video.name.as_str(),
        };
    }

    Ok(inertia::render("Comments/Index", props! { comments }))
}
```

如果评论指向已删除的父模型，加载非可选的 `MorphTo<Commentable>` 会失败；如果可能出现孤立记录，请使用 `MorphTo<Option<Commentable>>`。

要为各个父模型变体预加载它们特有的嵌套关联，请为每个目标模型链式调用 `morph_with`（属于 morph 枚举之外模型的关联会导致编译失败）。下面的例子加载所有评论及其父模型，为文章预加载 `user` 关联，为视频预加载 `channel` 和 `tags` 关联：

```rust
let comments = Comment::query()
    .with(
        Comment::commentable
            .morph_with(Post::user)
            .morph_with((Video::channel, Video::tags)),
    )
    .get()
    .await?;
```

你也可以用 `query::<T>` 为特定父类型自定义查询：

```rust
let comments = Comment::query()
    .with(
        Comment::commentable.query::<Post>(|posts| {
            posts.with(Post::user).with_count(Post::comments)
        }),
    )
    .get()
    .await?;
```

在已获取的模型上预加载时，`load` 和 `load_missing` 接受相同的描述符；`comment.commentable().first()` 则按需获取单条评论的父模型：

```rust
// 为现有集合预加载缺失的父模型（以及每篇文章的作者）……
comments
    .load_missing(Comment::commentable.morph_with(Post::user))
    .await?;

// 按需获取单条评论的父模型……
match comment.commentable().first().await? {
    Some(Commentable::Post(post)) => {
        // ...
    }
    Some(Commentable::Video(video)) => {
        // ...
    }
    None => {
        // 父模型已被删除，或 morph 列为空……
    }
}
```

由于 `#[morph_to]` 只指向一条记录，把它传给 `with_count` 会编译失败；请改用 `has`。

<a name="filtering-polymorphic-relationships"></a>
### 按关联指向的模型筛选

`has(Comment::commentable)` 匹配父模型存在的评论，`doesnt_have` 则匹配父模型缺失的评论。要按特定父类型的列筛选，请用 `of::<Post>()` 收窄关联范围。`has_where` 和 `doesnt_have_where` 都会把查询限制为属于该父类型的评论（视频上的评论会被排除）：

```rust
// 标题提到 Rust 的文章上的评论……
let about_rust = Comment::query()
    .has_where(Comment::commentable.of::<Post>(), Post::title.contains("Rust"))
    .get()
    .await?;

// 标题没有提到 Rust 的文章上的评论……
let other_posts = Comment::query()
    .doesnt_have_where(Comment::commentable.of::<Post>(), Post::title.contains("Rust"))
    .get()
    .await?;
```

要在一次查询中匹配多种父类型，请用 `|` 组合 `exists_where` 条件。下面的例子获取所有「标题包含 `"Rust"` 的文章」或「名称包含 `"Rust"` 的视频」上的评论：

```rust
let about_rust = Comment::query()
    .filter(
        Comment::commentable.of::<Post>().exists_where(Post::title.contains("Rust"))
            | Comment::commentable.of::<Video>().exists_where(Video::name.contains("Rust")),
    )
    .get()
    .await?;
```

要筛选属于某个具体模型实例的评论，请使用 `is(&post)`。它会同时匹配 `commentable_type` 和 `commentable_id`，避免与 ID 相同的视频发生冲突：

```rust
let comments = Comment::query().filter(Comment::commentable.is(&post)).get().await?;
```

调用 `post.comments()` 会从父模型一侧查询相同的记录。

如果只想按父类型筛选而不需要模型实例，请把类型列与 `MorphType::of` 比较：

```rust
// 属于视频的评论……
let video_comments = Comment::query()
    .filter(Comment::commentable_type.eq(MorphType::of::<Video>()))
    .get()
    .await?;

// 属于除文章以外任何父类型的评论……
let non_post_comments = Comment::query()
    .filter(Comment::commentable_type.ne(MorphType::of::<Post>()))
    .get()
    .await?;
```

<a name="writing-polymorphic-relationships"></a>
### 写入多态关联

通过父模型的关联创建评论，会自动填充类型列和 ID 列：

```rust
use laravel::model::create;

let comment = create!(post.comments() { body: "Great post!" }).await?;
```

你也可以在 `create!` 或 `update!` 中，把 morph 枚举中的任何模型直接赋给 `#[morph_to]` 字段：

```rust
use laravel::model::{create, update};

let mut comment = create!(Comment { body: "Great video!", commentable: &video }).await?;

update!(comment { commentable: &post }).await?;
```

Laravel 会立即用被赋值的模型填充 `comment.commentable`，读取它无需额外查询。

嵌套创建与 `#[has_many]` 一样：创建文章时内联创建评论，会同时填充 `post.comments` 和每条评论的 `commentable` 字段：

```rust
let post = create!(Post {
    title: "Hello",
    user: &user,
    comments: [Comment { body: "First!" }, Comment { body: "Second!" }],
})
.await?;
```

每条评论 `commentable` 字段里的 `Post` 不携带它自身已加载的关联，因此那里的 `post.comments` 处于未加载状态。[工厂的 `has` 调用](/rust/docs/factories#has-one-and-has-many)也会填充 `commentable`，而 `post.comments().create()` 只返回评论自身的列，直到你加载 `Comment::commentable`。

你也可以把 `create!` 构建器或[工厂](/rust/docs/factories#parents-in-a-definition)传给 `#[morph_to]` 字段，在同一个事务中先插入父模型：

```rust
// 在一个事务中同时插入新视频和评论……
let comment = create!(Comment {
    body: "First!",
    commentable: create!(Video { name: "Premiere" }),
})
.await?;

// 或者把评论工厂的父模型默认为一篇新文章……
#[factory(Comment)]
pub struct CommentFactory;

impl CommentFactory {
    fn definition(fake: &mut Faker) -> impl IntoCreate<Comment> {
        create!(Comment {
            body: fake.sentence(),
            commentable: Post::factory(),
        })
    }
}
```

<a name="many-to-many-polymorphic-relationships"></a>
### 多对多多态关联

标签是多对多多态关联的经典例子：文章和视频可以共享标签，每个标签也可以应用到多篇文章和多个视频。一张 `taggables` 连接表保存所有链接，用 `morphs("taggable")` 创建两个多态列（`taggable_type` 和 `taggable_id`）以及 `tag_id`：

```rust
tx.schema()
    .create("taggables", |table| {
        table.foreign_id("tag_id");
        table.morphs("taggable");
        table.timestamps();
    })
    .await?;
```

由于连接表没有可供 `#[morph_to]` 使用的独立模型，它的[连接行](#defining-join-row-models)用一个 `MorphKey<Taggable>` 字段，把 `taggable_type` 和 `taggable_id` 两列打包成单个 `(type, id)` 对：

```rust
// src/models/tag.rs
use laravel::model::{MorphKey, MorphedByMany, join_row, model, morph};
use laravel::time::Timestamp;

use crate::models::{Post, Video};

#[morph]
pub enum Taggable {
    Post(Post),
    Video(Video),
}

#[join_row(table = "taggables")]
pub struct Tagging {
    pub taggable: MorphKey<Taggable>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[model]
pub struct Tag {
    pub id: i64,
    pub name: String,

    #[morphed_by_many(Tagging::taggable)]
    pub posts: MorphedByMany<Post>,
    #[morphed_by_many(Tagging::taggable)]
    pub videos: MorphedByMany<Video>,
}
```

在每个可打标签的模型上，声明指向同一个 `MorphKey` 字段的 `#[morph_to_many]`：

```rust
// src/models/post.rs
use laravel::model::{MorphToMany, model};

use crate::models::{Tag, Tagging};

#[model]
pub struct Post {
    pub id: i64,
    pub title: String,

    #[morph_to_many(Tagging::taggable)]
    pub tags: MorphToMany<Tag, Tagging>,
}
```

关联从 `Tagging` 继承连接表名，并期望关联键列为 `tag_id`（可用 `#[morph_to_many]` 上的 `related_join_key` 或 `#[morphed_by_many]` 上的 `foreign_join_key` 覆盖）。在 `Tag` 上，为每种可打标签的模型类型各声明一个 `#[morphed_by_many]` 字段。

多对多多态关联支持与 [`#[belongs_to_many]`](#belongs-to-many) 相同的查询和写入方法，并自动按 `taggable_type` 限定每次查询和写入，因此同步视频的标签绝不会影响文章的标签：

```rust
use laravel::model::create;

post.tags().sync([rust.id, laravel.id]).await?;
video.tags().attach(&rust).await?;

let tag = create!(post.tags() { name: "Tutorial" }).await?;
```

由于 `Post::tags` 的字段类型中包含了 `Tagging`（`MorphToMany<Tag, Tagging>`），每个已加载的标签会在 `.join` 上暴露其连接表行，你可以从中读取时间戳、额外的连接列，或通过 `morph()` 和 `key()` 读取 morph 对：

```rust
let post = Post::query().with(Post::tags).find_or_fail(1).await?;

for tag in &post.tags {
    let name = &tag.name;
    let tagged_at = tag.join.created_at;
    let morph = tag.join.taggable.morph(); // MorphType<Taggable>（"post"）
    let id = tag.join.taggable.key();      // &i64（1）
}
```

如果在遍历标签时不需要读取连接表列，可以把 `Tagging` 从字段类型中去掉，写成 `MorphToMany<Tag>`（在 `Tag` 上则是 `MorphedByMany<Post>`）：

```rust
#[model]
pub struct Video {
    pub id: i64,
    pub name: String,

    #[morph_to_many(Tagging::taggable)]
    pub tags: MorphToMany<Tag>,
}
```

使用 `MorphToMany<Tag>` 时，遍历 `&video.tags` 得到的是不带 `.join` 的普通 `Tag` 模型。由于 `#[morph_to_many(Tagging::taggable)]` 属性仍然指向 `Tagging`，Laravel 仍会自动填充连接表时间戳，写入额外列时也仍然接受 [`joined!`](#writing-join-row-columns) 值。

<a name="serializing-relationships"></a>
## 序列化关联

当模型被序列化为 JSON 时（例如在 `Json` 响应或 Inertia props 中），已加载的关联会以字段名出现，未加载的关联会自动省略，因此响应只包含你明确加载的数据：

```rust
use laravel::prelude::*;

use crate::models::User;

pub async fn show(mut user: User) -> laravel::Result<Json<User>> {
    user.load(User::posts).await?;

    Ok(Json(user))
}
```

该处理器返回的 JSON 响应包含用户及其已加载的 `posts` 数组：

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

关联模型遵循与顶层模型相同的[序列化规则](/rust/docs/models#serializing-models)，因此关联模型上标记 `#[serde(skip)]` 或 `#[serde(skip_serializing)]` 的字段也会从响应中省略。如果模型指定了 `#[serde(rename_all = "camelCase")]`，关联键和聚合键也会遵循同样的大小写规则（例如 `blogPosts`、`blogPostsCount` 和 `blogPostsSumVotes`）。

#### 序列化聚合值

已加载的关联聚合值会与模型自身的列一起出现，带有 `_count`、`_exists`、`_sum_<column>` 和 `_max_<column>` 之类的后缀（例如 `posts_count`、`posts_sum_votes` 和 `posts_max_published_at`）：

```rust
let user = User::query()
    .with_count(User::posts)
    .find_or_fail(1)
    .await?;
```

```json
{
    "id": 1,
    "name": "Taylor",
    "posts_count": 1
}
```

#### 省略已加载的关联

若要序列化模型时不包含任何已加载的关联或聚合值，请调用 `without_relations()`，它返回只包含模型自身列的副本：

```rust
Ok(Json(user.without_relations()))
```

```json
{
    "id": 1,
    "name": "Taylor"
}
```

#### 序列化连接行

当关联包含[连接行](#defining-join-row-models)时，每个关联模型序列化后会把连接属性嵌套在 `join` 下：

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
                "expires_at": null,
                "created_at": "2026-11-10T09:00:00Z",
                "updated_at": "2026-11-10T09:00:00Z"
            }
        }
    ]
}
```

#### 序列化多态关联

已加载的 `#[morph_to]` 关联会直接序列化为它的底层模型，不带枚举包装标签；类型列（`commentable_type`）表明嵌套对象代表哪个模型：

```rust
use laravel::prelude::*;

use crate::models::Comment;

pub async fn show(mut comment: Comment) -> laravel::Result<Json<Comment>> {
    comment.load(Comment::commentable).await?;

    Ok(Json(comment))
}
```

对于属于某个 `Video` 的评论，该处理器返回：

```json
{
    "id": 4,
    "body": "Great video!",
    "commentable_type": "video",
    "commentable_id": 1,
    "commentable": {
        "id": 1,
        "name": "Intro"
    }
}
```

对于包含连接行的多对多多态关联（如 `MorphToMany<Tag, Tagging>`），连接行的 `MorphKey` 字段会序列化为一个包含 `type` 和 `id` 的对象：

```rust
pub async fn show(mut post: Post) -> laravel::Result<Json<Post>> {
    post.load(Post::tags).await?;

    Ok(Json(post))
}
```

```json
{
    "id": 1,
    "title": "Hello",
    "tags": [
        {
            "id": 1,
            "name": "Rust",
            "join": {
                "taggable": {
                    "type": "post",
                    "id": 1
                },
                "created_at": "2026-11-10T09:00:00Z",
                "updated_at": "2026-11-10T09:00:00Z"
            }
        }
    ]
}
```
