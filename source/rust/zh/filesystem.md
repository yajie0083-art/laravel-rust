# 文件存储

- [简介](#introduction)
- [配置](#configuration)
    - [public 磁盘](#the-public-disk)
    - [Laravel Cloud 对象存储](#laravel-cloud-object-storage)
    - [兼容 S3 的磁盘](#s3-compatible-disks)
    - [读穿透磁盘](#read-through-disks)
- [获取磁盘实例](#obtaining-disk-instances)
    - [按需磁盘](#on-demand-disks)
- [读取文件](#retrieving-files)
    - [下载文件](#downloading-files)
    - [文件 URL](#file-urls)
    - [临时 URL](#temporary-urls)
    - [文件元数据](#file-metadata)
- [存储文件](#storing-files)
    - [流式传输大文件](#streaming-large-files)
    - [复制和移动文件](#copying-and-moving-files)
    - [文件上传](#file-uploads)
- [删除文件](#deleting-files)
- [目录](#directories)
- [测试](#testing)

<a name="introduction"></a>
## 简介

应用会存储许多种类的文件：用户头像、生成的发票，以及每晚导出的报表。`laravel::storage` 模块在本地文件系统、[Laravel Cloud Object Storage](#laravel-cloud-object-storage) 和兼容 S3 的对象存储之上提供了统一的 API，因此无论文件在本地还是在云端，你的代码都以相同的方式读写它们。

<a name="configuration"></a>
## 配置

文件存放在具名磁盘上，每个磁盘映射到一个本地目录或一个兼容 S3 的存储桶。`FILESYSTEM_DISK` 环境变量指定 `laravel::storage` 中顶层函数使用的默认磁盘。Laravel 开箱即用地配置了三个磁盘：

| 磁盘 | 位置 | 访问方式 |
| --- | --- | --- |
| `local` | `storage/app/private`（默认磁盘）。 | 你的处理器和[临时 URL](#temporary-urls)。 |
| `public` | `storage/app/public`。 | 可从 `/storage` 公开下载。 |
| `s3` | 通过 `AWS_*` 变量配置的存储桶。 | 由你的存储桶策略控制。 |

大多数应用只需要这些内置磁盘。要添加另一个磁盘，请创建一个 `src/config/filesystems.rs` [配置文件](/rust/docs/configuration#config-files)，从 `Filesystems::from_env` 开始，并注册你的磁盘。本地磁盘的根目录相对于应用的基础路径解析：

```rust
// src/config/filesystems.rs
use laravel::config::filesystems::{Filesystems, LocalDisk};
use laravel::config::{self, Env};

#[config::section]
fn filesystems(env: &Env) -> Filesystems {
    let mut filesystems = Filesystems::from_env(env);

    filesystems.add_disk("documents", LocalDisk::new("storage/app/documents"));

    filesystems
}
```

在 `src/config/mod.rs` 中注册该模块：

```rust
mod filesystems;
```

<a name="the-public-disk"></a>
### public 磁盘

`public` 磁盘用于存放打算公开访问的文件，例如用户头像。Laravel 直接在 `/storage` 下提供这些文件，因此保存在 `avatars/1.png` 的文件会通过 `https://example.com/storage/avatars/1.png` 提供访问。

自定义的本地磁盘在你指定挂载路径之前不会通过 HTTP 提供访问。只指定挂载路径时，文件只能通过[临时 URL](#temporary-urls)下载。链式调用 `.public()` 还可以允许公开直接下载：

```rust
filesystems.add_disk(
    "images",
    LocalDisk::new("storage/app/images").mount("/images").public(),
);

filesystems.add_disk(
    "documents",
    LocalDisk::new("storage/app/documents").mount("/documents"),
);
```

在这种配置下，保存在 `images` 磁盘上 `banners/hero.png` 的文件会通过 `https://example.com/images/banners/hero.png` 公开访问，而 `documents` 磁盘上的文件只能通过签名的[临时 URL](#temporary-urls)在 `/documents` 下访问。

如果你应用的某条路由与磁盘挂载的路径相同，则以你的路由为准。

<a name="laravel-cloud-object-storage"></a>
### Laravel Cloud 对象存储

部署到 [Laravel Cloud](https://laravel.com/cloud) 时，请把上传和生成的文件存到 [Laravel Cloud Object Storage](https://laravel.com/cloud/docs/resources/object-storage) 的存储桶中，而不是本地文件系统，因为容器磁盘在每次部署时都会重置，并且不会在实例之间共享。Laravel Cloud Object Storage 开箱即用，不需要额外的 Cargo feature 或 AWS SDK 依赖。

当你在 Laravel Cloud 控制台中为某个环境挂载存储桶时，Laravel 会自动以你选择的磁盘名称注册它。这会替换任何同名的内置磁盘（例如 `local` 或 `public`），因此你的应用可以在开发时继续使用本地磁盘，在生产环境切换到 Cloud 存储桶，而无需改动代码。如果你在控制台把某个存储桶标记为该环境的默认磁盘，顶层 `laravel::storage` 调用就会自动指向该存储桶。

存储桶的可见性作用于它的所有文件。公开存储桶中的文件会通过该存储桶的公开域名提供[公开 URL](#file-urls)，而私有存储桶中的文件只能通过签名的[临时 URL](#temporary-urls)访问（有效期最长 7 天）。如果你的应用同时存放公开和私有文件，请挂载一个私有存储桶作为默认磁盘，再挂载一个名为 `public` 的公开存储桶。

要从 Laravel Cloud 之外连接 Laravel Cloud 存储桶（例如在本地开发时），请在 `src/config/filesystems.rs` 中用控制台里的存储桶名称、端点和访问密钥注册一个 `LaravelCloudDisk`（私有存储桶请省略 `.public_url(..)`）：

```rust
// src/config/filesystems.rs
use laravel::config::filesystems::LaravelCloudDisk;

filesystems.add_disk(
    "avatars",
    LaravelCloudDisk::new(
        "avatars",
        env.get::<String>("CLOUD_BUCKET_ENDPOINT").unwrap_or_default(),
        env.get::<String>("CLOUD_BUCKET_KEY").unwrap_or_default(),
        env.get::<String>("CLOUD_BUCKET_SECRET").unwrap_or_default(),
    )
    .public_url("https://avatars.laravel.cloud"),
);
```

<a name="s3-compatible-disks"></a>
### 兼容 S3 的磁盘

要把文件存到 Amazon S3 或任何兼容 S3 的对象存储，请在 `Cargo.toml` 中启用 Laravel 的 `s3` Cargo feature：

```toml
[dependencies]
laravel-rust = { version = "0.1", features = ["s3"] }
```

接下来，在 `.env` 文件中设置 `AWS_*` 变量。如果你省略访问密钥和密钥，磁盘会回退到 AWS SDK 的默认凭证链，例如 EC2 或 ECS 的 IAM 角色：

```ini
FILESYSTEM_DISK=s3

AWS_ACCESS_KEY_ID=your-key
AWS_SECRET_ACCESS_KEY=your-secret
AWS_DEFAULT_REGION=us-east-1
AWS_BUCKET=your-bucket
```

`s3` 磁盘可用于任何兼容 S3 的服务，包括 Cloudflare R2、DigitalOcean Spaces 和 MinIO。把 `AWS_ENDPOINT` 设为你的服务商端点，并对 MinIO 这类需要路径风格 URL 的服务商启用 `AWS_USE_PATH_STYLE_ENDPOINT`：

```ini
AWS_ENDPOINT=https://objects.example.com
AWS_USE_PATH_STYLE_ENDPOINT=true
AWS_URL=https://cdn.example.com
```

`AWS_URL` 设置[公开文件 URL](#file-urls)的基础 URL，例如 CDN 域名。文件是否可公开读取由你的存储桶策略控制；Laravel 从不会修改对象的 ACL，因此为私有存储桶生成公开 URL 并不会暴露该文件。

要配置额外的 S3 存储桶，请在 `src/config/filesystems.rs` 中添加一个 `S3Disk`。你可以链式调用 `credentials`、`endpoint`、`path_style` 和 `public_url` 来自定义该磁盘：

```rust
use laravel::config::filesystems::S3Disk;

filesystems.add_disk(
    "documents",
    S3Disk::new("acme-documents", "eu-west-1")
        .credentials(
            env.get::<String>("DOCS_AWS_ACCESS_KEY_ID").unwrap_or_default(),
            env.get::<String>("DOCS_AWS_SECRET_ACCESS_KEY").unwrap_or_default(),
        )
        .endpoint("https://objects.example.com")
        .path_style()
        .public_url("https://documents.example.com"),
);
```

<a name="read-through-disks"></a>
### 读穿透磁盘

当把文件从一个磁盘迁移到另一个磁盘（例如从本地存储迁移到 S3）时，读穿透磁盘可以让你的应用在过渡期间保持在线。读取会先检查主磁盘，未命中时回退到备用磁盘，而写入始终指向主磁盘：

```rust
use laravel::config::filesystems::ReadThroughDisk;

filesystems.add_disk("uploads", ReadThroughDisk::new("s3", "local"));
```

默认情况下，当读取命中备用磁盘时，Laravel 会把文件复制到主磁盘，以便后续读取直接从主磁盘提供。如果这次提升复制失败，读取仍然会成功，除非你链式调用 `.throw_on_promotion_failure()`。要完全禁用自动提升，请链式调用 `.without_promotion()`。

删除文件会同时从两个磁盘移除它，这样过期的副本就不会从备用磁盘重新出现。

<a name="obtaining-disk-instances"></a>
## 获取磁盘实例

`laravel::storage` 中的顶层函数操作的是你的默认磁盘。例如，下面这个处理器会把一份 CSV 报表写入默认磁盘：

```rust
use laravel::prelude::*;
use laravel::storage;

pub async fn store() -> laravel::Result<Redirect> {
    storage::put("reports/monthly.csv", "name,total\nTaylor,42\n").await?;

    Ok(Redirect::back())
}
```

要操作特定磁盘，请把磁盘名称传给 `storage::disk`，它返回一个具有相同方法的磁盘句柄：

```rust
storage::disk("s3")?
    .put("reports/monthly.csv", "name,total\nTaylor,42\n")
    .await?;
```

存储函数可以在应用运行的任何地方使用，包括处理器、控制台命令和队列 job。路径相对于磁盘的根目录，因此 `local` 磁盘上的 `reports/monthly.csv` 对应 `storage/app/private/reports/monthly.csv`。以 `/` 开头或包含 `..` 段的路径会被拒绝，并返回 `storage::InvalidPath`。

<a name="on-demand-disks"></a>
### 按需磁盘

当你需要一个配置中未定义的磁盘（例如通过控制台命令传入的目录）时，可以用 `storage::build` 动态构建一个：

```rust
use laravel::config::filesystems::LocalDisk;
use laravel::storage;

let imports = storage::build(LocalDisk::new("/var/imports"))?;

let orders = imports.get("orders.csv").await?;
```

按需的本地磁盘不会注册为 HTTP 挂载，也无法生成 URL，但仍然可以提供[下载](#downloading-files)。按需的 S3 磁盘则可以照常生成公开 URL 和临时 URL。

<a name="retrieving-files"></a>
## 读取文件

用 `storage::get` 读取文件的字节，或用 `storage::json` 把 JSON 文件反序列化为任何实现了 `Deserialize` 的类型：

```rust
use laravel::storage;
use serde::Deserialize;

#[derive(Deserialize)]
struct Settings {
    theme: String,
    notifications: bool,
}

let contents = storage::get("reports/monthly.csv").await?;

let settings: Settings = storage::json("settings.json").await?;
```

由于 `get` 和 `json` 会把整个文件缓冲到内存中，它们会拒绝大于 8 MiB 的文件，并返回 `storage::TooLarge`。对于更大的文件，请用 `get_with_limit` 提高上限，或用 `read_stream` 分块流式读取：

```rust
use laravel::storage;
use laravel::stream::TryStreamExt;

let contents = storage::get_with_limit("exports/orders.csv", 32 * 1024 * 1024)
    .await?;

let mut file = storage::read_stream("exports/orders.csv").await?;

while let Some(chunk) = file.stream.try_next().await? {
    // Process each chunk of bytes...
}
```

用 `storage::exists` 或 `storage::missing` 检查文件是否存在：

```rust
if storage::exists("reports/monthly.csv").await? {
    // ...
}
```

读取不存在的文件会返回 `storage::NotFound`。直接从处理器返回该错误会产生一个 `500` 响应，因为内部文件缺失通常意味着有 bug。当请求指定了文件名时，请把 `NotFound` 转换成 `404`：

```rust
use laravel::prelude::*;
use laravel::storage::{self, Bytes, NotFound};

pub async fn show(Params(name): Params<String>) -> laravel::Result<Bytes> {
    match storage::get(&format!("reports/{name}")).await {
        Err(error) if error.is::<NotFound>() => Err(laravel::abort(404)),
        contents => contents,
    }
}
```

<a name="downloading-files"></a>
### 下载文件

在处理器中返回 `storage::download`，可以提示浏览器保存文件。默认情况下，浏览器使用路径中的文件名；可以链式调用 `.name(..)` 自定义它。要在浏览器中内联显示文件（例如 PDF 或图片），请改用 `storage::response`。如果文件不存在，两者都会返回 `404`：

```rust
use laravel::prelude::*;
use laravel::storage::{self, FileResponse};

use crate::models::User;

pub async fn invoice(
    user: Authenticated<User>,
    Params(id): Params<u64>,
) -> laravel::Result<FileResponse> {
    // Verify that the user is authorized to view this invoice...

    Ok(storage::download(&format!("invoices/{id}.pdf"))?.name("Invoice.pdf"))
}
```

由于下载会经过你的处理器，你可以对每个请求进行授权。对于发票这类私有文件，请使用 `download`，而不是暴露公开 URL。

<a name="file-urls"></a>
### 文件 URL

调用 `url` 可以获取文件在 `public` 磁盘、标记了 `.public()` 的自定义本地磁盘、公开的 Laravel Cloud 存储桶或 S3 磁盘上的公开 URL：

```rust
use laravel::storage;

let url = storage::disk("public")?.url("avatars/1.png").await?;
```

在 `public` 磁盘上，它返回 `https://example.com/storage/avatars/1.png`。在公开的 Laravel Cloud 存储桶上，它返回该存储桶公开域名下的 URL。在 S3 磁盘上，如果配置了 `AWS_URL` 就用它，否则使用存储桶的 URL。

<a name="temporary-urls"></a>
### 临时 URL

要授予对私有文件的限时访问，请生成一个签名的临时 URL：

```rust
use laravel::prelude::*;
use laravel::storage;

let url = storage::temporary_url("invoices/1.pdf", 5.minutes()).await?;
```

在本地磁盘上，Laravel 用 `APP_KEY` 对 URL 签名，并通过该磁盘的[挂载点](#the-public-disk)提供访问。在 S3 和 Laravel Cloud 上，预签名 URL 会让浏览器直接访问你的存储桶。

你还可以用 `temporary_upload_url` 让浏览器直接上传到磁盘（在 S3 或 Laravel Cloud 上，这样可以避免让视频这类大文件经过你的应用服务器），它返回签名 URL、HTTP 方法和必需的请求头：

```rust
let upload = storage::temporary_upload_url("incoming/video.mp4", 5.minutes()).await?;

// Send upload.url, upload.method, and upload.headers to the browser...
```

<a name="file-metadata"></a>
### 文件元数据

用 `size`、`last_modified` 和 `mime_type` 查看单个属性，或用 `metadata` 一次获取全部三项：

```rust
use laravel::storage;

let bytes = storage::size("reports/monthly.csv").await?;
let modified = storage::last_modified("reports/monthly.csv").await?;
let mime_type = storage::mime_type("reports/monthly.csv").await?;

let metadata = storage::metadata("reports/monthly.csv").await?;

let size = metadata.size;
let content_type = metadata.content_type;
let last_modified = metadata.last_modified;
```

由于 MIME 类型是根据文件名推断的，或者由存储后端报告，而不是通过检查文件字节得出，因此不要依赖 `mime_type` 做安全校验。

<a name="storing-files"></a>
## 存储文件

用 `storage::put` 写入文件，它会替换该路径上已有的文件。它接受拥有所有权或借用的字符串，以及字节切片。例如，下面这段代码存储一个 CSV 字符串，以及一张通过 [HTTP 客户端](/rust/docs/http-client)获取的头像：

```rust
use laravel::http::client;
use laravel::storage;

storage::put("reports/monthly.csv", "name,total\nTaylor,42\n").await?;

let avatar = client::get("https://example.com/avatars/taylor.png")
    .ensure_successful()
    .await?;

storage::put("avatars/1.png", avatar.bytes()).await?;
```

<a name="streaming-large-files"></a>
### 流式传输大文件

`put` 会把整个文件放在内存中。对于视频或数据库导出这类大文件，请用 `write_stream` 在数据块到达时直接流式写入存储：

```rust
use laravel::http::client;
use laravel::storage;

let export = client::get("https://partner.example.com/exports/orders.csv")
    .stream()
    .await?;

storage::disk("s3")?
    .write_stream("exports/orders.csv", export.chunks())
    .await?;
```

要以分块方式从存储中流式读取文件，请调用 `read_stream`。它的 `stream` 字段会逐块产出文件的字节，你可以直接把它接到另一个磁盘的 `write_stream` 上。

<a name="copying-and-moving-files"></a>
### 复制和移动文件

用 `copy` 和 `move_to` 在同一个磁盘内复制或移动文件，或用 `copy_to_disk` 和 `move_to_disk` 在磁盘之间传输文件（`copy_to_disk_as` 和 `move_to_disk_as` 会把文件存到目标磁盘上的不同路径）：

```rust
use laravel::storage;

storage::copy("reports/annual.pdf", "archive/annual.pdf").await?;

let local = storage::disk("local")?;
let s3 = storage::disk("s3")?;

local.copy_to_disk(&s3, "reports/annual.pdf").await?;

local.move_to_disk_as(&s3, "reports/annual.pdf", "archive/annual.pdf").await?;
```

跨磁盘移动文件时会先复制，只有复制成功后才删除原文件。

<a name="file-uploads"></a>
### 文件上传

头像、文档这类用户上传，会作为 `UploadedFile` 字段出现在[经过验证的表单](/rust/docs/validation#files)中。调用 `.store(directory)` 可以把文件以随机生成的文件名保存，扩展名根据文件内容推断。`store` 返回保存后的路径，方便你持久化到数据库：

```rust
use laravel::http::UploadedFile;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct UpdateAvatar {
    #[validate(required, image, max_kilobytes(2048))]
    avatar: UploadedFile,
}

pub async fn update(Valid(form): Valid<UpdateAvatar>) -> laravel::Result<Redirect> {
    let path = form.avatar.store("avatars").disk("public").await?;

    // Save the path on the user...

    Ok(Redirect::back())
}
```

省略 `.disk(..)` 会写入默认磁盘。要自己选择文件名，请使用 `store_as`。例如，下面这个处理器用用户 ID 给每个头像命名：

```rust
use laravel::prelude::*;

use crate::models::User;

pub async fn update(
    user: Authenticated<User>,
    Valid(form): Valid<UpdateAvatar>,
) -> laravel::Result<Redirect> {
    let extension = form.avatar.extension().unwrap_or("png");

    form.avatar
        .store_as("avatars", format!("{}.{extension}", user.id))
        .disk("public")
        .await?;

    Ok(Redirect::back())
}
```

`extension()` 检查的是文件内容，而不是客户端提供的文件名，因此在 `image` 验证规则通过后，它一定是 `png` 或 `jpg` 这样的有效图片扩展名。

绝不要把 `client_name` 传给 `store_as`，因为这个值由用户控制，可能覆盖其他用户的文件。要了解更多关于检查上传文件的方法，请查看请求指南中的[文件上传](/rust/docs/requests#files)一节。

<a name="deleting-files"></a>
## 删除文件

用 `storage::delete` 删除文件。删除不存在的路径会成功，且不会报错：

```rust
use laravel::storage;

storage::delete("avatars/1.png").await?;
```

<a name="directories"></a>
## 目录

用 `files` 列出目录中的文件，用 `all_files` 一并包含嵌套子目录中的文件。类似地，`directories` 和 `all_directories` 分别列出子目录和嵌套子目录。它们都返回路径流，你可以用 `try_collect` 收集：

```rust
use laravel::storage;
use laravel::stream::TryStreamExt;

let reports: Vec<String> = storage::files("reports")?.try_collect().await?;
```

用 `make_directory` 创建目录，并自动创建缺失的父目录；如果目录已存在，会成功且不报错。用 `delete_directory` 删除目录及其全部内容：

```rust
storage::make_directory("reports/2026").await?;

storage::delete_directory("reports/2025").await?;
```

<a name="testing"></a>
## 测试

在测试开始时调用 `storage::fake`，可以在测试期间把任何磁盘（包括 `s3`）替换为一个独立的空临时目录：

```rust
use laravel::http::client::Attachment;
use laravel::model::create;
use laravel::storage;
use laravel::testing::prelude::*;

use app::models::User;

#[laravel::test]
async fn users_can_upload_an_avatar(app: Application) -> laravel::Result<()> {
    let disk = storage::fake("public")?;

    let user = create!(User {
        name: "Taylor",
        email: "taylor@laravel.com",
        password: "password",
    })
    .await?;

    app.post("/avatar")
        .acting_as(&user)
        .attach("avatar", Attachment::from_path("tests/fixtures/avatar.png"))
        .await
        .assert_redirect();

    disk.assert_exists(&format!("avatars/{}.png", user.id)).await;

    Ok(())
}
```

返回的伪造对象还提供 `assert_missing` 和 `assert_contents`，用于验证文件不存在或字节完全一致。每个测试的伪造对象都隔离在自己的应用中，因此并发测试永远不会共享文件。你可以在[测试指南](/rust/docs/testing#making-requests)中进一步了解如何构建测试请求。
