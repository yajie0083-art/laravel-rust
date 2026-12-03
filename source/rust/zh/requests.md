# 请求

- [简介](#introduction)
- [获取请求](#accessing-the-request)
- [请求路径、主机与方法](#request-path-host-and-method)
- [请求头](#request-headers)
- [内容协商](#content-negotiation)
- [Cookie](#cookies)
- [输入](#input)
    - [获取输入](#retrieving-input)
    - [查询字符串输入](#query-string-input)
    - [原始请求体与 JSON](#the-raw-body-and-json)
    - [旧输入](#old-input)
- [文件](#files)
    - [获取上传的文件](#retrieving-uploaded-files)
    - [文件名、类型与扩展名](#file-names-types-and-extensions)
    - [保留上传的文件](#keeping-uploaded-files)
- [类型化且经过验证的输入](#typed-validated-input)
- [中间件中的输入](#input-in-middleware)
    - [转换输入](#transforming-input)

<a name="introduction"></a>
## 简介

Laravel 的 `Request` 类型让你可以处理应用当前正在处理的 HTTP 请求。通过它，你可以读取请求的 URL、请求头和 Cookie，以及客户端提交的输入和文件。例如，注册表单的处理器可以读取用户输入的名字和邮箱地址，API 端点则可以读取客户端发送的 JSON。

对于大多数表单和 API 端点来说，你并不需要 `Request` 本身。你可以改用结构体描述期望的输入，Laravel 会在你的处理器运行之前验证这些输入。

<a name="accessing-the-request"></a>
## 获取请求

有时处理器需要的不只是表单字段，例如某个响应头、某个 Cookie，或者请求的 URL。要在处理器中取得当前请求，请接收一个 `Request` 参数：

```rust
use laravel::prelude::*;

pub async fn store(request: Request) -> laravel::Result<Redirect> {
    let locale = request.header("accept-language").unwrap_or("en");

    // 保存用户...

    Ok(redirect!(users::index))
}
```

Laravel 会在你的处理器运行之前读取请求体，因此 JSON 和表单输入都已经就绪。正因为它会读取请求体，`Request` 参数必须是处理器的最后一个参数。如果你的处理器还接收路由参数或其他参数，请把它们放在请求之前：

```rust
use laravel::prelude::*;

pub async fn update(Params(id): Params<u64>, request: Request) -> laravel::Result<Redirect> {
    // 更新指定 ID 的用户...

    Ok(redirect!(users::index))
}
```

<a name="request-path-host-and-method"></a>
## 请求路径、主机与方法

处理器经常需要知道请求被发送到了哪里。例如，你可能根据请求的路径在导航中高亮当前页面，或者根据完整 URL 构建一个链接。请求提供了若干方法来读取其路径、URL、主机和方法：

```rust
use laravel::http::Method;

request.path();      // "/users/1"
request.url();       // "https://example.com/users/1"，不含查询字符串
request.full_url();  // "https://example.com/users/1?tab=posts"
request.origin();    // "https://example.com"
request.host();      // "example.com"
request.is_secure(); // 是否通过 HTTPS 发起
request.ip();        // 客户端的 IP 地址，类型为 `IpAddr`，例如 203.0.113.5

if request.method() == Method::POST {
    // ...
}
```

要检查路径是否匹配某个模式，请使用 `resembles`。`*` 可匹配路径中的任意部分，因此 `admin/*` 会匹配 `/admin/users` 和 `/admin/users/1`：

```rust
if request.resembles("admin/*") {
    // ...
}
```

如果你的应用运行在负载均衡器之后，`ip`、`host` 和 `is_secure` 描述的是负载均衡器发往你应用的请求，而不是客户端的原始请求。一旦你把[负载均衡器信任为代理](/rust/docs/middleware#trusting-proxies)，它们描述的就会变成客户端的请求。

有时你想用不同的查询字符串链接到当前页面，例如对列表排序或在页面之间翻页。使用 `full_url_with_query` 添加或替换查询参数，使用 `full_url_without_query` 移除它们。例如，在 `https://example.com/users?page=2` 上：

```rust
// "https://example.com/users?page=2&sort=name"
request.full_url_with_query([("sort", "name")]);
request.full_url_without_query(["page"]);        // "https://example.com/users"
```

要了解更多关于读取路由参数或判断请求匹配了哪个路由（例如在中间件中）的内容，请查看路由指南中的[访问当前路由](/rust/docs/routing#accessing-the-current-route)一节。

<a name="request-headers"></a>
## 请求头

要读取客户端发送的某个响应头，例如发起请求的浏览器的 `User-Agent`，请使用 `header`。当客户端没有发送该响应头时，它返回 `None`。如果你的 API 使用令牌认证客户端，`bearer_token` 会从 `Authorization: Bearer` 响应头中读取令牌：

```rust
let agent = request.header("user-agent"); // Option<&str>
let token = request.bearer_token();       // Option<&str>
```

有时你需要客户端发送的所有响应头，例如在配置 webhook 提供方的集成时，记录对方发来的内容。这时请使用 `headers`，它返回请求的 `HeaderMap`。你可以遍历这个映射，读取每个响应头的名称和值。响应头的值可能包含非文本字节，因此要用 `to_str` 转换，遇到这类值时转换会失败：

```rust
for (name, value) in request.headers() {
    tracing::info!(
        header = %name,
        value = value.to_str().unwrap_or("(not text)"),
        "Webhook header",
    );
}
```

这个映射还可能为同一个响应头名称保存多个值，例如客户端多次发送 `Accept` 响应头时。要读取全部值，请使用 `get_all`：

```rust
for value in request.headers().get_all("accept") {
    // ...
}
```

<a name="content-negotiation"></a>
## 内容协商

有时同一个 URL 要服务多种客户端，例如想要 HTML 页面的浏览器和想要 JSON 的脚本。每个客户端都会在 `Accept` 响应头中列出它能处理的响应类型，请求则提供了几个方法来读取这份列表。

要检查客户端是否接受某种类型，请使用 `accepts`。例如，在提供报表的 CSV 导出之前，你可以先确认客户端能接收 CSV：

```rust
if request.accepts(&["text/csv"]) {
    // 提供 CSV 导出...
}
```

要以客户端最偏好的格式响应，请把你提供的类型传给 `prefers`。它会遵循客户端 `Accept` 响应头中的顺序和质量值，当客户端不接受你提供的任何类型时返回 `None`。例如，下面这个处理器会向请求 Markdown 的 AI 代理提供 Markdown 格式的文档页面，而向浏览器提供 HTML：

```rust
use laravel::http::header;
use laravel::prelude::*;

pub async fn show(request: Request) -> Response {
    let markdown = "# Installation\n\nRun `cargo install laravel-rust-cli`.";

    match request.prefers(&["text/html", "text/markdown"]) {
        Some("text/markdown") => {
            ([(header::CONTENT_TYPE, "text/markdown")], markdown).into_response()
        }
        _ => view("docs.page", data! { markdown }).into_response(),
    }
}
```

如果你只需要知道客户端是否想要 JSON，请使用 `wants_json`。当客户端最偏好的类型是 JSON 时，它返回 `true`，例如发送 `Accept: application/json` 的 API 客户端。例如，下面这个处理器会把文章以 JSON 返回给 API 客户端，而把页面返回给其他所有客户端：

```rust
use laravel::prelude::*;

use crate::models::Post;

pub async fn index(request: Request) -> laravel::Result<Response> {
    let posts = Post::all().await?;

    if request.wants_json() {
        return Ok(Json(posts).into_response());
    }

    Ok(view("posts.index", data! { posts }).into_response())
}
```

浏览器和某些前端库（包括 Inertia）可以在用户点击链接之前就预加载页面，这样用户点击时页面就会立刻出现。这类请求会携带 `Sec-Purpose: prefetch` 或 `Purpose: prefetch` 响应头，`prefetch` 对它们返回 `true`。用户可能永远看不到预加载的页面，因此请跳过统计页面浏览量之类的副作用：

```rust
if !request.prefetch() {
    // 统计页面浏览量...
}
```

<a name="cookies"></a>
## Cookie

要读取浏览器发送的某个 Cookie，例如用户选择的颜色主题，请使用 `cookie`。在 `web` 组的路由上，Laravel 会加密你的 Cookie，因此 `cookie` 返回的是解密后的值。如果浏览器改动了 Cookie 的值，`cookie` 会返回 `None`：

```rust
let theme = request.cookie("theme"); // Option<String>
```

要了解更多关于设置和删除 Cookie 的内容，请查看 Cookie 指南中的[发送 Cookie](/rust/docs/cookies#sending-cookies)一节。

<a name="input"></a>
## 输入

<a name="retrieving-input"></a>
### 获取输入

要读取提交的表单或 JSON 请求体中的输入，请为处理器期望的字段定义一个结构体。定义结构体可以让处理器只关注它需要的字段，并防止查询字符串参数混入表单或 JSON 载荷。当这些字段需要诸如最大长度之类的验证规则时，请使用 [`Valid<T>`](#typed-validated-input)。当你不需要验证规则时，可以用 `#[laravel::input]` 标注结构体，并用 `parse` 直接反序列化请求体：

```rust
use laravel::prelude::*;

#[laravel::input]
pub struct NewUser {
    name: String,
    email: String,
    #[serde(default)]
    subscribe: bool,
}

pub async fn store(request: Request) -> laravel::Result<Redirect> {
    let user: NewUser = request.parse()?;

    // 保存用户...

    Ok(redirect!(users::index))
}
```

读取 HTML 表单提交时，`parse` 会自动把文本字段转换为结构体上的类型，例如把 `age=42` 转换成 `u32`，或把已勾选复选框的 `"on"` 值转换成 `true`。由于浏览器不会在表单提交中发送未勾选的复选框，请用 `#[serde(default)]` 标注复选框 `bool` 字段，使其默认为 `false`。对于可能被省略或为 `null` 的可选字段，请用 `Option` 包裹字段类型。

嵌套的表单字段会像 JSON 对象和数组那样反序列化到嵌套结构体和列表中。因此 `address[city]` 会填充 `address` 结构体的 `city` 字段，`items[0][sku]` 会填充 `items` 列表中第一项的 `sku`。

如果输入不符合你的类型，`parse` 会以一个 [`InvalidInput`](/rust/docs/errors#invalid-input) 错误失败，该错误会逐一指出每个错误字段并给出类似 “The email field is required.” 的消息。Laravel 对此错误的处理与验证失败相同：把浏览器重定向回表单，并给其他客户端返回 `422` 响应。这些消息与 Laravel 验证规则使用的英文消息相同。如果你想修改消息，或为字段指定更友好的名称，请改用 `Valid<T>`。要了解更多，请查看验证指南中的[自定义消息与字段名](/rust/docs/validation#custom-messages-and-labels)一节。

Laravel 的默认中间件会去除除密码以外每个输入值的首尾空白，并把空字符串转换为 `null`。查询字符串和请求体都适用这些处理。要了解更多关于关闭其中任一项或豁免某个字段的内容，请查看中间件指南中的[自定义默认中间件](/rust/docs/middleware#customizing-the-defaults)一节。

<a name="query-string-input"></a>
### 查询字符串输入

搜索页或列表页通常从查询字符串读取筛选条件，例如 `/products?status=archived&max_price=50`。用 `#[laravel::query]` 标注一个结构体，并在处理器中接收 `Query<T>` 参数。它只读取查询字符串，忽略请求可能带有的任何请求体，并把文本解析成日期、枚举、数字和其他类型化字段：

```rust
use laravel::prelude::*;
use laravel::time::civil::Date;

#[derive(Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Active,
    Archived,
}

#[laravel::query]
pub struct ProductFilters {
    #[default]
    q: String,
    #[default = 1]
    #[validate(min_value(1))]
    page: u32,
    status: Option<Status>,
    max_price: Option<f64>,
    since: Option<Date>,
}

pub async fn index(Query(filters): Query<ProductFilters>) -> String {
    let max_price = filters.max_price.unwrap_or(100.0);

    // 列出商品...

    format!("Page {} for '{}' up to {max_price}", filters.page, filters.q)
}
```

对于每个带有回退值的字段（`Option<T>`、`#[default]` 或 `#[default = value]`），`#[laravel::query]` 都采取宽容策略。当用户提交空白搜索表单（`?q=&page=`）或打开一个过期的书签（`?status=deleted&page=abc`）时，Laravel 会丢弃错误参数，改用 `None` 或字段的默认值，而不是让页面失败。你也可以附加 `#[validate(..)]` 规则，例如上面的 `#[validate(min_value(1))]`，这样 `?page=0` 就会回退为 `1`。

没有 `Option` 或 `#[default]` 的字段是必填的，例如 OAuth 回调上的 `code: String`。如果必填参数缺失、为空或无效，Laravel 会返回 `400 Bad Request` 以及 [`InvalidInput`](/rust/docs/errors#invalid-input) 错误。在 `web` 组的路由上，浏览器会收到 HTML 错误页面而不是重定向。期望 JSON 的请求，以及发往 `api` 组路由的所有请求，会收到列出各字段错误的 JSON 响应。

由于 `Query<T>` 不读取请求体，它可以出现在处理器参数中的任意位置，包括 `Valid<T>` 或 `Request` 之前。当你的处理器已经接收 `Request` 时，也可以直接调用 `request.query::<ProductFilters>().await?`。

<a name="the-raw-body-and-json"></a>
### 原始请求体与 JSON

`Valid<T>` 和 `request.parse()` 只读取具名字段，因此无法读取顶层是数组或单个值的 JSON 请求体，例如 `[{"sku": "A"}]`。要把 JSON 请求体直接反序列化成列表或单个值，请改用 `request.json()`：

```rust
use laravel::prelude::*;

#[laravel::input]
pub struct Item {
    sku: String,
    quantity: u32,
}

pub async fn import(request: Request) -> laravel::Result<String> {
    let items: Vec<Item> = request.json()?;

    // 导入条目...

    Ok(format!("Imported {} items", items.len()))
}
```

如果请求体不是 JSON，`json` 会以 `400` 错误失败。如果 JSON 不符合你的类型，它会以 `422` 错误失败，并指出相应字段，例如第二个条目缺少 `sku` 时会报 “The 1.sku field is required.”。

有时你需要客户端发送的确切字节，例如验证 Stripe webhook 上的签名。这时请使用 `content`。它返回的内容与客户端发送的完全一致，是 Laravel 解析或去除任何空白之前的原始请求体。对于 JSON 请求体，它是 JSON 文本，例如 `{"name":"  Taylor  "}`。对于 URL 编码表单，它是编码后的文本，例如 `name=++Taylor++`。没有请求体的请求会得到空值。对于 `multipart/form-data` 请求体，`content` 返回 `None`，因为 Laravel 会把上传的文件保存到磁盘，而不是把请求体留在内存中：

```rust
let payload = request.content().or_abort(400)?;
let signature = request.header("stripe-signature").or_abort(400)?;

// 使用载荷验证签名...
```

<a name="old-input"></a>
### 旧输入

当表单验证失败时，Laravel 会把表单输入闪存到会话中，这样你就可以用用户输入过的内容重新填充表单。你的模板通常用 `old` 读取这些旧输入。要了解更多，请查看验证指南中的[显示错误与旧输入](/rust/docs/validation#errors-and-old-input)一节。

如果你更想在处理器中读取旧输入，可以按期望的类型在请求上调用 `old`。当字段不存在、其值不是你要求的类型，或者请求没有会话时，它返回 `None`：

```rust
let name: Option<String> = request.old("name");
let tags = request.old::<Vec<String>>("tags").unwrap_or_default();
```

要自己闪存输入，例如在你自己的某项检查失败之后，可以携带请求的输入重定向回去：

```rust
return Ok(Redirect::back().with_input(&request));
```

> [!NOTE]
> 如果你的应用使用 [Inertia](/rust/docs/inertia)，则不需要旧输入。Inertia 表单会把用户的输入保留在浏览器中。

<a name="files"></a>
## 文件

<a name="retrieving-uploaded-files"></a>
### 获取上传的文件

当用户上传头像或为文章附加照片时，文件会通过 `multipart/form-data` 请求体到达。请在[带验证的结构体](/rust/docs/validation#files)上，用 `UploadedFile` 字段接收每个上传文件，与表单的其他字段放在一起，并把该文件的验证规则直接写在这个字段上：

```rust
use laravel::http::UploadedFile;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct UpdateProfile {
    #[validate(required, max_length(255))]
    name: String,
    #[validate(image, max_kilobytes(2048))]
    avatar: Option<UploadedFile>,
}

pub async fn update(Valid(form): Valid<UpdateProfile>) -> laravel::Result<Redirect> {
    if let Some(avatar) = form.avatar {
        // ...
    }

    Ok(Redirect::back())
}
```

对于用户可以不提供的文件，请使用 `Option<UploadedFile>`。如果用户在提交表单前没有选择文件，该字段为 `None`。对于名为 `photos[]` 的 `multiple` 文件输入，请使用 `Vec<UploadedFile>`，它会按用户选择的顺序保存文件。

默认情况下，带上传的表单最大为 16 MB，最多可上传 20 个文件。如果某个路由需要接受更大的文件，请为它单独指定一个 [`LimitUploads`](/rust/docs/middleware#body-size) 中间件，例如 `.middleware(LimitUploads::megabytes(100))`。要允许更多文件，请设置 `SERVER_MAX_FILE_UPLOADS` 环境变量。超过任一限制的表单会在你的处理器运行之前收到 `413` 响应。

<a name="file-names-types-and-extensions"></a>
### 文件名、类型与扩展名

`UploadedFile` 会告诉你用户上传文件的信息，例如大小和类型：

```rust
let name = avatar.client_name();          // "Taylor's photo.PNG"
let size = avatar.size();                 // 单位为字节
let content_type = avatar.content_type(); // Some("image/png")
let extension = avatar.extension();       // Some("png")
```

Laravel 通过读取文件的前几个字节来确定 `content_type` 和 `extension`，而不是信任用户给出的名称。大多数格式，例如 PNG 图片和 PDF，都以可识别的签名开头。文本格式，例如 CSV 和纯文本文件，没有这种签名，因此这两个方法对它们都返回 `None`。要接受 CSV 上传，请改用 `extensions` 规则检查文件名，如验证指南的[文件](/rust/docs/validation#files)一节所示。

> [!WARNING]
> `client_name`、`client_extension` 和 `client_content_type` 返回的是用户浏览器声称的内容。绝不要用它们判断文件究竟是什么，也绝不要用客户端提供的名称作为路径。

有时你需要自己读取上传文件的内容，例如导入 CSV 文件中的联系人。对于小文件，`bytes` 会把整个文件读入内存。例如，下面这个处理器会读取上传 CSV 的每一行：

```rust
use laravel::http::UploadedFile;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct ImportContacts {
    #[validate(required, extensions("csv"), max_kilobytes(1024))]
    contacts: UploadedFile,
}

pub async fn import(Valid(form): Valid<ImportContacts>) -> laravel::Result<Redirect> {
    let bytes = form.contacts.bytes().await?;
    let contents = String::from_utf8_lossy(&bytes);

    for row in contents.lines() {
        // 导入联系人...
    }

    Ok(Redirect::back())
}
```

对于大文件，你可能不想一次性全部加载到内存中。Laravel 会把每个上传保存到临时文件，`path` 返回该文件的位置，因此你可以把它交给自己读取文件的库，例如 CSV 解析器：

```rust
let path = form.contacts.path(); // &Path
```

<a name="keeping-uploaded-files"></a>
### 保留上传的文件

Laravel 会把每个上传保存在临时目录中，并在请求结束后删除。要保留某个上传，请用 `store` 把它保存到你的某个[文件系统磁盘](/rust/docs/filesystem)上。传入用于保存文件的目录，Laravel 会为文件生成一个唯一的随机名称：

```rust
let path = avatar.store("avatars").disk("public").await?;
```

`store` 返回文件在磁盘上的路径，你可以把它保存到数据库中，以便以后再次找到该文件。如果你省略 `.disk(..)`，Laravel 会把文件保存到默认磁盘上。

如果你想自己决定文件名，请使用 `store_as`，并在目录之后传入名称：

```rust
let path = avatar.store_as("avatars", "profile.png").disk("public").await?;
```

要了解更多关于保存上传文件的内容，例如先验证上传，请查看文件存储指南中的[文件上传](/rust/docs/filesystem#file-uploads)一节。

<a name="typed-validated-input"></a>
## 类型化且经过验证的输入

要把表单字段或 JSON 请求体接收为你自己的类型，请用一个标注了 `#[laravel::input]` 的结构体描述它们，并在处理器中接收 `Valid<T>` 参数。例如，下面这个处理器接收新用户的名字和邮箱地址：

```rust
use laravel::prelude::*;

#[laravel::input]
#[validate(anyone)]
pub struct NewUser {
    #[validate(required, max_length(100))]
    name: String,
    #[validate(required, email)]
    email: String,
}

pub async fn store(Valid(user): Valid<NewUser>) -> Redirect {
    // 保存用户...

    redirect!(users::index)
}
```

只有当输入符合结构体并通过其规则时，你的处理器才会运行。否则，Laravel 会把浏览器连同错误信息和用户输入一起重定向回表单，而 API 客户端会收到列出错误的 `422` JSON 响应。`Valid<T>` 会读取请求体，因此它必须是处理器的最后一个参数。要了解更多可用的规则，请查看[验证指南](/rust/docs/validation)。

<a name="input-in-middleware"></a>
## 中间件中的输入

[中间件](/rust/docs/middleware)同样会接收 `Request`。请求在有代码要求之前不会读取自己的请求体，因此中间件一开始看不到表单或 JSON 请求体的字段。要在中间件中读取请求体输入，请先调用 `load_input`，然后用 `parse` 反序列化你需要的字段。例如，下面这个中间件会记录每次登录尝试的邮箱地址：

```rust
use laravel::http::{Next, Request, Response, middleware};

#[laravel::input]
struct LoginAttempt {
    email: Option<String>,
}

#[middleware]
pub async fn log_login_attempts(
    mut request: Request,
    next: Next,
) -> laravel::Result<Response> {
    request.load_input().await?;

    let attempt: LoginAttempt = request.parse()?;
    tracing::info!(email = attempt.email, "Login attempt");

    Ok(next.run(request).await)
}
```

<a name="transforming-input"></a>
### 转换输入

有时中间件应该在所有路由中，每当某个字段被读取时就改变它的值，同时又不强制加载请求体。这时请使用 `transform_input`。Laravel 会在请求读取查询字符串和请求体字段时运行你的转换逻辑。Laravel 自带的 `TrimStrings` 和 `ConvertEmptyStringsToNull` 中间件就是这样工作的。例如，下面这个中间件会把 `email` 字段转换为小写：

```rust
use laravel::http::{Next, Request, Response, middleware};
use serde_json::Value;

#[middleware]
pub async fn lowercase_emails(mut request: Request, next: Next) -> Response {
    request.transform_input(|input| {
        if let Some(Value::String(email)) = input.get_mut("email") {
            *email = email.to_lowercase();
        }
    });

    next.run(request).await
}
```

如果你只需要对输入结构体或查询结构体中的特定字段做小写或大写转换，可以直接用 `#[transform(lowercase)]` 或 `#[transform(uppercase)]` 标注这些字段，而无需编写中间件。要了解更多，请查看验证指南中的[转换输入字段](/rust/docs/validation#transforming-input-fields)一节。
