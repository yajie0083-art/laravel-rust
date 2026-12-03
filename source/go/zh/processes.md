# 进程

- [简介](#introduction)
- [运行进程](#running-processes)
    - [失败的进程](#failed-processes)
    - [Shell 命令](#shell-commands)
- [进程选项](#process-options)
    - [工作目录](#working-directory)
    - [超时](#timeouts)
    - [环境变量](#environment-variables)
    - [输入](#input)
- [在进程运行时读取输出](#process-output)
- [启动进程](#starting-processes)
    - [在输出到达时读取](#reading-output-as-it-arrives)
    - [等待输出](#waiting-for-output)
    - [信号与停止](#signals-and-stopping)
- [并发进程](#concurrent-processes)
- [测试](#testing)
    - [伪造结果](#faking-results)
    - [伪造失败](#faking-failures)
    - [防止游离进程](#preventing-stray-processes)
    - [可用的断言](#available-assertions)

<a name="introduction"></a>
## 简介

Laravel 的 `process` 包用于运行外部程序（例如用 `ffmpeg` 生成视频缩略图，或在部署期间使用 `git`），并为你提供它们的输出和退出码。它会停止超出超时时间或请求已结束的程序，并允许你在测试中伪造进程，因此测试套件永远不依赖于主机上安装的二进制文件。

每个进程都接收一个上下文，上下文携带你的应用。处理器传入 `r`，任务、监听器或命令传入它们收到的 `ctx`。由于每个进程都通过应用运行，测试的[伪造实现](#testing)可以响应其中每一个进程。

<a name="running-processes"></a>
## 运行进程

要运行一个程序并等待它结束，请调用 `process.Run`，传入上下文、程序和它的参数。中间不会经过 shell，因此程序收到的每个参数都与你写的一模一样。例如，这个处理器显示服务器正在运行的提交：

```go
package deploys

import (
	"go.laravel.com/process"
	"go.laravel.com/web"
)

func Show(r *web.Request) *web.Response {
	res, err := process.Run(r, "git", "log", "-1", "--format=%h %s")
	if err != nil {
		return web.Fail(err)
	}

	return web.Text(res.Output)
}
```

`Run` 返回 `*process.Result`，它描述进程如何结束以及写出了什么：

| 字段或方法 | 保存的内容 |
| --- | --- |
| `Command` | 命令行，例如 `git log -1 '--format=%h %s'` |
| `ExitCode` | 退出码，进程被杀死时为 `-1` |
| `Output` | 标准输出 |
| `ErrorOutput` | 标准错误 |
| `Successful()` | 退出码是否为 `0` |
| `Failed()` | 进程是否以其他退出码退出，或被杀死 |
| `EnsureSuccessful()` | 除非进程成功，否则返回 `*process.ExitError` |

`Output` 和 `ErrorOutput` 是字符串，而 Go 字符串既可以保存文本，也可以保存二进制数据。对于输出图片的程序，请用 `[]byte(res.Output)` 转换输出。

<a name="failed-processes"></a>
### 失败的进程

非零退出码本身并不是错误，因为有些程序在正常操作中会使用它，例如 `grep` 在没有匹配行时以 `1` 退出。当非零退出码应被视为失败时，请从 `EnsureSuccessful` 开始，这样 `Run` 会返回 `*process.ExitError` 而不是 `*process.Result`：

```go
_, err := process.EnsureSuccessful().Run(ctx, "git", "pull")
```

你也可以对已经拿到的结果调用 `res.EnsureSuccessful()`。错误消息会指出命令及其退出码，随后是命令输出的末尾，因此日志会显示进程失败的原因。在处理器中用 `web.Fail` 返回该错误会给用户一个 `500` 响应。

`Run` 会返回以下错误：

| 错误 | 何时出现 |
| --- | --- |
| `*process.StartError` | 程序无法启动，例如未安装。`errors.Is(err, exec.ErrNotFound)` 可判断程序缺失 |
| `*process.ExitError` | 使用 `EnsureSuccessful` 时进程失败。其 `Result` 字段保存着 `*process.Result` |
| `*process.TimeoutError` | 进程超过其[超时](#timeouts)并被杀死 |
| 包装了上下文错误的错误 | 上下文先结束，例如客户端断开连接，进程被杀死。`errors.Is(err, context.Canceled)` 可判断这种情况 |

要处理特定的失败，例如程序缺失或程序无法读取某张图片，请用 `errors.Is` 和 `errors.As` 匹配错误：

```go
res, err := process.EnsureSuccessful().Run(r, "convert", path, "thumbnail.png")

var failed *process.ExitError
switch {
case errors.Is(err, exec.ErrNotFound):
	return web.Text("ImageMagick isn't installed.").WithStatus(http.StatusServiceUnavailable)
case errors.As(err, &failed) && failed.Result.ExitCode == 1:
	return web.Text("That image can't be converted.").WithStatus(http.StatusUnprocessableEntity)
case err != nil:
	return web.Fail(err)
}
```

<a name="shell-commands"></a>
### Shell 命令

有时你需要只有 shell 才具备的功能，例如管道、重定向或通配符。`Shell` 使用系统的 shell 运行命令行，在 Unix 上是 `sh -c`，在 Windows 上是 `cmd /C`：

```go
res, err := process.Shell(r, "cat storage/logs/*.log | grep -c ERROR")
```

> [!WARNING]
> 绝不要用用户输入构建 shell 命令。`Shell(ctx, "convert "+name+" thumbnail.png")` 会让精心构造的文件名运行它自己的命令。请改为把用户输入作为参数传给 `Run`，无论其内容是什么，它都只是一个参数。

<a name="process-options"></a>
## 进程选项

要更改进程的运行方式，例如它的工作目录、时间限制、环境变量或标准输入，请在调用 `Run` 之前链式调用选项。每个选项都返回一个新的运行器，并保持你调用它的那个运行器不变，因此你可以把一个运行器当作模板并重复运行。例如，这个导入器先为用户运行同一个脚本，然后为文章运行：

```go
importer := process.Dir("scripts").
	Timeout(2*time.Minute).
	Env("IMPORT_PATH", "storage/imports")

users, err := importer.Run(ctx, "bash", "import.sh", "users")
posts, err := importer.Run(ctx, "bash", "import.sh", "posts")
```

<a name="working-directory"></a>
### 工作目录

进程从应用的[基础路径](/go/docs/configuration#the-base-path)启动。要在其他位置运行进程，例如存放构建脚本的 `frontend` 目录，请把该目录传给 `Dir`。`Dir` 会相对于基础路径解析相对路径，你也可以传入绝对路径：

```go
res, err := process.Dir("frontend").Run(ctx, "npm", "run", "build")

res, err = process.Dir("/tmp/builds").Run(ctx, "git", "status")
```

<a name="timeouts"></a>
### 超时

Laravel 会杀死运行超过 60 秒的进程，`Run` 会返回 `*process.TimeoutError`。你可以用 `Timeout` 更改限制，或用 `Timeout(0)` 移除限制。你还可以设置 `IdleTimeout`，它会杀死长时间没有写出任何输出的进程。空闲超时可以捕获卡在网络调用上的脚本，即使你允许该脚本运行很长时间：

```go
res, err := process.Timeout(10*time.Minute).
	IdleTimeout(30*time.Second).
	Run(ctx, "bash", "import.sh")
```

错误的 `Result` 保存着 Laravel 杀死进程之前它写出的内容，当进程触发空闲超时时，错误的 `Idle` 字段为 `true`。

<a name="environment-variables"></a>
### 环境变量

进程会继承应用的环境，包括 `.env` 文件中的值。脚本可能需要自己的变量，例如要从中导入的目录。`Env` 设置一个变量，并替换同名的继承变量；`UnsetEnv` 移除一个继承变量：

```go
res, err := process.Env("IMPORT_PATH", "storage/imports").
	Env("BATCH_SIZE", "500").
	UnsetEnv("AWS_SECRET_ACCESS_KEY").
	Run(ctx, "bash", "import.sh")
```

当你运行一个不完全信任的程序时，请让 `APP_KEY` 等机密远离该程序。`WithoutInheritingEnv` 只给进程你设置的变量。大多数程序需要一个 `PATH` 来查找它们调用的程序，因此也要设置 `PATH`：

```go
res, err := process.WithoutInheritingEnv().
	Env("NODE_ENV", "production").
	Env("PATH", "/usr/local/bin:/usr/bin:/bin").
	Run(ctx, "node", "render.js")
```

<a name="input"></a>
### 输入

有些程序从标准输入读取输入，例如 `wc` 统计行数。`Input` 把你的文本写入进程的标准输入，然后关闭它。不使用 `Input` 时，标准输入为空，因此读取它的程序会立即得到空输入，而不是一直等待：

```go
res, err := process.Input("Taylor\nAbigail\n").Run(r, "wc", "-l")
```

<a name="process-output"></a>
## 在进程运行时读取输出

长时间的构建或导入可能需要几分钟，你可能希望在其进行时显示进度，例如在[控制台命令](/go/docs/console)中。把写入器传给 `Stdout` 和 `Stderr`，运行器会在进程写出输出时把它复制到写入器。例如，这个命令在终端中显示构建的输出：

```go
func (*Build) Run(ctx context.Context, c *console.Console) error {
	_, err := process.Stdout(c.Stdout()).
		Stderr(c.Stderr()).
		Timeout(10*time.Minute).
		EnsureSuccessful().
		Run(ctx, "npm", "run", "build")

	return err
}
```

写入器可以是任何 `io.Writer`，例如文件。写入失败不会停止进程，进程结束后 `Run` 会返回该写入错误。

当进程写出的输出超过你希望保留在内存中的量时，例如写入文件的数据库转储，`Quietly` 会把输出排除在 `*process.Result` 之外。写入器仍然会收到所有输出：

```go
dump, err := os.Create(config.From(ctx).App.StoragePath("backups", "database.sql"))
if err != nil {
	return err
}
defer dump.Close()

_, err = process.Stdout(dump).
	Quietly().
	Timeout(0).
	EnsureSuccessful().
	Run(ctx, "pg_dump", "forge")
```

<a name="starting-processes"></a>
## 启动进程

`Run` 会等待进程结束。当你的代码在此期间还有其他工作要做时，`Start` 会启动进程并立即返回 `*process.Running`。当你需要进程的 `*process.Result` 时，请调用 `Wait`：

```go
importing, err := process.Timeout(0).Start(ctx, "bash", "import.sh")
if err != nil {
	return err
}

// Do other work while the import runs...

res, err := importing.Wait()
```

进程会在你传给 `Start` 的上下文结束时停止，因此处理器启动的进程会在请求结束时停止。`PID` 返回操作系统的进程 ID。`Done` 返回一个通道，进程结束后 Laravel 会关闭它，因此你可以在 `select` 中等待进程。要改为启动 [shell 命令](#shell-commands)，请使用 `StartShell`。

<a name="reading-output-as-it-arrives"></a>
### 在输出到达时读取

有时你希望在代码保持控制的同时，对已启动进程的每一段输出做出反应，例如在每一行到达时把导入进度记录到数据库中。`Chunks` 返回一个输出迭代器，你可以对它进行 range 循环。循环在进程关闭其输出时结束，或在你传给 `Chunks` 的上下文结束时结束：

```go
importing, err := process.Timeout(0).Start(ctx, "bash", "import.sh")
if err != nil {
	return err
}

for chunk := range importing.Chunks(ctx) {
	// Record the progress in chunk...
}

res, err := importing.Wait()
```

`Chunks` 产生进程自启动以来写入标准输出和标准错误的内容，第二个循环会从第一个循环停止的地方继续。一个块是进程一次写出的内容，可能包含一行的一部分或多行，因此当你需要完整的行时，请自行按换行符拆分文本。

<a name="waiting-for-output"></a>
### 等待输出

有些程序在就绪后仍会继续运行，例如服务器，你需要在使用服务器之前知道它何时就绪。`WaitUntil` 把每一块输出传给你的函数，直到函数返回 `true`，例如服务器宣告正在监听的那个块。当某个块匹配时，`WaitUntil` 返回 `true`；当上下文先结束，或程序在就绪之前退出时，它返回 `false`：

```go
server, err := process.Timeout(0).Start(ctx, "node", "bootstrap/ssr/app.js")
if err != nil {
	return err
}

ready, cancel := context.WithTimeout(ctx, 10*time.Second)
defer cancel()

listening := func(chunk string) bool {
	return strings.Contains(chunk, "Listening")
}

if !server.WaitUntil(ready, listening) {
	_, err := server.Stop(time.Second)

	return errors.Join(errors.New("the SSR server didn't start"), err)
}
```

`WaitUntil` 读取的块与 [`Chunks`](#reading-output-as-it-arrives) 相同，从进程启动的那一刻开始，因此在你调用 `WaitUntil` 之前就宣告正在监听的服务器仍然会匹配。请让用于匹配的文本保持简短，因为较长的文本可能被拆分到两个块中。

<a name="signals-and-stopping"></a>
### 信号与停止

当你用完一个持续运行的进程时，例如上面的服务器，请用 `Stop` 和宽限期停止它。在 Unix 上，`Stop` 向进程发送 `SIGTERM`，以便它进行清理，如果宽限期结束时进程仍在运行，则杀死该进程。在 Windows 上，`Stop` 会立即杀死进程。与 `Wait` 一样，`Stop` 返回进程的 `*process.Result`：

```go
res, err := server.Stop(10 * time.Second)
```

有些程序会响应其他信号，例如服务器在收到 `SIGUSR2` 时重新加载其配置。在 Unix 上，`Signal` 可以向进程发送任意信号：

```go
err := server.Signal(syscall.SIGUSR2)
```

在 Unix 上，信号、`Stop`、超时以及上下文的结束也会传递给进程启动的程序，例如 shell 命令运行的那些程序。

<a name="concurrent-processes"></a>
## 并发进程

有时你有多个互不依赖的进程，例如两个导入脚本。依次运行它们所需的时间等于两者之和。相反，请把每个进程的函数传给 [`task.Run`](/go/docs/tasks#running-work-concurrently)，它会同时运行这些函数，并在它们全部返回后返回。每个函数用它收到的 `ctx` 运行其进程：

```go
var users, posts *process.Result
err := task.Run(ctx,
	func(ctx context.Context) (err error) {
		users, err = process.EnsureSuccessful().Run(ctx, "bash", "import-users.sh")
		return err
	},
	func(ctx context.Context) (err error) {
		posts, err = process.EnsureSuccessful().Run(ctx, "bash", "import-posts.sh")
		return err
	},
)
if err != nil {
	return err
}
```

当某个进程失败时，`task.Run` 会结束另一个函数的上下文，因此 Laravel 会杀死另一个进程，而不是让它白白运行。随后 `task.Run` 返回失败进程的错误。

<a name="testing"></a>
## 测试

测试不应依赖是否安装了 `ffmpeg`，也不应改动你的 Git 检出。`processtest.New` 在测试的应用中安装一个伪造实现，它会记录应用的进程而不是真正运行它们。默认情况下，每个进程都会得到一个空的成功结果：

```go
package feature_test

import (
	"testing"

	"go.laravel.com/processtest"

	"app/tests"
)

func TestImportingRunsTheScript(t *testing.T) {
	client := tests.New(t)
	processes := processtest.New(client)

	client.Post("/imports", nil).AssertOK()

	processes.AssertRan("bash import.sh")
}
```

每个测试的应用都有自己的伪造实现，因此并行运行的测试绝不会共享同一个。伪造实现也会响应测试通过 `client.Context()` 运行的进程，例如直接调用任务的 `Handle` 时。

> [!NOTE]
> [调度器](/go/docs/scheduling)运行其 `Exec` 和 `Shell` 任务时不使用 `process` 包，因此进程伪造实现不会覆盖它们。

<a name="faking-results"></a>
### 伪造结果

要伪造匹配某个模式的命令，请把模式传给 `Respond`，其中 `*` 匹配任意内容。模式匹配整个命令行，例如 `Run(ctx, "git", "status")` 对应 `git status`，第一个匹配的模式为该命令提供响应。每个模式接受三种响应之一：

- `processtest.Result` 为该命令提供指定的输出和退出码。
- `processtest.NewSequence` 在命令每次运行时依次给出不同的结果。
- `processtest.AnswerFunc` 用命令调用你的函数，由函数返回响应。

这个伪造实现同时使用了这三种方式：

```go
processes := processtest.New(client).
	Respond("git rev-parse *", processtest.Result{Output: "a1b2c3\n"}).
	Respond("bash import.sh", processtest.Result{
		Output:      "Importing...\n",
		ErrorOutput: "No such file\n",
		ExitCode:    1,
	}).
	Respond("ls *", processtest.NewSequence(
		processtest.Result{Output: "first\n"},
		processtest.Result{Output: "second\n"},
	)).
	Respond("wc -l", processtest.AnswerFunc(func(cmd *process.Command) processtest.Answer {
		lines := strings.Count(cmd.Input, "\n")

		return processtest.Result{Output: fmt.Sprintf("%d\n", lines)}
	}))
```

伪造的失败与真实的失败行为相同，因此对于上面的 `bash import.sh` 结果，`EnsureSuccessful` 会返回 `*process.ExitError`。序列用完后，下一次运行会以 `process.ErrNotFaked` 失败，除非你用 `WhenEmpty` 为该序列提供最后一个响应。当你的代码通过 `Stdout` 和 `Stderr` 写入器、`Chunks` 或 `WaitUntil` 读取输出时，Laravel 会逐行交付伪造的输出。

<a name="faking-failures"></a>
### 伪造失败

你的代码还应处理永远不结束或从未启动的进程。`processtest.TimedOut` 会使运行以 `*process.TimeoutError` 失败，其 `Result` 保存着你传给 `TimedOut` 的输出。`processtest.FailedToStart` 会使运行以 `*process.StartError` 失败，该错误包装了你传给它的错误，例如程序未安装时的 `exec.ErrNotFound`：

```go
processes := processtest.New(client).
	Respond("ffmpeg *", processtest.TimedOut(processtest.Result{Output: "frame=120\n"})).
	Respond("convert *", processtest.FailedToStart(exec.ErrNotFound)).
	Respond("rsync *", processtest.NewSequence(
		processtest.TimedOut(processtest.Result{}),
		processtest.Result{},
	))
```

像 `rsync` 模式那样在序列中把失败放在成功之前，可以让你测试会重试的代码。

<a name="preventing-stray-processes"></a>
### 防止游离进程

没有模式匹配的进程会得到一个空的成功结果。要确保测试伪造了它期望的每个进程，请调用 `PreventStrayProcesses`。这样没有模式匹配的进程会以 `process.ErrNotFaked` 失败，错误中会指出命令：

```go
processes := processtest.New(client).
	Respond("git *", processtest.Result{}).
	PreventStrayProcesses()
```

<a name="available-assertions"></a>
### 可用的断言

测试运行完你的代码后，请检查它运行了哪些进程。以下断言匹配精确的命令行：

```go
processes.AssertRan("git pull")
processes.AssertRanTimes("git pull", 1)
processes.AssertNotRan("git push")
processes.AssertRanInOrder("git pull", "bash import.sh")
processes.AssertNothingRan()
```

要检查命令行以外的内容，例如进程运行时的超时，请使用 `AssertRanWhere`。它的函数接收每个 `*process.Command`，当函数对至少一个命令返回 `true` 时断言通过。`*process.Command` 保存进程的 `Program`、`Args`、shell 命令的 `Script`、`Dir`、`Timeout`、`IdleTimeout`、你设置的 `Env` 变量，以及 `Input`。它的 `String` 方法返回命令行：

```go
processes.AssertRanWhere(func(cmd *process.Command) bool {
	return cmd.String() == "bash import.sh" && cmd.Timeout == 5*time.Minute
})
```

命令行会给包含空格的参数加上引号，例如 `convert 'my photo.png' thumbnail.png`。要按代码传入参数的原样进行检查，请比较 `Program` 和 `Args`：

```go
processes.AssertRanWhere(func(cmd *process.Command) bool {
	return cmd.Program == "convert" &&
		slices.Equal(cmd.Args, []string{"my photo.png", "thumbnail.png"})
})
```

对于其他检查，`Ran()` 会按运行顺序返回所有运行过的命令。
