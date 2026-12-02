# 数据库：模型工厂

- [简介](#introduction)
- [定义工厂](#defining-factories)
    - [工厂的位置](#where-factories-live)
    - [定义中的父模型](#parents-in-a-definition)
    - [工厂状态](#factory-states)
- [使用工厂创建模型](#creating-models-with-factories)
    - [覆盖列](#overriding-columns)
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

在测试应用或填充数据库时，你经常需要贴近真实的记录来开展工作，例如为授权测试准备一个用户和一篇文章，或者为本地演示准备五十个用户。在每个测试里逐一声明所有必需的列会带来大量样板代码，而且一旦新增一个必需列，就会让原本无关的测试失败。

模型工厂为每个模型定义合理的默认值，这样测试和填充器只需指定它们关心的列：

```rust
let user = User::factory().create().await?;

let posts = Post::factory()
    .count(3)
    .for_(Post::user, &user)
    .create()
    .await?;
```

新应用会在模型定义的正下方附带 `User` 模型的工厂：

```rust
// src/models/user.rs
use laravel::auth::{Authenticatable, RememberToken};
use laravel::hash::PasswordHash;
use laravel::model::{Faker, IntoCreate, create, factory, model};
use laravel::time::Timestamp;

#[model]
#[derive(Authenticatable)]
pub struct User {
    pub id: i64,
    pub name: String,
    pub email: String,
    pub email_verified_at: Option<Timestamp>,
    #[serde(skip)]
    pub password: PasswordHash,
    #[serde(skip)]
    pub remember_token: Option<RememberToken>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

#[factory(User)]
pub struct UserFactory;

impl UserFactory {
    fn definition(fake: &mut Faker) -> impl IntoCreate<User> {
        create!(User {
            name: fake.name(),
            email: fake.unique().email(),
            email_verified_at: laravel::now(),
            password: "password",
        })
    }

    pub fn unverified(self) -> Self {
        self.state(|user, _| user.email_verified_at(None::<Timestamp>))
    }
}
```

工厂是一个用 `#[factory(User)]` 标注的单元结构体，它会在模型上生成 `User::factory()`。它的 `definition` 方法接收一个 `Faker` 实例，用于生成[假数据](#fake-data)，并以 [`create!`](/rust/docs/models#creating-models) 表达式的形式返回默认属性。工厂上的其他方法用于定义可复用的[状态](#factory-states)。

由于 `User::factory().create()` 产生的创建构建器与 `create!(User { .. })` 相同，模型钩子、事件以及[嵌套创建](/rust/docs/models#creating-related-models-together)都会自动运行。每次 `create()` 调用都在单个事务中执行，因此父记录和子记录会一起提交或一起回滚。

<a name="defining-factories"></a>
## 定义工厂

<a name="where-factories-live"></a>
### 工厂的位置

把每个模型的工厂直接定义在它的模型结构体下方（就像 `User` 那样），并从 `src/models/mod.rs` 中重新导出：

```rust
// src/models/mod.rs
mod post;
mod user;

pub use post::{Post, PostFactory};
pub use user::{User, UserFactory};
```

把工厂放在模型旁边意味着，当你新增一个必需列时，指向工厂的编译错误就出现在同一个文件里。

调用 `User::factory()` 的代码只需导入 `User`；而导出 `UserFactory` 则让辅助函数和填充器可以直接引用工厂类型。

<a name="parents-in-a-definition"></a>
### 定义中的父模型

与任何 `create!` 调用一样，工厂定义必须提供所有没有数据库默认值的必需列，从而确保工厂在编译期与表结构保持同步。对于 `#[belongs_to]` 关联，你可以指定另一个工厂，让每篇创建出来的文章自动拥有自己的作者：

```rust
// src/models/post.rs
use laravel::model::{Faker, IntoCreate, create, factory};

use crate::models::User;

#[factory(Post)]
pub struct PostFactory;

impl PostFactory {
    fn definition(fake: &mut Faker) -> impl IntoCreate<Post> {
        create!(Post {
            user: User::factory(),
            title: fake.sentence(),
            body: fake.paragraph(),
        })
    }
}
```

父用户会与文章在同一个事务中一起插入。只要调用方通过覆盖、[`for_`](#belongs-to) 或 [`has`](#has-one-and-has-many) 提供了已有的用户，Laravel 就会完全跳过定义中的 `User::factory()`。

[`#[morph_to]`](/rust/docs/model-relationships#polymorphic-relationships) 关联同样接受工厂，因此评论的定义可以写成 `commentable: Post::factory()`，而像 `create!(Comment::factory() { commentable: &video })` 这样的覆盖则改为把评论挂到视频上。

<a name="factory-states"></a>
### 工厂状态

工厂状态让你可以为模型的默认属性定义可复用的修改，例如已发布的文章或被停用的用户。每个状态都写成一个返回 `Self` 的方法，在方法中调用 `self.state(...)`，并传入一个接收创建构建器和 `Faker` 的闭包：

```rust
// src/models/post.rs
use laravel::time::ToSpan;

impl PostFactory {
    pub fn published(self) -> Self {
        self.state(|post, _| post.published_at(laravel::now()))
    }

    pub fn scheduled(self) -> Self {
        self.state(|post, fake| post.published_at(fake.future(1.week())))
    }
}
```

状态会在 `definition` 之后按链式调用的顺序运行，后面的状态会覆盖前面为同一列设置的值。由于闭包会为每一行创建执行一次，请按值捕获状态参数，再以引用把它传给列设置方法：

```rust
impl PostFactory {
    pub fn titled(self, title: impl Into<String>) -> Self {
        let title = title.into();
        self.state(move |post, _| post.title(&title))
    }
}
```

如果只是在测试中做一次性调整，可以直接内联调用 `state`：

```rust
let post = Post::factory()
    .state(|post, _| post.title("Draft"))
    .create()
    .await?;
```

<a name="creating-models-with-factories"></a>
## 使用工厂创建模型

调用 `create()` 并 await 它，即可插入一个模型并返回该模型；或者在 `create()` 之前链式调用 `count(n)`，插入多条记录并返回一个 `Vec`：

```rust
use app::models::User;

let user = User::factory().create().await?;

let users = User::factory()
    .unverified()
    .count(3)
    .create()
    .await?;
```

请始终在 `count` 之前调用自定义的工厂状态方法。调用 `count` 会把构建器转换为 `Many<User>`，它支持 `state`、`sequence` 和关联辅助方法，但不支持定义在 `UserFactory` 上的自定义方法（因此 `User::factory().count(3).unverified()` 无法通过编译）。

每条创建的记录都会触发模型钩子和 `Created` 事件。如果希望在创建模型时抑制事件，请链式调用 `quietly()`：

```rust
let users = User::factory().count(50).create().quietly().await?;
```

> [!NOTE]
> 在[数据库填充器](/rust/docs/seeding#muting-model-events)中运行工厂时，可以用 `#[seeder(without_events)]` 为整个填充器静默模型事件，而不必在每次调用上链式添加 `quietly()`。

<a name="overriding-columns"></a>
### 覆盖列

要在创建记录时覆盖特定属性，请把工厂传给 `create!`。列名和值类型仍会在编译期检查：

```rust
use laravel::model::create;

let taylor = create!(User::factory() {
    name: "Taylor",
    email: "taylor@laravel.com",
})
.await?;
```

你也可以直接在 `create()` 之后链式调用列设置方法，这与工厂状态搭配起来很自然：

```rust
let abigail = User::factory()
    .unverified()
    .create()
    .name("Abigail")
    .await?;
```

你可以把属性覆盖与 [`has`](#has-one-and-has-many) 结合使用，同时创建关联模型：

```rust
let user = create!(User::factory() { name: "Taylor" })
    .has(User::posts, Post::factory().count(3))
    .await?;
```

要创建多条具有不同覆盖值的记录，请向 `create!` 传入一个列表：

```rust
let users = create!([
    User::factory() { name: "Taylor" },
    User::factory() { name: "Abigail" },
])
.await?;
```

<a name="sequences"></a>
### 序列

当某个属性需要在生成的记录之间变化时，请使用 `sequence`。闭包会接收创建构建器、`Faker` 以及从 0 开始的行索引。例如，下面的代码创建十个用户，并让每隔一个用户处于已验证状态：

```rust
let users = User::factory()
    .count(10)
    .sequence(|user, _, index| {
        user.email_verified_at((index % 2 == 0).then(laravel::now))
    })
    .create()
    .await?;
```

<a name="factory-relationships"></a>
## 工厂关联

<a name="has-one-and-has-many"></a>
### 一对一与一对多

通过 `#[has_one]` 或 `#[has_many]` 关联，可以用 `has` 为每条父记录创建关联的子模型：

```rust
let user = User::factory()
    .has(User::posts, Post::factory().published().count(3))
    .create()
    .await?;

assert_eq!(user.posts.len(), 3);
```

Laravel 会把每个子模型的外键设置为新父记录的 ID，并自动在返回的模型上填充该关联，因此 `user.posts` 中就是这三篇文章，每篇文章的 `user` 也就是新用户，无需额外查询。通过 `#[morph_one]` 或 `#[morph_many]` 创建的子模型还会自动填充它们的 `#[morph_to]` 字段。你可以嵌套 `has` 调用，并结合 `count` 构建多层树：

```rust
let users = User::factory()
    .count(5)
    .has(
        User::posts,
        Post::factory()
            .count(3)
            .has(Post::comments, Comment::factory().count(2)),
    )
    .create()
    .await?;
```

这会在一个事务中创建 5 个用户、15 篇文章和 30 条评论。传入错误模型类型的工厂（例如 `has(User::posts, Comment::factory())`）无法通过编译。

由于 [`#[has_one]`](/rust/docs/model-relationships#has-one-and-has-many) 关联只持有一条记录（例如 `profile: HasOne<Option<Profile>>`），请传入不带 `count` 的单个工厂：

```rust
let user = User::factory()
    .has(User::profile, Profile::factory())
    .create()
    .await?;
```

<a name="belongs-to"></a>
### 从属关联

通过 `#[belongs_to]` 关联，可以用 `for_` 把创建的模型关联到同一个父记录上。它既接受已有的模型，也接受另一个工厂：

```rust
let user = User::factory().create().await?;

let posts = Post::factory()
    .count(3)
    .for_(Post::user, &user)
    .create()
    .await?;

let posts = Post::factory()
    .count(3)
    .for_(Post::user, User::factory().unverified())
    .create()
    .await?;
```

第一次调用把三篇文章都关联到 `user`。第二次调用创建一个未验证的用户，并把三篇文章都分配给该用户。两种情况都会跳过定义中默认的 `user: User::factory()`，因此不会创建多余的用户。

`for_` 也支持 [`#[morph_to]`](/rust/docs/model-relationships#polymorphic-relationships) 关联，可以传入多态枚举中列出的任意目标模型或工厂：

```rust
let comments = Comment::factory()
    .count(3)
    .for_(Comment::commentable, &video)
    .create()
    .await?;

let comments = Comment::factory()
    .count(3)
    .for_(Comment::commentable, Post::factory())
    .create()
    .await?;
```

第一个参数必须是模型上的 `#[belongs_to]` 或 `#[morph_to]` 关联描述符（例如 `Post::user`），传入 `create!` 表达式而不是模型或工厂将无法通过编译。如果模型对同一目标类型有多个关联，例如分类的 `parent` 和 `children`，传入错误的方向（`Category::children`）会 panic，并在消息中指出该如何修正。

<a name="belongs-to-many"></a>
### 多对多从属关联

在 `#[belongs_to_many]` 关联上调用 `has` 时，它会创建新的关联模型并通过连接表附加它们，或者直接附加已有的模型：

```rust
let post = Post::factory()
    .has(Post::tags, Tag::factory().count(3))
    .create()
    .await?;

let tags = Tag::factory().count(3).create().await?;

let posts = Post::factory()
    .count(5)
    .has(Post::tags, &tags)
    .create()
    .await?;
```

第二次调用把同样的三个标签附加到全部五篇文章上，并且每个返回的文章都会填充 `post.tags`。与 [`attach`](/rust/docs/model-relationships#attaching-and-syncing-join-rows) 一样，`has` 接受单个模型、数组、`Vec` 或切片，可以按值或按引用传入。要填充连接表上的额外列，请传入一个包含关联模型和 [`db::values!`](/rust/docs/queries#inserts) 的元组：

```rust
use laravel::db;

let post = Post::factory()
    .has(Post::tags, (Tag::factory().count(2), db::values! { pinned: true }))
    .create()
    .await?;
```

如果连接列取决于每个被附加模型的位置，请改为传入一个接收从 0 开始索引的闭包：

```rust
let post = Post::factory()
    .has(
        Post::tags,
        (&tags, |index: usize| db::values! { pinned: index == 0 }),
    )
    .create()
    .await?;
```

对于用[类型化连接行](/rust/docs/model-relationships#defining-join-row-models)声明的关联（例如 `BelongsToMany<Role, Membership>`），请使用 `joined!` 传入连接属性：

```rust
use laravel::model::joined;

let user = User::factory()
    .has(
        User::roles,
        (Role::factory(), joined!(Membership { level: "owner" })),
    )
    .create()
    .await?;
```

由于工厂在插入类型化连接行之后不会重新查询它们，请在读取连接行字段之前调用 `load(User::roles)`。

`has` 也适用于 [`#[morph_to_many]` 和 `#[morphed_by_many]`](/rust/docs/model-relationships#many-to-many-polymorphic-relationships) 关联，并会填充每个连接行上的类型列。用连接行声明的关联（例如 `MorphToMany<Tag, Tagging>`）不会自动填充创建出来的标签，因此请在读取它们之前调用 `load(Post::tags)`。

<a name="recycling-models"></a>
### 复用模型

当一条评论同时引用一篇文章和一个用户，而这篇文章也引用一个用户时，`Comment::factory().create()` 通常会创建两个不同的用户。`recycle` 会在整棵创建树的每个工厂中复用已有的模型（包括嵌套的父与子），只要那里原本会创建该类型的模型：

```rust
let user = User::factory().create().await?;

let comments = Comment::factory()
    .count(3)
    .recycle(&user)
    .create()
    .await?;
```

现在每条评论和每篇文章都关联到 `user`。`recycle` 也会作用到传给 `for_` 的工厂，因此 `Comment::factory().for_(Comment::post, Post::factory()).recycle(&user)` 会为 `user` 创建一篇文章。你也可以传入 `&users` 这样的切片，为每个父记录随机挑选一个模型。

你也可以在 `create!` 覆盖上调用 `recycle`：

```rust
let comment = create!(Comment::factory() { body: "Thanks!" })
    .recycle(&user)
    .await?;
```

<a name="after-creating-callbacks"></a>
## 创建后回调

当创建一行除了列或直接关联之外还需要额外工作时，请使用 `after_creating`，在工厂的事务内为每个创建的模型运行一个异步闭包。例如，下面的 `admin` 状态会查找或创建一个共享的 `"admin"` 角色，并把它附加到每个通过 `User::factory().admin()` 创建的用户上：

```rust
// src/models/user.rs
use crate::models::Role;

impl UserFactory {
    pub fn admin(self) -> Self {
        self.after_creating(|user| async move {
            let role = Role::first_or_create(
                Role::name.eq("admin"),
                create!(Role { name: "admin" }),
            )
            .await?;

            user.roles().attach(&role).await?;

            Ok(())
        })
    }
}
```

闭包收到的每个模型都已加载由工厂创建的关联。如果回调返回错误，整个事务会回滚，错误会返回给调用方。

<a name="inserting-many-rows"></a>
## 插入多行

当你需要填充数千行、又不需要以已填充的模型实例返回时，请调用 `insert()` 而不是 `create()`。它使用批量多行 `INSERT` 语句写入行，并返回 `()`：

```rust
let users = User::factory().count(10).create().await?;
let posts = Post::factory().count(50).recycle(&users).create().await?;

Comment::factory()
    .count(10_000)
    .recycle(&users)
    .recycle(&posts)
    .insert()
    .await?;
```

`insert` 会自动设置时间戳，但会跳过模型钩子、事件和 `after_creating` 回调。由于它无法创建嵌套的父记录，请通过 `recycle`、`for_` 或在状态中显式指定外键来提供已有的父记录；否则该调用会在执行前返回错误。

<a name="fake-data"></a>
## 假数据

工厂定义、状态和序列都会收到一个 `Faker` 实例，它会在每次运行时生成贴近真实的随机值：

| 方法 | 返回值 |
| --- | --- |
| `name()`, `first_name()`, `last_name()`, `user_name()` | 人名，或人名的一部分 |
| `email()` | 位于 `example.com`、`example.org` 或 `example.net` 的地址，这些地址无法接收邮件 |
| `word()`, `words(5)`, `slug()`, `sentence()`, `paragraph()`, `paragraphs(3)` | Lorem ipsum 文本和用连字符连接的 slug |
| `number(1..=100)`, `decimal(1..=999, 2)`, `float(0.0..=5.0)` | 该范围内的整数、`Decimal` 或 `f64` |
| `boolean(25)` | 有 25% 的概率为 `true` |
| `pick(&["draft", "review", "live"])` | 其中的一项 |
| `past(30.days())`, `future(1.week())`, `between(start, end)` | 位于某个时间之前、之后或之间的 `Timestamp` |
| `past_date(30.days())`, `future_date(1.year())`, `date_between(start, end)` | 位于某个日历日期之前、之后或之间的 `Date` |
| `company()`, `street_address()`, `city()`, `state()`, `postal_code()`, `country()`, `country_code()`, `phone_number()` | 通讯录数据 |
| `url()`, `ipv4()`, `ipv6()` | 保留给示例和文档使用的 Web 与网络地址 |
| `uuid()`, `ulid()`, `alphanumeric(10)` | 标识符 |

<a name="unique-values"></a>
### 唯一值

对于带唯一索引的列（例如 `email`），请在 `Faker` 上链式调用 `unique()`，让生成的值在当前运行的应用中不会重复：

```rust
create!(User {
    name: fake.name(),
    email: fake.unique().email(),
    password: "password",
})
```

当生成的值连续多次重复时，`unique()` 会追加一个数字，例如 `ayla.hirthe.2@example.net`，因此它永远不会耗尽。`unique().number(..)` 和 `unique().alphanumeric(..)` 无法追加后缀，在取值范围快要耗尽时会 panic。请注意，`unique()` 只跟踪内存中生成的值，不跟踪数据库表中已存在的行。

<a name="passwords"></a>
### 密码

当工厂把明文字符串赋给 `PasswordHash` 列时（例如 `password: "password"`），Laravel 会按应用缓存 bcrypt 哈希，因此创建 1,000 个测试用户只会计算一次哈希，而不是 1,000 次。在工厂之外调用 `create!` 则始终会计算新的哈希。

<a name="repeatable-values"></a>
### 可重复的值

当某个测试因为一个假值而失败时，你希望下次运行时仍然在这个值上失败。标有 `#[laravel::test]` 的测试会用测试名称作为应用 faker 的种子，因此同一个测试每次运行都会得到相同的假值。

如果你希望在测试之外获得可重复的值，例如在构建演示数据库的填充器中，请用自定义的种子调用 `Faker::seed`：

```rust
use laravel::model::Faker;

Faker::seed(42);
```

<a name="testing-with-factories"></a>
## 使用工厂进行测试

在测试中，可以用工厂来准备数据库状态、发送请求，并用 [`assert_model_exists`、`assert_model_missing` 以及其他数据库断言](/rust/docs/testing#database-assertions)验证结果：

```rust
// tests/posts.rs
use laravel::testing::prelude::*;

use app::models::{Post, User};

#[laravel::test]
async fn users_can_delete_their_posts(app: Application) -> laravel::Result<()> {
    let user = User::factory().create().await?;
    let post = Post::factory().for_(Post::user, &user).create().await?;

    app.delete(&format!("/posts/{}", post.id))
        .acting_as(&user)
        .await
        .assert_redirect();

    app.assert_model_missing(&post).await;

    Ok(())
}
```

由于假值在每次测试运行时都会变化，请针对测试中显式设置的值做断言，或者从返回的工厂模型中读取这些值（例如 `user.email`）。
