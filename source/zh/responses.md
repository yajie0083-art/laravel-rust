# 响应

- [简介](#introduction)
- [创建响应](#creating-responses)
    - [字符串与 JSON](#strings-and-json)
    - [HTML](#html)
    - [Inertia](#inertia)
    - [Created 与 No Content](#created-and-no-content)
    - [状态码与响应头](#status-codes-and-headers)
    - [Cookie](#cookies)
- [重定向](#redirects)
    - [重定向到路由](#redirecting-to-routes)
    - [携带闪存会话数据重定向](#redirecting-with-flashed-session-data)
    - [重定向到预期页面](#redirecting-to-the-intended-page)
    - [重定向状态码](#redirect-status-codes)
- [文件](#files)
    - [文件下载](#file-downloads)
    - [文件响应](#file-responses)
    - [生成内容的下载](#downloads-of-generated-content)
- [流式响应](#streamed-responses)
    - [流式 JSON 响应](#streamed-json-responses)
    - [事件流](#event-streams)
- [自定义响应](#responses-of-your-own)
- [测试](#testing)

<a name="introduction"></a>
## 简介

应用中的每个路由和处理器都会返回一个 HTTP 响应，发送回用户的浏览器或 API 客户端。你很少需要手工构造 HTTP 响应，因为 Laravel 会把任何实现了 `IntoResponse` 的值转换成完整的响应。

无论处理器返回的是纯文本、JSON、渲染后的视图、重定向、文件下载还是实时流，Laravel 都会替你处理好状态码、响应头和响应体。

<a name="creating-responses"></a>
## 创建响应

<a name="strings-and-json"></a>
### 字符串与 JSON

最基础的响应是字符串，Laravel 会把它作为纯文本发送：

```rust
use laravel::prelude::*;

pub fn routes(route: &mut Router) {
    route.get("/", async || "Hello World");
}
```

在构建 API 或返回结构化数据时，请把任何 `Serialize` 值包装进 `Json`。Laravel 会序列化该值，并把 `Content-Type` 响应头设置为 `application/json`：

```rust
use laravel::prelude::*;

#[derive(Serialize)]
pub struct Health {
    pub status: &'static str,
    pub version: &'static str,
}

pub async fn health() -> Json<Health> {
    Json(Health {
        status: "ok",
        version: "1.0.0",
    })
}
```

对于临时快速构造的 JSON 载荷，如果为此专门定义一个结构体显得小题大做，你可以改用 `serde_json::json!`：

```rust
use laravel::prelude::*;
use serde_json::{Value, json};

pub async fn status() -> Json<Value> {
    Json(json!({
        "status": "ok",
        "version": "1.0.0",
    }))
}
```

由于[模型](/rust/docs/models)实现了 `Serialize`，你也可以返回包装在 `Json` 中的单个模型或模型列表：

```rust
use laravel::prelude::*;

use crate::models::User;

pub async fn index() -> laravel::Result<Json<Vec<User>>> {
    let users = User::all().await?;

    Ok(Json(users))
}
```

任何标记了 `#[serde(skip)]` 的字段都不会出现在 JSON 输出中。你应用的 `User` 模型就是这样跳过 `password` 和 `remember_token` 字段的，因此它们不会暴露在 JSON 响应里。

<a name="html"></a>
### HTML

当你希望在服务端渲染 HTML 页面时，请返回一个[视图](/rust/docs/views)：

```rust
use laravel::prelude::*;
use laravel::view::View;

pub async fn about() -> View {
    view("about", data! { company => "Laravel" })
}
```

有时你已经有了可信的 HTML，例如构建步骤从 Markdown 生成的服务条款页面。把它包装进 `Html::raw`，就能作为 HTML 原样发送，而不做转义：

```rust
use laravel::view::Html;

pub async fn terms() -> Html {
    Html::raw(include_str!("../../../resources/terms.html"))
}
```

<a name="inertia"></a>
### Inertia

如果你想用 React、Vue 或 Svelte 构建前端，又不想构建和维护一套单独的 API，可以返回 [Inertia](/rust/docs/inertia) 响应，而不是服务端渲染的视图。把前端页面组件的名称及其 props 传给 `inertia::render`：

```rust
use laravel::inertia::{self, Page, props};

use crate::models::Post;

pub async fn show(post: Post) -> Page {
    inertia::render("Posts/Show", props! { post })
}
```

想了解更多关于渲染 Inertia 页面、共享数据以及在前端处理表单的内容，请查看 [Inertia 指南](/rust/docs/inertia)。

<a name="created-and-no-content"></a>
### Created 与 No Content

构建 JSON API 时，你通常会在创建资源后返回 `201 Created`，在删除资源后返回 `204 No Content`。Laravel 提供了 `Created`，用于把值序列化为 JSON 并带上 `201` 状态码；也提供了 `NoContent`，用于发送空的 `204` 响应。

在这个 `posts` 处理器模块中，`NewPost` 是文章的[填充结构体](/rust/docs/models#fill-structs)，`store` 为当前登录用户创建文章，`destroy` 删除路由指定的文章：

```rust
use laravel::http::{Created, NoContent};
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
) -> laravel::Result<Created<Post>> {
    let post = create!(Post { user: &user, ..input }).await?;

    Ok(Created(post))
}

pub async fn destroy(post: Post) -> laravel::Result<NoContent> {
    post.delete().await?;

    Ok(NoContent)
}
```

如果你还想告诉客户端新资源位于何处，可以附加一个带其 URL 的 `Location` 响应头。对 `Created` 调用 `with_header` 会把它变成 `Response`，因此处理器需要返回 `laravel::Result<Response>`：

```rust
pub async fn store(
    Authenticated(user): Authenticated<User>,
    Valid(input): Valid<NewPost>,
) -> laravel::Result<Response> {
    let post = create!(Post { user: &user, ..input }).await?;

    let location = route!(posts::show, &post)?;

    Ok(Created(post).with_header("location", location))
}
```

<a name="status-codes-and-headers"></a>
### 状态码与响应头

有时处理器需要返回 `200 OK` 以外的状态码，例如在把后台导出任务排入队列后返回 `202 Accepted`。要设置状态码，请把它和响应体放在同一个元组中返回：

```rust
use laravel::prelude::*;

pub async fn export() -> (StatusCode, &'static str) {
    // 把导出任务排入队列...

    (StatusCode::ACCEPTED, "Your export is being prepared.")
}
```

你也可以用 `with_status` 修改任何响应的状态码，既可以传 `StatusCode`，也可以传数字状态码。在 `View` 和 `Page` 上，`with_status` 会保留具体的类型：

```rust
pub async fn readiness() -> Response {
    "Database unavailable".with_status(StatusCode::SERVICE_UNAVAILABLE)
}
```

要给任何响应附加响应头，请调用 `with_header`；要一次附加多个响应头，请调用 `with_headers`。你附加的响应头会替换同名的现有响应头，包括视图的 `Content-Type` 这类默认值：

```rust
use laravel::prelude::*;
use laravel::view::View;

pub async fn feed() -> View {
    view("feed", data! {}).with_header("content-type", "application/rss+xml")
}

pub async fn show() -> View {
    view("reports.show", data! {}).with_headers([
        ("cache-control", "no-store"),
        ("x-frame-options", "DENY"),
    ])
}
```

当处理器的不同分支返回不同种类的响应时，Rust 要求处理器返回单一类型。请返回 `Response`，并在每个分支上调用 `.into_response()`。如果处理器还使用了 `?`，请返回 `laravel::Result<Response>`，并把每个分支包装进 `Ok(..)`：

```rust
use laravel::prelude::*;

pub async fn show(request: Request) -> Response {
    let report = json!({ "title": "Q3 Sales", "total": 1_200 });

    if request.wants_json() {
        return Json(report).into_response();
    }

    view("reports.show", data! { report }).into_response()
}
```

<a name="cookies"></a>
### Cookie

有时处理器需要在用户的浏览器中保存一个小值，例如用户偏好的颜色主题。你可以用 `with_cookie` 给任何即将发送的响应附加 Cookie，也可以用 `without_cookie` 提前让 Cookie 过期：

```rust
use laravel::prelude::*;

pub async fn update_theme() -> Redirect {
    Redirect::back().with_cookie(("theme", "dark"))
}

pub async fn forget_theme() -> Redirect {
    Redirect::back().without_cookie("theme")
}
```

想了解更多关于 Cookie 生命周期、属性以及 Laravel 如何加密 Cookie 的内容，请查看 [Cookie 指南](/rust/docs/cookies)。

<a name="redirects"></a>
## 重定向

保存表单或完成某个操作后，你通常会把用户送到另一个页面，而不是直接渲染一个页面。要重定向到某个路径或完整 URL（例如支付服务商的结算页面），请返回 `Redirect::to`。要把用户送回他们来自的页面，请返回 `Redirect::back()`：

```rust
use laravel::prelude::*;

pub async fn dashboard() -> Redirect {
    Redirect::to("/home/dashboard")
}

pub async fn update() -> Redirect {
    // 保存用户的设置...

    Redirect::back()
}
```

当提交的表单无效时，你不需要自己重定向回去。[验证](/rust/docs/validation#validation-responses)会替你处理：把用户重定向回表单，并带上验证错误和他们之前输入的内容。

<a name="redirecting-to-routes"></a>
### 重定向到路由

要重定向到应用中的某个路由，请把[它的处理器](/rust/docs/routing#routes-are-identified-by-their-handlers)传给 `redirect!`（[prelude](/rust/docs/prelude) 中提供）。路由参数的用法与 [`route!`](/rust/docs/urls#route-parameters) 相同：路由没有参数时只传处理器；也可以传位置参数（例如模型），或者传具名的 `key = value` 对。下面这个处理器根据 [`NewPost`](#created-and-no-content) 表单创建文章，然后重定向到新文章的页面：

```rust
use laravel::model::create;
use laravel::prelude::*;

use crate::models::{Post, User};

pub async fn store(
    Authenticated(user): Authenticated<User>,
    Valid(input): Valid<NewPost>,
) -> laravel::Result<Redirect> {
    let post = create!(Post { user: &user, ..input }).await?;

    Ok(redirect!(posts::show, &post))
}
```

要给重定向附加查询参数（例如当前激活的标签页或某个筛选条件），可以直接传具名参数，也可以链式调用 `with_query` 并传入任意 `Serialize` 值（例如键值对或结构体）。要把用户滚动到目标页面的特定位置（例如文章的评论区），请链式调用 `with_fragment`。例如，下面这段会重定向到 `/posts/42?tab=comments#reply`：

```rust
redirect!(posts::show, &post)
    .with_query([("tab", "comments")])
    .with_fragment("reply")
```

当你需要函数而不是宏时，请直接调用 `Redirect::route(handler, params)`。

<a name="redirecting-with-flashed-session-data"></a>
### 携带闪存会话数据重定向

重定向到新页面和[把数据闪存到会话](/rust/docs/session#flash-data)经常一起使用，例如显示一个确认表单已保存的横幅。要为下一次请求闪存一个值，请在重定向对象上链式调用 `with`：

```rust
use laravel::prelude::*;

pub async fn update() -> Redirect {
    // 更新用户的个人资料...

    Redirect::back().with("status", "Profile updated!")
}
```

闪存的值只在下一请求中可用。视图可以用 [`session("status")`](/rust/docs/templates#session-data) 读取它。由于 `with` 会把值存进会话，它只对 `web` 中间件组中的路由有效。

从 Inertia 处理器重定向时，请使用 [`inertia::flash`](/rust/docs/inertia#flash-data)，这样目标页面会在它的 `flash` 字段中收到消息。只有你把值作为 prop 传入，Inertia 页面才能读到 `Redirect::with` 写入的值，例如通过[共享会话键](/rust/docs/inertia#expired-pages)。

<a name="redirecting-to-the-intended-page"></a>
### 重定向到预期页面

当访客访问需要认证的页面时，[`Authenticate`](/rust/docs/authentication#redirecting-guests) 会把这个 URL 存到会话中，并把访客送到你的登录页。登录之后，`Redirect::intended` 会把访客送到他们最初请求的页面。如果会话中没有存储预期 URL，它会回退到你传给它的路由：

```rust
use laravel::prelude::*;

pub async fn store() -> Redirect {
    // 让用户登录...

    Redirect::intended(dashboard::show, ())
}
```

<a name="redirect-status-codes"></a>
### 重定向状态码

默认情况下，重定向会返回 `302 Found` 状态码。如果你需要其他状态码，请把数字或 `StatusCode` 传给 `status`；或者调用 `permanent` 获得 `301 Moved Permanently` 重定向：

```rust
Redirect::to("/login").status(303);
Redirect::to("/new-home").permanent();
```

如果你的应用使用 Inertia，在 `PUT`、`PATCH` 和 `DELETE` 请求之后，Laravel 会[自动把 `302` 重定向改成 `303`](/rust/docs/inertia#redirects)，所以你不需要自己设置状态码。

<a name="files"></a>
## 文件

有些文件不应该公开访问，例如只有其所有者才能查看的发票和报表。在确认用户有访问权限之后，你可以在处理器中把磁盘上的文件作为 `File` 返回。

<a name="file-downloads"></a>
### 文件下载

要让用户的浏览器下载文件，请返回带文件路径的 `File::download`。除非你用 `name` 指定其他名称，否则浏览器会以文件在磁盘上的名称保存它：

```rust
use laravel::http::File;

pub async fn report() -> File {
    File::download("storage/reports/q3.pdf").name("Q3 Report.pdf")
}
```

<a name="file-responses"></a>
### 文件响应

要在浏览器中直接显示文件而不是下载它（例如图片或 PDF），请返回 `File::new`：

```rust
use laravel::http::File;
use laravel::prelude::*;

pub async fn invoice(Params(id): Params<u64>) -> File {
    File::new(format!("storage/invoices/{id}.pdf"))
}
```

对于 `File::download` 和 `File::new`，Laravel 都会根据文件扩展名设置 `Content-Type` 响应头，并支持条件请求和范围请求，因此浏览器可以缓存文件并续传中断的下载。如果文件在磁盘上不存在，Laravel 会返回 `404`。相对路径会基于应用的[基础路径](/rust/docs/configuration#the-base-path)解析，而不是进程的工作目录。

> [!WARNING]
> 绝不要直接用不可信的用户输入（例如请求中的原始文件名）拼出 `File` 路径。包含 `..` 或以 `/` 开头的路径可能让用户读取磁盘上的任意文件。请改用类型化的 ID、从数据库查出路径，或者通过[文件系统磁盘](/rust/docs/filesystem)提供文件。

如果文件存储时没有扩展名，请用 `content_type` 显式指定它的内容类型：

```rust
pub async fn avatar(Params(id): Params<u64>) -> File {
    File::new(format!("storage/avatars/{id}")).content_type("image/png")
}
```

如果你只是为了这个响应而在磁盘上生成了临时文件（例如一次性导出），请调用 `delete_after_send`，让 Laravel 在文件发送后删除它：

```rust
pub async fn export() -> File {
    File::download("storage/exports/tmp-users.csv")
        .name("users.csv")
        .delete_after_send()
}
```

> [!NOTE]
> `public` 目录中的静态文件由 Laravel 直接提供，不需要路由。对于由你的路由决定是否提供的私有文件，请使用 `File`。

<a name="downloads-of-generated-content"></a>
### 生成内容的下载

有时你想把生成的内容作为下载提供（例如 CSV 导出），又不想先往磁盘写临时文件。返回一个带文件名和内容的 `Download`，Laravel 会根据文件名设置内容类型：

```rust
use laravel::http::Download;

use crate::models::User;

pub async fn export() -> laravel::Result<Download> {
    let users = User::all().await?;

    let mut csv = String::from("name,email\n");

    for user in users {
        csv.push_str(&format!("{},{}\n", user.name, user.email));
    }

    Ok(Download::new("users.csv", csv))
}
```

对于大型导出，把整个文件放在内存中并不现实。这时可以把数据块的[流](#streamed-responses)传给 `Download::try_stream`（在生成数据块可能失败时使用），例如用模型的 `cursor` 读取数据行。Laravel 会在生成每个数据块时立即发送它：

```rust
use laravel::http::Download;
use laravel::stream::StreamExt;

use crate::models::User;

pub async fn export() -> Download {
    let rows = User::query()
        .cursor()
        .map(|row| row.map(|user| format!("{},{}\n", user.name, user.email)));

    Download::try_stream("users.csv", rows)
}
```

如果你的数据块流不会失败，请改用 `Download::stream`。

<a name="streamed-responses"></a>
## 流式响应

有些响应需要较长时间才能生成，例如 AI 模型逐 token 返回的回复，或者部署过程的实时输出。流式响应不会等到整个响应都准备好，而是每个数据块一就绪就立即发送给客户端。

要从异步闭包中流式发送数据块，请返回 `Streamed::channel`。该闭包会在处理器返回后开始运行，并通过 `sender.send` 发送数据块：

```rust
use laravel::http::Streamed;

pub async fn deploy() -> Streamed {
    Streamed::channel(async |sender| {
        for step in ["Building", "Migrating", "Done"] {
            // 执行该步骤...

            sender.send(format!("{step}\n")).await?;
        }

        Ok(())
    })
}
```

客户端断开后，`sender.send` 会失败，因此 `?` 能让闭包干净地结束。如果闭包返回任何其他错误，Laravel 会[报告](/rust/docs/errors#reporting-errors)该错误并突然关闭响应，这样客户端就能知道流被中断了。

流式响应默认使用 `text/plain`。要发送其他内容类型，请在响应上链式调用 `content_type`：

```rust
pub async fn answer() -> Streamed {
    Streamed::channel(async |sender| {
        sender.send("# Summary\n\n").await?;
        sender.send("Here is the streamed Markdown reply.").await?;

        Ok(())
    })
    .content_type("text/markdown")
}
```

> [!NOTE]
> Laravel 会在处理器返回之后、发送响应体之前保存会话。请务必在处理器中、返回流式响应之前修改[会话](/rust/docs/session)，而不是在生产者闭包内部修改。

如果你已经有一个不会失败的 `Stream`（字节或字符串，或者用 `stream!` 构建的），请直接把它传给 `Streamed::new`。`laravel::stream` 模块重新导出了你需要的流工具，包括提供 `map`、`filter` 等方法的 `StreamExt`，以及用 `yield` 构建异步流的 `stream!` 和 `try_stream!` 宏。

在前端，你可以用 `@laravel/stream-react` 或 `@laravel/stream-vue` 提供的 `useStream` hook 消费流式响应。请为你的前端安装对应的包：

```shell
npm install @laravel/stream-react
```

`useStream` 会发送 `POST` 请求，因此要在 `src/routes/web.rs` 中用 `route.post` 注册路由，例如 `route.post("/deploy", deploys::deploy)`。该 hook 会从 `web` 组设置的 `XSRF-TOKEN` Cookie 中读取 CSRF 令牌。一旦你调用 `send`，该 hook 就会自动把每个收到的数据块追加到 `data`：

```tsx
import { useStream } from "@laravel/stream-react";

export default function Deploy() {
    const { data, isFetching, isStreaming, send } = useStream("/deploy");

    return (
        <div>
            <pre>{data}</pre>
            {isFetching && <p>Connecting...</p>}
            <button onClick={() => send({})} disabled={isStreaming}>
                Deploy
            </button>
        </div>
    );
}
```

<a name="streamed-json-responses"></a>
### 流式 JSON 响应

当你需要把一个大列表作为 JSON 返回时（例如数据库中的所有用户），一次性把整个列表加载进内存可能既慢又耗费资源。这时可以改为返回 `JsonStream`，它会在每个条目到达时序列化并发送它。

当流可能失败时（例如模型查询的 `cursor`，它每次从数据库读取一行），请使用 `JsonStream::try_new`。默认情况下，`JsonStream` 会把条目作为 JSON 数组发送：

```rust
use laravel::http::JsonStream;

use crate::models::User;

pub async fn users() -> JsonStream {
    JsonStream::try_new(User::query().cursor()) // [{"id":1,...},...]
}
```

如果你更想把数组包在某个顶层键下的 JSON 对象中，请在流上链式调用 `key`：

```rust
pub async fn users() -> JsonStream {
    JsonStream::try_new(User::query().cursor()).key("users") // {"users":[{"id":1,...},...]}
}
```

如果查询进行到一半失败，Laravel 会[报告](/rust/docs/errors#reporting-errors)该错误并突然结束响应，这样客户端看到的是不完整的 JSON，而不是一个看起来已经结束的列表。如果你的流不会失败，请改用 `JsonStream::new`。如果你想自己构建一个可能失败的流而不是使用查询游标，请使用 `laravel::stream` 中的 `try_stream!`，它允许你在流内部使用 `?`，并用 `yield` 在每个条目就绪时产出它。

在前端，`@laravel/stream-react` 或 `@laravel/stream-vue` 提供的 `useJsonStream` hook 会读取流式响应，并在流结束后解析 JSON：

```tsx
import { useJsonStream } from "@laravel/stream-react";

type User = {
    id: number;
    name: string;
    email: string;
};

export default function Users() {
    const { data, send } = useJsonStream<{ users: User[] }>("/users");

    return (
        <div>
            <ul>
                {data?.users.map((user) => (
                    <li key={user.id}>{user.name}</li>
                ))}
            </ul>
            <button onClick={() => send({})}>Load Users</button>
        </div>
    );
}
```

<a name="event-streams"></a>
### 事件流

当你希望在服务器上发生事情时向页面推送更新（例如任务的实时进度，或列表中新增的任务），请返回 `EventStream` 来发送服务器发送事件（`text/event-stream`）。把异步闭包传给 `EventStream::channel`，为每个事件调用 `sender.send(...)`，并用 `?` 处理错误。你发送的每个值可以是文本、`Json`、`Html` 或视图，Laravel 默认把它作为 `update` 事件发送：

```rust
use laravel::http::sse::EventStream;
use laravel::prelude::*;
use laravel::task;
use serde_json::json;

use crate::models::Export;

pub async fn progress(mut export: Export) -> EventStream {
    EventStream::channel(async move |sender| {
        loop {
            sender.send(Json(json!({ "percent": export.percent }))).await?;

            if export.percent >= 100 {
                break;
            }

            task::sleep(1.seconds()).await;

            let Some(updated) = Export::find(export.id).await? else {
                break;
            };

            export = updated;
        }

        Ok(())
    })
}
```

客户端断开后，`sender.send` 会失败，因此 `?` 能让闭包干净地结束。如果闭包返回任何其他错误，Laravel 会[报告](/rust/docs/errors#reporting-errors)该错误，并在不发送最后的 `</stream>` 事件的情况下结束流。

如果你想让事件带上浏览器可以单独监听的自定义名称，请把它的数据包装进 `Event`：

```rust
use laravel::http::sse::Event;

sender.send(Event::new("export-progress", Json(json!({ "percent": export.percent })))).await?;
```

如果你已经有一个不会失败的 `Stream`，例如用 `StreamExt::map` 转换过的 [Redis 订阅](/rust/docs/redis#pubsub)，请直接把它传给 `EventStream::new`。

在前端，`@laravel/stream-react` 或 `@laravel/stream-vue` 提供的 `useEventStream` hook 会监听 `update` 事件，并在每个事件到达时更新 `message`：

```tsx
import { useEventStream } from "@laravel/stream-react";

export default function Progress() {
    const { message } = useEventStream("/progress");

    return <div>{message}</div>;
}
```

当流中的事件发送完毕时，Laravel 会发送一个包含 `</stream>` 的最终 `update` 事件，让 `@laravel/stream` 的 hook 知道流已经结束。如果你用浏览器的 `EventSource` API 手动消费流，请在收到 `</stream>` 时关闭连接，以免浏览器自动重连：

```js
const source = new EventSource("/progress");

source.addEventListener("update", (event) => {
    if (event.data === "</stream>") {
        source.close();

        return;
    }

    console.log(event.data);
});
```

你可以用 `end_with` 自定义最终事件，或用 `without_end_event` 省略它：

```rust
EventStream::new(events).end_with(Event::new("done", "complete"));

EventStream::new(events).without_end_event();
```

在没有事件到达期间，Laravel 每 15 秒发送一条注释，以免代理关闭连接。

<a name="responses-of-your-own"></a>
## 自定义响应

如果应用中有多个处理器返回同一种响应，你可以把它包装进自己实现的 `IntoResponse` 类型中。例如，一个把后台工作排入队列的 API 可以定义 `Accepted` 类型，把载荷序列化为 JSON 并带上 `202 Accepted` 状态码：

```rust
use laravel::prelude::*;

pub struct Accepted<T>(pub T);

impl<T: Serialize> IntoResponse for Accepted<T> {
    fn into_response(self) -> Response {
        (StatusCode::ACCEPTED, Json(self.0)).into_response()
    }
}
```

现在处理器可以直接返回 `Accepted(job)`；由于 `Accepted` 实现了 `IntoResponse`，它还自动获得了 `with_header`、`with_headers`、`with_cookie` 和 `without_cookie`。

<a name="testing"></a>
## 测试

要测试路由返回的响应，请通过测试用的 `Application` 发送请求，并在响应上链式调用断言。例如，下面这些测试验证 `/feed` 返回 RSS 内容类型，以及 `/dashboard` 重定向到 `/home/dashboard`：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_feed_is_rss(app: Application) {
    app.get("/feed")
        .await
        .assert_ok()
        .assert_header("content-type", "application/rss+xml");
}

#[laravel::test]
async fn the_old_dashboard_redirects(app: Application) {
    app.get("/dashboard").await.assert_redirect_to("/home/dashboard");
}
```

想了解更多关于断言状态码、响应头、Cookie、重定向和 JSON 响应的内容，请查看测试指南中[可用的断言](/rust/docs/testing#available-assertions)一节。如果你想查看重定向最终指向的页面，请查看[跟随重定向](/rust/docs/testing#following-redirects)。
