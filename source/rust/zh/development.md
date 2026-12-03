# 开发

- [简介](#introduction)
- [在本地运行应用](#running-your-application-locally)
    - [验证命令](#verification-commands)
- [管理 Cargo 构建产物与磁盘空间](#managing-cargo-build-artifacts-and-disk-space)
    - [共享构建缓存](#the-shared-build-cache)
    - [更快、更小的开发构建](#faster-smaller-development-builds)
    - [清理构建产物](#cleaning-up-build-artifacts)
    - [保持 Cargo 缓存精简](#keeping-cargo-caches-lean)
- [使用 AI 智能体开发](#developing-with-ai-agents)
    - [项目指令与技能](#project-instructions-and-skills)
    - [与版本匹配的框架文档](#version-matched-framework-documentation)
    - [使用云端智能体开发](#developing-with-cloud-agents)

<a name="introduction"></a>
## 简介

Laravel for Rust 应用的日常工作围绕几个工具展开：`laravel dev` 用于同时运行服务器、队列工作进程和 Vite，Cargo 用于构建和测试后端，还有能与你并肩实现和验证功能的 AI 编码智能体。由于 Cargo 会从源码编译依赖，几个内置的默认设置和习惯会让你迭代得更快，也能让机器保留更多可用磁盘空间。

本指南介绍本地开发工作流，新 Laravel 应用如何把 Cargo 构建产物控制在合理范围内，以及如何利用内置的智能体指令、技能和云端智能体工作流。

<a name="running-your-application-locally"></a>
## 在本地运行应用

在本地开发应用时，你通常希望 Web 服务器、队列工作进程和 Vite 的资源服务器同时运行。用 `laravel dev` 一次性启动这三者：

```shell
laravel dev
```

`laravel dev` 运行期间，保存 `src/`、`Cargo.toml`、`Cargo.lock` 或 `.env` 中的文件会重新构建并重启服务器与队列工作进程，服务器就绪后还会刷新浏览器。`resources/` 中的前端修改会通过 Vite 热重载，`resources/views/` 中的模板修改会自动刷新页面。

如果你想单独运行某个进程，比如在手动重启服务器的同时保持 Vite 运行，请使用 `package.json` 中的各个脚本：

```shell
npm run dev:server
npm run dev:queue
npm run dev:vite
```

你可以从项目内任意目录通过 `laravel` CLI 运行应用的[控制台命令](/rust/docs/console)，例如 `laravel migrate` 或 `laravel route:list`。在没有安装 `laravel` CLI 的环境中，可以改用 Cargo 运行命令：

```shell
cargo run -- route:list
```

<a name="websockets"></a>
#### WebSocket

如果你的应用通过 WebSocket 广播事件，请先启用 Laravel 的 `reverb` feature，然后另开一个终端，在 `laravel dev` 旁边运行本地的 Reverb 服务器：

```shell
laravel reverb:start
```

要了解更多关于配置本地服务器的内容，请参阅 [WebSocket 指南](/rust/docs/websockets)。

<a name="verification-commands"></a>
### 验证命令

在提交 pull request 或交付改动之前，请运行测试套件、linter 和前端检查，尽早发现问题：

```shell
cargo test
cargo fmt
cargo clippy --all-targets
npm run types:check
npm run check
```

如果你想在迭代时只关注某个测试或模块，可以给 Cargo 传入名称过滤器，例如 `cargo test posts`。要自动修复前端的 lint 和格式问题，请运行 `npm run check:fix`。要了解更多关于编写功能测试和配置测试数据库的内容，请参阅[测试指南](/rust/docs/testing)。

<a name="managing-cargo-build-artifacts-and-disk-space"></a>
## 管理 Cargo 构建产物与磁盘空间

Cargo 会从源码编译依赖图中的每一个 crate，包括框架、数据库驱动和异步运行时。如果你同时开发多个 Laravel 应用、在多个 Git worktree 之间切换，或者在 debug 与 release 构建之间来回切换，编译产物在磁盘上可能增长到数十 GB。新 Laravel 应用自带两个默认设置，可以立刻减少这部分占用；再配合一些 Cargo 使用习惯，就能让磁盘用量长期保持可预期。

<a name="the-shared-build-cache"></a>
### 共享构建缓存

默认情况下，Cargo 会在每个项目的 `target/` 目录中分别编译一份依赖副本。如果你在同一台机器上构建三个 Laravel 应用，Cargo 通常会分别编译并存储整棵依赖树三次。

为了避免这种重复，每个新 Laravel 应用都包含一个 `.cargo/config.toml` 文件，把 Cargo 的中间构建目录指向同一个共享位置：

```toml
[build]
build-dir = "{cargo-cache-home}/build/laravel-rust"
```

有了这个设置，Cargo 会把编译后的依赖和中间产物统一存放在 Cargo 缓存主目录下的一个共享目录中（默认在 macOS 和 Linux 上是 `~/.cargo/build/laravel-rust`）。每个应用自己的 `target/` 目录依然很小，因为它只保存项目的最终二进制文件。

当你创建第二个 Laravel 应用，或为某个功能分支检出新的 Git worktree 时，Cargo 会复用已经编译过的依赖。一次全新的构建只需几秒钟就能编译应用自身的代码，而不必重建整棵依赖图，也不会再往磁盘写入上 GB 的数据。

如果你更希望把某个应用的构建产物隔离在它自己的 `target/` 目录中，请从 `.cargo/config.toml` 中删除 `build-dir` 这一行。

<a name="faster-smaller-development-builds"></a>
### 更快、更小的开发构建

为每个第三方 crate 保留完整的调试符号，会让开发构建的链接慢得多，磁盘占用也大得多。每个新应用都在 `Cargo.toml` 中裁剪了调试信息，同时为你自己的代码保留可读的堆栈跟踪：

```toml
[profile.dev]
debug = "line-tables-only"

[profile.dev.package."*"]
debug = false
```

`debug = "line-tables-only"` 会在 panic 和 backtrace 中为你的应用保留文件名和行号，而不写入完整的变量调试表。为 `[profile.dev.package."*"]` 设置 `debug = false`，则完全省略第三方 crate 的调试符号。

如果你要挂接 `lldb` 或 `gdb` 这类原生调试器，并希望查看应用内部的局部变量，请在调试期间把 `debug = "line-tables-only"` 改为 `debug = true`，完成后改回来即可。

<a name="cleaning-up-build-artifacts"></a>
### 清理构建产物

随着时间推移，更新 Rust 工具链、升级依赖或切换 feature，都会在构建缓存中留下旧版本的编译产物。在删除任何内容之前，先预览 `cargo clean` 会删除什么、能回收多少空间：

```shell
cargo clean --dry-run
```

如果只想清除当前应用的编译产物，同时在共享缓存中保留已编译的依赖，请传入 `--workspace`：

```shell
cargo clean --workspace
```

如果你曾在本地用 `cargo build --release` 做过生产构建，并希望回收这部分空间又不影响开发构建，可以只清理 release profile：

```shell
cargo clean --release
```

如果你想同时清空项目的 `target/` 目录和位于 `~/.cargo/build/laravel-rust` 的整个共享构建缓存，请不带任何参数运行 `cargo clean`：

```shell
cargo clean
```

> [!WARNING]
> 由于 `.cargo/config.toml` 把 `build-dir` 指向了 `~/.cargo/build/laravel-rust`，不带参数运行 `cargo clean` 会删除你机器上所有 Laravel 应用的共享构建缓存。任何应用的下一次构建都会从头重新编译依赖。如果你只想清理当前项目，请使用 `cargo clean --workspace`。

<a name="keeping-cargo-caches-lean"></a>
### 保持 Cargo 缓存精简

以下几个习惯可以避免 Cargo 在数月的工作中占满你的磁盘：

- **在 Rust 升级后清理共享缓存。** 每次 `rustup update` 都会在旧工具链的产物旁生成一套新的编译产物。升级 Rust 后运行一次 `cargo clean`，就能立刻清除这些过期的文件。
- **移除旧的 Rust 工具链。** 如果你在 stable 之外还安装了 nightly 或固定版本的工具链，可以用 `rustup toolchain list` 列出已安装的工具链，再用 `rustup toolchain remove <name>` 删除不再需要的。
- **只启用你实际使用的 Cargo feature。** `Cargo.toml` 中的可选驱动，例如 `database-mysql`、`redis`、`s3` 或 `sqs`，每一个都会引入额外的 crate。移除应用不使用的 feature，既能缩短编译时间，也能减小缓存体积。
- **除非确有需要，避免在本地做 release 构建。** release 构建会为整棵依赖图另行编译一份优化版本。本地开发请依赖开发构建，把 release 构建交给你的 CI 流水线，或在部署时交给 [Laravel Cloud](/rust/docs/deployment#deploying-to-laravel-cloud) 处理。
- **留意 Cargo 的缓存目录。** 除了 `~/.cargo/build/laravel-rust`，Cargo 还会把下载的 crate 归档和解压后的源码存放在 `~/.cargo/registry`。如果磁盘空间吃紧，请检查这两个目录，看看空间都积累在哪里。

<a name="developing-with-ai-agents"></a>
## 使用 AI 智能体开发

Laravel 可预测的目录布局、强静态类型以及内置的测试辅助函数，为 AI 编码智能体提供了编写地道代码所需的上下文。每个新 Laravel 应用都包含项目指令和专门的智能体技能，用来告诉智能体文件该放在哪里、应用如何测试，以及到哪里阅读与你所安装框架版本完全对应的文档。

<a name="project-instructions-and-skills"></a>
### 项目指令与技能

在每个新应用的根目录，你都会找到两个指令文件和一个 `.agents/skills/` 目录：

- `AGENTS.md` 为编码智能体提供应用布局、验证命令和约定的简明概览，包括面向资源的处理器、测试实践，以及新代码应该放在哪里。
- `CLAUDE.md` 通过 `@AGENTS.md` 导入前者，因此寻找任一文件的工具读到的都是同一套指令。
- `.agents/skills/` 包含七个 [Agent Skills](https://agentskills.io)，智能体会在处理应用的特定领域时按需加载：
    - `writing-laravel-rust-apps` 帮助智能体定位已安装的框架文档、按领域组织代码、编写精简的 CRUD 处理器和子资源、在 `src/actions/` 下提取可复用的 action 函数，并遵循 Laravel for Rust 的惯用写法。
    - `database-and-models` 涵盖 `#[model]` 结构体、类型化的列查询、预加载关联、只向前迁移、框架表宏，以及把每个模型的策略和工厂放在同一个文件中。
    - `validation-and-input` 涵盖类型化的请求体验证（`Valid<T>` 和 `#[laravel::input]`）、宽松的查询结构体（`Query<T>` 和 `#[laravel::query]`）、必需的授权属性以及自定义验证规则。
    - `auth-and-authorization` 涵盖 `Authenticatable` 用户、`#[laravel::auth::page(...)]` 路由、`Authenticated<User>`、`#[policy]` 结构体以及编译期检查的 `user.authorize(...)` 校验。
    - `queues-and-workflows` 涵盖如何在任务（task）、队列任务（queued job）、持久化工作流和事件/监听器之间做选择，声明模块以便发现属性，确定性的工作流步骤，以及轻量的调度回调。
    - `testing-laravel-rust-apps` 引导智能体在 `tests/` 下编写 HTTP 功能测试，使用 `refresh_database` 和模型工厂、伪造子系统，并直接测试任务、监听器和调度逻辑。
    - `inertia-frontend` 引导智能体构建 Inertia v3、React、TypeScript 和 Tailwind CSS v4 的页面、表单、共享 props 以及 Vite Plus 资源。

随着应用成长，请持续更新 `AGENTS.md` 和 `.agents/skills/`。补充你的领域术语、自定义服务和内部约定，让每次智能体会话都遵循你团队的模式。

<a name="version-matched-framework-documentation"></a>
### 与版本匹配的框架文档

由于 Laravel for Rust 演进很快，依赖训练数据记忆或网络搜索的 AI 智能体可能会猜出过时的签名，或混淆其他框架的 API。为避免这种情况，`laravel-rust` crate 内置了与你应用所依赖版本完全对应的完整 Markdown 指南。

`writing-laravel-rust-apps` 技能包含一个小辅助脚本，它会根据当前的 `Cargo.lock` 打印出已安装文档目录的路径：

```shell
.agents/skills/writing-laravel-rust-apps/scripts/docs-path.sh
```

智能体运行该脚本，阅读 `<docs>/documentation.md`，并在写代码之前打开与当前功能对应的那份指南。你也可以随时运行这个脚本，搜索或浏览与应用已安装版本匹配的离线指南。

<a name="developing-with-cloud-agents"></a>
### 使用云端智能体开发

你可以在自己的笔记本上本地构建 Laravel for Rust 应用，共享构建缓存也让本地迭代顺畅了许多。即便如此，Laravel for Rust 最佳的日常体验来自充分使用云端编码智能体，例如 [Amp](https://ampcode.com)、[Cursor](https://cursor.com) 和 [Devin](https://devin.ai)，并同时并行运行多个。

Rust 编译器能在代码运行之前捕获一大类 bug，但在本地编译庞大的依赖图并运行完整的测试套件，需要占用磁盘、CPU 和时间。把这些工作交给并行运行的云端智能体，你就能既享有编译器的保证，又不必和磁盘空间较劲，也不用等待本地构建：

- **不占用本地磁盘和硬件资源。** 云沙箱在远程机器上处理编译、构建缓存和测试数据库，你不必时刻管理数 GB 的 Cargo 产物，也不用在工作时听笔记本风扇狂转。
- **并行推进，而不是等待构建。** 与其在单个分支上一次只跑一个「编译—测试」周期，你可以同时把三四个互不相关的任务分配给不同的云端智能体，例如新增资源端点、编写后台任务、更新 Inertia 页面，然后在 pull request 到来时逐一审查。
- **审查之前先做快速验证。** Rust 的类型检查器、`cargo clippy`、TypeScript 的类型检查器，以及 Laravel 的隔离数据库功能测试，为远程智能体提供了快速、客观的反馈。配合 `AGENTS.md`、`.agents/skills/` 和内置的版本匹配文档，云端智能体可以实现功能、运行 `cargo test` 和 `npm run check`、自行解决编译或测试失败，并提交一个随时可审查的 pull request。
- **每个 pull request 都能在线审查。** 当你把应用托管在 [Laravel Cloud](/rust/docs/deployment#deploying-to-laravel-cloud) 上时，预览环境会自动构建并部署每个 pull request。你可以在合并之前，用实时预览 URL 在真实浏览器中测试智能体的工作，甚至无需在本地检出该分支。

要充分发挥并行云端智能体的作用，请使用 [`refresh_database`](/rust/docs/testing#refreshing-the-database) 和子系统伪造让测试保持快速、自包含；随着架构演进持续更新 `AGENTS.md`；并把功能拆分成清晰、独立、智能体能够端到端验证的任务。
