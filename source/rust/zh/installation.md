# 安装

- [认识 Laravel](#meet-laravel)
- [创建应用](#creating-an-application)
    - [安装 Laravel CLI](#installing-the-laravel-cli)
    - [创建你的应用](#creating-your-application)
    - [数据库与迁移](#databases-and-migrations)
    - [运行应用](#running-the-application)
- [在生产环境中运行](#running-in-production)
    - [健康检查](#health-checks)
- [部署到 Laravel Cloud](#deploying-to-laravel-cloud)
- [下一步](#next-steps)

<a name="meet-laravel"></a>
## 认识 Laravel

> [!WARNING]
> Laravel for Rust 目前处于 beta 阶段。1.0 之前的版本可能包含对 API 和配置的破坏性变更。

Laravel for Rust 是一个全栈 Web 应用框架。它内置了每个 Web 应用都需要的路由、中间件、会话、数据库工具、队列和测试辅助函数，让你可以把时间花在实现应用本身的功能上。

Laravel 构建在 [Axum](https://docs.rs/axum) 和 [Tokio](https://tokio.rs) 之上，这为它提供了坚实、完全异步的基础：少量线程就能服务数千个并发请求，某个请求在等待数据库或其他服务时，也绝不会拖住其余请求。在这个基础之上，Laravel 提供了丰富的全栈特性，用来构建雄心勃勃的应用，从认证、验证到队列、邮件、通知和广播。

<a name="creating-an-application"></a>
## 创建应用

在创建第一个 Laravel 应用之前，请先在你的机器上安装 Rust、Node.js 和 Git。

Laravel 需要 Rust 1.99 或更高版本。如果你还没有安装 Rust，可以用官方安装器 [rustup](https://rustup.rs) 安装：

```shell
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

在 Windows 上，请改为从 [rustup.rs](https://rustup.rs) 下载安装程序。如果你已经安装了 Rust，运行 `rustup update` 即可获取最新的稳定版本。

应用的前端使用 Node.js 构建。请从 [Node.js 官网](https://nodejs.org/en/download)下载 LTS 版本，那里提供了适用于 macOS 和 Windows 的图形化安装程序。大多数机器已经安装了 Git。如果没有，请从 [Git 官网](https://git-scm.com/downloads)下载。

<a name="installing-the-laravel-cli"></a>
### 安装 Laravel CLI

Laravel CLI 用于创建新应用并运行应用的命令。在 macOS 和 Linux 上，用以下命令安装：

```shell
curl -fsSL https://laravel.com/install.sh | sh
```

在 Windows 上，请改为在 PowerShell 中运行以下命令：

```powershell
powershell -ExecutionPolicy Bypass -c "irm https://laravel.com/install.ps1 | iex"
```

安装器会把 `laravel` 命令放到 `~/.laravel/bin`，并把该目录加入你的 `PATH`，所以使用之前请先打开一个新的终端。当 CLI 发布新版本时，`laravel new` 会提示你，并主动帮你更新。

#### 解决 PATH 冲突

[Laravel Herd](https://herd.laravel.com) 和较早的基于 Composer 的 Laravel 安装器也提供 `laravel` 命令。如果你安装了其中任何一个，请打开新终端，查看你的 shell 最先找到的是哪个二进制文件：

```shell
laravel --version
```

输出应当以 `Laravel CLI` 开头。如果打印出来的是其他安装器的版本，说明 `PATH` 上有另一个目录排在 `~/.laravel/bin` 前面。你可以运行 `which -a laravel`（macOS 和 Linux）或在 Windows 的 PowerShell 中运行 `Get-Command laravel -All`，查看 `PATH` 上的所有 `laravel` 二进制文件。

要在 macOS 和 Linux 上让新的 Laravel CLI 排在最前面，请把安装器添加到 shell 配置文件（如 `~/.zshrc` 或 `~/.bashrc`）中的 `PATH` 行移到 Herd 或 Composer 的 `PATH` 条目下方。如果你用 Composer 安装了旧版安装器且不再需要，也可以用 `composer global remove laravel/installer` 将其移除。在 Windows 上，请在用户 `Path` 环境变量中把 `%USERPROFILE%\.laravel\bin` 移到 Herd 或 Composer 目录的上方。然后打开新终端，再次运行 `laravel --version` 确认。

<a name="creating-your-application"></a>
### 创建你的应用

现在用 `laravel new` 创建应用。当它询问你想使用哪种语言时，选择 Rust。如果你想跳过这个问题（例如在脚本中），可以传入 `--rust`：

```shell
laravel new example-app
cd example-app
```

CLI 会把新应用下载到 `example-app` 目录，创建它的 `.env` 文件，安装前端依赖并完成编译，因此你的第一条命令可以立刻启动。新应用已经配置好 [Inertia](/rust/docs/inertia)、React、TypeScript、Tailwind 和 [Vite Plus](https://viteplus.dev/)。

CLI 还会生成应用的加密密钥，并将其设置为 `.env` 中的 `APP_KEY`。该密钥用于加密你的 Cookie 和会话，请妥善保密。之后如需更换，请遵循[密钥轮换指南](/rust/docs/encryption#gracefully-rotating-encryption-keys)。

`.env` 文件保存着在你的机器和服务器之间会变化的设置，例如数据库 URL 和 API 密钥。由于其中包含机密信息，不要把它提交到版本控制。[配置指南](/rust/docs/configuration)介绍了 `.env` 以及 `src/config/` 中的配置文件。

> [!NOTE]
> 无论你把项目叫什么名字，应用的库始终名为 `app`，因此你的导入都以 `app::` 开头。要重命名项目，请修改 `Cargo.toml` 中 `[package]` 部分的 `name`。

<a name="databases-and-migrations"></a>
### 数据库与迁移

应用把用户、队列任务和其他数据存储在数据库中，所以在启动应用之前要先准备好数据库。新应用默认使用 PostgreSQL，我们建议开发时使用与生产环境相同的数据库，这样查询、迁移和测试的行为才能保持一致。默认情况下，`.env` 文件连接的是名为 `laravel` 的本地 PostgreSQL 数据库：

```ini
DB_CONNECTION=postgres
DATABASE_URL=postgres://postgres@127.0.0.1/laravel
```

> [!NOTE]
> 如果本地还没有安装 PostgreSQL，[DBngin](https://dbngin.com/)（macOS 和 Windows）和 [Postgres.app](https://postgresapp.com/)（macOS）可以让你点几下就启动一个本地 PostgreSQL 服务器。

你可以修改这些默认值以适配你的数据库。[数据库指南](/rust/docs/database#configuration)详细介绍了这些设置。然后从应用目录运行[迁移](/rust/docs/migrations)，创建 `users`、`sessions` 和队列相关的表：

```shell
laravel migrate
```

如果数据库还不存在，`migrate` 会提示帮你创建。

你也可以改用 SQLite 或 MySQL。在 `Cargo.toml` 中，把 `laravel-rust` 上的 `database-postgres` feature 替换为 `database-sqlite` 或 `database-mysql`，然后让 `.env` 指向你的数据库：

```ini
DB_CONNECTION=sqlite
DATABASE_URL=sqlite://storage/app/database.sqlite?mode=rwc
```

`?mode=rwc` 选项让 SQLite 在应用首次连接时创建文件。应用的[迁移](/rust/docs/migrations)在所有受支持的数据库上都能正常工作。

<a name="running-the-application"></a>
### 运行应用

接下来，用 `laravel dev` 启动应用，它会同时启动应用、队列工作进程和 Vite Plus：

```shell
laravel dev
```

应用启动后，在浏览器中访问 `http://127.0.0.1:8000` 就能看到欢迎页面。当你修改 Rust 代码或 `.env` 文件时，应用会重新编译并重启，服务器恢复后浏览器中的页面也会刷新。

Vite 运行时，你对前端的修改会通过热重载出现在浏览器中；当你编辑 `resources/views/` 中的模板时，页面会自动刷新。

应用有自己的一批控制台命令，例如 `route:list`，它会[列出你的路由](/rust/docs/routing#listing-your-routes)。你可以从应用目录或其任意子目录通过 `laravel` 运行它们。CLI 会先编译应用，只有编译失败时才显示编译器的输出：

```shell
laravel route:list
```

要查看应用拥有的所有命令，请运行 `laravel list`。

要检查前端的格式、lint 规则和类型，请运行 `npm run check`。要应用它能够执行的修复，请运行 `npm run check:fix`。

<a name="running-in-production"></a>
## 在生产环境中运行

当你准备了解应用在生产环境中的运行方式时，请停止 Vite，构建前端资源，并以 release 模式运行应用：

```shell
npm run build
cargo run --release
```

如果你使用 Inertia 的[服务端渲染](https://inertiajs.com/docs/v3/advanced/server-side-rendering)，请设置 `INERTIA_SSR=true`，并改用 `npm run build:ssr` 构建。然后在应用旁边运行 `node bootstrap/ssr/app.js`。

当你准备把应用部署到服务器上时，[部署指南](/rust/docs/deployment)会带你完成构建、配置并在生产环境中运行的全过程。

> [!WARNING]
> 部署之前，请确认 `APP_ENV` 为 `production`、`APP_DEBUG` 为 `false`。开启调试模式后，服务器错误会渲染出一个包含错误、错误原因、路由和请求的页面，任何人都能看到。

<a name="health-checks"></a>
### 健康检查

负载均衡器和在线监控服务通常需要一种方式来判断应用是否正在运行。你的应用在 `/up` 上响应这些健康检查，应用启动后会返回 `200`。该路由在 `src/app.rs` 中注册，你可以修改它的路径：

```rust
.with_routing(|routing, _| {
    routing
        .web(routes::web::routes)
        .api(routes::api::routes)
        .health("/up");
})
```

请把负载均衡器或监控服务指向这个 URL。[路由指南](/rust/docs/routing#the-health-route)介绍了健康路由会检查哪些内容。

<a name="deploying-to-laravel-cloud"></a>
## 部署到 Laravel Cloud

当你准备把 Laravel for Rust 应用呈现在真实用户面前时，[Laravel Cloud](https://laravel.com/cloud) 是运行它的最佳场所。Laravel Cloud 是 Laravel 团队提供的全托管部署平台。每次你推送到 Git，它都会部署你的应用，并包含：

- 跟随流量变化的[自动扩缩容](https://laravel.com/cloud/docs/compute#autoscaling)，以及应用空闲时的[缩容到零](https://laravel.com/cloud/docs/compute#scale-to-zero)，让你只为实际用量付费
- 为每个 pull request 提供[预览环境](https://laravel.com/cloud/docs/preview-environments)
- 托管的 [MySQL](https://laravel.com/cloud/docs/resources/databases/laravel-mysql) 和 [Postgres](https://laravel.com/cloud/docs/resources/databases/postgres) 数据库，以及 [Valkey](https://laravel.com/cloud/docs/resources/caches/valkey) 缓存
- [托管队列](https://laravel.com/cloud/docs/queues)，其工作进程会随待处理任务的数量扩展
- 用于存放应用文件的[对象存储](https://laravel.com/cloud/docs/resources/object-storage)
- 托管的 [WebSocket 服务器](https://laravel.com/cloud/docs/resources/websockets)

要部署应用，请[开始使用 Laravel Cloud](https://laravel.com/cloud)。

<a name="next-steps"></a>
## 下一步

现在应用已经运行起来了，你可能想知道接下来该学什么。先从下面这些指南开始，了解一个 Laravel 应用是如何组合起来的：

- [开发](/rust/docs/development)
- [配置](/rust/docs/configuration)
- [目录结构](/rust/docs/structure)
- [请求生命周期](/rust/docs/lifecycle)

熟悉基础之后，你就可以开始构建了。下面这些指南会带你了解大多数应用最先用到的部分，从定义路由、验证输入到存储数据和测试你的工作：

- [路由](/rust/docs/routing)
- [验证](/rust/docs/validation)
- [数据库](/rust/docs/database)
- [模型](/rust/docs/models)
- [Inertia](/rust/docs/inertia)
- [测试](/rust/docs/testing)
