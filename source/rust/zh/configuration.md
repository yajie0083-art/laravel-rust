# 配置

- [简介](#introduction)
- [环境配置](#environment-configuration)
    - [确定当前环境](#determining-the-current-environment)
- [配置文件](#config-files)
    - [读取环境变量](#reading-environment-variables)
    - [访问配置值](#accessing-configuration-values)
- [你自己的配置段](#your-own-config-sections)
- [调试模式](#debug-mode)
- [基础路径](#the-base-path)
- [测试中的配置](#configuration-in-tests)

<a name="introduction"></a>
## 简介

应用需要一些在你的机器和服务器上有所不同的设置，例如数据库凭据、邮件服务器，以及你调用的各项服务的密钥。Laravel 从环境变量中读取大部分设置，因此你很少需要编写任何配置代码。

当某项设置需要的不仅是单个变量，例如第二个数据库连接，你可以修改 `src/config/` 中的某个配置文件，或者添加一个自己的文件。每个设置都是带类型的字段，所以拼错的设置会变成编译错误，而不是悄无声息的错误。

<a name="environment-configuration"></a>
## 环境配置

让应用在不同运行位置使用不同设置通常很有帮助。例如，你可以在本机使用内存缓存，在生产环境使用 Redis。

Laravel 从应用的 `.env` 文件读取环境变量。新应用包含一个 `.env.example` 文件，列出了最常见的变量，安装器会为你把它复制为 `.env`。如果你和团队协作，请让 `.env.example` 保持最新（用占位值），这样每个人都能看到应用需要哪些变量。

由服务器或进程管理器设置的变量优先于 `.env`，所以在生产环境中，你也可以在那里设置这些变量。

> [!WARNING]
> `.env` 文件包含加密密钥和数据库密码等机密信息，因此不要把它提交到版本控制。

包含空格的值要用双引号包裹。一个值可以用 `${NAME}` 引用另一个变量。如果值中含有 `$`（例如密码），请用单引号包裹，以保持其原样：

```ini
APP_NAME="My Application"
MAIL_FROM_NAME="${APP_NAME} Support"
DATABASE_URL='postgres://app:s3cr$t@127.0.0.1/app'
```

<a name="determining-the-current-environment"></a>
### 确定当前环境

`APP_ENV` 变量指定应用运行的环境。在你的本机上设为 `local`，在服务器上设为 `production`。当 `APP_ENV` 未设置时，应用以 `production` 运行。

Laravel 在生产环境中会更加谨慎。例如：

- 可能破坏数据的命令，例如 [`migrate`](/rust/docs/migrations#running-migrations-in-production)，会在运行前要求你确认。
- Laravel [只响应](/rust/docs/middleware#trusting-hosts)发往 `APP_URL` 中主机及其子域的请求。

你也可以让[计划任务](/rust/docs/scheduling#additional-constraints)只在特定环境中运行。你的测试始终在 `testing` 环境中运行。

你可以在应用的任何位置检查环境，例如在处理器中：

```rust
use laravel::config::app::Environment;

let environment = &laravel::config().app.env;

if environment.is_local() {
    // The environment is local...
}

if matches!(environment, Environment::Local | Environment::Staging) {
    // The environment is either local or staging...
}
```

<a name="config-files"></a>
## 配置文件

环境变量覆盖了大部分设置，但有些设置需要代码，例如额外的缓存存储或第二个数据库连接。对于这些设置，请在 `src/config/` 中编写配置文件。应用已经包含了数据库和 CORS 的配置文件，你也可以直接编辑它们。

配置文件是一个标记为 `#[config::section]` 的函数，它接收环境并返回框架的某个配置段。例如，要为报表数据库添加第二个数据库连接，可以在 `src/config/database.rs` 中从 `Database::from_env(env)` 开始，并注册额外的连接：

```rust
// src/config/database.rs
use laravel::config::database::{ConnectionConfig, Database};
use laravel::config::{self, Env};

#[config::section]
fn database(env: &Env) -> Database {
    let mut database = Database::from_env(env);

    database.add_connection(
        "reporting",
        ConnectionConfig::new(env.get("REPORTING_DATABASE_URL").unwrap_or_default()),
    );

    database
}
```

`Database::from_env` 会从 `DB_CONNECTION`、`DATABASE_URL` 和 `DB_MAX_CONNECTIONS` 读取你的默认连接。[数据库指南](/rust/docs/database#configuration)详细介绍了连接。

当你创建新的配置文件（例如 `src/config/cache.rs`）时，请在 `src/config/mod.rs` 中为它添加一行 `mod`：

```rust
// src/config/mod.rs
mod cache;
```

<a name="reading-environment-variables"></a>
### 读取环境变量

配置文件通过它的 `Env` 参数读取变量。`get` 方法会把变量转换为你请求的类型，例如数字、`bool` 或 `Driver`。当变量未设置时它返回 `None`，因此你可以跟上一个默认值：

```rust
let lifetime: u64 = env.get("SESSION_LIFETIME").unwrap_or(120);
let domain: Option<String> = env.get("SESSION_DOMAIN");
```

<a name="required-variables"></a>
对于应用无法缺少的变量，例如 API 密钥，请改用 `require` 读取：

```rust
let stripe_key: String = env.require("STRIPE_KEY");
```

当必需的变量缺失，或某个变量的值不合理（例如 `APP_DEBUG=maybe`）时，应用会拒绝启动，并列出所有问题：

```text
the environment is invalid:
  - `APP_DEBUG` is set to `maybe`, which is invalid: provided string was not `true` or `false`
  - `STRIPE_KEY` is required, but isn't set
```

<a name="accessing-configuration-values"></a>
### 访问配置值

你可以在应用的任何位置读取配置，例如在处理器、中间件或控制台命令中，方法是调用 `laravel::config()`。框架的每个部分都有自己的配置段，例如 `app`、`session` 或 `mail`，每个设置都是该配置段上的一个字段：

```rust
use laravel::prelude::*;

pub async fn show() -> String {
    let config = laravel::config();

    format!("Welcome to {}", config.app.name)
}
```

你为自己应用添加的设置，例如 Stripe 密钥，位于[你自己的配置段](#your-own-config-sections)中。你按类型读取它们：在处理器中写作 `Section<Stripe>`，在其他地方写作 `laravel::config().section::<Stripe>()`。框架的配置段也采用同样的方式，因此 `Section<App>` 会把 `app` 配置段交给处理器。

[服务提供者](/rust/docs/packages#service-providers)是例外，扩展包用它接入你的应用。它们在应用启动期间运行，此时 `laravel::config()` 还不可用，因此它们改为从接收到的 `app` 中读取配置。那时配置已经完整，所以提供者可以用它来决定注册什么，例如一条只在你本机使用的路由：

```rust
use laravel::container::Registrar;
use laravel::foundation::ServiceProvider;

pub struct MailPreviewServiceProvider;

impl ServiceProvider for MailPreviewServiceProvider {
    fn register(&self, app: &mut Registrar) {
        if app.config().app.env.is_local() {
            app.routing().web(|route| {
                route.get("/mail-preview", mail_preview::show);
            });
        }
    }
}
```

<a name="your-own-config-sections"></a>
## 你自己的配置段

当应用调用 Stripe 这类第三方服务时，它需要该服务的密钥，可能还需要自己的设置，例如等待响应的时长。请为这些设置定义一个自己的配置段：一个派生 `Section` 的结构体，每个字段声明它读取的环境变量。

应用的 `src/config/services.rs` 以一个 Sentry 配置段开头，作为如何定义配置段的示例。它是存放应用所调用服务凭据的便利位置，但你并非必须使用它。要添加 Stripe，请在 Sentry 的配置段旁添加一个：

```rust
// src/config/services.rs
use laravel::config::Section;
use laravel::time::ExactDuration;

#[derive(Clone, Section)]
pub struct Stripe {
    /// Stripe's secret key.
    #[env("STRIPE_KEY", required)]
    pub key: String,

    /// The account to send payouts to, if any.
    #[env("STRIPE_ACCOUNT")]
    pub account: Option<String>,

    /// How long to wait for Stripe before giving up.
    #[env("STRIPE_TIMEOUT", seconds, default = 10)]
    pub timeout: ExactDuration,
}
```

你不需要注册这个配置段。应用启动时 Laravel 会从环境中读取它，并且由于 `STRIPE_KEY` 是[必需的](#required-variables)，缺少它应用就不会启动。

`timeout` 字段展示了配置段如何读取一段时间。环境变量保存的是纯文本，所以 `seconds` 表示 `STRIPE_TIMEOUT=30` 意味着 30 秒。如果没有该变量，超时时间来自 `default = 10`，即 10 秒。无论哪种情况，该字段都持有一个 [`ExactDuration`](/rust/docs/time#lengths-of-time)，你可以直接传给 [HTTP 客户端](/rust/docs/http-client)，如下面的处理器所示。

每个字段的 `#[env(..)]` 接收变量名，后面可以跟以下任意选项：

| 选项 | 含义 | 示例 |
| --- | --- | --- |
| `required` | 缺少该变量时应用无法启动 | `#[env("STRIPE_KEY", required)]` |
| `default = ..` | 变量未设置时使用的值 | `#[env("STRIPE_REGION", default = "us")]` 得到 `"us"` |
| `seconds`、`minutes` | 变量是整数秒或整数分钟 | `#[env("STRIPE_TIMEOUT", seconds)]` 把 `STRIPE_TIMEOUT=30` 读作 30 秒 |
| `separator = ","` | 变量是列表，按分隔符拆分，用于 `Vec<String>` 字段 | `#[env("ADMIN_ROLES", separator = ",")]` 把 `ADMIN_ROLES=admin,editor` 读作 `["admin", "editor"]` |

要在处理器中使用你的配置段，请把它作为 `Section` 参数接收：

```rust
use laravel::config::Section;
use laravel::http::client;
use laravel::prelude::*;

use crate::config::services::Stripe;

pub async fn store(stripe: Section<Stripe>) -> laravel::Result<Redirect> {
    client::post("https://api.stripe.com/v1/payment_intents")
        .token(&stripe.key)
        .timeout(stripe.timeout)
        .form([("amount", "2000"), ("currency", "usd")])
        .await?;

    Ok(Redirect::back())
}
```

在其他地方，例如在任务或控制台命令中，请用 `section` 从配置中读取它：

```rust
let key = &laravel::config().section::<Stripe>().key;
```

<a name="debug-mode"></a>
## 调试模式

`APP_DEBUG` 控制出错时用户能看到多少信息。开启调试模式后，服务器错误会渲染出一个详细页面，包含错误、错误原因、路由和请求。调试模式还会在不重启的情况下感知视图的修改。应用的 `.env.example` 为本地开发开启了调试模式。

> [!WARNING]
> 在生产环境中务必将 `APP_DEBUG` 设为 `false`。调试页面会向用户展示应用的敏感细节。

<a name="the-base-path"></a>
## 基础路径

应用把文件保存在 `public`、`storage` 和 `resources` 目录中。要构建指向其中之一的路径，请使用 `app` 配置段的辅助方法：

```rust
let app = &laravel::config().app;

let invoice = app.storage_path("app/invoices/1234.pdf");
let logo = app.public_path("images/logo.svg");
```

Laravel 会在应用启动时所在的目录中查找这些目录。如果进程管理器从其他位置启动应用，请在进程管理器的环境中设置 `APP_BASE_PATH`：

```ini
APP_BASE_PATH=/srv/my-app
```

在 `.env` 中设置 `APP_BASE_PATH` 不起作用，因为 Laravel 从应用启动时所在的目录读取 `.env`。你可以改为从应用自己的目录启动它，例如通过 systemd 的 `WorkingDirectory=` 或容器的 `WORKDIR`。

<a name="configuration-in-tests"></a>
## 测试中的配置

每个测试都有自己的一份配置，因此在一个测试中修改设置绝不会影响另一个测试。测试会读取你的 `.env` 文件（存在 `.env.testing` 时读取后者），并应用 `src/testing.rs` 中的覆盖项。[测试指南](/rust/docs/testing#configuring-your-tests)列出了新应用初始的覆盖项。

要为单个测试修改某个变量，请在测试文件中写一个用 `with_env` 构建应用的函数，然后在测试的属性中引用它：

```rust
use laravel::testing::prelude::*;

fn short_sessions() -> Application {
    app::testing::configure().with_env("SESSION_LIFETIME", "5").create()
}

#[laravel::test(app = short_sessions)]
async fn sessions_expire_after_five_minutes(app: Application) {
    assert_eq!(app.config().session.lifetime, 5.minutes());
}
```

`with_env` 只修改你指定的变量。其他所有设置都保留 `.env` 和 `src/testing.rs` 中的值。
