# HTTP 客户端

- [简介](#introduction)
- [发起请求](#making-requests)
    - [响应](#responses)
    - [请求数据](#request-data)
    - [附加文件](#attaching-files)
    - [请求头](#headers)
    - [认证](#authentication)
    - [基础 URL 与可复用请求](#base-urls-and-reusable-requests)
    - [URL 参数](#url-parameters)
    - [超时](#timeouts)
    - [重试](#retries)
    - [错误处理](#error-handling)
- [并发请求](#concurrent-requests)
- [流式响应](#streaming-responses)
    - [服务器发送事件](#server-sent-events)
- [配置客户端](#configuring-the-client)
    - [传输选项](#transport-options)
    - [专用客户端](#dedicated-clients)
- [日志](#logging)
- [测试](#testing)
    - [伪造响应](#faking-responses)
    - [响应序列](#response-sequences)
    - [伪造回调](#fake-callbacks)
    - [伪造流式响应](#faking-streamed-responses)
    - [检查请求](#inspecting-requests)
    - [游离请求](#stray-requests)

<a name="introduction"></a>
## 简介

Laravel 提供了一个表达力强的 HTTP 客户端，它构建在 [reqwest](https://docs.rs/reqwest) 之上，用于向外部 API 和 Web 服务发起请求。它自带合理的超时设置、可配置的重试以及一流的错误处理，还允许你在测试中伪造发往外部服务的响应，让测试套件完全不接触网络。

客户端的全部函数和类型都位于 `laravel::http::client` 模块中。

<a name="making-requests"></a>
## 发起请求

用 `get`、`post`、`put`、`patch`、`delete` 或 `head` 开始一个请求，链式添加任意选项，然后 await 它：

```rust
use laravel::http::client;

let response = client::get("https://example.com/users").await?;
```

await 会发送请求并读取整个响应体。`404` 或 `500` 这类 HTTP 错误状态仍然返回 `Ok(response)`；只有请求无法发送或超时时，`?` 才会失败。如果想把非 2xx 状态自动转成错误，请参阅[错误处理](#error-handling)。

你可以在处理器、控制台命令、队列任务和监听器中发送请求。在自己派生的任务里，请使用 [`laravel::task::spawn`](/rust/docs/tasks#spawned-tasks) 而不是 `tokio::spawn`，这样任务才能继承应用的 HTTP 客户端上下文。

<a name="responses"></a>
### 响应

`Response` 提供以下方法来检查服务器的返回内容：

| 方法 | 返回值 |
| --- | --- |
| `status()` | `StatusCode`，可直接与整数比较（`response.status() == 404`）。 |
| `successful()` | 2xx 状态码返回 `true`。 |
| `redirect()` | 3xx 状态码返回 `true`。 |
| `failed()` | 4xx 或 5xx 状态码返回 `true`。 |
| `client_error()`、`server_error()` | 分别在 4xx 或 5xx 状态码时返回 `true`。 |
| `header("x-name")` | 响应头的值，类型为 `Option<&str>`。 |
| `headers()` | 全部响应头，类型为 `&HeaderMap`。 |
| `url()` | 跟随重定向之后的最终 URL。 |
| `bytes()`、`text()` | 响应体，类型为 `&Bytes` 或 `&str`。 |
| `json::<T>()` | 从 JSON 反序列化的响应体，类型为 `Result<T, Error>`。 |

请求完成时响应体已经缓冲在内存中，因此 `json()` 和 `text()` 是同步的。可以把 JSON 解码到你自己的结构体，也可以在你只需要几个字段时解码为 `serde_json::Value`：

```rust
use laravel::http::client;
use serde::Deserialize;

#[derive(Deserialize)]
pub struct GitHubUser {
    pub login: String,
    pub name: String,
}

let user: GitHubUser = client::get("https://api.github.com/users/taylorotwell")
    .await?
    .json()?;

let raw: serde_json::Value = client::get("https://api.github.com/users/taylorotwell")
    .await?
    .json()?;

let name = &raw["name"];
```

<a name="request-data"></a>
### 请求数据

用 `json` 可以把任意 `Serialize` 值作为 JSON 请求体发送：

```rust
use laravel::http::client;
use serde_json::json;

client::post("https://example.com/users")
    .json(json!({ "name": "Steve", "role": "Network Administrator" }))
    .await?;
```

用 `query` 可以追加查询字符串参数，来源可以是键值对、`json!` 对象或 `Serialize` 结构体（会自动省略 `None` 字段）：

```rust
use laravel::http::client;
use serde::Serialize;
use serde_json::json;

client::get("https://example.com/users")
    .query([("name", "Taylor"), ("role", "admin")])
    .await?;

client::get("https://example.com/users")
    .query(json!({ "name": "Taylor", "page": 2 }))
    .await?;

#[derive(Serialize)]
struct Search {
    q: String,
    page: u32,
    sort: Option<String>,
}

client::get("https://example.com/search")
    .query(Search {
        q: "laravel".into(),
        page: 2,
        sort: None,
    })
    .await?;
```

由于 Rust 数组要求元素类型一致，混合值类型时请使用 `json!` 或 `Serialize` 结构体，或者多次链式调用 `.query(..)`。

用 `form` 发送 URL 编码的表单请求体，用 `body` 发送带有显式内容类型的原始请求体，或者用 `body_file` 直接从磁盘流式发送文件，而不必先缓冲到内存中：

```rust
client::post("https://example.com/users")
    .form([("name", "Sara"), ("role", "Privacy Consultant")])
    .await?;

client::put("https://example.com/notes/1")
    .body("Remember the milk.", "text/plain")
    .await?;

client::put("https://example.com/backups/latest")
    .body_file("storage/app/backup.zip", "application/zip")
    .await?;
```

<a name="attaching-files"></a>
### 附加文件

用 `attach` 发送 multipart 文件上传，传入表单字段名和一个 `Attachment`。任何 `form` 字段都会与附加的文件一同发送：

```rust
use laravel::http::client::{self, Attachment};

client::post("https://example.com/reports")
    .attach("report", Attachment::from_path("storage/app/reports/q3.pdf"))
    .form([("quarter", "Q3")])
    .await?;
```

`Attachment::from_path` 会从磁盘流式读取文件，并把相对路径解析为相对于应用基础路径的位置。`Attachment::from_data(bytes, "avatar.png")` 会把内存中的字节以给定的文件名发送。内容类型根据文件名推断，除非你用 `named` 和 `mime` 覆盖文件名或 MIME 类型：

```rust
Attachment::from_path("storage/app/exports/1234.tmp")
    .named("export.csv")
    .mime("text/csv")
```

你也可以直接在处理器中转发收到的 `UploadedFile`：

```rust
use laravel::http::{UploadedFile, client};
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct StorePhoto {
    #[validate(required, image)]
    photo: UploadedFile,
}

pub async fn store(Valid(form): Valid<StorePhoto>) -> laravel::Result<Redirect> {
    client::post("https://storage.example.com/photos")
        .attach("photo", &form.photo)
        .await?;

    Ok(Redirect::back())
}
```

请在请求处理器内部转发上传的文件，而不要放在队列任务或后台任务中，因为请求一旦完成，Laravel 就会[清理临时的上传文件](/rust/docs/requests#keeping-uploaded-files)。

<a name="headers"></a>
### 请求头

用 `header` 添加单个请求头，或用 `headers` 一次添加多个请求头。设置请求头会替换之前同名的请求头：

```rust
use laravel::http::client;
use serde_json::json;

client::post("https://example.com/users")
    .headers([("x-tenant", "acme"), ("x-locale", "en")])
    .header("idempotency-key", "user-1234")
    .json(json!({ "name": "Taylor" }))
    .await?;
```

用 `accept` 设置 `Accept` 请求头，或使用简写 `accept_json`：

```rust
client::get("https://example.com/users").accept_json().await?;

client::get("https://example.com/reports/monthly")
    .accept("text/csv")
    .await?;
```

<a name="authentication"></a>
### 认证

你可以使用 bearer 令牌或 HTTP 基本认证来认证发出的请求。要把 bearer 令牌附加到请求的 `Authorization` 头（`Authorization: Bearer <token>`），请使用 `token` 方法：

```rust
use laravel::http::client;

let response = client::get("https://api.github.com/user")
    .token("your-token")
    .await?;
```

你可以用 `basic_auth` 方法指定 HTTP 基本认证凭据，它会把用户名和密码做 Base64 编码后写入 `Authorization: Basic` 头：

```rust
use laravel::http::client;

let response = client::get("https://example.com/user")
    .basic_auth("taylor@laravel.com", "secret")
    .await?;
```

对于期望自定义认证方案或 API 密钥请求头的 API，请用 `header` 直接传入请求头：

```rust
use laravel::http::client;

let response = client::get("https://api.example.com/events")
    .header("x-api-key", "your-api-key")
    .await?;
```

在生产应用中，请把 API 密钥和令牌存放在[自定义配置节](/rust/docs/configuration#your-own-config-sections)中，并把该配置节注入处理器或服务，从而让它们远离源码：

```rust
// src/config/services.rs
use laravel::config::Section;

#[derive(Clone, Section)]
pub struct GitHub {
    #[env("GITHUB_TOKEN", required)]
    pub token: String,
}
```

```rust
use laravel::config::Section;
use laravel::http::client;

use crate::config::services::GitHub;

pub async fn show(github: Section<GitHub>) -> laravel::Result<String> {
    let response = client::get("https://api.github.com/user")
        .token(&github.token)
        .await?;

    Ok(response.text().into_owned())
}
```

Laravel 会自动把 `Authorization`、`Proxy-Authorization` 和 `Cookie` 请求头的值标记为敏感信息，因此它们会在调试输出中被隐去。

<a name="base-urls-and-reusable-requests"></a>
### 基础 URL 与可复用请求

当你在多个地方调用同一个 API 时，可以用 `client::base_url` 构建一个可复用的 `PendingRequest` 模板。共享的请求头、令牌和错误处理只需配置一次，之后用相对路径调用 `get`、`post` 以及其他动词方法：

```rust
use laravel::config::Section;
use laravel::http::client::{self, PendingRequest};
use laravel::prelude::*;
use serde_json::json;

use crate::config::services::GitHub;

fn github(config: &GitHub) -> PendingRequest {
    client::base_url("https://api.github.com")
        .token(&config.token)
        .accept_json()
        .ensure_successful()
}

pub async fn show(config: Section<GitHub>) -> laravel::Result<Json<serde_json::Value>> {
    let github = github(&config);

    let user: serde_json::Value = github.get("/user").await?.json()?;

    let repositories: serde_json::Value = github
        .get("/user/repos")
        .query([("per_page", 100)])
        .await?
        .json()?;

    Ok(Json(json!({ "user": user, "repositories": repositories })))
}
```

<a name="url-parameters"></a>
### URL 参数

不要用 `format!` 把用户输入拼接进 URL，因为像 `../admin` 这样的值可能改变目标路径。请改用 `{name}` 占位符，并通过 `url_parameters` 传值，它会按单个路径段对每个参数做百分号编码：

```rust
use laravel::http::client;

client::get("https://api.github.com/repos/{owner}/{repo}")
    .url_parameters([("owner", "laravel"), ("repo", "framework")])
    .await?;
```

`url_parameters` 接受键值对，也接受像 `query` 那样的 `Serialize` 结构体。使用 `{+name}` 可以在展开参数时不做路径段编码，例如传入一个完整的基础 URL。

<a name="timeouts"></a>
### 超时

默认情况下，请求最多等待 30 秒来获取完整响应，并最多用 10 秒建立连接。可以用 `timeout` 覆盖单个请求的限制：

```rust
use laravel::http::client;
use laravel::prelude::*;

client::get("https://example.com").timeout(3.seconds()).await?;
```

超时的请求会返回 `Error::Connection`，其 `error.is_timeout()` 为 `true`。要更改整个应用的默认值，请[配置客户端](#configuring-the-client)。

<a name="retries"></a>
### 重试

如果你希望 HTTP 客户端在发生连接错误或非 2xx 错误时自动重试请求，请使用 `retry` 方法。传入最大尝试次数，以及两次尝试之间的固定延迟或 `Backoff::exponential` 延迟：

```rust
use laravel::http::client::{self, Backoff};
use laravel::prelude::*;
use serde_json::json;

client::post("https://example.com/webhooks")
    .json(json!({ "event": "order.shipped" }))
    .retry(3, 100.milliseconds())
    .await?;

client::get("https://example.com")
    .retry(5, Backoff::exponential(100.milliseconds())) // 100ms, 200ms, 400ms, 800ms
    .await?;
```

如果每一次尝试都失败，客户端会返回最后一次尝试的错误。

当 `429` 或 `503` 响应带有 `Retry-After` 头（秒数或 HTTP 日期均可）时，只要等待时间不超过请求的[超时](#timeouts)或 `total_timeout`，Laravel 就会至少等待那么久再重试。如果要求的延迟超出了剩余预算，客户端会立即停止重试并返回错误，由你决定处理方式或重新入队。

由于每次尝试都使用自己的[超时](#timeouts)，多次重试可能超出处理器的延迟预算。可以用 `total_timeout` 限制所有尝试与退避延迟的总时长：

```rust
use laravel::http::client::{self, Backoff};
use laravel::prelude::*;

client::get("https://api.github.com/users/taylorotwell")
    .timeout(2.seconds())
    .retry(5, Backoff::exponential(200.milliseconds()))
    .total_timeout(5.seconds())
    .await?;
```

使用 `total_timeout(5.seconds())` 时，若剩余 3 秒，则 3 秒的 `Retry-After` 会被遵守，尽管单次尝试被限制在 2 秒；而 24 小时的 `Retry-After` 会立即失败。

如果只想重试特定错误，请给 `retry_when` 传一个谓词（尝试次数从 1 开始计数）：

```rust
use laravel::http::client::{self, Error};
use laravel::prelude::*;

client::get("https://example.com")
    .retry(3, 100.milliseconds())
    .retry_when(|error, _attempt| matches!(error, Error::Connection(_)))
    .await?;
```

> [!WARNING]
> 重试会重新发送同一个 HTTP 请求。只应重试幂等操作，或受幂等键保护的请求。

<a name="error-handling"></a>
### 错误处理

默认情况下，4xx 和 5xx 响应返回 `Ok(response)`。调用 `ensure_successful` 可以把任何非 2xx 状态转换成 `Error::Status`：

```rust
use laravel::http::client;

let user: serde_json::Value = client::get("https://api.github.com/users/taylorotwell")
    .ensure_successful()
    .await?
    .json()?;
```

你也可以在检查响应之后调用 `response.ensure_successful()?`。

`client::Error` 把失败分为四个变体：

| 变体 | 原因 |
| --- | --- |
| `Error::Connection` | 没有收到响应（主机不可达、TLS 失败或超时）。 |
| `Error::Status` | 在使用 `ensure_successful` 或 `retry` 时返回了非 2xx 状态。调用 `error.response()` 检查它。 |
| `Error::Decode` | `json()` 无法把响应体反序列化为目标类型。 |
| `Error::Invalid` | 请求无法构建（URL 或请求头无效）。 |

对 `client::Error` 做匹配可以处理特定的失败情况：

```rust
use laravel::http::client::{self, Error};

let request = client::get("https://api.github.com/users/taylorotwell")
    .ensure_successful();

match request.await {
    Ok(response) => {
        // ...
    }
    Err(Error::Connection(error)) if error.is_timeout() => {
        // ...
    }
    Err(Error::Status(response)) if response.status() == 404 => {
        // ...
    }
    Err(error) => return Err(error.into()),
}
```

当通过 `?` 转换成 `laravel::Error` 并从处理器返回时，Laravel 会[报告](/rust/docs/errors)该失败并返回 `500`，同时记录 URL 和响应体的开头部分：

```text
the HTTP request to https://api.example.com/users returned 404 Not Found: {"message":"Not found"}
```

<a name="concurrent-requests"></a>
## 并发请求

当你需要从多个独立端点获取响应时，可以调用 `.send()` 取得每个请求的 future，再用 [`task::try_join!`](/rust/docs/tasks#concurrent-operations) 并发发送它们：

```rust
use laravel::http::client;
use laravel::task;

let (repository, release) = task::try_join!(
    client::get("https://api.github.com/repos/laravel/framework").send(),
    client::get("https://api.github.com/repos/laravel/framework/releases/latest").send(),
)?;
```

要限制大量请求的并发数，可以把它们包进流并调用 `.buffered(limit)`，它会保持输入顺序：

```rust
use laravel::http::client;
use laravel::stream::{self, StreamExt};

let responses: Vec<_> = stream::iter(["laravel", "symfony", "rust-lang"])
    .map(|org| {
        client::get("https://api.github.com/orgs/{org}")
            .url_parameters([("org", org)])
            .send()
    })
    .buffered(5)
    .collect()
    .await;
```

<a name="streaming-responses"></a>
## 流式响应

对于大型下载或流式 API（例如 AI 聊天补全），请调用 `stream()`，而不是等整个响应体读入内存。响应头一到，`stream()` 就会解析为一个 `StreamedResponse`。

调用 `chunks()` 可以按字节块逐个遍历响应体：

```rust
use laravel::http::client;
use laravel::stream::TryStreamExt;

let mut chunks = client::get("https://example.com/exports/orders.csv")
    .ensure_successful()
    .stream()
    .await?
    .chunks();

while let Some(chunk) = chunks.try_next().await? {
    // Process each chunk of bytes...
}
```

你也可以把 `chunks()` 直接接到[文件存储](/rust/docs/filesystem#streaming-large-files)上，而无需把下载内容缓冲在内存里：

```rust
use laravel::http::client;
use laravel::storage;

let response = client::get("https://example.com/exports/orders.csv")
    .ensure_successful()
    .stream()
    .await?;

storage::disk("local")?
    .write_stream("exports/orders.csv", response.chunks())
    .await?;
```

`StreamedResponse` 暴露了与 `Response` 相同的 `status()`、`header()` 和状态辅助方法。它的响应体只能消费一次：用 `chunks()` 读取原始字节，用 `events()` 读取[服务器发送事件](#server-sent-events)，或用 `into_response()` 把剩余内容缓冲成普通的 `Response`。

在流式传输期间，请求的[超时](#timeouts)作用于每次读取数据块，而不是整个流，因此活跃的长连接流不会超时。

<a name="server-sent-events"></a>
### 服务器发送事件

许多 AI 和实时 API 都以[服务器发送事件](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events)的形式流式返回响应。调用 `events()` 会逐个产出完整的事件，并暴露 `data()` 和 `json()`。

例如，下面这个处理器把流式的 OpenAI 补全代理给浏览器，以 [`EventStream`](/rust/docs/responses#event-streams) 响应的形式返回：

```rust
use laravel::config::Section;
use laravel::http::client;
use laravel::http::sse::EventStream;
use laravel::stream::TryStreamExt;
use serde_json::json;

use crate::config::services::OpenAi;

pub async fn chat(openai: Section<OpenAi>) -> laravel::Result<EventStream> {
    let mut events = client::post("https://api.openai.com/v1/chat/completions")
        .token(&openai.key)
        .json(json!({
            "model": "gpt-6.2-sol",
            "stream": true,
            "messages": [{ "role": "user", "content": "Write a haiku about Rust." }],
        }))
        .ensure_successful()
        .stream()
        .await?
        .events();

    Ok(EventStream::channel(async move |sender| {
        while let Some(event) = events.try_next().await? {
            if event.data() == "[DONE]" {
                break;
            }

            let delta: serde_json::Value = event.json()?;

            if let Some(content) = delta["choices"][0]["delta"]["content"].as_str() {
                sender.send(content).await?;
            }
        }

        Ok(())
    }))
}
```

<a name="configuring-the-client"></a>
## 配置客户端

`laravel::http::client` 中的所有顶层辅助函数（`client::get`、`client::post`、`client::base_url` 等等）都通过一个由应用管理的共享 `Client` 发送请求。共享同一个 `Client` 可以让整个应用的请求复用连接池中的 TCP 和 TLS 连接、默认超时以及请求钩子。

开箱即用时，共享客户端使用以下默认值：

| 设置 | 默认值 |
| --- | --- |
| `timeout` | 30 秒 |
| `connect_timeout` | 10 秒 |
| `user_agent` | `Laravel-Rust/<version>` |

要为整个应用自定义这些默认值，请构造一个 `Client`，并在 `src/app.rs` 的 `.with_services` 中通过 `app.instance` 注册它：

```rust
use laravel::http::client::Client;
use laravel::prelude::*;

Application::configure()
    .with_services(|app| {
        app.instance(
            Client::new()
                .timeout(10.seconds())
                .connect_timeout(5.seconds())
                .user_agent("Acme/1.0")
                .before_sending(|request| request.header("x-tenant", "acme"))
                .after_response(|response| {
                    tracing::debug!(status = %response.status(), "API response");
                }),
        );
    })
```

通过 `app.instance`（而不是惰性的 `singleton`）注册客户端，可以确保在应用启动期间其他服务发送 HTTP 请求时，该客户端已经可用。

生命周期钩子让你能够检查或转换经过某个客户端的每一个发出的请求和返回的响应。`before_sending` 钩子按注册顺序在每个请求发送前运行，`after_response` 钩子则观察每一个返回的响应，包括每次重试尝试和测试中的伪造响应。

如果某个 `before_sending` 钩子只应作用于特定 API，请在修改请求前检查 `request.url()`：

```rust
use laravel::http::client::Client;

let client = Client::new().before_sending(|request| {
    if request
        .url()
        .is_ok_and(|url| url.host_str() == Some("api.example.com"))
    {
        request.token("secret")
    } else {
        request
    }
});
```

<a name="transport-options"></a>
### 传输选项

当你需要直接配置底层的 `reqwest` 传输层时（例如添加自定义 CA 证书、配置双向 TLS 或 HTTP 代理，或者修改重定向策略），请给 `configure_transport` 传一个闭包。该闭包接收 reqwest 的 `ClientBuilder` 并返回配置好的 builder。

请从 `laravel::http::client::reqwest` 导入 reqwest 类型，这样你的代码始终与 Laravel 内置的 reqwest 版本一致：

```rust
use laravel::http::client::{Client, reqwest};

let client = Client::new().configure_transport(|transport| {
    transport.redirect(reqwest::redirect::Policy::none())
});
```

你也可以在单个请求上调用 `configure_transport`，而不是在共享的 `Client` 上调用。这样做会为该请求创建一个独立的连接池，不影响应用中的其他请求。

<a name="dedicated-clients"></a>
### 专用客户端

有时某个第三方集成需要自己的 `User-Agent`、更严格的超时、自定义 TLS 证书，或者一套你不想让所有发出请求都套用的重定向策略。这种情况下，你可以构造一个专用的 `Client`，直接在其上调用 `get`、`post`、`base_url` 以及其他请求方法。

由于每个 `Client` 都维护自己的连接池，请避免在每个请求处理器内部新建一个。你应该把专用 `Client` 包装成[服务](/rust/docs/container)，在 `src/app.rs` 中注册一次，然后注入到需要它的地方：

```rust
// src/services/reports.rs
use laravel::http::client::Client;
use laravel::prelude::*;

pub struct ReportsClient {
    http: Client,
}

impl ReportsClient {
    pub fn new() -> Self {
        Self {
            http: Client::new()
                .timeout(60.seconds())
                .user_agent("Acme Reports/1.0"),
        }
    }

    pub async fn monthly(&self) -> laravel::Result<String> {
        let response = self
            .http
            .get("https://reports.example.com/monthly")
            .ensure_successful()
            .await?;

        Ok(response.text().into_owned())
    }
}
```

在 `src/app.rs` 中注册该服务，然后在处理器中用 `Inject` 解析它：

```rust
// src/app.rs
use laravel::prelude::*;

use crate::services::reports::ReportsClient;

Application::configure()
    .with_services(|app| {
        app.instance(ReportsClient::new());
    })
```

```rust
use laravel::prelude::*;

use crate::services::reports::ReportsClient;

pub async fn show(reports: Inject<ReportsClient>) -> laravel::Result<String> {
    reports.monthly().await
}
```

即使请求是通过专用 `Client` 发出的，`client::fake()` 在[测试](#testing)中仍会自动拦截它们。

<a name="logging"></a>
## 日志

HTTP 客户端会为每个发出的请求输出一条 `debug` 日志，其 target 为 `laravel::http::client`，记录方法、URL、状态以及 `duration_ms`（或失败原因）。用 `LOG_LEVEL=info,laravel::http::client=debug` 启用它。凭据和查询字符串会自动从记录的 URL 和错误消息中移除，因此 API 密钥永远不会泄漏。

启用[分布式链路追踪](/rust/docs/tracing#traces-across-services)后，请求的每次尝试都会创建自己的 span 并发送自己的 W3C `traceparent` 头，因此一个重试过的请求会显示为每次尝试一个 span。

<a name="testing"></a>
## 测试

<a name="faking-responses"></a>
### 伪造响应

在测试中调用 `client::fake()` 可以拦截发出的请求并返回伪造响应，而不接触网络。默认情况下，每个请求都会收到一个空的 `200` 响应：

```rust
use laravel::http::client;
use laravel::testing::prelude::*;

#[laravel::test]
async fn shows_a_github_profile(app: Application) {
    let http = client::fake();

    app.get("/profile").await.assert_ok();

    http.assert_sent_count(1);
}
```

在驱动应用的过程中，请保持返回的伪造句柄存活；丢弃它就会恢复真实的网络请求。每个测试的伪造都是隔离到它自己的应用中的，因此并发测试之间不会互相干扰。

给 `.with(..)` 传 URL 模式可以返回自定义响应。模式可以匹配 URL 中的任意位置，支持 `*` 通配符，并按注册顺序匹配。响应可以是状态码、字符串、JSON 值或 `client::response()` 构建器：

```rust
use serde_json::json;

let http = client::fake()
    .with(
        "api.github.com/users/*",
        json!({ "login": "taylorotwell", "name": "Taylor Otwell" }),
    )
    .with(
        "api.stripe.com/*",
        client::response()
            .status(402)
            .json(json!({ "error": "card_declined" })),
    )
    .with("example.com/health", 503)
    .with("*", "Hello World");
```

用 `client::failed_connection()` 模拟网络失败，它会返回 `Error::Connection`：

```rust
let http = client::fake().with("api.github.com/*", client::failed_connection());
```

伪造的请求仍会执行客户端钩子和重试逻辑，只是重试之间不会真正休眠。

> [!NOTE]
> `client::fake()` 只拦截通过 `laravel::http::client` 发出的请求。那些自行创建内部 HTTP 客户端的第三方 SDK 会绕过这个伪造机制。

<a name="response-sequences"></a>
### 响应序列

用 `client::sequence()` 可以为同一个 URL 模式返回一系列不同的响应，这在测试重试时很有用：

```rust
use laravel::http::client;
use serde_json::json;

let http = client::fake().with(
    "api.github.com/*",
    client::sequence()
        .push(client::failed_connection())
        .push(503)
        .push(json!({ "login": "taylorotwell" })),
);
```

序列用尽后，后续请求会以 `Error::Invalid` 失败，除非你用 `when_empty` 配置了兜底响应。与 `push` 一样，`when_empty` 接受任何伪造响应值：状态码、字符串、JSON 值、`client::response()` 构建器、`client::failed_connection()`，或者一个[回调闭包](#fake-callbacks)：

```rust
let http = client::fake().with(
    "api.github.com/*",
    client::sequence().push("Hello World").when_empty(
        client::response()
            .status(404)
            .json(json!({ "error": "not_found" })),
    ),
);
```

<a name="fake-callbacks"></a>
### 伪造回调

当伪造响应取决于传入的请求时，请给 `with` 传一个闭包。该闭包接收 `&Request`，可以返回任何伪造响应值（状态码、字符串、JSON 值或 `client::response()` 构建器）：

```rust
use laravel::http::client::{self, Request};

let http = client::fake().with("api.example.com/*", |request: &Request| {
    if request.has_header("authorization", "Bearer secret") {
        200
    } else {
        401
    }
});
```

在回调中，你可以像在断言里那样，用同样的 [`Request` 方法](#inspecting-requests)检查发出请求的任何部分。

<a name="faking-streamed-responses"></a>
### 伪造流式响应

当代码调用 `stream()` 时，伪造的响应体会逐行到达。例如，下面这个测试为[聊天处理器](#server-sent-events)伪造了一个 OpenAI 服务器发送事件流：

```rust
use laravel::http::client;
use laravel::testing::prelude::*;

#[laravel::test]
async fn chat_replies_stream(app: Application) {
    let http = client::fake().with(
        "api.openai.com/*",
        client::response()
            .header("content-type", "text/event-stream")
            .body(concat!(
                "data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}\n\n",
                "data: {\"choices\":[{\"delta\":{\"content\":\"lo!\"}}]}\n\n",
                "data: [DONE]\n\n",
            )),
    );

    app.get("/chat")
        .await
        .assert_ok()
        .assert_see("data: Hel")
        .assert_see("data: lo!");
}
```

<a name="inspecting-requests"></a>
### 检查请求

伪造处于活动状态时会记录每一个发出的请求，包括重试。用 `assert_sent` 可以验证至少有一个记录的请求满足谓词：

```rust
use laravel::http::Method;

http.assert_sent(|request| {
    request.method() == Method::POST
        && request.url() == "https://example.com/users"
        && request.has_header("x-tenant", "acme")
        && request.data()["name"] == "Taylor"
});

http.assert_not_sent(|request| request.url().contains("/posts"));
http.assert_sent_count(5);
http.assert_nothing_sent();
```

在 `assert_sent` 的谓词和[伪造回调](#fake-callbacks)中，`Request` 都暴露了完整的发出请求：

| 方法 | 说明 |
| --- | --- |
| `method()` | HTTP `Method`（`GET`、`POST` 等） |
| `url()` | 解析后的完整 URL，包含基础 URL 和查询字符串 |
| `header(name)` | 请求头的文本值，类型为 `Option<&str>` |
| `has_header(name, value)` | 该请求头是否以给定的值发送 |
| `headers()` | 全部发出的请求头，类型为 `HeaderMap` |
| `body()` | 原始请求体字节（`&[u8]`） |
| `data()` | 解析后的 JSON、表单或 multipart 文本字段，类型为 `serde_json::Value` |
| `json::<T>()` | 把 JSON 请求体反序列化为指定类型的结构体 |
| `files()` | 附加的 multipart 文件（`&[SentFile]`） |
| `has_file(name, file_name)` | 是否在指定字段下附加了指定文件名的 multipart 文件 |

例如，用 `has_file` 检查 multipart 上传：

```rust
http.assert_sent(|request| request.has_file("report", "q3.pdf"));
```

要编写自定义断言，`sent()` 返回所有记录的请求，`recorded()` 返回 `(Request, Response)` 对：

```rust
let [(request, response)] = http.recorded().try_into().unwrap();

assert_eq!(response.status(), 500);
```

<a name="stray-requests"></a>
### 游离请求

未匹配的请求默认会收到一个空的 `200` 响应。调用 `prevent_stray_requests` 可以让任何意外请求以 `Error::Invalid` 失败：

```rust
use serde_json::json;

let http = client::fake()
    .with("api.github.com/*", json!({ "login": "taylorotwell" }))
    .prevent_stray_requests();
```

如果要在拦截其他所有游离请求的同时允许特定的真实主机（例如本地测试服务器），请使用 `allow_stray_requests`：

```rust
use serde_json::json;

let http = client::fake()
    .with("api.github.com/*", json!({ "login": "taylorotwell" }))
    .allow_stray_requests(["http://127.0.0.1:5000/*"]);
```
