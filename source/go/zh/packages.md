# 扩展包开发

- [简介](#introduction)
- [创建扩展包](#creating-a-package)
- [Register 方法](#the-register-method)
    - [扩展包可以添加的内容](#what-a-package-can-add)
- [安装扩展包](#installing-a-package)
    - [添加模块](#adding-the-module)
    - [列出扩展包](#listing-the-package)
- [配置](#configuration)
- [服务容器](#services)
- [路由](#routes)
- [中间件](#middleware)
- [视图](#views)
- [资源文件](#assets)
    - [使用 Vite 构建资源](#building-assets-with-vite)
- [数据库迁移](#migrations)
    - [数据填充器](#seeders)
- [命令与计划任务](#commands)
- [功能开关](#feature-flags)
- [错误](#errors)
- [日志](#logging)
- [启动时检查](#checks-at-startup)
- [测试扩展包](#testing-packages)

<a name="introduction"></a>
## 简介

扩展包是用可复用功能扩展 Laravel 的主要方式，小到一个支付服务商的客户端，大到一个带有自己的路由、视图和数据库表的完整管理面板。

通用的 Go 模块（例如支付服务商的 SDK）可以在任何 Go 程序中使用，你照常通过 `go get` 添加它们。Laravel 扩展包则更进一步。Laravel 扩展包是一个普通的 Go 模块，其中有一个实现了 `laravel.Package` 的类型，通过该类型的 [`Register` 方法](#the-register-method)，扩展包可以向每个安装它的应用添加设置、服务、路由、视图、资源和迁移。

为了演示各个部分，我们将构建 `github.com/example/inspire`，这个扩展包拥有自己的设置、服务、路由、中间件、视图和样式表，用于提供励志名言。

<a name="creating-a-package"></a>
## 创建扩展包

为你的扩展包创建一个模块，然后把 Laravel 添加进去：

```shell
go mod init github.com/example/inspire
go get go.laravel.com
```

<a name="the-register-method"></a>
## Register 方法

扩展包就是任何带有 `Register` 方法、且该方法接收 `*laravel.Registrar` 的类型。该方法是你向应用添加一切内容的入口。名言扩展包把它的名言保存在 `Quotes` 类型中，其 `New` 函数返回应用所要安装的值：

```go
// Package inspire serves inspiring quotes in a Laravel application.
package inspire

import (
	"math/rand/v2"

	laravel "go.laravel.com"
)

// Quotes are inspiring quotes. Install them with laravel.Options.Packages.
type Quotes struct {
	all []string
}

// New returns the package.
func New() *Quotes {
	return &Quotes{}
}

// Register installs the package in an application.
func (q *Quotes) Register(app *laravel.Registrar) error {
	// Read settings, then add routes, middleware, views, commands, and more...

	return nil
}

// Random returns one of the quotes.
func (q *Quotes) Random() string {
	return q.all[rand.IntN(len(q.all))]
}
```

Laravel 在应用启动时调用每个已安装扩展包的 `Register` 方法，此时还没有开始处理请求或运行命令。你的扩展包应在 `Register` 开头读取[设置](#configuration)，以便用这些设置决定要添加什么。返回错误会阻止应用启动，这让你可以在部署时[发现错误的设置](#checks-at-startup)。

<a name="what-a-package-can-add"></a>
### 扩展包可以添加的内容

在 `Register` 中，`*laravel.Registrar` 为应用在 `bootstrap/app.go` 中设置的每个选项都提供了对应的方法：

| 方法 | 添加的内容 | 在 `laravel.Options` 中的对应项 |
| --- | --- | --- |
| `Env()`、`Config()` | 不添加任何内容。它们返回用于读取[你的设置](#configuration)的环境，以及应用的最终配置。 | `Env`、`Config` |
| `Services` | 扩展包的[服务](#services)，其任务和应用的处理器可以通过上下文找到它们 | `Services` |
| `Web`、`API`、`Bare` | web 组或 API 组中的[路由](#routes)，或没有前缀和分组中间件的裸路由 | `Routes.Web`、`Routes.API`、`Routes.Bare` |
| `Channels` | 谁可以订阅扩展包的[广播频道](#routes) | `Routes.Channels` |
| `Middleware` | 全局、web 和 API [中间件](#middleware) | `Middleware` |
| `Views`、`ViewFuncs` | [视图](#views)命名空间，以及每个视图都可以调用的[函数](/go/docs/templates#functions-of-your-own) | `Views`、`ViewFuncs` |
| `Assets` | 在 `/vendor/<namespace>/` 提供的嵌入式[资源文件](#assets) | 无 |
| `Migrations`、`Seeders` | `migrate` 运行的[迁移](#migrations)，以及 `db:seed` 运行的[填充器](#seeders) | `Migrations`、`Seeders` |
| `Commands` | [控制台命令](#commands) | `Commands` |
| `Jobs`、`Workflows`、`Schedule` | [队列任务和计划任务](#commands)，以及持久化的[工作流](/go/docs/workflows) | `Jobs`、`Workflows`、`Schedule` |
| `Listeners` | [事件监听器](/go/docs/events#listeners-from-packages) | `Listeners` |
| `Ticks` | 在每个服务器进程内重复执行的 [Tick](/go/docs/tasks#ticks) | `Ticks` |
| `Features` | [功能开关](#feature-flags) | `Features` |
| `Errors` | 自定义的[错误](#errors)报告和渲染 | `Errors` |
| `LogHandler` | 能先看到每条记录的[日志处理器](#logging) | `LogHandler` |
| `CacheStore`、`SessionStore`、`FeatureStore`、`WorkflowStore` | 应用按名称选择的自定义存储，例如[缓存存储](/go/docs/cache#cache-stores-of-your-own)或[会话存储](/go/docs/session#session-stores-of-your-own) | `CacheStores`、`SessionStores`、`FeatureStore`、`WorkflowStore` |
| `Mailer`、`QueueConnection`、`NotificationChannels`、`SlackActions` | [邮件发送器](/go/docs/mail#writing-a-transport)、[队列连接](/go/docs/queues#writing-a-driver)、[通知频道](/go/docs/notifications#package-channels)或 [Slack 操作](/go/docs/slack#writing-actions) | `Mailers`、`QueueConnections`、`NotificationChannels`、`SlackActions` |
| `SearchEngine` | 由 `SEARCH_ENGINE` 选择的[搜索引擎](/go/docs/search#custom-engines) | `SearchEngines` |

当扩展包添加存储时，请给它一个自己的名称，例如 `vault`。应用随后用选择 Laravel 自带存储的同一个设置来选择它，例如 `CACHE_STORE=vault`。

<a name="installing-a-package"></a>
## 安装扩展包

把 Laravel 扩展包安装到应用中需要两个明确的步骤：把模块添加到应用，并在 `bootstrap/app.go` 中列出该扩展包。显式列出扩展包可以让应用的启动过程透明，并让你在一个地方看到应用加载的所有扩展包。

<a name="adding-the-module"></a>
### 添加模块

在应用的根目录中，用 `go get` 添加扩展包：

```shell
go get github.com/example/inspire
```

Go 会解析最新版本，并把该模块添加到 `go.mod` 的 `require` 块中：

```text
require github.com/example/inspire v0.1.0
```

当你在开发扩展包的同时也在开发应用时，可以在应用目录中运行 `go work init . ../inspire` 创建一个工作区，让 Go 改为指向你本地的代码副本。

<a name="listing-the-package"></a>
### 列出扩展包

添加模块只是让其中的类型可以被导入，还没有向应用添加任何内容。要启用扩展包的设置、服务、路由、视图、中间件和迁移，请把该扩展包添加到 `bootstrap/app.go` 中的 `Packages`：

```go
package bootstrap

import (
	"github.com/example/inspire"
	laravel "go.laravel.com"
)

func Options() laravel.Options {
	return laravel.Options{
		Packages: []laravel.Package{inspire.New()},
		// ...
	}
}
```

Laravel 按你列出的顺序注册扩展包，因此后列出的扩展包会把它的中间件追加在较早扩展包的中间件之后。应用自己的选项（例如 `Middleware`、`Commands` 和 `Errors`）始终在每个扩展包之后应用，因此应用可以更改或移除扩展包添加的任何内容。测试也从同一个 `bootstrap.Options` 构建应用，因此它们同样会安装该扩展包。

<a name="configuration"></a>
## 配置

大多数扩展包会暴露一些由每个应用选择的设置，例如 API 密钥或某个功能是否开启。请为扩展包定义一个 `Config` 类型，并在 `Register` 开头用 `app.Env()` 填充它。那正是 Laravel 读取自身设置的环境，因此扩展包的设置来自开发者机器上的 `.env`，以及服务器上的进程环境：

```go
// Config is the package's settings.
type Config struct {
	// Header adds an X-Inspiration header to every web response.
	// INSPIRE_HEADER sets it, and it is on unless set.
	Header bool
	// Quotes are added to the built-in ones. INSPIRE_QUOTES sets them,
	// separated by |.
	Quotes []string
}

func (q *Quotes) Register(app *laravel.Registrar) error {
	env := app.Env()
	cfg := Config{
		Header: env.Bool("INSPIRE_HEADER", true),
		Quotes: strings.FieldsFunc(env.String("INSPIRE_QUOTES", ""), func(c rune) bool {
			return c == '|'
		}),
	}
	q.all = slices.Concat(builtIn, cfg.Quotes)

	// ...

	return nil
}
```

这里的 `builtIn` 是扩展包自己的名言列表。如果某个变量保存了无法解析的值，例如 `INSPIRE_HEADER=maybe`，应用会拒绝启动，其错误信息会在任何无效的 Laravel 设置旁边列出你的扩展包设置。

有时应用需要在代码中而不是环境中设置某个值，例如添加一条自己的名言。为此，请让 `New` 接收一些函数，它们会在扩展包从环境读取设置之后修改设置：

```go
// Quotes are inspiring quotes. Install them with laravel.Options.Packages.
type Quotes struct {
	configure []func(cfg *Config)
	all       []string
}

// New returns the package. Each configure function changes the settings
// that the package read from the environment.
func New(configure ...func(cfg *Config)) *Quotes {
	return &Quotes{configure: configure}
}
```

在 `Register` 中，读取环境之后、使用设置之前，调用这些函数中的每一个：

```go
for _, change := range q.configure {
	change(&cfg)
}
q.all = slices.Concat(builtIn, cfg.Quotes)
```

安装你的扩展包的应用随后在 `bootstrap/app.go` 中把它的修改传给 `inspire.New`，其他所有设置保持扩展包从环境读取的值：

```go
Packages: []laravel.Package{
	inspire.New(func(cfg *inspire.Config) {
		cfg.Quotes = append(cfg.Quotes, "Ship it. - Taylor")
	}),
},
```

<a name="services"></a>
## 服务容器

`New` 返回的 `*Quotes` 值同时是扩展包的服务，因为它保存着名言。扩展包的路由可以在 `Register` 中直接使用该值，但它的[任务](#commands)不能，因为工作进程会根据入队时的数据重建每个任务。请用 `app.Services` 注册该值，并为扩展包提供一个 `From` 函数，从上下文返回该值：

```go
func (q *Quotes) Register(app *laravel.Registrar) error {
	app.Services(q)

	// ...

	return nil
}

// From returns the Quotes that ctx's application installed.
func From(ctx context.Context) *Quotes {
	return laravel.ServicesOf[*Quotes](ctx)
}
```

`laravel.ServicesOf` 按类型在上下文所携带的应用中查找服务，因此请注册属于你的扩展包的类型。如果两个扩展包注册了相同类型的服务，应用会拒绝启动。你的任务随后可以从它们收到的 `ctx` 中获取名言，应用的处理器则可以从请求中获取：

```go
quote := inspire.From(r).Random()
```

如果应用没有在 `bootstrap.Options` 中列出你的扩展包，`From` 会 panic，因为这个错误出在应用的设置中，而不是某个请求中。

<a name="routes"></a>
## 路由

用 `app.Web` 把路由添加到 web 组，或用 `app.API` 把路由添加到 `/api` 下的 API 组。对于不应带有 `/api` 前缀、也不应运行 web 组会话和 CSRF 中间件的端点（例如支付服务商的 webhook），请使用 `app.Bare`。每个方法接收一个与应用路由文件中形状相同的函数，该函数接收路由器和应用的配置，路由会运行你将其添加到的组的中间件：

```go
func (q *Quotes) Register(app *laravel.Registrar) error {
	app.Web(func(route *routing.Router, cfg *config.Config) {
		route.Get("/inspire", q.Show).Name("inspire")
		route.Get("/inspire/page", q.Page).Name("inspire.page")
	})

	return nil
}

// Show answers GET /inspire with a random quote.
func (q *Quotes) Show(r *web.Request) *web.Response {
	return web.Text(q.Random())
}
```

请让路由名称以扩展包的名称为前缀，例如 `inspire.page`，以免与应用自己的路由冲突。应用通过名称链接到扩展包的路由，例如 `urls.Route(r, "inspire.page")`。

如果你的扩展包在私有频道或在线频道上[广播](/go/docs/broadcasting)，例如一个把每张发票的状态推送给所有者的计费扩展包，请用 `app.Channels` 为这些频道授权。它接收的函数类型与应用 `Routes.Channels` 相同。Laravel 会先匹配你的模式，再匹配应用的，因此请让每个模式以扩展包的名称为前缀：

```go
app.Channels(func(channel *routing.Channels) {
	channel.Private("billing.invoices.{invoice}", b.AuthorizeInvoice)
})
```

<a name="middleware"></a>
## 中间件

你的扩展包可以用 `app.Middleware` 添加全局、web 或 API [中间件](/go/docs/middleware)，它接收的 `*laravel.Middleware` 与应用 `Middleware` 选项相同。由于扩展包在 `Register` 开头读取设置，你可以只在 `Header` 开启时附加 `AddInspiration`，而不必在每个请求中检查该设置：

```go
if cfg.Header {
	app.Middleware(func(m *laravel.Middleware) {
		m.Web.Append(AddInspiration{Quotes: q})
	})
}
```

这里的 `AddInspiration` 是扩展包的中间件，它向每个响应的请求头添加一条名言。应用会在每个扩展包之后运行自己的 `Middleware` 选项，因此应用也可以在 `bootstrap/app.go` 中用 `m.Remove(inspire.AddInspiration{})` 移除扩展包的中间件。

<a name="views"></a>
## 视图

由于部署后的 Laravel 应用通常是一个单独的二进制文件，旁边没有扩展包的源文件，请用 `//go:embed` 嵌入扩展包的[视图](/go/docs/views)，并用 `app.Views` 把它们注册到一个命名空间下：

```go
//go:embed views
var views embed.FS

func (q *Quotes) Register(app *laravel.Registrar) error {
	files, err := fs.Sub(views, "views")
	if err != nil {
		return err
	}
	app.Views("inspire", files)

	return nil
}
```

扩展包的视图是 `html/template` 文件，它们可以调用 [Laravel 的每个辅助函数](/go/docs/templates#laravels-helpers)，例如 `csrfField`、`route` 和 `vendorAsset`：

```html
<!-- views/quote.html -->

<link rel="stylesheet" href="{{vendorAsset "inspire" "inspire.css"}}">
<blockquote>{{.}}</blockquote>
<a href="{{route "inspire.page"}}">Another</a>
```

通过命名空间和名称渲染命名空间视图，例如 `inspire::quote`：

```go
// Page answers GET /inspire/page with a quote on a page.
func (q *Quotes) Page(r *web.Request) *web.Response {
	return web.View("inspire::quote", q.Random())
}
```

应用可以把文件放到 `resources/views/vendor/inspire/quote.html`，从而覆盖任何扩展包视图。开发者可以运行 `laravel vendor:publish inspire quote` 从你的视图副本开始修改。请为每个视图接收的数据编写文档，以便应用中的副本持续可用。

<a name="assets"></a>
## 资源文件

用 `//go:embed` 嵌入样式表、脚本和图片，并用 `app.Assets` 注册它们。Laravel 会在 `/vendor/<namespace>/<path>` 提供它们：

```go
//go:embed public
var public embed.FS

func (q *Quotes) Register(app *laravel.Registrar) error {
	files, err := fs.Sub(public, "public")
	if err != nil {
		return err
	}
	app.Assets("inspire", files)

	return nil
}
```

在视图中使用 [`vendorAsset`](/go/docs/urls#package-assets) 函数引用扩展包的资源文件：

```html
<link rel="stylesheet" href="{{vendorAsset "inspire" "inspire.css"}}">
```

在 Go 代码中（例如处理器），请改为调用 `view.VendorAsset(r, "inspire", "inspire.css")`。Laravel 会在 URL 后附加文件内容的哈希值（`/vendor/inspire/inspire.css?id=34b6aba934cd2bfe`）以实现缓存失效。应用可以把替换文件放到 `public/vendor/inspire/` 来覆盖任何资源文件。

<a name="building-assets-with-vite"></a>
### 使用 Vite 构建资源

如果你的扩展包用 Vite 编译 JavaScript 或 CSS，例如管理面板的脚本，请在发布之前构建资源，提交构建后的目录，并用 `//go:embed` 嵌入它，这样安装你的扩展包的应用就不需要 Node 或 Vite。

对于单个入口点，这个 Vite 8 配置会输出在多次构建之间保持不变的默认文件名（`dist/app.js` 和 `dist/style.css`）：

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

从 JavaScript 入口点导入 CSS（`import '../css/app.css'`），并把 `base` 设为 `/vendor/<namespace>/`，以便相对路径的字体和图片 URL 能正确解析。注册构建目录，并在视图中链接资源文件：

```go
//go:embed dist
var dist embed.FS

func (d *Dashboard) Register(app *laravel.Registrar) error {
	files, err := fs.Sub(dist, "dist")
	if err != nil {
		return err
	}
	app.Assets("dashboard", files)

	return nil
}
```

```html
<link rel="stylesheet" href="{{vendorAsset "dashboard" "style.css"}}">
<script type="module" src="{{vendorAsset "dashboard" "app.js"}}"></script>
```

应用从你的代码仓库下载模块，因此只会收到你提交的文件。即使构建文件通常应放入 `.gitignore`，也要提交 `dist`，并在每次打发布标签之前重新构建：

```shell
npx vite build
git add dist
git commit -m "Build assets"
git tag v0.2.0
```

<a name="migrations"></a>
## 数据库迁移

存储数据库表的扩展包（例如计费扩展包的发票）可以附带[数据库迁移](/go/docs/migrations)。请把它们放在模块内一个 `migrations` 包中。像应用的 `database/migrations` 包那样把它们列在一个 `All` 变量中，并用 `app.Migrations` 注册：

```go
app.Migrations(migrations.All...)
```

在应用中运行 `migrate` 会按名称顺序一起执行扩展包和应用的迁移，`laraveltest.RefreshDatabase` 也会把它们构建到测试数据库中。请像 `make:migration` 那样，以你创建迁移的时间作为迁移名称的开头，例如 `2026_11_11_090000_create_invoices_table`，这样它会在它所依赖的表之后运行。

<a name="seeders"></a>
### 数据填充器

如果你的表在应用能够工作之前需要一些行，例如计费扩展包提供的套餐，请附带一个写入这些行的[填充器](/go/docs/seeding)，并用 `app.Seeders` 注册它：

```go
app.Seeders(laravel.Seeder{Name: "billing:plans", Run: seedPlans})
```

`db:seed` 会在应用自己的填充器之前运行你的填充器，因此应用的填充器可以使用你写入的行。请让每个填充器的名称以扩展包的名称为前缀，例如 `billing:plans`。应用可以添加一个同名填充器来替换你的某个填充器。

<a name="commands"></a>
## 命令与计划任务

扩展包可以注册自己的[控制台命令](/go/docs/console#writing-commands)，因此应用一安装扩展包就能获得新命令。命令的 `Run` 方法接收携带应用的 `ctx`，因此命令读取的配置和数据库与你路由中的相同。对于命令还需要从扩展包获取的其他内容，例如名言，请给命令添加一个字段：

```go
// ListQuotes lists every inspiring quote.
type ListQuotes struct {
	quotes *Quotes
}

func (*ListQuotes) Name() string        { return "inspire:list" }
func (*ListQuotes) Description() string { return "List every inspiring quote" }

func (l *ListQuotes) Run(ctx context.Context, c *console.Console) error {
	for _, quote := range l.quotes.all {
		c.Line(quote)
	}

	return nil
}
```

要注册该命令，请在 `Register` 中调用 `app.Commands`，并在该字段中传入扩展包自己的值：

```go
app.Commands(&ListQuotes{quotes: q})
```

请让命令名称以扩展包的名称为前缀，例如 `inspire:list`，这样 `laravel list` 会把它们列在一起。如果应用定义了同名命令，应用的命令会替换扩展包的命令。

如果你的扩展包需要运行重复性工作，例如每天早上向订阅者发送每日名言邮件，请把该工作写成一个[队列任务](/go/docs/queues#creating-jobs)，并用 `app.Schedule` 调度它，它接收的函数类型与应用的[调度](/go/docs/scheduling#scheduling-from-packages)相同。同时用 `app.Jobs` 注册该任务类型的值，以便应用的工作进程知道如何运行它。如果你省略该类型，分发该任务时会返回错误：

```go
// SendDailyQuote emails the quote of the day to subscribers.
type SendDailyQuote struct{}

func (SendDailyQuote) Handle(ctx context.Context) error {
	quote := From(ctx).Random()

	// Email the quote...
	_ = quote

	return nil
}

func (q *Quotes) Register(app *laravel.Registrar) error {
	app.Services(q)
	app.Jobs(SendDailyQuote{})
	app.Schedule(func(ctx context.Context, s *schedule.Schedule) {
		s.Job(SendDailyQuote{}).DailyAt("08:00")
	})

	return nil
}
```

扩展包的计划任务会在应用运行其调度器时自动运行，Laravel 会在应用自己的任务之前定义它们。

<a name="feature-flags"></a>
## 功能开关

要逐步向扩展包推出变更，例如一个新的名言选择器，请为它定义一个[功能开关](/go/docs/feature-flags)，并用 `app.Features` 注册：

```go
var NewPicker = feature.Define(
	"inspire.new_picker",
	func(ctx context.Context, _ feature.Global) (bool, error) {
		return false, nil
	},
)

func (q *Quotes) Register(app *laravel.Registrar) error {
	app.Features(NewPicker)

	return nil
}
```

你的处理器像应用的处理器那样，用 `feature.Active(r, NewPicker)` 检查该开关。请让每个开关的名称以扩展包的名称为前缀，因为两个同名开关会阻止应用启动。

<a name="errors"></a>
## 错误

扩展包的某些错误属于用户的问题而不是 bug，例如客户的银行拒绝了银行卡，这种错误应以 `402` 而不是 `500` 到达浏览器。请给该错误类型一个 `StatusCode` 方法，这样应用就不必自己映射每个错误：

```go
// CardDeclined is a payment the customer's bank refused.
type CardDeclined struct{}

func (CardDeclined) Error() string { return "The card was declined." }

func (CardDeclined) StatusCode() int { return http.StatusPaymentRequired }
```

要添加更多错误处理，请在 `Register` 中把 `web.Errors` 传给 `app.Errors`。它接收的字段与应用 [`Errors` 选项](/go/docs/errors#customizing-the-error-handler)相同。例如，一个计费扩展包可能不再报告预期内的拒付，阻止卡号进入[旧输入](/go/docs/validation#errors-and-old-input)，并对银行卡被拒的 API 客户端返回说明原因的 JSON：

```go
func (b *Billing) Register(app *laravel.Registrar) error {
	app.Errors(web.Errors{
		Ignore:    func(err error) bool { return errors.Is(err, CardDeclined{}) },
		DontFlash: []string{"card.number", "card.cvc"},
		Render: func(r *web.Request, err error) *web.Response {
			if !errors.Is(err, CardDeclined{}) || !r.ExpectsJSON() {
				return nil
			}

			body := map[string]string{
				"error":   "card_declined",
				"message": err.Error(),
			}

			return web.JSON(body).WithStatus(http.StatusPaymentRequired)
		},
	})

	return nil
}
```

应用会在每个扩展包之后应用自己的 `Errors` 选项，因此对于同一个错误，应用的 `Render` 会先运行，并优先于扩展包的 `Render`。当应用的 `Render` 返回 `nil` 时，Laravel 会依次尝试每个扩展包的 `Render`。

<a name="logging"></a>
## 日志

扩展包可以通过 `app.LogHandler` 把应用的日志发送到自己的地方，例如错误追踪服务。它接收一个函数，该函数接收应用的 `slog` 处理器并返回一个先看到每条记录的处理器。请同时把每条记录传递给应用的处理器，这样应用的日志频道仍然能收到它。`slog.NewMultiHandler` 会把每条记录发送给两者：

```go
func (t *Tracker) Register(app *laravel.Registrar) error {
	if t.key == "" {
		return nil
	}

	app.LogHandler(func(next slog.Handler) slog.Handler {
		return slog.NewMultiHandler(next, t.Handler(slog.LevelError))
	})

	return nil
}
```

这里的 `t.Handler` 代表扩展包自己的 `slog.Handler`，它把指定级别及以上的记录发送给追踪服务。你的处理器收到的每条记录都带有记录时的上下文，因此 `web.RequestID(ctx)` 会返回记录该记录的请求 ID。要了解 Laravel 会记录哪些内容，例如每个请求一行日志，请查看[日志指南](/go/docs/logging)。

<a name="checks-at-startup"></a>
## 启动时检查

从 `Register` 返回错误会阻止应用启动，从而在部署时而不是在第一个请求时发现配置错误。例如，包含换行符的名言无法放进请求头发送，因此当请求头功能开启时，名言扩展包会在 `Register` 末尾检查每一条名言：

```go
if !cfg.Header {
	return nil
}

i := slices.IndexFunc(q.all, func(quote string) bool {
	return strings.ContainsFunc(quote, unicode.IsControl)
})
if i >= 0 {
	return fmt.Errorf(
		"the quote %q can't be sent in a header: turn off INSPIRE_HEADER, or remove the quote",
		q.all[i],
	)
}

return nil
```

启动错误会指出你的扩展包类型，因此开发者可以立即识别出失败的扩展包。

Laravel 可能会在同一个值上多次调用 `Register`，例如测试在构建应用之前查找应用的迁移时。请通过在 `Register` 中赋值设置和列表（如 `q.all = slices.Concat(...)`）来让每次调用都以相同方式设置扩展包，而不是追加到上一次调用留下的内容上。

<a name="testing-packages"></a>
## 测试扩展包

把扩展包的测试放在代码旁边的 `_test.go` 文件中，例如 `inspire_test.go`，并放在 `inspire_test` 包中。由于 Go 会单独编译 `_test` 包，你的测试会像应用一样通过扩展包的导出 API 来使用它。

与应用不同，扩展包没有 `bootstrap/app.go` 或 `tests/tests.go`。请抽取一个辅助函数，例如 `newApp`，它把安装了扩展包的 `laravel.Options` 传给 `laraveltest.New`，并接受可变的 `laraveltest.Option` 值，以便单个测试可以覆盖设置：

```go
package inspire_test

import (
	"testing"

	laravel "go.laravel.com"
	"go.laravel.com/laraveltest"

	"github.com/example/inspire"
)

func newApp(t testing.TB, with ...laraveltest.Option) *laraveltest.Client {
	t.Helper()

	return laraveltest.New(t, laravel.Options{
		Packages: []laravel.Package{inspire.New()},
	}, with...)
}

func TestTheRouteAnswersWithAQuote(t *testing.T) {
	client := newApp(t)

	client.Get("/inspire").AssertOK().AssertHeaderPresent("X-Inspiration")
	client.Get("/vendor/inspire/inspire.css").AssertOK()
}
```

请抽取辅助函数，而不是共享一个应用实例。每次调用 `newApp` 都会构建一个全新的应用，拥有自己的会话、缓存、伪造实现、时钟和配置，因此测试之间不会相互影响，并且可以用 `t.Parallel()` 并行运行。调用 `t.Helper()` 会让 Go 在调用测试的行上报告设置失败，而不是在 `newApp` 内部。

当测试套件扩展到多个文件时，请把 `newApp` 移到 `package inspire_test` 中的 `helpers_test.go` 之类的文件里，这样包中的每个 `*_test.go` 文件都可以调用它。如果你的模块有多个 Go 包都需要同一个测试应用，请把辅助函数放在 `internal/testapp` 包中。

当扩展包中的每个测试都需要共享设置时，例如数据库驱动和用于扩展包迁移的 [`laraveltest.RefreshDatabase`](/go/docs/testing#refreshing-the-database)、默认环境变量，或用于验证扩展包中间件的主机路由，请把这些设置添加到 `newApp` 中。请把你的共享 `laraveltest.Option` 值放在 `with...` 之前，以便单个测试传入的选项可以覆盖默认值：

```go
// helpers_test.go
package inspire_test

import (
	"testing"

	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/db"
	"go.laravel.com/db/sqlite"
	"go.laravel.com/laraveltest"
	"go.laravel.com/routing"
	"go.laravel.com/web"

	"github.com/example/inspire"
)

func newApp(t testing.TB, with ...laraveltest.Option) *laraveltest.Client {
	t.Helper()

	with = append([]laraveltest.Option{
		laraveltest.Env(map[string]string{"DATABASE_URL": "sqlite::memory:"}),
		laraveltest.RefreshDatabase,
	}, with...)

	return laraveltest.New(t, laravel.Options{
		Drivers:  []db.Driver{sqlite.Driver},
		Packages: []laravel.Package{inspire.New()},
		Routes: laravel.Routes{
			Web: func(route *routing.Router, _ *config.Config) {
				route.Get("/host", func(r *web.Request) *web.Response {
					return web.Text("ok")
				})
			},
		},
	}, with...)
}
```

当扩展包的代码仓库中没有 `.env` 文件时，扩展包的设置会保持其回退值。当单个测试需要更改某个设置时，请把 `laraveltest.Env` 传给 `newApp`：

```go
func TestTurningOffTheHeaderSkipsTheMiddleware(t *testing.T) {
	client := newApp(t, laraveltest.Env(map[string]string{"INSPIRE_HEADER": "off"}))

	client.Get("/inspire").AssertOK().AssertHeaderMissing("X-Inspiration")
}
```

如果单个测试需要直接调整 `laravel.Options`，例如检查使用方应用能否移除扩展包的中间件，请把 `laraveltest.OptionFunc` 传给 `newApp`：

```go
func TestAnApplicationCanRemoveTheMiddleware(t *testing.T) {
	client := newApp(t, laraveltest.OptionFunc(func(_ testing.TB, options *laravel.Options) {
		options.Middleware = func(m *laravel.Middleware, _ *config.Config) {
			m.Remove(inspire.AddInspiration{})
		}
	}))

	client.Get("/inspire").AssertOK().AssertHeaderMissing("X-Inspiration")
}
```

由于应用无法启动时 `laraveltest.New` 会使测试失败，要测试[启动检查](#checks-at-startup)，请自己调用 `laravel.New` 并断言它返回错误：

```go
func TestAQuoteWithALineBreakStopsTheApplication(t *testing.T) {
	_, err := laravel.New(laravel.Options{
		Config: laraveltest.Config(),
		Env:    config.NewEnv(nil),
		Packages: []laravel.Package{
			inspire.New(func(cfg *inspire.Config) {
				cfg.Quotes = append(cfg.Quotes, "Line one\nLine two")
			}),
		},
	})

	if err == nil || !strings.Contains(err.Error(), "can't be sent in a header") {
		t.Fatalf("got %v, want an error about the header", err)
	}
}
```

用 `go test ./...` 运行扩展包的测试。要探索测试客户端提供的更多请求、断言和伪造实现，请查看[测试指南](/go/docs/testing)。
