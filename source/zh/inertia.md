# Inertia

- [简介](#introduction)
- [Inertia 中间件](#the-inertia-middleware)
- [根视图](#the-root-view)
    - [使用其他根视图](#using-another-root-view)
- [渲染页面](#rendering-pages)
    - [props](#props)
    - [延迟 props](#deferred-props)
    - [可见时加载](#load-when-visible)
    - [惰性 props 及其他 props](#lazy-deferred-and-other-props)
- [共享数据](#shared-data)
- [链接与预取](#links-and-prefetching)
    - [预取](#prefetching)
- [表单](#forms)
    - [验证错误](#validation-errors)
    - [闪存数据](#flash-data)
    - [重定向](#redirects)
- [轮询](#polling)
- [实时 props](#live-props)
    - [配置客户端](#set-up-the-client)
    - [监听单个频道](#listen-on-one-channel)
    - [限制刷新频率](#throttle-refreshes)
    - [广播新值](#broadcast-new-values)
- [错误页面](#error-pages)
    - [把错误渲染为页面](#rendering-an-error-as-a-page)
    - [页面过期](#expired-pages)
- [历史记录加密](#history-encryption)
- [资源版本管理](#asset-versioning)
- [服务端渲染](#server-side-rendering)
- [测试页面](#testing-pages)
    - [作用域断言](#scoping-assertions)
    - [测试局部重载](#testing-partial-reloads)

<a name="introduction"></a>
## 简介

构建单页应用通常意味着维护两个独立的应用：服务端的 JSON API，以及负责路由和数据获取的前端客户端。[Inertia](https://inertiajs.com) 让你可以跳过 API。你像编写服务端渲染视图那样定义路由和处理器，每个处理器渲染一个 React、Vue 或 Svelte 页面组件，并传入它所需的 props。

例如，`src/http/handlers/posts.rs` 中的处理器加载一篇文章并把它传给 `Posts/Show` 组件：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::Post;

pub async fn show(post: Post) -> Page {
    inertia::render("Posts/Show", props! { post })
}
```

你在 `resources/js/pages/Posts/Show.tsx` 中的 React 组件会直接以 prop 的形式收到 `post`：

```tsx
type Post = {
    id: number;
    title: string;
    body: string;
};

export default function Show({ post }: { post: Post }) {
    return (
        <article>
            <h1>{post.title}</h1>
            <p>{post.body}</p>
        </article>
    );
}
```

Inertia 支持通过 `inertia` Cargo feature 内置在 Laravel 中，默认启用。新建的 Laravel 应用已预配置好 React、TypeScript、Tailwind 和 Vite Plus，并为你注册了 Inertia 中间件，因此你可以立即开始[渲染页面](#rendering-pages)。

> [!NOTE]
> 本指南介绍 Inertia 如何与 Laravel 集成，以及它最常用的功能。关于持久化布局、手动访问、滚动管理以及 Vue 或 Svelte 适配器等客户端功能的完整细节，请查看 [Inertia 文档](https://inertiajs.com/docs/v3)。

<a name="the-inertia-middleware"></a>
## Inertia 中间件

你在 `src/http/middleware` 中的 `HandleInertiaRequests` 中间件里配置 Inertia。它实现了 `inertia::Middleware` trait，该 trait 的所有方法都有默认实现，因此你只需覆盖自己需要的部分。默认情况下，新应用会与每个页面共享应用名称，并使用 `Error` 页面组件渲染错误：

```rust
use laravel::inertia::{self, Props, props};
use laravel::prelude::*;

pub struct HandleInertiaRequests;

impl inertia::Middleware for HandleInertiaRequests {
    async fn share(&self, _request: &Request) -> laravel::Result<Props> {
        Ok(props! {
            name => laravel::config().app.name.clone(),
        })
    }

    fn error_page(&self) -> Option<&str> {
        Some("Error")
    }
}
```

该 trait 的其他方法用于自定义[根视图](#using-another-root-view)和[资源版本](#asset-versioning)，`configure` 则调整[历史记录加密](#history-encryption)等设置。

新应用会在 `src/app.rs` 中把 `HandleInertiaRequests` 注册到 `web` [中间件组](/rust/docs/middleware#middleware-groups)上：

```rust
.with_middleware(|middleware, _| {
    middleware.web(|web| {
        web.append(inertia::middleware(HandleInertiaRequests));
    });
})
```

Inertia 只对运行了 `HandleInertiaRequests` 的路由生效。在 `web` 组之外的路由（例如 `api` 路由）上调用 `inertia::render` 会返回服务器错误。

<a name="the-root-view"></a>
## 根视图

用户第一次访问你的应用时，会收到一个完整的 HTML 文档，称为根视图，它负责引导前端并挂载页面。之后的访问只获取下一个页面的 JSON 数据。默认情况下，根视图是 `resources/views/app.html`：

```html
<!DOCTYPE html>
<html lang="en">
    <head>
        <meta charset="utf-8">
        {{ vite_react_refresh() }}
        {{ vite("resources/js/app.tsx", "resources/js/pages/" ~ page.component ~ ".tsx") }}
        {{ inertia_head }}
    </head>
    <body>
        {{ inertia }}
    </body>
</html>
```

| 根视图中的内容 | 渲染结果 |
| --- | --- |
| `{{ inertia }}` | Inertia 挂载页面的根元素。 |
| `{{ inertia_head }}` | 页面的 [head 元数据](/rust/docs/head#in-inertia-pages)。 |
| `{{ page }}` | 包含 `component`、`props`、`url` 和 `version` 的页面对象。 |
| `{{ vite(...) }}` | Vite 入口点的资源标签。 |
| `{{ vite_react_refresh() }}` | Vite 开发服务器运行期间的 React Fast Refresh。 |

根视图是一个标准的[视图](/rust/docs/views)。它可以访问[与所有视图共享的数据](/rust/docs/views#sharing-data-with-all-views)，也可以继承布局。若只想为单次响应向根视图传递数据，而不把它作为 Inertia prop 发送，请在 `render` 后链式调用 `with_view_data`：

```rust
inertia::render("Dashboard", ()).with_view_data("theme", "dark")
```

在[调试模式](/rust/docs/configuration#debug-mode)之外，Laravel 会在启动时缓存根视图和 Vite 的 manifest，因此重新构建前端资源后需要重启应用。

<a name="using-another-root-view"></a>
### 使用其他根视图

要渲染其他模板作为根视图，请覆盖 `HandleInertiaRequests` 上的 `root_view`，并把视图名称传给 `page.view`：

```rust
use laravel::inertia::{self, RootPage};
use laravel::view::Html;

impl inertia::Middleware for HandleInertiaRequests {
    fn root_view(&self, page: &RootPage<'_>) -> laravel::Result<Html> {
        page.view("layouts.inertia").render()
    }
}
```

<a name="rendering-pages"></a>
## 渲染页面

要从处理器渲染 Inertia 页面，请调用 `inertia::render`，传入页面组件的名称和它的 props：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::User;

pub async fn show(user: User) -> Page {
    inertia::render("Users/Show", props! { user })
}
```

页面组件位于 `resources/js/pages`，因此 `"Users/Show"` 会渲染 `resources/js/pages/Users/Show.tsx`。

如果页面除了[共享数据](#shared-data)之外不需要其他 props，请把 `()` 作为第二个参数传给 `inertia::render("Dashboard", ())`。如果页面根本不需要处理器，可以直接用 [`route.inertia("/about", "About")`](/rust/docs/routing#view-and-inertia-routes) 注册。

<a name="props"></a>
### props

使用 `props!` 宏构建 props，它的用法与视图的 `data!` 类似。它既可以按名称接收局部变量，也接受 `name => value` 键值对。对于不是合法 Rust 标识符的键（例如用于嵌套 props 的点号路径），请加引号：

```rust
inertia::render(
    "Users/Show",
    props! { user, can_edit => true, "auth.permissions" => ["edit"] },
)
```

键会保留你书写时的大小写，因此 `can_edit` 仍然是 `can_edit`。如果你的前端期望 camelCase，请写成 `canEdit => can_edit`。单独列出的变量会以借用方式传入，之后你仍可继续使用它；而 `name => value` 键值对会获取所有权，除非你传入 `&value`。

你可以在 `props!` 内使用 `if`、`else if`、`else` 和 `if let` 块来有条件地包含 props：

```rust
inertia::render("Users/Show", props! {
    user,
    if user.is_admin {
        can_edit => true,
    }
    if let Some(team) = &user.team {
        team,
    }
})
```

`if` 条件为假的块中的 prop 会被完全省略，而不是以 `null` 发送（这与 `Option::None` 值不同）。如果条件表达式在一个分支返回 `inertia::once` 之类的 prop 辅助值，在另一个分支返回 `null`，请使用 `inertia::null()`，让两个分支具有相同的 `Prop` 类型：

```rust
inertia::render("Users/Show", props! {
    user => if let Some(user) = user {
        inertia::once(async move || user)
    } else {
        inertia::null()
    },
})
```

如果你更喜欢有类型的结构体，也可以把任何 `Serialize` 结构体传给 `inertia::render`，而不使用 `props!`：

```rust
#[derive(Serialize)]
struct ShowProps {
    user: User,
    can_edit: bool,
}

inertia::render("Users/Show", ShowProps { user, can_edit: true })
```

每个 prop 都会发送到浏览器，任何检查页面的人都能看到。只发送页面需要的内容，并用 `#[serde(skip)]` 标记模型中的私有字段。`PasswordHash` 和 `RememberToken` 没有实现 `Serialize`，因此绝不会意外暴露在 props 中。

<a name="deferred-props"></a>
### 延迟 props

当页面包含不应拖慢初始渲染的昂贵数据时（例如用户的文章或仪表盘分析数据），请用 `inertia::defer` 包装它。Inertia 会在第一次响应中省略该 prop，并在页面挂载后立即通过后台请求自动获取它：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::{Post, User};

pub async fn show(user: User) -> Page {
    let user_id = user.id;

    inertia::render("Users/Show", props! {
        user,
        posts => inertia::defer(async move || {
            Post::query().filter(Post::user_id.eq(user_id)).get().await
        }),
    })
}
```

由于 prop 回调在处理器返回之后才运行，它们不能借用处理器中的局部变量。请用 `async move` 捕获拥有所有权的值，把处理器还要用到的内容（例如上面的 `user_id`）复制或克隆一份。

在前端，用 Inertia 的 `<Deferred>` 组件包裹延迟内容，并传入 `fallback` 元素，在 prop 加载期间显示：

```tsx
import { Deferred } from "@inertiajs/react";

type User = { id: number; name: string };
type Post = { id: number; title: string };

export default function Show({ user, posts }: { user: User; posts?: Post[] }) {
    return (
        <div>
            <h1>{user.name}</h1>

            <Deferred data="posts" fallback={<div>Loading posts...</div>}>
                <ul>
                    {posts?.map((post) => (
                        <li key={post.id}>{post.title}</li>
                    ))}
                </ul>
            </Deferred>
        </div>
    );
}
```

默认情况下，页面上的所有延迟 props 会在同一个后续请求中一起获取。要在另一个并行请求中获取较慢的 props，请用 `.group(...)` 把它们分配到指定的组。你还可以链式调用 `.rescue()`，这样某个 prop 失败时不会阻止该请求中的其他 props 加载：

```rust
posts => inertia::defer(async move || {
    Post::query().filter(Post::user_id.eq(user_id)).get().await
})
.group("posts")
.rescue(),
```

<a name="load-when-visible"></a>
### 可见时加载

有时页面下方的内容（例如评论或相关条目）只有在用户真正滚动到那里时才需要加载。请把服务端的 `inertia::optional` 与前端的 Inertia `<WhenVisible>` 组件搭配使用：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::{Comment, Post};

pub async fn show(post: Post) -> Page {
    let post_id = post.id;

    inertia::render("Posts/Show", props! {
        post,
        comments => inertia::optional(async move || {
            Comment::query().filter(Comment::post_id.eq(post_id)).get().await
        }),
    })
}
```

在前端，`<WhenVisible>` 会用 `IntersectionObserver` 监视该元素，一旦它进入视口就自动请求 `comments` prop：

```tsx
import { WhenVisible } from "@inertiajs/react";

export default function Show({ post, comments }: { post: Post; comments?: Comment[] }) {
    return (
        <article>
            <h1>{post.title}</h1>
            <p>{post.body}</p>

            <WhenVisible data="comments" fallback={<div>Loading comments...</div>}>
                <ul>
                    {comments?.map((comment) => (
                        <li key={comment.id}>{comment.body}</li>
                    ))}
                </ul>
            </WhenVisible>
        </article>
    );
}
```

你可以传入以像素为单位的 `buffer` prop（例如 `buffer={500}`），让数据在用户滚动到该元素之前就开始加载。

<a name="lazy-deferred-and-other-props"></a>
### 惰性 props 及其他 props

除了延迟 props，Inertia 还提供了一些 prop 辅助方法，用来控制每个 prop 何时求值，以及客户端在局部重载期间如何更新它（例如用户更改过滤器时调用 `router.reload({ only: ['posts'] })`）：

| prop | 行为 |
| --- | --- |
| `inertia::lazy(async \|\| { .. })` | 仅在响应包含该 prop 时求值。 |
| `inertia::optional(..)` | 仅在局部重载明确请求它时发送。 |
| `inertia::always(value)` | 包含在每个响应中，即使是没有请求它的局部重载。 |
| `inertia::merge(value)` | 在客户端追加到现有 prop 值上，例如用于「加载更多」列表。 |
| `inertia::once(..)` | 只解析一次并缓存在客户端。链式调用 `.until(7.days())` 可在一段时间后过期，或调用 `.fresh_if(cond)` 按条件强制刷新。 |
| `inertia::scroll_with(async \|\| { .. })` | 把[分页器](/rust/docs/pagination#infinite-scroll)包装成 Inertia `<InfiniteScroll>` 组件所需的形式（`inertia::scroll(paginator)` 则包装你已经获取的分页器）。 |

你可以在任何 prop 上链式调用 `.when(condition, |prop| ..)`，按条件应用修饰符。任何 prop 回调都可以返回 `laravel::Result` 并使用 `?`。Laravel 处理回调错误的方式与处理处理器错误相同，因此 `or_abort` 在回调里同样可用。

<a name="shared-data"></a>
## 共享数据

有些数据属于每个页面，例如导航栏中显示的已登录用户。与其从每个处理器传递它，不如从 `HandleInertiaRequests::share` 返回，让每个页面在自身 props 之外都能收到它。由于 `share` 是异步的并返回 `laravel::Result`，它可以查询数据库并使用 `?`。共享数据要保持精简，因为每个 Inertia 响应都会携带它。

要共享已登录用户，请调用 [`request.user()`](/rust/docs/authentication#retrieving-the-logged-in-user)。访客会收到 `null`：

```rust
use laravel::inertia::{self, Props, props};
use laravel::prelude::*;
use serde_json::json;

use crate::models::User;

impl inertia::Middleware for HandleInertiaRequests {
    async fn share(&self, request: &Request) -> laravel::Result<Props> {
        let user: Option<User> = request.user().await?;

        Ok(props! {
            auth => json!({ "user": user }),
        })
    }
}
```

`share` 会在每个请求中、在你的处理器之前运行。如果某个共享 prop 计算起来很昂贵，或者可能被你的处理器修改（例如会话中保存的购物车数量），请用 [`inertia::lazy`](#lazy-deferred-and-other-props) 包装它，让 Inertia 在你的处理器返回后渲染页面时才求值。由于惰性回调不能借用 `request`，请克隆 `Session` 句柄（它与请求共享会话数据）并移入闭包：

```rust
async fn share(&self, request: &Request) -> laravel::Result<Props> {
    let session = request.session()?.clone();

    Ok(props! {
        cartCount => inertia::lazy(async move || {
            session.get::<Vec<String>>("cart").unwrap_or_default().len()
        }),
    })
}
```

由于 `share` 会在你的处理器运行之前读取已认证用户，在让用户登录或退出之后务必进行重定向，这样下一个页面才能收到更新后的用户。

<a name="links-and-prefetching"></a>
## 链接与预取

要在页面之间导航而不触发浏览器整页刷新，请用 Inertia 的 `<Link>` 组件代替标准的 `<a>` 标签：

```tsx
import { Link } from "@inertiajs/react";

export default function Navigation() {
    return (
        <nav>
            <Link href="/dashboard">Dashboard</Link>
            <Link href="/posts">Posts</Link>
            <Link href="/logout" method="post" as="button">
                Log out
            </Link>
        </nav>
    );
}
```

当链接使用 `GET` 以外的方法（例如 `POST` 或 `DELETE`）时，请传入 `as="button"`，让 Inertia 渲染 `<button>` 元素而不是锚点标签。

<a name="prefetching"></a>
### 预取

要让导航感觉是瞬时的，可以给任何 `<Link>` 添加 `prefetch` prop。默认情况下，当用户将鼠标悬停在链接上超过 75 毫秒时，Inertia 会预取目标页面的数据，并短暂缓存响应，这样点击链接时就能立即渲染：

```tsx
import { Link } from "@inertiajs/react";

<Link href="/dashboard" prefetch>
    Dashboard
</Link>
```

要在链接挂载时立即预取页面，而不是等待悬停，请传入 `prefetch="mount"`。你还可以用 `cacheFor` 自定义预取响应的缓存时长：

```tsx
<Link href="/dashboard" prefetch="mount" cacheFor="1m">
    Dashboard
</Link>
```

由于用户可能只是悬停链接而没有点击，你可以在 Rust 处理器中检查 [`request.prefetch()`](/rust/docs/requests#content-negotiation)，跳过增加页面浏览计数之类的副作用。

<a name="forms"></a>
## 表单

Inertia 的 `<Form>` 组件和 `useForm` hook 会向你的 Laravel 处理器提交标准 HTTP 请求，而不触发浏览器整页刷新。你的处理器验证输入、保存数据并返回重定向，Inertia 会自动更新页面（或显示验证错误）。

对大多数表单来说，Inertia 的 `<Form>` 组件用起来就像标准的 HTML `<form>`，同时通过渲染 prop 暴露 `errors`、`processing` 等状态：

```tsx
import { Form } from "@inertiajs/react";

export default function CreatePost() {
    return (
        <Form action="/posts" method="post">
            {({ errors, processing }) => (
                <>
                    <div>
                        <input type="text" name="title" placeholder="Title" />
                        {errors.title && <p>{errors.title}</p>}
                    </div>

                    <div>
                        <textarea name="body" placeholder="Write your post..." />
                        {errors.body && <p>{errors.body}</p>}
                    </div>

                    <button type="submit" disabled={processing}>
                        {processing ? "Publishing..." : "Publish"}
                    </button>
                </>
            )}
        </Form>
    );
}
```

当你需要以编程方式控制表单状态时（例如动态修改字段或在提交后重置值），请改用 `useForm` hook：

```tsx
import { useForm } from "@inertiajs/react";

export default function CreatePost() {
    const { data, setData, post, processing, errors } = useForm({
        title: "",
        body: "",
    });

    function submit(event: React.FormEvent) {
        event.preventDefault();
        post("/posts");
    }

    return (
        <form onSubmit={submit}>
            <div>
                <input
                    type="text"
                    value={data.title}
                    onChange={(event) => setData("title", event.target.value)}
                />
                {errors.title && <p>{errors.title}</p>}
            </div>

            <div>
                <textarea
                    value={data.body}
                    onChange={(event) => setData("body", event.target.value)}
                />
                {errors.body && <p>{errors.body}</p>}
            </div>

            <button type="submit" disabled={processing}>
                Publish
            </button>
        </form>
    );
}
```

在服务端，你的处理器用 `Valid<T>` 验证提交内容、保存记录并返回重定向：

```rust
use laravel::model::create;
use laravel::prelude::*;

use crate::models::{Post, User};

#[laravel::input(fills = Post)]
#[validate(authenticated)]
pub struct NewPost {
    #[validate(required, max_length(255))]
    pub title: String,
    #[validate(required)]
    pub body: String,
}

pub async fn store(
    Authenticated(user): Authenticated<User>,
    Valid(input): Valid<NewPost>,
) -> laravel::Result<Redirect> {
    let post = create!(Post { user: &user, ..input }).await?;

    Ok(redirect!(posts::show, &post))
}
```

如果验证失败，Laravel 会自动重定向回去，并填充页面上的 `errors`，让 `<Form>` 和 `useForm` 立即显示每个字段的错误，同时保留用户输入的内容。

> [!NOTE]
> 想进一步了解文件上传、重置字段、脏状态以及其他客户端表单选项，请查看 [Inertia 表单文档](https://inertiajs.com/docs/v3/the-basics/forms)。

<a name="validation-errors"></a>
### 验证错误

使用 [有类型的验证](/rust/docs/validation) 配合 `Valid<T>` 或 `request.validate::<T>().await?` 来验证表单提交。验证失败时，Laravel 会自动重定向回去，并填充页面的 `errors` prop，让 Inertia 的表单辅助方法显示每个字段的错误。

如果你的处理器发现了验证规则没有捕获的错误（例如名称已被占用），请用 `invalid!` 返回它，它会自动重定向回去并填充 `errors` prop：

```rust
use laravel::validation::invalid;

invalid!(name => "This name is already in use.");
```

<a name="flash-data"></a>
### 闪存数据

保存表单后，你通常想在下一个页面显示 toast 或确认横幅。请调用 `inertia::flash`，它的用法类似[会话闪存数据](/rust/docs/session#flash-data)，但会把值放进页面的 `flash` 字段而不是 props 中，因此用户用浏览器的后退按钮导航时，消息不会再次出现：

```rust
use laravel::inertia;
use laravel::prelude::*;

pub async fn store() -> laravel::Result<Redirect> {
    // 创建用户...

    inertia::flash("toast", "User created!")?;

    Ok(Redirect::back())
}
```

闪存的值可以是任何能序列化为 JSON 的类型。要把数据闪存到你直接渲染的页面上，请在 `inertia::render` 后链式调用 `flash`：

```rust
inertia::render("Users/Index", props! { users }).flash("toast", "Welcome back!")
```

如果你想在一次链式调用中同时闪存消息并重定向，可以把 `Inertia` 作为处理器参数：

```rust
use laravel::inertia::{HttpResponse, Inertia};

pub async fn update(inertia: Inertia) -> HttpResponse {
    // 更新用户...

    inertia.flash("toast", "User updated!").back()
}
```

在你的 React 布局中，从 `usePage().flash` 读取闪存值。Inertia 默认把闪存值类型定为 `unknown`，因此在渲染 `toast` 之前请先确认它是字符串：

```tsx
import { usePage } from '@inertiajs/react';
import type { ReactNode } from 'react';

export default function Layout({ children }: { children: ReactNode }) {
    const { toast } = usePage().flash;

    return (
        <main>
            {typeof toast === 'string' && <div role="status">{toast}</div>}
            {children}
        </main>
    );
}
```

<a name="redirects"></a>
### 重定向

在 Inertia 处理器中照常使用 [`Redirect`](/rust/docs/responses#redirects) 进行重定向。在 `PUT`、`PATCH` 或 `DELETE` 请求之后，Laravel 会自动把 `302` 重定向转换为 `303`，让浏览器用 `GET` 请求跟随重定向。

由于 Inertia 的 XHR 访问无法跟随指向其他域名的重定向，当你重定向到外部 URL（例如 Stripe 结账页面）或想强制整页刷新时，请返回 `inertia::location`：

```rust
use laravel::inertia::{self, HttpResponse};

pub async fn billing() -> laravel::Result<HttpResponse> {
    inertia::location("https://billing.stripe.com/p/session/test_123")
}
```

<a name="polling"></a>
## 轮询

当页面需要按固定间隔保持更新，又不想搭建 WebSocket 时，请使用 Inertia 的 `usePoll` hook。传入以毫秒为单位的轮询间隔，Inertia 会按该计划自动重新加载页面，并在组件卸载时停止轮询：

```tsx
import { usePoll } from "@inertiajs/react";

export default function Dashboard({ stats }: { stats: Stats }) {
    usePoll(5000);

    return <div>Active users: {stats.activeUsers}</div>;
}
```

如果每次轮询只刷新特定的 props，请把局部重载选项作为第二个参数传入。你也可以解构出 `start` 和 `stop` 来手动控制轮询：

```tsx
import { usePoll } from "@inertiajs/react";

export default function Notifications({ notifications }: { notifications: Notification[] }) {
    const { start, stop } = usePoll(
        5000,
        { only: ["notifications"] },
        { autoStart: false },
    );

    return (
        <div>
            <button onClick={start}>Start polling</button>
            <button onClick={stop}>Stop polling</button>
        </div>
    );
}
```

<a name="live-props"></a>
## 实时 props

有些页面显示的值会在用户查看期间发生变化，例如订单状态或未读通知数量。当页面收到匹配的[广播事件](/rust/docs/broadcasting)时，实时 prop 会自动刷新。默认情况下，Inertia 客户端会为该 prop 触发局部重载，以便从你的处理器获取最新值。

要让某个 prop 变成实时 prop，请把 `inertia::on(&event)` 传给它的 `live` 方法。该 prop 会监听事件广播的所有频道：

```rust
use laravel::event::Event;
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

use crate::models::Order;

#[derive(Event)]
#[event(broadcast(private = "orders.{order_id}"))]
pub struct OrderUpdated {
    pub order_id: i64,
}

pub async fn show(Params(order_id): Params<i64>) -> laravel::Result<Page> {
    Ok(inertia::render("Orders/Show", props! {
        order => inertia::lazy(async move || Order::find(order_id).await)
            .live(inertia::on(&OrderUpdated { order_id })?),
    }))
}
```

`inertia::on` 只检查事件的频道名称和事件名，不会分发事件。要响应多个事件刷新同一个 prop，请为每个事件各调用一次 `.live(...)`。实时 props 也可以是 `defer`、`optional`、`once` 或 `always`，但 `merge` props 不能是实时的。

<a name="set-up-the-client"></a>
### 配置客户端

实时 props 需要 Inertia 前端客户端 `3.11` 或更高版本，以及传给 `createInertiaApp` 的 `live` 选项的传输层。在 React 中使用 Reverb 时，请先[安装并配置 Echo](/rust/docs/broadcasting#installing-echo)，然后在 `resources/js/app.tsx` 中传入 `echo()` 传输层：

```js
import { createInertiaApp } from '@inertiajs/react';
import { echo } from '@inertiajs/react/echo';
import { configureEcho } from '@laravel/echo-react';

configureEcho({
    broadcaster: 'reverb',
    namespace: false,
});

createInertiaApp({
    live: echo(),
    // ...
});
```

Inertia 会在用户于页面之间导航时自动订阅和取消订阅。私有频道和存在频道需要频道授权；想了解更多，请查看广播指南中关于[授权订阅](/rust/docs/broadcasting#authorizing-subscriptions)的一节。

要在本地测试实时 props，请把[广播](/rust/docs/broadcasting#configuration)配置为使用 Reverb，并在应用和队列工作进程旁边运行 `laravel reverb:start`。想进一步了解如何运行本地服务器，请查看 [WebSocket 指南](/rust/docs/websockets)。

<a name="listen-on-one-channel"></a>
### 监听单个频道

默认情况下，实时 prop 会监听其事件广播的所有频道。如果 `OrderUpdated` 同时在 `orders.42` 和 `orders` 上广播，那么任何订单变化时该 prop 都会刷新。要只监听某个特定频道，或者在不构造事件值的情况下订阅，请使用 `inertia::on_channel`：

```rust
use laravel::broadcast::Channel;

orders => inertia::defer(async || Order::all().await)
    .live(inertia::on_channel::<OrderUpdated>(Channel::private("orders")?)),
```

`on_channel` 使用由 `#[derive(Event)]` 生成的事件名。如果你的事件手动覆盖了 `broadcast_as`，请改用 `inertia::on` 并传入事件实例。

<a name="throttle-refreshes"></a>
### 限制刷新频率

默认情况下，Inertia 客户端每个实时 prop 每秒最多刷新一次。要为特定 prop 更改该间隔，请链式调用 `.throttle(...)` 并传入时长。间隔期间收到的事件会合并为一次刷新：

```rust
orders => inertia::defer(async || Order::all().await)
    .live(inertia::on_channel::<OrderUpdated>(Channel::private("orders")?))
    .throttle(5.seconds()),
```

<a name="broadcast-new-values"></a>
### 广播新值

默认情况下，每个监听该事件的已打开标签页都会向你的服务器发送局部重载请求，如果某个仪表盘同时在上千个浏览器中打开，就可能造成流量峰值。要把更新后的 prop 值直接放进广播载荷中推送，请在[自定义 `Broadcast` 实现](/rust/docs/broadcasting#custom-broadcasts)中实现 `broadcast_props`，以 prop 名称为键：

```rust
use laravel::broadcast::{Broadcast, Channel};
use laravel::event::Event;
use serde_json::{Value, json};

#[derive(Event)]
#[event(broadcast)]
pub struct OrderUpdated {
    pub order_id: u64,
    pub status: String,
}

impl Broadcast for OrderUpdated {
    fn broadcast_on(&self) -> laravel::Result<Vec<Channel>> {
        Ok(vec![Channel::private(format!("orders.{}", self.order_id))?])
    }

    fn broadcast_props(&self) -> laravel::Result<Value> {
        Ok(json!({ "order": { "id": self.order_id, "status": self.status } }))
    }
}
```

Inertia 客户端会直接在浏览器中更新这些 props，而不额外发起 HTTP 请求。

Inertia 客户端会在每个请求中发送页面的 socket ID，因此用 `broadcast::event(event).to_others()` 分发事件会跳过触发本次变化的标签页的刷新。想进一步了解广播分发选项，请查看广播指南中关于[分发选项](/rust/docs/broadcasting#dispatch-options)的一节。

> [!WARNING]
> 频道上的每个订阅者都会收到完全相同的广播载荷。只广播每个订阅者都有权查看的 prop 值，并让按用户区分的数据通过普通的局部重载来刷新。

<a name="error-pages"></a>
## 错误页面

当发生错误或访客请求不存在的 URL 时，你通常希望错误页面与应用布局保持一致。从 `HandleInertiaRequests::error_page` 返回组件名称，即可用该 Inertia 组件渲染错误：

```rust
use laravel::inertia;

impl inertia::Middleware for HandleInertiaRequests {
    fn error_page(&self) -> Option<&str> {
        Some("Error")
    }
}
```

你的 `Error` 组件会收到一个 `error` prop，其中包含错误的 `status` 和 `message`（与内置[错误页面](/rust/docs/errors#error-pages)显示的消息一致），同时还会收到共享 props。请在 `Error` 中把共享 props 视为可选的，因为任何解析失败的共享 prop 都会从错误页面中省略。需要 JSON 的 API 请求仍然会收到 JSON，[调试模式](/rust/docs/errors#debug-mode)下的服务器故障也仍会显示调试页面。

在运行了 `HandleInertiaRequests` 的路由上，该组件会取代 HTML [错误视图](/rust/docs/errors#error-pages)。由于未匹配的 URL 不会运行路由中间件，新应用会在 `src/routes/web.rs` 末尾加上 `route.fallback(async || laravel::abort(404))`，让 `404` 页面也能通过你的 Inertia `Error` 组件渲染。

<a name="rendering-an-error-as-a-page"></a>
### 把错误渲染为页面

要用专门的 Inertia 页面渲染特定类型的错误（例如带有更新账单信息链接的银行卡被拒页面），请在 `src/app.rs` 中注册错误[渲染器](/rust/docs/errors#rendering-errors)，并通过 `request.inertia()` 渲染页面：

```rust
use laravel::inertia::props;
use laravel::prelude::*;
use serde_json::json;

#[derive(Debug, thiserror::Error)]
#[error("Your card was declined.")]
pub struct CardDeclined {
    pub code: String,
}

Application::configure()
    .with_errors(|errors, _| {
        errors
            .status::<CardDeclined>(402)
            .render(|error: &CardDeclined, request, status| {
                if request.wants_json() {
                    let body = json!({
                        "message": error.to_string(),
                        "code": error.code,
                    });

                    return Some((status, Json(body)).into_response());
                }

                let page = request
                    .inertia()?
                    .render("Billing/CardDeclined", props! { code => &error.code });

                Some((status, page).into_response())
            });
    })
```

对于没有运行 `HandleInertiaRequests` 的路由，`request.inertia()` 会返回 `None`，因此 `?` 会在这些路由上回退到 Laravel 的默认错误渲染。

<a name="expired-pages"></a>
### 页面过期

未通过 [CSRF 防护](/rust/docs/csrf#how-laravel-protects-your-application)的请求会收到 `419 Page Expired` 响应。使用 HTTPS 的现代浏览器会通过来源验证，但在纯 HTTP 或较旧的浏览器上，如果用户的会话在表单打开期间过期，就会收到 `419`。由于 CSRF 防护在 `HandleInertiaRequests` 之前运行，Laravel 会渲染内置的 `419` 页面，Inertia 客户端则会在表单上方的模态框中显示它。

为了获得更顺畅的体验，请在 `src/app.rs` 中注册[响应器](/rust/docs/errors#adjusting-every-error-response)，带着提示把用户重定向回他们的表单：

```rust
use laravel::prelude::*;

Application::configure()
    .with_errors(|errors, _| {
        errors.respond(|response, _error, request| {
            if response.status() == 419 && request.header("X-Inertia").is_some() {
                return Redirect::back()
                    .status(303)
                    .with("status", "The page expired. Please try again.")
                    .into_response();
            }

            response
        });
    })
```

请同时保留 `X-Inertia` 请求头检查和 `303` 状态码：

- 检查 `X-Inertia` 可以把重定向限制在 Inertia 访问中，这样 JSON 客户端仍会收到 `419` JSON 响应，跨站表单提交也仍会收到错误页面。
- 返回 `303` 指示浏览器用 `GET` 请求跟随重定向。由于 `HandleInertiaRequests` 尚未运行，Laravel 还没有为 `PUT`、`PATCH` 或 `DELETE` 请求把 `302` 转换为 `303`，而 `302` 会重复原来的请求方法。

由于 `HandleInertiaRequests` 尚未运行，请使用 `Redirect::with` 把提示存储为[会话闪存数据](/rust/docs/session#flash-data)。要显示提示，请在 `HandleInertiaRequests::share` 中从会话读取 `status`。目标页面会以 `props.status` 收到提示，而不是放在 `flash` 字段中：

```rust
async fn share(&self, request: &Request) -> laravel::Result<Props> {
    Ok(props! {
        status => request.session()?.get::<String>("status"),
    })
}
```

<a name="history-encryption"></a>
## 历史记录加密

Inertia 会把每个页面的 props 缓存在浏览器的历史状态中，这样后退按钮无需请求服务器就能立即恢复之前的页面。然而，用户退出登录后，按下后退按钮的人仍可能看到其会话中的私有页面。为防止这种情况，请在 `HandleInertiaRequests::configure` 中启用历史记录加密：

```rust
use laravel::inertia;

impl inertia::Middleware for HandleInertiaRequests {
    fn configure(&self, config: inertia::Config) -> inertia::Config {
        config.encrypt_history(true)
    }
}
```

然后在用户[退出登录](/rust/docs/authentication#logging-out)时调用 `inertia::clear_history()?`。Inertia 会丢弃加密密钥，浏览器后退按钮便无法再解密之前访问过的页面。

如果你只想加密特定页面，请保持 `configure` 不变，在 `inertia::render` 后链式调用 `.encrypt_history(true)`：

```rust
inertia::render("Billing/Invoices", props! { invoices }).encrypt_history(true)
```

历史记录加密依赖浏览器的 Web Crypto API，该 API 仅在 HTTPS 和 `localhost` 下可用。

<a name="asset-versioning"></a>
## 资源版本管理

当你部署新的前端资源时，已经打开应用的用户仍在运行旧的 JavaScript。Inertia 会在他们下次访问时检测到版本不匹配，并执行整页刷新，让他们自动用上新资源。

默认情况下，Laravel 通过对 Vite 构建 manifest 做哈希来计算资源版本。如果你想提供自己的资源版本，请覆盖 `HandleInertiaRequests` 上的 `version`：

```rust
use laravel::inertia;

impl inertia::Middleware for HandleInertiaRequests {
    fn version(&self) -> Option<String> {
        Some(env!("CARGO_PKG_VERSION").to_owned())
    }
}
```

<a name="server-side-rendering"></a>
## 服务端渲染

在没有服务端渲染的情况下，访客首次加载页面时只会收到一个空的根容器，直到浏览器下载并执行你的 JavaScript bundle。服务端渲染（SSR）会在服务器上渲染这份初始 HTML，让浏览器和搜索引擎立即收到完整的标记。

SSR 默认关闭。请在 `.env` 中启用它：

```ini
INERTIA_SSR=true
```

在本地开发期间，Vite 会按需渲染你的页面。在生产环境中，请用 `npm run build:ssr` 构建 SSR bundle，并用 `node bootstrap/ssr/app.js` 在 Laravel 二进制文件旁边运行 SSR 服务器。请确保在启动应用之前 bundle 已经存在，因为在调试模式之外，Laravel 只在启动时检查一次。

如果 SSR 服务器无法访问或页面渲染失败，Laravel 会自动回退到常规的客户端渲染。

> [!NOTE]
> 如果你部署到 [Laravel Cloud](https://laravel.com/cloud)，Cloud 可以自动为你构建并运行 Inertia SSR 服务器，无需额外的服务器管理。

<a name="testing-pages"></a>
## 测试页面

在 [HTTP 测试](/rust/docs/testing)中，对测试响应调用 `assert_inertia()`，即可针对渲染的页面组件和 props 进行断言：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_user_page_shows_the_user(app: Application) {
    app.get("/users/1")
        .await
        .assert_inertia()
        .component("Users/Show")
        .has("user")
        .equals("user.name", "Taylor")
        .missing("user.password");
}
```

prop 路径支持「点」语法，例如 `user.name` 或 `users.0.name`。调用 `component(...)` 还会检查 `resources/js/pages` 中是否存在匹配的页面文件，因此组件名拼错会导致测试失败。

| 断言 | 断言内容 |
| --- | --- |
| `component(name)`、`url(url)`、`version(version)` | 页面的组件、URL 或资源版本。 |
| `has(path)`、`missing(path)` | 某个 prop 存在或不存在。 |
| `has_any(&[..])` | 所列 props 中至少有一个存在。 |
| `equals(path, value)` | prop 的值（对象比较时忽略键的顺序）。 |
| `satisfies(path, \|value: T\| ..)` | prop 能反序列化为 `T` 并满足闭包，例如 `\|views: u64\| views > 10`。 |
| `contains(path, item)` | 列表项或对象值完整等于 `item`。如需部分检查，请使用 `satisfies`。 |
| `has_count(path, count)`、`has_count_in(path, 1..=3)` | 列表或对象 prop 包含多少项。 |
| `deferred(group, &[..])` | 某个组中被延迟的 props。 |
| `flash(path, value)`、`has_flash(path)`、`missing_flash(path)` | 页面的闪存数据。 |
| `scope(path, ..)`、`first(path, ..)`、`each(path, ..)` | 嵌套对象或列表项中的 props，如下面的[作用域断言](#scoping-assertions)所示。 |

<a name="scoping-assertions"></a>
### 作用域断言

要断言嵌套对象，请用 `scope` 进入该对象。闭包内的路径相对于被作用域的 prop。使用 `first` 进入列表的第一项，使用 `each` 对列表中的每一项进行断言：

```rust
app.get("/posts")
    .await
    .assert_inertia()
    .has_count("posts", 2)
    .first("posts", |post| {
        post.equals("title", "Hello")
            .satisfies("views", |views: u64| views > 10)
            .scope("author", |author| author.equals("name", "Taylor").etc())
    })
    .each("posts", |post| post.has("id").missing("author.email").etc());
```

如果作用域对象中有任何 prop 未被断言，作用域闭包就会失败，从而捕获意外混入页面的 props。当你想允许剩余 props 而不逐个断言时，请在作用域末尾调用 `etc()`。

<a name="testing-partial-reloads"></a>
### 测试局部重载

要测试页面在[局部重载](#lazy-deferred-and-other-props)期间的行为，请直接重载已断言的页面。`reload_only` 只请求指定的 props（对应 `router.reload({ only: [..] })`），`reload_except` 请求除所列之外的所有 props，`reload` 则重载整个页面。每次重载都会复用原始请求的请求头、Cookie 和已认证用户：

```rust
let page = app.get("/posts/1").await.assert_inertia();

page.missing("reviews");

page.reload_only(&["reviews"]).await.has_count("reviews", 3);

page.reload_except(&["reviews"]).await.has("post").missing("reviews");
```

要模拟浏览器在初始渲染后获取[延迟 props](#deferred-props)，请调用 `load_deferred_props`；若只想加载特定的延迟组，请调用 `load_deferred_groups`：

```rust
let page = app.get("/dashboard").await.assert_inertia();

page.missing("stats").deferred("default", &["stats"]);

page.load_deferred_props().await.has("stats.visits");

page.load_deferred_groups(&["sidebar"]).await.has("teams");
```
