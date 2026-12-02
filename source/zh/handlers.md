# 处理器

- [简介](#introduction)
- [编写处理器](#writing-handlers)
    - [基础处理器](#basic-handlers)
    - [处理器与路由](#handlers-and-routes)
- [处理器参数](#handler-arguments)
    - [当函数无法处理请求时](#when-a-function-cant-handle-requests)

<a name="introduction"></a>
## 简介

与其把所有请求处理逻辑都写成路由文件里的闭包，你可以把它们组织到处理器中。处理器就是一个处理请求的异步函数，相关的处理器放在同一个模块里。比如，一个 `posts` 模块可以保存列出、展示和创建博客文章的处理器。你的应用把这些模块放在 `src/http/handlers` 目录下。

<a name="writing-handlers"></a>
## 编写处理器

<a name="basic-handlers"></a>
### 基础处理器

处理器通过参数声明自己需要什么，并返回一个[响应](/rust/docs/responses)。例如，下面是 `src/http/handlers/posts.rs` 中的 `posts` 模块。它的 `index` 处理器列出所有文章，`show` 展示单篇文章，`store` 根据提交的表单创建一篇文章：

```rust
use laravel::inertia::{self, Page, props};
use laravel::model::create;
use laravel::prelude::*;

use crate::models::Post;

#[laravel::input(fills = Post)]
#[validate(authenticated)]
pub struct NewPost {
    #[validate(required, max_length(255))]
    pub title: String,
    #[validate(required)]
    pub body: String,
}

pub async fn index() -> laravel::Result<Page> {
    let posts = Post::all().await?;

    Ok(inertia::render("Posts/Index", props! { posts }))
}

pub async fn show(post: Post) -> Page {
    inertia::render("Posts/Show", props! { post })
}

pub async fn store(Valid(input): Valid<NewPost>) -> laravel::Result<Redirect> {
    let post = create!(Post { ..input }).await?;

    Ok(redirect!(show, &post))
}
```

每个处理器只接收它需要的参数，Laravel 会在请求到来时提供它们：

- `show` 接收[路由 URI 中指定的文章](/rust/docs/models#route-model-binding)，比如 `/posts/42` 对应 42 号文章。如果没有这个 ID 的文章，Laravel 会返回一个 `404` 页面，`show` 根本不会运行。
- `store` 接收经过[验证](/rust/docs/validation)的表单输入。如果输入无效，Laravel 会带着错误把用户送回表单。否则，`store` 创建文章并重定向到新文章的页面。

每个处理器返回 `laravel::Result`，所以它可以对任何错误使用 `?`。处理器返回错误时，Laravel 会[渲染](/rust/docs/errors)一个错误响应，比如错误页面。

编写好模块后，在 `src/http/handlers/mod.rs` 中声明它，这样路由文件就能使用其中的处理器：

```rust
pub mod posts;
```

<a name="handlers-and-routes"></a>
### 处理器与路由

编写好处理器后，在路由文件（比如 `src/routes/web.rs`）中让一条路由指向它。当请求匹配该路由的 URI 时，Laravel 会根据请求构建处理器参数，然后调用处理器：

```rust
use laravel::prelude::*;

use crate::http::handlers::posts;

pub fn routes(route: &mut Router) {
    route.get("/posts", posts::index);
    route.get("/posts/{post}", posts::show);
    route.post("/posts", posts::store);
}
```

由于每条路由都由它的处理器标识，链接到路由时就是指定它的处理器。例如，`route!(posts::show, &post)?` 返回该文章的 URL，比如 `http://example.com/posts/42`。想了解更多，请参阅路由指南中[链接到路由](/rust/docs/routing#routes-are-identified-by-their-handlers)一节。

有些处理器只应对特定用户开放，比如创建文章的处理器，只应有已登录用户访问。要在处理器运行前检查请求，可以给处理器的路由挂上[中间件](/rust/docs/middleware)。例如，`Authenticate` 会把访客重定向到你的登录页：

```rust
use laravel::auth::Authenticate;

route.post("/posts", posts::store).middleware(Authenticate);
```

许多模块拥有同一组处理器：`index`、`create`、`store`、`show`、`edit`、`update` 和 `destroy`，分别用于列出、创建、展示、修改和删除模型。与其逐个注册路由，你可以用 `resource!(posts)` 一次全部注册。想了解更多，请参阅路由指南中[资源路由](/rust/docs/routing#resource-routes)一节。

<a name="handler-arguments"></a>
## 处理器参数

处理器可以接收任意数量的参数。每个参数都是一个提取器：Laravel 在调用你的处理器之前从请求中构建出的类型。如果 Laravel 无法构建某个参数，它就会直接响应，不调用处理器。例如，文章不存在时返回 `404`，输入无效时重定向回表单。

以下是处理器最常用的参数：

| 参数 | 说明 |
| --- | --- |
| 模型，比如 `Post` | 由[路由参数](/rust/docs/models#route-model-binding)按同名参数查找到的模型。 |
| `Authenticated<User>` | [已登录用户](/rust/docs/authentication#retrieving-the-logged-in-user)。它会把访客重定向到你的登录页。 |
| `Auth<User>` | [认证](/rust/docs/authentication)状态，用于让用户登录和登出，也用于访客同样能看到的页面。 |
| `Valid<T>` | 请求的输入，已[验证](/rust/docs/validation)并解析为 `T`。 |
| `Query<T>` | [查询字符串](/rust/docs/requests#query-string-input)，解析为 `#[laravel::query]` 结构体 `T`。 |
| `Request` | [请求](/rust/docs/requests)，包含输入、通过 `request.session()` 获取的[会话](/rust/docs/session)，以及通过 `request.user()` 获取的已登录用户。 |
| `Session` | 请求的[会话](/rust/docs/session)，仅在 `web` 组的路由中可用。 |
| `Params<T>` | [路由参数](/rust/docs/routing#route-parameters)。 |
| `Inject<T>` | 容器中的[服务](/rust/docs/container)。 |
| `Section<T>` | 你自己的某个[配置节](/rust/docs/configuration#your-own-config-sections)。 |
| `Inertia` | 请求的 [Inertia](/rust/docs/inertia) 状态，用于设置 `inertia::render` 之外的页面选项。 |

`Valid<T>` 和 `Request` 都会读取请求体，而请求体只能读取一次。因此处理器只能接收它们中的一个，而且它必须是处理器的最后一个参数。例如，下面这个处理器更新已登录用户的资料。用户在前，验证后的表单在最后：

```rust
use laravel::model::update;
use laravel::prelude::*;

use crate::models::User;

#[laravel::input(fills = User)]
#[validate(authenticated)]
pub struct EditProfile {
    #[validate(required, max_length(255))]
    pub name: String,
}

pub async fn update(
    Authenticated(mut user): Authenticated<User>,
    Valid(input): Valid<EditProfile>,
) -> laravel::Result<Redirect> {
    update!(user { ..input }).await?;

    Ok(Redirect::back())
}
```

处理器也可以接收任何 Axum 提取器。不过，优先使用 Laravel 的 `Query<T>` 和 `Valid<T>`，而不是 Axum 的 `Query` 和 `Form` 提取器。输入无效时，Axum 的 `Query` 和 `Form` 会返回纯文本，并绕过应用的[错误处理](/rust/docs/errors)，用户永远看不到自己的错误。使用 Laravel 的 `Query<T>`、`Valid<T>` 和 `Request::parse`，表单在重定向后能拿回错误，JSON 客户端会收到结构化的 JSON 错误，查询结构体也能干净地丢弃无效的可选筛选条件。

<a name="when-a-function-cant-handle-requests"></a>
### 当函数无法处理请求时

如果路由的处理器接收了 Laravel 无法构建的参数，或者参数顺序不对，路由会编译失败，错误为 "this function can't handle requests"。常见原因是读取请求体的参数（比如 `Request`）被放在了其他参数之前。这个错误不会告诉你哪个参数有问题，所以给处理器加上 `#[debug_handler]` 来查明：

```rust
use laravel::prelude::*;
use laravel::routing::debug_handler;

#[debug_handler]
pub async fn update(request: Request, session: Session) -> Redirect {
    // 保存表单，然后重定向……
    todo!()
}
```

加上 `#[debug_handler]` 后，编译器会指向 `Request`，并说明它不能出现在最后一个参数之前。要修复处理器，把 `request` 移到 `session` 之后。你可以保留 `#[debug_handler]`，因为它只在编译期增加检查。
