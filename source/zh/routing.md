# 路由

- [基础路由](#basic-routing)
    - [默认路由文件](#the-default-route-files)
    - [可用的路由方法](#available-router-methods)
    - [重定向路由](#redirect-routes)
    - [视图与 Inertia 路由](#view-and-inertia-routes)
    - [列出你的路由](#listing-your-routes)
- [路由参数](#route-parameters)
    - [可选参数](#optional-parameters)
    - [限制参数取值](#restricting-parameter-values)
    - [路由参数中的模型](#records-in-route-parameters)
- [链接到路由](#routes-are-identified-by-their-handlers)
- [路由组](#route-groups)
    - [前缀](#prefixes)
    - [中间件](#middleware)
    - [域名路由](#domain-routing)
    - [Head 元数据](#head-metadata)
- [资源路由](#resource-routes)
    - [只注册部分动作](#partial-resources)
    - [在父模块中嵌套资源](#nested-resources)
    - [把资源标记为单个](#single-resources)
    - [为部分动作添加中间件](#resource-middleware)
- [兜底路由](#fallback-routes)
- [表单方法伪造](#form-method-spoofing)
- [访问当前路由](#accessing-the-current-route)
- [CORS](#cors)
- [健康检查路由](#the-health-route)

<a name="basic-routing"></a>
## 基础路由

当有人访问你应用中的某个页面或提交表单时，Laravel 会查看请求的方法和 URI，比如 `GET /greeting`，然后找到匹配的路由。路由告诉 Laravel 应该由哪段代码处理这个请求。最简单的路由把一个 URI 与一个返回响应的闭包配对：

```rust
use laravel::prelude::*;

pub fn routes(route: &mut Router) {
    route.get("/greeting", async || "Hello World");
}
```

闭包也可以通过参数声明自己需要什么，Laravel 会在请求到来时提供这些参数。例如，接收 `User` 的闭包会拿到 URI 中 ID 对应的用户，因此请求 `/users/1` 会返回 1 号用户的名字。如果没有这个 ID 的用户，Laravel 会改为返回一个 `404` 页面：

```rust
use crate::models::User;

pub fn routes(route: &mut Router) {
    route.get("/users/{user}", async |user: User| user.name);
}
```

闭包用于快速实现一个页面很方便，但随着应用变大，路由文件里塞满闭包会变得难以阅读，因为每个页面的逻辑都挤在同一处。所以大多数路由指向[处理器](/rust/docs/handlers)：即 `src/http/handlers` 下某个模块中的异步函数。路由文件保持为一份简短的 URI 列表，每个处理器保存一个页面的代码。处理器的参数是提取器，比如[请求](/rust/docs/requests)、[服务](/rust/docs/container) 或[路由参数](#route-parameters)，它返回一个[响应](/rust/docs/responses)：

```rust
use crate::http::handlers::users;

pub fn routes(route: &mut Router) {
    route.get("/users", users::index);
    route.get("/users/{user}", users::show);
    route.post("/users", users::store);
}
```

<a name="the-default-route-files"></a>
### 默认路由文件

路由文件是一个接收 `Router` 的函数。应用把路由文件放在 `src/routes` 中，并在 `src/app.rs` 里注册它们：

```rust
Application::configure()
    .with_routing(|routing, _| {
        routing
            .web(routes::web::routes)
            .api(routes::api::routes);
    })
```

对大多数应用来说，你会先在 `src/routes/web.rs` 中定义路由。用 `web` 注册的路由运行在 `web` [中间件组](/rust/docs/middleware#middleware-groups)内，该组提供会话、加密 Cookie 和 [CSRF 防护](/rust/docs/csrf)。

如果其他应用、脚本或服务会调用你应用的 API，请在 `src/routes/api.rs` 中定义这些路由。用 `api` 注册的路由是无状态的，运行在 `api` 中间件组内。Laravel 会给 `src/routes/api.rs` 中的每个 URI 前面加上 `/api`，因此在该文件中定义的 `/users` 路由响应的是 `/api/users`。你可以用 `api_prefix` 修改前缀：

```rust
routing.api(routes::api::routes).api_prefix("/api/v1");
```

如果要注册一个不属于这两个组的路由文件，使用 `routes`。它的路由没有会话、没有 CSRF 检查、也没有前缀，所以中间件由你自己选择：

```rust
// src/app.rs
.with_routing(|routing, _| {
    routing
        .web(routes::web::routes)
        .api(routes::api::routes)
        .routes(routes::webhooks::routes);
})
```

```rust
// src/routes/webhooks.rs
use laravel::prelude::*;

use crate::http::handlers::webhooks;
use crate::http::middleware::verify_stripe_signature;

pub fn routes(route: &mut Router) {
    route.middleware(verify_stripe_signature).group(|route| {
        route.post("/webhooks/stripe", webhooks::stripe);
    });
}
```

你可以多次调用 `web`、`api` 和 `routes`，把路由拆分到多个文件中。

闭包的第二个参数是你应用的配置，因此你可以只在某些环境下注册部分路由：

```rust
.with_routing(|routing, config| {
    routing.web(routes::web::routes);

    if config.app.debug {
        routing.web(routes::debug::routes);
    }
})
```

<a name="available-router-methods"></a>
### 可用的路由方法

路由器为每种 HTTP 动词都提供了方法：

```rust
route.get(uri, handler);
route.post(uri, handler);
route.put(uri, handler);
route.patch(uri, handler);
route.delete(uri, handler);
route.options(uri, handler);
```

`GET` 路由同时也会响应 `HEAD`。要响应多个方法，使用 `on`。要响应所有方法，使用 `any`：

```rust
use laravel::http::Method;

route.on(&[Method::GET, Method::POST], "/search", search::show);
route.any("/webhooks/stripe", webhooks::stripe);
```

<a name="redirect-routes"></a>
### 重定向路由

只重定向到另一个 URI 的路由不需要处理器。`302` 重定向用 `redirect`，`301` 用 `permanent_redirect`：

```rust
route.redirect("/here", "/there");
route.permanent_redirect("/here", "/there");
```

当你重命名站点的某一部分时，重定向特别有用。假设你的博客文章从 `/posts` 迁移到了 `/articles`。访客和搜索引擎手里还有旧链接，所以要把他们重定向到新链接。目标 URI 可以使用与旧 URI 相同的参数：

```rust
route.permanent_redirect("/posts/{post}", "/articles/{post}");
route.permanent_redirect("/blog/{*slug}", "https://blog.example.com/{*slug}");
```

第二个重定向使用了通配参数 `{*slug}`，它会捕获路径的剩余部分，包括所有斜杠。因此 `/blog/2026/hello-world` 会重定向到 `https://blog.example.com/2026/hello-world`，当你把站点的整个区块迁移到另一个域名时非常方便。

<a name="view-and-inertia-routes"></a>
### 视图与 Inertia 路由

有些页面背后没有任何逻辑，比如关于页面，或者内容完全在模板里的价格页面。写一个只负责渲染页面的处理器等于增加一个空函数，所以路由本身就可以渲染[视图](/rust/docs/views)或 [Inertia](/rust/docs/inertia) 页面。用 `view` 并传入视图名，或者用 `inertia` 并传入页面组件的名称：

```rust
route.view("/about", "about");
route.inertia("/pricing", "Pricing");
```

视图只会收到[与所有视图共享的数据](/rust/docs/views#sharing-data-with-all-views)，页面只会收到你的[共享 props](/rust/docs/inertia#shared-data)。需要更多数据时，请编写处理器。这类路由和重定向路由没有[可供链接](#routes-are-identified-by-their-handlers)的处理器，所以要通过它们的 URI 来链接。

<a name="listing-your-routes"></a>
### 列出你的路由

`route:list` [控制台命令](/rust/docs/console)会给出应用定义的所有路由概览：

```shell
laravel route:list
```

你还可以给命令加几个选项。`-v` 显示每条路由的中间件，`--json` 以 JSON 打印列表，供脚本和其他工具使用。如果只想看部分路由，可以用 `--path=admin` 按 URI 过滤，或者用 `--handler=users` 按处理器过滤。

<a name="route-parameters"></a>
## 路由参数

要捕获 URI 中的某一段，比如用户的 ID，用花括号定义路由参数：

```rust
route.get("/users/{user}", users::show);
route.get("/posts/{post}/comments/{comment}", comments::show);
```

处理器通过 `Params` 提取器接收参数，它会把每个参数解析成你指定的类型，比如 `u64` 或 `String`。多个参数会以元组形式传入，顺序与 URI 中声明的一致：

```rust
use laravel::prelude::*;

pub async fn show(Params(id): Params<u64>) -> String {
    format!("User {id}")
}

pub async fn show_comment(Params((post, comment)): Params<(u64, u64)>) -> String {
    format!("Comment {comment} on post {post}")
}
```

如果参数无法解析成对应类型，比如 `/users/taylor` 用于 `u64` 时，请求会得到 `404`，你的处理器不会运行。

通配参数写作 `{*path}`，它会捕获 URI 的剩余部分，包括其中的斜杠：

```rust
route.get("/files/{*path}", files::show);
```

当多条路由匹配同一个 URI 时，Laravel 会逐段比较。固定段（比如 `create`）优先于参数（比如 `{user}`），参数优先于通配符（比如 `{*path}`）。因此即使你先注册了 `/users/{user}`，`/users/create` 仍然会到达 `/users/create` 路由。

<a name="optional-parameters"></a>
### 可选参数

在参数名后加 `?` 可以让该段变为可选。可选参数必须放在 URI 末尾：

```rust
route.get("/archive/{year?}/{month?}", archive::show);
```

这条路由匹配 `/archive`、`/archive/2026` 和 `/archive/2026/10`。给每个可选参数使用 `Option` 类型，并在处理器中选择默认值。下面这个处理器用结构体接收参数，这样参数都有名字和条理，`params.year` 不会和 `params.month` 弄混：

```rust
use laravel::prelude::*;

#[derive(Deserialize)]
pub struct ArchiveParams {
    year: Option<u16>,
    month: Option<u8>,
}

pub async fn show(Params(params): Params<ArchiveParams>) -> String {
    match params.year {
        Some(year) => format!("Archive for {year}, month {:?}", params.month),
        None => "All archives".to_owned(),
    }
}
```

用元组也可以，当你只有一两个参数时更简短。例如 `Params<(u16, Option<u8>)>` 适合 `/archive/{year}/{month?}`。

<a name="restricting-parameter-values"></a>
### 限制参数取值

参数无法解析成其类型时就是 `404`，所以你选择的类型同时也是参数的约束。如果只接受一组固定的值，比如商店的分类，可以把参数接收为枚举：

```rust
use laravel::prelude::*;

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Category {
    Movies,
    Songs,
    Paintings,
}

pub async fn show(Params(category): Params<Category>) -> &'static str {
    match category {
        Category::Movies => "Movies",
        Category::Songs => "Songs",
        Category::Paintings => "Paintings",
    }
}
```

把这个处理器挂在 `/categories/{category}` 上，`/categories/songs` 会到达处理器，而 `/categories/podcasts` 会得到 `404`。

<a name="records-in-route-parameters"></a>
### 路由参数中的模型

当参数保存的是模型的键，比如 `/posts/{post}` 中文章的 ID 时，把[模型](/rust/docs/models#route-model-binding)作为处理器参数接收。在你的处理器运行之前，Laravel 会自动从数据库取出该 ID 对应的文章并传入。如果没有这个 ID 的文章，Laravel 会返回 `404`，你的处理器不会运行：

```rust
use crate::models::Post;

pub async fn show(post: Post) -> String {
    post.title
}
```

如果想按其他字段查找文章，比如 slug，可以在冒号后指定字段，如 `/blog/{post:slug}`。想了解更多关于按 ID 以外的字段查找模型的内容，请参阅模型指南中[自定义键](/rust/docs/models#customizing-the-key)一节。

如果要在处理器参数之外查找模型，比如在中间件中，可以调用 `request.model` 并传入参数名：

```rust
let post: Post = request.model("post").await?;
```

处理器可以同时接收模型和其他路由参数。把模型作为单独的参数，其余参数用 `Params` 接收。这里最适合用结构体，因为它只声明你想要的参数，而不会包含模型的参数。例如，对于 `/posts/{post}/comments/{sort}` 上的路由：

```rust
use laravel::prelude::*;

use crate::models::Post;

#[derive(Deserialize)]
pub struct CommentParams {
    sort: String,
}

pub async fn index(post: Post, Params(params): Params<CommentParams>) -> String {
    format!("Comments on {}, sorted by {}", post.title, params.sort)
}
```

<a name="routes-are-identified-by-their-handlers"></a>
## 链接到路由

链接到路由时使用的是它的处理器，也就是你注册路由时传入的函数。在处理器或中间件中，把处理器和任意参数传给 `route!` 或 `redirect!`（两者都在 [prelude](/rust/docs/prelude) 中）：

```rust
let url = route!(users::show, 1)?; // http://localhost/users/1

let response = redirect!(users::show, 1);
```

你可以传入模型来代替它的 ID。Laravel 会用模型的路由键填充参数，路由键默认就是 ID，除非你[自定义了键](/rust/docs/models#customizing-the-key)：

```rust
let url = route!(posts::show, &post)?; // http://localhost/posts/42

let response = redirect!(posts::show, &post);
```

对于有多个参数的路由，按 URI 中声明的顺序传入，或者用 `key = value` 按名称传入：

```rust
// http://localhost/posts/42/comments/7
let url = route!(comments::show, &post, &comment)?;
```

由于链接指向的是处理器而不是 URI，你可以在不改动任何链接代码的情况下修改路由的 URI。如果你重命名或删除了某个处理器，编译器会指出所有仍在用它的 `route!` 和 `redirect!` 调用。

如果需要在[模板](/rust/docs/templates#urls)中生成 URL，把处理器的路径传给 `route`，写法与 `route:list` 打印的一致，后面跟上路由参数：

```html
<a href="{{ route("posts::show", post) }}">{{ post.title }}</a>
```

想了解更多关于生成 URL 的内容，包括添加查询字符串和创建签名 URL，请参阅 [URL 生成文档](/rust/docs/urls)。

<a name="route-groups"></a>
## 路由组

路由组让多条路由共享属性，比如前缀或中间件，而不用在每条路由上重复。你也可以把组放进另一个组里。内层组的前缀会加在外层组前缀之后，内层组的路由会同时运行两个组的中间件。

<a name="prefixes"></a>
### 前缀

`prefix` 方法为组内每条路由添加 URI 前缀。例如，你可能希望所有后台路由都以 `/admin` 开头：

```rust
route.prefix("/admin").group(|route| {
    route.get("/users", admin::users::index); // 匹配 "/admin/users"……
});
```

<a name="middleware"></a>
### 中间件

要给组内每条路由指定[中间件](/rust/docs/middleware)，在 `group` 之前调用 `middleware`。你可以把它与其他属性组合使用：

```rust
use laravel::auth::Authenticate;

route.prefix("/admin").middleware(Authenticate).group(|route| {
    route.get("/", admin::dashboard);
    route.get("/reports", admin::reports);
});
```

你也可以给单条路由指定中间件。在组内，路由会先运行组的中间件，再运行自己的中间件。下面的例子中，每个后台页面都要求用户已登录，而账单页面还要求邮箱已验证：

```rust
use laravel::auth::{Authenticate, RequireVerifiedEmail};

route.prefix("/admin").middleware(Authenticate).group(|route| {
    route.get("/", admin::dashboard);
    route.get("/billing", admin::billing).middleware(RequireVerifiedEmail);
});
```

有时组内的某条路由不应该运行组里的某个中间件。在这条路由上调用 `without_middleware`。下面这个状态页面位于 `/admin` 下，但任何人都可以访问：

```rust
route.prefix("/admin").middleware(Authenticate).group(|route| {
    route.get("/", admin::dashboard);
    route.get("/status", admin::status).without_middleware::<Authenticate>();
});
```

`without_middleware` 对 `web` 和 `api` 组自带的中间件（比如 CSRF 防护）同样有效，也可以在 `group` 之前调用它来作用于整个组。想了解更多，请参阅中间件指南中[排除中间件](/rust/docs/middleware#excluding-middleware)一节。

<a name="domain-routing"></a>
### 域名路由

用 `domain` 把组限制到某个主机。域名可以把主机的一部分捕获为参数，比如多租户应用中每个客户的账户：

```rust
route.domain("admin.example.com").group(|route| {
    route.get("/dashboard", admin::dashboard);
});

route.domain("{account}.example.com").group(|route| {
    route.get("/users/{user}", users::show);
});
```

第二个组匹配 `acme.example.com/users/42`。它的处理器会收到来自域名的账户参数，以及来自路径的用户参数。域名参数排在前面：

```rust
use laravel::prelude::*;

pub async fn show(Params((account, user)): Params<(String, u64)>) -> String {
    format!("User {user} on the {account} account")
}
```

带域名的路由优先于不带域名的路由。在带域名的路由之间，先注册的优先，所以要把具体主机注册在 `{account}.example.com` 这类模式之前。

> [!WARNING]
> 在生产环境中，Laravel 只响应 `APP_URL` 中主机及其子域的请求。如果域名路由使用了另一个域名，比如你的 `APP_URL` 是 `https://example.com` 而路由使用 `example.org`，请把该域名加入[受信任主机](/rust/docs/middleware#trusting-hosts)。否则，Laravel 会用 `400` 拒绝它的请求。

链接到这些域名上的路由时，先传域名的参数，再传路径的参数：

```rust
let url = route!(users::show, "acme", 42)?; // http://acme.example.com/users/42
```

想了解更多，请参阅 URL 生成指南中[域名参数](/rust/docs/urls#domain-parameters)一节。

<a name="head-metadata"></a>
### Head 元数据

`with_head` 为一条路由或一个组设置 [Head 元数据](/rust/docs/head)，比如标题：

```rust
use laravel::head::{Head, Robots};

route.get("/", welcome::show).with_head(Head::new().title("Welcome"));

route.with_head(Head::new().robots(Robots::None)).prefix("/admin").group(|route| {
    route.get("/dashboard", admin::dashboard).with_head(Head::new().title("Dashboard"));
});
```

当路由和它所在的组设置了同一个标签（比如标题）时，Laravel 使用路由自己的值。处理器仍然可以通过调用 [`head::merge`](/rust/docs/head) 修改自己页面的任何标签。

<a name="resource-routes"></a>
## 资源路由

大多数应用都有一些需要同一套创建、读取、更新和删除（CRUD）路由的模型。比如一个照片库，需要一个列出所有照片的页面、一个上传新照片的表单、一个展示单张照片的页面，以及编辑和删除它的路由。为每个模型注册这七条路由太重复，所以 Laravel 可以一次全部注册。按动作名编写一个[处理器](/rust/docs/handlers)模块，然后用 `resource!` 注册该模块：

```rust
use laravel::routing::resource;

use crate::http::handlers::photos;

pub fn routes(route: &mut Router) {
    resource!(photos);
}
```

`photos` 中每个以某个动作命名的公开函数都会得到该动作的路由：

| 方法 | URI | 处理器 |
| --- | --- | --- |
| `GET` | `/photos` | `photos::index` |
| `GET` | `/photos/create` | `photos::create` |
| `POST` | `/photos` | `photos::store` |
| `GET` | `/photos/{photo}` | `photos::show` |
| `GET` | `/photos/{photo}/edit` | `photos::edit` |
| `PUT`、`PATCH` | `/photos/{photo}` | `photos::update` |
| `DELETE` | `/photos/{photo}` | `photos::destroy` |

没有 `create` 或 `edit` 的模块（比如 API 模块）只会注册其余路由。

这些路由就是普通路由，所以它们的处理器可以把照片作为[模型](#records-in-route-parameters)接收。Laravel 会通过 `{photo}` 参数查找照片，找不到就返回 `404`，你也可以用模型本身链接到该路由：

```rust
// src/http/handlers/photos.rs
use crate::models::Photo;

pub async fn show(photo: Photo) -> String {
    photo.title
}
```

```rust
let url = route!(photos::show, &photo)?; // http://localhost/photos/42
```

资源名来自模块名，下划线会写成连字符，所以 `blog_posts` 会路由到 `/blog-posts/{blog_post}`。参数名是资源名的单数形式，所以 `photos` 使用 `{photo}`，`categories` 使用 `{category}`。

<a name="partial-resources"></a>
### 只注册部分动作

有时你只想要资源的部分路由。比如发票可以被列出和查看，但永远不能编辑，所以你可以列出想要的动作，写法与 `use` 声明类似。当你想要大多数动作时，用 `except` 指定要排除的动作会更简短。下面这个例子中，照片获得了除 `create` 和 `edit` 表单之外的所有路由：

```rust
use laravel::routing::{Action, resource};

resource!(invoices::{index, show});
resource!(photos).except([Action::Create, Action::Edit]);
```

<a name="nested-resources"></a>
### 在父模块中嵌套资源

有些资源只有在另一个资源内部才有意义。例如，照片库中的每条评论都是针对某张照片发表的。你会在 `/photos/42/comments` 列出 42 号照片的评论，在 `/photos/42/comments/7` 展示单条评论。要像这样嵌套资源，把它的处理器放在父模块内部的模块里。评论处理器位于 `src/http/handlers/photos/comments.rs`，由 photos 模块声明：

```rust
// src/http/handlers/photos.rs
pub mod comments;
```

然后注册这个嵌套模块。Laravel 会根据两个模块构建每个 URI：

```rust
resource!(photos::comments);
```

| 方法 | URI | 处理器 |
| --- | --- | --- |
| `GET` | `/photos/{photo}/comments` | `photos::comments::index` |
| `GET` | `/photos/{photo}/comments/create` | `photos::comments::create` |
| `POST` | `/photos/{photo}/comments` | `photos::comments::store` |
| `GET` | `/photos/{photo}/comments/{comment}` | `photos::comments::show` |
| `GET` | `/photos/{photo}/comments/{comment}/edit` | `photos::comments::edit` |
| `PUT`、`PATCH` | `/photos/{photo}/comments/{comment}` | `photos::comments::update` |
| `DELETE` | `/photos/{photo}/comments/{comment}` | `photos::comments::destroy` |

你的处理器可以同时把照片和评论作为模型接收。Laravel 会从 `{photo}` 查找照片，从 `{comment}` 查找评论：

```rust
// src/http/handlers/photos/comments.rs
use crate::models::{Comment, Photo};

pub async fn show(photo: Photo, comment: Comment) -> String {
    format!("{} on {}", comment.body, photo.title)
}
```

一旦评论存在，往往只用它自己的 ID 就足以找到它，不需要在前面带上照片的 ID。如果在这种情况下你想要更短的 URI，可以调用 `shallow`。此后单条评论的路由会去掉照片部分，而列出和创建评论的路由会保留它，因为它们需要知道评论属于哪张照片：

```rust
resource!(photos::comments).shallow();
```

| 方法 | URI | 处理器 |
| --- | --- | --- |
| `GET` | `/photos/{photo}/comments` | `photos::comments::index` |
| `GET` | `/photos/{photo}/comments/create` | `photos::comments::create` |
| `POST` | `/photos/{photo}/comments` | `photos::comments::store` |
| `GET` | `/comments/{comment}` | `photos::comments::show` |
| `GET` | `/comments/{comment}/edit` | `photos::comments::edit` |
| `PUT`、`PATCH` | `/comments/{comment}` | `photos::comments::update` |
| `DELETE` | `/comments/{comment}` | `photos::comments::destroy` |

并非每个存放处理器的文件夹都是父资源。例如，如果你把后台页面放在 `src/http/handlers/admin/`，`resource!(admin::users)` 会把 `admin` 当作父资源，路由成 `/admin/{admin}/users`。在这种情况下，既然 `admin` 不是真正的资源，可以导入模块并用[路由组](#prefixes)添加 `/admin` 前缀：

```rust
use crate::http::handlers::admin::users;

route.prefix("/admin").group(|route| {
    resource!(users); // /admin/users, /admin/users/{user}, ...
});
```

<a name="single-resources"></a>
### 把资源标记为单个

有些资源不是一组事物的列表。每个用户只有一个个人资料，所以 URI 中不需要 ID：`/profile` 展示已登录用户的资料，`/profile/edit` 展示修改它的表单。要注册这样不带 ID 的资源，调用 `single`：

```rust
resource!(profile).single();
```

当 `profile` 模块中有 `show`、`edit` 和 `update` 处理器时，会注册以下路由：

| 方法 | URI | 处理器 |
| --- | --- | --- |
| `GET` | `/profile` | `profile::show` |
| `GET` | `/profile/edit` | `profile::edit` |
| `PUT`、`PATCH` | `/profile` | `profile::update` |

单个资源可以有任何动作，唯独没有 `index`，因为只有一份，没有可列出的列表。

<a name="resource-middleware"></a>
### 为部分动作添加中间件

`resource!` 会返回资源的路由，所以你可以用 `middleware` 给所有路由添加[中间件](/rust/docs/middleware)，或者用 `middleware_for` 只给部分动作添加。要让某些动作不运行组里的某个中间件，调用 `without_middleware_for`。在这个例子中，任何人都可以浏览照片，但只有邮箱已验证的已登录用户才能上传、修改或删除照片：

```rust
use laravel::auth::{Authenticate, RequireVerifiedEmail};
use laravel::routing::{Action, resource};

route.middleware(Authenticate).group(|route| {
    resource!(photos)
        .middleware_for(
            [Action::Store, Action::Update, Action::Destroy],
            RequireVerifiedEmail,
        )
        .without_middleware_for::<Authenticate>([Action::Index, Action::Show]);
});
```

<a name="fallback-routes"></a>
## 兜底路由

没有兜底路由时，不匹配任何路由的请求会得到一个 `404` 页面。`fallback` 方法定义一条路由来处理这类请求：

```rust
route.fallback(pages::not_found);
```

应用的默认兜底路由是 `async || laravel::abort(404)`，它用 Inertia 的[错误页面](/rust/docs/errors#error-pages)渲染未知页面。web 路由文件中的兜底路由和该文件的其他路由一样运行 `web` 中间件组。兜底路由只处理其组前缀下的 URI，因此，API 的兜底路由处理 `/api/..`，而 web 兜底路由处理其他所有请求。

<a name="static-files"></a>
在请求到达兜底路由之前，如果 `public` 目录中有匹配的文件，Laravel 会先返回该文件。

<a name="form-method-spoofing"></a>
## 表单方法伪造

HTML 表单只能发送 `GET` 和 `POST` 请求。要从表单调用 `PUT`、`PATCH` 或 `DELETE` 路由，添加一个隐藏的 `_method` 字段。Laravel 会把它的值用作请求方法：

```html
<form action="/posts/1" method="POST">
    <input type="hidden" name="_method" value="DELETE">
    {{ csrf_field() }}
</form>
```

在上传文件的表单中，把 `_method` 放在文件输入之前。[Inertia](/rust/docs/inertia) 和其他 JavaScript 客户端发送的是真正的 `PUT`、`PATCH` 和 `DELETE` 请求，所以它们不需要 `_method`。

<a name="accessing-the-current-route"></a>
## 访问当前路由

有时处理器之外的代码需要知道匹配了哪条路由，比如只对某些页面生效的[中间件](/rust/docs/middleware)。要从请求中读取域名参数或路径参数，调用 `request.route`。它会把参数以字符串返回，如果路由没有该参数则返回 `None`：

```rust
if let Some(account) = request.route("account") {
    tracing::info!(account, "Serving an account page");
}
```

如果你需要其他类型的参数，比如数字，可以用 `route_as` 指定类型。和处理器中的 `Params` 一样，值无法转换成该类型时会返回 `404`：

```rust
let user_id: u64 = request.route_as("user")?;
```

`current_route` 方法返回匹配该请求的路由，`route_is` 告诉你某个处理器是否处理了它：

```rust
if let Some(route) = request.current_route() {
    route.uri();     // "/users/{user}"
    route.handler(); // "app::http::handlers::users::show"
}

if request.route_is(users::show) {
    // ...
}
```

全局中间件在路由匹配之前运行，所以在那里 `current_route()` 返回 `None`。路由中间件和处理器则能看到匹配的路由。

<a name="cors"></a>
## CORS

当另一个域名上的 JavaScript 调用你的应用时，比如单页应用调用你的 API，浏览器会先询问你是否允许。Laravel 会依据[配置](/rust/docs/configuration)中的 `cors` 节替你应答这些跨源资源共享（CORS）请求。默认情况下，任何源都可以调用 `api/*` 下的路由。

要修改谁可以调用你的应用，编辑应用的 `src/config/cors.rs` [配置文件](/rust/docs/configuration#config-files)。下面这个例子增加了 `webhooks/*` 路径，只允许 `https://app.example.com`，并允许请求携带 Cookie：

```rust
// src/config/cors.rs
use laravel::config;
use laravel::config::cors::{Allowed, Cors};
use laravel::time::ToSpan;

#[config::section]
fn cors() -> Cors {
    Cors {
        paths: vec!["api/*".to_owned(), "webhooks/*".to_owned()],
        methods: Allowed::Any,
        origins: Allowed::only(["https://app.example.com"]),
        origin_patterns: Vec::new(),
        headers: Allowed::Any,
        exposed_headers: Vec::new(),
        max_age: Some(0.seconds().into()),
        credentials: true,
    }
}
```

| 字段 | 允许的内容 | 默认值 |
| --- | --- | --- |
| `paths` | 允许跨源请求的路径，`*` 为通配符 | `api/*` |
| `origins` | 可以调用你应用的源，`*` 为通配符：`https://*.example.com` | 任意 |
| `origin_patterns` | 其他源的正则表达式：`OriginPattern::new(r"https://pr-\d+\.preview\.dev")` | 无 |
| `methods` | 允许使用的方法 | 任意 |
| `headers` | 允许发送的请求头 | 任意 |
| `exposed_headers` | 其 JavaScript 可以读取的响应头 | 无 |
| `max_age` | 浏览器可以缓存预检结果的时间 | 无 |
| `credentials` | 请求是否可以携带 Cookie | `false` |

<a name="the-health-route"></a>
## 健康检查路由

你的应用在 `/up` 应答来自负载均衡器和可用性监控的健康检查，该路径在 `src/app.rs` 中设置：

```rust
.with_routing(|routing, _| {
    routing
        .web(routes::web::routes)
        .api(routes::api::routes)
        .health("/up");
})
```

应用启动完成后它返回 `200`，无法启动时返回 `503`，比如某个扩展包的启动检查失败时。它在所有中间件之前运行，所以按 IP 地址发起的探测也能正常工作。

健康检查路由不检查数据库。如果你的应用不应在数据库宕机时继续处理请求，可以在 `src/app.rs` 的 `booted` 回调中查询数据库。查询失败时，应用不会启动：

```rust
use laravel::db;

Application::configure()
    .booted(async |_| {
        db::query!("SELECT 1").statement().await?;

        Ok(())
    })
```
