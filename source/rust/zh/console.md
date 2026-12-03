# 控制台命令

- [简介](#introduction)
- [编写命令](#writing-commands)
    - [参数与选项](#arguments-and-options)
    - [退出状态](#exit-status)
    - [命令结构体](#command-structs)
- [注册命令](#registering-commands)
- [编写输出](#writing-output)
    - [样式化文本](#styled-text)
    - [静默与详细输出](#quiet-and-verbose-output)
- [提示用户输入](#prompting-for-input)
    - [验证回答](#validating-answers)
    - [菜单](#menus)
    - [自动补全与多行回答](#autocomplete-and-multiline-answers)
    - [无人值守运行](#running-unattended)
- [显示进度](#showing-progress)
    - [处理集合](#processing-collections)
    - [用 spinner 运行工作](#running-work-with-a-spinner)
- [处理信号](#handling-signals)
    - [长时间运行的命令](#long-running-commands)
- [后台工作](#background-work)
- [测试命令](#testing-commands)

<a name="introduction"></a>
## 简介

应用中的任务并非都始于一个 HTTP 请求。你可能需要每晚导入一个 CSV 文件、清理过期草稿，或者修复生产环境中的数据。控制台命令可以直接从应用的二进制程序执行这些任务，并能完整访问你的配置、服务和模型。

不带任何命令运行应用二进制文件会启动 HTTP 服务器；传入命令名则改为执行该命令。开发过程中，请通过 [Laravel CLI](/rust/docs/installation#installing-the-laravel-cli) 运行命令，它会先编译应用，然后执行你指定的命令，并且只在构建失败时显示编译器的输出：

```shell
laravel serve                # serve the application
laravel route:list           # run a command
laravel list                 # list every command
laravel help route:list      # show a command's help
```

在生产环境中，你用相同的参数运行构建好的二进制文件，例如 `./app migrate --force`。

每条命令都会启动你的应用，并在[应用上下文](/rust/docs/context)中执行，因此 `config`、`resolve`、URL 辅助函数以及[日志通道](/rust/docs/logging)的行为都与在 HTTP 处理器中相同。由于没有传入的 HTTP 请求，会话和请求相关的辅助函数不可用。

<a name="writing-commands"></a>
## 编写命令

除内置命令之外，你也可以编写自己的命令。新应用把每条命令放在 `src/console/` 下的独立文件中。给一个异步函数加上 `#[command]` 注解及其名称，即可定义一条命令。函数的参数定义命令的输入，由 [clap](https://docs.rs/clap/latest/clap/_derive/) 解析为具体类型的值。例如，下面这条命令会发布一篇草稿文章：

```rust
use laravel::console::{Console, command};
use laravel::model::update;

use crate::models::Post;

/// Publish a draft post.
#[command("posts:publish")]
pub async fn publish_post(
    /// The ID of the post to publish.
    id: i64,
    /// Publish the post again if it's already published.
    #[arg(long)]
    force: bool,
    console: &mut Console,
) -> laravel::Result<()> {
    let mut post = Post::find_or_fail(id).await?;

    if post.published_at.is_some() && !force {
        console.info(format!("Post `{id}` is already published."));

        return Ok(());
    }

    update!(post { published_at: laravel::now() }).await?;

    console.success(format!("Post `{id}` published."));

    Ok(())
}
```

函数的文档注释会成为 `list` 和 `--help` 中显示的描述，每个参数的文档注释则记录该参数。Laravel 会[自动发现命令函数](#registering-commands)，因此你可以立刻运行这条命令：

```shell
laravel posts:publish 42 --force
laravel posts:publish --help
```

除了 CLI 参数，命令还可以接受 `&mut Console`（用于输出和提示）、通过 `Inject<T>` 注入的[服务](/rust/docs/container)、通过 `Section<T>` 注入的[配置节](/rust/docs/configuration#your-own-config-sections)，以及 `&Application`，顺序不限。这些注入的参数不会参与命令行解析。例如，内置的 `inspire` 命令就接收 `Inject<Inspiring>` 来获取它的名言。

<a name="arguments-and-options"></a>
### 参数与选项

像上面 `id` 这样的普通参数定义的是位置参数。`#[arg(..)]` 支持 clap 的任意[参数属性](https://docs.rs/clap/latest/clap/_derive/#arg-attributes)，包括用于命名选项的 `long`、用于单字母标志的 `short`，以及用于默认值的 `default_value_t`。下面这个版本的 `posts:publish` 接受多个 ID 和一个 `--min-votes` 选项：

```rust
use laravel::console::{Console, command};

/// Publish draft posts.
#[command("posts:publish")]
pub async fn publish_posts(
    /// The IDs of the posts to publish.
    #[arg(required = true)]
    ids: Vec<i64>,
    /// Publish posts that are already published again.
    #[arg(short, long)]
    force: bool,
    /// Publish only the posts with at least this many votes.
    #[arg(long, value_name = "VOTES", default_value_t = 0)]
    min_votes: i64,
    console: &mut Console,
) -> laravel::Result<()> {
    // ...

    Ok(())
}
```

Clap 会把蛇形命名的参数名转换为短横线风格的标志：

```shell
laravel posts:publish 3 7 12 -f --min-votes=10
```

每个参数的 Rust 类型决定 clap 如何解析它：

| 类型 | 命令行行为 |
| --- | --- |
| `i64`、`String`、`PathBuf` 及其他可解析类型 | 必填值。 |
| `Option<T>` | 可选值。 |
| 带 `#[arg(long)]` 的 `bool` | 布尔开关，例如 `--force`。 |
| `Vec<T>` | 可重复出现的值，例如 `--tag rust --tag laravel`。 |
| 派生 `clap::ValueEnum` 并带 `#[arg(value_enum)]` 的枚举 | 枚举的某个变体，会在 `--help` 中列出。 |
| 派生 `clap::Args` 并带 `#[command(flatten)]` 的结构体 | 可在多个命令间复用的共享选项组。 |

命令级属性，例如别名，写在命令名之后。clap 的任意[命令属性](https://docs.rs/clap/latest/clap/_derive/#command-attributes)都受支持：

```rust
#[command("posts:publish", visible_alias = "publish")]
```

要派生 clap 的 trait，请从 `laravel::console` 导入 `clap`，而不是在 `Cargo.toml` 中额外添加一个 `clap` 依赖。

<a name="exit-status"></a>
### 退出状态

返回 `()` 或 `Ok(())` 的命令以状态码 `0` 退出。要返回指定的退出码，请返回 `u8` 或 `laravel::Result<u8>`。例如，下面这条命令在文章已发布时以状态码 `1` 退出：

```rust
use laravel::console::{Console, command};
use laravel::model::update;

use crate::models::Post;

/// Publish a draft post.
#[command("posts:publish")]
pub async fn publish_post(id: i64, console: &mut Console) -> laravel::Result<u8> {
    let mut post = Post::find_or_fail(id).await?;

    if post.published_at.is_some() {
        console.error(format!("Post `{id}` is already published."));

        return Ok(1);
    }

    update!(post { published_at: laravel::now() }).await?;

    Ok(0)
}
```

如果命令返回 `Err` 或发生 panic，Laravel 会把错误打印到 stderr，通过你的[错误处理器](/rust/docs/errors#reporting-errors)上报，并以状态码 `1` 退出。在上面的例子中，文章不存在时 `find_or_fail` 会返回错误，因此用 `?` 向外传播即可干净地处理记录缺失的情况。

<a name="command-structs"></a>
### 命令结构体

如果你更喜欢用结构体组织命令的输入，可以在结构体上派生 `clap::Parser`，并把 `#[laravel::console::command]` 放在包含 `handle` 方法的 `impl` 块上。结构体的字段定义 CLI 参数，`handle` 接受的注入参数与命令函数相同：

```rust
use laravel::console::{Console, clap};
use laravel::model::update;

use crate::models::Post;

/// Publish a draft post.
#[derive(clap::Parser)]
#[command(name = "posts:publish")]
pub struct PublishPost {
    /// The ID of the post to publish.
    id: i64,
}

#[laravel::console::command]
impl PublishPost {
    async fn handle(self, console: &mut Console) -> laravel::Result<()> {
        let mut post = Post::find_or_fail(self.id).await?;

        update!(post { published_at: laravel::now() }).await?;

        console.success(format!("Post `{}` published.", self.id));

        Ok(())
    }
}
```

与命令函数不同，命令结构体必须[显式注册](#registering-commands)。

<a name="registering-commands"></a>
## 注册命令

Laravel 会自动发现并注册应用 `app` crate 中的每个 `#[command]` 函数，不论它位于哪个模块，只要该模块用 `mod` 声明过即可。

请在 `src/app.rs` 中使用 `commands.add` 注册[命令结构体](#command-structs)：

```rust
Application::configure()
    .with_commands(|commands, _config| {
        commands.add::<PublishPost>();
    })
```

用同名命令注册会替换先前的定义，因此应用可以覆盖扩展包或框架提供的命令。扩展包通过其[服务提供者](/rust/docs/packages#commands)注册命令。

要按周期定时运行控制台命令，请在[任务调度器](/rust/docs/scheduling)中配置它们。

<a name="writing-output"></a>
## 编写输出

命令把状态消息和主输出写入不同的流，以便通过管道传递的输出保持干净。状态消息写入 stderr，并带有彩色标记：

```rust
console.info("Importing users...");
console.warn("Skipping a duplicate.");
console.error("Could not read users.csv.");
console.step("Installing dependencies...");
console.success("Imported.");
```

主输出写入 stdout。用 `line` 打印一行纯文本，用 `new_line` 打印一个空行：

```rust
console.line("Import complete.");
console.new_line();
console.line("Next steps...");
```

`table` 同样写入 stdout，并会为适应终端宽度而自动换行单元格内容。请传入表头数组和长度一致的各行：

```rust
let users = User::all().await?;

console.table(
    ["Name", "Email"],
    users.iter().map(|user| [&user.name, &user.email]),
);
```

要在 stderr 上显示一个带标题的消息块，比如安装后的说明，请使用 `note`：

```rust
console.note("Next steps", "Review your configuration, then run the import.");
```

<a name="styled-text"></a>
### 样式化文本

要给一行中的部分文本添加样式，请使用 `markup`。标签接受以分号分隔的 `fg`、`bg` 和 `options`，用 `</>` 闭合标签：

```rust
use laravel::console::escape_markup;

console.markup(
    "<fg=black;bg=cyan> Notice </> <fg=emerald-400;options=bold>Ready</>",
);

let name = console.ask("What is your name?").await?;

console.markup(format!(
    "<fg=sky-400>Hello, {}.</>",
    escape_markup(&name),
));
```

颜色可以接受 ANSI 名称如 `red`、[Tailwind CSS 颜色](https://tailwindcss.com/docs/colors)如 `emerald-400`，或十六进制代码如 `#ff8800`。对于不受信任的或用户提供的文本，务必用 `escape_markup` 包装，避免 `<` 字符被解析为标签。

<a name="quiet-and-verbose-output"></a>
### 静默与详细输出

每条命令都支持全局的 `--quiet`（`-q`）和 `--verbose`（`-v`）标志。`-v` 最多可重复三次以提高详细程度：

```shell
laravel users:import -v
laravel users:import -vvv
laravel users:import --quiet
```

使用 `verbose`、`very_verbose` 和 `debug` 输出受详细级别控制的消息。每一行只在用户传入该级别或更高级别时才会打印：

```rust
console.info("Importing users...");
console.verbose("Reading users.csv");
console.very_verbose("Checking each user record");
console.debug("Using the CSV importer");
```

| 标志 | 显示的输出 |
| --- | --- |
| `-q`、`--quiet` | 仅显示 `console.error` 和命令失败信息。 |
| 无 | 标准消息、输出和进度显示。 |
| `-v` | 额外显示 `verbose` 行。 |
| `-vv` | 额外显示 `very_verbose` 行。 |
| `-vvv` | 额外显示 `debug` 行。 |

当诊断输出的计算代价很高时，请先检查详细级别再执行计算：

```rust
if console.is_verbose() {
    let count = User::query().count().await?;

    console.verbose(format!("{count} users before the import"));
}
```

使用 `is_very_verbose`、`is_debug` 和 `is_quiet` 检查其他级别。

<a name="prompting-for-input"></a>
## 提示用户输入

当命令需要运行者交互式输入时，比如新用户的姓名和邮箱，请用 `ask` 读取文本、用 `password` 读取隐藏输入、用 `confirm` 处理是/否问题：

```rust
use laravel::console::{Console, command};
use laravel::model::create;

use crate::models::User;

/// Create a user.
#[command("user:create")]
pub async fn create_user(console: &mut Console) -> laravel::Result<()> {
    let name = console.ask("What is the user's name?").required(true).await?;
    let email = console.ask("What is their email address?").required(true).await?;
    let password = console.password("Choose a password").required(true).await?;

    if !console.confirm("Create the user?").default(true).await? {
        return Ok(());
    }

    create!(User {
        name: &name,
        email: &email,
        password: &password,
    })
    .await?;

    console.success("User created.");

    Ok(())
}
```

`ask` 和 `password` 返回 `String`，而 `confirm` 返回 `bool`。你可以提供一个 `default`，用户按下回车即可接受：

```rust
let queue = console.ask("Which queue?").default("default").await?;
```

如果用户在提示期间按下 Ctrl+C，Laravel 会返回 `PromptError::Cancelled`。用 `?` 向外传播它，命令会以状态码 `130` 退出，且不会上报错误。

<a name="validating-answers"></a>
### 验证回答

传入 `.required(true)` 会拒绝空回答。要使用自定义验证规则，请附加一个 `validate` 闭包，在输入无效时返回错误消息：

```rust
let email = console
    .ask("What is their email address?")
    .placeholder("you@example.com")
    .required(true)
    .validate(|email: &String| {
        if email.contains('@') {
            Ok(())
        } else {
            Err("Enter an email address.")
        }
    })
    .await?;

let password = console
    .password("Choose a password")
    .required(true)
    .validate(|password: &String| {
        if password.len() >= 8 {
            Ok(())
        } else {
            Err("Use at least eight characters.")
        }
    })
    .await?;
```

在交互式终端中，验证失败会重新提示用户，直到他们提供有效的回答。由于 `validate` 是同步的，请在显示提示之前加载它需要的任何数据（例如已有的邮箱）。`placeholder` 会在空输入中渲染暗淡的提示文字，但不会设置默认值。

<a name="menus"></a>
### 菜单

用 `choice` 呈现一个用方向键导航的单选菜单，用 `multiselect` 允许用空格键切换多个选项。给定字符串选项时，`choice` 返回 `String`，`multiselect` 返回 `Vec<String>`：

```rust
let queue = console
    .choice("Which queue?", ["default", "high"])
    .default("default")
    .await?;

let roles = console
    .multiselect("Which roles?", ["admin", "editor", "viewer"])
    .default(["editor"])
    .await?;
```

默认值匹配的是选项的值而不是它的索引。在任一菜单上链式调用 `.searchable()` 可以让你通过输入来筛选选项，在 `multiselect` 上调用 `.required(true)` 可以要求至少选中一项。

当你希望某个选项的显示标签与返回值不同时，请传入 `Choice` 项。每个 `Choice` 还可以包含一个提示，并保留你所用值原本的 Rust 类型，比如枚举：

```rust
use laravel::console::Choice;

#[derive(Clone, Debug, PartialEq, Eq)]
enum Environment {
    Production,
    Staging,
}

let environment = console
    .choice(
        "Which environment?",
        [
            Choice::new(Environment::Production, "Production")
                .hint("Live customer traffic"),
            Choice::new(Environment::Staging, "Staging")
                .hint("Testing environment"),
        ],
    )
    .default(Environment::Staging)
    .await?;
```

默认值、验证回调和脚本化的测试回答都作用于底层选项值，而不是它们的显示标签。

<a name="autocomplete-and-multiline-answers"></a>
### 自动补全与多行回答

`ask` 可以在用户输入时给出补全建议，既可以用静态列表，也可以用接收当前输入的闭包：

```rust
let language = console
    .ask("Which language?")
    .autocomplete(["Rust", "Go", "TypeScript"])
    .await?;

let emails = User::query().pluck(User::email).await?;

let email = console
    .ask("Which user?")
    .autocomplete(move |input: &str| {
        emails
            .iter()
            .filter(|email| email.starts_with(input))
            .cloned()
            .collect()
    })
    .await?;
```

自动补全建议不会限制用户能输入什么内容，因此如果输入必须匹配某个已知选项，请加上 `.validate(..)`。自动补全闭包会在每次按键时运行，请保持它足够快。

对于较长的回答，请链式调用 `.multiline()`。按下 Enter 会插入换行；按 **Escape** 预览文本，按 **Enter** 提交：

```rust
let description = console.ask("Describe your project").multiline().await?;
```

<a name="running-unattended"></a>
### 无人值守运行

当部署脚本或 cron 任务运行你的命令时，没有人能回答交互式提示。传入 `--no-interaction`（`-n`）可以用各自的默认值自动回答所有提示。当 stdin 未连接到终端时，Laravel 也会自动进入非交互模式。在非交互模式下，每个提示（包括确认）都必须定义 `.default(..)`，否则命令会以 `PromptError::NonInteractive` 失败。

由于 `--quiet` 本身并不会禁用提示，要实现完全无人值守运行，请同时传入这两个标志：

```shell
laravel user:create --quiet --no-interaction
```

<a name="showing-progress"></a>
## 显示进度

当命令要处理成千上万条记录时，显示进度条可以让运行者了解工作进展。已知项目总数时使用进度条，总数未知时使用 spinner。例如，下面这条命令在删除未发布草稿的同时推进进度条：

```rust
use laravel::console::{Console, command};

use crate::models::Post;

/// Delete every unpublished draft.
#[command("posts:prune")]
pub async fn prune_drafts(console: &mut Console) -> laravel::Result<()> {
    let drafts = Post::query()
        .filter(Post::published_at.is_null())
        .get()
        .await?;

    let mut progress = console.progress(drafts.len() as u64, "Deleting drafts...")?;

    for draft in drafts {
        draft.delete().await?;
        progress.advance(1);
    }

    progress.finish("Drafts deleted.")?;

    Ok(())
}
```

spinner 的生命周期与之相同，只是没有总数：

```rust
let spinner = console.spinner("Loading users...")?;

let users = User::all().await?;

spinner.finish("Users loaded.")?;
```

调用 `message` 可以更新显示的标签，调用 `hint` 可以在其下方渲染暗淡的提示文字。用 `finish`、`cancel` 或 `fail` 结束任何进度条或 spinner。这些方法只更新视觉显示；要控制命令的退出状态，请从命令返回退出码或错误。

由于进度显示在结束之前会持有 `Console` 的可变借用，请先完成所有交互式提示再启动进度显示。

<a name="processing-collections"></a>
### 处理集合

`progress_each` 会遍历一个集合，为每个项目运行一个异步闭包，自动推进进度条，并按顺序返回收集到的输出。下面是用 `progress_each` 重写的 `posts:prune`：

```rust
let drafts = Post::query()
    .filter(Post::published_at.is_null())
    .get()
    .await?;

console
    .progress_each("Deleting drafts", drafts, async |draft, mut progress| {
        progress.message(format!("Deleting {}", draft.title));

        draft.delete().await
    })
    .await?;
```

集合的长度必须已知（例如 `Vec`、数组或 range）。只要有某次迭代返回错误，`progress_each` 就会立即停止并返回该错误。

<a name="running-work-with-a-spinner"></a>
### 用 spinner 运行工作

用 `spin` 在异步闭包执行期间显示 spinner，并返回其输出：

```rust
let users = console
    .spin("Loading users...", async || User::all().await)
    .await?;
```

如果闭包返回错误，spinner 会把自己标记为失败，`spin` 会向外传播该错误。

要在共享标题下同时渲染多个进度条和 spinner，请使用 `progress_group`。

<a name="handling-signals"></a>
## 处理信号

当有人按下 Ctrl+C，或进程管理器发送 `SIGTERM` 时，操作系统会向你的命令发送信号。默认情况下，命令会立即终止。要在退出前完成当前这一单位的工作，请调用 `console.trap_shutdown`，并在安全的检查点检查 `is_requested`。例如，下面这条命令分页删除草稿，并在完成当前页后停止：

```rust
use laravel::console::{Console, command};
use laravel::stream::TryStreamExt;

use crate::models::Post;

/// Delete every unpublished draft.
#[command("posts:prune")]
pub async fn prune_drafts(console: &mut Console) -> laravel::Result<u8> {
    let shutdown = console.trap_shutdown()?;

    let mut pages = Post::query()
        .filter(Post::published_at.is_null())
        .chunk_by_id(100);

    while let Some(drafts) = pages.try_next().await? {
        for draft in drafts {
            draft.delete().await?;
        }

        if shutdown.is_requested() {
            console.info("Stopped. Run the command again to delete the rest.");

            return Ok(130);
        }
    }

    Ok(0)
}
```

`trap_shutdown` 会在所有平台上捕获 Ctrl+C（`Signal::Interrupt`），在 Unix 上还会捕获 `SIGTERM`（`Signal::Terminate`）。捕获信号不会退出命令，也不会改变它的退出状态。被中断时返回 `Ok(130)` 遵循了 Ctrl+C 的标准 shell 惯例，让调用脚本知道工作并未完成。

`trap_shutdown` 返回的 `Shutdown` 句柄实现了 `Clone`，并提供 `wait`，因此你可以用 `task::select!` 让异步操作与关闭信号竞速：

```rust
use laravel::task;

task::select! {
    result = sync_feeds() => result?,
    _ = shutdown.wait() => {
        console.info("Shutting down...");
    }
}
```

要处理其他信号，例如在 Unix 上用 `Signal::Hangup` 重新加载配置，请用 `console.trap` 注册一个回调。信号回调在命令等待期间于命令的任务上执行，因此请保持简短，并在主循环中处理清理工作：

```rust
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use laravel::console::Signal;

let reload = Arc::new(AtomicBool::new(false));
let flag = Arc::clone(&reload);

console.trap(Signal::Hangup, move |_| {
    flag.store(true, Ordering::Relaxed);
})?;
```

`Signal::Interrupt` 在所有平台上处理 Ctrl+C。在 Unix 上，你还可以捕获 `Terminate`、`Hangup`、`Quit`、`User1` 和 `User2`。

<a name="long-running-commands"></a>
### 长时间运行的命令

`serve`、`queue:work` 或自定义的 feed 轮询器这类命令会一直运行，直到被停止。默认情况下，Laravel 会在命令整个生命周期内用一个 `command` [span](/rust/docs/logging#command-context) 包裹每条命令。对于永不退出的命令，这个 span 会永远保持打开，把所有工作都归入同一个未完成的[链路追踪](/rust/docs/tracing)。请在属性中添加 `long_running`，让命令在运行时不被 span 包裹：

```rust
use laravel::console::command;
use laravel::prelude::*;
use laravel::task;

use crate::feeds;

/// Fetch new posts from every feed until stopped.
#[command("feeds:watch", long_running)]
pub async fn watch_feeds() -> laravel::Result<()> {
    loop {
        feeds::refresh().await?;

        task::sleep(5.minutes()).await;
    }
}
```

对于[命令结构体](#command-structs)，请在 `impl` 块上写 `#[laravel::console::command(long_running)]`。

如果长时间运行的命令在内存中保存着需要定期维护的状态，比如需要定期写入数据库的计数器，你可以通过添加 `with_ticks`（例如 `#[command("feeds:watch", long_running, with_ticks)]`）为该命令启用应用的 [Tick](/rust/docs/tasks#ticks)。在这些 Tick 中，进程宿主是 `Host::Command("feeds:watch")`，标记了 `run_on_shutdown` 的 Tick 会在命令退出时最后运行一次。

<a name="background-work"></a>
## 后台工作

控制台命令和[定时任务回调](/rust/docs/scheduling)可以像 HTTP 处理器那样，用 `task::background` 或 `event::dispatch_background` 启动[后台工作](/rust/docs/tasks#managed-background-work)。命令返回时，Laravel 会等待正在进行的后台工作完成再退出。例如，下面这条命令在后台向 webhook 公告一篇文章：

```rust
use laravel::console::{Console, command};
use laravel::http::client;
use laravel::task;
use serde_json::json;

use crate::models::Post;

/// Announce a published post to the newsletter service.
#[command("posts:announce")]
pub async fn announce_post(id: i64, console: &mut Console) -> laravel::Result<()> {
    let post = Post::find_or_fail(id).await?;
    let title = post.title.clone();

    task::background(async move {
        client::post("https://example.com/webhooks/announcements")
            .json(json!({ "post_id": post.id, "title": post.title }))
            .ensure_successful()
            .await?;

        Ok(())
    })?;

    console.success(format!("Announcing `{title}`."));

    Ok(())
}
```

Laravel 最多等待 `SERVER_SHUTDOWN_TIMEOUT`（默认 20 秒），Ctrl+C 或 `SIGTERM` 会提前结束等待。后台任务的失败会发送给你的[错误处理器](/rust/docs/errors#reporting-errors)，但不会改变命令的退出状态。

<a name="testing-commands"></a>
## 测试命令

要测试一条命令，请把命令字符串（即 `laravel` 之后的部分）传给 `app.command`：

```rust
use laravel::model::create;
use laravel::testing::prelude::*;

use app::models::{Post, User};

#[laravel::test]
async fn it_publishes_a_post(app: Application) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor",
        email: "taylor@laravel.com",
        password: "password",
    })
    .await?;

    let post = create!(Post {
        title: "My first post",
        user: &user,
    })
    .await?;

    app.command(&format!("posts:publish {}", post.id))
        .await
        .assert_successful()
        .assert_error_output_contains("published.");

    Ok(())
}
```

命令在测试的进程中执行，返回的断言辅助对象会分别捕获 stdout 和 stderr。`line` 和 `table` 的输出写入 stdout（用 `assert_output_contains` 断言），而状态消息、提示块和进度写入 stderr（用 `assert_error_output_contains` 断言）。用 `assert_output_missing`、`assert_error_output_missing` 和 `assert_no_output` 检查输出不存在，用 `assert_exit_code` 或 `assert_failed` 验证退出码。

`app.command` 会按类似 shell 的引号规则拆分字符串，但不会调用 shell。要直接传递精确的参数字符串，请使用 `app.command_args(["posts:publish", "42", "--force"])`。

要测试交互式提示，请在 await 之前按命令提问的顺序脚本化回答：

```rust
#[laravel::test]
async fn it_creates_a_user(app: Application) {
    app.command("user:create")
        .expects_question("What is the user's name?", "Taylor")
        .expects_question("What is their email address?", "taylor@laravel.com")
        .expects_password("Choose a password", "secret-password")
        .expects_confirmation("Create the user?", true)
        .await
        .assert_successful();
}
```

菜单请使用 `expects_choice` 和 `expects_multiselect`，并传入底层选项值，比如 `Environment::Staging`。一旦你脚本化了任何回答，就必须为命令提出的每个提示都提供脚本；出现未使用的预期、意外出现的提示，或回答被验证拒绝时，测试都会失败。没有脚本化回答时，每个提示都使用其默认值。

要测试信号捕获，请用 `sends_signal` 发送一个模拟信号：

```rust
use laravel::console::Signal;

app.command("posts:prune")
    .sends_signal(Signal::Interrupt)
    .await
    .assert_successful();
```

测试不会等待命令的[后台工作](#background-work)。

> [!WARNING]
> 命令在测试中会执行真实的副作用。例如，不带 `--show` 运行 `key:generate` 会修改工作目录下的 `.env`。`serve` 无法在测试中运行；请改用 [HTTP 测试](/rust/docs/testing#making-requests)来测试路由。
