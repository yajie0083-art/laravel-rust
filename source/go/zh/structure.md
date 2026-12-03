# 目录结构

- [简介](#introduction)
- [根目录](#the-root-directory)
    - [`resources` 目录](#the-resources-directory)
    - [`storage` 目录](#the-storage-directory)
    - [`tests` 目录](#the-tests-directory)
- [应用的包](#your-applications-packages)
    - [配置你的应用](#configuring-your-application)
    - [路由、处理器与中间件](#routes-handlers-and-middleware)
    - [模型](#models)
    - [服务与设置](#services-and-settings)
    - [控制台命令与调度](#console-commands-and-the-schedule)
    - [事件与监听器](#events-and-listeners)
    - [任务](#jobs)
    - [添加你自己的包](#adding-your-own-packages)

<a name="introduction"></a>
## 简介

一个新的 Laravel 应用已经为你的路由、处理器、模型和页面组件预留了位置，因此你、你的队友，以及与你一起写代码的智能体，都能知道每个部分该到哪里去找。

在开发过程中，还会出现一些被 Git 忽略的路径：`go build` 生成的 `app` 二进制文件、`node_modules/`、Vite 构建到 `public/build/` 中的资源、`bootstrap/ssr/` 中的 SSR bundle，以及你的 `.env` 文件。

<a name="the-root-directory"></a>
## 根目录

| 路径 | 存放内容 |
| --- | --- |
| `go.mod`、`go.sum` | 模块的名称及其依赖，包括 Laravel。 |
| `main.go` | 程序的入口，负责构建应用并运行它。 |
| `.env` | 你的[环境配置](/go/docs/configuration#environment-configuration)，例如数据库 URL 和加密密钥。 |
| `package.json` | 前端依赖和 npm 脚本，例如 `npm run dev`。 |
| `vite.config.ts` | Vite 的配置：插件、前端入口，以及 `npm run check` 应用的格式和 lint 规则。 |
| `database/migrations/` | 你的[迁移](/go/docs/migrations)，每个变更一个 Go 文件。 |
| `database/schema/` | 你的[表结构文件](/go/docs/migrations#squashing-migrations)，在你压缩迁移时由 `schema:dump` 写入。 |
| `database/seeders/` | 你的[填充器](/go/docs/seeding)，用于向数据库写入数据行。 |
| `database/factories/` | 你的[模型工厂](/go/docs/factories)，为测试和填充器创建带假值的模型。 |
| `bootstrap/`、`routes/`、`handlers/`、`models/` 等 | 应用的 [Go 包](#your-applications-packages)。 |
| `resources/` | [前端的源代码](#the-resources-directory)，例如页面组件和样式，以及你的视图。 |
| `public/` | 应用按原样提供的文件，例如 `favicon.ico` 和 `public/build/` 中的资源。 |
| `storage/` | 应用运行时[写入的文件](#the-storage-directory)，例如上传文件和日志。 |
| `bootstrap/ssr/` | `npm run build:ssr` 构建出的[服务端渲染](/go/docs/inertia#server-side-rendering) bundle。 |
| `tests/` | 你的[测试](#the-tests-directory)。 |

`go.mod` 把你的模块命名为 `app`，因此你的各个包之间以 `app` 开头的路径互相导入，例如 `app/models`。你新增的目录（如 `billing`）会成为包 `app/billing`。

<a name="the-resources-directory"></a>
### `resources` 目录

`resources` 目录存放前端的源代码（Vite 会把它构建到 `public/build/`）以及你的视图：

| 路径 | 存放内容 |
| --- | --- |
| `resources/js/app.tsx` | 前端的入口，用于启动 Inertia。 |
| `resources/js/pages/` | 你的 [Inertia](/go/docs/inertia) 页面组件。处理器按名称渲染页面，因此 `inertia.Render("Welcome", ...)` 会渲染 `Welcome.tsx`。`Error.tsx` 负责渲染应用的[错误页面](/go/docs/inertia#error-pages)。 |
| `resources/views/app.html` | [根视图](/go/docs/inertia#the-root-view)，即每个页面都渲染在其中的 HTML 文档。你的其他[视图](/go/docs/views)也位于 `resources/views` 中。 |
| `resources/css/app.css` | 你的样式，其中导入了 Tailwind。 |
| `resources/images/` | 页面导入的图片。Vite 会把它们与其他资源一起打包。 |
| `resources/resources.go` | `Views` 变量，它把 `resources/views` 嵌入二进制文件，因此你只需部署一个文件。 |

<a name="the-storage-directory"></a>
### `storage` 目录

`storage` 目录存放应用写入的文件，Git 会忽略其中的内容。`storage/app/` 用于应用保存的文件，例如上传文件。`public` [磁盘](/go/docs/filesystem)把文件存放在 `storage/app/public`，Laravel 会在 `/storage` 上[提供这些文件](/go/docs/filesystem#the-public-disk)，因此用户可以从 `/storage/avatars/1.png` 下载存放在 `avatars/1.png` 的头像。`local` 磁盘把私有文件放在 `storage/app/private`。

在生产环境中，你通常会把上传文件存到对象存储，这样每台服务器看到的文件都一致，重新部署后文件也不会丢失。[Laravel Cloud Object Storage](/go/docs/filesystem#laravel-cloud-object-storage)开箱即用，无需安装任何东西；你也可以在 `.env` 文件中填写 `AWS_*` 变量，使用任何[兼容 S3 的磁盘](/go/docs/filesystem#s3-compatible-disks)。

`storage/logs/` 存放 `daily` [日志通道](/go/docs/logging#channels)的文件。新应用把日志写入标准错误，同时也会把警告和错误按天写入这里的文件。

<a name="the-tests-directory"></a>
### `tests` 目录

`tests` 目录存放你的[测试](/go/docs/testing)。它们位于 `tests/feature` 中，属于 `feature_test` 包，因此与其他包一样，它们通过路径导入应用的包，例如 `app/models` 和 `app/tests`。应用初始包含两个测试：`welcome_test.go` 测试欢迎页面，`api_test.go` 测试 `/api/version` 路由。用 `go test ./...` 运行它们。它们需要一个 PostgreSQL 数据库，详见[刷新数据库](/go/docs/testing#refreshing-the-database)。

<a name="your-applications-packages"></a>
## 应用的包

你的大部分代码位于应用根目录的 Go 包中。每个包存放一类代码，例如 `routes` 存放路由文件，`models` 存放模型。

<a name="configuring-your-application"></a>
### 配置你的应用

`bootstrap/app.go` 负责配置应用。它的 `Options` 函数指定你的路由文件、视图、[数据库驱动](/go/docs/database#drivers)和服务，并为 Web 路由添加[会话认证](/go/docs/authentication)和 [Inertia 中间件](/go/docs/inertia#the-inertia-middleware)。它还汇总其他包维护的列表，例如 `migrations.All` 和 `commands.All`。每当你需要[修改默认中间件](/go/docs/middleware#customizing-the-defaults)或[自定义错误处理](/go/docs/errors#customizing-the-error-handler)时，都会回到这里。

`main.go` 用 `laravel.Run(bootstrap.Options())` 运行这份配置。不带参数时，它启动应用来提供服务；参数是命令名时（例如 `laravel migrate`），它运行对应的[控制台命令](/go/docs/console)。

`tests/tests.go` 从同一个 `Options` 函数出发，因此你的测试运行的就是你交付的应用。它的 `New` 函数用 `laraveltest.Env` 应用测试环境的覆盖项，并加入 `laraveltest.RefreshDatabase`，为每个测试提供独立的数据库。你的测试调用 `tests.New(t)`，所以请在那里添加仅供测试使用的覆盖项和选项，如[配置你的测试](/go/docs/testing#configuring-your-tests)所述。

<a name="routes-handlers-and-middleware"></a>
### 路由、处理器与中间件

`routes` 目录存放路由文件。大多数路由属于 `web.go`，其中的路由会启用会话、加密 Cookie、[CSRF 防护](/go/docs/csrf)和 Inertia。`api.go` 中的路由是无状态的，Laravel 会给它们的 URI 加上 `/api` 前缀，因此 `api.go` 中的 `/version` 路由在 `/api/version` 上响应。`channels.go` 决定谁可以订阅你的私有和 presence [广播频道](/go/docs/broadcasting)。要了解更多，请查看路由指南中[默认路由文件](/go/docs/routing#the-default-route-files)一节。

路由指向[处理器](/go/docs/handlers)，即 `handlers` 中把请求转换为响应的函数。请为每个资源分配独立的包，例如把列出、显示和保存文章的路由交给 `handlers/posts`，这样你的路由文件中写的就是 `posts.Index` 和 `posts.Store`。应用初始包含 `welcome` 包，它的 `Show` 处理器负责渲染欢迎页面。

应用没有专门存放[中间件](/go/docs/middleware)的包。请把每个中间件放进它所属功能所在的包，例如 `app/billing` 中的 `billing.Subscribed`。如果你自己建一个名为 `middleware` 的包，它会与 Laravel 的 `middleware` 包同名，那么每个同时使用两者的文件都需要导入别名。`bootstrap/app.go` 中的 `share` 函数会与每个页面[共享数据](/go/docs/inertia#shared-data)，例如应用名称和闪存状态消息。

<a name="models"></a>
### 模型

`models` 目录存放你的[模型](/go/docs/models)。模型是一个结构体，负责读写数据库中的一张表。应用初始包含一个位于 `models/user.go` 的 `User` 模型，对应 `users` 表，[认证](/go/docs/authentication)用它来登录用户。

<a name="services-and-settings"></a>
### 服务与设置

大部分设置来自 `.env` 文件，因此新应用没有配置文件。当你需要修改环境变量无法表达的设置时，例如添加存储磁盘，请在 `bootstrap/app.go` 的选项中添加一个 `Configure` 函数，如[修改 Laravel 的配置](/go/docs/configuration#changing-laravels-configuration)所述。

你的处理器和任务经常会共用某个服务，该服务基于[你自己的设置](/go/docs/configuration#your-own-settings)只构建一次，例如支付服务商的客户端。`services/services.go` 负责存放它们：`Services` 结构体、构建它的 `New` 函数，以及从上下文返回它的 `From` 函数。该结构体初始为空。例如，要添加一个计费客户端，请为它添加一个字段，并在 `New` 中设置该字段：

```go
package services

import (
	"context"

	laravel "go.laravel.com"
	"go.laravel.com/config"

	"app/billing"
)

type Services struct {
	Billing *billing.Client
}

func New(env *config.Env, app *laravel.App) Services {
	return Services{
		Billing: billing.NewClient(
			env.String("STRIPE_KEY", ""),
			env.String("BILLING_CURRENCY", "usd"),
		),
	}
}

func From(ctx context.Context) *Services {
	return laravel.ServicesOf[*Services](ctx)
}
```

这里的 `app/billing` 代表你自己的某个包。Laravel 在构建应用时调用一次 `New`，[处理器](/go/docs/handlers#handlers-with-dependencies)则通过 `services.From(r).Billing` 取得该客户端。请让 `services/services.go` 专注于装配依赖，把每个集成放在自己的包中，而不是把所有实现都堆在 `services/`。要了解更多关于组织服务、避免导入循环、把无状态的领域逻辑保留为普通函数的内容，请查看[服务指南](/go/docs/services)。

`services` 是一个独立的包，因为 `bootstrap` 导入了你的处理器和任务。如果某个任务为了获取服务而导入 `bootstrap`，Go 会拒绝这个导入循环。

> [!WARNING]
> 每个请求共享 `New` 构建的服务，因此每个服务必须能安全地被多个 goroutine 同时使用。请把按请求变化的值（例如已登录用户）作为参数传给服务的方法，而不是把它们存进服务的字段。

<a name="console-commands-and-the-schedule"></a>
### 控制台命令与调度

`commands` 目录存放你的[控制台命令](/go/docs/console#writing-commands)。`commands.go` 在 `All` 中列出它们，`schedule.go` 存放你的[调度](/go/docs/scheduling)，其中以一个每小时运行 `inspire` 的示例开头。

应用初始包含一个示例 `inspire` 命令（位于 `inspire.go`），运行 `laravel inspire` 时会打印一段励志语录。它只是为了向你展示命令的样子，你写好自己的命令后就可以删除它。同时请从 `commands.go` 的 `All` 中删除 `&Inspire{}`，以及它在 `schedule.go` 中的条目。

<a name="events-and-listeners"></a>
### 事件与监听器

`events` 目录存放你的[事件](/go/docs/events)。事件是描述应用所发生事情的结构体，例如 `OrderPlaced`。`listeners` 目录存放响应这些事件的函数，`listeners.go` 在 `All` 中列出它们。例如，`SendOrderConfirmation` 监听器可以给每位客户发送收据邮件。应用初始包含 `events/example.go` 中的 `ExampleEvent` 和 `listeners/example.go` 中的 `HandleExample` 监听器，你写好自己的之后就可以删除它们。

<a name="jobs"></a>
### 任务

`jobs` 目录存放你的[队列任务](/go/docs/queues#creating-jobs)，`jobs.go` 在 `All` 中列出每种任务类型的一个值。该列表初始为空，`laravel make:job` 会把它写出的每个任务加入 `jobs.All`。

<a name="adding-your-own-packages"></a>
### 添加你自己的包

随着应用成长，你会编写一些应用目前还没有对应包的代码。请为每一类代码建立自己的包。以下是常见的包：

| 包 | 存放内容 |
| --- | --- |
| `features/` | 你的[功能开关](/go/docs/feature-flags#defining-features)。 |
| `mails/` | 你的[可邮寄类](/go/docs/mail#writing-mailables)。 |
| `notifications/` | 你的[通知](/go/docs/notifications#writing-notifications)。 |
| `policies/` | 你的[授权策略](/go/docs/authorization#writing-policies)。 |

请按包所提供的功能命名，例如 `billing` 中包含 `billing.Charge` 函数，而不是按它存放的代码类型命名，例如 `util`。请把它们放在根目录，而不是 `internal` 目录中，因为没有其他模块会导入你的应用。

Laravel 不会遍历你的目录，它只运行 `bootstrap.Options` 中列出的代码。可邮寄类和策略不需要列出，因为你自己的代码会调用它们。但任务、监听器、控制台命令和功能开关需要列出，即使它们位于自己的包中。下面这个 `FulfillOrder` 任务位于你的 `store` 包中，因此 `jobs.All` 从那里列出它：

```go
// jobs/jobs.go
package jobs

import "app/store"

var All = []any{
	store.FulfillOrder{},
}
```

> [!WARNING]
> 如果你忘记列出一个任务，分发它时会返回一个提示你添加它的错误。但如果你忘记列出一个监听器，Laravel 就永远不会调用该监听器，而且不会有任何警告。
