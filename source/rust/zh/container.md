# 服务容器

- [简介](#introduction)
- [注册服务](#registering-services)
    - [在 `src/app.rs` 中注册服务](#registering-services-in-app)
    - [每次都构建一个新服务](#building-a-fresh-service-each-time)
    - [依赖其他服务](#depending-on-other-services)
    - [trait 契约](#trait-contracts)
    - [替换服务](#replacing-a-service)
    - [用属性注册服务](#service-functions)
- [使用服务](#using-services)
    - [在处理器中](#in-handlers)
    - [在其他地方](#anywhere-else)
    - [在应用启动时](#when-the-application-boots)
- [单例与共享状态](#services-are-shared)

<a name="introduction"></a>
## 简介

大多数应用都有一些只构建一次、到处复用的值：比如支付服务商的客户端、知晓你税率的计算器，或者从数据库加载的设置缓存。在每个处理器里各建一份既浪费，把每个函数都串上这个参数也很繁琐。服务容器就是用来保存这类值的。你注册一次服务，Laravel 在第一次有东西需要它时构建它，之后每个按类型索取它的处理器拿到的都是同一个实例。

许多 Rust 框架把共享值放在一个应用状态结构体里，比如 Axum 的 `State`，每个处理器都整个接收它。Laravel 则是把每个服务单独注册。处理器只索取它用到的服务，比如 `Inject<Stripe>`，而没有任何东西索取的服务永远不会被构建。

接收 `Inject<Stripe>` 的处理器不需要知道 API 密钥从哪来、客户端怎么构建。而且在测试中，你可以把该服务[替换](/rust/docs/testing#swapping-services)成一个假实现，处理器一行都不用改。

Laravel 会注册自己的服务，比如数据库、缓存和邮件发送器，你通过 `laravel::mail::to(..)` 这样的辅助函数访问它们。容器则留给你为自己的应用添加服务。

容器应当留给那些保存配置、外部客户端、共享状态，或者你希望在测试中替换的 [trait 契约](#trait-contracts) 的类型。无状态的领域逻辑，比如下单或生成导出，不需要注册一个空结构体当单例。改为在 `src/orders.rs` 这样的模块里写普通的 `pub async fn` 函数，在函数里直接调用你的模型、`laravel::mail::to(..)` 这类辅助函数，或者 [`laravel::resolve`](#anywhere-else)。

<a name="registering-services"></a>
## 注册服务

假设你的应用通过 Stripe 收款。客户端需要你的 Stripe 密钥，由[配置节](/rust/docs/configuration#your-own-config-sections)从环境变量读取。下面这个文件定义了客户端及其配置节：

```rust
// src/services/stripe.rs
use laravel::config::Section;
use laravel::http::client;

#[derive(Clone, Section)]
pub struct StripeConfig {
    #[env("STRIPE_KEY", required)]
    pub key: String,
}

pub struct Stripe {
    key: String,
}

impl Stripe {
    pub fn new(key: &str) -> Self {
        Self { key: key.to_owned() }
    }

    pub async fn charge(&self, cents: u64) -> laravel::Result<()> {
        client::post("https://api.stripe.com/v1/payment_intents")
            .token(&self.key)
            .form([("amount", cents.to_string()), ("currency", "usd".to_owned())])
            .await?;

        Ok(())
    }
}
```

<a name="registering-services-in-app"></a>
### 在 `src/app.rs` 中注册服务

在 `src/app.rs` 中用 `with_services` 注册服务。`singleton` 注册一个异步工厂，在第一次有东西索取该服务时运行：

```rust
// src/app.rs
use laravel::Application;
use laravel::foundation::ApplicationBuilder;

use crate::services::stripe::{Stripe, StripeConfig};

pub fn configure() -> ApplicationBuilder {
    Application::configure().with_services(|app| {
        app.singleton(async |app| {
            let key = &app.config().section::<StripeConfig>().key;

            Ok(Stripe::new(key))
        });
    })
}
```

现在任何处理器都可以接收 `Inject<Stripe>`。工厂会收到容器，所以它可以用 `app.config()` 读取你的配置。它返回 `laravel::Result`，所以你可以用 `?`。如果构建失败，发起索取的代码会拿到错误，下一次请求会再试一次。

如果服务不需要读取你的配置，也不依赖其他服务，你可以自己构建好，然后用 `instance` 注册这个现成的值。下面这个 `Pricing` 计算器只需要你的税率：

```rust
// src/app.rs
use crate::services::pricing::Pricing;

app.instance(Pricing::new(0.07));
```

处理器依然接收 `Inject<Pricing>`，与工厂构建的服务完全一样。如果希望每次有东西索取时都构建一个新服务，改用 `bind`，详见[每次都构建一个新服务](#building-a-fresh-service-each-time)。

> [!NOTE]
> 注册服务本身，比如 `Stripe`，而不是 `Arc<Stripe>`。容器已经共享了一个实例，而且 `Inject<Stripe>` 是按 `Stripe` 去查找的。`Arc<T>` 留给那些[依赖其他服务](#depending-on-other-services)的服务的字段使用。

<a name="building-a-fresh-service-each-time"></a>
### 每次都构建一个新服务

`singleton` 构建一个服务并与每个请求共享，适合支付客户端，或者其他对每个请求表现都一样的服务。当服务需要当前请求里的东西，比如租户或已登录用户时，改用 `bind` 注册。它的工厂在每次有东西索取时都会在发起索取的那个请求内部运行，因此可以读取该请求的[上下文值](/rust/docs/context#adding-to-the-context)。下面这个 `TenantReports` 服务就是为当前请求所属的租户构建的：

```rust
// src/app.rs
use laravel::context;

use crate::services::reports::TenantReports;

app.bind(async |_app| {
    let tenant: Option<String> = context::get("tenant");

    Ok(TenantReports::new(tenant))
});
```

对于 [trait 契约](#trait-contracts)，使用 `bind_as`。如果想在服务代码旁边注册「每次新建」的服务，而不是写在 `src/app.rs` 里，可以使用 [`#[bind]` 属性](#service-functions)。

<a name="depending-on-other-services"></a>
### 依赖其他服务

服务常常需要其他服务。比如结账需要 Stripe 来收款。把被依赖的服务保存在 `Arc<T>` 字段里：

```rust
// src/services/checkout.rs
use std::sync::Arc;

use crate::services::stripe::Stripe;

pub struct Checkout {
    stripe: Arc<Stripe>,
}

impl Checkout {
    pub fn new(stripe: Arc<Stripe>) -> Self {
        Self { stripe }
    }

    pub async fn pay(&self, cents: u64) -> laravel::Result<()> {
        self.stripe.charge(cents).await
    }
}
```

在工厂里从容器解析另一个服务。`resolve` 返回的是 `Arc<T>`，可以直接存进字段：

```rust
// src/app.rs
app.singleton(async |app| {
    let stripe = app.resolve::<Stripe>().await?;

    Ok(Checkout::new(stripe))
});
```

这样，`Checkout` 和每个接收 `Inject<Stripe>` 的处理器共享同一个 `Stripe`。

<a name="trait-contracts"></a>
### trait 契约

有时你希望代码使用某个服务，但不想指名它的具体实现。假设你的应用通过地理编码器查询地址。今天用的是 Mapbox，以后可能换成 Google Maps。把地理编码器按 trait 契约注册，处理器就索取 `Inject<dyn Geocoder>`。切换到 Google Maps 时只需要改一处注册，所有处理器都不用动。

Rust 无法通过 `dyn Trait` 调用 `async fn` trait 方法，所以需要在 `Cargo.toml` 中加入 `async-trait` crate，并在 trait 和每个实现上都加上 `#[async_trait]`：

```toml
[dependencies]
async-trait = "0.1"
```

定义契约：

```rust
// src/services/geocoder.rs
use async_trait::async_trait;

pub struct Coordinates {
    pub latitude: f64,
    pub longitude: f64,
}

#[async_trait]
pub trait Geocoder: Send + Sync {
    async fn locate(&self, address: &str) -> laravel::Result<Coordinates>;
}
```

然后为 Mapbox 实现它：

```rust
// src/services/mapbox.rs
use async_trait::async_trait;
use laravel::config::Section;

use crate::services::geocoder::{Coordinates, Geocoder};

#[derive(Clone, Section)]
pub struct MapboxConfig {
    #[env("MAPBOX_TOKEN", required)]
    pub token: String,
}

pub struct Mapbox {
    token: String,
}

impl Mapbox {
    pub fn new(token: &str) -> Self {
        Self { token: token.to_owned() }
    }
}

#[async_trait]
impl Geocoder for Mapbox {
    async fn locate(&self, address: &str) -> laravel::Result<Coordinates> {
        // 从 Mapbox 的 API 获取该地址的坐标……
    }
}
```

用 `singleton_as` 注册，它的工厂把服务作为 `Arc<dyn Geocoder>` 返回：

```rust
// src/app.rs
use std::sync::Arc;

use crate::services::geocoder::Geocoder;
use crate::services::mapbox::{Mapbox, MapboxConfig};

app.singleton_as(async |app| {
    let token = &app.config().section::<MapboxConfig>().token;

    Ok(Arc::new(Mapbox::new(token)) as Arc<dyn Geocoder>)
});
```

现在处理器可以索取契约，而不是 Mapbox 本身。下面这个处理器在不知道具体是哪个服务应答的情况下就能查出地址：

```rust
use laravel::prelude::*;

use crate::services::geocoder::Geocoder;

pub async fn show(geocoder: Inject<dyn Geocoder>) -> laravel::Result<String> {
    let place = geocoder.locate("1600 Pennsylvania Ave NW, Washington, DC").await?;

    Ok(format!("{}, {}", place.latitude, place.longitude))
}
```

要迁移到 Google Maps，只需为 `GoogleMaps` 服务实现 `Geocoder`，然后改掉注册即可，处理器保持原样。如果你同时也注册了 `Mapbox` 本身，契约需要单独注册：容器不会自动把一个结构体实现的 trait 绑定上去。对于已经构建好的值，使用 `instance_as`。

契约也让测试更简单。在测试中，你可以换上一个返回固定坐标的假地理编码器，测试永远不会调用 Mapbox，Mapbox 也不需要任何仅用于测试的代码。测试指南的[替换服务](/rust/docs/testing#swapping-services)一节演示了如何用 `swap_as` 做到这一点。

<a name="replacing-a-service"></a>
### 替换服务

再次注册同一个类型会替换掉先前的注册。你的应用服务在所有扩展包的服务之后注册，所以你可以用自己实现替换扩展包提供的服务，比如计费扩展包里的 `Stripe` 客户端：

```rust
// src/app.rs
Application::configure().with_services(|app| {
    app.instance(Stripe::new("sk_test_..."));
})
```

<a name="service-functions"></a>
### 用属性注册服务

在 `src/app.rs` 中每注册一个服务，就给那个文件多加一个工厂，文件很容易变长。`#[singleton]` 和 `#[bind]` 属性让你可以把服务注册写在它自己的代码旁边。给一个异步函数标上 `#[singleton]`，它就成为了它所返回服务的工厂。函数通过参数声明服务需要什么，和处理器一样：配置节写成 `Section<T>`，其他服务写成 `Inject<T>`。

下面这个函数注册的就是 `src/services/stripe.rs` 里那个 `Stripe` 服务：

```rust
// src/services/stripe.rs
use laravel::container::singleton;

#[singleton]
async fn stripe(config: Section<StripeConfig>) -> laravel::Result<Stripe> {
    Ok(Stripe::new(&config.key))
}
```

如果希望每次有东西索取时都[构建一个新服务](#building-a-fresh-service-each-time)，改用 `#[bind]`：

```rust
// src/services/reports.rs
use laravel::container::bind;

#[bind]
async fn tenant_reports() -> laravel::Result<TenantReports> {
    Ok(TenantReports::new(laravel::context::get("tenant")))
}
```

Laravel 会自动找到这些服务，你不需要在 `src/app.rs` 里注册它们。它们可以放在任何模块中，只要模块被声明过，比如在 `src/lib.rs` 里写了 `pub mod services;`。Rust 只会编译声明过的模块，所以 Laravel 永远看不到未声明文件里的服务。

如果想同时把服务注册到某个 [trait 契约](#trait-contracts) 下，用 `as` 指定契约。下面这个函数注册了前面例子中的 Mapbox 地理编码器，替代 `src/app.rs` 里的 `singleton_as` 调用：

```rust
// src/services/mapbox.rs
use laravel::container::singleton;

#[singleton(as = dyn Geocoder)]
async fn mapbox(config: Section<MapboxConfig>) -> laravel::Result<Mapbox> {
    Ok(Mapbox::new(&config.token))
}
```

现在，接收 `Inject<dyn Geocoder>` 的处理器和接收 `Inject<Mapbox>` 的处理器共享同一个实例。

<a name="using-services"></a>
## 使用服务

<a name="in-handlers"></a>
### 在处理器中

处理器接收 `Inject<T>` 参数，它会解引用到服务本身：

```rust
use laravel::prelude::*;

use crate::services::stripe::Stripe;

pub async fn store(stripe: Inject<Stripe>) -> laravel::Result<Redirect> {
    stripe.charge(2_000).await?;

    Ok(Redirect::back())
}
```

[中间件函数](/rust/docs/middleware#middleware-arguments)、[任务](/rust/docs/queues)、[监听器](/rust/docs/events) 和 [控制台命令](/rust/docs/console) 也以同样的方式通过 `Inject<T>` 参数获取服务。

<a name="anywhere-else"></a>
### 在其他地方

没有处理器参数的代码，比如计划任务，或者传给 [`once`](/rust/docs/context#memoizing-with-once) 的闭包，可以调用 `laravel::resolve`。解析过程可能会构建服务，所以需要 `.await`：

```rust
use crate::services::stripe::Stripe;

pub async fn charge_monthly_fee() -> laravel::Result<()> {
    let stripe = laravel::resolve::<Stripe>().await?;

    stripe.charge(1_000).await
}
```

`laravel::resolve` 在应用运行的任何地方都可用：请求、命令、任务、启动钩子和测试中都可以。

<a name="when-the-application-boots"></a>
### 在应用启动时

Laravel 在第一次有东西使用服务时才构建它，而不是在应用启动时。如果工厂失败，比如它依赖的服务器宕机，那么第一个需要该服务的请求就会失败。如果想在启动时就构建服务，可以在 `src/app.rs` 的 `booted` 回调里解析它。该回调只运行一次，在所有扩展包的 provider 启动之后执行，它返回的错误会阻止应用启动：

```rust
// src/app.rs
use laravel::Application;

use crate::services::stripe::Stripe;

Application::configure().booted(async |app| {
    app.resolve::<Stripe>().await?;

    Ok(())
})
```

<a name="services-are-shared"></a>
## 单例与共享状态

单例在应用运行期间服务每一个请求，`Inject<T>` 给每个请求一个指向它的共享引用，效果等同于 `Arc`。因此，服务的字段只能存放所有请求共享的内容，绝不能存放属于某个请求的东西。把当前用户和其他随请求变化的值作为参数传给它的方法：

```rust
// src/services/checkout.rs
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use crate::models::User;
use crate::services::stripe::Stripe;

pub struct Checkout {
    stripe: Arc<Stripe>,
    orders: AtomicU64,
}

impl Checkout {
    pub fn new(stripe: Arc<Stripe>) -> Self {
        Self { stripe, orders: AtomicU64::new(0) }
    }

    pub async fn pay(&self, user: &User, cents: u64) -> laravel::Result<()> {
        self.stripe.charge(cents).await?;
        self.orders.fetch_add(1, Ordering::Relaxed);

        tracing::info!(user.id = user.id, cents, "Checkout complete");

        Ok(())
    }
}
```

处理器把已登录用户传进来，因此两个同时结账的顾客永远不会看到彼此的详情：

```rust
use laravel::prelude::*;

use crate::models::User;
use crate::services::checkout::Checkout;

pub async fn store(
    user: Authenticated<User>,
    checkout: Inject<Checkout>,
) -> laravel::Result<Redirect> {
    checkout.pay(&user, 2_000).await?;

    Ok(Redirect::back())
}
```

`orders` 统计该服务在所有请求中处理过的订单总数。`pay` 只有 `&self`，所以计数器用 `AtomicU64`，可以通过共享引用更新。对于服务运行过程中需要修改的其他数据，用 `Mutex`，就像处理任何在线程间共享的值一样。

> [!NOTE]
> 如果处理器在 `.await` 期间持有标准库 `Mutex` 的锁，代码无法编译，而且错误会指向它的路由："this function can't handle requests"。给处理器加上 [`#[laravel::routing::debug_handler]`](/rust/docs/handlers#when-a-function-cant-handle-requests)，编译器就会指出是哪把锁。在 `.await` 之前释放锁，或者如果确实需要一直持有，改用 `tokio::sync::Mutex`。
