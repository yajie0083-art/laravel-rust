# 配置

- [简介](#introduction)
- [环境配置](#environment-configuration)
    - [确定当前环境](#determining-the-current-environment)
    - [内置设置](#the-built-in-settings)
- [修改 Laravel 的配置](#changing-laravels-configuration)
    - [读取环境变量](#reading-environment-variables)
    - [访问配置值](#accessing-configuration-values)
- [你自己的设置](#your-own-settings)
- [调试模式](#debug-mode)
- [基础路径](#the-base-path)
- [测试中的配置](#configuration-in-tests)

<a name="introduction"></a>
## 简介

应用需要一些在你的机器和服务器上有所不同的设置，例如数据库凭据、邮件服务器，以及你调用的各项服务的密钥。Laravel 从环境变量中读取大部分设置，因此你很少需要编写任何配置代码。

当某项设置需要的不仅是单个变量时，例如第二个数据库连接，你可以在自己的 `Configure` 函数中修改它。Laravel 以带类型的 `config.Config` 结构体把设置交给你的代码，所以拼错的设置会导致编译失败，而不是悄无声息地读到一个空值。

<a name="environment-configuration"></a>
## 环境配置

让应用在不同运行位置使用不同设置通常很有帮助。例如，你可以在本机使用内存缓存，在生产环境使用 Redis。

Laravel 从应用根目录的 `.env` 文件读取环境变量。新应用包含一个 `.env.example` 文件，列出了最常见的变量，安装器会为你把它复制为 `.env`。如果你和团队协作，请让 `.env.example` 保持最新（用占位值），这样每个人都能看到应用需要哪些变量。

由服务器或进程管理器设置的变量优先于 `.env`，所以在生产环境中，你也可以在那里设置这些变量。应用启动时，Laravel 还会把 `.env` 文件中的变量复制到进程的环境中，因此调用 `os.Getenv` 的库（例如支付服务商的 SDK）也能读到它们。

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

- 可能破坏数据的命令，例如 [`migrate`](/go/docs/migrations#running-migrations-in-production)，会在运行前要求你确认。
- Laravel [只响应](/go/docs/middleware#trusting-hosts)发往 `APP_URL` 中主机及其子域的请求。

你也可以让[计划任务](/go/docs/scheduling#additional-constraints)只在特定环境中运行。你的测试始终在 `testing` 环境中运行。

你可以在代码拥有上下文的任何位置检查环境，例如在处理器中。`config` 包为 `local`、`testing`、`staging` 和 `production` 提供了常量：

```go
env := config.From(r).App.Env

if env == config.Local {
	// The environment is local...
}

if env == config.Local || env == config.Staging {
	// The environment is either local or staging...
}
```

<a name="the-built-in-settings"></a>
### 内置设置

框架的每一部分都有 `config.Config` 的一个区段，其中每个字段都读取一个环境变量。以下是大多数应用会修改的设置：

| 字段 | 变量 | 默认值 | 作用 |
| --- | --- | --- | --- |
| `App.Name` | `APP_NAME` | `Laravel` | 应用的名称。 |
| `App.Env` | `APP_ENV` | `production` | 应用运行的[环境](#determining-the-current-environment)。 |
| `App.Debug` | `APP_DEBUG` | `false` | 错误页面是否显示[详细信息](#debug-mode)。 |
| `App.URL` | `APP_URL` | `http://localhost` | 应用对外提供服务的 URL。 |
| `App.Key` | `APP_KEY` | 无 | [加密密钥](/go/docs/encryption#configuration)。 |
| `Server.Host` | `SERVER_HOST` | `127.0.0.1` | 服务器监听的地址。 |
| `Server.Port` | `SERVER_PORT` | `8000` | 服务器监听的端口。 |
| `Database.URL` | `DATABASE_URL` | 无 | 要连接的[数据库](/go/docs/database#configuration)。 |
| `Database.WriteURL` | `DB_WRITE_URL` | `DATABASE_URL` | 当连接配置了[读副本](/go/docs/database#read-and-write-connections)时，写入和事务使用的数据库。 |
| `Database.ReadHosts` | `DB_READ_HOSTS` | 无 | [读副本](/go/docs/database#read-and-write-connections)，以逗号分隔的主机名或完整 URL。 |
| `Database.Sticky` | `DB_STICKY` | `false` | 写入之后的读取是否在[本次请求剩余时间内](/go/docs/database#read-and-write-connections)使用主库。 |
| `Session.Driver` | `SESSION_DRIVER` | `cookie` | [会话](/go/docs/session#configuration)数据的存放位置。 |
| `Session.Lifetime` | `SESSION_LIFETIME` | `120` 分钟 | 空闲会话的有效时长。 |
| `Cache.Store` | `CACHE_STORE` | `memory` | [缓存](/go/docs/cache#configuration)保存值的位置。 |
| `Cache.Connection` | `DB_CACHE_CONNECTION` | 默认数据库 | [`database` 缓存存储](/go/docs/cache#the-database-store)使用的连接，取值为 [`cfg.Database.Connections`](/go/docs/database#using-more-than-one-database) 之一。 |
| `Cache.LockConnection` | `DB_CACHE_LOCK_CONNECTION` | `Cache.Connection` | `database` 缓存存储的[锁](/go/docs/cache#atomic-locks)使用的连接。 |
| `Filesystems.Default` | `FILESYSTEM_DISK` | `local` | 默认的[存储磁盘](/go/docs/filesystem#configuration)。 |
| `Log.Level` | `LOG_LEVEL` | `info` | Laravel 写入的[最低日志级别](/go/docs/logging#log-levels)。 |
| `Log.Channels` | `LOG_CHANNEL` | `stderr` | Laravel 写入[日志行](/go/docs/logging#channels)的位置：`stderr`、`stdout`、`daily`，或它们的逗号分隔列表。 |
| `Mail.Mailer` | `MAIL_MAILER` | `log` | 发送邮件的[邮件发送器](/go/docs/mail#mailers)。 |
| `Queue.Default` | `QUEUE_CONNECTION` | 设置了 `DATABASE_URL` 时为 `database`，否则为 `sync` | Laravel 向其推送[任务](/go/docs/queues#connections-and-queues)的连接。 |
| `Redis.Connections["default"]` | `REDIS_URL` | `redis://127.0.0.1:6379` | 你的代码、会话和队列使用的 [Redis 连接](/go/docs/redis#configuration)。 |
| `Inertia.SSR` | `INERTIA_SSR` | `false` | Inertia 页面是否先在[服务端渲染](/go/docs/inertia#server-side-rendering)。 |

`config` 包的文档列出了每个字段及其读取的变量，各个功能的指南也分别介绍了各自的设置。

<a name="changing-laravels-configuration"></a>
## 修改 Laravel 的配置

环境变量覆盖了大部分设置，但有些设置需要代码，例如第二个数据库连接或你自己的存储磁盘。对于这些设置，请在 `bootstrap/app.go` 中为你的选项提供一个 `Configure` 函数。Laravel 会用它根据你的环境构建出的配置调用该函数，函数只需修改自己需要的字段。

例如，要为报表数据库添加第二个数据库连接，请把该连接加入 `cfg.Database.Connections`：

```go
// bootstrap/app.go
package bootstrap

import (
	laravel "go.laravel.com"
	"go.laravel.com/config"
)

func Options() laravel.Options {
	return laravel.Options{
		Configure: configure,
		// ...
	}
}

func configure(cfg *config.Config, env *config.Env) {
	cfg.Database.Connections = map[string]config.Connection{
		"reporting": {URL: env.String("REPORTING_DATABASE_URL", "")},
	}
}
```

`configure` 运行时，`cfg` 已经包含了来自 `DATABASE_URL` 的默认连接，以及环境设置的所有其他配置。[数据库指南](/go/docs/database#using-more-than-one-database)详细介绍了连接。

Laravel 在测试中也会运行 `configure`（基于[测试配置](#configuration-in-tests)），因此你的测试拥有与应用相同的连接和磁盘。

<a name="reading-environment-variables"></a>
### 读取环境变量

`configure` 函数通过它的 `env` 参数读取变量。当变量未设置或为空（例如 `REPORTING_DATABASE_URL=`）时，`String`、`Int` 和 `Bool` 方法返回你传入的回退值。`List` 会把逗号分隔的值拆分成字符串切片：

```go
lifetime := env.Int("SESSION_LIFETIME", 120)
domain := env.String("SESSION_DOMAIN", "")
key := env.Require("STRIPE_KEY")
roles := env.List("ADMIN_ROLES") // ADMIN_ROLES=admin,editor gives ["admin", "editor"]
```

对于应用无法缺少的变量，请使用 `Require`；如果它未设置，Laravel 会在启动时把它与其他无效变量一起报告出来。

对于有自己类型的设置，例如一段时间，`env.Value` 接收一个解析变量文本的函数：

```go
timeout := env.Value("REPORTING_TIMEOUT", 10*time.Second, time.ParseDuration)
```

当某个变量的值不合理时，例如 `APP_DEBUG=maybe`，应用会拒绝启动，并列出所有问题，包括你自己代码读取的变量中的问题：

```text
config: APP_DEBUG is set to "maybe", which isn't true or false
config: SERVER_PORT is set to "http", which isn't a port from 1 to 65535
```

<a name="accessing-configuration-values"></a>
### 访问配置值

你可以在应用的任何位置读取配置，例如在处理器、中间件、任务或控制台命令中，方法是把代码收到的[上下文](/go/docs/context)传给 `config.From`。框架的每一部分都有自己的区段，例如 `App`、`Session` 或 `Mail`，每个设置都是该区段上的一个字段。在处理器中，传入请求即可：

```go
package welcome

import (
	"go.laravel.com/config"
	"go.laravel.com/web"
)

func Show(r *web.Request) *web.Response {
	return web.Text("Welcome to " + config.From(r).App.Name)
}
```

你为自己应用添加的设置，例如 Stripe 密钥，则位于应用的 services 上，具体见[你自己的设置](#your-own-settings)。

注册[路由](/go/docs/routing)和[自定义中间件](/go/docs/middleware#customizing-the-defaults)的函数是例外。它们在 Laravel 构建应用期间运行，此时还没有任何请求到达，因此没有可以传给 `config.From` 的上下文。作为替代，它们把配置作为第二个参数接收。那时配置已经完整，所以路由函数可以用它来决定注册什么，例如一条只在你本机使用的路由：

```go
// routes/web.go
func Web(route *routing.Router, cfg *config.Config) {
	route.Get("/", welcome.Show)

	if cfg.App.Env == config.Local {
		route.Get("/mail-preview", mailpreview.Show)
	}
}
```

每个请求共享同一个 `config.Config`，因此应用构建完成后请把它视为只读。修改了某个字段的处理器也会改变其他所有请求的设置。

<a name="your-own-settings"></a>
## 你自己的设置

当应用调用 Stripe 这类第三方服务时，它需要该服务的密钥，可能还需要自己的设置，例如等待响应的时长。请从 Laravel 读取的同一环境中读取这些设置，这样它们在你的机器上来自 `.env`，在服务器上来自进程的环境。

Laravel 把这个环境传给 `services.New`，即 `services/services.go` 中构建应用[服务](/go/docs/services)的函数。请在构建使用某项设置的服务的地方读取它。对于少数没有专属客户端的设置，你可以直接在 `services/services.go` 中定义一个小结构体，给 `Services` 添加一个字段，并从环境中设置它：

```go
// services/services.go
package services

import (
	"context"
	"time"

	laravel "go.laravel.com"
	"go.laravel.com/config"
)

type Services struct {
	Stripe Stripe
}

type Stripe struct {
	// Key is Stripe's secret key.
	Key string
	// Timeout is how long to wait for Stripe before giving up.
	Timeout time.Duration
}

func New(env *config.Env, app *laravel.App) Services {
	return Services{
		Stripe: Stripe{
			Key:     env.String("STRIPE_KEY", ""),
			Timeout: time.Duration(env.Int("STRIPE_TIMEOUT", 10)) * time.Second,
		},
	}
}

func From(ctx context.Context) *Services {
	return laravel.ServicesOf[*Services](ctx)
}
```

新应用已经包含了 `From` 函数，它会从上下文中返回你的服务。`env` 参数拥有与 `configure` 相同的[方法](#reading-environment-variables)。如果某个变量持有的值无法读取，例如 `STRIPE_TIMEOUT=soon`，应用会拒绝启动并列出问题。一旦某个集成成长为完整的客户端，请把它移到自己的包中，并在 `services.New` 中装配，具体见服务指南中[随着应用成长组织服务](/go/docs/services#organizing-services-as-your-application-grows)一节。

`Timeout` 字段展示了如何读取一段时间。环境变量保存的是纯文本，所以 `time.Second` 表示 `STRIPE_TIMEOUT=30` 意味着 30 秒。如果没有该变量，超时时间是 10 秒。该字段始终持有一个 `time.Duration`，你可以直接传给 [HTTP 客户端](/go/docs/http-client)，如下面的处理器所示。

要在处理器中使用你的设置，请把请求传给 `services.From`：

```go
package payments

import (
	"net/url"

	"go.laravel.com/httpclient"
	"go.laravel.com/web"

	"app/services"
)

func Store(r *web.Request) *web.Response {
	stripe := services.From(r).Stripe

	_, err := httpclient.Token(stripe.Key).
		Timeout(stripe.Timeout).
		Form(url.Values{"amount": {"2000"}, "currency": {"usd"}}).
		Post(r, "https://api.stripe.com/v1/payment_intents")
	if err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

在其他地方，例如在[任务](/go/docs/queues#services-in-jobs)或控制台命令中，请传入代码收到的 `ctx`：

```go
key := services.From(ctx).Stripe.Key
```

> [!NOTE]
> 请为 `STRIPE_KEY` 这类机密信息提供空回退值，并让使用它的代码在值为空时返回一个指明该变量的错误。不要因为缺少机密信息就让 `services.New` 失败：Laravel 会为每个命令构建你的服务，所以在还没有 `.env` 文件的全新克隆中，`key:generate` 会在能够创建它之前就失败。

<a name="debug-mode"></a>
## 调试模式

`APP_DEBUG` 控制出错时用户能看到多少信息。开启调试模式后，服务器错误的[错误页面](/go/docs/errors#debug-mode)会显示错误的消息和类型，以及 panic 的堆栈。关闭调试模式后，页面只显示「Server Error」。调试模式还会在不重启的情况下感知视图的修改。应用的 `.env.example` 为本地开发开启了调试模式。

> [!WARNING]
> 在生产环境中务必将 `APP_DEBUG` 设为 `false`。调试页面会向用户展示应用的敏感细节。

<a name="the-base-path"></a>
## 基础路径

应用把文件保存在 `public` 和 `storage` 目录中。要构建指向其中某个文件的路径，请使用 `App` 区段的 `StoragePath` 和 `PublicPath` 方法，它们会把参数拼接到对应目录之后：

```go
app := config.From(ctx).App

invoice := app.StoragePath("app", "invoices", "1234.pdf")
logo := app.PublicPath("images", "logo.svg")
```

Laravel 会在应用的基础路径中查找这些目录，你传给 [`web.File` 和 `web.Download`](/go/docs/responses#files) 的相对路径也会基于它解析。开发期间，基础路径是存放 `go.mod` 文件的目录，无论你从哪个目录运行 `laravel` 或 `go test`。部署后的二进制文件旁边没有 `go.mod` 文件，因此它的基础路径是你启动它时所在的目录。

如果进程管理器从其他位置启动你的二进制文件，请把 `APP_BASE_PATH` 设为存放 `public` 和 `storage` 的目录：

```ini
APP_BASE_PATH=/var/www/app
```

你可以在服务器的环境中或 `.env` 文件中设置 `APP_BASE_PATH`。Laravel 仍然从存放 `go.mod` 的目录（或部署后的二进制文件的启动目录）读取 `.env`，而不是从基础路径读取。

<a name="configuration-in-tests"></a>
## 测试中的配置

每个测试都有自己的一份配置，因此在一个测试中修改设置绝不会影响另一个测试。测试会读取你的 `.env` 文件（存在 `.env.testing` 时读取后者），并应用 `tests/tests.go` 中的覆盖项。[测试指南](/go/docs/testing#configuring-your-tests)列出了新应用初始的覆盖项。

要为单个测试修改某个变量，请把 `laraveltest.Env` 传给 `tests.New`。它会同时作用于 Laravel 的设置和你[自己的设置](#your-own-settings)。例如，下面的测试检查欢迎页面是否显示应用的名称：

```go
package feature_test

import (
	"testing"

	"go.laravel.com/laraveltest"

	"app/tests"
)

func TestTheWelcomePageShowsTheApplicationName(t *testing.T) {
	client := tests.New(t, laraveltest.Env(map[string]string{
		"APP_NAME": "Bookings",
	}))

	client.Get("/").AssertOK().AssertProp("name", "Bookings")
}
```

`laraveltest.Env` 只修改你指定的变量。其他所有设置都保留 `.env` 和 `tests/tests.go` 中的值。
