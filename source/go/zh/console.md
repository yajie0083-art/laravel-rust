# 控制台命令

- [简介](#introduction)
- [编写命令](#writing-commands)
    - [参数与选项](#arguments-and-options)
    - [退出状态](#exit-status)
- [注册命令](#registering-commands)
- [编写输出](#writing-output)
    - [样式化文本](#styled-text)
    - [安静与详细输出](#quiet-and-verbose-output)
- [提示输入](#prompting-for-input)
    - [验证答案](#validating-answers)
    - [菜单](#menus)
    - [建议与多行答案](#suggestions-and-multiline-answers)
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

应用中并非每个任务都从 HTTP 请求开始。你可能需要每晚导入一个 CSV 文件、删除陈旧的草稿，或在生产环境中修复几行数据。控制台命令从应用自身的二进制文件中处理这些任务，并能完全访问你的配置、服务和模型。

不带任何命令运行应用的二进制文件会启动你的应用。传入一个命令名称则会运行该命令。在开发期间，请通过 [Laravel CLI](/go/docs/installation#installing-the-laravel-cli) 运行命令，它会构建你的应用，然后运行你指定的命令：

```shell
laravel serve                 # serve the application
laravel route:list            # run a command
laravel list                  # list every command
laravel help route:list       # show a command's help
```

在生产环境中，你用相同的参数运行构建好的二进制文件，例如 `./app migrate --force`。

每个命令都会收到一个携带应用的上下文，因此 `config.From(ctx)`、你的数据库查询以及你的[日志通道](/go/docs/logging)都能像在处理器中一样工作。由于没有传入的 HTTP 请求，命令没有会话或 Cookie。

<a name="writing-commands"></a>
## 编写命令

除了内置命令，你也可以编写自己的命令。新建应用把每个命令放在 `commands` 包中它自己的文件里。要开始编写新命令，请运行 `make:command`，并传入你将来运行它时要输入的名称：

```shell
laravel make:command posts:prune
```

`make:command` 会写入 `commands/prune_posts.go`，并把该命令添加到 `commands/commands.go` 的 `All` 列表中，你的应用会[注册](#registering-commands)这个列表。命令是一个类型，包含 `Name`（你输入以运行它的名称）、`Description`（`list` 和 `--help` 显示的内容）以及 `Run` 方法（执行实际工作）。例如，这个命令删除一段时间内无人编辑的草稿：

```go
package commands

import (
	"context"
	"flag"

	"go.laravel.com/console"
	"go.laravel.com/date"
	"go.laravel.com/db"
)

// PrunePosts deletes stale drafts.
type PrunePosts struct {
	days int
}

func (*PrunePosts) Name() string        { return "posts:prune" }
func (*PrunePosts) Description() string { return "Delete drafts that nobody has edited in a while" }

func (p *PrunePosts) Flags(flags *flag.FlagSet) {
	flags.IntVar(&p.days, "days", 30, "Delete drafts last edited more than this many `days` ago")
}

func (p *PrunePosts) Run(ctx context.Context, c *console.Console) error {
	cutoff := date.Now(ctx).AddDate(0, 0, -p.days)

	deleted, err := db.Table("posts").
		WhereNull("published_at").
		Where("updated_at", "<", cutoff).
		Delete(ctx)
	if err != nil {
		return err
	}

	c.Successf("Deleted %d drafts.", deleted)

	return nil
}
```

命令加入 `All` 列表后，你就可以运行它并阅读它的帮助：

```shell
laravel posts:prune --days=90
laravel posts:prune --help
```

`Run` 收到的 `ctx` 携带你的应用，就像处理器中的 `r` 一样，因此用 `ctx` 运行的查询会使用应用的数据库。`services.From(ctx)` 返回应用自己的[服务](/go/docs/services)，例如支付提供方的客户端。`*console.Console`（即 `c`）用于写入命令的[输出](#writing-output)并询问[问题](#prompting-for-input)。

<a name="arguments-and-options"></a>
### 参数与选项

`Flags` 方法在标准的 `flag.FlagSet` 上声明命令的选项，通常绑定到命令的字段，就像上面的 `--days` 绑定到 `p.days`。Laravel 在调用 `Run` 之前解析选项，并在 `--help` 中列出它们。每次运行都从你声明的默认值开始，因此一次运行中设置的选项不会延续到下一次。如果命令没有选项，请省略 `Flags`。

有时命令需要一些不属于选项的值，例如要发布的文章 ID。Laravel 会把选项之后的参数放入 `c.Args`。请在一个 `Arguments` 方法中描述它们，这样 `--help` 会列出它们，并且在缺少必需参数时 Laravel 会以状态码 2 退出。这个命令发布它收到的 ID 对应的文章，并接受一个 `--force` 开关来重新发布已经发布的文章：

```go
package commands

import (
	"context"
	"flag"

	laravel "go.laravel.com"
	"go.laravel.com/console"
	"go.laravel.com/date"
	"go.laravel.com/db"
)

// PublishPosts publishes draft posts.
type PublishPosts struct {
	force bool
}

func (*PublishPosts) Name() string        { return "posts:publish" }
func (*PublishPosts) Description() string { return "Publish draft posts" }

func (p *PublishPosts) Flags(flags *flag.FlagSet) {
	flags.BoolVar(&p.force, "force", false, "Publish posts that are already published again")
}

func (*PublishPosts) Arguments() []laravel.Argument {
	return []laravel.Argument{
		{Name: "ID", Description: "The IDs of the posts to publish", Required: true, Many: true},
	}
}

func (p *PublishPosts) Run(ctx context.Context, c *console.Console) error {
	posts := db.Table("posts").WhereIn("id", c.Args)
	if !p.force {
		posts = posts.WhereNull("published_at")
	}

	published, err := posts.Update(ctx, db.Values{"published_at": date.Now(ctx)})
	if err != nil {
		return err
	}

	c.Successf("Published %d posts.", published)

	return nil
}
```

```shell
laravel posts:publish 3 7 12 --force
```

没有 `Arguments` 方法时，命令不接受参数，Laravel 会拒绝它收到的任何参数。每个命令还接受 `-q`、`-v`、`-vv` 和 `-vvv` 用于[输出](#quiet-and-verbose-output)，`-n` 用于[提示](#running-unattended)，`-h` 用于帮助，因此你的命令不能声明这些名称的选项。

<a name="exit-status"></a>
### 退出状态

`Run` 返回 `nil` 的命令以状态码 0 退出。如果 `Run` 返回错误或发生 panic，Laravel 会打印错误，通过你的报告钩子[报告](/go/docs/errors#reporting-errors)它，并以状态码 1 退出。因此，如果每晚的导入任务无法连接到它读取的服务器，这个错误会同时到达你的错误追踪系统和 cron 日志，你不需要在返回之前自行报告它。命令行上的错误，例如命令没有的选项，会以状态码 2 退出并显示命令的用法。

有时运行你命令的脚本需要自己的状态码，例如一个检查在发现问题时以状态码 3 退出。请返回带该状态码的 `console.Exit`，Laravel 会以该状态码退出，不再打印或报告其他内容：

```go
if len(problems) > 0 {
	c.Errorf("%d posts have broken links.", len(problems))

	return console.Exit(3)
}
```

<a name="registering-commands"></a>
## 注册命令

你的应用在 `commands/commands.go` 中列出它的命令，`make:command` 会把每个新命令添加到列表末尾。当你手写命令时，请自己把它添加到 `All`：

```go
var All = []laravel.Command{
	&PrunePosts{},
	&PublishPosts{},
}
```

`bootstrap/app.go` 通过 `Commands` 选项注册该列表：

```go
func Options() laravel.Options {
	return laravel.Options{
		// ...
		Commands: commands.All,
	}
}
```

`list` 命令会把你的命令与 Laravel 的命令一起显示，并按冒号前的部分（例如 `posts`）分组。如果你经常运行某个命令，也可以给它一个更短的名称来输入。添加一个列出其他名称的 `Aliases` 方法，命令的帮助中就会显示它们：

```go
func (*PublishPosts) Aliases() []string { return []string{"publish"} }
```

[扩展包](/go/docs/packages#commands)也可以添加命令。如果你的某个命令与扩展包的命令同名，你的命令会替换扩展包的命令。如果它与 Laravel 的某个命令、或你自己的另一个命令同名或同别名，应用会拒绝启动，错误信息会指出重复的命令。

要按重复的计划运行控制台命令，请在[任务调度器](/go/docs/scheduling)中配置它们。

<a name="writing-output"></a>
## 编写输出

命令执行工作时，会告诉运行它的人它正在做什么以及做了什么。每条消息都以一个彩色标记开头。消息写入标准错误，而命令的结果（例如 `Line` 和 `Table` 输出）写入标准输出，因此通过管道读取命令输出的脚本只会得到结果：

```go
c.Info("Importing users...")
c.Step("Reading users.csv...")
c.Success("Imported.")

c.Warn("Skipping a duplicate.")
c.Error("Could not read users.csv.")
```

使用 `Line` 写入一行纯文本，使用 `NewLine` 写入一个空行：

```go
c.Line("Import complete.")
c.NewLine()
c.Line("Next steps...")
```

`Table` 把行写在表头之下并输出到标准输出，单元格会自动换行以适应终端宽度。要按单元格的值给它着色，例如按状态，请通过 `Paint` 并传入一个色调：`console.Success`、`console.Warning`、`console.Error`、`console.Info`、`console.Accent` 或 `console.Muted`。各列仍然保持对齐：

```go
c.Table([]string{"Invoice", "Status"}, [][]string{
	{"1024", c.Paint(console.Success, "Paid")},
	{"1025", c.Paint(console.Warning, "Overdue")},
})
```

每个方法都有一个以 `f` 结尾的版本，像 `fmt.Sprintf` 那样格式化消息：

```go
c.Successf("Imported %d users.", imported)
c.Linef("%d rows skipped", skipped)
```

要显示一个带标题的消息块，例如安装后的后续步骤，请使用 `Note`：

```go
c.Note("Next steps", "Review your configuration, then run the import.")
```

如果你使用了一个写入 `io.Writer` 的库，例如 `encoding/csv` 的写入器，请把 `c.Stdout()` 传给它。

<a name="styled-text"></a>
### 样式化文本

要为一行的某些部分设置样式，请使用 `Markup`。标签接受以分号分隔的 `fg`、`bg` 和 `options`，`</>` 用于闭合标签：

```go
c.Markup("<fg=black;bg=cyan> Notice </> <fg=emerald-400;options=bold>Ready</>")

name, err := c.Ask(ctx, "What is your name?")
if err != nil {
	return err
}

c.Markup("<fg=sky-400>Hello, " + console.Escape(name) + ".</>")
```

颜色接受 ANSI 名称（例如 `red`）、[Tailwind CSS 颜色](https://tailwindcss.com/docs/colors)（例如 `emerald-400`）或十六进制代码（例如 `#ff8800`）。始终把你未编写的文本（例如上面的用户答案）包在 `console.Escape` 中，这样文本中的 `<` 就不会被当作标签读取。当输出不是终端时，`Markup` 会写入不带样式的文本。

<a name="quiet-and-verbose-output"></a>
### 安静与详细输出

每个命令都接受 `--quiet`（`-q`）和 `--verbose`（`-v`）选项。最多重复三次 `-v` 以获得更多细节：

```shell
laravel users:import -v
laravel users:import -vvv
laravel users:import --quiet
```

使用 `Verbose`、`VeryVerbose` 和 `Debug`，或它们以 `f` 结尾的版本，写入只在需要更多细节时才出现的行。每一行只在运行者传入该级别或更高时才会打印：

```go
c.Info("Importing users...")
c.Verbose("Reading users.csv")
c.VeryVerbose("Checking each user record")
c.Debug("Using the CSV importer")
```

| 选项 | 显示的输出 |
| --- | --- |
| `-q`、`--quiet` | 仅 `c.Error` 和命令失败。 |
| 无 | 标准消息、结果和进度。 |
| `-v` | 增加 `Verbose` 行。 |
| `-vv` | 增加 `VeryVerbose` 行。 |
| `-vvv` | 增加 `Debug` 行。 |

当计算某个细节代价高昂时，例如需要运行查询的计数，请先比较 `c.Verbosity` 与级别，这样只有在该行会显示时才运行查询：

```go
if c.Verbosity >= console.Verbose {
	count, err := db.Table("users").Count(ctx)
	if err != nil {
		return err
	}

	c.Verbosef("%d users before the import", count)
}
```

<a name="prompting-for-input"></a>
## 提示输入

当命令需要运行者提供答案时，例如新用户的姓名和邮箱地址，你可以询问它们。文本使用 `Ask`，输入时保持隐藏的输入（例如密码）使用 `Secret`，是/否问题使用 `Confirm`：

```go
package commands

import (
	"context"

	"go.laravel.com/console"
	"go.laravel.com/db"
	"go.laravel.com/hash"
)

// CreateUser creates a user.
type CreateUser struct{}

func (*CreateUser) Name() string        { return "user:create" }
func (*CreateUser) Description() string { return "Create a user" }

func (*CreateUser) Run(ctx context.Context, c *console.Console) error {
	name, err := c.Ask(ctx, "What is the user's name?", console.Required())
	if err != nil {
		return err
	}

	email, err := c.Ask(ctx, "What is their email address?", console.Required())
	if err != nil {
		return err
	}

	password, err := c.Secret(ctx, "Choose a password", console.Required())
	if err != nil {
		return err
	}

	create, err := c.Confirm(ctx, "Create the user?", true)
	if err != nil || !create {
		return err
	}

	hashed, err := hash.Make(ctx, password)
	if err != nil {
		return err
	}

	err = db.Table("users").Insert(ctx, db.Values{"name": name, "email": email, "password": hashed})
	if err != nil {
		return err
	}

	c.Success("User created.")

	return nil
}
```

`Ask` 和 `Secret` 返回 `string`，而 `Confirm` 返回 `bool`。`Confirm` 的最后一个参数是运行者按下 Enter 时得到的答案。要给 `Ask` 一个运行者可以按 Enter 接受的默认值，请传入 `console.Default`：

```go
queue, err := c.Ask(ctx, "Which queue?", console.Default("default"))
```

每个提示都接收命令的上下文，因此如果运行者在提示期间按下 Ctrl+C，提示会返回上下文的错误。返回该错误会以状态码 130 退出命令，而不报告错误。

<a name="validating-answers"></a>
### 验证答案

传入 `console.Required()` 会拒绝空答案。对于你自己的规则，请传入 `console.Validate` 和一个在答案无效时返回错误的函数。提示会显示错误消息，并再次询问，直到运行者给出有效答案：

```go
email, err := c.Ask(ctx, "What is their email address?",
	console.Placeholder("you@example.com"),
	console.Required(),
	console.Validate(func(email string) error {
		if !strings.Contains(email, "@") {
			return errors.New("Enter an email address.")
		}

		return nil
	}),
)
```

`console.Placeholder` 在空答案中显示暗淡的示例文本，而不会让示例成为答案。`console.Hint` 在问题下方显示一行说明，例如答案的用途：

```go
email, err := c.Ask(ctx, "What is their email address?",
	console.Hint("We'll send the welcome email here."),
)
```

<a name="menus"></a>
### 菜单

当答案必须是少数几个值之一时，例如环境，请显示一个菜单。`Choice` 询问一个选择，运行者用方向键挑选并返回它。`MultiChoice` 允许运行者用空格键挑选多个，并按你列出的顺序返回它们：

```go
env, err := c.Choice(ctx, "Which environment?", []string{"production", "staging"},
	console.Default("staging"),
)
if err != nil {
	return err
}

roles, err := c.MultiChoice(ctx, "Which roles?", []string{"admin", "editor", "viewer"},
	console.Defaults("editor"),
)
```

默认值必须是选项之一，`console.Defaults` 列出 `MultiChoice` 一开始就选中的选项。给任一菜单添加 `console.Searchable()` 可以让运行者通过输入来筛选选项，添加 `console.Required()` 可以让 `MultiChoice` 要求至少选择一个。

当你希望选项的标签与它返回的值不同时，例如使用你自己的环境常量，或在名称旁显示记录的 ID，请把 `console.Item` 值传给 `c.Select`。每个条目都有 `Select` 返回的 `Value`、菜单显示的 `Label`，以及可选的在标签旁暗淡显示的 `Hint`：

```go
type Environment int

const (
	Production Environment = iota + 1
	Staging
)

env, err := c.Select(ctx, "Which environment?", []console.Item[Environment]{
	{Value: Production, Label: "Production", Hint: "Live customer traffic"},
	{Value: Staging, Label: "Staging", Hint: "Testing environment"},
}, console.Default(Staging))
```

`c.MultiSelect` 对多个选择做同样的事并返回它们的值。默认值和验证函数接收条目的值，例如 `Staging`，而不是它们的标签。

<a name="suggestions-and-multiline-answers"></a>
### 建议与多行答案

`Ask` 可以在运行者输入时建议答案，建议可以来自固定列表（使用 `console.Suggest`），也可以来自一个基于当前已输入内容的函数（使用 `console.SuggestFunc`）。按 Tab 接受高亮的建议：

```go
language, err := c.Ask(ctx, "Which language?", console.Suggest("Go", "Python", "TypeScript"))
if err != nil {
	return err
}

emails, err := db.Table("users").Pluck[string](ctx, "email")
if err != nil {
	return err
}

email, err := c.Ask(ctx, "Which user?", console.SuggestFunc(func(input string) []string {
	var matches []string
	for _, email := range emails {
		if strings.HasPrefix(email, input) {
			matches = append(matches, email)
		}
	}

	return matches
}))
```

建议不会限制运行者可以输入的内容，因此如果答案必须匹配某个已知选项，请添加 `console.Validate`。该函数会在运行者每按一个键时运行，因此请先加载它需要的数据，像这个命令加载 `emails` 那样，而不是在函数内部查询数据库。

对于更长的答案，请添加 `console.Multiline()`。按 Enter 开始新的一行，按 Escape 显示完整答案，然后按 Enter 提交：

```go
description, err := c.Ask(ctx, "Describe your project", console.Multiline())
```

<a name="running-unattended"></a>
### 无人值守运行

当部署脚本或 cron 任务运行你的命令时，没有人来回答它的提示。传入 `--no-interaction`（`-n`），每个提示就会采用它的默认值。当标准输入不是终端时，Laravel 也会这样做。没有默认值的提示此时会失败，错误信息会指出问题，因此请给可能无人值守运行的命令的每个提示一个默认值，或提供一个跳过该提示的选项，就像 `migrate --force` 跳过它的确认一样。

由于 `--quiet` 本身不会关闭提示，请为完全无人值守的运行同时传入这两个选项：

```shell
laravel user:create --quiet --no-interaction
```

<a name="showing-progress"></a>
## 显示进度

当命令处理成千上万条记录时，进度条会向运行者显示工作进展到哪一步。当你知道条目总数时使用进度条，不知道时使用 spinner。例如，这个命令在删除未发布的草稿时推进一个进度条：

```go
package commands

import (
	"context"

	"go.laravel.com/console"
	"go.laravel.com/model"

	"app/models"
)

// PrunePosts deletes unpublished drafts.
type PrunePosts struct{}

func (*PrunePosts) Name() string        { return "posts:prune" }
func (*PrunePosts) Description() string { return "Delete every unpublished draft" }

func (*PrunePosts) Run(ctx context.Context, c *console.Console) error {
	drafts, err := model.Query[models.Post]().WhereNull("published_at").Get(ctx)
	if err != nil {
		return err
	}

	bar := c.Progress(len(drafts), "Deleting drafts...")

	for _, draft := range drafts {
		if err := model.Delete(ctx, &draft); err != nil {
			bar.Fail("Couldn't delete the drafts.")

			return err
		}

		bar.Advance(1)
	}

	bar.Finish("Drafts deleted.")

	return nil
}
```

spinner 遵循同样的生命周期，只是没有总数：

```go
spinner := c.Spinner("Loading users...")

users, err := model.Query[models.User]().Get(ctx)
if err != nil {
	spinner.Fail("Couldn't load the users.")

	return err
}

spinner.Finish("Users loaded.")
```

调用 `Message` 改变显示器的标签，调用 `Hint` 在它下方显示暗淡文本。每个进度条或 spinner 都要以 `Finish`、`Cancel` 或 `Fail` 结束。这些方法只改变终端显示的内容，因此如果要让命令也失败，请从 `Run` 返回错误。你可以同时从多个 goroutine 调用 `Advance`。

当进度条或 spinner 正在显示时，你的命令写入的消息（例如 `c.Warn`）会出现在它上方。请在启动它们之前询问任何问题，并且一次只显示一个。当输出不是终端时，例如写入日志文件时，进度条只显示它结束时的那条消息。

<a name="processing-collections"></a>
### 处理集合

`c.ProgressEach` 为切片的每个条目运行一个函数，并在每个条目之后推进进度条。下面是用 `ProgressEach` 编写的 `posts:prune`：

```go
drafts, err := model.Query[models.Post]().WhereNull("published_at").Get(ctx)
if err != nil {
	return err
}

return c.ProgressEach(
	"Deleting drafts...",
	drafts,
	func(draft models.Post, bar *console.Progress) error {
		bar.Message("Deleting " + draft.Title + "...")

		return model.Delete(ctx, &draft)
	},
)
```

如果函数返回错误，`ProgressEach` 会立即停止、让进度条失败，并返回该错误。

<a name="running-work-with-a-spinner"></a>
### 用 spinner 运行工作

使用 `c.Spin` 在函数运行时显示 spinner，并返回函数返回的内容：

```go
users, err := c.Spin("Loading users...", func() ([]models.User, error) {
	return model.Query[models.User]().Get(ctx)
})
```

如果函数返回错误，spinner 会显示失败，`Spin` 返回该错误。

要在同一个标题下一起显示多个进度条和 spinner，例如为在各自 goroutine 中运行的工作，请从 `c.ProgressGroup` 返回的 `*console.ProgressGroup` 启动它们，然后用 `Finish` 结束该组。

<a name="handling-signals"></a>
## 处理信号

当有人按下 Ctrl+C 或进程管理器发送 `SIGTERM` 时，操作系统会向你的命令发送一个信号。默认情况下，Laravel 随后会结束 `Run` 收到的上下文，因此正在进行的查询会失败。如果你的命令返回一个包装了上下文错误的错误，它会以状态码 130 退出，不再打印其他内容，而第二次 Ctrl+C 会立即结束进程。

有时命令不应在某个步骤中途停止。要在退出前完成当前的工作单元，请捕获信号。在 `Signals` 方法中列出信号，Laravel 会把它们发送到 `c.Signals`，而不是结束命令的上下文，这样你就可以在安全的检查点停止。`console.ShutdownSignals()` 返回当前平台的标准关闭信号（Unix 上是 `os.Interrupt` 和 `SIGTERM`，Windows 上是 `os.Interrupt`）。例如，这个命令每次删除一百条草稿，并在完成当前页后停止：

```go
package commands

import (
	"context"
	"os"

	"go.laravel.com/console"
	"go.laravel.com/db"
)

// PrunePosts deletes unpublished drafts.
type PrunePosts struct{}

func (*PrunePosts) Name() string         { return "posts:prune" }
func (*PrunePosts) Description() string  { return "Delete every unpublished draft" }
func (*PrunePosts) Signals() []os.Signal { return console.ShutdownSignals() }

func (*PrunePosts) Run(ctx context.Context, c *console.Console) error {
	for {
		ids, err := db.Table("posts").
			WhereNull("published_at").
			OrderBy("id").
			Limit(100).
			Pluck[int64](ctx, "id")
		if err != nil || len(ids) == 0 {
			return err
		}

		if _, err := db.Table("posts").WhereIn("id", ids).Delete(ctx); err != nil {
			return err
		}

		select {
		case <-c.Signals:
			c.Info("Stopped. Run the command again to delete the rest.")

			return console.Exit(130)
		default:
		}
	}
}
```

捕获信号不会停止命令，也不会改变它的退出状态，第二次 Ctrl+C 也不会结束进程。在中断时返回 `console.Exit(130)` 遵循 Ctrl+C 的标准 shell 约定，因此调用脚本会知道工作没有完成。如果信号在提示等待答案时到达，提示仍会停止，命令会以状态码 130 退出。

`os.Interrupt` 在所有平台上处理 Ctrl+C。在 Unix 上，你还可以捕获 `syscall.SIGTERM`、`syscall.SIGHUP`、`syscall.SIGQUIT`、`syscall.SIGUSR1` 和 `syscall.SIGUSR2`。

<a name="long-running-commands"></a>
### 长时间运行的命令

像 `serve`、`queue:work` 或你自己的信息源轮询器这样的命令会一直运行，直到被停止。用 `select` 等待上下文，并在上下文结束时返回。默认情况下，Laravel 会在一个[链路追踪](/go/docs/tracing) span 中运行每个命令的整个生命周期。对于永不退出的命令，该 span 会永远保持打开，并把命令的所有工作归入一个未完成的追踪中。添加一个返回 `true` 的 `LongRunning` 方法，命令就会在没有该 span 的情况下运行：

```go
package commands

import (
	"context"
	"time"

	"go.laravel.com/console"

	"app/feeds"
)

// WatchFeeds fetches new posts until it's stopped.
type WatchFeeds struct{}

func (*WatchFeeds) Name() string        { return "feeds:watch" }
func (*WatchFeeds) Description() string { return "Fetch new posts from every feed until stopped" }
func (*WatchFeeds) LongRunning() bool   { return true }

func (*WatchFeeds) Run(ctx context.Context, c *console.Console) error {
	ticker := time.NewTicker(5 * time.Minute)
	defer ticker.Stop()

	for {
		if err := feeds.Refresh(ctx); err != nil {
			return err
		}

		select {
		case <-ctx.Done():
			return nil
		case <-ticker.C:
		}
	}
}
```

当工作只需要按时间表进行时，请改为[调度](/go/docs/scheduling)它，这样你就不需要进程管理器来保持命令运行。

如果长时间运行的命令在内存中保存需要定期维护的状态，例如刷新到数据库的计数器，请给该命令添加一个返回 `true` 的 `WithTicks` 方法，以启用应用的 [tick](/go/docs/tasks#ticks)：

```go
func (*WatchFeeds) LongRunning() bool { return true }
func (*WatchFeeds) WithTicks() bool   { return true }
```

在这些 tick 内部，`laravel.CurrentHost(ctx)` 会报告 `HostCommand`，其中 `Command` 被设置为 `"feeds:watch"`；任何带有 `RunOnShutdown` 的 tick 都会在命令退出时最后运行一次。

<a name="background-work"></a>
## 后台工作

控制台命令和[调度任务](/go/docs/scheduling)可以把它们的 `ctx` 传给 `laravel.Background` 来启动[后台工作](/go/docs/context#background-work)，就像处理器调用 `r.Background` 一样。当命令返回时，Laravel 会等待后台工作完成，然后进程才退出。例如，这个命令在后台向一个 webhook 宣布一篇文章：

```go
package commands

import (
	"context"

	laravel "go.laravel.com"
	"go.laravel.com/console"
	"go.laravel.com/httpclient"
	"go.laravel.com/model"

	"app/models"
)

// AnnouncePost announces a published post.
type AnnouncePost struct{}

func (*AnnouncePost) Name() string        { return "posts:announce" }
func (*AnnouncePost) Description() string { return "Announce a post to the newsletter service" }

func (*AnnouncePost) Arguments() []laravel.Argument {
	return []laravel.Argument{
		{
			Name:        "ID",
			Description: "The ID of the post to announce",
			Required:    true,
		},
	}
}

func (*AnnouncePost) Run(ctx context.Context, c *console.Console) error {
	post, err := model.Find[models.Post](ctx, c.Args[0])
	if err != nil {
		return err
	}

	laravel.Background(ctx, func(ctx context.Context) error {
		_, err := httpclient.JSON(map[string]any{"post_id": post.ID, "title": post.Title}).
			EnsureSuccessful().
			Post(ctx, "https://example.com/webhooks/announcements")

		return err
	})

	c.Successf("Announcing %q.", post.Title)

	return nil
}
```

Laravel 最多等待 `SERVER_SHUTDOWN_TIMEOUT`（默认 20 秒），然后取消仍在运行的任何工作的上下文。后台工作的错误和 panic 会被记录到日志，但不会改变命令的退出状态。

<a name="testing-commands"></a>
## 测试命令

要测试一个命令，请用 [`laraveltest.New`](/go/docs/testing#configuring-your-tests) 构建一个测试客户端，然后把命令行（`laravel` 之后的部分）传给它的 `Command` 方法：

```go
package feature_test

import (
	"testing"

	"go.laravel.com/date"
	"go.laravel.com/db"

	"app/tests"
)

func TestPruningDeletesOnlyStaleDrafts(t *testing.T) {
	client := tests.New(t)
	now := date.Now(client.Context())

	err := db.Table("posts").Insert(client.Context(),
		db.Values{"title": "Old draft", "updated_at": now.AddDate(0, -2, 0)},
		db.Values{"title": "Older draft", "updated_at": now.AddDate(0, -3, 0)},
		db.Values{"title": "New draft", "updated_at": now},
	)
	if err != nil {
		t.Fatal(err)
	}

	client.Command("posts:prune --days=30").
		AssertSuccessful().
		AssertErrorOutputContains("Deleted 2 drafts.")

	client.AssertDatabaseMissing("posts", db.Values{"title": "Old draft"})
	client.AssertDatabaseHas("posts", db.Values{"title": "New draft"})
}
```

命令在测试的进程中运行，使用测试客户端的数据库，因此它能看到测试创建的行。Laravel 会分别捕获标准输出和标准错误。来自 `Line` 和 `Table` 的结果进入标准输出（`AssertOutputContains`），而消息（例如来自 `Info`、`Success`、`Warn` 和 `Error` 的消息）以及 `Run` 返回的错误进入标准错误（`AssertErrorOutputContains`）。使用 `AssertOutputMissing`、`AssertErrorOutputMissing` 和 `AssertNoOutput` 检查缺失的输出，使用 `AssertExitCode` 或 `AssertFailed` 检查退出状态。

`Command` 按空格拆分命令行，引号把单词组合成一个参数。要传递精确的参数字符串，请使用 `CommandArgs`：

```go
client.CommandArgs([]string{"posts:publish", "42", "--force"}).AssertSuccessful()
```

要测试提示，请为每个问题传入一个 `laraveltest.Answer`，顺序与命令询问它们的顺序一致：

```go
client.Command("user:create",
	laraveltest.Answer("What is the user's name?", "Taylor"),
	laraveltest.Answer("What is their email address?", "taylor@laravel.com"),
	laraveltest.Answer("Choose a password", "secret-password"),
	laraveltest.Answer("Create the user?", "yes"),
).AssertSuccessful()
```

对于 `MultiChoice`，用逗号分隔选项来回答，例如 `"admin, editor"`；对于 `Select` 或 `MultiSelect`，使用条目的标签来回答，例如 `"Staging"`；对于多行提示，用 `\n` 连接各行来回答。当命令询问的下一个问题与下一个答案不匹配，或从未询问你回答过的问题时，测试会失败。没有任何答案时，每个提示都采用默认值，与 `-n` 相同。

要测试信号捕获，请用 `laraveltest.Signal` 发送一个模拟信号：

```go
client.Command("posts:prune", laraveltest.Signal(os.Interrupt)).
	AssertExitCode(130).
	AssertErrorOutputContains("Stopped.")
```

> [!WARNING]
> 命令在测试中会执行真实的工作。例如，不带 `--show` 运行 `key:generate` 会写入你的 `.env` 文件。`serve` 在上下文结束前不会返回，因此请改用 [HTTP 测试](/go/docs/testing#making-requests)来测试你的路由。
