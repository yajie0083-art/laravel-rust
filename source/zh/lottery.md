# 抽签

- [简介](#introduction)
- [抽取](#drawing)
- [测试](#testing)

<a name="introduction"></a>
## 简介

有时你希望代码只在一小部分请求中运行，比如每 100 个请求记录一次额外的诊断信息，或每 20 位访客展示一次反馈问卷。`Lottery` 根据你指定的概率决定某个动作是否运行。Laravel 内部也用抽签在每 100 个请求中的 2 个里清理过期的[会话](/rust/docs/session#the-database-session-table)。

<a name="drawing"></a>
## 抽取

用 `Lottery::odds(wins, out_of)` 定义抽签，然后调用 `draw()`，抽中时返回 `true`。你可以在应用的任何地方抽取，比如处理器或中间件中。例如，下面这个仪表盘处理器每 20 次访问展示一次问卷：

```rust
use laravel::inertia::{self, Page, props};
use laravel::lottery::Lottery;

pub async fn show(user: User) -> Page {
    let survey = Lottery::odds(1, 20).draw();

    inertia::render("Dashboard", props! { user, survey })
}
```

每次调用 `draw` 都是一次新的抽取，因此同一个用户可能在某些访问中看到问卷，在另一些访问中看不到。如果希望每个用户只抽取一次并保留结果，比如向十分之一的用户逐步推出新功能，请改为在[功能开关](/rust/docs/feature-flags#defining-features)中抽取。Laravel 会为每个用户保存开关的结果。

<a name="testing"></a>
## 测试

随机结果会让测试变得不稳定，因此你可以在测试中决定每次抽取的结果。下面这个测试让每次抽取都命中，所以仪表盘总会请求反馈：

```rust
use laravel::lottery::Lottery;
use laravel::model::create;
use laravel::testing::prelude::*;

#[laravel::test]
async fn the_dashboard_asks_for_feedback(app: Application) -> laravel::Result<()> {
    let user = create!(User {
        name: "Taylor",
        email: "taylor@laravel.com",
        password: "password",
    })
    .await?;

    Lottery::always_win();

    app.get("/dashboard")
        .acting_as(&user)
        .await
        .assert_inertia()
        .equals("survey", true);

    Ok(())
}
```

这些函数会决定测试应用中每次抽取的结果，包括会话清理的抽取以及功能开关中的抽取：

```rust
// 每次抽取都命中，无论概率如何……
Lottery::always_win();

// 每次抽取都落空，无论概率如何……
Lottery::always_lose();

// 下一次抽取命中，然后一次落空，之后恢复随机……
Lottery::fix([true, false]);

// 抽取恢复随机……
Lottery::determine_results_normally();
```

每个测试都在独立的应用中运行，因此在一个测试中调用 `always_win` 永远不会影响并行运行的其他测试中的抽取。

`Lottery::fix` 按整个应用中抽取发生的顺序，向它们提供预先确定的结果。在 HTTP 测试中，会话中间件会在你的处理器运行之前为清理而抽取，像 [`ShareFeatures`](/rust/docs/feature-flags#sharing-features-with-pages) 这样的中间件也可能抽取。要可靠地控制处理器的抽取，请使用 `always_win` 或 `always_lose`，或者用 [`feature::fake`](/rust/docs/feature-flags#testing) 固定某个功能开关。
