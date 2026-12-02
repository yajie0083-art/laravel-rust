# 验证

- [简介](#introduction)
- [验证快速上手](#validation-quickstart)
    - [定义输入](#typed-input)
    - [处理请求](#handling-the-request)
    - [可选字段](#optional-fields)
    - [请求可以省略的字段](#fields-a-request-may-leave-out)
    - [枚举与 ID 字段](#enum-and-id-fields)
    - [转换输入字段](#transforming-input-fields)
    - [在字段首次失败时停止](#bail)
    - [验证响应](#validation-responses)
- [显示错误与旧输入](#errors-and-old-input)
    - [包含多个表单的页面](#pages-with-several-forms)
- [来自请求的授权与规则](#request-hooks)
    - [授权请求](#authorizing-the-request)
    - [从请求中添加规则](#adding-rules-from-the-request)
- [在处理器中验证](#validating-in-a-handler)
    - [在验证之后添加错误](#adding-errors-after-validation)
- [在请求之外验证](#validating-outside-a-request)
- [忽略无效值的过滤器](#lenient-input)
- [可用规则](#rules)
    - [文本与选项](#text-and-choices)
    - [数字](#numeric-bounds)
    - [日期与时间](#calendar-dates)
    - [格式](#formats)
    - [存在性与接受](#presence-and-acceptance)
    - [数据库记录](#database-records)
    - [密码](#passwords)
    - [当前密码](#current-password)
    - [文件](#files)
- [条件规则](#conditional-rules)
- [嵌套对象](#nested-objects)
- [验证列表](#validating-lists)
    - [包含与去重](#contains-and-distinct)
- [自定义消息与标签](#custom-messages-and-labels)
- [自定义规则](#custom-rules)
    - [异步检查](#async-rules)
- [测试](#testing)

<a name="introduction"></a>
## 简介

验证让你在使用应用收到的输入之前先检查它。例如，注册表单应当带有邮箱地址，API 客户端不应该能订购 `-3` 件商品。使用 Laravel 时，你用一个 Rust 结构体描述期望的输入，并在其字段上设置规则。只有输入通过每一条规则后，处理器才会收到这个结构体。如果没有通过，Laravel 会把用户重定向回表单，并告诉他们需要修正什么。API 客户端则会收到一个列出错误的 JSON 响应。

Laravel 内置了针对文本、数字、日期、邮箱地址等格式、文件以及数据库记录的规则，你也可以编写自己的规则。为了了解各部分如何配合，让我们看一个完整的表单验证示例。

<a name="validation-quickstart"></a>
## 验证快速上手

例如，假设你的应用允许用户撰写博客文章。在 `src/routes/web.rs` 中，一条路由显示新建文章的表单，另一条在用户提交表单后保存文章：

```rust
use laravel::prelude::*;

use crate::http::handlers::posts;

pub fn routes(route: &mut Router) {
    route.get("/posts/create", posts::create);
    route.post("/posts", posts::store);
}
```

<a name="typed-input"></a>
### 定义输入

接下来，在存放文章处理器的模块中，用一个结构体描述表单的输入。给结构体标记 `#[laravel::input(fills = Post)]`，它会为结构体派生 `Deserialize` 和 `Validate`，并让你可以把它保存到 `Post`。然后，在 `#[validate(...)]` 属性中写每个字段的规则：

```rust
use laravel::prelude::*;

use crate::models::Post;

#[laravel::input(fills = Post)]
#[validate(anyone)]
pub struct StorePost {
    #[validate(required, max_length(255), unique(Post::title))]
    title: String,
    #[validate(required)]
    body: String,
}
```

Laravel 按你书写的顺序检查每个字段的规则。想进一步了解可以使用的规则，请查看[可用规则](#rules)。

`#[validate(anyone)]` 表示任何能访问该路由的人都可以提交表单。每个从请求中验证的类型都必须声明谁可以提交它。因此，如果一个处理器验证的类型既没有 `anyone`、`authenticated`，也没有 [`authorize` 函数](#authorizing-the-request)，它就无法编译。为了让重点停留在规则上，本页后面的规则示例省略了这个属性，但你自己的类型需要它。

`String` 字段只接受文本，而 `u32` 这样的数字字段只接受能放入该类型的数字，所以不需要为类型添加规则。

<a name="handling-the-request"></a>
### 处理请求

现在在 `store` 处理器中接收一个 `Valid<T>` 参数。它必须是处理器的最后一个参数，因为它要读取请求体：

```rust
use laravel::model::create;
use laravel::prelude::*;

use crate::models::Post;

pub async fn store(Valid(form): Valid<StorePost>) -> laravel::Result<Redirect> {
    let post = create!(Post { ..form }).await?;

    Ok(redirect!(show, post.id))
}
```

只有当输入符合结构体并通过所有规则时，你的 `store` 处理器才会运行。如果不符合，Laravel 会把用户带着错误送回表单，你的处理器根本不会执行。

<a name="saving-the-input-to-a-model"></a>
`fills = Post` 让 `StorePost` 成为 `Post` 模型的填充结构体。它的每个字段都会填充 `Post` 中同名的列，而 `create!` 末尾的 `..form` 会把这些字段复制到新文章里。填充结构体还列出了请求唯一可以写入的列。Laravel 会忽略结构体未声明的任何已提交字段，因此用户无法在表单里加上 `is_admin=1` 来修改你从未展示给他们的列。想了解更多，请查看模型指南中关于[填充结构体](/rust/docs/models#fill-structs)的小节。

<a name="reading-the-request-with-the-input"></a>
`Valid<T>` 和 `Request` 都会读取请求体，所以一个处理器不能同时接收两者。如果你的处理器也需要请求，可以改为把 `ValidRequest<T>` 作为最后一个参数。它会像 `Valid<T>` 一样验证 `T`，其 `into_parts` 方法会返回输入和请求。例如，假设你的 `posts` 表有一个用于审核垃圾内容的 `ip_address` 列，这个处理器会记录每篇文章的来源地址：

```rust
use laravel::validation::ValidRequest;

pub async fn store(input: ValidRequest<StorePost>) -> laravel::Result<Redirect> {
    let (form, request) = input.into_parts();

    let post = create!(Post { ip_address: request.ip().to_string(), ..form }).await?;

    Ok(redirect!(show, post.id))
}
```

如果你只需要读取输入，就不需要 `into_parts`。你可以直接通过 `ValidRequest` 读取输入字段，例如 `input.title`，而它的 `request` 方法会返回请求。

<a name="optional-fields"></a>
### 可选字段

如果用户可以把某个字段留空，例如文章的发布日期，就把该字段声明为 `Option`。Laravel 默认的 `TrimStrings` 和 `ConvertEmptyStringsToNull` [中间件](/rust/docs/middleware)会在验证运行之前把空文本输入转成 `null`，而 `Option` 字段会把 `null` 接收为 `None`。如果用户确实填写了该字段，字段的其他规则仍会检查这个值：

```rust
#[laravel::input]
pub struct StorePost {
    #[validate(required, max_length(255))]
    title: String,
    #[validate(date)]
    publish_on: Option<laravel::time::civil::Date>,
}
```

普通规则（例如 `max_length` 和 `date`）会跳过缺失字段和空白字符串。只有在可空字段（例如 `Option`）上，它们才会跳过 `null`。如果空值应当失败，就加上 `required`。

<a name="fields-a-request-may-leave-out"></a>
### 请求可以省略的字段

`Option` 字段无法区分请求省略的字段和请求发送的空字段。HTML 表单会发送每个字段，所以这通常没问题。JSON `PATCH` 请求，或者只发送变更内容的 Inertia 表单，会省略用户没有触碰的字段。在这种场景下，缺失字段通常表示「保留当前值」，而 `null` 表示「清空它」。

把这些字段声明为 `Sometimes<T>`。请求省略的字段是 `Sometimes::Missing`，验证会跳过它的所有规则，包括 `required`。请求发送的字段是 `Sometimes::Present`，其规则照常运行：

```rust
use laravel::validation::Sometimes;

#[laravel::input]
#[validate(authenticated)]
pub struct EditProfile {
    #[validate(required, max_length(255))]
    pub name: Sometimes<String>,
    #[validate(max_length(1000))]
    pub bio: Sometimes<Option<String>>,
}
```

| 请求 | `name` | `bio` |
| --- | --- | --- |
| 省略两个字段 | `Missing` | `Missing` |
| 将 `name` 发送为 `"Taylor"` | `Present("Taylor")` | `Missing` |
| 将 `bio` 发送为 `null` 或空白 | `Missing` | `Present(None)` |
| 将 `name` 发送为 `null` 或空白 | 失败："The name field is required." | `Missing` |

因此，`Sometimes` 字段上的 `required` 意味着「如果发送了，就不能为空」。一个被请求发送的 `Sometimes<String>` 字段必须包含文本，即使没有 `required`。要让已发送的字段可以为空，就把它声明为 `Sometimes<Option<String>>`，就像 `bio` 那样。

在处理器中，可以对该字段进行匹配，或使用它的辅助方法。`present()` 以 `Option` 返回已发送的值，`is_missing()` 表示请求是否省略了该字段，`is_null()` 表示一个 `Sometimes<Option<T>>` 字段是否被发送为空。当你把[填充结构体](#saving-the-input-to-a-model)保存到模型时，Laravel 会跳过每个 `Missing` 字段，因此这些列会保留当前值。想了解更多，请查看模型指南中关于[只更新请求发送的字段](/rust/docs/models#updating-only-the-fields-a-request-sends)的小节。

<a name="enum-and-id-fields"></a>
### 枚举与 ID 字段

表单经常会提供一组固定的选项，例如新文章是草稿还是立即发布。要接受其中一个选项，就把字段声明为你自己的枚举，并为它派生 `Enum`，就像处理[枚举列](/rust/docs/models#enum-columns)那样。该字段随后只接受各变体的 Serde 名称，因此在 `#[serde(rename_all = "snake_case")]` 下，`visibility=published` 会解码为 `Visibility::Published`，而 `visibility=archived` 会验证失败：

```rust
use laravel::prelude::*;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum Visibility {
    Draft,
    Published,
}

#[laravel::input]
pub struct StorePost {
    #[validate(required, max_length(255))]
    title: String,
    visibility: Visibility,
}
```

`one_of` 和 `distinct` 等规则按 Serde 名称比较变体，因此应写 `one_of("draft")`，而不是变体的 Rust 名称。

有些应用用自己的类型包装 ID，这样 `CategoryId` 就不能被传到需要 `UserId` 的位置。为这种包装类型派生 `Newtype`，字段就会像验证它所包装的类型一样接受并验证相同的输入：

```rust
#[derive(Clone, Copy, Debug, Deserialize, Newtype)]
pub struct CategoryId(i64);

#[laravel::input]
pub struct StorePost {
    #[validate(required, max_length(255))]
    title: String,
    #[validate(min_value(1))]
    category_id: CategoryId,
}
```

<a name="transforming-input-fields"></a>
### 转换输入字段

有时你会希望在验证或存储之前规范化字段的大小写，例如把邮箱地址转为小写，以便数据库唯一索引不受用户输入方式的影响，或者把国家和优惠券代码转为大写。你可以给输入或查询结构体上的任何字符串字段添加 `#[transform(lowercase)]` 或 `#[transform(uppercase)]`：

```rust
use laravel::prelude::*;

use crate::models::User;

#[laravel::input(fills = User)]
#[validate(anyone)]
pub struct RegisterUser {
    #[validate(required, max_length(255))]
    name: String,
    #[transform(lowercase)]
    #[validate(required, email, unique(User::email))]
    email: String,
    #[transform(uppercase)]
    #[validate(required, min_length(2), max_length(2))]
    country: String,
}
```

一旦请求绑定到结构体，Laravel 就会运行 `#[transform(..)]`，这发生在验证规则、动态 `rules` 钩子和你的处理器看到该值之前。如果用户提交 `Taylor@Example.com`，`unique` 规则会到数据库中查询 `taylor@example.com`，而你的处理器收到的也是 `taylor@example.com`。当浏览器表单验证失败时，旧输入会保留用户最初输入的内容。

`#[transform(..)]` 适用于 `String` 字段、包装 `String` 的 `Newtype`，以及包含字符串的 `Option`、`Sometimes`、`Box`、`Vec`、集合和映射字段。它适用于 `Valid<T>`、`ValidRequest<T>`、`request.parse()`、`request.json()` 和 `Query<T>`。如果要在每个请求中转换某个字段，而不管由哪个结构体绑定，请改用带 [`transform_input`](/rust/docs/requests#transforming-input) 的中间件。

<a name="bail"></a>
### 在字段首次失败时停止

有时你会希望在字段首次失败后就停止检查，例如跳过对一个已经过长的标题的数据库查询。为此，在该字段的规则中添加 `bail`。在下面的示例中，如果标题超过 255 个字符，`unique` 规则就永远不会查询数据库：

```rust
#[validate(bail, required, max_length(255), unique(Post::title))]
title: String,
```

`bail` 只会停止它所在的字段。其他字段会继续验证，因此用户仍能看到每个需要修正的字段。当 `required` 这样的[存在性规则](#presence-and-acceptance)失败时，即使没有 `bail`，Laravel 也会跳过该字段其余的规则。

<a name="validation-responses"></a>
### 验证响应

当验证失败时，Laravel 会根据请求的类型作出响应：

- 位于 `web` 组路由上的浏览器表单会收到重定向，返回上一页。错误和已提交的输入会放入会话，以便表单[显示它们](#errors-and-old-input)。
- [Inertia](/rust/docs/inertia#validation-errors) 表单会收到同样的重定向，页面在其 `errors` prop 中接收错误。
- 期望 JSON 的请求，或 `api` 组中的路由，会收到 `422 Unprocessable Content`，错误以 JSON 形式返回。
- 对没有会话的路由发起的浏览器请求无法通过重定向携带错误，因此会收到 `422` 错误页。

JSON 响应包含一个 `message`，其中有第一个错误以及其余错误的数量，还包含一个 `errors` 对象，其中是每个字段的消息。嵌套字段的键使用点号：

```json
{
    "message": "The title field is required. (and 1 more error)",
    "errors": {
        "title": ["The title field is required."],
        "author.name": ["The author.name field is required."]
    }
}
```

<a name="errors-and-old-input"></a>
## 显示错误与旧输入

当 web 路由上的验证失败时，Laravel 会把用户重定向回来，并带上验证错误，以便你的页面可以在每个字段旁边或表单上方的摘要中显示它们。

#### Inertia

如果你的应用使用 [Inertia](/rust/docs/inertia#validation-errors)，Laravel 会自动填充页面的 `errors` prop，同时保留用户的输入。Inertia 的 `<Form>` 组件通过其渲染 prop 暴露 `errors`，因此你可以显示单个字段的消息，或遍历表单上的每个错误：

```tsx
import { Form } from "@inertiajs/react";

export default function CreatePost() {
    return (
        <Form action="/posts" method="post">
            {({ errors }) => (
                <>
                    {Object.keys(errors).length > 0 && (
                        <ul className="errors">
                            {Object.entries(errors).map(([field, message]) => (
                                <li key={field}>{message}</li>
                            ))}
                        </ul>
                    )}

                    <label htmlFor="title">Title</label>
                    <input id="title" name="title" />
                    {errors.title && <p className="error">{errors.title}</p>}
                </>
            )}
        </Form>
    );
}
```

#### MiniJinja

使用 MiniJinja 渲染服务端模板时，Laravel 会把错误和已提交的输入闪存到会话中，供下一次请求使用。使用 `error` 读取字段的第一个错误，使用 `old` 用用户输入的内容回填字段，并在初次渲染时把默认值作为第二个参数传入：

```html
<!-- resources/views/posts/create.html -->

<label for="title">Title</label>
<input id="title" name="title" value="{{ old('title', '') }}">

{% if error('title') %}
    <p class="error">{{ error('title') }}</p>
{% endif %}
```

你的视图还会在一个以字段为键的 `errors` 映射中收到所有错误，因此 `errors.title` 包含标题的所有消息。要在表单上方列出每条消息，可以遍历这个映射：

```html
{% if errors %}
    <ul class="errors">
        {% for field, messages in errors|items %}
            {% for message in messages %}
                <li>{{ message }}</li>
            {% endfor %}
        {% endfor %}
    </ul>
{% endif %}
```

要查看一个会显示自身错误的完整表单，请查看模板指南中关于[验证错误与旧输入](/rust/docs/templates#validation-errors-and-old-input)的小节。

如果你在处理器中需要旧输入，[`request.old::<String>("title")`](/rust/docs/requests#old-input) 会按你指定的类型返回已提交的值。它接受点号路径，例如 `author.name`，当字段未提交或类型不符时返回 `None`。

旧输入永远不会包含密码或上传的文件，因此用户需要重新输入这些内容。Laravel 会排除所验证类型中的每个 [`Password`](/rust/docs/hashing#password-fields) 字段，以及任何名为 `password`、`password_confirmation` 或 `current_password` 的字段。要把其他字段排除在会话之外，请用 [`dont_flash`](/rust/docs/errors#keeping-input-out-of-old-input) 列出它们。

<a name="pages-with-several-forms"></a>
### 包含多个表单的页面

当页面上的两个表单具有相同字段时，例如登录表单和注册表单都有 `email` 字段，请在每个表单的输入类型上为表单命名，以便把它们的错误区分开：

```rust
use laravel::hash::Password;

#[laravel::input]
#[validate(anyone, form = "login")]
pub struct Login {
    #[validate(required, email)]
    email: String,
    #[validate(required)]
    password: Password,
}
```

#### Inertia

Inertia 页面会在表单名称下接收命名表单的错误，例如 `errors.login.email`。把 `errorBag` 传给 `<Form>`，这样它的 `errors` 渲染 prop 就会自动限定到该表单：

```tsx
import { Form } from "@inertiajs/react";

export default function LoginForm() {
    return (
        <Form action="/login" method="post" errorBag="login">
            {({ errors }) => (
                <>
                    {Object.keys(errors).length > 0 && (
                        <ul className="errors">
                            {Object.entries(errors).map(([field, message]) => (
                                <li key={field}>{message}</li>
                            ))}
                        </ul>
                    )}

                    <label htmlFor="email">Email</label>
                    <input id="email" name="email" type="email" />
                    {errors.email && <p className="error">{errors.email}</p>}
                </>
            )}
        </Form>
    );
}
```

#### MiniJinja

在 MiniJinja 模板中，把表单名称传给 `error`，即可读取该表单的消息。`errors` 映射只包含未命名表单的错误：

```html
{% if error("email", form="login") %}
    <p class="error">{{ error("email", form="login") }}</p>
{% endif %}
```

每个命名表单的错误也位于 `form_errors` 中，以表单名称为键。使用 `form_errors.login` 列出 `login` 表单的所有错误，或使用 `form_errors.login.email` 列出一个字段的消息：

```html
{% if form_errors.login %}
    <ul class="errors">
        {% for field, messages in form_errors.login|items %}
            {% for message in messages %}
                <li>{{ message }}</li>
            {% endfor %}
        {% endfor %}
    </ul>
{% endif %}
```

#### 限定处理器错误

处理器在验证之后返回的错误，例如通过 [`invalid!`](#adding-errors-after-validation) 返回的错误，会自动限定到同一个命名表单。例如，由于这个处理器接受 `Valid<Login>`，当 `auth.attempt` 拒绝无效凭据时，该错误会出现在 Inertia 页面的 `errors.login.email` 下，以及 MiniJinja 模板的 `error("email", form="login")` 中：

```rust
use laravel::auth::Auth;
use laravel::prelude::*;

pub async fn login(
    auth: Auth<User>,
    Valid(form): Valid<Login>,
) -> laravel::Result<Redirect> {
    auth.attempt(&form.email, &form.password).await?;

    Ok(Redirect::intended(dashboard::show, ()))
}
```

当页面上的多个表单提交相同的输入类型时，例如每条评论下方的回复表单，请改用隐藏的 `_form` 字段为每个表单命名，例如 `<input type="hidden" name="_form" value="reply-7">`。如果请求为一个同时具有名称的类型发送了 `_form` 字段，Laravel 会使用 `_form` 字段的名称。

<a name="request-hooks"></a>
## 来自请求的授权与规则

有时表单需要的不仅仅是规则。例如，重命名团队的表单应当检查用户是否有权重命名它，而某条规则可能取决于发起请求的人是谁。为了把这类逻辑放在表单规则旁边，而不是放在每个接收该表单的处理器里，可以在输入类型上实现 `ValidatesRequest`。

`ValidatesRequest` 有两个函数。`authorize` 决定谁可以提交该类型，`rules` 添加依赖请求的规则。`Valid<T>` 会在你的处理器之前运行这两者。假设每个 `User` 都有一个 `is_admin` 标志和一个 `is_premium` 套餐。只有管理员可以重命名团队，而高级套餐的团队可以获得更长的名称：

```rust
use laravel::prelude::*;
use laravel::validation::{Rule, Rules, ValidatesRequest};

#[laravel::input]
pub struct UpdateTeam {
    #[validate(required, max_length(255))]
    name: String,
}

impl ValidatesRequest for UpdateTeam {
    async fn authorize(request: &Request) -> laravel::Result<bool> {
        let admin = request
            .user::<User>()
            .await?
            .is_some_and(|user| user.is_admin);

        Ok(admin)
    }

    async fn rules(&self, request: &Request, rules: Rules) -> laravel::Result<Rules> {
        let premium = request
            .user::<User>()
            .await?
            .is_some_and(|user| user.is_premium);

        Ok(rules.field("name", [Rule::max_length(if premium { 255 } else { 50 })]))
    }
}

pub async fn update(Valid(team): Valid<UpdateTeam>) -> laravel::Result<Redirect> {
    // Only admins get here, with a name that fits their plan...

    Ok(Redirect::back())
}
```

`authorize` 是必需的，`rules` 是可选的。如果省略 `rules`，Laravel 会使用结构体字段上声明的规则进行验证。当你编写 `rules` 时，它的 `rules` 参数已经包含结构体上声明的规则。调用 `rules.field("name", ..)` 会为 `name` 字段添加更多规则，而不是替换它已有的规则。因此在这个示例中，团队名称仍然必须通过结构体中的 `required` 和 `max_length(255)`，然后还要满足用户套餐的上限。

只有你的处理器所验证的结构体需要 `ValidatesRequest`。[嵌套结构体](#nested-objects)或[列表项](#validating-lists)始终使用其自身字段上声明的规则。例如，如果团队表单还接收团队的账单地址，只有 `UpdateTeam` 实现 `ValidatesRequest`。Laravel 会用 `Address` 字段上的规则检查 `billing_address`：

```rust
#[laravel::input]
pub struct UpdateTeam {
    #[validate(required, max_length(255))]
    name: String,
    billing_address: Address,
}

#[laravel::input]
pub struct Address {
    #[validate(required, max_length(255))]
    street: String,
    #[validate(required)]
    city: String,
}
```

<a name="authorizing-the-request"></a>
### 授权请求

`authorize` 在验证之前运行。如果它返回 `false`，请求会以 `403` 和消息 "This action is unauthorized." 失败，且 Laravel 不会验证输入。

要告诉用户你拒绝请求的原因，可以中止请求并给出自己的消息，而不是返回 `false`：

```rust
async fn authorize(request: &Request) -> laravel::Result<bool> {
    let admin = request
        .user::<User>()
        .await?
        .is_some_and(|user| user.is_admin);

    if !admin {
        laravel::abort!(403, "Only team admins can rename a team.");
    }

    Ok(true)
}
```

对于两种最常见的答案，你可以跳过编写 `authorize`：

- `#[validate(anyone)]` 允许任何人提交表单，例如联系表单或登录表单。
- `#[validate(authenticated)]` 允许任何已登录用户提交，例如修改密码表单。访客会收到与 [`Authenticate`](/rust/docs/authentication#redirecting-guests) 中间件相同的响应：重定向到登录页，或者对期望 JSON 的请求返回 `401`。

```rust
#[laravel::input]
#[validate(authenticated)]
pub struct UpdateProfile {
    #[validate(required, max_length(255))]
    name: String,
}
```

如果某个类型还需要 `rules` 函数，请自行实现 `ValidatesRequest`，而不要使用这些属性。对于任何已登录用户都可以提交的表单，让 `authorize` 返回 `request.authenticated()`：

```rust
impl ValidatesRequest for UpdateProfile {
    async fn authorize(request: &Request) -> laravel::Result<bool> {
        Ok(request.authenticated().await?)
    }

    async fn rules(&self, request: &Request, rules: Rules) -> laravel::Result<Rules> {
        // Add rules that depend on the request...

        Ok(rules)
    }
}
```

当 `authorize` 返回 `false` 时，访客会收到 `403`，而不是被重定向到登录页。如果应当让访客去登录，请把 [`Authenticate`](/rust/docs/authentication#protecting-routes) 中间件附加到表单的路由。

<a name="authorizing-with-a-policy"></a>
#### 使用策略授权

当由[策略](/rust/docs/authorization)决定谁可以提交表单时，可以指定策略方法，而不是编写 `authorize`。对于该方法接收的每条记录，传入 `route("...")`，并附上命名该记录的路由参数：

```rust
use crate::policies::PostPolicy;

#[laravel::input]
#[validate(authorize(PostPolicy::update, route("post")))]
pub struct UpdatePost {
    #[validate(required, max_length(255))]
    title: String,
}
```

在 `PUT /posts/{post}` 这样的路由上，Laravel 会找到该文章并针对当前用户检查 `PostPolicy::update`。拒绝时会得到策略的响应，例如带有其消息的 `403`。对于不需要记录的方法，省略参数，例如 `authorize(PostPolicy::create)`。想了解更多，请查看授权指南中关于[为表单授权](/rust/docs/authorization#authorizing-a-form)的小节。

<a name="adding-rules-from-the-request"></a>
### 从请求中添加规则

有时规则需要 URL 中命名的一条记录。例如，假设客户在 `POST /products/{product}/orders` 下单，每个 `Product` 都有一个 `stock` 列。订单的数量不应超过商品的库存。要在 `rules` 函数中找到商品，请用路由参数的名称调用 `request.model`：

```rust
use laravel::prelude::*;
use laravel::validation::{Rule, Rules, ValidatesRequest};

use crate::models::Product;

#[laravel::input]
pub struct StoreOrder {
    #[validate(required, min_value(1))]
    quantity: u32,
}

impl ValidatesRequest for StoreOrder {
    async fn authorize(request: &Request) -> laravel::Result<bool> {
        Ok(request.authenticated().await?)
    }

    async fn rules(&self, request: &Request, rules: Rules) -> laravel::Result<Rules> {
        let product: Product = request.model("product").await?;

        Ok(rules.field("quantity", [Rule::max_value(product.stock)]))
    }
}
```

如果 URL 中的 ID 没有对应的商品，请求会得到 `404`。Laravel 每个请求只查找一次商品，因此你的处理器也可以接收一个 `product: Product` 参数，而不会产生另一次查询。

由于 Laravel 在调用 `rules` 之前已经把输入解码到你的结构体，你在选择要添加的规则时也可以检查 `self` 上的字段。例如，一个 webhook 表单可能要求 HTTP webhook 使用 HTTPS URL，而队列 webhook 需要一个标识符：

```rust
use laravel::prelude::*;
use laravel::validation::{Rule, Rules, ValidatesRequest};

#[laravel::input]
pub struct StoreWebhook {
    #[validate(required, one_of("http", "queue"))]
    kind: String,
    #[validate(required)]
    target: String,
}

impl ValidatesRequest for StoreWebhook {
    async fn authorize(request: &Request) -> laravel::Result<bool> {
        Ok(request.authenticated().await?)
    }

    async fn rules(&self, _request: &Request, rules: Rules) -> laravel::Result<Rules> {
        if self.kind == "http" {
            Ok(rules.field("target", [Rule::url(["https"])]))
        } else {
            Ok(rules.field("target", [Rule::alpha_dash()]))
        }
    }
}
```

<a name="validating-in-a-handler"></a>
## 在处理器中验证

大多数处理器接收 `Valid<T>`。如果你想自行决定验证失败时发生什么，可以改为接收 `Request` 并调用 `request.validate::<T>()`。如果对其结果使用 `?`，Laravel 会把浏览器重定向回表单并带上错误和用户输入，同时给 API 客户端一个列出错误的 `422` JSON 响应：

```rust
use laravel::prelude::*;

pub async fn store(request: Request) -> laravel::Result<Redirect> {
    let form: StorePost = request.validate().await?;

    // Store the post...

    Ok(Redirect::back())
}
```

要改为发送自己的响应，可以匹配 `ValidationError`。例如，在一个无需刷新即可就地替换表单的页面上，这个处理器只返回表单的模板片段。该片段显示错误，并通过 `with_input` 保留用户输入的内容，而响应带有 `422` 状态：

```rust
use laravel::prelude::*;
use laravel::validation::ValidationError;

pub async fn store(request: Request) -> laravel::Result<Response> {
    let form = match request.validate::<StorePost>().await {
        Ok(form) => form,
        Err(ValidationError::Invalid(errors)) => {
            return Ok(view("posts.create", data! {})
                .with_errors(errors)
                .with_input(&request)
                .fragment("form")
                .with_status(StatusCode::UNPROCESSABLE_ENTITY)
                .into_response());
        }
        Err(ValidationError::Failed(error)) => return Err(error),
    };

    // Store the post...

    Ok(redirect!(index).into_response())
}
```

`ValidationError::Invalid` 保存字段错误。`ValidationError::Failed` 保存阻止验证继续的错误，例如 [`unique` 规则](#database-records)中的数据库故障。用 `?` 返回它，以便错误处理器报告该错误。

<a name="adding-errors-after-validation"></a>
### 在验证之后添加错误

规则一次只检查一个字段，因此无法表达应用业务逻辑的每一个细节。例如，酒店房间是否空闲取决于客人选择的两个日期，以及数据库中已有的预订。

对于这类检查，先用规则能验证的部分进行验证，然后在处理器中完成其余部分。如果输入未通过你的检查，用 `invalid!` 为该字段返回错误。用户会收到与验证失败相同的响应：带着错误和用户输入重定向回表单，或者对 API 客户端返回 `422` JSON 响应：

```rust
use laravel::prelude::*;
use laravel::time::civil::Date;
use laravel::validation::invalid;

use crate::models::{Booking, Room};

#[laravel::input]
#[validate(authenticated)]
pub struct StoreBooking {
    #[validate(required, exists(Room::id))]
    room_id: i64,
    #[validate(required, label = "arrival date")]
    starts_on: Date,
    #[validate(required, after(starts_on), label = "departure date")]
    ends_on: Date,
}

pub async fn store(Valid(form): Valid<StoreBooking>) -> laravel::Result<Redirect> {
    let taken = Booking::query()
        .filter(Booking::room_id.eq(form.room_id))
        .filter(Booking::starts_on.lt(form.ends_on))
        .filter(Booking::ends_on.gt(form.starts_on))
        .exists()
        .await?;

    if taken {
        invalid!(starts_on => "The room is already booked for some of those dates.");
    }

    // Store the booking...

    Ok(redirect!(bookings::index))
}
```

要用 `invalid!` 为嵌套字段添加错误，请用「点」记法写出字段路径，可以是带引号的字面量（例如 `"items.0.quantity"`），也可以是字符串表达式（例如 `format!("items.{index}.quantity")`）。要给一个字段多条消息，可以传入列表：

```rust
invalid!(
    password => ["The password is too common.", "The password appeared in a data breach."],
    "items.0.quantity" => "Only 3 are left in stock.",
    format!("members.{index}.user_id") => "This user is already a member.",
);
```

如果你想边检查边收集错误，可以构建一个 `InvalidInput`，并为发现的每个问题调用 `add`，传入字段名称和消息。当你从处理器返回这些错误时，Laravel 会把用户带回表单并显示你添加的每个错误，或者给 API 客户端一个列出这些错误的 `422` JSON 响应。

例如，这个处理器会对照商品库存检查订单中的每一项：

```rust
use laravel::validation::InvalidInput;

use crate::models::Product;

pub async fn store(Valid(order): Valid<StoreOrder>) -> laravel::Result<Redirect> {
    let mut errors = InvalidInput::new();

    for (index, item) in order.items.iter().enumerate() {
        let product = Product::find_or_fail(item.product_id).await?;

        if i64::from(item.quantity) > product.stock {
            errors.add(
                format!("items.{index}.quantity"),
                format!("Only {} are left in stock.", product.stock),
            );
        }
    }

    if !errors.is_empty() {
        return Err(errors.into());
    }

    // Store the order...

    Ok(redirect!(orders::index))
}
```

如果要把用户送到表单以外的地方，例如购物车，可以自己带着错误进行重定向：

```rust
return Ok(redirect!(cart::show).with_errors(errors));
```

在包含[多个表单](#pages-with-several-forms)的页面上，你添加的错误会自动限定到与验证错误相同的表单。Laravel 会使用已提交的 `_form` 名称（如果存在），否则回退到类型的 `#[validate(form = "...")]` 名称。无论你是直接返回错误，还是把它们附加到重定向或视图，这一点都适用。如果要改为指向另一个表单，请调用 `errors.for_form("register")`。

<a name="validating-outside-a-request"></a>
## 在请求之外验证

有时你需要检查并非来自请求的数据，例如控制台命令导入的 CSV 文件的每一行。在结构体上派生 `Validate` 来声明该行的规则，构建结构体，然后调用 `validate`：

```rust
use laravel::validation::{Validate, ValidationError};

#[derive(Validate)]
struct ImportedPost {
    #[validate(required, max_length(255))]
    title: String,
    #[validate(required)]
    body: String,
}

pub async fn import_row(row: &[String]) -> laravel::Result<()> {
    let post = ImportedPost {
        title: row[0].clone(),
        body: row[1].clone(),
    };

    match post.validate().await {
        Ok(()) => {
            // Store the post...
        }
        Err(ValidationError::Invalid(errors)) => {
            for (field, messages) in errors.errors() {
                for message in messages {
                    println!("{field}: {message}");
                }
            }
        }
        Err(ValidationError::Failed(error)) => return Err(error),
    }

    Ok(())
}
```

`validate` 会像其他 `Validate` 结构体一样检查结构体的字段。在返回 `laravel::Result` 的处理器中，你可以直接用 `?` 传播 `post.validate().await?`，Laravel 会把 `ValidationError::Invalid` 转成 API 请求的 `422` JSON 响应，或浏览器请求的带错误重定向。使用 `#[fills(Post)]` 同时派生 `Fill` 和 `Validate`，就可以把验证过的结构体直接传给 `create!` 或 `update!`：

```rust
use laravel::model::{Fill, create};
use laravel::prelude::*;
use laravel::validation::Validate;

use crate::models::{Post, User};

#[derive(Validate, Fill)]
#[fills(Post)]
struct ImportedPost {
    #[validate(required, max_length(255))]
    title: String,
    #[validate(required)]
    body: String,
}

pub async fn import(Authenticated(user): Authenticated<User>) -> laravel::Result<Redirect> {
    let input = ImportedPost {
        title: "Imported post".into(),
        body: "Post contents...".into(),
    };

    input.validate().await?;

    let post = create!(Post { user: &user, ..input }).await?;

    Ok(redirect!(posts::show, &post))
}
```

要了解更多关于 `Fill` 结构体的内容，请查看模型指南中关于[填充结构体](/rust/docs/models#fill-structs)的小节。

<a name="lenient-input"></a>
## 忽略无效值的过滤器

列表页经常会从查询字符串读取过滤器，例如 `/issues?priority=high&assignee=7`。用户会收藏和分享这些 URL，因此过滤器可能带着一个不再有效的值到达。对打开收藏链接的用户来说，重定向回去没有帮助，因为没有上一页表单可以显示错误。更好的做法是丢弃无效的过滤器并显示列表。

用 `#[laravel::query]` 标记过滤器结构体，并用 `Query<T>` 提取它。每个带有回退值（`Option<T>`、`#[default]` 或 `#[default = value]`）的字段都是宽松的：如果参数为空、无法解码（例如未知的枚举值，或给 `i64` 传 `assignee=abc`），或者未通过它的 `#[validate(..)]` 规则，Laravel 会丢弃该字段并使用其回退值，同时保留其余字段：

```rust
use laravel::inertia::{self, Page, props};
use laravel::prelude::*;

#[derive(Deserialize, Serialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum Priority {
    Low,
    High,
}

#[laravel::query]
#[derive(Serialize)]
pub struct IssueFilters {
    priority: Option<Priority>,
    assignee: Option<i64>,
    #[default]
    #[validate(max_length(100))]
    q: String,
    #[default = 1]
    #[validate(min_value(1))]
    page: u32,
    #[default]
    labels: Vec<i64>,
}

pub async fn index(Query(filters): Query<IssueFilters>) -> Page {
    // Query the issues that match the filters...

    inertia::render("Issues/Index", props! { filters })
}
```

`/issues?priority=bogus&assignee=7&page=0` 到达处理器时，`priority` 为 `None`，`assignee` 为 `Some(7)`，`page` 为 `1`。没有 `Option` 或 `#[default]` 的字段仍然是必需的，缺失或无效时会以 `400 Bad Request` 响应。想了解更多，请查看[查询字符串输入](/rust/docs/requests#query-string-input)。

处理器会把过滤器传回页面，以便页面显示应用了哪些过滤器。Inertia 以 JSON 形式把 props 发送到浏览器，因此 `IssueFilters` 和 `Priority` 也派生了 `Serialize`。

<a name="rules"></a>
## 可用规则

下面的小节列出了 Laravel 内置的每一条规则，并按每条规则检查的值的类型分组。每个小节的表格展示的是你在字段的 `#[validate(...)]` 属性中书写规则的方式，通常你也会把规则放在这里：

```rust
#[laravel::input]
pub struct StorePost {
    #[validate(required, max_length(100))]
    title: String,
    #[validate(required, one_of("draft", "published"))]
    status: String,
}
```

当你改为在代码中添加规则时，例如在 [`rules` 函数](#adding-rules-from-the-request)中，每条规则都有一个同名 `Rule` 构造函数。接受多个值的规则（例如 `one_of`）会把它们作为数组接收：

```rust
rules
    .field("title", [Rule::required(), Rule::max_length(100)])
    .field("status", [Rule::required(), Rule::one_of(["draft", "published"])])
```

大多数规则会跳过缺失字段和空白字符串。对于必须有值的字段，请添加 `required`。

<a name="text-and-choices"></a>
### 文本与选项

| 属性 | 值满足以下条件时通过 |
| --- | --- |
| `string` | 文本。`String` 字段已经内置此规则 |
| `min_length(3)` | 至少 3 个字符的文本 |
| `max_length(255)` | 至多 255 个字符的文本 |
| `one_of("draft", "published")` | 选项之一 |
| `not_one_of("admin", "root")` | 不是任何选项 |
| `confirmed` | 与 `<name>_confirmation` 字段相同，例如 `password_confirmation` |
| `same(email)` | 与另一个字段相同 |
| `different(username)` | 与另一个字段不同 |
| `alpha` | 只包含任意语言的字母，例如 `José` |
| `alpha_num` | 任意语言的字母和数字 |
| `alpha_dash` | 任意语言的字母、数字、短划线和下划线 |
| `ascii` | 只包含 ASCII 字符。可将其与 `alpha_dash` 一起用于 `jane_doe` 这样的用户名 |
| `lowercase` | 已经是小写 |
| `uppercase` | 已经是大写 |
| `starts_with("+1", "+44")` | 以其中一个前缀开头 |
| `ends_with(".jpg", ".png")` | 以其中一个后缀结尾 |
| `doesnt_start_with("_")` | 不以任何前缀开头 |
| `doesnt_end_with(".exe")` | 不以任何后缀结尾 |
| `digits(4)` | 恰好 4 位数字 |
| `digits_between(4, 6)` | 4 到 6 位数字 |
| `min_digits(4)` | 至少 4 位数字 |
| `max_digits(6)` | 至多 6 位数字 |

长度按字符计算，而不是按字节，且上限包含边界。

<a name="numeric-bounds"></a>
### 数字

| 属性 | 值满足以下条件时通过 |
| --- | --- |
| `min_value(1)` | 至少为 1 |
| `max_value(100)` | 至多为 100 |
| `between(0.0, 5.0)` | 从 0 到 5，包含边界 |
| `gt(minimum)` | 大于另一个字段 |
| `gte(minimum)` | 大于或等于另一个字段 |
| `lt(price)` | 小于另一个字段 |
| `lte(price)` | 小于或等于另一个字段 |
| `decimal(2)` | 恰好有 2 位小数的数字 |
| `decimal(2, 4)` | 有 2 到 4 位小数的数字 |
| `multiple_of(12)` | 12 的倍数 |

这些规则比较的是数字，而不是文本长度，并且接受以文本形式发送的数字，例如表单的 `"12.50"`。例如，这个表单接受 1 到 100 件商品的订单，以及可选的 0 到 5 分评分：

```rust
#[laravel::input]
pub struct StoreOrder {
    #[validate(required, min_value(1), max_value(100))]
    quantity: u32,
    #[validate(between(0.0, 5.0))]
    rating: Option<f64>,
}
```

<a name="comparing-numeric-fields"></a>
`gt`、`gte`、`lt` 和 `lte` 始终引用另一个字段，而从不引用字面数字。固定上限请使用 `min_value`、`max_value` 或 `between`。当另一个字段缺失时比较会失败，因此如果客户端必须发送该字段，请为它添加 `required`：

```rust
#[laravel::input]
pub struct PriceRange {
    #[validate(required, min_value(0), label = "minimum price")]
    minimum: u64,
    #[validate(required, gte(minimum), label = "maximum price")]
    maximum: u64,
}
```

<a name="decimal-places-and-multiples"></a>
#### 小数位与倍数

`decimal` 统计用户书写的小数位数。使用 `decimal(2)` 时，`"12.50"` 通过，而 `"12"`、`"12.5"` 和 `"12.500"` 失败。如果价格不能为负数，请添加 `min_value(0)`：

```rust
use laravel::numeric::Decimal;

#[laravel::input]
pub struct StoreProduct {
    #[validate(required, decimal(2), min_value(0))]
    price: Decimal,
    #[validate(required, multiple_of(12))]
    quantity: u32,
}
```

对于金额和其他精确数值，请使用 `laravel::numeric::Decimal` 而不是 `f64`。`Valid<T>` 会把表单文本和 JSON 数字解码为 `Decimal` 而不进行舍入，[数据库](/rust/docs/database#decimals)也会精确存储它。`f64` 字段会接收到近似值。

<a name="calendar-dates"></a>
### 日期与时间

| 属性 | 值满足以下条件时通过 |
| --- | --- |
| `date` | 真实的日历日期，例如 `2024-02-29` |
| `datetime` | 带 UTC 偏移的时间戳，例如 `2024-02-29T09:30:00Z` |
| `date_format("%d/%m/%Y")` | 符合其中一种格式的文本 |
| `timezone` | 时区名称，例如 `America/Chicago` |
| `after(starts_on)` | 晚于另一个字段的日期或时间 |
| `after_or_equal(starts_on)` | 等于或晚于另一个字段的日期或时间 |
| `before(ends_on)` | 早于另一个字段的日期或时间 |
| `before_or_equal(ends_on)` | 等于或早于另一个字段的日期或时间 |
| `date_equals(starts_on)` | 与另一个字段的日期或时间相同 |
| `after_today` | 今天之后的日期 |
| `today_or_after` | 今天或之后的日期 |
| `before_today` | 今天之前的日期 |
| `today_or_before` | 今天或之前的日期 |

HTML 的 `<input type="date">` 会提交诸如 `2024-02-29` 的日期。把字段声明为 [`laravel::time::civil::Date`](/rust/docs/time)，Laravel 就会像 `date` 规则那样检查该值是否为真实日历日期。你的处理器随后会收到带类型的日期：

```rust
use laravel::time::civil::Date;

#[laravel::input]
pub struct StoreBooking {
    #[validate(required, today_or_after, label = "arrival date")]
    starts_on: Date,
    #[validate(required, after_or_equal(starts_on), label = "departure date")]
    ends_on: Date,
}
```

在这个示例中，客人可以预订今天或之后开始、并在开始当天或之后结束的住宿。Laravel 会用 UTC（其时钟使用的时区）的今天日期来比较日期，因此对于世界另一部分的用户来说，今天可能已经是明天。

`timezone` 接受 IANA 时区数据库中的名称，例如 `America/Chicago` 或 `UTC`。把字段声明为 `String`，当你想以用户所在时区显示时间时，把它传给 `in_tz`。例如，`laravel::now().in_tz(&form.timezone)?` 会以 `ZonedDateTime` 返回该时区的当前时间。想了解更多，请查看日期与时间指南中关于[时区](/rust/docs/time#timezones)的小节。

<a name="date-times"></a>
#### 日期时间

`datetime` 要求带秒和 UTC 偏移的 RFC 3339 时间戳，例如 `2024-02-29T09:30:00Z` 或 `2024-02-29T09:30:00-05:00`。一个 [`laravel::time::Timestamp`](/rust/docs/time) 字段会像 `datetime` 规则那样自行检查此格式，你的处理器会收到该值所描述的时刻。当 `after` 这样的规则比较两个时间戳时，它比较的是它们所描述的时刻，而不是书写的时钟时间。例如，`2024-02-29T09:30:00-05:00` 晚于 `2024-02-29T10:00:00Z`，因为纽约的 9:30 是 UTC 的 14:30：

```rust
use laravel::time::Timestamp;

#[laravel::input]
pub struct StoreAppointment {
    #[validate(required, label = "start time")]
    starts_at: Timestamp,
    #[validate(required, after(starts_at), label = "end time")]
    ends_at: Timestamp,
}
```

> [!NOTE]
> HTML 的 `<input type="datetime-local">` 提交的是不带偏移的时间，因此无法通过 `datetime`。请用 `date_format("%Y-%m-%dT%H:%M")` 验证它，并在处理器中选择时区。

<a name="date-formats"></a>
#### 日期格式

`date` 和 `datetime` 规则只接受浏览器日期输入和大多数 API 发送的标准格式，例如 `2024-02-29`。有时日期会以另一种格式到达，例如用户在纯文本输入中把生日输入为 `29/02/2024`。对于这些字段，请改用 `date_format`，并传入你期望的格式，写成 [strftime 格式](https://docs.rs/jiff/latest/jiff/fmt/strtime/index.html)，例如 `%d/%m/%Y`。文本必须是完全符合该格式的真实日期，因此 `%d/%m/%Y` 会同时拒绝 `29/02/2023` 和 `1/02/2024`。

由于文本不是标准格式，请把字段声明为 `String`，并在验证后将其解析为日期：

```rust
use laravel::time::civil::Date;
use laravel::validation::Valid;

#[laravel::input]
#[validate(authenticated)]
pub struct UpdateProfile {
    #[validate(required, date_format("%d/%m/%Y"))]
    birthday: String,
}

pub async fn update(Valid(form): Valid<UpdateProfile>) -> laravel::Result<Redirect> {
    let birthday = Date::strptime("%d/%m/%Y", &form.birthday)?;

    // Store the birthday...

    Ok(Redirect::back())
}
```

日期比较规则（例如 `after` 和 `today_or_after`）只理解标准格式。因此，要比较以其他格式到达的日期，请在处理器中解析并比较。

<a name="formats"></a>
### 格式

| 属性 | 值满足以下条件时通过 |
| --- | --- |
| `email` | 邮箱地址 |
| `url` | `http` 或 `https` URL |
| `url("https", "wss")` | 使用其中一种协议的 URL |
| `uuid` | 带连字符形式的 UUID |
| `uuid(7)` | 版本 7 的 UUID |
| `ulid` | ULID |
| `ip` | IPv4 或 IPv6 地址 |
| `ipv4` | IPv4 地址 |
| `ipv6` | IPv6 地址 |
| `mac_address` | MAC 地址 |
| `hex_color` | 诸如 `#1e90ff` 的颜色 |
| `json` | JSON 文本 |
| `base64` | 带填充的 Base64 文本 |
| `regex(r"\A[A-Z]{3}\z")` | 匹配该模式的文本 |
| `not_regex(r"(?i)admin")` | 不匹配该模式的文本 |

例如，这个表单检查联系人的邮箱地址、可选网站，以及必须使用 HTTPS 的回调 URL：

```rust
#[laravel::input]
pub struct UpdateContact {
    #[validate(required, email)]
    email: String,
    #[validate(url)]
    website: Option<String>,
    #[validate(url("https").message("Please enter an HTTPS callback URL."))]
    callback: Option<String>,
}
```

大多数情况下，你不需要 `ip`、`uuid` 或 `ulid` 规则。改为用字段所持有的类型声明它，例如用 `std::net::IpAddr`、`Ipv4Addr` 或 `Ipv6Addr` 表示 IP 地址，或用 `laravel::str::Uuid` 或 `laravel::str::Ulid` 表示 ID。Laravel 会像对应规则那样检查值的格式，并在格式错误时显示该规则的错误消息。你的处理器随后会收到解析后的值：

```rust
use std::net::IpAddr;

use laravel::str::Uuid;

#[laravel::input]
pub struct StoreDevice {
    device_id: Uuid,
    address: IpAddr,
}
```

在 `String` 字段上使用这些规则，或者在需要限定 UUID 版本时使用，例如 `uuid(7)`。

<a name="regular-expressions"></a>
#### 正则表达式

模式使用 [Rust regex 语法](https://docs.rs/regex/latest/regex/#syntax)，不带 `/` 分隔符。模式可以匹配文本中的任意位置，因此请用 `\A` 和 `\z` 锚定，以匹配整个值：

```rust
#[laravel::input]
pub struct StoreProduct {
    #[validate(required, regex(r"\A[A-Z]{3}-[0-9]{4}\z"))]
    sku: String,
}
```

Rust 的正则语法不支持环视（look-around）或反向引用。

<a name="presence-and-acceptance"></a>
### 存在性与接受

| 属性 | 字段满足以下条件时通过 |
| --- | --- |
| `required` | 存在且不为空。`0` 和 `false` 通过 |
| `filled` | 如果存在，则不为空 |
| `present` | 存在，即使为空 |
| `missing` | 不存在。即使是 `null` 也会失败 |
| `prohibited` | 不存在或为空 |
| `accepted` | `"yes"`、`"on"`、`"1"`、`1`、`true` 或 `"true"` |
| `declined` | `"no"`、`"off"`、`"0"`、0、`false` 或 `"false"` |

空值是指 `null`、空白文本或空列表。与其他规则不同，这些规则会检查缺失或为空的字段。当其中一条失败时，Laravel 会跳过该字段后续的规则。唯一不这样做的规则是 `prohibited`。如果用户本不该发送的字段同时也是格式错误的，用户会看到两个错误。想进一步了解只在另一个字段具有某个值时适用的规则（例如 `required_if`），请查看[条件规则](#conditional-rules)。

对于用户必须勾选的复选框（例如接受服务条款），请使用 `accepted`。浏览器根本不会提交未勾选的复选框，因此请为可选复选框的 `bool` 字段加上 `#[serde(default)]`。否则，未勾选的框会以 "The newsletter field is required." 失败：

```rust
use laravel::hash::Password;

#[laravel::input]
pub struct Register {
    #[validate(required, email)]
    email: String,
    #[validate(required, password, confirmed)]
    password: Password,
    #[validate(accepted)]
    terms: bool,
    #[serde(default)]
    newsletter: bool,
}
```

<a name="database-records"></a>
### 数据库记录

`unique` 检查表中是否已有行持有提交的值，例如已被占用的邮箱地址。`exists` 检查表中是否有某行持有提交的值，例如用户选择的分类 ID。给每条规则传入要检查的[模型](/rust/docs/models)列：

```rust
use crate::models::{Category, Post, Tag};

#[laravel::input]
pub struct StorePost {
    #[validate(required, max_length(255), unique(Post::slug))]
    slug: String,
    #[validate(required, exists(Category::id))]
    category_id: i64,
    #[validate(bail, max_items(20), each(exists(Tag::id)))]
    tag_ids: Vec<i64>,
}
```

这些规则会在模型的[数据库连接](/rust/docs/database)上查询模型的表。字段类型必须与列类型匹配，因此 `String` 字段搭配 `exists(Category::id)` 无法编译。

对于没有模型的表，先传表名，再传列名，例如 `exists("categories", "id")`。不传列名时，规则会使用字段的 Rust 名称，因此 `slug` 上的 `unique("posts")` 会检查 `posts.slug`。表名始终查询默认连接。

每条规则检查一个值。要检查列表中的每个 ID，请使用 `each(exists(..))`。这会为每一项运行一次查询，因此请用 `max_items` 限制列表长度，并添加 `bail`，在运行任何查询之前就停止过长的列表。

比较遵循列的排序规则（collation）。具有不区分大小写排序规则的 MySQL 列，在行中为 `taylor@example.com` 时能找到 `Taylor@example.com`，而 PostgreSQL 和 SQLite 会精确比较文本。对于邮箱地址这类字段，请添加 `#[transform(lowercase)]` 在验证和存储之前规范化值，如[转换输入字段](#transforming-input-fields)所述。

<a name="ignoring-a-row"></a>
#### 忽略某一行

当用户更新个人资料时，他们当前的邮箱地址已经在 `users` 表中，因此普通的 `unique` 规则会报告它已被占用。添加 `ignore = user` 以跳过已登录用户所在的行：

```rust
#[laravel::input]
pub struct UpdateProfile {
    #[validate(required, email, unique(User::email, ignore = user))]
    email: String,
}
```

编辑另一条记录的页面也有同样的问题。在 `PUT /teams/{team}` 上，团队自己的行已经持有当前名称。添加 `ignore = route("team")` 以跳过 URL 命名的团队：

```rust
use laravel::model::update;
use laravel::prelude::*;

use crate::models::Team;

#[laravel::input(fills = Team)]
#[validate(authenticated)]
pub struct UpdateTeam {
    #[validate(required, unique(Team::name, ignore = route("team")))]
    name: String,
}

// PUT /teams/{team}
pub async fn update(
    mut team: Team,
    Valid(input): Valid<UpdateTeam>,
) -> laravel::Result<Redirect> {
    update!(team { ..input }).await?;

    Ok(Redirect::back())
}
```

该规则会像 `team: Team` 处理器参数那样找到团队，因此它同样适用于使用 slug 的团队路由。

`ignore = user` 从会话读取用户，因此它需要带会话的路由或[请求守卫](/rust/docs/authentication)。当 ID 来自其他地方时，请在 [`rules` 函数](#adding-rules-from-the-request)中用 `Rule::unique(..).ignore(id)` 添加规则，或者在处理器中检查记录并用 [`invalid!`](#adding-errors-after-validation) 返回错误。

<a name="filtering-rows"></a>
#### 过滤行

有时只有部分行应当计入，例如尚未归档的分类。`filter` 会把 `unique` 或 `exists` 规则限制为满足[查询构建器条件](/rust/docs/queries#conditions)的行。例如，这条规则只接受未归档的分类：

```rust
use crate::models::Category;

#[laravel::input]
pub struct StorePost {
    #[validate(required, exists(Category::id, filter = Category::archived_at.is_null()))]
    category_id: i64,
}
```

用 `&`、`|` 和 `!` 组合条件，例如 `filter = Category::active.eq(true) & !Category::hidden.eq(true)`。使用表名时，用 `laravel::db::col` 写条件，例如 `exists("categories", "id", filter = col("archived_at").is_null())`。

在使用[路由模型绑定](/rust/docs/models#route-model-binding)的路由上，例如 `POST /projects/{project}/issues`，过滤器经常需要绑定的模型。在这里，问题的标签必须属于 URL 中的项目。要将列与该项目的键比较，请在条件中写 `route::<Project>("project")`。规则会找到 `{project}` 命名的项目，并用它的键比较该列：

```rust
use laravel::prelude::*;

use crate::models::{Label, Project};

#[laravel::input]
#[validate(authenticated)]
pub struct StoreIssue {
    #[validate(required, max_length(255))]
    title: String,
    #[serde(default)]
    #[validate(
        max_items(10),
        each(exists(Label::id, filter = Label::project_id.eq(route::<Project>("project")))),
    )]
    label_ids: Vec<i64>,
}

// POST /projects/{project}/issues
pub async fn store(
    project: Project,
    Valid(input): Valid<StoreIssue>,
) -> laravel::Result<Redirect> {
    // Create the issue...

    Ok(Redirect::back())
}
```

来自另一个项目的标签会以 "The selected label_ids.0 is invalid." 失败。

当条件需要不是模型的路由参数时，请在 [`rules` 函数](#adding-rules-from-the-request)中添加规则。例如，如果邀请的邮箱地址必须在路由命名的团队内唯一，请读取路由参数并用它过滤 `Rule::unique`：

```rust
use laravel::prelude::*;
use laravel::validation::{Rule, Rules, ValidatesRequest};

use crate::models::Member;

#[laravel::input]
pub struct StoreInvitation {
    #[validate(required, email)]
    email: String,
}

impl ValidatesRequest for StoreInvitation {
    async fn authorize(request: &Request) -> laravel::Result<bool> {
        Ok(request.authenticated().await?)
    }

    async fn rules(&self, request: &Request, rules: Rules) -> laravel::Result<Rules> {
        let team: i64 = request
            .route("team")
            .and_then(|id| id.parse().ok())
            .or_abort(404)?;

        Ok(rules.field(
            "email",
            [Rule::unique(Member::email).filter(Member::team_id.eq(team))],
        ))
    }
}
```

`Rule::unique` 和 `Rule::exists` 返回构建器，因此你可以链式调用 `ignore` 和 `filter` 等选项。由于构建器的类型与其他规则不同，请用元组而不是数组把它与其他规则组合：

```rust
rules.field(
    "email",
    (
        Rule::max_length(255),
        Rule::unique(Member::email).filter(Member::team_id.eq(team)),
    ),
)
```

<a name="passwords"></a>
### 密码

当用户选择新密码时，例如在注册和重置密码表单中，你通常希望每个表单都执行相同的复杂度要求。`password` 规则会根据应用的默认密码规则验证字段：

```rust
use laravel::hash::Password;

#[laravel::input]
pub struct ResetPassword {
    #[validate(required, email)]
    email: String,
    #[validate(required, password, confirmed)]
    password: Password,
}
```

默认情况下，`password` 规则要求至少 8 个字符。要在同一处自定义应用的密码要求，请在 `src/app.rs` 的 `with_services` 中注册 `PasswordRule`：

```rust
use laravel::validation::PasswordRule;

Application::configure()
    .with_services(|app| {
        app.instance(PasswordRule::min(8).letters().mixed_case().numbers());
    })
```

| 方法 | 要求 |
| --- | --- |
| `PasswordRule::min(8)` | 至少 8 个字符 |
| `max(64)` | 至多 64 个字符 |
| `letters()` | 至少一个字母 |
| `mixed_case()` | 至少一个大写字母和一个小写字母 |
| `numbers()` | 至少一个数字 |
| `symbols()` | 至少一个符号，例如标点或空格 |

如果某个表单需要与应用默认值不同的要求，例如管理员密码需要 12 个字符和一个符号，请把这些选项直接传给 `password` 规则：

```rust
#[validate(required, password(min = 12, symbols), confirmed)]
password: Password,
```

<a name="current-password"></a>
### 当前密码

`current_password` 检查字段是否匹配已登录用户的密码。在修改用户密码或邮箱地址的表单上使用它：

```rust
use laravel::hash::Password;

#[laravel::input]
pub struct UpdatePassword {
    #[validate(required, current_password)]
    current_password: Password,
    #[validate(required, password, confirmed)]
    password: Password,
}
```

对于错误密码和访客，该规则都会以 "The password is incorrect." 失败。与 `ignore = user` 一样，它从会话或[请求守卫](/rust/docs/authentication)读取用户。

请把密码字段声明为 `laravel::hash::Password` 而不是 `String`，就像这个表单那样。`Password` 会让明文密码不出现在日志中，Laravel 也绝不会把它作为旧输入闪存到会话。想了解更多，请查看哈希指南中关于[密码字段](/rust/docs/hashing#password-fields)的小节。

<a name="files"></a>
### 文件

要验证[上传的文件](/rust/docs/requests#files)，请把它声明为 `UploadedFile` 字段，并在该字段上放置文件规则。你的处理器随后会在验证过的结构体中收到文件，因此可以存储它：

```rust
use laravel::http::UploadedFile;
use laravel::prelude::*;

#[laravel::input]
#[validate(authenticated)]
pub struct UpdateProfile {
    #[validate(required, max_length(255))]
    name: String,
    #[validate(required, image, max_kilobytes(2048))]
    avatar: UploadedFile,
    #[validate(mimes("pdf"), max_kilobytes(10240))]
    resume: Option<UploadedFile>,
}

pub async fn update(Valid(form): Valid<UpdateProfile>) -> laravel::Result<Redirect> {
    let path = form.avatar.store("avatars").disk("public").await?;

    // Save the avatar's path...

    Ok(Redirect::back())
}
```

可选文件请使用 `Option<UploadedFile>`。对于名为 `photos[]` 的 `<input type="file" multiple>`，请使用 `Vec<UploadedFile>`，规则会检查每个文件。`min_items` 和 `max_items` 限制列表中的文件数量。

| 属性 | 字段满足以下条件时通过 |
| --- | --- |
| `file` | 一个上传的文件 |
| `image` | JPEG、PNG、GIF、BMP 或 WebP 图像 |
| `mimes("pdf", "video/*")` | 指定类型之一的文件，可按扩展名命名（例如 `pdf`），也可按 MIME 类型命名（例如 `video/*` 表示任意视频） |
| `extensions("csv")` | 文件名具有其中一个扩展名的文件 |
| `min_kilobytes(10)` | 至少 10 KB 的文件 |
| `max_kilobytes(2048)` | 至多 2,048 KB 的文件 |

`image` 和 `mimes` 检查文件内容，而不是用户给它的名称，因此一个改了名的文本文件无法通过 `image`。SVG 无法通过 `image`，因为 SVG 可以携带脚本。

CSV 这样的文本格式在内容中没有任何可识别的东西，因此 `mimes("csv")` 会拒绝所有 CSV 文件。请改用 `extensions` 检查这些文件。它只查看文件名末尾，例如 `.csv`，因此无法判断名为 `contacts.csv` 的文件是否真的是 CSV。

[`LimitUploads`](/rust/docs/middleware#body-size) 中间件会在验证读取之前拒绝过大的表单，因此请把它的限制设置得高于你最大的 `max_kilobytes`。

<a name="conditional-rules"></a>
## 条件规则

有些字段只有在另一个字段具有某个值时才重要。当客户要求配送时，收货地址是必需的，而此时自提说明没有意义。把这样的字段声明为 `Option`，这样当条件不适用时它们可以缺失：

```rust
#[laravel::input]
pub struct StoreShipment {
    #[validate(required, one_of("ship", "pickup"))]
    delivery: String,
    #[validate(required_if(delivery, "ship"))]
    address: Option<String>,
    #[validate(prohibited_if(delivery, "ship"))]
    pickup_notes: Option<String>,
}
```

| 属性 | 字段何时必需，或必须为空 |
| --- | --- |
| `required_if(delivery, "ship")` | 当 `delivery` 为 `ship` 时必需 |
| `required_unless(delivery, "pickup")` | 除非 `delivery` 为 `pickup`，否则必需 |
| `required_with(phone, email)` | 当任一字段不为空时必需 |
| `required_with_all(phone, email)` | 当所有字段都不为空时必需 |
| `required_without(phone, email)` | 当任一字段为空时必需 |
| `required_without_all(phone, email)` | 当所有字段都为空时必需 |
| `required_if_accepted(terms)` | 当字段被[接受](#presence-and-acceptance)时必需 |
| `required_if_declined(terms)` | 当字段被拒绝时必需 |
| `prohibited_if(delivery, "pickup")` | 当 `delivery` 为 `pickup` 时必须为空 |
| `prohibited_unless(delivery, "ship")` | 除非 `delivery` 为 `ship`，否则必须为空 |
| `prohibited_if_accepted(terms)` | 当字段被接受时必须为空 |
| `prohibited_if_declined(terms)` | 当字段被拒绝时必须为空 |
| `prohibits(phone, email)` | 当此字段不为空时，其他字段必须为空 |
| `accepted_if(delivery, "ship")` | 当 `delivery` 为 `ship` 时被接受 |
| `declined_if(delivery, "ship")` | 当 `delivery` 为 `ship` 时被拒绝 |

要检查字段是否被提交而不管其值，请使用 `present_if`、`present_unless`、`present_with`、`present_with_all`、`missing_if`、`missing_unless`、`missing_with` 或 `missing_with_all`。

条件规则命名的字段属于与该规则相同的结构体。因此当表单发送地址列表时，每个地址检查自己的国家。在这个示例中，美国的地址必须有州，而加拿大的地址不需要：

```rust
#[laravel::input]
pub struct StoreShipments {
    #[validate(required)]
    addresses: Vec<Address>,
}

#[laravel::input]
pub struct Address {
    #[validate(required)]
    country: String,
    #[validate(required_if(country, "US"))]
    state: Option<String>,
}
```

要检查嵌套结构体中的字段，请通过结构体的字段路径引用它。例如，这个订单在收货地址位于美国时要求电话号码：

```rust
#[laravel::input]
pub struct StoreOrder {
    shipping: Address,
    #[validate(required_if(shipping.country, "US"))]
    phone: Option<String>,
}
```

条件规则用 Rust 名称引用另一个字段，即使请求以另一个名称发送它。例如，JavaScript 客户端可能发送 `shippingCountry` 和 `phoneNumber`，而 `#[serde(rename_all = "camelCase")]` 会把它们映射到结构体的 `shipping_country` 和 `phone_number` 字段。规则中仍然写 `shipping_country`，并且字段路径的每一段都会在编译期检查，因此拼错的字段无法编译：

```rust
#[laravel::input]
#[serde(rename_all = "camelCase")]
pub struct StoreOrder {
    shipping_country: String,
    #[validate(required_if(shipping_country, "US"))]
    phone_number: Option<String>,
}
```

你在代码中添加的规则，例如在 [`rules` 函数](#adding-rules-from-the-request)中添加的规则，直接作用于请求的输入，因此它们按请求发送的名称来命名字段，例如 `"phoneNumber"`。

规则比较的值必须完全匹配，因此当请求发送 `"us"` 时，`required_if(country, "US")` 不会生效。

布尔值和数字则更宽容。HTML 表单把每个值都作为文本发送，因此勾选的复选框会以 `"on"` 而不是 `true` 到达。Laravel 考虑了这一点，所以无论 JSON 客户端发送 `true` 还是表单发送 `"on"`，`required_if(enabled, true)` 都会生效。同样，`required_if(count, 2)` 同时匹配 `2` 和 `"2"`。

<a name="nested-objects"></a>
## 嵌套对象

有时请求会把相关字段嵌套在一个对象中，例如结账时的收货地址和账单地址。JSON 客户端把每个地址作为对象发送，例如 `{"shipping": {"city": "Chicago"}}`，而 HTML 表单用方括号命名地址的字段，例如 `<input name="shipping[city]">`。Laravel 会把两者解析成相同的结构。

要验证嵌套对象，请把它声明为标记了 `#[laravel::input]` 的独立结构体，例如 `Address` 结构体。该类型的字段（例如 `shipping: Address`）随后会用 `Address` 结构体的规则检查嵌套对象：

```rust
#[laravel::input]
pub struct StoreOrder {
    shipping: Address,
    billing: Option<Address>,
}

#[laravel::input]
pub struct Address {
    #[validate(required, max_length(255))]
    street: String,
    #[validate(required)]
    city: String,
    country: String,
    #[validate(required_if(country, "US"))]
    postal_code: Option<String>,
}
```

如果收货地址缺少城市，Laravel 会在 `shipping.city` 下报告错误，以便你的表单在正确的输入框旁边显示它。`billing` 字段是 `Option`，因此客户可以省略账单地址，例如使用收货地址作为账单地址。当请求确实包含账单地址时，Laravel 会用相同的 `Address` 规则检查它。

只有 `StoreOrder` 需要声明谁可以提交表单，例如使用 `#[validate(anyone)]`。`Address` 结构体不需要，因为 Laravel 只把它作为订单的一部分来检查。

当你以映射而不是结构体的形式接受嵌套对象时，可以用 `allowed_keys` 和 `required_keys` 限制它的键。例如，你可以允许联系人的 `name` 和 `email`，拒绝其他任何键，并要求 `email` 键始终存在（即使其值为 `null`）：

```rust
use std::collections::HashMap;

#[laravel::input]
#[validate(anyone)]
pub struct UpdateContact {
    #[validate(allowed_keys("name", "email"), required_keys("email"))]
    contact: HashMap<String, Option<String>>,
}
```

映射值支持与列表相同的逐项验证。一个 `HashMap` 或 `BTreeMap`，如果其值是 `#[laravel::input]` 结构体，就会用该结构体的规则验证每个条目；而 `each(...)` 会把规则应用到字符串、数字或文件映射中的每个值。例如，一个按语言提交翻译标题（`titles[en]`、`titles[fr]`）的表单可能会限制每个标题的长度：

```rust
use std::collections::HashMap;

#[laravel::input]
#[validate(anyone)]
pub struct StorePost {
    #[validate(required, each(required, max_length(255)))]
    titles: HashMap<String, String>,
}
```

Laravel 会在值的键下报告错误，例如 `titles.fr`。

<a name="validating-lists"></a>
## 验证列表

许多表单会发送列表，例如订单中的商品或文章上的标签。标记了 `#[laravel::input]` 的结构体中的 `Vec` 字段，会用该结构体的规则验证每个项。对于文本或数字列表，请把每个项的规则放在 `each(...)` 中：

```rust
use crate::models::Product;

#[laravel::input]
pub struct StoreOrder {
    #[validate(required, max_items(50))]
    items: Vec<OrderItem>,
    #[validate(max_items(10), distinct, each(required, max_length(50)))]
    tags: Vec<String>,
}

#[laravel::input]
pub struct OrderItem {
    #[validate(required, exists(Product::id))]
    product_id: i64,
    #[validate(required, min_value(1))]
    quantity: u32,
}
```

`each(...)` 之外的规则应用于列表本身，因此 `required` 会拒绝空列表。Laravel 会用「点」记法报告项的错误，并带上项在列表中的位置，例如第三项的数量为 `items.2.quantity`，或第四个标签为 `tags.3`。表单用方括号提交列表，例如 `tags[]=rust` 或 `items[0][quantity]=2`，而 JSON 客户端发送数组。

| 属性 | 列表满足以下条件时通过 |
| --- | --- |
| `min_items(1)` | 至少有 1 项 |
| `max_items(10)` | 至多有 10 项 |
| `distinct` | 没有重复项 |
| `contains("editor")` | 包含列出的每一个值 |
| `doesnt_contain("admin")` | 不包含列出的任何值 |
| `list` | 按顺序具有键 `0`、`1`、`2` 等 |

`Option<Vec<T>>` 接受缺失的列表，`Vec<Option<T>>` 接受 `null` 项。

<a name="contains-and-distinct"></a>
### 包含与去重

`contains`、`doesnt_contain` 和 `distinct` 对文本区分大小写比较，对无类型 JSON 值进行严格比较。在 `Vec<u64>` 或 `Vec<bool>` 这样的数字或布尔集合上，它们比较解码后的数字或布尔值，因此 `"1"` 和 `1` 会匹配：

```rust
#[laravel::input]
pub struct UpdateRoles {
    #[validate(required, contains("member"), doesnt_contain("owner"), distinct)]
    roles: Vec<String>,
}
```

<a name="custom-messages-and-labels"></a>
## 自定义消息与标签

每条内置规则都有一个英文消息，并填入字段名称，例如 "The email field is required."。要在消息中显示不同的名称，例如用 "email address" 代替 "email"，请设置字段的 `label`。要替换规则的消息，请直接在规则上链式调用 `.message(...)`：

```rust
#[laravel::input]
pub struct StoreUser {
    #[validate(
        required.message("Please enter your :attribute."),
        email,
        label = "email address",
    )]
    email: String,
}
```

现在缺失邮箱会显示 "Please enter your email address."，而无效邮箱会显示 "The email address field must be a valid email address."。标签只改变消息，不改变字段在 `errors` 中的键。

当规则的消息提到另一个字段时，它也会使用该字段的标签。例如，如果 `starts_on` 的标签是 "arrival date"，`ends_on` 的标签是 "departure date"，那么 `ends_on` 上的 `after(starts_on)` 规则会以 "The departure date field must be a date after arrival date." 失败。

对于列表，请把检查整个列表的规则（例如 `distinct`）放在字段上。把检查单个项的规则放在 `each(...)` 中。你可以为任一种规则提供自定义消息，也可以把 `.label(...)` 链式调用到 `each(...)` 上为项命名：

```rust
#[laravel::input]
pub struct StoreArticle {
    #[validate(
        max_items(10).message("Choose at most :max tags."),
        distinct.message("Choose a different name for each tag."),
        each(
            required.message("Tag #:position can't be blank."),
            max_length(50).message(":Attribute #:position must be at most :max characters."),
        )
        .label("tag"),
    )]
    tags: Vec<String>,
}
```

消息可以使用这些占位符：

| 占位符 | 值 |
| --- | --- |
| `:attribute` | 字段的标签。没有标签时使用字段名称的单词形式，因此 `last_name` 读作 "last name" |
| `:Attribute`, `:ATTRIBUTE` | 标签首字母大写，或全部大写的形式 |
| `:min`, `:max`, `:digits` | 规则的限值或数字位数 |
| `:other`, `:date` | 规则所比较字段的标签 |
| `:value`, `:values` | 规则所比较的一个或多个值 |
| `:format` | `date_format` 的格式 |
| `:index`, `:position` | 列表项的索引（从 0 开始）或位置（从 1 开始） |

字段的类型也会检查其值，即使没有规则。例如，`u32` 字段会拒绝 `"two"`，而 `Uuid` 字段会拒绝不是 UUID 的文本。要替换该检查的消息，请在字段上设置 `invalid`（对于列表项，可以在 `each(...)` 上链式调用 `.invalid(...)`）：

```rust
use laravel::str::Uuid;

#[laravel::input]
pub struct StoreTickets {
    #[validate(invalid = "Enter a whole number of tickets.")]
    quantity: u32,
    #[validate(invalid = "That event ID isn't valid.")]
    event_id: Uuid,
}
```

`invalid` 消息只替换值不符合字段类型时的消息。你声明的规则（例如 `required` 或 `max_length`）失败时，仍会保留它们自己的消息。

<a name="custom-rules"></a>
## 自定义规则

当内置规则无法覆盖某项检查时，请编写自己的规则。实现 `ValidationRule`，并在 `#[validate(...)]` 中使用该规则。你不需要在任何地方注册它：

```rust
use laravel::validation::{Field, RuleError, ValidationRule};

pub struct Slug;

impl ValidationRule for Slug {
    async fn validate(&self, field: &Field<'_>) -> Result<(), RuleError> {
        match field.value.and_then(|value| value.as_str()) {
            Some(value) if value.chars().all(|c| c.is_ascii_lowercase() || c == '-') => Ok(()),
            _ => Err(field.reject("The :attribute field must be a slug.")),
        }
    }
}

#[laravel::input]
pub struct StoreArticle {
    #[validate(required, max_length(100), Slug)]
    slug: String,
}
```

自定义规则可以是任何 Rust 表达式，例如 `Slug`、`my_package::Slug` 或 `Slug::new().max_length(50)`。要在代码中添加规则，例如在 [`rules` 函数](#adding-rules-from-the-request)中，请用 `Rule::custom(Slug)` 包装它。

`Field` 为规则提供检查所需的内容：

- `value` 是提交的 `InputValue`，字段缺失时为 `None`。它可以包含文本、数字、布尔值、数组、对象和上传的文件，因此自定义规则可以用 `value.as_file()` 检查文件，或用 `value.as_str()` 读取文本。
- `name` 是字段路径，例如 `items.7.slug`。
- `get("other")` 读取同一结构体中的另一个字段，请求未发送时返回 `None`。在地址列表或映射中，`get("country")` 会读取同一地址的国家。使用「点」记法进入嵌套对象，例如 `get("shipping.country")`。
- `input` 是整个请求的输入，用于读取当前对象之外的字段，例如从列表项内部读取顶层字段。

`get` 和 `input` 都按请求发送的名称来命名字段，例如对于带有 `#[serde(rename_all = "camelCase")]` 的结构体，使用 `"shippingCountry"`，并返回 `InputValue` 值。例如，这条规则会读取它检查的地址的国家：

```rust
impl ValidationRule for PostalCode {
    async fn validate(&self, field: &Field<'_>) -> Result<(), RuleError> {
        let country = field.get("country").and_then(|value| value.as_str());

        // Check the postal code's format for the country...

        Ok(())
    }
}
```

返回值表示接受或拒绝该值：接受返回 `Ok(())`，拒绝返回 `Err(field.reject(message))`。Laravel 会填充规则消息中的这些占位符：

| 占位符 | 值 |
| --- | --- |
| `:attribute` | 字段的标签，或字段名称的单词形式，因此 `postal_code` 读作 "postal code" |
| `:Attribute`, `:ATTRIBUTE` | 同一名称首字母大写，或全部大写的形式 |
| `:index`, `:position` | 对于列表中的项，其从 0 开始的索引，或从 1 开始的位置 |

要添加自己的占位符，请构建一个 `Message`，并用 `with` 为每个占位符赋值。例如，`PostalCode` 规则可能会指出邮政编码格式不匹配的国家：

```rust
use laravel::validation::Message;

return Err(field.reject(
    Message::new("The :attribute doesn't match the format for :country.")
        .with("country", country),
));
```

要为一个字段替换自定义规则的消息，请像内置规则那样在规则上链式调用 `.message(...)`。替换文本也可以使用你规则的占位符：

```rust
#[validate(required, Slug.message("Choose a valid :attribute."))]
slug: String,
```

与大多数内置规则一样，自定义规则会跳过缺失字段、空白字符串，以及可空字段上的 `null`。要同时检查这些值，请让规则的 `implicit` 方法返回 `true`。

<a name="async-rules"></a>
### 异步检查

规则是异步的，因此规则可以查询数据库或发送 HTTP 请求，并用 `?` 返回错误。假设你的应用维护了一个 `BlockedDomain` 模型，记录注册时不接受的邮箱域名。`unique(BlockedDomain::domain)` 规则会把整个地址与列比较，因此这条规则只查找 `@` 之后的部分：

```rust
use laravel::validation::{Field, RuleError, ValidationRule};

use crate::models::BlockedDomain;

pub struct AllowedEmailDomain;

impl ValidationRule for AllowedEmailDomain {
    async fn validate(&self, field: &Field<'_>) -> Result<(), RuleError> {
        let Some((_, domain)) = field
            .value
            .and_then(|value| value.as_str()?.rsplit_once('@'))
        else {
            return Ok(());
        };

        let blocked = BlockedDomain::query()
            .filter(BlockedDomain::domain.eq(domain.to_lowercase()))
            .exists()
            .await?;

        if blocked {
            return Err(field.reject("The :attribute uses a domain we don't accept."));
        }

        Ok(())
    }
}

#[laravel::input]
pub struct Register {
    #[validate(bail, required, email, AllowedEmailDomain)]
    email: String,
}
```

把开销小的规则放在前面并添加 `bail`，这样已经无效的输入永远不会到达查询。用 `?` 返回的错误（例如数据库故障）会停止验证并进入错误处理器，而不是显示为字段错误。

<a name="testing"></a>
## 测试

应用的[测试客户端](/rust/docs/testing)提供了针对验证错误的断言。它们会从 JSON 响应或重定向后的会话中读取错误：

```rust
use laravel::testing::prelude::*;

#[laravel::test]
async fn a_post_needs_a_title(app: Application) {
    app.post("/posts")
        .json(json!({ "title": "", "body": "Hello, world." }))
        .await
        .assert_status(422)
        .assert_invalid(&["title"])
        .assert_invalid_messages(&[("title", "required")])
        .assert_valid(&["body"]);
}
```

`assert_invalid_messages` 检查每个字段是否有一个包含指定文本的错误。`assert_valid(&[])` 检查完全没有错误。对于包含[多个表单](#pages-with-several-forms)的页面，用 `assert_invalid_in("login", &["email"])` 检查命名表单的错误。

验证失败的浏览器表单会回到它来源的页面。因此要测试表单，请从该页面 `from` 发送请求，然后检查重定向、错误以及 Laravel 闪存到会话的输入：

```rust
app.post("/posts")
    .from("/posts/create")
    .form([("title", ""), ("body", "Hello, world.")])
    .await
    .assert_redirect_back_with_errors(&["title"])
    .assert_session_has_input("body", "Hello, world.");
```

想了解更多，请查看测试指南中关于[重定向返回](/rust/docs/testing#redirecting-back)的小节。
