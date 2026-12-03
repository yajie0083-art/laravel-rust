# 视图

- [简介](#introduction)
- [创建与渲染视图](#creating-and-rendering-views)
    - [嵌套视图目录](#nested-view-directories)
    - [判断视图是否存在](#determining-if-a-view-exists)
    - [把视图渲染为字符串](#rendering-a-view-to-a-string)
- [向视图传递数据](#passing-data-to-views)
    - [与所有视图共享数据](#sharing-data-with-all-views)
    - [传递 HTML 标记](#passing-markup)
- [渲染片段](#rendering-fragments)
- [重新加载与部署视图](#reloading-views)
- [来自扩展包的视图](#views-from-packages)
- [其他模板引擎](#other-template-engines)
- [测试视图](#testing-views)

<a name="introduction"></a>
## 简介

从路由处理器里以字符串形式返回完整的 HTML 文档并不现实。视图把 HTML 拆到 `resources/views` 下的独立文件中，让你的处理器专注于加载页面所需的数据。

Laravel 的视图是用 [Jinja](https://jinja.palletsprojects.com) 语法编写的[模板](/rust/docs/templates)，它渲染的每个值都会自动进行 HTML 转义。例如，`resources/views/greeting.html` 中一个简单的问候视图如下：

```html
<!-- resources/views/greeting.html -->

<html>
    <body>
        <h1>Hello, {{ name }}</h1>
    </body>
</html>
```

新建的 Laravel 应用大多使用 [Inertia](/rust/docs/inertia) 和 React 构建界面，这是交互式 Web 应用的最佳选择。当你需要服务端渲染的 HTML 页面时（包括配合 [HTMX](https://htmx.org) 之类的工具），视图依然很有用；Inertia 的[根视图](/rust/docs/inertia#the-root-view)和 HTML [邮件](/rust/docs/mail)也会用到视图。

> [!NOTE]
> 想了解循环、布局、过滤器、组件等模板语法的细节？请参阅[模板指南](/rust/docs/templates)。

<a name="creating-and-rendering-views"></a>
## 创建与渲染视图

要创建视图，把一个 `.html` 文件放到 `resources/views` 中，然后在处理器里用 `view` 函数返回它：

```rust
use laravel::prelude::*;
use laravel::view::View;

pub async fn show() -> View {
    view("greeting", data! { name => "James" })
}
```

第一个参数是视图的名称（即它在 `resources/views` 内的路径，不含 `.html` 扩展名），第二个参数是传给模板的数据。如果视图不需要数据，传入 `()` 即可，例如 `view("about", ())`。

如果视图不存在，或者引用了没有传给它的变量，Laravel 会返回 `500` 错误。在[调试模式](/rust/docs/errors#debug-mode)下，错误页面会直接指出模板的文件和行号。

对于不需要处理器逻辑、也不需要自身数据的静态页面，可以直接用 [`route.view("/about", "about")`](/rust/docs/routing#view-and-inertia-routes) 注册。

<a name="nested-view-directories"></a>
### 嵌套视图目录

视图可以组织到 `resources/views` 下的子目录中。使用「点」语法引用嵌套视图，因此 `resources/views/admin/profile.html` 会以 `admin.profile` 的形式渲染：

```rust
view("admin.profile", data! { name => "Taylor" })
```

模板也用同样的点语法引用其他嵌套视图，例如 `{% extends "layouts.app" %}`。

<a name="determining-if-a-view-exists"></a>
### 判断视图是否存在

要在渲染之前检查视图是否存在，可以调用 `laravel::view::exists`。它会同时检查应用的视图和[扩展包](#views-from-packages)注册的视图：

```rust
if laravel::view::exists("admin.profile") {
    // ...
}
```

<a name="rendering-a-view-to-a-string"></a>
### 把视图渲染为字符串

有时你需要的是视图渲染后的 HTML 字符串，而不是 HTTP 响应，比如把生成的报表保存到[文件存储](/rust/docs/filesystem)。调用 `render()` 会生成一个 `Html` 值，再用 `into_string()` 把它转换成 `String`：

```rust
use laravel::prelude::*;
use laravel::storage;

pub async fn store() -> laravel::Result<Redirect> {
    let html = view("reports.summary", data! { month => "October", orders => 42 }).render()?;

    storage::put("reports/october.html", html.into_string()).await?;

    Ok(Redirect::to("/reports"))
}
```

<a name="passing-data-to-views"></a>
## 向视图传递数据

使用 `data!` 宏向视图传递变量。直接列出某个局部变量，就会以它自己的名字传入；使用 `name => value` 则可以为它指定自定义键名。每个条目都会成为模板变量，因此下面的视图可以遍历 `users`，并渲染 `{{ title }}`：

```rust
use laravel::prelude::*;
use laravel::view::View;

use crate::models::User;

pub async fn index() -> laravel::Result<View> {
    let users = User::all().await?;

    Ok(view("users.index", data! { users, title => "Users" }))
}
```

你也可以传入任何派生了 `Serialize` 的结构体，结构体的每个字段都会成为模板中的变量。当多个处理器渲染同一个视图时，定义结构体尤其有用，因为编译器会检查每个处理器都提供了所有必需的字段：

```rust
#[derive(Serialize)]
struct UserList {
    title: &'static str,
    users: Vec<User>,
}

pub async fn index() -> laravel::Result<View> {
    let users = User::all().await?;

    Ok(view("users.index", UserList { title: "Users", users }))
}
```

<a name="sharing-data-with-all-views"></a>
### 与所有视图共享数据

当应用中的每个视图都需要同一个值（例如客服邮箱地址）时，可以在 `src/app.rs` 的 `with_views` 中全局共享它：

```rust
use laravel::foundation::ApplicationBuilder;
use laravel::prelude::*;

pub fn configure() -> ApplicationBuilder {
    Application::configure()
        // ...
        .with_views(|views, config| {
            views.share("support_email", config.mail.from.email());
        })
}
```

扩展包可以在其服务提供者的 `register` 方法中调用 `app.views().share(...)`，向所有视图共享数据。

对于随请求变化的数据（例如已登录用户），请在[中间件](/rust/docs/middleware)中调用 `laravel::view::share`。只有该请求期间渲染的视图会收到共享值：

```rust
use laravel::http::{Next, Request, Response, middleware};

use crate::models::User;

#[middleware]
pub async fn share_user(request: Request, next: Next) -> laravel::Result<Response> {
    let user: Option<User> = request.user().await?;

    laravel::view::share("user", user);

    Ok(next.run(request).await)
}
```

当同一个变量名在多处定义时，Laravel 优先使用直接传给 `view(...)` 的数据，其次是当前请求共享的数据，最后才是与所有视图全局共享的数据。

<a name="passing-markup"></a>
### 传递 HTML 标记

由于模板会转义它输出的每个值，你在处理器里构建的原始 HTML 会显示为字面文本。当你需要渲染可信的 HTML 标记时（例如用 [`markdown`](https://docs.rs/markdown) crate 把 Markdown 转换成的文章正文），可以用 `Html::raw` 包装它，再通过 `with_html` 传入：

```rust
use laravel::prelude::*;
use laravel::view::{Html, View};

use crate::models::Post;

pub async fn show(post: Post) -> View {
    let body = Html::raw(markdown::to_html(&post.body));

    view("posts.show", data! { post }).with_html("body", body)
}
```

`markdown::to_html` 会转义 Markdown 输入中的任何原始 HTML，因此即使文章由用户撰写，这个例子也是安全的。

> [!WARNING]
> 绝不要把未经转义或清理的不可信用户输入直接传给 `Html::raw`。未转义的 HTML 会按原样渲染，可能导致跨站脚本（XSS）攻击。

<a name="rendering-fragments"></a>
## 渲染片段

有时一个请求只需要页面中的某一部分，例如在用户输入时更新搜索结果列表。与其在第二个模板里重复标记，不如从现有视图中渲染一个具名区块。例如，下面的视图把它的列表包在 `results` 区块里：

```html
<!-- resources/views/users/index.html -->

{% extends "layouts.app" %}

{% block content %}
    <form method="GET" action="/users">
        <input type="search" name="q">
        <button type="submit">Search</button>
    </form>

    <ul id="results">
        {% block results %}
            {% for user in users %}
                <li>{{ user.name }}</li>
            {% endfor %}
        {% endblock %}
    </ul>
{% endblock %}
```

在 `View` 上调用 `fragment`，只渲染 `results` 区块：

```rust
use laravel::prelude::*;
use laravel::view::View;

use crate::models::User;

#[laravel::query]
pub struct Search {
    #[default]
    q: String,
    fragment: Option<String>,
}

pub async fn results(Query(search): Query<Search>) -> laravel::Result<View> {
    let users = User::query().filter(User::name.contains(&search.q)).get().await?;

    Ok(view("users.index", data! { users }).fragment("results"))
}
```

如果同一个处理器既处理整页加载又处理局部更新，可以调用 `fragment_if`，在条件为真时只渲染该区块：

```rust
pub async fn index(Query(search): Query<Search>) -> laravel::Result<View> {
    let users = User::query().filter(User::name.contains(&search.q)).get().await?;

    let partial = search.fragment.as_deref() == Some("results");

    Ok(view("users.index", data! { users }).fragment_if(partial, "results"))
}
```

现在 `/users?q=Alice` 会渲染完整页面，而 `/users?q=Alice&fragment=results` 只渲染 `results` 区块，供你的 JavaScript 替换到 `#results` 中。

<a name="reloading-views"></a>
## 重新加载与部署视图

在[调试模式](/rust/docs/configuration#debug-mode)下，Laravel 每次渲染都会从磁盘重新加载模板，因此刷新浏览器就能立刻看到修改。在调试模式之外，Laravel 会在视图第一次渲染时编译它，并缓存到应用重启为止。

由于应用在运行时从 `resources/views` 读取视图，而不是把它们打包进二进制文件，所以部署到你自己的服务器时，请把 `resources/views` 和编译后的二进制文件一起放在应用的[基础路径](/rust/docs/configuration#the-base-path)下。如果部署到 [Laravel Cloud](https://laravel.com/cloud)，这一切会自动处理。

<a name="views-from-packages"></a>
## 来自扩展包的视图

提供页面或邮件的[扩展包](/rust/docs/packages)可以用 `laravel::embed!` 把模板嵌入二进制文件，然后在服务提供者中通过 `app.views()` 把它们注册到某个命名空间下：

```rust
use laravel::container::Registrar;
use laravel::foundation::ServiceProvider;

pub struct BillingServiceProvider;

impl ServiceProvider for BillingServiceProvider {
    fn register(&self, app: &mut Registrar) {
        app.views().namespace("billing", laravel::embed!("resources/views"));
    }
}
```

扩展包的视图通过 `namespace::` 前缀引用，因此 `billing::invoice` 会解析到该扩展包的 `resources/views/invoice.html`。要在应用中覆盖扩展包的视图，把自定义模板放到 `resources/views/vendor/billing/invoice.html`，Laravel 会先检查这里，再回退到扩展包内嵌的副本。

如果你想把自己应用的部分视图放在 `resources/views` 之外，`namespace` 也接受目录路径，例如在 `with_views` 中写 `views.namespace("mail", "resources/mail")`。

<a name="other-template-engines"></a>
## 其他模板引擎

Laravel 使用 [MiniJinja](https://docs.rs/minijinja) 渲染 `.html` 模板。要支持其他文件扩展名（例如 `.md`），请实现 `laravel::view::Engine` 并在服务提供者中注册：

```rust
use laravel::container::Registrar;
use laravel::foundation::ServiceProvider;
use laravel::view::{Engine, Html, Template};

pub struct Markdown;

impl Engine for Markdown {
    fn render(&self, template: &Template<'_>) -> laravel::Result<Html> {
        Ok(Html::raw(markdown::to_html(&template.source()?)))
    }
}

pub struct MarkdownServiceProvider;

impl ServiceProvider for MarkdownServiceProvider {
    fn register(&self, app: &mut Registrar) {
        app.views().engine("md", Markdown);
    }
}
```

此后任何使用该扩展名的视图都会由你的引擎渲染，因此 `view("about", ())` 会渲染 `resources/views/about.md`。

<a name="testing-views"></a>
## 测试视图

在 [HTTP 测试](/rust/docs/testing)中，你可以断言响应渲染了哪个视图，并检查传给它的数据：

```rust
use laravel::model::create;
use laravel::testing::prelude::*;

use crate::models::User;

#[laravel::test]
async fn the_users_page_lists_users(app: Application) -> laravel::Result<()> {
    create!(User { name: "Taylor", email: "taylor@laravel.com", password: "password" }).await?;

    app.get("/users")
        .await
        .assert_view_is("users.index")
        .assert_view_has("users.0.name", "Taylor")
        .assert_view_where("users", |users: Vec<User>| users.len() == 1);

    Ok(())
}
```

`assert_view_has`、`assert_view_missing`、`assert_view_present` 和 `assert_view_where` 支持「点」语法，检查的是直接传给 `view(...)` 的数据（不包括[全局共享](#sharing-data-with-all-views)的数据）。如果要断言渲染出的 HTML 输出本身，请使用 `assert_see`。
