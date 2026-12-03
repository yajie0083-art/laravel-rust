# 速率限制

- [简介](#introduction)
    - [缓存配置](#cache-configuration)
- [路由限流](#throttling-routes)
    - [请求如何计数](#how-requests-are-counted)
    - [多个限制](#several-limits)
    - [所有客户端共用一个限制](#one-limit-for-every-client)
    - [为每个请求选择限制](#choosing-a-limit-for-each-request)
    - [响应](#responses)
- [为自己的代码限流](#limiting-your-own-code)
    - [只统计部分尝试](#counting-only-some-attempts)
    - [在请求之外](#outside-a-request)
- [测试](#testing)

<a name="introduction"></a>
## 简介

速率限制让你可以限制某个操作在给定时间窗口内发生的次数。例如，你可以允许每个用户每分钟发布 60 条消息。一旦用户超出这个限制，Laravel 就会用 `429 Too Many Requests` 响应拒绝后续请求。

速率限制还能帮助应用抵御暴力破解登录，避免高流量的 API 客户端拖慢其他用户的性能，并让后台任务保持在第三方 API 的配额之内。

<a name="cache-configuration"></a>
### 缓存配置

Laravel 在默认的[缓存存储](/rust/docs/cache)中记录速率限制的尝试次数。memory、database 和 Redis 存储都支持速率限制。由于 memory 存储只存在于单个进程内，并且会在重启时重置，因此只应在本地开发和测试中使用。在生产环境中，请使用 database 或 Redis 存储，这样速率限制的计数器才能跨部署保留，并在所有应用服务器之间共享。

<a name="throttling-routes"></a>
## 路由限流

要限制客户端访问某个路由的频率，请在路由文件中附加 `Throttle` 中间件。例如，下面这个路由允许每个客户端每分钟最多发送 60 条消息：

```rust
use laravel::http::middleware::Throttle;

pub fn routes(route: &mut Router) {
    route
        .post("/messages", messages::store)
        .middleware(Throttle::per_minute(60));
}
```

除了 `per_minute`，`Throttle` 还提供 `per_second`、`per_hour`、`per_day`，以及可以传入自定义时间跨度的 `per`，例如 `Throttle::per(100, 5.minutes())`。你也可以用一个 [`Limit`](#limiting-your-own-code) 通过 `Throttle::new(limit)` 构造 `Throttle`。

限制并不会在时间窗口结束时一次性重置。Laravel 使用的是[令牌桶](https://en.wikipedia.org/wiki/Token_bucket)算法：客户端可以立即用完自己的配额，然后在之后的时间里平稳地恢复容量。在每分钟 60 次请求的限制下，如果一个客户端在几秒内发出了 60 次请求，它大约一秒后就能再发一次，之后每秒还可以再发一次。

由于 `Throttle` 就是标准的[中间件](/rust/docs/middleware)，你可以把它应用到路由组或中间件栈上。要限制 API 中的所有路由，请在 `src/app.rs` 中给 `api` 中间件组追加一个限流：

```rust
.with_middleware(|middleware, _| {
    middleware.api(|api| {
        api.append(Throttle::per_minute(60));
    });
})
```

配置了相同限制的路由，会按客户端共享同一个计数器。例如，一个对上面的 `/messages` 发出 60 次请求的客户端，在其他任何按 `per_minute(60)` 限流的路由上也没有配额了。要让某个路由使用独立的计数器，请给这个限流指定一个 bucket 名称：

```rust
route
    .post("/uploads", uploads::store)
    .middleware(Throttle::per_minute(60).bucket("uploads"));
```

如果一个路由位于多个各自定义了限流的组中，那么每个限流都会评估该请求。要把某个路由从继承来的限流中排除，例如你监控服务轮询的健康检查端点，请使用 [`without_middleware`](/rust/docs/middleware#excluding-middleware)：

```rust
route.get("/status", status::show).without_middleware::<Throttle>();
```

<a name="how-requests-are-counted"></a>
### 请求如何计数

限流会为每个客户端单独维护一个计数器。对于已认证用户，Laravel 以用户 ID 作为计数器的键，因此该用户在所有设备和 IP 地址上的请求共享同一个限制。对于访客，Laravel 以[受信任代理](/rust/docs/middleware#trusting-proxies)解析出的 IP 地址作为计数器的键。

Laravel 会从会话或从[请求守卫](/rust/docs/authentication#request-guards)（例如 `ApiTokens` 守卫）中解析已认证用户。由于请求守卫是在 `Authenticate::via` 内部完成认证的，请把 `Throttle` 附加在它之后，这样限流才能识别出用户，而不会退回到按 IP 地址计数：

```rust
use laravel::auth::Authenticate;

route
    .get("/api/me", users::me)
    .middleware(Authenticate::via::<ApiTokens>())
    .middleware(Throttle::per_minute(60));
```

<a name="several-limits"></a>
### 多个限制

有时单个时间窗口并不够用。例如，一个导出路由可能允许每分钟突发 10 次导出，同时把每天的用量上限设为 100 次。用 `and` 链接更多限制；只有同时满足所有限制，请求才会被放行：

```rust
use laravel::http::middleware::Throttle;
use laravel::rate_limit::Limit;

route
    .prefix("/exports")
    .middleware(Throttle::per_minute(10).and(Limit::per_day(100)))
    .group(|route| {
        // ...
    });
```

<a name="one-limit-for-every-client"></a>
### 所有客户端共用一个限制

有些限制保护的是整个应用而不是单个用户，例如限制所有流量每分钟的注册总数。调用 `global` 让所有客户端共用一个计数器，并指定一个 bucket 名称，以免它与其他全局限流冲突：

```rust
route
    .post("/signups", signups::store)
    .middleware(Throttle::per_minute(1_000).bucket("signups").global());
```

<a name="choosing-a-limit-for-each-request"></a>
### 为每个请求选择限制

当合适的限制取决于调用方时，例如为付费方案提供更高的 API 配额，请编写一个 [`#[middleware]` 函数](/rust/docs/middleware#defining-middleware)，在其中动态构造 `Throttle`，并委托给它的 `handle` 方法。

例如，假设每个 `User` 都属于某个 `Team`，而团队方案里设置了 `api_requests_per_minute`。下面这个中间件调用 `by`，让已登录用户所在团队的全体成员共享一个按团队计算的限制，而访客则退回使用较低的按 IP 限制：

```rust
use laravel::auth::Auth;
use laravel::http::middleware::Throttle;
use laravel::http::{Middleware, Next, middleware};
use laravel::prelude::*;

use crate::models::{Team, User};

#[middleware]
pub async fn throttle_api(
    auth: Auth<User>,
    request: Request,
    next: Next,
) -> laravel::Result<Response> {
    match auth.user().await? {
        Some(user) => {
            let team = Team::find_or_fail(user.team_id).await?;

            Throttle::per_minute(team.api_requests_per_minute)
                .by(format!("team:{}", team.id))
                .handle(request, next)
                .await
        }
        None => {
            Throttle::per_minute(10)
                .handle(request, next)
                .await
        }
    }
}
```

`bucket` 命名的是被计数的功能或路由组，而 `by` 决定计数器跟踪谁，以替代已认证用户或 IP 地址，`global` 则让所有客户端共用一个计数器。你可以组合使用 `bucket` 和 `by`，为同一个键按功能维护不同的计数器，或者在团队方案限制变化时延续该团队的用量。

然后把 `throttle_api` 附加到你的路由或路由组上：

```rust
use laravel::routing::Router;

use crate::http::middleware::throttle_api;
use crate::http::handlers::projects;

pub fn routes(route: &mut Router) {
    route
        .prefix("/api")
        .middleware(throttle_api)
        .group(|route| {
            route.get("/projects", projects::index);
            route.post("/projects", projects::store);
        });
}
```

<a name="responses"></a>
### 响应

对于经过限流的路由，Laravel 会在每个响应上附加两个响应头，分别表示配置的限制和剩余次数：

```text
X-RateLimit-Limit: 60
X-RateLimit-Remaining: 42
```

超出限制的请求永远不会到达你的处理器。Laravel 会改为返回 `429 Too Many Requests` 响应，并附带 `Retry-After` 响应头，说明客户端应等待多少秒后再重试。

由于 `429` 响应是由 `TooManyAttempts` [错误](/rust/docs/errors)产生的，Laravel 会为 API 请求渲染 JSON，为浏览器请求渲染错误页。要渲染自定义响应，例如显示剩余等待时间的 Inertia 页面，请在 `src/app.rs` 中为 `TooManyAttempts` 注册一个渲染器。Laravel 仍会自动附加速率限制的响应头：

```rust
use laravel::inertia::props;
use laravel::rate_limit::TooManyAttempts;

.with_errors(|errors, _| {
    errors.render(|error: &TooManyAttempts, request, status| {
        let seconds = error.retry_after().as_secs().max(1);

        Some(
            request
                .inertia()?
                .render("Errors/TooManyAttempts", props! { seconds => seconds })
                .with_status(status),
        )
    });
})
```

<a name="limiting-your-own-code"></a>
## 为自己的代码限流

并非每个速率限制都需要作用于整个路由。你可能想在一个更大的处理器内部限制用户每分钟只能发送 5 条消息，或者限制后台任务对第三方 API 的调用频率。这类情况可以直接调用 `laravel::rate_limit` 中的函数。每个函数都接受一个键字符串，用来标识你在限制什么，例如 `messages:` 后面跟上用户 ID。由于每个键对应一个计数器，如果你想对同一个操作施加多个时间窗口的限制，请使用不同的键。

`attempt` 记录一次尝试，并检查它是否在限制之内。它返回一个嵌套的结果：外层 `Result` 报告缓存错误，内层 `Result` 在允许时返回 `Ok(Quota)`，在被限流时返回 `Err(TooManyAttempts)`。在处理器中，`??` 会把两层都解开，因此被限流的调用产生的 `429` 响应与 `Throttle` 完全一致：

```rust
use laravel::prelude::*;
use laravel::rate_limit::{self, Limit};

pub async fn store(user: Authenticated<User>) -> laravel::Result<Redirect> {
    rate_limit::attempt(&format!("messages:{}", user.id), Limit::per_minute(5)).await??;

    // Send the message...

    Ok(Redirect::back())
}
```

<a name="counting-only-some-attempts"></a>
### 只统计部分尝试

有时只有失败的尝试才应该计入限制。例如在登录表单上，你希望限制反复输错密码，但又不把成功登录计入次数。请调用 `check` 检查剩余容量而不递增计数器，只在尝试失败时调用 `hit`，并在成功时调用 `clear` 重置计数器。

下面这个登录处理器允许每个邮箱地址和 IP 地址每分钟失败 5 次，并在用户登录成功后清除计数器：

```rust
use laravel::auth::Auth;
use laravel::hash::Password;
use laravel::prelude::*;
use laravel::rate_limit::{self, Limit};
use laravel::validation::ValidRequest;

#[laravel::input]
#[validate(anyone)]
pub struct Login {
    #[validate(required, email)]
    email: String,
    #[validate(required)]
    password: Password,
}

pub async fn login(auth: Auth<User>, login: ValidRequest<Login>) -> laravel::Result<Redirect> {
    let limit = Limit::per_minute(5);

    let key = format!("login:{}|{}", login.email.to_lowercase(), login.request().ip());

    rate_limit::check(&key, limit).await??;

    if let Err(error) = auth.attempt(&login.email, &login.password).await {
        rate_limit::hit(&key, limit).await?;
        return Err(error);
    }

    rate_limit::clear(&key).await?;

    Ok(Redirect::intended(dashboard::show, ()))
}
```

这个处理器提取的是 [`ValidRequest`](/rust/docs/validation#reading-the-request-with-the-input)，而不是 `Valid`，因此它既能访问经过验证的 `Login` 字段，也能访问底层请求中客户端的 IP 地址。

<a name="outside-a-request"></a>
### 在请求之外

在[队列任务](/rust/docs/queues)中，用 `??` 传播 `TooManyAttempts` 会自动把任务释放回队列，直到速率限制允许它运行，而不是让任务失败。例如，下面这个任务会保持在邮件服务商每秒 14 封的限制之内：

```rust
use laravel::prelude::*;
use laravel::queue::{Queueable, job};
use laravel::rate_limit::{self, Limit};

#[derive(Queueable)]
pub struct SendNewsletter {
    pub user_id: i64,
}

#[job(retry_for = 1.hours())]
impl SendNewsletter {
    async fn handle(self) -> laravel::Result<()> {
        rate_limit::attempt("newsletter", Limit::per_second(14)).await??;

        // Send the newsletter...

        Ok(())
    }
}
```

被限流的任务在真正运行前可能会被释放多次，因此请配置 `retry_for`，而不是固定的 `tries` 次数。如果下一个可用时间落在任务的 `retry_for` 窗口之外，Laravel 会立即以 `TooManyAttempts` 使任务失败，而不是让它继续等待。如果你还想限制真正的失败次数，同时允许任务被释放，请配置 `max_errors`，详见[限制错误](/rust/docs/queues#limiting-errors)。

如果希望在任务触及速率限制时执行自定义行为，例如删除该任务，请对内部结果做匹配，而不要使用 `??`：

```rust
use laravel::queue::Attempt;

async fn handle(self, attempt: &Attempt) -> laravel::Result<()> {
    match rate_limit::attempt("newsletter", Limit::per_second(14)).await? {
        Ok(_) => {
            // Send the newsletter...
        }
        Err(_) => attempt.delete(),
    }

    Ok(())
}
```

<a name="testing"></a>
## 测试

每个测试都在隔离的应用和内存缓存中运行，因此速率限制的计数器不会在测试之间泄漏。要验证限制会随时间推移而恢复，请[把时间向前推进](/rust/docs/testing#time-travel)，而不是休眠等待：

```rust
use laravel::rate_limit::TooManyAttempts;
use laravel::testing::prelude::*;

#[laravel::test]
async fn messages_are_throttled(app: Application) {
    for _ in 0..60 {
        app.post("/messages").await.assert_ok();
    }

    app.post("/messages")
        .await
        .assert_status(429)
        .assert_header("x-ratelimit-remaining", "0")
        .assert_error::<TooManyAttempts>();

    app.travel(2.minutes());

    app.post("/messages").await.assert_ok();
}
```

测试请求默认来自 `127.0.0.1`。使用 `with_ip` 可以模拟多个访客客户端，使用 `acting_as` 可以测试按用户计算的限制：

```rust
app.post("/messages").with_ip([203, 0, 113, 7]).await.assert_ok();

app.post("/messages").acting_as(&user).await.assert_ok();
```
