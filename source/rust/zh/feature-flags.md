# 功能开关

- [简介](#introduction)
- [配置](#storage)
    - [features 表](#the-features-table)
- [定义功能](#defining-features)
    - [存储名称](#stored-names)
    - [异步功能、服务与配置](#services-and-config)
- [丰富的值](#rich-values)
- [检查功能](#checking-features)
    - [用户](#users)
    - [团队和其他作用域](#teams-and-other-scopes)
    - [访客](#guests)
    - [应用级功能](#application-wide-features)
    - [中间件](#middleware)
    - [与页面共享功能](#sharing-features-with-pages)
    - [预加载](#eager-loading)
- [更新值](#updating-values)
    - [一次性更新所有作用域](#every-scope-at-once)
    - [清除功能](#purging-features)
- [按名称使用开关](#flags-by-name)
- [自定义存储](#custom-stores)
- [测试](#testing)

<a name="introduction"></a>
## 简介

功能开关让你可以逐步推出新功能，而不必在每一步都重新部署。你可以先为员工启用一套新 API，再扩大到百分之一的客户，最终对所有人开放。你还可以做 A/B 实验，比如给每位用户展示三种按钮颜色中的一种，然后保留转化效果最好的那个版本。

在 Laravel 中，功能开关是一个 Rust 函数，用于确定某个用户、某个团队或整个应用的初始值。Laravel 会保存解析出的值，因此用户在后续的每个请求中都会得到一致的体验，直到你显式更新或清除它。

<a name="storage"></a>
## 配置

默认情况下，Laravel 会把功能值持久化到数据库中，这样每台服务器对每个用户的开关状态都保持一致，而且这些值在部署后依然存在。请用以下环境变量配置功能存储：

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `FEATURE_STORE` | `database` | `database`、`memory`，或某个[自定义存储](#custom-stores)的名称。 |
| `DB_FEATURE_CONNECTION` | 默认连接 | `database` 存储使用的数据库连接。 |
| `DB_FEATURE_TABLE` | `features` | `database` 存储使用的表名。 |

`memory` 存储把解析后的值保存在各个进程的内存中，并在重启时丢弃。它非常适合本地开发和测试，而且当应用没有配置数据库时会自动使用。

<a name="the-features-table"></a>
### features 表

`database` 存储需要一张 `features` 表，这张表默认不会创建。请在[迁移](/rust/docs/migrations#framework-tables)中用 `laravel::feature::table!()` 创建它：

```rust
// database/migrations/2026_01_01_000000_create_features_table.rs
laravel::feature::table!();
```

如果你想自定义这张表，比如换一个表名或增加一列，可以把该宏替换成它所代表的迁移，然后直接编辑：

```rust
// database/migrations/2026_01_01_000000_create_features_table.rs
use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("features", |table| {
            table.id();
            table.string("name");
            table.string("scope");
            table.text("value");
            table.timestamps();
            table.unique(["name", "scope"]);
        })
        .await
}
```

请保留 `name` 与 `scope` 上的唯一索引，这样同一用户并发进行的首次检查最终总会收敛到同一个存储值。

<a name="defining-features"></a>
## 定义功能

给函数标注 `#[flag]` 即可定义一个功能。Laravel 会自动发现每个 `#[flag]` 函数，无需手动注册，你可以把它们统一放在 `src/features.rs` 中。该函数接收它要评估的作用域（通常是 `&User`），并返回该功能是否启用。例如，下面这个开关为员工和 1% 的其他用户启用一套新 API：

```rust
// src/features.rs
use laravel::feature::flag;
use laravel::lottery::Lottery;

use crate::models::User;

#[flag]
pub fn new_api(user: &User) -> bool {
    user.is_staff || Lottery::odds(1, 100).draw()
}
```

函数会在每位用户首次检查时运行一次，Laravel 会保存它的返回值。之后的检查直接读取存储的值，不再调用函数，因此每位用户只参与一次[抽奖](/rust/docs/lottery)，并保留那次的结果。

`#[flag]` 会生成一个与函数同名的单元结构体，检查功能时你要传入它。功能名称拼错会在编译期失败。

> [!NOTE]
> 由于 `#[flag]` 会定义一个与函数同名的单元结构体，写 `let new_api = user.features().active(new_api).await?` 无法通过编译，因为 Rust 会把 `let` 模式中的 `new_api` 当作那个结构体。请改为导入模块，并引用 `features::new_api`。

<a name="stored-names"></a>
### 存储名称

除非你用 `name` 覆盖，否则 Laravel 会以函数名作为每个开关的存储名称。由于重命名函数会让已存储的行变成孤儿，重构时请保留原来的存储名称：

```rust
use laravel::feature::flag;

use crate::models::User;

#[flag(name = "new_api")]
pub fn new_servers_api(user: &User) -> bool {
    user.is_staff
}
```

你也可以用 `name` 为开关指定一个更适合模板或管理页面的标识符，例如 `purchase-button`。

<a name="services-and-config"></a>
### 异步功能、服务与配置

`#[flag]` 函数可以是 `async` 的，并返回 `laravel::Result`，从而可以查询数据库或外部服务。例如，下面这个开关为已发布至少 10 篇文章的作者启用一个新编辑器：

```rust
use laravel::feature::flag;

use crate::models::{Post, User};

#[flag]
pub async fn new_editor(user: &User) -> laravel::Result<bool> {
    let published = Post::query()
        .filter(Post::user_id.eq(user.id))
        .filter(!Post::published_at.is_null())
        .count()
        .await?;

    Ok(published >= 10)
}
```

如果函数返回错误，检查会向上传播该错误，且不存储任何内容，下一次检查会再次调用该函数。

在作用域参数之后，开关函数还可以以任意顺序接收 `Inject<T>` [服务](/rust/docs/container#in-handlers)和 `Section<T>` [配置段](/rust/docs/configuration#your-own-config-sections)。Laravel 只在函数于某个作用域的首次检查中运行时才解析这些依赖，因此之后修改配置不会改变已经存储的值。

<a name="rich-values"></a>
## 丰富的值

并非每个功能都只是简单的布尔值。对于多版本实验（例如为一个「立即购买」按钮测试三种颜色），可以返回 `Option<T>`，其中 `Some(value)` 表示以该变体启用，`None` 表示未启用。值类型必须实现 `Serialize`、`Deserialize` 和 `Clone`：

```rust
use laravel::feature::flag;
use serde::{Deserialize, Serialize};

use crate::models::User;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ButtonColor {
    BlueSapphire,
    SeafoamGreen,
    TartOrange,
}

#[flag(name = "purchase-button")]
pub fn purchase_button(user: &User) -> Option<ButtonColor> {
    Some(match user.id % 3 {
        0 => ButtonColor::BlueSapphire,
        1 => ButtonColor::SeafoamGreen,
        _ => ButtonColor::TartOrange,
    })
}
```

Laravel 会把丰富的值以 JSON 形式存储，例如 `"seafoam-green"`。如果某个已存储的值无法再反序列化为预期的类型（例如你删除了某个枚举变体之后），Laravel 会重新运行开关函数并保存新的结果。

<a name="checking-features"></a>
## 检查功能

每次检查都会把一个功能与一个作用域配对，例如某个用户或某个团队。在作用域上调用 `.features()`（由 prelude 中的 `HasFeatures` trait 提供），然后调用 `active` 或 `value`。

<a name="users"></a>
### 用户

用户模型自动支持 `.features()`。在处理器中提取 `Authenticated<User>`，然后调用 `active`：

```rust
use laravel::prelude::*;

use crate::features;
use crate::models::User;

pub async fn index(user: Authenticated<User>) -> laravel::Result<Response> {
    if user.features().active(features::new_api).await? {
        return servers::v2::index().await;
    }

    servers::v1::index().await
}
```

用 `value` 获取开关函数返回的带类型结果，无论是 `bool` 还是[丰富的值](#rich-values)：

```rust
match user.features().value(features::purchase_button).await? {
    Some(color) => {
        // Show the button in this color...
    }
    None => {
        // Don't show the button...
    }
}
```

Laravel 会把每个解析后的值缓存在内存中，直到当前请求结束，因此对同一用户多次检查同一功能只会查询一次存储。后续请求会再次从存储中读取。

<a name="teams-and-other-scopes"></a>
### 团队和其他作用域

要把某个功能作用于整个团队，例如一个所有团队成员都应同时看到的新账单页面，请在 `Team` 模型上实现 `HasFeatures`。`feature_key` 返回 Laravel 用来存储该团队值的稳定标识符：

```rust
use laravel::feature::{HasFeatures, ScopeKey};

use crate::models::Team;

impl HasFeatures for Team {
    fn feature_key(&self) -> ScopeKey {
        ScopeKey::new("Team", self.id)
    }
}
```

请使用简短且永久不变的作用域种类，例如 `"Team"`。更改作用域种类会让该类型此前存储的值变成孤儿。

团队作用域的开关函数接收 `&Team`。例如，下面这个开关为拥有 50 个或更多席位的团队，以及 1% 的较小团队启用新的账单页面：

```rust
use laravel::feature::flag;
use laravel::lottery::Lottery;

use crate::models::Team;

#[flag]
pub fn billing_v2(team: &Team) -> bool {
    team.seats >= 50 || Lottery::odds(1, 100).draw()
}
```

直接在已加载的 `Team` 上检查该功能：

```rust
if team.features().active(features::billing_v2).await? {
    return Ok(Redirect::to("/billing/v2").into_response());
}
```

每个开关都与其作用域类型绑定，因此在 `User` 上检查团队功能无法通过编译。

<a name="guests"></a>
### 访客

接收 `&User` 的开关对访客会直接判定为未启用，而不会运行函数。如果也要为访客评估某个开关，请接收 `Option<&User>`。Laravel 会为访客传入 `None`，并且所有访客共用一个存储值：

```rust
use laravel::feature::flag;

use crate::models::User;

#[flag]
pub fn holiday_banner(user: Option<&User>) -> bool {
    user.is_none_or(|user| !user.is_staff)
}
```

在同时允许已登录用户和访客访问的处理器中，提取 `Auth<User>`，并直接在 `auth.user()` 返回的 `Option<User>` 上调用 `.features()`（当值为 `None` 时，Laravel 会按访客评估该开关）：

```rust
use laravel::auth::Auth;
use laravel::prelude::*;

use crate::features;
use crate::models::User;

pub async fn home(auth: Auth<User>) -> laravel::Result<Response> {
    let user = auth.user().await?;

    if user.features().active(features::holiday_banner).await? {
        // Show the banner...
    }

    Ok(view("home", ()).into_response())
}
```

如果你想在没有 `Option<User>` 的情况下直接检查或更新访客作用域，请调用 `feature::guest::<User>()`。

<a name="application-wide-features"></a>
### 应用级功能

当某个功能对所有人只有一个值时，例如一条计划维护横幅，请定义一个不带作用域参数的 `#[flag]` 函数：

```rust
use laravel::feature::flag;

#[flag]
pub fn maintenance_banner() -> bool {
    false
}
```

使用 `laravel::feature` 中的顶层函数来检查和更新应用级功能：

```rust
use laravel::feature;

if feature::active(features::maintenance_banner).await? {
    // ...
}
```

<a name="middleware"></a>
### 中间件

要把某条路由限制为仅对启用了某个功能的用户开放，请挂载 `RequireFeature` 中间件。当该功能未启用时，Laravel 会返回 `400 Bad Request`：

```rust
use laravel::feature::RequireFeature;
use laravel::prelude::*;

use crate::features;

pub fn routes(route: &mut Router) {
    route
        .get("/api/servers", servers::index)
        .middleware(RequireFeature::new(features::new_api));
}
```

要同时要求多个功能，请为每个功能挂载一个 `RequireFeature`。要在功能未启用时返回自定义响应，请链式调用 `.otherwise(..)` 并传入一个处理器：

```rust
route
    .get("/servers", servers::index)
    .middleware(
        RequireFeature::new(features::new_api)
            .otherwise(async || Redirect::to("/upgrade")),
    );
```

`RequireFeature` 支持用户功能和应用级功能。对于团队作用域的功能，请编写自定义[中间件](/rust/docs/middleware)，解析出团队并调用 `team.features().active(..)`。

<a name="sharing-features-with-pages"></a>
### 与页面共享功能

前端页面经常需要功能开关来显示或隐藏 UI 元素。调用 `.all()` 会返回为该作用域类型定义的所有功能，组成一个以存储名称为键的 JSON 对象，未启用的开关值为 `false`，丰富的值会序列化为 JSON：

```json
{ "new_api": true, "purchase-button": "seafoam-green", "holiday_banner": false }
```

在 [Inertia](/rust/docs/inertia) 应用中，可以在中间件的 [`share`](/rust/docs/inertia#shared-data) 方法中共享这个对象，让每个页面都能收到它：

```rust
// src/http/middleware/handle_inertia_requests.rs
use laravel::inertia::{self, Props, props};
use laravel::prelude::*;

use crate::models::User;

impl inertia::Middleware for HandleInertiaRequests {
    async fn share(&self, request: &Request) -> laravel::Result<Props> {
        let user: Option<User> = request.user().await?;
        let features = user.features().all().await?;

        Ok(props! {
            features => features,
        })
    }
}
```

对于服务端渲染的[模板](/rust/docs/templates)，请在 `src/app.rs` 中把 `ShareFeatures` 追加到 `web` 中间件组：

```rust
use laravel::feature::ShareFeatures;

.with_middleware(|middleware, _| {
    middleware.web(|web| {
        web.append(ShareFeatures::<User>::new());
    });
})
```

之后模板就可以用开关的存储名称调用 `feature(name)`。传入未定义的开关名称会导致模板渲染失败：

```jinja
{% if feature("new_api") %}
    <a href="/api/docs">Try the new API</a>
{% endif %}

{% if feature("purchase-button") == "tart-orange" %}
    <button class="bg-orange-500">Buy now</button>
{% endif %}
```

> [!WARNING]
> 在 UI 中隐藏链接或按钮，并不能保护它背后的路由。请始终在路由的处理器中检查该功能，或用 [`RequireFeature`](#middleware) 守护它。

<a name="eager-loading"></a>
### 预加载

当渲染一组作用域（例如一张团队表格）并逐个检查功能时，逐个查询会导致对存储的 N+1 查询。请在循环之前调用 `feature::load`，用一次查询取出所有作用域的值：

```rust
use laravel::feature;

feature::load(features::billing_v2, &teams).await?;

for team in &teams {
    let billing = team.features().active(features::billing_v2).await?;

    // ...
}
```

<a name="updating-values"></a>
## 更新值

你可以在处理器、控制台命令或 job 中以编程方式更新某个作用域的存储值（例如给某位客户提前开放某个功能）：

```rust
use crate::features::{self, ButtonColor};

user.features().activate(features::new_api).await?;

user.features()
    .activate_with(features::purchase_button, ButtonColor::TartOrange)
    .await?;

user.features().deactivate(features::new_api).await?;
user.features().forget(features::purchase_button).await?;
```

布尔开关用 `activate`，丰富的值开关用 `activate_with`。调用 `forget` 会删除存储的行，下一次检查会重新运行开关函数。对于应用级功能，请调用对应的顶层函数，例如 `feature::deactivate(features::maintenance_banner).await?`。

<a name="every-scope-at-once"></a>
### 一次性更新所有作用域

当某个功能准备好全面发布，或者某个实验已经有了胜出版本，可以调用 `feature::everyone()` 一次性更新该开关的所有已存储条目：

```rust
use laravel::feature;

use crate::features::{self, ButtonColor};

feature::everyone().activate(features::new_api).await?;

feature::everyone()
    .activate_with(features::purchase_button, ButtonColor::SeafoamGreen)
    .await?;
```

`activate`、`activate_with` 和 `deactivate` 只修改数据库中已经存储的条目。从未被检查过的用户仍会在首次检查时得到开关函数的结果，因此在最终完成发布时也要更新该函数。调用 `forget` 会删除所有已存储条目，让所有作用域在下一次检查时重新评估该函数。

<a name="purging-features"></a>
### 清除功能

使用 `feature:purge` 命令从存储中删除已存储的功能行。清除一个仍在代码中定义的功能，会让它在下次检查时根据其 `#[flag]` 函数重新计算；而清除一个已删除的功能，则会清理它的旧行：

```shell
laravel feature:purge new_api purchase-button
```

不带名称运行 `feature:purge` 会清除所有已存储的功能，让每个已定义的开关都被重新评估。传 `--except` 可以保留指定的名称，传 `--except-defined`（例如在部署期间）则只清除应用中已不再定义的开关：

```shell
laravel feature:purge --except-defined
```

<a name="flags-by-name"></a>
## 按名称使用开关

管理后台或 API 收到的是字符串形式的开关名称，而不是编译期的 `#[flag]` 类型。调用 `feature::find` 可以按存储名称查找开关，得到 `AnyFlag`（未定义时返回 `None`）。所有检查和修改方法都接受 `AnyFlag`，丰富的值以 JSON 传入。

例如，下面这个处理器在 `PUT /admin/users/{user}/flags` 上更新某个用户的开关（请用管理员的[授权](/rust/docs/authorization)保护该路由）：

```rust
use laravel::feature;
use laravel::http::NoContent;
use laravel::prelude::*;

use crate::models::User;

#[laravel::input]
#[validate(anyone)]
pub struct UpdateFlag {
    #[validate(required)]
    name: String,
    value: Option<serde_json::Value>,
}

pub async fn update(
    user: User,
    Valid(input): Valid<UpdateFlag>,
) -> laravel::Result<NoContent> {
    let flag = feature::find(&input.name).or_abort(404)?;

    match input.value {
        Some(value) => user.features().activate_with(flag, value).await?,
        None => user.features().deactivate(flag).await?,
    }

    Ok(NoContent)
}
```

JSON 值必须能反序列化为该开关预期的类型（例如 `ButtonColor::SeafoamGreen` 对应 `"seafoam-green"`）。无效的 JSON 值会返回一个 `422` 响应，指出该开关的名称，但不会修改存储。要列出应用中定义的所有开关，请调用 `feature::defined()`。

<a name="custom-stores"></a>
## 自定义存储

要把功能开关持久化到其他后端，例如 Redis 或外部的功能开关服务，请实现 `laravel::feature::FeatureStore`。值以 JSON 字符串传递，并以功能名称和作用域为键：

```rust
use laravel::feature::{FeatureStore, ScopeKey, StoredValues};

pub struct RedisFeatureStore;

impl FeatureStore for RedisFeatureStore {
    async fn get_many(
        &self,
        features: &[&str],
        scopes: &[ScopeKey],
    ) -> laravel::Result<StoredValues> {
        // Read every pair's value in one round trip...
        todo!()
    }

    async fn add(
        &self,
        feature: &str,
        scope: &ScopeKey,
        value: &str,
    ) -> laravel::Result<Option<String>> {
        // Store the value unless the scope has one, returning any existing value...
        todo!()
    }

    async fn set(
        &self,
        feature: &str,
        scope: &ScopeKey,
        value: &str,
    ) -> laravel::Result<()> {
        // Store the value, replacing any earlier one...
        todo!()
    }

    async fn update_all(&self, feature: &str, value: &str) -> laravel::Result<()> {
        // Replace every stored value of the feature...
        todo!()
    }

    async fn forget(&self, feature: &str, scope: &ScopeKey) -> laravel::Result<()> {
        // Delete the scope's value...
        todo!()
    }

    async fn purge(&self, features: &[&str]) -> laravel::Result<()> {
        // Delete every value of these features...
        todo!()
    }

    async fn stored_names(&self) -> laravel::Result<Vec<String>> {
        // Return the name of every feature that has a stored value...
        todo!()
    }
}
```

`add` 必须以原子方式完成检查和插入（例如使用忽略唯一键冲突的插入），这样并发的首次检查会对同一个值达成一致。由远程功能开关服务支持的存储还可以实现 `defined_for`，以暴露未在 Rust 中声明的开关，调用方可以通过 `user.features().find(name)` 查找它们。

在 `src/app.rs` 的 `with_services` 中注册自定义存储，然后用 `FEATURE_STORE=redis` 选择它：

```rust
Application::configure()
    .with_services(|app| {
        app.features()
            .extend("redis", |_app| async { Ok(RedisFeatureStore) });
    })
```

扩展包可以在其[服务提供者](/rust/docs/packages#service-providers)的 `register` 方法中通过 `app.features().extend(..)` 注册自定义存储。

<a name="testing"></a>
## 测试

测试默认使用 `memory` 存储，每个测试都在一个独立的、从空存储开始的应用中运行，因此不需要 `features` 表。

用 `feature::fake` 可以在本次测试剩余时间内，把所有作用域中某个功能的值固定下来：

```rust
use laravel::feature;
use laravel::testing::prelude::*;

use app::features::{self, ButtonColor};

#[laravel::test]
async fn the_new_api_lists_servers(app: Application) {
    feature::fake(features::new_api, true);
    feature::fake(features::purchase_button, Some(ButtonColor::TartOrange));

    app.get("/api/servers").await.assert_ok();
}
```

要为不同作用域返回不同的值，请调用 `feature::fake_using`，并传入一个接收开关作用域参数（例如 `&User`）的闭包：

```rust
feature::fake_using(features::new_api, |user| user.id == 1);
```

对于使用[抽奖](/rust/docs/lottery#testing)的功能，你可以调用 `Lottery::always_win()` 或 `Lottery::always_lose()`。在关心特定开关的 HTTP 测试中，优先使用 `feature::fake` 而不是 `Lottery::fix`，因为会话垃圾回收和 `ShareFeatures` 可能在你的处理器运行之前消耗掉固定的抽奖次数。
