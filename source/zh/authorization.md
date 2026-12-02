# 授权

- [简介](#introduction)
- [编写策略](#writing-policies)
    - [策略响应](#denying-with-a-message)
    - [不涉及记录的能力](#abilities-without-a-record)
    - [访客](#guests)
    - [让管理员拥有全部权限](#before)
    - [异步检查](#asynchronous-checks)
- [检查能力](#checking-abilities)
    - [通过 Auth 或 Request 授权](#checking-the-current-user)
    - [传入更多实参](#passing-more-arguments)
    - [为表单授权](#authorizing-a-form)
    - [检查用户之外的类型](#checking-types-other-than-users)
- [向前端共享能力](#sharing-abilities-with-the-frontend)
    - [在视图中](#sharing-abilities-in-views)
    - [配合 Inertia](#sharing-abilities-with-inertia)
- [测试](#testing)

<a name="introduction"></a>
## 简介

[认证](/rust/docs/authentication)识别当前用户是谁，而授权则决定允许他们执行哪些操作。例如，在一个博客应用中，任何用户都可以阅读已发布的文章，但只有文章作者才能编辑或删除它。

Laravel 把授权规则组织为策略。每个策略是一个结构体，其方法为特定的模型或资源定义能力（例如 `update` 或 `delete`）。由于检查能力时传入的是策略方法本身，拼错名称或模型类型不匹配都会在编译期被发现：

```rust
user.authorize(PostPolicy::update, &post).await?;
```

<a name="writing-policies"></a>
## 编写策略

通过给 `impl` 块标注 `#[policy]` 来定义策略，通常标注在以模型命名的单元结构体上。每个方法先接收用户，然后接收模型（如果适用），并返回该操作是否被允许。

例如，假设每个 `Post` 模型都保存作者的 `user_id`。下面这个策略（放在 `src/policies/post.rs`，或直接与模型一起放在 `src/models/post.rs`）只允许作者更新或删除文章：

```rust
use laravel::auth::policy;

use crate::models::{Post, User};

pub struct PostPolicy;

#[policy]
impl PostPolicy {
    pub fn update(user: &User, post: &Post) -> bool {
        user.id == post.user_id
    }

    pub fn delete(user: &User, post: &Post) -> bool {
        user.id == post.user_id
    }
}
```

如果你把策略与模型一起放在 `src/models/post.rs`，请从 `src/models/mod.rs` 重新导出它：

```rust
// src/models/mod.rs
mod post;
mod user;

pub use post::{Post, PostFactory, PostPolicy};
pub use user::{User, UserFactory};
```

如果你更愿意把策略放在独立的 `src/policies` 目录中，请在 `src/lib.rs` 中声明 `policies` 模块（如[添加你自己的模块](/rust/docs/structure#adding-your-own-modules)所述），并从 `src/policies/mod.rs` 重新导出每个策略：

```rust
// src/lib.rs
pub mod policies;

// src/policies/mod.rs
mod post;

pub use post::PostPolicy;
```

请按能力所允许的操作命名每个方法。常用的名称有 `view_any`、`view`、`create`、`update`、`delete`、`restore` 和 `force_delete`，你也可以添加应用需要的任何能力。

由于 `#[policy]` 会把块中的每个函数都当作能力，请把共享的辅助函数放在另一个不带 `#[policy]` 的 `impl` 块中：

```rust
#[policy]
impl PostPolicy {
    pub fn update(user: &User, post: &Post) -> bool {
        Self::owns(user, post)
    }

    pub fn delete(user: &User, post: &Post) -> bool {
        Self::owns(user, post)
    }
}

impl PostPolicy {
    fn owns(user: &User, post: &Post) -> bool {
        user.id == post.user_id
    }
}
```

<a name="denying-with-a-message"></a>
### 策略响应

策略方法返回 `false` 时，会以 `403` 状态和默认消息 "This action is unauthorized." 拒绝该操作。若要返回自定义的拒绝消息，请使用 `Access::allow()` 和 `Access::deny(..)` 返回 `Access` 响应：

```rust
use laravel::auth::{Access, policy};

#[policy]
impl PostPolicy {
    pub fn update(user: &User, post: &Post) -> Access {
        if user.id == post.user_id {
            Access::allow()
        } else {
            Access::deny("You do not own this post.")
        }
    }
}
```

当你希望对未授权用户隐藏某条记录是否存在时（例如另一个团队的私有项目），请返回 `Access::deny_as_not_found()`，它会以 `404` 状态而不是 `403` 响应：

```rust
#[policy]
impl ProjectPolicy {
    pub fn view(user: &User, project: &Project) -> Access {
        if user.team_id == project.team_id {
            Access::allow()
        } else {
            Access::deny_as_not_found()
        }
    }
}
```

如果你需要完全不同的 HTTP 状态码，请调用 `Access::deny_with_status(..)`，它会以该状态码及其标准原因短语响应：

```rust
Access::deny_with_status(401)
```

<a name="abilities-without-a-record"></a>
### 不涉及记录的能力

有些能力还不涉及具体记录，例如创建文章。它们的方法只接收用户。下面这个能力允许用户在验证邮箱之后创建文章：

```rust
#[policy]
impl PostPolicy {
    pub fn create(user: &User) -> bool {
        user.email_verified_at.is_some()
    }

    // ...
}
```

不涉及特定模型的能力（例如查看管理后台仪表盘）应放在单独的策略中。例如，假设你的用户有一个 `is_admin` 列：

```rust
use laravel::auth::policy;

use crate::models::User;

pub struct AdminPolicy;

#[policy]
impl AdminPolicy {
    pub fn view_dashboard(user: &User) -> bool {
        user.is_admin
    }
}
```

<a name="guests"></a>
### 访客

默认情况下，接收 `&User` 的策略方法会自动拒绝访客，而不会执行。要显式处理访客，请接收 `Option<&User>`，未登录访客会得到 `None`。例如，假设文章有一个 `published` 列，任何人可以查看已发布的文章，而只有作者可以查看草稿：

```rust
#[policy]
impl PostPolicy {
    pub fn view(user: Option<&User>, post: &Post) -> bool {
        post.published || user.is_some_and(|user| user.id == post.user_id)
    }

    // ...
}
```

<a name="before"></a>
### 让管理员拥有全部权限

有时你可能有一些管理员，他们被允许执行策略覆盖的每个操作。与其在每个方法中检查 `is_admin`，不如添加一个 `before` 方法。它接收用户并返回 `Option<bool>`：

```rust
#[policy]
impl PostPolicy {
    fn before(user: &User) -> Option<bool> {
        user.is_admin.then_some(true)
    }

    // ...
}
```

`before` 方法会在策略中的每个其他方法之前自动执行：

- 返回 `Some(true)` 会立即授予权限，不再运行所请求的能力方法。
- 返回 `Some(false)` 会立即拒绝权限。
- 返回 `None` 会继续执行所请求的能力方法（例如 `update` 或 `delete`），由它自行决定。

由于 `before` 接收 `&User`，它会被未登录访客跳过，这样接收 `Option<&User>` 的访客可访问方法就能直接处理访客。

如果你的 `before` 检查需要知道正在评估哪个能力（例如允许管理员执行所有操作，但永久删除文章除外），请把方法名作为第二个 `&str` 参数接收：

```rust
#[policy]
impl PostPolicy {
    fn before(user: &User, ability: &str) -> Option<bool> {
        if ability == "force_delete" {
            return None;
        }

        user.is_admin.then_some(true)
    }

    // ...
}
```

<a name="asynchronous-checks"></a>
### 异步检查

当授权检查需要查询数据库时，请把策略方法设为 `async` 并返回 `laravel::Result`。例如，下面这个策略只允许作者在没有评论时删除文章：

```rust
use laravel::auth::{Access, policy};

use crate::models::{Comment, Post, User};

#[policy]
impl PostPolicy {
    pub async fn delete(user: &User, post: &Post) -> laravel::Result<Access> {
        if user.id != post.user_id {
            return Ok(Access::deny("You do not own this post."));
        }

        if Comment::query().filter(Comment::post_id.eq(post.id)).exists().await? {
            return Ok(Access::deny("You can't delete a post with comments."));
        }

        Ok(Access::allow())
    }

    // ...
}
```

如果异步策略方法返回 `Err`（例如数据库查询失败），Laravel 会让请求以 `500` 服务器错误失败，而不会把它当作授权拒绝。

<a name="checking-abilities"></a>
## 检查能力

策略定义好之后，在处理器中使用用户类型上的 `authorize` 或 `can` 检查能力，传入策略方法以及任何附加实参。

在处理器中，使用 `Authenticated<User>` 提取已登录用户，并通过[路由模型绑定](/rust/docs/models#route-model-binding)解析目标模型：

```rust
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::models::{Post, User};
use crate::policies::post::PostPolicy;

pub async fn edit(
    user: Authenticated<User>,
    post: Post,
) -> laravel::Result<Page> {
    user.authorize(PostPolicy::update, &post).await?;

    Ok(inertia::render("Posts/Edit", props! { "post" => &post }))
}

pub async fn show(
    user: Authenticated<User>,
    post: Post,
) -> laravel::Result<Page> {
    let can_delete = user.can(PostPolicy::delete, &post).await?;

    Ok(inertia::render("Posts/Show", props! { "post" => &post, "canDelete" => can_delete }))
}
```

被拒绝时 `authorize` 会返回错误，因此 `?` 会带着[配置的状态码和消息](#denying-with-a-message)中止处理器；而 `can` 返回 `bool`，你可以自行分支处理。

这两个方法都来自 [prelude](/rust/docs/prelude) 导入的 `Authorizable` trait，并且会为每个 `Authenticatable` 模型自动实现。

对于除用户之外不接收模型或任何附加实参的能力（例如 `PostPolicy::create`），请把 `()` 作为第二个实参：

```rust
pub async fn create(user: Authenticated<User>) -> laravel::Result<Page> {
    user.authorize(PostPolicy::create, ()).await?;

    Ok(inertia::render("Posts/Create", props! {}))
}
```

<a name="checking-the-current-user"></a>
### 通过 Auth 或 Request 授权

当路由既允许访客访问，也允许已登录用户访问时，请在 `Auth<User>` 或 `Request` 上调用 `can` 或 `authorize`：

```rust
use laravel::auth::Auth;
use laravel::inertia::Page;
use laravel::prelude::*;

use crate::models::{Post, User};
use crate::policies::post::PostPolicy;

pub async fn show(auth: Auth<User>, post: Post) -> laravel::Result<Page> {
    auth.authorize(PostPolicy::view, &post).await?;

    // ...
}

pub async fn create(request: Request) -> laravel::Result<Page> {
    request.authorize(PostPolicy::create, ()).await?;

    // ...
}
```

访客会从 `authorize` 收到 `403`，从 `can` 收到 `false`，除非策略方法接收 [`Option<&User>`](#guests)。

<a name="passing-more-arguments"></a>
### 传入更多实参

当决策依赖多个模型时，策略方法可以在用户之后接收最多三个附加实参。例如，假设只有当某个分类未锁定时，作者才能把文章移动到该 `Category`：

```rust
use laravel::auth::policy;

use crate::models::{Category, Post, User};

#[policy]
impl PostPolicy {
    pub fn move_to(user: &User, post: &Post, category: &Category) -> bool {
        user.id == post.user_id && !category.locked
    }

    // ...
}
```

请按方法中实参的顺序，以元组形式传入两个或三个实参：

```rust
user.authorize(PostPolicy::move_to, (&post, &category)).await?;
```

<a name="authorizing-a-form"></a>
### 为表单授权

[表单类型](/rust/docs/validation#authorizing-the-request)可以使用 `#[validate(authorize(..))]` 自动为传入的请求授权，因此处理器不必自己调用 `authorize`。当策略方法需要模型时（例如 `/posts/{post}` 路由上的 `Post`），请传入 `route("post")` 来解析该路由参数，并把模型传给策略：

```rust
use laravel::prelude::*;

use crate::models::Post;
use crate::policies::post::PostPolicy;

#[laravel::input]
#[validate(authorize(PostPolicy::update, route("post")))]
pub struct UpdatePost {
    #[validate(required, max_length(255))]
    title: String,
}

pub async fn update(post: Post, Valid(input): Valid<UpdatePost>) -> laravel::Result<Redirect> {
    // 只有有权更新文章的用户才能到这里，并且标题有效……

    Ok(Redirect::back())
}
```

`Valid<UpdatePost>` 会在验证输入之前，为当前用户检查 `PostPolicy::update`。无权更新文章的用户会收到拒绝响应，而不是验证错误。

对于不涉及记录的能力，请省略实参，例如 `#[validate(authorize(PostPolicy::create))]`。要按方法中的顺序列出多个记录，例如 `authorize(PostPolicy::move_to, route("post"), route("category"))`。

<a name="checking-types-other-than-users"></a>
### 检查用户之外的类型

策略也可以为用户之外的类型决定能力，例如一个团队，其订阅方案限制了可以拥有的项目数量。为该类型实现 `Authorizable`（使用空的 `impl`），并把这个类型作为策略的第一个参数：

```rust
use laravel::auth::{Authorizable, policy};

use crate::models::Team;

impl Authorizable for Team {}

pub struct ProjectPolicy;

#[policy]
impl ProjectPolicy {
    pub fn create(team: &Team) -> bool {
        team.projects_count < team.project_limit
    }
}
```

然后像检查用户一样检查团队，例如在 `/teams/{team}/projects` 路由的处理器中：

```rust
pub async fn store(team: Team) -> laravel::Result<Redirect> {
    team.authorize(ProjectPolicy::create, ()).await?;

    // ...
}
```

策略的每个方法都首先接收相同的类型。如果要同时为用户和团队检查能力，请分别为它们编写策略。

<a name="sharing-abilities-with-the-frontend"></a>
## 向前端共享能力

你的页面通常需要知道用户能做什么，以便对无权编辑的人隐藏**编辑**按钮。请在服务器端检查能力，并把结果传给你的视图或 Inertia 页面。

<a name="sharing-abilities-in-views"></a>
### 在视图中

对于服务端渲染的[视图](/rust/docs/views)，在处理器中评估能力，并通过 `data!` 传递它们：

```rust
use laravel::prelude::*;
use laravel::view::View;

use crate::models::{Post, User};
use crate::policies::post::PostPolicy;

pub async fn show(user: Authenticated<User>, post: Post) -> laravel::Result<View> {
    let can = data! {
        update => user.can(PostPolicy::update, &post).await?,
        delete => user.can(PostPolicy::delete, &post).await?,
    };

    Ok(view("posts.show", data! { post, can }))
}
```

然后在模板中根据这些布尔值分支：

```html
{% if can.update %}
    <a href="/posts/{{ post.id }}/edit">Edit</a>
{% endif %}
```

对于每个模板都需要的能力，请在中间件中使用 [`laravel::view::share`](/rust/docs/views#sharing-data-with-all-views) 为当前请求共享它们。

<a name="sharing-abilities-with-inertia"></a>
### 配合 Inertia

使用 [Inertia](/rust/docs/inertia) 时，把检查过的能力作为 props 传入：

```rust
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;
use serde_json::json;

use crate::models::{Post, User};
use crate::policies::post::PostPolicy;

pub async fn show(
    user: Authenticated<User>,
    post: Post,
) -> laravel::Result<Page> {
    let can = json!({
        "update": user.can(PostPolicy::update, &post).await?,
        "delete": user.can(PostPolicy::delete, &post).await?,
    });

    Ok(inertia::render("Posts/Show", props! { "post" => &post, "can" => can }))
}
```

对于每个页面都需要的能力，例如用户是否可以创建文章，请在 `src/http/middleware` 中从 Inertia 中间件的 [`share`](/rust/docs/inertia#shared-data) 方法返回它们：

```rust
use laravel::http::Request;
use laravel::inertia::{self, Props, props};
use serde_json::json;

use crate::models::User;
use crate::policies::post::PostPolicy;

impl inertia::Middleware for HandleInertiaRequests {
    async fn share(&self, request: &Request) -> laravel::Result<Props> {
        let user: Option<User> = request.user().await?;

        Ok(props! {
            auth => json!({
                "user": user,
                "permissions": {
                    "post": { "create": request.can(PostPolicy::create, ()).await? },
                },
            }),
        })
    }
}
```

隐藏按钮并不能保护端点，因此该操作的处理器仍然必须调用 `authorize`。

<a name="testing"></a>
## 测试

要测试处理器的授权，请用 [`acting_as`](/rust/docs/authentication#testing) 以不同用户身份发送请求，并检查每个响应：

```rust
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn only_the_author_may_update_a_post(app: Application) -> laravel::Result<()> {
    let author = create!(User {
        name: "Taylor",
        email: "taylor@laravel.com",
        password: "password",
    })
    .await?;

    let other = create!(User {
        name: "Abigail",
        email: "abigail@laravel.com",
        password: "password",
    })
    .await?;

    let post = create!(Post { user_id: author.id, title: "Hello", published: true }).await?;

    app.put(format!("/posts/{}", post.id))
        .acting_as(&other)
        .json(json!({ "title": "Goodbye" }))
        .await
        .assert_forbidden()
        .assert_json_path("message", "You do not own this post.");

    app.put(format!("/posts/{}", post.id))
        .acting_as(&author)
        .json(json!({ "title": "Goodbye" }))
        .await
        .assert_redirect();

    Ok(())
}
```

策略方法就是普通函数，因此单元测试也可以直接用测试中构建的记录调用它，例如 `PostPolicy::update(&user, &post)`。直接调用时 `before` 也会运行。
