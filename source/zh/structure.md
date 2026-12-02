# 目录结构

- [简介](#introduction)
- [根目录](#the-root-directory)
    - [`resources` 目录](#the-resources-directory)
    - [`storage` 目录](#the-storage-directory)
    - [`tests` 目录](#the-tests-directory)
- [`src` 目录](#the-src-directory)
    - [配置你的应用](#configuring-your-application)
    - [路由、处理器与中间件](#routes-handlers-and-middleware)
    - [模型](#models)
    - [配置文件](#config-files)
    - [控制台命令与调度](#console-commands-and-the-schedule)
    - [事件与监听器](#events-and-listeners)
    - [添加你自己的模块](#adding-your-own-modules)

<a name="introduction"></a>
## 简介

一个新的 Laravel 应用已经为你的路由、处理器、模型和页面组件预留了位置，因此你、你的队友，以及与你一起写代码的智能体，都能知道每个部分该到哪里去找。

在开发过程中，还会出现一些被 Git 忽略的路径：Cargo 在 `target/` 中的构建输出、`node_modules/`、Vite 构建到 `public/build/` 中的资源、`bootstrap/ssr/` 中的 SSR bundle，以及你的 `.env` 文件。

<a name="the-root-directory"></a>
## 根目录

| 路径 | 存放内容 |
| --- | --- |
| `Cargo.toml` | 项目名称、依赖，以及框架的 [Cargo feature](/rust/docs/database#drivers)，例如数据库驱动。 |
| `build.rs` | 当你添加迁移时重新构建应用，因为迁移会编译进二进制文件。 |
| `.env` | 你的[环境配置](/rust/docs/configuration#environment-configuration)，例如数据库 URL 和加密密钥。 |
| `package.json` | 前端依赖和 npm 脚本，例如 `npm run dev`。 |
| `vite.config.ts` | Vite 的配置：插件、前端入口，以及 `npm run check` 应用的格式和 lint 规则。 |
| `database/migrations/` | 你的[迁移](/rust/docs/migrations)，每个变更一个 Rust 文件。 |
| `database/seeders/` | 你的[填充器](/rust/docs/seeding)，用于向数据库写入数据行。 |
| `src/` | 应用的 [Rust 代码](#the-src-directory)。 |
| `resources/` | [前端的源代码](#the-resources-directory)，例如页面组件和样式。 |
| `public/` | 应用按原样提供的文件，例如 `favicon.ico` 和 `public/build/` 中的资源。 |
| `storage/` | 应用运行时[写入的文件](#the-storage-directory)，例如上传文件和日志。 |
| `bootstrap/ssr/` | `npm run build:ssr` 构建出的[服务端渲染](/rust/docs/inertia#server-side-rendering) bundle。 |
| `tests/` | 你的[测试](#the-tests-directory)。 |

你可以在 `Cargo.toml` 的 `[package]` 部分重命名项目。但请保持 `[lib]` 的名称为 `app`，因为 Laravel 和你的测试通过这个名字找到你的代码，例如 `use app::models::User`。

<a name="the-resources-directory"></a>
### `resources` 目录

`resources` 目录存放前端的源代码，Vite 会把它构建到 `public/build/`：

| 路径 | 存放内容 |
| --- | --- |
| `resources/js/app.tsx` | 前端的入口，用于启动 Inertia。 |
| `resources/js/pages/` | 你的 [Inertia](/rust/docs/inertia) 页面组件。处理器按名称渲染页面，因此 `inertia::render("Welcome", ...)` 会渲染 `Welcome.tsx`。`Error.tsx` 负责渲染应用的[错误页面](/rust/docs/inertia#error-pages)。 |
| `resources/views/app.html` | [根视图](/rust/docs/inertia#the-root-view)，即每个页面都渲染在其中的 HTML 文档。你的其他[视图](/rust/docs/views)也位于 `resources/views` 中。 |
| `resources/css/app.css` | 你的样式，其中导入了 Tailwind。 |
| `resources/images/` | 页面导入的图片。Vite 会把它们与其他资源一起打包。 |

<a name="the-storage-directory"></a>
### `storage` 目录

`storage` 目录存放应用写入的文件，Git 会忽略其中的内容。`storage/app/` 用于应用保存的文件，例如上传文件或 SQLite 数据库。`public` [磁盘](/rust/docs/filesystem)把文件存放在 `storage/app/public`，Laravel 会在 `/storage` 上[提供这些文件](/rust/docs/filesystem#the-public-disk)，因此用户可以从 `/storage/avatars/1.png` 下载存放在 `avatars/1.png` 的头像。`local` 磁盘把私有文件放在 `storage/app/private`。

在生产环境中，你通常会把上传文件存到对象存储，这样每台服务器看到的文件都一致，重新部署后文件也不会丢失。[Laravel Cloud Object Storage](/rust/docs/filesystem#laravel-cloud-object-storage)开箱即用，无需额外的 Cargo feature；你也可以启用 Laravel 的 `s3` feature，使用任何[兼容 S3 的磁盘](/rust/docs/filesystem#s3-compatible-disks)。

当你使用 `daily` [日志通道](/rust/docs/logging#channels)时，`storage/logs/` 会存放日志文件。默认情况下日志输出到标准错误，因此在你修改该设置之前，这个目录会一直为空。

<a name="the-tests-directory"></a>
### `tests` 目录

`tests` 目录存放你的[测试](/rust/docs/testing)。Cargo 会把其中的每个文件编译成一个独立的 crate，并让它依赖你的应用，因此一个测试只能看到 `src/lib.rs` 中声明为 `pub` 的模块。应用初始包含两个测试：`welcome.rs` 测试欢迎页面，`api.rs` 测试 `/api/version` 路由。用 `cargo test` 运行它们。它们需要一个 PostgreSQL 数据库，详见[刷新数据库](/rust/docs/testing#refreshing-the-database)。

<a name="the-src-directory"></a>
## `src` 目录

你的大部分代码位于 `src` 中，每种代码都有自己的模块，例如 `routes` 存放路由文件，`models` 存放模型。

<a name="configuring-your-application"></a>
### 配置你的应用

`src/app.rs` 负责配置应用。它的 `configure` 函数注册你的迁移、扩展包的[服务提供者](/rust/docs/packages#service-providers)、你的[认证](/rust/docs/authentication)守卫、路由文件和[中间件](/rust/docs/middleware)。每当你需要注册新内容时，都会回到这里。

`src/main.rs` 运行这份配置。不带参数时，它启动应用来提供服务；参数是命令名时（例如 `laravel migrate`），它运行对应的[控制台命令](/rust/docs/console)。

`src/testing.rs` 从同一个 `configure` 函数出发，因此你的测试运行的就是你交付的应用。它调用 `for_testing` 读取 `.env.testing` 或 `.env`，应用测试环境的覆盖项，并启用 `refresh_database`，为每个测试提供独立的数据库。`#[laravel::test]` 会调用它的 `create` 函数，所以请在那里添加仅供测试使用的覆盖项，如[配置你的测试](/rust/docs/testing#configuring-your-tests)所述。

`src/lib.rs` 声明应用的模块，如[添加你自己的模块](#adding-your-own-modules)所述。

<a name="routes-handlers-and-middleware"></a>
### 路由、处理器与中间件

`src/routes` 目录存放路由文件。大多数路由属于 `web.rs`，其中的路由会启用会话、加密 Cookie、[CSRF 防护](/rust/docs/csrf)和 Inertia。`api.rs` 中的路由是无状态的，Laravel 会给它们的 URI 加上 `/api` 前缀，因此 `api.rs` 中的 `/version` 路由在 `/api/version` 上响应。`channels.rs` 决定谁可以订阅你的私有和 presence [广播频道](/rust/docs/broadcasting)。[路由](/rust/docs/routing#the-default-route-files)详细介绍了这些路由文件。

路由指向[处理器](/rust/docs/handlers)，即 `src/http/handlers` 中把请求转换为响应的异步函数。请为每个资源分配独立的模块，例如把列出、显示和保存文章的路由交给 `handlers::posts`。`src/http/middleware` 存放你的[中间件](/rust/docs/middleware)，包括与每个页面[共享数据](/rust/docs/inertia#shared-data)的 `HandleInertiaRequests`，以及一个你可以替换的示例 `#[middleware]` 函数。

<a name="models"></a>
### 模型

`src/models` 目录存放你的[模型](/rust/docs/models)。模型是一个结构体，负责读写数据库中的一张表。应用初始包含一个用于 `users` 表的 `User` 模型，[认证](/rust/docs/authentication)用它来登录用户。

<a name="config-files"></a>
### 配置文件

`src/config` 目录存放你的[配置文件](/rust/docs/configuration#config-files)。大部分设置来自 `.env` 文件，因此新应用只有三个配置文件：`database.rs` 用于数据库连接，`cors.rs` 用于[跨源请求](/rust/docs/routing#cors)，`services.rs` 用于[你自己的配置段](/rust/docs/configuration#your-own-config-sections)，例如你的 Sentry DSN。当你需要修改环境变量无法表达的设置时，例如添加缓存存储，就请在这里新增一个文件。

<a name="console-commands-and-the-schedule"></a>
### 控制台命令与调度

`src/console` 目录存放你的[控制台命令](/rust/docs/console#writing-commands)。`src/console/mod.rs` 声明每个命令的文件，并存放你的[调度](/rust/docs/scheduling)。

应用初始包含一个示例命令 `inspire`（位于 `inspire.rs`），运行 `laravel inspire` 时会打印一段励志语录，以及一个每小时运行它的调度。它只是为了向你展示命令的样子，你写好自己的命令后就可以删除它。同时请从 `src/console/mod.rs` 中删除它的 `mod` 行和调度条目。

<a name="events-and-listeners"></a>
### 事件与监听器

`src/events` 目录存放你的[事件](/rust/docs/events)，即描述应用所发生事情的结构体，例如 `UserRegistered`。`src/listeners` 目录存放响应这些事件的 `#[listener]` 函数。例如，`send_welcome_email` 监听器可以给每个新用户发送邮件。应用初始各包含一个示例：`ExampleEvent` 和 `handle_example`，用来展示它们的形态。

<a name="adding-your-own-modules"></a>
### 添加你自己的模块

随着应用成长，你会编写一些应用目前还没有对应模块的代码。请为每一类代码建立自己的模块。以下是常见的模块：

| 模块 | 存放内容 |
| --- | --- |
| `src/jobs/` | 你的[队列任务](/rust/docs/queues#creating-jobs)。 |
| `src/mail/` | 你的[可邮寄类](/rust/docs/mail#writing-mailables)。 |
| `src/notifications.rs` | 你的[通知](/rust/docs/notifications#writing-notifications)。 |
| `src/policies/` | 你的[授权策略](/rust/docs/authorization#writing-policies)。 |
| `src/services/` | 你的[服务](/rust/docs/container)，通过 [`#[singleton]` 或 `#[bind]`](/rust/docs/container#service-functions)注册。 |
| `src/features.rs` | 你的[功能开关](/rust/docs/feature-flags#defining-features)。 |

请在 `src/lib.rs` 中声明每个新模块，并在模块的 `mod.rs` 中声明它的文件。下面这个 `jobs` 模块在 `src/jobs/send_welcome_email.rs` 中包含一个 `SendWelcomeEmail` 任务：

```rust
// src/lib.rs
pub mod jobs;
```

```rust
// src/jobs/mod.rs
mod send_welcome_email;

pub use send_welcome_email::SendWelcomeEmail;
```

当测试需要用到模块中的条目时（例如测试会检查某个任务是否被分发），请把该模块声明为 `pub`。应用把 `console` 保持为私有，因为测试是按名称运行命令的。

你也可以把较大的功能归入自己的模块，而不是把它拆分到按类型划分的目录中。例如，`src/services/` 很适合独立的 API 客户端，而 `src/billing/` 模块可以把支付客户端、配置段、中间件和队列任务集中放在一处。

Laravel 会按属性在任何已声明的模块中找到你的命令、调度、监听器、任务、服务、功能开关和配置段，因此你不需要在 `src/app.rs` 中注册它们。不过，Rust 只会编译你声明过的模块。如果你忘了写一行 `mod`，Rust 会跳过该文件且不给出任何警告，文件里的内容都不会运行。
