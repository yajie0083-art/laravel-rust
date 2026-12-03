# 部署

- [简介](#introduction)
- [为生产环境构建](#building-for-production)
- [服务器上需要放什么](#what-goes-on-the-server)
- [环境配置](#environment-configuration)
- [运行服务器](#running-the-server)
    - [优雅停止](#stopping-gracefully)
    - [位于负载均衡器之后](#behind-a-load-balancer)
    - [健康检查](#health-checks)
    - [限制连接数](#limiting-connections)
- [运行迁移](#running-migrations)
- [队列工作进程与调度器](#queue-workers-and-the-scheduler)
- [部署到 Laravel Cloud](#deploying-to-laravel-cloud)

<a name="introduction"></a>
## 简介

当你准备把应用呈现在真实用户面前时，需要为生产环境构建它，为它提供生产环境配置，并让服务器、队列工作进程和调度器持续运行。本指南将逐步讲解每个环节。如果你完全不想自己管理服务器，可以直接跳到 [Laravel Cloud](#deploying-to-laravel-cloud)，这是发布和扩展 Laravel Go 应用最快的方式。

<a name="building-for-production"></a>
## 为生产环境构建

应用会编译成单个二进制文件，迁移、填充器和[视图](/go/docs/views)都已内置其中。请先构建前端资源，再构建二进制文件：

```shell
npm run build
go build -o app .
```

`go build` 会把二进制文件写入应用目录下的 `app`。如果你的服务器运行的操作系统或处理器架构与你的机器不同，例如你的服务器是 x86 上的 Linux，而你使用 Mac 开发，请在构建时设置 `GOOS` 和 `GOARCH`：

```shell
GOOS=linux GOARCH=amd64 go build -o app .
```

如果你使用 Inertia 的[服务端渲染](/go/docs/inertia#server-side-rendering)，请改用 `npm run build:ssr` 构建，并在生产环境中设置 `INERTIA_SSR=true`。

<a name="what-goes-on-the-server"></a>
## 服务器上需要放什么

二进制文件中包含你的 Go 代码和视图，但应用运行时仍会读取几个目录。请把它们与二进制文件一起放在服务器上：

- `public/`，存放 `npm run build` 写入 `public/build/` 的资源
- `storage/`，应用写入的目录，例如上传文件和日志文件
- `bootstrap/ssr/`，如果你使用服务端渲染

请从应用的目录（即包含 `public/` 和 `storage/` 的目录）启动二进制文件。如果进程管理器从其他位置启动它，请把 [`APP_BASE_PATH`](/go/docs/configuration#the-base-path) 设置为应用的目录。

> [!NOTE]
> 本地 `storage/` 目录只属于一台服务器，而许多主机在每次部署时都会清空它。在生产环境中，请改为把上传文件保存在 [Laravel Cloud Object Storage](/go/docs/filesystem#laravel-cloud-object-storage) 或[兼容 S3 的磁盘](/go/docs/filesystem#s3-compatible-disks)上。

<a name="environment-configuration"></a>
## 环境配置

生产环境需要自己的设置，可以放在应用目录的 `.env` 文件中，也可以放在主机的环境变量中。当两者设置同一个变量时，Laravel 使用主机的值。至少需要设置以下内容：

```ini
APP_ENV=production
APP_DEBUG=false
APP_KEY=base64:...
APP_URL=https://example.com
DATABASE_URL=postgres://app:secret@db.internal/example
```

请在生产环境中使用与本机不同的密钥。在 [Laravel Cloud](#deploying-to-laravel-cloud) 上，Cloud 会为每个环境生成独立的密钥。在你自己的服务器上，可以用 `./app key:generate --show` 生成一个。随着应用成长，[配置指南](/go/docs/configuration)会告诉你如何添加自己的设置，并在代码的任何位置读取它们。

> [!WARNING]
> 在生产环境中务必将 `APP_DEBUG` 设为 `false`。开启调试模式后，服务器错误的页面会向任何访问者显示错误信息和 panic 的堆栈。

<a name="running-the-server"></a>
## 运行服务器

不带任何参数运行二进制文件即可启动应用：

```shell
./app
```

服务器默认监听 `127.0.0.1:8000`，只有你自己的机器能访问。在容器中，或任何需要接受其他机器连接的环境中，请改为监听所有网络接口：

```ini
SERVER_HOST=0.0.0.0
SERVER_PORT=8000
```

请在进程管理器（例如 systemd 或你的容器平台）下运行服务器，以便它随机器启动，并在停止时自动重启。要部署新版本，请替换二进制文件并重启进程。

<a name="stopping-gracefully"></a>
### 优雅停止

当进程管理器用 `SIGTERM` 停止旧服务器时（或者当你按下 Ctrl+C 时），Laravel 会停止接受新连接，并给正在处理中的请求留出完成的时间。服务器最多等待 20 秒。要修改这个上限，请把 `SERVER_SHUTDOWN_TIMEOUT` 设为略小于进程管理器强制终止进程之前所等待时间的秒数，让服务器先自行退出：

```ini
SERVER_SHUTDOWN_TIMEOUT=30
```

如果到达上限时仍有请求在运行，Laravel 会取消该请求的上下文，并以 `503` 响应。

服务器停止期间，它会立即关闭你的[事件流](/go/docs/responses#event-streams)，以便浏览器重新连接到新服务器。你的 [tick](/go/docs/tasks#ticks) 会停止启动新的运行，而标记了 `RunOnShutdown` 的 tick 会在进行中的请求和[后台工作](/go/docs/context#background-work)完成后执行最后一次。

<a name="behind-a-load-balancer"></a>
### 位于负载均衡器之后

大多数生产服务器都位于处理 HTTPS 的负载均衡器之后。请在 `bootstrap/app.go` 中告诉 Laravel 信任该负载均衡器，这样 `r.IP()` 才会返回访问者的地址，应用生成的 URL 也才会以 `https://` 开头：

```go
// bootstrap/app.go
Middleware: func(m *laravel.Middleware, cfg *config.Config) {
	m.Proxies = []string{"10.0.0.0/8"}
},
```

不确定该在列表里填什么？中间件指南中的[信任代理](/go/docs/middleware#trusting-proxies)一节解释了应该列出哪些地址，以及什么时候可以放心地信任所有代理。

<a name="health-checks"></a>
### 健康检查

负载均衡器和在线监控服务通常需要一种方式来判断应用是否正在运行。你的应用在 `/up` 上响应，应用启动后会返回 `200`。请把负载均衡器的健康检查指向这个 URL。如果 `/up` 与你的某个路由冲突，或者你的负载均衡器期望另一个路径，[路由指南](/go/docs/routing#the-health-route)会告诉你如何修改。

<a name="limiting-connections"></a>
### 限制连接数

默认情况下，Laravel 最多接受 8,192 个并发 TCP 连接（包括空闲的 keep-alive 连接和打开的[事件流](/go/docs/responses#event-streams)），这样突如其来的流量高峰或大量慢速客户端就无法耗尽服务器内存。一旦达到这个上限，新连接会等待已有连接关闭。

这个默认值适用于大多数应用，你也可以通过 `SERVER_MAX_CONNECTIONS` 环境变量进行调整：

```ini
SERVER_MAX_CONNECTIONS=2048
```

在内存受限的服务器上（例如 512 MB 的容器）请调低这个上限；如果你的应用同时保持成千上万个长连接，可以调高它。你也可以设置 `SERVER_MAX_CONNECTIONS=0` 来禁用限制。

<a name="running-migrations"></a>
## 运行迁移

请在每次部署时运行[迁移](/go/docs/migrations)，并且要在新版本开始处理请求之前完成。在生产环境中，`migrate` 会在运行前要求确认，因此在部署脚本中请传入 `--force`：

```shell
./app migrate --force
```

如果你部署到多台服务器，请从其中一台服务器或一个部署步骤运行 `migrate`。Laravel 在迁移期间会持有数据库锁，因此即使两台服务器同时运行，每个迁移也只会执行一次。在 [Laravel Cloud](#deploying-to-laravel-cloud) 上，请把 `./app migrate --force` 放进部署命令，无论有多少个实例，Cloud 都会在每次部署时只运行一次。

<a name="queue-workers-and-the-scheduler"></a>
## 队列工作进程与调度器

如果你的应用会分发[队列任务](/go/docs/queues)，请在进程管理器下至少运行一个队列工作进程，与服务器并列：

```shell
./app queue:work
```

工作进程运行的是它构建时所包含的代码，因此每次部署都要像重启服务器一样重启工作进程。替换二进制文件后，请运行 `./app queue:restart`。每个工作进程会完成正在执行的任务后退出，进程管理器会用新二进制文件重新启动每个工作进程。要了解更多，请查看队列指南中[在生产环境中运行工作进程](/go/docs/queues#running-workers-in-production)一节。

如果你的应用有[计划任务](/go/docs/scheduling)，请添加一条每分钟运行一次调度器的 cron 条目：

```cron
* * * * * cd /path/to/app && ./app schedule:run >> /dev/null 2>&1
```

如果你的调度中有[亚分钟级任务](/go/docs/scheduling#sub-minute-tasks)，请在替换二进制文件后运行 `./app schedule:interrupt`，这样已经在重复执行这些任务的 `schedule:run` 会停止，而不是继续运行你之前的构建直到这一分钟结束。

<a name="deploying-to-laravel-cloud"></a>
## 部署到 Laravel Cloud

[Laravel Cloud](https://laravel.com/cloud) 是 Laravel 团队提供的全托管平台，也是发布和扩展 Laravel Go 应用的最佳方式。推送到 Git 后，Cloud 会构建你的应用、运行迁移，并以零停机的方式上线新版本。

Cloud 负责生产环境中最难搞定的那些部分：

- 跟随流量变化的[自动扩缩容](https://laravel.com/cloud/docs/compute#autoscaling)，以及应用空闲时的[缩容到零](https://laravel.com/cloud/docs/compute#scale-to-zero)，让你只为实际用量付费
- 为每个 pull request 提供[预览环境](https://laravel.com/cloud/docs/preview-environments)
- 托管的 [MySQL](https://laravel.com/cloud/docs/resources/databases/laravel-mysql) 和 [Postgres](https://laravel.com/cloud/docs/resources/databases/postgres) 数据库，以及 [Valkey](https://laravel.com/cloud/docs/resources/caches/valkey) 缓存
- [托管队列](https://laravel.com/cloud/docs/queues)，其工作进程会随等待中的任务数量扩展
- 内置的[调度器](https://laravel.com/cloud/docs/scheduled-tasks)，负责运行你的计划任务，即使应用已缩容到零也能准时唤醒它
- 用于存放应用文件的[对象存储](https://laravel.com/cloud/docs/resources/object-storage)
- 托管的 [WebSocket 服务器](https://laravel.com/cloud/docs/resources/websockets)
- HTTPS、全球[边缘网络](https://laravel.com/cloud/docs/network)、[日志](https://laravel.com/cloud/docs/logs)和[指标](https://laravel.com/cloud/docs/metrics/overview)，全部无需配置

你不需要为 Cloud 配置 Laravel。应用在那里启动时，会监听 Cloud 分配给它的地址和端口，因此你无需设置 `SERVER_HOST` 或 `SERVER_PORT`，它还会[信任 Cloud 的代理](/go/docs/middleware#trusting-proxies)。Cloud 还会为每个环境生成独立的 `APP_KEY`。创建 Cloud 环境时，请把前端和 Go 构建加入它的构建命令，把迁移加入它的部署命令：

```shell
# Build commands
npm ci && npm run build
go build -o app .

# Deploy commands
./app migrate --force
```

Cloud 会运行你的二进制文件来提供应用服务。对于队列任务，请设置 `QUEUE_CONNECTION=cloud` 以使用 Cloud 的[托管队列](/go/docs/queues#laravel-cloud)。对于[广播](/go/docs/broadcasting)，请使用 Cloud 托管的 Reverb，而不是在生产环境中运行本地的 [`reverb:start`](/go/docs/websockets) 服务器。

应用日志、计划命令的输出以及上报的服务器错误会自动流式传输到 Cloud 的[日志](https://laravel.com/cloud/docs/logs)页面。

Cloud 也会运行你的[计划任务](/go/docs/scheduling)，无需管理 cron 条目。按照 Cloud 的[计划任务指南](https://laravel.com/cloud/docs/scheduled-tasks)所示，在环境 App 集群上打开 **Scheduler** 开关，Cloud 就会每分钟运行一次 `schedule:run`。当你的环境运行多个实例时，请用 [`OnOneRunner`](/go/docs/scheduling#running-on-one-runner) 标记那些只应运行一次的任务，并把 `CACHE_STORE` 设为一个所有实例共享的存储，例如 `database`。

要部署你的第一个应用，请[开始使用 Laravel Cloud](https://laravel.com/cloud)。
