# 服务

- [简介](#introduction)
- [构建你的服务](#building-your-services)
    - [依赖其他服务](#depending-on-other-services)
    - [接口与具体类型](#interfaces-and-concrete-types)
    - [可复用的 HTTP 客户端](#reusable-http-clients)
- [使用服务](#using-services)
    - [在处理器和中间件中](#in-handlers-and-middleware)
    - [在任务、命令和领域包中](#in-jobs-commands-and-domain-packages)
- [随着应用成长组织服务](#organizing-services-as-your-application-grows)
    - [`Services` 上应该放什么](#what-belongs-on-services)
    - [避免导入循环](#avoiding-import-cycles)
- [共享状态与并发](#shared-state-and-concurrency)
- [使用服务进行测试](#testing-with-services)

<a name="introduction"></a>
## 简介

大多数应用都依赖一些在启动时构建一次、并在众多处理器和任务之间共享的对象，例如支付服务商的客户端、搜索客户端或地理编码器。在每个请求上构建客户端会浪费连接并重复查询环境，而把每个依赖沿着路由文件、任务结构体和辅助函数逐层传递，又会让每个签名都变得臃肿。

应用可以通过 `services/services.go` 中的 `services` 包来解决这个问题。它定义了一个 `Services` 结构体来存放应用共享的依赖，一个 `New` 函数在启动时根据环境构建它们，以及一个 `From` 函数，从任意请求或[上下文](/go/docs/context)中把它们读回来：

```go
// services/services.go
package services

import (
	"context"

	laravel "go.laravel.com"
	"go.laravel.com/config"
)

type Services struct{}

func New(env *config.Env, app *laravel.App) Services {
	return Services{}
}

func From(ctx context.Context) *Services {
	return laravel.ServicesOf[*Services](ctx)
}
```

在 `bootstrap/app.go` 中，`Services: laravel.BuildServices(services.New)` 把你的构造函数注册到应用。Laravel 在构建完自己的子系统（例如数据库、缓存、队列和链路追踪）之后调用一次 `services.New`，并把得到的 `*Services` 挂到应用上。由于你的服务位于应用上而不是包级全局变量中，每个测试都会构建自己独立的 `Services`，并且可以在不影响并行运行的其他测试的情况下替换字段。

Laravel 的内置子系统（数据库、缓存、邮件发送器、存储磁盘和队列）已经通过各自的包挂到上下文上，例如 `db.Table` 和 `mail.To`。你只需把应用自己的客户端、SDK 和自定义设置加入 `services.Services`。

<a name="building-your-services"></a>
## 构建你的服务

当应用需要与 Stripe 这类外部服务通信时，请把客户端写在自己的包中，例如 `billing`，并在 `services/services.go` 中装配它的实例。例如，下面这个 `billing` 包把你的支付服务商包装在一个 `Client` 类型之后：

```go
// billing/client.go
package billing

import (
	"context"
	"errors"
	"net/url"
	"strconv"

	"go.laravel.com/httpclient"
)

type Client struct {
	key      string
	currency string
}

func NewClient(key, currency string) *Client {
	return &Client{key: key, currency: currency}
}

func (c *Client) Charge(ctx context.Context, cents int64) error {
	if c.key == "" {
		return errors.New("billing: STRIPE_KEY is not set")
	}

	_, err := httpclient.Token(c.key).
		Form(url.Values{
			"amount":   {strconv.FormatInt(cents, 10)},
			"currency": {c.currency},
		}).
		EnsureSuccessful().
		Post(ctx, "https://api.stripe.com/v1/payment_intents")

	return err
}
```

接下来，给 `Services` 添加一个 `Billing` 字段，并在 `services.New` 中构建该客户端。Laravel 传入的 `*config.Env` 与它读取自身设置时使用的是同一个，因此你的变量在本机来自 `.env`，在生产环境来自进程环境：

```go
// services/services.go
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

如果某个环境变量持有无效的值，例如 `env.Int` 期望数字却读到了文本，Laravel 会在启动时停下并列出问题。要了解更多关于从 `env` 读取类型化变量的内容，请查看配置指南中[你自己的设置](/go/docs/configuration#your-own-settings)一节。

> [!NOTE]
> 请在 `services.New` 中为 `STRIPE_KEY` 这类机密信息提供空回退值，并在客户端实际被调用却没有密钥时返回错误。Laravel 会为每个控制台命令构建你的服务，因此在还没有 `.env` 文件的全新克隆中，如果 `services.New` 失败，`laravel key:generate` 这类命令就无法运行。

<a name="depending-on-other-services"></a>
### 依赖其他服务

当一个服务需要另一个服务时，请在 `services.New` 中先构建第一个依赖，再把它传入第二个服务的构造函数。例如，如果你的 `billing.Client` 需要一个 `tax.Calculator` 在扣款前计算销售税，请先构建 `taxCalculator`，再把它交给 `billing.NewClient`：

```go
// services/services.go
func New(env *config.Env, app *laravel.App) Services {
	taxCalculator := tax.NewCalculator(env.String("TAX_API_KEY", ""))

	billingClient := billing.NewClient(
		env.String("STRIPE_KEY", ""),
		env.String("BILLING_CURRENCY", "usd"),
		taxCalculator,
	)

	return Services{
		Tax:     taxCalculator,
		Billing: billingClient,
	}
}
```

显式传递依赖可以让依赖关系图在一个地方清晰可见，也让 Go 编译器在应用运行之前就能捕获缺失的参数。

<a name="interfaces-and-concrete-types"></a>
### 接口与具体类型

请先在 `Services` 上使用具体的指针类型，例如 `*billing.Client`。当你有多于一个实现，或者希望在测试中换入一个轻量的内存假实现而不启动 HTTP 测试服务器时，再考虑使用接口字段。

例如，`geo` 包可以在 Mapbox 实现旁边定义一个小巧的 `Geocoder` 接口：

```go
// geo/geocoder.go
package geo

import "context"

type Coordinates struct {
	Latitude  float64
	Longitude float64
}

type Geocoder interface {
	Locate(ctx context.Context, address string) (Coordinates, error)
}
```

在 `services/services.go` 中，把字段声明为 `geo.Geocoder` 接口，同时在 `New` 中装配生产实现：

```go
// services/services.go
type Services struct {
	Billing  *billing.Client
	Geocoder geo.Geocoder
}

func New(env *config.Env, app *laravel.App) Services {
	return Services{
		Billing: billing.NewClient(
			env.String("STRIPE_KEY", ""),
			env.String("BILLING_CURRENCY", "usd"),
		),
		Geocoder: geo.NewMapbox(env.String("MAPBOX_TOKEN", "")),
	}
}
```

<a name="reusable-http-clients"></a>
### 可复用的 HTTP 客户端

当某个集成只需要配置好的基础 URL、Bearer 令牌和超时时间时，你不需要自己的包装包。请直接在 `Services` 上存放一个可复用的 `*httpclient.Client` 模板：

```go
// services/services.go
type Services struct {
	GitHub *httpclient.Client
}

func New(env *config.Env, app *laravel.App) Services {
	return Services{
		GitHub: httpclient.BaseURL("https://api.github.com").
			Token(env.String("GITHUB_TOKEN", "")).
			AcceptJSON().
			EnsureSuccessful(),
	}
}
```

从 `httpclient.BaseURL` 开始构建的模板会让请求经过你传给 `Get` 或 `Post` 的上下文中的应用，因此 `httpclienttest` 在测试中仍然可以拦截它们。要了解更多，请查看 HTTP 客户端指南中[基础 URL 与可复用客户端](/go/docs/http-client#base-urls-and-reusable-clients)一节。

<a name="using-services"></a>
## 使用服务

<a name="in-handlers-and-middleware"></a>
### 在处理器和中间件中

在任意处理器或[中间件](/go/docs/middleware)中把请求 `r` 传给 `services.From`，即可读取应用的服务：

```go
// handlers/invoices/invoices.go
package invoices

import (
	"go.laravel.com/web"

	"app/services"
)

func Store(r *web.Request) *web.Response {
	if err := services.From(r).Billing.Charge(r, 2000); err != nil {
		return web.Fail(err)
	}

	return web.Back()
}
```

<a name="in-jobs-commands-and-domain-packages"></a>
### 在任务、命令和领域包中

在处理器之外，函数接收的是 `ctx context.Context` 而不是 `*web.Request`。请把这个 `ctx` 传给 `services.From(ctx)`，这样代码在队列任务、事件监听器、控制台命令、计划任务或处理器中都能工作。例如，下面这个队列任务使用同一个 `Billing` 客户端向发票扣款：

```go
// jobs/charge_invoice.go
package jobs

import (
	"context"

	"app/services"
)

type ChargeInvoice struct {
	AmountCents int64
}

func (j ChargeInvoice) Handle(ctx context.Context) error {
	return services.From(ctx).Billing.Charge(ctx, j.AmountCents)
}
```

已安装的 Laravel 扩展包会单独注册自己的服务，并暴露自己的 `From` 辅助函数，例如 `inspire.From(r)`。要了解更多关于编写带有自己服务的扩展包的内容，请查看扩展包开发指南中[服务](/go/docs/packages#services)一节。

<a name="organizing-services-as-your-application-grows"></a>
## 随着应用成长组织服务

在小型应用中，把一个小小的设置结构体或一个简短的辅助文件放进 `services` 目录完全没问题。随着应用成长，请让 `services` 包保持精简，使 `services/services.go` 专注于 `Services` 结构体、`New` 和 `From`，并把每个真正的集成或领域区域放进它自己的根级包中：

```text
bootstrap/
    app.go              # 注册 Services: laravel.BuildServices(services.New)
services/
    services.go         # 存放 Services、New 和 From
billing/
    client.go           # Stripe 客户端与类型
    middleware.go       # billing.Subscribed 中间件
search/
    client.go           # 搜索索引客户端
geo/
    geocoder.go         # Geocoder 接口
    mapbox.go           # Mapbox 实现
orders/
    place.go            # 领域函数，例如 orders.Place(ctx, ...)
handlers/
    orders/             # 调用 orders.Place(r, ...) 的 HTTP 处理器
jobs/
    charge_invoice.go   # 调用 services.From(ctx) 或 orders 的队列任务
```

`services/` 中的每个文件都属于同一个 Go 包（`package services`）。把十个集成放在一个目录里，会迫使你给每个类型和辅助函数加前缀（`StripeClient`、`StripeError`、`SearchClient`、`SearchError`），以免名称冲突。把每个集成放进自己的包则能让名称保持简洁（`billing.Client`、`search.Client`、`geo.Geocoder`），并让每个包把相关代码放在一起，例如把 `billing.Subscribed` 中间件放在 `billing.Client` 旁边。

<a name="what-belongs-on-services"></a>
### `Services` 上应该放什么

当一个值需要启动配置、外部 SDK 或连接池、可复用的 `httpclient.Client`，或进程内共享状态（例如带缓冲的指标写入器）时，请给 `services.Services` 添加一个字段。

无状态的领域逻辑不需要结构体，也不需要 `Services` 上的字段。与其创建一个零字段的 `OrderService` 结构体并在 `services.New` 中注册它，不如在 `orders` 这样的领域包中编写普通函数，让 `ctx context.Context` 作为第一个参数。这些函数可以直接查询数据库、分发事件并调用 `services.From(ctx)`：

```go
// orders/place.go
package orders

import (
	"context"

	"go.laravel.com/model"

	"app/models"
	"app/services"
)

func Place(ctx context.Context, userID int64, totalCents int64) (models.Order, error) {
	if err := services.From(ctx).Billing.Charge(ctx, totalCents); err != nil {
		return models.Order{}, err
	}

	order := models.Order{
		UserID:     userID,
		TotalCents: totalCents,
	}
	if err := model.Create(ctx, &order); err != nil {
		return models.Order{}, err
	}

	return order, nil
}
```

只作用于单个请求的值，例如已登录用户或当前租户，同样不应该放在 `Services` 上。请用 `r.User`（或从 `ctx` 中使用 `auth.User`）读取用户，或者按[添加你自己的值](/go/docs/context#adding-values-of-your-own)所述，把请求范围的值挂到请求的上下文上。

<a name="avoiding-import-cycles"></a>
### 避免导入循环

Go 禁止包之间的循环导入，因此应用的包遵循单向的依赖流向：

```text
bootstrap -> handlers, jobs, commands -> orders -> services -> billing, search, geo
```

- `bootstrap` 导入你的路由、处理器、任务、命令和 `services`。
- `handlers`、`jobs`、`commands`、`listeners` 以及 `orders` 这类领域包导入 `services` 以调用 `services.From(ctx)`。
- `services` 导入 `billing`、`search` 和 `geo` 这类集成包，以便 `services.New` 构建它们。

由于 `services` 导入了 `billing`，`billing` 包绝不能导入 `services`。如果 `billing` 需要另一个服务，请在 `billing.NewClient` 中把它作为参数接收，并从 `services.New` 传入，如[依赖其他服务](#depending-on-other-services)所示。让集成包独立于 `services` 也能让它们在单元测试中被直接测试。

<a name="shared-state-and-concurrency"></a>
## 共享状态与并发

每个 HTTP 请求、队列任务、监听器和控制台命令都共享 `services.New` 构建的同一个 `*services.Services` 实例。因此，你存放在 `Services` 上的每个服务都必须能安全地被多个 goroutine 同时调用。

绝不要把按请求变化的值（例如已登录用户或请求的语言区域）存进服务结构体的字段。请把请求相关的值作为方法参数传入，或从 `ctx` 参数中读取。如果某个服务持有可变的进程内状态，例如缓存映射或指标缓冲区，请用 `sync.Mutex` 或原子值保护该状态，并用 `go test -race ./...` 运行测试套件，尽早发现数据竞争。

<a name="testing-with-services"></a>
## 使用服务进行测试

每个调用 `tests.New(t)` 的测试都会构建自己的应用，并根据测试环境（`.env.testing` 或 `.env`，加上 `tests/tests.go` 中的覆盖项以及任何按测试传入的 `laraveltest.Env`）创建一个全新的 `*services.Services` 实例。由于测试之间不共享服务，你在功能测试中有三种干净的方式来控制外部依赖：

1. **提供测试环境变量。** 当测试需要 `services.New` 读取特定设置时，把 `laraveltest.Env` 传给 `tests.New`，例如 `laraveltest.Env(map[string]string{"BILLING_CURRENCY": "eur"})`。
2. **替换 `services.From(client.Context())` 上的字段。** 在发送请求之前，把一个假实现或指向 `httptest.Server` 的客户端直接赋给测试应用的 `Services` 结构体，例如 `services.From(client.Context()).Geocoder = &fakeGeocoder{}`。测试结束时无需恢复任何东西。
3. **用 `httpclienttest` 伪造 HTTP 请求。** 如果某个服务通过 Laravel 的 `httpclient` 包发送请求，可以用 `httpclienttest.New(t, client)` 伪造发出的 HTTP 调用，完全不需要替换该服务。

要查看在测试中替换服务和伪造 HTTP 响应的完整示例，请查看测试指南中[替换依赖](/go/docs/testing#replacing-dependencies)一节以及 HTTP 客户端指南中[测试](/go/docs/http-client#testing)一节。
