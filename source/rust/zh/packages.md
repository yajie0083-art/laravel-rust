# 扩展包开发

- [简介](#introduction)
- [创建扩展包](#creating-a-package)
- [服务提供者](#service-providers)
    - [服务提供者能添加什么](#what-a-provider-can-add)
- [安装扩展包](#installing-a-package)
    - [添加 crate](#adding-the-crate)
    - [启用扩展包功能](#enabling-package-features)
    - [注册服务提供者](#registering-the-provider)
- [配置](#configuration)
- [服务](#services)
- [路由](#routes)
- [中间件](#middleware)
- [视图](#views)
- [资源](#assets)
    - [用 Vite 构建资源](#building-assets-with-vite)
- [数据库迁移](#migrations)
- [命令与计划任务](#commands)
- [错误](#errors)
- [日志](#logging)
- [启动时检查](#checks-at-boot)
- [测试扩展包](#testing-packages)

<a name="introduction"></a>
## 简介

扩展包是为 Laravel 添加可复用功能的主要方式，小到一个支付服务商客户端，大到一个自带路由、视图和数据库表的完整管理面板。

像 `reqwest` 和 `chrono` 这样的通用 Rust crate 只要加入 `Cargo.toml` 就能在任何应用中使用。Laravel 扩展包则更进一步：它们是依赖 `laravel-rust` 的标准 Rust 库 crate，并通过[服务提供者](#service-providers)与应用集成，从而添加配置、服务、路由、视图、资源和数据库迁移。

为了逐一演示各个环节，我们将构建 `example-package`，一个能提供励志语录的扩展包，它带有自己的配置、服务、路由、中间件、视图和样式表。

<a name="creating-a-package"></a>
## 创建扩展包

用 `cargo new --lib` 创建一个库 crate，然后添加 `laravel-rust` 并禁用默认功能：

```shell
cargo add laravel-rust --no-default-features
```

由于 Cargo 会在整个依赖图中合并各处的功能开关，扩展包如果保留默认功能，就会把 Inertia 和 MiniJinja 强加给每一个安装它的应用。只有当你使用 `laravel::inertia` 时才启用 `inertia`，只有当你直接调用 MiniJinja 引擎时才启用 `minijinja`，如果扩展包附带[数据库迁移](#migrations)则启用 `database`：

```toml
# Cargo.toml
[dependencies]
laravel-rust = { version = "0.1", default-features = false, features = ["database"] }
```

<a name="service-providers"></a>
## 服务提供者

服务提供者是一个实现了 `ServiceProvider` 的结构体，它是扩展包注册的所有内容的入口：

```rust
use laravel::config::{Config, Env};
use laravel::container::{Container, Registrar};
use laravel::foundation::ServiceProvider;

pub struct InspireServiceProvider;

impl ServiceProvider for InspireServiceProvider {
    fn config(&self, config: &mut Config, env: &Env) {
        // Register your package's default configuration...
    }

    fn register(&self, app: &mut Registrar) {
        // Register services, routes, views, commands, and more...
    }

    async fn boot(&self, app: &Container) -> laravel::Result<()> {
        // Validate configuration or run startup checks...

        Ok(())
    }
}
```

这三个方法都是可选的。Laravel 会按顺序调用它们：

1. **`config`** 会在每个服务提供者上运行，用于注册默认[配置](#configuration)。应用配置随后运行，因此应用设置会覆盖扩展包的默认值。
2. **`register`** 会在每个服务提供者上运行，用于绑定服务、路由、视图、命令和其他钩子。此时配置已经确定，所以你可以检查 `app.config()` 来决定注册什么。
3. **`boot`** 在应用启动期间、开始服务请求或运行命令之前运行一次。可以用它来解析服务并执行[启动检查](#checks-at-boot)。

`register` 不能直接解析服务，因为服务是在首次使用时惰性构建的。当一个服务依赖另一个服务时，请在服务的工厂内部解析该依赖。

<a name="what-a-provider-can-add"></a>
### 服务提供者能添加什么

在 `register` 内部，`Registrar` 暴露的构建器与应用 `src/app.rs` 中的回调一一对应：

| 构建器 | 注册内容 | `src/app.rs` 中的对应项 |
| --- | --- | --- |
| `routing()` | [路由](#routes)和内嵌[资源](#assets) | `with_routing` |
| `middleware()` | 全局、`web` 和 `api` [中间件](#middleware) | `with_middleware` |
| `views()` | [视图](#views)命名空间、引擎和共享数据 | `with_views` |
| `events()` | [事件监听器](/rust/docs/events) | `with_events` |
| `commands()` | [控制台命令](#commands) | `with_commands` |
| `schedule()` | [计划任务](#commands) | `with_schedule` |
| `ticks()` | 在服务器和队列工作进程中重复执行的 [Tick](/rust/docs/tasks#ticks) | `with_ticks` |
| `errors()` | 自定义[错误](#errors)状态和渲染器 | `with_errors` |
| `logging()` | 自定义 [`tracing` 层](#logging) | `with_logging` |
| `head()` | 默认的 [`<head>` 标签](/rust/docs/head) | `with_head` |
| `migrations()` | 扩展包[数据库迁移](#migrations) | `with_migrations` |
| `sessions()`、`cache()`、`mail()`、`queue()`、`features()` | 自定义驱动，例如[会话存储](/rust/docs/session#session-stores-of-your-own)或[缓存存储](/rust/docs/cache#custom-drivers) | `with_services` |

扩展包不能注册[认证守卫](/rust/docs/authentication#registering-a-guard)；只有应用能通过 `with_auth` 注册守卫。

<a name="installing-a-package"></a>
## 安装扩展包

把 Laravel 扩展包安装到应用中需要两个明确的步骤：把 crate 加入 `Cargo.toml`，并在 `src/app.rs` 中注册它的服务提供者。显式注册服务提供者让应用的启动流程保持透明，也让你能在一个地方看到应用加载的每一个扩展包。

<a name="adding-the-crate"></a>
### 添加 crate

在应用的根目录下，用 `cargo add` 添加扩展包：

```shell
cargo add example-package
```

Cargo 会解析最新的兼容版本，并把该 crate 添加到 `Cargo.toml` 的 `[dependencies]` 下：

```toml
[dependencies]
example-package = "0.1.0"
```

在本地与应用一起开发扩展包时，你也可以改用 `cargo add --path ../example-package` 让 Cargo 直接指向本地检出目录。

<a name="enabling-package-features"></a>
### 启用扩展包功能

为了让编译时间更短、二进制更小，扩展包通常会把可选能力（例如用于把语录导出为 PDF 的 `pdf` 功能）封装为 Cargo 功能，这样应用只会编译它实际用到的部分。你可以在添加扩展包时启用可选功能：

```shell
cargo add example-package --features pdf
```

也可以直接在 `Cargo.toml` 中启用：

```toml
[dependencies]
example-package = { version = "0.1.0", features = ["pdf"] }
```

你不需要手动启用扩展包所依赖的任何 `laravel-rust` 功能；编译期间 Cargo 会自动把扩展包所需的功能与你的应用功能合并。

<a name="registering-the-provider"></a>
### 注册服务提供者

把 crate 加入 `Cargo.toml` 只是让它的类型可以被导入，还没有把它接入你的应用。要激活扩展包的配置默认值、服务、路由、视图、中间件和数据库迁移，请在 `src/app.rs` 中用 `with_providers` 注册它的服务提供者：

```rust
use laravel::Application;

Application::configure()
    .with_providers(|providers| {
        providers.add(example_package::InspireServiceProvider);
    })
```

服务提供者按添加顺序执行，因此如果两个服务提供者绑定了同一个服务或设置，后面的会覆盖前面的。无论 `with_providers` 出现在 `Application::configure()` 链的哪个位置，应用自身的回调（`with_config`、`with_services`、`with_routing`、`with_middleware` 等等）总是在所有服务提供者之后运行，从而确保应用始终能够自定义或替换扩展包的任何默认值。

<a name="configuration"></a>
## 配置

大多数扩展包都需要暴露可配置的设置，例如 API 密钥、功能开关或默认行为。在扩展包内部，通过派生 `Section` 定义一个公开的[配置节](/rust/docs/configuration#your-own-config-sections)结构体，并用 `#[env(..)]` 属性标注它的字段，这样应用就能通过环境变量配置它们：

```rust
use laravel::config::Section;

#[derive(Debug, Clone, Section)]
pub struct InspireConfig {
    #[env("INSPIRE_HEADER", default = true)]
    pub header: bool,
    #[env("INSPIRE_QUOTES", separator = "|")]
    pub quotes: Vec<String>,
}
```

Laravel 会自动发现应用自己的 `app` crate 中的 `#[derive(Section)]` 结构体，而扩展包需要在服务提供者的 `config` 方法中主动启用。在扩展包的 `ServiceProvider::config` 方法中调用 `config.discover(env!("CARGO_CRATE_NAME"), env)`，就会从环境变量加载扩展包 crate 中所有派生了 `Section` 的配置节：

```rust
use laravel::config::{Config, Env};
use laravel::foundation::ServiceProvider;

impl ServiceProvider for InspireServiceProvider {
    fn config(&self, config: &mut Config, env: &Env) {
        config.discover(env!("CARGO_CRATE_NAME"), env);
    }
}
```

如果你需要在 Rust 中构造配置节而不是派生 `Section`，也可以在扩展包服务提供者的 `config` 方法中用 `config.set(..)` 直接注册它。

由于每个扩展包服务提供者的 `config` 方法都在应用的 `with_config` 回调之前运行，安装了你的扩展包的应用可以在 `src/app.rs` 中覆盖个别字段，同时保留扩展包其余默认值。请为配置节结构体派生 `Clone`，这样使用方应用才能通过 `section_mut` 修改它：

```rust
// src/app.rs (in the consuming application)
use example_package::InspireConfig;
use laravel::Application;

Application::configure()
    .with_config(|config, _| {
        config.section_mut::<InspireConfig>().header = false;
    })
```

<a name="services"></a>
## 服务

在 `register` 中注册扩展包的[服务](/rust/docs/container)。例如，下面注册一个由 `InspireConfig` 初始化的 `Quotes` 单例：

```rust
use laravel::container::Registrar;

#[derive(Clone)]
pub struct Quotes {
    quotes: Vec<String>,
}

impl Quotes {
    pub fn new(quotes: Vec<String>) -> Self {
        Self { quotes }
    }

    pub fn all(&self) -> &[String] {
        &self.quotes
    }
}

fn register(&self, app: &mut Registrar) {
    app.singleton(async |app| {
        let config = app.config().section::<InspireConfig>();

        Ok(Quotes::new(config.quotes.clone()))
    });
}
```

由于单例工厂在首次解析时才惰性运行，它们总能读到应用最终的配置。

你也可以使用 [`#[singleton]` 或 `#[bind]`](/rust/docs/container#service-functions)定义服务，并调用 `app.discover` 一次注册 crate 中所有基于属性的服务、命令函数、监听器和计划任务：

```rust
use laravel::config::Section;
use laravel::container::singleton;

#[singleton]
async fn quotes(config: Section<InspireConfig>) -> laravel::Result<Quotes> {
    Ok(Quotes::new(config.quotes.clone()))
}

fn register(&self, app: &mut Registrar) {
    app.discover(env!("CARGO_CRATE_NAME"));
}
```

应用可以用 `Inject<Quotes>` 注入你的服务，或者在 `with_services` 中替换它。

<a name="routes"></a>
## 路由

通过 `app.routing()` 在 `web` 或 `api` 分组中注册路由：

```rust
use laravel::container::{Inject, Registrar};

fn register(&self, app: &mut Registrar) {
    app.routing().web(|route| {
        route.get("/inspire", inspire);
    });
}

/// `GET /inspire`: every quote, one per line.
pub async fn inspire(quotes: Inject<Quotes>) -> String {
    quotes.all().join("\n")
}
```

请把路由处理器声明为 `pub`。因为[路由是通过处理器来标识的](/rust/docs/routing#routes-are-identified-by-their-handlers)，应用会通过处理器路径来链接扩展包的路由，例如 `route!(example_package::inspire)?`。

<a name="middleware"></a>
## 中间件

扩展包可以在服务提供者的 `register` 方法中通过 `app.middleware()` 添加全局、`web` 或 `api` [中间件](/rust/docs/middleware)。由于执行到 `register` 时，每个服务提供者的 `config` 方法和应用的 `with_config` 回调都已运行完毕，你可以检查最终的 `InspireConfig`，只在 `header` 启用时才附加 `AddInspiration`：

```rust
use laravel::container::Registrar;
use laravel::foundation::ServiceProvider;

impl ServiceProvider for InspireServiceProvider {
    fn register(&self, app: &mut Registrar) {
        if app.config().section::<InspireConfig>().header {
            app.middleware().web(|web| {
                web.append(AddInspiration);
            });
        }
    }
}
```

使用方应用会在所有服务提供者之后运行自己的 `with_middleware` 回调，因此应用也可以在 `src/app.rs` 中用 `web.remove::<AddInspiration>()` 移除扩展包的中间件。

<a name="views"></a>
## 视图

由于部署后的 Laravel 应用是单个二进制文件，不包含扩展包的源码树，请用 `laravel::embed!` 内嵌扩展包的模板（路径相对于扩展包的 `Cargo.toml` 解析），并把它们注册到一个命名空间下：

```rust
use laravel::container::Registrar;

fn register(&self, app: &mut Registrar) {
    app.views().namespace("inspire", laravel::embed!("resources/views"));
}
```

用 `view("inspire::quote", data! { quote })` 渲染命名空间视图。应用可以在 `resources/views/vendor/inspire/quote.html` 放置文件来覆盖扩展包的任何视图。

在生产环境中，扩展包不需要为 `.html` 视图启用 `minijinja` 功能，因为引擎由应用提供。请在你的扩展包自己的测试中通过 dev-dependencies 启用它：

```shell
cargo add --dev laravel-rust --no-default-features --features minijinja
```

在调试构建中，Laravel 会直接从扩展包目录读取内嵌文件，因此修改模板无需重新编译即可生效（但新增文件仍需要重新构建）。

<a name="assets"></a>
## 资源

用 `laravel::embed!` 内嵌样式表、脚本和图片，并通过 `app.routing().assets(..)` 注册它们。Laravel 会在 `/vendor/<namespace>/<path>` 下提供这些文件：

```rust
use laravel::container::Registrar;

fn register(&self, app: &mut Registrar) {
    app.routing().assets("inspire", laravel::embed!("public"));
}
```

在 Rust 代码或模板中用 [`vendor_asset`](/rust/docs/urls#package-assets) 引用扩展包资源：

```html
<link rel="stylesheet" href="{{ vendor_asset("inspire", "inspire.css") }}">
```

Laravel 会追加一个内容哈希查询字符串（`/vendor/inspire/inspire.css?id=34b6aba9…`）用于缓存失效。应用可以把替换文件放进 `public/vendor/inspire/` 来覆盖任何资源。

<a name="building-assets-with-vite"></a>
### 用 Vite 构建资源

如果你的扩展包用 Vite 编译 JavaScript 或 CSS，请在发布前构建资源，把构建目录包含进发布的 crate，并用 `laravel::embed!` 内嵌它，这样使用方应用就不需要 Node 或 Vite。

对于单个入口点，下面这份 Vite 8 配置会输出确定性的文件名（`dist/app.js` 和 `dist/style.css`）：

```js
import { defineConfig } from 'vite';

export default defineConfig({
    base: '/vendor/dashboard/',
    publicDir: false,
    build: {
        outDir: 'dist',
        cssCodeSplit: false,
        rolldownOptions: {
            input: 'resources/js/app.js',
            output: {
                entryFileNames: 'app.js',
                assetFileNames: '[name][extname]',
                codeSplitting: false,
            },
        },
    },
});
```

从 JavaScript 入口点导入 CSS（`import '../css/app.css'`），并把 `base` 设为 `/vendor/<namespace>/`，这样相对的字体和图片 URL 才能正确解析。注册构建目录，并在视图中链接这些资源：

```rust
fn register(&self, app: &mut Registrar) {
    app.routing().assets("dashboard", laravel::embed!("dist"));
}
```

```html
<link rel="stylesheet" href="{{ vendor_asset("dashboard", "style.css") }}">
<script type="module" src="{{ vendor_asset("dashboard", "app.js") }}"></script>
```

<a name="including-the-build-in-the-published-crate"></a>
#### 把构建产物包含进发布的 crate

由于 `embed!` 是在应用编译你的扩展包时读取构建好的文件，因此即使 `.gitignore` 忽略了 `dist`，也必须在 `Cargo.toml` 中显式包含 `dist/**`：

```toml
[package]
include = ["src/**", "resources/views/**", "dist/**", "Cargo.toml", "README.md", "LICENSE"]
```

在运行 `cargo publish` 之前，用 `npx vite build` 构建前端产物，并运行 `cargo package --list` 打印 Cargo 将包含进发布的 `.crate` 归档中的每一个文件。确认 `dist/app.js`、`dist/style.css` 和你的视图都出现在输出中（并且 `node_modules/` 没有出现）：

```shell
npx vite build
cargo package --list
```

<a name="migrations"></a>
## 数据库迁移

需要存储数据库表的扩展包可以附带[数据库迁移](/rust/docs/migrations)，并通过 `app.migrations()` 注册它们。在应用中运行 `migrate` 时，会把扩展包和应用的迁移按文件名顺序一起执行：

```rust
use laravel::container::Registrar;

fn register(&self, app: &mut Registrar) {
    app.migrations().add(laravel::db::migrations!("database/migrations"));
}
```

由于 `laravel::db::migrations!` 在编译期扫描你的 `database/migrations` 目录，除非你让 Cargo 监视该目录，否则它不会自动发现新添加的迁移文件。请在扩展包 crate 的根目录添加一个 `build.rs` 文件，这样每当有迁移文件被添加、编辑或重命名时，Cargo 都会重新编译：

```rust
// build.rs
fn main() {
    println!("cargo::rerun-if-changed=database/migrations");
}
```

<a name="commands"></a>
## 命令与计划任务

扩展包可以注册自己的[控制台命令](/rust/docs/console#writing-commands)，这样只要安装了扩展包的服务提供者，应用就会获得新的 CLI 命令。用 `#[command]` 在扩展包中定义命令函数，并用 `Inject<T>` 注入它需要的任何服务：

```rust
use laravel::console::{Console, command};
use laravel::container::Inject;

/// List every inspiring quote.
#[command("inspire:list")]
pub async fn list_quotes(console: &mut Console, quotes: Inject<Quotes>) {
    for quote in quotes.all() {
        console.line(quote);
    }
}
```

要注册扩展包中的 `#[command]` 函数，请在服务提供者的 `register` 方法内调用 `app.discover(env!("CARGO_CRATE_NAME"))`（或者用 `app.commands().add::<ListQuotes>()` 显式注册[命令结构体](/rust/docs/console#command-structs)）。如果使用方应用定义了同名命令，应用的命令会覆盖扩展包的。

如果你的扩展包需要运行周期性的后台工作，也可以在服务提供者的 `register` 方法中通过 `app.schedule()` 注册[计划任务](/rust/docs/scheduling)：

```rust
use laravel::container::Registrar;
use laravel::foundation::ServiceProvider;

impl ServiceProvider for BillingServiceProvider {
    fn register(&self, app: &mut Registrar) {
        app.schedule()
            .command("billing:sync-invoices")
            .daily_at("08:00");
    }
}
```

只要使用方应用运行它的调度器，扩展包的计划任务就会自动运行。

<a name="errors"></a>
## 错误

用 [`#[derive(Status)]`](/rust/docs/errors#errors-with-their-own-status)为扩展包的领域错误附加 HTTP 状态码，这样使用方应用就不用逐个手动映射错误：

```rust
use laravel::errors::Status;

#[derive(Debug, thiserror::Error, Status)]
#[error("The card was declined.")]
#[status(402)]
pub struct CardDeclined;
```

如需更多错误处理能力，请在服务提供者的 `register` 方法中使用 `app.errors()`（它暴露的 `Errors` 构建器与应用 `with_errors` 中的相同）。例如，一个计费扩展包可能希望：对预期内的拒付不记录日志、让敏感的支付字段不进入闪存的旧输入、并为 API 请求渲染结构化 JSON 响应：

```rust
use laravel::container::Registrar;
use laravel::foundation::ServiceProvider;
use laravel::prelude::*;
use serde_json::json;

impl ServiceProvider for BillingServiceProvider {
    fn register(&self, app: &mut Registrar) {
        let errors = app.errors();

        errors.dont_report::<CardDeclined>();
        errors.dont_flash(["card.number", "card.cvc"]);

        errors.render(|error: &CardDeclined, request, status| {
            if !request.wants_json() {
                return None;
            }

            let body = json!({
                "error": "card_declined",
                "message": error.to_string(),
            });

            Some((status, Json(body)).into_response())
        });
    }
}
```

使用方应用会在所有服务提供者之后运行自己的 `with_errors` 回调，因此对于同一种错误类型，应用的状态映射和渲染器总是优先于扩展包的默认值。

<a name="logging"></a>
## 日志

扩展包可以通过 `app.logging()` 附加自定义 `tracing` 层（例如错误追踪器或遥测导出器）：

```rust
use laravel::container::Registrar;

fn register(&self, app: &mut Registrar) {
    if app.config().section::<TelemetryConfig>().enabled {
        app.logging().layer(telemetry_layer());
    }
}
```

要了解如何构建和过滤自定义 `tracing` 层，请查看日志指南中的[把日志发送到其他地方](/rust/docs/logging#sending-logs-elsewhere)。

<a name="checks-at-boot"></a>
## 启动时检查

从 `boot` 返回错误会阻止应用启动，从而在部署时而不是在第一个请求时捕获配置错误：

```rust
use laravel::container::Container;
use laravel::http::HeaderValue;

async fn boot(&self, app: &Container) -> laravel::Result<()> {
    if !app.config().section::<InspireConfig>().header {
        return Ok(());
    }

    let quotes = app.resolve::<Quotes>().await?;

    if let Some(quote) = quotes
        .all()
        .iter()
        .find(|quote| HeaderValue::from_str(quote).is_err())
    {
        return Err(laravel::abort_with(
            500,
            format!("The quote `{quote}` can't be sent in a header."),
        ));
    }

    Ok(())
}
```

启动错误会包含你的服务提供者名称，让开发者能立即定位出问题的扩展包。请把 `boot` 保留给这类启动检查；注册逻辑放在 `register` 中，服务初始化放在服务工厂中。

<a name="testing-packages"></a>
## 测试扩展包

把扩展包的集成测试放在 crate 根目录的 `tests/` 目录中（例如 `tests/package.rs`）。由于 Cargo 会把 `tests/` 中的每个文件编译成独立的 crate，你的测试会像使用方应用那样，通过扩展包的公开 API 来检验它。

如果你的测试需要扩展包在 `[dependencies]` 中未启用的 Laravel 功能（例如渲染 `.html` 视图所需的 `minijinja`），请把它加到 `Cargo.toml` 的 `[dev-dependencies]` 下，这样它永远不会被引入到安装你的扩展包的应用中：

```toml
# Cargo.toml
[dev-dependencies]
laravel-rust = { version = "0.1", default-features = false, features = ["minijinja"] }
```

与应用不同，扩展包没有 `src/app.rs` 或 `src/testing.rs`。你需要在 `tests/package.rs` 中定义 `configure` 和 `create` 辅助函数，用 `for_testing(env!("CARGO_MANIFEST_DIR"))` 构建一个最小测试应用并注册你的服务提供者，然后把 `create` 传给 `#[laravel::test(app = create)]`：

```rust
// tests/package.rs
use example_package::{InspireConfig, InspireServiceProvider};
use laravel::foundation::ApplicationBuilder;
use laravel::testing::prelude::*;

fn configure() -> ApplicationBuilder {
    Application::configure()
        .for_testing(env!("CARGO_MANIFEST_DIR"))
        .with_providers(|providers| {
            providers.add(InspireServiceProvider);
        })
}

fn create() -> Application {
    configure().create()
}

#[laravel::test(app = create)]
async fn the_package_route_and_assets_work(app: Application) {
    let response = app.get("/inspire").await;

    response.assert_ok();
    assert!(response.header("x-inspiration").is_some());

    app.get("/vendor/inspire/inspire.css")
        .await
        .assert_ok()
        .assert_header("content-type", "text/css");
}
```

`#[laravel::test(app = create)]` 会为每个测试调用 `create()`，因此每个测试都会在 `testing` 环境中启动一个隔离的应用，拥有全新的加密密钥，未设置的配置则使用内存兜底实现。请把这个辅助函数单独抽出来，而不是在多个测试间共享同一个启动好的 `Application`：给每个测试独立的应用可以让会话、缓存、时钟、伪造和配置覆盖彼此隔离，从而安全地并行运行测试。

从 `configure()` 返回 `ApplicationBuilder` 让你有一个统一的地方设置共享的测试默认值，例如用 `.with_envs(..)` 设置测试环境变量，用 `.refresh_database()` 为附带[数据库迁移](#migrations)的扩展包刷新数据库，或者通过 `.with_routing(..)` 添加宿主应用路由来验证扩展包的中间件和注入的服务：

```rust
use example_package::{InspireServiceProvider, Quotes};
use laravel::container::Inject;
use laravel::foundation::ApplicationBuilder;
use laravel::testing::prelude::*;

fn configure() -> ApplicationBuilder {
    Application::configure()
        .for_testing(env!("CARGO_MANIFEST_DIR"))
        .with_providers(|providers| {
            providers.add(InspireServiceProvider);
        })
        .with_routing(|routing, _| {
            routing.web(|route| {
                route.get("/host", async |quotes: Inject<Quotes>| {
                    quotes.all().join("\n")
                });
            });
        })
}
```

当测试套件增长到 `tests/` 下的多个文件时，Cargo 会把每个文件编译成独立的 crate。请把 `configure()` 和 `create()` 移到 `tests/common/mod.rs` 中并声明为 `pub` 函数，在每个测试文件中声明 `mod common;`，然后把 `common::create` 传给 `#[laravel::test]`：

```rust
// tests/middleware.rs
mod common;

use laravel::testing::prelude::*;

#[laravel::test(app = common::create)]
async fn web_responses_include_the_inspiration_header(app: Application) {
    let response = app.get("/host").await;

    response.assert_ok();
    assert!(response.header("x-inspiration").is_some());
}
```

当某个测试需要自定义环境变量或配置覆盖时，请省略 `#[laravel::test]` 上的 `Application` 参数，并在测试内部基于 `configure()` 构建定制后的应用：

```rust
#[laravel::test]
async fn disabling_the_header_skips_the_middleware() {
    let response = configure()
        .with_envs([("INSPIRE_HEADER", "false")])
        .create()
        .get("/inspire")
        .await;

    response.assert_ok();
    assert_eq!(response.header("x-inspiration"), None);
}
```

同样，要测试应当拒绝无效配置的[启动检查](#checks-at-boot)，请直接调用 `.create().boot().await` 并断言启动失败：

```rust
#[laravel::test]
async fn invalid_quotes_stop_the_application_from_booting() {
    let error = configure()
        .with_config(|config, _| {
            config.set(InspireConfig {
                header: true,
                quotes: vec!["Line one\nLine two".to_owned()],
            });
        })
        .create()
        .boot()
        .await
        .expect_err("booting should fail")
        .to_string();

    assert!(error.contains("can't be sent in a header"));
}
```

用 `cargo test` 运行扩展包的测试套件。想探索更多 HTTP 断言、认证辅助函数和子系统伪造，请查看[测试指南](/rust/docs/testing)。
