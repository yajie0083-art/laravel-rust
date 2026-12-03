# 错误处理

- [简介](#introduction)
- [调试模式](#debug-mode)
- [返回错误](#returning-errors)
    - [定义你自己的错误](#defining-your-own-errors)
    - [带状态码的错误](#errors-with-their-own-status)
    - [添加上下文](#adding-context)
- [HTTP 错误](#http-errors)
    - [在条件成立时中止](#aborting-when-a-condition-holds)
    - [响应头](#headers)
- [无效输入](#invalid-input)
- [故障与预期结果](#failures-and-expected-outcomes)
    - [报告错误并继续执行](#reporting-and-carrying-on)
    - [Panic](#panics)
- [错误页面](#error-pages)
- [自定义错误处理器](#customizing-the-error-handler)
    - [报告错误](#reporting-errors)
    - [按类型忽略错误](#ignoring-errors-by-type)
    - [渲染错误](#rendering-errors)
    - [调整每一个错误响应](#adjusting-every-error-response)
    - [让输入不出现在旧输入中](#keeping-input-out-of-old-input)
    - [来自扩展包的错误](#errors-from-packages)
    - [检查错误](#inspecting-errors)
- [测试错误](#testing-errors)

<a name="introduction"></a>
## 简介

当你创建一个新的 Laravel 项目时，错误处理已经为你配置好了。每当处理器返回错误——例如请求的文章不存在，或者数据库查询失败——Laravel 都会把它转换为 HTTP 响应：API 客户端收到 JSON，浏览器收到错误页面。当错误属于服务器[故障](#failures-and-expected-outcomes)时，Laravel 还会记录日志，方便你排查出了什么问题。

当你需要自定义应用报告或渲染错误的方式时，请在 `src/app.rs` 中通过 `with_errors` 配置错误处理器。

<a name="debug-mode"></a>
## 调试模式

`APP_DEBUG` 环境变量控制服务器发生故障时 Laravel 暴露多少细节。当 `APP_DEBUG=true` 时，浏览器会收到详细的调试页面，展示错误、发生位置、原因链以及传入的请求；JSON 响应则包含错误的类型、文件和行号。

当 `APP_DEBUG=false` 时，Laravel 会把故障消息替换为 `"Server Error"`，这样写给你日志看的内部消息就绝不会泄漏给用户。唯一的例外是通过 `abort_with` 有意向客户端抛出的故障，例如 `laravel::abort_with(503, "We're upgrading. Back in a minute.")`，这类消息会包含在 JSON 响应中。

新应用会在 `.env` 中为本地开发启用调试模式：

```ini
APP_DEBUG=true
```

> [!WARNING]
> 在生产环境中务必将 `APP_DEBUG` 设为 `false`。调试页面会向用户暴露堆栈跟踪、请求数据和内部错误消息。

<a name="returning-errors"></a>
## 返回错误

可能失败的处理器和中间件会返回 `laravel::Result`。借助 `?`，任何实现了 `std::error::Error` 的类型都会自动转换为 `laravel::Error`，来自第三方库的 `anyhow::Error` 也是如此。除非错误指定了状态码，否则 Laravel 会以 `500 Internal Server Error` 响应：

```rust
use laravel::prelude::*;

use crate::models::User;

pub async fn show(Params(id): Params<i64>) -> laravel::Result<Json<User>> {
    let user = User::find_or_fail(id).await?;

    Ok(Json(user))
}
```

如果数据库查询失败，`find_or_fail` 会返回 `500` 错误。如果没有用户匹配给定的 ID，它会返回 `404`，因为 `ModelNotFound` 自带 [`404` 状态](#errors-with-their-own-status)。

如果你想返回一个一次性错误，又不想定义自定义错误类型，可以用 `laravel::Error::msg` 从一条消息创建错误：

```rust
pub fn header_row(contents: &str) -> laravel::Result<&str> {
    let Some(header) = contents.lines().next() else {
        return Err(laravel::Error::msg("the import file has no header row"));
    };

    Ok(header)
}
```

Laravel 会把该错误视为 `500` [故障](#failures-and-expected-outcomes)，记录这条消息，并在非调试模式下向用户显示 `"Server Error"`。如果你希望把消息返回给客户端，请改用 `laravel::abort_with(500, message)`。

<a name="defining-your-own-errors"></a>
### 定义你自己的错误

错误类型是任何实现了 `std::error::Error` 的结构体或枚举。新应用包含 [thiserror](https://docs.rs/thiserror) crate，它会为你派生实现。`#[error("...")]` 属性定义错误的消息，并可以按名称或位置插入字段：

```rust
#[derive(Debug, thiserror::Error)]
pub enum PaymentError {
    #[error("The card was declined: {reason}")]
    Declined { reason: String },

    #[error("The amount {0} is below the minimum")]
    BelowMinimum(u64),

    #[error("The receipt couldn't be saved")]
    Receipt(#[from] std::io::Error),
}
```

添加 `#[from]` 后，`?` 就能自动把内部错误转换为你定义的变体，因此 `std::io::Error` 会变成 `PaymentError::Receipt`，并保留原始的 `io::Error` 作为其原因：

```rust
pub fn save_receipt(path: &str, contents: &str) -> Result<(), PaymentError> {
    std::fs::write(path, contents)?;

    Ok(())
}
```

<a name="errors-with-their-own-status"></a>
### 带状态码的错误

要把某个 HTTP 状态码与错误类型关联起来，例如用 `409 Conflict` 表示重复预订，请派生 `Status` 并添加 `#[status(..)]`。在处理器中用 `?` 返回该错误时，响应就会使用这个状态码：

```rust
use laravel::errors::Status;

#[derive(Debug, thiserror::Error, Status)]
#[error("This time slot is already booked")]
#[status(409)]
pub struct BookingConflict;
```

在枚举上，你可以为每个变体指定各自的状态码。任何没有 `#[status(..)]` 属性的变体默认使用 `500`：

```rust
use laravel::errors::Status;

#[derive(Debug, thiserror::Error, Status)]
pub enum PaymentError {
    #[error("The card was declined: {reason}")]
    #[status(402)]
    Declined { reason: String },

    #[error("The amount {0} is below the minimum")]
    #[status(422)]
    BelowMinimum(u64),

    #[error("The receipt couldn't be saved")]
    Receipt(#[from] std::io::Error),
}
```

状态码可以是 `402` 这样的数字，也可以是 `StatusCode::PAYMENT_REQUIRED` 这样的 `StatusCode` 常量。

你不能为另一个 crate 中定义的错误类型派生 `Status`。此时应在 `src/app.rs` 的 `with_errors` 中映射它的状态码。在 `with_errors` 中映射某个类型也会覆盖它已派生的状态码，例如来自扩展包的状态码：

```rust
use laravel::prelude::*;

Application::configure()
    .with_errors(|errors, _| {
        errors.status::<laravel::db::sqlx::Error>(503);
    })
```

如果要在返回某个错误的位置单独为它指定状态码，请用 `laravel::Error::new` 包装它：

```rust
return Err(laravel::Error::new(409, BookingConflict));
```

<a name="adding-context"></a>
### 添加上下文

像 `"No such file or directory"` 这样的底层错误很少能说明应用当时在做什么。要为日志附加说明，请对任意 `Result` 调用 `context` 或 `with_context`。`ErrorContext` trait 已包含在 [prelude](/rust/docs/prelude) 中：

```rust
use laravel::prelude::*;

let license = tokio::fs::read_to_string("license.txt")
    .await
    .context("the license can't be read")?;

let post = Post::find_or_fail(id)
    .await
    .with_context(|| format!("the post `{id}` can't be loaded"))?;
```

上下文会成为外层消息，原始错误则成为其原因，因此你的日志会显示 ``the post `42` can't be loaded: no such table: posts``。错误会保留原始类型、调用方位置和状态码，所以带上下文的 `404` 仍然是 `404`，JSON 日志报告的也仍然是底层错误类型，而不是 `anyhow::Error`。

上下文是给开发者看的，不是给最终用户看的。Laravel 会记录并报告它，在[调试页面](#debug-mode)上显示它，但在普通响应中省略它，因此你可以放心地在其中包含 ID 或租户名称。带上下文的 `404` 仍然会响应 `"Not Found"`。要自定义用户看到的消息，请自定义你的[错误页面](#error-pages)。

<a name="http-errors"></a>
## HTTP 错误

有时处理器需要立即停止并直接返回 HTTP 状态码，例如 `404 Not Found` 或 `403 Forbidden`。`abort!` 宏会使用你提供的状态码和可选消息，立即从处理器返回。例如，如果你的 `User` 模型有 `banned` 字段，下面这个处理器会隐藏被封禁用户的资料：

```rust
use laravel::prelude::*;

use crate::models::User;

pub async fn show(Params(id): Params<i64>) -> laravel::Result<Json<User>> {
    let user = User::find_or_fail(id).await?;

    if user.banned {
        laravel::abort!(404);
    }

    Ok(Json(user))
}
```

状态码可以是数字或 `StatusCode`，可选消息支持 `format!` 参数：

```rust
laravel::abort!(StatusCode::FORBIDDEN);

laravel::abort!(409, "The name `{}` is taken.", user.name);
```

要把 `Option::None` 转换为 HTTP 错误，请调用 `or_abort`。它的 `OrAbort` trait 已包含在 [prelude](/rust/docs/prelude) 中：

```rust
let user = User::find(id).await?.or_abort(404)?;
```

<a name="aborting-when-a-condition-holds"></a>
### 在条件成立时中止

你可以用 `abort_if`（条件为 `true` 时失败）和 `abort_unless`（条件为 `false` 时失败）进行条件式中止。例如，如果你的 `Post` 模型有 `user_id` 字段，下面这个处理器只允许文章作者编辑它：

```rust
use laravel::prelude::*;
use laravel::view::View;

use crate::models::{Post, User};

pub async fn edit(
    user: Authenticated<User>,
    Params(id): Params<i64>,
) -> laravel::Result<View> {
    let post = Post::find_or_fail(id).await?;

    laravel::abort_if(post.user_id != user.id, 403)?;

    Ok(view("posts.edit", data! { post }))
}
```

如果需要在多个处理器中复用权限检查，使用[策略](/rust/docs/authorization)通常比在每个处理器里重复条件更清晰。

<a name="headers"></a>
### 响应头

任何错误都可以携带响应头，例如 `429 Too Many Requests` 响应上的 `Retry-After`；无论错误渲染为 JSON 还是 HTML，Laravel 都会包含这些响应头。`abort` 和 `abort_with` 函数会构建一个 `Error` 但不立即返回，因此你可以在返回之前附加响应头：

```rust
return Err(laravel::abort(429).with_header("retry-after", "60"));
```

<a name="invalid-input"></a>
## 无效输入

验证规则会在处理器运行之前捕获大多数无效输入。当处理器发现问题而规则无法表达时——例如某个邮箱地址已经被邀请过——请使用 `invalid!` 宏返回一个 `InvalidInput` 错误，并为每个无效字段附带一条消息：

```rust
use laravel::validation::invalid;

invalid!(email => "That email is already invited.");
```

Laravel 会把 `InvalidInput` 视为[验证](/rust/docs/validation#adding-errors-after-validation)失败。对于浏览器表单提交，Laravel 会带着错误和旧输入重定向回表单。对于 API 请求，Laravel 会以 `422 Unprocessable Content` 响应，并返回列出每个字段错误的 JSON 载荷：

```json
{
    "message": "That email is already invited.",
    "errors": {
        "email": ["That email is already invited."]
    }
}
```

要了解更多关于定义验证规则和返回验证错误的内容，请查看[验证指南](/rust/docs/validation)。

<a name="failures-and-expected-outcomes"></a>
## 故障与预期结果

Laravel 根据错误的 HTTP 状态码以不同方式处理错误：

- **故障** 的状态码为 `5xx` 服务器状态，例如 `500` 或 `503`。Laravel 通过记录日志并把错误传递给你的[报告器](#reporting-errors)来报告它们，同时向用户隐藏其内部消息，除非你是用 `abort_with` 抛出该错误的。
- **预期结果** 的状态码不是 `5xx`，通常是 `4xx` 客户端状态，例如 `404`、`403` 或 `422`。Laravel 不会报告它们。JSON 响应会包含错误的消息，HTML 错误页面则显示其状态码。

<a name="reporting-and-carrying-on"></a>
### 报告错误并继续执行

有时故障不应该中断整个请求。例如，商品页面即使拿不到推荐内容也仍然可以渲染，尽管你希望知道推荐服务宕机了。调用 `laravel::report` 可以记录并报告错误，同时让处理器继续执行。

下面这个处理器使用 [HTTP 客户端](/rust/docs/http-client)获取推荐内容。如果请求失败，它会报告错误，并用空列表渲染页面：

```rust
use laravel::http::client;
use laravel::prelude::*;
use laravel::view::View;

use crate::models::Product;

pub async fn show(Params(id): Params<i64>) -> laravel::Result<View> {
    let product = Product::find_or_fail(id).await?;

    let recommendations = client::get(format!(
        "https://recommendations.example.com/products/{id}",
    ))
        .ensure_successful()
        .await
        .and_then(|response| response.json::<Vec<serde_json::Value>>())
        .unwrap_or_else(|error| {
            laravel::report(error);

            Vec::new()
        });

    Ok(view("products.show", data! { product, recommendations }))
}
```

`laravel::report` 会结合请求的[上下文](/rust/docs/logging#adding-context)记录错误，并把错误传递给你的报告器。它会跳过预期结果，因此 `laravel::report(laravel::abort(404))` 什么也不做。

<a name="panics"></a>
### Panic

如果处理器发生 panic，Laravel 会捕获它，[记录](/rust/docs/logging#errors-and-panics)发生 panic 的文件和行号，并渲染 `500` 响应，同时应用继续处理其他请求。即便如此，对于你能预见到的故障，仍应返回 `Result` 错误，把 panic 留给真正的 bug。

<a name="error-pages"></a>
## 错误页面

[希望得到 JSON](/rust/docs/requests#content-negotiation)的请求，以及所有发往 `api` 组内路由的请求，都会收到 JSON 格式的错误，例如 `{ "message": "Not Found" }`。其他所有请求都会收到 HTML 错误页面。

在 JSON 响应中，`"message"` 来自设置状态码的那个错误，无论它是传给 `abort!` 或 `abort_with` 的，还是在[派生 `Status`](#errors-with-their-own-status) 的错误类型上用 `#[error("...")]` 定义的：

```rust
laravel::abort!(404, "That post doesn't exist.");
```

例如，返回 `BookingConflict`（`409`）会生成 `"This time slot is already booked"`，即使你附加了内部上下文也是如此。缺失的模型会生成 `ModelNotFound` 的消息，其中包含模型名和键；服务器故障则返回 `"Server Error"`，除非启用了调试模式或使用了 `abort_with`。

HTML 错误页面会显示状态码和原因短语，例如 `"404 Not Found"` 或 `"419 Page Expired"`，无论调试模式是否开启。`403` 页面则改为显示错误的消息，这样[策略的拒绝](/rust/docs/authorization#denying-with-a-message)就能解释为什么拒绝访问。启用调试模式时，服务器故障会渲染调试页面。

要自定义错误页面，请按状态码创建一个[视图](/rust/docs/views)，例如 `resources/views/errors/404.html`。你还可以在 `errors/4xx.html` 和 `errors/5xx.html` 创建回退视图，用于任何没有专门视图的状态码。每个视图都会收到 `status` 和 `message`：

```html
{% extends "layouts.app" %}

{% block content %}
    <h1>{{ status }}</h1>
    <p>{{ message }}</p>
{% endblock %}
```

如果你的应用使用 [Inertia](/rust/docs/inertia)，也可以改用前端页面组件来渲染错误。从 `HandleInertiaRequests` 中间件的 `error_page` 方法返回组件名称。该组件会收到一个包含 `status` 和 `message` 的 `error` prop，以及你共享的 props。新应用包含一个可自定义的 `Error` 页面组件：

```rust
use laravel::inertia;

impl inertia::Middleware for HandleInertiaRequests {
    fn error_page(&self) -> Option<&str> {
        Some("Error")
    }
}
```

要了解更多关于为错误页面设置标题和其他元数据的内容，请查看 Head 元数据指南中[错误页面](/rust/docs/head#error-pages)一节。

<a name="customizing-the-error-handler"></a>
## 自定义错误处理器

要自定义应用报告和渲染错误的方式，请在 `src/app.rs` 中调用 `with_errors`。它的闭包会收到 `Errors` 构建器和应用的配置，因此你可以在配置了错误追踪服务的密钥时按条件注册报告器：

```rust
use laravel::prelude::*;

Application::configure()
    .with_errors(|errors, config| {
        // ...
    })
```

<a name="reporting-errors"></a>
### 报告错误

Laravel 会自动记录每个服务器故障。若还要把特定类型的故障发送到外部服务，请在 `with_errors` 中为该类型注册报告器：

```rust
errors.report(|error: &PaymentError| {
    // 把错误发送到你的错误追踪服务...
});
```

要报告所有故障而不论其类型，请使用 `report_all`。它的闭包会收到 `laravel::Error`，你可以[检查](#inspecting-errors)它：

```rust
errors.report_all(|error| {
    // 把所有故障发送到你的错误追踪服务...
});
```

如果你的错误追踪服务与 `tracing` 集成，例如 Sentry，就不需要自定义报告器。Laravel 会在 `error` 级别记录每个故障，因此[添加该追踪服务的 tracing 层](/rust/docs/logging#sentry)就能自动捕获它们。

<a name="ignoring-errors-by-type"></a>
### 按类型忽略错误

要把预期内的故障排除在日志和报告器之外，请用 `dont_report` 忽略它们的类型。例如，一个已经会重试合作伙伴 API 失败调用的应用，可以忽略 [HTTP 客户端](/rust/docs/http-client)错误：

```rust
use laravel::http::client;

errors.dont_report::<client::Error>();
```

被忽略的错误仍会照常渲染响应。

<a name="rendering-errors"></a>
### 渲染错误

要用你自己的方式渲染特定错误类型，请用 `render` 注册渲染器。闭包会收到错误、请求和错误的状态码，并返回 `Option<Response>`。返回 `None` 会回退到 Laravel 的默认渲染。

Laravel 会原样发送渲染器返回的响应，因此请自行包含状态码，否则响应会是 `200 OK`。如果你的渲染器同时服务 API 客户端和浏览器，请检查 `request.wants_json()`。例如，下面这个渲染器会为 API 客户端返回 JSON 格式的拒付原因，为浏览器渲染一个 [Inertia 页面](/rust/docs/inertia#rendering-an-error-as-a-page)：

```rust
use laravel::inertia::props;
use serde_json::json;

errors.render(|error: &PaymentError, request, status| {
    let PaymentError::Declined { reason } = error else {
        return None;
    };

    if request.wants_json() {
        let body = json!({
            "message": error.to_string(),
            "reason": reason,
        });

        return Some((status, Json(body)).into_response());
    }

    let page = request
        .inertia()?
        .render("Billing/CardDeclined", props! { reason => reason });

    Some((status, page).into_response())
});
```

<a name="adjusting-every-error-response"></a>
### 调整每一个错误响应

要修改每一个渲染后的错误响应，请用 `respond` 注册回调。它会收到渲染后的 `Response`、错误和请求，并返回要发送的响应。例如，下面这个响应器会阻止浏览器和代理缓存错误页面：

```rust
errors.respond(|response, _error, _request| {
    response.with_header("cache-control", "no-store")
});
```

如果你的应用使用 Inertia，还可以用 `respond` 在发生 `419` 页面过期错误时，带着消息把用户重定向回他们的表单。要了解更多，请查看 Inertia 指南中[过期页面](/rust/docs/inertia#expired-pages)一节。

<a name="keeping-input-out-of-old-input"></a>
### 让输入不出现在旧输入中

当无效表单重定向返回时，Laravel 会把提交的字段作为[旧输入](/rust/docs/validation#errors-and-old-input)闪存到会话中。Laravel 绝不会闪存 `password`、`password_confirmation` 或 `current_password`。要排除更多敏感字段，请用 `dont_flash` 列出它们，嵌套字段使用「点」表示法：

```rust
errors.dont_flash(["ssn", "card.number", "card.cvc"]);
```

<a name="errors-from-packages"></a>
### 来自扩展包的错误

扩展包在其服务提供者的 `register` 方法中通过 `app.errors()` 配置自己的错误，使用的 `Errors` 构建器与 `with_errors` 相同。应用的 `with_errors` 会在所有服务提供者之后运行，因此你对同一错误类型的状态码映射会覆盖扩展包的映射，你的渲染器也会先运行（返回 `None` 则回退到扩展包的渲染器）。要了解更多关于在扩展包中注册错误的内容，请查看扩展包开发指南中[错误](/rust/docs/packages#errors)一节。

<a name="inspecting-errors"></a>
### 检查错误

在报告器、响应器和测试中，你可以用以下方法检查 `laravel::Error`：

| 方法 | 返回值 |
| --- | --- |
| `status()` | 它的状态码，例如 `StatusCode::PAYMENT_REQUIRED`。 |
| `is::<PaymentError>()` | 它是否为 `PaymentError`。 |
| `downcast_ref::<PaymentError>()` | 底层的 `PaymentError`，如果它确实是的话。 |
| `chain()` | 它的上下文消息，随后是错误本身及其原因。 |
| `location()` | 它被创建的位置，例如 `src/http/handlers/orders.rs:42:31`。 |

<a name="testing-errors"></a>
## 测试错误

在 [HTTP 测试](/rust/docs/testing)中，每个响应都会保留渲染它所用的错误，因此你可以直接对错误类型进行断言，而不必匹配 HTML 文本。使用 `assert_error` 检查渲染后的错误类型，使用 `assert_reported` 和 `assert_not_reported` 检查特定错误类型是否被报告（包括通过 `laravel::report` 报告的），使用 `assert_nothing_reported` 验证完全没有报告任何故障：

```rust
use laravel::http::client;
use laravel::model::create;
use laravel::testing::prelude::*;

use crate::models::Product;

#[laravel::test]
async fn a_declined_card_is_a_payment_error(app: Application) {
    app.post("/checkout")
        .await
        .assert_payment_required()
        .assert_error::<PaymentError>()
        .assert_nothing_reported();
}

#[laravel::test]
async fn products_show_without_recommendations(app: Application) -> laravel::Result<()> {
    let product = create!(Product { name: "Desk lamp" }).await?;

    let _http = client::fake()
        .with("recommendations.example.com/*", client::failed_connection());

    app.get(format!("/products/{}", product.id))
        .await
        .assert_ok()
        .assert_reported::<client::Error>();

    Ok(())
}
```
