# 功能开关

- [简介](#introduction)
- [配置](#configuration)
    - [features 表](#the-features-table)
- [定义功能](#defining-features)
    - [列出你的功能](#listing-your-features)
    - [存储名称](#stored-names)
    - [查询、服务与配置](#services-and-config)
- [丰富值](#rich-values)
- [检查功能](#checking-features)
    - [用户](#users)
    - [团队与其他作用域](#teams-and-other-scopes)
    - [访客](#guests)
    - [应用级功能](#application-wide-features)
    - [中间件](#middleware)
    - [与页面共享功能](#sharing-features-with-pages)
    - [预加载](#eager-loading)
- [前置钩子](#before-hooks)
- [更新值](#updating-values)
    - [一次更新所有作用域](#every-scope-at-once)
    - [清除功能](#purging-features)
- [按名称访问功能](#features-by-name)
- [自定义功能存储](#feature-stores-of-your-own)
- [测试](#testing)

<a name="introduction"></a>
## 简介

功能开关让你逐步推出新功能，而无需在每一步都部署。你可以先为你的员工开启一个新 API，再扩展到每一百个客户中的一个，最终为所有人开启。你也可以运行 A/B 实验，例如为每个用户显示「立即购买」按钮三种颜色中的一种，并保留销量最好的颜色。

在 Laravel 中，功能是一个 Go 函数，它决定该功能对某个用户、某个团队或整个应用的初始值。Laravel 会存储该值，因此用户在此后的每个请求中都会得到相同的答案，直到你更改或忘记它。`feature` 包定义你的功能，并用你传给它的上下文（例如处理器中的请求）来检查它们。

<a name="configuration"></a>
## 配置

默认情况下，Laravel 把功能值存储在数据库中，因此每个服务器对每个用户的值保持一致，并且存储的值能在部署后保留。用以下环境变量配置 Laravel 存储功能值的位置：

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `FEATURE_STORE` | `database` | `database`、`memory`，或某个[扩展包](/go/docs/packages#what-a-package-can-add)添加的存储名称。 |
| `DB_FEATURE_CONNECTION` | 默认数据库 | `database` 存储的连接，取值为 [`cfg.Database.Connections`](/go/docs/database#using-more-than-one-database) 之一。 |
| `DB_FEATURE_TABLE` | `features` | `database` 存储使用的表。 |

`memory` 存储把值保存在每个进程的内存中，进程停止时就会丢失。它适用于本地开发和测试，当应用没有数据库（即未设置 `DATABASE_URL`）时，Laravel 会自动使用它。

<a name="the-features-table"></a>
### features 表

`database` 存储把值保存在 `features` 表中。在检查第一个功能之前，请创建一个调用 `feature.CreateTable(ctx)` 的[迁移](/go/docs/migrations)，并把它列在 [`migrations.All`](/go/docs/migrations#registering-migrations) 中：

```go
// database/migrations/2026_01_01_000000_create_features_table.go
package migrations

import (
	"context"

	"go.laravel.com/feature"
)

func createFeaturesTable(ctx context.Context) error {
	return feature.CreateTable(ctx)
}
```

然后运行你的迁移：

```shell
laravel migrate
```

`feature.CreateTable` 创建 `features` 表（或由 `DB_FEATURE_TABLE` 配置的表），并在 `name` 和 `scope` 上建立唯一索引，这样并发的首次检查会就一个存储值达成一致。

<a name="defining-features"></a>
## 定义功能

要定义一个功能，请用功能名称和它的函数调用 `feature.Define`，并把结果保存在 `features` 包中的包级变量里。该函数接收一个上下文和它要为其做决定的作用域（通常是你的 `*models.User`），并返回该功能是否启用。例如，如果你的 `User` 模型有一个 `IsStaff` 字段，这个功能会为员工以及每一百个其他用户中的一个启用一个新 API：

```go
// features/features.go
package features

import (
	"context"

	"go.laravel.com/feature"
	"go.laravel.com/lottery"

	"app/models"
)

var NewAPI = feature.Define("new_api", func(ctx context.Context, user *models.User) (bool, error) {
	return user.IsStaff || lottery.Odds(1, 100).Draw(ctx), nil
})
```

该函数会为每个用户运行一次，时机是该用户第一次检查该功能时，Laravel 会存储它返回的内容。之后的检查会读取存储的值，不再运行该函数，因此每个用户只进行一次[抽奖](/go/docs/lottery)，并保留其结果。

<a name="listing-your-features"></a>
### 列出你的功能

Laravel 需要知道应用定义的每一个功能，因此请在 `Options.Features` 中列出每一个。Laravel 使用该列表来检查没有两个功能同名、把每个功能[共享](#sharing-features-with-pages)给页面，以及在[清除](#purging-features)已移除的功能时保留列表中功能的值。请把列表放在 `features.All` 中，与你的功能放在一起，并在 `bootstrap/app.go` 中把它传给 `Options.Features`：

```go
// features/features.go
var All = []feature.Definition{NewAPI, PurchaseButton, BillingV2}
```

```go
// bootstrap/app.go
return laravel.Options{
	// ...
	Features: features.All,
}
```

检查一个不在列表中的功能会触发 panic，并提示你添加它。[扩展包](/go/docs/packages#feature-flags)在注册时用 `app.Features` 添加自己的功能，因此你不需要自己列出扩展包的功能。

<a name="stored-names"></a>
### 存储名称

Laravel 把每个值存储在你传给 `feature.Define` 的名称下，而不是 Go 变量的名称下。重命名功能会让所有已存储在旧名称下的值成为孤儿，因此请在重命名变量时保留存储名称：

```go
var NewServersAPI = feature.Define(
	"new_api",
	func(ctx context.Context, user *models.User) (bool, error) {
		return user.IsStaff, nil
	},
)
```

名称可以是任何文本，因此你也可以给功能起一个在页面或管理后台中读起来很自然的名称，例如 `purchase-button`。

<a name="services-and-config"></a>
### 查询、服务与配置

功能的函数接收检查时的上下文，因此它可以在做决定之前查询数据库或调用另一个服务。例如，这个功能为至少发表过十篇文章的作者启用一个新编辑器：

```go
// features/features.go
package features

import (
	"context"

	"go.laravel.com/feature"
	"go.laravel.com/model"

	"app/models"
)

var NewEditor = feature.Define("new_editor", func(ctx context.Context, user *models.User) (bool, error) {
	published, err := model.Query[models.Post]().
		Where("user_id", "=", user.ID).
		WhereNotNull("published_at").
		Count(ctx)
	if err != nil {
		return false, err
	}

	return published >= 10, nil
})
```

如果函数返回错误，检查会以该错误失败，不会存储任何内容，而下一次检查会再次运行该函数。

上下文还携带应用，因此函数可以用 `services.From(ctx)` 访问应用的[服务](/go/docs/services)，用 `config.From(ctx)` 访问它的配置。该函数只在一个作用域的第一次检查时运行，因此之后修改配置不会改变已经存储的值。

<a name="rich-values"></a>
## 丰富值

并非每个功能都只有开或关。对于有多个变体的实验，例如测试「立即购买」按钮的三种颜色，请从函数返回变体，类型可以是 `encoding/json` 能编码的任何类型。该类型的零值，例如 `""` 或 nil 指针，表示功能未启用：

```go
// features/features.go
type ButtonColor string

const (
	BlueSapphire ButtonColor = "blue-sapphire"
	SeafoamGreen ButtonColor = "seafoam-green"
	TartOrange   ButtonColor = "tart-orange"
)

var PurchaseButton = feature.Define(
	"purchase-button",
	func(ctx context.Context, user *models.User) (ButtonColor, error) {
		colors := []ButtonColor{BlueSapphire, SeafoamGreen, TartOrange}

		return colors[user.ID%3], nil
	},
)
```

Laravel 把丰富值存储为 JSON，例如 `"seafoam-green"`。如果存储的值无法再解码为功能的类型，例如在你把类型从字符串改为结构体之后，Laravel 会再次运行函数并存储新的结果。

<a name="checking-features"></a>
## 检查功能

每次检查都指定一个功能和一个作用域，作用域是该功能要为其做决定的用户、团队或其他值。要检查一个功能，请把作用域传给 `feature.For`，然后用请求或其他上下文调用 `Active` 或 `Value`。

<a name="users"></a>
### 用户

功能通过调用作用域的 `FeatureScope` 方法来检查该作用域，该方法返回 Laravel 存储该作用域的值时使用的键。请在 `models/user.go` 中给 `User` 模型一个用 `feature.KeyOf` 构建的 `FeatureScope` 方法：

```go
// models/user.go
func (u *User) FeatureScope() string {
	return feature.KeyOf("User", u.ID)
}
```

在处理器中，把 `r.User` 返回的已登录用户传给 `feature.For`，并调用 `Active`：

```go
package servers

import (
	"go.laravel.com/feature"
	"go.laravel.com/web"

	"app/features"
	"app/handlers/servers/v1"
	"app/handlers/servers/v2"
	"app/models"
)

func Index(r *web.Request) *web.Response {
	user := r.User[models.User]()
	active, err := feature.For(user).Active(r, features.NewAPI)
	if err != nil {
		return web.Fail(err)
	}
	if active {
		return v2.Index(r)
	}

	return v1.Index(r)
}
```

使用 `Value` 获取函数返回的有类型值，无论是 `bool` 还是[丰富值](#rich-values)：

```go
color, err := feature.For(user).Value(r, features.PurchaseButton)
if err != nil {
	return web.Fail(err)
}

if color == "" {
	// Don't show the button...
} else {
	// Show the button in this color...
}
```

Laravel 会在请求剩余时间内把每个值保存在内存中，因此为一个用户多次检查同一个功能只会读取一次存储。下一个请求会再次从存储读取。[命令](/go/docs/console)或[排队任务](/go/docs/queues)用它收到的 `ctx` 检查功能，命令的每次运行和任务的每次尝试都会再次读取存储。

<a name="teams-and-other-scopes"></a>
### 团队与其他作用域

要把功能限定到整个团队，例如一个新的账单页面，团队中的每个成员都应该一起看到它，请同样给 `Team` 模型一个 `FeatureScope` 方法：

```go
// models/team.go
func (t *Team) FeatureScope() string {
	return feature.KeyOf("Team", t.ID)
}
```

请给 `feature.KeyOf` 传入一个永不改变的简短类别，例如 `"Team"`。改变类别会让已经为你的团队存储的每个值成为孤儿。

团队功能的函数接收 `*models.Team`。例如，这个功能为拥有 50 个席位或以上的团队以及每一百个较小团队中的一个启用新的账单页面：

```go
var BillingV2 = feature.Define("billing_v2", func(ctx context.Context, team *models.Team) (bool, error) {
	return team.Seats >= 50 || lottery.Odds(1, 100).Draw(ctx), nil
})
```

然后为你已加载的团队检查该功能：

```go
active, err := feature.For(team).Active(r, features.BillingV2)
if err != nil {
	return web.Fail(err)
}
if active {
	return web.Redirect("/billing/v2")
}
```

每个功能都按其作用域进行类型化，因此为用户检查团队功能无法通过编译。

<a name="guests"></a>
### 访客

当没有人登录时，`r.User` 返回 nil 用户，因此上面的处理器在访客可以查看的页面上也能工作。对于 nil 用户，功能是未启用的，Laravel 不会运行该功能的函数。要同时为访客决定功能，请在定义功能的地方调用 `ForGuests`。Laravel 随后会为访客用 nil 用户运行该函数，并且所有访客共享一个存储值：

```go
var HolidayBanner = feature.Define(
	"holiday_banner",
	func(ctx context.Context, user *models.User) (bool, error) {
		return user == nil || !user.IsStaff, nil
	},
).ForGuests()
```

<a name="application-wide-features"></a>
### 应用级功能

当一个功能对所有人只有一个值时，例如宣布计划维护的横幅，请用一个接收 `feature.Global`（代替作用域）的函数来定义它：

```go
var MaintenanceBanner = feature.Define(
	"maintenance_banner",
	func(ctx context.Context, _ feature.Global) (bool, error) {
		return false, nil
	},
)
```

使用 `feature` 包中不带作用域的顶层函数来检查并更新应用级功能：

```go
active, err := feature.Active(r, features.MaintenanceBanner)
if err != nil {
	return web.Fail(err)
}

if active {
	// Show the banner...
}
```

<a name="middleware"></a>
### 中间件

要把路由限制给拥有某个功能的用户，请在路由文件中附加 `middleware.RequireFeature`。对于用户作用域的功能，它会自动从请求中读取已登录用户；对于 `feature.Global` 功能，它会检查全局作用域。当功能未启用时，Laravel 会以 `400 Bad Request` 响应：

```go
package routes

import (
	"go.laravel.com/config"
	"go.laravel.com/middleware"
	"go.laravel.com/routing"

	"app/features"
	"app/handlers/servers"
)

func API(route *routing.Router, cfg *config.Config) {
	route.Middleware(middleware.RequireFeature(features.NewAPI)).
		Get("/servers", servers.Index)
}
```

要要求多个功能，请为每个功能附加一个 `RequireFeature`。要在功能未启用时返回不同的响应，例如重定向到升级页面，请把一个处理器传给 `Otherwise`，它会代替路由的处理器运行：

```go
route.Middleware(
	middleware.RequireFeature(features.NewAPI).Otherwise(func(r *web.Request) *web.Response {
		return web.Redirect("/upgrade")
	}),
).Get("/servers", servers.Index)
```

对于自定义作用域，例如团队，请把 `For` 与一个从请求解析作用域的函数链式调用：

```go
route.Middleware(
	middleware.RequireFeature(features.BillingV2).For(func(r *web.Request) (*models.Team, error) {
		team, err := model.FromRoute[models.Team](r, "team")

		return &team, err
	}),
).Get("/teams/{team}/billing", billing.Show)
```

<a name="sharing-features-with-pages"></a>
### 与页面共享功能

你的页面经常需要功能值来显示或隐藏界面的一部分，例如一个链接或按钮的颜色。`All` 返回该作用域类型的每个功能的值，以存储名称为键。未启用的功能是 `false`，丰富值是变体本身，例如 `"seafoam-green"`，因此该映射会编码为页面可以读取的 JSON：

```json
{ "new_api": true, "purchase-button": "seafoam-green", "holiday_banner": false }
```

如果你的应用使用 [Inertia](/go/docs/inertia)，请把该映射添加到 `bootstrap/app.go` 中 `share` 函数返回的 props 中，这样每个页面都会收到它：

```go
// bootstrap/app.go
func share(r *web.Request) (inertia.Props, error) {
	user := models.CurrentUser(r)

	flags, err := feature.For(user).All(r)
	if err != nil {
		return nil, err
	}

	return inertia.Props{
		"name":      config.From(r).App.Name,
		"auth.user": user,
		"features":  flags,
	}, nil
}
```

来自 `feature.For(user).All` 的映射不包含应用级功能。如果你的页面也需要它们，请添加 `feature.All(r)` 返回的映射。

如果你的页面是[视图](/go/docs/views)，每个视图都有一个内置的 `feature` 函数，它按存储名称为已登录用户检查功能，对于应用级功能则在全局检查。未启用的功能返回其类型的零值（例如 `false` 或 `""`），丰富值返回该值本身，而没有任何功能使用的名称会让渲染失败：

```html
{{if feature "new_api"}}
	<a href="/api/docs">Try the new API</a>
{{end}}

{{if eq (feature "purchase-button") "tart-orange"}}
	<button class="bg-orange-500">Buy now</button>
{{end}}
```

对于作用域为其他模型（例如团队）的功能，或在没有已登录用户的邮件视图中，请把作用域作为第二个参数传入：

```html
{{if feature "billing_v2" .Team}}
	<a href="/billing">Manage billing</a>
{{end}}
```

> [!WARNING]
> 隐藏链接或按钮并不能保护其背后的路由。请始终在路由的处理器中也检查该功能，或用 [`RequireFeature`](#middleware) 保护该路由。

<a name="eager-loading"></a>
### 预加载

当你渲染一个作用域列表，例如一个团队表格，并为每个作用域检查功能时，Laravel 会为每个团队查询一次存储。要在一次查询中读取每个团队的值，请在循环之前用这些团队调用 `feature.Load`：

```go
if err := feature.Load(r, features.BillingV2, teams...); err != nil {
	return web.Fail(err)
}

for _, team := range teams {
	billing, err := feature.For(team).Active(r, features.BillingV2)
	if err != nil {
		return web.Fail(err)
	}

	// ...
}
```

<a name="before-hooks"></a>
## 前置钩子

有时你需要临时覆盖某个功能，同时又不丢失它已存储的值。例如，你可能在推出一半时发现新结账流程有一个 bug，想在你修复期间对除员工以外的所有人隐藏结账流程。前置钩子在每次检查时、Laravel 读取存储值之前运行，因此它可以在不改变已存储内容的情况下决定检查结果。用 `Before` 为功能添加一个前置钩子。在这个例子中，只有当 `.env` 文件中的 `CHECKOUT_PAUSED` 为 `true` 时，员工才能看到新的结账流程：

```go
// features/features.go
var NewCheckout = feature.Define(
	"new_checkout",
	func(ctx context.Context, user *models.User) (bool, error) {
		return lottery.Odds(1, 10).Draw(ctx), nil
	},
).Before(func(ctx context.Context, user *models.User) (bool, bool) {
	if os.Getenv("CHECKOUT_PAUSED") != "true" {
		return false, false
	}

	return user.IsStaff, true
})
```

钩子返回一个值以及该值是否决定检查结果。当它报告 `true` 时，检查返回钩子的值，而存储保留它原有的值。当它报告 `false` 时，由存储的值决定，因此一旦你取消设置 `CHECKOUT_PAUSED`，每个用户都会拿回自己存储的值。Laravel 在应用启动时把 `.env` 读入进程环境，因此 `os.Getenv` 能看到其中的变量。

<a name="updating-values"></a>
## 更新值

你可以自己更新某个作用域的存储值，例如从处理器、命令或任务中给某个客户提前访问新 API 的权限：

```go
flags := feature.For(user)

err := flags.Activate(r, features.NewAPI)
err = flags.ActivateWith(r, features.PurchaseButton, features.TartOrange)
err = flags.Deactivate(r, features.NewAPI)
err = flags.Forget(r, features.PurchaseButton)
```

对返回 `bool` 的功能使用 `Activate`，对带有丰富值的功能使用 `ActivateWith`。`Forget` 删除存储的值，因此下一次检查会再次运行函数。对于应用级功能，请调用 `feature` 包中同名的函数，例如 `feature.Deactivate(r, features.MaintenanceBanner)`。

<a name="every-scope-at-once"></a>
### 一次更新所有作用域

一旦某个功能对所有人都准备就绪，或某个实验有了赢家，请调用 `feature.ForEveryone` 一次性更新该功能的所有存储值：

```go
err := feature.ForEveryone().Activate(r, features.NewAPI)

err = feature.ForEveryone().ActivateWith(r, features.PurchaseButton, features.SeafoamGreen)
```

`Activate`、`ActivateWith` 和 `Deactivate` 只更改已经存储的值。尚未被检查过的用户仍会在第一次检查时得到函数的结果，因此完成推出时也要更新函数。`Forget` 删除该功能的所有存储值，因此每个作用域都会在下一次检查时重新运行函数。

<a name="purging-features"></a>
### 清除功能

`feature:purge` 命令删除你指定的功能的存储值。清除代码中仍在定义的功能，会让每个作用域在下一次检查时重新运行它的函数；而清除已移除的功能，则会清理它留下的值：

```shell
laravel feature:purge new_api purchase-button
```

不带名称运行 `feature:purge` 会清除所有已存储的功能，因此每个功能都会被重新决定。要保留某些功能，请为每个保留的功能传入一次 `--except`。你也可以传入 `--except-defined`，例如在部署期间，只清除不再位于 `Options.Features` 中的功能：

```shell
laravel feature:purge --except-defined
```

<a name="features-by-name"></a>
## 按名称访问功能

管理后台或 API 收到的是文本形式的功能名称，而不是你的 Go 变量。调用 `feature.Find` 按存储名称查找功能。它把功能作为 `feature.Definition` 返回，当应用没有定义该名称的功能时报告 `false`。`ValueOf` 和 `Set` 接收 `Definition` 并处理无类型的值，例如来自请求的 JSON。

例如，这个处理器在 `PUT /admin/users/{user}/features` 上为某个用户设置功能。请保护该路由，使只有管理员才能访问它，如[授权](/go/docs/authorization)指南所述：

```go
package admin

import (
	"net/http"

	"go.laravel.com/feature"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
)

func UpdateFeature(r *web.Request) *web.Response {
	type featureInput struct {
		Name  string `json:"name"`
		Value any    `json:"value"`
	}
	input, err := r.Bind[featureInput]()
	if err != nil {
		return web.Fail(err)
	}

	flag, ok := feature.Find(r, input.Name)
	if !ok {
		return web.Abort(http.StatusNotFound)
	}

	user, err := model.FromRoute[models.User](r, "user")
	if err != nil {
		return web.Fail(err)
	}

	if err := feature.For(&user).Set(r, flag, input.Value); err != nil {
		return web.Fail(err)
	}

	return web.NoContent()
}
```

值必须与功能类型编码后的形式一致，例如 `features.SeafoamGreen` 对应 `"seafoam-green"`，而 `false` 或 `null` 会停用该功能。当值与功能的类型不匹配时，Laravel 会返回一个指出该功能名称的 `422`，并且不存储任何内容。要列出应用定义的每个功能，请调用 `feature.Defined(r)`。

<a name="feature-stores-of-your-own"></a>
## 自定义功能存储

要把功能值保存在另一个后端中，例如 Redis 或外部功能开关服务，请实现 `feature.Store` 接口。每个值都是某个功能针对某个作用域的 JSON，以功能名称和作用域键为键，因此你的存储只需保存这些字节并原样返回：

```go
type Store interface {
	Get(ctx context.Context, features, scopes []string) (map[feature.Pair][]byte, error)
	Add(ctx context.Context, feature, scope string, value []byte) ([]byte, error)
	Set(ctx context.Context, feature, scope string, value []byte) error
	UpdateAll(ctx context.Context, feature string, value []byte) error
	Forget(ctx context.Context, feature, scope string) error
	Purge(ctx context.Context, features ...string) error
	Names(ctx context.Context) ([]string, error)
}
```

每个方法的文档注释说明了该方法必须做什么。`Add` 必须在一个原子步骤中完成检查和存储，例如使用忽略唯一键冲突的插入，这样并发的首次检查会就一个值达成一致。

在 `bootstrap/app.go` 的 `Register` 选项中按名称注册存储。在这个例子中，`stores` 是你自己的一个包，其中包含 Redis 存储：

```go
return laravel.Options{
	// ...

	Features: features.All,
	Register: func(app *laravel.Registrar) error {
		app.FeatureStore("redis", stores.NewRedisFeatureStore(
			app.Env().String("REDIS_ADDR", "127.0.0.1:6379"),
		))

		return nil
	},
}
```

然后在 `.env` 中用 `FEATURE_STORE=redis` 选择该存储。由于 `FEATURE_STORE` 决定使用哪个存储，你的测试仍会使用为你选定的 `memory` 存储。扩展包在其 `Register` 方法中用 `app.FeatureStore` 以同样的方式注册存储。要了解更多，请查阅扩展包指南中关于[扩展包可以添加什么](/go/docs/packages#what-a-package-can-add)的一节。

<a name="testing"></a>
## 测试

测试使用 `memory` 存储，并且每个测试构建自己的应用，因此每个测试都从空存储开始，不需要 features 表。

要在测试剩余时间内固定某个功能对每个作用域的值，请用客户端的上下文调用 `feature.Fake`：

```go
package feature_test

import (
	"testing"

	"go.laravel.com/feature"

	"app/features"
	"app/tests"
)

func TestTheNewAPIListsServers(t *testing.T) {
	client := tests.New(t)
	feature.Fake(client.Context(), features.NewAPI, true)
	feature.Fake(client.Context(), features.PurchaseButton, features.TartOrange)

	client.Get("/api/servers").AssertOK()
}
```

要在测试中途更改值，请再次调用 `feature.Fake`。要为每个作用域返回不同的值，请调用 `feature.FakeUsing`，并传入一个接收功能作用域（例如 `*models.User`）并返回该作用域值的函数：

```go
feature.FakeUsing(client.Context(), features.NewAPI, func(user *models.User) bool {
	return user.ID == 1
})
```

对于会进行[抽奖](/go/docs/lottery#testing)的功能，你也可以用 `laraveltest.Lottery(lottery.AlwaysWin)` 或 `laraveltest.Lottery(lottery.AlwaysLose)` 构建客户端。在特定功能很重要的 HTTP 测试中，优先使用 `feature.Fake` 而不是 `lottery.Fix`，因为会话中间件可能会在你的处理器运行之前用掉固定的抽奖次数。
