# 抽签

- [简介](#introduction)
- [抽取](#drawing)
    - [会话清理概率](#session-cleanup-odds)
- [测试](#testing)

<a name="introduction"></a>
## 简介

有时你希望代码只在一小部分请求中运行，比如为 100 个请求中的 1 个记录额外诊断信息，或向 20 位访客中的 1 位展示反馈问卷。抽签根据你指定的概率决定某个动作是否运行。Laravel 内部也用抽签在每 100 个请求中的 2 个里清理过期的[会话](/go/docs/session#the-database-session-table)。

<a name="drawing"></a>
## 抽取

用 `lottery.Odds(wins, outOf)` 定义抽签，然后调用 `Draw`，抽中时返回 `true`。`Draw` 接收一个上下文，例如请求 `r`，这样测试才能决定抽取的结果。你可以在应用的任何地方抽取，比如处理器或中间件中。例如，下面这个仪表盘处理器每 20 次访问展示一次问卷：

```go
package dashboard

import (
	"go.laravel.com/inertia"
	"go.laravel.com/lottery"
	"go.laravel.com/web"
)

func Show(r *web.Request) *web.Response {
	return inertia.Render("Dashboard", inertia.Props{
		"survey": lottery.Odds(1, 20).Draw(r),
	})
}
```

每次调用 `Draw` 都是一次新的抽取，因此同一个用户可能在某些访问中看到问卷，在另一些访问中看不到。如果希望每个用户只抽取一次并保留结果，比如向十分之一的用户逐步推出新功能，请改为在[功能开关](/go/docs/feature-flags#defining-features)中抽取。Laravel 会为每个用户保存开关的结果。

<a name="session-cleanup-odds"></a>
### 会话清理概率

默认的 2/100 概率适合大多数应用。如果你希望 Laravel 更频繁或更少地清理过期会话，请在 `bootstrap/app.go` 中应用的 [`configure` 函数](/go/docs/configuration#changing-laravels-configuration)里设置 `cfg.Session.Lottery`：

```go
func configure(cfg *config.Config, env *config.Env) {
	cfg.Session.Lottery = lottery.Odds(1, 50)
}
```

<a name="testing"></a>
## 测试

随机结果会让测试变得不稳定，因此你可以在测试中决定每次抽取的结果。在构建测试客户端时传入 `laraveltest.Lottery`。下面这个测试让每次抽取都命中，所以仪表盘总会请求反馈：

```go
package feature_test

import (
	"testing"

	"go.laravel.com/laraveltest"
	"go.laravel.com/lottery"

	"app/database/factories"
	"app/tests"
)

func TestTheDashboardAsksForFeedback(t *testing.T) {
	client := tests.New(t, laraveltest.Lottery(lottery.AlwaysWin))
	user := client.Create(factories.User)

	client.ActingAs(&user).
		Get("/dashboard").
		AssertInertia("Dashboard").
		AssertProp("survey", true)
}
```

`laraveltest.Lottery` 接受以下结果之一，它们决定测试应用中每次抽取的结果，包括会话清理的抽取以及功能开关中的抽取：

```go
// Every draw wins, whatever its odds...
laraveltest.Lottery(lottery.AlwaysWin)

// Every draw loses, whatever its odds...
laraveltest.Lottery(lottery.AlwaysLose)

// The next draw wins, then one loses, then draws are random again...
laraveltest.Lottery(lottery.Fix(true, false))
```

每个测试都会构建自己的应用，因此把一个测试设为 `AlwaysWin` 永远不会影响并行运行的其他测试中的抽取。

`lottery.Fix` 按整个应用中抽取发生的顺序，向它们提供预先确定的结果。在 HTTP 测试中，会话中间件可能在你的处理器运行之前为清理而抽取，而[与页面共享功能](/go/docs/feature-flags#sharing-features-with-pages)的 `share` 函数也可能抽取。要可靠地控制处理器的抽取，请使用 `AlwaysWin` 或 `AlwaysLose`，或者用 [`feature.Fake`](/go/docs/feature-flags#testing) 固定某个功能开关。
