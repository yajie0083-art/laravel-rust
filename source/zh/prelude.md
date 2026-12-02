# Prelude

- [简介](#introduction)
- [Prelude 包含的内容](#what-the-prelude-includes)
- [导入其他所有内容](#importing-everything-else)
- [测试用的 prelude](#the-testing-prelude)

<a name="introduction"></a>
## 简介

应用中的大多数文件都会用到同一小组 Laravel 类型：请求、响应、重定向、路由器和视图。与其逐个导入，你可以在文件顶部导入 Laravel 的 prelude：

```rust
use laravel::prelude::*;

#[laravel::input]
pub struct Rename {
    name: Option<String>,
}

pub async fn store(request: Request) -> laravel::Result<Redirect> {
    let name = request.parse::<Rename>()?.name.or_abort(422)?;

    // ...

    Ok(Redirect::back())
}
```

这些文档中的大多数示例都假定你已经完成了这个导入。

<a name="what-the-prelude-includes"></a>
## Prelude 包含的内容

Prelude 包含大多数处理器和路由文件会用到的类型：

- `Request`、`Response`、`Redirect`、`Json`、`Query` 和 `StatusCode`
- 用于路由的 `Router` 和 `Params`
- `Session`、`Inject` 和 `Application`
- 用于[已验证输入](/rust/docs/validation#validation-quickstart)的 `Valid`，以及用于[已登录用户](/rust/docs/authentication#retrieving-the-logged-in-user)的 `Authenticated`
- 用于[路由 URL](/rust/docs/urls#urls-for-routes)和[重定向](/rust/docs/responses#redirecting-to-routes)的 `route!` 和 `redirect!` 宏
- 用于[视图](/rust/docs/views)的 `view` 函数和 `data!` 宏
- 用于[模型列](/rust/docs/models#enum-columns)和[表单字段](/rust/docs/validation#enum-and-id-fields)中自定义枚举与单字段结构体的 `Enum` 和 `Newtype` 派生宏

它还会为你已经在用的类型添加方法：

- Result 上的 `context` 和 `with_context`，用于[添加上下文信息](/rust/docs/errors#adding-context)
- Option 上的 `or_abort`
- 用于[授权](/rust/docs/authorization#checking-abilities)的 `can` 和 `authorize`
- 用于[功能开关](/rust/docs/feature-flags#checking-features)的 `features`
- 用于[数据库验证规则](/rust/docs/validation#database-records)的 `Rule::unique` 和 `Rule::exists`
- [字符串辅助方法](/rust/docs/strings)（如 `snake`）和[日期辅助方法](/rust/docs/time)（如 `is_past`）
- 时间跨度写法，例如 `5.minutes()`
- 响应上的 `with_cookie` 和 `without_cookie`
- 模型列表上的 `load` 和关联上的 `with`，用于[预加载](/rust/docs/model-relationships#eager-loading)

这些方法来自 trait，因此只在导入了 prelude 的文件中可用。如果编译器提示 `or_abort` 之类的方法不存在，请检查该文件的导入。

<a name="importing-everything-else"></a>
## 导入其他所有内容

其他内容请从各自的模块导入，例如 `laravel::foundation::ServiceProvider` 或 `laravel::view::View`。这些文档每个小节中的第一个示例会展示它的导入，后续示例则假定你已经导入。

Prelude 刻意不包含 Laravel 的 `Result` 和 `Error` 类型，以免它们取代 Rust 自带的类型。请像上面的处理器那样，写成 `laravel::Result` 和 `laravel::Error`。

<a name="the-testing-prelude"></a>
## 测试用的 prelude

在测试中，请改为导入测试用的 prelude。它包含 prelude 的全部内容，外加测试中检验应用所需的一切：

- `get`、`post` 和其他请求方法，用于向应用发送请求
- `command`，用于运行控制台命令
- `assert_database_has` 和其他数据库断言
- `json!` 宏，用于 JSON 请求体和断言

有了这一个导入，测试就能发送请求并检查应用存储了什么：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn messages_can_be_posted(app: Application) {
    app.post("/messages")
        .json(json!({ "body": "Hello!" }))
        .await
        .assert_redirect();

    app.assert_database_has("messages", json!({ "body": "Hello!" })).await;
}
```

当你准备好编写自己的测试时，[测试指南](/rust/docs/testing)会带你了解测试客户端能做的一切，从以登录用户身份操作、检查数据库，到伪造 HTTP 请求和在时间中穿梭。
